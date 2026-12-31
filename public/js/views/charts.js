// Diagramme: Vorfahren, Nachkommen, Sanduhr, Fächer, Beziehung, Zeitleiste.
// Jedes Diagramm ist ein eigenständiges SVG mit Inline-Attributen (keine CSS-Variablen),
// damit Bildschirm, SVG-/PNG-Export und Druck identisch aussehen.
import * as St from '../store.js';
import { S } from '../store.js';
import { $, esc, icon, avatar, bildFehlt, pickPerson, toast, errorToast, download, emptyState, modal, segSelect } from '../ui.js';
import { relationship, relationshipPath } from '../kinship.js';
import { todayString, fmtDate } from '../dates.js';
import { layoutTree, pathD, panZoom } from '../treelayout.js';
import { t, tn, N_, getLang, locale, fmtNum, greatNth } from '../i18n.js';
import { NAME } from '../marke.js';
import { trCase } from '../tr-grammar.js';

// ---------- Konstanten ----------

const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Helvetica Neue', Helvetica, Arial, sans-serif"; // i18n-ignore (Schriftarten)
// Warme Tinte passend zum Logo (Text ≥ 4.5:1, Linien ≥ 3:1 auf Weiß)
const C_TEXT = '#2b1d17', C_TEXT2 = '#665750', C_FAINT = '#7d6e62', C_LINE = '#a08b78';
// C_TODAY in Wein (nicht Zinnober – das gliche den Terrakotta-Balken der Frauen); C_CREDIT = C_FAINT (≥ 4.5:1 auf Weiß)
const C_RING = '#b3842c', C_GRID = '#efe7dc', C_AXIS = '#dccfbf', C_TODAY = '#8c1d2e', C_CREDIT = C_FAINT;
const D2R = Math.PI / 180;
const r1 = n => Math.round(n * 10) / 10;

// label/short mit N_ markiert – übersetzt wird beim Anzeigen mit t()
const TYPES = [
  { id: 'pedigree', label: N_('Vorfahrendiagramm'), short: N_('Vorfahren'), gens: [1, 10, 4], opts: ['gens', 'orient', 'dates', 'places', 'photos'], orient: 'h' },
  { id: 'descendants', label: N_('Nachkommendiagramm'), short: N_('Nachkommen'), gens: [1, 10, 3], opts: ['gens', 'orient', 'dates', 'places', 'photos'], orient: 'v' },
  { id: 'hourglass', label: N_('Sanduhrdiagramm'), short: N_('Sanduhr'), gens: [1, 8, 3], opts: ['gens', 'down', 'orient', 'dates', 'places', 'photos'], orient: 'v' },
  { id: 'fan', label: N_('Fächerdiagramm'), short: N_('Fächer'), gens: [2, 9, 5], opts: ['gens', 'angle', 'dates', 'photos'], color: 'gen' },
  { id: 'relation', label: N_('Beziehungsdiagramm'), short: N_('Beziehung'), opts: ['person2', 'dates', 'places', 'photos'] },
  { id: 'timeline', label: N_('Zeitleiste'), short: N_('Zeitleiste'), gens: [1, 10, 4], opts: ['gens', 'tl', 'dates'] },
];
const TYPE = Object.fromEntries(TYPES.map(t => [t.id, t]));

const TYPE_ICONS = {
  pedigree: '<rect x="1" y="8" width="5" height="4" rx="1"/><rect x="9" y="3" width="5" height="4" rx="1"/><rect x="9" y="13" width="5" height="4" rx="1"/><rect x="17.5" y="1" width="5" height="3" rx="1"/><rect x="17.5" y="6" width="5" height="3" rx="1"/><rect x="17.5" y="11" width="5" height="3" rx="1"/><rect x="17.5" y="16" width="5" height="3" rx="1"/><path d="M6 10h1.5V5H9M7.5 10v5H9M14 5h1.7V2.5h1.8M15.7 5v2.5h1.8M14 15h1.7v-2.5h1.8M15.7 15v2.5h1.8"/>',
  descendants: '<rect x="9" y="1" width="6" height="4" rx="1"/><rect x="3" y="8" width="6" height="4" rx="1"/><rect x="15" y="8" width="6" height="4" rx="1"/><rect x="1" y="15" width="4" height="4" rx="1"/><rect x="7" y="15" width="4" height="4" rx="1"/><rect x="13" y="15" width="4" height="4" rx="1"/><rect x="19" y="15" width="4" height="4" rx="1"/><path d="M12 5v1.5H6V8M12 6.5h6V8M6 12v1.5H3V15M6 13.5h3V15M18 12v1.5h-3V15M18 13.5h3V15"/>',
  hourglass: '<rect x="2" y="1" width="6" height="3.5" rx="1"/><rect x="16" y="1" width="6" height="3.5" rx="1"/><rect x="8.5" y="8.2" width="7" height="3.6" rx="1"/><rect x="2" y="15.5" width="6" height="3.5" rx="1"/><rect x="16" y="15.5" width="6" height="3.5" rx="1"/><path d="M5 4.5v1.8h14V4.5M12 6.3v1.9M12 11.8v1.9M5 15.5v-1.8h14v1.8"/>',
  fan: '<path d="M2 17.5a10 10 0 0 1 20 0zM7 17.5a5 5 0 0 1 10 0M12 7.5v5M4.9 10.4l3.6 3.6M19.1 10.4l-3.6 3.6"/>',
  relation: '<circle cx="4" cy="16" r="2.5"/><circle cx="20" cy="16" r="2.5"/><circle cx="12" cy="4" r="2.5"/><path d="M5.4 13.8 10.6 6.2M13.4 6.2l5.2 7.6"/>',
  timeline: '<path d="M2 18.5h20"/><rect x="2" y="1.5" width="12" height="3.5" rx="1.5"/><rect x="6" y="7" width="14" height="3.5" rx="1.5"/><rect x="10" y="12.5" width="11" height="3.5" rx="1.5"/>',
};
const typeIcon = id => `<svg width="24" height="20" viewBox="0 0 24 20" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${TYPE_ICONS[id]}</svg>`;

// Farben (bewusst feste Werte – das Diagramm bleibt auch im Dunkelmodus hell)
// Männer Petrol, Frauen Terrakotta, unbekannt warmes Grau – wie in der App
const PAL = {
  m: { a: '#ecf4f5', b: '#cfe4e5', s: '#23656e', fan: '#d3e7e8' },
  f: { a: '#faeee9', b: '#f3d5c9', s: '#b0452a', fan: '#f4d9ce' },
  u: { a: '#f5f1ed', b: '#e6ddd2', s: '#8f7f72', fan: '#e9e1d7' },
  mono: { a: '#f9f6f2', b: '#efe8df', s: '#9a8a7d', fan: '#ece5dc' },
};
// Generationen: Kilim-Farben, Nachbarn bewusst kontrastreich (Ocker, Petrol, Terrakotta, Oliv, Pflaume, Sand, Wein, Salbei, Schiefer, Rosé)
const GEN_PAL = [
  { a: '#faf0da', b: '#f3dca6', s: '#a87612' },
  { a: '#e6f2f2', b: '#c4dfe1', s: '#23707b' },
  { a: '#f9eae3', b: '#f1cdbd', s: '#b4512f' },
  { a: '#f0f4e2', b: '#dce4ba', s: '#66792a' },
  { a: '#f4ebf2', b: '#e5cfe1', s: '#7d4776' },
  { a: '#f6f0e6', b: '#eadcc4', s: '#9a7b47' },
  { a: '#f8e9eb', b: '#efcbd0', s: '#982f44' },
  { a: '#ebf4ee', b: '#cfe4d6', s: '#4a8466' },
  { a: '#edf0f4', b: '#d5dce5', s: '#56697f' },
  { a: '#fbeff1', b: '#f6d8de', s: '#b85873' },
];
const colorKey = (p, gen, mode) => (mode === 'gen' ? `g${Math.abs(gen) % GEN_PAL.length}` : mode === 'mono' ? 'mono' : p?.gender === 'M' ? 'm' : p?.gender === 'F' ? 'f' : 'u');
const pal = key => (key[0] === 'g' ? GEN_PAL[+key.slice(1)] : PAL[key]);

// ---------- Text messen ----------

const mctx = document.createElement('canvas').getContext('2d');
function tw(text, size, weight = 400) {
  mctx.font = `${weight} ${size}px ${FONT}`;
  return mctx.measureText(text).width;
}
function fit(text, maxW, size, weight = 400) {
  text = String(text || '');
  if (maxW <= 0) return '';
  if (tw(text, size, weight) <= maxW) return text;
  let lo = 0, hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (tw(text.slice(0, mid).trimEnd() + '…', size, weight) <= maxW) lo = mid; else hi = mid - 1;
  }
  return lo ? text.slice(0, lo).trimEnd() + '…' : '';
}

// ---------- Namen & Daten ----------

// Export und Druck: als privat markierte Personen nur als „Private Person“, ohne Daten und Foto (wie in den Berichten).
// Am Bildschirm bleibt das Diagramm unverändert. privateIds = null (Bildschirm) oder die im Export verdeckten Personen.
let privateIds = null;
function masked(p) {
  if (!privateIds || !p?.is_private) return false;
  privateIds.add(p.id);
  return true;
}

function nameParts(p) {
  if (masked(p)) return { first: t('Private Person'), last: '', unnamed: false };
  const first = [p?.name_prefix, p?.first_name].filter(Boolean).join(' ').trim();
  const last = (p?.last_name || '').trim();
  return { first, last, unnamed: !first && !last };
}

