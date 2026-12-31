// Statistik: Kennzahlen und Diagramme (SVG/HTML) zum Stammbaum.
import * as St from '../store.js';
import { S } from '../store.js';
import { esc, personLink, emptyState } from '../ui.js';
import { parseDate, yearOf, yearsBetween } from '../dates.js';
import { t, tn, th, N_, locale, fmtNum, compare } from '../i18n.js';
import { NAME } from '../marke.js';

// Ansichtszustand, der Neuzeichnungen überdauert
const state = { noph: true, tables: new Set() };
// Aufräumen der vorherigen Darstellung (app.js ruft cleanup bei Navigation innerhalb derselben Ansicht nicht auf)
let teardown = null;

const fmt = (n, d = 0) => fmtNum(n, { minimumFractionDigits: d, maximumFractionDigits: d });
const fmt1 = n => fmtNum(n, { maximumFractionDigits: 1 });
const SERIES = {
  M: { name: N_('Männer'), cls: 'st-fill-m' },
  F: { name: N_('Frauen'), cls: 'st-fill-f' },
  U: { name: N_('Unbekannt'), cls: 'st-fill-u' },
};
/**
 * Wort zu einer Anzahl, die in einem eigenen Element steht (Tooltip: „12“ + „Männer“, tr „12“ + „erkek“):
 * Mehrzahlform passend zur Zahl, aber ohne die Zahl selbst – aufgerufen als tn(n, '{n} …', '{n} …', { n: '' }).
 */
const word = s => s.replace(/\s+/g, ' ').trim();
const COUNT = {
  M: n => word(tn(n, '{n} Mann', '{n} Männer', { n: '' })),
  F: n => word(tn(n, '{n} Frau', '{n} Frauen', { n: '' })),
  U: n => word(tn(n, '{n} Unbekannt', '{n} Unbekannt', { n: '' })),
};
/** Datenreihe nach Geschlecht mit übersetzter Bezeichnung; count(n) = Wort zur Anzahl im Tooltip. */
const ser = g => ({ name: t(SERIES[g].name), cls: SERIES[g].cls, count: COUNT[g] });
/** Monatsname in der Sprache der Oberfläche (1 = Januar). */
const monthName = m => new Intl.DateTimeFormat(locale(), { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2000, m - 1, 15)));
const gKey = p => (p?.gender === 'M' ? 'M' : p?.gender === 'F' ? 'F' : 'U');
const realBirth = p => St.eventsOf(p.id).find(e => e.type === 'BIRT') || null;
const realDeath = p => St.eventsOf(p.id).find(e => e.type === 'DEAT') || null;
const avg = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);

// ---------- Datenaufbereitung ----------

