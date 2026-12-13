import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getMigrations } from 'better-auth/db/migration';
import { authOptions } from '../worker/auth.ts';
import { createApp } from '../worker/index.ts';
import { addSite, listSites, proveOwnership, recordCheck } from '../worker/sites.ts';
import { createScan, expireScans, getScan, markScanDone } from '../worker/store.ts';
import { fakeHttp, signIn, testEnv } from './fixtures.ts';

const APP = 'https://mon-app.fr';
const TOKEN = 'leaktight-0123456789abcdef0123456789abcdef';
const DOH = 'https://cloudflare-dns.com/dns-query';
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

function post(fields: Record<string, string>, cookie: string): RequestInit {
  return {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      origin: 'http://localhost',
      cookie,
    },
    body: new URLSearchParams(fields).toString(),
  };
}

test('les tables SQL correspondent exactement à ce que Better Auth attend', async () => {
  const { toBeCreated, toBeAdded } = await getMigrations(authOptions(testEnv().env));
  assert.deepEqual({ toBeCreated, toBeAdded }, { toBeCreated: [], toBeAdded: [] });
});

test('un site ajouté affiche sa preuve à publier, puis passe vérifié', async () => {
  const { env } = testEnv();
  const { cookie } = await signIn(env);
  const app = createApp(fakeHttp({}).http);
  const added = await app.request('/sites', post({ url: `${APP}/tableau` }, cookie), env);
  assert.equal(added.status, 303);
  const pending = await (await app.request('/sites', { headers: { cookie } }, env)).text();
  const token = /leaktight-[0-9a-f]{32}/.exec(pending)?.[0];
  assert.ok(token, 'jeton affiché');
  assert.match(pending, /&lt;meta name=&quot;leaktight-verification&quot;/);
  assert.match(pending, /En attente de preuve/);

  const page = `<html><head><meta name="leaktight-verification" content="${token}"></head></html>`;
  const site = createApp(fakeHttp({ [`${APP}/`]: { body: page } }).http);
  const checked = await site.request('/sites/verify', post({ origin: APP }, cookie), env);
  assert.equal(checked.status, 303);
  const verified = await (await app.request('/sites', { headers: { cookie } }, env)).text();
  assert.match(verified, /Propriété vérifiée/);
  assert.match(verified, /Lancer le test/);
});

test('sans preuve publiée, le site reste en attente, la page dit ce qui manque, et on attend avant de réessayer', async () => {
  const { env } = testEnv();
  const { cookie } = await signIn(env);
  const app = createApp(fakeHttp({}).http);
  await app.request('/sites', post({ url: APP }, cookie), env);
  const failed = await app.request('/sites/verify', post({ origin: APP }, cookie), env);
  assert.equal(failed.status, 422);
  const page = await failed.text();
  assert.match(page, /balise meta/i);
  assert.match(page, /leaktight\.txt/);
  assert.match(page, /_leaktight\.mon-app\.fr/);
  const again = await app.request('/sites/verify', post({ origin: APP }, cookie), env);
  assert.equal(again.status, 429);
});

test('on ne vérifie que ses propres sites', async () => {
  const { env } = testEnv();
  const alice = await signIn(env, 'alice@mon-app.fr');
  const bob = await signIn(env, 'bob@ailleurs.fr');
  const { http, calls } = fakeHttp({});
  const app = createApp(http);
  await app.request('/sites', post({ url: APP }, alice.cookie), env);
  const response = await app.request('/sites/verify', post({ origin: APP }, bob.cookie), env);
  assert.equal(response.status, 404);
  assert.deepEqual(calls, []);
});

test('la balise meta prouve la propriété ; le jeton seul dans le texte de la page, non', async () => {
  const meta = `<head><meta content="${TOKEN}" name='leaktight-verification' /></head>`;
  const good = fakeHttp({ [`${APP}/`]: { body: meta } });
  assert.equal((await proveOwnership(good.http, APP, TOKEN)).proven, true);
  // Anyone can get text onto some pages (comments, profiles): only a real tag counts.
  const text = `<p>${TOKEN}</p><meta name="description" content="${TOKEN}">`;
  const bad = fakeHttp({ [`${APP}/`]: { body: text } });
  assert.equal((await proveOwnership(bad.http, APP, TOKEN)).proven, false);
});

test('le fichier .well-known doit contenir exactement le jeton, pas une page de SPA', async () => {
  const file = `${APP}/.well-known/leaktight.txt`;
  const good = fakeHttp({ [file]: { body: `${TOKEN}\n` } });
  assert.equal((await proveOwnership(good.http, APP, TOKEN)).proven, true);
  const spa = fakeHttp({}, { status: 200, body: `<html><body>${TOKEN}</body></html>` });
  assert.equal((await proveOwnership(spa.http, APP, TOKEN)).proven, false);
});

test("l'enregistrement DNS TXT est lu en DNS-over-HTTPS", async () => {
  const answer = JSON.stringify({ Answer: [{ type: 16, data: `"${TOKEN}"` }] });
  const { http, calls } = fakeHttp({ [DOH]: { body: answer } });
  const result = await proveOwnership(http, APP, TOKEN);
  assert.deepEqual(result, { proven: true, problems: [] });
  assert.ok(calls.some((call) => call.url.includes('name=_leaktight.mon-app.fr')));
});

