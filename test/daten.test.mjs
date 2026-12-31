// Datensicherheit: Importe, volle Platte, gesperrte Datenbank, fehlende Fotos, Uploads, Familienbrief, externe Kopie
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { umgebung, mengen, DEMO } from './helfer/umgebung.mjs';
import { launch, openPage, KEIN_BROWSER } from './helfer/browser.mjs';
import { TreeDB } from '../lib/db.mjs';
import * as gedcom from '../lib/gedcom.mjs';
import * as backup from '../lib/backup.mjs';
import * as digest from '../lib/digest.mjs';
import { KENNUNG } from '../public/js/marke.js';
import { lt } from '../lib/i18n.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const wege = [];
const ordner = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-daten-')); wege.push(d); return d; };
const personen = async c => (await c.get('/api/tree')).json.persons.length;
const archive = d => { try { return fs.readdirSync(path.join(d, 'backups')).filter(f => f.endsWith('.tar.gz')); } catch { return []; } };
/** Zweite Verbindung auf die Datenbank des laufenden Servers (wie ein Werkzeug auf der Kommandozeile) */
const zweite = d => { const c = new DatabaseSync(path.join(d, 'familytree.db')); c.exec('PRAGMA busy_timeout = 3000'); return c; };
/** Mails aus dem Datei-Versand: [{ betreff, an, text }] – entschlüsselt, älteste zuerst */
function mails(d) {
  const o = path.join(d, 'outbox');
  if (!fs.existsSync(o)) return [];
  return fs.readdirSync(o).filter(f => f.endsWith('.eml')).sort().map(f => {
    const [kopf, ...rest] = fs.readFileSync(path.join(o, f), 'utf8').split('\r\n\r\n');
    const wort = s => s.replace(/\r\n /g, '').replace(/=\?UTF-8\?B\?([^?]*)\?=/g, (_, b) => Buffer.from(b, 'base64').toString('utf8'));
    const text = Buffer.from(rest.join('\n\n').replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');
    return { betreff: wort(/^Subject: ([\s\S]*?)\r\n(?! )/m.exec(kopf)[1]), text };
  });
}

const browser = await launch(); // vor dem ersten Test – ein „await“ dazwischen brächte die Testreihenfolge durcheinander
let u, admin, mit;
before(async () => { u = await umgebung(); admin = await u.als('admin'); mit = await u.als('editor'); });
after(async () => { await browser?.close(); await u.ende(); for (const d of wege) fs.rmSync(d, { recursive: true, force: true }); });

// ---------- GEDCOM hinzufügen ----------

test('GEDCOM hinzufügen: Vorschau erkennt die eigene Exportdatei, fremde Dateien nicht', async () => {
  const ged = Buffer.from((await admin.get('/api/export/gedcom')).text);
  const n = await personen(admin);
  const dry = (await admin.call('POST', '/api/import/gedcom?dry=1', ged)).json;
  assert.equal(dry.persons_new, n);
  assert.ok(dry.known > n * 0.95, `erkannt ${dry.known} von ${n}`);
  assert.equal(await personen(admin), n, 'die Vorschau ändert nichts');
  // Gleiche Kennungen (I1, I2 …) vergibt jedes Programm – das allein ist kein Treffer
  const fremd = Buffer.from(`0 HEAD\n1 SOUR X\n1 CHAR UTF-8\n${Array.from({ length: 50 }, (_, i) => `0 @I${i + 1}@ INDI\n1 NAME Fremd${i} /Beispiel/\n1 BIRT\n2 DATE 1 JAN 19${10 + i}\n`).join('')}0 TRLR\n`);
  assert.deepEqual((({ persons_new, known }) => ({ persons_new, known }))((await admin.call('POST', '/api/import/gedcom?dry=1', fremd)).json), { persons_new: 50, known: 0 });
});

test('GEDCOM hinzufügen: legt vorher eine Sicherung an und nennt ihren Namen; ohne Sicherung kein Import', async () => {
  const ged = Buffer.from('0 HEAD\n1 SOUR X\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME Zusatz /Beispiel/\n0 TRLR\n');
  const n = await personen(admin), bisher = archive(u.dir);
  const r = await admin.call('POST', '/api/import/gedcom?mode=append', ged);
  assert.equal(r.status, 200, r.text);
  assert.ok(r.json.backup.endsWith(`-${backup.ANLASS.import}.tar.gz`), r.json.backup);
  assert.equal(await personen(admin), n + 1);
  assert.equal(archive(u.dir).length, bisher.length + 1);
  const vorher = await backup.verifyBackup(path.join(u.dir, 'backups', r.json.backup));
  assert.equal(vorher.persons, n, 'Sicherung enthält den Stand vor dem Import');
  assert.equal((await admin.get('/api/backups')).json.backups.find(b => b.name === r.json.backup).label, backup.ANLASS.import);

  // Sicherungsordner unbrauchbar (Datei statt Ordner) → 503, nichts geändert
  const b = path.join(u.dir, 'backups'), weg = path.join(u.dir, 'backups-weg');
  fs.renameSync(b, weg);
  fs.writeFileSync(b, 'kein Ordner');
  try {
    const f = await admin.call('POST', '/api/import/gedcom?mode=append', ged);
    assert.equal(f.status, 503, f.text);
    assert.match(f.json.error, /nichts geändert/);
    assert.equal(await personen(admin), n + 1);
  } finally { fs.rmSync(b); fs.renameSync(weg, b); }
});

test('Einstellungen: „Hinzufügen“ fragt mit Personenzahl nach, warnt vor doppelten und importiert erst nach Bestätigung', { skip: !browser && KEIN_BROWSER }, async () => {
  const n = await personen(admin);
  const eigene = path.join(ordner(), 'eigene.ged'), neu = path.join(ordner(), 'neu.ged');
  fs.writeFileSync(eigene, (await admin.get('/api/export/gedcom')).text);
  fs.writeFileSync(neu, '0 HEAD\n1 SOUR X\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME Ganzneu /Beispiel/\n1 BIRT\n2 DATE 3 MAR 1903\n0 TRLR\n');
  const page = await openPage(browser, u.url, { email: DEMO.admin, password: DEMO.password });
  await page.goto(`${u.url}/#/settings`);
  const waehlen = async datei => {
    const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-ged="append"]')]);
    await fc.setFiles(datei);
    await page.waitForSelector('.st-replace', { timeout: 15000 });
  };
  await waehlen(eigene);
  const text = await page.textContent('.st-replace');
  assert.ok(text.includes(n.toLocaleString('de-DE')), text);
  assert.match(text, /vermutlich schon im Stammbaum/);
  await page.click('.modal-foot button:has-text("Abbrechen")');
  await page.waitForSelector('.st-replace', { state: 'detached' });
  assert.equal(await personen(admin), n, 'Abbrechen importiert nichts');

  await waehlen(neu);
  assert.doesNotMatch(await page.textContent('.st-replace'), /vermutlich schon/);
  await Promise.all([page.waitForResponse(r => /mode=append/.test(r.url())), page.click('.modal-foot button:has-text("Hinzufügen")')]);
  await page.waitForSelector('text=/Vorher gesichert als/');
  assert.equal(await personen(admin), n + 1);
  assert.deepEqual(page.fehler, []);
  await page.context().close();
});

