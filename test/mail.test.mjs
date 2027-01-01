// E-Mail-Versand: Störungen fallen auf (Hinweis für Administratoren), werden nicht in Schleifen wiederholt und verschwinden von selbst.
import test, { before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { umgebung, DEMO } from './helfer/umgebung.mjs';
import { launch, openPage, KEIN_BROWSER } from './helfer/browser.mjs';
import { mailserver } from './helfer/smtp.mjs';
import { abgeschnitten } from './helfer/abgeschnitten.mjs';
import * as mail from '../lib/mail.mjs';
import * as digest from '../lib/digest.mjs';
import { TreeDB } from '../lib/db.mjs';
import { lt } from '../lib/i18n.mjs';

const FERN = { 'X-Forwarded-For': '192.0.2.7' }; // wie von einem anderen Rechner über einen Proxy
const ABGELEHNT = '535 5.7.8 Authentication credentials invalid for postfach@example.org';
const browser = await launch();
let smtp, u, admin;
const bis = async (was, bedingung) => {
  for (let i = 0; i < 150; i++) { if (await bedingung()) return; await new Promise(r => setTimeout(r, 100)); }
  assert.fail(`${was}\n${u?.log}`);
};
const stoerung = async () => (await admin.get('/api/mail')).json.trouble;
const zeilen = (text, log = u.log) => log.split(text).length - 1;
const GESTOERT = lt('E-Mail-Versand gestört: {error}. Administratoren sehen den Hinweis auf der Startseite.', { error: '§' }).split('§')[0];
/** Bis zum nächsten geplanten Termin vorspulen → dessen Abstand in Minuten */
async function weiter() {
  const n = zeilen('Zeitraffer:');
  u.child.kill('SIGUSR2');
  await bis('Zeitraffer', () => zeilen('Zeitraffer:') > n);
  return +/Zeitraffer: (\d+) min/.exec(u.log.split('Zeitraffer:').slice(-1).map(x => `Zeitraffer:${x}`)[0])?.[1];
}

before(async () => {
  smtp = await mailserver();
  smtp.antwort.anmeldung = ABGELEHNT;
  u = await umgebung({ env: { ...smtp.env, FT_TRUST_PROXY: '1', NODE_OPTIONS: `--import=${new URL('./helfer/zeitraffer.mjs', import.meta.url)}` } });
  admin = await u.als('admin');
});
after(async () => { await browser?.close(); await u?.ende(); await smtp?.aus(); });

// ---------- Server ----------

test('Falsches Passwort: Probe nach dem Start, Hinweis nur für Administratoren, ohne Zugangsdaten; Gesundheitsprüfung unverändert', async () => {
  await bis('Probe nach dem Start', stoerung);
  assert.deepEqual([smtp.anmeldungen, smtp.mails.length], [1, 0], 'eine Anmeldung, keine Mail');
  const r = await admin.get('/api/mail');
  assert.deepEqual(Object.keys(r.json.trouble).sort(), ['advice', 'kind', 'since', 'text']);
  assert.equal(r.json.trouble.kind, 'login');
  assert.match(r.json.trouble.advice, /SMTP_PASS.*Docker.*Container neu/, 'docker restart übernimmt neue Werte nicht');
  assert.ok(Math.abs(Date.now() - Date.parse(r.json.trouble.since)) < 60e3);
  assert.doesNotMatch(r.text, /535|credentials|postfach@|geheim|127\.0\.0\.1/i);
  for (const rolle of ['contributor', 'viewer', 'editor']) {
    const c = await u.als(rolle);
    assert.deepEqual([(await c.get('/api/mail')).status, (await c.post('/api/mail/test')).status], [403, 403], rolle);
    assert.doesNotMatch((await c.get('/api/me')).text, /trouble|SMTP/);
  }
  assert.deepEqual([(await u.gast().get('/api/mail')).status, (await u.gast().post('/api/mail/test')).status], [401, 401]);
  const h = await u.gast().get('/api/health', FERN);
  assert.deepEqual([h.status, h.json.ok, Object.keys(h.json).sort()], [200, true, ['ok', 'version']]);
  // Die Anmeldeseite bietet nichts an, was nicht ankommt
  assert.equal((await u.gast().get('/api/setup')).json.mail, false);
  assert.equal(zeilen(GESTOERT), 1);
  assert.doesNotMatch(u.log, /Streng-geheim/);
});

test('Nach der Ablehnung meldet sich die App nicht dauernd neu an: weder für Einladungen und Links noch nach einem Neustart', async () => {
  const n = smtp.anmeldungen;
  for (let i = 0; i < 3; i++) {
    const r = await admin.post('/api/users/invite', { email: `gast${i}@example.org`, name: `Gast ${i}`, role: 'viewer' });
    assert.equal(r.status, 200, r.text);
    assert.ok(r.json.invite_url && r.json.mail_error && !r.json.mailed);
  }
  await u.gast().post('/api/auth/forgot', { email: DEMO.viewer });
  await u.gast().post('/api/auth/link', { email: DEMO.viewer });
  const vorher = await stoerung();
  await u.neustart();
  admin = await u.als('admin');
  assert.deepEqual(await stoerung(), vorher, '„seit“ übersteht den Neustart');
  await new Promise(r => setTimeout(r, 6500));
  assert.equal(smtp.anmeldungen, n, 'keine weitere Anmeldung');
  // Zehn Minuten nach der letzten Ablehnung die Probe, nach einer Stunde noch eine (vielleicht irrte nur der Anbieter), danach täglich
  assert.ok(await weiter() <= 10);
  await bis('Probe', () => smtp.anmeldungen === n + 1);
  await bis('Protokoll', () => zeilen(GESTOERT) === 1);
  assert.equal(await weiter(), 60);
  await bis('zweite Probe', () => smtp.anmeldungen === n + 2);
  assert.equal(await weiter(), 24 * 60);
  await bis('tägliche Probe', () => smtp.anmeldungen === n + 3);
  assert.equal(zeilen(GESTOERT), 1, 'steht nur einmal im Protokoll');
  assert.equal((await stoerung()).since, vorher.since);
});

test('Testmail an mich: klare Antwort, gebremst; gelingt sie, ist der Hinweis weg', async () => {
  const n = smtp.anmeldungen;
  const a = await admin.post('/api/mail/test', {}, { 'X-FT-Lang': 'tr' });
  assert.deepEqual([a.status, a.json.sent, a.json.trouble.kind], [200, false, 'login'], a.text);
  assert.match(a.json.text, /Posta sunucusu/);
  assert.doesNotMatch(a.text, /535|credentials|postfach@/);
  assert.equal(smtp.anmeldungen, n + 1);
  delete smtp.antwort.anmeldung;
  const b = await admin.post('/api/mail/test');
  assert.deepEqual(b.json, { sent: true, to: DEMO.admin, trouble: null });
  assert.deepEqual([smtp.mails.length, smtp.mails[0].an], [1, [DEMO.admin]]);
  const c = await admin.post('/api/mail/test');
  assert.equal(c.status, 429);
  assert.match(c.json.error, /bitte \d+ s warten/);
  assert.equal(await stoerung(), null);
  assert.equal((await u.gast().get('/api/setup')).json.mail, true);
  assert.equal(zeilen(lt('E-Mail-Versand geht wieder.')), 1);
  // Läuft alles, bleibt es bei einer Probe am Tag, und die Links kommen wieder
  assert.equal(await weiter(), 24 * 60);
  await bis('tägliche Probe', () => smtp.anmeldungen === n + 3);
  assert.equal(smtp.mails.length, 1, 'die Probe verschickt nichts');
  await u.gast().post('/api/auth/link', { email: DEMO.viewer });
  await bis('Anmeldelink', () => smtp.mails.length === 2);
});

test('Netz weg: ein Aussetzer ist keine Störung, nach einer Viertelstunde schon; danach stündlich, bis es wieder geht', async () => {
  await smtp.aus();
  try {
    assert.equal(await weiter(), 24 * 60);
    await new Promise(r => setTimeout(r, 500));
    assert.equal(await stoerung(), null);
    assert.equal((await u.gast().get('/api/setup')).json.mail, true);
    assert.equal(await weiter(), 15);
    await bis('Störung', stoerung);
    assert.equal((await stoerung()).kind, 'net');
    assert.equal(await weiter(), 60);
  } finally { await smtp.an(); }
  assert.equal(await weiter(), 60);
  await bis('geht wieder', async () => !(await stoerung()));
});

test('Ohne eingerichtete E-Mail: kein Hinweis, Testmail erklärt es', async () => {
  const v = await umgebung();
  try {
    const a = await v.als('admin');
    assert.deepEqual((await a.get('/api/mail')).json, { trouble: null });
    const r = await a.post('/api/mail/test');
    assert.deepEqual([r.status, /nichts eingerichtet/.test(r.json.error)], [409, true]);
  } finally { await v.ende(); }
});

// ---------- lib/mail.mjs ----------

test('Ursachen: Absender und Mail erst beim zweiten Mal, eine abgelehnte Adresse nie; Familienbrief wartet bei Störung', async () => {
  const s = await mailserver(), alt = { ...process.env }, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-mail-')), db = new TreeDB(path.join(dir, 'familytree.db'));
  digest.initDigest(db);
  digest.setConfig(db, { digest_enabled: true });
  db.createUser({ email: 'gast@example.org', name: 'Gast', role: 'admin', status: 'active' });
  const brief = async () => { const r = await digest.digestTick({ db, allData: () => db.all(), filtered: () => db.all(), appUrl: 'https://example.org', treeName: 'T', now: new Date() }); return r.letters + r.skipped + r.errors; };
  Object.assign(process.env, s.env);
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2027, 0, 1, 12) });
  const gemeldet = [];
  const senden = () => mail.sendMail({ to: 'gast@example.org', subject: 'x', text: 'x' }).then(() => 'ok', e => e.kind);
  const art = () => mail.mailTrouble()?.kind || null;
  try {
    assert.equal(mail.watchMail(null, x => gemeldet.push(x?.kind || null)), true);
    s.antwort.empfaenger = '550 no such user';
    assert.deepEqual([await senden(), await senden(), art()], ['recipient', 'recipient', null]);
    // Manche Server lehnen den Absender oder die fehlende Anmeldung erst beim Empfänger ab
    s.antwort.empfaenger = '553 5.7.1 <postfach@example.org>: Sender address rejected: not owned by user';
    assert.deepEqual([await senden(), await senden(), art()], ['refused', 'refused', 'refused']);
    delete s.antwort.empfaenger;
    assert.deepEqual([await senden(), art()], ['ok', null]);
    s.antwort.absender = '550 sender not allowed';
    assert.deepEqual([await senden(), art()], ['refused', null]);
    assert.deepEqual([await senden(), art(), mail.mailDown()], ['refused', 'refused', false]);
    await mail.mailCheck();
    assert.equal(art(), 'refused', 'die Probe sieht den Absender nicht');
    delete s.antwort.absender;
    assert.deepEqual([await senden(), art()], ['ok', null]);

    // Vorübergehend (4xx) bei der Anmeldung ist kein falsches Passwort
    s.antwort.anmeldung = '454 4.7.0 Temporary authentication failure';
    assert.deepEqual([await senden(), art()], ['net', null]);
    s.antwort.anmeldung = '535 no';
    const n = s.anmeldungen;
    assert.deepEqual([await senden(), art(), mail.mailDown()], ['login', 'login', true]);
    assert.deepEqual([await senden(), await senden(), s.anmeldungen], ['login', 'login', n + 1], 'kein neuer Versuch');
    assert.equal(await brief(), 0, 'gar nicht erst versucht');
    mock.timers.tick(61 * 60e3);
    assert.deepEqual([await Promise.all([senden(), senden(), senden()]), s.anmeldungen], [['login', 'login', 'login'], n + 2], 'gleichzeitig nur ein Versuch');
    mock.timers.tick(61 * 60e3);
    delete s.antwort.anmeldung;
    assert.deepEqual([await Promise.all([senden(), senden(), senden()]), art()], [['ok', 'ok', 'ok'], null], 'nach einer Stunde wieder, und keine Mail bleibt liegen');
    assert.equal(await brief(), 1);
    process.env.MAIL_FROM = 'kein Absender';
    await mail.mailCheck();
    assert.equal(art(), 'config');
    assert.deepEqual(gemeldet.filter((x, i) => x !== gemeldet[i - 1]), ['refused', null, 'refused', null, 'net', 'login', null, 'config']);
  } finally {
    mock.timers.reset();
    for (const k of Object.keys(process.env)) if (!(k in alt)) delete process.env[k];
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
    await s.aus();
  }
});

