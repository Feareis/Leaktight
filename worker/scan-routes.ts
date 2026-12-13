import { Hono } from 'hono';
import { requireViewer } from './auth.ts';
import type { AppEnv, Env } from './env.ts';
import { homePage, notFoundPage, reportPage, reportsPage } from './pages.ts';
import { findSite } from './sites.ts';
import {
  countRecentScans,
  createScan,
  DAILY_SCANS,
  getScan,
  listScans,
  USER_DAILY_SCANS,
} from './store.ts';
import { INVALID_URL, parseScanTarget } from './target.ts';

const SCAN_ID = '{[0-9a-f-]{36}}';

export type StartResult =
  { id: string } | { status: 400 | 403 | 429; error: string; needsProof?: boolean };

/** Every way into a scan goes through here: valid URL, proven owner, quota left. */
export async function startScan(env: Env, userId: string, input: unknown): Promise<StartResult> {
  const target = parseScanTarget(input, env.ALLOW_LOCAL_TARGETS === '1');
  if (!target) return { status: 400, error: INVALID_URL };
  const site = await findSite(env.DB, userId, new URL(target).origin);
  if (!site?.verified) {
    return {
      status: 403,
      error: "Leaktight ne teste que les apps dont tu as prouvé qu'elles t'appartiennent.",
      needsProof: true,
    };
  }
  const now = Date.now();
  // ponytail: read-then-insert, so simultaneous requests can pass a quota by a scan or two.
  // Fine for a budget guard; make it one INSERT … SELECT … WHERE if it ever matters.
  const recent = await countRecentScans(env.DB, userId, now);
  if (recent.mine >= USER_DAILY_SCANS) {
    return {
      status: 429,
      error: `Tu as lancé ${USER_DAILY_SCANS} tests ces dernières 24 heures, la limite par compte. Réessaie plus tard.`,
    };
  }
  if (recent.all >= DAILY_SCANS) {
    return {
      status: 429,
      error:
        'Leaktight a atteint sa limite de tests sur 24 heures, tous comptes confondus. Réessaie dans quelques heures.',
    };
  }
  const id = crypto.randomUUID();
  await createScan(env.DB, id, target, now, userId);
  await env.SCAN_QUEUE.sendBatch([{ body: { scanId: id, kind: 'page' } }]);
  return { id };
}

export const scanRoutes = new Hono<AppEnv>();

scanRoutes.post('/scans', requireViewer, async (c) => {
  const { url } = await c.req.parseBody();
  const viewer = c.get('viewer');
  const result = await startScan(c.env, viewer.id, url);
  if ('id' in result) return c.redirect(`/scans/${result.id}`, 303);
  const typed = typeof url === 'string' ? url : '';
  const form = { url: typed, error: result.error, needsProof: result.needsProof === true };
  return c.html(homePage({ viewer, form }), result.status);
});

scanRoutes.get('/rapports', requireViewer, async (c) => {
  const viewer = c.get('viewer');
  return c.html(reportsPage(viewer, await listScans(c.env.DB, viewer.id)));
});

scanRoutes.get(`/scans/:id${SCAN_ID}`, requireViewer, async (c) => {
  const viewer = c.get('viewer');
  const report = await getScan(c.env.DB, c.req.param('id'), viewer.id);
  return report ? c.html(reportPage(report, viewer)) : c.html(notFoundPage(viewer), 404);
});

scanRoutes.post('/api/scans', requireViewer, async (c) => {
  const body: unknown = await c.req.json().catch(() => undefined); // invalid JSON = invalid input, answered with 400 below
  const input = typeof body === 'object' && body !== null && 'url' in body ? body.url : undefined;
  const result = await startScan(c.env, c.get('viewer').id, input);
  return 'id' in result
    ? c.json({ id: result.id }, 202)
    : c.json({ error: result.error }, result.status);
});

scanRoutes.get(`/api/scans/:id${SCAN_ID}`, requireViewer, async (c) => {
  const report = await getScan(c.env.DB, c.req.param('id'), c.get('viewer').id);
  return report ? c.json(report) : c.json({ error: 'scan introuvable' }, 404);
});
