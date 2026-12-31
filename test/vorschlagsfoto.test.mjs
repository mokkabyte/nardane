// Fotos an Vorschlägen: Hochladen ohne allgemeines Hochladen-Recht, Sichtbarkeit, Übernehmen, Aufräumen, Sicherung, Mail, Bedienung.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { umgebung, DEMO } from './helfer/umgebung.mjs';
import { launch, openPage, KEIN_BROWSER } from './helfer/browser.mjs';
import * as backup from '../lib/backup.mjs';

const browser = await launch();
const skip = !browser && KEIN_BROWSER;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const wege = [];
let u, admin, sicht, mit, ich, tree, png;
before(async () => {
  u = await umgebung({ env: { MAIL_TRANSPORT: 'file', APP_URL: 'https://example.test' } });
  admin = await u.als('admin'); sicht = await u.als('viewer'); mit = await u.als('contributor');
  ich = u.info.me.id;
  tree = (await sicht.get('/api/tree')).json;
  png = fs.readFileSync(path.join(u.dir, 'media/demo-1.png'));
});
after(async () => { await browser?.close(); await u?.ende(); for (const d of wege) fs.rmSync(d, { recursive: true, force: true }); });

const liegt = f => fs.existsSync(path.join(u.dir, f));
const medien = () => new Set(fs.readdirSync(path.join(u.dir, 'media')));
const lade = (wer = sicht, inhalt = png) => wer.call('POST', '/api/suggestions/photos', inhalt);
const foto = async wer => { const r = await lade(wer); assert.equal(r.status, 200, r.text); return r.json; };
/** Vorschlag mit n Fotos → Antwort des Servers */
async function vorschlag(n = 1, rest = {}, wer = sicht) {
  const photos = [];
  for (let i = 0; i < n; i++) photos.push((await foto(wer)).id);
  const r = await wer.post('/api/suggestions', { personId: ich, photos, ...rest });
  assert.equal(r.status, 200, r.text);
  return r.json;
}
const holen = async (id, wer = admin) => (await wer.get(`/api/suggestions/${id}`)).json;
const status = (id, s) => admin.put(`/api/suggestions/${id}`, { status: s });
/** Wie der Browser des Administrators: Medium mit derselben Datei anlegen und verknüpfen */
const uebernimm = x => admin.post('/api/batch', { ops: [{ op: 'create', entity: 'media', data: { title: 'Übernommen', file: x.file, thumb: x.file, mime: x.mime } }, { op: 'create', entity: 'media_links', data: { media_id: '$0', person_id: ich } }] });
/** Zweite Verbindung auf die Datenbank des laufenden Servers, um Zeiten zurückzudrehen */
function sql(text, ...args) {
  const c = new DatabaseSync(path.join(u.dir, 'familytree.db'));
  try { c.exec('PRAGMA busy_timeout = 3000'); const s = c.prepare(text); return /^select/i.test(text) ? s.all(...args) : s.run(...args); } finally { c.close(); }
}
const vor = tage => new Date(Date.now() - tage * 864e5).toISOString();
const stuendlich = async () => { await admin.post('/api/backups/hourly'); await sleep(200); };

// ---------- Server: hochladen und senden ----------

test('Betrachter: kein allgemeines Hochladen, aber Fotos für Vorschläge – nur echte Bilder, die Endung zählt nicht', async () => {
  assert.equal((await sicht.call('POST', '/api/upload?name=a.png', png)).status, 403);
  assert.equal((await u.gast().call('POST', '/api/suggestions/photos', png)).status, 401);
  const vorher = medien();
  const kopf = (...x) => Buffer.concat([...x.map(y => (typeof y === 'string' ? Buffer.from(y, 'latin1') : y)), Buffer.alloc(40)]);
  for (const [inhalt, ext, mime] of [[png, 'png', 'image/png'], [kopf('\xff\xd8\xff\xe0'), 'jpg', 'image/jpeg'], [kopf('GIF89a'), 'gif', 'image/gif'], [kopf('RIFF', Buffer.alloc(4), 'WEBP'), 'webp', 'image/webp']]) {
    const r = await sicht.call('POST', '/api/suggestions/photos?name=x.html', inhalt);
    assert.equal(r.status, 200, ext);
    assert.match(r.json.file, new RegExp(`^media/[\\w-]+\\.${ext}$`));
    const bild = await sicht.get(`/${r.json.file}`);
    assert.deepEqual([bild.status, bild.headers.get('content-type')], [200, mime]);
    fs.rmSync(path.join(u.dir, r.json.file));
  }
  const falsch = ['<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>', '<!doctype html><script>1</script>', '%PDF-1.7 ...', 'RIFF1234WAVEfmt ', 'GIF', ' \xff\xd8\xff', ''];
  for (const s of falsch) {
    const r = await sicht.call('POST', '/api/suggestions/photos?name=foto.jpg', Buffer.from(s, 'latin1'));
    assert.equal(r.status, 400, JSON.stringify(s));
  }
  assert.match((await sicht.call('POST', '/api/suggestions/photos', Buffer.from('<svg/>'), { 'X-FT-Lang': 'tr' })).json.error, /fotoğraf değil/);
  assert.deepEqual(medien(), vorher, 'Abgelehntes hinterlässt keine Datei');
});

test('Größe und Kontingent gelten wie bei Mitgliedern', async () => {
  const v = await umgebung({ env: { FT_MEMBER_UPLOAD_MB: '0.01', FT_MEMBER_QUOTA_MB: '0.012' } });
  try {
    const c = await v.als('viewer');
    const bild = kb => Buffer.concat([png.subarray(0, 8), Buffer.alloc(kb * 1024)]);
    const schicke = kb => c.call('POST', '/api/suggestions/photos', bild(kb));
    assert.equal((await schicke(11)).status, 413, 'zu groß');
    assert.equal((await schicke(8)).status, 200);
    // Nicht die Datei ist zu groß, sondern der Rest zu klein – außer sie wäre auch sonst zu groß
    const rest = await schicke(8), beides = await schicke(11);
    assert.deepEqual([rest.status, beides.status, beides.json.error], [413, 413, 'Datei zu groß']);
    assert.match(rest.json.error, /Speicherplatz für deine Uploads ist aufgebraucht/);
    assert.equal((await schicke(4)).status, 200);
    assert.equal((await schicke(1)).json.error, rest.json.error, 'aufgebraucht');
  } finally { await v.ende(); }
});

test('Vorschlag nur aus Fotos geht, ganz leer nicht; höchstens 5, nur eigene, nur zu sichtbaren Personen', async () => {
  const s = await vorschlag(2);
  assert.deepEqual([s.field, s.message, s.status, s.photos.map(x => x.state)], ['other', '', 'open', ['open', 'open']]);
  assert.equal((await sicht.post('/api/suggestions', { personId: ich })).status, 400);
  const sechs = [];
  for (let i = 0; i < 6; i++) sechs.push((await foto()).id);
  assert.equal((await sicht.post('/api/suggestions', { personId: ich, photos: sechs })).status, 400);
  // Fremde, schon vergebene und unbekannte Fotos: dieselbe Antwort, und der Vorschlag entsteht nicht
  const vorher = (await sicht.get('/api/suggestions')).json.length;
  for (const id of [(await foto(mit)).id, s.photos[0].id, 'gibt-es-nicht']) assert.equal((await sicht.post('/api/suggestions', { personId: ich, message: 'x', photos: [id] })).status, 410, id);
  const sichtbar = new Set(tree.persons.map(p => p.id));
  const fremd = (await admin.get('/api/tree')).json.persons.find(p => !sichtbar.has(p.id)).id;
  assert.equal((await sicht.post('/api/suggestions', { personId: fremd, photos: [sechs[0]] })).status, 404);
  assert.equal((await sicht.get('/api/suggestions')).json.length, vorher);
});

/** Immer dasselbe Bild je Nummer, jedes Mal neu hochgeladen */
const bildNr = async (n, wer = sicht) => { const r = await wer.call('POST', '/api/suggestions/photos', fs.readFileSync(path.join(u.dir, `media/demo-${n}.png`)), { 'Content-Type': 'application/octet-stream' }); assert.equal(r.status, 200, r.text); return r.json; };

test('Doppelt gesendet (auch gleichzeitig): ein Vorschlag, eine Zeile je Foto – auch wenn dieselben Fotos neu hochgeladen wurden', async () => {
  const vorher = (await sicht.get('/api/suggestions')).json.length;
  const [a, b] = [await bildNr(1), await bildNr(2)];
  const sende = (message, photos) => sicht.post('/api/suggestions', { personId: ich, message, photos, key: 'abc' });
  const zwei = await Promise.all([sende('eins', [a.id, b.id]), sende('eins', [a.id, b.id])]);
  const id = zwei[0].json.id;
  assert.equal(zwei[1].json.id, id);
  // Nach einem Neuladen: dieselben Bilder noch einmal hochgeladen bzw. gar nicht mehr erwähnt
  assert.equal((await sende('eins', [(await bildNr(2)).id, (await bildNr(1)).id])).json.id, id, 'erkannt am Inhalt der Dateien');
  assert.equal((await sende('eins')).json.id, id);
  await status(id, 'accepted');
  assert.equal((await sende('eins', [a.id, b.id])).json.id, id, 'auch wenn er inzwischen erledigt ist');
  assert.equal((await sicht.get('/api/suggestions')).json.length, vorher + 1);
  // Dieselbe Kennung eines anderen Benutzers hat damit nichts zu tun
  assert.notEqual((await mit.post('/api/suggestions', { personId: ich, message: 'eins', key: 'abc' })).json.id, id);
});

