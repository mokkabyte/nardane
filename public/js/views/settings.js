// Import/Export (GEDCOM, Sicherung), Backups, Stammbaum-Einstellungen, Etiketten, Darstellung, Benachrichtigungen.
// Mitglieder sehen eine schlanke Variante: Profil, „Deine Rechte“, Benachrichtigungen, Darstellung und ggf. Export.
import * as St from '../store.js';
import { S } from '../store.js';
import { $, $$, esc, icon, toast, errorToast, confirmDialog, modal, pickPerson, personCard, debounce, fmtDateTime, relTime, mailNotice } from '../ui.js';
import { saveError, syncFields } from '../inspector.js';
import { roleLabel, initialsOf, logout, logoutOthersDialog, passwordDialog, profileDialog, canWrite } from '../auth.js';
import { calendarDialog } from '../calendar-ui.js';
import { t, th, tn, N_, LANGS, getLang, fmtNum } from '../i18n.js';
import { switchLanguage } from '../lang-ui.js';
import { offlineDialog } from '../offline/erstellen.js';
import { KENNUNG } from '../marke.js';
import { SICHERUNGEN } from '../altbestand.js';

// Farbvorschläge für Etiketten aus der Kilim-Palette (Wein, Ziegel, Terrakotta, Ocker, Oliv, Petrol, Pflaume, Graubraun)
const LABEL_COLORS = ['#8c1d2e', '#b3221a', '#b0452a', '#94600c', '#5e6b2a', '#255a64', '#7d4776', '#6a5950'];

let shownStart = null; // Hauptperson, die die Ansicht gerade zeigt
/** Fettdruck innerhalb übersetzter Sätze: th('… {b}Text{_b} …', B) */
const B = { b: '<b>', _b: '</b>' };

