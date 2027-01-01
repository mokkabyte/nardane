// „Ansehen ohne Installation“: packt die erfundene Familie der Demo in eine einzige HTML-Datei und öffnet sie zur Probe mit dem Passwort.
//   node tools/demo-file.mjs <Datei.html>    braucht einen Browser, siehe test/helfer/browser.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DEMO } from '../lib/demo.mjs';
import { launch, openPage, KEIN_BROWSER } from '../test/helfer/browser.mjs';
import { startServer } from '../test/helfer/server.mjs';

/** Angemeldete Seite der Demo, ohne Hinweis auf Neuigkeiten und ohne Seitenleiste mit Angaben zur Person. */
export async function demoSeite(browser, srv, lang, opts = {}) {
  const page = await openPage(browser, srv.url, { email: DEMO.admin, password: DEMO.password, lang, ...opts });
  await page.addInitScript(() => { localStorage.setItem('ft.inspector', '0'); localStorage.setItem('ft.newsSeen', '99'); });
  await page.request.put(`${srv.url}/api/me`, { headers: { 'X-FT': '1' }, data: { lang } });
  return page;
}

/** Die Demo über „View without internet“ herunterladen und die Datei wie nach einem Doppelklick öffnen. Das Passwort steht in der README. */
export async function demoDatei(browser, srv, datei) {
  const page = await demoSeite(browser, srv, 'en');
  await page.goto(`${srv.url}/#/settings`);
  await page.click('#st-offline');
  for (const feld of ['password', 'password2']) await page.fill(`.modal [name=${feld}]`, DEMO.password);
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 180000 }), page.click('.modal-foot .primary')]);
  await dl.saveAs(datei);
  if (page.fehler.length) throw new Error(page.fehler.join(' · '));
  await page.context().close();
  const probe = await browser.newPage();
  await probe.goto(pathToFileURL(datei).href);
  await probe.fill('#f-offline [name=password]', DEMO.password);
  await probe.click('#f-offline [type=submit]');
  await probe.waitForSelector('.home-hero');
  await probe.context().close();
  console.log(`${datei} (${(fs.statSync(datei).size / 1e6).toFixed(1)} MB)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) throw new Error('Aufruf: node tools/demo-file.mjs <Datei.html>');
  const browser = await launch();
  if (!browser) throw new Error(KEIN_BROWSER);
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-datei-'));
  let srv = null;
  try {
    srv = await startServer(ordner, { env: { FT_DEMO: '1' } });
    await demoDatei(browser, srv, path.resolve(process.argv[2]));
  } finally {
    await browser.close();
    await srv?.stop();
    fs.rmSync(ordner, { recursive: true, force: true });
  }
}
