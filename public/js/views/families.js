// Familienliste: alle Paare/Familien mit Status, Hochzeit und Kinderzahl.
import * as St from '../store.js';
import { S } from '../store.js';
import { $, $$, esc, personLink, inPlace } from '../ui.js';
import { t, tn, N_, compare } from '../i18n.js';
import { fmtDate } from '../dates.js';
import { FAMILY_REL_TYPES } from '../types.js';
import { editFamily } from '../inspector.js';

const state = { q: '', sort: 'man', desc: false, sel: null };
let redraw = null;
// Suche wie in searchPersons: türkische Buchstaben/Akzente egal (St.searchTerms), jedes Wort muss vorkommen
const { searchTerms, searchMatches: matches } = St;

export default {
  title: N_('Familien'),
  inspector: true,
  render(el) {
    const COLS = [
      { key: 'man', label: t('Mann'), get: f => St.sortName(St.person(f.man_id)).toLowerCase() || '~' },
      { key: 'woman', label: t('Frau'), get: f => St.sortName(St.person(f.woman_id)).toLowerCase() || '~' },
      { key: 'type', label: t('Status'), get: f => f.rel_type },
      { key: 'marr', label: t('Hochzeit'), get: f => St.marriageEvent(f)?.date_sort || '' },
      { key: 'kids', label: t('Kinder'), get: f => (S.kids.get(f.id) || []).length },
    ];
    const sortAttr = key => (state.sort === key ? (state.desc ? 'descending' : 'ascending') : 'none');
    el.innerHTML = `<div class="page">
      <div class="filters">
        <input type="search" id="ff-q" placeholder="${esc(t('Partner suchen …'))}" value="${esc(state.q)}">
        <span class="list-count" id="ff-count"></span>
      </div>
      <div class="list-wrap" data-keep-scroll="families"><table class="list"><thead><tr>
        ${COLS.map(c => `<th aria-sort="${sortAttr(c.key)}" class="${state.sort === c.key ? 'sorted' + (state.desc ? ' desc' : '') : ''}"><button type="button" class="th-sort" data-sort="${c.key}">${esc(c.label)}</button></th>`).join('')}<th></th>
      </tr></thead><tbody id="ff-body"></tbody></table></div></div>`;
    const body = $('#ff-body', el);
    const draw = () => {
      const terms = searchTerms(state.q);
      let rows = S.data.families.filter(f => matches(terms, [St.person(f.man_id), St.person(f.woman_id)].filter(Boolean).flatMap(p => [St.fullName(p), ...(S.personNames.get(p.id) || []).flatMap(n => [n.first_name, n.last_name])]).join(' ')));
      const col = COLS.find(c => c.key === state.sort);
      rows = rows.map(f => [col.get(f), f]).sort((a, b) => {
        const r = typeof a[0] === 'number' ? a[0] - b[0] : compare(a[0], b[0]);
        return state.desc ? -r : r;
      }).map(x => x[1]);
      body.innerHTML = rows.map(f => {
        const m = St.marriageEvent(f), rel = FAMILY_REL_TYPES.find(x => x.type === f.rel_type);
        return `<tr data-fid="${esc(f.id)}" class="${f.id === state.sel ? 'on' : ''}">
          <td>${f.man_id ? personLink(St.person(f.man_id)) : '<span class="muted">—</span>'}</td>
          <td>${f.woman_id ? personLink(St.person(f.woman_id)) : '<span class="muted">—</span>'}</td>
          <td>${esc(rel ? t(rel.label) : '')}</td>
          <td>${esc(fmtDate(m?.date))}${m && St.eventPlace(m) ? ` <span class="muted small">${esc(inPlace(St.eventPlace(m, { short: true })))}</span>` : ''}</td>
          <td>${(S.kids.get(f.id) || []).length || ''}</td>
          <td><button class="btn small ghost" data-edit>${esc(St.can('editFamily', f.id) ? t('Bearbeiten') : t('Ansehen'))}</button></td>
        </tr>`;
      }).join('');
      $('#ff-count', el).textContent = tn(rows.length, '{n} Familie', '{n} Familien');
    };
    draw();
    redraw = draw;
    $('#ff-q', el).addEventListener('input', e => { state.q = e.target.value; draw(); });
    $$('.th-sort', el).forEach(btn => btn.addEventListener('click', () => {
      if (state.sort === btn.dataset.sort) state.desc = !state.desc; else { state.sort = btn.dataset.sort; state.desc = false; }
      $$('.th-sort', el).forEach(b => {
        const x = b.closest('th');
        x.className = b.dataset.sort === state.sort ? 'sorted' + (state.desc ? ' desc' : '') : '';
        x.setAttribute('aria-sort', sortAttr(b.dataset.sort));
      });
      draw();
    }));
    body.addEventListener('click', e => {
      const tr = e.target.closest('tr[data-fid]');
      if (!tr) return;
      if (e.target.closest('a')) return;
      if (e.target.closest('[data-edit]')) { editFamily(tr.dataset.fid); return; }
      const f = St.family(tr.dataset.fid);
      const pid = f.man_id || f.woman_id;
      if (pid) St.setCurrent(pid);
      $$('tr.on', body).forEach(x => x.classList.remove('on'));
      tr.classList.add('on');
      state.sel = tr.dataset.fid;
    });
    body.addEventListener('dblclick', e => {
      const tr = e.target.closest('tr[data-fid]');
      if (tr) editFamily(tr.dataset.fid);
    });
    return () => { if (redraw === draw) redraw = null; };
  },
  onChange(info) {
    // Änderungen aus der Bearbeitungsleiste: nur die Tabelle neu zeichnen (Filter, Fokus und Scroll bleiben)
    if (info.source !== 'inspector' || !redraw) return false;
    redraw();
    return true;
  },
};
