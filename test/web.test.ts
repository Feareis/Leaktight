import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkHeaders } from '../src/checks/headers.ts';
import { createApp } from '../worker/index.ts';
import { addSite, recordCheck } from '../worker/sites.ts';
import type { D1Database } from '../worker/store.ts';
import {
  addFindings,
  createScan,
  DAILY_SCANS,
  markScanDone,
  USER_DAILY_SCANS,
} from '../worker/store.ts';
import { fakeHttp, signIn, testEnv } from './fixtures.ts';

const SCAN_ID = '00000000-0000-4000-8000-000000000002';
const ORIGIN = 'http://localhost';
const APP = 'https://mon-app.fr';
const app = createApp(fakeHttp({}).http);

function post(fields: Record<string, string>, cookie = '', origin = ORIGIN): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin, cookie },
    body: new URLSearchParams(fields).toString(),
  };
}
const get = (cookie: string): RequestInit => ({ headers: { cookie } });
const scanId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

async function owner(env: Parameters<typeof signIn>[0], db: D1Database) {
  const account = await signIn(env);
  await addSite(db, account.userId, APP, 0);
  await recordCheck(db, account.userId, APP, 0, true);
  return account;
}

test("sans compte, l'accueil propose la connexion GitHub et passe la vérification des en-têtes", async () => {
  const response = await app.request('/', {}, testEnv().env);
  assert.equal(response.status, 200);
  const page = await response.text();
  assert.match(page, /<form[^>]*action="\/login"/);
  assert.doesNotMatch(page, /action="\/scans"/);
  assert.deepEqual(checkHeaders('https://leaktight.fr/', response.headers), []);
});

test('la connexion redirige vers GitHub, et la CSP autorise cette redirection', async () => {
  const response = await app.request('/login', post({}), testEnv().env);
  assert.equal(response.status, 303);
  const location = new URL(response.headers.get('location') ?? 'about:blank');
  assert.equal(location.origin + location.pathname, 'https://github.com/login/oauth/authorize');
  assert.equal(location.searchParams.get('client_id'), 'test-client');
  assert.ok(location.searchParams.get('state'));
  // form-action also governs the redirect that follows a form submission.
  assert.match(
    response.headers.get('content-security-policy') ?? '',
    /form-action 'self' https:\/\/github\.com/,
  );
});

test('sans compte, impossible de lancer un test, de voir un rapport ou des sites', async () => {
  const { env, sent } = testEnv();
  const form = await app.request('/scans', post({ url: APP }), env);
  assert.equal(form.status, 303);
  assert.equal(form.headers.get('location'), '/');
  assert.equal((await app.request('/sites', {}, env)).headers.get('location'), '/');
  assert.equal((await app.request(`/scans/${SCAN_ID}`, {}, env)).headers.get('location'), '/');
  assert.equal((await app.request('/rapports', {}, env)).headers.get('location'), '/');
  const api = await app.request(
    '/api/scans',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"url":"https://mon-app.fr"}',
    },
    env,
  );
  assert.equal(api.status, 401);
  assert.deepEqual(sent, []);
});

test("connecté, on lance le test d'un site vérifié et on arrive sur son rapport", async () => {
  const { env, db, sent } = testEnv();
  const { cookie } = await owner(env, db);
  const home = await (await app.request('/', get(cookie), env)).text();
  assert.match(home, /action="\/scans"/);
  const response = await app.request('/scans', post({ url: `${APP}/tableau` }, cookie), env);
  assert.equal(response.status, 303);
  const id = /^\/scans\/([0-9a-f-]{36})$/.exec(response.headers.get('location') ?? '')?.[1];
  assert.ok(id, 'redirection vers /scans/<id>');
  assert.deepEqual(sent, [{ scanId: id, kind: 'page' }]);
  assert.equal((await app.request(`/scans/${id}`, get(cookie), env)).status, 200);
});

test("une app dont la propriété n'est pas prouvée n'est pas testée", async () => {
  const { env, db, sent } = testEnv();
  const { cookie } = await owner(env, db);
  const response = await app.request('/scans', post({ url: 'https://autre-app.fr' }, cookie), env);
  assert.equal(response.status, 403);
  assert.match(await response.text(), /class="error"[\s\S]*?href="\/sites"/);
  assert.deepEqual(sent, []);
});

test("une adresse refusée réaffiche le formulaire avec l'erreur, sans lancer de scan", async () => {
  const { env, db, sent } = testEnv();
  const { cookie } = await owner(env, db);
  const response = await app.request('/scans', post({ url: 'https://127.0.0.1' }, cookie), env);
  assert.equal(response.status, 400);
  const page = await response.text();
  assert.match(page, /aria-invalid="true"/);
  assert.match(page, /value="https:\/\/127\.0\.0\.1"/);
  assert.deepEqual(sent, []);
});

test('un formulaire envoyé depuis un autre site est refusé (CSRF)', async () => {
  const { env, db, sent } = testEnv();
  const { cookie } = await owner(env, db);
  const response = await app.request(
    '/scans',
    post({ url: APP }, cookie, 'https://evil.example'),
    env,
  );
  assert.equal(response.status, 403);
  assert.deepEqual(sent, []);
});

