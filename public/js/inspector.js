// Bearbeitungsleiste (rechts): Person bearbeiten – Namen, Ereignisse, Fakten, Beziehungen,
// Notizen, Medien, Quellen, To-Dos. Speichert automatisch – sicher über St.saveField (je Datensatz nacheinander,
// Warteschlange bei Funkloch/abgelaufener Sitzung, Statuszeile „Speichert … / Gespeichert ✓ / Nicht gespeichert“).
// Datum und Ort speichern erst beim Verlassen des Feldes (change/Enter), Freitext verzögert.
import * as St from './store.js';
import { S } from './store.js';
import { eventType, eventTypes, typeLabel, genderLabel, NAME_TYPES, FAMILY_REL_TYPES, CHILD_REL_TYPES } from './types.js';
import { parseDate, formatLong, fmtDate, fmtDateLong, normalizeDate, dateIssue } from './dates.js';
import { t, tn, N_, getLang, locale, compare } from './i18n.js';
import { trCase } from './tr-grammar.js';
import {
  $, $$, esc, icon, avatar, genderSymbol, genderClass, toast, errorToast, modal,
  confirmDialog, personLink, ensurePlace, resizeImage, pickFile, refreshPlaceList, pickPerson, dateIssueText,
  placeholder, hiddenNote,
} from './ui.js';
import { householdOnly, canUnlinkChild } from './relatives.js';
import { initConflicts, openConflict } from './conflict.js';
import { relationship } from './kinship.js';

const QUALITY = [N_('Unzuverlässig'), N_('Fraglich'), N_('Sekundärquelle'), N_('Primärquelle')];
const dateHint = () => `<div class="ev-hint warn">${esc(t('Datum nicht erkannt – wird als Text gespeichert'))}</div>`;
/** Fehler beim Speichern melden – nicht, wenn die Änderung in der Warteschlange liegt (Statuszeile zeigt das). */
export const saveError = e => { if (!e?.queued && e?.status !== 401) errorToast(e); };

// ---------- Eigenes Stylesheet, Vorschläge-Modul ----------

/** css/edit.css nachladen, falls index.html es (noch) nicht einbindet. */
function ensureEditStyle() {
  if (typeof document === 'undefined' || document.querySelector('link[href*="edit.css"], style[data-href*="edit.css"]')) return;
  const l = document.createElement('link');
  l.rel = 'stylesheet';
  l.href = '/css/edit.css';
  document.head.append(l);
}

let suggestMod = null;
/** Vorschläge („Korrektur oder Ergänzung senden“) – fehlt das Modul, bleibt der Knopf verborgen. */
function loadSuggest() {
  suggestMod ||= import('./suggest.js').catch(() => null);
  return suggestMod;
}
/** Vorschlag-Knöpfe ([data-suggest]) im Container zeigen, wenn das Modul da ist und das Ziel vorschlagbar ist. */
async function revealSuggest(root) {
  const btns = $$('[data-suggest]', root);
  if (!btns.length) return;
  const m = await loadSuggest();
  for (const b of btns) {
    let ok = false;
    try { ok = !!m?.canSuggest?.({ personId: b.dataset.pid || undefined, familyId: b.dataset.fid || undefined }); } catch { ok = false; }
    b.hidden = !ok;
  }
}
/** Vorschlag öffnen; false, wenn das Modul fehlt oder das Ziel nicht vorschlagbar ist. */
async function openSuggestion({ personId, familyId, field, current, question, photos } = {}) {
  const m = await loadSuggest();
  try {
    if (!m?.canSuggest?.({ personId, familyId })) return false;
    await m.openSuggest({ personId, familyId, field, current, question, photos });
    return true;
  } catch (e) { errorToast(e); return true; }
}

/**
 * „Foto schicken“ für alle, die hier nicht selbst hochladen dürfen: Es geht als Vorschlag an die Administratoren. Die
 * Offline-Datei hat dafür keinen Server; bei Anonymisierten bleibt der Knopf verborgen (revealSuggest).
 */
const photoTile = p => (St.offline() || p.anonymized ? '' : `<button type="button" class="media-add" data-act="photo-send" data-suggest data-pid="${esc(p.id)}" hidden title="${esc(t('Foto an den Administrator schicken'))}">${icon('camera', 20)}<span>${esc(t('Foto schicken'))}</span></button>`);

// ---------- Speicherstatus (Kopf der Leiste) und markierte Felder ----------

let savedFlash = 0;
let savedTimer = null;
// Datumseingaben, die wegen einer Meldung (unmöglich/unplausibel) noch nicht gespeichert sind: Ereignis-ID → Eingabe
const heldDates = new Map();
function statusHTML() {
  const failed = St.failedCount(), pending = St.pendingCount();
  if (St.conflictCount()) {
    return `<button type="button" class="save-state failed" data-act="save-conflict"><span aria-hidden="true">⇄</span><span>${esc(t('Zwei Fassungen – bitte entscheiden'))}</span></button>`;
  }
  if (failed) {
    return `<button type="button" class="save-state failed" data-act="save-retry"><span aria-hidden="true">↻</span><span>${esc(t('Nicht gespeichert – erneut versuchen'))}</span></button>`;
  }
  if (pending) return `<span class="save-state saving"><i class="spin" aria-hidden="true"></i>${esc(t('Speichert …'))}</span>`;
  if (savedFlash) return `<span class="save-state saved">${esc(t('Gespeichert ✓'))}</span>`;
  return '';
}
function paintStatus() {
  for (const box of $$('.save-status')) {
    const html = statusHTML();
    if (box.dataset.html !== html) { box.innerHTML = html; box.dataset.html = html; }
  }
  // Punkt am Stift-Knopf, solange etwas wartet oder nicht gespeichert ist (auch bei geschlossener Leiste)
  const pen = document.getElementById('btn-inspector');
  if (pen) {
    const stuck = St.failedCount() + St.conflictCount() > 0;
    pen.classList.toggle('has-unsaved', stuck);
    pen.classList.toggle('has-pending', !stuck && St.pendingCount() > 0);
  }
}
/**
 * Feld eines offenen Werts: Personenfeld, weiterer Name, Ereignisfeld, Familiennotiz; in den Ansichten Quellen, Orte,
 * Medien, To-Dos und Etiketten tragen Bereich bzw. Zeile data-rec="entität:id" und das Feld data-f/-mf/-lf.
 */
function fieldEls(entity, id, f) {
  const sel = {
    persons: `[data-pid="${CSS.escape(id)}"] [data-pf="${CSS.escape(f)}"]`,
    names: `[data-name="${CSS.escape(id)}"] [data-nf="${CSS.escape(f)}"]`,
    events: `[data-ev="${CSS.escape(id)}"] [data-ef="${CSS.escape(f === '$place' ? 'place' : f)}"]`,
    families: `[data-fam="${CSS.escape(id)}"] [data-ff="${CSS.escape(f)}"]`,
  }[entity] || `[data-rec="${CSS.escape(`${entity}:${id}`)}"] :is([data-f="${CSS.escape(f)}"], [data-mf="${CSS.escape(f)}"], [data-lf="${CSS.escape(f)}"])`;
  return $$(sel);
}
/** Umgekehrt: Zu welchem Datensatz und Feld gehört ein Eingabefeld? { entity, id, f } oder null. */
function fieldKey(inp) {
  const d = inp.dataset, up = a => inp.closest(`[data-${a}]`)?.dataset[a];
  if (d.pf) return { entity: 'persons', id: up('pid'), f: d.pf };
  if (d.nf) return { entity: 'names', id: up('name'), f: d.nf };
  if (d.ef) return { entity: 'events', id: up('ev'), f: d.ef === 'place' ? '$place' : d.ef };
  if (d.ff) return { entity: 'families', id: up('fam'), f: d.ff };
  const [entity, id] = (up('rec') || '').split(':');
  return id ? { entity, id, f: d.f || d.mf || d.lf } : null;
}
/** Wert eines Felds, wie er im Eingabefeld steht. */
const shownValue = (f, row) => (f === '$place' ? St.eventPlace(row) : f === 'date' ? fmtDate(row.date) : String(row[f] ?? '')).replace(/\r\n?/g, '\n');
const isText = inp => inp.defaultValue != null && inp.type !== 'checkbox' && inp.type !== 'radio';
/**
 * Textfelder nachziehen, wenn jemand anderes etwas geändert hat (kommt mit der Antwort auf eine eigene Änderung oder beim
 * Nachladen mit). defaultValue = Stand, auf dem das Getippte aufbaut. Wo etwas Ungespeichertes steht, bleibt das Feld.
 */
function refreshFields() {
  for (const inp of $$('[data-pf], [data-nf], [data-ef], [data-ff], [data-rec] [data-f], [data-rec] [data-mf], [data-rec] [data-lf]')) {
    const k = isText(inp) && fieldKey(inp), row = k && S.byId[k.entity]?.get(k.id);
    if (!row) continue;
    const shown = shownValue(k.f, row);
    if (inp.defaultValue === shown || k.f in St.pendingFields(k.entity, k.id)) continue;
    if (inp.value !== shown) {
      if (inp.value !== inp.defaultValue) continue; // Getipptes, das (noch) nicht gespeichert ist
      const at = document.activeElement === inp ? [inp.selectionStart, inp.selectionEnd] : null;
      inp.value = shown;
      if (at) try { inp.setSelectionRange(...at); } catch { /* Feldart ohne Auswahl */ }
    }
    inp.defaultValue = shown;
  }
}
/** Entschiedene Fassung (conflict.js) in die sichtbaren Felder schreiben. */
function setField(entity, id, f, value) {
  const shown = f === 'date' ? fmtDate(value) : String(value ?? '');
  for (const inp of fieldEls(entity, id, f)) { inp.value = shown; inp.defaultValue = shown; }
}
/** Für Ansichten mit eigenen Eingabefeldern (Quellen, Orte …): offene Werte und Statuszeile nach dem Zeichnen herstellen. */
export function syncFields() { paintStatus(); markPending({ restore: true }); }

// ---------- Zurückgehaltene Datumseingaben (unmöglich/unplausibel) nicht still verlieren ----------

/** Noch vorhandene Ereignisse mit zurückgehaltenem Datum (gelöschte zählen nicht), wahlweise einer Person bzw. Familie. */
function heldEvents({ pid = null, fid = null } = {}) {
  for (const id of [...heldDates.keys()]) if (!S.byId.events.has(id)) heldDates.delete(id);
  return [...heldDates.keys()].map(id => S.byId.events.get(id)).filter(ev => (!pid || ev.person_id === pid) && (!fid || ev.family_id === fid));
}
let heldAsked = ''; // schon einmal angehalten: Ereignis und Eingabe
const heldToasts = new Map(); // Ereignis-ID → Hinweis schließen
/** Hinweis auf ein nicht gespeichertes Datum – ersetzt einen noch sichtbaren zum selben Ereignis, statt ihn zu stapeln. */
function heldToast(evId, datum, ms, opts) {
  heldToasts.get(evId)?.();
  heldToasts.set(evId, toast(t('Das Datum „{datum}“ ist noch nicht gespeichert – bitte prüfen.', { datum }), 'error', ms, opts));
}
/**
 * „Fertig“ getippt: Steht im Bereich root noch ein Datum, das nicht gespeichert ist, einmal anhalten, ins Feld springen und
 * es sagen (true). Beim zweiten Mal darf geschlossen werden – dann erinnert heldNotice().
 */
export function holdForDate(root) {
  const ae = document.activeElement;
  if (ae && root?.contains(ae) && ae.matches('input, textarea')) ae.blur(); // „change“ prüft das Datum erst beim Verlassen
  const inp = root && $$('[data-ef=date][aria-invalid]', root).find(x => heldDates.has(x.closest('[data-ev]')?.dataset.ev));
  if (!inp) return false;
  const evId = inp.closest('[data-ev]').dataset.ev, key = `${evId}|${inp.value}`;
  if (heldAsked === key) return false;
  heldAsked = key;
  heldToast(evId, inp.value, 8000);
  inp.scrollIntoView({ block: 'center' });
  inp.focus({ preventScroll: true });
  return true;
}
/** Leiste zu, andere Person oder Familien-Dialog zu, obwohl ein Datum nicht gespeichert ist: melden, mit Weg zurück. */
export function heldNotice({ pid = null, fid = null }) {
  const ev = heldEvents({ pid, fid })[0];
  if (!ev) return;
  heldToast(ev.id, heldDates.get(ev.id), 12000, {
    action: t('Zurück zum Datum'),
    onAction: async () => {
      if (fid) await editFamily(fid); else window.FT.editPerson(pid);
      setTimeout(() => { const inp = $(`[data-ev="${CSS.escape(ev.id)}"] [data-ef=date]`); inp?.scrollIntoView({ block: 'center' }); inp?.focus({ preventScroll: true }); }, 250);
    },
  });
}

/** Anlegen-Knöpfe: Ein Doppeltipp legt nicht doppelt an – je Aktion gesperrt, bis kurz nach der Antwort (der Knopf ist dann neu gezeichnet). */
const running = new Set();
export async function once(key, fn) {
  if (running.has(key)) return undefined;
  running.add(key);
  let wait = 0;
  try { const r = await fn(); wait = 600; return r; } finally { setTimeout(() => running.delete(key), wait); }
}
/**
 * Offene Werte nach dem Neuzeichnen wieder in die Felder schreiben (sonst stünde dort der alte Stand) und markieren:
 * gelb = wird gespeichert, rot = nicht gespeichert.
 */
function markPending({ restore = false } = {}) {
  if (restore) {
    for (const [evId, v] of heldDates) {
      for (const inp of $$(`[data-ev="${CSS.escape(evId)}"] [data-ef=date]`)) {
        if (document.activeElement !== inp) inp.value = v;
        paintDateHint(inp, 'held');
      }
    }
  }
  for (const x of $$('.f-unsaved, .f-saving')) { x.classList.remove('f-unsaved', 'f-saving'); if (x.dataset.unsavedTitle != null) { x.title = x.dataset.unsavedTitle; delete x.dataset.unsavedTitle; } }
  for (const it of St.pendingList()) {
    const vals = St.pendingFields(it.entity, it.id);
    for (const f of it.fields) {
      for (const inp of fieldEls(it.entity, it.id, f)) {
        const pv = vals[f];
        if (restore && pv && document.activeElement !== inp) {
          if (inp.type === 'checkbox') inp.checked = !!+pv.value;
          else if (inp.value !== String(pv.value ?? '')) inp.value = String(pv.value ?? '');
        }
        inp.classList.add(pv?.failed ? 'f-unsaved' : 'f-saving');
        if (pv?.failed) { inp.dataset.unsavedTitle = inp.title || ''; inp.title = t('Nicht gespeichert'); }
      }
    }
  }
}

