// GEDCOM 5.5.1 Import/Export.
import { fromGedcom, toGedcom } from '../public/js/dates.js';
import { PERSON_EVENT_TAGS, FAMILY_EVENT_TAGS, eventType } from '../public/js/types.js';
import { httpError } from './db.mjs';
import * as scope from './scope.mjs';
import { NAME, KENNUNG, KENNUNGEN, SPRACHE } from '../public/js/marke.js';

/**
 * Lebende Personen unter ids – dieselbe Regel wie „Lebende ausblenden“ (scope.mjs).
 * Rückfall: kein Tod/Begräbnis und Geburt (bzw. Taufe) nicht vor mehr als 110 Jahren.
 */
function livingIds(ids, data) {
  const fn = scope.livingSet || scope.isLiving;
  if (fn) return fn(ids, data);
  const cutoff = new Date().getFullYear() - 110;
  const dead = new Set(), born = new Map();
  for (const e of data.events || []) {
    if (!e.person_id) continue;
    if (['DEAT', 'BURI', 'CREM'].includes(e.type)) dead.add(e.person_id);
    const y = ['BIRT', 'CHR', 'BAPM'].includes(e.type) && /(\d{4})/.exec(e.date || '')?.[1];
    if (y) born.set(e.person_id, Math.min(born.get(e.person_id) ?? Infinity, +y));
  }
  return new Set(ids.filter(id => !dead.has(id) && !(born.get(id) <= cutoff)));
}

// Nachschlagetabellen ohne Prototyp: Dateiwerte wie „constructor“ treffen sonst Object-Methoden
const dict = o => Object.assign(Object.create(null), o);

const NAME_TYPE_FROM_GED = dict({
  birth: 'birth', maiden: 'maiden', married: 'married', aka: 'aka', nickname: 'nick', nick: 'nick', immigrant: 'other', religious: 'religious',
  formal: 'formal', title: 'title', variation: 'variation', adoptive: 'adoptive',
});
const NAME_TYPE_TO_GED = dict({ nick: 'nickname' });
// PEDI (5.5.1) sowie die verbreiteten Zusatz-Tags _FREL/_MREL → Kind-Beziehung
const PEDI = dict({ adopted: 'adopted', foster: 'foster', birth: 'natural', natural: 'natural', step: 'step', unknown: 'unknown', sealing: 'unknown' });
const PEDI_OUT = dict({ adopted: 'adopted', foster: 'foster', natural: 'birth', step: 'step', unknown: 'unknown' });
// Familienstatus (eigenes Tag _STAT, sonst aus MARR/DIV abgeleitet)
const REL_FROM_STAT = dict({ married: 'married', partner: 'partner', partners: 'partner', engaged: 'engaged', divorced: 'divorced', unknown: 'unknown' });
// Standard-Tags ohne eigenen Typ in dieser App → EVEN bzw. FACT (true = Attribut mit Wert).
// Die Bezeichnungen landen als Beschreibung in den importierten Daten (Nutzerdaten, nicht übersetzt) – i18n-ignore
const EXTRA_TAGS = dict({
  BASM: ['Bat Mitzwa'], BLES: ['Segnung'], CHRA: ['Taufe (Erwachsene)'], ORDN: ['Ordination'], MARS: ['Ehevergleich'], CENS: ['Volkszählung'],
  PROP: ['Besitz', true], IDNO: ['Kennnummer', true], NCHI: ['Anzahl Kinder', true], NMR: ['Anzahl Ehen', true],
});
const MIME_BY_EXT = dict({
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', tif: 'image/tiff', tiff: 'image/tiff',
  bmp: 'image/bmp', pdf: 'application/pdf', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', mp4: 'video/mp4', mov: 'video/quicktime',
});

// ---------- Zeichensatz ----------

// ANSEL (ANSI Z39.47 mit GEDCOM-/MARC-21-Erweiterungen): Sonderzeichen
const ANSEL = {
  0xA1: 'Ł', 0xA2: 'Ø', 0xA3: 'Đ', 0xA4: 'Þ', 0xA5: 'Æ', 0xA6: 'Œ', 0xA7: 'ʹ', 0xA8: '·', 0xA9: '♭', 0xAA: '®', 0xAB: '±',
  0xAC: 'Ơ', 0xAD: 'Ư', 0xAE: 'ʼ', 0xB0: 'ʻ', 0xB1: 'ł', 0xB2: 'ø', 0xB3: 'đ', 0xB4: 'þ', 0xB5: 'æ', 0xB6: 'œ', 0xB7: 'ʺ',
  0xB8: 'ı', 0xB9: '£', 0xBA: 'ð', 0xBC: 'ơ', 0xBD: 'ư', 0xBE: '□', 0xBF: '■', 0xC0: '°', 0xC1: 'ℓ', 0xC2: '℗', 0xC3: '©', 0xC4: '♯',
  0xC5: '¿', 0xC6: '¡', 0xC7: 'ß', 0xC8: '€', 0xCD: 'e', 0xCE: 'o', 0xCF: 'ß',
};
// Kombinierende Diakritika: in ANSEL VOR dem Grundbuchstaben, in Unicode danach
const ANSEL_MARKS = {
  0xE0: '̉', 0xE1: '̀', 0xE2: '́', 0xE3: '̂', 0xE4: '̃', 0xE5: '̄', 0xE6: '̆', 0xE7: '̇',
  0xE8: '̈', 0xE9: '̌', 0xEA: '̊', 0xEB: '︠', 0xEC: '︡', 0xED: '̕', 0xEE: '̋', 0xEF: '̐',
  0xF0: '̧', 0xF1: '̨', 0xF2: '̣', 0xF3: '̤', 0xF4: '̥', 0xF5: '̳', 0xF6: '̲', 0xF7: '̦',
  0xF8: '̜', 0xF9: '̮', 0xFA: '︢', 0xFB: '︣', 0xFC: '̸', 0xFE: '̓',
};
// DOS-Codepage 437 (GEDCOM „IBMPC“), Bytes 0x80–0xFF
const CP437 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';

