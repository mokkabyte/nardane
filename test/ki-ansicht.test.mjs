// Ansichten „KI-Zugang“ und „Zugriffe“, Passwort bestätigen vor heiklen Schritten, Kennzeichen an allem, was von einer KI kam.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { umgebung, mails, DEMO } from './helfer/umgebung.mjs';
import { launch, openPage, KEIN_BROWSER } from './helfer/browser.mjs';
import { abgeschnitten } from './helfer/abgeschnitten.mjs';
import { mcp } from './helfer/mcp.mjs';
import { KENNUNG } from '../public/js/marke.js';

const browser = await launch(), skip = !browser && KEIN_BROWSER;
let u;
before(async () => { if (browser) u = await umgebung({ env: { FT_MCP: '1', MAIL_TRANSPORT: 'file' } }); });
after(async () => { await browser?.close(); await u?.ende(); });

/** Angemeldete Seite; unbestaetigt: Der Server kennt danach die Sitzung noch, die Passworteingabe nicht mehr (wie nach 10 Minuten). */
async function seite(t, ansicht, { rolle = 'admin', unbestaetigt = false, ...rest } = {}) {
  const page = await openPage(browser, u.url, { email: DEMO[rolle], password: DEMO.password, ...rest });
  t.after(() => page.context().close());
  if (unbestaetigt) {
    const cookies = await page.context().cookies(), alt = new URL(u.url).port;
    await u.neustart();
    await page.context().addCookies(cookies.map(({ name, value }) => ({ name, value, url: u.url })));
    assert.notEqual(new URL(u.url).port, alt);
  }
  await page.goto(`${u.url}/#/${ansicht}`);
  await page.waitForSelector('#view > *');
  return page;
}
const dialog = page => page.locator('.modal-wrap').last();
const titel = page => dialog(page).locator('.modal-head h3').textContent();
const weiter = page => dialog(page).locator('.modal-foot .primary').click();
const fehlermeldungen = page => page.locator('.toast.error').count();

