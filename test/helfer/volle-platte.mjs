// Echter Fehlerfall „Platte voll“: läuft in einem eigenen kleinen tmpfs (Aufruf aus test/daten.test.mjs):
//   unshare -rm sh -c 'mount -t tmpfs -o size=24m tmpfs "$1" && exec node test/helfer/volle-platte.mjs "$1"' sh <Ordner>
// Gibt die Beobachtungen als eine JSON-Zeile aus; bewertet wird im Test.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { seed, DEMO } from './seed.mjs';
import { startServer, client } from './server.mjs';
import * as backup from '../../lib/backup.mjs';
import { lt } from '../../lib/i18n.mjs';

const D = path.join(process.argv[2], 'daten');
const FUELL = path.join(process.argv[2], 'FUELL');
const sleep = ms => new Promise(r => setTimeout(r, ms));
/** Rest der Platte füllen (bis auf das letzte Byte) */
function fuellen() {
  for (const n of [1048576, 65536, 4096]) {
    const fd = fs.openSync(FUELL, 'a');
    try { for (;;) fs.writeSync(fd, Buffer.alloc(n)); } catch { /* voll */ } finally { fs.closeSync(fd); }
  }
}
const kurz = async p => { try { const r = await p; return { status: r.status, error: r.json?.error || null }; } catch (e) { return { status: 0, error: e.cause?.code || e.message }; } };
const out = {};

await seed(D, { persons: 900 });
const srv = await startServer(D);
const admin = client(srv.url), mit = client(srv.url);
await admin.login(DEMO.admin, DEMO.password);
await mit.login(DEMO.contributor, DEMO.password);
const id = (await admin.get('/api/tree')).json.persons[0].id;

// 1) Archiv ist fertig, bei der Prüfung bzw. beim Auspacken ist die Platte voll – darf keinen Prozess beenden
process.on('uncaughtException', e => { out.absturz = e.code || e.message; });
const archiv = path.join(backup.backupDir(D), (await backup.createBackup({ dataDir: D })).name);
fuellen();
const zuLang = sleep(5000).then(() => ({ ok: null, error: 'hängt' }));
out.pruefung = await Promise.race([backup.verifyBackup(archiv), zuLang]);
out.auspacken = await Promise.race([backup.restoreBackup(archiv, D).then(() => 'fertig', e => e.code || e.message), zuLang.then(r => r.error)]);

// 2) Volle Platte, Sitzung älter als eine Stunde: Lesen muss gehen, Schreiben ehrlich scheitern
fs.rmSync(FUELL, { force: true });
const db = new DatabaseSync(path.join(D, 'familytree.db'));
db.exec('PRAGMA busy_timeout = 2000');
db.prepare('UPDATE sessions SET last_seen_at = ?').run(new Date(Date.now() - 2 * 3600e3).toISOString());
db.close();
fuellen();
out.lesen = [await kurz(admin.get('/api/tree')), await kurz(admin.get('/api/me')), await kurz(mit.get('/api/tree'))].map(r => r.status);
out.schreiben = await kurz(admin.put(`/api/persons/${id}`, { notes: 'voll '.repeat(50000) }));
out.upload = await kurz(admin.call('POST', '/api/upload?name=a.jpg', Buffer.alloc(300000, 1)));
out.anmelden = await kurz(client(srv.url).post('/api/auth/login', { email: DEMO.viewer, password: DEMO.password }));
out.reste = fs.readdirSync(path.join(D, 'media')).filter(f => !f.startsWith('demo-')).length;
out.meldungen = srv.log().split(lt('Sitzung nicht speicherbar (nächster Versuch in 5 Minuten):')).length - 1;
out.log = { voll: /disk is full/.test(srv.log()), rollback: /cannot rollback/.test(srv.log()) };

// 3) Wieder Platz: alles wie vorher
fs.rmSync(FUELL, { force: true });
out.danach = [await kurz(admin.get('/api/tree')), await kurz(admin.put(`/api/persons/${id}`, { notes: 'wieder' }))].map(r => r.status);

// 4) Neustart bei voller Platte (mit abgelaufener Sitzung zum Aufräumen): Der Server muss auch dann starten
const d = new DatabaseSync(path.join(D, 'familytree.db'));
d.exec('PRAGMA busy_timeout = 2000');
d.prepare('UPDATE sessions SET expires_at = ?').run(new Date(Date.now() - 1000).toISOString());
d.close();
fuellen();
await srv.stop();
fuellen();
out.neustart = await startServer(D).then(async s => { const r = await kurz(client(s.url).get('/api/health')); await s.stop(); return r.status; }, e => String(e.message).slice(0, 400));
fs.rmSync(FUELL, { force: true });
const c = new DatabaseSync(path.join(D, 'familytree.db'), { readOnly: true });
out.integritaet = Object.values(c.prepare('PRAGMA integrity_check').get())[0];
c.close();
console.log(`ERGEBNIS ${JSON.stringify(out)}`);
