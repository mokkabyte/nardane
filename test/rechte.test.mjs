import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { umgebung, DEMO } from './helfer/umgebung.mjs';
import { launch, openPage, KEIN_BROWSER } from './helfer/browser.mjs';
import { passwordIssue } from '../public/js/passwords.js';
import { calendarEntries, calendarFile, nearFamily } from '../lib/calendar.mjs';
import { KENNUNG } from '../public/js/marke.js';

const browser = await launch(); // vor allen Tests: ein await dazwischen meldete die späteren Tests zu spät an
let u, admin, mit, sicht, alle, sichtbar;
before(async () => {
  u = await umgebung(); admin = await u.als('admin'); mit = await u.als('contributor'); sicht = await u.als('viewer');
  alle = (await admin.get('/api/tree')).json; sichtbar = new Set((await mit.get('/api/tree')).json.persons.map(p => p.id));
});
after(async () => { await browser?.close(); await u.ende(); });

test('Mitglieder sehen nur ihren Ausschnitt', () => {
  assert.ok(sichtbar.size > 3 && sichtbar.size < alle.persons.length);
  assert.ok(sichtbar.has(u.info.me.id));
});

test('Verborgene Personen sind auch einzeln und über Medien nicht abrufbar', async () => {
  const fremd = alle.persons.find(p => !sichtbar.has(p.id) && p.photo_id);
  assert.ok(fremd);
  assert.equal((await mit.get(`/api/persons/${fremd.id}`)).status, 404);
  const file = alle.media.find(m => m.id === fremd.photo_id).file.replace(/^media\//, '');
  assert.ok([403, 404].includes((await mit.get(`/media/${file}`)).status));
});

test('Betrachter kann nichts schreiben', async () => {
  const id = u.info.me.id;
  for (const r of [await sicht.post('/api/persons', { first_name: 'X' }), await sicht.put(`/api/persons/${id}`, { nickname: 'X' }), await sicht.del(`/api/persons/${id}`),
    await sicht.post('/api/batch', { ops: [{ op: 'update', entity: 'persons', id, data: { nickname: 'X' } }] }), await sicht.post('/api/upload?name=a.png', { a: 1 })]) assert.ok(r.status >= 400 && r.status < 500, String(r.status));
});

test('Verwaltung nur für Administratoren', async () => {
  for (const p of ['/api/users', '/api/changes', '/api/backups', '/api/profiles', '/api/roles']) for (const c of [mit, sicht]) assert.ok([403, 404].includes((await c.get(p)).status), p);
  for (const c of [mit, sicht]) assert.ok((await c.post('/api/import/json', { format: KENNUNG })).status >= 400);
});

test('Mitwirkende ändern keine fremden Bestandsdaten', async () => {
  const eltern = alle.children.filter(c => c.child_id === u.info.me.id).map(c => alle.families.find(f => f.id === c.family_id))[0];
  const r = await mit.put(`/api/persons/${eltern.man_id}`, { first_name: 'Geändert' });
  assert.ok(r.status >= 400, String(r.status));
  assert.notEqual((await admin.get(`/api/persons/${eltern.man_id}`)).json.first_name, 'Geändert');
});

// ---------- Links, Geräte, Passwörter, private Personen, endgültiges Löschen, Kalender, CSP, Funkloch ----------

/** Einmal-Link direkt in der Datenbank anlegen (so, wie ihn die Mail enthielte) → Klartext-Token. */
function link(email, kind) {
  const token = crypto.randomBytes(32).toString('base64url');
  const d = new DatabaseSync(path.join(u.dir, 'familytree.db'));
  try {
    d.prepare('INSERT INTO tokens (id, user_id, kind, expires_at, created_at) SELECT ?, id, ?, ?, ? FROM users WHERE email = ?')
      .run(crypto.createHash('sha256').update(token).digest('hex'), kind, new Date(Date.now() + 36e5).toISOString(), new Date().toISOString(), email);
  } finally { d.close(); }
  return token;
}
const tokenOf = r => r.json.invite_url.split('/').pop();
const resetGilt = async token => (await u.gast().get(`/api/auth/reset/${token}`)).status;
const einloesen = async token => (await u.gast().post('/api/auth/link/redeem', { token })).status;
/** Neues aktives Konto (eingeladen und angenommen) → { id, email, password, client } */
async function konto(name, role = 'viewer') {
  const email = `${name}@example.test`, password = 'vier-lose-Blaetter-7';
  const r = await admin.post('/api/users/invite', { email, name: `Konto ${name}`, role, profiles: [], person_id: u.info.me.id, send_mail: false });
  const c = u.gast();
  assert.equal((await c.post('/api/auth/invite/accept', { token: tokenOf(r), name: 'Neues Konto', password })).status, 200);
  return { id: r.json.user.id, email, password, client: c };
}

test('Geänderte E-Mail-Adresse entwertet alle bisherigen Links', async () => {
  const r = await admin.post('/api/users/invite', { email: 'tante@falsch.test', name: 'Tante', role: 'viewer', profiles: [], send_mail: false });
  const alt = tokenOf(r), id = r.json.user.id;
  assert.equal((await u.gast().get(`/api/auth/invite/${alt}`)).status, 200);
  const nach = await admin.put(`/api/users/${id}`, { email: 'tante@richtig.test' });
  assert.equal(nach.status, 200);
  assert.equal(nach.json.status, 'invited');
  assert.equal(nach.json.invite, null); // Liste zeigt „Keine gültige Einladung“
  assert.equal((await u.gast().get(`/api/auth/invite/${alt}`)).status, 410);
  assert.equal((await u.gast().post('/api/auth/invite/accept', { token: alt, name: 'Fremd', password: 'vier-lose-Blaetter-7' })).status, 410);
  const neu = await admin.post(`/api/users/${id}/resend`, { send_mail: false });
  assert.equal((await u.gast().get(`/api/auth/invite/${tokenOf(neu)}`)).status, 200);
  // Nur der Name geändert: Die Einladung bleibt gültig
  await admin.put(`/api/users/${id}`, { name: 'Tante Neu', email: 'tante@richtig.test' });
  assert.equal((await u.gast().get(`/api/auth/invite/${tokenOf(neu)}`)).status, 200);
  // Passwort-Link eines aktiven Kontos ebenso
  const k = await konto('adresse');
  const reset = link(k.email, 'reset');
  assert.equal(await resetGilt(reset), 200);
  await admin.put(`/api/users/${k.id}`, { email: 'adresse-neu@example.test' });
  assert.equal(await resetGilt(reset), 410);
});

test('Passwortwechsel und „Alle Sitzungen beenden“ entwerten offene Anmelde- und Passwort-Links, Einladungen nicht', async () => {
  const k = await konto('links');
  assert.equal(await einloesen(link(k.email, 'login')), 200); // Gegenprobe: ohne Passwortwechsel gilt der Link
  let login = link(k.email, 'login'), reset = link(k.email, 'reset');
  assert.equal((await k.client.post('/api/auth/password', { old: k.password, new: 'drei-blaue-Eimer-9' })).status, 200);
  assert.equal(await einloesen(login), 410);
  assert.equal(await resetGilt(reset), 410);
  login = link(k.email, 'login');
  assert.equal((await u.gast().post('/api/auth/reset', { token: link(k.email, 'reset'), password: 'sieben-rote-Hocker-3' })).status, 200);
  assert.equal(await einloesen(login), 410);
  login = link(k.email, 'login'); reset = link(k.email, 'reset');
  assert.equal((await admin.post(`/api/users/${k.id}/logout-all`)).status, 200);
  assert.equal(await einloesen(login), 410);
  assert.equal(await resetGilt(reset), 410);
  const ein = await admin.post('/api/users/invite', { email: 'offen@example.test', name: 'Offen', role: 'viewer', profiles: [], send_mail: false });
  await admin.post(`/api/users/${ein.json.user.id}/logout-all`);
  assert.equal((await u.gast().get(`/api/auth/invite/${tokenOf(ein)}`)).status, 200);
});

test('Andere Geräte abmelden: jeder nur das eigene Konto, dieses Gerät bleibt angemeldet', async () => {
  const k = await konto('geraete'), fremd = await konto('unbeteiligt');
  const handy = u.gast(), tablet = u.gast();
  await handy.login(k.email, k.password); await tablet.login(k.email, k.password);
  const login = link(k.email, 'login');
  const r = await handy.post('/api/auth/logout-others', { id: fremd.id, user_id: fremd.id }); // fremde Kennung wirkt nie
  assert.deepEqual([r.status, r.json], [200, { ok: true, ended: 2 }]); // Einladungs-Gerät und Tablet
  assert.equal((await handy.get('/api/me')).status, 200);
  assert.equal((await tablet.get('/api/me')).status, 401);
  assert.equal((await fremd.client.get('/api/me')).status, 200);
  assert.equal(await einloesen(login), 410);
  assert.equal((await handy.post('/api/auth/logout-others')).json.ended, 0);
  assert.equal((await u.gast().post('/api/auth/logout-others')).status, 401);
});

test('Passwortregeln: bekannte Muster abgelehnt, gute Passwörter weiter erlaubt', () => {
  const ctx = { email: 'x@y.example', name: 'Test' };
  for (const pw of ['12345678a', 'a12345678', '87654321a', '1q2w3e4r', '1q2w3e4r5t', '1234567890ab', 'aile2026', 'Atatürk1923', 'ataturk1', 'Türkei2026']) assert.ok(passwordIssue(pw, ctx), pw);
  assert.ok(passwordIssue('1234567890ab', { ...ctx, admin: true }));
  for (const pw of ['drei-blaue-Eimer-9', 'Karpuz12345Yaz', 'kiraz1967ev', 'mavi-kedi-71', '19671234kedi', 'Tulpe#5678x']) assert.equal(passwordIssue(pw, ctx), null, pw);
});

test('Private Personen: Mitglieder exportieren sie nie, Administratoren nur auf Wunsch', async () => {
  const k = await konto('export');
  const rolle = (await admin.post('/api/roles', { name: 'Export', can_export: true })).json;
  const prof = (await admin.get('/api/profiles')).json.find(p => p.name === 'Ganzer Stammbaum');
  assert.equal((await admin.put(`/api/users/${k.id}`, { role: rolle.id, profiles: [prof.id] })).status, 200);
  const neu = (await admin.post('/api/batch', { ops: [
    { op: 'create', entity: 'persons', data: { first_name: 'Geheimer', last_name: 'Privatmann', gender: 'M', is_private: 1, notes: 'nur für uns' } },
    { op: 'create', entity: 'persons', data: { first_name: 'Offene', last_name: 'Partnerin', gender: 'F' } },
    { op: 'create', entity: 'persons', data: { first_name: 'Offenes', last_name: 'Kind', gender: 'U' } },
    { op: 'create', entity: 'families', data: { man_id: '$0', woman_id: '$1', rel_type: 'married', notes: 'Familiengeheimnis' } },
    { op: 'create', entity: 'children', data: { family_id: '$3', child_id: '$2' } },
    { op: 'create', entity: 'places', data: { name: 'Geheimort' } },
    { op: 'create', entity: 'events', data: { person_id: '$0', type: 'BIRT', date: '5.5.1980', place_id: '$5' } },
    { op: 'create', entity: 'events', data: { family_id: '$3', type: 'MARR', date: '6.6.2006' } },
    { op: 'create', entity: 'names', data: { person_id: '$0', last_name: 'Tarnname' } },
  ] })).json;
  const [priv, , kind, fam] = neu.map(x => x.id);
  assert.ok((await k.client.get('/api/tree')).json.persons.some(p => p.id === priv)); // sichtbar bleibt sie (Hinweis am Häkchen)
  const j = await k.client.get('/api/export/json');
  assert.equal(j.status, 200);
  for (const text of [j.text, (await k.client.get('/api/export/gedcom')).text, (await k.client.get('/api/export/gedcom?private=1')).text]) assert.doesNotMatch(text, /Privatmann|nur für uns|Tarnname|Familiengeheimnis|Geheimort|06\.06\.2006|6 JUN 2006/);
  assert.ok(!j.text.includes(priv));
  assert.equal(j.json.families.find(x => x.id === fam).man_id, null);
  assert.ok(j.json.children.some(c => c.family_id === fam && c.child_id === kind)); // die übrige Familie bleibt verbunden
  assert.ok(j.json.events.length > 100 && j.json.places.length >= 9);
  // Administrator: ohne Angabe vollständig, mit private=0 ohne; JSON ist die vollständige Sicherung
  assert.match((await admin.get('/api/export/gedcom')).text, /Privatmann/);
  assert.doesNotMatch((await admin.get('/api/export/gedcom?private=0')).text, /Privatmann/);
  assert.match((await admin.get('/api/export/json')).text, /Privatmann/);
});

test('Datei eines gelöschten Mediums endgültig löschen – nur Admin, nur ungenutzt, danach kein Rückgängig', async () => {
  const datei = async name => (await admin.call('POST', `/api/upload?name=${name}.txt`, Buffer.from(`Inhalt ${name}`))).json.file;
  const liegt = f => fs.existsSync(path.join(u.dir, f));
  const loesche = async id => {
    assert.equal((await admin.del(`/api/media/${id}`)).status, 200);
    return (await admin.get('/api/changes?limit=20')).json.find(c => c.entity === 'media' && c.action === 'delete' && c.before.id === id);
  };
  const a = await datei('eins'), klein = await datei('klein'), b = await datei('zwei');
  const m1 = (await admin.post('/api/media', { title: 'Weg damit', file: a, thumb: klein, mime: 'text/plain' })).json;
  const m2 = (await admin.post('/api/media', { title: 'Geteilt 1', file: b, mime: 'text/plain' })).json;
  await admin.post('/api/media', { title: 'Geteilt 2', file: b.toUpperCase().replace('MEDIA/', 'media/'), mime: 'text/plain' });
  const c1 = await loesche(m1.id);
  assert.equal(c1.can_undo, true);
  assert.ok(!c1.file_purged);
  assert.ok(liegt(a), 'nie automatisch gelöscht');
  for (const c of [mit, sicht]) assert.equal((await c.post(`/api/changes/${c1.id}/purge-file`)).status, 403);
  assert.ok(liegt(a));
  assert.equal((await admin.post(`/api/changes/${c1.id}/purge-file`)).status, 200);
  assert.ok(!liegt(a) && !liegt(klein));
  const nach = (await admin.get('/api/changes?limit=20')).json;
  const zeile = nach.find(c => c.id === c1.id);
  assert.deepEqual([zeile.can_undo, zeile.file_purged], [false, true]);
  assert.ok(nach.some(c => c.summary === 'Datei endgültig gelöscht: Weg damit'));
  const r = await admin.post(`/api/changes/${c1.batch_id}/undo`);
  assert.equal(r.status, 409);
  assert.match(r.json.error, /endgültig gelöscht/);
  assert.equal((await admin.get(`/api/media/${m1.id}`)).status, 404);
  assert.equal((await admin.post(`/api/changes/${c1.id}/purge-file`)).status, 409); // zweimal geht nicht
  // Dieselbe Datei (andere Schreibweise) gehört noch zu einem Medium: bleibt, und „Rückgängig“ geht weiter
  const c2 = await loesche(m2.id);
  assert.equal((await admin.post(`/api/changes/${c2.id}/purge-file`)).status, 409);
  assert.ok(liegt(b));
  assert.equal((await admin.post(`/api/changes/${c2.batch_id}/undo`)).status, 200);
  // Nur Einträge „Medium gelöscht“ sind möglich
  const andere = nach.find(c => c.entity === 'media' && c.action === 'create');
  for (const id of [andere.id, 999999, 'abc']) assert.equal((await admin.post(`/api/changes/${id}/purge-file`)).status, 404, String(id));
});

test('Endgültig löschen: Umwege im Pfad und Internetadressen aus fremden GEDCOM-Dateien', async () => {
  const datei = async name => (await admin.call('POST', `/api/upload?name=${name}.txt`, Buffer.from(`Inhalt ${name}`))).json.file;
  const liegt = f => fs.existsSync(path.join(u.dir, f));
  const medium = async (title, file) => (await admin.post('/api/media', { title, file, mime: 'text/plain' })).json;
  const loesche = async id => {
    assert.equal((await admin.del(`/api/media/${id}`)).status, 200);
    return (await admin.get('/api/changes?limit=20')).json.find(c => c.entity === 'media' && c.action === 'delete' && c.before.id === id);
  };
  const purge = async c => (await admin.post(`/api/changes/${c.id}/purge-file`)).status;
  const a = await datei('umweg'), name = a.replace(/^media\//, '');
  const echt = await medium('Echt', a);
  for (const f of [`media/x/../${name}`, `media/./${name.toUpperCase()}`, `./media/${name}/`]) {
    assert.equal(await purge(await loesche((await medium('Umweg', f)).id)), 409, f);
    assert.ok(liegt(a), `${f}: Datei wird noch gebraucht`);
  }
  // Niemand braucht sie mehr: löschen geht, und „Rückgängig“ erkennt sie auch in der anderen Schreibweise
  const c1 = await loesche(echt.id);
  const c2 = await loesche((await medium('Umweg 2', `media/x/../${name}`)).id);
  assert.equal(await purge(c2), 200);
  assert.ok(!liegt(a));
  const r = await admin.post(`/api/changes/${c1.batch_id}/undo`);
  assert.equal(r.status, 409);
  assert.match(r.json.error, /endgültig gelöscht/);
  // Internetadresse und eingebettetes Bild: nichts zu löschen, „Rückgängig“ bleibt möglich
  for (const f of ['https://example.test/foto.jpg', 'HTTP://example.test/foto.jpg', 'data:text/plain,Hallo']) {
    const c = await loesche((await medium('Netzfoto', f)).id);
    assert.equal(await purge(c), 404, f);
    assert.equal((await admin.post(`/api/changes/${c.batch_id}/undo`)).status, 200, f);
  }
});

// ---------- Kalender ----------

const entfalten = t => t.replace(/\r\n /g, '').split('\r\n').filter(Boolean);
const uids = t => entfalten(t).filter(z => z.startsWith('UID:birthday-')).map(z => z.slice('UID:birthday-'.length).split('@')[0]);

test('Kalender: nur angemeldet und nur aus dem eigenen Ausschnitt', async () => {
  for (const p of ['/api/calendar', '/api/calendar.ics', '/api/calendar.ics?scope=near']) assert.equal((await u.gast().get(p)).status, 401, p);
  const r = await sicht.get('/api/calendar.ics?scope=all'); // auch Betrachter ohne Exportrecht
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /^text\/calendar/);
  assert.match(r.headers.get('content-disposition'), /^attachment; .*\.ics$/);
  const ids = uids(r.text);
  assert.ok(ids.length > 3);
  assert.deepEqual(ids.filter(id => !sichtbar.has(id)), []);
  assert.ok(uids((await admin.get('/api/calendar.ics?scope=all')).text).length > ids.length);
  const n = (await sicht.get('/api/calendar')).json;
  assert.equal(n.all, entfalten(r.text).filter(z => z === 'BEGIN:VEVENT').length);
  assert.ok(n.near > 0 && n.near < n.all, JSON.stringify(n));
  assert.deepEqual(uids((await sicht.get('/api/calendar.ics?scope=near')).text).filter(id => !ids.includes(id)), []);
  // Türkisch über den Link (er kann keine Sprach-Kopfzeile mitschicken)
  assert.match(entfalten((await sicht.get('/api/calendar.ics?scope=all&lang=tr')).text).join('\n'), /doğum günü/);
});

test('Kalender: Regeln für Personen und Daten', () => {
  const p = (id, x = {}) => ({ id, first_name: id, last_name: 'Muster', gender: 'U', ...x });
  const ev = (person_id, date, type = 'BIRT') => ({ id: `e${person_id}${type}`, person_id, type, date });
  const data = {
    persons: [p('normal'), p('tot'), p('ungenau'), p('ersatz'), p('privat', { is_private: 1 }), p('anonym', { anonymized: 1 }), p('schalt'), p('baby'), p('frau'), p('ex'), p('ohneName', { first_name: '', last_name: '' })],
    families: [{ id: 'ehe', man_id: 'normal', woman_id: 'frau', rel_type: 'married' }, { id: 'exehe', man_id: 'normal', woman_id: 'ex', rel_type: 'divorced' },
      { id: 'div', man_id: 'schalt', woman_id: 'ex', rel_type: 'married' }, { id: 'privehe', man_id: 'privat', woman_id: 'schalt', rel_type: 'married' }],
    children: [],
    events: [ev('normal', '12.03.1950'), ev('tot', '01.02.1950'), ev('tot', '2001', 'DEAT'), ev('ungenau', 'um 1960'), ev('ersatz', '01.07.1928'), ev('privat', '03.03.1980'), ev('anonym', '04.04.1980'),
      ev('schalt', '29.02.1988'), ev('baby', '31.12.2026'), ev('ohneName', '05.05.1990'),
      ...[['ehe', '10.10.1975'], ['exehe', '11.11.1970'], ['div', '12.12.1999'], ['privehe', '01.09.2010']].map(([family_id, date]) => ({ id: `m${family_id}`, family_id, type: 'MARR', date })),
      { id: 'dd', family_id: 'div', type: 'DIV', date: '' }],
  };
  const now = new Date(2026, 11, 31, 12);
  const list = calendarEntries(data, { now });
  assert.deepEqual(list.map(x => `${x.kind} ${x.id}`), ['birthday schalt', 'birthday normal', 'wedding ehe', 'birthday baby']);
  const t = calendarFile(list, { now, name: 'Test' });
  const block = id => entfalten(t).join('\n').split('BEGIN:VEVENT').find(b => b.includes(`-${id}@`));
  assert.match(block('normal'), /DTSTART;VALUE=DATE:20260312\nDTEND;VALUE=DATE:20260313\nRRULE:FREQ=YEARLY\nSUMMARY:normal Muster – Geburtstag \(geb\. 1950\)/);
  assert.match(block('baby'), /DTSTART;VALUE=DATE:20261231\nDTEND;VALUE=DATE:20270101\n/);
  // 29. Februar: letzter Tag im Februar (28. in gewöhnlichen, 29. in Schaltjahren)
  assert.match(block('schalt'), /DTSTART;VALUE=DATE:20260228\nDTEND;VALUE=DATE:20260301\nRRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1\n/);
  assert.match(calendarFile(list, { now: new Date(2028, 5, 1) }), /DTSTART;VALUE=DATE:20280229\r\nDTEND;VALUE=DATE:20280301/);
  assert.match(block('ehe'), /SUMMARY:normal Muster & frau Muster – Hochzeitstag \(seit 1975\)/);
  assert.match(calendarFile(list, { now, lang: 'tr' }), /evlilik yıl dönümü/);
  // Erneutes Herunterladen: gleiche Kennungen
  const kennungen = x => entfalten(x).filter(z => z.startsWith('UID'));
  assert.deepEqual(kennungen(calendarFile(list, { now: new Date(2027, 3, 3) })), kennungen(t));
});

test('Kalender: Dateiformat nach RFC 5545 (CRLF, 75 Oktette, Maskierung)', () => {
  const name = `Şükrü Çağrı, der „Ältere“; \\ ${'ığüşöç'.repeat(20)}\nzweite Zeile`;
  const t = calendarFile([{ kind: 'birthday', id: 'x1', names: [name], d: 1, m: 5, y: 1990 }], { name: 'A, B; C', now: new Date(2026, 0, 2) });
  assert.ok(t.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n') && t.endsWith('\r\nEND:VCALENDAR\r\n'));
  assert.equal(t.replace(/\r\n/g, '').includes('\n'), false);
  for (const z of t.split('\r\n')) assert.ok(Buffer.byteLength(z) <= 75, z);
  const s = entfalten(t);
  assert.ok(s.includes('X-WR-CALNAME:A\\, B\\; C'));
  assert.ok(s.some(z => z.startsWith('SUMMARY:Şükrü Çağrı\\, der „Ältere“\\; \\\\ ') && z.includes('\\nzweite Zeile') && z.includes('ığüşöç'.repeat(20))), s.join('\n'));
});

test('Kalender: nahe Familie bis zum 3. Grad mit Partnern und Schwiegerfamilie, ohne Cousins', () => {
  const fam = [['uropa', 'uroma', ['opa', 'grossonkel']], ['opa', 'oma', ['vater', 'onkel']], ['onkel', 'tante', ['cousin']], ['vater', 'mutter', ['ich', 'schwester']], ['schwager', 'schwester', ['nichte']],
    ['ich', 'frau', ['kind']], ['kind', 'schwiegerkind', ['enkel']], ['svater', 'smutter', ['frau', 'sbruder']], ['grossonkel', null, ['ferner']], ['nichte', null, ['grossnichte']]];
  const data = { families: fam.map(([man_id, woman_id], i) => ({ id: i, man_id, woman_id })), children: fam.flatMap(([, , ks], i) => ks.map(child_id => ({ family_id: i, child_id }))) };
  const jeder = new Set(fam.flatMap(([a, b, ks]) => [a, b, ...ks]).filter(Boolean));
  const nah = nearFamily(data, 'ich');
  assert.deepEqual([...jeder].filter(x => !nah.has(x)).sort(), ['cousin', 'ferner', 'grossnichte', 'grossonkel']);
});

// ---------- Im Browser ----------

const skip = !browser && KEIN_BROWSER;
async function seite(rolle, opt = {}) {
  const page = await openPage(browser, u.url, { email: DEMO[rolle], password: DEMO.password, ...opt });
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', e => { window.__csp.push(`${e.effectiveDirective} ${e.blockedURI}`); });
    window.print = () => { (top.__druck ||= []).push(document.title); };
  });
  return page;
}
const zeige = async (page, hash) => { await page.goto(`${u.url}/${hash}`); await page.waitForSelector('#view > *'); };