function theme() { try { return localStorage.getItem('ft.theme') || 'auto'; } catch { return 'auto'; } }
export function applyTheme(mode = theme()) {
  if (mode === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = mode;
}

const THEMES = [['auto', N_('Automatisch')], ['light', N_('Hell')], ['dark', N_('Dunkel')]];
const themeSeg = () => `<div class="seg" id="st-theme">${THEMES.map(([k, l]) => `<button data-t="${k}" class="${theme() === k ? 'on' : ''}">${esc(t(l))}</button>`).join('')}</div>`;
function bindTheme(el) {
  $('#st-theme', el).addEventListener('click', e => {
    const b = e.target.closest('[data-t]');
    if (!b) return;
    try { localStorage.setItem('ft.theme', b.dataset.t); } catch { /* egal */ }
    applyTheme(b.dataset.t);
    el.querySelectorAll('#st-theme button').forEach(x => x.classList.toggle('on', x === b));
  });
}
/** Sprachwahl (für alle Benutzer): Sprachnamen stehen immer in der eigenen Sprache. */
const langSeg = () => `<div class="seg" id="st-lang" role="group" aria-label="${esc(t('Sprache'))}">${LANGS.map(l => `<button type="button" data-lang="${l.id}" lang="${l.id}" class="${getLang() === l.id ? 'on' : ''}">${esc(l.name)}</button>`).join('')}</div>`;
function bindLang(el) {
  $('#st-lang', el)?.addEventListener('click', e => {
    const b = e.target.closest('[data-lang]');
    if (!b || b.dataset.lang === getLang()) return;
    el.querySelectorAll('#st-lang button').forEach(x => x.classList.toggle('on', x === b));
    switchLanguage(b.dataset.lang);
  });
}
const appearanceFields = () => `<div class="field"><span>${esc(t('Sprache'))}</span>${langSeg()}</div>
        <div class="field"><span>${esc(t('Erscheinungsbild'))}</span>${themeSeg()}</div>`;

const fmt1 = n => fmtNum(n, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fmtSize = n => (n == null ? '' : n >= 1e9 ? `${fmt1(n / 1e9)} GB` : n >= 1e6 ? `${fmt1(n / 1e6)} MB` : `${fmtNum(Math.max(1, Math.round(n / 1e3)))} KB`);
const countsPanel = () => `<div class="panel panel-pad">
  <h3>${esc(t('Datenbestand'))}</h3>
  ${[[t('Personen'), S.data.persons.length], [t('Familien'), S.data.families.length], [t('Ereignisse & Fakten'), S.data.events.length], [t('Orte'), S.data.places.length], [t('Weitere Namen'), S.data.names.length], [t('Medien'), S.data.media.length], [t('Quellen'), S.data.sources.length], [t('Quellenangaben'), S.data.citations.length], [t('To-Dos'), S.data.todos.length]]
    .map(([k, v]) => `<div class="rel-row"><span>${esc(k)}</span><span class="rel-role">${esc(fmtNum(v))}</span></div>`).join('')}
</div>`;
/** GEDCOM-Export-Link mit Optionen (private Personen, Lebende). */
const gedHref = (priv, living) => {
  const q = new URLSearchParams();
  if (!priv) q.set('private', '0');
  if (!living) q.set('living', '0');
  return `/api/export/gedcom${q.size ? '?' + q : ''}`;
};

/** Hinweis neben dem GEDCOM-Export: wie viele private Personen in der Datei fehlen (leer, wenn es keine gibt). */
function privateHint(note = '') {
  const n = S.data.persons.filter(p => p.is_private).length;
  return n ? `${tn(n, '{n} private Person fehlt in der GEDCOM-Datei.', '{n} private Personen fehlen in der GEDCOM-Datei.', { n: fmtNum(n) })}${note ? ` ${note}` : ''}` : '';
}

// ---------- Kalender ----------

const calendarPanel = () => `<div class="panel panel-pad">
  <h3>${icon('events', 15)} ${esc(t('Geburtstage im Kalender'))}</h3>
  <p class="muted small">${esc(t('Geburtstage und Hochzeitstage aus dem Stammbaum in den Kalender auf deinem Handy oder Computer übernehmen. Spätere Änderungen kommen erst mit einem neuen Download dazu.'))}</p>
  <div class="btn-row"><button class="btn" id="st-cal">${icon('download', 14)} ${esc(t('In den Kalender übernehmen'))}</button></div>
</div>`;
const bindCalendar = el => { $('#st-cal', el).onclick = () => calendarDialog().catch(errorToast); };

// ---------- Offline-Datei (Recht „Export“) ----------

const offlinePanel = () => (St.can('export') ? `<div class="panel panel-pad">
  <h3>${icon('archive', 15)} ${esc(t('Ohne Internet ansehen'))}</h3>
  <p class="muted small">${esc(t('Speichert den Stammbaum als eine einzige Datei für Windows, Mac und Linux. Doppelklick, Passwort eingeben, fertig: Du siehst alles wie hier, kannst aber nichts ändern.'))}</p>
  <div class="btn-row"><button class="btn" id="st-offline">${icon('download', 14)} ${esc(t('Offline-Datei erstellen'))}</button></div>
</div>` : '');
const bindOffline = el => { const b = $('#st-offline', el); if (b) b.onclick = offlineDialog; };

// ---------- Benachrichtigungen (Familienbrief; Admins: Hauptschalter, Zusammenfassung, Vorschau) ----------

const notifyPanel = () => `<div class="panel panel-pad">
  <h3>${icon('mail', 15)} ${esc(t('Benachrichtigungen'))}</h3>
  <div id="st-notify"><p class="muted small">${esc(t('Wird geladen …'))}</p></div>
</div>`;

async function loadNotify(el) {
  const box = $('#st-notify', el);
  if (!box) return;
  const admin = St.can('admin');
  let prefs, cfg = null, trouble = null;
  try {
    prefs = await St.api('GET', '/api/notify/prefs');
    if (admin) [cfg, { trouble }] = await Promise.all([St.api('GET', '/api/notify/config'), St.api('GET', '/api/mail')]);
  } catch (e) {
    if (box.isConnected) box.innerHTML = `<p class="muted small">${esc(e.status === 404 ? t('Benachrichtigungen per E-Mail gibt es auf diesem Server noch nicht.') : e.message)}</p>`;
    return;
  }
  if (!box.isConnected) return;
  const on = prefs.digest !== 'off';
  const segBtn = (v, label, pressed) => `<button type="button" data-v="${v}" class="${pressed ? 'on' : ''}" aria-pressed="${pressed}">${esc(label)}</button>`;
  const checkRow = (id, checked, label, help) => `<label class="check st-check"><input type="checkbox" id="${id}" ${checked ? 'checked' : ''} aria-describedby="${id}-h"> ${esc(label)}</label>
    <p class="muted small st-help" id="${id}-h">${esc(help)}</p>`;
  box.innerHTML = `
    <div class="field"><span id="st-digest-l">${esc(t('Familienbrief per E-Mail'))}</span>
      <div class="seg" id="st-digest" role="group" aria-labelledby="st-digest-l">${segBtn('monthly', t('Monatlich'), on)}${segBtn('off', t('Aus'), !on)}</div></div>
    <p class="muted small">${esc(t('Einmal im Monat: kommende Geburtstage, Hochzeits- und Gedenktage und was neu im Stammbaum ist – nur aus dem Bereich, den du sehen darfst.'))}</p>
    ${prefs.enabled ? '' : `<p class="st-note small">${esc(admin
      ? t('Der Versand ist unten noch ausgeschaltet – deine Wahl gilt, sobald du ihn einschaltest.')
      : t('Der Familienbrief ist noch nicht gestartet – deine Wahl gilt, sobald der Administrator ihn einschaltet.'))}</p>`}
    ${admin ? `<div class="st-admin-notify">
      <h4>${esc(t('Für Administratoren'))}</h4>
      <div id="st-mail">${mailNotice(trouble)}</div>
      ${cfg.mail ? '' : `<p class="st-note bad small">${esc(t('Für den E-Mail-Versand ist auf dem Server nichts eingerichtet.'))}</p>`}
      ${cfg.app_url ? '' : `<p class="st-note bad small">${esc(t('Ohne feste Adresse der App (APP_URL) gehen keine Familienbriefe und Zusammenfassungen hinaus.'))}</p>`}
      ${checkRow('st-digest-on', cfg.digest_enabled, t('Familienbrief an alle versenden'), t('Am 1. jedes Monats ab 9 Uhr an alle aktiven Konten, die ihn nicht abbestellt haben – nur, wenn es etwas zu berichten gibt.'))}
      ${checkRow('st-admin-daily', !!prefs.admin_daily, t('Tageszusammenfassung an mich'), t('Täglich ab 19 Uhr, wenn andere etwas geändert haben – mit Link zu den Änderungen.'))}
      ${checkRow('st-suggest-mail', cfg.suggest_mail, t('E-Mail bei neuen Vorschlägen – für alle Administratoren'), t('Höchstens eine Mail pro Stunde an jeden Administrator. Gilt für alle: ausgeschaltet bekommt kein Administrator mehr eine Mail.'))}
      <div class="btn-row"><button class="btn small" type="button" id="st-preview" ${cfg.mail ? '' : 'disabled'}>${icon('mail', 13)} ${esc(t('Vorschau an mich senden'))}</button>
        <button class="btn small" type="button" id="st-testmail" ${cfg.mail ? '' : 'disabled'}>${icon('mail', 13)} ${esc(t('Testmail an mich'))}</button></div>
      <p class="st-note small" id="st-testmail-out" role="status" hidden></p>
    </div>` : ''}`;

  $('#st-digest', box).addEventListener('click', async e => {
    const b = e.target.closest('[data-v]');
    if (!b || b.classList.contains('on')) return;
    try {
      await St.api('PUT', '/api/notify/prefs', { digest: b.dataset.v });
      box.querySelectorAll('#st-digest button').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
      toast(b.dataset.v === 'off' ? t('Familienbrief abbestellt') : t('Familienbrief bestellt'), 'ok');
    } catch (err) { errorToast(err); }
  });
  if (!admin) return;
  const bindCheck = (id, save) => {
    const c = $(`#${id}`, box);
    c.onchange = async () => {
      c.disabled = true;
      try { await save(c.checked); toast(t('Gespeichert'), 'ok'); } catch (err) { c.checked = !c.checked; errorToast(err); } finally { c.disabled = false; }
    };
  };
  bindCheck('st-digest-on', v => St.api('PUT', '/api/notify/config', { digest_enabled: v }).then(() => loadNotify(el)));
  bindCheck('st-suggest-mail', v => St.api('PUT', '/api/notify/config', { suggest_mail: v }));
  bindCheck('st-admin-daily', v => St.api('PUT', '/api/notify/prefs', { admin_daily: v }));
  $('#st-preview', box).onclick = async e => {
    const b = e.currentTarget;
    b.disabled = true;
    try {
      const r = await St.api('POST', '/api/notify/preview');
      toast(r?.sent ? t('Vorschau an {email} gesendet', { email: r.to || S.me?.user?.email || '' }) : t('Im Moment gäbe es nichts zu berichten – es würde kein Brief verschickt.'), r?.sent ? 'ok' : 'info', 6000);
    } catch (err) { errorToast(err); } finally { if (b.isConnected) b.disabled = false; }
  };
  $('#st-testmail', box).onclick = async e => {
    const b = e.currentTarget, out = $('#st-testmail-out', box);
    const say = (text, bad = false) => { out.hidden = false; out.classList.toggle('bad', bad); out.textContent = text; };
    b.disabled = true;
    say(t('Wird gesendet …'));
    try {
      const r = await St.api('POST', '/api/mail/test');
      say(r.sent ? t('Testmail an {email} verschickt. Ist sie in ein paar Minuten nicht da, sieh auch im Spam-Ordner nach.', { email: r.to })
        : `${t('Die Testmail ging nicht hinaus.')} ${r.text} ${r.advice}`, !r.sent);
      $('#st-mail', box).innerHTML = mailNotice(r.trouble);
    } catch (err) { say(err.message, true); } finally { b.disabled = false; }
  };
}

// ---------- „Deine Rechte“ (Mitglieder) ----------

function rightsPanel() {
  const perms = S.me?.perms || {};
  const caps = S.me?.user?.caps || {};
  const role = S.me?.user?.role;
  const add = St.can('add'), upload = St.can('upload');
  const editAll = !!caps.edit || (caps.edit === undefined && role === 'editor');
  // Haushalt nur, wenn die Rolle ihn hat – „Eigenen Haushalt bearbeiten“ gilt nur zusammen mit „Ergänzen“
  // (ohne user.caps: ob die Regel wirkt, steht in perms.household)
  const household = 'household' in caps ? !!caps.household && !!(caps.add ?? add) : !!perms.household;
  const n = S.data.persons.length;
  // Die Texte sagen „ja“ bzw. „nicht freigegeben“ selbst – kein zusätzliches „Ja:“ für Bildschirmleser
  const row = (ok, text) => `<li class="${ok ? 'yes' : 'no'}"><span class="rt-mark" aria-hidden="true">${ok ? '✓' : '✗'}</span><span>${esc(text)}</span></li>`;
  const change = editAll ? t('Ändern: alle Personen in deinem Bereich.')
    : add ? (household
      ? t('Ändern: dich selbst, deinen Haushalt (Ehepartner und gemeinsame Kinder) und alles, was du selbst angelegt hast.')
      : t('Ändern: dich selbst und alles, was du selbst angelegt hast.'))
      : t('Ändern: nicht freigegeben – du kannst aber Korrekturen vorschlagen.');
  return `<div class="panel panel-pad st-rights">
    <h3>${icon('shield', 15)} ${esc(t('Deine Rechte'))}</h3>
    <ul class="rights-list">
      ${row(true, tn(n, 'Ansehen: {n} Person im Stammbaum.', 'Ansehen: {n} Personen im Stammbaum.', { n: fmtNum(n) }))}
      ${row(add, add ? t('Ergänzen: neue Personen, Ereignisse und Angaben hinzufügen.') : t('Ergänzen: nicht freigegeben.'))}
      ${row(upload, !upload ? t('Fotos hochladen: nicht freigegeben – du kannst sie aber mit „Foto schicken“ an einen Administrator senden.') : editAll ? t('Fotos hochladen: ja.')
    : t('Fotos hochladen: ja – zu Personen, die du ändern darfst, und zu verstorbenen Vorfahren. Alle anderen Fotos kannst du mit „Foto schicken“ an einen Administrator senden.'))}
      ${row(editAll || add, change)}
    </ul>
    <p class="muted small">${esc(t('Etwas stimmt nicht oder du brauchst mehr Rechte? Ansprechpartner sind die Administratoren – Korrekturen kannst du auch direkt an der Person vorschlagen.'))}</p>
  </div>`;
}

// ---------- Mitglieder: Profil, Darstellung, ggf. Export ----------

function renderMember(el) {
  const u = S.me?.user || {};
  const me = St.person(u.person_id);
  el.innerHTML = `<div class="page">
    <div class="settings-grid">
      <div class="panel panel-pad">
        <h3>${esc(t('Profil'))}</h3>
        <div class="profile-head"><span class="user-ava big">${esc(initialsOf(u.name || u.email))}</span>
          <div><b>${esc(u.name || '')}</b><div class="muted small">${esc(u.email || '')}</div><span class="chip role-${esc(u.role)}">${esc(roleLabel(u))}</span>
          ${canWrite() ? '' : ` <span class="chip">${icon('eye', 11)} ${esc(t('Nur lesen'))}</span>`}</div></div>
        <div class="field"><span>${esc(t('Das bin ich'))}</span>${me ? personCard(me, { size: 's' }) : `<p class="muted small">${esc(t('Noch nicht mit einer Person verknüpft – das kann der Administrator einrichten.'))}</p>`}</div>
        <div class="btn-row"><button class="btn small" id="st-profile">${icon('edit', 13)} ${esc(t('Profil bearbeiten'))}</button><button class="btn small" id="st-pw">${icon('key', 13)} ${esc(t('Passwort ändern'))}</button><button class="btn small" id="st-others">${icon('shield', 13)} ${esc(t('Andere Geräte abmelden'))}</button><button class="btn small" id="st-logout">${icon('logout', 13)} ${esc(t('Abmelden'))}</button></div>
      </div>
      ${rightsPanel()}
      ${calendarPanel()}
      ${notifyPanel()}
      <div class="panel panel-pad">
        <h3>${icon('eye', 15)} ${esc(t('Was die App sich merkt'))}</h3>
        <p class="muted small">${esc(t('90 Tage lang: wann sich jemand anmeldet und wann jemand Daten herunterlädt, mit der Internetadresse des Geräts. So fallen fremde Zugriffe auf. Sehen können das nur die Administratoren.'))}</p>
        <p class="muted small">${esc(t('Lässt ein Administrator ein KI-Programm im Stammbaum nachsehen, steht auch jeder dieser Zugriffe darin. Notizen und als privat markierte Personen bekommt es nie zu sehen.'))}</p>
      </div>
      <div class="panel panel-pad">
        <h3>${esc(t('Darstellung'))}</h3>
        ${appearanceFields()}
      </div>
      ${St.can('export') ? `<div class="panel panel-pad">
        <h3>${icon('download', 15)} ${esc(t('Exportieren'))}</h3>
        <p class="muted small">${esc(t('Lädt alle Personen, die du hier siehst, als GEDCOM-Datei herunter – zum Öffnen in anderen Stammbaum-Programmen.'))}</p>
        <label class="check"><input type="checkbox" id="st-ged-living" checked> ${esc(t('Lebende Personen einbeziehen'))}</label>
        ${privateHint() ? `<p class="muted small">${esc(privateHint())}</p>` : ''}
        <div class="btn-row" style="margin-top:10px"><a class="btn" id="st-ged" href="${gedHref(false, true)}">GEDCOM (.ged)</a></div>
      </div>` : ''}
      ${offlinePanel()}
      ${countsPanel()}
    </div>
  </div>`;
  bindTheme(el);
  bindLang(el);
  loadNotify(el);
  $('#st-pw', el).onclick = passwordDialog;
  $('#st-profile', el).onclick = profileDialog;
  $('#st-logout', el).onclick = logout;
  $('#st-others', el).onclick = logoutOthersDialog;
  bindCalendar(el);
  bindOffline(el);
  $('.pcard[data-pid]', el)?.addEventListener('click', e => window.FT.openPerson(e.currentTarget.dataset.pid, { view: 'family' }));
  const lv = $('#st-ged-living', el);
  if (lv) lv.onchange = () => { $('#st-ged', el).href = gedHref(false, lv.checked); };
}

// ---------- Backups (Admin) ----------

const H = 3600e3;
const ageOf = ts => Date.now() - Date.parse(ts);
const whenText = ts => `${fmtDateTime(ts)} (${relTime(ts)})`;
/**
 * Zustand der Sicherungen (status aus /api/backups: { last_at, ok, error, verified, skipped, offsite_at, missing_files, missing_new }).
 * Rot: letzte Sicherung fehlgeschlagen oder älter als 36 h (ohne geprüften, unveränderten Stand), externe Kopie älter als 2 Tage.
 */
function backupStatus(st) {
  if (!st || typeof st !== 'object') return '';
  const line = (cls, text) => `<p class="bk-status ${cls}">${icon(cls === 'ok' ? 'check' : 'archive', 13)} <span>${esc(text)}</span></p>`;
  const out = [];
  const maxAge = (Number(st.max_age_h) > 0 ? Number(st.max_age_h) : 36) * H;
  const skippedAt = typeof st.skipped === 'string' && !Number.isNaN(Date.parse(st.skipped)) ? st.skipped : null;
  if (st.ok === false) out.push(line('bad', st.error ? t('Letzte Sicherung fehlgeschlagen: {error}', { error: st.error }) : t('Letzte Sicherung fehlgeschlagen.')));
  if (st.last_at) {
    // Unveränderter Stand wird nicht erneut gesichert – dann zählt die letzte Prüfung
    const fresh = Math.min(ageOf(st.last_at), skippedAt ? ageOf(skippedAt) : Infinity) < maxAge;
    const text = st.verified ? t('Letzte Sicherung {when} · geprüft ✓', { when: whenText(st.last_at) }) : t('Letzte Sicherung {when}', { when: whenText(st.last_at) });
    out.push(line(fresh && st.ok !== false ? 'ok' : 'bad', text));
    if (st.skipped) out.push(`<p class="muted small">${esc(t('Seitdem nichts geändert – unveränderte Stände werden nicht doppelt gesichert.'))}</p>`);
  } else if (st.ok !== false) out.push(line('bad', t('Noch keine Sicherung vorhanden.')));
  // Datei fehlt auf dem Server: neu aufgetreten rot, bekannter Altbestand nur als Hinweis
  if (st.missing_files > 0) {
    const text = tn(st.missing_files, '{n} Foto oder Dokument fehlt auf dem Server und damit auch in der Sicherung.', '{n} Fotos oder Dokumente fehlen auf dem Server und damit auch in der Sicherung.');
    out.push(st.missing_new > 0 ? line('bad', text) : `<p class="muted small">${esc(text)}</p>`);
  }
  if (st.nightly === false) out.push(line('warn', t('Die nächtliche Sicherung ist auf diesem Server abgeschaltet.')));
  if ('offsite_at' in st) {
    out.push(st.offsite_at
      ? line(ageOf(st.offsite_at) < 48 * H ? 'ok' : 'bad', t('Letzte externe Kopie {when}', { when: whenText(st.offsite_at) }))
      : line('warn', t('Noch keine externe Kopie – alle Sicherungen liegen auf demselben Server.')));
  }
  return out.join('');
}

async function loadBackups(el) {
  const box = $('#st-backups', el);
  if (!box) return;
  let list;
  try {
    const r = await St.api('GET', '/api/backups');
    list = Array.isArray(r) ? r : r?.backups || [];
    const sb = $('#st-bk-status', el);
    if (sb) sb.innerHTML = Array.isArray(r) ? '' : backupStatus(r?.status);
    if (sb?.innerHTML && !list.length) { if (box.isConnected) box.innerHTML = ''; return; } // „Noch keine Sicherung“ steht schon oben
  } catch (e) {
    if (box.isConnected) box.innerHTML = `<p class="muted small">${esc(e.status === 404 ? t('Backups werden von diesem Server nicht unterstützt.') : e.message)}</p>`;
    return;
  }
  if (!box.isConnected) return;
  const when = b => b.created_at || b.mtime || b.date || b.time || null;
  list.sort((a, b) => String(when(b) || b.name).localeCompare(String(when(a) || a.name)));
  const older = list.length - 30;
  box.innerHTML = list.length ? `<table class="backup-list">${list.slice(0, 30).map(b => {
    const ts = when(b);
    const dbOnly = b.type === 'db';
    const chip = (text, cls = '') => (text ? `<span class="chip bk-tag${cls}">${esc(text)}</span>` : '');
    const chips = chip(backupKind(b)) + chip(backupLabel(b.label)) + (dbOnly ? chip(t('nur Datenbank'), ' bk-db') : '');
    const dl = dbOnly ? t('Herunterladen (nur Datenbank, ohne Fotos)') : t('Herunterladen (Datenbank + Fotos)');
    // Ältere Zeitpunkte nennt relTime als Datum – das steht schon in der ersten Zeile
    const rel = ts ? relTime(ts) : '';
    const relShown = rel && !fmtDateTime(ts).includes(rel) ? `<small class="muted">${esc(rel)}</small>` : '';
    return `<tr><td><b title="${esc(b.name)}">${ts ? esc(fmtDateTime(ts)) : esc(b.name)}</b>${relShown || chips ? `<span class="bk-meta">${relShown}${chips}</span>` : ''}</td>
      <td class="muted small nowrap">${esc(fmtSize(b.size))}</td>
      <td><a class="btn small" href="/api/backups/${encodeURIComponent(b.name)}" data-confirm title="${esc(dl)}" aria-label="${esc(dl)}">${icon('download', 13)}</a></td></tr>`;
  }).join('')}</table>${older > 0 ? `<p class="muted small">${esc(tn(older, '… und {n} ältere', '… und {n} ältere'))}</p>` : ''}`
    : `<p class="muted small">${esc(t('Noch keine Sicherung vorhanden.'))}</p>`;
}

// Anlass einer Sicherung (Teil des Dateinamens, z. B. „…-vor-ersetzen.tar.gz“) – übersetzt beim Anzeigen
const BACKUP_LABELS = { ersetzen: N_('vor dem Ersetzen'), replace: N_('vor dem Ersetzen'), import: N_('vor einem Import'), deploy: N_('vor einem Update'), update: N_('vor einem Update') }; // i18n-ignore (Schlüssel = Kennung im Dateinamen nach „vor-“ oder „before-“)
const anlass = l => BACKUP_LABELS[/^(?:vor|before)-(.+)$/.exec(l)?.[1]];
const backupLabel = l => (!l ? '' : anlass(l) ? t(anlass(l)) : SICHERUNGEN[l]?.[getLang()] || String(l));
/**
 * „manuell“/„automatisch“ nur, wenn der Server es ausdrücklich meldet (kind). Ohne Angabe nichts – unbeschriftete Archive
 * können aus der Nacht oder von „Jetzt sichern“ stammen; type ('archive' | 'db') ist die Art der Datei, nicht der Anlass.
 */
const backupKind = b => (b.kind === 'manual' ? t('manuell') : b.kind === 'nightly' || b.kind === 'auto' || b.kind === 'automatic' ? t('automatisch') : '');

/** Personen in einer GEDCOM-Datei (Datensätze „0 @…@ INDI“). */
function countGedPersons(buf) {
  const text = new TextDecoder('utf-8', { fatal: false }).decode(buf);
  return (text.match(/^[ \t]*0[ \t]+@[^@\s]+@[ \t]+INDI\b/gm) || []).length;
}

/** Rückfrage vor einem Import: Fenster mit Abbrechen/ok → true, wenn bestätigt. */
function askImport({ title, ok, danger = false, html }) {
  const body = document.createElement('div');
  body.className = 'st-replace';
  body.innerHTML = html;
  return new Promise(resolve => {
    let done = false;
    modal({
      title, body, width: 440,
      buttons: [
        { label: t('Abbrechen'), onClick: () => { done = true; resolve(false); } },
        { label: ok, primary: !danger, danger, onClick: () => { done = true; resolve(true); } },
      ],
      onClose: () => { if (!done) resolve(false); },
    });
  });
}

/**
 * Rückfrage vor dem Hinzufügen. info = Antwort von ?dry=1: persons_new = Personen in der Datei, known = davon vermutlich
 * schon vorhanden. Ab einem Fünftel bekannter Personen (eigene oder alte Exportdatei) deutliche Warnung.
 */
function confirmAppend({ persons_new: n, known = 0 }, file) {
  const same = known > 0 && known * 5 >= n;
  return askImport({
    title: t('GEDCOM hinzufügen'), ok: same ? t('Trotzdem hinzufügen') : t('Hinzufügen'), danger: same,
    html: `<p class="st-replace-n">${esc(tn(n, '{n} Person aus „{file}“ wird zusätzlich angelegt.', '{n} Personen aus „{file}“ werden zusätzlich angelegt.', { n: fmtNum(n), file }))}</p>
    ${known ? `<p class="st-note ${same ? 'bad' : 'warn'}">${esc(tn(known, '{n} davon steht nach Name und Geburtsdatum vermutlich schon im Stammbaum und wäre danach doppelt.', '{n} davon stehen nach Name und Geburtsdatum vermutlich schon im Stammbaum und wären danach doppelt.', { n: fmtNum(known) }))}</p>` : ''}
    <p>${esc(t('Vorhandene Personen werden nicht abgeglichen. Ein Import lässt sich nicht mit „Rückgängig“ zurücknehmen – der Server legt vorher eine Sicherung an.'))}</p>
    ${n === 0 ? `<p class="st-note bad small">${esc(t('In der Datei wurden keine Personen gefunden.'))}</p>` : ''}`,
  });
}

/** Rückfrage vor dem Ersetzen: „{n} Personen werden durch {m} ersetzt“ + was verloren geht. */
function confirmReplace(now, incoming, file, extra = '', { title = t('Stammbaum ersetzen'), ok = t('Ersetzen') } = {}) {
  return askImport({
    title, ok, danger: true,
    html: `<p class="st-replace-n">${esc(tn(now, '{n} Person wird durch {m} aus „{file}“ ersetzt.', '{n} Personen werden durch {m} aus „{file}“ ersetzt.', { n: fmtNum(now), m: fmtNum(incoming), file }))}</p>
    <p>${esc(t('Alles, was seitdem im Web-Stammbaum eingetragen wurde, wird überschrieben. Der Server legt vorher eine Sicherung an.'))}</p>
    ${extra ? `<p class="muted small">${esc(extra)}</p>` : ''}
    ${incoming === 0 ? `<p class="st-note bad small">${esc(t('In der Datei wurden keine Personen gefunden.'))}</p>` : ''}`,
  });
}

/** Nach einem Import: Name der Sicherung, die der Server vorher angelegt hat (Antwortfeld backup). */
function backupToast(r) {
  const name = typeof r?.backup === 'string' ? r.backup : r?.backup?.name;
  if (name) toast(t('Vorher gesichert als „{name}“', { name }), 'ok', 12000);
}

/** Sieht der Stammbaumname wie ein Dateiname aus (z. B. „MeinStammbaum“, „stammbaum.ged“)? */
function looksLikeFile(name) {
  const s = String(name || '').trim().slice(0, 200);
  if (!s) return false;
  return /\.(ged|gedcom|json|db|sqlite|zip)$/i.test(s) || /_/.test(s) || /^[A-Za-zÀ-ž0-9]*[a-zà-ž][A-Z][A-Za-zÀ-ž0-9]*$/.test(s);
}

async function readFile(accept) {
  return new Promise(resolve => {
    const i = document.createElement('input');
    i.type = 'file';
    i.accept = accept;
    i.onchange = () => resolve(i.files[0] || null);
    i.click();
  });
}

export default {
  title: N_('Import & Einstellungen'),
  inspector: false,
  render(el) {
    if (!St.can('admin')) { shownStart = null; return renderMember(el); }
    // Hauptperson des Stammbaums (nicht die persönliche Startperson des Admins)
    const start = St.person(S.settings.start_person) || S.data.persons[0] || null;
    shownStart = start?.id || null;
    el.innerHTML = `<div class="page">
      <div class="settings-grid">
        <div class="panel panel-pad">
          <h3>${esc(t('Stammbaum'))}</h3>
          <label class="field"><span>${esc(t('Name des Stammbaums'))}</span><input id="st-name" value="${esc(S.settings.tree_name || '')}" placeholder="${esc(t('z. B. Familie Muster'))}" aria-describedby="st-name-hint"></label>
          <p class="st-note warn small" id="st-name-hint" ${looksLikeFile(S.settings.tree_name) ? '' : 'hidden'}>${esc(t('Der Name sieht wie ein Dateiname aus. Er erscheint oben in der App und in E-Mails – verständlicher wäre z. B. „Familie Muster“.'))}</p>
          <div class="field"><span>${esc(t('Hauptperson (Startperson)'))}</span>${start ? personCard(start, { size: 's' }) : `<p class="muted">${esc(t('Keine'))}</p>`}</div>
          <button class="btn small" id="st-start">${icon('user', 13)} ${esc(t('Hauptperson ändern'))}</button>
        </div>

        <div class="panel panel-pad">
          <h3>${esc(t('Darstellung'))}</h3>
          ${appearanceFields()}
          <h3 style="margin-top:16px">${esc(t('Etiketten'))}</h3>
          <datalist id="st-label-colors">${LABEL_COLORS.map(c => `<option value="${c}"></option>`).join('')}</datalist>
          <div class="save-status rec-status" role="status" aria-live="polite"></div>
          <div id="st-labels">${S.data.labels.map(l => `<div class="label-row" data-lid="${esc(l.id)}" data-rec="labels:${esc(l.id)}"><input type="color" value="${esc(l.color)}" data-lf="color" list="st-label-colors"><input value="${esc(l.title)}" data-lf="title"><button class="icon-btn sm" data-ldel title="${esc(t('Löschen'))}">${icon('trash', 14)}</button></div>`).join('')}</div>
          <button class="btn small" id="st-label-add">${icon('plus', 13)} ${esc(t('Etikett'))}</button>
        </div>

        <div class="panel panel-pad">
          <h3>${icon('upload', 15)} ${esc(t('GEDCOM importieren'))}</h3>
          <p class="muted small">${esc(t('GEDCOM (.ged) ist das Standardformat, mit dem Stammbaum-Programme ihre Daten austauschen.'))}</p>
          <div class="btn-row">
            <button class="btn primary" data-ged="append">${esc(t('Hinzufügen'))}</button>
            <button class="btn danger" data-ged="replace">${esc(t('Ersetzen (alles neu)'))}</button>
          </div>
          <p class="muted small" style="margin-top:10px">${th('{b}Der Web-Stammbaum ist die Hauptkopie.{_b} „Ersetzen“ überschreibt alles, was hier eingetragen wurde – vorher legt der Server eine Sicherung an.', B)}</p>
        </div>

        <div class="panel panel-pad">
          <h3>${icon('download', 15)} ${esc(t('Exportieren & Sichern'))}</h3>
          <div class="ged-opts">
            <label class="check"><input type="checkbox" id="st-ged-priv"> ${esc(t('Private Personen einbeziehen'))}</label>
            <label class="check"><input type="checkbox" id="st-ged-living" checked> ${esc(t('Lebende Personen einbeziehen'))}</label>
          </div>
          <p class="st-note warn small" id="st-ged-privhint" ${privateHint() ? '' : 'hidden'}>${esc(privateHint(t('Vollständig, z. B. für einen Umzug: „Private Personen einbeziehen“ ankreuzen.')))}</p>
          <p class="muted small" id="st-ged-hint" hidden>${esc(t('Lebende erscheinen als „Lebende Person“ ohne Daten – gut zum Weitergeben an Forschungsportale.'))}</p>
          <div class="btn-row" style="margin-bottom:10px">
            <a class="btn" id="st-ged" href="${gedHref(false, true)}" data-confirm>GEDCOM (.ged)</a>
          </div>
          <div class="btn-row">
            <a class="btn" href="/api/export/json" data-confirm>${esc(t('Stammbaumdaten (.json)'))}</a>
            <button class="btn danger" id="st-restore">${esc(t('Stammbaumdaten wiederherstellen'))}</button>
          </div>
          <p class="muted small" style="margin-top:10px">${th('Enthält nur die Stammbaumdaten (Personen, Familien, Ereignisse, Orte, Quellen, Medien-Einträge, To-Dos, Etiketten, Einstellungen) – {b}keine{_b} Fotodateien, Benutzer, Rollen, Profile und kein Änderungsprotokoll. Beim Wiederherstellen bleiben diese unverändert. Für eine komplette Sicherung die Backups unten verwenden.', B)}</p>
        </div>

        <div class="panel panel-pad">
          <div class="panel-title-row"><h3>${icon('archive', 15)} ${esc(t('Backups'))}</h3><button class="btn small primary" id="st-backup-now">${icon('archive', 13)} ${esc(t('Jetzt sichern'))}</button></div>
          <div id="st-bk-status"></div>
          <p class="muted small">${th('Jede Nacht automatisch: Datenbank {b}und{_b} Fotos als .tar.gz; aufbewahrt werden 14 tägliche und 8 wöchentliche.', B)}</p>
          <div id="st-backups"><p class="muted small">${esc(t('Wird geladen …'))}</p></div>
          <p class="muted small">${th('Wiederherstellen geht nur auf dem Server bei gestopptem Dienst: {cmd} – der bisherige Stand wird dabei beiseitegelegt, nicht gelöscht.', { cmd: `<code>node --disable-warning=ExperimentalWarning lib/backup.mjs restore data/backups/&lt;${esc(t('Archiv'))}&gt;.tar.gz data</code>` })}</p>
          <p class="muted small">${th('Im Docker-Betrieb (Server): Dienst mit {stop} anhalten, dann {cmd} und mit {start} wieder starten – Einzelheiten in der README.', {
    stop: `<code>docker stop ${KENNUNG}</code>`, start: `<code>docker start ${KENNUNG}</code>`,
    cmd: `<code>docker run --rm --network none --volumes-from ${KENNUNG} $(docker inspect -f '{{.Config.Image}}' ${KENNUNG}) node lib/backup.mjs restore /data/backups/&lt;${esc(t('Archiv'))}&gt;.tar.gz /data</code>`,
  })}</p>
        </div>

        ${offlinePanel()}

        ${calendarPanel()}

        ${notifyPanel()}

        ${countsPanel()}
      </div>
    </div>`;

    const saveName = debounce(v => St.saveSettings({ tree_name: v }).catch(errorToast), 500);
    $('#st-name', el).addEventListener('input', e => {
      $('#st-name-hint', el).hidden = !looksLikeFile(e.target.value);
      saveName(e.target.value);
    });
    // Vom Hinweis auf der Startseite aus: gleich zur Testmail
    loadNotify(el).then(() => { if (location.hash === '#/settings?mail') $('#st-testmail', el)?.scrollIntoView({ block: 'center' }); });
    $('#st-start', el).onclick = async () => {
      const c = await pickPerson({ title: t('Hauptperson wählen'), allowNew: false });
      if (c) { await St.saveSettings({ start_person: c.id }); toast(t('Hauptperson geändert'), 'ok'); }
    };
    bindTheme(el);
    bindLang(el);
    bindCalendar(el);
    bindOffline(el);
    const gedUpd = () => {
      const priv = $('#st-ged-priv', el).checked, living = $('#st-ged-living', el).checked;
      $('#st-ged', el).href = gedHref(priv, living);
      $('#st-ged-hint', el).hidden = living;
      $('#st-ged-privhint', el).hidden = priv || !privateHint();
    };
    $$('.ged-opts input', el).forEach(i => { i.onchange = gedUpd; });
    loadBackups(el);
    $('#st-backup-now', el).onclick = async e => {
      const b = e.currentTarget;
      b.disabled = true;
      const label = b.innerHTML;
      b.textContent = t('Sichere …');
      try {
        const r = await St.api('POST', '/api/backups');
        toast(r?.size ? t('Backup erstellt ({size})', { size: fmtSize(r.size) }) : t('Backup erstellt'), 'ok');
        await loadBackups(el);
      } catch (err) { errorToast(err); } finally { if (b.isConnected) { b.disabled = false; b.innerHTML = label; } }
    };
    syncFields();
    $('#st-labels', el).addEventListener('input', e => {
      const row = e.target.closest('[data-lid]');
      if (!row || !e.target.dataset.lf) return;
      const f = e.target.dataset.lf;
      St.saveField('labels', row.dataset.lid, { [f]: e.target.value }, { delay: 400, source: 'settings', silent: true, base: { [f]: e.target.defaultValue } }).catch(saveError);
    });
    $('#st-labels', el).addEventListener('click', async e => {
      const row = e.target.closest('[data-lid]');
      if (row && e.target.closest('[data-ldel]')) {
        if (await confirmDialog(t('Etikett löschen? Es wird bei allen Personen entfernt.'), { ok: t('Löschen'), danger: true })) await St.remove('labels', row.dataset.lid).catch(errorToast);
      }
    });
    $('#st-label-add', el).onclick = () => St.create('labels', { title: t('Neues Etikett'), color: '#255a64' }).catch(errorToast);

    el.querySelectorAll('[data-ged]').forEach(b => b.onclick = async () => {
      const replace = b.dataset.ged === 'replace';
      const f = await readFile('.ged,.GED,text/plain');
      if (!f) return;
      const buf = await f.arrayBuffer();
      const raw = { raw: true, headers: { 'Content-Type': 'application/octet-stream' } };
      try {
        // Ersetzen: Rückfrage mit beiden Zahlen, gezählt im Browser (INDI-Datensätze). Hinzufügen: Der Server zählt und
        // vergleicht mit dem Bestand (?dry=1 ändert nichts) – sonst verdoppelt die eigene Exportdatei den Stammbaum
        const sure = replace ? await confirmReplace(S.data.persons.length, countGedPersons(buf), f.name)
          : await confirmAppend(await St.api('POST', '/api/import/gedcom?dry=1', buf, raw), f.name);
        if (!sure) return;
        toast(t('Importiere …'));
        const stats = await St.api('POST', `/api/import/gedcom?mode=${replace ? 'replace' : 'append'}`, buf, raw);
        await St.reload();
        St.emit('change', { entity: 'batch', op: 'import' });
        toast(t('Import fertig: {persons} Personen, {families} Familien, {events} Ereignisse', { persons: fmtNum(stats.persons ?? 0), families: fmtNum(stats.families ?? 0), events: fmtNum(stats.events ?? 0) }), 'ok', 6000);
        backupToast(stats);
        // Ersetzen vergibt neue IDs – Freigaben/„Das bin ich“ können ins Leere zeigen
        if (stats.warning) toast(stats.warning, 'error', 15000);
      } catch (e) { errorToast(e); }
    });
    $('#st-restore', el).onclick = async () => {
      const f = await readFile('.json,application/json');
      if (!f) return;
      let data;
      try { data = JSON.parse(await f.text()); } catch { toast(t('Die Datei ist keine gültige Sicherung (.json).'), 'error'); return; }
      const incoming = Array.isArray(data?.persons) ? data.persons.length : 0;
      if (!(await confirmReplace(S.data.persons.length, incoming, f.name, t('Benutzer, Rollen, Profile, Fotodateien und das Änderungsprotokoll bleiben unverändert – Profile, die auf Personen aus einem anderen Stammbaum zeigen, müssen danach neu zugeordnet werden.'), { title: t('Stammbaumdaten wiederherstellen'), ok: t('Wiederherstellen') }))) return;
      try {
        const r = await St.api('POST', '/api/import/json', data);
        await St.reload();
        St.emit('change', { entity: 'batch', op: 'import' });
        toast(t('Stammbaumdaten wiederhergestellt'), 'ok');
        backupToast(r);
        if (r?.warning) toast(r.warning, 'error', 15000);
      } catch (e) { errorToast(e); }
    };
  },
  // Gespeicherter Stammbaum-Name: nicht neu zeichnen (das Eingabefeld zeigt ihn schon, Fokus bleibt);
  // neu zeichnen nur, wenn sich die angezeigte Hauptperson geändert hat
  onChange: info => !!info.silent || (info.entity === 'settings' && ((St.person(S.settings.start_person) || S.data.persons[0])?.id || null) === shownStart),
};
