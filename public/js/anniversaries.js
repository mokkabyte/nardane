// Kommende Jahrestage (Geburtstage, Hochzeitstage, Gedenktage) – reine Funktion ohne DOM und ohne Store,
// damit sie im Browser (Startseite) und auf dem Server (Familienbrief, lib/digest.mjs) gleich rechnet.
// Eingabe sind die Rohdaten wie in /api/tree bzw. filtered(user): { persons, families, events }.
import { monthDay } from './dates.js';

const DAY = 86400000;
const KIND_ORDER = { birthday: 0, wedding: 1, memorial: 2 };
const pad = n => String(n).padStart(2, '0');

/**
 * Nüfus-Ersatzdatum: Das türkische Personenstandsregister trägt bei unbekanntem Tag „01.01.“ oder „01.07.“ ein.
 * Bei Daten vor 1930 ist das fast immer ein Platzhalter und kein echter Jahrestag.
 * md = { d, m, y } aus monthDay().
 */
export function isPlaceholderDay(md, { before = 1930 } = {}) {
  return !!md && md.d === 1 && (md.m === 1 || md.m === 7) && md.y < before;
}

// Wie birthEvent()/deathEvent() in store.js: datierte Ereignisse in Sortierreihenfolge, nur das Hauptereignis zählt.
const byDateSort = (a, b) => (a.date_sort || '9').localeCompare(b.date_sort || '9');

/**
 * Jahrestage der nächsten `days` Tage (heute eingeschlossen), aufsteigend sortiert.
 * @param {{persons:Array, families:Array, events:Array}} data
 * @param {object} [opts]
 * @param {(p:object)=>boolean} [opts.isLiving] – bekommt die Person (Datensatz); Geburts- und Hochzeitstage nur für Lebende
 * @param {number} [opts.days=30]
 * @param {Date} [opts.today=new Date()] – es zählt der Kalendertag in der Ortszeit
 * @param {boolean} [opts.skipPlaceholder=true] – Nüfus-Ersatzdaten (01.01./01.07. vor 1930) auslassen
 * @returns {Array<{kind:'birthday'|'wedding'|'memorial', date:Date, diff:number, years:number, personId:string|null,
 *   familyId:string|null, personIds:string[], sortKey:string, eventDate:string}>}
 */
export function upcoming(data, { isLiving = () => true, days = 30, today = new Date(), skipPlaceholder = true } = {}) {
  const persons = data?.persons || [], families = data?.families || [], events = data?.events || [];
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const byId = new Map(persons.map(p => [p.id, p]));
  const pEv = new Map(), fEv = new Map();
  for (const e of events) {
    if (!e?.date) continue;
    if (e.person_id) (pEv.get(e.person_id) || pEv.set(e.person_id, []).get(e.person_id)).push(e);
    if (e.family_id) (fEv.get(e.family_id) || fEv.set(e.family_id, []).get(e.family_id)).push(e);
  }
  for (const arr of pEv.values()) arr.sort(byDateSort);
  for (const arr of fEv.values()) arr.sort(byDateSort);
  const living = p => { try { return !!isLiving(p); } catch { return false; } };

  const out = [];
  const add = (ev, kind, personId, familyId, personIds) => {
    const md = monthDay(ev?.date);
    if (!md || !md.y) return;
    if (skipPlaceholder && isPlaceholderDay(md)) return;
    // 29.02. in Nicht-Schaltjahren am 28.02. feiern
    const at = y => (md.m === 2 && md.d === 29 && new Date(y, 1, 29).getMonth() !== 1) ? new Date(y, 1, 28) : new Date(y, md.m - 1, md.d);
    let d = at(t0.getFullYear());
    if (d < t0) d = at(t0.getFullYear() + 1);
    const diff = Math.round((d - t0) / DAY);
    const years = d.getFullYear() - md.y;
    if (diff > days || years < 1) return;
    out.push({
      kind, date: d, diff, years, personId, familyId, personIds, eventDate: ev.date,
      sortKey: `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}|${KIND_ORDER[kind]}|${personId || familyId || ''}`,
    });
  };

  for (const p of persons) {
    if (!living(p)) continue;
    // Nur ein echtes Geburtsdatum (BIRT) – Taufdaten sind kein Geburtstag
    const ev = (pEv.get(p.id) || []).find(e => e.type === 'BIRT');
    if (ev) add(ev, 'birthday', p.id, null, [p.id]);
  }
  for (const f of families) {
    if (f.rel_type === 'divorced') continue;
    const m = byId.get(f.man_id), w = byId.get(f.woman_id);
    if (!m || !w || !living(m) || !living(w)) continue;
    const ev = (fEv.get(f.id) || []).find(e => e.type === 'MARR' || e.type === '_NIKAH');
    if (ev) add(ev, 'wedding', m.id, f.id, [m.id, w.id]);
  }
  for (const p of persons) {
    const ev = (pEv.get(p.id) || []).find(e => e.type === 'DEAT');
    if (ev) add(ev, 'memorial', p.id, null, [p.id]);
  }
  return out.sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0));
}
