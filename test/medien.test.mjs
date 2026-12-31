// Fotos (Blättern, Familienfotos, Hinweise für Leser), Orte, Personenliste (Ort, fehlende Angaben), Bericht „Offene Angaben“.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { umgebung, DEMO } from './helfer/umgebung.mjs';
import { launch, openPage, KEIN_BROWSER } from './helfer/browser.mjs';

const EXTERN = /unpkg|openstreetmap|tile|ERR_(INTERNET|NAME|NETWORK|CONNECTION|FAILED)/; // Karte lädt aus dem Netz
const browser = await launch();
const skip = !browser && KEIN_BROWSER;
let u, admin, ich, fam, fotos, tree, fremdeFam;
before(async () => {
  u = await umgebung();
  admin = await u.als('admin');
  tree = (await admin.get('/api/tree')).json;
  ich = u.info.me.id;
  fam = tree.families.find(f => f.man_id === ich || f.woman_id === ich);
  // Familie außerhalb des eigenen Haushalts (Großelternfamilie der „Ich“-Person bzw. irgendeine fremde)
  fremdeFam = tree.families.find(f => f.man_id && f.woman_id && f.man_id !== ich && f.woman_id !== ich && !tree.children.some(c => c.family_id === f.id && c.child_id === ich));
  await admin.put(`/api/persons/${ich}`, { notes: 'Erfundene Geschichte: Mit zwölf in die Stadt gekommen.' });
  const neu = async (title, date, link, datei = 'media/demo-0.png', mime = 'image/png') => {
    const r = await admin.post('/api/batch', { ops: [{ op: 'create', entity: 'media', data: { title, file: datei, mime, date } }, { op: 'create', entity: 'media_links', data: { media_id: '$0', ...link } }] });
    assert.equal(r.status, 200, r.text);
    return r.json[0].id;
  };
  fotos = {
    a: await neu('Schulhof', '1981', { person_id: ich, sort: 0 }),
    b: await neu('Maulbeerbaum', '1975', { person_id: ich, sort: 1 }, 'media/demo-1.png'),
    pdf: await neu('Urkunde', '', { person_id: ich, sort: 2 }, 'media/demo-2.pdf', 'application/pdf'),
    paar: await neu('Hochzeit der Eltern', '14.06.1995', { family_id: fam.id, sort: 0 }, 'media/demo-3.png'),
  };
});
after(async () => { await browser?.close(); await u?.ende(); });

async function seite(rolle, hash, opts = {}) {
  const page = await openPage(browser, u.url, { email: DEMO[rolle], password: DEMO.password, ...opts });
  await page.goto(`${u.url}/#/${hash}`);
  await page.waitForSelector('#view > *', { timeout: 15000 });
  return page;
}
const fertig = async page => { const f = page.fehler.filter(x => !EXTERN.test(x)); await page.context().close(); assert.deepEqual(f, []); };
const kopf = page => page.locator('body > .modal-wrap .modal-head h3').last().textContent();
const text = (page, sel) => page.locator(sel).last().textContent();
/** Mit einem Finger waagrecht über das Foto wischen (echte Touch-Ereignisse). */
async function wischen(page, dx) {
  const b = await page.locator('.media-big').boundingBox();
  const cdp = await page.context().newCDPSession(page);
  const x = b.x + b.width / 2, y = b.y + 30;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let i = 1; i <= 5; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx * i / 5, y }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

// ---------- Fotoansicht ----------

