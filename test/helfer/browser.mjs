// Browser für Oberflächentests/Screenshots. Playwright ist keine Projektabhängigkeit; ohne Browser überspringen sich die Tests.
//   npm install --no-save playwright-core && npx playwright-core install chromium
// Liegt es woanders: FT_PLAYWRIGHT=<Ordner von playwright-core>, Systembibliotheken für Chromium: FT_CHROMELIBS=<Ordner>.
// Beides kann auch test/helfer/lokal.mjs setzen (eigene Pfade dieses Rechners, nicht veröffentlicht).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

try { await import('./lokal.mjs'); } catch (e) { if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e; }

/** Grund für übersprungene Tests. */
export const KEIN_BROWSER = 'no browser – see CONTRIBUTING.md, “Browser tests”';
const require = createRequire(import.meta.url);
export function chromiumPath() {
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(os.homedir(), '.cache/ms-playwright');
  for (const d of fs.existsSync(root) ? fs.readdirSync(root).sort().reverse() : []) {
    for (const f of ['chrome-linux64/chrome', 'chrome-linux/chrome']) { const p = path.join(root, d, f); if (/^chromium-/.test(d) && fs.existsSync(p)) return p; }
  }
  return null;
}
export function playwright() {
  for (const p of [process.env.FT_PLAYWRIGHT, 'playwright-core', 'playwright'].filter(Boolean)) {
    try { return require(p); } catch { /* nächster Ort */ }
  }
  return null;
}
/** Chromium starten. null = kein Browser da. */
export async function launch() {
  const pw = playwright(), executablePath = chromiumPath();
  if (!pw || !executablePath) return null;
  const libs = process.env.FT_CHROMELIBS;
  const env = { ...process.env, ...(libs ? { LD_LIBRARY_PATH: [libs, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':') } : {}) };
  return pw.chromium.launch({ executablePath, env });
}
export const VIEWPORTS = {
  desktop: { viewport: { width: 1440, height: 900 } },
  tablet: { viewport: { width: 820, height: 1180 }, hasTouch: true },
  handy: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};
/** Angemeldete Seite öffnen; sammelt Konsolenfehler, Seitenfehler und fehlgeschlagene Antworten in page.fehler. */
export async function openPage(browser, url, { email, password, device = 'desktop', theme = 'light', lang = 'de' } = {}) {
  const ctx = await browser.newContext({ ...VIEWPORTS[device], locale: { de: 'de-DE', en: 'en-GB', tr: 'tr-TR' }[lang], timezoneId: 'Europe/Berlin', colorScheme: theme, serviceWorkers: 'block' });
  await ctx.addInitScript(([l, th]) => { try { localStorage.setItem('ft.lang', l); localStorage.setItem('ft.theme', th); } catch { /* egal */ } }, [lang, theme]);
  if (email) {
    const r = await ctx.request.post(`${url}/api/auth/login`, { headers: { 'X-FT': '1' }, data: { email, password } });
    if (!r.ok()) throw new Error(`Login ${email}: ${r.status()}`);
  }
  const page = await ctx.newPage();
  page.fehler = [];
  page.on('console', m => { if (m.type() === 'error') page.fehler.push(`console: ${m.text()}`); });
  page.on('pageerror', e => page.fehler.push(`pageerror: ${e.message}`));
  page.on('response', r => { if (r.status() >= 400) page.fehler.push(`${r.status()} ${r.url()}`); });
  return page;
}
