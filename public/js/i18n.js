// Übersetzung der Oberfläche (Deutsch, Englisch, Türkisch) – gemeinsam für Browser und Server.
// Deutsch ist die Ausgangssprache: Der deutsche Text IST der Schlüssel (t('Speichern')). Fehlt eine Übersetzung,
// erscheint der deutsche Text – nichts bricht. Wörterbücher: public/js/i18n/<sprache>/<bereich>.js,
// zusammengeführt in public/js/i18n/<sprache>/index.js. Vollständigkeit prüft test/i18n.test.mjs.
//
//   t('Person anlegen')                          → Text
//   t('{name} wurde gelöscht', { name })         → Platzhalter {name} (Werte NICHT übersetzt, nicht escaped)
//   tn(n, '{n} Person', '{n} Personen')          → Mehrzahl; Schlüssel ist die Mehrzahlform, {n} ist immer gesetzt
//   th('Profil „{name}“ angelegt', { name: '<b>…</b>' }) → HTML: Vorlage wird escaped, Werte werden roh eingesetzt
//   N_('Geburt')                                 → nur markieren (Text wird später mit t(…) übersetzt)
//   t('Titel||Ehrentitel')                       → Kontext nach „||“: eigener Schlüssel für ein mehrdeutiges Wort;
//                                                  auf Deutsch (und ohne Übersetzung) erscheint nur der Teil davor

import { SPRACHE } from './marke.js';

export const LANGS = [
  { id: 'de', name: 'Deutsch', locale: 'de-DE' },
  { id: 'en', name: 'English', locale: 'en-GB' },
  { id: 'tr', name: 'Türkçe', locale: 'tr-TR' }, // i18n-ignore (Sprachname)
];
export const LANG_IDS = LANGS.map(l => l.id);
export const isLang = l => LANG_IDS.includes(l);

let lang = 'de';
let dict = {};

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fill = (s, params) => (params ? s.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k] ?? '') : m)) : s);
const rules = new Map();
const plural = (locale, n) => {
  if (!rules.has(locale)) rules.set(locale, new Intl.PluralRules(locale));
  return rules.get(locale).select(n);
};

/** Reine Übersetzungsfunktion (auch für den Server): Wörterbuch + Sprache explizit. */
const plain = key => String(key).split('||')[0];

export function translate(d, l, key, params) {
  let s = d?.[key];
  if (s == null || s === '') s = plain(key);
  else if (typeof s === 'object') s = s.other ?? key;
  return fill(s, params);
}
export function translatePlural(d, l, n, one, other, params) {
  const p = { n, ...params };
  const s = d?.[other];
  if (s == null || s === '') return fill(plain(n === 1 ? one : other), p);
  if (typeof s === 'string') return fill(s, p);
  const form = plural(localeOf(l), n);
  return fill(s[form] ?? s.other ?? plain(other), p);
}

export const t = (key, params) => translate(dict, lang, key, params);
export const tn = (n, one, other, params) => translatePlural(dict, lang, n, one, other, params);
export const th = (key, params) => fill(esc(translate(dict, lang, key)), params);
export const N_ = s => s;

export const getLang = () => lang;
export const localeOf = l => (LANGS.find(x => x.id === l) || LANGS[0]).locale;
/** Gebietsschema der aktuellen Sprache für Intl/toLocaleString/localeCompare. */
export const locale = () => localeOf(lang);
export const fmtNum = (n, opts) => Number(n).toLocaleString(locale(), opts);
/**
 * Zahl der „Ur“-Stufen in Generationsnamen („{n}-fach Urgroßeltern“, „{n}× Urenkel“): im Englischen als Ordnungszahl
 * („3rd great-grandparents“ – dieselbe Zählweise wie die Verwandtschaftsnamen in kinship.js), sonst die Zahl selbst.
 */
export function greatNth(n) {
  if (lang !== 'en') return n;
  const suffix = { one: 'st', two: 'nd', few: 'rd' }[new Intl.PluralRules('en-GB', { type: 'ordinal' }).select(n)] || 'th';
  return `${n}${suffix}`;
}
export const compare = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), locale(), { sensitivity: 'base', numeric: true });

/** Sprache aktivieren (lädt das Wörterbuch). Im Browser zusätzlich <html lang> und statische Texte. */
export async function setLang(l) {
  lang = isLang(l) ? l : 'de';
  dict = lang === 'de' ? {} : (await import(`./i18n/${lang}/index.js`)).default;
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lang;
    applyStatic(document);
  }
  return lang;
}

// ---------- Browser ----------

const STORE_KEY = 'ft.lang';
const PICK_KEY = 'ft.langPicked';
/** In diesem Browser gespeicherte Sprachwahl oder null. */
export function storedLang() {
  try { const s = localStorage.getItem(STORE_KEY); return isLang(s) ? s : null; } catch { return null; }
}
/** Gespeicherte Wahl, sonst Browsersprache (de/en/tr), sonst SPRACHE. */
export function detectLang() {
  const s = storedLang();
  if (s) return s;
  for (const l of (typeof navigator !== 'undefined' && navigator.languages) || []) {
    const id = String(l).slice(0, 2).toLowerCase();
    if (isLang(id)) return id;
  }
  return SPRACHE;
}
export function rememberLang(l) {
  try { localStorage.setItem(STORE_KEY, l); } catch { /* egal */ }
}
/**
 * Sprache ohne Anmeldung gewählt (Anmelde-, Einladungs-, Reset-Seite): nach dem Anmelden ins Konto übernehmen, statt sie
 * mit der gespeicherten Kontosprache zu überschreiben. takeLangPicked() liefert die Wahl einmalig (oder null).
 */
export function markLangPicked(l) {
  try { localStorage.setItem(PICK_KEY, l); } catch { /* egal */ }
}
export function takeLangPicked() {
  try { const s = localStorage.getItem(PICK_KEY); localStorage.removeItem(PICK_KEY); return isLang(s) ? s : null; } catch { return null; }
}

/** Statische Texte in HTML: data-i18n (Text), data-i18n-title, data-i18n-placeholder, data-i18n-aria. */
export function applyStatic(root) {
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of root.querySelectorAll('[data-i18n-title]')) el.title = t(el.dataset.i18nTitle);
  for (const el of root.querySelectorAll('[data-i18n-placeholder]')) el.placeholder = t(el.dataset.i18nPlaceholder);
  for (const el of root.querySelectorAll('[data-i18n-aria]')) el.setAttribute('aria-label', t(el.dataset.i18nAria));
}
