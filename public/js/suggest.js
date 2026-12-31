// „Korrektur oder Ergänzung senden“: Dialog für alle angemeldeten Rollen (auch Betrachter). Der Vorschlag geht an
// die Administratoren (Ansicht „Vorschläge“); Stammbaumdaten ändert nur ein Admin beim Übernehmen.
// Stabile Schnittstelle (andere Module laden diese Datei per dynamischem import):
//   canSuggest({ personId, familyId }) → boolean
//   openSuggest({ personId, familyId, field, current, question, proposed, message, photos }) → Promise<boolean> (true = gesendet)
import * as St from './store.js';
import { S } from './store.js';
import { $, $$, esc, icon, modal, toast, avatar, refreshPlaceList, dateIssueText, pickFile, resizeImage } from './ui.js';
import { t, tn, N_ } from './i18n.js';
import { normalizeDate, fmtDate, fmtDateLong, parseDate, dateIssue } from './dates.js';

/** Felder mit Bezug (person/family) – gleiche Liste wie lib/suggestions.mjs. */
export const FIELDS = {
  'name.first': { target: 'person', label: N_('Vorname') },
  'name.last': { target: 'person', label: N_('Nachname') },
  'BIRT.date': { target: 'person', label: N_('Geburtsdatum'), kind: 'date' },
  'BIRT.place': { target: 'person', label: N_('Geburtsort'), kind: 'place' },
  'DEAT.date': { target: 'person', label: N_('Sterbedatum'), kind: 'date' },
  'DEAT.place': { target: 'person', label: N_('Sterbeort'), kind: 'place' },
  'MARR.date': { target: 'family', label: N_('Hochzeitsdatum'), kind: 'date' },
  'MARR.place': { target: 'family', label: N_('Hochzeitsort'), kind: 'place' },
  '_NIKAH.date': { target: 'family', label: N_('Datum der Nikah'), kind: 'date' },
  notes: { target: 'any', label: N_('Notiz'), kind: 'text' },
  other: { target: 'any', label: N_('Sonstiges') },
};
// Familienfelder an einer Person: Bezeichnung mit Partner (ganze Sätze)
const FAMILY_WITH = {
  'MARR.date': N_('Hochzeitsdatum mit {partner}'),
  'MARR.place': N_('Hochzeitsort mit {partner}'),
  '_NIKAH.date': N_('Datum der Nikah mit {partner}'),
};
export const fieldLabel = f => t(FIELDS[f]?.label || FIELDS.other.label);

/** Vorschläge haben sich geändert: Ansicht „Vorschläge“ (St-Ereignis) und Zähler im Menü (app.js: ft:suggestions) auffrischen. */
export function suggestionsChanged() {
  St.emit('suggestions-changed');
  try { window.dispatchEvent(new Event('ft:suggestions')); } catch { /* ohne Browser */ }
}

const anonPerson = p => !!p?.anonymized;
const anonFamily = f => [f?.man_id, f?.woman_id].some(id => id && anonPerson(St.person(id)));

/** Darf der angemeldete Benutzer zu diesem Ziel einen Vorschlag senden? (angemeldet, Ziel geladen, nicht anonymisiert) */
export function canSuggest({ personId, familyId } = {}) {
  if (!S.me?.user) return false;
  if (!personId && !familyId) return false;
  if (personId) { const p = St.person(personId); if (!p || anonPerson(p)) return false; }
  if (familyId) { const f = St.family(familyId); if (!f || anonFamily(f)) return false; }
  return true;
}

/** Name eines Paares („Ali & Ayşe“) – Nutzerdaten, nicht übersetzt. */
export function coupleName(f) {
  const names = [St.person(f?.man_id), St.person(f?.woman_id)].filter(Boolean).map(p => St.fullName(p));
  return names.join(' & ') || t('Familie');
}

