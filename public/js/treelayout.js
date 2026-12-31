// Gemeinsames Baum-Layout für den interaktiven Baum und die Diagramme.
// Kompaktes "Tidy-Tree"-Verfahren (Konturvergleich je Generation à la Reingold-Tilford):
// Teilbäume überlappen nie, werden aber so eng wie möglich aneinandergeschoben.
// Zusätzlich: Pan-/Zoom-Steuerung und Pfad-Helfer für abgerundete Verbindungslinien.
import * as St from './store.js';

const MAX_UNITS = 4000; // Schutz vor riesigen Nachkommenbäumen

// ---------- Auf- und Zuklappen (nur interaktiver Baum) ----------

const NONE = new Set();
/** Ohne eigene Wünsche (Diagramme): alle Zweige enden bei der gewählten Generation, keine Geschwister. */
const NO_FOLD = { openUp: NONE, closedUp: NONE, openDown: NONE, closedDown: NONE, sibs: NONE };
const stopsUp = (id, gen, maxGen, F) => F.closedUp.has(id) || (gen >= maxGen && !F.openUp.has(id));
const stopsDown = (id, gen, maxGen, F) => F.closedDown.has(id) || (gen >= maxGen && !F.openDown.has(id));

/**
 * Geschwister neben die Karte der Person stellen (u.side: -1 = links, 1 = rechts – die andere Seite gehört dem
 * Ehepartner). lo/hi = belegte Breite um die Person. via = über wen der gezeigten Elternfamilie sie verwandt sind:
 * 'both', nur 'man' bzw. 'woman' (Halbgeschwister) oder 'other' (andere Elternfamilie, z. B. Adoptivgeschwister).
 * Von der Person nach außen: Vollgeschwister, Halbgeschwister über den näheren, dann über den ferneren Elternteil –
 * in dieser Folge laufen ihre Linien nicht ineinander. Links wie rechts stehen die Älteren jeweils weiter links.
 */
function placeSiblings(u, G, lo = -G.B / 2, hi = G.B / 2) {
  const sibs = St.siblingsOf(u.id);
  u.sibs = sibs.length;
  if (!sibs.length || !G.fold.sibs.has(u.id)) return;
  const f = St.parentFamilies(u.id)[0]?.family;
  const ids = list => new Set(list.map(p => p.id));
  const own = ids(f ? St.childrenOfFamily(f.id) : []);
  const man = ids(f?.man_id ? St.childrenOfPerson(f.man_id) : []), woman = ids(f?.woman_id ? St.childrenOfPerson(f.woman_id) : []);
  const viaOf = id => (own.has(id) || (man.has(id) && woman.has(id)) ? 'both' : man.has(id) ? 'man' : woman.has(id) ? 'woman' : 'other');
  const rank = u.side < 0 ? ['both', 'man', 'woman', 'other'] : ['both', 'woman', 'man', 'other'];
  const list = sibs.map((s, i) => ({ id: s.person.id, half: s.half, via: viaOf(s.person.id), i }))
    .sort((a, b) => rank.indexOf(a.via) - rank.indexOf(b.via) || (b.i - a.i) * -u.side);
  // steht ein Partner dazwischen, etwas mehr Abstand
  const edge = u.side < 0 ? lo : hi, gap = Math.abs(edge) > G.B / 2 ? G.far : G.sib;
  list.forEach((s, k) => u.cards.push({ id: s.id, off: edge + u.side * (gap + G.B / 2 + k * (G.B + G.sib)), role: 'sib', via: s.via, half: s.half }));
}

// ---------- Datenstruktur aufbauen ----------

/** Vorfahren-Einheit: eine Karte (dazu auf Wunsch die Geschwister); "Kinder" im Layout sind Vater und Mutter. */
function ancUnit(id, gen, maxGen, onPath, G, side = -1, key = 'a') {
  const u = { id, gen, key, side, kind: 'anc', cards: [{ id, off: 0, role: gen ? 'anc' : 'root' }], kids: [], kidFam: [], kidGap: G.couple, dropMid: 0 };
  const pf = St.parentFamilies(id)[0];
  if (pf) {
    const ids = [pf.family.man_id, pf.family.woman_id].filter(x => x && St.person(x));
    if (ids.length) {
      if (stopsUp(id, gen, maxGen, G.fold)) u.moreUp = true;
      else {
        onPath.add(id);
        u.family = pf.family;
        for (const x of ids) {
          if (onPath.has(x)) continue; // Zyklus in den Daten
          u.kids.push(ancUnit(x, gen + 1, maxGen, onPath, G, x === pf.family.man_id ? -1 : 1, `${key}/${x}`));
          u.kidFam.push(0);
        }
        onPath.delete(id);
      }
    }
  }
  if (gen && G.fold !== NO_FOLD) placeSiblings(u, G); // Hauptperson: erst neben ihren Partnern (layoutTree)
  bounds(u, G);
  return u;
}

