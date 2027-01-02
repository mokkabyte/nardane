// Vorschläge: Postfach der Administratoren (offen/erledigt, Übernehmen/Ablehnen) und „Meine Vorschläge“ für alle anderen.
// „Übernehmen“ schreibt über die normalen Speicher-Aufrufe (St.batch) – protokolliert und rückgängig machbar – und
// setzt danach den Status. Fotos entscheidet der Administrator einzeln im Foto-Dialog; ob eines übernommen ist, meldet der
// Server (ein Medium verwendet die Datei). Daten kommen aus /api/suggestions (lib/suggestions.mjs).
import * as St from '../store.js';
import { S } from '../store.js';
import { $, esc, avatar, modal, toast, errorToast, emptyState, relTime, fmtDateTime, pickPerson, placeOps, confirmDialog, genderClass, refreshPlaceList, confirmDates, icon, resizeImage, photoPager, kiChip } from '../ui.js';
import { t, th, tn, N_ } from '../i18n.js';
import { fmtDate, normalizeDate } from '../dates.js';
import { FIELDS, fieldLabel, coupleName, currentOf, eventFor, datePreview, openSuggest, suggestionsChanged } from '../suggest.js';

const ui = { filter: 'open' };
let list = null; // zuletzt geladene Vorschläge
let fresh = new Set(); // beim Öffnen neu beantwortete (eigene) – werden einmal hervorgehoben
let loading = null;
let redrawFn = null; // neu zeichnen (aktive Ansicht), für onChange

const STATUS_ADMIN = { open: N_('Offen'), accepted: N_('Übernommen'), rejected: N_('Abgelehnt'), withdrawn: N_('Zurückgezogen') };
const STATUS_MINE = { open: N_('Wird geprüft'), accepted: N_('Übernommen – danke!'), rejected: N_('Abgelehnt'), withdrawn: N_('Zurückgezogen') };

/** Wert zur Anzeige: Datum in der Sprache der Oberfläche, sonst unverändert (Nutzerdaten). */
const showVal = (field, v) => (v && FIELDS[field]?.kind === 'date' ? fmtDate(v) : v || '');

/**
 * Batch-Operationen für „Übernehmen“: setzt den Wert über die normalen Entitäten (Person, Ereignis, Ort, Familie).
 * Fehlt das Ereignis (z. B. noch keine Geburt erfasst), wird es angelegt. Exportiert für Tests.
 */
export function acceptOps(s, value) {
  const ops = [];
  const raw = String(value ?? '');
  const v = raw.trim();
  if (s.field === 'name.first' || s.field === 'name.last') {
    ops.push({ op: 'update', entity: 'persons', id: s.person_id, data: { [s.field === 'name.first' ? 'first_name' : 'last_name']: v } });
    return ops;
  }
  if (s.field === 'notes') {
    const onPerson = s.person_id && St.person(s.person_id);
    ops.push({ op: 'update', entity: onPerson ? 'persons' : 'families', id: onPerson ? s.person_id : s.family_id, data: { notes: raw.trim() } });
    return ops;
  }
  const def = FIELDS[s.field];
  if (!def || s.field === 'other') return ops;
  const [tag, part] = s.field.split('.');
  const target = { personId: s.person_id, familyId: s.family_id };
  const ev = eventFor(s.field, target);
  const data = part === 'date' ? { date: normalizeDate(v) || v } : { place_id: placeOps(v, ops) };
  if (ev) ops.push({ op: 'update', entity: 'events', id: ev.id, data });
  else {
    const owner = def.target === 'family' ? { family_id: s.family_id } : { person_id: s.person_id };
    ops.push({ op: 'create', entity: 'events', data: { ...owner, type: tag, ...data } });
  }
  return ops;
}

/** Existiert das Ziel (noch) im geladenen Datensatz? */
function targetOk(s) {
  const def = FIELDS[s.field];
  if (def?.target === 'family' || (!s.person_id && s.family_id)) return !!St.family(s.family_id);
  return !!St.person(s.person_id);
}

