// Familienbrief (monatlich) und Tageszusammenfassung für Admins per E-Mail, Abmeldelink, Benachrichtigungs-Einstellungen.
//
//   initDigest(db)       eigene Tabellen notify_prefs / notify_config (lib/db.mjs bleibt unberührt)
//   notifyApi(ctx)       /api/notify/* – prefs (eigene), config (Admin), preview (Admin), unsubscribe?t= (ohne Anmeldung)
//   digestTick(ctx0)     stündlich vom Server; idempotent:
//                          Familienbrief am 1. des Monats ab 9 Uhr (Zeitzone: ZONE in i18n.mjs, Nachholfenster bis zum 3.), nur bei Inhalt
//                          Admin-Zusammenfassung täglich ab 19 Uhr, nur wenn andere seit der letzten etwas geändert haben
//
// Datenschutz: Inhalte des Familienbriefs stammen ausschließlich aus ctx.filtered(user) – anonymisierte oder verborgene
// Personen kommen nie vor. Der Gesamtdatensatz (allData) dient nur dazu, Import-Datensätze (created_by leer) nicht als
// „neu“ zu melden; aus ihm wird nie ein Inhalt übernommen.
// Standard: Hauptschalter „Familienbrief versenden“ AUS, Tageszusammenfassung AUS, Mail bei neuen Vorschlägen AN.
import crypto from 'node:crypto';
import * as mail from './mail.mjs';
import { tr, lt, mailLang, ZONE } from './i18n.mjs';
import { livingSet } from './scope.mjs';
import { httpError } from './db.mjs';
import { isLang, localeOf } from '../public/js/i18n.js';
import { SPRACHE } from '../public/js/marke.js';

