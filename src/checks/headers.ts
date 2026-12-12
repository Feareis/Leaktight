import type { Finding } from '../finding.ts';
import type { Page } from '../page.ts';

export function checkHeaders(page: Page): Finding[] {
  const { headers } = page;
  const missing: string[] = [];
  if (new URL(page.url).protocol === 'https:' && !headers.has('strict-transport-security')) {
    missing.push('Strict-Transport-Security');
  }
  if (!headers.has('content-security-policy')) missing.push('Content-Security-Policy');
  if (!headers.has('x-content-type-options')) missing.push('X-Content-Type-Options');
  const csp = headers.get('content-security-policy') ?? '';
  if (!headers.has('x-frame-options') && !csp.includes('frame-ancestors')) {
    missing.push('X-Frame-Options (ou CSP frame-ancestors)');
  }
  if (missing.length === 0) return [];
  return [
    {
      id: 'headers:missing',
      severity: 'low',
      title: 'En-têtes de sécurité HTTP manquants',
      detail: missing.join(', '),
      fix: 'Ajoute-les dans la configuration de ton hébergeur (vercel.json, netlify.toml, fichier _headers…).',
    },
  ];
}
