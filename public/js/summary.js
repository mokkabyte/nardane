// Kurztexte des Änderungsprotokolls in der Sprache der Oberfläche – gemeinsam für Änderungen, Start und Berichte.
import { eventType } from './types.js';
import { ROLE_LABEL, roleName } from './auth.js';
import * as St from './store.js';
import { t, tn, N_, fmtNum, getLang, translate } from './i18n.js';
import { fmtDate } from './dates.js';
import { PROTOKOLL } from './altbestand.js';

export function parseJSON(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'object') return v;
  try { return JSON.parse(v); } catch { return null; }
}

// ---------- Kurztexte des Protokolls ----------
// Die Kurztexte stehen deutsch in der Datenbank (lib/db.mjs summary(), logRaw() in server.mjs/gedcom.mjs) und bleiben so.
// Angezeigt werden sie best-effort übersetzt: bekannte Präfixe „Präfix: Rest“ und Muster; Unbekanntes bleibt unverändert.

/** Präfixe vor dem Doppelpunkt: Bezeichnungen der Datensätze und Aktionen der Benutzerverwaltung. */
const SUMMARY_PREFIX = new Set([
  N_('Person'), N_('Familie'), N_('Kind-Zuordnung'), N_('Ereignis'), N_('Ort'), N_('Weiterer Name'), N_('Medium'),
  N_('Medien-Zuordnung'), N_('Quelle'), N_('Quellenangabe'), N_('To-Do'), N_('Etikett'), N_('Einstellungen'), N_('Benutzer'),
  N_('Administrator angelegt'), N_('Administrator eingerichtet'), N_('Einladung angenommen'), N_('Benutzer gelöscht'),
  N_('Benutzer eingeladen'), N_('Benutzer geändert'), N_('Rolle angelegt'), N_('Rolle geändert'), N_('Rolle gelöscht'),
  N_('Profil angelegt'), N_('Profil geändert'), N_('Profil gelöscht'), N_('Datei endgültig gelöscht'),
  N_('Offline-Datei erstellt'),
]);
/** Listenteile: geänderte Einstellungen bzw. geänderte Felder eines Benutzers. */
const SUMMARY_ITEM = new Set([
  N_('Name des Stammbaums'), N_('Hauptperson'),
  N_('Name'), N_('E-Mail'), N_('Rolle'), N_('Status'), N_('„Das bin ich“'), N_('Startperson'), N_('Profile'), N_('Sprache'),
]);
const itemText = x => (SUMMARY_ITEM.has(x) ? t(x) : x);
const listText = s => s.split(', ').map(itemText).join(', ');
/** Gespeicherter (deutscher) Rollenname → angezeigter Name. */
const roleText = name => {
  const id = Object.keys(ROLE_LABEL).find(k => ROLE_LABEL[k] === name);
  return id ? roleName(id, name) : name;
};
const num = s => fmtNum(+s);

