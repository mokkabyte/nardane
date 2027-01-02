// UI-Bausteine: Escaping, Personenkarten, Dialoge, Personenauswahl, Ortsfeld, Toasts.
import * as St from './store.js';
import { S } from './store.js';
import { GENDERS, NAME_TYPES, typeLabel } from './types.js';
import { t, tn, getLang, locale, fmtNum } from './i18n.js';
import { fmtDate, fmtDateLong, normalizeDate, parseDate, dateIssue } from './dates.js';
import { trCase } from './tr-grammar.js';
import { QUELLTEXT } from './marke.js';

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function debounce(fn, ms = 400) {
  let t;
  const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  d.flush = (...a) => { clearTimeout(t); fn(...a); };
  return d;
}

export const genderClass = p => (p?.gender === 'M' ? 'male' : p?.gender === 'F' ? 'female' : 'unknown');
export const genderSymbol = g => (g === 'M' ? '♂' : g === 'F' ? '♀' : '⚲');
export const genderLabel = g => t(GENDERS[g] || GENDERS.U);

// ---------- Icons (Linien-Icons, 20×20) ----------

const ICON_PATHS = {
  home: 'M3 9.5 10 3l7 6.5V17a1 1 0 0 1-1 1h-4v-5H8v5H4a1 1 0 0 1-1-1z',
  family: 'M6 7a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zm8 0a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM2 13c0-2.5 1.8-4 4-4s4 1.5 4 4m0 0c0-2.5 1.8-4 4-4s4 1.5 4 4M10 13v5m-3 0h6',
  tree: 'M10 2v4M4 10h12M4 10v3M16 10v3M10 6v4M7 2h6v4H7zM1 13h6v4H1zM13 13h6v4h-6z',
  persons: 'M7 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm-5 8c0-3 2.2-5 5-5s5 2 5 5M13 4.5a2.5 2.5 0 1 1 0 5M15 12c2 .5 3 2.2 3 5',
  families: 'M10 17s-7-4.3-7-9a4 4 0 0 1 7-2.6A4 4 0 0 1 17 8c0 4.7-7 9-7 9z',
  events: 'M3 5h14v12H3zM3 9h14M7 3v4M13 3v4',
  places: 'M10 18s6-5.6 6-10a6 6 0 0 0-12 0c0 4.4 6 10 6 10zm0-8a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  media: 'M2 4h16v12H2zM2 13l4-4 3 3 3-3 6 5M13 8a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
  sources: 'M4 2h9l3 3v13H4zM13 2v3h3M7 9h6M7 12h6M7 15h4',
  todos: 'M4 5l1.5 1.5L8 4M4 10l1.5 1.5L8 9M4 15l1.5 1.5L8 14M10 5h7M10 10h7M10 15h7',
  charts: 'M10 2a8 8 0 1 0 8 8h-8zM12 1v7h7a7 7 0 0 0-7-7z',
  reports: 'M5 2h10v16H5zM8 6h4M8 9h4M8 12h4',
  stats: 'M3 17V9M8 17V4M13 17v-6M18 17V7',
  kinship: 'M5 6a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm10 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM5 6v4a3 3 0 0 0 3 3h4a3 3 0 0 1 3 3',
  check: 'M10 2l7 3v5c0 4-3 7-7 8-4-1-7-4-7-8V5zM7 10l2 2 4-4',
  settings: 'M10 13a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM10 1v3m0 12v3M1 10h3m12 0h3M3.6 3.6l2.1 2.1m8.6 8.6 2.1 2.1M3.6 16.4l2.1-2.1m8.6-8.6 2.1-2.1',
  search: 'M8.5 15a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM13.5 13.5 18 18',
  plus: 'M10 4v12M4 10h12',
  back: 'M12 4l-6 6 6 6',
  forward: 'M8 4l6 6-6 6',
  sidebar: 'M2 3h16v14H2zM13 3v14',
  close: 'M5 5l10 10M15 5 5 15',
  trash: 'M4 6h12M8 6V4h4v2M5 6l1 11h8l1-11',
  edit: 'M13 3l4 4-9 9H4v-4z',
  star: 'M10 2l2.4 5 5.6.8-4 3.9.9 5.5-4.9-2.6-5 2.6 1-5.5-4-3.9 5.5-.8z',
  link: 'M8 12l4-4M7 9 5 11a2.8 2.8 0 0 0 4 4l2-2M13 11l2-2a2.8 2.8 0 0 0-4-4L9 7',
  upload: 'M10 13V3M6 7l4-4 4 4M3 13v4h14v-4',
  download: 'M10 3v10M6 9l4 4 4-4M3 13v4h14v-4',
  print: 'M5 7V2h10v5M5 14H2V7h16v7h-3M5 11h10v7H5z',
  camera: 'M2 6h4l1.5-2.5h5L14 6h4v10.5H2zM10 14a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4z',
  zoomin: 'M8.5 15a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM13.5 13.5 18 18M6 8.5h5M8.5 6v5',
  zoomout: 'M8.5 15a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM13.5 13.5 18 18M6 8.5h5',
  fit: 'M2 7V2h5M13 2h5v5M18 13v5h-5M7 18H2v-5',
  user: 'M10 9a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 18c0-4 3-6.5 7-6.5s7 2.5 7 6.5',
  heart: 'M10 17s-7-4.3-7-9a4 4 0 0 1 7-2.6A4 4 0 0 1 17 8c0 4.7-7 9-7 9z',
  map: 'M1 4l6-2 6 2 6-2v14l-6 2-6-2-6 2zM7 2v14M13 4v14',
  logout: 'M8 3H3v14h5M13 6l4 4-4 4M17 10H7',
  book: 'M3 3h5a2 2 0 0 1 2 2v12a2 2 0 0 0-2-2H3zM17 3h-5a2 2 0 0 0-2 2v12a2 2 0 0 1 2-2h5z',
  users: 'M7 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm-5 8c0-3 2.2-5 5-5s5 2 5 5M14 8.5l1.5 1.5 3-3M13.5 17c0-1.6-.4-2.9-1.2-3.9',
  history: 'M3 10a7 7 0 1 0 2-4.9M3 3v3.5h3.5M10 6v4l3 2',
  undo: 'M7 4 3 8l4 4M3 8h9a5 5 0 0 1 0 10H8',
  lock: 'M5 9h10v8H5zM7 9V6a3 3 0 0 1 6 0v3',
  unlock: 'M5 9h10v8H5zM7 9V6a3 3 0 0 1 5.8-1',
  mail: 'M2 4h16v12H2zM2 5l8 6 8-6',
  key: 'M7 13a4 4 0 1 1 3.5-6M10 9h8v3M15 9v3',
  copy: 'M7 7h10v10H7zM13 7V3H3v10h4',
  share: 'M10 3v10M6 7l4-4 4 4M4 11v6h12v-6',
  eye: 'M1 10s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6zm9 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  shield: 'M10 2l7 3v5c0 4-3 7-7 8-4-1-7-4-7-8V5z',
  archive: 'M2 3h16v4H2zM3 7v10h14V7M8 11h4',
  more: 'M4 10h.01M10 10h.01M16 10h.01',
  news: 'M10 2l1.6 4.4L16 8l-4.4 1.6L10 14l-1.6-4.4L4 8l4.4-1.6zM16 13l.8 2.2L19 16l-2.2.8L16 19l-.8-2.2L13 16l2.2-.8z',
  globe: 'M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM2 10h16M10 2c2.2 2.2 3.3 4.9 3.3 8s-1.1 5.8-3.3 8c-2.2-2.2-3.3-4.9-3.3-8S7.8 4.2 10 2z',
  // Vorschlag: Sprechblase mit Zeilen
  suggest: 'M3 3.5h14v10.5h-7l-4 3.5V14H3zM6.5 7.2h7M6.5 10.4h4.5',
  refresh: 'M16.5 10a6.5 6.5 0 1 1-1.9-4.6M16.5 3v3.6h-3.6',
  chevron: 'M6 8l4 4 4-4',
  ki: 'M4 8h12v8.5H4zM10 8V4.8M10 4.8a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4zM7.5 11.3v1.8M12.5 11.3v1.8M1.8 10.8v3M18.2 10.8v3',
};
export function icon(name, size = 18, cls = '') {
  const sw = name === 'more' ? 2.6 : 1.5;
  return `<svg class="ico ${cls}" width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICON_PATHS[name] || ''}"/></svg>`;
}

export const RINGS = '<svg class="rings" width="20" height="14" viewBox="0 0 20 14" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="7" cy="7" r="5"/><circle cx="13" cy="7" r="5"/></svg>';

export function silhouette(gender, size = 40) {
  const cls = gender === 'M' ? 'male' : gender === 'F' ? 'female' : 'unknown';
  const hair = gender === 'F'
    ? '<path d="M12 21c-1-9 3-14 8-14s9 5 8 14c-1-3-2-5-3-6-2 2-7 3-10 2-1 1-2 2-3 4z" fill="currentColor" opacity=".55"/>'
    : '';
  return `<svg class="sil ${cls}" width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="20" class="sil-bg"/>${hair}<circle cx="20" cy="15.5" r="7" fill="currentColor"/><path d="M6.5 35c2-7 7-10.5 13.5-10.5S31.5 28 33.5 35a19.8 19.8 0 0 1-27 0z" fill="currentColor"/></svg>`;
}

const LETTER = /\p{L}/u;
const firstLetter = s => Array.from(String(s || '')).find(ch => LETTER.test(ch)) || '';
/** Initialen „AM“ aus Vor- und Nachname; leer für Unbenannte („?“, „N.N.“ ohne Buchstaben) und Anonymisierte. */
export function personInitials(p) {
  if (!p || p.anonymized) return '';
  return (firstLetter(p.first_name) + firstLetter(p.last_name)).toLocaleUpperCase(locale());
}
/** Hat die Person einen echten Namen (mindestens einen Buchstaben in Vor- oder Nachname)? */
export const isNamed = p => !!p && !p.anonymized && LETTER.test(`${p.first_name || ''}${p.last_name || ''}`);

