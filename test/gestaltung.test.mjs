// Listen, Seitenleiste, Kopfzeile, Handy-Bedienung, Karte, Kalenderdruck – gemessen im Browser.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { umgebung, DEMO } from './helfer/umgebung.mjs';
import { launch, openPage, KEIN_BROWSER } from './helfer/browser.mjs';

const browser = await launch();
const OPT = { skip: !browser && KEIN_BROWSER };
let u;
before(async () => { if (browser) u = await umgebung(); });
after(async () => { await browser?.close(); await u?.ende(); });

/** Angemeldete Seite in gewünschter Größe; schließt sich nach dem Test selbst. */
async function seite(t, rolle, { device = 'desktop', w, h, ...rest } = {}) {
  const page = await openPage(browser, u.url, { email: DEMO[rolle], password: DEMO.password, device, ...rest });
  t.after(() => page.context().close());
  if (w) await page.setViewportSize({ width: w, height: h || (device === 'handy' ? 800 : 900) });
  return page;
}
async function zeige(page, ansicht, warte = '#view > *') {
  await page.goto(`${u.url}/#/${ansicht}`);
  await page.waitForSelector(warte, { timeout: 15000 });
  await page.waitForTimeout(200);
}
/** Anteil (0–100) der Fläche eines Elements, der nicht von anderen verdeckt ist */
const frei = (page, sel) => page.evaluate(s => {
  const e = document.querySelector(s), r = e.getBoundingClientRect();
  let ok = 0;
  for (let i = 1; i < 10; i++) for (let j = 1; j < 10; j++) {
    const x = document.elementFromPoint(r.left + r.width * i / 10, r.top + r.height * j / 10);
    if (x && (x === e || e.contains(x))) ok++;
  }
  return Math.round(ok / 81 * 100);
}, sel);
const breite = (page, sel) => page.evaluate(s => document.querySelector(s).getBoundingClientRect().width, sel);

test('Personenliste neben der Bearbeitungsleiste: niedrige Zeilen, ohne Leiste bleiben die Eltern', OPT, async t => {
  const page = await seite(t, 'admin', { w: 1280, h: 800 });
  await zeige(page, 'persons', '#pf-body tr[data-pid]');
  const messen = () => page.evaluate(() => {
    const wrap = document.querySelector('#pf-wrap').getBoundingClientRect();
    const rows = [...document.querySelectorAll('#pf-body tr[data-pid]')].map(x => x.getBoundingClientRect());
    return { hoch: rows.filter(r => r.height > 60).length, sichtbar: rows.filter(r => r.top >= wrap.top && r.bottom <= wrap.bottom).length,
      eltern: document.querySelector('#pf-wrap th:nth-child(6)').offsetWidth > 0 };
  });
  const mit = await messen();
  assert.equal(mit.eltern, false, 'Elternspalte steht neben der Leiste noch da');
  assert.ok(mit.hoch <= 2, `${mit.hoch} Zeilen höher als 60 px`);
  assert.ok(mit.sichtbar >= 11, `nur ${mit.sichtbar} Zeilen sichtbar`);
  await page.click('#btn-inspector');
  await page.setViewportSize({ width: 1024, height: 800 });
  assert.equal((await messen()).eltern, true, 'ohne Leiste fehlen die Eltern');
});

test('Geburtstagskalender: Druck ohne halbleere Seiten, Hochzeitspaar in einer Zeile', OPT, async t => {
  const page = await seite(t, 'admin');
  await zeige(page, 'reports?type=calendar', '.rp-month li');
  const pdf = (await page.pdf({ format: 'A4', printBackground: true })).toString('latin1');
  const seiten = Math.max(...[...pdf.matchAll(/\/Count (\d+)/g)].map(m => +m[1]));
  assert.ok(seiten <= 10, `${seiten} Seiten`);
  await page.emulateMedia({ media: 'print' });
  // Name und Anlass: zwei Zeilen – nicht beide Namen und das „&“ je in einer eigenen.
  const hoehen = await page.$$eval('.rp-cal-wed .rp-cal-text', x => x.map(e => e.children.length));
  assert.ok(hoehen.length > 0);
  assert.ok(hoehen.every(n => n === 2), 'Namen des Paares stehen nicht in einem gemeinsamen Block');
});