test('Ein angekommener Vorschlag wird nie verändert: Jede andere Sendung mit derselben Kennung ist ein neuer', async () => {
  const redaktion = await u.als('editor');
  const [a, b] = [await bildNr(1, redaktion), await bildNr(2, redaktion)];
  const sende = (message, photos, mehr = {}) => redaktion.post('/api/suggestions', { personId: ich, message, photos, key: 'unveraendert', ...mehr });
  const erster = (await sende('Oma', [a.id, b.id])).json;
  const bild = async x => (await holen(x.id)).photos.map(f => f.id);
  assert.equal((await sende('Oma, ergänzt', [a.id])).status, 410, 'ein vergebenes Foto schickt der Browser noch einmal');
  const andere = [await sende('Oma, ergänzt'), await sende('Oma', []), await sende('Oma', [(await bildNr(3, redaktion)).id]), await sende('Oma', undefined, { field: 'BIRT.place', proposed: 'Örnekköy' })].map(x => x.json);
  assert.equal(new Set([erster, ...andere].map(x => x.id)).size, 5);
  // Eine verspätete frühere Sendung (steckte im Netz fest) ändert die späteren auch nicht
  assert.equal((await sende('Oma', [a.id, b.id])).json.id, erster.id);
  assert.deepEqual([(await holen(erster.id)).message, await bild(erster)], ['Oma', [a.id, b.id]]);
  assert.deepEqual(await Promise.all(andere.map(async x => (await holen(x.id)).message)), ['Oma, ergänzt', 'Oma', 'Oma', 'Oma']);
  assert.equal(sql('SELECT count(*) n FROM uploads WHERE linked = 0 AND file IN (?, ?)', a.file, b.file)[0].n, 0, 'nach 24 Stunden nicht gelöscht');
});

test('Zufällige Folge aus Senden, Wiederholen und Ändern: Nichts Bestätigtes verschwindet, nichts Gleiches entsteht zweimal', async () => {
  const redaktion = await u.als('editor');
  let z = 7;
  const wuerfel = n => (z = (z * 16807) % 2147483647) % n;
  const da = new Map(); // Inhalt → { id, stand }
  const bilder = [1, 2, 3], stand = async id => { const x = await holen(id); return JSON.stringify([x.message, x.status, x.photos.map(f => f.id)]); };
  for (let i = 0; i < 40; i++) {
    const text = ['Rose', 'Rose und Nelke'][wuerfel(2)], wahl = bilder.filter(() => wuerfel(2)).slice(0, 2), inhalt = JSON.stringify([text, wahl]);
    const photos = [];
    for (const n of wahl) photos.push((await bildNr(n, redaktion)).id); // jedes Mal neu hochgeladen, wie nach einem Neuladen
    const r = await redaktion.post('/api/suggestions', { personId: ich, message: text, photos, key: 'zufall' });
    assert.equal(r.status, 200, r.text);
    if (da.has(inhalt)) assert.equal(r.json.id, da.get(inhalt).id, `${inhalt} doppelt`);
    else da.set(inhalt, { id: r.json.id, stand: await stand(r.json.id) });
    for (const [k, x] of da) assert.equal(await stand(x.id), x.stand, `${k} verändert durch ${inhalt}`);
  }
  assert.ok(da.size > 8);
  assert.equal(new Set([...da.values()].map(x => x.id)).size, da.size);
});

// ---------- Sichtbarkeit ----------

test('Vor dem Übernehmen sehen das Foto nur Absender und Administratoren, für andere gibt es die Datei nicht', async () => {
  const s = await vorschlag(1, { message: 'Geheimnis' });
  const file = s.photos[0].file;
  const editor = await u.als('editor');
  assert.equal((await sicht.get(`/${file}`)).status, 200);
  assert.equal((await admin.get(`/${file}`)).status, 200);
  assert.equal((await u.gast().get(`/${file}`)).status, 401);
  for (const c of [mit, editor]) {
    const [da, weg] = [await c.get(`/${file}`), await c.get('/media/gibt-es-nicht.png')];
    assert.deepEqual([da.status, da.text, da.headers.get('content-type')], [weg.status, weg.text, weg.headers.get('content-type')]);
    assert.equal(da.status, 404);
    assert.equal((await c.get(`/api/suggestions/${s.id}`)).status, 404);
    assert.equal((await c.put(`/api/suggestions/${s.id}/photos/${s.photos[0].id}`, { skipped: true })).status, 404);
  }
  assert.equal((await sicht.put(`/api/suggestions/${s.id}/photos/${s.photos[0].id}`, { skipped: true })).status, 403);
  const name = path.basename(file);
  for (const p of ['/api/tree', '/api/export/json', '/api/export/gedcom']) assert.ok(!(await admin.get(p)).text.includes(name), p);
  // Betrachter können die eigene Datei auch nicht selbst zum Medium machen
  assert.equal((await sicht.post('/api/media', { file, mime: 'image/png' })).status, 403);
});

// ---------- Übernehmen ----------

test('Übernommen heißt: ein Medium verwendet die Datei – Rückgängig öffnet das Foto wieder, andere sehen es nur dazwischen', async () => {
  const s = await vorschlag(2);
  const [x, y] = s.photos;
  const stand = async () => (await holen(s.id)).photos.map(p => p.state);
  assert.equal((await admin.put(`/api/suggestions/${s.id}/photos/${y.id}`, { skipped: true })).status, 200);
  assert.equal((await admin.put(`/api/suggestions/${s.id}/photos/gibt-es-nicht`, { skipped: true })).status, 404);
  assert.deepEqual(await stand(), ['open', 'skipped']);
  assert.equal((await uebernimm(x)).status, 200);
  assert.deepEqual(await stand(), ['taken', 'skipped']);
  assert.equal((await mit.get(`/${x.file}`)).status, 200);
  assert.equal((await mit.get(`/${y.file}`)).status, 404);
  const c = (await admin.get('/api/changes?limit=5')).json[0];
  assert.equal(c.can_undo, true);
  assert.equal((await admin.post(`/api/changes/${c.batch_id}/undo`)).status, 200);
  assert.deepEqual(await stand(), ['open', 'skipped']);
  assert.equal((await mit.get(`/${x.file}`)).status, 404);
  // Nur der Administrator erfährt, welches Medium daraus wurde
  await uebernimm(x);
  assert.ok((await holen(s.id)).photos[0].media_id);
  assert.ok(!('media_id' in (await holen(s.id, sicht)).photos[0]));
});

test('„Datei endgültig löschen“: nicht, solange der Vorschlag offen ist; danach gilt das Foto als gelöscht', async () => {
  const s = await vorschlag(1);
  const x = s.photos[0];
  const m = (await uebernimm(x)).json[0];
  await admin.del(`/api/media/${m.id}`);
  const zeile = (await admin.get('/api/changes?limit=10')).json.find(c => c.entity === 'media' && c.action === 'delete');
  const loesche = () => admin.post(`/api/changes/${zeile.id}/purge-file`);
  const r = await loesche();
  assert.equal(r.status, 409);
  assert.match(r.json.error, /offenen Vorschlag/);
  assert.ok(liegt(x.file));
  await status(s.id, 'rejected');
  assert.equal((await loesche()).status, 200);
  assert.ok(!liegt(x.file));
  assert.equal((await holen(s.id)).photos[0].state, 'gone');
  assert.equal((await sicht.get(`/${x.file}`)).status, 404);
});

// ---------- Aufräumen, Sicherung ----------

test('Aufräumen: Offenes nie, Erledigtes nach 30 Tagen – außer Medium oder Protokoll brauchen die Datei; Ungesendetes nach einem Tag', async () => {
  const f = {};
  for (const k of ['offen', 'neu', 'abgelehnt', 'zurueck', 'medium', 'protokoll']) f[k] = await vorschlag(1);
  const datei = k => f[k].photos[0].file;
  await uebernimm(f.medium.photos[0]);
  await uebernimm(f.protokoll.photos[0]);
  await admin.post(`/api/changes/${(await admin.get('/api/changes?limit=1')).json[0].batch_id}/undo`);
  for (const k of ['neu', 'abgelehnt', 'medium', 'protokoll']) await status(f[k].id, 'rejected');
  assert.equal((await sicht.put(`/api/suggestions/${f.zurueck.id}`, { status: 'withdrawn' })).status, 200);
  const [liegen, frisch] = [await foto(), await foto()];
  // Alles 31 Tage alt, nur „neu“ ist seit 29 Tagen entschieden
  sql('UPDATE suggestions SET created_at = ?, updated_at = ?, decided_at = CASE WHEN decided_at IS NULL THEN NULL ELSE ? END', vor(31), vor(31), vor(31));
  sql('UPDATE suggestions SET decided_at = ? WHERE id = ?', vor(29), f.neu.id);
  sql('UPDATE uploads SET created_at = ? WHERE file <> ?', vor(31), frisch.file);
  await stuendlich();
  assert.deepEqual(Object.keys(f).filter(k => liegt(datei(k))), ['offen', 'neu', 'medium', 'protokoll']);
  assert.deepEqual([liegt(liegen.file), liegt(frisch.file)], [false, true]);
  assert.deepEqual(sql('SELECT id FROM suggestion_files WHERE suggestion_id IS NULL AND id IN (?, ?)', liegen.id, frisch.id).map(r => r.id), [frisch.id]);
  assert.equal((await holen(f.abgelehnt.id)).photos[0].state, 'gone');
  assert.equal((await holen(f.offen.id)).photos[0].state, 'open');
  // Zu lange liegen gebliebenes Foto: 410, damit der Browser es noch einmal hochlädt
  assert.equal((await sicht.post('/api/suggestions', { personId: ich, photos: [liegen.id] })).status, 410);
  // „Rückgängig“ holt das übernommene Medium samt Datei zurück
  const z = (await admin.get('/api/changes?limit=30')).json.find(c => c.entity === 'media' && c.action === 'delete' && c.can_undo && c.before.file === datei('protokoll'));
  assert.equal((await admin.post(`/api/changes/${z.batch_id}/undo`)).status, 200);
  assert.equal((await mit.get(`/${datei('protokoll')}`)).status, 200);
});

