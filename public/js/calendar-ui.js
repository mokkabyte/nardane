// „In den Kalender übernehmen“ (Einstellungen, Bericht „Geburtstage & Jahrestage“): Geburtstage und Hochzeitstage als
// .ics-Datei herunterladen. Den Inhalt bestimmt allein der Server (GET /api/calendar.ics, nur der eigene Ausschnitt).
import * as St from './store.js';
import { S } from './store.js';
import { esc, icon, modal } from './ui.js';
import { t, tn, getLang, fmtNum } from './i18n.js';

export async function calendarDialog() {
  // Vorher zählen: zeigt, wie viele Termine kommen, und meldet Funkloch oder abgelaufene Sitzung hier statt in der Datei
  const n = await St.api('GET', '/api/calendar');
  const choice = (scope, label, count, primary) => `<a class="btn big${primary ? ' primary' : ''}" href="/api/calendar.ics?scope=${scope}&lang=${getLang()}" download data-scope="${scope}">${icon('download', 16)} ${esc(label)} · ${esc(tn(count, '{n} Termin', '{n} Termine', { n: fmtNum(count) }))}</a>`;
  const body = n.all ? `
    <p>${esc(t('Lade Geburtstage und Hochzeitstage als Kalenderdatei herunter, öffne die Datei und übernimm die Termine in deinen Kalender. Sie wiederholen sich jedes Jahr.'))}</p>
    <div class="cal-choices">${n.near ? choice('near', t('Nahe Familie'), n.near, true) : ''}${choice('all', t('Alle Personen'), n.all, !n.near)}</div>
    ${n.near ? `<p class="muted small">${esc(t('Nahe Familie: Urgroßeltern bis Urenkel, Geschwister, Onkel, Tanten, Nichten und Neffen samt Partnern sowie die Schwiegerfamilie.'))}</p>` : ''}
    <p class="muted small"><b>${esc(t('Ändert sich später etwas im Stammbaum, lade die Datei bitte noch einmal herunter.'))}</b></p>
    <p class="muted small">${esc(S.data.persons.some(p => p.is_private)
    ? t('Als privat markierte Personen fehlen. Namen und Daten liegen danach in deinem Kalender, bei Google oder Apple also auch auf deren Servern.')
    : t('Namen und Daten liegen danach in deinem Kalender, bei Google oder Apple also auch auf deren Servern.'))}</p>`
    : `<p>${esc(t('Es gibt noch keine Geburtstage oder Hochzeitstage mit vollständigem Datum.'))}</p>`;
  modal({ title: t('In den Kalender übernehmen'), body, width: 440, buttons: [{ label: t('Schließen') }] });
}