/** Nachkommen-Einheit: Person + Partner nebeneinander, Kinder je Familie darunter. */
function descUnit(id, gen, maxGen, ctx, G, withPartners, key = 'd') {
  const p = St.person(id);
  const u = { id, gen, key, kind: 'desc', cards: [], kids: [], kidFam: [], kidGap: G.sib, drops: [], dropMid: 0 };
  ctx.count++;
  const dup = ctx.seen.has(id);
  ctx.seen.add(id);
  if (dup) {
    u.cards.push({ id, off: 0, role: gen ? 'desc' : 'root', dup: true });
    bounds(u, G);
    return u;
  }
  const fams = St.partnerFamilies(id);
  // Partner (eindeutig) in Kartenreihenfolge bringen
  const partners = [];
  if (withPartners) for (const f of fams) if (f.partner && !partners.some(x => x.id === f.partner.id)) partners.push(f.partner);
  let order;
  if (partners.length === 0) order = [p];
  else if (partners.length === 1) order = (p?.gender === 'F' && partners[0].gender === 'M') ? [partners[0], p] : [p, partners[0]];
  else order = [partners[0], p, ...partners.slice(1)];
  const offs = [];
  let x = 0;
  for (let i = 0; i < order.length; i++) { offs.push(x + G.B / 2); x += G.B + G.couple; }
  const selfIdx = order.indexOf(p);
  const shift = offs[selfIdx];
  order.forEach((q, i) => u.cards.push({ id: q.id, off: offs[i] - shift, role: q === p ? (gen ? 'desc' : 'root') : 'partner', divorced: false }));
  for (const c of u.cards) {
    if (c.role !== 'partner') continue;
    const f = fams.find(ff => ff.partner?.id === c.id);
    c.divorced = f?.family.rel_type === 'divorced';
    c.family = f?.family.id;
  }

  // Familien mit Kindern → Abgangspunkte
  const famList = [];
  for (const f of fams) {
    const kids = St.childrenOfFamily(f.family.id);
    if (!kids.length) continue;
    let drop;
    const pi = f.partner ? u.cards.findIndex(c => c.role === 'partner' && c.id === f.partner.id) : -1;
    if (pi < 0) drop = { off: 0, type: 'edge' };
    else if (Math.abs(pi - selfIdx) === 1) drop = { off: (u.cards[pi].off + 0) / 2, type: 'link' };
    else drop = { off: u.cards[pi].off, type: 'edge' };
    famList.push({ fam: f.family, kids, drop });
  }
  famList.sort((a, b) => a.drop.off - b.drop.off);
  const stop = stopsDown(id, gen, maxGen, G.fold) || ctx.count > MAX_UNITS;
  let more = 0;
  famList.forEach((fl, fi) => {
    u.drops.push(fl.drop);
    if (stop) { more += fl.kids.length; return; }
    for (const k of fl.kids) {
      if (k.id === id) continue;
      u.kids.push(descUnit(k.id, gen + 1, maxGen, ctx, G, true, `${key}/${k.id}`));
      u.kidFam.push(fi);
    }
  });
  if (more) u.moreDown = more;
  if (u.kids.length) {
    const used = [...new Set(u.kidFam)].map(i => u.drops[i].off);
    u.dropMid = (Math.min(...used) + Math.max(...used)) / 2;
  }
  bounds(u, G);
  return u;
}

function bounds(u, G) {
  u.lo = Math.min(...u.cards.map(c => c.off - G.B / 2));
  u.hi = Math.max(...u.cards.map(c => c.off + G.B / 2));
}

// ---------- Tidy-Layout ----------

/** Liefert die Kontur [[links, rechts], …] je Tiefe relativ zum Anker der Einheit und setzt kid.dx. */
function tidy(u, G) {
  const own = [[u.lo, u.hi]];
  const n = u.kids.length;
  if (!n) return own;
  const cs = u.kids.map(k => tidy(k, G));
  const pos = new Array(n);
  const acc = [];
  for (let i = 0; i < n; i++) {
    const c = cs[i];
    let p = 0;
    if (i > 0) {
      p = -Infinity;
      const m = Math.min(acc.length, c.length);
      for (let d = 0; d < m; d++) {
        const gap = d === 0 ? (u.kidFam[i] === u.kidFam[i - 1] ? u.kidGap : G.far) : G.far;
        p = Math.max(p, acc[d] - c[d][0] + gap);
      }
      if (!Number.isFinite(p)) p = 0;
    }
    pos[i] = p;
    for (let d = 0; d < c.length; d++) acc[d] = Math.max(acc[d] ?? -Infinity, p + c[d][1]);
  }
  // Kleine Teilbäume zwischen großen gleichmäßig verteilen (vereinfachtes Apportioning)
  spread(pos, cs, u, G);
  const A = familyAnchor((pos[0] + pos[n - 1]) / 2 - u.dropMid, pos, u, G);
  const out = own;
  for (let i = 0; i < n; i++) {
    const dx = pos[i] - A;
    u.kids[i].dx = dx;
    const c = cs[i];
    for (let d = 0; d < c.length; d++) {
      const o = out[d + 1];
      if (o) { o[0] = Math.min(o[0], c[d][0] + dx); o[1] = Math.max(o[1], c[d][1] + dx); }
      else out[d + 1] = [c[d][0] + dx, c[d][1] + dx];
    }
  }
  return out;
}

