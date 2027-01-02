// Erster Start: Einrichtungscode, Demo mit erfundenen Daten, verständliche Meldung bei fehlendem Schreibrecht, Zeitzone.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { startServer, client } from './helfer/server.mjs';
import { launch, openPage, KEIN_BROWSER } from './helfer/browser.mjs';
import { lt } from '../lib/i18n.mjs';
import { DEMO } from '../lib/demo.mjs';
import { KENNUNG, SLOGAN } from '../public/js/marke.js';

const browser = await launch();
const wege = [], server = [];
const ordner = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-start-')); wege.push(d); return d; };
const start = async (d, env) => { const s = await startServer(d, { env }); server.push(s); return s; };
after(async () => { await browser?.close(); for (const s of server) await s.stop(); for (const d of wege) fs.rmSync(d, { recursive: true, force: true }); });

const FERN = { 'X-Forwarded-For': '192.0.2.7' }; // wie von einem anderen Rechner über einen Proxy
const KONTO = { email: 'erika@example.org', name: 'Erika Muster', password: 'Drei-Kerne-im-Apfel-7' };
const codeAus = log => new RegExp(lt('Einrichtungscode: {code}', { code: '([A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4})' })).exec(log)?.[1];

test('Ohne Einstellungen: Code im Protokoll, Einrichtung nur damit, danach nie wieder', async () => {
  const d = ordner(), s = await start(d), c = client(s.url), code = codeAus(s.log());
  assert.ok(code, s.log());
  // Ohne APP_URL über irgendeine Adresse erreichbar, sonst bliebe die Einrichtung hinter Docker oder einem Proxy verschlossen
  assert.deepEqual((await c.get('/api/setup', FERN)).json, { needed: true, mail: false });
  assert.equal((await c.get('/', FERN)).status, 200);
  for (const falsch of [undefined, '', { toString: 1 }, 'AAAA-BBBB-CCCC', code.slice(0, -1)]) {
    const r = await c.post('/api/setup', { ...KONTO, code: falsch }, FERN);
    assert.equal(r.status, 403, JSON.stringify(falsch));
    assert.match(r.json.error, /Einrichtungscode stimmt nicht/);
  }
  assert.equal((await c.post('/api/setup', { ...KONTO, password: 'kurz', code }, FERN)).status, 400);
  assert.equal((await c.post('/api/setup', KONTO)).status, 403, 'auch vom eigenen Rechner nur mit Code');
  // Schreibweise egal: klein, Leerzeichen statt Bindestrich
  const ok = await c.post('/api/setup', { ...KONTO, lang: 'tr', code: ` ${code.toLowerCase().replaceAll('-', ' ')} ` }, FERN);
  assert.deepEqual([ok.status, ok.json.user?.role], [200, 'admin'], ok.text);
  assert.equal((await c.get('/api/me')).json.user.lang, 'tr');
  assert.equal((await client(s.url).post('/api/setup', { ...KONTO, email: 'zweite@example.org', code }, FERN)).status, 403);
  assert.deepEqual((await c.get('/api/setup', FERN)).json, { needed: false, mail: false });
  await s.stop();
  const s2 = await start(d);
  assert.equal(codeAus(s2.log()), undefined);
});

test('Falsche Codes werden gebremst', async () => {
  const s = await start(ordner()), c = client(s.url), stand = [];
  for (let i = 0; i < 14; i++) stand.push((await c.post('/api/setup', { ...KONTO, code: 'AAAA-AAAA-AAAA' }, FERN)).status);
  assert.equal(stand[0], 403);
  assert.equal(stand.at(-1), 429);
  assert.equal((await c.post('/api/setup', { ...KONTO, code: codeAus(s.log()) }, FERN)).status, 429, 'auch der richtige wartet');
});

