// Nichts doppelt anlegen, wenn nur die Antwort des Servers verloren geht; keine abgeschnittenen Beschriftungen am Handy.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { umgebung, mengen, DEMO } from './helfer/umgebung.mjs';
import { launch, openPage, KEIN_BROWSER } from './helfer/browser.mjs';
import { abgeschnitten } from './helfer/abgeschnitten.mjs';

const browser = await launch();
const ohne = { skip: !browser && KEIN_BROWSER };
let u, admin, edi, mit, sicht;
before(async () => {
  u = await umgebung({ env: { FT_VORGANG_MS: '6000' } });
  admin = await u.als('admin'); edi = await u.als('editor'); mit = await u.als('contributor'); sicht = await u.als('viewer');
});
after(async () => { await browser?.close(); await u?.ende(); });

const warte = ms => new Promise(r => setTimeout(r, ms));
async function bis(fn, was = 'Bedingung', ms = 8000) {
  const ende = Date.now() + ms;
  let v;
  while (Date.now() < ende) { v = await fn(); if (v) return v; await warte(60); }
  assert.fail(`Zeitüberschreitung: ${was} (zuletzt: ${JSON.stringify(v)})`);
}
const baum = async (c = admin) => (await c.get('/api/tree')).json;
const zahl = async () => mengen(await baum());
let nr = 0;
const kennung = () => `probe-kennung-${String(++nr).padStart(6, '0')}`;
const mitKennung = k => ({ 'X-FT-Vorgang': k });

// ---------- Server ----------

const anlegen = (vorname, id) => ({ ops: [
  { op: 'create', entity: 'persons', data: { first_name: vorname, last_name: 'Funkloch', gender: 'F' } },
  { op: 'create', entity: 'events', data: { person_id: '$0', type: 'BIRT', date: '1990' } },
  { op: 'create', entity: 'families', data: { man_id: id, woman_id: '$0', rel_type: 'married' } },
] });

test('Server: dieselbe Anfrage mit derselben Kennung legt nur einmal an und bekommt dieselbe Antwort', async () => {
  for (const c of [admin, mit]) {
    const vorher = await zahl(), k = kennung(), body = anlegen('Einmal', u.info.me.id);
    const a = await c.post('/api/batch', body, mitKennung(k));
    const b = await c.post('/api/batch', body, mitKennung(k));
    assert.deepEqual([a.status, b.status], [200, 200], a.text + b.text);
    assert.deepEqual(b.json, a.json);
    const nachher = await zahl();
    assert.deepEqual([nachher.persons - vorher.persons, nachher.families - vorher.families, nachher.events - vorher.events], [1, 1, 1]);
    // Einzeln angelegt: Ereignis, To-Do, Quelle, Name
    for (const [e, data] of [['events', { person_id: a.json[0].id, type: 'OCCU' }], ['todos', { title: 'Nachfragen', person_id: a.json[0].id }], ['sources', { title: 'Heft' }], ['names', { person_id: a.json[0].id, type: 'maiden', last_name: 'X' }]]) {
      const n = (await zahl())[e], k2 = kennung();
      const r = [await c.post(`/api/${e}`, data, mitKennung(k2)), await c.post(`/api/${e}`, data, mitKennung(k2))];
      assert.deepEqual(r.map(x => x.status), [200, 200], e + r[0].text);
      assert.deepEqual(r[1].json, r[0].json, e);
      assert.equal((await zahl())[e], n + 1, e);
    }
  }
});

test('Server: gleichzeitig eintreffende Wiederholung legt ebenfalls nur einmal an', async () => {
  const vorher = await zahl(), k = kennung(), body = anlegen('Zugleich', u.info.me.id);
  const r = await Promise.all(Array.from({ length: 5 }, () => mit.post('/api/batch', body, mitKennung(k))));
  assert.deepEqual(new Set(r.map(x => x.json[0].id)).size, 1);
  assert.equal((await zahl()).persons, vorher.persons + 1);
});

