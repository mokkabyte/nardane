// App-Rahmen: Seitenleiste, Router, Suche, Bearbeitungsleiste (Inspector), Handy-Überlagerungen und Zurück-Geste.
import * as St from './store.js';
import { S } from './store.js';
import {
  $, $$, esc, icon, avatar, toast, errorToast, pickPerson, personOps, refreshPlaceList, modal,
  overlayOpen, overlayBusy, whenOverlayIdle, overlayOnTop, overlayNav, consumeIgnoredHash, registerInert, syncInert,
  initA11y, extendMenus, rankedSearch, markMatches,
} from './ui.js';
import { renderInspector, holdForDate, heldNotice } from './inspector.js';
import { relateOptions } from './relatives.js';
import { relationToMe } from './kinship.js';
import { authRoute, showAuthRoute, showLogin, showSetup, renderUserMenu, readOnlyHint } from './auth.js';
import { t, th, tn, N_, fmtNum, setLang, detectLang, rememberLang, getLang, takeLangPicked } from './i18n.js';
import { APP_VERSION } from './changelog.js';
import { NAME } from './marke.js';
import { hasUnseenNews, freshRelease, markNewsSeen } from './news-badge.js';
import { changelogFor } from './versionen.js';

// Android/Chrome: Installationsangebot so früh wie möglich abfangen – es kommt oft, bevor die Startseite (home.js)
// geladen ist. home.js liest window.ftInstallPrompt und bietet dann einen eigenen Knopf „Installieren“ an.
addEventListener('beforeinstallprompt', e => { e.preventDefault(); window.ftInstallPrompt = e; });
addEventListener('appinstalled', () => { window.ftInstallPrompt = null; });

// short: kompakter Titel in der Werkzeugleiste am Handy
const VIEWS = {
  home: { title: N_('Start'), icon: 'home', load: () => import('./views/home.js') },
  family: { title: N_('Familienansicht'), short: N_('Familie'), icon: 'family', load: () => import('./views/family.js'), group: N_('Bearbeiten') },
  tree: { title: N_('Interaktiver Baum'), short: N_('Baum'), icon: 'tree', load: () => import('./views/tree.js'), group: N_('Bearbeiten') },
  persons: { title: N_('Personen'), icon: 'persons', load: () => import('./views/persons.js'), group: N_('Bearbeiten') },
  families: { title: N_('Familien'), icon: 'families', load: () => import('./views/families.js'), group: N_('Bearbeiten') },
  events: { title: N_('Ereignisse'), icon: 'events', load: () => import('./views/events.js'), group: N_('Bearbeiten') },
  places: { title: N_('Orte'), icon: 'places', load: () => import('./views/places.js'), group: N_('Bearbeiten') },
  media: { title: N_('Medien'), icon: 'media', load: () => import('./views/media.js'), group: N_('Bearbeiten') },
  sources: { title: N_('Quellen'), icon: 'sources', load: () => import('./views/sources.js'), group: N_('Bearbeiten') },
  todos: { title: N_('To-Dos'), icon: 'todos', load: () => import('./views/todos.js'), group: N_('Bearbeiten') },
  charts: { title: N_('Diagramme'), icon: 'charts', load: () => import('./views/charts.js'), group: N_('Darstellen') },
  reports: { title: N_('Berichte'), icon: 'reports', load: () => import('./views/reports.js'), group: N_('Darstellen') },
  stats: { title: N_('Statistik'), icon: 'stats', load: () => import('./views/stats.js'), group: N_('Darstellen') },
  kinship: { title: N_('Verwandtschaft'), icon: 'kinship', load: () => import('./views/kinship.js'), group: N_('Werkzeuge') },
  check: { title: N_('Plausibilität'), short: N_('Plausibilität||kurz'), icon: 'check', load: () => import('./views/check.js'), group: N_('Werkzeuge') },
  settings: { title: N_('Import & Einstellungen'), memberTitle: N_('Einstellungen'), short: N_('Einstellungen'), icon: 'settings', load: () => import('./views/settings.js'), group: N_('Werkzeuge') },
  users: { title: N_('Benutzer & Profile'), icon: 'users', load: () => import('./views/users.js'), group: N_('Verwaltung'), admin: true },
  history: { title: N_('Änderungen'), icon: 'history', load: () => import('./views/history.js'), group: N_('Verwaltung'), admin: true },
  // Reiter neben „Änderungen“ (logTabs), nicht im Menü: Dort ist bei niedrigem Fenster kein Platz mehr
  access: { title: N_('Zugriffe'), icon: 'eye', load: () => import('./views/access.js'), admin: true, hidden: true, nav: 'history' },
  ki: { title: N_('KI-Zugang'), short: N_('KI-Zugang||kurz'), icon: 'ki', load: () => import('./views/ki.js'), group: N_('Verwaltung'), admin: true, when: () => !!S.me?.ki }, // nur mit FT_MCP
  // Korrekturen und Ergänzungen: für alle Rollen; Admins im Menü unter „Verwaltung“
  suggestions: { title: N_('Vorschläge'), icon: 'suggest', load: () => import('./views/suggestions.js'), group: N_('Verwaltung') },
  // Nicht im Menü: erreichbar über „Neuigkeiten“ unten in der Seitenleiste und im Benutzermenü
  news: { title: N_('Neuigkeiten'), icon: 'news', load: () => import('./views/news.js'), hidden: true },
};
// Menü für Mitglieder (alle außer Admins): das Wichtigste oben, die Werkzeuge der Ahnenforschung unter „Mehr“
const MEMBER_MAIN = ['family', 'tree', 'persons', 'media', 'kinship', 'suggestions'];
const MEMBER_MORE = ['families', 'events', 'places', 'sources', 'todos', 'charts', 'reports', 'stats', 'check'];
const MORE_KEY = 'ft.menuMore';

