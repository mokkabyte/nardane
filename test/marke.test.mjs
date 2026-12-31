// Name, Kennung und Quelltext-Adresse stehen nur in public/js/marke.js; Dateien mit jeder der bekannten Kennungen sind lesbar.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { umgebung, DEMO } from './helfer/umgebung.mjs';
import { launch, openPage, KEIN_BROWSER } from './helfer/browser.mjs';
import { NAME, KURZNAME, KENNUNG, KENNUNGEN } from '../public/js/marke.js';
import { TreeDB } from '../lib/db.mjs';
import { importGedcom } from '../lib/gedcom.mjs';
import * as backup from '../lib/backup.mjs';

const browser = await launch();
let u, admin;
before(async () => { u = await umgebung(); admin = await u.als('admin'); });
after(async () => { await browser?.close(); await u?.ende(); });

test('Startseite, Manifest und Exporte tragen den Namen aus marke.js', async () => {
  const g = u.gast(), seite = (await g.get('/')).text;
  assert.ok(seite.includes(`<title>${NAME}</title>`));
  assert.ok(seite.includes(`content="${KURZNAME}"`));
  const m = await g.get('/manifest.webmanifest');
  assert.match(m.headers.get('content-type'), /manifest\+json/);
  assert.deepEqual([m.json.name, m.json.short_name], [NAME, KURZNAME]);
  assert.equal((await g.get('/manifest.webmanifest', { 'If-None-Match': m.headers.get('etag') })).status, 304);
  for (const x of [seite, m.text]) assert.doesNotMatch(x, /%\w*NAME%/);
  assert.deepEqual((await admin.get('/api/export/gedcom')).text.split(/\r?\n/).slice(1, 3), [`1 SOUR ${KENNUNG.toUpperCase()}`, `2 NAME ${NAME}`]);
  const j = await admin.get('/api/export/json');
  assert.equal(j.json.format, KENNUNG);
  assert.ok(j.headers.get('content-disposition').includes(`"${KENNUNG}-backup-`));
});

test('Der Name steht sonst nirgends fest im Programm', () => {
  const dateien = ['server.mjs', ...fs.readdirSync('lib').map(f => `lib/${f}`), 'public/index.html', 'public/manifest.webmanifest',
    ...fs.readdirSync('public/js', { recursive: true }).map(f => `public/js/${f}`), ...fs.readdirSync('public/css').map(f => `public/css/${f}`)];
  const fest = new RegExp(KENNUNGEN.join('|'), 'i');
  const treffer = dateien.filter(f => fs.statSync(f).isFile() && !/js\/(marke|altbestand|changelog)\.js$/.test(f) && fest.test(fs.readFileSync(f, 'utf8')));
  assert.deepEqual(treffer, []);
});

test('Stammbaumdaten und Sicherungen mit jeder bekannten Kennung sind lesbar, fremde nicht', async () => {
  const daten = (await admin.get('/api/export/json')).json;
  for (const k of KENNUNGEN) {
    const r = await admin.post('/api/import/json?dry=1', { ...daten, format: k });
    assert.deepEqual([r.status, r.json.persons_new], [200, daten.persons.length], k);
    assert.equal(backup.labelOf(`${k}-2026-01-31T02-15-00Z-2-vor-import.tar.gz`), 'vor-import');
    assert.ok(backup.BACKUP_RE.test(`${k}-2026-01-31T02-15-00Z.tar.gz`));
  }
  const r = await admin.post('/api/import/json?dry=1', { ...daten, format: 'anderes' });
  assert.equal(r.status, 400);
  assert.ok(r.json.error.includes(NAME), r.json.error);
  assert.equal(backup.BACKUP_RE.test('anderes-2026-01-31T02-15-00Z.tar.gz'), false);
  // Einzelne Datenbank-Kopie
  assert.equal(backup.labelOf('vor-import-20260131-021500.db'), 'vor-import');
});

test('GEDCOM aus eigenem Export: ohne Markierung kein Profilbild, bei fremden Dateien das erste Bild', () => {
  const datei = quelle => Buffer.from(`0 HEAD\n1 SOUR ${quelle}\n1 CHAR UTF-8\n0 @M1@ OBJE\n1 FILE media/x.jpg\n0 @I1@ INDI\n1 NAME A /B/\n1 OBJE @M1@\n0 TRLR\n`);
  const bild = quelle => { const db = new TreeDB(':memory:'); db.tx(() => importGedcom(db, datei(quelle), { replace: true })); const p = db.all().persons[0]; db.close(); return !!p.photo_id; };
  for (const k of KENNUNGEN) assert.equal(bild(k.toUpperCase()), false, k);
  assert.equal(bild('ANDERES'), true);
});

test('Quelltext-Hinweis auf Anmeldeseite und „Neuigkeiten“ nur mit eingetragener Adresse', { skip: !browser && KEIN_BROWSER }, async () => {
  const adresse = 'https://example.org/quelltext';
  for (const [url, email] of [[adresse, null], ['', null], [adresse, DEMO.viewer], ['', DEMO.viewer]]) {
    const page = await openPage(browser, u.url, { email, password: DEMO.password, device: 'handy' });
    await page.route('**/js/marke.js', async r => {
      const a = await r.fetch();
      await r.fulfill({ status: 200, contentType: 'text/javascript', body: (await a.text()).replace(/(export const QUELLTEXT = )'[^']*'/, `$1'${url}'`) });
    });
    await page.goto(`${u.url}/#/news`);
    await page.waitForSelector(email ? '.news-rel' : '#auth input[name=email]');
    const wo = email ? '.news-page' : '#auth';
    assert.equal(await page.locator('.source-note').count(), url ? 1 : 0);
    if (url) {
      assert.equal((await page.textContent(`${wo} .source-note`)).trim(), 'Freie Software (AGPL-3.0) · Quelltext');
      assert.deepEqual(await page.$eval('.source-note a', a => [a.href, a.rel]), [url, 'noopener noreferrer']);
      const breite = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(breite <= 0, `${breite} px Überlauf`);
    }
    assert.deepEqual(page.fehler.filter(f => !/401/.test(f)), []);
    await page.context().close();
  }
});
