import { Hono } from 'hono';
import { csrf } from 'hono/csrf';
import { secureHeaders } from 'hono/secure-headers';
import { describeError } from '../src/http.ts';
import { type Job, type JobQueue, runJob } from './jobs.ts';
import { homePage, notFoundPage, reportPage } from './pages.ts';
import { createScan, type D1Database, getScan } from './store.ts';
import { STYLE } from './style.ts';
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

const INVALID_URL =
  "Cette adresse n'est pas testable. Colle l'adresse publique de ton app, en https (par exemple https://mon-app.fr).";
const SCAN_ID = '{[0-9a-f-]{36}}';

export const app = new Hono<{ Bindings: Env }>();

// Leaktight's own pages must pass Leaktight's own header check.
app.use(
  secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      baseUri: ["'none'"],
    },
  }),
);
app.use(csrf());

app.get('/', (c) => c.html(homePage()));

app.get('/style.css', (c) =>
  c.body(STYLE, 200, {
    'content-type': 'text/css; charset=utf-8',
    'cache-control': 'public, max-age=300',
  }),
);

app.post('/scans', async (c) => {
  const { url } = await c.req.parseBody();
  const target = parseScanTarget(url, c.env.ALLOW_LOCAL_TARGETS === '1');
  if (!target) {
    const typed = typeof url === 'string' ? url : '';
    return c.html(homePage({ url: typed, error: INVALID_URL }), 400);
  }
  return c.redirect(`/scans/${await startScan(c.env, target)}`, 303);
});

app.get(`/scans/:id${SCAN_ID}`, async (c) => {
  const report = await getScan(c.env.DB, c.req.param('id'));
  return report ? c.html(reportPage(report)) : c.html(notFoundPage(), 404);
});

app.post('/api/scans', async (c) => {
  const body: unknown = await c.req.json().catch(() => undefined); // invalid JSON = invalid input, answered with 400 below
  const input = typeof body === 'object' && body !== null && 'url' in body ? body.url : undefined;
  const target = parseScanTarget(input, c.env.ALLOW_LOCAL_TARGETS === '1');
  if (!target) return c.json({ error: INVALID_URL }, 400);
  return c.json({ id: await startScan(c.env, target) }, 202);
});

app.get(`/api/scans/:id${SCAN_ID}`, async (c) => {
  const report = await getScan(c.env.DB, c.req.param('id'));
  return report ? c.json(report) : c.json({ error: 'scan introuvable' }, 404);
});

app.notFound((c) =>
  c.req.path.startsWith('/api/')
    ? c.json({ error: 'introuvable' }, 404)
    : c.html(notFoundPage(), 404),
);

async function startScan(env: Env, target: string): Promise<string> {
  const id = crypto.randomUUID();
  await createScan(env.DB, id, target, Date.now());
  await env.SCAN_QUEUE.sendBatch([{ body: { scanId: id, kind: 'page' } }]);
  return id;
}

async function queue(batch: { messages: readonly QueueMessage[] }, env: Env): Promise<void> {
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
}

export default { fetch: app.fetch, queue };
