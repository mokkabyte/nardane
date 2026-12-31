// Merkt sich je Browser, welche Version der Benutzer in „Neuigkeiten“ schon gesehen hat (Punkt in der Seitenleiste).
import { APP_VERSION, CHANGELOG } from './changelog.js';
import { versionCmp } from './versionen.js';

const KEY = 'ft.newsSeen';
const read = () => { try { return localStorage.getItem(KEY) || ''; } catch { return APP_VERSION; } };

/** Gibt es Neuigkeiten, die dieser Browser noch nicht gezeigt hat? */
export const hasUnseenNews = () => versionCmp(APP_VERSION, read()) > 0;

/** Neueste Version, die seit dem letzten Besuch dazukam (für den Hinweis nach einem Update), sonst null. */
export function freshRelease() {
  const seen = read();
  if (!seen) return null; // Erstbesuch: kein Update-Hinweis, nur der Punkt
  // Nummer, die es hier nicht gibt (z. B. nach dem Rückweg auf eine ältere Version): still neu merken
  if (!CHANGELOG.some(v => v.version === seen)) { markNewsSeen(); return null; }
  return versionCmp(APP_VERSION, seen) > 0 ? CHANGELOG[0] : null;
}

export function markNewsSeen() {
  try { localStorage.setItem(KEY, APP_VERSION); } catch { /* egal */ }
  document.querySelector('.sb-news')?.classList.remove('unseen');
}
