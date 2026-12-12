import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseScanTarget } from '../worker/target.ts';

test('accepte une app publique en https, sans le fragment', () => {
  assert.equal(
    parseScanTarget('https://mon-app.lovable.app/dashboard#profil'),
    'https://mon-app.lovable.app/dashboard',
  );
});

test('refuse tout ce qui ne vise pas un site web public', () => {
  const refused: unknown[] = [
    'http://mon-app.com',
    'https://127.0.0.1',
    'https://2130706433',
    'https://[::1]/',
    'https://localhost',
    'https://intranet',
    'https://nas.local',
    'https://mon-app.com:8443',
    'https://user:pass@mon-app.com',
    'ftp://mon-app.com',
    'pas une url',
    42,
    null,
    `https://mon-app.com/${'x'.repeat(3000)}`,
  ];
  for (const input of refused) assert.equal(parseScanTarget(input), undefined, String(input));
});

test('en dev local uniquement, les cibles locales sont permises', () => {
  assert.equal(parseScanTarget('http://127.0.0.1:8790/', true), 'http://127.0.0.1:8790/');
});