test('Server: ohne Kennung, mit neuer Kennung, anderem Inhalt oder von jemand anderem ist es ein eigener Vorgang', async () => {
  const body = { title: 'Zweimal gewollt' }, k = kennung(), ids = [];
  const neu = async (c, b, h) => { const r = await c.post('/api/todos', b, h); assert.equal(r.status, 200, r.text); ids.push(r.json.id); };
  await neu(edi, body);
  await neu(edi, body);
  await neu(edi, body, mitKennung('kurz')); // ungültig → wie ohne
  await neu(edi, body, mitKennung('kurz'));
  await neu(edi, body, mitKennung(k));
  await neu(edi, body, mitKennung(kennung()));
  await neu(edi, { title: 'Anderer Text' }, mitKennung(k));
  await neu(mit, body, mitKennung(k));
  await neu(admin, body, mitKennung(k));
  assert.equal(new Set(ids).size, 9);
  // Gleiche Kennung und gleicher Inhalt, aber anderer Datensatztyp
  const q = await edi.post('/api/sources', body, mitKennung(k));
  assert.equal(q.status, 200, q.text);
  assert.ok(!ids.includes(q.json.id));
});

test('Server: Wiederholung gibt nichts Überholtes aus – gelöscht, rückgängig gemacht oder geändert wird neu ausgeführt', async () => {
  const k = kennung(), body = { ops: [{ op: 'create', entity: 'persons', data: { first_name: 'Weg', last_name: 'Funkloch' } }] };
  const a = (await admin.post('/api/batch', body, mitKennung(k))).json[0];
  await admin.del(`/api/persons/${a.id}`);
  const b = (await admin.post('/api/batch', body, mitKennung(k))).json[0];
  assert.notEqual(b.id, a.id);
  const vorgang = (await admin.get('/api/changes?limit=5')).json.find(r => r.entity === 'persons' && r.action === 'create').batch_id;
  assert.equal((await admin.post(`/api/changes/${vorgang}/undo`)).status, 200);
  const c = (await admin.post('/api/batch', body, mitKennung(k))).json[0];
  assert.notEqual(c.id, b.id);
  await admin.put(`/api/persons/${c.id}`, { first_name: 'Umbenannt' });
  const d = (await admin.post('/api/batch', body, mitKennung(k))).json[0];
  assert.notEqual(d.id, c.id);
  assert.equal(d.first_name, 'Weg');
  // Reihenfolge der Kinder hin und zurück geändert: das erneute „hin“ muss wirken
  const o = (wert, kk) => admin.post('/api/batch', { ops: [{ op: 'update', entity: 'persons', id: d.id, data: { nickname: wert } }] }, mitKennung(kk));
  const hin = kennung();
  await o('A', hin);
  await o('B', kennung());
  await o('A', hin);
  assert.equal((await admin.get(`/api/persons/${d.id}`)).json.nickname, 'A');
});

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('Server: Wurde etwas angelegt, zählt nur das – Person und Familie dürfen inzwischen weiterbearbeitet sein', async () => {
  for (const c of [mit, admin]) {
    const p = (await c.post('/api/persons', { first_name: 'Weiter', last_name: 'Funkloch', gender: 'M' })).json;
    const fam = (await c.post('/api/families', { man_id: p.id })).json;
    const { file } = (await c.call('POST', '/api/upload?name=a.png', PNG)).json;
    const foto = { ops: [
      { op: 'create', entity: 'media', data: { title: 'Weiter', file, mime: 'image/png' } },
      { op: 'create', entity: 'media_links', data: { media_id: '$0', person_id: p.id } },
      { op: 'update', entity: 'persons', id: p.id, data: { photo_id: '$0' } },
    ] };
    const frau = { ops: [
      { op: 'create', entity: 'persons', data: { first_name: 'Partnerin', last_name: 'Funkloch', gender: 'F' } },
      { op: 'update', entity: 'families', id: fam.id, data: { woman_id: '$0' } },
    ] };
    for (const [body, was, aendern] of [[foto, 'media', () => c.put(`/api/persons/${p.id}`, { nickname: 'Mimi' })], [frau, 'persons', () => c.put(`/api/families/${fam.id}`, { notes: 'Ergänzt' })]]) {
      const k = kennung(), a = await c.post('/api/batch', body, mitKennung(k));
      assert.equal(a.status, 200, a.text);
      const n = (await zahl())[was];
      assert.equal((await aendern()).status, 200);
      const b = await c.post('/api/batch', body, mitKennung(k));
      assert.equal(b.status, 200, b.text);
      assert.deepEqual([b.json.map(x => x.id), (await zahl())[was]], [a.json.map(x => x.id), n], was);
      assert.equal(b.json.at(-1)[was === 'media' ? 'nickname' : 'notes'], was === 'media' ? 'Mimi' : 'Ergänzt', 'Antwort mit dem heutigen Stand');
    }
  }
});

