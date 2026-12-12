import type { Finding, Severity } from './finding.ts';
import type { ScanResult } from './scan.ts';

const LABELS: Record<Severity, string> = {
  critical: 'CRITIQUE',
  high: 'ÉLEVÉE',
  medium: 'MOYENNE',
  low: 'FAIBLE',
};

export function formatReport(result: ScanResult): string {
  const lines = [`Leaktight : rapport pour ${result.target}`, ''];
  if (result.findings.length === 0) lines.push('Aucun problème détecté.', '');
  for (const finding of result.findings) lines.push(...formatFinding(finding));
  if (result.errors.length > 0) {
    lines.push('Vérifications incomplètes :', ...result.errors.map((error) => `  - ${error}`), '');
  }
  lines.push(
    "Leaktight teste les erreurs les plus fréquentes, pas toutes : un rapport vide ne prouve pas que l'app est sûre.",
  );
  return lines.join('\n');
}

function formatFinding(finding: Finding): string[] {
  return [
    `[${LABELS[finding.severity]}] ${finding.title}`,
    `  ${finding.detail}`,
    `  Correctif : ${finding.fix}`,
    '',
  ];
}

/** 2 = critical or high finding (lets a CI step fail), 1 = incomplete scan, 0 = nothing found. */
export function exitCode(result: ScanResult): number {
  const severe = result.findings.some((f) => f.severity === 'critical' || f.severity === 'high');
  if (severe) return 2;
  return result.errors.length > 0 ? 1 : 0;
}
