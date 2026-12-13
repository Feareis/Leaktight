const MAX_URL_LENGTH = 2048;
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const LOCAL_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home.arpa'];

/**
 * Validates a URL submitted for scanning (trust boundary). Workers can't reach a private
 * network, but refusing IPs, local names and custom ports keeps the scanner aimed at public
 * websites only. `allowLocal` exists for `wrangler dev` alone (set in .dev.vars, never deployed).
 */
export function parseScanTarget(input: unknown, allowLocal = false): string | undefined {
  if (typeof input !== 'string' || input.length > MAX_URL_LENGTH || !URL.canParse(input)) {
    return undefined;
  }
  const url = new URL(input);
  url.hash = '';
  if (allowLocal)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined;
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return undefined;
  const host = url.hostname;
  if (IPV4.test(host) || host.startsWith('[') || !host.includes('.')) return undefined;
  if (LOCAL_SUFFIXES.some((suffix) => host.endsWith(suffix))) return undefined;
  return url.href;
}

export const INVALID_URL =
  "Cette adresse n'est pas testable. Colle l'adresse publique de ton app, en https (par exemple https://mon-app.fr).";
