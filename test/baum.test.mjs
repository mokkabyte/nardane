// Familienansicht, interaktiver Baum, Diagramme.
// Teil 1 prüft das Layout rechnerisch für alle Personen des Demobestands und für erfundene Sonderfälle, Teil 2 die Bedienung.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { umgebung, DEMO } from './helfer/umgebung.mjs';
import { launch, openPage, KEIN_BROWSER } from './helfer/browser.mjs';
import * as St from '../public/js/store.js';
import { layoutTree } from '../public/js/treelayout.js';

const GEO = { cardW: 204, cardH: 66, gapCouple: 42, gapSib: 18, gapFar: 34, levelGap: 58, radius: 10 }; // wie tree.js
const LEER = () => ({ openUp: new Set(), closedUp: new Set(), openDown: new Set(), closedDown: new Set(), sibs: new Set() });
const falte = teil => ({ ...LEER(), ...teil });

const browser = await launch();
const ohne = { skip: !browser && KEIN_BROWSER };
let u, bestand;
before(async () => { u = await umgebung(); bestand = (await (await u.als('admin')).get('/api/tree')).json; });
after(async () => { await browser?.close(); await u?.ende(); });

/** Stammbaumdaten in den Browser-Speicher (store.js) legen – die Layoutrechnung braucht kein Fenster. */
function lade(daten) {
  for (const k of Object.keys(St.S.data)) St.S.data[k] = daten[k] || [];
  St.rebuild();
}

/** SVG-Pfad (M, L, Q, C) in Strecken zerlegen; Kurven werden abgetastet. */
function strecken(d) {
  const out = [];
  let p = null;
  for (const [, art, rest] of d.matchAll(/([MLQC])([^MLQC]*)/g)) {
    const z = rest.trim().split(/[\s,]+/).map(Number);
    const q = [];
    for (let i = 0; i < z.length; i += 2) q.push([z[i], z[i + 1]]);
    if (art === 'M') { p = q[0]; continue; }
    if (art === 'L') { out.push([p, q[0]]); p = q[0]; continue; }
    const pts = [p, ...q], n = pts.length - 1, b = n === 2 ? [1, 2, 1] : [1, 3, 3, 1];
    let von = p;
    for (let s = 1; s <= 12; s++) {
      const t = s / 12, w = pts.map((_, i) => b[i] * (1 - t) ** (n - i) * t ** i);
      const zu = [0, 1].map(a => pts.reduce((sum, pt, i) => sum + w[i] * pt[a], 0));
      out.push([von, zu]); von = zu;
    }
    p = q[q.length - 1];
  }
  return out;
}

/** Mängel eines Layouts: überlappende oder klebende Karten, Linien durch Karten, Geschwister ohne Linie. */
function maengel(L, name) {
  const out = [];
  const reihen = Map.groupBy(L.cards, c => Math.round(c.y));
  for (const r of reihen.values()) {
    r.sort((a, b) => a.x - b.x);
    for (let i = 1; i < r.length; i++) if (r[i].x - (r[i - 1].x + r[i - 1].w) < 10) out.push(`${name}: Karten ${St.fullName(St.person(r[i - 1].id))} / ${St.fullName(St.person(r[i].id))} überlappen`);
  }
  for (const l of L.links) {
    for (const [[x1, y1], [x2, y2]] of strecken(l.d)) {
      const [lo, hi, ob, un] = [Math.min(x1, x2), Math.max(x1, x2), Math.min(y1, y2), Math.max(y1, y2)];
      for (const [y, r] of reihen) {
        if (un <= y + 1 || ob >= y + GEO.cardH - 1) continue;
        // Die Verbindung zu den Kindern beginnt zwischen den Ehepartnern bzw. am Rand der Karte – nie in ihr
        const c = r.find(k => hi > k.x + 1 && lo < k.x + k.w - 1);
        if (c) out.push(`${name}: ${l.kind === 'couple' ? 'Paarlinie' : 'Linie'} durch Karte ${St.fullName(St.person(c.id))}`);
      }
    }
    if (l.kind === 'couple' && !l.d.includes('C')) {
      const [[[, y1], [, y2]]] = strecken(l.d);
      if (y1 !== y2) out.push(`${name}: Paarlinie schräg`);
    }
  }
  const enden = new Set(L.links.map(l => { const s = strecken(l.d); return s[s.length - 1][1].map(Math.round).join(); }));
  for (const c of L.cards) if (c.role === 'sib' && !enden.has([Math.round(c.cx), Math.round(c.y)].join())) out.push(`${name}: Geschwister ${St.fullName(St.person(c.id))} ohne Linie`);
  return out;
}

