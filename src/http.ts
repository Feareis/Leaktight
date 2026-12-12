export type Http = (url: string, init?: RequestInit) => Promise<Response>;

export interface Fetched {
  status: number;
  headers: Headers;
  text: string;
}

export const TIMEOUT_MS = 15_000;
const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;

// ponytail: no private-IP (SSRF) blocking, because the CLI runs on the user's own machine.
// The hosted web worker MUST resolve DNS and refuse private ranges before every fetch.

/** GET a URL, keeping at most `maxBytes` so a huge or hostile response can't exhaust memory. */
export async function fetchText(
  http: Http,
  url: string,
  maxBytes = DEFAULT_MAX_BYTES,
): Promise<Fetched> {
  const response = await http(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  const text = await readCapped(response, maxBytes);
  return { status: response.status, headers: response.headers, text };
}

async function readCapped(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  // Bounded by maxBytes; a stalled stream is aborted by the fetch timeout signal.
  while (size < maxBytes) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks).toString('utf8');
    chunks.push(value);
    size += value.byteLength;
  }
  await reader.cancel();
  return Buffer.concat(chunks, maxBytes).toString('utf8');
}

/** SPAs answer 200 + index.html for unknown paths: content must be checked, not just the status. */
export function looksLikeHtml(text: string): boolean {
  return /^\s*</.test(text);
}

export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return error.cause instanceof Error ? `${error.message} (${error.cause.message})` : error.message;
}