/** Ansicht für den angemeldeten Benutzer sichtbar? (Admin-Ansichten nur für Admins, in der Offline-Datei nur Ansichten ohne Server) */
const allowed = name => !!VIEWS[name] && (!VIEWS[name].admin || St.can('admin')) && VIEWS[name].when?.() !== false && !St.offline()?.ohne.includes(name);
const viewTitle = name => t((!St.can('admin') && VIEWS[name].memberTitle) || VIEWS[name].title);

let active = { name: null, mod: null, route: null, cleanup: null };
let inspectorOpen = true;
try { inspectorOpen = localStorage.getItem('ft.inspector') !== '0'; } catch { /* egal */ }
// Auf schmalen Bildschirmen überdeckt die Leiste den Inhalt – dort erst auf Wunsch öffnen
const narrowMq = window.matchMedia('(max-width: 860px)');
if (narrowMq.matches) inspectorOpen = false;
// Wird das Fenster schmal, Leiste schließen; wird es breit, gilt wieder die gespeicherte Vorliebe (Standard: offen)
narrowMq.addEventListener('change', e => {
  $('#app')?.classList.remove('menu-open');
  if (e.matches) inspectorOpen = false;
  else try { inspectorOpen = localStorage.getItem('ft.inspector') !== '0'; } catch { inspectorOpen = true; }
  updateMenuButton();
  updateInspector();
});
/** Handy: Menü schließen (und auf Wunsch die Bearbeitungsleiste). */
function closeOverlays({ inspector = false } = {}) {
  $('#app')?.classList.remove('menu-open');
  updateMenuButton();
  if (inspector && narrowMq.matches && inspectorOpen) { inspectorOpen = false; updateInspector(); }
  else syncPhoneOverlays();
}

// Home-Bildschirm-App (iOS: navigator.standalone): eigener Zurück-Pfeil und Titel in der Werkzeugleiste
const standaloneMq = window.matchMedia('(display-mode: standalone)');
const isStandalone = () => standaloneMq.matches || navigator.standalone === true;
const markStandalone = () => document.documentElement.classList.toggle('standalone', isStandalone());
markStandalone();
standaloneMq.addEventListener?.('change', markStandalone);

// ---------- Routing ----------

