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
  const origin = new URL(page.url).origin;
  const findings: Finding[] = [];
  for (const path of ENV_FILES) {
    if (await probe(http, origin + path, isEnvFile)) findings.push(envFinding(path));
  }
  if (await probe(http, `${origin}/.git/config`, isGitConfig)) findings.push(GIT_FINDING);
  const maps = await countExposedSourceMaps(http, page);
  if (maps > 0) findings.push(sourceMapFinding(maps));
  return findings;
}

async function probe(
  http: Http,
  url: string,
  matches: (text: string) => boolean,
): Promise<boolean> {
  const response = await fetchText(http, url, PROBE_BYTES);
  return response.status === 200 && matches(response.text);
}

async function countExposedSourceMaps(http: Http, page: Page): Promise<number> {
  let count = 0;
  for (const script of page.scripts) {
    if (script.inline) continue;
    if (await probe(http, `${script.url}.map`, isSourceMap)) count += 1;
  }
  return count;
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

function sourceMapFinding(count: number): Finding {
  return {
    id: 'exposed:sourcemap',
    severity: 'medium',
    title: `Source maps publiques (${count} fichier(s))`,
    detail: 'Elles permettent de reconstruire ton code source original, commentaires compris.',
    fix: 'Désactive-les en production (Vite : build.sourcemap = false) ou limite leur accès.',
  };
}