// ---------- Volle Platte ----------

const kannTmpfs = spawnSync('unshare', ['-rm', 'sh', '-c', 'mount -t tmpfs -o size=1m tmpfs /mnt']).status === 0;
test('Volle Platte: Sicherungsprüfung meldet den Fehler, Ansehen geht weiter, Speichern scheitert verständlich', { skip: !kannTmpfs && 'kein eigenes tmpfs möglich' }, async () => {
  const d = ordner();
  const p = spawn('unshare', ['-rm', 'sh', '-c', 'mount -t tmpfs -o size=24m tmpfs "$1" && exec "$2" --disable-warning=ExperimentalWarning test/helfer/volle-platte.mjs "$1"', 'sh', d, process.execPath], { cwd: ROOT });
  let aus = '';
  p.stdout.on('data', x => { aus += x; }); p.stderr.on('data', x => { aus += x; });
  await once(p, 'exit');
  const r = JSON.parse(/ERGEBNIS (.*)/.exec(aus)?.[1] || 'null');
  assert.ok(r, aus);
  assert.equal(r.absturz, undefined, 'kein unbehandelter Fehler');
  assert.equal(r.pruefung.ok, false);
  assert.match(r.pruefung.error, /ENOSPC/);
  assert.equal(r.auspacken, 'ENOSPC');
  assert.deepEqual(r.lesen, [200, 200, 200], 'Ansehen mit einer Sitzung von vor zwei Stunden');
  for (const k of ['schreiben', 'upload', 'anmelden']) { assert.equal(r[k].status, 503, k); assert.match(r[k].error, /kein Speicherplatz/, k); }
  assert.equal(r.reste, 0, 'kein halber Upload im Medienordner');
  assert.equal(r.meldungen, 1, 'nicht jede Anfrage schreibt ins Protokoll');
  assert.deepEqual(r.log, { voll: true, rollback: false }, 'die wahre Ursache steht im Protokoll');
  assert.deepEqual(r.danach, [200, 200]);
  assert.equal(r.neustart, 200);
  assert.equal(r.integritaet, 'ok');
});

