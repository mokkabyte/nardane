// Datenhaltung im Browser: lädt den kompletten Stammbaum, baut Indizes,
// schreibt Änderungen über die REST-API und benachrichtigt die Ansichten.
import { getLang, t, N_, compare } from './i18n.js';
import { sortKey, yearOf, yearsBetween, parseDate, fmtDate, normalizeDate } from './dates.js';
import { trCase } from './tr-grammar.js';
import { eventType } from './types.js';

const ENTITIES = ['persons', 'families', 'children', 'events', 'places', 'names', 'media', 'media_links', 'sources', 'citations', 'todos', 'labels'];

const listeners = new Map();
let lifeCache = new Map(); // personId → lifeStatus, wird in rebuild() geleert
export function on(evt, fn) {
  if (!listeners.has(evt)) listeners.set(evt, new Set());
  listeners.get(evt).add(fn);
  return () => listeners.get(evt).delete(fn);
}
export function emit(evt, payload) {
  for (const fn of listeners.get(evt) || []) {
    try { fn(payload); } catch (e) { console.error(e); }
  }
}

export const S = {
  data: Object.fromEntries(ENTITIES.map(e => [e, []])),
  byId: Object.fromEntries(ENTITIES.map(e => [e, new Map()])),
  settings: {},
  loaded: false,
  me: null, // {user, perms, mail, local} aus /api/me (siehe loadMe)
  perm: { editable: 'all', editableFamilies: 'all', mediaLinkable: new Set() }, // aus /api/tree: 'all' oder Set von IDs
  // Indizes (siehe rebuild)
  parentFams: new Map(), // personId → [{family, rel}]  Familien, in denen die Person Kind ist
  spouseFams: new Map(), // personId → [family]        Familien, in denen die Person Partner ist
  kids: new Map(), // familyId → [children-Zeile] sortiert
  personEvents: new Map(), // personId → [event] chronologisch
  familyEvents: new Map(), // familyId → [event]
  personNames: new Map(), // personId → [name]
  citations: { person_id: new Map(), family_id: new Map(), event_id: new Map(), source_id: new Map() },
  mediaLinks: { person_id: new Map(), family_id: new Map(), event_id: new Map(), media_id: new Map() },
  placeEvents: new Map(), // placeId → [event]
  version: 0, // wird bei jedem rebuild() erhöht – für abgeleitete Caches (z. B. kinship.js)
};

/**
 * Offline-Datei („Ohne Internet ansehen“, lib/offline.mjs): Dort liegen Stammbaum und Fotos entschlüsselt im Arbeitsspeicher,
 * und public/js/offline/start.js antwortet statt des Servers: 
 * { api(method, url), url(pfad), foto(url), menue(el), ohne: [Ansichten], stand: Date, text() }.
 * In der App immer null. Schreibrechte gibt es in der Datei nicht, can() liefert dort überall false.
 */
export const offline = () => globalThis.FT_OFFLINE || null;

// ---------- API ----------

// Endpunkte, deren 401 kein „Anmeldung erforderlich“ auslöst (Anmeldeseiten prüfen selbst)
const AUTH_QUIET = /^\/api\/(me|setup|session|login|auth\/)/;

// Schreibanfragen mit keepalive: Sie laufen weiter, wenn die Seite verborgen oder geschlossen wird (Handy: App-Wechsel).
// Browser erlauben je Seite nur rund 64 KB gleichzeitig offene keepalive-Daten – daher Grenze 60 KB insgesamt.
const KEEPALIVE_MAX = 60 * 1024;
let keepaliveBytes = 0;
const utf8Len = s => (typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(s).length : s.length * 3);

let askPassword = null;
/** Vor heiklen Schritten verlangt der Server das Passwort noch einmal (403 mit confirm: true). fn fragt danach und liefert true, wenn es stimmt. */
export const onPasswordNeeded = fn => { askPassword = fn; };

/** REST-Aufruf. onHeaders(headers) erhält die Antwort-Kopfzeilen (z. B. X-FT-Version); signal bricht ihn ab (wie „keine Verbindung“). */
export async function api(method, url, body, opt = {}) {
  const { raw = false, headers = {}, onHeaders = null, signal = null } = opt;
  if (offline()) return offline().api(method, url);
  const opts = { method, headers: { 'X-FT': '1', 'X-FT-Lang': getLang(), ...headers }, credentials: 'same-origin', signal };
  if (body !== undefined) {
    if (raw) opts.body = body;
    else { opts.body = JSON.stringify(body); opts.headers['Content-Type'] = 'application/json'; }
  }
  let ka = 0;
  if (method !== 'GET' && method !== 'HEAD' && (opts.body === undefined || typeof opts.body === 'string')) {
    const len = opts.body ? opts.body.length : 0;
    const size = len * 3 < KEEPALIVE_MAX ? len * 3 : len < KEEPALIVE_MAX ? utf8Len(opts.body) : Infinity;
    if (keepaliveBytes + size < KEEPALIVE_MAX) { opts.keepalive = true; ka = size; keepaliveBytes += ka; }
  }
  let res;
  const unreachable = () => Object.assign(new Error(t('Server nicht erreichbar – bitte Verbindung prüfen')), { status: 0 });
  try { res = await fetch(url, opts); } catch { throw unreachable(); } finally { keepaliveBytes -= ka; }
  try { onHeaders?.(res.headers); } catch { /* egal */ }
  if (res.status === 401 && !AUTH_QUIET.test(url)) { emit('auth-required'); throw Object.assign(new Error(t('Anmeldung erforderlich')), { status: 401 }); }
  const ct = res.headers.get('Content-Type') || '';
  const data = ct.includes('json') ? await res.json().catch(() => null) : await res.text();
  if (!res.ok) {
    // Fehlerseite des Zwischenrechners (der eigene Server antwortet mit JSON): wie keine Verbindung, also später noch einmal versuchen
    if ([502, 503, 504].includes(res.status) && (!data || typeof data === 'string')) throw unreachable();
    const text = typeof data === 'string' && data.length < 200 && !/<[a-z!/]/i.test(data) ? data : ''; // nie HTML-Quelltext zeigen
    const msg = data?.error || text || t('Fehler {status}', { status: res.status });
    const confirm = res.status === 403 && data?.confirm && askPassword;
    if (confirm && await askPassword()) return api(method, url, body, opt);
    throw Object.assign(new Error(msg), { status: res.status, retryAfter: +res.headers.get('Retry-After') || 0, data, ...(confirm ? { cancelled: true } : {}) });
  }
  return data;
}

// ---------- Benutzer & Rechte ----------

/**
 * Lädt den angemeldeten Benutzer (GET /api/me). Liefert S.me oder null (nicht angemeldet → 401).
 */
export async function loadMe() {
  try {
    S.me = await api('GET', '/api/me');
  } catch (e) {
    if (e.status !== 401) throw e;
    S.me = null;
    return null;
  }
  S.me.perms = { ...(S.me.perms || {}) };
  return S.me;
}

/** {user, perms, mail, local} des angemeldeten Benutzers (null vor loadMe). */
export const me = () => S.me;

function applyPerm(p) {
  const conv = v => (v === 'all' || v == null ? 'all' : new Set(v));
  S.perm = {
    editable: conv(p?.editable), editableFamilies: conv(p?.editableFamilies), lockedParents: new Set(p?.lockedParents || []),
    // Fotos von Vorfahren: Personen, mit denen eigene Uploads verknüpft werden dürfen (nicht als Profilbild)
    mediaLinkable: new Set(Array.isArray(p?.mediaLinkable) ? p.mediaLinkable : []),
    hidden: p?.hidden || {}, // Person → Anzahl Verborgener dahinter (nur mit Schalter im Profil)
  };
}
/** Wie viele Personen liegen hinter dieser, die das Konto nicht sieht? 0 = kein Hinweis. */
export const hiddenBehind = id => S.perm.hidden?.[id] || 0;

/**
 * Rechteprüfung im Browser (nur für die Oberfläche – entscheidend ist der Server):
 * can('admin'|'add'|'upload'|'export'|'edit'), can('edit', personId), can('editFamily', familyId),
 * can('addParent', personId) – nicht bei Personen, deren Eltern außerhalb der Freigabe liegen (sonst doppelte Eltern),
 * can('linkMedia', personId) – Medien mit der Person verknüpfen (bearbeitbar oder laut Server ein Vorfahre für Fotos).
 */
