// Offene Angaben zu einer Person: gemeinsame Grundlage für Forschungsassistent (check.js), Filter „Fehlende Angaben“
// der Personenliste und den Bericht „Offene Angaben“.
import * as St from './store.js';
import { S } from './store.js';
import { yearOf } from './dates.js';
import { t, N_ } from './i18n.js';

export const QUESTIONS = {
  birthdate: N_('Geburtsdatum fehlt'),
  birthplace: N_('Geburtsort fehlt'),
  death: N_('Sterbedaten fehlen'),
  parents: N_('Eltern fehlen'),
  marriage: N_('Heiratsdatum fehlt'),
  sources: N_('Keine Quellen'),
  photo: N_('Kein Foto'),
};

/** Offene Angaben einer Person: [{ key (siehe QUESTIONS), text, fid? (Familie bei „marriage“) }]. */
export function questionsFor(p) {
  const qs = [];
  const b = St.birthEvent(p);
  if (!b?.date) qs.push({ key: 'birthdate', text: t('Geburtsdatum fehlt') });
  if (!b?.place_id) qs.push({ key: 'birthplace', text: t('Geburtsort fehlt') });
  const d = St.eventsOf(p.id).find(e => e.type === 'DEAT');
  const by = yearOf(b?.date);
  if (d && !d.date) qs.push({ key: 'death', text: t('Sterbedatum fehlt') });
  else if (!St.deathEvent(p)) {
    if (by != null && by < new Date().getFullYear() - 110) qs.push({ key: 'death', text: t('Sterbedaten fehlen (über 110 Jahre)') });
    // Ohne eigenes Geburtsjahr nur geschätzt (über Angehörige) – entsprechend gekennzeichnet
    else if (by == null && !St.lifeStatus(p).living) qs.push({ key: 'death', text: t('Sterbedaten fehlen (vermutlich verstorben)') });
  }
  const { father, mother } = St.parentsOf(p.id);
  if (!father && !mother) qs.push({ key: 'parents', text: t('Eltern unbekannt') });
  else if (!father) qs.push({ key: 'parents', text: t('Vater unbekannt') });
  else if (!mother) qs.push({ key: 'parents', text: t('Mutter unbekannt') });
  for (const { family, partner } of St.partnerFamilies(p.id)) {
    if (!partner || !['married', 'divorced'].includes(family.rel_type)) continue;
    if (!St.marriageEvent(family)?.date) qs.push({ key: 'marriage', text: t('Heiratsdatum mit {partner} fehlt', { partner: St.fullName(partner) }), fid: family.id });
  }
  const cites = (S.citations.person_id.get(p.id) || []).length
    + St.eventsOf(p.id).reduce((s, ev) => s + (S.citations.event_id.get(ev.id) || []).length, 0);
  if (!cites) qs.push({ key: 'sources', text: t('Keine Quellen') });
  if (!St.photoOf(p)) qs.push({ key: 'photo', text: t('Kein Foto') });
  return qs;
}
