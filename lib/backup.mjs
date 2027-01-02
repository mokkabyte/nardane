// Sicherungen: konsistenter SQLite-Schnappschuss (VACUUM INTO) + Fotos als .tar.gz unter FT_DATA/backups.
// Keine Abhängigkeiten: tar (ustar/PAX) wird hier selbst geschrieben und gelesen, gzip über node:zlib.
//
// Archiv-Inhalt:  backup.json (Kennzahlen) · familytree.db · media/…
// Rotation:       die jeweils neueste Sicherung der letzten 14 Tage + der letzten 8 Wochen bleibt (pruneBackups).
//                 Sicherungen mit Anlass im Namen („…Z-vor-ersetzen.tar.gz“, „…-vor-import“, „…-vor-deploy“)
//                 zählen nicht mit und bleiben 30 Tage (die neuesten 3 immer).
// Prüfung:        verifyBackup() liest ein Archiv vollständig, prüft die Datenbank (integrity_check) und die Kennzahlen.
// Unverändert?    fingerprint() – Prüfsumme über Datenbankinhalt (ohne Sitzungen/Zeitstempel der Anmeldung) und Medien.
//
// Wiederherstellen (bewusst NICHT über HTTP – nur auf dem Server, Dienst vorher stoppen!):
//   node --disable-warning=ExperimentalWarning lib/backup.mjs restore data/backups/<Archiv>.tar.gz data
// In Docker: docker stop, derselbe Befehl in einem Container mit --volumes-from, docker start (steht unter „Backups“ in der App).
// Der bisherige Stand (DB + media/) wird dabei nach data/.<ANLASS.zurueck>-<Zeit>/ verschoben, nicht gelöscht.
// Ist die Datenbank noch in Benutzung, bricht der Befehl ab; --force nur bei beschädigter Datenbank und beendetem Server.
// Weitere Befehle: `node lib/backup.mjs create [datenordner] [--label vor-deploy]`, `list [datenordner]`,
// `verify <archiv.tar.gz>`.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { KENNUNG, KENNUNGEN, SPRACHE } from '../public/js/marke.js';
import { lt, ltn, ZONE } from './i18n.mjs';

/** Anlässe im Dateinamen und Name des beiseitegelegten Stands, in der Sprache des Protokolls (die Ansicht „Backups“ kennt beide). */
export const ANLASS = SPRACHE === 'de' ? { ersetzen: 'vor-ersetzen', import: 'vor-import', zurueck: 'vor-wiederherstellung' }
  : { ersetzen: 'before-replace', import: 'before-import', zurueck: 'before-restore' };
/** Archivname: <Kennung>-<UTC-Zeit>Z[-<Nr>][-<Anlass>].tar.gz (Anlass z. B. „vor-ersetzen“). */
export const BACKUP_RE = new RegExp(String.raw`^(?:${KENNUNGEN.join('|')})-(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})Z(?:-(\d{1,3}))?(?:-([a-z][a-z0-9-]{0,39}))?\.tar\.gz$`);
/** Einzelne Datenbank-Kopien, von Hand oder von einem Skript abgelegt: <Anlass>-<Datum>-<Zeit>.db, z. B. „vor-import-20260101-120000.db“. */
export const LEGACY_RE = /^((?:vor|before)-[a-z][a-z-]{0,35})-\d{8}-\d{6}\.db$/;
export const LABEL_RE = /^[a-z][a-z0-9-]{0,39}$/;
export const KEEP_DAILY = 14;
export const KEEP_WEEKLY = 8;
export const KEEP_LABELED_DAYS = 30;
export const KEEP_LABELED_MIN = 3;

export const backupDir = dataDir => path.join(path.resolve(dataDir), 'backups');

// ---------- tar (ustar + PAX für lange/Unicode-Namen) ----------

const BLOCK = 512;
const pad = n => Buffer.alloc((BLOCK - (n % BLOCK)) % BLOCK);

function octal(buf, off, len, num) {
  buf.write(`${Math.max(0, Math.trunc(num)).toString(8).padStart(len - 1, '0')}\0`, off, len, 'ascii');
}

/** PAX-Datensatz „<len> key=value\n“ – die Länge zählt sich selbst mit. */
function paxRecord(key, value) {
  const body = ` ${key}=${value}\n`;
  let len = Buffer.byteLength(body);
  while (String(len).length + Buffer.byteLength(body) !== len) len = String(len).length + Buffer.byteLength(body);
  return `${len}${body}`;
}

/** Teilt einen Pfad in ustar prefix (≤155) + name (≤100), sonst null. */
function splitName(name) {
  if (Buffer.byteLength(name) <= 100) return { prefix: '', name };
  for (let i = name.lastIndexOf('/'); i > 0; i = name.lastIndexOf('/', i - 1)) {
    const prefix = name.slice(0, i), rest = name.slice(i + 1);
    if (Buffer.byteLength(prefix) <= 155 && Buffer.byteLength(rest) <= 100 && rest) return { prefix, name: rest };
  }
  return null;
}

