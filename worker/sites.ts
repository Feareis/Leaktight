import { describeError, fetchText, type Http, TIMEOUT_MS } from '../src/http.ts';
import type { D1Database } from './store.ts';

export const MAX_SITES = 20;
export const CHECK_COOLDOWN_MS = 60_000;
export const PROOF_NAME = 'leaktight-verification';

export interface Site {
  origin: string;
  token: string;
  verified: boolean;
  checkedAt: number | null;
}

interface SiteRow {
  origin: string;
  token: string;
  verified_at: number | null;
  last_check_at: number | null;
}

const toSite = (row: SiteRow): Site => ({
  origin: row.origin,
  token: row.token,
  verified: row.verified_at !== null,
  checkedAt: row.last_check_at,
});

/** Idempotent: adding a site again keeps its token, so a published proof stays valid. */
export async function addSite(db: D1Database, userId: string, origin: string, now: number) {
  const token = `leaktight-${crypto.randomUUID().replaceAll('-', '')}`;
  await db
    .prepare('INSERT OR IGNORE INTO sites (user_id, origin, token, created_at) VALUES (?, ?, ?, ?)')
    .bind(userId, origin, token, now)
    .run();
}

/** Forgets a site and its proof; re-adding it later needs a new proof. False if not this account's. */
export async function removeSite(db: D1Database, userId: string, origin: string): Promise<boolean> {
  const result = await db
    .prepare('DELETE FROM sites WHERE user_id = ? AND origin = ?')
    .bind(userId, origin)
    .run();
  return result.meta.changes > 0;
}

export async function listSites(db: D1Database, userId: string): Promise<Site[]> {
  const { results } = await db
    .prepare(
      'SELECT origin, token, verified_at, last_check_at FROM sites WHERE user_id = ? ORDER BY created_at, origin',
    )
    .bind(userId)
    .all<SiteRow>();
  return results.map(toSite);
}

export async function findSite(
  db: D1Database,
  userId: string,
  origin: string,
): Promise<Site | undefined> {
  const row = await db
    .prepare(
      'SELECT origin, token, verified_at, last_check_at FROM sites WHERE user_id = ? AND origin = ?',
    )
    .bind(userId, origin)
    .first<SiteRow>();
  return row ? toSite(row) : undefined;
}

/** Records a proof attempt; a success verifies the site for good. */
export async function recordCheck(
  db: D1Database,
  userId: string,
  origin: string,
  now: number,
  proven: boolean,
): Promise<void> {
  await db
    .prepare(
      'UPDATE sites SET last_check_at = ?, verified_at = COALESCE(verified_at, CASE WHEN ? THEN ? END) WHERE user_id = ? AND origin = ?',
    )
    .bind(now, proven, now, userId, origin)
    .run();
}

export interface Proof {
  proven: boolean;
  problems: string[];
}

/**
 * Any one proof is enough. Each needs control of the site's code or of its domain; text an
 * outsider can get onto a page (a comment, a profile) never counts.
 */
export async function proveOwnership(http: Http, origin: string, token: string): Promise<Proof> {
  const hostname = new URL(origin).hostname;
  const proofs: [missing: string, prove: () => Promise<boolean>][] = [
    [`Balise meta absente de ${origin}/`, () => hasMetaTag(http, origin, token)],
    [
      `Fichier ${origin}/.well-known/leaktight.txt absent ou différent du jeton`,
      () => hasProofFile(http, origin, token),
    ],
    [
      `Enregistrement TXT absent de _leaktight.${hostname}`,
      () => hasTxtRecord(http, hostname, token),
    ],
  ];
  const problems: string[] = [];
  for (const [missing, prove] of proofs) {
    try {
      if (await prove()) return { proven: true, problems: [] };
      problems.push(missing);
    } catch (error) {
      problems.push(`${missing} (${describeError(error)})`);
    }
  }
  return { proven: false, problems };
}

const META_TAG = /<meta\b[^>]*>/gi;
const PROOF_NAME_ATTRIBUTE = new RegExp(`\\bname\\s*=\\s*["']?${PROOF_NAME}["'\\s/>]`, 'i');

async function hasMetaTag(http: Http, origin: string, token: string): Promise<boolean> {
  const page = await fetchText(http, `${origin}/`, 2 * 1024 * 1024);
  const tags = page.text.match(META_TAG) ?? [];
  return tags.some((tag) => PROOF_NAME_ATTRIBUTE.test(tag) && tag.includes(token));
}

async function hasProofFile(http: Http, origin: string, token: string): Promise<boolean> {
  const file = await fetchText(http, `${origin}/.well-known/leaktight.txt`, 1024);
  return file.status === 200 && file.text.trim() === token;
}

async function hasTxtRecord(http: Http, hostname: string, token: string): Promise<boolean> {
  const query = new URLSearchParams({ name: `_leaktight.${hostname}`, type: 'TXT' });
  const response = await http(`https://cloudflare-dns.com/dns-query?${query}`, {
    headers: { accept: 'application/dns-json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`DNS-over-HTTPS : HTTP ${response.status}`);
  const body: unknown = await response.json();
  const answers =
    typeof body === 'object' && body !== null && 'Answer' in body && Array.isArray(body.Answer)
      ? (body.Answer as unknown[])
      : [];
  // TXT data comes back quoted, and long values split into several quoted strings.
  return answers.some(
    (answer) =>
      typeof answer === 'object' &&
      answer !== null &&
      'data' in answer &&
      typeof answer.data === 'string' &&
      answer.data.replace(/["\s]/g, '') === token,
  );
}
