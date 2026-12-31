// Berichte: druckfähige Personen-, Familien-, Ahnen-, Nachkommen-, Erzähl- und Listenberichte
// – dargestellt als weiße „Papierseite“, druckbar und als HTML speicherbar.
// Sprache: alle Texte über t()/tn()/th(); die Erzählsätze sind ganze Satzvorlagen je Fall (Platzhalter {subj}, {when},
// {place} …). Sprachabhängige Satzglieder (Ortsendung, Genitiv, Pronomen) bauen die kleinen Helfer unten.
import * as St from '../store.js';
import { S } from '../store.js';
import { esc, icon, avatar, bildFehlt, personLink, pickPerson, toast, download, errorToast, genderClass } from '../ui.js';
import { allRelatives } from '../kinship.js';
import { parseDate, yearOf, monthDay, yearsBetween, fmtDate, fmtDateLong } from '../dates.js';
import { eventType, typeLabel, genderLabel, NAME_TYPES, FAMILY_REL_TYPES, CHILD_REL_TYPES } from '../types.js';
import { t, tn, th, N_, getLang, locale, fmtNum, compare, greatNth } from '../i18n.js';
import { NAME } from '../marke.js';
import { BEREICHE } from '../altbestand.js';
import { trCase, trSuffix } from '../tr-grammar.js';
import { summaryText } from '../summary.js';
import { calendarDialog } from '../calendar-ui.js';
import { questionsFor } from '../questions.js';
import { livingSet } from '../living.js';

// ---------- Berichtsarten ----------

const REPORTS = [
  { id: 'person', group: N_('Person & Familie'), title: N_('Personenbericht'), desc: N_('Alle Angaben zu einer Person'), icon: 'user', person: true },
  { id: 'family', group: N_('Person & Familie'), title: N_('Familienblatt'), desc: N_('Paar, Ereignisse und Kinder'), icon: 'family', person: true },
  { id: 'narrative', group: N_('Person & Familie'), title: N_('Erzählbericht'), desc: N_('Lebensgeschichten in ganzen Sätzen'), icon: 'book', person: true, gen: [1, 8, 3] },
  { id: 'ancestors', group: N_('Stammbaum'), title: N_('Ahnenliste'), desc: N_('Vorfahren nach Kekulé'), icon: 'tree', person: true, gen: [1, 15, 6] },
  { id: 'descendants', group: N_('Stammbaum'), title: N_('Nachkommenbericht'), desc: N_('Nachkommen nach d’Aboville'), icon: 'descend', person: true, gen: [1, 12, 4] },
  { id: 'kinship', group: N_('Stammbaum'), title: N_('Verwandtschaftsbericht'), desc: N_('Alle Verwandten mit Bezeichnung'), icon: 'kinship', person: true },
  { id: 'open', group: N_('Stammbaum'), title: N_('Offene Angaben'), desc: N_('Was in einem Zweig noch fehlt – zum Ausfüllen'), icon: 'todos', person: true, gen: [1, 12, 4] },
  { id: 'persons', group: N_('Listen'), title: N_('Personenliste'), desc: N_('Alle Personen mit Lebensdaten'), icon: 'persons' },
  { id: 'events', group: N_('Listen'), title: N_('Ereignisliste'), desc: N_('Alle Ereignisse chronologisch'), icon: 'events' },
  { id: 'calendar', group: N_('Listen'), title: N_('Geburtstage & Jahrestage'), desc: N_('Kalender für ein Jahr'), icon: 'cake' },
  { id: 'places', group: N_('Listen'), title: N_('Ortsbericht'), desc: N_('Orte mit Personen und Ereignissen'), icon: 'places' },
  { id: 'surnames', group: N_('Listen'), title: N_('Nachnamen'), desc: N_('Häufigkeit und Zeitraum'), icon: 'surname' },
  { id: 'changes', group: N_('Listen'), title: N_('Änderungsprotokoll'), desc: N_('Zuletzt geänderte Daten'), icon: 'clock', admin: true },
];
/** Berichte, die der angemeldete Benutzer sehen darf (das Änderungsprotokoll liefert der Server nur Admins). */
const available = () => REPORTS.filter(r => !r.admin || St.can('admin'));

const LOCAL_ICONS = {
  descend: 'M10 18v-4M4 10h12M4 10V7M16 10V7M10 14v-4M7 18h6v-4H7zM1 3h6v4H1zM13 3h6v4h-6z',
  cake: 'M3 17h14v-6H3zM3 13.5c1.5 1 3 1 4.5 0s3-1 4.5 0 3 1 5 0M10 11V7.5M10 5.2c.9-.8.9-1.8 0-2.7-.9.9-.9 1.9 0 2.7z',
  clock: 'M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM10 5.5V10l3 2',
  surname: 'M2.5 15.5 6.5 4.5l4 11M3.9 11.8h5.2M12.6 9.6c.6-.8 1.5-1.2 2.6-1.2 1.6 0 2.5.9 2.5 2.4v4.7M17.7 12.3c-3.5-.3-5.3.5-5.3 1.7 0 .9.7 1.5 1.9 1.5 1.5 0 3.4-1 3.4-3.2',
};
function ricon(name, size = 17) {
  if (!LOCAL_ICONS[name]) return icon(name, size);
  return `<svg class="ico" width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${LOCAL_ICONS[name]}"/></svg>`;
}

// ---------- Optionen (aus route.query) ----------

let O = null; // aktuelle Optionen
let teardown = null; // app.js ruft cleanup bei Navigation innerhalb derselben Ansicht nicht auf

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function readOpts(route) {
  const q = route.query;
  const def = available().find(r => r.id === q.get('type')) || REPORTS[0];
  const cur = St.currentPerson();
  const pid = St.person(q.get('person'))?.id || cur?.id || null;
  const year = new Date().getFullYear();
  return {
    query: q,
    type: def.id,
    def,
    pid,
    gen: def.gen ? clamp(parseInt(q.get('gen'), 10) || def.gen[2], def.gen[0], def.gen[1]) : 0,
    priv: q.get('priv') === '1',
    dir: q.get('dir') === 'desc' ? 'desc' : 'anc',
    fam: q.get('fam') || '',
    inlaws: q.get('inlaws') !== '0',
    sort: q.get('sort') || '',
    status: q.get('status') || 'all',
    evtype: q.get('evtype') || '',
    undated: q.get('undated') === '1',
    year: clamp(parseInt(q.get('year'), 10) || year, 1, 9999),
    memorial: q.get('memorial') === '1',
    noph: q.get('noph') === '1',
    src: q.get('src') === '1',
    foto: q.get('foto') === '1',
    nolive: q.get('nolive') === '1',
    limit: [100, 200, 500, 2000].includes(+q.get('limit')) ? +q.get('limit') : 200,
  };
}

function hrefFor(changes) {
  const q = new URLSearchParams(O.query);
  for (const [k, v] of Object.entries(changes)) {
    if (v == null || v === '') q.delete(k); else q.set(k, v);
  }
  return '#/reports?' + q.toString();
}
function setOpt(changes) { window.FT.go(hrefFor(changes)); }

// ---------- Kleine Helfer ----------

const hidden = p => !!(p && p.is_private && !O.priv);
const nl2br = s => esc(s).replace(/\r?\n/g, '<br>');
const g3 = (p, m, f, n) => (p?.gender === 'M' ? m : p?.gender === 'F' ? f : n);
const todayLong = () => new Date().toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' });
const isTr = () => getLang() === 'tr';
const pad = n => String(n).padStart(2, '0');
/** Anzahl mit Tausendertrennung in der Mehrzahlform: tn(5, '{n} Person', '{n} Personen', { n: fmtNum(5) }) → „5 Personen“. */
const cnt = (n, one, other) => tn(n, one, other, { n: fmtNum(n) });

/** Aufzählung „A, B und C“ / „A, B and C“ / „A, B ve C“ (Elemente dürfen HTML sein). */
function joinList(arr) {
  const a = arr.filter(Boolean);
  if (a.length <= 1) return a[0] || '';
  return new Intl.ListFormat(locale(), { style: 'long', type: 'conjunction' }).format(a);
}
// Zahlwörter 2–12 für den Erzählbericht („zwei Söhne“); ab 13 Ziffern
const NUM_WORDS = [N_('zwei'), N_('drei'), N_('vier'), N_('fünf'), N_('sechs'), N_('sieben'), N_('acht'), N_('neun'), N_('zehn'), N_('elf'), N_('zwölf')];
const numWord = n => (n >= 2 && n <= 12 ? t(NUM_WORDS[n - 2]) : fmtNum(n));
/** Ordnungszahl: „3.“ (Deutsch, Türkisch) bzw. „3rd“ (Englisch – Intl kennt keine Ordinal-Formatierung). */
function ordinal(n) {
  if (getLang() !== 'en') return `${fmtNum(n)}.`;
  const suffix = { one: 'st', two: 'nd', few: 'rd' }[new Intl.PluralRules('en-GB', { type: 'ordinal' }).select(n)] || 'th';
  return `${fmtNum(n)}${suffix}`;
}
/** Monatsname in der Sprache der Oberfläche (1–12). */
const monthName = m => new Intl.DateTimeFormat(locale(), { month: 'long' }).format(new Date(2000, m - 1, 15));
const ROMAN = n => {
  let out = '';
  for (const [v, s] of [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]) {
    while (n >= v) { out += s; n -= v; }
  }
  return out;
};

// Sprachabhängige Satzglieder. Die türkischen Vorlagen bekommen Orte und Namen bereits mit Endung
// („Köln'de“, „Ahmet'in“) – Endungen richten sich nach dem Wort (Vokalharmonie) und passen nicht in eine feste Vorlage.

/** Ort als Satzglied (HTML): „in Köln“ (Deutsch und Englisch gleich) bzw. „Köln'de“. */
function inPlace(name) {
  if (!name) return '';
  return isTr() ? esc(trCase(name, 'loc')) : `in ${esc(name)}`;
}
/** Türkisch: Name im Genitiv („Ahmet Yılmaz'ın“) für Vorlagen wie „{name} ataları“; sonst unverändert. */
const trGen = (html, text) => (isTr() && text ? `${html}'${trSuffix(text, 'gen')}` : html);
/** Türkisch: Ort mit Endung (Ablativ „Berlin'den“, Dativ „Almanya'ya“) als HTML; sonst nur der Name. */
const trPlace = (name, kase) => esc(isTr() ? trCase(name, kase) : name);

/** Personenname als Link (oder „Private Person“). */
function pl(p, { dates = false } = {}) {
  if (!p) return `<span class="rp-muted">${esc(t('unbekannt'))}</span>`;
  if (hidden(p)) return `<span class="rp-private">${esc(t('Private Person'))}</span>`;
  return personLink(p, { dates });
}
function nameText(p) {
  if (!p) return t('Unbekannt');
  if (hidden(p)) return t('Private Person');
  return St.fullName(p);
}
function placeShort(ev) {
  const p = St.place(ev?.place_id);
  if (!p) return '';
  // Ohne Ortsnamen die genaueste vorhandene Ebene (Kreis, Region) statt nur des Landes
  return [p.name || p.county || p.state, p.country].filter(Boolean).join(', ') || St.placeName(p);
}
/** "12.03.1950 in Berlin" */
function datePlace(ev, { long = false } = {}) {
  if (!ev) return '';
  const pl_ = long ? St.eventPlace(ev) : placeShort(ev);
  return [esc(fmtDate(ev.date || '')), inPlace(pl_)].filter(Boolean).join(' ');
}
/** Kompakte Lebensdaten: "* 12.03.1950 in Berlin, † 01.02.2020 in Köln" */
function vitals(p, { places = true } = {}) {
  if (!p || hidden(p)) return '';
  const out = [];
  const b = St.birthEvent(p), d = St.deathEvent(p);
  const one = (ev, sym) => {
    if (!ev || (!ev.date && !ev.place_id)) return;
    const pl_ = places ? placeShort(ev) : '';
    out.push(`${sym} ${[esc(fmtDate(ev.date || '')), inPlace(pl_)].filter(Boolean).join(' ')}`); // schmales geschütztes Leerzeichen
  };
  one(b, b?.type === 'BIRT' ? '*' : '~');
  const before = out.length;
  one(d, d?.type === 'DEAT' ? '†' : d?.type === 'CREM' ? '⚱' : '▭');
  // Tod ohne Datum und Ort: trotzdem kennzeichnen, sonst wirkt die Person lebend
  if (d && out.length === before) out.push(d.type === 'DEAT' ? `† ${esc(t('verstorben'))}` : d.type === 'CREM' ? `⚱ ${esc(t('eingeäschert'))}` : `▭ ${esc(t('bestattet'))}`);
  return out.join(', ');
}
function shortYears(p) {
  if (!p || hidden(p)) return '';
  const ls = St.lifespan(p);
  return ls ? `(${esc(ls)})` : '';
}
function evLabel(ev) { return esc(St.eventLabel(ev)); }
function evDetails(ev) {
  const parts = [];
  if (ev.value) parts.push(esc(ev.value));
  if (ev.description && ev.type !== 'EVEN' && ev.type !== 'FACT') parts.push(esc(ev.description));
  if (ev.cause) parts.push(th('Ursache: {cause}', { cause: esc(ev.cause) }));
  if (ev.notes) parts.push(`<span class="rp-evnote">${nl2br(ev.notes)}</span>`);
  return parts.join('<br>');
}
function realBirth(p) { return St.eventsOf(p?.id).find(e => e.type === 'BIRT') || null; }
/** Kinder nach Geburtsdatum (ohne Datum am Ende, sonst Reihenfolge der Daten). */
const byBirth = list => list.slice().sort((a, b) => (St.birthEvent(a)?.date_sort || '99999999').localeCompare(St.birthEvent(b)?.date_sort || '99999999'));
/** „Lebt“ für die Wahl des Tempus – dieselbe Einschätzung wie Status-Zeile und Filter (St.lifeStatus). */
const aliveForProse = p => St.lifeStatus(p).living;
/** Status-Text: „lebend“/„verstorben“, bei geschätztem Status mit „vermutlich“. */
function statusText(p) {
  const ls = St.lifeStatus(p);
  if (ls.certain) return ls.living ? t('lebend') : t('verstorben');
  return ls.living ? t('vermutlich lebend') : t('vermutlich verstorben');
}
const hasName = p => !!((p?.first_name || '').trim() || (p?.last_name || '').trim());
function ageAt(p, ev) {
  const b = realBirth(p);
  if (!b?.date || !ev?.date || ev === b) return null;
  const y = yearsBetween(b.date, ev.date);
  return y != null && y >= 0 ? y : null;
}
function familyMembers(f) {
  return [St.person(f?.man_id), St.person(f?.woman_id)].filter(Boolean);
}
function relTypeLabel(t_) { return FAMILY_REL_TYPES.some(x => x.type === t_) ? typeLabel(FAMILY_REL_TYPES, t_) : ''; }
function childRelLabel(t_) { return CHILD_REL_TYPES.some(x => x.type === t_) ? typeLabel(CHILD_REL_TYPES, t_) : ''; }
function section(title, body, { cls = '' } = {}) {
  if (!body) return '';
  return `<section class="rp-sec ${cls}"><h2 class="rp-h2">${esc(title)}</h2>${body}</section>`;
}
function emptyMsg(text) { return `<p class="rp-empty">${esc(text)}</p>`; }