/** Initialen-Monogramm (gleiche Maße und Klassen wie die Silhouette: .sil + Geschlecht). */
export function monogram(p, size = 40) {
  const ini = personInitials(p);
  if (!ini) return silhouette(p?.gender, size);
  const cls = genderClass(p);
  return `<svg class="sil mono ${cls}" width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="20" class="sil-bg"/><text x="20" y="20" dy=".36em" text-anchor="middle" font-size="${ini.length > 1 ? 15.5 : 18}" class="mono-txt">${esc(ini)}</text></svg>`;
}

const ohneFoto = (p, size) => (isNamed(p) ? monogram(p, size) : silhouette(p?.gender, size));
/** Foto der Person, sonst Initialen-Monogramm; die Silhouette bleibt für Unbenannte und Anonymisierte. */
export function avatar(p, size = 40) {
  const m = St.photoOf(p), url = m && St.mediaUrl(m.thumb || m.file);
  if (url && !bildFehlt(url)) return `<img class="avatar" data-ava="${esc(p.id)}" src="${esc(url)}" width="${size}" height="${size}" alt="" loading="lazy">`;
  return ohneFoto(p, size);
}

// Bild nicht ladbar (Datei fehlt, unbekanntes Format, fremder Server weg): Personen zeigen ihre Initialen, alles andere ein ruhiges
// Bildzeichen statt des kaputten Symbols im Browser. „error“ steigt nicht auf, deshalb Fangphase; fünf Minuten lang nicht neu versuchen.
const fehltBis = new Map();
export const bildFehlt = url => fehltBis.get(url) > Date.now();
const BILDZEICHEN = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="0 0 240 240"><rect width="240" height="240" fill="#8a7a70" fill-opacity=".14"/><g fill="none" stroke="#8a7a70" stroke-width="6" stroke-linejoin="round"><rect x="70" y="78" width="100" height="84" rx="8"/><circle cx="98" cy="106" r="9"/><path d="M72 152l32-28 22 20 18-16 24 22"/></g></svg>')}`;
if (typeof document !== 'undefined') {
  document.addEventListener('error', e => {
    const i = e.target, svg = i instanceof SVGImageElement; // Diagramme zeichnen sich danach selbst neu (charts.js)
    if ((!svg && !(i instanceof HTMLImageElement)) || i.closest('.leaflet-container')) return;
    const url = svg ? i.href.baseVal : i.getAttribute('src');
    if (url === BILDZEICHEN) return;
    fehltBis.set(url, Date.now() + 300e3);
    if (svg) return;
    if (i.dataset.ava) i.outerHTML = ohneFoto(St.person(i.dataset.ava), +i.getAttribute('width'));
    else if (i.matches('.rp-photo')) i.remove();
    else { i.src = BILDZEICHEN; i.title = t('Das Bild lässt sich nicht laden.'); }
  }, true);
}

/** „(+ 385 weitere Personen)“ – n = Anzahl, sonst ''. Ein Schloss statt eines Rahmens: Man kann hier nichts aufklappen. */
export const hiddenText = n => (n ? t('(+ {n} weitere Personen)', { n: fmtNum(n) }) : '');
/** Hinweis an der Personenkarte, hinter der es für dieses Konto nicht weitergeht. */
export const hiddenMore = p => { const s = hiddenText(St.hiddenBehind(p.id)); return s && `<div class="pcard-more">${icon('lock', 12)}<span>${esc(s)}</span></div>`; };
/** Dasselbe mit Erklärung (Karte von unten, Bearbeitungsleiste). */
export const hiddenNote = p => {
  const s = hiddenText(St.hiddenBehind(p.id));
  return s && `<p class="hidden-note">${icon('lock', 14)}<span><b>${esc(s)}</b> ${esc(t('Hier geht die Familie weiter. Dieser Teil ist für dich nicht freigegeben, du siehst nur die Anzahl. Möchtest du mehr sehen, frag den Administrator.'))}</span></p>`;
};

/** Zugänglicher Name einer Personenkarte als ganzer Satz („Vater: Ali Muster, geboren 12.03.1950“). */
export function personCardLabel(p, role = '') {
  if (!p) return '';
  const name = St.fullName(p);
  const b = St.birthEvent(p), d = St.deathEvent(p);
  const geburt = b?.date ? fmtDate(b.date) : '';
  const tod = d?.date ? fmtDate(d.date) : '';
  let s = name;
  if (geburt && tod) s = t('{name}, geboren {geburt}, gestorben {tod}', { name, geburt, tod });
  else if (geburt && d) s = t('{name}, geboren {geburt}, verstorben', { name, geburt });
  else if (geburt) s = t('{name}, geboren {geburt}', { name, geburt });
  else if (tod) s = t('{name}, gestorben {tod}', { name, tod });
  else if (d) s = t('{name}, verstorben', { name });
  const more = hiddenText(St.hiddenBehind(p.id));
  if (more) s += ` ${more}`;
  return role ? t('{rolle}: {person}', { rolle: role, person: s }) : s;
}

/**
 * Personenkarte. role=button mit Satz als aria-label; Enter/Leertaste lösen per globaler
 * Delegation (app.js) einen Klick aus – die Klick-Handler der Ansichten bleiben unverändert.
 * Kleine Karten (size-s): nur Jahresspanne (volles Datum im title), Vor- und Nachname in je einer Zeile.
 */
export function personCard(p, { size = 'm', role = '', selected = false, attrs = '', showPlaces = false } = {}) {
  if (!p) return '';
  const b = St.birthEvent(p), d = St.deathEvent(p);
  const lab = St.label(p.label_id);
  const line = (sym, ev) => {
    if (!ev) return '';
    const pl = showPlaces ? St.eventPlace(ev, { short: true }) : '';
    return `<span>${sym} ${esc(fmtDate(ev.date) || '?')}${pl ? ' · ' + esc(pl) : ''}</span>`;
  };
  const sz = size === 'l' ? 64 : size === 's' ? 30 : 44;
  const named = p.first_name || p.last_name;
  const first = `${p.name_prefix ? p.name_prefix + ' ' : ''}${p.first_name || ''}`;
  let dates;
  if (size === 's') {
    const span = St.lifespan(p);
    const full = [b && `* ${fmtDate(b.date) || '?'}`, d && `† ${fmtDate(d.date) || '?'}`].filter(Boolean).join(' · ');
    dates = span ? `<span title="${esc(full)}">${esc(span)}</span>` : '';
  } else dates = `${line('*', b)}${line('†', d)}${!b && !d ? `<span class="muted">${esc(t('Keine Daten'))}</span>` : ''}`;
  return `<div class="pcard ${genderClass(p)} size-${size}${selected ? ' selected' : ''}" data-pid="${esc(p.id)}" ${attrs} tabindex="0" role="button" aria-label="${esc(personCardLabel(p, role))}">
    ${lab ? `<i class="pcard-label" style="background:${esc(lab.color)}" title="${esc(lab.title)}"></i>` : ''}
    <div class="pcard-photo">${avatar(p, sz)}</div>
    <div class="pcard-text">
      ${role ? `<div class="pcard-role">${esc(role)}</div>` : ''}
      <div class="pcard-name">${named ? `<span class="pn-first">${esc(first)}</span> <b>${esc(p.last_name || '')}</b>` : `<span class="pn-first">${esc(t('Unbenannt'))}</span>`}</div>
      <div class="pcard-dates">${dates}</div>${hiddenMore(p)}
    </div>
  </div>`;
}

export function placeholderCard(text, action, attrs = '') {
  return `<button class="pcard placeholder" data-action="${esc(action)}" ${attrs}>${icon('plus', 16)}<span>${esc(text)}</span></button>`;
}

export function personLink(p, { dates = true } = {}) {
  if (!p) return '<span class="muted">—</span>';
  const ls = dates ? St.lifespan(p) : '';
  return `<a class="plink ${genderClass(p)}" href="#/family/${esc(p.id)}" data-pid="${esc(p.id)}">${esc(St.fullName(p))}</a>${ls ? ` <span class="muted small">(${esc(ls)})</span>` : ''}`;
}

// ---------- Überlagerungen und Zurück-Geste ----------
// Dialoge, die Handy-Bearbeitungsleiste und die Menü-Schublade legen beim Öffnen einen Verlaufseintrag an
// ({ ftOverlay: id }, gleiche Adresse). „Zurück“ (Taste, Android-Geste, iOS-Wisch) schließt dann zuerst die oberste
// Überlagerung, ohne die Ansicht darunter neu zu zeichnen. Schließen per Knopf geht selbst einen Schritt zurück.
// Navigation bei offener Überlagerung (Link im Dialog, openPerson aus der Leiste) ersetzt deren Eintrag (overlayNav),
// damit keine toten Einträge im Verlauf bleiben.
// owned: eigene Eintrags-ID plus Einträge darunter geschlossener Überlagerungen, die sie „geerbt“ hat (Dialog A öffnet
// Dialog B und schließt sich danach: B räumt beim Schließen beide Einträge weg, sonst bliebe ein toter Eintrag)
const ovStack = []; // [{ id, owned: [ids, älteste zuerst], onClose, navClose, pushed }]
const ovClosing = []; // per Knopf geschlossen, history.back() steht noch aus
const ovWaiters = [];
let ovSeq = 0, ovExpect = 0, ovIgnoreHash = 0, ovRestore = null, ovReady = false, rawReplace = null;

const histState = () => { try { return history.state; } catch { return null; } };
const curOverlayId = () => histState()?.ftOverlay || null;
const stripOverlay = s => { if (!s || typeof s !== 'object') return null; const { ftOverlay, ...rest } = s; return Object.keys(rest).length ? rest : null; };

