import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { umgebung, mengen, DEMO } from './helfer/umgebung.mjs';

let u, admin;
before(async () => { u = await umgebung(); admin = await u.als('admin'); });
after(() => u.ende());

test('Gesundheit ohne Anmeldung, Daten nur mit Anmeldung', async () => {
  const g = u.gast();
  assert.equal((await g.get('/api/health')).json.ok, true);
  for (const p of ['/api/tree', '/api/changes', '/api/users', '/api/export/json', '/media/demo-0.png']) assert.equal((await g.get(p)).status, 401, p);
});

test('Falsches Passwort und unbekanntes Konto antworten gleich', async () => {
  const a = await u.gast().post('/api/auth/login', { email: DEMO.admin, password: 'falsch-falsch-1' });
  const b = await u.gast().post('/api/auth/login', { email: 'niemand@example.test', password: 'falsch-falsch-1' });
  assert.equal(a.status, b.status);
  assert.equal(a.json.error, b.json.error);
});

test('Schreiben ohne X-FT-Kopfzeile wird abgewiesen (CSRF)', async () => {
  const r = await admin.call('POST', '/api/persons', { first_name: 'X' }, { 'X-FT': '0' });
  assert.equal(r.status, 403);
});

test('Person anlegen, ändern, löschen und rückgängig machen', async () => {
  const p = (await admin.post('/api/persons', { first_name: 'Şükriye', last_name: 'Iğdır', gender: 'F' })).json;
  assert.ok(p.id || p.row?.id, JSON.stringify(p));
  const id = p.id || p.row.id;
  await admin.put(`/api/persons/${id}`, { nickname: 'Şüko' });
  assert.equal((await admin.get(`/api/persons/${id}`)).json.nickname, 'Şüko');
  await admin.post('/api/events', { person_id: id, type: 'BIRT', date: '7.2.1950' });
  const vorher = mengen((await admin.get('/api/tree')).json);
  await admin.del(`/api/persons/${id}`);
  assert.equal((await admin.get(`/api/persons/${id}`)).status, 404);
  const batch = (await admin.get('/api/changes?limit=5')).json;
  const b = (batch.changes || batch).find(c => c.action === 'delete' && c.entity === 'persons');
  assert.equal((await admin.post(`/api/changes/${b.batch_id}/undo`)).status, 200);
  assert.deepEqual(mengen((await admin.get('/api/tree')).json), vorher);
  assert.equal((await admin.get(`/api/persons/${id}`)).json.nickname, 'Şüko');
});

test('Löschen einer Person mit Ehe und Kindern ist vollständig umkehrbar', async () => {
  const vorher = (await admin.get('/api/export/json')).json;
  await admin.del(`/api/persons/${u.info.me.id}`);
  const ch = (await admin.get('/api/changes?limit=60')).json;
  const b = (ch.changes || ch).find(c => c.action === 'delete' && c.entity === 'persons');
  assert.equal((await admin.post(`/api/changes/${b.batch_id}/undo`)).status, 200);
  const nachher = (await admin.get('/api/export/json')).json;
  const norm = d => Object.fromEntries(Object.keys(mengen(d)).map(k => [k, d[k].map(({ updated_at, ...r }) => JSON.stringify(r, Object.keys(r).sort())).sort()]));
  assert.deepEqual(norm(nachher), norm(vorher));
});

test('Mehrfachauftrag ist unteilbar: ein Fehler verwirft alles', async () => {
  const vorher = mengen((await admin.get('/api/tree')).json);
  const r = await admin.post('/api/batch', { ops: [{ op: 'create', entity: 'persons', data: { first_name: 'Halb' } }, { op: 'update', entity: 'persons', id: 'gibt-es-nicht', data: { first_name: 'x' } }] });
  assert.ok(r.status >= 400);
  assert.deepEqual(mengen((await admin.get('/api/tree')).json), vorher);
});

test('Kaputte Eingaben führen nie zu 500', async () => {
  for (const [m, p, b] of [['POST', '/api/persons', Buffer.from('{kaputt')], ['POST', '/api/batch', { ops: 'x' }], ['POST', '/api/batch', { ops: [null] }], ['PUT', '/api/persons/%00', {}],
    ['POST', '/api/constructor', {}], ['GET', '/api/%E0%A4%A', undefined], ['POST', '/api/events', { person_id: {}, type: [] }], ['POST', '/api/import/gedcom?dry=1', Buffer.from([0xff, 0xfe, 0x00])]]) {
    const r = await admin.call(m, p, b, Buffer.isBuffer(b) ? { 'Content-Type': 'application/json' } : {});
    assert.ok(r.status < 500, `${m} ${p} → ${r.status} ${r.text.slice(0, 120)}`);
  }
  assert.equal((await admin.get('/api/health')).json.ok, true);
});

test('Datei außerhalb des öffentlichen Ordners ist nicht erreichbar', async () => {
  for (const p of ['/../server.mjs', '/%2e%2e/server.mjs', '/js/..%2f..%2fpackage.json', '/media/..%2ffamilytree.db']) {
    const r = await admin.get(p);
    assert.ok(!/SQLite format|createServer|"scripts"/.test(r.text), p);
  }
});

test('Neustart behält Daten und Sitzungen in der Datenbank', async () => {
  const vorher = mengen((await admin.get('/api/tree')).json);
  await u.neustart();
  admin = await u.als('admin');
  assert.deepEqual(mengen((await admin.get('/api/tree')).json), vorher);
});