export function parseRoute(hash = location.hash) {
  const raw = hash.replace(/^#\/?/, '');
  const [path, qs = ''] = raw.split('?');
  const [name, ...rest] = path.split('/').filter(Boolean);
  const dec = x => { try { return decodeURIComponent(x); } catch { return x; } };
  return { name: allowed(name) ? name : 'home', arg: rest.map(dec).join('/') || null, query: new URLSearchParams(qs) };
}

let pendingNav = null;
/**
 * Navigieren. Steht nach dem Schließen einer Überlagerung noch deren „Zurück“ aus, wird erst danach navigiert
 * (sonst überholt der Rücksprung die neue Adresse). Bei offener Überlagerung ersetzt die neue Adresse deren Eintrag.
 */
export function go(hash) {
  if (overlayBusy()) {
    const waiting = pendingNav !== null;
    pendingNav = hash;
    if (!waiting) whenOverlayIdle().then(() => { const h = pendingNav; pendingNav = null; if (h != null) navigate(h); });
    return;
  }
  navigate(hash);
}
function navigate(hash) {
  if (location.hash === hash) return render();
  if (overlayNav(hash)) return onRoute(); // Adresse per replaceState gesetzt – kein hashchange
  location.hash = hash;
}

/** Person öffnen – in der aktuellen Ansicht, wenn sie personenbezogen ist, sonst in der Familienansicht. */
export function openPerson(pid, { view } = {}) {
  St.setCurrent(pid);
  const target = view || (['family', 'tree'].includes(active.name) ? active.name : 'family');
  go(`#/${target}/${pid}`);
}

/**
 * Gerade gezeigte (im Baum: ausgewählte) Person. Zeigt die Adresse auf eine unbekannte Person, null – dann bleibt auch die
 * Leiste leer, statt die zuletzt gezeigte Person zum Bearbeiten anzubieten.
 */
const shownPerson = () => (['family', 'tree'].includes(active.name) && !St.personFor(active.route?.arg) ? null : St.currentPerson());
/** Person in der Familienansicht öffnen und die Bearbeitungsleiste zeigen (z. B. „Zurück zum Datum“). */
export function editPerson(pid) {
  inspectorOpen = true;
  if (shownPerson()?.id === pid && active.mod?.inspector) updateInspector();
  else openPerson(pid, { view: 'family' });
}

let renderSeq = 0, firstRender = true;
async function render() {
  const seq = ++renderSeq;
  const route = parseRoute();
  const def = VIEWS[route.name];
  const el = $('#view');
  if (!el) return; // Login-Bildschirm aktiv
  const viewChange = active.name !== route.name;
  const prevName = active.name;
  // Handy: Schublade schließen; beim Wechsel der Ansicht auch die Bearbeitungsleiste
  closeOverlays({ inspector: viewChange });
  // Nicht erlaubte Ansicht (z. B. Admin-Seite als Mitglied): Adresse auf Start korrigieren
  const asked = location.hash.replace(/^#\/?/, '').split(/[/?]/)[0];
  if (asked && VIEWS[asked] && asked !== route.name) history.replaceState(null, '', `${location.pathname}#/${route.name}`);
  if (route.arg && ['family', 'tree'].includes(route.name) && St.person(route.arg)) St.setCurrent(route.arg);
  // Aufräumen auch, wenn dieselbe Ansicht nur mit neuer Route neu gezeichnet wird
  try { active.cleanup?.(); } catch (e) { console.error(e); }
  active.cleanup = null;
  if (active.name !== route.name || !active.mod) {
    let mod;
    try {
      mod = (await def.load()).default;
    } catch (e) {
      console.error(e);
      if (seq !== renderSeq) return;
      viewLoadFailed(el);
      return;
    }
    if (seq !== renderSeq) return; // inzwischen weiternavigiert
    // Während des Ladens kann rerenderActive die alte Ansicht neu gezeichnet haben – deren Aufräumen nicht verlieren
    try { active.cleanup?.(); } catch (e) { console.error(e); }
    active = { name: route.name, mod, route, cleanup: null };
    el.scrollTop = 0;
  }
  active.route = route;
  const title = viewTitle(route.name);
  const long = route.name === 'settings' || !active.mod.title ? title : t(active.mod.title);
  const short = VIEWS[route.name].short ? t(VIEWS[route.name].short) : long;
  // Nur EIN Text im Dokument (sonst „PersonenPersonen“ ohne bzw. vor dem Stylesheet und beim Vorlesen/Kopieren);
  // die Kurzform am Handy kommt per CSS aus data-short (#view-title::after)
  const vt = $('#view-title');
  vt.innerHTML = `<span class="vt-long">${esc(long)}</span>`;
  vt.dataset.short = short;
  // Offline-Datei: ohne Namen des Stammbaums – der Titel landet unverschlüsselt im Browserverlauf
  document.title = `${title} – ${(!St.offline() && S.settings.tree_name) || NAME}`;
  el.className = `view-${route.name}`;
  el.dataset.title = long; // Seitentitel über Listen und Formularen (home.css, „Seitentitel“)
  setActiveNav(def.nav || route.name);
  // Leiste schon vor dem Zeichnen ein-/ausblenden: Diagramme passen sich beim Aufbau in die Fläche ein
  $('#app').classList.toggle('with-inspector', inspectorOpen && !!active.mod.inspector);
  const r = active.mod.render(el, route);
  if (typeof r === 'function') active.cleanup = r;
  updateInspector();
  // Nach dem Ansichtswechsel: Fokus auf den Inhalt (Tastatur, Bildschirmleser), ohne zu scrollen
  if (viewChange && !firstRender && !document.querySelector('body > .modal-wrap') && !$('#app').classList.contains('with-inspector-phone')) {
    try { el.focus({ preventScroll: true }); } catch { /* egal */ }
  }
  firstRender = false;
  if (prevName === 'suggestions' && route.name !== 'suggestions') refreshSuggestCount();
}

// ---------- Programmteil nicht geladen (Funkloch) ----------
// Der Browser merkt sich einen gescheiterten import() bis zum Neuladen der Seite – ein zweiter Versuch derselben Ansicht
// hilft also nicht, auch wenn längst wieder Netz da ist. Deshalb neu laden, aber erst, wenn der Server antwortet (sonst
// stünde die Fehlerseite des Browsers da). Die Adresse (#/…) bleibt dabei erhalten.

function viewLoadFailed(el) {
  el.innerHTML = `<div class="empty" data-load-failed><h3>${esc(t('Diese Seite konnte nicht geladen werden'))}</h3>
    <p>${esc(t('Meist fehlt nur kurz die Internetverbindung. Bitte versuche es noch einmal.'))}</p>
    <button type="button" class="btn primary" data-retry style="margin-top:12px">${icon('refresh', 14)} ${esc(t('Erneut versuchen'))}</button></div>`;
  $('[data-retry]', el).onclick = async e => {
    const b = e.currentTarget;
    b.disabled = true;
    if (!(await reloadWhenOnline())) toast(t('Server nicht erreichbar – bitte Verbindung prüfen'), 'error');
    b.disabled = false;
  };
}
/** Offene Änderungen senden (höchstens 3 s) und neu laden – false, wenn der Server (noch) nicht erreichbar ist. */
async function reloadWhenOnline({ auto = false } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    if (!(await fetch('/api/health', { cache: 'no-store', signal: ctl.signal })).ok) return false;
  } catch { return false; } finally { clearTimeout(timer); }
  try { await Promise.race([St.flushPending(), new Promise(r => setTimeout(r, 3000))]); } catch { /* bleibt in der Warteschlange */ }
  // Von selbst nur, solange die Fehlerseite noch steht, kein Dialog offen ist und nichts Ungespeichertes wartet
  if (auto && (!$('[data-load-failed]') || document.querySelector('.modal-wrap') || St.pendingCount())) return false;
  location.reload();
  return true;
}
addEventListener('online', () => { if ($('[data-load-failed]')) reloadWhenOnline({ auto: true }); });

/**
 * Hauptansichten im Leerlauf vorladen, damit sie auch bei kurzem Funkloch aufgehen. Nacheinander und nur mit Netz: Ein
 * gescheitertes Vorladen macht genau diese eine Ansicht bis zum Neuladen unbrauchbar, deshalb danach sofort aufhören.
 */
async function preloadViews() {
  if (navigator.connection?.saveData) return;
  for (const name of ['home', ...MEMBER_MAIN].filter(allowed)) {
    if (navigator.onLine === false) return;
    try { await VIEWS[name].load(); } catch { return; }
  }
}

function rerenderActive(info) {
  if (!active.mod) return;
  if (active.mod.onChange && active.mod.onChange(info) !== false) return;
  const el = $('#view');
  const top = el.scrollTop;
  const scrollers = $$('[data-keep-scroll]', el).map(x => [x.dataset.keepScroll, x.scrollTop]);
  try { active.cleanup?.(); } catch (e) { console.error(e); }
  active.cleanup = null;
  const r = active.mod.render(el, active.route);
  if (typeof r === 'function') active.cleanup = r;
  el.scrollTop = top;
  for (const [k, y] of scrollers) { const x = $(`[data-keep-scroll="${k}"]`, el); if (x) x.scrollTop = y; }
}

// ---------- Inspector ----------

function updateInspector({ force = true } = {}) {
  const app = $('#app');
  if (!app) return; // Login-Bildschirm aktiv
  const has = !!active.mod?.inspector;
  const show = inspectorOpen && has;
  // Leiste geht zu (Fertig, Zurück, daneben getippt, Ansichtswechsel): an ein noch nicht gespeichertes Datum erinnern
  if (!show && app.classList.contains('with-inspector')) {
    const ae = document.activeElement;
    if (ae?.matches('input, textarea') && $('#inspector')?.contains(ae)) ae.blur();
    if ($('#inspector')?.dataset.pid) heldNotice({ pid: $('#inspector').dataset.pid });
  }
  app.classList.toggle('with-inspector', show);
  // Stift/Leisten-Knopf nur auf Ansichten mit Leiste (sonst schaltet er unsichtbar um und öffnet sie später ungefragt)
  const btn = $('#btn-inspector');
  if (btn) {
    btn.hidden = !has;
    btn.classList.toggle('view-only', !St.can('edit') && !St.can('add')); // Handy: Personen-Symbol statt Stift
    btn.setAttribute('aria-expanded', String(show));
    btn.setAttribute('aria-label', narrowMq.matches && show ? t('Fertig') : t('Details und Bearbeiten'));
  }
  syncPhoneOverlays();
  if (!show) return;
  const p = shownPerson();
  renderInspector($('#inspector'), p ? p.id : null, { force });
}

// ---------- Handy: Schublade und Vollbild-Leiste als Überlagerungen ----------
// Beide legen einen Verlaufseintrag an („Zurück“ schließt sie), machen den Rest inert und holen den Fokus.
let drawerRelease = null, inspRelease = null;
function syncPhoneOverlays() {
  const app = $('#app');
  if (!app) return;
  const phone = narrowMq.matches;
  const drawer = phone && app.classList.contains('menu-open');
  const insp = phone && app.classList.contains('with-inspector');
  app.classList.toggle('with-inspector-phone', insp);
  if (drawer && !drawerRelease) {
    drawerRelease = overlayOpen(() => {
      const hadFocus = $('#sidebar')?.contains(document.activeElement);
      drawerRelease = null;
      app.classList.remove('menu-open');
      updateMenuButton();
      syncPhoneOverlays();
      if (hadFocus) $('#btn-sidebar')?.focus({ preventScroll: true });
    }, { navClose: true });
    const target = $('.sidebar a.active') || $('.sidebar a[href]');
    setTimeout(() => target?.focus({ preventScroll: true }), 0);
  } else if (!drawer && drawerRelease) {
    const r = drawerRelease;
    drawerRelease = null;
    r();
    if ($('#sidebar')?.contains(document.activeElement)) $('#btn-sidebar')?.focus({ preventScroll: true });
  }
  if (insp && !inspRelease) {
    inspRelease = overlayOpen(() => { inspRelease = null; inspectorOpen = false; updateInspector(); });
    setTimeout(() => { if (app.classList.contains('with-inspector')) $('#inspector')?.focus({ preventScroll: true }); }, 0);
  } else if (!insp && inspRelease) {
    const r = inspRelease;
    inspRelease = null;
    r();
    if ($('#inspector')?.contains(document.activeElement) || document.activeElement === document.body) {
      const btn = $('#btn-inspector');
      (btn && !btn.hidden ? btn : $('#view'))?.focus({ preventScroll: true });
    }
  }
  syncInert();
}
// Offene Schublade: Inhalt und Leiste inert; offene Handy-Leiste: Inhalt und Menü inert
registerInert(() => {
  const app = $('#app');
  if (!app || !narrowMq.matches) return [];
  if (app.classList.contains('menu-open')) return [$('#view'), $('#inspector')];
  if (app.classList.contains('with-inspector')) return [$('#view'), $('#sidebar')];
  return [];
});

// ---------- Baum: Karte von unten (tree.js) in der Zurück-Geste ----------
// Die Karte legt selbst keinen Verlaufseintrag an. Damit „Zurück“ (Android-Taste, iOS-Wischen) zuerst sie schließt,
// wird sie als Überlagerung angemeldet, sobald sie sichtbar ist, und freigegeben, sobald tree.js sie schließt (Knopf,
// Herunterwischen, Tipp daneben, Escape, Neuzeichnen). navClose: eine Navigation („Familienansicht“, „Hier zentrieren“)
// schließt sie und ersetzt ihren Eintrag, statt einen toten Eintrag zu hinterlassen.
let sheetRelease = null;
const openTreeSheet = () => document.querySelector('#view .tree-sheet:not([hidden])');
function syncTreeSheet() {
  const open = !!openTreeSheet();
  if (open && !sheetRelease) {
    sheetRelease = overlayOpen(() => {
      sheetRelease = null;
      openTreeSheet()?.querySelector('[data-sheet="close"]')?.click();
    }, { navClose: true });
  } else if (!open && sheetRelease) {
    const r = sheetRelease;
    sheetRelease = null;
    r();
  }
}

function updateMenuButton() {
  const app = $('#app'), b = $('#btn-sidebar');
  if (!app || !b) return;
  b.setAttribute('aria-expanded', String(narrowMq.matches ? app.classList.contains('menu-open') : !app.classList.contains('no-sidebar')));
  // Am Handy ist es das Menü (drei Striche), am Rechner die Seitenleiste
  const label = narrowMq.matches ? t('Menü') : t('Seitenleiste ein/aus');
  b.title = label;
  b.setAttribute('aria-label', label);
}

// ---------- Seitenleiste ----------

const moreOpen = () => { try { return localStorage.getItem(MORE_KEY) === '1'; } catch { return false; } };

function navLink(name, { sub = false } = {}) {
  const v = VIEWS[name];
  return `<a href="#/${name}" data-view="${name}"${sub ? ' class="sb-sub"' : ''}>${icon(v.icon, 17)}<span>${esc(viewTitle(name))}</span>${name === 'persons' ? `<em class="sb-count">${S.data.persons.length}</em>` : ''}${name === 'suggestions' ? '<em class="sb-badge" hidden></em>' : ''}</a>`;
}

function renderSidebar() {
  let nav = '';
  $('#sidebar').classList.toggle('sb-admin', St.can('admin')); // längeres Menü: bei niedrigem Fenster enger (app.css)
  if (St.can('admin')) {
    // Admin: Menü in Gruppen, „Vorschläge“ unter „Verwaltung“
    const groups = {};
    for (const [name, v] of Object.entries(VIEWS)) if (allowed(name) && !v.hidden) (groups[v.group || ''] ||= []).push(name);
    nav = Object.entries(groups).map(([g, names]) => `${g ? `<div class="sb-group">${esc(t(g))}</div>` : ''}${names.map(n => navLink(n)).join('')}`).join('');
  } else {
    const r = parseRoute();
    const open = moreOpen() || MEMBER_MORE.includes(r.name);
    const more = MEMBER_MORE.filter(allowed);
    nav = navLink('home')
      + `<div class="sb-group">${esc(t('Stammbaum'))}</div>${MEMBER_MAIN.filter(allowed).map(n => navLink(n)).join('')}`
      + (more.length ? `<button type="button" class="sb-more" aria-expanded="${open}" aria-controls="sb-more-list">${icon('chevron', 17)}<span>${esc(t('Mehr'))}</span></button>
        <div class="sb-more-list" id="sb-more-list"${open ? '' : ' hidden'}>${more.map(n => navLink(n, { sub: true })).join('')}</div>` : '')
      + (allowed('settings') ? navLink('settings') : '');
  }
  $('#sidebar').innerHTML = `${nav}<div class="sb-foot" id="sb-start"></div>
    <div class="sb-bottom">
      ${St.offline() ? '' : `<a href="#/news" data-view="news" class="sb-news${hasUnseenNews() ? ' unseen' : ''}" title="${esc(t('Was ist neu?'))}">${icon('news', 15)}<span>${esc(t('Neuigkeiten'))}</span><em title="${esc(t('Version {v}', { v: APP_VERSION }))}">${esc(APP_VERSION.replace(/\.0$/, ''))}</em></a>`}
      <div id="sb-user" class="sb-user"></div>
    </div>`;
  const mb = $('.sb-more', $('#sidebar'));
  if (mb) mb.onclick = () => {
    const list = $('#sb-more-list');
    const open = list.hidden;
    list.hidden = !open;
    mb.setAttribute('aria-expanded', String(open));
    try { localStorage.setItem(MORE_KEY, open ? '1' : '0'); } catch { /* egal */ }
  };
  renderSidebarFoot();
  (St.offline()?.menue || renderUserMenu)($('#sb-user'));
  setActiveNav(VIEWS[parseRoute().name].nav || parseRoute().name);
  setSuggestBadge(suggestCount);
}

/** Aktiven Menüpunkt markieren (auch aria-current); liegt er unter „Mehr“, wird „Mehr“ aufgeklappt. */
function setActiveNav(name) {
  for (const a of $$('.sidebar a[data-view]')) {
    const on = a.dataset.view === name;
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  const list = $('#sb-more-list');
  if (list?.hidden && list.querySelector(`a[data-view="${name}"]`)) {
    list.hidden = false;
    $('.sb-more')?.setAttribute('aria-expanded', 'true');
  }
}

function renderSidebarFoot() {
  const p = St.startPerson();
  $('#sb-start').innerHTML = (p ? `<div class="sb-group">${esc(t('Hauptperson'))}</div>
    <a href="#/family/${esc(p.id)}" class="sb-person">${avatar(p, 26)}<span>${esc(St.fullName(p))}</span></a>` : '') + readOnlyHint();
}

// ---------- Vorschläge: Zähler im Menü ----------
// GET /api/suggestions/count → { open, answered }: Admins sehen offene, Mitglieder neu beantwortete eigene.
// Gibt es den Endpunkt nicht (404), bleibt der Zähler aus.
let suggestOff = false, suggestAt = 0, suggestCount = 0;
async function refreshSuggestCount() {
  if (suggestOff || !S.me?.user || !allowed('suggestions')) return;
  suggestAt = Date.now();
  try {
    const c = await St.api('GET', '/api/suggestions/count');
    suggestCount = Math.max(0, +(St.can('admin') ? c?.open : c?.answered) || 0);
  } catch (e) {
    if (e.status === 404 || e.status === 403) { suggestOff = true; suggestCount = 0; } else return;
  }
  setSuggestBadge(suggestCount);
}
function setSuggestBadge(n) {
  const b = $('.sidebar a[data-view="suggestions"] .sb-badge');
  if (b) {
    b.hidden = !n;
    b.textContent = n ? fmtNum(n) : '';
    const txt = n ? (St.can('admin') ? tn(n, '{n} offener Vorschlag', '{n} offene Vorschläge') : tn(n, '{n} neue Antwort', '{n} neue Antworten')) : '';
    if (txt) { b.title = txt; b.setAttribute('aria-label', txt); } else { b.removeAttribute('title'); b.removeAttribute('aria-label'); }
  }
  // Punkt am Menü-Knopf (Handy), damit der Zähler auch bei zugeklappter Schublade auffällt
  $('#btn-sidebar')?.classList.toggle('has-badge', !!n);
}

// ---------- Suche ----------

function searchPlaceholder() {
  if (matchMedia('(pointer: coarse)').matches) return t('Suchen'); // Touch: kein Tastenkürzel, wenig Platz (aria-label bleibt „Person suchen“)
  const mac = /Mac|iPhone|iPad|iPod/i.test(navigator.userAgentData?.platform || navigator.platform || '');
  return mac ? t('Person suchen  ⌘K') : t('Person suchen  Strg+K');
}

function initSearch() {
  const input = $('#global-search');
  const box = $('#search-results');
  const live = $('#search-live');
  let sel = -1, results = [], liveTimer = 0;
  input.placeholder = searchPlaceholder();
  // Combobox-Muster (ARIA 1.2): Fokus bleibt im Feld, die gewählte Zeile meldet aria-activedescendant
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', 'sr-list');
  input.setAttribute('aria-expanded', 'false');
  const setOpen = open => {
    box.hidden = !open;
    input.setAttribute('aria-expanded', String(open));
    if (!open) input.removeAttribute('aria-activedescendant');
  };
  const markSel = () => {
    $$('.sr-row', box).forEach((b, i) => { b.classList.toggle('on', i === sel); b.setAttribute('aria-selected', String(i === sel)); });
    const cur = sel >= 0 ? $(`#sr-opt-${sel}`) : null;
    if (cur) { input.setAttribute('aria-activedescendant', cur.id); cur.scrollIntoView({ block: 'nearest' }); } else input.removeAttribute('aria-activedescendant');
  };
  const announce = msg => { clearTimeout(liveTimer); liveTimer = setTimeout(() => { if (live) live.textContent = msg; }, 500); };
  const show = () => {
    const q = input.value.trim();
    if (!q) { results = []; setOpen(false); announce(''); return; }
    const r = rankedSearch(q, 12);
    results = r.results;
    sel = results.length ? 0 : -1;
    const rows = results.map((x, i) => {
      const hint = St.personHint(x.p, { places: !x.byPlace }); // Geburtsort steht dann schon als Suchgrund davor
      const rel = relationToMe(x.p.id); // nur für die gezeigten Treffer
      const small = [rel ? `<i class="sr-rel" title="${esc(rel.title)}">${esc(rel.label)}</i>` : '', x.reason ? markMatches(x.reason, r.terms) : '', hint ? esc(hint) : ''].filter(Boolean).join(' · ');
      return `<div role="option" id="sr-opt-${i}" class="sr-row" aria-selected="false" data-pid="${esc(x.p.id)}">${avatar(x.p, 28)}<span><b>${markMatches(St.fullName(x.p), r.terms)}</b>${small ? `<small>${small}</small>` : ''}</span></div>`;
    }).join('');
    const rest = r.total - results.length;
    box.innerHTML = results.length
      ? `<div role="listbox" id="sr-list" aria-label="${esc(t('Suchergebnisse'))}">${rows}</div>${rest > 0 ? `<div class="sr-more">${esc(tn(rest, '{n} weiterer Treffer – bitte genauer suchen', '{n} weitere Treffer – bitte genauer suchen'))}</div>` : ''}`
      : `<div role="listbox" id="sr-list" aria-label="${esc(t('Suchergebnisse'))}"></div><div class="sr-empty">${esc(t('Keine Person gefunden'))}</div>`;
    setOpen(true);
    markSel();
    announce(results.length ? tn(r.total, '{n} Treffer', '{n} Treffer') : t('Keine Person gefunden'));
  };
  const pick = pid => { setOpen(false); input.value = ''; announce(''); input.blur(); openPerson(pid); };
  input.addEventListener('input', show);
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (box.hidden) { show(); return; }
      if (!results.length) return;
      sel = Math.max(0, Math.min(results.length - 1, sel + (e.key === 'ArrowDown' ? 1 : -1)));
      markSel();
    } else if (e.key === 'Enter' && !e.isComposing && results[sel]) { e.preventDefault(); pick(results[sel].p.id); }
    else if (e.key === 'Escape') { if (!box.hidden) setOpen(false); else input.blur(); }
  });
  box.addEventListener('mousedown', e => {
    const r = e.target.closest('[data-pid]');
    if (r) { e.preventDefault(); pick(r.dataset.pid); }
  });
  input.addEventListener('blur', () => setTimeout(() => setOpen(false), 150));
  input.addEventListener('focus', () => { if (input.value.trim()) show(); });
  document.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); input.focus(); input.select(); }
  });
}

