import { html } from 'hono/html';
import type { Finding, Severity } from '../src/finding.ts';
import type { Viewer } from './env.ts';
import { PROOF_NAME, type Site } from './sites.ts';
import type { ScanReport, ScanSummary } from './store.ts';

type View = ReturnType<typeof html>;

const SEVERITY_LABELS: Record<Severity, string> = {
  critical: 'Critique',
  high: 'Élevée',
  medium: 'Moyenne',
  low: 'Faible',
};

const plural = (count: number, one: string, many: string) => `${count} ${count > 1 ? many : one}`;

interface LayoutOptions {
  viewer?: Viewer | undefined;
  refresh?: boolean;
}

function layout(title: string, body: View, { viewer, refresh = false }: LayoutOptions = {}): View {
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
    <header class="site">
      <a class="wordmark" href="/">Leaktight</a>
      ${viewer ? account(viewer) : ''}
    </header>
    <main>${body}</main>
  </body>
</html>`;
}

function account(viewer: Viewer): View {
  return html`<nav class="account" aria-label="Compte">
    <a class="who" href="/compte">${viewer.name}</a>
    <a href="/sites">Mes sites</a>
    <a href="/rapports">Mes rapports</a>
    <form method="post" action="/logout"><button class="link" type="submit">Se déconnecter</button></form>
  </nav>`;
}

export interface UrlForm {
  url?: string;
  error?: string;
  /** The error is a missing ownership proof: link to where it is given. */
  needsProof?: boolean;
}

function urlField(label: string, button: string, form: UrlForm): View {
  const invalid = form.error ? html`aria-invalid="true" aria-describedby="url-error"` : '';
  const proofLink = form.needsProof ? html` <a href="/sites">Ajouter et vérifier ce site</a>` : '';
  return html`<label for="url">${label}</label>
    <div class="bench-row">
      <input id="url" name="url" type="url" inputmode="url" required
        placeholder="https://mon-app.fr" value="${form.url ?? ''}" ${invalid} />
      <button type="submit">${button}</button>
    </div>
    ${form.error ? html`<p class="error" id="url-error">${form.error}${proofLink}</p>` : ''}`;
}

function signInForm(loginFailed: boolean): View {
  return html`<form class="login" method="post" action="/login">
    <button type="submit">Se connecter avec GitHub</button>
    ${loginFailed ? html`<p class="error">La connexion avec GitHub n'a pas abouti. Réessaie.</p>` : ''}
    <p class="note">
      Le compte sert à prouver que l'app t'appartient avant de la tester. GitHub transmet à
      Leaktight ton nom, ta photo de profil et ton adresse e-mail, rien d'autre.
    </p>
  </form>`;
}

export function homePage({
  viewer,
  form = {},
  loginFailed = false,
}: {
  viewer?: Viewer | undefined;
  form?: UrlForm;
  loginFailed?: boolean;
}): View {
  const start = viewer
    ? html`<form class="bench" method="post" action="/scans">
        ${urlField('Adresse de ton app', 'Lancer le test', form)}
        <p class="note">Seules les apps vérifiées dans <a href="/sites">Mes sites</a> peuvent être testées.</p>
      </form>`
    : signInForm(loginFailed);
  return layout(
    'Leaktight : ton app fuit-elle ?',
    html`<h1>Ton app fuit-elle&nbsp;?</h1>
      <p class="lede">
        Leaktight cherche les erreurs qui font fuiter des données, en regardant ce que n'importe
        quel visiteur peut voir de ton app, et t'explique comment les corriger.
      </p>
      ${start}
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
    { viewer },
  );
}

export interface SitesForm extends UrlForm {
  /** The last proof attempt that failed, shown under its site. */
  failed?: { origin: string; problems: string[] };
}

export function sitesPage(viewer: Viewer, sites: Site[], form: SitesForm = {}): View {
  const list =
    sites.length === 0
      ? html`<p class="empty">Aucun site pour l'instant. Ajoute l'adresse de ton app ci-dessus.</p>`
      : html`<ul class="sites">${sites.map((site) => siteItem(site, form.failed))}</ul>`;
  return layout(
    'Mes sites : Leaktight',
    html`<h1>Mes sites</h1>
      <p class="lede">
        Leaktight ne teste que les apps dont tu as prouvé qu'elles t'appartiennent. Une seule preuve
        par site suffit, et elle reste valable.
      </p>
      <form class="bench" method="post" action="/sites">
        ${urlField('Adresse du site à ajouter', 'Ajouter', form)}
      </form>
      ${list}`,
    { viewer },
  );
}

function removeForm(site: Site): View {
  return html`<form class="remove" method="post" action="/sites/remove">
    <input type="hidden" name="origin" value="${site.origin}" />
    <button class="link" type="submit">Retirer ce site</button>
  </form>`;
}