/**
 * Mehrere Partnerfamilien: Kindergruppe so verschieben, dass keine Familie mit ihren Kindern unter den
 * Abgang einer anderen Familie ragt (sonst laufen die Kinderbusse ineinander und Kinder wirken falsch
 * zugeordnet). Ist das nicht für alle Familien gleichzeitig möglich, bleibt die Mitte (A) – dann
 * trennt layoutTree die Busse über versetzte Höhen.
 */
function familyAnchor(A, pos, u, G) {
  if (u.kind !== 'desc') return A;
  const m = G.far; // Mindestabstand zwischen Kind und fremdem Abgang
  let lo = -Infinity, hi = Infinity;
  for (let i = 1; i < pos.length; i++) {
    const fa = u.kidFam[i - 1], fb = u.kidFam[i];
    if (fa === fb) continue;
    // letztes Kind von fa bleibt links vom Abgang fb, erstes Kind von fb rechts vom Abgang fa
    lo = Math.max(lo, pos[i - 1] - u.drops[fb].off + m);
    hi = Math.min(hi, pos[i] - u.drops[fa].off - m);
  }
  return lo <= hi ? Math.min(hi, Math.max(lo, A)) : A;
}

/** Bushöhe je Familie: nur wenn sich Busse überlappen, bekommt jede Familie ihre eigene Höhe. */
function busDepths(u, busD, levelGap) {
  const span = new Map(); // Familienindex → [links, rechts] relativ zur Einheit
  u.kids.forEach((k, i) => {
    const fi = u.kidFam[i], s = span.get(fi);
    if (s) { s[0] = Math.min(s[0], k.dx); s[1] = Math.max(s[1], k.dx); }
    else span.set(fi, [Math.min(k.dx, u.drops[fi].off), Math.max(k.dx, u.drops[fi].off)]);
  });
  const fams = [...span.keys()];
  if (fams.length < 2) return () => busD;
  // Wie viele fremde Abgänge überspannt der Bus einer Familie? Überspannende Busse liegen tiefer,
  // damit der Abgang der überspannten Familie den fremden Bus nicht kreuzt.
  const cover = new Map(fams.map(fi => {
    const [l, r] = span.get(fi);
    return [fi, fams.filter(g => g !== fi && u.drops[g].off > l + 0.5 && u.drops[g].off < r - 0.5).length];
  }));
  if (fams.every(fi => !cover.get(fi))) return () => busD;
  const order = [...fams].sort((a, b) => cover.get(a) - cover.get(b) || a - b);
  const nf = order.length;
  const st = Math.min(10, Math.max(0, levelGap - 20) / (nf - 1));
  return fi => busD + (order.indexOf(fi) - (nf - 1) / 2) * st;
}

/** Verschiebt eingeklemmte Geschwister nach rechts, sodass Lücken gleichmäßig verteilt werden. */
function spread(pos, cs, u, G) {
  const n = pos.length;
  if (n < 3) return;
  // maximale Verschiebung jedes Kindes nach rechts, ohne den rechten Nachbarn zu berühren
  for (let pass = 0; pass < 2; pass++) {
    for (let i = n - 2; i >= 1; i--) {
      let room = Infinity;
      for (let j = i + 1; j < n; j++) {
        const m = Math.min(cs[i].length, cs[j].length);
        for (let d = 0; d < m; d++) {
          const gap = d === 0 && j === i + 1 && u.kidFam[i] === u.kidFam[j] ? u.kidGap : G.far;
          room = Math.min(room, (pos[j] + cs[j][d][0]) - (pos[i] + cs[i][d][1]) - gap);
        }
      }
      // Ziel: Mitte zwischen linkem und rechtem Nachbarn (bezogen auf Anker)
      const ideal = (pos[i - 1] + pos[i + 1]) / 2;
      const want = ideal - pos[i];
      if (want > 0 && room > 0) pos[i] += Math.min(want, room);
    }
  }
}

function assign(u, b, level) {
  u.b = b;
  u.level = level;
  for (const k of u.kids) assign(k, b + k.dx, level + 1);
}

function walk(u, fn) {
  fn(u);
  for (const k of u.kids) walk(k, fn);
}

/**
 * Eltern der Hauptperson direkt nebeneinander über ihr (wie in der Familienansicht); die Vorfahren beider
 * Seiten rücken dafür nach außen (Vaterseite links, Mutterseite rechts, Abstand G.far in der Mitte).
 * Ohne das stehen die Eltern bei mehreren Vorfahren-Generationen weit auseinander und beim Start
 * außerhalb des Bildes. Läuft nach assign(); die Linien folgen den neuen Positionen.
 */