/** Aktueller Wert eines Felds im geladenen Datensatz (Anzeigeform: Datum in der Sprache, Ort als Text). */
export function currentOf(field, { personId, familyId } = {}) {
  const p = St.person(personId), f = St.family(familyId);
  if (field === 'name.first') return p?.first_name || '';
  if (field === 'name.last') return p?.last_name || '';
  if (field === 'notes') return (p || f)?.notes || '';
  const def = FIELDS[field];
  if (!def || field === 'other') return '';
  const ev = eventFor(field, { personId, familyId });
  if (!ev) return '';
  return def.kind === 'date' ? fmtDate(ev.date) : St.eventPlace(ev);
}

/** Vorhandenes Ereignis zu einem Feld (datiertes zuerst). */
export function eventFor(field, { personId, familyId } = {}) {
  const tag = field.split('.')[0];
  const list = FIELDS[field]?.target === 'family' ? St.familyEventsOf(familyId) : St.eventsOf(personId);
  const evs = list.filter(e => e.type === tag);
  return evs.find(e => e.date) || evs[0] || null;
}

/** Vorschau eines Datums: wie es gespeichert und angezeigt würde – oder Hinweis, dass es nicht erkannt wurde. */
export function datePreview(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  // Unmögliches (31.11.) beim Namen nennen – wie in der Bearbeitungsleiste
  const issue = dateIssue(s);
  if (issue) return dateIssueText(issue, s);
  const p = parseDate(s);
  if (!p || p.q === 'text') return t('Das Datum wird nicht erkannt und so übernommen, wie es dasteht.');
  return t('Wird eingetragen als: {date}', { date: fmtDateLong(normalizeDate(s)) });
}

/** Feld-Auswahl für ein Ziel: [{ value: 'feld|familyId', field, familyId, label }]. */
function fieldOptions(personId, familyId) {
  const out = [];
  const add = (field, fid, label) => out.push({ value: `${field}|${fid || ''}`, field, familyId: fid || null, label });
  if (personId) {
    for (const f of ['name.first', 'name.last', 'BIRT.date', 'BIRT.place', 'DEAT.date', 'DEAT.place']) add(f, null, fieldLabel(f));
    // Hochzeit/Nikah gehören zur Familie mit dem jeweiligen Partner
    const fams = St.partnerFamilies(personId).filter(x => !anonFamily(x.family));
    if (familyId && !fams.some(x => x.family.id === familyId)) fams.push({ family: St.family(familyId), partner: null });
    for (const { family, partner } of fams) {
      for (const f of ['MARR.date', 'MARR.place', '_NIKAH.date']) {
        add(f, family.id, partner ? t(FAMILY_WITH[f], { partner: St.fullName(partner) }) : fieldLabel(f));
      }
    }
  } else if (familyId) {
    for (const f of ['MARR.date', 'MARR.place', '_NIKAH.date']) add(f, familyId, fieldLabel(f));
  }
  add('notes', personId ? null : familyId, fieldLabel('notes'));
  return out;
}

// Angefangener Vorschlag je Benutzer und Ziel: Weder Tipp daneben noch Zurück-Taste oder abgelaufene Sitzung löschen den
// Text. Weg ist er nach dem Senden, nach dem Abmelden (auth.js, gemeinsam genutzte Geräte) und nach 30 Tagen.
// { msg, field, val, n: Anzahl Fotos, key, tried, sent, at } – key, tried und sent siehe draftState()
const draftKey = target => `ft.draft.${S.me?.user?.id}.${target}`;
function readDraft(id) {
  try {
    const d = JSON.parse(localStorage.getItem(id) || 'null');
    return d && (d.msg || d.val || d.n) && Date.now() - d.at < 30 * 864e5 ? d : null;
  } catch { return null; }
}
/** Entwurf speichern (ohne Inhalt: löschen). Ergebnis: der gespeicherte Text, '' = nichts gespeichert. */
function writeDraft(id, d) {
  try {
    const text = d?.msg || d?.val || d?.n ? JSON.stringify({ ...d, at: Date.now() }) : '';
    if (text) localStorage.setItem(id, text); else localStorage.removeItem(id);
    return text;
  } catch { return ''; }
}

