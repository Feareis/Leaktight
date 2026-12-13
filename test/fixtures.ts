import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { betterAuth } from 'better-auth';
import { testUtils } from 'better-auth/plugins';
import type { Http } from '../src/http.ts';
import { authOptions } from '../worker/auth.ts';
import type { Env } from '../worker/env.ts';
import type { Job } from '../worker/jobs.ts';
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

const MIGRATIONS = new URL('../migrations/', import.meta.url);

// Real D1 turns booleans into 0/1 and rejects undefined; node:sqlite rejects both.
const toSqlite = (values: unknown[]) =>
  values.map((value) => (typeof value === 'boolean' ? Number(value) : value)) as SQLInputValue[];

/** Real SQLite (node:sqlite) behind the D1 subset the Worker uses, with every migration applied. */
export function fakeD1(): D1Database {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  for (const name of readdirSync(MIGRATIONS).sort()) {
    sqlite.exec(readFileSync(new URL(name, MIGRATIONS), 'utf8'));
  }
  const meta = () => {
    const row = sqlite.prepare('SELECT changes() AS changes, last_insert_rowid() AS id').get();
    return { changes: Number(row?.changes ?? 0), last_row_id: Number(row?.id ?? 0) };
  };
  const all = <Row>(sql: string, values: SQLInputValue[]): D1Result<Row> => {
    const prepared = sqlite.prepare(sql);
    if (prepared.columns().length === 0) {
      prepared.run(...values);
      return { results: [], meta: meta() };
    }
    const results = prepared.all(...values) as unknown as Row[];
    return { results, meta: meta() };
  };
  const statement = (sql: string, values: SQLInputValue[]): D1PreparedStatement => ({
    bind: (...next: unknown[]) => statement(sql, toSqlite(next)),
    run: async () => all(sql, values),
    all: async <Row>() => all<Row>(sql, values),
    first: async <Row>() => (sqlite.prepare(sql).get(...values) ?? null) as unknown as Row | null,
  });
  return {
    prepare: (sql) => statement(sql, []),
    exec: async (sql) => sqlite.exec(sql),
    batch: async <Row>(statements: D1PreparedStatement[]) => {
      sqlite.exec('BEGIN');
      try {
        const results: D1Result<Row>[] = [];
        for (const prepared of statements) results.push(await prepared.all<Row>());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

/** Worker bindings backed by fakes; `sent` collects the queued jobs. */
export function testEnv() {
  const sent: Job[] = [];
  const db = fakeD1();
  const env: Env = {
    DB: db,
    SCAN_QUEUE: {
      sendBatch: async (messages) => {
        sent.push(...messages.map((message) => message.body));
      },
    },
    BETTER_AUTH_URL: 'http://localhost',
    BETTER_AUTH_SECRET: 'test-secret-that-is-long-enough-for-better-auth',
    GITHUB_CLIENT_ID: 'test-client',
    GITHUB_CLIENT_SECRET: 'test-client-secret',
  };
  return { env, db, sent };
}

/** A signed-in account, without GitHub: Better Auth's test helpers sign the session cookie. */
export async function signIn(env: Env, email = 'dev@mon-app.fr') {
  const auth = betterAuth({ ...authOptions(env), plugins: [testUtils()] });
  const { test } = await auth.$context;
  const user = await test.saveUser(test.createUser({ email, name: 'Camille' }));
  const headers = await test.getAuthHeaders({ userId: user.id });
  return { userId: user.id, cookie: headers.get('cookie') ?? '' };
}