function compactRootParents(root, G) {
  if (root.kids.length !== 2) return;
  const [fa, mo] = root.kids;
  let right = -Infinity, left = Infinity; // innere Kante der Vorfahren von Vater bzw. Mutter
  for (const k of fa.kids) walk(k, u => { right = Math.max(right, u.b + u.hi); }); // samt Geschwistern
  for (const k of mo.kids) walk(k, u => { left = Math.min(left, u.b + u.lo); });
  if (Number.isFinite(right)) { const d = -G.far / 2 - right; for (const k of fa.kids) walk(k, u => { u.b += d; }); }
  if (Number.isFinite(left)) { const d = G.far / 2 - left; for (const k of mo.kids) walk(k, u => { u.b += d; }); }
  const half = (G.B + G.couple) / 2;
  fa.b = root.b - half;
  mo.b = root.b + half;
}

// ---------- Öffentliche API ----------

/**
 * Sanduhr-/Vorfahren-/Nachkommenlayout.
 * orient: 'v' (Generationen untereinander) | 'h' (Generationen nebeneinander)
 * ancDir: -1 = Vorfahren oben/links, +1 = unten/rechts
 * compactParents: Eltern der Hauptperson direkt über ihr, deren Vorfahren nach außen (Interaktiver Baum)
 * fold: Zweige einzeln auf- und zuklappen (Interaktiver Baum) – {openUp, closedUp, openDown, closedDown, sibs}, je ein Set
 *   von Personen-IDs; sibs = Personen, deren Geschwister als eigene Karten (role 'sib') danebenstehen. Die Karten tragen
 *   dann zusätzlich key (Platz im Baum, bleibt beim Klappen gleich), shutUp/shutDown (zuklappbar), sibs, sibsOpen, sibSide.
 * Rückgabe: {cards:[{id,x,y,w,h,gen,role,…}], links:[{d,kind,dashed,ring}], bounds:{x,y,w,h}, truncated}
 */
