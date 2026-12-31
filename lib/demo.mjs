// Demo zum Ausprobieren (FT_DEMO=1): füllt einen leeren Datenordner mit einer erfundenen Familie aus vielen Ländern.
// Alle Namen, Daten und Bilder sind ausgedacht. Als Demo gilt ein so gefüllter Ordner (db.markDemo()), solange es das Konto
// DEMO.admin gibt: Dann zeigt die Anmeldeseite die Zugänge, und es gehen keine E-Mails hinaus.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

/** Zugänge der Demo (example.org ist für Beispiele reserviert). Das Passwort steht auf der Anmeldeseite, es schützt nichts. */
export const DEMO = { admin: 'admin@example.org', viewer: 'relative@example.org', password: 'pomegranate-demo' };

const PLACES = {
  Göteborg: ['Västra Götaland', 'Sverige', 57.71, 11.97], Porto: ['Porto', 'Portugal', 41.15, -8.61], Enugu: ['Enugu', 'Nigeria', 6.44, 7.5],
  Kobe: ['Hyōgo', 'Nihon', 34.69, 135.2], Hamburg: ['Hamburg', 'Deutschland', 53.55, 9.99], Dublin: ['Leinster', 'Ireland', 53.35, -6.26],
  İzmir: ['İzmir', 'Türkiye', 38.42, 27.14], Mumbai: ['Maharashtra', 'India', 19.08, 72.88], Lyon: ['Auvergne-Rhône-Alpes', 'France', 45.76, 4.84],
  Kraków: ['Małopolska', 'Polska', 50.06, 19.94], Beirut: ['Beirut', 'Lebanon', 33.89, 35.5], Shiraz: ['Fars', 'Iran', 29.59, 52.58],
  Toronto: ['Ontario', 'Canada', 43.65, -79.38], Praha: ['Praha', 'Česko', 50.08, 14.44], Accra: ['Greater Accra', 'Ghana', 5.6, -0.19], Bergen: ['Vestland', 'Norge', 60.39, 5.32],
};

