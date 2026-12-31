// Gemeinsame Datumslogik für Browser und Server.
// Gespeichert wird immer der deutsche Anzeigetext ("12.03.1950", "03.1950", "1950",
// "um 1950", "vor 1950", "nach 1950", "zw. 1940 und 1950", "von 1940 bis 1950").
// Sortiert wird über sortKey() → "YYYYMMDD" (unbekannte Teile = 00).
// Eingaben dürfen deutsch, englisch oder türkisch sein (parseDate/normalizeDate); angezeigt wird in der Sprache der
// Oberfläche über fmtDate()/fmtDateLong() – die deutschen Wörter hier sind Speicherform und Erkennungsmuster.
import { getLang, localeOf } from './i18n.js';
import { trCase } from './tr-grammar.js';

const GED_MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
// Deutsche Monatsnamen der Speicher-/Langform (Anzeige in anderen Sprachen: monthName())
export const MONTH_NAMES = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']; // i18n-ignore (deutsche Speicherform)

const QUALIFIERS = [
  // [regex, code]
  [/^(?:um|ca\.?|circa|etwa|abt\.?|about)\s+/i, 'abt'],
  [/^(?:vor|bef\.?|before)\s+/i, 'bef'],
  [/^(?:nach|aft\.?|after)\s+/i, 'aft'],
  [/^(?:geschätzt|gesch\.|est\.?)\s+/i, 'est'],
  [/^(?:errechnet|err\.|berechnet|cal\.?)\s+/i, 'cal'],
];
const Q_LABEL = { abt: 'um', bef: 'vor', aft: 'nach', est: 'geschätzt', cal: 'errechnet' }; // i18n-ignore (deutsche Speicherform)
const Q_GED = { abt: 'ABT', bef: 'BEF', aft: 'AFT', est: 'EST', cal: 'CAL' };

/**
 * Datumstexte kommen von Fremden (Mitglieder, GEDCOM-Dateien) und laufen durch viele Muster. Leerraum-Folgen und beliebige Länge
 * brächten einige davon minutenlang zum Stehen, deshalb steht vor jeder Auswertung tidy(), und was länger ist als jedes
 * erkennbare Datum (das längste hat rund 60 Zeichen), gilt gleich als freier Text. Ein neues Muster nie an tidy() vorbei anwenden.
 */
const MAX_DATE = 100;
const tidy = str => String(str || '').replace(/\s+/g, ' ').trim();

// Weitere Schreibweisen (englisch, türkisch) – greifen erst, wenn die deutschen/GEDCOM-Muster oben nichts erkennen.
const MORE_QUALIFIERS = [
  [/^(?:c\.|approx\.?|approximately|around|yak\.?|yaklaşık|takriben|aşağı yukarı)\s+/i, 'abt'],
  [/^(?:estimated|tahm\.?|tahmini|tahminen)\s+/i, 'est'],
  [/^(?:calc\.?|calculated|hes\.?|hesaplanmış|hesaplanan)\s+/i, 'cal'],
];
// Türkisch nachgestellt: „1950 öncesi“, „1950'den önce“, „1950 sonrası“, „1950 civarı“
const POSTFIX = [
  [/\s+(?:civarı|civarında|dolayları|dolaylarında|sularında)$/i, 'abt'],
  [/\s+(?:öncesi|öncesinde|önce)$/i, 'bef'],
  [/\s+(?:sonrası|sonrasında|sonra)$/i, 'aft'],
];

// Monatsnamen aller drei Sprachen in vereinfachter Schreibung (klein, ohne Akzente; ı → i) für die Erkennung
const MONTH_WORDS = [
  ['januar', 'january', 'ocak'], ['februar', 'february', 'subat'], ['marz', 'maerz', 'march', 'mart'], ['april', 'nisan'],
  ['mai', 'may', 'mayis'], ['juni', 'june', 'haziran'], ['juli', 'july', 'temmuz'], ['august', 'agustos'],
  ['september', 'sept', 'eylul'], ['oktober', 'october', 'ekim'], ['november', 'kasim'], ['dezember', 'december', 'aralik'],
];
const fold = w => String(w).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i');
/** Monat (0–11) zu einem Monatsnamen oder seinem Anfang (mind. 3 Buchstaben), sonst -1. */
function monthIndex(word) {
  const w = fold(String(word).replace(/\.$/, ''));
  if (w.length < 3) return -1;
  return MONTH_WORDS.findIndex(ns => ns.some(n => n.startsWith(w)));
}

