// Jede Ansicht je Rolle und Gerät: lädt, ohne JS-Fehler, ohne fehlgeschlagene Anfragen, ohne waagrechten Überlauf.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { umgebung, DEMO } from './helfer/umgebung.mjs';
import { launch, openPage, KEIN_BROWSER } from './helfer/browser.mjs';

const ADMIN = ['home', 'family', 'tree', 'persons', 'families', 'events', 'places', 'media', 'sources', 'todos', 'charts', 'reports', 'stats', 'kinship', 'check', 'settings', 'users', 'history', 'access', 'ki', 'suggestions', 'news'];
const MITGLIED = ADMIN.filter(v => !['users', 'history', 'access', 'ki'].includes(v));
const EXTERN = /unpkg|openstreetmap|tile|cdnjs|jsdelivr/; // Karte lädt aus dem Netz – im Test nicht bewerten
const browser = await launch();
let u;
before(async () => { if (browser) u = await umgebung({ env: { FT_MCP: '1' } }); });
after(async () => { await browser?.close(); await u?.ende(); });

for (const [rolle, device, views] of [['admin', 'desktop', ADMIN], ['contributor', 'handy', MITGLIED], ['viewer', 'tablet', MITGLIED]]) {
  test(`${rolle} · ${device}: ${views.length} Ansichten`, { skip: !browser && KEIN_BROWSER }, async () => {
    const page = await openPage(browser, u.url, { email: DEMO[rolle], password: DEMO.password, device });
    const probleme = [];
    for (const v of views) {
      page.fehler.length = 0;
      await page.goto(`${u.url}/#/${v}`);
      await page.waitForSelector('#view > *', { timeout: 15000 });
      await page.waitForTimeout(250);
      const ov = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (ov > 0) probleme.push(`${v}: ${ov}px Überlauf`);
      for (const f of page.fehler) if (!EXTERN.test(f) && !/ERR_(INTERNET|NAME|NETWORK|CONNECTION)/.test(f)) probleme.push(`${v}: ${f}`);
    }
    if (await page.evaluate(() => window.__xss)) probleme.push('HTML aus Daten wurde ausgeführt');
    await page.context().close();
    assert.deepEqual(probleme, []);
  });
}
