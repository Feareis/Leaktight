import { Hono } from 'hono';
import type { Http } from '../src/http.ts';
import { requireViewer } from './auth.ts';
import type { AppEnv } from './env.ts';
import { notFoundPage, sitesPage } from './pages.ts';
import {
  addSite,
  CHECK_COOLDOWN_MS,
  findSite,
  listSites,
  MAX_SITES,
  proveOwnership,
  recordCheck,
  removeSite,
} from './sites.ts';
import { INVALID_URL, parseScanTarget } from './target.ts';

export function siteRoutes(http: Http) {
  const routes = new Hono<AppEnv>();

  routes.get('/sites', requireViewer, async (c) => {
    const viewer = c.get('viewer');
    return c.html(sitesPage(viewer, await listSites(c.env.DB, viewer.id)));
  });

  routes.post('/sites', requireViewer, async (c) => {
    const viewer = c.get('viewer');
    const { url } = await c.req.parseBody();
    const sites = await listSites(c.env.DB, viewer.id);
    const target = parseScanTarget(url, c.env.ALLOW_LOCAL_TARGETS === '1');
    const typed = typeof url === 'string' ? url : '';
    if (!target) return c.html(sitesPage(viewer, sites, { url: typed, error: INVALID_URL }), 400);
    const origin = new URL(target).origin;
    if (sites.length >= MAX_SITES && !sites.some((site) => site.origin === origin)) {
      const error = `Un compte peut suivre au plus ${MAX_SITES} sites.`;
      return c.html(sitesPage(viewer, sites, { url: typed, error }), 400);
    }
    await addSite(c.env.DB, viewer.id, origin, Date.now());
    return c.redirect('/sites', 303);
  });

  routes.post('/sites/verify', requireViewer, async (c) => {
    const viewer = c.get('viewer');
    const { origin } = await c.req.parseBody();
    const site =
      typeof origin === 'string' ? await findSite(c.env.DB, viewer.id, origin) : undefined;
    if (!site) return c.html(notFoundPage(viewer), 404);
    const now = Date.now();
    // Each check fetches the site 2 or 3 times: the cooldown keeps that from being hammered.
    if (site.checkedAt !== null && now - site.checkedAt < CHECK_COOLDOWN_MS) {
      const problems = [
        'Une vérification vient de passer : attends une minute avant de réessayer.',
      ];
      const sites = await listSites(c.env.DB, viewer.id);
      return c.html(sitesPage(viewer, sites, { failed: { origin: site.origin, problems } }), 429);
    }
    const proof = await proveOwnership(http, site.origin, site.token);
    await recordCheck(c.env.DB, viewer.id, site.origin, now, proof.proven);
    if (proof.proven) return c.redirect('/sites', 303);
    const sites = await listSites(c.env.DB, viewer.id);
    const failed = { origin: site.origin, problems: proof.problems };
    return c.html(sitesPage(viewer, sites, { failed }), 422);
  });

  routes.post('/sites/remove', requireViewer, async (c) => {
    const viewer = c.get('viewer');
    const { origin } = await c.req.parseBody();
    const removed = typeof origin === 'string' && (await removeSite(c.env.DB, viewer.id, origin));
    return removed ? c.redirect('/sites', 303) : c.html(notFoundPage(viewer), 404);
  });

  return routes;
}
