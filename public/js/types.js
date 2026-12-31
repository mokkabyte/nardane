// Ereignis-, Fakten- und Namenstypen (GEDCOM-Tags) – gemeinsam für Browser und Server.
// Bezeichnungen sind deutsch und mit N_() markiert; übersetzt wird beim Anzeigen (eventType(), eventTypes(), typeLabel()).
import { t, N_ } from './i18n.js';

// scope: 'person' | 'family'; fact: true = Wert steht im Vordergrund (z. B. Beruf).
// icon: Textsymbole (keine Farb-Emoji, damit überall die Akzentfarbe gilt); \uFE0E erzwingt bei emoji-fähigen Zeichen die Textdarstellung.
export const EVENT_TYPES = [
  { tag: 'BIRT', label: N_('Geburt'), scope: 'person', icon: '✱', symbol: '*' },
  { tag: 'CHR', label: N_('Taufe'), scope: 'person', icon: '≈', symbol: '~' },
  { tag: 'BAPM', label: N_('Taufe (Erwachsene)'), scope: 'person', icon: '≈' },
  { tag: '_NAMING', label: N_('Namensgebung'), scope: 'person', icon: '✎' },
  { tag: 'CIRC', label: N_('Beschneidung (Sünnet)'), scope: 'person', icon: '◇' },
  { tag: 'CONF', label: N_('Konfirmation'), scope: 'person', icon: '◇' },
  { tag: 'FCOM', label: N_('Erstkommunion'), scope: 'person', icon: '◇' },
  { tag: 'BARM', label: N_('Bar Mitzwa'), scope: 'person', icon: '◇' },
  { tag: 'GRAD', label: N_('Schulabschluss'), scope: 'person', icon: '◈' },
  { tag: 'EDUC', label: N_('Ausbildung'), scope: 'person', icon: '◈', fact: true },
  { tag: 'OCCU', label: N_('Beruf'), scope: 'person', icon: '⚒\uFE0E', fact: true },
  { tag: 'RESI', label: N_('Wohnort'), scope: 'person', icon: '⌂' },
  { tag: '_MILT', label: N_('Militärdienst'), scope: 'person', icon: '⚑' },
  { tag: 'EMIG', label: N_('Auswanderung'), scope: 'person', icon: '↗\uFE0E' },
  { tag: 'IMMI', label: N_('Einwanderung'), scope: 'person', icon: '↘\uFE0E' },
  { tag: 'NATU', label: N_('Einbürgerung'), scope: 'person', icon: '⚐' },
  { tag: '_HAJJ', label: N_('Pilgerfahrt (Hadsch)'), scope: 'person', icon: '▣' },
  { tag: 'RETI', label: N_('Ruhestand'), scope: 'person', icon: '☼' },
  { tag: 'CENS', label: N_('Volkszählung'), scope: 'person', icon: '#' },
  { tag: 'ADOP', label: N_('Adoption'), scope: 'person', icon: '⇄' },
  { tag: 'WILL', label: N_('Testament'), scope: 'person', icon: '✉\uFE0E' },
  { tag: 'PROB', label: N_('Testamentseröffnung'), scope: 'person', icon: '✉\uFE0E' },
  // Tod: neutrales Gedenk-Symbol (Blume) statt lateinischem Kreuz – passt für alle Religionen; symbol † bleibt für Lebensdaten
  { tag: 'DEAT', label: N_('Tod'), scope: 'person', icon: '⚘', symbol: '†' },
  { tag: 'BURI', label: N_('Beerdigung'), scope: 'person', icon: '⚰\uFE0E', symbol: '▭' },
  { tag: 'CREM', label: N_('Einäscherung'), scope: 'person', icon: '⚱\uFE0E' },
  { tag: 'RELI', label: N_('Religion'), scope: 'person', icon: '☪\uFE0E', fact: true },
  { tag: 'NATI', label: N_('Herkunft / Nationalität'), scope: 'person', icon: '⚐', fact: true },
  // i18n: eigener Übersetzungsschlüssel, wo das deutsche Wort mehrdeutig ist (Ehrentitel ≠ Titel eines Fotos)
  { tag: 'TITL', label: N_('Titel'), i18n: N_('Titel||Ehrentitel'), scope: 'person', icon: '♔', fact: true },
  { tag: 'DSCR', label: N_('Beschreibung'), i18n: N_('Beschreibung||Aussehen'), scope: 'person', icon: '✎', fact: true },
  { tag: 'EYES', label: N_('Augenfarbe'), scope: 'person', icon: '◉', fact: true },
  { tag: 'HEIG', label: N_('Körpergröße'), scope: 'person', icon: '↕\uFE0E', fact: true },
  { tag: 'HAIR', label: N_('Haarfarbe'), scope: 'person', icon: '∿', fact: true },
  { tag: 'CAST', label: N_('Stamm / Kaste'), scope: 'person', icon: '⚐', fact: true },
  { tag: 'SSN', label: N_('Kennnummer'), scope: 'person', icon: '#', fact: true },
  { tag: 'EVEN', label: N_('Sonstiges Ereignis'), scope: 'person', icon: '•' },
  { tag: 'FACT', label: N_('Sonstiger Fakt'), scope: 'person', icon: '•', fact: true },

  { tag: 'ENGA', label: N_('Verlobung'), scope: 'family', icon: '◌' },
  { tag: 'MARB', label: N_('Aufgebot'), scope: 'family', icon: '✉\uFE0E' },
  { tag: 'MARC', label: N_('Ehevertrag'), scope: 'family', icon: '✉\uFE0E' },
  { tag: '_NIKAH', label: N_('Religiöse Trauung (Nikah)'), scope: 'family', icon: '☪\uFE0E' },
  { tag: 'MARR', label: N_('Hochzeit'), scope: 'family', icon: '⚭', symbol: '⚭' },
  { tag: 'MARL', label: N_('Heiratslizenz'), scope: 'family', icon: '✉\uFE0E' },
  { tag: 'RESI', label: N_('Gemeinsamer Wohnort'), scope: 'family', icon: '⌂' },
  { tag: 'DIVF', label: N_('Scheidungsantrag'), scope: 'family', icon: '⚮' },
  { tag: 'DIV', label: N_('Scheidung'), scope: 'family', icon: '⚮', symbol: '⚮' },
  { tag: 'ANUL', label: N_('Annullierung'), scope: 'family', icon: '⚮' },
  { tag: 'EVEN', label: N_('Sonstiges Ereignis'), scope: 'family', icon: '•' },
];

