// Zwei haben dieselbe Angabe geändert: beide Fassungen zeigen und entscheiden lassen (store.js hält die eigene Eingabe
// solange zurück, es geht nichts verloren). Der Dialog wartet eine Tipp-Pause ab und lässt sich auf später verschieben –
// in der Statuszeile steht dann „Zwei Fassungen – bitte entscheiden“.
import * as St from './store.js';
import { S } from './store.js';
import { $, esc, modal, toast, errorToast } from './ui.js';
import { t, N_ } from './i18n.js';
import { fmtDate } from './dates.js';

const FIELD = {
  first_name: N_('Vorname(n)'), last_name: N_('Nachname'), name_prefix: N_('Titel / Präfix'), name_suffix: N_('Namenszusatz'), nickname: N_('Rufname / Spitzname'),
  notes: N_('Notizen'), description: N_('Beschreibung'), text: N_('Text / Abschrift'), title: N_('Titel'), value: N_('Angabe'), cause: N_('Todesursache'), date: N_('Datum'), $place: N_('Ort'),
  author: N_('Autor / Aussteller'), publication: N_('Veröffentlichung / Ausstellungsdatum'), repository: N_('Archiv / Aufbewahrungsort'), call_number: N_('Signatur / Aktenzeichen'), url: N_('Link (URL)'),
  name: N_('Ort'), county: N_('Kreis / Bezirk'), state: N_('Bundesland / Provinz'), country: N_('Land'),
};
const LONG = new Set(['notes', 'description', 'text']); // Freitexte lassen sich zusammenführen

const couple = f => [St.person(f?.man_id), St.person(f?.woman_id)].filter(Boolean).map(p => St.fullName(p)).join(' & ');
/** Wozu gehört die Angabe? Name der Person, des Paares, Ortes … (Nutzerdaten). */
function subject(entity, id) {
  const row = S.byId[entity]?.get(id);
  if (!row) return '';
  if (entity === 'persons') return St.fullName(row);
  if (entity === 'names') return St.fullName(St.person(row.person_id));
  if (entity === 'families') return couple(row);
  if (entity === 'events') return [St.eventLabel(row), row.person_id ? St.fullName(St.person(row.person_id)) : couple(St.family(row.family_id))].filter(Boolean).join(' – ');
  if (entity === 'places') return St.placeName(row);
  return row.title || '';
}

let open = false, timer = null, lastInput = 0, setField = () => {};

/** apply(entity, id, field, wert): entschiedenen Wert in die sichtbaren Felder schreiben (inspector.js). */
export function initConflicts(apply) {
  setField = apply;
  document.addEventListener('input', () => { lastInput = Date.now(); }, true);
  St.on('conflict', () => askSoon());
}
/** Nicht mitten ins Tippen platzen: erst nach einer Pause fragen. */
function askSoon() {
  clearTimeout(timer);
  timer = setTimeout(() => { if (Date.now() - lastInput < 1200) askSoon(); else openConflict(); }, 600);
}

/** Die nächste offene Entscheidung zeigen. */
export function openConflict() {
  const c = St.conflictList().find(x => S.byId[x.entity]?.has(x.id));
  if (!c || open || document.getElementById('auth')) return;
  open = true;
  const label = t(FIELD[c.field] || N_('Angabe'));
  const show = v => (c.field === 'date' ? fmtDate(v) : String(v ?? '')) || t('(leer)');
  const who = c.own ? t('Du hast „{feld}“ inzwischen auf einem anderen Gerät oder in einem anderen Fenster geändert.', { feld: label })
    : c.by ? t('{name} hat „{feld}“ inzwischen auch geändert.', { name: c.by, feld: label })
      : t('Bei „{feld}“ ist inzwischen etwas anderes gespeichert.', { feld: label }); // wer es war, ist nicht bekannt
  const what = subject(c.entity, c.id);
  const decide = how => async () => {
    const res = St.resolveConflict(c.entity, c.id, c.field, how);
    if (!res) return;
    setField(c.entity, c.id, c.field, res.value);
    res.saved.then(() => { if (how !== 'theirs') toast(t('Gespeichert ✓'), 'ok', 2200); }, e => { if (!e?.queued && e?.status !== 401) errorToast(e); }); // Warteschlange, neue Rückfrage: steht in der Statuszeile
  };
  const m = modal({
    title: t('Zwei Fassungen'), width: 640, guard: 'none', focus: 'dialog',
    body: `<div class="cf">
      ${what ? `<p class="cf-what"><b>${esc(what)}</b></p>` : ''}
      <p>${esc(who)} ${esc(t('Es ist nichts verloren gegangen. Welche Fassung soll gelten?'))}</p>
      <div class="cf-two">
        <section><h4>${esc(t('Deine Fassung'))}</h4><div class="cf-text" data-mine tabindex="0"></div></section>
        <section><h4>${esc(t('Die andere Fassung'))}</h4><div class="cf-text" data-theirs tabindex="0">${esc(show(c.theirs))}</div></section>
      </div>
      <p class="muted small">${esc(t('Du kannst das Fenster auch schließen und später entscheiden. Deine Eingabe bleibt so lange auf diesem Gerät.'))}</p>
    </div>`,
    buttons: [
      { label: t('Die andere übernehmen'), onClick: decide('theirs') },
      { label: t('Meine behalten'), primary: !LONG.has(c.field), onClick: decide('mine') },
      ...(LONG.has(c.field) ? [{ label: t('Beide zusammenführen'), primary: true, onClick: decide('both') }] : []),
    ],
    onClose: () => {
      open = false;
      // Gleich weiter mit der nächsten – außer diese wurde auf später verschoben
      if (St.conflictCount() && !St.conflictList().some(x => x.entity === c.entity && x.id === c.id && x.field === c.field)) askSoon();
    },
  });
  // Aktueller Stand der eigenen Eingabe (sie kann seit der Meldung weitergewachsen sein)
  $('[data-mine]', m.body).textContent = show(St.pendingFields(c.entity, c.id)[c.field]?.value ?? c.mine);
}