const plan = (id, fold, { up = 8, down = 2 } = {}) => layoutTree(id, { up, down, compactParents: true, ...GEO, fold });

test('Layout: keine Überlappung, keine Linie durch Karten – jede Person des Bestands, mit allen Geschwistern', () => {
  lade(bestand);
  const alle = new Set(bestand.persons.map(p => p.id));
  const fehler = [];
  let geschwister = 0;
  for (const p of bestand.persons) {
    const L = plan(p.id, falte({ sibs: alle }));
    fehler.push(...maengel(L, St.fullName(p)));
    for (const c of L.cards) if (c.role === 'anc' || c.role === 'root') {
      const n = St.siblingsOf(c.id).length;
      if (c.sibs !== n || c.sibsOpen !== n > 0) fehler.push(`${St.fullName(p)}: Anzahl Geschwister bei ${St.fullName(St.person(c.id))}`);
      geschwister += n;
    }
    // Eltern nicht im Bild (zugeklappt bzw. letzte Ebene): Geschwister bleiben verbunden
    fehler.push(...maengel(plan(p.id, falte({ sibs: alle, closedUp: new Set([p.id]) }), { down: 0 }), `${St.fullName(p)} (zu)`));
    fehler.push(...maengel(plan(p.id, falte({ sibs: alle }), { up: 1, down: 1 }), `${St.fullName(p)} (1 Ebene)`));
    if (fehler.length > 10) break;
  }
  assert.deepEqual(fehler.slice(0, 10), []);
  assert.ok(geschwister > 1000, `nur ${geschwister} Geschwister geprüft`);
});

// ---------- Erfundene Sonderfälle ----------