// ---------- Oberfläche ----------

test('Startseite und Einstellungen: Hinweis, Testmail, nichts abgeschnitten (360 und 390 px, hell und dunkel, Türkisch)', { skip: !browser && KEIN_BROWSER }, async () => {
  smtp.antwort.anmeldung = ABGELEHNT;
  await u.neustart();
  admin = await u.als('admin');
  await bis('Störung', stoerung);
  for (const [lang, theme, w, titel] of [['de', 'light', 390, 'Die App kann gerade keine E-Mails verschicken'], ['tr', 'dark', 360, 'Uygulama şu anda e-posta gönderemiyor']]) {
    await admin.put('/api/me', { lang });
    const page = await openPage(browser, u.url, { email: DEMO.admin, password: DEMO.password, device: 'handy', lang, theme });
    await page.setViewportSize({ width: w, height: 800 });
    await page.goto(`${u.url}/#/home`);
    await page.waitForSelector('.mail-trouble');
    assert.equal((await page.textContent('.mail-trouble h3')).trim(), titel);
    assert.ok((await page.locator('.mail-trouble').boundingBox()).y < 200, 'ganz oben');
    assert.deepEqual(await page.evaluate(abgeschnitten, '.mail-trouble'), []);
    await page.click('.mail-trouble a');
    await page.waitForSelector('#st-mail .mail-trouble');
    await page.waitForFunction(() => { const r = document.querySelector('#st-testmail').getBoundingClientRect(); return r.top > 0 && r.bottom < innerHeight; });
    assert.deepEqual(await page.evaluate(abgeschnitten, '.st-admin-notify'), []);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(page.fehler, []);
    if (lang === 'tr') { await page.context().close(); continue; }
    await page.click('#st-testmail');
    await page.waitForSelector('#st-testmail-out.bad');
    assert.match(await page.textContent('#st-testmail-out'), /ging nicht hinaus.*Anmeldung abgelehnt.*SMTP_PASS/);
    delete smtp.antwort.anmeldung;
    await page.click('#st-testmail');
    await page.waitForSelector('#st-testmail-out:not(.bad) >> text=/verschickt/');
    assert.equal(await page.locator('.mail-trouble').count(), 0, 'Hinweis weg');
    await page.goto(`${u.url}/#/home`);
    await page.waitForSelector('#home-changes .change-row');
    assert.equal(await page.locator('.mail-trouble').count(), 0);
    assert.deepEqual(page.fehler, []);
    await page.context().close();
    smtp.antwort.anmeldung = ABGELEHNT;
    await u.neustart();
    admin = await u.als('admin');
    await bis('Störung', stoerung);
  }
  // Mitglieder sehen nichts davon
  const m = await openPage(browser, u.url, { email: DEMO.contributor, password: DEMO.password, device: 'handy' });
  await m.goto(`${u.url}/#/home`);
  await m.waitForSelector('.home-hero');
  await m.waitForTimeout(500);
  assert.equal(await m.locator('.mail-trouble').count(), 0);
  assert.deepEqual(m.fehler, []);
  await m.context().close();
  // Anmeldeseite: kein Knopf, der ins Leere führt, dafür ein Rat
  const g = await openPage(browser, u.url, { device: 'handy' });
  await g.goto(u.url);
  await g.waitForSelector('#f-login');
  assert.equal(await g.locator('#to-link').count(), 0);
  await g.click('#f-login [data-to=forgot]');
  assert.match(await g.textContent('.auth'), /verschickt gerade keine E-Mails\. Bitte den Administrator/);
  await g.context().close();
});
