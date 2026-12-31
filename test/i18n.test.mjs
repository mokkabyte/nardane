import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { CHANGELOG, APP_VERSION } from '../public/js/changelog.js';
import { freshRelease } from '../public/js/news-badge.js';

test('Alle Texte sind übersetzt (de/en/tr)', () => {
  const out = execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'tools/i18n-check.mjs'], { encoding: 'utf8' });
  assert.match(out, /missing or faulty translations: 0 · untranslated German texts: 0/);
});
test('Neuigkeiten vollständig, Version überall gleich', () => {
  assert.equal(JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url))).version, APP_VERSION);
  assert.equal(CHANGELOG[0].version, APP_VERSION);
  for (const r of CHANGELOG) { assert.match(r.date, /^\d{4}-\d{2}-\d{2}$/); for (const x of [r.title, ...r.items]) for (const l of ['de', 'en', 'tr']) assert.ok(x[l]?.trim(), `${r.version} ${l}`); }
});
test('Hinweis nach einem Update: nur wenn der Browser zuletzt eine ältere Version von hier gesehen hat', t => {
  const speicher = new Map(), alt = { ...CHANGELOG[0], version: '0.0.1' };
  const vorher = ['localStorage', 'document'].map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: k => speicher.get(k) ?? null, setItem: (k, v) => speicher.set(k, v) } });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { querySelector: () => null } });
  CHANGELOG.push(alt); // auch die erste Version hat damit eine Vorgängerin
  t.after(() => {
    CHANGELOG.pop();
    for (const [k, d] of vorher) if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k];
  });
  const gesehen = v => { speicher.clear(); if (v) speicher.set('ft.newsSeen', v); return [freshRelease()?.version ?? null, speicher.get('ft.newsSeen') ?? null]; };
  assert.deepEqual(gesehen(''), [null, null], 'Erstbesuch');
  assert.deepEqual(gesehen('0.0.1'), [APP_VERSION, '0.0.1'], 'ältere Version');
  assert.deepEqual(gesehen(APP_VERSION), [null, APP_VERSION], 'dieselbe Version');
  for (const fremd of ['0.0.2', '99.0.0', 'x']) assert.deepEqual(gesehen(fremd), [null, APP_VERSION], `unbekannt: ${fremd}`);
});