function rawHeader({ name, prefix = '', size = 0, mode = 0o644, mtime = 0, type = '0' }) {
  const b = Buffer.alloc(BLOCK);
  b.write(name, 0, 100, 'utf8');
  octal(b, 100, 8, mode);
  octal(b, 108, 8, 0); // uid
  octal(b, 116, 8, 0); // gid
  octal(b, 124, 12, size);
  octal(b, 136, 12, mtime);
  b.fill(0x20, 148, 156); // Prüfsumme zunächst Leerzeichen
  b.write(type, 156, 1, 'ascii');
  b.write('ustar\0', 257, 6, 'ascii');
  b.write('00', 263, 2, 'ascii');
  b.write(KENNUNG, 265, 32, 'ascii'); // uname
  b.write(KENNUNG, 297, 32, 'ascii'); // gname
  b.write(prefix, 345, 155, 'utf8');
  let sum = 0;
  for (const x of b) sum += x;
  b.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');
  return b;
}

/** Kopf(e) für einen Eintrag; bei langen/Unicode-Namen oder > 8 GiB vorher ein PAX-Kopf. */
export function tarHeader({ name, size = 0, mode, mtime = Date.now() / 1000, type = '0' }) {
  const split = /^[\x20-\x7e]*$/.test(name) ? splitName(name) : null;
  const big = size > 0o77777777777;
  const out = [];
  if (!split || big) {
    const recs = (split ? '' : paxRecord('path', name)) + (big ? paxRecord('size', String(size)) : '');
    const data = Buffer.from(recs, 'utf8');
    out.push(rawHeader({ name: 'PaxHeader', size: data.length, mode: 0o644, mtime, type: 'x' }), data, pad(data.length));
  }
  const n = split || { prefix: '', name: name.replace(/[^\x20-\x7e]/g, '_').slice(-100) };
  out.push(rawHeader({ ...n, size: big ? 0 : size, mode: mode ?? (type === '5' ? 0o755 : 0o644), mtime, type }));
  return Buffer.concat(out);
}

/** Liefert das tar-Archiv als Folge von Buffern. entries: { name, data } | { name, file } | { name, dir: true }. */
async function* tarChunks(entries) {
  for (const e of entries) {
    const mtime = e.mtime ?? Date.now() / 1000;
    if (e.dir) { yield tarHeader({ name: e.name.endsWith('/') ? e.name : `${e.name}/`, type: '5', mtime }); continue; }
    if (e.data) {
      yield tarHeader({ name: e.name, size: e.data.length, mtime });
      yield e.data;
      yield pad(e.data.length);
      continue;
    }
    const st = fs.statSync(e.file);
    yield tarHeader({ name: e.name, size: st.size, mtime: e.mtime ?? st.mtimeMs / 1000 });
    let written = 0;
    for await (const chunk of fs.createReadStream(e.file)) {
      if (written >= st.size) break;
      const part = written + chunk.length > st.size ? chunk.subarray(0, st.size - written) : chunk;
      written += part.length;
      yield part;
    }
    if (written < st.size) yield Buffer.alloc(st.size - written); // Datei ist geschrumpft – Größe muss stimmen
    yield pad(st.size);
  }
  yield Buffer.alloc(BLOCK * 2);
}

/** Schreibt ein .tar.gz. */
export async function writeTarGz(target, entries) {
  await pipeline(Readable.from(tarChunks(entries)), zlib.createGzip({ level: 6 }), fs.createWriteStream(target, { mode: 0o600 }));
}

/**
 * Lehnt ab, sobald das Ziel einen Schreibfehler meldet (z. B. volle Platte). Ohne diesen Zuhörer beendete das
 * „error“-Ereignis den ganzen Server, und das Warten auf „drain“ käme nie zurück.
 */
function failure(sink) {
  const p = new Promise((_, rej) => sink.once('error', rej));
  p.catch(() => {}); // wird erst beim nächsten Schreiben/Abschließen ausgewertet
  return p;
}

/**
 * Liest ein .tar.gz und ruft onEntry({ name, type, size }) für jeden Eintrag auf. onEntry gibt einen Writable
 * (für den Inhalt) oder null (überspringen) zurück. Unterstützt ustar-prefix und PAX-path.
 */