test('Server: abgelehnte Vorgänge werden nicht gemerkt; nach Ablauf der Frist gilt die Kennung als neu', async () => {
  const k = kennung(), body = { ops: [{ op: 'create', entity: 'events', data: { person_id: 'gibt-es-nicht', type: 'BIRT' } }] };
  const a = await mit.post('/api/batch', body, mitKennung(k)), b = await mit.post('/api/batch', body, mitKennung(k));
  assert.deepEqual([a.status, b.status], [403, 403]);
  const k2 = kennung(), t = { title: 'Frist' };
  const x = await edi.post('/api/todos', t, mitKennung(k2));
  await warte(6300);
  const y = await edi.post('/api/todos', t, mitKennung(k2));
  assert.notEqual(y.json.id, x.json.id);
});

test('Server: Wiederholung richtet sich nach dem heutigen Ausschnitt, nicht nach dem damaligen', async () => {
  const k = kennung(), body = { first_name: 'Früher', last_name: 'Sichtbar' };
  const p = (await mit.post('/api/persons', body, mitKennung(k))).json;
  assert.equal(p.first_name, 'Früher');
  const konto = (await admin.get('/api/users')).json;
  const m = (konto.users || konto).find(x => x.email === DEMO.contributor);
  const rolle = async r => { const x = await admin.put(`/api/users/${m.id}`, { role: r }); assert.equal(x.status, 200, x.text); };
  await rolle('viewer');
  const jetzt = (await baum(mit)).persons.find(x => x.id === p.id);
  const r = await mit.post('/api/persons', body, mitKennung(k));
  assert.deepEqual(r.json, jetzt || { id: p.id });
  assert.equal((await mit.post('/api/persons', body, mitKennung(kennung()))).status, 403, 'neu anlegen darf das Konto jetzt nicht mehr');
  await rolle('contributor');
});

test('Vorschlag: dieselbe Sendung zweimal ergibt einen Vorschlag, zurückgezogene zählen nicht', async () => {
  const body = { personId: u.info.me.id, field: 'other', message: 'Bitte prüfen (Funkloch)', key: kennung() }; // Kennung je Entwurf
  const a = await sicht.post('/api/suggestions', body), b = await sicht.post('/api/suggestions', body);
  assert.equal(a.status, 200, a.text);
  assert.equal(b.json.id, a.json.id);
  await sicht.put(`/api/suggestions/${a.json.id}`, { status: 'withdrawn' });
  assert.notEqual((await sicht.post('/api/suggestions', body)).json.id, a.json.id);
  assert.equal((await sicht.get('/api/suggestions')).json.filter(s => s.message === body.message).length, 2);
});

// ---------- Oberfläche: Antwort geht verloren, zweites Tippen ----------

const neu = async (data = {}, c = admin) => (await c.post('/api/persons', { first_name: 'Anker', last_name: 'Funkprobe', gender: 'M', ...data })).json;
const seite = (rolle, device = 'handy', extra = {}) => openPage(browser, u.url, { email: DEMO[rolle], password: DEMO.password, device, ...extra });
const zu = page => page.context().close();
/** Schreibanfragen (POST auf muster) kommen an, aber die ersten n Antworten gehen verloren. Gibt den Zähler zurück. */
async function funkloch(page, muster, n = 1) {
  const z = { rest: n, gesendet: [] };
  await page.route(muster, async r => {
    if (r.request().method() !== 'POST') return r.fallback();
    z.gesendet.push(r.request().headers()['x-ft-vorgang']);
    if (z.rest <= 0) return r.fallback();
    z.rest--;
    await r.fetch();
    return r.abort('connectionreset');
  });
  return z;
}
async function leiste(page, pid) {
  await page.goto(`${u.url}/#/family/${pid}`);
  await page.waitForSelector(`#view .pcard[data-pid="${pid}"]`);
  if (!(await page.isVisible('#inspector'))) await page.click('#btn-inspector');
  await page.waitForSelector(`#inspector[data-pid="${pid}"] .insp-head`);
}
const name = (b, n) => b.persons.filter(p => p.first_name === n);