test('Notausgang auf dem Server: Link für ein neues Passwort, auch während die App läuft', async () => {
  const d = ordner(), s = await start(d), c = client(s.url);
  await c.post('/api/setup', { ...KONTO, code: codeAus(s.log()) });
  const link = (email, env = {}) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'lib/reset-link.mjs', ...(email ? [email] : [])], { cwd: path.resolve(import.meta.dirname, '..'), env: { PATH: process.env.PATH, FT_DATA: d, ...env }, encoding: 'utf8' });
  const alt = /#\/reset\/([\w-]+)/.exec(link(KONTO.email).stdout)[1];
  const r = link(` ${KONTO.email.toUpperCase()} `, { APP_URL: 'https://baum.example.org/' });
  assert.match(r.stdout, /^https:\/\/baum\.example\.org\/#\/reset\/[\w-]{30,}$/m, r.stderr);
  const neu = /#\/reset\/([\w-]+)/.exec(r.stdout)[1], g = client(s.url);
  assert.equal((await g.post('/api/auth/reset/check', { token: alt })).status, 410, 'nur der neueste gilt');
  assert.equal((await g.post('/api/auth/reset/check', { token: neu })).json.email, KONTO.email);
  for (const [email, wort] of [['niemand@example.org', KONTO.email], [null, 'reset-link.mjs']]) {
    const f = link(email);
    assert.equal(f.status, 1);
    assert.ok(f.stderr.includes(wort) && !f.stdout, f.stderr);
  }
  assert.equal(link(KONTO.email, { FT_DATA: ordner() }).status, 1);
});

test('FT_DEMO=1: erfundene Familie im leeren Ordner, gekennzeichnet, ohne E-Mail; ein gefüllter Ordner bleibt, wie er ist', async () => {
  const d = ordner(), s = await start(d, { FT_DEMO: '1', SMTP_HOST: 'mail.example.org', MAIL_FROM: 'demo@example.org' });
  const setup = (await client(s.url).get('/api/setup', FERN)).json;
  assert.deepEqual(setup, { needed: false, mail: false, demo: { password: DEMO.password, accounts: [{ role: 'admin', email: DEMO.admin }, { role: 'viewer', email: DEMO.viewer }] } });
  const admin = client(s.url), gast = client(s.url);
  await admin.login(DEMO.admin, DEMO.password); await gast.login(DEMO.viewer, DEMO.password);
  const me = (await admin.get('/api/me')).json, t = (await admin.get('/api/tree')).json;
  assert.deepEqual([me.demo, me.mail], [true, false]);
  assert.ok(t.persons.length > 80 && t.families.length > 25 && t.media.length > 40, `${t.persons.length} Personen`);
  assert.equal((await gast.get('/api/tree')).json.persons.length, t.persons.length);
  assert.equal((await gast.post('/api/persons', { first_name: 'X' })).status, 403);
  const bild = await admin.get(`/${t.media[0].file}`);
  assert.deepEqual([bild.status, bild.headers.get('content-type')], [200, 'image/png']);
  // Zeitliche Ordnung: Eltern vor Kindern, niemand stirbt vor der Geburt
  const jahr = (id, typ) => +/\d{4}/.exec(t.events.find(e => e.person_id === id && e.type === typ)?.date || '')?.[0] || null;
  for (const c of t.children) {
    const f = t.families.find(x => x.id === c.family_id);
    for (const p of [f.man_id, f.woman_id]) assert.ok(jahr(c.child_id, 'BIRT') - jahr(p, 'BIRT') >= 16 && jahr(c.child_id, 'BIRT') - jahr(p, 'BIRT') < 56, `${jahr(p, 'BIRT')} → ${jahr(c.child_id, 'BIRT')}`);
  }
  for (const p of t.persons) assert.ok(!jahr(p.id, 'DEAT') || jahr(p.id, 'DEAT') > jahr(p.id, 'BIRT'));
  // Neustart: bleibt eine Demo, auch ohne FT_DEMO; nichts doppelt
  await s.stop();
  const s2 = await start(d), a2 = client(s2.url);
  await a2.login(DEMO.admin, DEMO.password);
  assert.equal((await a2.get('/api/tree')).json.persons.length, t.persons.length);
  assert.equal((await a2.get('/api/me')).json.demo, true);

  const echt = ordner(), e1 = await start(echt), c = client(e1.url);
  await c.post('/api/setup', { ...KONTO, code: codeAus(e1.log()) });
  await e1.stop();
  const e2 = await start(echt, { FT_DEMO: '1' });
  assert.match(e2.log(), /FT_DEMO/);
  assert.equal((await client(e2.url).get('/api/setup')).json.demo, undefined);
  const c2 = client(e2.url);
  await c2.login(KONTO.email, KONTO.password);
  assert.deepEqual([(await c2.get('/api/tree')).json.persons.length, (await c2.get('/api/me')).json.demo], [0, undefined]);
});