/** Kleiner Stammbaum aus Zeilen: 'Vater+Mutter: Kind Kind(adopted)'; großer Anfangsbuchstabe je Person, Frauen enden auf „a“. */
function familie(...zeilen) {
  const persons = new Map(), families = [], children = [], events = [];
  const p = id => {
    if (!id || id === '?') return null;
    if (!persons.has(id)) {
      persons.set(id, { id, first_name: id, last_name: '', gender: id.endsWith('a') ? 'F' : 'M' });
      events.push({ id: `e${id}`, person_id: id, type: 'BIRT', date: String(1900 + persons.size), date_sort: String(1900 + persons.size) });
    }
    return id;
  };
  zeilen.forEach((z, i) => {
    const [paar, kinder = ''] = z.split(':');
    const [m, w] = paar.split('+').map(s => p(s.trim()));
    families.push({ id: `f${i}`, man_id: m, woman_id: w, rel_type: 'married' });
    kinder.trim().split(/\s+/).filter(Boolean).forEach((k, n) => {
      const [, name, rel = 'natural'] = k.match(/^([^(]+)(?:\((\w+)\))?$/);
      children.push({ id: `c${i}-${n}`, family_id: `f${i}`, child_id: p(name), sort: n, relation: rel });
    });
  });
  lade({ persons: [...persons.values()], families, children, events });
  return new Set(persons.keys());
}
const von = (L, id, role) => L.cards.find(c => c.id === id && (!role || c.role === role));
const endetBei = (L, c) => L.links.filter(l => { const s = strecken(l.d); const e = s[s.length - 1][1]; return Math.abs(e[0] - c.cx) < 1 && Math.abs(e[1] - c.y) < 1; });

test('Layout: Halbgeschwister hängen am gemeinsamen Elternteil, Vollgeschwister am Paar', () => {
  const alle = familie('Vater+Mutta: Ich Voll', 'Vater+Zweita: HalbVater1 HalbVater2', 'Anderer+Mutta: HalbMutter', 'Ich+Frua: Kind');
  const L = plan('Ich', falte({ sibs: alle }));
  assert.deepEqual(maengel(L, 'halb'), []);
  const vater = von(L, 'Vater'), mutter = von(L, 'Mutta'), start = id => { const [l] = endetBei(L, von(L, id, 'sib')); return strecken(l.d)[0][0]; };
  assert.equal(Math.round(start('Voll')[0]), Math.round((vater.cx + mutter.cx) / 2));
  for (const id of ['HalbVater1', 'HalbVater2']) assert.deepEqual(start(id).map(Math.round), [Math.round(vater.cx), Math.round(vater.y + vater.h)], id);
  assert.deepEqual(start('HalbMutter').map(Math.round), [Math.round(mutter.cx), Math.round(mutter.y + mutter.h)]);
  assert.equal(L.cards.filter(c => c.role === 'sib').length, 4);
  // links von der Person (rechts steht die Frau), Vollgeschwister am nächsten
  const x = id => von(L, id).x;
  assert.ok(x('HalbMutter') < x('HalbVater1') && x('HalbVater1') < x('HalbVater2') && x('HalbVater2') < x('Voll') && x('Voll') < x('Ich') && x('Ich') < x('Frua'));
});

test('Layout: mehrere Ehen, Ehemann links, mehrere Elternfamilien, Cousinen-Ehe, alleinstehender Elternteil', () => {
  // Großeltern mit drei Kindern, zwei davon Eltern eines Cousinen-Paars
  const alle = familie('Opa+Oma: Onkel Vater Tanta', 'Vater+Mutta: Ich Brudar', 'Onkel+Tantb: Cousina Vettar', 'Ich+Cousina: Kinda Sohn', 'Ich+Zweita: Stiaf', 'Ich+Dritta: Noch',
    '?+Allein: Ohnea Mitb', 'Pfleger+Pflega: Ohnea(adopted) Adoptiert', 'Mann+Ohnea: Enkal', 'Sohn+Braut: Urenkal');
  for (const id of alle) assert.deepEqual(maengel(plan(id, falte({ sibs: alle }), { down: 3 }), id), []);
  // Cousinen-Ehe: der Vater der Frau steht als Vorfahr und als Geschwister im Baum → Wiederholung ist gekennzeichnet
  const L = plan('Kinda', falte({ sibs: alle }));
  assert.ok(L.cards.filter(c => c.id === 'Onkel').length > 1 && L.cards.filter(c => c.id === 'Onkel' && c.role === 'sib').every(c => c.dup));
  // Ehemann steht links → Geschwister rechts; Adoptivgeschwister aus der anderen Elternfamilie gestrichelt verbunden
  const F = plan('Ohnea', falte({ sibs: alle }));
  assert.ok(von(F, 'Mann').x < von(F, 'Ohnea').x && von(F, 'Mitb', 'sib').x > von(F, 'Ohnea').x);
  assert.deepEqual(endetBei(F, von(F, 'Adoptiert', 'sib')).map(l => l.dashed), [true]);
});

test('Layout: dicht verzweigte Familien (beide Elternseiten voll besetzt, Zweitehen, Heirat unter Verwandten)', () => {
  // fester Zufallsstart: immer dieselben zehn Stammbäume mit fünf Generationen
  let s = 7;
  const zufall = n => { s = (s * 48271) % 2147483647; return s % n; };
  const fehler = [];
  let karten = 0;
  for (let baum = 0; baum < 10 && !fehler.length; baum++) {
    let nr = 0;
    const neu = frau => `P${++nr}${frau ? 'a' : 'o'}`, zeilen = [];
    let paare = Array.from({ length: 9 }, () => [neu(false), neu(true)]);
    for (let g = 0; g < 4; g++) {
      const kinder = [];
      for (const [m, w] of paare) {
        const brut = Array.from({ length: 1 + zufall(5) }, () => neu(zufall(2)));
        zeilen.push(`${m}+${w}: ${brut.join(' ')}`);
        kinder.push(...brut);
        if (zufall(4) === 0) { // zweite Ehe eines der beiden, die Kinder sind Halbgeschwister
          const halb = Array.from({ length: 1 + zufall(2) }, () => neu(zufall(2)));
          zeilen.push(zufall(2) ? `${m}+${zufall(3) ? neu(true) : '?'}: ${halb.join(' ')}` : `${neu(false)}+${w}: ${halb.join(' ')}`);
          kinder.push(...halb);
        }
      }
      const frauen = kinder.filter(k => k.endsWith('a'));
      paare = kinder.filter(k => k.endsWith('o')).map(m => [m, frauen.splice(zufall(Math.max(1, frauen.length)), 1)[0]]).filter(p => p[1]).slice(0, 9);
    }
    const alle = familie(...zeilen);
    for (const id of alle) for (const down of [0, 3]) {
      const L = plan(id, falte({ sibs: alle }), { down });
      karten += L.cards.length;
      fehler.push(...maengel(L, `Baum ${baum}, ${id}`));
    }
  }
  assert.deepEqual(fehler.slice(0, 10), []);
  assert.ok(karten > 50000, `nur ${karten} Karten geprüft`);
});

test('Layout: einzelne Zweige auf- und zuklappen, ohne „fold“ bleibt der Baum unverändert', () => {
  familie('Ur+Ura: Opa Groß', 'Opa+Oma: Vater Tanta', 'Vater+Mutta: Ich Brudar', 'Ich+Frua: Kind', 'Kind+Braut: Enkel', 'Enkel+Bina: Urenkel');
  const ids = L => L.cards.map(c => c.id).sort().join(' ');
  const L0 = plan('Ich', LEER(), { up: 1, down: 1 });
  assert.equal(ids(L0), 'Braut Frua Ich Kind Mutta Vater');
  assert.equal(von(L0, 'Kind').moreDown, 1);
  assert.equal(von(L0, 'Vater').moreUp, true);
  assert.equal(von(L0, 'Ich').sibs, 1);
  // „+1“ beim Kind: genau eine Generation mehr; der Platz (key) der Karte bleibt derselbe
  const L1 = plan('Ich', falte({ openDown: new Set(['Kind']) }), { up: 1, down: 1 });
  assert.equal(ids(L1), 'Bina Braut Enkel Frua Ich Kind Mutta Vater');
  assert.equal(von(L1, 'Kind').key, von(L0, 'Kind').key);
  assert.ok(von(L1, 'Kind').shutDown && von(L1, 'Enkel').moreDown === 1);
  assert.equal(ids(plan('Ich', falte({ openUp: new Set(['Vater']) }), { up: 1, down: 1 })), 'Braut Frua Ich Kind Mutta Oma Opa Vater');
  assert.equal(ids(plan('Ich', falte({ closedDown: new Set(['Ich']), closedUp: new Set(['Ich']) }), { up: 3, down: 3 })), 'Frua Ich');
  // Diagramme: ohne fold weder Geschwister noch zusätzliche Angaben an den Karten
  const D = layoutTree('Ich', { up: 3, down: 2 });
  assert.ok(D.cards.every(c => c.role !== 'sib' && !('key' in c) && !('sibs' in c) && !('shutUp' in c) && !('shutDown' in c)));
});

test('Layout: Obergrenze gilt auch für aufgeklappte Zweige', () => {
  const kinder = Array.from({ length: 4100 }, (_, i) => `K${i}`);
  const alle = familie(`Stamm+Mutta: ${kinder.join(' ')}`, ...kinder.map(k => `${k}+?: E${k}`));
  const L = plan('Stamm', falte({ openDown: alle }), { up: 1, down: 1 });
  assert.ok(L.truncated);
  assert.ok(L.cards.length > 4500 && L.cards.length < 6500, `${L.cards.length} Karten`); // alle aufgeklappt wären es rund 8200
  assert.ok(L.cards.some(c => c.moreDown), 'Rest bleibt als „+n“ sichtbar');
});

// ---------- Bedienung im Browser ----------

/** Angemeldete Seite in fester Fenstergröße, bei der angegebenen Adresse. */
async function seite(hash, { rolle = 'admin', device = 'desktop', breite = 0, lang = 'de' } = {}) {
  const page = await openPage(browser, u.url, { email: DEMO[rolle], password: DEMO.password, device, lang });
  if (breite) await page.setViewportSize({ width: breite, height: 900 });
  await page.goto(`${u.url}/${hash}`);
  await page.waitForSelector('#view > *');
  await page.waitForTimeout(400);
  return page;
}
const zu = async page => { const f = page.fehler.filter(x => !/unpkg|openstreetmap|ERR_/.test(x)); await page.context().close(); assert.deepEqual(f, []); };
const gehe = async (page, hash) => { await page.evaluate(h => { location.hash = h; }, hash); await page.waitForTimeout(400); };
const zoom = async page => Number((await page.textContent('.zoom-val')).replace(/\D/g, ''));
/** Personen des Demobestands: Hauptperson, jemand mit drei Ehen, jemand mit vielen Geschwistern und Partner. */
function personen() {
  lade(bestand);
  const p = bestand.persons;
  return { ich: u.info.me.id, ehen: p.find(x => St.partnerFamilies(x.id).length >= 3).id, geschwister: p.find(x => St.siblingsOf(x.id).length >= 5 && St.partnerFamilies(x.id).length && x.id !== u.info.long).id };
}

test('Diagramm ist beim Öffnen aus der Familienansicht eingepasst', ohne, async () => {
  for (const breite of [1440, 1024]) {
    const page = await seite(`#/family/${u.info.me.id}`, { breite });
    await gehe(page, '#/charts?type=pedigree');
    const start = await zoom(page);
    await page.click('[data-act="fit"]');
    await page.waitForTimeout(400);
    assert.equal(start, await zoom(page), `${breite} px`);
    await zu(page);
  }
});

test('Familienansicht: Linien gerade, Überschrift verdeckt die Kinderlinie, Karten nicht gestaucht', ohne, async () => {
  const P = personen();
  for (const [breite, device] of [[1920], [1440], [1366], [1236], [390, 'handy']]) {
    const page = await seite('#/home', { breite: device ? 0 : breite, device });
    for (const [wer, id] of Object.entries(P)) {
      await gehe(page, `#/family/${id}`);
      const r = await page.evaluate(() => {
        const d = document.querySelector('.fam-lines path').getAttribute('d');
        const stage = document.querySelector('.fam-stage').getBoundingClientRect();
        const head = document.querySelector('.kids-head'), hr = head?.getBoundingClientRect();
        const cards = [...document.querySelectorAll('.sib-list .pcard')].map(c => ({ h: c.getBoundingClientRect().height, text: c.querySelector('.pcard-text').getBoundingClientRect().height }));
        return { d, cards, head: head && { l: hr.left - stage.left, r: hr.right - stage.left, t: hr.top - stage.top, b: hr.bottom - stage.top, bg: getComputedStyle(head).backgroundColor }, over: document.documentElement.scrollWidth - innerWidth };
      });
      const wo = `${breite} px, ${wer}`;
      assert.ok(r.over <= 0, `${wo}: seitlicher Überlauf`);
      for (const teil of r.d.split('M').filter(Boolean)) {
        let [x, y] = teil.match(/^[\d.-]+,[\d.-]+/)[0].split(',').map(Number);
        for (const [, art, a, b] of teil.matchAll(/([LVH])([\d.-]+)(?:,([\d.-]+))?/g)) {
          const [nx, ny] = art === 'L' ? [+a, +b] : art === 'V' ? [x, +a] : [+a, y];
          assert.ok(Math.abs(nx - x) < 0.6 || Math.abs(ny - y) < 0.6, `${wo}: schräge Linie M${teil}`);
          if (art === 'H') assert.ok(Math.abs(nx - x) < 0.6 || Math.abs(nx - x) > 30, `${wo}: kleiner Knick M${teil}`);
          if (r.head && Math.abs(nx - x) < 0.6 && x > r.head.l && x < r.head.r && Math.min(y, ny) < r.head.t && Math.max(y, ny) > r.head.b) assert.match(r.head.bg, /^rgb\(/, `${wo}: Kinderlinie läuft durch die Überschrift`);
          [x, y] = [nx, ny];
        }
      }
      for (const c of r.cards) assert.ok(c.h >= c.text + 8, `${wo}: Karte ${c.h} px für ${c.text} px Text`);
    }
    await zu(page);
  }
});

test('Familienansicht: langer Nachname steht ganz auf der Karte und im Hinweis', ohne, async () => {
  const c = await u.als('admin'), id = personen().geschwister;
  const alt = bestand.persons.find(p => p.id === id);
  const setze = async data => { const r = await c.put(`/api/persons/${id}`, data); assert.equal(r.status, 200, r.text); };
  await setze({ first_name: 'Abdurrahmangazi', last_name: 'Karaosmanoğlu' });
  const page = await seite(`#/family/${id}`, { breite: 1440 });
  const n = await page.$eval('.self-slot .pcard', k => { const x = k.querySelector('.pcard-name'); return { frei: x.clientWidth, braucht: x.scrollWidth, titel: k.title }; });
  assert.ok(n.braucht <= n.frei, `Name braucht ${n.braucht} px, hat ${n.frei} px`);
  assert.match(n.titel, /Abdurrahmangazi Karaosmanoğlu/);
  await zu(page);
  await setze({ first_name: alt.first_name, last_name: alt.last_name });
});

test('Handy: Tipp auf die mittlere Karte öffnet die Details; Betrachter sehen ein Personen-Symbol statt des Stifts', ohne, async () => {
  const page = await seite(`#/family/${u.info.me.id}`, { rolle: 'viewer', device: 'handy' });
  assert.equal(await page.isVisible('.self-slot .pcard-open'), true);
  assert.deepEqual([await page.isVisible('#btn-inspector .ico-view'), await page.isVisible('#btn-inspector .ico-mob')], [true, false]);
  await page.tap('.self-slot .pcard');
  await page.waitForTimeout(300);
  assert.equal(await page.isVisible('#inspector .insp-title'), true);
  await page.goBack();
  await page.waitForTimeout(300);
  assert.equal(await page.isVisible('#inspector .insp-title'), false);
  assert.match(page.url(), /#\/family\//);
  await zu(page);
  const editor = await seite(`#/family/${u.info.me.id}`, { rolle: 'editor', device: 'handy' });
  assert.deepEqual([await editor.isVisible('#btn-inspector .ico-view'), await editor.isVisible('#btn-inspector .ico-mob')], [false, true]);
  await zu(editor);
  // am großen Bildschirm steht die Leiste daneben: kein Hinweis auf der Karte
  const gross = await seite(`#/family/${u.info.me.id}`);
  assert.equal(await gross.isVisible('.self-slot .pcard-open'), false);
  await zu(gross);
});

test('Baum: kein Rahmen um die Fläche, bis die Tastatur benutzt wird; Druck zeigt den Baum', ohne, async () => {
  const page = await seite('#/tree');
  const rahmen = () => page.$eval('.tree-viewport', v => [document.activeElement === v, getComputedStyle(v).boxShadow !== 'none']);
  assert.deepEqual(await rahmen(), [true, false]);
  await page.keyboard.press('ArrowLeft');
  assert.deepEqual(await rahmen(), [true, true]);
  await page.emulateMedia({ media: 'print' });
  assert.ok(await page.$eval('.tree-viewport', v => v.getBoundingClientRect().height) > 200, 'Baum im Druck leer');
  await gehe(page, '#/charts');
  assert.ok(await page.$eval('.ch-viewport', v => v.getBoundingClientRect().height) > 200, 'Diagramm im Druck leer');
  await zu(page);
});

test('Baum am Handy: Namen beim Öffnen mindestens 12 px groß, zweizeilige Namen passen in die Karte', ohne, async () => {
  const page = await seite(`#/tree/${u.info.me.id}`, { rolle: 'viewer', device: 'handy' });
  const m = await page.evaluate(() => {
    const k = new DOMMatrix(getComputedStyle(document.querySelector('.tree-stage')).transform).a;
    const px = sel => parseFloat(getComputedStyle(document.querySelector(sel)).fontSize) * k;
    return { name: px('.tcard .pcard-name'), daten: px('.tcard .pcard-dates'), hoch: [...document.querySelectorAll('.tcard')].filter(c => c.querySelector('.pcard-text').offsetHeight > c.clientHeight).length };
  });
  assert.ok(m.name >= 12 && m.daten >= 11, JSON.stringify(m));
  assert.equal(m.hoch, 0);
  await zu(page);
});

test('Karte „Orte“: Zoomknöpfe in der Sprache der Oberfläche', ohne, async () => {
  const page = await openPage(browser, u.url, { email: DEMO.admin, password: DEMO.password });
  // Leaflet kommt sonst aus dem Netz: Attrappe, die nur die Zoomknöpfe festhält
  await page.addInitScript(() => {
    const ding = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : ding), apply: () => ding });
    window.__zoom = null;
    window.L = { map: (el, o) => { window.__zoom = o.zoomControl === false ? null : { zoomInTitle: 'Zoom in' }; return ding; }, control: { zoom: o => { window.__zoom = o; return ding; } }, tileLayer: () => ding, circleMarker: () => ding, latLngBounds: () => ding };
  });
  await page.goto(`${u.url}/#/places`);
  await page.waitForFunction(() => window.__zoom);
  assert.deepEqual(await page.evaluate(() => window.__zoom), { zoomInTitle: 'Vergrößern (+)', zoomOutTitle: 'Verkleinern (−)' });
  await zu(page);
});

