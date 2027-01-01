// Was jemand beim ersten Ausprobieren trifft: GEDCOM-Datei mit Fotos, Demo und echtes Konto, Betrieb ohne E-Mail, Links, Kartendienst.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { umgebung, DEMO as KONTEN } from './helfer/umgebung.mjs';
import { startServer, client, freePort } from './helfer/server.mjs';
import { launch, openPage, KEIN_BROWSER } from './helfer/browser.mjs';
import { DEMO } from '../lib/demo.mjs';
import { lt } from '../lib/i18n.mjs';
import * as backup from '../lib/backup.mjs';
import { mediaUrl } from '../public/js/store.js';

const ROOT = path.resolve(import.meta.dirname, '..'), PW = 'Drei-Kerne-im-Apfel-7';
const browser = await launch(), ohne = { skip: !browser && KEIN_BROWSER };
const wege = [], server = [];
const ordner = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-nutzung-')); wege.push(d); return d; };
const start = async (d, env = {}) => { const s = await startServer(d, { env }); server.push(s); return s; };
const node = (args, env = {}) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', ...args], { cwd: ROOT, env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' });
/** Frische Installation mit einem Administrator aus der Umgebung */
const echt = async (env = {}, email = 'erika@example.org') => { const d = ordner(), s = await start(d, { FT_ADMIN_EMAIL: email, FT_ADMIN_PASSWORD: PW, ...env }), c = client(s.url); await c.login(email, PW); return { d, s, c }; };
let u, admin;
before(async () => { u = await umgebung(); admin = await u.als('admin'); });
after(async () => { await browser?.close(); await u?.ende(); for (const s of server) await s.stop(); for (const d of wege) fs.rmSync(d, { recursive: true, force: true }); });

// ---------- GEDCOM-Datei mit Fotos ----------

test('Adresse einer Mediendatei: ab dem Medienordner und nie hinaus', () => {
  for (const [pfad, soll] of [['media/a.jpg', '/media/a.jpg'], ['/media/a.jpg', '/media/a.jpg'], ['bilder/oma.jpg', '/media/bilder/oma.jpg'], ['../../x/oma.jpg', '/media/x/oma.jpg'],
    ['bilder/Oma #1 100%?.jpg', '/media/bilder/Oma %231 100%25%3F.jpg'], ['C:\\Fotos\\oma.jpg', '/media/C:%5CFotos%5Coma.jpg'], ['https://example.org/a.jpg?x=1#y', 'https://example.org/a.jpg?x=1#y'], ['', '']]) assert.equal(mediaUrl(pfad), soll);
});

const GED = `0 HEAD\n1 SOUR ANDERES\n1 CHAR UTF-8
0 @M1@ OBJE\n1 FILE bilder/oma.png\n0 @M2@ OBJE\n1 FILE ..\\bilder\\Opa #1.png\n0 @M3@ OBJE\n1 FILE C:\\Fotos\\tante.jpg\n0 @M4@ OBJE\n1 FILE bilder/fehlt.jpg
0 @I1@ INDI\n1 NAME Dora /Bildhauer/\n1 SEX F\n1 BIRT\n2 DATE 12 MAR 1950\n1 OBJE @M1@\n1 FAMS @F1@
0 @I2@ INDI\n1 NAME Emil /Bildhauer/\n1 SEX M\n1 OBJE @M2@\n1 FAMS @F1@
0 @I3@ INDI\n1 NAME Frida /Bildhauer/\n1 SEX F\n1 OBJE @M3@\n1 FAMC @F1@
0 @I4@ INDI\n1 NAME Gustav /Bildhauer/\n1 SEX M\n1 OBJE @M4@\n1 FAMC @F1@
0 @F1@ FAM\n1 HUSB @I2@\n1 WIFE @I1@\n1 CHIL @I3@\n1 CHIL @I4@\n0 TRLR\n`;
/** Fremde GEDCOM-Datei eingelesen, die Bilder wie im README in den Medienordner kopiert */
async function mitFotos() {
  const e = await echt();
  assert.equal((await e.c.call('POST', '/api/import/gedcom?mode=add', Buffer.from(GED))).status, 200);
  fs.mkdirSync(path.join(e.d, 'media/bilder'));
  for (const n of ['oma.png', 'Opa #1.png']) fs.copyFileSync(path.join(u.dir, 'media/demo-0.png'), path.join(e.d, 'media/bilder', n));
  return { ...e, baum: (await e.c.get('/api/tree')).json };
}