// ---------- Gesperrte Datenbank ----------

test('Gesperrte Datenbank: kurz warten statt „Serverfehler“, sonst verständliche Meldung; danach geht alles weiter', async () => {
  const id = u.info.me.id, c = zweite(u.dir);
  try {
    c.exec('BEGIN IMMEDIATE');
    const lang = await admin.put(`/api/persons/${id}`, { nickname: 'gesperrt' });
    assert.equal(lang.status, 503, lang.text);
    assert.match(lang.json.error, /anderen Vorgang/);
    c.exec('COMMIT');
    // Eine gescheiterte Transaktion darf keine halbe zurücklassen: „alles oder nichts“ und Rückgängig gelten weiter
    const n = await personen(admin);
    assert.ok((await admin.post('/api/batch', { ops: [{ op: 'create', entity: 'persons', data: { first_name: 'Halb' } }, { op: 'update', entity: 'persons', id: 'gibt-es-nicht', data: {} }] })).status >= 400);
    assert.equal(await personen(admin), n);
  } finally { c.close(); }
  // Sperre endet nach einer halben Sekunde (eigener Prozess – der Server wartet synchron): Änderung kommt durch
  const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '-e', `const c = new (require('node:sqlite').DatabaseSync)(process.argv[1]); c.exec('PRAGMA busy_timeout=3000'); c.exec('BEGIN IMMEDIATE'); console.log('zu'); setTimeout(() => { c.exec('COMMIT'); c.close(); }, 500);`, path.join(u.dir, 'familytree.db')]);
  await once(p.stdout, 'data');
  const kurz = await admin.put(`/api/persons/${id}`, { nickname: 'kurz gewartet' });
  assert.equal(kurz.status, 200, kurz.text);
  assert.equal((await admin.get(`/api/persons/${id}`)).json.nickname, 'kurz gewartet');
});

// ---------- Verweise auf Gelöschtes ----------

test('Administrator mit altem Stand: Angaben an einer gelöschten Person werden abgelehnt statt unsichtbar gespeichert', async () => {
  const neu = async (e, d) => (await admin.post(`/api/${e}`, d)).json;
  const p = await neu('persons', { first_name: 'Bald' }), q = await neu('persons', { first_name: 'Bleibt' });
  const e = await neu('events', { person_id: q.id, type: 'OCCU', value: 'x' });
  await admin.del(`/api/persons/${p.id}`);
  const vorher = mengen((await admin.get('/api/tree')).json);
  for (const [entity, data] of [['events', { person_id: p.id, type: 'BIRT' }], ['names', { person_id: p.id, first_name: 'X' }], ['families', { man_id: p.id }], ['media_links', { person_id: p.id, media_id: 'weg' }], ['events', { person_id: q.id, type: 'BIRT', place_id: 'weg' }]]) {
    const r = await admin.post(`/api/${entity}`, data);
    assert.equal(r.status, 409, `${entity}: ${r.text}`);
    assert.match(r.json.error, /wurde inzwischen gelöscht/);
  }
  assert.equal((await admin.put(`/api/events/${e.id}`, { person_id: p.id })).status, 409);
  assert.match((await admin.post('/api/events', { person_id: p.id, type: 'BIRT' }, { 'X-FT-Lang': 'tr' })).json.error, /^Kişi bu arada silindi/);
  assert.deepEqual(mengen((await admin.get('/api/tree')).json), vorher);
  // Mitglieder: weiter die neutrale 403 (kein Hinweis, ob es die Person gibt)
  assert.equal((await mit.post('/api/events', { person_id: p.id, type: 'BIRT' })).status, 403);

  // Alter verwaister Verweis blockiert andere Felder desselben Datensatzes nicht; „$n“ im Batch geht weiter
  const c = zweite(u.dir);
  c.prepare('UPDATE events SET place_id = ? WHERE id = ?').run('verwaist', e.id);
  c.close();
  assert.equal((await admin.put(`/api/events/${e.id}`, { place_id: 'verwaist', value: 'y' })).status, 200);
  const b = await admin.post('/api/batch', { ops: [{ op: 'create', entity: 'persons', data: { first_name: 'Neu' } }, { op: 'create', entity: 'families', data: { man_id: '$0', woman_id: q.id } }] });
  assert.equal(b.status, 200, b.text);
});