function compute() {
  const persons = S.data.persons;
  const D = {};
  D.persons = persons.length;
  D.families = S.data.families.length;
  D.g = { M: 0, F: 0, U: 0 };
  for (const p of persons) D.g[gKey(p)]++;
  // Lebensstatus: belegt (Todesereignis bzw. eigenes Geburtsjahr) oder über Angehörige geschätzt
  D.livingSure = 0; D.livingEst = 0; D.livingNoClue = 0; D.dead = 0; D.deadEst = 0;
  for (const p of persons) {
    const s = St.lifeStatus(p);
    if (s.living) {
      if (s.certain) D.livingSure++;
      else { D.livingEst++; if (s.est == null) D.livingNoClue++; }
    } else {
      D.dead++;
      if (!s.certain) D.deadEst++;
    }
  }
  D.deadWithDate = persons.filter(p => realDeath(p)?.date).length;
  D.places = S.data.places.length;
  D.placeEvents = S.data.events.filter(e => e.place_id).length;
  D.media = S.data.media.length;
  D.withPhoto = persons.filter(p => St.photoOf(p)).length;

  // Generationen ab Hauptperson
  const sp = St.startPerson();
  D.start = sp;
  if (sp) {
    const anc = St.ancestors(sp.id, 60), desc = St.descendants(sp.id, 60);
    D.ancGen = anc.size ? Math.max(...anc.values()) : 0;
    D.descGen = desc.size ? Math.max(...desc.values()) : 0;
    D.generations = D.ancGen + 1 + D.descGen;
  }

  // Lebensdauer (nur Personen mit Geburts- und Sterbedatum)
  D.lifes = [];
  for (const p of persons) {
    const b = realBirth(p), d = realDeath(p);
    if (!b?.date || !d?.date) continue;
    const a = yearsBetween(b.date, d.date);
    if (a == null || a < 0 || a > 125) continue;
    D.lifes.push({ p, age: a, g: gKey(p), by: yearOf(b.date) });
  }
  D.lifeAvg = avg(D.lifes.map(x => x.age));
  D.lifeAvgM = avg(D.lifes.filter(x => x.g === 'M').map(x => x.age));
  D.lifeAvgF = avg(D.lifes.filter(x => x.g === 'F').map(x => x.age));
  D.oldest = D.lifes.slice().sort((a, b) => b.age - a.age)[0] || null;
  let oldestLiving = null;
  for (const p of persons) {
    if (!St.isLiving(p)) continue;
    const b = realBirth(p);
    if (!b?.date) continue;
    const a = yearsBetween(b.date);
    if (a != null && a <= 110 && (!oldestLiving || a > oldestLiving.age)) oldestLiving = { p, age: a };
  }
  D.oldestLiving = oldestLiving;

  // Geburten pro Jahrzehnt
  const birthYears = [];
  for (const p of persons) {
    const y = yearOf(St.birthEvent(p)?.date);
    if (y != null) birthYears.push({ y, g: gKey(p) });
  }
  D.birthYears = birthYears;

  // Geburtsmonate (nur genaue Angaben)
  D.months = Array(12).fill(0);
  D.monthsN = 0; D.placeholders = 0;
  for (const p of persons) {
    const b = realBirth(p);
    const pd = parseDate(b?.date);
    if (!pd || pd.q !== '' || !pd.a.m) continue;
    const ph = pd.a.d === 1 && (pd.a.m === 1 || pd.a.m === 7);
    if (ph) D.placeholders++;
    if (ph && state.noph) continue;
    D.months[pd.a.m - 1]++;
    D.monthsN++;
  }

  // Namen
  const surn = new Map();
  for (const p of persons) {
    const n = (p.last_name || '').trim();
    if (!/\p{L}/u.test(n)) continue; // leere oder Platzhalter wie „?“
    const k = n.toLocaleLowerCase('de'); // Gruppierschlüssel – unabhängig von der Sprache der Oberfläche
    const e = surn.get(k) || { label: n, value: 0 };
    e.value++; surn.set(k, e);
  }
  D.surnames = [...surn.values()].sort((a, b) => b.value - a.value || compare(a.label, b.label));
  D.firstNames = { M: [], F: [] };
  for (const g of ['M', 'F']) {
    const m = new Map();
    for (const p of persons) {
      if (p.gender !== g) continue;
      const fn = (p.first_name || '').trim().split(/\s+/)[0];
      if (!/\p{L}/u.test(fn || '')) continue;
      const k = fn.toLocaleLowerCase('de');
      const e = m.get(k) || { label: fn, value: 0 };
      e.value++; m.set(k, e);
    }
    D.firstNames[g] = [...m.values()].sort((a, b) => b.value - a.value || compare(a.label, b.label));
  }

  // Geburtsorte
  const bp = new Map();
  for (const p of persons) {
    const pl = St.place(St.birthEvent(p)?.place_id);
    if (!pl) continue;
    const label = pl.name || St.placeName(pl);
    const k = label.toLocaleLowerCase('de');
    const e = bp.get(k) || { label, value: 0, sub: pl.country || '' };
    e.value++; bp.set(k, e);
  }
  D.birthPlaces = [...bp.values()].sort((a, b) => b.value - a.value || compare(a.label, b.label));

  // Kinder je Familie
  D.kids = Array(11).fill(0);
  let kidSum = 0;
  for (const f of S.data.families) {
    const n = (S.kids.get(f.id) || []).length;
    kidSum += n;
    D.kids[Math.min(10, n)]++;
  }
  D.kidsAvg = D.families ? kidSum / D.families : 0;

  // Alter bei erster Heirat
  const firstMarr = new Map(); // pid → {age, g}
  for (const f of S.data.families) {
    const m = St.marriageEvent(f);
    if (!m?.date) continue;
    for (const pid of [f.man_id, f.woman_id]) {
      const p = St.person(pid);
      const b = p && realBirth(p);
      if (!b?.date) continue;
      const a = yearsBetween(b.date, m.date);
      if (a == null || a < 8 || a > 100) continue;
      const cur = firstMarr.get(pid);
      if (!cur || a < cur.age) firstMarr.set(pid, { age: a, g: gKey(p) });
    }
  }
  D.firstMarr = [...firstMarr.values()];

  // Alter beim ersten Kind (nur leibliche Kinder oder ohne Angabe – Adoptiv-, Pflege- und Stiefkinder zählen nicht)
  D.firstChild = [];
  for (const p of persons) {
    const b = realBirth(p);
    if (!b?.date) continue;
    let min = null;
    for (const f of S.spouseFams.get(p.id) || []) {
      for (const row of S.kids.get(f.id) || []) {
        if (row.relation && !['natural', 'unknown'].includes(row.relation)) continue;
        const c = St.person(row.child_id);
        const cb = c && realBirth(c);
        if (!cb?.date) continue;
        const a = yearsBetween(b.date, cb.date);
        if (a == null || a < 8 || a > 90) continue;
        if (min == null || a < min) min = a;
      }
    }
    if (min != null) D.firstChild.push({ age: min, g: gKey(p) });
  }
  return D;
}

// ---------- Diagramm-Bausteine ----------

let tips = new Map();

function niceScale(vmax, integer = true) {
  if (!(vmax > 0)) return { max: integer ? 4 : 1, step: integer ? 1 : 0.25 };
  const raw = vmax / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  let step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  if (integer) step = Math.max(1, Math.round(step));
  return { max: Math.ceil(vmax / step - 1e-9) * step, step };
}

function barPath(x, yTop, w, h, r) {
  r = Math.max(0, Math.min(r, h, w / 2));
  const yb = yTop + h;
  if (!r) return `M${x},${yb}V${yTop}H${x + w}V${yb}Z`;
  return `M${x},${yb}V${yTop + r}Q${x},${yTop} ${x + r},${yTop}H${x + w - r}Q${x + w},${yTop} ${x + w},${yTop + r}V${yb}Z`;
}
const r1 = v => Math.round(v * 10) / 10;

/**
 * Säulendiagramm (einfach, gruppiert oder gestapelt), gezeichnet in Pixelbreite W.
 * spec: {id, cats:[label], series:[{name, cls, values}], stacked, integer, valueFmt, tipTitle(i), tipExtra(i)}
 */