test('GEDCOM: hineinkopierte Bilder erscheinen, auch für Verwandte, und kommen in die Sicherung; fehlende melden nichts', async () => {
  const { d, s, c, baum } = await mitFotos(), adresse = n => mediaUrl(baum.media.find(m => m.file.includes(n)).file);
  assert.deepEqual(baum.media.map(m => m.file).sort(), ['C:\\Fotos\\tante.jpg', 'bilder/Opa #1.png', 'bilder/fehlt.jpg', 'bilder/oma.png']);
  const profil = (await c.post('/api/profiles', { name: 'Alles', rules: [{ root_person_id: null, scope: 'all', up: 0, down: null, partners: 1, hide_living: 0 }] })).json;
  const link = (await c.post('/api/users/invite', { email: 'tante@example.org', name: 'Tante', role: 'viewer', profiles: [profil.id], send_mail: false })).json.invite_url, gast = client(s.url);
  assert.equal((await gast.post('/api/auth/invite/accept', { token: link.split('/').pop(), name: 'Tante', password: PW })).status, 200);
  for (const wer of [c, gast]) {
    for (const n of ['oma', 'Opa']) assert.deepEqual([(await wer.get(adresse(n))).status, (await wer.get(adresse(n))).headers.get('content-type')], [200, 'image/png'], n);
    for (const n of ['fehlt', 'tante']) assert.equal((await wer.get(adresse(n))).status, 404, n);
  }
  const r = await backup.createBackup({ dataDir: d });
  assert.deepEqual([r.media_files, r.missing_files], [2, 0]);
});

test('Nicht ladbare Bilder: Initialen bei Personen, sonst ein ruhiges Zeichen, nirgends ein kaputtes Symbol', ohne, async () => {
  const { s, baum } = await mitFotos(), id = n => baum.persons.find(p => p.first_name === n).id;
  const page = await openPage(browser, s.url, { email: 'erika@example.org', password: PW });
  const kaputt = () => page.$$eval('img', b => b.filter(i => i.getAttribute('src') !== null && i.complete && !i.naturalWidth).map(i => i.outerHTML));
  const zeige = async (weg, sel) => { await page.goto('about:blank'); await page.goto(`${s.url}/#/${weg}`); await page.waitForSelector(sel); await page.waitForTimeout(400); assert.deepEqual(await kaputt(), [], weg); };
  await zeige(`family/${id('Frida')}`, '.fam-stage .pcard');
  assert.equal(await page.locator(`.fam-stage .pcard[data-pid="${id('Frida')}"] .mono`).textContent(), 'FB');
  assert.equal(await page.locator(`.fam-stage .pcard[data-pid="${id('Dora')}"] img.avatar`).count(), 1, 'vorhandenes Foto bleibt');
  await zeige('persons', '#view .avatar');
  await zeige('tree', '.tcard .mono');
  await zeige('home', '#view > *');
  await zeige('media', '.media-card img');
  assert.equal(await page.locator('.media-card img[src^="data:image/svg"]').count(), 2);
  await page.locator('.media-card', { hasText: 'Gustav' }).click();
  await page.waitForSelector('.media-big img[src^="data:image/svg"]');
  assert.deepEqual(await kaputt(), []);
  await zeige(`reports?type=person&person=${id('Gustav')}`, '#rp-paper');
  assert.equal(await page.locator('.rp-photo').count(), 0);
  await zeige(`charts?type=pedigree&person=${id('Gustav')}&photos=1`, '.ch-paper svg');
  await page.waitForFunction(() => [...document.querySelectorAll('.ch-paper image')].every(i => !/fehlt|C:/.test(i.getAttribute('href'))), null, { timeout: 3000 });
  assert.deepEqual(page.fehler.filter(f => /pageerror/.test(f)), []);
  await page.context().close();
});

// ---------- Demo und echtes Konto ----------

