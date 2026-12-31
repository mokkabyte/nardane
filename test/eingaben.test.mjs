// Eingaben ohne Verlust, Teil 2: Rückfragen bei zwei Fassungen, gelöschte Einträge, Hinweise am Handy, „+“ mit Verbindung.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { umgebung, DEMO } from './helfer/umgebung.mjs';
import { launch, openPage, KEIN_BROWSER } from './helfer/browser.mjs';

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
const baum = async () => (await admin.get('/api/tree')).json;
const seite = (rolle, device = 'desktop', extra = {}) => openPage(browser, u.url, { email: DEMO[rolle], password: DEMO.password, device, ...extra });
async function zeige(page, pid) {
  await page.goto(`${u.url}/#/family/${pid}`);
  await page.waitForSelector('#view .pcard[data-pid]');
  if (!(await page.isVisible('#inspector'))) await page.click('#btn-inspector');
  await page.waitForSelector(`#inspector[data-pid="${pid}"] .insp-head`);
}
const zu = page => page.context().close();
const toasts = page => page.$$eval('.toast:not(.out) .toast-msg', x => x.map(y => y.textContent));
const offen = page => page.evaluate(() => localStorage.getItem(Object.keys(localStorage).find(k => k.startsWith('ft.pending.')) || ''));

// ---------- Zwei Fassungen ----------

test('Entscheidung bei „Zwei Fassungen“ vom Server abgelehnt: Meldung, der Text bleibt zum Kopieren im Feld', ohne, async () => {
  const lang = (w, n) => Array.from({ length: n }, (_, i) => w + i).join(' ');
  const p = await neu({ notes: 'Anfang.' }, mit);
  const page = await seite('contributor', 'handy');
  await zeige(page, p.id);
  await admin.put(`/api/persons/${p.id}`, { notes: lang('Admin', 1700) });
  await page.fill('#inspector [data-pf=notes]', `Oma erzählt: ${lang('Wort', 1200)}`);
  await page.waitForSelector('.modal .cf');
  await page.click('.modal-foot .btn:has-text("Beide zusammenführen")');
  await bis(async () => (await toasts(page)).some(x => /Text zu lang/.test(x)), 'Meldung');
  assert.match(await page.inputValue('#inspector [data-pf=notes]'), /Oma erzählt/);
  // Person während des offenen Dialogs gelöscht
  const q = await neu({ notes: 'Anfang.' }, mit);
  await page.waitForTimeout(100); // erst muss der geschlossene Dialog seinen Verlaufseintrag zurückgenommen haben
  await zeige(page, q.id);
  await admin.put(`/api/persons/${q.id}`, { notes: 'Anfang. Vom Admin.' });
  await page.fill('#inspector [data-pf=notes]', 'Anfang. Oma erzählt.');
  await page.waitForSelector('.modal .cf');
  await admin.del(`/api/persons/${q.id}`);
  await page.click('.modal-foot .btn:has-text("Beide zusammenführen")');
  await bis(async () => (await toasts(page)).some(x => /nicht möglich/.test(x)), 'Meldung bei gelöschter Person');
  await zu(page);
});

/**
 * Feld tippen, Tab zu, inzwischen ändert jemand weiter, wieder öffnen. schritte = nacheinander gesendete Fassungen
 * [text, angekommen?]; die Antwort sieht der Tab nie. Rückgabe: neu geöffnete Seite und Person.
 */
async function tabZu(feld, basis, schritte, spaeter) {
  const p = await neu({ [feld]: basis });
  const a = await seite('editor', 'handy');
  await zeige(a, p.id);
  let kommtAn = true;
  await a.route('**/api/persons/*', async r => {
    if (r.request().method() !== 'PUT') return r.continue();
    if (kommtAn) await r.fetch();
    return schritte.length > 1 || !kommtAn ? r.abort() : undefined; // sonst: Antwort noch unterwegs
  });
  for (const [text, an] of schritte) {
    kommtAn = an;
    const gesendet = a.waitForRequest(r => r.method() === 'PUT');
    await a.fill(`#inspector [data-pf=${feld}]`, text);
    await gesendet;
    if (an) await bis(async () => (await lies('persons', p.id))[feld] === text, 'angekommen');
    await warte(150);
  }
  const ctx = a.context();
  await a.close();
  if (spaeter) assert.equal((await admin.put(`/api/persons/${p.id}`, { [feld]: spaeter })).status, 200);
  const c = await ctx.newPage();
  await c.goto(`${u.url}/#/family/${p.id}`);
  await c.waitForSelector('#view .pcard[data-pid]');
  return [c, p];
}

