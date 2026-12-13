import { type BetterAuthOptions, betterAuth } from 'better-auth';
import { APIError } from 'better-auth/api';
import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import type { AppEnv, Env, Viewer } from './env.ts';
import { accountPage } from './pages.ts';
import { deleteAccountData } from './store.ts';

export function authOptions(env: Env) {
  return {
    database: env.DB,
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    socialProviders: {
      github: { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET },
    },
    // Leaktight never calls GitHub after sign-in: the token is only kept encrypted.
    account: { encryptOAuthTokens: true },
    // Right to erasure: an account can delete itself (worker/auth.ts, POST /compte/supprimer).
    user: { deleteUser: { enabled: true } },
    // GDPR data minimisation: an IP per session is personal data Leaktight has no use for.
    advanced: { ipAddress: { disableIpTracking: true } },
  } satisfies BetterAuthOptions;
}

export const createAuth = (env: Env) => betterAuth(authOptions(env));

export async function currentViewer(env: Env, headers: Headers): Promise<Viewer | undefined> {
  const session = await createAuth(env).api.getSession({ headers });
  if (!session) return undefined;
  return { id: session.user.id, name: session.user.name || session.user.email };
}

/** Pages need an account: HTML gets sent home to sign in, the JSON API gets a 401. */
export const requireViewer = createMiddleware<AppEnv>(async (c, next) => {
  const viewer = await currentViewer(c.env, c.req.raw.headers);
  if (!viewer) {
    return c.req.path.startsWith('/api/')
      ? c.json({ error: 'connexion requise' }, 401)
      : c.redirect('/', 303);
  }
  c.set('viewer', viewer);
  await next();
});

function redirectWithCookies(location: string, authHeaders: Headers): Response {
  const response = new Response(null, { status: 303, headers: { location } });
  for (const cookie of authHeaders.getSetCookie()) response.headers.append('set-cookie', cookie);
  return response;
}

// Plain forms instead of Better Auth's JS client: the pages ship no JavaScript.
// Only the GitHub callback of Better Auth's own routes is exposed.
export const authRoutes = new Hono<AppEnv>();

authRoutes.post('/login', async (c) => {
  const { headers, response } = await createAuth(c.env).api.signInSocial({
    body: { provider: 'github', callbackURL: '/sites', errorCallbackURL: '/' },
    headers: c.req.raw.headers,
    returnHeaders: true,
  });
  if (!response.url) throw new Error("Better Auth n'a pas donné l'adresse de connexion GitHub");
  return redirectWithCookies(response.url, headers);
});

authRoutes.post('/logout', async (c) => {
  const { headers } = await createAuth(c.env).api.signOut({
    headers: c.req.raw.headers,
    returnHeaders: true,
  });
  return redirectWithCookies('/', headers);
});

authRoutes.get('/api/auth/callback/github', (c) => createAuth(c.env).handler(c.req.raw));

authRoutes.get('/compte', requireViewer, (c) => c.html(accountPage(c.get('viewer'))));

authRoutes.post('/compte/supprimer', requireViewer, async (c) => {
  const viewer = c.get('viewer');
  const { confirm } = await c.req.parseBody();
  if (confirm !== 'oui') {
    return c.html(accountPage(viewer, 'Coche la case pour confirmer la suppression.'), 400);
  }
  let authHeaders: Headers;
  try {
    // Better Auth deletes the user, its sessions and GitHub link, and clears the cookie.
    ({ headers: authHeaders } = await createAuth(c.env).api.deleteUser({
      body: {},
      headers: c.req.raw.headers,
      returnHeaders: true,
    }));
  } catch (error) {
    // Better Auth refuses when the session is too old to prove it is really the owner.
    if (!(error instanceof APIError)) throw error;
    const retry = 'Pour supprimer ton compte, déconnecte-toi, reconnecte-toi, puis recommence.';
    return c.html(accountPage(viewer, retry), 403);
  }
  await deleteAccountData(c.env.DB, viewer.id);
  return redirectWithCookies('/', authHeaders);
});
