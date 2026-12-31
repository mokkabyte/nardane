// „Ohne Internet ansehen“ (Einstellungen): Stammbaum und Fotos im Browser zu einer passwortgeschützten HTML-Datei packen.
// Der Server liefert nur das Programmgerüst (POST /api/offline); Daten und Fotos kommen über die gefilterten Wege des Kontos,
// verschlüsselt wird hier (format.js). Private Personen und alles, was an ihnen hängt, lässt schon der Server weg.
import * as St from '../store.js';
import { S } from '../store.js';
import { $, esc, icon, modal, toast, download, resizeImage } from '../ui.js';
import { pwField, bindPwToggles, clearInvalidOnInput, showMsg, checkPasswords } from '../auth.js';
import { t, tn, getLang, fmtNum } from '../i18n.js';
import { verschluesseln, zusammensetzen, kannVerschluesseln } from './format.js';

const MIN = 10; // strenger als das Konto-Passwort: An einer Datei lässt sich unbegrenzt probieren
const FOTO_MAX = 1600, KLEIN_MAX = 360; // längste Seite in Bildpunkten
const GLEICHZEITIG = 3; // Fotos

const heute = () => { const d = new Date(), z = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`; };
const istBild = m => /^image/.test(m.mime || '') || /\.(jpe?g|png|gif|webp)$/i.test(m.file || '');
const ohneKonto = ({ created_by, ...r }) => r;

/** Fotos holen und verkleinern: [{ pfad, blob }] und die Medien, die in die Datei kommen. fehlt = nicht lesbare Bilder. */
async function fotosHolen(media, signal, melden) {
  const bilder = media.filter(istBild), zeilen = new Map(), fotos = [];
  let fertig = 0, fehlt = 0;
  const einFoto = async m => {
    const url = St.mediaUrl(m.file);
    if (!/^(\/|data:)/.test(url)) return false; // fremde Internetadresse (aus einer GEDCOM-Datei): nie abrufen
    const res = await fetch(url, { signal, credentials: 'same-origin' })
      .catch(e => { throw signal.aborted ? e : new Error(t('Server nicht erreichbar – bitte Verbindung prüfen')); });
    if (res.status === 401) throw new Error(t('Deine Sitzung ist abgelaufen – bitte erneut anmelden.'));
    if (!res.ok) return false;
    let gross;
    try { gross = await resizeImage(await res.blob(), FOTO_MAX, '#fff'); } catch (e) { if (signal.aborted) throw e; return false; } // z. B. HEIC
    const file = `foto/${m.id}`, thumb = `klein/${m.id}`;
    fotos.push({ pfad: file, blob: gross }, { pfad: thumb, blob: await resizeImage(gross, KLEIN_MAX) });
    zeilen.set(m.id, { ...m, file, thumb, mime: gross.type });
    return true;
  };
  const offen = [...bilder];
  await Promise.all(Array.from({ length: GLEICHZEITIG }, async () => {
    for (let m; (m = offen.shift());) {
      if (!(await einFoto(m))) fehlt++;
      signal.throwIfAborted();
      melden(++fertig, bilder.length);
    }
  }));
  return { fotos, media: media.map(m => zeilen.get(m.id)).filter(Boolean), fehlt };
}

/** Datei bauen → { blob, name, fehlt }. status(text, n, von) meldet den Fortschritt. */
async function bauen({ passwort, mitFotos, privat }, signal, status) {
  status(t('Stammbaum wird geladen …'));
  const roh = await St.api('GET', `/api/export/json${privat ? '' : '?private=0'}`);
  signal.throwIfAborted();
  const d = Object.fromEntries(Object.keys(S.data).map(e => [e, (roh[e] || []).map(ohneKonto)]));
  d.todos = []; // persönliche Merkzettel zum Bearbeiten
  let fotos = [], fehlt = 0;
  if (mitFotos) ({ fotos, media: d.media, fehlt } = await fotosHolen(d.media, signal, (n, von) => status(t('Fotos werden verkleinert: {n} von {gesamt}', { n: fmtNum(n), gesamt: fmtNum(von) }), n, von)));
  else d.media = [];
  const da = new Set(d.media.map(m => m.id)), personen = new Set(d.persons.map(p => p.id));
  d.media_links = d.media_links.filter(l => da.has(l.media_id));
  d.persons = d.persons.map(p => (p.photo_id && !da.has(p.photo_id) ? { ...p, photo_id: null } : p));
  const stammbaum = { ...d, settings: { tree_name: roh.settings?.tree_name || '', start_person: roh.settings?.start_person || '' } };
  // „Das bin ich“ und Startperson bleiben (Verwandtschaft „zu mir“), Name und E-Mail des Kontos nicht
  const wenn = id => (personen.has(id) ? id : null);
  const ich = { person_id: wenn(S.me?.user?.person_id), start_person_id: wenn(S.me?.user?.start_person_id) };
  status(t('Datei wird verschlüsselt …'));
  const { kopf, daten } = await verschluesseln(passwort, { ich, stammbaum }, fotos);
  signal.throwIfAborted();
  const geruest = await St.api('POST', '/api/offline');
  const stand = heute();
  return { blob: await zusammensetzen(geruest, { ...kopf, sprache: getLang(), stand }, daten), name: `${t('Stammbaum').replace(/\s+/g, '-')}-${stand}.html`, fehlt };
}

export function offlineDialog() {
  if (!kannVerschluesseln()) { toast(t('Dieser Browser kann die Datei nicht verschlüsseln. Öffne den Stammbaum über https oder mit einem aktuellen Browser.'), 'error'); return; }
  const admin = St.can('admin'), ctl = new AbortController();
  const punkt = s => `<li>${esc(s)}</li>`;
  const body = document.createElement('form');
  body.className = 'pw-form';
  body.noValidate = true;
  // Benutzername: Ein Passwortmanager soll dieses Passwort nicht als das des Kontos speichern
  body.innerHTML = `<div data-eingabe>
      <input type="text" name="username" autocomplete="username" value="${esc(t('Offline-Datei'))}" hidden>
      ${pwField('password', t('Passwort für die Datei (mind. {n} Zeichen)', { n: MIN }))}
      ${pwField('password2', t('Passwort wiederholen'))}
      <div class="field"><label for="off-fotos">${esc(t('Fotos'))}</label><select id="off-fotos"><option value="1">${esc(t('Mit Fotos (verkleinert)'))}</option><option value="">${esc(t('Ohne Fotos'))}</option></select></div>
      ${admin ? `<label class="check st-check"><input type="checkbox" id="off-privat"> ${esc(t('Private Personen einbeziehen'))}</label>` : ''}
      <ul class="st-note small off-hinweise">
        ${punkt(t('Wer die Datei und das Passwort hat, sieht alles darin. Gib beides nur Menschen, denen du vertraust, und nie zusammen.'))}
        ${punkt(t('Die Datei zeigt den Stand von heute und aktualisiert sich nicht.'))}
        ${punkt(t('Ein vergessenes Passwort lässt sich nicht zurückholen. Erstelle dann einfach eine neue Datei.'))}
        ${punkt(t('Gedacht für Computer. Am Handy nimm besser weiter die App.'))}
        ${!admin && S.data.persons.some(p => p.is_private) ? punkt(t('Als privat markierte Personen fehlen in der Datei.')) : ''}
      </ul>
    </div>
    <div data-lauf hidden><p role="status" aria-live="polite"></p><progress max="1"></progress>
      <p class="muted small">${esc(t('Bitte lass dieses Fenster so lange offen.'))}</p></div>
    <p class="auth-msg" hidden></p>`;
  bindPwToggles(body);
  clearInvalidOnInput(body);
  const zeigen = laeuft => { $('[data-eingabe]', body).hidden = laeuft; $('[data-lauf]', body).hidden = !laeuft; };
  const balken = $('progress', body);
  const status = (text, n, von) => {
    $('[role=status]', body).textContent = text;
    if (von) balken.value = n / von; else balken.removeAttribute('value');
  };
  const erstellen = async () => {
    const u = S.me?.user || {};
    const problem = checkPasswords(body, { email: u.email, name: u.name, min: MIN });
    if (problem) { showMsg(body, problem, 'err', [body.password, body.password2]); return false; }
    showMsg(body, '');
    zeigen(true);
    try {
      const datei = await bauen({ passwort: body.password.value, mitFotos: !!$('#off-fotos', body).value, privat: !!$('#off-privat', body)?.checked }, ctl.signal, status);
      if (ctl.signal.aborted) return false;
      m.close();
      fertig(datei);
    } catch (e) {
      if (ctl.signal.aborted) return false;
      console.error(e);
      zeigen(false);
      showMsg(body, e.message);
    }
    return false;
  };
  body.addEventListener('submit', e => { e.preventDefault(); $('.modal-foot .primary', m.el)?.click(); });
  // guard 'draft': Zurück und Escape brechen das Erstellen ohne Rückfrage ab (sie bliebe sonst nach der fertigen Datei stehen)
  const m = modal({ title: t('Ohne Internet ansehen'), body, width: 460, guard: 'draft', onClose: () => ctl.abort(), buttons: [{ label: t('Abbrechen') }, { label: t('Datei erstellen'), primary: true, onClick: erstellen }] });
}

function fertig({ blob, name, fehlt }) {
  const speichern = () => download(name, blob);
  speichern();
  const schritte = [
    t('Suche die Datei „{name}“ im Ordner „Downloads“ und lege sie dorthin, wo du sie haben möchtest, zum Beispiel auf den Schreibtisch oder einen USB-Stick.', { name }),
    t('Doppelklicke auf die Datei. Sie öffnet sich im Browser (Chrome, Edge, Firefox oder Safari).'),
    t('Gib das Passwort ein. Internet brauchst du dafür nicht.'),
  ];
  const m = modal({
    title: t('Die Datei ist fertig'), width: 460, guard: 'none', buttons: [{ label: t('Fertig'), primary: true }],
    body: `<ol class="off-schritte">${schritte.map(s => `<li>${esc(s)}</li>`).join('')}</ol>
      ${fehlt ? `<p class="st-note warn small">${esc(tn(fehlt, '{n} Foto ließ sich nicht lesen und fehlt in der Datei.', '{n} Fotos ließen sich nicht lesen und fehlen in der Datei.', { n: fmtNum(fehlt) }))}</p>` : ''}
      <p class="muted small">${esc(t('Größe: {mb} MB. Dokumente und Videos sind nicht enthalten.', { mb: fmtNum(blob.size / 1e6, { maximumFractionDigits: 1 }) }))}</p>
      <div class="btn-row"><button type="button" class="btn small" data-nochmal>${icon('download', 13)} ${esc(t('Noch einmal herunterladen'))}</button></div>`,
  });
  $('[data-nochmal]', m.body).onclick = speichern;
}