test('Tab kurz nach dem Tippen zu, Text kam an, danach schrieb jemand weiter: keine falsche Rückfrage', ohne, async () => {
  const [c, p] = await tabZu('notes', 'Anfang.', [['Anfang. Opa war Schmied.', true]], 'Anfang. Opa war Schmied. Später in Mainz.');
  await warte(1500);
  assert.equal(await c.locator('.cf').count(), 0);
  assert.equal(await offen(c), null);
  assert.equal((await lies('persons', p.id)).notes, 'Anfang. Opa war Schmied. Später in Mainz.');
  await zu(c);
});

test('Langsames Netz, weitergetippt, Tab zu: der neuere Text wird nachgesendet, ohne Rückfrage zu sich selbst', ohne, async () => {
  const p = await neu({ notes: 'Anfang.' });
  const a = await seite('editor', 'handy');
  await zeige(a, p.id);
  await a.route('**/api/persons/*', async r => { if (r.request().method() === 'PUT') await r.fetch(); else await r.continue(); }); // kommt an, Antwort bleibt aus
  await a.fill('#inspector [data-pf=notes]', 'Anfang. Opa zog 1950 um.');
  await bis(async () => (await lies('persons', p.id)).notes === 'Anfang. Opa zog 1950 um.', 'erste Sendung');
  await a.fill('#inspector [data-pf=notes]', 'Anfang. Opa zog 1950 um. Er wohnte in Mainz.');
  const ctx = a.context();
  await a.close();
  const c = await ctx.newPage();
  await c.goto(`${u.url}/#/family/${p.id}`);
  await bis(async () => (await lies('persons', p.id)).notes === 'Anfang. Opa zog 1950 um. Er wohnte in Mainz.', 'nachgesendet');
  await warte(900);
  assert.equal(await c.locator('.cf').count(), 0);
  await zu(c);
});

test('Eigene Kürzung, die nie ankam: weiterhin fragen, nie still verwerfen – ohne „jemand anderes“ zu behaupten', ohne, async () => {
  for (const [was, feld, basis, schritte, spaeter] of [
    ['Satz gelöscht', 'notes', 'Anfang. Falsch.', [['Anfang.', false]], 'Anfang. Falsch. Neu.'],
    ['Vorname gekürzt', 'first_name', 'Ali Veli', [['Ali', false]], 'Ali Veli Can'],
    ['doppeltes Wort gelöscht', 'notes', 'sehr sehr', [['sehr', false]], 'sehr sehr alt'],
    ['eigene Ergänzung wieder gekürzt', 'notes', 'Anfang.', [['Anfang. Opa Schmied.', true], ['Anfang. Opa', false]], 'Anfang. Opa Schmied. In Mainz.'],
  ]) {
    const [c, p] = await tabZu(feld, basis, schritte, spaeter);
    await c.waitForSelector('.modal .cf').catch(() => assert.fail(`${was}: keine Rückfrage`));
    assert.equal(await c.textContent('[data-mine]'), schritte.at(-1)[0], was);
    assert.match(await c.textContent('.cf'), /ist inzwischen etwas anderes gespeichert/);
    assert.doesNotMatch(await c.textContent('.cf'), /Jemand anderes/);
    await c.click('.modal-foot .btn:has-text("Meine behalten")');
    await bis(async () => (await lies('persons', p.id))[feld] === schritte.at(-1)[0], `${was}: eigene Fassung`);
    await zu(c);
  }
});