test('Seitenleiste: „Vorschläge“ bleibt für Administratoren bei jeder üblichen Fensterhöhe sichtbar', OPT, async t => {
  const admin = await seite(t, 'admin', { w: 1366 });
  await zeige(admin, 'home');
  for (const h of [960, 900, 861, 860, 768, 740, 700, 660]) {
    await admin.setViewportSize({ width: 1366, height: h });
    await admin.waitForTimeout(50);
    const verdeckt = await admin.evaluate(() => {
      const f = document.querySelector('.sb-bottom').getBoundingClientRect().top;
      return [...document.querySelectorAll('#sidebar > a')].filter(a => a.getBoundingClientRect().bottom > f + 1).map(a => a.dataset.view);
    });
    assert.deepEqual(verdeckt, [], `Fensterhöhe ${h}`);
  }
  // Mitglieder haben Platz: „Hauptperson“ bleibt dort bis 861 px stehen
  const gast = await seite(t, 'viewer', { w: 1366, h: 900 });
  await zeige(gast, 'home');
  assert.ok(await gast.isVisible('.sb-person'));
});

test('Startseite für Administratoren: „Zuletzt bearbeitet“ füllt die rechte Spalte', OPT, async t => {
  const page = await seite(t, 'admin');
  await zeige(page, 'home', '.home-cols');
  const [links, rechts] = await page.$$eval('.home-cols > div', x => x.map(e => e.getBoundingClientRect().height));
  assert.ok(rechts > links * 0.5, `links ${Math.round(links)} px, rechts ${Math.round(rechts)} px`);
});

test('Karte: Sprechblase, Knöpfe und Quellenzeile in den Farben der App, auch im dunklen Thema', OPT, async t => {
  for (const theme of ['light', 'dark']) {
    const page = await seite(t, 'admin', { theme });
    await page.route(/unpkg\.com|openstreetmap/, r => r.abort()); // ohne Netz: Leaflet-Regeln und -Elemente nachgestellt
    await zeige(page, 'places', '#pl-map');
    const f = await page.evaluate(() => {
      // Auszug aus leaflet.css 1.9.4 – wird wie im Betrieb nach den eigenen Stilen geladen
      const css = document.createElement('style');
      css.textContent = `.leaflet-container{background:#ddd;outline-offset:1px;font-family:"Helvetica Neue",Arial,sans-serif;font-size:12px}
        .leaflet-container a{color:#0078A8}.leaflet-bar a{background-color:#fff;border-bottom:1px solid #ccc;color:black}
        .leaflet-container .leaflet-control-attribution{background:rgba(255,255,255,.8);margin:0}
        .leaflet-popup-content-wrapper,.leaflet-popup-tip{background:white;color:#333}`;
      document.head.append(css);
      const box = document.createElement('div');
      box.className = 'leaflet-container';
      box.innerHTML = `<div class="leaflet-popup-content-wrapper"><div class="leaflet-popup-content">Ort<br><a href="#">Person</a></div></div>
        <div class="leaflet-bar"><a href="#">+</a></div><div class="leaflet-control-attribution"><a href="#">Leaflet</a></div>`;
      document.querySelector('#view .page').append(box);
      const probe = document.createElement('div');
      probe.style.cssText = 'background:var(--panel);color:var(--accent)';
      document.body.append(probe);
      const st = (s, k) => getComputedStyle(box.querySelector(s))[k], soll = getComputedStyle(probe);
      return { panel: soll.backgroundColor, akzent: soll.color, blase: st('.leaflet-popup-content-wrapper', 'backgroundColor'), link: st('.leaflet-popup-content a', 'color'),
        knopf: st('.leaflet-bar a', 'backgroundColor'), quelle: st('.leaflet-control-attribution', 'backgroundColor'),
        schrift: getComputedStyle(box).fontFamily === getComputedStyle(document.body).fontFamily };
    });
    assert.deepEqual({ blase: f.blase, knopf: f.knopf, quelle: f.quelle, link: f.link, schrift: f.schrift }, { blase: f.panel, knopf: f.panel, quelle: f.panel, link: f.akzent, schrift: true }, theme);
  }
});