// ---------- Uploads ----------

test('Uploads: Administrator-Upload wird vermerkt und nur unbenutzt nach einem Tag gelöscht', async () => {
  const lade = async inhalt => (await admin.call('POST', '/api/upload?name=bild.png', Buffer.from(inhalt))).json.file;
  const datei = f => fs.existsSync(path.join(u.dir, f));
  const [verwaist, benutzt, geloescht, neu] = [await lade('a'), await lade('b'), await lade('c'), await lade('d')];
  assert.equal((await admin.get(`/${verwaist}`)).text, 'a');
  const m1 = (await admin.post('/api/media', { title: 'Bild', file: benutzt })).json;
  const m2 = (await admin.post('/api/media', { title: 'Weg', file: geloescht })).json;
  await admin.del(`/api/media/${m2.id}`);
  const c = zweite(u.dir);
  assert.equal(c.prepare('SELECT count(*) n FROM uploads WHERE file IN (?, ?, ?, ?)').get(verwaist, benutzt, geloescht, neu).n, 4);
  // Zur Sicherheit auch ohne „verknüpft“-Vermerk: Medium bzw. Protokoll schützen die Datei
  c.prepare('UPDATE uploads SET created_at = ?, linked = 0 WHERE file IN (?, ?, ?)').run(new Date(Date.now() - 25 * 3600e3).toISOString(), verwaist, benutzt, geloescht);
  c.close();
  fs.writeFileSync(path.join(u.dir, 'media', 'fremd.png'), 'ohne Eintrag');
  await admin.post('/api/backups/hourly');
  await sleep(200);
  assert.deepEqual([verwaist, benutzt, geloescht, neu, 'media/fremd.png'].map(datei), [false, true, true, true, true]);
  // Rückgängig bringt das gelöschte Medium samt Datei zurück
  const ch = (await admin.get('/api/changes?limit=20')).json.find(x => x.action === 'delete' && x.entity === 'media');
  assert.equal((await admin.post(`/api/changes/${ch.batch_id}/undo`)).status, 200);
  assert.equal((await admin.get(`/${geloescht}`)).text, 'c');
  assert.equal((await admin.get(`/${m1.file}`)).status, 200);
});

test('Uploads: Beenden während eines Uploads hinterlässt keine Datei unter endgültigem Namen; Reste verschwinden', async () => {
  const media = path.join(u.dir, 'media');
  const vorher = new Set(fs.readdirSync(media));
  const { hostname, port } = new URL(u.url);
  const { request } = await import('node:http');
  const req = request({ hostname, port, method: 'POST', path: '/api/upload?name=film.mp4', headers: { 'X-FT': '1', Cookie: admin.cookie(), 'Content-Length': 50e6 } });
  req.on('error', () => {});
  req.write(Buffer.alloc(3e6, 1));
  let teil = [];
  for (let i = 0; i < 50 && !teil.length; i++) { await sleep(100); teil = fs.readdirSync(media).filter(f => !vorher.has(f)); }
  assert.equal(teil.length, 1);
  assert.ok(teil[0].startsWith('.teil-'), teil[0]);
  assert.equal((await admin.get(`/media/${teil[0]}`)).status, 404);
  await u.stopServer();
  req.destroy();
  // Alter Rest eines Absturzes wird beim Start gelöscht, ein frischer bleibt sicherheitshalber noch liegen
  const alt = path.join(media, '.teil-alt.mp4'), frisch = path.join(media, '.teil-frisch.mp4');
  for (const f of [alt, frisch]) fs.writeFileSync(f, 'x');
  fs.utimesSync(alt, new Date(Date.now() - 2 * 3600e3), new Date(Date.now() - 2 * 3600e3));
  await u.neustart();
  admin = await u.als('admin'); mit = await u.als('editor');
  assert.deepEqual([fs.existsSync(alt), fs.existsSync(frisch)], [false, true]);
  assert.deepEqual(fs.readdirSync(media).filter(f => !vorher.has(f) && !f.startsWith('.teil-')), []);
  fs.rmSync(frisch);
});

