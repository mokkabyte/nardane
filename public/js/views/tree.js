// Interaktiver Baum: Sanduhr um die aktuelle Person (Vorfahren oben, Nachkommen mit Partnern unten).
import * as St from '../store.js';
import { S } from '../store.js';
import { esc, icon, avatar, genderClass, emptyState, personMissing, personCardLabel, hiddenMore, hiddenNote } from '../ui.js';
import { layoutTree, panZoom } from '../treelayout.js';
import { t, tn, N_, fmtNum } from '../i18n.js';
import { fmtDate } from '../dates.js';
import { relationToMe } from '../kinship.js';

const CARD_W = 204, CARD_H = 66;
const GEO = { cardW: CARD_W, cardH: CARD_H, gapCouple: 42, gapSib: 18, gapFar: 34, levelGap: 58, radius: 10 };
const MIN_START_K = 0.85; // Startzoom: Namen gut lesbar (Kernfamilie statt des ganzen Baums)
const LOD_K = 0.75; // darunter: Daten aus, Namen größer

const ls = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, String(v)); } catch { /* egal */ } },
};
const clampInt = (v, lo, hi, d) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const mq = q => { try { return matchMedia(q).matches; } catch { return false; } };
const isNarrow = () => mq('(max-width: 860px)');
const isCoarse = () => mq('(pointer: coarse)');
const pref = { up: 4, down: 3 };
/** Gemerkte Ebenen; ohne eigene Wahl am Handy 3 Vorfahren- und 2 Nachkommen-Generationen. */
function loadPref() {
  const narrow = isNarrow();
  pref.up = clampInt(ls.get('ft.tree.up'), 1, 8, narrow ? 3 : 4);
  pref.down = clampInt(ls.get('ft.tree.down'), 0, 8, narrow ? 2 : 3);
}

let V = null; // aktiver Zustand der Ansicht
let lastT = null; // letzte Ansicht {root, x, y, k} – überlebt Neuaufbau und Navigation
// Einzeln auf- und zugeklappte Zweige und eingeblendete Geschwister je Baummitte (überlebt „Zurück“): siehe layoutTree, fold
const folds = new Map();
function foldOf(root) {
  if (!folds.has(root)) folds.set(root, { openUp: new Set(), closedUp: new Set(), openDown: new Set(), closedDown: new Set(), sibs: new Set() });
  return folds.get(root);
}

function teardown() {
  if (!V) return;
  lastT = { root: V.root, ...V.pz.get() };
  V.pz.destroy();
  V.offs.forEach(fn => fn());
  V = null;
}

function resolveRoot(route) {
  return St.personFor(route?.arg)?.id || null;
}

function nameHtml(p) {
  const first = [p.name_prefix, p.first_name].filter(Boolean).join(' ');
  if (!first && !p.last_name) return `<span class="muted">${esc(t('Unbenannt'))}</span>`;
  return `${esc(first)}${first && p.last_name ? ' ' : ''}<b>${esc(p.last_name || '')}</b>`;
}

const CHEV_UP = '<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6.5 5 3.5l3 3"/></svg>';

function cardHtml(c, cur) {
  const p = St.person(c.id);
  if (!p) return '';
  const cls = ['pcard', 'tcard', genderClass(p)];
  if (c.role === 'root') cls.push('root');
  if (c.role === 'partner') cls.push('partner');
  if (c.role === 'sib') cls.push('sib');
  if (c.dup) cls.push('dup');
  if (c.id === cur) cls.push('selected');
  if (c.moreUp || c.shutUp || c.sibs) cls.push('top-btn'); // Knopf am oberen Rand: Hinweis auf Verborgene darüber
  const span = St.lifespan(p);
  const lab = St.label(p.label_id);
  const who = `${St.fullName(p)}${span ? ` (${span})` : ''}${c.half ? ` – ${t('Halbgeschwister')}` : ''}`;
  const tip = c.dup ? t('{name} – erscheint bereits an anderer Stelle im Baum', { name: who }) : who;
  // role=button samt Satz für Bildschirmleser, bewusst ohne tabindex: große Bäume hätten sonst Hunderte Tab-Stopps
  return `<div class="${cls.join(' ')}" data-pid="${esc(p.id)}" role="button" aria-label="${esc(personCardLabel(p, c.half ? t('Halbgeschwister') : ''))}" style="left:${Math.round(c.x)}px;top:${Math.round(c.y)}px" title="${esc(tip)}">
    ${lab ? `<i class="pcard-label" style="background:${esc(lab.color)}"></i>` : ''}
    <div class="pcard-photo">${avatar(p, 42)}</div>
    <div class="pcard-text">
      <div class="pcard-name">${nameHtml(p)}</div>
      <div class="pcard-dates"><span>${span ? esc(span) : `<i class="faint">${esc(t('Keine Daten'))}</i>`}</span></div>
    </div>${hiddenMore(p)}
  </div>${foldButtons(c, p)}`;
}