/** ANSEL → Text; null, wenn Bytes vorkommen, die es in ANSEL nicht gibt (dann ist es meist ANSI). */
function decodeAnsel(b) {
  let out = '', marks = '';
  for (let i = 0; i < b.length; i++) {
    const c = b[i];
    if (c < 0x80) { out += String.fromCharCode(c) + marks; marks = ''; continue; }
    if (ANSEL_MARKS[c]) { if (marks.length < 30) marks += ANSEL_MARKS[c]; continue; } // mehr als 30: siehe decodeGedcom()
    if (!ANSEL[c]) return null;
    out += ANSEL[c] + marks;
    marks = '';
  }
  return (out + marks).normalize('NFC');
}

const decodeCp437 = b => {
  let out = '';
  for (let i = 0; i < b.length; i++) out += b[i] < 0x80 ? String.fromCharCode(b[i]) : CP437[b[i] - 0x80];
  return out;
};

const decodeAs = (label, b) => {
  try { return new TextDecoder(label).decode(b); } catch { return null; }
};

/**
 * Bytes einer GEDCOM-Datei → Text. Höchstens 30 Akzente je Buchstabe („Stream-Safe Text“, Unicode-Anhang 15): Ein Stapel aus
 * Hunderttausenden ließe normalize() minutenlang rechnen, hier und bei der Suche im Browser.
 */
export const decodeGedcom = buf => decodeBytes(buf).replace(/(\p{M}{30})\p{M}+/gu, '$1');
/** Erkennt BOM/UTF-16 und den Zeichensatz aus „1 CHAR“ im HEAD. */
function decodeBytes(buf) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  // UTF-16 mit BOM oder ohne (8-Bit-Text enthält nie NUL-Bytes)
  if ((b[0] === 0xFF && b[1] === 0xFE) || (b[1] === 0 && b[0] !== 0)) return new TextDecoder('utf-16le').decode(b);
  if ((b[0] === 0xFE && b[1] === 0xFF) || (b[0] === 0 && b[1] !== 0)) return new TextDecoder('utf-16be').decode(b);
  // Gültiges UTF-8 (auch reines ASCII) entsteht aus einem anderen Zeichensatz praktisch nie zufällig
  const utf8 = (() => { try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return null; } })();
  if (utf8 != null) return utf8;
  const head = new TextDecoder('windows-1252').decode(b.subarray(0, 65536));
  const ch = ((head.match(/(?:^|[\r\n])[ \t]*1[ \t]+CHAR[ \t]+([^\r\n]*)/i) || [])[1] || '').trim().toUpperCase().replace(/[\s_]+/g, '-');
  let text = null;
  if (ch === 'ANSEL') text = decodeAnsel(b);
  else if (/^(IBMPC|IBM-?PC|IBM-?DOS|MS-?DOS|DOS|CP-?437|CP-?850|IBM-?437|IBM-?850)$/.test(ch)) text = decodeCp437(b);
  else if (/^MAC/.test(ch)) text = decodeAs('macintosh', b);
  else if (ch && !/^(UTF-?8|UNICODE|ANSI|ASCII|IBM-?WINDOWS|WINDOWS)$/.test(ch)) text = decodeAs(ch.toLowerCase(), b); // z. B. ISO-8859-2
  // ANSI/ASCII, falsch deklariertes UTF-8 und Unbekanntes: Windows-1252
  return text ?? new TextDecoder('windows-1252').decode(b);
}

// ---------- Parser ----------