// ---------- Fehlende Fotos, wenig Platz, externe Kopie ----------

test('Fehlende Fotos: Warnung im Status, eine Mail, letzte vollständige Sicherung überlebt die Rotation', async () => {
  const v = await umgebung({ env: { FT_BACKUPS: '1', MAIL_TRANSPORT: 'file', APP_URL: 'https://example.test', FT_MIN_FREE_MB: '1' } });
  try {
    let a = await v.als('admin');
    const media = path.join(v.dir, 'media');
    // Je Lauf eine neue Sekunde – die Rotation ordnet Archive nach der Zeit im Namen
    const nacht = async (wer = a) => { await sleep(1050); return (await wer.post('/api/backups/nightly')).json; };
    const status = async () => (await a.get('/api/backups')).json.status;
    // Altbestand: Ein Foto fehlt schon beim ersten Lauf → nur Hinweis, keine Mail; Pfade fremder Programme zählen nicht
    fs.rmSync(path.join(media, 'demo-0.png'));
    await a.post('/api/media', { title: 'Import', file: 'C:\\Bilder\\alt.jpg' });
    let erste = await nacht();
    assert.equal(erste.verified, true);
    assert.equal(erste.missing_files, 1);
    let s = await status();
    assert.deepEqual([s.missing_files, s.missing_new, mails(v.dir).length], [1, 0, 0]);

    // Status ohne Vergleichswert: einmal sichern, obwohl nichts geändert ist; danach wieder überspringen
    const sf = path.join(v.dir, 'backups/.status.json');
    const { media_base, missing_files, full_name, ...frueher } = JSON.parse(fs.readFileSync(sf, 'utf8'));
    assert.deepEqual([media_base, missing_files, full_name], [1, 1, erste.name]);
    await v.stopServer();
    fs.writeFileSync(sf, JSON.stringify(frueher));
    await v.neustart();
    a = await v.als('admin');
    erste = await nacht();
    assert.equal(erste.verified, true);
    assert.equal((await nacht()).skipped, true);

    // Ein Teil des Ordners geht verloren → rot, genau eine Mail auch nach weiteren Läufen
    fs.mkdirSync(path.join(v.dir, 'weg'));
    for (let i = 1; i <= 10; i++) fs.renameSync(path.join(media, `demo-${i}.png`), path.join(v.dir, 'weg', `demo-${i}.png`));
    const zweite_ = await nacht();
    assert.equal(zweite_.verified, true, 'die Datenbank wird trotzdem gesichert');
    assert.equal(zweite_.missing_files, 11);
    s = await status();
    assert.deepEqual([s.ok, s.missing_files, s.missing_new], [true, 11, 10]);
    await a.put(`/api/persons/${v.info.me.id}`, { notes: 'geändert' });
    await nacht();
    await sleep(300);
    const m = mails(v.dir);
    assert.equal(m.length, 1);
    assert.match(m[0].betreff, /^Fotos fehlen auf dem Server/);
    assert.match(m[0].text, /sind 10 Dateien .*nicht mehr zu finden/s);
    assert.match(m[0].text, /demo-\d+\.png/);
    assert.doesNotMatch(v.log, /demo-\d+\.png/, 'keine Dateinamen im Protokoll');

    // Rotation: 20 neuere Archive an anderen Tagen – die vollständige Sicherung bleibt trotzdem
    const b = path.join(v.dir, 'backups'), alt = `${KENNUNG}-2020-01-01T02-15-00Z.tar.gz`;
    fs.renameSync(path.join(b, erste.name), path.join(b, alt));
    const st = JSON.parse(fs.readFileSync(path.join(b, '.status.json'), 'utf8'));
    assert.equal(st.full_name, erste.name);
    await v.stopServer();
    fs.writeFileSync(path.join(b, '.status.json'), JSON.stringify({ ...st, full_name: alt }));
    for (let i = 1; i <= 75; i++) fs.writeFileSync(path.join(b, `${KENNUNG}-${new Date(Date.now() - i * 864e5).toISOString().slice(0, 10)}T02-15-00Z.tar.gz`), 'x');
    await v.neustart();
    const c = await v.als('admin');
    await c.put(`/api/persons/${v.info.me.id}`, { notes: 'nochmal' });
    await nacht(c);
    assert.ok(archive(v.dir).length < 30, 'Rotation läuft weiter');
    assert.ok(archive(v.dir).includes(alt));

    // Fotos wieder da: Warnung weg, die alte Sicherung unterliegt wieder der Rotation
    for (let i = 1; i <= 10; i++) fs.renameSync(path.join(v.dir, 'weg', `demo-${i}.png`), path.join(media, `demo-${i}.png`));
    await nacht(c);
    s = (await c.get('/api/backups')).json.status;
    assert.deepEqual([s.missing_files, s.missing_new], [1, 0]);
    assert.ok(!archive(v.dir).includes(alt));
    assert.equal(mails(v.dir).length, 1);

    // Ordner ganz weg (falscher Mount) – auch dann sichern und warnen
    fs.renameSync(media, path.join(v.dir, 'media-weg'));
    const leer = await nacht(c);
    assert.deepEqual([leer.verified, leer.missing_files], [true, 25]);
    // Ordner da, aber nicht lesbar (als root nicht prüfbar): ebenso, und das Protokoll nennt den Grund
    if (process.getuid?.() !== 0) {
      fs.renameSync(path.join(v.dir, 'media-weg'), media);
      fs.chmodSync(media, 0);
      const zu = (await c.post('/api/backups')).json; // „Jetzt sichern“ – die Nacht übersprünge den gleichen Stand
      fs.chmodSync(media, 0o700);
      assert.deepEqual([zu.verified, zu.missing_files], [true, 25]);
      assert.ok(v.log.includes(lt('Medienordner nicht lesbar ({error})', { error: 'EACCES' })), v.log);
    }
  } finally { await v.ende(); }
});

