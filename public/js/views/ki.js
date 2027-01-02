// KI-Zugang (nur Admin, nur mit FT_MCP): je KI-Programm ein Schlüssel. Anlegen, Rechte wählen, einschalten, ausschalten, widerrufen.
// Was eine KI sieht und darf, entscheidet allein der Server (lib/ki.mjs, lib/scope.mjs); hier stehen nur die Worte dazu.
import * as St from '../store.js';
import { S } from '../store.js';
import { $, $$, esc, icon, toast, errorToast, modal, confirmDialog, fmtDateTime, relTime, copyText, popupMenu, emptyState, segSelect } from '../ui.js';
import { t, tn, N_ } from '../i18n.js';
import { KENNUNG, QUELLTEXT } from '../marke.js';

const LEVEL = {
  1: [N_('Nur ihre Anzahl'), N_('Voreinstellung. Lebende erscheinen ohne Namen, zum Beispiel „2 Kinder verborgen“. Ausführlich zu sehen sind nur Verstorbene.')],
  2: [N_('Namen und Verwandtschaft'), N_('Dazu das Geschlecht. Geburtstage, Orte und alles andere bleiben verborgen.')],
  3: [N_('Auch Daten und Orte'), N_('Geburtstage, Hochzeiten und Wohnorte lebender Menschen. Nimm das nur für ein Programm, das ganz auf deinem eigenen Rechner läuft.')],
};
const RIGHTS = {
  suggest: ['suggest', N_('Vorschläge senden'), N_('Sie landen unter „Vorschläge“. Im Stammbaum ändert sich erst etwas, wenn du einen übernimmst.')],
  change: ['edit', N_('Ändern||Recht'), N_('Namen, Daten, Orte und neue Personen. Nie löschen. Jede Änderung steht unter „Änderungen“. Dort kannst du sie rückgängig machen, solange danach niemand dieselben Einträge geändert hat.')],
};
const LASTS = { 24: N_('24 Stunden'), 168: N_('7 Tage') };

let data = null; // GET /api/ki
let view = null, seq = 0;

const awake = k => !!k.awake_until;
const rights = k => [t('Nachsehen'), ...Object.keys(RIGHTS).filter(r => k[r]).map(r => t(RIGHTS[r][1]))].join(', ');
const nets = k => (k.nets.length ? k.nets.join(', ') : t('nur Geräte im eigenen Netz'));

async function reload() {
  const mine = seq;
  try { data = await St.api('GET', '/api/ki'); } catch (e) { errorToast(e); return; }
  if (mine === seq && view?.isConnected) draw();
}

const line = (label, text) => `<div class="ki-line"><span class="muted">${esc(label)}</span><span>${esc(text)}</span></div>`;
function card(k) {
  const on = awake(k);
  return `<article class="ki-card${on ? ' on' : ''}" data-key="${esc(k.id)}">
    <div class="pf-card-head"><h3>${esc(k.name)}</h3><span class="chip ${on ? 'st-active' : ''}">${esc(on ? t('Eingeschaltet bis {zeit}', { zeit: fmtDateTime(k.awake_until) }) : t('Ausgeschaltet'))}</span></div>
    ${line(t('Darf'), rights(k))}
    ${line(t('Sieht von Lebenden'), t(LEVEL[k.level][0]))}
    ${line(t('Erlaubte Adressen'), nets(k))}
    ${line(t('Zuletzt benutzt'), k.last_used_at ? [relTime(k.last_used_at), k.last_ip].filter(Boolean).join(' · ') : t('noch nie'))}
    ${on ? line(t('Heute noch übrig'), [tn(k.left.persons, '{n} Person', '{n} Personen'), tn(k.left.searches, '{n} Suche', '{n} Suchen'), ...(k.change ? [tn(k.left.changes, '{n} Änderung', '{n} Änderungen')] : []), ...(k.suggest ? [tn(k.left.suggestions, '{n} Vorschlag', '{n} Vorschläge')] : [])].join(', ')) : ''}
    <div class="ki-foot">${on ? `<button type="button" class="btn" data-act="off">${icon('lock', 14)} ${esc(t('Ausschalten'))}</button>` : `<button type="button" class="btn primary" data-act="on">${icon('unlock', 14)} ${esc(t('Einschalten …'))}</button>`}
      <button type="button" class="icon-btn" data-act="menu" title="${esc(t('Weitere Aktionen'))}" aria-label="${esc(t('Weitere Aktionen für {name}', { name: k.name }))}">${icon('more', 16)}</button></div>
  </article>`;
}