test('Funkloch: Vater, Mutter, Geschwister, Partner, Kind und neue Person entstehen beim zweiten Tippen nicht doppelt', ohne, async () => {
  const p = await neu();
  const page = await seite('admin');
  const z = await funkloch(page, '**/api/batch', 0);
  const vorher = await zahl();
  const wege = ['add-father', 'add-mother', 'add-sibling', 'add-partner', 'add-child', '#btn-new-person'];
  for (const [i, w] of wege.entries()) {
    await page.goto(`${u.url}/#/family/${p.id}`);
    // Vater/Mutter: der Platz an der Person selbst, nicht der bei den eben ergänzten Eltern
    await page.click(w[0] === '#' ? w : `${/father|mother/.test(w) ? '.par-slot ' : ''}[data-action=${w}] >> nth=0`);
    await page.fill('.modal [name=first_name]', `Neu${i}`);
    await page.fill('.modal [name=birth_date]', '1950');
    await page.fill('.modal [name=birth_place]', `Funkdorf ${i}`);
    z.rest = 1; z.gesendet = [];
    await page.click('.modal-foot .primary');
    await page.waitForSelector('.pick-err:visible');
    assert.equal(name(await baum(), `Neu${i}`).length, 1, `${w}: schon beim ersten Mal angekommen`);
    await page.click('.modal-foot .primary');
    await page.waitForSelector('.modal', { state: 'detached' });
    assert.equal(z.gesendet.length, 2, w);
    assert.match(z.gesendet[0], /^[0-9a-f]{32}$/, w);
    assert.equal(z.gesendet[1], z.gesendet[0], `${w}: gleiche Kennung`);
    const b = await baum();
    assert.equal(name(b, `Neu${i}`).length, 1, `${w}: nur einmal da`);
    assert.equal(b.places.filter(x => x.name === `Funkdorf ${i}`).length, 1, `${w}: Ort nur einmal`);
    await page.waitForSelector(`#view .pcard:has-text("Neu${i}")`);
  }
  const nachher = await zahl();
  assert.deepEqual([nachher.persons - vorher.persons, nachher.events - vorher.events, nachher.children - vorher.children, nachher.families - vorher.families], [6, 6, 3, 2]);
  await zu(page);
});

test('Funkloch: geänderte Eingabe ist ein neuer Vorgang; abgebrochen und noch einmal genauso eingegeben bleibt es einer', ohne, async () => {
  const p = await neu();
  const page = await seite('contributor', 'handy');
  const z = await funkloch(page, '**/api/batch', 0);
  await page.goto(`${u.url}/#/family/${u.info.me.id}`);
  const auf = async n => { await page.click('[data-action=add-child] >> nth=0'); await page.fill('.modal [name=first_name]', n); };
  const tipp = () => page.click('.modal-foot .primary');
  await auf('Kindprobe');
  z.rest = 1;
  await tipp();
  await page.waitForSelector('.pick-err:visible');
  await page.fill('.modal [name=first_name]', 'Kindprobe Zwei');
  await tipp();
  await page.waitForSelector('.modal', { state: 'detached' });
  assert.notEqual(z.gesendet[1], z.gesendet[0]);
  assert.deepEqual([name(await baum(), 'Kindprobe').length, name(await baum(), 'Kindprobe Zwei').length], [1, 1]);
  // Verworfen, neu geöffnet, dasselbe noch einmal
  await auf('Abgebrochen');
  z.rest = 1; z.gesendet = [];
  await tipp();
  await page.waitForSelector('.pick-err:visible');
  await page.click('.modal-foot .btn:has-text("Abbrechen")');
  await page.waitForSelector('.modal', { state: 'detached' });
  await auf('Abgebrochen');
  await tipp();
  await page.waitForSelector('.modal', { state: 'detached' });
  assert.equal(z.gesendet[1], z.gesendet[0]);
  assert.equal(name(await baum(), 'Abgebrochen').length, 1);
  // Nach Erfolg: gleicher Inhalt ist wieder ein eigener Vorgang (Zwillinge ohne weitere Angaben, zwei gleiche Aufgaben)
  await auf('Abgebrochen');
  await tipp();
  await page.waitForSelector('.modal', { state: 'detached' });
  assert.notEqual(z.gesendet[2], z.gesendet[1]);
  assert.equal(name(await baum(), 'Abgebrochen').length, 2);
  assert.ok(p.id);
  await zu(page);
});

