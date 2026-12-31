// Personenliste: Suche, Filter, sortierbare Spalten. Am Handy (< 600 px) Karten-Zeilen statt Tabelle.
import * as St from '../store.js';
import { S } from '../store.js';
import { $, $$, esc, avatar, debounce } from '../ui.js';
import { t, N_, compare } from '../i18n.js';
import { fmtDate } from '../dates.js';
import { QUESTIONS, questionsFor } from '../questions.js';
import { persons as personsAt } from './places.js';

const state = { q: '', g: '', living: '', label: '', place: '', missing: '', sort: 'name', desc: false };
const MISSING = ['birthdate', 'parents', 'photo']; // Auswahl aus QUESTIONS für den Filter „Fehlende Angaben“
let redraw = null, lastRoute = null;
const PAGE = 150; // erst rund 150 Zeilen bauen, den Rest beim Scrollen nachladen

const COLS = [
  { key: 'name', label: N_('Name'), get: p => St.sortName(p).toLowerCase() },
  { key: 'birth', label: N_('Geburt'), get: p => St.birthEvent(p)?.date_sort || '' },
  { key: 'bplace', label: N_('Geburtsort'), get: p => St.eventPlace(St.birthEvent(p), { short: true }).toLowerCase() },
  { key: 'death', label: N_('Tod'), get: p => St.deathEvent(p)?.date_sort || '' },
  { key: 'age', label: N_('Alter'), get: p => St.age(p) ?? -1 },
  { key: 'parents', label: N_('Eltern'), get: p => { const x = St.parentsOf(p.id); return [x.father, x.mother].filter(Boolean).map(St.fullName).join(' & ').toLowerCase(); } },
];

const mq = q => { try { return matchMedia(q); } catch { return { matches: false, addEventListener() {}, removeEventListener() {} }; } };
const cardsMq = mq('(max-width: 600px)');
const narrowMq = mq('(max-width: 860px)');
const coarse = () => mq('(pointer: coarse)').matches;

/** „* 1920 · † 1990“ für die Karten-Zeile */
function yearsLine(p) {
  const b = St.birthEvent(p), by = St.birthYear(p), dy = St.deathYear(p);
  const parts = [];
  if (by != null) parts.push(`${b?.type === 'BIRT' ? '*' : '~'} ${by}`);
  if (dy != null) parts.push(`† ${dy}`);
  else if (St.deathEvent(p) || (!St.isLiving(p) && St.lifeStatus(p).certain)) parts.push('†');
  return parts.join(' · ');
}

/** Orte für den Filter, häufigste zuerst: „Mainz (12)“; bei gleichen Ortsnamen der ganze Ort. */
function placeOptions() {
  const list = S.data.places.map(pl => ({ pl, n: personsAt(pl.id).length, name: St.placeName(pl, { short: true }) })).filter(x => x.n && x.name);
  const names = new Map();
  for (const x of list) names.set(x.name, (names.get(x.name) || 0) + 1);
  return list.sort((a, b) => b.n - a.n || compare(a.name, b.name))
    .map(({ pl, n, name }) => `<option value="${esc(pl.id)}">${esc(names.get(name) > 1 ? St.placeName(pl) : name)} (${n})</option>`).join('');
}

const nameHtml = p => `<b>${esc(p.last_name || '')}</b>${p.last_name && p.first_name ? ', ' : ''}${esc(p.first_name || (p.last_name ? '' : t('Unbenannt')))}`;
const labelChip = lab => (lab ? `<span class="chip"><i style="background:${esc(lab.color)}"></i>${esc(lab.title)}</span>` : '');

function rowHtml(p, cur) {
  const b = St.birthEvent(p), d = St.deathEvent(p), par = St.parentsOf(p.id), lab = St.label(p.label_id);
  return `<tr data-pid="${esc(p.id)}" class="${p.id === cur ? 'on' : ''}">
    <td><div class="cell-person">${avatar(p, 26)}<a class="plink" href="#/family/${esc(p.id)}">${nameHtml(p)}</a>${labelChip(lab)}${p.bookmarked ? ' ★' : ''}</div></td>
    <td>${esc(fmtDate(b?.date))}</td>
    <td>${esc(St.eventPlace(b, { short: true }))}</td>
    <td>${esc(fmtDate(d?.date) || (St.isLiving(p) ? '' : '†'))}</td>
    <td>${St.age(p) ?? ''}</td>
    <td class="muted small">${[par.father, par.mother].filter(Boolean).map(x => esc(St.fullName(x))).join(' & ')}</td>
  </tr>`;
}