export async function newPersonDialog() {
  // „Verbunden mit wem?“: Wege zu der gerade gezeigten Person anbieten; ohne Verbindung einfach das Formular ausfüllen
  const first = !S.data.persons.length;
  const cur = first ? null : shownPerson();
  const options = relateOptions(cur?.id);
  const relate = first ? null : options.length
    ? { title: t('Gehört die Person zu {name}? Dann bitte zuerst wählen:', { name: St.fullName(cur) }), options, hint: t('Sonst einfach unten ausfüllen – die Person ist dann noch mit niemandem verbunden.') }
    : { hint: t('Kind, Partner oder Eltern von jemandem? Öffne zuerst diese Person in der Familienansicht und tippe dort auf das passende „+“.') };
  // Gespeichert wird im Dialog: scheitert es (Funkloch), bleiben alle Eingaben erhalten
  const choice = await pickPerson({
    title: t('Neue Person'), relate,
    save: async c => {
      if (c.id) return null;
      const res = await St.batch(personOps(c).ops);
      refreshPlaceList();
      if (first) toast(t('Person angelegt'));
      else toast(t('Angelegt, aber noch mit niemandem verbunden. Eltern, Partner und Kinder kannst du hier gleich hinzufügen.'), 'info', 9000);
      return res;
    },
  });
  if (!choice) return;
  if (choice.relate != null) {
    const opt = options.find(o => o.key === choice.relate);
    if (await opt.run(choice.prefill)) openPerson(cur.id, { view: 'family' });
    return;
  }
  if (choice.id) return openPerson(choice.id);
  if (choice.result?.[0]?.id) openPerson(choice.result[0].id, { view: 'family' });
}

