// Medien: Galerie, Upload per Drag & Drop, Details und Personen-Zuordnung.
import * as St from '../store.js';
import { S } from '../store.js';
import { $, esc, icon, modal, pickPerson, personLink, toast, errorToast, confirmDialog, photoPager } from '../ui.js';
import { uploadMedia, isOwn, saveError, syncFields } from '../inspector.js';
import { t, tn, th, N_ } from '../i18n.js';
import { fmtDate, sortKey } from '../dates.js';

const isImage = m => /^image/.test(m.mime) || /\.(jpe?g|png|gif|webp)$/i.test(m.file);
const state = { q: '', filter: '', sort: 'added' };
// Suche wie in searchPersons: türkische Buchstaben/Akzente egal (St.searchTerms), jedes Wort muss vorkommen
const { searchTerms, searchMatches: matches } = St;
// Titel, die nur ein Dateiname oder eine Kamera-Vorgabe sind (vom Upload übernommen): „IMG_1234“, „20240101_120000“,
// „Bildschirmfoto 2019-…“, „Bild vom 01.01.2020“, „cd1“
const FILE_TITLE = /^(img|dsc|dscn|dcim|pxl|vid|mvimg|wa|photo|image|scan|screenshot|bildschirmfoto|foto|bild|cd)[\s_\-.]?\d|^(bild|foto|photo|image|fotoğraf|resim) (vom|von|from|of)\b|^\d{6,}|^[\w\-]+\.(jpe?g|png|gif|webp|heic|tiff?|pdf)$|^(foto|bild|image|photo|ohne titel|unbenannt)$/i; // i18n-ignore (Erkennungsmuster)
const meaningfulTitle = m => { const s = (m?.title || '').trim(); return s && !FILE_TITLE.test(s) ? s : ''; };
const coupleNames = f => [St.person(f.man_id), St.person(f.woman_id)].filter(Boolean).map(p => St.fullName(p)).join(' & ');
/** Namen zu einem Medium: verknüpfte Personen, bei Familienfotos das Paar („Ali Muster & Ayşe Muster“). */
const linkedNames = mid => (S.mediaLinks.media_id.get(mid) || []).map(l => {
  const p = St.person(l.person_id), f = p ? null : St.family(l.family_id);
  return p ? St.fullName(p) : f ? coupleNames(f) : '';
}).filter(Boolean);
/** Reihenfolge der Galerie: nach Aufnahmejahr (älteste zuerst, ohne Datum am Ende) oder zuletzt Hinzugefügtes zuerst. */
function sorted(rows) {
  const byDate = state.sort === 'date';
  const keyed = rows.map((m, i) => ({ m, i, k: (byDate ? sortKey(m.date) : m.created_at) || '' }));
  keyed.sort((a, b) => (byDate
    ? (!a.k - !b.k) || a.k.localeCompare(b.k) || a.i - b.i
    : b.k.localeCompare(a.k) || b.i - a.i));
  return keyed.map(x => x.m);
}

// Medium ändern: Admin, selbst hochgeladen oder nur mit bearbeitbaren Personen/Familien verknüpft;
// löschen: Admin oder selbst hochgeladen. Zuordnungen pflegen nur an bearbeitbaren Personen.
const linksEditable = mid => {
  const links = S.mediaLinks.media_id.get(mid) || [];
  return links.length > 0 && links.every(l => (l.person_id ? St.can('edit', l.person_id) : l.family_id ? St.can('editFamily', l.family_id) : false));
};
const canEditMedia = m => !!m && (St.can('admin') || (St.can('upload') && (isOwn(m) || linksEditable(m.id))));
const canDeleteMedia = m => !!m && (St.can('admin') || (St.can('upload') && isOwn(m)));
/** Personen, mit denen ein Mitglied ein Foto verknüpfen darf: bearbeitbar oder laut Server freigegeben (Fotos von Vorfahren).
 * Ohne die Fähigkeit 'linkMedia' im Store bleibt es bei den bearbeitbaren Personen. Alle übrigen blendet die Auswahl aus. */
const linkable = id => St.can('edit', id) || St.can('linkMedia', id);
const notLinkable = () => (St.can('admin') ? [] : S.data.persons.filter(p => !linkable(p.id)).map(p => p.id));

