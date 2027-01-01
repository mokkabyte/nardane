// Eingeben und Speichern ohne Verlust: gleichzeitiges Bearbeiten, Warteschlange, Dialoge, Datum, Orte, Suche.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { umgebung, DEMO } from './helfer/umgebung.mjs';
import { launch, openPage, KEIN_BROWSER } from './helfer/browser.mjs';
import { mergeTexts } from '../public/js/store.js';
import { dateIssue } from '../public/js/dates.js';

const browser = await launch();
const ohne = { skip: !browser && KEIN_BROWSER };
let u, admin, edi, mit;
before(async () => { u = await umgebung(); admin = await u.als('admin'); edi = await u.als('editor'); mit = await u.als('contributor'); });
after(async () => { await browser?.close(); await u?.ende(); });

const warte = ms => new Promise(r => setTimeout(r, ms));
/** Wartet, bis fn() etwas Wahres liefert. */
async function bis(fn, was = 'Bedingung', ms = 8000) {
  const ende = Date.now() + ms;
  let v;
  while (Date.now() < ende) { v = await fn(); if (v) return v; await warte(60); }
  assert.fail(`Zeitüberschreitung: ${was} (zuletzt: ${JSON.stringify(v)})`);
}
const neu = async (data = {}, c = admin) => (await c.post('/api/persons', { first_name: 'Probe', last_name: 'Testmann', gender: 'M', ...data })).json;
const lies = async (e, id) => (await admin.get(`/api/${e}/${id}`)).json;
const seite = (rolle, device = 'desktop', extra = {}) => openPage(browser, u.url, { email: DEMO[rolle], password: DEMO.password, device, ...extra });
/** Person mit offener Bearbeitungsleiste zeigen. */
async function zeige(page, pid) {
  await page.goto(`${u.url}/#/family/${pid}`);
  await page.waitForSelector('#view .pcard[data-pid]');
  if (!(await page.isVisible('#inspector'))) await page.click('#btn-inspector');
  await page.waitForSelector(`#inspector[data-pid="${pid}"] .insp-head`);
}
const zu = async page => { await page.context().setOffline(false).catch(() => {}); await page.context().close(); };
const toasts = page => page.$$eval('.toast-msg', x => x.map(y => y.textContent));

// ---------- Gleichzeitiges Bearbeiten ----------

test('Server: anderer Stand als der Ausgangswert → 409 mit gespeichertem Text, ohne _base ohne Prüfung', async () => {
  const p = await neu({ notes: 'Anfang.' });
  await admin.put(`/api/persons/${p.id}`, { notes: 'Anfang. Lange Geschichte.' });
  const r = await edi.put(`/api/persons/${p.id}`, { notes: 'Anfang. Zusatz.', _base: { notes: 'Anfang.' } });
  assert.equal(r.status, 409);
  assert.deepEqual(r.json.conflict, { notes: 'Anfang. Lange Geschichte.' });
  assert.equal(r.json.own, false);
  assert.ok(!('by' in r.json), 'Mitglieder erfahren nicht, wer es war');
  assert.equal((await lies('persons', p.id)).notes, 'Anfang. Lange Geschichte.');
  // Leerraum und Datumsschreibweise sind kein Unterschied; ein Feld ohne Ausgangswert wird überschrieben
  assert.equal((await edi.put(`/api/persons/${p.id}`, { notes: 'Neu', _base: { notes: ' Anfang.\r\nLange  Geschichte. ' } })).status, 200);
  assert.equal((await edi.put(`/api/persons/${p.id}`, { notes: 'Ohne Ausgangswert' })).status, 200);
  const ev = (await admin.post('/api/events', { person_id: p.id, type: 'BIRT', date: '12.03.1950' })).json;
  assert.equal((await edi.put(`/api/events/${ev.id}`, { date: '1951', _base: { date: '12 March 1950' } })).status, 200);
  const a = await admin.put(`/api/events/${ev.id}`, { date: '1960', _base: { date: '1950' } });
  assert.deepEqual([a.status, a.json.conflict, a.json.by], [409, { date: '1951' }, 'Demo Bearbeiterin']);
});

test('Server: Mitwirkende bekommen im 409 nur, was sie auch sehen', async () => {
  const p = await neu({ notes: 'eigene Notiz' }, mit);
  await admin.put(`/api/persons/${p.id}`, { notes: 'vom Admin ergänzt' });
  const r = await mit.put(`/api/persons/${p.id}`, { notes: 'eigene Notiz 2', _base: { notes: 'eigene Notiz' } });
  assert.equal(r.status, 409);
  const sicht = (await mit.get('/api/tree')).json.persons.find(x => x.id === p.id);
  assert.equal(r.json.conflict.notes, sicht.notes);
  // Fremde Person: weiterhin schlicht verboten, ohne Hinweis auf den gespeicherten Wert
  const fremd = await neu({ notes: 'geheim' });
  const f = await mit.put(`/api/persons/${fremd.id}`, { notes: 'x', _base: { notes: 'y' } });
  assert.equal(f.status, 403);
  assert.ok(!f.text.includes('geheim'));
});

test('Texte zusammenführen: nichts geht verloren, nichts verdoppelt sich', () => {
  assert.equal(mergeTexts('Anfang.', 'Anfang. Zusatz.', 'Anfang. Lange Geschichte.'), 'Anfang. Lange Geschichte.\nZusatz.');
  assert.equal(mergeTexts('eins zwei drei', 'eins ZWEI drei', 'eins zwei drei vier'), 'eins ZWEI drei vier');
  assert.equal(mergeTexts('eins zwei drei vier', 'eins zwei drei VIER', 'EINS zwei drei vier'), 'EINS zwei drei VIER');
  assert.equal(mergeTexts('', 'meins', 'deins'), 'deins\nmeins');
  assert.equal(mergeTexts('alt', 'alt', 'neu'), 'neu');
});

