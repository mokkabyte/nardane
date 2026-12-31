// Beim Update offene Seiten: laden sich beim nächsten Tippen einmal selbst neu, ohne Getipptes zu verlieren.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { umgebung, DEMO } from './helfer/umgebung.mjs';
import { launch, openPage, KEIN_BROWSER } from './helfer/browser.mjs';

const VER = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url))).version;
const browser = await launch();
const skip = !browser && KEIN_BROWSER;
let u;
before(async () => { u = await umgebung(); });
after(async () => { await browser?.close(); await u?.ende(); });

test('Startseite lädt alle Module unter dem Pfad der Version; Adressen und 304 tragen dieselbe CSP', async () => {
  const g = u.gast(), r = await g.get('/');
  assert.ok(r.text.includes(`src="/v${VER}/js/app.js"`));
  assert.doesNotMatch(r.text, /["']\/js\//);
  assert.equal((await g.get(`/v${VER}/js/app.js`)).status, 200);
  assert.equal((await g.get('/irgendeine/seite')).text, r.text);
  assert.equal((await g.get('/index.html')).text, r.text);
  const c = await g.get('/', { 'If-None-Match': r.headers.get('etag') });
  assert.equal(c.status, 304);
  assert.equal(c.headers.get('content-security-policy'), r.headers.get('content-security-policy'));
});

test('Versionspfad öffnet nichts außerhalb von /js', async () => {
  for (const p of [`/v${VER}/js/../../server.mjs`, `/v${VER}/js/%2e%2e/%2e%2e/server.mjs`, `/v${VER}/lib/db.mjs`, `/v${VER}/js/..%2f..%2fpackage.json`]) assert.doesNotMatch((await u.gast().get(p)).text, /createServer|TreeDB|"scripts"/, p);
});

for (const [name, pfad] of [['einer Fassung ohne Versionspfad', '/js/'], ['einer älteren Version', '/v0.9.9/js/']]) {
  test(`Offene Seite von ${name}: lädt einmal neu und zeigt die gewünschte Ansicht`, { skip }, async () => {
    const page = await openPage(browser, u.url, { email: DEMO.contributor, password: DEMO.password, device: 'handy' });
    let laden = 0;
    // Erste Auslieferung wie von der alten Version, danach die echte
    await page.route(x => new URL(x).pathname === '/', async r => {
      if (laden++) return r.continue();
      const a = await r.fetch(), { 'content-security-policy': _c, 'content-encoding': _e, 'content-length': _l, ...headers } = a.headers();
      return r.fulfill({ status: 200, headers, body: (await a.text()).replaceAll(`/v${VER}/js/`, pfad) });
    });
    // Die Startansicht hatte die alte Seite schon geladen
    await page.route(`${u.url}${pfad}views/home.js`, async r => r.fulfill({ contentType: 'text/javascript', body: await (await fetch(`${u.url}/v${VER}/js/views/home.js`)).text() }));
    await page.goto(`${u.url}/#/home`);
    await page.waitForSelector('.home-hero');
    assert.equal(laden, 1);
    await page.waitForTimeout(3500); // auch das Vorladen der Ansichten darf nicht von selbst neu laden
    assert.equal(laden, 1);
    await page.evaluate(() => { location.hash = '#/family'; });
    await page.waitForSelector('.fam-stage .pcard-name', { timeout: 15000 });
    assert.equal(laden, 2, 'genau ein Neuladen');
    assert.equal(await page.evaluate(() => performance.getEntriesByType('resource').some(x => x.name.includes('/js/views/family.js') && !x.name.includes('/v'))), false);
    await page.waitForTimeout(800);
    assert.equal(laden, 2, 'keine Schleife');
    await page.context().close();
  });
}

test('Bleibt der alte Stand hängen, kommt ein Hinweis statt einer Schleife', { skip }, async () => {
  const page = await openPage(browser, u.url, { email: DEMO.contributor, password: DEMO.password, device: 'handy' });
  let laden = 0;
  await page.route(x => new URL(x).pathname === '/', async r => {
    laden++;
    const a = await r.fetch(), { 'content-security-policy': _c, 'content-encoding': _e, 'content-length': _l, ...headers } = a.headers();
    return r.fulfill({ status: 200, headers, body: (await a.text()).replaceAll(`/v${VER}/js/`, '/js/') });
  });
  await page.goto(`${u.url}/#/family`);
  await page.waitForSelector('#view .empty h3');
  assert.match(await page.textContent('#view'), /Neue Version/);
  await page.waitForTimeout(800);
  assert.equal(laden, 2);
  await page.context().close();
});
