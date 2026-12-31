// Quellen: Liste, Quellendetails und wer sie zitiert.
import * as St from '../store.js';
import { S } from '../store.js';
import { $, $$, esc, icon, personLink, errorToast, confirmDialog, emptyState, promptDialog } from '../ui.js';
import { saveError, syncFields } from '../inspector.js';
import { t, tn, th, N_, compare } from '../i18n.js';
import { fmtDate } from '../dates.js';

const state = { q: '', sel: null };
// Suche wie in searchPersons: türkische Buchstaben/Akzente egal (St.searchTerms), jedes Wort muss vorkommen
const { searchTerms, searchMatches: matches } = St;
const narrow = () => { try { return matchMedia('(max-width: 860px)').matches; } catch { return false; } };
// Quellen ändern/löschen: Admin; Mitglieder mit Recht zum Anlegen nur selbst angelegte (siehe docs/PERMISSIONS.md)
const isOwn = r => !!r?.created_by && r.created_by === St.me()?.user?.id;
const canEditSource = s => St.can('admin') || (St.can('add') && isOwn(s));
const FIELDS = [
  ['title', N_('Titel')], ['author', N_('Autor / Aussteller')], ['publication', N_('Veröffentlichung / Ausstellungsdatum')],
  ['repository', N_('Archiv / Aufbewahrungsort')], ['call_number', N_('Signatur / Aktenzeichen')], ['url', N_('Link (URL)')],
];

/** Quelle als Leseansicht (Titel, Angaben, Abschrift, Notizen). */
function readOnly(s) {
  const rows = FIELDS.filter(([k]) => k !== 'url' && s[k]);
  return `${rows.length ? `<table class="list" style="margin-bottom:8px"><tbody>${rows.map(([k, l]) => `<tr><td class="muted small" style="width:40%">${esc(t(l))}</td><td>${esc(s[k])}</td></tr>`).join('')}</tbody></table>` : ''}
    ${s.text ? `<h4 class="sub">${esc(t('Text / Abschrift'))}</h4><p style="white-space:pre-wrap">${esc(s.text)}</p>` : ''}
    ${s.notes ? `<h4 class="sub">${esc(t('Notizen'))}</h4><p style="white-space:pre-wrap">${esc(s.notes)}</p>` : ''}`;
}

