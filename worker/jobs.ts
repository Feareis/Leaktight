import {
  checkSensitiveFiles,
  exposedSourceMaps,
  sourceMapFinding,
} from '../src/checks/exposed-files.ts';
import { checkHeaders } from '../src/checks/headers.ts';
import { findSecrets } from '../src/checks/secrets.ts';
import { extractSupabase, MAX_TABLES, readableTables } from '../src/checks/supabase.ts';
import { describeError, fetchText, type Http } from '../src/http.ts';
import {
  chunkRefs,
  inlineScripts,
  isScriptBody,
  MAX_SCRIPTS,
  type Script,
  scriptRefs,
} from '../src/page.ts';
import * as store from './store.ts';

export type Job =
  | { scanId: string; kind: 'page' }
  | { scanId: string; kind: 'script'; url: string }
  | { scanId: string; kind: 'files' }
  | { scanId: string; kind: 'maps'; batch: number; urls: string[] }
  | {
      scanId: string;
      kind: 'tables';
      batch: number;
      projectUrl: string;
      key: string;
      tables: string[];
    };

export interface JobQueue {
  sendBatch(messages: { body: Job }[]): Promise<unknown>;
}

export interface Deps {
  db: store.D1Database;
  queue: JobQueue;
  http: Http;
  now: () => number;
}

// Workers free plan: 50 external subrequests per invocation, so batched checks stop at 45.
const BATCH_SIZE = 45;
// A delivery killed by the platform (10 ms CPU limit) never reports: after this many claims the
// unit is given up and reported instead of being retried forever.
const MAX_ATTEMPTS = 3;

export function unitKey(job: Job): string {
  switch (job.kind) {
    case 'script':
      return `script:${job.url}`;
    case 'maps':
    case 'tables':
      return `${job.kind}:${job.batch}`;
    default:
      return job.kind;
  }
}

const LABELS: Record<Job['kind'], string> = {
  page: 'Page',
  script: 'Script',
  files: 'Fichiers exposés',
  maps: 'Source maps',
  tables: 'Supabase',
};

function label(job: Job): string {
  return job.kind === 'script' ? `Script ${job.url}` : LABELS[job.kind];
}

/** Processes one queue message. Throws only on infrastructure errors (D1, queue): retry those. */
export async function runJob(job: Job, deps: Deps): Promise<void> {
  const key = unitKey(job);
  const attempts = await store.claimUnit(deps.db, job.scanId, key);
  if (attempts === undefined) return;
  if (attempts > MAX_ATTEMPTS) {
    const message = `${label(job)} : abandonné après ${MAX_ATTEMPTS} tentatives (fichier trop lourd ?)`;
    await store.addError(deps.db, job.scanId, message);
  } else {
    await perform(job, deps);
  }
  await advance(job.scanId, key, deps);
}

async function perform(job: Job, deps: Deps): Promise<void> {
  switch (job.kind) {
    case 'page':
      return runPage(job.scanId, deps);
    case 'script':
      return runScript(job.scanId, job.url, deps);
    case 'files':
      return runFiles(job.scanId, deps);
    case 'maps':
      return runMaps(job.scanId, job.urls, deps);
    case 'tables':
      return runTables(job, deps);
  }
}

/** Failures on the scanned site's side (down, timeout) are reported in the scan, not retried. */
async function fromTarget<T>(
  deps: Deps,
  scanId: string,
  name: string,
  call: () => Promise<T>,
): Promise<T | undefined> {
  try {
    return await call();
  } catch (error) {
    await store.addError(deps.db, scanId, `${name} : ${describeError(error)}`);
    return undefined;
  }
}

async function runPage(scanId: string, deps: Deps): Promise<void> {
  const target = await store.getTarget(deps.db, scanId);
  const page = await fromTarget(deps, scanId, 'Page', () => fetchText(deps.http, target));
  if (!page) return;
  if (page.status >= 400) {
    await store.addError(deps.db, scanId, `Page : la page répond ${page.status}`);
    return;
  }
  await store.addFindings(deps.db, scanId, checkHeaders(target, page.headers));
  for (const script of inlineScripts(page.text, target)) await recordScript(scanId, script, deps);
  await enqueueScripts(scanId, scriptRefs(page.text, target), deps);
}