function targetHtml(s) {
  const p = St.person(s.person_id), f = St.family(s.family_id);
  if (p) {
    const ls = St.lifespan(p);
    const famLine = f && FIELDS[s.field]?.target === 'family' ? `<small class="muted">${esc(coupleName(f))}</small>` : '';
    return `<span class="sg-who">${avatar(p, 34)}<span><a href="#/family/${esc(p.id)}" data-pid="${esc(p.id)}" class="${genderClass(p)}">${esc(St.fullName(p))}</a>${ls ? `<small class="muted">${esc(ls)}</small>` : ''}${famLine}</span></span>`;
  }
  if (f) {
    const first = St.person(f.man_id) || St.person(f.woman_id);
    return `<span class="sg-who"><span>${first ? `<a href="#/family/${esc(first.id)}" data-pid="${esc(first.id)}">${esc(coupleName(f))}</a>` : `<b>${esc(coupleName(f))}</b>`}<small class="muted">${esc(t('Familie'))}</small></span></span>`;
  }
  return `<span class="sg-who"><span><b>${esc(s.target_name || t('Unbenannt'))}</b><small class="muted">${esc(t('nicht mehr vorhanden'))}</small></span></span>`;
}

function changeHtml(s) {
  if (s.field === 'other') return '';
  // Offen: aktueller Stand im Stammbaum; entschieden: Stand beim Absenden (sonst stünde nach „Übernehmen“ zweimal derselbe Wert)
  const live = s.status === 'open' && targetOk(s) ? currentOf(s.field, { personId: s.person_id, familyId: s.family_id }) : showVal(s.field, s.current_value);
  const now = s.field === 'notes' ? '' : live;
  return `<div class="sg-change">
    <span class="sg-field">${esc(fieldLabel(s.field))}</span>
    ${s.field === 'notes' ? '' : `${now ? `<span class="sg-old" title="${esc(t('Bisher eingetragen'))}">${esc(now)}</span>` : `<span class="muted">${esc(t('bisher leer'))}</span>`}<span class="sg-arrow" aria-hidden="true">→</span>`}
    ${s.proposed_value ? `<b class="sg-new">${esc(showVal(s.field, s.proposed_value))}</b>` : `<span class="muted">${esc(t('kein neuer Wert'))}</span>`}
  </div>`;
}

/** Fotos, über die noch niemand entschieden hat. */
const openPhotos = s => s.photos.filter(x => x.state === 'open');
/** Kennzeichen am Foto ('' = keines); wer den Vorschlag gesendet hat, erfährt „nicht übernommen“ erst mit der Entscheidung. */
function photoState(s, x) {
  if (x.state === 'taken') return t('Übernommen');
  if (x.state === 'gone') return t('Gelöscht');
  if (s.status !== 'open') return t('Nicht übernommen');
  return x.state === 'skipped' && St.can('admin') ? t('Weggelassen') : '';
}
function photosHtml(s) {
  if (!s.photos.length) return '';
  return `<div class="media-grid big sg-photos">${s.photos.map((x, i) => {
    const st = photoState(s, x), label = t('Foto {n} von {gesamt}', { n: i + 1, gesamt: s.photos.length });
    const chip = st ? `<span class="chip sg-ph-${esc(x.state)}">${esc(st)}</span>` : '';
    return x.state === 'gone' ? `<div class="media-tile sg-photo gone">${chip}</div>`
      : `<button type="button" class="media-tile sg-photo${x.state === 'skipped' && st ? ' off' : ''}" data-photo="${esc(x.id)}" title="${esc(label)}" aria-label="${esc(st ? `${label} – ${st}` : label)}"><img src="${esc(St.mediaUrl(x.file))}" alt="" loading="lazy">${chip}</button>`;
  }).join('')}</div>`;
}
/** Hinweis in den Entscheidungs-Dialogen: Was hier liegen bleibt, verschwindet. */
const leftHint = s => (openPhotos(s).length
  ? `<p class="sg-question">${esc(tn(openPhotos(s).length, 'Ein Foto ist noch nicht übernommen. Es wird frühestens 30 Tage nach dem Erledigen gelöscht.', '{n} Fotos sind noch nicht übernommen. Sie werden frühestens 30 Tage nach dem Erledigen gelöscht.'))}</p>` : '');