test('Offene Entscheidung zu einem gelöschten Eintrag: Anzeige verschwindet, eine Meldung', ohne, async () => {
  for (const fall of ['selbst gelöscht', 'jemand anderes löscht']) {
    const p = await neu({}), bleibt = await neu({ first_name: 'Bleibt' });
    const ev = (await admin.post('/api/events', { person_id: p.id, type: 'BIRT', notes: 'Anfang.' })).json;
    const page = await seite('admin');
    await zeige(page, p.id);
    await page.click(`[data-ev="${ev.id}"] [data-act=ev-more]`);
    await edi.put(`/api/events/${ev.id}`, { notes: 'Anfang. Andere Fassung.' });
    await page.fill(`[data-ev="${ev.id}"] [data-ef=notes]`, 'Anfang. Meine Fassung.');
    await page.waitForSelector('.modal .cf');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#inspector [data-act=save-conflict]');
    if (fall === 'selbst gelöscht') await page.evaluate(id => window.FT.store.remove('persons', id), p.id);
    else { await admin.del(`/api/persons/${p.id}`); await page.evaluate(() => window.FT.store.reload()); }
    await page.waitForTimeout(100); // erst muss der geschlossene Dialog seinen Verlaufseintrag zurückgenommen haben
    await page.evaluate(id => { location.hash = `#/family/${id}`; }, bleibt.id);
    await page.waitForSelector(`#inspector[data-pid="${bleibt.id}"] .insp-head`);
    assert.equal(await page.locator('[data-act=save-conflict]').count(), 0, `${fall}: Anzeige weg`);
    assert.equal(await page.locator('#btn-inspector.has-unsaved').count(), 0, `${fall}: Punkt weg`);
    assert.equal((await toasts(page)).filter(x => /wurde verworfen, weil der Eintrag nicht mehr existiert/.test(x)).length, 1, fall);
    assert.equal(await offen(page), null);
    await zu(page);
  }
});

// ---------- Ort inzwischen gelöscht ----------

test('Offline Datum, Ort und Notiz; der Ort wird inzwischen zusammengeführt: nur er geht verloren und wird genannt', ohne, async () => {
  for (const [rolle, c] of [['admin', admin], ['contributor', mit]]) {
    const ort = (await admin.post('/api/places', { name: `Doppeldorf ${rolle}`, country: 'Türkei' })).json;
    const p = await neu({ first_name: 'Offline' }, c);
    const ev = (await c.post('/api/events', { person_id: p.id, type: 'BIRT' })).json;
    const wohn = (await c.post('/api/events', { person_id: p.id, type: 'RESI', date: '1970' })).json;
    await admin.put(`/api/events/${wohn.id}`, { place_id: ort.id }); // so sehen auch Mitglieder den Ort
    const page = await seite(rolle);
    await zeige(page, p.id);
    const E = `#inspector [data-ev="${ev.id}"]`;
    await page.click(`${E} [data-act=ev-more]`);
    await page.context().setOffline(true);
    await page.fill(`${E} [data-ef=date]`, '12.05.1950');
    await page.fill(`${E} [data-ef=place]`, `Doppeldorf ${rolle}, Türkei`);
    await page.fill(`${E} [data-ef=notes]`, 'Hausgeburt im Winter.');
    await page.evaluate(() => document.activeElement.blur());
    await page.waitForSelector('#inspector [data-act=save-retry]');
    await admin.post('/api/batch', { ops: [{ op: 'update', entity: 'events', id: wohn.id, data: { place_id: null } }, { op: 'delete', entity: 'places', id: ort.id }] });
    let gesendet = 0;
    page.on('request', r => { if (r.method() === 'PUT') gesendet++; });
    await page.context().setOffline(false);
    const e = await bis(async () => { const x = await lies('events', ev.id); return x.notes && x; }, `${rolle}: nachgesendet`);
    assert.deepEqual([e.date, e.notes, e.place_id], ['12.05.1950', 'Hausgeburt im Winter.', null], rolle);
    await warte(700);
    assert.equal(gesendet, 2, `${rolle}: einmal nachgesendet`);
    assert.deepEqual(await toasts(page), [`Der Ort „Doppeldorf ${rolle}, Türkei“ wurde nicht gespeichert. Bitte die Seite neu laden und den Ort noch einmal eintragen.`]);
    assert.equal(await offen(page), null);
    await zu(page);
  }
});

test('Recht entzogen: mit Ort und Notiz höchstens ein weiterer Versuch, je Ursache eine Meldung', ohne, async () => {
  const p = await neu({ first_name: 'Entzogen' }, mit);
  const ev = (await mit.post('/api/events', { person_id: p.id, type: 'BIRT' })).json;
  const page = await seite('contributor');
  await zeige(page, p.id);
  let gesendet = 0, netz = false;
  await page.route('**/api/events/*', async r => { if (!netz) return r.abort(); gesendet++; return r.fulfill({ status: 403, json: { error: 'Diese Änderung ist nicht möglich.' } }); });
  await page.click(`[data-ev="${ev.id}"] [data-act=ev-more]`);
  await page.click(`[data-ev="${ev.id}"] [data-ef=notes]`);
  await page.keyboard.type('Hausgeburt');
  await page.fill(`[data-ev="${ev.id}"] [data-ef=place]`, 'Mainz');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#inspector [data-act=save-retry]');
  netz = true;
  await page.click('#inspector [data-act=save-retry]');
  await warte(1200);
  assert.equal(gesendet, 2);
  assert.deepEqual((await toasts(page)).map(x => x.slice(0, 32)), ['Der Ort „Mainz“ wurde nicht gesp', 'Diese Änderung ist nicht möglich']);
  assert.equal(await offen(page), null);
  await zu(page);
});

