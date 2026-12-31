// Ereignisliste: alle Personen- und Familienereignisse chronologisch.
import * as St from '../store.js';
import { S } from '../store.js';
import { $, esc, personLink } from '../ui.js';
import { EVENT_TYPES } from '../types.js';
import { t, tn, N_ } from '../i18n.js';
import { fmtDate } from '../dates.js';

const state = { q: '', type: '', from: '', to: '', desc: false };
let redraw = null;
// Suche wie in searchPersons: türkische Buchstaben/Akzente egal (St.searchTerms), jedes Wort muss vorkommen
const { searchTerms, searchMatches: matches } = St;

function owner(ev) {
  if (ev.person_id) return personLink(St.person(ev.person_id), { dates: false });
  const f = St.family(ev.family_id);
  if (!f) return '';
  return [St.person(f.man_id), St.person(f.woman_id)].filter(Boolean).map(p => personLink(p, { dates: false })).join(' & ');
}
function ownerText(ev) {
  if (ev.person_id) return St.fullName(St.person(ev.person_id));
  const f = St.family(ev.family_id);
  return f ? [St.person(f.man_id), St.person(f.woman_id)].filter(Boolean).map(p => St.fullName(p)).join(' ') : '';
}

export default {
  title: N_('Ereignisse'),
  inspector: true,
  render(el, route) {
    if (route.query.get('type')) state.type = route.query.get('type');
    const used = new Set(S.data.events.map(e => e.type));
    const types = [...new Map(EVENT_TYPES.filter(x => used.has(x.tag)).map(x => [x.tag, { ...x, label: t(x.label) }])).values()];
    el.innerHTML = `<div class="page">
      <div class="filters">
        <input type="search" id="ef-q" placeholder="${esc(t('Person, Ort, Beschreibung …'))}" value="${esc(state.q)}">
        <select id="ef-t"><option value="">${esc(t('Alle Ereignisse'))}</option>${types.map(x => `<option value="${x.tag}">${esc(x.label)}</option>`).join('')}</select>
        <input id="ef-from" type="number" placeholder="${esc(t('von Jahr'))}" style="width:110px" value="${esc(state.from)}">
        <input id="ef-to" type="number" placeholder="${esc(t('bis Jahr'))}" style="width:110px" value="${esc(state.to)}">
        <label class="check"><input type="checkbox" id="ef-desc" ${state.desc ? 'checked' : ''}> ${esc(t('Neueste zuerst'))}</label>
        <span class="list-count" id="ef-count"></span>
      </div>
      <div class="list-wrap" data-keep-scroll="events"><table class="list"><thead><tr><th>${esc(t('Datum'))}</th><th>${esc(t('Ereignis'))}</th><th>${esc(t('Person / Familie'))}</th><th>${esc(t('Ort'))}</th><th>${esc(t('Details'))}</th></tr></thead><tbody id="ef-body"></tbody></table></div>
    </div>`;
    $('#ef-t', el).value = state.type;
    const body = $('#ef-body', el);
    const draw = () => {
      const terms = searchTerms(state.q);
      const from = state.from ? +state.from : null, to = state.to ? +state.to : null;
      let rows = S.data.events.filter(ev => {
        if (state.type && ev.type !== state.type) return false;
        const y = ev.date_sort ? +ev.date_sort.slice(0, 4) : null;
        if (from && (!y || y < from)) return false;
        if (to && (!y || y > to)) return false;
        if (!matches(terms, [ownerText(ev), St.eventPlace(ev), ev.description, ev.value, St.eventLabel(ev)].join(' '))) return false;
        return true;
      });
      rows.sort((a, b) => {
        if (!a.date_sort !== !b.date_sort) return a.date_sort ? -1 : 1;
        const r = (a.date_sort || '').localeCompare(b.date_sort || '');
        return state.desc ? -r : r;
      });
      body.innerHTML = rows.map(ev => `<tr data-pid="${esc(ev.person_id || St.family(ev.family_id)?.man_id || St.family(ev.family_id)?.woman_id || '')}">
        <td style="white-space:nowrap">${esc(fmtDate(ev.date))}</td>
        <td>${esc(St.eventLabel(ev))}</td>
        <td>${owner(ev)}</td>
        <td>${esc(St.eventPlace(ev))}</td>
        <td class="muted small">${esc([ev.value, ev.type !== 'EVEN' ? ev.description : '', ev.cause].filter(Boolean).join(' · '))}</td>
      </tr>`).join('');
      $('#ef-count', el).textContent = tn(rows.length, '{n} Ereignis', '{n} Ereignisse');
    };
    draw();
    redraw = draw;
    $('#ef-q', el).addEventListener('input', e => { state.q = e.target.value; draw(); });
    $('#ef-t', el).addEventListener('change', e => { state.type = e.target.value; draw(); });
    $('#ef-from', el).addEventListener('input', e => { state.from = e.target.value; draw(); });
    $('#ef-to', el).addEventListener('input', e => { state.to = e.target.value; draw(); });
    $('#ef-desc', el).addEventListener('change', e => { state.desc = e.target.checked; draw(); });
    body.addEventListener('click', e => {
      if (e.target.closest('a')) return;
      const tr = e.target.closest('tr[data-pid]');
      if (tr?.dataset.pid) St.setCurrent(tr.dataset.pid);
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