/**
 * Knöpfe zum Auf- und Zuklappen am Kartenrand (neben der Karte im Dokument, sonst verschwänden sie hinter deren role=button):
 * oben die Vorfahren, unten die Nachkommen, an der oberen Ecke die Geschwister – auf der Seite, auf der sie erscheinen.
 * Hauptperson: Geschwister oben in der Mitte (am Handy sonst vom Bildrand abgeschnitten), dafür dort kein „−“ für Vorfahren.
 */
function foldButtons(c, p) {
  const btn = (kind, cls, x, y, tip, html) => `<button class="tree-more ${cls}" data-fold="${kind}" data-key="${esc(c.key)}" style="left:${Math.round(x)}px;top:${Math.round(y)}px" title="${esc(tip)}" aria-label="${esc(`${St.fullName(p)}: ${tip}`)}">${html}</button>`;
  let s = '';
  if (c.moreUp) s += btn('up', 'up', c.cx, c.y, t('Weitere Vorfahren einblenden'), CHEV_UP);
  else if (c.shutUp && c.role !== 'root') s += btn('up', 'up shut', c.cx, c.y, t('Vorfahren ausblenden'), '−');
  if (c.moreDown) s += btn('down', 'down', c.cx, c.y + c.h, tn(c.moreDown, '{n} weiteres Kind einblenden', '{n} weitere Kinder einblenden'), `+${c.moreDown}`);
  else if (c.shutDown) s += btn('down', 'down shut', c.cx, c.y + c.h, t('Nachkommen ausblenden'), '−');
  if (c.sibs) {
    const [side, x] = c.role === 'root' ? ['', c.cx] : c.sibSide < 0 ? ['left', c.x + 76] : ['right', c.x + c.w - 76];
    s += c.sibsOpen ? btn('sib', `sibs ${side} shut`, x, c.y, t('Geschwister ausblenden'), esc(t('− Geschwister')))
      : btn('sib', `sibs ${side}`, x, c.y, tn(c.sibs, '{n} Geschwister einblenden', '{n} Geschwister einblenden'),
        `<span class="tm-long">${esc(tn(c.sibs, '+{n} Geschwister', '+{n} Geschwister'))}</span><span class="tm-short">+${c.sibs}</span>`);
  }
  return s;
}

/** Zoomstufe als Prozent in der Schreibweise der Sprache (de „100 %“, en „100%“, tr „%100“). */
const pct = k => fmtNum(Math.round(k * 100) / 100, { style: 'percent' });

function ringSvg(x, y) {
  return `<g class="tl-ring" transform="translate(${Math.round(x * 10) / 10},${Math.round(y * 10) / 10})"><circle r="9.5" class="tl-ring-bg"/><circle cx="-2.7" r="4.1"/><circle cx="2.7" r="4.1"/></g>`;
}

