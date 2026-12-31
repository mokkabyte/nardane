// Baum, Diagrammdruck, Karte und schmale Bildschirme – gemessen im Browser.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { umgebung, DEMO } from './helfer/umgebung.mjs';
import { launch, openPage, KEIN_BROWSER } from './helfer/browser.mjs';

const browser = await launch();
const OPT = { skip: !browser && KEIN_BROWSER };
let u, ich, baum, foto;
before(async () => {
  if (!browser) return;
  u = await umgebung();
  ich = u.info.me.id;
  const admin = await u.als('admin');
  baum = (await admin.get('/api/tree')).json;
  const ok = r => { assert.equal(r.status, 200, r.text); return r.json; };
  // langer Vorname mit Punkten über Großbuchstaben: dreizeilige Karte am Handy; dazu Geschichte und Fotos für die Hinweisleiste
  ok(await admin.put(`/api/persons/${ich}`, { first_name: 'Ümmühan İnci', last_name: 'Muster', notes: 'Erfundene Geschichte.' }));
  const frau = baum.families.find(f => f.man_id === ich).woman_id;
  for (let i = 0; i < 3; i++) {
    foto = ok(await admin.post('/api/batch', { ops: [{ op: 'create', entity: 'media', data: { title: `Foto ${i}`, file: `media/demo-${i}.png`, mime: 'image/png' } },
      ...[ich, frau].map(person_id => ({ op: 'create', entity: 'media_links', data: { media_id: '$0', person_id, sort: i } }))] }))[0].id;
  }
});
after(async () => { await browser?.close(); await u?.ende(); });

/** Angemeldete Seite in der angegebenen Breite; bis 860 px als Handy bzw. Tablet mit Touch. Prüft am Testende auf Skriptfehler. */
async function seite(t, w, hash, { rolle = 'admin', lang = 'de', vorher } = {}) {
  const page = await openPage(browser, u.url, { email: DEMO[rolle], password: DEMO.password, device: w > 860 ? 'desktop' : 'handy', lang });
  t.after(() => page.context().close());
  await page.context().request.put(`${u.url}/api/me`, { headers: { 'X-FT': '1' }, data: { lang } }); // die Sprache des Kontos gilt vor der des Browsers
  await page.setViewportSize({ width: w, height: w > 860 ? 900 : 780 });
  if (vorher) await page.addInitScript(vorher);
  await gehe(page, hash);
  return page;
}
async function gehe(page, hash) {
  await page.goto(`${u.url}/#/${hash}`);
  await page.waitForSelector('#view > *', { timeout: 15000 });
  await page.waitForTimeout(400);
}
const skriptfehler = page => page.fehler.filter(x => x.startsWith('pageerror'));

test('Diagramm im Browserdruck über die ganze Blattbreite statt in der Spalte der Optionen', OPT, async t => {
  const page = await seite(t, 1440, `charts?type=pedigree&person=${ich}&gens=3`);
  await page.emulateMedia({ media: 'print' });
  const m = await page.evaluate(() => ({ diagramm: document.querySelector('.ch-viewport').getBoundingClientRect().width, flaeche: document.querySelector('#view').getBoundingClientRect().width }));
  assert.ok(m.diagramm > 600 && m.diagramm >= m.flaeche - 2, JSON.stringify(m));
});

test('„+n Geschwister“ zeigt das nächste Geschwister ganz, auch bei mehreren Ehen und auf schmalen Handys', OPT, async t => {
  const ehen = id => baum.families.filter(f => f.man_id === id || f.woman_id === id).length;
  const eltern = new Map(baum.children.map(c => [c.child_id, c.family_id]));
  const mitGeschwistern = baum.persons.filter(p => baum.children.filter(c => c.family_id === eltern.get(p.id)).length > 1).map(p => p.id);
  const mehrfach = mitGeschwistern.filter(id => ehen(id) > 1), ledig = mitGeschwistern.find(id => !ehen(id));
  assert.ok(mehrfach.length && ledig);
  for (const [w, wer] of [[390, mehrfach], [360, [...mehrfach, ledig]], [1024, mehrfach]]) {
    const page = await seite(t, w, 'home');
    for (const id of wer) {
      await gehe(page, `tree/${id}`);
      await page.click('[data-fold="sib"][data-key="d"]');
      await page.waitForTimeout(500);
      const r = await page.evaluate(() => {
        const v = document.querySelector('.tree-viewport').getBoundingClientRect(), ich = document.querySelector('.tcard.root').getBoundingClientRect();
        const anteil = q => Math.max(0, Math.min(q.right, v.right) - Math.max(q.left, v.left)) / q.width;
        return { geschwister: Math.max(...[...document.querySelectorAll('.tcard.sib')].map(c => c.getBoundingClientRect()).filter(q => Math.abs(q.top - ich.top) < 2).map(anteil)), person: anteil(ich) };
      });
      assert.ok(r.geschwister > 0.99, `${w} px, ${ehen(id)} Ehen: nur ${Math.round(r.geschwister * 100)} % zu sehen`);
      if (id === ledig) assert.ok(r.person > 0.85, `Person nur zu ${Math.round(r.person * 100)} % im Bild`);
    }
  }
});

