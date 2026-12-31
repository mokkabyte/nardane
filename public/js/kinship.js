// Verwandtschaftsberechnung mit Bezeichnungen in der Sprache der Oberfläche (Deutsch, Englisch, Türkisch).
// Die Berechnung (wer ist über welchen Weg mit wem verwandt) gibt es einmal; benannt wird je Sprache über einen eigenen
// Namensgeber (DE, EN, TR weiter unten). Die Wörter stehen bewusst im Code statt im Wörterbuch: Verwandtschaftsnamen
// sind Grammatik (Ur-/Groß-, Genitiv, „great-“/„removed“, türkische Besitzketten und Familienseite), keine Einzeltexte.
import * as St from './store.js';
import { getLang, t, tn } from './i18n.js';
import { parseDate } from './dates.js';
import { trChain } from './tr-grammar.js';

// Cache hängt am Datenstand (S.version wird in rebuild() erhöht) – unabhängig von der Reihenfolge der Listener.
let cache = new Map(), cacheVer = -1;

/** Elternpaar einer Familie als Schlüssel: zwei Datensätze desselben Paares gelten als eine Elternschaft. */
const coupleKey = f => (f.man_id && f.woman_id ? [f.man_id, f.woman_id].sort().join('|') : 'f:' + f.id);
const counts = (pf, adoptive) => St.isBloodRel(pf.rel) || (adoptive && pf.rel === 'adopted');

/**
 * Alle leiblichen Vorfahren inkl. Person selbst: Map id → {d, fam} (fam = Elternpaar, über das der Vorfahr erreicht wurde).
 * adoptive = true nimmt Adoptiveltern hinzu (rechtliche Verwandtschaft), Pflege- und Stiefeltern nie.
 */
function ancestorDist(pid, adoptive = false) {
  if (cacheVer !== St.S.version) { cache = new Map(); cacheVer = St.S.version; }
  const key = (adoptive ? 'a:' : '') + pid;
  if (cache.has(key)) return cache.get(key);
  const m = new Map([[pid, { d: 0, fam: null }]]);
  let frontier = [pid];
  for (let d = 1; frontier.length && d < 40; d++) {
    const next = [];
    for (const id of frontier) {
      for (const pf of St.parentFamilies(id)) {
        if (!counts(pf, adoptive)) continue; // Adoptiv-, Pflege- und Stiefeltern sind nicht blutsverwandt
        for (const par of [pf.family.man_id, pf.family.woman_id]) {
          if (par && !m.has(par)) { m.set(par, { d, fam: coupleKey(pf.family) }); next.push(par); }
        }
      }
    }
    frontier = next;
  }
  cache.set(key, m);
  return m;
}

/** Blutsverwandtschaft: {up, down, lca:[ids], half} oder null. up = Generationen von A hoch, down = von dort zu B runter. */
export function bloodRelation(a, b, { adoptive = false } = {}) {
  if (!a || !b) return null;
  const A = ancestorDist(a, adoptive), B = ancestorDist(b, adoptive);
  let best = null;
  for (const [id, ia] of A) {
    const ib = B.get(id);
    if (!ib) continue;
    const tot = ia.d + ib.d;
    if (!best || tot < best.tot || (tot === best.tot && Math.abs(ia.d - ib.d) < Math.abs(best.up - best.down))) {
      best = { up: ia.d, down: ib.d, tot, lca: [id], half: ia.fam !== ib.fam };
    } else if (tot === best.tot && ia.d === best.up) {
      best.lca.push(id);
      if (ia.fam === ib.fam) best.half = false;
    }
  }
  if (!best) return null;
  if (best.up === 0 || best.down === 0) best.half = false;
  return best;
}

/** Vorfahrenkette von fromId hinauf zu toId über genau steps Generationen: [Elternteil, …, toId] oder null. */
function lineUp(fromId, toId, steps, adoptive = false) {
  if (steps <= 0) return fromId === toId ? [] : null;
  for (const pf of St.parentFamilies(fromId)) {
    if (!counts(pf, adoptive)) continue;
    for (const par of [pf.family.man_id, pf.family.woman_id]) {
      if (!par || (steps === 1 ? par !== toId : ancestorDist(par, adoptive).get(toId)?.d !== steps - 1)) continue;
      const rest = lineUp(par, toId, steps - 1, adoptive);
      if (rest) return [par, ...rest];
    }
  }
  return null;
}

/**
 * Personen auf dem Weg A → gemeinsamer Vorfahr → B (für Benennungen, die Familienseite oder Zwischenpersonen brauchen).
 * ups = [Elternteil von A, …, gemeinsamer Vorfahr], downs = [Kind des Vorfahren, …, B]; Unbekanntes = null.
 */
function lines(x) {
  const ups = Array(x.up).fill(null), downs = Array(x.down).fill(null);
  if (x.down) downs[x.down - 1] = x.b; else if (x.up) ups[x.up - 1] = x.b;
  const top = x.lca?.[0];
  if (x.from && top) {
    const u = lineUp(x.from, top, x.up, x.adoptive);
    if (u) u.forEach((id, i) => { ups[i] = St.person(id); });
    const d = x.down ? lineUp(x.b.id, top, x.down, x.adoptive) : null;
    if (d) [...d.slice(0, -1).reverse(), x.b.id].forEach((id, i) => { downs[i] = St.person(id); });
  }
  return { ups, downs };
}