// ---------- Mehrere Aufgaben bei langsamem Netz ----------

test('Zweite Aufgabe schon eingetippt, bevor die erste gespeichert ist: beide bleiben (Leiste und To-Do-Seite)', ohne, async () => {
  const titel = async () => (await baum()).todos.map(x => x.title);
  const p = await neu();
  const page = await seite('admin');
  await page.route('**/api/todos', async r => { await warte(900); await r.continue(); });
  await zeige(page, p.id);
  await page.focus('[data-todo-new]');
  await page.keyboard.type('Leiste eins'); await page.keyboard.press('Enter');
  await page.keyboard.press('Control+A');
  await page.keyboard.type('Leiste zwei'); await page.keyboard.press('Enter');
  await bis(async () => { const x = await titel(); return x.includes('Leiste eins') && x.includes('Leiste zwei'); }, 'Leiste: beide');
  await bis(async () => (await page.locator('#inspector .todo-row').count()) === 2, 'beide in der Liste');
  assert.equal(await page.inputValue('[data-todo-new]'), '');
  // Dritte nur begonnen: der Text bleibt stehen, der Cursor auch
  await page.focus('[data-todo-new]');
  await page.keyboard.type('Leiste drei'); await page.keyboard.press('Enter');
  await page.keyboard.press('Control+A');
  await page.keyboard.type('Leiste vi');
  await bis(async () => (await titel()).includes('Leiste drei'), 'dritte');
  await warte(400);
  await page.keyboard.type('er');
  assert.equal(await page.inputValue('[data-todo-new]'), 'Leiste vier');

  await page.goto(`${u.url}/#/todos`);
  await page.focus('#td-title');
  await page.selectOption('#td-prio', '1');
  await page.focus('#td-title');
  await page.keyboard.type('Seite eins'); await page.keyboard.press('Enter');
  await page.keyboard.press('Enter'); // Doppeltipp: weiter nur einmal
  await page.keyboard.press('Control+A');
  await page.keyboard.type('Seite zwei'); await page.keyboard.press('Enter');
  await page.keyboard.press('Control+A');
  await page.keyboard.type('Seite dr');
  await bis(async () => { const x = await titel(); return x.includes('Seite eins') && x.includes('Seite zwei'); }, 'Seite: beide');
  await page.waitForSelector('#td-body input[value="Seite zwei"]');
  await page.keyboard.type('ei');
  assert.equal(await page.inputValue('#td-title'), 'Seite drei');
  assert.equal((await titel()).filter(x => x === 'Seite eins').length, 1);
  await page.keyboard.press('Enter');
  await bis(async () => (await titel()).includes('Seite drei'), 'dritte');
  await bis(async () => (await page.inputValue('#td-title')) === '', 'Feld leer');
  assert.equal(await page.inputValue('#td-prio'), '2', 'Zeile „Neue Aufgabe“ zurückgesetzt');
  await zu(page);
});

// ---------- Hinweise ----------

test('Abgelehnte Speicherung: eine Meldung statt einer je Buchstabe; Hinweise mit Knopf bleiben eigene', ohne, async () => {
  const p = await neu();
  const page = await seite('admin', 'handy');
  await zeige(page, p.id);
  await admin.del(`/api/persons/${p.id}`);
  await page.click('#inspector [data-pf=nickname]');
  await page.keyboard.type('Dedeoğlu');
  await bis(async () => (await toasts(page)).length, 'Meldung');
  await warte(300);
  assert.deepEqual(await toasts(page), ['Person nicht gefunden']);
  await zu(page);

  // Gleiche Meldung noch einmal: nur die Anzeigedauer beginnt neu
  const b = await seite('admin');
  await b.clock.install();
  await b.goto(`${u.url}/#/home`);
  await b.waitForSelector('#view > *');
  await b.evaluate(async () => { window.ui = await import(document.querySelector('script[type=module][src]').src.replace('app.js', 'ui.js')); });
  const zeig = (text, aktion) => b.evaluate(([x, a]) => { window.ui.toast(x, 'error', 8000, a ? { action: a, onAction: () => {} } : {}); }, [text, aktion]);
  const nur = async text => (await toasts(b)).filter(x => x === text).length;
  await zeig('Gleich');
  await b.clock.runFor(6000);
  await zeig('Gleich');
  await b.clock.runFor(6000);
  assert.equal(await nur('Gleich'), 1, 'verlängert');
  await zeig('Gleich', 'Zurück');
  assert.equal(await nur('Gleich'), 2, 'mit Aktion: nicht zusammengefasst');
  await b.clock.runFor(9000);
  assert.equal(await nur('Gleich'), 0);
  await zu(b);
});