function linkedPersons(mid) {
  return (S.mediaLinks.media_id.get(mid) || []).map(l => ({ link: l, p: St.person(l.person_id), f: St.family(l.family_id) }));
}

/**
 * Foto- bzw. Dokument-Dialog. list: Medien-IDs in der angezeigten Reihenfolge (Galerie, Person, Familie) – durch deren
 * Fotos lässt sich mit Knöpfen, Pfeiltasten und Wischen blättern (ein Dokument steht für sich).
 * onClose: z. B. den Familien-Dialog darunter auffrischen.
 */
export function openMedia(mid, { list = [], onClose = null } = {}) {
  const photo = id => { const m = St.media(id); return !!m && isImage(m); };
  const pages = photo(mid) ? [...new Set(list.includes(mid) ? list : [mid, ...list])].filter(photo) : [mid];
  const many = pages.length > 1;
  const render = () => {
    const m = St.media(mid);
    if (!m) return `<p class="muted">${esc(t('Gelöscht.'))}</p>`;
    const links = linkedPersons(mid);
    const edit = canEditMedia(m);
    const pEdit = p => !!p && St.can('edit', p.id);
    // Verknüpfung lösen: Admin, wer die Person bearbeiten darf, oder wer das eigene Foto mit ihr verknüpft hat
    const canUnlink = (p, f) => St.can('admin') || pEdit(p) || (!!p && isOwn(m) && St.can('linkMedia', p.id)) || (!!f && St.can('editFamily', f.id));
    const names = linkedNames(mid).join(', ');
    const alt = meaningfulTitle(m) || (names ? t('Foto von {namen}', { namen: names }) : '');
    return `<div class="media-view" data-rec="media:${esc(mid)}">
      <div class="media-big${many ? ' many' : ''}">${isImage(m) ? `<img src="${esc(St.mediaUrl(m.file))}" alt="${esc(alt)}" draggable="false">` : `<a class="btn" href="${esc(St.mediaUrl(m.file))}" target="_blank" rel="noopener">${icon('link', 14)} ${esc(t('Datei öffnen'))}</a>`}</div>
      ${isImage(m) && !St.offline() ? `<a class="media-orig small" href="${esc(St.mediaUrl(m.file))}" target="_blank" rel="noopener">${icon('link', 13)} ${esc(t('Original öffnen'))}</a>` : ''}
      ${edit ? `<div class="grid2" style="margin-top:12px">
        <label class="field"><span>${esc(t('Titel'))}</span><input data-mf="title" value="${esc(m.title)}"></label>
        <label class="field"><span>${esc(t('Datum'))}</span><input data-mf="date" value="${esc(fmtDate(m.date))}" placeholder="${esc(t('z. B. 1975'))}"></label>
      </div>
      <label class="field"><span>${esc(t('Beschreibung'))}</span><textarea data-mf="description" rows="2">${esc(m.description)}</textarea></label>`
    : `<div style="margin-top:12px"><b>${esc(meaningfulTitle(m) || names || t('Ohne Titel'))}</b>${m.date ? ` <span class="muted">· ${esc(fmtDate(m.date))}</span>` : ''}</div>
      ${m.description ? `<p style="white-space:pre-wrap;margin:6px 0 0">${esc(m.description)}</p>` : ''}`}
      <h4 class="sub">${esc(t('Verknüpft mit'))}</h4>
      ${links.map(({ link, p, f }) => `<div class="rel-row" data-link="${esc(link.id)}"><span class="mv-who">${p ? personLink(p) : f ? th('Familie {namen}', { namen: esc(coupleNames(f)) }) : '—'}</span>
        <span class="mv-act">${p && p.photo_id !== mid && isImage(m) && pEdit(p) ? `<button class="btn small ghost" data-main="${esc(p.id)}">${esc(t('Als Profilbild'))}</button>` : p && p.photo_id === mid ? `<span class="chip">${esc(t('Profilbild'))}</span>` : ''}
        ${canUnlink(p, f) ? `<button class="icon-btn sm" data-unlink title="${esc(t('Zuordnung entfernen'))}" aria-label="${esc(t('Zuordnung entfernen'))}">${icon('close', 13)}</button>` : ''}</span></div>`).join('') || `<p class="muted small">${esc(t('Noch keiner Person zugeordnet'))}</p>`}
      ${St.can('upload') ? `<button class="btn small" data-addlink style="margin-top:6px">${icon('plus', 13)} ${esc(t('Person zuordnen'))}</button>` : ''}
    </div>`;
  };
  const md = modal({
    title: isImage(St.media(mid) || {}) ? t('Foto') : t('Dokument'), body: render(), width: 640, guard: 'none',
    onClose: () => {
      St.flushSaves();
      pager?.stop();
      onClose?.();
    },
    buttons: [...(pages.some(id => canDeleteMedia(St.media(id))) ? [{ label: t('Löschen'), danger: true, onClick: async () => {
      if (!(await confirmDialog(t('Medium löschen? Die Datei wird aus allen Zuordnungen entfernt.'), { ok: t('Löschen'), danger: true }))) return false;
      await St.remove('media', mid);
    } }] : []), { label: canEditMedia(St.media(mid)) || St.can('upload') ? t('Fertig') : t('Schließen'), primary: true }],
  });
  // Kopf und Fuß passend zum gezeigten Foto: „Foto 3 von 12“, „Löschen“ nur, wo erlaubt
  const head = $('.modal-head h3', md.el), del = $('.modal-foot .danger', md.el), done = $('.modal-foot .primary', md.el);
  const refresh = () => {
    md.body.innerHTML = render();
    if (many) { head.textContent = t('Foto {n} von {gesamt}', { n: pages.indexOf(mid) + 1, gesamt: pages.length }); $('.media-big', md.body)?.append(pager.nav); }
    if (del) del.hidden = !canDeleteMedia(St.media(mid));
    done.textContent = canEditMedia(St.media(mid)) || St.can('upload') ? t('Fertig') : t('Schließen');
    syncFields();
  };
  $('.modal-head h3', md.el)?.insertAdjacentHTML('afterend', '<div class="save-status fam-status" role="status" aria-live="polite"></div>');
  // Sicher speichern wie in der Bearbeitungsleiste (Warteschlange bei Funkloch), je Foto getrennt; die Galerie dahinter
  // frischt sich selbst auf
  md.body.addEventListener('input', e => {
    const f = e.target.dataset.mf;
    if (f) St.saveField('media', mid, { [f]: e.target.value }, { delay: 500, source: 'media', silent: true, base: { [f]: e.target.defaultValue } }).catch(saveError);
  });

  // ---------- Blättern: Knöpfe auf dem Foto, Pfeiltasten, Wischen (photoPager in ui.js) ----------
  // Nach dem letzten Foto geht es vorn weiter – so bleibt kein Knopf ohne Wirkung
  const step = d => {
    St.flushSaves(); // Getipptes gehört noch zum bisherigen Foto
    const btn = pager.nav.contains(document.activeElement) ? document.activeElement : null;
    mid = pages[(pages.indexOf(mid) + d + pages.length) % pages.length];
    refresh();
    md.body.scrollTop = 0;
    (btn || $('.modal', md.el)).focus({ preventScroll: true });
  };
  const pager = many ? photoPager(md, step) : null;
  refresh();
  if (many) head.setAttribute('aria-live', 'polite');
  // Nicht gleich ins Titelfeld springen: Am Handy verdeckt sonst die Tastatur das Foto, und die Pfeiltasten blättern nicht
  $('.modal', md.el).focus();
  md.body.addEventListener('click', async e => {
    // Personen-Links: alle offenen Dialoge schließen (sonst blieben sie über der neuen Ansicht stehen)
    if (e.target.closest('a.plink')) { for (const w of [...document.querySelectorAll('body > .modal-wrap')].reverse()) $('[data-close]', w)?.click(); return; }
    try {
      if (e.target.closest('[data-addlink]')) {
        const c = await pickPerson({ title: t('Person zuordnen'), allowNew: false, exclude: notLinkable() });
        if (!c) return;
        const ops = [{ op: 'create', entity: 'media_links', data: { media_id: mid, person_id: c.id, sort: 99 } }];
        // Profilbild nur bei bearbeitbaren Personen setzen (bei Fotos von Vorfahren nur verknüpfen)
        if (!St.person(c.id).photo_id && isImage(St.media(mid)) && St.can('edit', c.id)) ops.push({ op: 'update', entity: 'persons', id: c.id, data: { photo_id: mid } });
        await St.batch(ops);
        refresh();
      } else if (e.target.closest('[data-unlink]')) {
        // Wie in der Bearbeitungsleiste: war es das Profilbild der Person, dieses mit entfernen
        const lid = e.target.closest('[data-link]').dataset.link;
        const lp = St.person(S.byId.media_links.get(lid)?.person_id);
        const ops = [{ op: 'delete', entity: 'media_links', id: lid }];
        if (lp && lp.photo_id === mid) ops.push({ op: 'update', entity: 'persons', id: lp.id, data: { photo_id: null } });
        await St.batch(ops);
        refresh();
      } else if (e.target.closest('[data-main]')) {
        await St.update('persons', e.target.closest('[data-main]').dataset.main, { photo_id: mid });
        refresh();
      }
    } catch (err) { errorToast(err); }
  });
}