function cardHtml(s, admin) {
  const labels = admin && !s.mine ? STATUS_ADMIN : STATUS_MINE;
  const who = admin ? (s.author_name || s.author_email || t('Unbekannt')) : '';
  const when = relTime(s.created_at);
  const meta = admin && !s.mine
    ? th('Von {who} · {when}', { who: `<b>${esc(who)}</b>`, when: `<span title="${esc(fmtDateTime(s.created_at))}">${esc(when)}</span>` })
    : th('Gesendet {when}', { when: `<span title="${esc(fmtDateTime(s.created_at))}">${esc(when)}</span>` });
  const open = s.status === 'open';
  const btns = [];
  if (admin) {
    if (open) {
      const n = targetOk(s) ? openPhotos(s).length : 0;
      if (n) btns.push(`<button class="btn small primary" data-check="${esc(s.id)}">${icon('media', 14)} ${esc(tn(n, 'Foto ansehen und übernehmen', '{n} Fotos ansehen und übernehmen'))}</button>`);
      const structured = s.field !== 'other' && targetOk(s) && (s.proposed_value || s.field === 'notes');
      if (structured) btns.push(`<button class="btn small${n ? '' : ' primary'}" data-accept="${esc(s.id)}">${esc(t('Übernehmen'))}</button>`);
      else btns.push(`<button class="btn small${n ? '' : ' primary'}" data-done="${esc(s.id)}">${esc(t('Als erledigt markieren'))}</button>`);
      btns.push(`<button class="btn small" data-reject="${esc(s.id)}">${esc(t('Ablehnen'))}</button>`);
    } else if (s.status !== 'withdrawn') btns.push(`<button class="btn small ghost" data-reopen="${esc(s.id)}">${esc(t('Wieder öffnen'))}</button>`);
  } else if (open) btns.push(`<button class="btn small ghost" data-withdraw="${esc(s.id)}">${esc(t('Zurückziehen'))}</button>`);
  const pid = St.person(s.person_id)?.id || St.person(St.family(s.family_id)?.man_id)?.id || St.person(St.family(s.family_id)?.woman_id)?.id;
  if (pid) btns.push(`<button class="btn small ghost" data-open="${esc(pid)}">${esc(t('Person öffnen'))}</button>`);
  const answer = s.answer
    ? `<p class="sg-answer"><span class="sg-answer-l">${esc(admin && !s.mine ? t('Antwort an den Absender') : t('Antwort'))}</span>${esc(s.answer)}</p>` : '';
  return `<article class="panel sg-card sg-${esc(s.status)}${fresh.has(s.id) ? ' sg-fresh' : ''}" data-id="${esc(s.id)}">
    <header class="sg-head">${targetHtml(s)}<span class="chip sg-status sg-st-${esc(s.status)}">${fresh.has(s.id) ? `<b>${esc(t('Neu'))}</b> · ` : ''}${esc(t(labels[s.status] || labels.open))}</span></header>
    ${changeHtml(s)}
    ${s.message ? `<p class="sg-msg">${esc(s.message)}</p>` : ''}
    ${photosHtml(s)}
    ${answer}
    <footer class="sg-foot"><span class="small muted">${s.ki ? `${kiChip()} ` : ''}${meta}</span><span class="btn-row">${btns.join('')}</span></footer>
  </article>`;
}

async function load() {
  loading ||= St.api('GET', '/api/suggestions').finally(() => { loading = null; });
  list = await loading;
  return list;
}

/** Antwort an den Absender. Ein KI-Programm bekommt keine, es kann sie nicht lesen. */
function answerField(s, placeholder = '') {
  return s.ki ? '' : `<label class="field"><span>${esc(t('Antwort an den Absender (optional)'))}</span>
    <textarea data-answer rows="3" maxlength="1000" placeholder="${esc(placeholder)}"></textarea></label>`;
}