test('Verwandtschaft steht in der Suchliste und in der Karte unten im Baum', ohne, async () => {
  const page = await seite(`#/tree/${u.info.me.id}`, { rolle: 'viewer', device: 'handy' });
  lade(bestand);
  await page.fill('#global-search', St.fullName(St.parentsOf(u.info.me.id).mother));
  await page.waitForSelector('.sr-row');
  const zeilen = await page.$$eval('.sr-row', r => r.map(x => x.querySelector('.sr-rel')?.textContent || ''));
  assert.ok(zeilen.includes('Mutter'), zeilen.join(', '));
  // Tippen bleibt flüssig: jeder Tastendruck samt Trefferliste deutlich unter 100 ms
  const ms = await page.evaluate(() => {
    const f = document.querySelector('#global-search');
    let max = 0;
    for (const q of ['a', 'an', 'e', 'ey', 'm', 'me', 'mu']) { f.value = q; const s = performance.now(); f.dispatchEvent(new Event('input')); max = Math.max(max, performance.now() - s); }
    return max;
  });
  assert.ok(ms < 100, `${ms} ms`);
  await page.fill('#global-search', '');
  await page.keyboard.press('Escape');
  const karte = async id => { await page.tap(`.tcard[data-pid="${id}"] .pcard-name`); await page.waitForTimeout(400); return page.evaluate(() => document.querySelector('.tree-sheet .ts-rel')?.textContent || ''); };
  assert.match(await karte(St.partnersOf(u.info.me.id)[0].id), /^Ehefrau$/);
  assert.equal(await karte(u.info.me.id), '', 'bei mir selbst keine Angabe');
  await zu(page);
});

