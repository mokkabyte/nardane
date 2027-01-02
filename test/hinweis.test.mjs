// Hinweis „(+ n weitere Personen)“ an der im Profil gewählten Person: Zählregel, aus = unveränderte Antworten, Rechte, höchstens
// einmal am Tag neu, nirgends sonst zu finden, ältere Programmversion auf derselben Datenbank, Oberfläche in drei Sprachen.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { startServer, client } from './helfer/server.mjs';
import { launch, openPage, VIEWPORTS, KEIN_BROWSER } from './helfer/browser.mjs';
import { abgeschnitten } from './helfer/abgeschnitten.mjs';
import { computeAccess, filterTree, treePerm, hiddenBehind, previewProfile, HINT_MIN } from '../lib/scope.mjs';
import { TreeDB } from '../lib/db.mjs';
import { DEMO, zufall } from '../lib/demo.mjs';
import { letterContent } from '../lib/digest.mjs';
import { calendarEntries } from '../lib/calendar.mjs';

// ---------- Zählregel an kleinen, erfundenen Familien ----------

/** 'Mann Frau: Kind Kind' je Familie; '-' = nicht eingetragen, 'Kind~' = Pflegekind, privat = Namen privater Personen. */
function welt(familien, { privat = '', fehlt = '' } = {}) {
  const d = { persons: [], families: [], children: [], events: [] }, da = new Set();
  const person = n => { if (n === '-') return null; if (!da.has(n) && !fehlt.split(' ').includes(n)) { da.add(n); d.persons.push({ id: n, first_name: n, is_private: privat.split(' ').includes(n) ? 1 : 0 }); } return n; };
  familien.forEach((zeile, i) => {
    const [paar, kinder = ''] = zeile.split(':'), [m, w] = paar.trim().split(' ');
    d.families.push({ id: `f${i}`, man_id: person(m), woman_id: person(w) });
    for (const k of kinder.trim().split(/\s+/).filter(Boolean)) d.children.push({ id: `c${d.children.length}`, family_id: `f${i}`, child_id: person(k.replace('~', '')), relation: k.endsWith('~') ? 'foster' : 'natural' });
  });
  return d;
}
const regel = (root, hint, mehr = {}) => ({ root_person_id: root, scope: 'branch', up: 4, down: null, partners: 1, hide_living: 0, access: 'read', hint_person_id: hint, ...mehr });
const konto = { id: 'u', role: 'viewer', status: 'active', caps: {} };
const zugriff = (d, regeln, wer = konto) => computeAccess(wer, [regeln].flat(), d);
const zahl = (d, regeln, wer) => hiddenBehind(zugriff(d, regeln, wer));
// Ehefrau mit Eltern und Bruder; der Ehemann bringt Eltern, Bruder, Schwägerin und deren drei Kinder mit
const PAAR = ['fv fm: frau fb', 'mann frau: k1 k2'], SEINE = ['mv mm: mann mb', 'mb ms: n1 n2 n3'];

test('Gezählt wird, wer hinter der gewählten Person liegt: jede Person einmal, nichts Sichtbares', () => {
  const d = welt([...PAAR, ...SEINE]);
  assert.deepEqual([...zugriff(d, regel('frau', 'mann')).visible].sort(), ['fb', 'fm', 'frau', 'fv', 'k1', 'k2', 'mann']);
  assert.deepEqual(zahl(d, regel('frau', 'mann')), { mann: 7 });
  // Nur an der gewählten Person, und nur, wenn das Profil sie zeigt
  assert.deepEqual(zahl(d, regel('frau', 'fb')), {});
  assert.deepEqual(zahl(d, regel('frau', 'mann', { partners: 0 })), {});
  assert.deepEqual(zahl(d, regel('frau', 'mb')), {});
  assert.deepEqual(zahl(d, regel('frau', 'gibt-es-nicht')), {});
  // Eine zweite Verbindung (sein Bruder heiratet ihre Schwester) macht niemanden doppelt; die Schwester ist jetzt zu sehen, er auch
  const quer = welt(['fv fm: frau fs', 'mann frau: k1', 'mv mm: mann mb', 'mb fs: n1 n2', 'mu mg: mv mt', '- mt: c1 c2 c3']);
  assert.deepEqual(zahl(quer, regel('frau', 'mann')), { mann: 8 }); // mv mm mu mg mt c1 c2 c3 – nicht mb, n1, n2
});