/** Name als SVG-tspans (Nachname fett), passend auf maxW gekürzt. */
function nameSvg(p, maxW, size) {
  let { first, last, unnamed } = nameParts(p);
  if (unnamed) return `<tspan fill="${C_TEXT2}" font-style="italic">${esc(t('Unbenannt'))}</tspan>`; // C_TEXT2: ≥ 4.6:1 auf allen Kartenfüllungen
  const width = (f, l) => tw(f ? f + ' ' : '', size) + tw(l, size, 700);
  if (width(first, last) > maxW && first.includes(' ')) {
    // Weitere Vornamen abkürzen: "Mehmet Kemal" → "Mehmet K."
    const parts = first.split(/\s+/);
    first = [parts[0], ...parts.slice(1).map(x => x[0] + '.')].join(' ');
  }
  if (width(first, last) > maxW) {
    const lw = tw(last, size, 700);
    if (first && maxW - lw > 40) first = fit(first, maxW - lw - tw(' ', size), size);
    else if (first) { last = fit(`${first} ${last}`, maxW, size, 700); first = ''; }
    else last = fit(last, maxW, size, 700);
  }
  return `${first ? `<tspan>${esc(first)}${last ? ' ' : ''}</tspan>` : ''}${last ? `<tspan font-weight="700">${esc(last)}</tspan>` : ''}`;
}

function fullName(p) { return masked(p) ? t('Private Person') : St.fullName(p); }

/** Name für Sätze mit „{person}“: im Türkischen schon im Genitiv („Mehmet Yılmaz'ın“), sonst unverändert. */
const ofPerson = p => (getLang() === 'tr' ? trCase(fullName(p), 'gen') : fullName(p));
/** Ort für „in {place}“: im Türkischen schon im Lokativ („Ankara'da“), sonst unverändert. */
const inPlace = pl => (getLang() === 'tr' ? trCase(pl, 'loc') : pl);
/** Großbuchstaben nach Sprache (Türkisch: i → İ). */
const upper = s => String(s).toLocaleUpperCase(locale());
/** Prozentangabe nach Sprache: „100 %“, „100%“, „%100“. */
const pct = k => fmtNum(Math.round(k * 100) / 100, { style: 'percent', maximumFractionDigits: 0 });

function eventLines(p, o) {
  if (!o.dates || masked(p)) return [];
  const out = [];
  const line = (sym, ev) => {
    const pl = o.places ? St.eventPlace(ev, { short: true }) : '';
    const date = ev.date ? fmtDate(ev.date) : '';
    const txt = date && pl ? t('{date} in {place}', { date, place: inPlace(pl) }) : pl ? t('in {place}', { place: inPlace(pl) }) : date;
    return `${sym} ${txt || '?'}`;
  };
  const b = St.birthEvent(p), d = St.deathEvent(p);
  if (b) out.push(line(b.type === 'BIRT' ? '*' : '~', b));
  if (d) out.push(line('†', d));
  return out;
}

const ANC_NAMES = [N_('Hauptperson'), N_('Eltern'), N_('Großeltern'), N_('Urgroßeltern'), N_('Ururgroßeltern')];
const DESC_NAMES = [N_('Hauptperson'), N_('Kinder'), N_('Enkel'), N_('Urenkel'), N_('Ururenkel')];
// en: „3rd great-grandparents“ (Ordnungszahl aus greatNth)
const ancName = g => (ANC_NAMES[g] ? t(ANC_NAMES[g]) : t('{n}× Urgroßeltern', { n: greatNth(g - 2) }));
const descName = g => (DESC_NAMES[g] ? t(DESC_NAMES[g]) : t('{n}× Urenkel', { n: greatNth(g - 2) }));

// ---------- SVG-Bausteine ----------

function newCtx(img) {
  return { img, keys: new Set(), defs: [], urls: new Set(), uid: 0, clip: false, fs: Infinity };
}
/** Kleinste Schrift, in der ein Name steht – für die Warnung vor dem Drucken. */
const noteFs = (ctx, size) => { ctx.fs = Math.min(ctx.fs, size); };

function photoHref(p, ctx) {
  const m = masked(p) ? null : St.photoOf(p);
  if (!m) return null;
  const url = St.mediaUrl(m.thumb || m.file);
  if (bildFehlt(url)) return null;
  ctx.urls.add(url);
  return ctx.img(url);
}

/** Rundes Foto oder Silhouette, (x,y) = linke obere Ecke. */
function photoSvg(p, x, y, size, ctx) {
  const href = photoHref(p, ctx);
  const g = p?.gender === 'M' ? 'm' : p?.gender === 'F' ? 'f' : 'u';
  const C = PAL[g];
  if (href) {
    ctx.clip = true;
    return `<image x="${r1(x)}" y="${r1(y)}" width="${size}" height="${size}" href="${esc(href)}" xlink:href="${esc(href)}" preserveAspectRatio="xMidYMid slice" clip-path="url(#ph-clip)"/>`
      + `<circle cx="${r1(x + size / 2)}" cy="${r1(y + size / 2)}" r="${r1(size / 2)}" fill="none" stroke="${C.s}" stroke-opacity="0.55" stroke-width="1"/>`;
  }
  const hair = g === 'f' ? `<path d="M12 21c-1-9 3-14 8-14s9 5 8 14c-1-3-2-5-3-6-2 2-7 3-10 2-1 1-2 2-3 4z" fill="${C.s}" opacity=".5"/>` : '';
  return `<g transform="translate(${r1(x)},${r1(y)}) scale(${r1(size / 40 * 100) / 100})"><circle cx="20" cy="20" r="20" fill="${C.b}"/>${hair}<circle cx="20" cy="15.5" r="7" fill="${C.s}" fill-opacity="0.85"/><path d="M6.5 35c2-7 7-10.5 13.5-10.5S31.5 28 33.5 35a19.8 19.8 0 0 1-27 0z" fill="${C.s}" fill-opacity="0.85"/></g>`;
}

function cardDims(o) {
  const lines = o.dates ? 2 : 0;
  const w = o.places ? 246 : 210;
  const h = Math.max(o.photos ? 56 : 0, 18 + 15 + lines * 13.5);
  return { w, h: Math.round(h) };
}

/** Personenkarte im Diagramm (weicher Verlauf, farbiger Rand). */
function cardSvg(p, x, y, w, h, o, ctx, { gen = 0, root = false, dup = false } = {}) {
  const key = colorKey(p, gen, o.color);
  ctx.keys.add(key);
  noteFs(ctx, 12.5);
  const C = pal(key);
  let s = `<g transform="translate(${r1(x)},${r1(y)})">`;
  s += `<rect x="0.5" y="2.2" width="${w}" height="${h}" rx="10" fill="#4a2614" fill-opacity="0.08"/>`;
  s += `<rect width="${w}" height="${h}" rx="10" fill="url(#cg-${key})" stroke="${C.s}" stroke-width="${root ? 2.4 : 1.2}"${dup ? ' stroke-dasharray="4 3"' : ''}/>`;
  let tx = 11;
  if (o.photos) {
    const ph = Math.min(h - 14, 40);
    s += photoSvg(p, 9, (h - ph) / 2, ph, ctx);
    tx = 9 + ph + 9;
  }
  const maxW = w - tx - 9;
  const lines = eventLines(p, o);
  const th = 15 + lines.length * 13.5;
  let y0 = (h - th) / 2 + 11.5;
  s += `<text x="${tx}" y="${r1(y0)}" font-size="12.5" fill="${C_TEXT}">${nameSvg(p, maxW, 12.5)}</text>`;
  lines.forEach((l, i) => {
    s += `<text x="${tx}" y="${r1(y0 + 15 + i * 13.5)}" font-size="10.5" fill="${C_TEXT2}">${esc(fit(l, maxW, 10.5))}</text>`;
  });
  return s + '</g>';
}

function ringSvg(x, y) {
  return `<g transform="translate(${r1(x)},${r1(y)})"><circle r="8.5" fill="#ffffff" stroke="${C_LINE}" stroke-width="1.1"/><circle cx="-2.4" r="3.7" fill="none" stroke="${C_RING}" stroke-width="1.3"/><circle cx="2.4" r="3.7" fill="none" stroke="${C_RING}" stroke-width="1.3"/></g>`;
}

function defsSvg(ctx) {
  let d = '';
  for (const k of ctx.keys) {
    const C = pal(k);
    d += `<linearGradient id="cg-${k}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${C.a}"/><stop offset="1" stop-color="${C.b}"/></linearGradient>`;
  }
  if (ctx.clip) d += '<clipPath id="ph-clip" clipPathUnits="objectBoundingBox"><circle cx="0.5" cy="0.5" r="0.5"/></clipPath>';
  return `<defs>${d}${ctx.defs.join('')}</defs>`;
}

/** Rahmen: Titel, Inhalt (Ursprung 0/0, Größe cw×ch) und Fußzeile. */
function finish(ctx, o, content, cw, ch, { title, subtitle = '' }) {
  const M = 34;
  const titleH = o.title ? 70 : 0;
  const tW = o.title ? Math.max(tw(title, 22, 700), tw(subtitle, 12.5)) : 0;
  const W = Math.ceil(Math.max(cw + 2 * M, tW + 2 * M, 360));
  const H = Math.ceil(ch + 2 * M + titleH + 12);
  const ox = r1((W - cw) / 2), oy = M + titleH;
  let s = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${FONT}">`;
  s += defsSvg(ctx);
  s += `<rect width="${W}" height="${H}" fill="#ffffff"/>`;
  if (o.title) {
    s += `<text x="${W / 2}" y="${M + 22}" text-anchor="middle" font-size="22" font-weight="700" fill="${C_TEXT}">${esc(title)}</text>`;
    if (subtitle) s += `<text x="${W / 2}" y="${M + 44}" text-anchor="middle" font-size="12.5" fill="${C_TEXT2}">${esc(subtitle)}</text>`;
  }
  s += `<g transform="translate(${ox},${oy})">${content}</g>`;
  s += `<text x="${W - 14}" y="${H - 11}" text-anchor="end" font-size="9.5" fill="${C_CREDIT}">${esc(`${NAME} · ${S.settings.tree_name || t('Stammbaum')} · ${fmtDate(todayString())}`)}</text>`;
  s += '</svg>';
  return { svg: s, w: W, h: H };
}