test(`au-delà de ${USER_DAILY_SCANS} tests en 24 heures, le compte doit attendre`, async () => {
  const { env, db, sent } = testEnv();
  const { userId, cookie } = await owner(env, db);
  for (let n = 0; n < USER_DAILY_SCANS; n++)
    await createScan(db, scanId(n), `${APP}/`, Date.now(), userId);
  const response = await app.request('/scans', post({ url: APP }, cookie), env);
  assert.equal(response.status, 429);
  assert.match(await response.text(), /24 heures/);
  assert.deepEqual(sent, []);
});

test(`au-delà de ${DAILY_SCANS} tests en 24 heures sur tout Leaktight, plus personne ne lance de test`, async () => {
  const { env, db, sent } = testEnv();
  const { cookie } = await owner(env, db);
  for (let n = 0; n < DAILY_SCANS; n++)
    await createScan(db, scanId(n), 'https://ailleurs.fr/', Date.now());
  const response = await app.request('/scans', post({ url: APP }, cookie), env);
  assert.equal(response.status, 429);
  assert.deepEqual(sent, []);
});

test('le rapport se recharge seul pendant le test, plus une fois fini', async () => {
  const { env, db } = testEnv();
  const { userId, cookie } = await owner(env, db);
  await createScan(db, SCAN_ID, `${APP}/`, 0, userId);
  const running = await (await app.request(`/scans/${SCAN_ID}`, get(cookie), env)).text();
  assert.match(running, /http-equiv="refresh"/);
  await markScanDone(db, SCAN_ID, 1);
  const done = await (await app.request(`/scans/${SCAN_ID}`, get(cookie), env)).text();
  assert.doesNotMatch(done, /http-equiv="refresh"/);
  assert.match(done, /Aucune fuite trouvée/);
});

test('le contenu venu du site scanné est échappé, jamais injecté en HTML', async () => {
  const { env, db } = testEnv();
  const { userId, cookie } = await owner(env, db);
  await createScan(db, SCAN_ID, `${APP}/`, 0, userId);
  await addFindings(db, SCAN_ID, [
    {
      id: 'secret:test',
      severity: 'critical',
      title: '<script>alert(1)</script>',
      detail: '<img src=x onerror=alert(1)>',
      fix: 'ok',
    },
  ]);
  const page = await (await app.request(`/scans/${SCAN_ID}`, get(cookie), env)).text();
  assert.ok(!page.includes('<script>alert(1)'));
  assert.ok(!page.includes('<img src=x'));
  assert.match(page, /&lt;script&gt;alert\(1\)/);
});

test("le rapport d'un autre compte est introuvable, comme un rapport inexistant", async () => {
  const { env, db } = testEnv();
  const { userId } = await owner(env, db);
  const other = await signIn(env, 'autre@ailleurs.fr');
  await createScan(db, SCAN_ID, `${APP}/`, 0, userId);
  assert.equal((await app.request(`/scans/${SCAN_ID}`, get(other.cookie), env)).status, 404);
  const missing = '00000000-0000-4000-8000-00000000dead';
  assert.equal((await app.request(`/scans/${missing}`, get(other.cookie), env)).status, 404);
  const api = await app.request(`/api/scans/${SCAN_ID}`, get(other.cookie), env);
  assert.equal(api.status, 404);
  assert.deepEqual(await api.json(), { error: 'scan introuvable' });
});

test('la déconnexion ferme la session', async () => {
  const { env, db } = testEnv();
  const { cookie } = await owner(env, db);
  const response = await app.request('/logout', post({}, cookie), env);
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/');
  assert.equal((await app.request('/sites', get(cookie), env)).headers.get('location'), '/');
});

test('« Mes rapports » liste ses propres tests, du plus récent au plus ancien', async () => {
  const { env, db } = testEnv();
  const { userId, cookie } = await owner(env, db);
  const other = await signIn(env, 'autre@ailleurs.fr');
  await createScan(db, scanId(1), `${APP}/`, 1_000, userId);
  await createScan(db, scanId(2), `${APP}/tableau`, 2_000, userId);
  await addFindings(db, scanId(2), [
    { id: 'secret:x', severity: 'critical', title: 't', detail: 'd', fix: 'f' },
  ]);
  await markScanDone(db, scanId(2), 2_500);
  await createScan(db, scanId(3), 'https://secret-de-bob.fr/', 3_000, other.userId);
  const page = await (await app.request('/rapports', get(cookie), env)).text();
  const newest = page.indexOf(`href="/scans/${scanId(2)}"`);
  const oldest = page.indexOf(`href="/scans/${scanId(1)}"`);
  assert.ok(newest > 0 && oldest > newest, 'les deux rapports, le plus récent en premier');
  assert.match(page, /1 problème trouvé, dont 1 critique/);
  assert.match(page, /Test en cours/);
  assert.doesNotMatch(page, /secret-de-bob/);
});

test('sans rapport, la page dit comment en obtenir un', async () => {
  const { env, db } = testEnv();
  const { cookie } = await owner(env, db);
  const page = await (await app.request('/rapports', get(cookie), env)).text();
  assert.match(page, /Aucun rapport/);
  assert.match(page, /href="\/sites"/);
});