/**
 * Vorhandenes Foto wählen (z. B. für eine Familie). first: Personen, deren Fotos zuerst stehen; exclude: Medien-IDs.
 * Rückgabe: Medien-ID oder null.
 */
export function pickMedia({ title = t('Foto wählen'), first = [], exclude = [] } = {}) {
  return new Promise(resolve => {
    let done = false;
    const near = new Set(first), out = new Set(exclude);
    const all = S.data.media.filter(m => isImage(m) && !out.has(m.id));
    const isNear = m => (S.mediaLinks.media_id.get(m.id) || []).some(l => near.has(l.person_id));
    const rows = [...all.filter(isNear), ...all.filter(m => !isNear(m))];
    const md = modal({
      title, width: 560, onClose: () => { if (!done) resolve(null); }, buttons: [{ label: t('Abbrechen') }],
      body: `<input class="search-input" type="search" placeholder="${esc(t('Titel oder Person …'))}" aria-label="${esc(t('Titel oder Person …'))}" autocomplete="off"><div class="media-grid big"></div>`,
    });
    const draw = q => {
      const terms = searchTerms(q);
      $('.media-grid', md.body).innerHTML = rows.filter(m => matches(terms, [m.title, m.description, ...linkedNames(m.id)].join(' '))).map(m => {
        const label = [meaningfulTitle(m), linkedNames(m.id).join(', '), fmtDate(m.date)].filter(Boolean).join(' · ') || t('Ohne Titel');
        return `<button type="button" class="media-tile" data-mid="${esc(m.id)}" title="${esc(label)}" aria-label="${esc(label)}"><img src="${esc(St.mediaUrl(m.thumb || m.file))}" alt="" loading="lazy"></button>`;
      }).join('') || `<p class="muted">${esc(t('Keine Treffer'))}</p>`;
    };
    draw('');
    $('input', md.body).addEventListener('input', e => draw(e.target.value));
    md.body.addEventListener('click', e => {
      const b = e.target.closest('[data-mid]');
      if (!b) return;
      done = true;
      resolve(b.dataset.mid);
      md.close();
    });
    $('.modal', md.el).focus(); // am Handy nicht gleich die Tastatur öffnen
  });
}