test('Medienkacheln: das Foto beginnt überall am oberen Rand', OPT, async t => {
  const page = await seite(t, 'admin');
  await zeige(page, 'media', '.media-card');
  const luecken = await page.$$eval('.media-card', x => x.map(e => e.querySelector('.thumb').getBoundingClientRect().top - e.getBoundingClientRect().top));
  assert.ok(luecken.length > 5);
  assert.ok(Math.max(...luecken) <= 2, `Streifen bis ${Math.max(...luecken)} px`);
});

test('To-Dos: Titel lesbar, Fälligkeit und Löschen im Bild – auch neben der Leiste und am Handy', OPT, async t => {
  for (const [device, w] of [['desktop', 1280], ['desktop', 1180], ['desktop', 1024], ['handy', 390], ['handy', 360]]) {
    const page = await seite(t, 'admin', { device, w });
    await zeige(page, 'todos', '#td-body tr[data-tid]');
    const m = await page.evaluate(() => {
      const wrap = document.querySelector('.view-todos .list-wrap'), r = wrap.getBoundingClientRect(), z = document.querySelector('#td-body tr[data-tid]');
      return { titel: z.querySelector('[data-f=title]').getBoundingClientRect().width, raus: ['[data-f=due]', '[data-del]'].filter(s => z.querySelector(s).getBoundingClientRect().right > r.right + 1), schieben: wrap.scrollWidth - wrap.clientWidth };
    });
    assert.ok(m.titel >= 170, `${w} px: Titelfeld nur ${Math.round(m.titel)} px`);
    if (w <= 1024) assert.deepEqual([m.raus, m.schieben], [[], 0], `${w} px`);
  }
  // Abhaken über die ganze Fläche des Kästchens (44 px)
  const page = await seite(t, 'admin', { device: 'handy' });
  await zeige(page, 'todos', '.td-check');
  const box = await page.locator('.td-check').first().boundingBox();
  assert.ok(box.width >= 44 && box.height >= 44);
  await page.touchscreen.tap(box.x + 4, box.y + 4);
  await page.waitForSelector('#td-body [data-done]', { state: 'detached' });
  await page.tap('[data-show=done]');
  await page.tap('.td-check');
  await page.waitForSelector('#td-body [data-done]', { state: 'detached' });
});