test('Zwei Sitzungen, dieselbe Notiz: beide Texte bleiben erhalten (zusammenführen)', ohne, async () => {
  const p = await neu({ notes: 'Anfang.' });
  const a = await seite('admin'), b = await seite('editor');
  await zeige(a, p.id); await zeige(b, p.id);
  await a.fill('#inspector [data-pf=notes]', 'Anfang. Lange Geschichte vom Dorf.');
  await bis(async () => (await lies('persons', p.id)).notes.includes('Dorf'), 'Admin gespeichert');
  await b.click('#inspector [data-pf=notes]');
  await b.keyboard.press('Control+End');
  await b.keyboard.type(' War Schmied.', { delay: 20 });
  await b.waitForSelector('.modal .cf');
  assert.equal((await lies('persons', p.id)).notes, 'Anfang. Lange Geschichte vom Dorf.', 'nichts überschrieben');
  assert.equal(await b.textContent('[data-mine]'), 'Anfang. War Schmied.');
  assert.equal(await b.textContent('[data-theirs]'), 'Anfang. Lange Geschichte vom Dorf.');
  assert.equal(await b.inputValue('#inspector [data-pf=notes]'), 'Anfang. War Schmied.', 'Getipptes steht noch im Feld');
  await b.click('.modal-foot .btn:has-text("Beide zusammenführen")');
  const soll = 'Anfang. Lange Geschichte vom Dorf.\nWar Schmied.';
  await bis(async () => (await lies('persons', p.id)).notes === soll, 'zusammengeführt');
  assert.equal(await b.inputValue('#inspector [data-pf=notes]'), soll);
  // Der Browser leert den Speicher erst mit der Antwort, der Server hat den Text schon vorher
  await bis(async () => (await b.evaluate(() => localStorage.getItem(Object.keys(localStorage).find(k => k.startsWith('ft.pending.')) || ''))) === null, 'nichts mehr ausstehend');
  await zu(a); await zu(b);
});

test('Meine behalten, die andere übernehmen, später entscheiden – auch nach Neuladen', ohne, async () => {
  const p = await neu({ nickname: 'Alt', notes: 'N0' });
  const b = await seite('editor');
  await zeige(b, p.id);
  // Meine behalten (kurzes Feld: kein „Zusammenführen“)
  await admin.put(`/api/persons/${p.id}`, { nickname: 'Admin' });
  await b.fill('#inspector [data-pf=nickname]', 'Meiner');
  await b.waitForSelector('.modal .cf');
  assert.equal(await b.locator('.modal-foot .btn').count(), 2);
  await b.click('.modal-foot .btn:has-text("Meine behalten")');
  await bis(async () => (await lies('persons', p.id)).nickname === 'Meiner', 'eigene Fassung');
  // Schließen = später: Statuszeile bietet die Entscheidung weiter an, der Text überlebt das Neuladen
  await admin.put(`/api/persons/${p.id}`, { notes: 'N1 vom Admin' });
  await b.fill('#inspector [data-pf=notes]', 'N0 und mein Text');
  await b.waitForSelector('.modal .cf');
  await b.keyboard.press('Escape');
  await b.waitForSelector('#inspector [data-act=save-conflict]');
  await b.type('#inspector [data-pf=notes]', '!');
  assert.equal((await lies('persons', p.id)).notes, 'N1 vom Admin');
  b.on('dialog', d => d.accept()); // „Seite verlassen?“
  await b.waitForTimeout(100); // erst muss der geschlossene Dialog seinen Verlaufseintrag zurückgenommen haben
  await b.reload();
  await b.waitForSelector('.modal .cf');
  assert.match(await b.textContent('[data-mine]'), /N0 und mein Text/);
  await b.click('.modal-foot .btn:has-text("Die andere übernehmen")');
  await b.waitForSelector('.modal', { state: 'detached' });
  await bis(async () => (await b.inputValue('#inspector [data-pf=notes]')) === 'N1 vom Admin', 'Feld zeigt die andere Fassung');
  assert.equal((await lies('persons', p.id)).notes, 'N1 vom Admin');
  await zu(b);
});

test('Zügig weitergetippt oder Antwort verloren: kein falscher Konflikt mit sich selbst', ohne, async () => {
  const p = await neu({ notes: 'Start' });
  const page = await seite('editor');
  await zeige(page, p.id);
  // Langsame Antworten: Es wird weitergetippt, während die vorige Speicherung läuft
  let verloren = 0;
  await page.route('**/api/persons/*', async r => {
    if (r.request().method() !== 'PUT') return r.continue();
    if (verloren > 0) { verloren--; await r.fetch(); return r.abort(); } // angekommen, Antwort verloren
    await warte(500);
    return r.continue();
  });
  await page.click('#inspector [data-pf=notes]');
  await page.keyboard.press('Control+End');
  for (const w of [' eins', ' zwei', ' drei', ' vier', ' fünf']) { await page.keyboard.type(w); await warte(620); } // gesendet nach 450 ms, Antwort nach 950
  await bis(async () => (await lies('persons', p.id)).notes === 'Start eins zwei drei vier fünf', 'alles gespeichert');
  verloren = 1;
  await page.keyboard.type(' sechs');
  await page.waitForSelector('#inspector [data-act=save-retry]');
  await page.keyboard.type(' sieben');
  await page.click('#inspector [data-act=save-retry]');
  await bis(async () => (await lies('persons', p.id)).notes === 'Start eins zwei drei vier fünf sechs sieben', 'nachgesendet');
  await warte(900);
  assert.equal(await page.locator('.cf').count(), 0);
  await zu(page);
});

