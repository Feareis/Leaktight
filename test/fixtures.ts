import { readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { Http } from '../src/http.ts';
import type { D1Database, D1PreparedStatement, D1Result } from '../worker/store.ts';

export interface Route {
  status?: number;
  body?: string;
  headers?: Record<string, string>;
}
export interface Call {
  url: string;
  method: string;
}

export const SUPABASE = 'https://abcdefghijklmnopqrst.supabase.co';
const b64url = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
const fakeJwt = (role: string) =>
  `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ iss: 'supabase', role })}.${'s'.repeat(43)}`;
export const ANON_KEY = fakeJwt('anon');
export const SERVICE_KEY = fakeJwt('service_role');
// Assembled at runtime so secret scanners (GitHub, gitleaks) don't block the repository.
export const STRIPE_KEY = ['sk', 'live', 'T3stT3stT3stT3stT3stT3st'].join('_');

export const SECURE_HEADERS = {
  'strict-transport-security': 'max-age=63072000',
  'content-security-policy': "default-src 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
};

export function fakeHttp(routes: Record<string, Route>, fallback: Route = { status: 404 }) {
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

export const INDEX_HTML =
  '<!doctype html><html><head><script type="module" crossorigin src="/assets/index-abc.js"></script></head><body><div id="root"></div></body></html>';

const MAIN_BUNDLE = [
  `const u="${SUPABASE}",k="${ANON_KEY}",admin="${SERVICE_KEY}";`,
  `fetch("https://api.stripe.com/v1/charges",{headers:{Authorization:"Bearer ${STRIPE_KEY}"}});`,
  'db.from("profiles").select("*");db.from("todos").select("id");db.storage.from("avatars");',
  'const Admin=()=>import("./Admin-x1.js");',
].join('\n');

/** An AI-built app with every mistake Leaktight looks for (lazy chunk included). */
export function vulnerableSite() {
  return fakeHttp({
    'https://vuln.test/': { body: INDEX_HTML },
    'https://vuln.test/assets/index-abc.js': { body: MAIN_BUNDLE },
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

/** A large app: 70 scripts and 140 readable tables, beyond every cap. */
export function bigSite() {
  const paths = Array.from({ length: 70 }, (_, index) => `/assets/s${index}.js`);
  const tags = paths.map((path) => `<script type="module" src="${path}"></script>`).join('');
  const routes: Record<string, Route> = {
    'https://big.test/': { body: `<html><head>${tags}</head></html>` },
  };
  for (const [index, path] of paths.entries()) {
    const config = index === 0 ? `const u="${SUPABASE}",k="${ANON_KEY}";` : '';
    routes[`https://big.test${path}`] = {
      body: `${config}db.from("t${index}a");db.from("t${index}b");`,
    };
    for (const suffix of ['a', 'b']) {
      routes[`${SUPABASE}/rest/v1/t${index}${suffix}`] = { headers: { 'content-range': '*/1' } };
    }
  }
  return fakeHttp(routes);
}

/** Real SQLite (node:sqlite) behind the D1 subset the Worker uses, with the real migration. */
export function fakeD1(): D1Database {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  sqlite.exec(readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8'));
  const statement = (sql: string, values: SQLInputValue[]): D1PreparedStatement => ({
    bind: (...next: unknown[]) => statement(sql, next as SQLInputValue[]),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values).changes) } }),
    all: async <Row>() => ({ results: sqlite.prepare(sql).all(...values) as unknown as Row[] }),
    first: async <Row>() => (sqlite.prepare(sql).get(...values) ?? null) as unknown as Row | null,
  });
  return {
    prepare: (sql) => statement(sql, []),
    batch: async (statements) => {
      sqlite.exec('BEGIN');
      try {
        const results: D1Result[] = [];
        for (const prepared of statements) results.push(await prepared.run());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
}