test('Funkloch: Dialog geschlossen, obwohl alles ankam – der Stand lädt von selbst nach, sobald das Netz wieder da ist', ohne, async () => {
  const p = await neu();
  const page = await seite('admin', 'handy');
  await funkloch(page, '**/api/batch');
  await page.goto(`${u.url}/#/family/${p.id}`);
  await page.click('[data-action=add-child] >> nth=0');
  await page.fill('.modal [name=first_name]', 'Dochda');
  await page.click('.modal-foot .primary');
  await page.waitForSelector('.pick-err:visible');
  await page.click('.modal-foot .btn:has-text("Abbrechen")');
  await page.waitForSelector('.modal', { state: 'detached' });
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await page.waitForSelector('#view .pcard:has-text("Dochda")', { timeout: 6000 });
  await zu(page);
});

test('Funkloch: Antwort reißt mittendrin ab – Meldung statt Skriptfehler, beim zweiten Tippen nichts doppelt', ohne, async () => {
  const p = await neu();
  const page = await seite('admin', 'handy');
  let halb = 1;
  await page.route('**/api/batch', async r => { if (halb-- <= 0) return r.fallback(); await r.fetch(); return r.fulfill({ status: 200, contentType: 'application/json', body: '[{"id":"' }); });
  await page.goto(`${u.url}/#/family/${p.id}`);
  await page.click('[data-action=add-child] >> nth=0');
  await page.fill('.modal [name=first_name]', 'Halbe Antwort');
  await page.click('.modal-foot .primary');
  await page.waitForSelector('.pick-err:visible');
  assert.match(await page.textContent('.pick-err'), /Server nicht erreichbar/);
  await page.click('.modal-foot .primary');
  await page.waitForSelector('.modal', { state: 'detached' });
  assert.equal(name(await baum(), 'Halbe Antwort').length, 1);
  await zu(page);
});

test('Funkloch: Ereignis, weiterer Name, Aufgabe und Quelle aus der Leiste entstehen nicht doppelt', ohne, async () => {
  const p = await neu();
  const page = await seite('admin', 'desktop');
  const z = await funkloch(page, /\/api\/(events|names|todos|sources|batch)$/, 0);
  await leiste(page, p.id);
  const zweimal = async (was, tipp) => {
    z.rest = 1; z.gesendet = [];
    await tipp();
    await page.waitForSelector('.toast.error');
    await page.evaluate(() => document.querySelectorAll('.toast').forEach(x => x.remove()));
    await tipp();
    await bis(() => z.gesendet.length === 2, `${was}: zweiter Versuch`);
    assert.equal(z.gesendet[1], z.gesendet[0], was);
    await warte(700);
  };
  const an = async e => (await baum())[e].filter(x => x.person_id === p.id).length;
  await zweimal('Ereignis', () => page.click('[data-act=ev-quick][data-tag=BIRT]'));
  await zweimal('Name', () => page.click('[data-act=name-add]'));
  await page.fill('[data-todo-new]', 'Urkunde suchen');
  await zweimal('Aufgabe', () => page.click('[data-act=todo-add]'));
  const quelle = '[data-act=cite-add][data-owner=person_id]';
  if (!(await page.isVisible(quelle))) await page.click(`.insp-sec:has(${quelle}) [data-act=toggle-sec]`);
  await page.click(quelle);
  await page.selectOption('.modal [name=src]', '__new');
  await page.fill('.modal [name=title]', 'Funkquelle');
  await zweimal('Quelle', () => page.click('.modal-foot .primary'));
  assert.deepEqual([await an('events'), await an('names'), await an('todos'), await an('citations')], [1, 1, 1, 1]);
  assert.equal((await baum()).sources.filter(x => x.title === 'Funkquelle').length, 1);
  // To-Do- und Quellenseite
  await page.waitForTimeout(100); // erst muss der geschlossene Dialog seinen Verlaufseintrag zurückgenommen haben
  await page.goto(`${u.url}/#/todos`);
  await page.fill('#td-title', 'Funkaufgabe');
  await zweimal('To-Do-Seite', () => page.click('#td-add'));
  await page.goto(`${u.url}/#/sources`);
  await page.waitForSelector('#sc-new');
  const quellen = (await zahl()).sources;
  await zweimal('Quellenseite', () => page.click('#sc-new'));
  const b = await baum();
  assert.deepEqual([b.todos.filter(x => x.title === 'Funkaufgabe').length, b.sources.length], [1, quellen + 1]);
  await zu(page);
});