// Generationsbezeichnungen. {gen} = „Generation IV“ gehört zum Schlüssel: „Enkel“ allein hieße auch „Enkelsohn“.
const ANC_GEN = [N_('{gen} Ausgangsperson'), N_('{gen} Eltern'), N_('{gen} Großeltern'), N_('{gen} Urgroßeltern'), N_('{gen} Ururgroßeltern'), N_('{gen} Urururgroßeltern')];
const DESC_GEN = [N_('{gen} Ausgangsperson'), N_('{gen} Kinder'), N_('{gen} Enkel'), N_('{gen} Urenkel'), N_('{gen} Ururenkel'), N_('{gen} Urururenkel')];
// Traditionelle deutsche Namen der Ahnengenerationen – gibt es nur im Deutschen, daher nur dort angezeigt
const TRAD = ['', '', '', '', 'Alteltern', 'Altgroßeltern', 'Alturgroßeltern', 'Obereltern', 'Obergroßeltern', 'Oberurgroßeltern', 'Stammeltern', 'Stammgroßeltern', 'Stammurgroßeltern', 'Ahneneltern', 'Ahnengroßeltern', 'Ahnenurgroßeltern']; // i18n-ignore (nur deutsch)

/** Überschrift einer Generation (HTML): „<span>Generation IV</span> Ururgroßeltern (Alteltern)“. no = angezeigte Nummer. */
function genHeading(no, g, anc) {
  const gen = `<span class="rp-gen-no">${esc(t('Generation {n}', { n: no }))}</span>`;
  const list = anc ? ANC_GEN : DESC_GEN;
  let h = g < list.length ? th(list[g], { gen }) : th(anc ? N_('{gen} {n}-fach Urgroßeltern') : N_('{gen} {n}-fach Urenkel'), { gen, n: greatNth(g - 2) }); // en: „21st great-…“
  if (anc && TRAD[g] && getLang() === 'de') h += ` (${TRAD[g]})`;
  return h;
}

// ---------- Datumsprosa für den Erzählbericht ----------

/** Kanonischer Datumsteil („12.03.1950“, „03.1950“, „1950“) für fmtDateLong(). */
const canon = a => (a.d && a.m ? `${pad(a.d)}.${pad(a.m)}.${a.y}` : a.m ? `${pad(a.m)}.${a.y}` : String(a.y));
const longPt = a => fmtDateLong(canon(a));

/** "am 12. März 1990", "um 1900", "vor dem 3. Mai 1890", "zwischen 1900 und 1905" … – Ergebnis ist HTML (Freitext escaped). */
function dateProse(str) {
  const p = parseDate(str);
  if (!p) return '';
  const a = p.a;
  // Vorlage je Genauigkeit: Tag bekannt / nur Monat / nur Jahr
  const by = (day, month, year) => esc(a.d && a.m ? t(day, { date: longPt(a) }) : a.m ? t(month, { month: monthName(a.m), year: a.y }) : t(year, { year: a.y }));
  switch (p.q) {
    case '': return by(N_('am {date}'), N_('im {month} {year}'), N_('im Jahr {year}'));
    case 'abt': return by(N_('etwa am {date}'), N_('etwa im {month} {year}'), N_('um {year}'));
    case 'est': return by(N_('schätzungsweise am {date}'), N_('schätzungsweise im {month} {year}'), N_('schätzungsweise im Jahr {year}'));
    case 'cal': return by(N_('rechnerisch am {date}'), N_('rechnerisch im {month} {year}'), N_('rechnerisch im Jahr {year}'));
    case 'bef': return by(N_('vor dem {date}'), N_('vor {month} {year}'), N_('vor {year}'));
    case 'aft': return by(N_('nach dem {date}'), N_('nach {month} {year}'), N_('nach {year}'));
    case 'bet': return esc(t('zwischen {start} und {end}', { start: longPt(a), end: longPt(p.b) }));
    case 'from': return esc(p.b ? t('von {start} bis {end}', { start: longPt(a), end: longPt(p.b) }) : t('von {start}', { start: longPt(a) }));
    case 'to': return esc(t('bis {end}', { end: longPt(a) }));
    case 'text': return th('(Datumsangabe „{text}“)', { text: esc(p.text) });
    default: return esc(fmtDateLong(str));
  }
}
/** Freitext-Datum (nicht auswertbar) – kann nicht am Satzanfang stehen. */
const isTextDate = str => parseDate(str)?.q === 'text';
function isApprox(str) {
  const p = parseDate(str);
  return !p || p.q !== '';
}
function placeIn(ev) { return inPlace(placeShort(ev)); }

/**
 * Satz aus einer Vorlage (HTML): Platzhalter füllen (Werte sind bereits HTML), Leerzeichen leerer Satzglieder
 * und „,.“ bereinigen, groß beginnen (außer bei einem Namen – der bleibt, wie er erfasst ist).
 */
function prose(key, params) {
  let s = th(key, params).replace(/\s+/g, ' ').replace(/\s+([.,;:])/g, '$1').replace(/,([.;])/g, '$1').trim();
  if (s && s[0] !== '<') s = s[0].toLocaleUpperCase(locale()) + s.slice(1);
  return s;
}

// ---------- Rahmen ----------

export default {
  title: N_('Berichte'),
  inspector: false,
  render(el, route) {
    teardown?.();
    teardown = null;
    O = readOpts(route);
    const root = document.createElement('div');
    root.className = 'rp-layout';
    el.innerHTML = '';
    el.append(root);

    let built;
    try {
      built = build();
    } catch (e) {
      console.error(e);
      built = { title: t(O.def.title), body: `<p class="rp-empty">${th('Der Bericht konnte nicht erstellt werden: {error}', { error: esc(e.message) })}</p>` };
    }

    root.innerHTML = `
      <aside class="rp-types no-print" aria-label="${esc(t('Berichtsarten'))}">${typeList()}</aside>
      <section class="rp-main">
        <div class="rp-bar no-print">${optionsBar()}</div>
        <div class="rp-canvas" data-keep-scroll="rp-canvas">
          <article class="rp-paper" id="rp-paper" lang="${esc(getLang())}">
            <header class="rp-head">
              <div class="rp-head-meta"><span>${esc(S.settings.tree_name || NAME)}</span><span>${esc(todayLong())}</span></div>
              <h1 class="rp-title">${esc(built.title || t(O.def.title))}</h1>
              ${built.subtitle ? `<div class="rp-subtitle">${built.subtitle}</div>` : ''}
            </header>
            <div class="rp-body">${built.body || ''}</div>
            <footer class="rp-foot">${esc(t('Erstellt mit {app} am {date}', { app: NAME, date: todayLong() }))}${St.offline() ? ` · ${esc(St.offline().text())}` : ''}</footer>
          </article>
        </div>
      </section>`;

    // Schmale Ansicht: aktive Berichtsart in der waagerechten Leiste sichtbar machen
    const types = root.querySelector('.rp-types'), onType = root.querySelector('.rp-type.on');
    if (types && onType && types.scrollWidth > types.clientWidth + 4) types.scrollLeft = Math.max(0, onType.offsetLeft - 8);

    let alive = true;
    if (built.after) {
      Promise.resolve(built.after(root.querySelector('.rp-body'), () => alive)).catch(e => {
        if (!alive) return;
        const b = root.querySelector('.rp-body');
        if (b) b.innerHTML = `<p class="rp-empty">${th('Fehler: {error}', { error: esc(e.message) })}</p>`;
      });
    }

    root.addEventListener('change', e => {
      const t_ = e.target.closest('[data-opt]');
      if (!t_) return;
      const v = t_.type === 'checkbox' ? (t_.checked ? '1' : '0') : t_.value;
      setOpt({ [t_.dataset.opt]: v });
    });
    root.addEventListener('click', async e => {
      const segBtn = e.target.closest('button[data-opt]');
      if (segBtn) { setOpt({ [segBtn.dataset.opt]: segBtn.dataset.val }); return; }
      const act = e.target.closest('[data-act]');
      if (act) {
        const a = act.dataset.act;
        if (a === 'pick') {
          const choice = await pickPerson({ title: t('Person für den Bericht wählen'), allowNew: false });
          if (choice?.id) setOpt({ person: choice.id, fam: '' });
        } else if (a === 'home') {
          const sp = St.startPerson();
          if (sp) setOpt({ person: sp.id, fam: '' });
        } else if (a === 'ics') {
          act.disabled = true;
          try { await calendarDialog(); } catch (err) { errorToast(err); } finally { act.disabled = false; }
        } else if (a === 'print') {
          window.print();
        } else if (a === 'html') {
          act.disabled = true;
          try { await exportHtml(root, built); } catch (err) { errorToast(err); } finally { act.disabled = false; }
        }
        return;
      }
      const link = e.target.closest('.rp-paper a[data-pid]');
      if (link) {
        e.preventDefault();
        window.FT.openPerson(link.dataset.pid);
      }
    });
    teardown = () => { alive = false; teardown = null; };
    return teardown;
  },
};

function typeList() {
  const groups = [];
  for (const r of available()) {
    let g = groups.find(x => x.name === r.group);
    if (!g) groups.push(g = { name: r.group, items: [] });
    g.items.push(r);
  }
  return groups.map(g => `
    <div class="rp-types-group">${esc(t(g.name))}</div>
    ${g.items.map(r => `<a class="rp-type${r.id === O.type ? ' on' : ''}" href="${esc(hrefFor({ type: r.id, gen: '', fam: '', sort: '' }))}" ${r.id === O.type ? 'aria-current="page"' : ''}>
      <span class="rp-type-ico">${ricon(r.icon, 17)}</span>
      <span class="rp-type-text"><b>${esc(t(r.title))}</b><small>${esc(t(r.desc))}</small></span>
    </a>`).join('')}`).join('');
}

function optionsBar() {
  const d = O.def;
  const parts = [];
  const sel = (opt, options, value, label) => `<label class="rp-ctl"><span>${esc(label)}</span><select data-opt="${opt}">${options.map(([v, t_]) => `<option value="${esc(v)}"${String(v) === String(value) ? ' selected' : ''}>${esc(t_)}</option>`).join('')}</select></label>`;
  const chk = (opt, label, on, title = '') => `<label class="rp-ctl rp-check" ${title ? `title="${esc(title)}"` : ''}><input type="checkbox" data-opt="${opt}"${on ? ' checked' : ''}><span>${esc(label)}</span></label>`;
  const seg = (opt, options, value) => `<div class="seg rp-seg">${options.map(([v, t_]) => `<button type="button" data-opt="${opt}" data-val="${esc(v)}" class="${v === value ? 'on' : ''}">${esc(t_)}</button>`).join('')}</div>`;

  if (d.person) {
    const p = St.person(O.pid);
    parts.push(`<button class="btn rp-person-btn" data-act="pick" title="${esc(t('Person wählen'))}">${p ? avatar(p, 20) : ricon('user', 16)}<span>${esc(p ? St.fullName(p) : t('Person wählen …'))}</span><svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></button>`);
    const sp = St.startPerson();
    if (sp && sp.id !== O.pid) parts.push(`<button class="btn ghost small" data-act="home" title="${esc(t('Hauptperson verwenden'))}">${icon('home', 14)} ${esc(t('Hauptperson'))}</button>`);
  }
  if (d.id === 'family') {
    const ch = familyChoices(St.person(O.pid));
    if (ch.length > 1) parts.push(sel('fam', ch.map(c => [c.id, c.label]), currentFamily(ch)?.id || '', t('Familie')));
  }
  if (d.id === 'narrative') parts.push(seg('dir', [['anc', t('Vorfahren')], ['desc', t('Nachkommen')]], O.dir));
  if (d.gen) {
    const opts = [];
    for (let i = d.gen[0]; i <= d.gen[1]; i++) opts.push([i, String(i)]);
    parts.push(sel('gen', opts, O.gen, t('Generationen')));
  }
  if (d.id === 'kinship') parts.push(chk('inlaws', t('Angeheiratete'), O.inlaws));
  if (d.id === 'open') {
    parts.push(chk('src', t('Quellen'), O.src, t('Auch nach fehlenden Quellen fragen')));
    parts.push(chk('foto', t('Fotos'), O.foto, t('Auch nach fehlenden Fotos fragen')));
    parts.push(chk('nolive', t('Lebende ausblenden'), O.nolive, t('Für die Weitergabe an Außenstehende: Namen und Daten Lebender erscheinen nicht')));
  }
  if (d.id === 'persons') {
    parts.push(sel('sort', [['name', t('Name')], ['birth', t('Geburtsdatum')]], O.sort || 'name', t('Sortierung')));
    parts.push(sel('status', [['all', t('Alle')], ['living', t('Nur lebende')], ['dead', t('Nur verstorbene')]], O.status, t('Personen')));
  }
  if (d.id === 'events') {
    const types = new Map();
    for (const ev of S.data.events) {
      const k = `${ev.family_id ? 'f' : 'p'}:${ev.type}`;
      if (!types.has(k)) types.set(k, eventType(ev.type, ev.family_id ? 'family' : 'person').label);
    }
    const opts = [['', t('Alle Ereignisse')], ...[...types.entries()].sort((a, b) => compare(a[1], b[1]))];
    parts.push(sel('evtype', opts, O.evtype, t('Typ')));
    parts.push(chk('undated', t('Auch ohne Datum'), O.undated));
  }
  if (d.id === 'calendar') {
    const y = new Date().getFullYear();
    const years = [y - 1, y, y + 1, y + 2];
    if (!years.includes(O.year)) years.push(O.year);
    parts.push(sel('year', years.sort((a, b) => a - b).map(v => [v, String(v)]), O.year, t('Jahr')));
    parts.push(chk('memorial', t('Gedenktage'), O.memorial, t('Geburts- und Todestage verstorbener Personen')));
    parts.push(chk('noph', t('Platzhalter 1.1./1.7. ausblenden'), O.noph, t('In türkischen Registern steht bei unbekanntem Geburtstag oft der 1. Juli oder 1. Januar')));
  }
  if (d.id === 'surnames') parts.push(seg('sort', [['count', t('Häufigkeit')], ['alpha', t('Alphabetisch')]], O.sort === 'alpha' ? 'alpha' : 'count'));
  if (d.id === 'changes') parts.push(sel('limit', [[100, '100'], [200, '200'], [500, '500'], [2000, '2000']], O.limit, t('Einträge')));
  if (d.id !== 'changes') parts.push(chk('priv', t('Private Personen'), O.priv, t('Als privat markierte Personen einbeziehen')));

  return `<div class="rp-bar-left">${parts.join('')}</div>
    <div class="rp-bar-right">
      ${d.id === 'calendar' && !St.offline() ? `<button class="btn" data-act="ics" title="${esc(t('Geburtstage und Hochzeitstage als Kalenderdatei herunterladen'))}">${icon('events', 15)} ${esc(t('In den Kalender übernehmen'))}</button>` : ''}
      <button class="btn" data-act="print" title="${esc(t('Drucken oder als PDF sichern'))}">${icon('print', 15)} ${esc(t('Drucken / PDF'))}</button>
      <button class="btn" data-act="html" title="${esc(t('Bericht als eigenständige HTML-Datei speichern'))}">${icon('download', 15)} ${esc(t('Als HTML speichern'))}</button>
    </div>`;
}

