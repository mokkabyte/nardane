// Synthetischer Stammbaum für Entwicklung und Tests – alle Namen/Daten sind erfunden (fester Zufallsstart = immer gleich).
//   node --disable-warning=ExperimentalWarning test/helfer/seed.mjs <Datenordner> [Personenzahl]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { TreeDB } from '../../lib/db.mjs';
import * as auth from '../../lib/auth.mjs';
import { zufall } from '../../lib/demo.mjs';

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const M = ['Ahmet', 'Mehmet', 'Mustafa', 'Ali', 'Hüseyin', 'Hasan', 'İbrahim', 'İsmail', 'Osman', 'Yusuf', 'Murat', 'Ömer', 'Halil', 'Süleyman', 'Kemal', 'Emre', 'Can', 'Burak', 'Şükrü', 'Çağrı', 'Tarık', 'Yiğit', 'Leon', 'Elias'];
const F = ['Fatma', 'Ayşe', 'Emine', 'Hatice', 'Zeynep', 'Elif', 'Meryem', 'Şerife', 'Zehra', 'Sultan', 'Hanife', 'Merve', 'Özlem', 'Esra', 'Gülsüm', 'Çiğdem', 'Büşra', 'Nur', 'Leyla', 'Defne', 'Mia', 'Hava', 'Ümmühan', 'Dudu'];
const L = ['Örnekoğlu', 'Deneme', 'Yılmazer', 'Çınarlı', 'Şahinbaş', 'Gökdere', 'Karataşlı', 'Işıksoy', 'Demirkapı', 'Ünlütürk', 'Aydınlık', 'Muster'];
const PLACES = [
  ['Örnekköy', 'Merkez', 'Eskişehir', 'Türkei', 39.78, 30.52], ['Ankara', '', 'Ankara', 'Türkei', 39.93, 32.86], ['İstanbul', '', 'İstanbul', 'Türkei', 41.01, 28.98],
  ['İzmir', '', 'İzmir', 'Türkei', 38.42, 27.14], ['Dresden', '', 'Sachsen', 'Deutschland', 51.05, 13.74], ['Mainz', '', 'Rheinland-Pfalz', 'Deutschland', 50.0, 8.27],
  ['Berlin', '', 'Berlin', 'Deutschland', 52.52, 13.41], ['Wien', '', 'Wien', 'Österreich', 48.21, 16.37], ['Çankırı', '', 'Çankırı', 'Türkei', 40.6, 33.61], ['Unbekanntes Dorf', '', '', '', null, null],
];

export const DEMO = {
  password: 'nur-lokal-Demo-2026',
  admin: 'admin@example.test', editor: 'editor@example.test', contributor: 'mitwirkend@example.test', viewer: 'betrachter@example.test',
};