export function can(what, id) {
  const p = S.me?.perms;
  if (!p) return false; // vor loadMe(): nichts erlauben
  if (p.admin) return true;
  switch (what) {
    case 'admin': return false;
    case 'add': return !!p.canAdd;
    case 'upload': return !!p.canUpload;
    case 'export': return !!p.canExport;
    case 'edit':
      if (!p.canEdit) return false;
      if (id == null) return true;
      return S.perm.editable === 'all' || S.perm.editable.has(id);
    case 'editFamily':
      if (!p.canEdit) return false;
      if (id == null) return true;
      return S.perm.editableFamilies === 'all' || S.perm.editableFamilies.has(id);
    case 'addParent':
      return can('edit', id) && !S.perm.lockedParents?.has(id);
    case 'linkMedia':
      return can('edit', id) || (id != null && !!S.perm.mediaLinkable?.has(id));
    default: return false;
  }
}

/**
 * Neu angelegte Datensätze gehören dem Mitglied → lokal als bearbeitbar vormerken (Server bestätigt beim nächsten Laden).
 * Die erste eigene Person macht einen Mitwirkenden zum „Bearbeiter des eigenen“ – wie /api/me nach dem Neuladen.
 */
function markOwn(entity, row) {
  if (!row?.id) return;
  if (entity === 'persons' && S.perm.editable !== 'all') S.perm.editable.add(row.id);
  if (entity === 'families' && S.perm.editableFamilies !== 'all') S.perm.editableFamilies.add(row.id);
  if (entity === 'persons' && S.me?.perms && !S.me.perms.canEdit && S.me.perms.canAdd) {
    S.me.perms.canEdit = true;
    emit('me-changed', S.me);
  }
}

export async function load() {
  if (!S.me) await loadMe();
  const d = await api('GET', '/api/tree', undefined, { onHeaders: noteTreeVersion });
  for (const e of ENTITIES) S.data[e] = d[e] || [];
  S.settings = d.settings || {};
  applyPerm(d.perm);
  S.loaded = true;
  rebuild();
  emit('loaded');
  // Nach Neustart bzw. Anmeldung: liegengebliebene Änderungen erneut senden; dann auf neue Daten achten
  restorePending();
  startWatching();
}

function push(map, key, val) {
  if (key == null) return;
  const arr = map.get(key);
  if (arr) arr.push(val); else map.set(key, [val]);
}

const evSort = (a, b) => {
  const ka = a.date_sort || '', kb = b.date_sort || '';
  if (ka && kb) return ka.localeCompare(kb);
  if (ka) return -1;
  if (kb) return 1;
  return eventOrder(a.type) - eventOrder(b.type);
};
const ORDER = ['BIRT', 'CHR', 'BAPM', 'ENGA', 'MARR', 'DIV', 'DEAT', 'BURI', 'CREM'];
const eventOrder = t => (ORDER.includes(t) ? ORDER.indexOf(t) : 50);

export function rebuild() {
  lifeCache = new Map();
  S.version++;
  for (const e of ENTITIES) S.byId[e] = new Map(S.data[e].map(r => [r.id, r]));
  S.parentFams = new Map(); S.spouseFams = new Map(); S.kids = new Map();
  S.personEvents = new Map(); S.familyEvents = new Map(); S.personNames = new Map(); S.placeEvents = new Map();
  for (const k of Object.keys(S.citations)) S.citations[k] = new Map();
  for (const k of Object.keys(S.mediaLinks)) S.mediaLinks[k] = new Map();

  for (const f of S.data.families) {
    push(S.spouseFams, f.man_id, f);
    push(S.spouseFams, f.woman_id, f);
  }
  for (const c of S.data.children) {
    push(S.kids, c.family_id, c);
    const fam = S.byId.families.get(c.family_id);
    if (fam) push(S.parentFams, c.child_id, { family: fam, rel: c.relation, row: c });
  }
  for (const ev of S.data.events) {
    if (ev.person_id) push(S.personEvents, ev.person_id, ev);
    if (ev.family_id) push(S.familyEvents, ev.family_id, ev);
    if (ev.place_id) push(S.placeEvents, ev.place_id, ev);
  }
  for (const arr of S.personEvents.values()) arr.sort(evSort);
  for (const arr of S.familyEvents.values()) arr.sort(evSort);
  // Kinder erst sortieren, wenn die Ereignisse indiziert sind (birthKey braucht S.personEvents)
  for (const arr of S.kids.values()) arr.sort((a, b) => (a.sort - b.sort) || birthKey(a.child_id).localeCompare(birthKey(b.child_id)));
  for (const n of S.data.names) push(S.personNames, n.person_id, n);
  for (const c of S.data.citations) for (const k of Object.keys(S.citations)) push(S.citations[k], c[k], c);
  for (const l of S.data.media_links) for (const k of Object.keys(S.mediaLinks)) push(S.mediaLinks[k], l[k], l);
  for (const m of S.mediaLinks.person_id.values()) m.sort((a, b) => a.sort - b.sort);
  // Partnerfamilien chronologisch (Hochzeit), sonst Erstellung
  for (const arr of S.spouseFams.values()) arr.sort((a, b) => (marriageKey(a) || '9').localeCompare(marriageKey(b) || '9'));
}

function birthKey(pid) {
  const b = birthEvent(S.byId.persons.get(pid));
  return b?.date_sort || '9';
}
function marriageKey(f) {
  return (S.familyEvents.get(f.id) || []).find(e => e.type === 'MARR' || e.type === '_NIKAH')?.date_sort || '';
}

function applyRow(entity, row) {
  if (!row || !row.id) return;
  const arr = S.data[entity];
  const i = arr.findIndex(r => r.id === row.id);
  // Nur {id}: Datensatz liegt nach der Änderung nicht (mehr) im eigenen Ausschnitt
  if (Object.keys(row).length === 1) { if (i >= 0) arr.splice(i, 1); return; }
  if (i >= 0) arr[i] = row; else arr.push(row);
}
// ---------- Mutationen ----------

/**
 * Etwas anlegen, ohne es bei einem zweiten Versuch zu verdoppeln: Im Funkloch kann die Anfrage ankommen und nur die Antwort
 * verloren gehen. Bis eine Antwort da und verarbeitet ist (fertig), behält derselbe Inhalt dieselbe zufällige Kennung, auch
 * nach „Abbrechen“ und neu geöffnetem Dialog; der Server antwortet dann wie beim ersten Mal (vorgang() in server.mjs).
 * Geänderter Inhalt oder ein neuer Vorgang nach Erfolg bekommt eine neue.
 */
const vorgaenge = new Map(); // Adresse + Inhalt → Kennung
export async function anlegen(url, body, fertig = null) {
  const inhalt = `${url} ${JSON.stringify(body)}`;
  const kennung = vorgaenge.get(inhalt) || Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
  vorgaenge.set(inhalt, kennung);
  if (vorgaenge.size > 100) vorgaenge.delete(vorgaenge.keys().next().value);
  let res;
  try {
    res = await api('POST', url, body, { headers: { 'X-FT-Vorgang': kennung } });
    // Abgerissene Antwort (oder die Anmeldeseite eines WLANs): wie gar keine
    if (!res || typeof res !== 'object') throw Object.assign(new Error(t('Server nicht erreichbar – bitte Verbindung prüfen')), { status: 0 });
  } catch (e) {
    if (!e.status || e.status > 500) VER.due = true; // vielleicht doch gespeichert: bei nächster Gelegenheit den Stand neu laden
    throw e;
  }
  await fertig?.(res);
  if (vorgaenge.get(inhalt) === kennung) vorgaenge.delete(inhalt);
  return res;
}

export async function create(entity, data, meta = {}) {
  const row = await anlegen(`/api/${entity}`, data);
  markOwn(entity, row);
  applyRow(entity, row);
  rebuild();
  ownWrite();
  emit('change', { entity, id: row.id, op: 'create', ...meta });
  return row;
}

// Je Datensatz nacheinander: Antworten können sich sonst überholen (die ältere Zeile überschriebe die neuere)
const chains = new Map();
function serial(key, fn) {
  const p = (chains.get(key) || Promise.resolve()).then(fn, fn);
  const tail = p.then(() => {}, () => {});
  chains.set(key, tail);
  tail.then(() => { if (chains.get(key) === tail) chains.delete(key); });
  return p;
}

export async function update(entity, id, data, meta = {}) {
  return serial(`${entity}/${id}`, async () => {
    const row = await api('PUT', `/api/${entity}/${id}`, data);
    applyRow(entity, row);
    rebuild();
    ownWrite();
    emit('change', { entity, id, op: 'update', ...meta });
    return row;
  });
}

export async function remove(entity, id, meta = {}) {
  const res = await api('DELETE', `/api/${entity}/${id}`);
  if (entity === 'persons') removed = { id, at: Date.now() };
  dropRec(entity, id); // offene Feld-Änderungen des gelöschten Datensatzes verwerfen
  // Kaskaden (NULL-Setzungen) sicher abbilden: kompletten Stand neu laden
  await reload();
  emit('change', { entity, id, op: 'delete', ...meta });
  return res; // { removed, warning? } – warning z. B. wenn Zugänge/Freigaben jetzt ins Leere zeigen
}