test('Fremde Änderung kam mit einer eigenen Antwort mit: das Feld zeigt sie, nichts wird still überschrieben', ohne, async () => {
  const p = await neu({ notes: 'Stand A', nickname: '' });
  const page = await seite('editor');
  await zeige(page, p.id);
  await admin.put(`/api/persons/${p.id}`, { notes: 'Stand B vom Admin' });
  await page.fill('#inspector [data-pf=nickname]', 'Mimi');
  await bis(async () => (await page.inputValue('#inspector [data-pf=notes]')) === 'Stand B vom Admin', 'Notizfeld nachgezogen');
  await page.click('#inspector [data-pf=notes]');
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' + meins');
  await bis(async () => (await lies('persons', p.id)).notes === 'Stand B vom Admin + meins', 'ergänzt statt ersetzt');
  assert.equal(await page.locator('.cf').count(), 0);
  await zu(page);
});

// ---------- Warteschlange bei Funkloch ----------

test('Quellen, Orte, To-Dos, Medien, Etiketten: offline Getipptes wird nachgesendet, der Cursor bleibt im Feld', ohne, async () => {
  const baum = (await admin.get('/api/tree')).json;
  const q = baum.sources[0], ort = baum.places.find(x => x.name === 'Mainz'), td = (await admin.post('/api/todos', { title: 'Aufgabe' })).json, med = baum.media[0], lab = baum.labels[0];
  const page = await seite('admin');
  const faelle = [
    ['labels', lab.id, '#/settings', `[data-rec="labels:${lab.id}"] [data-lf=title]`, 'title'],
    ['sources', q.id, `#/sources/${q.id}`, '#sc-detail [data-f=notes]', 'notes'],
    ['places', ort.id, `#/places/${ort.id}`, '#pl-detail [data-f=notes]', 'notes'],
    ['todos', td.id, '#/todos', `tr[data-tid="${td.id}"] [data-f=description]`, 'description'],
    ['media', med.id, '#/media', '.modal [data-mf=description]', 'description'],
  ];
  for (const [entity, id, route, sel, f] of faelle) {
    await page.goto(`${u.url}/${route}`);
    if (entity === 'media') await page.click(`[data-mid="${id}"]`);
    await page.waitForSelector(sel);
    await page.context().setOffline(true);
    await page.fill(sel, '');
    await page.keyboard.type('Abschrift', { delay: 30 });
    await page.waitForSelector('.save-status [data-act=save-retry]:visible');
    assert.ok(await page.evaluate(() => Object.keys(localStorage).some(k => k.startsWith('ft.pending.'))), `${entity}: Warteschlange`);
    await page.keyboard.type(' fertig');
    await page.context().setOffline(false);
    await bis(async () => (await lies(entity, id))[f] === 'Abschrift fertig', `${entity} nachgesendet`);
    assert.equal(await page.evaluate(s => document.activeElement === document.querySelector(s), sel), true, `${entity}: Fokus bleibt`);
    if (entity === 'media') await page.keyboard.press('Escape');
  }
  await zu(page);
});

test('Quelle: 100 ms nach dem Tippen neu geladen – nichts verloren; Galerie zeigt den neuen Titel', ohne, async () => {
  const baum = (await admin.get('/api/tree')).json;
  const q = (await admin.post('/api/sources', { title: 'Taufbuch' })).json, med = baum.media[1];
  const page = await seite('admin');
  await page.goto(`${u.url}/#/sources/${q.id}`);
  await page.fill('#sc-detail [data-f=text]', 'Zeile eins');
  await warte(100);
  await page.reload();
  await bis(async () => (await lies('sources', q.id)).text === 'Zeile eins', 'gespeichert');
  await page.goto(`${u.url}/#/media`);
  await page.click(`[data-mid="${med.id}"]`);
  await page.fill('.modal [data-mf=title]', 'Hochzeit im Garten');
  await page.fill('.modal [data-mf=date]', '12 Mart 1975');
  await bis(async () => (await page.textContent(`#md-grid [data-mid="${med.id}"]`)).includes('Hochzeit im Garten'), 'Galerie aufgefrischt');
  await bis(async () => (await lies('media', med.id)).date === '12.03.1975', 'Mediendatum in deutscher Schreibweise');
  await zu(page);
});

test('Offline getippt, inzwischen anders gespeichert: beim Nachsenden wird gefragt statt überschrieben', ohne, async () => {
  const p = await neu({ notes: 'Basis' });
  const page = await seite('editor');
  await zeige(page, p.id);
  await page.context().setOffline(true);
  await page.click('#inspector [data-pf=notes]');
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' im Zug getippt');
  await page.waitForSelector('#inspector [data-act=save-retry]');
  await admin.put(`/api/persons/${p.id}`, { notes: 'Basis vom Admin geändert' });
  await page.context().setOffline(false);
  await page.waitForSelector('.modal .cf');
  assert.equal(await page.textContent('[data-mine]'), 'Basis im Zug getippt');
  assert.equal((await lies('persons', p.id)).notes, 'Basis vom Admin geändert');
  await page.click('.modal-foot .btn:has-text("Beide zusammenführen")');
  await bis(async () => (await lies('persons', p.id)).notes === 'Basis vom Admin geändert\nim Zug getippt', 'zusammengeführt');
  await zu(page);
});