/** Kleines einfarbiges PNG mit hellem Kreis (als „Foto“) */
function png(size, [r, g, b]) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const o = y * (size * 3 + 1) + 1 + x * 3, d = Math.hypot(x - size / 2, y - size * 0.4) < size * 0.22 || Math.hypot(x - size / 2, y - size * 1.05) < size * 0.42;
    raw[o] = d ? 240 : r; raw[o + 1] = d ? 225 : g; raw[o + 2] = d ? 205 : b;
  }
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(zlib.crc32(td) >>> 0); return Buffer.concat([len, td, c]); };
  const h = Buffer.alloc(13); h.writeUInt32BE(size, 0); h.writeUInt32BE(size, 4); h[8] = 8; h[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', h), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

export async function seed(dataDir, { persons: target = 900, seed: s = 38 } = {}) {
  fs.mkdirSync(path.join(dataDir, 'media'), { recursive: true });
  const db = new TreeDB(path.join(dataDir, 'familytree.db'));
  if (db.countUsers()) throw new Error('Ordner enthält schon Daten');
  const R = zufall(s), pick = a => a[Math.floor(R() * a.length)], chance = p => R() < p, int = (a, b) => a + Math.floor(R() * (b - a + 1));
  const people = [], out = {};
  const ph = await auth.hashPassword(DEMO.password);
  db.tx(() => {
    db.setSettings({ tree_name: 'Familie Örnekoğlu (Demo)' }, { log: false });
    const o = { log: false };
    const places = PLACES.map(([name, county, state, country, lat, lon]) => db.create('places', { name, county, state, country, lat, lon }, o).id);
    const labels = [['Mütterliche Linie', '#8a4b2a'], ['Zu prüfen', '#255a64']].map(([title, color]) => db.create('labels', { title, color }, o).id);
    const date = y => { const r = R(); return r < 0.3 ? String(y) : r < 0.38 ? `ABT ${y}` : r < 0.42 ? `BEF ${y}` : `${int(1, 28)} ${pick(MONTHS)} ${y}`; };
    const person = (gender, last, born, gen) => {
      const p = db.create('persons', { first_name: pick(gender === 'M' ? M : F) + (chance(0.12) ? ' ' + pick(gender === 'M' ? M : F) : ''), last_name: last, gender, nickname: chance(0.05) ? 'Deli ' + pick(M) : '', label_id: chance(0.04) ? pick(labels) : null, notes: chance(0.05) ? 'Erfundene Notiz zur Person.\nZweite Zeile.' : '' }, o);
      const dead = born < 1935 || (born < 1960 && chance(0.4));
      if (chance(gen < 3 ? 0.35 : 0.7)) db.create('events', { person_id: p.id, type: 'BIRT', date: date(born), place_id: chance(0.6) ? pick(places) : null }, o);
      if (dead && chance(0.75)) db.create('events', { person_id: p.id, type: 'DEAT', date: chance(0.8) ? date(Math.min(2025, born + int(35, 92))) : '', place_id: chance(0.4) ? pick(places) : null }, o);
      if (chance(0.1)) db.create('events', { person_id: p.id, type: 'OCCU', value: pick(['Landwirt', 'Lehrerin', 'Schmied', 'Schneiderin', 'Ingenieur']), date: '' }, o);
      const x = { id: p.id, gender, last, born, gen, dead, first: p.first_name };
      people.push(x);
      return x;
    };
    const fams = [];
    const marry = (m, w) => {
      const divorced = chance(0.04);
      const f = db.create('families', { man_id: m?.id ?? null, woman_id: w?.id ?? null, rel_type: divorced ? 'divorced' : 'married' }, o);
      const y = Math.max(m?.born || 0, w?.born || 0) + int(19, 25);
      if (chance(0.35)) db.create('events', { family_id: f.id, type: 'MARR', date: y < 2026 ? date(y) : '', place_id: chance(0.5) ? pick(places) : null }, o);
      if (divorced) db.create('events', { family_id: f.id, type: 'DIV', date: '' }, o);
      const x = { id: f.id, m, w, y, kids: [] };
      fams.push(x);
      return x;
    };
    const root = person('M', L[0], 1820, 0);
    let front = [marry(root, person('F', L[1], 1826, 0))];
    out.root = root;
    while (people.length < target && front.length) {
      const next = [];
      for (const f of front) {
        const g0 = Math.max(f.m.gen, f.w.gen);
        const n = Math.max(f === front[0] ? 2 : 0, g0 < 2 ? int(3, 6) : g0 < 4 ? int(1, 6) : int(0, 4));
        for (let i = 0; i < n && people.length < target; i++) {
          const g = chance(0.5) ? 'M' : 'F';
          const k = person(g, f.m.last, Math.min(2025, f.y + 1 + i * 2), g0 + 1);
          f.kids.push(k);
          db.create('children', { family_id: f.id, child_id: k.id, sort: i, relation: chance(0.01) ? 'adopted' : 'natural' }, o);
          if (k.born < 2002 && chance(0.62) && people.length < target) {
            const sp = person(g === 'M' ? 'F' : 'M', pick(L), k.born + int(-6, 4), k.gen);
            const mf = marry(g === 'M' ? k : sp, g === 'M' ? sp : k);
            next.push(mf);
            // Mädchenname der Frau als weiterer Name
            const w = g === 'M' ? sp : k;
            if (chance(0.4)) db.create('names', { person_id: w.id, type: 'maiden', first_name: '', last_name: w.last }, o);
          }
        }
      }
      front = next;
    }
    // Sonderfälle: Cousinen-Ehe, dritte Ehe, überlange Namen, Person ohne Namen, leere Angaben, HTML im Namen
    const cousins = people.filter(p => p.gen === 4 && p.born > 1900);
    const cm = cousins.find(p => p.gender === 'M'), cf = cousins.find(p => p.gender === 'F' && p.last === cm?.last);
    if (cm && cf) { const f = marry(cm, cf); const k = person('F', cm.last, f.y + 2, 5); db.create('children', { family_id: f.id, child_id: k.id, sort: 0 }, o); }
    const multi = people.find(p => p.gender === 'M' && p.gen === 3);
    for (let i = 0; i < 2; i++) marry(multi, person('F', pick(L), multi.born + 5 + i, 3));
    out.long = db.create('persons', { first_name: 'Abdurrahmangazi Muhammed Selahaddin Eyyubi', last_name: 'Karaosmanoğullarındandırlar-von Hohenlohe-Schillingsfürst', name_prefix: 'Prof. Dr. Hacı', gender: 'M' }, o).id;
    db.create('children', { family_id: fams[0].id, child_id: out.long, sort: 99 }, o);
    out.unnamed = db.create('persons', { gender: 'U' }, o).id;
    out.html = db.create('persons', { first_name: '<img src=x onerror="window.__xss=1">', last_name: '"><script>window.__xss=1</script>', gender: 'F', notes: '<b>fett</b> & „Zitat“' }, o).id;
    db.create('families', { man_id: out.long, woman_id: out.html, rel_type: 'partner' }, o);
    // Fotos
    for (let i = 0; i < 25; i++) {
      const p = people[int(0, people.length - 1)], file = `demo-${i}.png`;
      fs.writeFileSync(path.join(dataDir, 'media', file), png(240, [int(40, 160), int(40, 140), int(40, 140)]));
      const m = db.create('media', { title: `Bild ${i + 1}`, file: `media/${file}`, mime: 'image/png', date: chance(0.5) ? String(int(1950, 2020)) : '' }, o);
      db.create('media_links', { media_id: m.id, person_id: p.id }, o);
      db.update('persons', p.id, { photo_id: m.id }, o);
    }
    const src = db.create('sources', { title: 'Erfundenes Familienbuch', author: 'N. N.', publication: '1987' }, o);
    for (let i = 0; i < 12; i++) db.create('citations', { source_id: src.id, person_id: pick(people).id, page: `S. ${i + 3}`, quality: int(0, 3) }, o);
    db.create('todos', { title: 'Geburtsort klären', person_id: pick(people).id, due: '2027-02-01' }, o);
    // „Ich“-Person: lebend, verheiratet, Kinder, bekannte Eltern
    const hatEltern = new Set(fams.flatMap(f => f.kids.map(k => k.id)));
    const me = fams.find(f => f.kids.length >= 2 && f.m.born > 1965 && f.m.born < 1997 && !f.m.dead && hatEltern.has(f.m.id))?.m;
    if (!me) throw new Error('Seed ohne passende „Ich“-Person – Parameter anpassen');
    out.generationen = Math.max(...people.map(p => p.gen)) + 1;
    out.me = me;
    db.setSettings({ start_person: me.id }, { log: false });
    out.persons = people.length + 3;
  });
  const prof = db.tx(() => db.saveProfile(null, { name: 'Ganzer Stammbaum', rules: [{ root_person_id: null, scope: 'all', up: 0, down: null, partners: 1, hide_living: 0 }] }));
  const branch = db.tx(() => db.saveProfile(null, { name: 'Mein Zweig', rules: [{ root_person_id: out.me.id, scope: 'branch', up: 3, down: null, partners: 1, hide_living: 0 }] }));
  const pid = x => (typeof x === 'string' ? x : x?.id);
  for (const [role, name, profile] of [['admin', 'Demo Admin', null], ['editor', 'Demo Bearbeiterin', prof], ['contributor', 'Demo Mitwirkend', branch], ['viewer', 'Demo Betrachter', branch]]) {
    const u = db.createUser({ email: DEMO[role], name, role, status: 'active', password_hash: ph, lang: 'de', person_id: out.me.id, start_person_id: out.me.id });
    if (profile) db.setUserProfiles(u.id, [pid(profile)]);
  }
  db.close();
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = path.resolve(process.argv[2] || '.tmp/demo');
  const r = await seed(dir, { persons: +(process.argv[3] || 900) });
  console.log(JSON.stringify({ dir, personen: r.persons, generationen: r.generationen, ich: r.me.id, lang: r.long }));
}