function parseTree(text) {
  const root = { tag: 'ROOT', value: '', children: [] };
  const stack = [root];
  const lines = text.replace(/^﻿/, '').split(/\r\n|\r|\n/);
  for (const raw of lines) {
    const line = raw.replace(/^\s+/, '');
    if (!line) continue;
    // Flag s: Text aus Messengern o. Ä. kann Unicode-Zeilentrenner (U+2028) enthalten – ohne es fiele die ganze Zeile weg
    const m = line.match(/^(\d+)\s+(?:(@[^@]+@)\s+)?(\S+)(?:\s(.*))?$/s);
    if (!m) continue;
    const tag = m[3].toUpperCase();
    // Zeiger (@I1@) ohne Leerzeichen am Rand; in Text steht „@@“ für ein „@“
    const ptr = tag !== 'CONC' && tag !== 'CONT' && /^\s*@[^@#\s][^@\s]*@\s*$/.test(m[4] ?? '');
    const value = ptr ? m[4].trim() : (m[4] ?? '').replace(/@@/g, '@');
    if (tag === 'CONC' || tag === 'CONT') {
      const parent = stack[+m[1]];
      if (parent) parent.value += (tag === 'CONT' ? '\n' : '') + value;
      continue;
    }
    // Ebene höchstens eine tiefer als die aktuelle – riesige Werte (kaputte Datei) dürfen
    // weder den Stack aufblähen noch den Server blockieren
    const level = Math.min(+m[1], stack.length - 1);
    const node = { level, xref: m[2] || null, tag, value, ptr, children: [] };
    stack.length = level + 1;
    stack[level].children.push(node);
    stack.push(node);
  }
  return root.children;
}

const child = (n, tag) => n.children.find(c => c.tag === tag);
const childrenOf = (n, tag) => n.children.filter(c => c.tag === tag);
const val = (n, tag) => (child(n, tag)?.value || '').trim();
const EMPTY = { value: '', children: [] };

function parseCoord(s) {
  if (!s) return null;
  const m = String(s).trim().match(/^([NSEW])?\s*(-?[\d.]+)/i);
  if (!m) return null;
  let v = parseFloat(m[2]);
  if (m[1] && /[SW]/i.test(m[1])) v = -Math.abs(v);
  return Number.isFinite(v) ? v : null;
}

/** Name „Vorname /Nachname/ Suffix“ – auch „/Nachname/ Vorname“ (5.5.1 erlaubt beides). */
function parseName(n = EMPTY) {
  const m = (n.value || '').match(/^([^/]*)(?:\/([^/]*)\/)?(.*)$/s) || [];
  const givn = val(n, 'GIVN'), nsfx = val(n, 'NSFX');
  const pre = (m[1] || '').trim(), post = (m[3] || '').trim();
  const surnameFirst = !pre && m[2] != null && !!post;
  const rest = nsfx && post.endsWith(nsfx) ? post.slice(0, -nsfx.length).trim() : post;
  return {
    first: givn || pre || (surnameFirst ? rest : ''),
    last: (val(n, 'SURN') || m[2] || '').trim(),
    suffix: nsfx || (surnameFirst ? '' : post),
  };
}

/** Adresse (ADDR mit CONT oder ADR1/CITY/…) als Notizzeile. */
function addrText(a) {
  if (!a) return '';
  const s = a.value.trim() || ['ADR1', 'ADR2', 'ADR3'].map(t => val(a, t))
    .concat([val(a, 'POST'), val(a, 'CITY')].filter(Boolean).join(' '), val(a, 'STAE'), val(a, 'CTRY')).filter(Boolean).join(', ');
  return s ? `Adresse: ${s.split('\n').map(x => x.trim()).filter(Boolean).join(', ')}` : '';
}

/** Was fromGedcom() nicht ins Datumsfeld übernehmen kann: INT-Phrase, julianisch, Doppeljahr. */
function dateNote(raw) {
  const out = [];
  const phrase = (raw.match(/^INT\s[^(]*\((.*)\)$/i) || [])[1];
  if (phrase) out.push(`Datumsangabe: ${phrase}`);
  const jul = /@#DJULIAN@/i.test(raw);
  const dual = [...raw.matchAll(/\b(\d{3,4})\/(\d{2})\b/g)].some(m => (+m[1] + 1) % 100 === +m[2]);
  if (jul || dual) out.push(`Originaldatum${jul ? ' (julianisch)' : ''}: ${raw.replace(/@#D\w+@\s*/gi, '')}`);
  return out.join('\n');
}

// Kind-Beziehung: PEDI beim FAMC des Kindes, sonst _FREL/_MREL (unter CHIL oder FAMC).
// Weichen Vater- und Mutterseite ab, gewinnt die nicht-leibliche Angabe (sonst entstünde
// eine falsche Blutsverwandtschaft).
function childRel(...nodes) {
  nodes = nodes.filter(Boolean);
  for (const n of nodes) {
    const r = PEDI[val(n, 'PEDI').toLowerCase()];
    if (r) return r;
  }
  const rels = nodes.flatMap(n => [val(n, '_FREL'), val(n, '_MREL')]).map(v => PEDI[v.toLowerCase()]).filter(Boolean);
  return rels.find(r => r !== 'natural' && r !== 'unknown') || (rels.length && !rels.includes('natural') ? 'unknown' : 'natural');
}

/**
 * Vorschau für „Hinzufügen“: Wie viele Personen der Datei stehen vermutlich schon im Bestand (data)? Gleicher Name und
 * dazu gleiches Geburtsdatum (auch: beide ohne) oder gleiche GEDCOM-Kennung – die Kennung allein („I12“) vergibt jedes
 * Programm neu.
 */
export function countKnown(input, data) {
  const key = (...a) => a.map(s => String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase()).join('|');
  const birth = new Map(data.events.filter(e => e.type === 'BIRT' && e.person_id && e.date).map(e => [e.person_id, e.date]));
  const have = new Set();
  for (const p of data.persons) {
    if (!p.first_name && !p.last_name) continue;
    have.add(key('*', p.first_name, p.last_name, birth.get(p.id)));
    if (p.gedcom_id) have.add(key('@', p.first_name, p.last_name, p.gedcom_id));
  }
  let n = 0;
  for (const r of parseTree(decodeGedcom(input))) {
    if (r.tag !== 'INDI' || !r.xref) continue;
    const nm = parseName(child(r, 'NAME'));
    const date = fromGedcom(val(child(r, 'BIRT') || EMPTY, 'DATE'));
    if (have.has(key('*', nm.first, nm.last, date)) || have.has(key('@', nm.first, nm.last, r.xref.replace(/@/g, '')))) n++;
  }
  return n;
}

export function importGedcom(db, input, { replace = false } = {}) {
  const text = typeof input === 'string' ? input : decodeGedcom(input);
  const records = parseTree(text);
  const has = tag => records.some(r => r.tag === tag);
  // Erst prüfen, dann löschen: eine unlesbare Datei darf den Stammbaum nicht leeren
  if (!has('INDI') && (replace || !has('HEAD'))) throw httpError(400, 'Keine gültige GEDCOM-Datei (keine Personen gefunden)');
  const stats = { persons: 0, families: 0, events: 0, places: 0, sources: 0, media: 0, notes: 0 };
  return db.tx(() => {
    if (replace) db.wipe();
    const opts = { log: false };
    const byXref = new Map(records.filter(r => r.xref).map(r => [r.xref, r]));
    const sharedNotes = new Map();
    for (const r of records) if (r.tag === 'NOTE' && r.xref) sharedNotes.set(r.xref, r.value);
    const noteText = n => childrenOf(n, 'NOTE').map(x => (x.ptr ? sharedNotes.get(x.value) || '' : x.value)).filter(Boolean).join('\n\n');

    const placeIds = new Map();
    const placeFor = plac => {
      const full = (plac?.value || '').trim();
      if (!full) return null;
      if (placeIds.has(full)) return placeIds.get(full);
      // Von hinten zugeordnet; genau 4 Teile = Ort, Kreis, Bundesland, Land (leere Ebenen bleiben leer)
      const parts = full.split(',').map(s => s.trim());
      const n = parts.length;
      const p = { name: parts[0] || '', notes: noteText(plac) };
      if (n >= 2) p.country = parts[n - 1];
      if (n >= 3) p.state = parts[n - 2];
      if (n >= 4) p.county = parts.slice(1, n - 2).join(', ');
      const map = child(plac, 'MAP');
      if (map) { p.lat = parseCoord(val(map, 'LATI')); p.lon = parseCoord(val(map, 'LONG')); }
      const row = db.create('places', p, opts);
      stats.places++;
      placeIds.set(full, row.id);
      return row.id;
    };

    const sourceIds = new Map();
    for (const r of records) {
      if (r.tag !== 'SOUR' || !r.xref) continue;
      const repo = child(r, 'REPO');
      const row = db.create('sources', {
        title: val(r, 'TITL') || val(r, 'ABBR') || 'Quelle', author: val(r, 'AUTH'), publication: val(r, 'PUBL'),
        text: val(r, 'TEXT'), notes: noteText(r), url: val(r, 'WWW') || val(r, '_URL'),
        repository: !repo ? '' : repo.ptr ? val(byXref.get(repo.value) || EMPTY, 'NAME') : repo.value.trim(),
        call_number: repo ? val(repo, 'CALN') : '',
      }, opts);
      sourceIds.set(r.xref, row.id);
      stats.sources++;
    }

    // Relative Pfade anderer Programme („..\Fotos\oma.jpg“) gelten ab dem Medienordner und führen nie hinaus. Ohne „media/“ davor: Wer die
    // Bilder nicht dorthin kopiert, soll nicht jede Nacht hören, dass sie in der Sicherung fehlen. Absolute Pfade und Adressen bleiben, wie sie sind.
    const mediaPath = s => (/^([a-z][\w+.-]*:|[\\/])/i.test(s) ? s : s.split(/[\\/]/).filter(x => x && !/^\.\.?$/.test(x)).join('/'));
    const mediaIds = new Map();
    const images = new Set(); // Medien, die als Profilbild taugen
    const ownFile = KENNUNGEN.includes(val(records.find(r => r.tag === 'HEAD') || EMPTY, 'SOUR').toLowerCase());
    const mediaFrom = r => {
      const file = child(r, 'FILE');
      const path = (file?.value || '').trim();
      const form = ((file && val(file, 'FORM')) || val(r, 'FORM')).toLowerCase();
      const row = db.create('media', {
        title: val(r, 'TITL') || (file && val(file, 'TITL')) || path.split(/[\\/]/).pop(), file: mediaPath(path),
        thumb: val(r, '_THUMB'), mime: MIME_BY_EXT[(path.match(/\.(\w+)$/) || [])[1]?.toLowerCase()] || MIME_BY_EXT[form] || '',
        description: noteText(r), date: fromGedcom(val(r, '_DATE') || val(r, 'DATE')),
      }, opts);
      if (row.mime.startsWith('image/') || /\.(heif|avif)$/i.test(path)) images.add(row.id);
      return row;
    };
    for (const r of records) {
      if (r.tag !== 'OBJE' || !r.xref) continue;
      mediaIds.set(r.xref, mediaFrom(r).id);
      stats.media++;
    }

    const citations = (n, owner) => {
      for (const s of childrenOf(n, 'SOUR')) {
        let sid = s.ptr ? sourceIds.get(s.value) : null;
        if (!s.ptr && s.value.trim()) {
          sid = db.create('sources', { title: s.value.trim().slice(0, 120), text: s.value }, opts).id;
          stats.sources++;
        }
        if (!sid) continue;
        const quay = val(s, 'QUAY');
        const data = val(child(s, 'DATA') || EMPTY, 'TEXT');
        db.create('citations', {
          source_id: sid, ...owner, page: val(s, 'PAGE'), quality: quay === '' ? null : +quay,
          notes: [data, noteText(s)].filter(Boolean).join('\n\n'),
        }, opts);
      }
    };
    // onPrimary: das mit „_PRIM Y“ markierte Medium. Ohne Markierung bei fremden Dateien das erste Bild (nie ein PDF);
    // eigene Exporte markieren jedes Profilbild – fehlt die Markierung, hat die Person keines
    const mediaLinks = (n, owner, onPrimary) => {
      let i = 0, primary = null, marked = false;
      for (const o of childrenOf(n, 'OBJE')) {
        let mid = o.ptr ? mediaIds.get(o.value) : null;
        if (!o.ptr && !o.value.trim()) { mid = mediaFrom(o).id; stats.media++; }
        if (!mid) continue;
        db.create('media_links', { media_id: mid, ...owner, sort: i++ }, opts);
        if (!marked && /^y/i.test(val(o, '_PRIM'))) { primary = mid; marked = true; } else if (!primary && !ownFile && images.has(mid)) primary = mid;
      }
      if (primary && onPrimary) onPrimary(primary);
    };
    const events = (n, owner, tags) => {
      for (const e of n.children) {
        const extra = !tags.has(e.tag) && EXTRA_TAGS[e.tag];
        if (!tags.has(e.tag) && !extra && !(e.tag.startsWith('_') && child(e, 'DATE'))) continue;
        const typ = tags.has(e.tag) ? e.tag : extra?.[1] && tags.has('FACT') ? 'FACT' : 'EVEN';
        const t = eventType(typ, owner.family_id ? 'family' : 'person');
        const v = e.value && e.value !== 'Y' ? e.value : '';
        // Bezeichnung für EVEN/FACT aus fremdem Tag (bei Familien-Attributen inkl. Wert)
        const label = extra ? (extra[1] && !t.fact && v ? `${extra[0]}: ${v}` : extra[0]) : typ === 'EVEN' && e.tag !== 'EVEN' ? e.tag.replace(/^_/, '') : '';
        const rawDate = val(e, 'DATE');
        const row = db.create('events', {
          ...owner, type: typ, date: fromGedcom(rawDate), place_id: placeFor(child(e, 'PLAC')),
          value: t.fact ? v : '', description: t.fact ? (val(e, 'TYPE') || label) : (val(e, 'TYPE') || label || v),
          cause: val(e, 'CAUS'), notes: [noteText(e), dateNote(rawDate), addrText(child(e, 'ADDR'))].filter(Boolean).join('\n'),
        }, opts);
        stats.events++;
        citations(e, { event_id: row.id });
        mediaLinks(e, { event_id: row.id });
      }
    };

    const personIds = new Map();
    for (const r of records) {
      if (r.tag !== 'INDI' || !r.xref) continue;
      const names = childrenOf(r, 'NAME');
      const main = names[0];
      const nm = parseName(main);
      const sex = val(r, 'SEX').toUpperCase();
      const p = db.create('persons', {
        first_name: nm.first, last_name: nm.last, name_suffix: nm.suffix,
        name_prefix: main ? val(main, 'NPFX') : '', nickname: main ? val(main, 'NICK') : '',
        gender: sex === 'M' || sex === 'F' ? sex : 'U', notes: noteText(r), gedcom_id: r.xref.replace(/@/g, ''),
        // RESN locked = nur schreibgeschützt, nicht vertraulich
        is_private: /^(privacy|confidential)$/i.test(val(r, 'RESN')) ? 1 : 0,
      }, opts);
      personIds.set(r.xref, p.id);
      stats.persons++;
      for (const n of names.slice(1)) {
        const x = parseName(n);
        const t = val(n, 'TYPE').toLowerCase();
        db.create('names', { person_id: p.id, type: NAME_TYPE_FROM_GED[t] || 'other', first_name: x.first, last_name: x.last }, opts);
      }
      events(r, { person_id: p.id }, PERSON_EVENT_TAGS);
      citations(r, { person_id: p.id });
      mediaLinks(r, { person_id: p.id }, mid => db.update('persons', p.id, { photo_id: mid }, opts));
    }

    const famIds = new Map();
    const linked = new Set(); // "familie|kind"
    const nextSort = new Map();
    for (const r of records) {
      if (r.tag !== 'FAM' || !r.xref) continue;
      const hasDiv = r.children.some(c => c.tag === 'DIV');
      const hasMarr = r.children.some(c => c.tag === 'MARR');
      const husb = personIds.get(val(r, 'HUSB')) || null, wife = personIds.get(val(r, 'WIFE')) || null;
      const f = db.create('families', {
        man_id: husb, woman_id: wife,
        rel_type: REL_FROM_STAT[val(r, '_STAT').toLowerCase()] || (hasDiv ? 'divorced' : hasMarr || (husb && wife) ? 'married' : 'partner'),
        notes: noteText(r), gedcom_id: r.xref.replace(/@/g, ''),
      }, opts);
      famIds.set(r.xref, f.id);
      stats.families++;
      childrenOf(r, 'CHIL').forEach((c, i) => {
        const cid = personIds.get(c.value);
        if (!cid || linked.has(f.id + '|' + cid)) return;
        // PEDI steht beim Kind unter FAMC, _FREL/_MREL meist unter CHIL
        const indi = byXref.get(c.value);
        const famc = indi && childrenOf(indi, 'FAMC').find(x => x.value === r.xref);
        db.create('children', { family_id: f.id, child_id: cid, sort: i, relation: childRel(famc, c) }, opts);
        linked.add(f.id + '|' + cid);
        nextSort.set(f.id, i + 1);
      });
      events(r, { family_id: f.id }, FAMILY_EVENT_TAGS);
      citations(r, { family_id: f.id });
      mediaLinks(r, { family_id: f.id });
    }
    // Kinder, die nur beim Kind per FAMC verknüpft sind (ohne CHIL in der Familie)
    for (const r of records) {
      if (r.tag !== 'INDI' || !r.xref) continue;
      const cid = personIds.get(r.xref);
      for (const fc of childrenOf(r, 'FAMC')) {
        const famId = famIds.get(fc.value);
        if (!famId || linked.has(famId + '|' + cid)) continue;
        const sort = nextSort.get(famId) || 0;
        db.create('children', { family_id: famId, child_id: cid, sort, relation: childRel(fc) }, opts);
        linked.add(famId + '|' + cid);
        nextSort.set(famId, sort + 1);
      }
    }
    if (replace && !stats.persons) throw httpError(400, 'Keine gültige GEDCOM-Datei (keine Personen gefunden)');
    db.logRaw('import', 'gedcom', `GEDCOM-Import: ${stats.persons} Personen, ${stats.families} Familien`);
    return stats;
  });
}

// ---------- Export ----------

// Schnittlänge ≤ 200, ohne ein Surrogatpaar (Emoji) oder ein „@@“ zu trennen
function cutLen(s) {
  if (s.length <= 200) return s.length;
  let cut = 200;
  const c = s.charCodeAt(cut - 1);
  if (c >= 0xD800 && c <= 0xDBFF) cut--;
  let at = 0;
  while (at < cut && s[cut - 1 - at] === '@') at++;
  return at % 2 ? cut - 1 : cut;
}

function lines(level, tag, value) {
  const out = [];
  const text = value == null ? '' : String(value);
  const parts = text.split(/\r\n|\r|\n/);
  parts.forEach((part, i) => {
    let chunk = part.replace(/@/g, '@@'); // „@“ im Text wird verdoppelt (GEDCOM 5.5.1)
    let n = cutLen(chunk);
    const first = chunk.slice(0, n);
    out.push(i === 0 ? `${level} ${tag}${first ? ' ' + first : ''}` : `${level + 1} CONT${first ? ' ' + first : ''}`);
    chunk = chunk.slice(n);
    while (chunk.length) {
      n = cutLen(chunk);
      out.push(`${level + 1} CONC ${chunk.slice(0, n)}`);
      chunk = chunk.slice(n);
    }
  });
  return out;
}

/** Wert aus einer festen Liste, der ohne lines() in eine Zeile kommt: Ein Zeilenumbruch darin finge einen eigenen Datensatz an. */
const code = v => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();

/**
 * GEDCOM-Text aus einem Datensatz wie db.all().
 * includePrivate = false: als privat markierte Personen fehlen ganz.
 * living = false: lebende Personen bleiben als Verbindung erhalten, aber nur als „Lebende Person“ –
 * ohne Namen, Ereignisse, Notizen, Fotos und Quellen (auch Familienereignisse mit lebenden Partnern entfallen).
 * anonName = Name dieser Platzhalter (Server: in der Sprache der Anfrage).
 */
export function exportGedcom(data, { treeName = NAME, includePrivate = true, living = true, anonName = scope.ANON_NAME || 'Lebende Person' } = {}) {
  const out = [];
  const push = (...l) => out.push(...l);
  const d = new Date();
  const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  push('0 HEAD', `1 SOUR ${KENNUNG.toUpperCase()}`, `2 NAME ${NAME}`, '2 VERS 1.0',
    `1 DATE ${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}`, '1 GEDC', '2 VERS 5.5.1', '2 FORM LINEAGE-LINKED',
    '1 CHAR UTF-8', `1 LANG ${{ de: 'German', en: 'English', tr: 'Turkish' }[SPRACHE]}`, '1 PLAC', `2 FORM ${SPRACHE === 'de' ? 'Ort, Kreis, Bundesland, Land' : 'City, County, State, Country'}`, ...lines(1, 'FILE', treeName));

  const by = (arr, key) => {
    const m = new Map();
    for (const x of arr) if (x[key]) (m.get(x[key]) || m.set(x[key], []).get(x[key])).push(x);
    return m;
  };
  const kidsBy = by(data.children, 'family_id');
  const priv = new Set(includePrivate ? [] : data.persons.filter(p => p.is_private).map(p => p.id));
  const persons = data.persons.filter(p => !priv.has(p.id));
  const pid = new Map(persons.map((p, i) => [p.id, `@I${i + 1}@`]));
  // Lebende (bzw. schon anonymisierte) Personen nur als Platzhalter
  const anon = living ? new Set() : livingIds(persons.map(p => p.id), data);
  for (const p of persons) if (p.anonymized) anon.add(p.id);
  // Familie mit privatem Partner: nur als Verbindung zu exportierten Kindern, ohne Ereignisse/Notizen
  const hiddenPartner = f => priv.has(f.man_id) || priv.has(f.woman_id);
  const redacted = f => hiddenPartner(f) || anon.has(f.man_id) || anon.has(f.woman_id);
  const families = includePrivate ? data.families : data.families.filter(f => {
    const kids = (kidsBy.get(f.id) || []).some(c => pid.has(c.child_id));
    return hiddenPartner(f) ? kids : pid.has(f.man_id) || pid.has(f.woman_id) || kids;
  });
  const onlyUsed = !includePrivate || anon.size > 0; // Quellen/Medien nur, wenn exportierte Daten sie nutzen
  const fid = new Map(families.map((f, i) => [f.id, `@F${i + 1}@`]));
  const famById = new Map(families.map(f => [f.id, f]));
  const sid = new Map(data.sources.map((s, i) => [s.id, `@S${i + 1}@`]));
  const mid = new Map(data.media.map((m, i) => [m.id, `@M${i + 1}@`]));
  const usedSources = new Set(), usedMedia = new Set();
  const places = new Map(data.places.map(p => [p.id, p]));
  // Immer alle vier Ebenen (leere bleiben als Komma stehen), passend zu HEAD PLAC FORM
  const placeStr = p => {
    const a = [p.name, p.county, p.state, p.country].map(s => (s || '').split(',').map(x => x.trim()).join(' ').trim());
    return a.some(Boolean) ? a.join(', ').trimEnd() : '';
  };
  const evBy = { person: by(data.events, 'person_id'), family: by(data.events, 'family_id') };
  const citBy = { person_id: by(data.citations, 'person_id'), family_id: by(data.citations, 'family_id'), event_id: by(data.citations, 'event_id') };
  const linkBy = { person_id: by(data.media_links, 'person_id'), family_id: by(data.media_links, 'family_id'), event_id: by(data.media_links, 'event_id') };
  const namesBy = by(data.names, 'person_id');
  const childBy = by(data.children, 'child_id');

  const cites = (level, key, id) => {
    for (const c of citBy[key].get(id) || []) {
      if (!sid.has(c.source_id)) continue;
      usedSources.add(c.source_id);
      push(`${level} SOUR ${sid.get(c.source_id)}`);
      if (c.page) push(...lines(level + 1, 'PAGE', c.page));
      if (c.quality != null) push(`${level + 1} QUAY ${c.quality}`);
      if (c.notes) push(...lines(level + 1, 'NOTE', c.notes));
    }
  };
  const objs = (level, key, id, primary) => {
    for (const l of (linkBy[key].get(id) || []).sort((a, b) => a.sort - b.sort)) {
      if (!mid.has(l.media_id)) continue;
      usedMedia.add(l.media_id);
      push(`${level} OBJE ${mid.get(l.media_id)}`);
      if (primary && l.media_id === primary) push(`${level + 1} _PRIM Y`); // Profilbild
    }
  };
  const event = (e, scope) => {
    const t = eventType(e.type, scope);
    const v = t.fact ? e.value : (e.type === 'EVEN' ? '' : (e.date || e.place_id ? '' : 'Y'));
    push(...lines(1, /^\w{1,31}$/.test(e.type) ? e.type : 'EVEN', v)); // Tag: nur Buchstaben, Ziffern und „_“
    if (e.description) push(...lines(2, 'TYPE', e.description));
    if (e.date) push(`2 DATE ${toGedcom(e.date)}`);
    const pl = places.get(e.place_id);
    if (pl) {
      push(...lines(2, 'PLAC', placeStr(pl)));
      if (pl.lat != null && pl.lon != null) {
        push('3 MAP', `4 LATI ${pl.lat < 0 ? 'S' : 'N'}${Math.abs(pl.lat)}`, `4 LONG ${pl.lon < 0 ? 'W' : 'E'}${Math.abs(pl.lon)}`);
      }
      if (pl.notes) push(...lines(3, 'NOTE', pl.notes));
    }
    if (e.cause) push(...lines(2, 'CAUS', e.cause));
    if (e.notes) push(...lines(2, 'NOTE', e.notes));
    cites(2, 'event_id', e.id);
    objs(2, 'event_id', e.id);
  };
  const sortEv = arr => (arr || []).slice().sort((a, b) => (a.date_sort || '9').localeCompare(b.date_sort || '9'));

  const famLinks = p => {
    for (const c of childBy.get(p.id) || []) {
      if (!fid.has(c.family_id)) continue;
      push(`1 FAMC ${fid.get(c.family_id)}`);
      // Lebende/anonymisierte Kinder oder Eltern: keine Art der Beziehung (adoptiert, Pflege …) verraten
      const fam = famById.get(c.family_id);
      if (anon.has(p.id) || (fam && redacted(fam))) continue;
      if (c.relation && c.relation !== 'natural' && PEDI_OUT[c.relation]) push(`2 PEDI ${PEDI_OUT[c.relation]}`);
    }
    for (const f of families) if (f.man_id === p.id || f.woman_id === p.id) push(`1 FAMS ${fid.get(f.id)}`);
  };

  for (const p of persons) {
    push(`0 ${pid.get(p.id)} INDI`);
    if (anon.has(p.id)) {
      // Lebende Person: nur Platzhalter + Verbindungen
      push(...lines(1, 'NAME', anonName), `1 SEX ${p.gender || 'U'}`, '1 RESN privacy');
      famLinks(p);
      continue;
    }
    push(...lines(1, 'NAME', `${p.first_name || ''} /${p.last_name || ''}/${p.name_suffix ? ' ' + p.name_suffix : ''}`.trim()));
    if (p.first_name) push(...lines(2, 'GIVN', p.first_name));
    if (p.last_name) push(...lines(2, 'SURN', p.last_name));
    if (p.name_prefix) push(...lines(2, 'NPFX', p.name_prefix));
    if (p.name_suffix) push(...lines(2, 'NSFX', p.name_suffix));
    if (p.nickname) push(...lines(2, 'NICK', p.nickname));
    for (const n of namesBy.get(p.id) || []) {
      push(...lines(1, 'NAME', `${n.first_name || ''} /${n.last_name || ''}/`.trim()));
      push(`2 TYPE ${NAME_TYPE_TO_GED[n.type] || code(n.type)}`);
    }
    push(`1 SEX ${p.gender || 'U'}`);
    if (p.is_private) push('1 RESN privacy');
    for (const e of sortEv(evBy.person.get(p.id))) event(e, 'person');
    famLinks(p);
    if (p.notes) push(...lines(1, 'NOTE', p.notes));
    cites(1, 'person_id', p.id);
    objs(1, 'person_id', p.id, p.photo_id);
  }
  for (const f of families) {
    push(`0 ${fid.get(f.id)} FAM`);
    if (pid.has(f.man_id)) push(`1 HUSB ${pid.get(f.man_id)}`);
    if (pid.has(f.woman_id)) push(`1 WIFE ${pid.get(f.woman_id)}`);
    for (const c of (kidsBy.get(f.id) || []).sort((a, b) => a.sort - b.sort)) if (pid.has(c.child_id)) push(`1 CHIL ${pid.get(c.child_id)}`);
    if (redacted(f)) continue;
    if (f.rel_type) push(`1 _STAT ${code(f.rel_type)}`);
    for (const e of sortEv(evBy.family.get(f.id))) event(e, 'family');
    if (f.notes) push(...lines(1, 'NOTE', f.notes));
    cites(1, 'family_id', f.id);
    objs(1, 'family_id', f.id);
  }
  for (const s of data.sources) {
    if (onlyUsed && !usedSources.has(s.id)) continue; // nur Quellen exportierter Daten
    push(`0 ${sid.get(s.id)} SOUR`);
    if (s.title) push(...lines(1, 'TITL', s.title));
    if (s.author) push(...lines(1, 'AUTH', s.author));
    if (s.publication) push(...lines(1, 'PUBL', s.publication));
    if (s.text) push(...lines(1, 'TEXT', s.text));
    if (s.repository) {
      push(...lines(1, 'REPO', s.repository));
      if (s.call_number) push(...lines(2, 'CALN', s.call_number));
    }
    if (s.url) push(...lines(1, 'WWW', s.url));
    if (s.notes) push(...lines(1, 'NOTE', s.notes));
  }
  for (const m of data.media) {
    if (onlyUsed && !usedMedia.has(m.id)) continue;
    push(`0 ${mid.get(m.id)} OBJE`);
    push(...lines(1, 'FILE', m.file));
    const ext = code(m.file.split('.').pop()).toLowerCase();
    if (ext) push(`2 FORM ${ext}`);
    if (m.title) push(...lines(2, 'TITL', m.title));
    if (m.date) push(`1 _DATE ${toGedcom(m.date)}`);
    if (m.thumb && m.thumb !== m.file) push(...lines(1, '_THUMB', m.thumb));
    if (m.description) push(...lines(1, 'NOTE', m.description));
  }
  push('0 TRLR');
  return out.join('\n') + '\n';
}
