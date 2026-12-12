import type { Finding } from '../finding.ts';
import { type Http, TIMEOUT_MS } from '../http.ts';
import type { Script } from '../page.ts';
import { JWT, jwtRole } from './secrets.ts';

export const MAX_TABLES = 100;
const PROJECT_URL = /https:\/\/[a-z0-9]{20}\.supabase\.co/;
const PUBLISHABLE_KEY = /\bsb_publishable_[\w-]{20,}/;
// `.from("x")` queries a table, `.storage.from("x")` a bucket: the lookbehind skips buckets.
const TABLE_QUERY = /(?<!storage)\.from\(\s*["'`]([\w-]{1,63})["'`]\s*\)/g;

export interface SupabaseFacts {
  projectUrl: string | undefined;
  key: string | undefined;
  tables: string[];
}

/** What a piece of JavaScript reveals about its Supabase project: URL, public key, tables. */
export function extractSupabase(code: string): SupabaseFacts {
  const tables = [...code.matchAll(TABLE_QUERY)].flatMap(([, table]) => (table ? [table] : []));
  return {
    projectUrl: PROJECT_URL.exec(code)?.[0],
    key: publicKey(code),
    tables: [...new Set(tables)],
  };
}

export async function checkSupabase(http: Http, scripts: Script[]): Promise<Finding[]> {
  const facts = extractSupabase(scripts.map((script) => script.code).join('\n'));
  if (!facts.projectUrl || !facts.key) return [];
  return readableTables(http, facts.projectUrl, facts.key, facts.tables.slice(0, MAX_TABLES));
}

/** One finding per table that any visitor can read with the app's public key. */
export async function readableTables(
  http: Http,
  projectUrl: string,
  key: string,
  tables: string[],
): Promise<Finding[]> {
  const findings: Finding[] = [];
  for (const table of tables) {
    const rows = await countReadableRows(http, projectUrl, key, table);
    // 0 rows is ambiguous (RLS blocking, or an empty table) and telling them apart would need
    // a write, so only a non-empty readable table is reported.
    if (rows > 0) findings.push(readableTableFinding(table, rows));
  }
  return findings;
}

function publicKey(code: string): string | undefined {
  const publishable = PUBLISHABLE_KEY.exec(code)?.[0];
  if (publishable) return publishable;
  return [...code.matchAll(JWT)].map(([token]) => token).find((token) => jwtRole(token) === 'anon');
}

/** HEAD + `count=exact`: learns how many rows any visitor can read without downloading one. */
async function countReadableRows(
  http: Http,
  projectUrl: string,
  key: string,
  table: string,
): Promise<number> {
  const headers: Record<string, string> = { apikey: key, Prefer: 'count=exact' };
  // Legacy anon keys are JWTs also sent as bearer; new publishable keys go in `apikey` only.
  if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
  const response = await http(`${projectUrl}/rest/v1/${encodeURIComponent(table)}?select=*`, {
    method: 'HEAD',
    headers,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (response.status !== 200 && response.status !== 206) return 0;
  const total = Number(response.headers.get('content-range')?.split('/')[1]);
  return Number.isFinite(total) ? total : 0;
}

function readableTableFinding(table: string, rows: number): Finding {
  return {
    id: `supabase:table:${table}`,
    severity: 'critical',
    title: `Table « ${table} » lisible par n'importe qui (${rows} lignes)`,
    detail:
      "Avec la clé publique présente dans ton app, n'importe quel visiteur peut lire cette table. Si elle contient des données personnelles qui ont pu être consultées, c'est une violation de données au sens du RGPD : à notifier en principe à la CNIL sous 72 h (art. 33).",
    fix: `Active RLS : ALTER TABLE public."${table}" ENABLE ROW LEVEL SECURITY; puis crée des policies qui limitent la lecture (ex. using (auth.uid() = user_id)). Si RLS est déjà active, une policy en using (true) laisse tout passer.`,
  };
}