/** Ganze Kurztexte mit festem Aufbau (Regex auf den deutschen Text → übersetzter Satz). */
const SUMMARY_RULES = [
  [/^Sicherung wiederhergestellt$/, () => t('Sicherung wiederhergestellt')],
  [/^GEDCOM-Import: (\d+) Personen, (\d+) Familien$/,
    m => t('GEDCOM-Import: {persons} Personen, {families} Familien', { persons: num(m[1]), families: num(m[2]) })],
  [/^Zugänge nach Zusammenführen umgehängt \((\d+) Verweise?\)$/, m => {
    const n = +m[1];
    return tn(n, 'Zugänge nach Zusammenführen umgehängt ({n} Verweis)', 'Zugänge nach Zusammenführen umgehängt ({n} Verweise)');
  }],
  [/^Zugänge zurückgehängt \((\d+) Verweise?\)$/, m => {
    const n = +m[1];
    return tn(n, 'Zugänge zurückgehängt ({n} Verweis)', 'Zugänge zurückgehängt ({n} Verweise)');
  }],
  [/^Migration: (.+) hatte Bearbeiten- und Nur-Lesen-Freigaben und ist jetzt „Mitwirkender“ \(sieht alles wie bisher, ändert aber nur selbst Angelegtes\) – bitte unter „Benutzer“ Rolle und Profile prüfen\.$/,
    m => t('Migration: {name} hatte Bearbeiten- und Nur-Lesen-Freigaben und ist jetzt „Mitwirkender“ (sieht alles wie bisher, ändert aber nur selbst Angelegtes) – bitte unter „Benutzer“ Rolle und Profile prüfen.', { name: m[1] })],
  [/^Benutzer eingeladen: (.*) \(([^;()]*)(?:; (.*))?\)$/,
    m => `${t('Benutzer eingeladen')}: ${m[1]} (${[roleText(m[2]), m[3]].filter(Boolean).join('; ')})`],
  [/^Benutzer geändert: (.*) \(([^()]*)\)$/, m => `${t('Benutzer geändert')}: ${m[1]} (${listText(m[2])})`],
  [/^Profil gelöscht: (.*) \(bei (\d+) Benutzern? entfernt\)$/, m => {
    const n = +m[2];
    return `${t('Profil gelöscht')}: ${m[1]} (${tn(n, 'bei {n} Benutzer entfernt', 'bei {n} Benutzern entfernt')})`;
  }],
  // Benannte Gruppen des Musters füllen die Platzhalter, {name} unverändert, Zahlen im Format der Sprache
  ...PROTOKOLL.map(([re, texte]) => [re, m => translate({}, getLang(), texte[getLang()],
    Object.fromEntries(Object.entries(m.groups).map(([k, v]) => [k, k === 'name' ? v : num(v)])))]),
];

/**
 * Wessen Ereignis? Person bzw. Paar („Ali & Ayşe“) aus dem geladenen Stammbaum – Namen sind Nutzerdaten (nie übersetzt);
 * für Ausgeblendete liefert der Stammbaum ohnehin nur den Platzhalter. Unbekannt → ''.
 */
function ownerName(row) {
  if (!row) return '';
  try {
    if (row.person_id) { const p = St.person(row.person_id); return p ? St.fullName(p) : ''; }
    if (row.family_id) {
      const f = St.family(row.family_id);
      return f ? [St.person(f.man_id), St.person(f.woman_id)].filter(Boolean).map(p => St.fullName(p)).join(' & ') : '';
    }
  } catch { /* Stammbaum noch nicht geladen */ }
  return '';
}

function translateSummary(s, r) {
  for (const [re, fn] of SUMMARY_RULES) {
    const m = re.exec(s);
    if (m) return fn(m);
  }
  const m = /^([^:]+): ([\s\S]*)$/.exec(s);
  if (!m) return SUMMARY_PREFIX.has(s) ? t(s) : s;
  const [, pre, rest] = m;
  if (!SUMMARY_PREFIX.has(pre)) return s;
  if (r?.entity === 'events') {
    // „Ereignis: BIRT 12.03.1950“ → Ereignistyp übersetzt, Datum in der Schreibweise der Oberfläche
    const e = /^(\S+)(?:\s+([\s\S]*))?$/.exec(rest);
    if (e) {
      const row = parseJSON(r.after) || parseJSON(r.before);
      const label = eventType(e[1], row?.family_id ? 'family' : 'person').label;
      const who = ownerName(row);
      return `${t(pre)}: ${label}${e[2] ? ` ${fmtDate(e[2])}` : ''}${who ? ` · ${who}` : ''}`;
    }
  }
  return `${t(pre)}: ${r?.entity === 'settings' ? listText(rest) : rest}`;
}

/** Kurztext einer Protokollzeile in der Sprache der Oberfläche (Ereignistypen lesbar, bekannte Muster übersetzt). */
export function summaryText(r) {
  const s = String(r?.summary || '');
  if (!s) return '';
  // Beim Rückgängigmachen hängt der Server „ (rückgängig)“ an
  const u = /^([\s\S]*) \(rückgängig\)$/.exec(s);
  return u ? t('{text} (rückgängig)', { text: translateSummary(u[1], r) }) : translateSummary(s, r);
}