test('Funkloch: Vorschlag wird beim zweiten „Senden“ nicht doppelt eingetragen', ohne, async () => {
  const page = await seite('viewer', 'handy');
  const z = await funkloch(page, '**/api/suggestions');
  await page.goto(`${u.url}/#/family/${u.info.me.id}`);
  await page.click('#btn-inspector');
  await page.click('#inspector [data-act=suggest] >> nth=0');
  await page.fill('.modal [data-msg]', 'Funkloch-Vorschlag');
  await page.click('.modal-foot .primary');
  await page.waitForSelector('.modal [data-fail]:not([hidden])');
  await page.click('.modal-foot .primary');
  await page.waitForSelector('.modal', { state: 'detached' });
  assert.equal(z.gesendet[1], z.gesendet[0]);
  assert.equal((await sicht.get('/api/suggestions')).json.filter(s => s.message === 'Funkloch-Vorschlag').length, 1);
  await zu(page);
});

test('Funkloch: dieselben Fotos noch einmal gewählt ergeben keine doppelten Fotos', ohne, async () => {
  const p = await neu();
  const page = await seite('admin', 'desktop');
  const z = await funkloch(page, '**/api/batch', 0);
  let oben = 0;
  page.on('request', r => { if (/\/api\/upload/.test(r.url())) oben++; });
  await leiste(page, p.id);
  if (!(await page.isVisible('[data-act=media-upload]'))) await page.click('.insp-sec:has([data-act=media-upload]) [data-act=toggle-sec]');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const waehlen = async (...namen) => {
    const [w] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-act=media-upload]')]);
    await w.setFiles(namen.map(n => ({ name: `${n}.png`, mimeType: 'image/png', buffer: png })));
  };
  const titel = async () => { const b = await baum(); return b.media_links.filter(l => l.person_id === p.id).map(l => b.media.find(m => m.id === l.media_id).title).sort(); };
  // Erstes gespeichert, beim zweiten geht die Antwort verloren, das dritte kommt gar nicht mehr dran
  await page.unroute('**/api/batch');
  let nr2 = 0;
  await page.route('**/api/batch', async r => { if (++nr2 !== 2) return r.fallback(); await r.fetch(); return r.abort('connectionreset'); });
  await waehlen('eins', 'zwei', 'drei');
  await page.waitForSelector('.toast.error');
  assert.deepEqual(await titel(), ['eins', 'zwei']);
  const bisher = oben;
  await waehlen('eins', 'zwei', 'drei');
  await bis(async () => (await titel()).length >= 3, 'alle drei');
  await page.waitForSelector('.toast:has-text("3 Dateien hinzugefügt")');
  assert.deepEqual(await titel(), ['drei', 'eins', 'zwei']);
  assert.equal(oben - bisher, 2, 'nur das dritte Foto (und seine Vorschau) wird hochgeladen');
  // Danach bewusst noch einmal: ein eigenes Foto
  await waehlen('eins');
  await bis(async () => (await titel()).length === 4, 'bewusst noch einmal');
  assert.ok(z);
  await zu(page);
});

/** Personenleiste einer eigenen Person mit offenem Abschnitt „Medien“; waehlen(knopf, …namen) lädt Bilder hoch */
async function medienleiste(rolle, p) {
  const page = await seite(rolle, 'desktop');
  await leiste(page, p.id);
  if (!(await page.isVisible('[data-act=media-upload]'))) await page.click('.insp-sec:has([data-act=media-upload]) [data-act=toggle-sec]');
  page.waehlen = async (knopf, ...namen) => {
    const [w] = await Promise.all([page.waitForEvent('filechooser'), page.click(knopf)]);
    await w.setFiles(namen.map(n => ({ name: `${n}.png`, mimeType: 'image/png', buffer: PNG })));
  };
  return page;
}
/** Fotos an der Person: [[Titel, Profilbild?], …] */
const fotosVon = async (pid, c = admin) => { const b = await baum(c); return b.media_links.filter(l => l.person_id === pid).map(l => [b.media.find(m => m.id === l.media_id).title, b.persons.find(x => x.id === pid).photo_id === l.media_id]).sort(); };