/** Zweistelliges Jahr: größer als das laufende (zweistellig) → voriges Jahrhundert („50“ → 1950), sonst dieses („12“ → 2012). */
export function fullYear(yy, now = new Date()) {
  const y = now.getFullYear(), cur = y % 100, century = y - cur;
  return yy > cur ? century - 100 + yy : century + yy;
}
const yearOfDigits = s => (s.length === 2 ? fullYear(+s) : +s);
// Handy-Schreibweisen aus Ziffern: Trennzeichen Punkt, Bindestrich, Schrägstrich, Komma oder Leerzeichen
const NUM_SEP = String.raw`(?:\s*[.,/-]\s*|\s+)`;
const NUM_DMY = new RegExp(String.raw`^(\d{1,2})${NUM_SEP}(\d{1,2})${NUM_SEP}(\d{2,4})$`);
const NUM_MY = new RegExp(String.raw`^(\d{1,2})(?:\s*[,/-]\s*|\s+)(\d{4})$`);
/** Tag, Monat, Jahr aus reinen Ziffern-Schreibweisen („12031950“, „120350“, „12.3.50“, „12-03-1950“, „12 03 1950“) – ungeprüft. */
function digitsDMY(s) {
  let m;
  if ((m = s.match(/^(\d{2})(\d{2})(\d{4})$/))) return { d: +m[1], m: +m[2], y: +m[3] };
  if ((m = s.match(/^(\d{2})(\d{2})(\d{2})$/))) return { d: +m[1], m: +m[2], y: fullYear(+m[3]) };
  if ((m = s.match(NUM_DMY))) return { d: +m[1], m: +m[2], y: yearOfDigits(m[3]) };
  return null;
}

function parsePoint(s) {
  s = (s || '').trim();
  let m;
  if ((m = s.match(/^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{3,4})$/))) return valid({ d: +m[1], m: +m[2], y: +m[3] });
  // en-GB: Tag/Monat/Jahr mit Schrägstrich („12/03/1950“, „03/1950“)
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{3,4})$/))) return valid({ d: +m[1], m: +m[2], y: +m[3] });
  if ((m = s.match(/^(\d{1,2})\/(\d{3,4})$/))) return valid({ d: 0, m: +m[1], y: +m[2] });
  if ((m = s.match(/^(\d{1,2})\.\s*(\d{3,4})$/))) return valid({ d: 0, m: +m[1], y: +m[2] });
  if ((m = s.match(/^(\d{3,4})$/))) return { d: 0, m: 0, y: +m[1] };
  if ((m = s.match(/^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/))) return valid({ d: m[3] ? +m[3] : 0, m: +m[2], y: +m[1] });
  if ((m = s.match(/^(?:(\d{1,2})\s+)?([A-Za-z]{3})\.?\s+(\d{3,4})$/))) {
    const mi = GED_MONTHS.indexOf(m[2].toUpperCase());
    if (mi >= 0) return valid({ d: m[1] ? +m[1] : 0, m: mi + 1, y: +m[3] });
  }
  // "12. März 1950" / "März 1950"
  if ((m = s.match(/^(?:(\d{1,2})\.\s*)?([A-Za-zäÄ]+)\s+(\d{3,4})$/))) {
    const mi = MONTH_NAMES.findIndex(n => n.toLowerCase().startsWith(m[2].toLowerCase().slice(0, 3)));
    if (mi >= 0) return valid({ d: m[1] ? +m[1] : 0, m: mi + 1, y: +m[3] });
  }
  // Monatsnamen in allen drei Sprachen: "12 March 1950", "12th March 1950", "12 Mart 1950", "12 Sept 1950",
  // "March 12, 1950", "Mart 1950", "Şubat 1950"
  if ((m = s.match(/^(\d{1,2})(?:\.|st|nd|rd|th)?\s*(\p{L}+)\.?,?\s+(\d{3,4})$/iu))) {
    const mi = monthIndex(m[2]);
    if (mi >= 0) return valid({ d: +m[1], m: mi + 1, y: +m[3] });
  }
  if ((m = s.match(/^(\p{L}+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{3,4})$/iu))) {
    const mi = monthIndex(m[1]);
    if (mi >= 0) return valid({ d: +m[2], m: mi + 1, y: +m[3] });
  }
  if ((m = s.match(/^(\p{L}+)\.?,?\s+(\d{3,4})$/u))) {
    const mi = monthIndex(m[1]);
    if (mi >= 0) return valid({ d: 0, m: mi + 1, y: +m[2] });
  }
  // Ziffern ohne Punkte (Handy): „12031950“, „120350“, „12.3.50“, „12-03-1950“, „12 03 1950“, „12,03,1950“
  const dmy = digitsDMY(s);
  if (dmy) return dmy.d && dmy.m ? valid(dmy) : null;
  if ((m = s.match(NUM_MY))) return valid({ d: 0, m: +m[1], y: +m[2] });
  return null;
}