test('Konflikt in der Ansicht „Quellen“: Entscheidung dort, Liste und Feld stimmen danach', ohne, async () => {
  const q = (await admin.post('/api/sources', { title: 'Kirchenbuch' })).json;
  const page = await seite('admin');
  await page.goto(`${u.url}/#/sources/${q.id}`);
  await page.waitForSelector('#sc-detail [data-f=title]');
  await admin.put(`/api/sources/${q.id}`, { title: 'Kirchenbuch Band 2' });
  await page.fill('#sc-detail [data-f=title]', 'Kirchenbuch Mainz');
  await page.waitForSelector('.modal .cf');
  assert.match(await page.textContent('.cf'), /auf einem anderen Gerät/);
  await page.click('.modal-foot .btn:has-text("Die andere übernehmen")');
  await page.waitForSelector('.modal', { state: 'detached' });
  assert.equal(await page.inputValue('#sc-detail [data-f=title]'), 'Kirchenbuch Band 2');
  assert.match(await page.textContent(`#sc-body tr[data-id="${q.id}"]`), /Band 2/);
  await page.fill('#sc-detail [data-f=title]', 'Kirchenbuch Band 2a');
  await bis(async () => (await lies('sources', q.id)).title === 'Kirchenbuch Band 2a', 'danach normal weiter');
  assert.equal(await page.locator('.cf').count(), 0);
  await zu(page);
});

// ---------- Protokoll beim Tippen ----------

test('Langsam getippt = ein Schritt im Protokoll; Rückgängig führt genau auf den Stand davor', async () => {
  const p = await neu({ notes: 'Vorher' });
  const zeilen = async () => (await admin.get('/api/changes?limit=60')).json.filter(r => r.entity === 'persons' && r.after?.id === p.id && r.action === 'update');
  const vorher = await lies('persons', p.id);
  let text = 'Vorher';
  for (const ch of ' Oma kam') { text += ch; await edi.put(`/api/persons/${p.id}`, { notes: text }); }
  let z = await zeilen();
  assert.equal(z.length, 1);
  assert.deepEqual([z[0].before.notes, z[0].after.notes, z[0].can_undo], ['Vorher', 'Vorher Oma kam', true]);
  // Anderes Feld, anderer Benutzer: eigene Schritte
  await edi.put(`/api/persons/${p.id}`, { nickname: 'M' });
  await admin.put(`/api/persons/${p.id}`, { nickname: 'Me' });
  z = await zeilen();
  assert.equal(z.length, 3);
  for (const r of z) assert.equal((await admin.post(`/api/changes/${r.batch_id}/undo`)).status, 200);
  assert.deepEqual({ ...(await lies('persons', p.id)) }, { ...vorher });
  // Nach dem Rückgängigmachen verschmilzt Neues nicht mit dessen Eintrag
  await admin.put(`/api/persons/${p.id}`, { notes: 'Vorher!' });
  const [neueste] = await zeilen();
  assert.deepEqual([neueste.before.notes, neueste.after.notes, neueste.undone_at], ['Vorher', 'Vorher!', null]);
  // Zurück zum Ausgangstext: eigener Schritt, kein Eintrag ohne Unterschied
  await admin.put(`/api/persons/${p.id}`, { notes: 'Vorher' });
  const [zurueck] = await zeilen();
  assert.deepEqual([zurueck.before.notes, zurueck.after.notes], ['Vorher!', 'Vorher']);
});

test('Rückgängig mit altem Listenstand: inzwischen Dazugeschriebenes bleibt, die Liste zeigt den neuen Stand', async () => {
  const p = await neu({ notes: 'Alt.' });
  await edi.put(`/api/persons/${p.id}`, { notes: 'Alt. Erster Satz.' });
  const [gesehen] = (await admin.get('/api/changes?limit=1')).json;
  await warte(5); // sonst womöglich dieselbe Millisekunde
  await edi.put(`/api/persons/${p.id}`, { notes: 'Alt. Erster Satz. Zweiter Satz.' });
  const r = await admin.post(`/api/changes/${gesehen.batch_id}/undo`, { ts: gesehen.ts });
  assert.equal(r.status, 409);
  assert.match(r.json.error, /inzwischen weitergeschrieben/);
  assert.equal((await lies('persons', p.id)).notes, 'Alt. Erster Satz. Zweiter Satz.');
  // Mit dem aktuellen Stand geht es
  const [neueste] = (await admin.get('/api/changes?limit=1')).json;
  assert.equal(neueste.batch_id, gesehen.batch_id);
  assert.equal((await admin.post(`/api/changes/${neueste.batch_id}/undo`, { ts: neueste.ts })).status, 200);
  assert.equal((await lies('persons', p.id)).notes, 'Alt.');
});

test('Änderungsprotokoll: veraltete Liste nimmt nichts Ungesehenes zurück; gefilterte Liste nimmt ganze Vorgänge zurück', ohne, async () => {
  const p = await neu({ first_name: 'Weiter', last_name: 'Getippt', notes: 'Alt.' });
  await edi.put(`/api/persons/${p.id}`, { notes: 'Alt. Erster Satz.' });
  const [{ batch_id: batch }] = (await admin.get('/api/changes?limit=1')).json;
  const page = await seite('admin');
  await page.goto(`${u.url}/#/history`);
  const knopf = page.locator(`[data-undo="${batch}"]`);
  await knopf.waitFor();
  await edi.put(`/api/persons/${p.id}`, { notes: 'Alt. Erster Satz. Zweiter Satz.' });
  await knopf.click();
  await page.click('.modal-foot .primary');
  await page.waitForSelector('.toast.error');
  assert.match((await toasts(page)).join(' '), /inzwischen weitergeschrieben/);
  assert.equal((await lies('persons', p.id)).notes, 'Alt. Erster Satz. Zweiter Satz.');
  // Die Liste ist neu geladen und zeigt, was jetzt zurückgenommen würde
  await page.locator(`.hist-group:has([data-undo="${batch}"]) .hg-title`).first().click();
  await page.getByText('Alt. Erster Satz. Zweiter Satz.').first().waitFor();
  await knopf.click();
  await page.click('.modal-foot .primary');
  await bis(async () => (await lies('persons', p.id)).notes === 'Alt.', 'zurückgenommen');
  // Mehrere Zeilen je Vorgang, nur ein Teil davon in der gefilterten Liste: kein falscher Hinweis
  const b = (await admin.post('/api/batch', { ops: [
    { op: 'create', entity: 'persons', data: { first_name: 'Vorgang', last_name: 'Getippt' } },
    { op: 'create', entity: 'events', data: { person_id: '$0', type: 'BIRT', date: '1950' } },
    { op: 'create', entity: 'names', data: { person_id: '$0', last_name: 'Anders', type: 'aka' } }] }));
  assert.equal(b.status, 200, b.text);
  const zeilen = (await admin.get('/api/changes?limit=3')).json;
  assert.equal(new Set(zeilen.map(z => z.batch_id)).size, 1);
  await page.click('#hi-reload');
  await page.locator(`[data-undo="${zeilen[0].batch_id}"]`).waitFor();
  await page.selectOption('#hi-entity', 'persons');
  await page.click(`[data-undo="${zeilen[0].batch_id}"]`);
  await page.click('.modal-foot .primary');
  await bis(async () => (await admin.get(`/api/persons/${b.json[0].id}`)).status === 404, 'Vorgang zurückgenommen');
  await zu(page);
});