async function runScript(scanId: string, url: string, deps: Deps): Promise<void> {
  const response = await fromTarget(deps, scanId, `Script ${url}`, () => fetchText(deps.http, url));
  if (!response || !isScriptBody(response.status, response.text)) return;
  await recordScript(scanId, { url, code: response.text, inline: false }, deps);
  const target = await store.getTarget(deps.db, scanId);
  await enqueueScripts(scanId, chunkRefs(response.text, url, target), deps);
}

async function recordScript(scanId: string, script: Script, deps: Deps): Promise<void> {
  const supabase = extractSupabase(script.code);
  const facts: store.Fact[] = supabase.tables.map((table) => ['table', table]);
  if (supabase.projectUrl) facts.push(['supabase-url', supabase.projectUrl]);
  if (supabase.key) facts.push(['supabase-key', supabase.key]);
  if (!script.inline) facts.push(['script', script.url]);
  await store.addFacts(deps.db, scanId, facts);
  await store.addFindings(deps.db, scanId, findSecrets([script]));
}

async function enqueueScripts(scanId: string, urls: string[], deps: Deps): Promise<void> {
  if (urls.length === 0) return;
  // ponytail: jobs running in parallel can overshoot the cap a little; bounded by consumer concurrency.
  const capacity = MAX_SCRIPTS - (await store.countUnits(deps.db, scanId, 'script:'));
  const fresh = [...new Set(urls)].slice(0, Math.max(0, capacity));
  await enqueue(
    scanId,
    fresh.map((url) => ({ scanId, kind: 'script', url })),
    deps,
  );
}

async function enqueue(scanId: string, jobs: Job[], deps: Deps): Promise<void> {
  if (jobs.length === 0) return;
  const waiting = await store.addUnits(deps.db, scanId, jobs.map(unitKey));
  const toSend = jobs.filter((job) => waiting.has(unitKey(job)));
  if (toSend.length > 0) await deps.queue.sendBatch(toSend.map((body) => ({ body })));
}

async function runFiles(scanId: string, deps: Deps): Promise<void> {
  const origin = new URL(await store.getTarget(deps.db, scanId)).origin;
  const findings = await fromTarget(deps, scanId, LABELS.files, () =>
    checkSensitiveFiles(deps.http, origin),
  );
  if (findings) await store.addFindings(deps.db, scanId, findings);
}

async function runMaps(scanId: string, urls: string[], deps: Deps): Promise<void> {
  const exposed = await fromTarget(deps, scanId, LABELS.maps, () =>
    exposedSourceMaps(deps.http, urls),
  );
  if (exposed)
    await store.addFacts(
      deps.db,
      scanId,
      exposed.map((url) => ['sourcemap', url]),
    );
}

async function runTables(job: Extract<Job, { kind: 'tables' }>, deps: Deps): Promise<void> {
  const findings = await fromTarget(deps, job.scanId, LABELS.tables, () =>
    readableTables(deps.http, job.projectUrl, job.key, job.tables),
  );
  if (findings) await store.addFindings(deps.db, job.scanId, findings);
}

async function advance(scanId: string, key: string, deps: Deps): Promise<void> {
  const progress = await store.finishUnit(deps.db, scanId, key);
  if (progress === 'scripts-done') await startChecks(scanId, deps);
  if (progress === 'done') await finish(scanId, deps);
}

/** Phase 2, once every script is read: probes, source maps and tables, in capped batches. */
async function startChecks(scanId: string, deps: Deps): Promise<void> {
  const facts = await store.getFacts(deps.db, scanId);
  const jobs: Job[] = [{ scanId, kind: 'files' }];
  for (const [batch, urls] of chunk(facts.script, BATCH_SIZE).entries()) {
    jobs.push({ scanId, kind: 'maps', batch, urls });
  }
  const [projectUrl] = facts['supabase-url'];
  const [key] = facts['supabase-key'];
  if (projectUrl && key) {
    for (const [batch, tables] of chunk(facts.table.slice(0, MAX_TABLES), BATCH_SIZE).entries()) {
      jobs.push({ scanId, kind: 'tables', batch, projectUrl, key, tables });
    }
  }
  await enqueue(scanId, jobs, deps);
}

async function finish(scanId: string, deps: Deps): Promise<void> {
  const facts = await store.getFacts(deps.db, scanId);
  if (facts.sourcemap.length > 0) {
    await store.addFindings(deps.db, scanId, [sourceMapFinding(facts.sourcemap.length)]);
  }
  await store.markScanDone(deps.db, scanId, deps.now());
}

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let start = 0; start < items.length; start += size)
    chunks.push(items.slice(start, start + size));
  return chunks;
}