/** Mehrere Operationen atomar. ops: [{op:'create'|'update'|'delete', entity, id?, data?}], "$n" = ID von Ergebnis n. */
/** meta.repoint = {from, to}: Zusammenführen – Zugänge/Freigaben der gelöschten Person `from` zeigen danach auf `to` (nur Admin). */
export async function batch(ops, meta = {}) {
  const { repoint, ...info } = meta;
  const results = await anlegen('/api/batch', repoint ? { ops, repoint } : { ops }, async res => {
    ownWrite();
    ops.forEach((o, i) => { if (o.op === 'create') markOwn(o.entity, res[i]); });
    if (ops.some(o => o.op === 'delete')) await reload();
    else {
      ops.forEach((o, i) => applyRow(o.entity, res[i]));
      rebuild();
    }
  });
  emit('change', { entity: 'batch', op: 'batch', results, ...info });
  return results;
}

export async function reload() {
  const d = await api('GET', '/api/tree', undefined, { onHeaders: noteTreeVersion });
  for (const e of ENTITIES) S.data[e] = d[e] || [];
  S.settings = d.settings || {};
  applyPerm(d.perm);
  rebuild();
  dropGoneConflicts();
}

export async function saveSettings(obj) {
  S.settings = await api('PUT', '/api/settings', obj);
  emit('change', { entity: 'settings', op: 'update' });
  return S.settings;
}

export async function upload(file, name) {
  // i18n-ignore – Ersatz-Dateiname für den Server, keine Anzeige
  return api('POST', `/api/upload?name=${encodeURIComponent(name || file.name || 'datei')}`, file, { raw: true, headers: { 'Content-Type': 'application/octet-stream' } });
}

// ---------- Sicheres Speichern (Bearbeitungsleiste) ----------
//
// saveField(entity, id, {feld: wert}, { delay }) sammelt Teiländerungen je Datensatz und sendet sie nach `delay` ms
// (0 = sofort) – je Datensatz nacheinander, die nächste Anfrage erst nach der Antwort. Alle Verzögerungen sind hier
// registriert: flushSaves() sendet sofort (Seite verborgen, pagehide, Personenwechsel, „Fertig“).
// Scheitert das Senden an Netz, Sitzung oder Server (Status 0, 401, 408, 429, 5xx), bleibt die Änderung in einer
// Warteschlange (Speicher + localStorage 'ft.pending.<userId>') und wird bei 'online', bei Rückkehr in den Vordergrund
// und nach Neustart/Anmeldung erneut gesendet – nur wenn der Datensatz noch existiert. Andere Fehler (400, 403, 404 …)
// verwerfen die Änderung – liegt es am Ort eines Ereignisses (inzwischen gelöscht), nur diesen.
// Zwei bearbeiten dasselbe Textfeld: Mit der Änderung geht der Ausgangswert mit (_base). Steht auf dem Server inzwischen
// etwas anderes, antwortet er mit 409 – die Eingabe wird dann nicht verworfen, sondern zurückgehalten (held), bis der
// Benutzer entscheidet (conflict.js → resolveConflict). Auswahlfelder (Typ, Geschlecht …): die letzte Wahl gilt.
// Ereignisse: 'save' { state: 'saving'|'saved'|'failed'|'error'|'conflict'|'idle', entity, id, fields, error },
// 'conflict' (es wartet eine Entscheidung) und 'pending-dropped' { gone, conflicts } (verworfen nach dem Neustart).

const RECS = new Map(); // `${entity}/${id}` → { entity, id, next, base, sending, held, tried, timer, due, failed, waiters, source, silent, error }
const resolvers = new Map(); // `${entity}.${feld}` → { patch: async (wert, meta) → echte Felder, current: row → Vergleichswert }
const TAB = Math.random().toString(36).slice(2, 10);
let retryTimer = null, retryMs = 15000;

/**
 * Feld, das vor dem Senden umgerechnet wird – z. B. Ortstext → place_id ('events', '$place').
 * def = { patch: async (wert, { source }) => ({ place_id }), current: row => vergleichbarer Wert der Zeile }.
 */
export function setFieldResolver(entity, field, def) { resolvers.set(`${entity}.${field}`, def); }

const isEmpty = o => !o || !Object.keys(o).length;
const norm = v => (v == null ? '' : String(v));
function currentValue(entity, field, row) {
  const r = resolvers.get(`${entity}.${field}`);
  return r?.current ? r.current(row) : row?.[field];
}
function sameValue(field, a, b) {
  if (field === 'date') return normalizeDate(norm(a)) === normalizeDate(norm(b));
  return norm(a).trim() === norm(b).trim();
}
/** Textfelder, die mit Ausgangswert gesendet werden (gleichzeitiges Bearbeiten erkennen). */
const GUARDED = new Set(['first_name', 'last_name', 'name_prefix', 'name_suffix', 'nickname', 'notes', 'description', 'text', 'title', 'value', 'cause', 'date',
  'author', 'publication', 'repository', 'call_number', 'url', 'name', 'county', 'state', 'country']);
/** Gleicher Inhalt? Leerraum zählt nicht (sonst Fehlalarme) – wie checkBase in server.mjs. */
const flat = (field, v) => (field === 'date' ? normalizeDate(norm(v)) : norm(v)).replace(/\s+/g, ' ').trim();
const alike = (field, a, b) => flat(field, a) === flat(field, b);
/** Kurzer Fingerabdruck eines gesendeten Werts – um eigene Sendungen wiederzuerkennen, deren Antwort verloren ging. */
function tag(field, v) {
  const s = flat(field, v);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 33) ^ s.charCodeAt(i)) >>> 0;
  return `${s.length}.${h.toString(36)}`;
}
/** Netz, abgelaufene Sitzung, Überlastung: später erneut versuchen. */
const retriable = e => !e?.status || [401, 408, 425, 429].includes(e.status) || e.status >= 500;

function recOf(entity, id) {
  const key = `${entity}/${id}`;
  let r = RECS.get(key);
  if (!r) {
    r = { key, entity, id, next: {}, base: {}, sending: null, held: {}, tried: {}, timer: null, due: 0, failed: false, waiters: [], source: 'inspector', silent: false, error: null, run: null };
    RECS.set(key, r);
  }
  return r;
}
function tidy(r) {
  if (isEmpty(r.next) && isEmpty(r.held) && !r.sending && !r.timer && !r.waiters.length) RECS.delete(r.key);
}

/**
 * Änderung sicher speichern (siehe oben). Liefert ein Promise mit der gespeicherten Zeile; abgelehnt mit dem Fehler –
 * err.queued = true, wenn die Änderung in der Warteschlange liegt und später erneut gesendet wird (oder auf eine
 * Entscheidung wartet). silent: Ansichten nicht neu zeichnen (der Cursor steht noch im Feld), gilt auch beim Nachsenden.
 * base = { feld: Wert, auf dem die Eingabe aufbaut } – das Feld kann älter sein als der geladene Stand.
 */
export function saveField(entity, id, patch, { delay = 450, source = 'inspector', silent = false, base = null } = {}) {
  const r = recOf(entity, id);
  r.source = source;
  r.silent = silent;
  const row = S.byId[entity]?.get(id);
  for (const [f, v] of Object.entries(patch || {})) {
    if (f in r.held) { r.held[f].value = v; continue; } // wartet auf die Entscheidung – nur die eigene Fassung mitführen
    if (!(f in r.base)) r.base[f] = base && base[f] !== undefined ? base[f] : currentValue(entity, f, row);
    r.next[f] = v;
  }
  if (isEmpty(r.next) && !isEmpty(r.held)) {
    persist();
    return Promise.reject(Object.assign(new Error('conflict'), { queued: true }));
  }
  r.failed = false;
  r.error = null;
  const p = new Promise((resolve, reject) => r.waiters.push({ resolve, reject }));
  r.due = Date.now() + Math.max(0, delay);
  persist();
  schedule(r);
  return p;
}

function schedule(r) {
  if (r.sending || r.failed) return; // nach der Antwort bzw. beim nächsten Versuch
  clearTimeout(r.timer);
  r.timer = null;
  const wait = r.due - Date.now();
  if (wait <= 0) send(r);
  else r.timer = setTimeout(() => { r.timer = null; send(r); }, wait);
}

async function resolvePatch(entity, fields, source) {
  const out = {};
  for (const [f, v] of Object.entries(fields)) {
    const res = resolvers.get(`${entity}.${f}`);
    Object.assign(out, res ? await res.patch(v, { source }) : { [f]: v });
  }
  return out;
}

