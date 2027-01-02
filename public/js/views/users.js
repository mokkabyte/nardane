// Benutzer & Profile (nur Admin), drei Reiter:
//  · Benutzer – einladen (mit Link zum Weitergeben), bearbeiten, sperren/entsperren, Einladung erneut senden, Sitzungen beenden, löschen
//  · Profile  – WAS jemand sieht: benannte, wiederverwendbare Regeln („Familienzweig von Zeynep …“) mit Live-Vorschau
//  · Rollen   – WAS jemand darf: Bearbeiten / Ergänzen / Hochladen / Exportieren
import * as St from '../store.js';
import { S } from '../store.js';
import { $, $$, esc, icon, toast, errorToast, modal, confirmDialog, pickPerson, avatar, relTime, fmtDateTime, copyText, popupMenu, emptyState, hiddenText } from '../ui.js';
import { initialsOf, roleName } from '../auth.js';
import { t, tn, N_, LANGS, isLang, getLang, fmtNum, compare, translate } from '../i18n.js';
import { NAME } from '../marke.js';
import { langName, switchLanguage } from '../lang-ui.js';

// ---------- Regeln eines Profils: Bedeutung & Texte ----------

/** of: Kurzfassung mit Bezugsperson {name} (Profil-Karten, Profil-Liste im Benutzer-Dialog). Texte mit N_ markiert, übersetzt beim Anzeigen. */
export const SCOPES = {
  branch: {
    label: N_('Familienzweig'), of: N_('Familienzweig von {name}'), up: true, down: true,
    desc: N_('Vorfahren der Bezugsperson bis zur gewählten Generation und <b>alle deren Nachkommen</b> – Geschwister, Onkel, Tanten, Cousins und deren Kinder. Ideal für „die Familie meiner Frau“: die andere Seite bleibt unsichtbar.'),
  },
  descendants: { label: N_('Nachkommen'), of: N_('Nachkommen von {name}'), up: false, down: true, desc: N_('Die Bezugsperson und ihre Kinder, Enkel, Urenkel … – nicht aber Eltern oder Geschwister.') },
  ancestors: { label: N_('Vorfahren'), of: N_('Vorfahren von {name}'), up: true, down: false, desc: N_('Die Bezugsperson und ihre direkte Linie nach oben: Eltern, Großeltern, Urgroßeltern … (ohne Geschwister und Cousins).') },
  person: { label: N_('Nur diese Person'), of: N_('Nur {name}'), up: false, down: false, desc: N_('Ausschließlich die Bezugsperson selbst – auf Wunsch mit ihren Partnern.') },
  all: { label: N_('Gesamter Stammbaum'), of: N_('Gesamter Stammbaum'), up: false, down: false, noRoot: true, desc: N_('Alle Personen des Stammbaums. Verwaltung (Benutzer, Import, Einstellungen) bleibt trotzdem den Administratoren vorbehalten.') },
};
// Generationen als ganze Wendungen je Stufe (Satzbau/Endungen sind je Sprache anders); höhere Stufen: „… {n}. Generation“
const UP_BRANCH = { 1: N_('{n} – bis Eltern (inkl. Geschwister)'), 2: N_('{n} – bis Großeltern (inkl. Cousins)'), 3: N_('{n} – bis Urgroßeltern (inkl. Cousins 2. Grades)'), 4: N_('{n} – bis Ururgroßeltern (inkl. Cousins 3. Grades)') };
const UP_ANC = { 1: N_('{n} – Eltern'), 2: N_('{n} – Großeltern'), 3: N_('{n} – Urgroßeltern'), 4: N_('{n} – Ururgroßeltern') };
const UP_TO = { 1: N_('bis Eltern'), 2: N_('bis Großeltern'), 3: N_('bis Urgroßeltern'), 4: N_('bis Ururgroßeltern') };
const DOWN_OPT = { 1: N_('{n} – bis Kinder'), 2: N_('{n} – bis Enkel'), 3: N_('{n} – bis Urenkel'), 4: N_('{n} – bis Ururenkel') };
const DOWN_TO = { 1: N_('bis Kinder'), 2: N_('bis Enkel'), 3: N_('bis Urenkel'), 4: N_('bis Ururenkel') };
const STATUS = { invited: [N_('Eingeladen'), 'st-invited'], active: [N_('Aktiv'), 'st-active'], disabled: [N_('Gesperrt'), 'st-disabled'] };

/** Rechte einer Rolle: [Feld, Bezeichnung, Icon, Erklärung in einem Satz] */
export const CAPS = [
  ['can_edit', N_('Bearbeiten'), 'edit', N_('Vorhandene Personen, Familien, Ereignisse und Quellen im sichtbaren Bereich ändern.')],
  ['can_add', N_('Ergänzen'), 'plus', N_('Neue Personen, Angehörige, Ereignisse und Quellen anlegen – selbst Angelegtes auch ändern.')],
  ['can_upload', N_('Hochladen'), 'upload', N_('Fotos und Dokumente hochladen und Personen zuordnen (nur zusammen mit Bearbeiten oder Ergänzen).')],
  ['can_export', N_('Exportieren'), 'download', N_('Den sichtbaren Ausschnitt als GEDCOM-Datei herunterladen.')],
  ['can_household', N_('Eigenen Haushalt bearbeiten'), 'family', N_('Die eigene Familie ändern: Ehepartner und gemeinsame Kinder der verknüpften Person („Das bin ich“), Hochzeit und Nikah eintragen. Nur zusammen mit „Ergänzen“; Eltern und Geschwister bleiben lesend.')],
];
/** Recht, das sich aus einem anderen ergibt: Wer „Bearbeiten“ darf, ändert den eigenen Haushalt ohnehin. */
const capImplied = (r, k) => k === 'can_household' && !r?.[k] && !!r?.can_edit;
/**
 * Beschreibungen der eingebauten Rollen, wie sie (deutsch) in der Datenbank stehen – unverändert werden sie übersetzt
 * angezeigt. Je Rolle alle mitgelieferten Standardtexte (lib/db.mjs: BUILTIN_ROLES, OLD_ROLE_DESCRIPTIONS).
 */
const ROLE_DESC = {
  admin: [N_('Sieht und darf alles, verwaltet Benutzer, Profile und Rollen.')],
  editor: [N_('Darf im freigegebenen Bereich ändern, ergänzen und Fotos hochladen.')],
  contributor: [
    N_('Sieht den freigegebenen Bereich, ergänzt Neues (Personen, Fotos), ändert selbst Angelegtes und den eigenen Haushalt.'),
    N_('Sieht den freigegebenen Bereich, darf Neues ergänzen (Personen, Fotos) und nur selbst Angelegtes ändern.'),
  ],
  viewer: [N_('Darf den freigegebenen Bereich nur ansehen.')],
};
const roleDesc = r => (r?.description && ROLE_DESC[r.id]?.includes(r.description) ? t(r.description) : r?.description || '');

const newRule = (root = null) => ({ root_person_id: root, scope: 'branch', up: 2, down: null, partners: 1, hide_living: 0 });
const normRule = g => ({
  root_person_id: g.root_person_id || null,
  scope: SCOPES[g.scope] ? g.scope : 'branch',
  up: g.up == null || g.up === '' ? 2 : +g.up,
  down: g.down == null || g.down === '' ? null : +g.down,
  partners: g.partners == null ? 1 : +!!g.partners,
  hide_living: +!!g.hide_living,
});
/** Für die API: nur die Felder des Vertrags, Optionen passend zum Ausschnitt (Recht kommt von der Rolle). */
const apiRule = g => {
  const sc = SCOPES[g.scope];
  return {
    root_person_id: sc.noRoot ? null : g.root_person_id,
    scope: g.scope,
    up: sc.up ? g.up : 0,
    down: sc.down ? g.down : null,
    partners: g.partners ? 1 : 0,
    hide_living: g.hide_living ? 1 : 0,
  };
};

const pName = id => { const p = St.person(id); return p ? St.fullName(p) : ''; };
const nPers = n => { const c = +n || 0; return tn(c, '{n} Person', '{n} Personen', { n: fmtNum(c) }); };

/** „Familienzweig von Zeynep Yıldız · 3 Generationen · mit Partnern · Lebende ausgeblendet“ → {text, broken} */
export function ruleSummary(raw) {
  const g = normRule(raw);
  const sc = SCOPES[g.scope];
  const who = sc.noRoot ? '' : pName(g.root_person_id);
  const out = [sc.noRoot ? t(sc.label) : t(sc.of, { name: who || t('(Person fehlt)') })];
  if (g.scope === 'branch') out.push(g.up >= 99 ? t('alle Generationen') : tn(g.up, '{n} Generation', '{n} Generationen'));
  if (g.scope === 'ancestors') out.push(g.up >= 99 ? t('alle Vorfahren') : UP_TO[g.up] ? t(UP_TO[g.up]) : t('bis {n}. Generation', { n: g.up }));
  if (sc.down && g.down != null) out.push(g.down === 0 ? t('ohne jüngere Generationen') : DOWN_TO[g.down] ? t(DOWN_TO[g.down]) : t('bis {n}. Generation', { n: g.down }));
  if (g.scope !== 'all') out.push(g.partners ? t('mit Partnern') : t('ohne Partner')); // Server wendet „Partner“ auch bei „Nur diese Person“ an
  if (g.hide_living) out.push(t('Lebende ausgeblendet'));
  return { text: out.join(' · '), broken: !sc.noRoot && !who };
}
/** „Hinweis auf Verborgene: Ali Muster“, wenn das Profil die Anzahl an einer Person nennt, sonst '' */
const hintSummary = p => { const name = p.hint_person_id && pName(p.hint_person_id); return name ? t('Hinweis auf Verborgene: {name}', { name }) : ''; };
const rulesText = p => [...(p.rules || []).map(r => ruleSummary(r).text), hintSummary(p)].filter(Boolean).join('; ') || t('Keine Regel – zeigt niemanden');

// ---------- Daten & Zustand ----------

const TABS = { users: N_('Benutzer||Mehrzahl'), profiles: N_('Profile'), roles: N_('Rollen') };
let tab = 'users';      // aktiver Reiter (zusätzlich in der Adresse: #/users/profiles)
let userQ = '';         // Suchtext der Benutzerliste
let users = [], roles = [], profiles = [], shared = []; // shared: Administratoren mit dem Postfach, aus dem die App verschickt
let loaded = false, view = null, loadSeq = 0, ready = null;