const point = (head, text) => `<li><b>${esc(head)}</b> ${esc(text)}</li>`;
const help = open => `<details class="howto"${open ? ' open' : ''}><summary>${esc(t('So funktioniert der KI-Zugang'))}</summary><ul>
    ${point(t('Anlegen:'), t('Jedes KI-Programm bekommt einen eigenen Schlüssel. Trage ihn zusammen mit der Adresse in dem Programm ein. Es muss MCP können.'))}
    ${point(t('Einschalten:'), t('Der Schlüssel schläft, bis du ihn für 24 Stunden oder 7 Tage einschaltest. Danach schläft er von selbst wieder.'))}
    ${point(t('Nie erlaubt:'), t('Löschen, Fotos, Notizen, Quellen, als privat markierte Personen, Benutzer und Sicherungen. Auch für verstorben erklären kann es niemanden, das geht nur als Vorschlag an dich.'))}
    ${point(t('Wohin gehen die Angaben?'), t('Was das Programm liest, liest auch das Sprachmodell dahinter. Läuft es auf deinem eigenen Rechner, bleibt alles bei dir. Bei einem Dienst im Internet gehen die Angaben an dessen Anbieter, auch die über Lebende. Empfohlen ist deshalb ein kleines Modell auf dem eigenen Rechner.'))}
    ${point(t('Nicht blind vertrauen:'), t('Eine KI kann sich irren, und was andere in den Stammbaum schreiben, kann sie in die Irre führen. Sieh dir jede Änderung an, bevor du sie bestätigst.'))}
  </ul>${QUELLTEXT ? `<p class="small"><a href="${esc(QUELLTEXT)}/blob/main/docs/AI-ACCESS.md" target="_blank" rel="noopener noreferrer">${esc(t('Anleitung für einzelne Programme (englisch)'))}</a></p>` : ''}</details>`;

function draw() {
  const pane = $('#ki-pane', view), keys = data.keys;
  $('#ki-off', view).hidden = !keys.some(awake);
  $('#ki-new', view).hidden = !keys.length;
  pane.innerHTML = `${data.mode === 'http' ? `<p class="st-note warn">${esc(t('Der KI-Zugang nimmt im eigenen Netz auch unverschlüsselte Verbindungen an (FT_MCP=http). Jedes Gerät dort kann dann mitlesen.'))}</p>` : ''}
    ${data.mode !== 'http' && data.url.startsWith('http:') && !S.me?.local ? `<p class="st-note warn">${esc(t('Der KI-Zugang geht nur über https. Aus dem eigenen Netz geht es auch ohne, wenn FT_MCP=http gesetzt ist.'))}</p>` : ''}
    ${keys.length ? `<div class="pf-grid ki-grid">${keys.map(card).join('')}</div>${help(false)}`
    : `${emptyState(t('Noch kein Schlüssel'), t('Lege einen an, wenn ein KI-Programm in deinem Stammbaum nachsehen soll.'), `<button class="btn primary" data-act="new">${icon('plus', 14)} ${esc(t('Schlüssel anlegen'))}</button>`)}${help(true)}`}
    <p><a href="#/access?f=ki">${esc(t('Alle Zugriffe über den KI-Zugang ansehen'))} →</a></p>`;
}

// ---------- Dialoge ----------

const option = (type, name, value, on, head, text, ic = '', attrs = '') => `<label class="opt"><input type="${type}" name="${name}" value="${value}"${on ? ' checked' : ''}${attrs}>
  <span class="opt-text"><b>${ic ? `${icon(ic, 13)} ` : ''}${esc(head)}</b><small>${esc(text)}</small></span></label>`;