function send(r) {
  if (r.sending || isEmpty(r.next)) return r.run || Promise.resolve();
  clearTimeout(r.timer);
  r.timer = null;
  const fields = r.next, waiters = r.waiters;
  r.next = {};
  r.waiters = [];
  r.sending = fields;
  const info = { entity: r.entity, id: r.id, fields: Object.keys(fields) };
  emit('save', { state: 'saving', ...info });
  r.run = (async () => {
    let row = null, err = null;
    try {
      const data = await resolvePatch(r.entity, fields, r.source);
      const base = {};
      for (const f of Object.keys(fields)) if (GUARDED.has(f) && f in data && f in r.base) base[f] = r.base[f] ?? '';
      row = await update(r.entity, r.id, isEmpty(base) ? data : { ...data, _base: base }, { source: r.source, ...(r.silent ? { silent: true } : {}) });
    } catch (e) { err = e || new Error('?'); }
    r.sending = null;
    r.run = null;
    if (!err) {
      for (const f of Object.keys(fields)) {
        // Inzwischen weitergetippt: Die nächste Sendung baut auf dem eben Gespeicherten auf
        if (f in r.next) r.base[f] = row && (f in row || resolvers.has(`${r.entity}.${f}`)) ? currentValue(r.entity, f, row) : fields[f];
        else delete r.base[f];
        delete r.tried[f];
      }
      r.error = null;
      retryMs = 15000;
      for (const w of waiters) w.resolve(row);
      emit('save', { state: 'saved', ...info, row });
    } else if (retriable(err)) {
      r.next = { ...fields, ...r.next }; // Neueres gewinnt
      r.failed = true;
      r.error = err;
      err.queued = true;
      // Vielleicht kam es doch an und nur die Antwort fehlt: merken, damit es später nicht als fremde Änderung gilt
      if (![401, 425, 429].includes(err.status)) for (const [f, v] of Object.entries(fields)) if (GUARDED.has(f) && !r.tried[f]?.includes(tag(f, v))) r.tried[f] = [...(r.tried[f] || []), tag(f, v)].slice(-40);
      for (const w of r.waiters.splice(0)) w.reject(err);
      for (const w of waiters) w.reject(err);
      emit('save', { state: 'failed', ...info, error: err });
      scheduleRetry(err);
    } else if (err.status === 409 && err.data?.conflict) {
      err.queued = true;
      const asked = hold(r, fields, err.data);
      for (const w of waiters) w.reject(err);
      if (asked.length) {
        emit('save', { state: 'conflict', ...info, fields: asked });
        emit('conflict', { entity: r.entity, id: r.id, fields: asked });
      }
    } else if ('$place' in fields && info.fields.length > 1 && [403, 409].includes(err.status)) {
      // Der Ort wurde inzwischen gelöscht oder zusammengeführt: nur ihn verwerfen, das Übrige einmal nachsenden
      const { $place: ort, ...rest } = fields;
      if (!('$place' in r.next)) delete r.base.$place;
      r.next = { ...rest, ...r.next };
      r.waiters.unshift(...waiters);
      r.due = 0;
      const error = Object.assign(new Error(t('Der Ort „{ort}“ wurde nicht gespeichert. Bitte die Seite neu laden und den Ort noch einmal eintragen.', { ort })), { status: err.status });
      emit('save', { state: 'error', ...info, fields: ['$place'], error, orphan: true });
    } else {
      for (const f of Object.keys(fields)) if (!(f in r.next)) delete r.base[f];
      for (const w of waiters) w.reject(err);
      // orphan: niemand wartet mehr auf das Ergebnis (erneuter Versuch aus der Warteschlange) – die Oberfläche meldet es
      emit('save', { state: 'error', ...info, error: err, orphan: !waiters.length });
      if (!waiters.length && err.status === 404) emit('pending-dropped', { gone: info.fields.length, conflicts: 0 });
    }
    persist();
    if (!r.failed && !isEmpty(r.next)) schedule(r);
    tidy(r);
    if (!pendingCount()) emit('save', { state: 'idle' });
  })();
  return r.run;
}

/**
 * 409: Jemand hat dieselbe Angabe inzwischen anders gespeichert. Die eigene Eingabe bleibt zurückgehalten liegen, die
 * nicht betroffenen Felder derselben Sendung gehen gleich noch einmal hinaus. Rückgabe: Felder, die eine Entscheidung brauchen.
 */
function hold(r, fields, { conflict: theirs, by = '', own = false }) {
  const asked = [];
  for (const [f, v] of Object.entries(fields)) {
    const mine = f in r.next ? r.next[f] : v;
    const known = f in theirs && r.tried[f]?.includes(tag(f, theirs[f])); // eigene Sendung, deren Antwort verloren ging
    if (f in theirs && !known) {
      delete r.next[f];
      r.held[f] = { value: mine, base: r.base[f], theirs: theirs[f], by, own };
      asked.push(f);
    } else {
      r.next[f] = mine;
      if (known) r.base[f] = theirs[f];
    }
  }
  // Der geladene Stand kennt jetzt die gespeicherte Fassung
  const row = S.byId[r.entity]?.get(r.id);
  if (row) {
    applyRow(r.entity, { ...row, ...theirs, ...(r.entity === 'events' && 'date' in theirs ? { date_sort: sortKey(theirs.date) } : {}) });
    rebuild();
  }
  return asked;
}

/** Gespeicherte Fassung zu einer offenen Entscheidung – der geladene Stand ist nie älter als die Antwort des Servers. */
function storedValue(r, field) {
  const row = S.byId[r.entity]?.get(r.id);
  return row ? currentValue(r.entity, field, row) ?? '' : r.held[field].theirs;
}
/** Offene Entscheidungen: [{ entity, id, field, mine, theirs, by, own }]. */
export function conflictList() {
  return [...RECS.values()].flatMap(r => Object.entries(r.held).map(([field, h]) => ({ entity: r.entity, id: r.id, field, mine: h.value, theirs: storedValue(r, field), by: h.by, own: h.own })));
}
export const conflictCount = () => [...RECS.values()].reduce((n, r) => n + Object.keys(r.held).length, 0);

/**
 * Entscheidung: how = 'mine' (eigene Fassung speichern) | 'theirs' (gespeicherte übernehmen) | 'both' (Texte
 * zusammenführen). Rückgabe { value, saved }: der jetzt gültige Wert und das Promise der Speicherung.
 */
export function resolveConflict(entity, id, field, how) {
  const r = RECS.get(`${entity}/${id}`), h = r?.held[field];
  if (!h) return null;
  const theirs = storedValue(r, field);
  delete r.held[field];
  delete r.tried[field];
  if (how === 'theirs') {
    delete r.base[field];
    persist();
    tidy(r);
    emit('save', { state: pendingCount() ? 'saving' : 'idle', entity, id, fields: [field] });
    emit('change', { entity, id, op: 'update', source: 'conflict' });
    return { value: theirs, saved: Promise.resolve(null) };
  }
  const value = how === 'both' ? mergeTexts(h.base, h.value, theirs) : h.value;
  r.base[field] = theirs; // wer jetzt noch einmal ändert, löst wieder eine Rückfrage aus
  return { value, saved: saveField(entity, id, { [field]: value }, { delay: 0, source: 'conflict' }) };
}

/**
 * Zwei Fassungen eines Textes zusammenführen, ohne dass etwas verschwindet. Haben beide an verschiedenen Stellen des
 * Ausgangstextes geändert, gelten beide Änderungen; sonst bleibt der gemeinsame Anfang und Schluss einmal stehen und
 * dazwischen kommt erst der gespeicherte, dann (neue Zeile) der eigene Text. Verglichen wird wortweise.
 */
export function mergeTexts(base, mine, theirs) {
  const words = s => norm(s).replace(/\r\n?/g, '\n').match(/\s+|\S+/g) || [];
  const diff = (x, y) => { // die eine Stelle, an der y von x abweicht
    let p = 0, s = 0;
    while (p < x.length && p < y.length && x[p] === y[p]) p++;
    while (s < x.length - p && s < y.length - p && x[x.length - 1 - s] === y[y.length - 1 - s]) s++;
    return { from: p, to: x.length - s, ins: y.slice(p, y.length - s) };
  };
  const B = words(base), M = words(mine), T = words(theirs);
  const a = diff(B, T), b = diff(B, M);
  if (a.from === a.to && !a.ins.length) return M.join(''); // nur eine Seite hat etwas geändert
  if (b.from === b.to && !b.ins.length) return T.join('');
  if (a.to < b.from || b.to < a.from) {
    const [first, last] = a.from < b.from ? [a, b] : [b, a];
    return [...B.slice(0, first.from), ...first.ins, ...B.slice(first.to, last.from), ...last.ins, ...B.slice(last.to)].join('');
  }
  const d = diff(T, M);
  const own = d.ins.join('').trim(), other = T.slice(d.from, d.to).join('').trim();
  if (!own) return T.join('');
  if (!other) return M.join('');
  const end = T.slice(d.to).join('');
  return `${T.slice(0, d.to).join('').trimEnd()}\n${own}${end && !/^\s/.test(end) ? ' ' : ''}${end}`;
}