if (typeof document !== 'undefined') {
  ensureEditStyle();
  // Ortsfeld: Text → Ort (legt ihn bei Bedarf an); verglichen wird beim erneuten Senden der Ortsname
  St.setFieldResolver('events', '$place', {
    patch: async (text, { source } = {}) => ({ place_id: await ensurePlace(text, { source }) }),
    current: row => St.eventPlace(row),
  });
  // Mediendatum (views/media.js): in der Sprache der Oberfläche getippt, gespeichert wird die deutsche Schreibweise
  St.setFieldResolver('media', 'date', { patch: async v => ({ date: normalizeDate(v) }), current: row => row?.date });
  St.on('save', s => {
    if (s.state === 'saved') {
      savedFlash = Date.now();
      clearTimeout(savedTimer);
      savedTimer = setTimeout(() => { savedFlash = 0; paintStatus(); }, 2500);
    }
    if (s.state === 'saving' || s.state === 'failed' || s.state === 'error') { savedFlash = 0; }
    // Erneuter Versuch endgültig abgelehnt (z. B. keine Berechtigung mehr) – 404 meldet „pending-dropped“
    if (s.state === 'error' && s.orphan && s.error?.status !== 404) errorToast(s.error);
    // Eben gespeichert: Darauf baut die nächste Eingabe auf
    if (s.state === 'saved' && s.row) {
      const open = St.pendingFields(s.entity, s.id);
      for (const f of s.fields) if (!(f in open)) for (const inp of fieldEls(s.entity, s.id, f)) if (isText(inp)) inp.defaultValue = shownValue(f, s.row);
      refreshFields();
    }
    paintStatus();
    markPending();
  });
  initConflicts(setField);
  St.on('conflict', () => { paintStatus(); markPending(); });
  St.on('change', refreshFields);
  St.on('change', e => {
    if (!e || e.source === 'refresh' || e.silent || !['create', 'delete', 'batch'].includes(e.op)) return;
    if (!document.querySelector('.save-status')) return;
    savedFlash = Date.now();
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => { savedFlash = 0; paintStatus(); }, 2500);
    paintStatus();
  });
  St.on('pending-dropped', ({ gone = 0, conflicts = 0 } = {}) => {
    if (gone) toast(tn(gone, 'Eine nicht gespeicherte Änderung wurde verworfen, weil der Eintrag nicht mehr existiert.', '{n} nicht gespeicherte Änderungen wurden verworfen, weil die Einträge nicht mehr existieren.'), 'error', 9000);
    if (conflicts) toast(tn(conflicts, 'Eine nicht gespeicherte Änderung wurde verworfen, weil jemand den Wert inzwischen geändert hat.', '{n} nicht gespeicherte Änderungen wurden verworfen, weil jemand die Werte inzwischen geändert hat.'), 'error', 9000);
  });
  St.on('refreshed', () => { refreshPlaceList(); toast(t('Aktualisiert'), 'ok', 2200); });
  // Seite wird verborgen/verlassen (Handy: App-Wechsel): Feld verlassen → „change“ speichert Datum/Ort, dann alles senden
  const leave = () => {
    const ae = document.activeElement;
    if (ae && ae.matches?.('#inspector input, #inspector textarea, .modal input, .modal textarea')) ae.blur();
    St.flushSaves();
  };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') leave(); });
  addEventListener('pagehide', leave);
  // „Fertig“ (Handy) bzw. Leiste schließen: sofort senden
  document.addEventListener('click', e => { if (e.target.closest?.('#btn-inspector')) St.flushSaves(); }, true);
  // Knöpfe der Statuszeile (Leiste, Familien-Dialog, Quellen, Orte …)
  document.addEventListener('click', e => {
    const b = e.target.closest?.('.save-status [data-act]');
    if (b?.dataset.act === 'save-retry') St.flushPending();
    else if (b?.dataset.act === 'save-conflict') openConflict();
  });
  addEventListener('beforeunload', e => { if (heldEvents().length) { e.preventDefault(); e.returnValue = ''; } });
}
/** „in Ankara“ – im Türkischen mit Ortsendung („Ankara'da“), die Übersetzung ist dort nur „{place}“. */
const inPlace = place => t('in {place}', { place: getLang() === 'tr' ? trCase(place, 'loc') : place });
/** Partnerrolle in der Liste (FAMILY_REL_TYPES) – leer, wenn unbekannt. */
const relTypeLabel = type => { const x = FAMILY_REL_TYPES.find(y => y.type === type); return x ? t(x.label) : ''; };
/** Kindschaftsverhältnis übersetzt (unbekannte Werte unverändert). */
const childRelLabel = rel => typeLabel(CHILD_REL_TYPES, rel);
/** Rolle eines Kindes bzw. Geschwisters nach Geschlecht. */
const childRole = c => (c.gender === 'M' ? t('Sohn') : c.gender === 'F' ? t('Tochter') : t('Kind'));
/**
 * Rolle eines Geschwisters von pid – wie auf der Startseite über relationship() (im Türkischen altersabhängig:
 * abla/ağabey statt kız/erkek kardeş); ohne Ergebnis die einfache Bezeichnung.
 */
const siblingRole = (s, pid) => {
  if (!s.half && pid) { try { const l = relationship(pid, s.person.id)?.label; if (l) return l; } catch { /* einfache Bezeichnung */ } }
  return s.half ? t('Halbgeschwister') : s.person.gender === 'M' ? t('Bruder') : s.person.gender === 'F' ? t('Schwester') : t('Geschwister||Rolle');
};
/** Alter im Kopf: „45 Jahre“ bzw. bei Verstorbenen „81 Jahre alt geworden“; bei ungefähren Daten mit „etwa“. */
const ageText = (age, living, approx = false) => (approx
  ? (living ? tn(age, 'etwa {n} Jahr', 'etwa {n} Jahre') : tn(age, 'etwa {n} Jahr alt geworden', 'etwa {n} Jahre alt geworden'))
  : (living ? tn(age, '{n} Jahr', '{n} Jahre') : tn(age, '{n} Jahr alt geworden', '{n} Jahre alt geworden')));
/** Beruht das Alter auf einem ungefähren Datum („um 1900“, „vor 1950“, „zw. 1940 und 1950“)? */
const approxDate = str => { const d = parseDate(str); return !!d && d.q !== '' && d.q !== 'text'; };
/** Zeile unter dem Namen: Lebensdaten · Alter (auch zum Auffrischen nach dem Ändern eines Datums). */
function headLine(p) {
  const age = St.age(p), living = St.isLiving(p);
  const approx = age != null && (approxDate(St.birthEvent(p)?.date) || (!living && approxDate(St.deathEvent(p)?.date)));
  return `${St.lifespan(p, { full: true }) || t('Keine Lebensdaten')}${age != null ? ` · ${ageText(age, living, approx)}` : ''}`;
}
const openSections = (() => {
  try { return JSON.parse(localStorage.getItem('ft.insp.sections') || 'null') || {}; } catch { return {}; }
})();
const saveSections = () => { try { localStorage.setItem('ft.insp.sections', JSON.stringify(openSections)); } catch { /* egal */ } };

// ---------- Rechte (nur Oberfläche – entscheidend ist der Server) ----------

/** Selbst angelegter Datensatz (created_by = angemeldeter Benutzer)? */
export const isOwn = row => !!row?.created_by && row.created_by === St.me()?.user?.id;
/** Person löschen: Admin oder selbst angelegt (siehe docs/PERMISSIONS.md). */
const canDeletePerson = p => St.can('admin') || (St.can('edit', p.id) && isOwn(p));
/** Familie auflösen: Admin oder selbst angelegt – nie eine Familie, die nur über den eigenen Haushalt änderbar ist. */
const canDeleteFamily = f => St.can('admin') || (St.can('editFamily', f.id) && isOwn(f) && !householdOnly(f));

// Kleine Stilergänzung für Leseansichten (kein eigenes CSS-Modul nötig)
let roStyled = false;
export function ensureReadOnlyStyle() {
  if (roStyled || document.getElementById('ft-ro-style')) { roStyled = true; return; }
  roStyled = true;
  const st = document.createElement('style');
  st.id = 'ft-ro-style';
  st.textContent = `
    .ro-chip { margin-top: 6px; }
    .ro-dl { display: grid; grid-template-columns: minmax(90px, auto) 1fr; gap: 3px 12px; margin: 2px 0 4px; font-size: 12.5px; }
    .ro-dl dt { color: var(--muted); }
    .ro-dl dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
    .ev.ro .ev-head b { flex: 1; font-weight: 650; padding: 0 4px; font-size: 13px; }
    .ev.ro .ev-body { font-size: 12.5px; padding-left: 24px; gap: 2px; }
    .ev.ro .ev-body .cite-list { margin: 2px 0 0; }
    .ro-notes { white-space: pre-wrap; font-size: 13px; line-height: 1.45; overflow-wrap: anywhere; margin: 0; }
    .ro-sub { color: var(--muted); font-size: 12px; white-space: pre-wrap; }
    .insp-photo.ro { cursor: default; display: block; }
    button.insp-photo.ro { cursor: zoom-in; }
  `;
  document.head.append(st);
}

// ---------- Fotos ansehen, Hinweise auf Lebensgeschichte und Fotos ----------

const isImg = m => /^image/.test(m.mime) || /\.(jpe?g|png|gif|webp)$/i.test(m.file);
/** Medien einer Person ('person_id') bzw. Familie ('family_id') in ihrer Reihenfolge. */
const mediaOf = (key, id) => (S.mediaLinks[key].get(id) || []).slice().sort((a, b) => a.sort - b.sort).map(l => St.media(l.media_id)).filter(Boolean);
/** Foto im Dialog öffnen, blättern durch `media`. Dynamisch geladen, weil views/media.js diese Datei importiert. */
async function openPhoto(mid, media, onClose = null) {
  try {
    const m = await import('./views/media.js');
    m.openMedia(mid, { list: media.map(x => x.id), onClose });
  } catch (e) { errorToast(e); }
}
/** Inhalt einer Medienkachel: Fotos öffnen den Foto-Dialog, PDF und andere Dateien direkt. */
const tileFace = m => (isImg(m)
  ? `<button type="button" class="tile-open" data-act="media-open" title="${esc(m.title || t('Foto öffnen'))}" aria-label="${esc(m.title || t('Foto öffnen'))}"><img src="${esc(St.mediaUrl(m.thumb || m.file))}" alt="" loading="lazy"></button>`
  : `<a class="tile-open" href="${esc(St.mediaUrl(m.file))}" target="_blank" rel="noopener" title="${esc(m.title || t('Öffnen'))}" aria-label="${esc(m.title || t('Öffnen'))}"><span class="file-ico">${esc((m.file.split('.').pop() || '').toUpperCase())}</span></a>`);

/**
 * „Geschichte lesen | 3 Fotos“ – nur, was es gibt, sonst ''. In der Leseansicht der Leiste und (am Handy, wo die Leiste zu
 * ist) unter der mittleren Karte der Familienansicht. Den Tipp übernimmt der Klick-Handler gleich hierunter.
 */
export function personHints(p) {
  const photos = p ? mediaOf('person_id', p.id).filter(isImg).length : 0;
  const btn = (what, ic, text) => `<button type="button" data-hint="${what}" data-hint-pid="${esc(p.id)}">${icon(ic, 15)}<span>${esc(text)}</span></button>`;
  const out = [p?.notes ? btn('notes', 'book', t('Geschichte lesen')) : '', photos ? btn('photos', 'media', tn(photos, '{n} Foto', '{n} Fotos')) : ''].filter(Boolean);
  return out.length ? `<div class="p-hints">${out.join('')}</div>` : '';
}
/** Notizfeld auf die Höhe seines Textes bringen – das macht sonst views.css (field-sizing), aber nicht jeder Browser kann es. */
function growNotes(ta) {
  if (ta && !CSS.supports('field-sizing', 'content') && ta.scrollHeight > ta.clientHeight) ta.style.height = `${ta.scrollHeight + ta.offsetHeight - ta.clientHeight}px`;
}
if (typeof document !== 'undefined') {
  document.addEventListener('click', e => {
    const b = e.target.closest?.('[data-hint]');
    const p = b && St.person(b.dataset.hintPid);
    if (!p) return;
    if (b.dataset.hint === 'photos') {
      const media = mediaOf('person_id', p.id).filter(isImg);
      if (media.length) openPhoto(media[0].id, media);
      return;
    }
    // Geschichte: Leiste öffnen, Abschnitt aufklappen (nur jetzt, ohne die gemerkte Vorliebe zu ändern) und hinspringen
    if (!document.getElementById('app')?.classList.contains('with-inspector')) document.getElementById('btn-inspector')?.click();
    setTimeout(() => {
      const sec = $('#inspector [data-sec="notes"]');
      if (!sec) return;
      sec.classList.add('open');
      $('.sec-toggle', sec)?.setAttribute('aria-expanded', 'true');
      growNotes($('[data-pf=notes]', sec)); // erst aufgeklappt hat der Text eine Höhe
      sec.scrollIntoView({ block: 'start' });
    }, 60);
  });
}

// ---------- Gemeinsame Ereignis-Bausteine ----------

function typeOptions(scope, current) {
  const list = eventTypes(scope);
  const known = list.some(x => x.tag === current);
  return (known ? '' : `<option value="${esc(current)}" selected>${esc(current)}</option>`)
    + list.map(x => `<option value="${x.tag}" ${x.tag === current ? 'selected' : ''}>${esc(x.label)}</option>`).join('');
}

let hintSeq = 0;
export function eventRow(ev, scope) {
  const ty = eventType(ev.type, scope);
  const custom = ev.type === 'EVEN' || ev.type === 'FACT';
  const p = parseDate(ev.date);
  const hint = p?.q === 'text' ? dateHint() : '';
  const cites = (S.citations.event_id.get(ev.id) || []).length;
  const hasMore = ev.notes || ev.cause || cites;
  // Barrierefreiheit: jedes Feld mit dem Namen des Ereignisses („Geburt: Datum“)
  const name = custom && ev.description ? ev.description : ty.label;
  const E = { ereignis: name };
  const hid = `dh-${++hintSeq}`;
  const moreId = `evm-${hintSeq}`;
  return `<div class="ev" data-ev="${esc(ev.id)}">
    <div class="ev-head">
      <span class="ev-icon" aria-hidden="true">${esc(ty.icon || '•')}</span>
      <select class="ev-type" data-ef="type" title="${esc(t('Ereignistyp'))}" aria-label="${esc(t('Ereignistyp'))}">${typeOptions(scope, ev.type)}</select>
      <button class="icon-btn sm ${hasMore ? 'on' : ''}" data-act="ev-more" title="${esc(t('Notizen, Ursache, Quellen'))}" aria-label="${esc(t('{ereignis}: Notizen, Ursache, Quellen', E))}" aria-controls="${moreId}" aria-expanded="${hasMore && openSections['ev:' + ev.id] ? 'true' : 'false'}">${icon('edit', 14)}</button>
      <button class="icon-btn sm" data-act="ev-del" title="${esc(t('Ereignis löschen'))}" aria-label="${esc(t('{ereignis} löschen', E))}">${icon('trash', 14)}</button>
    </div>
    <div class="ev-body">
      ${custom ? `<input data-ef="description" value="${esc(ev.description)}" placeholder="${esc(t('Bezeichnung (z. B. Hadsch, Umzug …)'))}" aria-label="${esc(t('Bezeichnung'))}">` : ''}
      ${ty.fact ? `<input data-ef="value" value="${esc(ev.value)}" placeholder="${esc(ty.label)}" aria-label="${esc(ty.label)}">` : ''}
      <div class="ev-dp">
        <input data-ef="date" value="${esc(fmtDate(ev.date))}" placeholder="${esc(t('TT.MM.JJJJ'))}" title="${esc(t('z. B. 12.03.1950, 03.1950, 1950, um 1950, vor 1950, zw. 1940 und 1950'))}" aria-label="${esc(t('{ereignis}: Datum', E))}" aria-describedby="${hid}" autocomplete="off" enterkeyhint="done">
        <input data-ef="place" list="ft-places" value="${esc(St.eventPlace(ev))}" placeholder="${esc(t('Ort'))}" aria-label="${esc(t('{ereignis}: Ort', E))}" autocomplete="off" autocorrect="off" enterkeyhint="done">
      </div>
      <div class="ev-datehint" id="${hid}" aria-live="polite"></div>
      ${hint}
    </div>
    <div class="ev-more" id="${moreId}" ${hasMore && openSections['ev:' + ev.id] ? '' : 'hidden'}>
      ${!ty.fact && !custom ? `<input data-ef="description" value="${esc(ev.description)}" placeholder="${esc(t('Beschreibung'))}" aria-label="${esc(t('{ereignis}: Beschreibung', E))}">` : ''}
      ${['DEAT', 'BURI'].includes(ev.type) ? `<input data-ef="cause" value="${esc(ev.cause)}" placeholder="${esc(t('Todesursache'))}" aria-label="${esc(t('{ereignis}: Todesursache', E))}">` : ''}
      <textarea data-ef="notes" placeholder="${esc(t('Notizen zum Ereignis'))}" rows="2" aria-label="${esc(t('{ereignis}: Notizen', E))}">${esc(ev.notes)}</textarea>
      <div class="cite-list">${citeList(S.citations.event_id.get(ev.id) || [])}</div>
      <button class="btn small ghost" data-act="cite-add" data-owner="event_id" data-oid="${esc(ev.id)}">${icon('sources', 14)} ${esc(t('Quelle angeben'))}</button>
    </div>
  </div>`;
}

