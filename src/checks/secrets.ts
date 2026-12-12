import type { Finding, Severity } from '../finding.ts';
import type { Script } from '../page.ts';

interface SecretKind {
  id: string;
  label: string;
  severity: Severity;
}

interface SecretPattern extends SecretKind {
  regex: RegExp;
}

// Only keys that are secret by design. Public-by-design keys (Supabase anon/publishable,
// Firebase apiKey, Stripe pk_) are deliberately absent: flagging them is the classic false positive.
// ponytail: hand-picked list; port more gitleaks rules when real scans show misses.
const SECRET_PATTERNS: SecretPattern[] = [
  {
    id: 'stripe-secret',
    label: 'Stripe',
    severity: 'critical',
    regex: /\b[sr]k_live_[0-9a-zA-Z]{20,}/g,
  },
  {
    id: 'supabase-secret',
    label: 'Supabase',
    severity: 'critical',
    regex: /\bsb_secret_[\w-]{20,}/g,
  },
  { id: 'anthropic', label: 'Anthropic', severity: 'critical', regex: /\bsk-ant-[\w-]{20,}/g },
  {
    id: 'openai',
    label: 'OpenAI',
    severity: 'critical',
    regex: /\bsk-(?!ant-)(?:proj-|svcacct-)?[\w-]{32,}/g,
  },
  { id: 'aws', label: 'AWS', severity: 'critical', regex: /\bAKIA[0-9A-Z]{16}\b/g },
  {
    id: 'github',
    label: 'GitHub',
    severity: 'critical',
    regex: /\b(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_\w{50,})/g,
  },
  {
    id: 'private-key',
    label: 'clé privée',
    severity: 'critical',
    regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g,
  },
  { id: 'sendgrid', label: 'SendGrid', severity: 'high', regex: /\bSG\.[\w-]{22}\.[\w-]{43}\b/g },
];

const SERVICE_ROLE: SecretKind = {
  id: 'supabase-service-role',
  label: 'Supabase (clé service_role)',
  severity: 'critical',
};

export const JWT = /\beyJ[\w-]{5,}\.eyJ[\w-]{5,}\.[\w-]{10,}/g;

/** The `role` claim of a JWT, without verifying it: we only need to know what the key grants. */
export function jwtRole(token: string): string | undefined {
  const payload = token.split('.')[1];
  if (!payload) return undefined;
  try {
    const claims: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (typeof claims !== 'object' || claims === null || !('role' in claims)) return undefined;
    return typeof claims.role === 'string' ? claims.role : undefined;
  } catch {
    // Shaped like a JWT but not decodable: a lookalike string in the bundle, not a key.
    return undefined;
  }
}

export function mask(secret: string): string {
  return `${secret.slice(0, 8)}… (${secret.length} caractères)`;
}

export function findSecrets(scripts: Script[]): Finding[] {
  const findings = new Map<string, Finding>(); // keyed by secret value: one finding per leaked key
  for (const script of scripts) {
    for (const pattern of SECRET_PATTERNS) {
      for (const [value] of script.code.matchAll(pattern.regex)) {
        if (!findings.has(value)) findings.set(value, secretFinding(pattern, value, script.url));
      }
    }
    for (const [token] of script.code.matchAll(JWT)) {
      if (jwtRole(token) !== 'service_role' || findings.has(token)) continue;
      findings.set(token, secretFinding(SERVICE_ROLE, token, script.url));
    }
  }
  return [...findings.values()];
}

function secretFinding(kind: SecretKind, value: string, url: string): Finding {
  return {
    id: `secret:${kind.id}`,
    severity: kind.severity,
    title: `Secret exposé dans le JavaScript public : ${kind.label}`,
    detail: `${mask(value)} trouvé dans ${url}. N'importe quel visiteur peut le lire et s'en servir.`,
    fix: 'Révoque ce secret tout de suite chez le fournisseur, crée-en un nouveau et utilise-le uniquement côté serveur (route API, Edge Function). Le retirer du code ne suffit pas : il a déjà pu être copié.',
  };
}
