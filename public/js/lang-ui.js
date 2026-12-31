// Sprachwahl: Benutzermenü, Anmeldeseite und Einstellungen. Wechsel = speichern (Konto + Browser) und neu laden.
import * as St from './store.js';
import { S } from './store.js';
import { esc, icon, popupMenu } from './ui.js';
import { LANGS, getLang, setLang, rememberLang, markLangPicked, t } from './i18n.js';

export const langName = (l = getLang()) => (LANGS.find(x => x.id === l) || LANGS[0]).name;

export async function switchLanguage(l) {
  if (!LANGS.some(x => x.id === l) || l === getLang()) return;
  rememberLang(l);
  // Offline-Datei: ohne Neuladen, sonst müsste man das Passwort noch einmal eingeben
  if (St.offline()) { await setLang(l); St.emit('lang'); return; }
  if (S.me?.user) {
    try { await St.api('PUT', '/api/me', { lang: l }); } catch { /* im Browser gemerkt – reicht fürs Erste */ }
  } else markLangPicked(l); // Anmelde-/Einladungsseite: nach dem Anmelden ins Konto übernehmen (app.js boot)
  location.reload();
}

/** Auswahlmenü an einem Knopf. */
export function chooseLanguage(anchor, opts = { up: true }) {
  popupMenu(anchor, LANGS.map(l => ({ label: l.id === getLang() ? `${l.name} ✓` : l.name, onClick: () => switchLanguage(l.id) })), opts);
}

/** Kleine Umschaltung „Deutsch · English · Türkçe“ (Anmeldeseite). */
export function langLinks() {
  return `<nav class="lang-links" aria-label="${esc(t('Sprache'))}">${icon('globe', 13)}${LANGS.map(l => (l.id === getLang()
    ? `<b aria-current="true">${esc(l.name)}</b>` : `<button type="button" class="link" data-lang="${l.id}" lang="${l.id}">${esc(l.name)}</button>`)).join('<span aria-hidden="true">·</span>')}</nav>`;
}
export function bindLangLinks(root) {
  root.querySelectorAll('[data-lang]').forEach(b => { b.onclick = () => switchLanguage(b.dataset.lang); });
}