test('„3 Fotos“ bleibt bei starker Vergrößerung sichtbar, die Hinweisleiste bricht um', OPT, async t => {
  const lage = (page, wo) => page.evaluate(s => {
    const leiste = document.querySelector(`${s} .p-hints`);
    leiste.scrollIntoView({ block: 'center' });
    const r = leiste.getBoundingClientRect();
    return [...leiste.querySelectorAll('button')].map(b => {
      const x = document.createRange();
      x.selectNodeContents(b.querySelector('span'));
      const q = x.getBoundingClientRect();
      return { ganz: q.left >= r.left && q.right <= r.right && q.right <= innerWidth, trifft: b.contains(document.elementFromPoint((q.left + q.right) / 2, (q.top + q.bottom) / 2)), y: Math.round(q.top - r.top) };
    });
  }, wo);
  for (const [w, lang] of [[195, 'de'], [195, 'tr'], [260, 'de']]) {
    const page = await seite(t, w, `family/${ich}`, { rolle: 'viewer', lang });
    const karte = await lage(page, '.self-slot');
    assert.equal(karte.length, 2);
    assert.ok(karte.every(b => b.ganz && b.trifft), `${w} px ${lang}, Karte: ${JSON.stringify(karte)}`);
    await page.locator('.self-slot .pcard').tap();
    await page.waitForSelector('#inspector .p-hints');
    await page.waitForTimeout(300);
    const leiste = await lage(page, '#inspector');
    assert.ok(leiste.every(b => b.ganz && b.trifft), `${w} px ${lang}, Leiste: ${JSON.stringify(leiste)}`);
  }
  // genug Platz bzw. Tablet (Etikett über den Linien): weiterhin eine Zeile
  for (const w of [390, 700]) {
    const [a, b] = await lage(await seite(t, w, `family/${ich}`, { rolle: 'viewer' }), '.self-slot');
    assert.equal(a.y, b.y, `${w} px: zweizeilig`);
  }
});

test('Schmales Handy: Änderungen, Foto-Zuordnung und Kinderreihenfolge ohne zerquetschten Text', OPT, async t => {
  for (const [w, lang] of [[390, 'de'], [360, 'de'], [360, 'tr']]) {
    const wo = `${w} px ${lang}`;
    const page = await seite(t, w, 'history', { lang });
    const verlauf = await page.$$eval('.hg-head', koepfe => koepfe.slice(0, 5).map(k => {
      const text = k.querySelector('.hg-main').getBoundingClientRect(), art = k.querySelector('.act').getBoundingClientRect();
      return { text: text.width, artGanz: art.right <= text.right + 1, knoepfe: Math.min(...[...k.querySelectorAll('button')].map(b => b.getBoundingClientRect().height)), rand: k.scrollWidth - k.clientWidth };
    }));
    assert.ok(verlauf.length);
    for (const v of verlauf) assert.ok(v.text >= 180 && v.artGanz && v.knoepfe >= 43.9 && v.rand <= 0, `${wo}, Änderungen: ${JSON.stringify(v)}`);

    await gehe(page, `family/${ich}`);
    await page.locator('.partner-col > .ring').first().tap();
    await page.waitForSelector('.modal .kid-row');
    const kinder = await page.$$eval('.modal .kid-row', z => z.map(r => ['select', '[data-fact="up"]', '[data-fact="down"]'].map(s => { const q = r.querySelector(s).getBoundingClientRect(); return Math.round(q.top + q.height / 2); })));
    for (const [auswahl, hoch, runter] of kinder) assert.ok(auswahl === hoch && hoch === runter, `${wo}, Kinder: ${auswahl}/${hoch}/${runter}`);

    await gehe(page, 'media');
    await page.locator(`[data-mid="${foto}"]`).first().tap();
    await page.waitForSelector('.modal .media-view .rel-row .plink');
    await page.waitForTimeout(400); // Fenster ist fertig eingeblendet
    const namen = await page.$$eval('.modal .media-view .rel-row', z => z.map(r => {
      const link = r.querySelector('.plink'), jahr = r.querySelector('.plink + .muted'), text = document.createRange();
      text.selectNodeContents(link);
      return { braucht: text.getBoundingClientRect().width, hat: link.getBoundingClientRect().width, jahrHoch: jahr ? jahr.getBoundingClientRect().height : 0, loesen: r.querySelector('[data-unlink]').getBoundingClientRect().width };
    }));
    assert.equal(namen.length, 2);
    for (const n of namen) assert.ok(n.braucht <= n.hat + 1 && n.jahrHoch < 24 && n.loesen >= 43.9, `${wo}, Foto: ${JSON.stringify(n)}`);
  }
});