const byName = (a, b) => compare(a.name || a.email, b.name || b.email);
async function fetchAll() {
  const [u, r, p, m] = await Promise.all([St.api('GET', '/api/users'), St.api('GET', '/api/roles'), St.api('GET', '/api/profiles'), St.api('GET', '/api/mail').catch(() => null)]);
  users = (Array.isArray(u) ? u : u?.users || []).slice().sort((a, b) => (a.role === 'admin' ? 0 : 1) - (b.role === 'admin' ? 0 : 1) || byName(a, b));
  roles = Array.isArray(r) ? r : [];
  profiles = (Array.isArray(p) ? p : []).slice().sort(byName);
  shared = users.filter(x => x.role === 'admin' && m?.shared?.includes(x.name || x.email));
  loaded = true;
}
const roleOf = id => roles.find(r => r.id === id);
/** Rollenname eines Benutzers – eingebaute Rollen übersetzt (auth.js), eigene Rollen wie gespeichert. */
const userRole = u => roleName(u.role, u.role_name || roleOf(u.role)?.name) || '?';
/** Sprache eines Kontos (de/en/tr) oder '' = nicht festgelegt (Browsersprache). */
const userLang = u => (isLang(u?.lang) ? u.lang : '');
/** Dialoge erst öffnen, wenn Rollen/Profile geladen sind. */
const whenReady = async () => { try { await ready; return true; } catch { return false; } };

/** Alles neu laden und den aktiven Reiter neu zeichnen – Zähler (Benutzer je Rolle/Profil) hängen voneinander ab. */
async function reload() {
  const seq = loadSeq;
  try { await fetchAll(); } catch (e) { errorToast(e); return; }
  if (seq === loadSeq && view?.isConnected) drawTab();
}