// ---------- Baumdiagramme (Vorfahren / Nachkommen / Sanduhr) ----------

function treeChart(o, ctx) {
  const ty = o.type;
  const horiz = o.orient === 'h';
  const { w: W, h: H } = cardDims(o);
  const up = ty === 'descendants' ? 0 : o.gens;
  const down = ty === 'pedigree' ? 0 : ty === 'hourglass' ? o.down : o.gens;
  const L = layoutTree(o.person, {
    up, down, rootPartners: ty !== 'pedigree', orient: o.orient,
    ancDir: ty === 'pedigree' && horiz ? 1 : -1,
    cardW: W, cardH: H,
    gapCouple: horiz ? 24 : 34, gapSib: horiz ? 10 : 16, gapFar: horiz ? 22 : 30, levelGap: horiz ? 66 : 54, radius: 9,
  });
  // Generationsbeschriftungen
  const lv = new Map();
  for (const c of L.cards) {
    if (c.role === 'root') continue;
    const key = c.role === 'anc' ? `a${c.gen}` : `d${c.gen}`;
    if (!lv.has(key)) lv.set(key, { label: upper(c.role === 'anc' ? ancName(c.gen) : descName(c.gen)), pos: horiz ? c.cx : c.cy });
  }
  const labW = horiz ? 0 : Math.max(0, ...[...lv.values()].map(l => tw(l.label, 10, 650))) + 22;
  const labH = horiz && lv.size ? 26 : 0;
  const bx = L.bounds.x - labW, by = L.bounds.y - labH;
  let s = `<g transform="translate(${r1(-bx)},${r1(-by)})">`;
  for (const l of lv.values()) {
    s += horiz
      ? `<text x="${r1(l.pos)}" y="${r1(L.bounds.y - 12)}" text-anchor="middle" font-size="10" font-weight="650" letter-spacing="0.6" fill="${C_FAINT}">${esc(l.label)}</text>`
      : `<text x="${r1(L.bounds.x - 16)}" y="${r1(l.pos + 3.5)}" text-anchor="end" font-size="10" font-weight="650" letter-spacing="0.6" fill="${C_FAINT}">${esc(l.label)}</text>`;
  }
  const rings = [];
  for (const l of L.links) {
    if (l.kind === 'couple') {
      s += `<path d="${l.d}" fill="none" stroke="${C_LINE}" stroke-width="1.8"${l.dashed ? ' stroke-dasharray="5 4"' : ''}/>`;
      if (l.ring) rings.push(ringSvg(l.ring.x, l.ring.y));
    } else s += `<path d="${l.d}" fill="none" stroke="${C_LINE}" stroke-width="1.4"/>`;
  }
  s += rings.join('');
  for (const c of L.cards) s += cardSvg(St.person(c.id), c.x, c.y, W, H, o, ctx, { gen: c.gen, root: c.role === 'root', dup: c.dup });
  s += '</g>';
  const p = St.person(o.person);
  const n = new Set(L.cards.map(c => c.id)).size;
  const title = ty === 'pedigree' ? t('Vorfahren von {person}', { person: ofPerson(p) })
    : ty === 'descendants' ? t('Nachkommen von {person}', { person: ofPerson(p) })
      : t('Sanduhrdiagramm: {name}', { name: fullName(p) });
  const gens = o.gens;
  const gensTxt = ty === 'hourglass' ? t('{up} Gen. Vorfahren · {down} Gen. Nachkommen', { up: o.gens, down: o.down }) : tn(gens, '{n} Generation', '{n} Generationen');
  const subtitle = `${gensTxt} · ${tn(n, '{n} Person', '{n} Personen')}${L.truncated ? ` ${t('(gekürzt)')}` : ''}`;
  return finish(ctx, o, s, L.bounds.w + labW, L.bounds.h + labH, { title, subtitle });
}

// ---------- Fächerdiagramm ----------

const pt = (r, a) => [r * Math.sin(a * D2R), -r * Math.cos(a * D2R)];
const P2 = ([x, y]) => `${r1(x)},${r1(y)}`;
const normA = a => { let x = ((a + 180) % 360 + 360) % 360 - 180; if (x === -180) x = 180; return x; };

function sectorPath(ri, ro, a1, a2) {
  const large = a2 - a1 > 180 ? 1 : 0;
  if (ri <= 0) return `M0,0 L${P2(pt(ro, a1))} A${r1(ro)},${r1(ro)} 0 ${large} 1 ${P2(pt(ro, a2))} Z`;
  return `M${P2(pt(ro, a1))} A${r1(ro)},${r1(ro)} 0 ${large} 1 ${P2(pt(ro, a2))} L${P2(pt(ri, a2))} A${r1(ri)},${r1(ri)} 0 ${large} 0 ${P2(pt(ri, a1))} Z`;
}

function fanLines(p, o) {
  const { first, last, unnamed } = nameParts(p);
  const years = o.dates && !masked(p) ? St.lifespan(p) : '';
  return { first: unnamed ? t('Unbenannt') : first, last, full: unnamed ? t('Unbenannt') : [first, last].filter(Boolean).join(' '), years };
}

function fanChart(o, ctx) {
  const N = o.gens, span = o.angle;
  const start = span === 360 ? -90 : -span / 2;
  // Ahnentafel-Slots: Vater von i → 2i, Mutter → 2i+1
  const slots = Array.from({ length: N + 1 }, (_, g) => new Array(2 ** g).fill(null));
  const rec = (id, g, i, path) => {
    slots[g][i] = id;
    if (g === N) return;
    const pf = St.parentFamilies(id)[0];
    if (!pf) return;
    path.add(id);
    [pf.family.man_id, pf.family.woman_id].forEach((pid, k) => {
      if (pid && St.person(pid) && !path.has(pid)) rec(pid, g + 1, 2 * i + k, path);
    });
    path.delete(id);
  };
  rec(o.person, 0, 0, new Set());

  // Ringgeometrie: innen gebogener Text, außen radialer Text
  const r0 = span === 180 ? 86 : 90;
  const rings = [];
  let r = r0;
  for (let g = 1; g <= N; g++) {
    const da = span / 2 ** g;
    const curvedW = 62;
    const arc = da * D2R * (r + curvedW / 2);
    const mode = arc >= 118 ? 'curved' : 'radial';
    const rw = mode === 'curved' ? curvedW : g <= 5 ? 132 : g <= 7 ? 120 : 104;
    rings.push({ g, ri: r, ro: r + rw, mode, da });
    r += rw;
  }
  const R = r;

  let segs = '', texts = '';
  const fillOf = (p, g) => {
    if (o.color === 'gen') return GEN_PAL[g % GEN_PAL.length].b;
    if (o.color === 'mono') return PAL.mono.fan;
    return PAL[p?.gender === 'M' ? 'm' : p?.gender === 'F' ? 'f' : 'u'].fan;
  };
  for (const ring of rings) {
    const { g, ri, ro, da, mode } = ring;
    for (let i = 0; i < 2 ** g; i++) {
      const id = slots[g][i];
      const childExists = !!slots[g - 1][i >> 1];
      if (!id && !childExists) continue;
      const a1 = start + i * da, a2 = a1 + da;
      const d = sectorPath(ri, ro, a1, a2);
      if (!id) { segs += `<path d="${d}" fill="#f7f2ec" stroke="#ffffff" stroke-width="1.6"/>`; continue; }
      const p = St.person(id);
      segs += `<path d="${d}" fill="${fillOf(p, g)}" stroke="#ffffff" stroke-width="1.6"/>`;
      texts += mode === 'curved' ? curvedText(p, o, ctx, ri, ro, a1, a2) : radialText(p, o, ctx, ri, ro, a1, a2);
    }
  }
  // Mitte: Hauptperson
  const root = St.person(o.person);
  const cFill = o.color === 'gen' ? GEN_PAL[0].b : fillOf(root, 0);
  const cStroke = o.color === 'gen' ? GEN_PAL[0].s : o.color === 'mono' ? PAL.mono.s : pal(colorKey(root, 0, 'gender')).s;
  let center = span === 180
    ? `<path d="${sectorPath(0, r0, -90, 90)}" fill="${cFill}" stroke="${cStroke}" stroke-width="1.6"/>`
    : `<circle r="${r0}" fill="${cFill}" stroke="${cStroke}" stroke-width="1.6"/>`;
  const cy = span === 180 ? -r0 * 0.5 : 0;
  const fl = fanLines(root, o);
  const ph = o.photos ? (span === 180 ? 34 : 50) : 0;
  const two = !!(fl.first && fl.last); // nur dann Vor- und Nachname auf zwei Zeilen
  const lineN = 1 + (two ? 1 : 0) + (fl.years ? 1 : 0);
  const blockH = ph + (ph ? 6 : 0) + lineN * 14;
  let y = cy - blockH / 2;
  if (ph) { center += photoSvg(root, -ph / 2, y, ph, ctx); y += ph + 6; }
  const cw = span === 180 ? r0 * 1.5 : r0 * 1.7;
  const ctext = (txt, size, weight, fill) => { y += 14; return `<text x="0" y="${r1(y - 3)}" text-anchor="middle" font-size="${size}" font-weight="${weight}" fill="${fill}">${esc(fit(txt, cw, size, weight))}</text>`; };
  center += ctext(fl.first || fl.full, 12.5, fl.first ? 600 : 700, C_TEXT);
  if (two) center += ctext(fl.last, 12.5, 700, C_TEXT);
  if (fl.years) center += ctext(fl.years, 10.5, 400, C_TEXT2);

  // Begrenzungsrahmen
  let x0 = -r0, x1 = r0, y0 = -r0, y1 = span === 180 ? 6 : r0;
  for (let a = start; a <= start + span + 0.001; a += 1) {
    const [px, py] = pt(R, a);
    x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
  }
  const pad = 6;
  const content = `<g transform="translate(${r1(-x0 + pad)},${r1(-y0 + pad)})">${segs}${center}${texts}</g>`;
  const n = slots.flat().filter(Boolean).length;
  return finish(ctx, o, content, x1 - x0 + pad * 2, y1 - y0 + pad * 2, {
    title: t('Vorfahren von {person}', { person: ofPerson(root) }),
    subtitle: `${t('Fächerdiagramm {angle}°', { angle: span })} · ${tn(N, '{n} Generation', '{n} Generationen')} · ${tn(n, '{n} Person', '{n} Personen')}`,
  });
}

