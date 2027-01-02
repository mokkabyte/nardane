// Zugriffe (nur Admin): wer sich angemeldet, etwas heruntergeladen oder über den KI-Zugang nachgesehen hat (GET /api/access).
// Gleiche Zugriffe direkt hintereinander, etwa zehn angesehene Personen, stehen als eine Zeile „10 ×“ da.
import * as St from '../store.js';
import { $, esc, icon, errorToast, fmtDateTime, emptyState, kiChip, segSelect, logTabs, bindLogTabs } from '../ui.js';
import { t, tn, N_, fmtNum } from '../i18n.js';

const PAGE = 300;
const FILTER = {
  all: [N_('Alle'), () => true],
  login: [N_('Anmeldungen'), r => r.kind.startsWith('login')],
  files: [N_('Downloads'), r => r.kind === 'export' || r.kind === 'backup'],
  ki: [N_('KI'), r => r.kind.startsWith('ki')],
};
const WHAT = {
  login: N_('Angemeldet'), login_link: N_('Mit einem Link aus der E-Mail angemeldet'), login_reset: N_('Neues Passwort festgelegt und angemeldet'),
  login_invite: N_('Einladung angenommen und angemeldet'), login_failed: N_('Anmeldung fehlgeschlagen'), backup: N_('Sicherung heruntergeladen'),
  ki_created: N_('KI-Schlüssel angelegt'), ki_changed: N_('KI-Schlüssel geändert'), ki_on: N_('KI-Schlüssel eingeschaltet'), ki_off: N_('KI-Schlüssel ausgeschaltet'),
  ki_all_off: N_('Alle KI-Schlüssel ausgeschaltet'), ki_revoked: N_('KI-Schlüssel widerrufen'),
};
const EXPORT = { gedcom: N_('GEDCOM-Datei heruntergeladen'), json: N_('Stammbaumdaten (.json) heruntergeladen'), offline: N_('Offline-Datei erstellt'), calendar: N_('Kalender heruntergeladen') };
const TOOL = { // Werkzeug → gelungen, nicht ausgeführt (etwa: Suchwort zu kurz, Angabe verborgen)
  stand: [N_('Stand abgefragt'), N_('Stand nicht abgefragt')], person_suchen: [N_('Nach Personen gesucht'), N_('Suche nicht ausgeführt')], person_lesen: [N_('Person angesehen'), N_('Person nicht gezeigt')],
  vorschlagen: [N_('Vorschlag gesendet'), N_('Vorschlag nicht angenommen')], aendern: [N_('Stammbaum geändert'), N_('Änderung nicht angenommen, nichts gespeichert')],
};
const DENIED = {
  key: N_('Abgewiesen: Der Schlüssel ist falsch oder widerrufen'), asleep: N_('Abgewiesen: Der Schlüssel war ausgeschaltet'), net: N_('Abgewiesen: Diese Adresse ist nicht erlaubt'),
  http: N_('Abgewiesen: Die Verbindung war nicht verschlüsselt'), proxy: N_('Abgewiesen: Der Proxy ist nicht eingetragen'), limit: N_('Abgewiesen: Zu viele Anfragen in einer Minute'),
};

/** Ein Zugriff in Worten → { text, bad } */
function what(r) {
  const [tool, how] = r.detail.split(':');
  if (r.kind === 'ki') return { text: how === 'vorschau' ? t('Änderung vorbereitet, noch nichts gespeichert') : TOOL[tool] ? t(TOOL[tool][how ? 1 : 0]) : tool };
  if (r.kind === 'ki_denied') return { text: DENIED[r.detail] ? t(DENIED[r.detail]) : r.detail, bad: true };
  if (r.kind === 'login_failed') return { text: r.detail === 'confirm' ? t('Falsches Passwort bei der erneuten Abfrage') : t(WHAT.login_failed), bad: true };
  if (r.kind === 'export') return { text: EXPORT[r.detail] ? t(EXPORT[r.detail]) : r.detail };
  return { text: WHAT[r.kind] ? t(WHAT[r.kind]) : r.kind };
}
const isNew = r => r.kind.startsWith('login') && r.detail === 'new_device';
/** Wie viele Personen oder Änderungen? Beim Anmelden und bei Abweisungen nichts. */
function amount(r, sum) {
  if (r.n == null || ['calendar', 'stand', 'vorschlagen'].includes(r.detail)) return '';
  const p = { n: fmtNum(sum) };
  return r.detail.startsWith('aendern') ? tn(sum, '{n} Änderung', '{n} Änderungen', p) : tn(sum, '{n} Person', '{n} Personen', p);
}
const byKi = r => !r.user_id && !!r.key_name;
const who = r => (byKi(r) ? r.key_name : r.user_name || (r.user_id ? t('Gelöschter Benutzer') : t('Unbekannt')));

/** Gleiche Zugriffe direkt hintereinander zusammenfassen (neueste zuerst). */
function grouped(rows) {
  const key = r => [r.kind, r.detail, r.user_id, r.key_id, r.ip].join('|'), out = [];
  for (const r of rows) {
    const g = out[out.length - 1];
    if (g && g.key === key(r)) { g.rows.push(r); continue; }
    out.push({ key: key(r), rows: [r] });
  }
  return out;
}

