// Offline-Datei „Ohne Internet ansehen“: Rechte und Protokoll, Verschlüsselung, nichts Persönliches im Klartext, Ansehen ohne
// Netz und ohne Spuren auf dem Gerät. Geöffnet wird die fertige Datei wie beim Doppelklick (file://).
// Zusätzlich in Firefox: FT_FIREFOX=<Pfad zu firefox> [FT_FIREFOXLIBS=<Ordner mit fehlenden Bibliotheken>]
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { umgebung, DEMO } from './helfer/umgebung.mjs';
import { client } from './helfer/server.mjs';
import { launch, openPage, playwright, VIEWPORTS, KEIN_BROWSER } from './helfer/browser.mjs';
import { buildShell, OHNE_ANSICHTEN } from '../lib/offline.mjs';
import { verschluesseln, entschluesseln, RUNDEN } from '../public/js/offline/format.js';
import { NAME } from '../public/js/marke.js';

const PW = 'Drei blaue Birnen 7';
const PUBLIC = fileURLToPath(new URL('../public', import.meta.url));
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36'; // dort böte die App „Als App installieren“ an
const GERAETE = { ...VIEWPORTS, schmal: { ...VIEWPORTS.handy, viewport: { width: 360, height: 740 }, userAgent: ANDROID } };
const browser = await launch();
const skip = !browser && KEIN_BROWSER;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-offline-'));
let u, admin, baum, mitglied, datei;

before(async () => {
  u = await umgebung();
  admin = await u.als('admin');
  baum = (await admin.get('/api/tree')).json;
  const ich = u.info.me.id, fam = baum.families.find(f => f.man_id === ich || f.woman_id === ich);
  // Private Person mit eigenem Ort und Foto – beides darf ohne sie nicht in der Datei stehen
  const r = await admin.post('/api/batch', { ops: [
    { op: 'create', entity: 'persons', data: { first_name: 'Zülfikar', last_name: 'Geheimdorfer', gender: 'M', is_private: 1 } },
    { op: 'create', entity: 'children', data: { family_id: fam.id, child_id: '$0', sort: 50 } },
    { op: 'create', entity: 'places', data: { name: 'Verschwiegenhausen' } },
    { op: 'create', entity: 'events', data: { person_id: '$0', type: 'DEAT', date: '1990', place_id: '$2' } },
    { op: 'create', entity: 'media', data: { title: 'Geheimes Foto', file: 'media/demo-1.png', mime: 'image/png' } },
    { op: 'create', entity: 'media_links', data: { media_id: '$4', person_id: '$0' } },
    { op: 'create', entity: 'media', data: { title: 'Urkunde', file: 'media/demo-2.pdf', mime: 'application/pdf' } },
    { op: 'create', entity: 'media_links', data: { media_id: '$6', person_id: ich } },
    { op: 'create', entity: 'media', data: { title: 'Fehlt', file: 'media/gibt-es-nicht.jpg', mime: 'image/jpeg' } },
    { op: 'create', entity: 'media_links', data: { media_id: '$8', person_id: ich } },
    { op: 'create', entity: 'media', data: { title: 'Portrait', file: 'media/demo-3.png', mime: 'image/png' } },
    { op: 'create', entity: 'media_links', data: { media_id: '$10', person_id: ich } },
    { op: 'update', entity: 'persons', id: ich, data: { photo_id: '$10' } },
  ] });
  assert.equal(r.status, 200, r.text);
  // Mitglied mit dem Recht „Export“, für das Lebende ausgeblendet sind
  const rolle = (await admin.post('/api/roles', { name: 'Darf exportieren', can_export: true })).json;
  const profil = (await admin.post('/api/profiles', { name: 'Ohne Lebende', rules: [{ root_person_id: null, scope: 'all', up: 0, down: null, partners: 1, hide_living: 1 }] })).json;
  const ein = await admin.post('/api/users/invite', { email: 'export@example.test', name: 'Export Mitglied', role: rolle.id, profiles: [profil.id], send_mail: false });
  const c = client(u.url);
  assert.equal((await c.post('/api/auth/invite/accept', { token: ein.json.invite_url.split('/').pop(), name: 'Export Mitglied', password: DEMO.password })).status, 200);
  mitglied = { email: 'export@example.test', client: c };
  if (browser) datei = await erstellen(DEMO.admin);
});
after(async () => { await browser?.close(); await u?.ende(); fs.rmSync(tmp, { recursive: true, force: true }); });

// ---------- Helfer ----------