export function layoutTree(rootId, opts = {}) {
  const {
    up = 0, down = 0, rootPartners = true, orient = 'v', ancDir = -1, compactParents = false, fold = null,
    cardW = 200, cardH = 66, gapCouple = 34, gapSib = 18, gapFar = 34, levelGap = 56, radius = 10,
  } = opts;
  const horiz = orient === 'h';
  const B = horiz ? cardH : cardW; // Ausdehnung quer zur Generationenachse
  const D = horiz ? cardW : cardH; // Ausdehnung entlang der Generationenachse
  const G = { B, D, couple: gapCouple, sib: gapSib, far: gapFar, fold: fold || NO_FOLD };
  const step = D + levelGap;
  const map = horiz ? (b, d) => [d, b] : (b, d) => [b, d];
  const cards = [];
  const links = [];
  const extra = []; // Ringe außerhalb der Kartenreihen (Bögen zu nicht benachbarten Partnern)
  const P = (b, d) => map(b, d);

  const ctx = { seen: new Set(), count: 0 };
  const dRoot = descUnit(rootId, 0, down, ctx, G, rootPartners || down > 0);
  tidy(dRoot, G);
  assign(dRoot, 0, 0);
  const aRoot = up > 0 ? ancUnit(rootId, 0, up, new Set(), G) : null;
  if (aRoot) { tidy(aRoot, G); assign(aRoot, 0, 0); if (compactParents) compactRootParents(aRoot, G); }
  if (aRoot && fold) {
    // Geschwister der Hauptperson auf der freien Seite: links, außer dort steht der einzige Partner
    aRoot.side = dRoot.cards.length === 2 && dRoot.cards[0].role === 'partner' ? 1 : -1;
    placeSiblings(aRoot, G, dRoot.lo, dRoot.hi);
  }

  const depthOf = (level, dir) => dir * level * step;
  const pushCard = (c, u, d, extra = {}) => {
    const [x, y] = P(u.b + c.off, d);
    const card = { id: c.id, x: x - (horiz ? D : B) / 2, y: y - (horiz ? B : D) / 2, w: cardW, h: cardH, cx: x, cy: y, gen: u.gen, role: c.role, dup: !!c.dup, ...extra };
    if (fold) card.key = c.role === 'partner' || c.role === 'sib' ? `${u.key}:${c.role}:${c.id}` : u.key;
    cards.push(card);
  };
  /** Angaben zum Klappen an der Karte eines Vorfahren bzw. der Hauptperson */
  const ancInfo = u => (fold ? { shutUp: u.kids.length > 0, sibs: u.sibs || 0, sibsOpen: u.cards.some(c => c.role === 'sib'), sibSide: u.side } : {});
  const elbow = (ob, od, tb, td, busD) => {
    const pts = [P(ob, od), P(ob, busD), P(tb, busD), P(tb, td)];
    return { d: pathD(pts, radius), kind: 'child' };
  };

  // Nachkommen (inkl. Hauptperson + Partner)
  walk(dRoot, u => {
    const d = depthOf(u.level, 1);
    u.cards.forEach(c => pushCard(c, u, d, c.role === 'partner' ? { divorced: c.divorced } : { moreDown: u.moreDown || 0, ...(fold ? { shutDown: u.kids.length > 0 } : {}) }));
    // Partnerlinien
    const si = u.cards.findIndex(c => c.role !== 'partner');
    u.cards.forEach((c, i) => {
      if (c.role !== 'partner') return;
      const sb = u.b + u.cards[si].off, pb = u.b + c.off;
      if (Math.abs(i - si) === 1) {
        const l = Math.min(sb, pb) + B / 2, r = Math.max(sb, pb) - B / 2;
        const [mx, my] = P((l + r) / 2, d);
        links.push({ d: pathD([P(l, d), P(r, d)], 0), kind: 'couple', dashed: c.divorced, ring: { x: mx, y: my } });
      } else {
        // nicht benachbarter Partner: Bogen über die Karten hinweg
        const top = d - D / 2, h = Math.min(30, levelGap * 0.45);
        const [ax, ay] = P(sb, top), [c1x, c1y] = P(sb, top - h * 1.3), [c2x, c2y] = P(pb, top - h * 1.3), [bx, by] = P(pb, top);
        const [rx, ry] = P((sb + pb) / 2, top - h);
        links.push({ d: `M${f(ax)},${f(ay)} C${f(c1x)},${f(c1y)} ${f(c2x)},${f(c2y)} ${f(bx)},${f(by)}`, kind: 'couple', dashed: c.divorced, ring: { x: rx, y: ry } });
        extra.push([rx, ry]);
      }
    });
    // Kinderlinien (je Familie ein Bus; überlappende Busse auf versetzten Höhen)
    if (!u.kids.length) return;
    const dk = depthOf(u.level + 1, 1);
    const busOf = busDepths(u, (d + D / 2 + dk - D / 2) / 2, levelGap);
    u.kids.forEach((k, i) => {
      const fi = u.kidFam[i];
      const drop = u.drops[fi];
      const ob = u.b + drop.off;
      const od = drop.type === 'link' ? d : d + D / 2;
      links.push(elbow(ob, od, k.b, dk - D / 2, busOf(fi)));
    });
  });

  /**
   * Linien zu eingeblendeten Geschwistern: Vollgeschwister hängen an derselben Linie wie die Person (origin), Halb-
   * geschwister am gemeinsamen Elternteil auf eigener Höhe. Sind die Eltern nicht im Bild oder gehören die Geschwister
   * zu einer anderen Elternfamilie, verbindet eine Klammer dicht über den Karten sie mit der Person.
   */
  const linkSiblings = (u, near, origin = null, pNear = 0, busD = 0) => {
    for (const c of u.cards) {
      if (c.role !== 'sib') continue;
      const tb = u.b + c.off;
      const par = origin && (c.via === 'man' || c.via === 'woman') ? u.kids.find(k => k.id === u.family[`${c.via}_id`]) : null;
      if (origin && c.via === 'both') links.push(elbow(origin[0], origin[1], tb, near, busD));
      else if (par) links.push(elbow(par.b, pNear, tb, near, busD + ancDir * ((c.via === 'man') === (u.side < 0) ? 8 : 16)));
      else {
        const h = near + ancDir * 14;
        links.push({ d: pathD([P(u.b, near), P(u.b, h), P(tb, h), P(tb, near)], radius), kind: 'child', dashed: c.via === 'other' });
      }
    }
  };

  // Vorfahren (ohne Hauptperson – die kommt aus dem Nachkommenbaum)
  if (aRoot) {
    walk(aRoot, u => {
      const d = depthOf(u.level, ancDir);
      const near = d + ancDir * D / 2; // Kante des Kindes zu den Eltern
      if (u.level > 0) u.cards.forEach(c => pushCard(c, u, d, c.role === 'sib' ? { half: c.half } : { moreUp: !!u.moreUp, ...ancInfo(u) }));
      else {
        const rc = cards.find(c => c.role === 'root');
        if (rc) { if (u.moreUp) rc.moreUp = true; Object.assign(rc, ancInfo(u)); }
        for (const c of u.cards) if (c.role === 'sib') pushCard(c, u, d, { half: c.half });
      }
      if (!u.kids.length) { linkSiblings(u, near); return; }
      const dp = depthOf(u.level + 1, ancDir);
      const pNear = dp - ancDir * D / 2; // Kante der Eltern zum Kind
      const busD = (near + pNear) / 2;
      if (u.kids.length === 2) {
        const [fa, mo] = u.kids;
        const l = fa.b + B / 2, r = mo.b - B / 2;
        const mid = (l + r) / 2;
        const [mx, my] = P(mid, dp);
        links.push({ d: pathD([P(l, dp), P(r, dp)], 0), kind: 'couple', dashed: u.family?.rel_type === 'divorced', ring: { x: mx, y: my } });
        links.push(elbow(mid, dp, u.b, near, busD));
        linkSiblings(u, near, [mid, dp], pNear, busD);
      } else {
        const pa = u.kids[0];
        links.push(elbow(pa.b, pNear, u.b, near, busD));
        linkSiblings(u, near, [pa.b, pNear], pNear, busD);
      }
    });
    // Geschwister, die ohnehin schon im Baum stehen (z. B. bei einer Cousinen-Ehe), als Wiederholung kennzeichnen
    const seen = new Set(cards.filter(c => c.role !== 'sib').map(c => c.id));
    for (const c of cards) if (c.role === 'sib') { if (seen.has(c.id)) c.dup = true; seen.add(c.id); }
  }

  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const c of cards) { x0 = Math.min(x0, c.x); y0 = Math.min(y0, c.y); x1 = Math.max(x1, c.x + c.w); y1 = Math.max(y1, c.y + c.h); }
  // Ringradius ≤ 9,5 – mit etwas Luft, damit Bogen und Ring nicht am Rand abgeschnitten werden
  for (const [ex, ey] of extra) { x0 = Math.min(x0, ex - 12); y0 = Math.min(y0, ey - 12); x1 = Math.max(x1, ex + 12); y1 = Math.max(y1, ey + 12); }
  if (!cards.length) { x0 = y0 = 0; x1 = y1 = 1; }
  return { cards, links, bounds: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, truncated: ctx.count > MAX_UNITS };
}

