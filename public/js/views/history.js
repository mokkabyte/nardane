// Änderungen (nur Admin): Änderungsprotokoll gruppiert nach Vorgang (batch_id), mit Benutzer, Zeit,
// Vorher/Nachher-Vergleich und „Rückgängig“. Tipp-Serien (derselbe Datensatz, derselbe Benutzer, Abstand ≤ 2 min)
// erscheinen als eine aufklappbare Zeile „… ({n} Schritte)“ mit erstem Vorher und letztem Nachher; jeder Schritt
// bleibt darin einzeln rückgängig zu machen.
import * as St from '../store.js';
import { S } from '../store.js';
import { $, $$, esc, icon, toast, errorToast, confirmDialog, modal, relTime, fmtDateTime, emptyState, kiChip, kiName, logTabs, bindLogTabs } from '../ui.js';
import { eventType, typeLabel, genderLabel, GENDERS, FAMILY_REL_TYPES, CHILD_REL_TYPES, NAME_TYPES } from '../types.js';
import { initialsOf } from '../auth.js';
import { t, tn, N_, fmtNum } from '../i18n.js';
import { fmtDate } from '../dates.js';
import { summaryText, parseJSON } from '../summary.js';
import { BEREICHE } from '../altbestand.js';

const PAGE = 150;
const SERIES_GAP = 2 * 60e3; // höchstens 2 Minuten zwischen zwei Schritten einer Serie
const ACTION = { create: [N_('Neu'), 'a-create'], update: [N_('Geändert'), 'a-update'], delete: [N_('Gelöscht'), 'a-delete'], import: [N_('Import'), 'a-import'], export: [N_('Export'), 'a-import'], undo: [N_('Rückgängig'), 'a-undo'], merge: [N_('Zusammengeführt'), 'a-update'], repoint: [N_('Umgehängt'), 'a-update'] };
const ENTITY = {
  persons: N_('Person'), families: N_('Familie'), children: N_('Kind-Zuordnung'), events: N_('Ereignis'), places: N_('Ort'), names: N_('Weiterer Name'),
  media: N_('Medium'), media_links: N_('Medien-Zuordnung'), sources: N_('Quelle'), citations: N_('Quellenangabe'), todos: N_('To-Do'), labels: N_('Etikett'),
  settings: N_('Einstellungen'), json: N_('Sicherung'), offline: N_('Offline-Datei'), gedcom: 'GEDCOM', users: N_('Benutzer & Profile'), grants: N_('Freigabe (alt)'), ...BEREICHE,
};
const FIELD = {
  first_name: N_('Vorname'), last_name: N_('Nachname'), name_prefix: N_('Titel||Ehrentitel'), name_suffix: N_('Namenszusatz'), nickname: N_('Rufname'),
  gender: N_('Geschlecht'), is_private: N_('Privat'), bookmarked: N_('Lesezeichen'), label_id: N_('Etikett'), photo_id: N_('Profilbild'), notes: N_('Notizen'),
  man_id: N_('Mann'), woman_id: N_('Frau'), rel_type: N_('Beziehung'), family_id: N_('Familie'), child_id: N_('Kind'), relation: N_('Verhältnis'), sort: N_('Reihenfolge'),
  person_id: N_('Person'), event_id: N_('Ereignis'), type: N_('Art'), date: N_('Datum'), place_id: N_('Ort'), description: N_('Beschreibung'), value: N_('Wert'), cause: N_('Ursache'),
  name: N_('Name'), county: N_('Kreis'), state: N_('Bundesland'), country: N_('Land'), lat: N_('Breite'), lon: N_('Länge'), title: N_('Titel'), file: N_('Datei'), mime: N_('Dateityp'),
  media_id: N_('Medium'), source_id: N_('Quelle'), page: N_('Seite'), quality: N_('Qualität'), author: N_('Autor'), publication: N_('Veröffentlichung'),
  repository: N_('Archiv'), call_number: N_('Signatur'), url: N_('Link'), text: N_('Text'), status: N_('Status'), priority: N_('Priorität'), due: N_('Fällig'), color: N_('Farbe'),
};
const FLAG_DEFAULTS = { is_private: 0, bookmarked: 0, sort: 0, priority: 2 };
const SKIP = new Set(['id', 'created_at', 'updated_at', 'date_sort', 'created_by', 'gedcom_id', 'ext_id', 'thumb', 'refs']);
const REF = { person_id: 'persons', man_id: 'persons', woman_id: 'persons', child_id: 'persons', place_id: 'places', family_id: 'families', source_id: 'sources', label_id: 'labels', media_id: 'media', photo_id: 'media', event_id: 'events' };
const optLabel = (list, v) => (list.some(x => (x.type ?? x.tag) === v) ? typeLabel(list, v) : v);
/** Übersetzte Bezeichnungen (Tabellen oben sind deutsch und mit N_() markiert). */
const actionLabel = a => (ACTION[a] ? t(ACTION[a][0]) : a);
const entityLabel = e => (ENTITY[e] ? t(ENTITY[e]) : e);
const fieldLabel = k => (FIELD[k] ? t(FIELD[k]) : k);