test('Galerie: Foto-Dialog blättert mit Pfeiltasten und Knöpfen, Eingaben landen beim richtigen Foto', { skip }, async () => {
  const page = await seite('admin', 'media');
  await page.fill('#md-q', 'Schulhof');
  await page.fill('#md-q', '');
  await page.selectOption('#md-f', 'img');
  const ids = await page.$$eval('.media-card', els => els.map(e => e.dataset.mid));
  await page.click('.media-card >> nth=0');
  assert.equal(await kopf(page), `Foto 1 von ${ids.length}`);
  await page.keyboard.press('ArrowRight');
  assert.equal(await kopf(page), `Foto 2 von ${ids.length}`);
  // Im Titelfeld bewegt die Pfeiltaste den Cursor, sie blättert nicht
  await page.fill('[data-mf=title]', 'Neuer Titel');
  await page.press('[data-mf=title]', 'ArrowRight');
  assert.equal(await kopf(page), `Foto 2 von ${ids.length}`);
  // Sofort weiterblättern: der noch nicht gespeicherte Titel gehört zum zweiten Foto
  await page.click('[data-step="1"]');
  assert.equal(await kopf(page), `Foto 3 von ${ids.length}`);
  await page.waitForTimeout(700);
  const m = (await admin.get('/api/tree')).json.media;
  assert.deepEqual(m.filter(x => x.title === 'Neuer Titel').map(x => x.id), [ids[1]]);
  // Vom ersten Foto rückwärts zum letzten
  for (let i = 0; i < 3; i++) await page.click('[data-step="-1"]');
  assert.equal(await kopf(page), `Foto ${ids.length} von ${ids.length}`);
  const orig = page.locator('.media-orig');
  assert.equal(await orig.getAttribute('target'), '_blank');
  assert.match(await orig.getAttribute('href'), /^\/media\//);
  await fertig(page);
});

test('Handy: Wischen blättert, Tipp auf einen Namen im Foto öffnet die Person und schließt den Dialog', { skip }, async () => {
  const page = await seite('viewer', `family/${ich}`, { device: 'handy' });
  await page.click('.self-slot [data-hint=photos]');
  await page.waitForSelector('.media-big img');
  const vorher = await kopf(page);
  assert.match(vorher, /^Foto 1 von [2-9]$/);
  await wischen(page, -160);
  await page.waitForFunction(() => /^Foto 2 /.test(document.querySelector('.modal-head h3').textContent));
  await wischen(page, 160);
  await page.waitForFunction(() => /^Foto 1 /.test(document.querySelector('.modal-head h3').textContent));
  await page.click('.modal .rel-row a.plink');
  await page.waitForSelector('body > .modal-wrap', { state: 'detached' });
  assert.match(page.url(), new RegExp(`family/${ich}`));
  await fertig(page);
});

test('Personenleiste: Fotos öffnen den Dialog statt der nackten Datei, PDF bleibt ein direkter Link', { skip }, async () => {
  for (const rolle of ['viewer', 'admin']) {
    const page = await seite(rolle, `family/${ich}`);
    const tile = id => `#inspector [data-sec=media] [data-mid="${id}"]`;
    await page.click(`${tile(fotos.b)} img`);
    await page.waitForSelector('.media-big img');
    assert.match(await kopf(page), /^Foto \d von \d$/, rolle);
    assert.match(await page.getAttribute('.media-big img', 'src'), /demo-1\.png$/, rolle);
    // Nur Fotos zum Blättern, die Urkunde (PDF) nicht
    const n = +(await kopf(page)).match(/von (\d)/)[1];
    const alle = tree.media_links.filter(l => l.person_id === ich).length + 2;
    assert.equal(n, alle, rolle);
    await page.keyboard.press('Escape');
    assert.equal(await page.getAttribute(`${tile(fotos.pdf)} a.tile-open`, 'target'), '_blank', rolle);
    await fertig(page);
  }
});

test('Galerie: Sortierung nach Aufnahmejahr, ohne Datum am Ende; Familienfoto nennt das Paar', { skip }, async () => {
  const page = await seite('admin', 'media');
  const erste = await page.getAttribute('.media-card >> nth=0', 'data-mid');
  assert.equal(erste, fotos.paar, 'zuletzt Hinzugefügtes zuerst');
  assert.match(await page.textContent(`.media-card[data-mid="${fotos.paar}"]`), / & /);
  await page.selectOption('#md-s', 'date');
  const ids = await page.$$eval('.media-card', els => els.map(e => e.dataset.mid));
  const data = new Map((await admin.get('/api/tree')).json.media.map(m => [m.id, m.date]));
  const jahre = ids.map(id => +(data.get(id).match(/\d{4}/)?.[0] || 9999));
  assert.deepEqual(jahre, [...jahre].sort((a, b) => a - b));
  assert.ok(jahre.at(-1) === 9999 && jahre[0] < 1990);
  await fertig(page);
});

// ---------- Familienfotos ----------

test('Familienfoto erscheint für die Betrachterin in „Familie ansehen“ und lässt sich öffnen', { skip }, async () => {
  const page = await seite('viewer', `family/${ich}`);
  assert.match(await page.textContent(`#inspector .fam-open[data-fid="${fam.id}"]`), /1 Foto$/);
  await page.click(`.ring[data-fid="${fam.id}"]`);
  const tile = page.locator(`.modal [data-mid="${fotos.paar}"]`);
  assert.equal(await tile.count(), 1);
  assert.equal(await page.locator('.modal [data-fact=photo-add]').count(), 0, 'kein Hochladen für Leser');
  await tile.locator('img').click();
  await page.waitForSelector('.media-big img');
  assert.match(await text(page, '.modal .media-view'), /Hochzeit der Eltern/);
  assert.match(await text(page, '.modal .media-view'), /Familie .+ & /);
  await fertig(page);
});

test('Mitwirkende: Foto zur eigenen Familie hochladen, vorhandenes zuordnen und wieder lösen; fremde Familie abgelehnt', { skip }, async () => {
  const mit = await u.als('contributor');
  const links = async () => (await mit.get('/api/tree')).json.media_links.filter(l => l.family_id === fam.id);
  const page = await seite('contributor', `family/${ich}`);
  await page.click(`.ring[data-fid="${fam.id}"]`);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-fact=photo-add]')]);
  await chooser.setFiles(path.join(u.dir, 'media', 'demo-5.png'));
  await page.waitForFunction(() => document.querySelectorAll('.modal .media-tile').length === 2);
  assert.equal((await links()).length, 2);
  // Vorhandenes Foto: die Fotos des Paares stehen vorn
  await page.click('[data-fact=photo-pick]');
  const erstes = await page.locator('body > .modal-wrap >> nth=1').locator('.media-tile >> nth=0').getAttribute('data-mid');
  await page.locator('body > .modal-wrap >> nth=1').locator('.media-tile >> nth=0').click();
  await page.waitForFunction(() => document.querySelectorAll('.modal .media-tile').length === 3);
  assert.ok((await links()).some(l => l.media_id === erstes));
  assert.ok(tree.media_links.some(l => l.media_id === erstes && [fam.man_id, fam.woman_id].includes(l.person_id)) || [fotos.a, fotos.b].includes(erstes));
  // Lösen im Foto-Dialog; der Familien-Dialog darunter zeigt es danach nicht mehr
  await page.click(`.modal [data-mid="${erstes}"] .tile-open`);
  await page.locator('.modal .rel-row', { hasText: 'Familie' }).locator('[data-unlink]').click();
  await page.waitForFunction(() => ![...document.querySelectorAll('.media-view .rel-row')].some(r => /Familie/.test(r.textContent)));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelectorAll('.modal .media-tile').length === 2);
  assert.ok(!(await links()).some(l => l.media_id === erstes));
  await fertig(page);
  // Der Server entscheidet: keine Zuordnung an eine Familie außerhalb der eigenen
  const eigenes = (await links())[1].media_id;
  assert.equal((await mit.post('/api/media_links', { media_id: eigenes, family_id: fremdeFam.id })).status, 403);
  assert.equal((await (await u.als('viewer')).post('/api/media_links', { media_id: eigenes, family_id: fam.id })).status, 403);
});