test('Echtes Konto mit der Adresse der Demo bleibt echt, auch nach dem Neustart und nach dem Einlesen eines Demo-Exports', async () => {
  const demo = await start(ordner(), { FT_DEMO: '1' }), dc = client(demo.url);
  await dc.login(DEMO.admin, DEMO.password);
  const daten = (await dc.get('/api/export/json')).json;
  const env = { MAIL_TRANSPORT: 'file' }, { d, s, c } = await echt(env, DEMO.admin);
  const pruefe = async (url, wer) => assert.deepEqual([(await client(url).get('/api/setup')).json, (await wer.get('/api/me')).json.demo, (await wer.get('/api/me')).json.mail], [{ needed: false, mail: true }, undefined, true]);
  await pruefe(s.url, c);
  assert.equal((await c.post('/api/import/json', daten)).status, 200);
  await pruefe(s.url, c);
  await s.stop();
  const s2 = await start(d, env), c2 = client(s2.url);
  await c2.login(DEMO.admin, PW);
  await pruefe(s2.url, c2);
});

test('Schalter --demo: füllt den Ordner ohne weitere Einstellungen', async () => {
  const d = path.join(ordner(), 'demo'), kind = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.mjs', '--demo'], { cwd: ROOT, env: { PATH: process.env.PATH, FT_DATA: d, PORT: String(await freePort()), FT_BACKUPS: '0' } });
  let log = '';
  for (const s of [kind.stdout, kind.stderr]) s.on('data', x => { log += x; });
  for (let i = 0; i < 300 && kind.exitCode == null && !log.includes('http://'); i++) await new Promise(r => setTimeout(r, 100));
  kind.kill();
  assert.ok(log.includes(lt('Demo angelegt: {n} erfundene Personen. Die Zugänge stehen auf der Anmeldeseite.', { n: 95 })), log);
  assert.ok(fs.existsSync(path.join(d, 'familytree.db')));
});

test('Neue Dateien im Datenordner sind nur für den Benutzer des Servers lesbar', { skip: process.platform === 'win32' }, async () => {
  const d = path.join(ordner(), 'neu'), s = await start(d, { FT_DEMO: '1' });
  for (const f of ['.', 'familytree.db', 'media', `media/${fs.readdirSync(path.join(d, 'media'))[0]}`]) assert.equal(fs.statSync(path.join(d, f)).mode & 0o077, 0, f);
  await s.stop();
});

// ---------- Ohne E-Mail, Links ----------

test('Anmeldeseite verspricht nur dann eine E-Mail, wenn der Server eine schicken kann', ohne, async () => {
  const mit = await start(ordner(), { FT_ADMIN_EMAIL: 'erika@example.org', FT_ADMIN_PASSWORD: PW, MAIL_TRANSPORT: 'file' });
  assert.equal((await client(mit.url).get('/api/setup')).json.mail, true);
  assert.equal((await client(u.url).get('/api/setup')).json.mail, false);
  for (const [url, mail] of [[mit.url, true], [u.url, false]]) {
    const page = await openPage(browser, url, { device: 'handy' });
    await page.goto(url);
    await page.waitForSelector('#f-login');
    assert.equal(await page.locator('#to-link').count(), mail ? 1 : 0);
    await page.fill('#f-login [name=email]', 'tante@example.org');
    await page.click('#to-forgot');
    assert.equal(await page.locator('#f-forgot [type=submit]').count(), mail ? 1 : 0);
    assert.equal(/Bitte den Administrator um einen Link/.test(await page.innerText('#f-forgot')), !mail);
    await page.click('#f-forgot [data-to=login]');
    assert.equal(await page.inputValue('#f-login [name=email]'), 'tante@example.org');
    assert.deepEqual(page.fehler.filter(f => !/401/.test(f)), []);
    await page.context().close();
  }
});