function curvedText(p, o, ctx, ri, ro, a1, a2) {
  const mid = normA((a1 + a2) / 2);
  const top = Math.abs(mid) <= 90;
  const fl = fanLines(p, o);
  const lines = [];
  if (fl.first) lines.push({ t: fl.first, fs: 12, fw: 600 });
  if (fl.last) lines.push({ t: fl.last, fs: 12, fw: 700 });
  if (!fl.first && !fl.last) lines.push({ t: fl.full, fs: 12, fw: 600 });
  if (fl.years) lines.push({ t: fl.years, fs: 10, fw: 400 });
  const rw = ro - ri;
  while (lines.length > 1 && lines.reduce((s, l) => s + l.fs * 1.18, 0) > rw - 6) {
    // zu wenig Platz: Vor- und Nachname zusammenfassen, sonst Jahre weglassen
    if (lines.length === 3 && fl.first && fl.last) lines.splice(0, 2, { t: fl.full, fs: 11.5, fw: 600 });
    else lines.pop();
  }
  noteFs(ctx, lines[0].fs);
  const blockH = lines.reduce((s, l) => s + l.fs * 1.18, 0);
  const rm = (ri + ro) / 2;
  const padA = Math.min(3, (a2 - a1) * 0.06);
  const b1 = a1 + padA, b2 = a2 - padA;
  let cum = 0, s = '';
  for (const l of lines) {
    const lh = l.fs * 1.18;
    const rb = top ? rm + blockH / 2 - cum - l.fs * 0.86 : rm - blockH / 2 + cum + l.fs * 0.86;
    cum += lh;
    const id = `fp${ctx.uid++}`;
    const large = b2 - b1 > 180 ? 1 : 0;
    const d = top
      ? `M${P2(pt(rb, b1))} A${r1(rb)},${r1(rb)} 0 ${large} 1 ${P2(pt(rb, b2))}`
      : `M${P2(pt(rb, b2))} A${r1(rb)},${r1(rb)} 0 ${large} 0 ${P2(pt(rb, b1))}`;
    ctx.defs.push(`<path id="${id}" d="${d}"/>`);
    const maxLen = rb * (b2 - b1) * D2R * 0.94;
    const txt = fit(l.t, maxLen, l.fs, l.fw);
    if (!txt) continue;
    s += `<text font-size="${l.fs}" font-weight="${l.fw}" fill="${l.fw === 400 ? C_TEXT2 : C_TEXT}"><textPath href="#${id}" xlink:href="#${id}" startOffset="50%" text-anchor="middle">${esc(txt)}</textPath></text>`;
  }
  return s;
}

function radialText(p, o, ctx, ri, ro, a1, a2) {
  const mid = normA((a1 + a2) / 2);
  const right = mid >= 0;
  const rot = right ? mid - 90 : mid + 90;
  const rm = (ri + ro) / 2;
  const [cx, cy] = pt(rm, (a1 + a2) / 2);
  const perp = 2 * ri * Math.sin((a2 - a1) * D2R / 2) * 0.86;
  const avail = ro - ri - 12;
  const fl = fanLines(p, o);
  let lines;
  const fs3 = Math.min(11, perp / (3 * 1.18));
  const fs2 = Math.min(10.5, perp / (2 * 1.18));
  const fs1 = Math.min(10.5, perp / 1.18);
  const yrs = fl.years;
  if (fl.first && fl.last && yrs && fs3 >= 8.5) lines = [[fl.first, fs3, 600], [fl.last, fs3, 700], [yrs, fs3 * 0.9, 400]];
  else if (fl.first && fl.last && !yrs && fs2 >= 8.5) lines = [[fl.first, fs2, 600], [fl.last, fs2, 700]];
  else if (yrs && fs2 >= 7) lines = [[fl.full, fs2, 600], [yrs, fs2 * 0.9, 400]];
  else if (fs1 >= 4.5) lines = [[fl.full, fs1, 600]];
  else return '';
  noteFs(ctx, lines[0][1]);
  const lhs = lines.map(l => l[1] * 1.18);
  const blockH = lhs.reduce((a, b) => a + b, 0);
  let y = -blockH / 2, s = '';
  lines.forEach(([str, fs, fw], i) => {
    const base = y + lhs[i] / 2 + fs * 0.35;
    y += lhs[i];
    const txt = fit(str, avail, fs, fw);
    if (txt) s += `<text x="0" y="${r1(base)}" text-anchor="middle" font-size="${r1(fs)}" font-weight="${fw}" fill="${fw === 400 ? C_TEXT2 : C_TEXT}">${esc(txt)}</text>`;
  });
  return `<g transform="translate(${r1(cx)},${r1(cy)}) rotate(${r1(rot)})">${s}</g>`;
}

// ---------- Beziehungsdiagramm ----------

/**
 * Richtung eines Schritts im Verwandtschaftsweg – aus den Daten statt aus der (übersetzten) Kantenbezeichnung:
 * -1 = leiblicher Elternteil (eine Ebene höher), 1 = leibliches Kind (tiefer), 0 = Partner, Stief-/Adoptiv-/Pflegebeziehung.
 */
function stepDir(fromId, toId) {
  if (St.parentFamilies(fromId).some(pf => St.isBloodRel(pf.rel) && (pf.father?.id === toId || pf.mother?.id === toId))) return -1;
  if (St.partnerFamilies(fromId).some(({ family }) => (S.kids.get(family.id) || []).some(r => r.child_id === toId && St.isBloodRel(r.relation)))) return 1;
  return 0;
}

function pillSvg(x, y, text) {
  const w = tw(text, 10.5, 600) + 16;
  return `<g transform="translate(${r1(x)},${r1(y)})"><rect x="${r1(-w / 2)}" y="-9.5" width="${r1(w)}" height="19" rx="9.5" fill="#ffffff" stroke="#d3c4b2" stroke-width="1"/><text y="3.8" text-anchor="middle" font-size="10.5" font-weight="600" fill="${C_TEXT2}">${esc(text)}</text></g>`;
}