test('Sicherung: Fotos an Vorschlägen sind dabei und kommen zurück; vermisst werden nur Dateien offener Vorschläge', async () => {
  const [offen, zu] = [await vorschlag(1), await vorschlag(1)];
  await status(zu.id, 'rejected');
  const nieGesendet = await foto();
  const info = await backup.createBackup({ dataDir: u.dir });
  assert.equal(info.missing_files, 0);
  const ziel = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-foto-'));
  wege.push(ziel);
  await backup.restoreBackup(path.join(backup.backupDir(u.dir), info.name), ziel);
  const da = f => fs.existsSync(path.join(ziel, f));
  assert.deepEqual([da(offen.photos[0].file), da(zu.photos[0].file), da(nieGesendet.file)], [true, true, false]);
  const c = new DatabaseSync(path.join(ziel, 'familytree.db'), { readOnly: true });
  assert.equal(c.prepare('SELECT file FROM suggestion_files WHERE suggestion_id = ?').get(offen.id).file, offen.photos[0].file);
  c.close();
  // Fehlt die Datei eines erledigten Vorschlags, ist das kein Alarm wert; bei einem offenen schon
  fs.rmSync(path.join(u.dir, zu.photos[0].file));
  assert.equal((await backup.createBackup({ dataDir: u.dir })).missing_files, 0);
  fs.renameSync(path.join(u.dir, offen.photos[0].file), path.join(ziel, 'beiseite.png'));
  const fehlt = await backup.createBackup({ dataDir: u.dir });
  assert.deepEqual([fehlt.missing_files, fehlt.missing], [1, [offen.photos[0].file]]);
  fs.renameSync(path.join(ziel, 'beiseite.png'), path.join(u.dir, offen.photos[0].file));
});

// ---------- E-Mail ----------

test('Die Mail an Administratoren nennt die Zahl der Fotos und hat keinen Anhang', async () => {
  const outbox = path.join(u.dir, 'outbox');
  sql('DELETE FROM suggestion_notify');
  sql("UPDATE suggestions SET status = 'withdrawn' WHERE status = 'open'");
  const vorher = new Set(fs.existsSync(outbox) ? fs.readdirSync(outbox) : []);
  await vorschlag(2);
  let neu = [];
  for (let i = 0; i < 50 && !neu.length; i++) { await sleep(100); neu = fs.readdirSync(outbox).filter(f => f.endsWith('.eml') && !vorher.has(f)); }
  assert.equal(neu.length, 1);
  const roh = fs.readFileSync(path.join(outbox, neu[0]), 'utf8');
  const text = Buffer.from(roh.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');
  assert.match(text, /• Demo Betrachter zu .+ – mit 2 Fotos/);
  assert.doesNotMatch(roh, /image\/|Content-Disposition: attachment|media\//);
  const { suggestionMail } = await import('../lib/suggestions.mjs');
  const mail = await import('../lib/mail.mjs');
  const zeile = (lang, r) => suggestionMail({ admin: { name: 'A', email: 'a@example.test', lang }, rows: [{ user_id: 1, target_name: 'P', message: '', ...r }], users: new Map([[1, { name: 'B' }]]), mail }).text.split('\n').find(l => l.startsWith('•'));
  assert.equal(zeile('de', { field: 'BIRT.date', proposed_value: '1950', photos: 1 }), '• B zu P – Geburtsdatum: 1950, mit 1 Foto');
  assert.equal(zeile('tr', { field: 'other', proposed_value: '', photos: 2 }), '• B, P hakkında – 2 fotoğrafla');
  assert.equal(zeile('de', { field: 'other', proposed_value: '', photos: 0 }), '• B zu P – Sonstiges');
});

// ---------- Bedienung ----------

async function seite(rolle, hash, opts = {}) {
  const page = await openPage(browser, u.url, { email: DEMO[rolle], password: DEMO.password, ...opts });
  await page.goto(`${u.url}/#/${hash}`);
  await page.waitForSelector('#view > *', { timeout: 15000 });
  return page;
}
const waehle = async (page, dateien, knopf = 'files') => {
  const [ch] = await Promise.all([page.waitForEvent('filechooser'), page.click(`.modal [data-pick=${knopf}]`)]);
  await ch.setFiles(dateien);
};
const bilder = (page, n) => page.waitForFunction(k => document.querySelectorAll('.sg-pic img').length === k, n);
const demo = i => path.join(u.dir, `media/demo-${i}.png`);
/** Großes JPEG mit Zusatzdaten im Kopf (wie Aufnahmeort und Kamera) */
async function kamerabild(page) {
  const b64 = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 3000; c.height = 1500; const g = c.getContext('2d'); g.fillStyle = '#467'; g.fillRect(0, 0, 3000, 1500); return c.toDataURL('image/jpeg', 0.8).split(',')[1]; });
  const j = Buffer.from(b64, 'base64'), exif = Buffer.from('Exif\0\0AUFNAHMEORT 37.87 N 32.48 O', 'latin1'), len = Buffer.alloc(2);
  len.writeUInt16BE(exif.length + 2);
  return { name: 'IMG_0001.jpg', mimeType: 'image/jpeg', buffer: Buffer.concat([j.subarray(0, 2), Buffer.from([0xff, 0xe1]), len, exif, j.subarray(2)]) };
}
/** Breite und Höhe aus dem JPEG-Kopf */
function masse(b) {
  for (let i = 2; i < b.length;) { const m = b[i + 1]; if (m >= 0xc0 && m <= 0xc2) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)]; i += 2 + b.readUInt16BE(i + 2); }
  return null;
}

test('Handy: „Foto schicken“ von der Startseite – verkleinert, ohne Aufnahmeort; Funkloch und Zurück behalten alles', { skip }, async () => {
  const page = await seite('viewer', 'home', { device: 'handy' });
  const knopf = page.locator('#home-help [data-act=photo]').first();
  assert.equal((await knopf.textContent()).trim(), 'Foto schicken');
  await knopf.click();
  await page.waitForSelector('.modal [data-pick]');
  // Kamera und Fotomediathek getrennt, große Tippflächen, keine Tastatur davor
  assert.equal(await page.locator('.modal [data-pick]').count(), 2);
  assert.ok(await page.locator('.modal [data-pick]').first().evaluate(b => b.offsetHeight) >= 44);
  assert.equal(await page.evaluate(() => /TEXTAREA|INPUT/.test(document.activeElement.tagName)), false);
  await page.click('.modal-foot .primary');
  await page.locator('.toast.error', { hasText: 'zuerst ein Foto' }).waitFor();
  await waehle(page, [await kamerabild(page)], 'camera');
  await bilder(page, 1);
  await waehle(page, [demo(1), demo(2)]);
  await bilder(page, 3);
  await page.click('.modal [data-unpick="1"]');
  await bilder(page, 2);
  await page.fill('.modal [data-msg]', 'Oma im Garten');

  const eigene = async () => (await sicht.get('/api/suggestions')).json;
  const vorher = (await eigene()).length;
  await page.context().setOffline(true);
  await page.click('.modal-foot .primary');
  await page.waitForSelector('.modal [data-fail]:not([hidden])');
  assert.match(await page.textContent('.modal [data-fail]'), /Keine Verbindung.*deine Fotos bleiben hier/);
  await page.goBack();
  await page.waitForSelector('.modal', { state: 'detached' });
  await page.context().setOffline(false);
  await knopf.click();
  await bilder(page, 2);
  assert.equal(await page.inputValue('.modal [data-msg]'), 'Oma im Garten');

  // Der Vorschlag kommt an, nur die Antwort geht verloren: erneutes Senden legt nichts doppelt an
  let verloren = 0;
  await page.route('**/api/suggestions', async r => { if (r.request().method() === 'POST' && !verloren++) { await r.fetch(); await r.abort(); } else await r.continue(); });
  await page.click('.modal-foot .primary');
  await page.waitForSelector('.modal [data-fail]:not([hidden])');
  assert.equal((await eigene()).length, vorher + 1);
  await page.click('.modal-foot .primary');
  await page.locator('.toast.ok', { hasText: 'Danke! Deine 2 Fotos wurden gesendet.' }).waitFor();
  const alle = await eigene();
  assert.equal(alle.length, vorher + 1);
  const s = alle.find(x => x.message === 'Oma im Garten');
  assert.equal(s.photos.length, 2);
  const datei = fs.readFileSync(path.join(u.dir, s.photos[0].file));
  assert.ok(!datei.includes('AUFNAHMEORT'));
  assert.deepEqual(masse(datei), [2000, 1000]);
  assert.equal(await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('ft.draft.')).length), 0);
  // Danach beginnt ein neuer Vorschlag leer
  await knopf.click();
  await page.waitForSelector('.modal [data-pick]');
  assert.equal(await page.locator('.sg-pic').count(), 0);
  await page.context().close();
});

// ---------- Langsames Netz: nichts Gesendetes verlieren, nichts Abgebrochenes senden ----------