const f = n => Math.round(n * 10) / 10;

/** SVG-Pfad für eine rechtwinklige Polylinie mit abgerundeten Ecken. */
export function pathD(pts, r = 8) {
  const p = [];
  for (const q of pts) {
    const last = p[p.length - 1];
    if (last && Math.abs(last[0] - q[0]) < 0.01 && Math.abs(last[1] - q[1]) < 0.01) continue;
    p.push(q);
  }
  // kollineare Zwischenpunkte entfernen
  for (let i = p.length - 2; i >= 1; i--) {
    const [a, b, c] = [p[i - 1], p[i], p[i + 1]];
    if ((Math.abs(a[0] - b[0]) < 0.01 && Math.abs(b[0] - c[0]) < 0.01) || (Math.abs(a[1] - b[1]) < 0.01 && Math.abs(b[1] - c[1]) < 0.01)) p.splice(i, 1);
  }
  if (!p.length) return '';
  let d = `M${f(p[0][0])},${f(p[0][1])}`;
  for (let i = 1; i < p.length; i++) {
    const cur = p[i];
    if (i < p.length - 1 && r > 0) {
      const prev = p[i - 1], next = p[i + 1];
      const l1 = Math.hypot(cur[0] - prev[0], cur[1] - prev[1]);
      const l2 = Math.hypot(next[0] - cur[0], next[1] - cur[1]);
      const rr = Math.min(r, l1 / 2, l2 / 2);
      const a = [cur[0] - (cur[0] - prev[0]) / l1 * rr, cur[1] - (cur[1] - prev[1]) / l1 * rr];
      const b = [cur[0] + (next[0] - cur[0]) / l2 * rr, cur[1] + (next[1] - cur[1]) / l2 * rr];
      d += ` L${f(a[0])},${f(a[1])} Q${f(cur[0])},${f(cur[1])} ${f(b[0])},${f(b[1])}`;
    } else d += ` L${f(cur[0])},${f(cur[1])}`;
  }
  return d;
}

// ---------- Pan & Zoom ----------

/** Nutzer wünscht reduzierte Bewegung → keine Übergänge und kein Ausrollen. */
const reducedMotion = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };

/**
 * Macht `viewport` verschiebbar (Ziehen) und zoombar (Mausrad, Trackpad-Pinch, Touch-Pinch).
 * `stage` erhält transform: translate(x,y) scale(k) mit transform-origin 0 0 und die CSS-Variable
 * --pz-inv (= 1/k, zwischen 1 und 2,5) für Bedienelemente, die beim Verkleinern lesbar groß bleiben sollen.
 */