test('Links auf „localhost“: Hinweis im Einladungsfenster und beim Notausgang, nicht mit eigener Adresse', ohne, async () => {
  await admin.post('/api/users/invite', { email: 'oma@example.org', name: 'Oma Fern', role: 'viewer', profiles: [], send_mail: false });
  const page = await openPage(browser, u.url, { email: KONTEN.admin, password: KONTEN.password });
  // Antwort wie unter der Adresse der Familie
  let fern = false;
  await page.route('**/api/users/*/resend', async r => { const a = await r.fetch(), j = await a.json(); await r.fulfill({ response: a, json: fern ? { ...j, invite_url: j.invite_url.replace(/^http:\/\/[^/]+/, 'https://baum.example.org') } : j }); });
  for (const x of [false, true]) {
    fern = x;
    await page.goto('about:blank');
    await page.goto(`${u.url}/#/users`);
    const zeile = page.locator('tr[data-uid]', { hasText: 'Oma Fern' });
    await zeile.locator('[data-menu]').click();
    await page.locator('.pop-menu button', { hasText: /Link|Einladung/ }).first().click();
    if (await page.locator('.modal-foot .primary').count()) await page.click('.modal-foot .primary');
    await page.waitForSelector('#ir-url');
    assert.equal(/funktioniert nur auf diesem Computer/.test(await page.innerText('.invite-result')), !fern, await page.inputValue('#ir-url'));
  }
  await page.context().close();
  const link = env => node(['lib/reset-link.mjs', KONTEN.viewer], { FT_DATA: u.dir, ...env }).stdout;
  assert.match(link({}), /localhost:\d+\/#\/reset\/[^\n]+\n.*APP_URL.*localhost/);
  assert.doesNotMatch(link({ APP_URL: 'https://baum.example.org' }), /localhost/);
});

test('Person löschen: Der Dialog sagt, dass es sich zurücknehmen lässt, und das stimmt', ohne, async () => {
  for (const [rolle, wort] of [['admin', /Unter „Änderungen“ lässt sich das rückgängig machen/], ['editor', /Ein Administrator kann das unter „Änderungen“ rückgängig machen/]]) {
    const p = (await (await u.als(rolle)).post('/api/persons', { first_name: 'Weg', last_name: rolle })).json, page = await openPage(browser, u.url, { email: KONTEN[rolle], password: KONTEN.password });
    await page.goto(`${u.url}/#/family/${p.id}`);
    await page.waitForSelector(`.fam-stage [data-pid="${p.id}"]`);
    await page.click('#inspector [data-act=delete]');
    const text = await page.innerText('.modal');
    assert.match(text, wort);
    assert.doesNotMatch(text, /nicht rückgängig/);
    await page.click('.modal-foot .danger');
    await page.waitForFunction(id => !location.hash.includes(id), p.id);
    const zeile = (await admin.get('/api/changes?limit=20')).json.find(c => c.entity === 'persons' && c.action === 'delete');
    assert.equal((await admin.post(`/api/changes/${zeile.batch_id}/undo`, { ts: zeile.ts })).status, 200);
    assert.equal((await admin.get(`/api/persons/${p.id}`)).status, 200);
    await page.context().close();
  }
});

// ---------- Kartendienst ----------

test('Kartendienst und Suche: Voreinstellung, eigener Dienst, abgeschaltet; Unsinn bricht den Start ab', async () => {
  const lage = async s => { const c = client(s.url); await c.login(KONTEN.admin, KONTEN.password); return [(await c.get('/api/me')).json.map, /unpkg\.com/.test((await c.get('/')).headers.get('content-security-policy'))]; };
  assert.deepEqual(await lage(u), [{ tiles: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', attribution: '', geocoder: 'https://nominatim.openstreetmap.org/search' }, true]);
  const eigen = { FT_TILE_URL: 'https://tiles.example.org/{z}/{x}/{y}.png', FT_TILE_ATTRIBUTION: '© Beispiel', FT_GEOCODER_URL: 'https://geo.example.org/search?key=1' };
  await u.stopServer();
  for (const [env, soll] of [[eigen, [{ tiles: eigen.FT_TILE_URL, attribution: '© Beispiel', geocoder: eigen.FT_GEOCODER_URL }, true]], [{ FT_TILE_URL: '0', FT_GEOCODER_URL: 'aus' }, [{ tiles: '', attribution: '', geocoder: '' }, false]]]) {
    const s = await start(u.dir, env);
    assert.deepEqual(await lage(s), soll);
    await s.stop();
  }
  await u.neustart(); admin = await u.als('admin');
  for (const [k, v] of [['FT_TILE_URL', 'https://tiles.example.org/karte.png'], ['FT_TILE_URL', 'tiles.example.org/{z}/{x}/{y}'], ['FT_GEOCODER_URL', 'javascript:alert(1)']]) {
    const r = node(['server.mjs'], { FT_DATA: ordner(), PORT: '1', [k]: v });
    assert.equal(r.status, 1, v);
    assert.ok(r.stderr.includes(k) && r.stderr.includes(v), r.stderr);
  }
});

test('Karte im Browser: Quellenangabe mit Verweis, eigener Dienst, Suche nur dort, abgeschaltet ohne Reste', ohne, async () => {
  let karte;
  const seite = async () => {
    const page = await openPage(browser, u.url, { email: KONTEN.admin, password: KONTEN.password });
    await page.route('**/api/me', async r => { const a = await r.fetch(), j = await a.json(); await r.fulfill({ response: a, json: { ...j, map: { ...j.map, ...karte } } }); });
    await page.addInitScript(() => {
      const ding = new Proxy(() => {}, { get: (_, k) => (k === 'then' ? undefined : k === 'dragging' || k === 'touchZoom' ? { enable() {} } : k === 'getZoom' ? () => 5 : () => ding) });
      window.L = { map: () => ding, control: { zoom: () => ding }, circleMarker: () => ding, tileLayer: (url, o) => { window.__karte = { url, quelle: o.attribution }; return ding; } };
    });
    await page.goto(`${u.url}/#/places`);
    await page.click('#pl-body [data-open]');
    await page.waitForSelector('#pl-detail [data-f=lat]');
    return page;
  };
  karte = {};
  let page = await seite();
  await page.waitForFunction(() => window.__karte);
  assert.deepEqual(await page.evaluate(() => window.__karte), { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    quelle: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap-Mitwirkende</a>' });
  await page.context().close();

  karte = { tiles: 'https://tiles.example.org/{z}/{x}/{y}.png', attribution: '&copy; <a href="https://example.org/karte" onclick="x()">Beispiel</a><img src=x onerror=alert(1)> <a href="javascript:x()">böse</a> & mehr', geocoder: 'https://geo.example.org/search?key=1' };
  page = await seite();
  await page.waitForFunction(() => window.__karte);
  assert.deepEqual(await page.evaluate(() => window.__karte), { url: karte.tiles, quelle: '© <a href="https://example.org/karte" target="_blank" rel="noopener">Beispiel</a> böse &amp; mehr' });
  const gesucht = [];
  await page.route('https://geo.example.org/**', r => { gesucht.push(new URL(r.request().url())); return r.fulfill({ json: [{ lat: '1.5', lon: '2.5', display_name: 'Dort' }], headers: { 'Access-Control-Allow-Origin': '*' } }); });
  await page.click('[data-geo]');
  await page.waitForSelector('.toast.ok');
  assert.deepEqual(gesucht.map(x => [x.searchParams.get('key'), x.searchParams.get('format'), !!x.searchParams.get('q')]), [['1', 'json', true]]);
  await page.context().close();

  karte = { tiles: '', geocoder: '' };
  page = await seite();
  assert.deepEqual([await page.locator('#pl-map').count(), await page.locator('[data-geo]').count(), await page.evaluate(() => window.__karte)], [0, 0, undefined]);
  assert.deepEqual(page.fehler, []);
  await page.context().close();
  karte = { tiles: '' };
  page = await seite();
  assert.equal(await page.locator('#pl-detail a[href="https://www.openstreetmap.org/copyright"]').count(), 1, 'Quelle der Suche steht auch ohne Karte da');
  await page.context().close();
});

// ---------- Kleinigkeiten ----------

test('Handy: Beschriftungen der Familienkarten bleiben auf der Karte, das Suchfeld hat Luft für andere Schriften', ohne, async () => {
  const demo = await start(ordner(), { FT_DEMO: '1' });
  for (const lang of ['en', 'de', 'tr']) {
    const page = await openPage(browser, demo.url, { email: DEMO.admin, password: DEMO.password, lang, device: 'handy' });
    await page.request.put(`${demo.url}/api/me`, { headers: { 'X-FT': '1' }, data: { lang } });
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto(`${demo.url}/#/family`);
    await page.waitForSelector('.fam-stage .pcard-role');
    // Mit der Schrift dieses Rechners und 8 % breiter: Andere Systeme setzen breiter
    const zuBreit = await page.$$eval('.fam-stage .pcard-role', a => a.filter(e => { const r = document.createRange(); r.selectNodeContents(e); const q = r.getBoundingClientRect(), k = e.closest('.pcard').getBoundingClientRect(); return q.left + q.width * 1.08 > k.right - 1; }).map(e => e.textContent));
    assert.deepEqual(zuBreit, [], lang);
    const luft = await page.$eval('#global-search', f => { const s = getComputedStyle(f), c = document.createElement('canvas').getContext('2d'); c.font = s.font; return f.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) - c.measureText(f.placeholder).width; });
    assert.ok(luft >= 3, `${lang}: ${luft} px frei`);
    await page.context().close();
  }
});

test('Dateinamen in der Sprache der Oberfläche bzw. des Protokolls; Sicherungen beider Sprachen sind lesbar', ohne, async () => {
  const page = await openPage(browser, u.url, { email: KONTEN.admin, password: KONTEN.password, lang: 'en' });
  await admin.put('/api/me', { lang: 'en' });
  await page.goto(`${u.url}/#/settings`);
  await page.click('#st-offline');
  for (const n of ['password', 'password2']) await page.fill(`.modal [name=${n}]`, 'Sieben-Kerne-im-Apfel');
  await page.selectOption('#off-fotos', '');
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click('.modal-foot .primary')]);
  assert.match(dl.suggestedFilename(), /^Family-tree-\d{4}-\d\d-\d\d\.html$/);
  const b = path.join(u.dir, 'backups');
  fs.mkdirSync(b, { recursive: true });
  const kopf = `${(await admin.get('/api/export/json')).json.format}-2026-01-0`;
  for (const [i, l] of ['vor-import', 'before-import', 'before-replace', 'vor-ersetzen'].entries()) fs.writeFileSync(path.join(b, `${kopf}${i + 1}T02-15-00Z-${l}.tar.gz`), 'x');
  await page.goto('about:blank');
  await page.goto(`${u.url}/#/settings`);
  await page.waitForFunction(() => /before an import/.test(document.querySelector('#view').innerText));
  const text = await page.innerText('#view');
  assert.deepEqual([text.match(/before an import/g).length, text.match(/before replacing/g).length, /vor-|before-/.test(text)], [2, 2, false]);
  await admin.put('/api/me', { lang: 'de' });
  await page.context().close();
});

test('Übersetzungsprüfung bezieht jede eingetragene Sprache ein', () => {
  const d = ordner();
  for (const x of ['public/js', 'lib', 'tools', 'server.mjs', 'package.json']) fs.cpSync(path.join(ROOT, x), path.join(d, x), { recursive: true });
  const js = path.join(d, 'public/js');
  fs.cpSync(path.join(js, 'i18n/en'), path.join(js, 'i18n/fr'), { recursive: true });
  fs.writeFileSync(path.join(js, 'i18n.js'), fs.readFileSync(path.join(js, 'i18n.js'), 'utf8').replace("  { id: 'en',", "  { id: 'fr', name: 'Français', locale: 'fr-FR' },\n  { id: 'en',"));
  const lauf = () => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(d, 'tools/i18n-check.mjs')], { encoding: 'utf8' });
  assert.equal(lauf().status, 0, lauf().stdout);
  const f = path.join(js, 'i18n/fr/edit.js');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/^ {2}'Foto öffnen'.*\n/m, ''));
  assert.equal(lauf().status, 1);
  assert.match(lauf().stdout, /^ {2}fr .*Foto öffnen/m);
});