function initOverlayHistory() {
  if (ovReady || typeof history === 'undefined' || !history.pushState) return;
  ovReady = true;
  // Fremde replaceState-Aufrufe (z. B. family.js beim Ergänzen der Personen-ID) behalten die Überlagerungs-Marke
  rawReplace = history.replaceState.bind(history);
  history.replaceState = function (state, title, url) {
    const cur = curOverlayId();
    if (cur && ovStack.some(o => o.id === cur) && !(state && typeof state === 'object' && 'ftOverlay' in state)) {
      state = { ...(state && typeof state === 'object' ? state : {}), ftOverlay: cur };
    }
    return rawReplace(state, title, url);
  };
  addEventListener('popstate', onOverlayPop);
}

function onOverlayPop() {
  if (ovExpect > 0) {
    // Eigenes history.back() nach Schließen per Knopf: Überlagerung ist schon zu. Wurde die Adresse währenddessen
    // per replaceState geändert (z. B. Diagramm-Optionen), wird sie wiederhergestellt – ohne neu zu zeichnen.
    ovExpect--;
    if (ovRestore && ovRestore !== location.href) {
      const changedHash = new URL(ovRestore).hash !== location.hash;
      rawReplace(histState(), '', ovRestore);
      if (changedHash) { ovIgnoreHash++; setTimeout(() => { ovIgnoreHash = 0; }, 600); }
    }
    ovRestore = null;
    flushOverlayWaiters();
    return;
  }
  const cur = curOverlayId();
  let i = cur ? ovStack.findIndex(o => o.id === cur) : -1;
  // Auf einem geerbten Eintrag gelandet: dessen Überlagerung ist damit auch zu, die restlichen Einträge überspringen
  const heir = i < 0 && cur ? ovStack.findIndex(o => o.owned.includes(cur)) : -1;
  if (heir >= 0) i = heir - 1;
  const skip = heir >= 0 ? ovStack[heir].owned.indexOf(cur) + 1 : 0;
  const gone = ovStack.splice(i + 1);
  for (const o of gone.reverse()) {
    o.pushed = false;
    try { o.onClose(); } catch (e) { console.error(e); }
  }
  if (skip) { ovExpect++; history.go(-skip); return; }
  // Auf einem Eintrag einer längst geschlossenen Überlagerung gelandet: als normalen Eintrag behandeln
  if (cur && i < 0) rawReplace(stripOverlay(histState()), '', location.href);
}

function flushOverlayWaiters() {
  if (overlayBusy()) return;
  for (const fn of ovWaiters.splice(0)) { try { fn(); } catch (e) { console.error(e); } }
}

/**
 * Überlagerung anmelden. onClose() wird gerufen, wenn „Zurück“ (oder eine Navigation bei navClose) sie schließt –
 * dann nur ausblenden, nicht release() rufen. Rückgabe release(): beim Schließen per Knopf/Escape/Hintergrund rufen.
 */
export function overlayOpen(onClose, { navClose = false } = {}) {
  initOverlayHistory();
  const o = { id: `ov${Date.now().toString(36)}${++ovSeq}`, owned: [], onClose, navClose, pushed: false };
  o.owned.push(o.id);
  if (ovReady) {
    try {
      // Gerade geschlossene Überlagerung, deren Eintrag noch aktuell ist (Dialog → nächster Dialog): Eintrag übernehmen
      const reuse = ovClosing.findIndex(c => c.id === curOverlayId());
      if (reuse >= 0) {
        const [c] = ovClosing.splice(reuse, 1);
        o.owned = [...c.owned.slice(0, -1), o.id];
        rawReplace({ ...(stripOverlay(histState()) || {}), ftOverlay: o.id }, '');
      } else history.pushState({ ...(stripOverlay(histState()) || {}), ftOverlay: o.id }, '');
      o.pushed = true;
    } catch { /* Verlauf nicht verfügbar */ }
  }
  ovStack.push(o);
  return () => overlayRelease(o);
}

function overlayRelease(o) {
  const i = ovStack.indexOf(o);
  if (i < 0) return;
  ovStack.splice(i, 1);
  if (!o.pushed) return;
  o.pushed = false;
  // Eintrag liegt unter einer später geöffneten Überlagerung: diese erbt ihn und räumt ihn beim Schließen mit weg
  const next = ovStack[i];
  if (next?.pushed && curOverlayId() !== o.id) { next.owned = [...o.owned, ...next.owned]; return; }
  // Erst nach dem aktuellen Ereignis zurückgehen: eine gleich folgende Navigation oder ein neuer Dialog hat Vorrang
  ovClosing.push(o);
  setTimeout(() => {
    const k = ovClosing.indexOf(o);
    if (k < 0) return flushOverlayWaiters(); // von einem neuen Dialog übernommen
    ovClosing.splice(k, 1);
    if (curOverlayId() === o.id) {
      ovExpect++;
      ovRestore = location.href;
      history.go(-o.owned.length);
      setTimeout(() => { if (ovExpect) { ovExpect = 0; flushOverlayWaiters(); } }, 1500);
    } else {
      // Inzwischen kam ein neuer Dialog dazu (ohne den Eintrag zu übernehmen): er erbt ihn
      const top = ovStack.find(x => x.pushed && x.id === curOverlayId());
      if (top) top.owned = [...o.owned, ...top.owned];
      flushOverlayWaiters();
    }
  }, 0);
}

/** Steht noch ein eigenes history.back() aus? Dann wartet eine Navigation (go) darauf. */
export const overlayBusy = () => ovClosing.length > 0 || ovExpect > 0;
export const whenOverlayIdle = () => new Promise(res => { if (!overlayBusy()) res(); else ovWaiters.push(res); });
/** Gehört der aktuelle Verlaufseintrag einer offenen Überlagerung? */
export const overlayOnTop = () => { const cur = curOverlayId(); return !!cur && ovStack.some(o => o.id === cur); };
/** hashchange, die zu einem eigenen history.back() gehört: einmal ignorieren (Rückgabe true). */
export function consumeIgnoredHash() {
  if (ovIgnoreHash > 0) { ovIgnoreHash--; return true; }
  return false;
}
/**
 * Navigation bei offener Überlagerung: Überlagerungen mit navClose (Menü-Schublade) schließen, den Eintrag der
 * obersten übrigen Überlagerung durch die neue Adresse ersetzen und für sie einen neuen Eintrag anlegen.
 * Rückgabe true = Adresse ist gesetzt, der Aufrufer muss selbst neu zeichnen (replaceState löst kein hashchange aus).
 */
export function overlayNav(hash) {
  if (!ovReady || !overlayOnTop()) return false;
  const cur = curOverlayId();
  for (const o of ovStack.filter(x => x.navClose)) {
    ovStack.splice(ovStack.indexOf(o), 1);
    o.pushed = false;
    try { o.onClose(); } catch (e) { console.error(e); }
  }
  const base = stripOverlay(histState());
  rawReplace(base, '', hash);
  const top = ovStack.find(o => o.id === cur);
  if (top) {
    top.owned = [top.id]; // geerbte Einträge liegen jetzt unter der neuen Seite
    try { history.pushState({ ...(base || {}), ftOverlay: top.id }, ''); top.pushed = true; } catch { top.pushed = false; }
  }
  return true;
}

// ---------- Hintergrund inert ----------
// Offener Dialog: #app (und tiefere Dialoge) inert; weitere Quellen (Handy-Leiste, Schublade) melden sich an.
const inertProviders = new Set();
const inertManaged = new Set();
export function registerInert(fn) { inertProviders.add(fn); syncInert(); return () => { inertProviders.delete(fn); syncInert(); }; }
export function syncInert() {
  if (typeof document === 'undefined') return;
  const want = new Set();
  const wraps = $$('body > .modal-wrap');
  if (wraps.length) {
    for (const sel of ['#app', '#auth', '#skip-link']) { const x = $(sel); if (x) want.add(x); }
    wraps.slice(0, -1).forEach(w => want.add(w));
  }
  for (const fn of inertProviders) { try { for (const x of fn() || []) if (x) want.add(x); } catch (e) { console.error(e); } }
  for (const x of [...inertManaged]) if (!want.has(x)) { x.inert = false; inertManaged.delete(x); }
  for (const x of want) if (!x.inert) { x.inert = true; inertManaged.add(x); }
}

// ---------- Zugänglichkeit: Segment-Schalter, Felder ----------

/** Segment-Schalter (.seg): gewählte Option per aria-pressed (Tabs: role=tab + aria-selected). */
export function syncSeg(seg) {
  if (!seg?.classList?.contains('seg')) return;
  const btns = [...seg.children].filter(b => b.tagName === 'BUTTON');
  if (seg.getAttribute('role') === 'tablist') {
    for (const b of btns) { b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(b.classList.contains('on'))); }
    return;
  }
  // Nur echte Auswahlgruppen (eine Option ist gewählt) – reine Knopfleisten bleiben ohne Zustand
  if (!btns.some(b => b.classList.contains('on') || b.hasAttribute('aria-pressed'))) return;
  for (const b of btns) { const v = String(b.classList.contains('on')); if (b.getAttribute('aria-pressed') !== v) b.setAttribute('aria-pressed', v); }
}
/** Option eines Segment-Schalters wählen (.on + aria-pressed). */
export function segSelect(btn) {
  const seg = btn?.closest('.seg');
  if (!seg) return;
  for (const b of seg.children) b.classList?.toggle('on', b === btn);
  syncSeg(seg);
}