function build() {
  if (O.def.person) {
    if (!S.data.persons.length) return { body: emptyMsg(t('Der Stammbaum enthält noch keine Personen.')) };
    const p = St.person(O.pid);
    if (!p) return { body: emptyMsg(t('Bitte oben eine Person auswählen.')) };
    if (hidden(p)) {
      return { subtitle: esc(t('Private Person')), body: emptyMsg(t('Diese Person ist als privat markiert. Aktivieren Sie „{option}“, um sie in den Bericht aufzunehmen.', { option: t('Private Personen') })) };
    }
  }
  switch (O.type) {
    case 'person': return rPerson();
    case 'family': return rFamily();
    case 'narrative': return rNarrative();
    case 'ancestors': return rAncestors();
    case 'descendants': return rDescendants();
    case 'kinship': return rKinship();
    case 'open': return rOpen();
    case 'persons': return rPersons();
    case 'events': return rEvents();
    case 'calendar': return rCalendar();
    case 'places': return rPlaces();
    case 'surnames': return rSurnames();
    case 'changes': return rChanges();
    default: return { body: '' };
  }
}

// ---------- Personenbericht ----------

const QUAL = [N_('unzuverlässig'), N_('fragwürdig'), N_('Sekundärquelle'), N_('Primärquelle')];

function rPerson() {
  const p = St.person(O.pid);
  const photo = St.photoOf(p);
  const b = St.birthEvent(p), d = St.deathEvent(p);
  const living = aliveForProse(p);
  const age = St.age(p);
  const lab = St.label(p.label_id);
  const events = St.eventsOf(p.id);
  const facts = events.filter(ev => eventType(ev.type, 'person').fact);
  const evs = events.filter(ev => !eventType(ev.type, 'person').fact);

  const overview = [
    [t('Geschlecht'), esc(genderLabel(p.gender))],
    b ? [eventType(b.type === 'BIRT' ? 'BIRT' : 'CHR').label, datePlace(b, { long: true }) || '—'] : null,
    d ? [eventType(d.type).label, datePlace(d, { long: true }) || esc(t('verstorben'))] : null,
    [t('Status'), esc(statusText(p))],
    age != null ? [living ? t('Alter') : t('Erreichtes Alter'), esc(living ? tn(age, '{n} Jahr||Alter', '{n} Jahre||Alter', { n: fmtNum(age) }) : tn(age, '{n} Jahr', '{n} Jahre', { n: fmtNum(age) }))] : null,
    p.nickname ? [t('Rufname'), esc(p.nickname)] : null,
    lab ? [t('Etikett'), `<span class="rp-dot" style="background:${esc(lab.color)}"></span> ${esc(lab.title)}`] : null,
  ].filter(Boolean);

  const hero = `<div class="rp-hero">
    ${photo && !bildFehlt(St.mediaUrl(photo.thumb || photo.file)) ? `<img class="rp-photo" src="${esc(St.mediaUrl(photo.thumb || photo.file))}" alt="">` : ''}
    <div class="rp-hero-text">
      <div class="rp-hero-name">${esc(St.fullName(p))}</div>
      <dl class="rp-dl">${overview.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl>
    </div>
  </div>`;

  // Namen
  const names = S.personNames.get(p.id) || [];
  let namesHtml = '';
  if (names.length || p.name_prefix || p.name_suffix) {
    const rows = [[
      t('Hauptname'), [p.name_prefix, p.first_name].filter(Boolean).join(' '), [p.last_name, p.name_suffix].filter(Boolean).join(' '),
    ], ...names.map(n => [NAME_TYPES.some(x => x.type === n.type) ? typeLabel(NAME_TYPES, n.type) : t('Name'), n.first_name, n.last_name])];
    namesHtml = table([t('Art'), t('Vorname(n)'), t('Nachname')], rows.map(r => r.map(c => esc(c || '—'))), { cls: 'rp-t-names' });
  }

  // Ereignisse
  const evRows = evs.map(ev => {
    const a = ageAt(p, ev);
    return [evLabel(ev), esc(fmtDate(ev.date) || '—'), esc(St.eventPlace(ev) || ''), a != null ? `${a}` : '', evDetails(ev)];
  });
  const evHtml = evRows.length ? table([t('Ereignis'), t('Datum'), t('Ort'), t('Alter'), t('Details')], evRows, { cls: 'rp-t-events', numCols: [3] }) : '';

  // Fakten
  const factRows = facts.map(ev => [evLabel(ev), esc(ev.value || ev.description || '—'), esc(fmtDate(ev.date || '')), esc(St.eventPlace(ev) || ''), ev.notes ? `<span class="rp-evnote">${nl2br(ev.notes)}</span>` : '']);
  const factHtml = factRows.length ? table([t('Fakt'), t('Wert'), t('Datum'), t('Ort'), t('Notiz')], factRows) : '';

  // Eltern
  const unknown = `<span class="rp-muted">${esc(t('unbekannt'))}</span>`;
  const pfs = St.parentFamilies(p.id);
  const parentsHtml = pfs.map(pf => {
    const m = St.marriageEvent(pf.family);
    const rel = pf.rel && pf.rel !== 'natural' ? ` <span class="rp-tag">${esc(childRelLabel(pf.rel))}</span>` : '';
    return `<div class="rp-kv">
      ${pfs.length > 1 ? `<div class="rp-kv-head">${esc(t('Elternfamilie'))}${rel}</div>` : rel ? `<div class="rp-kv-head">${rel}</div>` : ''}
      <div class="rp-kv-row"><span>${esc(t('Vater'))}</span><div>${pf.father ? `${pl(pf.father)} <span class="rp-vitals">${vitals(pf.father)}</span>` : unknown}</div></div>
      <div class="rp-kv-row"><span>${esc(t('Mutter'))}</span><div>${pf.mother ? `${pl(pf.mother)} <span class="rp-vitals">${vitals(pf.mother)}</span>` : unknown}</div></div>
      ${m && (m.date || m.place_id) ? `<div class="rp-kv-row"><span>${esc(t('Hochzeit'))}</span><div>⚭ ${datePlace(m, { long: true })}</div></div>` : ''}
    </div>`;
  }).join('');

  // Geschwister
  const sibs = St.siblingsOf(p.id).filter(s => !hidden(s.person));
  const sibHtml = sibs.length ? table([t('Beziehung'), t('Name'), t('Lebensdaten')], sibs.map(s => [
    esc(s.half ? g3(s.person, t('Halbbruder'), t('Halbschwester'), t('Halbgeschwister')) : g3(s.person, t('Bruder'), t('Schwester'), t('Geschwister||Rolle'))),
    pl(s.person), vitals(s.person),
  ])) : '';

  // Partner & Kinder
  const fams = St.partnerFamilies(p.id);
  const famHtml = fams.map(({ family, partner }, i) => {
    const fev = St.familyEventsOf(family.id);
    const kids = byBirth(St.childrenOfFamily(family.id).filter(k => !hidden(k)));
    const rt = relTypeLabel(family.rel_type);
    const kidRel = new Map((S.kids.get(family.id) || []).map(c => [c.child_id, c.relation]));
    return `<div class="rp-family">
      <div class="rp-family-head">
        <span class="rp-family-no">${fams.length > 1 ? `${i + 1}.` : ''}</span>
        <div><div class="rp-family-partner">${partner ? pl(partner) : `<span class="rp-muted">${esc(t('Unbekannter Partner'))}</span>`} ${partner && !hidden(partner) ? `<span class="rp-vitals">${vitals(partner)}</span>` : ''}</div>
        ${rt ? `<div class="rp-muted rp-small">${esc(rt)}</div>` : ''}</div>
      </div>
      ${fev.length ? `<ul class="rp-evlist">${fev.map(ev => `<li><b>${evLabel(ev)}</b> ${datePlace(ev, { long: true })}${evDetails(ev) ? ` – ${evDetails(ev)}` : ''}</li>`).join('')}</ul>` : ''}
      ${kids.length ? table(['', t('Kind'), t('Geburt'), t('Tod')], kids.map((k, j) => [
        `${j + 1}.`, `${pl(k)}${kidRel.get(k.id) && kidRel.get(k.id) !== 'natural' ? ` <span class="rp-tag">${esc(childRelLabel(kidRel.get(k.id)))}</span>` : ''}`,
        datePlace(St.birthEvent(k)), datePlace(St.deathEvent(k)),
      ]), { cls: 'rp-t-kids' }) : `<p class="rp-muted rp-small">${esc(t('Keine Kinder erfasst.'))}</p>`}
      ${family.notes ? `<p class="rp-note">${nl2br(family.notes)}</p>` : ''}
    </div>`;
  }).join('');

  // Quellen
  const cites = [];
  const addC = (arr, ref) => { for (const c of arr || []) cites.push({ c, ref }); };
  addC(S.citations.person_id.get(p.id), t('Person'));
  for (const ev of events) addC(S.citations.event_id.get(ev.id), St.eventLabel(ev));
  for (const { family } of fams) {
    addC(S.citations.family_id.get(family.id), t('Familie'));
    for (const ev of St.familyEventsOf(family.id)) addC(S.citations.event_id.get(ev.id), St.eventLabel(ev));
  }
  const srcHtml = cites.length ? table(['', t('Quelle'), t('Fundstelle'), t('Bezug'), t('Qualität')], cites.map(({ c, ref }, i) => {
    const s = St.source(c.source_id);
    return [`${i + 1}.`, s ? `<b>${esc(s.title || t('Ohne Titel'))}</b>${s.author ? `<br><span class="rp-small">${esc(s.author)}</span>` : ''}${s.repository ? `<br><span class="rp-small rp-muted">${esc(s.repository)}</span>` : ''}` : `<span class="rp-muted">${esc(t('Quelle fehlt'))}</span>`,
      esc(c.page || ''), esc(ref), c.quality != null && QUAL[c.quality] ? esc(t(QUAL[c.quality])) : ''];
  })) : '';

  const body = [
    hero,
    section(t('Namen'), namesHtml),
    section(t('Ereignisse'), evHtml || emptyMsg(t('Keine Ereignisse erfasst.'))),
    section(t('Fakten'), factHtml),
    section(t('Eltern'), parentsHtml || emptyMsg(t('Keine Eltern erfasst.'))),
    section(t('Geschwister ({n})', { n: sibs.length }), sibHtml),
    section(fams.length > 1 ? t('Partner und Kinder ({n})', { n: fams.length }) : t('Partner und Kinder'), famHtml || emptyMsg(t('Keine Partner erfasst.'))),
    section(t('Notizen'), p.notes ? `<p class="rp-note">${nl2br(p.notes)}</p>` : ''),
    section(t('Quellen'), srcHtml),
  ].join('');
  return { title: t('Personenbericht'), subtitle: `${esc(St.fullName(p))}${St.lifespan(p) ? ` <span>${esc(St.lifespan(p))}</span>` : ''}`, body };
}