function columnChart(spec, W) {
  const { id, cats, series, stacked = false, integer = true, valueFmt = v => fmt(v), unit = '' } = spec;
  const H = spec.height || 230;
  const mt = 18, mr = 6, mb = 26, ml = 38;
  const pw = Math.max(80, W - ml - mr), ph = H - mt - mb;
  const n = cats.length;
  const totals = cats.map((_, i) => (stacked
    ? series.reduce((s, se) => s + (se.values[i] || 0), 0)
    : Math.max(0, ...series.map(se => se.values[i] || 0))));
  const { max, step } = niceScale(Math.max(0, ...totals), integer);
  const y = v => mt + ph - (v / max) * ph;
  const band = pw / n;
  let out = '';
  for (let tick = 0; tick <= max + 1e-9; tick += step) {
    const yy = r1(y(tick));
    out += `<line class="${tick === 0 ? 'st-axis' : 'st-gl'}" x1="${ml}" x2="${ml + pw}" y1="${yy}" y2="${yy}"/>`;
    out += `<text class="st-tick" x="${ml - 7}" y="${yy + 4}" text-anchor="end">${esc(fmt(tick, integer ? 0 : step < 1 ? 1 : 0))}</text>`;
  }
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(pw / (spec.labelW || 42)))));
  let maxI = -1, maxV = -1;
  totals.forEach((v, i) => { if (v > maxV) { maxV = v; maxI = i; } });
  cats.forEach((c, i) => {
    const x0 = ml + i * band;
    let g = '';
    if (stacked) {
      const bw = Math.min(24, band * 0.72);
      const bx = r1(x0 + (band - bw) / 2);
      const segs = series.map(se => [se, se.values[i] || 0]).filter(([, v]) => v > 0);
      let acc = 0;
      segs.forEach(([se, v], j) => {
        const yb = y(acc) - (j > 0 ? 2 : 0);
        acc += v;
        const yt = y(acc);
        const h = yb - yt;
        if (h <= 0.4) return;
        g += `<path class="st-bar ${se.cls}" d="${barPath(bx, r1(yt), r1(bw), r1(h), j === segs.length - 1 ? 4 : 0)}"/>`;
      });
    } else {
      const k = series.length, gap = 2;
      const bw = Math.max(2, Math.min(24, (band * 0.78 - gap * (k - 1)) / k));
      let bx = x0 + (band - (bw * k + gap * (k - 1))) / 2;
      for (const se of series) {
        const v = se.values[i] || 0;
        if (v > 0) g += `<path class="st-bar ${se.cls}" d="${barPath(r1(bx), r1(y(v)), r1(bw), r1(y(0) - y(v)), 4)}"/>`;
        bx += bw + gap;
      }
    }
    const tipKey = `${id}:${i}`;
    tips.set(tipKey, {
      title: spec.tipTitle ? spec.tipTitle(i) : c,
      // Zählreihen: Wort passend zur Anzahl („1 Geburt“, tr „12 doğum“), sonst der Name der Reihe
      rows: series.map(se => ({ name: se.count && se.values[i] != null ? se.count(se.values[i]) : se.name, cls: se.cls, value: se.values[i] == null ? '–' : valueFmt(se.values[i], i, se) + unit })),
      extra: spec.tipExtra ? spec.tipExtra(i) : '',
      total: stacked && series.length > 1 ? `${valueFmt(totals[i])}${unit}` : '',
    });
    out += `<g class="st-col" data-tip="${esc(tipKey)}" tabindex="0" role="img" aria-label="${esc(`${c}: ${series.map(se => `${se.name} ${se.values[i] ?? '–'}`).join(', ')}`)}">${g}<rect class="st-hit" x="${r1(x0)}" y="${mt}" width="${r1(band)}" height="${ph + mb - 4}"/></g>`;
    if (i % every === 0) out += `<text class="st-xlab" x="${r1(x0 + band / 2)}" y="${H - 8}" text-anchor="middle">${esc(c)}</text>`;
  });
  // ein einzelner Wert-Label am Maximum (nur bei einer Reihe)
  if (series.length === 1 && maxV > 0) {
    const cx = ml + maxI * band + band / 2;
    out += `<text class="st-vlab" x="${r1(cx)}" y="${r1(y(maxV) - 5)}" text-anchor="middle">${esc(valueFmt(maxV))}</text>`;
  }
  return `<svg class="st-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="group" aria-label="${esc(spec.title || '')}">${out}</svg>`;
}

function hbars(id, rows, { cls = 'st-fill-1', limit = 15, unit = n => word(tn(n, '{n} Person', '{n} Personen', { n: '' })) } = {}) {
  const list = rows.slice(0, limit);
  const max = Math.max(1, ...list.map(r => r.value));
  return `<div class="st-hbars">${list.map((r, i) => {
    const key = `${id}:${i}`;
    tips.set(key, { title: r.label, rows: [{ name: unit(r.value), cls, value: fmt(r.value) }], extra: r.sub || '' });
    return `<div class="st-hbar" data-tip="${esc(key)}" tabindex="0">
      <span class="st-hbar-label" title="${esc(r.label)}">${esc(r.label)}</span>
      <span class="st-hbar-track"><span class="st-hbar-fill ${cls}" style="width:${(r.value / max * 100).toFixed(2)}%"></span></span>
      <span class="st-hbar-val">${fmt(r.value)}</span>
    </div>`;
  }).join('')}</div>`;
}

function legend(series) {
  if (series.length < 2) return '';
  return `<div class="st-legend">${series.map(se => `<span><i class="st-sw ${se.cls}"></i>${esc(se.name)}</span>`).join('')}</div>`;
}

