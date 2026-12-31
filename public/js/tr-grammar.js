// i18n-ignore-file – türkische Endungen (Vokalharmonie, Konsonantenverhärtung, Puffer-Laute) für Namen, Orte und Jahre.
// Eigennamen und Zahlen bekommen die Endung mit Apostroph („Ankara'da“, „Berlin'de“, „1953'te“), Gattungswörter ohne
// („amcası“, „teyzesi“). Nicht-türkische Namen werden nach ihrem geschriebenen letzten Vokal behandelt (gute Näherung).

const VOWELS = 'aeıioöuüâîûAEIİOÖUÜÂÎÛäÄ';
const BACK = new Set('aıouâûAIOUÂÛ');
const VOICELESS = new Set('fstkçşhpFSTKÇŞHP');
// Lesart von Zahlen: letztes gesprochenes Wort bestimmt die Endung (1940 → „kırk“, 1953 → „üç“, 2000 → „bin“)
const UNITS = ['', 'bir', 'iki', 'üç', 'dört', 'beş', 'altı', 'yedi', 'sekiz', 'dokuz'];
const TENS = ['', 'on', 'yirmi', 'otuz', 'kırk', 'elli', 'altmış', 'yetmiş', 'seksen', 'doksan'];

/** Wort, nach dem sich die Endung richtet (bei Zahlen das letzte gesprochene Zahlwort). */
function spoken(word) {
  const s = String(word ?? '').trim().slice(-200); // nur das Ende zählt; sehr lange Texte brächten die Muster ins Stocken
  const m = s.match(/(\d+)\D*$/);
  if (m && /\d$/.test(s)) {
    const n = +m[1];
    if (n === 0) return 'sıfır';
    if (n % 10) return UNITS[n % 10];
    if (n % 100) return TENS[(n % 100) / 10];
    if (n % 1000) return 'yüz';
    if (n % 1e6) return 'bin';
    return 'milyon';
  }
  // Abkürzungen/Klammern am Ende ignorieren: „Bremen (HB)“ → „Bremen“
  return s.replace(/\s*\([^)]*\)\s*$/, '');
}

function lastVowel(w) {
  for (let i = w.length - 1; i >= 0; i--) if (VOWELS.includes(w[i])) return w[i] === 'ä' || w[i] === 'Ä' ? 'e' : w[i];
  return 'e';
}
const endsVowel = w => VOWELS.includes(w.slice(-1));
const endsVoiceless = w => VOICELESS.has(w.slice(-1));

/** 2-fach-Harmonie (e/a) und 4-fach (i/ı/u/ü) nach dem letzten Vokal. */
const two = w => (BACK.has(lastVowel(w)) ? 'a' : 'e');
function four(w) {
  const v = lastVowel(w).toLowerCase();
  if ('aıâ'.includes(v)) return 'ı';
  if ('ou'.includes(v) || v === 'û') return 'u';
  if ('öü'.includes(v)) return 'ü';
  return 'i';
}

/** Nur die Endung (ohne Apostroph) für ein Wort im Fall: loc (-de), abl (-den), dat (-e), gen (-in), acc (-i). */
export function trSuffix(word, kase) {
  const w = spoken(word);
  const d = endsVoiceless(w) ? 't' : 'd';
  const v = endsVowel(w);
  switch (kase) {
    case 'loc': return `${d}${two(w)}`;
    case 'abl': return `${d}${two(w)}n`;
    case 'dat': return `${v ? 'y' : ''}${two(w)}`;
    case 'gen': return `${v ? 'n' : ''}${four(w)}n`;
    case 'acc': return `${v ? 'y' : ''}${four(w)}`;
    default: throw new Error(`Unbekannter Fall: ${kase}`);
  }
}

/** Eigenname/Zahl mit Endung und Apostroph: trCase('Ankara', 'loc') → „Ankara'da“, trCase(1953, 'abl') → „1953'ten“. */
export const trCase = (word, kase) => `${String(word ?? '').trim()}'${trSuffix(word, kase)}`;