test('Diagramm drucken: Papiergröße wählbar, Warnung bei zu kleiner Schrift, Ausdruck auf einem Blatt', ohne, async () => {
  const page = await seite(`#/charts?type=descendants&person=${personen().ehen}&gens=3`);
  // den Druck selbst abfangen, sonst wartet der Browser auf das Druckfenster
  await page.evaluate(() => { const a = HTMLIFrameElement.prototype; const g = Object.getOwnPropertyDescriptor(a, 'contentWindow').get; Object.defineProperty(a, 'contentWindow', { get() { const w = g.call(this); if (w) w.print = () => { window.__druck = this.srcdoc; }; return w; } }); });
  await page.click('[data-exp="print"]');
  await page.waitForSelector('.modal [data-paper]');
  const hinweis = () => page.textContent('.ch-print-note');
  assert.match(await hinweis(), /Auf A4 werden die kleinsten Namen nur etwa \d,\d Punkt groß.*Lesbar ab A3\./);
  await page.click('[data-paper="A3"]');
  assert.match(await hinweis(), /^Die Namen werden etwa \d,\d Punkt groß\.$/);
  const pt = Number((await hinweis()).match(/\d,\d/)[0].replace(',', '.'));
  await page.click('.modal .btn.primary');
  await page.waitForFunction(() => window.__druck);
  const druck = await page.evaluate(() => window.__druck);
  // tatsächlicher Ausdruck: genau ein Blatt A3 quer, Namen so groß wie angekündigt
  const blatt = await page.context().newPage();
  await blatt.setContent(druck);
  const pdf = (await blatt.pdf({ preferCSSPageSize: true })).toString('latin1');
  assert.equal(pdf.match(/\/Type \/Page\b/g).length, 1);
  const [, w, h] = pdf.match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/).map(Number);
  assert.ok(Math.abs(w - 1190.5) < 2 && Math.abs(h - 841.9) < 2, `${w} × ${h}`);
  const box = druck.match(/viewBox="0 0 (\d+) (\d+)"/).map(Number);
  assert.ok(Math.abs(12.5 * Math.min((w - 56.7) / box[1], (h - 56.7) / box[2]) - pt) < 0.1);
  // A2 und A1 kennt CSS nicht als Namen: Das Blatt kommt trotzdem in der gewählten Größe quer heraus
  for (const [papier, breit, hoch] of [['A2', 1683.8, 1190.6], ['A1', 2383.9, 1683.8]]) {
    await page.evaluate(() => { window.__druck = null; });
    await page.click('[data-exp="print"]');
    await page.click(`[data-paper="${papier}"]`);
    await page.click('.modal .btn.primary');
    await page.waitForFunction(() => window.__druck);
    await blatt.setContent(await page.evaluate(() => window.__druck));
    const gross = (await blatt.pdf({ preferCSSPageSize: true })).toString('latin1');
    assert.equal(gross.match(/\/Type \/Page\b/g).length, 1, papier);
    const [, b, l] = gross.match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/).map(Number);
    assert.ok(Math.abs(b - breit) < 2 && Math.abs(l - hoch) < 2, `${papier}: ${b} × ${l}`);
  }
  // abbrechen druckt nicht
  await page.evaluate(() => { window.__druck = null; });
  await page.click('[data-exp="print"]');
  await page.click('.modal [data-close]');
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => window.__druck), null);
  assert.equal(await page.isDisabled('[data-exp="print"]'), false);
  await zu(page);
});