// Personen: Kennung: [Vorname, Nachname, Geschlecht, geboren, Geburtsort, gestorben, Beruf]. Ein Jahr allein bekommt meist
// Tag und Monat dazu, damit Geburtstage und Zeitleiste etwas zeigen; ABT = etwa.
const P = {
  johan: ['Johan', 'Lindqvist', 'M', 1872, 'Göteborg', 1941, 'Shipwright'], elsa: ['Elsa', 'Berg', 'F', 1876, 'Göteborg', 1953],
  joao: ['João', 'Costa', 'M', 1879, 'Porto', 1948, 'Cork merchant'], amelia: ['Amélia', 'Ferreira', 'F', 1884, 'Porto', 1966],
  chukwudi: ['Chukwudi', 'Okonkwo', 'M', 'ABT 1878', 'Enugu', 1951, 'Blacksmith'], adaeze: ['Adaeze', 'Obi', 'F', 'ABT 1885', '', 1969],
  kenji: ['Kenji', 'Tanaka', 'M', 1881, 'Kobe', 1950, 'Paper maker'], hana: ['Hana', 'Mori', 'F', 1886, 'Kobe', 1971],

  karl: ['Karl', 'Lindqvist', 'M', 1900, 'Göteborg', 1978, 'Ship’s engineer'], astrid: ['Astrid', 'Lindqvist', 'F', 1903, 'Göteborg', 1991, 'Teacher'],
  nils: ['Nils', 'Lindqvist', 'M', 1907, 'Göteborg', 1929], greta: ['Greta', 'Lindqvist', 'F', 1911, 'Göteborg', 2002, 'Photographer'],
  rosa: ['Rosa', 'Costa', 'F', 1906, 'Porto', 1989, 'Seamstress'], manuel: ['Manuel', 'Costa', 'M', 1909, 'Porto', 1987, 'Cooper'], teresa: ['Teresa', 'Costa', 'F', 1915, 'Porto', 2008],
  ifeoma: ['Ifeoma', 'Okonkwo', 'F', 1908, 'Enugu', 1990], emeka: ['Emeka', 'Okonkwo', 'M', 1912, 'Enugu', 1994, 'Railway clerk'], ngozi: ['Ngozi', 'Okonkwo', 'F', 1919, 'Enugu', 2010, 'Midwife'],
  haruto: ['Haruto', 'Tanaka', 'M', 1908, 'Kobe', 1974], yuki: ['Yuki', 'Tanaka', 'F', 1912, 'Kobe', 2003, 'Calligrapher'], akira: ['Akira', 'Tanaka', 'M', 1917, 'Kobe', 1999, 'Bookbinder'],
  wilhelm: ['Wilhelm', 'Brandt', 'M', 1898, 'Hamburg', 1969, 'Harbour pilot'], sean: ['Seán', 'Murphy', 'M', 1908, 'Dublin', 1980, 'Musician'],
  beatriz: ['Beatriz', 'Almeida', 'F', 1913, 'Porto', 1999], chiamaka: ['Chiamaka', 'Eze', 'F', 1917, 'Enugu', 2001, 'Trader'], sumiko: ['Sumiko', 'Satō', 'F', 1921, 'Kobe', 2012],

  erik: ['Erik', 'Lindqvist', 'M', 1931, 'Göteborg', 2009, 'Architect'], ines: ['Inês', 'Lindqvist', 'F', 1934, 'Göteborg', 2020, 'Botanist'], tomas: ['Tomás', 'Lindqvist', 'M', 1938, 'Göteborg', 0, 'Clockmaker'],
  lotte: ['Lotte', 'Brandt', 'F', 1929, 'Hamburg', 2016], peter: ['Peter', 'Brandt', 'M', 1933, 'Hamburg', 0, 'Baker'],
  aoife: ['Aoife', 'Murphy', 'F', 1938, 'Dublin', 0, 'Nurse'], brendan: ['Brendan', 'Murphy', 'M', 1941, 'Dublin', 2018, 'Carpenter'],
  joao2: ['João', 'Costa', 'M', 1936, 'Porto', 2011, 'Fisherman'], lucia: ['Lúcia', 'Costa', 'F', 1940, 'Porto', 0],
  obinna: ['Obinna', 'Okonkwo', 'M', 1939, 'Enugu', 2015, 'Physician'], amara: ['Amara', 'Okonkwo', 'F', 1943, 'Enugu', 0, 'Judge'], kelechi: ['Kelechi', 'Okonkwo', 'M', 1947, 'Enugu', 0],
  naoko: ['Naoko', 'Tanaka', 'F', 1948, 'Kobe', 0, 'Translator'], hiroshi: ['Hiroshi', 'Tanaka', 'M', 1951, 'Kobe', 0, 'Engineer'],
  leyla: ['Leyla', 'Aydın', 'F', 1935, 'İzmir', 2019, 'Weaver'], rajiv: ['Rajiv', 'Sharma', 'M', 1930, 'Mumbai', 1998, 'Chemist'],
  marie: ['Marie', 'Laurent', 'F', 1941, 'Lyon', 0], zofia: ['Zofia', 'Kowalska', 'F', 1949, 'Kraków', 0, 'Violinist'],
  miriam: ['Miriam', 'Haddad', 'F', 1945, 'Beirut', 0, 'Pharmacist'], daniel: ['Daniel', 'Moreau', 'M', 1946, 'Lyon', 0, 'Printer'], keiko: ['Keiko', 'Abe', 'F', 1955, 'Kobe', 0],
  dariush: ['Dariush', 'Rahimi', 'M', 1937, 'Shiraz', 2005, 'Poet'], shirin: ['Shirin', 'Kamali', 'F', 1941, 'Shiraz', 0, 'Gardener'],
  anna: ['Anna', 'Vogel', 'F', 1936, 'Hamburg', 2017], rosalia: ['Rosalía', 'Vega', 'F', 1944, 'Dublin', 0], helena: ['Helena', 'Duarte', 'F', 1939, 'Porto', 0],

  selin: ['Selin', 'Lindqvist', 'F', 1960, 'Göteborg', 0, 'Journalist'], henrik: ['Henrik', 'Lindqvist', 'M', 1963, 'Göteborg', 0, 'Geologist'],
  priya: ['Priya', 'Sharma', 'F', 1959, 'Mumbai', 0, 'Professor'], arjun: ['Arjun', 'Sharma', 'M', 1962, 'Mumbai', 0, 'Cook'],
  camille: ['Camille', 'Lindqvist', 'F', 1968, 'Lyon', 0], jakub: ['Jakub', 'Lindqvist', 'M', 1985, 'Kraków', 0, 'Luthier'],
  chidi: ['Chidi', 'Okonkwo', 'M', 1965, 'Beirut', 0, 'Pilot'], nour: ['Nour', 'Okonkwo', 'F', 1972, 'Enugu', 0, 'Architect'],
  luc: ['Luc', 'Moreau', 'M', 1974, 'Lyon', 0], emi: ['Emi', 'Moreau', 'F', 1977, 'Lyon', 0, 'Illustrator'], ren: ['Ren', 'Tanaka', 'M', 1982, 'Kobe', 0],
  katrin: ['Katrin', 'Brandt', 'F', 1962, 'Hamburg', 0], diego: ['Diego', 'Murphy', 'M', 1970, 'Dublin', 0], nora: ['Nora', 'Murphy', 'F', 1973, 'Dublin', 0, 'Vet'], miguel: ['Miguel', 'Costa', 'M', 1964, 'Porto', 0],
  marek: ['Marek', 'Novák', 'M', 1957, 'Praha', 0], amina: ['Amina', 'Rahimi', 'F', 1966, 'Shiraz', 0, 'Dentist'], ingrid: ['Ingrid', 'Solberg', 'F', 1967, 'Bergen', 0],
  grace: ['Grace', 'Mensah', 'F', 1965, 'Accra', 0, 'Economist'], pavel: ['Pavel', 'Ivanov', 'M', 1974, 'Praha', 0], sofia: ['Sofia', 'Lind', 'F', 1984, 'Göteborg', 0],

  maya: ['Maya', 'Lindqvist', 'F', '9 MAY 1992', 'Toronto', 0, 'Marine biologist'], elias: ['Elias', 'Lindqvist', 'M', 1995, 'Toronto', 0, 'Teacher'], noor: ['Noor', 'Lindqvist', 'F', 1999, 'Toronto', 0],
  ada: ['Ada', 'Novák', 'F', 1988, 'Praha', 0], jan: ['Jan', 'Novák', 'M', 1991, 'Praha', 0], leela: ['Leela', 'Sharma', 'F', 1993, 'Accra', 0], kofi: ['Kofi', 'Sharma', 'M', 1996, 'Accra', 0],
  jonas: ['Jonas', 'Okonkwo', 'M', '17 FEB 1990', 'Bergen', 0, 'Boat builder'], zara: ['Zara', 'Okonkwo', 'F', 1994, 'Bergen', 0], yara: ['Yara', 'Moreau', 'F', 2003, 'Lyon', 0], theo: ['Théo', 'Moreau', 'M', 2006, 'Lyon', 0],
  hugo: ['Hugo', 'Ivanov', 'M', 2005, 'Lyon', 0], mila: ['Mila', 'Ivanov', 'F', 2008, 'Lyon', 0], aiko: ['Aiko', 'Tanaka', 'F', 2012, 'Kobe', 0], kai: ['Kai', 'Tanaka', 'M', 2015, 'Kobe', 0],
  tariq: ['Tariq', 'Nasser', 'M', 1986, 'Beirut', 0], clara: ['Clara', 'Weiß', 'F', 1996, 'Hamburg', 0],
  linnea: ['Linnea', 'Okonkwo', 'F', '21 MAR 2019', 'Göteborg', 0], samuel: ['Samuel', 'Okonkwo', 'M', '4 OCT 2022', 'Göteborg', 0],
  sami: ['Sami', 'Nasser', 'M', 2016, 'Praha', 0], lina: ['Lina', 'Nasser', 'F', 2018, 'Praha', 0], ole: ['Ole', 'Lindqvist', 'M', 2024, 'Hamburg', 0],
};
// Familien: [Mann, Frau, Hochzeit, Ort, Kinder, Art]
const F = [
  ['johan', 'elsa', '18 JUN 1898', 'Göteborg', 'karl astrid nils greta'], ['joao', 'amelia', 1905, 'Porto', 'rosa manuel teresa'],
  ['chukwudi', 'adaeze', 'ABT 1906', 'Enugu', 'ifeoma emeka ngozi'], ['kenji', 'hana', 1907, 'Kobe', 'haruto yuki akira'],
  ['karl', 'rosa', '5 SEP 1929', 'Porto', 'erik ines tomas'], ['wilhelm', 'astrid', 1927, 'Hamburg', 'lotte peter'], ['sean', 'greta', 1936, 'Dublin', 'aoife brendan'],
  ['manuel', 'beatriz', 1935, 'Porto', 'joao2 lucia'], ['emeka', 'chiamaka', 1938, 'Enugu', 'obinna amara kelechi'], ['akira', 'sumiko', 1946, 'Kobe', 'naoko hiroshi'],
  ['erik', 'leyla', '12 APR 1958', 'İzmir', 'selin henrik'], ['rajiv', 'ines', 1957, 'Mumbai', 'priya arjun'], ['tomas', 'marie', 1966, 'Lyon', 'camille', 'divorced'],
  ['tomas', 'zofia', 1983, 'Kraków', 'jakub'], ['obinna', 'miriam', 1964, 'Beirut', 'chidi nour'], ['dariush', 'shirin', 1963, 'Shiraz', 'amina'], ['daniel', 'naoko', 1973, 'Lyon', 'luc emi'],
  ['hiroshi', 'keiko', 1980, 'Kobe', 'ren'], ['peter', 'anna', 1960, 'Hamburg', 'katrin'], ['brendan', 'rosalia', 1968, 'Dublin', 'diego nora'], ['joao2', 'helena', 1962, 'Porto', 'miguel'],
  ['marek', 'selin', 1986, 'Praha', 'ada jan'], ['henrik', 'amina', 1990, 'Toronto', 'maya elias noor'], ['chidi', 'ingrid', 1989, 'Bergen', 'jonas zara'], ['arjun', 'grace', 1991, 'Accra', 'leela kofi'],
  ['luc', 'nour', 2001, 'Lyon', 'yara theo'], ['pavel', 'emi', 2003, 'Lyon', 'hugo mila'], ['ren', 'sofia', 2010, 'Kobe', 'aiko kai'],
  ['jonas', 'maya', '25 AUG 2018', 'Göteborg', 'linnea samuel'], ['tariq', 'ada', 2014, 'Praha', 'sami lina'], ['elias', 'clara', '', '', 'ole', 'partner'],
];
const NOTES = {
  johan: 'Built wooden cutters in a yard by the river.\nFamily story: he carved a small pomegranate into the keel of every boat.',
  rosa: 'Travelled from Porto to Göteborg with two suitcases and her sewing machine.',
  leyla: 'Wove kilims all her life. The pattern with the pomegranates hangs in Maya’s hallway today.',
  yuki: 'Wrote the family names of all her grandnieces and grandnephews as New Year’s cards.',
  sean: 'Played the fiddle. His recordings are said to be somewhere in the attic.',
  adaeze: 'Her birthplace is not known yet. Ngozi remembered “a village two days’ walk to the east”.',
};
const EXTRA = [
  ['rosa', 'IMMI', '1929', 'Göteborg'], ['leyla', 'IMMI', '1958', 'Göteborg'], ['henrik', 'EMIG', '1988', 'Toronto'], ['amina', 'IMMI', '1984', 'Toronto'], ['maya', 'GRAD', '2010', 'Toronto'],
  ['maya', 'RESI', 'FROM 2016', 'Göteborg'], ['jonas', 'RESI', 'FROM 2016', 'Göteborg'], ['obinna', 'EDUC', '1958', 'Beirut'], ['ines', 'EDUC', '1955', 'Göteborg'],
];

