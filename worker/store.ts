import { bySeverity, type Finding, type Severity } from '../src/finding.ts';

// The subset of the D1 binding the Worker uses: real D1 in production, node:sqlite in tests.
export interface D1Result {
  meta: { changes: number };
}
export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  run(): Promise<D1Result>;
  all<Row>(): Promise<{ results: Row[] }>;
  first<Row>(): Promise<Row | null>;
}
export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<D1Result[]>;
}

const FACT_KINDS = ['supabase-url', 'supabase-key', 'table', 'script', 'sourcemap'] as const;
export type FactKind = (typeof FACT_KINDS)[number];
export type Fact = [kind: FactKind, value: string];

/** Where a scan stands once a unit finished: work left, scripts all read, or nothing left. */
export type Progress = 'running' | 'scripts-done' | 'done';

export interface ScanReport {
  target: string;
  status: 'running' | 'done';
  findings: Finding[];
  errors: string[];
}

async function runAll(db: D1Database, statements: D1PreparedStatement[]): Promise<void> {
  if (statements.length > 0) await db.batch(statements);
}

export async function createScan(
  db: D1Database,
  id: string,
  target: string,
  now: number,
): Promise<void> {
  await db.batch([
    db.prepare('INSERT INTO scans (id, target, created_at) VALUES (?, ?, ?)').bind(id, target, now),
    db.prepare("INSERT INTO scan_units (scan_id, unit_key) VALUES (?, 'page')").bind(id),
  ]);
}

export async function getTarget(db: D1Database, scanId: string): Promise<string> {
  const row = await db
    .prepare('SELECT target FROM scans WHERE id = ?')
    .bind(scanId)
    .first<{ target: string }>();
  if (!row) throw new Error(`scan ${scanId} introuvable`);
  return row.target;
}

/** Counts one delivery of a unit; undefined when the unit is already done (duplicate message). */
export async function claimUnit(
  db: D1Database,
  scanId: string,
  key: string,
): Promise<number | undefined> {
  const row = await db
    .prepare(
      "UPDATE scan_units SET attempts = attempts + 1 WHERE scan_id = ? AND unit_key = ? AND status = 'queued' RETURNING attempts",
    )
    .bind(scanId, key)
    .first<{ attempts: number }>();
  return row?.attempts;
}

/**
 * Registers units (idempotent) and returns the scan's units still waiting for a first
 * delivery. Sending all of those, not only the new ones, heals a crash between insert and send.
 */
export async function addUnits(
  db: D1Database,
  scanId: string,
  keys: string[],
): Promise<Set<string>> {
  const insert = 'INSERT OR IGNORE INTO scan_units (scan_id, unit_key) VALUES (?, ?)';
  await runAll(
    db,
    keys.map((key) => db.prepare(insert).bind(scanId, key)),
  );
  const { results } = await db
    .prepare(
      "SELECT unit_key FROM scan_units WHERE scan_id = ? AND status = 'queued' AND attempts = 0",
    )
    .bind(scanId)
    .all<{ unit_key: string }>();
  return new Set(results.map((row) => row.unit_key));
}

export async function countUnits(db: D1Database, scanId: string, prefix: string): Promise<number> {
  const row = await db
    .prepare('SELECT COUNT(*) AS total FROM scan_units WHERE scan_id = ? AND unit_key LIKE ?')
    .bind(scanId, `${prefix}%`)
    .first<{ total: number }>();
  return row?.total ?? 0;
}

export async function finishUnit(db: D1Database, scanId: string, key: string): Promise<Progress> {
  await db
    .prepare("UPDATE scan_units SET status = 'done' WHERE scan_id = ? AND unit_key = ?")
    .bind(scanId, key)
    .run();
  // One statement = one consistent snapshot. Reading "queued" and "checks started" separately
  // would race with a sibling job starting the checks in between.
  const row = await db
    .prepare(
      "SELECT SUM(status = 'queued') AS queued, SUM(unit_key = 'files') AS checks FROM scan_units WHERE scan_id = ?",
    )
    .bind(scanId)
    .first<{ queued: number | null; checks: number | null }>();
  if ((row?.queued ?? 0) > 0) return 'running';
  return (row?.checks ?? 0) > 0 ? 'done' : 'scripts-done';
}

export async function addFacts(db: D1Database, scanId: string, facts: Fact[]): Promise<void> {
  const insert = 'INSERT OR IGNORE INTO scan_facts (scan_id, kind, value) VALUES (?, ?, ?)';
  await runAll(
    db,
    facts.map(([kind, value]) => db.prepare(insert).bind(scanId, kind, value)),
  );
}

export async function getFacts(
  db: D1Database,
  scanId: string,
): Promise<Record<FactKind, string[]>> {
  const { results } = await db
    .prepare('SELECT kind, value FROM scan_facts WHERE scan_id = ? ORDER BY rowid')
    .bind(scanId)
    .all<{ kind: FactKind; value: string }>();
  const facts = Object.fromEntries(FACT_KINDS.map((kind) => [kind, [] as string[]]));
  for (const { kind, value } of results) facts[kind]?.push(value);
  return facts as Record<FactKind, string[]>;
}

export async function addFindings(
  db: D1Database,
  scanId: string,
  findings: Finding[],
): Promise<void> {
  const insert =
    'INSERT OR IGNORE INTO scan_findings (scan_id, finding_id, severity, title, detail, fix) VALUES (?, ?, ?, ?, ?, ?)';
  await runAll(
    db,
    findings.map((f) =>
      db.prepare(insert).bind(scanId, f.id, f.severity, f.title, f.detail, f.fix),
    ),
  );
}

export async function addError(db: D1Database, scanId: string, message: string): Promise<void> {
  await db
    .prepare('INSERT OR IGNORE INTO scan_errors (scan_id, message) VALUES (?, ?)')
    .bind(scanId, message)
    .run();
}

export async function markScanDone(db: D1Database, scanId: string, now: number): Promise<void> {
  await db
    .prepare(
      "UPDATE scans SET status = 'done', finished_at = ? WHERE id = ? AND status = 'running'",
    )
    .bind(now, scanId)
    .run();
}

interface FindingRow {
  finding_id: string;
  severity: Severity;
  title: string;
  detail: string;
  fix: string;
}

export async function getScan(db: D1Database, scanId: string): Promise<ScanReport | undefined> {
  const scan = await db
    .prepare('SELECT target, status FROM scans WHERE id = ?')
    .bind(scanId)
    .first<{ target: string; status: ScanReport['status'] }>();
  if (!scan) return undefined;
  const findings = await db
    .prepare('SELECT finding_id, severity, title, detail, fix FROM scan_findings WHERE scan_id = ?')
    .bind(scanId)
    .all<FindingRow>();
  const errors = await db
    .prepare('SELECT message FROM scan_errors WHERE scan_id = ? ORDER BY message')
    .bind(scanId)
    .all<{ message: string }>();
  return {
    target: scan.target,
    status: scan.status,
    findings: findings.results
      .map(({ finding_id, ...rest }) => ({ id: finding_id, ...rest }))
      .sort((a, b) => bySeverity(a, b) || a.id.localeCompare(b.id)),
    errors: errors.results.map((row) => row.message),
  };
}