test('Schlüssel anlegen, einschalten, ändern, ausschalten und widerrufen; vorher fragt die App nach dem Passwort', { skip }, async t => {
  const page = await seite(t, 'ki', { unbestaetigt: true });
  await page.click('[data-act=new]');
  await page.fill('[name=kname]', 'Mein <b>Helfer</b>');
  await page.check('[name=change]');
  await page.check('[name=level][value="2"]');
  await weiter(page);
  // Falsches Passwort: Der Dialog bleibt, das richtige geht auch mit der Eingabetaste, und der Schlüssel entsteht ohne zweiten Klick
  await page.waitForSelector('.pw-form');
  assert.equal(await titel(page), 'Passwort bestätigen');
  await page.fill('.pw-form [name=password]', 'falsch-falsch-1');
  await weiter(page);
  await page.waitForSelector('.pw-form .auth-msg:not([hidden])');
  assert.match(await page.textContent('.pw-form .auth-msg'), /stimmt nicht/);
  await page.fill('.pw-form [name=password]', DEMO.password);
  await page.press('.pw-form [name=password]', 'Enter');
  await page.waitForSelector('.copy-row');
  const [adresse, key] = await page.$$eval('.copy-row input', l => l.map(i => i.value));
  assert.equal(adresse, `${u.url}/mcp`);
  assert.match(key, /^nrd_[\w-]{43}$/);
  assert.deepEqual(JSON.parse(await page.textContent('.ki-json')), { mcpServers: { [KENNUNG]: { url: adresse, headers: { Authorization: `Bearer ${key}` } } } });
  // Ein Tipp daneben schließt das Fenster nicht: Der Schlüssel ist nur hier zu sehen
  await page.waitForTimeout(700);
  await page.mouse.click(5, 5);
  assert.equal(await page.locator('.copy-row').count(), 2);
  const ki = mcp(u.url, key);
  assert.equal((await ki.call('stand')).status, 403, 'schläft noch');
  await weiter(page);
  await page.click('[data-h="168"]');
  await weiter(page); // eben bestätigt: keine zweite Frage
  await page.waitForSelector('.ki-card.on');
  const stand = (await ki.call('stand')).out;
  assert.deepEqual(stand.darf, ['lesen', 'aendern']);
  assert.ok(Date.parse(stand.eingeschaltet_bis) - Date.now() > 6.9 * 864e5);
  assert.match(await page.textContent('.ki-card'), /Nachsehen, Ändern.*Namen und Verwandtschaft.*nur Geräte im eigenen Netz/s);
  assert.match(await page.textContent('.ki-card'), /200 Personen, 200 Suchen, 100 Änderungen/);
  // Ändern schaltet aus
  await page.click('[data-act=menu]');
  await page.click('.pop-menu [data-i="0"]');
  await page.check('[name=suggest]');
  await page.click('.uf-more summary');
  await page.fill('[name=nets]', '192.0.2.10\n192.0.2.64/26');
  await weiter(page);
  await page.waitForFunction(() => /192\.0\.2\.64/.test(document.querySelector('.ki-card')?.textContent) && !document.querySelector('.ki-card.on'));
  assert.match(await page.textContent('.ki-card'), /Nachsehen, Vorschläge senden, Ändern/);
  assert.equal((await ki.call('stand')).status, 403);
  // „Alle sofort aus“ steht nur da, wenn etwas eingeschaltet ist
  assert.equal(await page.isVisible('#ki-off'), false);
  await page.click('[data-act=on]');
  await weiter(page);
  await page.waitForSelector('.ki-card.on');
  await page.click('#ki-off');
  await page.waitForFunction(() => !document.querySelector('.ki-card.on'));
  await page.click('[data-act=menu]');
  await page.click('.pop-menu .danger');
  await dialog(page).locator('.modal-foot .danger').click();
  await page.waitForSelector('[data-act=new]');
  assert.equal((await ki.call('stand')).status, 401);
  assert.equal(await fehlermeldungen(page), 0);
  assert.equal(await page.evaluate(() => window.__xss), undefined);
});

test('Herunterladen: erst das Passwort, dann die Datei; Abbrechen lädt nichts und meldet keinen Fehler', { skip }, async t => {
  await (await u.als('admin')).post('/api/backups');
  const page = await seite(t, 'settings', { unbestaetigt: true });
  const link = 'a[href="/api/export/json"]', geladen = [];
  page.on('download', d => geladen.push(d.suggestedFilename()));
  await page.click(link);
  await page.waitForSelector('.pw-form');
  await dialog(page).locator('.modal-foot .btn').first().click();
  await page.waitForTimeout(400);
  assert.deepEqual([geladen, await fehlermeldungen(page), await page.locator('.modal-wrap').count()], [[], 0, 0]);
  const [d] = await Promise.all([page.waitForEvent('download'), (async () => { await page.click(link); await page.fill('.pw-form [name=password]', DEMO.password); await weiter(page); })()]);
  assert.match(d.suggestedFilename(), /\.json$/);
  // Danach 10 Minuten lang ohne Frage, auch GEDCOM und Sicherung
  for (const [l, endung] of [['#st-ged', /\.ged$/], ['#st-backups a', /\.tar\.gz$/]]) {
    const [x] = await Promise.all([page.waitForEvent('download'), page.click(l)]);
    assert.match(x.suggestedFilename(), endung);
  }
  // Jeder solche Link der Administratoren trägt das Kennzeichen, sonst stünde statt der Datei eine Fehlermeldung da
  const ohne = () => page.locator('a[href^="/api/"]:not([data-confirm])').count();
  assert.equal(await ohne(), 0);
  await page.goto(`${u.url}/#/home`);
  await page.waitForSelector('#view > .home');
  assert.equal(await ohne(), 0);
  // Mitten im Erstellen der Offline-Datei
  const off = await seite(t, 'settings', { unbestaetigt: true });
  await off.click('#st-offline');
  await off.selectOption('#off-fotos', '');
  for (const f of ['password', 'password2']) await off.fill(`[name=${f}]`, 'vier-lose-Blaetter-7');
  await weiter(off);
  await off.waitForFunction(() => document.querySelectorAll('.modal-wrap').length === 2);
  await dialog(off).locator('[name=password]').fill(DEMO.password);
  const [datei] = await Promise.all([off.waitForEvent('download'), weiter(off)]);
  assert.match(datei.suggestedFilename(), /\.html$/);
});