function draw() {
  const root = V.root;
  // Kernfamilie beisammen: Eltern direkt über der Person, weitere Vorfahren nach außen
  const L = layoutTree(root, { up: pref.up, down: pref.down, rootPartners: true, orient: 'v', ancDir: -1, compactParents: true, fold: foldOf(root), ...GEO });
  V.layout = L;
  const cur = St.currentPerson()?.id;
  const pad = 60;
  const b = { x: L.bounds.x - pad, y: L.bounds.y - pad, w: L.bounds.w + pad * 2, h: L.bounds.h + pad * 2 };
  const svg = V.el.querySelector('.tree-lines');
  svg.setAttribute('viewBox', `${b.x} ${b.y} ${b.w} ${b.h}`);
  svg.setAttribute('width', b.w);
  svg.setAttribute('height', b.h);
  svg.style.left = `${b.x}px`;
  svg.style.top = `${b.y}px`;
  const lines = [], couples = [], rings = [];
  for (const l of L.links) {
    if (l.kind === 'couple') {
      couples.push(`<path d="${l.d}" class="tl tl-couple${l.dashed ? ' dashed' : ''}"/>`);
      if (l.ring) rings.push(ringSvg(l.ring.x, l.ring.y));
    } else lines.push(`<path d="${l.d}" class="tl${l.dashed ? ' dashed' : ''}"/>`);
  }
  svg.innerHTML = lines.join('') + couples.join('') + rings.join('');
  const box = V.el.querySelector('.tree-cards');
  const held = box.contains(document.activeElement) ? { ...document.activeElement.dataset } : null;
  box.innerHTML = L.cards.map(c => cardHtml(c, cur)).join('');
  // Fokus lag auf einem Klapp-Knopf: auf dem neuen Knopf an derselben Stelle weitermachen, sonst auf dem Baum
  if (held) {
    const again = [...box.querySelectorAll('.tree-more')].find(b => b.dataset.key === held.key && b.dataset.fold === held.fold);
    if (again) again.focus({ preventScroll: true }); else focusViewport(V.el.querySelector('.tree-viewport'));
  }
  const n = new Set(L.cards.map(c => c.id)).size;
  const rp = St.person(root);
  V.el.querySelector('.tree-status').innerHTML = `<b>${esc(St.fullName(rp))}</b> · ${esc(tn(n, '{n} Person', '{n} Personen'))}${L.truncated ? ` · <span class="warn">${esc(t('gekürzt'))}</span>` : ''}`;
  // Karte von unten: Person könnte nach dem Neuzeichnen fehlen oder sich geändert haben
  if (V.sheetPid) {
    if (St.person(V.sheetPid) && L.cards.some(c => c.id === V.sheetPid)) fillSheet(V.sheetPid);
    else closeSheet();
  }
}

/** Zweig bzw. Geschwister an Ort und Stelle auf- oder zuklappen; die angetippte Karte bleibt, wo sie auf dem Bildschirm steht. */
function toggleFold(kind, key) {
  const at = () => V.layout.cards.find(c => c.key === key);
  const old = at();
  if (!old) return;
  const F = foldOf(V.root), pid = old.id;
  if (kind === 'sib') { if (old.sibsOpen) F.sibs.delete(pid); else F.sibs.add(pid); } else {
    const [open, closed, shut] = kind === 'up' ? [F.openUp, F.closedUp, old.shutUp] : [F.openDown, F.closedDown, old.shutDown];
    (shut ? open : closed).delete(pid);
    (shut ? closed : open).add(pid);
  }
  draw();
  const now = at();
  if (!now) return;
  const tf = V.pz.get();
  if (now.x !== old.x || now.y !== old.y) V.pz.set({ x: tf.x + (old.x - now.x) * tf.k, y: tf.y + (old.y - now.y) * tf.k, k: tf.k });
  if (kind === 'sib' && now.sibsOpen) showNextSibling(now);
  // Obergrenze für die Baumgröße erreicht: aufklappen geht nicht mehr – dann den Baum dort zentrieren
  if (kind === 'down' && V.layout.truncated && old.moreDown && now.moreDown) { F.openDown.delete(pid); centerPerson(pid); }
}

/** Handy: Die eingeblendeten Geschwister lägen oft ganz außerhalb des Bildes – sanft so weit schieben, dass das nächste ganz zu sehen ist, daneben so viel von der Person, wie Platz hat. */
function showNextSibling(card) {
  const next = V.layout.cards.filter(c => c.role === 'sib' && c.y === card.y).sort((a, b) => Math.abs(a.x - card.x) - Math.abs(b.x - card.x))[0];
  if (!next) return;
  const tf = V.pz.get(), { w } = V.pz.size(), rim = 8;
  const l = Math.min(next.x, card.x) * tf.k + tf.x, r = (Math.max(next.x, card.x) + CARD_W) * tf.k + tf.x;
  const dx = r - l > w - 2 * rim ? (next.x < card.x ? rim - l : w - rim - r) : l < rim ? rim - l : r > w - rim ? w - rim - r : 0;
  if (!dx) return;
  void V.el.querySelector('.tree-stage').offsetHeight; // Lage nach dem Neuzeichnen übernehmen, dann erst gleiten
  V.pz.set({ x: tf.x + dx, y: tf.y, k: tf.k }, true);
}

function updateSelection() {
  if (!V) return;
  const cur = St.currentPerson()?.id;
  V.el.querySelectorAll('.tcard').forEach(c => c.classList.toggle('selected', c.dataset.pid === cur));
}

function rootBox() {
  const c = V.layout.cards.find(x => x.role === 'root');
  return c ? { x: c.cx, y: c.cy } : { x: 0, y: 0 };
}