test('Erst ab fünf Personen', () => {
  assert.equal(HINT_MIN, 5);
  assert.deepEqual(zahl(welt([...PAAR, 'mv mm: mann b1 b2']), regel('frau', 'mann')), {}); // 4
  assert.deepEqual(zahl(welt([...PAAR, 'mv mm: mann b1 b2 b3']), regel('frau', 'mann')), { mann: 5 });
});

test('Private zählen nicht mit, auch nicht ihre eigene Familie; an ihnen vorbei geht es weiter', () => {
  const r = regel('frau', 'mann');
  // Privater Bruder: er, seine Frau und die drei Kinder fehlen in der Zahl (2 < 5: kein Hinweis)
  assert.deepEqual(zahl(welt([...PAAR, ...SEINE], { privat: 'mb' }), r), {});
  // Privater Vater: seine Eltern und Geschwister zählen weiter (7 − 1 + 3)
  assert.deepEqual(zahl(welt([...PAAR, ...SEINE, 'mu mg: mv mo'], { privat: 'mv' }), r), { mann: 9 });
  // Kinder einer privaten Person zählen, wenn man sie auch ohne sie erreicht (über ihre Mutter, seine Schwester)
  assert.deepEqual(zahl(welt([...PAAR, 'mv mm: mann ms', 'x ms: n1 n2 n3'], { privat: 'x' }), r), { mann: 6 });
});

test('Eigene Änderungen eines Mitglieds lenken die Zahl nicht: „privat“ an der gewählten Person, selbst eingetragene Eltern, Art der Beziehung', () => {
  // Im eigenen Haushalt darf man den Ehepartner als privat markieren: Die Zahl bliebe sonst um seine weiteren Ehen und Kinder zurück
  const r = regel('frau', 'mann'), ehen = [...PAAR, 'mv mm: mann', 'mann frau2: h1 h2 h3 h4'];
  assert.deepEqual(zahl(welt(ehen), r), { mann: 7 });
  assert.deepEqual(zahl(welt(ehen, { privat: 'mann' }), r), { mann: 7 });
  // Die sichtbare Familie fv + fm hat fünf verborgene Kinder: nichts davon erscheint, wenn das Konto selbst jemanden dort einträgt
  const d = welt(['fv fm: n1 n2 n3 n4 n5', 'mann frau']), sieht = ['mann', 'fv', 'fm'].map(x => regel(x, 'mann', { scope: 'person' }));
  d.children.push({ id: 'neu', family_id: 'f0', child_id: 'mann', relation: 'natural', created_by: 'u' });
  assert.deepEqual(zahl(d, sieht), {});
  d.children.at(-1).created_by = 'jemand anderes';
  assert.deepEqual(zahl(d, sieht), { mann: 5 });
  // Auch leiblich oder Pflegekind darf man im eigenen Haushalt ändern; in einer verborgenen Familie zählt die Art weiterhin
  d.children.at(-1).relation = 'foster';
  assert.deepEqual(zahl(d, sieht), { mann: 5 });
  assert.deepEqual(zahl(welt([...PAAR, 'mv mm: mann~ b1 b2 b3 b4 b5']), r), {});
});

test('Sonderfälle: Pflegekinder, Familie ohne Eltern, Kreise, Ehe mit sich selbst, fehlende Personen', () => {
  const r = regel('frau', 'mann');
  assert.deepEqual(zahl(welt([...PAAR, 'mv mm: mann p1~ p2~ p3~', 'p1 pf: q1 q2 q3']), r), {}); // nur die Eltern
  assert.deepEqual(zahl(welt([...PAAR, '- -: mann g1 g2 g3 g4 g5']), r), { mann: 5 });
  assert.deepEqual(zahl(welt([...PAAR, ...SEINE, 'mb mm: mv', 'mv mv: z1']), r), { mann: 8 }); // Sohn ist Vater seines Vaters
  assert.deepEqual(zahl(welt([...PAAR, ...SEINE, 'mb weg: n4'], { fehlt: 'weg' }), r), { mann: 8 });
  assert.deepEqual(zahl(welt([...PAAR, ...SEINE], { fehlt: 'mann' }), r), {}); // gelöscht, aber noch in der Familie eingetragen
});