/** Schlüssel anlegen (k = null) oder ändern */
function keyDialog(k) {
  const body = document.createElement('div'), old = k || { name: '', level: 1, suggest: false, change: false, nets: [] };
  body.className = 'role-form';
  body.innerHTML = `
    <label class="field"><span>${esc(t('Für welches Programm?'))}</span><input name="kname" value="${esc(old.name)}" maxlength="60" autocomplete="off" placeholder="${esc(t('z. B. Mein Computer'))}"></label>
    <div class="field" role="group" aria-labelledby="ki-may"><span id="ki-may">${esc(t('Was darf es?'))}</span><div class="opt-list">
      ${option('checkbox', 'read', '1', true, t('Nachsehen'), t('Personen suchen und ansehen. Das gehört immer dazu.'), 'eye', ' disabled')}
      ${Object.entries(RIGHTS).map(([id, [ic, l, d]]) => option('checkbox', id, '1', old[id], t(l), t(d), ic)).join('')}</div></div>
    <div class="field" role="radiogroup" aria-labelledby="ki-lv"><span id="ki-lv">${esc(t('Was sieht es von lebenden Personen?'))}</span><div class="opt-list">
      ${Object.entries(LEVEL).map(([id, [l, d]]) => option('radio', 'level', id, +id === old.level, t(l), t(d))).join('')}</div>
      <small class="muted">${esc(t('Notizen und als privat markierte Personen sieht es nie.'))}</small></div>
    <details class="uf-more"${old.nets.length ? ' open' : ''}><summary>${esc(t('Von wo aus?'))}</summary>
      <label class="field"><span>${esc(t('Erlaubte Adressen, eine je Zeile'))}</span><textarea name="nets" rows="2" spellcheck="false" autocapitalize="off" placeholder="192.0.2.10">${esc(old.nets.join('\n'))}</textarea>
        <small class="muted">${esc(t('Leer lassen heißt: nur Geräte im eigenen Netz. Läuft das Programm auf einem Server im Internet, trage dessen Adresse ein.'))}</small></label></details>
    ${k && awake(k) ? `<p class="info-box">${icon('lock', 14)}<span>${esc(t('Nach dem Speichern ist der Schlüssel ausgeschaltet. Schalte ihn danach wieder ein.'))}</span></p>` : ''}`;
  const m = modal({
    title: k ? t('Schlüssel „{name}“ ändern', { name: k.name }) : t('Schlüssel anlegen'), body, width: 560,
    buttons: [{ label: t('Abbrechen') }, {
      label: k ? t('Speichern') : t('Anlegen'), primary: true, onClick: async () => {
        const name = $('[name=kname]', body).value.trim(), on = id => $(`[name=${id}]`, body).checked;
        if (!name) { toast(t('Bitte einen Namen eingeben'), 'error'); $('[name=kname]', body).focus(); return false; }
        const send = { name, suggest: on('suggest'), change: on('change'), level: +$('[name=level]:checked', body).value, nets: $('[name=nets]', body).value };
        const r = await St.api(k ? 'PUT' : 'POST', k ? `/api/ki/${encodeURIComponent(k.id)}` : '/api/ki', send);
        reload();
        if (k) toast(t('Gespeichert'), 'ok'); else setTimeout(() => keyResult(r), 0);
      },
    }],
  });
  m.el.classList.add('admin-dlg');
}

/** Der neue Schlüssel: Nur hier ist er zu sehen, der Server kennt danach bloß seine Prüfsumme. */
function keyResult(r) {
  const body = document.createElement('div'), json = JSON.stringify({ mcpServers: { [KENNUNG]: { url: data.url, headers: { Authorization: `Bearer ${r.key}` } } } }, null, 2);
  const row = (label, value, id) => `<label class="field"><span>${esc(label)}</span><div class="copy-row"><input type="text" readonly value="${esc(value)}"><button type="button" class="btn" data-copy="${id}">${icon('copy', 14)} ${esc(t('Kopieren'))}</button></div></label>`;
  const values = { url: data.url, key: r.key, json };
  body.innerHTML = `<p class="st-note warn">${esc(t('Kopiere den Schlüssel jetzt. Er wird nur dieses eine Mal angezeigt. Geht er verloren, widerrufe ihn und lege einen neuen an.'))}</p>
    ${row(t('Adresse'), data.url, 'url')}
    ${row(t('Schlüssel'), r.key, 'key')}
    <p class="muted small">${esc(t('Trage beides in deinem KI-Programm ein, meist unter „MCP“ oder „Werkzeuge“: die Adresse als „Streamable HTTP“, den Schlüssel als „Bearer“.'))}</p>
    <details class="uf-more"><summary>${esc(t('Fertiger Text für Programme mit einer Datei mcp.json'))}</summary><pre class="ki-json">${esc(json)}</pre>
      <button type="button" class="btn small" data-copy="json">${icon('copy', 13)} ${esc(t('Text kopieren'))}</button></details>
    <p class="muted small">${esc(t('Der Schlüssel ist wie ein Passwort: Schicke ihn niemandem. Er schläft noch, bis du ihn einschaltest.'))}</p>`;
  body.addEventListener('click', async e => {
    const b = e.target.closest('[data-copy]');
    if (b) toast((await copyText(values[b.dataset.copy])) ? t('Kopiert') : t('Kopieren nicht möglich – bitte manuell markieren'), 'ok');
  });
  $$('input', body).forEach(i => i.addEventListener('focus', () => i.select()));
  // dirty: Ein Tipp daneben soll das Fenster nicht schließen, der Schlüssel wäre weg
  const m = modal({ title: t('Der Schlüssel ist angelegt'), body, width: 540, guard: 'draft', dirty: true, focus: 'dialog', buttons: [{ label: t('Fertig') }, { label: t('Jetzt einschalten …'), primary: true, onClick: () => { setTimeout(() => onDialog(r), 0); } }] });
  m.el.classList.add('admin-dlg');
}

