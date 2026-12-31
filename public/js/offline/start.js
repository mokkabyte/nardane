// Offline-Datei: Passwortseite, danach die gewohnte App nur zum Ansehen. Dieses Modul läuft nur in der Datei (Einstieg in
// lib/offline.mjs). Entschlüsselt wird ausschließlich im Arbeitsspeicher; store.js fragt hier statt beim Server nach
// (window.FT_OFFLINE, angelegt vom Vorspann der Datei – siehe St.offline()).
import * as St from '../store.js';
import { S } from '../store.js';
import { $, esc, icon, popupMenu, errorToast } from '../ui.js';
import { authScreen, pwField, showMsg, submitting } from '../auth.js';
import { switchLanguage } from '../lang-ui.js';
import { t, N_, LANGS, setLang, getLang, rememberLang, locale } from '../i18n.js';
import { entschluesseln, datenLesen } from './format.js';

const F = window.FT_OFFLINE, kopf = F.kopf;
F.stand = new Date(`${kopf.stand}T12:00:00`); // Datenstand (Mittag: in jeder Zeitzone derselbe Tag)
F.text = () => t('Offline-Ansicht · Stand {datum}', { datum: F.stand.toLocaleDateString(locale(), { day: '2-digit', month: '2-digit', year: 'numeric' }) });

let daten = null; // verschlüsselt – bleibt für einen zweiten Versuch stehen

function passwortSeite() {
  const host = authScreen(`<form class="auth-form" id="f-offline" novalidate>
    <h2>${esc(t('Stammbaum öffnen'))}</h2>
    <p class="muted">${esc(t('Gib das Passwort dieser Datei ein. Du kannst alles ansehen, aber nichts ändern.'))}</p>
    ${pwField('password', t('Passwort'), 'off')}
    <p class="auth-msg" hidden></p>
    <button type="submit" class="btn primary big">${esc(t('Öffnen'))}</button>
    <p class="muted small ft-stand">${esc(F.text())}</p>
  </form>`);
  const form = $('#f-offline', host);
  form.onsubmit = e => {
    e.preventDefault();
    if (!form.password.value) { showMsg(form, t('Bitte das Passwort eingeben.'), 'err', [form.password]); return; }
    submitting(form, async btn => {
      btn.textContent = t('Wird geöffnet …');
      try { await oeffnen(form.password.value); } catch (err) {
        if (err.name !== 'OperationError') console.error(err);
        // Falsches Passwort und veränderte Datei sind nicht zu unterscheiden; eine abgebrochene Kopie schon (datenLesen)
        showMsg(form, err.name === 'OperationError' ? t('Das Passwort stimmt nicht. Achte auf Groß- und Kleinschreibung.')
          : t('Die Datei ist beschädigt oder unvollständig. Bitte kopiere sie noch einmal oder erstelle sie neu.'), 'err', [form.password]);
      }
    });
  };
}

async function oeffnen(passwort) {
  daten ||= datenLesen(kopf);
  if (!daten) throw new Error('unvollständig'); // i18n-ignore (nur Konsole)
  const { angaben: { ich, stammbaum, fotos }, foto } = await entschluesseln(passwort, kopf, daten);
  daten = null;
  document.querySelectorAll('script.ft-daten').forEach(x => x.remove()); // Speicher freigeben
  if (!stammbaum.media.length) F.ohne.push('media');

  // ----- Ersatz für den Server (siehe St.offline() in store.js) -----
  const nachPfad = new Map(fotos.map(f => [f.pfad, f])), adressen = new Map(), blobs = new Map();
  F.api = async (method, url) => {
    if (method === 'GET' && url === '/api/me') return { user: { ...ich, lang: getLang() }, perms: {} };
    if (method === 'GET' && url === '/api/tree') return stammbaum;
    throw Object.assign(new Error(t('Das geht in der Offline-Datei nicht.')), { status: 404 });
  };
  /** Adresse eines Fotos im Arbeitsspeicher (erst beim ersten Zeigen angelegt) */
  F.url = pfad => {
    if (!adressen.has(pfad)) {
      const f = nachPfad.get(pfad);
      if (!f) return '';
      const b = foto(f), u = URL.createObjectURL(b);
      adressen.set(pfad, u);
      blobs.set(u, b);
    }
    return adressen.get(pfad);
  };
  F.foto = url => blobs.get(url) || null;
  F.menue = menue;
  // Platzhalter für Ausgeblendete kam in der Sprache des Erstellers
  const platzhalter = () => { for (const p of stammbaum.persons) if (p.anonymized) p.first_name = t('Lebende Person'); };
  platzhalter();
  St.on('lang', platzhalter);

  $('#auth').remove();
  $('#app').hidden = false;
  $('#view').removeAttribute('hidden');
  document.documentElement.classList.add('offline');
  const band = document.createElement('div');
  band.className = 'offline-band no-print';
  document.body.append(band);
  const beschriften = () => { band.textContent = F.text(); };
  beschriften();
  St.on('lang', beschriften);
  await import('../app.js');
}

// ---------- Menü unten in der Seitenleiste (statt des Benutzermenüs) ----------

const THEMEN = [['', N_('Automatisch')], ['light', N_('Hell')], ['dark', N_('Dunkel')]];
function menue(el) {
  el.innerHTML = `<button class="user-btn" type="button" aria-haspopup="menu"><span class="user-ava">${icon('settings', 15)}</span>
    <span class="user-txt"><b>${esc(t('Darstellung'))}</b><small>${esc(t('Sprache'))}</small></span>${icon('more', 16)}</button>`;
  const btn = $('.user-btn', el), root = document.documentElement;
  const wahl = (label, on, onClick) => ({ label: on ? `${label} ✓` : label, onClick });
  btn.onclick = () => popupMenu(btn, [
    ...LANGS.map(l => wahl(l.name, l.id === getLang(), () => switchLanguage(l.id).catch(errorToast))), '-',
    ...THEMEN.map(([k, l]) => wahl(t(l), (root.dataset.theme || '') === k, () => { if (k) root.dataset.theme = k; else delete root.dataset.theme; })), '-',
    { label: t('Stammbaum schließen'), icon: 'logout', onClick: () => location.reload() },
  ], { up: true });
}

if (F.ok) { // sonst steht schon der Hinweis auf einen neueren Browser da (Vorspann)
  rememberLang(kopf.sprache); // nur im flüchtigen Speicher (Vorspann)
  await setLang(kopf.sprache);
  const aus = St.on('lang', () => { if (S.loaded) aus(); else passwortSeite(); });
  passwortSeite();
}
