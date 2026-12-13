import type { JobQueue } from './jobs.ts';
import type { D1Database } from './store.ts';

/** Worker bindings: wrangler.jsonc, plus secrets from .dev.vars locally or `wrangler secret`. */
export interface Env {
  DB: D1Database;
  SCAN_QUEUE: JobQueue;
  BETTER_AUTH_URL: string;
  BETTER_AUTH_SECRET: string;
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  /** Local dev only: lets the scanner reach http://127.0.0.1 fixture sites. */
  ALLOW_LOCAL_TARGETS?: string;
}

export interface Viewer {
  id: string;
  name: string;
}

export interface AppEnv {
  Bindings: Env;
  Variables: { viewer: Viewer };
}