/** Rechteck um Karten (null ohne Karten). */
function boundsOf(cards) {
  if (!cards.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const c of cards) { x0 = Math.min(x0, c.x); y0 = Math.min(y0, c.y); x1 = Math.max(x1, c.x + c.w); y1 = Math.max(y1, c.y + c.h); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Rechteck um die Kernfamilie: Hauptperson, ihre Partner, Eltern und Kinder (ohne Partner der Kinder). */
function coreBounds() {
  const cards = V.layout.cards.filter(c => c.gen === 0 || (c.gen === 1 && c.role !== 'partner'));
  if (!cards.length) return V.layout.bounds;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const c of cards) { x0 = Math.min(x0, c.x); y0 = Math.min(y0, c.y); x1 = Math.max(x1, c.x + c.w); y1 = Math.max(y1, c.y + c.h); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function initialView() {
  const L = V.layout;
  if (lastT && lastT.root === V.root) { V.pz.set(lastT); return; }
  if (lastT) { // neu zentriert: Zoomstufe behalten, sanft auf die neue Person
    const r = rootBox();
    V.pz.centerOn(r.x, r.y, lastT.k);
    return;
  }
  const pad = isNarrow() ? 24 : 50;
  // Passt der ganze Baum lesbar hinein, ihn zeigen – sonst auf die Kernfamilie einpassen (Zoom ≥ 0,85)
  if (V.pz.fitScale(L.bounds, pad) >= MIN_START_K) { V.pz.fit(L.bounds, { pad, maxK: 1 }); return; }
  const core = coreBounds();
  if (V.pz.fitScale(core, pad) >= MIN_START_K) { V.pz.fit(core, { pad, maxK: 1 }); return; }
  // Handy: Hauptperson mit Partnern und Eltern vollständig zeigen (Kinder dürfen angeschnitten sein); rechts unten
  // Platz für die Zoomknöpfe lassen
  if (isNarrow()) {
    const upper = boundsOf(V.layout.cards.filter(c => c.gen === 0 || (c.role === 'anc' && c.gen === 1)));
    const withFab = upper && { ...upper, w: upper.w + 56 / MIN_START_K };
    if (withFab && V.pz.fitScale(withFab, pad) >= MIN_START_K) { V.pz.fit(withFab, { pad, maxK: 1 }); return; }
  }
  const { w, h } = V.pz.size();
  // Hauptperson und Partner nebeneinander ganz zeigen: am Handy notfalls etwas kleiner (bis 0,75) und fast ohne Rand
  const g0 = boundsOf(L.cards.filter(c => c.gen === 0));
  let k = MIN_START_K;
  if (isNarrow() && g0 && g0.w * k > w - 8 && (w - 8) / g0.w >= 0.75) k = (w - 8) / g0.w;
  const r = rootBox();
  // Was nicht passt, richtet sich nach der Hauptperson (Eltern darüber bleiben möglichst im Bild)
  const cx = core.w * k <= w - pad * 2 ? core.x + core.w / 2 : g0 && g0.w * k <= w - 8 ? g0.x + g0.w / 2 : r.x;
  const cy = core.h * k <= h - pad * 2 ? core.y + core.h / 2 : r.y - (pref.up ? CARD_H * 0.6 : 0);
  V.pz.centerOn(cx, cy, k);
}

function genOptions(lo, hi, sel) {
  let s = '';
  for (let i = lo; i <= hi; i++) s += `<option value="${i}"${i === sel ? ' selected' : ''}>${i}</option>`;
  return s;
}

// ---------- Karte von unten (Touch) ----------

function sheetDates(p) {
  const line = (sym, ev) => {
    if (!ev) return '';
    const pl = St.eventPlace(ev, { short: true });
    return `<div>${sym} ${esc(fmtDate(ev.date) || '?')}${pl ? ` · ${esc(pl)}` : ''}</div>`;
  };
  const s = line('*', St.birthEvent(p)) + line('†', St.deathEvent(p));
  return s || `<div class="faint">${esc(t('Keine Daten'))}</div>`;
}

function fillSheet(pid) {
  const p = St.person(pid);
  const sh = V?.el.querySelector('.tree-sheet');
  if (!p || !sh) return;
  sh.querySelector('.ts-photo').innerHTML = avatar(p, 52);
  sh.querySelector('.ts-name').textContent = St.fullName(p) || t('Unbenannt');
  const rel = relationToMe(pid);
  sh.querySelector('.ts-dates').innerHTML = (rel ? `<div class="ts-rel" title="${esc(rel.title)}">${esc(rel.label)}</div>` : '') + sheetDates(p);
  sh.querySelector('.ts-head').className = `ts-head ${genderClass(p)}`;
  sh.querySelector('.ts-more').innerHTML = hiddenNote(p);
}

function openSheet(pid) {
  if (!V) return;
  V.sheetPid = pid;
  fillSheet(pid);
  const sh = V.el.querySelector('.tree-sheet');
  if (sh.hidden) {
    sh.hidden = false;
    void sh.offsetHeight; // Startzustand übernehmen, damit die Karte hereingleitet
  }
  sh.classList.add('open');
  // Die Karte von unten soll die angetippte Person nicht verdecken: sanft darüber schieben
  setTimeout(() => {
    if (!V || V.sheetPid !== pid) return;
    const card = V.layout.cards.find(c => c.id === pid && !c.dup) || V.layout.cards.find(c => c.id === pid);
    const vp = V.el.querySelector('.tree-viewport');
    if (!card || !vp) return;
    // Endlage der Karte von unten (sie gleitet gerade noch herein – getBoundingClientRect wäre zu tief)
    const tr = V.pz.get(), vr = vp.getBoundingClientRect();
    const gap = parseFloat(getComputedStyle(sh).bottom) || 0;
    const free = vr.height - sh.offsetHeight - gap - 12; // sichtbare Höhe über der Karte
    const bottom = (card.y + card.h) * tr.k + tr.y;
    if (free > card.h * tr.k && bottom > free) V.pz.set({ x: tr.x, y: tr.y - (bottom - free) - 8, k: tr.k }, true);
  }, 0);
}

function closeSheet() {
  if (!V || !V.sheetPid) return;
  V.sheetPid = null;
  const sh = V.el.querySelector('.tree-sheet');
  const hadFocus = sh.contains(document.activeElement);
  sh.classList.remove('open');
  sh.hidden = true;
  // Fokus lag in der Karte (Schließen, Escape): zurück auf den Baum statt auf <body>
  if (hadFocus) focusViewport(V.el.querySelector('.tree-viewport'));
}

/** Baumfläche vom Programm aus fokussieren: ohne Rahmen, bis die Tastatur benutzt wird (Aufräumen: keydown/blur in render). */
function focusViewport(vp) {
  if (!vp) return;
  vp.classList.add('auto-focus');
  vp.focus({ preventScroll: true });
}

/** Person in die Mitte des Baums holen (Hauptperson: nur zentrieren). */
function centerPerson(pid) {
  if (!V) return;
  closeSheet();
  if (pid === V.root) { const r = rootBox(); V.pz.centerOn(r.x, r.y, Math.max(V.pz.get().k, 0.7), true); return; }
  window.FT.go(`#/tree/${pid}`);
}

function render(el, route) {
  teardown();
  loadPref();
  const root = resolveRoot(route);
  if (!root && S.data.persons.length) { personMissing(el, route.arg); return; }
  if (!root) {
    const add = St.can('add');
    el.innerHTML = emptyState(t('Noch keine Personen'), add ? t('Lege zuerst eine Person an, um den Stammbaum zu sehen.') : '',
      add ? `<button class="btn primary" data-new>${esc(t('Person anlegen'))}</button>` : '');
    if (add) el.querySelector('[data-new]').onclick = () => window.FT?.newPersonDialog?.();
    return;
  }
  const fitTip = t('Ganzen Baum einpassen (0)');
  el.innerHTML = `<div class="tree-wrap">
    <div class="tree-bar">
      <button class="btn small tb-levels-btn" data-act="levels" aria-expanded="false" aria-controls="tree-levels" title="${esc(t('Anzahl der angezeigten Generationen'))}">${icon('tree', 14)}<span>${esc(t('Ebenen'))}</span></button>
      <div class="tb-levels" id="tree-levels">
        <label class="tb-field" title="${esc(t('Anzahl der angezeigten Vorfahren-Generationen'))}"><span>${esc(t('Vorfahren'))}</span><select data-opt="up">${genOptions(1, 8, pref.up)}</select></label>
        <label class="tb-field" title="${esc(t('Anzahl der angezeigten Nachkommen-Generationen'))}"><span>${esc(t('Nachkommen'))}</span><select data-opt="down">${genOptions(0, 8, pref.down)}</select></label>
      </div>
      <span class="tb-sep"></span>
      <div class="seg zoom-seg" role="group" aria-label="${esc(t('Zoom'))}">
        <button data-act="out" title="${esc(t('Verkleinern (−)'))}" aria-label="${esc(t('Verkleinern (−)'))}">${icon('zoomout', 16)}</button>
        <button data-act="reset" class="zoom-val" title="${esc(t('Originalgröße ({pct})', { pct: pct(1) }))}">${esc(pct(1))}</button>
        <button data-act="in" title="${esc(t('Vergrößern (+)'))}" aria-label="${esc(t('Vergrößern (+)'))}">${icon('zoomin', 16)}</button>
      </div>
      <button class="btn small tb-fit" data-act="fit" title="${esc(fitTip)}">${icon('fit', 14)}<span>${esc(t('Einpassen'))}</span></button>
      <button class="icon-btn" data-act="center" title="${esc(t('Auf die Person in der Mitte zentrieren'))}" aria-label="${esc(t('Auf die Person in der Mitte zentrieren'))}">${icon('user', 17)}</button>
      <button class="icon-btn" data-act="home" title="${esc(t('Zur Hauptperson'))}" aria-label="${esc(t('Zur Hauptperson'))}">${icon('home', 17)}</button>
      <span class="tree-hint">${esc(t('Klick: auswählen · Doppelklick: in die Mitte · Ziehen: verschieben · Mausrad/Pinch: zoomen'))}</span>
    </div>
    <div class="tree-viewport" tabindex="0" role="group" aria-label="${esc(t('Stammbaum'))}">
      <div class="tree-stage">
        <svg class="tree-lines" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"></svg>
        <div class="tree-cards"></div>
      </div>
      <div class="tree-status"></div>
    </div>
    <div class="tree-fab" role="group" aria-label="${esc(t('Zoom'))}">
      <button data-act="in" title="${esc(t('Vergrößern (+)'))}" aria-label="${esc(t('Vergrößern (+)'))}">${icon('zoomin', 20)}</button>
      <button data-act="out" title="${esc(t('Verkleinern (−)'))}" aria-label="${esc(t('Verkleinern (−)'))}">${icon('zoomout', 20)}</button>
      <button data-act="fit" title="${esc(fitTip)}" aria-label="${esc(fitTip)}">${icon('fit', 18)}</button>
    </div>
    <div class="tree-sheet" role="dialog" aria-modal="false" aria-labelledby="tree-sheet-name" hidden>
      <div class="ts-grip" aria-hidden="true"></div>
      <div class="ts-head">
        <div class="ts-photo"></div>
        <div class="ts-text"><div class="ts-name" id="tree-sheet-name"></div><div class="ts-dates"></div></div>
        <button class="icon-btn ts-close" data-sheet="close" title="${esc(t('Schließen'))}" aria-label="${esc(t('Schließen'))}">${icon('close', 18)}</button>
      </div>
      <div class="ts-more"></div>
      <div class="ts-actions">
        <button class="btn" data-sheet="center">${icon('tree', 16)}<span>${esc(t('Hier zentrieren'))}</span></button>
        <button class="btn" data-sheet="family">${icon('family', 16)}<span>${esc(t('Familienansicht'))}</span></button>
        <button class="btn primary" data-sheet="details">${icon('user', 16)}<span>${esc(t('Details'))}</span></button>
      </div>
    </div>
  </div>`;
  const wrap = el.querySelector('.tree-wrap');
  const bar = el.querySelector('.tree-bar');
  const vp = el.querySelector('.tree-viewport');
  const stage = el.querySelector('.tree-stage');
  const cards = el.querySelector('.tree-cards');
  const zv = el.querySelector('.zoom-val');
  let lod = null;
  const pz = panZoom(vp, stage, {
    min: 0.03, max: 2.5,
    onChange: tf => {
      zv.textContent = pct(tf.k);
      // Detailstufe: bei kleinem Zoom Daten aus, Namen größer – so bleibt die Übersicht lesbar
      const low = tf.k < LOD_K;
      if (low !== lod) {
        lod = low;
        if (low && cards.contains(document.activeElement)) focusViewport(vp); // „−“ verschwindet in der Übersicht
        cards.classList.toggle('lod-low', low);
      }
    },
  });
  V = { el, root, pz, layout: null, offs: [], sheetPid: null };
  draw();
  initialView();

  const levelsBtn = bar.querySelector('.tb-levels-btn');
  const setLevels = open => {
    bar.classList.toggle('levels-open', open);
    levelsBtn.setAttribute('aria-expanded', String(open));
  };
  const act = {
    in: () => pz.zoomBy(1.25),
    out: () => pz.zoomBy(0.8),
    reset: () => { const t = pz.get(); const { w, h } = pz.size(); const sx = (w / 2 - t.x) / t.k, sy = (h / 2 - t.y) / t.k; pz.centerOn(sx, sy, 1, true); },
    fit: () => pz.fit(V.layout.bounds, { pad: isNarrow() ? 20 : 40, maxK: 1.2, anim: true }),
    center: () => { const r = rootBox(); pz.centerOn(r.x, r.y, Math.max(pz.get().k, 0.7), true); },
    home: () => { const sp = St.startPerson(); if (sp) window.FT.go(`#/tree/${sp.id}`); },
    levels: () => setLevels(!bar.classList.contains('levels-open')),
  };
  // Leiste und schwebende Zoomknöpfe
  wrap.addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (b && (bar.contains(b) || b.closest('.tree-fab'))) act[b.dataset.act]?.();
  });
  bar.addEventListener('change', e => {
    const s = e.target.closest('[data-opt]');
    if (!s) return;
    pref[s.dataset.opt] = +s.value;
    ls.set(`ft.tree.${s.dataset.opt}`, s.value);
    // neue Ebenenzahl gilt für alle Zweige – einzeln auf- oder zugeklappte vergessen
    const F = foldOf(V.root);
    for (const x of s.dataset.opt === 'up' ? [F.openUp, F.closedUp] : [F.openDown, F.closedDown]) x.clear();
    draw();
  });
  // „Ebenen“-Fenster: Tippen außerhalb oder Escape schließt
  const onDocDown = e => { if (bar.classList.contains('levels-open') && !e.target.closest('.tb-levels, .tb-levels-btn')) setLevels(false); };
  document.addEventListener('pointerdown', onDocDown, true);
  V.offs.push(() => document.removeEventListener('pointerdown', onDocDown, true));

  // Zuletzt benutzter Zeiger: Finger (oder Stift) → Karte von unten, Maus → auswählen/Doppelklick
  let lastPtr = null;
  vp.addEventListener('pointerdown', e => { lastPtr = e.pointerType; }, true);
  const touchy = () => (lastPtr ? lastPtr !== 'mouse' : isCoarse());

  vp.addEventListener('click', e => {
    const more = e.target.closest('.tree-more');
    if (more) { e.stopPropagation(); toggleFold(more.dataset.fold, more.dataset.key); return; }
    const card = e.target.closest('.tcard');
    if (!card) { if (touchy()) closeSheet(); return; } // Tipp daneben schließt die Karte
    const pid = card.dataset.pid;
    if (touchy()) {
      // zweiter Tipp auf die Person der offenen Karte → in die Mitte
      if (V.sheetPid === pid) { centerPerson(pid); return; }
      St.setCurrent(pid);
      updateSelection();
      openSheet(pid);
      return;
    }
    St.setCurrent(pid);
    updateSelection();
  });
  vp.addEventListener('dblclick', e => {
    const card = e.target.closest('.tcard');
    if (!card || e.target.closest('.tree-more') || touchy()) return;
    e.preventDefault();
    centerPerson(card.dataset.pid);
  });

  // Karte von unten: Knöpfe, Herunterwischen, Escape
  const sheet = el.querySelector('.tree-sheet');
  sheet.addEventListener('click', e => {
    const b = e.target.closest('[data-sheet]');
    const pid = V?.sheetPid;
    if (!b || !pid) return;
    const a = b.dataset.sheet;
    if (a === 'close') closeSheet();
    else if (a === 'center') centerPerson(pid);
    else if (a === 'family') { closeSheet(); window.FT.openPerson(pid, { view: 'family' }); }
    else if (a === 'details') {
      closeSheet();
      St.setCurrent(pid);
      // Bearbeitungsleiste öffnen (am Handy als Vollbild); ist sie schon offen, zeigt sie die Person bereits
      if (!document.getElementById('app')?.classList.contains('with-inspector')) document.getElementById('btn-inspector')?.click();
    }
  });
  let swipe = null;
  sheet.addEventListener('pointerdown', e => { if (!e.target.closest('button')) swipe = { id: e.pointerId, y: e.clientY }; });
  sheet.addEventListener('pointermove', e => {
    if (!swipe || swipe.id !== e.pointerId) return;
    const dy = Math.max(0, e.clientY - swipe.y);
    sheet.style.transform = dy ? `translateY(${dy}px)` : '';
  });
  const endSwipe = e => {
    if (!swipe || swipe.id !== e.pointerId) return;
    const dy = e.clientY - swipe.y;
    swipe = null;
    sheet.style.transform = '';
    if (dy > 50) closeSheet();
  };
  sheet.addEventListener('pointerup', endSwipe);
  sheet.addEventListener('pointercancel', endSwipe);
  const onEsc = e => {
    if (e.key !== 'Escape' || document.querySelector('.modal-wrap')) return;
    if (bar.classList.contains('levels-open')) { setLevels(false); levelsBtn.focus(); return; }
    if (V?.sheetPid) closeSheet();
  };
  document.addEventListener('keydown', onEsc);
  V.offs.push(() => document.removeEventListener('keydown', onEsc));

  // Tab auf einen Knopf außerhalb des Bildes: Baum dorthin verschieben – der Browser rollt sonst die Fläche unter der
  // eigenen Verschiebung (und das nur nach rechts und unten)
  const unscroll = () => { if (vp.scrollLeft || vp.scrollTop) vp.scrollTo(0, 0); };
  vp.addEventListener('scroll', unscroll);
  vp.addEventListener('focusin', e => {
    unscroll();
    if (!e.target.matches('.tree-more:focus-visible')) return;
    const b = e.target.getBoundingClientRect(), r = vp.getBoundingClientRect(), rim = 40;
    const dx = Math.max(0, r.left + rim - b.left) - Math.max(0, b.right - r.right + rim);
    const dy = Math.max(0, r.top + rim - b.top) - Math.max(0, b.bottom - r.bottom + rim);
    const tf = pz.get();
    if (dx || dy) pz.set({ x: tf.x + dx, y: tf.y + dy, k: tf.k });
  });
  const userFocus = () => vp.classList.remove('auto-focus');
  vp.addEventListener('keydown', userFocus);
  vp.addEventListener('blur', () => { if (document.activeElement !== vp) userFocus(); }); // nicht beim Fensterwechsel
  vp.addEventListener('keydown', e => {
    if (e.target.closest('select, input, textarea')) return;
    const t = pz.get();
    const k = { '+': 'in', '=': 'in', '-': 'out', '0': 'fit' }[e.key];
    if (k) { e.preventDefault(); act[k](); return; }
    const mv = { ArrowLeft: [80, 0], ArrowRight: [-80, 0], ArrowUp: [0, 80], ArrowDown: [0, -80] }[e.key];
    if (mv) { e.preventDefault(); pz.set({ ...t, x: t.x + mv[0], y: t.y + mv[1] }, true); return; }
    if (e.key === 'Enter' && !e.target.closest('button')) {
      // Karten sind nicht fokussierbar → ausgewählte Person in die Mitte holen (wie Doppelklick)
      const cur = St.currentPerson()?.id;
      if (!cur || !V.layout.cards.some(c => c.id === cur)) return;
      e.preventDefault();
      centerPerson(cur);
    }
  });
  V.offs.push(St.on('select', updateSelection));
  focusTree(el, vp);
  return teardown;
}

/**
 * Nach dem Aufbau den Baum fokussieren (Pfeile, +/−, Enter) – verlässlich auch beim Wechsel aus der offenen
 * Handy-Leiste: Dort ist #view noch kurz inert (die Leiste schließt per „Zurück“) bzw. der angetippte Link der Leiste
 * verschwindet beim Neuzeichnen, und der Fokus landete auf <body>. Gefasst wird nur nach, solange der Fokus nirgends
 * ist (body, #view, entfernter Knoten) – Suche, Dialoge, Baumleiste und die Leiste behalten ihn. Bleibt die Handy-Leiste
 * offen (Baum darunter inert), bekommt sie den Fokus statt <body>.
 */
function focusTree(el, vp, tries = 10) {
  setTimeout(() => {
    if (V?.el !== el || !vp.isConnected) return;
    const ae = document.activeElement;
    if (ae && ae !== document.body && ae !== el && ae.isConnected) return;
    if (!vp.closest('[inert]')) { focusViewport(vp); return; }
    if (tries > 0) { focusTree(el, vp, tries - 1); return; }
    const insp = document.querySelector('#app.with-inspector-phone #inspector');
    if (insp && !insp.closest('[inert]')) insp.focus({ preventScroll: true });
  }, tries === 10 ? 0 : 60);
}

function onChange() {
  if (!V || !V.el.isConnected) return false;
  if (!St.person(V.root)) {
    // Person in der Mitte wurde gelöscht → komplett neu aufbauen
    return false;
  }
  draw();
  return true;
}

export default { title: N_('Interaktiver Baum'), inspector: true, render, onChange };
