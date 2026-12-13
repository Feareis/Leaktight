import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Http } from '../src/http.ts';
import { scan } from '../src/scan.ts';
import { type Job, runJob, unitKey } from '../worker/jobs.ts';
import { claimUnit, createScan, getScan } from '../worker/store.ts';
import { bigSite, fakeD1, vulnerableSite } from './fixtures.ts';

const SCAN_ID = '00000000-0000-4000-8000-000000000001';

/** The Worker's queue pipeline, delivered one message at a time like `max_batch_size: 1`. */
function pipeline(http: Http, target: string) {
  const db = fakeD1();
  const pending: Job[] = [];
  let fetches = 0;
  const deps = {
    db,
    queue: {
      sendBatch: async (messages: { body: Job }[]) => {
        pending.push(...messages.map((message) => message.body));
      },
    },
    http: ((url, init) => {
      fetches += 1;
      return http(url, init);
    }) satisfies Http,
    now: () => 1_700_000_000_000,
  };
  return {
    db,
    async start() {
      await createScan(db, SCAN_ID, target, deps.now());
      pending.push({ scanId: SCAN_ID, kind: 'page' });
    },
    /** Runs every queued job (each `deliveries` times); returns the most fetches one job made. */
    async drain(deliveries = 1): Promise<number> {
      let maxFetches = 0;
      for (let step = 0; step < 2000 && pending.length > 0; step++) {
        const job = pending.shift();
        if (!job) break;
        for (let delivery = 0; delivery < deliveries; delivery++) {
          fetches = 0;
          await runJob(job, deps);
          maxFetches = Math.max(maxFetches, fetches);
        }
      }
      assert.equal(pending.length, 0, 'la file doit se vider');
      return maxFetches;
    },
    report: () => getScan(db, SCAN_ID, null),
  };
}

const ids = (findings: { id: string }[]) => findings.map((finding) => finding.id).sort();

test('le pipeline découpé trouve exactement les mêmes failles que le scan en un bloc', async () => {
  const reference = await scan('https://vuln.test/', vulnerableSite().http);
  const run = pipeline(vulnerableSite().http, 'https://vuln.test/');
  await run.start();
  await run.drain();
  const report = await run.report();
  assert.equal(report?.status, 'done');
  assert.deepEqual(report?.errors, []);
  assert.deepEqual(ids(report?.findings ?? []), ids(reference.findings));
});

test('chaque job reste sous la limite gratuite de 50 requêtes, même sur une grosse app', async () => {
  const site = bigSite();
  const run = pipeline(site.http, 'https://big.test/');
  await run.start();
  const maxFetches = await run.drain();
  assert.ok(maxFetches <= 45, `un job a fait ${maxFetches} requêtes`);
  const report = await run.report();
  assert.equal(report?.status, 'done');
  const scripts = site.calls.filter((call) => call.method === 'GET' && call.url.endsWith('.js'));
  assert.equal(scripts.length, 60, 'plafond de 60 scripts');
  const tables = report?.findings.filter((finding) => finding.id.startsWith('supabase:table:'));
  assert.equal(tables?.length, 100, 'plafond de 100 tables');
});

test('un message livré deux fois ne change rien au rapport', async () => {
  const once = pipeline(vulnerableSite().http, 'https://vuln.test/');
  await once.start();
  await once.drain();
  const twice = pipeline(vulnerableSite().http, 'https://vuln.test/');
  await twice.start();
  await twice.drain(2);
  assert.deepEqual(await twice.report(), await once.report());
});

test('un job qui meurt en boucle (limite de CPU) est abandonné et signalé', async () => {
  const run = pipeline(vulnerableSite().http, 'https://vuln.test/');
  await run.start();
  const key = unitKey({ scanId: SCAN_ID, kind: 'page' });
  // Three deliveries that were killed right after claiming the unit, without reporting.
  for (let delivery = 0; delivery < 3; delivery++) await claimUnit(run.db, SCAN_ID, key);
  await run.drain();
  const report = await run.report();
  assert.equal(report?.status, 'done');
  assert.match(report?.errors[0] ?? '', /^Page : abandonné/);
});

test('un site injoignable termine le scan avec des erreurs, sans boucler', async () => {
  const down: Http = async () => {
    throw new TypeError('fetch failed');
  };
  const run = pipeline(down, 'https://down.test/');
  await run.start();
  await run.drain();
  const report = await run.report();
  assert.equal(report?.status, 'done');
  assert.deepEqual(report?.errors, ['Fichiers exposés : fetch failed', 'Page : fetch failed']);
  assert.deepEqual(report?.findings, []);
});