const lage = (page, id, sel = ':not(.sib)') => page.$eval(`.tcard${sel}[data-pid="${id}"]`, c => { const r = c.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top)]; });
const nah = (a, b) => Math.abs(a[0] - b[0]) <= 1 && Math.abs(a[1] - b[1]) <= 1;

test('Baum: „+3 Geschwister“ blendet Karten an Ort und Stelle ein und wieder aus', ohne, async () => {
  lade(bestand);
  const ich = u.info.me.id, geschwister = St.siblingsOf(ich).map(s => s.person.id);
  const page = await seite(`#/tree/${ich}`);
  const knopf = page.locator('[data-fold="sib"][data-key="d"]');
  assert.equal(await knopf.innerText(), `+${geschwister.length} Geschwister`);
  const vorher = await lage(page, ich);
  await knopf.click();
  assert.deepEqual((await page.$$eval('.tcard.sib', c => c.map(x => x.dataset.pid))).sort(), [...geschwister].sort());
  assert.ok(nah(vorher, await lage(page, ich)), 'Hauptperson ist gewandert');
  assert.match(page.url(), new RegExp(ich), 'Mitte unverändert');
  // Ein Vorfahr mit Geschwistern ebenso
  const vorfahr = page.locator('[data-fold="sib"][data-key^="a/"]').first();
  const n = Number((await vorfahr.innerText()).match(/\d+/)[0]);
  await vorfahr.click();
  assert.equal(await page.locator('.tcard.sib').count(), geschwister.length + n);
  // „Zurück“ zur alten Mitte: Eingeblendetes ist noch da
  await page.click('[data-act="center"]');
  await page.waitForTimeout(400);
  await page.locator('.tcard.sib').first().dblclick();
  await page.waitForTimeout(400);
  assert.doesNotMatch(page.url(), new RegExp(ich), 'Doppelklick zentriert');
  await page.goBack();
  await page.waitForTimeout(400);
  assert.equal(await page.locator('.tcard.sib').count(), geschwister.length + n);
  await knopf.click();
  assert.equal(await page.locator('.tcard.sib').count(), n);
  await zu(page);
});