export default {
  title: N_('Medien'),
  inspector: false,
  render(el) {
    el.innerHTML = `<div class="page" style="max-width:none">
      ${St.can('upload') ? `<button class="btn primary md-touch-add" id="md-up-touch">${icon('upload', 14)} ${esc(t('Fotos hinzufügen'))}</button><div class="drop-zone" id="md-drop">${icon('upload', 20)}<div>${th('Fotos und Dokumente hierher ziehen oder {knopf}', { knopf: `<button class="btn small" id="md-up">${esc(t('Dateien wählen'))}</button>` })}</div></div>` : ''}
      <div class="filters">
        <input type="search" id="md-q" placeholder="${esc(t('Titel oder Person …'))}" value="${esc(state.q)}">
        <select id="md-f"><option value="">${esc(t('Alle Medien'))}</option><option value="img">${esc(t('Nur Bilder'))}</option><option value="doc">${esc(t('Dokumente & andere'))}</option><option value="free">${esc(t('Ohne Zuordnung'))}</option></select>
        <select id="md-s" aria-label="${esc(t('Sortierung'))}"><option value="added">${esc(t('Zuletzt hinzugefügt'))}</option><option value="date">${esc(t('Nach Aufnahmejahr'))}</option></select>
        <span class="list-count" id="md-count"></span>
      </div>
      <div class="media-lib" id="md-grid"></div>
    </div>`;
    $('#md-f', el).value = state.filter;
    $('#md-s', el).value = state.sort;
    const grid = $('#md-grid', el);
    let shown = []; // Medien-IDs in der gezeigten Reihenfolge – zum Blättern im Foto-Dialog
    const draw = () => {
      const terms = searchTerms(state.q);
      const rows = sorted(S.data.media.filter(m => {
        const links = linkedPersons(m.id);
        if (state.filter === 'img' && !isImage(m)) return false;
        if (state.filter === 'doc' && isImage(m)) return false;
        if (state.filter === 'free' && links.length) return false;
        return matches(terms, [m.title, m.description, ...linkedNames(m.id)].join(' '));
      }));
      shown = rows.map(m => m.id);
      grid.innerHTML = rows.map(m => {
        const names = linkedNames(m.id).join(', ');
        const title = meaningfulTitle(m);
        // Ohne sprechenden Titel: Personenname (+ Datum) als Zeile statt „Ohne Titel“ oder Dateiname
        const main = title || names || t('Ohne Titel');
        const sub = title ? [fmtDate(m.date), names || t('Keine Zuordnung')].filter(Boolean).join(' · ') : names ? fmtDate(m.date) : (m.date ? fmtDate(m.date) : t('Keine Zuordnung'));
        return `<button type="button" class="media-card" data-mid="${esc(m.id)}" aria-label="${esc(main)}">
          <span class="thumb">${isImage(m) ? `<img src="${esc(St.mediaUrl(m.thumb || m.file))}" alt="" loading="lazy">` : `<b class="muted">${esc((m.file.split('.').pop() || '').toUpperCase())}</b>`}</span>
          <span class="meta"><b>${esc(main)}</b><span class="muted">${esc(sub) || '&nbsp;'}</span></span>
        </button>`;
      }).join('') || `<p class="muted">${esc(t('Keine Medien.'))}</p>`;
      $('#md-count', el).textContent = tn(rows.length, '{n} Medium', '{n} Medien');
    };
    draw();
    $('#md-q', el).addEventListener('input', e => { state.q = e.target.value; draw(); });
    $('#md-f', el).addEventListener('change', e => { state.filter = e.target.value; draw(); });
    $('#md-s', el).addEventListener('change', e => { state.sort = e.target.value; draw(); });
    grid.addEventListener('click', e => { const c = e.target.closest('[data-mid]'); if (c) openMedia(c.dataset.mid, { list: shown }); });
    // Titel im Dialog geändert (auch nachgesendet): Galerie auffrischen
    const off = St.on('save', x => { if (x.state === 'saved' && x.entity === 'media') draw(); });
    const drop = $('#md-drop', el);
    if (!drop) return off;
    // Mitglieder laden nur zu einer Person hoch, mit der sie Fotos verknüpfen dürfen (Server verlangt die Verknüpfung) – Admin frei
    const owner = async () => {
      if (St.can('admin')) return null;
      const c = await pickPerson({ title: t('Zu welcher Person gehört die Datei?'), allowNew: false, exclude: notLinkable() });
      return c ? { person_id: c.id } : false;
    };
    const up = async files => {
      const o = await owner();
      if (o === false) return;
      await uploadMedia(o, { files, setPhoto: !!o && St.can('edit', o.person_id) && !St.person(o.person_id)?.photo_id });
    };
    $('#md-up', el).onclick = () => up(null).catch(errorToast);
    // Touch-Geräte: kompakter Knopf statt Ablagefläche (Ziehen gibt es dort nicht)
    const upTouch = $('#md-up-touch', el);
    if (upTouch) upTouch.onclick = () => up(null).catch(errorToast);
    drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', e => {
      e.preventDefault();
      drop.classList.remove('over');
      const files = [...e.dataTransfer.files];
      if (files.length) up(files).catch(errorToast);
      else toast(t('Keine Dateien erkannt'));
    });
    return off;
  },
};