// Tage je Monat; der 29. Februar gilt in jedem durch 4 teilbaren Jahr
// (julianische Regel – alte Daten sind oft julianisch, z. B. 29.02.1700).
const daysIn = (m, y) => (m === 2 ? (y % 4 === 0 ? 29 : 28) : [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]);

function valid(p) {
  if (p.m < 0 || p.m > 12 || p.d < 0) return null;
  if (p.d && !p.m) return null; // Tag ohne Monat (z. B. 12.00.1950) nicht stillschweigend verwerfen
  if (p.d && p.d > daysIn(p.m, p.y)) return null; // 31.02. / 31.04. ist kein Datum
  return p;
}

/** Türkische Fallendung am Datum entfernen: „1950'den“ → „1950“, „12 Mart 1940'tan“ → „12 Mart 1940“. */
const stripCase = s => String(s).trim().replace(/['’]\p{L}+$/u, '').replace(/(\d)(?:[dt][ae]n|[dt][ae]|y[ae])$/u, '$1').trim();
const point = s => parsePoint(stripCase(s));

/** „A–B“ an jeder möglichen Trennstelle versuchen (auch ISO-Daten enthalten Bindestriche, zusammen höchstens fünf). */
function splitRange(s, sep) {
  const at = [...s.matchAll(sep)];
  for (const m of at.length > 5 ? [] : at) {
    if (!m.index) continue;
    const a = point(s.slice(0, m.index)), b = point(s.slice(m.index + m[0].length));
    if (a && b) return { a, b };
  }
  return null;
}

/** Englische und türkische Formen, die die deutschen Muster nicht abdecken. Rückgabe wie parseDate oder null. */
function parseMore(s) {
  let m, r;
  // en: "from 1940 until 1950", "since 1940", "until 1950"
  if ((m = s.match(/^(?:from|since)\s+(.+?)\s+(?:until|till)\s+(.+)$/i)) && (r = { a: parsePoint(m[1]), b: parsePoint(m[2]) }).a && r.b) return { q: 'from', ...r };
  if ((m = s.match(/^since\s+(.+)$/i)) && (r = parsePoint(m[1]))) return { q: 'from', a: r, b: null };
  if ((m = s.match(/^(?:until|till)\s+(.+)$/i)) && (r = parsePoint(m[1]))) return { q: 'to', a: r };
  // tr: "1940 ile 1950 arası", "1940–1950 arası", "1940-1950 arasında"
  if ((m = s.match(/^(.+?)\s+(?:ile|ve)\s+(.+?)\s+arası(?:nda)?$/i)) && (r = { a: point(m[1]), b: point(m[2]) }).a && r.b) return { q: 'bet', ...r };
  if ((m = s.match(/^(.+?)\s+arası(?:nda)?$/i)) && (r = splitRange(m[1], /\s*[–-]\s*/g))) return { q: 'bet', ...r };
  // tr: "1940'tan 1950'ye kadar", "1950'ye kadar", "1940'tan itibaren", "1940'tan beri"
  if ((m = s.match(/^(.+?['’]?[dt][ae]n)\s+(.+?)\s+kadar$/i)) && (r = { a: point(m[1]), b: point(m[2]) }).a && r.b) return { q: 'from', ...r };
  if ((m = s.match(/^(.+?)\s+kadar$/i)) && (r = point(m[1]))) return { q: 'to', a: r };
  if ((m = s.match(/^(.+?)\s+(?:itibaren|beri)$/i)) && (r = point(m[1]))) return { q: 'from', a: r, b: null };
  for (const [re, code] of POSTFIX) if (re.test(s) && (r = point(s.replace(re, '')))) return { q: code, a: r };
  for (const [re, code] of MORE_QUALIFIERS) if (re.test(s) && (r = point(s.replace(re, '')))) return { q: code, a: r };
  // Anzeigeform „1940–1950“ (von–bis, Gedankenstrich) – mit Bindestrich getippt („1940-1950“) dasselbe
  if (s.includes('–') && (r = splitRange(s, /\s*–\s*/g))) return { q: 'from', ...r };
  if (s.includes('-') && (r = splitRange(s, /\s*-\s*/g)) && sortKey0(r.a) <= sortKey0(r.b)) return { q: 'from', ...r };
  return null;
}
const sortKey0 = p => p.y * 10000 + p.m * 100 + p.d;

/**
 * Prüft eine Datumseingabe auf Unmögliches bzw. Unplausibles (nur Hinweis – gespeichert wird weiter normalizeDate()).
 * Rückgabe null oder { code, … }:
 *   'day'    – Tag/Monat gibt es nicht (31.11.2008, 30.02.1950, 12.13.1950); wird sonst als Text gespeichert
 *   'year'   – volles Datum mit Jahr unter 1000 (12.03.195 – Ziffer vergessen?)
 *   'future' – Jahr nach dem nächsten Jahr (12.03.2090)
 *   'digits' – nur Ziffern/Trennzeichen, aber kein Datum erkennbar (1203195)
 *   'oldcal' – Jahr aus einem osmanischen Register („1318“, „1318 Rumi“, „Hicri 1318“): { y, rumi, hicri } mit den
 *              möglichen Jahren; umgerechnet wird nie von selbst, weil oft unklar ist, welcher Kalender gemeint war
 */
export function dateIssue(str, { now = new Date() } = {}) {
  const s = tidy(str);
  if (!s) return null;
  const p = parseDate(s);
  if (!p) return null;
  const old = oldCalendar(s, p);
  if (old) return { code: 'oldcal', ...old };
  if (p.q === 'text') {
    const raw = digitsDMY(s);
    if (raw && raw.d && raw.m >= 1 && raw.m <= 12 && raw.d > daysIn(raw.m, raw.y)) return { code: 'day', ...raw };
    if (raw && (raw.m < 1 || raw.m > 12 || !raw.d)) return { code: 'day', ...raw };
    if (/^[\d\s.,/-]+$/.test(s)) return { code: 'digits' };
    return null;
  }
  const maxY = now.getFullYear() + 1;
  for (const x of [p.a, p.b]) {
    if (!x) continue;
    if (x.d && x.m && x.y < 1000) return { code: 'year', y: x.y };
    if (x.y > maxY) return { code: 'future', y: x.y };
  }
  return null;
}

// Osmanische Register: Rumi (Sonnenjahr, Beginn im März; +584) und Hidschri (Mondjahr). Als unser Jahr gelesen wäre 1318 Mittelalter.
const CAL_WORD = /(^|[\s(])(?:(rumi|rûmi|rumî|r\.)|(hicr[iî]|hidschri|hijri|h\.))(?=$|[\s).\d])\.?/iu; // i18n-ignore (Erkennungsmuster)
/** Jahr aus dem Rumi- oder Hidschri-Kalender? → { y, rumi, hicri } (unser Jahr, in dem es beginnt; null = passt nicht) oder null. */
function oldCalendar(s, p) {
  const m = s.match(CAL_WORD);
  if (m) p = parseDate(s.replace(CAL_WORD, ' ').replace(/[()]/g, ' ').trim());
  if (!p || p.q === 'text' || p.b) return null;
  const y = p.a.y;
  if (y < 1230 || y > 1342) return null;
  const rumi = y + 584, hicri = Math.floor(y * 0.970229 + 621.57);
  return { y, rumi: m?.[3] || y < 1256 ? null : rumi, hicri: m?.[2] ? null : hicri };
}

/** Zerlegt einen Datumstext. Rückgabe: {q, a, b} oder {q:'text', text} oder null (leer). */
export function parseDate(str) {
  const s = tidy(str);
  if (!s) return null;
  if (s.length > MAX_DATE) return { q: 'text', text: s };
  let m;
  if ((m = s.match(/^(?:zw\.?|zwischen|bet\.?|between)\s+(.+?)\s+(?:und|and|u\.)\s+(.+)$/i))) {
    const a = parsePoint(m[1]), b = parsePoint(m[2]);
    if (a && b) return { q: 'bet', a, b };
  }
  // „ab 1925“ / „seit 1925“ = „von 1925“ (offenes Ende; gespeichert wird „von …“)
  if ((m = s.match(/^(?:von|ab|seit|from)\s+(.+?)(?:\s+(?:bis|to)\s+(.+))?$/i))) {
    const a = parsePoint(m[1]), b = m[2] ? parsePoint(m[2]) : null;
    if (a && (b || !m[2])) return { q: 'from', a, b };
  }
  if ((m = s.match(/^(?:bis|to)\s+(.+)$/i))) {
    const a = parsePoint(m[1]);
    if (a) return { q: 'to', a };
  }
  for (const [re, code] of QUALIFIERS) {
    if (re.test(s)) {
      const a = parsePoint(s.replace(re, ''));
      if (a) return { q: code, a };
    }
  }
  const a = parsePoint(s);
  if (a) return { q: '', a };
  return parseMore(s) || { q: 'text', text: s };
}

const pad = (n, l = 2) => String(n).padStart(l, '0');

function fmtPoint(p) {
  if (p.d && p.m) return `${pad(p.d)}.${pad(p.m)}.${p.y}`;
  if (p.m) return `${pad(p.m)}.${p.y}`;
  return String(p.y);
}

function gedPoint(p) {
  if (p.d && p.m) return `${p.d} ${GED_MONTHS[p.m - 1]} ${p.y}`;
  if (p.m) return `${GED_MONTHS[p.m - 1]} ${p.y}`;
  return String(p.y);
}

function longPoint(p) {
  if (p.d && p.m) return `${p.d}. ${MONTH_NAMES[p.m - 1]} ${p.y}`;
  if (p.m) return `${MONTH_NAMES[p.m - 1]} ${p.y}`;
  return String(p.y);
}

function format(p, pointFn, labels) {
  if (!p) return '';
  if (p.q === 'text') return p.text;
  if (p.q === 'bet') return `${labels.bet} ${pointFn(p.a)} ${labels.and} ${pointFn(p.b)}`;
  if (p.q === 'from') return p.b ? `${labels.from} ${pointFn(p.a)} ${labels.to} ${pointFn(p.b)}` : `${labels.from} ${pointFn(p.a)}`;
  if (p.q === 'to') return `${labels.until || labels.to} ${pointFn(p.a)}`;
  if (p.q) return `${labels[p.q]} ${pointFn(p.a)}`;
  return pointFn(p.a);
}

const DE = { ...Q_LABEL, bet: 'zw.', and: 'und', from: 'von', to: 'bis' }; // i18n-ignore (deutsche Speicherform)
const DE_LONG = { ...Q_LABEL, bet: 'zwischen', and: 'und', from: 'von', to: 'bis' }; // i18n-ignore (deutsche Speicherform)
const GED = { ...Q_GED, bet: 'BET', and: 'AND', from: 'FROM', to: 'TO' };

/** Bringt eine Eingabe in die kanonische deutsche Schreibweise. */
export function normalizeDate(str) {
  return format(parseDate(str), fmtPoint, DE);
}

/** Lange Form für Erzähltexte: "am 12. März 1950" → hier ohne "am". */
export function formatLong(str) {
  return format(parseDate(str), longPoint, DE_LONG);
}

export function toGedcom(str) {
  const p = parseDate(str);
  if (!p) return '';
  if (p.q === 'text') return /^@#D[A-Z ]+@/i.test(p.text) ? p.text : `(${p.text})`; // fremder Kalender bleibt GEDCOM-Datum
  return format(p, gedPoint, GED);
}

// Doppeljahr „1750/51“ → Jahr nach neuem Stil (1751); „1799/00“ → 1800.
// Nur aufeinanderfolgende Jahre sind ein Doppeljahr, alles andere bleibt stehen.
const dualYear = (all, y, z) => ((+y + 1) % 100 === +z ? String(+y + 1) : all);

export function fromGedcom(str) {
  let s = tidy(str).replace(/^\((.*)\)$/, '$1');
  // Kalender-Escapes: gregorianisch/julianisch wie ein normales Datum lesen,
  // andere Kalender (hebräisch, französisch …) bleiben unverändert als Text.
  if (/@#D(?!GREGORIAN@|JULIAN@)/i.test(s)) return normalizeDate(s);
  s = s.replace(/@#D(?:GREGORIAN|JULIAN)@\s*/gi, '').replace(/\b(\d{3,4})\/(\d{2})\b/g, dualYear);
  if (/^INT\s/i.test(s)) return normalizeDate(s.replace(/^INT\s+/i, '').replace(/^([^(]*)\(.*\)$/, '$1'));
  return normalizeDate(s);
}

/** Sortierschlüssel "YYYYMMDD" oder "" wenn unbekannt. */
export function sortKey(str) {
  const p = parseDate(str);
  if (!p || p.q === 'text') return '';
  const a = p.a;
  return `${pad(a.y, 4)}${pad(a.m)}${pad(a.d)}`;
}

export function yearOf(str) {
  const p = parseDate(str);
  if (!p || p.q === 'text') return null;
  return p.a.y;
}

/** Exakter Tag+Monat (für Jahrestage), sonst null. */
export function monthDay(str) {
  const p = parseDate(str);
  if (!p || p.q !== '' || !p.a.m || !p.a.d) return null;
  return { m: p.a.m, d: p.a.d, y: p.a.y };
}

/** Ganze Jahre zwischen zwei Datumstexten (oder bis heute, wenn b fehlt). */
export function yearsBetween(a, b) {
  const pa = parseDate(a);
  if (!pa || pa.q === 'text') return null;
  let pb;
  if (b) {
    pb = parseDate(b);
    if (!pb || pb.q === 'text') return null;
    pb = pb.a;
  } else {
    const now = new Date();
    pb = { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() };
  }
  const x = pa.a;
  let years = pb.y - x.y;
  if (x.m && pb.m && x.d && pb.d) {
    if (pb.m < x.m || (pb.m === x.m && pb.d < x.d)) years--;
  } else if (x.m && pb.m && pb.m < x.m) years--;
  return years;
}

// ---------- Anzeige in der Sprache der Oberfläche ----------
// Gespeichert bleibt immer die deutsche Schreibweise (normalizeDate). Zur Anzeige – auch als Wert in Eingabefeldern –
// fmtDate(); jede Ausgabe in jeder Sprache wird von parseDate()/normalizeDate() wieder erkannt.

const monthFmt = new Map();
/** Monatsname (m = 1–12) in der Sprache der Oberfläche: „März“, „March“, „Mart“; short: „Mar“, „Mar“, „Mar“. */
export function monthName(m, { short = false, lang = getLang() } = {}) {
  const loc = localeOf(lang), key = `${loc}|${short ? 's' : 'l'}`;
  if (!monthFmt.has(key)) monthFmt.set(key, new Intl.DateTimeFormat(loc, { month: short ? 'short' : 'long', timeZone: 'UTC' }));
  return monthFmt.get(key).format(new Date(Date.UTC(2000, m - 1, 15)));
}

// Englisch (en-GB): „12 Mar 1950“, „abt. 1950“, „bet. 1940 and 1950“; lang: „12 March 1950“, „about 1950“
const enPoint = short => p => (p.m ? `${p.d ? p.d + ' ' : ''}${monthName(p.m, { short, lang: 'en' })} ${p.y}` : String(p.y));
const EN_SHORT = { abt: 'abt.', bef: 'bef.', aft: 'aft.', est: 'est.', cal: 'calc.', bet: 'bet.', and: 'and', from: 'from', to: 'to', until: 'until' };
const EN_LONG = { abt: 'about', bef: 'before', aft: 'after', est: 'estimated', cal: 'calculated', bet: 'between', and: 'and', from: 'from', to: 'to', until: 'until' };

// Türkisch: Endungen am Datum über trCase (Vokalharmonie nach der gesprochenen Jahreszahl: 1940'tan, 1950'ye)
const trLongPoint = p => (p.m ? `${p.d ? p.d + ' ' : ''}${monthName(p.m, { lang: 'tr' })} ${p.y}` : String(p.y));
function trFormat(p, pointFn, long) {
  if (!p) return '';
  if (p.q === 'text') return p.text;
  const a = pointFn(p.a), b = p.b ? pointFn(p.b) : '';
  switch (p.q) {
    case 'abt': return long ? `yaklaşık ${a}` : `yak. ${a}`;
    case 'bef': return long ? `${trCase(a, 'abl')} önce` : `${a} öncesi`; // i18n-ignore (türkische Form)
    case 'aft': return long ? `${trCase(a, 'abl')} sonra` : `${a} sonrası`;
    case 'est': return long ? `tahmini ${a}` : `tahm. ${a}`;
    case 'cal': return long ? `hesaplanmış ${a}` : `hes. ${a}`;
    case 'bet': return long ? `${a} ile ${b} arası` : `${a}–${b} arası`;
    case 'from':
      if (!b) return `${trCase(a, 'abl')} itibaren`;
      return long ? `${trCase(a, 'abl')} ${trCase(b, 'dat')} kadar` : `${a}–${b}`;
    case 'to': return `${trCase(a, 'dat')} kadar`;
    default: return a;
  }
}

/** Kurzform zur Anzeige, z. B. „12.03.1950“, „um 1950“ (en: „12 Mar 1950“, „abt. 1950“; tr: „12.03.1950“, „yak. 1950“). */
export function fmtDate(str, lang = getLang()) {
  const p = parseDate(str);
  const out = lang === 'en' ? format(p, enPoint(true), EN_SHORT) : lang === 'tr' ? trFormat(p, fmtPoint, false) : format(p, fmtPoint, DE);
  return out || String(str || '');
}

/** Lange Form für Fließtext/Berichte, z. B. „12. März 1950“ (en: „12 March 1950“; tr: „12 Mart 1950“, „1950'den önce“). */
export function fmtDateLong(str, lang = getLang()) {
  const p = parseDate(str);
  const out = lang === 'en' ? format(p, enPoint(false), EN_LONG) : lang === 'tr' ? trFormat(p, trLongPoint, true) : format(p, longPoint, DE_LONG);
  return out || String(str || '');
}

export function todayString() {
  const n = new Date();
  return `${pad(n.getDate())}.${pad(n.getMonth() + 1)}.${n.getFullYear()}`;
}
