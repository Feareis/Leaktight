import { html } from 'hono/html';
import type { Finding, Severity } from '../src/finding.ts';
import type { ScanReport } from './store.ts';

type View = ReturnType<typeof html>;

const SEVERITY_LABELS: Record<Severity, string> = {
  critical: 'Critique',
  high: 'Élevée',
  medium: 'Moyenne',
  low: 'Faible',
};

const plural = (count: number, one: string, many: string) => `${count} ${count > 1 ? many : one}`;

function layout(title: string, body: View, refresh = false): View {
  return html`<!doctype html>
<html lang="fr">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    ${refresh ? html`<meta http-equiv="refresh" content="3" />` : ''}
    <title>${title}</title>
    <link rel="stylesheet" href="/style.css" />
  </head>
  <body>
    <header class="site"><a class="wordmark" href="/">Leaktight</a></header>
    <main>${body}</main>
  </body>
</html>`;
}

export function homePage(form: { url?: string; error?: string } = {}): View {
  const invalid = form.error ? html`aria-invalid="true" aria-describedby="url-error"` : '';
  return layout(
    'Leaktight : ton app fuit-elle ?',
    html`<h1>Ton app fuit-elle&nbsp;?</h1>
      <p class="lede">
        Colle l'adresse de ton app. Leaktight cherche les erreurs qui font fuiter des données, en
        regardant ce que n'importe quel visiteur peut voir, et t'explique comment les corriger.
      </p>
      <form class="bench" method="post" action="/scans">
        <label for="url">Adresse de ton app</label>
        <div class="bench-row">
          <input id="url" name="url" type="url" inputmode="url" required
            placeholder="https://mon-app.fr" value="${form.url ?? ''}" ${invalid} />
          <button type="submit">Lancer le test</button>
        </div>
        ${form.error ? html`<p class="error" id="url-error">${form.error}</p>` : ''}
        <p class="note">Ne teste que des apps qui t'appartiennent ou que tu as l'autorisation de tester.</p>
      </form>
      <section class="checks" aria-labelledby="checks-title">
        <h2 id="checks-title">Ce que le test vérifie</h2>
        <dl>
          <dt>Les clés secrètes dans le code public</dt>
          <dd>Stripe, OpenAI, Anthropic, AWS, la clé service_role de Supabase… Les clés prévues pour être publiques ne sont pas signalées.</dd>
          <dt>Les tables Supabase lisibles par tout le monde</dt>
          <dd>Leaktight compte les lignes accessibles sans jamais télécharger leur contenu.</dd>
          <dt>Les fichiers publiés par erreur</dt>
          <dd>Fichiers .env, dossier .git, source maps.</dd>
          <dt>Les protections du navigateur</dt>
          <dd>Les en-têtes de sécurité HTTP qui limitent les attaques depuis d'autres sites.</dd>
        </dl>
      </section>`,
  );
}

export function reportPage(report: ScanReport): View {
  const running = report.status === 'running';
  return layout(
    `Rapport Leaktight : ${report.target}`,
    html`<p class="target">Rapport pour <strong>${report.target}</strong></p>
      ${running ? runningState() : verdict(report.findings)}
      ${report.findings.length > 0 ? html`<ul class="findings">${report.findings.map(findingItem)}</ul>` : ''}
      ${report.errors.length > 0 ? incomplete(report.errors) : ''}
      ${running ? '' : html`<p class="again"><a href="/">Tester une autre app</a></p>`}`,
    running,
  );
}

function runningState(): View {
  return html`<h1>Test en cours</h1>
    <div class="waterline" aria-hidden="true"></div>
    <p class="lede">La page se met à jour toute seule. Le test prend en général moins d'une minute.</p>`;
}

function verdict(findings: Finding[]): View {
  if (findings.length === 0) {
    return html`<h1>Aucune fuite trouvée</h1>
      <p class="lede">
        Ces vérifications couvrent les erreurs les plus fréquentes, pas toutes : ce résultat ne
        prouve pas que l'app est sûre.
      </p>`;
  }
  const critical = findings.filter((finding) => finding.severity === 'critical').length;
  return html`<h1>${plural(findings.length, 'problème trouvé', 'problèmes trouvés')}</h1>
    ${critical > 0 ? html`<p class="lede">Dont ${plural(critical, 'critique', 'critiques')}, à corriger en priorité.</p>` : ''}`;
}

function findingItem(finding: Finding): View {
  return html`<li class="finding" data-severity="${finding.severity}">
    <p class="severity">${SEVERITY_LABELS[finding.severity]}</p>
    <h2>${finding.title}</h2>
    <p>${finding.detail}</p>
    <p class="fix"><strong>Correctif :</strong> ${finding.fix}</p>
  </li>`;
}

function incomplete(errors: string[]): View {
  return html`<section class="incomplete" aria-labelledby="incomplete-title">
    <h2 id="incomplete-title">Vérifications incomplètes</h2>
    <p>Ces parties du test n'ont pas pu aller au bout :</p>
    <ul>${errors.map((error) => html`<li>${error}</li>`)}</ul>
  </section>`;
}

export function notFoundPage(): View {
  return layout(
    'Rapport introuvable',
    html`<h1>Rapport introuvable</h1>
      <p class="lede">Ce lien ne correspond à aucun test. Vérifie l'adresse, ou lance un nouveau test.</p>
      <p class="again"><a href="/">Lancer un test</a></p>`,
  );
}