/** Handy mit offenem Dialog „Foto schicken“, n Fotos und Text. page.auf() öffnet ihn wieder, page.funk steuert das Netz. */
async function fotodialog(text, n = 2) {
  sql("UPDATE suggestions SET created_at = replace(created_at, substr(created_at, 1, 4), '2020') WHERE user_id = (SELECT id FROM users WHERE email = ?)", DEMO.viewer); // Tageslimit zählt nur den laufenden Test
  const page = await seite('viewer', 'home', { device: 'handy' });
  // foto/ende: Wartezeit vor dem Hochladen eines Fotos bzw. nach dem Speichern des Vorschlags; verloren: so viele Antworten gehen
  // verloren; weg: so viele Vorschläge kommen gar nicht erst an
  page.funk = { foto: 0, ende: 0, verloren: 0, weg: 0 };
  await page.route('**/api/suggestions/photos', async r => { await sleep(page.funk.foto); await r.continue().catch(() => {}); });
  await page.route('**/api/suggestions', async r => {
    if (r.request().method() !== 'POST') return r.continue();
    if (page.funk.weg-- > 0) return r.abort();
    const antwort = await r.fetch();
    await sleep(page.funk.ende);
    return (page.funk.verloren-- > 0 ? r.abort() : r.fulfill({ response: antwort })).catch(() => {});
  });
  page.auf = async () => { await page.click('#home-help [data-act=photo]'); await page.waitForSelector('.modal [data-pick], .modal .sg-pics'); };
  page.zu = async () => { await page.goBack(); await page.waitForSelector('.modal', { state: 'detached' }); };
  page.senden = () => page.click('.modal-foot .primary');
  page.meldungen = [];
  await page.exposeFunction('merkeMeldung', x => page.meldungen.push(x));
  const mithoeren = () => new MutationObserver(l => l.forEach(m => m.addedNodes.forEach(x => { if (x.classList?.contains('toast')) window.merkeMeldung(x.querySelector('.toast-msg').textContent); }))).observe(document, { childList: true, subtree: true });
  await page.addInitScript(mithoeren);
  await page.evaluate(mithoeren);
  page.text = text;
  await page.auf();
  await waehle(page, [demo(1), demo(2)].slice(0, n));
  await bilder(page, n);
  await page.fill('.modal [data-msg]', text);
  return page;
}
const laeuft = page => page.waitForFunction(() => /wird gesendet/.test(document.querySelector('.modal [data-pics-note]').textContent));
const verloren = async page => { page.funk.verloren = 1; await page.senden(); await page.waitForSelector('.modal [data-fail]:not([hidden])'); };
const nieAn = async page => { page.funk.weg = 1; await page.senden(); await page.waitForSelector('.modal [data-fail]:not([hidden])'); };
/** Verkleinern dauert ab jetzt so lange (bis zum Neuladen), wie bei großen Fotos */
const langsam = (page, ms) => page.evaluate(n => { const o = HTMLCanvasElement.prototype.toBlob; HTMLCanvasElement.prototype.toBlob = function (cb, ...a) { setTimeout(() => o.call(this, cb, ...a), n); }; }, ms);
/** Dialog mit bestimmter Vorgabe öffnen, wie ihn Startseite und Plausibilität öffnen */
const oeffne = async (page, vorgabe) => {
  await page.evaluate(async v => { const m = await import(performance.getEntriesByType('resource').map(x => x.name).find(x => /\/suggest\.js/.test(x))); m.openSuggest(v); }, vorgabe);
  await page.waitForSelector('.modal [data-msg]');
};
const entwuerfe = page => page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('ft.draft.')).map(([, v]) => JSON.parse(v)));
/** Zu dieser Person öffnet die Startseite „Foto schicken“ (steht im Schlüssel des Entwurfs) */
const person = page => page.evaluate(() => Object.keys(localStorage).find(k => k.startsWith('ft.draft.')).split('.').pop());
/** Eigene Vorschläge, deren Text so beginnt: [[Text, Status, Fotos], …], ältester zuerst */
const angekommen = async text => (await sicht.get('/api/suggestions')).json.filter(s => s.message.startsWith(text)).sort((a, b) => a.created_at.localeCompare(b.created_at)).map(s => [s.message, s.status, s.photos.length]);

test('Senden, schließen, wieder öffnen, senden: ein Vorschlag mit allen Fotos, eine Meldung', { skip }, async () => {
  for (const [text, schliessen] of [['Ungeduldig zurück', p => p.goBack()], ['Ungeduldig X', p => p.click('.modal [data-close]')], ['Ungeduldig ab', p => p.click('.modal-foot .btn >> nth=0')]]) {
    const page = await fotodialog(text);
    page.funk.foto = 900;
    await page.senden();
    await page.waitForFunction(() => /Foto 2 von 2/.test(document.querySelector('.modal [data-pics-note]').textContent)); // das erste ist schon oben
    await schliessen(page);
    await page.waitForSelector('.modal', { state: 'detached' });
    await page.locator('.toast', { hasText: 'Nicht gesendet' }).waitFor();
    await page.auf();
    await bilder(page, 2);
    assert.equal(await page.inputValue('.modal [data-msg]'), text);
    await page.locator('.toast', { hasText: 'Nicht gesendet' }).waitFor({ state: 'detached', timeout: 3000 }); // beim neuen Versuch überholt
    await page.senden();
    await page.locator('.toast.ok').waitFor();
    await sleep(2500); // eine zweite Sendung wäre jetzt fertig
    assert.deepEqual(await angekommen(text), [[text, 'open', 2]]);
    assert.deepEqual(page.meldungen, ['Nicht gesendet – dein Text und deine Fotos sind noch da.', 'Danke! Deine 2 Fotos wurden gesendet.']);
    await page.context().close();
  }
});

test('Abbrechen während des Hochladens sendet nichts; solange ist nichts änderbar, ein Tipp daneben schadet nicht', { skip }, async () => {
  const page = await fotodialog('Doch nicht senden');
  await page.zu();
  await page.auf(); // wieder geöffnet: „Leeren“ ist da
  page.funk.foto = 900;
  await page.senden();
  await laeuft(page);
  assert.deepEqual(await page.evaluate(() => [document.querySelector('.modal [data-msg]').readOnly, document.querySelector('.modal [data-field]').disabled]), [true, true]);
  await page.click('.modal [data-draft-clear]');
  await page.click('.modal [data-unpick="0"]');
  assert.equal(await page.locator('.sg-pic').count(), 2);
  await sleep(300);
  await page.mouse.click(4, 4);
  assert.equal(await page.locator('.modal').count(), 1);
  await page.click('.modal-foot .btn >> nth=0');
  await page.locator('.toast', { hasText: 'Nicht gesendet – dein Text und deine Fotos sind noch da.' }).waitFor();
  await sleep(2500);
  assert.deepEqual(await angekommen('Doch nicht senden'), []);
  assert.equal(page.meldungen.length, 1);
  await page.auf();
  await bilder(page, 2);
  assert.equal(await page.isEditable('.modal [data-msg]'), true);
  await page.context().close();
});

test('Zurück während des Hochladens, dann Funkloch: Meldung, nichts gesendet; mit Netz kommt alles an', { skip }, async () => {
  const page = await fotodialog('Tunnel');
  page.funk.foto = 700;
  await page.senden();
  await laeuft(page);
  await page.zu();
  await page.context().setOffline(true);
  await page.locator('.toast', { hasText: 'Nicht gesendet – dein Text und deine Fotos sind noch da.' }).waitFor();
  await sleep(1500);
  assert.deepEqual(await angekommen('Tunnel'), []);
  await page.context().setOffline(false);
  await page.auf();
  await bilder(page, 2);
  await page.senden();
  await page.locator('.toast.ok', { hasText: 'Deine 2 Fotos' }).waitFor();
  assert.deepEqual(await angekommen('Tunnel'), [['Tunnel', 'open', 2]]);
  await page.context().close();
});

test('Beim letzten Schritt geschlossen: Die App behauptet nichts Falsches, erneutes Senden ergibt keinen zweiten Vorschlag', { skip }, async () => {
  const page = await fotodialog('Knapp', 1);
  page.funk.ende = 900;
  await page.senden();
  for (let i = 0; i < 50 && !(await angekommen('Knapp')).length; i++) await sleep(50);
  await page.zu();
  await page.locator('.toast', { hasText: 'vielleicht ist dein Vorschlag trotzdem angekommen' }).waitFor();
  page.funk.ende = 0;
  await page.auf();
  await page.senden();
  await page.locator('.toast.ok', { hasText: 'Dein Foto wurde gesendet' }).waitFor();
  assert.deepEqual(await angekommen('Knapp'), [['Knapp', 'open', 1]]);
  await page.context().close();
});

test('Beim letzten Schritt geschlossen, danach etwas anderes gesendet: Der angekommene Vorschlag bleibt unverändert', { skip }, async () => {
  // Beim Schließen läuft die letzte Anfrage noch: angekommen ist der Vorschlag, die App weiß es aber nicht
  const knapp = async (page, da) => {
    page.funk.ende = 900;
    await page.senden();
    for (let i = 0; i < 50 && !(await da()); i++) await sleep(50);
    await page.zu();
    await page.locator('.toast', { hasText: 'vielleicht ist dein Vorschlag trotzdem angekommen' }).waitFor();
    page.funk.ende = 0;
    await page.auf();
  };
  const danke = page => page.locator('.toast.ok').waitFor();

  // Text durch einen anderen ersetzt
  let page = await fotodialog('Hochzeit in Izmir', 2);
  await knapp(page, async () => (await angekommen('Hochzeit in Izmir')).length);
  await page.fill('.modal [data-msg]', 'Beerdigung 1987');
  await page.senden();
  await danke(page);
  assert.deepEqual([await angekommen('Hochzeit in Izmir'), await angekommen('Beerdigung 1987')], [[['Hochzeit in Izmir', 'open', 2]], [['Beerdigung 1987', 'open', 2]]]);
  await page.context().close();

  // Ergänzt: ebenfalls ein eigener Vorschlag, der angekommene bleibt samt Foto
  page = await fotodialog('Tante Emine', 1);
  await knapp(page, async () => (await angekommen('Tante Emine')).length);
  await page.fill('.modal [data-msg]', 'Tante Emine, etwa 1965');
  await page.senden();
  await danke(page);
  assert.deepEqual(await angekommen('Tante Emine'), [['Tante Emine', 'open', 1], ['Tante Emine, etwa 1965', 'open', 1]]);
  await page.context().close();

  // Bloße Fotos ohne Text durch andere ersetzt
  const ohneText = async () => (await angekommen('')).filter(x => !x[0]).map(x => x[2]).sort();
  const vorher = await ohneText();
  page = await fotodialog('', 2);
  await knapp(page, async () => (await ohneText()).length > vorher.length);
  for (let i = 0; i < 2; i++) await page.click('.modal [data-unpick="0"]');
  await waehle(page, [demo(5)]);
  await page.senden();
  await danke(page);
  assert.deepEqual(await ohneText(), [...vorher, 1, 2].sort());
  await page.context().close();

  // Dasselbe nach einem Neuladen: anderes Foto gewählt bzw. ein falsch gewähltes wieder entfernt
  for (const [text, falsch] of [['Neu geladen A', false], ['Neu geladen B', true]]) {
    page = await fotodialog(text, 2);
    await verloren(page);
    await page.reload();
    await page.auf();
    await waehle(page, [demo(6)]);
    await bilder(page, 1);
    if (falsch) await page.click('.modal [data-unpick="0"]');
    await page.senden();
    await danke(page);
    assert.deepEqual((await angekommen(text)).map(x => x[2]), [2, falsch ? 0 : 1], text);
    await page.context().close();
  }
});