test('CSP: Kopfzeile nur an der Startseite, auch bei 304 und auf Unterseiten', async () => {
  const g = u.gast();
  const r = await g.get('/');
  const csp = r.headers.get('content-security-policy');
  const hash = crypto.createHash('sha256').update(/<script>([\s\S]*?)<\/script>/.exec(r.text)[1]).digest('base64');
  assert.ok(csp.includes(`script-src 'self' 'sha256-${hash}' `), csp);
  for (const d of ["object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'self'"]) assert.ok(csp.includes(d), d);
  assert.doesNotMatch(csp, /unsafe|default-src|style-src|img-src|connect-src|frame-src/);
  const n = await g.get('/', { 'If-None-Match': r.headers.get('etag') });
  assert.deepEqual([n.status, n.headers.get('content-security-policy')], [304, csp]);
  assert.equal((await g.get('/irgendeine/seite')).headers.get('content-security-policy'), csp);
  for (const p of ['/js/app.js', '/api/health']) assert.equal((await g.get(p)).headers.get('content-security-policy'), "frame-ancestors 'self'", p);
});

test('CSP im Browser: Druck, Diagramm, HTML-Export und Karte laufen, eingeschleuste Skripte nicht', { skip }, async () => {
  const page = await seite('admin');
  await zeige(page, `#/reports?type=person&person=${u.info.me.id}`);
  await page.click('[data-act=print]');
  assert.equal(await page.evaluate(() => window.__druck?.length), 1);
  const [html] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=html]')]);
  assert.match(html.suggestedFilename(), /\.html$/);
  await zeige(page, `#/charts?type=pedigree&person=${u.info.me.id}`);
  await page.click('[data-exp=print]');
  await page.click('.modal-foot .primary'); // Papierformat bestätigen
  await page.waitForFunction(() => window.__druck?.length >= 2, null, { timeout: 10000 });
  const rahmen = page.frames().find(f => f !== page.mainFrame());
  assert.equal(await rahmen.evaluate(() => getComputedStyle(document.querySelector('svg')).display), 'block'); // Druckstile gelten trotz geerbter CSP
  assert.deepEqual(await rahmen.evaluate(() => window.__csp), []);
  // Karte: Leaflet wird angefordert statt blockiert (Netz im Test abgeklemmt)
  const angefragt = [];
  await page.route('https://unpkg.com/**', r => { angefragt.push(r.request().url()); return r.abort(); });
  await zeige(page, '#/places');
  await page.waitForTimeout(500);
  assert.ok(angefragt.some(x => /leaflet@1\.9\.4\/dist\/leaflet\.js$/.test(x)), String(angefragt));
  assert.deepEqual(await page.evaluate(() => window.__csp), []);
  // Gegenprobe
  await page.evaluate(() => {
    const d = document.createElement('div');
    d.innerHTML = '<img src="/gibtsnicht.png" onerror="window.__boese = 1">';
    document.body.append(d);
    const s = document.createElement('script'); s.textContent = 'window.__boese = 2'; document.body.append(s);
    const f = document.createElement('script'); f.src = 'https://unpkg.com/irgendwas@1/x.js'; document.body.append(f);
  });
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => window.__boese), undefined);
  assert.equal((await page.evaluate(() => window.__csp)).length, 3);
  await page.context().close();
});