test('Wenig Speicherplatz und alte externe Kopie: eigene Mails, die den Alarm „Sicherung fehlgeschlagen“ nicht verdrängen', async () => {
  const v = await umgebung({ env: { FT_BACKUPS: '1', MAIL_TRANSPORT: 'file', APP_URL: 'https://example.test', FT_MIN_FREE_MB: '999999999' } });
  try {
    const a = await v.als('admin'), b = path.join(v.dir, 'backups');
    const betreffs = () => mails(v.dir).map(m => m.betreff.replace(/ –.*/, '')).sort();
    fs.mkdirSync(b, { recursive: true });
    await a.post('/api/backups/hourly');
    await sleep(300);
    assert.deepEqual(betreffs(), ['Wenig Speicherplatz auf dem Server'], 'ohne eingerichtete externe Kopie keine Meldung dazu');
    fs.writeFileSync(path.join(b, '.offsite'), new Date(Date.now() - 5 * 864e5).toISOString());
    for (let i = 0; i < 2; i++) await a.post('/api/backups/hourly');
    await sleep(300);
    assert.deepEqual(betreffs(), ['Externe Kopie veraltet', 'Wenig Speicherplatz auf dem Server'], 'höchstens einmal am Tag');
    assert.match(mails(v.dir).find(m => /Externe/.test(m.betreff)).text, /ist 5 Tage alt/);
    // Nachtsicherung scheitert am selben Tag: Alarm kommt trotzdem
    fs.renameSync(b, path.join(v.dir, 'backups-weg'));
    fs.writeFileSync(b, 'kein Ordner');
    assert.ok((await a.post('/api/backups/nightly')).status >= 500);
    await sleep(300);
    assert.ok(betreffs().includes('Sicherung fehlgeschlagen'), betreffs().join());
    fs.rmSync(b);
  } finally { await v.ende(); }
});

