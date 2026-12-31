// Kalenderdatei (.ics, RFC 5545) mit Geburtstagen Lebender und Hochzeitstagen – zum Herunterladen für angemeldete
// Benutzer (GET /api/calendar.ics). Bewusst kein Abo-Link: Der gäbe Namen und Geburtstage Lebender an jeden, der ihn hat.
//
// Datenschutz: Eingabe ist immer filtered(user). Anonymisierte und als privat markierte Personen kommen nie vor, auch
// nicht über einen gemeinsamen Hochzeitstag. Regeln für Daten wie überall über upcoming() (public/js/anniversaries.js):
// nur vollständige Daten, keine Nüfus-Ersatzdaten (01.01./01.07. vor 1930), nur Lebende, keine Geschiedenen.
import { upcoming } from '../public/js/anniversaries.js';
import { monthDay } from '../public/js/dates.js';
import { livingSet, dropPrivate } from './scope.mjs';
import { tr } from './i18n.mjs';
import { NAME, KENNUNG } from '../public/js/marke.js';

const fullName = p => [p?.first_name, p?.last_name].map(s => String(s || '').trim()).filter(Boolean).join(' ');
const pad = (n, l = 2) => String(n).padStart(l, '0');
const isLeap = y => new Date(y, 1, 29).getMonth() === 1;

/**
 * „Nahe Familie“ einer Person: Verwandte bis zum 3. Grad (von den Urgroßeltern bis zu den Urenkeln, Geschwister, Onkel,
 * Tanten, Nichten, Neffen – ohne Cousins), jeweils mit Partnern, dazu Eltern, Großeltern und Geschwister des Partners.
 */
export function nearFamily(data, selfId) {
  const fam = new Map((data.families || []).map(f => [f.id, f]));
  const parents = new Map(), kids = new Map(), partners = new Map();
  const add = (m, k, v) => { if (k && v && k !== v) (m.get(k) || m.set(k, []).get(k)).push(v); };
  for (const c of data.children || []) {
    const f = fam.get(c.family_id);
    for (const p of [f?.man_id, f?.woman_id]) { add(parents, c.child_id, p); add(kids, p, c.child_id); }
  }
  for (const f of fam.values()) { add(partners, f.man_id, f.woman_id); add(partners, f.woman_id, f.man_id); }
  const step = (ids, m) => [...new Set(ids.flatMap(id => m.get(id) || []))];
  // Verwandtschaftsgrad = Schritte hinauf + Schritte hinab
  const blood = (root, degree) => {
    const out = new Set([root]);
    for (let up = [root], u = 0; u <= degree && up.length; u++, up = step(up, parents)) {
      for (let down = up, d = u; d <= degree && down.length; d++, down = step(down, kids)) for (const id of down) out.add(id);
    }
    return out;
  };
  const own = blood(selfId, 3);
  const out = new Set([...own, ...step([...own], partners)]);
  for (const p of partners.get(selfId) || []) for (const id of blood(p, 2)) out.add(id);
  return out;
}

/**
 * Einträge der Kalenderdatei: [{ kind: 'birthday'|'wedding', id, names, d, m, y }] nach Tag sortiert.
 * near = Personen-ID: nur die nahe Familie dieser Person.
 */
export function calendarEntries(data, { near = null, now = new Date() } = {}) {
  const pub = dropPrivate(data);
  const persons = (pub.persons || []).filter(p => !p.anonymized && fullName(p));
  const byId = new Map(persons.map(p => [p.id, p]));
  const divorced = new Set((pub.events || []).filter(e => e.type === 'DIV' && e.family_id).map(e => e.family_id));
  const living = livingSet(persons.map(p => p.id), pub, { now });
  const only = near ? nearFamily(data, near) : null;
  // Ab dem 1. Januar des nächsten Jahres gezählt: So kommt jeder Tag genau einmal vor, auch der von Neugeborenen
  const list = upcoming({ persons, families: (pub.families || []).filter(f => !divorced.has(f.id)), events: pub.events || [] }, {
    isLiving: p => living.has(p?.id), days: 366, today: new Date(now.getFullYear() + 1, 0, 1),
  });
  return list.filter(a => a.kind !== 'memorial' && (!only || a.personIds.every(id => only.has(id)))).map(a => {
    const md = monthDay(a.eventDate);
    return { kind: a.kind, id: a.kind === 'wedding' ? a.familyId : a.personId, names: a.personIds.map(id => fullName(byId.get(id))), d: md.d, m: md.m, y: md.y };
  });
}

// ---------- RFC 5545 ----------

/** Text maskieren: \ ; , und Zeilenumbrüche; übrige Steuerzeichen entfallen. */
export const icsText = s => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,')
  .replace(/\r\n?|\n/g, '\\n').replace(/[\u0000-\u001f\u007f]/g, '');

/** Zeile nach höchstens 75 Oktetten (UTF-8) umbrechen, Fortsetzung mit Leerzeichen – nie mitten in einem Zeichen. */
export function icsFold(line) {
  const out = [];
  let cur = '', bytes = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (bytes + n > 75) { out.push(cur); cur = ' '; bytes = 1; }
    cur += ch;
    bytes += n;
  }
  return [...out, cur].join('\r\n');
}

/**
 * Fertige Datei. Jeder Eintrag ist ein ganztägiger, jährlich wiederkehrender Termin mit fester UID (erneutes Übernehmen
 * aktualisiert, statt zu verdoppeln). Er beginnt im laufenden Jahr – sehr alte Startdaten machen manchen Kalendern Mühe –,
 * das Alter lässt sich in einem wiederkehrenden Termin nicht mitzählen, daher steht das Jahr im Titel.
 * 29. Februar: „letzter Tag im Februar“, also in Nicht-Schaltjahren am 28. (wie auf der Startseite).
 */
export function calendarFile(entries, { lang = 'de', name = NAME, now = new Date() } = {}) {
  const Y = now.getFullYear();
  const day = (y, m, d) => { const x = new Date(Date.UTC(y, m - 1, d)); return `${pad(x.getUTCFullYear(), 4)}${pad(x.getUTCMonth() + 1)}${pad(x.getUTCDate())}`; };
  const stamp = `${now.toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:-//${NAME}//Jahrestage//DE`, 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsText(name)}`,
  ];
  for (const e of entries) {
    const feb29 = e.m === 2 && e.d === 29;
    const d = feb29 && !isLeap(Y) ? 28 : e.d;
    const title = e.kind === 'wedding'
      ? tr(lang, '{names} – Hochzeitstag (seit {year})', { names: e.names.join(' & '), year: e.y })
      : tr(lang, '{name} – Geburtstag (geb. {year})', { name: e.names[0], year: e.y });
    lines.push('BEGIN:VEVENT', `UID:${e.kind}-${icsText(e.id)}@${KENNUNG}`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${day(Y, e.m, d)}`, `DTEND;VALUE=DATE:${day(Y, e.m, d + 1)}`,
      `RRULE:FREQ=YEARLY${feb29 ? ';BYMONTH=2;BYMONTHDAY=-1' : ''}`,
      `SUMMARY:${icsText(title)}`, 'TRANSP:TRANSPARENT', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(icsFold).join('\r\n')}\r\n`;
}