// ---------- Unmögliches Datum, alte Kalender ----------

test('Handy: „31.11.1950“ und „Fertig“ – die Leiste bleibt offen und sagt es; beim zweiten Mal erinnert sie', ohne, async () => {
  const p = await neu();
  const ev = (await admin.post('/api/events', { person_id: p.id, type: 'BIRT' })).json;
  const page = await seite('admin', 'handy');
  await zeige(page, p.id);
  const di = `[data-ev="${ev.id}"] [data-ef=date]`;
  await page.fill(di, '31.11.1950');
  await page.click('#btn-inspector');
  assert.ok(await page.isVisible('#inspector'), 'bleibt offen');
  assert.match((await toasts(page)).join(), /31\.11\.1950.*noch nicht gespeichert/);
  assert.ok(await page.evaluate(s => document.activeElement === document.querySelector(s), di), 'Fokus im Datumsfeld');
  await page.click('#btn-inspector');
  await page.waitForSelector('#inspector', { state: 'hidden' });
  await page.click('.toast-act:has-text("Zurück zum Datum") >> nth=-1');
  await page.waitForSelector(di);
  assert.equal(await page.inputValue(di), '31.11.1950');
  assert.ok(await page.isVisible(`[data-ev="${ev.id}"] [data-act=date-force]`));
  await page.fill(di, '30.11.1950');
  await page.click('#btn-inspector');
  await page.waitForSelector('#inspector', { state: 'hidden' });
  await bis(async () => (await lies('events', ev.id)).date === '30.11.1950', 'korrigiert gespeichert');
  await zu(page);
});

test('Andere Person geöffnet bzw. Familien-Dialog geschlossen: Meldung statt stillem Verlust', ohne, async () => {
  const p = await neu(), q = await neu({ first_name: 'Zweite', gender: 'F' });
  const ev = (await admin.post('/api/events', { person_id: p.id, type: 'BIRT' })).json;
  const fam = (await admin.post('/api/families', { man_id: p.id, woman_id: q.id })).json;
  const ho = (await admin.post('/api/events', { family_id: fam.id, type: 'MARR' })).json;
  const page = await seite('admin');
  await zeige(page, p.id);
  await page.fill(`[data-ev="${ev.id}"] [data-ef=date]`, '30.02.1951');
  await page.click(`#view .pcard[data-pid="${q.id}"]`);
  await page.waitForSelector(`#inspector[data-pid="${q.id}"]`);
  await page.click('.toast-act:has-text("Zurück zum Datum")');
  await page.waitForSelector(`#inspector[data-pid="${p.id}"]`);
  assert.equal(await page.inputValue(`[data-ev="${ev.id}"] [data-ef=date]`), '30.02.1951');
  await page.fill(`[data-ev="${ev.id}"] [data-ef=date]`, '');
  await page.click('#inspector [data-act=edit-family]');
  await page.fill(`.modal [data-ev="${ho.id}"] [data-ef=date]`, '31.4.2001');
  await page.click('.modal-foot .primary');
  assert.equal(await page.locator('.modal').count(), 1, 'Dialog bleibt beim ersten „Fertig“ offen');
  assert.ok(await page.isVisible(`.modal [data-ev="${ho.id}"] [data-act=date-force]`), '„Trotzdem speichern“ ist da');
  // Der Hinweis verschiebt den Knopf unter dem Zeiger – spätestens beim dritten Mal ist der Dialog zu, nie gesperrt
  for (let i = 0; i < 2 && await page.locator('.modal').count(); i++) { await page.click('.modal-foot .primary'); await warte(300); }
  assert.equal(await page.locator('.modal').count(), 0);
  assert.match((await toasts(page)).join(), /31\.4\.2001/);
  await zu(page);
});

test('„Datum prüfen“: Hauptknopf ist „Datum korrigieren“ und führt ins Feld zurück', ohne, async () => {
  const page = await seite('admin');
  await zeige(page, u.info.me.id);
  await page.click('#btn-new-person');
  await page.fill('.modal [name=first_name]', 'Datumsprobe');
  await page.fill('.modal [name=birth_date]', '31.02.1950');
  await page.click('.modal-foot .primary');
  const frage = page.locator('.modal-wrap').last();
  await frage.locator('h3:has-text("Datum prüfen")').waitFor();
  assert.equal((await frage.locator('.modal-foot .primary').textContent()).trim(), 'Datum korrigieren');
  await warte(80);
  await page.keyboard.press('Enter');
  await bis(() => page.evaluate(() => document.querySelectorAll('.modal-wrap').length === 1 && document.activeElement?.name === 'birth_date'), 'Fokus im Geburtsdatum');
  assert.equal(await page.inputValue('.modal [name=first_name]'), 'Datumsprobe');
  await zu(page);
});