function scheduleRetry(err) {
  if (err?.status === 401 || retryTimer) return; // abgelaufene Sitzung: erst nach der Anmeldung (Neustart)
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { scheduleRetry(); return; }
    flushPending();
  }, retryMs);
  retryTimer?.unref?.(); // Node (Tests): Prozess nicht offen halten
  retryMs = Math.min(retryMs * 2, 5 * 60000);
}

/** Alle verzögerten Änderungen sofort senden. Promise: erfüllt, wenn diese Sendungen beantwortet sind. */
export function flushSaves() {
  const runs = [];
  for (const r of [...RECS.values()]) {
    if (r.sending) runs.push(r.run);
    else if (!r.failed && !isEmpty(r.next)) { r.due = 0; runs.push(send(r)); }
  }
  return Promise.all(runs.filter(Boolean)).then(() => {});
}

/** Verzögertes sofort senden und fehlgeschlagene Änderungen (Warteschlange) erneut versuchen. */
export function flushPending() {
  clearTimeout(retryTimer);
  retryTimer = null;
  for (const r of RECS.values()) if (r.failed) { r.failed = false; r.due = 0; }
  return flushSaves();
}

/** Zahl der noch nicht gespeicherten Feld-Änderungen (verzögert, unterwegs oder in der Warteschlange). */
export function pendingCount() {
  let n = 0;
  for (const r of RECS.values()) n += Object.keys(r.next).length + Object.keys(r.sending || {}).length;
  return n;
}
/** Zahl der fehlgeschlagenen Feld-Änderungen in der Warteschlange. */
export function failedCount() {
  let n = 0;
  for (const r of RECS.values()) if (r.failed) n += Object.keys(r.next).length;
  return n;
}
/**
 * Offene Werte eines Datensatzes: { feld: { value, failed, sending } } – damit eine neu gezeichnete Leiste
 * nicht den alten Stand zeigt, sondern das Getippte (und es markiert).
 */
export function pendingFields(entity, id) {
  const r = RECS.get(`${entity}/${id}`);
  if (!r) return {};
  const out = {};
  for (const [f, value] of Object.entries(r.sending || {})) out[f] = { value, failed: false, sending: true };
  for (const [f, value] of Object.entries(r.next)) out[f] = { value, failed: r.failed, sending: false };
  for (const [f, h] of Object.entries(r.held)) out[f] = { value: h.value, failed: true, sending: false };
  return out;
}
/** Alle Datensätze mit offenen Änderungen: [{ entity, id, fields, failed }]. */
export function pendingList() {
  return [...RECS.values()].filter(r => !isEmpty(r.next) || r.sending || !isEmpty(r.held))
    .map(r => ({ entity: r.entity, id: r.id, fields: [...new Set([...Object.keys(r.sending || {}), ...Object.keys(r.next), ...Object.keys(r.held)])], failed: r.failed }));
}
/** Noch nicht gesendete Änderung eines Feldes verwerfen (z. B. Eingabe zurückgenommen). */
export function discardField(entity, id, field) {
  const r = RECS.get(`${entity}/${id}`);
  if (!r || !(field in r.next)) return;
  delete r.next[field];
  if (!(r.sending && field in r.sending)) delete r.base[field];
  if (isEmpty(r.next)) { clearTimeout(r.timer); r.timer = null; r.failed = false; for (const w of r.waiters.splice(0)) w.resolve(null); }
  persist();
  tidy(r);
  emit('save', { state: pendingCount() ? 'saving' : 'idle', entity, id, fields: [field] });
}
function dropRec(entity, id) {
  const r = RECS.get(`${entity}/${id}`);
  if (!r) return;
  clearTimeout(r.timer);
  r.timer = null;
  r.next = {};
  r.held = {};
  r.failed = false;
  for (const w of r.waiters.splice(0)) w.resolve(null);
  persist();
  tidy(r);
}
/** Offene Entscheidungen zu Datensätzen, die es nicht mehr gibt: verwerfen und einmal melden (sonst hinge die Anzeige). */
function dropGoneConflicts() {
  let gone = 0;
  for (const r of [...RECS.values()]) {
    if (isEmpty(r.held) || S.byId[r.entity]?.has(r.id)) continue;
    gone += Object.keys(r.held).length;
    r.held = {};
    tidy(r);
  }
  if (!gone) return;
  persist();
  emit('pending-dropped', { gone, conflicts: 0 });
  emit('save', { state: pendingCount() ? 'saving' : 'idle' });
}

// ----- Warteschlange im Browser (localStorage), je Benutzer -----

