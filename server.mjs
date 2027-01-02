// Server (Node ≥ 22.13, keine externen Abhängigkeiten).
// Mehrbenutzer: Rolle (was jemand darf) + Profile (was jemand sieht), siehe docs/PERMISSIONS.md. Gefiltert wird ausschließlich hier.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { pipeline } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { TreeDB, ENTITIES, ENTITY_LABEL, REFS, ROLE_CAPS, sameVal, dbTrouble, httpError } from './lib/db.mjs';
import { importGedcom, exportGedcom, decodeGedcom, countKnown } from './lib/gedcom.mjs';
import { computeAccess, filterTree, dropPrivate, kiData, kiGrants, mediaFileName, checkOp, finishBatch, assertScopeKept, previewGrant, previewProfile, normalizeGrant, permsOf, treePerm, hiddenBehind, ANON_NAME } from './lib/scope.mjs';
import * as mail from './lib/mail.mjs';
import * as backup from './lib/backup.mjs';
import * as auth from './lib/auth.mjs';
import { calendarEntries, calendarFile } from './lib/calendar.mjs';
import { DEMO, createDemo } from './lib/demo.mjs';
import { buildShell } from './lib/offline.mjs';
import { tr, trn, lt, ltn, langOf, mailLang, localizeParams, ZONE } from './lib/i18n.mjs';
import { isLang, localeOf, N_ } from './public/js/i18n.js';
import { NAME, KENNUNG, KENNUNGEN, mitName } from './public/js/marke.js';
import { normalizeDate } from './public/js/dates.js';

process.umask(0o077); // Datenbank, Fotos und neue Ordner gehen auf dem Rechner niemanden sonst etwas an
const ROOT = path.dirname(fileURLToPath(import.meta.url));
// npm run demo: Schalter statt „FT_DEMO=1 node …“, denn das versteht die Windows-Eingabeaufforderung nicht
if (process.argv.includes('--demo')) { process.env.FT_DEMO = '1'; process.env.FT_DATA ||= path.join(ROOT, '.tmp', 'demo'); }
const PUBLIC = path.join(ROOT, 'public');
const DATA = path.resolve(process.env.FT_DATA || path.join(ROOT, 'data'));
const MEDIA = path.join(DATA, 'media');
const PORT = +(process.env.PORT || 5195);
const HOST = process.env.HOST || '127.0.0.1';
const ALLOWED_HOSTS = new Set((process.env.FT_ALLOWED_HOSTS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean));
const flag = v => /^(1|true|yes|ja|on)$/i.test(String(v || '').trim());
const SECURE_COOKIE = flag(process.env.FT_SECURE_COOKIE);
const TRUST_PROXY = String(process.env.FT_TRUST_PROXY || '').trim(); // Adressen/Netze der Reverse Proxys
const APP_URL = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
const off = v => /^(0|false|no|nein|off|aus)$/i.test(String(v || '').trim());
const BACKUPS = !off(process.env.FT_BACKUPS);
const DIGEST = !off(process.env.FT_DIGEST); // Familienbrief/Admin-Zusammenfassung (stündliche Prüfung)
/** KI-Zugang (lib/ki.mjs): '' = aus, 'https' = nur verschlüsselt oder vom selben Rechner, 'http' = zusätzlich unverschlüsselt aus privaten Netzen. */
const MCP = /^http$/i.test(String(process.env.FT_MCP || '').trim()) ? 'http' : flag(process.env.FT_MCP) || /^https$/i.test(String(process.env.FT_MCP || '').trim()) ? 'https' : '';
const APP_VERSION = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version || ''; } catch { return ''; } })();
const TEST_HOOKS = flag(process.env.FT_TEST_HOOKS); // nur Tests: POST /api/backups/nightly löst die Nachtsicherung aus, …/hourly den stündlichen Lauf
const BOOT = crypto.randomBytes(4).toString('hex'); // Kennung dieses Prozesses (Datenstand beginnt nach Neustart wieder bei 0)
let shuttingDown = false; // SIGTERM/SIGINT: keine neuen Sicherungen mehr, laufende abwarten
const JSON_LIMIT = 10 * 1024 * 1024; // normale API-Anfragen
const FILE_LIMIT = 200 * 1024 * 1024; // Uploads (Admin), Importe
const mb = (v, def) => (Number(v) > 0 ? Number(v) : def) * 1024 * 1024;
const MEMBER_FILE_LIMIT = mb(process.env.FT_MEMBER_UPLOAD_MB, 50); // je Datei für Mitglieder
const MEMBER_QUOTA = mb(process.env.FT_MEMBER_QUOTA_MB, 2048); // Uploads je Mitglied insgesamt
const MAX_PARALLEL_UPLOADS = 2; // je Benutzer
const MAX_LOOSE_UPLOADS = 300; // je Mitglied noch nirgends zugeordnete Dateien (das Kontingent zählt nur Bytes, nicht Millionen winziger Dateien)
const DENIED = N_('Diese Änderung ist nicht möglich.');