const hashTab = () => /^#\/users\/([a-z]+)/.exec(location.hash)?.[1];
function syncHash() {
  const want = `#/users${tab === 'users' ? '' : `/${tab}`}`;
  if (location.hash !== want && /^#\/users(\/|$)/.test(location.hash)) history.replaceState(null, '', `${location.pathname}${location.search}${want}`);
}

// ---------- Ansicht ----------

export default {
  title: N_('Benutzer & Profile'),
  inspector: false,
  render(el) {
    if (!St.can('admin')) { el.innerHTML = emptyState(t('Kein Zugriff'), t('Diese Seite ist nur für Administratoren.')); return; }
    view = el;
    const seq = ++loadSeq;
    if (TABS[hashTab()]) tab = hashTab();
    el.innerHTML = `<div class="page admin-page">
      <div class="page-head">
        <div><h2>${esc(t('Benutzer & Profile'))}</h2>
          <p class="muted">${esc(t('Lade Verwandte ein und lege fest, was sie sehen (Profile) und was sie tun dürfen (Rolle). Alles außerhalb ihrer Profile bleibt für sie unsichtbar – auch in Suche, Zählern und Berichten.'))}</p></div>
      </div>
      <div class="seg ad-tabs" role="tablist" id="ad-tabs">${Object.entries(TABS).map(([k, l]) => `<button type="button" role="tab" data-tab="${k}">${esc(t(l))}<span class="tab-n" data-n="${k}"></span></button>`).join('')}</div>
      <div id="ad-pane" role="tabpanel"><p class="muted ad-loading">${esc(t('Wird geladen …'))}</p></div>
    </div>`;
    $('#ad-tabs', el).addEventListener('click', e => {
      const b = e.target.closest('[data-tab]');
      if (!b || b.dataset.tab === tab) return;
      tab = b.dataset.tab;
      syncHash();
      if (loaded) drawTab(); else drawTabs();
    });
    const pane = $('#ad-pane', el);
    pane.addEventListener('click', onPaneClick);
    pane.addEventListener('input', e => { if (e.target.id === 'us-q') { userQ = e.target.value; drawUserRows(); } });
    drawTabs();
    syncHash();
    ready = fetchAll();
    ready.then(() => { if (seq === loadSeq && el.isConnected) drawTab(); },
      e => { if (seq === loadSeq && el.isConnected) { errorToast(e); pane.innerHTML = emptyState(t('Laden fehlgeschlagen'), e.message); } });
    return () => { loadSeq++; };
  },
  // Stammbaum-Änderungen betreffen höchstens Personennamen in den Listen
  onChange() { return true; },
};

function drawTabs() {
  const n = { users: users.length, profiles: profiles.length, roles: roles.length };
  $$('#ad-tabs [data-tab]', view).forEach(b => {
    const on = b.dataset.tab === tab;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', String(on));
    $('.tab-n', b).textContent = loaded ? fmtNum(n[b.dataset.tab]) : '';
  });
}

function drawTab() {
  drawTabs();
  const pane = $('#ad-pane', view);
  if (!pane) return;
  pane.innerHTML = tab === 'profiles' ? profilesPane() : tab === 'roles' ? rolesPane() : usersPane();
  if (tab === 'users') drawUserRows();
}

async function onPaneClick(e) {
  const tg = e.target;
  const act = tg.closest('[data-act]')?.dataset.act;
  if (act) {
    if (!(await whenReady())) return;
    if (act === 'invite') userDialog(null);
    else if (act === 'edit-self') { const me = users.find(u => u.id === S.me?.user?.id); if (me) userDialog(me); }
    else if (act === 'edit-shared') { if (shared[0]) userDialog(shared[0]); }
    else if (act === 'new-profile') profileDialog(null);
    else if (act === 'new-role') roleDialog(null);
    return;
  }
  const tr = tg.closest('tr[data-uid]');
  if (tr) {
    const u = users.find(x => x.id === tr.dataset.uid);
    if (!u) return;
    const mb = tg.closest('[data-menu]');
    return mb ? userMenu(mb, u) : userDialog(u);
  }
  const pc = tg.closest('[data-prof]');
  if (pc) {
    const p = profiles.find(x => x.id === pc.dataset.prof);
    if (!p) return;
    const mb = tg.closest('[data-menu]');
    return mb ? profileMenu(mb, p) : profileDialog(p);
  }
  const rr = tg.closest('tr[data-rid]');
  if (rr) {
    const r = roleOf(rr.dataset.rid);
    if (!r || r.id === 'admin') return;
    const mb = tg.closest('[data-menu]');
    return mb ? roleMenu(mb, r) : roleDialog(r);
  }
}

// ---------- Reiter „Benutzer“ ----------

/** Eigenes Konto mit Platzhalter-Namen („Administrator“) – Einladungen kämen dann von „Administrator“. */
const GENERIC_NAMES = ['administrator', 'admin', 'yönetici']; // i18n-ignore (Erkennungsmuster für gespeicherte Namen)
const genericName = n => { const s = String(n || '').trim().toLocaleLowerCase(); return !s || GENERIC_NAMES.includes(s) || s === t('Administrator').toLocaleLowerCase(); };

/** Hinweise zum eigenen Admin-Konto: Name wie „Administrator“, keine „Das bin ich“-Person. */
function selfNotes() {
  const me = users.find(u => u.id === S.me?.user?.id);
  if (!me) return '';
  const out = [];
  if (genericName(me.name)) out.push(t('Dein Konto heißt „{name}“ – so steht es in jeder Einladung. Trage deinen echten Namen ein.', { name: me.name || '–' }));
  if (!me.person_id) out.push(t('Dein Konto ist noch mit keiner Person im Stammbaum verknüpft („Das bin ich“).'));
  return out.map(x => `<p class="info-box self-note">${icon('user', 14)}<span>${esc(x)}</span><button type="button" class="btn small" data-act="edit-self">${esc(t('Jetzt ändern'))}</button></p>`).join('');
}

/** Administrator und Versand teilen sich ein Postfach: Wer das Passwort dafür am Server liest, kommt damit als Administrator herein. */
const sharedNote = () => (shared.length ? `<div class="mail-trouble shared-note"><h3>${icon('shield', 15)} ${esc(t('Bitte eine andere E-Mail-Adresse eintragen'))}</h3>
    <p>${esc(t('{name} meldet sich mit demselben Postfach an, aus dem die App ihre E-Mails verschickt. Das Passwort dieses Postfachs liegt auf dem Server. Wer es kennt, kann sich einen Anmeldelink schicken und hat dann alle Rechte.', { name: shared.map(u => u.name || u.email).join(', ') }))}</p>
    <p>${esc(t('Trage bei diesem Konto eine andere Adresse ein und setze danach ein neues Passwort. Prüfe vorher, dass du dich auch mit dem jetzigen Passwort anmelden kannst.'))}</p>
    <button type="button" class="btn small" data-act="edit-shared">${esc(t('Jetzt ändern'))}</button></div>` : '');

function usersPane() {
  const mail = !!S.me?.mail;
  return `<div class="pane-head">
      <p class="muted">${t('Jeder Benutzer hat genau eine <b>Rolle</b> (was er darf) und beliebig viele <b>Profile</b> (was er sieht).')}</p>
      <button class="btn primary" data-act="invite">${icon('mail', 14)} ${esc(t('Einladen'))}</button>
    </div>
    ${sharedNote()}
    <div class="admin-notes">
      ${selfNotes()}
      <span class="note ${mail ? 'ok' : 'warn'}">${icon('mail', 13)} ${esc(mail ? t('E-Mail-Versand eingerichtet') : t('E-Mail-Versand nicht eingerichtet – Einladungen als Link teilen'))}</span>
      <details class="howto"><summary>${esc(t('So funktionieren Rollen und Profile'))}</summary>
        <ul>
          <li>${t('<b>Rolle</b> = was jemand darf: <i>Administrator</i> (alles, inkl. Benutzerverwaltung), <i>Bearbeiter</i>, <i>Mitwirkender</i>, <i>Betrachter</i> oder eine eigene Rolle.')}</li>
          <li>${t('<b>Profil</b> = was jemand sieht, z. B. <i>„Familie Yıldız“ = Familienzweig von Zeynep, 3 Generationen</i>. Mehrere Profile ergänzen sich; eine Änderung am Profil gilt sofort für alle, die es haben.')}</li>
          <li>${t('<b>Das bin ich</b>: die verknüpfte Person ist immer sichtbar – auch ohne Profil.')}</li>
          <li>${t('<b>Partner</b> sichtbarer Personen erscheinen mit Name und Lebensdaten, ihre eigene Verwandtschaft bleibt verborgen.')}</li>
          <li>${esc(t('Administratoren brauchen kein Profil – sie sehen alles.'))}</li>
        </ul>
      </details>
    </div>
    <div class="filters"><input type="search" id="us-q" placeholder="${esc(t('Name oder E-Mail …'))}" value="${esc(userQ)}" aria-label="${esc(t('Benutzer suchen'))}"><span class="list-count" id="us-count"></span></div>
    <div class="list-wrap"><table class="list users-table"><thead><tr>
      <th>${esc(t('Benutzer'))}</th><th>${esc(t('Rolle'))}</th><th>${esc(t('Status'))}</th><th>${esc(t('Sieht'))}</th><th>${esc(t('Zuletzt aktiv'))}</th><th></th>
    </tr></thead><tbody id="us-body"></tbody></table></div>`;
}

function statusChip(u) {
  if (u.status === 'invited' && u.invite?.expired) {
    return `<span class="chip st-disabled" title="${esc(t('Abgelaufen am {date} – bitte erneut einladen', { date: fmtDateTime(u.invite.expires_at) }))}">${esc(t('Einladung abgelaufen'))}</span>`;
  }
  // Ohne offenen Link (z. B. nach geänderter E-Mail-Adresse) kommt die Person nicht herein – nicht als „Eingeladen“ zeigen
  if (u.status === 'invited' && u.invite === null) {
    return `<span class="chip st-disabled" title="${esc(t('Es gibt keinen gültigen Einladungslink – bitte „Einladung erneut senden“ wählen.'))}">${esc(t('Keine gültige Einladung'))}</span>`;
  }
  const [l, c] = STATUS[u.status] || [u.status || '?', ''];
  const tip = u.status === 'invited' && u.invite?.expires_at ? ` title="${esc(t('Einladung gültig bis {date}', { date: fmtDateTime(u.invite.expires_at) }))}"` : '';
  return `<span class="chip ${c}"${tip}>${esc(STATUS[u.status] ? t(l) : l)}</span>`;
}
const roleChip = u => `<span class="chip role-chip${u.role === 'admin' ? ' role-admin' : ''}" title="${esc(roleDesc(roleOf(u.role)))}">${esc(userRole(u))}</span>`;

function profilesCell(u) {
  if (u.role === 'admin') return `<span class="muted small">${esc(t('Alles (Administrator)'))}</span>`;
  const ps = u.profiles || [];
  const own = u.person_id ? `<div class="g-line muted small">${icon('user', 12)} ${esc(t('Das bin ich: {name}', { name: pName(u.person_id) || '–' }))}</div>` : '';
  const chips = ps.length
    ? `<div class="pf-chips">${ps.map(p => `<span class="chip pf-chip">${icon('eye', 11)}<span>${esc(p.name)}</span></span>`).join('')}</div>`
    : `<span class="warn-text small">${esc(u.person_id ? t('Kein Profil – sieht nur sich selbst') : t('Kein Profil – sieht keine Personen'))}</span>`;
  return chips + own;
}

function userRow(u) {
  const self = u.id === S.me?.user?.id;
  // Zuletzt aktiv = jüngste Nutzung (auch ohne neue Anmeldung); Tooltip mit der letzten Anmeldung
  const seen = [u.last_seen_at, u.last_login_at].filter(Boolean).sort().pop();
  const tip = u.last_login_at ? t('Letzte Anmeldung: {date}', { date: fmtDateTime(u.last_login_at) }) : fmtDateTime(seen);
  const last = seen ? `<span title="${esc(tip)}">${esc(relTime(seen))}</span>` : `<span class="muted">${esc(t('noch nie'))}</span>`;
  const lang = userLang(u);
  return `<tr data-uid="${esc(u.id)}" class="${u.status === 'disabled' ? 'is-disabled' : ''}">
    <td><div class="cell-user"><span class="user-ava ${u.role === 'admin' ? 'admin' : ''}">${esc(initialsOf(u.name || u.email))}</span>
      <span class="cu-text"><b>${esc(u.name || '–')}${self ? ` <span class="muted small">${esc(t('(du)'))}</span>` : ''}</b><small>${esc(u.email || '')}</small>${lang
        ? `<small class="cu-lang" title="${esc(t('Sprache'))}">${icon('globe', 11)}<span lang="${lang}">${esc(langName(lang))}</span></small>` : ''}</span></div></td>
    <td>${roleChip(u)}</td>
    <td>${statusChip(u)}</td>
    <td class="pf-cell">${profilesCell(u)}</td>
    <td class="nowrap small">${last}</td>
    <td class="row-act"><button class="icon-btn sm" data-menu title="${esc(t('Aktionen'))}" aria-label="${esc(t('Aktionen für {name}', { name: u.name || u.email }))}">${icon('more', 16)}</button></td>
  </tr>`;
}

function drawUserRows() {
  const body = $('#us-body', view);
  if (!body) return;
  const q = St.normSearch(userQ);
  const list = users.filter(u => !q || St.normSearch(`${u.name} ${u.email} ${userRole(u)} ${(u.profiles || []).map(p => p.name).join(' ')}`).includes(q));
  body.innerHTML = list.map(userRow).join('') || `<tr class="empty-row"><td colspan="6">${esc(users.length ? t('Kein Benutzer passt zur Suche.') : t('Noch keine Benutzer.'))}</td></tr>`;
  const n = users.length, inv = users.filter(u => u.status === 'invited').length;
  const parts = [tn(n, '{n} Benutzer', '{n} Benutzer', { n: fmtNum(n) })];
  if (inv) parts.push(tn(inv, '{n} Einladung offen', '{n} Einladungen offen', { n: fmtNum(inv) }));
  $('#us-count', view).textContent = parts.join(' · ');
}

// ---------- Reiter „Profile“ ----------

function profilesPane() {
  const head = `<div class="pane-head">
      <p class="muted">${t('Ein <b>Profil</b> beschreibt einen Ausschnitt des Stammbaums, z. B. „Familie Yıldız“. Du kannst es beliebig vielen Benutzern geben – Änderungen gelten sofort für alle.')}</p>
      <button class="btn primary" data-act="new-profile">${icon('plus', 14)} ${esc(t('Neues Profil'))}</button>
    </div>`;
  if (!profiles.length) {
    return head + emptyState(t('Noch keine Profile'), t('Beispiel: „Familie Yıldız“ = Familienzweig von Zeynep, 3 Generationen nach oben, mit Partnern.'),
      `<button class="btn primary" data-act="new-profile" style="margin-top:12px">${icon('plus', 14)} ${esc(t('Erstes Profil anlegen'))}</button>`);
  }
  return `${head}<div class="pf-grid">${profiles.map(profileCard).join('')}</div>`;
}

function profileCard(p) {
  const us = p.users || [];
  const rules = (p.rules || []).map(r => { const s = ruleSummary(r); return `<li class="${s.broken ? 'warn-text' : ''}">${esc(s.text)}</li>`; }).join('');
  return `<article class="pf-card" data-prof="${esc(p.id)}">
    <div class="pf-card-head">
      <div class="pf-title"><h3>${esc(p.name)}</h3>${p.description ? `<p class="muted small">${esc(p.description)}</p>` : ''}</div>
      <span class="pf-count" title="${esc(t('Sichtbare Personen'))}">${icon('eye', 13)} ${p.count == null ? '?' : fmtNum(p.count)}</span>
    </div>
    <ul class="pf-rules">${rules || `<li class="warn-text">${esc(t('Keine Regel – zeigt niemanden'))}</li>`}${hintSummary(p) ? `<li>${esc(hintSummary(p))}</li>` : ''}</ul>
    <div class="pf-users">${us.length ? `${icon('users', 14)}${us.map(u => `<span class="chip">${esc(u.name || u.email)}</span>`).join('')}` : `<span class="muted small">${esc(t('Noch niemandem zugewiesen'))}</span>`}</div>
    <div class="pf-card-foot">
      <button type="button" class="btn small">${icon('edit', 13)} ${esc(t('Bearbeiten'))}</button>
      <button type="button" class="icon-btn" data-menu title="${esc(t('Weitere Aktionen'))}" aria-label="${esc(t('Weitere Aktionen für {name}', { name: p.name }))}">${icon('more', 16)}</button>
    </div>
  </article>`;
}

function profileMenu(btn, p) {
  popupMenu(btn, [
    { label: t('Bearbeiten'), icon: 'edit', onClick: () => profileDialog(p) },
    { label: t('Als Kopie anlegen …'), icon: 'copy', onClick: () => profileDialog({ ...p, id: null, name: t('{name} (Kopie)', { name: p.name }), users: [] }) },
    '-',
    { label: t('Löschen …'), icon: 'trash', danger: true, onClick: () => deleteProfile(p) },
  ], { align: 'right' });
}

async function deleteProfile(p) {
  const names = (p.users || []).map(u => u.name || u.email);
  const msg = names.length === 1
    ? t('Das Profil „{profile}“ wird gelöscht und bei {name} entfernt. {name} sieht danach nur noch, was die übrigen Profile zeigen.', { profile: p.name, name: names[0] })
    : names.length
      ? t('Das Profil „{profile}“ wird gelöscht und bei {n} Benutzern entfernt: {names}. Sie sehen danach nur noch, was ihre übrigen Profile zeigen.', { profile: p.name, n: fmtNum(names.length), names: names.join(', ') })
      : t('Das Profil „{profile}“ ist niemandem zugewiesen und wird gelöscht.', { profile: p.name });
  if (!(await confirmDialog(msg, { title: t('Profil löschen'), ok: t('Löschen'), danger: true }))) return;
  try {
    await St.api('DELETE', `/api/profiles/${encodeURIComponent(p.id)}`);
    toast(t('Profil gelöscht'), 'ok');
    reload();
  } catch (e) { errorToast(e); }
}

// ---------- Reiter „Rollen“ ----------

function rolesPane() {
  return `<div class="pane-head">
      <p class="muted">${t('Die <b>Rolle</b> legt fest, was jemand im sichtbaren Bereich tun darf. Ansehen darf jede Rolle – was genau, bestimmen die Profile.')}</p>
      <button class="btn primary" data-act="new-role">${icon('plus', 14)} ${esc(t('Neue Rolle'))}</button>
    </div>
    <ul class="cap-legend">${CAPS.map(([, l, ic, d]) => `<li>${icon(ic, 14)}<span><b>${esc(t(l))}:</b> ${esc(t(d))}</span></li>`).join('')}</ul>
    <table class="list roles-table"><thead><tr>
      <th>${esc(t('Rolle'))}</th>${CAPS.map(c => `<th class="cap-col">${esc(t(c[1]))}</th>`).join('')}<th class="num">${esc(t('Benutzer||Mehrzahl'))}</th><th></th>
    </tr></thead><tbody>${roles.map(roleRow).join('')}</tbody></table>`;
}

function roleRow(r) {
  const admin = r.id === 'admin';
  const name = roleName(r.id, r.name);
  const n = r.users || 0;
  return `<tr data-rid="${esc(r.id)}" class="${admin ? 'is-locked' : ''}">
    <td class="role-cell"><b>${esc(name)}</b>${r.builtin ? ` <span class="chip builtin">${esc(t('eingebaut'))}</span>` : ''}<small class="muted">${esc(roleDesc(r))}${admin ? ` ${esc(t('Braucht kein Profil.'))}` : ''}</small></td>
    ${CAPS.map(([k, l]) => {
      const cap = t(l), implied = capImplied(r, k);
      const tip = implied ? t('{cap}: ja (über „Bearbeiten“)', { cap }) : r[k] ? t('{cap}: ja', { cap }) : t('{cap}: nein', { cap });
      return `<td class="cap-cell ${r[k] || implied ? 'yes' : 'no'}" data-label="${esc(cap)}"><span class="ck${implied ? ' muted' : ''}" title="${esc(tip)}" aria-label="${esc(tip)}">${r[k] || implied ? '✓' : '–'}</span></td>`;
    }).join('')}
    <td class="num"><span class="num-v">${fmtNum(n)}</span><span class="num-l">${esc(tn(n, '{n} Benutzer', '{n} Benutzer', { n: fmtNum(n) }))}</span></td>
    <td class="row-act">${admin ? `<span class="lock-ico" title="${esc(t('Die Administrator-Rolle kann nicht geändert werden'))}">${icon('lock', 15)}</span>`
      : `<button class="icon-btn sm" data-menu title="${esc(t('Aktionen'))}" aria-label="${esc(t('Aktionen für {name}', { name }))}">${icon('more', 16)}</button>`}</td>
  </tr>`;
}

function roleMenu(btn, r) {
  popupMenu(btn, [
    { label: t('Bearbeiten'), icon: 'edit', onClick: () => roleDialog(r) },
    { label: t('Als neue Rolle kopieren …'), icon: 'copy', onClick: () => roleDialog({ ...r, id: null, builtin: false, users: 0, name: t('{name} (Kopie)', { name: roleName(r.id, r.name) }), description: roleDesc(r) }) },
    '-',
    { label: r.builtin ? t('Löschen (eingebaute Rolle)') : t('Löschen …'), icon: 'trash', danger: true, disabled: !!r.builtin, onClick: () => deleteRole(r) },
  ], { align: 'right' });
}

async function deleteRole(r) {
  if (!(await confirmDialog(t('Die Rolle „{name}“ löschen?', { name: roleName(r.id, r.name) }), { title: t('Rolle löschen'), ok: t('Löschen'), danger: true }))) return;
  try {
    await St.api('DELETE', `/api/roles/${encodeURIComponent(r.id)}`);
    toast(t('Rolle gelöscht'), 'ok');
    reload();
  } catch (e) { errorToast(e); } // z. B. „Die Rolle ist noch 2 Benutzern zugewiesen.“ (vom Server übersetzt)
}

/** Neue Rolle (r = null oder Kopie ohne id) bzw. Rolle bearbeiten. */
function roleDialog(r) {
  const isNew = !r?.id;
  // Eingebaute Rollen zeigen Name/Beschreibung übersetzt; unverändert gespeichert bleibt der (deutsche) Originaltext,
  // damit jeder sie weiterhin in seiner Sprache sieht
  const shownName = r ? roleName(r.id, r.name) : '';
  const shownDesc = r ? roleDesc(r) : '';
  const body = document.createElement('div');
  body.className = 'role-form';
  body.innerHTML = `
    <label class="field"><span>${esc(t('Name'))}</span><input name="rname" value="${esc(shownName)}" maxlength="80" autocomplete="off" placeholder="${esc(t('z. B. Fotograf'))}"></label>
    <label class="field"><span>${esc(t('Beschreibung'))} <em class="muted">${esc(t('(optional)'))}</em></span><textarea name="rdesc" rows="2" maxlength="300" placeholder="${esc(t('z. B. Darf ansehen und Fotos hochladen'))}">${esc(shownDesc)}</textarea></label>
    <div class="field"><span>${esc(t('Was darf diese Rolle – zusätzlich zum Ansehen?'))}</span>
      <div class="opt-list">${CAPS.map(([k, l, ic, d]) => `<label class="opt"><input type="checkbox" name="${k}"${r?.[k] ? ' checked' : ''}><span class="opt-text"><b>${icon(ic, 13)} ${esc(t(l))}</b><small>${esc(t(d))}</small></span></label>`).join('')}</div>
    </div>
    ${!isNew && r.builtin ? `<p class="muted small">${esc(t('Eingebaute Rolle: Name, Beschreibung und Rechte lassen sich anpassen, löschen lässt sie sich nicht.'))}</p>` : ''}
    ${!isNew && r.users ? `<p class="info-box">${icon('users', 14)}<span>${esc(roleUsersNote(r.users))}</span></p>` : ''}`;
  const m = modal({
    title: isNew ? (r ? t('Rolle kopieren') : t('Neue Rolle')) : t('Rolle „{name}“ bearbeiten', { name: shownName }), body, width: 540,
    buttons: [
      { label: t('Abbrechen') },
      {
        label: isNew ? t('Anlegen') : t('Speichern'), primary: true, onClick: async () => {
          const name = $('[name=rname]', body).value.trim();
          if (!name) { toast(t('Bitte einen Namen eingeben'), 'error'); $('[name=rname]', body).focus(); return false; }
          const desc = $('[name=rdesc]', body).value.trim();
          const data = {
            name: !isNew && name === shownName ? r.name : name,
            description: !isNew && desc === shownDesc ? r.description || '' : desc,
            ...Object.fromEntries(CAPS.map(([k]) => [k, $(`[name=${k}]`, body).checked])),
          };
          const saved = await St.api(isNew ? 'POST' : 'PUT', isNew ? '/api/roles' : `/api/roles/${encodeURIComponent(r.id)}`, data);
          // Name so, wie der Server ihn gespeichert hat (z. B. ohne < >)
          toast(isNew ? t('Rolle „{name}“ angelegt', { name: saved?.name || name }) : t('Gespeichert'), 'ok');
          reload();
        },
      },
    ],
  });
  m.el.classList.add('admin-dlg');
  // Hochladen nur zusammen mit Bearbeiten oder Ergänzen – Fotos hängen immer an einer bearbeitbaren Person.
  // Eigener Haushalt nur zusammen mit Ergänzen (Kinder/Partner anlegen); der Server schaltet es sonst ebenfalls ab.
  const syncUpload = () => {
    const up = $('[name=can_upload]', body);
    const add = $('[name=can_add]', body).checked;
    const any = $('[name=can_edit]', body).checked || add;
    up.disabled = !any;
    if (!any) up.checked = false;
    up.closest('.opt').title = any ? '' : t('Erst „Bearbeiten“ oder „Ergänzen“ wählen');
    const hh = $('[name=can_household]', body);
    if (hh) {
      hh.disabled = !add;
      if (!add) hh.checked = false;
      hh.closest('.opt').title = add ? '' : t('Erst „Ergänzen“ wählen');
    }
  };
  body.addEventListener('change', e => { if (e.target.name === 'can_edit' || e.target.name === 'can_add') syncUpload(); });
  syncUpload();
  return m;
}
const roleUsersNote = n => tn(n, 'Änderungen gelten sofort für einen Benutzer mit dieser Rolle.', 'Änderungen gelten sofort für {n} Benutzer mit dieser Rolle.', { n: fmtNum(n) });

// ---------- Benutzer: Aktionen ----------

function userMenu(btn, u) {
  const self = u.id === S.me?.user?.id;
  const items = [
    { label: t('Bearbeiten'), icon: 'edit', onClick: () => userDialog(u) },
  ];
  if (u.status === 'invited') items.push({ label: t('Einladung erneut senden'), icon: 'mail', onClick: () => resend(u) });
  else if (u.status === 'active' && !self) items.push({ label: t('Link zum Passwort-Setzen …'), icon: 'key', onClick: () => resend(u) });
  if (!self) {
    items.push(u.status === 'disabled'
      ? { label: t('Entsperren'), icon: 'unlock', onClick: () => setStatus(u, 'active') } // Server: ohne Passwort → „eingeladen“
      : { label: t('Sperren'), icon: 'lock', onClick: () => lockUser(u) });
  }
  const n = u.sessions ?? null;
  items.push({ label: `${self ? t('Andere Sitzungen beenden') : t('Alle Sitzungen beenden')}${n ? ` (${fmtNum(n)})` : ''}`, icon: 'logout', disabled: n === 0 || (self && n === 1), onClick: () => logoutAll(u, self) });
  if (!self) items.push('-', { label: t('Löschen …'), icon: 'trash', danger: true, onClick: () => deleteUser(u) });
  popupMenu(btn, items, { align: 'right' });
}

async function lockUser(u) {
  if (!(await confirmDialog(t('{name} wird gesperrt und sofort abgemeldet. Rolle und Profile bleiben erhalten; du kannst den Zugang jederzeit wieder entsperren.', { name: u.name || u.email }), { title: t('Zugang sperren'), ok: t('Sperren'), danger: true }))) return;
  await setStatus(u, 'disabled');
}

async function setStatus(u, status) {
  try {
    await St.api('PUT', `/api/users/${encodeURIComponent(u.id)}`, { status });
    toast(status === 'disabled' ? t('Zugang gesperrt') : t('Zugang entsperrt'), 'ok');
    reload();
  } catch (e) { errorToast(e); }
}

async function logoutAll(u, self) {
  const ask = self ? t('Alle deine Sitzungen auf anderen Geräten werden beendet.') : t('{name} wird auf allen Geräten abgemeldet.', { name: u.name || u.email });
  if (!(await confirmDialog(`${ask} ${t('Schon verschickte Anmelde- und Passwort-Links gelten danach nicht mehr.')}`, { title: t('Sitzungen beenden'), ok: t('Beenden') }))) return;
  try {
    await St.api('POST', `/api/users/${encodeURIComponent(u.id)}/logout-all`);
    toast(t('Sitzungen beendet'), 'ok');
    reload();
  } catch (e) { errorToast(e); }
}

async function deleteUser(u) {
  if (!(await confirmDialog(t('Den Zugang von {name} endgültig löschen? Die Person kann sich danach nicht mehr anmelden. Personen und Änderungen im Stammbaum bleiben erhalten.', { name: u.name || u.email }), { title: t('Benutzer löschen'), ok: t('Löschen'), danger: true }))) return;
  try {
    await St.api('DELETE', `/api/users/${encodeURIComponent(u.id)}`);
    toast(t('Benutzer gelöscht'), 'ok');
    reload();
  } catch (e) { errorToast(e); }
}

async function resend(u) {
  const mail = !!S.me?.mail;
  const name = u.name || u.email;
  if (u.status === 'active' && !(await confirmDialog(mail
    ? t('{name} bekommt einen Link, mit dem ein neues Passwort festgelegt werden kann (per E-Mail und zum Kopieren). Das bisherige Passwort gilt bis dahin weiter.', { name })
    : t('{name} bekommt einen Link, mit dem ein neues Passwort festgelegt werden kann. Das bisherige Passwort gilt bis dahin weiter.', { name }),
  { title: t('Link zum Passwort-Setzen'), ok: t('Link erzeugen') }))) return;
  try {
    const r = await St.api('POST', `/api/users/${encodeURIComponent(u.id)}/resend`, { send_mail: mail });
    inviteResult({ ...r, user: r.user || u }, { wanted: mail, resent: true, lang: userLang(r.user || u) });
    reload();
  } catch (e) { errorToast(e); }
}

/** Nach geänderter E-Mail-Adresse einer eingeladenen Person: neue Einladung senden bzw. neuen Link erzeugen? */
async function offerResend(u) {
  const mail = !!S.me?.mail;
  if (await confirmDialog(mail
    ? t('Der bisherige Einladungslink gilt nicht mehr. Jetzt eine neue Einladung an {email} senden?', { email: u.email })
    : t('Der bisherige Einladungslink gilt nicht mehr. Jetzt einen neuen Link für {name} erzeugen?', { name: u.name || u.email }),
  { title: t('Neue Einladung'), ok: mail ? t('Einladung senden') : t('Link erzeugen') })) await resend(u);
}

// ---------- Ergebnis einer Einladung: Link kopieren / teilen ----------

// Begrüßung zum Weitergeben (z. B. per Messenger) – in der Sprache der Einladung, nicht der Oberfläche
const GREET = {
  invite: [N_('Hallo {name}, ich habe dich zu unserem Stammbaum „{tree}“ eingeladen. Über diesen Link legst du dein Passwort fest: {url}'),
    N_('Hallo, ich habe dich zu unserem Stammbaum „{tree}“ eingeladen. Über diesen Link legst du dein Passwort fest: {url}')],
  reset: [N_('Hallo {name}, über diesen Link kannst du ein neues Passwort für unseren Stammbaum „{tree}“ festlegen: {url}'),
    N_('Hallo, über diesen Link kannst du ein neues Passwort für unseren Stammbaum „{tree}“ festlegen: {url}')],
};
const SHARE_TITLE = { invite: N_('Einladung zum Stammbaum'), reset: N_('Neues Passwort festlegen') };
const dicts = {};
/** Wörterbuch einer anderen Sprache (für Texte an die eingeladene Person). */
const dictOf = l => (dicts[l] ||= l === 'de' ? Promise.resolve({}) : import(`../i18n/${l}/index.js`).then(m => m.default));

function inviteResult(r, { wanted, resent = false, lang = '' } = {}) {
  const u = r.user || {};
  const reset = r.kind === 'reset';
  const link = r.invite_url || r.url;
  const url = link ? new URL(link, location.origin).href : '';
  const body = document.createElement('div');
  body.className = 'invite-result';
  const first = (u.name || '').split(' ')[0];
  const kind = reset ? 'reset' : 'invite';
  const key = GREET[kind][first ? 0 : 1];
  const params = { name: first, tree: S.settings.tree_name || NAME, url };
  const ml = isLang(lang) ? lang : getLang(); // Sprache der Nachricht an die Person
  let text = t(key, params), shareTitle = t(SHARE_TITLE[kind]);
  if (ml !== getLang()) dictOf(ml).then(d => { text = translate(d, ml, key, params); shareTitle = translate(d, ml, SHARE_TITLE[kind]); }, () => {});
  const head = r.mailed ? t('E-Mail an {email} gesendet', { email: u.email || '' }) : reset ? t('Link zum Passwort-Setzen erstellt') : resent ? t('Neuer Einladungslink erstellt') : t('Einladung erstellt');
  body.innerHTML = `
    <div class="ir-head">${icon(r.mailed ? 'mail' : 'link', 22)}<div>
      <b>${esc(head)}</b>
      <p class="muted small">${r.mailed ? esc(t('Zusätzlich kannst du den Link auch selbst schicken, z. B. per Messenger.'))
        : wanted || r.mail_error ? `<span class="warn-text">${esc(r.mail_error || t('Die E-Mail konnte nicht gesendet werden.'))}</span> ${esc(t('Schicke den Link bitte selbst, z. B. per Messenger oder SMS.'))}`
          : esc(t('Schicke den Link selbst, z. B. per Messenger oder SMS.'))}</p>
      ${ml !== getLang() ? `<p class="muted small ir-lang">${icon('globe', 12)}<span>${esc(t('Sprache der Nachricht: {lang}', { lang: langName(ml) }))}</span></p>` : ''}</div></div>
    ${url ? `<label class="field"><span>${esc(reset ? t('Link zum Passwort-Setzen · 2 Stunden gültig, nur einmal verwendbar') : t('Einladungslink · 14 Tage gültig, nur einmal verwendbar'))}</span>
      <div class="copy-row"><input type="text" readonly value="${esc(url)}" id="ir-url"><button class="btn" id="ir-copy">${icon('copy', 14)} ${esc(t('Kopieren'))}</button></div></label>
      <div class="btn-row">${navigator.share ? `<button class="btn small" id="ir-share">${icon('share', 13)} ${esc(t('Teilen …'))}</button>` : ''}<button class="btn small" id="ir-copytext">${icon('copy', 13)} ${esc(t('Link mit Begrüßung kopieren'))}</button></div>
      ${/^https?:\/\/(localhost|127(\.\d+){3}|\[::1\])[:/]/i.test(url) ? `<p class="warn-text small">${esc(t('Achtung: Dieser Link funktioniert nur auf diesem Computer. Öffne den Stammbaum unter der Adresse, die deine Familie benutzt, und erzeuge den Link dort neu.'))}</p>` : ''}
      <p class="muted small">${esc(t('Der Link ist wie ein Schlüssel: Wer ihn hat, kann den Zugang einrichten. Nur an die eingeladene Person schicken.'))}</p>` : `<p class="muted">${esc(t('Der Server hat keinen Link zurückgegeben.'))}</p>`}`;
  const m = modal({ title: reset ? t('Passwort-Link') : resent ? t('Neuer Einladungslink') : t('Einladung'), body, width: 520, buttons: [{ label: t('Fertig'), primary: true }] });
  m.el.classList.add('admin-dlg');
  if (!url) return m;
  const inp = $('#ir-url', body);
  inp.addEventListener('focus', () => inp.select());
  $('#ir-copy', body).onclick = async () => { toast((await copyText(url)) ? t('Link kopiert') : t('Kopieren nicht möglich – bitte manuell markieren'), 'ok'); };
  $('#ir-copytext', body).onclick = async () => { toast((await copyText(text)) ? t('Text mit Link kopiert') : t('Kopieren nicht möglich'), 'ok'); };
  const sh = $('#ir-share', body);
  if (sh) sh.onclick = () => navigator.share({ title: shareTitle, text: text.replace(url, '').trim(), url }).catch(() => {});
  return m;
}

// ---------- Dialog: Einladen / Benutzer bearbeiten ----------

function personChip(id, { empty = t('Keine Person gewählt') } = {}) {
  const p = St.person(id);
  if (!p) return `<span class="pchip-empty muted">${esc(id ? t('(Person fehlt)') : empty)}</span>`;
  return `<span class="person-chip">${avatar(p, 24)}<span><b>${esc(St.fullName(p))}</b><small>${esc(St.personHint(p, { places: false }))}</small></span></span>`;
}

/** Rechte einer Rolle als Chips (für den Benutzer-Dialog). */
function capChips(r) {
  if (r.id === 'admin') return `<span class="chip cap-chip yes">${esc(t('✓ Alles – sieht den ganzen Stammbaum, verwaltet Benutzer'))}</span>`;
  return `<span class="chip cap-chip yes">${esc(t('✓ Ansehen'))}</span>${CAPS.map(([k, l]) => { const on = r[k] || capImplied(r, k); return `<span class="chip cap-chip ${on ? 'yes' : 'no'}">${on ? '✓' : '✕'} ${esc(t(l))}</span>`; }).join('')}`;
}

/** Sprachauswahl: beim Einladen Vorgabe = aktuelle Oberflächensprache, beim Bearbeiten auch „nicht festgelegt“ (Browsersprache). */
function langSelect(cur, { auto = false } = {}) {
  return `<select name="lang">${auto ? `<option value=""${cur ? '' : ' selected'}>${esc(t('Automatisch (Browsersprache)'))}</option>` : ''}${LANGS.map(l => `<option value="${l.id}" lang="${l.id}"${l.id === cur ? ' selected' : ''}>${esc(l.name)}</option>`).join('')}</select>`;
}

/** Einladen (u = null) oder Benutzer bearbeiten. */
function userDialog(u) {
  const isNew = !u;
  const self = !!u && u.id === S.me?.user?.id;
  const mail = !!S.me?.mail;
  const st = {
    role: u?.role || 'viewer', person_id: u?.person_id || null, start_person_id: u?.start_person_id || null,
    profiles: new Set((u?.profiles || []).map(p => p.id)), send_mail: mail,
    lang: isNew ? getLang() : userLang(u),
    roleTouched: !isNew, // Einladen: Rolle noch nicht selbst gewählt → mit verknüpfter Person „Mitwirkender“ vorschlagen
  };
  const roleOpts = [...roles.map(r => [r.id, roleName(r.id, r.name)]), ...(roleOf(st.role) ? [] : [[st.role, roleName(st.role, u?.role_name || st.role)]])];
  const body = document.createElement('div');
  body.className = 'user-form';
  body.innerHTML = `
    <div class="uf-sec">
      <div class="grid2">
        <label class="field"><span>${esc(t('E-Mail'))}</span><input type="email" name="email" value="${esc(u?.email || '')}" autocomplete="off" inputmode="email" autocapitalize="off" spellcheck="false" placeholder="${esc(t('name@example.org'))}"></label>
        <label class="field"><span>${esc(t('Name'))}</span><input name="name" value="${esc(u?.name || '')}" autocomplete="off" placeholder="${esc(t('z. B. Ayşe Yıldız'))}"></label>
        <label class="field uf-lang"><span>${esc(isNew ? t('Sprache der Einladung') : t('Sprache'))}</span>${langSelect(st.lang, { auto: !isNew })}
          <small class="muted">${esc(isNew ? t('E-Mail und App erscheinen für die Person in dieser Sprache. Sie kann sie später selbst ändern.') : t('Sprache der App und der E-Mails für diese Person.'))}</small></label>
      </div>
      <div class="field"><span>${esc(t('Rolle – was darf die Person?'))}</span>
        <select name="role"${self ? ' disabled' : ''}>${roleOpts.map(([id, n]) => `<option value="${esc(id)}"${id === st.role ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>
        ${self ? `<small class="muted">${esc(t('Die eigene Rolle kannst du nicht ändern.'))}</small>` : ''}
        <div class="role-info" id="uf-role-info"></div>
      </div>
      <div class="field"><span>${esc(t('Diese Person ist …'))} <em class="muted">${esc(t('(optional)'))}</em></span>
        <div class="grant-root" id="uf-person"></div>
        <small class="muted">${esc(t('Verknüpft den Zugang mit einer Person im Stammbaum („Das bin ich“). Diese Person ist für sie immer sichtbar.'))}</small>
      </div>
    </div>
    <div class="uf-sec" id="uf-prof-sec">
      <div class="uf-sec-head"><h4>${esc(t('Profile – was sieht die Person?'))}</h4><button type="button" class="btn small" id="uf-pnew">${icon('plus', 13)} ${esc(t('Neues Profil …'))}</button></div>
      <div class="uf-suggest" id="uf-suggest" aria-live="polite"></div>
      <div class="opt-list" id="uf-profs"></div>
      <div class="uf-union" id="uf-union" aria-live="polite"></div>
    </div>
    ${isNew ? `<div class="uf-sec">
      <label class="field"><span>${esc(t('Persönliche Nachricht'))} <em class="muted">${esc(t('(optional, steht in der Einladung)'))}</em></span><textarea name="message" rows="3" placeholder="${esc(t('z. B. Hallo Tante Ayşe, schau dir mal unseren Stammbaum an …'))}"></textarea></label>
      <div class="field"><span>${esc(t('Versand'))}</span>
        <div class="seg send-seg" id="uf-send"><button type="button" data-send="1"${mail ? '' : ` disabled title="${esc(t('E-Mail-Versand ist auf dem Server nicht eingerichtet'))}"`}>${icon('mail', 13)} ${esc(t('Per E-Mail senden'))}</button><button type="button" data-send="0">${icon('link', 13)} ${esc(t('Nur Link erzeugen'))}</button></div>
        <small class="muted">${esc(mail ? t('Den Link bekommst du in beiden Fällen auch angezeigt – z. B. zum Weiterleiten per Messenger.') : t('E-Mail-Versand ist nicht eingerichtet. Du bekommst einen Link zum Weitergeben, z. B. per Messenger.'))}</small>
      </div>
    </div>` : `<details class="uf-sec uf-more"${st.start_person_id ? ' open' : ''}>
      <summary>${esc(t('Weitere Optionen'))}</summary>
      <div class="field"><span>${esc(t('Startperson beim Öffnen'))} <em class="muted">${esc(t('(sonst „Das bin ich“ bzw. Bezugsperson des ersten Profils)'))}</em></span><div class="grant-root" id="uf-start"></div></div>
    </details>`}`;

  // Gemeinsame Sichtbarkeit der gewählten Profile (POST /api/profiles/preview), entprellt
  let unionSeq = 0, unionT;
  const drawUnion = () => {
    const box = $('#uf-union', body);
    clearTimeout(unionT);
    const seq = ++unionSeq;
    if (st.role === 'admin') { box.innerHTML = ''; return; }
    const sel = profiles.filter(p => st.profiles.has(p.id));
    const show = n => {
      const c = +n || 0, p = { n: fmtNum(c) }, me = !!st.person_id;
      const txt = sel.length > 1
        ? (me ? tn(c, 'Sieht zusammen <b>{n} Person</b> – dazu immer sich selbst', 'Sieht zusammen <b>{n} Personen</b> – dazu immer sich selbst', p)
          : tn(c, 'Sieht zusammen <b>{n} Person</b>', 'Sieht zusammen <b>{n} Personen</b>', p))
        : (me ? tn(c, 'Sieht <b>{n} Person</b> – dazu immer sich selbst', 'Sieht <b>{n} Personen</b> – dazu immer sich selbst', p)
          : tn(c, 'Sieht <b>{n} Person</b>', 'Sieht <b>{n} Personen</b>', p));
      box.className = 'uf-union'; box.innerHTML = `${icon('eye', 14)}<span>${txt}</span>`;
    };
    if (!sel.length) {
      const adds = !!roleOf(st.role)?.can_add;
      const txt = st.person_id
        ? (adds ? t('Kein Profil gewählt – sieht nur sich selbst und selbst Angelegtes.') : t('Kein Profil gewählt – sieht nur sich selbst.'))
        : (adds ? t('Kein Profil gewählt – sieht keine Personen und selbst Angelegtes.') : t('Kein Profil gewählt – sieht keine Personen.'));
      box.className = 'uf-union warn';
      box.innerHTML = `${icon('eye', 14)}<span>${esc(txt)}</span>`;
      return;
    }
    if (sel.length === 1 && sel[0].count != null) return show(sel[0].count);
    box.classList.add('loading');
    unionT = setTimeout(async () => {
      try {
        const r = await St.api('POST', '/api/profiles/preview', { rules: sel.flatMap(p => (p.rules || []).map(x => apiRule(normRule(x)))) });
        if (seq === unionSeq) show(r.count);
      } catch { if (seq === unionSeq) { box.className = 'uf-union'; box.innerHTML = ''; } }
    }, 250);
  };
  const drawRole = () => {
    const r = roleOf(st.role);
    const desc = roleDesc(r);
    $('#uf-role-info', body).innerHTML = r ? `${desc ? `<p>${esc(desc)}</p>` : ''}<div class="cap-chips">${capChips(r)}</div>` : '';
    $('#uf-prof-sec', body).hidden = st.role === 'admin';
    drawUnion();
  };
  const drawProfiles = () => {
    $('#uf-profs', body).innerHTML = profiles.length
      ? profiles.map(p => `<label class="opt"${p.description ? ` title="${esc(p.description)}"` : ''}><input type="checkbox" value="${esc(p.id)}"${st.profiles.has(p.id) ? ' checked' : ''}>
          <span class="opt-text"><b>${esc(p.name)}</b><small>${esc(rulesText(p))}</small></span>
          ${p.count != null ? `<span class="opt-n" title="${esc(t('Sichtbare Personen'))}">${icon('eye', 12)} ${fmtNum(p.count)}</span>` : ''}</label>`).join('')
      : `<p class="muted small opt-empty">${esc(t('Noch keine Profile. Ein Profil legt fest, welchen Teil des Stammbaums jemand sieht – z. B. „Familie Yıldız“. Lege mit „Neues Profil …“ das erste an.'))}</p>`;
    drawUnion();
  };
  const drawPerson = () => {
    $('#uf-person', body).innerHTML = `${personChip(st.person_id)}<button type="button" class="btn small" data-pick="person">${esc(st.person_id ? t('Ändern') : t('Person wählen'))}</button>${st.person_id ? `<button type="button" class="btn small ghost" data-clear="person">${esc(t('Entfernen'))}</button>` : ''}`;
    const sp = $('#uf-start', body);
    if (sp) sp.innerHTML = `${personChip(st.start_person_id, { empty: t('Automatisch') })}<button type="button" class="btn small" data-pick="start">${esc(st.start_person_id ? t('Ändern') : t('Wählen'))}</button>${st.start_person_id ? `<button type="button" class="btn small ghost" data-clear="start">${esc(t('Entfernen'))}</button>` : ''}`;
  };
  // Einladen: Person gewählt und Rolle noch unverändert „Betrachter“ → „Mitwirkender“ (darf ergänzen, eigener Haushalt)
  const autoRole = () => {
    if (!isNew || st.roleTouched || st.role !== 'viewer' || !st.person_id || !roleOf('contributor')) return;
    st.role = 'contributor';
    const sel = $('[name=role]', body);
    if (sel) sel.value = 'contributor';
    drawRole();
  };
  // Einladen: vorhandenes Profil mit genau demselben Ausschnitt für diese Person vorschlagen (statt eines weiteren gleichen)
  let matchSeq = 0;
  const suggestProfiles = async () => {
    const box = $('#uf-suggest', body);
    const seq = ++matchSeq;
    if (!box) return;
    box.innerHTML = '';
    if (!isNew || !st.person_id || st.role === 'admin') return;
    let r;
    try { r = await St.api('POST', '/api/profiles/match', { person_id: st.person_id }); } catch { return; }
    if (seq !== matchSeq || !box.isConnected) return;
    const all = (r?.matches || []).filter(m => profiles.some(p => p.id === m.id));
    // Ist schon eines der gleichwertigen Profile gewählt, braucht es keinen weiteren Vorschlag
    const list = all.some(m => st.profiles.has(m.id)) ? [] : all.slice(0, 2);
    box.innerHTML = list.map(m => {
      const p = { profile: m.name, n: nPers(m.count) };
      const txt = m.own ? t('Für diese Person gibt es schon das Profil „{profile}“ ({n}).', p)
        : t('Gleicher Ausschnitt wie das Profil „{profile}“ ({n}) – statt eines neuen verwenden?', p);
      return `<p class="info-box">${icon('eye', 14)}<span>${esc(txt)}</span><button type="button" class="btn small" data-use-prof="${esc(m.id)}">${esc(t('Verwenden'))}</button></p>`;
    }).join('');
  };
  let submitBtn = null; // Beschriftung folgt der Versandart
  const drawSend = () => {
    $$('#uf-send [data-send]', body).forEach(b => b.classList.toggle('on', (b.dataset.send === '1') === st.send_mail));
    if (submitBtn) submitBtn.textContent = mail && st.send_mail ? t('Einladen') : t('Link erzeugen');
  };

  body.addEventListener('change', e => {
    const tg = e.target;
    if (tg.name === 'role') { st.role = tg.value; st.roleTouched = true; drawRole(); suggestProfiles(); return; }
    if (tg.name === 'lang') { st.lang = tg.value; return; }
    if (tg.type === 'checkbox' && tg.closest('#uf-profs')) { if (tg.checked) st.profiles.add(tg.value); else st.profiles.delete(tg.value); drawUnion(); if (isNew && st.person_id) suggestProfiles(); }
  });
  body.addEventListener('click', async e => {
    const tg = e.target;
    const sb = tg.closest('[data-send]');
    if (sb && !sb.disabled) { st.send_mail = sb.dataset.send === '1'; drawSend(); return; }
    const use = tg.closest('[data-use-prof]');
    if (use) { st.profiles.add(use.dataset.useProf); drawProfiles(); suggestProfiles(); return; }
    if (tg.closest('#uf-pnew')) {
      // Neues Profil direkt aus dem Dialog – danach hier vorausgewählt
      profileDialog(null, { nested: true, root: st.person_id, onSaved: p => { if (p?.id) st.profiles.add(p.id); drawProfiles(); } });
      return;
    }
    const pk = tg.closest('[data-pick]');
    if (pk) {
      const c = await pickPerson({ title: pk.dataset.pick === 'person' ? t('Diese Person ist …') : t('Startperson'), allowNew: false });
      if (!c?.id) return;
      if (pk.dataset.pick === 'person') {
        st.person_id = c.id;
        const nm = $('[name=name]', body);
        if (!nm.value.trim()) nm.value = St.fullName(St.person(c.id), { prefix: false });
        autoRole();
        drawUnion();
        suggestProfiles();
      } else st.start_person_id = c.id;
      drawPerson();
      return;
    }
    const cl = tg.closest('[data-clear]');
    if (cl) { if (cl.dataset.clear === 'person') st.person_id = null; else st.start_person_id = null; drawPerson(); drawUnion(); suggestProfiles(); }
  });

  drawRole();
  drawPerson();
  drawProfiles();

  const m = modal({
    title: isNew ? t('Person einladen') : t('{name} bearbeiten', { name: u.name || u.email }), body, width: 640,
    buttons: [
      { label: t('Abbrechen') },
      {
        label: isNew ? (mail ? t('Einladen') : t('Link erzeugen')) : t('Speichern'), primary: true, onClick: async () => {
          const email = $('[name=email]', body).value.trim();
          const name = $('[name=name]', body).value.trim();
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast(t('Bitte eine gültige E-Mail-Adresse eingeben'), 'error'); $('[name=email]', body).focus(); return false; }
          if (!name) { toast(t('Bitte einen Namen eingeben'), 'error'); $('[name=name]', body).focus(); return false; }
          const admin = st.role === 'admin';
          const profs = admin ? [] : [...st.profiles].filter(id => profiles.some(p => p.id === id));
          if (!admin && !self && !profs.length && !st.person_id
            && !(await confirmDialog(t('Ohne Profil und ohne verknüpfte Person sieht {name} keine einzige Person. Trotzdem fortfahren?', { name }), { title: t('Kein Profil'), ok: t('Fortfahren') }))) return false;
          if (isNew) {
            const lang = isLang(st.lang) ? st.lang : getLang();
            const r = await St.api('POST', '/api/users/invite', {
              email, name, role: st.role, profiles: profs, person_id: st.person_id,
              message: $('[name=message]', body).value.trim(), send_mail: mail && st.send_mail, lang,
            });
            reload();
            setTimeout(() => inviteResult(r, { wanted: mail && st.send_mail, lang }), 0);
            return;
          }
          const data = { name, person_id: st.person_id, start_person_id: st.start_person_id };
          if (email.toLowerCase() !== String(u.email || '').toLowerCase()) data.email = email;
          if (st.lang !== userLang(u)) data.lang = st.lang || null; // '' = nicht festgelegt (Browsersprache)
          if (!self) Object.assign(data, { role: st.role, profiles: profs }); // eigene Rolle bleibt (Server schützt den letzten Admin zusätzlich)
          const r = await St.api('PUT', `/api/users/${encodeURIComponent(u.id)}`, data);
          if (self) {
            Object.assign(S.me.user, { name, email: r?.email || S.me.user.email, person_id: st.person_id, start_person_id: st.start_person_id }, 'lang' in data ? { lang: data.lang } : {});
            St.emit('me-changed', S.me);
            // eigene Sprache geändert: Oberfläche gleich umstellen (lädt neu)
            if (data.lang && data.lang !== getLang()) { switchLanguage(data.lang); return; }
          }
          toast(t('Gespeichert'), 'ok');
          reload();
          // Neue Adresse, Einladung noch offen: Der bisherige Link gilt nicht mehr – gleich einen neuen anbieten
          if (data.email && r?.status === 'invited') setTimeout(() => offerResend(r), 0);
        },
      },
    ],
  });
  m.el.classList.add('admin-dlg');
  submitBtn = $('.modal-foot .primary', m.el);
  if (isNew) drawSend();
  else setTimeout(() => $('[name=name]', body)?.focus(), 40);
  return m;
}

// ---------- Dialog: Profil anlegen / bearbeiten ----------

const upMax = scope => (scope === 'ancestors' ? 10 : 8);
/** Gültiger Wert für „Generationen nach oben“ im jeweiligen Ausschnitt? (Vorfahren: zusätzlich 99 = alle) */
const upValid = (scope, v) => Number.isInteger(+v) && ((+v >= 1 && +v <= upMax(scope)) || (scope === 'ancestors' && +v >= 99));

function upOptions(scope, cur) {
  const max = upMax(scope);
  // Gespeicherter Wert außerhalb der Liste: ehrlich anzeigen statt still die erste Option
  const curN = +cur;
  let html = cur != null && cur !== '' && !upValid(scope, cur)
    ? `<option value="${esc(cur)}" selected>${esc(curN >= 99 ? t('Alle Generationen') : curN <= 0 ? t('0 – keine Vorfahren') : tn(curN, '{n} Generation', '{n} Generationen', { n: cur }))}</option>` : '';
  for (let i = 1; i <= max; i++) {
    const l = scope === 'branch'
      ? (UP_BRANCH[i] ? t(UP_BRANCH[i], { n: i }) : t('{n} – bis {n}. Generation', { n: i }))
      : (UP_ANC[i] ? t(UP_ANC[i], { n: i }) : t('{n} – {n}. Generation', { n: i }));
    html += `<option value="${i}"${+cur === i ? ' selected' : ''}>${esc(l)}</option>`;
  }
  if (scope === 'ancestors') html += `<option value="99"${+cur >= 99 ? ' selected' : ''}>${esc(t('Alle Vorfahren'))}</option>`;
  return html;
}
function downOptions(scope, cur) {
  const opts = [['', t('Unbegrenzt – alle Nachkommen')]];
  if (scope === 'branch') opts.push(['0', t('Keine – nur bis zur Generation der Bezugsperson')]);
  for (let i = 1; i <= 5; i++) opts.push([String(i), DOWN_OPT[i] ? t(DOWN_OPT[i], { n: i }) : t('{n} – bis {n}. Generation', { n: i })]);
  const c = cur == null ? '' : String(cur);
  return opts.map(([v, l]) => `<option value="${v}"${v === c ? ' selected' : ''}>${esc(l)}</option>`).join('');
}

function ruleCard(g, i, n) {
  const sc = SCOPES[g.scope];
  return `<div class="rule" data-ri="${i}">
    <div class="rule-head"><b>${esc(n > 1 ? t('Regel {n}', { n: i + 1 }) : t('Regel'))}</b>
      <button type="button" class="icon-btn sm danger" data-rdel title="${esc(t('Regel entfernen'))}" aria-label="${esc(t('Regel entfernen'))}">${icon('trash', 14)}</button></div>
    <div class="rule-grid">
      <label class="field"><span>${esc(t('Ausschnitt'))}</span><select data-rk="scope">${Object.entries(SCOPES).map(([k, s]) => `<option value="${k}"${k === g.scope ? ' selected' : ''}>${esc(t(s.label))}</option>`).join('')}</select></label>
      ${sc.noRoot ? '<div></div>' : `<div class="field"><span>${esc(t('Bezugsperson'))}</span><div class="grant-root">${personChip(g.root_person_id, { empty: t('Bitte wählen') })}<button type="button" class="btn small" data-rroot>${esc(g.root_person_id ? t('Ändern') : t('Wählen'))}</button></div></div>`}
    </div>
    <p class="rule-desc">${t(sc.desc)}</p>
    ${sc.up || sc.down ? `<div class="rule-grid rule-gens">
      ${sc.up ? `<label class="field"><span>${esc(t('Generationen nach oben'))}</span><select data-rk="up">${upOptions(g.scope, g.up)}</select></label>` : '<div></div>'}
      ${sc.down ? `<label class="field"><span>${esc(t('Generationen nach unten'))}</span><select data-rk="down">${downOptions(g.scope, g.down)}</select></label>` : '<div></div>'}
    </div>` : ''}
    <div class="rule-opts">
      ${g.scope !== 'all' ? `<label class="check" title="${esc(t('Ehe- und Lebenspartner sichtbarer Personen zeigen (ohne deren Verwandtschaft)'))}"><input type="checkbox" data-rk="partners"${g.partners ? ' checked' : ''}> ${esc(t('Partner einbeziehen'))}</label>` : ''}
      <label class="check" title="${esc(t('Lebende Personen erscheinen als „Lebende Person“ ohne Daten, Fotos und Notizen'))}"><input type="checkbox" data-rk="hide_living"${g.hide_living ? ' checked' : ''}> ${esc(t('Lebende ausblenden'))}</label>
    </div>
  </div>`;
}

/** „Regel 2: Bitte eine Bezugsperson wählen“ – mit Nummer nur bei mehreren Regeln. */
const pickRootMsg = (bad, count, dot) => (count > 1
  ? (dot ? t('Regel {n}: Bitte eine Bezugsperson wählen.', { n: bad + 1 }) : t('Regel {n}: Bitte eine Bezugsperson wählen', { n: bad + 1 }))
  : (dot ? t('Bitte eine Bezugsperson wählen.') : t('Bitte eine Bezugsperson wählen')));

/**
 * Profil anlegen (p = null bzw. Kopie ohne id) oder bearbeiten.
 * nested: aus dem Benutzer-Dialog geöffnet – ohne Benutzerzuordnung, onSaved(profil) wählt es dort aus.
 */
function profileDialog(p, { nested = false, root = null, onSaved } = {}) {
  const isNew = !p?.id;
  const st = { rules: (p?.rules || []).map(normRule), users: new Set((p?.users || []).map(u => u.id)), hint: St.person(p?.hint_person_id)?.id || null };
  if (!st.rules.length && !p) st.rules.push(newRule(root));
  const assigned = isNew ? [] : p.users || [];
  const members = users.filter(u => u.role !== 'admin');
  const nAssigned = assigned.length;
  const body = document.createElement('div');
  body.className = 'profile-form';
  body.innerHTML = `
    <div class="uf-sec">
      <div class="grid2">
        <label class="field"><span>${esc(t('Name'))}</span><input name="pname" value="${esc(p?.name || '')}" maxlength="80" autocomplete="off" placeholder="${esc(t('z. B. Familie Yıldız'))}"></label>
        <label class="field"><span>${esc(t('Beschreibung'))} <em class="muted">${esc(t('(optional)'))}</em></span><input name="pdesc" value="${esc(p?.description || '')}" maxlength="300" autocomplete="off" placeholder="${esc(t('z. B. Verwandtschaft meiner Frau'))}"></label>
      </div>
      ${nAssigned ? `<p class="info-box">${icon('users', 14)}<span>${esc(tn(nAssigned, 'Änderungen gelten sofort für einen Benutzer: {names}', 'Änderungen gelten sofort für {n} Benutzer: {names}', { n: fmtNum(nAssigned), names: assigned.map(u => u.name || u.email).join(', ') }))}</span></p>` : ''}
    </div>
    <div class="uf-sec">
      <div class="uf-sec-head"><h4>${esc(t('Wer ist sichtbar?'))}</h4><button type="button" class="btn small" id="pf-radd">${icon('plus', 13)} ${esc(t('Weitere Regel'))}</button></div>
      <p class="muted small sec-lead">${esc(t('Jede Regel geht von einer Bezugsperson aus, mehrere Regeln ergänzen sich. Ob jemand nur ansehen oder auch ändern darf, legt seine Rolle fest.'))}</p>
      <div id="pf-rules"></div>
      <div id="pf-hint"></div>
      <div class="rule-preview" id="pf-prev" aria-live="polite"></div>
    </div>
    ${nested ? `<p class="muted small">${esc(t('Das neue Profil wird im Benutzer-Dialog gleich ausgewählt.'))}</p>` : `<div class="uf-sec">
      <div class="uf-sec-head"><h4>${esc(t('Wer bekommt dieses Profil?'))}</h4></div>
      ${members.length ? `<div class="opt-list" id="pf-users">${members.map(u => `<label class="opt"><input type="checkbox" value="${esc(u.id)}"${st.users.has(u.id) ? ' checked' : ''}>
        <span class="opt-text"><b>${esc(u.name || u.email)}</b><small>${esc([u.email, userRole(u), u.status !== 'active' ? (STATUS[u.status] ? t(STATUS[u.status][0]) : u.status) : ''].filter(Boolean).join(' · '))}</small></span></label>`).join('')}</div>`
        : `<p class="muted small">${esc(t('Noch keine Benutzer – beim Einladen kannst du das Profil auswählen.'))}</p>`}
      <p class="muted small">${esc(t('Administratoren sehen ohnehin alles und brauchen kein Profil.'))}</p>
    </div>`}`;

  // Live-Vorschau für alle Regeln zusammen (POST /api/profiles/preview), entprellt.
  // Ausführlich unter den Regeln, die Zahl zusätzlich immer sichtbar in der Fußleiste.
  let prevSeq = 0, prevT, foot = null;
  const preview = () => {
    clearTimeout(prevT);
    const box = $('#pf-prev', body);
    const seq = ++prevSeq;
    const msg = (html, short = '') => {
      box.className = 'rule-preview'; box.innerHTML = html;
      if (foot) { foot.classList.remove('loading'); foot.innerHTML = short; }
    };
    if (!st.rules.length) return msg(`<span class="muted small">${esc(t('Ohne Regel zeigt das Profil niemanden.'))}</span>`, `${icon('eye', 14)}<span>${esc(t('zeigt niemanden'))}</span>`);
    const bad = st.rules.findIndex(g => !SCOPES[g.scope].noRoot && !g.root_person_id);
    if (bad >= 0) return msg(`<span class="muted small">${esc(pickRootMsg(bad, st.rules.length, true))}</span>`);
    box.classList.add('loading');
    foot?.classList.add('loading');
    prevT = setTimeout(async () => {
      let r;
      try { r = await St.api('POST', '/api/profiles/preview', { rules: st.rules.map(apiRule), hint_person_id: st.hint }); } catch (e) {
        if (seq === prevSeq) msg(`<span class="warn-text small">${esc(t('Vorschau nicht möglich: {error}', { error: e.message }))}</span>`);
        return;
      }
      if (seq !== prevSeq || !box.isConnected) return;
      const sample = (r.sample || []).slice(0, 8);
      const c = +r.count || 0, np = { n: fmtNum(c) };
      const anon = r.anonymized ? ` <span class="muted">${esc(t('– davon {n} lebend, nur als „Lebende Person“', { n: fmtNum(r.anonymized) }))}</span>` : '';
      msg(`<div class="gp-count">${icon('eye', 14)}<span data-count="${c}">${tn(c, 'Dieses Profil zeigt <b>{n} Person</b>', 'Dieses Profil zeigt <b>{n} Personen</b>', np)}${anon}</span></div>
        ${sample.length ? `<div class="gp-sample">${sample.map(n => `<span class="chip">${esc(typeof n === 'string' ? n : n?.name || '')}</span>`).join('')}${r.count > sample.length ? '<span class="muted small">…</span>' : ''}</div>` : ''}${st.hint ? `<p class="gp-hint">${hintPreview(r)}</p>` : ''}`,
      `${icon('eye', 14)}<span>${tn(c, 'zeigt <b>{n} Person</b>', 'zeigt <b>{n} Personen</b>', np)}</span>`);
    }, 300);
  };
  // Hinweis auf Verborgene: Was steht beim Mitglied – und wenn nichts, warum?
  const hintPreview = r => {
    const name = esc(pName(st.hint)), all = S.data.persons.length - r.count;
    if (r.hidden == null) return t('<b>{name}</b> ist mit diesem Profil nicht oder nur als „Lebende Person“ zu sehen, deshalb erscheint kein Hinweis.', { name });
    if (!r.hidden) return t('Hinter <b>{name}</b> liegen weniger als 5 verborgene Personen, deshalb erscheint kein Hinweis.', { name });
    return `<b>${name} ${esc(hiddenText(r.hidden))}</b> · ${esc(t('insgesamt verborgen: {n}', { n: fmtNum(all) }))}`;
  };
  const drawHint = () => {
    $('#pf-hint', body).innerHTML = `<label class="check"><input type="checkbox" data-hint-on${st.hint ? ' checked' : ''}> ${esc(t('Hinweis auf verborgene Personen zeigen'))}</label>
      <p class="muted small">${esc(t('An einer Person deiner Wahl steht dann z. B. „(+ 120 weitere Personen)“: nur die Anzahl, keine Namen. Als privat markierte Personen zählen nicht mit.'))}</p>
      ${st.hint ? `<div class="grant-root"><span>${esc(t('Steht bei'))}</span>${personChip(st.hint)}<button type="button" class="btn small" data-hint-pick>${esc(t('Ändern'))}</button></div>` : ''}`;
    preview();
  };
  const pickHint = async () => {
    const c = await pickPerson({ title: t('Bei wem soll der Hinweis stehen?'), allowNew: false });
    if (c?.id) st.hint = c.id;
    drawHint();
  };
  const drawRules = () => {
    $('#pf-rules', body).innerHTML = st.rules.length ? st.rules.map((g, i) => ruleCard(g, i, st.rules.length)).join('')
      : `<div class="rule-empty"><p class="muted">${esc(t('Noch keine Regel.'))}</p><button type="button" class="btn small primary" data-rfirst>${icon('plus', 13)} ${esc(t('Regel hinzufügen'))}</button></div>`;
    preview();
  };
  const drawCard = i => {
    const old = $(`.rule[data-ri="${i}"]`, body);
    if (!old) return drawRules();
    old.outerHTML = ruleCard(st.rules[i], i, st.rules.length);
    preview();
  };

  body.addEventListener('click', async e => {
    const tg = e.target;
    if (tg.closest('#pf-radd') || tg.closest('[data-rfirst]')) {
      st.rules.push(newRule(st.rules.length ? null : root));
      drawRules();
      $(`.rule[data-ri="${st.rules.length - 1}"]`, body)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      return;
    }
    if (tg.closest('[data-hint-pick]')) { await pickHint(); return; }
    const card = tg.closest('.rule[data-ri]');
    if (!card) return;
    const i = +card.dataset.ri, g = st.rules[i];
    if (tg.closest('[data-rdel]')) { st.rules.splice(i, 1); drawRules(); return; }
    if (tg.closest('[data-rroot]')) {
      const c = await pickPerson({ title: t('Bezugsperson wählen'), allowNew: false });
      if (c?.id) { g.root_person_id = c.id; drawCard(i); }
    }
  });
  body.addEventListener('change', e => {
    const tg = e.target;
    if (tg.type === 'checkbox' && tg.closest('#pf-users')) { if (tg.checked) st.users.add(tg.value); else st.users.delete(tg.value); return; }
    if ('hintOn' in tg.dataset) {
      // Meist gemeint: der eine Ehepartner der Bezugsperson („die Familie meiner Frau“ → ihr Mann)
      const ps = tg.checked ? St.partnersOf(st.rules[0]?.root_person_id) : [];
      st.hint = ps.length === 1 ? ps[0].id : null;
      if (tg.checked && !st.hint) pickHint(); else drawHint();
      return;
    }
    const k = tg.dataset.rk;
    const card = tg.closest('.rule[data-ri]');
    if (!k || !card) return;
    const i = +card.dataset.ri, g = st.rules[i];
    if (k === 'scope') {
      const old = SCOPES[g.scope];
      g.scope = tg.value;
      if (g.scope === 'ancestors' && g.up < 3) g.up = 4;
      // Wert aus dem vorigen Ausschnitt passt nicht (z. B. „Alle Vorfahren“ → Familienzweig): sonst zeigte die Auswahl
      // „1 – bis Eltern“, gespeichert würde aber 99 (viel größerer Ausschnitt)
      if (SCOPES[g.scope].up && !upValid(g.scope, g.up)) g.up = 2;
      // Ohne „nach unten“ speichert der Server 0 – beim Wechsel wieder „unbegrenzt“ statt still „keine Nachkommen“
      if (!old.down || (g.scope === 'descendants' && g.down === 0)) g.down = null;
      drawCard(i);
      return;
    }
    if (k === 'up') g.up = +tg.value;
    else if (k === 'down') g.down = tg.value === '' ? null : +tg.value;
    else if (k === 'partners' || k === 'hide_living') g[k] = tg.checked ? 1 : 0;
    preview();
  });

  drawRules();
  drawHint();
  const m = modal({
    title: isNew ? (p ? t('Profil kopieren') : t('Neues Profil')) : t('Profil „{name}“ bearbeiten', { name: p.name }), body, width: 700,
    buttons: [
      { label: t('Abbrechen') },
      {
        label: isNew ? t('Anlegen') : t('Speichern'), primary: true, onClick: async () => {
          const name = $('[name=pname]', body).value.trim();
          if (!name) { toast(t('Bitte einen Namen eingeben'), 'error'); $('[name=pname]', body).focus(); return false; }
          const bad = st.rules.findIndex(g => !SCOPES[g.scope].noRoot && !g.root_person_id);
          if (bad >= 0) { toast(pickRootMsg(bad, st.rules.length, false), 'error'); return false; }
          if (!st.rules.length && !(await confirmDialog(t('Ohne Regel zeigt dieses Profil niemanden. Trotzdem speichern?'), { title: t('Keine Regel'), ok: t('Speichern') }))) return false;
          const data = { name, description: $('[name=pdesc]', body).value.trim(), rules: st.rules.map(apiRule), hint_person_id: st.hint };
          if (!nested) data.users = [...st.users].filter(id => members.some(u => u.id === id));
          const saved = await St.api(isNew ? 'POST' : 'PUT', isNew ? '/api/profiles' : `/api/profiles/${encodeURIComponent(p.id)}`, data);
          toast(isNew ? t('Profil „{name}“ angelegt', { name: saved?.name || name }) : t('Gespeichert'), 'ok');
          await reload();
          onSaved?.(saved);
        },
      },
    ],
  });
  m.el.classList.add('admin-dlg');
  foot = document.createElement('div');
  foot.className = 'foot-count';
  foot.setAttribute('aria-live', 'polite');
  $('.modal-foot', m.el).prepend(foot);
  preview();
  if (!isNew) setTimeout(() => $('[name=pname]', body)?.focus(), 40);
  return m;
}