/** Ist b älter als a? true/false; null, wenn die Geburtsdaten das nicht sicher hergeben. */
function olderThan(b, a) {
  const pb = birthPoint(b), pa = birthPoint(a);
  if (!pa || !pb) return null;
  if (pa.y !== pb.y) return (pa.approx || pb.approx) && Math.abs(pa.y - pb.y) < 2 ? null : pb.y < pa.y;
  if (pa.approx || pb.approx || !pa.m || !pb.m) return null;
  if (pa.m !== pb.m) return pb.m < pa.m;
  if (!pa.d || !pb.d || pa.d === pb.d) return null;
  return pb.d < pa.d;
}
function birthPoint(p) {
  const d = parseDate(St.birthEvent(p)?.date);
  if (!d || !['', 'abt', 'est', 'cal'].includes(d.q)) return null;
  return { ...d.a, approx: d.q !== '' };
}

const g3 = (p, m, f, n) => (p?.gender === 'M' ? m : p?.gender === 'F' ? f : n);
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const capTr = s => s.charAt(0).toLocaleUpperCase('tr-TR') + s.slice(1);

// =====================================================================================================================
// Deutsch (Ausgangssprache) – Wort für Wort die bisherige Benennung.
// =====================================================================================================================

/** Setzt k-mal "ur" vor ein Wort: (0, Großvater) → Großvater, (1, …) → Urgroßvater, ab 4 → "4-fach Urgroßvater". */
function ur(k, word) {
  const w = word.toLowerCase();
  if (k <= 0) return cap(w);
  if (k <= 3) return cap('ur'.repeat(k) + w);
  return `${k}-fach ${cap('ur' + w)}`;
}
/** "Halb" voranstellen: Halbbruder, Halbgroßonkel. */
const halb = (half, word) => (!half ? word : /^\d/.test(word) ? `${word} (halbbürtig)` : 'Halb' + word.toLowerCase()); // i18n-ignore (deutsche Benennung)

/** Bezeichnung für Blutsverwandtschaft von B aus Sicht von A (deutsch). */
function deBlood(up, down, b, half = false) {
  if (up === 0 && down === 0) return t('Dieselbe Person');
  if (up === 0) {
    if (down === 1) return g3(b, 'Sohn', 'Tochter', 'Kind'); // i18n-ignore (deutsche Benennung)
    return ur(down - 2, g3(b, 'Enkel', 'Enkelin', 'Enkelkind')); // i18n-ignore (deutsche Benennung)
  }
  if (down === 0) {
    if (up === 1) return g3(b, 'Vater', 'Mutter', 'Elternteil'); // i18n-ignore (deutsche Benennung)
    return ur(up - 2, g3(b, 'Großvater', 'Großmutter', 'Großelternteil')); // i18n-ignore (deutsche Benennung)
  }
  if (up === 1 && down === 1) return halb(half, g3(b, 'Bruder', 'Schwester', 'Geschwister')); // i18n-ignore (deutsche Benennung)
  if (up === 1) {
    const w = g3(b, 'Neffe', 'Nichte', 'Neffe/Nichte');
    return halb(half, down === 2 ? w : ur(down - 3, 'Groß' + w.toLowerCase())); // i18n-ignore (deutsche Benennung)
  }
  if (down === 1) {
    const w = g3(b, 'Onkel', 'Tante', 'Onkel/Tante');
    return halb(half, up === 2 ? w : ur(up - 3, 'Groß' + w.toLowerCase())); // i18n-ignore (deutsche Benennung)
  }
  const degree = Math.min(up, down) - 1;
  const removed = Math.abs(up - down);
  const w = halb(half, g3(b, 'Cousin', 'Cousine', 'Cousin/e'));
  return `${w}${degree > 1 ? ` ${degree}. Grades` : ''}${removed ? `, ${removed}× entfernt` : ''}`;
}

/** Genitiv mit unbestimmtem Artikel: "eines Cousins 2. Grades", "eines Cousins, 1× entfernt", "einer Cousine", "eines 4-fach Urgroßonkels". */
function genitive(p, term) {
  if (p?.gender === 'F') return `einer ${term}`; // i18n-ignore (deutsche Benennung)
  if (p?.gender !== 'M') return `von ${term}`; // i18n-ignore (deutsche Benennung)
  // Das Substantiv ist das erste großgeschriebene Wort (vor "4-fach" bzw. Komma/Zusatz)
  return 'eines ' + term.replace(/[A-ZÄÖÜ][^\s,]*/, w => (/e$/.test(w) ? w + 'n' : /(s|ß|x|z)$/.test(w) ? w + 'es' : w + 's')); // i18n-ignore (deutsche Benennung)
}

/** "Stief" vor das Substantiv: Großmutter → Stiefgroßmutter, "4-fach Urgroßvater" → "4-fach Stiefurgroßvater". */
const stief = term => term.replace(/[A-ZÄÖÜ]\S*/, w => 'Stief' + w.toLowerCase());

/** Kind-Zeilen ohne Blutsverwandtschaft: Präfix nach Art (Adoptivvater, Pflegetochter, Stiefsohn). */
const PRE = { adopted: 'Adoptiv', foster: 'Pflege', step: 'Stief' };
const withPre = (rel, word) => (St.isBloodRel(rel) ? word : (PRE[rel] || 'Stief') + word.toLowerCase());

function partnerWord(p, fam) {
  const ex = fam?.rel_type === 'divorced' ? 'Ex-' : '';
  if (fam?.rel_type === 'partner' || fam?.rel_type === 'unknown') return ex + g3(p, 'Partner', 'Partnerin', 'Partner/in'); // i18n-ignore (deutsche Benennung)
  if (fam?.rel_type === 'engaged') return g3(p, 'Verlobter', 'Verlobte', 'Verlobte/r');
  return ex + g3(p, 'Ehemann', 'Ehefrau', 'Ehepartner'); // i18n-ignore (deutsche Benennung)
}