test('Funkloch: Foto kam an, Rufname getippt, dasselbe Foto noch einmal – ein Foto, keine Rechte-Meldung', ohne, async () => {
  for (const [rolle, c] of [['contributor', mit], ['admin', admin]]) {
    const p = await neu({}, c);
    const page = await medienleiste(rolle, p);
    await funkloch(page, '**/api/batch');
    await page.waehlen('[data-act=media-upload]', 'portrait');
    await page.waitForSelector('.toast.error');
    await page.fill('#inspector [data-pf=nickname]', 'Mimi');
    await bis(async () => (await admin.get(`/api/persons/${p.id}`)).json.nickname === 'Mimi', 'Rufname gespeichert');
    await page.waehlen('[data-act=media-upload]', 'portrait');
    await page.waitForSelector('.toast:has-text("Datei hinzugefügt")');
    await page.waitForSelector('#inspector [data-sec=media] .media-tile img');
    assert.deepEqual(await fotosVon(p.id), [['portrait', true]], rolle);
    assert.ok(!(await page.$$eval('.toast-msg', x => x.map(y => y.textContent))).some(x => /nicht möglich/.test(x)));
    await zu(page);
  }
});

test('Abgebrochene Auswahl, dieselbe Datei auf anderem Weg: Profilbild wird gesetzt, entfernte Zuordnung kommt zurück', ohne, async () => {
  const p = await neu({}, mit);
  const page = await medienleiste('contributor', p);
  await page.waehlen('[data-act=media-upload]', 'haus');
  await bis(async () => (await fotosVon(p.id)).length === 1, 'Profilbild');
  // Von zwei Dateien scheitert die zweite: Die erste ist gespeichert und gemerkt
  let nr2 = 0;
  await page.route('**/api/batch', r => (++nr2 % 2 ? r.fallback() : r.abort('connectionreset')));
  const halb = async (...namen) => {
    await page.evaluate(() => document.querySelectorAll('.toast').forEach(x => x.remove()));
    nr2 = 0;
    await page.waehlen('[data-act=media-upload]', ...namen);
    await page.waitForSelector('.toast.error');
    nr2 = 0;
  };
  await halb('garten', 'tor');
  assert.deepEqual(await fotosVon(p.id), [['garten', false], ['haus', true]]);
  await page.click('#inspector [data-act=photo]');
  await page.waehlen('.modal [data-up]', 'garten');
  await page.waitForSelector('.toast:has-text("Datei hinzugefügt")');
  assert.deepEqual(await fotosVon(p.id), [['garten', true], ['haus', false]]);

  await halb('brunnen', 'zaun');
  const brunnen = (await baum()).media.find(m => m.title === 'brunnen').id;
  await leiste(page, u.info.me.id);
  await leiste(page, p.id);
  await page.locator(`#inspector .media-tile[data-mid="${brunnen}"]`).hover();
  await page.click(`#inspector .media-tile[data-mid="${brunnen}"] [data-act=media-unlink]`);
  await bis(async () => (await fotosVon(p.id)).length === 2, 'Zuordnung entfernt');
  await page.waehlen('[data-act=media-upload]', 'brunnen');
  await page.waitForSelector('.toast:has-text("Datei hinzugefügt")');
  assert.deepEqual(await fotosVon(p.id), [['brunnen', false], ['garten', true], ['haus', false]]);
  assert.equal((await baum()).media.filter(m => m.title === 'brunnen').length, 1, 'kein zweites Foto');
  await zu(page);
});

// ---------- Handy: keine abgeschnittenen Beschriftungen ----------

/** Treffer ohne die absichtlich überlangen Namen der Demodaten */
const funde = async (page, wo = '#view') => (await page.evaluate(abgeschnitten, wo)).filter(x => !/Karaosman|Abdurrahmangazi|<|>/.test(x.text)).map(x => `${x.art} ${x.px}px „${x.text}“ ${x.wo}`);

