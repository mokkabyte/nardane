// Vorschläge („Korrektur oder Ergänzung senden“): Jede angemeldete Rolle – auch Betrachter – kann zu einer sichtbaren,
// nicht anonymisierten Person oder Familie einen Vorschlag senden (Freitext, optional ein Feld mit neuem Wert).
// Gespeichert wird in einer eigenen Tabelle; Stammbaumdaten ändert ausschließlich ein Administrator – im Browser über die
// normalen, protokollierten Speicher-Aufrufe („Übernehmen“), danach setzt er hier den Status.
//
// Anbindung (server.mjs): initSuggestions(db) beim Start; /api/suggestions/** (angemeldet) → suggestionsApi(ctx) mit
// ctx = { req, res, me, method, parts, lang, db, send, readJSON, httpError, view, filtered, allData, baseUrl, appUrl, mailOk, treeName,
// storeUpload }.
//
//   GET  /api/suggestions[?status=open|done|all]   Admin: alle, sonst nur eigene
//   GET  /api/suggestions/count                    → { open, answered, mine_open }
//   POST /api/suggestions/photos                   ein Foto (Rohdaten) → { id, file }; gehört erst nach dem Senden zu etwas
//   POST /api/suggestions                          { personId?, familyId?, field?, proposed?, message?, photos?: [id], key? }
//                                                  key: Kennung des Browsers. Genau dieselbe Sendung liefert den vorhandenen
//                                                  Vorschlag, alles andere ist ein neuer; Eingetragenes ändert sich nie.
//                                                  Ohne photos (Browser neu geladen) zählen die Fotos beim Vergleich nicht,
//                                                  [] heißt ausdrücklich ohne Fotos
//   PUT  /api/suggestions/:id                      Admin: { status, answer }; Absender: { status: 'withdrawn' }
//   PUT  /api/suggestions/:id/photos/:fotoId       Admin: { skipped } – einzelnes Foto weglassen bzw. wieder aufnehmen
//   POST /api/suggestions/:id/seen                 Antwort gelesen (Absender); POST /api/suggestions/seen: alle eigenen
//
// Fotos liegen in media/ und gehören zunächst nur dem Absender: ausliefern (/media/…), Kontingent und das Löschen nie
// gesendeter Dateien nach 24 h laufen über den Upload-Vermerk (uploads). „Übernehmen“ legt im Browser des Administrators ein
// Medium mit derselben Datei an; ob ein Foto übernommen ist, ergibt sich daraus, dass ein Medium sie verwendet – „Rückgängig“
// wirkt also ohne weiteres Zutun. Aufräumen: purgeSuggestionPhotos().
//
// Neue Vorschläge melden sich per Mail bei allen aktiven Admins (in deren Sprache, höchstens eine Mail je Admin und Stunde,
// was dazwischen kommt, folgt gesammelt). Abschaltbar über notify_config.suggest_mail = 'off' (Tabelle von lib/digest.mjs).
//
// KI-Zugang (lib/ki.mjs): derselbe Weg über kiSuggestion(), user_id ist dann die Kennung des Schlüssels; eigenes Kontingent (KI_LIMIT),
// in der Mail steht der Inhalt nicht.
import crypto from 'node:crypto';
import { tr, trn, lt, mailLang } from './i18n.mjs';
import { N_ } from '../public/js/i18n.js';
import { normalizeDate, fmtDate } from '../public/js/dates.js';
import { NAME } from '../public/js/marke.js';

