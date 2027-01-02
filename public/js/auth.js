// Anmeldung & Konto: Login, „Passwort vergessen“, Anmeldelink per E-Mail, Einrichtung, Einladung annehmen,
// Passwort zurücksetzen, Benutzermenü unten in der Seitenleiste (Profil, Passwort ändern, Abmelden).
import * as St from './store.js';
import { S } from './store.js';
import { $, esc, icon, toast, errorToast, modal, confirmDialog, popupMenu, pickPerson, personCard, whenOverlayIdle, sourceNote } from './ui.js';
import { passwordProblem, MIN_PW, MIN_PW_ADMIN } from './passwords.js';
import { t, th, tn, N_, isLang, getLang, setLang, storedLang } from './i18n.js';
import { chooseLanguage, langName, langLinks, bindLangLinks } from './lang-ui.js';
import { NAME, KENNUNG, SLOGAN } from './marke.js';

/** Deutsche Namen der eingebauten Rollen (so stehen sie in der Datenbank) – angezeigt über roleName(). */
export const ROLE_LABEL = { admin: N_('Administrator'), editor: N_('Bearbeiter'), contributor: N_('Mitwirkender'), viewer: N_('Betrachter'), member: N_('Mitglied') };
/** Anzeigename einer Rolle: eingebaute Rollen mit unverändertem Namen übersetzt, eigene (umbenannte) Namen wie gespeichert. */
export const roleName = (id, name) => (!name || name === ROLE_LABEL[id] ? t(ROLE_LABEL[id] || name || id || '') : name);
/** Anzeigename der Rolle eines Benutzers. */
export const roleLabel = u => roleName(u?.role, u?.role_name);

/** Routen, die ohne Anmeldung funktionieren: #/invite/<token>, #/reset/<token>, #/login-link/<token>[?next=<ziel>]. */
export function authRoute(hash = location.hash) {
  const m = /^#\/(invite|reset|login-link)\/([^/?#]+)(?:\?([^#]*))?/.exec(hash || '');
  if (!m) return null;
  let token;
  try { token = decodeURIComponent(m[2]); } catch { token = m[2]; }
  let next = '';
  try { next = safeNext(new URLSearchParams(m[3] || '').get('next')); } catch { next = ''; }
  return { kind: m[1], token, next };
}