const state = { rows: [], done: false, user: '', entity: '', q: '', open: new Set() };
let seqLoad = 0;


// Im selben Vorgang gelöschte Datensätze (Stand vorher) – damit z. B. ein zusammengeführter Ort noch mit Namen erscheint
let gone = new Map(); // "entity:id" → Zeile

/** Bezeichnung für eine ID (Person, Ort, Familie …) – soweit im geladenen Stammbaum vorhanden. */
function refName(field, id) {
  if (!id) return '';
  const ent = REF[field];
  const row = ent && (S.byId[ent]?.get(id) || gone.get(`${ent}:${id}`));
  if (!row) return id.length > 12 ? `${id.slice(0, 8)}…` : id;
  if (ent === 'persons') return St.fullName(row);
  if (ent === 'places') return St.placeName(row) || row.name || id;
  if (ent === 'families') return [St.person(row.man_id), St.person(row.woman_id)].filter(Boolean).map(p => St.fullName(p)).join(' & ') || t('Familie');
  if (ent === 'events') return St.eventLabel(row);
  return row.title || row.name || id;
}

function fmtVal(field, v, entity, row) {
  if (v == null || v === '') return '';
  if (REF[field]) return refName(field, v);
  if (field === 'gender') return GENDERS[v] ? genderLabel(v) : v;
  if (field === 'is_private' || field === 'bookmarked') return +v ? t('Ja') : t('Nein');
  if (field === 'type' && entity === 'events') return eventType(v, row?.family_id ? 'family' : 'person').label || v;
  if (field === 'type' && entity === 'names') return optLabel(NAME_TYPES, v);
  if (field === 'rel_type') return optLabel(FAMILY_REL_TYPES, v);
  if (field === 'relation') return optLabel(CHILD_REL_TYPES, v);
  if (field === 'date' && typeof v === 'string') return fmtDate(v);
  if (typeof v === 'object') return JSON.stringify(v);
  const s = String(v);
  return s.length > 300 ? s.slice(0, 300) + ' …' : s;
}