/** Tabelle (Zellen bereits HTML). */
function table(head, rows, { cls = '', numCols = [] } = {}) {
  const num = i => (numCols.includes(i) ? ' class="rp-num"' : '');
  return `<table class="rp-table ${cls}"><thead><tr>${head.map((h, i) => `<th${num(i)}>${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td${num(i)}>${c ?? ''}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

// ---------- Familienblatt ----------

function familyChoices(p) {
  if (!p) return [];
  const out = [];
  for (const { family, partner } of St.partnerFamilies(p.id)) {
    out.push({ id: family.id, family, label: partner ? t('Mit {name}', { name: nameText(partner) }) : t('Mit unbekanntem Partner') });
  }
  for (const pf of St.parentFamilies(p.id)) {
    const names = [pf.father, pf.mother].filter(Boolean).map(nameText).join(' & ');
    out.push({ id: pf.family.id, family: pf.family, label: names ? t('Elternfamilie ({names})', { names }) : t('Elternfamilie') });
  }
  return out;
}
function currentFamily(choices) {
  return choices.find(c => c.id === O.fam) || choices[0] || null;
}

function rFamily() {
  const p = St.person(O.pid);
  const ch = currentFamily(familyChoices(p));
  if (!ch) return { subtitle: esc(St.fullName(p)), body: emptyMsg(t('Für diese Person ist weder eine Partner- noch eine Elternfamilie erfasst.')) };
  const f = ch.family;
  const man = St.person(f.man_id), woman = St.person(f.woman_id);
  const married = f.rel_type === 'married' || f.rel_type === 'divorced';
  const unknown = `<span class="rp-muted">${esc(t('unbekannt'))}</span>`;

  const partnerCol = (q, role) => {
    if (!q) return `<div class="rp-fs-col"><div class="rp-fs-role">${esc(role)}</div><div class="rp-muted">${esc(t('unbekannt'))}</div></div>`;
    if (hidden(q)) return `<div class="rp-fs-col"><div class="rp-fs-role">${esc(role)}</div><div>${pl(q)}</div></div>`;
    const evs = St.eventsOf(q.id);
    const pick = (...types) => evs.find(e => types.includes(e.type));
    const occ = evs.filter(e => e.type === 'OCCU').map(e => e.value || e.description).filter(Boolean);
    const par = St.parentsOf(q.id);
    const others = St.partnerFamilies(q.id).filter(x => x.family.id !== f.id && x.partner).map(x => pl(x.partner));
    const bur = pick('BURI', 'CREM');
    const rows = [
      [eventType('BIRT').label, pick('BIRT')], [eventType('CHR').label, pick('CHR', 'BAPM')], [eventType('DEAT').label, pick('DEAT')],
      [eventType(bur?.type === 'CREM' ? 'CREM' : 'BURI').label, bur],
    ].filter(([, ev]) => ev).map(([k, ev]) => [k, datePlace(ev, { long: true }) || '—']);
    if (occ.length) rows.push([eventType('OCCU').label, esc(occ.join(', '))]);
    rows.push([t('Vater'), par.father ? pl(par.father) + ` <span class="rp-vitals">${shortYears(par.father)}</span>` : unknown]);
    rows.push([t('Mutter'), par.mother ? pl(par.mother) + ` <span class="rp-vitals">${shortYears(par.mother)}</span>` : unknown]);
    if (others.length) rows.push([t('Weitere Partner'), others.join(', ')]);
    return `<div class="rp-fs-col ${q.gender === 'M' ? 'is-m' : q.gender === 'F' ? 'is-f' : ''}">
      <div class="rp-fs-role">${esc(role)}</div>
      <div class="rp-fs-name">${pl(q)}</div>
      <dl class="rp-dl rp-dl-tight">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl>
    </div>`;
  };
  const role1 = married ? t('Ehemann') : t('Partner'), role2 = married ? t('Ehefrau') : t('Partnerin');

  const fev = St.familyEventsOf(f.id);
  const evHtml = fev.length
    ? table([t('Ereignis'), t('Datum'), t('Ort'), t('Details')], fev.map(ev => [evLabel(ev), esc(fmtDate(ev.date) || '—'), esc(St.eventPlace(ev) || ''), evDetails(ev)]))
    : emptyMsg(t('Keine Familienereignisse erfasst.'));

  const relOf = new Map((S.kids.get(f.id) || []).map(c => [c.child_id, c.relation]));
  const kidRows = byBirth(St.childrenOfFamily(f.id).filter(k => !hidden(k))).map(k => ({ k, rel: relOf.get(k.id) }));
  const kidsHtml = kidRows.length ? table(['', t('Name'), t('Geburt'), t('Tod'), t('Partner')], kidRows.map(({ k, rel }, i) => {
    const sp = St.partnerFamilies(k.id).filter(x => x.partner).map(x => {
      const m = St.marriageEvent(x.family);
      return `${pl(x.partner)}${m?.date ? ` <span class="rp-vitals">⚭ ${esc(fmtDate(m.date))}</span>` : ''}`;
    });
    return [
      `${i + 1}.`,
      `<span class="rp-gsym">${k.gender === 'M' ? '♂' : k.gender === 'F' ? '♀' : '⚲'}</span> ${pl(k)}${rel && rel !== 'natural' ? ` <span class="rp-tag">${esc(childRelLabel(rel))}</span>` : ''}`,
      datePlace(St.birthEvent(k)), datePlace(St.deathEvent(k)), sp.join('<br>'),
    ];
  }), { cls: 'rp-t-kids' }) : emptyMsg(t('Keine Kinder erfasst.'));

  const title = [man, woman].filter(Boolean).map(nameText).join(' & ') || t('Unbekanntes Paar');
  const body = `
    <div class="rp-fs-grid">${partnerCol(man, role1)}${partnerCol(woman, role2)}</div>
    ${section(t('Familie'), `<p>${esc(relTypeLabel(f.rel_type) || t('Beziehung unbekannt'))}</p>${evHtml}`)}
    ${section(t('Kinder ({n})', { n: kidRows.length }), kidsHtml)}
    ${section(t('Notizen'), f.notes ? `<p class="rp-note">${nl2br(f.notes)}</p>` : '')}`;
  return { title: t('Familienblatt'), subtitle: esc(title), body };
}

// ---------- Ahnenliste (Kekulé) ----------

/** Generationen [{n, p, dup?, fam?}] – Generation 0 = Ausgangsperson. Ahnenschwund wird als Verweis geführt. */
function kekule(root, maxGen) {
  const gens = [];
  const seen = new Map([[root.id, 1]]);
  let cur = [{ n: 1, p: root }];
  for (let g = 0; g <= maxGen && cur.length; g++) {
    gens.push(cur);
    if (g === maxGen) break;
    const next = [];
    for (const e of cur) {
      if (e.dup) continue;
      const { family, father, mother } = St.parentsOf(e.p.id);
      for (const [par, n] of [[father, 2 * e.n], [mother, 2 * e.n + 1]]) {
        if (!par) continue;
        const first = seen.get(par.id);
        if (first) next.push({ n, p: par, dup: first, fam: family });
        else { seen.set(par.id, n); next.push({ n, p: par, fam: family }); }
      }
    }
    cur = next;
  }
  return gens;
}

function rAncestors() {
  const root = St.person(O.pid);
  const gens = kekule(root, O.gen);
  const total = gens.slice(1).reduce((s, g) => s + g.length, 0);
  const dups = gens.slice(1).reduce((s, g) => s + g.filter(e => e.dup).length, 0);
  // Personen, die mehrfach vorkommen (nicht Zahl der Verweise – eine Person kann dreimal auftauchen)
  const dupPersons = new Set(gens.slice(1).flat().filter(e => e.dup).map(e => e.p.id)).size;
  const occ = p => St.eventsOf(p.id).filter(e => e.type === 'OCCU').map(e => e.value || e.description).filter(Boolean);

  const entry = e => {
    const p = e.p;
    const pos = e.n === 1 ? '' : e.n % 2 ? 'is-mother' : 'is-father';
    if (e.dup) {
      return `<div class="rp-anc is-dup ${pos}"><div class="rp-anc-no">${e.n}</div><div class="rp-anc-main">
        <div class="rp-anc-name">${pl(p)}</div><div class="rp-anc-facts rp-muted">${esc(t('siehe Nr. {n} (Ahnenschwund)', { n: e.dup }))}</div></div></div>`;
    }
    const lines = [];
    if (!hidden(p)) {
      const b = St.birthEvent(p), d = St.deathEvent(p);
      if (b && (b.date || b.place_id)) lines.push(`${b.type === 'BIRT' ? '*' : '~'} ${datePlace(b, { long: true })}`);
      const bur = St.eventsOf(p.id).find(x => x.type === 'BURI' || x.type === 'CREM');
      if (d && d.type === 'DEAT') lines.push(`† ${datePlace(d, { long: true }) || esc(t('verstorben'))}`);
      if (bur && (bur.date || bur.place_id)) lines.push(`${bur.type === 'CREM' ? '⚱' : '▭'} ${datePlace(bur, { long: true })}`);
      const o = occ(p);
      if (o.length) lines.push(th('Beruf: {jobs}', { jobs: esc(o.join(', ')) }));
      // Hochzeit der Eltern beim Vater (gerade Nummer) aufführen
      if (e.n % 2 === 0 && e.fam) {
        const m = St.marriageEvent(e.fam);
        if (m && (m.date || m.place_id)) lines.push(`⚭ ${datePlace(m, { long: true })}`);
      }
    }
    return `<div class="rp-anc ${pos}"><div class="rp-anc-no">${e.n}</div><div class="rp-anc-main">
      <div class="rp-anc-name">${pl(p)}</div>
      ${lines.length ? `<div class="rp-anc-facts">${lines.join('<br>')}</div>` : `<div class="rp-anc-facts rp-muted">${esc(t('Keine Lebensdaten erfasst'))}</div>`}
    </div></div>`;
  };

  let lead;
  if (total) {
    const nGen = gens.length - 1;
    const ancestors = tn(total - dups, '{n} Vorfahr', '{n} verschiedene Vorfahren', { n: fmtNum(total - dups) });
    const generations = tn(nGen, '{n} Generation', '{n} Generationen', { n: fmtNum(nGen) });
    lead = !dupPersons ? t('{ancestors} in {generations}.', { ancestors, generations })
      : dupPersons === 1 ? t('{ancestors} in {generations}, davon einer mehrfach (Ahnenschwund).', { ancestors, generations })
        : t('{ancestors} in {generations}, davon {n} mehrfach (Ahnenschwund).', { ancestors, generations, n: fmtNum(dupPersons) });
  } else lead = t('Für diese Person sind keine Vorfahren erfasst.');
  const body = `
    <p class="rp-lead">${esc(lead)}
    ${esc(t('Nummerierung nach Kekulé: Vater = 2 × n, Mutter = 2 × n + 1.'))}</p>
    ${gens.map((g, i) => {
      const possible = 2 ** i;
      return `<section class="rp-sec rp-gen">
        <h2 class="rp-h2">${genHeading(ROMAN(i + 1), i, true)}${i ? `<span class="rp-gen-count">${esc(t('{n} von {total}', { n: g.length, total: fmtNum(possible) }))}</span>` : ''}</h2>
        <div class="rp-anc-list">${g.map(entry).join('')}</div>
      </section>`;
    }).join('')}`;
  return { title: t('Ahnenliste'), subtitle: `${esc(St.fullName(root))}${St.lifespan(root) ? ` <span>${esc(St.lifespan(root))}</span>` : ''}`, body };
}

// ---------- Nachkommenbericht (d'Aboville) ----------

/** Flache Liste [{num, p, depth, dup?, viaIdx?}] in Tiefensuche. */
function daboville(root, maxGen) {
  const out = [];
  const seen = new Map();
  const walk = (p, num, depth, via) => {
    if (seen.has(p.id)) { out.push({ num, p, depth, dup: seen.get(p.id), via }); return; }
    seen.set(p.id, num);
    const entry = { num, p, depth, via };
    out.push(entry);
    if (depth >= maxGen) { entry.more = St.childrenOfPerson(p.id).length; return; }
    const fams = St.partnerFamilies(p.id);
    const done = new Set();
    let i = 0;
    fams.forEach(({ family }, fi) => {
      for (const c of byBirth(St.childrenOfFamily(family.id))) {
        if (done.has(c.id)) continue;
        done.add(c.id);
        i++;
        walk(c, `${num}.${i}`, depth + 1, fams.length > 1 ? fi + 1 : 0);
      }
    });
  };
  walk(root, '1', 0, 0);
  return out;
}

function partnerLines(p) {
  const fams = St.partnerFamilies(p.id);
  return fams.map(({ family, partner }, i) => {
    const m = St.marriageEvent(family);
    const div = St.familyEventsOf(family.id).find(e => e.type === 'DIV');
    const sym = family.rel_type === 'married' || family.rel_type === 'divorced' ? '⚭' : '∞';
    const when = m && (m.date || m.place_id) ? ` ${datePlace(m)}` : '';
    const pv = partner && !hidden(partner) ? vitals(partner) : '';
    const divTag = div?.date ? t('geschieden {date}', { date: fmtDate(div.date) }) : t('geschieden');
    return `<div class="rp-partner">${fams.length > 1 ? `<span class="rp-ord">${i + 1}.</span> ` : ''}${sym}${when} ${partner ? pl(partner) : `<span class="rp-muted">${esc(t('unbekannter Partner'))}</span>`}${pv ? ` <span class="rp-vitals">(${pv})</span>` : ''}${family.rel_type === 'divorced' || div ? ` <span class="rp-tag">${esc(divTag)}</span>` : ''}</div>`;
  }).join('');
}

function rDescendants() {
  const root = St.person(O.pid);
  const list = daboville(root, O.gen);
  // „siehe …“-Verweise sind keine weiteren Nachkommen
  const n = list.filter(e => !e.dup).length - 1;
  const refs = list.filter(e => e.dup).length;
  const maxDepth = Math.max(0, ...list.map(e => e.depth));
  const rows = list.map(e => {
    const p = e.p;
    if (e.dup) {
      return `<div class="rp-desc is-dup" style="--d:${Math.min(e.depth, 10)}"><span class="rp-desc-no">${e.num}</span><div class="rp-desc-main">
        <div>${pl(p)} <span class="rp-muted">${esc(t('– siehe {ref}', { ref: e.dup }))}</span></div></div></div>`;
    }
    const v = vitals(p);
    return `<div class="rp-desc" style="--d:${Math.min(e.depth, 10)}">
      <span class="rp-desc-no">${e.num}</span>
      <div class="rp-desc-main">
        <div class="rp-desc-name">${pl(p)}${e.via ? ` <span class="rp-muted rp-small">${esc(t('(aus {n}. Verbindung)', { n: e.via }))}</span>` : ''}</div>
        ${v ? `<div class="rp-vitals">${v}</div>` : ''}
        ${hidden(p) ? '' : partnerLines(p)}
        ${e.more ? `<div class="rp-muted rp-small">${esc(tn(e.more, '{n} weiteres Kind – nicht mehr im gewählten Generationsumfang', '{n} weitere Kinder – nicht mehr im gewählten Generationsumfang', { n: fmtNum(e.more) }))}</div>` : ''}
      </div>
    </div>`;
  }).join('');
  let lead;
  if (n) {
    const descendants = tn(n, '{n} Nachkomme', '{n} Nachkommen', { n: fmtNum(n) });
    const generations = tn(maxDepth, '{n} Generation', '{n} Generationen', { n: fmtNum(maxDepth) });
    lead = refs
      ? t('{descendants} in {generations}; {refs} auf bereits genannte Nachkommen (über mehrere Linien abstammend).', { descendants, generations, refs: tn(refs, 'ein weiterer Eintrag verweist', '{n} weitere Einträge verweisen', { n: fmtNum(refs) }) })
      : t('{descendants} in {generations}.', { descendants, generations });
  } else lead = t('Für diese Person sind keine Nachkommen erfasst.');
  const body = `<p class="rp-lead">${esc(lead)}
    ${esc(t('Nummerierung nach d’Aboville: Jedes Kind erhält die Nummer des Elternteils plus seine Geburtsposition.'))}</p>
    <div class="rp-desc-list">${rows}</div>`;
  return { title: t('Nachkommenbericht'), subtitle: `${esc(St.fullName(root))}${St.lifespan(root) ? ` <span>${esc(St.lifespan(root))}</span>` : ''}`, body };
}

// ---------- Offene Angaben (Liste zum Ausfüllen) ----------

/**
 * Was im Zweig einer Person (Nachkommen mit Partnern) noch fehlt: je Person die bekannten Daten und leere Schreiblinien.
 * Quellen und Fotos nur auf Wunsch – sonst hätte fast jede Person offene Zeilen. Eltern angeheirateter Partner gehören
 * nicht zum Zweig, eine Hochzeit wird nur einmal gefragt.
 */
function rOpen() {
  const root = St.person(O.pid);
  // Nicht gezeigt, auch nicht mit Namen: private Personen, vom Server anonymisierte und auf Wunsch alle Lebenden – nach der
  // vorsichtigen Regel des Servers (im Zweifel lebend), nicht nach der Schätzung für die Anzeige (St.isLiving)
  const living = O.nolive ? livingSet(S.data.persons.map(p => p.id), S.data) : new Set();
  const shown = p => !!p && !hidden(p) && !p.anonymized && !living.has(p.id);
  const line = daboville(root, O.gen).filter(e => !e.dup);
  const seen = new Set(line.map(e => e.p.id));
  const list = [];
  for (const e of line) {
    list.push({ p: e.p, num: e.num, of: null });
    for (const q of St.partnersOf(e.p.id)) if (!seen.has(q.id)) { seen.add(q.id); list.push({ p: q, num: '', of: e.p }); }
  }
  const people = list.filter(x => shown(x.p));
  const asked = new Set(); // Familien, deren Hochzeit schon gefragt ist
  let fields = 0, open = 0;
  const rows = [];
  for (const { p, num, of } of people) {
    const weddings = St.partnerFamilies(p.id).filter(({ family, partner }) => partner && ['married', 'divorced'].includes(family.rel_type) && !asked.has(family.id));
    const mine = new Set(weddings.map(x => x.family.id));
    mine.forEach(id => asked.add(id));
    const qs = questionsFor(p).filter(q => (q.key !== 'sources' || O.src) && (q.key !== 'photo' || O.foto)
      && (q.key !== 'parents' || !of) && (q.key !== 'marriage' || mine.has(q.fid)));
    // Gefragte Angaben: Geburtsdatum, Geburtsort, Eltern, bei Verstorbenen das Sterbedatum, je Ehe die Hochzeit …
    fields += 2 + (of ? 0 : 1) + (St.isLiving(p) ? 0 : 1) + mine.size + (O.src ? 1 : 0) + (O.foto ? 1 : 0);
    open += qs.length;
    if (qs.length) rows.push(openEntry(p, num, of, qs, shown));
  }
  const pct = !fields ? 0 : open ? Math.min(99, Math.floor((fields - open) / fields * 100)) : 100;
  const done = people.length - rows.length;
  const gone = list.length - people.length;
  const lead = [
    t('Nachkommen mit Partnern: {persons}, davon {n} mit offenen Angaben.', { persons: tn(people.length, '{n} Person', '{n} Personen', { n: fmtNum(people.length) }), n: fmtNum(rows.length) }),
    gone ? tn(gone, '{n} Person ist ausgeblendet (lebend oder privat).', '{n} Personen sind ausgeblendet (lebend oder privat).', { n: fmtNum(gone) }) : '',
  ].filter(Boolean).join(' ');
  const body = !people.length ? emptyMsg(t('Alle Personen dieses Zweigs sind ausgeblendet.')) : `
    <div class="rp-progress">
      <div class="rp-progress-head"><b>${esc(t('{pct} der gefragten Angaben sind vorhanden', { pct: fmtNum(pct / 100, { style: 'percent' }) }))}</b><span>${esc(t('vollständig: {n} von {total} Personen', { n: fmtNum(done), total: fmtNum(people.length) }))}</span></div>
      <div class="rp-meter"><span style="width:${pct}%"></span></div>
    </div>
    <p class="rp-lead">${esc(lead)}${rows.length ? `<br>${esc(t('Bitte ergänze, was du weißt – auch Ungefähres wie „um 1950“ hilft.'))}` : ''}</p>
    ${rows.join('') || emptyMsg(t('Keine offenen Angaben in diesem Zweig – sehr gut!'))}`;
  return { title: t('Offene Angaben'), subtitle: shown(root) ? `${esc(St.fullName(root))}${St.lifespan(root) ? ` <span>${esc(St.lifespan(root))}</span>` : ''}` : esc(hidden(root) ? t('Private Person') : t('Lebende Person')), body };
}

/** Eine Person mit Schreiblinien. Zur Unterscheidung Gleichnamiger: Lebensdaten und Eltern bzw. Partner. */
function openEntry(p, num, of, qs, shown) {
  const names = list => list.filter(shown).map(x => x.first_name || St.fullName(x));
  let who = '';
  if (of) who = shown(of) ? `⚭ ${St.fullName(of)}` : '';
  else {
    const { father, mother } = St.parentsOf(p.id);
    const par = names([father, mother]).join(' & ');
    const eltern = isTr() && par ? trCase(par, 'gen') : par;
    if (par) who = p.gender === 'F' ? t('Tochter von {eltern}', { eltern }) : p.gender === 'M' ? t('Sohn von {eltern}', { eltern }) : t('Kind von {eltern}', { eltern });
  }
  const fill = (label, wide = false) => `<div class="rp-fill${wide ? ' is-wide' : ''}"><span>${esc(label)}</span><i></i></div>`;
  const lines = qs.map(q => {
    switch (q.key) {
      case 'birthdate': return fill(t('Geburtsdatum'));
      case 'birthplace': return fill(t('Geburtsort'));
      case 'death': return fill(t('Sterbedatum'));
      case 'parents': { const { father, mother } = St.parentsOf(p.id); return (father ? '' : fill(t('Vater'))) + (mother ? '' : fill(t('Mutter'))); }
      case 'marriage': {
        const f = St.family(q.fid), partner = St.person(f.man_id === p.id ? f.woman_id : f.man_id);
        return fill(shown(partner) ? t('Hochzeit mit {name} am', { name: St.fullName(partner) }) : t('Hochzeit am'), true);
      }
      case 'sources': return fill(t('Quelle (Urkunde, Familienbuch …)'), true);
      case 'photo': return fill(t('Foto – wer hat eines?'), true);
      default: return fill(q.text, true);
    }
  }).join('');
  const v = vitals(p);
  return `<div class="rp-open">
    <div class="rp-open-head"><span class="rp-desc-no">${num}</span><div><span class="rp-desc-name">${pl(p)}</span>${v ? ` <span class="rp-vitals">${v}</span>` : ''}${who ? `<div class="rp-muted rp-small">${esc(who)}</div>` : ''}</div></div>
    <div class="rp-fills">${lines}</div>
  </div>`;
}

// ---------- Erzählbericht ----------
// Jeder Satz ist eine ganze Vorlage. Lebensereignisse haben zwei Fassungen: [0] mit Datum vorn
// („Am 3. Mai 1950 wanderte er aus Berlin aus.“), [1] mit Subjekt vorn („Er wanderte aus Berlin aus.“) – ohne Datum
// oder mit nicht auswertbarem Freitext-Datum, das dann am Satzende steht. {place} ist „in Köln“ bzw. leer.

const NARR_EVENTS = {
  OCCU: [N_('{when} arbeitete {pron} {place} als {val}.'), N_('{subj} arbeitete {place} als {val} {when}.')],
  RESI: [N_('{when} lebte {pron} {place}.'), N_('{subj} lebte {place} {when}.')],
  EDUC: [N_('{when} absolvierte {pron} {place} eine Ausbildung {detail}.'), N_('{subj} absolvierte {place} eine Ausbildung {detail} {when}.')],
  GRAD: [N_('{when} machte {pron} {place} einen Schulabschluss.'), N_('{subj} machte {place} einen Schulabschluss {when}.')],
  GRAD_VAL: [N_('{when} machte {pron} {place} den Abschluss „{val}“.'), N_('{subj} machte {place} den Abschluss „{val}“ {when}.')],
  EMIG: [N_('{when} wanderte {pron} aus.'), N_('{subj} wanderte aus {when}.')],
  EMIG_FROM: [N_('{when} wanderte {pron} aus {from} aus.'), N_('{subj} wanderte aus {from} aus {when}.')],
  IMMI: [N_('{when} wanderte {pron} ein.'), N_('{subj} wanderte ein {when}.')],
  IMMI_TO: [N_('{when} wanderte {pron} nach {to} ein.'), N_('{subj} wanderte nach {to} ein {when}.')],
  NATU: [N_('{when} wurde {pron} {place} eingebürgert.'), N_('{subj} wurde {place} eingebürgert {when}.')],
  _HAJJ: [N_('{when} unternahm {pron} die Pilgerfahrt nach Mekka (Hadsch).'), N_('{subj} unternahm die Pilgerfahrt nach Mekka (Hadsch) {when}.')],
  CIRC: [N_('{when} wurde {pron} {place} beschnitten (Sünnet).'), N_('{subj} wurde {place} beschnitten (Sünnet) {when}.')],
  CONF: [N_('{when} wurde {pron} {place} konfirmiert.'), N_('{subj} wurde {place} konfirmiert {when}.')],
  FCOM: [N_('{when} empfing {pron} {place} die Erstkommunion.'), N_('{subj} empfing {place} die Erstkommunion {when}.')],
  BARM: [N_('{when} feierte {pron} {place} Bar Mitzwa.'), N_('{subj} feierte {place} Bar Mitzwa {when}.')],
  CHR: [N_('{when} wurde {pron} {place} getauft.'), N_('{subj} wurde {place} getauft {when}.')],
  _NAMING: [N_('{when} erhielt {pron} {place} {name}.'), N_('{subj} erhielt {place} {name} {when}.')],
  _NAMING_VAL: [N_('{when} erhielt {pron} {place} {name} „{val}“.'), N_('{subj} erhielt {place} {name} „{val}“ {when}.')],
  _MILT: [N_('{when} leistete {pron} {place} Militärdienst {detail}.'), N_('{subj} leistete {place} Militärdienst {detail} {when}.')],
  RETI: [N_('{when} ging {pron} {place} in den Ruhestand.'), N_('{subj} ging {place} in den Ruhestand {when}.')],
  ADOP: [N_('{when} wurde {pron} {place} adoptiert.'), N_('{subj} wurde {place} adoptiert {when}.')],
  CENS: [N_('{when} wurde {pron} {place} bei einer Volkszählung erfasst.'), N_('{subj} wurde {place} bei einer Volkszählung erfasst {when}.')],
  WILL: [N_('{when} verfasste {pron} {place} ein Testament.'), N_('{subj} verfasste {place} ein Testament {when}.')],
};
NARR_EVENTS.BAPM = NARR_EVENTS.CHR;

// Abstammung: je Art [lebt, verstorben] × [Sohn, Tochter, Kind]
const PARENT_SENT = {
  natural: [
    [N_('{subj} ist der Sohn von {parents}.'), N_('{subj} ist die Tochter von {parents}.'), N_('{subj} ist das Kind von {parents}.')],
    [N_('{subj} war der Sohn von {parents}.'), N_('{subj} war die Tochter von {parents}.'), N_('{subj} war das Kind von {parents}.')],
  ],
  adopted: [
    [N_('{subj} ist der Adoptivsohn von {parents}.'), N_('{subj} ist die Adoptivtochter von {parents}.'), N_('{subj} ist das Adoptivkind von {parents}.')],
    [N_('{subj} war der Adoptivsohn von {parents}.'), N_('{subj} war die Adoptivtochter von {parents}.'), N_('{subj} war das Adoptivkind von {parents}.')],
  ],
  foster: [
    [N_('{subj} ist der Pflegesohn von {parents}.'), N_('{subj} ist die Pflegetochter von {parents}.'), N_('{subj} ist das Pflegekind von {parents}.')],
    [N_('{subj} war der Pflegesohn von {parents}.'), N_('{subj} war die Pflegetochter von {parents}.'), N_('{subj} war das Pflegekind von {parents}.')],
  ],
  step: [
    [N_('{subj} ist der Stiefsohn von {parents}.'), N_('{subj} ist die Stieftochter von {parents}.'), N_('{subj} ist das Stiefkind von {parents}.')],
    [N_('{subj} war der Stiefsohn von {parents}.'), N_('{subj} war die Stieftochter von {parents}.'), N_('{subj} war das Stiefkind von {parents}.')],
  ],
};

// Partnerschaften: [mit Ordnungszahl vorn („In erster Ehe heiratete er …“), mit Subjekt vorn]
const PARTNER_SENT = {
  marriedOn: [N_('{ord} heiratete {pron} {partner} {when}.'), N_('{subj} heiratete {partner} {when}.')],
  marriedIs: [N_('{ord} ist {pron} mit {partner} verheiratet.'), N_('{subj} ist mit {partner} verheiratet.')],
  marriedWas: [N_('{ord} war {pron} mit {partner} verheiratet.'), N_('{subj} war mit {partner} verheiratet.')],
  engagedIs: [N_('{ord} ist {pron} mit {partner} verlobt.'), N_('{subj} ist mit {partner} verlobt.')],
  engagedWas: [N_('{ord} war {pron} mit {partner} verlobt.'), N_('{subj} war mit {partner} verlobt.')],
  partnerIs: [N_('{ord} lebt {pron} in einer Partnerschaft mit {partner}.'), N_('{subj} lebt in einer Partnerschaft mit {partner}.')],
  partnerWas: [N_('{ord} lebte {pron} in einer Partnerschaft mit {partner}.'), N_('{subj} lebte in einer Partnerschaft mit {partner}.')],
};
const ORD_MARRIAGE = [N_('In erster Ehe'), N_('In zweiter Ehe'), N_('In dritter Ehe'), N_('In vierter Ehe'), N_('In fünfter Ehe'), N_('In sechster Ehe'), N_('In siebter Ehe'), N_('In achter Ehe'), N_('In neunter Ehe'), N_('In zehnter Ehe')];
const ORD_UNION = [N_('In erster Verbindung'), N_('In zweiter Verbindung'), N_('In dritter Verbindung'), N_('In vierter Verbindung'), N_('In fünfter Verbindung'), N_('In sechster Verbindung'), N_('In siebter Verbindung'), N_('In achter Verbindung'), N_('In neunter Verbindung'), N_('In zehnter Verbindung')];
function ordPhrase(n, married) {
  const list = married ? ORD_MARRIAGE : ORD_UNION;
  if (n <= list.length) return esc(t(list[n - 1]));
  return esc(married ? t('In {n}. Ehe', { n }) : t('In {n}. Verbindung', { n }));
}

function narrate(p) {
  const named = { done: false };
  const first = (p.first_name || '').trim();
  const nameStr = `<strong>${pl(p)}</strong>`;
  // Pronomen („er“ / „he“). Türkisch lässt es weg – die Verbform zeigt die Person („… doğdu“).
  const pronCap = isTr() ? '' : g3(p, esc(t('Er')), esc(t('Sie')), first ? esc(first) : esc(t('Die Person')));
  const pron = isTr() ? '' : g3(p, esc(t('er')), esc(t('sie')), first ? esc(first) : esc(t('die Person')));
  const living = aliveForProse(p);
  const subj = () => { if (!named.done) { named.done = true; return nameStr; } return pronCap; };
  const sent = [];
  const add = (key, params) => sent.push(prose(key, params));
  const events = St.eventsOf(p.id);
  const used = new Set();

  // Geburt
  const b = St.birthEvent(p);
  if (b && (b.date || b.place_id)) {
    used.add(b.id);
    const when = [dateProse(b.date), placeIn(b)].filter(Boolean).join(' ');
    const subject = subj();
    const nick = p.nickname ? th(', genannt „{nick}“,', { nick: esc(p.nickname) }) : '';
    add(b.type === 'BIRT' ? N_('{subj}{nick} wurde {when} geboren.') : N_('{subj}{nick} wurde {when} getauft.'), { subj: subject, nick, when });
  } else {
    const name = trGen(nameStr, St.fullName(p));
    if (p.nickname) add(N_('Geburtsdatum und Geburtsort von {name} (genannt „{nick}“) sind nicht bekannt.'), { name, nick: esc(p.nickname) });
    else add(N_('Geburtsdatum und Geburtsort von {name} sind nicht bekannt.'), { name });
    named.done = true;
  }

  // Eltern
  const pf = St.parentFamilies(p.id)[0];
  if (pf) {
    const parents = [pf.father, pf.mother].filter(x => x && !hidden(x) && hasName(x));
    if (parents.length) {
      const set = (PARENT_SENT[pf.rel] || PARENT_SENT.natural)[living ? 0 : 1];
      const list = trGen(joinList(parents.map(x => pl(x))), St.fullName(parents[parents.length - 1]));
      add(g3(p, set[0], set[1], set[2]), { subj: subj(), parents: list });
    }
  }

  // Weitere Lebensereignisse (chronologisch)
  const facts = [];
  for (const ev of events) {
    if (used.has(ev.id) || ['BIRT', 'DEAT', 'BURI', 'CREM'].includes(ev.type)) continue;
    const ty = eventType(ev.type, 'person');
    const lead = dateProse(ev.date);
    const textDate = isTextDate(ev.date);
    const pin = placeIn(ev);
    const pshort = placeShort(ev);
    const rawVal = ev.value || ev.description || '';
    const val = esc(rawVal);
    const say = (keys, params = {}) => {
      // Freitext-Datum als Klammerzusatz ans Satzende – im Vorfeld ergäbe es Verb-Erst-Stellung
      if (lead && !textDate) add(keys[0], { when: lead, pron, place: pin, ...params });
      else add(keys[1], { subj: subj(), when: lead, place: pin, ...params });
    };
    const E = NARR_EVENTS;
    switch (ev.type) {
      case 'OCCU':
        if (!val) break;
        if (!lead && !pin) add(living ? N_('{subj} ist von Beruf {val}.') : N_('{subj} war von Beruf {val}.'), { subj: subj(), val });
        else say(E.OCCU, { val });
        break;
      case 'RESI': if (pin || val) say(E.RESI, { place: pin || inPlace(rawVal) }); break;
      case 'EDUC': say(E.EDUC, { detail: val ? `(${val})` : '' }); break;
      case 'GRAD': say(val ? E.GRAD_VAL : E.GRAD, { val }); break;
      case 'EMIG': if (pshort) say(E.EMIG_FROM, { from: trPlace(pshort, 'abl') }); else say(E.EMIG); break;
      case 'IMMI': if (pshort) say(E.IMMI_TO, { to: trPlace(pshort, 'dat') }); else say(E.IMMI); break;
      case '_NAMING': say(val ? E._NAMING_VAL : E._NAMING, { name: esc(t(g3(p, N_('seinen Namen'), N_('ihren Namen'), N_('den Namen')))), val }); break;
      case '_MILT': say(E._MILT, { detail: val ? `(${val})` : '' }); break;
      case 'NATU': case '_HAJJ': case 'CIRC': case 'CONF': case 'FCOM': case 'BARM': case 'CHR': case 'BAPM':
      case 'RETI': case 'ADOP': case 'CENS': case 'WILL':
        say(E[ev.type]);
        break;
      default: {
        const label = esc(St.eventLabel(ev));
        const detail = [val && !(ev.type === 'EVEN' || ev.type === 'FACT') ? val : '', ev.date ? esc(fmtDate(ev.date)) : '', inPlace(pshort)].filter(Boolean).join(', ');
        if (ty.fact || detail) facts.push(`${label}${detail ? ': ' + detail : ''}`);
      }
    }
  }
  if (facts.length) add(N_('Weitere Angaben: {facts}.'), { facts: facts.join('; ') });

  // Partnerschaften und Kinder
  let fams = St.partnerFamilies(p.id);
  // Reihenfolge nur bei durchgehend datierten Verbindungen bekannt – sonst keine Ordnungszahlen
  // und beendete Verbindungen (geschieden, Partner verstorben) vor noch bestehende stellen.
  const allDated = fams.every(x => St.marriageEvent(x.family)?.date_sort);
  if (!allDated && fams.length > 1) {
    const ended = ({ family, partner }) => family.rel_type === 'divorced' || St.familyEventsOf(family.id).some(e => e.type === 'DIV') || (partner && !aliveForProse(partner));
    fams = [...fams.filter(ended), ...fams.filter(x => !ended(x))];
  }
  fams.forEach(({ family, partner }, i) => {
    const kids = byBirth(St.childrenOfFamily(family.id).filter(k => !hidden(k)));
    if (!partner && !kids.length) return;
    const married = family.rel_type === 'married' || family.rel_type === 'divorced';
    const ord = allDated && fams.length > 1 ? ordPhrase(i + 1, married) : '';
    // Partner als Objekt („heiratete …“) und nach „mit …“ (im Deutschen Dativ)
    let pAcc, pDat;
    if (partner && !hidden(partner)) {
      const bp = St.birthEvent(partner);
      const py = yearOf(bp?.date);
      const extra = [py ? `*&#8239;${py}` : '', inPlace(placeShort(bp))].filter(Boolean).join(' '); // schmales geschütztes Leerzeichen als Entität (prose() fasst echte Leerraumzeichen zusammen): kein Umbruch nach „(*“
      pAcc = pDat = `${pl(partner)}${extra ? ` (${extra})` : ''}`;
    } else if (partner) {
      pAcc = esc(t('eine als privat markierte Person'));
      pDat = esc(t('einer als privat markierten Person'));
    } else {
      pAcc = esc(t(g3(p, N_('eine Frau, deren Name nicht bekannt ist,'), N_('einen Mann, dessen Name nicht bekannt ist,'), N_('eine unbekannte Person'))));
      pDat = esc(t(g3(p, N_('einer Frau, deren Name nicht bekannt ist,'), N_('einem Mann, dessen Name nicht bekannt ist,'), N_('einer unbekannten Person'))));
    }
    const bothAlive = living && (!partner || aliveForProse(partner));
    const m = St.marriageEvent(family);
    const div = St.familyEventsOf(family.id).find(e => e.type === 'DIV');
    const isDiv = family.rel_type === 'divorced' || !!div;
    const clause = (keys, params) => (ord ? add(keys[0], { ord, pron, ...params }) : add(keys[1], { subj: subj(), ...params }));
    const PS = PARTNER_SENT;
    if (married && m && (m.date || m.place_id)) {
      clause(PS.marriedOn, { partner: pAcc, when: [dateProse(m.date), placeIn(m)].filter(Boolean).join(' ') });
    } else if (married) {
      clause(bothAlive && !isDiv ? PS.marriedIs : PS.marriedWas, { partner: pDat });
    } else if (family.rel_type === 'engaged') {
      clause(bothAlive ? PS.engagedIs : PS.engagedWas, { partner: pDat });
    } else {
      clause(bothAlive ? PS.partnerIs : PS.partnerWas, { partner: pDat });
    }
    if (isDiv) {
      const when = div ? [dateProse(div.date), placeIn(div)].filter(Boolean).join(' ') : '';
      if (married) add(when ? N_('Die Ehe wurde {when} geschieden.') : N_('Die Ehe wurde später geschieden.'), { when });
      else add(when ? N_('Die Verbindung wurde {when} geschieden.') : N_('Die Verbindung wurde später geschieden.'), { when });
    }
    if (kids.length) {
      const nm = kids.filter(k => k.gender === 'M').length, nf = kids.filter(k => k.gender === 'F').length, nu = kids.length - nm - nf;
      let phrase;
      if (nu) phrase = kids.length === 1 ? t('ein Kind') : t('{num} Kinder', { num: numWord(kids.length) });
      else {
        phrase = joinList([
          nm ? (nm === 1 ? t('ein Sohn') : t('{num} Söhne', { num: numWord(nm) })) : '',
          nf ? (nf === 1 ? t('eine Tochter') : t('{num} Töchter', { num: numWord(nf) })) : '',
        ]);
      }
      const kidList = joinList(kids.map(k => { const y = yearOf(St.birthEvent(k)?.date); return `${pl(k)}${y ? ` (*&#8239;${y})` : ''}`; }));
      const one = kids.length === 1;
      const key = married
        ? (one ? N_('Aus dieser Ehe ging {children} hervor: {list}.') : N_('Aus dieser Ehe gingen {children} hervor: {list}.'))
        : (one ? N_('Aus dieser Verbindung ging {children} hervor: {list}.') : N_('Aus dieser Verbindung gingen {children} hervor: {list}.'));
      add(key, { children: esc(phrase), list: kidList });
    }
  });

  // Tod und Bestattung
  const d = events.find(e => e.type === 'DEAT');
  const bur = events.find(e => e.type === 'BURI' || e.type === 'CREM');
  if (d) {
    const when = [dateProse(d.date), placeIn(d)].filter(Boolean).join(' ');
    const rb = realBirth(p);
    const age = rb?.date && d.date ? yearsBetween(rb.date, d.date) : null;
    const approx = age != null && (isApprox(rb.date) || isApprox(d.date) || !parseDate(rb.date)?.a?.d || !parseDate(d.date)?.a?.d);
    let agePh = '';
    if (age != null && age >= 0) {
      agePh = esc(age === 0 ? t(approx ? N_('im Alter von etwa weniger als einem Jahr') : N_('im Alter von weniger als einem Jahr'))
        : age === 1 ? t(approx ? N_('im Alter von etwa einem Jahr') : N_('im Alter von einem Jahr'))
          : t(approx ? N_('im Alter von etwa {n} Jahren') : N_('im Alter von {n} Jahren'), { n: age }));
    }
    if (when || agePh) add(N_('{subj} starb {when} {age}.'), { subj: subj(), when, age: agePh });
    else add(N_('{subj} ist verstorben.'), { subj: subj() });
    if (d.cause) add(N_('Als Todesursache ist „{cause}“ vermerkt.'), { cause: esc(d.cause) });
  }
  if (bur) {
    const when = [dateProse(bur.date), placeIn(bur)].filter(Boolean).join(' ');
    add(bur.type === 'CREM' ? N_('{subj} wurde {when} eingeäschert.') : N_('{subj} wurde {when} beigesetzt.'), { subj: subj(), when });
  }
  if (!d && !bur && !living) add(g3(p, N_('Sein Sterbedatum ist nicht bekannt.'), N_('Ihr Sterbedatum ist nicht bekannt.'), N_('Das Sterbedatum ist nicht bekannt.')));

  return { text: sent.join(' '), notes: p.notes };
}

function rNarrative() {
  const root = St.person(O.pid);
  const blocks = [];
  if (O.dir === 'anc') {
    const gens = kekule(root, O.gen);
    gens.forEach((g, i) => {
      const items = g.filter(e => !e.dup && !hidden(e.p));
      if (!items.length) return;
      blocks.push(`<section class="rp-sec rp-gen"><h2 class="rp-h2">${genHeading(ROMAN(i + 1), i, true)}</h2>
        ${items.map(e => narrBlock(e.p, e.n)).join('')}</section>`);
    });
  } else {
    const list = daboville(root, O.gen).filter(e => !e.dup && !hidden(e.p));
    const byDepth = new Map();
    for (const e of list) { if (!byDepth.has(e.depth)) byDepth.set(e.depth, []); byDepth.get(e.depth).push(e); }
    for (const [depth, items] of [...byDepth.entries()].sort((a, b) => a[0] - b[0])) {
      blocks.push(`<section class="rp-sec rp-gen"><h2 class="rp-h2">${genHeading(depth + 1, depth, false)}</h2>
        ${items.map(e => narrBlock(e.p, e.num)).join('')}</section>`);
    }
  }
  const nameHtml = esc(St.fullName(root));
  const name = trGen(nameHtml, St.fullName(root));
  const generations = esc(tn(O.gen, '{n} Generation', '{n} Generationen', { n: fmtNum(O.gen) }));
  const lead = O.dir === 'anc'
    ? th('Die Vorfahren von {name} über {generations}, nummeriert nach Kekulé.', { name, generations })
    : th('Die Nachkommen von {name} über {generations}, nummeriert nach d’Aboville.', { name, generations });
  const subtitle = O.dir === 'anc' ? th('Vorfahren von {name}', { name: nameHtml }) : th('Nachkommen von {name}', { name: nameHtml });
  return { title: t('Erzählbericht'), subtitle, body: `<p class="rp-lead">${lead}</p>${blocks.join('')}` };
}
function narrBlock(p, no) {
  const n = narrate(p);
  return `<div class="rp-narr"><span class="rp-narr-no">${esc(String(no))}</span><div class="rp-narr-text"><p>${n.text}</p>${n.notes ? `<p class="rp-note">${nl2br(n.notes)}</p>` : ''}</div></div>`;
}

// ---------- Verwandtschaftsbericht ----------

function rKinship() {
  const root = St.person(O.pid);
  const t0 = performance.now();
  const rels = allRelatives(root.id, { includeInlaws: O.inlaws }).filter(r => !hidden(r.person));
  // Überschrift mit Anzahl als eigener Schlüssel: „Partner (2)“ ist hier Mehrzahl
  const groups = [
    { key: 'spouse', title: N_('Partner ({n})'), items: [] },
    { key: 'anc', title: N_('Vorfahren ({n})'), items: [] },
    { key: 'desc', title: N_('Nachkommen ({n})'), items: [] },
    { key: 'side', title: N_('Geschwister und Seitenverwandte ({n})'), items: [] },
    { key: 'step', title: N_('Stief-, Adoptiv- und Pflegeverwandte ({n})'), items: [] },
    { key: 'inlaw', title: N_('Angeheiratete Verwandte ({n})'), items: [] },
  ];
  const G = Object.fromEntries(groups.map(g => [g.key, g]));
  for (const r of rels) {
    if (r.kind === 'spouse') G.spouse.items.push(r);
    else if (r.kind === 'blood') (r.down === 0 ? G.anc : r.up === 0 ? G.desc : G.side).items.push(r);
    else if (r.kind === 'step' || r.kind === 'adoptive') G.step.items.push(r);
    else if (r.kind === 'inlaw') G.inlaw.items.push(r);
  }
  const byName = (a, b) => compare(St.sortName(a.person), St.sortName(b.person));
  const byBlood = (a, b) => (a.up + a.down) - (b.up + b.down) || a.up - b.up || compare(a.label, b.label) || byName(a, b);
  G.anc.items.sort(byBlood); G.desc.items.sort(byBlood); G.side.items.sort(byBlood);
  G.spouse.items.sort(byName);
  G.step.items.sort((a, b) => compare(a.label, b.label) || byName(a, b));
  G.inlaw.items.sort((a, b) => (a.up ?? 9) + (a.down ?? 9) - ((b.up ?? 9) + (b.down ?? 9)) || compare(a.label, b.label) || byName(a, b));

  const secs = groups.filter(g => g.items.length).map(g => section(t(g.title, { n: g.items.length }), table(
    g.key === 'inlaw' || g.key === 'step' || g.key === 'spouse' ? [t('Verwandtschaft'), t('Name'), t('Lebensdaten')] : [t('Verwandtschaft'), t('Name'), t('Lebensdaten'), t('Grad')],
    g.items.map(r => {
      const row = [esc(r.label), pl(r.person), vitals(r.person)];
      if (!(g.key === 'inlaw' || g.key === 'step' || g.key === 'spouse')) row.push(esc(ordinal(r.up + r.down)));
      return row;
    }),
    { cls: 'rp-t-kin', numCols: [3] },
  ))).join('');
  const blood = G.anc.items.length + G.desc.items.length + G.side.items.length;
  const lead = rels.length
    ? t('{relatives}, davon {n} blutsverwandt.', { relatives: tn(rels.length, '{n} verwandte Person', '{n} verwandte Personen', { n: fmtNum(rels.length) }), n: fmtNum(blood) })
    : t('Keine Verwandten gefunden.');
  const body = `<p class="rp-lead">${esc(lead)}
    ${esc(t('Der Grad der Verwandtschaft entspricht der Zahl der sie vermittelnden Geburten (§ 1589 BGB).'))}</p>${secs}`;
  if (performance.now() - t0 > 1500) console.info(`Verwandtschaftsbericht: ${Math.round(performance.now() - t0)} ms`);
  return { title: t('Verwandtschaftsbericht'), subtitle: `${esc(St.fullName(root))}${St.lifespan(root) ? ` <span>${esc(St.lifespan(root))}</span>` : ''}`, body };
}

// ---------- Personenliste ----------

function rPersons() {
  let list = S.data.persons.filter(p => !hidden(p));
  if (O.status === 'living') list = list.filter(p => St.isLiving(p));
  else if (O.status === 'dead') list = list.filter(p => !St.isLiving(p));
  const estimated = O.status === 'all' ? 0 : list.filter(p => !St.lifeStatus(p).certain).length;
  const bkey = p => St.birthEvent(p)?.date_sort || '99999999';
  // Buchstabe für die Zwischenüberschrift aus demselben Schlüssel wie die Sortierung,
  // ohne diakritische Zeichen (Ç → C, Ş → S, Ü → U, İ → I) – Personen ohne Namen unter „#“ am Ende
  const letterOf = new Map(list.map(p => {
    if (!hasName(p)) return [p.id, '#'];
    const c = St.sortName(p).trim().charAt(0).normalize('NFD').replace(/[̀-ͯ]/g, '').replace('ı', 'i');
    return [p.id, c.toUpperCase() || '#'];
  }));
  const byName = (a, b) => compare(St.sortName(a), St.sortName(b));
  if (O.sort === 'birth') list.sort((a, b) => bkey(a).localeCompare(bkey(b)) || byName(a, b));
  else {
    const lk = p => letterOf.get(p.id);
    list.sort((a, b) => (lk(a) === '#') - (lk(b) === '#') || compare(lk(a), lk(b)) || byName(a, b));
  }
  if (!list.length) return { subtitle: esc(t('Keine Personen')), body: emptyMsg(t('Keine Personen für diese Auswahl.')) };

  let lastLetter = null;
  const rows = [];
  list.forEach(p => {
    if (O.sort !== 'birth') {
      const letter = letterOf.get(p.id);
      if (letter !== lastLetter) { rows.push(`<tr class="rp-letter"><td colspan="6">${esc(letter)}</td></tr>`); lastLetter = letter; }
    }
    const b = St.birthEvent(p), d = St.deathEvent(p);
    const age = St.age(p);
    rows.push(`<tr><td><span class="rp-gsym">${p.gender === 'M' ? '♂' : p.gender === 'F' ? '♀' : '⚲'}</span></td>
      <td><a class="plink ${genderClass(p)}" href="#/family/${esc(p.id)}" data-pid="${esc(p.id)}">${esc(St.sortName(p))}</a></td>
      <td class="rp-nowrap">${esc(fmtDate(b?.date || ''))}</td><td>${esc(St.eventPlace(b, { short: true }) || '')}</td>
      <td class="rp-nowrap">${esc(d?.date ? fmtDate(d.date) : d ? t('verstorben') : '')}</td><td class="rp-num">${age != null ? age : ''}</td></tr>`);
  });
  const statusTxt = { all: t('Alle Personen'), living: t('Lebende Personen'), dead: t('Verstorbene Personen') }[O.status] || t('Alle Personen');
  let estTxt = '';
  if (estimated) {
    estTxt = estimated !== list.length ? t('Bei {n} davon ist der Status geschätzt (weder Geburtsjahr noch Sterbeeintrag erfasst, Einschätzung über Angehörige).', { n: fmtNum(estimated) })
      : estimated === 1 ? t('Bei dieser Person ist der Status geschätzt (weder Geburtsjahr noch Sterbeeintrag erfasst, Einschätzung über Angehörige).')
        : t('Bei allen {n} ist der Status geschätzt (weder Geburtsjahr noch Sterbeeintrag erfasst, Einschätzung über Angehörige).', { n: fmtNum(estimated) });
  }
  const persons = tn(list.length, '{n} Person', '{n} Personen', { n: fmtNum(list.length) });
  const lead = O.sort === 'birth' ? t('{persons}, sortiert nach Geburtsdatum.', { persons }) : t('{persons}, sortiert nach Nachname.', { persons });
  const body = `<p class="rp-lead">${esc(lead)}${estTxt ? ' ' + esc(estTxt) : ''}</p>
    <table class="rp-table rp-t-persons"><thead><tr><th></th><th>${esc(t('Name'))}</th><th>${esc(t('Geburt'))}</th><th>${esc(t('Geburtsort'))}</th><th>${esc(t('Tod'))}</th><th class="rp-num">${esc(t('Alter'))}</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
  return { title: t('Personenliste'), subtitle: esc(statusTxt), body };
}

// ---------- Ereignisliste ----------

/** Jahrzehnt als Überschrift: „1950er Jahre“ / „1950s“ / „1950'ler“ (Türkisch mit Endung nach Vokalharmonie). */
function decadeLabel(dec) {
  const v = isTr() ? `${dec}'l${trSuffix(dec, 'loc').slice(-1)}r` : dec;
  return t('{decade}er Jahre', { decade: v });
}

function rEvents() {
  const [scope, tag] = O.evtype ? O.evtype.split(':') : ['', ''];
  let evs = S.data.events.filter(ev => {
    if (tag && (ev.type !== tag || (scope === 'f') !== !!ev.family_id)) return false;
    if (!O.undated && !ev.date_sort) return false;
    if (ev.person_id) { const p = St.person(ev.person_id); return p && !hidden(p); }
    if (ev.family_id) return !familyMembers(St.family(ev.family_id)).some(hidden);
    return true;
  });
  evs.sort((a, b) => (a.date_sort || '99999999').localeCompare(b.date_sort || '99999999') || compare(St.eventLabel(a), St.eventLabel(b)));
  if (!evs.length) return { subtitle: esc(t('Keine Ereignisse')), body: emptyMsg(t('Keine Ereignisse für diese Auswahl.')) };
  let lastDecade = null;
  const rows = [];
  for (const ev of evs) {
    const y = yearOf(ev.date);
    const dec = y != null ? Math.floor(y / 10) * 10 : 'none';
    if (dec !== lastDecade) {
      rows.push(`<tr class="rp-letter"><td colspan="5">${esc(dec === 'none' ? t('Ohne Datum') : decadeLabel(dec))}</td></tr>`);
      lastDecade = dec;
    }
    let who;
    if (ev.person_id) who = pl(St.person(ev.person_id));
    else {
      const ms = familyMembers(St.family(ev.family_id));
      who = ms.length ? ms.map(m => pl(m)).join(' & ') : `<span class="rp-muted">${esc(t('Familie'))}</span>`;
    }
    rows.push(`<tr><td class="rp-nowrap">${esc(fmtDate(ev.date) || '—')}</td><td>${evLabel(ev)}</td><td>${who}</td><td>${esc(St.eventPlace(ev, { short: true }) || '')}</td><td>${evDetails(ev)}</td></tr>`);
  }
  const typeName = tag ? eventType(tag, scope === 'f' ? 'family' : 'person').label : t('Alle Ereignisse');
  const events = tn(evs.length, '{n} Ereignis', '{n} Ereignisse', { n: fmtNum(evs.length) });
  const lead = O.undated ? t('{events} in zeitlicher Reihenfolge, Ereignisse ohne Datum am Ende.', { events }) : t('{events} in zeitlicher Reihenfolge.', { events });
  const body = `<p class="rp-lead">${esc(lead)}</p>
    <table class="rp-table rp-t-events"><thead><tr><th>${esc(t('Datum'))}</th><th>${esc(t('Ereignis'))}</th><th>${esc(t('Person'))}</th><th>${esc(t('Ort'))}</th><th>${esc(t('Details'))}</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
  return { title: t('Ereignisliste'), subtitle: esc(typeName), body };
}

// ---------- Geburtstage & Jahrestage ----------

const WEDDING_NAMES = { 1: N_('Papierhochzeit'), 5: N_('Holzhochzeit'), 10: N_('Rosenhochzeit'), 25: N_('Silberhochzeit'), 30: N_('Perlenhochzeit'), 40: N_('Rubinhochzeit'), 50: N_('Goldene Hochzeit'), 60: N_('Diamantene Hochzeit'), 65: N_('Eiserne Hochzeit'), 70: N_('Gnadenhochzeit') };
const CAL_KIND = { birth: N_('Geburtstag'), wed: N_('Hochzeitstag'), death: N_('Todestag'), mem: N_('Gedenktag') };

function rCalendar() {
  const Y = O.year;
  const months = Array.from({ length: 12 }, () => []);
  const isPlaceholder = md => md && md.d === 1 && (md.m === 1 || md.m === 7);
  // 29. Februar gibt es nur in Schaltjahren – sonst am 28. Februar aufführen (vgl. § 188 Abs. 3 BGB)
  const leap = (Y % 4 === 0 && Y % 100 !== 0) || Y % 400 === 0;
  const add = (md, entry) => {
    if (md.m === 2 && md.d === 29 && !leap) months[1].push({ ...entry, d: 28, html: `${entry.html} <span class="rp-muted">${esc(t('(eigentlich 29. Februar)'))}</span>` });
    else months[md.m - 1].push({ ...entry, d: md.d });
  };
  let skipped = 0;
  for (const p of S.data.persons) {
    if (hidden(p)) continue;
    const b = realBirth(p);
    const md = monthDay(b?.date);
    const living = St.isLiving(p);
    if (md) {
      if (O.noph && isPlaceholder(md)) { skipped++; } else {
        const turns = Y - md.y;
        if (turns > 0) {
          if (living) add(md, { kind: 'birth', p, html: th('wird {age}', { age: `<b>${turns}</b>` }), round: turns % 10 === 0 });
          else if (O.memorial) add(md, { kind: 'mem', p, html: esc(t('Geburtstag – wäre {n} geworden', { n: turns })) });
        }
      }
    }
    if (O.memorial && !living) {
      const dmd = monthDay(St.eventsOf(p.id).find(e => e.type === 'DEAT')?.date);
      if (dmd && Y >= dmd.y) {
        const ago = Y - dmd.y;
        add(dmd, { kind: 'death', p, html: esc(ago ? tn(ago, 'Todestag – vor {n} Jahr', 'Todestag – vor {n} Jahren') : t('Todestag')) });
      }
    }
  }
  for (const f of S.data.families) {
    const m = St.marriageEvent(f);
    const md = monthDay(m?.date);
    if (!md) continue;
    const ms = familyMembers(f);
    if (ms.some(hidden)) continue;
    const div = f.rel_type === 'divorced' || St.familyEventsOf(f.id).some(e => e.type === 'DIV');
    const alive = ms.length && ms.every(x => St.isLiving(x));
    const years = Y - md.y;
    if (years <= 0) continue;
    if (!div && alive) {
      const nth = ordinal(years);
      const html = esc(WEDDING_NAMES[years] ? t('{nth} Hochzeitstag – {name}', { nth, name: t(WEDDING_NAMES[years]) }) : t('{nth} Hochzeitstag', { nth }));
      add(md, { kind: 'wed', ps: ms, html, round: !!WEDDING_NAMES[years] && years >= 10 });
    } else if (O.memorial && !div && !alive) add(md, { kind: 'mem', ps: ms, html: esc(tn(years, 'Hochzeitstag – vor {n} Jahr', 'Hochzeitstag – vor {n} Jahren')) });
  }
  const SYM = { birth: '*', wed: '⚭', death: '†', mem: '◦' };
  const total = months.reduce((s, m) => s + m.length, 0);
  // Tag im Monat: „3.“ (Deutsch) bzw. „3“
  const dayNo = d => (getLang() === 'de' ? `${d}.` : String(d));
  const html = months.map((list, i) => {
    list.sort((a, b) => a.d - b.d || (a.kind === 'birth' ? -1 : 1));
    return `<section class="rp-month">
      <h2 class="rp-month-name">${esc(monthName(i + 1))} <span>${list.length || ''}</span></h2>
      ${list.length ? `<ul>${list.map(x => {
        const dt = new Date(Y, i, x.d);
        const wd = dt.getMonth() === i ? dt.toLocaleDateString(locale(), { weekday: 'short' }) : '';
        const who = x.p ? pl(x.p) : x.ps.map(q => pl(q)).join(' & ');
        return `<li class="rp-cal-${x.kind}${x.round ? ' is-round' : ''}">
          <span class="rp-cal-day">${dayNo(x.d)}<small>${esc(wd)}</small></span>
          <span class="rp-cal-sym" title="${esc(t(CAL_KIND[x.kind]))}">${SYM[x.kind]}</span>
          <span class="rp-cal-text"><span>${who}</span><small>${x.html}</small></span></li>`;
      }).join('')}</ul>` : `<p class="rp-muted rp-small">${esc(t('Keine Einträge'))}</p>`}
    </section>`;
  }).join('');
  const dates = tn(total, '{n} Termin', '{n} Termine', { n: fmtNum(total) });
  const lead = [
    O.memorial
      ? t('{dates} im Jahr {year}: Geburtstage lebender Personen (* mit dem Alter, das sie {year} erreichen) und Hochzeitstage noch bestehender Ehen (⚭), dazu Gedenktage verstorbener Personen (†, ◦).', { dates, year: Y })
      : t('{dates} im Jahr {year}: Geburtstage lebender Personen (* mit dem Alter, das sie {year} erreichen) und Hochzeitstage noch bestehender Ehen (⚭).', { dates, year: Y }),
    t('Nur vollständige Datumsangaben werden berücksichtigt.'),
    skipped ? tn(skipped, '{n} vermutliches Platzhalter-Datum (1. Januar / 1. Juli) wurde ausgeblendet.', '{n} vermutliche Platzhalter-Daten (1. Januar / 1. Juli) wurden ausgeblendet.', { n: fmtNum(skipped) }) : '',
  ].filter(Boolean).join(' ');
  const body = `<p class="rp-lead">${esc(lead)}</p>
    <div class="rp-cal">${html}</div>`;
  return { title: t('Geburtstage & Jahrestage'), subtitle: esc(t('Kalender {year}', { year: Y })), body };
}

// ---------- Ortsbericht ----------

const DEG = { minimumFractionDigits: 3, maximumFractionDigits: 3 }; // Koordinaten mit Dezimalzeichen der Sprache (tr/de „52,500“)
const COORD = { NO: N_('{lat}° N, {lon}° O'), NW: N_('{lat}° N, {lon}° W'), SO: N_('{lat}° S, {lon}° O'), SW: N_('{lat}° S, {lon}° W') };

function rPlaces() {
  const places = S.data.places.slice().sort((a, b) => compare(St.placeName(a), St.placeName(b)));
  if (!places.length) return { subtitle: esc(t('Keine Orte')), body: emptyMsg(t('Es sind noch keine Orte erfasst.')) };
  const used = [], unused = [];
  for (const pl_ of places) {
    const evs = (S.placeEvents.get(pl_.id) || []).filter(ev => {
      if (ev.person_id) { const p = St.person(ev.person_id); return p && !hidden(p); }
      return !familyMembers(St.family(ev.family_id)).some(hidden);
    }).sort((a, b) => (a.date_sort || '99999999').localeCompare(b.date_sort || '99999999'));
    (evs.length ? used : unused).push({ pl: pl_, evs });
  }
  const coord = p => (p.lat != null && p.lon != null
    ? t(COORD[(p.lat >= 0 ? 'N' : 'S') + (p.lon >= 0 ? 'O' : 'W')], { lat: fmtNum(Math.abs(p.lat), DEG), lon: fmtNum(Math.abs(p.lon), DEG) })
    : '');
  const blocks = used.map(({ pl: p, evs }) => {
    const persons = new Set(evs.map(e => e.person_id).filter(Boolean));
    const counts = [tn(evs.length, '{n} Ereignis', '{n} Ereignisse', { n: fmtNum(evs.length) }), persons.size ? tn(persons.size, '{n} Person', '{n} Personen', { n: fmtNum(persons.size) }) : ''].filter(Boolean).join(' · ');
    return `<section class="rp-sec rp-place">
      <h2 class="rp-h2">${esc(p.name || St.placeName(p))}<span class="rp-gen-count">${esc(counts)}</span></h2>
      ${[p.county, p.state, p.country].filter(Boolean).length || coord(p) ? `<p class="rp-muted rp-small">${esc([p.county, p.state, p.country].filter(Boolean).join(', '))}${coord(p) ? ` · ${esc(coord(p))}` : ''}</p>` : ''}
      ${table([t('Datum'), t('Ereignis'), t('Person')], evs.map(ev => {
        let who;
        if (ev.person_id) who = `${pl(St.person(ev.person_id))} <span class="rp-vitals">${shortYears(St.person(ev.person_id))}</span>`;
        else who = familyMembers(St.family(ev.family_id)).map(m => pl(m)).join(' & ') || `<span class="rp-muted">${esc(t('Familie'))}</span>`;
        return [esc(fmtDate(ev.date) || '—'), evLabel(ev), who];
      }), { cls: 'rp-t-place' })}
      ${p.notes ? `<p class="rp-note">${nl2br(p.notes)}</p>` : ''}
    </section>`;
  }).join('');
  const lead = t('{places}, davon {n} mit Ereignissen.', { places: tn(places.length, '{n} Ort', '{n} Orte', { n: fmtNum(places.length) }), n: fmtNum(used.length) });
  const body = `<p class="rp-lead">${esc(lead)}</p>${blocks}
    ${unused.length ? section(t('Orte ohne Ereignisse ({n})', { n: unused.length }), `<p>${unused.map(x => esc(St.placeName(x.pl))).join(' · ')}</p>`) : ''}`;
  return { title: t('Ortsbericht'), subtitle: esc(tn(used.length, '{n} Ort mit Ereignissen', '{n} Orte mit Ereignissen', { n: fmtNum(used.length) })), body };
}

// ---------- Nachnamen ----------

function rSurnames() {
  const map = new Map();
  for (const p of S.data.persons) {
    if (hidden(p)) continue;
    const name = (p.last_name || '').trim();
    const key = name.toLowerCase() || '';
    let e = map.get(key);
    if (!e) map.set(key, e = { name: name || t('(ohne Nachnamen)'), none: !name, n: 0, m: 0, f: 0, years: [] });
    e.n++;
    if (p.gender === 'M') e.m++; else if (p.gender === 'F') e.f++;
    const y = yearOf(St.birthEvent(p)?.date) ?? yearOf(St.deathEvent(p)?.date);
    if (y != null) e.years.push(y);
  }
  const list = [...map.values()];
  if (!list.length) return { subtitle: esc(t('Keine Namen')), body: emptyMsg(t('Keine Personen vorhanden.')) };
  if (O.sort === 'alpha') list.sort((a, b) => compare(a.name, b.name));
  else list.sort((a, b) => b.n - a.n || compare(a.name, b.name));
  const noName = list.findIndex(e => e.none);
  if (noName >= 0) list.push(...list.splice(noName, 1));
  const max = Math.max(...list.map(e => e.n));
  const total = list.reduce((s, e) => s + e.n, 0);
  const rows = list.map(e => {
    const lo = e.years.length ? Math.min(...e.years) : null, hi = e.years.length ? Math.max(...e.years) : null;
    return `<tr><td><b>${esc(e.name)}</b></td>
      <td class="rp-num">${e.n}</td>
      <td class="rp-barcell"><span class="rp-minibar" style="width:${(e.n / max * 100).toFixed(1)}%"></span></td>
      <td class="rp-num">${e.m || ''}</td><td class="rp-num">${e.f || ''}</td>
      <td class="rp-num">${lo ?? ''}</td><td class="rp-num">${hi ?? ''}</td></tr>`;
  }).join('');
  // „(ohne Nachnamen)“ ist kein Nachname – getrennt ausweisen
  const none = list.find(e => e.none)?.n || 0;
  const named = list.length - (none ? 1 : 0);
  const surnames = tn(named, '{n} Nachname', '{n} verschiedene Nachnamen', { n: fmtNum(named) });
  const persons = tn(total - none, '{n} Person', '{n} Personen', { n: fmtNum(total - none) });
  const lead = none
    ? t('{surnames} bei {persons}, dazu {others} ohne Nachnamen.', { surnames, persons, others: tn(none, '{n} Person', '{n} Personen', { n: fmtNum(none) }) })
    : t('{surnames} bei {persons}.', { surnames, persons });
  const body = `<p class="rp-lead">${esc(lead)} ${esc(t('Zeitraum nach Geburts- (ersatzweise Sterbe-)jahren.'))}</p>
    <table class="rp-table rp-t-surnames"><thead><tr><th>${esc(t('Nachname'))}</th><th class="rp-num">${esc(t('Anzahl'))}</th><th></th><th class="rp-num">♂</th><th class="rp-num">♀</th><th class="rp-num">${esc(t('Frühestes Jahr'))}</th><th class="rp-num">${esc(t('Spätestes Jahr'))}</th></tr></thead><tbody>${rows}</tbody></table>`;
  return { title: t('Nachnamen'), subtitle: esc(O.sort === 'alpha' ? t('alphabetisch') : t('nach Häufigkeit')), body };
}

// ---------- Änderungsprotokoll ----------

const ACTION_LABEL = { create: N_('Angelegt'), update: N_('Geändert'), delete: N_('Gelöscht'), import: N_('Import'), export: N_('Export') };
// GEDCOM ist ein Name und bleibt unübersetzt
const ENTITY_LABEL = { persons: N_('Person'), families: N_('Familie'), children: N_('Kind'), events: N_('Ereignis'), places: N_('Ort'), sources: N_('Quelle'), citations: N_('Quellenangabe'), media: N_('Medium'), media_links: N_('Medien-Verknüpfung'), todos: N_('To-Do'), names: N_('Name'), labels: N_('Etikett'), settings: N_('Einstellungen'), users: N_('Benutzer'), gedcom: 'GEDCOM', json: N_('Sicherung'), offline: N_('Offline-Datei'), ...BEREICHE };

/**
 * Besitzer einer Ereignis-/Namenszeile: Der Server protokolliert dort die Personen- bzw. Familien-ID
 * (nur ohne Datensatz die eigene ID) – daher erst Person/Familie, dann das Objekt selbst nachschlagen.
 */
function changeOwner(r) {
  const p = St.person(r.entity_id);
  if (p) return { person: p, family: null };
  const f = St.family(r.entity_id);
  if (f) return { person: null, family: f };
  const obj = r.entity === 'events' ? S.byId.events.get(r.entity_id) : S.byId.names.get(r.entity_id);
  if (obj?.person_id) return { person: St.person(obj.person_id), family: null };
  if (obj?.family_id) return { person: null, family: St.family(obj.family_id) };
  return { person: null, family: null };
}
/** Private Person betroffen (direkt oder über Ereignis/Name)? */
function changeHidden(r) {
  if (r.entity === 'persons') return hidden(St.person(r.entity_id));
  if (r.entity === 'events' || r.entity === 'names') {
    const o = changeOwner(r);
    return hidden(o.person) || familyMembers(o.family).some(hidden);
  }
  return false;
}

/** Lesbare Beschreibung einer Protokollzeile – mit Personenlink, wenn möglich. */
function changeText(r) {
  const summary = String(r.summary || '');
  const rest = summary.replace(/^[^:]*:\s*/, '');
  if (r.entity === 'persons') {
    const p = St.person(r.entity_id);
    return p ? pl(p) : esc(rest || summary);
  }
  if (r.entity === 'events' || r.entity === 'names') {
    const o = changeOwner(r);
    const fam = familyMembers(o.family);
    const whoHtml = o.person ? ` – ${pl(o.person)}` : fam.length ? ` – ${fam.map(x => pl(x)).join(' & ')}` : '';
    if (r.entity === 'names') return `${esc(rest || summary)}${whoHtml}`;
    const m = rest.match(/^(\S+)\s*(.*)$/);
    const label = m ? eventType(m[1], o.family ? 'family' : 'person').label : rest;
    return `${esc(label)}${m?.[2] ? ' ' + esc(fmtDate(m[2])) : ''}${whoHtml}`;
  }
  return esc(summaryText(r));
}

function rChanges() {
  return {
    title: t('Änderungsprotokoll'),
    subtitle: esc(t('Die letzten {n} Änderungen', { n: O.limit })),
    body: `<p class="rp-muted">${esc(t('Protokoll wird geladen …'))}</p>`,
    after: async (bodyEl, isAlive) => {
      const rows = await St.api('GET', `/api/changes?limit=${O.limit}`);
      if (!isAlive() || !bodyEl.isConnected) return;
      const list = (Array.isArray(rows) ? rows : []).filter(r => !changeHidden(r));
      if (!list.length) { bodyEl.innerHTML = emptyMsg(t('Noch keine Änderungen protokolliert.')); return; }
      list.sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
      let lastDay = null;
      const out = [];
      for (const r of list) {
        const dt = new Date(r.ts);
        const valid = !Number.isNaN(dt.getTime());
        const day = valid ? dt.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : t('Unbekanntes Datum');
        if (day !== lastDay) { out.push(`<tr class="rp-letter"><td colspan="4">${esc(day)}</td></tr>`); lastDay = day; }
        out.push(`<tr><td class="rp-nowrap">${valid ? esc(dt.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })) : ''}</td>
          <td><span class="rp-act rp-act-${esc(r.action)}">${esc(ACTION_LABEL[r.action] ? t(ACTION_LABEL[r.action]) : r.action)}</span></td>
          <td>${esc(ENTITY_LABEL[r.entity] ? t(ENTITY_LABEL[r.entity]) : r.entity)}</td>
          <td>${changeText(r)}</td></tr>`);
      }
      bodyEl.innerHTML = `<p class="rp-lead">${esc(t('{entries}, neueste zuerst.', { entries: tn(list.length, '{n} Eintrag', '{n} Einträge', { n: fmtNum(list.length) }) }))}</p>
        <table class="rp-table rp-t-changes"><thead><tr><th>${esc(t('Uhrzeit'))}</th><th>${esc(t('Aktion'))}</th><th>${esc(t('Bereich'))}</th><th>${esc(t('Beschreibung'))}</th></tr></thead><tbody>${out.join('')}</tbody></table>`;
    },
  };
}

// ---------- Export als eigenständige HTML-Datei ----------

function collectPaperCss() {
  const out = [];
  const take = rules => {
    const acc = [];
    for (const r of rules) {
      if (r.type === CSSRule.STYLE_RULE) {
        if (r.selectorText.includes('.rp-paper') && !r.selectorText.includes('.view-reports')) acc.push(r.cssText);
      } else if (r.type === CSSRule.MEDIA_RULE) {
        const inner = take(r.cssRules);
        if (inner.length) acc.push(`@media ${r.conditionText || r.media.mediaText} {${inner.join('\n')}}`);
      } else if (r.type === CSSRule.PAGE_RULE) {
        acc.push(r.cssText);
      }
    }
    return acc;
  };
  for (const sh of document.styleSheets) {
    if (!(sh.href || sh.ownerNode?.dataset?.href || '').includes('/css/reports.css')) continue; // data-href: Offline-Datei
    try { out.push(...take(sh.cssRules)); } catch { /* nicht lesbar */ }
  }
  return out.join('\n');
}

// i18n-ignore (CSS)
const EXPORT_BASE_CSS = `
*{box-sizing:border-box}
html,body{margin:0}
body{background:#f1ebe3;padding:32px 16px;font:13.5px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased}
.rp-paper{margin:0 auto}
@media print{body{background:#fff;padding:0}}
`;

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

async function exportHtml(root, built) {
  const paper = root.querySelector('#rp-paper');
  if (!paper) return;
  const clone = paper.cloneNode(true);
  clone.removeAttribute('id');
  for (const a of clone.querySelectorAll('a')) {
    const s = document.createElement('span');
    s.className = a.className;
    s.innerHTML = a.innerHTML;
    a.replaceWith(s);
  }
  await Promise.all([...clone.querySelectorAll('img')].map(async img => {
    try {
      const res = await St.fetchMedia(img.getAttribute('src'));
      if (!res.ok) throw new Error(res.statusText);
      img.src = await blobToDataUrl(await res.blob());
    } catch { img.remove(); }
  }));
  const title = `${built.title || t(O.def.title)}${built.subtitle ? ' – ' + built.subtitle.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'") : ''}`;
  const html = `<!doctype html>
<html lang="${esc(getLang())}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>${EXPORT_BASE_CSS}
${collectPaperCss()}</style>
</head>
<body>
${clone.outerHTML}
</body>
</html>`;
  const fname = title.replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 120) || t('Bericht');
  download(`${fname}.html`, html, 'text/html;charset=utf-8');
  toast(t('Bericht als HTML gespeichert'), 'ok');
}
