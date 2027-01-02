// Angriffe: Texte, die Muster ausbremsen, Aussperren von Konten, unterschobene Links, Volllaufen der Platte, Dateien als Skripte,
// eingeschleuste GEDCOM-Datensätze. Alle Eingaben sind erfunden, alle Server laufen nur für diesen Test.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { umgebung, DEMO } from './helfer/umgebung.mjs';
import { startServer, client } from './helfer/server.mjs';
import { launch, openPage, KEIN_BROWSER } from './helfer/browser.mjs';
import * as dates from '../public/js/dates.js';
import { trCase } from '../public/js/tr-grammar.js';
import { passwordIssue } from '../public/js/passwords.js';
import { translate } from '../public/js/i18n.js';
import * as auth from '../lib/auth.mjs';
import * as mail from '../lib/mail.mjs';
import { decodeGedcom, countKnown, importGedcom, exportGedcom } from '../lib/gedcom.mjs';
import { calendarFile } from '../lib/calendar.mjs';
import { langOf, trSummary, lt } from '../lib/i18n.mjs';
import { labelOf } from '../lib/backup.mjs';
import { TreeDB } from '../lib/db.mjs';

// ---------- Zeitgrenzen ----------
// Läuft in einem eigenen Faden, der sich abbrechen lässt: Ohne die Schutzmaßnahmen stünde der Test sonst stundenlang.

const LANG = 100000; // Zeichen je Text, viel mehr als jedes Formular erlaubt (GEDCOM-Dateien haben keine Grenze je Zeile)
const viel = (s, n = LANG) => s.repeat(Math.ceil(n / s.length));
const LEER = viel(' ');
/** Bösartige Texte: Folgen, die sich auf viele Arten aufteilen lassen, dazu ein Ende, an dem das Muster scheitert. */
const TEXTE = {
  've … arası': `ş ve${LEER}b`, 've ve ve': `${viel('ş ve ')}arası `, 'ten … kadar': `aten${LEER}b`, 'zw. … und': `zw.${LEER}b`, 'zw. und und': `zw. ${viel('1 und ')}`,
  'from … until': `from${LEER}b`, 'until until': `from ${viel('1 until ')}`, 'von … bis': `von ${viel('1 bis ')}`, Leerraum: `x${LEER}x`, Umbrüche: `x${viel('\n ')}x`, Endungen: `x${viel(' önce')}x`,
  Klammern: `INT ${viel('(')}`, 'Klammern zu': `INT 1 ${viel(' (1)')}x`, Bindestriche: viel('1-'), Gedankenstriche: viel(' – '), 'ISO-Ketten': viel('1950-01-01 - '), Ziffern: `${viel('1')}a1`,
  Kalender: viel('@#D'), Doppeljahre: viel('1750/51 '), Buchstaben: `${viel('a')}\n`, Apostrophe: viel('\'a'), Punkte: `@${viel('.')} `, Adressen: `${viel('a@a.')} `, Kommas: `${viel(' ,')}x`, 'Leerraum, Komma': `x${LEER}x,`,
  Akzente: `a${viel('̣́')}`, Spitze: viel('<'), Geschweift: viel('{a'), Schrägstriche: `x${viel('/')}x`, Doppelpunkte: viel(':1'), Strichpunkte: viel('a=b;'),
};

