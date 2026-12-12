import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Http } from '../src/http.ts';
import { formatReport } from '../src/report.ts';
import { scan } from '../src/scan.ts';

interface Route {
  status?: number;
  body?: string;
  headers?: Record<string, string>;
}
interface Call {
  url: string;
  method: string;
}

const SUPABASE = 'https://abcdefghijklmnopqrst.supabase.co';
const b64url = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
const fakeJwt = (role: string) =>
  `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ iss: 'supabase', role })}.${'s'.repeat(43)}`;
const ANON_KEY = fakeJwt('anon');
const SERVICE_KEY = fakeJwt('service_role');
// Assemblée à l'exécution pour que les scanners de secrets (GitHub, gitleaks) ne bloquent pas le dépôt.
const STRIPE_KEY = ['sk', 'live', 'T3stT3stT3stT3stT3stT3st'].join('_');

function fakeHttp(routes: Record<string, Route>, fallback: Route = { status: 404 }) {
  const calls: Call[] = [];
  const http: Http = async (url, init) => {
    const method = init?.method ?? 'GET';
    calls.push({ url, method });
    const { origin, pathname } = new URL(url);
    const route = routes[origin + pathname] ?? fallback;
    const body = method === 'HEAD' ? null : (route.body ?? '');
    return new Response(body, { status: route.status ?? 200, headers: route.headers ?? {} });
  };
  return { http, calls };
}

const indexHtml =
  '<!doctype html><html><head><script type="module" crossorigin src="/assets/index-abc.js"></script></head><body><div id="root"></div></body></html>';

const mainBundle = [
  `const u="${SUPABASE}",k="${ANON_KEY}",admin="${SERVICE_KEY}";`,
  `fetch("https://api.stripe.com/v1/charges",{headers:{Authorization:"Bearer ${STRIPE_KEY}"}});`,
  'db.from("profiles").select("*");db.from("todos").select("id");db.storage.from("avatars");',
  'const Admin=()=>import("./Admin-x1.js");',
].join('\n');

function vulnerableSite() {
  return fakeHttp({
    'https://vuln.test/': { body: indexHtml },
    'https://vuln.test/assets/index-abc.js': { body: mainBundle },
    'https://vuln.test/assets/Admin-x1.js': { body: 'db.from("invoices").select("*");' },
    'https://vuln.test/assets/index-abc.js.map': {
      body: '{"version":3,"sources":["src/main.tsx"],"mappings":"AAAA"}',
    },
    'https://vuln.test/.env': { body: 'VITE_SUPABASE_URL=x\nSTRIPE_SECRET=y\n' },
    'https://vuln.test/.git/config': { body: '[core]\n\trepositoryformatversion = 0\n' },
    [`${SUPABASE}/rest/v1/profiles`]: { headers: { 'content-range': '*/42' } },
    [`${SUPABASE}/rest/v1/todos`]: { headers: { 'content-range': '*/0' } },
    [`${SUPABASE}/rest/v1/invoices`]: { headers: { 'content-range': '0-6/7' } },
  });
}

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
  const secureHeaders = {
    'strict-transport-security': 'max-age=63072000',
    'content-security-policy': "default-src 'self'; frame-ancestors 'none'",
    'x-content-type-options': 'nosniff',
  };
  const { http } = fakeHttp(
    {
      'https://clean.test/assets/index-abc.js': {
        body: `const u="${SUPABASE}",k="${ANON_KEY}";db.from("profiles").select("*");`,
      },
      [`${SUPABASE}/rest/v1/profiles`]: { headers: { 'content-range': '*/0' } },
    },
    { body: indexHtml, headers: secureHeaders },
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