test('Fehlerseite des Zwischenrechners: nie HTML zeigen, 502/503/504 wie keine Verbindung (Warteschlange); eigene Meldungen bleiben', ohne, async () => {
  const p = await neu();
  const page = await seite('admin');
  await zeige(page, p.id);
  const html = '<html><body><h1>Bad Gateway</h1></body></html>', beendet = JSON.stringify({ error: 'Der Server wird gerade beendet.' });
  const faelle = [[502, 'text/html', html], [503, 'text/plain', 'upstream unavailable'], [504, 'text/html', ''], [503, 'application/json', beendet],
    [500, 'text/html', html], [403, 'text/html; charset=utf-8', '\n<!DOCTYPE html><p>x'], [404, 'text/plain', 'Nicht gefunden']];
  await page.route('**/api/probe/*', r => { const [status, contentType, body] = faelle[+r.request().url().split('/').pop()]; return r.fulfill({ status, contentType, body }); });
  const antworten = await page.evaluate(async n => { const out = []; for (let i = 0; i < n; i++) out.push(await window.FT.store.api('GET', `/api/probe/${i}`).catch(e => [e.status, e.message])); return out; }, faelle.length);
  const weg = [0, 'Server nicht erreichbar – bitte Verbindung prüfen'];
  assert.deepEqual(antworten, [weg, weg, weg, [503, 'Der Server wird gerade beendet.'], [500, 'Fehler 500'], [403, 'Fehler 403'], [404, 'Nicht gefunden']]);
  // Getipptes wartet und wird nachgesendet
  await page.route(`**/api/persons/${p.id}`, r => r.fulfill({ status: 502, contentType: 'text/html', body: html }), { times: 1 });
  await page.fill('#inspector [data-pf=notes]', 'Trotz Fehlerseite');
  await bis(async () => (await page.evaluate(() => window.FT.store.failedCount())) === 1, 'in der Warteschlange');
  assert.deepEqual((await toasts(page)).filter(x => /[<>]|Fehler/.test(x)), []);
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await bis(async () => (await lies('persons', p.id)).notes === 'Trotz Fehlerseite', 'nachgesendet');
  await zu(page);
});

test('Handy: ein Tipp auf den Hinweis schließt ihn, Fehler mit Knopf nur über das ×; die Maus hält ihn weiter an', ohne, async () => {
  const page = await seite('admin', 'handy');
  await zeige(page, u.info.me.id);
  await page.click('#btn-inspector'); // Leiste zu
  await page.click('#btn-new-person');
  await page.fill('.modal [name=first_name]', 'Losgelöst');
  await page.click('.modal-foot .primary');
  const hinweis = page.locator('.toast:has-text("noch mit niemandem verbunden")');
  await hinweis.waitFor();
  await hinweis.locator('.toast-msg').tap();
  await hinweis.waitFor({ state: 'detached', timeout: 1500 });
  await page.evaluate(async () => { window.ui = await import(document.querySelector('script[type=module][src]').src.replace('app.js', 'ui.js')); window.ui.toast('Mit Knopf', 'error', 8000, { action: 'Los', onAction: () => {} }); });
  const fehler = page.locator('.toast:has-text("Mit Knopf")');
  await fehler.locator('.toast-msg').tap();
  await warte(500);
  assert.equal(await fehler.count(), 1, 'bleibt');
  await fehler.locator('.toast-x').tap();
  await fehler.waitFor({ state: 'detached', timeout: 1500 });
  await zu(page);

  const d = await seite('admin');
  await d.goto(`${u.url}/#/home`);
  await d.waitForSelector('#view > *');
  await d.evaluate(async () => { const ui = await import(document.querySelector('script[type=module][src]').src.replace('app.js', 'ui.js')); ui.toast('Angehalten', 'info', 1200); });
  const halt = d.locator('.toast:has-text("Angehalten")');
  await halt.hover();
  await warte(1800);
  assert.equal(await halt.count(), 1, 'Maus darauf: bleibt');
  await halt.click();
  await warte(400);
  assert.equal(await halt.count(), 1, 'Mausklick schließt nicht');
  await d.mouse.move(5, 5);
  await halt.waitFor({ state: 'detached', timeout: 3000 });
  await zu(d);
});