test('Verwandtschaft: Karte und gestricheltes Feld öffnen die Auswahl, „Tauschen“ ist beschriftet', OPT, async t => {
  for (const device of ['handy', 'desktop']) {
    const page = await seite(t, 'contributor', { device });
    await zeige(page, 'family', '.self-slot .pcard');
    const ich = await page.getAttribute('.self-slot .pcard', 'data-pid');
    const vater = await page.evaluate(id => window.FT.store.parentsOf(id).father.id, ich);
    await zeige(page, `kinship?a=${ich}&b=${ich}`, '.kin-grid');
    assert.ok(await page.isDisabled('[data-swap]'), 'ohne Person B gibt es nichts zu tauschen');
    assert.match(await page.innerText('[data-swap]'), /Tauschen/);
    for (const sel of ['.kin-grid .placeholder', '.kin-grid .pcard[data-pid]']) {
      await page.click(sel);
      await page.waitForSelector('.modal-wrap', { timeout: 3000 });
      await page.keyboard.press('Escape');
      await page.waitForSelector('.modal-wrap', { state: 'detached' });
      await page.waitForTimeout(100);
    }
    await zeige(page, `kinship?a=${ich}&b=${vater}`, '.kin-path');
    if (device === 'handy') {
      const y = await page.$$eval('.kin-path .pcard', x => x.map(e => e.getBoundingClientRect().top));
      const pfeil = await page.$eval('.kin-path .arrow i', e => getComputedStyle(e).transform);
      assert.ok(y[1] > y[0] && /matrix\(0, 1, -1, 0/.test(pfeil.replace(/-?\d\.\d+e-\d+/g, '0')), `Pfeil zeigt nicht nach unten: ${pfeil}`);
    }
    await page.click('[data-swap]');
    await page.waitForFunction(id => document.querySelector('.kin-grid .pcard[data-pid]')?.dataset.pid === id, vater);
  }
});

test('Kopfzeile am Handy: Menüsymbol, freier Menüknopf bei starker Vergrößerung, Platz für Titel und Suche', OPT, async t => {
  const page = await seite(t, 'contributor', { device: 'handy' });
  await zeige(page, 'family', '.self-slot .pcard');
  for (const w of [390, 320, 260, 240, 195]) {
    await page.setViewportSize({ width: w, height: 800 });
    await page.waitForTimeout(60);
    assert.ok(await frei(page, '#btn-sidebar') >= 95, `Menüknopf bei ${w} px verdeckt`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0, `Überlauf bei ${w} px`);
  }
  await page.setViewportSize({ width: 360, height: 800 });
  assert.equal(await page.getAttribute('#btn-sidebar', 'aria-label'), 'Menü');
  assert.ok(await page.isVisible('#btn-sidebar .ico-mob'));
  assert.ok(await page.isHidden('#btn-sidebar .ico-desk'));
  for (const v of ['persons', 'families', 'events', 'check', 'kinship', 'settings']) {
    await zeige(page, v);
    const m = await page.evaluate(() => {
      const i = document.querySelector('#global-search'), t = document.querySelector('#view-title'), s = getComputedStyle(i);
      return { platz: i.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight), text: i.placeholder, aria: i.getAttribute('aria-label'), abstand: document.querySelector('.search-box').getBoundingClientRect().left - t.getBoundingClientRect().right };
    });
    assert.equal(m.text, 'Suchen');
    assert.equal(m.aria, 'Person suchen');
    assert.ok(m.abstand >= 9, `${v}: ${m.abstand} px zwischen Titel und Suchfeld`);
    assert.ok(m.platz >= 50, `${v}: nur ${m.platz} px für „Suchen“`); // braucht bei 16 px in Arial-Breite rund 52 px
  }
  // Beim Suchen gehört die Zeile dem Suchfeld; danach ist alles wieder da
  const vorher = await breite(page, '.search-box');
  await page.tap('#global-search');
  assert.ok(await breite(page, '.search-box') > vorher + 80);
  assert.ok(await page.isVisible('#btn-sidebar'));
  await page.evaluate(() => document.activeElement.blur());
  assert.ok(await page.isVisible('#btn-new-person'));
  // Offene Leiste: „Neue Person“ macht Platz
  await zeige(page, 'family', '.self-slot .pcard');
  await page.tap('#btn-inspector');
  assert.ok(await page.isHidden('#btn-new-person'));

  const rechner = await seite(t, 'contributor');
  await zeige(rechner, 'home');
  assert.equal(await rechner.getAttribute('#btn-sidebar', 'aria-label'), 'Seitenleiste ein/aus');
  assert.ok(await rechner.isVisible('#btn-sidebar .ico-desk'));
  const tr = await seite(t, 'contributor', { device: 'handy', lang: 'en' });
  await tr.context().request.put(`${u.url}/api/me`, { headers: { 'X-FT': '1' }, data: { lang: 'en' } });
  await zeige(tr, 'home');
  assert.equal(await tr.getAttribute('#btn-sidebar', 'aria-label'), 'Menu');
  await tr.context().request.put(`${u.url}/api/me`, { headers: { 'X-FT': '1' }, data: { lang: 'de' } });
});