test('le ménage clôt les tests bloqués et efface les rapports de plus de 30 jours', async () => {
  const { db } = testEnv();
  const now = 100 * DAY;
  const stuck = '00000000-0000-4000-8000-000000000001';
  const fresh = '00000000-0000-4000-8000-000000000002';
  const old = '00000000-0000-4000-8000-000000000003';
  await createScan(db, stuck, `${APP}/`, now - 20 * MINUTE);
  await createScan(db, fresh, `${APP}/`, now - MINUTE);
  await createScan(db, old, `${APP}/`, now - 31 * DAY);
  await markScanDone(db, old, now - 31 * DAY);
  await expireScans(db, now);
  const interrupted = await getScan(db, stuck, null);
  assert.equal(interrupted?.status, 'done');
  assert.match(interrupted?.errors[0] ?? '', /interrompu/);
  assert.equal((await getScan(db, fresh, null))?.status, 'running');
  assert.equal(await getScan(db, old, null), undefined);
});

test('retirer un site le sort de la liste et bloque ses tests', async () => {
  const { env, db, sent } = testEnv();
  const { userId, cookie } = await signIn(env);
  const app = createApp(fakeHttp({}).http);
  await addSite(db, userId, APP, 0);
  await recordCheck(db, userId, APP, 0, true);
  const removed = await app.request('/sites/remove', post({ origin: APP }, cookie), env);
  assert.equal(removed.status, 303);
  assert.equal(removed.headers.get('location'), '/sites');
  assert.deepEqual(await listSites(db, userId), []);
  const scan = await app.request('/scans', post({ url: APP }, cookie), env);
  assert.equal(scan.status, 403);
  assert.deepEqual(sent, []);
});

test("on ne peut pas retirer le site d'un autre compte", async () => {
  const { env, db } = testEnv();
  const alice = await signIn(env, 'alice@mon-app.fr');
  const bob = await signIn(env, 'bob@ailleurs.fr');
  await addSite(db, alice.userId, APP, 0);
  const app = createApp(fakeHttp({}).http);
  const response = await app.request('/sites/remove', post({ origin: APP }, bob.cookie), env);
  assert.equal(response.status, 404);
  assert.equal((await listSites(db, alice.userId)).length, 1);
});

const count = async (db: ReturnType<typeof testEnv>['db'], sql: string, id: string) =>
  (await db.prepare(sql).bind(id).first<{ n: number }>())?.n;

test('la page compte demande de cocher une confirmation avant de supprimer', async () => {
  const { env } = testEnv();
  const { userId, cookie } = await signIn(env);
  const app = createApp(fakeHttp({}).http);
  const page = await (await app.request('/compte', { headers: { cookie } }, env)).text();
  assert.match(page, /action="\/compte\/supprimer"/);
  assert.match(page, /type="checkbox"[^>]*name="confirm"/);
  const unconfirmed = await app.request('/compte/supprimer', post({}, cookie), env);
  assert.equal(unconfirmed.status, 400);
  assert.equal(await count(env.DB, 'SELECT COUNT(*) AS n FROM "user" WHERE id = ?', userId), 1);
});

test('supprimer son compte efface la session, les sites et les rapports, et rien chez les autres', async () => {
  const { env, db } = testEnv();
  const alice = await signIn(env, 'alice@mon-app.fr');
  const bob = await signIn(env, 'bob@ailleurs.fr');
  await addSite(db, alice.userId, APP, 0);
  await addSite(db, bob.userId, 'https://ailleurs.fr', 0);
  await createScan(db, '00000000-0000-4000-8000-000000000001', `${APP}/`, 0, alice.userId);
  await createScan(
    db,
    '00000000-0000-4000-8000-000000000002',
    'https://ailleurs.fr/',
    0,
    bob.userId,
  );
  const app = createApp(fakeHttp({}).http);

  const response = await app.request(
    '/compte/supprimer',
    post({ confirm: 'oui' }, alice.cookie),
    env,
  );
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/');
  for (const sql of [
    'SELECT COUNT(*) AS n FROM "user" WHERE id = ?',
    'SELECT COUNT(*) AS n FROM session WHERE "userId" = ?',
    'SELECT COUNT(*) AS n FROM account WHERE "userId" = ?',
    'SELECT COUNT(*) AS n FROM sites WHERE user_id = ?',
    'SELECT COUNT(*) AS n FROM scans WHERE user_id = ?',
  ]) {
    assert.equal(await count(db, sql, alice.userId), 0, sql);
  }
  const gone = await app.request('/sites', { headers: { cookie: alice.cookie } }, env);
  assert.equal(gone.headers.get('location'), '/');
  assert.equal(await count(db, 'SELECT COUNT(*) AS n FROM sites WHERE user_id = ?', bob.userId), 1);
  assert.equal(await count(db, 'SELECT COUNT(*) AS n FROM scans WHERE user_id = ?', bob.userId), 1);
});

test('une session trop ancienne doit se reconnecter avant de supprimer le compte', async () => {
  const { env, db } = testEnv();
  const { userId, cookie } = await signIn(env);
  await db
    .prepare('UPDATE session SET "createdAt" = ? WHERE "userId" = ?')
    .bind(new Date(Date.now() - 2 * DAY).toISOString(), userId)
    .run();
  const app = createApp(fakeHttp({}).http);
  const response = await app.request('/compte/supprimer', post({ confirm: 'oui' }, cookie), env);
  assert.equal(response.status, 403);
  assert.match(await response.text(), /reconnecte-toi/);
  assert.equal(await count(db, 'SELECT COUNT(*) AS n FROM "user" WHERE id = ?', userId), 1);
});
