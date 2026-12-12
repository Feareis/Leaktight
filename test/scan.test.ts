import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Http } from '../src/http.ts';
import { formatReport } from '../src/report.ts';
import { scan } from '../src/scan.ts';
import {
  ANON_KEY,
  fakeHttp,
  INDEX_HTML,
  SECURE_HEADERS,
  SERVICE_KEY,
  STRIPE_KEY,
  SUPABASE,
  vulnerableSite,
} from './fixtures.ts';

test("détecte chaque faille de l'app vulnérable, et seulement celles-là", async () => {
  const { http } = vulnerableSite();
  const { findings, errors } = await scan('https://vuln.test/', http);
  assert.deepEqual(errors, []);
  assert.deepEqual(findings.map((finding) => finding.id).sort(), [
    'exposed:/.env',
    'exposed:/.git',
    'exposed:sourcemap',
    'headers:missing',
    'secret:stripe-secret',
    'secret:supabase-service-role',
    'supabase:table:invoices',
    'supabase:table:profiles',
  ]);
});

test('ne télécharge jamais les données des tables, seulement leur nombre de lignes', async () => {
  const { http, calls } = vulnerableSite();
  await scan('https://vuln.test/', http);
  const databaseCalls = calls.filter((call) => call.url.startsWith(`${SUPABASE}/rest/v1/`));
  assert.ok(databaseCalls.length > 0);
  assert.ok(databaseCalls.every((call) => call.method === 'HEAD'));
  assert.ok(!databaseCalls.some((call) => call.url.includes('/avatars')), 'avatars est un bucket');
});

test('le rapport masque les secrets trouvés', async () => {
  const { http } = vulnerableSite();
  const report = formatReport(await scan('https://vuln.test/', http));
  assert.ok(!report.includes(STRIPE_KEY));
  assert.ok(!report.includes(SERVICE_KEY));
  assert.match(report, /profiles/);
  assert.match(report, /CNIL/);
});

test('aucun faux positif sur une app saine qui renvoie index.html partout (SPA)', async () => {
  const { http } = fakeHttp(
    {
      'https://clean.test/assets/index-abc.js': {
        body: `const u="${SUPABASE}",k="${ANON_KEY}";db.from("profiles").select("*");`,
      },
      [`${SUPABASE}/rest/v1/profiles`]: { headers: { 'content-range': '*/0' } },
    },
    { body: INDEX_HTML, headers: SECURE_HEADERS },
  );
  const result = await scan('https://clean.test/', http);
  assert.deepEqual(result, { target: 'https://clean.test/', findings: [], errors: [] });
});

test('une vérification qui plante est signalée dans le rapport, pas avalée', async () => {
  const { http: siteHttp } = vulnerableSite();
  const http: Http = async (url, init) => {
    if (url.startsWith(SUPABASE)) throw new TypeError('fetch failed');
    return siteHttp(url, init);
  };
  const { findings, errors } = await scan('https://vuln.test/', http);
  assert.equal(errors.length, 1);
  assert.match(errors[0] ?? '', /Supabase/);
  assert.ok(findings.some((finding) => finding.id === 'secret:stripe-secret'));
});