/** [Name, Funktion(text)] – jeder Weg, auf dem fremder Text ausgewertet wird. */
function wege() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-muster-')), db = new TreeDB(path.join(dir, 'x.db'));
  const kopf = o => ({ headers: o, socket: { remoteAddress: '192.0.2.1' } });
  const eineZeile = s => s.replace(/[\r\n]/g, ' ');
  const ged = s => { const z = eineZeile(s); return `0 HEAD\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME ${z} /${z}/\n1 BIRT\n2 DATE ${z}\n2 PLAC ${z}\n2 ADDR ${z}\n3 CONT x\n1 NOTE ${z}\n0 @F1@ FAM\n1 _STAT ${z}\n0 @M1@ OBJE\n1 FILE ${z}\n1 _DATE ${z}\n0 TRLR\n`; };
  const eigene = { first_name: 'Erna', last_name: 'Muster' };
  auth.configure({ trustProxy: '192.0.2.1' });
  const w = [
    ...['parseDate', 'normalizeDate', 'fromGedcom', 'toGedcom', 'sortKey', 'yearOf', 'monthDay', 'dateIssue', 'formatLong'].map(f => [f, dates[f]]),
    ...['de', 'en', 'tr'].map(l => [`fmtDate ${l}`, s => dates.fmtDate(s, l) + dates.fmtDateLong(s, l)]),
    ['Ereignis speichern', s => { const e = db.create('events', { type: 'BIRT', person_id: 'p', date: s }); db.update('events', e.id, { date: `${s}1` }); }],
    ['GEDCOM Vorschau', s => countKnown(Buffer.from(ged(s)), { persons: [{ id: 'p', ...eigene }], events: [] })],
    ['GEDCOM Import und Export', s => { db.tx(() => importGedcom(db, Buffer.from(ged(s)), { replace: true })); exportGedcom(db.all()); }],
    ['GEDCOM ANSEL', s => decodeGedcom(Buffer.concat([Buffer.from(`0 HEAD\n1 CHAR ANSEL\n1 NOTE ${s.slice(0, 1000)}`), Buffer.alloc(LANG, Buffer.from([0xe2, 0xf2]))]))],
    ['Türkische Endung', s => trCase(s, 'gen')],
    ['Protokolltext', s => trSummary('tr', `Ereignis: ${s}`) + trSummary('en', `Ort: ${s} (rückgängig)`)],
    ['Platzhalter', s => translate({}, 'de', s, { a: s }) + translate({}, 'de', 'x {a} y', { a: s })],
    ['Kopfzeilen', s => { const h = eineZeile(s).slice(0, 16384); const r = kopf({ cookie: h, host: h, 'x-forwarded-for': h, 'accept-language': h, 'x-ft-lang': h });
      auth.readCookie(r); auth.hostOf(r); auth.clientNet(r); auth.isHttps(r); auth.isLocalRequest(r); langOf(r); auth.knownDevice(kopf({ cookie: `${auth.DEVICE_COOKIE}=${h}` }), null); }],
    ['Ziel nach der Anmeldung', s => auth.safeNext(`#/${s}`) + auth.loginLinkUrl('https://example.org', 'x', s)],
    ['E-Mail-Adresse', s => { try { auth.checkEmail(s); } catch { /* ungültig */ } try { mail.normalizeAddress(s); } catch { /* ungültig */ } }],
    ['Passwortregel', s => { passwordIssue(s, { name: s.slice(0, 100) }); passwordIssue(s.slice(0, 256), { name: s.slice(0, 100), email: s.slice(0, 254) }); }],
    ['E-Mail', s => mail.buildMessage({ from: { name: s, address: 'a@example.org' }, to: 'b@example.org', subject: s, html: s })],
    ['Einladung', s => mail.inviteMail({ email: 'a@example.org', name: s, inviter: s, treeName: s, url: 'https://example.org/', message: s, lang: 'tr' })],
    ['Kalenderdatei', s => calendarFile([{ kind: 'birthday', id: s, names: [s], d: 1, m: 1, y: 1950 }], { name: s })],
    ['Archivname', s => labelOf(s) || labelOf(`vor-${s}.db`)],
  ];
  return { w, ende: () => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

if (!isMainThread) {
  const { normSearch, searchTerms, searchMatches } = await import('../public/js/store.js');
  const { w, ende } = wege();
  w.push(['Suche', s => { normSearch(s); searchMatches(searchTerms('muster anna'), s); }]);
  for (const [, f] of w) f('12.03.1950'); // aufwärmen
  for (const [name, f] of w) {
    for (const [art, text] of Object.entries(TEXTE)) {
      parentPort.postMessage({ name, art });
      const t = performance.now();
      f(text);
      parentPort.postMessage({ name, art, ms: performance.now() - t });
    }
  }
  ende();
  parentPort.postMessage({ fertig: w.length * Object.keys(TEXTE).length });
} else {

test('Bösartige Texte: kein Datum, keine GEDCOM-Datei, keine Kopfzeile, Suche oder Mail hält den Server auf', async () => {
  const GRENZE = 1500; // ms je Aufruf mit 100000 Zeichen; üblich sind unter 50, ohne Schutz viele Minuten
  const w = new Worker(new URL(import.meta.url), { execArgv: ['--disable-warning=ExperimentalWarning'] });
  let jetzt = null, uhr;
  const langsam = [];
  try {
    const n = await new Promise((ok, no) => {
      w.on('error', no);
      w.on('message', m => {
        clearTimeout(uhr);
        if (m.fertig) return ok(m.fertig);
        if (m.ms > GRENZE) langsam.push(`${m.name}, ${m.art}: ${Math.round(m.ms)} ms`);
        jetzt = m;
        uhr = setTimeout(() => no(new Error(`${jetzt.name}, ${jetzt.art}: nach 15 s abgebrochen`)), 15000);
      });
    });
    assert.ok(n > 700, String(n));
  } finally { clearTimeout(uhr); await w.terminate(); }
  assert.deepEqual(langsam, []);
});

test('Datumserkennung: überzähliger Leerraum stört nicht, Langes bleibt als Text lesbar', () => {
  const { normalizeDate, fromGedcom, toGedcom, fmtDate } = dates;
  assert.equal(normalizeDate('  zwischen \n 1940   und\t1950 '), 'zw. 1940 und 1950');
  assert.equal(normalizeDate('1940-01-02 - 1950-03-04'), 'von 02.01.1940 bis 04.03.1950');
  assert.equal(normalizeDate("12 Mart 1940'tan 13 Eylül 1950'ye kadar"), 'von 12.03.1940 bis 13.09.1950');
  const lang = `im Winter nach der großen Ernte, ${viel('so erzählt, ', 150)}etwa 1950`;
  assert.equal(normalizeDate(lang), lang);
  assert.equal(fmtDate(`  ${lang}`, 'tr'), lang);
  assert.equal(fromGedcom(`INT 12 MAR 1950 (${lang})`), '12.03.1950');
  assert.equal(toGedcom('x\n0 @I9@ INDI'), '(x 0 @I9@ INDI)');
});

// ---------- Server ----------

const browser = await launch();
const PW = 'vier-lose-Blaetter-7';
const VON = ip => ({ 'X-Forwarded-For': ip }); // wie vom Reverse Proxy
let u, admin, mit, sicht;
before(async () => {
  u = await umgebung({ env: { FT_TRUST_PROXY: '1', APP_URL: 'https://baum.example.org', MAIL_TRANSPORT: 'file', FT_DAY_LOG: '400000' } });
  admin = await u.als('admin'); mit = await u.als('contributor'); sicht = await u.als('viewer');
});
after(async () => { await browser?.close(); await u?.ende(); });

const sql = fn => { const d = new DatabaseSync(path.join(u.dir, 'familytree.db')); try { return fn(d); } finally { d.close(); } };
/** Offener Link, wie ihn eine frühere Mail enthielte. */
function link(email, kind) {
  const token = crypto.randomBytes(32).toString('base64url');
  sql(d => d.prepare('INSERT INTO tokens (id, user_id, kind, expires_at, created_at) SELECT ?, id, ?, ?, ? FROM users WHERE email = ?')
    .run(auth.sha256(token), kind, new Date(Date.now() + 36e5).toISOString(), new Date().toISOString(), email));
  return token;
}
async function konto(name, role = 'viewer') {
  const email = `${name}@example.test`;
  const r = await admin.post('/api/users/invite', { email, name: `Konto ${name}`, role, profiles: [], person_id: u.info.me.id, send_mail: false });
  const c = client(u.url);
  const ok = await c.post('/api/auth/invite/accept', { token: r.json.invite_url.split('/').pop(), name: `Konto ${name}`, password: PW });
  assert.equal(ok.status, 200, ok.text);
  return { id: r.json.user.id, email, client: c, geraet: geraet(ok) };
}
/** Geräte-Cookie aus einer Antwort als „name=wert“. */
const geraet = r => r.headers.getSetCookie().find(c => c.startsWith(`${auth.DEVICE_COOKIE}=`))?.split(';')[0];
const anmelden = (email, password, ip, cookie) => client(u.url).post('/api/auth/login', { email, password }, { ...VON(ip), ...(cookie ? { Cookie: cookie } : {}) });
const mails = email => { const o = path.join(u.dir, 'outbox'); return fs.existsSync(o) ? fs.readdirSync(o).map(f => fs.readFileSync(path.join(o, f), 'utf8')).filter(t => t.includes(`To: ${email}`) || t.includes(`<${email}>`)) : []; };
const bis = async fn => { for (let i = 0; i < 60 && !fn(); i++) await new Promise(r => setTimeout(r, 50)); };

test('Ein bösartiges Datum hält den Server nicht auf, auch schon gespeicherte nicht', async () => {
  const boese = `ş ve${viel(' ', 1900)}b`;
  const ev = (await mit.post('/api/events', { type: 'RESI', person_id: u.info.me.id, date: '1950' })).json;
  sql(d => { // so stünden sie nach einem Angriff vor diesem Schutz in der Datenbank
    for (let i = 0; i < 20; i++) d.prepare("INSERT INTO events (id, person_id, type, date) VALUES (?, ?, 'BIRT', ?)").run(crypto.randomUUID(), u.info.me.id, boese);
  });
  const flott = async (name, p) => {
    const t = performance.now(), [r] = await Promise.all([p, client(u.url).get('/api/health')]);
    assert.ok(performance.now() - t < 3000, `${name}: ${Math.round(performance.now() - t)} ms`);
    assert.ok(r.status < 500, `${name}: ${r.status} ${r.text}`);
    return r;
  };
  await flott('Ereignis anlegen', mit.post('/api/events', { type: 'RESI', person_id: u.info.me.id, date: boese }));
  await flott('Ausgangswert', mit.put(`/api/events/${ev.id}`, { date: '1951', _base: { date: `ş ve${LEER}b` } }));
  await flott('GEDCOM-Vorschau', admin.post('/api/import/gedcom?dry=1', Buffer.from(`0 HEAD\n0 @I1@ INDI\n1 BIRT\n2 DATE ş ve${LEER}b\n0 TRLR`)));
  await flott('Kalender', sicht.get('/api/calendar'));
  await flott('GEDCOM-Export', admin.get('/api/export/gedcom'));
  assert.ok((await admin.get('/api/tree')).json.events.some(e => e.date === boese), 'gespeicherte Daten bleiben, wie sie sind');
});

test('Bremsschlüssel: IPv6 je /64-Netz, IPv4 je Adresse, ohne Port', () => {
  assert.equal(auth.netKey('2001:db8:1:2:3:4:5:6'), '2001:db8:1:2::/64');
  assert.equal(auth.netKey('2001:DB8:1:2::9'), '2001:db8:1:2::/64');
  assert.equal(auth.netKey('2001:0db8:0001:0002::'), '2001:db8:1:2::/64');
  assert.equal(auth.netKey('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(auth.netKey('fe80::1%eth0'), 'fe80:0:0:0::/64');
  assert.notEqual(auth.netKey('2001:db8:1:2::9'), auth.netKey('2001:db8:1:3::9'));
  for (const a of ['192.0.2.7', '::1', '::ffff:c000:207', '', 'unbekannt']) assert.equal(auth.netKey(a), a);
  auth.configure({ trustProxy: '1' });
  try {
    const von = xff => auth.clientNet({ headers: { 'x-forwarded-for': xff }, socket: { remoteAddress: '127.0.0.1' } });
    assert.deepEqual(['198.51.100.9, 192.0.2.7:51000', '[2001:db8:1:2::9]:443', '[2001:db8:1:2::9]', '::ffff:192.0.2.7'].map(von), ['192.0.2.7', '2001:db8:1:2::/64', '2001:db8:1:2::/64', '192.0.2.7']);
  } finally { auth.configure({ trustProxy: '' }); }
});

test('Bremse: viele wechselnde Adressen kosten weder Rechenzeit noch unbegrenzt Speicher', () => {
  const b = new auth.Throttle({ free: 0 }), t = performance.now();
  for (let i = 0; i < 60000; i++) b.fail(`netz-${i}`);
  assert.ok(performance.now() - t < 2000, `${Math.round(performance.now() - t)} ms`);
  for (let i = 60000; i < 201000; i++) b.fail(`netz-${i}`);
  assert.equal(b.m.size, 200000);
  assert.equal(b.wait('netz-200999'), 1);
});

test('Passwort ändern: Raten mit einer fremden Sitzung wird auch bei wechselnder Adresse gebremst', async () => {
  const k = await konto('sitzung'), s = [];
  for (let i = 0; i < 8; i++) s.push((await k.client.post('/api/auth/password', { old: 'falsch-geraten-1', new: 'drei-blaue-Eimer-9' }, VON(`2001:db8:2:${i}::1`))).status);
  assert.deepEqual([s[0], s.at(-1)], [400, 429]);
  assert.equal((await anmelden(k.email, PW, '198.51.100.30')).status, 200, 'Anmelden bleibt möglich');
});

test('Aussperren: Fremde lösen nur die Bremse für unbekannte Geräte aus, der Inhaber kommt auf seinem weiter hinein', async () => {
  const k = await konto('inhaber'), anderes = await konto('nachbar');
  assert.ok(k.geraet, 'Cookie beim Annehmen der Einladung');
  // Angreifer wechselt die Adresse (je ein eigenes /64-Netz); die Antworten verraten nicht, ob es das Konto gibt
  const antworten = async email => { const s = []; for (let i = 0; i < 23; i++) { const r = await anmelden(email, 'falsch-geraten-1', `2001:db8:0:${i.toString(16)}::1`); s.push(`${r.status} ${r.json.error.replace(/\d+/, 'n')}`); } return s; };
  const [da, nicht] = await Promise.all([antworten(k.email), antworten('gibt-es-nicht@example.test')]);
  assert.match(da.at(-1), /^429/);
  assert.deepEqual(da, nicht);
  assert.equal((await anmelden(k.email, PW, '198.51.100.7')).status, 429, 'unbekanntes Gerät wartet');
  assert.equal((await anmelden(k.email, PW, '198.51.100.7', anderes.geraet)).status, 429, 'das Cookie eines anderen Kontos hilft nicht');
  const [name, wert] = k.geraet.split('='), [nonce, siegel] = wert.split('.');
  for (const x of [nonce, `${nonce}.${siegel.slice(0, -2)}xx`, `${'A'.repeat(22)}.${siegel}`]) assert.equal((await anmelden(k.email, PW, '198.51.100.7', `${name}=${x}`)).status, 429, 'gefälscht');
  const ok = await anmelden(k.email, PW, '198.51.100.7', k.geraet);
  assert.equal(ok.status, 200, ok.text);
  // Der Link aus der E-Mail geht auch auf einem neuen Gerät, und danach ist es bekannt
  const neu = await client(u.url).post('/api/auth/link/redeem', { token: link(k.email, 'login') }, VON('198.51.100.8'));
  assert.equal(neu.status, 200);
  assert.equal((await anmelden(k.email, PW, '198.51.100.8', geraet(neu))).status, 200);
});

test('Bekanntes Gerät: eigene Bremse gegen Durchprobieren, Familien-Tablet mit mehreren Konten, gilt je Passwort', async () => {
  const a = await konto('tablet-a'), b = await konto('tablet-b');
  // Gestohlenes Cookie: trotz ständig neuer Adressen nur wenige Versuche
  const s = [];
  for (let i = 0; i < 8; i++) s.push((await anmelden(b.email, 'falsch-geraten-1', `2001:db8:1:${i}::1`, b.geraet)).status);
  assert.deepEqual([s[0], s.at(-1)], [401, 429]);
  assert.equal((await anmelden(b.email, PW, '198.51.100.20')).status, 200, 'andere Geräte des Kontos merken davon nichts');
  // Beide Konten auf einem Gerät: Beim zweiten Anmelden kommt sein Siegel dazu, das erste bleibt
  const beide = geraet(await anmelden(b.email, PW, '198.51.100.21', a.geraet));
  const wer = (cookie, email) => auth.knownDevice({ headers: { cookie } }, sql(d => d.prepare('SELECT * FROM users WHERE email = ?').get(email)));
  assert.ok(wer(beide, a.email) && wer(beide, a.email) === wer(beide, b.email));
  // Nach einem Passwortwechsel gilt das alte Siegel nicht mehr; das Gerät, an dem es geändert wurde, bekommt gleich ein neues
  const r = await a.client.post('/api/auth/password', { old: PW, new: 'drei-blaue-Eimer-9' }, { Cookie: `${a.client.cookie()}; ${beide}` });
  assert.equal(r.status, 200, r.text);
  assert.equal(wer(beide, a.email), '');
  assert.ok(wer(geraet(r), a.email) && wer(geraet(r), b.email));
  assert.equal(auth.knownDevice({ headers: { cookie: beide } }, null), '');
  // Sitzungen von früher bekommen das Cookie beim stündlichen Vermerk nach, danach nicht noch einmal
  const alt = new Date(Date.now() - 2 * 3600e3).toISOString(), her = () => sql(d => d.prepare('UPDATE sessions SET last_seen_at = ? WHERE user_id = ?').run(alt, b.id));
  her();
  const nach = geraet(await b.client.get('/api/me'));
  assert.ok(wer(nach, b.email));
  her();
  const cookies = (await b.client.get('/api/me', { Cookie: `${b.client.cookie()}; ${nach}` })).headers.getSetCookie();
  assert.deepEqual(cookies.map(c => c.split('=')[0]), [auth.COOKIE]);
});

test('Links anfordern: Fremde entwerten keinen Link, beim Einlösen verfallen alle; Mails kommen in wachsendem Abstand', async () => {
  const k = await konto('links');
  const login = link(k.email, 'login'), reset = link(k.email, 'reset');
  for (const p of ['forgot', 'link']) assert.equal((await client(u.url).post(`/api/auth/${p}`, { email: k.email }, VON('203.0.113.5'))).status, 200);
  await bis(() => mails(k.email).length >= 2);
  assert.equal(mails(k.email).length, 2);
  const g = client(u.url), gilt = async t => (await g.post('/api/auth/reset/check', { token: t })).status;
  assert.equal(await gilt(reset), 200);
  assert.equal((await g.post('/api/auth/link/redeem', { token: login })).status, 200, 'der ältere Anmeldelink gilt noch');
  const offen = kind => sql(d => d.prepare('SELECT count(*) n FROM tokens t JOIN users u ON u.id = t.user_id WHERE u.email = ? AND t.kind = ? AND t.used_at IS NULL').get(k.email, kind).n);
  assert.deepEqual([offen('login'), offen('reset')], [0, 2]);
  assert.equal((await g.post('/api/auth/reset', { token: reset, password: 'sieben-rote-Hocker-3' })).status, 200);
  assert.deepEqual([offen('login'), offen('reset')], [0, 0]);
  // Abstand: 2, 4, 8 … Minuten, nie länger als eine Stunde (Links gelten zwei); nach drei ruhigen Stunden von vorn
  const jetzt = Date.now; let t = jetzt();
  Date.now = () => t;
  try {
    const m = auth.mailPause(), wartet = [];
    for (let i = 0; i < 8; i++) { assert.equal(m.wait('x'), 0); m.fail('x'); wartet.push(m.wait('x') / 60); t += m.wait('x') * 1000; }
    assert.deepEqual(wartet, [2, 4, 8, 16, 32, 60, 60, 60]);
    t += 3 * 3600e3 + 1; m.fail('x');
    assert.equal(m.wait('x'), 120);
  } finally { Date.now = jetzt; }
});

test('Anfordern aus einem IPv6-Netz zählt zusammen', async () => {
  const s = [];
  for (let i = 0; i < 8; i++) s.push((await client(u.url).post('/api/auth/forgot', { email: 'gibt-es-nicht@example.test' }, VON(`2001:db8:77:1::${i + 1}`))).status);
  assert.deepEqual([s[0], s.at(-1)], [200, 429]);
});

test('Links prüfen: Der Token steht im Inhalt der Anfrage, nicht in der Adresse', { skip: !browser && KEIN_BROWSER }, async () => {
  const r = await admin.post('/api/users/invite', { email: 'gast@example.test', name: 'Erna Gast', role: 'viewer', profiles: [], send_mail: false });
  const ein = r.json.invite_url.split('/').pop(), k = await konto('seite'), reset = link(k.email, 'reset');
  const page = await openPage(browser, u.url), adressen = [];
  await page.addInitScript(() => localStorage.removeItem('ft.lang')); // sonst fragt die Passwort-Seite nicht nach der Sprache des Kontos
  page.on('request', q => adressen.push(q.url()));
  await page.goto(`${u.url}/#/invite/${ein}`);
  await page.waitForSelector('#auth input[name=password2]');
  assert.equal(await page.inputValue('#auth input[name=email]'), 'gast@example.test');
  await page.goto('about:blank');
  await page.goto(`${u.url}/#/reset/${reset}`);
  await page.waitForSelector('#auth input[name=password2]');
  await page.context().close();
  assert.deepEqual(adressen.filter(a => /\/(invite|reset)\/check$/.test(a)).length, 2);
  assert.deepEqual(adressen.filter(a => new URL(a).pathname.includes(ein) || new URL(a).pathname.includes(reset)), []);
});

test('Links prüfen: ohne oder mit falschem Token 410, die Angaben nur zum passenden Link', async () => {
  const k = await konto('pruefen'), g = client(u.url), reset = link(k.email, 'reset');
  assert.equal((await g.post('/api/auth/reset/check', { token: reset })).json.email, k.email);
  for (const [p, body] of [['reset', {}], ['invite', { token: reset }], ['reset', { token: ['x'] }], ['reset', { token: 'x'.repeat(43) }]]) assert.equal((await g.post(`/api/auth/${p}/check`, body, VON('203.0.113.9'))).status, 410);
  assert.equal((await g.get(`/api/auth/reset/${reset}`)).status, 404, 'nie in der Adresse: Sie stünde im Protokoll des Proxys');
});

test('Anmeldeseiten: Listen und Objekte statt Text werden abgewiesen, ohne Serverfehler', async () => {
  const g = client(u.url);
  for (const x of [{ toString: 1 }, [DEMO.admin], { a: 1 }, 5, null]) {
    assert.equal((await g.post('/api/auth/login', { email: x, password: DEMO.password }, VON('203.0.113.30'))).status, 401);
    for (const p of ['forgot', 'link']) assert.equal((await g.post(`/api/auth/${p}`, { email: x }, VON(`203.0.113.${40 + (p === 'link') * 10}`))).status, 200);
    assert.equal((await g.post('/api/auth/reset/check', { token: x }, VON('203.0.113.31'))).status, 410);
  }
});

test('Ohne APP_URL: „localhost“ in der Kopfzeile löst keine Mail aus; Proxy ohne FT_TRUST_PROXY steht einmal im Protokoll', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-sicher-')), env = { FT_ADMIN_EMAIL: 'erika@example.org', FT_ADMIN_PASSWORD: 'Drei-Kerne-im-Apfel-7', MAIL_TRANSPORT: 'file' };
  const s = await startServer(dir, { env });
  try {
    const g = client(s.url), post = h => Promise.all(['forgot', 'link'].map(p => g.post(`/api/auth/${p}`, { email: 'erika@example.org' }, h))), o = path.join(dir, 'outbox');
    const zahl = () => (fs.existsSync(o) ? fs.readdirSync(o).length : 0);
    for (const h of [VON('203.0.113.5'), { 'X-Real-IP': '203.0.113.5' }]) assert.deepEqual((await post(h)).map(r => r.status), [200, 200]);
    await new Promise(r => setTimeout(r, 400));
    assert.equal(zahl(), 0);
    await post({}); // wirklich vom selben Rechner
    await bis(() => zahl() === 2);
    assert.equal(zahl(), 2);
    const hinweis = lt('Hinweis: Anfragen von {ip} nennen einen anderen Besucher (X-Forwarded-For). Ist {ip} dein Reverse Proxy, setze FT_TRUST_PROXY auf diese Adresse oder ihr Netz. Sonst hält die App alle Besucher für einen, und wenige falsche Passwörter sperren alle aus.', { ip: '127.0.0.1' });
    assert.equal(s.log().split(hinweis).length - 1, 1, s.log());
  } finally { await s.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
  await client(u.url).get('/api/health', VON('203.0.113.5'));
  assert.ok(!u.log.includes('X-Forwarded-For'), 'mit FT_TRUST_PROXY kein Hinweis');
});

test('Tagesgrenze: Volllaufen wird gebremst, Weitertippen am selben Text nicht, andere Konten merken nichts', async () => {
  const k = await konto('vielschreiber'), x = await konto('unbeteiligt');
  const aufgabe = (c, n) => c.post('/api/batch', { ops: Array.from({ length: n }, (_, i) => ({ op: 'create', entity: 'todos', data: { title: `Aufgabe ${i}`, description: viel('x', 20000) } })) });
  // Langer Text, 60-mal zwischengespeichert: mehr als die Grenze gesendet, im Protokoll nur eine Zeile
  const id = (await x.client.post('/api/todos', { title: 'Erinnerungen' })).json.id;
  for (let i = 1; i <= 60; i++) assert.equal((await x.client.put(`/api/todos/${id}`, { description: viel('Wort ', 300 * i) })).status, 200, String(i));
  const s = [];
  for (let i = 0; i < 8; i++) s.push(await aufgabe(k.client, 4));
  assert.deepEqual([s[0].status, s.at(-1).status], [200, 429]);
  assert.match(s.at(-1).json.error, /morgen/);
  assert.equal(s.at(-1).headers.get('retry-after'), '3600');
  assert.equal((await k.client.get('/api/tree')).status, 200, 'ansehen geht weiter');
  assert.equal((await x.client.post('/api/todos', { title: 'Noch eine' })).status, 200);
  for (let i = 0; i < 8; i++) assert.equal((await aufgabe(admin, 4)).status, 200, 'Administratoren ohne Grenze');
});

test('Eigene Aufgaben: höchstens 1000 je Mitglied', async () => {
  const k = await konto('sammler');
  sql(d => { const st = d.prepare('INSERT INTO todos (id, title, created_by) VALUES (?, ?, ?)'); for (let i = 0; i < 999; i++) st.run(crypto.randomUUID(), 'Aufgabe', k.id); });
  const zwei = await k.client.post('/api/batch', { ops: [1, 2].map(() => ({ op: 'create', entity: 'todos', data: { title: 'x' } })) });
  assert.equal(zwei.status, 409);
  assert.match(zwei.json.error, /1\.000/);
  assert.equal((await k.client.post('/api/todos', { title: 'die letzte' })).status, 200);
  assert.equal((await k.client.post('/api/todos', { title: 'zu viel' })).status, 409);
});

test('Hochgeladenes gilt nie als Skript, Bilder bleiben Bilder', async () => {
  const art = async (name, inhalt) => { const up = await mit.post(`/api/upload?name=${name}`, Buffer.from(inhalt)); assert.equal(up.status, 200, up.text); return (await mit.get(`/${up.json.file}`)).headers; };
  for (const name of ['a.js', 'a.mjs', 'a.html', 'a.css', 'a.json', 'a.webmanifest', 'a.xyz']) {
    const h = await art(name, 'window.__xss = 1');
    assert.deepEqual([h.get('content-type'), h.get('content-disposition'), h.get('x-content-type-options')], ['application/octet-stream', 'attachment', 'nosniff'], name);
  }
  assert.equal((await art('a.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>')).get('content-type'), 'image/svg+xml');
  assert.equal((await art('a.png', 'x')).get('content-type'), 'image/png');
});

test('Hochgeladener Text: Das Ausliefern hält den Server nicht auf', async () => {
  const text = crypto.randomBytes(3e6).toString('base64'); // knapp unter der Grenze für komprimierte Dateien
  const up = await mit.post('/api/upload?name=a.txt', Buffer.from(text));
  const t = performance.now(), r = await mit.get(`/${up.json.file}`, { 'Accept-Encoding': 'br' });
  assert.ok(performance.now() - t < 2000, `${Math.round(performance.now() - t)} ms`); // mit der höchsten Stufe 5 bis 10 s
  assert.equal(r.headers.get('content-encoding'), 'br');
  assert.ok(r.text === text);
});

test('Hochladen: Unmengen winziger Dateien ohne Zuordnung werden gebremst', async () => {
  const k = await konto('dateien', 'contributor');
  assert.equal((await k.client.post('/api/upload?name=a.png', Buffer.from('x'))).status, 200);
  sql(d => { const st = d.prepare("INSERT INTO uploads (file, user_id, size, linked, created_at) VALUES (?, ?, 1, 0, ?)"); for (let i = 0; i < 299; i++) st.run(`media/${crypto.randomUUID()}.bin`, k.id, new Date().toISOString()); });
  assert.equal((await k.client.post('/api/upload?name=b.png', Buffer.from('x'))).status, 429);
  sql(d => d.prepare('UPDATE uploads SET linked = 1 WHERE user_id = ?').run(k.id));
  assert.equal((await k.client.post('/api/upload?name=b.png', Buffer.from('x'))).status, 200, 'zugeordnete zählen nicht');
});

test('GEDCOM-Export: Zeilenumbrüche in Typfeldern und Daten schleusen keine Datensätze ein', async () => {
  const boese = 'x\n0 @I999@ INDI\n1 NAME Eingeschleust /Person/', ich = u.info.me.id;
  const n = await mit.post('/api/names', { person_id: ich, type: boese, first_name: 'Zweitname' });
  assert.equal(n.status, 200, n.text);
  assert.equal(n.json.type, 'x 0 @I999@ INDI 1 NAME Eingeschleust /Person/');
  assert.equal((await mit.post('/api/events', { person_id: ich, type: viel('y', 500), date: boese })).json.type.length, 120);
  // Schon Gespeichertes und Importiertes: unverändert, aber im Export unschädlich
  sql(d => {
    const id = () => crypto.randomUUID();
    d.prepare('INSERT INTO names (id, person_id, type, first_name) VALUES (?, ?, ?, ?)').run(id(), ich, boese, 'Alt');
    d.prepare('INSERT INTO events (id, person_id, type, date) VALUES (?, ?, ?, ?)').run(id(), ich, `EVEN\r${boese}`, boese);
    d.prepare('UPDATE families SET rel_type = ? WHERE man_id = ?').run(boese, ich);
    d.prepare('INSERT INTO media (id, title, file, date) VALUES (?, ?, ?, ?)').run(id(), 'Alt', `media/a.${boese}`, boese);
  });
  const text = (await admin.get('/api/export/gedcom')).text;
  assert.ok(text.includes('Eingeschleust'));
  assert.deepEqual(text.split(/[\r\n]+/).filter(z => /^(0 @I999@|1 NAME Eingeschleust)/i.test(z)), []);
});

}