// ---------- Bedienung: Karten per Tastatur, Links in Überlagerungen, Benutzermenü ----------

function initGlobalHandlers() {
  // Personenkarten (role=button): Enter/Leertaste lösen einen Klick aus – die Klick-Handler der Ansichten greifen.
  // Am window (nach allen Handlern der Ansichten): wer die Taste selbst behandelt (preventDefault), hat Vorrang.
  addEventListener('keydown', e => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || (e.key !== 'Enter' && e.key !== ' ')) return;
    const card = e.target;
    if (!(card instanceof Element) || !card.matches('.pcard[role="button"]')) return;
    e.preventDefault();
    card.click();
  });
  // Link (#/…) bei offener Überlagerung (Dialog, Schublade, Handy-Leiste): über go(), damit deren Verlaufseintrag
  // ersetzt wird statt als toter Eintrag hinter der neuen Seite zu bleiben
  document.addEventListener('click', e => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest?.('a[href^="#/"]');
    if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
    if (!overlayOnTop() && !overlayBusy()) return;
    e.preventDefault();
    go(a.getAttribute('href'));
  }, true);
  // „Aktualisieren“ im Benutzermenü (wichtig in der Home-Bildschirm-App ohne Neuladen-Geste)
  extendMenus((anchor, items) => {
    if (!anchor.closest?.('#sb-user') || !items[0]?.header || items.some(x => x?.ftRefresh)) return items;
    const out = items.slice();
    const i = out.lastIndexOf('-');
    // Erst die Schublade (samt Verlaufseintrag) schließen – sonst bliebe nach dem Neuladen ein toter Eintrag – und
    // offene Änderungen senden (höchstens 3 s warten; was dann noch fehlt, bleibt in der Warteschlange des Stores)
    const reload = async () => {
      closeOverlays({ inspector: true });
      try { await Promise.race([St.flushPending?.(), new Promise(r => setTimeout(r, 3000))]); } catch { /* bleibt in der Warteschlange */ }
      await whenOverlayIdle();
      location.reload();
    };
    out.splice(i >= 0 ? i : out.length, 0, { label: t('Aktualisieren'), icon: 'refresh', ftRefresh: true, onClick: reload });
    return out;
  });
  // Rückkehr in die App: Vorschlag-Zähler auffrischen (höchstens einmal pro Minute)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - suggestAt > 60000) refreshSuggestCount();
  });
  // Ansichten melden Änderungen an Vorschlägen: window.dispatchEvent(new Event('ft:suggestions'))
  addEventListener('ft:suggestions', () => refreshSuggestCount());
  // Sprungmarke „Zum Inhalt“
  $('#skip-link')?.addEventListener('click', e => {
    e.preventDefault();
    $('#view')?.focus();
  });
}