test('Handy: Eingeblendete Geschwister sind zu sehen, die Person bleibt im Bild', ohne, async () => {
  const ich = u.info.me.id;
  const page = await seite(`#/tree/${ich}`, { rolle: 'viewer', device: 'handy', lang: 'de' });
  await page.tap('[data-fold="sib"][data-key="d"]');
  await page.waitForTimeout(500);
  const ganz = await page.$$eval('.tcard', (c, id) => c.filter(x => { const r = x.getBoundingClientRect(); return (x.dataset.pid === id || x.classList.contains('sib')) && r.left >= 0 && r.right <= innerWidth; }).map(x => x.classList.contains('sib')), ich);
  assert.deepEqual(ganz.sort(), [false, true]);
  await zu(page);
});

test('Baum: „+n“ klappt an Ort und Stelle auf, „−“ zu; Ebenenwahl setzt zurück', ohne, async () => {
  const ich = u.info.me.id;
  const page = await seite(`#/tree/${ich}`);
  await page.selectOption('[data-opt="down"]', '1');
  await page.selectOption('[data-opt="up"]', '1');
  const n = () => page.locator('.tcard').count();
  const start = await n();
  const plus = page.locator('[data-fold="down"]:not(.shut)').first();
  const pid = (await plus.getAttribute('data-key')).split('/').pop(), mehr = Number((await plus.innerText()).slice(1));
  const vorher = await lage(page, pid, ':not(.partner)');
  await plus.click();
  assert.ok(nah(vorher, await lage(page, pid, ':not(.partner)')), 'angetippte Karte ist gewandert');
  assert.match(page.url(), new RegExp(ich), 'Mitte unverändert');
  assert.ok(await n() >= start + mehr);
  // Tastatur: der Fokus bleibt auf dem Knopf, der jetzt zuklappt
  const minus = page.locator(`[data-fold="down"].shut[data-key$="/${pid}"]`);
  assert.equal(await minus.evaluate(b => b === document.activeElement), true);
  await page.keyboard.press('Enter');
  assert.equal(await n(), start);
  assert.ok(nah(vorher, await lage(page, pid, ':not(.partner)')));
  // Vorfahren: ein Elternteil mit weiteren Vorfahren
  const hoch = page.locator('[data-fold="up"]:not(.shut)').first();
  const eltern = (await hoch.getAttribute('data-key')).split('/').pop(), dort = await lage(page, eltern);
  await hoch.click();
  assert.ok(await n() > start && nah(dort, await lage(page, eltern)));
  await page.selectOption('[data-opt="up"]', '2');
  await page.selectOption('[data-opt="up"]', '1');
  assert.equal(await n(), start);
  // Karten sind für Bildschirmleser benannt, aber keine Tab-Stopps
  assert.equal(await page.locator('.tcard[role="button"][aria-label]:not([tabindex])').count(), start);
  await zu(page);
});

test('Baum: Tab auf einen Knopf außerhalb des Bildes verschiebt den Baum, nicht die Fläche', ohne, async () => {
  const page = await seite(`#/tree/${u.info.root.id}`);
  const vp = page.locator('.tree-viewport');
  const r = await vp.boundingBox();
  const knoepfe = page.locator('.tree-more');
  const orte = await knoepfe.evaluateAll(l => l.map(b => b.getBoundingClientRect().left));
  assert.ok(Math.min(...orte) < r.x && Math.max(...orte) > r.x + r.width, 'Knöpfe links und rechts außerhalb erwartet');
  await page.keyboard.press('Tab'); // Tastaturbedienung
  for (const i of [orte.indexOf(Math.min(...orte)), orte.indexOf(Math.max(...orte))]) {
    await knoepfe.nth(i).focus();
    await page.waitForTimeout(100);
    assert.deepEqual(await vp.evaluate(v => [v.scrollLeft, v.scrollTop]), [0, 0]);
    const b = await knoepfe.nth(i).boundingBox();
    assert.ok(b.x >= r.x && b.x + b.width <= r.x + r.width && b.y >= r.y && b.y + b.height <= r.y + r.height, 'Knopf nicht im Bild');
  }
  await zu(page);
});