// ---------- Familienbrief ----------

test('Familienbrief und Zusammenfassung: nie mehrfach, wenn die Datenbank nicht beschreibbar ist; Mailfehler wird nachgeholt', async () => {
  const d = ordner();
  const quelle = zweite(u.dir);
  quelle.prepare('VACUUM INTO ?').run(path.join(d, 'familytree.db'));
  quelle.close();
  const db = new TreeDB(path.join(d, 'familytree.db'));
  try {
    digest.initDigest(db);
    digest.setConfig(db, { digest_enabled: true });
    const users = db.users();
    for (const x of users) { digest.unsubscribeToken(db, x.id); digest.setPrefs(db, x.id, { last_digest_at: '2026-12-01T08:00:00.000Z', digest_month: '2026-12' }); }
    const chef = users.find(x => x.role === 'admin'), andere = users.find(x => x.role !== 'admin');
    digest.setPrefs(db, chef.id, { admin_daily: 1, last_admin_at: '2026-12-31T20:00:00.000Z' });
    let post = [], kaputt = false;
    const versatz = digest.zeitTeile(new Date(Date.UTC(2027, 0, 1, 12))).h - 12; // eingestellte Zeitzone
    const tick = (tag, h) => digest.digestTick({ db, allData: () => db.all(), filtered: () => db.all(), appUrl: 'https://example.test', treeName: 'T', now: new Date(Date.UTC(2027, 0, tag, h - versatz, 5)), send: async m => { if (kaputt) throw new Error('Postfach weg'); post.push(m.subject); } });
    const p = db.tx(() => db.create('persons', { first_name: 'Neu' }), { userId: andere.id });
    db.db.prepare('UPDATE changes SET ts = ? WHERE id = (SELECT max(id) FROM changes)').run('2026-12-31T21:00:00.000Z');
    assert.ok(p.id);

    db.db.exec('PRAGMA query_only = ON'); // Schreiben scheitert wie bei voller Platte
    for (const h of [9, 10, 19]) { const r = await tick(1, h); assert.equal(r.letters + r.summaries, 0); assert.ok(r.errors > 0); }
    assert.deepEqual(post, [], 'ohne Vermerk geht nichts hinaus');
    db.db.exec('PRAGMA query_only = OFF');

    kaputt = true; // nur der Mailserver streikt: Vermerk zurücknehmen, „Neu seit“ unverändert
    assert.ok((await tick(1, 19)).errors > 0);
    assert.deepEqual((({ digest_month, last_digest_at, admin_day }) => [digest_month, last_digest_at, admin_day])(digest.prefsOf(db, chef.id)), ['2026-12', '2026-12-01T08:00:00.000Z', null]);
    kaputt = false;
    const r = await tick(1, 20);
    assert.equal(r.letters, users.length);
    assert.equal(r.summaries, 1);
    assert.equal(post.length, users.length + 1);
    assert.equal(digest.prefsOf(db, chef.id).last_digest_at, new Date(Date.UTC(2027, 0, 1, 20 - versatz, 5)).toISOString());
    post = [];
    await tick(1, 21); await tick(2, 9);
    assert.deepEqual(post, []);
  } finally { db.close(); }
});

// ---------- GEDCOM-Rundlauf ----------

