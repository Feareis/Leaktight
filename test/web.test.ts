import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkHeaders } from '../src/checks/headers.ts';
import { app } from '../worker/index.ts';
import type { Job } from '../worker/jobs.ts';
import { addFindings, createScan, markScanDone } from '../worker/store.ts';
import { fakeD1 } from './fixtures.ts';

const SCAN_ID = '00000000-0000-4000-8000-000000000002';
const ORIGIN = 'http://localhost';

function bindings() {
  const sent: Job[] = [];
  const DB = fakeD1();
  const SCAN_QUEUE = {
    sendBatch: async (messages: { body: Job }[]) => {
      sent.push(...messages.map((message) => message.body));
    },
  };
  return { env: { DB, SCAN_QUEUE }, sent, db: DB };
}

function submit(url: string, origin = ORIGIN): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin },
    body: new URLSearchParams({ url }).toString(),
  };
}

test("l'accueil propose le test et passe lui-même la vérification des en-têtes", async () => {
  const response = await app.request('/', {}, bindings().env);
  assert.equal(response.status, 200);
  assert.match(await response.text(), /<form[^>]*action="\/scans"/);
  assert.deepEqual(checkHeaders('https://leaktight.fr/', response.headers), []);
});

test('une adresse valide lance un scan et redirige vers son rapport', async () => {
  const { env, sent } = bindings();
  const response = await app.request('/scans', submit('https://mon-app.fr'), env);
  assert.equal(response.status, 303);
  const id = /^\/scans\/([0-9a-f-]{36})$/.exec(response.headers.get('location') ?? '')?.[1];
  assert.ok(id, 'redirection vers /scans/<id>');
  assert.deepEqual(sent, [{ scanId: id, kind: 'page' }]);
});

test("une adresse refusée réaffiche le formulaire avec l'erreur, sans lancer de scan", async () => {
  const { env, sent } = bindings();
  const response = await app.request('/scans', submit('https://127.0.0.1'), env);
  assert.equal(response.status, 400);
  const page = await response.text();
  assert.match(page, /aria-invalid="true"/);
  assert.match(page, /value="https:\/\/127\.0\.0\.1"/);
  assert.deepEqual(sent, []);
});

test('un formulaire envoyé depuis un autre site est refusé (CSRF)', async () => {
  const { env, sent } = bindings();
  const response = await app.request(
    '/scans',
    submit('https://mon-app.fr', 'https://evil.example'),
    env,
  );
  assert.equal(response.status, 403);
  assert.deepEqual(sent, []);
});

test('le rapport se recharge seul pendant le test, plus une fois fini', async () => {
  const { env, db } = bindings();
  await createScan(db, SCAN_ID, 'https://mon-app.fr/', 0);
  const running = await (await app.request(`/scans/${SCAN_ID}`, {}, env)).text();
  assert.match(running, /http-equiv="refresh"/);
  await markScanDone(db, SCAN_ID, 1);
  const done = await (await app.request(`/scans/${SCAN_ID}`, {}, env)).text();
  assert.doesNotMatch(done, /http-equiv="refresh"/);
  assert.match(done, /Aucune fuite trouvée/);
});

test('le contenu venu du site scanné est échappé, jamais injecté en HTML', async () => {
  const { env, db } = bindings();
  await createScan(db, SCAN_ID, 'https://mon-app.fr/', 0);
  await addFindings(db, SCAN_ID, [
    {
      id: 'secret:test',
      severity: 'critical',
      title: '<script>alert(1)</script>',
      detail: '<img src=x onerror=alert(1)>',
      fix: 'ok',
    },
  ]);
  const page = await (await app.request(`/scans/${SCAN_ID}`, {}, env)).text();
  assert.ok(!page.includes('<script>alert(1)'));
  assert.ok(!page.includes('<img src=x'));
  assert.match(page, /&lt;script&gt;alert\(1\)/);
});

test('un rapport inexistant donne une 404, en HTML comme en JSON', async () => {
  const { env } = bindings();
  const missingId = '00000000-0000-4000-8000-00000000dead';
  assert.equal((await app.request(`/scans/${missingId}`, {}, env)).status, 404);
  const api = await app.request(`/api/scans/${missingId}`, {}, env);
  assert.equal(api.status, 404);
  assert.deepEqual(await api.json(), { error: 'scan introuvable' });
});