test('Anderes Feld nach unklarem Abbruch: Geburtsort und Sterbeort ergeben zwei Vorschläge', { skip }, async () => {
  const page = await fotodialog('', 0);
  const orte = async () => (await (await u.als('viewer')).get('/api/suggestions')).json.filter(x => /^(BIRT|DEAT)\.place$/.test(x.field)).map(x => `${x.field} ${x.proposed_value}`).sort();
  await page.zu();
  await page.goto(`${u.url}/#/family/${u.info.me.id}`);
  await page.click('#btn-inspector');
  const auf = async (feld, wert) => {
    await page.click('#inspector [data-act=suggest] >> nth=0');
    await page.selectOption('.modal [data-field]', { index: await page.$$eval('.modal [data-field] option', (o, f) => o.findIndex(x => x.value.startsWith(f)), feld) });
    await page.fill('.modal [data-value]', wert);
  };
  await auf('BIRT.place', 'Örnekköy');
  page.funk.ende = 900;
  await page.senden();
  for (let i = 0; i < 50 && !(await orte()).length; i++) await sleep(50);
  await page.zu();
  page.funk.ende = 0;
  await auf('DEAT.place', 'Ankara');
  await page.senden();
  await page.locator('.toast.ok').waitFor();
  assert.deepEqual(await orte(), ['BIRT.place Örnekköy', 'DEAT.place Ankara']);
  await page.context().close();
});

test('Geschlossen, solange Fotos noch vorbereitet werden: nichts gesendet; der neue Dialog wartet beim Senden darauf', { skip }, async () => {
  const page = await fotodialog('Alter Text', 1);
  await page.click('.modal [data-unpick="0"]');
  await langsam(page, 1200);
  await waehle(page, [demo(3)]);
  await page.senden();
  await page.zu();
  await page.locator('.toast', { hasText: 'Nicht gesendet – dein Text und deine Fotos sind noch da.' }).waitFor();
  await page.auf();
  assert.match(await page.textContent('.modal [data-pics-note]'), /wird vorbereitet/);
  await page.fill('.modal [data-msg]', 'Neuer Text');
  await page.senden();
  await page.locator('.toast.ok', { hasText: 'Dein Foto wurde gesendet' }).waitFor();
  await sleep(1500);
  assert.deepEqual([await angekommen('Alter Text'), await angekommen('Neuer Text'), await entwuerfe(page)], [[], [['Neuer Text', 'open', 1]], []]);
  await page.auf();
  assert.equal(await page.locator('.sg-pic').count(), 0);
  // Ohne Senden erscheint das Foto von selbst, sobald es fertig ist
  await waehle(page, [demo(4)]);
  await page.zu();
  await page.auf();
  await bilder(page, 1);
  // „Leeren“ gilt auch für ein Foto, das gerade noch vorbereitet wird
  await page.zu();
  await page.auf();
  await waehle(page, [demo(5)]);
  await page.click('.modal [data-draft-clear]');
  await page.waitForFunction(() => /Höchstens 5 Fotos/.test(document.querySelector('.modal [data-pics-note]').textContent));
  assert.deepEqual([await page.locator('.sg-pic').count(), await entwuerfe(page)], [0, []]);
  await page.context().close();
});

test('Zurück beim Vorbereiten und weitere Fotos gewählt: nie mehr als fünf', { skip }, async () => {
  const page = await fotodialog('Höchstens fünf', 1);
  await langsam(page, 300);
  await waehle(page, [2, 3, 4, 5].map(demo));
  await page.zu();
  await page.auf();
  await waehle(page, [6, 7, 0].map(demo));
  await page.waitForFunction(() => /Mehr als 5 Fotos/.test(document.querySelector('.modal [data-pics-note]').textContent));
  assert.equal(await page.locator('.sg-pic').count(), 5);
  await page.senden();
  await page.locator('.toast.ok', { hasText: 'Deine 5 Fotos wurden gesendet' }).waitFor();
  assert.deepEqual(await angekommen('Höchstens fünf'), [['Höchstens fünf', 'open', 5]]);
  await page.context().close();
});

test('Während des Sendens gewählte Fotos bleiben für das nächste Mal', { skip }, async () => {
  const page = await fotodialog('Eins nach dem anderen', 1);
  page.funk.ende = 1200;
  // Dateiauswahl steht schon offen, wenn „Senden“ getippt wird
  const [ch] = await Promise.all([page.waitForEvent('filechooser'), page.click('.modal [data-pick=files]')]);
  await page.senden();
  await sleep(200);
  await ch.setFiles([demo(5)]);
  await page.locator('.toast.ok', { hasText: 'Dein Foto wurde gesendet' }).waitFor();
  assert.deepEqual(await angekommen('Eins nach'), [['Eins nach dem anderen', 'open', 1]]);
  await page.auf();
  await bilder(page, 1);
  assert.match(await page.textContent('.modal [data-draft]'), /ausgewählten Fotos von vorhin sind wieder da/);
  assert.equal(await page.inputValue('.modal [data-msg]'), '');
  await page.context().close();
});

// ---------- Meldungen sagen nur, was stimmt ----------

test('Neu geladen, Hinweis auf fehlende Fotos übergangen: Die App meldet kein Foto als gesendet, das nicht da ist', { skip }, async () => {
  const ohne = page => page.locator('.toast', { hasText: 'Gesendet, aber ohne deine Fotos von vorhin.' }).waitFor();
  // Erstes Foto angekommen (Antwort verloren), gegen ein anderes getauscht bzw. andere dazu – das kam nie an
  for (const [text, tauschen] of [['Getauscht', true], ['Dazu gewählt', false]]) {
    const page = await fotodialog(text, 1);
    await verloren(page);
    if (tauschen) await page.click('.modal [data-unpick="0"]');
    await waehle(page, [demo(5)]);
    await bilder(page, tauschen ? 1 : 2);
    await nieAn(page);
    await page.reload();
    await page.auf();
    assert.match(await page.textContent('.modal [data-draft]'), /noch einmal aus/);
    await page.senden();
    await ohne(page);
    assert.deepEqual([(await angekommen(text))[0], page.meldungen], [[text, 'open', 1], ['Gesendet, aber ohne deine Fotos von vorhin. Schicke sie bitte noch einmal.']]);
    assert.deepEqual(await entwuerfe(page), []);
    await page.context().close();
  }
  // Getauscht, aber gar nicht erst gesendet: ein eigener Vorschlag ohne Fotos
  let page = await fotodialog('Nur getauscht', 1);
  await verloren(page);
  await page.click('.modal [data-unpick="0"]');
  await waehle(page, [demo(5)]);
  await bilder(page, 1);
  await page.reload();
  await page.auf();
  await page.senden();
  await ohne(page);
  assert.deepEqual(await angekommen('Nur getauscht'), [['Nur getauscht', 'open', 1], ['Nur getauscht', 'open', 0]]);
  await page.context().close();
  // Gar nichts war angekommen
  page = await fotodialog('Nie da', 2);
  await nieAn(page);
  await page.reload();
  await page.auf();
  await page.senden();
  await ohne(page);
  assert.deepEqual(await angekommen('Nie da'), [['Nie da', 'open', 0]]);
  await page.context().close();
  // Gegenprobe: Auch die Fassung mit dem getauschten Foto kam an, nur beide Antworten fehlen
  page = await fotodialog('Beide da', 1);
  await verloren(page);
  await page.click('.modal [data-unpick="0"]');
  await waehle(page, [demo(5)]);
  await bilder(page, 1);
  await verloren(page);
  await page.reload();
  await page.auf();
  await page.senden();
  await page.locator('.toast.ok', { hasText: 'Dein Foto wurde gesendet' }).waitFor();
  assert.deepEqual((await angekommen('Beide da')).map(x => x[2]), [1, 1]);
  await page.context().close();
});