/** „Übernehmen“: Wert prüfen/anpassen, über St.batch speichern, dann Status setzen. */
function acceptDialog(s, redraw) {
  const def = FIELDS[s.field];
  const target = { personId: s.person_id, familyId: s.family_id };
  const owner = s.person_id && St.person(s.person_id) ? St.person(s.person_id) : St.family(s.family_id);
  const initial = s.field === 'notes'
    ? [String(owner?.notes || '').trim(), s.proposed_value].filter(Boolean).join('\n\n')
    : showVal(s.field, s.proposed_value);
  const cur = s.field === 'notes' ? '' : currentOf(s.field, target);
  const input = def.kind === 'text'
    ? `<textarea data-value rows="6">${esc(initial)}</textarea>`
    : `<input type="text" data-value value="${esc(initial)}" autocomplete="off"${def.kind === 'place' ? ' list="ft-places"' : ''}>`;
  if (def.kind === 'place') refreshPlaceList();
  const m = modal({
    title: t('Vorschlag übernehmen'),
    width: 500,
    body: `<div class="sg-dialog">
      <div class="sg-target">${targetHtml(s)}</div>
      ${s.field !== 'notes' ? `<p class="small muted">${esc(cur ? t('Bisher eingetragen: {value}', { value: cur }) : t('Bisher nichts eingetragen.'))}</p>` : ''}
      <label class="field"><span>${esc(fieldLabel(s.field))}</span>${input}</label>
      <p class="small muted" data-preview aria-live="polite"></p>
      ${leftHint(s)}
      ${answerField(s, t('z. B. „Danke, ist eingetragen!“'))}
      <p class="small muted">${esc(t('Die Änderung erscheint wie jede andere unter „Änderungen“ und lässt sich dort rückgängig machen.'))}</p>
    </div>`,
    buttons: [
      { label: t('Abbrechen') },
      {
        label: t('Übernehmen'), primary: true,
        onClick: async ({ body }) => {
          const value = $('[data-value]', body).value;
          if (!value.trim() && s.field !== 'notes') { toast(t('Bitte einen Wert eingeben.'), 'error'); return false; }
          if (def.kind === 'date' && !(await confirmDates([[fieldLabel(s.field), value, $('[data-value]', body)]]))) return false;
          const ops = acceptOps(s, value);
          if (ops.length) await St.batch(ops, { source: 'suggestion' });
          await St.api('PUT', `/api/suggestions/${encodeURIComponent(s.id)}`, { status: 'accepted', answer: $('[data-answer]', body)?.value || '' });
          toast(t('Übernommen.'), 'ok');
          suggestionsChanged();
          await redraw(true);
        },
      },
    ],
  });
  const inp = $('[data-value]', m.body), prev = $('[data-preview]', m.body);
  const upd = () => { prev.textContent = def.kind === 'date' ? datePreview(inp.value) : ''; };
  inp.addEventListener('input', upd);
  upd();
}

// ---------- Fotos eines Vorschlags ----------

/** Womit ein übernommenes Foto verknüpft wird: Hochzeit und Nikah mit dem Paar, sonst mit der Person. */
function photoTarget(s) {
  const p = St.person(s.person_id), f = St.family(s.family_id);
  return f && (!p || FIELDS[s.field]?.target === 'family') ? { family: f, name: coupleName(f) } : p ? { person: p, name: St.fullName(p) } : null;
}

/** Foto übernehmen: Medium mit derselben Datei anlegen und verknüpfen – ein Vorgang, im Protokoll rückgängig machbar. */
async function takePhoto(s, x, { title = '', main = false } = {}) {
  const { person, family } = photoTarget(s);
  let thumb = x.file;
  try {
    const res = await St.fetchMedia(St.mediaUrl(x.file));
    if (res.ok) thumb = (await St.upload(await resizeImage(await res.blob(), 360), 'thumb.jpg')).file;
  } catch { /* dann zeigen Listen das große Bild */ }
  const own = (person ? S.mediaLinks.person_id.get(person.id) : S.mediaLinks.family_id.get(family.id)) || [];
  const ops = [
    { op: 'create', entity: 'media', data: { title, file: x.file, thumb, mime: x.mime } },
    { op: 'create', entity: 'media_links', data: { media_id: '$0', ...(person ? { person_id: person.id } : { family_id: family.id }), sort: own.length } },
  ];
  if (main && person) ops.push({ op: 'update', entity: 'persons', id: person.id, data: { photo_id: '$0' } });
  await St.batch(ops, { source: 'suggestion' });
}