function siteItem(site: Site, failed: SitesForm['failed']): View {
  if (site.verified) {
    return html`<li class="site-item" data-state="verified">
      <h2>${site.origin}</h2>
      <p class="state">Propriété vérifiée</p>
      <form method="post" action="/scans">
        <input type="hidden" name="url" value="${site.origin}/" />
        <button class="action" type="submit">Lancer le test</button>
      </form>
      ${removeForm(site)}
    </li>`;
  }
  const problems = failed?.origin === site.origin ? failed.problems : [];
  return html`<li class="site-item" data-state="pending">
    <h2>${site.origin}</h2>
    <p class="state">En attente de preuve</p>
    <p>Publie l'une de ces trois preuves, puis lance la vérification :</p>
    <dl class="proofs">
      <dt>Une balise dans le &lt;head&gt; de la page d'accueil</dt>
      <dd><code>${`<meta name="${PROOF_NAME}" content="${site.token}">`}</code></dd>
      <dt>Ou un fichier publié à l'adresse ${site.origin}/.well-known/leaktight.txt, contenant</dt>
      <dd><code>${site.token}</code></dd>
      <dt>Ou un enregistrement DNS TXT sur _leaktight.${new URL(site.origin).hostname}, valant</dt>
      <dd><code>${site.token}</code></dd>
    </dl>
    ${
      problems.length > 0
        ? html`<div class="error" role="alert">
            <p>Aucune preuve trouvée :</p>
            <ul>${problems.map((problem) => html`<li>${problem}</li>`)}</ul>
          </div>`
        : ''
    }
    <form method="post" action="/sites/verify">
      <input type="hidden" name="origin" value="${site.origin}" />
      <button class="action" type="submit">Vérifier</button>
    </form>
    ${removeForm(site)}
  </li>`;
}

const DATE = new Intl.DateTimeFormat('fr-FR', {
  dateStyle: 'long',
  timeStyle: 'short',
  timeZone: 'Europe/Paris',
});

function summary(scan: ScanSummary): string {
  if (scan.status === 'running') return 'Test en cours';
  if (scan.findings === 0) return 'Aucune fuite trouvée';
  const found = plural(scan.findings, 'problème trouvé', 'problèmes trouvés');
  return scan.critical > 0
    ? `${found}, dont ${plural(scan.critical, 'critique', 'critiques')}`
    : found;
}

export function reportsPage(viewer: Viewer, scans: ScanSummary[]): View {
  const list =
    scans.length === 0
      ? html`<p class="empty">Aucun rapport pour l'instant. Lance un test depuis <a href="/sites">Mes sites</a>.</p>`
      : html`<ul class="reports">
          ${scans.map(
            (scan) => html`<li>
              <a href="/scans/${scan.id}">
                <strong>${scan.target}</strong>
                <span class="when">${DATE.format(scan.createdAt)}</span>
                <span class="verdict" data-critical="${scan.critical > 0 ? 'true' : 'false'}">${summary(scan)}</span>
              </a>
            </li>`,
          )}
        </ul>`;
  return layout(
    'Mes rapports : Leaktight',
    html`<h1>Mes rapports</h1>
      <p class="lede">Chaque rapport est gardé 30 jours, puis effacé.</p>
      ${list}`,
    { viewer },
  );
}

export function reportPage(report: ScanReport, viewer: Viewer): View {
  const running = report.status === 'running';
  return layout(
    `Rapport Leaktight : ${report.target}`,
    html`<p class="target">Rapport pour <strong>${report.target}</strong></p>
      ${running ? runningState() : verdict(report.findings)}
      ${report.findings.length > 0 ? html`<ul class="findings">${report.findings.map(findingItem)}</ul>` : ''}
      ${report.errors.length > 0 ? incomplete(report.errors) : ''}
      ${running ? '' : html`<p class="again"><a href="/rapports">Tous mes rapports</a></p>`}`,
    { viewer, refresh: running },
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

export function accountPage(viewer: Viewer, error?: string): View {
  return layout(
    'Mon compte : Leaktight',
    html`<h1>Mon compte</h1>
      <p class="lede">Connecté avec GitHub en tant que <strong>${viewer.name}</strong>.</p>
      <section class="danger" aria-labelledby="delete-title">
        <h2 id="delete-title">Supprimer mon compte</h2>
        <p>
          Ton compte, tes sites et tous tes rapports sont effacés tout de suite, définitivement.
          Tu pourras ensuite retirer de tes sites les preuves de propriété publiées.
        </p>
        <p>
          L'autorisation donnée à Leaktight reste listée sur GitHub : tu peux la révoquer dans
          Settings, Applications, Authorized OAuth Apps.
        </p>
        <form method="post" action="/compte/supprimer">
          <label class="confirm">
            <input type="checkbox" name="confirm" value="oui" required
              ${error ? html`aria-invalid="true" aria-describedby="delete-error"` : ''} />
            Je comprends que la suppression est définitive.
          </label>
          ${error ? html`<p class="error" id="delete-error">${error}</p>` : ''}
          <button class="action danger-action" type="submit">Supprimer mon compte</button>
        </form>
      </section>`,
    { viewer },
  );
}

export function notFoundPage(viewer?: Viewer): View {
  return layout(
    'Page introuvable',
    html`<h1>Introuvable</h1>
      <p class="lede">Ce lien ne correspond à rien qui t'appartienne. Vérifie l'adresse, ou repars de tes sites.</p>
      <p class="again"><a href="/sites">Mes sites</a></p>`,
    { viewer },
  );
}