test('Abbruch und Funkloch nennen nur, was da ist; nach verlorener Antwort heißt es „vielleicht angekommen“', { skip }, async () => {
  let page = await fotodialog('', 0);
  await langsam(page, 800);
  await waehle(page, [demo(1)]);
  await page.senden();
  await page.zu();
  await page.locator('.toast', { hasText: 'Nicht gesendet – dein Foto ist noch da.' }).waitFor();
  await page.auf();
  await waehle(page, [demo(2)]);
  await bilder(page, 2);
  await nieAn(page);
  assert.match(await page.textContent('.modal [data-fail]'), /nichts verloren: Deine 2 Fotos bleiben hier/);
  await page.context().close();

  page = await fotodialog('Schon da', 2);
  await verloren(page);
  await page.reload();
  await page.auf();
  await waehle(page, [demo(1), demo(2)]);
  await bilder(page, 2);
  page.funk.foto = 700;
  await page.senden();
  await laeuft(page);
  await page.zu();
  await page.locator('.toast', { hasText: 'vielleicht ist dein Vorschlag trotzdem angekommen' }).waitFor();
  page.funk.foto = 0;
  await page.auf();
  await page.senden();
  await page.locator('.toast.ok', { hasText: 'Deine 2 Fotos' }).waitFor();
  assert.deepEqual(await angekommen('Schon da'), [['Schon da', 'open', 2]]);
  await page.context().close();

  // Vom Server abgelehnt (Fotos dort nicht mehr vorhanden) ist sicher nicht angekommen
  page = await fotodialog('Abgelehnt', 1);
  await page.route('**/api/suggestions', r => { page.funk.foto = 900; return r.fulfill({ status: 410, json: { error: 'x' } }); }, { times: 1 });
  await page.senden();
  for (let i = 0; i < 50 && !page.funk.foto; i++) await sleep(20);
  await laeuft(page);
  await page.zu();
  await page.locator('.toast', { hasText: 'Nicht gesendet – dein Text und deine Fotos sind noch da.' }).waitFor();
  await page.context().close();
});

test('Fehlerseite des Zwischenrechners: kein HTML im Dialog, sondern „Keine Verbindung“; alles bleibt da', { skip }, async () => {
  const page = await fotodialog('Zwischenrechner', 1);
  const seite502 = async r => { await r.fetch(); await r.fulfill({ status: 502, contentType: 'text/html', body: '<html><body><h1>502 Bad Gateway</h1></body></html>' }); };
  await page.route('**/api/suggestions', seite502, { times: 1 });
  await page.senden();
  await page.waitForSelector('.modal [data-fail]:not([hidden])');
  assert.match(await page.textContent('.modal [data-fail]'), /^Keine Verbindung – es ist nichts verloren: Dein Text und deine Fotos bleiben hier\./);
  await page.senden();
  await page.locator('.toast.ok', { hasText: 'Dein Foto wurde gesendet' }).waitFor();
  assert.deepEqual(await angekommen('Zwischenrechner'), [['Zwischenrechner', 'open', 1]]);
  await page.context().close();
});

// ---------- Ein Entwurf verdrängt den anderen nicht ----------

test('Vorschlag mit vorgegebenem Text lässt den angefangenen Text und seine Fotos liegen', { skip }, async () => {
  const page = await fotodialog('Lange getippt', 1);
  await nieAn(page);
  await page.zu();
  const vorgabe = { personId: await person(page), message: 'Bitte als Hochzeit eintragen.' };
  await oeffne(page, vorgabe);
  assert.deepEqual([await page.inputValue('.modal [data-msg]'), await page.locator('.sg-pic').count(), await page.locator('.modal [data-draft]').count()], ['Bitte als Hochzeit eintragen.', 0, 0]);
  // Der ergänzte vorgegebene Text hat seinen eigenen Entwurf
  await page.fill('.modal [data-msg]', 'Bitte als Hochzeit eintragen. Es war im Mai.');
  await page.zu();
  await oeffne(page, vorgabe);
  assert.equal(await page.inputValue('.modal [data-msg]'), 'Bitte als Hochzeit eintragen. Es war im Mai.');
  await page.senden();
  await page.locator('.toast.ok').waitFor();
  assert.deepEqual(await angekommen('Bitte als Hochzeit'), [['Bitte als Hochzeit eintragen. Es war im Mai.', 'open', 0]]);
  await page.auf();
  await bilder(page, 1);
  assert.equal(await page.inputValue('.modal [data-msg]'), 'Lange getippt');
  await page.senden();
  await page.locator('.toast.ok', { hasText: 'Dein Foto wurde gesendet' }).waitFor();
  assert.deepEqual([await angekommen('Lange getippt'), await entwuerfe(page)], [[['Lange getippt', 'open', 1]], []]);
  await page.context().close();
});

test('Angefangener Wert: Sein Feld geht vor dem vorgewählten; gibt es das Feld nicht mehr, steht der Wert im Text', { skip }, async () => {
  const page = await fotodialog('x', 0);
  const personId = await person(page);
  await page.fill('.modal [data-msg]', '');
  await page.zu();
  const dialog = () => page.evaluate(() => { const q = x => document.querySelector(`.modal ${x}`); return [q('[data-field]').value, q('[data-value]')?.value, q('[data-msg]').value, /wieder da/.test(q('[data-draft]')?.textContent)]; });
  await oeffne(page, { personId, field: 'BIRT.date', current: '1913' });
  await page.selectOption('.modal [data-field]', 'BIRT.place|');
  await page.fill('.modal [data-value]', 'Örnekköy');
  await page.zu();
  await oeffne(page, { personId, field: 'BIRT.date', current: '1913' });
  assert.deepEqual(await dialog(), ['BIRT.place|', 'Örnekköy', '', true]);
  assert.doesNotMatch(await page.textContent('.modal [data-current]'), /1913/, 'der bisherige Wert gehört zum anderen Feld');
  // Ohne Wert gilt das vorgewählte Feld, der Text kommt zurück
  await page.fill('.modal [data-value]', '');
  await page.fill('.modal [data-msg]', 'Nur Text');
  await page.zu();
  await oeffne(page, { personId, field: 'DEAT.date' });
  assert.deepEqual(await dialog(), ['DEAT.date|', '', 'Nur Text', true]);
  await page.zu();
  await page.evaluate(() => { const k = Object.keys(localStorage).find(x => x.startsWith('ft.draft.')); localStorage.setItem(k, JSON.stringify({ at: Date.now(), msg: 'Dazu', field: 'MARR.date|gibt-es-nicht-mehr', val: '12.05.1965' })); });
  await oeffne(page, { personId, field: 'BIRT.date' });
  assert.deepEqual(await dialog(), ['BIRT.date|', '', 'Dazu\nHochzeitsdatum: 12.05.1965', true]);
  await page.context().close();
});

test('Zwei Tabs zur selben Person: Sendet der eine, bleibt der Text des anderen', { skip }, async () => {
  const a = await fotodialog('Text aus Tab A', 0), b = await a.context().newPage();
  await b.goto(`${u.url}/#/home`);
  const auf = async () => { await b.click('#home-help [data-act=photo]'); await b.waitForSelector('.modal [data-msg]'); };
  const zu = async () => { await b.click('.modal-foot .btn >> nth=0'); await b.waitForSelector('.modal', { state: 'detached' }); };
  await b.waitForSelector('#home-help [data-act=photo]');
  await auf();
  await b.fill('.modal [data-msg]', 'Langer Text aus Tab B');
  await a.senden();
  await a.locator('.toast.ok').waitFor();
  assert.deepEqual(await entwuerfe(a), [], 'Tab A räumt seinen eigenen Entwurf weg');
  await zu();
  await auf();
  assert.equal(await b.inputValue('.modal [data-msg]'), 'Langer Text aus Tab B');
  // Tippt der andere, während gesendet wird, gehört der gespeicherte Entwurf ihm
  await a.auf();
  await a.fill('.modal [data-msg]', 'Noch ein Text aus Tab A');
  a.funk.ende = 800;
  await a.senden();
  await sleep(300);
  await b.fill('.modal [data-msg]', 'Weiter getippt in Tab B');
  await a.locator('.toast.ok').waitFor();
  assert.deepEqual((await entwuerfe(a)).map(x => x.msg), ['Weiter getippt in Tab B']);
  assert.deepEqual([(await angekommen('Text aus Tab A')).length, (await angekommen('Noch ein Text aus Tab A')).length], [1, 1]);
  await a.context().close();
});

test('Antwort verloren, inzwischen erledigt, ergänzt und gesendet: Die Ergänzung kommt mit allen Fotos als neuer Vorschlag an', { skip }, async () => {
  const page = await fotodialog('Vater als Kind', 1);
  await verloren(page);
  await page.zu();
  await status((await sicht.get('/api/suggestions')).json.find(s => s.message === 'Vater als Kind').id, 'accepted');
  await page.auf();
  await waehle(page, [demo(3), demo(4)]);
  await bilder(page, 3);
  await page.fill('.modal [data-msg]', 'Vater als Kind, dazu zwei Bilder der Hochzeit');
  await page.senden();
  await page.locator('.toast.ok', { hasText: 'Deine 3 Fotos' }).waitFor();
  assert.deepEqual(await angekommen('Vater als Kind'), [['Vater als Kind', 'accepted', 1], ['Vater als Kind, dazu zwei Bilder der Hochzeit', 'open', 3]]);
  await page.context().close();
});