// ---------- Datumsfeld: Vorschau beim Tippen, Prüfung vor dem Speichern ----------

/** Meldung zu einer unmöglichen/unplausiblen Eingabe – gemeinsamer Text mit den Dialogen (ui.js). */
const issueText = (issue, value) => dateIssueText(issue, value);
/**
 * Datum eines Ereignisses (außer Geburt/Taufe) vor der Geburt der Person bzw. – bei Hochzeit/Nikah – des jüngeren
 * Partners? Fängt z. B. „1503“ (gemeint 15.03.) bei der Hochzeit eines 1950 Geborenen ab. → { code: 'before', y, birth }
 */
function beforeBirth(evId, v) {
  const ev = evId ? S.byId.events.get(evId) : null;
  if (!ev || ['BIRT', 'CHR', 'BAPM'].includes(ev.type)) return null;
  const p = parseDate(v);
  if (!p?.a?.y || p.q === 'text' || p.q === 'aft') return null;
  const f = ev.family_id ? St.family(ev.family_id) : null;
  const ids = ev.person_id ? [ev.person_id] : f ? [f.man_id, f.woman_id] : [];
  let birth = null;
  for (const id of ids) {
    const b = id ? parseDate(St.birthEvent(St.person(id))?.date || '')?.a?.y : null;
    if (b && (birth == null || b > birth)) birth = b;
  }
  const latest = (p.b || p.a).y;
  return birth && latest < birth ? { code: 'before', y: p.a.y, birth } : null;
}
/** Auffälligkeit einer Datumseingabe im Feld inp (mit Zusammenhang des Ereignisses). */
const eventIssue = (inp, v) => {
  if (!v) return null;
  const issue = dateIssue(v), before = !issue || issue.code === 'oldcal' ? beforeBirth(inp?.closest?.('[data-ev]')?.dataset.ev, v) : null;
  // „1304“ bei einer Hochzeit in neuerer Zeit: eher ein Tag ohne Jahr als ein osmanisches Jahr
  return before && (!issue || (issue.rumi || issue.hicri) < before.birth) ? before : issue;
};
/**
 * Hinweis unter dem Datumsfeld: Format beim Betreten, beim Tippen das erkannte Datum, bei Unmöglichem eine Meldung.
 * mode: 'focus' | 'input' | 'held' (nicht gespeichert, mit „Trotzdem speichern“) | 'clear'.
 */
function paintDateHint(inp, mode) {
  const box = inp.closest('.ev-body')?.querySelector('.ev-datehint');
  if (!box) return;
  const v = inp.value.trim();
  const issue = eventIssue(inp, v);
  inp.toggleAttribute('aria-invalid', mode === 'held');
  if (mode === 'clear') { box.innerHTML = ''; box.className = 'ev-datehint'; return; }
  if (mode === 'held' && issue) {
    box.className = 'ev-datehint warn';
    box.innerHTML = `<span>${esc(issueText(issue, v))} ${esc(t('Noch nicht gespeichert.'))}</span> ${[['rumi', t('Rumi: um {jahr}', { jahr: issue.rumi })], ['hicri', t('Hidschri: um {jahr}', { jahr: issue.hicri })]].filter(([k]) => issue[k]).map(([k, l]) => `<button type="button" class="btn small" data-act="date-cal" data-cal="${k}">${esc(l)}</button>`).join('')}<button type="button" class="btn small ghost" data-act="date-force">${esc(t('Trotzdem speichern'))}</button>`;
    return;
  }
  if (!v) {
    box.className = 'ev-datehint';
    box.textContent = mode === 'focus' || mode === 'input' ? t('z. B. 12.03.1950, 03.1950, 1950, um 1950, vor 1950, zw. 1940 und 1950') : '';
    return;
  }
  if (issue) { box.className = 'ev-datehint warn'; box.textContent = issueText(issue, v); return; }
  const p = parseDate(v);
  if (p?.q === 'text') { box.className = 'ev-datehint warn'; box.textContent = t('Datum nicht erkannt – wird als Text gespeichert'); return; }
  box.className = 'ev-datehint ok';
  box.textContent = t('Erkannt: {datum}', { datum: fmtDateLong(normalizeDate(v)) });
}

/** Ereignis als Leseansicht – ohne Eingabefelder, nur vorhandene Angaben. */
export function eventRowRO(ev, scope) {
  const ty = eventType(ev.type, scope);
  const where = St.eventPlace(ev);
  const custom = ev.type === 'EVEN' || ev.type === 'FACT';
  const cites = S.citations.event_id.get(ev.id) || [];
  const when = ev.date ? fmtDateLong(ev.date) : '';
  const main = [ty.fact ? ev.value : '', when, where ? inPlace(where) : ''].filter(Boolean).join(' · ');
  return `<div class="ev ro" data-ev-ro="${esc(ev.id)}">
    <div class="ev-head"><span class="ev-icon">${esc(ty.icon || '•')}</span><b>${esc(custom && ev.description ? ev.description : ty.label)}</b></div>
    <div class="ev-body">
      ${main ? `<div>${esc(main)}</div>` : `<div class="muted">${esc(t('Keine Angaben'))}</div>`}
      ${!custom && ev.description ? `<div class="ro-sub">${esc(ev.description)}</div>` : ''}
      ${ev.cause ? `<div class="ro-sub">${esc(t('Ursache: {cause}', { cause: ev.cause }))}</div>` : ''}
      ${ev.notes ? `<div class="ro-sub">${esc(ev.notes)}</div>` : ''}
      ${cites.length ? `<div class="cite-list">${citeList(cites, { readOnly: true })}</div>` : ''}
    </div>
  </div>`;
}

function citeList(cites, { readOnly = false } = {}) {
  return cites.map(c => {
    const s = St.source(c.source_id);
    const q = QUALITY[c.quality];
    return `<div class="cite" data-cite="${esc(c.id)}">${icon('sources', 13)}<a href="#/sources/${esc(c.source_id)}">${esc(s?.title || t('Quelle'))}</a>${c.page ? `<span class="muted">, ${esc(c.page)}</span>` : ''}${c.quality != null ? `<span class="chip">${esc(q ? t(q) : '')}</span>` : ''}${readOnly ? '' : `<button class="icon-btn sm" data-act="cite-del" title="${esc(t('Quellenangabe entfernen'))}">${icon('close', 12)}</button>`}</div>`;
  }).join('');
}

/**
 * Neu zeichnen, ohne Getipptes zu zerstören: nach `ms` – und solange der Fokus noch im Container
 * steht, erst nachdem er ihn verlassen hat.
 */
const laterGen = new WeakMap(); // Container → Nummer des jüngsten Auftrags (ältere verfallen)
function rerenderLater(root, rerender, ms = 600) {
  if (!rerender) return;
  const gen = (laterGen.get(root) || 0) + 1;
  laterGen.set(root, gen);
  const check = () => {
    if (laterGen.get(root) !== gen) return;
    const ae = document.activeElement;
    if (root.isConnected && ae && ae !== root && root.contains(ae)) {
      root.addEventListener('focusout', function h(ev) {
        if (laterGen.get(root) === gen && root.contains(ev.relatedTarget)) return;
        root.removeEventListener('focusout', h);
        if (laterGen.get(root) === gen) setTimeout(check, 300); // laufende Speicherungen abwarten
      });
    } else if (root.isConnected) rerender();
  };
  setTimeout(check, ms);
}

/** Bindet Speichern/Löschen für Ereigniszeilen in einem Container. */
export function bindEvents(root, { rerender, source = 'inspector', onDate = null } = {}) {
  // Speichern je Ereignis über St.saveField: nacheinander, mit Warteschlange; die ID wird beim Tippen festgehalten
  const afterDate = (id, row) => {
    if (!row) return;
    const evEl = root.querySelector(`[data-ev="${CSS.escape(id)}"]`);
    const di = evEl?.querySelector('[data-ef=date]');
    // Gespeichert ist die deutsche Schreibweise – angezeigt wird sie in der Sprache der Oberfläche
    const shown = fmtDate(row.date);
    if (di && document.activeElement !== di && di.value !== shown) di.value = shown;
    const body = evEl?.querySelector('.ev-body');
    body?.querySelector('.ev-hint')?.remove();
    if (body && parseDate(row.date)?.q === 'text') body.insertAdjacentHTML('beforeend', dateHint());
    if (di && document.activeElement !== di) paintDateHint(di, 'clear');
    onDate?.(row);
  };
  const saveDate = (id, value, inp) => {
    heldDates.delete(id);
    return St.saveField('events', id, { date: value }, { delay: 0, source, base: { date: inp?.defaultValue } }).then(row => afterDate(id, row), saveError);
  };
  root.addEventListener('input', e => {
    const f = e.target.dataset.ef;
    const evEl = e.target.closest('[data-ev]');
    if (!f || !evEl || f === 'type' || f === 'place') return;
    // Datum: beim Tippen nur prüfen und Vorschau zeigen – gespeichert wird beim Verlassen des Feldes
    if (f === 'date') { paintDateHint(e.target, 'input'); return; }
    St.saveField('events', evEl.dataset.ev, { [f]: e.target.value }, { delay: 500, source, base: { [f]: e.target.defaultValue } }).catch(saveError);
  });
  root.addEventListener('focusin', e => {
    if (e.target.dataset?.ef !== 'date') return;
    // Wartet hier noch eine Eingabe auf „Trotzdem speichern“, bleibt die Meldung stehen
    paintDateHint(e.target, heldDates.get(e.target.closest('[data-ev]')?.dataset.ev) === e.target.value.trim() ? 'held' : 'focus');
  });
  root.addEventListener('focusout', e => {
    const inp = e.target;
    if (inp.dataset?.ef !== 'date') return;
    // Hinweis ausblenden, sobald das Feld verlassen ist – außer es wartet eine Meldung („Trotzdem speichern“)
    setTimeout(() => { if (document.activeElement !== inp && !inp.hasAttribute('aria-invalid')) paintDateHint(inp, 'clear'); }, 150);
  });
  root.addEventListener('change', async e => {
    const f = e.target.dataset.ef;
    const evEl = e.target.closest('[data-ev]');
    if (!f || !evEl) return;
    const id = evEl.dataset.ev;
    try {
      if (f === 'type') {
        await St.saveField('events', id, { type: e.target.value }, { delay: 0, source });
        rerender?.();
      } else if (f === 'place') {
        await St.saveField('events', id, { $place: e.target.value }, { delay: 0, source, base: { $place: e.target.defaultValue } });
        rerenderLater(root, rerender, 0);
      } else if (f === 'date') {
        const v = e.target.value.trim();
        // Unmögliches/Unplausibles nicht still übernehmen: Meldung mit „Trotzdem speichern“
        if (v && eventIssue(e.target, v)) { heldDates.set(id, v); paintDateHint(e.target, 'held'); return; }
        paintDateHint(e.target, 'input');
        await saveDate(id, v, e.target);
        rerenderLater(root, rerender);
      } else await St.saveField('events', id, { [f]: e.target.value }, { delay: 0, source, base: { [f]: e.target.defaultValue } });
    } catch (err) { saveError(err); }
  });
  root.addEventListener('keydown', e => {
    // Eingabetaste im Datums-/Ortsfeld: übernehmen (wie Verlassen des Feldes)
    if (e.key === 'Enter' && ['date', 'place'].includes(e.target.dataset?.ef) && !e.isComposing) e.target.blur();
  });
  root.addEventListener('click', async e => {
    const b = e.target.closest('[data-act]');
    const evEl = b?.closest('[data-ev]');
    if (!b || !evEl) return;
    const act = b.dataset.act;
    if (act === 'date-force') {
      const di = $('[data-ef=date]', evEl);
      paintDateHint(di, 'clear');
      await saveDate(evEl.dataset.ev, di.value.trim(), di);
      rerenderLater(root, rerender);
    } else if (act === 'date-cal') {
      // Rumi/Hidschri gewählt: umgerechnetes Jahr als „um …“, die Angabe aus dem Register bleibt in den Notizen stehen
      const di = $('[data-ef=date]', evEl), id = evEl.dataset.ev, typed = di.value.trim(), issue = dateIssue(typed);
      const year = issue?.[b.dataset.cal];
      if (!year) return;
      const note = b.dataset.cal === 'rumi' ? t('Im Register: {datum} (Rumi)', { datum: typed }) : t('Im Register: {datum} (Hidschri)', { datum: typed });
      const na = $('[data-ef=notes]', evEl), notes = [na?.value.trim(), note].filter(Boolean).join('\n');
      heldDates.delete(id);
      paintDateHint(di, 'clear');
      di.value = fmtDate(`um ${year}`); // i18n-ignore (deutsche Speicherform)
      if (na) na.value = notes;
      St.saveField('events', id, { notes }, { delay: 0, source }).catch(saveError);
      await saveDate(id, `um ${year}`, di); // i18n-ignore (deutsche Speicherform)
      rerenderLater(root, rerender);
    } else if (act === 'ev-more') {
      const more = $('.ev-more', evEl);
      more.hidden = !more.hidden;
      b.setAttribute('aria-expanded', String(!more.hidden));
      openSections['ev:' + evEl.dataset.ev] = !more.hidden;
    } else if (act === 'ev-del') {
      const ev = S.byId.events.get(evEl.dataset.ev);
      if (!(await confirmDialog(t('„{name}“ wirklich löschen?', { name: St.eventLabel(ev) }), { ok: t('Löschen'), danger: true }))) return;
      try { await St.remove('events', ev.id, { source }); rerender?.(); } catch (err) { errorToast(err); }
    } else if (act === 'cite-add') {
      await addCitation({ [b.dataset.owner]: b.dataset.oid }, source);
      rerender?.();
    } else if (act === 'cite-del') {
      const c = b.closest('[data-cite]');
      try { await St.remove('citations', c.dataset.cite, { source }); rerender?.(); } catch (err) { errorToast(err); }
    }
  });
}

// Personen-Dialog: zuerst „Häufig“ (Hochzeit und Nikah gehören an die Familie mit dem Partner → „fam:“), der Rest aufklappbar
const COMMON_PERSON = ['BIRT', 'DEAT', 'BURI', 'fam:MARR', 'fam:_NIKAH', 'CIRC', '_HAJJ', 'OCCU', 'RESI', '_MILT', 'EDUC'];
const MORE_PERSON = [
  [N_('Lebensdaten'), ['CHR', '_NAMING', 'CREM']],
  [N_('Lebenslauf'), ['GRAD', 'EMIG', 'IMMI', 'NATU', 'RETI', 'ADOP', 'CONF', 'FCOM', 'BARM', 'BAPM', 'CENS', 'WILL', 'PROB']],
  [N_('Fakten'), ['RELI', 'NATI', 'TITL', 'DSCR', 'EYES', 'HEIG', 'HAIR', 'CAST', 'SSN']],
  [N_('Eigene'), ['EVEN', 'FACT']],
];

/**
 * Auswahl eines Ereignistyps. Liefert den Tag – im Personen-Dialog für Hochzeit/Nikah „fam:MARR“ bzw. „fam:_NIKAH“
 * (gehört an die Familie mit dem Partner) – oder null.
 */