// ---------- Hinweise für Leser ----------

test('Leser am Handy: Familienansicht zeigt „Geschichte lesen“ und Fotozahl; Tipp öffnet die Geschichte auch bei zugeklapptem Abschnitt', { skip }, async () => {
  const page = await seite('viewer', `family/${ich}`, { device: 'handy' });
  await page.evaluate(() => localStorage.setItem('ft.insp.sections', JSON.stringify({ notes: false })));
  await page.reload();
  const hint = page.locator('.self-slot [data-hint=notes]');
  await hint.waitFor();
  assert.match(await page.textContent('.self-slot [data-hint=photos]'), /\d Fotos/);
  await hint.click();
  const story = page.locator('#inspector .ro-notes');
  await story.waitFor({ state: 'visible' });
  await page.waitForFunction(() => { const r = document.querySelector('#inspector .ro-notes').getBoundingClientRect(); return r.top > 0 && r.bottom < innerHeight; });
  assert.match(await story.textContent(), /Erfundene Geschichte/);
  // Zurück schließt die Leiste und bleibt bei der Person
  await page.goBack();
  await page.waitForFunction(() => !document.getElementById('app').classList.contains('with-inspector'));
  assert.match(page.url(), new RegExp(`family/${ich}`));
  await fertig(page);
});