let a11yReady = false;
/** Einmal beim Start: aria-pressed für alle Segment-Schalter (auch in fremden Ansichten), inert bei Dialogen. */
export function initA11y() {
  if (a11yReady || typeof MutationObserver === 'undefined') return;
  a11yReady = true;
  new MutationObserver(recs => {
    const segs = new Set();
    let body = false;
    for (const r of recs) {
      if (r.type === 'attributes') { const s = r.target.parentElement; if (s?.classList.contains('seg')) segs.add(s); continue; }
      if (r.target === document.body) body = true;
      for (const n of r.addedNodes) {
        if (n.nodeType !== 1) continue;
        if (n.classList.contains('seg')) segs.add(n);
        else if (n.parentElement?.classList.contains('seg')) segs.add(n.parentElement);
        if (n.firstElementChild) for (const s of n.querySelectorAll('.seg')) segs.add(s);
      }
    }
    segs.forEach(syncSeg);
    if (body) syncInert();
  }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  document.querySelectorAll('.seg').forEach(syncSeg);
}

let uid = 0;
/** Prüfmeldung direkt am Feld: aria-invalid, Meldung per aria-describedby verknüpft, Feld fokussiert. */
export function fieldError(input, msg) {
  if (!input) return;
  if (!input.id) input.id = `fld-${++uid}`;
  const tipId = `${input.id}-err`;
  let tip = document.getElementById(tipId);
  if (!tip) {
    tip = document.createElement('small');
    tip.id = tipId;
    tip.className = 'field-err';
    tip.setAttribute('role', 'alert');
    input.insertAdjacentElement('afterend', tip);
  }
  tip.textContent = msg;
  input.setAttribute('aria-invalid', 'true');
  const ids = new Set((input.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
  ids.add(tipId);
  input.setAttribute('aria-describedby', [...ids].join(' '));
  input.focus();
  input.addEventListener('input', () => clearFieldError(input), { once: true });
}
export function clearFieldError(input) {
  if (!input) return;
  const tipId = `${input.id}-err`;
  document.getElementById(tipId)?.remove();
  input.removeAttribute('aria-invalid');
  const ids = (input.getAttribute('aria-describedby') || '').split(/\s+/).filter(x => x && x !== tipId);
  if (ids.length) input.setAttribute('aria-describedby', ids.join(' ')); else input.removeAttribute('aria-describedby');
}

// ---------- Toast ----------

function toastHost() {
  let host = $('#toasts');
  if (!host) { host = document.createElement('div'); host.id = 'toasts'; document.body.append(host); }
  if (!host.hasAttribute('role')) { host.setAttribute('role', 'status'); host.setAttribute('aria-live', 'polite'); }
  return host;
}

const again = new WeakMap(); // Fehlermeldung ohne Aktion → fn(ms): Anzeigedauer neu beginnen
/**
 * Kurze Meldung unten. Fehler: role=alert, mindestens 8 s und mit ×-Knopf. Der Zeitgeber pausiert, solange die Maus
 * darauf liegt oder der Fokus darin ist; am Handy schließt ein Tipp den Hinweis (Fehler mit Aktion nur über das ×).
 * Dieselbe Fehlermeldung ohne Aktion stapelt sich nicht, sie bleibt nur länger. Rückgabe: Funktion zum Schließen.
 */
export function toast(msg, type = 'info', ms = 3200, { action = '', onAction = null } = {}) {
  const host = toastHost();
  const same = type === 'error' && !onAction && [...host.children].find(x => again.has(x) && !x.classList.contains('out') && $('.toast-msg', x).textContent === String(msg));
  if (same) return again.get(same)(Math.max(ms, 8000));
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  if (type === 'error') { el.setAttribute('role', 'alert'); ms = Math.max(ms, 8000); }
  const txt = document.createElement('span');
  txt.className = 'toast-msg';
  txt.textContent = msg;
  el.append(txt);
  let timer = 0, left = ms, started = 0, holds = 0, gone = false;
  const hide = () => {
    if (gone) return;
    gone = true;
    clearTimeout(timer);
    el.classList.add('out');
    setTimeout(() => el.remove(), 300);
  };
  if (action && onAction) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'toast-act';
    b.textContent = action;
    b.onclick = () => { hide(); onAction(); };
    el.append(b);
  }
  if (type === 'error' || (action && onAction)) {
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'toast-x';
    x.setAttribute('aria-label', t('Schließen'));
    x.title = t('Schließen');
    x.innerHTML = icon('close', 13);
    x.onclick = hide;
    el.append(x);
  }
  const run = () => { started = Date.now(); timer = setTimeout(hide, left); };
  const hold = () => { if (holds++ === 0) { clearTimeout(timer); left = Math.max(1500, left - (Date.now() - started)); } };
  const release = () => { if (holds > 0 && --holds === 0 && !gone) run(); };
  // Nur die Maus hält an: Beim Tippen käme „verlassen“ erst mit dem nächsten Tipp woandershin
  el.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') hold(); });
  el.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') release(); });
  let tapped = false;
  el.addEventListener('pointerdown', e => { tapped = e.pointerType !== 'mouse'; });
  el.addEventListener('click', e => { if (tapped && !e.target.closest('button') && !(type === 'error' && onAction)) hide(); });
  el.addEventListener('focusin', hold);
  el.addEventListener('focusout', release);
  if (type === 'error' && !onAction) again.set(el, more => { left = more; if (!holds) { clearTimeout(timer); run(); } return hide; });
  host.append(el);
  run();
  return hide;
}

export function errorToast(e) {
  if (e?.cancelled) return; // Passwortabfrage abgebrochen: Wer „Abbrechen“ tippt, braucht keine Fehlermeldung
  console.error(e);
  toast(e?.message || String(e), 'error', 8000);
}

// ---------- Modal ----------

/**
 * Dialog. guard: was mit Eingetipptem beim Schließen aus Versehen geschieht – 'ask' (Standard): Ein Tipp daneben schließt
 * nicht, Zurück/Escape fragen nach; 'draft': Der Aufrufer behält den Entwurf, Zurück/Escape schließen ohne Frage;
 * 'none': Der Dialog speichert sofort, es kann nichts verloren gehen. × und „Abbrechen“ schließen immer.
 * focus: 'dialog' = kein Knopf vorgewählt (sonst löst weiteres Tippen ihn aus).
 * dirty: Es steht schon Eingetipptes darin (aus dem vorigen Dialog mitgenommen).
 */
export function modal({ title = '', body = '', buttons = [], width = 480, onClose, guard = 'ask', focus = '', dirty = false } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-wrap';
  const hid = `mdl-${++uid}`;
  wrap.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="${hid}" tabindex="-1" style="width:min(${width}px, calc(100vw - 32px));outline:none">
    <div class="modal-head"><h3 id="${hid}">${esc(title)}</h3><button type="button" class="icon-btn" data-close title="${esc(t('Schließen'))}" aria-label="${esc(t('Schließen'))}">${icon('close', 16)}</button></div>
    <div class="modal-body"></div>
    ${buttons.length ? '<div class="modal-foot"></div>' : ''}
  </div>`;
  const bodyEl = $('.modal-body', wrap);
  if (typeof body === 'string') bodyEl.innerHTML = body; else if (body) bodyEl.append(body);
  // Auslöser merken: nach dem Schließen bekommt er den Fokus zurück
  const trigger = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
  let closed = false, release = null, asking = false;
  const openedAt = performance.now();
  // Suchfelder zählen nicht als Eingabe (reine Auswahldialoge schließen weiter per Tipp daneben)
  if (guard !== 'none') bodyEl.addEventListener('input', e => { if (e.target.type !== 'search') dirty = true; });
  const askClose = async () => {
    if (closed || asking) return;
    asking = true;
    const ok = await confirmDialog(t('Deine Eingaben sind noch nicht gespeichert.'), { title: t('Eingaben verwerfen?'), ok: t('Verwerfen'), cancel: t('Weiter bearbeiten'), safe: true });
    asking = false;
    if (ok) close();
  };
  const close = ({ fromHistory = false } = {}) => {
    if (closed) return;
    closed = true;
    wrap.remove();
    document.removeEventListener('keydown', onKey, true);
    if (fromHistory !== true) release?.();
    syncInert();
    try { onClose?.(); } finally {
      // Nur wenn nichts anderes den Fokus übernommen hat (z. B. ein Folgedialog)
      const ae = document.activeElement;
      if (trigger?.isConnected && !document.querySelector('body > .modal-wrap') && (!ae || ae === document.body)) {
        try { trigger.focus({ preventScroll: true }); } catch { /* egal */ }
      }
    }
  };
  const onKey = e => {
    if (e.key !== 'Escape') return;
    // Nur der oberste Dialog schließt (alle Dialoge lauschen am document)
    const all = document.querySelectorAll('.modal-wrap');
    if (all[all.length - 1] !== wrap) return;
    e.stopImmediatePropagation();
    if (dirty && guard === 'ask') askClose(); else close();
  };
  document.addEventListener('keydown', onKey, true);
  wrap.addEventListener('mousedown', e => {
    if (e.target !== wrap) return;
    // Doppelklick auf den auslösenden Knopf: Der zweite Klick trifft schon den Hintergrund – nicht gleich wieder schließen
    if (performance.now() - openedAt < 600) { e.preventDefault(); return; }
    if (dirty) { document.activeElement?.blur?.(); return; } // Tipp daneben, z. B. um die Tastatur zu schließen
    close();
  });
  $('[data-close]', wrap).onclick = close;
  const foot = $('.modal-foot', wrap);
  for (const b of buttons) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `btn ${b.primary ? 'primary' : ''} ${b.danger ? 'danger' : ''}`;
    btn.textContent = b.label;
    btn.onclick = async () => {
      if (!b.onClick) return close();
      btn.disabled = true;
      try {
        const r = await b.onClick({ close, body: bodyEl });
        if (r !== false) close();
      } catch (e) { errorToast(e); } finally { btn.disabled = false; }
    };
    foot.append(btn);
  }
  // Fokus vom auslösenden Knopf nehmen – sonst öffnet Enter denselben Dialog ein zweites Mal
  document.activeElement?.blur?.();
  document.body.append(wrap);
  // „Zurück“ schließt den Dialog; Hintergrund (App, tiefere Dialoge) ist solange inert
  const onBack = () => {
    if (!dirty || guard !== 'ask') { close({ fromHistory: true }); return; }
    // „Zurück“ mit Eingetipptem: Dialog bleibt (neuer Verlaufseintrag, sobald der Rücksprung abgeschlossen ist), dann fragen
    setTimeout(() => { if (closed) return; release = overlayOpen(onBack); askClose(); }, 0);
  };
  release = overlayOpen(onBack);
  syncInert();
  setTimeout(() => {
    if (!wrap.isConnected || wrap.contains(document.activeElement)) return;
    const f = focus === 'dialog' ? $('.modal', wrap) : $$('input:not([type=hidden]), select, textarea', bodyEl).find(x => x.offsetParent !== null);
    (f || $('.modal-foot .primary', wrap) || $('.modal', wrap)).focus();
  }, 30);
  return { el: wrap, body: bodyEl, close };
}

/** Rückfrage (true = ok). safe: Hauptknopf ist der Rückweg (cancel), z. B. „Datum korrigieren“ vor „Trotzdem speichern“. */
export function confirmDialog(message, { title = t('Bestätigen'), ok = t('OK'), danger = false, cancel = t('Abbrechen'), safe = false } = {}) {
  return new Promise(resolve => {
    let done = false;
    const no = { label: cancel, primary: safe, onClick: () => { done = true; resolve(false); } };
    const yes = { label: ok, primary: !danger && !safe, danger, onClick: () => { done = true; resolve(true); } };
    modal({
      title, body: `<p>${esc(message)}</p>`, width: 420,
      buttons: safe ? [yes, no] : [no, yes],
      onClose: () => { if (!done) resolve(false); },
    });
  });
}

export function promptDialog(title, { label = '', value = '', placeholder = '' } = {}) {
  return new Promise(resolve => {
    let done = false;
    const m = modal({
      title, width: 420,
      body: `<label class="field"><span>${esc(label)}</span><input type="text" value="${esc(value)}" placeholder="${esc(placeholder)}"></label>`,
      buttons: [
        { label: t('Abbrechen'), onClick: () => { done = true; resolve(null); } },
        { label: t('OK'), primary: true, onClick: ({ body }) => { done = true; resolve($('input', body).value); } },
      ],
      onClose: () => { if (!done) resolve(null); },
    });
    $('input', m.body).addEventListener('keydown', e => { if (e.key === 'Enter') $('.modal-foot .primary', m.el).click(); });
  });
}

// ---------- Suche: Relevanz und Hervorhebung ----------

/**
 * Wie St.normSearch, aber mit Zuordnung zum Original: { norm, typed, map } – map[i] ist die Stelle im Original, aus der
 * norm[i] stammt (für <mark>-Hervorhebungen trotz ı → i, ß → ss, oe → o, Akzenten). typed: ohne die Endungsregel -d/-t.
 */
export function normMap(s) {
  const src = String(s ?? '');
  let ch = [], map = [];
  // 1) İ → i, Kleinbuchstaben, ı → i, ß → ss
  for (let i = 0; i < src.length; i++) {
    const x = (src[i] === 'İ' ? 'i' : src[i].toLowerCase()).replace(/ı/g, 'i').replace(/ß/g, 'ss');
    for (let k = 0; k < x.length; k++) { ch.push(x[k]); map.push(i); }
  }
  // 2) Umschreibung wie in Urkunden: ae/oe/ue → a/o/u
  const c2 = [], m2 = [];
  for (let i = 0; i < ch.length; i++) {
    c2.push(ch[i]); m2.push(map[i]);
    if ('aou'.includes(ch[i]) && ch[i + 1] === 'e') i++;
  }
  // 3) Akzente entfernen
  ch = []; map = [];
  for (let i = 0; i < c2.length; i++) {
    const x = c2[i].normalize('NFKD').replace(/[̀-ͯ]/g, '');
    for (let k = 0; k < x.length; k++) { ch.push(x[k]); map.push(m2[i]); }
  }
  // 4) Endung -d → -t (Mehmed = Mehmet), gleiche Länge
  const typed = ch.join('');
  const norm = typed.replace(/\b([a-z]{3,})d\b/g, (m, g) => `${g}t`);
  return { norm, typed, map };
}

/** Text escapen und die Suchbegriffe (normalisiert) mit <mark> hervorheben. */
export function markMatches(text, terms = []) {
  const src = String(text ?? '');
  const ts = (terms || []).filter(Boolean);
  if (!ts.length || !src) return esc(src);
  const { norm, typed, map } = normMap(src);
  const ranges = [];
  for (const term of ts) {
    for (const hay of norm === typed ? [norm] : [norm, typed]) {
      for (let from = 0, k; (k = hay.indexOf(term, from)) >= 0; from = k + term.length) ranges.push([map[k], map[k + term.length - 1] + 1]);
    }
  }
  if (!ranges.length) return esc(src);
  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const r of ranges) { const last = merged[merged.length - 1]; if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]); else merged.push([...r]); }
  let out = '', pos = 0;
  for (const [a, b] of merged) { out += esc(src.slice(pos, a)) + `<mark>${esc(src.slice(a, b))}</mark>`; pos = b; }
  return out + esc(src.slice(pos));
}

const searchWords = s => St.searchText(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** Warum passt eine Person, wenn nicht über den angezeigten Namen? („verh. Muster“, „Rufname: Ali“, „Geburtsort: Mainz“) */
function matchReason(via) {
  if (!via) return '';
  if (via.place) return t('Geburtsort: {ort}', { ort: via.place });
  if (via.nick) return t('Rufname: {name}', { name: via.nick });
  const name = [via.first_name, via.last_name].filter(Boolean).join(' ');
  if (via.type === 'married') return t('verh. {name}', { name });
  if (via.type === 'birth' || via.type === 'maiden') return t('geb. {name}', { name });
  return t('{typ}: {name}', { typ: typeLabel(NAME_TYPES, via.type), name });
}

/** Geburtsort als Suchgrund: kurz („Mainz“); passt nur Kreis, Provinz oder Land, der ganze Ort. */
function placeReason(p, [x, y]) {
  const b = St.birthEvent(p), short = St.eventPlace(b, { short: true });
  return searchWords(short).some(w => w.startsWith(x) || w.startsWith(y)) ? short : St.eventPlace(b);
}

/**
 * Personensuche nach Relevanz (Treffermenge wie St.searchPersons mit Geburtsort): je Suchwort Nachname-Anfang 100,
 * Vorname-Anfang 80, weiterer Name 50, sonst enthalten 20 (Geburtsjahr u. Ä. 10), nur Geburtsort 1 – Ortstreffer stehen
 * so immer hinter den Namen; Unbenannte zuletzt, sonst alphabetisch.
 * Rückgabe { terms, total, results: [{ p, score, reason, byPlace }] }.
 */
export function rankedSearch(q, limit = 12) {
  const pairs = St.searchTerms(q);
  const terms = [...new Set(pairs.flat())];
  if (!terms.length) return { terms, total: 0, results: [] };
  const all = St.searchPersons(q, Infinity, { places: true });
  const scored = all.map(p => {
    const last = searchWords(p.last_name), first = searchWords(`${p.name_prefix || ''} ${p.first_name || ''}`), nick = searchWords(p.nickname);
    const prim = St.searchText([p.name_prefix, p.first_name, p.last_name, p.nickname].filter(Boolean).join(' '));
    const names = (S.personNames.get(p.id) || []).map(n => ({ n, w: searchWords(`${n.first_name || ''} ${n.last_name || ''}`), h: St.searchText(`${n.first_name || ''} ${n.last_name || ''}`) }));
    let score = 0, via = null;
    for (const [x, y] of pairs) {
      const starts = w => w.startsWith(x) || w.startsWith(y);
      const inside = h => h.includes(x) || h.includes(y);
      let found;
      if (last.some(starts)) score += 100;
      else if (first.some(starts)) score += 80;
      else if (nick.some(starts)) { score += 80; via ||= { nick: p.nickname }; }
      else if ((found = names.find(o => o.w.some(starts)))) { score += 50; via ||= found.n; }
      else if (inside(prim)) score += 20;
      else if ((found = names.find(o => inside(o.h)))) { score += 20; via ||= found.n; }
      else if (St.bornIn(p, [x, y])) { score += 1; via ||= { place: placeReason(p, [x, y]) }; }
      else score += 10;
    }
    if (!isNamed(p)) score -= 1000;
    else if (!LETTER.test(p.first_name || '')) score -= 5; // „? Sen“ hinter bekannte Vornamen gleicher Relevanz
    return { p, score, reason: matchReason(via), byPlace: !!via?.place };
  });
  // stabil: bei gleicher Relevanz bleibt die alphabetische Reihenfolge von searchPersons
  scored.sort((a, b) => b.score - a.score);
  return { terms, total: scored.length, results: scored.slice(0, limit) };
}

// ---------- Personenauswahl / Neuanlage ----------

/** Platzhalter mit Beispiel; am Handy nur die kurze Fassung, die lange wäre im Feld abgeschnitten. */
export const placeholder = (long, short) => (matchMedia('(max-width: 600px)').matches ? short : long);

/** Namens- und Ortsfelder: Großschreibung je Wort, keine Autokorrektur (sonst „verbessert“ die Tastatur türkische Namen). */
export const NAME_ATTRS = 'autocapitalize="words" autocorrect="off" spellcheck="false"';

/**
 * Dialog „Person hinzufügen“: neue Person anlegen ODER vorhandene wählen.
 * Rückgabe: Promise<{id} | {data} | null>
 */
// ---------- Datumseingaben: dieselbe Prüfung überall (Leiste, Dialoge, Vorschläge) ----------

/** Meldung zu einer unmöglichen/unplausiblen Eingabe (dateIssue bzw. 'before' aus dem Zusammenhang) als ganzer Satz. */
export function dateIssueText(issue, value) {
  switch (issue?.code) {
    case 'day': return t('Dieses Datum gibt es nicht ({datum}) – bitte Tag und Monat prüfen.', { datum: value });
    case 'year': return t('Das Jahr {jahr} ist ungewöhnlich – fehlt eine Ziffer?', { jahr: issue.y });
    case 'future': return t('Das Jahr {jahr} liegt in der Zukunft – bitte prüfen.', { jahr: issue.y });
    case 'digits': return t('Datum nicht erkannt – bitte als TT.MM.JJJJ eingeben, z. B. 12.03.1950.');
    case 'oldcal': {
      const p = { jahr: issue.y, rumi: `${issue.rumi}/${issue.rumi + 1}`, hicri: `${issue.hicri}/${issue.hicri + 1}` };
      if (!issue.rumi) return t('{jahr} ist wohl ein Hidschri-Jahr aus einem alten Register – das wäre etwa {hicri}.', p);
      if (!issue.hicri) return t('{jahr} ist wohl ein Rumi-Jahr aus einem alten Register – das wäre etwa {rumi}.', p);
      return t('{jahr} ist wohl ein Jahr aus einem alten Register: als Rumi-Jahr etwa {rumi}, als Hidschri-Jahr etwa {hicri}. Bitte unser Jahr eintragen, z. B. „um {beispiel}“.', { ...p, beispiel: issue.rumi });
    }
    case 'before': return t('Das Jahr {jahr} liegt vor der Geburt ({geburt}) – bitte prüfen. Für einen Tag bitte das Jahr mit angeben, z. B. 24.12.2020.', { jahr: issue.y, geburt: issue.birth });
    default: return '';
  }
}
/** Hinweis unter einem Datumsfeld: { cls: 'ok'|'warn'|'', text, issue }. */
export function dateHintOf(value) {
  const v = String(value || '').trim();
  if (!v) return { cls: '', text: '', issue: null };
  const issue = dateIssue(v);
  if (issue) return { cls: 'warn', text: dateIssueText(issue, v), issue };
  if (parseDate(v)?.q === 'text') return { cls: 'warn', text: t('Datum nicht erkannt – wird als Text gespeichert'), issue: null };
  return { cls: 'ok', text: t('Erkannt: {datum}', { datum: fmtDateLong(normalizeDate(v)) }), issue: null };
}
/**
 * Vor dem Speichern eines Dialogs: unmögliche/unplausible Daten nicht still übernehmen. values = [[label, wert, feld?]].
 * true = speichern (nichts auffällig oder „Trotzdem speichern“), false = zurück zum Dialog (ins erste betroffene Feld).
 */
export async function confirmDates(values) {
  const bad = values.map(([label, v, inp]) => [label, String(v || '').trim(), inp]).filter(([, v]) => v && dateIssue(v));
  if (!bad.length) return true;
  const msg = bad.map(([label, v]) => `${label}: ${dateIssueText(dateIssue(v), v)}`).join(' ');
  if (await confirmDialog(msg, { title: t('Datum prüfen'), ok: t('Trotzdem speichern'), cancel: t('Datum korrigieren'), safe: true })) return true;
  setTimeout(() => bad[0][2]?.focus?.(), 0); // nach dem Schließen der Rückfrage
  return false;
}
/** Hinweis-Zeile unter einem Datumsfeld im Dialog anbinden (Vorschau beim Tippen, wie in der Leiste). */
export function bindDateHint(input) {
  if (!input) return;
  const box = document.createElement('small');
  box.className = 'date-hint';
  box.setAttribute('aria-live', 'polite');
  input.insertAdjacentElement('afterend', box);
  const upd = () => { const h = dateHintOf(input.value); box.textContent = h.text; box.className = `date-hint ${h.cls}`; };
  input.addEventListener('input', upd);
  upd();
}

/**
 * Person wählen (neu anlegen oder vorhandene). save(choice): optional – speichert im Dialog; scheitert es (z. B.
 * Funkloch), bleibt der Dialog mit allen Eingaben offen und zeigt den Fehler. Ergebnis dann { ...choice, result }.
 * relate = { title, options: [{ key, label }], hint }: Auswahl „verbunden mit wem?“ über dem Formular – ein Tipp schließt
 * den Dialog mit { relate: key, prefill } (schon Getipptes), der Aufrufer öffnet damit den passenden Dialog (prefill).
 */
export function pickPerson({ title = t('Person wählen'), gender = '', lastName = '', allowNew = true, exclude = [], save = null, relate = null, prefill = null } = {}) {
  // Ohne Recht zum Anlegen nur vorhandene Personen anbieten (der Server prüft ohnehin)
  allowNew = allowNew && St.can('add');
  return new Promise(resolve => {
    let done = false;
    const finish = v => { done = true; resolve(v); };
    // Vater, Mutter, Partner geben das Geschlecht vor; sonst gilt das im vorigen Dialog gewählte
    let g = (gender !== 'U' && gender) || prefill?.gender || 'U';
    const ex = new Set(exclude);
    const body = document.createElement('div');
    body.innerHTML = `
      ${allowNew ? `<div class="seg tabs" role="tablist">
        <button type="button" class="on" data-tab="new">${esc(t('Neue Person'))}</button><button type="button" data-tab="existing">${esc(t('Vorhandene Person'))}</button>
      </div>` : ''}
      <div class="tab" data-pane="new" ${allowNew ? '' : 'hidden'}>
        ${relate?.options?.length ? `<div class="pick-relate" role="group" aria-label="${esc(relate.title)}"><p>${esc(relate.title)}</p>
          <div class="btn-row">${relate.options.map(o => `<button type="button" class="btn small" data-relate="${esc(o.key)}">${icon('plus', 13)} ${esc(o.label)}</button>`).join('')}</div>
          <p class="muted small">${esc(relate.hint)}</p></div>` : relate?.hint ? `<p class="muted small pick-relate">${esc(relate.hint)}</p>` : ''}
        <div class="grid2">
          <label class="field"><span>${esc(t('Vorname(n)'))}</span><input name="first_name" autocomplete="off" ${NAME_ATTRS} enterkeyhint="next"></label>
          <label class="field"><span>${esc(t('Nachname'))}</span><input name="last_name" value="${esc(lastName)}" autocomplete="off" ${NAME_ATTRS} enterkeyhint="next"></label>
        </div>
        <div class="field"><span>${esc(t('Geschlecht'))}</span>
          <div class="seg gender-seg">${['M', 'F', 'U'].map(x => `<button type="button" data-g="${x}" class="${g === x ? 'on' : ''}">${genderSymbol(x)} ${esc(genderLabel(x))}</button>`).join('')}</div>
        </div>
        <div class="grid2">
          <label class="field"><span>${esc(t('Geburt (Datum)'))}</span><input name="birth_date" placeholder="${esc(t('TT.MM.JJJJ, um 1900 …'))}" autocomplete="off" enterkeyhint="next"></label>
          <label class="field"><span>${esc(t('Geburtsort'))}</span><input name="birth_place" list="ft-places" autocomplete="off" ${NAME_ATTRS} enterkeyhint="next"></label>
        </div>
        <div class="grid2">
          <label class="field"><span>${esc(t('Tod (Datum)'))}</span><input name="death_date" placeholder="${esc(t('leer = lebend'))}" autocomplete="off" enterkeyhint="next"></label>
          <label class="field"><span>${esc(t('Sterbeort'))}</span><input name="death_place" list="ft-places" autocomplete="off" ${NAME_ATTRS} enterkeyhint="done"></label>
        </div>
      </div>
      <div class="tab" data-pane="existing" ${allowNew ? 'hidden' : ''}>
        <input class="search-input" type="search" placeholder="${esc(t('Name suchen …'))}" aria-label="${esc(t('Name suchen …'))}" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search">
        <div class="pick-list"></div>
      </div>
      <p class="field-err pick-err" role="alert" hidden></p>`;
    let tab = allowNew ? 'new' : 'existing';
    const FORM = ['first_name', 'last_name', 'birth_date', 'birth_place', 'death_date', 'death_place'];
    for (const n of FORM) if (prefill?.[n]) $(`[name=${n}]`, body).value = prefill[n];
    const typed = () => Object.fromEntries(FORM.map(n => [n, $(`[name=${n}]`, body).value.trim()]));
    const list = $('.pick-list', body);
    const renderList = q => {
      // Erst ausschließen, dann kürzen – sonst bleibt die Liste bei vielen Ausschlüssen leer
      const res = (q ? St.searchPersons(q, Infinity) : St.personsSorted()).filter(p => !ex.has(p.id)).slice(0, 60);
      list.innerHTML = res.map(p => `<button type="button" class="pick-row" data-id="${esc(p.id)}">${avatar(p, 28)}<span class="pick-text"><b>${esc(St.fullName(p))}</b><small>${esc(St.personHint(p)) || '&nbsp;'}</small></span></button>`).join('')
        || `<p class="muted center">${esc(t('Keine Treffer'))}</p>`;
    };
    body.addEventListener('click', e => {
      const tb = e.target.closest('[data-tab]');
      if (tb) {
        tab = tb.dataset.tab;
        segSelect(tb);
        $$('[data-pane]', body).forEach(p => { p.hidden = p.dataset.pane !== tab; });
        if (tab === 'existing') { renderList($('.search-input', body).value); $('.search-input', body).focus(); }
        return;
      }
      const gb = e.target.closest('[data-g]');
      if (gb) { g = gb.dataset.g; segSelect(gb); return; }
      const rb = e.target.closest('[data-relate]');
      if (rb) { if (!busy) { finish({ relate: rb.dataset.relate, prefill: { ...typed(), gender: g } }); m.close(); } return; }
      const row = e.target.closest('.pick-row');
      if (row && !busy) {
        commit({ id: row.dataset.id }).then(ok => { if (ok) m.close(); });
      }
    });
    // Speichern im Dialog (save): bei Fehler offen bleiben, Eingaben behalten, Fehler im Dialog zeigen
    let busy = false;
    const errBox = $('.pick-err', body);
    const commit = async choice => {
      if (!save) { finish(choice); return true; }
      busy = true;
      errBox.hidden = true;
      try {
        const result = await save(choice);
        finish({ ...choice, result });
        return true;
      } catch (err) {
        console.error(err);
        errBox.textContent = `${t('Nicht gespeichert – bitte erneut versuchen.')} ${err?.message || ''}`.trim();
        errBox.hidden = false;
        errBox.scrollIntoView?.({ block: 'nearest' });
        return false;
      } finally { busy = false; }
    };
    $('.search-input', body).addEventListener('input', e => renderList(e.target.value));
    if (!allowNew) renderList('');
    const m = modal({
      title, body, width: 520,
      dirty: FORM.some(n => prefill?.[n] && !(n === 'last_name' && prefill[n] === lastName)),
      buttons: allowNew ? [
        { label: t('Abbrechen'), onClick: () => finish(null) },
        {
          label: t('Hinzufügen'), primary: true, onClick: async () => {
            if (tab !== 'new') { toast(t('Bitte eine Person in der Liste anklicken')); return false; }
            const v = n => $(`[name=${n}]`, body).value.trim();
            if (!v('first_name') && !v('last_name')) { fieldError($('[name=first_name]', body), t('Bitte einen Namen eingeben')); return false; }
            if (!(await confirmDates([[t('Geburt (Datum)'), v('birth_date'), $('[name=birth_date]', body)], [t('Tod (Datum)'), v('death_date'), $('[name=death_date]', body)]]))) return false;
            return commit({ data: { ...typed(), gender: g } });
          },
        },
      ] : [{ label: t('Abbrechen'), onClick: () => finish(null) }],
      onClose: () => { if (!done) resolve(null); },
    });
    // Eingabetaste: ins nächste Feld, erst im letzten Feld „Hinzufügen“ (Handy-Tastatur: enterkeyhint next/done).
    // Nach einem Tick, damit eine gewählte Ortsvorschlag-Zeile (datalist) noch übernommen wird.
    const order = $$('[data-pane="new"] input', body);
    order.forEach((inp, i) => inp.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.isComposing || tab !== 'new') return;
      e.preventDefault();
      const next = order[i + 1];
      setTimeout(() => { if (next) { next.focus(); next.select?.(); } else $('.modal-foot .primary', m.el)?.click(); }, 0);
    }));
    syncSeg($('.seg.tabs', body));
    syncSeg($('.gender-seg', body));
    bindDateHint($('[name=birth_date]', body));
    bindDateHint($('[name=death_date]', body));
  });
}

/**
 * Wandelt das Ergebnis von pickPerson in Batch-Operationen um.
 * Gibt {ops, ref} zurück; ref ist die Person-ID oder "$n" für die neue Person.
 */
export function personOps(choice, ops = []) {
  if (choice.id) return { ops, ref: choice.id };
  const d = choice.data;
  const ref = `$${ops.length}`;
  ops.push({ op: 'create', entity: 'persons', data: { first_name: d.first_name, last_name: d.last_name, gender: d.gender } });
  for (const [type, date, pl] of [['BIRT', d.birth_date, d.birth_place], ['DEAT', d.death_date, d.death_place]]) {
    if (!date && !pl) continue;
    const placeRef = placeOps(pl, ops);
    ops.push({ op: 'create', entity: 'events', data: { person_id: ref, type, date: date || '', place_id: placeRef } });
  }
  return { ops, ref };
}

// ---------- Orte ----------

const LAND = { turkiye: 'turkei', turkey: 'turkei', almanya: 'deutschland', germany: 'deutschland' }; // i18n-ignore (Erkennungsmuster)
/**
 * Ortsname zum Vergleichen: Groß/klein, ı/İ und Akzente egal („istanbul“ = „İstanbul“, „cankiri“ = „Çankırı“). Bewusst nicht
 * St.normSearch: dessen Umschreibung ae/oe/ue würde verschiedene Orte gleichsetzen („Aue“ und „Au“).
 */
export function foldPlace(s) {
  const x = String(s ?? '').replace(/İ/g, 'i').toLowerCase().replace(/ı/g, 'i').replace(/ß/g, 'ss')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[\s,.;/()-]+/g, ' ').trim();
  return LAND[x] || x;
}
/** Vorhandener Ort zu einem getippten Text: genaue Schreibweise zuerst, ähnliche nur, wenn genau ein Ort passt. */
export function findPlaceByText(text) {
  const q = (text || '').trim().toLowerCase();
  if (!q) return null;
  const exact = S.data.places.find(p => St.placeName(p).toLowerCase() === q)
    || S.data.places.find(p => (p.name || '').toLowerCase() === q);
  if (exact) return exact;
  const only = list => (list.length === 1 ? list[0] : null);
  const whole = foldPlace(text);
  const [name, ...more] = text.split(',').map(foldPlace).filter(Boolean);
  if (!name) return null;
  // „Istanbul, Türkei“ passt zu „İstanbul, İstanbul, Türkei“: gleicher Ort, jede weitere Angabe kommt vor
  return only(S.data.places.filter(p => foldPlace(St.placeName(p)) === whole))
    || only(S.data.places.filter(p => foldPlace(p.name) === name && more.every(x => [p.county, p.state, p.country].some(y => foldPlace(y) === x))));
}
export function parsePlaceText(text) {
  const parts = text.split(',').map(s => s.trim()).filter(Boolean);
  const n = parts.length;
  const p = { name: parts[0] || '' };
  if (n >= 2) p.country = parts[n - 1];
  if (n >= 3) p.state = parts[n - 2];
  if (n >= 4) p.county = parts.slice(1, n - 2).join(', ');
  return p;
}
/** Fügt ggf. eine Ort-Anlage zu ops hinzu und liefert die Referenz (ID, "$n" oder null). */
export function placeOps(text, ops) {
  if (!text || !text.trim()) return null;
  const ex = findPlaceByText(text);
  if (ex) return ex.id;
  const data = parsePlaceText(text);
  // Gleicher neuer Ort schon in diesem Batch (z. B. Geburts- = Sterbeort)? Dann wiederverwenden.
  const same = d => ['name', 'county', 'state', 'country'].every(k => foldPlace(d[k]) === foldPlace(data[k]));
  const i = ops.findIndex(o => o.op === 'create' && o.entity === 'places' && same(o.data || {}));
  if (i >= 0) return `$${i}`;
  ops.push({ op: 'create', entity: 'places', data });
  return `$${ops.length - 1}`;
}
/** Liefert eine Orts-ID für den Text (legt den Ort an, falls nötig). meta wird an das Änderungsereignis weitergegeben. */
export async function ensurePlace(text, meta = {}) {
  if (!text || !text.trim()) return null;
  const ex = findPlaceByText(text);
  if (ex) return ex.id;
  const row = await St.create('places', parsePlaceText(text), { silent: true, ...meta });
  refreshPlaceList();
  return row.id;
}
export function refreshPlaceList() {
  let dl = $('#ft-places');
  if (!dl) { dl = document.createElement('datalist'); dl.id = 'ft-places'; document.body.append(dl); }
  dl.innerHTML = S.data.places.map(p => `<option value="${esc(St.placeName(p))}">`).join('');
}

// ---------- Sonstiges ----------

export function download(filename, content, mime = 'text/plain') {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

/** „in Ankara“ – auf Türkisch mit Endung („Ankara'da“). */
export const inPlace = pl => (getLang() === 'tr' ? trCase(pl, 'loc') : t('in {ort}', { ort: pl }));

export function fmtEvent(ev, { long = false } = {}) {
  if (!ev) return '';
  const pl = St.eventPlace(ev, { short: !long });
  const date = fmtDate(ev.date);
  return date && pl ? t('{datum} in {ort}', { datum: date, ort: pl }) : date || (pl ? inPlace(pl) : '');
}

export function emptyState(title, text = '', action = '') {
  return `<div class="empty"><h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}${action}</div>`;
}

/**
 * Adresse zeigt auf eine Person, die es (hier) nicht gibt: einmal frisch nachladen – vielleicht wurde sie gerade erst
 * angelegt –, dann ein Hinweis. Gelöscht und nicht freigegeben klingen gleich, sonst verriete er, dass es sie gibt.
 */
export function personMissing(el, id) {
  const start = St.startPerson();
  el.innerHTML = St.lookUpPerson(id) ? emptyState(t('Wird geladen …'))
    : emptyState(t('Person nicht gefunden'), t('Sie wurde gelöscht oder ist für dich nicht freigegeben.'),
      start ? `<div class="btn-row" style="justify-content:center;margin-top:12px"><a class="btn primary" href="#/family/${esc(start.id)}">${icon('home', 14)} ${esc(t('Zur Hauptperson'))}</a></div>` : '');
}

/** Dateiauswahl des Geräts. capture: am Handy gleich die Kamera (ein Bild). */
export function pickFile(accept = 'image/*,application/pdf,audio/*,video/*', { capture = false } = {}) {
  return new Promise(resolve => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = accept;
    if (capture) inp.setAttribute('capture', 'environment'); else inp.multiple = true;
    inp.onchange = () => resolve([...inp.files]);
    inp.click();
  });
}

/**
 * Blättern in einem Foto-Dialog: Knöpfe, Pfeiltasten, Wischen. md = modal(), step(-1 | 1) zeigt das nächste Foto. Nach jedem
 * Zeichnen den Rückgabewert .nav an .media-big hängen, beim Schließen .stop() aufrufen.
 */
export function photoPager(md, step) {
  const nav = document.createElement('div');
  nav.className = 'media-nav';
  nav.innerHTML = [[-1, 'back', t('Vorheriges Foto')], [1, 'forward', t('Nächstes Foto')]]
    .map(([d, ic, label]) => `<button type="button" data-step="${d}" title="${esc(label)}" aria-label="${esc(label)}">${icon(ic, 20)}</button>`).join('');
  nav.addEventListener('click', e => { const b = e.target.closest('[data-step]'); if (b) step(+b.dataset.step); });
  const onKey = e => {
    if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    // Nur im obersten Dialog; in Textfeldern bewegen die Pfeile den Cursor
    if ([...document.querySelectorAll('body > .modal-wrap')].pop() !== md.el || e.target.closest?.('input, textarea, select')) return;
    e.preventDefault();
    step(e.key === 'ArrowLeft' ? -1 : 1);
  };
  // Mit zwei Fingern vergrößert: Wischen verschiebt den Ausschnitt, statt zu blättern
  const zoomed = () => (window.visualViewport?.scale || 1) > 1.05;
  const onZoom = () => md.body.classList.toggle('zoomed', zoomed());
  let swipe = null;
  const slide = x => { const img = $('.media-big img', md.body); if (img) img.style.transform = x ? `translateX(${Math.round(x)}px)` : ''; };
  const endSwipe = e => {
    if (!swipe || swipe.id !== e.pointerId) return;
    const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
    swipe = null;
    slide(0);
    if (e.type === 'pointerup' && Math.abs(dx) > 45 && Math.abs(dx) > 1.5 * Math.abs(dy)) step(dx < 0 ? 1 : -1);
  };
  document.addEventListener('keydown', onKey);
  window.visualViewport?.addEventListener('resize', onZoom);
  md.body.addEventListener('pointerdown', e => {
    slide(0);
    swipe = e.pointerType !== 'mouse' && e.isPrimary && !zoomed() && e.target.closest('.media-big') ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null;
  });
  md.body.addEventListener('pointermove', e => { if (swipe?.id === e.pointerId) slide((e.clientX - swipe.x) * .6); });
  md.body.addEventListener('pointerup', endSwipe);
  md.body.addEventListener('pointercancel', endSwipe);
  return { nav, stop() { document.removeEventListener('keydown', onKey); window.visualViewport?.removeEventListener('resize', onZoom); } };
}

/** Bild im Browser verkleinern (Vorschaubilder, Fotos an Vorschlägen, Offline-Datei). grund: Farbe hinter durchsichtigen Stellen (JPEG kennt keine). */
export function resizeImage(file, max = 360, grund = '') {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      const g = c.getContext('2d');
      if (grund) { g.fillStyle = grund; g.fillRect(0, 0, c.width, c.height); }
      g.drawImage(img, 0, 0, c.width, c.height);
      c.toBlob(b => (b ? resolve(b) : reject(new Error(t('Bild konnte nicht verkleinert werden')))), 'image/jpeg', 0.85);
      URL.revokeObjectURL(img.src);
    };
    img.onerror = () => reject(new Error(t('Bildformat wird vom Browser nicht unterstützt')));
    img.src = URL.createObjectURL(file);
  });
}


// ---------- Zeit, Zwischenablage ----------

const pad2 = n => String(n).padStart(2, '0');
const DAY = { day: '2-digit', month: '2-digit', year: 'numeric' };
/** „03.11.2026, 14:05“ (en: „03/11/2026, 14:05“, tr: „03.11.2026 14:05“; leer bei ungültigem Wert). */
export function fmtDateTime(v, { seconds = false } = {}) {
  if (!v) return '';
  const d = new Date(typeof v === 'number' && v < 1e12 ? v * 1000 : v);
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleString(locale(), { ...DAY, hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...(seconds ? { second: '2-digit' } : {}) });
}
/** Hinweis für Administratoren, solange der E-Mail-Versand gestört ist (trouble aus GET /api/mail, sonst leer). home: mit Weg zur Testmail. */
export const mailNotice = (m, { home = false } = {}) => (m ? `<section class="mail-trouble" role="status">
    <h3>${icon('mail', 15)} ${esc(t('Die App kann gerade keine E-Mails verschicken'))}</h3>
    <p>${esc(t('Seit {datum} kommen Einladungen, Links für ein neues Passwort und der Familienbrief nicht an.', { datum: fmtDateTime(m.since) }))} ${esc(m.text)}</p>
    <p><b>${esc(t('Was tun?'))}</b> ${esc(m.advice)}</p>
    <p class="muted small">${esc(t('Einladungen kannst du solange als Link weitergeben. Dieser Hinweis verschwindet von selbst, sobald es wieder geht.'))}</p>
    ${home ? `<a class="btn small" href="#/settings?mail">${esc(t('Mit einer Testmail prüfen'))}</a>` : ''}
  </section>` : '');
/** Kennzeichen an allem, was über den KI-Zugang kam (Änderungen, Vorschläge), und der Name dazu. */
export const kiChip = () => `<span class="chip ki-chip" title="${esc(t('Kam von einem KI-Programm'))}">${icon('ki', 12)} ${esc(t('KI'))}</span>`;
export const kiName = name => t('KI-Zugang „{name}“', { name });
/** Reiter über den beiden Protokollen: Änderungen und Zugriffe. */
export const logTabs = on => `<div class="seg ad-tabs" role="tablist">${[['history', t('Änderungen')], ['access', t('Zugriffe')]].map(([v, l]) => `<button type="button" role="tab" data-log="${v}" aria-selected="${v === on}"${v === on ? ' class="on"' : ''}>${esc(l)}</button>`).join('')}</div>`;
export const bindLogTabs = el => $('.ad-tabs', el).addEventListener('click', e => { const b = e.target.closest('[data-log]:not(.on)'); if (b) window.FT.go(`#/${b.dataset.log}`); });
/** „gerade eben“, „vor 5 Min.“, „gestern“, „vor 3 Tagen“, sonst Datum. */
export function relTime(v) {
  if (!v) return '';
  const d = new Date(typeof v === 'number' && v < 1e12 ? v * 1000 : v);
  if (Number.isNaN(d.getTime())) return String(v);
  const s = (Date.now() - d.getTime()) / 1000;
  if (s < 60) return t('gerade eben');
  if (s < 3600) return t('vor {n} Min.', { n: Math.floor(s / 60) });
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const days = Math.floor((today - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
  const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (days <= 0) return t('heute, {zeit}', { zeit: time });
  if (days === 1) return t('gestern, {zeit}', { zeit: time });
  if (days < 7) return tn(days, 'vor {n} Tag', 'vor {n} Tagen');
  return d.toLocaleDateString(locale(), DAY);
}
/** Lizenz und Quelltext (AGPL § 13: wer die App im Netz nutzt, muss an ihren Quelltext kommen) – ohne Adresse in marke.js ''. */
export const sourceNote = () => (QUELLTEXT ? `<p class="source-note small">${esc(t('Freie Software (AGPL-3.0)'))} · <a href="${esc(QUELLTEXT)}" target="_blank" rel="noopener noreferrer">${esc(t('Quelltext'))}</a></p>` : '');

/** Text in die Zwischenablage (mit Rückfall für ältere Browser / http ohne Clipboard-API). */
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* Rückfall */ }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
  document.body.append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}
// Erweiterungen für Aufklappmenüs: fn(anchor, items) → items (z. B. „Aktualisieren“ im Benutzermenü, app.js)
const menuExtensions = new Set();
export function extendMenus(fn) { menuExtensions.add(fn); return () => menuExtensions.delete(fn); }
let openMenu = null;

/**
 * Kleines Aufklappmenü an einem Knopf: items = [{label, icon?, danger?, onClick} | '-' | {header}].
 * Tastatur: ↑/↓, Pos1/Ende, Escape (Fokus zurück an den Knopf), Tab schließt. Der Knopf bekommt aria-expanded;
 * ein zweiter Klick auf denselben Knopf schließt das Menü.
 */
export function popupMenu(anchor, items, { align = 'left', up = false } = {}) {
  if (openMenu) {
    const prev = openMenu;
    prev.close();
    if (prev.anchor === anchor && Date.now() - prev.at > 150) return { el: prev.el, close: () => {} };
  }
  document.querySelectorAll('.pop-menu').forEach(m => m.remove());
  for (const fn of menuExtensions) { try { items = fn(anchor, items) || items; } catch (e) { console.error(e); } }
  const menu = document.createElement('div');
  menu.className = 'pop-menu';
  menu.setAttribute('role', 'menu');
  menu.innerHTML = items.map((it, i) => (it === '-' ? '<hr>' : it.header ? `<div class="pop-head">${it.header}</div>`
    : `<button type="button" role="menuitem" tabindex="-1" data-i="${i}" class="${it.danger ? 'danger' : ''}"${it.disabled ? ' disabled' : ''}>${it.icon ? icon(it.icon, 15) : ''}<span>${esc(it.label)}</span></button>`)).join('');
  document.body.append(menu);
  anchor.setAttribute('aria-expanded', 'true');
  if (!anchor.hasAttribute('aria-haspopup')) anchor.setAttribute('aria-haspopup', 'menu');
  const r = anchor.getBoundingClientRect();
  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  let left = align === 'right' ? r.right - mw : r.left;
  left = Math.max(8, Math.min(left, window.innerWidth - mw - 8));
  let top = up ? r.top - mh - 6 : r.bottom + 6;
  if (top + mh > window.innerHeight - 8) top = Math.max(8, r.top - mh - 6);
  if (top < 8) top = 8;
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  const state = { anchor, el: menu, at: Date.now(), close: null };
  const close = () => {
    menu.remove();
    anchor.setAttribute('aria-expanded', 'false');
    document.removeEventListener('mousedown', onDoc, true);
    document.removeEventListener('keydown', onKey, true);
    if (openMenu === state) openMenu = null;
  };
  state.close = close;
  openMenu = state;
  const onDoc = e => { if (!menu.contains(e.target) && !anchor.contains(e.target)) close(); };
  const btns = () => [...menu.querySelectorAll('button[role=menuitem]:not([disabled])')];
  const onKey = e => {
    if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); anchor.focus?.(); return; }
    if (e.key === 'Tab') { close(); return; }
    const list = btns();
    if (!list.length) return;
    const i = list.indexOf(document.activeElement);
    let next = null;
    if (e.key === 'ArrowDown') next = list[(i + 1) % list.length];
    else if (e.key === 'ArrowUp') next = list[(i - 1 + list.length) % list.length];
    else if (e.key === 'Home') next = list[0];
    else if (e.key === 'End') next = list[list.length - 1];
    if (next) { e.preventDefault(); e.stopPropagation(); next.focus(); }
  };
  setTimeout(() => { document.addEventListener('mousedown', onDoc, true); document.addEventListener('keydown', onKey, true); }, 0);
  menu.addEventListener('click', e => {
    const b = e.target.closest('[data-i]');
    if (!b) return;
    close();
    items[+b.dataset.i].onClick?.();
  });
  btns()[0]?.focus();
  return { el: menu, close };
}