function rowHtml({ rows }) {
  const r = rows[0], n = rows.length, w = what(r), from = fmtDateTime(rows[n - 1].ts), to = fmtDateTime(r.ts);
  const more = [n > 1 ? `${fmtNum(n)} ×` : '', amount(r, rows.reduce((s, x) => s + (x.n || 0), 0)), r.kind === 'backup' ? r.detail : '', r.user_id && r.key_name ? t('„{name}“', { name: r.key_name }) : ''].filter(Boolean);
  return `<tr${w.bad ? ' class="ac-bad"' : ''}>
    <td class="ac-when small">${esc(to)}${from === to ? '' : `<small class="muted">${esc(t('seit {zeit}', { zeit: from }))}</small>`}</td>
    <td class="ac-who">${byKi(r) ? `${kiChip()} ` : ''}<b>${esc(who(r))}</b></td>
    <td class="ac-what">${esc(w.text)}${more.length ? ` <span class="muted">· ${esc(more.join(' · '))}</span>` : ''}${isNew(r) ? ` <span class="chip st-invited">${esc(t('neues Gerät'))}</span>` : ''}</td>
    <td class="ac-ip small muted">${esc(r.ip)}</td>
  </tr>`;
}

const state = { rows: [], done: false, filter: 'all' };
let seq = 0;

function draw(el) {
  const list = $('#ac-list', el);
  if (!list) return;
  const shown = state.rows.filter(FILTER[state.filter][1]);
  list.innerHTML = shown.length ? `<div class="list-wrap"><table class="list access-table"><thead><tr><th>${esc(t('Zeit'))}</th><th>${esc(t('Wer'))}</th><th>${esc(t('Was'))}</th><th>${esc(t('Adresse||Internet'))}</th></tr></thead>
    <tbody>${grouped(shown).map(rowHtml).join('')}</tbody></table></div>`
    : emptyState(t('Nichts gefunden'), state.done ? t('In den letzten 90 Tagen gab es hier keinen Zugriff.') : t('In den geladenen Einträgen ist nichts dabei. Lade ältere Einträge dazu.'));
  $('#ac-more', el).hidden = state.done;
}

async function load(el, { reset = false } = {}) {
  const mine = ++seq, btn = $('#ac-more', el);
  if (reset) { state.rows = []; state.done = false; }
  const last = state.rows[state.rows.length - 1];
  btn.disabled = true;
  try {
    const rows = await St.api('GET', `/api/access?limit=${PAGE}${last ? `&before=${last.id}` : ''}`);
    if (mine !== seq || !el.isConnected) return;
    state.rows.push(...rows);
    state.done = rows.length < PAGE;
    draw(el);
  } catch (e) { if (mine === seq) errorToast(e); } finally { btn.disabled = false; }
}

export default {
  title: N_('Zugriffe'),
  inspector: false,
  render(el, route) {
    if (!St.can('admin')) { el.innerHTML = emptyState(t('Kein Zugriff'), t('Diese Seite ist nur für Administratoren.')); return; }
    const want = route?.query?.get('f');
    state.filter = FILTER[want] ? want : 'all';
    el.innerHTML = `<div class="page admin-page">
      <div class="page-head"><div><h2>${esc(t('Zugriffe'))}</h2>
        <p class="muted">${esc(t('Wer sich wann angemeldet, etwas heruntergeladen oder über den KI-Zugang nachgesehen hat. Namen aus dem Stammbaum und Suchwörter stehen hier nie. Nach 90 Tagen verschwinden die Einträge von selbst.'))}</p></div>
        <button class="btn" id="ac-reload">${icon('refresh', 14)} ${esc(t('Aktualisieren'))}</button></div>
      ${logTabs('access')}
      <p class="info-box">${icon('shield', 14)}<span>${esc(t('Kommt dir eine Anmeldung fremd vor? Ändere dein Passwort und beende unter „Benutzer & Profile“ alle Sitzungen dieser Person.'))}</span></p>
      <div class="filters"><div class="seg" id="ac-filter" role="group" aria-label="${esc(t('Anzeigen'))}">${Object.entries(FILTER).map(([k, [l]]) => `<button type="button" data-f="${k}"${k === state.filter ? ' class="on"' : ''}>${esc(t(l))}</button>`).join('')}</div></div>
      <div id="ac-list"><p class="muted">${esc(t('Wird geladen …'))}</p></div>
      <div class="center ac-more"><button class="btn" id="ac-more" hidden>${esc(t('Ältere Einträge laden'))}</button></div>
    </div>`;
    bindLogTabs(el);
    load(el, { reset: true });
    $('#ac-reload', el).onclick = () => load(el, { reset: true });
    $('#ac-more', el).onclick = () => load(el);
    $('#ac-filter', el).addEventListener('click', e => { const b = e.target.closest('[data-f]'); if (b) { state.filter = b.dataset.f; segSelect(b); draw(el); } });
    return () => { seq++; };
  },
  onChange() { return true; },
};