test('Auch Rolle und Adresse ändern fragt nach dem Passwort und behält die Eingaben; ohne Passwort hilft ein Link', { skip }, async t => {
  const page = await seite(t, 'users', { unbestaetigt: true });
  await page.locator('tr[data-uid]', { hasText: DEMO.viewer }).click();
  await page.fill('.user-form [name=email]', 'neue-adresse@example.test');
  await weiter(page);
  await page.waitForSelector('.pw-form');
  await dialog(page).locator('.modal-foot .btn').first().click();
  await page.waitForFunction(() => document.querySelectorAll('.modal-wrap').length === 1);
  assert.equal(await page.inputValue('.user-form [name=email]'), 'neue-adresse@example.test');
  await weiter(page);
  await page.fill('.pw-form [name=password]', DEMO.password);
  await weiter(page);
  await page.waitForFunction(() => !document.querySelector('.modal-wrap') && document.querySelector('#us-body').textContent.includes('neue-adresse@example.test'));
  const admin = await u.als('admin'), id = (await admin.get('/api/users')).json.find(x => x.email === 'neue-adresse@example.test').id;
  assert.equal((await admin.put(`/api/users/${id}`, { email: DEMO.viewer })).status, 200);
  assert.equal(await fehlermeldungen(page), 0);

  // Konto, das sich nur mit dem Link aus der E-Mail anmeldet
  const sql = (q, ...w) => { const d = new DatabaseSync(path.join(u.dir, 'familytree.db')); try { d.exec('PRAGMA busy_timeout = 3000'); return d.prepare(q).all(...w); } finally { d.close(); } };
  const ohne = await seite(t, 'settings', { unbestaetigt: true }), [{ password_hash: alt }] = sql('SELECT password_hash FROM users WHERE email = ?', DEMO.admin);
  sql('UPDATE users SET password_hash = NULL WHERE email = ?', DEMO.admin);
  try {
    await ohne.click('a[href="/api/export/json"]');
    await ohne.waitForSelector('.pw-form');
    assert.equal(await titel(ohne), 'Erst ein Passwort festlegen');
    assert.equal(await ohne.locator('.pw-form input[type=password]').count(), 0);
  } finally { sql('UPDATE users SET password_hash = ? WHERE email = ?', alt, DEMO.admin); }
});

test('Auch Einladen und Importieren fragt nach dem Passwort und macht danach von selbst weiter', { skip }, async t => {
  const page = await seite(t, 'settings', { unbestaetigt: true }), ged = '0 HEAD\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME Neu /Importiert/\n0 TRLR\n';
  const [wahl] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-ged=append]')]);
  await wahl.setFiles({ name: 'klein.ged', mimeType: 'text/plain', buffer: Buffer.from(ged) });
  await weiter(page); // „1 Person hinzufügen?“
  await page.fill('.pw-form [name=password]', DEMO.password);
  await weiter(page);
  await page.waitForFunction(() => /Import fertig: 1 Person/.test(document.body.textContent));
  const auch = await seite(t, 'users', { unbestaetigt: true });
  await auch.click('[data-act=invite]');
  await auch.fill('.user-form [name=email]', 'tante@example.test');
  await auch.fill('.user-form [name=name]', 'Tante');
  await auch.check('#uf-profs input');
  await weiter(auch);
  await auch.fill('.pw-form [name=password]', DEMO.password);
  await weiter(auch);
  await auch.waitForFunction(() => document.querySelector('#us-body').textContent.includes('tante@example.test'));
  for (const p of [page, auch]) assert.equal(await fehlermeldungen(p), 0);
});