const DE = {
  partner: partnerWord,
  parentRow: (b, rel) => withPre(rel, g3(b, 'Vater', 'Mutter', 'Elternteil')), // i18n-ignore (deutsche Benennung)
  childRow: (b, rel) => withPre(rel, g3(b, 'Sohn', 'Tochter', 'Kind')), // i18n-ignore (deutsche Benennung)
  sibRow: (b, rel) => withPre(rel, g3(b, 'Bruder', 'Schwester', 'Geschwister')), // i18n-ignore (deutsche Benennung)
  stepParent: b => g3(b, 'Stiefvater', 'Stiefmutter', 'Stiefelternteil'),
  stepSibling: b => g3(b, 'Stiefbruder', 'Stiefschwester', 'Stiefgeschwister'),
  stepChild: b => g3(b, 'Stiefsohn', 'Stieftochter', 'Stiefkind'),
  blood: x => deBlood(x.up, x.down, x.b, x.half),
  // B ist blutsverwandt mit s, dem Partner von A (r = Beziehung s → B)
  viaPartner(r, s, sFam, b) {
    if (r.up === 1 && r.down === 0) return g3(b, 'Schwiegervater', 'Schwiegermutter', 'Schwiegerelternteil');
    if (r.up === 2 && r.down === 0) return g3(b, 'Schwiegergroßvater', 'Schwiegergroßmutter', 'Schwiegergroßelternteil'); // i18n-ignore (deutsche Benennung)
    if (r.up === 1 && r.down === 1) return g3(b, 'Schwager', 'Schwägerin', 'Schwager/Schwägerin'); // i18n-ignore (deutsche Benennung)
    if (r.up === 0) return stief(deBlood(0, r.down, b)); // Enkel des Partners → Stiefenkel
    return `${deBlood(r.up, r.down, b, r.half)} ${s.gender === 'F' ? 'der Partnerin' : 'des Partners'}`; // i18n-ignore (deutsche Benennung)
  },
  // B ist Partner von t, einem Blutsverwandten von A (r = Beziehung A → t)
  partnerOfRel(r, tp, f, b) {
    if (r.up === 0 && r.down === 1) return g3(b, 'Schwiegersohn', 'Schwiegertochter', 'Schwiegerkind');
    if (r.up === 0 && r.down === 2) return g3(b, 'Enkelschwiegersohn', 'Enkelschwiegertochter', 'Enkelschwiegerkind');
    if (r.up === 1 && r.down === 1) return g3(b, 'Schwager', 'Schwägerin', 'Schwager/Schwägerin'); // i18n-ignore (deutsche Benennung)
    if (r.up === 2 && r.down === 1) return g3(b, 'Angeheirateter Onkel', 'Angeheiratete Tante', 'Angeheiratete/r Onkel/Tante');
    if (r.down === 0) return stief(deBlood(r.up, 0, b)); // Partner eines Großelternteils → Stiefgroßmutter
    return `${partnerWord(b, f)} ${genitive(tp, deBlood(r.up, r.down, tp, r.half))}`;
  },
  edgeParent: (slot, rel) => withPre(rel, slot === 'M' ? 'Vater' : 'Mutter'), // i18n-ignore (deutsche Benennung)
  edgeChild: (c, rel) => withPre(rel, g3(c, 'Sohn', 'Tochter', 'Kind')), // i18n-ignore (deutsche Benennung)
};

// =====================================================================================================================
// Englisch (en-GB): great-grandfather, great-great-grandfather, 3rd great-grandfather, first cousin once removed,
// wife’s second cousin … (Zählweise wie bei den Generationsnamen in Diagrammen und Berichten, siehe i18n.js greatNth)
// =====================================================================================================================

const ORD_EN = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
const nth = n => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
/** k-mal „great“: 0 → word, 1 → great-word, 2 → great-great-word, 3 → 3rd great-word … */
const greats = (k, w) => (k <= 0 ? w : k <= 2 ? 'great-'.repeat(k) + w : `${nth(k)} great-${w}`);
/** Männliche und weibliche Form, bei unbekanntem Geschlecht beide: „nephew/niece“. */
const mf = (p, f) => (p?.gender === 'M' ? f('M') : p?.gender === 'F' ? f('F') : `${f('M')}/${f('F')}`);
const enHalf = (half, w) => (!half ? w : /\s/.test(w) ? 'half ' + w : 'half-' + w);
const TIMES_EN = ['', 'once', 'twice', 'three times', 'four times', 'five times', 'six times', 'seven times', 'eight times', 'nine times', 'ten times'];
const removedEn = n => `${TIMES_EN[n] || `${n} times`} removed`;
const article = w => (/^(?:[aeiou]|8|11(?!\d)|18(?!\d))/i.test(w) ? 'an' : 'a');

/** Blutsverwandtschaft auf Englisch, klein geschrieben (Großschreibung am Anfang macht der Aufrufer). */
function enBlood(up, down, b, half = false) {
  if (!up && !down) return t('Dieselbe Person');
  if (!up) return down === 1 ? g3(b, 'son', 'daughter', 'child') : greats(down - 2, g3(b, 'grandson', 'granddaughter', 'grandchild'));
  if (!down) return up === 1 ? g3(b, 'father', 'mother', 'parent') : greats(up - 2, g3(b, 'grandfather', 'grandmother', 'grandparent'));
  if (up === 1 && down === 1) return enHalf(half, g3(b, 'brother', 'sister', 'sibling'));
  if (up === 1) return enHalf(half, mf(b, g => { const w = g === 'M' ? 'nephew' : 'niece'; return down === 2 ? w : greats(down - 3, 'grand' + w); }));
  if (down === 1) return enHalf(half, mf(b, g => greats(up - 2, g === 'M' ? 'uncle' : 'aunt')));
  const degree = Math.min(up, down) - 1, removed = Math.abs(up - down);
  return `${half ? 'half ' : ''}${ORD_EN[degree] || nth(degree)} cousin${removed ? ' ' + removedEn(removed) : ''}`;
}