test('Osmanische Jahreszahlen werden erkannt, nicht als Mittelalter gespeichert', ohne, async () => {
  assert.deepEqual(dateIssue('1318'), { code: 'oldcal', y: 1318, rumi: 1902, hicri: 1900 });
  assert.deepEqual(dateIssue('1 Temmuz 1318 Rumi'), { code: 'oldcal', y: 1318, rumi: 1902, hicri: null });
  assert.deepEqual(dateIssue('Hicri 1318'), { code: 'oldcal', y: 1318, rumi: null, hicri: 1900 });
  for (const s of ['1950', '1890', '1229', 'um 1900', '12.03.1950']) assert.equal(dateIssue(s), null, s);
  const p = await neu();
  const ev = (await admin.post('/api/events', { person_id: p.id, type: 'BIRT' })).json;
  const page = await seite('admin');
  await zeige(page, p.id);
  await page.fill(`[data-ev="${ev.id}"] [data-ef=date]`, '1 Temmuz 1318');
  await page.keyboard.press('Enter');
  await page.click(`[data-ev="${ev.id}"] [data-cal=rumi]`);
  const r = await bis(async () => { const x = await lies('events', ev.id); return x.date && x.notes && x; }, 'umgerechnet');
  assert.deepEqual([r.date, r.notes], ['um 1902', 'Im Register: 1 Temmuz 1318 (Rumi)']);
  await zu(page);
});

// ---------- Dialoge ----------

test('Doppelklick auf „+ Person“ und „Geschwister“ lässt den Dialog offen', ohne, async () => {
  const page = await seite('admin');
  await zeige(page, u.info.me.id);
  await page.dblclick('#btn-new-person', { delay: 20 });
  await warte(700);
  assert.equal(await page.locator('.modal').count(), 1);
  await page.mouse.click(5, 450); // ohne Eingabe schließt ein Tipp daneben weiter
  await page.waitForSelector('.modal', { state: 'detached' });
  await zu(page);
});

test('Tipp neben den Dialog, Escape und Zurück verwerfen Getipptes nicht', ohne, async () => {
  const page = await seite('contributor', 'handy');
  await zeige(page, u.info.me.id);
  await page.click('#btn-inspector'); // Leiste zu
  await page.click('#btn-new-person');
  await page.fill('.modal [name=first_name]', 'Fatma');
  await warte(650);
  await page.touchscreen.tap(195, 20);
  assert.equal(await page.inputValue('.modal [name=first_name]'), 'Fatma');
  for (const weg of [() => page.keyboard.press('Escape'), () => page.goBack()]) {
    await weg();
    await page.locator('.modal h3:has-text("Eingaben verwerfen?")').waitFor();
    await warte(650);
    await page.click('.modal-foot .btn:has-text("Weiter bearbeiten")');
    await bis(async () => (await page.locator('.modal-wrap').count()) === 1, 'Rückfrage zu');
    assert.equal(await page.inputValue('.modal [name=first_name]'), 'Fatma');
    await warte(200);
  }
  await page.goBack();
  await page.click('.modal-foot .btn:has-text("Verwerfen")');
  await page.waitForSelector('.modal', { state: 'detached' });
  assert.match(page.url(), new RegExp(u.info.me.id), 'noch auf derselben Seite');
  await zu(page);
});

test('Vorschlag: Entwurf bleibt bei Zurück und Neuladen, nach dem Senden und Abmelden ist er weg', ohne, async () => {
  const page = await seite('viewer', 'handy');
  await zeige(page, u.info.me.id);
  const auf = async () => { await page.click('#inspector [data-act=suggest]'); await page.waitForSelector('.modal [data-msg]'); };
  const entwuerfe = () => page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('ft.draft.')).length);
  await auf();
  await page.fill('.modal [data-msg]', 'Opa kam aus dem Nachbardorf.');
  await page.goBack();
  await page.waitForSelector('.modal', { state: 'detached' });
  await auf();
  assert.equal(await page.inputValue('.modal [data-msg]'), 'Opa kam aus dem Nachbardorf.');
  await page.reload();
  await zeige(page, u.info.me.id);
  await auf();
  assert.equal(await page.inputValue('.modal [data-msg]'), 'Opa kam aus dem Nachbardorf.');
  assert.equal(await entwuerfe(), 1);
  await page.click('.modal-foot .primary');
  await page.waitForSelector('.modal', { state: 'detached' });
  assert.equal(await entwuerfe(), 0);
  await auf();
  assert.equal(await page.inputValue('.modal [data-msg]'), '');
  await page.fill('.modal [data-msg]', 'noch etwas');
  await page.click('.modal-foot .btn:has-text("Abbrechen")');
  assert.equal(await entwuerfe(), 1);
  await warte(100); // history.back() des geschlossenen Dialogs abwarten, sonst bricht Chromium die Navigation ab
  await page.goto(`${u.url}/#/settings`);
  await page.waitForSelector('#st-logout', { timeout: 15000 }).catch(async () => assert.fail(`Einstellungen nicht da: ${JSON.stringify(await page.evaluate(() => [location.hash, document.querySelector('#view')?.className, document.querySelector('#view')?.textContent.slice(0, 200), document.querySelectorAll('.modal').length]))} ${page.fehler.join(' | ')}`));
  await page.click('#st-logout');
  await page.waitForSelector('#f-login');
  assert.equal(await entwuerfe(), 0);
  await zu(page);
});

// ---------- Unbekannte Person ----------

