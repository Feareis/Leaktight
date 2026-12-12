import { fetchText, type Http, looksLikeHtml } from './http.ts';

export interface Script {
  url: string;
  code: string;
  inline: boolean;
}

export interface Page {
  url: string;
  headers: Headers;
  scripts: Script[];
}

export const MAX_SCRIPTS = 60;
const SCRIPT_SRC = /<script\b[^>]*\bsrc=["']([^"']+)["']/gi;
const LINK_TAG = /<link\b[^>]*>/gi;
const INLINE_SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
// String literals ending in .js inside a bundle: lazy-loaded chunks (routes, admin pages)
// often hold the Supabase queries, so they must be scanned too.
const CHUNK_LITERAL = /["'`]((?:\.{1,2}\/|\/)?[\w\-./]*\.js)["'`]/g;

export async function loadPage(http: Http, target: string): Promise<Page> {
  const page = await fetchText(http, target);
  if (page.status >= 400) throw new Error(`la page répond ${page.status}`);
  const external = await fetchScripts(http, target, scriptRefs(page.text, target));
  return {
    url: target,
    headers: page.headers,
    scripts: [...inlineScripts(page.text, target), ...external],
  };
}

export function scriptRefs(html: string, pageUrl: string): string[] {
  const refs = [...html.matchAll(SCRIPT_SRC)].map(([, src]) => src);
  for (const [tag] of html.matchAll(LINK_TAG)) {
    if (!/rel=["']?modulepreload/i.test(tag)) continue;
    refs.push(/href=["']([^"']+)["']/i.exec(tag)?.[1]);
  }
  return sameOrigin(refs, pageUrl, pageUrl);
}

/** Resolves refs against `base` and keeps only the scanned site's own files. */
function sameOrigin(refs: (string | undefined)[], base: string, pageUrl: string): string[] {
  const origin = new URL(pageUrl).origin;
  const urls: string[] = [];
  for (const ref of refs) {
    if (!ref || !URL.canParse(ref, base)) continue;
    const url = new URL(ref, base);
    url.hash = '';
    if (url.origin === origin) urls.push(url.href);
  }
  return urls;
}

export function inlineScripts(html: string, pageUrl: string): Script[] {
  const scripts: Script[] = [];
  for (const [, attributes = '', code = ''] of html.matchAll(INLINE_SCRIPT)) {
    if (/\bsrc=/i.test(attributes) || code.trim() === '') continue;
    scripts.push({ url: pageUrl, code, inline: true });
  }
  return scripts;
}

/** Guessed chunk paths often 404 or hit the SPA fallback (HTML): neither is a script. */
export function isScriptBody(status: number, text: string): boolean {
  return status === 200 && !looksLikeHtml(text);
}

/** Breadth-first over the page's scripts and the chunks they reference, capped at MAX_SCRIPTS. */
async function fetchScripts(http: Http, pageUrl: string, entries: string[]): Promise<Script[]> {
  const queue = [...new Set(entries)];
  const seen = new Set(queue);
  const scripts: Script[] = [];
  for (const [index, url] of queue.entries()) {
    if (index >= MAX_SCRIPTS) break;
    const response = await fetchText(http, url);
    if (!isScriptBody(response.status, response.text)) continue;
    scripts.push({ url, code: response.text, inline: false });
    for (const chunk of chunkRefs(response.text, url, pageUrl)) {
      if (seen.has(chunk)) continue;
      seen.add(chunk);
      queue.push(chunk);
    }
  }
  return scripts;
}

export function chunkRefs(code: string, scriptUrl: string, pageUrl: string): string[] {
  const refs = [...code.matchAll(CHUNK_LITERAL)].flatMap(([, ref]) => (ref ? [ref] : []));
  // "./x.js" is relative to the importing script; "assets/x.js" (Vite's preload list) to the root.
  const relative = refs.filter((ref) => ref.startsWith('.'));
  const rooted = refs
    .filter((ref) => !ref.startsWith('.'))
    .map((ref) => (ref.startsWith('/') ? ref : `/${ref}`));
  return [...sameOrigin(relative, scriptUrl, pageUrl), ...sameOrigin(rooted, pageUrl, pageUrl)];
}
