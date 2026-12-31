// Bezeichnungen für eigene Erweiterungen, die selbst Sicherungen anlegen oder ins Änderungsprotokoll schreiben (z. B. ein eigenes
// Import-Skript). Im Normalfall leer. Aufbau je Eintrag: { de, en, tr }.

/** Anlass einer Sicherung (Teil des Dateinamens) → { de, en, tr }. */
export const SICHERUNGEN = {};
/** Bereich im Änderungsprotokoll → Bezeichnung (Eigenname, in allen Sprachen gleich). */
export const BEREICHE = {};
/** Gespeicherte Kurztexte des Änderungsprotokolls: [Muster, { de, en, tr }]. Benannte Gruppen des Musters füllen die Platzhalter. */
export const PROTOKOLL = [];