test('Mehrere Profile, selbst Angelegtes und „Lebende ausblenden“', () => {
  const d = welt([...PAAR, ...SEINE]), mit = regel('frau', 'mann');
  // Ein zweites Profil ohne Schalter zieht ab, was es selbst zeigt; „Gesamter Stammbaum“ lässt nichts übrig
  assert.deepEqual(zahl(d, [mit, regel('mm', null, { scope: 'person', partners: 0 })]), { mann: 6 });
  assert.deepEqual(zahl(d, [mit, regel(null, null, { scope: 'all' })]), {});
  // „Das bin ich“ und selbst Angelegtes sind sichtbar und zählen nicht
  assert.deepEqual(zahl(d, mit, { ...konto, person_id: 'n1' }), { mann: 6 });
  d.persons.find(p => p.id === 'n2').created_by = 'u';
  assert.deepEqual(zahl(d, mit), { mann: 6 });
  // An einer „Lebenden Person“ steht nie etwas, an einem Verstorbenen schon
  assert.deepEqual(zahl(d, regel('frau', 'mann', { hide_living: 1 })), {});
  assert.ok(!('hint' in zugriff(d, regel('frau', 'mann', { hide_living: 1 }))));
  d.events.push({ id: 'e', person_id: 'mann', type: 'DEAT', date: '12 MAR 1950' });
  assert.deepEqual(zahl(d, regel('frau', 'mann', { hide_living: 1 })), { mann: 6 });
  // Administratoren sehen alles, gesperrte Konten nichts
  assert.deepEqual(zahl(d, mit, { id: 'a', role: 'admin', status: 'active' }), {});
  assert.deepEqual(zahl(d, mit, { ...konto, status: 'disabled' }), {});
});

test('Zufällige Familien: gleiches Ergebnis wie eine unabhängige zweite Rechnung, und nur die Zahl kommt dazu', () => {
  const R = zufall(11), w = n => Math.floor(R() * n);
  let mitZahl = 0;
  for (let lauf = 0; lauf < 1000; lauf++) {
    const n = 12 + w(50), name = () => (R() < 0.1 ? '-' : `p${w(n)}`), privat = [];
    for (let i = 0; i < n; i++) if (R() < 0.1) privat.push(`p${i}`);
    const d = welt(Array.from({ length: Math.ceil(n * 0.6) }, () => `${name()} ${name()}: ${Array.from({ length: w(4) }, () => `p${w(n)}${R() < 0.08 ? '~' : ''}`).join(' ')}`), { privat: privat.join(' '), fehlt: `p${w(n)}` });
    const regeln = Array.from({ length: 1 + w(3) }, () => regel(`p${w(n)}`, R() < 0.7 ? `p${w(n)}` : null, { scope: ['branch', 'descendants', 'ancestors', 'person'][w(4)], up: w(3), down: w(3), partners: w(2), hide_living: w(2) }));
    const acc = zugriff(d, regeln), da = new Map(d.persons.map(p => [p.id, p]));
    // Gegenrechnung: Familien so lange durchgehen, bis niemand mehr dazukommt
    const soll = {};
    for (const h of new Set(regeln.map(r => r.hint_person_id))) {
      if (!da.has(h) || !acc.visible.has(h) || acc.anonymized.has(h)) continue;
      const drin = new Set([h]);
      for (let alt = -1; alt !== drin.size;) {
        alt = drin.size;
        for (const f of d.families) {
          const eltern = [f.man_id, f.woman_id].filter(Boolean), kinder = d.children.filter(c => c.family_id === f.id && (c.relation !== 'foster' || (acc.visible.has(c.child_id) && acc.families.has(f.id)))).map(c => c.child_id);
          if (kinder.some(k => drin.has(k)) || eltern.some(e => drin.has(e) && (e === h || !da.get(e).is_private))) for (const x of [...eltern, ...kinder]) if (da.has(x) && !acc.visible.has(x)) drin.add(x);
        }
      }
      const z = [...drin].filter(x => x !== h && !da.get(x).is_private).length;
      if (z >= 5) soll[h] = z;
    }
    const ist = hiddenBehind(acc);
    assert.deepEqual(ist, soll, `Lauf ${lauf}`);
    for (const z of Object.values(ist)) { mitZahl++; assert.ok(z <= d.persons.filter(p => !acc.visible.has(p.id) && !p.is_private).length); }
    // Alles andere ist dasselbe wie ohne Schalter: Daraus entstehen Exporte, Offline-Datei, Kalender und Familienbrief
    const ohne = zugriff(d, regeln.map(({ hint_person_id, ...r }) => r));
    assert.deepEqual(filterTree(d, acc, konto), filterTree(d, ohne, konto));
    assert.deepEqual(treePerm(acc), treePerm(ohne));
    assert.ok(!('hint' in ohne));
  }
  assert.ok(mitZahl > 50, String(mitZahl));
});