/**
 * Zufallszahlen von 0 bis unter 1 mit festem Start: Demo und Testdaten sehen immer gleich aus. Schlicht x → (a·x + c) mod m; mit
 * ungeradem c und a mod 4 = 1 kommt jede der 2³¹ Zahlen einmal vor.
 */
export function zufall(start) {
  let x = start;
  return () => (x = (x * 40501 + 12345) % 2 ** 31) / 2 ** 31;
}

// ---------- Erfundene Porträts: einfache Figuren ohne Gesicht ----------

const S = 320; // Kantenlänge in Pixeln
// Hautton 0 (hell) … 1 (dunkel) derer, die in die Familie kommen; Kinder bekommen die Mitte ihrer Eltern
const TONE = { chukwudi: 0.9, adaeze: 0.95, chiamaka: 0.85, grace: 0.9, rajiv: 0.6, leyla: 0.3, dariush: 0.35, shirin: 0.3, miriam: 0.35, tariq: 0.4, joao: 0.25, amelia: 0.2, beatriz: 0.25, rosalia: 0.25, kenji: 0.15, hana: 0.1, sumiko: 0.12, keiko: 0.15 };
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const mix = (p, q, t) => p.map((v, i) => v + (q[i] - v) * t);
const inEllipse = (x, y, cx, cy, rx, ry) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;