function storage() {
  try { const s = globalThis.localStorage; return s && typeof s.getItem === 'function' ? s : null; } catch { return null; }
}
const journalKey = () => `ft.pending.${S.me?.user?.id || 'local'}`;
function readJournal() {
  const st = storage();
  if (!st) return [];
  try { const v = JSON.parse(st.getItem(journalKey()) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
/** Offene Änderungen dieses Tabs speichern; Einträge anderer Tabs (jünger als ein Tag) bleiben erhalten – außer claim (übernommen). */
function persist(claim = false) {
  const st = storage();
  if (!st) return;
  const now = Date.now();
  const mine = [];
  for (const r of RECS.values()) {
    const f = { ...(r.sending || {}), ...r.next };
    const b = {};
    for (const k of Object.keys(f)) if (k in r.base) b[k] = r.base[k] ?? null;
    for (const [k, h] of Object.entries(r.held)) { f[k] = h.value; b[k] = h.base ?? null; }
    if (isEmpty(f)) continue;
    // Auch was gerade unterwegs ist, kann ankommen, ohne dass dieser Tab die Antwort noch erlebt
    const sent = { ...r.tried };
    for (const [k, v] of Object.entries(r.sending || {})) if (GUARDED.has(k)) sent[k] = [...(sent[k] || []), tag(k, v)].slice(-40);
    mine.push({ e: r.entity, id: r.id, f, b, src: r.source, tab: TAB, at: now, ...(r.silent ? { sl: 1 } : {}), ...(isEmpty(sent) ? {} : { t: sent }) });
  }
  const others = claim ? [] : readJournal().filter(x => x && x.tab !== TAB && now - (x.at || 0) < 864e5);
  try {
    if (mine.length || others.length) st.setItem(journalKey(), JSON.stringify([...others, ...mine]));
    else st.removeItem(journalKey());
  } catch { /* Speicher voll oder gesperrt – die Änderungen bleiben im Speicher */ }
}

/**
 * Kam die eigene Eingabe schon an, und jemand hat danach weitergeschrieben? Nur bei reinen Ergänzungen: Die Eingabe wurde
 * gesendet, enthält alle Wörter des Ausgangstextes in ihrer Reihenfolge und ist länger als alles sonst Gesendete, und die
 * gespeicherte Fassung enthält sie ganz. Eine eigene Kürzung sähe genauso aus wie „nie angekommen“ – da wird gefragt.
 */
function arrived(field, base, mine, stored, sent = []) {
  const own = tag(field, mine);
  if (!GUARDED.has(field) || field === 'date' || !sent.includes(own)) return false;
  if (sent.some(x => x !== own && parseInt(x, 10) >= parseInt(own, 10))) return false; // war schon länger: gekürzt oder ersetzt
  const words = s => norm(s).split(/\s+/).filter(Boolean);
  const old = words(base);
  let i = 0;
  for (const w of words(mine)) if (w === old[i]) i++;
  return i === old.length && mergeTexts(base, mine, stored) === norm(stored);
}

/**
 * Nach dem Laden: liegengebliebene Änderungen (auch aus anderen, geschlossenen Tabs) übernehmen und erneut senden.
 * Verworfen wird, was es nicht mehr gibt oder schon gespeichert ist. Hat jemand den Wert inzwischen geändert, entscheidet
 * bei Getipptem der Benutzer (held); bei Auswahlfeldern gilt der gespeicherte Stand.
 */
export function restorePending() {
  const list = readJournal();
  if (!list.length) return 0;
  let gone = 0, conflicts = 0, restored = 0, asked = 0;
  for (const it of list) {
    const fields = it?.f && typeof it.f === 'object' ? it.f : {};
    if (!ENTITIES.includes(it?.e) || isEmpty(fields)) continue;
    const row = S.byId[it.e].get(it.id);
    if (!row) { gone += Object.keys(fields).length; continue; }
    const r = recOf(it.e, it.id);
    if (it.src) r.source = it.src;
    if (it.sl) r.silent = true;
    for (const [f, v] of Object.entries(fields)) {
      if (f in r.next || f in r.held || (r.sending && f in r.sending)) continue;
      const cur = currentValue(it.e, f, row);
      if (sameValue(f, cur, v)) continue; // war schon angekommen
      const known = it.t?.[f]?.includes(tag(f, cur)); // eigene Sendung, deren Antwort verloren ging
      if (it.b && f in it.b && !alike(f, cur, it.b[f]) && !known) { // inzwischen anders geändert
        if (arrived(f, it.b[f], v, cur, it.t?.[f])) continue;
        if (GUARDED.has(f) || f === '$place') { r.held[f] = { value: v, base: it.b[f], theirs: cur ?? '', by: '', own: false }; asked++; } else conflicts++;
        continue;
      }
      r.next[f] = v;
      r.base[f] = it.b && f in it.b && !known ? it.b[f] : cur;
      if (it.t?.[f]) r.tried[f] = it.t[f];
      restored++;
    }
    if (!isEmpty(r.next)) r.failed = true;
    tidy(r);
  }
  persist(true); // alles Übernommene gehört jetzt diesem Tab
  if (gone || conflicts) emit('pending-dropped', { gone, conflicts });
  if (asked) emit('conflict', {});
  if (restored) flushPending();
  return restored;
}

// ---------- Frische Daten: andere haben etwas geändert ----------
// GET /api/version → { v } bei Rückkehr in den Vordergrund (nach > 60 s) und alle 5 min. Anderer Wert → still neu laden
// (Person, Auswahl und Scroll bleiben), bei offenen Speichervorgängen, fokussiertem Eingabefeld oder offenem Dialog
// später. Liefert der Endpunkt 404, bleibt das aus.

const VER = { off: false, known: null, hiddenAt: 0, due: false, poll: null, syncTimer: null, started: false, dueTimer: null };
function noteTreeVersion(h) {
  const v = h?.get?.('X-FT-Version');
  if (v) VER.known = v;
}
async function fetchVersion() {
  if (VER.off || typeof fetch !== 'function') return null;
  try {
    const res = await fetch('/api/version', { headers: { 'X-FT': '1' }, credentials: 'same-origin', cache: 'no-store' });
    if (res.status === 404) { VER.off = true; return null; }
    if (!res.ok) return null;
    const d = await res.json().catch(() => null);
    return d?.v == null ? null : String(d.v);
  } catch { return null; }
}
/** Eigene Änderung: Datenstand merken (kurz danach), damit sie kein „Aktualisiert“ auslöst. */
function ownWrite() {
  if (!VER.started || VER.off) return;
  clearTimeout(VER.syncTimer);
  VER.syncTimer = setTimeout(async () => {
    const v = await fetchVersion();
    if (v != null && !VER.due) VER.known = v;
  }, 2500);
}
function busy() {
  if (pendingCount() || chains.size) return true;
  if (typeof document === 'undefined') return false;
  const ae = document.activeElement;
  if (ae && ae !== document.body && ae.matches?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return true;
  return !!document.querySelector('.modal-wrap');
}
/** Datenstand prüfen und bei Bedarf still neu laden. */
export async function checkVersion() {
  if (VER.off || !S.loaded) return false;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return false;
  const v = await fetchVersion();
  if (v == null) return false;
  if (VER.known == null) { VER.known = v; return false; }
  if (v === String(VER.known)) { VER.due = false; return false; }
  if (busy()) { VER.due = true; return false; }
  VER.due = false;
  try { await reload(); } catch { return false; }
  VER.known = v;
  emit('change', { entity: 'tree', op: 'reload', source: 'refresh' });
  emit('refreshed', { v });
  return true;
}
function tryDue() {
  clearTimeout(VER.dueTimer);
  VER.dueTimer = setTimeout(() => { if (VER.due && !busy()) checkVersion(); }, 1500);
}

function startWatching() {
  if (VER.started || offline() || typeof window === 'undefined' || typeof document === 'undefined') return;
  VER.started = true;
  if (VER.known == null) fetchVersion().then(v => { if (v != null && VER.known == null) VER.known = v; });
  VER.poll = setInterval(() => { if (document.visibilityState === 'visible') checkVersion(); }, 5 * 60000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      VER.hiddenAt = Date.now();
      flushSaves();
      persist();
      return;
    }
    if (failedCount()) flushPending();
    if (VER.hiddenAt && Date.now() - VER.hiddenAt > 60000) checkVersion();
    VER.hiddenAt = 0;
  });
  window.addEventListener('pagehide', () => { flushSaves(); persist(); });
  window.addEventListener('online', () => { if (failedCount()) flushPending(); if (VER.due) tryDue(); });
  // Nachholen, sobald das Eingabefeld verlassen bzw. alles gespeichert ist
  document.addEventListener('focusout', () => { if (VER.due) tryDue(); });
  on('save', s => { if (s.state === 'idle' && VER.due) tryDue(); });
  window.addEventListener('beforeunload', e => {
    flushSaves();
    persist();
    // Warnen, solange etwas nicht gespeichert werden konnte (keepalive-Sendungen laufen auch nach dem Schließen weiter).
    // Abgelaufene Sitzung nicht: Das Neuladen gehört zur Anmeldung, die Änderungen liegen sicher im localStorage.
    const stuck = [...RECS.values()].some(r => r.failed && !isEmpty(r.next) && r.error?.status !== 401);
    if (stuck || conflictCount() || (pendingCount() && navigator.onLine === false)) { e.preventDefault(); e.returnValue = ''; }
  });
}

// ---------- Auswahl ----------

let current = null;
export function currentPerson() {
  if (current && S.byId.persons.has(current)) return S.byId.persons.get(current);
  return startPerson();
}
let removed = { id: null, at: 0 }; // zuletzt hier gelöschte Person (die Ansicht wechselt gleich zu einem Angehörigen)
/**
 * Person einer Adresse (#/family/<id>, #/tree/<id>): ohne ID die aktuelle. Gibt es die ID nicht (gelöscht, nicht
 * freigegeben, gerade erst angelegt), null – nicht stillschweigend jemand anderes.
 */
export function personFor(id) {
  if (!id || (removed.id === id && Date.now() - removed.at < 5000)) return currentPerson();
  return person(id);
}
const lookups = new Map(); // Personen-ID → Zeitpunkt der letzten Suche auf dem Server
/** Unbekannte Person einmal auf dem Server suchen (Stand neu laden, danach 'change'). true = Suche läuft jetzt. */
export function lookUpPerson(id) {
  if (Date.now() - (lookups.get(id) || 0) < 60000) return false;
  lookups.set(id, Date.now());
  reload().catch(() => {}).then(() => emit('change', { entity: 'tree', op: 'reload', source: 'refresh' }));
  return true;
}
export function setCurrent(pid) {
  if (!pid || pid === current) return;
  flushSaves(); // Personenwechsel: Verzögertes sofort senden
  current = pid;
  try { localStorage.setItem('ft.current', pid); } catch { /* egal */ }
  emit('select', pid);
}
export function restoreCurrent() {
  try { current = localStorage.getItem('ft.current'); } catch { current = null; }
}
/** Startperson: persönliche Wahl des Benutzers, sonst Hauptperson des Stammbaums (für Mitglieder setzt der Server sie passend). */
export function startPerson() {
  return S.byId.persons.get(S.me?.user?.start_person_id) || S.byId.persons.get(S.settings.start_person) || S.data.persons[0] || null;
}

// ---------- Abfragen ----------

export const person = id => S.byId.persons.get(id) || null;
export const family = id => S.byId.families.get(id) || null;
export const place = id => S.byId.places.get(id) || null;
export const media = id => S.byId.media.get(id) || null;
export const source = id => S.byId.sources.get(id) || null;
export const label = id => S.byId.labels.get(id) || null;

export function fullName(p, { prefix = true } = {}) {
  if (!p) return '';
  const n = [prefix ? p.name_prefix : '', p.first_name, p.last_name, p.name_suffix].filter(Boolean).join(' ').trim();
  return n || t('Unbenannt');
}
export function sortName(p) {
  if (!p) return '';
  const last = p.last_name || '';
  const first = p.first_name || '';
  return last && first ? `${last}, ${first}` : (last || first || t('Unbenannt'));
}
export function initials(p) {
  return ((p?.first_name || '?')[0] + (p?.last_name || '')[0] || '').toUpperCase();
}

export const eventsOf = pid => S.personEvents.get(pid) || [];
export const familyEventsOf = fid => S.familyEvents.get(fid) || [];
// Datierte Ereignisse gehen vor: eine Geburt ohne Datum (nur Ort) verdrängt nicht die datierte Taufe.
const firstOf = (ev, main, alt) => ev.find(e => e.type === main && e.date) || ev.find(e => alt.includes(e.type) && e.date)
  || ev.find(e => e.type === main) || ev.find(e => alt.includes(e.type)) || null;
export function birthEvent(p) {
  if (!p) return null;
  return firstOf(S.personEvents.get(p.id) || [], 'BIRT', ['CHR', 'BAPM']);
}
export function deathEvent(p) {
  if (!p) return null;
  return firstOf(S.personEvents.get(p.id) || [], 'DEAT', ['BURI', 'CREM']);
}
export function marriageEvent(f) {
  return (S.familyEvents.get(f?.id) || []).find(e => e.type === 'MARR' || e.type === '_NIKAH') || null;
}
export const birthYear = p => yearOf(birthEvent(p)?.date);
export const deathYear = p => yearOf(deathEvent(p)?.date);

/**
 * Geschätztes Geburtsjahr ohne eigenes Datum – aus Nachkommen (25 Jahre je Generation),
 * Geschwistern, Partnern und Eltern. Liefert das früheste Indiz oder null.
 */
function estimateBirthYear(p) {
  const est = [];
  const seen = new Set([p.id]);
  let frontier = [p.id];
  for (let g = 1; g <= 6 && frontier.length; g++) {
    const next = [];
    for (const id of frontier) {
      for (const c of childrenOfPerson(id)) {
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        const y = birthYear(c);
        if (y != null) est.push(y - 25 * g); else next.push(c.id);
      }
    }
    frontier = next;
  }
  for (const s of siblingsOf(p.id)) { const y = birthYear(s.person); if (y != null) est.push(y); }
  for (const q of partnersOf(p.id)) { const y = birthYear(q); if (y != null) est.push(y); }
  const pf = parentFamilies(p.id)[0];
  for (const par of [pf?.father, pf?.mother]) { const y = par && birthYear(par); if (y) est.push(y + 25); }
  return est.length ? Math.min(...est) : null;
}

/**
 * Lebensstatus: {living, certain, est}. certain = Todesereignis oder eigenes Geburtsjahr vorhanden;
 * sonst Schätzung über Angehörige (ohne jedes Indiz: vermutlich lebend).
 */
export function lifeStatus(p) {
  if (!p) return { living: false, certain: true };
  if (lifeCache.has(p.id)) return lifeCache.get(p.id);
  const nowY = new Date().getFullYear();
  let r;
  if (deathEvent(p)) r = { living: false, certain: true };
  else {
    const y = birthYear(p);
    if (y != null) r = { living: y > nowY - 110, certain: true };
    else {
      const est = estimateBirthYear(p);
      r = { living: est == null || est > nowY - 100, certain: false, est };
    }
  }
  lifeCache.set(p.id, r);
  return r;
}
/** Lebend = kein Todesereignis und (geschätzt) nicht älter als 110 Jahre. */
export function isLiving(p) {
  return lifeStatus(p).living;
}

export function age(p) {
  const b = birthEvent(p);
  if (!b?.date) return null;
  const d = deathEvent(p);
  if (d) return d.type === 'DEAT' && d.date ? yearsBetween(b.date, d.date) : null;
  return isLiving(p) ? yearsBetween(b.date) : null;
}

const Q_SHORT = { abt: N_('um {jahr}'), est: N_('um {jahr}'), cal: N_('um {jahr}'), bef: N_('vor {jahr}'), aft: N_('nach {jahr}'), from: N_('ab {jahr}'), to: N_('bis {jahr}') };
/** Kurzform eines Datums: Jahr samt Zusatz ("um 1900", "vor 1900", "1940/1950"); Freitext unverändert. */
function shortYear(str) {
  const d = parseDate(str);
  if (!d) return '';
  if (d.q === 'text') return d.text;
  if (d.b) return `${d.a.y}/${d.b.y}`;
  return Q_SHORT[d.q] ? t(Q_SHORT[d.q], { jahr: d.a.y }) : String(d.a.y);
}

/** "1950 – 2010", "* 1950", "† 2010", "~ 1850" (nur Taufdatum bekannt), "um 1900 – vor 1990" */
export function lifespan(p, { full = false } = {}) {
  const b = birthEvent(p), d = deathEvent(p);
  const bs = (full ? fmtDate(b?.date) : shortYear(b?.date)) || '';
  const ds = (full ? fmtDate(d?.date) : shortYear(d?.date)) || '';
  const baptism = !!bs && b.type !== 'BIRT';
  if (bs && ds) return `${baptism ? '~ ' : ''}${bs} – ${ds}`;
  if (bs) return `${baptism ? '~' : '*'} ${bs}`;
  if (ds) return `† ${ds}`;
  return '';
}

export function placeName(pl, { short = false } = {}) {
  if (!pl) return '';
  if (short) return pl.name || pl.county || pl.state || pl.country || '';
  return [pl.name, pl.county, pl.state, pl.country].filter(Boolean).join(', ');
}
export const eventPlace = (ev, opts) => placeName(place(ev?.place_id), opts);
export const eventLabel = ev => {
  const ty = eventType(ev.type, ev.family_id ? 'family' : 'person');
  return (ev.type === 'EVEN' || ev.type === 'FACT') && ev.description ? ev.description : ty.label;
};

/** Leibliches Kindschaftsverhältnis? natural/unknown (oder leer) – Adoptiv-, Pflege- und Stiefkinder nicht. */
export const isBloodRel = rel => !rel || rel === 'natural' || rel === 'unknown';

/** Elternfamilien: [{family, father, mother, rel}] – leibliche zuerst. */
export function parentFamilies(pid) {
  return (S.parentFams.get(pid) || [])
    .map(x => ({ family: x.family, rel: x.rel, row: x.row, father: person(x.family.man_id), mother: person(x.family.woman_id) }))
    .sort((a, b) => (a.rel === 'natural' ? 0 : 1) - (b.rel === 'natural' ? 0 : 1));
}
export function parentsOf(pid) {
  const pf = parentFamilies(pid)[0];
  return pf ? { family: pf.family, father: pf.father, mother: pf.mother } : { family: null, father: null, mother: null };
}
export function fatherOf(pid) { return parentsOf(pid).father; }
export function motherOf(pid) { return parentsOf(pid).mother; }

/** Partnerfamilien: [{family, partner}] */
export function partnerFamilies(pid) {
  return (S.spouseFams.get(pid) || []).map(f => ({ family: f, partner: person(f.man_id === pid ? f.woman_id : f.man_id) }));
}
export function partnersOf(pid) {
  return partnerFamilies(pid).map(x => x.partner).filter(Boolean);
}
export function childrenOfFamily(fid) {
  return (S.kids.get(fid) || []).map(c => person(c.child_id)).filter(Boolean);
}
export function childrenOfPerson(pid) {
  const out = [];
  const seen = new Set();
  for (const f of S.spouseFams.get(pid) || []) {
    for (const c of childrenOfFamily(f.id)) if (!seen.has(c.id)) { seen.add(c.id); out.push(c); }
  }
  return out;
}
const bloodRows = pid => (S.parentFams.get(pid) || []).filter(x => isBloodRel(x.rel));
const bloodParents = pid => new Set(bloodRows(pid).flatMap(x => [x.family.man_id, x.family.woman_id]).filter(Boolean));

/**
 * Geschwister: [{person, half, rel?}] in Geburtsreihenfolge.
 * Leiblich verbunden über gemeinsame Eltern-PERSONEN (nicht Familien-Datensätze): voll = beide Eltern gemeinsam
 * (oder dieselbe Familie), sonst half = true. Adoptiv-/Pflegegeschwister derselben Familie mit rel = 'adopted'/'foster';
 * reine Stiefkind-Verbindungen sind keine Geschwister.
 */
export function siblingsOf(pid) {
  const mine = bloodRows(pid), myParents = bloodParents(pid);
  const myFams = new Set(mine.map(x => x.family.id));
  const cands = new Set();
  const addKids = fid => { for (const c of S.kids.get(fid) || []) if (isBloodRel(c.relation)) cands.add(c.child_id); };
  for (const fid of myFams) addKids(fid);
  for (const par of myParents) for (const f of S.spouseFams.get(par) || []) addKids(f.id);
  cands.delete(pid);
  const out = new Map();
  for (const cid of cands) {
    const c = person(cid);
    if (!c) continue;
    const shared = [...bloodParents(cid)].filter(x => myParents.has(x)).length;
    const full = shared >= 2 || bloodRows(cid).some(y => myFams.has(y.family.id));
    out.set(cid, { person: c, half: !full });
  }
  // Adoptiv- und Pflegegeschwister: gleiche Familie, mindestens eine Seite nicht leiblich
  for (const x of S.parentFams.get(pid) || []) {
    if (x.rel === 'step') continue;
    for (const row of S.kids.get(x.family.id) || []) {
      if (row.child_id === pid || out.has(row.child_id) || row.relation === 'step') continue;
      const c = person(row.child_id);
      if (c) out.set(c.id, { person: c, half: false, rel: isBloodRel(x.rel) ? row.relation : x.rel });
    }
  }
  return [...out.values()].sort((a, b) => birthKey(a.person.id).localeCompare(birthKey(b.person.id)));
}

/** Leibliche Vorfahren als Map id → Generation (1 = Eltern); Adoptiv-, Pflege- und Stiefeltern zählen nicht. */
export function ancestors(pid, maxGen = 99) {
  const res = new Map();
  let frontier = [pid];
  for (let g = 1; g <= maxGen && frontier.length; g++) {
    const next = [];
    for (const id of frontier) {
      for (const pf of bloodRows(id)) {
        for (const par of [pf.family.man_id, pf.family.woman_id]) {
          if (par && !res.has(par) && par !== pid) { res.set(par, g); next.push(par); }
        }
      }
    }
    frontier = next;
  }
  return res;
}
/** Leibliche Nachkommen als Map id → Generation (1 = Kinder); Adoptiv-, Pflege- und Stiefkinder zählen nicht. */
export function descendants(pid, maxGen = 99) {
  const res = new Map();
  let frontier = [pid];
  for (let g = 1; g <= maxGen && frontier.length; g++) {
    const next = [];
    for (const id of frontier) {
      for (const f of S.spouseFams.get(id) || []) {
        for (const c of S.kids.get(f.id) || []) {
          const cid = c.child_id;
          if ((!isBloodRel(c.relation) && c.relation !== 'adopted') || res.has(cid) || cid === pid || !S.byId.persons.has(cid)) continue;
          res.set(cid, g); next.push(cid);
        }
      }
    }
    frontier = next;
  }
  return res;
}

export function photoOf(p) {
  if (!p) return null;
  const m = media(p.photo_id) || media((S.mediaLinks.person_id.get(p.id) || [])[0]?.media_id);
  if (!m || !(m.mime || '').startsWith('image') && !/\.(jpe?g|png|gif|webp)$/i.test(m.file)) return null;
  return m;
}
/** Foto laden (Response) – zum Einbetten in Diagramme und Berichte. */
export const fetchMedia = async url => (offline() ? new Response(offline().foto(url)) : fetch(url, { credentials: 'same-origin' }));
/**
 * Adresse einer Mediendatei. Gespeichert ist „media/<Name>“ oder, aus GEDCOM-Dateien anderer Programme, eine Internetadresse oder ein
 * beliebiger Pfad: Der gilt ab dem Medienordner und führt nie hinaus.
 */
export function mediaUrl(path) {
  if (!path) return '';
  if (offline()) return offline().url(path);
  if (/^(https?:|data:)/i.test(path)) return path;
  const teile = path.split('/').filter(x => x && !/^\.\.?$/.test(x));
  if (teile[0] === 'media') teile.shift();
  return `/media/${teile.join('/').replace(/[%?#\\]/g, encodeURIComponent)}`;
}

/**
 * Suchnormalisierung: Groß/klein, Akzente und türkische Buchstaben egal (ı/İ → i, ş → s, ç → c, ğ → g),
 * Umschreibungen wie in Urkunden (oe → ö, ae → ä, ue → ü, ß → ss) und Endungen -d/-t (Mehmed = Mehmet, Ahmed = Ahmet).
 */
export function normSearch(s) {
  return normTyped(s).replace(/\b([a-z]{3,})d\b/g, '$1t');
}
/** Wie normSearch, aber ohne die Endungsregel -d → -t: für unfertig Getipptes („Hamd“ soll „Hamdi“ finden). */
export function normTyped(s) {
  return String(s ?? '').replace(/(\p{M}{30})\p{M}+/gu, '$1') // Akzent-Stapel bremsen normalize() aus (wie decodeGedcom)
    .replace(/İ/g, 'i').toLowerCase().replace(/ı/g, 'i').replace(/ß/g, 'ss')
    .replace(/([aou])e/g, '$1') // Umschreibung zuerst: „Oemer“ und „Ömer“ → „omer“
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
}
/** Suchbegriffe als Paare [wie getippt, mit Endungsregel] – ein Text passt, wenn eine der beiden Formen vorkommt. */
export const searchTerms = q => normTyped(q).split(/[\s,]+/).filter(Boolean).map(x => [x, normSearch(x)]);
/** Text in beiden Formen (Trennzeichen dazwischen) – zum Vergleich mit searchTerms(). */
export const searchText = s => `${normTyped(s)}\n${normSearch(s)}`;
/** Kommt jedes Suchwort (Paare aus searchTerms) im Text vor? Ohne Suchwörter passt alles. */
export const searchMatches = (terms, text) => { if (!terms.length) return true; const h = searchText(text); return terms.every(x => x.some(y => h.includes(y))); };

/**
 * Passt der Geburtsort zu einem Suchwort (Paar aus searchTerms)? Nur am Wortanfang und ab drei Buchstaben – sonst fände „Ali“
 * alle aus Italien.
 */
export const bornIn = (p, [x, y]) => x.length > 2
  && searchText(eventPlace(birthEvent(p))).split(/[^\p{L}\p{N}]+/u).some(w => w.startsWith(x) || w.startsWith(y));

/** Einfache Volltextsuche über Personen (Namen, weitere Namen, Spitzname, Geburtsjahr; mit places auch Geburtsort). */
export function searchPersons(q, limit = 50, { places = false } = {}) {
  const terms = searchTerms(q);
  if (!terms.length) return [];
  const res = [];
  for (const p of S.data.persons) {
    const hay = searchText([p.first_name, p.last_name, p.nickname, p.name_prefix, ...(S.personNames.get(p.id) || []).flatMap(n => [n.first_name, n.last_name]), birthYear(p)].join(' '));
    if (terms.every(x => x.some(y => hay.includes(y)) || (places && bornIn(p, x)))) res.push(p);
  }
  return res.sort((a, b) => compare(sortName(a), sortName(b))).slice(0, limit);
}

/** Kurze Unterscheidungshilfe für gleichnamige Personen: „* 1950 Ankara · Sohn von Ali & Ayşe · ⚭ Zeynep“. */
export function personHint(p, { places = true } = {}) {
  if (!p) return '';
  const out = [];
  const ls = lifespan(p);
  const bp = places ? eventPlace(birthEvent(p), { short: true }) : '';
  if (ls || bp) out.push([ls, bp].filter(Boolean).join(' '));
  const { father, mother } = parentsOf(p.id);
  const par = [father, mother].filter(Boolean).map(x => x.first_name || fullName(x));
  if (par.length) {
    // Türkisch: „Ali & Ayşe'nin oğlu“ – Genitiv-Endung am Namen
    const eltern = getLang() === 'tr' ? trCase(par.join(' & '), 'gen') : par.join(' & ');
    out.push(p.gender === 'F' ? t('Tochter von {eltern}', { eltern }) : p.gender === 'M' ? t('Sohn von {eltern}', { eltern }) : t('Kind von {eltern}', { eltern }));
  }
  const partners = partnersOf(p.id);
  if (partners.length) out.push(`⚭ ${partners.slice(0, 2).map(x => fullName(x, { prefix: false })).join(', ')}${partners.length > 2 ? ' …' : ''}`);
  return out.join(' · ');
}

const unknownPart = s => !s || /^[\s?.…-]*$/.test(s);
/**
 * Rang für die Sortierung nach Namen: 0 = normal, 1 = ein Teil ausdrücklich unbekannt („Halil ?“), 2 = ganz ohne Namen
 * („?“, „? ?“) – Unbenannte stehen in Listen und Auswahl zuletzt.
 */
export function nameRank(p) {
  const f = p?.first_name || '', l = p?.last_name || '';
  if (unknownPart(f) && unknownPart(l)) return 2;
  return /^\?+$/.test(f.trim()) || /^\?+$/.test(l.trim()) ? 1 : 0;
}
export function personsSorted() {
  return S.data.persons.slice().sort((a, b) => (nameRank(a) - nameRank(b)) || compare(sortName(a), sortName(b)));
}

export { sortKey };