test('Datumshinweis steht nur einmal da, der mit „Zurück zum Datum“ ersetzt den ersten', ohne, async () => {
  const p = await neu();
  const ev = (await admin.post('/api/events', { person_id: p.id, type: 'BIRT' })).json;
  const page = await seite('admin', 'handy');
  await zeige(page, p.id);
  await page.fill(`[data-ev="${ev.id}"] [data-ef=date]`, '31.11.1950');
  await page.click('#btn-inspector');
  const da = async () => (await toasts(page)).filter(x => /noch nicht gespeichert/.test(x)).length;
  assert.equal(await da(), 1);
  for (let i = 0; i < 2; i++) { // „Fertig“, später noch einmal öffnen und „Fertig“
    await page.click('#btn-inspector');
    await page.waitForSelector('#inspector', { state: 'hidden' });
    assert.equal(await da(), 1);
    assert.equal(await page.locator('.toast:not(.out) .toast-act:has-text("Zurück zum Datum")').count(), 1);
    if (!i) { await page.click('#btn-inspector'); await page.waitForSelector('#inspector .insp-head'); }
  }
  await zu(page);
});

// ---------- „Geschichte lesen“ ----------

test('„Geschichte lesen“ zeigt auch mit Bearbeitungsrecht den ganzen Text, auch ohne field-sizing', ohne, async () => {
  const p = await neu({ notes: Array.from({ length: 25 }, (_, i) => `Satz ${i}: Oma erzählte oft vom Dorf und vom langen Weg in die Stadt.`).join(' ') });
  const mass = page => page.evaluate(() => { const x = document.querySelector('#inspector [data-pf=notes]'); return [x.clientHeight, x.scrollHeight]; });
  for (const alt of [false, true]) {
    const page = await seite('admin', 'handy');
    if (alt) {
      await page.addInitScript(() => {
        const s = CSS.supports.bind(CSS);
        CSS.supports = (...a) => (a[0] === 'field-sizing' ? false : s(...a));
        addEventListener('DOMContentLoaded', () => { const st = document.createElement('style'); st.textContent = 'textarea { field-sizing: fixed !important; }'; document.head.append(st); });
      });
    }
    await page.goto(`${u.url}/#/family/${p.id}`);
    await page.click('.self-slot [data-hint=notes]');
    await page.waitForSelector('#inspector [data-sec=notes].open [data-pf=notes]');
    await warte(200);
    const [h, voll] = await mass(page);
    assert.ok(h > 300 && voll <= h + 1, `${alt ? 'ohne' : 'mit'} field-sizing: ${h} von ${voll} px`);
    // Beim Weiterschreiben wächst das Feld mit
    await page.focus('#inspector [data-pf=notes]');
    await page.keyboard.press('Control+End');
    await page.keyboard.insertText('\nNoch\ndrei\nZeilen');
    const [h2, voll2] = await mass(page);
    assert.ok(h2 > h && voll2 <= h2 + 1, `nach dem Schreiben: ${h2} von ${voll2} px`);
    await zu(page);
  }
  const leer = await neu();
  const page = await seite('admin');
  await zeige(page, leer.id);
  assert.ok((await mass(page))[0] >= 120, 'leeres Feld bleibt bequem groß');
  await zu(page);
});

// ---------- „+“ mit Verbindung ----------