function png(size, pixel) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const c = pixel(x, y), o = y * (size * 3 + 1) + 1 + x * 3;
    raw[o] = c[0]; raw[o + 1] = c[1]; raw[o + 2] = c[2];
  }
  const chunk = (t, d) => { const len = Buffer.alloc(4), td = Buffer.concat([Buffer.from(t), d]), crc = Buffer.alloc(4); len.writeUInt32BE(d.length); crc.writeUInt32BE(zlib.crc32(td) >>> 0); return Buffer.concat([len, td, crc]); };
  const h = Buffer.alloc(13); h.writeUInt32BE(size, 0); h.writeUInt32BE(size, 4); h[8] = 8; h[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', h), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
/** Eine Figur um x = cx (Maße 0…1, k = Größe): von vorn nach hinten Haare, Bart, Gesicht, Hals, Kleidung, langes Haar. */
function figure(x, y, f, cx, k = 1) {
  const u = (x - cx) / k, v = 1 - (1 - y) / k;
  if (!f.bald && inEllipse(u, v, 0, 0.385, 0.172, 0.208) && v < 0.285 + 4 * u * u + (f.part ? 0.3 * u : 0)) return f.hair;
  if (inEllipse(u, v, 0, 0.4, 0.155, 0.195)) return f.beard && v > 0.47 + 0.9 * Math.abs(Math.abs(u) - 0.07) ? f.hair : f.skin;
  if (Math.abs(u) < 0.062 && v > 0.5 && v < 0.69) return f.shade;
  if (inEllipse(u, v, 0, 1.04, 0.37, 0.38)) return Math.abs(Math.abs(u) - (0.86 - v) * 0.32) < 0.016 && v < 0.86 ? f.trim : f.cloth;
  if (f.bun ? inEllipse(u, v, 0, 0.16, 0.08, 0.07) : f.long && v < 0.74 && inEllipse(u, v, 0, 0.47, 0.215, 0.3)) return f.hair;
  return null;
}
function portrait(figures, bg, old) {
  const n = 2, two = figures.length > 1;
  const back = (x, y) => (Math.abs(((x * 12 + 100) % 1) - 0.5) + Math.abs(((y * 12 + 100) % 1) - 0.5) < 0.17 ? bg[1] : bg[0]); // feines Rautenmuster
  return png(S, (px, py) => {
    const sum = [0, 0, 0];
    for (let i = 0; i < n * n; i++) {
      const x = (px + (i % n + 0.5) / n) / S, y = (py + (Math.floor(i / n) + 0.5) / n) / S;
      const c = (two && figure(x, y, figures[1], 0.68, 0.82)) || figure(x, y, figures[0], two ? 0.34 : 0.5, two ? 0.88 : 1) || back(x, y);
      for (let j = 0; j < 3; j++) sum[j] += c[j];
    }
    const [r, g, b] = sum.map(v => v / (n * n));
    if (!old) return [r, g, b];
    const l = 0.3 * r + 0.59 * g + 0.11 * b; // Aufnahmen vor 1950 in Sepia
    return [Math.min(255, l * 1.06 + 12), l * 0.95 + 6, l * 0.76];
  });
}

/** Leeren Datenbestand füllen. hash = fertiger Passwort-Hash der Demo-Konten. Rückgabe: Zahl der Personen. */
export function createDemo(db, dataDir, hash) {
  const R = zufall(7);
  const pick = x => x[Math.floor(R() * x.length)];
  const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const date = y => (typeof y !== 'number' ? y : y < 1900 && R() < 0.35 ? String(y) : `${1 + Math.floor(R() * 28)} ${pick(MON)} ${y}`);
  const yearOf = d => +/\d{4}/.exec(String(d))?.[0] || 0;
  const id = {}, o = { log: false }, looks = {}, tone = { ...TONE };
  for (const [m, w, , , kids] of F) for (const k of kids.split(' ')) tone[k] = ((tone[m] || 0) + (tone[w] || 0)) / 2;
  fs.mkdirSync(path.join(dataDir, 'media'), { recursive: true });
  const photo = (name, title, year, figures, people) => {
    const bg = pick([['#d9c7a8', '#d1bd9b'], ['#a9c4bd', '#9dbbb3'], ['#c9b0a4', '#c0a598'], ['#b9c3cf', '#adb8c5'], ['#d6b98c', '#ccae80']]).map(rgb);
    fs.writeFileSync(path.join(dataDir, 'media', `${name}.png`), portrait(figures, bg, year < 1950));
    const m = db.create('media', { title, file: `media/${name}.png`, mime: 'image/png', date: String(year), description: 'Drawn for the demo' }, o);
    people.forEach((p, i) => db.create('media_links', { media_id: m.id, person_id: p, sort: i }, o));
    return m.id;
  };
  db.tx(() => {
    db.markDemo();
    db.setSettings({ tree_name: 'Lindqvist & Okonkwo (Demo)' }, o);
    const place = Object.fromEntries(Object.entries(PLACES).map(([name, [state, country, lat, lon]]) => [name, db.create('places', { name, state, country, lat, lon }, o).id]));
    const label = db.create('labels', { title: 'To verify', color: '#1f7f7a' }, o).id;
    const event = (who, type, d, where, more = {}) => db.create('events', { ...who, type, date: d, place_id: place[where] || null, ...more }, o);
    for (const [k, [first_name, last_name, gender, born, where, died, job]] of Object.entries(P)) {
      const p = id[k] = db.create('persons', { first_name, last_name, gender, notes: NOTES[k] || '', label_id: k === 'adaeze' ? label : null, bookmarked: ['maya', 'johan', 'leyla'].includes(k) ? 1 : 0 }, o).id;
      event({ person_id: p }, 'BIRT', date(born), where);
      if (job) event({ person_id: p }, 'OCCU', '', '', { value: job });
      if (died) event({ person_id: p }, 'DEAT', date(died), where);
      const y = yearOf(born), age = Math.min(2025, died || 2025) - y, shot = Math.min(2024, y + (age < 14 ? age : 24 + Math.floor(R() * 24)));
      const skin = mix(rgb('#f3d3b6'), rgb('#6a3f29'), tone[k] ?? 0), grey = shot - y > 44;
      const f = looks[k] = { skin, shade: skin.map(c => c * 0.88), hair: rgb(grey ? '#a9a29b' : tone[k] ? pick(['#1d1715', '#2b1f1a']) : pick(['#6d4a2a', '#b98a4a', '#8a5a34', '#3f2c20'])),
        cloth: rgb(pick(['#6b1420', '#1f7f7a', '#33475b', '#8a6a2f', '#4f3a5e', '#7d3b2a', '#3f5d3f'])), trim: rgb('#f3e6cf'),
        long: gender === 'F' && R() < 0.6, bun: gender === 'F' && R() < 0.35, beard: gender === 'M' && shot - y > 25 && R() < 0.4, bald: gender === 'M' && grey && R() < 0.4, part: R() < 0.5 };
      if (y > 1897 && R() < 0.72 || ['johan', 'elsa', 'karl', 'rosa', 'erik', 'leyla', 'henrik', 'amina', 'elias', 'maya', 'jonas', 'linnea', 'samuel'].includes(k)) {
        db.update('persons', p, { photo_id: photo(k, `${first_name} ${last_name}`, shot, [f], [p]) }, o);
      }
    }
    for (const [m, w, d, where, kids, rel_type = 'married'] of F) {
      const fam = db.create('families', { man_id: id[m], woman_id: id[w], rel_type }, o).id;
      if (d) event({ family_id: fam }, 'MARR', date(d), where);
      if (rel_type === 'divorced') event({ family_id: fam }, 'DIV', '1979', '');
      kids.split(' ').forEach((k, i) => db.create('children', { family_id: fam, child_id: id[k], sort: i, relation: 'natural' }, o));
      if (['karl', 'jonas', 'erik'].includes(m)) photo(`${m}-${w}`, `${P[m][0]} & ${P[w][0]}`, yearOf(d), [looks[m], looks[w]], [id[m], id[w]]);
    }
    for (const [k, type, d, where] of EXTRA) event({ person_id: id[k] }, type, d, where);
    for (const [k, last_name] of [['maya', 'Okonkwo'], ['rosa', 'Lindqvist'], ['leyla', 'Lindqvist']]) db.create('names', { person_id: id[k], type: 'married', first_name: '', last_name }, o);
    const book = db.create('sources', { title: 'Notebook of Greta Murphy (invented)', author: 'Greta Murphy', publication: '1974', notes: 'Handwritten, 48 pages.' }, o).id;
    const parish = db.create('sources', { title: 'Parish register, Porto (invented)', publication: '1905–1916' }, o).id;
    [['johan', 'p. 3'], ['elsa', 'p. 3'], ['karl', 'p. 7'], ['nils', 'p. 11'], ['sean', 'p. 30']].forEach(([k, page]) => db.create('citations', { source_id: book, person_id: id[k], page, quality: 2 }, o));
    [['rosa', 'no. 114'], ['manuel', 'no. 207']].forEach(([k, page]) => db.create('citations', { source_id: parish, person_id: id[k], page, quality: 3 }, o));
    db.create('todos', { title: 'Find Adaeze’s birthplace', person_id: id.adaeze, priority: 1 }, o);
    db.create('todos', { title: 'Look for Seán’s recordings in the attic', person_id: id.sean }, o);
    db.setSettings({ start_person: id.maya }, o);
  });
  const all = db.tx(() => db.saveProfile(null, { name: 'Whole tree', rules: [{ root_person_id: null, scope: 'all', up: 0, down: null, partners: 1, hide_living: 0 }] }));
  const account = (email, name, role, person) => db.createUser({ email, name, role, status: 'active', password_hash: hash, person_id: id[person], start_person_id: id[person] });
  account(DEMO.admin, 'Maya Lindqvist', 'admin', 'maya');
  db.setUserProfiles(account(DEMO.viewer, 'Elias Lindqvist', 'viewer', 'elias').id, [typeof all === 'string' ? all : all.id]);
  return Object.keys(P).length;
}
