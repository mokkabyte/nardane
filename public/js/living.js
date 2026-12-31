// Wer gilt als lebend? Die vorsichtige Regel des Servers (lib/scope.mjs: Export, Kalender, Profile „Lebende ausblenden“),
// ohne DOM und ohne Store – der Bericht „Offene Angaben“ blendet Lebende nach genau derselben Regel aus. Für Anzeigen und
// Statistik schätzt der Browser dagegen mit St.isLiving() die wahrscheinliche Antwort.
import { parseDate } from './dates.js';

const BIRTH = new Set(['BIRT', 'CHR', 'BAPM']);
const DEATH = new Set(['DEAT', 'BURI', 'CREM']);
const LIVING_YEARS = 110;

/** Spätestmögliches Jahr eines Datumstextes (für „geboren spätestens …“), null = unbekannt. */
function latestYear(str) {
  const p = parseDate(str);
  if (!p || p.q === 'text') return null;
  if (p.q === 'bet') return p.b.y;
  if (p.q === 'aft') return null; // „nach 1900“ begrenzt nichts nach oben
  if (p.q === 'abt' || p.q === 'est' || p.q === 'cal') return p.a.y + 5;
  return p.a.y; // exakt, vor, bis, von … (Beginn)
}

/**
 * Lebend = kein Tod/Begräbnis und Geburt nach (jetzt − 110 Jahre). Ohne Geburtsjahr wird über eigene Ereignisse,
 * Hochzeiten und Geburten der Kinder abgeschätzt; ganz ohne Daten gilt die Person als lebend (vorsichtig).
 * Gibt Set der lebenden Personen aus `ids` zurück.
 */
export function livingSet(ids, data, { now } = {}) {
  const nowY = now instanceof Date ? now.getFullYear() : Number.isFinite(now) ? now : new Date().getFullYear();
  const cutoff = nowY - LIVING_YEARS;
  const want = new Set(ids);
  const dead = new Set(), birthUB = new Map(), otherUB = new Map();
  const min = (m, k, v) => { if (v != null && want.has(k) && (!m.has(k) || v < m.get(k))) m.set(k, v); };
  const fam = new Map((data.families || []).map(f => [f.id, f]));
  const famEvents = new Map();
  for (const ev of data.events || []) {
    if (ev.person_id && want.has(ev.person_id)) {
      if (DEATH.has(ev.type)) dead.add(ev.person_id);
      else if (BIRTH.has(ev.type)) min(birthUB, ev.person_id, latestYear(ev.date));
      else min(otherUB, ev.person_id, latestYear(ev.date));
    }
    if (ev.family_id) {
      const y = latestYear(ev.date);
      if (y != null) famEvents.set(ev.family_id, Math.min(famEvents.get(ev.family_id) ?? Infinity, y));
    }
  }
  for (const [fid, y] of famEvents) {
    const f = fam.get(fid);
    if (f) for (const p of [f.man_id, f.woman_id]) if (p) min(otherUB, p, y - 14);
  }
  // Geburten der Kinder (Geburt der Eltern spätestens 14 Jahre vorher)
  const childBirth = new Map();
  for (const ev of data.events || []) {
    if (ev.person_id && BIRTH.has(ev.type)) {
      const y = latestYear(ev.date);
      if (y != null) childBirth.set(ev.person_id, Math.min(childBirth.get(ev.person_id) ?? Infinity, y));
    }
  }
  for (const c of data.children || []) {
    const y = childBirth.get(c.child_id);
    const f = fam.get(c.family_id);
    if (y != null && f) for (const p of [f.man_id, f.woman_id]) if (p) min(otherUB, p, y - 14);
  }
  const living = new Set();
  for (const id of want) {
    if (dead.has(id)) continue;
    const ub = birthUB.has(id) ? birthUB.get(id) : otherUB.get(id);
    if (ub == null || ub > cutoff) living.add(id);
  }
  return living;
}