test('Was von einer KI kam, ist gekennzeichnet: Änderung mit Begründung, Vorschlag ohne Antwortfeld, Zugriffe; am Handy nichts abgeschnitten', { skip }, async t => {
  const admin = await u.als('admin'), ok = r => { assert.equal(r.status, 200, r.text); return r.json; };
  const k = ok(await admin.post('/api/ki', { name: 'Ahnenhelfer', level: 2, suggest: true, change: true }));
  ok(await admin.post(`/api/ki/${k.id}/on`, { hours: 24 }));
  const ki = mcp(u.url, k.key), p = ok(await admin.post('/api/persons', { first_name: 'Ayşe', last_name: 'Zeugin', gender: 'F' }));
  ok(await admin.post('/api/events', { person_id: p.id, type: 'DEAT', date: '1950' }));
  const wunsch = { begruendung: 'Steht so im <i>Familienbuch</i>.', aenderungen: [{ aktion: 'person_aendern', person: p.id, feld: 'rufname', neu: 'Nene' }] };
  const v = await ki.call('aendern', wunsch);
  assert.ok(v.ok, v.text);
  assert.ok((await ki.call('aendern', { ...wunsch, bestaetigung: v.out.bestaetigung })).ok);
  assert.ok((await ki.call('vorschlagen', { person: p.id, feld: 'geburtsort', wert: 'Musterstadt', begruendung: 'Steht in einem Brief.' })).ok);
  for (let i = 0; i < 3; i++) await ki.call('person_lesen', { person: p.id });
  await mcp(u.url, `nrd_${'x'.repeat(43)}`).call('stand');

  const page = await seite(t, 'history', { device: 'handy' });
  const g = page.locator('.hist-group', { hasText: 'Ahnenhelfer' }).first();
  await g.waitFor();
  assert.equal(await g.locator('.ki-chip').count(), 1);
  assert.match(await g.textContent(), /Begründung: Steht so im <i>Familienbuch<\/i>\./);
  assert.match(await page.textContent('#hi-user'), /KI-Zugang „Ahnenhelfer“/);
  await g.locator('[data-undo]').click();
  assert.match(await dialog(page).textContent(), /von KI-Zugang „Ahnenhelfer“ rückgängig machen/);
  await weiter(page);
  await page.waitForFunction(() => document.querySelector('.hist-group.undone'));
  assert.equal(ok(await admin.get(`/api/persons/${p.id}`)).nickname || '', '');

  await page.waitForTimeout(150);
  await page.goto(`${u.url}/#/suggestions`);
  const s = page.locator('.sg-card', { hasText: 'Ahnenhelfer' });
  await s.waitFor();
  assert.equal(await s.locator('.ki-chip').count(), 1);
  await s.locator('[data-reject]').click();
  assert.equal(await page.locator('.modal [data-answer]').count(), 0, 'eine KI liest keine Antwort');
  await weiter(page);
  await page.waitForFunction(() => !document.querySelector('.modal-wrap'));

  await page.waitForTimeout(150);
  await page.goto(`${u.url}/#/access?f=ki`);
  await page.waitForSelector('.access-table');
  const text = await page.textContent('#ac-list');
  for (const soll of [/Person angesehen · 3 ×/, /Stammbaum geändert · 1 Änderung/, /Änderung vorbereitet, noch nichts gespeichert/, /Vorschlag gesendet/, /Der Schlüssel ist falsch oder widerrufen/, /KI-Schlüssel eingeschaltet · „Ahnenhelfer“/]) assert.match(text, soll);
  assert.doesNotMatch(text, /Angemeldet|Zeugin|Ayşe/);
  await page.click('[data-f=login]');
  assert.match(await page.textContent('#ac-list'), /Angemeldet/);
  assert.doesNotMatch(await page.textContent('#ac-list'), /Ahnenhelfer/);

  for (const lang of ['de', 'en', 'tr']) {
    const h = await seite(t, 'ki', { device: 'handy', lang });
    await h.setViewportSize({ width: 360, height: 780 });
    for (const [wohin, tu] of [['ki', null], ['access', null], ['ki', () => h.click('#ki-new')], ['ki', () => h.click('.ki-card [data-act=menu]')]]) {
      await h.goto(`${u.url}/#/${wohin}`);
      await h.reload();
      await h.waitForSelector(wohin === 'ki' ? '.ki-card' : '.access-table');
      await tu?.();
      await h.waitForTimeout(200);
      assert.deepEqual(await h.evaluate(abgeschnitten, '#view, .modal, .pop-menu'), [], `${lang} ${wohin}`);
      assert.equal(await h.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0, `${lang} ${wohin}`);
    }
  }
  ok(await admin.del(`/api/ki/${k.id}`));
});

