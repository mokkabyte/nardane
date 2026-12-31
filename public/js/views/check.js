// Plausibilitätsprüfung und Forschungsassistent.
import * as St from '../store.js';
import { S } from '../store.js';
import { esc, icon, avatar, personLink, emptyState, genderClass, confirmDialog, toast, errorToast, modal, $ } from '../ui.js';
import { bloodName } from '../kinship.js';
import { parseDate, yearOf, fmtDate, normalizeDate } from '../dates.js';
import { canSuggest, openSuggest } from '../suggest.js';
import { FAMILY_REL_TYPES, eventType } from '../types.js';
import { placeMergeOps } from './places.js';
import { QUESTIONS, questionsFor } from '../questions.js';
import { t, tn, th, N_, locale, fmtNum, compare, greatNth } from '../i18n.js';

// ---------- Zustand ----------

const ui = { sev: 'all', cat: '', q: '', rq: '', scope: 'anc', showAll: false };
let teardown = null; // app.js ruft cleanup bei Navigation innerhalb derselben Ansicht nicht auf

const SEV = {
  error: { label: N_('Fehler'), rank: 0 },
  warn: { label: N_('Warnung'), rank: 1 },
  info: { label: N_('Hinweis'), rank: 2 },
};
/**
 * Bezeichnung zu einer Anzahl, die in einem eigenen Element steht („3“ groß, darunter „Warnungen“):
 * Mehrzahlform passend zur Zahl, aber ohne die Zahl selbst – aufgerufen als tn(n, '{n} …', '{n} …', { n: '' }).
 */