let nr = 0;
async function dialog(email, opts = {}) {
  const page = await openPage(browser, u.url, { email, password: DEMO.password, ...opts });
  await page.goto(`${u.url}/#/settings`);
  await page.click('#st-offline');
  await page.waitForSelector('.modal [name=password]');
  return page;
}
const ausfuellen = async (page, a = PW, b = a) => { await page.fill('.modal [name=password]', a); await page.fill('.modal [name=password2]', b); };
/** Datei über die Oberfläche erstellen → { pfad, name, text (Abschlussfenster) } */
async function erstellen(email, { fotos = true, privat = false, ...opts } = {}) {
  const page = await dialog(email, opts);
  await ausfuellen(page);
  if (!fotos) await page.selectOption('#off-fotos', '');
  if (privat) await page.check('#off-privat');
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click('.modal-foot .primary')]);
  const pfad = path.join(tmp, `${++nr}.html`);
  await dl.saveAs(pfad);
  await page.waitForSelector('.off-schritte');
  const text = await page.textContent('.modal');
  assert.deepEqual(page.fehler.filter(f => !/gibt-es-nicht|status of 404/.test(f)), []);
  await page.context().close();
  return { pfad, name: dl.suggestedFilename(), text };
}
const kopfVon = html => JSON.parse(/id="ft-kopf">([^<]*)</.exec(html)[1]);
/** Datei ohne Browser entschlüsseln */
async function entpacken(pfad, pw = PW) {
  const html = fs.readFileSync(pfad, 'utf8');
  const daten = Buffer.concat([...html.matchAll(/class="ft-daten">([^<]*)</g)].map(m => Buffer.from(m[1], 'base64')));
  return entschluesseln(pw, kopfVon(html), new Uint8Array(daten));
}
/** Datei wie per Doppelklick öffnen. page.netz: alle Anfragen außer der Datei selbst, page.verstoss: Verstöße gegen die CSP. */
async function oeffnen(pfad, { b = browser, device = 'desktop', theme = 'light', pw = PW, locale = 'fr-FR', vorher } = {}) {
  const { isMobile, ...geraet } = GERAETE[device]; // Firefox kennt isMobile nicht
  const ctx = await b.newContext({ ...geraet, ...(isMobile && b === browser ? { isMobile } : {}), colorScheme: theme, locale, acceptDownloads: true });
  await ctx.addInitScript(() => { window.__verstoss = []; document.addEventListener('securitypolicyviolation', e => window.__verstoss.push(`${e.violatedDirective} ${String(e.blockedURI).slice(0, 80)}`)); });
  if (vorher) await ctx.addInitScript(vorher);
  const page = await ctx.newPage(), url = pathToFileURL(pfad).href;
  page.netz = [];
  page.fehler = [];
  ctx.on('request', r => { if (!/^(data|blob):/.test(r.url()) && r.url().split('#')[0] !== url) page.netz.push(r.url()); });
  page.on('console', m => { if (m.type() === 'error') page.fehler.push(m.text().slice(0, 300)); });
  page.on('pageerror', e => page.fehler.push(`Seite: ${e.message}`));
  await page.goto(url);
  if (pw) {
    await page.fill('#f-offline [name=password]', pw);
    await page.click('#f-offline [type=submit]');
    await page.waitForSelector('.home-hero');
  }
  return page;
}
const gehe = async (page, hash) => {
  await page.evaluate(h => { location.hash = `#/${h}`; }, hash);
  await page.waitForFunction(v => document.querySelector('#view')?.className === `view-${v}`, hash.split(/[/?]/)[0]);
  await page.waitForTimeout(250);
};
const sauber = async page => {
  assert.deepEqual({ netz: page.netz, verstoss: await page.evaluate(() => window.__verstoss), fehler: page.fehler }, { netz: [], verstoss: [], fehler: [] });
  await page.context().close();
};

// ---------- Verschlüsselung ----------

test('Behälter: hin und zurück, falsches Passwort und veränderte Daten werden abgewiesen', async () => {
  assert.ok(RUNDEN >= 600000);
  const foto = new Blob([new Uint8Array([1, 2, 3, 250])], { type: 'image/jpeg' });
  const a = await verschluesseln('Gökkuşağı-2026 ä', { x: 'İğne' }, [{ pfad: 'foto/1', blob: foto }, { pfad: 'foto/2', blob: foto }]);
  assert.equal(a.kopf.runden, RUNDEN);
  assert.equal(Buffer.from(a.kopf.salz, 'base64').length, 16);
  assert.equal(Buffer.from(a.kopf.iv, 'base64').length, 12);
  // Dasselbe Passwort, zerlegt eingegebene Umlaute (Mac)
  const r = await entschluesseln('Gökkuşağı-2026 ä'.normalize('NFD'), a.kopf, a.daten);
  assert.equal(r.angaben.x, 'İğne');
  assert.deepEqual([...new Uint8Array(await r.foto(r.angaben.fotos[1]).arrayBuffer())], [1, 2, 3, 250]);
  await assert.rejects(entschluesseln('Gökkuşağı-2026 Ä', a.kopf, a.daten), { name: 'OperationError' });
  const kaputt = a.daten.slice();
  kaputt[40] ^= 1;
  await assert.rejects(entschluesseln('Gökkuşağı-2026 ä', a.kopf, kaputt), { name: 'OperationError' });
  // Salz und IV jedes Mal neu
  const b = await verschluesseln('Gökkuşağı-2026 ä', { x: 'İğne' });
  assert.notEqual(a.kopf.salz, b.kopf.salz);
  assert.notEqual(a.kopf.iv, b.kopf.iv);
});

