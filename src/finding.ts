export type Severity = 'critical' | 'high' | 'medium' | 'low';

/** One problem found on the scanned app, worded in French for a non-developer reader. */
export interface Finding {
  /** Stable machine id, e.g. `supabase:table:profiles`. */
  id: string;
  severity: Severity;
  title: string;
  detail: string;
  fix: string;
}

const SEVERITY_ORDER: readonly Severity[] = ['critical', 'high', 'medium', 'low'];

export function bySeverity(a: Finding, b: Finding): number {
  return SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity);
}