test('Änderungsliste am Handy: „Geändert“, „Gelöscht“ und Namen neben „Rückgängig“ ganz lesbar, auch aufgeklappt', ohne, async t => {
  t.after(() => admin.put('/api/me', { lang: 'de' }));
  const p = await neu({ first_name: 'Abdurrahmangazi', last_name: 'Hatipoğullarındanlar' }), weg = await neu({ first_name: 'Entfernt' });
  for (const f of [{ nickname: 'Dede' }, { name_prefix: 'Dr.' }, { name_suffix: 'jun.' }]) await edi.put(`/api/persons/${p.id}`, f); // eine Serie aus drei Schritten
  await admin.del(`/api/persons/${weg.id}`);
  for (const lang of ['de', 'tr']) {
    await admin.put('/api/me', { lang });
    const page = await seite('admin', 'handy', { lang });
    for (const w of [390, 360, 240, 195]) { // die schmalen: 390er Handy bei starker Vergrößerung
      await page.setViewportSize({ width: w, height: 800 });
      await page.goto('about:blank');
      await page.goto(`${u.url}/#/history`);
      await page.waitForSelector('.hist-series');
      assert.deepEqual(await funde(page, '#hi-list'), [], `${lang} ${w} px`);
      await page.locator('.hist-series > .hg-head .hg-toggle').first().click();
      await page.waitForSelector('.hist-steps .act.a-update');
      assert.ok(await page.locator('.hist-steps [data-undo]').count(), 'Schritte mit „Rückgängig“');
      assert.ok(await page.locator('.act.a-delete').count(), 'Gelöschtes ist zu sehen');
      assert.deepEqual(await funde(page, '#hi-list'), [], `${lang} ${w} px, Serie offen`);
      if (w === 360) { // Gegenprobe: mit zu schmaler Textspalte schlägt die Messung an
        const stil = await page.addStyleTag({ content: '.hg-main { flex: 1 1 0 !important; } .hg-title { overflow: hidden; overflow-wrap: normal !important; }' });
        assert.notDeepEqual(await funde(page, '#hi-list'), [], 'Messung erkennt abgeschnittene Etiketten');
        await stil.evaluate(e => e.remove());
      }
    }
    await zu(page);
  }
});

test('Handy, deutsch und türkisch: Etiketten, Auswahlfelder, Platzhalter und Namen sind nicht abgeschnitten', ohne, async t => {
  t.after(() => admin.put('/api/me', { lang: 'de' }));
  const ich = u.info.me.id;
  for (const lang of ['de', 'tr']) {
    await admin.put('/api/me', { lang });
    const page = await seite('admin', 'handy', { lang });
    for (const w of [360, 390]) {
      await page.setViewportSize({ width: w, height: 800 });
      for (const v of ['persons', 'todos', 'stats', `family/${ich}`, 'families', 'events', 'sources', 'suggestions', 'check', 'settings', 'users']) {
        await page.goto('about:blank');
        await page.goto(`${u.url}/#/${v}`);
        await page.waitForSelector('#view > *');
        await page.waitForTimeout(300);
        if (v === 'persons') assert.ok(await page.locator('.p-card .chip').count(), 'Person mit Etikett in der Liste');
        assert.deepEqual(await funde(page, 'body'), [], `${lang} ${w} px, ${v}`);
      }
      await page.goto(`${u.url}/#/family/${ich}`);
      await page.click('#btn-inspector');
      await page.waitForSelector('#inspector [data-todo-new]');
      assert.deepEqual(await funde(page, '#inspector'), [], `${lang} ${w} px, Leiste`);
      await page.goto('about:blank');
      await page.goto(`${u.url}/#/family/${ich}`);
      await page.click('#btn-new-person');
      await page.click('.modal [data-tab=existing]');
      await page.fill('.modal .search-input', 'Örnekoğlu');
      await page.waitForSelector('.pick-row small');
      assert.deepEqual(await funde(page, '.modal'), [], `${lang} ${w} px, Auswahl „Vorhandene Person“`);
      await page.goto('about:blank');
      await page.goto(`${u.url}/#/places`);
      await page.locator('#view tr[data-id]').first().click();
      await page.waitForSelector('.pl-ev');
      assert.deepEqual(await funde(page, '#view'), [], `${lang} ${w} px, Ort`);
    }
    await zu(page);
  }
});