function dataTable(cats, series, { catHead = '', valueFmt = v => fmt(v) } = {}) {
  return `<div class="st-table-wrap"><table class="st-table"><thead><tr><th>${esc(catHead)}</th>${series.map(se => `<th class="num">${esc(se.name)}</th>`).join('')}</tr></thead>
    <tbody>${cats.map((c, i) => `<tr><td>${esc(c)}</td>${series.map(se => `<td class="num">${se.values[i] == null ? '–' : esc(valueFmt(se.values[i]))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

// ---------- Diagramm-Definitionen ----------

function chartDefs(D) {
  const defs = [];
  const monthNames = Array.from({ length: 12 }, (_, i) => monthName(i + 1));
  const birthSeries = values => ({ name: t('Geburten'), cls: 'st-fill-1', count: n => word(tn(n, '{n} Geburt', '{n} Geburten', { n: '' })), values });
  const ageTip = range => t('{range} Jahre', { range });

  // Geburten pro Jahrzehnt
  {
    const ys = D.birthYears.map(x => x.y);
    let cats = [], vals = [];
    if (ys.length) {
      const lo = Math.floor(Math.min(...ys) / 10) * 10, hi = Math.floor(Math.max(...ys) / 10) * 10;
      for (let d = lo; d <= hi; d += 10) { cats.push(`${d}`); vals.push(ys.filter(y => y >= d && y < d + 10).length); }
    }
    defs.push({
      id: 'births', wide: true, title: t('Geburten pro Jahrzehnt'),
      sub: t('{n} von {total} Personen mit bekanntem Geburtsjahr', { n: fmt(ys.length), total: fmt(D.persons) }),
      empty: ys.length < 2 ? t('Für dieses Diagramm sind mindestens zwei Geburtsjahre nötig.') : '',
      catHead: t('Jahrzehnt'),
      chart: { cats, series: [birthSeries(vals)], tipTitle: i => `${cats[i]}–${+cats[i] + 9}`, labelW: 46 },
    });
  }

  // Durchschnittliche Lebensdauer nach Geburtsjahrzehnt
  {
    const by = D.lifes.filter(x => x.by != null);
    let cats = [], sM = [], sF = [], nM = [], nF = [];
    if (by.length) {
      const lo = Math.floor(Math.min(...by.map(x => x.by)) / 10) * 10, hi = Math.floor(Math.max(...by.map(x => x.by)) / 10) * 10;
      for (let d = lo; d <= hi; d += 10) {
        const inD = by.filter(x => x.by >= d && x.by < d + 10);
        const m = inD.filter(x => x.g === 'M').map(x => x.age), f = inD.filter(x => x.g === 'F').map(x => x.age);
        cats.push(`${d}`);
        sM.push(m.length ? r1(avg(m)) : null); sF.push(f.length ? r1(avg(f)) : null);
        nM.push(m.length); nF.push(f.length);
      }
    }
    const nBy = by.length;
    defs.push({
      id: 'lifespan', title: t('Lebensdauer nach Geburtsjahrzehnt'),
      sub: tn(nBy, 'Durchschnittsalter beim Tod · {n} Person mit Geburts- und Sterbedatum', 'Durchschnittsalter beim Tod · {n} Personen mit Geburts- und Sterbedatum', { n: fmt(nBy) }),
      empty: by.length < 3 ? t('Zu wenige Personen mit Geburts- und Sterbedatum.') : '',
      catHead: t('Geburtsjahrzehnt'),
      chart: {
        // Werte sind Durchschnittsalter, keine Anzahlen – im Tooltip daher der Name der Reihe (count: null)
        cats, integer: true, unit: ` ${t('J.')}`,
        series: [{ ...ser('M'), count: null, values: sM }, { ...ser('F'), count: null, values: sF }],
        valueFmt: v => fmt1(v),
        tipTitle: i => t('Geboren {from}–{to}', { from: cats[i], to: +cats[i] + 9 }),
        tipExtra: i => {
          const men = nM[i], women = nF[i];
          return `n = ${tn(men, '{n} Mann', '{n} Männer')}, ${tn(women, '{n} Frau', '{n} Frauen')}`;
        },
      },
    });
  }

  // Sterbealter
  {
    const bins = ['0–9', '10–19', '20–29', '30–39', '40–49', '50–59', '60–69', '70–79', '80–89', '90–99', '100+'];
    const vals = { M: Array(11).fill(0), F: Array(11).fill(0), U: Array(11).fill(0) };
    for (const x of D.lifes) vals[x.g][Math.min(10, Math.floor(x.age / 10))]++;
    const series = ['M', 'F', 'U'].filter(g => g !== 'U' || vals.U.some(Boolean)).map(g => ({ ...ser(g), values: vals[g] }));
    defs.push({
      id: 'deathage', title: t('Sterbealter'), sub: t('Verteilung in Jahrzehnten · Ø {n} Jahre', { n: D.lifeAvg != null ? fmt1(D.lifeAvg) : '–' }),
      empty: D.lifes.length < 3 ? t('Zu wenige Personen mit Geburts- und Sterbedatum.') : '',
      catHead: t('Alter'),
      chart: { cats: bins, series, stacked: true, tipTitle: i => ageTip(bins[i]), labelW: 40 },
    });
  }

  // Nachnamen
  defs.push({
    id: 'surnames', title: t('Häufigste Nachnamen'), sub: tn(D.surnames.length, 'Top 15 von {n} Nachnamen', 'Top 15 von {n} Nachnamen', { n: fmt(D.surnames.length) }),
    empty: !D.surnames.length ? t('Keine Nachnamen erfasst.') : '',
    html: () => hbars('surnames', D.surnames, { limit: 15 }),
    table: () => dataTable(D.surnames.slice(0, 15).map(x => x.label), [{ name: t('Personen'), values: D.surnames.slice(0, 15).map(x => x.value) }], { catHead: t('Nachname') }),
  });

  // Vornamen
  defs.push({
    id: 'firstnames', title: t('Häufigste Vornamen'), sub: t('Jeweils erster Vorname, Top 10'),
    empty: !D.firstNames.M.length && !D.firstNames.F.length ? t('Keine Vornamen erfasst.') : '',
    html: () => {
      const none = `<p class="st-mini-empty">${esc(t('Keine Angaben'))}</p>`;
      return `<div class="st-two">
      <div><h4><i class="st-sw st-fill-m"></i>${esc(t('Männer'))}</h4>${D.firstNames.M.length ? hbars('fnm', D.firstNames.M, { limit: 10, cls: 'st-fill-m' }) : none}</div>
      <div><h4><i class="st-sw st-fill-f"></i>${esc(t('Frauen'))}</h4>${D.firstNames.F.length ? hbars('fnf', D.firstNames.F, { limit: 10, cls: 'st-fill-f' }) : none}</div>
    </div>`;
    },
    table: () => {
      const n = Math.max(Math.min(10, D.firstNames.M.length), Math.min(10, D.firstNames.F.length));
      const rows = Array.from({ length: n }, (_, i) => [D.firstNames.M[i], D.firstNames.F[i]]);
      const count = esc(t('Anzahl'));
      return `<div class="st-table-wrap"><table class="st-table"><thead><tr><th>#</th><th>${esc(t('Männer'))}</th><th class="num">${count}</th><th>${esc(t('Frauen'))}</th><th class="num">${count}</th></tr></thead><tbody>
        ${rows.map(([m, f], i) => `<tr><td>${i + 1}</td><td>${esc(m?.label || '')}</td><td class="num">${m ? fmt(m.value) : ''}</td><td>${esc(f?.label || '')}</td><td class="num">${f ? fmt(f.value) : ''}</td></tr>`).join('')}
      </tbody></table></div>`;
    },
  });

  // Geburtsorte
  {
    const nWithPlace = D.birthPlaces.reduce((s, x) => s + x.value, 0);
    defs.push({
      id: 'birthplaces', title: t('Häufigste Geburtsorte'), sub: tn(nWithPlace, '{n} Person mit Geburtsort', '{n} Personen mit Geburtsort', { n: fmt(nWithPlace) }),
      empty: !D.birthPlaces.length ? t('Noch keine Geburtsorte erfasst.') : '',
      html: () => hbars('birthplaces', D.birthPlaces, { limit: 12 }),
      table: () => dataTable(D.birthPlaces.slice(0, 12).map(x => x.label + (x.sub ? ` (${x.sub})` : '')), [{ name: t('Personen'), values: D.birthPlaces.slice(0, 12).map(x => x.value) }], { catHead: t('Ort') }),
    });
  }

  // Geburtsmonate
  {
    const cats = monthNames.map(m => m.slice(0, 3));
    const exact = tn(D.monthsN, '{n} genaues Geburtsdatum', '{n} genaue Geburtsdaten', { n: fmt(D.monthsN) });
    const hidden = tn(D.placeholders, '{n} vermutlicher Platzhalter (1.1./1.7.) ausgeblendet', '{n} vermutliche Platzhalter (1.1./1.7.) ausgeblendet', { n: fmt(D.placeholders) });
    defs.push({
      id: 'months', title: t('Geburtsmonate'),
      sub: state.noph && D.placeholders ? `${exact} · ${hidden}` : exact,
      empty: D.monthsN < 3 ? t('Zu wenige genaue Geburtsdaten.') : '',
      catHead: t('Monat'),
      note: D.placeholders >= 5 ? t('In türkischen Personenstandsregistern wurde bei unbekanntem Geburtstag häufig der 1. Juli (seltener der 1. Januar) eingetragen. Diese Daten verzerren die Monatsverteilung und lassen sich über den Schalter oben ausblenden.') : '',
      chart: { cats, series: [birthSeries(D.months)], tipTitle: i => monthNames[i], labelW: 30 },
    });
  }

  // Kinder je Familie
  {
    const cats = Array.from({ length: 11 }, (_, i) => (i === 10 ? '10+' : String(i)));
    defs.push({
      id: 'kids', title: t('Kinder je Familie'), sub: tn(D.families, '{n} Familie · Ø {avg} Kinder', '{n} Familien · Ø {avg} Kinder', { n: fmt(D.families), avg: fmt1(D.kidsAvg) }),
      empty: D.families < 1 ? t('Noch keine Familien erfasst.') : '',
      catHead: t('Kinder'),
      chart: {
        cats, labelW: 24,
        series: [{ name: t('Familien'), cls: 'st-fill-1', count: n => word(tn(n, '{n} Familie', '{n} Familien', { n: '' })), values: D.kids }],
        tipTitle: i => tn(i, '{n} Kind', '{n} Kinder', { n: cats[i] }), // i = Anzahl Kinder, Anzeige „10+“
      },
    });
  }

  // Alter bei erster Heirat / beim ersten Kind
  const ageChart = (id, title, list, sM, sF, sub, empty, minN) => {
    const bins = ['< 15', '15–19', '20–24', '25–29', '30–34', '35–39', '40–44', '45–49', '50+'];
    const bi = a => (a < 15 ? 0 : Math.min(8, Math.floor((a - 15) / 5) + 1));
    const v = { M: Array(9).fill(0), F: Array(9).fill(0) };
    for (const x of list) if (x.g !== 'U') v[x.g][bi(x.age)]++;
    const aM = avg(list.filter(x => x.g === 'M').map(x => x.age)), aF = avg(list.filter(x => x.g === 'F').map(x => x.age));
    defs.push({
      id, title,
      sub: list.length ? sub({ m: aM != null ? fmt1(aM) : '–', f: aF != null ? fmt1(aF) : '–', n: fmt(list.length) }) : t('Keine Daten||Werte'),
      empty: list.length < minN ? empty(list.length) : '',
      catHead: t('Alter'),
      chart: { cats: bins, series: [{ ...sM, values: v.M }, { ...sF, values: v.F }], tipTitle: i => ageTip(bins[i]), labelW: 40 },
    });
  };
  ageChart('marriage', t('Alter bei der ersten Heirat'), D.firstMarr, ser('M'), ser('F'),
    P => t('Ø Männer {m} · Frauen {f} Jahre · n = {n}', P),
    n => tn(n, 'Noch zu wenige Daten (ein Fall). Dafür werden Geburtsdaten der Personen und Hochzeitsdaten benötigt.',
      'Noch zu wenige Daten ({n} Fälle). Dafür werden Geburtsdaten der Personen und Hochzeitsdaten benötigt.', { n: fmt(n) }), 3);
  ageChart('firstchild', t('Alter beim ersten Kind'), D.firstChild,
    { name: t('Väter'), cls: SERIES.M.cls, count: n => word(tn(n, '{n} Vater', '{n} Väter', { n: '' })) },
    { name: t('Mütter'), cls: SERIES.F.cls, count: n => word(tn(n, '{n} Mutter', '{n} Mütter', { n: '' })) },
    P => t('Ø Väter {m} · Mütter {f} Jahre · n = {n}', P),
    n => tn(n, 'Noch zu wenige Daten (ein Fall). Dafür werden Geburtsdaten der Personen und ihrer Kinder benötigt.',
      'Noch zu wenige Daten ({n} Fälle). Dafür werden Geburtsdaten der Personen und ihrer Kinder benötigt.', { n: fmt(n) }), 3);
  return defs;
}

// ---------- Kacheln ----------

function tiles(D) {
  const tot = Math.max(1, D.persons);
  const pct = n => (n / tot * 100).toFixed(2);
  const out = [];
  const men = tn(D.g.M, '{n} Mann', '{n} Männer', { n: fmt(D.g.M) });
  const women = tn(D.g.F, '{n} Frau', '{n} Frauen', { n: fmt(D.g.F) });
  const unknown = tn(D.g.U, '{n} unbekannt', '{n} unbekannt', { n: fmt(D.g.U) });
  out.push(`<div class="st-tile">
    <div class="st-tile-label">${esc(t('Personen'))}</div>
    <div class="st-tile-value">${fmt(D.persons)}</div>
    <div class="st-split" role="img" aria-label="${esc([men, women, unknown].join(', '))}">
      ${D.g.M ? `<span class="st-fill-m" style="flex:${pct(D.g.M)}"></span>` : ''}${D.g.F ? `<span class="st-fill-f" style="flex:${pct(D.g.F)}"></span>` : ''}${D.g.U ? `<span class="st-fill-u" style="flex:${pct(D.g.U)}"></span>` : ''}
    </div>
    <div class="st-tile-sub"><span><i class="st-sw st-fill-m"></i>${esc(men)}</span><span><i class="st-sw st-fill-f"></i>${esc(women)}</span>${D.g.U ? `<span><i class="st-sw st-fill-u"></i>${esc(unknown)}</span>` : ''}</div>
  </div>`);
  // Lebend: belegt / vermutlich (geschätzt über Angehörige) / verstorben
  const P = { n: fmt(D.dead), est: fmt(D.deadEst), dated: fmt(D.deadWithDate) };
  let deadText;
  if (D.deadEst && D.deadWithDate) deadText = t('{n} verstorben, davon {est} vermutlich, {dated} mit Sterbedatum', P);
  else if (D.deadEst) deadText = t('{n} verstorben, davon {est} vermutlich', P);
  else if (D.deadWithDate) deadText = t('{n} verstorben, davon {dated} mit Sterbedatum', P);
  else deadText = t('{n} verstorben', P);
  const lifeHint = D.livingNoClue
    ? tn(D.livingNoClue,
      '„Vermutlich“: weder Todesereignis noch eigenes Geburtsjahr erfasst – geschätzt über Angehörige (Nachkommen, Geschwister, Partner, Eltern); {n} Person ganz ohne Anhaltspunkt gilt als vermutlich lebend.',
      '„Vermutlich“: weder Todesereignis noch eigenes Geburtsjahr erfasst – geschätzt über Angehörige (Nachkommen, Geschwister, Partner, Eltern); {n} Personen ganz ohne Anhaltspunkt gelten als vermutlich lebend.',
      { n: fmt(D.livingNoClue) })
    : t('„Vermutlich“: weder Todesereignis noch eigenes Geburtsjahr erfasst – geschätzt über Angehörige (Nachkommen, Geschwister, Partner, Eltern).');
  const A = { living: fmt(D.livingSure), est: fmt(D.livingEst), dead: fmt(D.dead), deadEst: fmt(D.deadEst) };
  const lifeAria = D.deadEst
    ? t('{living} lebend, {est} vermutlich lebend, {dead} verstorben, davon {deadEst} vermutlich', A)
    : t('{living} lebend, {est} vermutlich lebend, {dead} verstorben', A);
  out.push(`<div class="st-tile" title="${esc(lifeHint)}">
    <div class="st-tile-label">${esc(t('Lebend'))}</div>
    <div class="st-tile-value">${fmt(D.livingSure)}${D.livingEst ? ` <small>${esc(t('+ {n} vermutlich', { n: fmt(D.livingEst) }))}</small>` : ''}</div>
    <div class="st-split" role="img" aria-label="${esc(lifeAria)}">
      ${D.livingSure ? `<span class="st-fill-1" style="flex:${pct(D.livingSure)}"></span>` : ''}${D.livingEst ? `<span class="st-fill-est" style="flex:${pct(D.livingEst)}"></span>` : ''}${D.dead ? `<span class="st-fill-u" style="flex:${pct(D.dead)}"></span>` : ''}
    </div>
    <div class="st-tile-sub"><span><i class="st-sw st-fill-1"></i>${esc(t('{n} belegt', { n: fmt(D.livingSure) }))}</span>${D.livingEst ? `<span><i class="st-sw st-fill-est"></i>${esc(t('{n} vermutlich lebend', { n: fmt(D.livingEst) }))}</span>` : ''}<span><i class="st-sw st-fill-u"></i>${esc(deadText)}</span></div>
  </div>`);
  out.push(tile(t('Familien'), fmt(D.families), esc(t('Ø {n} Kinder je Familie', { n: fmt1(D.kidsAvg) }))));
  out.push(tile(t('Orte'), fmt(D.places), esc(tn(D.placeEvents, '{n} Ereignis mit Ortsangabe', '{n} Ereignisse mit Ortsangabe', { n: fmt(D.placeEvents) }))));
  out.push(tile(t('Medien'), fmt(D.media), esc(tn(D.withPhoto, '{n} Person mit Foto', '{n} Personen mit Foto', { n: fmt(D.withPhoto) }))));
  if (D.start) {
    const anc = tn(D.ancGen, '{n} Vorfahrengeneration', '{n} Vorfahrengenerationen', { n: fmt(D.ancGen) });
    const desc = tn(D.descGen, '{n} Nachkommengeneration', '{n} Nachkommengenerationen', { n: fmt(D.descGen) });
    out.push(tile(t('Generationen'), fmt(D.generations), th('{anc} und {desc} ab {name}', { anc: esc(anc), desc: esc(desc), name: esc(St.fullName(D.start)) })));
  }
  // „Jahre“ hinter einer großen Zahl (eigenes Element): Lebensalter mit Mehrzahlform passend zur Zahl
  // (tr „88 yaşında“), beim Durchschnitt eine Dauer (tr „64,8 yıl“)
  const years = n => `<small>${esc(word(tn(n, '{n} Jahr', '{n} Jahre', { n: '' })))}</small>`;
  out.push(tile(t('Ø Lebenserwartung'), D.lifeAvg != null ? `${fmt1(D.lifeAvg)} <small>${esc(t('Jahre'))}</small>` : '–',
    D.lifes.length
      ? esc(t('Männer {m} · Frauen {f} · n = {n}', { m: D.lifeAvgM != null ? fmt1(D.lifeAvgM) : '–', f: D.lifeAvgF != null ? fmt1(D.lifeAvgF) : '–', n: fmt(D.lifes.length) }))
      : esc(t('Noch keine Personen mit Geburts- und Sterbedatum'))));
  if (D.oldest) out.push(tile(t('Höchstes Lebensalter'), `${fmt(D.oldest.age)} ${years(D.oldest.age)}`, personLink(D.oldest.p)));
  if (D.oldestLiving) out.push(tile(t('Älteste lebende Person'), `${fmt(D.oldestLiving.age)} ${years(D.oldestLiving.age)}`, personLink(D.oldestLiving.p, { dates: false })));
  return out.join('');
}
function tile(label, value, sub) {
  return `<div class="st-tile"><div class="st-tile-label">${esc(label)}</div><div class="st-tile-value">${value}</div><div class="st-tile-sub">${sub}</div></div>`;
}

// ---------- Tooltip ----------

function makeTip() {
  const el = document.createElement('div');
  el.className = 'st-tip';
  el.hidden = true;
  el.setAttribute('role', 'tooltip');
  document.body.append(el);
  return el;
}
function fillTip(el, tip) {
  el.textContent = '';
  const h = document.createElement('div');
  h.className = 'st-tip-title';
  h.textContent = tip.title;
  el.append(h);
  for (const r of tip.rows) {
    const row = document.createElement('div');
    row.className = 'st-tip-row';
    const key = document.createElement('i');
    key.className = `st-tip-key ${r.cls || ''}`;
    const v = document.createElement('b');
    v.textContent = r.value;
    const n = document.createElement('span');
    n.textContent = r.name;
    row.append(key, v, n);
    el.append(row);
  }
  if (tip.total) {
    const row = document.createElement('div');
    row.className = 'st-tip-extra';
    row.textContent = t('Gesamt: {total}', { total: tip.total });
    el.append(row);
  }
  if (tip.extra) {
    const row = document.createElement('div');
    row.className = 'st-tip-extra';
    row.textContent = tip.extra;
    el.append(row);
  }
}
function placeTip(el, x, y) {
  el.hidden = false;
  const r = el.getBoundingClientRect();
  let left = x + 14, top = y + 14;
  if (left + r.width > window.innerWidth - 8) left = x - r.width - 14;
  if (top + r.height > window.innerHeight - 8) top = y - r.height - 14;
  el.style.left = `${Math.max(8, left)}px`;
  el.style.top = `${Math.max(8, top)}px`;
}

// ---------- Ansicht ----------

export default {
  title: N_('Statistik'),
  inspector: false,
  render(el) {
    teardown?.();
    teardown = null;
    const root = document.createElement('div');
    root.className = 'page st-page';
    el.innerHTML = '';
    el.append(root);
    if (!S.data.persons.length) {
      root.innerHTML = emptyState(t('Noch keine Daten'), t('Sobald Personen erfasst oder importiert sind, erscheinen hier Kennzahlen und Diagramme.'));
      return;
    }
    tips = new Map();
    const D = compute();
    const defs = chartDefs(D);

    root.innerHTML = `
      <div class="page-head st-head">
        <div><h2>${esc(t('Statistik'))}</h2><p class="muted">${esc(t('{tree} · Stand {date}', { tree: S.settings.tree_name || NAME, date: (St.offline()?.stand || new Date()).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' }) }))}</p></div>
        <label class="check st-filter" title="${esc(t('Geburtsdaten am 1. Januar oder 1. Juli sind häufig Platzhalter für einen unbekannten Tag'))}"><input type="checkbox" data-noph${state.noph ? ' checked' : ''}> ${esc(t('Vermutliche Platzhalter-Daten (1.1./1.7.) bei Geburtsmonaten ausblenden'))}</label>
      </div>
      <div class="st-tiles">${tiles(D)}</div>
      <div class="st-grid">${defs.map(d => `
        <section class="st-card${d.wide ? ' st-wide' : ''}" data-chart="${d.id}">
          <header class="st-card-head">
            <div><h3>${esc(d.title)}</h3><p class="st-sub">${esc(d.sub || '')}</p></div>
            ${d.empty ? '' : `<button class="btn small ghost st-tbl-btn" data-toggle="${d.id}" aria-pressed="${state.tables.has(d.id)}">${esc(state.tables.has(d.id) ? t('Diagramm') : t('Tabelle'))}</button>`}
          </header>
          ${d.empty ? `<div class="st-empty">${esc(d.empty)}</div>` : `${d.chart && !state.tables.has(d.id) ? legend(d.chart.series) : ''}<div class="st-body" data-body="${d.id}"></div>`}
          ${d.note ? `<p class="st-note">${esc(d.note)}</p>` : ''}
        </section>`).join('')}
      </div>`;

    const draw = () => {
      for (const d of defs) {
        if (d.empty) continue;
        const body = root.querySelector(`[data-body="${d.id}"]`);
        if (!body) continue;
        if (state.tables.has(d.id)) {
          body.innerHTML = d.table ? d.table() : dataTable(d.chart.cats, d.chart.series, { catHead: d.catHead, valueFmt: d.chart.valueFmt });
        } else if (d.html) {
          body.innerHTML = d.html();
        } else {
          body.innerHTML = columnChart({ ...d.chart, id: d.id, title: d.title }, Math.max(260, Math.floor(body.clientWidth)));
        }
      }
    };
    draw();

    // Neu zeichnen bei Größenänderung
    let lastW = root.clientWidth;
    let raf = 0;
    const ro = new ResizeObserver(() => {
      if (Math.abs(root.clientWidth - lastW) < 4) return;
      lastW = root.clientWidth;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(draw);
    });
    ro.observe(root);

    const tip = makeTip();
    let tipKey = null;
    const showFor = (target, x, y) => {
      const data = tips.get(target.dataset.tip);
      if (!data) return;
      if (tipKey !== target.dataset.tip) { fillTip(tip, data); tipKey = target.dataset.tip; }
      placeTip(tip, x, y);
    };
    const hide = () => { tip.hidden = true; tipKey = null; };
    root.addEventListener('pointermove', e => {
      const hit = e.target.closest('[data-tip]');
      if (!hit) return hide();
      showFor(hit, e.clientX, e.clientY);
    });
    root.addEventListener('pointerleave', hide);
    root.addEventListener('focusin', e => {
      const hit = e.target.closest('[data-tip]');
      if (!hit) return;
      const r = hit.getBoundingClientRect();
      showFor(hit, r.left + r.width / 2, r.top);
    });
    root.addEventListener('focusout', hide);
    root.addEventListener('click', e => {
      const b = e.target.closest('[data-toggle]');
      if (b) {
        const id = b.dataset.toggle;
        if (state.tables.has(id)) state.tables.delete(id); else state.tables.add(id);
        const card = b.closest('.st-card');
        b.textContent = state.tables.has(id) ? t('Diagramm') : t('Tabelle');
        b.setAttribute('aria-pressed', String(state.tables.has(id)));
        const def = defs.find(x => x.id === id);
        const lg = card.querySelector('.st-legend');
        if (state.tables.has(id)) lg?.remove();
        else if (def?.chart && !lg) card.querySelector('.st-body').insertAdjacentHTML('beforebegin', legend(def.chart.series));
        hide();
        draw();
        return;
      }
      const a = e.target.closest('a[data-pid]');
      if (a) { e.preventDefault(); window.FT.openPerson(a.dataset.pid); }
    });
    root.addEventListener('change', e => {
      if (e.target.matches('[data-noph]')) {
        state.noph = e.target.checked;
        window.FT.go(location.hash || '#/stats');
      }
    });
    teardown = () => { ro.disconnect(); cancelAnimationFrame(raf); tip.remove(); teardown = null; };
    return teardown;
  },
};