/**
 * Zustand je Entwurf, solange die App offen ist – er übersteht Zurück, Tipp daneben und Funkloch:
 *   pics   ausgewählte Fotos, schon verkleinert: [{ blob, url, id }], id = liegt schon auf dem Server
 *   busy   so viele Fotos werden noch verkleinert; ready: Promise dazu, „Senden“ wartet darauf
 *   show   zeichnet die Fotos im offenen Dialog neu (null = keiner offen)
 * Dazu aus dem gespeicherten Entwurf, denn das übersteht auch ein Neuladen:
 *   key    bleibt bis zum Erfolg gleich: Genau dieselbe Sendung legt der Server kein zweites Mal an, Geändertes ist ein neuer Vorschlag
 *   tried  die letzte Anfrage war schon einmal unterwegs, vielleicht ist sie angekommen
 *   sent   Kennungen der Fotos, solange genau diese Auswahl in der letzten Anfrage steckte
 *   lost   Anzahl Fotos, die nach dem Neuladen fehlen; der Dialog bittet, sie noch einmal auszuwählen
 */
const drafts = new Map(); // draftKey → Zustand
function draftState(id, draft) {
  if (!drafts.has(id)) drafts.set(id, { pics: [], busy: 0, ready: Promise.resolve(), show: null });
  const d = drafts.get(id);
  return Object.assign(d, { key: draft?.key || newKey(), tried: !!draft?.tried, sent: draft?.sent || null, lost: d.pics.length || d.busy ? 0 : draft?.n || 0 });
}
/** Fotos verkleinern und zum Entwurf legen, eines nach dem anderen. Läuft weiter, wenn der Dialog zugeht: Der nächste zeigt sie. */
function addPics(d, files) {
  const list = d.pics; // „Leeren“ beginnt eine neue Liste, dann gehören sie nirgends mehr hin
  d.busy += files.length;
  d.show?.();
  d.ready = d.ready.then(async () => {
    let bad = 0;
    for (const f of files) {
      if (list === d.pics && list.length < MAX_PHOTOS) {
        try {
          const blob = await resizeImage(f, PHOTO_SIZE, '#fff');
          list.push({ blob, url: URL.createObjectURL(blob), id: null });
          d.sent = null;
        } catch { bad++; }
      }
      d.busy--;
      d.show?.();
    }
    if (bad) toast(tn(bad, 'Ein Foto lässt sich hier nicht öffnen. Möglich sind JPEG, PNG, WebP und GIF.', '{n} Fotos lassen sich hier nicht öffnen. Möglich sind JPEG, PNG, WebP und GIF.'), 'error');
  });
}
const MAX_PHOTOS = 5; // wie lib/suggestions.mjs
const PHOTO_SIZE = 2000; // längste Seite in Pixeln; das Neuzeichnen entfernt zugleich Aufnahmeort und andere Metadaten
const newKey = () => crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const isTouch = () => { try { return matchMedia('(pointer: coarse)').matches; } catch { return false; } };
let hideHint = null; // blendet den Hinweis „Nicht gesendet …“ aus: Beim nächsten Versuch ist er überholt

/**
 * Dialog „Korrektur oder Ergänzung senden“. field (optional) wählt ein Feld vor, current überschreibt den angezeigten
 * bisherigen Wert, question nennt den Anlass (Klartext, z. B. ein Befund der Plausibilitätsprüfung), proposed/message
 * füllen die Eingaben vor. photos: als „Foto schicken“ öffnen (Fotos zuerst, ohne Feldauswahl). Ergebnis: true, wenn gesendet.
 */