test('Link auf unbekannte Person: Hinweis statt einer anderen Person; gerade Angelegtes wird gefunden', ohne, async () => {
  const fremd = (await admin.get('/api/tree')).json.persons.map(p => p.id);
  const sichtbar = new Set((await mit.get('/api/tree')).json.persons.map(p => p.id));
  const verborgen = fremd.find(id => !sichtbar.has(id));
  const page = await seite('contributor');
  for (const r of [`family/${verborgen}`, `tree/${verborgen}`, 'family/gibt-es-nicht']) {
    await page.goto(`${u.url}/#/${r}`);
    await page.waitForSelector('#view h3:has-text("Person nicht gefunden")');
    assert.equal(await page.locator('#view .pcard, #inspector [data-pf]').count(), 0, r);
  }
  await page.click('#view .empty a.btn');
  await page.waitForSelector('#view .pcard[data-pid]');
  // Im Baum ausgewählte Person: Die Leiste folgt der Auswahl, nicht der Adresse
  await page.goto(`${u.url}/#/tree/${u.info.me.id}`);
  const andere = page.locator(`#view .tcard:not([data-pid="${u.info.me.id}"])`).first();
  const pid = await andere.getAttribute('data-pid');
  await andere.dispatchEvent('click');
  await page.waitForSelector(`#inspector[data-pid="${pid}"]`);
  await zu(page);

  const ad = await seite('admin');
  await zeige(ad, u.info.me.id);
  const p = await neu({ first_name: 'Frisch' });
  await ad.evaluate(id => { location.hash = `#/family/${id}`; }, p.id);
  await ad.waitForSelector(`#inspector[data-pid="${p.id}"]`);
  assert.match(await ad.textContent('#view'), /Frisch/);
  // Löschen: weiter zu einem Angehörigen bzw. zur Liste, ohne „nicht gefunden“
  await ad.click('#inspector [data-act=delete]');
  await ad.click('.modal-foot .danger');
  await ad.waitForFunction(() => location.hash === '#/persons');
  await zu(ad);
});

// ---------- Orte, Suche ----------

test('Ortsfeld: „istanbul“, „cankiri“ und „Istanbul, Türkiye“ finden den vorhandenen Ort; „Au“ ist nicht „Aue“', ohne, async () => {
  const p = await neu();
  const ev = (await admin.post('/api/events', { person_id: p.id, type: 'BIRT' })).json;
  await admin.post('/api/places', { name: 'Aue', country: 'Deutschland' });
  const page = await seite('admin');
  await zeige(page, p.id);
  const orte = async () => (await admin.get('/api/tree')).json.places;
  const n = (await orte()).length;
  const feld = `[data-ev="${ev.id}"] [data-ef=place]`;
  for (const [text, name] of [['istanbul', 'İstanbul'], ['cankiri', 'Çankırı'], ['Istanbul, Türkiye', 'İstanbul'], ['izmir', 'İzmir']]) {
    await page.fill(feld, text);
    await page.keyboard.press('Enter');
    await bis(async () => { const e = await lies('events', ev.id); return (await orte()).find(o => o.id === e.place_id)?.name === name; }, text);
    await warte(400);
  }
  assert.equal((await orte()).length, n, 'kein neuer Ort');
  await page.fill(feld, 'Au');
  await page.keyboard.press('Enter');
  await bis(async () => (await orte()).length === n + 1, 'Au ist ein eigener Ort');
  await zu(page);
});

test('Suche: „Hamd“ findet Hamdi und hebt den Anfang hervor, Mehmed findet weiter Mehmet', ohne, async () => {
  await neu({ first_name: 'Hamdi', last_name: 'Suchprobe' });
  await neu({ first_name: 'Mehmet', last_name: 'Suchprobe' });
  const page = await seite('admin');
  await page.goto(`${u.url}/#/persons`);
  await page.waitForSelector('#view table');
  for (const [q, name, mark] of [['Hamd', 'Hamdi', 'Hamd'], ['Mehmed Suchprobe', 'Mehmet', 'Mehmet']]) {
    await page.fill('#global-search', q);
    const row = page.locator('.sr-row').first();
    await row.waitFor();
    assert.match(await row.textContent(), new RegExp(`${name} Suchprobe`));
    assert.equal(await row.locator('mark').first().textContent(), mark);
  }
  await zu(page);
});

// ---------- Doppeltipp, Partner bei Funkloch, Leiste ----------

test('Doppeltipp legt Geburt, Namen und Aufgabe nur einmal an', ohne, async () => {
  const p = await neu();
  const page = await seite('admin');
  await zeige(page, p.id);
  await page.route('**/api/{events,names,todos}', async r => { await warte(300); await r.continue(); });
  const zahl = async e => (await admin.get('/api/tree')).json[e].filter(x => x.person_id === p.id).length;
  await page.dblclick('[data-act=ev-quick][data-tag=BIRT]', { delay: 30 });
  await page.waitForSelector('#inspector [data-ev]');
  await page.dblclick('[data-act=name-add]', { delay: 30 });
  await page.waitForSelector('#inspector [data-name]');
  await page.fill('[data-todo-new]', 'Urkunde suchen');
  await page.dblclick('[data-act=todo-add]', { delay: 30 });
  await page.waitForSelector('#inspector .todo-row');
  await warte(700);
  assert.deepEqual([await zahl('events'), await zahl('names'), await zahl('todos')], [1, 1, 1]);
  assert.equal(await page.inputValue('[data-todo-new]'), '');
  // Danach geht ein zweiter weiterer Name ganz normal
  await page.click('[data-act=name-add]');
  await bis(async () => (await zahl('names')) === 2, 'zweiter Name');
  await zu(page);
});