export function panZoom(viewport, stage, { min = 0.08, max = 3, onChange } = {}) {
  let t = { x: 0, y: 0, k: 1 };
  let raf = 0;
  let inv = '';
  const apply = () => {
    raf = 0;
    stage.style.transform = `translate(${t.x}px, ${t.y}px) scale(${t.k})`;
    const ni = String(Math.round(Math.min(2.5, Math.max(1, 1 / t.k)) * 100) / 100);
    if (ni !== inv) { inv = ni; stage.style.setProperty('--pz-inv', ni); }
    onChange?.(t);
  };
  const schedule = () => { if (!raf) raf = requestAnimationFrame(apply); };
  const clampK = k => Math.min(max, Math.max(min, k));
  const animate = on => {
    on = !!on && !reducedMotion();
    stage.classList.toggle('pz-anim', on);
    if (on) setTimeout(() => stage.classList.remove('pz-anim'), 320);
  };

  // Ausrollen nach schnellem Wisch (Finger/Stift): Geschwindigkeit der letzten ~100 ms, dann Reibung
  let glideRaf = 0;
  let samples = [];
  const stopGlide = () => { if (glideRaf) cancelAnimationFrame(glideRaf); glideRaf = 0; };
  const sample = (x, y) => {
    const now = performance.now();
    samples.push({ x, y, at: now });
    while (samples.length > 2 && now - samples[0].at > 100) samples.shift();
  };
  const startGlide = () => {
    const n = samples.length;
    if (n < 2 || reducedMotion()) return;
    const a = samples[0], b = samples[n - 1];
    const now = performance.now();
    const dt = b.at - a.at;
    if (dt <= 0 || now - b.at > 60) return; // Finger stand vor dem Loslassen still
    let vx = (b.x - a.x) / dt, vy = (b.y - a.y) / dt; // px je ms
    const speed = Math.hypot(vx, vy);
    if (speed < 0.25) return;
    const cap = 4; // sehr schnelle Wische begrenzen
    if (speed > cap) { vx *= cap / speed; vy *= cap / speed; }
    let last = now;
    const step = ts => {
      const d = Math.min(48, Math.max(0, ts - last));
      last = ts;
      t = { ...t, x: t.x + vx * d, y: t.y + vy * d };
      const decay = Math.pow(0.994, d);
      vx *= decay; vy *= decay;
      apply();
      glideRaf = Math.hypot(vx, vy) > 0.02 ? requestAnimationFrame(step) : 0;
    };
    glideRaf = requestAnimationFrame(step);
  };

  const zoomAt = (k, cx, cy) => {
    stopGlide();
    k = clampK(k);
    t = { x: cx - (cx - t.x) * (k / t.k), y: cy - (cy - t.y) * (k / t.k), k };
    schedule();
  };

  // Ziehen + Touch-Pinch
  const pts = new Map();
  let drag = null, pinch = null, suppressClick = false;
  const isUi = el => el.closest('button, input, select, textarea, a, label, [data-nopan]');
  const onDown = e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (isUi(e.target)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    animate(false);
    stopGlide();
    samples = [];
    if (pts.size === 1) drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, tx: t.x, ty: t.y, moved: false };
    else if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      const r = viewport.getBoundingClientRect();
      pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, k: t.k, cx: (a.x + b.x) / 2 - r.left, cy: (a.y + b.y) / 2 - r.top, tx: t.x, ty: t.y };
      drag = null;
      for (const id of pts.keys()) { try { viewport.setPointerCapture(id); } catch { /* egal */ } }
    }
  };
  const onMove = e => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pts.size >= 2) {
      const [a, b] = [...pts.values()];
      const r = viewport.getBoundingClientRect();
      const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const k = clampK(pinch.k * dist / pinch.dist);
      const cx = (a.x + b.x) / 2 - r.left, cy = (a.y + b.y) / 2 - r.top;
      // Punkt unter dem Pinch-Startmittelpunkt bleibt unter den Fingern
      const sx = (pinch.cx - pinch.tx) / pinch.k, sy = (pinch.cy - pinch.ty) / pinch.k;
      t = { x: cx - sx * k, y: cy - sy * k, k };
      suppressClick = true;
      schedule();
      return;
    }
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    if (!drag.moved) {
      drag.moved = true;
      viewport.classList.add('pz-dragging');
      try { viewport.setPointerCapture(e.pointerId); } catch { /* egal */ }
    }
    t = { ...t, x: drag.tx + dx, y: drag.ty + dy };
    sample(e.clientX, e.clientY);
    schedule();
  };
  const onUp = e => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (drag?.moved) suppressClick = true;
    if (pinch && pts.size === 1) {
      // Pinch beendet, ein Finger liegt noch: der verbliebene Finger verschiebt nahtlos weiter
      const [[id, p]] = [...pts.entries()];
      drag = { id, sx: p.x, sy: p.y, tx: t.x, ty: t.y, moved: true };
      samples = [];
      viewport.classList.add('pz-dragging');
    }
    if (pts.size < 2) pinch = null;
    if (!pts.size) {
      const glide = drag?.moved && e.type === 'pointerup' && e.pointerType !== 'mouse';
      drag = null;
      viewport.classList.remove('pz-dragging');
      if (glide) startGlide();
      samples = [];
    }
    setTimeout(() => { suppressClick = false; }, 0);
  };
  const onClickCapture = e => {
    if (suppressClick) { e.stopPropagation(); e.preventDefault(); suppressClick = false; }
  };
  // Natives Ziehen von Fotos (Bild-Drag) würde das Verschieben per pointercancel abbrechen
  const onDragStart = e => e.preventDefault();
  let lastZoomWheel = 0;
  const onWheel = e => {
    e.preventDefault();
    animate(false);
    stopGlide();
    const r = viewport.getBoundingClientRect();
    const cx = e.clientX - r.left, cy = e.clientY - r.top;
    const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
    const dx = e.deltaX * unit, dy = e.deltaY * unit;
    const now = performance.now();
    if (e.ctrlKey || e.metaKey) {
      // Trackpad-Pinch (Chrome/Safari senden ctrlKey) oder ⌘/Strg + Mausrad
      zoomAt(t.k * Math.exp(-dy * 0.01), cx, cy);
      lastZoomWheel = now;
      return;
    }
    const mouseLike = e.deltaMode !== 0 || (Math.abs(e.deltaX) < 1 && Math.abs(dy) >= 50) || (now - lastZoomWheel < 120 && Math.abs(e.deltaX) < 1);
    if (mouseLike && !e.shiftKey) {
      zoomAt(t.k * Math.exp(-dy * 0.0016), cx, cy);
      lastZoomWheel = now;
    } else {
      t = { ...t, x: t.x - (e.shiftKey && !dx ? dy : dx), y: t.y - (e.shiftKey && !dx ? 0 : dy) };
      schedule();
    }
  };
  // Safari: native Gesten-Events (Pinch) abfangen
  let gk = 1;
  const onGestureStart = e => { e.preventDefault(); gk = t.k; };
  const onGestureChange = e => {
    e.preventDefault();
    const r = viewport.getBoundingClientRect();
    zoomAt(gk * e.scale, (e.clientX ?? r.width / 2 + r.left) - r.left, (e.clientY ?? r.height / 2 + r.top) - r.top);
  };

  viewport.addEventListener('pointerdown', onDown);
  viewport.addEventListener('pointermove', onMove);
  viewport.addEventListener('pointerup', onUp);
  viewport.addEventListener('pointercancel', onUp);
  viewport.addEventListener('click', onClickCapture, true);
  viewport.addEventListener('dragstart', onDragStart);
  viewport.addEventListener('wheel', onWheel, { passive: false });
  viewport.addEventListener('gesturestart', onGestureStart);
  viewport.addEventListener('gesturechange', onGestureChange);

  const size = () => ({ w: viewport.clientWidth, h: viewport.clientHeight });

  // Ändert sich die Größe (Bearbeitungsleiste ein/aus, Fenster), bleibt die Bildmitte stehen
  let lastSize = size();
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    const s = size();
    if (!s.w || !s.h) return;
    if (lastSize.w && lastSize.h && (s.w !== lastSize.w || s.h !== lastSize.h)) {
      t = { ...t, x: t.x + (s.w - lastSize.w) / 2, y: t.y + (s.h - lastSize.h) / 2 };
      apply();
    }
    lastSize = s;
  }) : null;
  ro?.observe(viewport);

  return {
    get: () => ({ ...t }),
    set(nt, anim = false) { stopGlide(); animate(anim); t = { x: nt.x, y: nt.y, k: clampK(nt.k) }; apply(); },
    zoomBy(fac, anim = true) {
      const { w, h } = size();
      animate(anim);
      zoomAt(t.k * fac, w / 2, h / 2);
    },
    /** Zentriert den Stage-Punkt (sx, sy) im Viewport. */
    centerOn(sx, sy, k = t.k, anim = false) {
      const { w, h } = size();
      k = clampK(k);
      this.set({ x: w / 2 - sx * k, y: h / 2 - sy * k, k }, anim);
    },
    /** Passt das Rechteck {x,y,w,h} (Stage-Koordinaten) in den Viewport ein. */
    fit(b, { pad = 40, maxK = 1, anim = false } = {}) {
      const { w, h } = size();
      if (!w || !h) return;
      const k = clampK(Math.min((w - pad * 2) / Math.max(1, b.w), (h - pad * 2) / Math.max(1, b.h), maxK));
      this.set({ x: (w - b.w * k) / 2 - b.x * k, y: (h - b.h * k) / 2 - b.y * k, k }, anim);
    },
    fitScale(b, pad = 40) {
      const { w, h } = size();
      return Math.min((w - pad * 2) / Math.max(1, b.w), (h - pad * 2) / Math.max(1, b.h));
    },
    size,
    destroy() {
      if (raf) cancelAnimationFrame(raf);
      stopGlide();
      ro?.disconnect();
      viewport.removeEventListener('pointerdown', onDown);
      viewport.removeEventListener('pointermove', onMove);
      viewport.removeEventListener('pointerup', onUp);
      viewport.removeEventListener('pointercancel', onUp);
      viewport.removeEventListener('click', onClickCapture, true);
      viewport.removeEventListener('dragstart', onDragStart);
      viewport.removeEventListener('wheel', onWheel);
      viewport.removeEventListener('gesturestart', onGestureStart);
      viewport.removeEventListener('gesturechange', onGestureChange);
    },
  };
}