test('Antwort verloren, Seite neu geladen, unverändert gesendet: ein Vorschlag, die angekommenen Fotos bleiben', { skip }, async () => {
  const page = await fotodialog('Nach dem Neuladen');
  await verloren(page);
  await page.reload();
  await page.auf();
  assert.match(await page.textContent('.modal [data-draft]'), /noch einmal aus/);
  // Noch einmal geschlossen und neu geladen: Der Entwurf weiß weiter von den Fotos
  await page.zu();
  await page.reload();
  await page.auf();
  assert.match(await page.textContent('.modal [data-draft]'), /noch einmal aus/);
  await waehle(page, [{ name: 'kaputt.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('kein Bild') }]);
  await page.locator('.toast.error', { hasText: 'lässt sich hier nicht öffnen' }).waitFor();
  await page.senden();
  await page.locator('.toast.ok', { hasText: 'Danke! Deine 2 Fotos wurden gesendet.' }).waitFor();
  assert.deepEqual(await angekommen('Nach dem Neuladen'), [['Nach dem Neuladen', 'open', 2]]);
  await page.context().close();
});

test('Fotos entfernt und erneut gesendet: Gesendet wird genau, was im Dialog steht, das früher Angekommene bleibt daneben', { skip }, async () => {
  const page = await fotodialog('Falsche Fotos');
  await verloren(page);
  await page.click('.modal [data-unpick="0"]');
  await page.senden();
  await page.locator('.toast.ok', { hasText: 'Dein Foto wurde gesendet' }).waitFor();
  assert.deepEqual((await angekommen('Falsche Fotos')).map(x => x[2]), [2, 1]);
  await page.context().close();
});

test('Korrektur mit Foto: höchstens 5, Unlesbares wird gemeldet, nach dem Neuladen bittet der Dialog um neue Auswahl', { skip }, async () => {
  const page = await seite('viewer', `family/${ich}`);
  const auf = async () => { await page.click('#inspector [data-act=suggest]'); await page.waitForSelector('.modal [data-pick]'); };
  await auf();
  assert.equal(await page.locator('.modal [data-pick]').count(), 1, 'ohne Touch nur „Fotos auswählen“');
  await waehle(page, [{ name: 'kaputt.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('kein Bild') }]);
  await page.locator('.toast.error', { hasText: 'lässt sich hier nicht öffnen' }).waitFor();
  await waehle(page, [0, 1, 2, 3, 4, 5].map(demo));
  await bilder(page, 5);
  assert.equal(await page.isVisible('.modal [data-pick]'), false);
  assert.match(await page.textContent('.modal [data-pics-note]'), /Mehr als 5 Fotos/);
  await page.reload();
  await page.waitForSelector('#inspector [data-act=suggest]:not([hidden])');
  await auf();
  assert.match(await page.textContent('.modal [data-draft]'), /noch einmal aus/);
  await page.click('.modal [data-draft-clear]');
  await waehle(page, [demo(3)]);
  await bilder(page, 1);
  await page.selectOption('.modal [data-field]', 'BIRT.place|');
  await page.fill('.modal [data-value]', 'Eskişehir');
  await page.click('.modal-foot .primary');
  await page.locator('.toast.ok').waitFor();
  const s = (await sicht.get('/api/suggestions')).json.find(x => x.proposed_value === 'Eskişehir');
  assert.deepEqual([s.field, s.photos.length], ['BIRT.place', 1]);
  await page.context().close();
});

test('Administrator: Fotos ansehen, übernehmen (als Profilbild), weglassen, erledigen; Rückgängig im Protokoll', { skip }, async () => {
  const mitLink = new Set(tree.media_links.map(l => l.person_id));
  const p = tree.persons.find(x => !x.photo_id && !mitLink.has(x.id) && x.first_name && x.id !== ich);
  const s = await vorschlag(3, { personId: p.id, message: 'Aus dem Album' });
  const page = await seite('admin', 'suggestions', { device: 'handy' });
  const karte = page.locator(`.sg-card[data-id="${s.id}"]`);
  assert.equal(await karte.locator('.sg-photo img').count(), 3);
  await karte.locator('[data-check]').click();
  const kopf = () => page.locator('body > .modal-wrap .modal-head h3').last().textContent();
  const bei = n => page.waitForFunction(k => document.querySelector('.modal-head h3')?.textContent === `Foto ${k} von 3`, n);
  await bei(1);
  // Die Knöpfe zum Entscheiden sind ohne Scrollen erreichbar (nach dem Einblenden des Dialogs)
  await page.waitForTimeout(300);
  const [k, fuss] = [await page.locator('[data-ptake]').boundingBox(), await page.locator('.modal-foot').boundingBox()];
  assert.ok(k.y + k.height <= fuss.y + 1 && k.height >= 44);
  await page.click('[data-step="1"]');
  await bei(2);
  await page.click('[data-pskip="1"]');
  await bei(1);
  const vorher = (await admin.get('/api/tree')).json.media.length;
  await page.check('[data-pmain]');
  await page.fill('[data-ptitle]', 'Albumseite');
  await page.click('[data-ptake]');
  await bei(3);
  let t = (await admin.get('/api/tree')).json;
  const m = t.media.find(x => x.title === 'Albumseite');
  assert.equal(t.media.length, vorher + 1);
  assert.deepEqual([m.file, t.persons.find(x => x.id === p.id).photo_id], [s.photos[0].file, m.id]);
  assert.ok(m.thumb && m.thumb !== m.file, 'eigenes Vorschaubild');
  assert.ok(t.media_links.some(l => l.media_id === m.id && l.person_id === p.id));
  // Bis hierhin ist nichts automatisch erledigt; ein Profilbild gibt es schon, also kein Haken mehr
  assert.equal((await holen(s.id)).status, 'open');
  assert.equal(await page.locator('[data-pmain]').count(), 0);
  await page.click('[data-ptake]');
  await page.waitForSelector('.modal [data-answer]');
  assert.equal(await kopf(), 'Als erledigt markieren');
  await page.click('.modal-foot .primary');
  await karte.waitFor({ state: 'detached' });
  assert.deepEqual([(await holen(s.id)).status, (await holen(s.id)).photos.map(x => x.state)], ['accepted', ['taken', 'skipped', 'taken']]);

  await sleep(100); // history.back() des geschlossenen Dialogs abwarten, sonst bricht Chromium die Navigation ab
  await page.goto(`${u.url}/#/history`);
  await page.locator('[data-undo]').nth(1).click(); // der ältere der beiden Vorgänge: Foto als Profilbild
  await page.locator('.modal-foot .primary').click();
  await page.locator('.toast', { hasText: 'rückgängig gemacht' }).waitFor();
  t = (await admin.get('/api/tree')).json;
  assert.equal(t.persons.find(x => x.id === p.id).photo_id, null);
  assert.deepEqual((await holen(s.id)).photos.map(x => x.state), ['open', 'skipped', 'taken']);
  await page.context().close();

  // Der Absender sieht, was daraus wurde, aber keine Knöpfe zum Entscheiden
  const q = await seite('viewer', 'suggestions');
  const meine = q.locator(`.sg-card[data-id="${s.id}"]`);
  await meine.waitFor();
  assert.deepEqual((await meine.locator('.sg-photo .chip').allTextContents()), ['Nicht übernommen', 'Nicht übernommen', 'Übernommen']);
  await meine.locator('.sg-photo').first().click();
  await q.waitForSelector('.sg-view img');
  assert.equal(await q.locator('[data-ptake], [data-pskip], [data-ptitle]').count(), 0);
  await q.context().close();
});

/**
 * Zwei Kinder in der Familie von ich, auf Wunsch beide mit derselben Frau verheiratet (doppeltes Paar) → { bleibt, doppelt, f1, f2 }.
 * Ohne Bild und Daten; die Namen beginnen mit Bleibt bzw. Doppelt.
 */
async function zwillinge(name, paar = false) {
  const fam = tree.families.find(f => f.man_id === ich || f.woman_id === ich), ops = [];
  for (const [i, n] of ['Bleibt', 'Doppelt'].entries()) {
    ops.push({ op: 'create', entity: 'persons', data: { first_name: n, last_name: name, gender: 'M' } });
    ops.push({ op: 'create', entity: 'children', data: { family_id: fam.id, child_id: `$${2 * i}`, sort: 60 + i } });
  }
  if (paar) {
    ops.push({ op: 'create', entity: 'persons', data: { first_name: 'Frau', last_name: name, gender: 'F' } });
    for (const mann of ['$0', '$2']) ops.push({ op: 'create', entity: 'families', data: { man_id: mann, woman_id: '$4' } });
  }
  const r = await admin.post('/api/batch', { ops });
  assert.equal(r.status, 200, r.text);
  return { bleibt: r.json[0], doppelt: r.json[2], f1: r.json[5], f2: r.json[6] };
}
/** Wie der Browser: Person (und Familien) löschen und Verweise umhängen; Ergebnis: Kennung für „Rückgängig“ */
async function zusammen(von, nach, familien = []) {
  const r = await admin.post('/api/batch', { ops: [...familien.map(id => ({ op: 'delete', entity: 'families', id })), { op: 'delete', entity: 'persons', id: von }], repoint: { from: von, to: nach } });
  assert.equal(r.status, 200, r.text);
  return letzterVorgang(von);
}
const letzterVorgang = async id => (await admin.get('/api/changes?limit=60')).json.find(c => c.action === 'delete' && c.entity === 'persons' && c.before?.id === id).batch_id;
const zurueck = async vorgang => { const r = await admin.post(`/api/changes/${vorgang}/undo`); assert.equal(r.status, 200, r.text); };
const zeile = id => sql('SELECT person_id, family_id, target_name FROM suggestions WHERE id = ?', id)[0];

test('Duplikat zusammengeführt: Foto-Vorschläge zu Person und Paar gehören zu den behaltenen, nach „Rückgängig“ wieder zum Original', { skip }, async () => {
  const z = await zwillinge('Zwillingstest', true);
  const s = await vorschlag(1, { personId: z.doppelt.id, message: 'Zum Duplikat' });
  const hochzeit = await vorschlag(1, { personId: undefined, familyId: z.f2.id, message: 'Hochzeitsfoto' });
  const datum = await vorschlag(0, { personId: z.doppelt.id, familyId: z.f2.id, field: 'MARR.date', proposed: '12.05.1965' });
  const alle = [s, hochzeit, datum], ziele = async wer => { const r = []; for (const x of alle) { const y = await holen(x.id, wer); r.push([y.person_id, y.family_id]); } return r; };
  const vorher = alle.map(x => zeile(x.id));
  const page = await seite('admin', `family/${z.bleibt.id}`);
  await page.click('#inspector [data-act=merge]');
  await page.fill('.modal .search-input', 'Doppelt Zwillingstest');
  await page.click('.modal .pick-row');
  await page.click('.modal-foot .danger');
  await page.locator('.toast', { hasText: 'Personen zusammengeführt' }).waitFor();
  assert.equal((await admin.get(`/api/persons/${z.doppelt.id}`)).status, 404);
  const behalten = [[z.bleibt.id, null], [null, z.f1.id], [z.bleibt.id, z.f1.id]];
  assert.deepEqual([await ziele(admin), await ziele(sicht)], [behalten, behalten]);
  assert.deepEqual(alle.map(x => zeile(x.id)), vorher, 'eingetragene Vorschläge bleiben unverändert');
  assert.ok((await holen(s.id, sicht)).target_name && (await holen(hochzeit.id, sicht)).target_name, 'der Absender sieht weiter, worum es ging');

  const karte = x => page.locator(`.sg-card[data-id="${x.id}"]`);
  const pruefen = async name => {
    await page.goto(`${u.url}/#/home`);
    await page.reload();
    await page.goto(`${u.url}/#/suggestions`);
    for (const x of [s, hochzeit]) await karte(x).locator('[data-check]').waitFor();
    await karte(datum).locator('[data-accept]').waitFor();
    for (const x of alle) assert.match(await karte(x).locator('.sg-head').textContent(), new RegExp(`${name} Zwillingstest`));
  };
  await pruefen('Bleibt');
  await karte(hochzeit).locator('[data-check]').click();
  assert.match(await page.textContent('.modal .sg-view'), /Wird verknüpft mit: Bleibt Zwillingstest & Frau Zwillingstest/);
  await page.click('.modal-foot .btn');

  await zurueck(await letzterVorgang(z.doppelt.id));
  assert.deepEqual(await ziele(admin), [[z.doppelt.id, null], [null, z.f2.id], [z.doppelt.id, z.f2.id]]);
  await pruefen('Doppelt');
  await karte(s).locator('[data-check]').click();
  assert.match(await page.textContent('.modal .sg-view'), /Wird verknüpft mit: Doppelt Zwillingstest/);
  await page.click('[data-ptake]');
  await page.waitForSelector('.modal [data-answer]');
  assert.deepEqual((await holen(s.id)).photos.map(x => x.state), ['taken']);
  await page.context().close();
});

test('Zusammengeführt und noch einmal gesendet: derselbe Vorschlag, Neues gehört zur behaltenen Person; Verborgenes bleibt verborgen', async () => {
  sql("UPDATE suggestions SET created_at = replace(created_at, substr(created_at, 1, 4), '2020') WHERE user_id = (SELECT id FROM users WHERE email = ?)", DEMO.viewer); // Tageslimit
  const z = await zwillinge('Nocheinmal', true), dritter = (await zwillinge('Kette')).bleibt;
  const sende = (message, mehr = {}) => sicht.post('/api/suggestions', { personId: z.doppelt.id, familyId: z.f2.id, message, key: 'zusammen', ...mehr });
  const erster = (await sende('Opa')).json;
  const vorgang = await zusammen(z.doppelt.id, z.bleibt.id, [z.f2.id]);
  assert.equal((await sende('Opa')).json.id, erster.id, 'erkannt, obwohl es die Person nicht mehr gibt');
  const neu = await sende('Opa, ergänzt');
  assert.deepEqual([neu.status, neu.json.person_id, neu.json.family_id], [200, z.bleibt.id, z.f1.id]);
  assert.match(neu.json.target_name, /^Bleibt Nocheinmal/);
  // Über mehrere Schritte; das Paar geht mit
  const weiter = await zusammen(z.bleibt.id, dritter.id);
  assert.equal((await holen(erster.id)).person_id, dritter.id);
  await zurueck(weiter);
  await zurueck(vorgang);
  for (const x of [erster, neu.json]) assert.deepEqual([(await holen(x.id)).person_id, (await holen(x.id)).family_id], [z.doppelt.id, z.f2.id], 'nach „Rückgängig“ wieder das Original');
  // Danach wirklich gelöscht: keine Nachfolgerin mehr
  await admin.del(`/api/persons/${z.doppelt.id}`);
  assert.equal((await holen(erster.id)).person_id, z.doppelt.id);
  const weg = await sende('Opa');
  assert.equal(weg.status, 404);
  assert.match(weg.json.error, /gibt es nicht mehr.*Deine Eingaben bleiben hier/);

  // In eine Person aufgegangen, die der Absender nicht sieht: wie gelöscht, die neue ID erfährt er nicht
  const y = await zwillinge('Verborgen'), sichtbar = new Set((await sicht.get('/api/tree')).json.persons.map(p => p.id));
  const fremd = (await admin.get('/api/tree')).json.persons.find(p => !sichtbar.has(p.id)).id;
  const v = (await sicht.post('/api/suggestions', { personId: y.doppelt.id, message: 'Wohin?' })).json;
  await zusammen(y.doppelt.id, fremd);
  const [mein, roh] = [await holen(v.id, sicht), (await sicht.get('/api/suggestions')).text];
  assert.deepEqual([mein.person_id, mein.target_name], [y.doppelt.id, '']);
  assert.ok(!roh.includes(fremd));
  assert.equal((await holen(v.id)).person_id, fremd, 'der Administrator sieht das Ziel');
  const [a, b] = [await sicht.post('/api/suggestions', { personId: y.doppelt.id, message: 'x' }), await sicht.post('/api/suggestions', { personId: 'gibt-es-nicht', message: 'x' })];
  assert.deepEqual([a.status, a.text], [b.status, b.text]);
});

test('Dialog offen, Person zusammengeführt: Senden klappt; gelöscht: verständliche Meldung, der Text bleibt lesbar', { skip }, async () => {
  const z = await zwillinge('Dialogtest');
  const page = await fotodialog('x', 0);
  await page.zu();
  await oeffne(page, { personId: z.doppelt.id });
  await page.fill('.modal [data-msg]', 'Kam aus Ankara');
  await verloren(page);
  await zusammen(z.doppelt.id, z.bleibt.id);
  await page.senden();
  await page.locator('.toast.ok').waitFor();
  assert.deepEqual([(await angekommen('Kam aus Ankara')).length, (await holen((await sicht.get('/api/suggestions')).json.find(x => x.message === 'Kam aus Ankara').id)).person_id], [1, z.bleibt.id]);
  await oeffne(page, { personId: z.bleibt.id });
  await page.fill('.modal [data-msg]', 'Lebte später in Izmir');
  await admin.del(`/api/persons/${z.bleibt.id}`);
  await page.senden();
  await page.waitForSelector('.modal [data-fail]:not([hidden])');
  assert.match(await page.textContent('.modal [data-fail]'), /^Diesen Eintrag gibt es nicht mehr.*kopiere den Text/);
  assert.deepEqual([await page.inputValue('.modal [data-msg]'), await page.isEditable('.modal [data-msg]')], ['Lebte später in Izmir', true]);
  await page.context().close();
});

test('Offene Fotos: Erledigen warnt vor dem Löschen', { skip }, async () => {
  const s = await vorschlag(2);
  const page = await seite('admin', 'suggestions');
  await page.click(`.sg-card[data-id="${s.id}"] [data-reject]`);
  // „frühestens“: Was schon einmal übernommen war, bleibt für „Rückgängig“ länger
  assert.match(await page.textContent('.modal .sg-dialog'), /2 Fotos sind noch nicht übernommen. Sie werden frühestens 30 Tage nach dem Erledigen gelöscht\./);
  await page.context().close();
});

test('„Foto schicken“ steht, wo man nicht selbst hochladen darf: Leiste, Familie, Hinweis und Rechte', { skip }, async () => {
  let page = await seite('viewer', `family/${ich}`);
  await page.waitForSelector('#inspector [data-sec=media] [data-act=photo-send]:not([hidden])');
  assert.ok(await page.isVisible('#inspector .ro-bar [data-act=photo-send]'));
  await page.click('#inspector [data-act=ro-info]');
  await page.click('.modal-foot .btn:has-text("Foto schicken")');
  await page.waitForSelector('.modal [data-pick]');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.modal', { state: 'detached' });
  // Hochzeitsfoto: Der Vorschlag gehört zum Paar
  const fam = tree.families.find(f => (f.man_id === ich || f.woman_id === ich) && f.man_id && f.woman_id);
  await page.click(`.ring[data-fid="${fam.id}"]`);
  await page.click('.modal [data-fact=photo-send]');
  await page.waitForSelector('.modal [data-pick]');
  await waehle(page, [demo(4)]);
  await bilder(page, 1);
  await page.locator('.modal-foot .primary', { hasText: 'Senden' }).click();
  await page.locator('.toast.ok').waitFor();
  const s = (await sicht.get('/api/suggestions')).json[0];
  assert.deepEqual([s.person_id, s.family_id, s.photos.length], [null, fam.id, 1]);
  await sleep(100); // history.back() des geschlossenen Dialogs abwarten, sonst bricht Chromium die Navigation ab
  await page.goto(`${u.url}/#/settings`);
  await page.reload();
  assert.match(await page.textContent('.st-rights'), /„Foto schicken“ an einen Administrator/);
  await page.context().close();

  // Mitwirkende: bei verstorbenen Vorfahren weiter selbst hochladen, bei anderen schicken; Administratoren brauchen es nie
  const perm = (await mit.get('/api/tree')).json.perm;
  const vorfahr = perm.mediaLinkable[0], anderer = tree.persons.find(x => !perm.editable.includes(x.id) && !perm.mediaLinkable.includes(x.id) && !x.anonymized).id;
  page = await seite('contributor', `family/${vorfahr}`);
  await page.waitForSelector('#inspector [data-act=media-link-upload]');
  assert.equal(await page.locator('#inspector [data-act=photo-send]').count(), 0);
  await page.goto(`${u.url}/#/family/${anderer}`);
  await page.waitForSelector('#inspector .ro-bar [data-act=photo-send]:not([hidden])');
  assert.equal(await page.locator('#inspector [data-act=media-link-upload]').count(), 0);
  await page.context().close();
  page = await seite('admin', `family/${anderer}`);
  await page.waitForSelector('#inspector [data-act=media-upload]');
  assert.equal(await page.locator('#inspector [data-act=photo-send]').count(), 0);
  await page.context().close();
});