/** Typ eines Ereignisses; label ist bereits in die Sprache der Oberfläche übersetzt. */
export function eventType(tag, scope = 'person') {
  const ty = EVENT_TYPES.find(x => x.tag === tag && x.scope === scope)
    || EVENT_TYPES.find(x => x.tag === tag)
    || { tag, label: tag, scope, icon: '•' };
  return { ...ty, label: t(ty.i18n || ty.label) };
}

export const PERSON_EVENT_TAGS = new Set(EVENT_TYPES.filter(x => x.scope === 'person').map(x => x.tag));
export const FAMILY_EVENT_TAGS = new Set(EVENT_TYPES.filter(x => x.scope === 'family').map(x => x.tag));

export const NAME_TYPES = [
  { type: 'birth', label: N_('Geburtsname') },
  { type: 'maiden', label: N_('Mädchenname') },
  { type: 'married', label: N_('Ehename') },
  { type: 'nick', label: N_('Spitzname') },
  { type: 'aka', label: N_('Auch bekannt als') },
  { type: 'religious', label: N_('Religiöser Name') },
  { type: 'formal', label: N_('Offizieller Name') },
  { type: 'variation', label: N_('Schreibvariante') },
  { type: 'adoptive', label: N_('Adoptivname') },
  { type: 'title', label: N_('Titel'), i18n: N_('Titel||Ehrentitel') },
  { type: 'other', label: N_('Sonstiger Name') },
];

export const FAMILY_REL_TYPES = [
  { type: 'married', label: N_('Verheiratet') },
  { type: 'partner', label: N_('Partnerschaft') },
  { type: 'engaged', label: N_('Verlobt') },
  { type: 'divorced', label: N_('Geschieden') },
  { type: 'unknown', label: N_('Unbekannt') },
];

export const CHILD_REL_TYPES = [
  { type: 'natural', label: N_('Leiblich') },
  { type: 'adopted', label: N_('Adoptiert') },
  { type: 'foster', label: N_('Pflegekind') },
  { type: 'step', label: N_('Stiefkind') },
  { type: 'unknown', label: N_('Unbekannt') },
];

export const GENDERS = { M: N_('männlich'), F: N_('weiblich'), U: N_('unbekannt') };

/** Ereignistypen eines Bereichs mit übersetzter Bezeichnung (für Auswahllisten). */
export const eventTypes = scope => EVENT_TYPES.filter(x => !scope || x.scope === scope).map(x => ({ ...x, label: t(x.i18n || x.label) }));
/** Übersetzte Bezeichnung aus NAME_TYPES, FAMILY_REL_TYPES oder CHILD_REL_TYPES. */
export const typeLabel = (list, type) => { const x = list.find(y => y.type === type); return x ? t(x.i18n || x.label) : (type || ''); };
export const genderLabel = g => t(GENDERS[g] || GENDERS.U);