/** Foto-Dialog: groß ansehen und blättern; Administratoren entscheiden hier über jedes Foto einzeln. */
function photoDialog(sid, pid, redraw) {
  const cur = () => (list || []).find(s => s.id === sid);
  const shown = cur().photos.filter(x => x.state !== 'gone').map(x => x.id);
  const admin = St.can('admin');
  let busy = false;
  const render = () => {
    const s = cur(), x = s.photos.find(y => y.id === pid), st = photoState(s, x), target = photoTarget(s);
    const decide = admin && s.status === 'open' && target;
    const noMain = target?.person && !target.person.photo_id;
    return `<div class="media-view sg-view${decide && x.state === 'open' ? ' decide' : ''}">
      <div class="media-big${shown.length > 1 ? ' many' : ''}"><img src="${esc(St.mediaUrl(x.file))}" alt="${esc(t('Foto'))}" draggable="false"></div>
      <a class="media-orig small" href="${esc(St.mediaUrl(x.file))}" target="_blank" rel="noopener">${icon('link', 13)} ${esc(t('Original öffnen'))}</a>
      ${st ? `<p><span class="chip sg-ph-${esc(x.state)}">${esc(st)}</span></p>` : ''}
      ${s.message ? `<p class="sg-msg">${esc(s.message)}</p>` : ''}
      ${decide && x.state === 'open' ? `<p class="small muted">${th('Wird verknüpft mit: {name}', { name: `<b>${esc(target.name)}</b>` })}</p>
        ${noMain ? `<label class="check"><input type="checkbox" data-pmain> ${esc(t('Auch als Profilbild verwenden'))}</label>` : ''}
        <label class="field"><span>${esc(t('Titel (optional)'))}</span><input type="text" data-ptitle maxlength="200" autocomplete="off"></label>
        <div class="sg-pick"><button type="button" class="btn" data-pskip="1">${esc(t('Weglassen'))}</button><button type="button" class="btn primary" data-ptake>${esc(t('Übernehmen'))}</button></div>`
    : decide && x.state === 'skipped' ? `<div class="sg-pick"><button type="button" class="btn" data-pskip="0">${esc(t('Doch nicht weglassen'))}</button></div>`
      : x.media_id && St.media(x.media_id) ? `<div class="sg-pick"><button type="button" class="btn" data-pmedia="${esc(x.media_id)}">${esc(t('Titel, Datum und Personen ergänzen'))}</button></div>` : ''}
    </div>`;
  };
  const m = modal({
    title: t('Foto'), body: '', width: 640, guard: 'none', focus: 'dialog',
    onClose: () => pager?.stop(),
    buttons: [{ label: admin ? t('Fertig') : t('Schließen') }],
  });
  const head = $('.modal-head h3', m.el);
  head.setAttribute('aria-live', 'polite');
  const draw = () => {
    m.body.innerHTML = render();
    if (pager) { head.textContent = t('Foto {n} von {gesamt}', { n: shown.indexOf(pid) + 1, gesamt: shown.length }); $('.media-big', m.body).append(pager.nav); }
  };
  const go = id => { pid = id; draw(); m.body.scrollTop = 0; $('.modal', m.el).focus({ preventScroll: true }); };
  const pager = shown.length > 1 ? photoPager(m, d => { if (!busy) go(shown[(shown.indexOf(pid) + d + shown.length) % shown.length]); }) : null;
  draw();
  m.body.addEventListener('click', async e => {
    const b = e.target.closest('[data-ptake], [data-pskip], [data-pmedia]');
    if (!b || busy) return;
    if (b.dataset.pmedia) { try { (await import('./media.js')).openMedia(b.dataset.pmedia); } catch (err) { errorToast(err); } return; }
    busy = true;
    for (const x of m.body.querySelectorAll('.sg-pick .btn')) x.disabled = true;
    const title = $('[data-ptitle]', m.body)?.value.trim() || '', main = !!$('[data-pmain]', m.body)?.checked;
    try {
      if (b.matches('[data-ptake]')) {
        await load(); // vielleicht hat ein anderer Administrator das Foto gerade übernommen
        const s = cur(), x = s?.photos.find(y => y.id === pid);
        if (x?.state === 'open' && s.status === 'open' && photoTarget(s)) { await takePhoto(s, x, { title, main }); toast(t('Foto übernommen.'), 'ok'); }
      } else await St.api('PUT', `/api/suggestions/${encodeURIComponent(sid)}/photos/${encodeURIComponent(pid)}`, { skipped: b.dataset.pskip === '1' });
      await redraw(true);
      const s = cur(), left = s ? openPhotos(s) : [];
      if (!m.el.isConnected) return;
      // Weiter zum nächsten offenen Foto; nach dem letzten gleich erledigen, wenn sonst nichts einzutragen ist
      if (left.length) go(b.dataset.pskip === '0' ? pid : left[0].id);
      else {
        m.close();
        if (s?.status === 'open' && !s.proposed_value && s.field !== 'notes') decideDialog(s, s.photos.some(y => y.state === 'taken') ? 'accepted' : 'rejected', redraw);
      }
    } catch (err) { errorToast(err); if (m.el.isConnected) draw(); } finally { busy = false; }
  });
}