export function addEventMenu(scope, existingTypes = []) {
  return new Promise(resolve => {
    let done = false;
    const btn = key => {
      const fam = key.startsWith('fam:');
      const tag = fam ? key.slice(4) : key;
      const ty = eventType(tag, fam ? 'family' : scope);
      const has = existingTypes.includes(tag) && ['BIRT', 'DEAT', 'BURI', 'CHR', 'CREM'].includes(tag);
      return `<button type="button" class="type-btn${has ? ' has' : ''}${fam ? ' fam' : ''}" data-tag="${esc(key)}"><span aria-hidden="true">${esc(ty.icon)}</span>${esc(ty.label)}</button>`;
    };
    const group = (title, tags) => `<div class="type-group"><h4>${esc(title)}</h4><div class="type-grid">${tags.map(btn).join('')}</div></div>`;
    const body = scope === 'person'
      ? group(t('Häufig'), COMMON_PERSON)
        + `<details class="type-more"><summary>${esc(t('Weitere …'))}</summary>${MORE_PERSON.map(([g, tags]) => group(t(g), tags)).join('')}</details>`
      : group(t('Familie'), ['ENGA', 'MARB', 'MARC', '_NIKAH', 'MARR', 'MARL', 'RESI', 'DIVF', 'DIV', 'ANUL', 'EVEN']);
    const m = modal({ title: scope === 'person' ? t('Ereignis oder Fakt hinzufügen') : t('Familienereignis hinzufügen'), body, width: 560, onClose: () => { if (!done) resolve(null); } });
    // „Weitere …“ aufgeklappt: die erste neue Gruppe ins Bild holen (sonst liegt sie unter dem sichtbaren Bereich)
    m.body.querySelector('details.type-more')?.addEventListener('toggle', e => {
      if (e.target.open) e.target.querySelector('.type-group')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
    m.body.addEventListener('click', e => {
      const b = e.target.closest('[data-tag]');
      if (!b) return;
      done = true;
      resolve(b.dataset.tag);
      m.close();
    });
  });
}

// ---------- Hochzeit / Nikah an der Familie mit dem Partner ----------

/** Ohne Partner: Hinweis „Zuerst Partner hinzufügen“ mit Weg zur Familienansicht. */
function noPartnerHint(p) {
  modal({
    title: t('Zuerst Partner hinzufügen'),
    body: `<p>${esc(t('Hochzeit und Nikah gehören zur Familie mit dem Partner. Lege den Partner zuerst in der Familienansicht über „Partner hinzufügen“ an – danach kannst du die Hochzeit hier eintragen.'))}</p>`,
    width: 440,
    buttons: [{ label: t('Abbrechen') }, { label: t('Familienansicht öffnen'), primary: true, onClick: () => { window.FT?.openPerson(p.id, { view: 'family' }); } }],
  });
}

/** Mehrere Partner: Auswahl, mit wem (Rückgabe: Familien-ID oder null). */
function pickPartnerFamily(p, fams, tag) {
  return new Promise(resolve => {
    let done = false;
    const body = `<p class="muted">${esc(tag === '_NIKAH' ? t('Mit wem war die Nikah?') : t('Mit wem war die Hochzeit?'))}</p>
      <div class="pick-partner">${fams.map(({ family: f, partner: q }) => `<button type="button" class="btn pick-row" data-fid="${esc(f.id)}">
        <span class="gdot ${genderClass(q)}" aria-hidden="true"></span><span class="pp-name">${esc(q ? St.fullName(q) : t('Unbekannter Partner'))}</span>${marriageLine(f)}</button>`).join('')}</div>`;
    const m = modal({ title: t('Partner wählen'), body, width: 420, onClose: () => { if (!done) resolve(null); } });
    m.body.addEventListener('click', e => {
      const b = e.target.closest('[data-fid]');
      if (!b) return;
      done = true;
      resolve(b.dataset.fid);
      m.close();
    });
  });
}

/**
 * Hochzeit (MARR) bzw. Nikah (_NIKAH) einer Person eintragen: an der Familie mit dem Partner (bei mehreren mit Auswahl).
 * Ohne Partner ein Hinweis, ohne Recht an der Familie ein Vorschlag. Danach öffnet der Familien-Dialog am Datumsfeld.
 */
export async function addMarriage(p, tag, fid = null) {
  if (!fid) {
    const fams = St.partnerFamilies(p.id);
    if (!fams.length) { noPartnerHint(p); return; }
    fid = fams.length === 1 ? fams[0].family.id : await pickPartnerFamily(p, fams, tag);
    if (!fid) return;
  }
  if (!St.can('editFamily', fid)) {
    const sent = await openSuggestion({ personId: p.id, familyId: fid, field: `${tag}.date`, current: fmtDate(St.familyEventsOf(fid).find(e => e.type === tag)?.date) });
    if (!sent) toast(t('Das kannst du hier nicht ändern – bitte wende dich an einen Administrator.'), 'error', 6000);
    return;
  }
  await once(`marr|${fid}`, async () => {
    if (!St.familyEventsOf(fid).some(e => e.type === tag)) {
      await St.create('events', { family_id: fid, type: tag }, { source: 'inspector' });
      if (state.el && state.pid === p.id) rerender();
    }
    await editFamily(fid, { focusType: tag });
  });
}

async function addCitation(owner, source = 'inspector') {
  const sources = S.data.sources.slice().sort((a, b) => compare(a.title, b.title));
  const body = `
    <label class="field"><span>${esc(t('Quelle'))}</span><select name="src">
      <option value="__new">${esc(t('＋ Neue Quelle anlegen …'))}</option>
      ${sources.map(s => `<option value="${esc(s.id)}">${esc(s.title)}</option>`).join('')}
    </select></label>
    <label class="field new-src"><span>${esc(t('Titel der neuen Quelle'))}</span><input name="title" placeholder="${esc(t('z. B. Nüfus kayıt örneği, Geburtsurkunde, Familienbuch'))}"></label>
    <label class="field"><span>${esc(t('Fundstelle / Seite'))}</span><input name="page" placeholder="${esc(t('z. B. Seite 12, Eintrag 34'))}"></label>
    <label class="field"><span>${esc(t('Qualität'))}</span><select name="quality"><option value="">—</option>${QUALITY.map((q, i) => `<option value="${i}">${esc(t(q))}</option>`).join('')}</select></label>`;
  return new Promise(resolve => {
    const m = modal({
      title: t('Quelle angeben'), body, width: 460, onClose: () => resolve(),
      buttons: [{ label: t('Abbrechen') }, {
        label: t('Hinzufügen'), primary: true, onClick: async ({ body: b }) => {
          let sid = $('[name=src]', b).value;
          const ops = [];
          if (sid === '__new') {
            const title = $('[name=title]', b).value.trim();
            if (!title) { toast(t('Bitte einen Titel angeben'), 'error'); return false; }
            ops.push({ op: 'create', entity: 'sources', data: { title } });
            sid = '$0';
          }
          const q = $('[name=quality]', b).value;
          ops.push({ op: 'create', entity: 'citations', data: { source_id: sid, ...owner, page: $('[name=page]', b).value.trim(), quality: q === '' ? null : +q } });
          await St.batch(ops, { source });
        },
      }],
    });
    const sel = $('[name=src]', m.body);
    const toggle = () => { $('.new-src', m.body).hidden = sel.value !== '__new'; };
    sel.addEventListener('change', toggle);
    if (sources.length) sel.value = sources[0].id;
    toggle();
  });
}

// ---------- Inspector ----------

let state = { pid: null, el: null };

export function renderInspector(el, pid, { force = true } = {}) {
  state.el = el;
  if (!force && el.dataset.pid === pid && el.contains(document.activeElement) && document.activeElement !== el) return;
  // Andere Person: oben beginnen (sonst stünde man mitten in „Familie“ der vorigen Person)
  const samePerson = el.dataset.pid === (pid || '');
  // Personenwechsel mitten in der Eingabe: Feld verlassen (löst „change“ aus → Datum/Ort werden gespeichert), dann senden
  if (el.dataset.pid && el.dataset.pid !== (pid || '')) {
    const ae = document.activeElement;
    if (ae && ae !== el && el.contains(ae)) ae.blur();
    St.flushSaves();
    heldNotice({ pid: el.dataset.pid });
  }
  state.pid = pid;
  el.dataset.pid = pid || '';
  const p = St.person(pid);
  if (!p) {
    el.innerHTML = `<div class="empty"><h3>${esc(t('Keine Person ausgewählt'))}</h3><p>${esc(St.can('admin') && !S.data.persons.length
      ? t('Lege mit „+ Person“ die erste Person an oder importiere eine GEDCOM-Datei unter „Import & Einstellungen“.')
      : t('Wähle eine Person aus, um ihre Angaben zu sehen.'))}</p></div>`;
    return;
  }
  const top = samePerson ? el.scrollTop : 0;
  const task = samePerson ? $('[data-todo-new]', el)?.value : ''; // angefangene neue Aufgabe übersteht das Neuzeichnen
  // Ohne Bearbeitungsrecht: vollständige Leseansicht ohne Eingabefelder
  if (St.can('edit', p.id)) el.innerHTML = inspectorHTML(p);
  else { ensureReadOnlyStyle(); el.innerHTML = readOnlyHTML(p); }
  revealSuggest(el);
  el.scrollTop = top;
  if (task && $('[data-todo-new]', el)) $('[data-todo-new]', el).value = task;
  if (!el.dataset.bound) bind(el);
  trackHeadHeight(el);
  paintStatus();
  markPending({ restore: true });
}

const rerender = () => renderInspector(state.el, state.pid);

// Höhe des Sticky-Kopfs als --insp-head-h (views.css: scroll-margin-top), damit angesprungene Felder am Handy nicht
// unter dem Kopf verschwinden. Gemessen nach dem Zeichnen, bei Größenänderung des Kopfs (Umbruch, Statuszeile,
// Vorschlag-Knopf) und vor jedem Fokuswechsel in der Leiste (focusin kommt vor dem Scrollen des Browsers).
let headObserver = null;
function syncHeadHeight(el) {
  const head = el?.querySelector('.insp-head');
  if (!head) { el?.style.removeProperty('--insp-head-h'); return; }
  const h = head.getBoundingClientRect().height;
  if (h) el.style.setProperty('--insp-head-h', `${Math.ceil(h)}px`); // verborgen (0): alten Wert behalten
}
function trackHeadHeight(el) {
  headObserver?.disconnect();
  headObserver = null;
  syncHeadHeight(el);
  const head = el.querySelector('.insp-head');
  if (head && typeof ResizeObserver !== 'undefined') { headObserver = new ResizeObserver(() => syncHeadHeight(el)); headObserver.observe(head); }
}

function section(key, title, content, { count = null, action = '' } = {}) {
  const open = openSections[key] !== false;
  return `<section class="insp-sec${open ? ' open' : ''}" data-sec="${key}">
    <header><button type="button" class="sec-toggle" data-act="toggle-sec" aria-expanded="${open}" aria-controls="sec-${key}"><span class="chev" aria-hidden="true">›</span>${esc(title)}${count != null ? ` <em>${count}</em>` : ''}</button>${action}</header>
    <div class="sec-body" id="sec-${key}">${content}</div>
  </section>`;
}

/** Ereignis ohne jeden Inhalt (keine Daten, Notizen, Ursache, Quellen, Medien)? */
const bareEvent = ev => !ev.date && !ev.place_id && !ev.notes && !ev.cause && !ev.description && !ev.value
  && !(S.citations.event_id.get(ev.id) || []).length && !(S.mediaLinks.event_id.get(ev.id) || []).length;

/**
 * Schalter „verstorben“ für Personen ohne Todesereignis: legt Tod ohne Datum an (zählt dann als verstorben);
 * abgewählt wird das leere Ereignis wieder entfernt. Mit Daten zum Tod erscheint der Schalter nicht.
 */
function deceasedToggle(p, events) {
  const death = events.filter(e => ['DEAT', 'BURI', 'CREM'].includes(e.type));
  const bare = death.length === 1 && death[0].type === 'DEAT' && bareEvent(death[0]);
  if (death.length && !bare) return '';
  // Jüngere Personen (eigenes Geburtsjahr, unter 60) nicht – dort wäre der Schalter eher ein Versehen; „Tod“ gibt es im Menü
  const by = St.birthYear(p);
  if (!death.length && by != null && by > new Date().getFullYear() - 60) return '';
  return `<label class="check dead-toggle"><input type="checkbox" data-act-change="deceased" ${bare ? 'checked' : ''}> ${esc(t('verstorben'))}</label>`;
}
async function toggleDeceased(p, on) {
  if (!p) return;
  const evs = St.eventsOf(p.id);
  if (on) {
    if (!evs.some(e => ['DEAT', 'BURI', 'CREM'].includes(e.type))) await St.create('events', { person_id: p.id, type: 'DEAT' }, { source: 'inspector' });
  } else {
    const bare = evs.find(e => e.type === 'DEAT' && bareEvent(e));
    if (bare) await St.remove('events', bare.id, { source: 'inspector' });
  }
  if (state.pid === p.id) rerender();
}

/** Wer bin ich für diese Person? Hinweis-Dialog zum „Nur lesen“-Chip mit dem Grund und dem Weg zum Vorschlag. */
async function readOnlyInfo(p) {
  const perms = St.me()?.perms || {};
  const viewer = !perms.canAdd && !perms.canEdit && !perms.canUpload;
  // Haushalt-Regel nur nennen, wenn sie für diesen Benutzer wirkt (/api/me liefert perms.household immer als Wahrheitswert)
  const household = !!perms.household;
  const reason = St.offline() ? t('Das ist die Offline-Datei: Du kannst alles ansehen. Ändern geht nur in der App.') : viewer
    ? t('Du bist als Betrachter angemeldet: Du kannst alles ansehen, aber nichts ändern.')
    : household
      ? t('Diese Person gehört nicht zu deinem Haushalt. Ändern kannst du dich selbst, deinen Ehepartner, eure gemeinsamen Kinder und alles, was du selbst angelegt hast.')
      : t('Diese Person hast du nicht selbst angelegt. Ändern kannst du nur, was du selbst angelegt hast.');
  const m = await loadSuggest();
  let canSug = false;
  try { canSug = !!m?.canSuggest?.({ personId: p.id }); } catch { canSug = false; }
  const photoRule = !viewer && perms.canUpload
    ? `<p class="muted">${esc(St.can('linkMedia', p.id)
      ? t('Ein eigenes Foto kannst du hier trotzdem hinzufügen: Fotos von verstorbenen Vorfahren darf jeder mit Hochladen-Recht ergänzen.')
      : t('Fotos von verstorbenen Vorfahren darf jeder mit Hochladen-Recht ergänzen. Alle anderen Fotos kannst du einem Administrator schicken.'))}</p>` : '';
  const body = `<p>${esc(reason)}</p>${photoRule}
    ${St.offline() ? '' : `<p class="muted">${esc(canSug
    ? t('Wenn etwas fehlt oder nicht stimmt, sende eine Korrektur oder Ergänzung, gern auch mit Fotos – ein Administrator prüft sie und trägt sie ein.')
    : t('Wenn etwas fehlt oder nicht stimmt, wende dich an einen Administrator.'))}</p>`}`;
  modal({
    title: t('Nur lesen'), body, width: 520,
    buttons: [
      { label: t('Schließen') },
      ...(canSug && !(St.can('upload') && St.can('linkMedia', p.id)) ? [{ label: t('Foto schicken'), onClick: ({ close }) => { close(); openSuggestion({ personId: p.id, photos: true }); } }] : []),
      ...(canSug ? [{ label: t('Korrektur oder Ergänzung senden'), primary: true, onClick: ({ close }) => { close(); openSuggestion({ personId: p.id }); } }] : []),
    ],
  });
}

function inspectorHTML(p) {
  const events = St.eventsOf(p.id);
  const names = S.personNames.get(p.id) || [];
  const labels = S.data.labels;
  const isStart = S.settings.start_person === p.id;
  const living = St.isLiving(p);
  const media = (S.mediaLinks.person_id.get(p.id) || []).map(l => ({ link: l, m: St.media(l.media_id) })).filter(x => x.m);
  const cites = S.citations.person_id.get(p.id) || [];
  const todos = S.data.todos.filter(x => x.person_id === p.id);
  const pfs = St.parentFamilies(p.id);
  const partners = St.partnerFamilies(p.id);
  const sibs = St.siblingsOf(p.id);
  const admin = St.can('admin');
  const upload = St.can('upload');

  const head = `<div class="insp-head ${genderClass(p)}">
    <button class="insp-photo" data-act="photo" title="${esc(t('Foto ändern'))}" aria-label="${esc(t('Foto ändern'))}">${avatar(p, 76)}<span>${icon('upload', 14)}</span></button>
    <div class="insp-title">
      <h2>${esc(St.fullName(p))}</h2>
      <div class="muted insp-life">${esc(headLine(p))}</div>
      <div class="insp-flags">${deceasedToggle(p, events)}<div class="save-status" role="status" aria-live="polite"></div></div>
      <div class="insp-actions">
        ${admin ? `<button class="icon-btn sm ${p.bookmarked ? 'on' : ''}" data-act="bookmark" title="${esc(t('Lesezeichen'))}">${icon('star', 15)}</button>` : ''}
        ${admin ? `<button class="icon-btn sm ${isStart ? 'on' : ''}" data-act="start" title="${esc(isStart ? t('Ist Hauptperson') : t('Als Hauptperson festlegen'))}">${icon('home', 15)}</button>` : ''}
        ${headLinks(p)}
        ${admin ? `<button class="icon-btn sm" data-act="merge" title="${esc(t('Mit Duplikat zusammenführen'))}">${icon('link', 15)}</button>` : ''}
        ${canDeletePerson(p) ? `<button class="icon-btn sm danger" data-act="delete" title="${esc(t('Person löschen'))}">${icon('trash', 15)}</button>` : ''}
      </div>
    </div>
  </div>`;

  // Namensfelder: keine Autokorrektur (sonst wird aus „Yıldız“ ein deutsches Wort), Großschreibung je Wort
  const NAME_ATTRS = 'autocapitalize="words" autocorrect="off" spellcheck="false" autocomplete="off"';
  const nameSec = section('name', t('Name & Geschlecht'), `
    <div class="grid2">
      <label class="field"><span>${esc(t('Vorname(n)'))}</span><input data-pf="first_name" value="${esc(p.first_name)}" ${NAME_ATTRS}></label>
      <label class="field"><span>${esc(t('Nachname'))}</span><input data-pf="last_name" value="${esc(p.last_name)}" ${NAME_ATTRS}></label>
      <label class="field"><span>${esc(t('Titel / Präfix'))}</span><input data-pf="name_prefix" value="${esc(p.name_prefix)}" placeholder="${esc(t('z. B. Dr., Hacı'))}" ${NAME_ATTRS}></label>
      <label class="field"><span>${esc(t('Namenszusatz'))}</span><input data-pf="name_suffix" value="${esc(p.name_suffix)}" placeholder="${esc(t('z. B. jun., Bey, Hanım'))}" ${NAME_ATTRS}></label>
    </div>
    <label class="field"><span>${esc(t('Rufname / Spitzname'))}</span><input data-pf="nickname" value="${esc(p.nickname)}" ${NAME_ATTRS}></label>
    <div class="field"><span>${esc(t('Geschlecht'))}</span><div class="seg gender-seg">${['M', 'F', 'U'].map(g => `<button data-act="gender" data-g="${g}" class="${p.gender === g ? 'on' : ''}">${genderSymbol(g)} ${esc(genderLabel(g))}</button>`).join('')}</div></div>
    <div class="grid2">
      <label class="field"><span>${esc(t('Etikett'))}</span><select data-pf="label_id"><option value="">${esc(t('Kein Etikett'))}</option>${labels.map(l => `<option value="${esc(l.id)}" ${p.label_id === l.id ? 'selected' : ''}>${esc(l.title)}</option>`).join('')}</select></label>
      <label class="field"><span>${esc(t('Datenschutz'))}</span><label class="check"><input type="checkbox" data-pf="is_private" ${p.is_private ? 'checked' : ''}> ${esc(t('Privat (nicht exportieren)'))}</label><small class="muted">${esc(t('Verwandte mit Zugang sehen die Person weiterhin.'))}</small></label>
    </div>`);

  const namesSec = section('names', t('Weitere Namen'), `
    ${names.map(n => `<div class="name-row" data-name="${esc(n.id)}">
      <select data-nf="type" aria-label="${esc(t('Namensart'))}">${NAME_TYPES.map(x => `<option value="${x.type}" ${x.type === n.type ? 'selected' : ''}>${esc(t(x.label))}</option>`).join('')}</select>
      <input data-nf="first_name" value="${esc(n.first_name)}" placeholder="${esc(t('Vorname'))}" aria-label="${esc(t('Vorname'))}" ${NAME_ATTRS}>
      <input data-nf="last_name" value="${esc(n.last_name)}" placeholder="${esc(t('Nachname'))}" aria-label="${esc(t('Nachname'))}" ${NAME_ATTRS}>
      <button class="icon-btn sm" data-act="name-del" title="${esc(t('Entfernen'))}" aria-label="${esc(t('Entfernen'))}">${icon('close', 13)}</button>
    </div>`).join('') || `<p class="muted small">${esc(t('z. B. Geburtsname, Ehename, Spitzname'))}</p>`}`,
  { count: names.length || null, action: `<button class="icon-btn sm" data-act="name-add" title="${esc(t('Namen hinzufügen'))}" aria-label="${esc(t('Namen hinzufügen'))}">${icon('plus', 15)}</button>` });

  const missing = ['BIRT', 'DEAT'].filter(tag => !events.some(e => e.type === tag) && (tag === 'BIRT' || !living));
  const evSec = section('events', t('Ereignisse & Fakten'), `
    <div class="ev-list">${events.map(ev => eventRow(ev, 'person')).join('') || ''}</div>
    <div class="btn-row">
      ${missing.map(tag => `<button class="btn small" data-act="ev-quick" data-tag="${tag}">${icon('plus', 13)} ${esc(eventType(tag).label)}</button>`).join('')}
      <button class="btn small" data-act="ev-add">${icon('plus', 13)} ${esc(missing.length ? t('Weitere …') : t('Ereignis hinzufügen …'))}</button>
    </div>`, { count: events.length || null });

  const famRow = (q, role, extra = '') => q ? `<div class="rel-row"><span class="gdot ${genderClass(q)}" aria-hidden="true"></span>${personLink(q)}<span class="rel-role">${esc(role)}</span>${extra}</div>` : '';
  // Schnellknöpfe je fehlendem Ereignis (Hochzeit bzw. Nikah – hier sind oft beide üblich); ohne Recht als Vorschlag
  const marrQuick = f => {
    const evs = St.familyEventsOf(f.id);
    const btns = [];
    if (!evs.some(e => e.type === 'MARR')) btns.push(`<button type="button" class="btn small ghost" data-act="marr-quick" data-tag="MARR" data-fid="${esc(f.id)}">${icon('plus', 12)} ${esc(t('Hochzeit eintragen'))}</button>`);
    if (!evs.some(e => e.type === '_NIKAH')) btns.push(`<button type="button" class="btn small ghost" data-act="marr-quick" data-tag="_NIKAH" data-fid="${esc(f.id)}">${icon('plus', 12)} ${esc(t('Nikah'))}</button>`);
    return btns.length ? `<div class="marr-quick">${btns.join('')}</div>` : '';
  };
  const relSec = section('relations', t('Familie'), `
    <h3 class="rel-h">${esc(t('Eltern'))}</h3>
    ${pfs.map(pf => `<div class="rel-group">
      ${famRow(pf.father, t('Vater'))}${famRow(pf.mother, t('Mutter'))}
      ${St.can('editFamily', pf.family.id) ? `<div class="rel-meta"><select data-act-change="child-rel" data-row="${esc(pf.row.id)}" class="mini">${CHILD_REL_TYPES.map(x => `<option value="${x.type}" ${x.type === pf.rel ? 'selected' : ''}>${esc(t(x.label))}</option>`).join('')}</select>
      ${canUnlinkChild(pf.row) ? `<button class="btn small ghost" data-act="unlink-child" data-row="${esc(pf.row.id)}">${esc(t('Von Eltern lösen'))}</button>` : ''}</div>` : childRelNote(pf.rel)}
    </div>`).join('') || `<p class="muted small">${esc(t('Keine Eltern sichtbar'))}</p>`}
    <h3 class="rel-h">${esc(t('Partner'))}</h3>
    ${partners.map(({ family: f, partner: q }) => `<div class="rel-group">
        ${q ? famRow(q, relTypeLabel(f.rel_type)) : `<div class="rel-row muted">${esc(t('Unbekannter Partner'))}</div>`}
        <div class="rel-meta">${marriageLine(f)}
        <button class="btn small fam-open" data-act="edit-family" data-fid="${esc(f.id)}">${icon(St.can('editFamily', f.id) ? 'edit' : 'family', 12)} ${esc(St.can('editFamily', f.id) ? t('Familie bearbeiten') : t('Familie ansehen'))}${famPhotoCount(f)}</button></div>
        ${marrQuick(f)}
        ${St.childrenOfFamily(f.id).map(c => famRow(c, childRole(c))).join('')}
      </div>`).join('') || `<p class="muted small">${esc(t('Keine Partner sichtbar'))}</p>`}
    ${sibs.length ? `<h3 class="rel-h">${esc(t('Geschwister'))}</h3>${sibs.map(s => famRow(s.person, siblingRole(s, p.id))).join('')}` : ''}
  `, { count: pfs.length + partners.length + sibs.length || null });

  const notesSec = section('notes', t('Notizen'), `<textarea data-pf="notes" rows="5" placeholder="${esc(t('Lebensgeschichte, Anekdoten, Hinweise …'))}">${esc(p.notes)}</textarea>`, { count: p.notes ? '•' : null });

  const mediaSec = section('media', t('Medien'), `
    <div class="media-grid">${media.map(({ m }) => `<div class="media-tile${p.photo_id === m.id ? ' main' : ''}" data-mid="${esc(m.id)}">
      ${tileFace(m)}
      <div class="media-tools">
        <button title="${esc(t('Als Profilbild'))}" aria-label="${esc(t('Als Profilbild'))}" data-act="media-main">${icon('user', 13)}</button>
        <button title="${esc(t('Zuordnung entfernen'))}" aria-label="${esc(t('Zuordnung entfernen'))}" data-act="media-unlink">${icon('close', 13)}</button>
      </div></div>`).join('')}
      ${upload ? `<button class="media-add" data-act="media-upload" title="${esc(t('Datei hochladen'))}">${icon('upload', 18)}<span>${esc(t('Hochladen'))}</span></button>` : photoTile(p)}
    </div>${!upload && !media.length ? `<p class="muted small">${esc(t('Keine Medien'))}</p>` : ''}`, { count: media.length || null });

  const srcSec = section('sources', t('Quellen'), `
    <div class="cite-list">${citeList(cites)}</div>
    <button class="btn small" data-act="cite-add" data-owner="person_id" data-oid="${esc(p.id)}">${icon('plus', 13)} ${esc(t('Quelle angeben'))}</button>`, { count: cites.length || null });

  const todoSec = section('todos', t('To-Dos'), `
    ${todos.map(x => `<label class="todo-row"><input type="checkbox" data-act-change="todo-toggle" data-tid="${esc(x.id)}" ${x.status === 'done' ? 'checked' : ''}><span class="${x.status === 'done' ? 'done' : ''}">${esc(x.title)}</span></label>`).join('')}
    <div class="todo-add"><input placeholder="${esc(placeholder(t('Neue Aufgabe, z. B. Sterbeurkunde anfordern'), t('Neue Aufgabe')))}" aria-label="${esc(t('Neue Aufgabe'))}" data-todo-new enterkeyhint="done"><button class="btn small" data-act="todo-add" title="${esc(t('Aufgabe hinzufügen'))}" aria-label="${esc(t('Aufgabe hinzufügen'))}">${icon('plus', 13)}</button></div>`, { count: todos.filter(x => x.status !== 'done').length || null });

  const meta = `<div class="insp-meta muted small">${esc(t('Erstellt {created} · Geändert {changed}', { created: fmtTs(p.created_at), changed: fmtTs(p.updated_at) }))}${p.gedcom_id ? ` · GEDCOM ${esc(p.gedcom_id)}` : ''}</div>`;

  return head + hiddenNote(p) + nameSec + evSec + relSec + namesSec + notesSec + mediaSec + srcSec + todoSec + meta;
}

/** Navigations-Links im Kopf (für Bearbeitungs- und Leseansicht gleich). */
function headLinks(p) {
  return `<a class="icon-btn sm" href="#/family/${esc(p.id)}" title="${esc(t('Familienansicht'))}">${icon('family', 15)}</a>
        <a class="icon-btn sm" href="#/tree/${esc(p.id)}" title="${esc(t('Interaktiver Baum'))}">${icon('tree', 15)}</a>
        <a class="icon-btn sm" href="#/reports?type=person&person=${esc(p.id)}" title="${esc(t('Personenbericht'))}">${icon('reports', 15)}</a>
        <a class="icon-btn sm" href="#/kinship?a=${esc(S.settings.start_person || '')}&b=${esc(p.id)}" title="${esc(t('Verwandtschaft zur Hauptperson'))}">${icon('kinship', 15)}</a>`;
}

/** Kindschaftsverhältnis als Text (nur wenn nicht leiblich). */
function childRelNote(rel) {
  if (!rel || rel === 'natural') return '';
  return `<div class="rel-meta"><span class="chip">${esc(childRelLabel(rel))}</span></div>`;
}

/** „⚭ 12.03.1950 in Berlin“ in der Partnerzeile; ohne Hochzeit `empty`. */
function marriageLine(f, empty = '') {
  const m = St.marriageEvent(f);
  if (!m) return empty;
  const where = St.eventPlace(m) ? St.eventPlace(m, { short: true }) : '';
  return `<span class="muted small">⚭ ${esc(fmtDate(m.date))}${where ? ` ${esc(inPlace(where))}` : ''}</span>`;
}

/** „ · 2 Fotos“ am Familien-Knopf, wenn Hochzeits- oder Familienfotos am Paar hängen. */
function famPhotoCount(f) {
  const n = mediaOf('family_id', f.id).filter(isImg).length;
  return n ? ` · ${esc(tn(n, '{n} Foto', '{n} Fotos'))}` : '';
}

/** Leseansicht der Bearbeitungsleiste: alles Sichtbare formatiert, keine Eingabefelder und Bearbeitungsknöpfe. */
function readOnlyHTML(p) {
  const events = St.eventsOf(p.id);
  const names = S.personNames.get(p.id) || [];
  const media = (S.mediaLinks.person_id.get(p.id) || []).map(l => St.media(l.media_id)).filter(Boolean);
  const cites = S.citations.person_id.get(p.id) || [];
  const todos = S.data.todos.filter(x => x.person_id === p.id);
  const pfs = St.parentFamilies(p.id);
  const partners = St.partnerFamilies(p.id);
  const sibs = St.siblingsOf(p.id);
  const lab = St.label(p.label_id);
  const photo = St.photoOf(p);

  const head = `<div class="insp-head ${genderClass(p)}">
    ${photo ? `<button type="button" class="insp-photo ro" data-act="media-open" data-mid="${esc(photo.id)}" title="${esc(t('Foto öffnen'))}" aria-label="${esc(t('Foto öffnen'))}">${avatar(p, 76)}</button>` : `<div class="insp-photo ro">${avatar(p, 76)}</div>`}
    <div class="insp-title">
      <h2>${esc(St.fullName(p))}</h2>
      <div class="muted insp-life">${esc(headLine(p))}</div>
      <div class="insp-actions">${headLinks(p)}</div>
      <div class="ro-bar">
        <button type="button" class="chip ro-chip" data-act="ro-info" aria-haspopup="dialog" title="${esc(t('Diese Angaben kannst du ansehen, aber nicht ändern'))}">${icon('lock', 12)}${esc(t('Nur lesen'))}</button>
        ${St.offline() || (St.can('upload') && St.can('linkMedia', p.id)) ? '' : `<button type="button" class="btn small ghost ro-suggest" data-act="photo-send" data-suggest data-pid="${esc(p.id)}" hidden>${icon('camera', 15)} ${esc(t('Foto schicken'))}</button>`}
        <button type="button" class="btn small ghost ro-suggest" data-act="suggest" data-suggest data-pid="${esc(p.id)}" hidden>${icon('suggest', 14)} ${esc(t('Korrektur oder Ergänzung senden'))}</button>
      </div>
      <div class="save-status" role="status" aria-live="polite"></div>
    </div>
  </div>`;

  const dl = rows => {
    const r = rows.filter(([, v]) => v);
    return r.length ? `<dl class="ro-dl">${r.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : '';
  };
  const nameSec = section('name', t('Name & Geschlecht'), dl([
    [t('Vorname(n)'), p.first_name], [t('Nachname'), p.last_name], [t('Titel / Präfix'), p.name_prefix],
    [t('Namenszusatz'), p.name_suffix], [t('Rufname'), p.nickname], [t('Geschlecht'), genderLabel(p.gender || 'U')],
    [t('Etikett'), lab?.title || ''],
  ]));

  const evSec = section('events', t('Ereignisse & Fakten'),
    events.length ? `<div class="ev-list">${events.map(ev => eventRowRO(ev, 'person')).join('')}</div>` : `<p class="muted small">${esc(t('Keine Ereignisse erfasst'))}</p>`,
    { count: events.length || null });

  const famRow = (q, role) => q ? `<div class="rel-row"><span class="gdot ${genderClass(q)}" aria-hidden="true"></span>${personLink(q)}<span class="rel-role">${esc(role)}</span></div>` : '';
  const relSec = section('relations', t('Familie'), `
    <h3 class="rel-h">${esc(t('Eltern'))}</h3>
    ${pfs.map(pf => `<div class="rel-group">${famRow(pf.father, t('Vater'))}${famRow(pf.mother, t('Mutter'))}${childRelNote(pf.rel)}</div>`).join('') || `<p class="muted small">${esc(t('Keine Eltern sichtbar'))}</p>`}
    <h3 class="rel-h">${esc(t('Partner'))}</h3>
    ${partners.map(({ family: f, partner: q }) => `<div class="rel-group">
        ${q ? famRow(q, relTypeLabel(f.rel_type)) : `<div class="rel-row muted">${esc(t('Unbekannter Partner'))}</div>`}
        <div class="rel-meta">${marriageLine(f, '<span></span>')}
        <button class="btn small fam-open" data-act="edit-family" data-fid="${esc(f.id)}">${icon('family', 12)} ${esc(t('Familie ansehen'))}${famPhotoCount(f)}</button></div>
        ${St.childrenOfFamily(f.id).map(c => famRow(c, childRole(c))).join('')}
      </div>`).join('') || `<p class="muted small">${esc(t('Keine Partner sichtbar'))}</p>`}
    ${sibs.length ? `<h3 class="rel-h">${esc(t('Geschwister'))}</h3>${sibs.map(s => famRow(s.person, siblingRole(s, p.id))).join('')}` : ''}
  `, { count: pfs.length + partners.length + sibs.length || null });

  const namesSec = names.length ? section('names', t('Weitere Namen'), dl(names.map(n => {
    const ty = NAME_TYPES.find(x => x.type === n.type);
    return [ty ? t(ty.label) : t('Name'), [n.first_name, n.last_name].filter(Boolean).join(' ') || '—'];
  })), { count: names.length }) : '';

  const notesSec = p.notes ? section('notes', t('Notizen'), `<p class="ro-notes">${esc(p.notes)}</p>`, { count: '•' }) : '';

  // Fotos von Vorfahren: Mitglieder mit Hochladen-Recht dürfen eigene Fotos verknüpfen (nie als Profilbild) und wieder lösen
  const linkable = St.can('upload') && St.can('linkMedia', p.id) && !St.can('edit', p.id);
  const tile = m => `<div class="media-tile ro-tile${p.photo_id === m.id ? ' main' : ''}" data-mid="${esc(m.id)}">${tileFace(m)}
      ${linkable && isOwn(m) ? `<div class="media-tools"><button type="button" title="${esc(t('Zuordnung entfernen'))}" aria-label="${esc(t('Zuordnung entfernen'))}" data-act="media-unlink-own">${icon('close', 13)}</button></div>` : ''}</div>`;
  const ask = linkable ? '' : photoTile(p);
  const mediaSec = media.length || linkable || ask ? section('media', t('Medien'), `<div class="media-grid">${media.map(tile).join('')}${ask}
      ${linkable ? `<button type="button" class="media-add" data-act="media-link-upload" title="${esc(t('Ein eigenes Foto mit dieser Person verknüpfen'))}">${icon('upload', 18)}<span>${esc(t('Foto hinzufügen'))}</span></button>` : ''}</div>
      ${linkable ? `<p class="muted small">${esc(t('Dein Foto wird mit dieser Person verknüpft. Solange kein Profilbild gewählt ist, erscheint das erste Foto als Bild der Person – ein Profilbild wählt nur ein Administrator.'))}</p>` : ''}`,
  { count: media.length || null }) : '';

  const srcSec = cites.length ? section('sources', t('Quellen'), `<div class="cite-list">${citeList(cites, { readOnly: true })}</div>`, { count: cites.length }) : '';

  // To-Dos sind persönlich (eigene Aufgaben) – auch ohne Bearbeitungsrecht an der Person anlegbar, aber nie in der Offline-Datei
  const todoSec = St.offline() ? '' : section('todos', t('To-Dos'), `
    ${todos.map(x => `<label class="todo-row"><input type="checkbox" data-act-change="todo-toggle" data-tid="${esc(x.id)}" ${x.status === 'done' ? 'checked' : ''}><span class="${x.status === 'done' ? 'done' : ''}">${esc(x.title)}</span></label>`).join('')}
    <div class="todo-add"><input placeholder="${esc(placeholder(t('Eigene Aufgabe, z. B. Oma nach dem Hochzeitsjahr fragen'), t('Neue Aufgabe')))}" aria-label="${esc(t('Neue Aufgabe'))}" data-todo-new enterkeyhint="done"><button class="btn small" data-act="todo-add" title="${esc(t('Aufgabe hinzufügen'))}" aria-label="${esc(t('Aufgabe hinzufügen'))}">${icon('plus', 13)}</button></div>`,
  { count: todos.filter(x => x.status !== 'done').length || null });

  const meta = `<div class="insp-meta muted small">${esc(t('Geändert {changed}', { changed: fmtTs(p.updated_at) }))}</div>`;
  return head + hiddenNote(p) + personHints(p) + nameSec + evSec + relSec + namesSec + notesSec + mediaSec + srcSec + todoSec + meta;
}

function fmtTs(ts) {
  if (!ts) return '–';
  const d = new Date(ts);
  return d.toLocaleDateString(locale()) + ' ' + d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
}

function bind(el) {
  el.dataset.bound = '1';
  el.addEventListener('focusin', () => syncHeadHeight(el), true);
  const pid = () => state.pid;
  // Speichern über St.saveField je (Person bzw. Name): Die ID wird beim Tippen festgehalten – wechselt die Anzeige vor
  // dem Speichern zu einer anderen Person, landet die Änderung trotzdem richtig. Je Datensatz nacheinander.
  const afterPerson = id => {
    const p = St.person(id);
    const h = $('.insp-title h2', el);
    if (h && p && state.pid === id) h.textContent = St.fullName(p);
  };
  const savePerson = (id, patch, delay = 450, base = null) => St.saveField('persons', id, patch, { delay, source: 'inspector', base }).then(() => afterPerson(id), saveError);
  const saveName = (id, patch, delay = 450, base = null) => St.saveField('names', id, patch, { delay, source: 'inspector', base }).catch(saveError);

  el.addEventListener('input', e => {
    const f = e.target.dataset.pf;
    if (f === 'notes') growNotes(e.target);
    if (f && e.target.type !== 'checkbox' && e.target.tagName !== 'SELECT') savePerson(el.dataset.pid, { [f]: e.target.value }, 450, { [f]: e.target.defaultValue });
    const nf = e.target.dataset.nf;
    if (nf && e.target.tagName !== 'SELECT') saveName(e.target.closest('[data-name]').dataset.name, { [nf]: e.target.value }, 450, { [nf]: e.target.defaultValue });
  });
  el.addEventListener('change', async e => {
    const tg = e.target;
    if (!el.contains(tg)) return; // Feld schon ersetzt (Personenwechsel) – die Warteschlange speichert trotzdem
    try {
      if (tg.dataset.pf) {
        const f = tg.dataset.pf;
        const v = tg.type === 'checkbox' ? (tg.checked ? 1 : 0) : tg.tagName === 'SELECT' ? (tg.value || null) : tg.value;
        savePerson(el.dataset.pid, { [f]: v }, 0, isText(tg) ? { [f]: tg.defaultValue } : null);
        if (tg.tagName === 'SELECT' || tg.type === 'checkbox') rerenderLater(el, rerender, 300);
      } else if (tg.dataset.nf) {
        saveName(tg.closest('[data-name]').dataset.name, { [tg.dataset.nf]: tg.value }, 0, isText(tg) ? { [tg.dataset.nf]: tg.defaultValue } : null);
      } else if (tg.dataset.actChange === 'child-rel') {
        await St.update('children', tg.dataset.row, { relation: tg.value });
      } else if (tg.dataset.actChange === 'todo-toggle') {
        await St.update('todos', tg.dataset.tid, { status: tg.checked ? 'done' : 'open' }, { source: 'inspector' });
        rerender();
      } else if (tg.dataset.actChange === 'deceased') {
        await toggleDeceased(St.person(state.pid), tg.checked);
      }
    } catch (err) { errorToast(err); }
  });
  el.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.matches('[data-todo-new]')) $('[data-act=todo-add]', el)?.click();
  });
  // Kopfzeile (Lebensdaten, Alter) sofort auffrischen – das Neuzeichnen wartet, solange der Fokus in der Leiste ist
  bindEvents(el, {
    rerender,
    onDate: () => {
      const p = St.person(state.pid), line = $('.insp-title .insp-life', el);
      if (p && line) line.textContent = headLine(p);
    },
  });

  el.addEventListener('click', async e => {
    const b = e.target.closest('[data-act]');
    if (!b || b.closest('.ev')) return; // Ereignisse übernimmt bindEvents
    const act = b.dataset.act;
    const p = St.person(pid());
    if (!p) return;
    // Nach einer langsamen Antwort kann schon eine andere Person gezeigt werden: deren Felder nicht anfassen
    const here = () => state.pid === p.id;
    const rerender = () => { if (here()) renderInspector(state.el, state.pid); };
    const addEvent = async tag => {
      const ev = await St.create('events', { person_id: p.id, type: tag }, { source: 'inspector' });
      rerender();
      if (here()) focusEvent(el, ev.id);
    };
    // Ohne Bearbeitungsrecht nur, was die Leseansicht anbietet: Aufklappen, Familie ansehen, eigene To-Dos, Hinweise,
    // Vorschläge, Hochzeit (als Vorschlag) und – bei Vorfahren – eigene Fotos verknüpfen bzw. lösen
    const READ_ACTS = ['toggle-sec', 'edit-family', 'todo-add', 'ro-info', 'suggest', 'marr-quick', 'media-link-upload', 'media-unlink-own', 'media-open', 'photo-send'];
    if (!St.can('edit', p.id) && !READ_ACTS.includes(act)) return;
    try {
      switch (act) {
        case 'toggle-sec': {
          const sec = b.closest('.insp-sec');
          sec.classList.toggle('open');
          b.setAttribute('aria-expanded', String(sec.classList.contains('open')));
          openSections[sec.dataset.sec] = sec.classList.contains('open');
          saveSections();
          break;
        }
        case 'ro-info':
          readOnlyInfo(p);
          break;
        case 'suggest':
          await openSuggestion({ personId: p.id });
          break;
        case 'photo-send':
          await openSuggestion({ personId: p.id, photos: true });
          break;
        case 'marr-quick':
          await addMarriage(p, b.dataset.tag, b.dataset.fid);
          break;
        case 'media-open':
          await openPhoto(b.closest('[data-mid]').dataset.mid, mediaOf('person_id', p.id));
          break;
        case 'media-link-upload':
          if (!St.can('upload') || !St.can('linkMedia', p.id)) return;
          await uploadMedia({ person_id: p.id }, { setPhoto: false });
          rerender();
          break;
        case 'media-unlink-own': {
          const mid = b.closest('[data-mid]').dataset.mid;
          const link = (S.mediaLinks.person_id.get(p.id) || []).find(l => l.media_id === mid);
          if (!link || !isOwn(St.media(mid))) return;
          if (!(await confirmDialog(t('Foto von dieser Person lösen? Das Foto selbst bleibt unter „Medien“ erhalten.'), { ok: t('Lösen'), danger: true }))) return;
          await St.remove('media_links', link.id);
          rerender();
          break;
        }
        case 'gender':
          await St.saveField('persons', p.id, { gender: b.dataset.g }, { delay: 0, source: 'inspector' });
          rerender();
          break;
        case 'bookmark':
          await St.update('persons', p.id, { bookmarked: p.bookmarked ? 0 : 1 });
          rerender();
          break;
        case 'start':
          await St.saveSettings({ start_person: p.id });
          toast(t('{name} ist jetzt die Hauptperson', { name: St.fullName(p) }));
          rerender();
          break;
        case 'delete':
          {
            const links = await accountLinks(p.id);
            const warn = links.length ? ' ' + tn(links.length,
              'Achtung: Diese Person ist mit einem Zugang verknüpft ({names}) – „Das bin ich“ bzw. Profile zeigen danach ins Leere und müssen unter „Benutzer & Profile“ neu zugeordnet werden.',
              'Achtung: Diese Person ist mit {n} Zugängen verknüpft ({names}) – „Das bin ich“ bzw. Profile zeigen danach ins Leere und müssen unter „Benutzer & Profile“ neu zugeordnet werden.',
              { names: links.join(', ') }) : '';
            if (!(await confirmDialog(t('{name} mit allen Ereignissen löschen? Familienbeziehungen werden aufgelöst.', { name: St.fullName(p) }) + ' '
              + (St.can('admin') ? t('Unter „Änderungen“ lässt sich das rückgängig machen.') : t('Ein Administrator kann das unter „Änderungen“ rückgängig machen.')) + warn, { title: t('Person löschen'), ok: t('Löschen'), danger: true }))) return;
            const next = St.parentsOf(p.id).father || St.parentsOf(p.id).mother || St.partnersOf(p.id)[0] || St.childrenOfPerson(p.id)[0];
            const res = await St.remove('persons', p.id);
            if (res?.warning) toast(res.warning, 'error', 8000); else toast(t('Person gelöscht'));
            if (next) window.FT.openPerson(next.id); else window.FT.go('#/persons');
          }
          break;
        case 'merge':
          await mergeDialog(p);
          break;
        case 'name-add':
          await once(`name|${p.id}`, async () => {
            await St.create('names', { person_id: p.id, type: p.gender === 'F' ? 'maiden' : 'birth', last_name: p.last_name }, { source: 'inspector' });
            openSections.names = true;
            rerender();
          });
          break;
        case 'name-del':
          await St.remove('names', b.closest('[data-name]').dataset.name, { source: 'inspector' });
          rerender();
          break;
        case 'ev-quick': {
          // Schnellknopf „+ Geburt“/„+ Tod“: gibt es das Ereignis inzwischen, nur hinspringen
          const has = St.eventsOf(p.id).find(x => x.type === b.dataset.tag);
          if (has) { rerender(); focusEvent(el, has.id); } else await once(`ev|${p.id}|${b.dataset.tag}`, () => addEvent(b.dataset.tag));
          break;
        }
        case 'ev-add': {
          const tag = await addEventMenu('person', St.eventsOf(p.id).map(x => x.type));
          if (!tag) return;
          // Hochzeit/Nikah gehören an die Familie mit dem Partner
          if (tag.startsWith('fam:')) { await addMarriage(p, tag.slice(4)); return; }
          await addEvent(tag);
          break;
        }
        case 'edit-family':
          await editFamily(b.dataset.fid);
          break;
        case 'unlink-child':
          // Haushalts-Familie: fremd eingetragene Kinder entfernt nur der Administrator (Knopf ist dann ausgeblendet)
          if (!canUnlinkChild(S.byId.children.get(b.dataset.row))) return;
          if (!(await confirmDialog(t('Verbindung zu diesen Eltern lösen? Die Personen bleiben erhalten.'), { ok: t('Lösen'), danger: true }))) return;
          await St.remove('children', b.dataset.row);
          rerender();
          if (here() && document.activeElement === document.body) el.focus({ preventScroll: true });
          break;
        case 'photo':
          await photoMenu(p);
          break;
        case 'media-upload':
          await uploadMedia({ person_id: p.id }, { setPhoto: !p.photo_id });
          rerender(); // Knopf behält den Fokus – automatische Aktualisierung würde übersprungen
          break;
        case 'media-main':
          await St.update('persons', p.id, { photo_id: b.closest('[data-mid]').dataset.mid });
          rerender();
          break;
        case 'media-unlink': {
          const mid = b.closest('[data-mid]').dataset.mid;
          const link = (S.mediaLinks.person_id.get(p.id) || []).find(l => l.media_id === mid);
          if (link) await St.remove('media_links', link.id);
          if (p.photo_id === mid) await St.update('persons', p.id, { photo_id: null });
          rerender();
          break;
        }
        case 'cite-add':
          await addCitation({ person_id: p.id });
          rerender();
          break;
        case 'cite-del':
          await St.remove('citations', b.closest('[data-cite]').dataset.cite, { source: 'inspector' });
          rerender();
          break;
        case 'todo-add': {
          const title = $('[data-todo-new]', el).value.trim();
          if (!title) return;
          await once(`todo|${p.id}|${title}`, async () => {
            await St.create('todos', { title, person_id: p.id }, { source: 'inspector' });
            if (!here()) return;
            const inp = $('[data-todo-new]', el);
            // Schon die nächste Aufgabe begonnen: weder leeren noch unter dem Cursor neu zeichnen
            if (inp?.value.trim() !== title) { rerenderLater(el, rerender, 0); return; }
            inp.value = '';
            rerender();
          });
          break;
        }
        default:
      }
    } catch (err) { errorToast(err); }
  });
}

/** Eben angelegtes Ereignis ins Bild holen und sein erstes Feld fokussieren (nur, solange es noch gezeigt wird). */
function focusEvent(el, evId) {
  const target = $(`.ev[data-ev="${CSS.escape(evId)}"]`, el);
  if (!target) return;
  syncHeadHeight(el.closest('#inspector') || el);
  target.scrollIntoView({ block: 'center', behavior: 'smooth' });
  setTimeout(() => { if (target.isConnected) $('[data-ef=value], [data-ef=date]', target)?.focus(); }, 200);
}

// ---------- Zusammenführen ----------

/** Führt Person `dupId` in `keep` zusammen: alles wird umgehängt, leere Felder ergänzt, Duplikat gelöscht. */
export function mergeOps(keep, dupId) {
  const dup = St.person(dupId);
  const ops = [];
  const patch = {};
  for (const k of ['first_name', 'last_name', 'name_prefix', 'name_suffix', 'nickname', 'notes', 'label_id', 'photo_id', 'ext_id', 'gedcom_id']) {
    if (!keep[k] && dup[k]) patch[k] = dup[k];
  }
  if (keep.gender === 'U' && dup.gender !== 'U') patch.gender = dup.gender;
  if (keep.notes && dup.notes && keep.notes !== dup.notes) patch.notes = `${keep.notes}\n\n${dup.notes}`;
  // „Privat“ und Lesezeichen gehen nicht verloren, wenn nur das Duplikat sie hatte
  if (dup.is_private && !keep.is_private) patch.is_private = 1;
  if (dup.bookmarked && !keep.bookmarked) patch.bookmarked = 1;
  if (Object.keys(patch).length) ops.push({ op: 'update', entity: 'persons', id: keep.id, data: patch });
  // Ereignis ohne jeden Inhalt (keine Daten, Notizen, Ursache, Quellen, Medien)?
  const bare = ev => !ev.date && !ev.place_id && !ev.notes && !ev.cause && !ev.description && !ev.value
    && !(S.citations.event_id.get(ev.id) || []).length && !(S.mediaLinks.event_id.get(ev.id) || []).length;
  const keepTypes = new Set(St.eventsOf(keep.id).filter(e => e.date || e.place_id).map(e => e.type));
  for (const ev of St.eventsOf(dupId)) {
    // Leere Doppel (z. B. zweite Geburt ohne Daten) nicht übernehmen
    if (keepTypes.has(ev.type) && ['BIRT', 'DEAT'].includes(ev.type) && bare(ev)) continue;
    ops.push({ op: 'update', entity: 'events', id: ev.id, data: { person_id: keep.id } });
  }
  for (const n of S.personNames.get(dupId) || []) ops.push({ op: 'update', entity: 'names', id: n.id, data: { person_id: keep.id } });
  if ((dup.first_name || dup.last_name) && (dup.first_name !== keep.first_name || dup.last_name !== keep.last_name)) {
    ops.push({ op: 'create', entity: 'names', data: { person_id: keep.id, type: 'variation', first_name: dup.first_name, last_name: dup.last_name } });
  }
  for (const c of S.citations.person_id.get(dupId) || []) ops.push({ op: 'update', entity: 'citations', id: c.id, data: { person_id: keep.id } });
  const keepMedia = new Set((S.mediaLinks.person_id.get(keep.id) || []).map(l => l.media_id));
  for (const l of S.mediaLinks.person_id.get(dupId) || []) {
    if (!keepMedia.has(l.media_id)) ops.push({ op: 'update', entity: 'media_links', id: l.id, data: { person_id: keep.id } });
  }
  for (const t of S.data.todos.filter(x => x.person_id === dupId)) ops.push({ op: 'update', entity: 'todos', id: t.id, data: { person_id: keep.id } });
  const keepParentFams = new Set(St.parentFamilies(keep.id).map(x => x.family.id));
  for (const x of St.parentFamilies(dupId)) {
    // Schon Kind dieser Familie – oder keep ist dort Elternteil (wäre sonst sein eigenes Kind)
    if (keepParentFams.has(x.family.id) || x.family.man_id === keep.id || x.family.woman_id === keep.id) ops.push({ op: 'delete', entity: 'children', id: x.row.id });
    else ops.push({ op: 'update', entity: 'children', id: x.row.id, data: { child_id: keep.id } });
  }
  const keepFams = S.spouseFams.get(keep.id) || [];
  const famNotes = new Map(); // Ziel-Familie → zusammengeführte Notizen
  for (const f of S.spouseFams.get(dupId) || []) {
    const dupSlot = f.man_id === dupId ? 'man_id' : 'woman_id';
    const other = dupSlot === 'man_id' ? f.woman_id : f.man_id;
    const kids = S.kids.get(f.id) || [];
    const ownRow = kids.find(c => c.child_id === keep.id); // keep wäre sein eigenes Kind
    if (other === keep.id) {
      // Duplikat ist als Partner von keep erfasst: keine Familie {keep, keep}, Platz leeren
      if (ownRow) ops.push({ op: 'delete', entity: 'children', id: ownRow.id });
      ops.push({ op: 'update', entity: 'families', id: f.id, data: { [dupSlot]: null } });
      continue;
    }
    const g = other && keepFams.find(x => x.id !== f.id && (x.man_id === other || x.woman_id === other));
    if (!g) {
      if (ownRow) ops.push({ op: 'delete', entity: 'children', id: ownRow.id });
      ops.push({ op: 'update', entity: 'families', id: f.id, data: { [dupSlot]: keep.id } });
      continue;
    }
    // Dasselbe Paar hat schon eine Familie g: Kinder, Ereignisse, Quellen, Medien, To-Dos dorthin, f löschen
    const gKids = new Set((S.kids.get(g.id) || []).map(c => c.child_id));
    let sort = gKids.size;
    for (const c of kids) {
      if (c.child_id === keep.id || gKids.has(c.child_id)) continue; // fällt mit f weg
      gKids.add(c.child_id);
      ops.push({ op: 'update', entity: 'children', id: c.id, data: { family_id: g.id, sort: sort++ } });
    }
    const gTypes = new Set(St.familyEventsOf(g.id).filter(e => e.date || e.place_id).map(e => e.type));
    for (const ev of St.familyEventsOf(f.id)) {
      if (gTypes.has(ev.type) && bare(ev)) continue;
      ops.push({ op: 'update', entity: 'events', id: ev.id, data: { family_id: g.id } });
    }
    for (const c of S.citations.family_id.get(f.id) || []) ops.push({ op: 'update', entity: 'citations', id: c.id, data: { family_id: g.id } });
    const gMedia = new Set((S.mediaLinks.family_id.get(g.id) || []).map(l => l.media_id));
    for (const l of S.mediaLinks.family_id.get(f.id) || []) {
      if (!gMedia.has(l.media_id)) ops.push({ op: 'update', entity: 'media_links', id: l.id, data: { family_id: g.id } });
    }
    for (const t of S.data.todos.filter(x => x.family_id === f.id)) ops.push({ op: 'update', entity: 'todos', id: t.id, data: { family_id: g.id } });
    const gNotes = famNotes.has(g.id) ? famNotes.get(g.id) : (g.notes || '');
    if (f.notes && !gNotes.includes(f.notes)) {
      famNotes.set(g.id, gNotes ? `${gNotes}\n\n${f.notes}` : f.notes);
      ops.push({ op: 'update', entity: 'families', id: g.id, data: { notes: famNotes.get(g.id) } });
    }
    ops.push({ op: 'delete', entity: 'families', id: f.id });
  }
  ops.push({ op: 'delete', entity: 'persons', id: dupId });
  return ops;
}

/** Admin: Zugänge und Profile, die auf Person pid verweisen („Das bin ich“, Startperson, Bezugs- oder Hinweis-Person eines Profils). */
async function accountLinks(pid) {
  if (!St.can('admin')) return [];
  let users = [], profiles = [];
  try { [users, profiles] = await Promise.all([St.api('GET', '/api/users'), St.api('GET', '/api/profiles')]); } catch { return []; }
  const names = (Array.isArray(users) ? users : []).filter(u => u.person_id === pid || u.start_person_id === pid).map(u => u.name || u.email);
  for (const pr of Array.isArray(profiles) ? profiles : []) if (pr.hint_person_id === pid || (pr.rules || []).some(r => r.root_person_id === pid)) names.push(t('Profil „{name}“', { name: pr.name }));
  return names;
}

/** Sind a und b direkt verwandt (Partner, Eltern/Kind)? Dann kein Zusammenführen. */
function directlyRelated(a, b) {
  return St.partnersOf(a).some(x => x.id === b)
    || St.childrenOfPerson(a).some(x => x.id === b)
    || St.childrenOfPerson(b).some(x => x.id === a);
}

async function mergeDialog(p) {
  const related = [...St.partnersOf(p.id), ...St.childrenOfPerson(p.id), ...St.parentFamilies(p.id).flatMap(x => [x.father, x.mother])].filter(Boolean).map(x => x.id);
  const c = await pickPerson({ title: t('Duplikat wählen, das in „{name}“ aufgehen soll', { name: St.fullName(p) }), allowNew: false, exclude: [p.id, ...related] });
  if (!c) return;
  const dup = St.person(c.id);
  if (directlyRelated(p.id, dup.id)) {
    toast(t('„{dup}“ ist als Partner, Elternteil oder Kind von „{name}“ erfasst und kann nicht zusammengeführt werden. Bitte zuerst die Verbindung lösen.', { dup: St.fullName(dup), name: St.fullName(p) }), 'error', 6000);
    return;
  }
  const links = await accountLinks(dup.id);
  const name = St.fullName(p);
  const summary = t('„{dup}“ ({dupDates}) wird in „{name}“ ({dates}) zusammengeführt: Ereignisse, Namen, Eltern, Partner, Kinder, Fotos und Quellen werden übernommen, leere Felder ergänzt und das Duplikat gelöscht.', {
    dup: St.fullName(dup), dupDates: St.lifespan(dup) || t('ohne Daten'), name, dates: St.lifespan(p) || t('ohne Daten'),
  }) + (links.length ? ' ' + tn(links.length,
    'Das Duplikat ist mit einem Zugang verknüpft ({names}) – „Das bin ich“ und Profile zeigen danach auf „{name}“.',
    'Das Duplikat ist mit {n} Zugängen verknüpft ({names}) – „Das bin ich“ und Profile zeigen danach auf „{name}“.',
    { names: links.join(', '), name }) : '') + ' ' + t('Vorher am besten eine Sicherung herunterladen.');
  if (!(await confirmDialog(summary, { title: t('Personen zusammenführen'), ok: t('Zusammenführen'), danger: true }))) return;
  const wasStart = S.settings.start_person === dup.id;
  // Zugänge („Das bin ich“, Startperson, Profilregeln) des Duplikats auf die behaltene Person umhängen
  await St.batch(mergeOps(p, dup.id), { repoint: { from: dup.id, to: p.id } });
  if (wasStart) await St.saveSettings({ start_person: p.id });
  toast(t('Personen zusammengeführt'), 'ok');
  rerender();
}

// ---------- Medien ----------

/**
 * Bricht das Hinzufügen mehrerer Dateien ab (Funkloch), wählt man meist dieselben noch einmal: Schon Gespeichertes und
 * Hochgeladenes wird dann weiterverwendet, statt ein zweites Foto anzulegen. Ziel + Datei → { at, ops, media }.
 */
const angefangen = new Map();

/** Lädt Dateien hoch, legt Medien an und verknüpft sie mit owner ({person_id} | {family_id} | null). */
export async function uploadMedia(owner, { setPhoto = false, files = null } = {}) {
  files = files || await pickFile();
  if (!files.length) return [];
  const created = [];
  const key = f => JSON.stringify([owner, f.name, f.size]);
  // Profilbild nur bei bearbeitbaren Personen (Fotos von Vorfahren werden nur verknüpft)
  const alsProfil = (i, f) => owner?.person_id && setPhoto && i === 0 && f.type.startsWith('image/') && St.can('edit', owner.person_id);
  for (const [k, a] of angefangen) if (Date.now() - a.at > 15 * 60e3) angefangen.delete(k);
  const letztes = new Map(angefangen);
  for (const [i, f] of files.entries()) {
    const vorher = letztes.get(key(f));
    if (vorher) {
      vorher.media ||= (await St.batch(vorher.ops))[0];
      const id = vorher.media.id;
      if (St.media(id)) {
        // Diesmal vielleicht als Profilbild gewählt, oder die Zuordnung wurde inzwischen entfernt: das nachholen
        const [ziel, wer] = Object.entries(owner || {})[0] || [];
        if (ziel && !(S.mediaLinks[ziel].get(wer) || []).some(l => l.media_id === id)) await St.create('media_links', { media_id: id, ...owner, sort: i });
        if (alsProfil(i, f) && St.person(owner.person_id)?.photo_id !== id) await St.update('persons', owner.person_id, { photo_id: id });
        created.push(vorher.media);
        continue;
      }
    }
    toast(t('Lade {file} hoch …', { file: f.name }), 'info', 1500);
    const up = await St.upload(f);
    let thumb = '';
    if (f.type.startsWith('image/')) {
      try { thumb = (await St.upload(await resizeImage(f, 360), 'thumb.jpg')).file; } catch { thumb = up.file; }
    }
    const ops = [{ op: 'create', entity: 'media', data: { title: f.name.replace(/\.[^.]+$/, ''), file: up.file, thumb, mime: f.type || up.mime } }];
    if (owner) ops.push({ op: 'create', entity: 'media_links', data: { media_id: '$0', ...owner, sort: i } });
    if (alsProfil(i, f)) ops.push({ op: 'update', entity: 'persons', id: owner.person_id, data: { photo_id: '$0' } });
    const lauf = { at: Date.now(), ops, media: null };
    angefangen.set(key(f), lauf);
    created.push(lauf.media = (await St.batch(ops))[0]);
  }
  for (const f of files) angefangen.delete(key(f));
  toast(tn(files.length, 'Datei hinzugefügt', '{n} Dateien hinzugefügt'), 'ok');
  return created;
}

async function photoMenu(p) {
  const linked = (S.mediaLinks.person_id.get(p.id) || []).map(l => St.media(l.media_id)).filter(m => m && (/^image/.test(m.mime) || /\.(jpe?g|png|gif|webp)$/i.test(m.file)));
  const upload = St.can('upload');
  const body = `<p class="muted">${esc(t('Profilbild für {name}', { name: St.fullName(p) }))}</p>
    <div class="media-grid big">${linked.map(m => `<button class="media-tile${p.photo_id === m.id ? ' main' : ''}" data-mid="${esc(m.id)}"><img src="${esc(St.mediaUrl(m.thumb || m.file))}" alt=""></button>`).join('')}
    ${upload ? `<button class="media-add" data-up>${icon('upload', 20)}<span>${esc(t('Neues Foto'))}</span></button>` : ''}</div>
    ${!upload && !linked.length ? `<p class="muted small">${esc(t('Noch keine Fotos zugeordnet.'))}</p>` : ''}`;
  const m = modal({
    title: t('Profilbild'), body, width: 460,
    buttons: p.photo_id ? [{ label: t('Profilbild entfernen'), danger: true, onClick: () => St.update('persons', p.id, { photo_id: null }) }, { label: t('Fertig') }] : [{ label: t('Fertig') }],
  });
  m.body.addEventListener('click', async e => {
    const tile = e.target.closest('[data-mid]');
    try {
      if (tile) { await St.update('persons', p.id, { photo_id: tile.dataset.mid }); m.close(); rerender(); }
      if (e.target.closest('[data-up]')) {
        const files = await pickFile('image/*');
        if (!files.length) return;
        m.close();
        await uploadMedia({ person_id: p.id }, { setPhoto: true, files: files.slice(0, 1) });
        rerender();
      }
    } catch (err) { errorToast(err); }
  });
}

// ---------- Familie bearbeiten (Dialog) ----------

/** Fotos des Paares (Hochzeit, Familie) als Kacheln; edit: mit Knöpfen zum Hochladen und zum Zuordnen vorhandener Fotos, sonst „Foto schicken“. */
function famPhotosHTML(fid, { edit = false } = {}) {
  const media = mediaOf('family_id', fid);
  const add = edit && St.can('upload');
  const head = `<h4 class="sub">${esc(t('Fotos'))}</h4>`;
  const ask = add || St.offline() ? '' : `<div data-suggest data-fid="${esc(fid)}" hidden>${media.length ? '' : head}<button type="button" class="btn small" data-fact="photo-send">${icon('camera', 14)} ${esc(t('Foto schicken'))}</button></div>`;
  if (!media.length && !add) return ask;
  return `${head}
    ${media.length ? `<div class="media-grid">${media.map(m => `<div class="media-tile" data-mid="${esc(m.id)}">${tileFace(m)}</div>`).join('')}</div>` : ''}
    ${add ? `<div class="btn-row"${media.length ? ' style="margin-top:8px"' : ''}><button type="button" class="btn small" data-fact="photo-add">${icon('upload', 13)} ${esc(t('Foto hinzufügen'))}</button><button type="button" class="btn small" data-fact="photo-pick">${icon('media', 13)} ${esc(t('Vorhandenes Foto wählen'))}</button></div>` : ask}`;
}
/** Tipp auf eine Fotokachel im Familien-Dialog → Foto-Dialog darüber; danach den Familien-Dialog auffrischen. */
function bindFamPhotos(m, fid, refresh = null) {
  revealSuggest(m.body);
  m.body.addEventListener('click', e => {
    if (e.target.closest('[data-fact="photo-send"]')) { openSuggestion({ familyId: fid, photos: true }); return; }
    const mid = e.target.closest('[data-act="media-open"]')?.closest('[data-mid]')?.dataset.mid;
    if (!mid) return;
    openPhoto(mid, mediaOf('family_id', fid), () => {
      if (!m.el.isConnected) return;
      refresh?.();
      m.body.querySelector(`[data-mid="${CSS.escape(mid)}"] .tile-open`)?.focus({ preventScroll: true });
    });
  });
}

/** Familie als Leseansicht (ohne Recht 'editFamily'). */
function viewFamily(fid) {
  ensureReadOnlyStyle();
  const f = St.family(fid);
  if (!f) return;
  const man = St.person(f.man_id), woman = St.person(f.woman_id);
  const evs = St.familyEventsOf(fid);
  const kids = S.kids.get(fid) || [];
  const rel = relTypeLabel(f.rel_type);
  const relNote = c => (c.relation && c.relation !== 'natural' ? `<span class="chip">${esc(childRelLabel(c.relation))}</span>` : '');
  const body = `
    <div class="fam-couple">
      <div>${man ? personLink(man) : `<span class="muted">${esc(t('Mann unbekannt'))}</span>`}</div>
      <span class="fam-ring">⚭</span>
      <div>${woman ? personLink(woman) : `<span class="muted">${esc(t('Frau unbekannt'))}</span>`}</div>
    </div>
    ${rel ? `<dl class="ro-dl"><dt>${esc(t('Beziehung'))}</dt><dd>${esc(rel)}</dd></dl>` : ''}
    <h4 class="sub">${esc(t('Ereignisse'))}</h4>
    ${evs.length ? `<div class="ev-list">${evs.map(ev => eventRowRO(ev, 'family')).join('')}</div>` : `<p class="muted small">${esc(t('Keine Ereignisse erfasst'))}</p>`}
    ${famPhotosHTML(fid)}
    <h4 class="sub">${esc(t('Kinder'))}</h4>
    <div class="kid-list">${kids.map(c => {
    const k = St.person(c.child_id);
    return k ? `<div class="kid-row"><span class="gdot ${genderClass(k)}"></span>${personLink(k)}${relNote(c)}</div>` : '';
  }).join('') || `<p class="muted small">${esc(t('Keine Kinder'))}</p>`}</div>
    ${f.notes ? `<h4 class="sub">${esc(t('Notizen'))}</h4><p class="ro-notes">${esc(f.notes)}</p>` : ''}`;
  const m = modal({ title: t('Familie'), body, width: 560, buttons: [{ label: t('Schließen'), primary: true }] });
  // Personen-Links schließen den Dialog (sonst bliebe er über der neuen Ansicht stehen)
  m.body.addEventListener('click', e => { if (e.target.closest('a.plink')) m.close(); });
  bindFamPhotos(m, fid);
}

/** Familien-Dialog; focusType: Datumsfeld dieses Ereignisses fokussieren (z. B. nach „Hochzeit eintragen“). */
export async function editFamily(fid, { focusType = null } = {}) {
  if (!St.can('editFamily', fid)) return viewFamily(fid);
  const render = () => {
    const f = St.family(fid);
    if (!f) return `<p class="muted">${esc(t('Familie wurde gelöscht.'))}</p>`;
    const man = St.person(f.man_id), woman = St.person(f.woman_id);
    const kids = (S.kids.get(fid) || []);
    return `<div data-fam="${esc(fid)}">
      <div class="fam-couple">
        <div>${man ? personLink(man) : `<span class="muted">${esc(t('Mann unbekannt'))}</span>`}</div>
        <span class="fam-ring">⚭</span>
        <div>${woman ? personLink(woman) : `<span class="muted">${esc(t('Frau unbekannt'))}</span>`}</div>
      </div>
      <div class="grid2">
        <label class="field"><span>${esc(t('Beziehung'))}</span><select data-ff="rel_type">${FAMILY_REL_TYPES.map(x => `<option value="${x.type}" ${x.type === f.rel_type ? 'selected' : ''}>${esc(t(x.label))}</option>`).join('')}</select></label>
        <div class="field"><span>${esc(t('Partner tauschen'))}</span><button class="btn small" data-fact="swap">${esc(t('Mann ⇄ Frau'))}</button></div>
      </div>
      <h4 class="sub">${esc(t('Ereignisse'))}</h4>
      <div class="ev-list">${St.familyEventsOf(fid).map(ev => eventRow(ev, 'family')).join('')}</div>
      <div class="btn-row">
        ${St.familyEventsOf(f.id).some(e => e.type === 'MARR') ? '' : `<button class="btn small" data-fact="ev-quick" data-tag="MARR">${icon('plus', 13)} ${esc(t('Hochzeit'))}</button>`}${St.familyEventsOf(f.id).some(e => e.type === '_NIKAH') ? '' : `<button class="btn small" data-fact="ev-quick" data-tag="_NIKAH">${icon('plus', 13)} ${esc(t('Nikah'))}</button>`}
        <button class="btn small" data-fact="ev-add">${icon('plus', 13)} ${esc(t('Weitere …'))}</button>
      </div>
      ${famPhotosHTML(fid, { edit: true })}
      <h4 class="sub">${esc(t('Kinder'))} <span class="muted small">${esc(t('(Reihenfolge mit ↑ ↓)'))}</span></h4>
      <div class="kid-list">${kids.map((c, i) => {
      const k = St.person(c.child_id);
      return `<div class="kid-row" data-row="${esc(c.id)}"><span class="gdot ${genderClass(k)}"></span>${personLink(k)}
          <select data-kf="relation" class="mini">${CHILD_REL_TYPES.map(x => `<option value="${x.type}" ${x.type === c.relation ? 'selected' : ''}>${esc(t(x.label))}</option>`).join('')}</select>
          <button class="icon-btn sm" data-fact="up" ${i === 0 ? 'disabled' : ''}>↑</button><button class="icon-btn sm" data-fact="down" ${i === kids.length - 1 ? 'disabled' : ''}>↓</button></div>`;
    }).join('') || `<p class="muted small">${esc(t('Keine Kinder'))}</p>`}</div>
      <h4 class="sub">${esc(t('Notizen'))}</h4>
      <textarea data-ff="notes" rows="3" aria-label="${esc(t('Notizen'))}">${esc(f.notes)}</textarea></div>`;
  };
  const m = modal({
    title: t('Familie bearbeiten'), body: render(), width: 560, guard: 'none',
    buttons: [
      ...(canDeleteFamily(St.family(fid) || { id: fid }) ? [{ label: t('Familie auflösen'), danger: true, onClick: async () => {
        if (!(await confirmDialog(t('Familie auflösen? Die Personen bleiben erhalten, nur die Verbindung (inkl. Kinder-Zuordnung und Familienereignisse) wird gelöscht.'), { ok: t('Auflösen'), danger: true }))) return false;
        await St.remove('families', fid);
      } }] : []),
      { label: t('Fertig'), primary: true, onClick: ({ body }) => (holdForDate(body) ? false : undefined) },
    ],
    onClose: () => heldNotice({ fid }),
  });
  const refresh = () => { const top = m.body.scrollTop; m.body.innerHTML = render(); m.body.scrollTop = top; revealSuggest(m.body); markPending({ restore: true }); };
  // Statuszeile „Speichert … / Gespeichert ✓ / Nicht gespeichert“ auch im Dialog (die der Leiste liegt dahinter)
  $('.modal-head h3', m.el)?.insertAdjacentHTML('afterend', '<div class="save-status fam-status" role="status" aria-live="polite"></div>');
  paintStatus();
  markPending({ restore: true });
  bindEvents(m.body, { rerender: refresh, source: 'family-dialog' });
  bindFamPhotos(m, fid, refresh);
  const saveFam = (patch, delay, base = null) => St.saveField('families', fid, patch, { delay, source: 'family-dialog', base }).catch(saveError);
  m.body.addEventListener('input', e => { if (e.target.dataset.ff === 'notes') saveFam({ notes: e.target.value }, 500, { notes: e.target.defaultValue }); });
  m.body.addEventListener('change', async e => {
    try {
      if (e.target.dataset.ff === 'rel_type') saveFam({ rel_type: e.target.value }, 0);
      if (e.target.dataset.ff === 'notes') saveFam({ notes: e.target.value }, 0, { notes: e.target.defaultValue });
      if (e.target.dataset.kf === 'relation') await St.update('children', e.target.closest('[data-row]').dataset.row, { relation: e.target.value });
    } catch (err) { errorToast(err); }
  });
  m.body.addEventListener('click', async e => {
    const b = e.target.closest('[data-fact]');
    if (!b) return;
    const f = St.family(fid);
    try {
      if (b.dataset.fact === 'swap') await St.update('families', fid, { man_id: f.woman_id, woman_id: f.man_id });
      else if (b.dataset.fact === 'ev-quick') {
        await once(`marr|${fid}`, async () => {
          if (!St.familyEventsOf(fid).some(x => x.type === b.dataset.tag)) await St.create('events', { family_id: fid, type: b.dataset.tag }, { source: 'family-dialog' });
        });
      }
      else if (b.dataset.fact === 'ev-add') {
        const tag = await addEventMenu('family');
        if (!tag) return;
        await St.create('events', { family_id: fid, type: tag }, { source: 'family-dialog' });
      } else if (b.dataset.fact === 'photo-add') await uploadMedia({ family_id: fid });
      else if (b.dataset.fact === 'photo-pick') {
        const { pickMedia } = await import('./views/media.js');
        const linked = mediaOf('family_id', fid);
        const mid = await pickMedia({ title: t('Foto für diese Familie wählen'), exclude: linked.map(x => x.id), first: [f.man_id, f.woman_id, ...(S.kids.get(fid) || []).map(c => c.child_id)] });
        if (!mid) return;
        await St.create('media_links', { media_id: mid, family_id: fid, sort: linked.length });
      } else if (b.dataset.fact === 'up' || b.dataset.fact === 'down') {
        const kids = (S.kids.get(fid) || []).slice();
        const i = kids.findIndex(k => k.id === b.closest('[data-row]').dataset.row);
        const j = b.dataset.fact === 'up' ? i - 1 : i + 1;
        if (j < 0 || j >= kids.length) return;
        [kids[i], kids[j]] = [kids[j], kids[i]];
        await St.batch(kids.map((k, n) => ({ op: 'update', entity: 'children', id: k.id, data: { sort: n } })));
      }
      refresh();
    } catch (err) { errorToast(err); }
  });
  if (focusType) {
    // Nach „Hochzeit eintragen“: Datumsfeld des Ereignisses fokussieren
    const ev = St.familyEventsOf(fid).find(x => x.type === focusType);
    const di = ev && m.body.querySelector(`[data-ev="${CSS.escape(ev.id)}"] [data-ef=date]`);
    if (di) setTimeout(() => { di.focus(); di.scrollIntoView({ block: 'center' }); }, 60);
  }
}

export { refreshPlaceList, formatLong };