const countWord = s => { const w = s.replace(/\s+/g, ' ').trim(); return w.charAt(0).toLocaleUpperCase(locale()) + w.slice(1); };
const SEV_COUNT = {
  error: n => countWord(tn(n, '{n} Fehler', '{n} Fehler', { n: '' })),
  warn: n => countWord(tn(n, '{n} Warnung', '{n} Warnungen', { n: '' })),
  info: n => countWord(tn(n, '{n} Hinweis', '{n} Hinweise', { n: '' })),
};
// Kategorien der Befunde (der deutsche Text ist Schlüssel und Filterwert, angezeigt wird t(cat))
const CAT = {
  dates: N_('Datumsangaben'),
  life: N_('Lebensdaten'),
  names: N_('Namen & Geschlecht'),
  rel: N_('Beziehungen'),
  parents: N_('Eltern & Kinder'),
  partners: N_('Partnerschaften'),
  dups: N_('Mögliche Duplikate'),
};
/** Monatsname in der Sprache der Oberfläche (1 = Januar). */
const monthName = m => new Intl.DateTimeFormat(locale(), { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2000, m - 1, 15)));
// Innere Zeichen (!, i) über --ck-glyph: hell weiß, dunkel fast schwarz (die Dunkel-Farben der Symbole sind hell)
const SEV_ICON = {
  error: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="currentColor"/><path d="M8 4.2v4.6" style="stroke:var(--ck-glyph,#fff)" stroke-width="1.8" stroke-linecap="round"/><circle cx="8" cy="11.4" r="1.05" style="fill:var(--ck-glyph,#fff)"/></svg>',
  warn: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 1.6 15.2 14H.8z" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linejoin="round"/><path d="M8 6v3.6" style="stroke:var(--ck-glyph,#fff)" stroke-width="1.7" stroke-linecap="round"/><circle cx="8" cy="11.7" r=".95" style="fill:var(--ck-glyph,#fff)"/></svg>',
  info: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="currentColor"/><path d="M8 7.2v4.4" style="stroke:var(--ck-glyph,#fff)" stroke-width="1.8" stroke-linecap="round"/><circle cx="8" cy="4.7" r="1.05" style="fill:var(--ck-glyph,#fff)"/></svg>',
};

// ---------- Datumsbereiche ----------

const DAY = 86400000;
const YEAR = 365.2425 * DAY;
const leap = y => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const dim = (y, m) => [31, leap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
function utc(y, m, d) {
  const dt = new Date(Date.UTC(2000, m - 1, d));
  dt.setUTCFullYear(y);
  return dt.getTime();
}
function pointRange(a) {
  if (a.d && a.m) { const t = utc(a.y, a.m, Math.min(a.d, dim(a.y, a.m))); return [t, t]; }
  if (a.m) return [utc(a.y, a.m, 1), utc(a.y, a.m, dim(a.y, a.m))];
  return [utc(a.y, 1, 1), utc(a.y, 12, 31)];
}
/** Zeitraum [min, max] in ms, in dem ein (ggf. unscharfes) Datum liegen kann – oder null. */
function range(str) {
  const p = parseDate(str);
  if (!p || p.q === 'text') return null;
  const [a0, a1] = pointRange(p.a);
  switch (p.q) {
    case '': return [a0, a1];
    case 'abt': case 'est': case 'cal': return [a0 - 5 * YEAR, a1 + 5 * YEAR];
    case 'bef': case 'to': return [-Infinity, a1];
    case 'aft': return [a0, Infinity];
    case 'bet': case 'from': {
      if (p.b) { const [b0, b1] = pointRange(p.b); return [Math.min(a0, b0), Math.max(a1, b1)]; }
      return p.q === 'from' ? [a0, Infinity] : [a0, a1];
    }
    default: return [a0, a1];
  }
}
const yrs = ms => ms / YEAR;
/**
 * Möglicher Geburtszeitraum aus St.birthEvent(). Ist statt der Geburt nur eine Taufe erfasst,
 * ist sie lediglich eine obere Schranke: Kindertaufe (CHR) höchstens ein Jahr nach der Geburt,
 * Erwachsenentaufe (BAPM) ohne untere Grenze.
 */
function birthRange(ev) {
  const r = range(ev?.date);
  if (!r || ev.type === 'BIRT') return r;
  return ev.type === 'CHR' ? [r[0] - YEAR, r[1]] : [-Infinity, r[1]];
}
const isBirt = ev => ev?.type === 'BIRT';

// ---------- Prüfungen ----------

// Vergleichsform für Namen, Orte und die Suche – wie die Personensuche (St.normSearch: ı/İ, ş, ç, ğ, Umschreibungen
// wie oe → ö, Mehmed = Mehmet), dazu ohne Satzzeichen und doppelte Leerzeichen
const norm = s => St.normSearch(s).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

// Hochzeit als „Sonstiges Ereignis“ an einer Person (gehört als Hochzeit/Nikah an die Familie mit dem Partner)
const WEDDING = /(^|[^\p{L}])(hochzeit|heirat|trauung|eheschlie(ss|ß)ung|wedding|marriage|d[uü][gğ][uü]n|evlilik|nik[aâ]h|nikkah)/iu; // i18n-ignore (Erkennungsmuster)
const NIKAH = /nik[aâ]h|nikkah/i; // i18n-ignore (Erkennungsmuster)
/** Besteht die Beschreibung nur aus dem Stichwort („Hochzeit“, „Düğün“ …)? Dann trägt sie nach dem Umwandeln nichts bei. */
const bareWedding = s => /^\s*(standesamtliche\s+|religiöse\s+)?(hochzeit|heirat|trauung|eheschlie(ss|ß)ung|wedding|marriage|d[uü][gğ][uü]n|evlilik|nik[aâ]h|nikkah)\s*$/iu.test(s || ''); // i18n-ignore (Erkennungsmuster)
export const isWeddingEvent = ev => !!ev?.person_id && ev.type === 'EVEN' && WEDDING.test(ev.description || '');

function runChecks() {
  const out = [];
  const add = (sev, cat, pid, msg, extra = {}) => out.push({ sev, cat, pid, msg, ...extra });
  const now = Date.now();
  const lbl = ev => esc(St.eventLabel(ev));
  const dt = s => esc(fmtDate(s)); // Datum in der Schreibweise der Oberfläche
  const evOf = (p, ...types) => St.eventsOf(p.id).find(e => types.includes(e.type)) || null;

  // Datumsangaben aller Ereignisse
  for (const ev of S.data.events) {
    if (!ev.date) continue;
    const owner = ev.person_id || St.family(ev.family_id)?.man_id || St.family(ev.family_id)?.woman_id || (S.kids.get(ev.family_id) || [])[0]?.child_id || null;
    const p = parseDate(ev.date);
    if (p?.q === 'text') {
      add('warn', CAT.dates, owner, th('Das Datum „{date}“ ({event}) kann nicht ausgewertet werden.', { date: dt(ev.date), event: lbl(ev) }), { ev: ev.id });
      continue;
    }
    for (const pt of [p?.a, p?.b].filter(Boolean)) {
      if (pt.m && pt.d && pt.d > dim(pt.y, pt.m)) {
        add('error', CAT.dates, owner, th('Ungültiges Datum {date} ({event}): Der {month} {year} hat nur {days} Tage.',
          { date: dt(ev.date), event: lbl(ev), month: esc(monthName(pt.m)), year: pt.y, days: dim(pt.y, pt.m) }), { ev: ev.id });
      }
    }
    const r = range(ev.date);
    if (r && r[0] > now + DAY) add('warn', CAT.dates, owner, th('{event} am {date} liegt in der Zukunft.', { event: lbl(ev), date: dt(ev.date) }), { ev: ev.id });
  }

  // Hochzeit als „Sonstiges Ereignis“ an der Person: fehlt so in Jahrestagen, Familienblatt und Export
  for (const ev of S.data.events) {
    if (!isWeddingEvent(ev) || !St.person(ev.person_id)) continue;
    const P = { desc: esc(ev.description), date: dt(ev.date) };
    add('warn', CAT.partners, ev.person_id, ev.date
      ? th('„{desc}“ ({date}) steht als sonstiges Ereignis bei der Person statt als Hochzeit bei der Familie – so fehlt sie in Jahrestagen, Familienblatt und Export.', P)
      : th('„{desc}“ steht als sonstiges Ereignis bei der Person statt als Hochzeit bei der Familie – so fehlt sie in Jahrestagen, Familienblatt und Export.', P),
    { conv: ev.id });
  }

  for (const p of S.data.persons) {
    const b = St.birthEvent(p);
    const bRaw = range(b?.date); // Datum des Ereignisses selbst (Geburt oder Taufe)
    const br = birthRange(b); // möglicher Geburtszeitraum
    const d = evOf(p, 'DEAT');
    const dr = range(d?.date);
    const bur = evOf(p, 'BURI', 'CREM');
    const burR = range(bur?.date);

    // Lebensdaten
    if (bRaw && dr && dr[1] < bRaw[0]) {
      const P = { death: dt(d.date), birth: dt(b.date) };
      add('error', CAT.life, p.id, isBirt(b) ? th('Tod ({death}) liegt vor der Geburt ({birth}).', P) : th('Tod ({death}) liegt vor der Taufe ({birth}).', P));
    }
    if (burR && dr && burR[1] < dr[0]) add('error', CAT.life, p.id, th('{event} ({date}) liegt vor dem Tod ({death}).', { event: lbl(bur), date: dt(bur.date), death: dt(d.date) }));
    if (burR && dr && burR[0] > dr[1] + YEAR) add('warn', CAT.life, p.id, th('{event} ({date}) liegt mehr als ein Jahr nach dem Tod ({death}).', { event: lbl(bur), date: dt(bur.date), death: dt(d.date) }));
    if (br && !St.deathEvent(p) && yrs(now - br[1]) > 110) {
      const age = Math.floor(yrs(now - br[1]));
      const P = { date: dt(b.date) };
      add('warn', CAT.life, p.id, isBirt(b)
        ? tn(age, 'Wäre heute über {n} Jahr alt (geboren {date}), aber es ist kein Tod erfasst.', 'Wäre heute über {n} Jahre alt (geboren {date}), aber es ist kein Tod erfasst.', P)
        : tn(age, 'Wäre heute über {n} Jahr alt (getauft {date}), aber es ist kein Tod erfasst.', 'Wäre heute über {n} Jahre alt (getauft {date}), aber es ist kein Tod erfasst.', P));
    }
    const ownEvents = [
      ...St.eventsOf(p.id).map(ev => ({ ev, fam: null })),
      ...St.partnerFamilies(p.id).flatMap(({ family }) => St.familyEventsOf(family.id).map(ev => ({ ev, fam: family }))),
    ];
    for (const { ev } of ownEvents) {
      if (ev === b || ev === d || ev === bur) continue;
      const er = range(ev.date);
      if (!er) continue;
      // Heiratsereignisse prüft der Block „Partnerschaften“ (sonst doppelt gemeldet)
      const isMarr = ev.type === 'MARR' || ev.type === '_NIKAH';
      if (br && !isMarr && er[1] < br[0] && !['BIRT', 'CHR', 'BAPM', '_NAMING'].includes(ev.type)) {
        const P = { event: lbl(ev), date: dt(ev.date), birth: dt(b.date) };
        add('error', CAT.life, p.id, isBirt(b)
          ? th('{event} ({date}) liegt vor der Geburt ({birth}).', P)
          : th('{event} ({date}) liegt mehr als ein Jahr vor der Taufe ({birth}).', P));
        continue;
      }
      if (dr && !isMarr && !['DEAT', 'BURI', 'CREM', 'DIV', 'DIVF', 'ANUL'].includes(ev.type)) {
        const tol = ['PROB', 'WILL'].includes(ev.type) ? YEAR : 0;
        if (er[0] > dr[1] + tol) add('error', CAT.life, p.id, th('{event} ({date}) liegt nach dem Tod ({death}).', { event: lbl(ev), date: dt(ev.date), death: dt(d.date) }));
      }
    }

    // Namen & Geschlecht
    if (!p.gender || p.gender === 'U') add('info', CAT.names, p.id, th('Kein Geschlecht angegeben.'));
    if (!(p.first_name || '').trim() && !(p.last_name || '').trim() && !(S.personNames.get(p.id) || []).some(n => n.first_name || n.last_name)) {
      add('warn', CAT.names, p.id, th('Person ohne jeden Namen.'));
    }

    // Beziehungen
    const pfs = S.parentFams.get(p.id) || [];
    const sfs = S.spouseFams.get(p.id) || [];
    if (!pfs.length && !sfs.length) add('warn', CAT.rel, p.id, th('Keine Verbindung zu anderen Personen (weder Eltern noch Partner oder Kinder).'));
    if (pfs.length > 1) {
      const famIds = pfs.map(x => x.family.id);
      if (new Set(famIds).size < famIds.length) add('warn', CAT.rel, p.id, th('Ist in derselben Familie mehrfach als Kind eingetragen.'));
      const natural = pfs.filter(x => !x.rel || x.rel === 'natural' || x.rel === 'unknown');
      const parents = pfs.map(x => familyLabel(x.family)).join('; ');
      const nFams = pfs.length;
      if (natural.length > 1) add('warn', CAT.rel, p.id, tn(nFams, 'Ist in {n} Elternfamilie als leibliches Kind eingetragen: {parents}.', 'Ist in {n} Elternfamilien als leibliches Kind eingetragen: {parents}.', { parents }));
      else add('info', CAT.rel, p.id, tn(nFams, 'Ist in {n} Elternfamilie eingetragen (z. B. leiblich und adoptiert): {parents}.', 'Ist in {n} Elternfamilien eingetragen (z. B. leiblich und adoptiert): {parents}.', { parents }));
    }
  }

  // Eltern & Kinder
  for (const f of S.data.families) {
    const father = St.person(f.man_id), mother = St.person(f.woman_id);
    const kids = S.kids.get(f.id) || [];
    if (!father && !mother) {
      const nKids = kids.length;
      if (nKids) {
        const children = kids.map(k => personLink(St.person(k.child_id), { dates: false })).join(', ');
        add('warn', CAT.rel, kids[0].child_id, tn(nKids, 'Familie ohne Elternteile – ein Kind ohne Vater und Mutter: {children}.', 'Familie ohne Elternteile – {n} Kinder ohne Vater und Mutter: {children}.', { children }));
      } else add('info', CAT.rel, null, th('Leere Familie ohne Partner und Kinder.'), { fid: f.id });
      continue;
    }
    const fbr = birthRange(St.birthEvent(father)), mbr = birthRange(St.birthEvent(mother));
    const fdr = father ? range(evOfP(father, 'DEAT')?.date) : null;
    const mdr = mother ? range(evOfP(mother, 'DEAT')?.date) : null;
    for (const row of kids) {
      const c = St.person(row.child_id);
      if (!c) continue;
      if (row.relation && !['natural', 'unknown'].includes(row.relation)) continue;
      const cb = St.birthEvent(c);
      const cr = birthRange(cb); // bei Taufe statt Geburt: nur obere Schranke
      if (!cr) continue;
      const isB = isBirt(cb);
      const cd = isB ? dt(cb.date) : `${lbl(cb)} ${dt(cb.date)}`;
      const cl = personLink(c, { dates: false });
      for (const [par, pr, role, maxAge] of [[father, fbr, 'father', 80], [mother, mbr, 'mother', 55]]) {
        if (!par || !pr) continue;
        const ageMax = yrs(cr[1] - pr[0]), ageMin = yrs(cr[0] - pr[1]);
        const P = { child: cl, date: cd };
        if (ageMax < 0) add('error', CAT.parents, par.id, th('Ist jünger als das eigene Kind {child} ({date}).', P));
        else if (ageMax < 13) {
          const age = Math.floor(ageMax);
          add('warn', CAT.parents, par.id, role === 'father'
            ? tn(age, 'War bei der Geburt von {child} ({date}) als Vater höchstens {n} Jahr alt.', 'War bei der Geburt von {child} ({date}) als Vater höchstens {n} Jahre alt.', P)
            : tn(age, 'War bei der Geburt von {child} ({date}) als Mutter höchstens {n} Jahr alt.', 'War bei der Geburt von {child} ({date}) als Mutter höchstens {n} Jahre alt.', P));
        } else if (ageMin > maxAge) {
          const age = Math.floor(ageMin);
          add('warn', CAT.parents, par.id, role === 'father'
            ? tn(age, 'War bei der Geburt von {child} ({date}) als Vater mindestens {n} Jahr alt.', 'War bei der Geburt von {child} ({date}) als Vater mindestens {n} Jahre alt.', P)
            : tn(age, 'War bei der Geburt von {child} ({date}) als Mutter mindestens {n} Jahr alt.', 'War bei der Geburt von {child} ({date}) als Mutter mindestens {n} Jahre alt.', P));
        }
      }
      // Geburt nach dem Tod eines Elternteils: mit Geburtsdatum ein Fehler. Aus einer Kindertaufe
      // geschlossen (cr[0] = Taufe − 1 Jahr) nur eine Warnung, erst ab mehr als zwei Jahren nach dem Tod.
      // Toleranz bei Geburt: Vater ein Jahr (Satz „mehr als ein Jahr nach“), Mutter keine (Satz „nach“).
      for (const [par, pdr, tol, role] of [[father, fdr, YEAR, 'father'], [mother, mdr, 0, 'mother']]) {
        if (!pdr || cr[0] <= pdr[1] + (isB ? tol : YEAR)) continue;
        const P = { date: dt(cb.date), parent: personLink(par, { dates: false }), death: dt(evOfP(par, 'DEAT').date) };
        let msg;
        if (isB) {
          msg = role === 'father'
            ? th('Geboren ({date}) mehr als ein Jahr nach dem Tod des Vaters {parent} ({death}).', P)
            : th('Geboren ({date}) nach dem Tod der Mutter {parent} ({death}).', P);
        } else {
          msg = role === 'father'
            ? th('Getauft ({date}) mehr als zwei Jahre nach dem Tod des Vaters {parent} ({death}) – ein Geburtsdatum ist nicht erfasst.', P)
            : th('Getauft ({date}) mehr als zwei Jahre nach dem Tod der Mutter {parent} ({death}) – ein Geburtsdatum ist nicht erfasst.', P);
        }
        add(isB ? 'error' : 'warn', CAT.parents, c.id, msg);
      }
    }

    // Partnerschaften – jedes Heiratsereignis einzeln (z. B. Nikah und standesamtliche Trauung)
    const marrs = St.familyEventsOf(f.id).filter(e => e.type === 'MARR' || e.type === '_NIKAH');
    for (const m of marrs) {
      const mr = range(m.date);
      if (!mr) continue;
      for (const q of [father, mother]) {
        if (!q) continue;
        const qb = St.birthEvent(q);
        const qbr = birthRange(qb);
        const other = q === father ? mother : father;
        // Ganze Sätze mit bzw. ohne Partner (Satzbau in der Übersetzung frei)
        const P = { event: lbl(m), date: dt(m.date), partner: other ? personLink(other, { dates: false }) : '' };
        if (qbr) {
          const ageMax = yrs(mr[1] - qbr[0]);
          if (ageMax < 0) {
            const Q = { ...P, birth: dt(qb.date) };
            let msg;
            if (isBirt(qb)) {
              msg = other
                ? th('{event} mit {partner} ({date}) liegt vor der eigenen Geburt ({birth}).', Q)
                : th('{event} ({date}) liegt vor der eigenen Geburt ({birth}).', Q);
            } else {
              msg = other
                ? th('{event} mit {partner} ({date}) liegt mehr als ein Jahr vor der eigenen Taufe ({birth}).', Q)
                : th('{event} ({date}) liegt mehr als ein Jahr vor der eigenen Taufe ({birth}).', Q);
            }
            add('error', CAT.partners, q.id, msg);
          } else if (ageMax < 14) {
            const age = Math.floor(ageMax);
            add('warn', CAT.partners, q.id, other
              ? tn(age, 'War bei der {event} mit {partner} ({date}) höchstens {n} Jahr alt.', 'War bei der {event} mit {partner} ({date}) höchstens {n} Jahre alt.', P)
              : tn(age, 'War bei der {event} ({date}) höchstens {n} Jahr alt.', 'War bei der {event} ({date}) höchstens {n} Jahre alt.', P));
          }
        }
        const qd = evOfP(q, 'DEAT');
        const qdr = range(qd?.date);
        if (qdr && mr[0] > qdr[1]) {
          const Q = { ...P, death: dt(qd.date) };
          add('error', CAT.partners, q.id, other
            ? th('{event} mit {partner} ({date}) liegt nach dem eigenen Tod ({death}).', Q)
            : th('{event} ({date}) liegt nach dem eigenen Tod ({death}).', Q));
        }
      }
    }
    if (father && mother && fbr && mbr) {
      const gapMin = Math.max(0, Math.max(fbr[0], mbr[0]) - Math.min(fbr[1], mbr[1]));
      if (yrs(gapMin) > 30) {
        // Offene Grenzen („vor 1880“, „nach 1920“, Erwachsenentaufe): nur die Mindestdifferenz ist belastbar
        const fin = [...fbr, ...mbr].every(Number.isFinite);
        const gap = fin ? Math.round(Math.abs(yrs((fbr[0] + fbr[1]) / 2 - (mbr[0] + mbr[1]) / 2))) : Math.floor(yrs(gapMin));
        const P = { partner: personLink(mother, { dates: false }) };
        add('info', CAT.partners, father.id, fin
          ? tn(gap, 'Altersunterschied von etwa {n} Jahr zu {partner}.', 'Altersunterschied von etwa {n} Jahren zu {partner}.', P)
          : tn(gap, 'Altersunterschied von mindestens {n} Jahr zu {partner}.', 'Altersunterschied von mindestens {n} Jahren zu {partner}.', P));
      }
    }
  }

  // Mögliche Duplikate
  const groups = new Map();
  for (const p of S.data.persons) {
    const fn = norm(p.first_name), ln = norm(p.last_name);
    if (!fn || !ln) continue;
    const k = `${fn}|${ln}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(p);
  }
  for (const list of groups.values()) {
    if (list.length < 2 || list.length > 40) continue;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        const ya = yearOf(St.birthEvent(a)?.date), yb = yearOf(St.birthEvent(b)?.date);
        if (ya != null && ya === yb) {
          add('warn', CAT.dups, a.id, th('Gleicher Name und gleiches Geburtsjahr ({year}) wie {person}.', { year: ya, person: personLink(b) }), { other: b.id });
        } else if (ya == null && yb == null) {
          const pa = (S.parentFams.get(a.id) || []).map(x => x.family.id), pb = (S.parentFams.get(b.id) || []).map(x => x.family.id);
          if (pa.length && pa.some(x => pb.includes(x))) add('info', CAT.dups, a.id, th('Gleicher Name und dieselben Eltern wie {person}, beide ohne Geburtsjahr.', { person: personLink(b) }), { other: b.id });
        }
      }
    }
  }

  // Zirkelbezüge (Person ist ihr eigener Vorfahr)
  const color = new Map(); // 1 = in Arbeit, 2 = fertig
  const parentsOfId = id => (S.parentFams.get(id) || []).flatMap(x => [x.family.man_id, x.family.woman_id]).filter(x => x && S.byId.persons.has(x));
  const reported = new Set();
  for (const p of S.data.persons) {
    if (color.get(p.id)) continue;
    const stack = [[p.id, parentsOfId(p.id), 0]];
    color.set(p.id, 1);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const [id, pars] = top;
      if (top[2] >= pars.length) { color.set(id, 2); stack.pop(); continue; }
      const nx = pars[top[2]++];
      const c = color.get(nx);
      if (c === 1) {
        if (!reported.has(nx)) { reported.add(nx); add('error', CAT.rel, nx, th('Zirkelbezug: Die Person ist (über mehrere Generationen) als ihr eigener Vorfahr eingetragen.')); }
      } else if (!c) {
        color.set(nx, 1);
        stack.push([nx, parentsOfId(nx), 0]);
      }
    }
  }

  // Sortierung: Schwere, dann Name
  out.sort((x, y) => SEV[x.sev].rank - SEV[y.sev].rank
    || compare(t(x.cat), t(y.cat))
    || compare(St.sortName(St.person(x.pid)), St.sortName(St.person(y.pid))));
  out.forEach((f, i) => { f.i = i; }); // Bezug für Knöpfe am Befund (data-suggest)
  return out;
}
function evOfP(p, ...types) { return St.eventsOf(p?.id).find(e => types.includes(e.type)) || null; }
function familyLabel(f) {
  const ms = [St.person(f.man_id), St.person(f.woman_id)].filter(Boolean);
  return ms.length ? ms.map(x => esc(St.fullName(x))).join(' & ') : esc(t('unbekannte Eltern'));
}

// ---------- Forschungsassistent ----------

/**
 * Leibliche Vorfahren als Map id → Generation (1 = Eltern). Anders als St.ancestors() nur über
 * leibliche bzw. unbekannte Kindschaftsverhältnisse – Adoptiv-, Pflege- und Stiefeltern zählen nicht.
 */
function naturalAncestors(pid, maxGen = 99) {
  const res = new Map();
  let frontier = [pid];
  for (let g = 1; g <= maxGen && frontier.length; g++) {
    const next = [];
    for (const id of frontier) {
      for (const x of S.parentFams.get(id) || []) {
        if (x.rel && x.rel !== 'natural' && x.rel !== 'unknown') continue;
        for (const par of [x.family.man_id, x.family.woman_id]) {
          if (par && par !== pid && !res.has(par) && S.byId.persons.has(par)) { res.set(par, g); next.push(par); }
        }
      }
    }
    frontier = next;
  }
  return res;
}

function research() {
  const sp = St.startPerson();
  const anc = sp ? naturalAncestors(sp.id, 40) : new Map();
  const desc = sp ? St.descendants(sp.id, 40) : new Map();
  // Priorisierte Reihenfolge: Hauptperson, direkte Vorfahren (nach Generation), Nachkommen, alle übrigen
  const order = [];
  const seen = new Set();
  const push = (p, group, rel) => { if (p && !seen.has(p.id)) { seen.add(p.id); order.push({ p, group, rel }); } };
  if (sp) push(sp, 'anc', t('Hauptperson'));
  // from: Türkisch nennt so die Familienseite (Babaanne, Anneanne …); Deutsch/Englisch unverändert
  for (const [id, g] of anc) { const p = St.person(id); push(p, 'anc', bloodName(g, 0, p, false, { from: sp.id })); }
  for (const [id, g] of desc) { const p = St.person(id); push(p, 'desc', bloodName(0, g, p, false, { from: sp.id })); }
  for (const p of St.personsSorted()) push(p, 'other', '');
  for (const x of order) x.qs = questionsFor(x.p);

  // Fortschritt der direkten Vorfahren
  const ancList = [...anc.keys()].map(St.person).filter(Boolean);
  const pct = n => (ancList.length ? Math.round(n / ancList.length * 100) : 0);
  const complete = ancList.filter(p => {
    const b = St.birthEvent(p);
    if (!b?.date || !b?.place_id) return false;
    return St.isLiving(p) || !!evOfP(p, 'DEAT')?.date;
  }).length;
  const withParents = ancList.filter(p => { const x = St.parentsOf(p.id); return x.father && x.mother; }).length;
  const withSources = ancList.filter(p => !questionsFor(p).some(q => q.key === 'sources')).length;
  const withPhoto = ancList.filter(p => St.photoOf(p)).length;
  const gens = [];
  const maxG = anc.size ? Math.max(...anc.values()) : 0;
  for (let g = 1; g <= Math.max(1, Math.min(maxG + 1, 15)); g++) {
    let n = 0;
    for (const v of anc.values()) if (v === g) n++;
    gens.push({ g, n, possible: 2 ** g });
  }
  return { sp, order, ancCount: ancList.length, progress: [
    { label: t('Vorfahren mit vollständigen Lebensdaten'), n: complete, pct: pct(complete), hint: t('Geburtsdatum und -ort, bei Verstorbenen auch Sterbedatum') },
    { label: t('Vorfahren mit beiden Eltern'), n: withParents, pct: pct(withParents), hint: t('Vater und Mutter erfasst') },
    { label: t('Vorfahren mit Quellen'), n: withSources, pct: pct(withSources), hint: t('Mindestens eine Quellenangabe') },
    { label: t('Vorfahren mit Foto'), n: withPhoto, pct: pct(withPhoto), hint: t('Porträt oder verknüpftes Bild') },
  ], gens };
}

// ---------- Duplikate: Familien und Orte (nur Admin) ----------

const kidIds = f => (S.kids.get(f.id) || []).map(c => c.child_id);
/** Ereignis ohne jeden Inhalt (keine Daten, Notizen, Quellen, Medien) – fällt beim Zusammenführen weg, wenn das Ziel den Typ schon hat. */
const bareEvent = ev => !ev.date && !ev.place_id && !ev.notes && !ev.cause && !ev.description && !ev.value
  && !(S.citations.event_id.get(ev.id) || []).length && !(S.mediaLinks.event_id.get(ev.id) || []).length;

/**
 * Zwei Familien-Datensätze desselben Paares? Beide Partner gleich (auch vertauscht) – oder ein Partner gleich,
 * der andere fehlt in einem Datensatz, und mindestens ein gemeinsames Kind.
 */
function sameCouple(a, b) {
  const both = f => f.man_id && f.woman_id;
  if (both(a) && both(b)) {
    return (a.man_id === b.man_id && a.woman_id === b.woman_id) || (a.man_id === b.woman_id && a.woman_id === b.man_id);
  }
  const fits = (x, y) => !x || !y || x === y;
  if (!fits(a.man_id, b.man_id) || !fits(a.woman_id, b.woman_id)) return false;
  if (!((a.man_id && a.man_id === b.man_id) || (a.woman_id && a.woman_id === b.woman_id))) return false;
  const ka = new Set(kidIds(a));
  return kidIds(b).some(c => ka.has(c));
}

/** Wie viel steckt in einem Familien-Datensatz? (Vorschlag, welcher erhalten bleibt) */
function famWeight(f) {
  return (f.man_id ? 1000 : 0) + (f.woman_id ? 1000 : 0) + kidIds(f).length * 20 + St.familyEventsOf(f.id).length * 10
    + (S.citations.family_id.get(f.id) || []).length * 5 + (S.mediaLinks.family_id.get(f.id) || []).length * 5 + (f.notes ? 3 : 0);
}

/** Gruppen doppelter Familien: [{fams: [...] (Vorschlag zuerst), ok: bool}] */
function duplicateFamilies() {
  const byPartner = new Map();
  for (const f of S.data.families) {
    for (const pid of new Set([f.man_id, f.woman_id])) {
      if (!pid) continue;
      if (!byPartner.has(pid)) byPartner.set(pid, []);
      byPartner.get(pid).push(f);
    }
  }
  const up = new Map();
  const find = x => { while (up.has(x) && up.get(x) !== x) x = up.get(x); return x; };
  for (const list of byPartner.values()) {
    if (list.length < 2 || list.length > 60) continue;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (!sameCouple(list[i], list[j])) continue;
        const a = find(list[i].id), b = find(list[j].id);
        if (a !== b) up.set(b, a);
        if (!up.has(a)) up.set(a, a);
      }
    }
  }
  const groups = new Map();
  for (const id of up.keys()) {
    const r = find(id);
    if (!groups.has(r)) groups.set(r, new Set());
    groups.get(r).add(id);
  }
  const out = [];
  for (const ids of groups.values()) {
    const fams = [...ids].map(St.family).filter(Boolean);
    if (fams.length < 2) continue;
    // Widersprüchliche Partner (z. B. Alleinfamilie, deren Kinder bei zwei verschiedenen Paaren stehen): nur Hinweis
    const people = new Set(fams.flatMap(f => [f.man_id, f.woman_id]).filter(Boolean));
    fams.sort((a, b) => famWeight(b) - famWeight(a) || (a.created_at || '').localeCompare(b.created_at || ''));
    out.push({ fams, ok: people.size <= 2 });
  }
  return out.sort((a, b) => compare(St.sortName(coupleOf(a.fams)[0]), St.sortName(coupleOf(b.fams)[0])));
}
/** Die beiden Partner einer Gruppe (aus allen Datensätzen zusammengesetzt). */
function coupleOf(fams) {
  const ids = [...new Set(fams.flatMap(f => [f.man_id, f.woman_id]).filter(Boolean))];
  return ids.map(St.person).filter(Boolean);
}

/**
 * Batch-Operationen: Familien `dupIds` in `keepId` zusammenführen – Kinder (ohne doppelte Zuordnung), Ereignisse,
 * Quellenangaben, Medien und To-Dos umhängen, fehlenden Partner und Notizen übernehmen, Duplikate löschen.
 */
export function familyMergeOps(keepId, dupIds) {
  const keep = St.family(keepId);
  const ops = [];
  const patch = {};
  const kids = new Set(kidIds(keep));
  // Reihenfolge: Haben alle Kinder im Ziel denselben Sortierwert (z. B. aus dem Import), entscheidet das Geburtsdatum –
  // dann denselben Wert verwenden; sonst hinten anhängen
  const rows = S.kids.get(keep.id) || [];
  const sorts = new Set(rows.map(r => r.sort));
  const uniform = sorts.size <= 1 ? (rows[0]?.sort ?? 0) : null;
  let sort = uniform == null ? Math.max(...sorts) + 1 : uniform;
  const types = new Set(St.familyEventsOf(keep.id).filter(e => e.date || e.place_id).map(e => e.type));
  const media = new Set((S.mediaLinks.family_id.get(keep.id) || []).map(l => l.media_id));
  let notes = keep.notes || '';
  const rest = [];
  for (const d of dupIds.map(St.family).filter(Boolean)) {
    const has = id => id === keep.man_id || id === keep.woman_id || id === patch.man_id || id === patch.woman_id;
    if (!keep.man_id && !patch.man_id && d.man_id && !has(d.man_id)) patch.man_id = d.man_id;
    if (!keep.woman_id && !patch.woman_id && d.woman_id && !has(d.woman_id)) patch.woman_id = d.woman_id;
    if (!keep.label_id && !patch.label_id && d.label_id) patch.label_id = d.label_id;
    if (d.notes && !notes.includes(d.notes)) notes = notes ? `${notes}\n\n${d.notes}` : d.notes;
    for (const c of S.kids.get(d.id) || []) {
      if (kids.has(c.child_id)) continue; // schon Kind im Ziel – Zuordnung fällt mit dem Duplikat weg
      kids.add(c.child_id);
      rest.push({ op: 'update', entity: 'children', id: c.id, data: { family_id: keep.id, sort: uniform == null ? sort++ : uniform } });
    }
    for (const ev of St.familyEventsOf(d.id)) {
      if (types.has(ev.type) && bareEvent(ev)) continue;
      rest.push({ op: 'update', entity: 'events', id: ev.id, data: { family_id: keep.id } });
    }
    for (const c of S.citations.family_id.get(d.id) || []) rest.push({ op: 'update', entity: 'citations', id: c.id, data: { family_id: keep.id } });
    for (const l of S.mediaLinks.family_id.get(d.id) || []) {
      if (media.has(l.media_id)) continue;
      media.add(l.media_id);
      rest.push({ op: 'update', entity: 'media_links', id: l.id, data: { family_id: keep.id } });
    }
    for (const t of S.data.todos.filter(x => x.family_id === d.id)) rest.push({ op: 'update', entity: 'todos', id: t.id, data: { family_id: keep.id } });
    rest.push({ op: 'delete', entity: 'families', id: d.id });
  }
  if (notes !== (keep.notes || '')) patch.notes = notes;
  if (Object.keys(patch).length) ops.push({ op: 'update', entity: 'families', id: keep.id, data: patch });
  return ops.concat(rest);
}

/** Ortsnamen vergleichbar machen: Groß-/Kleinschreibung, Akzente, ı/i, Satzzeichen, Leerraum. */
const placeKey = s => norm(s);
function distKm(a, b) {
  const r = Math.PI / 180;
  const x = (b.lon - a.lon) * r * Math.cos((a.lat + b.lat) / 2 * r), y = (b.lat - a.lat) * r;
  return Math.sqrt(x * x + y * y) * 6371;
}
/** Passen zwei Orte zusammen? Region und Land gleich oder leer, Koordinaten höchstens 25 km auseinander. */
const placesFit = (a, b) => ['county', 'state', 'country'].every(k => !a[k] || !b[k] || placeKey(a[k]) === placeKey(b[k]))
  && !(a.lat != null && a.lon != null && b.lat != null && b.lon != null && distKm(a, b) > 25);
const placeWeight = p => ['county', 'state', 'country'].filter(k => p[k]).length * 100 + (p.lat != null ? 50 : 0)
  + (S.placeEvents.get(p.id) || []).length;

/** Gruppen ähnlicher Orte (gleicher Name nach Normalisierung, verträgliche Angaben) – Vorschlag zuerst. */
function similarPlaces() {
  const buckets = new Map();
  for (const p of S.data.places) {
    const k = placeKey(p.name);
    if (!k) continue;
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(p);
  }
  const out = [];
  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    const clusters = [];
    for (const p of list.slice().sort((a, b) => placeWeight(b) - placeWeight(a))) {
      const c = clusters.find(cl => cl.every(q => placesFit(p, q)));
      if (c) c.push(p); else clusters.push([p]);
    }
    for (const c of clusters) if (c.length > 1) out.push(c);
  }
  return out.sort((a, b) => compare(a[0].name, b[0].name));
}

function famSummary(f) {
  const man = St.person(f.man_id), woman = St.person(f.woman_id);
  const m = St.marriageEvent(f);
  const kids = kidIds(f).length, evs = St.familyEventsOf(f.id).length;
  const rel = FAMILY_REL_TYPES.find(x => x.type === f.rel_type);
  const extra = [
    rel?.label ? t(rel.label) : '',
    kids ? tn(kids, '{n} Kind', '{n} Kinder') : t('keine Kinder'),
    m?.date ? `⚭ ${fmtDate(m.date)}` : '',
    evs ? tn(evs, '{n} Ereignis', '{n} Ereignisse') : '',
    (S.citations.family_id.get(f.id) || []).length ? t('mit Quellen') : '',
    (S.mediaLinks.family_id.get(f.id) || []).length ? t('mit Medien') : '',
    f.notes ? t('mit Notizen') : '',
  ].filter(Boolean).join(' · ');
  const unknown = s => `<span class="muted">${esc(s)}</span>`;
  return `<b>${man ? esc(St.fullName(man)) : unknown(t('Mann unbekannt'))}</b> &amp; <b>${woman ? esc(St.fullName(woman)) : unknown(t('Frau unbekannt'))}</b><br><span class="muted small">${esc(extra)}</span>`;
}

function dupsHtml() {
  const FG = duplicateFamilies(), PG = similarPlaces();
  const opt = (name, value, checked, html) => `<label style="display:flex;gap:8px;align-items:flex-start;padding:3px 0;cursor:pointer"><input type="radio" name="${name}" value="${esc(value)}"${checked ? ' checked' : ''} style="margin-top:3px">${'<span>' + html + '</span>'}</label>`;
  const keepTag = ` <span class="ck-cat">${esc(t('Vorschlag: behalten'))}</span>`;
  const mergeLabel = esc(t('Zusammenführen'));
  const famRows = FG.map((g, i) => {
    const couple = coupleOf(g.fams);
    const nRecs = g.fams.length;
    return `<div class="ck-row" data-fgroup="${i}">
      <span class="ck-sev"><span class="ck-badge">${nRecs}</span><span>${esc(countWord(tn(nRecs, '{n} Datensatz', '{n} Datensätze', { n: '' })))}</span></span>
      <span class="ck-who-text">${couple.map(p => `<b class="${genderClass(p)}"><a href="#/family/${esc(p.id)}" data-pid="${esc(p.id)}">${esc(St.fullName(p))}</a></b>`).join('') || '<span class="muted">—</span>'}</span>
      <div class="ck-msg">${g.fams.map((f, j) => opt(`fkeep-${i}`, f.id, j === 0, famSummary(f) + (j === 0 ? keepTag : ''))).join('')}
        ${g.ok ? '' : `<div class="small" style="color:var(--ck-warn)">${esc(t('Unterschiedliche Partner – bitte in der Familienansicht prüfen und von Hand bereinigen.'))}</div>`}</div>
      ${g.ok ? `<button class="btn small" data-merge-fam="${i}">${mergeLabel}</button>` : '<span></span>'}
    </div>`;
  }).join('');
  const placeRows = PG.map((g, i) => `<div class="ck-row" data-pgroup="${i}">
      <span class="ck-sev"><span class="ck-badge">${g.length}</span><span>${esc(countWord(tn(g.length, '{n} Ort', '{n} Orte', { n: '' })))}</span></span>
      <span class="ck-who-text"><b>${esc(g[0].name)}</b><small>${esc([g[0].county, g[0].state, g[0].country].filter(Boolean).join(', ') || t('ohne Region'))}</small></span>
      <div class="ck-msg">${g.map((p, j) => {
    const n = (S.placeEvents.get(p.id) || []).length;
    return opt(`pkeep-${i}`, p.id, j === 0, `<a href="#/places/${esc(p.id)}">${esc(St.placeName(p))}</a> <span class="muted small">· ${esc(tn(n, '{n} Ereignis', '{n} Ereignisse'))}${p.lat != null ? ` · ${esc(t('mit Koordinaten'))}` : ''}</span>${j === 0 ? keepTag : ''}`);
  }).join('')}</div>
      <button class="btn small" data-merge-place="${i}">${mergeLabel}</button>
    </div>`).join('');
  return {
    FG, PG, html: `
    <div class="page-head" style="margin:4px 0 4px"><h3 style="margin:0">${esc(t('Doppelte Familien'))} <span class="ck-badge">${FG.length}</span></h3></div>
    <p class="muted small" style="margin:0 0 10px">${esc(t('Mehrere Familien-Datensätze desselben Paares – etwa aus einem Import oder wenn ein Elternteil zuerst allein erfasst wurde. Beim Zusammenführen wandern Kinder, Ereignisse, Quellen, Medien und To-Dos in den gewählten Datensatz; das Duplikat wird gelöscht. Vorher am besten eine Sicherung anlegen.'))}</p>
    <div class="ck-list">${famRows || `<div class="ck-none"><b>${esc(t('Keine doppelten Familien gefunden.'))}</b></div>`}</div>
    <div class="page-head" style="margin:26px 0 4px"><h3 style="margin:0">${esc(t('Ähnliche Orte'))} <span class="ck-badge">${PG.length}</span></h3></div>
    <p class="muted small" style="margin:0 0 10px">${esc(t('Orte mit gleichem Namen (Groß-/Kleinschreibung, Akzente und ı/i nicht beachtet), deren Region, Land und Koordinaten nicht widersprechen. Beim Zusammenführen werden alle Ereignisse umgehängt, fehlende Angaben (Region, Land, Koordinaten) ergänzt und die Duplikate gelöscht.'))}</p>
    <div class="ck-list">${placeRows || `<div class="ck-none"><b>${esc(t('Keine ähnlichen Orte gefunden.'))}</b></div>`}</div>`,
  };
}

async function mergeFamilies(g, keepId) {
  if (!g || !keepId || !St.can('admin')) return;
  const dups = g.fams.filter(f => f.id !== keepId).map(f => f.id);
  const names = coupleOf(g.fams).map(p => St.fullName(p)).join(' & ') || t('Familie');
  const nDups = dups.length;
  const msg = tn(nDups,
    'Den doppelten Datensatz von „{names}“ in den gewählten zusammenführen? Kinder, Ereignisse, Quellen und Medien werden übernommen, die Duplikate gelöscht.',
    'Die {n} doppelten Datensätze von „{names}“ in den gewählten zusammenführen? Kinder, Ereignisse, Quellen und Medien werden übernommen, die Duplikate gelöscht.',
    { names });
  if (!(await confirmDialog(msg, { title: t('Familien zusammenführen'), ok: t('Zusammenführen'), danger: true }))) return;
  try {
    await St.batch(familyMergeOps(keepId, dups));
    toast(t('Familien zusammengeführt'), 'ok');
  } catch (e) { errorToast(e); }
}

async function mergePlaces(g, keepId) {
  if (!g || !keepId || !St.can('admin')) return;
  const keep = St.place(keepId);
  const dups = g.filter(p => p.id !== keepId).map(p => p.id);
  const n = dups.reduce((s, id) => s + (S.placeEvents.get(id) || []).length, 0);
  const nDups = dups.length;
  const msg = `${tn(nDups, '{n} Ort in „{place}“ zusammenführen?', '{n} Orte in „{place}“ zusammenführen?', { place: St.placeName(keep) })} ${tn(n,
    '{n} Ereignis wird umgehängt, fehlende Angaben ergänzt und die Duplikate gelöscht.',
    '{n} Ereignisse werden umgehängt, fehlende Angaben ergänzt und die Duplikate gelöscht.')}`;
  if (!(await confirmDialog(msg, { title: t('Orte zusammenführen'), ok: t('Zusammenführen') }))) return;
  try {
    await St.batch(placeMergeOps(keepId, dups, { fill: true }));
    toast(t('Orte zusammengeführt'), 'ok');
  } catch (e) { errorToast(e); }
}

// ---------- Hochzeit umwandeln, Korrektur senden ----------

/** Gleicher Hochzeits-Eintrag beim Partner (gleiches Datum bzw. beide ohne), den der Benutzer entfernen darf. */
function partnerDuplicates(ev, fid) {
  const f = St.family(fid);
  const partner = f && (f.man_id === ev.person_id ? f.woman_id : f.man_id);
  if (!partner || !St.can('edit', partner)) return [];
  const nd = normalizeDate(ev.date || '');
  return St.eventsOf(partner).filter(e => isWeddingEvent(e) && normalizeDate(e.date || '') === nd);
}

/** Wohin wird übernommen? Gleiches Datum (Hochzeit oder Nikah) bzw. vorhandenes Ereignis des Typs ohne Datum. */
function weddingTarget(ev, fid, type) {
  const famEvs = St.familyEventsOf(fid);
  const nd = normalizeDate(ev.date || '');
  const same = nd ? famEvs.find(e => (e.type === 'MARR' || e.type === '_NIKAH') && e.date && normalizeDate(e.date) === nd) : null;
  if (same) return { ev: same, same: true };
  const undated = famEvs.find(e => e.type === type && !e.date);
  return undated ? { ev: undated, same: false } : null;
}

/**
 * Batch-Operationen: Personenereignis „Hochzeit“ → Hochzeit (MARR) bzw. Nikah (_NIKAH) an der Familie. Datum, Ort und
 * Notiz werden übernommen (ein passendes vorhandenes Ereignis wird ergänzt), Quellen und Medien umgehängt, der Eintrag
 * bei der Person (und derselbe beim Partner) gelöscht. Ein Batch = ein Schritt im Protokoll, rückgängig machbar.
 */
export function weddingConvertOps(ev, fid, type = 'MARR') {
  const ops = [];
  const extra = bareWedding(ev.description) ? '' : String(ev.description || '').trim();
  const join = (...xs) => xs.map(x => String(x || '').trim()).filter((x, i, arr) => x && arr.indexOf(x) === i).join('\n\n');
  const tg = weddingTarget(ev, fid, type);
  let ref;
  if (tg) {
    const data = {};
    if (!tg.ev.date && ev.date) data.date = ev.date;
    if (!tg.ev.place_id && ev.place_id) data.place_id = ev.place_id;
    const notes = join(tg.ev.notes, extra, ev.notes);
    if (notes !== String(tg.ev.notes || '').trim()) data.notes = notes;
    if (Object.keys(data).length) ops.push({ op: 'update', entity: 'events', id: tg.ev.id, data });
    ref = tg.ev.id;
  } else {
    ops.push({ op: 'create', entity: 'events', data: { family_id: fid, type, date: ev.date || '', place_id: ev.place_id || null, description: extra, notes: ev.notes || '', value: ev.value || '', cause: ev.cause || '' } });
    ref = `$${ops.length - 1}`;
  }
  for (const d of [ev, ...partnerDuplicates(ev, fid)]) {
    for (const c of S.citations.event_id.get(d.id) || []) ops.push({ op: 'update', entity: 'citations', id: c.id, data: { event_id: ref } });
    for (const l of S.mediaLinks.event_id.get(d.id) || []) ops.push({ op: 'update', entity: 'media_links', id: l.id, data: { event_id: ref } });
    ops.push({ op: 'delete', entity: 'events', id: d.id });
  }
  return ops;
}

function convertDialog(evId) {
  const ev = S.byId.events.get(evId);
  const p = St.person(ev?.person_id);
  if (!ev || !p) return;
  const place = St.eventPlace(ev);
  const head = `<div class="ck-conv-note"><b>${esc(St.fullName(p))}</b> · ${esc(ev.description)}${ev.date ? ` · ${esc(fmtDate(ev.date))}` : ''}${place ? ` · ${esc(place)}` : ''}</div>`;
  const fams = St.partnerFamilies(p.id).filter(x => x.family);
  if (!fams.length) {
    modal({
      title: t('In Hochzeit umwandeln'), width: 460,
      body: `${head}<p>${esc(t('Für diese Person ist noch kein Partner eingetragen. Bitte zuerst in der Familienansicht den Partner hinzufügen – danach lässt sich der Eintrag umwandeln.'))}</p>`,
      buttons: [{ label: t('Schließen') }, { label: t('Person öffnen'), primary: true, onClick: () => { window.FT.openPerson(p.id); } }],
    });
    return;
  }
  const types = [['MARR', eventType('MARR', 'family').label], ['_NIKAH', eventType('_NIKAH', 'family').label]];
  const nik = NIKAH.test(ev.description || '');
  const radio = (name, value, checked, label) => `<label><input type="radio" name="${name}" value="${esc(value)}"${checked ? ' checked' : ''}><span>${esc(label)}</span></label>`;
  const m = modal({
    title: t('In Hochzeit umwandeln'), width: 500,
    body: `${head}
      ${fams.length > 1 ? `<div class="field"><span>${esc(t('Mit wem?'))}</span><div class="ck-conv-opts">${fams.map((x, i) => radio('cv-fam', x.family.id, i === 0, x.partner ? St.fullName(x.partner) : t('Partner unbekannt'))).join('')}</div></div>`
    : `<p class="small">${esc(t('Partner: {name}', { name: fams[0].partner ? St.fullName(fams[0].partner) : t('Partner unbekannt') }))}</p>`}
      <div class="field"><span>${esc(t('Eintragen als'))}</span><div class="ck-conv-opts">${types.map(([v, l]) => radio('cv-type', v, nik ? v === '_NIKAH' : v === 'MARR', l)).join('')}</div></div>
      <div class="small muted" data-info aria-live="polite"></div>`,
    buttons: [
      { label: t('Abbrechen') },
      {
        label: t('Umwandeln'), primary: true,
        onClick: async ({ body, close }) => {
          const fid = $('input[name="cv-fam"]:checked', body)?.value || fams[0].family.id;
          const type = $('input[name="cv-type"]:checked', body)?.value || 'MARR';
          if (!St.can('editFamily', fid)) {
            close();
            await openSuggest({
              personId: p.id, familyId: fid, field: type === '_NIKAH' ? '_NIKAH.date' : 'MARR.date', proposed: ev.date ? fmtDate(ev.date) : '',
              message: t('Bitte als Hochzeit der Familie eintragen – bisher steht sie als sonstiges Ereignis bei der Person.'),
            });
            return;
          }
          await St.batch(weddingConvertOps(ev, fid, type));
          toast(t('In Hochzeit umgewandelt.'), 'ok');
        },
      },
    ],
  });
  const info = () => {
    const fid = $('input[name="cv-fam"]:checked', m.body)?.value || fams[0].family.id;
    const type = $('input[name="cv-type"]:checked', m.body)?.value || 'MARR';
    const lines = [];
    const allowed = St.can('editFamily', fid);
    if (!allowed) lines.push(t('Die Hochzeit dieser Familie kannst du nicht selbst eintragen – du kannst sie dem Administrator vorschlagen.'));
    else {
      const tg = weddingTarget(ev, fid, type);
      // Gleichdatierte Hochzeit/Nikah vorhanden: dorthin wird zusammengeführt – deren Art vorwählen, die andere sperren
      for (const r of m.body.querySelectorAll('input[name="cv-type"]')) {
        r.disabled = !!tg?.same && r.value !== tg.ev.type;
        if (tg?.same && r.value === tg.ev.type) r.checked = true;
      }
      const other = !tg && St.familyEventsOf(fid).find(e => e.type === type && e.date);
      if (tg?.same) lines.push(t('Die Familie hat bereits „{event}“ am {date} – der Eintrag wird dort zusammengeführt.', { event: St.eventLabel(tg.ev), date: fmtDate(tg.ev.date) }));
      else if (tg) lines.push(t('Die vorhandene „{event}“ ohne Datum wird ergänzt.', { event: St.eventLabel(tg.ev) }));
      else if (other) lines.push(t('Die Familie hat schon „{event}“ am {date}. Es wird ein weiteres Ereignis angelegt.', { event: St.eventLabel(other), date: fmtDate(other.date) }));
      const f = St.family(fid);
      const partner = St.person(f?.man_id === p.id ? f?.woman_id : f?.man_id);
      if (partner && partnerDuplicates(ev, fid).length) lines.push(t('Der gleiche Eintrag bei {name} wird ebenfalls entfernt.', { name: St.fullName(partner) }));
      lines.push(t('Datum, Ort und Notiz werden übernommen, der Eintrag bei der Person wird entfernt.'));
    }
    $('[data-info]', m.body).innerHTML = lines.map(x => `<p style="margin:0 0 6px">${esc(x)}</p>`).join('');
    const btn = $('.modal-foot .primary', m.el);
    if (btn) btn.textContent = allowed ? t('Umwandeln') : t('Vorschlag senden');
  };
  m.body.addEventListener('change', info);
  info();
}

// Offene Forschungsfrage → vorgewähltes Feld im Vorschlag („Weißt du es?“)
const QUESTION_FIELD = { birthdate: 'BIRT.date', birthplace: 'BIRT.place', death: 'DEAT.date', marriage: 'MARR.date' };

/** Wer die Person nicht bearbeiten darf, kann das Fehlende als Ergänzung senden. */
function researchActs(x) {
  if (St.can('edit', x.p.id) || !canSuggest({ personId: x.p.id })) return '';
  return `<div class="ck-acts" style="flex-basis:100%"><button type="button" class="btn small" data-rsuggest="${esc(x.p.id)}">${esc(t('Ergänzung senden'))}</button></div>`;
}

function suggestFromQuestions(pid) {
  const p = St.person(pid);
  if (!p) return;
  const qs = questionsFor(p);
  const q = qs.find(x => QUESTION_FIELD[x.key] && (x.key !== 'marriage' || canSuggest({ personId: pid, familyId: x.fid })));
  return openSuggest({
    personId: pid, familyId: q?.key === 'marriage' ? q.fid : null, field: q ? QUESTION_FIELD[q.key] : '',
    question: qs.map(x => x.text).join(' · '),
  });
}

/** „Korrektur senden“ zu einem Befund: Dialog mit dem Befund als Anlass (bei der Hochzeit mit vorgewähltem Feld). */
function suggestFromFinding(f) {
  if (!f) return;
  const question = plainText(f.msg);
  const ev = f.conv ? S.byId.events.get(f.conv) : null;
  if (ev) {
    const fams = St.partnerFamilies(f.pid).filter(x => x.family);
    return openSuggest({
      personId: f.pid, familyId: fams.length === 1 ? fams[0].family.id : null,
      field: fams.length ? (NIKAH.test(ev.description || '') ? '_NIKAH.date' : 'MARR.date') : '',
      proposed: ev.date ? fmtDate(ev.date) : '', question,
      message: t('Bitte als Hochzeit der Familie eintragen – bisher steht sie als sonstiges Ereignis bei der Person.'),
    });
  }
  // Befund zu einem Datum (Geburt, Tod, Hochzeit, Nikah): passendes Feld vorauswählen
  const dev = f.ev ? S.byId.events.get(f.ev) : null;
  const field = dev && `${dev.type}.date`;
  if (dev && ['BIRT.date', 'DEAT.date'].includes(field) && dev.person_id) return openSuggest({ personId: dev.person_id, field, current: fmtDate(dev.date || ''), question });
  if (dev && ['MARR.date', '_NIKAH.date'].includes(field) && dev.family_id) return openSuggest({ personId: f.pid, familyId: dev.family_id, field, current: fmtDate(dev.date || ''), question });
  return openSuggest({ personId: f.pid, question });
}

// ---------- Darstellung ----------

function personCell(p) {
  if (!p) return '<span class="muted">—</span>';
  return `<span class="ck-who">${avatar(p, 28)}<span class="ck-who-text"><b class="${genderClass(p)}">${esc(St.fullName(p))}</b><small>${esc(St.lifespan(p) || t('keine Lebensdaten'))}</small></span></span>`;
}

function plausHtml(F) {
  const counts = { error: 0, warn: 0, info: 0 };
  for (const f of F) counts[f.sev]++;
  const cats = new Map();
  for (const f of F) if (ui.sev === 'all' || f.sev === ui.sev) cats.set(f.cat, (cats.get(f.cat) || 0) + 1);
  if (ui.cat && !cats.has(ui.cat)) ui.cat = '';
  const nPersons = S.data.persons.length;
  const sevBtn = (k, label, n) => `<button type="button" data-sev="${k}" class="${ui.sev === k ? 'on' : ''}">${esc(label)}${n != null ? ` <span class="ck-badge ${k !== 'all' ? 'ck-badge-' + k : ''}">${n}</span>` : ''}</button>`;
  return `
    <div class="ck-summary">
      ${['error', 'warn', 'info'].map(k => `<button type="button" class="ck-sum ck-sum-${k}${ui.sev === k ? ' on' : ''}" data-sev="${ui.sev === k ? 'all' : k}">
        <span class="ck-sum-ico">${SEV_ICON[k]}</span><span class="ck-sum-n">${counts[k]}</span><span class="ck-sum-l">${esc(SEV_COUNT[k](counts[k]))}</span></button>`).join('')}
      <div class="ck-sum ck-sum-meta"><span class="ck-sum-n">${nPersons}</span><span class="ck-sum-l">${esc(countWord(tn(nPersons, '{n} Person geprüft', '{n} Personen geprüft', { n: '' })))}</span></div>
    </div>
    <div class="filters ck-filters">
      <div class="seg">${sevBtn('all', t('Alle'), F.length)}${sevBtn('error', SEV_COUNT.error(counts.error), counts.error)}${sevBtn('warn', SEV_COUNT.warn(counts.warn), counts.warn)}${sevBtn('info', SEV_COUNT.info(counts.info), counts.info)}</div>
      <select data-cat aria-label="${esc(t('Kategorie'))}"><option value="">${esc(t('Alle Kategorien'))}</option>${[...cats.entries()].sort((a, b) => compare(t(a[0]), t(b[0]))).map(([c, n]) => `<option value="${esc(c)}"${ui.cat === c ? ' selected' : ''}>${esc(t(c))} (${n})</option>`).join('')}</select>
      <input type="search" data-q placeholder="${esc(t('Person oder Text suchen …'))}" value="${esc(ui.q)}" aria-label="${esc(t('Suchen'))}">
    </div>
    <div class="ck-list" data-list="plaus"></div>`;
}

function filteredFindings(F) {
  // Mehrwortsuche wie die Personensuche: jedes Wort muss vorkommen (ı/i, ş/s … egal)
  const terms = norm(ui.q).split(' ').filter(Boolean);
  return F.filter(f => {
    if (ui.sev !== 'all' && f.sev !== ui.sev) return false;
    if (ui.cat && f.cat !== ui.cat) return false;
    if (terms.length) {
      const p = St.person(f.pid);
      const hay = norm(`${p ? St.fullName(p) : ''} ${plainText(f.msg)} ${t(f.cat)}`);
      if (!terms.every(x => hay.includes(x))) return false;
    }
    return true;
  });
}

/** Befundtext (HTML aus th()) als reiner Text – DOMParser führt nichts aus. */
function plainText(html) {
  if (typeof DOMParser === 'undefined') return String(html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return (new DOMParser().parseFromString(String(html), 'text/html').body.textContent || '').replace(/\s+/g, ' ').trim();
}

/** Knöpfe am Befund: Hochzeit umwandeln (wer die Person bearbeiten darf), sonst „Korrektur senden“. */
function actsHtml(f, p) {
  if (!p) return '';
  if (f.conv && S.byId.events.has(f.conv) && St.can('edit', p.id)) {
    return `<div class="ck-acts"><button type="button" class="btn small primary" data-convert="${esc(f.conv)}">${esc(t('In Hochzeit umwandeln'))}</button></div>`;
  }
  if (!St.can('edit', p.id) && canSuggest({ personId: p.id })) {
    return `<div class="ck-acts"><button type="button" class="btn small" data-suggest="${f.i}">${esc(t('Korrektur senden'))}</button></div>`;
  }
  return '';
}

function plausRows(list, curId) {
  if (!list.length) {
    return `<div class="ck-none">${ui.sev === 'all' && !ui.cat && !ui.q
      ? `<b>${esc(t('Keine Auffälligkeiten gefunden.'))}</b> ${esc(t('Alle Prüfungen ohne Befund.'))}`
      : esc(t('Keine Befunde für diese Auswahl.'))}</div>`;
  }
  const LIMIT = ui.showAll ? Infinity : 400;
  const open = esc(t('Öffnen'));
  return list.slice(0, LIMIT).map(f => {
    const p = St.person(f.pid);
    return `<div class="ck-row ck-${f.sev}${p && p.id === curId ? ' on' : ''}" ${p ? `data-pid="${esc(p.id)}" tabindex="0"` : ''}>
      <span class="ck-sev">${SEV_ICON[f.sev]}<span>${esc(t(SEV[f.sev].label))}</span></span>
      ${p ? personCell(p) : `<span class="ck-who muted">${esc(t('Familie'))}</span>`}
      <div class="ck-msg">${f.msg}<span class="ck-cat">${esc(t(f.cat))}</span>${actsHtml(f, p)}</div>
      ${p ? `<a class="btn small ck-open" href="#/family/${esc(p.id)}" data-open="${esc(p.id)}">${open}</a>` : '<span></span>'}
    </div>`;
  }).join('') + (list.length > LIMIT ? `<div class="ck-more"><button class="btn" data-more>${esc(tn(list.length, '{n} Befund anzeigen', 'Alle {n} Befunde anzeigen'))}</button></div>` : '');
}

/** Prozentangabe in der Schreibweise der Sprache („45 %“, en „45%“, tr „%45“). */
const pctFmt = v => fmtNum(v / 100, { style: 'percent', maximumFractionDigits: 0 });

function researchHtml(R) {
  if (!R.sp) return emptyState(t('Keine Hauptperson'), t('Legen Sie in den Einstellungen eine Hauptperson fest, damit der Forschungsassistent ihre Vorfahren priorisieren kann.'));
  return `
    <div class="ck-research-top">
      <div class="ck-progress panel">
        <h3>${th('Fortschritt der direkten Vorfahren von {person}', { person: personLink(R.sp, { dates: false }) })}</h3>
        <p class="muted small">${esc(tn(R.ancCount, '{n} Vorfahr erfasst', '{n} Vorfahren erfasst'))}</p>
        ${R.progress.map(x => `<div class="ck-prog" title="${esc(x.hint)}">
          <div class="ck-prog-head"><span>${esc(x.label)}</span><b>${pctFmt(x.pct)}</b></div>
          <div class="ck-meter" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${x.pct}" aria-label="${esc(x.label)}"><span style="width:${x.pct}%"></span></div>
          <div class="muted small">${esc(t('{count} von {total}', { count: x.n, total: R.ancCount }))}</div>
        </div>`).join('')}
      </div>
      <div class="ck-gens panel">
        <h3>${esc(t('Ahnen-Vollständigkeit je Generation'))}</h3>
        <table class="ck-gen-table"><thead><tr><th>${esc(t('Generation'))}</th><th class="num">${esc(t('Bekannt'))}</th><th class="num">${esc(t('Möglich'))}</th><th>${esc(t('Anteil'))}</th></tr></thead><tbody>
          ${R.gens.map(g => { const pc = Math.min(100, Math.round(g.n / g.possible * 100)); return `<tr><td>${esc(genName(g.g))}</td><td class="num">${g.n}</td><td class="num">${fmtNum(g.possible)}</td><td><span class="ck-meter small"><span style="width:${pc}%"></span></span> <span class="small muted">${pctFmt(pc)}</span></td></tr>`; }).join('')}
        </tbody></table>
      </div>
    </div>
    <div class="filters ck-filters">
      <div class="seg">
        <button type="button" data-scope="anc" class="${ui.scope === 'anc' ? 'on' : ''}">${esc(t('Hauptperson & Vorfahren'))}</button>
        <button type="button" data-scope="desc" class="${ui.scope === 'desc' ? 'on' : ''}">${esc(t('Nachkommen'))}</button>
        <button type="button" data-scope="all" class="${ui.scope === 'all' ? 'on' : ''}">${esc(t('Alle Personen'))}</button>
      </div>
      <a class="btn small" href="#/reports?type=open&person=${esc(R.sp.id)}">${icon('print', 14)} ${esc(t('Liste zum Ausfüllen drucken'))}</a>
    </div>
    <div class="ck-qchips" data-qchips></div>
    <div class="ck-list" data-list="research"></div>`;
}
/** „1 · Eltern“, „2 · Großeltern“, „3 · Urgroßeltern“ … „6 · 4-fach Urgroßeltern“. */
function genName(g) {
  const urs = g - 2;
  let label;
  if (g === 1) label = t('Eltern');
  else if (g === 2) label = t('Großeltern');
  else if (urs === 1) label = t('Urgroßeltern');
  else if (urs === 2) label = t('Ururgroßeltern');
  else if (urs === 3) label = t('Urururgroßeltern');
  else label = t('{n}-fach Urgroßeltern', { n: greatNth(urs) }); // en: „4th great-grandparents“
  return `${g} · ${label}`;
}

function researchScope(R) {
  if (ui.scope === 'anc') return R.order.filter(x => x.group === 'anc');
  if (ui.scope === 'desc') return R.order.filter(x => x.group === 'desc');
  return R.order;
}

function researchChips(list) {
  const counts = new Map(Object.keys(QUESTIONS).map(k => [k, 0]));
  for (const x of list) for (const k of new Set(x.qs.map(q => q.key))) counts.set(k, counts.get(k) + 1);
  const open = list.filter(x => x.qs.length).length;
  return `<button type="button" class="ck-qchip${!ui.rq ? ' on' : ''}" data-rq="">${esc(t('Alle offenen Fragen'))} <span class="ck-badge">${open}</span></button>`
    + Object.entries(QUESTIONS).map(([k, label]) => `<button type="button" class="ck-qchip${ui.rq === k ? ' on' : ''}" data-rq="${k}"${counts.get(k) ? '' : ' disabled'}>${esc(t(label))} <span class="ck-badge">${counts.get(k)}</span></button>`).join('');
}

function researchRows(list, curId) {
  const rows = list.filter(x => x.qs.length && (!ui.rq || x.qs.some(q => q.key === ui.rq)));
  if (!rows.length) {
    return `<div class="ck-none">${list.length
      ? th('{b}Keine offenen Fragen{eb} in dieser Auswahl – sehr gut!', { b: '<b>', eb: '</b>' })
      : esc(t('Keine Personen in dieser Auswahl.'))}</div>`;
  }
  const LIMIT = ui.showAll ? Infinity : 300;
  let lastGroup = null;
  const GROUPS = { anc: t('Hauptperson & direkte Vorfahren'), desc: t('Nachkommen der Hauptperson'), other: t('Weitere Personen') };
  const open = esc(t('Öffnen'));
  const out = [];
  for (const x of rows.slice(0, LIMIT)) {
    if (x.group !== lastGroup) {
      const n = rows.filter(r => r.group === x.group).length;
      out.push(`<div class="ck-group">${esc(GROUPS[x.group])} <span class="ck-badge">${n}</span></div>`);
      lastGroup = x.group;
    }
    const total = Object.keys(QUESTIONS).length;
    const done = total - new Set(x.qs.map(q => q.key)).size;
    out.push(`<div class="ck-row ck-rrow${x.p.id === curId ? ' on' : ''}" data-pid="${esc(x.p.id)}" tabindex="0">
      <span class="ck-rel">${esc(x.rel || '')}</span>
      ${personCell(x.p)}
      <div class="ck-msg ck-qs">${x.qs.map(q => `<span class="ck-q ck-q-${q.key}${ui.rq === q.key ? ' hl' : ''}">${esc(q.text)}</span>`).join('')}${researchActs(x)}</div>
      <span class="ck-done" title="${esc(t('{done} von {total} Bereichen vollständig', { done, total }))}"><span class="ck-meter small"><span style="width:${Math.round(done / total * 100)}%"></span></span></span>
      <a class="btn small ck-open" href="#/family/${esc(x.p.id)}" data-open="${esc(x.p.id)}">${open}</a>
    </div>`);
  }
  if (rows.length > LIMIT) out.push(`<div class="ck-more"><button class="btn" data-more>${esc(tn(rows.length, '{n} Person anzeigen', 'Alle {n} Personen anzeigen'))}</button></div>`);
  return out.join('');
}

// ---------- Ansicht ----------

export default {
  title: N_('Plausibilität & Forschungsassistent'),
  inspector: true,
  render(el, route) {
    teardown?.();
    teardown = null;
    const q = route?.query?.get('tab');
    const admin = St.can('admin');
    const tab = q === 'research' ? 'research' : q === 'dups' && admin ? 'dups' : 'plaus';
    const root = document.createElement('div');
    root.className = 'page ck-page';
    el.innerHTML = '';
    el.append(root);
    if (!S.data.persons.length) {
      root.innerHTML = emptyState(t('Noch keine Daten'), t('Sobald Personen erfasst sind, werden sie hier geprüft.'));
      return;
    }
    const t0 = performance.now();
    const F = tab === 'plaus' ? runChecks() : null;
    const R = tab === 'research' ? research() : null;
    const D = tab === 'dups' ? dupsHtml() : null;
    const ms = Math.round(performance.now() - t0);
    const TITLES = { plaus: t('Plausibilitätsprüfung'), research: t('Forschungsassistent'), dups: t('Duplikate bereinigen') };
    const SUBS = {
      plaus: () => tn(F.length, '{n} Befund · geprüft in {ms} ms', '{n} Befunde · geprüft in {ms} ms', { ms }),
      research: () => t('Offene Forschungsfragen – die direkten Vorfahren der Hauptperson zuerst'),
      dups: () => `${tn(D.FG.length, '{n} doppelte Familie', '{n} doppelte Familien')} · ${tn(D.PG.length, '{n} ähnlicher Ort', '{n} ähnliche Orte')}`,
    };
    const cur = () => St.currentPerson()?.id;

    root.innerHTML = `
      <div class="page-head ck-head">
        <div><h2>${esc(TITLES[tab])}</h2>
          <p class="muted small">${esc(SUBS[tab]())}</p></div>
        <div class="seg ck-tabs" role="tablist">
          <button type="button" role="tab" aria-selected="${tab === 'plaus'}" class="${tab === 'plaus' ? 'on' : ''}" data-tab="plaus">${esc(t('Plausibilität'))}</button>
          <button type="button" role="tab" aria-selected="${tab === 'research'}" class="${tab === 'research' ? 'on' : ''}" data-tab="research">${esc(t('Forschungsassistent'))}</button>
          ${admin ? `<button type="button" role="tab" aria-selected="${tab === 'dups'}" class="${tab === 'dups' ? 'on' : ''}" data-tab="dups">${esc(t('Duplikate'))}</button>` : ''}
        </div>
      </div>
      <div data-pane>${tab === 'plaus' ? plausHtml(F) : tab === 'research' ? researchHtml(R) : D.html}</div>`;

    const listEl = () => root.querySelector('[data-list]');
    const drawList = () => {
      const l = listEl();
      if (!l || tab === 'dups') return;
      if (tab === 'plaus') l.innerHTML = plausRows(filteredFindings(F), cur());
      else {
        const scoped = researchScope(R);
        const chips = root.querySelector('[data-qchips]');
        if (chips) chips.innerHTML = researchChips(scoped);
        l.innerHTML = researchRows(scoped, cur());
      }
    };
    drawList();

    const select = pid => {
      if (!pid) return;
      St.setCurrent(pid);
      for (const r of root.querySelectorAll('.ck-row.on')) r.classList.remove('on');
      for (const r of root.querySelectorAll(`.ck-row[data-pid="${CSS.escape(pid)}"]`)) r.classList.add('on');
    };

    root.addEventListener('click', e => {
      const t = e.target;
      const tabBtn = t.closest('[data-tab]');
      if (tabBtn) { ui.showAll = false; window.FT.go(`#/check${tabBtn.dataset.tab === 'plaus' ? '' : `?tab=${tabBtn.dataset.tab}`}`); return; }
      const mf = t.closest('[data-merge-fam]');
      if (mf && D) { mergeFamilies(D.FG[+mf.dataset.mergeFam], root.querySelector(`input[name="fkeep-${mf.dataset.mergeFam}"]:checked`)?.value); return; }
      const mp = t.closest('[data-merge-place]');
      if (mp && D) { mergePlaces(D.PG[+mp.dataset.mergePlace], root.querySelector(`input[name="pkeep-${mp.dataset.mergePlace}"]:checked`)?.value); return; }
      const conv = t.closest('[data-convert]');
      if (conv) { convertDialog(conv.dataset.convert); return; }
      const sug = t.closest('[data-suggest]');
      if (sug && F) { suggestFromFinding(F[+sug.dataset.suggest]); return; }
      const rsug = t.closest('[data-rsuggest]');
      if (rsug) { suggestFromQuestions(rsug.dataset.rsuggest); return; }
      const open = t.closest('[data-open]');
      if (open) { e.preventDefault(); window.FT.openPerson(open.dataset.open); return; }
      const plink = t.closest('a[data-pid]');
      if (plink) { e.preventDefault(); window.FT.openPerson(plink.dataset.pid); return; }
      const sevBtn = t.closest('[data-sev]');
      if (sevBtn) {
        ui.sev = sevBtn.dataset.sev; ui.showAll = false;
        root.querySelector('[data-pane]').innerHTML = plausHtml(F);
        drawList();
        return;
      }
      const sc = t.closest('[data-scope]');
      if (sc) {
        ui.scope = sc.dataset.scope; ui.showAll = false;
        for (const b of root.querySelectorAll('[data-scope]')) b.classList.toggle('on', b === sc);
        drawList();
        return;
      }
      const rq = t.closest('[data-rq]');
      if (rq) { ui.rq = rq.dataset.rq; ui.showAll = false; drawList(); return; }
      if (t.closest('[data-more]')) { ui.showAll = true; drawList(); return; }
      const row = t.closest('.ck-row[data-pid]');
      if (row) select(row.dataset.pid);
    });
    root.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const row = e.target.closest('.ck-row[data-pid]');
      if (row && e.target === row) { e.preventDefault(); select(row.dataset.pid); }
    });
    root.addEventListener('change', e => {
      if (e.target.matches('[data-cat]')) { ui.cat = e.target.value; ui.showAll = false; drawList(); }
    });
    root.addEventListener('input', e => {
      if (e.target.matches('[data-q]')) { ui.q = e.target.value; drawList(); }
    });

    const off = St.on('select', pid => {
      for (const r of root.querySelectorAll('.ck-row.on')) if (r.dataset.pid !== pid) r.classList.remove('on');
      for (const r of root.querySelectorAll(`.ck-row[data-pid="${CSS.escape(pid)}"]`)) r.classList.add('on');
    });
    teardown = () => { off(); teardown = null; };
    return teardown;
  },
};