/** Ablehnen bzw. ohne Datenänderung als erledigt markieren (mit kurzer Antwort). */
function decideDialog(s, status, redraw) {
  const reject = status === 'rejected';
  modal({
    title: reject ? t('Vorschlag ablehnen') : t('Als erledigt markieren'),
    width: 460,
    body: `<div class="sg-dialog">
      <div class="sg-target">${targetHtml(s)}</div>
      ${changeHtml(s)}
      ${s.message ? `<p class="sg-msg">${esc(s.message)}</p>` : ''}
      ${leftHint(s)}
      ${answerField(s, reject ? t('z. B. „Laut Urkunde stimmt das Datum.“') : t('z. B. „Danke für den Hinweis!“'))}
    </div>`,
    buttons: [
      { label: t('Abbrechen') },
      {
        label: reject ? t('Ablehnen') : t('Als erledigt markieren'), primary: true,
        onClick: async ({ body }) => {
          await St.api('PUT', `/api/suggestions/${encodeURIComponent(s.id)}`, { status, answer: $('[data-answer]', body)?.value || '' });
          toast(reject ? t('Vorschlag abgelehnt.') : t('Als erledigt markiert.'), 'ok');
          suggestionsChanged();
          await redraw(true);
        },
      },
    ],
  });
}

export default {
  title: N_('Vorschläge'),
  inspector: false,
  // Stammbaum geändert (z. B. nach „Übernehmen“): nur neu zeichnen, nicht neu laden
  onChange() { redrawFn?.(false); return true; },
  render(el) {
    const admin = St.can('admin');
    list = null; // nie den Stand eines anderen Kontos zeigen (Abmelden/Anmelden ohne Neuladen)
    const root = document.createElement('div');
    root.className = 'page sg-page';
    el.innerHTML = '';
    el.append(root);
    let alive = true;

    const draw = () => {
      if (!alive) return;
      const all = list || [];
      const shown = admin ? all.filter(s => ui.filter === 'all' || (ui.filter === 'open' ? s.status === 'open' : s.status !== 'open')) : all;
      const nOpen = all.filter(s => s.status === 'open').length;
      const head = `<div class="page-head sg-pagehead">
        <div><h2>${esc(admin ? t('Vorschläge') : t('Meine Vorschläge'))}</h2>
          <p class="muted small">${esc(admin
            ? t('Korrekturen und Ergänzungen aus der Familie. „Übernehmen“ trägt den Wert ein – protokolliert und rückgängig machbar.')
            : t('Hier siehst du, was aus deinen Korrekturen und Ergänzungen geworden ist.'))}</p></div>
        ${admin ? '' : `<button class="btn" data-new>${esc(t('Neuer Vorschlag'))}</button>`}
      </div>`;
      const filters = admin ? `<div class="filters"><div class="seg" role="tablist">
          ${[['open', t('Offen'), nOpen], ['done', t('Erledigt'), null], ['all', t('Alle'), null]].map(([k, label, n]) =>
            `<button type="button" role="tab" aria-selected="${ui.filter === k}" class="${ui.filter === k ? 'on' : ''}" data-filter="${k}">${esc(label)}${n ? ` <span class="ck-badge">${n}</span>` : ''}</button>`).join('')}
        </div></div>` : '';
      let body;
      if (list == null) body = `<p class="muted">${esc(t('Wird geladen …'))}</p>`;
      else if (!shown.length) {
        body = admin && ui.filter === 'open'
          ? emptyState(t('Keine offenen Vorschläge'), t('Neue Vorschläge aus der Familie erscheinen hier.'))
          : admin ? emptyState(t('Keine Vorschläge'), '')
            : emptyState(t('Noch keine Vorschläge'), t('Weißt du etwas, das im Stammbaum fehlt oder falsch ist? Öffne die Person und wähle „Korrektur oder Ergänzung senden“ – oder tippe oben auf „Neuer Vorschlag“.'));
      } else body = `<div class="sg-list">${shown.map(s => cardHtml(s, admin)).join('')}</div>`;
      root.innerHTML = head + filters + body;
    };

    const redraw = async (reload = true) => {
      if (reload) {
        try { await load(); } catch (e) {
          if (!alive) return;
          root.innerHTML = emptyState(t('Vorschläge nicht verfügbar'), e.message);
          return;
        }
      }
      draw();
    };
    redrawFn = redraw;

    root.addEventListener('click', async e => {
      const b = e.target.closest('button, a[data-pid]');
      if (!b) return;
      const find = id => (list || []).find(s => s.id === id);
      try {
        if (b.matches('[data-filter]')) { ui.filter = b.dataset.filter; draw(); return; }
        if (b.matches('[data-new]')) {
          const choice = await pickPerson({ title: t('Zu welcher Person?'), allowNew: false });
          if (choice?.id && (await openSuggest({ personId: choice.id }))) await redraw(true);
          return;
        }
        if (b.matches('[data-open]') || b.matches('a[data-pid]')) { e.preventDefault(); window.FT?.openPerson?.(b.dataset.open || b.dataset.pid); return; }
        if (b.dataset.photo) { photoDialog(b.closest('[data-id]').dataset.id, b.dataset.photo, redraw); return; }
        if (b.dataset.check) { const s = find(b.dataset.check); if (s) photoDialog(s.id, openPhotos(s)[0].id, redraw); return; }
        if (b.dataset.accept) { const s = find(b.dataset.accept); if (s) acceptDialog(s, redraw); return; }
        if (b.dataset.done) { const s = find(b.dataset.done); if (s) decideDialog(s, 'accepted', redraw); return; }
        if (b.dataset.reject) { const s = find(b.dataset.reject); if (s) decideDialog(s, 'rejected', redraw); return; }
        if (b.dataset.reopen) {
          await St.api('PUT', `/api/suggestions/${encodeURIComponent(b.dataset.reopen)}`, { status: 'open' });
          suggestionsChanged();
          await redraw(true);
          return;
        }
        if (b.dataset.withdraw) {
          if (!(await confirmDialog(t('Diesen Vorschlag zurückziehen? Der Administrator sieht ihn dann nicht mehr als offen.'), { title: t('Zurückziehen'), ok: t('Zurückziehen') }))) return;
          await St.api('PUT', `/api/suggestions/${encodeURIComponent(b.dataset.withdraw)}`, { status: 'withdrawn' });
          suggestionsChanged();
          await redraw(true);
        }
      } catch (err) { errorToast(err); }
    });

    draw();
    redraw(true).then(async () => {
      if (!alive || !list) return;
      // Neue Antworten auf eigene Vorschläge: einmal hervorheben, dann als gesehen markieren
      const unseen = list.filter(s => s.mine && !s.author_seen && (s.status === 'accepted' || s.status === 'rejected'));
      if (!unseen.length) return;
      fresh = new Set(unseen.map(s => s.id));
      draw();
      try { await St.api('POST', '/api/suggestions/seen'); suggestionsChanged(); } catch { /* egal */ }
    });
    const off = St.on('suggestions-changed', () => { if (alive && !loading) redraw(true); });
    return () => { alive = false; off(); fresh = new Set(); redrawFn = null; };
  },
};