function relationChart(o, ctx) {
  const pA = St.person(o.person), pB = St.person(o.person2);
  if (!pA || !pB) return null;
  const { w: W, h: H } = cardDims(o);
  if (pA.id === pB.id) {
    // Ausgangs- und Zielperson identisch: kein Weg nötig, nur die Karte
    return finish(ctx, o, cardSvg(pA, 0, 0, W, H, o, ctx, { root: true }), W, H, { title: t('Dieselbe Person'), subtitle: fullName(pA) });
  }
  const path = relationshipPath(pA.id, pB.id);
  const rel = relationship(pA.id, pB.id);
  if (!path) {
    const msg = t('Zwischen {a} und {b} wurde keine Verbindung gefunden.', { a: fullName(pA), b: fullName(pB) });
    const content = `<text x="${tw(msg, 14) / 2}" y="20" text-anchor="middle" font-size="14" fill="${C_TEXT2}">${esc(msg)}</text>`;
    return finish(ctx, o, content, tw(msg, 14), 30, { title: t('Nicht verwandt'), subtitle: `${fullName(pA)} · ${fullName(pB)}` });
  }
  const half = (W + 40) / 2;
  const nodes = [];
  let lvl = 0, x = 0;
  path.forEach((st, i) => {
    if (i > 0) {
      const dir = stepDir(path[i - 1].id, st.id);
      if (dir < 0) { lvl--; x += half; }
      else if (dir > 0) { lvl++; x += half; }
      else x += W + 96;
    }
    nodes.push({ id: st.id, edge: st.edge, lvl, x });
  });
  const minL = Math.min(...nodes.map(n => n.lvl));
  const maxL = Math.max(...nodes.map(n => n.lvl));
  const rowStep = H + 74;
  for (const n of nodes) n.y = (n.lvl - minL) * rowStep;
  let lines = '', pills = '', cards = '';
  for (let i = 1; i < nodes.length; i++) {
    const a = nodes[i - 1], b = nodes[i];
    if (a.lvl !== b.lvl) {
      const upward = b.lvl < a.lvl;
      const ay = upward ? a.y : a.y + H, by = upward ? b.y + H : b.y;
      const bus = (ay + by) / 2;
      lines += `<path d="${pathD([[a.x + W / 2, ay], [a.x + W / 2, bus], [b.x + W / 2, bus], [b.x + W / 2, by]], 9)}" fill="none" stroke="${C_LINE}" stroke-width="1.6"/>`;
      pills += pillSvg((a.x + b.x) / 2 + W / 2, bus, b.edge);
    } else {
      const yy = a.y + H / 2;
      lines += `<path d="M${r1(a.x + W)},${r1(yy)} H${r1(b.x)}" fill="none" stroke="${C_LINE}" stroke-width="1.8"/>`;
      pills += pillSvg((a.x + W + b.x) / 2, yy, b.edge);
    }
  }
  nodes.forEach((n, i) => {
    cards += cardSvg(St.person(n.id), n.x, n.y, W, H, o, ctx, { gen: Math.abs(n.lvl), root: i === 0 || i === nodes.length - 1 });
  });
  // Beschriftung von Start und Ziel
  const tag = (n, text) => {
    const above = !nodes.some(m => m !== n && m.lvl === n.lvl - 1 && Math.abs(m.x - n.x) < W);
    const ty = above ? n.y - 8 : n.y + H + 16;
    return `<text x="${r1(n.x + W / 2)}" y="${r1(ty)}" text-anchor="middle" font-size="10" font-weight="650" letter-spacing="0.6" fill="${C_FAINT}">${esc(text)}</text>`;
  };
  const first = nodes[0], last = nodes[nodes.length - 1];
  const tags = tag(first, upper(t('Ausgangsperson'))) + tag(last, upper(t('Zielperson')));
  const totalW = Math.max(...nodes.map(n => n.x)) + W;
  const totalH = (maxL - minL) * rowStep + H;
  const content = `<g transform="translate(0,22)">${lines}${cards}${pills}${tags}</g>`;
  const steps = path.length - 1;
  const distant = rel.kind === 'path' && !rel.named; // ohne eigenes Wort (Deutsch immer, tr/en z. B. ohne Bacanak/Dünür)
  const title = distant ? t('Entfernt verbunden') : rel.label || t('Beziehung');
  // Englisch: Bezeichnung mitten im Satz klein („… is Mehmet's grandmother“)
  const relWord = getLang() === 'en' ? String(rel.label || '').replace(/^\p{Lu}(?!\p{Lu})/u, c => c.toLowerCase()) : rel.label;
  const sub = rel.kind === 'self' ? fullName(pA)
    : distant ? tn(steps, '{b} und {a} sind über {n} Schritt verbunden', '{b} und {a} sind über {n} Schritte verbunden', { a: fullName(pA), b: fullName(pB) })
      : `${t('{b} ist {rel} von {a}', { a: fullName(pA), b: fullName(pB), rel: relWord })} · ${tn(steps, '{n} Schritt', '{n} Schritte')}`;
  return finish(ctx, o, content, totalW, totalH + 44, { title, subtitle: sub });
}

// ---------- Zeitleiste ----------

function timelineChart(o, ctx) {
  const now = new Date().getFullYear();
  const root = St.person(o.person);
  const m = o.tl === 'desc' ? St.descendants(o.person, o.gens) : St.ancestors(o.person, o.gens);
  const rows = [];
  let skipped = 0;
  for (const [id, gen] of [[o.person, 0], ...m]) {
    const p = St.person(id);
    if (!p || masked(p)) continue; // Balken und Position verrieten das Alter
    const by = St.birthYear(p), dy = St.deathYear(p);
    if (by == null && dy == null) { skipped++; continue; }
    const living = dy == null && St.isLiving(p);
    let s = by, e = dy, sEst = false, eEst = false, open = false;
    if (s == null) { s = e - 55; sEst = true; }
    if (e == null) {
      if (living) { e = now; open = true; } else { e = Math.min(s + 65, now); eEst = true; }
    }
    if (e < s) e = s;
    rows.push({ p, gen, s, e, sEst, eEst, open, by, dy });
  }
  const title = o.tl === 'desc'
    ? t('Zeitleiste: Nachkommen von {person}', { person: ofPerson(root) })
    : t('Zeitleiste: Vorfahren von {person}', { person: ofPerson(root) });
  if (!rows.length) {
    const msg = t('Keine Lebensdaten vorhanden – trage Geburts- oder Sterbedaten ein, um die Zeitleiste zu füllen.');
    return finish(ctx, o, `<text x="0" y="18" font-size="14" fill="${C_TEXT2}">${esc(msg)}</text>`, tw(msg, 14), 28, { title, subtitle: tn(skipped, '{n} Person ohne Lebensdaten', '{n} Personen ohne Lebensdaten') });
  }
  rows.sort((a, b) => a.gen - b.gen || a.s - b.s);
  let yMin = Math.min(...rows.map(r => r.s)), yMax = Math.max(...rows.map(r => r.e + (r.open ? 3 : 0)));
  yMin = Math.floor((yMin - 2) / 10) * 10;
  yMax = Math.ceil((yMax + 2) / 10) * 10;
  const span = Math.max(10, yMax - yMin);
  const pxy = Math.min(16, Math.max(3, 1300 / span));
  const X = yr => (yr - yMin) * pxy;
  const width = span * pxy;
  const rowH = 25, barH = 16, headH = 24, axisH = 26;
  let y = axisH + 6;
  let bars = '', heads = '', maxX = width;
  let lastGen = null;
  const fadeIds = new Set();
  noteFs(ctx, 11);
  for (const r of rows) {
    if (r.gen !== lastGen) {
      if (lastGen !== null) y += 10;
      lastGen = r.gen;
      const lab = upper(r.gen === 0 ? t('Hauptperson') : o.tl === 'desc' ? descName(r.gen) : ancName(r.gen));
      heads += `<text x="0" y="${r1(y + 18)}" font-size="10.5" font-weight="700" letter-spacing="0.7" fill="${C_FAINT}">${esc(lab)}</text>`;
      heads += `<path d="M${r1(tw(lab, 10.5, 700) + 12 + lab.length * 0.7)},${r1(y + 14)} H${r1(width)}" stroke="${C_GRID}" stroke-width="1"/>`;
      y += headH;
    }
    const key = colorKey(r.p, r.gen, o.color);
    const C = pal(key);
    const x1 = X(r.s), x2 = Math.max(X(r.e), x1 + 4);
    const by = y + (rowH - barH) / 2;
    let fill = C.b;
    if (r.eEst || r.sEst) {
      const fid = `tf-${r.eEst ? 'r' : 'l'}-${key}`;
      if (!fadeIds.has(fid)) {
        fadeIds.add(fid);
        ctx.defs.push(r.eEst
          ? `<linearGradient id="${fid}" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${C.b}"/><stop offset="0.55" stop-color="${C.b}"/><stop offset="1" stop-color="${C.b}" stop-opacity="0"/></linearGradient>`
          : `<linearGradient id="${fid}" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${C.b}" stop-opacity="0"/><stop offset="0.45" stop-color="${C.b}"/><stop offset="1" stop-color="${C.b}"/></linearGradient>`);
      }
      fill = `url(#${fid})`;
    }
    const solid = !r.eEst && !r.sEst;
    bars += `<rect x="${r1(x1)}" y="${r1(by)}" width="${r1(x2 - x1)}" height="${barH}" rx="5" fill="${fill}"${solid ? ` stroke="${C.s}" stroke-width="1"` : ''}/>`;
    if (r.eEst) bars += `<path d="M${r1(x1 + 5)},${r1(by)} H${r1(x2 - (x2 - x1) * 0.4)} M${r1(x1 + 5)},${r1(by + barH)} H${r1(x2 - (x2 - x1) * 0.4)} M${r1(x1)},${r1(by + 5)} V${r1(by + barH - 5)}" stroke="${C.s}" stroke-width="1" stroke-opacity="0.6" fill="none"/>`;
    if (r.sEst) bars += `<path d="M${r1(x1 + (x2 - x1) * 0.45)},${r1(by)} H${r1(x2 - 5)} M${r1(x1 + (x2 - x1) * 0.45)},${r1(by + barH)} H${r1(x2 - 5)} M${r1(x2)},${r1(by + 5)} V${r1(by + barH - 5)}" stroke="${C.s}" stroke-width="1" stroke-opacity="0.6" fill="none"/>`;
    if (r.open) bars += `<path d="M${r1(x2 - 1)},${r1(by - 2)} L${r1(x2 + 8)},${r1(by + barH / 2)} L${r1(x2 - 1)},${r1(by + barH + 2)} Z" fill="${C.s}"/>`;
    const yrs = o.dates ? ` (${r.by ?? '?'}–${r.dy ?? (r.open ? '' : '?')})` : '';
    const label = fullName(r.p) + yrs;
    const lw = tw(label, 11, 500);
    const ty = r1(by + barH / 2 + 4);
    if (lw + 14 <= x2 - x1 - (r.eEst || r.sEst ? (x2 - x1) * 0.3 : 0)) {
      const tx = r.sEst ? x2 - 7 : x1 + 7;
      bars += `<text x="${r1(tx)}" y="${ty}" font-size="11" font-weight="500" fill="${C_TEXT}"${r.sEst ? ' text-anchor="end"' : ''}>${esc(label)}</text>`;
    } else if (x2 + 12 + lw <= width + 260 || x1 - 8 - lw < 0) {
      const tx = x2 + (r.open ? 13 : 7);
      bars += `<text x="${r1(tx)}" y="${ty}" font-size="11" font-weight="500" fill="${C_TEXT}">${esc(label)}</text>`;
      maxX = Math.max(maxX, tx + lw + 4);
    } else {
      bars += `<text x="${r1(x1 - 7)}" y="${ty}" text-anchor="end" font-size="11" font-weight="500" fill="${C_TEXT}">${esc(label)}</text>`;
    }
    y += rowH;
  }
  const bottom = y + 6;
  // Achse + Raster
  const steps = [5, 10, 20, 25, 50, 100, 200];
  const step = steps.find(s => s * pxy >= 46) || 200;
  let grid = '';
  for (let yr = Math.ceil(yMin / step) * step; yr <= yMax; yr += step) {
    const gx = r1(X(yr));
    grid += `<path d="M${gx},${axisH - 4} V${r1(bottom)}" stroke="${C_GRID}" stroke-width="1"/>`;
    grid += `<text x="${gx}" y="${axisH - 10}" text-anchor="middle" font-size="10.5" fill="${C_FAINT}">${yr}</text>`;
    grid += `<text x="${gx}" y="${r1(bottom + 16)}" text-anchor="middle" font-size="10.5" fill="${C_FAINT}">${yr}</text>`;
  }
  grid += `<path d="M0,${axisH - 4} H${r1(width)} M0,${r1(bottom)} H${r1(width)}" stroke="${C_AXIS}" stroke-width="1"/>`;
  if (now >= yMin && now <= yMax) {
    const nx = r1(X(now));
    grid += `<path d="M${nx},${axisH - 4} V${r1(bottom)}" stroke="${C_TODAY}" stroke-width="1.2" stroke-dasharray="4 3" stroke-opacity="0.75"/>`;
    grid += `<text x="${nx}" y="${r1(bottom + 30)}" text-anchor="middle" font-size="10" font-weight="650" fill="${C_TODAY}">${esc(t('Heute'))}</text>`;
  }
  // Fußnote links, Legende rechtsbündig – bei schmaler Zeitleiste untereinander statt übereinander
  const legTxt = t('Verblassende Balken: Geburt bzw. Tod unbekannt · Pfeil: lebt');
  const footTxt = skipped ? tn(skipped, '{n} Person ohne Lebensdaten nicht dargestellt.', '{n} Personen ohne Lebensdaten nicht dargestellt.') : '';
  const legW = tw(legTxt, 10.5), footW = footTxt ? tw(footTxt, 10.5) : 0;
  const legX = Math.max(width, legW);
  const twoLines = !!footTxt && footW + 16 > legX - legW;
  const legY = bottom + (twoLines ? 64 : 48);
  const foot = footTxt ? `<text x="0" y="${r1(bottom + 48)}" font-size="10.5" fill="${C_FAINT}">${esc(footTxt)}</text>` : '';
  const legend = `<text x="${r1(legX)}" y="${r1(legY)}" text-anchor="end" font-size="10.5" fill="${C_FAINT}">${esc(legTxt)}</text>`;
  const content = grid + heads + bars + foot + legend;
  const count = rows.length;
  return finish(ctx, o, content, Math.max(maxX, legX, footW), legY + 6, {
    title,
    subtitle: `${tn(count, '{n} Person', '{n} Personen')} · ${yMin}–${yMax}`,
  });
}