test('Hinweise nur, wo es Inhalt gibt; am großen Bildschirm nur in der Leiste', { skip }, async () => {
  const sicht = (await (await u.als('viewer')).get('/api/tree')).json;
  const leer = sicht.persons.find(p => !p.notes && !sicht.media_links.some(l => l.person_id === p.id));
  let page = await seite('viewer', `family/${leer.id}`, { device: 'handy' });
  assert.equal(await page.locator('.p-hints').count(), 0);
  await fertig(page);
  page = await seite('viewer', `family/${ich}`);
  assert.equal(await page.locator('.self-slot .p-hints').isVisible(), false);
  assert.equal(await page.locator('#inspector .p-hints').isVisible(), true);
  await fertig(page);
});

// ---------- Orte ----------

test('Koordinatensuche: Antwort nach Ortswechsel oder Verlassen überschreibt nichts, gespeichert wird trotzdem', { skip }, async () => {
  const page = await seite('admin', 'places');
  let frei = [];
  await page.route('https://nominatim.openstreetmap.org/**', async r => {
    await new Promise(ok => frei.push(ok));
    await r.fulfill({ json: [{ lat: '40.12345', lon: '30.5', display_name: 'Antwort' }], headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  const [a, b] = ['Ankara', 'Mainz'].map(n => tree.places.find(p => p.name === n));
  const zeile = p => page.click(`#pl-body tr[data-id="${p.id}"] [data-open]`);
  const suchen = async () => { await page.click('[data-geo]'); while (!frei.length) await page.waitForTimeout(20); };
  const antwort = async () => { frei.forEach(f => f()); frei = []; await page.waitForSelector('.toast.ok'); await page.waitForTimeout(200); };
  const lat = async p => (await admin.get('/api/tree')).json.places.find(x => x.id === p.id).lat;
  await zeile(a); await suchen(); await zeile(b); await antwort();
  assert.equal(await page.inputValue('#pl-detail [data-f=name]'), 'Mainz');
  assert.equal(await page.getAttribute('#pl-body tr.on', 'data-id'), b.id);
  assert.equal(await lat(a), 40.12345);
  // Ansicht verlassen, bevor die Antwort kommt: gespeichert, aber keine Fehlermeldung
  await page.evaluate(() => document.getElementById('toasts').replaceChildren());
  await suchen();
  await page.goto(`${u.url}/#/persons`);
  await page.waitForSelector('#pf-wrap');
  await antwort();
  assert.equal(await page.locator('.toast.error').count(), 0);
  assert.equal(await lat(b), 40.12345);
  await fertig(page);
});

// ---------- Personenliste und Suche ----------

test('Suche: Geburtsort in Liste und Kopfsuche mit niedrigstem Rang, nicht im Auswahldialog', { skip }, async () => {
  const r = await admin.post('/api/persons', { first_name: 'Test', last_name: 'Ankaralı', gender: 'M' });
  const ankara = tree.places.find(p => p.name === 'Ankara').id;
  const geboren = new Set(tree.events.filter(e => e.type === 'BIRT' && e.place_id === ankara).map(e => e.person_id));
  assert.ok(geboren.size > 20);
  const page = await seite('admin', 'persons');
  // Kopfsuche: Name zuerst, danach die dort Geborenen mit Grund
  await page.fill('#global-search', 'Ankara');
  await page.waitForSelector('.sr-row');
  const treffer = await page.$$eval('.sr-row', els => els.map(e => ({ pid: e.dataset.pid, text: e.textContent })));
  assert.equal(treffer[0].pid, r.json.id);
  assert.ok(treffer.length > 5 && treffer.slice(1).every(x => geboren.has(x.pid) && /Geburtsort: Ankara/.test(x.text)));
  // Wortanfang: mitten im Wort trifft kein Ort
  await page.fill('#global-search', 'estfalen');
  await page.waitForSelector('.sr-empty');
  // Liste: Namen haben Vorrang, erst ohne Namenstreffer zählt der Geburtsort
  await page.fill('#pf-q', 'Ankara');
  await page.waitForFunction(() => /^1 von/.test(document.querySelector('#pf-count').textContent));
  await admin.del(`/api/persons/${r.json.id}`);
  await page.reload();
  await page.fill('#pf-q', 'Ankara');
  await page.waitForFunction(n => document.querySelector('#pf-count').textContent.startsWith(`${n} von`), geboren.size);
  assert.match(await page.textContent('#pf-count'), /nach Geburtsort/);
  // Auswahldialog: nur Namen
  await page.goto(`${u.url}/#/reports?type=person`);
  await page.click('[data-act=pick]');
  await page.fill('.modal .search-input', 'Ankara');
  assert.equal(await page.locator('.modal .pick-row').count(), 0);
  await fertig(page);
});

test('Personenliste: Filter nach Ort und fehlenden Angaben, auch über die Adresse und aus der Ortsansicht', { skip }, async () => {
  const mainz = tree.places.find(p => p.name === 'Mainz').id;
  const dort = new Set();
  for (const e of tree.events.filter(x => x.place_id === mainz)) {
    if (e.person_id) dort.add(e.person_id);
    else { const f = tree.families.find(x => x.id === e.family_id); for (const id of [f.man_id, f.woman_id]) if (id) dort.add(id); }
  }
  const page = await seite('admin', 'places');
  await page.click(`#pl-body tr[data-id="${mainz}"] [data-open]`);
  await page.click('#pl-detail a[href^="#/persons?place="]');
  await page.waitForSelector('#pf-count');
  const zahl = async () => +(await page.textContent('#pf-count')).match(/^\d+/)[0];
  assert.equal(await zahl(), dort.size);
  assert.match(await page.textContent('#pf-place option:checked'), new RegExp(`^Mainz \\(${dort.size}\\)$`));
  // Zusätzlich „Geburtsdatum fehlt“
  await page.selectOption('#pf-miss', 'birthdate');
  const mitDatum = new Set(tree.events.filter(e => ['BIRT', 'CHR', 'BAPM'].includes(e.type) && e.date).map(e => e.person_id));
  assert.equal(await zahl(), [...dort].filter(id => !mitDatum.has(id)).length);
  assert.match(await page.textContent('#pf-ftoggle'), /\(2\)/);
  // Eltern und Foto über die Adresse; setzt den Ortsfilter zurück
  await page.goto(`${u.url}/#/persons?missing=parents`);
  await page.waitForFunction(() => document.querySelector('#pf-miss').value === 'parents');
  assert.equal(await page.inputValue('#pf-place'), '');
  const kinder = new Set(tree.children.map(c => c.child_id));
  assert.equal(await zahl(), (await admin.get('/api/tree')).json.persons.filter(p => !kinder.has(p.id)).length);
  await fertig(page);
});

// ---------- Bericht „Offene Angaben“ ----------

test('Bericht „Offene Angaben“: Schreiblinien und Fortschritt; Quellen, Fotos und Lebende abwählbar', { skip }, async () => {
  const page = await seite('admin', `reports?type=open&person=${ich}`);
  const blatt = () => page.locator('#rp-paper').innerText();
  const kids = tree.children.filter(c => c.family_id === fam.id).map(c => tree.persons.find(p => p.id === c.child_id));
  const ohne = kids.find(k => !tree.events.some(e => e.person_id === k.id && e.type === 'BIRT'));
  assert.ok(ohne, 'Demo: ein Kind ohne Geburtsdaten');
  const eintrag = page.locator('.rp-open', { hasText: `${ohne.first_name} ${ohne.last_name}` }).filter({ hasText: 'Geburtsdatum' });
  assert.ok(await eintrag.count() >= 1);
  assert.deepEqual((await eintrag.first().locator('.rp-fill span').allTextContents()).slice(0, 2), ['Geburtsdatum', 'Geburtsort']);
  let t = await blatt();
  const pct = +t.match(/(\d+)\s%/)[1];
  assert.ok(pct > 0 && pct < 100);
  assert.doesNotMatch(t, /Quelle|Foto –/);
  // Mit Quellen und Fotos: mehr Zeilen, kleinerer Anteil
  await page.check('[data-opt=src]');
  await page.waitForFunction(() => /Quelle \(/.test(document.querySelector('#rp-paper').innerText));
  await page.check('[data-opt=foto]');
  await page.waitForFunction(() => /Foto –/.test(document.querySelector('#rp-paper').innerText));
  assert.ok(+(await blatt()).match(/(\d+)\s%/)[1] < pct);
  // Lebende ausblenden: weder Namen noch Daten auf dem Blatt (auch nicht im Titel)
  await page.goto(`${u.url}/#/reports?type=open&person=${ich}&nolive=1`);
  await page.waitForFunction(() => /ausgeblendet/.test(document.querySelector('#rp-paper')?.innerText || ''));
  t = await blatt();
  const icht = tree.persons.find(p => p.id === ich);
  for (const p of [icht, ...kids.filter(k => !tree.events.some(e => e.person_id === k.id && e.type === 'DEAT'))]) assert.ok(!t.includes(`${p.first_name} ${p.last_name}`), 'Name einer lebenden Person steht im Bericht');
  assert.match(t, /Lebende Person/);
  // Zweig mit vielen Generationen: jede Person nur einmal, Verstorbene mit offenem Sterbedatum
  await page.goto(`${u.url}/#/reports?type=open&person=${u.info.root.id}&gen=12&nolive=1`);
  await page.waitForFunction(() => document.querySelectorAll('.rp-open').length > 50);
  const pids = await page.$$eval('.rp-open .rp-desc-name a', els => els.map(e => e.dataset.pid));
  assert.equal(new Set(pids).size, pids.length);
  assert.ok(await page.locator('.rp-fill span', { hasText: /^Sterbedatum$/ }).count() > 0);
  await fertig(page);
});

test('Bericht „Offene Angaben“ ohne Lebende: im Zweifel lebend – dieselbe Regel wie auf dem Server', { skip }, async () => {
  const op = (entity, data) => ({ op: 'create', entity, data });
  const r = await admin.post('/api/batch', { ops: [
    op('persons', { first_name: 'Rifat', last_name: 'Zweifel', gender: 'M' }), op('persons', { first_name: 'Dudu', last_name: 'Zweifel', gender: 'F' }),
    op('families', { man_id: '$0', woman_id: '$1', rel_type: 'married' }),
    op('events', { person_id: '$0', type: 'BIRT', date: '1900' }), op('events', { person_id: '$0', type: 'DEAT', date: '1975' }), op('events', { person_id: '$1', type: 'DEAT', date: '1990' }),
    op('persons', { first_name: 'Undatiert', last_name: 'Zweifel', gender: 'F' }), op('children', { family_id: '$2', child_id: '$6' }),
    op('persons', { first_name: 'Nachher', last_name: 'Zweifel', gender: 'M' }), op('children', { family_id: '$2', child_id: '$8' }), op('events', { person_id: '$8', type: 'BIRT', date: 'nach 1905' }),
    op('persons', { first_name: 'Verstorben', last_name: 'Zweifel', gender: 'M' }), op('children', { family_id: '$2', child_id: '$11' }), op('events', { person_id: '$11', type: 'DEAT', date: '2001' }),
    op('persons', { first_name: 'Altvorder', last_name: 'Zweifel', gender: 'M' }), op('children', { family_id: '$2', child_id: '$14' }), op('events', { person_id: '$14', type: 'BIRT', date: '1902' })] });
  assert.equal(r.status, 200, r.text);
  // Der Server hält beide für lebend: im GEDCOM ohne Lebende fehlt ihr Name
  const ged = (await admin.get('/api/export/gedcom?living=0')).text;
  assert.match(ged, /Verstorben/);
  assert.doesNotMatch(ged, /Undatiert|Nachher/);
  const page = await seite('admin', `reports?type=open&person=${r.json[0].id}`);
  await page.waitForSelector('.rp-open');
  assert.match(await page.locator('#rp-paper').innerText(), /Nachher Zweifel[\s\S]*Undatiert Zweifel/);
  await page.check('[data-opt=nolive]');
  await page.waitForFunction(() => /2 Personen sind ausgeblendet/.test(document.querySelector('#rp-paper').innerText));
  const blatt = await page.locator('#rp-paper').innerText();
  assert.doesNotMatch(blatt, /Undatiert|Nachher|1905/);
  assert.match(blatt, /Altvorder Zweifel[\s\S]*Verstorben Zweifel/); // Verstorbene und über 110-Jährige bleiben im Bericht
  await fertig(page);
});