function enPartner(p, fam) {
  const rt = fam?.rel_type, ex = rt === 'divorced' ? 'ex-' : '';
  if (rt === 'partner' || rt === 'unknown') return ex + 'partner';
  if (rt === 'engaged') return g3(p, 'fiancé', 'fiancée', 'fiancé(e)');
  return ex + g3(p, 'husband', 'wife', 'spouse');
}

/** Nicht leibliche Eltern/Kinder/Geschwister: adoptive father, adopted son, foster daughter, stepbrother. */
function enPre(rel, role, p) {
  const base = role === 'parent' ? g3(p, 'father', 'mother', 'parent') : role === 'child' ? g3(p, 'son', 'daughter', 'child') : g3(p, 'brother', 'sister', 'sibling');
  if (St.isBloodRel(rel)) return base;
  if (rel === 'adopted') return (role === 'child' ? 'adopted ' : 'adoptive ') + base;
  if (rel === 'foster') return 'foster ' + base;
  return 'step' + base;
}

const EN = {
  partner: (b, fam) => cap(enPartner(b, fam)),
  parentRow: (b, rel) => cap(enPre(rel, 'parent', b)),
  childRow: (b, rel) => cap(enPre(rel, 'child', b)),
  sibRow: (b, rel) => cap(enPre(rel, 'sibling', b)),
  stepParent: b => cap(enPre('step', 'parent', b)),
  stepSibling: b => cap(enPre('step', 'sibling', b)),
  stepChild: b => cap(enPre('step', 'child', b)),
  blood: x => cap(enBlood(x.up, x.down, x.b, x.half)),
  viaPartner(r, s, sFam, b) {
    if (r.up === 1 && r.down === 0) return cap(g3(b, 'father-in-law', 'mother-in-law', 'parent-in-law'));
    if (r.up === 2 && r.down === 0) return cap(g3(b, 'grandfather-in-law', 'grandmother-in-law', 'grandparent-in-law'));
    if (r.up === 1 && r.down === 1) return cap(g3(b, 'brother-in-law', 'sister-in-law', 'sibling-in-law'));
    if (r.up === 0) return cap('step-' + enBlood(0, r.down, b)); // Enkel des Partners → step-grandson
    return cap(`${enPartner(s, sFam)}’s ${enBlood(r.up, r.down, b, r.half)}`); // wife’s second cousin
  },
  partnerOfRel(r, tp, f, b) {
    if (r.up === 0 && r.down === 1) return cap(g3(b, 'son-in-law', 'daughter-in-law', 'child-in-law'));
    if (r.up === 0 && r.down === 2) return cap(g3(b, 'grandson-in-law', 'granddaughter-in-law', 'grandchild-in-law'));
    if (r.up === 1 && r.down === 1) return cap(g3(b, 'brother-in-law', 'sister-in-law', 'sibling-in-law'));
    if (r.up === 2 && r.down === 1) return cap(g3(b, 'uncle by marriage', 'aunt by marriage', 'uncle/aunt by marriage'));
    if (r.down === 0) return cap('step-' + enBlood(r.up, 0, b)); // Partner eines Großelternteils → step-grandmother
    const rel = enBlood(r.up, r.down, tp, r.half);
    // „first cousin’s wife“, „nephew’s husband“; lange bzw. offene Bezeichnungen lesen sich mit „of“ besser:
    // „wife of a second cousin once removed“, „husband of a nephew/niece“
    if (/removed|\//.test(rel)) return cap(`${enPartner(b, f)} of ${article(rel)} ${rel}`);
    return cap(`${rel}’s ${enPartner(b, f)}`);
  },
  // Ohne eigenes englisches Wort, aber üblich umschrieben (die türkischen Wörter siehe TR.distant)
  distant(x, a, b) {
    if (x.type === 'coParent') return cap(`${g3(x.child, 'son', 'daughter', 'child')}’s ${g3(b, 'father-in-law', 'mother-in-law', 'parent-in-law')}`);
    const via = `${enPartner(x.s, x.sFam)}’s ${g3(x.u, 'brother', 'sister', 'sibling')}’s ${enPartner(b, x.uFam)}`;
    return `${cap(g3(b, 'brother-in-law', 'sister-in-law', 'sibling-in-law'))} (${via})`; // Brother-in-law (wife’s sister’s husband)
  },
  edgeParent: (slot, rel) => cap(enPre(rel, 'parent', { gender: slot })),
  edgeChild: (c, rel) => cap(enPre(rel, 'child', c)),
};

// =====================================================================================================================
// Türkisch: Familienseite (amca/dayı, hala/teyze, babaanne/anneanne), Alter (ağabey/abla), Besitzketten
// („babanın amcası“, „amca oğlunun kızı“, „eşin teyze kızı“) und angeheiratete Wörter (yenge, enişte, kayınbirader …).
// Interne Wörter klein; capTr() schreibt am Ende groß (İ für i).
// =====================================================================================================================

const SIDE_NOTE = { M: 'baba tarafı', F: 'anne tarafı' }; // Zusätze stehen am Ende in einer Klammer
const sideOf = p => (p?.gender === 'M' || p?.gender === 'F' ? p.gender : null);
const trParent = p => g3(p, 'baba', 'anne', 'ebeveyn');
const trChild = p => g3(p, 'oğul', 'kız', 'çocuk');
const trChildOf = p => g3(p, 'oğlu', 'kızı', 'çocuğu'); // in Komposita: „amca oğlu“, „teyze kızı“
const ORD_TR = ['', 'birinci', 'ikinci', 'üçüncü', 'dördüncü', 'beşinci', 'altıncı', 'yedinci', 'sekizinci', 'dokuzuncu', 'onuncu']; // i18n-ignore (türkische Ordnungszahlen)
const halfTag = p => (p?.gender === 'M' ? 'baba bir' : p?.gender === 'F' ? 'anne bir' : 'yarım');

/** Großelternteil; side = Geschlecht des Elternteils von A, über den die Linie läuft → {w, note}. */
function trGrand(side, p) {
  if (p?.gender === 'F') return { w: side === 'M' ? 'babaanne' : side === 'F' ? 'anneanne' : 'büyükanne', note: '' }; // i18n-ignore (türkische Benennung)
  return { w: p?.gender === 'M' ? 'dede' : 'büyük ebeveyn', note: SIDE_NOTE[side] || '' }; // i18n-ignore (türkische Benennung)
}

/** Vorfahr k Generationen über A (ups = [P1 … Pk]) → {words, note}: „babaanne“, „babaannenin annesi“, „dedenin dedesi“. */
function trAnc(ups, k) {
  if (k === 1) return { words: [trParent(ups[0])], note: '' };
  const known = ups.slice(0, k - 1).every(Boolean);
  if (k === 2 || (known && k <= 4)) {
    const g = trGrand(sideOf(ups[0]), ups[1]);
    if (k === 2) return { words: [g.w], note: g.note };
    return { words: [g.w, k === 3 ? trParent(ups[2]) : trGrand(sideOf(ups[2]), ups[3]).w], note: g.note };
  }
  return { words: [`${k}. kuşaktan ${g3(ups[k - 1], 'dede', 'nine', 'ata')}`], note: (known && SIDE_NOTE[sideOf(ups[0])]) || '' }; // i18n-ignore (türkische Benennung)
}

/** Nachkomme k Generationen unter A: oğul/kız, torun, „torunun kızı“, „torunun torunu“, „5. kuşaktan torun“. */
function trDesc(k, b) {
  if (k === 1) return [trChild(b)];
  if (k === 2) return ['torun'];
  if (k === 3) return ['torun', trChild(b)];
  if (k === 4) return ['torun', 'torun'];
  return [`${k}. kuşaktan torun`]; // i18n-ignore (türkische Benennung)
}

/** Geschwister nach Alter: ağabey/abla (älter), erkek/kız kardeş (jünger oder unbekannt). */
function trSib(a, b) {
  if (olderThan(b, a) === true && sideOf(b)) return g3(b, 'ağabey', 'abla', 'kardeş'); // i18n-ignore (türkische Benennung)
  return g3(b, 'erkek kardeş', 'kız kardeş', 'kardeş');
}

/** Bruder/Schwester eines Elternteils; side = Geschlecht dieses Elternteils → Wörterliste für trChain. */
function trUncle(side, p) {
  const g = p?.gender;
  if (side === 'M') return g === 'M' ? ['amca'] : g === 'F' ? ['hala'] : ['baba', 'kardeş'];
  if (side === 'F') return g === 'M' ? ['dayı'] : g === 'F' ? ['teyze'] : ['anne', 'kardeş'];
  return g === 'M' ? ['amca/dayı'] : g === 'F' ? ['hala/teyze'] : ['ebeveyn', 'kardeş'];
}

/** Blutsverwandtschaft als Bausteine: {words (Besitzkette), notes, ups, downs}. */
function trBloodParts(x) {
  const { up, down, b } = x;
  const L = lines(x);
  const { ups, downs } = L;
  let words, note = '';
  if (!up) words = trDesc(down, b);
  else if (!down) ({ words, note } = trAnc(ups, up));
  else if (up === 1 && down === 1) words = [trSib(x.a, b)];
  else if (up === 1) words = down === 2 ? [g3(b, 'erkek yeğen', 'kız yeğen', 'yeğen')] : ['yeğen', ...trDesc(down - 2, b)];
  else if (down === 1) {
    const pre = up > 2 ? trAnc(ups, up - 2) : { words: [], note: '' };
    words = [...pre.words, ...trUncle(sideOf(ups[up - 2]), b)];
    note = pre.note;
  } else {
    // Cousins: gleiche Generation („amca oğlu“, „ikinci dereceden kuzen“), sonst über Vorfahr bzw. Nachkommen beschrieben
    const degree = Math.min(up, down) - 1, r = up - down;
    const pre = r > 0 ? trAnc(ups, r) : { words: [], note: '' };
    let core = `${ORD_TR[degree] || degree + '.'} dereceden kuzen`;
    if (degree === 1) {
      const u = trUncle(sideOf(ups[up - 2]), downs[0]);
      core = u.length === 1 && !u[0].includes('/') ? `${u[0]} ${trChildOf(downs[1])}` : 'kuzen';
    }
    words = [...pre.words, core, ...(r < 0 ? trDesc(-r, b) : [])];
    note = r > 0 ? pre.note : degree > 1 ? SIDE_NOTE[sideOf(ups[0])] || '' : '';
  }
  const notes = note ? [note] : [];
  if (x.half) {
    const tag = halfTag(St.person(x.lca?.length === 1 ? x.lca[0] : null));
    if (up === 1 && down === 1) words = [`${tag} ${words[0]}`];
    else notes.push(tag);
  }
  return { words, notes, ...L };
}

/** Besitzkette plus Zusätze in einer Klammer: „Dede (baba tarafı)“, „İkinci dereceden kuzen (anne tarafı, baba bir)“. */
const trLabel = (words, notes = []) => { const n = notes.filter(Boolean); return capTr(trChain(...words) + (n.length ? ` (${n.join(', ')})` : '')); };

function trPartner(p, fam) {
  const rt = fam?.rel_type;
  if (rt === 'divorced') return 'eski eş';
  if (rt === 'partner' || rt === 'unknown') return 'partner';
  if (rt === 'engaged') return 'nişanlı';
  return 'eş';
}

/** Nicht leibliche Eltern/Kinder/Geschwister: üvey baba, evlat edinen anne, evlatlık kız, koruyucu aile çocuğu. */
function trPre(rel, role, p, a = null) {
  if (role === 'parent') {
    const w = trParent(p);
    return St.isBloodRel(rel) ? w : rel === 'adopted' ? `evlat edinen ${w}` : rel === 'foster' ? `koruyucu ${w}` : `üvey ${w}`; // i18n-ignore (türkische Benennung)
  }
  if (role === 'child') {
    if (St.isBloodRel(rel)) return trChild(p);
    if (rel === 'adopted') return g3(p, 'evlatlık oğul', 'evlatlık kız', 'evlatlık');
    if (rel === 'foster') return 'koruyucu aile çocuğu';
    return `üvey ${trChild(p)}`; // i18n-ignore (türkische Benennung)
  }
  if (rel === 'adopted') return `${trSib(a, p)} (evlat edinme yoluyla)`;
  if (rel === 'foster') return `${trSib(a, p)} (koruyucu aile)`;
  return `üvey ${g3(p, 'erkek kardeş', 'kız kardeş', 'kardeş')}`; // i18n-ignore (türkische Benennung)
}

const TR = {
  partner: (b, fam) => capTr(trPartner(b, fam)),
  parentRow: (b, rel) => capTr(trPre(rel, 'parent', b)),
  childRow: (b, rel) => capTr(trPre(rel, 'child', b)),
  sibRow: (b, rel, a) => capTr(trPre(rel, 'sibling', b, a)),
  stepParent: b => capTr(trPre('step', 'parent', b)),
  stepSibling: b => capTr(trPre('step', 'sibling', b)),
  stepChild: b => capTr(trPre('step', 'child', b)),
  blood: x => { if (!x.up && !x.down) return t('Dieselbe Person'); const p = trBloodParts(x); return trLabel(p.words, p.notes); },
  viaPartner(r, s, sFam, b) {
    const sw = trPartner(s, sFam);
    if (r.up === 1 && r.down === 0) return b.gender === 'M' ? 'Kayınpeder' : b.gender === 'F' ? 'Kayınvalide' : trLabel([sw, 'ebeveyn']);
    if (r.up === 1 && r.down === 1) {
      // Geschwister der Ehefrau: kayınbirader/baldız; Geschwister des Ehemanns: kayınbirader/görümce
      if (b.gender === 'M' && sideOf(s)) return 'Kayınbirader';
      if (b.gender === 'F' && s.gender === 'F') return 'Baldız';
      if (b.gender === 'F' && s.gender === 'M') return 'Görümce'; // i18n-ignore (türkische Benennung)
      return trLabel([sw, trSib(s, b)]);
    }
    // Nachkomme des Partners: „üvey torun“, „üvey torunun kızı“, „5. kuşaktan üvey torun“
    if (r.up === 0) { const w = trDesc(r.down, b); w[0] = w[0].replace(/^(\d+\. kuşaktan )?/, '$1üvey '); return trLabel(w); } // i18n-ignore (türkische Benennung)
    const p = trBloodParts({ ...r, from: s.id, a: s, b });
    return trLabel([sw, ...p.words], p.notes); // eşin teyze kızı, eşin babasının amcası
  },
  partnerOfRel(r, tp, f, b, a) {
    const bw = trPartner(b, f);
    const p = trBloodParts({ ...r, from: a.id, a, b: tp });
    if (r.up === 0 && r.down === 1 && sideOf(b)) return b.gender === 'F' ? 'Gelin' : 'Damat';
    // Ehefrau von Bruder/Onkel → yenge, Ehemann von Schwester/Tante → enişte
    if ((r.up === 1 || r.up === 2) && r.down === 1) {
      if (tp.gender === 'M' && b.gender === 'F') return 'Yenge';
      if (tp.gender === 'F' && b.gender === 'M') return 'Enişte';
    }
    if (r.up === 2 && r.down === 0) { const g = trGrand(sideOf(p.ups[0]), b); return trLabel([`üvey ${g.w}`], [g.note]); } // i18n-ignore (türkische Benennung)
    return trLabel([...p.words, bw], p.notes); // kuzenin eşi, babaannenin babasının eşi
  },
  // Wörter für entfernte Schwägerschaft (Wege siehe distantParts): bacanak = Männer zweier Schwestern, elti = Frauen
  // zweier Brüder, dünür = Eltern zweier Eheleute; Ehepartner eines Geschwisters des eigenen Partners: „Yenge
  // (kayınbiraderin eşi)“, „Enişte (görümcenin eşi)“, sonst „Baldızın eşi“ …
  distant(x, a, b) {
    if (x.type === 'coParent') return 'Dünür'; // i18n-ignore (türkische Benennung)
    const { s, u } = x;
    if (a.gender === 'M' && b.gender === 'M' && s.gender === 'F' && u.gender === 'F') return 'Bacanak';
    if (a.gender === 'F' && b.gender === 'F' && s.gender === 'M' && u.gender === 'M') return 'Elti';
    const sib = u.gender === 'M' ? 'kayınbiraderin' : u.gender !== 'F' ? '' : s.gender === 'M' ? 'görümcenin' : s.gender === 'F' ? 'baldızın' : ''; // i18n-ignore (türkische Benennung)
    if (!sib) return null;
    if (u.gender === 'M' && b.gender === 'F') return `Yenge (${sib} eşi)`;
    if (u.gender === 'F' && b.gender === 'M') return `Enişte (${sib} eşi)`;
    return capTr(`${sib} eşi`);
  },
  edgeParent: (slot, rel) => capTr(trPre(rel, 'parent', { gender: slot })),
  edgeChild: (c, rel) => capTr(trPre(rel, 'child', c)),
};

const NAMERS = { de: DE, en: EN, tr: TR };

/**
 * Entfernte Schwägerschaft, für die es (außer im Deutschen) übliche Wörter gibt – sprachneutral ermittelt, benannt wird
 * im Namensgeber (distant):
 *  {type: 'sibSpouse', s, sFam, u, uFam} – B ist Partner von u, u ist Geschwister von s, s ist Partner von A
 *  {type: 'coParent', child, inlaw}      – ein Kind von A (child) ist Partner eines Kindes von B (inlaw)
 */
function distantParts(a, b) {
  for (const { partner: s, family: sFam } of St.partnerFamilies(a.id)) {
    if (!s) continue;
    for (const { partner: u, family: uFam } of St.partnerFamilies(b.id)) {
      if (!u || u.id === s.id) continue;
      const r = bloodRelation(s.id, u.id);
      if (r && r.up === 1 && r.down === 1) return { type: 'sibSpouse', s, sFam, u, uFam };
    }
  }
  // Dünür: B ist Elternteil (leiblich oder adoptiv) des Partners eines Kindes von A
  const childOf = (cid, pid) => St.parentFamilies(cid).some(pf => counts(pf, true) && (pf.family.man_id === pid || pf.family.woman_id === pid));
  for (const { family } of St.partnerFamilies(b.id)) {
    for (const row of St.S.kids.get(family.id) || []) {
      if (!counts({ rel: row.relation }, true)) continue;
      const own = St.partnerFamilies(row.child_id).find(({ partner: u }) => u && childOf(u.id, a.id));
      if (own) return { type: 'coParent', child: own.partner, inlaw: St.person(row.child_id) };
    }
  }
  return null;
}
const namer = () => NAMERS[getLang()] || DE;

// =====================================================================================================================
// Berechnung (eine für alle Sprachen)
// =====================================================================================================================

/**
 * Bezeichnung für Blutsverwandtschaft von B aus Sicht von A in der Sprache der Oberfläche.
 * from = ID von A (optional): nötig für Wörter, die die Familienseite kennen (türkisch babaanne/anneanne, amca/dayı).
 */
export function bloodName(up, down, b, half = false, { from = null } = {}) {
  let lca = null;
  if (from && b) {
    if (down === 0) lca = [b.id];
    else { const br = bloodRelation(from, b.id); if (br && br.up === up && br.down === down) lca = br.lca; }
  }
  return namer().blood({ up, down, half, b, a: from ? St.person(from) : null, from: lca ? from : null, lca });
}

/** Eltern einer Person: Map Eltern-ID → 'natural' oder Art der nicht leiblichen Elternschaft (leiblich geht vor). */
function parentMap(id) {
  const m = new Map();
  for (const pf of St.parentFamilies(id)) {
    for (const par of [pf.family.man_id, pf.family.woman_id]) {
      if (!par) continue;
      if (St.isBloodRel(pf.rel)) m.set(par, 'natural');
      else if (!m.has(par)) m.set(par, pf.rel);
    }
  }
  return m;
}

/**
 * Beziehung von B aus Sicht von A; label in der Sprache der Oberfläche.
 * Rückgabe: {label, kind: 'self'|'spouse'|'blood'|'step'|'inlaw'|'adoptive'|'path'|'none', up?, down?, lca?, half?, via?}
 * Bei kind 'path' sagt named, ob die Sprache dafür ein Wort hat (label) oder nur „Entfernt verbunden“ bleibt.
 */
export function relationship(aId, bId) {
  const a = St.person(aId), b = St.person(bId);
  if (!a || !b) return { label: '', kind: 'none' };
  const L = namer();
  if (aId === bId) return { label: t('Dieselbe Person'), kind: 'self' };

  const famAB = St.partnerFamilies(aId).find(x => x.partner?.id === bId);
  if (famAB) return { label: L.partner(b, famAB.family), kind: 'spouse', family: famAB.family.id };

  // Adoptiv-, Pflege- und Stiefeltern bzw. -kinder über die Kind-Zeile (leibliche Elternschaft geht vor)
  const pa = parentMap(aId), pb = parentMap(bId);
  const relB = pa.get(bId), relA = pb.get(aId);
  if (relB && relB !== 'natural') return { label: L.parentRow(b, relB), kind: 'step', rel: relB };
  if (relA && relA !== 'natural') return { label: L.childRow(b, relA), kind: 'step', rel: relA };

  const br = bloodRelation(aId, bId);
  if (br) return { label: L.blood({ ...br, a, b, from: aId }), kind: 'blood', ...br };

  // Gemeinsamer Elternteil ohne Blutsverwandtschaft (mind. eine Seite adoptiert, Pflege- oder Stiefkind)
  for (const [par, r1] of pa) {
    const r2 = pb.get(par);
    if (!r2) continue;
    const rel = ['step', 'foster', 'adopted'].find(x => x === r1 || x === r2) || (r1 !== 'natural' ? r1 : r2);
    return { label: L.sibRow(b, rel, a), kind: 'step', via: par, rel };
  }
  // Stiefeltern (Partner eines Elternteils) und Stiefgeschwister (Kinder eines Stiefelternteils)
  for (const par of pa.keys()) {
    for (const { partner: s } of St.partnerFamilies(par)) {
      if (!s || pa.has(s.id)) continue;
      if (s.id === bId) return { label: L.stepParent(b), kind: 'step', via: par };
      if (pb.has(s.id)) return { label: L.stepSibling(b), kind: 'step', via: s.id };
    }
  }
  for (const par of pb.keys()) {
    if (St.partnerFamilies(par).some(x => x.partner?.id === aId)) {
      return { label: L.stepChild(b), kind: 'step', via: par };
    }
  }

  // Angeheiratet über Partner von A
  for (const { partner: s, family: sFam } of St.partnerFamilies(aId)) {
    if (!s) continue;
    const r = bloodRelation(s.id, bId);
    if (!r) continue;
    const kind = r.up === 0 ? 'step' : 'inlaw'; // Enkel des Partners → Stiefenkel
    return { label: L.viaPartner(r, s, sFam, b), kind, via: s.id, ...r };
  }
  // B ist Partner eines Blutsverwandten von A
  for (const { partner: tp, family: f } of St.partnerFamilies(bId)) {
    if (!tp) continue;
    const r = bloodRelation(aId, tp.id);
    if (!r) continue;
    const kind = r.down === 0 ? 'step' : 'inlaw'; // Partner eines Großelternteils → Stiefgroßmutter
    return { label: L.partnerOfRel(r, tp, f, b, a), kind, via: tp.id, ...r };
  }

  // Adoptivfamilie: rechtlich verwandt, aber nicht leiblich (z. B. Großeltern eines adoptierten Kindes)
  const ad = bloodRelation(aId, bId, { adoptive: true });
  if (ad) {
    const label = L.blood({ ...ad, a, b, from: aId, adoptive: true });
    return { label: t('{label} (Adoptivfamilie)', { label }), kind: 'adoptive', ...ad };
  }

  const path = relationshipPath(aId, bId);
  if (path) {
    const n = path.length - 1;
    const x = L.distant ? distantParts(a, b) : null;
    const name = x ? L.distant(x, a, b) : null;
    // named = es gibt ein Wort (Bacanak, Dünür, „Brother-in-law (…)“); Deutsch bleibt bei „Entfernt verbunden“
    return { label: name || tn(n, 'Entfernt verbunden ({n} Schritt)', 'Entfernt verbunden ({n} Schritte)'), kind: 'path', path, named: !!name };
  }
  return { label: t('Nicht verwandt'), kind: 'none' };
}

let meCache = { key: '', map: new Map() };
/**
 * „Wer ist das für mich?“ für Karten und Trefferlisten: Verwandtschaft zu „Das bin ich“, ohne eigene Person im Stammbaum
 * zur Startperson. Rückgabe {label, title} oder null (ich selbst, nicht verwandt, nur entfernt verbunden).
 * Zwischengespeichert je Datenstand, Sprache und Bezugsperson.
 */
export function relationToMe(pid) {
  const me = St.person(St.S.me?.user?.person_id) || St.startPerson();
  if (!me || !St.person(pid)) return null;
  const key = `${St.S.version}|${getLang()}|${me.id}`;
  if (meCache.key !== key) meCache = { key, map: new Map() };
  if (!meCache.map.has(pid)) {
    const r = relationship(me.id, pid);
    const known = r.kind !== 'self' && r.kind !== 'none' && (r.kind !== 'path' || r.named);
    meCache.map.set(pid, known ? { label: r.label, title: t('Verwandtschaft mit {name}', { name: St.fullName(me) }) } : null);
  }
  return meCache.map.get(pid);
}

/**
 * Kürzester Weg über Eltern-, Kind- und Partnerkanten.
 * Rückgabe: [{id, edge, dir, rel}] – edge beschreibt die Beziehung zur vorherigen Person ("Vater", "Tochter", "Ehefrau" …)
 * in der Sprache der Oberfläche; dir = 'up' (Elternteil), 'down' (Kind) oder 'partner'; rel = Art der Kindschaft
 * ('natural', 'adopted', 'foster', 'step' …, bei Partnern leer). Für Logik dir/rel benutzen, nie den Text.
 */
export function relationshipPath(aId, bId, maxSteps = 60) {
  if (!St.person(aId) || !St.person(bId)) return null;
  const prev = new Map([[aId, null]]);
  let frontier = [aId];
  for (let step = 0; frontier.length && step < maxSteps; step++) {
    const next = [];
    for (const id of frontier) {
      for (const [nid, e] of neighbours(id)) {
        if (prev.has(nid)) continue;
        prev.set(nid, { from: id, e });
        if (nid === bId) {
          const L = namer();
          const out = [];
          let cur = bId;
          while (cur) {
            const pv = prev.get(cur);
            const x = pv?.e;
            out.unshift({ id: cur, edge: x ? edgeLabel(L, x) : '', dir: x?.dir || '', rel: x?.rel || '' });
            cur = pv?.from || null;
          }
          return out;
        }
        next.push(nid);
      }
    }
    frontier = next;
  }
  return null;
}

/** Kanten ohne Text (beschriftet wird erst der gefundene Weg). */
function neighbours(id) {
  const out = [];
  for (const pf of St.parentFamilies(id)) {
    const rel = pf.rel || 'natural';
    if (pf.father) out.push([pf.father.id, { dir: 'up', slot: 'M', rel }]);
    if (pf.mother) out.push([pf.mother.id, { dir: 'up', slot: 'F', rel }]);
  }
  for (const { family, partner } of St.partnerFamilies(id)) {
    if (partner) out.push([partner.id, { dir: 'partner', person: partner, family }]);
    for (const row of St.S.kids.get(family.id) || []) {
      const c = St.person(row.child_id);
      if (c) out.push([c.id, { dir: 'down', person: c, rel: row.relation || 'natural' }]);
    }
  }
  return out;
}

function edgeLabel(L, e) {
  if (e.dir === 'up') return L.edgeParent(e.slot, e.rel);
  if (e.dir === 'partner') return L.partner(e.person, e.family);
  return L.edgeChild(e.person, e.rel);
}

/** Alle mit A verbundenen Personen samt Bezeichnung (für den Verwandtschaftsbericht). */
export function allRelatives(aId, { includeInlaws = true } = {}) {
  const out = [];
  for (const p of St.S.data.persons) {
    if (p.id === aId) continue;
    const r = relationship(aId, p.id);
    if (r.kind === 'none' || r.kind === 'path' || (!includeInlaws && r.kind !== 'blood')) continue;
    out.push({ person: p, ...r });
  }
  return out;
}
