import type { Finding } from '../finding.ts';
import { fetchText, type Http, looksLikeHtml } from '../http.ts';
import type { Page } from '../page.ts';

const ENV_FILES = ['/.env', '/.env.local', '/.env.production'];
const PROBE_BYTES = 64 * 1024;

// Every probe checks the content, not only the status: SPAs answer 200 + index.html everywhere.
const isEnvFile = (text: string) => !looksLikeHtml(text) && /^[A-Z][A-Z0-9_]*=/m.test(text);
const isGitConfig = (text: string) => !looksLikeHtml(text) && text.includes('[core]');
const isSourceMap = (text: string) => /^\s*\{/.test(text) && /"version"\s*:\s*3/.test(text);

const GIT_FINDING: Finding = {
  id: 'exposed:/.git',
  severity: 'critical',
  title: 'Dossier .git accessible publiquement',
  detail:
    "Tout ton code source et son historique peuvent être téléchargés, y compris d'anciens secrets supprimés depuis.",
  fix: "Exclus le dossier .git du déploiement et révoque les secrets présents dans l'historique git.",
};

export async function checkExposedFiles(http: Http, page: Page): Promise<Finding[]> {
  const findings = await checkSensitiveFiles(http, new URL(page.url).origin);
  const scriptUrls = page.scripts.filter((script) => !script.inline).map((script) => script.url);
  const maps = await exposedSourceMaps(http, scriptUrls);
  if (maps.length > 0) findings.push(sourceMapFinding(maps.length));
  return findings;
}

/** `.env` files and `.git/config` at the site root (4 requests). */
export async function checkSensitiveFiles(http: Http, origin: string): Promise<Finding[]> {
  const findings: Finding[] = [];
  for (const path of ENV_FILES) {
    if (await probe(http, origin + path, isEnvFile)) findings.push(envFinding(path));
  }
  if (await probe(http, `${origin}/.git/config`, isGitConfig)) findings.push(GIT_FINDING);
  return findings;
}

/** The scripts whose source map can be downloaded (one request per script). */
export async function exposedSourceMaps(http: Http, scriptUrls: string[]): Promise<string[]> {
  const exposed: string[] = [];
  for (const url of scriptUrls) {
    if (await probe(http, `${url}.map`, isSourceMap)) exposed.push(url);
  }
  return exposed;
}

async function probe(
  http: Http,
  url: string,
  matches: (text: string) => boolean,
): Promise<boolean> {
  const response = await fetchText(http, url, PROBE_BYTES);
  return response.status === 200 && matches(response.text);
}

function envFinding(path: string): Finding {
  return {
    id: `exposed:${path}`,
    severity: 'critical',
    title: `Fichier ${path} téléchargeable publiquement`,
    detail: "Ce fichier contient en général toutes tes clés d'API et tes mots de passe.",
    fix: "Retire-le du dossier publié, bloque l'accès aux fichiers commençant par un point chez ton hébergeur, puis révoque toutes les clés qu'il contenait.",
  };
}

export function sourceMapFinding(count: number): Finding {
  return {
    id: 'exposed:sourcemap',
    severity: 'medium',
    title: `Source maps publiques (${count} fichier${count > 1 ? 's' : ''})`,
    detail: 'Elles permettent de reconstruire ton code source original, commentaires compris.',
    fix: 'Désactive-les en production (Vite : build.sourcemap = false) ou limite leur accès.',
  };
}