function cardHtml(p, cur) {
  const lab = St.label(p.label_id);
  const name = `${p.first_name || ''} ${p.last_name || ''}`.trim();
  return `<div class="p-card${p.id === cur ? ' on' : ''}" data-pid="${esc(p.id)}" role="listitem">${avatar(p, 38)}
    <div class="p-card-text"><a class="plink" href="#/family/${esc(p.id)}">${esc(name || t('Unbenannt'))}${p.bookmarked ? ' ★' : ''}</a><small>${esc(yearsLine(p)) || (lab ? '' : '&nbsp;')}</small>${labelChip(lab)}</div></div>`;
}

export default {
  title: N_('Personen'),
  inspector: true,
  render(el, route) {
    // Neu navigiert (nicht nur neu gezeichnet)? Links mit Filter (#/persons?g=M) setzen alle Filter neu,
    // sonst wirkt z. B. ein früheres „Nur lebende“ weiter und die Zahl passt nicht zur Kachel.
    const fresh = route !== lastRoute;
    lastRoute = route;
    if (fresh && [...route.query.keys()].length) Object.assign(state, { q: '', g: route.query.get('g') || '', living: route.query.get('living') || '', label: '', place: route.query.get('place') || '', missing: MISSING.includes(route.query.get('missing')) ? route.query.get('missing') : '' });
    if (state.label && state.label !== '__bm' && !S.byId.labels.has(state.label)) state.label = ''; // Etikett gelöscht
    if (state.place && !personsAt(state.place).length) state.place = ''; // Ort gelöscht oder nicht mehr benutzt
    const sortAttr = key => (state.sort === key ? (state.desc ? 'descending' : 'ascending') : 'none');
    el.innerHTML = `<div class="page">
      <div class="filters">
        <input type="search" id="pf-q" placeholder="${esc(t('Name, Geburtsjahr, Ort …'))}" aria-label="${esc(t('Name, Geburtsjahr, Ort …'))}" value="${esc(state.q)}">
        <button class="btn small pf-ftoggle" id="pf-ftoggle" aria-expanded="false" aria-controls="pf-more"></button>
        <div class="pf-more" id="pf-more">
          <select id="pf-g"><option value="">${esc(t('Alle Geschlechter'))}</option><option value="M">${esc(t('Männer'))}</option><option value="F">${esc(t('Frauen'))}</option><option value="U">${esc(t('Unbekannt'))}</option></select>
          <select id="pf-l"><option value="">${esc(t('Lebend & verstorben'))}</option><option value="1">${esc(t('Nur lebende'))}</option><option value="0">${esc(t('Nur verstorbene'))}</option></select>
          <select id="pf-lab"><option value="">${esc(t('Alle Etiketten'))}</option>${S.data.labels.map(l => `<option value="${esc(l.id)}">${esc(l.title)}</option>`).join('')}<option value="__bm">★ ${esc(t('Lesezeichen||Liste'))}</option></select>
          <select id="pf-place" aria-label="${esc(t('Ort'))}"><option value="">${esc(t('Alle Orte'))}</option>${placeOptions()}</select>
          <select id="pf-miss" aria-label="${esc(t('Fehlende Angaben …'))}"><option value="">${esc(t('Fehlende Angaben …'))}</option>${MISSING.map(k => `<option value="${k}">${esc(t(QUESTIONS[k]))}</option>`).join('')}</select>
        </div>
        <span class="list-count" id="pf-count" role="status"></span>
      </div>
      <div class="list-wrap" data-keep-scroll="persons" id="pf-wrap"></div>
    </div>`;
    $('#pf-g', el).value = state.g;
    $('#pf-l', el).value = state.living;
    $('#pf-lab', el).value = state.label;
    $('#pf-place', el).value = state.place;
    $('#pf-miss', el).value = state.missing;

    const wrap = $('#pf-wrap', el);
    let rows = [], shown = 0, io = null, cards = null;
    const ftoggle = $('#pf-ftoggle', el);
    const updateToggle = () => {
      const n = [state.g, state.living, state.label, state.place, state.missing].filter(Boolean).length;
      ftoggle.textContent = n ? t('Filter ({n})', { n }) : t('Filter');
    };

    // Grundgerüst: Tabelle (breit) oder Kartenliste (Handy)
    const frame = () => {
      cards = cardsMq.matches;
      wrap.innerHTML = cards
        ? `<div class="p-cards" id="pf-body" role="list"></div>`
        : `<table class="list"><thead><tr>
          ${COLS.map(c => `<th aria-sort="${sortAttr(c.key)}" class="${state.sort === c.key ? 'sorted' + (state.desc ? ' desc' : '') : ''}"><button type="button" class="th-sort" data-sort="${c.key}">${esc(t(c.label))}</button></th>`).join('')}
        </tr></thead><tbody id="pf-body"></tbody></table>`;
    };
    const more = () => {
      const body = $('#pf-body', wrap);
      if (!body) return;
      const cur = St.currentPerson()?.id;
      const next = rows.slice(shown, shown + PAGE);
      shown += next.length;
      $('.list-sentinel', body)?.remove();
      body.insertAdjacentHTML('beforeend', next.map(p => (cards ? cardHtml(p, cur) : rowHtml(p, cur))).join('')
        + (shown < rows.length ? (cards ? '<div class="list-sentinel" aria-hidden="true"></div>' : '<tr class="list-sentinel" aria-hidden="true"><td colspan="6"></td></tr>') : ''));
      const s = $('.list-sentinel', body);
      if (s && io) io.observe(s);
    };
    // keepRows: beim Neuzeichnen nach einer Änderung in der Leiste so viele Zeilen wie vorher zeigen (sonst springt die
    // Liste); bei neuer Suche, Filter oder Sortierung wieder nur die ersten rund 150
    const draw = (keepRows = false) => {
      if (!wrap.isConnected) return; // verzögerte Suche nach dem Verlassen der Ansicht
      // Namen haben Vorrang: Erst wenn kein Name passt, zählt auch der Geburtsort – sonst stünden bei „Ada“ alle aus „Adana“ dabei
      let found = state.q.trim() ? St.searchPersons(state.q, Infinity) : null, byPlace = false;
      if (found && !found.length) { found = St.searchPersons(state.q, Infinity, { places: true }); byPlace = found.length > 0; }
      const terms = found && new Set(found.map(p => p.id));
      const here = state.place ? new Set(personsAt(state.place).map(p => p.id)) : null;
      const list = S.data.persons.filter(p => (!terms || terms.has(p.id))
        && (!state.g || p.gender === state.g)
        && (!state.living || String(+St.isLiving(p)) === state.living)
        && (!state.label || (state.label === '__bm' ? p.bookmarked : p.label_id === state.label))
        && (!here || here.has(p.id))
        && (!state.missing || (!p.anonymized && questionsFor(p).some(q => q.key === state.missing))));
      const col = COLS.find(c => c.key === state.sort) || COLS[0];
      const keyed = list.map(p => [col.get(p), p]);
      keyed.sort((a, b) => {
        // Unbenannte („?“) beim Namen immer zuletzt – auch absteigend
        if (col.key === 'name') { const rr = St.nameRank(a[1]) - St.nameRank(b[1]); if (rr) return rr; }
        const ea = a[0] === '' || a[0] === -1, eb = b[0] === '' || b[0] === -1;
        if (ea !== eb) return ea ? 1 : -1;
        const r = typeof a[0] === 'number' ? a[0] - b[0] : compare(a[0], b[0]);
        return state.desc ? -r : r;
      });
      rows = keyed.map(x => x[1]);
      const keep = keepRows === true ? Math.max(PAGE, shown) : PAGE;
      if (cards !== cardsMq.matches) frame();
      const body = $('#pf-body', wrap);
      io?.disconnect();
      body.innerHTML = '';
      shown = 0;
      while (shown < Math.min(keep, rows.length)) more();
      if (!rows.length) body.innerHTML = cards ? `<p class="muted center" style="padding:24px">${esc(t('Keine Treffer'))}</p>` : `<tr><td colspan="6" class="muted center" style="padding:24px">${esc(t('Keine Treffer'))}</td></tr>`;
      const N = { n: rows.length, gesamt: S.data.persons.length };
      $('#pf-count', el).textContent = byPlace ? t('{n} von {gesamt} – nach Geburtsort', N) : t('{n} von {gesamt}', N);
      updateToggle();
    };
    if ('IntersectionObserver' in window) io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) more(); }, { rootMargin: '600px 0px' });
    // Rückfall ohne IntersectionObserver bzw. im Hintergrund: beim Scrollen (Liste oder Seite) nachladen
    const nearEnd = () => { const s = $('.list-sentinel', wrap); if (s && s.getBoundingClientRect().top < innerHeight + 600) more(); };
    wrap.addEventListener('scroll', nearEnd, { passive: true });
    el.addEventListener('scroll', nearEnd, { passive: true });
    frame();
    draw();
    const again = () => draw(true);
    redraw = again;
    const onMq = again;
    cardsMq.addEventListener?.('change', onMq);

    const drawSoon = debounce(draw, 120);
    $('#pf-q', el).addEventListener('input', e => { state.q = e.target.value; drawSoon(); });
    $('#pf-g', el).addEventListener('change', e => { state.g = e.target.value; draw(); });
    $('#pf-l', el).addEventListener('change', e => { state.living = e.target.value; draw(); });
    $('#pf-lab', el).addEventListener('change', e => { state.label = e.target.value; draw(); });
    $('#pf-place', el).addEventListener('change', e => { state.place = e.target.value; draw(); });
    $('#pf-miss', el).addEventListener('change', e => { state.missing = e.target.value; draw(); });
    ftoggle.addEventListener('click', () => {
      const box = $('#pf-more', el), open = !box.classList.contains('open');
      box.classList.toggle('open', open);
      ftoggle.setAttribute('aria-expanded', String(open));
    });
    wrap.addEventListener('click', e => {
      const btn = e.target.closest('.th-sort');
      if (btn) {
        if (state.sort === btn.dataset.sort) state.desc = !state.desc; else { state.sort = btn.dataset.sort; state.desc = false; }
        $$('th', wrap).forEach(x => {
          const k = $('.th-sort', x)?.dataset.sort;
          x.className = k === state.sort ? 'sorted' + (state.desc ? ' desc' : '') : '';
          x.setAttribute('aria-sort', sortAttr(k));
        });
        draw();
        return;
      }
      if (e.target.closest('a')) return; // der Name ist ein Link und öffnet die Person
      const row = e.target.closest('[data-pid]');
      if (!row) return;
      // Am Handy hat die Auswahl keine sichtbare Wirkung (Leiste geschlossen) – dort öffnet ein Tipp direkt
      if (narrowMq.matches) { window.FT.openPerson(row.dataset.pid, { view: 'family' }); return; }
      $$('.on', wrap).forEach(x => x.classList.remove('on'));
      row.classList.add('on');
      St.setCurrent(row.dataset.pid);
    });
    wrap.addEventListener('dblclick', e => {
      const row = e.target.closest('[data-pid]');
      if (row && !e.target.closest('a')) window.FT.openPerson(row.dataset.pid, { view: 'family' });
    });
    // Kein Autofokus bei Touch – sonst springt am Handy sofort die Tastatur auf
    if (fresh && !state.q && !coarse()) setTimeout(() => $('#pf-q', el)?.focus({ preventScroll: true }), 50);
    return () => {
      if (redraw === again) redraw = null;
      io?.disconnect();
      cardsMq.removeEventListener?.('change', onMq);
      el.removeEventListener('scroll', nearEnd);
    };
  },
  onChange(info) {
    // Änderungen aus der Bearbeitungsleiste: nur die Liste neu zeichnen, ohne Fokus/Filter/Scroll zu verlieren
    if (info.source !== 'inspector' || !redraw) return false;
    redraw();
    return true;
  },
};