export async function readTarGz(file, onEntry) {
  let buf = Buffer.alloc(0);
  let cur = null; // { remaining, padding, sink, failed, pax }
  let paxNext = null;
  let ended = false;
  const finishEntry = async () => {
    if (cur.sink) await Promise.race([cur.failed, new Promise((res, rej) => cur.sink.end(err => (err ? rej(err) : res())))]);
    if (cur.pax) paxNext = parsePax(Buffer.concat(cur.pax));
    cur = null;
  };
  const parser = new Writable({
    async write(chunk, _enc, cb) {
      try {
        buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
        while (!ended) {
          if (cur) {
            if (cur.remaining > 0) {
              if (!buf.length) break;
              const n = Math.min(cur.remaining, buf.length);
              const part = buf.subarray(0, n);
              if (cur.pax) cur.pax.push(Buffer.from(part));
              else if (cur.sink && !cur.sink.write(part)) await Promise.race([cur.failed, new Promise(r => cur.sink.once('drain', r))]);
              cur.remaining -= n;
              buf = buf.subarray(n);
              continue;
            }
            if (buf.length < cur.padding) break;
            buf = buf.subarray(cur.padding);
            await finishEntry();
            continue;
          }
          if (buf.length < BLOCK) break;
          const h = buf.subarray(0, BLOCK);
          buf = buf.subarray(BLOCK);
          if (h.every(x => x === 0)) { ended = true; break; }
          const hd = parseHeader(h);
          const size = paxNext?.size ?? hd.size;
          const name = paxNext?.path ?? hd.name;
          paxNext = null;
          const entry = { name, type: hd.type, size, padding: (BLOCK - (size % BLOCK)) % BLOCK };
          if (hd.type === 'x') cur = { remaining: size, padding: entry.padding, pax: [] };
          else if (hd.type === 'g') cur = { remaining: size, padding: entry.padding, sink: null };
          else {
            const sink = await onEntry(entry);
            cur = { remaining: size, padding: entry.padding, sink, failed: sink ? failure(sink) : null };
          }
        }
        cb();
      } catch (e) { cb(e); }
    },
    final(cb) {
      if (cur && cur.sink) cur.sink.destroy();
      cb(cur ? new Error('Archiv ist unvollständig') : null);
    },
  });
  await pipeline(fs.createReadStream(file), zlib.createGunzip(), parser);
}

function parseHeader(h) {
  const str = (o, l) => { const s = h.subarray(o, o + l); const z = s.indexOf(0); return (z >= 0 ? s.subarray(0, z) : s).toString('utf8'); };
  const num = (o, l) => parseInt(str(o, l).trim() || '0', 8) || 0;
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : h[i];
  if (sum !== num(148, 8)) throw new Error(lt('Archiv beschädigt (Prüfsumme)'));
  const prefix = str(345, 155);
  const name = str(0, 100);
  return { name: prefix ? `${prefix}/${name}` : name, size: num(124, 12), type: str(156, 1) || '0' };
}

function parsePax(data) {
  const out = {};
  for (let i = 0; i < data.length;) {
    const sp = data.indexOf(0x20, i);
    const len = sp > i ? parseInt(data.subarray(i, sp).toString('ascii'), 10) : NaN;
    if (!(len > 0) || i + len > data.length) break;
    const kv = data.subarray(sp + 1, i + len - 1).toString('utf8'); // ohne abschließendes \n
    const eq = kv.indexOf('=');
    if (eq > 0) {
      const k = kv.slice(0, eq), v = kv.slice(eq + 1);
      if (k === 'path') out.path = v;
      else if (k === 'size') out.size = Number(v);
    }
    i += len;
  }
  return out;
}

// ---------- Sicherung anlegen ----------

/**
 * Alle regulären Dateien unter dir (relativ, sortiert); Symlinks werden nicht verfolgt. Ein nicht lesbarer Ordner bricht
 * nicht ab – sonst entfiele auch die Sicherung der Datenbank; seine Dateien zählt doBackup() als fehlend.
 */