// ---------- Server: Gerüst, Recht, Protokoll, private Personen ----------

test('Gerüst: ganzes Programm ohne Verwaltung, alles gesperrt, was nach außen ginge', () => {
  const { html, module } = buildShell(PUBLIC);
  for (const v of [...OHNE_ANSICHTEN.map(x => `views/${x}`), 'suggest', 'offline/erstellen']) assert.ok(!module.includes(`ft/${v}.js`), v);
  for (const v of ['app', 'store', 'views/home', 'views/family', 'views/tree', 'views/charts', 'views/reports', 'i18n/en/index', 'i18n/tr/index']) assert.ok(module.includes(`ft/${v}.js`), v);
  const csp = /Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /connect-src 'none'/);
  assert.doesNotMatch(csp, /https?:|unsafe-eval|script-src[^;]*unsafe-inline|\*/);
  // Nichts wird nachgeladen: keine Adressen in src/href/url() außer data: und Sprungmarken
  const ohneModule = html.replace(/<script type="importmap">[^<]*<\/script>/, '');
  for (const [, x] of ohneModule.matchAll(/(?:\ssrc|\shref)="([^"]*)"/g)) assert.match(x, /^(data:|#)/, x.slice(0, 80));
  for (const [, x] of ohneModule.matchAll(/url\(["']?([^"')]{1,40})/g)) assert.match(x, /^(data:|#)/, x);
});

test('Nur mit dem Recht „Export“; jede Datei steht im Änderungsprotokoll und lässt sich nicht rückgängig machen', async () => {
  const zeilen = async () => (await admin.get('/api/changes?limit=5000')).json.filter(c => c.entity === 'offline');
  const vorher = (await zeilen()).length;
  assert.equal((await u.gast().post('/api/offline')).status, 401);
  for (const rolle of ['editor', 'contributor', 'viewer']) {
    const c = await u.als(rolle);
    assert.equal((await c.post('/api/offline')).status, 403, rolle);
    assert.equal((await c.get('/api/export/json?private=1')).status, 403, rolle);
  }
  assert.equal((await zeilen()).length, vorher);
  const r = await mitglied.client.post('/api/offline');
  assert.equal(r.status, 200);
  assert.ok(r.text.includes('<!--FT-DATEN-->'));
  assert.doesNotMatch(r.headers.get('content-type'), /html/, 'als Seite nicht aufrufbar');
  assert.ok((await mitglied.client.get('/api/offline')).status >= 400);
  const [neu] = await zeilen();
  assert.equal((await zeilen()).length, vorher + 1);
  assert.deepEqual([neu.action, neu.summary, neu.user_name, neu.can_undo], ['export', 'Offline-Datei erstellt', 'Export Mitglied', false]);
  assert.equal((await admin.post(`/api/changes/${neu.batch_id}/undo`, { ts: neu.ts })).status, 409);
});

test('Stammbaumdaten ohne private Personen: für Administratoren auf Wunsch, für Mitglieder immer', async () => {
  const hat = async (c, q) => { const r = await c.get(`/api/export/json${q}`); assert.equal(r.status, 200); return /Geheimdorfer|Verschwiegenhausen|Geheimes Foto/.test(r.text); };
  assert.equal(await hat(admin, ''), true, 'Sicherung bleibt vollständig');
  assert.equal(await hat(admin, '?private=0'), false);
  for (const q of ['', '?private=0', '?private=1']) assert.equal(await hat(mitglied.client, q), false, q);
});

// ---------- Datei erstellen ----------

test('Fertige Datei: Name, Anleitung, Inhalt; im Klartext nichts Persönliches', { skip }, async () => {
  assert.equal(datei.name, `Stammbaum-${new Date().toLocaleDateString('sv', { timeZone: 'Europe/Berlin' })}.html`); // Zeitzone des Browsers, siehe openPage()
  assert.match(datei.text, /Doppelklicke auf die Datei/);
  assert.match(datei.text, /1 Foto ließ sich nicht lesen/);

  const html = fs.readFileSync(datei.pfad, 'utf8');
  assert.deepEqual(Object.keys(kopfVon(html)).sort(), ['gz', 'iv', 'laenge', 'runden', 'salz', 'sprache', 'stand', 'v']);
  // Auch hinter Base64 (Programmteile, Kopf, verschlüsselte Daten) darf nichts stehen
  const klar = [html, ...[...html.matchAll(/[A-Za-z0-9+/=]{40,}/g)].map(m => Buffer.from(m[0], 'base64').toString('utf8'))].join('\n');
  const p = baum.persons.find(x => x.id === u.info.me.id);
  const tabu = [baum.settings.tree_name, `${p.first_name} ${p.last_name}`, 'Örnekoğlu', 'Karataşlı', 'Demirkapı', 'Örnekköy', 'Unbekanntes Dorf', 'Erfundenes Familienbuch', 'Mütterliche Linie', 'Demo Admin', 'example.test', PW, p.id, '127.0.0.1:'];
  assert.ok(klar.includes('Stammbaum öffnen'), 'Prüfung greift auch in den Programmteilen');
  for (const s of tabu) assert.ok(!klar.includes(s), `im Klartext gefunden: ${s}`);

  const { angaben, foto } = await entpacken(datei.pfad);
  const { stammbaum: s, ich } = angaben;
  assert.equal(s.persons.length, baum.persons.length, 'alle außer der privaten Person');
  assert.equal(s.settings.tree_name, baum.settings.tree_name);
  assert.deepEqual(ich, { person_id: p.id, start_person_id: p.id }, 'weder Name noch E-Mail des Kontos');
  const text = JSON.stringify(angaben);
  assert.doesNotMatch(text, /Geheimdorfer|Verschwiegenhausen|Geheimes Foto|created_by|example\.test|Geburtsort klären/);
  assert.ok(!s.media.some(m => ['Urkunde', 'Fehlt'].includes(m.title)), 'nur lesbare Bilder');
  assert.ok(s.media_links.every(l => s.media.some(m => m.id === l.media_id)) && s.persons.every(x => !x.photo_id || s.media.some(m => m.id === x.photo_id)));
  assert.equal(angaben.fotos.length, 2 * s.media.length, 'je Foto groß und klein');
  const b = Buffer.from(await foto(angaben.fotos[0]).arrayBuffer());
  assert.deepEqual([b[0], b[1], foto(angaben.fotos[0]).type], [0xff, 0xd8, 'image/jpeg']);
});

test('Passwort: zu kurz, ungleich oder mit dem eigenen Namen – Meldung, nichts wird erstellt', { skip }, async () => {
  const page = await dialog(DEMO.admin);
  const anfragen = [];
  page.on('request', r => { if (/\/api\/(offline|export)/.test(r.url())) anfragen.push(r.url()); });
  for (const [a, b, text] of [['neunzeich', 'neunzeich', /mindestens 10 Zeichen/], [PW, `${PW}x`, /stimmen nicht überein/], ['Demo-sieben-Birnen', 'Demo-sieben-Birnen', /deine E-Mail-Adresse oder deinen Namen/], ['Sommer2026!', 'Sommer2026!', /zu leicht/]]) {
    await ausfuellen(page, a, b);
    await page.click('.modal-foot .primary');
    assert.match(await page.textContent('.modal .auth-msg:not([hidden])'), text);
  }
  assert.deepEqual(anfragen, []);
  await page.context().close();
});

test('Abbrechen beim Verkleinern: keine Datei, kein Eintrag im Protokoll; Netzfehler lässt die Eingaben stehen', { skip }, async () => {
  const zahl = async () => (await admin.get('/api/changes?limit=5000')).json.filter(c => c.entity === 'offline').length;
  const vorher = await zahl();
  const page = await dialog(DEMO.admin);
  let weiter = null, geladen = 0;
  page.on('download', () => { geladen++; });
  await page.route('**/media/**', async r => { await new Promise(ok => { weiter = ok; }); return r.continue().catch(() => {}); });
  await ausfuellen(page);
  await page.click('.modal-foot .primary');
  await page.waitForSelector('.modal [data-lauf]:not([hidden])');
  await page.click('.modal-foot .btn >> nth=0');
  await page.waitForSelector('.modal', { state: 'detached' });
  weiter?.();
  await page.waitForTimeout(1200);
  assert.equal(geladen, 0);
  await page.unroute('**/media/**');
  await page.route('**/media/**', r => r.abort());
  await page.click('#st-offline');
  await ausfuellen(page);
  await page.click('.modal-foot .primary');
  await page.waitForSelector('.modal .auth-msg.err:not([hidden])');
  assert.match(await page.textContent('.modal .auth-msg'), /Server nicht erreichbar/);
  assert.equal(await page.inputValue('.modal [name=password]'), PW);
  assert.equal(await zahl(), vorher);
  await page.context().close();
});

test('Escape oder Zurück beim Erstellen bricht ab: keine Datei, keine Rückfrage, die stehen bleibt; ein Tipp daneben schadet nicht', { skip }, async () => {
  for (const [device, schliessen] of [['desktop', p => p.keyboard.press('Escape')], ['handy', p => p.goBack()]]) {
    const page = await dialog(DEMO.admin, { device });
    let geladen = 0;
    page.on('download', () => { geladen++; });
    await page.route('**/media/**', async r => { await new Promise(ok => { setTimeout(ok, 150); }); return r.continue().catch(() => {}); });
    await ausfuellen(page);
    await page.click('.modal-foot .primary');
    await page.waitForSelector('.modal [data-lauf]:not([hidden])');
    await page.waitForTimeout(700);
    await page.mouse.click(3, 3);
    assert.equal(await page.locator('.modal').count(), 1);
    await schliessen(page);
    await page.waitForSelector('.modal', { state: 'detached' });
    await page.waitForTimeout(2500);
    assert.deepEqual([geladen, await page.locator('.modal').count()], [0, 0], device);
    await page.context().close();
  }
});

test('Private Personen nur auf Wunsch eines Administrators; Mitglieder bekommen die Wahl nicht', { skip }, async () => {
  const f = await erstellen(DEMO.admin, { privat: true, fotos: false });
  const s = (await entpacken(f.pfad)).angaben.stammbaum;
  assert.ok(s.persons.some(p => p.last_name === 'Geheimdorfer') && s.places.some(p => p.name === 'Verschwiegenhausen'));
  assert.deepEqual([s.media, s.media_links, s.persons.filter(p => p.photo_id)], [[], [], []]);

  const m = await dialog(mitglied.email);
  assert.equal(await m.locator('#off-privat').count(), 0);
  await m.context().close();
  for (const rolle of ['editor', 'contributor', 'viewer']) {
    const page = await openPage(browser, u.url, { email: DEMO[rolle], password: DEMO.password });
    await page.goto(`${u.url}/#/settings`);
    await page.waitForSelector('#st-cal');
    assert.equal(await page.locator('#st-offline').count(), 0, rolle);
    await page.context().close();
  }
});

test('Dialog am schmalen Handy, auch türkisch: kein waagrechter Überlauf, Eintrag im Protokoll lesbar', { skip }, async () => {
  await admin.put('/api/me', { lang: 'tr' });
  try {
    const page = await dialog(DEMO.admin, { lang: 'tr', device: 'handy' });
    await page.setViewportSize({ width: 360, height: 740 });
    assert.match(await page.textContent('.modal'), /İnternetsiz görüntüleme/);
    assert.ok(await page.evaluate(() => { const b = document.querySelector('.modal-body'); return document.documentElement.scrollWidth <= innerWidth && b.scrollWidth <= b.clientWidth; }));
    await page.click('.modal [data-close]');
    await page.waitForTimeout(100); // history.back() des geschlossenen Dialogs abwarten, sonst bricht Chromium die Navigation ab
    await page.goto(`${u.url}/#/history`);
    await page.waitForSelector('#view >> text=Çevrimdışı dosya oluşturuldu');
    await page.context().close();
  } finally { await admin.put('/api/me', { lang: 'de' }); }
});

// ---------- Datei öffnen ----------

for (const [device, theme] of [['desktop', 'light'], ['handy', 'dark'], ['schmal', 'light']]) {
  test(`Alle Ansichten der Datei · ${device} · ${theme}: ohne Fehler, ohne Anfragen, ohne Überlauf`, { skip }, async () => {
    const page = await oeffnen(datei.pfad, { device, theme });
    const menue = await page.$$eval('.sidebar a[data-view]', a => a.map(x => x.dataset.view));
    assert.deepEqual(menue, ['home', 'family', 'tree', 'persons', 'media', 'kinship', 'families', 'events', 'places', 'sources', 'charts', 'reports', 'stats'],
      'neue Ansicht? Braucht sie den Server, gehört sie in OHNE_ANSICHTEN (lib/offline.mjs)');
    assert.match(await page.textContent('.offline-band'), /^Offline-Ansicht · Stand \d\d\.\d\d\.\d{4}$/);
    const probleme = [];
    for (const v of [...menue, 'reports?type=calendar', 'reports?type=narrative', 'charts?type=fan', `family/${u.info.html}`, 'leiste']) {
      if (v !== 'leiste') await gehe(page, v);
      else if (!(await page.isVisible('#inspector .ro-chip'))) { await page.click('#btn-inspector'); await page.waitForSelector('#inspector .ro-chip'); }
      const r = await page.evaluate(() => {
        const sichtbar = x => x.getClientRects().length > 0, band = document.querySelector('.offline-band').getBoundingClientRect();
        return {
          breit: document.documentElement.scrollWidth - innerWidth, band: Math.round(innerHeight - band.bottom), unten: Math.round(document.querySelector('#view').getBoundingClientRect().bottom - band.top),
          leer: document.querySelector('#view').textContent.trim().length < 20,
          kaputt: [...document.querySelectorAll('#view img')].filter(i => i.complete && !i.naturalWidth).length,
          // Alles, was den Server bräuchte
          server: [...document.querySelectorAll('a[href^="/"], a[href^="http"], a[href*="#/settings"], a[href*="#/news"], a[href*="#/check"], [data-suggest], [data-todo-new], [data-act=ics], #home-help, #home-install, #btn-new-person, .ro-hint, .media-orig, .map')].filter(sichtbar).map(x => x.outerHTML.slice(0, 100)),
        };
      });
      if (r.breit > 0 || r.band || r.unten > 0 || r.leer || r.kaputt || r.server.length) probleme.push([v, r]);
    }
    assert.deepEqual(probleme, []);
    assert.equal(await page.evaluate(() => window.__xss), undefined);
    // „Nur lesen“ nennt den wahren Grund: In der Datei ist niemand angemeldet
    await page.click('#inspector .ro-chip');
    assert.equal((await page.textContent('.modal .modal-body')).trim(), 'Das ist die Offline-Datei: Du kannst alles ansehen. Ändern geht nur in der App.');
    await page.click('.modal-foot .btn');
    await page.waitForTimeout(100); // history.back() des geschlossenen Dialogs abwarten, sonst bricht Chromium die Navigation ab
    // Verwaltung auch über die Adresse nicht
    for (const v of OHNE_ANSICHTEN) {
      await page.evaluate(h => { location.hash = `#/${h}`; }, v);
      await page.waitForFunction(() => document.querySelector('#view').className === 'view-home' && location.hash === '#/home');
    }
    await sauber(page);
  });
}

test('Fotos: Album und Fotoansicht zeigen die eingebetteten Bilder, ohne Knopf zum Original', { skip }, async () => {
  const page = await oeffnen(datei.pfad);
  await gehe(page, 'media');
  const n = await page.locator('.media-card').count();
  assert.ok(n >= 25);
  await page.click('.media-card >> nth=0');
  await page.waitForFunction(() => document.querySelector('.media-big img')?.naturalWidth > 0);
  assert.equal(await page.locator('.media-orig, .modal [data-mf], .modal [data-addlink], .modal [data-unlink]').count(), 0);
  await page.keyboard.press('ArrowRight');
  assert.match(await page.textContent('.modal-head h3'), new RegExp(`^Foto 2 von ${n}$`));
  await page.keyboard.press('Escape');
  await sauber(page);
});

test('Falsches Passwort, leeres Feld: verständliche Meldung, zweiter Versuch klappt', { skip }, async () => {
  const page = await oeffnen(datei.pfad, { pw: null });
  assert.equal(await page.title(), NAME);
  await page.click('#f-offline [type=submit]');
  assert.match(await page.textContent('.auth-msg'), /Bitte das Passwort eingeben/);
  await page.fill('#f-offline [name=password]', PW.toLowerCase());
  await page.click('#f-offline [type=submit]');
  await page.waitForFunction(() => /Das Passwort stimmt nicht/.test(document.querySelector('.auth-msg').textContent));
  assert.equal(await page.evaluate(() => document.querySelector('#f-offline [name=password]').getAttribute('aria-invalid')), 'true');
  await page.fill('#f-offline [name=password]', PW);
  await page.keyboard.press('Enter');
  await page.waitForSelector('.home-hero');
  // Der Name des Stammbaums landet auch nicht im Browserverlauf
  assert.doesNotMatch(await page.title(), /Örnekoğlu/);
  await sauber(page);
});

test('Sprache wechseln: auf der Passwortseite und danach ohne neue Eingabe des Passworts', { skip }, async () => {
  const f = await erstellen(mitglied.email, { fotos: false });
  const page = await oeffnen(f.pfad, { pw: null });
  assert.match(await page.textContent('#f-offline h2'), /Stammbaum öffnen/, 'französischer Browser: Sprache des Erstellers');
  await page.click('.lang-links [data-lang=tr]');
  await page.waitForSelector('#f-offline >> text=Soy ağacını aç');
  await page.fill('#f-offline [name=password]', PW);
  await page.click('#f-offline [type=submit]');
  await page.waitForSelector('.home-hero');
  assert.match(await page.textContent('.offline-band'), /^Çevrimdışı görünüm/);
  assert.equal(await page.locator('.sidebar a[data-view=media]').count(), 0, 'ohne Fotos kein Album');
  // Ausgeblendete Lebende: Platzhalter in der gewählten Sprache
  const lebend = await page.evaluate(() => window.FT.store.S.data.persons.find(p => p.anonymized).id);
  await gehe(page, `family/${lebend}`);
  await page.waitForSelector('.fam-stage >> text=Yaşayan kişi');
  const verlauf = await page.evaluate(() => { window.__noch = 1; return history.length; });
  await page.click('.sidebar .user-btn');
  await page.click('.pop-menu >> text=English');
  await page.waitForSelector('.fam-stage >> text=Living person');
  assert.match(await page.textContent('.offline-band'), /^Offline view/);
  assert.match(await page.textContent('#view-title'), /Family view/);
  assert.match(await page.getAttribute('#global-search', 'placeholder'), /^Find a person/);
  assert.deepEqual(await page.evaluate(() => [window.__noch, history.length, document.documentElement.lang]), [1, verlauf, 'en'], 'ohne Neuladen');
  // Dunkel/Hell und Schließen
  await page.click('.sidebar .user-btn');
  await page.click('.pop-menu >> text=Dark');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
  await page.click('.sidebar .user-btn');
  await page.click('.pop-menu >> text=Close family tree');
  await page.waitForSelector('#f-offline');
  await sauber(page);
});

test('Die Datei startet in der Sprache des Browsers', { skip }, async () => {
  for (const [locale, titel] of [['tr-TR', 'Soy ağacını aç'], ['en-US', 'Open family tree'], ['de-AT', 'Stammbaum öffnen']]) {
    const page = await oeffnen(datei.pfad, { pw: null, locale });
    assert.equal((await page.textContent('#f-offline h2')).trim(), titel);
    assert.equal(await page.evaluate(() => document.documentElement.lang), locale.slice(0, 2));
    await page.fill('#f-offline [name=password]', PW);
    await page.click('#f-offline [type=submit]');
    await page.waitForSelector('.home-hero');
    assert.equal(await page.evaluate(() => document.documentElement.lang), locale.slice(0, 2), 'auch nach dem Öffnen');
    await sauber(page);
  }
});

test('Nichts bleibt auf dem Gerät, nichts geht nach außen – auch nicht auf Umwegen', { skip }, async () => {
  const page = await oeffnen(datei.pfad);
  for (const v of ['family', 'tree', 'persons', 'charts', 'stats']) await gehe(page, v);
  await page.click('.sidebar .sb-more');
  // Eine zweite lokale Seite teilt sich mit der Datei den Speicher (Chromium: alle file://-Seiten)
  const leer = path.join(tmp, 'leer.html');
  fs.writeFileSync(leer, '<!doctype html><title>leer</title>');
  const zweite = await page.context().newPage();
  await zweite.goto(pathToFileURL(leer).href);
  // Die Datei nutzt nur ihren eigenen flüchtigen Speicher
  assert.deepEqual(await zweite.evaluate(async () => [{ ...localStorage }, { ...sessionStorage }, await indexedDB.databases(), document.cookie]), [{}, {}, [], '']);
  assert.deepEqual(await page.evaluate(() => [typeof localStorage.getItem('ft.current'), Object.prototype.toString.call(localStorage)]), ['string', '[object Object]'], 'die App nutzt den flüchtigen Speicher');
  // Verbindungen verhindert der Browser selbst (CSP): Ein echter Server zählt, was ankommt
  let treffer = 0;
  const horcher = http.createServer((_q, r) => { treffer++; r.setHeader('Access-Control-Allow-Origin', '*'); r.end('x'); });
  await new Promise(r => horcher.listen(0, '127.0.0.1', r));
  const ziel = `http://127.0.0.1:${horcher.address().port}/`;
  try {
    await zweite.evaluate(z => fetch(z).then(r => r.text()), ziel);
    assert.equal(treffer, 1, 'ohne die Sperre der Datei käme es an');
    const gesperrt = await page.evaluate(async z => {
      const el = (tag, o) => Object.assign(document.createElement(tag), o);
      await fetch(z).catch(() => {});
      navigator.sendBeacon(z, 'x');
      try { new WebSocket(z.replace('http', 'ws')); } catch { /* gesperrt */ }
      new Image().src = z;
      document.body.append(el('script', { src: z }), el('iframe', { src: z }), el('video', { src: z }), el('object', { data: z }), el('link', { rel: 'stylesheet', href: z }), el('div', { style: `background:url(${z})` }));
      const f = el('form', { action: z, method: 'post' });
      document.body.append(f);
      f.submit();
      await new Promise(r => setTimeout(r, 600));
      return new Set(window.__verstoss.map(x => x.split(' ')[0])).size;
    }, ziel);
    assert.equal(treffer, 1);
    assert.ok(gesperrt >= 6, String(gesperrt));
  } finally { horcher.close(); }
  await page.context().close();
});

test('Drucken, SVG, PNG und „Als HTML speichern“ funktionieren ohne Server, Fotos inbegriffen', { skip }, async () => {
  const page = await oeffnen(datei.pfad, { vorher: () => {
    const g = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow').get;
    Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', { get() { const w = g.call(this); if (w) w.print = () => { top.__druck = [...w.document.querySelectorAll('svg image')].map(i => i.getAttribute('href').slice(0, 15)); }; return w; } });
    window.print = () => { window.__seite = document.querySelector('.offline-band').matches('.no-print'); };
  } });
  const sichern = async sel => { const [dl] = await Promise.all([page.waitForEvent('download'), page.click(sel)]); return fs.readFileSync(await dl.path()); };
  await gehe(page, `charts?person=${u.info.me.id}`);
  const svg = (await sichern('[data-exp=svg]')).toString();
  assert.match(svg, /<image[^>]*href="data:image\/jpeg;base64/);
  assert.doesNotMatch(svg, /blob:/);
  assert.deepEqual([...(await sichern('[data-exp=png]')).subarray(1, 4)], [...Buffer.from('PNG')]);
  await page.click('[data-exp=print]');
  await page.click('.modal-foot .primary');
  await page.waitForFunction(() => window.__druck?.length);
  assert.match((await page.evaluate(() => window.__druck))[0], /^data:image\/jpeg/);

  await gehe(page, `reports?type=person&person=${u.info.me.id}`);
  await page.waitForFunction(() => document.querySelector('.rp-photo')?.naturalWidth > 0);
  assert.match(await page.textContent('.rp-foot'), /Offline-Ansicht · Stand/);
  const bericht = (await sichern('[data-act=html]')).toString();
  assert.match(bericht, /<img[^>]*src="data:image\/jpeg;base64/);
  assert.match(bericht, /\.rp-paper \.rp-title/, 'mit Gestaltung');
  await page.click('[data-act=print]');
  assert.equal(await page.evaluate(() => window.__seite), true);
  await sauber(page);
});

test('Später geöffnet: Band und Statistik nennen den Stand der Daten, nicht den heutigen Tag', { skip }, async () => {
  const alt = path.join(tmp, 'alt.html');
  fs.writeFileSync(alt, fs.readFileSync(datei.pfad, 'utf8').replace(/"stand":"[\d-]+"/, '"stand":"2024-03-05"'));
  const page = await oeffnen(alt);
  assert.equal(await page.textContent('.offline-band'), 'Offline-Ansicht · Stand 05.03.2024');
  await gehe(page, 'stats');
  assert.match(await page.textContent('#view'), /Stand 5\. März 2024/);
  await sauber(page);
});

test('Durchsichtige Bilder bekommen beim Verkleinern einen weißen statt schwarzen Grund', { skip }, async () => {
  const page = await openPage(browser, u.url, { email: DEMO.admin, password: DEMO.password });
  await page.goto(u.url);
  const rgb = await page.evaluate(async () => {
    const { resizeImage } = await import(document.querySelector('script[type=module]').src.replace('app.js', 'ui.js'));
    const c = Object.assign(document.createElement('canvas'), { width: 40, height: 40 });
    c.getContext('2d').clearRect(0, 0, 40, 40);
    const b = await createImageBitmap(await resizeImage(await new Promise(r => c.toBlob(r)), 20, '#fff')), g = c.getContext('2d');
    g.drawImage(b, 0, 0);
    return [b.width, ...g.getImageData(5, 5, 1, 1).data];
  });
  assert.deepEqual(rgb, [20, 255, 255, 255, 255]);
  await page.context().close();
});

test('Orte ohne Karte: Hinweis statt leerer Fläche, Ereignisse am Ort bleiben', { skip }, async () => {
  const page = await oeffnen(datei.pfad);
  await gehe(page, 'places');
  assert.match(await page.textContent('#view'), /Die Karte braucht Internet/);
  assert.equal(await page.locator('#pl-map').count(), 0);
  await page.click('#pl-body tr >> nth=0');
  assert.match(await page.textContent('#pl-detail'), /Ereignisse an diesem Ort/);
  await sauber(page);
});

test('Zu alter Browser und abgebrochene Kopie: verständliche Meldung statt endlosem Laden', { skip }, async () => {
  for (const vorher of [() => { HTMLScriptElement.supports = undefined; }, () => { Object.defineProperty(Crypto.prototype, 'subtle', { value: undefined }); }]) {
    const page = await oeffnen(datei.pfad, { pw: null, vorher });
    await page.waitForTimeout(400);
    assert.match(await page.textContent('#boot'), /Dieser Browser kann die Datei nicht öffnen.*Chrome, Edge, Firefox oder Safari/);
    assert.equal(await page.locator('#f-offline').count(), 0);
    await sauber(page);
  }
  const halb = path.join(tmp, 'halb.html'), alles = fs.readFileSync(datei.pfad);
  fs.writeFileSync(halb, alles.subarray(0, alles.length - 200000));
  const page = await oeffnen(halb, { pw: null });
  await page.fill('#f-offline [name=password]', PW);
  await page.click('#f-offline [type=submit]');
  await page.waitForFunction(() => /beschädigt oder unvollständig/.test(document.querySelector('.auth-msg').textContent));
  await page.context().close();
  // Ohne Skripte (Dateivorschau am Handy): dreisprachiger Hinweis
  assert.match(fs.readFileSync(datei.pfad, 'utf8'), /<div id="boot">[\s\S]*Diese Datei öffnest du am Computer[\s\S]*Open this file[\s\S]*Bu dosyayı bilgisayarda/);
});

// ---------- Firefox (nur mit FT_FIREFOX) ----------

const FF = process.env.FT_FIREFOX;
test('Firefox: öffnen, alle Ansichten, SVG- und HTML-Export', { skip: skip || (!FF && 'FT_FIREFOX nicht gesetzt') }, async () => {
  const libs = [path.dirname(FF), process.env.FT_FIREFOXLIBS, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':');
  const b = await playwright().firefox.launch({ executablePath: FF, env: { ...process.env, LD_LIBRARY_PATH: libs } });
  try {
    const page = await oeffnen(datei.pfad, { b });
    for (const v of await page.$$eval('.sidebar a[data-view]', a => a.map(x => x.dataset.view))) {
      await gehe(page, v);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && ![...document.querySelectorAll('#view img')].some(i => i.complete && !i.naturalWidth)), true, v);
    }
    const sichern = async sel => { const [dl] = await Promise.all([page.waitForEvent('download'), page.click(sel)]); return fs.readFileSync(await dl.path(), 'utf8'); };
    await gehe(page, `charts?person=${u.info.me.id}`);
    assert.match(await sichern('[data-exp=svg]'), /data:image\/jpeg;base64/);
    await gehe(page, `reports?type=person&person=${u.info.me.id}`);
    assert.match(await sichern('[data-act=html]'), /data:image\/jpeg;base64/);
    await sauber(page);
  } finally { await b.close(); }
});
