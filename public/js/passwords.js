// Passwort-Regeln – gemeinsam für Server (lib/auth.mjs) und Browser (auth.js), damit beide dasselbe sagen.
// Bewusst schlicht: Länge + keine bekannten/erratbaren Passwörter statt Sonderzeichen-Pflicht.
// Meldungen: deutscher Text = Übersetzungsschlüssel. passwordIssue() liefert { key, params } (Server: httpError(400, key, params)),
// passwordProblem() den fertigen Text in der Sprache der Oberfläche (auf dem Server: deutsch).
import { t, N_ } from './i18n.js';

export const MIN_PW = 8;
export const MIN_PW_ADMIN = 10;
export const MAX_PW = 256;

// Häufige Passwörter (deutsch, englisch, türkisch) – verglichen ohne Groß-/Kleinschreibung und ohne Ziffern/Zeichen am Rand
// i18n-ignore (Sperrliste, keine Oberfläche)
const COMMON = `
passwort password passwd kennwort geheim geheimnis zugang login anmelden admin administrator root user benutzer test testtest
hallo hallihallo servus moin guten morgen willkommen welcome letmein iloveyou ichliebedich liebe love lovely schatz schatzi
mausi maus hase hasi schnecke engel engelchen prinzessin princess prinz sonne sonnenschein sunshine sommer winter herbst
fruehling frühling januar februar maerz märz april juni juli august september oktober november dezember montag freitag
fussball fußball football soccer baseball basketball handball tennis bayern bayernmuenchen dortmund borussia schalke schalke04
werder hamburg hsv berlin muenchen münchen koeln köln frankfurt stuttgart deutschland germany europa familie family stammbaum
mama papa mutter vater oma opa kinder tochter sohn bruder schwester baby babygirl babyboy katze hund pferd tiger loewe löwe
dragon drache monkey affe shadow master meister killer superman batman spiderman pokemon starwars matrix ninja pirate
computer internet google facebook instagram whatsapp iphone samsung apple microsoft windows linux qwerty qwertz azerty
abc abcd abcdef abc123 asdf asdfgh asdfghjkl yxcvbnm zxcvbnm trustno1 freedom freiheit secret access hello hello123 whatever
michael thomas andreas stefan christian daniel alexander markus martin peter sabine andrea nicole julia anna maria lisa laura
jessica jennifer charlie george jordan hunter ranger buster tigger soccer1 purple orange yellow schwarz weiss blau rot gruen
sifre şifre parola parolam gizli sifrem merhaba selam askim aşkım canim canım sevgilim seviyorum seniseviyorum annem babam
aile ailem kardesim atatürk ataturk türkei tuerkei galatasaray fenerbahce fenerbahçe besiktas beşiktaş trabzonspor istanbul ankara izmir turkiye türkiye turkey
allah bismillah elhamdulillah mashallah masallah maşallah insallah inşallah subhanallah allahuakbar muhammed mehmet ahmet
mustafa fatma ayse ayşe zeynep emine hatice yusuf ibrahim ali veli
`.trim().split(/\s+/);
const BANNED = new Set(COMMON.map(s => s.normalize('NFC')));

// Tastatur- und Zahlenfolgen (vorwärts und rückwärts) – i18n-ignore (keine Oberfläche)
const SEQ = ['abcdefghijklmnopqrstuvwxyz', '01234567890123456789', 'qwertzuiopü', 'asdfghjklöä', 'yxcvbnm', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', '1qaz2wsx3edc', 'qayxswedcvfr',
  '1q2w3e4r5t6z7u8i9o0p', '1q2w3e4r5t6y7u8i9o0p'];
const SEQS = [...SEQ, ...SEQ.map(s => [...s].reverse().join(''))];

const low = s => String(s ?? '').normalize('NFC').toLowerCase();
/** Buchstabenkern ohne Ziffern/Zeichen am Rand: „Sommer2026!“ → „sommer“ */
const core = s => s.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
/** Ziffernkern ohne Buchstaben/Zeichen am Rand: „12345678a“ → „12345678“ */
const digits = s => s.replace(/^\D+|\D+$/g, '');

const MSG = {
  short: N_('Das Passwort muss mindestens {n} Zeichen lang sein.'),
  long: N_('Das Passwort ist zu lang (max. {n} Zeichen).'),
  admin: N_('Für Administratoren muss das Passwort mindestens {n} Zeichen lang sein.'),
  easy: N_('Dieses Passwort ist zu leicht zu erraten – bitte ein anderes wählen (z. B. drei, vier zufällige Wörter).'),
  personal: N_('Das Passwort darf nicht deine E-Mail-Adresse oder deinen Namen enthalten.'),
};

/**
 * Was ist an diesem Passwort auszusetzen? → { key, params } (key = deutsche Meldung, Platzhalter {n}) oder null (in Ordnung).
 * ctx = { email, name, admin, min } – E-Mail-Adresse und Name dürfen nicht enthalten sein, Admins brauchen 10 Zeichen;
 * min = andere Mindestlänge (Offline-Datei).
 */
export function passwordIssue(pw, { email = '', name = '', admin = false, min = MIN_PW } = {}) {
  const issue = (key, params) => ({ key, params });
  if (typeof pw !== 'string' || pw.length < min) return issue(MSG.short, { n: min });
  if (pw.length > MAX_PW) return issue(MSG.long, { n: MAX_PW });
  if (admin && pw.length < MIN_PW_ADMIN) return issue(MSG.admin, { n: MIN_PW_ADMIN });
  const l = low(pw), c = core(l);
  const easy = issue(MSG.easy);
  if (new Set(l).size < 4) return easy;
  if (/^(.{1,4})\1+$/u.test(l) || /^\d+$/.test(l) && l.length < 12) return easy;
  if (BANNED.has(l) || (c.length >= 3 && BANNED.has(c))) return easy;
  if (SEQS.some(s => s.includes(l) || (c.length >= 4 && s.includes(c) && c.length >= l.length - 4))) return easy;
  // Zahlenfolge mit höchstens zwei anderen Zeichen davor/dahinter („12345678a“); mehr davon lässt gute Passwörter mit Jahreszahl zu
  const d = digits(l);
  if (d.length >= 6 && d.length >= l.length - 2 && SEQS.some(s => s.includes(d))) return easy;
  const mail = low(email).trim();
  const local = mail.split('@')[0] || '';
  const parts = [mail, local, ...low(name).split(/[\s.,_+-]+/)].filter(x => x && x.length >= 4);
  if (parts.some(x => l.includes(x))) return issue(MSG.personal);
  return null;
}

/**
 * Was ist an diesem Passwort auszusetzen? → Meldung oder '' (in Ordnung).
 * Im Browser in der Sprache der Oberfläche, auf dem Server deutsch (dort übersetzt send() über passwordIssue()).
 */
export function passwordProblem(pw, ctx) {
  const i = passwordIssue(pw, ctx);
  return i ? t(i.key, i.params) : '';
}