test('Kein Knopf verdeckt im Baum die Punkte von Ö, İ und Ü, keiner wird abgeschnitten', OPT, async t => {
  const punkte = page => page.evaluate(() => {
    const cv = document.createElement('canvas').getContext('2d'), fehler = [];
    const k = new DOMMatrix(getComputedStyle(document.querySelector('.tree-stage')).transform).a;
    const knoepfe = [...document.querySelectorAll('.tree-more, .pcard-label')].filter(e => e.getClientRects().length).map(e => e.getBoundingClientRect());
    let n = 0;
    for (const name of document.querySelectorAll('.tcard .pcard-name')) {
      const kasten = name.getBoundingClientRect(), texte = document.createTreeWalker(name, NodeFilter.SHOW_TEXT);
      while (texte.nextNode()) {
        const x = texte.currentNode;
        cv.font = getComputedStyle(x.parentElement).font;
        [...x.data].forEach((z, i) => {
          if (!/[ÖİÜöüi]/.test(z)) return;
          const r = document.createRange();
          r.setStart(x, i); r.setEnd(x, i + 1);
          const q = r.getBoundingClientRect(), m = cv.measureText(z);
          if (!q.width || q.top > kasten.bottom - 4) return; // Zeile ist ausgeblendet
          const oben = q.top + (m.fontBoundingBoxAscent - m.actualBoundingBoxAscent) * k, unten = oben + 4 * k; // hier sitzen die Punkte
          n++;
          if (oben < kasten.top - 0.1) fehler.push(`${name.textContent}: ${z} abgeschnitten`);
          if (knoepfe.some(b => Math.min(b.right, q.right) - Math.max(b.left, q.left) > 0.5 && Math.min(b.bottom, unten) - Math.max(b.top, oben) > 0.2)) fehler.push(`${name.textContent}: ${z} verdeckt`);
        });
      }
    }
    return { n, fehler };
  });
  for (const [w, lang, rolle] of [[390, 'de', 'viewer'], [360, 'tr', 'viewer'], [820, 'de', 'admin'], [1440, 'de', 'admin']]) {
    const page = await seite(t, w, `tree/${ich}`, { lang, rolle });
    for (let stufe = 0; stufe < 3; stufe++) { // danach verkleinert: Namen größer, Knöpfe im Verhältnis zur Karte auch
      const r = await punkte(page);
      assert.ok(r.n >= 10, `nur ${r.n} Zeichen geprüft`);
      assert.deepEqual(r.fehler, [], `${w} px ${lang}, Zoomstufe ${stufe}`);
      await page.keyboard.press('-');
      await page.waitForTimeout(400);
    }
  }
});

test('Türkisch: einheitliche Wörter für „privat“ und „Diagramm“, zweite Fassung ohne „der andere“', async () => {
  const tr = Object.assign({}, ...await Promise.all(['charts', 'reports', 'edit'].map(async d => (await import(`../public/js/i18n/tr/${d}.js`)).default)));
  assert.equal(tr['Die andere Fassung'], 'Diğer metin');
  assert.equal(tr['Nachkommen ausblenden'], 'Çocukları ve torunları gizle');
  assert.match(tr['{n} Personen sind ausgeblendet (lebend oder privat).'], /\(yaşıyor veya gizli\)/);
  assert.deepEqual(Object.values(tr).flat().filter(x => /diyagram/i.test(x)), []);
});

test('Orte verlassen, während die Karte noch zoomt: kein Skriptfehler, Karte wird trotzdem entfernt', OPT, async t => {
  // Leaflet kommt sonst aus dem Netz: Attrappe, deren Zoom wie dort nach 250 ms endet und dabei auf die Karte zugreift
  const page = await seite(t, 1440, 'home', { vorher: () => {
    const ding = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : ding), apply: () => ding });
    window.__karten = [];
    window.L = { map: () => {
      const karte = { pane: { _leaflet_pos: 0 }, zoom: () => setTimeout(() => karte.pane._leaflet_pos, 250), remove: () => { karte.pane = undefined; } };
      window.__karten.push(karte);
      const m = new Proxy(ding, { get: (_, k) => (k === 'remove' ? karte.remove : k === 'setView' ? () => m : ding[k]) });
      return m;
    }, control: { zoom: () => ding }, tileLayer: () => ding, circleMarker: () => ding, latLngBounds: () => ding };
  } });
  for (const ms of [0, 150]) {
    await page.evaluate(() => { location.hash = '#/places'; });
    await page.waitForFunction(() => window.__karten.at(-1)?.pane);
    await page.evaluate(() => { window.__karten.at(-1).zoom(); });
    await page.waitForTimeout(ms);
    await page.evaluate(() => { location.hash = '#/persons'; });
    await page.waitForFunction(() => !window.__karten.at(-1).pane, null, { timeout: 3000 });
    await page.waitForTimeout(300);
    assert.deepEqual(skriptfehler(page), [], `nach ${ms} ms verlassen`);
  }
});