// ---------- Diagramm erzeugen ----------

/** Baut das Diagramm-SVG. img(url) liefert die href für Fotos (oder null → Silhouette). */
export function buildChart(o, img = u => u) {
  const ctx = newCtx(img);
  let res;
  if (!St.person(o.person)) return null;
  if (o.type === 'fan') res = fanChart(o, ctx);
  else if (o.type === 'relation') res = relationChart(o, ctx);
  else if (o.type === 'timeline') res = timelineChart(o, ctx);
  else res = treeChart(o, ctx);
  if (res) { res.urls = [...ctx.urls]; res.fs = Number.isFinite(ctx.fs) ? ctx.fs : 12; }
  return res;
}

const dataUrlCache = new Map();
async function toDataUrl(url) {
  if (dataUrlCache.has(url)) return dataUrlCache.get(url);
  let v = null;
  try {
    const res = await St.fetchMedia(url);
    if (res.ok) {
      const blob = await res.blob();
      if ((blob.type || '').startsWith('image/')) {
        v = await new Promise((resolve, reject) => {
          const fr = new FileReader();
          fr.onload = () => resolve(fr.result);
          fr.onerror = reject;
          fr.readAsDataURL(blob);
        });
      }
    }
  } catch { v = null; }
  dataUrlCache.set(url, v);
  return v;
}

/** Export-Variante: Fotos als data-URLs eingebettet, damit SVG/PNG/Druck eigenständig sind. */
export async function buildExport(o) {
  const build = img => {
    privateIds = new Set();
    try { const r = buildChart(o, img); return r && { ...r, hidden: privateIds.size }; } finally { privateIds = null; }
  };
  const first = build();
  if (!first) return null;
  await Promise.all(first.urls.map(toDataUrl));
  const res = build(u => dataUrlCache.get(u) || null);
  res.svg = `<?xml version="1.0" encoding="UTF-8"?>\n${res.svg}`;
  return res;
}