export function openSuggest({ personId = null, familyId = null, field = '', current, question = '', proposed = '', message = '', photos = false } = {}) {
  if (!canSuggest({ personId, familyId })) {
    toast(t('Zu diesem Eintrag kann kein Vorschlag gesendet werden.'), 'error');
    return Promise.resolve(false);
  }
  hideHint?.();
  const p = St.person(personId), fam = St.family(familyId);
  const opts = fieldOptions(personId, familyId);
  // Vorgegebener Text (Plausibilität) ist ein eigener Vorschlag mit eigenem Entwurf: Was zur Person angefangen wurde, bleibt liegen
  const id = draftKey([personId || familyId, ...(message || proposed ? [field, proposed, message] : [])].join('|'));
  const draft = readDraft(id), d = draftState(id, draft);
  // Vorwahl: Feld mit passender Familie (bei Familienfeldern an einer Person die erste passende). Ein Wert im Entwurf geht vor.
  const asked = field && field !== 'other' ? opts.find(o => o.field === field && (!familyId || !o.familyId || o.familyId === familyId)) : null;
  const kept = draft ? opts.find(o => o.value === draft.field) : null;
  const pre = (draft?.val && kept) || asked || (!field && kept) || null;
  if (draft) {
    proposed = pre === kept ? draft.val || '' : '';
    // Gibt es das Feld nicht mehr (Familie zusammengeführt), kommt der Wert in den Text
    message = [draft.msg, draft.val && !kept ? `${fieldLabel(String(draft.field).split('|')[0])}: ${draft.val}` : ''].filter(Boolean).join('\n');
  }
  const back = [draft && (draft.msg || draft.val) ? t('Dein angefangener Text von vorhin ist wieder da.') : d.pics.length ? t('Deine ausgewählten Fotos von vorhin sind wieder da.') : '',
    d.lost ? t('Bitte wähle die Fotos noch einmal aus.') : ''].filter(Boolean).join(' ');
  const pickBtn = (what, ic, text) => `<button type="button" class="btn" data-pick="${what}">${icon(ic, 18)} ${esc(text)}</button>`;
  const picBox = `<div class="sg-pics">
          ${photos ? '' : `<span class="sg-pics-l">${esc(t('Fotos (optional)'))}</span>`}
          <div class="media-grid big" data-pics></div>
          <div class="sg-pick">${isTouch() ? pickBtn('camera', 'camera', t('Foto aufnehmen')) : ''}${pickBtn('files', 'media', t('Fotos auswählen'))}</div>
          <p class="small muted" data-pics-note role="status"></p>
        </div>`;
  const who = p
    ? `<div class="sg-target">${avatar(p, 36)}<div><b>${esc(St.fullName(p))}</b>${St.lifespan(p) ? `<small class="muted">${esc(St.lifespan(p))}</small>` : ''}</div></div>`
    : `<div class="sg-target"><div><b>${esc(coupleName(fam))}</b><small class="muted">${esc(t('Familie'))}</small></div></div>`;

  return new Promise(resolve => {
    let done = false; // gesendet
    let written = ''; // zuletzt von diesem Dialog gespeicherter Entwurf; liegt etwas anderes da, stammt es aus einem zweiten Tab
    const ctl = new AbortController(); // jedes Schließen bricht das Senden ab: nie zwei Sendungen mit derselben Fotoliste
    const m = modal({
      title: photos ? t('Foto schicken') : t('Korrektur oder Ergänzung senden'),
      width: 520, guard: 'draft', focus: photos ? 'dialog' : '', // sonst verdeckt die Tastatur die Foto-Knöpfe
      body: `<div class="sg-dialog">
        ${who}
        ${back ? `<p class="small muted" data-draft>${esc(back)} <button type="button" class="btn small" data-draft-clear>${esc(t('Leeren'))}</button></p>` : ''}
        ${question ? `<p class="sg-question">${esc(question)}</p>` : ''}
        ${photos ? picBox : ''}
        <label class="field"><span>${esc(photos ? t('Wer oder was ist zu sehen? (optional)') : t('Was stimmt nicht – oder was weißt du?'))}</span>
          <textarea data-msg rows="${photos ? 3 : 4}" maxlength="2000" placeholder="${esc(photos ? t('z. B. „Oma mit ihrer Schwester, etwa 1965“') : t('z. B. „Opa ist 1924 in Izmir geboren, nicht 1942.“'))}">${esc(message)}</textarea></label>
        <label class="field"${photos && !pre ? ' hidden' : ''}><span>${esc(t('Betrifft (optional)'))}</span>
          <select data-field><option value="">${esc(t('Kein bestimmtes Feld'))}</option>
            ${opts.map(o => `<option value="${esc(o.value)}"${pre?.value === o.value ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}
          </select></label>
        <div data-valuebox hidden>
          <p class="sg-current small muted" data-current></p>
          <label class="field"><span data-vlabel>${esc(t('Richtiger Wert'))}</span><span data-vslot></span></label>
          <p class="small muted sg-preview" data-preview aria-live="polite"></p>
        </div>
        ${photos ? '' : picBox}
        <p class="sg-who small muted">${esc(photos ? t('Der Administrator sieht sich die Fotos an und fügt sie ein. Bis dahin sehen sie nur du und die Administratoren. Den Stand siehst du unter „Vorschläge“.')
    : t('Der Administrator prüft deinen Vorschlag und trägt ihn ein. Den Stand siehst du unter „Vorschläge“.'))}</p>
        <p class="sg-fail" data-fail role="alert" hidden></p>
      </div>`,
      buttons: [
        { label: t('Abbrechen') },
        {
          label: t('Senden'), primary: true,
          onClick: async ({ body }) => {
            lock(true);
            await d.ready;
            if (ctl.signal.aborted) return false;
            const pics = [...d.pics]; // gesendet wird, was jetzt dasteht
            const { msg, field: chosen, val } = inputs();
            const sel = opts.find(o => o.value === chosen) || null;
            if (!msg && !val && !pics.length) {
              lock(false);
              toast(photos ? t('Bitte zuerst ein Foto aufnehmen oder auswählen.') : t('Bitte kurz beschreiben, was nicht stimmt oder was du weißt – oder ein Foto anhängen.'), 'error');
              if (!photos) $('[data-msg]', body).focus();
              return false;
            }
            const def = sel ? FIELDS[sel.field] : null;
            const payload = {
              personId: personId || null,
              familyId: sel?.familyId || familyId || null,
              field: sel ? sel.field : 'other',
              proposed: sel ? (def.kind === 'date' && val ? normalizeDate(val) || val : val) : '',
              message: msg,
            };
            body.dispatchEvent(new Event('input')); // Entwurf merken; ein Tipp neben den Dialog bricht das Senden nicht ab
            const fail = $('[data-fail]', body);
            fail.hidden = true;
            let s = null;
            const e = await send(payload, pics).then(x => { s = x; return null; }, err => err);
            if (ctl.signal.aborted) return false; // gemeldet hat es onClose; Text und Fotos bleiben für das nächste Mal
            lock(false);
            drawPics();
            if (e) {
              if (e.status === 401) throw e; // die Anmeldung meldet sich selbst
              fail.textContent = e.status ? e.message : !pics.length ? t('Keine Verbindung – es ist nichts verloren: Dein Text bleibt hier. Tippe bitte später noch einmal auf „Senden“.')
                : hasText() ? t('Keine Verbindung – es ist nichts verloren: Dein Text und deine Fotos bleiben hier. Tippe bitte später noch einmal auf „Senden“.')
                  : tn(pics.length, 'Keine Verbindung – es ist nichts verloren: Dein Foto bleibt hier. Tippe bitte später noch einmal auf „Senden“.', 'Keine Verbindung – es ist nichts verloren: Deine {n} Fotos bleiben hier. Tippe bitte später noch einmal auf „Senden“.');
              fail.hidden = false;
              fail.scrollIntoView({ block: 'nearest' });
              return false;
            }
            done = true;
            dropPics(pics);
            try { if (localStorage.getItem(id) === written) writeDraft(id, null); } catch { /* egal */ }
            // Fotos von vor dem Neuladen: angekommen sind sie nur, wenn sie wirklich am Vorschlag hängen
            const n = s.photos?.length || 0, missing = d.lost && !pics.length && !(d.sent && d.sent.every(x => s.photos?.some(y => y.id === x)));
            if (missing) toast(t('Gesendet, aber ohne deine Fotos von vorhin. Schicke sie bitte noch einmal.'), 'info', 8000);
            else toast(photos && n ? tn(n, 'Danke! Dein Foto wurde gesendet.', 'Danke! Deine {n} Fotos wurden gesendet.') : t('Danke! Dein Vorschlag wurde gesendet.'), 'ok');
            suggestionsChanged();
            resolve(true);
          },
        },
      ],
      onClose: () => {
        if (!done && written) keepDraft(); // vielleicht hat ein zweiter Tab den gemeinsamen Entwurf inzwischen gesendet und gelöscht
        ctl.abort();
        d.show = null;
        if (sending) {
          const n = Math.min(d.pics.length + d.busy, MAX_PHOTOS);
          hideHint = toast(d.tried ? t('Abgebrochen – vielleicht ist dein Vorschlag trotzdem angekommen. Den Stand siehst du unter „Vorschläge“.')
            : !n ? t('Nicht gesendet – dein Text ist noch da.') : hasText() ? t('Nicht gesendet – dein Text und deine Fotos sind noch da.')
              : tn(n, 'Nicht gesendet – dein Foto ist noch da.', 'Nicht gesendet – deine {n} Fotos sind noch da.'), 'info', 8000);
        }
        if (!done) resolve(false);
      },
    });
    const body = m.body;

    // ---------- Fotos ----------
    let sending = false;
    /** Gesendet wird, was beim Tippen auf „Senden“ dastand – bis das Ergebnis da ist, bleiben die Eingaben gesperrt. */
    const lock = on => { sending = on; fieldSel.disabled = on; for (const x of $$('[data-msg], [data-value]', body)) x.readOnly = on; };
    /** Eingaben, wie sie im Dialog stehen – ein Wert zählt nur mit gewähltem Feld. */
    const inputs = () => ({ msg: $('[data-msg]', body).value.trim(), field: fieldSel.value, val: (fieldSel.value && $('[data-value]', body)?.value || '').trim() });
    const hasText = () => { const { msg, val } = inputs(); return !!(msg || val); };
    const note = text => { $('[data-pics-note]', body).textContent = text; };
    const drawPics = () => {
      $('[data-pics]', body).innerHTML = d.pics.map((x, i) => `<div class="media-tile sg-pic"><img src="${esc(x.url)}" alt="${esc(t('Foto {n}', { n: i + 1 }))}">
        <button type="button" data-unpick="${i}" title="${esc(t('Entfernen'))}" aria-label="${esc(t('Foto {n} entfernen', { n: i + 1 }))}">${icon('close', 16)}</button></div>`).join('');
      const full = d.pics.length >= MAX_PHOTOS;
      $('.sg-pick', body).hidden = full;
      for (const b of $$('[data-pick]', body)) b.classList.toggle('primary', photos && !d.pics.length); // danach ist „Senden“ dran
      note(d.busy ? t('Foto wird vorbereitet …') : full ? t('Mehr als {n} Fotos gehen nicht auf einmal. Weitere kannst du danach schicken.', { n: MAX_PHOTOS })
        : t('Höchstens {n} Fotos. Sie werden verkleinert, der Aufnahmeort wird dabei entfernt.', { n: MAX_PHOTOS }));
    };
    // Als Eingabe melden: Entwurf merken, und ein Tipp neben den Dialog schließt ihn nicht mehr
    d.show = () => { drawPics(); body.dispatchEvent(new Event('input')); };
    const dropPics = list => { for (const x of list) { URL.revokeObjectURL(x.url); const i = d.pics.indexOf(x); if (i >= 0) d.pics.splice(i, 1); } };
    body.addEventListener('click', async e => {
      const b = e.target.closest('[data-pick], [data-unpick]');
      if (!b || sending) return;
      if (b.dataset.unpick) {
        dropPics([d.pics[+b.dataset.unpick]]);
        Object.assign(d, { lost: 0, sent: null });
        d.show();
        return;
      }
      const files = await pickFile('image/*', { capture: b.dataset.pick === 'camera' });
      if (files.length) addPics(d, files);
    });
    /** Fotos (nur die noch nicht angekommenen), dann den Vorschlag selbst. */
    const send = async (payload, pics) => {
      const { signal } = ctl;
      for (let again = false; ; again = true) {
        for (const [i, x] of pics.entries()) {
          if (x.id) continue;
          note(t('Foto {n} von {gesamt} wird gesendet …', { n: i + 1, gesamt: pics.length }));
          x.id = (await St.api('POST', '/api/suggestions/photos', x.blob, { raw: true, headers: { 'Content-Type': 'application/octet-stream' }, signal })).id;
        }
        const ids = pics.map(x => x.id), before = { tried: d.tried, sent: d.sent };
        // Nach dem Neuladen und genauso schon einmal gesendet: Fotos nicht erwähnen, der Server erkennt den Vorschlag auch so wieder
        const body = { ...payload, ...(d.lost && d.sent && !ids.length ? {} : { photos: ids }), key: d.key };
        Object.assign(d, { tried: true, sent: ids.length ? ids : d.sent });
        keepDraft();
        try {
          const s = await St.api('POST', '/api/suggestions', body, { signal });
          if (!s?.id) throw Object.assign(new Error(), { status: 0 }); // abgerissene Antwort: wie gar keine
          return s;
        } catch (e) {
          if (signal.aborted || !(e.status >= 400 && e.status < 500)) throw e;
          Object.assign(d, before); // abgelehnt, also sicher nicht angekommen
          keepDraft();
          if (e.status !== 410 || again) throw e;
          for (const x of pics) x.id = null; // lagen zu lange ungesendet auf dem Server: noch einmal hochladen
        }
      }
    };

    const fieldSel = $('[data-field]', body);
    let first = true; // Vorbelegung (proposed) nur für das vorgewählte Feld beim Öffnen
    const draw = () => {
      const sel = opts.find(o => o.value === fieldSel.value) || null;
      const box = $('[data-valuebox]', body);
      box.hidden = !sel;
      if (!sel) return;
      const def = FIELDS[sel.field];
      const target = { personId: def.target === 'family' ? null : personId, familyId: sel.familyId || familyId };
      const cur = sel.value === asked?.value && current != null ? String(current) : currentOf(sel.field, target);
      $('[data-current]', body).textContent = cur ? t('Bisher eingetragen: {value}', { value: cur }) : t('Bisher nichts eingetragen.');
      const slot = $('[data-vslot]', body);
      const keep = first && pre && sel.value === pre.value ? proposed : '';
      first = false;
      if (def.kind === 'text') slot.innerHTML = `<textarea data-value rows="4" maxlength="2000"></textarea>`;
      else slot.innerHTML = `<input type="text" data-value maxlength="500" autocomplete="off"${def.kind === 'place' ? ' list="ft-places"' : ''}${def.kind === 'date' ? ` placeholder="${esc(t('TT.MM.JJJJ'))}"` : ''}>`;
      if (def.kind === 'place') refreshPlaceList();
      const input = $('[data-value]', body);
      input.value = keep || '';
      const prev = $('[data-preview]', body);
      // Leeres Datumsfeld: Beispiele unter dem Feld (der Platzhalter bleibt kurz, sonst ist er am Handy abgeschnitten)
      const upd = () => { prev.textContent = def.kind === 'date' ? (datePreview(input.value) || t('z. B. 12.03.1950, 03.1950, 1950, um 1950, vor 1950, zw. 1940 und 1950')) : ''; };
      input.addEventListener('input', upd);
      upd();
    };
    fieldSel.addEventListener('change', draw);
    draw();
    const keepDraft = () => {
      written = writeDraft(id, { ...inputs(), n: d.pics.length || d.lost, key: d.key, ...(d.tried ? { tried: true } : {}), ...(d.sent ? { sent: d.sent } : {}) });
    };
    drawPics();
    body.addEventListener('input', keepDraft);
    fieldSel.addEventListener('change', keepDraft);
    $('[data-draft-clear]', body)?.addEventListener('click', () => {
      if (sending) return;
      $('[data-msg]', body).value = '';
      fieldSel.value = '';
      draw();
      dropPics([...d.pics]);
      // Neues beginnt – ein womöglich schon angekommener Vorschlag bleibt, wie er ist
      Object.assign(d, { pics: [], key: newKey(), tried: false, sent: null, lost: 0 });
      drawPics();
      written = writeDraft(id, null);
      $('[data-draft]', body).remove();
      if (!photos) $('[data-msg]', body).focus();
    });
  });
}