test('Leiste am Handy: die ganze Zeile öffnet die verwandte Person', OPT, async t => {
  for (const rolle of ['viewer', 'contributor']) {
    const page = await seite(t, rolle, { device: 'handy' });
    await zeige(page, 'family', '.self-slot .pcard');
    await page.tap('#btn-inspector');
    await page.waitForSelector('#inspector .rel-row .plink');
    const z = await page.evaluate(() => {
      const row = [...document.querySelectorAll('#inspector .rel-row')].find(x => x.querySelector('.plink'));
      row.scrollIntoView({ block: 'center' });
      const r = row.getBoundingClientRect();
      return { x: r.right - 6, y: r.top + r.height / 2, h: r.height, pid: row.querySelector('.plink').dataset.pid };
    });
    assert.ok(z.h >= 44, `Zeile nur ${z.h} px hoch`);
    await page.touchscreen.tap(z.x, z.y);
    await page.waitForFunction(id => location.hash.includes(id), z.pid, { timeout: 3000 });
  }
});

test('Handy: keine Schrift unter 12 px, Such- und Eingabefelder 44 px hoch', OPT, async t => {
  const page = await seite(t, 'contributor', { device: 'handy' });
  const klein = () => page.evaluate(() => {
    const out = new Set();
    for (const e of document.querySelectorAll('.toolbar *, #view *, #inspector *')) {
      const r = e.getBoundingClientRect();
      if (!r.width || !r.height || e.closest('svg, .sr-only, .leaflet-container, .tree-stage')) continue;
      if ([...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 12) out.add(`${e.className || e.tagName}: ${getComputedStyle(e).fontSize}`);
    }
    return [...out];
  });
  for (const v of ['home', 'persons', 'families', 'events', 'places', 'media', 'sources', 'todos', 'kinship', 'check', 'settings', 'reports?type=calendar', 'news']) {
    await zeige(page, v);
    assert.deepEqual(await klein(), [], v);
    const niedrig = await page.$$eval('#view input[type=search]', x => x.filter(e => e.offsetHeight && e.offsetHeight < 44).map(e => `${e.id} ${e.offsetHeight}`));
    assert.deepEqual(niedrig, [], v);
  }
  await zeige(page, 'family', '.self-slot .pcard');
  await page.tap('#btn-inspector');
  await page.waitForSelector('#inspector .rel-row');
  assert.deepEqual(await klein(), [], 'Bearbeitungsleiste');
  const felder = await page.$$eval('#inspector :is(input:not([type=checkbox]), select, .btn, .icon-btn)', x => x.filter(e => e.offsetHeight && e.offsetHeight < 44).map(e => `${e.className || e.dataset.pf || e.tagName} ${e.offsetHeight}`));
  assert.deepEqual(felder, []);
});

test('Suchtreffer am Handy: lange Verwandtschaft bricht um, die übrigen Angaben schließen ohne Lücke an', OPT, async t => {
  t.after(async () => (await u.als('admin')).put('/api/me', { lang: 'de' }));
  for (const lang of ['de', 'tr']) {
    await (await u.als('admin')).put('/api/me', { lang });
    const page = await seite(t, 'admin', { device: 'handy', lang });
    await zeige(page, 'home');
    let umbrochen = 0;
    for (const w of [360, 390]) {
      await page.setViewportSize({ width: w, height: 800 });
      await page.fill('#global-search', '');
      await page.fill('#global-search', 'Çınarlı');
      await page.waitForSelector('.sr-row .sr-rel');
      const luecken = await page.$$eval('.sr-row .sr-rel', els => els.map(e => {
        const zeilen = n => { const r = document.createRange(); r.selectNodeContents(n); return [...r.getClientRects()].filter(x => x.width); };
        const rel = zeilen(e), ende = rel.at(-1), danach = e.nextSibling && zeilen(e.nextSibling)[0];
        return { zeilen: rel.length, luecke: danach && Math.abs(danach.top - ende.top) < 5 ? Math.round(danach.left - ende.right) : 0 };
      }));
      umbrochen += luecken.filter(x => x.zeilen > 1).length;
      assert.deepEqual(luecken.filter(x => x.luecke > 6), [], `${lang} ${w} px`);
    }
    assert.ok(umbrochen, `${lang}: kein Treffer mit umbrochener Verwandtschaft geprüft`);
  }
});

test('Einstellungen laufen auch bei 320 px nicht aus dem Bild; geänderte Ansichten ohne Überlauf', OPT, async t => {
  const page = await seite(t, 'contributor', { device: 'handy' });
  for (const w of [320, 360]) {
    await page.setViewportSize({ width: w, height: 700 });
    for (const v of ['settings', 'todos', 'kinship', 'persons', 'events', 'home']) {
      await zeige(page, v);
      const m = await page.evaluate(() => { const v = document.querySelector('#view'); return v.scrollWidth - v.clientWidth; });
      assert.equal(m, 0, `${v} bei ${w} px`);
    }
    await zeige(page, 'settings');
    const rand = await page.evaluate(() => innerWidth - Math.max(...[...document.querySelectorAll('.settings-grid > *')].map(e => e.getBoundingClientRect().right)));
    assert.ok(rand >= 15, `rechter Rand nur ${rand} px`);
  }
});

test('Seitentitel: Listen haben am Rechner denselben Titel wie die übrigen Seiten, am Handy nicht doppelt', OPT, async t => {
  const titel = page => page.evaluate(() => getComputedStyle(document.querySelector('#view'), '::before').content);
  const page = await seite(t, 'admin');
  for (const [v, soll] of [['persons', 'Personen'], ['todos', 'To-Dos'], ['settings', 'Import & Einstellungen'], ['news', 'Neuigkeiten']]) {
    await zeige(page, v);
    assert.ok((await titel(page)).includes(`"${soll}"`), `${v}: ${await titel(page)}`);
  }
  for (const v of ['home', 'stats', 'family']) { await zeige(page, v); assert.equal(await titel(page), 'none', v); }
  const handy = await seite(t, 'admin', { device: 'handy' });
  await zeige(handy, 'persons');
  assert.equal(await titel(handy), 'none');
});

test('Punkte auf Ö, İ und Ü werden auf Namenskarten nicht abgeschnitten', { skip: !browser && KEIN_BROWSER }, async () => {
  for (const [device, rolle] of [['handy', 'contributor'], ['desktop', 'admin']]) {
    const page = await openPage(browser, u.url, { email: DEMO[rolle], password: DEMO.password, device });
    for (const v of ['home', 'family', 'tree']) {
      await page.goto(`${u.url}/#/${v}`);
      await page.waitForSelector('.pcard-name');
      const fehlt = await page.evaluate(() => {
        const cv = document.createElement('canvas').getContext('2d'), out = [];
        for (const el of document.querySelectorAll('.pcard-name, .pcard-name > *, .fam-mini b span')) {
          const cs = getComputedStyle(el);
          if (!el.getClientRects().length || cs.overflowY !== 'hidden') continue;
          cv.font = cs.font;
          const m = cv.measureText('ÖİÜ'), h = m.fontBoundingBoxAscent + m.fontBoundingBoxDescent;
          const frei = parseFloat(cs.paddingTop) + (parseFloat(cs.lineHeight) - h) / 2 + m.fontBoundingBoxAscent - m.actualBoundingBoxAscent;
          if (frei < 0) out.push(`${el.className || el.tagName} ${frei.toFixed(1)}px`);
        }
        return [...new Set(out)];
      });
      assert.deepEqual(fehlt, [], `${device} ${v}`);
    }
    await page.context().close();
  }
});
