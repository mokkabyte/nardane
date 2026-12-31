// To-Dos: Forschungsaufgaben mit Priorität, Fälligkeit und Personenbezug.
import * as St from '../store.js';
import { S } from '../store.js';
import { $, esc, icon, personLink, pickPerson, errorToast, confirmDialog, placeholder } from '../ui.js';
import { saveError, syncFields, once } from '../inspector.js';
import { t, tn, N_ } from '../i18n.js';

const PRIO = { 1: N_('Hoch'), 2: N_('Normal'), 3: N_('Niedrig') };
const state = { show: 'open' };
let redraw = null;

// Aufgaben sind persönlich: Mitglieder sehen und pflegen nur ihre eigenen (Server filtert und prüft),
// daher hier keine weitere Rechte-Unterscheidung.
// Getipptes speichert St.saveField (Warteschlange bei Funkloch); syncFields() setzt es nach dem Neuzeichnen wieder ein.
const saveField = (inp, id, f, delay = 500) => St.saveField('todos', id, { [f]: inp.value }, { delay, source: 'todos', silent: true, base: { [f]: inp.defaultValue } }).catch(saveError);

export default {
  title: N_('To-Dos'),
  inspector: true,
  render(el) {
    el.innerHTML = `<div class="page" style="max-width:980px">
      <div class="panel panel-pad" style="margin-bottom:14px">
        <div class="todo-add todo-page" style="margin:0">
          <input id="td-title" placeholder="${esc(placeholder(t('Neue Aufgabe, z. B. „Nüfus-Auszug für Großvater anfordern“'), t('Neue Aufgabe')))}" aria-label="${esc(t('Neue Aufgabe'))}">
          <select id="td-prio" style="width:110px"><option value="1">${esc(t(PRIO[1]))}</option><option value="2" selected>${esc(t(PRIO[2]))}</option><option value="3">${esc(t(PRIO[3]))}</option></select>
          <button class="btn" id="td-person">${icon('user', 13)} <span>${esc(t('Person …'))}</span></button>
          <button class="btn primary" id="td-add">${icon('plus', 13)} ${esc(t('Hinzufügen'))}</button>
        </div>
      </div>
      <div class="filters"><div class="seg">${[['open', t('Offen')], ['done', t('Erledigt')], ['all', t('Alle')]].map(([k, l]) => `<button data-show="${k}" class="${state.show === k ? 'on' : ''}">${esc(l)}</button>`).join('')}</div><span class="list-count" id="td-count"></span></div><div class="save-status rec-status" role="status" aria-live="polite"></div>
      <div class="list-wrap" style="max-height:none"><table class="list td-table"><thead><tr><th style="width:30px"></th><th>${esc(t('Aufgabe'))}</th><th>${esc(t('Person'))}</th><th>${esc(t('Priorität'))}</th><th>${esc(t('Fällig'))}</th><th></th></tr></thead><tbody id="td-body"></tbody></table></div></div>`;
    const body = $('#td-body', el);
    const draw = () => {
      const todos = S.data.todos
        .filter(x => state.show === 'all' || (state.show === 'open' ? x.status !== 'done' : x.status === 'done'))
        .sort((a, b) => (a.status === 'done') - (b.status === 'done') || a.priority - b.priority || (a.due || '9').localeCompare(b.due || '9'));
      $('#td-count', el).textContent = tn(todos.length, '{n} Aufgabe', '{n} Aufgaben');
      body.innerHTML = todos.map(td => `<tr data-tid="${esc(td.id)}" data-rec="todos:${esc(td.id)}">
          <td><label class="td-check"><input type="checkbox" data-done aria-label="${esc(t('Erledigt'))}" ${td.status === 'done' ? 'checked' : ''}></label></td>
          <td><input data-f="title" aria-label="${esc(t('Aufgabe'))}" value="${esc(td.title)}" style="border-color:transparent;background:transparent;${td.status === 'done' ? 'text-decoration:line-through;color:var(--muted)' : ''}"><input data-f="description" value="${esc(td.description)}" placeholder="${esc(t('Notiz'))}" class="small" style="border-color:transparent;background:transparent;height:22px;color:var(--muted)"></td>
          <td>${td.person_id && St.person(td.person_id) ? personLink(St.person(td.person_id), { dates: false }) : `<button class="btn small ghost" data-link>${icon('user', 12)} ${esc(t('zuordnen'))}</button>`}</td>
          <td data-label="${esc(t('Priorität'))}"><select data-f="priority" class="mini" aria-label="${esc(t('Priorität'))}">${Object.entries(PRIO).map(([k, l]) => `<option value="${k}" ${+k === td.priority ? 'selected' : ''}>${esc(t(l))}</option>`).join('')}</select></td>
          <td data-label="${esc(t('Fällig'))}"><input data-f="due" type="date" aria-label="${esc(t('Fällig'))}" title="${esc(t('Fällig'))}" value="${esc(td.due)}"></td>
          <td><button class="icon-btn sm" data-del title="${esc(t('Löschen'))}" aria-label="${esc(t('Löschen'))}">${icon('trash', 14)}</button></td>
        </tr>`).join('') || `<tr><td colspan="6" class="muted center" style="padding:30px">${esc(state.show === 'open' ? t('Keine offenen Aufgaben') : t('Keine Aufgaben'))}</td></tr>`;
      syncFields();
    };
    draw();
    // Änderungen aus der Bearbeitungsleiste: nur die Liste neu zeichnen – nie unter dem Cursor einer Zeile
    let stale = false;
    const refresh = () => {
      if (body.contains(document.activeElement) && document.activeElement.matches('[data-f]')) stale = true;
      else draw();
    };
    redraw = refresh;
    body.addEventListener('focusout', e => { if (stale && !body.contains(e.relatedTarget)) { stale = false; draw(); } });

    let personId = null;
    $('#td-person', el).onclick = async () => {
      const c = await pickPerson({ title: t('Person für Aufgabe'), allowNew: false });
      if (!c) return;
      personId = c.id;
      $('#td-person span', el).textContent = St.fullName(St.person(c.id));
    };
    const add = async () => {
      const inp = $('#td-title', el), title = inp.value.trim();
      if (!title) return;
      try {
        await once(`todo|new|${title}`, async () => {
          await St.create('todos', { title, priority: +$('#td-prio', el).value, person_id: personId }, { source: 'todos' });
          if (!inp.isConnected || inp.value.trim() !== title) return; // schon die nächste Aufgabe begonnen: Zeile oben so lassen
          inp.value = '';
          $('#td-prio', el).value = '2';
          personId = null;
          $('#td-person span', el).textContent = t('Person …');
        });
      } catch (e) { errorToast(e); }
    };
    $('#td-add', el).onclick = add;
    $('#td-title', el).addEventListener('keydown', e => { if (e.key === 'Enter') add(); });
    el.querySelectorAll('[data-show]').forEach(b => b.onclick = () => {
      state.show = b.dataset.show;
      el.querySelectorAll('[data-show]').forEach(x => x.classList.toggle('on', x === b));
      draw();
    });

    const root = el.firstElementChild;
    root.addEventListener('input', e => {
      const tr = e.target.closest('tr[data-tid]');
      if (tr && e.target.dataset.f && e.target.tagName === 'INPUT' && e.target.type !== 'date') saveField(e.target, tr.dataset.tid, e.target.dataset.f);
    });
    root.addEventListener('change', async e => {
      const tr = e.target.closest('tr[data-tid]');
      if (!tr) return;
      try {
        if (e.target.matches('[data-done]')) await St.update('todos', tr.dataset.tid, { status: e.target.checked ? 'done' : 'open' });
        else if (e.target.dataset.f === 'priority') await St.update('todos', tr.dataset.tid, { priority: +e.target.value });
        else if (e.target.dataset.f === 'due') await saveField(e.target, tr.dataset.tid, 'due', 0);
      } catch (err) { errorToast(err); }
    });
    root.addEventListener('click', async e => {
      const tr = e.target.closest('tr[data-tid]');
      if (!tr) return;
      try {
        if (e.target.closest('[data-del]')) {
          if (await confirmDialog(t('Aufgabe löschen?'), { ok: t('Löschen'), danger: true })) await St.remove('todos', tr.dataset.tid);
        } else if (e.target.closest('[data-link]')) {
          const c = await pickPerson({ title: t('Person zuordnen'), allowNew: false });
          if (c) await St.update('todos', tr.dataset.tid, { person_id: c.id });
        } else if (!e.target.closest('input, select, a, button, label')) {
          const td = S.byId.todos.get(tr.dataset.tid);
          if (td?.person_id) St.setCurrent(td.person_id);
        }
      } catch (err) { errorToast(err); }
    });
    return () => { if (redraw === refresh) redraw = null; };
  },
  onChange(info) {
    if (!['inspector', 'todos'].includes(info.source) || !redraw) return false; // nur die Liste, nicht die Zeile „Neue Aufgabe“
    redraw();
    return true;
  },
};