test('„Partner hinzufügen“ an leerem Platz: offline bleibt der Dialog mit allen Eingaben offen', ohne, async () => {
  const m = await neu({ gender: 'F' }), k = await neu({ first_name: 'Kind' });
  const f = (await admin.post('/api/families', { woman_id: m.id })).json;
  await admin.post('/api/children', { family_id: f.id, child_id: k.id });
  const page = await seite('admin', 'handy');
  await page.goto(`${u.url}/#/family/${m.id}`);
  await page.click('[data-action=fill-partner]');
  await page.fill('.modal [name=first_name]', 'Neupartner');
  await page.fill('.modal [name=birth_place]', 'Mainz');
  await page.context().setOffline(true);
  await page.click('.modal-foot .primary');
  await page.waitForSelector('.pick-err:visible');
  assert.equal(await page.inputValue('.modal [name=birth_place]'), 'Mainz');
  await page.context().setOffline(false);
  await page.click('.modal-foot .primary');
  await page.waitForSelector('.modal', { state: 'detached' });
  const mann = (await lies('families', f.id)).man_id;
  assert.equal((await lies('persons', mann)).first_name, 'Neupartner');
  await zu(page);
});

test('„Von Eltern lösen“ aktualisiert die Leiste sofort', ohne, async () => {
  const v = await neu({ first_name: 'Vater' }), k = await neu({ first_name: 'Kind' });
  const f = (await admin.post('/api/families', { man_id: v.id })).json;
  await admin.post('/api/children', { family_id: f.id, child_id: k.id });
  const page = await seite('admin');
  await zeige(page, k.id);
  await page.click('[data-act=unlink-child]');
  await page.click('.modal-foot .danger');
  await bis(async () => (await page.locator('[data-act=unlink-child]').count()) === 0, 'Knopf weg');
  await zu(page);
});

test('Langsame Antwort, schon andere Person offen: der Cursor springt nicht in deren Geburtsdatum', ohne, async () => {
  const a = await neu({ first_name: 'Eins' }), b = await neu({ first_name: 'Zwei' });
  await admin.post('/api/events', { person_id: b.id, type: 'BIRT', date: '01.01.1980' });
  const f = (await admin.post('/api/families', { man_id: a.id })).json;
  await admin.post('/api/children', { family_id: f.id, child_id: b.id });
  const page = await seite('admin');
  await zeige(page, a.id);
  await page.route('**/api/events', async r => { await warte(600); await r.continue(); });
  const fertig = page.waitForResponse('**/api/events');
  await page.click('[data-act=ev-quick][data-tag=BIRT]');
  await page.click(`#view .pcard[data-pid="${b.id}"]`);
  await page.waitForSelector(`#inspector[data-pid="${b.id}"]`);
  await fertig;
  await warte(500);
  assert.notEqual(await page.evaluate(() => document.activeElement?.dataset?.ef), 'date');
  await zu(page);
});

test('Rückgängig und gleich weitergeklickt: die neue Ansicht zeigt den zurückgenommenen Stand', ohne, async () => {
  const p = await neu({ first_name: 'Original' });
  await edi.put(`/api/persons/${p.id}`, { first_name: 'Vertippt' });
  const page = await seite('admin');
  await page.goto(`${u.url}/#/history`);
  await page.route('**/undo', async r => { await warte(700); await r.continue(); });
  await page.locator('[data-undo]').first().click();
  await page.click('.modal-foot .primary');
  await warte(100); // history.back() des geschlossenen Dialogs abwarten, sonst bricht Chromium die Navigation ab
  await page.evaluate(id => { location.hash = `#/family/${id}`; }, p.id);
  await page.waitForSelector('#view .pcard:has-text("Vertippt")');
  await page.waitForSelector('#view .pcard:has-text("Original")');
  await zu(page);
});

// ---------- Neue Person: verbunden mit wem? ----------

test('„+“: Kind der gezeigten Person mit einem Tipp, bereits Getipptes wandert mit; ohne Verbindung ein Schritt mit Hinweis', ohne, async () => {
  const mann = await neu({ first_name: 'Anker', last_name: 'Plusprobe' }), frau = await neu({ first_name: 'Ankerin', gender: 'F' });
  const f = (await admin.post('/api/families', { man_id: mann.id, woman_id: frau.id })).json;
  const page = await seite('admin', 'handy');
  await page.goto(`${u.url}/#/family/${mann.id}`);
  await page.waitForSelector('#view .pcard[data-pid]');
  await page.click('#btn-new-person');
  assert.match(await page.textContent('.pick-relate'), /Anker Plusprobe/);
  await page.fill('.modal [name=first_name]', 'Enkelchen');
  await page.click('.pick-relate .btn:has-text("Kind")');
  await page.locator('.modal h3:has-text("Kind von Anker Plusprobe")').waitFor();
  assert.deepEqual([await page.inputValue('.modal [name=first_name]'), await page.inputValue('.modal [name=last_name]')], ['Enkelchen', 'Plusprobe']);
  await page.click('.modal-foot .primary');
  await page.waitForSelector('#view .pcard:has-text("Enkelchen")');
  const baum = (await admin.get('/api/tree')).json;
  const kind = baum.persons.find(x => x.first_name === 'Enkelchen');
  assert.ok(baum.children.some(c => c.family_id === f.id && c.child_id === kind.id), 'in der gemeinsamen Familie');
  // Bewusst ohne Verbindung: ausfüllen und „Hinzufügen“ – kein zusätzlicher Schritt, aber mit Hinweis
  await page.click('#btn-new-person');
  await page.fill('.modal [name=first_name]', 'Lose');
  await page.click('.modal-foot .primary');
  await page.waitForSelector('#view .pcard:has-text("Lose")');
  assert.match((await toasts(page)).join(), /noch mit niemandem verbunden/);
  await zu(page);
});
