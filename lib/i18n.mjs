// Übersetzung auf dem Server (Fehlermeldungen, E-Mails) – dieselben Wörterbücher wie im Browser.
// Sprache je Anfrage: Kopfzeile X-FT-Lang (setzt die App), sonst Sprache des Kontos, sonst Accept-Language, sonst SPRACHE.
import { translate, translatePlural, isLang, localeOf } from '../public/js/i18n.js';
import en from '../public/js/i18n/en/index.js';
import tr_ from '../public/js/i18n/tr/index.js';
import { EVENT_TYPES } from '../public/js/types.js';
import { fmtDate } from '../public/js/dates.js';
import { ENTITY_LABEL } from './db.mjs';
import { SPRACHE, ZEITZONE } from '../public/js/marke.js';

const DICTS = { de: {}, en, tr: tr_ };

export const tr = (lang, key, params) => translate(DICTS[lang] || {}, lang, key, params);
export const trn = (lang, n, one, other, params) => translatePlural(DICTS[lang] || {}, lang, n, one, other, params);

export function langOf(req, user = null) {
  const h = String(req?.headers?.['x-ft-lang'] || '').toLowerCase();
  if (isLang(h)) return h;
  if (isLang(user?.lang)) return user.lang;
  for (const part of String(req?.headers?.['accept-language'] || '').split(',')) {
    const id = part.trim().slice(0, 2).toLowerCase();
    if (isLang(id)) return id;
  }
  return SPRACHE;
}

/** Sprache für E-Mails an einen Benutzer: gespeicherte Sprache des Kontos, sonst die der Anfrage. */
export const mailLang = (user, fallback = SPRACHE) => (isLang(user?.lang) ? user.lang : isLang(fallback) ? fallback : SPRACHE);
/** Zeitzone für Nachtsicherung und Familienbrief: TZ aus der Umgebung, sonst ZEITZONE (auch bei unbekannter Angabe). */
export const ZONE = (() => {
  if (!process.env.TZ) return ZEITZONE;
  try { return new Intl.DateTimeFormat('en', { timeZone: process.env.TZ }).resolvedOptions().timeZone; } catch { return ZEITZONE; }
})();
/** Text für das Server-Protokoll und die Kommandozeile. */
export const lt = (key, params) => tr(SPRACHE, key, params);
export const ltn = (n, one, other, params) => trn(SPRACHE, n, one, other, params);

const LABELS = new Set(Object.values(ENTITY_LABEL));

/**
 * Kurztext aus dem Änderungsprotokoll (deutsch gespeichert, z. B. „Ort: Ankara“, „Ereignis: BIRT 12.03.1950“) für eine
 * Meldung lesbar machen: bekannte Bezeichnung vor dem Doppelpunkt übersetzen, Ereignistyp und Datum in der Sprache.
 * Der Rest (Namen, Titel) sind Nutzerdaten und bleiben unverändert.
 */
export function trSummary(lang, s) {
  if (!isLang(lang) || lang === 'de' || typeof s !== 'string') return s;
  const undone = / \(rückgängig\)$/.exec(s); // i18n-ignore (Muster für den gespeicherten deutschen Text)
  if (undone) return tr(lang, '{text} (rückgängig)', { text: trSummary(lang, s.slice(0, undone.index)) });
  if (LABELS.has(s)) return tr(lang, s);
  const m = /^([^:]+): ([\s\S]*)$/.exec(s);
  if (!m || !LABELS.has(m[1])) return s;
  let rest = m[2];
  if (m[1] === ENTITY_LABEL.events) {
    const e = /^(\S+)(?:\s+([\s\S]*))?$/.exec(rest);
    const ty = e && EVENT_TYPES.find(x => x.tag === e[1]);
    if (ty) rest = `${tr(lang, ty.label)}${e[2] ? ` ${fmtDate(e[2], lang)}` : ''}`;
  }
  return `${tr(lang, m[1])}: ${rest}`;
}

/**
 * Platzhalter einer Server-Meldung für die Sprache aufbereiten: Zahlen im Zahlenformat der Sprache, {label} (deutsche
 * Bezeichnung wie „Person“) übersetzt, {summary} (Protokoll-Kurztext) wie trSummary(). Alles andere bleibt unverändert.
 */
export function localizeParams(lang, params) {
  if (!params || typeof params !== 'object') return params;
  const out = {};
  for (const [k, v] of Object.entries(params)) {
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v.toLocaleString(localeOf(isLang(lang) ? lang : 'de'));
    else if (k === 'label' && typeof v === 'string') out[k] = tr(lang, v);
    else if (k === 'summary' && typeof v === 'string') out[k] = trSummary(lang, v);
    else out[k] = v;
  }
  return out;
}