test('Menü der Administratoren: mit „KI-Zugang“ bleibt bei jeder üblichen Fensterhöhe alles über dem Fuß', { skip }, async t => {
  const page = await seite(t, 'home');
  await page.waitForSelector('#sidebar > [data-view=ki]');
  for (const height of [960, 900, 861, 860, 841, 840, 800, 768, 740, 736, 735, 700, 691, 690, 660]) {
    await page.setViewportSize({ width: 1366, height });
    await page.waitForTimeout(50);
    assert.deepEqual(await page.evaluate(() => {
      const f = document.querySelector('.sb-bottom').getBoundingClientRect().top;
      return [...document.querySelectorAll('#sidebar > a')].filter(a => a.getBoundingClientRect().bottom > f + 1).map(a => a.dataset.view);
    }), [], `Fensterhöhe ${height}`);
  }
});

test('Mitglieder: kein Menü, aber ein Hinweis, was die App sich merkt; ohne FT_MCP fehlt nur der KI-Zugang', { skip }, async t => {
  const m = await seite(t, 'settings', { rolle: 'contributor', device: 'handy' });
  await m.waitForSelector('.settings-grid');
  assert.match(await m.textContent('#view'), /Was die App sich merkt.*90 Tage lang/s);
  assert.equal(await m.locator('a[data-view=ki], a[data-view=access]').count(), 0);
  const aus = await umgebung();
  try {
    const page = await openPage(browser, aus.url, { email: DEMO.admin, password: DEMO.password });
    t.after(() => page.context().close());
    await page.goto(`${aus.url}/#/ki`);
    await page.waitForSelector('#view > .home');
    assert.deepEqual([await page.locator('a[data-view=ki]').count(), new URL(page.url()).hash], [0, '#/home']);
    // „Zugriffe“ gibt es auch ohne KI-Zugang, als Reiter neben den Änderungen
    await page.click('a[data-view=history]');
    await page.click('[data-log=access]');
    await page.waitForSelector('.access-table');
    assert.deepEqual([new URL(page.url()).hash, await page.getAttribute('a[data-view=history]', 'aria-current')], ['#/access', 'page']);
  } finally { await aus.ende(); }
});

test('Versandpostfach gehört einem Administrator: Hinweis unter „Benutzer & Profile“ mit Weg zum Konto', { skip }, async t => {
  const v = await umgebung({ env: { SMTP_HOST: '127.0.0.1', SMTP_PORT: '9', SMTP_SECURE: 'none', SMTP_USER: DEMO.admin, SMTP_PASS: 'Streng-geheim-7' } });
  t.after(() => v.ende());
  const page = await openPage(browser, v.url, { email: DEMO.admin, password: DEMO.password, device: 'handy' });
  t.after(() => page.context().close());
  await page.goto(`${v.url}/#/users`);
  await page.waitForSelector('.shared-note');
  assert.match(await page.textContent('.shared-note'), /Demo Admin meldet sich mit demselben Postfach an/);
  await page.click('[data-act=edit-shared]');
  assert.equal(await page.inputValue('.user-form [name=email]'), DEMO.admin);
  const normal = await seite(t, 'users');
  await normal.waitForSelector('#us-body tr');
  assert.equal(await normal.locator('.shared-note').count(), 0);
});