/** Vorher/Nachher als Tabelle der geänderten Felder. */
function diffTable(r) {
  const before = parseJSON(r.before), after = parseJSON(r.after);
  if (!before && !after) return '';
  const keys = [...new Set([...Object.keys(before || {}), ...Object.keys(after || {})])].filter(k => !SKIP.has(k));
  const rows = [];
  for (const k of keys) {
    const a = before?.[k], b = after?.[k];
    const same = JSON.stringify(a ?? '') === JSON.stringify(b ?? '');
    if (before && after && same) continue;
    // Neu angelegt/gelöscht: Standardwerte (nicht privat, keine Reihenfolge …) nicht als Änderung zeigen
    if (!(before && after) && (FLAG_DEFAULTS[k] ?? null) === +(a ?? b ?? 0)) continue;
    const fa = before ? fmtVal(k, a, r.entity, before) : '', fb = after ? fmtVal(k, b, r.entity, after) : '';
    if (!fa && !fb) continue;
    rows.push(`<tr><th>${esc(fieldLabel(k))}</th><td class="d-old">${fa ? `<del>${esc(fa)}</del>` : '<span class="faint">–</span>'}</td><td class="d-new">${fb ? `<ins>${esc(fb)}</ins>` : '<span class="faint">–</span>'}</td></tr>`);
  }
  if (!rows.length) return `<p class="muted small">${esc(t('Keine inhaltlichen Unterschiede.'))}</p>`;
  return `<table class="diff"><thead><tr><th>${esc(t('Feld'))}</th><th>${esc(t('Vorher'))}</th><th>${esc(t('Nachher'))}</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

/** Aufeinanderfolgende Zeilen mit gleicher batch_id bilden einen Vorgang. */
function groupRows(rows) {
  const groups = [];
  for (const r of rows) {
    const key = r.batch_id ? `b:${r.batch_id}` : `r:${r.id}`;
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.rows.push(r);
    else groups.push({ key, batch: r.batch_id || null, rows: [r] });
  }
  for (const g of groups) {
    g.rows.sort((a, b) => (a.id ?? 0) - (b.id ?? 0)); // innerhalb des Vorgangs chronologisch
    const f = g.rows[0];
    g.ts = g.rows[g.rows.length - 1].ts || f.ts;
    g.ki = !!f.ki;
    g.user = f.ki ? kiName(f.user_name) : f.user_name || '';
    g.note = f.note || '';
    g.user_id = f.user_id || null;
    g.undone = g.rows.find(r => r.undone_at)?.undone_at || null;
    g.canUndo = !!g.batch && !g.undone && g.rows.some(r => r.can_undo);
    // Hauptzeile: neu angelegte Person > gelöschtes Medium (sonst stünde nur das geleerte Profilbild da) > sonst erste Zeile
    g.main = g.rows.find(r => r.entity === 'persons' && r.action === 'create') || g.rows.find(r => r.entity === 'media' && r.action === 'delete') || g.rows.find(r => r.entity === 'persons') || f;
  }
  return groups;
}

/** Datensatz einer Einzeländerung („events:abc“) oder null. */
function recKey(r) {
  const row = parseJSON(r.after) || parseJSON(r.before);
  return row?.id ? `${r.entity}:${row.id}` : null;
}
const tsOf = x => Date.parse(x || '') || 0;

/**
 * Aufeinanderfolgende Vorgänge (neueste zuerst) mit genau einer Änderung am selben Datensatz durch denselben Benutzer,
 * höchstens 2 min auseinander → eine Serie { series: true, key, groups (neueste zuerst) }. Nur „Neu“ und „Geändert“;
 * „Neu“ kann nur der erste (älteste) Schritt sein. Rückgängig gemachte Vorgänge bleiben einzeln, ebenso die einer KI: Jeder hat seine Begründung.
 */
export function seriesOf(groups) {
  const out = [];
  const single = g => (g.rows.length === 1 && !g.undone && !g.ki && (g.rows[0].action === 'update' || g.rows[0].action === 'create') ? recKey(g.rows[0]) : null);
  for (const g of groups) {
    const key = single(g);
    const prev = out[out.length - 1];
    const tail = prev && (prev.series ? prev.groups[prev.groups.length - 1] : prev); // ältester Schritt des Vorgängers
    const prevKey = prev && (prev.series ? prev.rec : single(prev));
    if (key && prevKey === key && tail.rows[0].action !== 'create' && String(tail.user_id ?? '') === String(g.user_id ?? '')
      && tsOf(tail.rows[0].ts) - tsOf(g.rows[0].ts) <= SERIES_GAP) {
      if (prev.series) prev.groups.push(g);
      else out[out.length - 1] = { series: true, rec: key, groups: [prev, g] };
      continue;
    }
    out.push(g);
  }
  for (const x of out) if (x.series) x.key = `s:${x.groups[x.groups.length - 1].key}`; // stabil, auch wenn Neueres dazukommt
  return out;
}

/** Zusammengefasste Zeile einer Serie: erstes Vorher, letztes Nachher. */
function seriesRow(x) {
  const first = x.groups[x.groups.length - 1].rows[0], last = x.groups[0].rows[0];
  return { ...last, action: first.action === 'create' ? 'create' : 'update', before: first.action === 'create' ? null : first.before, after: last.after };
}

function seriesHtml(x) {
  const n = x.groups.length;
  const row = seriesRow(x);
  const g0 = x.groups[0];
  const from = x.groups[n - 1].rows[0].ts, to = g0.rows[0].ts;
  const open = state.open.has(x.key);
  const who = g0.user || (g0.user_id ? t('Unbekannt') : t('System / Bestand'));
  const ac = ACTION[row.action]?.[1] || '';
  return `<div class="hist-group hist-series${open ? ' open' : ''}" data-key="${esc(x.key)}">
    <div class="hg-head">
      <span class="user-ava sm" title="${esc(who)}">${esc(g0.user ? initialsOf(g0.user) : '·')}</span>
      <div class="hg-main">
        <div class="hg-title"><span class="act ${ac}">${esc(actionLabel(row.action))}</span> ${esc(summaryText(row) || entityLabel(row.entity))} <span class="muted">${esc(tn(n, '({n} Schritt)', '({n} Schritte)'))}</span></div>
        <div class="hg-meta muted small"><b>${esc(who)}</b> · <span title="${esc(t('{from} bis {to}', { from: fmtDateTime(from, { seconds: true }), to: fmtDateTime(to, { seconds: true }) }))}">${esc(relTime(to))}</span></div>
      </div>
      <div class="hg-actions">
        <button class="icon-btn sm hg-toggle" data-toggle title="${esc(t('Details'))}">${icon('forward', 14)}</button>
      </div>
    </div>
    ${open ? `<div class="hg-body">
      <p class="muted small">${esc(t('Zusammengefasst: erster Stand vorher, letzter Stand nachher. Einzelne Schritte lassen sich unten rückgängig machen – den neuesten zuerst.'))}</p>
      ${withGone(x.groups.flatMap(g => g.rows), () => diffTable(row))}
      <div class="hist-steps hist-list">${x.groups.map(groupHtml).join('')}</div>
    </div>` : ''}
  </div>`;
}

function groupHtml(g) {
  const n = g.rows.length;
  const more = n - 1;
  const counts = {};
  for (const r of g.rows) counts[r.action] = (counts[r.action] || 0) + 1;
  const ac = ACTION[g.main.action]?.[1] || '';
  const open = state.open.has(g.key);
  const who = g.user || (g.user_id ? t('Unbekannt') : t('System / Bestand'));
  return `<div class="hist-group${g.undone ? ' undone' : ''}${open ? ' open' : ''}" data-key="${esc(g.key)}">
    <div class="hg-head">
      <span class="user-ava sm" title="${esc(who)}">${g.ki ? icon('ki', 15) : esc(g.user ? initialsOf(g.user) : '·')}</span>
      <div class="hg-main">
        <div class="hg-title"><span class="act ${ac}">${esc(actionLabel(g.main.action))}</span> ${esc(summaryText(g.main) || entityLabel(g.main.entity))}${n > 1 ? ` <span class="muted">${esc(tn(more, 'und {n} weitere Änderung', 'und {n} weitere Änderungen'))}</span>` : ''}</div>
        <div class="hg-meta muted small">${g.ki ? `${kiChip()} <b>${esc(g.rows[0].user_name)}</b>` : `<b>${esc(who)}</b>`} · <span title="${esc(fmtDateTime(g.ts, { seconds: true }))}">${esc(relTime(g.ts))}</span>
          ${n > 1 ? ' · ' + Object.entries(counts).map(([a, c]) => `${esc(fmtNum(c))}× ${esc(actionLabel(a))}`).join(', ') : ''}
          ${g.undone ? ` · <span class="undone-chip">${icon('undo', 11)} ${esc(t('rückgängig gemacht {when}', { when: relTime(g.undone) }))}</span>` : ''}
          ${!g.undone && g.rows.some(r => r.file_purged) ? ` · <span class="undone-chip">${icon('trash', 11)} ${esc(t('Datei endgültig gelöscht – nicht mehr rückgängig zu machen'))}</span>` : ''}</div>
        ${g.note ? `<div class="hg-note small">${esc(t('Begründung: {text}', { text: g.note }))}</div>` : ''}
      </div>
      <div class="hg-actions">
        ${g.canUndo ? `<button class="btn small" data-undo="${esc(g.batch)}">${icon('undo', 13)} ${esc(t('Rückgängig'))}</button>` : ''}
        <button class="icon-btn sm hg-toggle" data-toggle title="${esc(t('Details'))}">${icon('forward', 14)}</button>
      </div>
    </div>
    ${open ? `<div class="hg-body">${withGone(g.rows, () => g.rows.map(rowHtml).join(''))}</div>` : ''}
  </div>`;
}

/** fn() mit den im Vorgang gelöschten Datensätzen als Namensquelle ausführen. */
function withGone(rows, fn) {
  const prev = gone;
  gone = new Map();
  for (const r of rows) {
    const b = r.action === 'delete' ? parseJSON(r.before) : null;
    if (b?.id) gone.set(`${r.entity}:${b.id}`, b);
  }
  try { return fn(); } finally { gone = prev; }
}

/**
 * Gelöschtes Medium: Die Datei bleibt für „Rückgängig“ und die Sicherungen liegen. „Datei endgültig löschen“ entfernt sie
 * vom Server – nur, wenn kein anderes Medium sie nutzt (das prüft auch der Server).
 */
const sameFile = (a, b) => !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase();
function fileHtml(r) {
  const m = r.entity === 'media' && r.action === 'delete' ? parseJSON(r.before) : null;
  if (!m?.file || r.file_purged || St.media(m.id)) return '';
  if (S.data.media.some(x => sameFile(x.file, m.file) || sameFile(x.thumb, m.file))) return `<p class="muted small">${esc(t('Die Datei wird noch von einem anderen Medium verwendet und bleibt erhalten.'))}</p>`;
  const extern = /^(https?:|data:)/i.test(m.file); // Internetadresse oder eingebettetes Bild: liegt nicht auf dem Server
  return `<div class="btn-row hr-file"><a class="btn small" href="${esc(St.mediaUrl(m.file))}" target="_blank" rel="noopener">${icon('eye', 13)} ${esc(t('Datei ansehen'))}</a>
    ${extern ? '' : `<button class="btn small danger" data-purge="${esc(r.id)}">${icon('trash', 13)} ${esc(t('Datei endgültig löschen'))}</button>`}</div>`;
}

/** Rückfrage mit Bild und klaren Folgen → true/false. */
function confirmPurge(m) {
  const img = String(m.mime || '').startsWith('image/');
  const body = `${img ? `<div class="media-big hr-preview"><img src="${esc(St.mediaUrl(m.thumb || m.file))}" alt=""></div>` : ''}
    <p>${esc(m.title ? t('Die Datei zu „{title}“ wird vom Server gelöscht. Das lässt sich nicht rückgängig machen, auch nicht über das Änderungsprotokoll.', { title: m.title })
    : t('Diese Datei wird vom Server gelöscht. Das lässt sich nicht rückgängig machen, auch nicht über das Änderungsprotokoll.'))}</p>
    <p class="muted small">${esc(t('Ältere Sicherungen und externe Kopien enthalten die Datei noch, bis sie überschrieben werden.'))}</p>`;
  return new Promise(resolve => {
    let done = false;
    const end = v => { done = true; resolve(v); };
    modal({
      title: t('Datei endgültig löschen'), body, width: 440,
      buttons: [{ label: t('Abbrechen'), onClick: () => end(false) }, { label: t('Endgültig löschen'), danger: true, onClick: () => end(true) }],
      onClose: () => { if (!done) resolve(false); },
    });
  });
}

function rowHtml(r) {
  const ac = ACTION[r.action]?.[1] || '';
  const link = r.entity === 'persons' && r.entity_id && St.person(r.entity_id) ? ` <a class="small" href="#/family/${esc(r.entity_id)}">${esc(t('öffnen'))}</a>` : '';
  return `<div class="hist-row">
    <div class="hr-head"><span class="act ${ac}">${esc(actionLabel(r.action))}</span><span class="chip">${esc(entityLabel(r.entity))}</span><span>${esc(summaryText(r))}</span>${link}
      <span class="muted small hr-time">${esc(fmtDateTime(r.ts, { seconds: true }))}</span></div>
    ${diffTable(r)}
    ${fileHtml(r)}
  </div>`;
}

function filtered() {
  const q = St.normSearch(state.q);
  // Suche im angezeigten (übersetzten) und im gespeicherten Kurztext
  return state.rows.filter(r => (!state.user || String(r.user_id ?? '') === state.user)
    && (!state.entity || r.entity === state.entity)
    && (!q || St.normSearch(`${summaryText(r)} ${r.summary} ${r.ki ? kiName(r.user_name) : r.user_name || ''} ${r.note || ''}`).includes(q)));
}

function draw(el) {
  const list = $('#hi-list', el);
  if (!list) return;
  const groups = seriesOf(groupRows(filtered()));
  list.innerHTML = groups.length ? groups.map(x => (x.series ? seriesHtml(x) : groupHtml(x))).join('')
    : state.rows.length ? emptyState(t('Keine passenden Änderungen'), t('Filter anpassen oder ältere Einträge laden.'))
      : emptyState(t('Noch keine Änderungen'), t('Sobald jemand etwas im Stammbaum ändert, erscheint es hier.'));
  $('#hi-more', el).hidden = state.done || !state.rows.length;
  // Filterlisten aus den geladenen Zeilen
  const users = new Map();
  for (const r of state.rows) users.set(String(r.user_id ?? ''), r.ki ? kiName(r.user_name) : r.user_name || (r.user_id ? t('Unbekannt') : t('System / Bestand')));
  const us = $('#hi-user', el);
  us.innerHTML = `<option value="">${esc(t('Alle Benutzer'))}</option>` + [...users].map(([id, n]) => `<option value="${esc(id)}">${esc(n)}</option>`).join('');
  us.value = users.has(state.user) ? state.user : '';
  const ents = [...new Set(state.rows.map(r => r.entity))];
  const es = $('#hi-entity', el);
  es.innerHTML = `<option value="">${esc(t('Alle Bereiche'))}</option>` + ents.map(e => `<option value="${esc(e)}">${esc(entityLabel(e))}</option>`).join('');
  es.value = ents.includes(state.entity) ? state.entity : '';
  const count = groups.length;
  $('#hi-count', el).textContent = tn(count, '{n} Vorgang', '{n} Vorgänge');
}

async function loadMore(el, { reset = false } = {}) {
  const seq = ++seqLoad;
  if (reset) { state.rows = []; state.done = false; }
  const last = state.rows[state.rows.length - 1];
  const qs = new URLSearchParams({ limit: String(PAGE) });
  if (last?.id != null) qs.set('before', String(last.id));
  const btn = $('#hi-more', el);
  if (btn) btn.disabled = true;
  try {
    const r = await St.api('GET', `/api/changes?${qs}`);
    if (seq !== seqLoad || !el.isConnected) return;
    const rows = Array.isArray(r) ? r : r?.rows || r?.changes || [];
    // Ohne „before“-Unterstützung käme dieselbe Seite erneut – Dubletten verwerfen
    const known = new Set(state.rows.map(x => x.id));
    const fresh = rows.filter(x => !known.has(x.id));
    state.rows.push(...fresh);
    state.done = rows.length < PAGE || !fresh.length;
    draw(el);
  } catch (e) {
    if (seq === seqLoad) errorToast(e);
  } finally { if (btn) btn.disabled = false; }
}

export default {
  title: N_('Änderungen'),
  inspector: false,
  render(el) {
    if (!St.can('admin')) { el.innerHTML = emptyState(t('Kein Zugriff'), t('Das Änderungsprotokoll ist nur für Administratoren.')); return; }
    el.innerHTML = `<div class="page admin-page">
      <div class="page-head"><div><h2>${esc(t('Änderungen'))}</h2>
        <p class="muted">${esc(t('Wer hat wann was geändert – mit Vorher/Nachher. Einzelne Vorgänge lassen sich rückgängig machen, solange sie nicht von späteren Änderungen überholt wurden.'))}</p></div>
        <button class="btn" id="hi-reload">${icon('history', 14)} ${esc(t('Aktualisieren'))}</button></div>
      ${logTabs('history')}
      <div class="filters">
        <input type="search" id="hi-q" placeholder="${esc(t('Suchen …'))}" value="${esc(state.q)}">
        <select id="hi-user"></select><select id="hi-entity"></select>
        <span class="list-count" id="hi-count"></span>
      </div>
      <div id="hi-list" class="hist-list" data-keep-scroll="hist"><p class="muted">${esc(t('Wird geladen …'))}</p></div>
      <div class="center" style="margin-top:14px"><button class="btn" id="hi-more" hidden>${esc(t('Ältere Änderungen laden'))}</button></div>
    </div>`;
    bindLogTabs(el);
    loadMore(el, { reset: true });
    $('#hi-reload', el).onclick = () => loadMore(el, { reset: true });
    $('#hi-more', el).onclick = () => loadMore(el);
    $('#hi-q', el).addEventListener('input', e => { state.q = e.target.value; draw(el); });
    $('#hi-user', el).addEventListener('change', e => { state.user = e.target.value; draw(el); });
    $('#hi-entity', el).addEventListener('change', e => { state.entity = e.target.value; draw(el); });
    $('#hi-list', el).addEventListener('click', async e => {
      const ub = e.target.closest('[data-undo]');
      if (ub) {
        e.stopPropagation();
        const grp = groupRows(filtered()).find(g => g.batch === ub.dataset.undo);
        // Gesehener Stand: jüngste Zeile des Vorgangs aus allen geladenen (neueste zuerst), nicht nur aus den gefilterten
        const ts = state.rows.find(r => r.batch_id === ub.dataset.undo)?.ts;
        const user = grp?.user || t('unbekannt');
        const what = grp ? summaryText(grp.main) || entityLabel(grp.main.entity) : '';
        const n = grp?.rows.length || 0;
        const ask = !grp ? t('Diesen Vorgang von {user} rückgängig machen?', { user })
          : n > 1 ? t('„{what}“ ({n} Änderungen) von {user} rückgängig machen?', { what, n: fmtNum(n), user })
            : t('„{what}“ von {user} rückgängig machen?', { what, user });
        const msg = `${ask} ${t('Der vorherige Stand wird wiederhergestellt; das Rückgängigmachen erscheint selbst wieder im Protokoll.')}`;
        if (!(await confirmDialog(msg, { title: t('Rückgängig machen'), ok: t('Rückgängig') }))) return;
        ub.disabled = true;
        try {
          await St.api('POST', `/api/changes/${encodeURIComponent(ub.dataset.undo)}/undo`, { ts });
          toast(t('Änderung rückgängig gemacht'), 'ok');
          await St.reload();
          St.emit('change', { entity: 'batch', op: 'undo' });
          await loadMore(el, { reset: true });
        } catch (err) {
          errorToast(err);
          ub.disabled = false;
          if (err.status === 409) await loadMore(el, { reset: true }); // Liste war veraltet: neuen Stand zeigen
        }
        return;
      }
      const pb = e.target.closest('[data-purge]');
      if (pb) {
        const row = state.rows.find(r => String(r.id) === pb.dataset.purge);
        if (!row || !(await confirmPurge(parseJSON(row.before)))) return;
        pb.disabled = true;
        try {
          await St.api('POST', `/api/changes/${encodeURIComponent(row.id)}/purge-file`);
          toast(t('Datei endgültig gelöscht'), 'ok');
          await loadMore(el, { reset: true });
        } catch (err) { errorToast(err); pb.disabled = false; }
        return;
      }
      if (e.target.closest('a')) return;
      const head = e.target.closest('.hg-head');
      if (!head) return;
      const key = head.parentElement.dataset.key;
      if (state.open.has(key)) state.open.delete(key); else state.open.add(key);
      draw(el);
    });
    return () => { seqLoad++; };
  },
  // Stammbaum-Änderungen anderer Ansichten: Liste nicht neu laden (Knopf „Aktualisieren“)
  onChange() { return true; },
};
