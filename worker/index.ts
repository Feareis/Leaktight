import { describeError } from '../src/http.ts';
import { type Job, type JobQueue, runJob } from './jobs.ts';
import { createScan, type D1Database, getScan } from './store.ts';
import { parseScanTarget } from './target.ts';

// ponytail: no accounts, no ownership proof, no rate limit yet. Local `wrangler dev` only;
// must not be deployed before phase 3 of docs/PLAN.md.

export interface Env {
  DB: D1Database;
  SCAN_QUEUE: JobQueue;
  ALLOW_LOCAL_TARGETS?: string;
}

interface QueueMessage {
  body: Job;
  ack(): void;
  retry(): void;
}

const SCAN_PATH = /^\/api\/scans\/([0-9a-f-]{36})$/;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (request.method === 'POST' && pathname === '/api/scans') return startScan(request, env);
    const id = SCAN_PATH.exec(pathname)?.[1];
    if (request.method === 'GET' && id) return showScan(id, env);
    return Response.json({ error: 'introuvable' }, { status: 404 });
  },

  async queue(batch: { messages: readonly QueueMessage[] }, env: Env): Promise<void> {
    // Arrow wrapper: Workers throws "Illegal invocation" when fetch is called as a method.
    const deps = {
      db: env.DB,
      queue: env.SCAN_QUEUE,
      http: (url: string, init?: RequestInit) => fetch(url, init),
      now: Date.now,
    };
    for (const message of batch.messages) {
      try {
        await runJob(message.body, deps);
        message.ack();
      } catch (error) {
        console.error(
          `job ${message.body.kind} du scan ${message.body.scanId} : ${describeError(error)}`,
        );
        message.retry();
      }
    }
  },
};

async function startScan(request: Request, env: Env): Promise<Response> {
  const body: unknown = await request.json().catch(() => undefined); // invalid JSON = invalid input, answered with 400 below
  const input = typeof body === 'object' && body !== null && 'url' in body ? body.url : undefined;
  const target = parseScanTarget(input, env.ALLOW_LOCAL_TARGETS === '1');
  if (!target) {
    return Response.json({ error: 'URL invalide : https://ton-app.com attendu' }, { status: 400 });
  }
  const id = crypto.randomUUID();
  await createScan(env.DB, id, target, Date.now());
  await env.SCAN_QUEUE.sendBatch([{ body: { scanId: id, kind: 'page' } }]);
  return Response.json({ id }, { status: 202 });
}

async function showScan(id: string, env: Env): Promise<Response> {
  const report = await getScan(env.DB, id);
  return report
    ? Response.json(report)
    : Response.json({ error: 'scan introuvable' }, { status: 404 });
}