// ---------- Start ----------

/** Nicht angemeldet: Einrichtung (nur ohne Benutzer) oder Anmeldung, in der Demo mit den Zugängen. */
let watchingAuth = false;
async function showLoginOrSetup() {
  // Einladungs-/Reset-Link in denselben Tab eingefügt (nur Hash ändert sich): trotzdem anzeigen
  if (!watchingAuth) {
    watchingAuth = true;
    let onAuthRoute = false;
    window.addEventListener('hashchange', () => {
      const r = authRoute();
      if (r) { onAuthRoute = true; showAuthRoute(r); } else if (onAuthRoute) location.reload();
    });
  }
  let s = {};
  try { s = await St.api('GET', '/api/setup') || {}; } catch { /* dann die Anmeldung */ }
  return s.needed ? showSetup() : showLogin({ demo: s.demo, mail: s.mail !== false });
}

let authShown = false; // Einladungs-/Reset-Seite im angemeldeten Tab geöffnet?
/** Neue Adresse anzeigen (hashchange oder Navigation per replaceState). */
function onRoute() {
  const r = authRoute();
  if (r) { authShown = true; return showAuthRoute(r); }
  // Zurück von der Einladungs-/Reset-Seite (Zurück-Taste, Adresszeile): Seite entfernen, App wieder zeigen
  if (authShown) {
    authShown = false;
    $('#auth')?.remove();
    $('#app').hidden = false;
    $('#view')?.removeAttribute('hidden'); // screen() hatte den Hauptbereich verborgen
  }
  $('#app')?.classList.add('can-back');
  render();
}