function listFiles(dir) {
  const out = [];
  const walk = rel => {
    let items;
    try { items = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch (e) {
      if (e.code !== 'ENOENT') console.error(lt('Medienordner nicht lesbar ({error})', { error: e.code || e.message }));
      return;
    }
    for (const d of items.sort((a, b) => a.name.localeCompare(b.name))) {
      const r = rel ? `${rel}/${d.name}` : d.name;
      if (d.isDirectory()) walk(r);
      else if (d.isFile()) out.push(r);
    }
  };
  walk('');
  return out;
}

const stamp = d => d.toISOString().slice(0, 19).replace(/:/g, '-');

function uniqueName(dir, now, label = null) {
  const base = `${KENNUNG}-${stamp(now)}Z`;
  const tail = label ? `-${label}` : '';
  if (!fs.existsSync(path.join(dir, `${base}${tail}.tar.gz`))) return `${base}${tail}.tar.gz`;
  for (let i = 2; i < 1000; i++) if (!fs.existsSync(path.join(dir, `${base}-${i}${tail}.tar.gz`))) return `${base}-${i}${tail}.tar.gz`;
  throw new Error(lt('Kein freier Dateiname für die Sicherung'));
}

/** KI-Schlüssel sichern und wiederherstellen wir nur als Namen: Sonst lebte ein inzwischen widerrufener wieder auf. */
function dropKeys(file) {
  const db = new DatabaseSync(file);
  try {
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ki_keys'").get()) db.exec('UPDATE ki_keys SET hash = NULL, awake_until = NULL');
  } finally { db.close(); }
}

/** Konsistenter Schnappschuss der Datenbank (auch im WAL-Modus, ohne den Betrieb anzuhalten). */
function snapshotDb(db, dbFile, target) {
  const conn = db && typeof db.db?.prepare === 'function' ? db.db : db;
  if (conn && typeof conn.prepare === 'function') conn.prepare('VACUUM INTO ?').run(target);
  else {
    const own = new DatabaseSync(dbFile, { readOnly: true });
    try { own.prepare('VACUUM INTO ?').run(target); } finally { own.close(); }
  }
  dropKeys(target);
}

let queue = Promise.resolve(); // Sicherungen nie gleichzeitig

/**
 * Legt eine Sicherung an. opts: { dataDir, db (TreeDB oder DatabaseSync – empfohlen, sonst wird dbFile geöffnet),
 * dbFile, mediaDir, dir (Zielordner), now, label (Anlass im Namen, z. B. „vor-ersetzen“) }.
 * Rückgabe: { name, size, created_at, persons, media_files, missing_files, missing, label } – missing_files = Dateien, auf
 * die ein Medium verweist, die im Medienordner aber fehlen (missing: die ersten Namen).
 */
export function createBackup(opts) {
  const run = queue.then(() => doBackup(opts));
  queue = run.catch(() => {});
  return run;
}

async function doBackup({ dataDir, db = null, dbFile = null, mediaDir = null, dir = null, now = new Date(), label = null }) {
  if (label != null && !LABEL_RE.test(String(label))) throw new Error(lt('Ungültiger Anlass für die Sicherung: {label}', { label: String(label).slice(0, 40) }));
  const data = path.resolve(dataDir);
  const out = dir ? path.resolve(dir) : backupDir(data);
  fs.mkdirSync(out, { recursive: true, mode: 0o700 });
  const tmp = fs.mkdtempSync(path.join(out, '.tmp-'));
  try {
    const snap = path.join(tmp, 'familytree.db');
    snapshotDb(db, dbFile || path.join(data, 'familytree.db'), snap);
    const counts = {};
    let refs = null; // Dateien, auf die ein Medium verweist (null = Tabelle nicht lesbar → alle Dateien sichern)
    let used = new Map(); // davon aktuelle Medien mit eigener Datei unter media/ (keine Pfade aus fremden Importen)
    const check = new DatabaseSync(snap, { readOnly: true });
    try {
      for (const t of ['persons', 'families', 'events', 'media']) {
        try { counts[t] = check.prepare(`SELECT count(*) AS n FROM ${t}`).get().n; } catch { counts[t] = null; }
      }
      const key = f => String(f).replace(/^\.?\/+/, '').replace(/^media\//, '').normalize('NFC').toLowerCase();
      try {
        const now = check.prepare('SELECT file, thumb FROM media').all().flatMap(r => [r.file, r.thumb]).filter(Boolean).map(String);
        refs = new Set(now.map(key));
        used = new Map(now.filter(f => /^\.?\/*media\//.test(f)).map(f => [key(f), f]));
      } catch { refs = null; }
      // Auch Dateien, die für „Rückgängig“ aufbewahrt werden: gelöschte Medien im Änderungsprotokoll und einmal
      // verknüpfte Mitglieder-Uploads – sonst stellte „Rückgängig“ nach einer Wiederherstellung ein Medium ohne Datei her
      if (refs) {
        const add = f => { if (typeof f === 'string' && f) refs.add(key(f)); };
        try {
          for (const r of check.prepare(`SELECT "before", "after" FROM changes WHERE entity = 'media'`).all()) {
            for (const j of [r.before, r.after]) { try { const m = j ? JSON.parse(j) : null; add(m?.file); add(m?.thumb); } catch { /* kaputte Zeile */ } }
          }
        } catch { /* ältere Datenbank ohne Protokoll-Spalten */ }
        try { for (const r of check.prepare('SELECT file FROM uploads WHERE linked = 1').all()) add(r.file); } catch { /* ohne uploads-Tabelle */ }
        // Fotos an Vorschlägen: mitsichern; fehlen darf nur, was zu keinem offenen Vorschlag mehr gehört
        try {
          for (const r of check.prepare(`SELECT f.file, s.status FROM suggestion_files f JOIN suggestions s ON s.id = f.suggestion_id WHERE f.removed_at IS NULL`).all()) {
            add(r.file);
            if (r.status === 'open') used.set(key(r.file), r.file);
          }
        } catch { /* ohne Vorschläge */ }
      }
    } finally { check.close(); }
    const media = mediaDir ? path.resolve(mediaDir) : path.join(data, 'media');
    // Verwaiste Uploads (nie verknüpft und nicht für „Rückgängig“ aufbewahrt) nicht in jede Sicherung kopieren
    const found = listFiles(media);
    const files = refs ? found.filter(f => refs.has(f.normalize('NFC').toLowerCase())) : found;
    for (const f of found) used.delete(f.normalize('NFC').toLowerCase());
    const missing = { missing_files: used.size, missing: [...used.values()].slice(0, 10) };
    const manifest = {
      format: `${KENNUNG}-backup`, version: 1, created_at: now.toISOString(), ...(label ? { label } : {}),
      counts, media_files: files.length, ...(found.length > files.length ? { skipped_files: found.length - files.length } : {}),
      ...(used.size ? missing : {}),
    };
    const entries = [
      { name: 'backup.json', data: Buffer.from(JSON.stringify(manifest, null, 2)), mtime: now / 1000 },
      { name: 'familytree.db', file: snap, mtime: now / 1000 },
      { name: 'media/', dir: true, mtime: now / 1000 },
      ...files.map(f => ({ name: `media/${f}`, file: path.join(media, f) })),
    ];
    const name = uniqueName(out, now, label);
    const part = path.join(tmp, name);
    await writeTarGz(part, entries);
    fs.renameSync(part, path.join(out, name)); // erst fertig, dann sichtbar
    const size = fs.statSync(path.join(out, name)).size;
    return { name, size, created_at: manifest.created_at, persons: counts.persons, media_files: files.length, ...missing, label: label || null };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// ---------- Liste, Download, Rotation ----------

function parseName(name) {
  const m = BACKUP_RE.exec(name);
  if (!m) return null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
}
/** Neueste zuerst; gleiche Sekunde → höhere Nummer („-2“) ist neuer. */
const newestFirst = (a, b) => {
  const ka = BACKUP_RE.exec(a), kb = BACKUP_RE.exec(b);
  const sa = ka.slice(1, 7).join(''), sb = kb.slice(1, 7).join('');
  return sa !== sb ? sb.localeCompare(sa) : (+(kb[7] || 1)) - (+(ka[7] || 1));
};

/** Anlass einer Sicherung aus dem Namen („vor-ersetzen“ …) oder null (regelmäßige/manuelle Sicherung). */
export const labelOf = name => LEGACY_RE.exec(name)?.[1] || BACKUP_RE.exec(name)?.[8] || null;

/** Nur die Archive (.tar.gz), neueste zuerst: [{ name, size, created_at, label }]. */
function listArchives(d) {
  let names;
  try { names = fs.readdirSync(d); } catch { return []; }
  const out = [];
  for (const name of names) {
    const date = parseName(name);
    if (!date) continue;
    try {
      const st = fs.statSync(path.join(d, name));
      if (st.isFile()) out.push({ name, size: st.size, created_at: date.toISOString(), label: labelOf(name) });
    } catch { /* gerade gelöscht */ }
  }
  return out.sort((a, b) => newestFirst(a.name, b.name));
}

/**
 * Sicherungen, neueste zuerst: [{ name, size, created_at, label, type }] – Archive (type 'archive') und einzelne
 * Datenbank-Kopien (LEGACY_RE; type 'db', nur Datenbank, Zeit = Dateizeit). dataDir oder { dir }.
 */
export function listBackups(dataDir, { dir = null } = {}) {
  const d = dir ? path.resolve(dir) : backupDir(dataDir);
  const out = listArchives(d).map(b => ({ ...b, type: 'archive' }));
  let names = [];
  try { names = fs.readdirSync(d).filter(n => LEGACY_RE.test(n)); } catch { /* kein Ordner */ }
  for (const name of names) {
    try {
      const st = fs.statSync(path.join(d, name));
      if (st.isFile()) out.push({ name, size: st.size, created_at: st.mtime.toISOString(), label: labelOf(name), type: 'db' });
    } catch { /* gerade gelöscht */ }
  }
  return out.sort((a, b) => (a.created_at === b.created_at ? (a.type === 'archive' && b.type === 'archive' ? newestFirst(a.name, b.name) : 0)
    : b.created_at.localeCompare(a.created_at)));
}

/** Absoluter Pfad einer Sicherung – nur für gültige Namen (kein Pfad-Trick), sonst null. */
export function backupFile(dataDir, name, { dir = null } = {}) {
  if (typeof name !== 'string' || !(BACKUP_RE.test(name) || LEGACY_RE.test(name))) return null;
  const file = path.join(dir ? path.resolve(dir) : backupDir(dataDir), name);
  try { return fs.statSync(file).isFile() ? file : null; } catch { return null; }
}

/** Lesestrom für den Download (GET /api/backups/:name) oder null. */
export function streamBackup(dataDir, name, opts = {}) {
  const file = backupFile(dataDir, name, opts);
  return file ? fs.createReadStream(file) : null;
}

/** ISO-Woche „2026-W45“ (UTC). */
export function isoWeek(d) {
  d = d instanceof Date ? d : new Date(d);
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y = t.getUTCFullYear();
  const week = Math.ceil(((t - Date.UTC(y, 0, 1)) / 86400000 + 1) / 7);
  return `${y}-W${String(week).padStart(2, '0')}`;
}

/**
 * Welche Sicherungen bleiben? Neueste je Tag (daily Tage) + neueste je Woche (weekly Wochen). Sicherungen mit Anlass
 * („…-vor-ersetzen“) zählen dabei nicht mit; sie bleiben labeledDays Tage, die neuesten labeledMin immer.
 */
export function selectKeep(names, { daily = KEEP_DAILY, weekly = KEEP_WEEKLY, labeledDays = KEEP_LABELED_DAYS, labeledMin = KEEP_LABELED_MIN, now = Date.now() } = {}) {
  const items = names.map(n => ({ n, d: parseName(n) })).filter(x => x.d).sort((a, b) => newestFirst(a.n, b.n));
  const keep = new Set();
  const days = new Set(), weeks = new Set();
  let labeled = 0;
  for (const { n, d } of items) {
    if (labelOf(n)) {
      if (labeled++ < labeledMin || now - d.getTime() <= labeledDays * 864e5) keep.add(n);
      continue;
    }
    const day = d.toISOString().slice(0, 10);
    if (!days.has(day) && days.size < daily) { days.add(day); keep.add(n); }
    const wk = isoWeek(d);
    if (!weeks.has(wk) && weeks.size < weekly) { weeks.add(wk); keep.add(n); }
  }
  return keep;
}

/**
 * Rotation: löscht alle Archive außer selectKeep() (Einzeldatei-Sicherungen bleiben). Gibt die gelöschten Namen zurück.
 * protect: Archivnamen, die unabhängig vom Alter bleiben (die letzte Sicherung mit allen Fotos).
 */
export function pruneBackups(dataDir, { daily = KEEP_DAILY, weekly = KEEP_WEEKLY, dir = null, protect = [] } = {}) {
  const d = dir ? path.resolve(dir) : backupDir(dataDir);
  const all = listArchives(d).map(b => b.name);
  const keep = selectKeep(all, { daily, weekly });
  for (const n of protect) keep.add(n);
  const removed = [];
  for (const n of all) {
    if (keep.has(n)) continue;
    try { fs.unlinkSync(path.join(d, n)); removed.push(n); } catch { /* egal */ }
  }
  // Reste abgebrochener Läufe (älter als 1 Tag) aufräumen
  try {
    for (const t of fs.readdirSync(d)) {
      if (!t.startsWith('.tmp-')) continue;
      const p = path.join(d, t);
      if (Date.now() - fs.statSync(p).mtimeMs > 86400000) fs.rmSync(p, { recursive: true, force: true });
    }
  } catch { /* egal */ }
  return removed;
}

// ---------- Prüfung & Fingerabdruck ----------

/**
 * Probe einer Sicherung: Archiv vollständig lesen (gzip-Prüfsumme, tar-Köpfe), Datenbank auspacken und mit
 * integrity_check prüfen, Personen und Mediendateien mit backup.json vergleichen. Fotos werden nur gelesen, nicht entpackt.
 * Rückgabe: { ok: true, persons, media_files } bzw. { ok: false, error }.
 */
export async function verifyBackup(file, { tmpDir = null } = {}) {
  const work = fs.mkdtempSync(path.join(tmpDir || path.dirname(path.resolve(file)), '.tmp-probe-'));
  try {
    let hasDb = false, mediaFiles = 0;
    const manifestParts = [];
    await readTarGz(path.resolve(file), ({ name, type }) => {
      const n = name.replace(/^\.\//, '');
      const isFile = type === '0' || type === '\0' || type === '';
      if (n === 'familytree.db' && isFile) { hasDb = true; return fs.createWriteStream(path.join(work, 'familytree.db'), { mode: 0o600 }); }
      if (n === 'backup.json' && isFile) return new Writable({ write(c, _e, cb) { manifestParts.push(Buffer.from(c)); cb(); } });
      if (n.startsWith('media/') && isFile) mediaFiles++;
      return null;
    });
    if (!hasDb) return { ok: false, error: lt('Archiv enthält keine Datenbank') };
    let manifest = null;
    try { manifest = manifestParts.length ? JSON.parse(Buffer.concat(manifestParts).toString('utf8')) : null; } catch { /* ohne Kennzahlen */ }
    const check = new DatabaseSync(path.join(work, 'familytree.db'), { readOnly: true });
    let persons;
    try {
      const r = Object.values(check.prepare('PRAGMA integrity_check').get() || {})[0];
      if (r !== 'ok') return { ok: false, error: `${lt('Datenbank im Archiv ist beschädigt')} (${String(r).slice(0, 80)})` };
      persons = check.prepare('SELECT count(*) AS n FROM persons').get().n;
    } finally { check.close(); }
    const want = manifest?.counts?.persons;
    if (typeof want === 'number' && want !== persons) return { ok: false, error: lt('Personenzahl {n} statt {soll}', { n: persons, soll: want }) };
    if (typeof manifest?.media_files === 'number' && manifest.media_files !== mediaFiles) return { ok: false, error: lt('Mediendateien {n} statt {soll}', { n: mediaFiles, soll: manifest.media_files }) };
    return { ok: true, persons, media_files: mediaFiles };
  } catch (e) {
    return { ok: false, error: e?.message || String(e) };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/** Spalten, die sich bei bloßer Nutzung ändern (Anmeldung, Aktivität) – kein Grund für eine neue Sicherung. */
const VOLATILE_COLS = new Set(['last_seen_at', 'last_login_at', 'awake_until', 'last_used_at', 'last_ip', 'win_at', 'win_n']);
const VOLATILE_TABLES = new Set(['sessions', 'accesses', 'ki_seen']);

/**
 * Fingerabdruck des Datenstands: SHA-256 über alle Tabellen (ohne Sitzungen und Anmelde-Zeitstempel) und über die
 * Mediendateien (Name, Größe, Änderungszeit). Gleicher Abdruck = nichts Sicherungswürdiges geändert.
 * opts: { db (TreeDB oder DatabaseSync), dataDir, mediaDir }.
 */
export function fingerprint({ db, dataDir, mediaDir = null }) {
  const conn = db && typeof db.db?.prepare === 'function' ? db.db : db;
  const h = crypto.createHash('sha256');
  const tables = conn.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(r => r.name);
  for (const t of tables) {
    if (VOLATILE_TABLES.has(t)) continue;
    h.update(`\u0000T:${t}\u0000`);
    for (const row of conn.prepare(`SELECT * FROM "${t.replace(/"/g, '""')}"`).all()) {
      const vals = Object.entries(row).filter(([k]) => !VOLATILE_COLS.has(k)).map(([, v]) => (v instanceof Uint8Array ? Buffer.from(v).toString('base64') : v));
      h.update(JSON.stringify(vals));
      h.update('\n');
    }
  }
  const media = mediaDir ? path.resolve(mediaDir) : path.join(path.resolve(dataDir), 'media');
  h.update('\u0000M\u0000');
  for (const f of listFiles(media)) {
    try { const st = fs.statSync(path.join(media, f)); h.update(`${f}\t${st.size}\t${Math.trunc(st.mtimeMs)}\n`); } catch { /* gerade gelöscht */ }
  }
  return h.digest('hex');
}

/**
 * Ist die nächtliche Sicherung nötig? Überspringen nur, wenn der Fingerabdruck dem der letzten geprüften Sicherung
 * entspricht, dieses Archiv noch das neueste reguläre ist und aus der aktuellen Kalenderwoche stammt (so entsteht
 * mindestens eine Sicherung je Woche). status = { fp, verified, name } (Server), archives = listBackups().
 * → { skip, newest }
 */
export function planNightly({ fp, status = {}, archives = [], now = new Date() }) {
  const newest = archives.find(b => b.type !== 'db' && !b.label && BACKUP_RE.test(b.name)) || null;
  const skip = !!fp && fp === status.fp && status.verified === true && !!newest && newest.name === status.name
    && isoWeek(newest.created_at) === isoWeek(now);
  return { skip, newest };
}

// ---------- Wiederherstellen (nur lokal/CLI, nicht über HTTP) ----------

/** Erlaubte Pfade im Archiv – alles andere (absolute Pfade, „..“, Fremdes) wird abgelehnt. */
function safeEntry(name) {
  const n = name.replace(/^\.\//, '');
  if (!n || n.includes('\0') || n.includes('\\') || n.startsWith('/')) return null;
  const parts = n.split('/').filter(Boolean);
  if (parts.some(p => p === '..' || p === '.')) return null;
  if (n === 'backup.json' || n === 'familytree.db') return n;
  if (parts[0] === 'media') return parts.join('/');
  return null;
}

/**
 * Benutzt noch jemand die Datenbank? Der Wechsel weg vom WAL-Modus gelingt nur ohne andere Verbindung – ein laufender
 * Server bleibt davon ungestört. Gelingt er, stehen zugleich alle Änderungen aus der -wal-Datei in der Hauptdatei.
 */
function assertUnused(dbFile) {
  if (!fs.existsSync(dbFile)) return;
  let conn = null;
  try {
    conn = new DatabaseSync(dbFile);
    conn.exec('PRAGMA busy_timeout = 1000');
    const mode = Object.values(conn.prepare('PRAGMA journal_mode = DELETE').get() || {})[0];
    if (mode !== 'delete') throw new Error('database is locked');
  } catch (e) {
    throw new Error(/locked|busy/i.test(e.message)
      ? lt('Der Server läuft offenbar noch (Datenbank in Benutzung) – es wurde nichts geändert. Erst beenden (docker stop {dienst}), dann erneut wiederherstellen.', { dienst: KENNUNG })
      : lt('Die bisherige Datenbank ist nicht lesbar ({error}) – es wurde nichts geändert. Ist der Server beendet, mit --force trotzdem wiederherstellen; der bisherige Stand wird beiseitegelegt.', { error: e.message }));
  } finally { conn?.close(); }
}

/**
 * Neuen Ordner anlegen, bei vergebenem Namen <Name>-2, -3 …: Zwei Wiederherstellungen in derselben Sekunde dürfen sich keinen
 * teilen, sonst überschriebe die zweite den Stand, den die erste beiseitegelegt hat.
 */
function freshDir(dir) {
  for (let n = 1; ; n++) {
    const d = n > 1 ? `${dir}-${n}` : dir;
    try { fs.mkdirSync(d, { mode: 0o700 }); return d; } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
}

/**
 * Stellt eine Sicherung wieder her. Nur bei gestopptem Server – sonst Abbruch, bevor etwas geändert wird (force übergeht
 * das, z. B. bei beschädigter Datenbank).
 * Der bisherige Stand wandert nach <dataDir>/.<ANLASS.zurueck>-<Zeit>/. Rückgabe: { previous, manifest }.
 */
export async function restoreBackup(archive, dataDir, { now = new Date(), force = false } = {}) {
  const data = path.resolve(dataDir);
  const ts = stamp(now);
  fs.mkdirSync(data, { recursive: true, mode: 0o700 });
  const work = freshDir(path.join(data, `.wiederherstellung-${ts}`));
  try {
    fs.mkdirSync(path.join(work, 'media'), { mode: 0o700 });
    await readTarGz(path.resolve(archive), ({ name, type }) => {
      const rel = safeEntry(name);
      if (!rel) throw new Error(lt('Unerwarteter Eintrag im Archiv: {name}', { name: name.slice(0, 80) }));
      const target = path.join(work, rel);
      if (!target.startsWith(work + path.sep)) throw new Error(lt('Ungültiger Pfad im Archiv'));
      if (type === '5') { fs.mkdirSync(target, { recursive: true }); return null; }
      if (type !== '0' && type !== '\0' && type !== '') return null; // Links u. Ä. ignorieren
      fs.mkdirSync(path.dirname(target), { recursive: true });
      return fs.createWriteStream(target, { mode: 0o600 });
    });
    const dbFile = path.join(work, 'familytree.db');
    if (!fs.existsSync(dbFile)) throw new Error(lt('Archiv enthält keine Datenbank'));
    const check = new DatabaseSync(dbFile, { readOnly: true });
    try {
      const ok = check.prepare('PRAGMA integrity_check').get();
      if (Object.values(ok)[0] !== 'ok') throw new Error(lt('Datenbank im Archiv ist beschädigt'));
      check.prepare('SELECT count(*) FROM persons').get();
    } finally { check.close(); }
    dropKeys(dbFile); // eine ältere Version, die diese Tabelle noch nicht kennt, sichert sie unverändert mit
    let manifest = null;
    try { manifest = JSON.parse(fs.readFileSync(path.join(work, 'backup.json'), 'utf8')); } catch { /* optional */ }

    if (!force) assertUnused(path.join(data, 'familytree.db'));
    const prev = freshDir(path.join(data, `.${ANLASS.zurueck}-${ts}`));
    for (const f of ['familytree.db', 'familytree.db-wal', 'familytree.db-shm', 'media']) {
      if (fs.existsSync(path.join(data, f))) fs.renameSync(path.join(data, f), path.join(prev, f));
    }
    fs.renameSync(dbFile, path.join(data, 'familytree.db'));
    fs.renameSync(path.join(work, 'media'), path.join(data, 'media'));
    return { previous: prev, manifest };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

// ---------- Zeitplan ----------

const UHR = new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const uhrAt = ms => Object.fromEntries(UHR.formatToParts(new Date(ms)).map(x => [x.type, +x.value]));
/**
 * Nächster Zeitpunkt (ms) nach `from`, an dem es in der Zeitzone ZONE (i18n.mjs) h:m Uhr ist – ein Container läuft ohne TZ in UTC.
 */
export function naechsteUhrzeit(h, m, from = Date.now()) {
  for (let add = 0; add <= 2; add++) {
    const d = uhrAt(from + add * 864e5);
    const wall = Date.UTC(d.year, d.month - 1, d.day, h, m);
    let t = wall;
    for (let i = 0; i < 2; i++) { const b = uhrAt(t); t = wall - (Date.UTC(b.year, b.month - 1, b.day, b.hour, b.minute) - Math.floor(t / 60e3) * 60e3); }
    if (t > from) return t;
  }
  return from + 864e5;
}

// ---------- Kommandozeile ----------

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const force = process.argv.includes('--force');
  const argv = process.argv.slice(2).filter(x => x !== '--force');
  const li = argv.indexOf('--label');
  const label = li >= 0 ? argv[li + 1] : null;
  const [cmd, a, b] = argv.filter((x, i) => !(li >= 0 && (i === li || i === li + 1)));
  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const dataDir = cmd === 'restore' ? (b || process.env.FT_DATA || path.join(root, 'data')) : (a || process.env.FT_DATA || path.join(root, 'data'));
  const ergebnis = p => (p.ok ? lt('ok: {persons} Personen, {media_files} Mediendateien', p) : lt('FEHLER: {error}', p));
  const main = async () => {
    if (cmd === 'create') {
      const info = await createBackup({ dataDir, label });
      const probe = await verifyBackup(path.join(backupDir(dataDir), info.name));
      console.log([lt('Sicherung angelegt: {name} ({size} Bytes)', info), lt('Prüfung: {ergebnis}', { ergebnis: ergebnis(probe) }),
        info.missing_files && ltn(info.missing_files, 'ACHTUNG: {n} Mediendatei fehlt', 'ACHTUNG: {n} Mediendateien fehlen')].filter(Boolean).join(' – '));
      if (!probe.ok) process.exitCode = 1;
    } else if (cmd === 'list') {
      for (const x of listBackups(dataDir)) console.log(`${x.name}\t${x.size}`);
    } else if (cmd === 'verify' && a) {
      const probe = await verifyBackup(a);
      console.log(ergebnis(probe));
      if (!probe.ok) process.exitCode = 1;
    } else if (cmd === 'restore' && a) {
      const r = await restoreBackup(a, dataDir, { force });
      console.log(lt('Wiederhergestellt. Bisheriger Stand liegt in {dir}', { dir: r.previous }));
    } else {
      console.log(lt('Aufruf: node lib/backup.mjs create [Datenordner] [--label Anlass] | list [Datenordner] | verify <Archiv.tar.gz> | restore <Archiv.tar.gz> [Datenordner] [--force]'));
      process.exitCode = 2;
    }
  };
  main().catch(e => { console.error(e.message || e); process.exitCode = 1; });
}