export async function svgToPngBlob(svg, w, h, scale = 2) {
  const maxDim = 16384, maxArea = 140e6;
  scale = Math.min(scale, maxDim / w, maxDim / h, Math.sqrt(maxArea / (w * h)));
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    img.decoding = 'sync';
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * scale));
    c.height = Math.max(1, Math.round(h * scale));
    const g = c.getContext('2d');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise(resolve => c.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error(t('PNG konnte nicht erzeugt werden (Diagramm zu groß?)'));
    return { blob, scale };
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ---------- Optionen (URL) ----------

const clampInt = (v, lo, hi, d) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

function defaultPerson2(person) {
  const sp = St.startPerson();
  return sp && sp.id !== person ? sp.id : null;
}

function readOpts(q) {
  const type = TYPE[q.get('type')] ? q.get('type') : 'pedigree';
  const T = TYPE[type];
  const person = St.person(q.get('person')) ? q.get('person') : St.currentPerson()?.id || null;
  const o = {
    type,
    person,
    person2: St.person(q.get('person2')) ? q.get('person2') : null,
    gens: T.gens ? clampInt(q.get('gens'), T.gens[0], T.gens[1], T.gens[2]) : 4,
    down: clampInt(q.get('down'), 0, 8, 2),
    orient: ['h', 'v'].includes(q.get('orient')) ? q.get('orient') : T.orient || 'v',
    angle: [180, 270, 360].includes(+q.get('angle')) ? +q.get('angle') : 270,
    tl: q.get('tl') === 'desc' ? 'desc' : 'anc',
    dates: q.get('dates') !== '0',
    places: q.get('places') === '1',
    photos: q.get('photos') !== '0',
    color: ['gender', 'gen', 'mono'].includes(q.get('color')) ? q.get('color') : T.color || 'gender',
    title: q.get('title') !== '0',
  };
  if (type === 'relation' && !o.person2 && !q.has('person2')) o.person2 = defaultPerson2(person);
  return o;
}

function queryOf(o) {
  const T = TYPE[o.type];
  const q = new URLSearchParams();
  q.set('type', o.type);
  if (o.person) q.set('person', o.person);
  if (T.opts.includes('person2') && o.person2) q.set('person2', o.person2);
  if (T.opts.includes('gens')) q.set('gens', o.gens);
  if (T.opts.includes('down')) q.set('down', o.down);
  if (T.opts.includes('orient')) q.set('orient', o.orient);
  if (T.opts.includes('angle')) q.set('angle', o.angle);
  if (T.opts.includes('tl')) q.set('tl', o.tl);
  q.set('dates', o.dates ? 1 : 0);
  if (T.opts.includes('places')) q.set('places', o.places ? 1 : 0);
  if (T.opts.includes('photos')) q.set('photos', o.photos ? 1 : 0);
  q.set('color', o.color);
  q.set('title', o.title ? 1 : 0);
  return q.toString();
}

// ---------- Ansicht ----------

let V = null;
let lastView = null; // {key, t} – Zoom/Position bei Rückkehr wiederherstellen

function teardown() {
  if (!V) return;
  lastView = { key: queryOf(V.o), t: V.pz.get() };
  V.pz.destroy();
  V.offs.forEach(fn => fn());
  V = null;
}

function personBtn(p, which, title) {
  return `<button class="ch-person" data-pick="${which}" title="${esc(title)}">
    ${p ? avatar(p, 30) : `<span class="ch-person-empty">${icon('user', 18)}</span>`}
    <span class="ch-person-text"><b>${esc(p ? St.fullName(p) : t('Person wählen …'))}</b>${p ? `<small>${esc(St.lifespan(p) || t('Keine Daten'))}</small>` : ''}</span>
    <span class="ch-person-chg">${esc(t('Ändern'))}</span>
  </button>`;
}

// Beschriftungen (l) kommen bereits übersetzt und escaped
const seg = (key, cur, items) => `<div class="seg ch-seg">${items.map(([v, l]) => `<button type="button" data-set="${key}" data-val="${v}" class="${String(cur) === String(v) ? 'on' : ''}">${l}</button>`).join('')}</div>`;
const genSel = (key, lo, hi, cur) => `<select data-num="${key}">${Array.from({ length: hi - lo + 1 }, (_, i) => lo + i).map(n => `<option value="${n}"${n === cur ? ' selected' : ''}>${n}</option>`).join('')}</select>`;
const chk = (key, on, label, dis = false) => `<label class="check ch-check${dis ? ' dis' : ''}"><input type="checkbox" data-bool="${key}"${on ? ' checked' : ''}${dis ? ' disabled' : ''}> ${esc(label)}</label>`;

function panelHtml(o) {
  const T = TYPE[o.type];
  const has = k => T.opts.includes(k);
  const p = St.person(o.person), p2 = St.person(o.person2);
  return `
    <div class="ch-sec">
      <h2>${esc(t('Diagrammtyp'))}</h2>
      <div class="ch-types">${TYPES.map(x => `<button class="ch-type${x.id === o.type ? ' on' : ''}" data-type="${x.id}" title="${esc(t(x.label))}">${typeIcon(x.id)}<span>${esc(t(x.short))}</span></button>`).join('')}</div>
    </div>
    <div class="ch-sec">
      <h2>${has('person2') ? esc(t('Ausgangsperson')) : esc(t('Person'))}</h2>
      ${personBtn(p, 'person', t('Person ändern'))}
      ${has('person2') ? `<h2 class="ch-h4b">${esc(t('Zielperson'))}</h2>${personBtn(p2, 'person2', t('Zweite Person ändern'))}
        ${p && p2 ? `<button class="btn small ghost ch-swap" data-act="swap">⇅ ${esc(t('Personen tauschen'))}</button>` : ''}` : ''}
    </div>
    <div class="ch-sec"${['gens', 'down', 'orient', 'angle', 'tl'].some(has) ? '' : ' hidden'}>
      <h2>${esc(t('Aufbau'))}</h2>
      ${has('gens') ? `<div class="ch-row"><span>${o.type === 'hourglass' ? esc(t('Vorfahren (Gen.)')) : esc(t('Generationen'))}</span>${genSel('gens', T.gens[0], T.gens[1], o.gens)}</div>` : ''}
      ${has('down') ? `<div class="ch-row"><span>${esc(t('Nachkommen (Gen.)'))}</span>${genSel('down', 0, 8, o.down)}</div>` : ''}
      ${has('orient') ? `<div class="ch-row col"><span>${esc(t('Ausrichtung'))}</span>${seg('orient', o.orient, [['h', esc(t('Horizontal'))], ['v', esc(t('Vertikal'))]])}</div>` : ''}
      ${has('angle') ? `<div class="ch-row col"><span>${esc(t('Fächerwinkel'))}</span>${seg('angle', o.angle, [[180, '180°'], [270, '270°'], [360, '360°']])}</div>` : ''}
      ${has('tl') ? `<div class="ch-row col"><span>${esc(t('Personen'))}</span>${seg('tl', o.tl, [['anc', esc(t('Vorfahren'))], ['desc', esc(t('Nachkommen'))]])}</div>` : ''}
    </div>
    <div class="ch-sec">
      <h2>${esc(t('Anzeigen'))}</h2>
      ${chk('dates', o.dates, o.type === 'fan' || o.type === 'timeline' ? t('Lebensjahre') : t('Lebensdaten'))}
      ${has('places') ? chk('places', o.places, t('Orte'), !o.dates) : ''}
      ${has('photos') ? chk('photos', o.photos, o.type === 'fan' ? t('Foto in der Mitte') : t('Fotos')) : ''}
      ${chk('title', o.title, t('Titel'))}
    </div>
    <div class="ch-sec">
      <h2>${esc(t('Farben'))}</h2>
      ${seg('color', o.color, [['gender', esc(t('Geschlecht'))], ['gen', esc(t('Generation'))], ['mono', esc(t('Einfarbig'))]])}
    </div>`;
}

function renderPanel() {
  const box = V.el.querySelector('.ch-opts');
  const top = box.scrollTop;
  box.innerHTML = panelHtml(V.o);
  box.scrollTop = top;
}

function setMsg(html) {
  const m = V.el.querySelector('.ch-msg');
  m.hidden = !html;
  m.innerHTML = html || '';
}

function renderChart({ refit = true } = {}) {
  const o = V.o;
  const paper = V.el.querySelector('.ch-paper');
  const T = TYPE[o.type];
  let res = null;
  if (!St.person(o.person)) {
    setMsg(`<h2>${esc(t('Keine Person gewählt'))}</h2><p>${esc(t('Bitte eine Person für das {chart} wählen.', { chart: t(T.label) }))}</p><button class="btn primary" data-pick="person">${esc(t('Person wählen'))}</button>`);
  } else if (o.type === 'relation' && !St.person(o.person2)) {
    setMsg(`<h2>${esc(t('Zweite Person wählen'))}</h2><p>${esc(t('Das Beziehungsdiagramm zeigt den Weg zwischen zwei Personen.'))}</p><button class="btn primary" data-pick="person2">${esc(t('Zielperson wählen'))}</button>`);
  } else {
    try { res = buildChart(o); } catch (e) { console.error(e); setMsg(`<h2>${esc(t('Diagramm konnte nicht erstellt werden'))}</h2><p>${esc(e.message)}</p>`); }
    if (res) setMsg('');
  }
  V.res = res;
  V.el.querySelectorAll('[data-exp]').forEach(b => { b.disabled = !res; });
  if (!res) { paper.innerHTML = ''; paper.hidden = true; return; }
  paper.hidden = false;
  paper.style.width = `${res.w}px`;
  paper.style.height = `${res.h}px`;
  paper.innerHTML = res.svg;
  const key = queryOf(o);
  if (lastView && lastView.key === key) { V.pz.set(lastView.t); lastView = null; return; }
  if (refit) fitChart(false);
}

function fitChart(anim = true) {
  if (!V?.res) return;
  V.pz.fit({ x: 0, y: 0, w: V.res.w, h: V.res.h }, { pad: 28, maxK: 1, anim });
}

function writeUrl() {
  const h = `#/charts?${queryOf(V.o)}`;
  if (location.hash !== h) history.replaceState(history.state, '', h);
}

function update(patch, { refit = true } = {}) {
  Object.assign(V.o, patch);
  writeUrl();
  renderPanel();
  renderChart({ refit });
}

function fileBase() {
  const T = TYPE[V.o.type];
  const p = St.person(V.o.person);
  return `${t(T.label)} – ${p?.is_private ? t('Private Person') : St.fullName(p)}`.replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim();
}

async function doExport(kind, btn) {
  if (!V?.res) return;
  const o = { ...V.o };
  const base = fileBase();
  const paper = kind === 'print' ? await choosePaper(V.res) : null;
  if (kind === 'print' && (!paper || !V)) return;
  const btns = V.el.querySelectorAll('[data-exp]');
  btns.forEach(b => { b.disabled = true; });
  btn?.classList.add('busy');
  try {
    const res = await buildExport(o);
    if (!res) return;
    if (kind === 'svg') {
      download(`${base}.svg`, new Blob([res.svg], { type: 'image/svg+xml;charset=utf-8' }));
      toast(t('SVG exportiert'), 'ok');
    } else if (kind === 'png') {
      const { blob, scale } = await svgToPngBlob(res.svg, res.w, res.h, 2);
      download(`${base}.png`, blob);
      toast(scale < 2 ? t('PNG exportiert (verkleinert auf {pct})', { pct: pct(scale) }) : t('PNG exportiert'), 'ok');
    } else if (kind === 'print') {
      printSvg(res, base, paper);
    }
    if (res.hidden) toast(tn(res.hidden, '{n} private Person steht ohne Namen und Daten im Diagramm.', '{n} private Personen stehen ohne Namen und Daten im Diagramm.'), 'info', 6000);
  } catch (e) {
    errorToast(e);
  } finally {
    btn?.classList.remove('busy');
    if (V) V.el.querySelectorAll('[data-exp]').forEach(b => { b.disabled = !V.res; });
  }
}

const PAPER = { A4: [210, 297], A3: [297, 420], A2: [420, 594], A1: [594, 841] }; // mm im Hochformat
const PRINT_MARGIN = 10; // mm
const MIN_PT = 6; // darunter ist ein gedruckter Name kaum noch zu lesen
const isWide = res => res.w > res.h * 1.05;
/** Schriftgröße der kleinsten Namen in Punkt, wenn das Diagramm auf ein Blatt eingepasst gedruckt wird. */
export function printPt(res, paper) {
  const [short, long] = PAPER[paper].map(x => x - 2 * PRINT_MARGIN);
  const mm = isWide(res) ? Math.min(long / res.w, short / res.h) : Math.min(short / res.w, long / res.h); // je Diagrammeinheit
  return res.fs * mm * 72 / 25.4;
}

let lastPaper = 'A4'; // zuletzt gewählt (bis zum Neuladen)
/** Papiergröße wählen; warnt, wenn die Namen gedruckt zu klein würden. Liefert die Größe oder null (abgebrochen). */
function choosePaper(res) {
  const readable = Object.keys(PAPER).find(p => printPt(res, p) >= MIN_PT);
  const note = p => {
    const pt = printPt(res, p), n = fmtNum(Math.max(0.1, Math.round(pt * 10) / 10));
    if (pt >= MIN_PT) return `<p class="small muted">${esc(t('Die Namen werden etwa {n} Punkt groß.', { n }))}</p>`;
    const rat = readable ? t('Lesbar ab {papier}.', { papier: readable })
      : t('Auch A1 ist dafür zu klein – zeige weniger Generationen oder speichere das Diagramm als Datei.');
    return `<p class="small ch-print-warn">${icon('print', 15)}<span>${esc(t('Auf {papier} werden die kleinsten Namen nur etwa {n} Punkt groß – das ist kaum lesbar.', { papier: p, n }))} ${esc(rat)}</span></p>`;
  };
  return new Promise(resolve => {
    let paper = null;
    const m = modal({
      title: t('Diagramm drucken'), width: 460,
      body: `<div class="field"><span>${esc(t('Papiergröße'))}</span><div class="seg ch-seg" role="group" aria-label="${esc(t('Papiergröße'))}">${Object.keys(PAPER).map(p => `<button type="button" data-paper="${p}" class="${p === lastPaper ? 'on' : ''}">${p}</button>`).join('')}</div></div>
        <div class="ch-print-note" role="status">${note(lastPaper)}</div>
        <p class="small muted">${esc(t('Stelle im Druckfenster dieselbe Papiergröße ein. Für große Blätter „Als PDF sichern“ wählen und die Datei in einem Copyshop drucken lassen.'))}</p>`,
      buttons: [
        { label: t('Abbrechen') },
        { label: t('Drucken'), primary: true, onClick: () => { paper = lastPaper; } },
      ],
      onClose: () => resolve(paper),
    });
    m.body.addEventListener('click', e => {
      const b = e.target.closest('[data-paper]');
      if (!b) return;
      lastPaper = b.dataset.paper;
      segSelect(b);
      $('.ch-print-note', m.body).innerHTML = note(lastPaper);
    });
  });
}

/** Druckt nur das Diagramm über einen unsichtbaren iframe. */
function printSvg(res, title, paper = 'A4') {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none';
  const svg = res.svg.replace(/^<\?xml[^>]*>\s*/, '');
  const [short, long] = PAPER[paper]; // Maße statt Namen: CSS kennt A2 und A1 nicht, der Browser verwirft sonst Größe und Ausrichtung
  frame.srcdoc = `<!doctype html><html lang="${getLang()}"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
    @page { size: ${isWide(res) ? `${long}mm ${short}mm` : `${short}mm ${long}mm`}; margin: ${PRINT_MARGIN}mm; }
    html, body { margin: 0; padding: 0; background: #fff; }
    svg { display: block; width: 100%; height: auto; max-height: 100vh; }
  </style></head><body>${svg}</body></html>`;
  let done = false;
  const cleanup = () => { if (done) return; done = true; setTimeout(() => frame.remove(), 500); };
  frame.onload = async () => {
    const w = frame.contentWindow;
    try {
      // SVG-<image>-Elemente (data-URLs) kurz dekodieren lassen, sonst fehlen Fotos im Ausdruck
      await new Promise(r => setTimeout(r, 250));
      w.addEventListener('afterprint', cleanup);
      w.focus();
      w.print();
    } catch (e) { errorToast(e); }
    setTimeout(cleanup, 60000);
  };
  document.body.append(frame);
}

async function pick(which) {
  // Beziehungsdiagramm: die jeweils andere Person nicht erneut anbieten
  const other = V.o.type === 'relation' ? (which === 'person2' ? V.o.person : V.o.person2) : null;
  const choice = await pickPerson({ title: which === 'person2' ? t('Zielperson wählen') : t('Person wählen'), allowNew: false, exclude: [other].filter(Boolean) });
  if (!choice?.id || !V) return;
  update({ [which]: choice.id });
}

function render(el, route) {
  teardown();
  if (!S.data.persons.length) {
    el.innerHTML = emptyState(t('Noch keine Personen'), t('Lege zuerst Personen an, um Diagramme zu erstellen.'));
    return;
  }
  const o = readOpts(route.query);
  el.innerHTML = `<div class="ch-wrap">
    <aside class="ch-opts" data-keep-scroll="chart-opts"></aside>
    <section class="ch-main">
      <div class="ch-bar">
        <button class="btn small ch-opts-btn" data-act="opts" title="${esc(t('Diagrammtyp, Person und Optionen'))}">${icon('settings', 14)}<span>${esc(t('Optionen'))}</span></button>
        <div class="seg zoom-seg" role="group" aria-label="${esc(t('Zoom'))}">
          <button data-act="out" title="${esc(t('Verkleinern'))}">${icon('zoomout', 16)}</button>
          <button data-act="reset" class="zoom-val" title="${esc(t('Originalgröße (100 %)'))}">${esc(pct(1))}</button>
          <button data-act="in" title="${esc(t('Vergrößern'))}">${icon('zoomin', 16)}</button>
        </div>
        <button class="btn small" data-act="fit" title="${esc(t('Diagramm einpassen'))}">${icon('fit', 14)}<span>${esc(t('Einpassen'))}</span></button>
        <span class="ch-hint">${esc(t('Ziehen: verschieben · Mausrad/Pinch: zoomen'))}</span>
        <span class="ch-spacer"></span>
        <span class="ch-exp-label">${esc(t('Exportieren'))}</span>
        <button class="btn small" data-exp="svg" title="${esc(t('Als SVG-Vektorgrafik speichern'))}">${icon('download', 14)}<span>SVG</span></button>
        <button class="btn small" data-exp="png" title="${esc(t('Als PNG-Bild (2×) speichern'))}">${icon('media', 14)}<span>PNG</span><span class="exp-short">${esc(t('Als Bild'))}</span></button>
        <button class="btn small" data-exp="print" title="${esc(t('Nur das Diagramm drucken'))}">${icon('print', 14)}<span>${esc(t('Drucken'))}</span></button>
      </div>
      <div class="ch-viewport" tabindex="0" aria-label="${esc(t('Diagramm'))}">
        <div class="ch-stage"><div class="ch-paper"></div></div>
        <div class="ch-msg" hidden></div>
      </div>
    </section>
  </div>`;
  const vp = el.querySelector('.ch-viewport');
  const zv = el.querySelector('.zoom-val');
  const pz = panZoom(vp, el.querySelector('.ch-stage'), { min: 0.02, max: 4, onChange: tf => { zv.textContent = pct(tf.k); } });
  V = { el, o, pz, res: null, offs: [] };
  renderPanel();
  renderChart();
  writeUrl();

  const acts = {
    in: () => pz.zoomBy(1.25),
    out: () => pz.zoomBy(0.8),
    reset: () => { const t = pz.get(); const { w, h } = pz.size(); pz.centerOn((w / 2 - t.x) / t.k, (h / 2 - t.y) / t.k, 1, true); },
    fit: () => fitChart(true),
    swap: () => update({ person: V.o.person2, person2: V.o.person }),
    // Handy: Optionen als ausklappbarer Bereich über dem Diagramm
    opts: () => {
      const w = el.querySelector('.ch-wrap');
      // Fenster direkt unter der Leiste (ihre Höhe hängt von Schrift und Knopfgrößen ab)
      w.style.setProperty('--ch-bar-h', `${el.querySelector('.ch-bar').offsetHeight}px`);
      w.classList.toggle('opts-open');
    },
  };
  // Delegierte Handler am Wrapper, der bei jedem Rendern ersetzt wird – nicht am bleibenden #view,
  // sonst sammeln sich bei jedem Besuch weitere Handler an (doppelte Exporte, fremde Personenwahl).
  const wrap = el.querySelector('.ch-wrap');
  // Fotos, die sich nicht laden lassen (ui.js merkt sie sich): gesammelt noch einmal zeichnen, dann mit Silhouette
  let neu = 0;
  wrap.addEventListener('error', () => { neu ||= setTimeout(() => { neu = 0; if (V?.el === el && wrap.isConnected) renderChart({ refit: false }); }, 150); }, true);
  wrap.addEventListener('click', e => {
    const a = e.target.closest('[data-act]');
    if (a) { acts[a.dataset.act]?.(); return; }
    const ex = e.target.closest('[data-exp]');
    if (ex) { doExport(ex.dataset.exp, ex); return; }
    const pk = e.target.closest('[data-pick]');
    if (pk) { pick(pk.dataset.pick); return; }
    const ty = e.target.closest('[data-type]');
    if (ty) {
      const T = TYPE[ty.dataset.type];
      if (T.id === V.o.type) return;
      const patch = { type: T.id, gens: T.gens ? T.gens[2] : V.o.gens, orient: T.orient || 'v' };
      if (T.id === 'fan' && V.o.color === 'gender') patch.color = 'gen';
      if (T.id === 'relation' && !V.o.person2) patch.person2 = defaultPerson2(V.o.person);
      update(patch);
      return;
    }
    const st = e.target.closest('[data-set]');
    if (st) {
      const k = st.dataset.set;
      const v = k === 'angle' ? +st.dataset.val : st.dataset.val;
      if (V.o[k] !== v) update({ [k]: v }, { refit: k !== 'color' });
    }
  });
  wrap.addEventListener('change', e => {
    const n = e.target.closest('[data-num]');
    if (n) { update({ [n.dataset.num]: +n.value }); return; }
    const b = e.target.closest('[data-bool]');
    if (b) update({ [b.dataset.bool]: b.checked });
  });
  vp.addEventListener('keydown', e => {
    const k = { '+': 'in', '=': 'in', '-': 'out', '0': 'fit' }[e.key];
    if (k) { e.preventDefault(); acts[k](); }
  });
  vp.addEventListener('dblclick', e => { if (!e.target.closest('button')) fitChart(true); });
  return teardown;
}

function onChange() {
  if (!V || !V.el.isConnected) return false;
  const o = V.o;
  if (!St.person(o.person)) o.person = St.currentPerson()?.id || null;
  if (o.person2 && !St.person(o.person2)) o.person2 = null;
  writeUrl();
  renderPanel();
  const t = V.pz.get();
  renderChart({ refit: false });
  V.pz.set(t);
  return true;
}

export default { title: N_('Diagramme'), inspector: false, render, onChange };