async function boot() {
  initA11y();
  await setLang(detectLang());
  try {
    const theme = localStorage.getItem('ft.theme');
    if (theme && theme !== 'auto') document.documentElement.dataset.theme = theme;
  } catch { /* egal */ }
  // Einladungs-/Reset-Links funktionieren ohne (und unabhängig von einer) Anmeldung
  const ar = authRoute();
  if (ar) {
    window.addEventListener('hashchange', () => { if (!authRoute()) location.reload(); });
    return showAuthRoute(ar);
  }
  try {
    if (!(await St.loadMe())) return showLoginOrSetup();
    const ul = S.me?.user?.lang;
    const picked = takeLangPicked(); // vor der Anmeldung gewählt → gilt und wird Kontosprache
    if (picked && picked === getLang()) {
      if (ul !== picked) { S.me.user.lang = picked; St.api('PUT', '/api/me', { lang: picked }).catch(() => {}); }
    } else if (ul && ul !== getLang()) { rememberLang(ul); await setLang(ul); }
    St.restoreCurrent();
    await St.load();
  } catch (e) {
    if (e.status === 401) return showLoginOrSetup();
    $('#boot').innerHTML = `<p class="err">${th('Fehler beim Laden: {msg}', { msg: esc(e.message) })}</p><button type="button" class="btn" data-retry>${esc(t('Erneut versuchen'))}</button>`;
    $('#boot [data-retry]').onclick = () => location.reload();
    return;
  }
  $('#boot')?.remove();
  $('#app').classList.remove('loading');
  $('#tree-name').textContent = S.settings.tree_name || NAME;
  if (S.me?.demo) $('.brand').insertAdjacentHTML('afterend', `<span class="demo-tag" title="${esc(t('Alle Personen sind erfunden.'))}">${esc(t('Demo'))}</span>`);
  renderSidebar();
  refreshPlaceList();
  initSearch();
  initGlobalHandlers();

  $('#btn-back').onclick = () => history.back();
  $('#btn-fwd').onclick = () => history.forward();
  $('#btn-new-person').onclick = newPersonDialog;
  $('#btn-new-person').hidden = !St.can('add');
  $('#btn-inspector').onclick = () => {
    // „Fertig“ mit einem Datum, das es nicht gibt: erst einmal anhalten und ins Feld springen
    if (inspectorOpen && $('#app').classList.contains('with-inspector') && holdForDate($('#inspector'))) return;
    inspectorOpen = !inspectorOpen;
    // „Fertig“, obwohl etwas nicht gespeichert ist: sichtbar melden (die Statuszeile der Leiste ist dann zu)
    if (!inspectorOpen && St.failedCount() > 0) {
      toast(t('Nicht gespeichert – wird automatisch nachgesendet, sobald die Verbindung wieder da ist.'), 'error', 8000,
        { action: t('Erneut versuchen'), onAction: () => St.flushPending() });
    }
    // Auf dem Handy ist die Leiste ein Vollbild-Fenster – das soll die Vorliebe am großen Bildschirm nicht ändern
    if (!narrowMq.matches) try { localStorage.setItem('ft.inspector', inspectorOpen ? '1' : '0'); } catch { /* egal */ }
    $('#app').classList.remove('menu-open');
    updateMenuButton();
    updateInspector();
  };
  $('#btn-sidebar').onclick = () => {
    $('#app').classList.toggle(narrowMq.matches ? 'menu-open' : 'no-sidebar');
    updateMenuButton();
    syncPhoneOverlays();
  };
  $('#backdrop').onclick = () => closeOverlays({ inspector: true });
  // Menüpunkt der gerade offenen Ansicht: kein hashchange – Schublade trotzdem schließen
  $('#sidebar').addEventListener('click', e => { if (e.target.closest('a[href]')) closeOverlays(); });
  addEventListener('keydown', e => { if (e.key === 'Escape' && $('#app')?.classList.contains('menu-open')) closeOverlays(); });
  updateMenuButton();
  // Karte von unten im Baum: sichtbar/verborgen bzw. beim Neuzeichnen ersetzt → Überlagerung an-/abmelden
  new MutationObserver(syncTreeSheet).observe($('#view'), { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden'] });

  St.on('change', info => {
    $('#tree-name').textContent = S.settings.tree_name || NAME;
    const cnt = $('.sb-count'); if (cnt) cnt.textContent = S.data.persons.length;
    renderSidebarFoot();
    if (info.entity === 'places' || info.entity === 'batch') refreshPlaceList();
    if (!info.silent) rerenderActive(info);
    if (info.source !== 'inspector') updateInspector({ force: false });
  });
  St.on('select', () => updateInspector());
  // Mehrere parallele Anfragen können gleichzeitig 401 liefern – Anmeldeseite nur einmal zeigen
  St.on('auth-required', () => { if (!$('#f-login')) showLogin({ message: t('Deine Sitzung ist abgelaufen – bitte erneut anmelden.'), type: 'info', mail: S.me?.mail !== false }); });
  St.on('me-changed', () => {
    renderUserMenu($('#sb-user'));
    renderSidebarFoot();
    if (active.name === 'settings' || active.name === 'home') rerenderActive({ entity: 'me', op: 'update' });
  });

  // Offline-Datei: Sprache gewechselt (lang-ui.js) – dort wird nicht neu geladen
  St.on('lang', () => { renderSidebar(); $('#global-search').placeholder = searchPlaceholder(); updateMenuButton(); render(); });

  window.addEventListener('hashchange', () => {
    if (consumeIgnoredHash()) return; // Rücksprung nach dem Schließen einer Überlagerung – nichts neu zeichnen
    onRoute();
  });
  if (!location.hash) location.hash = '#/home';
  else render();
  announceRelease();
  refreshSuggestCount();
  setTimeout(preloadViews, 2500);
}

/** Nach einem Update einmal kurz zeigen, was neu ist (Erstbesuch: nur der Punkt bei „Neuigkeiten“). */
function announceRelease() {
  const rel = freshRelease();
  if (!rel || location.hash.startsWith('#/news')) return;
  // Nur Neues für Administratoren: bei allen anderen weder Meldung noch Punkt, auch der Titel geht sie nichts an
  if (!changelogFor(getLang(), { admin: St.can('admin') }).some(v => v.version === rel.version)) return markNewsSeen();
  const title = rel.title[getLang()] || rel.title.de;
  toast(t('Neu in Version {v}: {title}', { v: rel.version.replace(/\.0$/, ''), title }), 'info', 9000, { action: t('Ansehen'), onAction: () => go('#/news') });
}

// Für Ansichten, die global navigieren wollen
window.FT = { go, openPerson, editPerson, newPersonDialog, store: St, modal, renderSidebar, refreshSuggestions: () => refreshSuggestCount() };

boot();