test('Datenordner ohne Schreibrecht: klare Meldung statt Absturz', { skip: process.getuid?.() === 0 && 'root darf alles' }, async () => {
  const d = ordner();
  fs.chmodSync(d, 0o500);
  try {
    const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.mjs'], { cwd: path.resolve(import.meta.dirname, '..'), env: { PATH: process.env.PATH, FT_DATA: d, PORT: '1' }, encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.ok(r.stderr.includes('chown -R') && r.stderr.includes(d) && !/at .*\.mjs:/.test(r.stderr), r.stderr);
  } finally { fs.chmodSync(d, 0o700); }
});

test('Zeitzone: TZ gilt für die Nachtsicherung, auch über die Zeitumstellung; Unsinn fällt auf die Voreinstellung zurück', () => {
  const um = tz => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e',
    `import { naechsteUhrzeit } from './lib/backup.mjs'; for (const t of ['2026-01-15T12:00:00Z', '2026-07-15T12:00:00Z']) console.log(new Date(naechsteUhrzeit(3, 15, Date.parse(t))).toISOString());`],
  { cwd: path.resolve(import.meta.dirname, '..'), env: { PATH: process.env.PATH, TZ: tz }, encoding: 'utf8' }).stdout.trim().split('\n');
  assert.deepEqual(um('America/Toronto'), ['2026-01-16T08:15:00.000Z', '2026-07-16T07:15:00.000Z']);
  assert.deepEqual(um('UTC'), ['2026-01-16T03:15:00.000Z', '2026-07-16T03:15:00.000Z']);
  assert.equal(um('Kein/Ort').length, 2);
});

test('Im Browser: einrichten mit Code, Demo mit einem Tipp öffnen', { skip: !browser && KEIN_BROWSER }, async () => {
  const s = await start(ordner());
  const page = await openPage(browser, s.url, { device: 'handy' });
  await page.goto(s.url);
  await page.waitForSelector('#auth input[name=code]');
  assert.ok((await page.textContent('#auth')).includes(`docker logs ${KENNUNG}`));
  assert.equal(await page.locator('.auth-slogan').count(), SLOGAN ? 1 : 0);
  const senden = async code => {
    await page.fill('#auth input[name=code]', code);
    for (const [k, v] of Object.entries({ name: KONTO.name, email: KONTO.email, password: KONTO.password, password2: KONTO.password })) await page.fill(`#auth input[name=${k}]`, v);
    await page.click('#auth button[type=submit]');
  };
  await senden('AAAA-BBBB-CCCC');
  await page.getByText('Einrichtungscode stimmt nicht').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.name), 'code');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  await senden(codeAus(s.log()));
  await page.waitForSelector('#app:not(.loading) #view > *');
  assert.equal(await page.locator('.demo-tag').count(), 0);
  await page.context().close();

  const d = await start(ordner(), { FT_DEMO: '1' });
  for (const device of ['desktop', 'handy']) {
    const p = await openPage(browser, d.url, { device });
    await p.goto(d.url);
    await p.waitForSelector('.auth-demo');
    assert.ok((await p.textContent('.auth-demo')).includes(DEMO.password));
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    await p.click(`[data-demo="${DEMO.viewer}"]`);
    await p.waitForSelector('#app:not(.loading) .demo-tag');
    assert.ok(await p.locator('.demo-tag').isVisible(), device);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    assert.deepEqual(p.fehler.filter(f => !/401/.test(f)), []);
    await p.context().close();
  }
});