test('Zehntausend Personen: unter einer Sekunde', () => {
  const zeilen = [...PAAR, 'mv mm: mann x0'];
  for (let i = 0; i < 3330; i++) zeilen.push(`x${i * 3} y${i}: x${i * 3 + 1} x${i * 3 + 2} x${i * 3 + 3}`);
  const acc = zugriff(welt(zeilen), regel('frau', 'mann')), t0 = performance.now(), { mann } = hiddenBehind(acc), ms = performance.now() - t0;
  assert.equal(mann, 2 + 3330 * 4 + 1);
  assert.ok(ms < 1000, `${ms} ms`);
});

// ---------- Server: Demo-Familie. Maya sieht ihre Seite, an ihrem Mann Jonas steht die Zahl ----------

const TAG = 'const D = Date; let vor = 0; globalThis.Date = class extends D { constructor(...a) { if (a.length) super(...a); else super(D.now() + vor); } static now() { return D.now() + vor; } };'
  + 'process.on("SIGUSR2", () => { vor += 864e5; console.log("ein Tag"); });';
const browser = await launch();
const ohneBrowser = { skip: !browser && KEIN_BROWSER };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-hinweis-'));
let srv, admin, gast, elias, baum, jonas, maya, profil, regeln;
const id = name => baum.persons.find(p => `${p.first_name} ${p.last_name}` === name).id;
const stelle = async (hint, mehr = {}) => { const r = await admin.put(`/api/profiles/${profil.id}`, { name: profil.name, rules: regeln, hint_person_id: hint, ...mehr }); assert.equal(r.status, 200, r.text); return r.json; };
const hidden = async (c = gast, h) => (await c.get('/api/tree', h)).json.perm.hidden;
/** Verborgene Person mit Eltern im verborgenen Teil anlegen */
const verborgenes = async (mehr = {}) => {
  const fam = baum.families.find(f => f.man_id === id('Obinna Okonkwo'));
  const r = await admin.post('/api/batch', { ops: [{ op: 'create', entity: 'persons', data: { first_name: 'Neu', last_name: 'Okonkwo', ...mehr } }, { op: 'create', entity: 'children', data: { family_id: fam.id, child_id: '$0' } }] });
  assert.equal(r.status, 200, r.text);
  return r.json[0].id;
};
before(async () => {
  srv = await startServer(dir, { env: { FT_DEMO: '1', NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(TAG)}` } });
  admin = client(srv.url); await admin.login(DEMO.admin, DEMO.password);
  baum = (await admin.get('/api/tree')).json;
  jonas = id('Jonas Okonkwo'); maya = id('Maya Lindqvist');
  regeln = [{ root_person_id: maya, scope: 'branch', up: 4, down: null, partners: 1, hide_living: 0 }];
  profil = (await admin.post('/api/profiles', { name: 'Familie Lindqvist', rules: regeln })).json;
  const rolle = (await admin.post('/api/roles', { name: 'Mit Export', can_add: true, can_export: true })).json;
  elias = (await admin.get('/api/users')).json.find(u => u.email === DEMO.viewer);
  assert.equal((await admin.put(`/api/users/${elias.id}`, { role: rolle.id, profiles: [profil.id], start_person_id: maya })).status, 200);
  gast = client(srv.url); await gast.login(DEMO.viewer, DEMO.password);
});
after(async () => { await browser?.close(); await srv?.stop(); fs.rmSync(dir, { recursive: true, force: true }); });

/** Alles, was ein Mitglied abrufen kann und was Administratoren von Profilen sehen – ohne den Zeitpunkt des Exports. */
async function antworten() {
  const out = {};
  for (const p of ['/api/tree', '/api/me', '/api/version', '/api/calendar', '/api/calendar.ics?scope=all', '/api/export/json', '/api/export/gedcom', '/api/suggestions']) {
    const r = await gast.get(p);
    assert.equal(r.status, 200, `${p} ${r.text.slice(0, 200)}`);
    out[p] = r.text.replace(/"exported_at": ?"[^"]*"/, '').replace(/^1 DATE .*\r?\n2 TIME .*$/m, '').replace(/^DTSTAMP:.*$/gm, '');
  }
  out.etag = (await gast.get('/api/tree')).headers.get('etag');
  return out;
}

test('Voreinstellung aus: kein Feld, und nach Ein- und Ausschalten ist jede Antwort wieder Byte für Byte dieselbe', async () => {
  const liste = async () => (await admin.get('/api/profiles')).text.replace(/"updated_at":"[^"]*"|"id":"[^"]*","root/g, '');
  const aus = await antworten(), profile = await liste();
  assert.doesNotMatch(Object.values(aus).join(), /hidden|hint/);
  assert.doesNotMatch(profile, /hint/);
  assert.equal((await stelle(jonas)).hint_person_id, jonas);
  const an = await antworten();
  // Dazugekommen ist genau eine Zahl an einer Stelle
  const t = JSON.parse(an['/api/tree']);
  assert.deepEqual(t.perm.hidden, { [jonas]: 35 });
  delete t.perm.hidden;
  assert.equal(JSON.stringify(t), aus['/api/tree']);
  for (const p of Object.keys(aus)) if (!['/api/tree', '/api/version', 'etag'].includes(p)) assert.equal(an[p], aus[p], p);
  assert.notEqual(an.etag, aus.etag); // offene Seiten holen den Baum neu
  assert.ok(!('hint_person_id' in await stelle(null)));
  assert.deepEqual(await antworten(), aus);
  assert.equal(await liste(), profile);
});

test('Nur Administratoren stellen den Hinweis ein; Angaben werden geprüft; die Vorschau sagt, was dasteht', async () => {
  for (const r of [await gast.put(`/api/profiles/${profil.id}`, { name: 'X', hint_person_id: jonas }), await gast.post('/api/profiles/preview', { rules: regeln, hint_person_id: jonas }), await gast.get('/api/profiles')]) assert.equal(r.status, 403);
  for (const hint_person_id of ['gibt-es-nicht', [jonas], 7, true]) assert.equal((await admin.put(`/api/profiles/${profil.id}`, { name: profil.name, hint_person_id })).status, 400);
  const vorschau = async (r, hint) => (await admin.post('/api/profiles/preview', { rules: r, hint_person_id: hint })).json;
  assert.equal((await vorschau(regeln, jonas)).hidden, 35);
  assert.equal((await vorschau(regeln, maya)).hidden, 0);
  assert.equal((await vorschau(regeln, id('Zara Okonkwo'))).hidden, null); // nicht im Profil
  assert.equal((await vorschau([{ ...regeln[0], hide_living: 1 }], jonas)).hidden, null);
  assert.equal((await vorschau([{ ...regeln[0], up: 2 }], id('Erik Lindqvist'))).hidden, 39);
  assert.ok(!('hidden' in await vorschau(regeln)));
  assert.ok(!('hidden' in previewProfile(regeln, baum)));
  // Wer das Feld nicht kennt (ältere offene Seite), lässt die Wahl stehen; der Administrator selbst sieht nie einen Hinweis
  await stelle(jonas);
  assert.equal((await admin.put(`/api/profiles/${profil.id}`, { name: profil.name, rules: regeln })).json.hint_person_id, jonas);
  assert.equal(await hidden(admin), undefined);
});

test('Die Zahl verrät nicht, wann jemand etwas einträgt: höchstens einmal am Tag neu, auch auf Umwegen', async () => {
  await stelle(jonas);
  const vorher = await gast.get('/api/tree'), version = (await gast.get('/api/version')).text, zahl0 = vorher.json.perm.hidden[jonas];
  const neu = await verborgenes();
  const gleich = await gast.get('/api/tree');
  assert.equal(gleich.text, vorher.text);
  assert.equal(gleich.headers.get('etag'), vorher.headers.get('etag'));
  assert.equal((await gast.get('/api/version')).text, version);
  // Umwege, auf denen der Server die Antwort neu aufbaut: Sprache, eigene Aufgabe, Hauptperson, eigene Person
  const wege = {
    Sprache: () => hidden(gast, { 'X-FT-Lang': 'en' }),
    Aufgabe: async () => { assert.equal((await gast.post('/api/todos', { title: 'Nachfragen' })).status, 200); return hidden(); },
    Startperson: async () => { assert.equal((await gast.put('/api/me', { start_person_id: id('Elias Lindqvist') })).status, 200); return hidden(); },
    Person: async () => { assert.equal((await gast.post('/api/persons', { first_name: 'Eigene' })).status, 200); return hidden(); },
    privat: async () => { await admin.put(`/api/persons/${neu}`, { is_private: 1 }); await gast.post('/api/todos', { title: 'Noch eine' }); return hidden(); },
    gelöscht: async () => { await admin.del(`/api/persons/${neu}`); return hidden(gast, { 'X-FT-Lang': 'tr' }); },
  };
  for (const [weg, hole] of Object.entries(wege)) assert.deepEqual(await hole(), { [jonas]: zahl0 }, weg);
  await verborgenes(); await verborgenes();
  assert.deepEqual(await hidden(gast, { 'X-FT-Lang': 'en' }), { [jonas]: zahl0 });
  // Am nächsten Tag zählt der Server neu
  srv.child.kill('SIGUSR2');
  while (!srv.log().includes('ein Tag')) await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(await hidden(), { [jonas]: zahl0 + 2 });
  assert.equal((await admin.post('/api/auth/confirm', { password: DEMO.password })).status, 200); // nach 10 Minuten fragt das Ändern von Profilen wieder
  // Ändert der Administrator das Profil, ebenso
  await verborgenes();
  assert.deepEqual(await hidden(gast, { 'X-FT-Lang': 'en' }), { [jonas]: zahl0 + 2 });
  await stelle(jonas, { rules: [{ ...regeln[0], up: 5 }] });
  await stelle(null); assert.equal(await hidden(), undefined);
  await stelle(jonas); assert.deepEqual(await hidden(), { [jonas]: zahl0 + 3 });
});

test('Nichts davon in Protokoll, Familienbrief und Kalender', async () => {
  await stelle(jonas);
  const log = (await admin.get('/api/changes?limit=200')).text;
  assert.match(log, /Profil geändert: Familie Lindqvist/);
  assert.doesNotMatch(log, /hidden|hint_person|weitere Personen/);
  const t = (await gast.get('/api/export/json')).json, d = t.data || t;
  for (const x of [letterContent({ data: d, full: d, base: 'https://example.org', since: '2000-01-01', personId: elias.person_id }), calendarEntries(d)]) assert.doesNotMatch(JSON.stringify(x), /hidden|hint|weitere Personen/);
});

test('Zusammenführen hängt den Hinweis um, „Rückgängig“ hängt ihn zurück', async () => {
  const dup = (await admin.post('/api/persons', { first_name: 'Jonas', last_name: 'Doppelt' })).json.id;
  await stelle(dup);
  const r = await admin.post('/api/batch', { ops: [{ op: 'delete', entity: 'persons', id: dup }], repoint: { from: dup, to: jonas } });
  assert.equal(r.status, 200, r.text);
  const jetzt = async () => (await admin.get(`/api/profiles/${profil.id}`)).json.hint_person_id;
  assert.equal(await jetzt(), jonas);
  const undo = await admin.post(`/api/changes/${(await admin.get('/api/changes?limit=5')).json[0].batch_id}/undo`);
  assert.equal(undo.status, 200, undo.text);
  assert.equal(await jetzt(), dup);
  await stelle(jonas);
});

test('Ältere Programmversion auf derselben Datenbank: Spalte stört nicht, die Wahl übersteht Ändern und Regeln neu schreiben', () => {
  const datei = path.join(dir, 'alt.db');
  let db = new TreeDB(datei);
  const p = db.create('persons', { first_name: 'A' }).id, pr = db.saveProfile(null, { name: 'Eins', rules: [regel(p, null)], hint_person_id: p });
  assert.equal(pr.hint_person_id, p);
  // So schreibt eine Version ohne den Hinweis
  const ts = new Date().toISOString();
  db.db.prepare('UPDATE profiles SET name = ?, description = ?, updated_at = ? WHERE id = ?').run('Eins B', '', ts, pr.id);
  db.db.prepare('DELETE FROM profile_rules WHERE profile_id = ?').run(pr.id);
  db.db.prepare('INSERT INTO profile_rules (id, profile_id, root_person_id, scope, up, down, partners, hide_living, sort) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run('r', pr.id, p, 'branch', 2, null, 1, 0, 0);
  db.db.prepare('INSERT INTO profiles (id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run('zwei', 'Zwei', '', ts, ts);
  db.db.close();
  db = new TreeDB(datei);
  assert.deepEqual(db.profiles().map(x => [x.name, x.hint_person_id, x.rules.length]), [['Eins B', p, 1], ['Zwei', undefined, 0]]);
  // Datenbank von früher, noch ohne Spalte
  db.db.exec('ALTER TABLE profiles DROP COLUMN hint_person_id');
  db.db.close();
  db = new TreeDB(datei);
  assert.deepEqual(db.profiles().map(x => x.hint_person_id), [undefined, undefined]);
  assert.equal(db.saveProfile(pr.id, { name: 'Eins', hint_person_id: p }).hint_person_id, p);
  db.db.close();
});

// ---------- Oberfläche ----------

const WORTE = {
  de: ['(+ 1.385 weitere Personen)', /nicht freigegeben/], en: ['(+ 1,385 more people)', /not shared with you/], tr: ['(+ 1.385 kişi daha)', /paylaşılmadı/],
};
for (const lang of ['de', 'en', 'tr']) {
  test(`Handy (${lang}): Hinweis in Baum und Familienansicht lesbar, antippen erklärt ihn, kein Knopf, Übersicht ohne Zahl`, ohneBrowser, async () => {
    const [text, erklaert] = WORTE[lang];
    await stelle(jonas);
    await admin.put(`/api/users/${elias.id}`, { start_person_id: maya });
    for (const breite of [360, 390]) {
      const page = await openPage(browser, srv.url, { email: DEMO.viewer, password: DEMO.password, device: 'handy', lang });
      await page.setViewportSize({ width: breite, height: 780 });
      // Vierstellige Zahl: die längste Fassung, die in einer großen Familie vorkommt
      await page.route('**/api/tree', async r => { const a = await r.fetch(), j = await a.json(); assert.deepEqual(Object.keys(j.perm.hidden), [jonas]); j.perm.hidden[jonas] = 1385; await r.fulfill({ response: a, json: j }); });
      const karte = `.tcard[data-pid="${jonas}"]`, lage = () => page.evaluate(k => {
        const q = document.querySelector(`${k} .pcard-more`), e = q.getBoundingClientRect(), c = q.closest('.tcard').getBoundingClientRect();
        const ueber = [...document.querySelectorAll('.tcard, .tree-more')].filter(x => !x.contains(q) && x.checkVisibility()).filter(x => { const b = x.getBoundingClientRect(); return b.left < e.right - 1 && b.right > e.left + 1 && b.top < e.bottom - 1 && b.bottom > e.top + 1; }).map(x => x.textContent.trim());
        return { text: q.textContent.trim(), breiter: e.width > c.width + 1, drin: e.left >= 0 && e.right <= innerWidth, ueber, sichtbar: q.checkVisibility(), px: parseFloat(getComputedStyle(q).fontSize) * (e.height / q.offsetHeight) };
      }, karte);
      await page.goto(`${srv.url}/#/tree/${maya}`);
      await page.waitForSelector(`${karte} .pcard-more`);
      const a = await lage();
      assert.deepEqual({ ...a, px: a.px >= 10 }, { text, breiter: false, drin: true, ueber: [], sichtbar: true, px: true }, `${breite} px`);
      assert.ok((await page.getAttribute(karte, 'aria-label')).endsWith(` ${text}`));
      assert.equal(await page.locator('.pcard-more').count(), 1);
      await page.tap(`${karte} .pcard-more`);
      await page.waitForSelector('.tree-sheet.open');
      assert.match(await page.textContent('.tree-sheet .hidden-note'), erklaert);
      assert.deepEqual(await page.evaluate(abgeschnitten, '.tree-sheet'), []);
      // Ehemann in der Mitte: „−“ und Geschwisterknöpfe bleiben frei
      await page.tap('.tree-sheet [data-sheet=center]');
      await page.waitForSelector(`.tcard.root[data-pid="${jonas}"] .pcard-more`);
      await page.waitForTimeout(400);
      assert.deepEqual((await lage()).ueber, []);
      await page.evaluate(() => { location.hash = '#/family'; });
      await page.waitForSelector('.fam-stage .pcard-more');
      assert.equal((await page.textContent(`.fam-stage .pcard[data-pid="${jonas}"] .pcard-more`)).trim(), text);
      assert.deepEqual(await page.evaluate(abgeschnitten, '.fam-stage'), []);
      await page.goto(`${srv.url}/#/tree/${maya}`);
      await page.waitForSelector(`${karte} .pcard-more`);
      await page.tap('.tree-fab [data-act=fit]');
      await page.waitForFunction(() => document.querySelector('.tree-cards.lod-low'));
      assert.equal((await lage()).sichtbar, false);
      assert.deepEqual(page.fehler, []);
      await page.context().close();
    }
  });
}