function onDialog(k) {
  const body = document.createElement('div');
  body.className = 'ki-on';
  body.innerHTML = `${line(t('Darf'), rights(k))}${line(t('Sieht von Lebenden'), t(LEVEL[k.level][0]))}
    <div class="field"><span id="ki-h">${esc(t('Wie lange?'))}</span><div class="seg" id="ki-hours" role="group" aria-labelledby="ki-h">${data.hours.map((h, i) => `<button type="button" data-h="${h}" class="${i ? '' : 'on'}">${esc(t(LASTS[h]))}</button>`).join('')}</div></div>
    <p class="muted small">${esc(t('Danach schläft der Schlüssel von selbst wieder. Ausschalten kannst du ihn jederzeit.'))}${S.me?.mail ? ` ${esc(t('Alle Administratoren bekommen dazu eine E-Mail.'))}` : ''}</p>`;
  let hours = data.hours[0];
  $('#ki-hours', body).addEventListener('click', e => {
    const b = e.target.closest('[data-h]');
    if (b) { hours = +b.dataset.h; segSelect(b); }
  });
  modal({
    title: t('„{name}“ einschalten', { name: k.name }), body, width: 440, guard: 'none',
    buttons: [{ label: t('Abbrechen') }, {
      label: t('Einschalten'), primary: true, onClick: async () => {
        const r = await St.api('POST', `/api/ki/${encodeURIComponent(k.id)}/on`, { hours });
        toast(t('Eingeschaltet bis {zeit}', { zeit: fmtDateTime(r.awake_until) }), 'ok');
        reload();
      },
    }],
  });
}

async function send(method, url, done) {
  try { await St.api(method, url); toast(done, 'ok'); } catch (e) { errorToast(e); }
  reload();
}
async function revoke(k) {
  if (await confirmDialog(t('„{name}“ gilt danach nie mehr, auch nicht nach dem Einschalten. Das Programm braucht dann einen neuen Schlüssel. Was es geändert hat, bleibt im Stammbaum und unter „Änderungen“.', { name: k.name }), { title: t('Schlüssel widerrufen'), ok: t('Widerrufen'), danger: true })) {
    await send('DELETE', `/api/ki/${encodeURIComponent(k.id)}`, t('Schlüssel widerrufen'));
  }
}

function onClick(e) {
  const b = e.target.closest('[data-act]');
  if (!b || !data) return;
  if (b.dataset.act === 'new') return keyDialog(null);
  const k = data.keys.find(x => x.id === b.closest('[data-key]')?.dataset.key);
  if (!k) return;
  if (b.dataset.act === 'on') onDialog(k);
  else if (b.dataset.act === 'off') send('POST', `/api/ki/${encodeURIComponent(k.id)}/off`, t('Ausgeschaltet'));
  else popupMenu(b, [
    { label: t('Bearbeiten'), icon: 'edit', onClick: () => keyDialog(k) },
    '-',
    { label: t('Widerrufen …'), icon: 'trash', danger: true, onClick: () => revoke(k) },
  ], { align: 'right' });
}

export default {
  title: N_('KI-Zugang'),
  inspector: false,
  render(el) {
    if (!St.can('admin')) { el.innerHTML = emptyState(t('Kein Zugriff'), t('Diese Seite ist nur für Administratoren.')); return; }
    view = el;
    seq++;
    data = null;
    el.innerHTML = `<div class="page admin-page">
      <div class="page-head"><div><h2>${esc(t('KI-Zugang'))}</h2>
        <p class="muted">${esc(t('Lass ein KI-Programm in deinem Stammbaum nachsehen, Vorschläge senden oder etwas ändern. Du entscheidest je Programm, was es darf und wie lange.'))}</p></div>
        <div class="btn-row"><button class="btn danger" id="ki-off" hidden>${icon('lock', 14)} ${esc(t('Alle sofort aus'))}</button><button class="btn primary" id="ki-new" hidden>${icon('plus', 14)} ${esc(t('Neuer Schlüssel'))}</button></div></div>
      <div id="ki-pane"><p class="muted">${esc(t('Wird geladen …'))}</p></div>
    </div>`;
    $('#ki-new', el).onclick = () => keyDialog(null);
    $('#ki-off', el).onclick = () => send('POST', '/api/ki/off', t('Alle KI-Schlüssel sind ausgeschaltet'));
    $('#ki-pane', el).addEventListener('click', onClick);
    reload();
    return () => { seq++; };
  },
  onChange() { return true; },
};