test('Laden gescheitert: „Erneut versuchen“ funktioniert auch unter der CSP', { skip }, async () => {
  const page = await seite('viewer', { device: 'handy' });
  let kaputt = true;
  await page.route('**/api/tree', r => (kaputt ? r.fulfill({ status: 500, json: { error: 'Serverfehler' } }) : r.continue()));
  await page.goto(`${u.url}/#/home`);
  await page.waitForSelector('#boot [data-retry]');
  kaputt = false;
  await page.click('#boot [data-retry]');
  await page.waitForSelector('.home-hero');
  await page.context().close();
});

test('Funkloch: Hauptansichten sind vorgeladen, andere bieten „Erneut versuchen“ und kommen von selbst zurück', { skip }, async () => {
  const page = await seite('contributor', { device: 'handy' });
  const vorgeladen = page.waitForResponse(r => r.url().endsWith('/js/views/suggestions.js'), { timeout: 15000 });
  await zeige(page, '#/home');
  await vorgeladen; // letzte der Hauptansichten
  await page.waitForTimeout(300);
  await page.context().setOffline(true);
  await page.evaluate(() => { location.hash = '#/media'; });
  await page.waitForSelector('#md-grid');
  await page.evaluate(() => { location.hash = '#/sources'; });
  await page.waitForSelector('[data-load-failed]');
  assert.doesNotMatch(await page.textContent('#view'), /Failed to fetch|http/); // keine englische Technikmeldung
  await page.click('[data-retry]');
  await page.waitForSelector('.toast.error');
  assert.equal(await page.locator('[data-load-failed]').count(), 1); // ohne Netz nicht auf die Fehlerseite des Browsers
  await page.context().setOffline(false);
  await page.waitForSelector('[data-load-failed]', { state: 'detached', timeout: 10000 });
  await page.waitForSelector('.view-sources > *');
  assert.match(page.url(), /#\/sources$/);
  await page.context().close();
});

test('Diagramm-Export verdeckt private Personen, der Bildschirm nicht', { skip }, async () => {
  const kind = alle.children.find(c => alle.families.some(f => f.id === c.family_id && [f.man_id, f.woman_id].includes(u.info.me.id))).child_id;
  await admin.put(`/api/persons/${kind}`, { first_name: 'Verdine', last_name: 'Heim', is_private: 1 });
  await admin.post('/api/events', { person_id: kind, type: 'BIRT', date: '17.08.1999' });
  const page = await seite('admin');
  await zeige(page, `#/charts?type=descendants&person=${u.info.me.id}&gens=2`);
  assert.match(await page.textContent('.ch-paper'), /Verdine/);
  const svg = await page.evaluate(async ({ ich, kind: k }) => {
    const m = await import(document.querySelector('script[type=module][src]').getAttribute('src').replace('app.js', 'views/charts.js'));
    const out = {};
    for (const type of ['descendants', 'timeline', 'fan', 'relation']) out[type] = (await m.buildExport({ type, person: type === 'fan' ? k : ich, person2: k, gens: 2, down: 1, orient: 'v', angle: 180, tl: 'desc', dates: true, places: true, photos: true, color: 'gender', title: true })).svg;
    return out;
  }, { ich: u.info.me.id, kind });
  for (const [type, s] of Object.entries(svg)) assert.doesNotMatch(s, /Verdine|Heim|17\.08\.1999/, type);
  assert.match(svg.descendants, /Private/);
  const [bild] = await Promise.all([page.waitForEvent('download'), page.click('[data-exp=svg]')]);
  assert.doesNotMatch(fs.readFileSync(await bild.path(), 'utf8'), /Verdine|17\.08\.1999/);
  assert.match(await page.textContent('.ch-paper'), /Verdine/); // danach wieder wie vorher
  // Einstellungen: „Private Personen einbeziehen“ ist aus, Link und Hinweis passen dazu
  await zeige(page, '#/settings');
  assert.equal(await page.isChecked('#st-ged-priv'), false);
  assert.match(await page.getAttribute('#st-ged', 'href'), /private=0/);
  assert.match(await page.textContent('#st-ged-privhint'), /2 private Personen fehlen/);
  await page.check('#st-ged-priv');
  assert.doesNotMatch(await page.getAttribute('#st-ged', 'href'), /private/);
  assert.equal(await page.isVisible('#st-ged-privhint'), false);
  await page.context().close();
});

test('Oberfläche: Kalender laden, Geräte abmelden, ehrliche Fotoregel', { skip }, async () => {
  const anderes = u.gast();
  await anderes.login(DEMO.contributor, DEMO.password);
  const page = await seite('contributor', { device: 'handy' });
  await zeige(page, '#/settings');
  assert.doesNotMatch(await page.textContent('.st-rights'), /Fotos von[^.]*(Korrektur|Ergänzung)/); // dafür gibt es einen eigenen Weg:
  assert.match(await page.textContent('.st-rights'), /„Foto schicken“/);
  await page.click('#st-cal');
  const [ics] = await Promise.all([page.waitForEvent('download'), page.click('[data-scope=near]')]);
  assert.match(ics.suggestedFilename(), /\.ics$/);
  assert.match(fs.readFileSync(await ics.path(), 'utf8'), /^BEGIN:VCALENDAR\r\n/);
  await zeige(page, '#/reports?type=calendar');
  await page.click('[data-act=ics]');
  await page.waitForSelector('.modal [data-scope=all]');
  await page.goto(`${u.url}/#/settings`);
  await page.reload();
  await page.click('#st-others');
  await page.click('.modal-foot .primary');
  await page.waitForSelector('.toast.ok');
  assert.equal((await anderes.get('/api/me')).status, 401);
  assert.equal((await page.request.get(`${u.url}/api/me`)).status(), 200);
  await page.context().close();
});

test('Oberfläche: nach korrigierter Adresse gleich einen neuen Einladungslink anbieten', { skip }, async () => {
  const r = await admin.post('/api/users/invite', { email: 'oma@falsch.test', name: 'Oma Beispiel', role: 'viewer', profiles: [], person_id: u.info.me.id, send_mail: false });
  const page = await seite('admin');
  await zeige(page, '#/users');
  const zeile = page.locator('tr[data-uid]', { hasText: 'Oma Beispiel' });
  await zeile.locator('[data-menu]').click();
  await page.locator('.pop-menu button').first().click();
  await page.waitForFunction(() => document.activeElement?.name === 'name'); // der Dialog setzt den Fokus kurz nach dem Öffnen (und scrollt dabei)
  await page.fill('.modal [name=email]', 'oma@richtig.test');
  await page.click('.modal-foot .primary');
  await page.locator('.modal', { hasText: 'gilt nicht mehr' }).waitFor();
  await zeile.locator('.chip', { hasText: 'Keine gültige Einladung' }).waitFor();
  await page.click('.modal-foot .primary');
  const neu = (await page.locator('#ir-url').inputValue()).split('/').pop();
  assert.notEqual(neu, tokenOf(r));
  assert.equal((await u.gast().get(`/api/auth/invite/${neu}`)).status, 200);
  await page.context().close();
});

test('Oberfläche: Datei eines gelöschten Fotos im Änderungsprotokoll endgültig löschen', { skip }, async () => {
  const bild = (await admin.get('/api/tree')).json.media.find(m => /^media\/demo-/.test(m.file));
  await admin.del(`/api/media/${bild.id}`);
  const page = await seite('admin');
  await zeige(page, '#/history');
  const vorgang = page.locator('.hist-group', { hasText: `Medium: ${bild.title}` }).first();
  await vorgang.locator('.hg-title').click();
  await page.click('[data-purge]');
  await page.waitForSelector('.modal .hr-preview img');
  await page.click('.modal-foot .btn:not(.danger)'); // Abbrechen ändert nichts
  assert.equal(fs.existsSync(path.join(u.dir, bild.file)), true);
  await page.click('[data-purge]');
  await page.click('.modal-foot .danger');
  await vorgang.getByText('nicht mehr rückgängig zu machen').waitFor();
  assert.equal(await vorgang.locator('[data-purge], [data-undo]').count(), 0);
  assert.equal(fs.existsSync(path.join(u.dir, bild.file)), false);
  // Internetadresse: ansehen ja, löschen nein
  const netz = (await admin.post('/api/media', { title: 'Bild im Netz', file: 'https://example.test/bild.jpg', mime: 'image/jpeg' })).json;
  await admin.del(`/api/media/${netz.id}`);
  await page.click('#hi-reload');
  const extern = page.locator('.hist-group', { hasText: 'Medium: Bild im Netz' }).first();
  await extern.locator('.hg-title').click();
  await extern.getByText('Datei ansehen').waitFor();
  assert.equal(await extern.locator('[data-purge]').count(), 0);
  await page.context().close();
});

test('Leerer Stammbaum: „Erste Person“ öffnet den Dialog auch unter der CSP', { skip }, async () => {
  assert.equal((await admin.post('/api/import/json', { format: KENNUNG, persons: [] })).status, 200);
  const page = await seite('admin');
  for (const v of ['home', 'family']) {
    await zeige(page, `#/${v}`);
    await page.click('[data-first]');
    await page.waitForSelector('body > .modal-wrap');
    await page.keyboard.press('Escape');
    await page.waitForSelector('body > .modal-wrap', { state: 'detached' });
    await page.waitForTimeout(100); // history.back() des geschlossenen Dialogs abwarten, sonst bricht Chromium die Navigation ab
  }
  await page.context().close();
});