/** Adresse aus der Umgebung: leer = Voreinstellung, 0 = abgeschaltet (''), Unsinn = Abbruch. teile = was darin vorkommen muss. */
function dienst(name, vorgabe, teile = []) {
  const url = (process.env[name] || '').trim();
  if (!url || off(url)) return url ? '' : vorgabe;
  if (/^https?:\/\/[^/\s]+\/\S*$/i.test(url) && teile.every(x => url.includes(x))) return url;
  console.error(lt('{name} ist keine gültige Adresse: {url}', { name, url }));
  process.exit(1);
}
/** Karte und Koordinatensuche: ruft der Browser auf (views/places.js, bekommt die Adressen über /api/me). Wechseln und Abschalten geht ohne neue Version. */
const MAP = {
  tiles: dienst('FT_TILE_URL', 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', ['{z}', '{x}', '{y}']),
  attribution: (process.env.FT_TILE_ATTRIBUTION || '').trim(), // leer = Mitwirkende von OpenStreetMap
  geocoder: dienst('FT_GEOCODER_URL', 'https://nominatim.openstreetmap.org/search'),
};

if (APP_URL && !/^https?:\/\/[^/\s]+(\/[^\s]*)?$/i.test(APP_URL)) {
  console.error(lt('APP_URL ist keine gültige Adresse: {url}', { url: APP_URL }));
  process.exit(1);
}
try {
  auth.configure({ secureCookie: SECURE_COOKIE, trustProxy: TRUST_PROXY, appUrl: APP_URL });
} catch (e) {
  console.error(lt(e.message, e.params));
  process.exit(1);
}
if (flag(TRUST_PROXY)) {
  console.log(lt('Hinweis: FT_TRUST_PROXY=1 vertraut nur einem Proxy auf diesem Rechner (127.0.0.1/::1). Für einen Reverse Proxy im Netz dessen Adresse angeben, z. B. FT_TRUST_PROXY=192.0.2.10.'));
}

if (MCP === 'http') console.warn(lt('Achtung: FT_MCP=http nimmt den KI-Zugang aus dem eigenen Netz auch unverschlüsselt an. Jedes Gerät dort kann den Schlüssel und die Antworten mitlesen. Besser ist ein Reverse Proxy mit https und FT_MCP=1.'));
else if (!MCP && process.env.FT_MCP && !off(process.env.FT_MCP)) console.warn(lt('FT_MCP kennt nur 1 oder http. Der KI-Zugang bleibt aus.'));

// Ohne Schreibrecht verständlich abbrechen (typisch: eingehängter Ordner gehört einem anderen Benutzer als dem im Container)
const DB_FILE = path.join(DATA, 'familytree.db');
try {
  fs.mkdirSync(MEDIA, { recursive: true });
  for (const p of [DATA, MEDIA, DB_FILE]) if (p !== DB_FILE || fs.existsSync(p)) fs.accessSync(p, fs.constants.W_OK);
} catch (e) {
  const id = process.getuid ? `${process.getuid()}:${process.getgid()}` : '';
  console.error(lt('In den Datenordner {dir} lässt sich nicht schreiben ({error}). Er muss dem Benutzer gehören, unter dem der Server läuft ({id}), zum Beispiel: chown -R {id} <Ordner>', { dir: DATA, error: e.code || e.message, id }));
  process.exit(1);
}
const db = new TreeDB(DB_FILE);
/** Demo mit erfundenen Daten (lib/demo.mjs)? Dann zeigt die Anmeldeseite die Zugänge, und E-Mails gehen nicht hinaus. */
const isDemo = () => db.demo && !!db.userByEmail(DEMO.admin);
let setupCode = ''; // solange es keinen Benutzer gibt, siehe bootstrapAdmin()
for (const n of db.notices || []) console.warn(lt('Hinweis: {text}', { text: n })); // z. B. Benutzer, deren Rechte die Migration geändert hat
await bootstrapAdmin();
if (isDemo()) for (const k of ['SMTP_HOST', 'MAIL_TRANSPORT']) delete process.env[k];
else if (flag(process.env.FT_DEMO)) console.warn(lt('FT_DEMO wird nicht beachtet: Im Datenordner stehen schon Daten. Für die Demo einen leeren Ordner verwenden.'));

// ---------- Erweiterungsmodule (Vorschläge, Familienbrief) ----------
// Geschützt geladen: fehlt ein Modul oder scheitert es beim Laden/Einrichten, läuft der Server ohne diese Funktion
// weiter (Endpunkte antworten 404). FT_MODULE_DIR (nur für Tests): anderer Ordner für suggestions.mjs/digest.mjs.
const MODULE_DIR = process.env.FT_MODULE_DIR ? path.resolve(process.env.FT_MODULE_DIR) : path.join(ROOT, 'lib');
async function loadModule(file, init) {
  const p = path.join(MODULE_DIR, file);
  let m;
  try {
    m = await import(pathToFileURL(p).href);
  } catch (e) {
    if (e?.code === 'ERR_MODULE_NOT_FOUND' && String(e.message).includes(p)) console.log(lt('Hinweis: {file} fehlt – Funktion abgeschaltet.', { file }));
    else console.error(lt('Modul {file} konnte nicht geladen werden – Funktion abgeschaltet:', { file }), e);
    return null;
  }
  try {
    await m[init]?.(db);
  } catch (e) {
    console.error(lt('{file}: {init} fehlgeschlagen – Funktion abgeschaltet:', { file, init }), e);
    return null;
  }
  return m;
}
const mods = {
  suggestions: await loadModule('suggestions.mjs', 'initSuggestions'),
  digest: await loadModule('digest.mjs', 'initDigest'),
};
const ki = MCP ? (await import('./lib/ki.mjs')).createKi({
  db, mode: MCP, version: APP_VERSION, appUrl: APP_URL, view, filtered, send, readBody, viaHttps, cleanName, needPassword,
  log: (kind, o) => { if (kind !== 'ki_denied' || o.keyId || !tooOften(kind, 100)) db.logAccess(kind, o); }, mutate: (user, ops, o) => mutate({ user }, ops, { ...o, batch: true }),
  suggested: id => mods.suggestions?.kiSuggestions(id) ?? 0,
  suggest: (user, body) => mods.suggestions.kiSuggestion({ db, httpError, filtered, allData, appUrl: APP_URL, mailOk, treeName }, user, body),
  switchedOn: (key, by) => adminMail(N_('KI-Zugang eingeschaltet – {tree}'), lang => [tr(lang, '{who} hat den KI-Schlüssel „{key}“ bis {time} eingeschaltet.', { who: by.name || by.email, key: key.name, time: zeit(key.awake_until, lang) }),
    key.can_change ? tr(lang, 'Ein KI-Programm mit diesem Schlüssel kann im Stammbaum nachsehen und etwas ändern. Jede Änderung steht im Änderungsprotokoll. Rückgängig machen lässt sie sich, solange danach niemand dieselben Einträge geändert hat.') : tr(lang, 'Ein KI-Programm mit diesem Schlüssel kann im Stammbaum nachsehen.')]),
  test: TEST_HOOKS && process.env.FT_KI_LIMITS ? JSON.parse(process.env.FT_KI_LIMITS) : {},
}) : null;

/**
 * Erster Admin: per FT_ADMIN_EMAIL/FT_ADMIN_PASSWORD, sonst per Einrichtungsdialog im Browser.
 * Den darf nur abschließen, wer den Einrichtungscode aus dem Protokoll kennt (setupApi). Er gilt bis zur Einrichtung,
 * höchstens bis zum nächsten Start. FT_DEMO=1 füllt stattdessen einen leeren Bestand.
 */
async function bootstrapAdmin() {
  if (db.countUsers()) return;
  if (flag(process.env.FT_DEMO) && !db.all().persons.length) {
    const n = createDemo(db, DATA, await auth.hashPassword(DEMO.password));
    console.log(lt('Demo angelegt: {n} erfundene Personen. Die Zugänge stehen auf der Anmeldeseite.', { n }));
    return;
  }
  const email = process.env.FT_ADMIN_EMAIL, pw = process.env.FT_ADMIN_PASSWORD;
  if (email && pw) {
    try {
      const e = auth.checkEmail(email);
      const name = cleanName(process.env.FT_ADMIN_NAME) || 'Administrator';
      auth.checkPassword(pw, { email: e, name, admin: true });
      const u = db.createUser({ email: e, name, role: 'admin', status: 'active', password_hash: await auth.hashPassword(pw) });
      db.tx(() => db.logRaw('create', 'users', `Administrator angelegt: ${name}`), { userId: u.id });
      console.log(lt('Erster Administrator angelegt: {email}', { email: e }));
      return;
    } catch (err) {
      console.error(lt('FT_ADMIN_EMAIL/FT_ADMIN_PASSWORD ungültig: {error}', { error: lt(err.message, err.params) }));
      process.exit(1);
    }
  }
  const zeichen = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // ohne leicht Verwechselbares
  setupCode = Array.from({ length: 12 }, (_, i) => (i && i % 4 === 0 ? '-' : '') + zeichen[crypto.randomInt(zeichen.length)]).join('');
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.heic': 'image/heic',
  '.pdf': 'application/pdf', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.mp4': 'video/mp4', '.mov': 'video/quicktime',
  '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8', '.ged': 'text/plain; charset=utf-8',
};
/** Medien, die der Browser gefahrlos direkt anzeigt; alles andere (HTML, SVG, Skripte …) nur als Download in einer Sandbox. */
const INLINE_MEDIA = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.heic', '.pdf', '.mp3', '.m4a', '.mp4', '.mov', '.txt']);
/** Gegen Clickjacking, MIME-Sniffing und Adress-Weitergabe an fremde Seiten – für alle Antworten. */
const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Content-Security-Policy': "frame-ancestors 'self'",
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

/**
 * Zweites Netz gegen eingeschleuste Skripte: nur eigene Dateien, das eine Inline-Skript der Startseite (Prüfsumme beim
 * Start aus der ausgelieferten Startseite) und, mit Karte, Leaflet. Bilder, Stile, Verbindungen und Rahmen bleiben
 * bewusst offen (Druck, PDF und Karte auf iPhone/Safari, wechselbarer Kartendienst). Gilt nur für index.html; Druckrahmen (srcdoc) erben sie.
 */
const INDEX_FILE = path.join(PUBLIC, 'index.html');
const MANIFEST_FILE = path.join(PUBLIC, 'manifest.webmanifest');
/**
 * Programmdateien unter einem Pfad je Version (/v1.2.3/js/…): So mischt eine beim Update noch offene Seite nie alte und
 * neue Module. Holt sie danach eine Ansicht unter ihrem alten Pfad, bekommt sie STALE_VIEW und lädt sich einmal neu.
 */
const INDEX_HTML = mitName(fs.readFileSync(INDEX_FILE, 'utf8')).replace(/(["'])\/js\//g, `$1/v${APP_VERSION}/js/`);
const MANIFEST = mitName(fs.readFileSync(MANIFEST_FILE, 'utf8'));
const etagOf = text => `W/"${crypto.createHash('sha256').update(text).digest('hex').slice(0, 20)}"`;
const PAGE_CSP = (() => {
  const inline = [...INDEX_HTML.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map(m => `'sha256-${crypto.createHash('sha256').update(m[1]).digest('base64')}'`);
  return ["script-src 'self'", ...inline, ...(MAP.tiles ? ['https://unpkg.com/leaflet@1.9.4/'] : [])].join(' ')
    + "; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'";
})();
const VERSIONED = /^\/v([\w.-]+)(\/js\/.+)$/;
/** Nachgeladene Module einer älteren Seite (Pfad ohne oder mit anderer Version). */
const isStaleModule = p => /^\/(v[\w.-]+\/)?js\/(views\/[\w-]+|suggest)\.js$/.test(p) && VERSIONED.exec(p)?.[1] !== APP_VERSION;
// Offenes Getipptes liegt in der Warteschlange der Seite (localStorage) und wird nach dem Neuladen nachgesendet.
// Höchstens ein Neuladen je Minute, sonst ein Hinweis – nie eine Endlosschleife.
const STALE_VIEW = Buffer.from(`const T = { de: ['Neue Version', 'Bitte schließe die App einmal und öffne sie neu.'], en: ['New version', 'Please close the app once and open it again.'], tr: ['Yeni sürüm', 'Lütfen uygulamayı bir kez kapatıp yeniden açın.'] };
function neu(el) {
  let last = 0;
  try { last = +sessionStorage.getItem('ft.neu') || 0; sessionStorage.setItem('ft.neu', String(Date.now())); } catch { /* egal */ }
  if (Date.now() - last > 60000) { location.reload(); return; }
  const [h, p] = T[document.documentElement.lang] || T.de;
  if (el?.innerHTML != null) el.innerHTML = '<div class="empty"><h3>' + h + '</h3><p>' + p + '</p></div>';
}
export default { render: neu };
export const canSuggest = () => true, openSuggest = () => neu(), openMedia = () => neu();
`);
/** Beim Start aufbereiteten Text ausliefern; immer nachfragen, unverändert → 304. */
function serveText(req, res, text, headers) {
  const etag = etagOf(text);
  const h = { 'Cache-Control': 'no-cache', ETag: etag, Vary: 'Accept-Encoding', ...SEC_HEADERS, ...headers };
  if (etagMatch(req.headers['if-none-match'], etag)) { const { 'Content-Type': _t, ...rest } = h; res.writeHead(304, rest); return res.end(); }
  return send(res, 200, req.method === 'HEAD' ? '' : text, h);
}
/** Startseite (auch für alle „Seiten“-Adressen) und Manifest, beide mit eingesetztem Namen (marke.js). */
const serveIndex = (req, res) => serveText(req, res, INDEX_HTML, { 'Content-Type': MIME['.html'], 'Content-Security-Policy': PAGE_CSP });
const serveManifest = (req, res) => serveText(req, res, MANIFEST, { 'Content-Type': MIME['.webmanifest'] });

// ---------- Kompression & Zwischenspeicher ----------

const COMPRESS_MIN = 1024; // kleinere Antworten lohnen nicht
const COMPRESS_FILE_MAX = 4 * 1024 * 1024; // größere statische Dateien unkomprimiert (Speicher)
const COMPRESSIBLE = /^(text\/|application\/(json|javascript|manifest\+json|xml)|image\/svg\+xml)/i;
/** Kodierung laut Accept-Encoding: 'br' (bevorzugt), 'gzip' oder null. */
function pickEncoding(req) {
  const h = String(req?.headers?.['accept-encoding'] || '').toLowerCase();
  if (!h) return null;
  const q = {};
  for (const part of h.split(',')) {
    const [name, ...ps] = part.trim().split(';');
    const qp = ps.map(s => s.trim()).find(s => s.startsWith('q='));
    if (name) q[name.trim()] = qp ? Number(qp.slice(2)) || 0 : 1;
  }
  const ok = n => (n in q ? q[n] > 0 : (q['*'] ?? 0) > 0);
  return ok('br') ? 'br' : ok('gzip') ? 'gzip' : null;
}
/**
 * Brotli bzw. gzip. Dynamische Antworten mit Qualität 4 (schnell, ~88 % kleiner bei JSON); statische Dateien werden nur
 * einmal komprimiert und zwischengespeichert – dort lohnt Qualität 11 (JS/CSS rund 14 % kleiner als mit 4).
 */
function compress(buf, enc, quality = 4) {
  return enc === 'br'
    ? zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: quality, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } })
    : zlib.gzipSync(buf, { level: quality >= 9 ? 9 : 6 });
}
/** Passt If-None-Match (Liste, „*“, schwache Vergleiche) auf das ETag? */
function etagMatch(header, etag) {
  if (!header || !etag) return false;
  const bare = s => s.trim().replace(/^W\//, '');
  return String(header).split(',').some(x => x.trim() === '*' || bare(x) === bare(etag));
}
// Statische Dateien komprimiert im Speicher (Schlüssel: Pfad, Größe, Änderungszeit, Kodierung)
const fileCache = new Map();
let fileCacheBytes = 0;
const FILE_CACHE_MAX = 48 * 1024 * 1024;

// ---------- Helpers ----------

// Sprache: res.ftLang (je Anfrage aus X-FT-Lang/Konto/Accept-Language). Texte an den Client sind deutsche Schlüssel:
// { error } übersetzt send() selbst (Platzhalter aus errorParams), Text-Antworten und andere Felder per tr(res.ftLang, …).
// Konsolen-/Log-Texte und das Änderungsprotokoll bleiben deutsch.
// Ab 1 KB wird komprimiert (Brotli/gzip laut Accept-Encoding), außer bei HEAD oder schon gesetztem Content-Encoding.
function send(res, status, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body) || typeof body === 'string';
  // Fehlermeldungen in der Sprache der Anfrage (deutscher Text = Schlüssel, Platzhalter aus errorParams)
  if (!isBuf && body && typeof body.error === 'string') {
    const { errorParams, ...rest } = body;
    const lang = res.ftLang || 'de';
    body = { ...rest, error: tr(lang, body.error, localizeParams(lang, errorParams)) };
  }
  const h = { 'Content-Type': isBuf ? 'text/plain; charset=utf-8' : 'application/json', 'Cache-Control': 'no-store', ...SEC_HEADERS, ...headers };
  let data = isBuf ? body : JSON.stringify(body);
  if (COMPRESSIBLE.test(String(h['Content-Type'])) && !h['Content-Encoding'] && status !== 204 && status !== 304) {
    h.Vary = 'Accept-Encoding';
    const enc = res.req?.method === 'HEAD' ? null : pickEncoding(res.req);
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    if (enc && buf.length >= COMPRESS_MIN) {
      data = compress(buf, enc);
      h['Content-Encoding'] = enc;
    }
  }
  res.writeHead(status, h);
  res.end(data);
}

function readBody(req, limit = FILE_LIMIT) {
  return new Promise((resolve, reject) => {
    // Zu groß: Rest verwerfen statt Verbindung zu kappen, damit der Client die 413 noch erhält
    if (+req.headers['content-length'] > limit) { req.resume(); return reject(httpError(413, 'Datei zu groß')); }
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      if (size > limit) return;
      size += c.length;
      if (size > limit) { chunks.length = 0; reject(httpError(413, 'Datei zu groß')); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJSON(req, limit = JSON_LIMIT) {
  const buf = await readBody(req, limit);
  if (!buf.length) return {};
  let v;
  try { v = JSON.parse(buf.toString('utf8')); } catch { throw httpError(400, 'Ungültiges JSON'); }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw httpError(400, 'Ungültiges JSON');
  return v;
}

/**
 * Upload direkt in eine Datei schreiben (nie als Ganzes im Speicher). Über `limit` → 413, die Datei wird entfernt
 * und der Rest der Anfrage verworfen (statt die Verbindung zu kappen), damit der Client die Antwort noch erhält.
 */
function receiveFile(req, dest, limit) {
  return new Promise((resolve, reject) => {
    if (+req.headers['content-length'] > limit) { req.resume(); return reject(httpError(413, 'Datei zu groß')); }
    const out = fs.createWriteStream(dest, { flags: 'wx' });
    let size = 0, done = false;
    const finish = (err, val) => {
      if (done) return;
      done = true;
      if (!err) return resolve(val);
      req.unpipe(out);
      req.resume();
      out.destroy();
      fs.rm(dest, { force: true }, () => reject(err));
    };
    req.on('data', c => { size += c.length; if (size > limit) finish(httpError(413, 'Datei zu groß')); });
    req.on('error', () => finish(httpError(400, 'Upload abgebrochen')));
    req.on('close', () => { if (!req.complete) finish(httpError(400, 'Upload abgebrochen')); });
    out.on('error', e => finish(e));
    out.on('finish', () => finish(null, size));
    req.pipe(out);
  });
}

/**
 * Datei ausliefern: ETag (W/"Größe-Zeit") + Last-Modified → 304 bei unveränderter Datei, Byte-Bereiche, Text/JS/CSS/SVG
 * ab 1 KB komprimiert (aus dem Zwischenspeicher). cache: einen Tag im Browser (Medien), immutable: ein Jahr.
 */
function serveFile(req, res, file, { cache = false, immutable = false, headers = {} } = {}) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, tr(res.ftLang, 'Nicht gefunden'));
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    const etag = `W/"${st.size.toString(16)}-${Math.trunc(st.mtimeMs).toString(16)}"`;
    const compressible = COMPRESSIBLE.test(type);
    const h = {
      'Content-Type': type,
      'Cache-Control': immutable ? 'private, max-age=31536000, immutable' : cache ? 'private, max-age=86400' : 'no-cache',
      'Accept-Ranges': 'bytes',
      ETag: etag, 'Last-Modified': st.mtime.toUTCString(),
      ...(compressible ? { Vary: 'Accept-Encoding' } : {}),
      ...SEC_HEADERS, ...headers,
    };
    // Bedingte Anfrage: unverändert → 304 ohne Inhalt (If-None-Match hat Vorrang vor If-Modified-Since)
    const inm = req.headers['if-none-match'], ims = Date.parse(req.headers['if-modified-since'] || '');
    if (inm ? etagMatch(inm, etag) : !Number.isNaN(ims) && Math.trunc(st.mtimeMs / 1000) <= Math.trunc(ims / 1000)) {
      const { 'Content-Type': _t, 'Accept-Ranges': _r, ...rest } = h;
      res.writeHead(304, rest);
      return res.end();
    }
    const range = req.headers.range;
    const enc = compressible && !range && req.method !== 'HEAD' && st.size >= COMPRESS_MIN && st.size <= COMPRESS_FILE_MAX ? pickEncoding(req) : null;
    if (enc) {
      const key = `${file}|${st.size}|${st.mtimeMs}|${enc}`;
      let buf = fileCache.get(key);
      if (!buf) {
        let raw;
        try { raw = fs.readFileSync(file); } catch { return send(res, 404, tr(res.ftLang, 'Nicht gefunden')); }
        buf = compress(raw, enc, cache ? 4 : 11); // Stufe 11 nur für eigene Dateien: Bei 4 MB hochgeladenem Text stünde der Server bis zu 10 s
        if (fileCacheBytes + buf.length > FILE_CACHE_MAX) { fileCache.clear(); fileCacheBytes = 0; }
        fileCache.set(key, buf);
        fileCacheBytes += buf.length;
      }
      if (res.destroyed || res.writableEnded) return;
      res.writeHead(200, { ...h, 'Content-Encoding': enc, 'Content-Length': buf.length });
      return res.end(buf);
    }
    // Byte-Bereiche (Safari/iOS spielt Videos nur damit ab)
    let status = 200, start = 0, end = st.size - 1;
    const m = /^bytes=(\d*)-(\d*)$/.exec(range || '');
    if (m && (m[1] || m[2])) {
      if (m[1]) { start = +m[1]; if (m[2]) end = Math.min(+m[2], st.size - 1); } else start = Math.max(st.size - +m[2], 0);
      if (start > end) return send(res, 416, tr(res.ftLang, 'Bereich ungültig'), { 'Content-Range': `bytes */${st.size}` });
      status = 206;
      h['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
    }
    h['Content-Length'] = st.size ? end - start + 1 : 0;
    if (req.method === 'HEAD' || !st.size) { res.writeHead(status, h); return res.end(); }
    fs.open(file, 'r', (err2, fd) => {
      if (err2) return send(res, err2.code === 'ENOENT' ? 404 : 500, err2.code === 'ENOENT' ? tr(res.ftLang, 'Nicht gefunden') : tr(res.ftLang, 'Datei nicht lesbar'));
      // Besucher hat inzwischen abgebrochen: pipeline() auf eine geschlossene Antwort wirft synchron
      // (ERR_STREAM_UNABLE_TO_PIPE) und brächte in diesem Rückruf den ganzen Server zum Absturz
      if (res.destroyed || res.writableEnded) return fs.close(fd, () => {});
      res.writeHead(status, h);
      // pipeline schließt die Datei auch bei Fehlern und abgebrochenen Downloads (sonst Dateihandle-Leck)
      try {
        pipeline(fs.createReadStream(file, { fd, start, end }), res, () => {});
      } catch {
        fs.close(fd, () => {});
        res.destroy();
      }
    });
  });
}

const safeJoin = (base, rel) => {
  let dec;
  try { dec = decodeURIComponent(rel); } catch { return null; }
  if (dec.includes('\0')) return null;
  const p = path.resolve(base, '.' + path.sep + dec);
  return p.startsWith(base + path.sep) || p === base ? p : null;
};

const sleep = ms => new Promise(r => setTimeout(r, ms));
function cleanName(s) { return String(s ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 100); }
const cleanMessage = s => String(s ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, 2000);
const treeName = () => db.settings().tree_name || NAME;
/** Dateiname ohne unzulässige Zeichen (Umlaute, ı, ş, arabische Schrift bleiben – filename* ist UTF-8) */
const fileName = s => String(s || '').replace(/[/\\:*?"<>|\u0000-\u001f\u007f]/g, '').replace(/^[.\s]+/, '').trim() || NAME;
const attachment = name => `attachment; filename*=UTF-8''${encodeURIComponent(name)}`;

/** Öffentliche Adresse für Links in Mails: APP_URL, sonst die aufgerufene Adresse. */
function baseUrl(req) {
  return APP_URL || `${auth.isHttps(req) ? 'https' : 'http'}://${req.headers.host || `127.0.0.1:${PORT}`}`;
}
/** Für unangemeldete Anfragen (Passwort vergessen) nur vertrauenswürdige Adressen – sonst Link-Fälschung per Host-Header. */
function trustedBaseUrl(req) {
  if (APP_URL) return APP_URL;
  // „localhost“ nur, wenn die Anfrage auch vom eigenen Rechner kommt: Den Host-Namen darf jeder behaupten, und der Link führte sonst ins Leere
  return auth.isLocalRequest(req) || ALLOWED_HOSTS.has(auth.hostOf(req)) ? baseUrl(req) : null;
}

// Mail-Modul tolerant ansprechen (Vertrag: mailConfigured/inviteMail({to…}); Umsetzung: mailEnabled/{email…})
function mailOk() {
  try { return !!(mail.mailConfigured || mail.mailEnabled)?.(); } catch { return false; }
}
/** Kommt ein angeforderter Passwort- oder Anmeldelink an? Nicht bei gestörtem Versand und nicht ohne verlässliche eigene Adresse. */
const mailsLinks = req => mailOk() && !mail.mailDown() && !!trustedBaseUrl(req);
async function deliver(build, args) {
  const m = build({ ...args, to: args.email });
  await mail.sendMail({ to: args.email, ...m });
}

// ---------- Benutzer & Zugriff ----------

const ipGuard = new auth.Throttle({ free: 10, max: 15 * 60e3 }); // Login-Fehlversuche je IP
// Je Konto UND IP: Fehlversuche von anderswo sperren den richtigen Inhaber nicht aus (nur jemand, der Konto + IP teilt)
const accountGuard = new auth.Throttle({ free: 4, max: 15 * 60e3 });
// Je Konto über alle Adressen (verteiltes Raten). Ein Fremder kann sie dauernd auslösen, deshalb gilt sie nicht für Geräte, auf denen
// das Konto schon angemeldet war (auth.knownDevice); alle anderen melden sich solange mit dem Link aus der E-Mail an
const accountAll = new auth.Throttle({ free: 20, max: 60e3 });
const accKey = (email, ip) => `${email}|${ip}`;
/**
 * Reverse Proxy ohne FT_TRUST_PROXY: Alle Besucher teilen sich dessen Adresse und damit die Bremsen, ein Fremder sperrt mit wenigen
 * falschen Passwörtern alle aus. Deshalb einmal je Start und Adresse ins Protokoll (höchstens fünf, die Kopfzeile kann jeder schicken).
 */
const proxyHints = new Set();
function hintProxy(req) {
  if (proxyHints.size >= 5 || !(req.headers['x-forwarded-for'] || req.headers['x-real-ip']) || auth.fromTrustedProxy(req)) return;
  const ip = auth.clientIp(req);
  if (!ip || proxyHints.has(ip)) return;
  proxyHints.add(ip);
  console.warn(lt('Hinweis: Anfragen von {ip} nennen einen anderen Besucher (X-Forwarded-For). Ist {ip} dein Reverse Proxy, setze FT_TRUST_PROXY auf diese Adresse oder ihr Netz. Sonst hält die App alle Besucher für einen, und wenige falsche Passwörter sperren alle aus.', { ip }));
}
const tokenGuard = new auth.Throttle({ free: 10, max: 10 * 60e3 }); // ungültige Einladungs-/Reset-Links je IP
const forgotGuard = new auth.Throttle({ free: 5, max: 60 * 60e3 }); // „Passwort vergessen“ je IP
const inflight = new Map(); // gleichzeitige Login-Versuche je IP/Konto (parallele Anfragen umgehen sonst die Bremse)
const resetMails = auth.mailPause(); // Abstand der Mails je Adresse
const uploading = new Map(); // Benutzer → Anzahl laufender Uploads

/** Gespeicherter Medienpfad → absoluter Pfad unter media/ (oder null bei Ausbruchsversuch). */
function mediaPath(rel) {
  const n = String(rel || '').replace(/^\.?\/+/, '').replace(/^media\//, '');
  if (!n || n.includes('\0')) return null;
  const p = path.resolve(MEDIA, n);
  return p.startsWith(MEDIA + path.sep) ? p : null;
}
/** Wird die Datei von einem Medium verwendet? Verglichen wird der aufgelöste Pfad („media/x/../a.jpg“ = „media/a.jpg“, Groß-/Kleinschreibung egal). */
function fileReferenced(rel) {
  const key = f => mediaPath(f)?.normalize('NFC').toLowerCase();
  const k = key(rel);
  return !!k && allData().media.some(m => [m.file, m.thumb].some(f => f && key(f) === k));
}
/** Belegter Upload-Speicher eines Mitglieds: Dateien seiner Medien + alle eigenen Uploads (Vermerk in der DB). */
function uploadedBytes(uid) {
  const files = new Set();
  for (const m of allData().media) if (m.created_by === uid) for (const f of [m.file, m.thumb]) if (f) files.add(mediaPath(f));
  for (const u of db.uploadsOf(uid)) files.add(mediaPath(u.file));
  let n = 0;
  for (const f of files) { if (!f) continue; try { n += fs.statSync(f).size; } catch { /* fehlt */ } }
  return n;
}
/**
 * Uploads, die nach 24 h nie einem Medium zugeordnet wurden, löschen. Einmal verknüpfte bleiben (linked=1),
 * auch wenn das Medium später gelöscht wird – sonst würde „Rückgängig“ einen kaputten Verweis wiederherstellen.
 */
function purgeUploads() {
  for (const u of db.staleUploads(new Date(Date.now() - 24 * 3600e3).toISOString())) {
    // Verknüpft wird schon beim Anlegen des Mediums vermerkt (mutate); zur Sicherheit auch gelöschte Medien im
    // Änderungsprotokoll beachten – „Rückgängig“ soll keinen kaputten Verweis wiederherstellen
    if (fileReferenced(u.file) || db.fileInChanges(u.file)) { db.markUploadLinked(u.file); continue; }
    dropFile(u.file);
  }
}
function dropFile(f) {
  db.dropUpload(f);
  const p = mediaPath(f);
  if (p) fs.rm(p, { force: true }, () => {});
}

const PART = '.teil-'; // laufende Uploads: erst nach Erfolg unter dem endgültigen Namen
/**
 * Halbe Uploads eines beendeten Servers löschen – nur eigene Teildateien, an denen seit einer Stunde nichts geschrieben
 * wurde (eine Anfrage dauert höchstens 5 Minuten). Andere Dateien ohne Eintrag bleiben immer liegen.
 */
function purgeParts() {
  for (const f of fs.readdirSync(MEDIA)) {
    if (!f.startsWith(PART)) continue;
    const p = path.join(MEDIA, f);
    try { if (Date.now() - fs.statSync(p).mtimeMs > 3600e3) fs.rmSync(p, { force: true }); } catch { /* gerade fertig geworden */ }
  }
}

/**
 * Datei eines gelöschten Mediums endgültig löschen (nur Admin, nur auf ausdrücklichen Wunsch – nie automatisch).
 * id = Protokollzeile „Medium gelöscht“. Abgelehnt, solange irgendein Medium die Datei noch verwendet; ein eigenes
 * Vorschaubild geht mit, wenn es sonst niemand braucht. Danach lässt sich der Eintrag nicht mehr rückgängig machen.
 * Internetadressen und eingebettete Bilder (aus fremden GEDCOM-Dateien) liegen nicht hier – da gibt es nichts zu löschen.
 */
function purgeMediaFile(id, me) {
  const c = /^\d+$/.test(String(id)) ? db.change(id) : null;
  const m = c?.entity === 'media' && c.action === 'delete' ? c.before : null;
  const here = f => !!f && !/^(https?:|data:)/i.test(f) && !!mediaPath(f);
  if (!here(m?.file)) throw httpError(404, 'Änderung nicht gefunden');
  if (db.isPurged(m.file)) throw httpError(409, 'Diese Datei wurde bereits endgültig gelöscht.');
  if (backupJobs.size) throw httpError(409, 'Gerade läuft eine Sicherung – bitte in ein paar Minuten noch einmal versuchen.'); // sie liest die Datei womöglich gerade
  if (fileReferenced(m.file)) throw httpError(409, 'Die Datei wird noch von einem anderen Medium verwendet und bleibt erhalten.');
  const rel = f => `media/${path.relative(MEDIA, mediaPath(f))}`;
  if (mods.suggestions?.photoPending?.(rel(m.file))) throw httpError(409, 'Die Datei gehört zu einem offenen Vorschlag und bleibt erhalten. Bitte zuerst den Vorschlag erledigen.');
  const files = [m.file, ...(m.thumb !== m.file && here(m.thumb) && !fileReferenced(m.thumb) ? [m.thumb] : [])];
  // Vermerk und Löschen gehören zusammen: scheitert das Löschen, bleibt auch „Rückgängig“ möglich
  db.tx(() => {
    for (const f of files) { db.markPurged(f, me.user.id); mods.suggestions?.photoRemoved?.(rel(f)); }
    db.logRaw('delete', 'media', `Datei endgültig gelöscht: ${m.title || path.basename(m.file)}`);
    for (const f of files) fs.rmSync(mediaPath(f), { force: true });
  }, { userId: me.user.id });
  return { ok: true };
}

/**
 * Datei der Anfrage nach media/ schreiben. ext: Endung oder (erste 16 Bytes) => Endung, die auch ablehnen (werfen) kann.
 * member: kleinere Dateien und Gesamtkontingent – ein Konto soll RAM/Platte nicht füllen. Für alle: höchstens 2 gleichzeitig.
 */
async function storeUpload(req, me, { ext, member = !isAdmin(me) }) {
  const busy = uploading.get(me.user.id) || 0;
  if (busy >= MAX_PARALLEL_UPLOADS) { req.resume(); throw Object.assign(httpError(429, 'Bitte warten, bis die laufenden Uploads fertig sind.'), { headers: { 'Retry-After': '5' } }); }
  const full = () => httpError(413, 'Der Speicherplatz für deine Uploads ist aufgebraucht – bitte an den Administrator wenden.');
  let limit = FILE_LIMIT;
  if (member) {
    if (db.uploadsOf(me.user.id).filter(u => !u.linked).length >= MAX_LOOSE_UPLOADS) {
      req.resume();
      throw Object.assign(httpError(429, 'Zu viele hochgeladene Dateien gehören noch zu keiner Person – bitte morgen weitermachen.'), { headers: { 'Retry-After': '3600' } });
    }
    const left = MEMBER_QUOTA - uploadedBytes(me.user.id);
    if (left <= 0) { req.resume(); throw full(); }
    limit = Math.min(MEMBER_FILE_LIMIT, left);
  }
  const id = crypto.randomUUID();
  const part = path.join(MEDIA, `${PART}${id}`);
  uploading.set(me.user.id, busy + 1);
  const sum = crypto.createHash('sha256'); // erkennt dasselbe Foto wieder (lib/suggestions.mjs)
  req.on('data', c => sum.update(c));
  let size;
  try {
    size = await receiveFile(req, part, limit);
  } catch (e) {
    // Nicht die Datei ist zu groß, sondern der Rest des Kontingents zu klein
    if (e.status === 413 && member && limit < MEMBER_FILE_LIMIT && !(+req.headers['content-length'] > MEMBER_FILE_LIMIT)) throw full();
    throw e;
  } finally {
    const n = (uploading.get(me.user.id) || 1) - 1;
    if (n > 0) uploading.set(me.user.id, n); else uploading.delete(me.user.id);
  }
  try {
    if (!size) throw httpError(400, 'Leere Datei');
    if (typeof ext === 'function') {
      const head = Buffer.alloc(16), fd = fs.openSync(part, 'r');
      try { fs.readSync(fd, head, 0, 16, 0); } finally { fs.closeSync(fd); }
      ext = ext(head);
    }
    const file = `${id}${ext}`;
    db.addUpload(`media/${file}`, me.user.id, size); // auch für Admins: nie Verknüpftes räumt purgeUploads() auf
    fs.renameSync(part, path.join(MEDIA, file));
    return { file: `media/${file}`, mime: MIME[ext] || 'application/octet-stream', size, hash: sum.digest('hex') };
  } catch (e) { fs.rmSync(part, { force: true }); throw e; }
}

/** Rolle eines Benutzers (unbekannte/gelöschte Rolle → Betrachter) und ihre Rechte für die Zugriffsberechnung. */
const roleOf = u => (u.role === 'admin' ? db.role('admin') : db.role(u.role)) || db.role('viewer');
/** household = „Eigenen Haushalt bearbeiten“ (Rollenrecht can_household, ausgewertet in lib/scope.mjs). */
function capsOf(u) {
  const r = roleOf(u);
  return { edit: !!r.can_edit, add: !!r.can_add, upload: !!r.can_upload, export: !!r.can_export, household: !!r.can_household };
}
const meUser = u => {
  const r = roleOf(u);
  return {
    id: u.id, email: u.email, name: u.name, role: u.role, role_name: r?.name || '', person_id: u.person_id || null, start_person_id: u.start_person_id || null,
    can_export: r?.can_export ? 1 : 0, lang: u.lang || null, caps: capsOf(u),
  };
};
const isAdmin = me => me?.user?.role === 'admin';
const adminOnly = me => { if (!isAdmin(me)) throw httpError(403, 'Nur für Administratoren.'); };

/** Angemeldeter Benutzer (+ ggf. erneuertes Cookie) oder null */
function currentUser(req, res) {
  const s = auth.resolveSession(db, req);
  if (s?.cookie) res.setHeader('Set-Cookie', s.cookie);
  return s;
}

// Caches: Gesamtdatensatz je Datenstand, Zugriff + gefilterter Datensatz je Benutzer und Datenstand
let full = { ver: null, data: null };
const views = new Map();
function allData() {
  const ver = db.dataVersion();
  if (full.ver !== ver) full = { ver, data: db.all() };
  return full.data;
}
/** Bestand, aus dem der Ausschnitt eines Benutzers entsteht (KI-Zugang: nie mit privaten Personen). */
const baseFor = (user, data) => (user.ki ? kiData(data) : data);
function view(user) {
  const all = allData();
  const key = `${full.ver}|${user.updated_at}|${user.role}|${user.status}|${user.person_id}|${user.start_person_id}${user.ki ? `|${user.level}|${user.caps.edit}` : ''}`;
  let v = views.get(user.id);
  if (!v || v.key !== key) {
    // Profile bestimmen, was sichtbar ist; die Rolle, ob dort bearbeitet werden darf. Beim KI-Zugang steht beides am Schlüssel
    const eu = { ...user, caps: user.ki ? user.caps : capsOf(user) }, data = baseFor(user, all);
    const grants = user.role === 'admin' ? [] : (user.ki ? kiGrants(user.level) : db.rulesFor(user.id)).map(r => ({ ...r, access: eu.caps.edit ? 'edit' : 'read' }));
    v = { key, data, grants, user: eu, access: computeAccess(eu, grants, data), filtered: null };
    views.set(user.id, v);
  }
  v.used = Date.now(); // für das Aufräumen (stündlich: länger unbenutzte Einträge verwerfen)
  return v;
}
function filtered(user, v = view(user)) {
  v.filtered ||= v.access.admin ? v.data : filterTree(v.data, v.access, user);
  return v.filtered;
}

/**
 * Anonymisierte Personen („Lebende Person“, Feld anonymized) mit dem Namen in der Sprache der Anfrage – nur Kopien,
 * der Zwischenspeicher bleibt deutsch. Echte Namen (Nutzerdaten) werden nie übersetzt.
 */
function anonNames(data, lang) {
  const name = tr(lang, ANON_NAME);
  if (name === ANON_NAME || !data?.persons?.some(p => p.anonymized)) return data;
  return { ...data, persons: data.persons.map(p => (p.anonymized ? { ...p, first_name: name } : p)) };
}

function meInfo(req, me) {
  const v = view(me.user);
  return { user: meUser(me.user), perms: permsOf(v.user, v.access), mail: mailOk(), local: auth.isLocalRequest(req), map: MAP, ...(isDemo() ? { demo: true } : {}), ...(MCP && isAdmin(me) ? { ki: MCP } : {}) };
}

/** Freitext aus Admin-Formularen: nur Text (oder leer) – Listen/Objekte nicht still per String() umdeuten. */
function textIn(v) {
  if (v == null) return '';
  if (typeof v !== 'string') throw httpError(400, 'Ungültiger Wert.');
  return v;
}
function checkPerson(id) {
  if (id == null || id === '') return null;
  if (typeof id !== 'string') throw httpError(400, 'Person nicht gefunden');
  if (!db.get('persons', id)) throw httpError(400, 'Person nicht gefunden');
  return id;
}
/** Regeln eines Profils prüfen (ohne „access“ – ob bearbeitet werden darf, entscheidet die Rolle). */
function normRules(list) {
  if (list == null) return [];
  if (!Array.isArray(list) || list.length > 50) throw httpError(400, 'Ungültige Regeln');
  const data = allData();
  return list.map(g => { const { access, ...r } = normalizeGrant({ ...g, access: undefined }, data); return r; });
}
function checkRole(id) {
  if (id != null && typeof id !== 'string') throw httpError(400, 'Unbekannte Rolle'); // z. B. ['admin'] nicht als Admin werten
  const r = id == null || id === '' ? db.role('viewer') : db.role(id);
  if (!r) throw httpError(400, 'Unbekannte Rolle');
  return r.id;
}
function checkProfiles(list) {
  if (list == null) return [];
  if (!Array.isArray(list) || list.length > 50) throw httpError(400, 'Ungültige Profile');
  const known = new Set(db.profiles().map(p => p.id));
  const ids = [...new Set(list.map(String))];
  if (ids.some(id => !known.has(id))) throw httpError(400, 'Unbekanntes Profil');
  return ids;
}
/** Format {grants:[…]} beim Einladen/Ändern: daraus ein persönliches Profil machen (Name/Beschreibung in der Sprache des Admins). */
function personalProfile(name, grants, lang = 'de') {
  const rules = normRules(grants);
  if (!rules.length) return null;
  return db.saveProfile(null, { name: db.freeProfileName(tr(lang, 'Freigabe für {name}', { name })), description: tr(lang, 'Beim Einladen angelegt.'), rules }).id;
}
const activeAdmins = () => db.users().filter(u => u.role === 'admin' && u.status === 'active').length;

/**
 * Nach einem Import (bzw. Löschen): Freigaben/„Das bin ich“, deren Person es nicht mehr gibt (GEDCOM vergibt neue IDs).
 * Hinweis in der Sprache der Anfrage – als ganzer Satz je Anlass, die Anzahlen als eigene Mehrzahl-Teile.
 */
function accessWarnings(lang, when = 'import') {
  const gone = id => id && !db.get('persons', id);
  let persons = 0;
  for (const u of db.users()) if (gone(u.person_id) || gone(u.start_person_id)) persons++;
  const grants = db.brokenRules().length;
  if (!grants && !persons) return {};
  const rules = grants ? trn(lang, grants, '{n} Profil-Regel', '{n} Profil-Regeln') : '';
  const users = persons ? trn(lang, persons, '{n} Benutzer („Das bin ich“/Startperson)', '{n} Benutzer („Das bin ich“/Startperson)') : '';
  const what = rules && users ? tr(lang, '{a} und {b}', { a: rules, b: users }) : rules || users;
  return {
    warning: when === 'delete'
      ? tr(lang, 'Nach dem Löschen verweisen {what} auf Personen, die es nicht mehr gibt – bitte unter „Benutzer“ (Profile) neu zuordnen.', { what })
      : tr(lang, 'Nach dem Import verweisen {what} auf Personen, die es nicht mehr gibt – bitte unter „Benutzer“ (Profile) neu zuordnen.', { what }),
    broken_grants: grants, broken_users: persons,
  };
}

/** Benutzer für die Admin-Liste – ohne Passwort-Hash. seen = db.lastSeenAll() (bei Listen einmal berechnet). */
function listUser(u, seen = db.lastSeenAll()) {
  const invite = u.status === 'invited' ? db.openToken(u.id, 'invite') : null;
  return {
    ...meUser(u), status: u.status, created_at: u.created_at, updated_at: u.updated_at, last_login_at: u.last_login_at,
    last_seen_at: seen.get(u.id) || null, // jüngste Aktivität (Sitzung), auch ohne neue Anmeldung
    has_password: !!u.password_hash,
    profiles: db.profilesOf(u.id),
    sessions: db.sessionCount(u.id),
    invite: invite ? { expires_at: invite.expires_at, expired: auth.isExpired(invite.expires_at) } : null,
  };
}

/**
 * Einladungslink erzeugen (alte entwerten) und – wenn gewünscht und eingerichtet – per Mail schicken.
 * lang = Sprache der Mail (Sprache des Eingeladenen, sonst des Einladenden), uiLang = Sprache der Antwort (mail_error).
 */
async function sendInvite(req, me, u, { message = '', wantMail = true, lang = 'de', uiLang = 'de' } = {}) {
  db.invalidateTokens(u.id, 'invite');
  const token = auth.newToken();
  db.createToken({ id: auth.sha256(token), user_id: u.id, kind: 'invite', expires_at: auth.inDays(auth.INVITE_DAYS), created_by: me.user.id });
  const url = `${baseUrl(req)}/#/invite/${token}`;
  let mailed = false, mail_error;
  if (wantMail && mailOk()) {
    try {
      // „ansehen und ergänzen“ auch für Mitwirkende (Ergänzen ohne Bearbeiten)
      const caps = capsOf(u);
      const access = caps.edit || caps.add ? 'edit' : 'read';
      await deliver(mail.inviteMail, { email: u.email, name: u.name, inviter: me.user.name || me.user.email, treeName: treeName(), url, message: cleanMessage(message), days: auth.INVITE_DAYS, access, lang });
      mailed = true;
    } catch (e) {
      console.error(lt('Einladung per E-Mail fehlgeschlagen:'), e.message);
      mail_error = tr(uiLang, 'Die E-Mail konnte nicht gesendet werden – bitte den Link selbst weitergeben.');
    }
  }
  return { invite_url: url, mailed, ...(mail_error ? { mail_error } : {}) };
}

/**
 * Link zum Passwort-Setzen (2 h, einmalig). base = öffentliche Adresse, lang = Sprache der Mail, uiLang = der Antwort.
 * by = Administrator, dessen neuer Link den bisherigen ersetzt. Ohne by könnte jeder angefordert haben: Dann bleiben ältere gültig.
 */
async function sendReset(u, { base, by = null, wantMail = true, lang = 'de', uiLang = 'de' }) {
  if (by) db.invalidateTokens(u.id, 'reset');
  const token = auth.newToken();
  db.createToken({ id: auth.sha256(token), user_id: u.id, kind: 'reset', expires_at: auth.inHours(auth.RESET_HOURS), created_by: by });
  const url = `${base}/#/reset/${token}`;
  let mailed = false, mail_error;
  if (wantMail && mailOk()) {
    try {
      await deliver(mail.resetMail, { email: u.email, name: u.name, treeName: treeName(), url, hours: auth.RESET_HOURS, lang });
      mailed = true;
    } catch (e) {
      console.error(lt('Passwort-Mail fehlgeschlagen:'), e.message);
      mail_error = tr(uiLang, 'Die E-Mail konnte nicht gesendet werden – bitte den Link selbst weitergeben.');
    }
  }
  return { url, mailed, mail_error };
}

/** Einladungs-/Reset-Token prüfen (nur Hash wird nachgeschlagen). Ungültige Versuche bremsen je IP. */
function tokenFor(req, token, kind) {
  const ip = auth.clientNet(req);
  auth.throttled([[tokenGuard, ip]]);
  const t = typeof token === 'string' && token.length >= 20 && token.length <= 200 ? db.token(auth.sha256(token)) : null;
  const u = t && db.user(t.user_id);
  const ok = t && t.kind === kind && !t.used_at && !auth.isExpired(t.expires_at) && u
    && (kind === 'invite' ? u.status === 'invited' : u.status === 'active');
  if (!ok) {
    tokenGuard.fail(ip);
    throw kind === 'invite'
      ? httpError(410, 'Diese Einladung ist ungültig, abgelaufen oder wurde bereits verwendet. Bitte um eine neue Einladung.')
      : httpError(410, 'Dieser Link ist ungültig, abgelaufen oder wurde bereits verwendet. Bitte erneut „Passwort vergessen“ verwenden.');
  }
  return { t, u };
}

// ---------- Zugriffsprotokoll, Passwort erneut, Sofort-Mails ----------

const BAD_LOGINS = 1000;
const futile = new Map(); // kind → { day, n }
/** Versuche, die jeder ohne Konto oder Schlüssel auslösen kann: Nur die ersten max am Tag ins Protokoll, mehr füllte die Platte und verdeckte den Rest. */
function tooOften(kind, max) {
  const day = new Date().toISOString().slice(0, 10), f = futile.get(kind)?.day === day ? futile.get(kind) : { day, n: 0 };
  futile.set(kind, f);
  return ++f.n > max;
}
/** Zugriff eines Menschen vermerken. Scheitert das (Platte voll), läuft die Anfrage trotzdem weiter. */
function logAccess(req, kind, user, detail = '', n = null) {
  if (kind === 'login_failed' && tooOften(kind, BAD_LOGINS)) return;
  try { db.logAccess(kind, { userId: user?.id, ip: auth.clientIp(req), detail, n }); } catch (e) { console.error(lt('Zugriff nicht protokollierbar:'), e.message); }
}

/**
 * Vor heiklen Schritten: Wurde das Passwort in dieser Sitzung in den letzten 10 Minuten eingegeben? Sonst 403 mit confirm: true.
 * Heikel ist, was jemandem Zugang oder mehr Rechte gibt, einen Administrator aussperrt, den Bestand ersetzt oder alles auf einmal
 * herausgibt. Lesen kann eine gestohlene Sitzung trotzdem: Die Abfrage schützt Konten und Bestand, nicht die Daten.
 */
function needPassword(me) {
  if (!auth.sessionConfirmed(me.session.id)) throw Object.assign(httpError(403, 'Bitte gib zur Sicherheit noch einmal dein Passwort ein.'), { data: { confirm: true } });
}
/**
 * GET /api/auth/confirm → { confirmed, has_password, mail } (mail wie bei GET /api/setup); POST { password } → { ok }. Ohne Passwort (nur Anmeldelink) hilft „Passwort
 * vergessen“: Nach dem neuen Passwort gilt die neue Sitzung gleich als bestätigt.
 */
async function confirmPassword(req, res, method) {
  const me = currentUser(req, res);
  if (!me) return send(res, 401, { error: 'Anmeldung erforderlich' });
  if (method === 'GET') return send(res, 200, { confirmed: auth.sessionConfirmed(me.session.id), has_password: !!me.user.password_hash, mail: mailsLinks(req) });
  const { password } = await readJSON(req, 4096), key = accKey(me.user.email, me.session.id);
  if (!me.user.password_hash) throw httpError(409, 'Für dieses Konto gibt es noch kein Passwort. Setze zuerst eines über „Passwort vergessen“ auf der Anmeldeseite.');
  auth.throttled([[accountGuard, key]]);
  if (typeof password !== 'string' || !password || password.length > 256 || !(await auth.verifyPassword(password, me.user.password_hash))) {
    accountGuard.fail(key);
    logAccess(req, 'login_failed', me.user, 'confirm');
    throw httpError(400, 'Das Passwort stimmt nicht.');
  }
  accountGuard.reset(key);
  auth.confirmSession(me.session.id);
  return send(res, 200, { ok: true });
}

const zeit = (t, lang) => new Date(t).toLocaleString(localeOf(lang), { timeZone: ZONE, dateStyle: 'medium', timeStyle: 'short' });
/**
 * Sofort-Mail an alle aktiven Administratoren, nur aus drei Anlässen: Administrator auf einem neuen Gerät angemeldet, Administrator
 * hinzugefügt oder seine Adresse geändert, KI-Schlüssel eingeschaltet. Alles andere steht im Zugriffsprotokoll. lines(lang) = Inhalt,
 * also = weitere Empfänger ({ name, email, lang }). Die Anfrage wartet nicht darauf; geht der Versand gerade gar nicht, bleibt es beim Protokoll.
 */
async function adminMail(subject, lines, also = []) {
  if (!mailOk() || mail.mailDown()) return;
  const to = new Map([...also, ...db.users().filter(u => u.role === 'admin' && u.status === 'active')].map(a => [a.email, a]));
  for (const a of to.values()) {
    const lang = mailLang(a), tree = treeName();
    const text = [a.name ? tr(lang, 'Hallo {name},', { name: a.name }) : tr(lang, 'Hallo,'), '', ...lines(lang), '',
      tr(lang, 'Ist das richtig so, musst du nichts tun. Kommt es dir fremd vor, ändere gleich dein Passwort und sieh unter „Benutzer & Profile“ nach.'),
      ...(APP_URL ? ['', APP_URL] : [])].join('\n');
    try {
      await mail.sendMail({ to: { name: a.name || '', address: a.email }, subject: tr(lang, subject, { tree }), text, headers: { 'Auto-Submitted': 'auto-generated' } });
    } catch (e) { console.error(lt('Mail an Administratoren fehlgeschlagen:'), e.message); }
  }
}
/** Nach jeder gelungenen Anmeldung. known = auf diesem Gerät war das Konto schon einmal angemeldet. */
function signedIn(req, u, how, known) {
  logAccess(req, how, u, known ? '' : 'new_device');
  if (u.role !== 'admin' || known) return;
  const agent = cleanName(req.headers['user-agent']).slice(0, 80) || '–', ip = auth.clientIp(req), now = Date.now();
  adminMail(N_('Anmeldung auf einem neuen Gerät – {tree}'), lang => [tr(lang, '{who} hat sich als Administrator auf einem Gerät angemeldet, das die App noch nicht kennt.', { who: u.name || u.email }),
    tr(lang, 'Zeit: {time}, Adresse: {ip}, Programm: {agent}', { time: zeit(now, lang), ip, agent })]);
}

// ---------- Anmeldung, Einrichtung, Einladung ----------

async function login(req, res) {
  const body = await readJSON(req, 4096);
  const email = auth.normEmail(body.email);
  const pw = typeof body.password === 'string' ? body.password : '';
  const ip = auth.clientNet(req), u = email ? db.userByEmail(email) : null;
  // Bekanntes Gerät: nur seine eigene Bremse (auch ein gestohlenes Cookie erlaubt kein Durchprobieren), nichts, was Fremde auslösen
  const device = auth.knownDevice(req, u);
  const guards = device ? [[accountGuard, accKey(email, device)]] : [[ipGuard, ip], [accountGuard, accKey(email, ip)], [accountAll, email]];
  // Sperre erst nach dem Einlesen prüfen: so sehen auch parallele Anfragen den vorherigen Fehlversuch
  auth.throttled(guards);
  const keys = device ? [`acc:${accKey(email, device)}`] : [`ip:${ip}`, `acc:${email}`];
  if (keys.some(k => (inflight.get(k) || 0) >= (k.startsWith('ip:') ? 3 : 2))) throw Object.assign(httpError(429, 'Zu viele gleichzeitige Anmeldeversuche – bitte kurz warten.'), { headers: { 'Retry-After': '2' } });
  for (const k of keys) inflight.set(k, (inflight.get(k) || 0) + 1);
  let ok = false;
  try {
    if (u?.password_hash && pw && pw.length <= 256) ok = await auth.verifyPassword(pw, u.password_hash);
    else await auth.burnTime(pw);
  } finally {
    for (const k of keys) { const n = (inflight.get(k) || 1) - 1; if (n > 0) inflight.set(k, n); else inflight.delete(k); }
  }
  if (!ok || u.status === 'invited') {
    for (const [guard, key] of guards) guard.fail(key);
    logAccess(req, 'login_failed', u);
    await sleep(400);
    return send(res, 401, { error: 'E-Mail-Adresse oder Passwort ist falsch.' });
  }
  if (u.status !== 'active') return send(res, 403, { error: 'Dieser Zugang ist gesperrt. Bitte wende dich an den Administrator.' });
  accountGuard.reset(accKey(email, device || ip));
  if (!device) accountAll.reset(email);
  const cookie = auth.startSession(db, req, u, { typed: true });
  signedIn(req, u, 'login', !!device);
  return send(res, 200, { ok: true, user: meUser(u) }, { 'Set-Cookie': cookie });
}

// Abmelden leert auch den Browser-Cache dieser Seite (Stammbaum, Fotos) – auf gemeinsam genutzten Geräten soll
// danach nichts vom vorigen Konto lesbar bleiben (Clear-Site-Data wirkt nur über https bzw. localhost).
function logout(req, res) {
  return send(res, 200, { ok: true }, { 'Set-Cookie': auth.endSession(db, req), 'Clear-Site-Data': '"cache"' });
}

async function forgot(req, res) {
  const body = await readJSON(req, 4096);
  const ip = auth.clientNet(req);
  auth.throttled([[forgotGuard, ip]]);
  forgotGuard.fail(ip); // jede Anfrage zählt
  const email = auth.normEmail(body.email);
  const u = email && db.userByEmail(email);
  if (u && u.status === 'active' && mailOk()) {
    const base = trustedBaseUrl(req);
    if (!base) console.warn(lt('Passwort vergessen: APP_URL ist nicht gesetzt – kein Link verschickt (Host-Header nicht vertrauenswürdig).'));
    else if (!resetMails.wait(email)) {
      resetMails.fail(email);
      // Erst antworten, dann Token anlegen und Mail senden: Die Antwortzeit soll nicht verraten, ob es das Konto gibt.
      // Sprache der Mail: gespeicherte Sprache des Kontos, sonst die der Anfrage
      const lang = mailLang(u, res.ftLang);
      res.once('finish', () => setImmediate(() => sendReset(u, { base, lang }).catch(e => console.error(lt('Passwort vergessen:'), e.message))));
    }
  }
  return send(res, 200, { ok: true });
}

/** Offene Anmelde- und Passwort-Links entwerten (Passwortwechsel, Geräte abmelden) – Einladungen bleiben gültig. */
function endLinks(userId) {
  db.invalidateTokens(userId, 'reset');
  db.invalidateTokens(userId, 'login');
}

async function resetPassword(req, res) {
  const body = await readJSON(req, 4096);
  const { t, u } = tokenFor(req, body.token, 'reset');
  auth.checkPassword(body.password, { email: u.email, name: u.name, admin: u.role === 'admin' });
  const hash = await auth.hashPassword(body.password);
  if (!db.useToken(t.id)) throw httpError(410, 'Dieser Link wurde bereits verwendet.');
  const fresh = db.user(u.id), known = auth.seenDevice(req, u);
  if (!fresh || fresh.status !== 'active') throw httpError(410, 'Dieser Link ist nicht mehr gültig.');
  db.updateUser(u.id, { password_hash: hash });
  db.deleteSessions(u.id); // alle anderen Geräte abmelden
  endLinks(u.id);
  for (const from of [auth.clientNet(req), auth.knownDevice(req, u)]) accountGuard.reset(accKey(u.email, from));
  accountAll.reset(u.email);
  resetMails.reset(u.email);
  const cookie = auth.startSession(db, req, fresh, { typed: true });
  signedIn(req, fresh, 'login_reset', !!known);
  return send(res, 200, { ok: true, user: meUser(fresh) }, { 'Set-Cookie': cookie });
}

async function acceptInvite(req, res) {
  const body = await readJSON(req, 4096);
  const { t, u } = tokenFor(req, body.token, 'invite');
  auth.checkPassword(body.password, { email: u.email, name: cleanName(body.name) || u.name, admin: u.role === 'admin' });
  const hash = await auth.hashPassword(body.password);
  if (!db.useToken(t.id)) throw httpError(410, 'Diese Einladung wurde bereits verwendet.');
  const fresh = db.user(u.id);
  if (!fresh || fresh.status !== 'invited') throw httpError(410, 'Diese Einladung ist nicht mehr gültig.');
  const name = cleanName(body.name) || fresh.name;
  const nu = db.updateUser(u.id, { password_hash: hash, status: 'active', name });
  db.invalidateTokens(u.id, 'invite');
  db.tx(() => db.logRaw('update', 'users', `Einladung angenommen: ${name}`), { userId: u.id });
  const cookie = auth.startSession(db, req, nu, { typed: true });
  logAccess(req, 'login_invite', nu);
  return send(res, 200, { ok: true, user: meUser(nu) }, { 'Set-Cookie': cookie });
}

async function changePassword(req, res) {
  const me = currentUser(req, res);
  if (!me) return send(res, 401, { error: 'Anmeldung erforderlich' });
  const body = await readJSON(req, 4096);
  const oldPw = body.old ?? body.old_password ?? '';
  const newPw = body.new ?? body.new_password ?? body.password;
  const key = accKey(me.user.email, me.session.id); // je Sitzung: Mit einer gestohlenen hülfe auch ein Wechsel der Adresse nicht
  auth.throttled([[accountGuard, key]]);
  if (typeof oldPw !== 'string' || !(await auth.verifyPassword(oldPw, me.user.password_hash))) {
    accountGuard.fail(key);
    throw httpError(400, 'Das bisherige Passwort ist falsch.');
  }
  auth.checkPassword(newPw, { email: me.user.email, name: me.user.name, admin: me.user.role === 'admin' });
  if (newPw === oldPw) throw httpError(400, 'Das neue Passwort muss sich vom bisherigen unterscheiden.');
  const fresh = db.updateUser(me.user.id, { password_hash: await auth.hashPassword(newPw) });
  const ended = db.deleteSessions(me.user.id, me.session.id); // andere Geräte abmelden, dieses bleibt angemeldet
  endLinks(me.user.id);
  auth.confirmSession(me.session.id);
  return send(res, 200, { ok: true, ended }, { 'Set-Cookie': [].concat(res.getHeader('Set-Cookie') || [], auth.deviceCookie(req, fresh)) }); // Siegel gilt je Passwort
}

/** „Andere Geräte abmelden“ für jeden Benutzer: immer nur das eigene Konto (keine ID aus der Anfrage), dieses Gerät bleibt. */
function logoutOthers(req, res) {
  const me = currentUser(req, res);
  if (!me) return send(res, 401, { error: 'Anmeldung erforderlich' });
  const ended = db.deleteSessions(me.user.id, me.session.id);
  endLinks(me.user.id);
  return send(res, 200, { ok: true, ended });
}

async function authApi(req, res, method, b, c) {
  if (b === 'login' && method === 'POST') return login(req, res);
  if (b === 'logout' && method === 'POST') return logout(req, res);
  if (b === 'forgot' && method === 'POST') return forgot(req, res);
  if (b === 'reset' && method === 'POST' && !c) return resetPassword(req, res);
  if (b === 'invite' && c === 'accept' && method === 'POST') return acceptInvite(req, res);
  // Link prüfen: { token } im Inhalt der Anfrage, im Pfad stünde er in den Protokollen des Reverse Proxys. Verschickte Links enthalten
  // ihn hinter „#“, der bleibt im Browser.
  if ((b === 'reset' || b === 'invite') && method === 'POST' && c === 'check') {
    const { t, u } = tokenFor(req, (await readJSON(req, 4096)).token, b);
    const by = b === 'invite' ? db.user(t.created_by) : null;
    return send(res, 200, { email: u.email, name: u.name, tree_name: treeName(), lang: u.lang || null,
      ...(b === 'invite' ? { inviter: by?.name || by?.email || '', expires_at: t.expires_at } : {}) });
  }
  if (b === 'password' && method === 'POST') return changePassword(req, res);
  if (b === 'logout-others' && method === 'POST' && !c) return logoutOthers(req, res);
  if (b === 'confirm' && (method === 'GET' || method === 'POST') && !c) return confirmPassword(req, res, method);
  return send(res, 404, { error: 'Unbekannter Endpunkt' });
}

/**
 * Einrichtung des ersten Admins: nur ohne Benutzer und immer mit dem Einrichtungscode. Eine Ausnahme für Anfragen vom eigenen
 * Rechner wäre gefährlich: Ein Reverse Proxy, der den Host-Namen nicht weitergibt, sähe für jeden Besucher genauso aus.
 * GET → { needed, mail, demo?: { password, accounts } }; mail = Passwort- und Anmeldelinks per E-Mail sind möglich (bei
 * gestörtem Versand nicht: Dann rät die Anmeldeseite, den Administrator um einen Link zu bitten)
 */
async function setupApi(req, res, method) {
  const needed = () => db.countUsers() === 0;
  if (method === 'GET') {
    return send(res, 200, { needed: needed(), mail: mailsLinks(req),
      ...(isDemo() ? { demo: { password: DEMO.password, accounts: ['admin', 'viewer'].map(r => ({ role: r, email: DEMO[r] })).filter(a => db.userByEmail(a.email)) } } : {}) });
  }
  if (method !== 'POST') return send(res, 404, { error: 'Unbekannter Endpunkt' });
  if (!needed()) return send(res, 403, { error: 'Die Einrichtung ist nicht (mehr) möglich.' });
  const body = await readJSON(req, 4096);
  const ip = auth.clientNet(req), glatt = c => auth.sha256((typeof c === 'string' ? c : '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
  auth.throttled([[ipGuard, ip]]);
  if (!setupCode || !crypto.timingSafeEqual(Buffer.from(glatt(body.code)), Buffer.from(glatt(setupCode)))) {
    ipGuard.fail(ip);
    throw httpError(403, 'Der Einrichtungscode stimmt nicht. Er steht im Protokoll des Servers und ändert sich bei jedem Start.');
  }
  const email = auth.checkEmail(body.email);
  const name = cleanName(body.name) || tr(res.ftLang, 'Administrator');
  auth.checkPassword(body.password, { email, name, admin: true });
  const person_id = checkPerson(body.person_id);
  const hash = await auth.hashPassword(body.password);
  if (db.countUsers()) return send(res, 409, { error: 'Es wurde bereits ein Administrator eingerichtet.' }); // gleichzeitige Anfrage
  const u = db.createUser({ email, name, role: 'admin', status: 'active', password_hash: hash, person_id, lang: isLang(body.lang) ? body.lang : null });
  db.tx(() => db.logRaw('create', 'users', `Administrator eingerichtet: ${name}`), { userId: u.id });
  setupCode = '';
  const cookie = auth.startSession(db, req, u, { typed: true });
  logAccess(req, 'login', u, 'setup');
  return send(res, 200, { ok: true, user: meUser(u) }, { 'Set-Cookie': cookie });
}

// ---------- Benutzerverwaltung (Admin) ----------

async function usersApi(req, res, me, method, id, action) {
  adminOnly(me);
  if (method === 'GET' && !id) { const seen = db.lastSeenAll(); return send(res, 200, db.users().map(u => listUser(u, seen))); }
  if (method === 'POST' && id === 'invite' && !action) return send(res, 200, await inviteUser(req, res, me, await readJSON(req)));
  const u = id && db.user(id);
  if (!u) return send(res, 404, { error: 'Benutzer nicht gefunden' });
  if (method === 'GET' && !action) return send(res, 200, listUser(u));
  if (method === 'PUT' && !action) return send(res, 200, updateUser(me, u, await readJSON(req), res.ftLang));
  if (method === 'DELETE' && !action) {
    if (u.id === me.user.id) throw httpError(409, 'Das eigene Konto kann nicht gelöscht werden.');
    if (u.role === 'admin' && u.status === 'active' && activeAdmins() <= 1) throw httpError(409, 'Es muss mindestens ein aktiver Administrator bleiben.');
    needPassword(me);
    db.tx(() => {
      db.deleteUser(u.id);
      db.logRaw('delete', 'users', `Benutzer gelöscht: ${u.name || u.email}`);
    }, { userId: me.user.id });
    views.delete(u.id);
    treeCache.delete(u.id);
    return send(res, 200, { ok: true });
  }
  if (method === 'POST' && action === 'resend') {
    const body = await readJSON(req, 64 * 1024);
    const wantMail = body.send_mail !== false;
    if (u.status === 'disabled') throw httpError(409, 'Dieser Zugang ist gesperrt.');
    // Mail in der Sprache des Benutzers (gespeichert), sonst in der des Admins
    const lang = mailLang(u, res.ftLang), uiLang = res.ftLang;
    if (u.status === 'invited') {
      needPassword(me);
      return send(res, 200, { kind: 'invite', ...(await sendInvite(req, me, u, { message: body.message, wantMail, lang, uiLang })) });
    }
    // Bereits aktiv: Link zum Neusetzen des Passworts (z. B. wenn keine Mail eingerichtet ist). Nie für das eigene Konto: Mit einer
    // gestohlenen Sitzung ließe sich sonst ein neues Passwort setzen, ohne das alte zu kennen
    if (u.id === me.user.id) throw httpError(409, 'Für dein eigenes Konto geht das hier nicht. Ändere dein Passwort über dein Profil oder nutze „Passwort vergessen“.');
    needPassword(me);
    const r = await sendReset(u, { base: baseUrl(req), by: me.user.id, wantMail, lang, uiLang });
    return send(res, 200, { kind: 'reset', invite_url: r.url, mailed: r.mailed, ...(r.mail_error ? { mail_error: r.mail_error } : {}) });
  }
  if (method === 'POST' && action === 'logout-all') {
    const ended = db.deleteSessions(u.id, u.id === me.user.id ? me.session.id : null);
    endLinks(u.id);
    return send(res, 200, { ok: true, ended });
  }
  return send(res, 404, { error: 'Unbekannter Endpunkt' });
}

/** Sprache aus einer Anfrage (Einladung/Benutzer ändern): '' / null = keine feste Sprache, sonst de/en/tr. */
function langIn(v) {
  if (v == null || v === '') return null;
  if (!isLang(v)) throw httpError(400, 'Unbekannte Sprache');
  return v;
}

async function inviteUser(req, res, me, body) {
  const email = auth.checkEmail(body.email);
  const existing = db.userByEmail(email);
  if (existing) {
    throw existing.status === 'invited'
      ? httpError(409, 'Für diese E-Mail-Adresse gibt es bereits eine Einladung – bitte „Erneut senden“ verwenden.')
      : httpError(409, 'Diese E-Mail-Adresse wird bereits verwendet.');
  }
  // Sprache des Eingeladenen (Mail + Oberfläche); ohne Angabe geht die Mail in der Sprache des Einladenden raus
  const lang = langIn(body.lang);
  const role = checkRole(body.role);
  const name = cleanName(textIn(body.name)) || email.split('@')[0];
  const person_id = checkPerson(body.person_id);
  const profiles = role === 'admin' ? [] : checkProfiles(body.profiles);
  const message = textIn(body.message);
  needPassword(me);
  const u = db.tx(() => {
    const nu = db.createUser({ email, name, role, status: 'invited', person_id, lang });
    const own = role === 'admin' ? null : personalProfile(name, body.grants, res.ftLang);
    const ids = own ? [...profiles, own] : profiles;
    if (ids.length) db.setUserProfiles(nu.id, ids);
    const names = db.profilesOf(nu.id).map(p => p.name);
    db.logRaw('create', 'users', `Benutzer eingeladen: ${name} (${db.role(role).name}${names.length ? `; ${names.join(', ')}` : ''})`);
    return nu;
  }, { userId: me.user.id });
  if (role === 'admin') adminAdded(me, u);
  const r = await sendInvite(req, me, u, { message, wantMail: body.send_mail !== false, lang: lang || res.ftLang, uiLang: res.ftLang });
  return { user: listUser(db.user(u.id)), ...r };
}

/** Sofort-Mail: neuer Administrator, auch durch eine geänderte Rolle. */
const adminAdded = (me, u) => adminMail(N_('Neuer Administrator – {tree}'), lang => [tr(lang, '{by} hat {who} ({email}) zum Administrator gemacht.', { by: me.user.name || me.user.email, who: u.name || u.email, email: u.email })]);

function updateUser(me, u, body, lang = 'de') {
  const f = {};
  if ('name' in body) f.name = cleanName(textIn(body.name)) || u.name;
  if ('lang' in body) f.lang = langIn(body.lang);
  if ('email' in body && auth.normEmail(body.email) !== u.email) {
    const e = auth.checkEmail(body.email);
    if (db.userByEmail(e)) throw httpError(409, 'Diese E-Mail-Adresse wird bereits verwendet.');
    f.email = e;
  }
  if ('role' in body) f.role = checkRole(body.role);
  if ('status' in body) {
    if (!['active', 'disabled'].includes(body.status)) throw httpError(400, 'Ungültiger Status');
    // Entsperren ohne Passwort → wieder „eingeladen“ (neue Einladung nötig)
    f.status = body.status === 'disabled' ? 'disabled' : u.password_hash ? 'active' : 'invited';
  }
  if ('person_id' in body) f.person_id = checkPerson(body.person_id);
  if ('start_person_id' in body) f.start_person_id = checkPerson(body.start_person_id);
  const profiles = 'profiles' in body ? checkProfiles(body.profiles) : null;
  const grants = 'grants' in body ? normRules(body.grants) : null;
  const wasAdmin = u.role === 'admin' && u.status === 'active';
  const staysAdmin = (f.role ?? u.role) === 'admin' && (f.status ?? u.status) === 'active';
  if (wasAdmin && !staysAdmin && activeAdmins() <= 1) throw httpError(409, 'Es muss mindestens ein aktiver Administrator bleiben.');
  if (u.id === me.user.id && f.status === 'disabled') throw httpError(409, 'Das eigene Konto kann nicht gesperrt werden.');
  const newRole = f.role && f.role !== u.role, differs = k => k in f && (f[k] ?? null) !== (u[k] ?? null);
  // „Das bin ich“ und Profile bestimmen, was jemand sieht und bearbeitet
  const cur = profiles && db.profilesOf(u.id).map(p => p.id), more = grants || (profiles && (profiles.length !== cur.length || profiles.some(id => !cur.includes(id))));
  if (newRole || f.email || differs('status') || differs('person_id') || more) needPassword(me);
  // Protokoll (deutsch): nur tatsächlich geänderte Felder
  const changed = Object.keys(f).filter(k => k !== 'lang' || (f.lang ?? null) !== (u.lang ?? null));
  const what = [...changed.map(k => ({ name: 'Name', email: 'E-Mail', role: 'Rolle', status: 'Status', person_id: '„Das bin ich“', start_person_id: 'Startperson', lang: 'Sprache' }[k])), ...(profiles || grants ? ['Profile'] : [])];
  db.tx(() => {
    db.updateUser(u.id, f);
    if (profiles || grants) {
      const own = grants?.length ? personalProfile(f.name || u.name || u.email, grants, lang) : null;
      db.setUserProfiles(u.id, [...(profiles ?? db.profilesOf(u.id).map(p => p.id)), ...(own ? [own] : [])]);
    }
    if (what.length) db.logRaw('update', 'users', `Benutzer geändert: ${f.name || u.name || u.email} (${what.join(', ')})`);
  }, { userId: me.user.id });
  if (f.status === 'disabled' || (f.status === 'invited' && u.status !== 'invited')) {
    db.deleteSessions(u.id);
    db.invalidateTokens(u.id);
  } else if (f.email) db.invalidateTokens(u.id); // Links an die bisherige (vielleicht falsche) Adresse gelten nicht mehr
  if (newRole && f.role === 'admin') adminAdded(me, { ...u, ...f });
  // Auch an die bisherige Adresse: Wer ein Konto übernimmt, trägt zuerst seine eigene ein
  else if (f.email && u.role === 'admin') adminMail(N_('Adresse eines Administrators geändert – {tree}'), l => [tr(l, '{by} hat die E-Mail-Adresse von {who} geändert: bisher {old}, jetzt {neu}.', { by: me.user.name || me.user.email, who: f.name || u.name || u.email, old: u.email, neu: f.email })], [u]);
  return listUser(db.user(u.id));
}

// ---------- Rollen (was jemand darf) & Profile (was jemand sieht) – nur Admin ----------

const listRole = r => ({ ...r, builtin: !!r.builtin, ...Object.fromEntries(ROLE_CAPS.map(k => [k, !!r[k]])) });

async function rolesApi(req, res, me, method, id) {
  adminOnly(me);
  if (method === 'GET' && !id) return send(res, 200, db.roles().map(listRole));
  const body = method === 'POST' || method === 'PUT' ? await readJSON(req, 64 * 1024) : null;
  const fields = () => {
    const name = cleanName(textIn(body.name));
    if (!name) throw httpError(400, 'Bitte einen Namen angeben.');
    if (db.roles().some(r => r.id !== id && r.name.toLowerCase() === name.toLowerCase())) throw httpError(409, 'Eine Rolle mit diesem Namen gibt es schon.');
    const caps = Object.fromEntries(ROLE_CAPS.map(k => [k, !!body[k]]));
    // Fotos werden immer mit bearbeitbaren Personen verknüpft – ohne Bearbeiten/Ergänzen gäbe es keine
    if (caps.can_upload && !caps.can_edit && !caps.can_add) throw httpError(400, 'Hochladen geht nur zusammen mit „Bearbeiten“ oder „Ergänzen“ – Fotos werden immer einer bearbeitbaren Person zugeordnet.');
    // „Eigenen Haushalt bearbeiten“ wirkt nur zusammen mit „Ergänzen“ (Kinder/Partner anlegen) – sonst still aus
    if (!caps.can_add) caps.can_household = false;
    return { name, description: cleanMessage(textIn(body.description)).slice(0, 300), ...caps };
  };
  if (body) needPassword(me);
  if (method === 'POST' && !id) {
    const r = db.tx(() => { const nr = db.saveRole(null, fields()); db.logRaw('create', 'users', `Rolle angelegt: ${nr.name}`); return nr; }, { userId: me.user.id });
    return send(res, 200, listRole({ ...r, users: 0 }));
  }
  const r = id && db.role(id);
  if (!r) return send(res, 404, { error: 'Rolle nicht gefunden' });
  if (method === 'PUT') {
    if (r.id === 'admin') throw httpError(409, 'Die Administrator-Rolle kann nicht geändert werden.');
    const nr = db.tx(() => { const x = db.saveRole(r.id, fields()); db.logRaw('update', 'users', `Rolle geändert: ${x.name}`); return x; }, { userId: me.user.id });
    return send(res, 200, listRole(db.roles().find(x => x.id === nr.id)));
  }
  if (method === 'DELETE') {
    if (r.builtin) throw httpError(409, 'Eingebaute Rollen können nicht gelöscht werden.');
    const n = db.users().filter(u => u.role === r.id).length;
    if (n) throw httpError(409, trn(res.ftLang, n, 'Die Rolle ist noch einem Benutzer zugewiesen.', 'Die Rolle ist noch {n} Benutzern zugewiesen.'));
    db.tx(() => { db.deleteRole(r.id); db.logRaw('delete', 'users', `Rolle gelöscht: ${r.name}`); }, { userId: me.user.id });
    return send(res, 200, { ok: true });
  }
  return send(res, 404, { error: 'Unbekannter Endpunkt' });
}

async function profilesApi(req, res, me, method, id) {
  adminOnly(me);
  if (method === 'GET' && !id) {
    const data = allData();
    return send(res, 200, db.profiles().map(p => { const pv = safePreview(p.rules, data); return { ...p, count: pv?.count ?? null, broken: pv?.broken ?? 0 }; }));
  }
  const body = method === 'POST' || method === 'PUT' ? await readJSON(req, 256 * 1024) : null;
  if (method === 'POST' && id === 'preview') return send(res, 200, previewProfile(normRules(body.rules), allData(), { unnamed: tr(res.ftLang, 'Unbenannt'), hint: checkPerson(body.hint_person_id) }));
  // Einladen: vorhandenes Profil, das für diese Person genau denselben Ausschnitt zeigt (statt eines weiteren gleichen)
  if (method === 'POST' && id === 'match') {
    const pid = checkPerson(body.person_id);
    if (!pid) throw httpError(400, 'Person nicht gefunden');
    return send(res, 200, { matches: matchProfiles(pid) });
  }
  const fields = (cur = null) => {
    const name = cleanName(textIn(body.name));
    if (!name) throw httpError(400, 'Bitte einen Namen angeben.');
    // Nur bei neuem bzw. geändertem Namen prüfen: vorhandene Daten können doppelte Namen haben (z. B. nach einer Migration)
    const changed = !cur || cur.name.toLowerCase() !== name.toLowerCase();
    if (changed && db.profiles().some(p => p.id !== id && p.name.toLowerCase() === name.toLowerCase())) throw httpError(409, 'Ein Profil mit diesem Namen gibt es schon.');
    return {
      name, description: cleanMessage(textIn(body.description)).slice(0, 300), rules: 'rules' in body ? normRules(body.rules) : undefined,
      hint_person_id: 'hint_person_id' in body ? checkPerson(body.hint_person_id) : undefined,
    };
  };
  if (body) needPassword(me);
  if (method === 'POST' && !id) {
    const f = fields();
    const p = db.tx(() => { const np = db.saveProfile(null, { ...f, rules: f.rules || [] }); db.logRaw('create', 'users', `Profil angelegt: ${np.name}`); return np; }, { userId: me.user.id });
    if (Array.isArray(body.users)) db.tx(() => assignProfile(p.id, body.users), { userId: me.user.id });
    return send(res, 200, db.profile(p.id));
  }
  const p = id && db.profile(id);
  if (!p) return send(res, 404, { error: 'Profil nicht gefunden' });
  if (method === 'GET') return send(res, 200, { ...p, ...safePreview(p.rules, allData()) });
  if (method === 'PUT') {
    const f = fields(p);
    db.tx(() => {
      db.saveProfile(p.id, f);
      if (Array.isArray(body.users)) assignProfile(p.id, body.users);
      db.logRaw('update', 'users', `Profil geändert: ${f.name}`);
    }, { userId: me.user.id });
    return send(res, 200, db.profile(p.id));
  }
  if (method === 'DELETE') {
    db.tx(() => { db.deleteProfile(p.id); db.logRaw('delete', 'users', `Profil gelöscht: ${p.name}${p.users.length ? ` (bei ${p.users.length} Benutzer${p.users.length === 1 ? '' : 'n'} entfernt)` : ''}`); }, { userId: me.user.id });
    return send(res, 200, { ok: true });
  }
  return send(res, 404, { error: 'Unbekannter Endpunkt' });
}
/**
 * Vorschau für die Profil-Liste: Regeln, deren Bezugsperson es nicht mehr gibt, wirken nicht (zeigen niemanden) –
 * sie werden übersprungen und nur gezählt (broken), damit die Anzahl dem tatsächlichen Ausschnitt entspricht.
 */
function safePreview(rules, data) {
  const ids = new Set((data.persons || []).map(p => p.id));
  const ok = (rules || []).filter(r => r.scope === 'all' || (r.root_person_id && ids.has(r.root_person_id)));
  try { return { ...previewProfile(ok, data), broken: (rules || []).length - ok.length }; } catch { return null; }
}
/** Sichtbare Personen eines Regelsatzes (wie previewProfile, aber als Menge). */
function visibleOf(rules, data) {
  const gs = rules.map(r => ({ ...normalizeGrant(r, data), access: 'read' }));
  return computeAccess({ id: '\0abgleich', role: 'viewer', status: 'active', caps: {} }, gs, data).visible;
}
/**
 * Profile, die für Person pid denselben Ausschnitt zeigen, als wären ihre Regeln von pid aus angelegt – z. B. das Profil
 * „Familienzweig von Ali“ für seine Schwester. Nur Profile, die pid enthalten, ohne „Gesamter Stammbaum“.
 * → [{ id, name, count, own }] (own = Regeln gehen schon von pid aus), beste zuerst.
 */
function matchProfiles(pid) {
  const data = allData();
  const out = [];
  for (const p of db.profiles()) {
    const rules = p.rules || [];
    if (!rules.length || rules.some(r => r.scope === 'all' || !r.root_person_id)) continue;
    try {
      const own = visibleOf(rules, data);
      if (!own.has(pid)) continue;
      const moved = visibleOf(rules.map(r => ({ ...r, root_person_id: pid })), data);
      if (moved.size !== own.size || [...own].some(x => !moved.has(x))) continue;
      out.push({ id: p.id, name: p.name, count: own.size, own: rules.every(r => r.root_person_id === pid) });
    } catch { /* Regel mit fehlender Bezugsperson */ }
  }
  return out.sort((a, b) => Number(b.own) - Number(a.own) || b.count - a.count).slice(0, 5);
}
/** Profil genau diesen Benutzern zuweisen (bei allen anderen entfernen). */
function assignProfile(pid, userIds) {
  const want = new Set(userIds.map(String));
  for (const u of db.users()) {
    if (u.role === 'admin') continue;
    const cur = db.profilesOf(u.id).map(p => p.id);
    const has = cur.includes(pid);
    if (want.has(u.id) && !has) db.setUserProfiles(u.id, [...cur, pid]);
    else if (!want.has(u.id) && has) db.setUserProfiles(u.id, cur.filter(x => x !== pid));
  }
}

// ---------- Schreiben (mit Rechteprüfung) ----------

/** Operation prüfen und "$n" in ID-Feldern auflösen (nur im Batch: Verweis auf die ID des n-ten Ergebnisses). */
function prepareOp(raw, results, batch) {
  if (!raw || typeof raw !== 'object') throw httpError(400, 'Ungültige Operation');
  if (!['create', 'update', 'delete'].includes(raw.op)) throw httpError(400, 'Unbekannte Operation: {op}', { op: String(raw.op) });
  if (typeof raw.entity !== 'string' || !Object.hasOwn(ENTITIES, raw.entity)) throw httpError(404, 'Unbekannte Entität: {entity}', { entity: String(raw.entity) });
  // Nur ID-Felder auflösen – Freitext wie "$1" (Seite, Titel, Ort) bleibt unverändert
  const isRef = k => k === 'id' || k.endsWith('_id');
  const resolve = v => {
    if (!batch || typeof v !== 'string' || !/^\$\d+$/.test(v)) return v;
    const id = results[+v.slice(1)]?.id;
    if (!id) throw httpError(400, 'Ungültiger Verweis: {ref}', { ref: v });
    return id;
  };
  const { _base: base, ...src } = raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data) ? raw.data : {};
  const data = Object.fromEntries(Object.entries(src).map(([k, v]) => [k, isRef(k) ? resolve(v) : v]));
  const id = resolve(raw.id);
  if (raw.op !== 'create' && (typeof id !== 'string' || !id)) throw httpError(400, 'Operation {op} ohne ID', { op: raw.op });
  return { op: raw.op, entity: raw.entity, id, data, base: raw.op === 'update' && base && typeof base === 'object' && !Array.isArray(base) ? base : null };
}

const plainText = (k, v) => (k === 'date' ? normalizeDate(String(v ?? '')) : String(v ?? '')).replace(/\s+/g, ' ').trim();
/**
 * Gleichzeitiges Bearbeiten: Der Browser schickt je Textfeld den Ausgangswert mit (_base). Steht dort inzwischen etwas
 * anderes, wird nicht überschrieben, sondern mit 409 und dem gespeicherten Wert geantwortet – der Benutzer entscheidet
 * (public/js/conflict.js). row = Stand vor der Änderung; bei Mitgliedern die gefilterte Zeile, nie die Rohdaten. Ohne
 * _base (vor einem Update geöffnete Fenster) wird ohne diese Prüfung gespeichert.
 */
function checkBase(me, op, row) {
  if (!row) return;
  const conflict = {};
  for (const [k, b] of Object.entries(op.base)) {
    if (!Object.hasOwn(op.data, k) || !Object.hasOwn(row, k)) continue;
    const cur = plainText(k, row[k]);
    if (cur !== plainText(k, b) && cur !== plainText(k, op.data[k])) conflict[k] = row[k] ?? '';
  }
  if (!Object.keys(conflict).length) return;
  const by = db.lastEditor(op.entity, op.id, Object.keys(conflict));
  const own = !!by && by === me.user.id;
  // Wer es war, erfährt nur der Administrator (Mitglieder sehen auch sonst nicht, wer etwas geändert hat)
  throw Object.assign(httpError(409, 'Diese Angabe wurde inzwischen geändert.'), { data: { conflict, own, ...(isAdmin(me) && by && !own ? { by: db.user(by)?.name || db.kiKey(by)?.name || '' } : {}) } });
}

/**
 * Verweise müssen auf vorhandene Datensätze zeigen – sonst speicherte ein Administrator mit altem Stand etwas an einer
 * inzwischen gelöschten Person, das niemand mehr sieht. Beim Ändern zählen nur Verweise, die sich wirklich ändern.
 */
function checkRefs(op) {
  if (op.op === 'delete') return;
  const cur = op.op === 'update' ? db.get(op.entity, op.id) : null;
  for (const [col, target] of Object.entries(REFS[op.entity] || {})) {
    const v = op.data[col];
    if (v == null || v === '' || (cur && sameVal(cur[col], v))) continue;
    if (typeof v !== 'string' || !db.get(target, v)) throw httpError(409, '{label} wurde inzwischen gelöscht – bitte die Seite neu laden.', { label: ENTITY_LABEL[target] });
  }
}

// Textlängen für Mitglieder (Admins/Importe unbegrenzt): verhindert, dass ein Konto Baum und Protokoll aufbläht
const SHORT_TEXT = new Set(['first_name', 'last_name', 'name_prefix', 'name_suffix', 'nickname']);
const LONG_TEXT = new Set(['notes', 'description', 'text']);
const BATCH_TEXT = 200000; // Summe aller Texte einer Anfrage
const MAX_TODOS = 1000; // eigene To-Dos eines Mitglieds
/**
 * Tagesgrenze je Mitglied, damit ein einzelnes Konto die Platte nicht füllen kann. Gezählt wird, was im Änderungsprotokoll dazukommt
 * (vorher und nachher): Weitertippen am selben Text zählt also nur einmal. Selbst wer den ganzen Tag schreibt, bleibt weit darunter;
 * nach einem Funkloch kommt je Feld nur der letzte Stand nach, und falls doch, behält der Browser Offenes und sendet es später.
 */
const DAY_LOG = (TEST_HOOKS && Number(process.env.FT_DAY_LOG)) || 50e6;
const written = new Map(); // Benutzer → { since, n }
function dayLog(uid) {
  let w = written.get(uid);
  if (!w || Date.now() - w.since > 864e5) written.set(uid, w = { since: Date.now(), n: 0 });
  return w;
}
function checkLengths(op, total) {
  for (const [k, v] of Object.entries(op.data || {})) {
    // Keine Listen/Objekte: clean() würde sie als JSON-Text speichern und so die Längengrenze umgehen
    if (v !== null && typeof v === 'object') throw httpError(400, 'Ungültiger Wert.');
    if (typeof v !== 'string') continue;
    const max = SHORT_TEXT.has(k) ? 200 : LONG_TEXT.has(k) ? 20000 : 2000;
    if (v.length > max) throw httpError(413, 'Text zu lang (höchstens {max} Zeichen).', { max }); // Zahl im Format der Sprache (send)
    total.n += v.length;
  }
  if (total.n > BATCH_TEXT) throw httpError(413, 'Zu viel Text auf einmal – bitte in kleineren Schritten speichern.');
}

const PROBE = Symbol('probe'); // beendet mutate() ohne zu speichern
/**
 * Operationen in einer Transaktion (eine batch_id im Protokoll). Mitglieder: jede Operation läuft vorher durch checkOp –
 * eine verbotene Operation bricht alles ab (403, neutrale Meldung). Danach darf die Änderung den eigenen Ausschnitt
 * nicht erweitert haben (assertScopeKept, sonst Rollback). repoint = {from, to} (nur Admin, Zusammenführen):
 * „Das bin ich“, Startpersonen und Freigaben der gelöschten Person `from` zeigen danach auf `to` (im selben Batch
 * protokolliert, „Rückgängig“ hängt sie zurück); Vorschläge finden über recordsGone() zur behaltenen Person und Familie.
 * KI-Zugang: note = Begründung fürs Protokoll, probe = alles prüfen und dann verwerfen (Vorschau). Was er anlegt, gilt als Bestand
 * (ohne Ersteller), sonst sähe er es trotz „Lebende ausblenden“ weiter.
 */
function mutate(me, ops, { batch = false, repoint = null, note = null, probe = false } = {}) {
  if (!Array.isArray(ops)) throw httpError(400, 'Ungültige Operationen');
  if (ops.length > 5000) throw httpError(413, 'Zu viele Operationen');
  const v = view(me.user);
  const member = !v.access.admin;
  const day = member ? dayLog(me.user.id) : null;
  if (day?.n > DAY_LOG) throw Object.assign(httpError(429, 'Heute wurde schon sehr viel gespeichert – bitte morgen weitermachen.'), { headers: { 'Retry-After': '3600' } });
  const results = [], done = [];
  const ownUpload = f => db.upload(String(f))?.user_id === me.user.id;
  const text = { n: 0 };
  // v.user trägt die Rollenrechte (caps) – checkOp liest sie zusätzlich aus access
  const ctx = member ? { user: v.user, access: v.access, db, created: new Map(), results, ownUpload } : null;
  const before = member ? { access: v.access, filtered: filtered(me.user, v) } : null;
  const newTodos = member ? ops.filter(o => o?.op === 'create' && o.entity === 'todos').length : 0;
  if (newTodos && before.filtered.todos.length + newTodos > MAX_TODOS) throw httpError(409, 'Mehr als {n} eigene Aufgaben sind nicht möglich – bitte zuerst erledigte löschen.', { n: MAX_TODOS });
  let batchId = null;
  let after = null;
  const version = db.version;
  const write = () => {
    for (const raw of ops) {
      const op = prepareOp(raw, results, batch);
      let verdict = true;
      if (ctx) { checkLengths(op, text); verdict = checkOp(ctx, op); }
      checkRefs(op); // nach checkOp: Mitglieder erfahren nicht, ob es eine verborgene Person gibt
      let r;
      if (op.op === 'create') {
        r = db.create(op.entity, op.data);
        ctx?.created.set(r.id, op.entity);
      } else if (op.op === 'update') {
        if (op.base) checkBase(me, op, ctx ? (before.filtered[op.entity] || []).find(x => x.id === op.id) : db.get(op.entity, op.id));
        r = db.update(op.entity, op.id, op.data, { typing: !batch });
      }
      // Eigener Ort/Quelle/Medium, den auch verborgene Datensätze verwenden: nur lösen statt löschen (kein Orakel)
      else if (verdict && typeof verdict === 'object' && verdict.detach) r = { id: op.id, removed: db.detach(op.entity, op.id, verdict.detach) };
      else r = { id: op.id, removed: db.remove(op.entity, op.id) };
      // Upload gilt ab sofort als verknüpft – auch wenn das Medium vor dem nächsten Aufräumen wieder gelöscht wird
      if (op.entity === 'media' && op.op !== 'delete') for (const f of [r?.file, r?.thumb]) if (f) db.markUploadLinked(f);
      results.push(r);
      done.push(op);
    }
    if (ctx) {
      finishBatch(ctx);
      // Eigene Änderung erweitert nie den eigenen Ausschnitt (z. B. Ehemann als Elternteil der Bezugsperson eintragen)
      const data = baseFor(me.user, db.all());
      const access = computeAccess(v.user, v.grants, data);
      after = { access, filtered: filterTree(data, access, me.user) };
      assertScopeKept(before, after, ctx.created);
      batchId = db.ctx.batchId;
    }
    const merged = !member && repoint && typeof repoint.from === 'string' && typeof repoint.to === 'string'
      && repoint.from !== repoint.to && !db.get('persons', repoint.from) && !!db.get('persons', repoint.to);
    if (merged) db.repointPerson(repoint.from, repoint.to);
    if (done.some(op => op.op === 'delete')) {
      const gone = db.batchRows(db.ctx.batchId).filter(r => r.action === 'delete' && ['persons', 'families'].includes(r.entity));
      mods.suggestions?.recordsGone?.(gone.map(r => JSON.parse(r.before)), merged ? repoint : null);
    }
    if (probe) throw PROBE;
  };
  try { db.tx(write, { userId: me.user.id, note, ...(me.user.ki ? { owner: null } : {}) }); } catch (e) {
    if (probe) db.version = version; // zurückgerollt: Der Datenstand ist der alte, offene Seiten müssen nichts neu laden
    if (e !== PROBE) throw e;
    return [];
  }
  if (!member) return results;
  for (const r of db.batchRows(batchId)) day.n += (r.before?.length || 0) + (r.after?.length || 0);
  // Mitglieder bekommen nur Werte aus ihrem gefilterten Stand (z. B. neutralisierte Kind-Zuordnungen anonymisierter
  // Personen) – nie die Rohzeile aus der Datenbank
  const byId = new Map();
  const rowsOf = e => byId.get(e) || byId.set(e, new Map((after.filtered[e] || []).map(x => [x.id, x]))).get(e);
  const seenBefore = new Map();
  const wasVisible = (e, id) => (seenBefore.get(e) || seenBefore.set(e, new Set((before.filtered[e] || []).map(x => x.id))).get(e)).has(id);
  return results.map((r, i) => {
    const op = done[i];
    if (op.op === 'delete') {
      const removed = {};
      for (const [e, ids] of Object.entries(r.removed || {})) {
        const keep = ids.filter(x => wasVisible(e, x) || ctx.created.has(x));
        if (keep.length) removed[e] = keep;
      }
      return { id: r.id, removed };
    }
    return rowsOf(op.entity).get(r.id) || { id: r.id };
  });
}

/**
 * Vorgangskennung (Kopfzeile X-FT-Vorgang): Geht im Funkloch nur die Antwort verloren, schickt der Browser dieselbe Anfrage
 * mit derselben Kennung noch einmal (anlegen() in public/js/store.js) – dann legt der Server nichts doppelt an, sondern
 * antwortet wie beim ersten Mal. Gemerkt wird je Benutzer, nur im Arbeitsspeicher und ohne Personendaten. Der Inhalt zählt
 * zur Kennung: Eine geänderte Eingabe ist immer ein neuer Vorgang. Ohne Kopfzeile (vor einem Update geöffnete Seiten) wird nichts gemerkt.
 * → null oder { alt: Vermerk des ersten Versuchs | null, merke(vermerk) }
 */
const VORGANG_MS = (TEST_HOOKS && Number(process.env.FT_VORGANG_MS)) || 15 * 60e3;
const VORGANG_MAX = 50; // Vorgänge je Benutzer
const VORGANG_OPS = 500; // größere Stapel (Zusammenführen vieler Orte) legen nichts an und werden nicht gemerkt
const vorgaenge = new Map(); // Benutzer → Map(Schlüssel → { at, wert }), ältester zuerst
function altesVergessen(m) { for (const [k, v] of m) if (Date.now() - v.at > VORGANG_MS) m.delete(k); }
function vorgang(req, me, body) {
  const kennung = String(req.headers['x-ft-vorgang'] || '');
  if (!/^[\w-]{16,64}$/.test(kennung)) return null;
  const key = `${kennung}|${crypto.createHash('sha256').update(`${String(req.url).split('?')[0]}\0${JSON.stringify(body)}`).digest('base64url')}`;
  if (!vorgaenge.has(me.user.id)) vorgaenge.set(me.user.id, new Map());
  const mine = vorgaenge.get(me.user.id);
  altesVergessen(mine);
  return {
    alt: mine.get(key)?.wert ?? null,
    merke(wert) {
      mine.delete(key);
      mine.set(key, { at: Date.now(), wert });
      if (mine.size > VORGANG_MAX) mine.delete(mine.keys().next().value);
    },
  };
}

/**
 * mutate() für Anfragen, die nach einer verlorenen Antwort noch einmal kommen können. Die Antwort von damals gilt nur,
 * solange alles noch so dasteht, wie der erste Versuch es hinterlassen hat (inzwischen gelöscht, rückgängig gemacht oder
 * geändert → neu ausführen). Wurde etwas angelegt, zählt nur das: Die Person zum neuen Foto darf inzwischen weiterbearbeitet
 * sein. Ausgegeben wird der heutige Stand im heutigen Ausschnitt des Benutzers, nichts Gemerktes.
 */
function mutateOnce(req, me, body, ops, opts) {
  const v = vorgang(req, me, body);
  const stand = (e, id) => db.get(e, id)?.updated_at || '';
  const neu = v?.alt?.filter(o => o.neu);
  if (neu && (neu.length ? neu : v.alt).every(o => stand(o.entity, o.id) === o.stand)) {
    const data = isAdmin(me) ? null : filtered(me.user);
    return v.alt.map(o => (o.removed ? { id: o.id, removed: o.removed }
      : (data ? (data[o.entity] || []).find(x => x.id === o.id) : db.get(o.entity, o.id)) || { id: o.id }));
  }
  const results = mutate(me, ops, opts);
  if (v && ops.length <= VORGANG_OPS) v.merke(results.map((r, i) => ({ entity: ops[i].entity, id: r.id, stand: stand(ops[i].entity, r.id), neu: ops[i].op === 'create', removed: r.removed })));
  return results;
}

// ---------- Sicherungen ----------
// Nachts 03:15: Sicherung (übersprungen, wenn Datenbank und Medien seit der letzten geprüften Sicherung unverändert sind –
// mindestens eine je Kalenderwoche immer), danach Probe (Archiv lesbar, integrity_check, Personenzahl) und Rotation.
// Status in backups/.status.json; Mail an die Admins bei Fehlschlag oder wenn die letzte Sicherung > 36 h alt ist (max. 1×/Tag).
// backups/.offsite: Zeitstempel, den ein eigenes Kopierskript nach jeder externen Kopie hineinschreibt.

const BACKUP_DIR = backup.backupDir(DATA);
const STATUS_FILE = path.join(BACKUP_DIR, '.status.json');
const OFFSITE_FILE = path.join(BACKUP_DIR, '.offsite');
const BACKUP_MAX_AGE_H = 36;
const MIN_FREE_MB = Number(process.env.FT_MIN_FREE_MB) || 500; // darunter: Alarm „wenig Speicherplatz“
const STARTED = Date.now();

function readStatus() {
  try { const s = JSON.parse(fs.readFileSync(STATUS_FILE, 'utf8')); return s && typeof s === 'object' && !Array.isArray(s) ? s : {}; } catch { return {}; }
}
let bk = readStatus();
function saveStatus(patch) {
  bk = { ...bk, ...patch };
  try {
    fs.mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });
    fs.writeFileSync(`${STATUS_FILE}.tmp`, JSON.stringify(bk, null, 1), { mode: 0o600 });
    fs.renameSync(`${STATUS_FILE}.tmp`, STATUS_FILE);
  } catch (e) { console.error(lt('Sicherungsstatus nicht speicherbar:'), e.message); }
}
/** Zeitpunkt der letzten externen Kopie (Inhalt von backups/.offsite) oder null. */
function offsiteAt() {
  try {
    const t = Date.parse(fs.readFileSync(OFFSITE_FILE, 'utf8').trim().split(/\s+/)[0]);
    return Number.isNaN(t) ? null : new Date(t).toISOString();
  } catch { return null; }
}
/** Letzte erfolgreiche Sicherung (bzw. Prüfung „unverändert“) in ms – sonst das neueste Archiv, sonst null. */
function lastBackupMs() {
  const a = Date.parse(bk.last_at || '');
  if (!Number.isNaN(a)) return a;
  const newest = backup.listBackups(DATA).find(b => b.type === 'archive');
  return newest ? Date.parse(newest.created_at) : null;
}
/**
 * Status für die Einstellungen: last_at = letzte erfolgreiche Sicherung bzw. Prüfung „unverändert“ (skipped), ok = letzter
 * Versuch gelungen, error = Fehlermeldung (technisch), verified = Probe bestanden, name/archive_at = jüngstes geprüftes Archiv.
 */
function backupStatus() {
  const last = lastBackupMs();
  return {
    last_at: last ? new Date(last).toISOString() : null, ok: bk.ok ?? null, error: bk.error || null, verified: bk.verified ?? null,
    skipped: !!bk.skipped, offsite_at: offsiteAt(), name: bk.name || null, archive_at: bk.archive_at || null, persons: bk.persons ?? null,
    nightly: BACKUPS, max_age_h: BACKUP_MAX_AGE_H,
    missing_files: bk.missing_files || 0, missing_new: Math.max(0, (bk.missing_files || 0) - (bk.media_base || 0)),
  };
}

const backupJobs = new Set(); // laufende Sicherungen/Prüfungen – beim Herunterfahren abwarten
const track = p => { backupJobs.add(p); p.then(() => backupJobs.delete(p), () => backupJobs.delete(p)); return p; };
let backupBusy = false;
/** Archiv anlegen. exclusive: zweite gleichzeitige Anfrage → 409 (Knopf/Nacht); label: Anlass im Namen. */
async function runBackup({ prune = false, label = null, exclusive = true } = {}) {
  if (shuttingDown) throw httpError(503, 'Der Server wird gerade beendet.');
  if (exclusive && backupBusy) throw httpError(409, 'Es läuft bereits eine Sicherung.');
  if (exclusive) backupBusy = true;
  try {
    return await track((async () => {
      const r = await backup.createBackup({ dataDir: DATA, db, label });
      if (!label) checkMissing(r); // vor der Rotation: die letzte vollständige Sicherung darf dann nicht verschwinden
      if (prune) rotate();
      return r;
    })());
  } finally {
    if (exclusive) backupBusy = false;
  }
}
/** Rotation: 14 tägliche, 8 wöchentliche – dazu immer die letzte Sicherung, in der noch keine Datei fehlte (bk.full_name). */
const rotate = () => backup.pruneBackups(DATA, { daily: 14, weekly: 8, protect: bk.full_name ? [bk.full_name] : [] });
/**
 * Fehlen in der Sicherung r mehr Mediendateien als bisher (gelöscht, falscher Ordner)? Dann Warnung im Status, Mail an die
 * Admins, und die letzte Sicherung ohne diese Lücke bleibt. media_base = bekannter Altbestand ohne Datei: meldet nichts.
 */
function checkMissing(r) {
  const n = r.missing_files;
  // Erster Lauf ohne Vergleichswert: vorhandene Lücken gelten als Altbestand – außer es fehlt einfach alles
  const base = bk.media_base ?? (r.media_files ? n : 0);
  const risen = n > base && n > (bk.missing_files ?? base);
  saveStatus({ missing_files: n, ...(n > base ? { media_base: base } : { media_base: n, full_name: r.name }) });
  if (risen) backupAlarm('media', { n: n - base, files: r.missing });
}
function safeFingerprint() {
  try { return backup.fingerprint({ db, dataDir: DATA }); } catch (e) { console.error(lt('Fingerabdruck der Daten fehlgeschlagen:'), e.message); return null; }
}

/**
 * Sichern + Probe, Status fortschreiben. alarm: bei Fehlschlag die Admins benachrichtigen (Nacht, nicht beim Knopf).
 * Als Ganzes in backupJobs: Beim Herunterfahren wird auch die Prüfung samt Status abgewartet, nicht nur das Archiv.
 */
function backupAndVerify(opts = {}) {
  return track(backupAndVerifyRun(opts));
}
async function backupAndVerifyRun({ prune = false, fp = safeFingerprint(), alarm = false } = {}) {
  const at = new Date().toISOString();
  let r;
  try {
    r = await runBackup({ prune });
  } catch (e) {
    if (e.status === 409 || e.status === 503) throw e;
    saveStatus({ last_try_at: at, ok: false, error: String(e?.message || e).slice(0, 300), skipped: false });
    if (alarm) backupAlarm('failed', { detail: e?.message });
    throw e;
  }
  const probe = await track(backup.verifyBackup(path.join(BACKUP_DIR, r.name)));
  saveStatus({
    last_try_at: at, ok: probe.ok, error: probe.ok ? null : probe.error, verified: probe.ok, skipped: false,
    ...(probe.ok ? { last_at: r.created_at, name: r.name, archive_at: r.created_at, persons: probe.persons, fp } : {}),
  });
  if (!probe.ok) {
    console.error(lt('Sicherung {name}: Prüfung fehlgeschlagen – {error}', { name: r.name, error: probe.error }));
    if (alarm) backupAlarm('verify', { detail: probe.error });
  }
  return { ...r, verified: probe.ok, ...(probe.ok ? {} : { verify_error: probe.error }) };
}

/** Nächtliche Sicherung: unverändert seit der letzten geprüften (und Archiv aus dieser Kalenderwoche vorhanden) → überspringen. */
async function nightlyBackup(now = new Date()) {
  const fp = safeFingerprint();
  const { skip, newest } = backup.planNightly({ fp, status: bk, archives: backup.listBackups(DATA), now });
  if (skip && bk.media_base != null) { // nach dem Update einmal sichern: Vergleichswert für fehlende Fotos (checkMissing)
    saveStatus({ last_at: now.toISOString(), last_try_at: now.toISOString(), ok: true, error: null, skipped: true });
    try { rotate(); } catch { /* egal */ }
    return { skipped: true, name: newest.name };
  }
  return backupAndVerify({ prune: true, fp, alarm: true });
}

/** Nächtliche Sicherung um 03:15 Uhr (Zeitzone: TZ) (mit Rotation: 14 tägliche, 8 wöchentliche). */
function scheduleBackups() {
  const next = backup.naechsteUhrzeit(3, 15, Date.now() + 60e3);
  setTimeout(async () => {
    try {
      const r = await nightlyBackup();
      console.log(r.skipped ? lt('Nächtliche Sicherung übersprungen – unverändert seit {name}', r) : r.verified ? lt('Nächtliche Sicherung: {name} (geprüft)', r) : lt('Nächtliche Sicherung: {name} – PRÜFUNG FEHLGESCHLAGEN', r));
    } catch (e) {
      console.error(lt('Nächtliche Sicherung fehlgeschlagen:'), e);
    }
    if (!shuttingDown) scheduleBackups();
  }, Math.min(Math.max(next - Date.now(), 1000), 2 ** 31 - 1)).unref();
}

/** Freier Platz im Datenordner in MB oder null (unbekannt). */
function freeMb() {
  try { const s = fs.statfsSync(DATA); return Math.floor((s.bavail * s.bsize) / 1048576); } catch { return null; }
}
/**
 * Stündlich: letzte erfolgreiche Sicherung älter als 36 h (bzw. seit 36 h Laufzeit keine), externe Kopie (falls je eine
 * angelegt wurde) älter als 2 Tage oder kaum noch Speicherplatz → Alarm.
 */
function checkBackupAge() {
  if (!BACKUPS || shuttingDown) return;
  const ref = lastBackupMs() ?? STARTED;
  if (Date.now() - ref > BACKUP_MAX_AGE_H * 3600e3) backupAlarm('old');
  const off = offsiteAt(), days = off ? Math.floor((Date.now() - Date.parse(off)) / 864e5) : 0;
  if (days >= 2) backupAlarm('offsite', { n: days });
  const free = freeMb();
  if (free != null && free < MIN_FREE_MB) backupAlarm('disk', { n: free });
}

// Texte der Alarm-Mail (Betreff, erster Satz, Rat) – deutsche Schlüssel, übersetzt in der Sprache des Admins. key: eigener
// Zeitstempel im Status, damit diese Hinweise am selben Tag keinen Alarm „Sicherung fehlgeschlagen“ verdrängen.
const ALARM = {
  failed: { subject: N_('Sicherung fehlgeschlagen – {tree}'), lead: (lang, tree) => tr(lang, 'Die nächtliche Sicherung des Stammbaums „{tree}“ ist fehlgeschlagen.', { tree }) },
  verify: { subject: N_('Sicherung fehlerhaft – {tree}'), lead: (lang, tree) => tr(lang, 'Die nächtliche Sicherung des Stammbaums „{tree}“ wurde angelegt, hat aber die Prüfung nicht bestanden.', { tree }) },
  old: {
    subject: N_('Keine aktuelle Sicherung – {tree}'),
    lead: (lang, tree) => {
      const ref = lastBackupMs();
      return ref
        ? trn(lang, Math.floor((Date.now() - ref) / 3600e3), 'Die letzte erfolgreiche Sicherung des Stammbaums „{tree}“ ist {n} Stunde alt.', 'Die letzte erfolgreiche Sicherung des Stammbaums „{tree}“ ist {n} Stunden alt.', { tree })
        : tr(lang, 'Für den Stammbaum „{tree}“ gibt es noch keine erfolgreiche Sicherung.', { tree });
    },
  },
  media: {
    key: 'alert_media_at', subject: N_('Fotos fehlen auf dem Server – {tree}'),
    lead: (lang, tree, n) => trn(lang, n, 'Im Stammbaum „{tree}“ ist {n} Datei (Foto oder Dokument) eingetragen, die auf dem Server nicht mehr zu finden ist.', 'Im Stammbaum „{tree}“ sind {n} Dateien (Fotos oder Dokumente) eingetragen, die auf dem Server nicht mehr zu finden sind.', { tree }),
    hint: N_('Bitte auf dem Server den Ordner data/media prüfen und die fehlenden Dateien aus einer älteren Sicherung zurückkopieren. Die letzte vollständige Sicherung bleibt so lange erhalten.'),
  },
  offsite: {
    key: 'alert_offsite_at', subject: N_('Externe Kopie veraltet – {tree}'),
    lead: (lang, tree, n) => trn(lang, n, 'Die letzte externe Kopie der Sicherungen des Stammbaums „{tree}“ ist {n} Tag alt.', 'Die letzte externe Kopie der Sicherungen des Stammbaums „{tree}“ ist {n} Tage alt.', { tree }),
    hint: N_('Bitte auf dem Server prüfen, ob das Ziel der externen Kopie erreichbar ist (Protokoll: /var/log/{dienst}-offsite.log).'),
  },
  disk: {
    key: 'alert_disk_at', subject: N_('Wenig Speicherplatz auf dem Server – {tree}'),
    lead: (lang, tree, n) => tr(lang, 'Auf dem Server des Stammbaums „{tree}“ sind nur noch {n} MB frei. Ist der Speicher voll, lässt sich nichts mehr eintragen und nichts mehr sichern.', { tree, n }),
    hint: N_('Bitte auf dem Server Platz schaffen, z. B. alte Docker-Images oder nicht mehr benötigte Dateien entfernen.'),
  },
};
/**
 * Mail an alle aktiven Admins (je Zeitstempel höchstens einmal am Tag, über den Status auch nach Neustarts).
 * detail: technische Meldung, n: Zahl im ersten Satz, files: Namen fehlender Dateien (nur in der Mail, nie im Protokoll).
 */
async function backupAlarm(kind, { detail = '', n = 0, files = [] } = {}) {
  if (!BACKUPS) return;
  const { subject, lead, hint, key = 'alert_at' } = ALARM[kind];
  const last = Date.parse(bk[key] || '');
  if (!Number.isNaN(last) && Date.now() - last < 23.5 * 3600e3) return;
  if (!mailOk()) { console.warn(lt('Sicherungs-Alarm ({kind}) – E-Mail ist nicht eingerichtet: {detail}', { kind, detail })); return; }
  const admins = db.users().filter(u => u.role === 'admin' && u.status === 'active' && u.email);
  if (!admins.length) return;
  saveStatus({ [key]: new Date().toISOString(), alert_kind: kind });
  const tree = treeName();
  for (const a of admins) {
    const lang = mailLang(a);
    const text = [
      a.name ? tr(lang, 'Hallo {name},', { name: a.name }) : tr(lang, 'Hallo,'), '',
      lead(lang, tree, n),
      ...(files.length ? ['', tr(lang, 'Fehlende Dateien: {files}', { files: files.join(', ') + (n > files.length ? ' …' : '') })] : []),
      ...(detail ? ['', tr(lang, 'Fehlermeldung: {error}', { error: String(detail).slice(0, 300) })] : []),
      '', hint ? tr(lang, hint, { dienst: KENNUNG }) : tr(lang, 'Bitte in der App unter „Import & Einstellungen“ → „Backups“ nachsehen und „Jetzt sichern“ wählen. Hilft das nicht, auf dem Server das Protokoll prüfen (docker logs {dienst}).', { dienst: KENNUNG }),
      ...(APP_URL ? ['', `${APP_URL}/#/settings`] : []),
      '', tr(lang, 'Diese Nachricht kommt höchstens einmal am Tag.'),
    ].join('\n');
    try {
      await mail.sendMail({ to: { name: a.name || '', address: a.email }, subject: tr(lang, subject, { tree }), text, headers: { 'Auto-Submitted': 'auto-generated' } });
    } catch (e) { console.error(lt('Sicherungs-Alarm per E-Mail fehlgeschlagen:'), e.message); }
  }
}

/** Vor „Ersetzen“/„Wiederherstellen“/„Hinzufügen“: Sicherung mit Anlass → Name, sonst null (dann wird nichts geändert). */
async function backupBefore(label) {
  try {
    return (await runBackup({ label, exclusive: false })).name;
  } catch (e) {
    console.error(lt('Sicherung „{label}“ fehlgeschlagen:', { label }), e);
    return null;
  }
}

const BACKUP_NAME = /^[\w.-]{1,120}\.(tar\.gz|db)$/;

async function backupsApi(req, res, me, method, name) {
  adminOnly(me);
  if (method === 'GET' && !name) return send(res, 200, { backups: backup.listBackups(DATA), status: backupStatus() });
  if (method === 'POST' && !name) return send(res, 200, await backupAndVerify());
  if (method === 'POST' && name === 'nightly' && TEST_HOOKS) return send(res, 200, await nightlyBackup());
  if (method === 'POST' && name === 'hourly' && TEST_HOOKS) { hourly(); return send(res, 200, { ok: true }); }
  if (method === 'GET' && name) {
    needPassword(me);
    if (!BACKUP_NAME.test(name) || name.startsWith('.')) return send(res, 400, { error: 'Ungültiger Name' });
    let stream;
    try { stream = await backup.streamBackup(DATA, name); } catch (e) {
      if (e.status && e.status < 500) throw e;
      if (e.code === 'ENOENT') return send(res, 404, { error: 'Sicherung nicht gefunden' });
      throw e;
    }
    if (!stream) return send(res, 404, { error: 'Sicherung nicht gefunden' });
    logAccess(req, 'backup', me.user, name);
    const type = name.endsWith('.db') ? 'application/vnd.sqlite3' : 'application/gzip';
    res.writeHead(200, { 'Content-Type': type, 'Content-Disposition': attachment(name), 'Cache-Control': 'no-store', ...SEC_HEADERS });
    pipeline(stream, res, err => { if (err && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error(lt('Sicherung herunterladen:'), err.message); });
    return;
  }
  return send(res, 404, { error: 'Unbekannter Endpunkt' });
}

// ---------- E-Mail-Versand: geht er? ----------
// Merkt sich lib/mail.mjs bei jeder Sendung; dazu 5 s nach dem Start und einmal am Tag eine Probe ohne Mail. Der Stand liegt mit im
// Sicherungsstatus, damit „seit“ einen Neustart übersteht. Angezeigt wird eine Störung nur Administratoren (GET /api/mail).

/** Umgebungsvariablen stehen im Container fest, seit er angelegt wurde. */
const MAIL_DOCKER = N_('Läuft sie in Docker, genügt ein Neustart nicht: Erstelle den Container neu, siehe README.');
const MAIL_TROUBLE = { // Ursache → was nicht geht, was zu tun ist (auch als Antwort auf die Testmail)
  login: [N_('Der Mailserver hat die Anmeldung abgelehnt.'), N_('Meistens stimmt das Passwort des Postfachs nicht mehr. Trage auf dem Server das richtige ein (SMTP_USER, SMTP_PASS) und starte die App neu.'), MAIL_DOCKER],
  config: [N_('Die Einstellungen für den Mailserver passen nicht.'), N_('Prüfe auf dem Server SMTP_HOST, SMTP_PORT, SMTP_SECURE und MAIL_FROM und starte die App neu.'), MAIL_DOCKER],
  net: [N_('Der Mailserver ist nicht erreichbar.'), N_('Oft geht es nach einer Weile von selbst wieder. Wenn nicht: Prüfe die Internetverbindung des Servers und dort SMTP_HOST, SMTP_PORT und SMTP_SECURE.')],
  refused: [N_('Der Mailserver nimmt die E-Mails nicht an.'), N_('Meistens passt der Absender nicht zum Postfach, oder die Anmeldung fehlt. Prüfe auf dem Server MAIL_FROM, SMTP_USER und SMTP_PASS und starte die App neu.'), MAIL_DOCKER],
  recipient: [N_('Der Mailserver nimmt deine E-Mail-Adresse nicht an.'), N_('Prüfe sie unter „Benutzer & Profile“.')],
};
const mailWords = (lang, kind) => { const [text, ...advice] = (MAIL_TROUBLE[kind] || MAIL_TROUBLE.net).map(x => tr(lang, x)); return { text, advice: advice.join(' ') }; };
/**
 * shared = Administratoren, die sich mit dem Postfach anmelden, aus dem die App verschickt: Dessen Passwort steht auf dem Server, und wer es
 * kennt, liest dort auch ihre Anmeldelinks.
 */
const mailStatus = lang => {
  const s = mail.mailTrouble(), box = auth.normEmail(process.env.SMTP_USER);
  const shared = box ? db.users().filter(u => u.role === 'admin' && u.status === 'active' && u.email === box).map(u => u.name || u.email) : [];
  return { trouble: s && { kind: s.kind, since: s.since, ...mailWords(lang, s.kind) }, ...(shared.length ? { shared } : {}) };
};

let mailTimer = null, mailSaid = null; // mailSaid: Ursache, die schon im Protokoll steht
function planMailCheck(ms) {
  clearTimeout(mailTimer);
  mailTimer = setTimeout(async () => { if (!shuttingDown) { await mail.mailCheck(); nextMailCheck(); } }, ms).unref();
}
/**
 * Eine Netzstörung öfter prüfen: Dabei meldet sich niemand an. Falsche Zugangsdaten nach einer Stunde noch einmal, falls der Anbieter
 * nur gerade eine Störung hatte, danach nicht öfter als sonst auch.
 */
const nextMailCheck = () => planMailCheck(['net', 'config'].includes(bk.mail?.kind) ? (bk.mail.alarm ? 60 : 15) * 60e3
  : bk.mail?.kind === 'login' && Date.now() - Date.parse(bk.mail.since) < 30 * 60e3 ? 60 * 60e3 : 24 * 3600e3);
function onMailTrouble(now, e) {
  const before = bk.mail;
  saveStatus({ mail: now });
  if (now?.alarm && now.kind !== mailSaid) console.error(lt('E-Mail-Versand gestört: {error}. Administratoren sehen den Hinweis auf der Startseite.', { error: e.message }));
  if (!now && before?.alarm) console.log(lt('E-Mail-Versand geht wieder.'));
  mailSaid = now?.alarm ? now.kind : null;
  nextMailCheck();
}
if (mail.watchMail(bk.mail, onMailTrouble)) {
  // Startet die App nach einer Ablehnung immer wieder neu, bleiben zehn Minuten zwischen zwei Anmeldungen
  const again = bk.mail?.kind === 'login' ? Date.parse(bk.mail.at) + 10 * 60e3 - Date.now() : 0;
  planMailCheck(Math.min(Math.max(again || 0, 5e3), 10 * 60e3));
}

const testMails = new auth.Throttle({ free: 1, base: 60e3, max: 60 * 60e3, window: 60 * 60e3 }); // alle Administratoren zusammen
/** GET /api/mail → { trouble: { kind, since, text, advice } | null }; POST /api/mail/test → { sent, to } bzw. { sent: false, text, advice } und trouble */
async function mailApi(req, res, me, method, sub) {
  adminOnly(me);
  const lang = res.ftLang;
  if (method === 'GET' && !sub) return send(res, 200, mailStatus(lang));
  if (method === 'POST' && sub === 'test') {
    if (!mailOk()) throw httpError(409, 'Für den E-Mail-Versand ist auf dem Server nichts eingerichtet.');
    auth.throttled([[testMails, 'test']]);
    testMails.fail('test'); // jede zählt, auch eine gelungene
    const to = me.user.email, tree = treeName();
    try {
      await mail.sendMail({
        to: { name: me.user.name || '', address: to }, subject: tr(lang, 'Testmail – {tree}', { tree }), headers: { 'Auto-Submitted': 'auto-generated' },
        text: tr(lang, 'Diese E-Mail hast du dir selbst aus dem Stammbaum „{tree}“ geschickt. Der Versand funktioniert.', { tree }),
      }, { force: true });
      return send(res, 200, { sent: true, to, ...mailStatus(lang) });
    } catch (e) {
      console.error(lt('Testmail fehlgeschlagen:'), e.message);
      return send(res, 200, { sent: false, ...mailWords(lang, e.kind), ...mailStatus(lang) });
    }
  }
  return send(res, 404, { error: 'Unbekannter Endpunkt' });
}

// ---------- API ----------

/**
 * Kontext für Erweiterungsmodule (lib/suggestions.mjs, lib/digest.mjs, loginLinkApi in lib/auth.mjs).
 * send(res, status, body, headers), readJSON(req, limit), view(user)/filtered(user) mit der Benutzerzeile (ctx.me.user).
 */
function modCtx(req, res, me, method, parts) {
  return {
    req, res, me, method, parts, lang: res.ftLang, db, send, readJSON, httpError, view, filtered, allData,
    baseUrl: trustedBaseUrl(req), appUrl: APP_URL, mailOk, treeName, storeUpload: opts => storeUpload(req, me, opts), signedIn: (u, how, known) => signedIn(req, u, how, known),
  };
}
/** Modul-Funktion ausführen; antwortet sie nicht selbst: zurückgegebenes Objekt als JSON, sonst 404. */
async function runModule(fn, req, res, me, method, parts) {
  if (typeof fn !== 'function') return send(res, 404, { error: 'Unbekannter Endpunkt' });
  const r = await fn(modCtx(req, res, me, method, parts));
  if (res.headersSent || res.writableEnded) return;
  if (r && typeof r === 'object') return send(res, 200, r);
  return send(res, 404, { error: 'Unbekannter Endpunkt' });
}

/**
 * Inhalts-Kennung des gefilterten Stands eines Mitglieds (Datensatz + Rechte, ohne Sprache): ändert sich nur, wenn sich
 * sein Ausschnitt ändert – Änderungen an verborgenen Personen oder fremden Konten bleiben unsichtbar (kein Zähler). Vom Hinweis
 * auf Verborgene geht deshalb nur ein, an wem er steht, nie die Anzahl.
 */
function contentTag(user, v = view(user)) {
  v.tag ||= crypto.createHash('sha256').update(JSON.stringify(filtered(user, v))).update('\0').update(JSON.stringify(treePerm(v.access)))
    .update(v.access.hint ? `\0${v.access.hint}` : '').digest('base64url').slice(0, 24);
  return v.tag;
}
/**
 * Anzahl Verborgener für den Hinweis im Baum (null ohne Schalter im Profil): je Konto nur einmal am Tag gezählt und wenn ein
 * Administrator seine Profile ändert. Sonst verriete die Zahl den Augenblick jeder Eintragung – auch bei gleichem contentTag,
 * denn neu aufgebaut wird die Antwort schon für eine andere Sprache oder eine eigene Aufgabe.
 */
let hints = { day: '', of: new Map() }; // user id → { key, hidden }
function hiddenFor(user, v, day) {
  if (!v.access.hint) return null;
  if (hints.day !== day) hints = { day, of: new Map() };
  const key = JSON.stringify(v.grants);
  let h = hints.of.get(user.id);
  if (h?.key !== key) hints.of.set(user.id, (h = { key, hidden: hiddenBehind(v.access) }));
  const shown = v.access.hint.filter(id => h.hidden[id]);
  return shown.length ? Object.fromEntries(shown.map(id => [id, h.hidden[id]])) : null;
}
/**
 * Datenstand für GET /api/version und X-FT-Version: Admins der globale Zähler, Mitglieder die Inhalts-Kennung ihres
 * Ausschnitts; dazu der Stand des eigenen Kontos.
 */
function versionOf(user, v = view(user)) {
  return `${v.access.admin ? `${BOOT}.${db.dataVersion()}` : contentTag(user, v)}|${user.updated_at || ''}`;
}

// GET /api/tree: komprimiert je Benutzer zwischengespeichert, ETag aus Datenstand, Benutzer und Sprache (304 ohne Inhalt)
const treeCache = new Map(); // user id → { etag, json, br?, used }
function sendTree(req, res, me) {
  const v = view(me.user);
  const lang = res.ftLang || 'de';
  const day = new Date().toISOString().slice(0, 10); // „lebend“ hängt (selten) vom Datum ab
  // Mitglieder: aus dem Inhalt ihres Ausschnitts (keine Spur von Änderungen außerhalb), Admins: aus dem Datenstand
  const base = v.access.admin ? `${BOOT}|${v.key}` : `${contentTag(me.user, v)}|${me.user.updated_at || ''}`;
  const etag = `W/"${crypto.createHash('sha256').update(`${base}|${me.user.id}|${lang}|${day}`).digest('base64url').slice(0, 27)}"`;
  const h = { 'Cache-Control': 'private, no-cache', ETag: etag, Vary: 'Accept-Encoding', 'X-FT-Version': versionOf(me.user, v), ...SEC_HEADERS };
  if (etagMatch(req.headers['if-none-match'], etag)) { res.writeHead(304, h); return res.end(); }
  let c = treeCache.get(me.user.id);
  if (!c || c.etag !== etag) {
    const hidden = hiddenFor(me.user, v, day);
    c = { etag, json: Buffer.from(JSON.stringify({ ...anonNames(filtered(me.user, v), lang), perm: { ...treePerm(v.access), ...(hidden ? { hidden } : {}) } })) };
    treeCache.set(me.user.id, c);
  }
  c.used = Date.now();
  const enc = req.method === 'HEAD' || c.json.length < COMPRESS_MIN ? null : pickEncoding(req);
  // Brotli (fast alle Browser) zwischenspeichern, gzip nur bei Bedarf erzeugen
  const data = enc === 'br' ? (c.br ||= compress(c.json, 'br')) : enc ? compress(c.json, enc) : c.json;
  res.writeHead(200, { 'Content-Type': 'application/json', ...h, ...(enc ? { 'Content-Encoding': enc } : {}), 'Content-Length': data.length });
  res.end(data);
}

/**
 * GET /api/health – ohne Anmeldung nur { ok, version } (503, wenn die Datenbank-Prüfung scheitert). Einzelheiten nur für
 * Anfragen vom eigenen Rechner (Docker-HEALTHCHECK) und angemeldete Admins. Keine Personendaten.
 */
let health = { at: 0, db: null };
function healthApi(req, res) {
  if (Date.now() - health.at > 30e3) health = { at: Date.now(), db: db.quickCheck() };
  const ok = !!health.db && !shuttingDown;
  const out = { ok, version: APP_VERSION };
  if (auth.isLocalRequest(req) || isAdmin(currentUser(req, res))) {
    const ref = lastBackupMs();
    const disk = freeMb();
    Object.assign(out, {
      db: health.db ? 'ok' : 'error',
      backup_age_h: ref ? Math.round((Date.now() - ref) / 360e3) / 10 : null,
      backup_ok: bk.ok ?? null,
      disk_free_mb: disk,
      uptime_s: Math.round(process.uptime()),
    });
  }
  return send(res, ok ? 200 : 503, out);
}

/**
 * Geburtstage und Hochzeitstage für den eigenen Kalender – nur angemeldet und nur aus dem eigenen Ausschnitt.
 * GET /api/calendar → { near, all } (Anzahl der Termine; near = null ohne „Das bin ich“)
 * GET /api/calendar.ics?scope=near|all[&lang=] → Datei (der Link kann die Sprache nicht als Kopfzeile mitschicken)
 */
function calendarApi(res, me, url, file) {
  const data = filtered(me.user);
  const self = data.persons.find(p => p.id === me.user.person_id && !p.anonymized)?.id || null;
  if (!file) return send(res, 200, { near: self ? calendarEntries(data, { near: self }).length : null, all: calendarEntries(data).length });
  const near = url.searchParams.get('scope') === 'near';
  const lang = isLang(url.searchParams.get('lang')) ? url.searchParams.get('lang') : res.ftLang;
  if (near && !self) throw httpError(400, 'Für „Nahe Familie“ muss dein Konto mit einer Person verknüpft sein.');
  const entries = calendarEntries(data, { near: near ? self : null });
  if (!entries.length) throw httpError(404, 'Es gibt noch keine Geburtstage oder Hochzeitstage mit vollständigem Datum.');
  logAccess(res.req, 'export', me.user, 'calendar', entries.length);
  const name = tr(lang, '{tree} – Geburtstage & Hochzeitstage', { tree: treeName() });
  return send(res, 200, calendarFile(entries, { lang, name }), { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': attachment(`${fileName(name)}.ics`) });
}

/**
 * POST /api/offline → Gerüst der Offline-Datei (Programm ohne jede Angabe aus dem Stammbaum), dazu ein Eintrag im
 * Änderungsprotokoll. Letzter Schritt beim Erstellen: Die Daten hat der Browser da schon (GET /api/export/json, /media/…).
 */
let offlineShell = null; // einmal je Serverstart erzeugt; komprimiert je Kodierung
function offlineApi(res, me) {
  const v = view(me.user);
  if (!permsOf(v.user, v.access).canExport) throw httpError(403, 'Der Export ist für diesen Zugang nicht freigegeben.');
  offlineShell ||= { raw: Buffer.from(buildShell(PUBLIC).html) };
  const enc = pickEncoding(res.req);
  const body = enc ? (offlineShell[enc] ||= compress(offlineShell.raw, enc)) : offlineShell.raw;
  db.tx(() => db.logRaw('export', 'offline', 'Offline-Datei erstellt'), { userId: me.user.id });
  logAccess(res.req, 'export', me.user, 'offline');
  return send(res, 200, body, enc ? { 'Content-Encoding': enc, Vary: 'Accept-Encoding' } : {});
}

async function api(req, res, url) {
  let parts;
  try { parts = url.pathname.split('/').filter(Boolean).slice(1).map(decodeURIComponent); } catch { return send(res, 400, { error: 'Ungültige Anfrage' }); }
  const [a, b, c] = parts;
  const method = req.method;

  // ---- ohne Anmeldung ----
  if (a === 'health' && !b && (method === 'GET' || method === 'HEAD')) return healthApi(req, res);
  if (a === 'setup') return setupApi(req, res, method);
  // Anmeldelink per E-Mail (lib/auth.mjs, falls vorhanden)
  if (a === 'auth' && b === 'link') return runModule(auth.loginLinkApi, req, res, null, method, parts);
  if (a === 'auth') return authApi(req, res, method, b, c); // /auth/password prüft die Anmeldung selbst
  // Familienbrief abbestellen: Link aus der Mail, ohne Anmeldung (ctx.me = null)
  if (a === 'notify' && b === 'unsubscribe') return runModule(mods.digest?.notifyApi, req, res, null, method, parts);
  if (a === 'logout' && method === 'POST') return logout(req, res); // Kurzform von /api/auth/logout
  if (a === 'session' && method === 'GET') { // nur: angemeldet oder nicht
    const s = currentUser(req, res);
    return send(res, 200, { auth: true, ok: !!s, setup: db.countUsers() === 0 });
  }

  const me = currentUser(req, res);
  if (!me) return send(res, 401, { error: 'Anmeldung erforderlich' });
  res.ftLang = langOf(req, me.user); // ohne X-FT-Lang: gespeicherte Sprache des Kontos
  const admin = isAdmin(me);

  if (a === 'me' && !b) {
    if (method === 'GET') return send(res, 200, meInfo(req, me));
    if (method === 'PUT') {
      // Profil: Name und eigene Startperson; „Das bin ich“ nur für Admins (gibt Bearbeitungsrechte)
      const body = await readJSON(req, 64 * 1024);
      const f = {};
      if ('name' in body) f.name = cleanName(body.name) || me.user.name;
      if ('lang' in body) f.lang = isLang(body.lang) ? body.lang : null;
      if ('start_person_id' in body) {
        const pid = body.start_person_id ? String(body.start_person_id) : null;
        if (pid && !view(me.user).access.visible.has(pid)) throw httpError(400, 'Person nicht gefunden');
        f.start_person_id = pid;
      }
      if ('person_id' in body) {
        if (!admin) throw httpError(403, 'Nur der Administrator kann „Das bin ich“ ändern.');
        f.person_id = checkPerson(body.person_id);
      }
      me.user = db.updateUser(me.user.id, f);
      return send(res, 200, meInfo(req, me));
    }
  }

  if (a === 'tree' && (method === 'GET' || method === 'HEAD') && !b) return sendTree(req, res, me);
  // Leichte Prüfung „hat sich etwas geändert?“ (App: bei Rückkehr und alle 5 min)
  if (a === 'version' && method === 'GET' && !b) return send(res, 200, { v: versionOf(me.user) });
  // Erweiterungsmodule (fehlt eines → 404)
  if (a === 'suggestions') return runModule(mods.suggestions?.suggestionsApi, req, res, me, method, parts);
  if (a === 'notify') return runModule(mods.digest?.notifyApi, req, res, me, method, parts);

  if (a === 'changes') {
    adminOnly(me);
    if (method === 'GET' && !b) {
      const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit'), 10) || 200, 1), 5000);
      const before = parseInt(url.searchParams.get('before'), 10);
      return send(res, 200, db.changes(limit, Number.isFinite(before) ? before : null));
    }
    if (method === 'POST' && b && c === 'undo') return send(res, 200, db.undo(b, me.user.id, (await readJSON(req, 4096)).ts));
    if (method === 'POST' && b && c === 'purge-file') return send(res, 200, purgeMediaFile(b, me));
    return send(res, 404, { error: 'Unbekannter Endpunkt' });
  }

  if (a === 'settings' && method === 'PUT') {
    const body = await readJSON(req);
    if (!admin) {
      // Mitglieder: nur die eigene Hauptperson – sie wird am Benutzer gespeichert, nicht global
      const keys = Object.keys(body);
      if (keys.length !== 1 || keys[0] !== 'start_person') throw httpError(403, DENIED);
      const pid = body.start_person ? String(body.start_person) : null;
      if (pid && !view(me.user).access.visible.has(pid)) throw httpError(403, DENIED);
      me.user = db.updateUser(me.user.id, { start_person_id: pid });
      return send(res, 200, filtered(me.user).settings);
    }
    return send(res, 200, db.tx(() => db.setSettings(body), { userId: me.user.id }));
  }

  if (a === 'batch' && method === 'POST') {
    const body = await readJSON(req);
    const repoint = body.repoint && typeof body.repoint === 'object' ? body.repoint : null;
    return send(res, 200, mutateOnce(req, me, body, body.ops || [], { batch: true, repoint }));
  }

  if (a === 'upload' && method === 'POST') {
    const uv = view(me.user);
    if (!permsOf(uv.user, uv.access).canUpload) throw httpError(403, DENIED);
    const name = url.searchParams.get('name') || 'datei.bin';
    let ext = path.extname(name).toLowerCase().replace(/[^a-z0-9.]/g, '');
    if (!ext || ext.length > 6) ext = '.bin';
    return send(res, 200, await storeUpload(req, me, { ext }));
  }

  if (a === 'export' && (b === 'gedcom' || b === 'json') && method === 'GET') {
    const v = view(me.user);
    if (!permsOf(v.user, v.access).canExport) throw httpError(403, 'Der Export ist für diesen Zugang nicht freigegeben.');
    if (admin) needPassword(me);
    // Mitglieder exportieren nur ihren (gefilterten) Ausschnitt
    const data = filtered(me.user, v);
    logAccess(req, 'export', me.user, b, data.persons.length);
    const tree = data.settings?.tree_name || NAME;
    if (b === 'gedcom') {
      const text = exportGedcom(data, {
        // Private Personen kann nur der Administrator mit ausgeben – Mitglieder nie, egal was der Link verlangt
        treeName: tree, includePrivate: admin && url.searchParams.get('private') !== '0', living: url.searchParams.get('living') !== '0',
        anonName: tr(res.ftLang, ANON_NAME),
      });
      return send(res, 200, text, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': attachment(`${fileName(tree)}.ged`) });
    }
    const body = JSON.stringify({ format: KENNUNG, version: 1, exported_at: new Date().toISOString(), ...anonNames(admin && url.searchParams.get('private') !== '0' ? data : dropPrivate(data), res.ftLang) }, null, 1);
    return send(res, 200, body, { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="${KENNUNG}-backup-${new Date().toISOString().slice(0, 10)}.json"` });
  }
  if (a === 'offline' && method === 'POST' && !b) return offlineApi(res, me);
  if ((a === 'calendar' || a === 'calendar.ics') && method === 'GET' && !b) return calendarApi(res, me, url, a === 'calendar.ics');
  // Importe: ?dry=1 liefert nur { persons_now, persons_new, known } für die Rückfrage (known = beim Hinzufügen vermutlich
  // schon vorhanden). Jeder Import sichert vorher selbst („…-vor-ersetzen“/„…-vor-import“, Name in { backup }) und ändert
  // nichts, wenn die Sicherung scheitert – rückgängig machen lässt sich ein Import nicht.
  const dry = url.searchParams.get('dry') === '1';
  const replaceFailed = () => send(res, 503, { error: 'Die Sicherung vor dem Ersetzen ist fehlgeschlagen – es wurde nichts geändert.' });
  if (a === 'import' && b === 'gedcom' && method === 'POST') {
    adminOnly(me);
    const raw = await readBody(req);
    const replace = url.searchParams.get('mode') === 'replace';
    if (dry) {
      let text = '', known = 0;
      try {
        text = decodeGedcom(raw);
        if (!replace) known = countKnown(raw, allData());
      } catch { /* unlesbar → 0 */ }
      return send(res, 200, { persons_now: allData().persons.length, persons_new: (text.match(/^[ \t]*0[ \t]+@[^@\r\n]+@[ \t]+INDI\b/gm) || []).length, known, replace });
    }
    needPassword(me);
    const saved = await backupBefore(replace ? backup.ANLASS.ersetzen : backup.ANLASS.import);
    if (!saved) return replace ? replaceFailed() : send(res, 503, { error: 'Die Sicherung vor dem Import ist fehlgeschlagen – es wurde nichts geändert.' });
    // Importierte Datensätze gelten als Bestand (created_by = NULL), protokolliert wird der Admin
    const stats = db.tx(() => importGedcom(db, raw, { replace }), { userId: me.user.id, owner: null });
    return send(res, 200, { ...stats, backup: saved, ...accessWarnings(res.ftLang) });
  }
  if (a === 'import' && b === 'json' && method === 'POST') {
    adminOnly(me);
    const data = await readJSON(req, FILE_LIMIT);
    if (!KENNUNGEN.includes(data.format)) throw httpError(400, 'Keine {app}-Sicherung', { app: NAME });
    // Fehlerhafte Sicherung abweisen, bevor (in der Transaktion) gelöscht wird
    for (const e of Object.keys(ENTITIES)) {
      if (data[e] != null && (!Array.isArray(data[e]) || data[e].some(r => !r || typeof r !== 'object'))) throw httpError(400, 'Sicherung fehlerhaft ({entity})', { entity: e });
    }
    if (dry) return send(res, 200, { persons_now: allData().persons.length, persons_new: (data.persons || []).length, replace: true });
    needPassword(me);
    const saved = await backupBefore(backup.ANLASS.ersetzen);
    if (!saved) return replaceFailed();
    db.tx(() => {
      db.wipe();
      // Zeitstempel und Ersteller übernehmen, damit „Erstellt/Geändert“ und Freigaben erhalten bleiben
      for (const e of Object.keys(ENTITIES)) for (const row of data[e] || []) db.create(e, row, { log: false, keepTimestamps: true });
      if (data.settings && typeof data.settings === 'object') db.setSettings(data.settings, { log: false });
      db.logRaw('import', 'json', 'Sicherung wiederhergestellt');
    }, { userId: me.user.id, owner: null });
    return send(res, 200, { ok: true, backup: saved, ...accessWarnings(res.ftLang) });
  }

  if (a === 'users') return usersApi(req, res, me, method, b, c);
  if (a === 'roles') return rolesApi(req, res, me, method, b);
  if (a === 'profiles') return profilesApi(req, res, me, method, b);
  if (a === 'grants' && b === 'preview' && method === 'POST') {
    adminOnly(me);
    const body = await readJSON(req, 64 * 1024);
    const grant = body.grant && typeof body.grant === 'object' ? body.grant : body;
    return send(res, 200, previewGrant(grant, allData(), { unnamed: tr(res.ftLang, 'Unbenannt') }));
  }
  if (a === 'backups') return backupsApi(req, res, me, method, b);
  // Zugriffsprotokoll: GET /api/access?limit&before → [{ id, ts, kind, user_name, key_name, ip, detail, n }], neueste zuerst
  if (a === 'access' && method === 'GET' && !b) {
    adminOnly(me);
    const num = k => parseInt(url.searchParams.get(k), 10), before = num('before');
    return send(res, 200, db.accesses(Math.min(Math.max(num('limit') || 200, 1), 1000), Number.isFinite(before) ? before : null));
  }
  if (a === 'ki' && ki) { adminOnly(me); return ki.api({ req, res, me, method, parts, readJSON, baseUrl: baseUrl(req) }); }
  if (a === 'mail' && !c) return mailApi(req, res, me, method, b);

  if (Object.hasOwn(ENTITIES, a)) {
    if (method === 'POST' && !b) {
      const data = await readJSON(req);
      return send(res, 200, mutateOnce(req, me, data, [{ op: 'create', entity: a, data }])[0]);
    }
    if (method === 'PUT' && b) return send(res, 200, mutate(me, [{ op: 'update', entity: a, id: b, data: await readJSON(req) }])[0]);
    if (method === 'DELETE' && b) {
      const removed = mutate(me, [{ op: 'delete', entity: a, id: b }])[0].removed;
      // Admin: Hinweis, wenn „Das bin ich“/Freigaben jetzt ins Leere zeigen
      return send(res, 200, { removed, ...(admin && a === 'persons' ? accessWarnings(res.ftLang, 'delete') : {}) });
    }
    if (method === 'GET' && b) {
      // Mitglieder: nur aus dem eigenen Ausschnitt
      const row = admin ? db.get(a, b) : (anonNames({ [a]: filtered(me.user)[a] || [] }, res.ftLang)[a]).find(r => r.id === b);
      return row ? send(res, 200, row) : send(res, 404, { error: 'Nicht gefunden' });
    }
  }
  return send(res, 404, { error: 'Unbekannter Endpunkt' });
}

/** HSTS nur, wenn die Anfrage nachweislich per https kam (TLS oder X-Forwarded-Proto vom vertrauenswürdigen Proxy). */
function viaHttps(req) {
  if (req.socket?.encrypted) return true;
  return auth.fromTrustedProxy(req) && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'https';
}

/** Meldungen zu dbTrouble() – alles andere bleibt „Serverfehler“ (keine internen Angaben an den Client). */
const TROUBLE = {
  busy: N_('Der Stammbaum wird gerade von einem anderen Vorgang geändert – bitte gleich noch einmal versuchen.'),
  full: N_('Auf dem Server ist kein Speicherplatz mehr frei – gerade lässt sich nichts speichern. Bitte dem Administrator Bescheid geben.'),
};

const server = http.createServer(async (req, res) => {
  res.ftLang = langOf(req);
  hintProxy(req);
  if (viaHttps(req)) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  try {
    let url;
    try { url = new URL(req.url, 'http://x'); } catch { return send(res, 400, tr(res.ftLang, 'Ungültige Anfrage')); }
    if (url.pathname.startsWith('/api/')) {
      // Schutz gegen CSRF: schreibende Anfragen brauchen den eigenen Header (erzwingt CORS-Preflight). Ausnahme: Abbestellen
      // des Familienbriefs per Knopf/Mailprogramm (RFC 8058) – wirkt nur mit dem geheimen Token, nie über die Sitzung.
      const unsub = req.method === 'POST' && url.pathname === '/api/notify/unsubscribe';
      if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers['x-ft'] !== '1' && !unsub) return send(res, 403, { error: 'Ungültige Anfrage' });
      return await api(req, res, url);
    }
    if (/^\/mcp\/?$/.test(url.pathname) && ki) return await ki.handle(req, res);
    // MCP-Programme suchen hier nach einer Anmeldung mit OAuth: ehrlich „nicht gefunden“ statt der Startseite
    if (/^\/(?:mcp\/?$|\.well-known\/oauth-)/.test(url.pathname) || (ki && /^\/(?:\.well-known\/openid-configuration|register$)/.test(url.pathname))) return send(res, 404, tr(res.ftLang, 'Nicht gefunden'));
    if (url.pathname.startsWith('/media/')) {
      const me = currentUser(req, res);
      if (!me) return send(res, 401, tr(res.ftLang, 'Anmeldung erforderlich'));
      const rel = url.pathname.slice('/media/'.length);
      let file = safeJoin(MEDIA, rel);
      if (!file) return send(res, 400, tr(res.ftLang, 'Ungültiger Pfad'));
      if (path.basename(file).startsWith(PART)) return send(res, 404, tr(res.ftLang, 'Nicht gefunden'));
      // Mitglieder: nur Dateien sichtbarer Medien (bzw. eigene, noch nicht verknüpfte Uploads) – sonst „nicht gefunden“.
      // Ausgeliefert wird genau die Datei des sichtbaren Mediums (nicht eine Schreibvariante des angefragten Namens).
      if (!isAdmin(me)) {
        const stored = mediaFileName(filtered(me.user), rel);
        const up = !stored && db.upload(`media/${path.basename(file)}`);
        if (stored) file = mediaPath(stored);
        else if (!up || up.user_id !== me.user.id || path.relative(MEDIA, file) !== path.basename(file)) return send(res, 404, tr(res.ftLang, 'Nicht gefunden'));
        if (!file) return send(res, 404, tr(res.ftLang, 'Nicht gefunden'));
      }
      const ext = path.extname(file).toLowerCase(), inline = INLINE_MEDIA.has(ext);
      // Hochgeladenes darf nie als Programm der App gelten (PAGE_CSP erlaubt Skripte von hier): neutrale Art, außer bei Bildern (SVG)
      const type = /^image\//.test(MIME[ext]) ? MIME[ext] : 'application/octet-stream';
      // Einen Tag im Browser (nur privat), danach Nachfrage per ETag (304) – so wirken entzogene Rechte nicht lange nach
      return serveFile(req, res, file, { cache: true, headers: inline ? {} : { 'Content-Type': type, 'Content-Disposition': 'attachment', 'Content-Security-Policy': "sandbox; frame-ancestors 'self'" } });
    }
    // Punkt-Dateien/-Ordner (/.env, /.git/…, auch %2e-kodiert oder versehentlich mitgepackte .DS_Store) nie ausliefern
    // und nicht auf die App zurückfallen lassen (sonst melden Sicherheits-Scanner „.env gefunden“). /.well-known/…
    // (z. B. change-password der Passwortmanager) bleibt bei der App.
    const segs = url.pathname.split('/').map(seg => { try { return decodeURIComponent(seg); } catch { return seg; } });
    if (segs.some((seg, i) => seg.startsWith('.') && !(i === 1 && seg === '.well-known'))) return send(res, 404, tr(res.ftLang, 'Nicht gefunden'));
    if (isStaleModule(url.pathname)) return send(res, 200, STALE_VIEW, { 'Content-Type': MIME['.js'] });
    const file = safeJoin(PUBLIC, (url.pathname === '/' ? '/index.html' : VERSIONED.exec(url.pathname)?.[2] || url.pathname).slice(1));
    if (!file || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      // Fehlende Dateien (mit Endung) und /api ohne Route ehrlich als 404 – nur „Seiten“ fallen auf die App zurück
      if (path.extname(url.pathname) || /^\/api(\/|$)/i.test(url.pathname)) return send(res, 404, tr(res.ftLang, 'Nicht gefunden'));
      return serveIndex(req, res);
    }
    return file === INDEX_FILE ? serveIndex(req, res) : file === MANIFEST_FILE ? serveManifest(req, res) : serveFile(req, res, file);
  } catch (e) {
    const trouble = e.status ? null : dbTrouble(e);
    const status = e.status || (trouble ? 503 : 500);
    if (status >= 500) console.error(trouble ? `${req.method} ${String(req.url).split('?')[0]}: ${e.message}` : e);
    // Interne Meldungen (Pfade, SQL) nicht an den Client geben
    if (!res.headersSent) send(res, status, { error: trouble ? TROUBLE[trouble] : status >= 500 ? N_('Serverfehler') : e.message, errorParams: status >= 500 ? undefined : e.params, ...(status < 500 ? e.data : null) }, e.headers || {});
    else res.destroy();
  }
});

// Sicherheitsnetz: ein einzelner fehlerhafter Request darf nie den ganzen Server beenden
process.on('unhandledRejection', e => console.error(lt('Unbehandelter Fehler:'), e));

// Aufräumen: abgelaufene Sitzungen/Tokens, alte Upload-Vermerke, Bremsen
function hourly() {
  try {
    db.purgeExpired();
    purgeUploads(); // unverknüpfte Uploads nach 24 h löschen
    // Nicht während einer Sicherung: Sie liest die Dateien womöglich gerade
    if (!backupJobs.size) mods.suggestions?.purgeSuggestionPhotos?.({ inUse: f => fileReferenced(f) || db.fileInChanges(f), remove: dropFile });
    purgeParts();
    auth.pruneConfirmed();
    for (const g of [ipGuard, accountGuard, accountAll, tokenGuard, forgotGuard, resetMails]) g.prune();
    for (const [id, w] of written) if (Date.now() - w.since > 864e5) written.delete(id);
    for (const [id, m] of vorgaenge) { altesVergessen(m); if (!m.size) vorgaenge.delete(id); }
    // Zwischenspeicher je Benutzer: Gelöschte und seit über einer Stunde unbenutzte Einträge verwerfen (Speicher)
    const idle = Date.now() - 3600e3;
    for (const [id, c] of treeCache) if (!db.user(id) || !(c.used > idle)) treeCache.delete(id);
    for (const [id, v] of views) if (!db.user(id) || !(v.used > idle)) views.delete(id);
  } catch (e) { console.error(lt('Aufräumen fehlgeschlagen:'), e.message); }
  checkBackupAge(); // Alarm: Sicherung oder externe Kopie zu alt, Speicher fast voll
}
setInterval(hourly, 3600e3).unref();
// Bei voller Platte nicht schon am Start scheitern – ansehen geht auch dann
try { purgeParts(); db.purgeExpired(); } catch (e) { console.error(lt('Aufräumen beim Start fehlgeschlagen:'), e.message); }
if (BACKUPS) scheduleBackups();
auth.burnTime('').catch(() => {}); // Vergleichs-Hash für unbekannte Konten vorab berechnen

// Familienbrief und Admin-Zusammenfassung: stündlich prüfen (digestTick ist idempotent); FT_DIGEST=0 schaltet ab
let digestJob = null; // laufender Durchgang – beim Herunterfahren abwarten (sonst ginge derselbe Brief nach dem Neustart noch einmal hinaus)
function runDigest() {
  if (!DIGEST || shuttingDown || digestJob || typeof mods.digest?.digestTick !== 'function') return digestJob;
  digestJob = (async () => {
    try {
      await mods.digest.digestTick({ db, allData, view, filtered, appUrl: APP_URL, treeName, now: new Date() });
    } catch (e) {
      console.error(lt('Familienbrief/Zusammenfassung fehlgeschlagen:'), e);
    } finally { digestJob = null; }
  })();
  return digestJob;
}
if (DIGEST && mods.digest) {
  setTimeout(runDigest, 90e3).unref();
  setInterval(runDigest, 3600e3).unref();
}

/**
 * Sauberes Beenden (docker stop/deploy): keine neuen Verbindungen, laufende Anfragen kurz abwarten, laufende Sicherung
 * samt Prüfung, Familienbrief-Durchgang und Vorschlags-Mails abwarten – alles zusammen höchstens 50 s, also innerhalb
 * von stop_grace_period (60 s, docker-compose.yml) –, Datenbank schließen (WAL-Checkpoint) und mit 0 beenden.
 */
const SHUTDOWN_MAX_MS = 50e3;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  const deadline = Date.now() + SHUTDOWN_MAX_MS;
  const left = () => Math.max(0, deadline - Date.now());
  console.log(lt('{signal}: Server wird beendet …', { signal }));
  const closed = new Promise(r => server.close(() => r()));
  server.closeIdleConnections?.();
  await Promise.race([closed, sleep(5000)]);
  server.closeAllConnections?.();
  // Neue Jobs können während des Wartens entstehen (Prüfung nach dem Archiv) – so lange wiederholen, bis nichts mehr läuft
  let said = false;
  while ((backupJobs.size || digestJob) && left() > 0) {
    if (!said && backupJobs.size) { console.log(lt('Warte auf laufende Sicherung …')); said = true; }
    await Promise.race([Promise.allSettled([...backupJobs, digestJob].filter(Boolean)), sleep(left())]);
  }
  if (typeof mods.suggestions?.flushSuggestionMails === 'function' && left() > 0) {
    await Promise.race([mods.suggestions.flushSuggestionMails().catch(() => {}), sleep(Math.min(left(), 10e3))]);
  }
  if (backupJobs.size) console.error(lt('Sicherung beim Beenden nicht fertig geworden – Zeitlimit erreicht.'));
  try { db.close(); } catch (e) { console.error(lt('Datenbank schließen:'), e.message); }
  process.exit(0);
}
process.once('SIGTERM', () => { shutdown('SIGTERM'); });
process.once('SIGINT', () => { shutdown('SIGINT'); });

server.listen(PORT, HOST, () => {
  const users = db.countUsers();
  const extra = [mailOk() && lt('E-Mail aktiv'), BACKUPS && lt('Sicherung täglich 03:15'), mods.suggestions && lt('Vorschläge'),
    mods.digest && (DIGEST ? lt('Familienbrief') : lt('Familienbrief aus (FT_DIGEST=0)')), MCP && lt('KI-Zugang')].filter(Boolean);
  const url = `http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`;
  console.log(lt('{app} {version} läuft auf {url}  ({info})', { app: NAME, version: APP_VERSION, url,
    info: [lt('Daten: {dir}', { dir: DATA }), ltn(users, '{n} Benutzer', '{n} Benutzer'), ...extra].join(', ') }));
  if (setupCode) {
    const linie = '─'.repeat(64);
    console.log([linie, lt('Einrichtungscode: {code}', { code: setupCode }), lt('{app} im Browser öffnen und damit das erste Administrator-Konto anlegen.', { app: NAME }), linie].join('\n'));
  }
  if (mailOk() && !APP_URL) console.log(lt('Hinweis: APP_URL ist nicht gesetzt – Links in E-Mails nutzen die aufgerufene Adresse; „Passwort vergessen“ funktioniert dann nur lokal.'));
});
