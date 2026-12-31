// Name und Kennung der App – die einzige Stelle dafür (Oberfläche, Server, E-Mails, Berichte, Offline-Datei).
// Ohne Abhängigkeiten, damit Browser und Server dieselbe Datei laden.

/** Name, wie er überall erscheint. */
export const NAME = 'Nardane';
/** Kurzname unter dem App-Symbol. */
export const KURZNAME = 'Nardane';
/** Kennung in Kleinbuchstaben: Namen der Sicherungen und Exportdateien, Dateiformat, Name des Containers. */
export const KENNUNG = 'nardane';
/** Kennungen, deren Sicherungen und Exportdateien gelesen werden. */
export const KENNUNGEN = [KENNUNG];
/** Leitspruch unter dem Namen auf der Anmeldeseite, je Sprache (null = keiner). */
export const SLOGAN = { de: 'Aus einem werden tausend.', en: 'One becomes a thousand.', tr: 'Birden bin olur.' }; // i18n-ignore
/** Sprache, wenn der Browser keine der drei wünscht; zugleich die des Server-Protokolls. */
export const SPRACHE = 'en';
/** Zeitzone für Nachtsicherung und Familienbrief, solange die Umgebungsvariable TZ nichts anderes sagt. */
export const ZEITZONE = 'UTC';
/** Adresse des Quelltexts ('' = kein Hinweis). Wer eine geänderte Fassung im Netz anbietet, trägt hier seine eigene ein (AGPL § 13). */
export const QUELLTEXT = 'https://github.com/mokkabyte/nardane';

/** %NAME%, %KURZNAME% und %SPRACHE% in index.html und manifest.webmanifest einsetzen. */
export const mitName = s => s.replaceAll('%NAME%', NAME).replaceAll('%KURZNAME%', KURZNAME).replaceAll('%SPRACHE%', SPRACHE);