export default {
  title: N_('Quellen'),
  inspector: false,
  render(el, route) {
    if (route.arg) state.sel = route.arg;
    el.innerHTML = `<div class="page" style="max-width:none">
      <div class="split">
        <div>
          <div class="filters"><input type="search" id="sc-q" placeholder="${esc(t('Quelle suchen …'))}" value="${esc(state.q)}">${St.can('add') ? `<button class="btn small primary" id="sc-new">${icon('plus', 13)} ${esc(t('Neue Quelle'))}</button>` : ''}</div>
          <div class="list-wrap" data-keep-scroll="sources"><table class="list"><thead><tr><th>${esc(t('Titel'))}</th><th>${esc(t('Angaben'))}</th></tr></thead><tbody id="sc-body"></tbody></table></div>
        </div>
        <div class="panel panel-pad detail" id="sc-detail"></div>
      </div></div>`;
    const body = $('#sc-body', el);
    const draw = () => {
      const terms = searchTerms(state.q);
      const rows = S.data.sources.filter(s => matches(terms, [s.title, s.author, s.repository, s.call_number].join(' ')))
        .sort((a, b) => compare(a.title, b.title));
      body.innerHTML = rows.map(s => `<tr data-id="${esc(s.id)}" class="${s.id === state.sel ? 'on' : ''}"><td><button type="button" class="cell-btn" data-open>${esc(s.title || t('Ohne Titel'))}</button><div class="muted small">${esc(s.author)}</div></td><td>${(S.citations.source_id.get(s.id) || []).length || ''}</td></tr>`).join('')
        || `<tr><td colspan="2" class="muted center" style="padding:30px">${esc(t('Noch keine Quellen. Quellen belegen deine Angaben – z. B. Geburtsurkunden, Nüfus-Registerauszüge, Familienbücher, Grabsteine oder Gespräche mit Verwandten.'))}</td></tr>`;
    };
    draw();
    const select = id => {
      state.sel = id;
      $$('tr.on', body).forEach(x => x.classList.remove('on'));
      body.querySelector(`tr[data-id="${CSS.escape(id || '')}"]`)?.classList.add('on');
      detail();
    };
    $('#sc-q', el).addEventListener('input', e => { state.q = e.target.value; draw(); });
    body.addEventListener('click', e => {
      const tr = e.target.closest('tr[data-id]');
      if (!tr) return;
      select(tr.dataset.id);
      // Am Handy steht das Detail unter der Liste – dorthin springen
      if (narrow()) $('#sc-detail', el)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    const newBtn = $('#sc-new', el);
    if (newBtn && St.can('admin')) newBtn.onclick = async () => {
      try { const s = await St.create('sources', { title: t('Neue Quelle') }, { silent: true }); draw(); select(s.id); $('#sc-detail [data-f=title]', el)?.select(); } catch (e) { errorToast(e); }
    };
    // Mitglieder: Titel gleich beim Anlegen erfragen (Ändern fremder Quellen ist nicht vorgesehen)
    else if (newBtn) newBtn.onclick = async () => {
      const title = (await promptDialog(t('Neue Quelle'), { label: t('Titel'), placeholder: t('z. B. Geburtsurkunde, Nüfus kayıt örneği') }))?.trim();
      if (!title) return;
      try { const s = await St.create('sources', { title }, { silent: true }); draw(); select(s.id); } catch (e) { errorToast(e); }
    };

    const detail = () => {
      const box = $('#sc-detail', el);
      const s = St.source(state.sel);
      if (!s) { box.innerHTML = emptyState(t('Keine Quelle gewählt'), St.can('add') ? t('Wähle eine Quelle aus der Liste oder lege eine neue an.') : t('Wähle eine Quelle aus der Liste.')); return; }
      const edit = canEditSource(s);
      const cites = S.citations.source_id.get(s.id) || [];
      const citeOwner = c => {
        if (c.person_id) return personLink(St.person(c.person_id));
        if (c.event_id) {
          const ev = S.byId.events.get(c.event_id);
          const who = ev?.person_id ? personLink(St.person(ev.person_id), { dates: false }) : ev ? [St.family(ev.family_id)?.man_id, St.family(ev.family_id)?.woman_id].filter(Boolean).map(i => personLink(St.person(i), { dates: false })).join(' & ') : '';
          return `${ev ? esc(St.eventLabel(ev)) + (ev.date ? ' ' + esc(fmtDate(ev.date)) : '') + ' – ' : ''}${who}`;
        }
        if (c.family_id) return th('Familie {namen}', { namen: [St.family(c.family_id)?.man_id, St.family(c.family_id)?.woman_id].filter(Boolean).map(i => personLink(St.person(i), { dates: false })).join(' & ') });
        return '—';
      };
      box.dataset.rec = `sources:${s.id}`;
      box.innerHTML = `
        <div class="page-head" style="margin-bottom:8px"><h3 style="margin:0">${icon('sources', 16)} ${esc(t('Quelle'))}</h3>${edit ? `<button class="btn small danger" data-del>${icon('trash', 13)} ${esc(t('Löschen'))}</button>` : ''}</div>
        ${edit ? '<div class="save-status rec-status" role="status" aria-live="polite"></div>' : ''}
        ${edit ? FIELDS.map(([k, l]) => `<label class="field"><span>${esc(t(l))}</span><input data-f="${k}" value="${esc(s[k])}"></label>`).join('') : readOnly(s)}
        ${s.url && /^https?:/i.test(s.url) ? `<p><a href="${esc(s.url)}" target="_blank" rel="noopener">${icon('link', 13)} ${esc(t('Link öffnen'))}</a></p>` : ''}
        ${edit ? `<label class="field"><span>${esc(t('Text / Abschrift'))}</span><textarea data-f="text" rows="4">${esc(s.text)}</textarea></label>
        <label class="field"><span>${esc(t('Notizen'))}</span><textarea data-f="notes" rows="2">${esc(s.notes)}</textarea></label>` : ''}
        <h4 class="sub">${esc(t('Zitiert bei ({n})', { n: cites.length }))}</h4>
        ${cites.map(c => `<div class="rel-row">${citeOwner(c)}${c.page ? `<span class="rel-role">${esc(c.page)}</span>` : ''}</div>`).join('') || `<p class="muted small">${esc(t('Noch nirgends angegeben. Quellenangaben fügst du in der Bearbeitungsleiste einer Person hinzu.'))}</p>`}`;
      // Sicher speichern wie in der Bearbeitungsleiste (Warteschlange bei Funkloch); silent: nicht unter dem Cursor neu zeichnen
      box.querySelectorAll('[data-f]').forEach(i => i.addEventListener('input', () => {
        St.saveField('sources', s.id, { [i.dataset.f]: i.value }, { source: 'sources', silent: true, base: { [i.dataset.f]: i.defaultValue } }).catch(saveError);
      }));
      syncFields();
      if (edit) $('[data-del]', box).onclick = async () => {
        const n = cites.length;
        if (!(await confirmDialog(tn(n, 'Quelle „{titel}“ und {n} Quellenangabe löschen?', 'Quelle „{titel}“ und alle {n} Quellenangaben löschen?', { titel: s.title }), { ok: t('Löschen'), danger: true }))) return;
        try { await St.remove('sources', s.id); state.sel = null; } catch (e) { errorToast(e); }
      };
    };
    detail();
    // Gespeichert (auch nachgesendet): Titel in der Liste auffrischen
    return St.on('save', x => { if (x.state === 'saved' && x.entity === 'sources') draw(); });
  },
  onChange: info => !!info.silent,
};