/** Ziel nach der Anmeldung: nur App-Routen wie #/family/<id>, keine Anmelde-Links (gleiche Regel wie der Server). */
export function safeNext(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (s.length > 200 || !/^#\/[A-Za-z0-9/_\-.~%]*$/.test(s) || /^#\/(invite|reset|login-link)(\/|$)/.test(s)) return '';
  return s;
}

// Ziel merken, wenn jemand über einen Link (z. B. aus dem Familienbrief) kam und erst einen Anmeldelink anfordert
const NEXT_KEY = 'ft.next';
function rememberNext(hash) {
  const h = safeNext(hash);
  try { if (h && h !== '#/home') localStorage.setItem(NEXT_KEY, JSON.stringify({ h, at: Date.now() })); else localStorage.removeItem(NEXT_KEY); } catch { /* egal */ }
}
function takeNext() {
  try {
    const v = JSON.parse(localStorage.getItem(NEXT_KEY) || 'null');
    localStorage.removeItem(NEXT_KEY);
    return v && Date.now() - v.at < 3 * 3600e3 ? safeNext(v.h) : '';
  } catch { return ''; }
}

/** Lädt nach erfolgreicher Anmeldung neu – optional auf eine andere Route (Token-Links nicht im Verlauf lassen). */
function enterApp(hash) {
  if (hash) history.replaceState(null, '', `${location.pathname}${hash}`);
  location.reload();
}

/** Fehlermeldung ohne eigenen Text („Fehler 404“ – in jeder Sprache ein Wort + Statuscode)? */
const bareStatus = msg => /^\S+ \d{3}$/.test(String(msg || ''));
/** Fettdruck innerhalb übersetzter Sätze: th('… {b}Text{_b} …', B) */
const B = { b: '<b>', _b: '</b>' };

// ---------- Rahmen der Anmeldeseiten ----------

function screen(html) {
  $('#boot')?.remove();
  document.querySelectorAll('.modal-wrap, .pop-menu').forEach(x => x.remove());
  const app = $('#app');
  if (app) app.hidden = true;
  $('#view')?.setAttribute('hidden', ''); // nur ein sichtbares <main> (enterApp lädt nach der Anmeldung neu)
  let host = $('#auth');
  // Als Hauptbereich (main) – das <main> der App liegt vor der Anmeldung im versteckten #app; Bildschirmleser springen so zum Formular
  if (!host) { host = document.createElement('main'); host.id = 'auth'; document.body.append(host); }
  host.className = 'auth';
  host.innerHTML = `<div class="auth-card">
    <div class="auth-brand"><div class="boot-logo" aria-hidden="true"></div><h1>${esc(NAME)}</h1>${SLOGAN ? `<p class="auth-slogan">${esc(SLOGAN[getLang()] || SLOGAN.de)}</p>` : ''}</div>
    ${html}
  </div>
  <p class="auth-foot muted small">${esc(t('{app} · privater Stammbaum', { app: NAME }))}</p>
  ${langLinks()}
  ${sourceNote()}`;
  bindPwToggles(host);
  bindLangLinks(host);
  clearInvalidOnInput(host);
  setTimeout(() => $('input:not([readonly]):not([type=hidden])', host)?.focus(), 30);
  return host;
}

let fieldSeq = 0;
/** Beim Tippen die Fehlermarkierung des Feldes entfernen. */
function clearInvalidOnInput(root) {
  root.addEventListener('input', e => { if (e.target.getAttribute?.('aria-invalid') === 'true') e.target.removeAttribute('aria-invalid'); });
}

// Das Auge steht außerhalb der Beschriftung (sonst würde „Passwort anzeigen“ Teil des Feldnamens) und ist per Tab erreichbar
const pwField = (name, label, auto = 'new-password', extra = '') => {
  const id = `pw-${name}-${++fieldSeq}`;
  return `<div class="field"><label for="${id}">${esc(label)}</label>
  <span class="pw-wrap"><input type="password" id="${id}" name="${name}" autocomplete="${auto}" required ${extra}><button type="button" class="pw-eye" aria-controls="${id}" aria-pressed="false" aria-label="${esc(t('Passwort anzeigen'))}" title="${esc(t('Passwort anzeigen'))}">${icon('eye', 18)}</button></span></div>`;
};

function bindPwToggles(root) {
  root.addEventListener('click', e => {
    const b = e.target.closest('.pw-eye');
    if (!b) return;
    const i = b.previousElementSibling;
    i.type = i.type === 'password' ? 'text' : 'password';
    const shown = i.type === 'text';
    b.classList.toggle('on', shown);
    b.setAttribute('aria-pressed', shown ? 'true' : 'false');
    b.title = shown ? t('Passwort verbergen') : t('Passwort anzeigen'); // aria-label bleibt fest, Zustand = aria-pressed
  });
}

let msgSeq = 0;
/**
 * Meldung im Formular: Fehler als role=alert (wird sofort vorgelesen), Hinweise als role=status.
 * fields = betroffene Eingabefelder: aria-invalid + aria-describedby auf die Meldung, das erste bekommt den Fokus.
 */
function showMsg(root, text, type = 'err', fields = []) {
  const p = $('.auth-msg', root);
  if (!p) return;
  if (!p.id) p.id = `auth-msg-${++msgSeq}`;
  p.setAttribute('role', type === 'err' ? 'alert' : 'status');
  p.hidden = !text;
  p.className = `auth-msg ${type}`;
  p.textContent = text || '';
  for (const i of root.querySelectorAll('input')) {
    const ids = (i.getAttribute('aria-describedby') || '').split(/\s+/).filter(x => x && x !== p.id);
    i.removeAttribute('aria-invalid');
    if (ids.length) i.setAttribute('aria-describedby', ids.join(' ')); else i.removeAttribute('aria-describedby');
  }
  const bad = text && type === 'err' ? fields.filter(Boolean) : [];
  for (const i of bad) {
    i.setAttribute('aria-invalid', 'true');
    i.setAttribute('aria-describedby', [i.getAttribute('aria-describedby'), p.id].filter(Boolean).join(' '));
  }
  if (bad[0] && document.activeElement !== bad[0]) bad[0].focus();
}

/**
 * Prüft „Passwort“ + „Wiederholen“ mit denselben Regeln wie der Server; liefert Fehlermeldung oder ''.
 * ctx = { email, name, admin } (soweit bekannt – der Server prüft ohnehin alles).
 */
function checkPasswords(form, ctx = {}, a = 'password', b = 'password2') {
  const p1 = form[a].value, p2 = form[b].value;
  const problem = passwordProblem(p1, ctx);
  if (problem) return problem;
  if (p1 !== p2) return t('Die beiden Passwörter stimmen nicht überein.');
  return '';
}

/** Sperrt den Knopf bei 429 mit Countdown (Retry-After vom Server). */
function lockout(btn, secs, label) {
  if (!(secs > 0)) return;
  btn.disabled = true;
  btn.dataset.locked = '1'; // solange gesperrt, stellt submitting() den Knopf nicht wieder her
  let left = Math.ceil(secs);
  const tick = () => {
    if (!btn.isConnected) return;
    if (left <= 0) { delete btn.dataset.locked; btn.disabled = false; btn.textContent = label; return; }
    btn.textContent = t('Bitte warten ({n} s)', { n: left });
    left--;
    setTimeout(tick, 1000);
  };
  tick();
}

async function submitting(form, fn) {
  const btn = $('button[type=submit], .btn.primary', form);
  const label = btn?.textContent;
  if (btn) btn.disabled = true;
  try { await fn(btn, label); } finally { if (btn && !btn.dataset.locked) { btn.disabled = false; btn.textContent = label; } }
}

// ---------- Login & Passwort vergessen ----------

export function showLogin({ message = '', email = '', type = 'ok', mode = 'login', demo = null, mail = true } = {}) {
  let remembered = email;
  if (!remembered) try { remembered = localStorage.getItem('ft.email') || ''; } catch { /* egal */ }
  const emailField = (value = '') => `<label class="field"><span>${esc(t('E-Mail'))}</span><input type="email" name="email" autocomplete="username" value="${esc(value)}" required inputmode="email" maxlength="254" autocapitalize="off" spellcheck="false"></label>`;
  const host = screen(`
    <form class="auth-form" id="f-login" novalidate>
      <h2>${esc(t('Anmelden'))}</h2>
      <p class="muted">${esc(t('Melde dich mit deiner E-Mail-Adresse an.'))}</p>
      ${emailField(remembered)}
      ${pwField('password', t('Passwort'), 'current-password')}
      <p class="auth-msg" hidden></p>
      <button class="btn primary big" type="submit">${esc(t('Anmelden'))}</button>
      ${mail ? `<button class="btn big" type="button" data-to="link" id="to-link">${icon('mail', 15)} ${esc(t('Anmeldelink per E-Mail senden'))}</button>` : ''}
      <button class="link-btn" type="button" data-to="forgot" id="to-forgot">${esc(t('Passwort vergessen?'))}</button>
    </form>
    <form class="auth-form" id="f-link" novalidate hidden>
      <h2>${esc(t('Anmelden ohne Passwort'))}</h2>
      <p class="muted">${esc(t('Wir schicken dir eine E-Mail mit einem Link. Ein Tipp darauf meldet dich an – ganz ohne Passwort. Der Link gilt 2 Stunden.'))}</p>
      ${emailField()}
      <p class="auth-msg" hidden></p>
      <button class="btn primary big" type="submit">${esc(t('Anmeldelink senden'))}</button>
      <button class="link-btn" type="button" data-to="login">${esc(t('Zurück zur Anmeldung'))}</button>
    </form>
    <form class="auth-form" id="f-forgot" novalidate hidden>
      <h2>${esc(t('Passwort vergessen'))}</h2>
      ${mail ? `<p class="muted">${esc(t('Gib deine E-Mail-Adresse ein. Du bekommst einen Link, mit dem du ein neues Passwort festlegen kannst.'))}</p>
      ${emailField()}
      <p class="auth-msg" hidden></p>
      <button class="btn primary big" type="submit">${esc(t('Link anfordern'))}</button>` : `<p class="muted">${esc(t('Dieser Stammbaum verschickt gerade keine E-Mails. Bitte den Administrator um einen Link für ein neues Passwort.'))}</p>`}
      <button class="link-btn" type="button" data-to="login" id="to-login">${esc(t('Zurück zur Anmeldung'))}</button>
    </form>`);
  if (demo) $('.auth-brand', host).insertAdjacentHTML('afterend', `<div class="auth-demo">
      <p><b>${esc(t('Demo zum Ausprobieren.'))}</b> ${esc(t('Alle Personen sind erfunden. Bitte nichts Echtes eintragen: Das Passwort „{password}“ kennt jeder.', { password: demo.password }))}</p>
      ${demo.accounts.map(a => `<button type="button" class="btn" data-demo="${esc(a.email)}">${esc(a.role === 'admin' ? t('Als Administrator') : t('Als Familienmitglied'))}</button>`).join('')}
    </div>`);
  host.querySelectorAll('[data-demo]').forEach(b => {
    b.onclick = () => { fl.email.value = b.dataset.demo; fl.password.value = demo.password; swap('login'); fl.requestSubmit(); };
  });
  const forms = { login: $('#f-login', host), link: $('#f-link', host), forgot: $('#f-forgot', host) };
  const fl = forms.login, ff = forms.forgot, fk = forms.link;
  const swap = to => {
    const from = Object.values(forms).find(f => !f.hidden);
    const adresse = from?.email?.value || '';
    for (const [k, f] of Object.entries(forms)) f.hidden = k !== to;
    const f = forms[to];
    if (to !== 'login' && adresse && f.email) f.email.value = adresse;
    if (to !== 'login') showMsg(f, '');
    (to === 'login' && f.email.value ? f.password : f.email || $('[data-to]', f)).focus();
  };
  host.addEventListener('click', e => { const b = e.target.closest('[data-to]'); if (b) swap(b.dataset.to); });
  if (mode !== 'login' && forms[mode]) swap(mode);
  if (message) showMsg(forms[mode] || fl, message, type);
  if (mode === 'login' && remembered) setTimeout(() => fl.password.focus(), 40);

  fl.addEventListener('submit', e => {
    e.preventDefault();
    const email = fl.email.value.trim(), password = fl.password.value;
    if (!email || !password) return showMsg(fl, t('Bitte E-Mail und Passwort eingeben.'), 'err', [!email && fl.email, !password && fl.password]);
    submitting(fl, async (btn, label) => {
      try {
        await St.api('POST', '/api/auth/login', { email, password });
        try { localStorage.setItem('ft.email', email); localStorage.removeItem(NEXT_KEY); } catch { /* egal */ }
        enterApp(authRoute() ? '#/home' : '');
      } catch (err) {
        // „Anmeldung erforderlich“ kommt je nach Sprache übersetzt vom Server
        const authRequired = /Anmeldung erforderlich/.test(err.message) || err.message === t('Anmeldung erforderlich');
        showMsg(fl, err.status === 401 && authRequired ? t('E-Mail oder Passwort ist falsch.')
          : err.status === 429 ? t('{message} Passwort vergessen? Dann unten einen neuen Link anfordern.', { message: err.message }) : err.message,
        'err', err.status === 401 ? [fl.password, fl.email] : []);
        if (err.status === 429) {
          lockout(btn, err.retryAfter || 30, label);
          $('#to-link', host)?.classList.add('primary');
        }
        fl.password.select();
      }
    });
  });
  fk.addEventListener('submit', e => {
    e.preventDefault();
    const email = fk.email.value.trim();
    if (!/^\S+@\S+\.\S+$/.test(email)) return showMsg(fk, t('Bitte eine gültige E-Mail-Adresse eingeben.'), 'err', [fk.email]);
    // Kam die Person über einen Link (z. B. aus dem Familienbrief)? Dann führt der Anmeldelink genau dorthin zurück.
    const next = authRoute() ? '' : safeNext(location.hash);
    rememberNext(next);
    submitting(fk, async (btn, label) => {
      try {
        await St.api('POST', '/api/auth/link', { email, ...(next && next !== '#/home' ? { next } : {}) });
        try { localStorage.setItem('ft.email', email); } catch { /* egal */ }
        showMsg(fk, t('Falls zu dieser Adresse ein Zugang besteht, ist jetzt eine E-Mail mit einem Anmeldelink unterwegs. Bitte auch im Spam-Ordner nachsehen. Den Link am besten auf diesem Gerät öffnen.'), 'ok');
      } catch (err) {
        showMsg(fk, err.status === 404 ? t('Anmeldelinks gibt es auf diesem Server noch nicht – bitte mit Passwort anmelden.') : err.message, 'err');
        if (err.status === 429) lockout(btn, err.retryAfter || 30, label);
      }
    });
  });
  ff.addEventListener('submit', e => {
    e.preventDefault();
    const email = ff.email.value.trim();
    if (!/^\S+@\S+\.\S+$/.test(email)) return showMsg(ff, t('Bitte eine gültige E-Mail-Adresse eingeben.'), 'err', [ff.email]);
    submitting(ff, async (btn, label) => {
      try {
        await St.api('POST', '/api/auth/forgot', { email });
        showMsg(ff, t('Falls zu dieser Adresse ein Zugang besteht, ist jetzt eine E-Mail mit einem Link unterwegs. Bitte auch im Spam-Ordner nachsehen. Keine Mail? Dann kann dir der Administrator einen neuen Link schicken.'), 'ok');
      } catch (err) {
        showMsg(ff, err.message);
        if (err.status === 429) lockout(btn, err.retryAfter || 30, label);
      }
    });
  });
}

// ---------- Anmeldelink einlösen (#/login-link/<token>) ----------

/**
 * Seite zum Anmeldelink: Anmeldung erst nach einem Tipp auf den Knopf – so verbrauchen Link-Prüfer mancher
 * Mailprogramme den einmaligen Link nicht. Danach weiter zum gemerkten Ziel (z. B. Person aus dem Familienbrief).
 */
export function showLoginLink(token, next = '') {
  const host = screen(`
    <form class="auth-form" novalidate>
      <h2>${esc(t('Anmelden'))}</h2>
      <p class="muted" data-intro>${esc(t('Du hast einen Anmeldelink geöffnet. Tippe auf den Knopf, um dich ohne Passwort anzumelden.'))}</p>
      <p class="auth-msg" hidden></p>
      <button class="btn primary big" type="submit">${esc(t('Jetzt anmelden'))}</button>
      <button class="link-btn" type="button" id="to-login">${esc(t('Zur Anmeldung'))}</button>
    </form>`);
  const f = $('form', host);
  setTimeout(() => $('button[type=submit]', f)?.focus(), 40);
  let failed = false;
  $('#to-login', host).onclick = () => {
    history.replaceState(null, '', `${location.pathname}#/home`);
    showLogin(failed ? { mode: 'link' } : {});
  };
  f.addEventListener('submit', e => {
    e.preventDefault();
    submitting(f, async (btn, label) => {
      try {
        await St.api('POST', '/api/auth/link/redeem', { token });
        const stored = takeNext();
        enterApp(safeNext(next) || stored || '#/home');
      } catch (err) {
        failed = err.status === 410 || err.status === 400;
        showMsg(f, err.status === 404 ? t('Anmeldelinks gibt es auf diesem Server noch nicht – bitte mit Passwort anmelden.')
          : err.message && !bareStatus(err.message) ? err.message
            : t('Dieser Anmeldelink ist ungültig, abgelaufen oder wurde bereits verwendet. Bitte einen neuen anfordern.'));
        if (failed) {
          btn.hidden = true;
          // Der Einleitungssatz („Tippe auf den Knopf …“) widerspräche jetzt der Fehlermeldung
          const intro = $('[data-intro]', f);
          if (intro) intro.textContent = t('Dieser Link funktioniert nicht mehr.');
          $('#to-login', host).textContent = t('Neuen Anmeldelink anfordern'); $('#to-login', host).classList.add('btn', 'big', 'primary');
        }
        if (err.status === 429) lockout(btn, err.retryAfter || 30, label);
      }
    });
  });
}

// ---------- Einrichtung (erster Administrator) ----------

/** Der Server verlangt den Einrichtungscode aus seinem Protokoll: Sonst könnte jeder, der die Adresse kennt, die neue Installation übernehmen. */
export function showSetup() {
  const host = screen(`
    <form class="auth-form" novalidate>
      <h2>${esc(t('Einrichtung'))}</h2>
      <p class="muted">${th('Lege das erste {b}Administrator-Konto{_b} an. Damit verwaltest du später Benutzer, Freigaben und Einladungen.', B)}</p>
      <label class="field"><span>${esc(t('Einrichtungscode'))}</span><input name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" required placeholder="XXXX-XXXX-XXXX" aria-describedby="setup-code-info"></label>
      <p class="muted small" id="setup-code-info">${esc(t('Der Code steht im Protokoll des Servers, bei Docker: docker logs {dienst}. So kann niemand sonst dein neues System übernehmen.', { dienst: KENNUNG }))}</p>
      <label class="field"><span>${esc(t('Dein Name'))}</span><input name="name" autocomplete="name" required></label>
      <label class="field"><span>${esc(t('E-Mail'))}</span><input type="email" name="email" autocomplete="username" required inputmode="email" maxlength="254" autocapitalize="off" spellcheck="false"></label>
      ${pwField('password', t('Passwort (mind. {n} Zeichen)', { n: MIN_PW_ADMIN }))}
      ${pwField('password2', t('Passwort wiederholen'))}
      <p class="auth-msg" hidden></p>
      <button class="btn primary big" type="submit">${esc(t('Konto anlegen'))}</button>
    </form>`);
  const f = $('form', host);
  f.addEventListener('submit', e => {
    e.preventDefault();
    const name = f.name.value.trim(), email = f.email.value.trim(), password = f.password.value;
    if (!f.code.value.trim()) return showMsg(f, t('Bitte den Einrichtungscode eingeben.'), 'err', [f.code]);
    if (!name) return showMsg(f, t('Bitte deinen Namen eingeben.'), 'err', [f.name]);
    if (!/^\S+@\S+\.\S+$/.test(email)) return showMsg(f, t('Bitte eine gültige E-Mail-Adresse eingeben.'), 'err', [f.email]);
    const pe = checkPasswords(f, { email, name, admin: true });
    if (pe) return showMsg(f, pe, 'err', [f.password, f.password2]);
    submitting(f, async () => {
      try {
        await St.api('POST', '/api/setup', { email, name, password, lang: getLang(), code: f.code.value });
        // Setzt der Server schon eine Sitzung? Sonst gleich anmelden.
        if (!(await St.loadMe().catch(() => null))) await St.api('POST', '/api/auth/login', { email, password });
        try { localStorage.setItem('ft.email', email); } catch { /* egal */ }
        enterApp('#/home');
      } catch (err) { showMsg(f, err.message, 'err', err.status === 403 ? [f.code] : []); }
    });
  });
}

// ---------- Einladung annehmen ----------

/**
 * Einladungs- und Reset-Seite in der Sprache des Kontos (beim Einladen gewählt) anzeigen – solange in diesem Browser
 * keine eigene Wahl gespeichert ist. Nicht merken: Nach dem Anmelden gilt ohnehin die Kontosprache.
 */
async function useAccountLang(l) {
  if (isLang(l) && !storedLang() && l !== getLang()) await setLang(l);
}

export async function showInvite(token) {
  screen(`<p class="muted center">${esc(t('Einladung wird geprüft …'))}</p>`);
  let inv;
  try {
    inv = await St.api('POST', '/api/auth/invite/check', { token });
  } catch (err) {
    const host = screen(`<div class="auth-form">
      <h2>${esc(t('Einladung nicht gültig'))}</h2>
      <p class="muted">${esc(err.status >= 400 && err.status < 500 && !bareStatus(err.message) ? err.message
        : t('Dieser Einladungslink ist ungültig, abgelaufen oder wurde schon verwendet. Bitte die Person, die dich eingeladen hat, um einen neuen Link.'))}</p>
      <button class="btn big" type="button" id="to-login">${esc(t('Zur Anmeldung'))}</button>
    </div>`);
    // Neu laden: angemeldet → Stammbaum, sonst Anmeldeseite
    $('#to-login', host).onclick = () => enterApp('#/home');
    return;
  }
  await useAccountLang(inv.lang);
  const tree = inv.tree_name || NAME;
  const first = inv.name ? inv.name.split(' ')[0] : '';
  const lead = inv.inviter
    ? th('{inviter} hat dich zum Stammbaum {b}„{tree}“{_b} eingeladen.', { ...B, inviter: `<b>${esc(inv.inviter)}</b>`, tree: esc(tree) })
    : th('Du wurdest zum Stammbaum {b}„{tree}“{_b} eingeladen.', { ...B, tree: esc(tree) });
  const host = screen(`
    <form class="auth-form" novalidate>
      <h2>${first ? th('Willkommen, {name}!', { name: esc(first) }) : esc(t('Willkommen!'))}</h2>
      <p class="invite-lead">${lead}</p>
      <p class="muted small">${esc(t('Lege jetzt dein Passwort fest – danach bist du direkt angemeldet. Dein Zugang ist persönlich, bitte gib ihn nicht weiter.'))}</p>
      <label class="field"><span>${esc(t('E-Mail'))}</span><input type="email" name="email" value="${esc(inv.email || '')}" readonly tabindex="-1" autocomplete="username"></label>
      <label class="field"><span>${esc(t('Dein Name'))}</span><input name="name" value="${esc(inv.name || '')}" autocomplete="name" required></label>
      ${pwField('password', t('Passwort (mind. {n} Zeichen)', { n: MIN_PW }))}
      ${pwField('password2', t('Passwort wiederholen'))}
      <p class="auth-msg" hidden></p>
      <button class="btn primary big" type="submit">${esc(t('Zugang einrichten'))}</button>
    </form>`);
  const f = $('form', host);
  setTimeout(() => (inv.name ? f.password : f.name).focus(), 40);
  f.addEventListener('submit', e => {
    e.preventDefault();
    const name = f.name.value.trim();
    if (!name) return showMsg(f, t('Bitte deinen Namen eingeben.'), 'err', [f.name]);
    const pe = checkPasswords(f, { email: inv.email, name });
    if (pe) return showMsg(f, pe, 'err', [f.password, f.password2]);
    submitting(f, async (btn, label) => {
      try {
        await St.api('POST', '/api/auth/invite/accept', { token, name, password: f.password.value });
        try { if (inv.email) localStorage.setItem('ft.email', inv.email); } catch { /* egal */ }
        // Angemeldet? Sonst mit den neuen Daten anmelden
        if (!(await St.loadMe().catch(() => null)) && inv.email) await St.api('POST', '/api/auth/login', { email: inv.email, password: f.password.value });
        enterApp('#/home');
      } catch (err) {
        showMsg(f, err.message);
        if (err.status === 429) lockout(btn, err.retryAfter || 30, label);
      }
    });
  });
}

// ---------- Passwort zurücksetzen ----------

export async function showReset(token) {
  // Sprache des Kontos (sonst Browsersprache) – nur nachfragen, wenn dieser Browser noch keine eigene Wahl kennt
  if (!storedLang()) {
    try { await useAccountLang((await St.api('POST', '/api/auth/reset/check', { token })).lang); } catch { /* ungültiger Link: meldet das Formular */ }
  }
  const host = screen(`
    <form class="auth-form" novalidate>
      <h2>${esc(t('Neues Passwort'))}</h2>
      <p class="muted">${esc(t('Lege ein neues Passwort für deinen Zugang fest. Danach gilt das alte Passwort nicht mehr.'))}</p>
      ${pwField('password', t('Neues Passwort (mind. {n} Zeichen)', { n: MIN_PW }))}
      ${pwField('password2', t('Passwort wiederholen'))}
      <p class="auth-msg" hidden></p>
      <button class="btn primary big" type="submit">${esc(t('Passwort speichern'))}</button>
      <button class="link-btn" type="button" id="to-login">${esc(t('Zur Anmeldung'))}</button>
    </form>`);
  const f = $('form', host);
  $('#to-login', host).onclick = () => enterApp('#/home');
  f.addEventListener('submit', e => {
    e.preventDefault();
    const pe = checkPasswords(f);
    if (pe) return showMsg(f, pe, 'err', [f.password, f.password2]);
    submitting(f, async (btn, label) => {
      try {
        await St.api('POST', '/api/auth/reset', { token, password: f.password.value });
        if (await St.loadMe().catch(() => null)) return enterApp('#/home');
        history.replaceState(null, '', `${location.pathname}#/home`);
        showLogin({ message: t('Passwort geändert – bitte jetzt mit dem neuen Passwort anmelden.') });
      } catch (err) {
        showMsg(f, err.status === 400 || err.status === 404 || err.status === 410
          ? (err.message && !bareStatus(err.message) ? err.message : t('Dieser Link ist ungültig oder abgelaufen. Bitte unter „Passwort vergessen“ einen neuen anfordern.'))
          : err.message);
        if (err.status === 429) lockout(btn, err.retryAfter || 30, label);
      }
    });
  });
}

/** Einstieg für Anmeldeseiten aus dem Router. */
export function showAuthRoute(r) {
  if (r.kind === 'invite') return showInvite(r.token);
  if (r.kind === 'login-link') return showLoginLink(r.token, r.next);
  return showReset(r.token);
}

// ---------- Konto: Abmelden, Passwort, Profil ----------

/** Offene Änderungen der Bearbeitungsleiste senden (höchstens ms lang warten). true = nichts mehr offen. */
async function flushOpen(ms = 8000) {
  if (!(St.pendingCount?.() > 0)) return true;
  let timer;
  await Promise.race([
    Promise.resolve().then(() => St.flushPending?.()).catch(() => {}),
    new Promise(res => { timer = setTimeout(res, ms); }),
  ]);
  clearTimeout(timer);
  return !(St.pendingCount() > 0);
}

let loggingOut = false;
export async function logout() {
  if (loggingOut) return;
  loggingOut = true;
  try {
    // Erst speichern, was noch unterwegs ist – nach dem Abmelden lehnt der Server es ab
    if (!(await flushOpen())) {
      const n = St.pendingCount();
      const ok = await confirmDialog(tn(n, '{n} Änderung ist noch nicht gespeichert. Sie bleibt auf diesem Gerät und wird gesendet, sobald du dich hier wieder anmeldest.', '{n} Änderungen sind noch nicht gespeichert. Sie bleiben auf diesem Gerät und werden gesendet, sobald du dich hier wieder anmeldest.', { n }),
        { title: t('Trotzdem abmelden?'), ok: t('Abmelden'), danger: true });
      if (!ok) return;
    }
    try {
      await St.api('POST', '/api/auth/logout');
    } catch (e) {
      // Keine Verbindung: Die Sitzung bestünde weiter – nicht so tun, als wäre abgemeldet
      if (!e.status) { toast(e.message || t('Server nicht erreichbar – bitte Verbindung prüfen'), 'error'); return; }
    }
    // Angefangene Vorschläge (suggest.js) nicht auf gemeinsam genutzten Geräten liegen lassen
    try { for (const k of Object.keys(localStorage)) if (k.startsWith('ft.draft.')) localStorage.removeItem(k); } catch { /* egal */ }
    history.replaceState(null, '', `${location.pathname}#/home`);
    location.reload();
  } finally { loggingOut = false; }
}

/** „Aktualisieren“ (Benutzermenü): offene Änderungen senden, Handy-Überlagerungen schließen, Seite neu laden. */
async function refreshApp() {
  await flushOpen(5000);
  // Schließt Schublade und Handy-Leiste samt Verlaufseintrag (sonst bliebe nach dem Neuladen ein toter Eintrag)
  document.getElementById('backdrop')?.click();
  await whenOverlayIdle();
  location.reload();
}

/** „Andere Geräte abmelden“ (Benutzermenü, Einstellungen) – z. B. nach Verlust oder Verkauf eines Handys. */
export async function logoutOthersDialog() {
  if (!(await confirmDialog(t('Alle anderen Handys, Tablets und Computer, auf denen du angemeldet bist, werden abgemeldet. Hier bleibst du angemeldet.'),
    { title: t('Andere Geräte abmelden'), ok: t('Andere Geräte abmelden') }))) return;
  try {
    const { ended } = await St.api('POST', '/api/auth/logout-others');
    toast(ended ? tn(ended, '{n} anderes Gerät abgemeldet', '{n} andere Geräte abgemeldet') : t('Du warst auf keinem anderen Gerät angemeldet.'), 'ok');
  } catch (e) { errorToast(e); }
}

export function passwordDialog() {
  const body = document.createElement('form');
  body.className = 'pw-form';
  body.noValidate = true;
  body.innerHTML = `
    <input type="email" name="username" autocomplete="username" value="${esc(S.me?.user?.email || '')}" hidden>
    ${pwField('old', t('Aktuelles Passwort'), 'current-password')}
    ${pwField('password', t('Neues Passwort (mind. {n} Zeichen)', { n: MIN_PW }))}
    ${pwField('password2', t('Neues Passwort wiederholen'))}
    <p class="muted small">${esc(t('Auf allen anderen Geräten wirst du dabei abgemeldet.'))}</p>
    <p class="auth-msg" hidden></p>`;
  bindPwToggles(body);
  clearInvalidOnInput(body);
  body.addEventListener('submit', e => { e.preventDefault(); $('.modal-foot .primary', m.el)?.click(); });
  const m = modal({
    title: t('Passwort ändern'), body, width: 420,
    buttons: [
      { label: t('Abbrechen') },
      {
        label: t('Passwort ändern'), primary: true, onClick: async () => {
          if (!body.old.value) { showMsg(body, t('Bitte das aktuelle Passwort eingeben.'), 'err', [body.old]); return false; }
          const u = S.me?.user || {};
          const pe = checkPasswords(body, { email: u.email, name: u.name, admin: u.role === 'admin' });
          if (pe) { showMsg(body, pe, 'err', [body.password, body.password2]); return false; }
          let r;
          try {
            r = await St.api('POST', '/api/auth/password', { old: body.old.value, new: body.password.value });
          } catch (err) { showMsg(body, err.message, 'err', err.message === t('Das bisherige Passwort ist falsch.') ? [body.old] : []); return false; }
          toast(r?.ended ? tn(r.ended, 'Passwort geändert – {n} anderes Gerät abgemeldet', 'Passwort geändert – {n} andere Geräte abgemeldet') : t('Passwort geändert'), 'ok');
        },
      },
    ],
  });
}

// ---------- Passwort noch einmal eingeben ----------
// Ein Dialog für alle heiklen Schritte (needPassword() in server.mjs): St.api() öffnet ihn, sobald der Server danach fragt, und
// wiederholt dann die Anfrage. Links zum Herunterladen tragen data-confirm, sonst käme statt der Datei eine Fehlermeldung.

let asking = null;
/** → true, wenn das Passwort stimmte (gilt 10 Minuten); mehrere Anfragen zugleich teilen sich den Dialog. */
const askPassword = () => (asking ||= passwordPrompt().finally(() => { asking = null; }));

async function passwordPrompt() {
  const { confirmed, has_password: has, mail } = await St.api('GET', '/api/auth/confirm');
  if (confirmed) return true;
  const email = S.me?.user?.email || '';
  const body = document.createElement('form');
  body.className = 'pw-form';
  body.noValidate = true;
  const say = text => `<p>${esc(text)}</p>`;
  body.innerHTML = `${has ? `${say(t('Das ist ein wichtiger Schritt. Damit ihn niemand außer dir an deinem offenen Gerät machen kann, gib bitte dein Passwort noch einmal ein. Danach wirst du 10 Minuten lang nicht wieder gefragt.'))}
    <input type="email" name="username" autocomplete="username" value="${esc(email)}" hidden>
    ${pwField('password', t('Dein Passwort'), 'current-password')}<button type="submit" hidden></button>`
    : `${say(t('Für diesen Schritt brauchst du ein Passwort. Dein Konto hat noch keines, weil du dich mit einem Link aus der E-Mail anmeldest.'))}
    ${say(mail ? t('Lass dir einen Link schicken, lege damit ein Passwort fest und mach dann hier weiter.')
      : t('E-Mails gehen gerade nicht hinaus. Ein anderer Administrator kann dir unter „Benutzer & Profile“ einen „Link zum Passwort-Setzen“ erzeugen. Bist du der einzige, geht es mit einem Befehl auf dem Server, siehe README.'))}`}
    <p class="auth-msg" hidden></p>
    ${has && mail ? `<button class="link-btn" type="button" data-forgot>${esc(t('Passwort vergessen?'))}</button>` : ''}`;
  bindPwToggles(body);
  clearInvalidOnInput(body);
  const sendLink = async btn => {
    btn.disabled = true;
    try {
      await St.api('POST', '/api/auth/forgot', { email });
      showMsg(body, t('An {email} ist jetzt ein Link unterwegs, mit dem du ein neues Passwort festlegst. Sieh bitte auch im Spam-Ordner nach. Kommt nichts an, kann dir ein anderer Administrator einen Link erzeugen.', { email }), 'ok');
    } catch (e) { showMsg(body, e.message); btn.disabled = false; }
    return false;
  };
  return new Promise(resolve => {
    let ok = false;
    const m = modal({
      title: has ? t('Passwort bestätigen') : t('Erst ein Passwort festlegen'), body, width: 420, guard: 'none', onClose: () => resolve(ok),
      buttons: [{ label: t('Abbrechen') }, ...(has ? [{
        label: t('Weiter'), primary: true, onClick: async () => {
          if (!body.password.value) { showMsg(body, t('Bitte das Passwort eingeben.'), 'err', [body.password]); return false; }
          try { await St.api('POST', '/api/auth/confirm', { password: body.password.value }); } catch (e) {
            showMsg(body, e.message, 'err', [body.password]);
            body.password.select();
            return false;
          }
          ok = true;
        },
      }] : mail ? [{ label: t('Link schicken'), primary: true, onClick: () => sendLink($('.modal-foot .primary', m.el)) }] : [])],
    });
    body.addEventListener('submit', e => { e.preventDefault(); $('.modal-foot .primary', m.el)?.click(); });
    const f = $('[data-forgot]', body);
    if (f) f.onclick = () => sendLink(f);
  });
}
St.onPasswordNeeded(askPassword);
document.addEventListener('click', async e => {
  const a = e.target.closest?.('a[data-confirm]');
  if (!a) return;
  e.preventDefault();
  try {
    if (!(await askPassword())) return;
    await whenOverlayIdle(); // Der Dialog nimmt seinen Verlaufseintrag zurück, das bräche den Download ab
    location.assign(a.href);
  } catch (err) { errorToast(err); }
});

/**
 * Profil: Name, E-Mail, Rolle, „Das bin ich“, Startperson. Speichern über PUT /api/me
 * (Name + Startperson für alle; „Das bin ich“ nur Admins – das gibt Bearbeitungsrechte).
 */
export function profileDialog() {
  const u = S.me?.user;
  if (!u) return;
  const admin = St.can('admin');
  const sel = { person: u.person_id || null, start: u.start_person_id || null };
  const body = document.createElement('div');
  body.className = 'profile-form';
  const slot = (key, empty) => {
    const p = St.person(sel[key]);
    const editable = key === 'start' || admin;
    return `${p ? personCard(p, { size: 's' }) : `<span class="muted small">${esc(empty)}</span>`}
      ${editable ? `<div class="btn-row"><button class="btn small" type="button" data-pick="${key}">${icon('user', 13)} ${esc(p ? t('Ändern') : t('Person wählen'))}</button>${p ? `<button class="btn small ghost" type="button" data-clear="${key}">${esc(t('Entfernen'))}</button>` : ''}</div>` : ''}`;
  };
  const draw = () => {
    $('#pr-person', body).innerHTML = slot('person', admin ? t('Noch nicht verknüpft') : t('Noch nicht verknüpft – das kann der Administrator einrichten.'));
    $('#pr-start', body).innerHTML = slot('start', t('Automatisch (Das bin ich bzw. Hauptperson)'));
  };
  body.innerHTML = `
    <div class="profile-head"><span class="user-ava big">${esc(initialsOf(u.name || u.email))}</span>
      <div><b>${esc(u.name || '')}</b><div class="muted small">${esc(u.email || '')}</div><span class="chip role-${esc(u.role)}">${esc(roleLabel(u))}</span></div></div>
    <label class="field"><span>${esc(t('Name'))}</span><input name="name" value="${esc(u.name || '')}" autocomplete="name"></label>
    <div class="field"><span>${esc(t('Das bin ich (Person im Stammbaum)'))}</span><div class="profile-person" id="pr-person"></div></div>
    <div class="field"><span>${esc(t('Startperson beim Öffnen'))}</span><div class="profile-person" id="pr-start"></div></div>
    <div class="btn-row"><button class="btn small" type="button" id="pr-pw">${icon('key', 13)} ${esc(t('Passwort ändern'))}</button></div>`;
  draw();
  body.addEventListener('click', async e => {
    const c = e.target.closest('.pcard[data-pid]');
    if (c) { m.close(); window.FT?.openPerson(c.dataset.pid); return; }
    const pk = e.target.closest('[data-pick]');
    if (pk) {
      const r = await pickPerson({ title: pk.dataset.pick === 'person' ? t('Das bin ich') : t('Startperson'), allowNew: false });
      if (r?.id) { sel[pk.dataset.pick] = r.id; draw(); }
      return;
    }
    const cl = e.target.closest('[data-clear]');
    if (cl) { sel[cl.dataset.clear] = null; draw(); }
  });
  $('#pr-pw', body).onclick = () => { m.close(); passwordDialog(); };
  const m = modal({
    title: t('Profil'), body, width: 460,
    buttons: [
      { label: t('Abbrechen') },
      {
        label: t('Speichern'), primary: true, onClick: async () => {
          const name = $('[name=name]', body).value.trim();
          if (!name) { toast(t('Bitte einen Namen eingeben'), 'error'); return false; }
          const patch = { name, start_person_id: sel.start };
          if (admin) patch.person_id = sel.person;
          const r = await St.api('PUT', '/api/me', patch);
          if (r?.user) S.me = { ...S.me, ...r, perms: { ...(r.perms || S.me.perms) } };
          else Object.assign(u, patch);
          St.emit('me-changed', S.me);
          toast(t('Profil gespeichert'), 'ok');
        },
      },
    ],
  });
}

export const initialsOf = name => {
  const parts = String(name || '?').replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean);
  return ((parts[0]?.[0] || '?') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
};

// ---------- Benutzermenü (Seitenleiste unten) ----------

export function renderUserMenu(el) {
  if (!el) return;
  const u = S.me?.user;
  if (!u) { el.innerHTML = ''; return; }
  el.innerHTML = `<button class="user-btn" type="button" aria-haspopup="menu" title="${esc(t('Konto'))}">
    <span class="user-ava">${esc(initialsOf(u.name || u.email))}</span>
    <span class="user-txt"><b>${esc(u.name || u.email)}</b><small>${esc(roleLabel(u))}</small></span>
    ${icon('more', 16)}
  </button>`;
  const btn = $('.user-btn', el);
  btn.onclick = () => {
    const items = [
      { header: `<b>${esc(u.name || '')}</b><small>${esc(u.email || '')}</small>` },
      { label: t('Profil'), icon: 'user', onClick: profileDialog },
      { label: t('Passwort ändern'), icon: 'key', onClick: passwordDialog },
      { label: St.can('admin') ? t('Einstellungen') : t('Darstellung'), icon: 'settings', onClick: () => window.FT?.go('#/settings') },
      { label: `${t('Sprache')}: ${langName()}`, icon: 'globe', onClick: () => chooseLanguage(btn) },
      { label: t('Neuigkeiten'), icon: 'news', onClick: () => window.FT?.go('#/news') },
    ];
    if (u.person_id && St.person(u.person_id)) items.splice(2, 0, { label: t('Zu meiner Person'), icon: 'family', onClick: () => window.FT?.openPerson(u.person_id, { view: 'family' }) });
    // ftRefresh: app.js fügt dann keinen zweiten „Aktualisieren“-Eintrag hinzu
    items.push({ label: t('Aktualisieren'), icon: 'refresh', ftRefresh: true, onClick: refreshApp });
    items.push('-', { label: t('Andere Geräte abmelden'), icon: 'shield', onClick: logoutOthersDialog }, { label: t('Abmelden'), icon: 'logout', onClick: logout });
    popupMenu(btn, items, { up: true });
  };
}

/** Darf der Benutzer überhaupt schreiben (bearbeiten, ergänzen oder hochladen)? Mitwirkende ohne eigene Datensätze auch. */
export const canWrite = () => St.can('edit') || St.can('add') || St.can('upload');

/** Kurzinfo für die Seitenleiste: Leserecht, wenn das Mitglied weder bearbeiten noch ergänzen darf. */
export function readOnlyHint() {
  return S.me?.user && !canWrite() && !St.offline() ? `<div class="ro-hint">${icon('eye', 13)} ${esc(t('Nur Lesezugriff'))}</div>` : '';
}

// Bausteine für Passwortformulare außerhalb der Anmeldung (Offline-Datei: public/js/offline/)
export { screen as authScreen, pwField, bindPwToggles, clearInvalidOnInput, showMsg, checkPasswords, submitting };