const DAY = 864e5;
const LETTER_HOUR = 9, LETTER_LAST_DAY = 3, SUMMARY_HOUR = 19;
const UPCOMING_DAYS = 35;
const MAX_NEW_PERSONS = 8, MAX_MARRIAGES = 6, MAX_SUMMARY_PERSONS = 12;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS notify_prefs (
  user_id TEXT PRIMARY KEY, digest TEXT NOT NULL DEFAULT 'monthly', admin_daily INTEGER NOT NULL DEFAULT 0,
  token TEXT, last_digest_at TEXT, last_admin_at TEXT, digest_month TEXT, admin_day TEXT, updated_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ix_notify_prefs_token ON notify_prefs(token);
CREATE TABLE IF NOT EXISTS notify_config (key TEXT PRIMARY KEY, value TEXT);
`;

/** TreeDB (mit .db) oder direkt eine DatabaseSync. */
const sql = db => db?.db || db;

export function initDigest(db) {
  sql(db).exec(SCHEMA);
}

// ---------- Zeit (ZONE) ----------

const partsFmt = new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** Kalenderdatum und Uhrzeit in dieser Zeitzone: { y, m, d, h, min, month: 'YYYY-MM', day: 'YYYY-MM-DD' }. */
export function zeitTeile(date = new Date()) {
  const o = Object.fromEntries(partsFmt.formatToParts(date).map(p => [p.type, p.value]));
  const y = +o.year, m = +o.month, d = +o.day;
  return { y, m, d, h: +o.hour % 24, min: +o.minute, month: `${o.year}-${o.month}`, day: `${o.year}-${o.month}-${o.day}` };
}

/** „Dezember 2026“ / „December 2026“ / „Aralık 2026“ */
export function monthLabel(lang, date = new Date()) {
  return new Intl.DateTimeFormat(localeOf(isLang(lang) ? lang : 'de'), { month: 'long', year: 'numeric', timeZone: ZONE }).format(date);
}

// ---------- Einstellungen ----------

const CONFIG_DEFAULTS = { digest_enabled: 'off', suggest_mail: 'on' };

export function getConfig(db) {
  const out = { ...CONFIG_DEFAULTS };
  try {
    for (const r of sql(db).prepare('SELECT key, value FROM notify_config').all()) if (r.key in out) out[r.key] = r.value;
  } catch { /* Tabelle fehlt: Standardwerte */ }
  return { digest_enabled: out.digest_enabled === 'on', suggest_mail: out.suggest_mail !== 'off' };
}

export function setConfig(db, patch = {}) {
  const st = sql(db).prepare('INSERT INTO notify_config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  for (const k of Object.keys(CONFIG_DEFAULTS)) if (k in patch) st.run(k, patch[k] ? 'on' : 'off');
  return getConfig(db);
}

/** Für lib/suggestions.mjs: Mail an Admins bei neuen Vorschlägen? (Standard an; fehlt die Tabelle, ebenfalls an) */
export function suggestMailEnabled(db) {
  try { return getConfig(db).suggest_mail; } catch { return true; }
}

const PREF_DEFAULTS = { digest: 'monthly', admin_daily: 0, token: null, last_digest_at: null, last_admin_at: null, digest_month: null, admin_day: null };

export function prefsOf(db, userId) {
  const r = sql(db).prepare('SELECT * FROM notify_prefs WHERE user_id = ?').get(String(userId));
  return { ...PREF_DEFAULTS, ...(r || {}), user_id: String(userId) };
}

/** Felder setzen (Zeile wird bei Bedarf angelegt). Nur bekannte Spalten. */
export function setPrefs(db, userId, patch = {}) {
  const cols = ['digest', 'admin_daily', 'token', 'last_digest_at', 'last_admin_at', 'digest_month', 'admin_day'].filter(k => k in patch);
  const d = sql(db);
  d.prepare('INSERT OR IGNORE INTO notify_prefs (user_id, updated_at) VALUES (?, ?)').run(String(userId), new Date().toISOString());
  if (cols.length) {
    d.prepare(`UPDATE notify_prefs SET ${cols.map(k => `${k} = ?`).join(', ')}, updated_at = ? WHERE user_id = ?`)
      .run(...cols.map(k => patch[k] ?? null), new Date().toISOString(), String(userId));
  }
  return prefsOf(db, userId);
}

/** Abmelde-Token eines Benutzers (wird beim ersten Brief angelegt; erlaubt nur das Ab-/Wiederanmelden des Briefs). */
export function unsubscribeToken(db, userId) {
  const p = prefsOf(db, userId);
  if (p.token) return p.token;
  return setPrefs(db, userId, { token: crypto.randomBytes(24).toString('base64url') }).token;
}
export const unsubscribeUrl = (base, token) => `${String(base).replace(/\/+$/, '')}/api/notify/unsubscribe?t=${encodeURIComponent(token)}`;

// ---------- Inhalt des Familienbriefs ----------

let annMod;
/** upcoming() aus public/js/anniversaries.js – fehlt das Modul, gibt es keine Jahrestage. */
async function loadUpcoming() {
  annMod ??= await import('../public/js/anniversaries.js').catch(() => ({}));
  return typeof annMod.upcoming === 'function' ? annMod.upcoming : null;
}

const fullName = p => [p?.first_name, p?.last_name].map(s => String(s || '').trim()).filter(Boolean).join(' ');
const named = p => !!p && !p.anonymized && !!fullName(p);
const after = (ts, since) => typeof ts === 'string' && ts > since;
const IMAGE = /\.(jpe?g|png|gif|webp|heic|heif|avif)$/i;
const isImage = m => String(m.mime || '').startsWith('image/') || IMAGE.test(String(m.file || ''));
const personUrl = (base, id) => `${base}/#/family/${encodeURIComponent(id)}`;

/** Verwandtschaft im (gefilterten) Datensatz: Eltern, Kinder, Partner je Person. */
function graph(data) {
  const fam = new Map((data.families || []).map(f => [f.id, f]));
  const kidsOf = new Map(), famsOfChild = new Map(), famsOfPartner = new Map();
  const push = (m, k, v) => { if (k) (m.get(k) || m.set(k, []).get(k)).push(v); };
  for (const c of data.children || []) { push(kidsOf, c.family_id, c.child_id); push(famsOfChild, c.child_id, c.family_id); }
  for (const f of data.families || []) { push(famsOfPartner, f.man_id, f.id); push(famsOfPartner, f.woman_id, f.id); }
  const parents = id => (famsOfChild.get(id) || []).flatMap(fid => [fam.get(fid)?.man_id, fam.get(fid)?.woman_id]).filter(Boolean);
  const siblings = id => (famsOfChild.get(id) || []).flatMap(fid => kidsOf.get(fid) || []).filter(x => x !== id);
  const partners = id => (famsOfPartner.get(id) || []).map(fid => fam.get(fid)).flatMap(f => [f?.man_id, f?.woman_id]).filter(x => x && x !== id);
  const children = id => (famsOfPartner.get(id) || []).flatMap(fid => kidsOf.get(fid) || []);
  return { parents, siblings, partners, children };
}

/**
 * Person für die Frage „Weißt du, wann … geboren ist?“: sichtbar, benannt, nicht anonymisiert, ohne Geburtsdatum.
 * Zuerst Eltern, Großeltern und Geschwister der Bezugsperson, dann alle anderen nach Nähe (bis 5 Schritte).
 * Monatlich wechselnd, aber reproduzierbar (Index = Monat).
 */
export function pickQuestion(data, anchorId, { seed = 0 } = {}) {
  const byId = new Map((data.persons || []).map(p => [p.id, p]));
  if (!anchorId || !byId.has(anchorId)) return null;
  const withBirth = new Set((data.events || []).filter(e => e.person_id && e.type === 'BIRT' && String(e.date || '').trim()).map(e => e.person_id));
  const ok = id => id !== anchorId && named(byId.get(id)) && !withBirth.has(id);
  const G = graph(data);
  const choose = ids => {
    const list = [...new Set(ids)].filter(ok).sort();
    return list.length ? byId.get(list[Math.abs(seed) % list.length]) : null;
  };
  const parents = G.parents(anchorId);
  const first = choose([...parents, ...parents.flatMap(G.parents), ...G.siblings(anchorId)]);
  if (first) return first;
  // Breitensuche über Eltern, Kinder und Partner
  const dist = new Map([[anchorId, 0]]);
  let frontier = [anchorId];
  for (let d = 1; d <= 5 && frontier.length; d++) {
    const next = [];
    for (const id of frontier) for (const x of [...G.parents(id), ...G.children(id), ...G.partners(id)]) if (!dist.has(x)) { dist.set(x, d); next.push(x); }
    const hit = choose(next);
    if (hit) return hit;
    frontier = next;
  }
  return null;
}

/**
 * Inhalt des Familienbriefs für einen Benutzer – ausschließlich aus dem gefilterten Datensatz.
 * opts = { data (filtered), full (allData, optional), base, now, since, upcoming (Funktion), personId, seed }
 * → { upcoming: [...], news: {...}, question, hasContent }
 */
export function letterContent({ data, full = null, base, now = new Date(), since, upcoming = null, personId = null, seed = 0 }) {
  const persons = (data.persons || []).filter(p => !p.anonymized);
  const byId = new Map(persons.map(p => [p.id, p]));
  // Import-Datensätze (ohne Ersteller) sind nicht „neu“ – nur Metadaten aus dem Gesamtdatensatz, kein Inhalt
  const fullBy = e => (full ? new Map((full[e] || []).map(r => [r.id, r])) : null);
  const fP = fullBy('persons'), fM = fullBy('media'), fF = fullBy('families');
  const byUser = (map, r) => !map || (map.get(r.id)?.created_by != null);

  // Jahrestage (ohne Nüfus-Ersatzdaten); lebend laut livingSet – nur aus dem eigenen Ausschnitt geschätzt
  let ann = [];
  if (upcoming) {
    const living = livingSet(persons.map(p => p.id), data, { now });
    const bp = zeitTeile(now);
    const list = upcoming({ persons, families: data.families || [], events: data.events || [] }, {
      isLiving: p => living.has(p?.id), days: UPCOMING_DAYS, today: new Date(bp.y, bp.m - 1, bp.d), skipPlaceholder: true,
    }) || [];
    ann = list.map(a => {
      const ids = (a.personIds?.length ? a.personIds : [a.personId]).filter(Boolean);
      if (!ids.length || ids.some(id => !named(byId.get(id)))) return null;
      const d = a.date instanceof Date ? a.date : new Date(a.date);
      return { kind: a.kind, d: d.getDate(), m: d.getMonth() + 1, years: a.years, names: ids.map(id => fullName(byId.get(id))), url: personUrl(base, ids[0]) };
    }).filter(Boolean).slice(0, 25);
  }

  // Neu im Stammbaum seit dem letzten Brief
  const newPersons = persons.filter(p => after(p.created_at, since) && named(p) && byUser(fP, p));
  const photos = (data.media || []).filter(m => after(m.created_at, since) && isImage(m) && byUser(fM, m)).length;
  const marriages = (data.families || []).filter(f => after(f.created_at, since) && byUser(fF, f)
    && named(byId.get(f.man_id)) && named(byId.get(f.woman_id)));
  const news = {
    persons: newPersons.slice(0, MAX_NEW_PERSONS).map(p => ({ name: fullName(p), url: personUrl(base, p.id) })),
    morePersons: Math.max(0, newPersons.length - MAX_NEW_PERSONS),
    photos,
    marriages: marriages.slice(0, MAX_MARRIAGES).map(f => ({ names: [fullName(byId.get(f.man_id)), fullName(byId.get(f.woman_id))], url: personUrl(base, f.man_id) })),
  };

  // Frage zu einer nahen Person ohne Geburtsdatum
  const anchor = [personId, data.settings?.start_person].find(id => id && byId.has(id)) || null;
  const q = anchor ? pickQuestion({ ...data, persons }, anchor, { seed }) : null;
  const question = q ? { name: fullName(q), url: personUrl(base, q.id) } : null;

  const hasContent = ann.length > 0 || newPersons.length > 0 || photos > 0 || marriages.length > 0;
  return { upcoming: ann, news, question, hasContent };
}

/** Fertige Mail (oder null ohne Inhalt) für einen Benutzer. ctx0 = { filtered, allData, treeName, … } */
export async function buildLetter(ctx0, user, { base, now = new Date(), preview = false, force = false } = {}) {
  const prefs = prefsOf(ctx0.db, user.id);
  const since = prefs.last_digest_at || new Date(now.getTime() - 30 * DAY).toISOString();
  const data = ctx0.filtered(user);
  const full = typeof ctx0.allData === 'function' ? ctx0.allData() : null;
  const upcoming = ctx0.upcoming !== undefined ? ctx0.upcoming : await loadUpcoming();
  const bp = zeitTeile(now);
  const c = letterContent({ data, full, base, now, since, upcoming, personId: user.person_id, seed: bp.y * 12 + bp.m });
  if (!c.hasContent && !(force && c.question)) return null;
  const lang = mailLang(user);
  const treeName = typeof ctx0.treeName === 'function' ? ctx0.treeName() : ctx0.treeName;
  return mail.familyLetterMail({
    email: user.email, name: user.name, lang, treeName, appUrl: base, monthLabel: monthLabel(lang, now), preview,
    unsubscribeUrl: unsubscribeUrl(base, unsubscribeToken(ctx0.db, user.id)),
    upcoming: c.upcoming, news: c.news, question: c.question,
  });
}

// ---------- Tageszusammenfassung für Admins ----------

/** Änderungen anderer Benutzer seit `since` (ohne eigene und ohne Systemzeilen), gruppiert nach Benutzer und Person. */
export function adminChanges(db, admin, since, data) {
  const rows = sql(db).prepare(`SELECT c.entity, c.entity_id, c.user_id, coalesce(u.name, k.name) AS user_name, u.email AS user_email
    FROM changes c LEFT JOIN users u ON u.id = c.user_id LEFT JOIN ki_keys k ON k.id = c.user_id
    WHERE c.ts > ? AND c.user_id IS NOT NULL AND c.user_id != ? ORDER BY c.id LIMIT 20000`).all(since, String(admin.id));
  if (!rows.length) return null;
  const persons = new Map((data?.persons || []).map(p => [p.id, p]));
  const families = new Map((data?.families || []).map(f => [f.id, f]));
  const byUser = new Map(), byPerson = new Map();
  const bump = (m, k, label) => { const e = m.get(k) || { name: label, count: 0 }; e.count++; m.set(k, e); };
  for (const r of rows) {
    bump(byUser, r.user_id, r.user_name || r.user_email || '?');
    const id = r.entity_id;
    if (persons.has(id)) bump(byPerson, id, fullName(persons.get(id)) || '?');
    else if (families.has(id)) {
      const f = families.get(id);
      const names = [persons.get(f.man_id), persons.get(f.woman_id)].map(fullName).filter(Boolean);
      if (names.length) bump(byPerson, `f:${id}`, names.join(' & '));
    }
  }
  const sorted = m => [...m.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const ps = sorted(byPerson);
  return { total: rows.length, users: sorted(byUser), persons: ps.slice(0, MAX_SUMMARY_PERSONS), morePersons: Math.max(0, ps.length - MAX_SUMMARY_PERSONS) };
}

// ---------- Stündlicher Lauf ----------

let warnedNoUrl = false;
const activeUsers = db => (typeof db.users === 'function' ? db.users() : sql(db).prepare('SELECT * FROM users').all())
  .filter(u => u.status === 'active' && u.email);

/**
 * Erst vormerken, dann senden: Ist die Datenbank nicht beschreibbar (Platte voll), geht gar nichts hinaus – statt
 * stündlich dieselbe Mail. Scheitert nur der Versand, wird der Vermerk zurückgenommen (nächster Versuch in einer Stunde).
 */
async function sendOnce(db, userId, mark, before, send) {
  setPrefs(db, userId, mark);
  try { await send(); } catch (e) {
    try { setPrefs(db, userId, before); } catch { /* bleibt vorgemerkt: lieber keine Mail als viele */ }
    throw e;
  }
}

/**
 * ctx0 = { db, allData, view, filtered, appUrl, treeName, now, upcoming? (Tests), send? (Tests) }.
 * Idempotent: Familienbrief höchstens einmal je Monat und Benutzer, Zusammenfassung höchstens einmal je Tag und Admin.
 * Rückgabe: { letters, summaries, skipped, errors }.
 */
export async function digestTick(ctx0) {
  const out = { letters: 0, summaries: 0, skipped: 0, errors: 0 };
  const db = ctx0.db;
  const now = ctx0.now instanceof Date ? ctx0.now : new Date();
  const send = ctx0.send || (m => mail.sendMail(m));
  if (!(ctx0.send || mail.mailEnabled())) return out;
  const base = String(ctx0.appUrl || '').replace(/\/+$/, '');
  const bp = zeitTeile(now);
  const cfg = getConfig(db);

  const letterDue = cfg.digest_enabled && bp.d <= LETTER_LAST_DAY && (bp.d > 1 || bp.h >= LETTER_HOUR);
  const summaryDue = bp.h >= SUMMARY_HOUR;
  if (!letterDue && !summaryDue) return out;
  if (!base) {
    if (!warnedNoUrl) console.warn(lt('Familienbrief/Zusammenfassung: APP_URL ist nicht gesetzt – keine Mails (Links bräuchten eine feste Adresse).'));
    warnedNoUrl = true;
    return out;
  }

  for (const u of activeUsers(db)) {
    if (!ctx0.send && mail.mailDown()) break; // Versand gestört: warten, bis er wieder geht
    const p = prefsOf(db, u.id);
    if (letterDue && p.digest !== 'off' && p.digest_month !== bp.month) {
      try {
        const m = await buildLetter(ctx0, u, { base, now });
        if (m) {
          await sendOnce(db, u.id, { digest_month: bp.month }, { digest_month: p.digest_month }, () => send(m));
          out.letters++;
          setPrefs(db, u.id, { last_digest_at: now.toISOString() });
        } else {
          setPrefs(db, u.id, { digest_month: bp.month }); // nichts zu berichten – „Neu seit“ bleibt beim letzten Brief
          out.skipped++;
        }
      } catch (e) {
        out.errors++;
        console.error(lt('Familienbrief an Benutzer {id} fehlgeschlagen:', { id: u.id }), e.message); // nächster Versuch in einer Stunde
      }
    }
    if (summaryDue && u.role === 'admin' && p.admin_daily && p.admin_day !== bp.day) {
      try {
        const since = p.last_admin_at || new Date(now.getTime() - DAY).toISOString();
        const ch = adminChanges(db, u, since, ctx0.filtered(u));
        if (ch) {
          const lang = mailLang(u);
          const treeName = typeof ctx0.treeName === 'function' ? ctx0.treeName() : ctx0.treeName;
          const m = mail.adminSummaryMail({ email: u.email, name: u.name, lang, treeName, url: `${base}/#/history`, ...ch });
          await sendOnce(db, u.id, { admin_day: bp.day }, { admin_day: p.admin_day }, () => send(m));
          out.summaries++;
          setPrefs(db, u.id, { last_admin_at: now.toISOString() });
        }
        // Ohne Änderungen: nichts merken – kommt heute noch etwas dazu, geht die Mail in der nächsten Stunde raus
      } catch (e) {
        out.errors++;
        console.error(lt('Zusammenfassung an Benutzer {id} fehlgeschlagen:', { id: u.id }), e.message);
      }
    }
  }
  return out;
}

// ---------- API ----------

const previewAt = new Map(); // Admin → Zeitpunkt der letzten Vorschau (höchstens 1 je Minute)

function hostUrl(req) {
  const proto = req?.socket?.encrypted ? 'https' : 'http';
  const host = String(req?.headers?.host || '').replace(/[^\w.:[\]-]/g, '');
  return host ? `${proto}://${host}` : null;
}

const pageEsc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * Kleine Seite für den Abmeldelink (ohne Anmeldung, ohne Skripte). form = { action, token, undo, label }: Knopf, der per
 * POST abbestellt bzw. wieder anmeldet – der bloße Aufruf des Links (GET) ändert nichts.
 */
function unsubscribePage(lang, { title, text, link = null, linkText = '', form = null }) {
  const btn = form ? `<form method="post" action="${pageEsc(form.action)}"><input type="hidden" name="t" value="${pageEsc(form.token)}">${form.undo ? '<input type="hidden" name="undo" value="1">' : ''}<button type="submit">${pageEsc(form.label)}</button></form>` : '';
  return `<!doctype html><html lang="${pageEsc(lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${pageEsc(title)}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#6b1420;font:16px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#2b1d17;padding:16px;box-sizing:border-box}
main{background:#fdf8f1;border-radius:16px;max-width:420px;width:100%;padding:26px 24px;box-shadow:0 20px 50px rgba(30,4,8,.4)}
h1{font-size:21px;margin:0 0 10px;color:#6b1420}p{margin:0 0 14px}a{color:#6b1420;font-weight:600}form{margin:0 0 6px}
button{font:inherit;font-weight:600;color:#fff;background:#6b1420;border:0;border-radius:10px;padding:11px 20px;min-height:44px;cursor:pointer}</style></head>
<body><main><h1>${pageEsc(title)}</h1><p>${pageEsc(text)}</p>${btn}${link ? `<p><a href="${pageEsc(link)}">${pageEsc(linkText)}</a></p>` : ''}</main></body></html>`;
}

/** Formular-Felder einer POST-Anfrage (application/x-www-form-urlencoded, höchstens 4 KB). */
function readForm(req, limit = 4096) {
  return new Promise(resolve => {
    if (!req || typeof req.on !== 'function') return resolve(new URLSearchParams());
    const chunks = [];
    let size = 0;
    req.on('data', c => { size += c.length; if (size <= limit) chunks.push(c); });
    req.on('end', () => resolve(size > limit ? new URLSearchParams() : new URLSearchParams(Buffer.concat(chunks).toString('utf8'))));
    req.on('error', () => resolve(new URLSearchParams()));
  });
}

/**
 * Abmeldelink: GET/HEAD zeigt nur eine Bestätigungsseite mit Knopf (Link-Prüfer in Mail-Gateways rufen Links vorab
 * auf und dürfen niemanden still abmelden); erst POST ändert die Einstellung – per Knopf (Token im Formular) oder als
 * Ein-Klick-Abmeldung des Mailprogramms (RFC 8058: POST auf die List-Unsubscribe-Adresse).
 */
async function unsubscribe(ctx) {
  const url = new URL(ctx.req.url, 'http://x');
  const post = (ctx.method || ctx.req.method) === 'POST';
  const form = post ? await readForm(ctx.req) : new URLSearchParams();
  const token = String(url.searchParams.get('t') || form.get('t') || '');
  const undo = (url.searchParams.get('undo') || form.get('undo')) === '1';
  const row = token.length >= 20 && token.length <= 100 ? sql(ctx.db).prepare('SELECT user_id FROM notify_prefs WHERE token = ?').get(token) : null;
  const u = row && ctx.db.user?.(row.user_id);
  const lang = u ? mailLang(u, ctx.lang) : (isLang(ctx.lang) ? ctx.lang : SPRACHE);
  const html = (status, page) => ctx.send(ctx.res, status, page, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  if (!u) {
    return html(404, unsubscribePage(lang, {
      title: tr(lang, 'Link nicht gültig'),
      text: tr(lang, 'Dieser Abmeldelink ist nicht (mehr) gültig. Den Familienbrief kannst du in der App unter „Einstellungen“ abbestellen.'),
    }));
  }
  const action = '/api/notify/unsubscribe';
  const self = `${action}?t=${encodeURIComponent(token)}`;
  if (!post) {
    return html(200, undo
      ? unsubscribePage(lang, {
        title: tr(lang, 'Familienbrief wieder bekommen?'),
        text: tr(lang, 'Tippe auf „Wieder anmelden“, dann bekommst du den Familienbrief wieder einmal im Monat.'),
        form: { action, token, undo: true, label: tr(lang, 'Wieder anmelden') },
      })
      : unsubscribePage(lang, {
        title: tr(lang, 'Familienbrief abbestellen?'),
        text: tr(lang, 'Tippe auf „Abbestellen“, dann bekommst du keine Familienbriefe mehr.'),
        form: { action, token, undo: false, label: tr(lang, 'Abbestellen') },
      }));
  }
  setPrefs(ctx.db, u.id, { digest: undo ? 'monthly' : 'off' });
  return html(200, undo
    ? unsubscribePage(lang, {
      title: tr(lang, 'Wieder angemeldet'),
      text: tr(lang, 'Du bekommst den Familienbrief wieder einmal im Monat.'),
      link: self, linkText: tr(lang, 'Doch keine Familienbriefe'),
    })
    : unsubscribePage(lang, {
      title: tr(lang, 'Abgemeldet'),
      text: tr(lang, 'Du bekommst keine Familienbriefe mehr. In der App kannst du den Familienbrief unter „Einstellungen“ jederzeit wieder einschalten.'),
      link: `${self}&undo=1`, linkText: tr(lang, 'Doch wieder anmelden'),
    }));
}

const isAdmin = ctx => ctx.me?.user?.role === 'admin';
const mailReady = ctx => (typeof ctx.mailOk === 'function' ? !!ctx.mailOk() : !!ctx.mailOk);

/** Antwort für GET/PUT prefs: eigene Einstellungen + was davon wirkt. */
function prefsBody(ctx) {
  const p = prefsOf(ctx.db, ctx.me.user.id);
  const cfg = getConfig(ctx.db);
  const body = { digest: p.digest === 'off' ? 'off' : 'monthly', enabled: cfg.digest_enabled };
  if (isAdmin(ctx)) Object.assign(body, { admin_daily: !!p.admin_daily, mail: mailReady(ctx), app_url: !!ctx.appUrl });
  return body;
}

/**
 * /api/notify/** – ctx = { req, res, me, method, parts, lang, db, send, readJSON, httpError, filtered, allData, baseUrl, appUrl, mailOk, treeName }.
 * unsubscribe funktioniert ohne Anmeldung (ctx.me = null), alles andere braucht eine Anmeldung.
 */
export async function notifyApi(ctx) {
  const { method, res } = ctx;
  const parts = ctx.parts || [];
  const i = parts.indexOf('notify');
  const [b, c] = parts.slice(i + 1);
  if (b === 'unsubscribe' && ['GET', 'HEAD', 'POST'].includes(method) && !c) return unsubscribe(ctx);
  if (!ctx.me?.user) return ctx.send(res, 401, { error: 'Anmeldung erforderlich' });

  if (b === 'prefs' && !c) {
    if (method === 'GET') return ctx.send(res, 200, prefsBody(ctx));
    if (method === 'PUT') {
      const body = await ctx.readJSON(ctx.req, 4096);
      const patch = {};
      if ('digest' in body) {
        if (body.digest !== 'monthly' && body.digest !== 'off') throw httpError(400, 'Ungültiger Wert.');
        patch.digest = body.digest;
      }
      if ('admin_daily' in body) {
        if (!isAdmin(ctx)) throw httpError(403, 'Nur für Administratoren.');
        patch.admin_daily = body.admin_daily ? 1 : 0;
        // Beim Einschalten nur Änderungen ab jetzt melden (nicht die ganze Vorgeschichte)
        if (patch.admin_daily && !prefsOf(ctx.db, ctx.me.user.id).admin_daily) patch.last_admin_at = new Date().toISOString();
      }
      setPrefs(ctx.db, ctx.me.user.id, patch);
      return ctx.send(res, 200, prefsBody(ctx));
    }
  }

  if (b === 'config' && !c) {
    if (!isAdmin(ctx)) throw httpError(403, 'Nur für Administratoren.');
    if (method === 'GET') return ctx.send(res, 200, { ...getConfig(ctx.db), mail: mailReady(ctx), app_url: !!ctx.appUrl });
    if (method === 'PUT') {
      const body = await ctx.readJSON(ctx.req, 4096);
      const patch = {};
      for (const k of ['digest_enabled', 'suggest_mail']) if (k in body) patch[k] = !!body[k];
      return ctx.send(res, 200, { ...setConfig(ctx.db, patch), mail: mailReady(ctx), app_url: !!ctx.appUrl });
    }
  }

  if (b === 'preview' && !c && method === 'POST') {
    if (!isAdmin(ctx)) throw httpError(403, 'Nur für Administratoren.');
    if (!mailReady(ctx)) throw httpError(409, 'Für den E-Mail-Versand ist auf dem Server nichts eingerichtet.');
    const me = ctx.db.user?.(ctx.me.user.id) || ctx.me.user;
    const last = previewAt.get(me.id) || 0;
    if (Date.now() - last < 60e3) throw Object.assign(httpError(429, 'Bitte eine Minute warten, bevor du die nächste Vorschau sendest.'), { headers: { 'Retry-After': '60' } });
    // Angemeldeter Admin schickt sich selbst eine Mail: notfalls die aufgerufene Adresse für die Links
    const base = String(ctx.appUrl || ctx.baseUrl || hostUrl(ctx.req) || '').replace(/\/+$/, '');
    if (!base) throw httpError(409, 'Für den E-Mail-Versand ist auf dem Server nichts eingerichtet.');
    const m = await buildLetter({ ...ctx, upcoming: ctx.upcoming }, me, { base, preview: true, force: true });
    if (!m) return ctx.send(res, 200, { sent: false, empty: true });
    previewAt.set(me.id, Date.now());
    await (ctx.sendMail || mail.sendMail)(m);
    return ctx.send(res, 200, { sent: true, to: me.email });
  }

  return ctx.send(res, 404, { error: 'Unbekannter Endpunkt' });
}

/** Nur für Tests. */
export function _resetDigestState() { previewAt.clear(); warnedNoUrl = false; }