test('GEDCOM: Unicode-Zeilentrenner bleiben erhalten; Profilbild nur ausdrücklich markiert oder (fremde Dateien) ein Bild', () => {
  const neu = () => new TreeDB(path.join(ordner(), 'familytree.db'));
  const a = neu(), b = neu(), c = neu();
  try {
    const notiz = 'erste\u2028zweite\u2029dritte\nvierte';
    const p = a.create('persons', { first_name: 'Ali\u2028', last_name: 'Beispiel', name_suffix: 'der\u2028Ältere', notes: notiz });
    const pdf = a.create('media', { title: 'Urkunde', file: 'media/urkunde.pdf', mime: 'application/pdf' });
    const bild = a.create('media', { title: 'Gruppenbild', file: 'media/gruppe.jpg', mime: 'image/jpeg' });
    const q = a.create('persons', { first_name: 'Mit Bild', photo_id: bild.id });
    for (const [person_id, media_id, sort] of [[p.id, pdf.id, 0], [p.id, bild.id, 1], [q.id, pdf.id, 0], [q.id, bild.id, 1]]) a.create('media_links', { person_id, media_id, sort });
    gedcom.importGedcom(b, gedcom.exportGedcom(a.all()));
    const [p2, q2] = b.all().persons;
    assert.equal(p2.notes, notiz);
    assert.equal(p2.name_suffix, 'der\u2028Ältere');
    assert.equal(p2.photo_id, null, 'ohne Profilbild exportiert → ohne Profilbild');
    assert.equal(b.get('media', q2.photo_id)?.title, 'Gruppenbild');

    // Fremde Datei ohne _PRIM: erstes Bild, nicht das PDF davor; nur PDF → kein Profilbild
    const fremd = '0 HEAD\n1 SOUR ANDERES\n1 CHAR UTF-8\n0 @M1@ OBJE\n1 FILE x.pdf\n0 @M2@ OBJE\n1 FILE C:\\Fotos\\x.JPG\n0 @I1@ INDI\n1 NAME A /B/\n1 OBJE @M1@\n1 OBJE @M2@\n0 @I2@ INDI\n1 NAME C /D/\n1 OBJE @M1@\n0 @I3@ INDI\n1 NAME E /F/\n1 OBJE\n2 FILE ohne-endung\n2 FORM jpg\n0 TRLR\n';
    gedcom.importGedcom(c, fremd);
    const bilder = c.all().persons.map(x => c.get('media', x.photo_id || '')?.file ?? null);
    assert.deepEqual(bilder, ['C:\\Fotos\\x.JPG', null, 'ohne-endung']);
  } finally { for (const x of [a, b, c]) x.close(); }
});

// ---------- Wiederherstellen bei laufendem Server ----------

test('Wiederherstellen: bricht bei laufendem Server ab, ohne etwas zu ändern; danach und mit --force geht es', async () => {
  const wieder = (d, ...mehr) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'lib/backup.mjs', 'restore', archiv, d, ...mehr], { cwd: ROOT, encoding: 'utf8' });
  const id = u.info.me.id;
  await admin.put(`/api/persons/${id}`, { nickname: 'vor der Sicherung' });
  const archiv = path.join(u.dir, 'backups', (await admin.post('/api/backups')).json.name);
  await admin.put(`/api/persons/${id}`, { nickname: 'nach der Sicherung' });
  const vorher = fs.readdirSync(u.dir).sort();
  const r = wieder(u.dir);
  assert.equal(r.status, 1, r.stdout);
  assert.ok(r.stderr.includes(lt('Der Server läuft offenbar noch (Datenbank in Benutzung) – es wurde nichts geändert. Erst beenden (docker stop {dienst}), dann erneut wiederherstellen.', { dienst: KENNUNG })), r.stderr);
  assert.deepEqual(fs.readdirSync(u.dir).sort(), vorher, 'nichts verschoben, keine Reste');
  // Der Server arbeitet ungestört weiter und behält die Änderungen auch nach einem Neustart
  assert.equal((await admin.put(`/api/persons/${id}`, { notes: 'weiter' })).status, 200);
  await u.neustart();
  admin = await u.als('admin'); mit = await u.als('editor');
  assert.deepEqual((({ nickname, notes }) => [nickname, notes])((await admin.get(`/api/persons/${id}`)).json), ['nach der Sicherung', 'weiter']);

  await u.stopServer();
  const ok = wieder(u.dir);
  assert.equal(ok.status, 0, ok.stderr);
  await u.neustart();
  admin = await u.als('admin'); mit = await u.als('editor');
  assert.equal((await admin.get(`/api/persons/${id}`)).json.nickname, 'vor der Sicherung');

  // Beschädigte alte Datenbank: Hinweis auf --force, damit gelingt es
  const d = ordner();
  fs.writeFileSync(path.join(d, 'familytree.db'), 'kaputt '.repeat(2000));
  const kaputt = wieder(d);
  assert.equal(kaputt.status, 1);
  assert.match(kaputt.stderr, /--force/);
  assert.equal(wieder(d, '--force').status, 0);
  const c = new DatabaseSync(path.join(d, 'familytree.db'), { readOnly: true });
  assert.ok(c.prepare('SELECT count(*) n FROM persons').get().n > 800);
  c.close();
});