test('Neue Version nur mit Neuem für Administratoren: alle anderen bekommen weder Meldung noch Punkt noch Titel', ohne, async () => {
  const e = (version, title, admin) => ({ version, date: '2026-01-01', title: { de: title, en: title, tr: title }, items: [{ de: 'x', en: 'x', tr: 'x', admin }] });
  const liste = `export const APP_VERSION = '9.9.9'; export const CHANGELOG = ${JSON.stringify([e('9.9.9', 'Geheimer Titel', true), e('9.9.8', 'Davor', false)])};`;
  for (const [wer, sieht] of [['admin', true], ['viewer', false]]) {
    const page = await openPage(browser, u.url, { email: KONTEN[wer], password: KONTEN.password, lang: 'de' });
    await page.route('**/js/changelog.js', r => r.fulfill({ contentType: 'text/javascript', body: liste }));
    await page.addInitScript(() => { if (!sessionStorage.da) { sessionStorage.da = '1'; localStorage.setItem('ft.newsSeen', '9.9.8'); } });
    await page.goto(`${u.url}/#/home`);
    await page.reload();
    await page.waitForSelector('#app:not(.loading) #view > *');
    await page.waitForTimeout(1500);
    assert.equal((await page.textContent('body')).includes('Geheimer Titel'), sieht, wer);
    assert.equal(await page.locator('.sb-news.unseen').count(), sieht ? 1 : 0, wer);
    await page.context().close();
  }
});