/** Felder, zu denen ein neuer Wert vorgeschlagen werden kann (target: worauf sich das Feld bezieht). */
export const FIELDS = {
  'name.first': { target: 'person', label: N_('Vorname') },
  'name.last': { target: 'person', label: N_('Nachname') },
  'BIRT.date': { target: 'person', label: N_('Geburtsdatum'), date: true },
  'BIRT.place': { target: 'person', label: N_('Geburtsort') },
  'DEAT.date': { target: 'person', label: N_('Sterbedatum'), date: true },
  'DEAT.place': { target: 'person', label: N_('Sterbeort') },
  'MARR.date': { target: 'family', label: N_('Hochzeitsdatum'), date: true },
  'MARR.place': { target: 'family', label: N_('Hochzeitsort') },
  '_NIKAH.date': { target: 'family', label: N_('Datum der Nikah'), date: true },
  notes: { target: 'any', label: N_('Notiz') },
  other: { target: 'any', label: N_('Sonstiges') },
};
export const STATUSES = ['open', 'accepted', 'rejected', 'withdrawn'];
export const DAILY_LIMIT = 30;
export const KI_LIMIT = 10; // je KI-Schlüssel und Tag
export const MAX_PHOTOS = 5; // je Vorschlag (gleiche Zahl in public/js/suggest.js)
export const KEEP_DAYS = 30; // so lange bleiben nicht übernommene Fotos erledigter Vorschläge
export const MAX = { message: 2000, proposed: 500, notes: 2000, answer: 1000, current: 500 };
const HOUR = 3600e3;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS suggestions (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, person_id TEXT, family_id TEXT,
  field TEXT NOT NULL DEFAULT 'other', current_value TEXT NOT NULL DEFAULT '', proposed_value TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'open', answer TEXT NOT NULL DEFAULT '',
  decided_by TEXT, decided_at TEXT, author_seen INTEGER NOT NULL DEFAULT 1, target_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_suggestions_user ON suggestions(user_id, created_at);
CREATE INDEX IF NOT EXISTS ix_suggestions_status ON suggestions(status);
CREATE TABLE IF NOT EXISTS suggestion_notify (
  user_id TEXT PRIMARY KEY, last_at TEXT, pending INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS suggestion_files (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, suggestion_id TEXT, file TEXT NOT NULL, mime TEXT NOT NULL DEFAULT '',
  hash TEXT NOT NULL DEFAULT '', sort INTEGER NOT NULL DEFAULT 0, skipped INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, removed_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_suggestion_files ON suggestion_files(suggestion_id);
CREATE TABLE IF NOT EXISTS suggestion_moved (
  from_id TEXT PRIMARY KEY, to_id TEXT NOT NULL, created_at TEXT NOT NULL
);
`;

// ---------- Zustand (eine Datenbank je Prozess; Tests rufen initSuggestions erneut auf) ----------

let state = { raw: null, base: null, treeName: null, mailOk: null };
let nowFn = () => Date.now();
let timer = null;
const inflight = new Set();

/** Nur für Tests: Uhr ersetzen (Funktion → ms) bzw. mit null zurücksetzen. */
export function _setNow(fn) { nowFn = typeof fn === 'function' ? fn : () => Date.now(); }
/** Nur für Tests: auf laufende Mail-Versände warten. */
export async function flushSuggestionMails() { while (inflight.size) await Promise.allSettled([...inflight]); }

const rawOf = db => db?.db || db;
const iso = ms => new Date(ms).toISOString();

/** Tabelle anlegen (idempotent) und ausstehende gesammelte Mails neu planen. */
export function initSuggestions(db) {
  const raw = rawOf(db);
  raw.exec(SCHEMA);
  // Spalten späterer Versionen ergänzen (additiv)
  const cols = new Set(raw.prepare('PRAGMA table_info(suggestions)').all().map(c => c.name));
  if (!cols.has('target_name')) raw.exec("ALTER TABLE suggestions ADD COLUMN target_name TEXT NOT NULL DEFAULT ''");
  if (!cols.has('client_key')) raw.exec('ALTER TABLE suggestions ADD COLUMN client_key TEXT');
  raw.exec('CREATE INDEX IF NOT EXISTS ix_suggestions_key ON suggestions(user_id, client_key) WHERE client_key IS NOT NULL');
  if (timer) { clearTimeout(timer); timer = null; }
  state = { raw, base: null, treeName: null, mailOk: null, tree: db?.settings ? () => db.settings().tree_name : null };
  scheduleDue();
  return raw;
}

// ---------- Hilfen ----------

const clean = (s, max) => String(s ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max);
const oneLine = s => String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
const isAdmin = u => u?.role === 'admin';

function personName(p) {
  if (!p) return '';
  return oneLine([p.name_prefix, p.first_name, p.last_name, p.name_suffix].filter(Boolean).join(' '));
}
function familyName(f, persons) {
  if (!f) return '';
  return [f.man_id, f.woman_id].map(id => personName(persons.get(id))).filter(Boolean).join(' & ');
}

/**
 * Worauf sich eine eingetragene Person oder Familie heute bezieht: auf sie selbst, solange es sie gibt, sonst auf die
 * Nachfolgerin nach dem Zusammenführen (recordsGone, auch über mehrere Schritte). Gibt es keine, bleibt die alte ID.
 */
function currentId(raw, entity, id) {
  const seen = new Set();
  for (let x = id; x && !seen.has(x); x = raw.prepare('SELECT to_id FROM suggestion_moved WHERE from_id = ?').get(x)?.to_id) {
    if (raw.prepare(`SELECT 1 FROM ${entity} WHERE id = ?`).get(x)) return x;
    seen.add(x);
  }
  return id;
}

/** Sichtbares Ziel im Ausschnitt des Benutzers – anonymisierte Personen und Familien mit anonymisiertem Partner zählen nicht. */
function targetIn(data, { personId, familyId }) {
  const persons = new Map((data?.persons || []).map(p => [p.id, p]));
  const out = { persons, person: null, family: null };
  if (personId) {
    const p = persons.get(personId);
    if (!p || p.anonymized) return null;
    out.person = p;
  }
  if (familyId) {
    const f = (data?.families || []).find(x => x.id === familyId);
    if (!f) return null;
    if ([f.man_id, f.woman_id].some(id => id && persons.get(id)?.anonymized)) return null;
    out.family = f;
  }
  return out;
}

/** Aktueller Wert eines Felds im Ausschnitt des Absenders (Momentaufnahme für den Admin). */
function currentValue(data, tg, field) {
  const [tag, part] = field.split('.');
  const place = id => {
    const pl = (data?.places || []).find(x => x.id === id);
    return pl ? [pl.name, pl.county, pl.state, pl.country].filter(Boolean).join(', ') : '';
  };
  if (field === 'name.first') return tg.person?.first_name || '';
  if (field === 'name.last') return tg.person?.last_name || '';
  if (field === 'notes') return (tg.person || tg.family)?.notes || '';
  if (field === 'other') return '';
  const evs = (data?.events || []).filter(e => (FIELDS[field].target === 'family' ? e.family_id === tg.family?.id : e.person_id === tg.person?.id) && e.type === tag);
  const ev = evs.find(e => e.date) || evs[0];
  if (!ev) return '';
  return part === 'date' ? ev.date || '' : place(ev.place_id);
}

/**
 * Fotos zu Vorschlägen: Map(Vorschlag → [{ id, file, mime, state }]). state: 'taken' (ein Medium verwendet die Datei; für
 * Administratoren mit media_id), 'gone' (Datei gelöscht), 'skipped' (weggelassen), sonst 'open'.
 */
function photosOf(ctx, raw, ids, me) {
  const out = new Map();
  const want = new Set(ids);
  const rows = raw.prepare('SELECT * FROM suggestion_files WHERE suggestion_id IS NOT NULL ORDER BY sort, created_at').all().filter(f => want.has(f.suggestion_id));
  if (!rows.length) return out;
  const media = new Map((ctx.allData().media || []).filter(m => m.file).map(m => [String(m.file).toLowerCase(), m.id]));
  for (const f of rows) {
    const mid = media.get(f.file.toLowerCase());
    const state = f.removed_at ? 'gone' : mid ? 'taken' : f.skipped ? 'skipped' : 'open';
    if (!out.has(f.suggestion_id)) out.set(f.suggestion_id, []);
    out.get(f.suggestion_id).push({ id: f.id, file: f.file, mime: f.mime, state, ...(mid && isAdmin(me) ? { media_id: mid } : {}) });
  }
  return out;
}

function publicRow(r, me, users = null, photos = null) {
  const out = {
    id: r.id, person_id: r.person_id, family_id: r.family_id, field: r.field, current_value: r.current_value,
    proposed_value: r.proposed_value, message: r.message, status: r.status, answer: r.answer, decided_at: r.decided_at,
    author_seen: !!r.author_seen, target_name: r.target_name, created_at: r.created_at, updated_at: r.updated_at,
    mine: r.user_id === me.id, photos: photos?.get(r.id) || [],
  };
  if (isAdmin(me)) {
    const a = users?.get(r.user_id), d = users?.get(r.decided_by);
    Object.assign(out, {
      user_id: r.user_id, author_name: a?.name || '', author_email: a?.email || '', author_role: a?.role || '', ...(a?.ki ? { ki: true } : {}),
      decided_by: r.decided_by, decided_by_name: d?.name || d?.email || '',
    });
  }
  return out;
}

/**
 * Zusammengeführte Ziele auflösen (currentId). Für Mitglieder: Nachfolgerin, Name und damaligen Wert nur zeigen, solange das
 * Ziel im AKTUELLEN Ausschnitt sichtbar und nicht anonymisiert ist. Sonst hebt „Meine Vorschläge“ eine später verfügte
 * Anonymisierung (ID → Name) wieder auf. Gelöschte und verborgene Ziele werden gleich behandelt (kein Orakel).
 */
function withTargets(ctx, raw, me, rows) {
  const now = rows.map(r => ({ ...r, person_id: currentId(raw, 'persons', r.person_id), family_id: currentId(raw, 'families', r.family_id) }));
  if (isAdmin(me)) return now;
  let data = null;
  try { data = ctx.filtered(me); } catch { data = null; }
  return now.map((r, i) => {
    if (data && targetIn(data, { personId: r.person_id, familyId: r.family_id })) return r;
    return { ...rows[i], target_name: '', current_value: '' };
  });
}

/** Absender: Benutzer und KI-Schlüssel (auch widerrufene). */
function userMap(raw) {
  return new Map([...raw.prepare('SELECT id, name, email, role, status, lang FROM users').all(),
    ...raw.prepare('SELECT id, name FROM ki_keys').all().map(k => ({ ...k, ki: true }))].map(u => [u.id, u]));
}

const reply = (ctx, status, body) => ctx.send(ctx.res, status, body);
/** Ein Vorschlag im aktuellen Stand, wie ihn der Benutzer sehen darf. */
function oneRow(ctx, raw, me, id) {
  const r = raw.prepare('SELECT * FROM suggestions WHERE id = ?').get(id);
  return withTargets(ctx, raw, me, [publicRow(r, me, isAdmin(me) ? userMap(raw) : null, photosOf(ctx, raw, [id], me))])[0];
}

/** Für Mails außerhalb einer Anfrage (gesammelte Benachrichtigung) merken. */
function forMails(ctx) {
  if (ctx.appUrl || ctx.baseUrl) state.base = ctx.appUrl || ctx.baseUrl;
  if (typeof ctx.treeName === 'function') state.treeName = ctx.treeName;
  if (typeof ctx.mailOk === 'function') state.mailOk = ctx.mailOk;
}

/** Heute über diesen KI-Schlüssel gesendete Vorschläge. */
export const kiSuggestions = id => state.raw.prepare('SELECT count(*) n FROM suggestions WHERE user_id = ? AND created_at > ?').get(id, iso(nowFn() - 24 * HOUR)).n;
/** Vorschlag über den KI-Zugang. user = Zugangsbenutzer, body wie bei POST /api/suggestions. */
export async function kiSuggestion(ctx, user, body) {
  forMails(ctx);
  await create({ ...ctx, readJSON: async () => body }, state.raw, user);
}

// ---------- API ----------

export async function suggestionsApi(ctx) {
  const raw = state.raw || initSuggestions(ctx.db);
  const me = ctx.me?.user;
  if (!me) throw ctx.httpError(401, 'Anmeldung erforderlich');
  forMails(ctx);

  let parts = (ctx.parts || []).map(String);
  if (parts[0] === 'api') parts = parts.slice(1);
  if (parts[0] === 'suggestions') parts = parts.slice(1);
  const [id, action] = parts;
  const method = ctx.method || ctx.req?.method;
  const admin = isAdmin(me);

  if (!id && method === 'GET') {
    let status = 'all';
    try { status = new URL(ctx.req?.url || '/', 'http://x').searchParams.get('status') || 'all'; } catch { /* Standard */ }
    const where = [], args = [];
    if (!admin) { where.push('user_id = ?'); args.push(me.id); }
    if (status === 'open') where.push("status = 'open'");
    else if (status === 'done') where.push("status <> 'open'");
    const rows = raw.prepare(`SELECT * FROM suggestions ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY (status = 'open') DESC, created_at DESC LIMIT 500`).all(...args);
    const users = admin ? userMap(raw) : null;
    const photos = photosOf(ctx, raw, rows.map(r => r.id), me);
    return reply(ctx, 200, withTargets(ctx, raw, me, rows.map(r => publicRow(r, me, users, photos))));
  }

  if (id === 'count' && !action && method === 'GET') {
    const n = (sql, ...a) => raw.prepare(sql).get(...a).n;
    return reply(ctx, 200, {
      open: admin ? n("SELECT count(*) n FROM suggestions WHERE status = 'open'") : 0,
      answered: n("SELECT count(*) n FROM suggestions WHERE user_id = ? AND author_seen = 0 AND status IN ('accepted', 'rejected')", me.id),
      mine_open: n("SELECT count(*) n FROM suggestions WHERE user_id = ? AND status = 'open'", me.id),
    });
  }

  if (!id && method === 'POST') return reply(ctx, 200, await create(ctx, raw, me));
  if (id === 'photos' && !action && method === 'POST') return reply(ctx, 200, await addPhoto(ctx, raw, me));

  if (id === 'seen' && !action && method === 'POST') {
    raw.prepare('UPDATE suggestions SET author_seen = 1 WHERE user_id = ? AND author_seen = 0').run(me.id);
    return reply(ctx, 200, { ok: true });
  }

  if (id && !['count', 'seen', 'photos'].includes(id)) {
    const row = raw.prepare('SELECT * FROM suggestions WHERE id = ?').get(id);
    // Fremde Vorschläge sehen Mitglieder nicht – auch nicht, dass es sie gibt
    if (!row || (!admin && row.user_id !== me.id)) throw ctx.httpError(404, 'Nicht gefunden');
    if (action === 'seen' && method === 'POST') {
      if (row.user_id === me.id) raw.prepare('UPDATE suggestions SET author_seen = 1 WHERE id = ?').run(id);
      return reply(ctx, 200, { ok: true });
    }
    if (action === 'photos' && parts[2] && method === 'PUT') {
      if (!admin) throw ctx.httpError(403, 'Nur für Administratoren.');
      const skipped = (await ctx.readJSON(ctx.req, 4096)).skipped ? 1 : 0;
      if (!raw.prepare('UPDATE suggestion_files SET skipped = ? WHERE id = ? AND suggestion_id = ?').run(skipped, parts[2], id).changes) throw ctx.httpError(404, 'Nicht gefunden');
      return reply(ctx, 200, oneRow(ctx, raw, me, id));
    }
    if (!action && method === 'PUT') { await decide(ctx, raw, me, row); return reply(ctx, 200, oneRow(ctx, raw, me, id)); }
    if (!action && method === 'GET') return reply(ctx, 200, oneRow(ctx, raw, me, id));
  }
  throw ctx.httpError(404, 'Unbekannter Endpunkt');
}

/** Dateiendung eines Fotos nach seiner Kennung am Dateianfang (der Name zählt nicht) – sonst ''. */
export function photoExt(b) {
  const s = b.toString('latin1');
  if (s.startsWith('\xff\xd8\xff')) return '.jpg';
  if (s.startsWith('\x89PNG\r\n\x1a\n')) return '.png';
  if (/^GIF8[79]a/.test(s)) return '.gif';
  return /^RIFF[^]{4}WEBP/.test(s) ? '.webp' : '';
}

/**
 * Foto für einen Vorschlag entgegennehmen – der einzige Weg für Konten ohne Hochladen-Recht und deshalb nur für Bilder. Gelesen
 * wird es bis zum Senden nur vom Absender (und Administratoren); ohne Senden löscht es purgeUploads() nach 24 Stunden.
 */
async function addPhoto(ctx, raw, me) {
  const n = raw.prepare('SELECT count(*) n FROM suggestion_files WHERE user_id = ? AND created_at > ?').get(me.id, iso(nowFn() - 24 * HOUR)).n;
  if (n >= DAILY_LIMIT * MAX_PHOTOS) {
    ctx.req.resume();
    throw Object.assign(ctx.httpError(429, 'Heute wurden schon {n} Fotos gesendet – bitte morgen weitermachen.', { n }), { headers: { 'Retry-After': '3600' } });
  }
  const up = await ctx.storeUpload({
    member: true,
    ext: head => {
      const ext = photoExt(head);
      if (!ext) throw ctx.httpError(400, 'Diese Datei ist kein Foto. Möglich sind JPEG, PNG, WebP und GIF.');
      return ext;
    },
  });
  const id = crypto.randomUUID();
  raw.prepare('INSERT INTO suggestion_files (id, user_id, file, mime, hash, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, me.id, up.file, up.mime, up.hash, iso(nowFn()));
  return { id, file: up.file };
}

async function create(ctx, raw, me) {
  const body = await ctx.readJSON(ctx.req, 64 * 1024);
  const str = v => (v == null ? '' : typeof v === 'string' || typeof v === 'number' ? String(v) : null);
  const personId = str(body.personId ?? body.person_id), familyId = str(body.familyId ?? body.family_id);
  const field = str(body.field) || 'other';
  if (personId === null || familyId === null || str(body.message) === null || str(body.proposed) === null) throw ctx.httpError(400, 'Ungültiger Wert.');
  const keepPhotos = !Array.isArray(body.photos); // keine Angabe: Der Browser kennt sie nach dem Neuladen nicht mehr
  const photos = [...new Set(keepPhotos ? [] : body.photos.map(String))];
  if (photos.length > MAX_PHOTOS) throw ctx.httpError(400, 'Höchstens {n} Fotos je Vorschlag.', { n: MAX_PHOTOS });
  const key = str(body.key)?.slice(0, 80) || null;
  const def = FIELDS[field];
  if (!def) throw ctx.httpError(400, 'Unbekanntes Feld.');
  if (!personId && !familyId) throw ctx.httpError(400, 'Bitte eine Person oder Familie wählen.');
  // Sichtbarkeit: genau der Ausschnitt, den der Absender sieht (inzwischen Zusammengeführtes vorher aufgelöst); sonst dieselbe
  // Antwort wie bei einer unbekannten ID
  const data = ctx.filtered(me);
  const tg = targetIn(data, { personId: currentId(raw, 'persons', personId), familyId: currentId(raw, 'families', familyId) });
  if (!tg) throw ctx.httpError(404, 'Diesen Eintrag gibt es nicht mehr, oder du kannst ihn nicht mehr sehen. Deine Eingaben bleiben hier – kopiere den Text bitte, wenn du ihn noch brauchst. Was schon angekommen ist, siehst du unter „Vorschläge“.');
  if ((def.target === 'person' && !tg.person) || (def.target === 'family' && !tg.family)) throw ctx.httpError(400, 'Dieses Feld passt nicht zur gewählten Person oder Familie.');

  const message = clean(body.message, MAX.message + 1);
  let proposed = field === 'other' ? '' : clean(body.proposed, (field === 'notes' ? MAX.notes : MAX.proposed) + 1);
  if (message.length > MAX.message) throw ctx.httpError(400, 'Text zu lang (höchstens {max} Zeichen).', { max: MAX.message });
  if (proposed.length > (field === 'notes' ? MAX.notes : MAX.proposed)) throw ctx.httpError(400, 'Text zu lang (höchstens {max} Zeichen).', { max: field === 'notes' ? MAX.notes : MAX.proposed });
  if (field !== 'notes') proposed = oneLine(proposed);
  if (def.date && proposed) proposed = normalizeDate(proposed) || proposed;
  if (!message && !proposed && !photos.length) throw ctx.httpError(400, 'Bitte kurz beschreiben, was nicht stimmt oder was du weißt – oder ein Foto anhängen.');

  const now = nowFn();
  const mine = photos.map(pid => raw.prepare('SELECT * FROM suggestion_files WHERE id = ? AND user_id = ? AND removed_at IS NULL').get(pid, me.id));
  // Ein eingetragener Vorschlag wird nie mehr verändert – so kann keine spätere Sendung etwas Angekommenes überschreiben. Kommt
  // genau dieselbe noch einmal (nur die Antwort ging im Funkloch verloren), gilt der vorhandene; alles andere ist ein neuer.
  // Verglichen wird das heutige Ziel, gespeichert das gesendete: So stimmt es auch, wenn ein Zusammenführen rückgängig gemacht wird.
  const inhalt = files => files.map(f => f.hash).sort().join();
  const known = key && mine.every(Boolean) ? raw.prepare("SELECT * FROM suggestions WHERE user_id = ? AND client_key = ? AND status <> 'withdrawn' ORDER BY created_at DESC").all(me.id, key)
    .find(r => currentId(raw, 'persons', r.person_id) === (tg.person?.id || null) && currentId(raw, 'families', r.family_id) === (tg.family?.id || null)
      && r.field === field && r.proposed_value === proposed && r.message === message
      && (keepPhotos || inhalt(mine) === inhalt(raw.prepare('SELECT hash FROM suggestion_files WHERE suggestion_id = ?').all(r.id)))) : null;
  if (known) return oneRow(ctx, raw, me, known.id);
  const today = raw.prepare('SELECT count(*) n FROM suggestions WHERE user_id = ? AND created_at > ?').get(me.id, iso(now - 24 * HOUR)).n;
  const limit = me.ki ? KI_LIMIT : DAILY_LIMIT;
  if (today >= limit) {
    throw Object.assign(ctx.httpError(429, 'Heute wurden schon {n} Vorschläge gesendet – bitte morgen weitermachen.', { n: limit }), { headers: { 'Retry-After': '3600' } });
  }
  // 410: aufgeräumt oder schon an einem anderen Vorschlag – der Browser schickt die Fotos dann noch einmal
  if (mine.some(f => !f || f.suggestion_id || !ctx.db.upload(f.file))) throw ctx.httpError(410, 'Ein Foto ist auf dem Server nicht mehr vorhanden – bitte noch einmal senden.');
  // Momentaufnahme für den Administrator: Verbirgt der KI-Zugang eine Angabe, steht hier trotzdem ihr wirklicher Stand
  const all = me.ki ? ctx.allData() : data, stand = me.ki ? targetIn(all, { personId: tg.person?.id, familyId: tg.family?.id }) : tg;
  const row = {
    id: crypto.randomUUID(), user_id: me.id, person_id: personId || null, family_id: familyId || null, field, proposed_value: proposed, message,
    current_value: clean(currentValue(all, stand, field), MAX.current),
    target_name: tg.person ? personName(tg.person) : familyName(tg.family, tg.persons), created_at: iso(now), updated_at: iso(now),
  };
  ctx.db.tx(() => {
    raw.prepare(`INSERT INTO suggestions (id, user_id, person_id, family_id, field, current_value, proposed_value, message, status,
      answer, author_seen, target_name, created_at, updated_at, client_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', '', 1, ?, ?, ?, ?)`)
      .run(row.id, row.user_id, row.person_id, row.family_id, row.field, row.current_value, row.proposed_value, row.message,
        row.target_name, row.created_at, row.updated_at, key);
    mine.forEach((f, i) => {
      raw.prepare('UPDATE suggestion_files SET suggestion_id = ?, sort = ? WHERE id = ?').run(row.id, i, f.id);
      ctx.db.markUploadLinked(f.file); // ab jetzt nicht mehr nach 24 h löschen und mitsichern
    });
  }, { userId: me.id });
  try { notifyAdmins(); } catch (e) { console.error(lt('Vorschlag: Benachrichtigung fehlgeschlagen:'), e.message); }
  return oneRow(ctx, raw, me, row.id);
}

/**
 * Personen und Familien gelöscht (server.mjs, in derselben Transaktion; rows = Zeilen davor). merged = { from, to }: Das Duplikat
 * `from` ging in `to` auf – es und jede dabei gelöschte Familie bekommen eine Nachfolgerin (dasselbe Paar). Vorschläge bleiben,
 * wie sie sind; erst beim Lesen folgt currentId() der Kette, nach „Rückgängig“ gilt also wieder das Original. Sonst gelöscht:
 * Ein alter Vermerk (zusammengeführt, rückgängig gemacht, dann doch gelöscht) gilt nicht mehr.
 */
export function recordsGone(rows, merged = null) {
  const raw = state.raw;
  if (!raw) return;
  for (const r of rows) {
    const [a, b] = [r.man_id, r.woman_id].map(x => (merged && x === merged.from ? merged.to : x));
    const to = !merged ? null : r.id === merged.from ? merged.to
      : a && b ? raw.prepare('SELECT id FROM families WHERE (man_id = ? AND woman_id = ?) OR (man_id = ? AND woman_id = ?)').get(a, b, b, a)?.id : null;
    raw.prepare('DELETE FROM suggestion_moved WHERE from_id = ?').run(r.id);
    if (to) raw.prepare('INSERT INTO suggestion_moved (from_id, to_id, created_at) VALUES (?, ?, ?)').run(r.id, to, iso(nowFn()));
  }
}

// ---------- Fotos aufräumen (server.mjs) ----------

/**
 * Stündlich: nicht übernommene Fotos löschen, wenn der Vorschlag seit KEEP_DAYS Tagen übernommen, abgelehnt oder zurückgezogen
 * ist. inUse(datei): Medium oder Änderungsprotokoll („Rückgängig“) braucht sie noch. Offene Vorschläge behalten ihre Dateien immer.
 */
export function purgeSuggestionPhotos({ inUse, remove }) {
  const raw = state.raw;
  if (!raw) return;
  // Nie gesendet: Die Datei selbst löscht purgeUploads() nach 24 Stunden, hier verschwindet der Vermerk
  raw.prepare('DELETE FROM suggestion_files WHERE suggestion_id IS NULL AND file NOT IN (SELECT file FROM uploads WHERE linked = 0)').run();
  const rows = raw.prepare(`SELECT f.file FROM suggestion_files f JOIN suggestions s ON s.id = f.suggestion_id
    WHERE f.removed_at IS NULL AND s.status <> 'open' AND coalesce(s.decided_at, s.updated_at) < ?`).all(iso(nowFn() - KEEP_DAYS * 24 * HOUR));
  for (const { file } of rows) if (!inUse(file)) { remove(file); photoRemoved(file); }
}
/** Gehört die Datei zu einem offenen Vorschlag (und ist dort nicht weggelassen)? Dann wird sie auch auf Wunsch nicht gelöscht. */
export const photoPending = file => !!state.raw?.prepare(`SELECT 1 FROM suggestion_files f JOIN suggestions s ON s.id = f.suggestion_id
  WHERE lower(f.file) = lower(?) AND f.removed_at IS NULL AND f.skipped = 0 AND s.status = 'open'`).get(file);
/** Datei gelöscht: im Vorschlag als „nicht mehr vorhanden“ vermerken. */
export function photoRemoved(file) {
  state.raw?.prepare('UPDATE suggestion_files SET removed_at = ? WHERE lower(file) = lower(?) AND removed_at IS NULL').run(iso(nowFn()), file);
}

async function decide(ctx, raw, me, row) {
  const body = await ctx.readJSON(ctx.req, 64 * 1024);
  const now = iso(nowFn());
  const status = body.status == null ? null : String(body.status);
  if (status != null && !STATUSES.includes(status)) throw ctx.httpError(400, 'Ungültiger Status.');
  if (!isAdmin(me)) {
    // Absender: nur zurückziehen, solange niemand entschieden hat
    if (status !== 'withdrawn' || 'answer' in body) throw ctx.httpError(403, 'Nur für Administratoren.');
    if (row.status !== 'open') throw ctx.httpError(409, 'Nur offene Vorschläge können zurückgezogen werden.');
    raw.prepare("UPDATE suggestions SET status = 'withdrawn', updated_at = ? WHERE id = ?").run(now, row.id);
    return;
  }
  if (body.answer != null && typeof body.answer !== 'string') throw ctx.httpError(400, 'Ungültiger Wert.');
  const answer = body.answer == null ? row.answer : clean(body.answer, MAX.answer + 1);
  if (answer.length > MAX.answer) throw ctx.httpError(400, 'Text zu lang (höchstens {max} Zeichen).', { max: MAX.answer });
  const next = status ?? row.status;
  if (next === 'withdrawn' && row.user_id !== me.id) throw ctx.httpError(400, 'Ungültiger Status.');
  const decided = next === 'accepted' || next === 'rejected';
  const changed = next !== row.status || answer !== row.answer;
  // Der Absender soll die Entscheidung (oder eine neue Antwort) sehen – außer er hat selbst entschieden
  const seen = !changed ? row.author_seen : decided && row.user_id !== me.id ? 0 : 1;
  raw.prepare('UPDATE suggestions SET status = ?, answer = ?, decided_by = ?, decided_at = ?, author_seen = ?, updated_at = ? WHERE id = ?')
    .run(next, answer, decided ? me.id : null, decided ? (next === row.status && row.decided_at ? row.decided_at : now) : null, seen, changed ? now : row.updated_at, row.id);
}

// ---------- Benachrichtigung der Admins ----------

function suggestMailOn(raw) {
  try {
    const r = raw.prepare('SELECT value FROM notify_config WHERE key = ?').get('suggest_mail');
    return !(r && String(r.value).trim().toLowerCase() === 'off');
  } catch { return true; } // Tabelle fehlt (lib/digest.mjs nicht geladen): Standard „an“
}

async function mailReady() {
  if (state.mailOk) { try { return !!state.mailOk(); } catch { return false; } }
  try { const m = await import('./mail.mjs'); return !!(m.mailConfigured || m.mailEnabled)?.(); } catch { return false; }
}

const activeAdmins = raw => raw.prepare("SELECT * FROM users WHERE role = 'admin' AND status = 'active'").all();

/** Nach einem neuen Vorschlag: Admins, die seit einer Stunde keine Mail hatten, sofort benachrichtigen, sonst vormerken. */
export function notifyAdmins() {
  const raw = state.raw;
  if (!raw || !suggestMailOn(raw)) return;
  const now = nowFn();
  for (const a of activeAdmins(raw)) {
    const n = raw.prepare('SELECT * FROM suggestion_notify WHERE user_id = ?').get(a.id);
    const last = n?.last_at ? Date.parse(n.last_at) : 0;
    if (now - last >= HOUR) track(sendTo(a, last, now));
    else raw.prepare('INSERT INTO suggestion_notify (user_id, last_at, pending) VALUES (?, ?, 1) ON CONFLICT(user_id) DO UPDATE SET pending = 1').run(a.id, n.last_at);
  }
  scheduleDue();
}

/** Vorgemerkte Sammel-Mails senden, deren Stunde um ist (vom Zeitgeber aufgerufen; idempotent). */
export async function sendDueSuggestionMails() {
  const raw = state.raw;
  if (!raw) return;
  const now = nowFn();
  const on = suggestMailOn(raw);
  for (const n of raw.prepare('SELECT * FROM suggestion_notify WHERE pending = 1').all()) {
    const last = n.last_at ? Date.parse(n.last_at) : 0;
    if (now - last < HOUR) continue;
    const a = raw.prepare("SELECT * FROM users WHERE id = ? AND role = 'admin' AND status = 'active'").get(n.user_id);
    if (!a || !on) { raw.prepare('UPDATE suggestion_notify SET pending = 0 WHERE user_id = ?').run(n.user_id); continue; }
    track(sendTo(a, last, now));
  }
  await flushSuggestionMails();
  scheduleDue();
}

function scheduleDue() {
  const raw = state.raw;
  if (!raw) return;
  if (timer) { clearTimeout(timer); timer = null; }
  const rows = raw.prepare('SELECT last_at FROM suggestion_notify WHERE pending = 1').all();
  if (!rows.length) return;
  const due = Math.min(...rows.map(r => (r.last_at ? Date.parse(r.last_at) : 0) + HOUR));
  const wait = Math.max(1000, Math.min(due - nowFn(), 2 ** 31 - 1));
  timer = setTimeout(() => { timer = null; sendDueSuggestionMails().catch(e => console.error(lt('Vorschläge: Sammel-Mail fehlgeschlagen:'), e.message)); }, wait);
  timer.unref?.();
}

function track(p) {
  const q = p.catch(e => console.error(lt('Vorschläge: Mail an Admin fehlgeschlagen:'), e?.message || e)).finally(() => inflight.delete(q));
  inflight.add(q);
  return q;
}

/** Eine Mail an einen Admin: alle offenen Vorschläge (anderer Benutzer) seit seiner letzten Mail. */
async function sendTo(admin, last, now) {
  const raw = state.raw;
  const since = iso(last || now - HOUR);
  const rows = raw.prepare(`SELECT s.*, (SELECT count(*) FROM suggestion_files f WHERE f.suggestion_id = s.id) AS photos FROM suggestions s
    WHERE status = 'open' AND user_id <> ? AND created_at > ? ORDER BY created_at`).all(admin.id, since);
  // Zuerst vermerken (zwei gleichzeitige Vorschläge dürfen nicht zwei Mails auslösen); ohne Inhalt keine Mail und keine Sperrstunde
  raw.prepare(`INSERT INTO suggestion_notify (user_id, last_at, pending) VALUES (?, ?, 0)
    ON CONFLICT(user_id) DO UPDATE SET pending = 0, last_at = coalesce(excluded.last_at, last_at)`).run(admin.id, rows.length ? iso(now) : null);
  if (!rows.length || !(await mailReady())) return null;
  const mail = await import('./mail.mjs');
  const msg = suggestionMail({ admin, rows, users: userMap(raw), base: state.base || process.env.APP_URL || '', tree: treeNameNow(), mail });
  return mail.sendMail(msg);
}

function treeNameNow() {
  try { return oneLine(state.treeName?.() || state.tree?.() || '') || NAME; } catch { return NAME; }
}

/** Mailinhalt (Text + HTML) in der Sprache des Admins; Nutzertexte werden escaped. Exportiert für Tests. */
export function suggestionMail({ admin, rows, users, base = '', tree = NAME, mail }) {
  const l = mailLang(admin);
  const esc = mail.escapeHtml;
  const n = rows.length;
  const name = oneLine(admin.name);
  const hi = name ? tr(l, 'Hallo {name},', { name }) : tr(l, 'Hallo,');
  const intro = trn(l, n, 'zum Stammbaum „{tree}“ ist ein neuer Vorschlag eingegangen:', 'zum Stammbaum „{tree}“ sind {n} neue Vorschläge eingegangen:', { tree });
  const subject = trn(l, n, 'Neuer Vorschlag zum Stammbaum „{tree}“', '{n} neue Vorschläge zum Stammbaum „{tree}“', { tree });
  let url = '';
  try { url = base ? new URL('/#/suggestions', base).href : ''; } catch { url = ''; }
  const items = rows.slice(0, 20).map(r => {
    const a = users.get(r.user_id);
    const who = a?.ki ? tr(l, 'KI-Zugang „{name}“', { name: oneLine(a.name) }) : oneLine(a?.name) || oneLine(a?.email) || tr(l, 'Jemand');
    const target = r.target_name || tr(l, 'Unbenannt');
    const photos = r.photos ? trn(l, r.photos, 'mit {n} Foto', 'mit {n} Fotos') : ''; // nur die Zahl – die Fotos bleiben in der App
    const other = r.field === 'other' && photos; // statt „Sonstiges“ gleich „mit 2 Fotos“
    const field = other || tr(l, FIELDS[r.field]?.label || FIELDS.other.label);
    const value = r.proposed_value && !a?.ki ? (FIELDS[r.field]?.date ? fmtDate(r.proposed_value, l) : r.proposed_value) : '';
    const head = value
      ? tr(l, '{who} zu {target} – {field}: {value}', { who, target, field, value })
      : tr(l, '{who} zu {target} – {field}', { who, target, field });
    return { head: photos && !other ? `${head}, ${photos}` : head, message: a?.ki ? '' : r.message }; // Text einer KI nur in der App
  });
  const more = n > items.length ? trn(l, n - items.length, '… und {n} weiterer Vorschlag.', '… und {n} weitere Vorschläge.') : '';
  const footer = tr(l, 'Du bekommst höchstens eine solche E-Mail pro Stunde. Abschalten lässt sie sich in den Einstellungen unter „Benachrichtigungen“.');
  const open = tr(l, 'Vorschläge ansehen');
  const text = [
    hi, '', intro, '',
    ...items.flatMap(it => [`• ${it.head}`, ...(it.message ? it.message.split('\n').map(x => `  > ${x}`) : []), '']),
    ...(more ? [more, ''] : []),
    ...(url ? [`${open}: ${url}`, ''] : []),
    footer,
  ].join('\n');
  const ACCENT = '#6b1420', INK = '#2b1d17', MUTED = '#6a5950', LINE = '#e7d9c6';
  const html = `<!doctype html><html lang="${l}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:24px 12px;background:#f6eee2;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${INK}">
<div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid ${LINE};border-radius:14px;overflow:hidden">
<div style="background:${ACCENT};padding:16px 24px;color:#fdf0e0;font-size:18px;font-weight:600">${esc(NAME)}</div>
<div style="padding:24px">
<p style="margin:0 0 14px;font-size:16px;line-height:1.5">${esc(hi)}</p>
<p style="margin:0 0 16px;font-size:16px;line-height:1.5">${esc(intro)}</p>
${items.map(it => `<div style="margin:0 0 14px;padding:12px 14px;background:#fbf4ea;border-left:4px solid ${ACCENT};border-radius:6px;font-size:15px;line-height:1.5">
<b>${esc(it.head)}</b>${it.message ? `<div style="margin-top:6px;white-space:pre-wrap">${esc(it.message).replace(/\n/g, '<br>')}</div>` : ''}</div>`).join('\n')}
${more ? `<p style="margin:0 0 14px;font-size:15px">${esc(more)}</p>` : ''}
${url ? `<p style="margin:18px 0 22px"><a href="${esc(url)}" style="display:inline-block;padding:12px 24px;background:${ACCENT};color:#fff;border-radius:8px;text-decoration:none;font-weight:600">${esc(open)}</a></p>` : ''}
<p style="margin:0;font-size:12px;line-height:1.5;color:${MUTED}">${esc(footer)}</p>
</div></div></body></html>`;
  return { to: { name, address: admin.email }, subject, text, html, headers: { 'Auto-Submitted': 'auto-generated' } };
}