test('Computer: Erklärung in der Leiste; ohne Schalter steht nirgends etwas', ohneBrowser, async () => {
  await stelle(jonas);
  const page = await openPage(browser, srv.url, { email: DEMO.viewer, password: DEMO.password });
  await page.goto(`${srv.url}/#/family/${jonas}`);
  await page.waitForSelector('.fam-stage .pcard-more');
  assert.match(await page.textContent('#inspector .hidden-note'), /^\s*\(\+ \d+ weitere Personen\) Hier geht die Familie weiter\./);
  await stelle(null);
  await page.reload();
  await page.waitForSelector(`.fam-stage .pcard[data-pid="${jonas}"]`);
  assert.equal(await page.locator('.pcard-more, .hidden-note').count(), 0);
  assert.deepEqual(page.fehler, []);
  await page.context().close();
});

test('Profil-Dialog: einschalten schlägt den Ehemann vor, Vorschau nennt die Zahl, gespeichert wird beides', ohneBrowser, async () => {
  await stelle(null);
  for (const [lang, kein] of [['de', /erscheint kein Hinweis/], ['en', /no note is shown/], ['tr', /not gösterilmez/]]) {
    const page = await openPage(browser, srv.url, { email: DEMO.admin, password: DEMO.password, device: 'handy', lang });
    await page.goto(`${srv.url}/#/users/profiles`);
    await page.click(`[data-prof="${profil.id}"] .btn.small`);
    assert.equal(await page.isChecked('[data-hint-on]'), false);
    await page.waitForSelector('#pf-prev .gp-count');
    assert.equal(await page.locator('.gp-hint').count(), 0);
    await page.check('[data-hint-on]');
    await page.waitForSelector('.gp-hint');
    assert.match(await page.textContent('#pf-hint .person-chip'), /Jonas Okonkwo/);
    assert.match(await page.textContent('.gp-hint'), /^Jonas Okonkwo \(\+ \d+ .*\d+$/);
    assert.deepEqual((await page.evaluate(abgeschnitten, '#pf-hint, .gp-hint')).filter(x => !x.wo.startsWith('small')), []); // die Kurzangaben im Personen-Etikett kürzen überall mit „…“
    await page.check('[data-rk=hide_living]');
    await page.waitForFunction(() => /–/.test(document.querySelector('#pf-prev .gp-count')?.textContent || ''));
    assert.match(await page.textContent('.gp-hint'), kein);
    await page.uncheck('[data-rk=hide_living]');
    await page.click('.modal-foot .primary');
    await page.waitForSelector('.modal', { state: 'detached' });
    assert.equal((await admin.get(`/api/profiles/${profil.id}`)).json.hint_person_id, jonas);
    assert.match(await page.textContent(`[data-prof="${profil.id}"] .pf-rules`), /Jonas Okonkwo/);
    // Wieder ausschalten
    await page.click(`[data-prof="${profil.id}"] .btn.small`);
    await page.uncheck('[data-hint-on]');
    await page.click('.modal-foot .primary');
    await page.waitForSelector('.modal', { state: 'detached' });
    assert.ok(!('hint_person_id' in (await admin.get(`/api/profiles/${profil.id}`)).json));
    assert.deepEqual(page.fehler, []);
    await page.context().close();
  }
});

test('Offline-Datei des Mitglieds: kein Hinweis', ohneBrowser, async () => {
  await stelle(jonas);
  const page = await openPage(browser, srv.url, { email: DEMO.viewer, password: DEMO.password });
  await page.goto(`${srv.url}/#/settings`);
  await page.click('#st-offline');
  for (const f of ['password', 'password2']) await page.fill(`.modal [name=${f}]`, 'Drei blaue Birnen 7');
  await page.selectOption('#off-fotos', '');
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click('.modal-foot .primary')]);
  const datei = path.join(dir, 'offline.html');
  await dl.saveAs(datei);
  await page.context().close();
  const ctx = await browser.newContext({ ...VIEWPORTS.desktop, locale: 'de-DE' }), off = await ctx.newPage();
  await off.goto(pathToFileURL(datei).href);
  await off.fill('#f-offline [name=password]', 'Drei blaue Birnen 7');
  await off.click('#f-offline [type=submit]');
  await off.waitForSelector('.home-hero');
  await off.evaluate(h => { location.hash = h; }, `#/family/${jonas}`);
  await off.waitForSelector(`.fam-stage .pcard[data-pid="${jonas}"]`);
  assert.equal(await off.locator('.pcard-more, .hidden-note').count(), 0);
  await ctx.close();
});