test('„+“ → „Kind“: das gewählte Geschlecht wandert mit, Vater/Mutter/Partner geben es weiter vor', ohne, async () => {
  const p = await neu({ first_name: 'Anker', last_name: 'Wegprobe' }), offenesG = await neu({ first_name: 'Neutral', gender: 'U' });
  const page = await seite('contributor', 'handy');
  const weg = async (pid, geschlecht, ziel) => {
    await page.goto(`${u.url}/#/family/${pid}`);
    await page.waitForSelector(`#view .pcard[data-pid="${pid}"]`);
    await page.click('#btn-new-person');
    await page.fill('.modal [name=first_name]', 'Zeliha');
    if (geschlecht) await page.click(`.modal [data-g=${geschlecht}]`);
    await page.click(`.pick-relate .btn:has-text("${ziel}")`);
    await page.locator('.modal h3:has-text("hinzufügen")').waitFor();
    return page.getAttribute('.modal .gender-seg .on', 'data-g');
  };
  const eigen = await neu({ first_name: 'Eigen', last_name: 'Wegprobe' }, mit); // Mitwirkende: an der selbst angelegten Person
  assert.equal(await weg(eigen.id, 'F', 'Kind'), 'F');
  await page.click('.modal-foot .primary');
  await page.waitForSelector('#view .pcard:has-text("Zeliha")');
  assert.equal((await baum()).persons.find(x => x.first_name === 'Zeliha').gender, 'F');
  await zu(page);

  const ad = await seite('admin', 'handy');
  const wegA = async (pid, geschlecht, ziel) => {
    await ad.goto(`${u.url}/#/family/${pid}`);
    await ad.waitForSelector(`#view .pcard[data-pid="${pid}"]`);
    await ad.click('#btn-new-person');
    if (geschlecht) await ad.click(`.modal [data-g=${geschlecht}]`);
    await ad.click(`.pick-relate .btn:has-text("${ziel}")`);
    await ad.locator('.modal h3:has-text("hinzufügen")').waitFor();
    const g = await ad.getAttribute('.modal .gender-seg .on', 'data-g');
    await ad.click('.modal-foot .btn:has-text("Abbrechen")');
    await ad.waitForSelector('.modal', { state: 'detached' });
    await warte(100); // der Dialog nimmt seinen Verlaufseintrag zurück, erst danach darf goto folgen
    return g;
  };
  assert.equal(await wegA(p.id, 'F', 'Geschwister'), 'F');
  assert.equal(await wegA(p.id, 'F', 'Vater'), 'M');
  assert.equal(await wegA(p.id, 'M', 'Partner'), 'F');
  assert.equal(await wegA(offenesG.id, 'M', 'Partner'), 'M', 'Partner einer Person ohne Geschlecht');
  assert.equal(await wegA(p.id, '', 'Kind'), 'U');
  await zu(ad);
});

test('„+“ → „Kind“: Mitgewandertes ist gegen Danebentippen und Zurück geschützt, ein leerer Dialog schließt weiter', ohne, async () => {
  const p = await neu({ first_name: 'Anker', last_name: 'Schutzprobe' });
  const page = await seite('admin', 'handy');
  await page.goto(`${u.url}/#/family/${p.id}`);
  await page.waitForSelector(`#view .pcard[data-pid="${p.id}"]`);
  const kind = async (feld, text) => {
    await page.click('#btn-new-person');
    if (feld) await page.fill(`.modal [name=${feld}]`, text);
    await page.click('.pick-relate .btn:has-text("Kind")');
    await page.locator('.modal h3:has-text("Kind von")').waitFor();
    await warte(650);
  };
  await kind('first_name', 'Probe Lang');
  await page.touchscreen.tap(195, 12);
  await warte(200);
  assert.equal(await page.inputValue('.modal [name=first_name]'), 'Probe Lang', 'Tipp daneben: bleibt');
  await page.goBack();
  await page.locator('.modal h3:has-text("Eingaben verwerfen?")').waitFor();
  await warte(650);
  await page.click('.modal-foot .btn:has-text("Weiter bearbeiten")');
  await bis(async () => (await page.locator('.modal-wrap').count()) === 1, 'Rückfrage zu');
  assert.equal(await page.inputValue('.modal [name=first_name]'), 'Probe Lang');
  await page.click('.modal-foot .btn:has-text("Abbrechen")'); // ausdrücklich: weiter ohne Frage
  await page.waitForSelector('.modal', { state: 'detached' });
  // Nichts eingetippt, nur der vorbelegte Nachname: schließt ohne Rückfrage
  for (const leer of [[], ['last_name', 'Schutzprobe']]) {
    await kind(...leer);
    assert.equal(await page.inputValue('.modal [name=last_name]'), 'Schutzprobe');
    await page.touchscreen.tap(195, 12);
    await page.waitForSelector('.modal', { state: 'detached', timeout: 1500 });
  }
  await zu(page);
});
