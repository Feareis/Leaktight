import { checkExposedFiles } from './checks/exposed-files.ts';
import { checkHeaders } from './checks/headers.ts';
import { findSecrets } from './checks/secrets.ts';
import { checkSupabase } from './checks/supabase.ts';
import { bySeverity, type Finding } from './finding.ts';
import { describeError, type Http } from './http.ts';
import { loadPage } from './page.ts';

export interface ScanResult {
  target: string;
  findings: Finding[];
  errors: string[];
}

/**
 * Scans one deployed app. Throws only when the page itself can't be loaded; any other check
 * that fails is listed in `errors` so an incomplete scan never passes for a clean one.
 */
export async function scan(target: string, http: Http = fetch): Promise<ScanResult> {
  const page = await loadPage(http, target);
  const findings = [...findSecrets(page.scripts), ...checkHeaders(page.url, page.headers)];
  const errors: string[] = [];
  const networkChecks: [string, () => Promise<Finding[]>][] = [
    ['Supabase', () => checkSupabase(http, page.scripts)],
    ['Fichiers exposés', () => checkExposedFiles(http, page)],
  ];
  for (const [name, check] of networkChecks) {
    try {
      findings.push(...(await check()));
    } catch (error) {
      errors.push(`${name} : ${describeError(error)}`);
    }
  }
  return { target, findings: findings.sort(bySeverity), errors };
}
