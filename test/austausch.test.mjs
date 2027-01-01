// GEDCOM-Rundlauf, JSON-Sicherung, Sicherungsarchiv mit echter Wiederherstellung
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { umgebung, mengen } from './helfer/umgebung.mjs';
import * as backup from '../lib/backup.mjs';

let u, admin;
before(async () => { u = await umgebung(); admin = await u.als('admin'); });
after(() => u.ende());
const lebensdaten = t => t.persons.map(p => [p.first_name, p.last_name, p.gender, ...t.events.filter(e => e.person_id === p.id).map(e => `${e.type}|${e.date}|${e.value}|${t.places.find(o => o.id === e.place_id)?.name || ''}`).sort()].join('¦')).sort();

test('GEDCOM: Export → Ersetzen → gleiche Personen, Familien, Kinder, Ereignisse', async () => {
  const vorher = (await admin.get('/api/export/json')).json;
  const ged = (await admin.get('/api/export/gedcom')).text;
  const r = await admin.call('POST', '/api/import/gedcom?mode=replace', Buffer.from(ged));
  assert.equal(r.status, 200, r.text);
  const nachher = (await admin.get('/api/export/json')).json;
  const a = mengen(vorher), b = mengen(nachher);
  for (const k of ['persons', 'families', 'children', 'events']) assert.equal(b[k], a[k], k);
  assert.deepEqual(lebensdaten(nachher), lebensdaten(vorher));
});

test('JSON: Export → Wiederherstellen ergibt denselben Datenbestand', async () => {
  const vorher = (await admin.get('/api/export/json')).json;
  assert.equal((await admin.post('/api/import/json', vorher)).status, 200);
  assert.deepEqual(mengen((await admin.get('/api/export/json')).json), mengen(vorher));
});

test('Archiv: anlegen, prüfen, Daten zerstören, wiederherstellen', async () => {
  const vorher = mengen((await admin.get('/api/tree')).json);
  const info = await backup.createBackup({ dataDir: u.dir });
  const archiv = path.join(backup.backupDir(u.dir), info.name);
  assert.equal((await backup.verifyBackup(archiv)).ok, true);
  for (const p of (await admin.get('/api/tree')).json.persons.slice(0, 20)) await admin.del(`/api/persons/${p.id}`);
  await u.stopServer();
  fs.rmSync(path.join(u.dir, 'media'), { recursive: true });
  await backup.restoreBackup(archiv, u.dir);
  await u.neustart();
  admin = await u.als('admin');
  assert.deepEqual(mengen((await admin.get('/api/tree')).json), vorher);
  assert.equal((await admin.get('/media/demo-0.png')).status, 200);
});

test('Archiv: zwei Wiederherstellungen in derselben Sekunde legen jeden bisherigen Stand für sich beiseite', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-zurueck-')), now = new Date();
  try {
    const archiv = path.join(backup.backupDir(u.dir), (await backup.createBackup({ dataDir: u.dir })).name);
    fs.mkdirSync(path.join(d, 'media'));
    fs.writeFileSync(path.join(d, 'media', 'vorher.txt'), 'erster Stand');
    const a = await backup.restoreBackup(archiv, d, { now }), b = await backup.restoreBackup(archiv, d, { now });
    assert.equal(b.previous, `${a.previous}-2`);
    assert.equal(fs.readFileSync(path.join(a.previous, 'media', 'vorher.txt'), 'utf8'), 'erster Stand');
    for (const x of [d, b.previous]) assert.ok(fs.statSync(path.join(x, 'familytree.db')).size > 0 && fs.existsSync(path.join(x, 'media', 'demo-0.png')), x);
    assert.deepEqual(fs.readdirSync(d).filter(f => f.startsWith('.wiederherstellung')), []);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
