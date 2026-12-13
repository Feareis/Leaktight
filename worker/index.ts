import { Hono } from 'hono';
import { csrf } from 'hono/csrf';
import { secureHeaders } from 'hono/secure-headers';
import { describeError, type Http } from '../src/http.ts';
import { authRoutes, currentViewer } from './auth.ts';
import type { AppEnv, Env } from './env.ts';
import { type Job, runJob } from './jobs.ts';
import { homePage, notFoundPage } from './pages.ts';
import { scanRoutes } from './scan-routes.ts';
import { siteRoutes } from './site-routes.ts';
import { expireScans } from './store.ts';
import { STYLE } from './style.ts';

interface QueueMessage {
  body: Job;
  ack(): void;
  retry(): void;
}

// Arrow wrapper: Workers throws "Illegal invocation" when fetch is called as a method.
const http: Http = (url, init) => fetch(url, init);

export function createApp(sitesHttp: Http) {
  const app = new Hono<AppEnv>();
  // Leaktight's own pages must pass Leaktight's own header check.
  app.use(
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'"],
        // The sign-in form redirects to GitHub, and form-action also governs that redirect.
        formAction: ["'self'", 'https://github.com'],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
      },
    }),
  );
  app.use(csrf());

  app.get('/', async (c) => {
    const viewer = await currentViewer(c.env, c.req.raw.headers);
    // Better Auth sends failed sign-ins back to errorCallbackURL with ?error=<code>.
    return c.html(homePage({ viewer, loginFailed: c.req.query('error') !== undefined }));
  });
  app.get('/style.css', (c) =>
    c.body(STYLE, 200, {
      'content-type': 'text/css; charset=utf-8',
      'cache-control': 'public, max-age=300',
    }),
  );
  app.route('/', authRoutes);
  app.route('/', siteRoutes(sitesHttp));
  app.route('/', scanRoutes);
  app.notFound((c) =>
    c.req.path.startsWith('/api/')
      ? c.json({ error: 'introuvable' }, 404)
      : c.html(notFoundPage(), 404),
  );
  return app;
}

const app = createApp(http);

async function queue(batch: { messages: readonly QueueMessage[] }, env: Env): Promise<void> {
  const deps = { db: env.DB, queue: env.SCAN_QUEUE, http, now: Date.now };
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

/** Cron (wrangler.jsonc): closes stuck scans and deletes old reports. */
async function scheduled(_controller: unknown, env: Env): Promise<void> {
  await expireScans(env.DB, Date.now());
}

export default { fetch: app.fetch, queue, scheduled };