// Possessiv der 3. Person für Gattungswörter (ohne Apostroph). Unregelmäßige zuerst.
const POSS = { oğul: 'oğlu', çocuk: 'çocuğu', kardeş: 'kardeşi', eş: 'eşi', ağabey: 'ağabeyi', abi: 'abisi', anne: 'annesi', baba: 'babası',
  amca: 'amcası', dayı: 'dayısı', hala: 'halası', teyze: 'teyzesi', dede: 'dedesi', babaanne: 'babaannesi', anneanne: 'anneannesi',
  nine: 'ninesi', torun: 'torunu', yeğen: 'yeğeni', kuzen: 'kuzeni', gelin: 'gelini', damat: 'damadı', yenge: 'yengesi', enişte: 'eniştesi',
  kız: 'kızı', abla: 'ablası', ebeveyn: 'ebeveyni', evlatlık: 'evlatlığı' };

/** „amca“ → „amcası“, „oğul“ → „oğlu“; mehrteilig wird das letzte Wort gebeugt („büyük dede“ → „büyük dedesi“). */
export function trPossessive(noun) {
  const s = String(noun ?? '').trim();
  const i = s.lastIndexOf(' ');
  const head = i < 0 ? '' : s.slice(0, i + 1), last = i < 0 ? s : s.slice(i + 1);
  const low = last.toLocaleLowerCase('tr-TR');
  if (POSS[low]) return head + (last[0] !== last[0].toLocaleLowerCase('tr-TR') ? POSS[low][0].toLocaleUpperCase('tr-TR') + POSS[low].slice(1) : POSS[low]);
  return head + last + (endsVowel(last) ? 's' : '') + four(last);
}

// Genitiv unregelmäßiger Gattungswörter (Vokalausfall, Erweichung): „oğul“ → „oğlun“, „çocuk“ → „çocuğun“
const GEN = { oğul: 'oğlun', çocuk: 'çocuğun', damat: 'damadın', evlatlık: 'evlatlığın' };
const keepCase = (orig, w) => (orig[0] !== orig[0].toLocaleLowerCase('tr-TR') ? w[0].toLocaleUpperCase('tr-TR') + w.slice(1) : w);

/** Genitiv eines Gattungsworts ohne Apostroph: „baba“ → „babanın“, „anne“ → „annenin“, „amca“ → „amcanın“, „oğul“ → „oğlun“. */
export function trGenitive(noun) {
  const s = String(noun ?? '').trim();
  const i = s.lastIndexOf(' '), last = s.slice(i + 1);
  const irr = last && GEN[last.toLocaleLowerCase('tr-TR')];
  if (irr) return s.slice(0, i + 1) + keepCase(last, irr);
  return s + (endsVowel(s) ? 'n' : '') + four(s) + 'n';
}

// Bereits gebeugte Besitzformen („oğlu“, „kızı“, „amcası“): Komposita wie „amca oğlu“ bleiben im Besitz unverändert
const POSS_FORMS = new Set(Object.values(POSS));

/**
 * Besitzkette (İzafet) aus Gattungswörtern, von außen nach innen:
 * trChain('baba', 'amca') → „babanın amcası“, trChain('eş', 'baba', 'amca') → „eşin babasının amcası“,
 * trChain('amca oğlu', 'kız') → „amca oğlunun kızı“, trChain('baba', 'amca oğlu') → „babanın amca oğlu“.
 */
export function trChain(...words) {
  const ws = words.flat().filter(w => w != null && String(w).trim()).map(w => String(w).trim());
  if (!ws.length) return '';
  let out = ws[0];
  for (const w of ws.slice(1)) {
    const last = w.slice(w.lastIndexOf(' ') + 1).toLocaleLowerCase('tr-TR');
    out = `${trGenitive(out)} ${POSS_FORMS.has(last) ? w : trPossessive(w)}`;
  }
  return out;
}
