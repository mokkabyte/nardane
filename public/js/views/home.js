// Startseite: für Mitglieder ein Zuhause der Familie (Gruß, eigene Familie, Neues, Jahrestage, „Hilf mit“),
// für Admins dazu Werkzeuge und Änderungsprotokoll. Statistik-Kacheln stehen am Ende und lassen sich einklappen.
import * as St from '../store.js';
import { S } from '../store.js';
import { $, $$, esc, icon, avatar, personCard, emptyState, RINGS, mailNotice, kiName } from '../ui.js';
import { monthDay } from '../dates.js';
import { upcoming, isPlaceholderDay } from '../anniversaries.js';
import { relationship } from '../kinship.js';
import { summaryText } from '../summary.js';
import { canWrite } from '../auth.js';
import { t, tn, th, N_, locale, getLang, fmtNum } from '../i18n.js';
import { NAME } from '../marke.js';

const ACTIONS = { create: N_('Neu'), update: N_('Geändert'), delete: N_('Gelöscht'), import: N_('Import'), export: N_('Export') };
const ANN_SHOWN = 5;

// Linien-Symbole im Stil von icon() (20×20, currentColor) statt Farb-Emoji und lateinischem Kreuz
const svg = (d, size = 15) => `<svg class="ico" width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const ICON_CAKE = 'M3.5 17.5h13M4.5 17.5v-6h11v6M4.5 13.5c1.4 1 2.4 1 3.7 0s2.4-1 3.6 0 2.4 1 3.7 0M10 11.5V8.5M10 3.5c1 1.1 1 2.2 0 3-1-.8-1-1.9 0-3z';
const ICON_TULIP = 'M10 18.5v-8M10 10.5c-3 0-4.6-2.2-4.6-6l2.3 1.6L10 2.8l2.3 3.3 2.3-1.6c0 3.8-1.6 6-4.6 6zM10 16c-1.4-1.6-3.2-2.2-5-1.8M10 14.2c1.4-1.5 3.1-2 4.8-1.6';
const ICON_PHONE = 'M6 2h8a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zM8.5 15.5h3';
const ICON_SHARE = 'M10 12V2.5M6.8 5.6 10 2.5l3.2 3.1M6.5 8H4.5v9.5h11V8h-2';
const annIcon = kind => (kind === 'wedding' ? RINGS : svg(kind === 'birthday' ? ICON_CAKE : ICON_TULIP));

// ---------- Gerät ----------
const mq = q => { try { return matchMedia(q).matches; } catch { return false; } };
const isTouch = () => mq('(pointer: coarse)') || mq('(hover: none)');
const isNarrow = () => mq('(max-width: 860px)');
const isStandalone = () => mq('(display-mode: standalone)') || window.navigator.standalone === true;
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = () => /Android/i.test(navigator.userAgent);
const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* privater Modus */ } },
};

// Android: Installationsangebot des Browsers abfangen und als eigenen Knopf anbieten. Das Ereignis kommt oft schon vor dem
// Laden dieser Ansicht – fängt app.js es früher ab, legt es dort window.ftInstallPrompt ab.
let installPrompt = window.ftInstallPrompt || null;
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  installPrompt = e;
  const card = document.querySelector('#home-install');
  const html = card && installCard();
  if (html) card.replaceWith(htmlEl(html));
});
window.addEventListener('appinstalled', () => { installPrompt = null; store.set('ft.home.install', 'off'); document.querySelector('#home-install')?.remove(); });
function htmlEl(html) { const d = document.createElement('div'); d.innerHTML = html; return d.firstElementChild || d; }

// ---------- „Neu seit deinem letzten Besuch“ ----------
// Je Benutzer und Gerät in localStorage: ref = Zeitpunkt des vorigen Besuchs (Bezug der Liste), start/seen = laufender Besuch.
// Ein Besuch endet erst nach 30 min ohne Aktivität – erst dann rückt ref vor. So bleibt die Liste beim Hin- und Herwechseln
// und Neuladen stehen. Beim allerersten Besuch gibt es noch kein ref → keine Liste.
const VISIT_GAP = 30 * 60 * 1000;
const visitKey = uid => `ft.visit.${uid}`;
function touchVisit(uid, now = Date.now()) {
  if (!uid) return null;
  let v = null;
  try { v = JSON.parse(store.get(visitKey(uid)) || 'null'); } catch { v = null; }
  if (!v || typeof v.seen !== 'number') v = { ref: null, start: now, seen: now };
  else if (now - v.seen > VISIT_GAP) v = { ref: v.seen, start: now, seen: now };
  else v.seen = now;
  store.set(visitKey(uid), JSON.stringify(v));
  return v.ref;
}
let visitUser = null;
const beat = () => { if (visitUser && document.visibilityState === 'visible') touchVisit(visitUser); };
setInterval(beat, 60 * 1000);
document.addEventListener('visibilitychange', beat);

const after = (ts, ref) => !!ts && new Date(ts).getTime() > ref;
const isImage = m => /^image/.test(m?.mime || '') || /\.(jpe?g|png|gif|webp)$/i.test(m?.file || '');

/**
 * Personen, Fotos und Ehen, die andere seit `ref` angelegt haben (eigene nicht). Der Server zeigt Mitgliedern nur die
 * eigene created_by-Kennung, Importe sind also nicht direkt erkennbar: sie entstehen
 * aber zu Hunderten in derselben Minute. Solche Massen-Minuten zählen nicht, sonst wäre nach jedem Import alles „neu“.
 */
const BULK = 20;
function freshRows(rows, ref, uid) {
  const cand = rows.filter(r => after(r.created_at, ref) && !(uid && r.created_by === uid) && !r.anonymized);
  const perMinute = new Map();
  for (const r of cand) { const k = r.created_at.slice(0, 16); perMinute.set(k, (perMinute.get(k) || 0) + 1); }
  return cand.filter(r => perMinute.get(r.created_at.slice(0, 16)) <= BULK).sort((a, b) => b.created_at.localeCompare(a.created_at));
}
function newSince(ref, uid) {
  const persons = freshRows(S.data.persons, ref, uid);
  const photos = freshRows(S.data.media.filter(isImage), ref, uid);
  const marriages = freshRows(S.data.families, ref, uid).filter(f => St.person(f.man_id) && St.person(f.woman_id));
  return { persons, photos, marriages, total: persons.length + photos.length + marriages.length };
}

// ---------- Familie und Lücken rund um die eigene Person ----------
function relLabel(selfId, p, fallback) {
  try { return relationship(selfId, p.id)?.label || fallback; } catch { return fallback; }
}
function familyOf(self) {
  const out = [], seen = new Set([self.id]);
  const add = (p, fb) => { if (p && !seen.has(p.id) && !p.anonymized) { seen.add(p.id); out.push({ p, role: relLabel(self.id, p, fb) }); } };
  const { father, mother } = St.parentsOf(self.id);
  add(father, t('Vater'));
  add(mother, t('Mutter'));
  for (const q of St.partnersOf(self.id)) add(q, q.gender === 'F' ? t('Partnerin') : t('Partner'));
  for (const c of St.childrenOfPerson(self.id)) add(c, c.gender === 'M' ? t('Sohn') : c.gender === 'F' ? t('Tochter') : t('Kind'));
  for (const s of St.siblingsOf(self.id)) add(s.person, s.person.gender === 'M' ? t('Bruder') : s.person.gender === 'F' ? t('Schwester') : t('Geschwister||eins'));
  return out;
}

/** Bis zu 3 Lücken bei Eltern, Großeltern und Geschwistern: erst fehlende Geburtsdaten, dann fehlende Fotos. */
function gapsNear(self) {
  const kin = [], seen = new Set([self.id]);
  const push = p => { if (p && !seen.has(p.id) && !p.anonymized && (p.first_name || p.last_name)) { seen.add(p.id); kin.push(p); } };
  const { father, mother } = St.parentsOf(self.id);
  push(father); push(mother);
  for (const par of [father, mother]) {
    if (!par) continue;
    const gp = St.parentsOf(par.id);
    push(gp.father); push(gp.mother);
  }
  for (const s of St.siblingsOf(self.id)) push(s.person);
  const birthMissing = p => {
    const b = St.birthEvent(p);
    return !b?.date || isPlaceholderDay(monthDay(b.date));
  };
  const gaps = [];
  for (const p of kin) if (birthMissing(p)) gaps.push({ p, kind: 'birth' });
  for (const p of kin) if (!birthMissing(p) && !St.photoOf(p)) gaps.push({ p, kind: 'photo' });
  return gaps.slice(0, 3);
}

/** Haushalt-Regel (Rollen-Fähigkeit „Eigenen Haushalt bearbeiten“) – nur zeigen, wenn der Server sie meldet. */
function householdRule() {
  const m = St.me();
  return !!(m?.perms?.household || m?.perms?.canHousehold || m?.caps?.household || m?.user?.caps?.household);
}

// ---------- Bausteine ----------

/** „03.11., 19:39“ – Tag, Monat, Uhrzeit ohne Jahr. tr-TR setzt hier einen Schrägstrich („03/11“), üblich ist „03.11“. */
function changeTime(ts) {
  const s = new Date(ts).toLocaleString(locale(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  return getLang() === 'tr' ? s.replace(/^(\d{2})\/(\d{2})/, '$1.$2') : s;
}

function annRow(a) {
  const persons = a.personIds.map(St.person).filter(Boolean);
  const what = a.kind === 'birthday' ? t('wird {n}', { n: a.years }) : a.kind === 'wedding' ? tn(a.years, '{n}. Hochzeitstag', '{n}. Hochzeitstag') : tn(a.years, '{n}. Todestag', '{n}. Todestag');
  // Monatskürzel in der Sprache der Oberfläche (de: Jan, Mär, Okt …)
  const mon = a.date.toLocaleDateString(locale(), { month: 'long' }).slice(0, 3);
  const when = a.diff === 0 ? `<b>${esc(t('heute'))}</b>` : esc(a.diff === 1 ? t('morgen') : tn(a.diff, 'in {n} Tag', 'in {n} Tagen'));
  return `<div class="anniv anniv-${a.kind}${a.diff === 0 ? ' today' : ''}">
    <div class="anniv-date"><b>${a.date.getDate()}</b><small>${esc(mon)}</small></div>
    <div class="anniv-text">${persons.map(p => `<a class="plink" href="#/family/${esc(p.id)}">${esc(St.fullName(p))}</a>`).join(' & ')}
      <div><span class="anniv-ico">${annIcon(a.kind)}</span> ${esc(what)} · ${when}</div></div>
  </div>`;
}

const mini = p => `<a class="person-mini" href="#/family/${esc(p.id)}">${avatar(p, 28)}<span>${esc(St.fullName(p))}</span><small>${esc(St.lifespan(p))}</small></a>`;

function annPanel(ann) {
  const more = ann.length - ANN_SHOWN;
  return `<section class="panel panel-pad home-ann" aria-labelledby="h-ann">
    <h3 id="h-ann">${esc(t('Jahrestage – nächste 30 Tage'))}</h3>
    ${ann.length ? `<div class="ann-list">${ann.map((a, i) => (i < ANN_SHOWN ? annRow(a) : annRow(a).replace('<div class="anniv', '<div hidden data-more class="anniv'))).join('')}</div>`
    : `<p class="muted">${esc(t('Keine Geburtstage oder Jahrestage in den nächsten 30 Tagen (nur Personen mit vollständigem Datum).'))}</p>`}
    <div class="home-sec-foot">
      ${more > 0 ? `<button class="link-btn" id="ann-more" aria-expanded="false">${esc(t('{n} weitere zeigen', { n: fmtNum(more) }))}</button>` : ''}
      <a class="small" href="#/reports?type=calendar">${esc(t('Kalender öffnen'))} →</a>
    </div>
  </section>`;
}

// Vorname(n) und Nachname je in einer eigenen Zeile – lange Namen werden gekürzt statt mitten im Wort umbrochen
const miniName = p => (p.first_name || p.last_name
  ? `<span>${esc(p.first_name || '')}</span><span>${esc(p.last_name || '')}</span>`
  : `<span>${esc(t('Unbenannt'))}</span>`);

function familyPanel(self) {
  const fam = familyOf(self);
  if (!fam.length) return '';
  return `<section class="panel panel-pad home-family" aria-labelledby="h-fam">
    <h3 id="h-fam">${icon('family', 15)} ${esc(t('Deine Familie'))}</h3>
    <div class="fam-minis">${fam.map(({ p, role }) => `<a class="fam-mini ${p.gender === 'M' ? 'male' : p.gender === 'F' ? 'female' : 'unknown'}" href="#/family/${esc(p.id)}" title="${esc(St.fullName(p))}">${avatar(p, 34)}<span><b>${miniName(p)}</b><small>${esc(role)}</small></span></a>`).join('')}</div>
  </section>`;
}

function newPanel(ref, uid) {
  if (ref == null) return '';
  const n = newSince(ref, uid);
  if (!n.total) return '';
  const P_MAX = 6, F_MAX = 8, M_MAX = 4;
  const restP = n.persons.length - P_MAX;
  return `<section class="panel panel-pad home-new" aria-labelledby="h-new">
    <h3 id="h-new">${icon('news', 15)} ${esc(t('Neu seit deinem letzten Besuch'))}</h3>
    ${n.photos.length ? `<div class="home-photos">${n.photos.slice(0, F_MAX).map(m => {
      const who = (S.mediaLinks.media_id.get(m.id) || []).map(l => St.person(l.person_id)).filter(Boolean).map(p => St.fullName(p)).join(', ');
      return `<button type="button" class="home-photo" data-media="${esc(m.id)}" aria-label="${esc(who ? t('Foto von {namen}', { namen: who }) : t('Fotos'))}"><img src="${esc(St.mediaUrl(m.thumb || m.file))}" alt="" loading="lazy"></button>`;
    }).join('')}</div>` : ''}
    ${n.persons.slice(0, P_MAX).map(mini).join('')}
    ${restP > 0 ? `<p class="muted small">… ${esc(t('und {n} weitere', { n: fmtNum(restP) }))}</p>` : ''}
    ${n.marriages.slice(0, M_MAX).map(f => `<a class="person-mini" href="#/family/${esc(f.man_id)}"><span class="mini-ico">${RINGS}</span><span>${esc(St.fullName(St.person(f.man_id)))} &amp; ${esc(St.fullName(St.person(f.woman_id)))}</span></a>`).join('')}
  </section>`;
}

/** Karte „Als App installieren“ – nur am Handy im Browser (nicht schon als App geöffnet), wegklickbar. */
function installCard() {
  if (St.offline() || isStandalone() || store.get('ft.home.install') === 'off') return '';
  // Android zuerst prüfen: manche Android-Browser melden sich zusätzlich mit Touch-„MacIntel“-Kennung
  const android = isAndroid(), ios = !android && isIOS();
  if (!ios && !android) return '';
  const text = ios
    ? th('Tippe auf {teilen} „Teilen“ und dann auf „Zum Home-Bildschirm“ – so öffnest du den Stammbaum wie eine App.', { teilen: svg(ICON_SHARE, 14) })
    : installPrompt ? esc(t('Lege den Stammbaum als App auf deinen Startbildschirm – dann ist er nur einen Tipp entfernt.'))
      : esc(t('Öffne das Browser-Menü ⋮ und wähle „Zum Startbildschirm hinzufügen“ – so öffnest du den Stammbaum wie eine App.'));
  return `<section class="panel panel-pad install-card" id="home-install" aria-labelledby="h-inst">
    <span class="install-ico">${svg(ICON_PHONE, 22)}</span>
    <div><h3 id="h-inst">${esc(t('Als App installieren'))}</h3><p class="small">${text}</p>
      ${!ios && installPrompt ? `<button class="btn small primary" id="inst-go">${esc(t('Installieren'))}</button>` : ''}</div>
    <button class="icon-btn sm install-x" id="inst-x" title="${esc(t('Hinweis ausblenden'))}" aria-label="${esc(t('Hinweis ausblenden'))}">${icon('close', 14)}</button>
  </section>`;
}

function howToPanel() {
  const touch = isTouch();
  const helpText = St.can('edit')
    ? (touch ? t('Tippe auf eine Person, um sie anzusehen. Mit dem Stift oben ergänzt du Lebensdaten, Orte, Fotos, Quellen und Geschichten; in der Familienansicht fügst du mit „+“ Eltern, Partner, Kinder oder Geschwister hinzu.')
      : t('Klicke auf eine Person, um sie anzusehen. In der Bearbeitungsleiste rechts kannst du Lebensdaten, Orte, Fotos, Quellen und Geschichten ergänzen; in der Familienansicht fügst du mit „+“ Eltern, Partner, Kinder oder Geschwister hinzu.'))
    : canWrite()
      ? (touch ? t('Tippe auf eine Person, um Lebensdaten, Fotos und Familie zu sehen. Mit „+“ legst du neue Angehörige an und verknüpfst sie mit der Familie – was du selbst angelegt hast, kannst du jederzeit weiter bearbeiten.')
        : t('Klicke auf eine Person, um Lebensdaten, Fotos und Familie zu sehen. Mit „+ Person“ legst du neue Angehörige an und verknüpfst sie mit der Familie – was du selbst angelegt hast, kannst du jederzeit weiter bearbeiten.'))
      : (touch ? t('Tippe auf eine Person, um Lebensdaten, Fotos und Familie zu sehen. Über die Karten von Eltern und Kindern wanderst du durch die Generationen.')
        : t('Klicke auf eine Person, um Lebensdaten, Fotos und Familie zu sehen. Mit den Pfeiltasten wanderst du in der Familienansicht durch die Generationen.'));
  const house = !St.can('admin') && householdRule()
    ? `<p class="small" style="margin:0 0 6px">${esc(t('Deinen eigenen Haushalt – dich, deinen Partner oder deine Partnerin und eure Kinder – kannst du selbst bearbeiten, zum Beispiel das Hochzeitsdatum oder ein neues Kind.'))}</p>` : '';
  const search = touch ? t('Die Suche oben findet jede Person nach Name, Geburtsjahr oder Geburtsort.')
    : t('Die Suche oben ({taste}) findet jede Person nach Name, Geburtsjahr oder Geburtsort.', { taste: isMac() ? '⌘K' : t('Strg+K') });
  return `<section class="panel panel-pad home-howto" aria-labelledby="h-how"><h3 id="h-how">${icon('book', 15)} ${esc(t("So geht's"))}</h3>
    <p class="small" style="margin:0 0 6px">${esc(helpText)}</p>${house}
    <p class="small muted" style="margin:0">${esc(search)}</p>
  </section>`;
}

function statsPanel(persons, gens, open) {
  const living = persons.filter(p => St.isLiving(p));
  const sure = living.filter(p => St.lifeStatus(p).certain).length;
  const males = persons.filter(p => p.gender === 'M').length;
  const females = persons.filter(p => p.gender === 'F').length;
  const surnames = new Set(persons.map(p => (p.last_name || '').trim().toLowerCase()).filter(Boolean)).size;
  const tile = (href, n, label, sub = '') => `<a class="tile" href="${href}"><b>${esc(fmtNum(n))}</b><span>${esc(label)}</span>${sub ? `<small>${esc(sub)}</small>` : ''}</a>`;
  return `<details class="home-stats" id="home-stats"${open ? ' open' : ''}>
    <summary><h3>${icon('stats', 15)} ${esc(t('Statistik'))}</h3><span class="muted small">${esc(tn(persons.length, '{n} Person', '{n} Personen'))} · ${esc(tn(gens, '{n} Generation', '{n} Generationen'))}</span></summary>
    <div class="tiles">
      ${tile('#/persons?all', persons.length, t('Personen'))}
      ${tile('#/families', S.data.families.length, t('Familien'))}
      ${tile('#/persons?g=M', males, t('Männer'))}
      ${tile('#/persons?g=F', females, t('Frauen'))}
      ${tile('#/persons?living=1', sure, t('Lebende'), sure === living.length ? '' : t('geschätzt {m}', { m: `≈\u00a0${fmtNum(living.length)}` }))}
      ${tile('#/reports?type=surnames', surnames, t('Nachnamen'))}
      ${tile('#/places', S.data.places.length, t('Orte'))}
      ${St.offline()?.ohne.includes('media') ? '' : tile('#/media', S.data.media.length, t('Medien'))}
    </div>
  </details>`;
}

// ---------- „Hilf mit“ ----------

async function fillHelp(box, self) {
  const gaps = gapsNear(self);
  if (!gaps.length) { box.remove(); return; }
  const sug = await import('../suggest.js').catch(() => null);
  if (!box.isConnected) return;
  const action = ({ p, kind }) => {
    if (St.can('edit', p.id)) return { act: 'edit', label: t('Ergänzen') };
    if (kind === 'photo' && St.can('upload') && St.can('linkMedia', p.id)) return { act: 'upload', label: t('Foto hinzufügen') };
    let ok = false;
    try { ok = !!sug?.canSuggest?.({ personId: p.id }); } catch { ok = false; }
    if (ok && kind === 'photo') return { act: 'photo', label: t('Foto schicken') };
    return ok ? { act: 'suggest', label: t('Vorschlagen') } : { act: 'view', label: t('Ansehen') };
  };
  box.innerHTML = `<h3 id="h-help">${icon('heart', 15)} ${esc(t('Hilf mit'))}</h3>
    ${gaps.map((g, i) => {
      const a = action(g);
      const q = g.kind === 'birth' ? t('Weißt du, wann {name} geboren ist?', { name: St.fullName(g.p) }) : t('Hast du ein Foto von {name}?', { name: St.fullName(g.p) });
      return `<div class="help-row">${avatar(g.p, 32)}<div class="help-text"><b>${esc(q)}</b><small>${esc(relLabel(self.id, g.p, ''))}</small></div>
        <button class="btn small" data-gap="${i}" data-act="${a.act}">${esc(a.label)}</button></div>`;
    }).join('')}`;
  box.hidden = false;
  box.addEventListener('click', async e => {
    const b = e.target.closest('[data-gap]');
    if (!b) return;
    const g = gaps[+b.dataset.gap];
    const id = g.p.id;
    if (b.dataset.act === 'edit') {
      window.FT.openPerson(id, { view: 'family' });
      // Bearbeitungsleiste öffnen, sobald die Familienansicht steht
      setTimeout(() => { if (!document.querySelector('#app')?.classList.contains('with-inspector')) document.querySelector('#btn-inspector')?.click(); }, 120);
    } else if (b.dataset.act === 'upload') {
      try { const m = await import('../inspector.js'); await m.uploadMedia({ person_id: id }, { setPhoto: false }); } catch (err) { (await import('../ui.js')).errorToast(err); }
    } else if (b.dataset.act === 'photo') {
      try { await sug.openSuggest({ personId: id, photos: true }); } catch (err) { console.error(err); }
    } else if (b.dataset.act === 'suggest') {
      try {
        await sug.openSuggest({ personId: id, field: 'BIRT.date', current: St.birthEvent(g.p)?.date || '', question: t('Weißt du, wann {name} geboren ist?', { name: St.fullName(g.p) }) });
      } catch (err) { console.error(err); }
    } else window.FT.openPerson(id, { view: 'family' });
  });
}

/** Administratoren: ganz oben, wenn keine E-Mails hinausgehen. */
async function mailTrouble(el) {
  const page = el.firstElementChild;
  const { trouble } = await St.api('GET', '/api/mail');
  if (page.isConnected) page.insertAdjacentHTML('afterbegin', mailNotice(trouble, { home: true }));
}

export default {
  title: N_('Start'),
  inspector: false,
  render(el) {
    const persons = S.data.persons;
    const name = S.settings.tree_name || NAME;
    const admin = St.can('admin');
    const user = St.me()?.user || null;
    if (!persons.length) {
      el.innerHTML = admin
        ? `<div class="page">${emptyState(t('Willkommen bei {name}', { name }), t('Dein Stammbaum ist noch leer. Lege die erste Person an oder importiere eine GEDCOM-Datei aus einem anderen Stammbaum-Programm.'),
          `<div class="btn-row" style="justify-content:center;margin-top:14px"><button class="btn primary" data-first>${icon('plus', 14)} ${esc(t('Erste Person'))}</button><a class="btn" href="#/settings">${icon('upload', 14)} ${esc(t('GEDCOM importieren'))}</a></div>`)}</div>`
        : `<div class="page">${emptyState(t('Willkommen bei {name}', { name }), St.can('add') ? t('Hier gibt es noch keine Personen. Lege die erste Person an.') : t('Hier gibt es noch keine Personen.'),
          St.can('add') ? `<div class="btn-row" style="justify-content:center;margin-top:14px"><button class="btn primary" data-first>${icon('plus', 14)} ${esc(t('Erste Person'))}</button></div>` : '')}</div>`;
      $('[data-first]', el)?.addEventListener('click', () => window.FT.newPersonDialog());
      if (admin) mailTrouble(el).catch(() => {});
      return;
    }
    const start = St.startPerson();
    // Mitglieder: eigene Person („Das bin ich“) als Einstieg, sonst die Hauptperson
    const self = user?.person_id && !St.person(user.person_id)?.anonymized ? St.person(user.person_id) : null;
    const heroP = !admin && self ? self : start;
    const heroRole = self && heroP?.id === self.id ? t('Das bin ich') : t('Hauptperson');
    // Generationen wie in der Statistik: Vorfahren + Hauptperson + Nachkommen
    const gens = start ? Math.max(0, ...St.ancestors(start.id, 60).values()) + 1 + Math.max(0, ...St.descendants(start.id, 60).values()) : 0;
    const ann = upcoming(S.data, { isLiving: p => St.isLiving(p), days: 30 });
    const bookmarks = persons.filter(p => p.bookmarked);
    const openTodos = S.data.todos.filter(x => x.status !== 'done');
    visitUser = user?.id || null;
    const ref = touchVisit(visitUser);
    const statsKey = 'ft.home.stats';
    const statsOpen = (store.get(statsKey) ?? (admin && !isNarrow() ? '1' : '0')) === '1';
    const first = user?.name ? user.name.trim().split(/\s+/)[0] : '';

    const hero = `<div class="home-hero${admin ? '' : ' compact'}">
        <div class="hero-text">
          ${admin ? `<h2>${esc(name)}</h2>` : `${St.offline() ? '' : `<p class="hero-over">${esc(name)}</p>`}<h2>${first ? th('Willkommen, {name}!', { name: esc(first) }) : esc(t('Willkommen bei {name}', { name }))}</h2>`}
          <p class="hero-stats">${esc(tn(persons.length, '{n} Person', '{n} Personen'))} · ${esc(tn(S.data.families.length, '{n} Familie', '{n} Familien'))} · ${esc(tn(gens, '{n} Generation', '{n} Generationen'))}</p>
          <div class="btn-row hero-btns">
            ${heroP ? `<a class="btn hero-fam" href="#/family/${esc(heroP.id)}">${icon('family', 14)} ${esc(t('Familienansicht'))}</a><a class="btn" href="#/tree/${esc(heroP.id)}">${icon('tree', 14)} ${esc(t('Interaktiver Baum'))}</a><a class="btn hero-fan" href="#/charts?type=fan&person=${esc(heroP.id)}">${icon('charts', 14)} ${esc(t('Fächerdiagramm'))}</a>` : ''}
            ${admin && self && start && self.id !== start.id ? `<a class="btn" href="#/family/${esc(self.id)}">${icon('user', 14)} ${esc(t('Meine Familie'))}</a>` : ''}
          </div>
        </div>
        ${heroP ? `<div class="hero-card">${personCard(heroP, { size: 'l', role: heroRole, showPlaces: true })}</div>` : ''}
      </div>`;

    const todosPanel = openTodos.length ? `<section class="panel panel-pad"><h3>${icon('todos', 15)} ${esc(t('Offene To-Dos'))} <span class="muted">(${esc(fmtNum(openTodos.length))})</span></h3>${openTodos.slice(0, 6).map(td => `<div class="rel-row">• ${esc(td.title)}${td.person_id && St.person(td.person_id) ? ` <span class="rel-role">${esc(St.fullName(St.person(td.person_id)))}</span>` : ''}</div>`).join('')}<a class="small" href="#/todos">${esc(t('Alle anzeigen'))} →</a></section>` : '';
    const bmPanel = bookmarks.length ? `<section class="panel panel-pad"><h3>${icon('star', 15)} ${esc(t('Lesezeichen||Liste'))}</h3>${bookmarks.map(mini).join('')}</section>` : '';

    if (admin) {
      // Gibt es private Personen, führt „GEDCOM-Export“ zur Auswahl (sie fehlen sonst unbemerkt in der Datei)
      const gedcom = persons.some(p => p.is_private) ? '#/settings' : '/api/export/gedcom?private=0';
      const recent = persons.slice().sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || '')).slice(0, 8);
      el.innerHTML = `<div class="page home">
        ${hero}
        <div class="home-cols">
          <div>
            ${annPanel(ann)}
            ${self ? familyPanel(self) : ''}
          </div>
          <div>
            ${installCard()}
            ${bmPanel}
            <section class="panel panel-pad">
              <h3>${esc(t('Werkzeuge'))}</h3>
              <div class="btn-row">
                <a class="btn small" href="#/check">${icon('check', 14)} ${esc(t('Plausibilität prüfen'))}</a>
                <a class="btn small" href="#/check?tab=research">${icon('search', 14)} ${esc(t('Forschungsassistent'))}</a>
                <a class="btn small" href="#/check?tab=dups">${icon('link', 14)} ${esc(t('Duplikate bereinigen'))}</a>
                <a class="btn small" href="#/kinship">${icon('kinship', 14)} ${esc(t('Verwandtschaftsrechner'))}</a>
                <a class="btn small" href="#/stats">${icon('stats', 14)} ${esc(t('Statistik'))}</a>
                ${St.can('export') ? `<a class="btn small" href="${gedcom}"${gedcom.startsWith('#') ? '' : ' data-confirm'}>${icon('download', 14)} ${esc(t('GEDCOM-Export'))}</a>` : ''}
              </div>
            </section>
            ${todosPanel}
            <section class="panel panel-pad"><h3>${esc(t('Zuletzt bearbeitet'))}</h3>${recent.map(mini).join('')}</section>
          </div>
        </div>
        ${statsPanel(persons, gens, statsOpen)}
        <section class="panel panel-pad home-changes" id="home-changes"><h3>${esc(t('Änderungsprotokoll'))}</h3><p class="muted small">${esc(t('Lädt …'))}</p></section>
      </div>`;
    } else {
      el.innerHTML = `<div class="page home home-member">
        ${hero}
        <div class="home-cols">
          <div>
            ${self ? familyPanel(self) : ''}
            ${newPanel(ref, user?.id)}
            ${annPanel(ann)}
          </div>
          <div>
            ${self && !St.offline() ? '<section class="panel panel-pad home-help" id="home-help" aria-labelledby="h-help" hidden></section>' : ''}
            ${installCard()}
            ${howToPanel()}
            ${bmPanel}
            ${todosPanel}
          </div>
        </div>
        ${statsPanel(persons, gens, statsOpen)}
      </div>`;
      const help = $('#home-help', el);
      if (help && self) fillHelp(help, self).catch(() => help.remove());
    }

    // Eigene Karte antippen → Familienansicht
    const card = $('.hero-card .pcard', el);
    if (card) {
      const open = () => window.FT.openPerson(card.dataset.pid, { view: 'family' });
      card.addEventListener('click', open);
      card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); open(); } });
    }
    $('#ann-more', el)?.addEventListener('click', e => {
      const b = e.currentTarget, show = b.getAttribute('aria-expanded') !== 'true';
      $$('[data-more]', el).forEach(x => { x.hidden = !show; });
      b.setAttribute('aria-expanded', String(show));
      b.textContent = show ? t('Weniger anzeigen') : t('{n} weitere zeigen', { n: fmtNum(ann.length - ANN_SHOWN) });
    });
    // Nur ein echtes Auf-/Zuklappen merken – „toggle“ feuert auch beim Einfügen eines offenen <details>
    let statsTouched = false;
    $('#home-stats summary', el)?.addEventListener('click', () => { statsTouched = true; });
    $('#home-stats', el)?.addEventListener('toggle', e => { if (statsTouched) store.set(statsKey, e.currentTarget.open ? '1' : '0'); });
    // Delegation an der Seite selbst (#view bleibt über Ansichten hinweg bestehen – dort keine Handler stapeln)
    el.firstElementChild.addEventListener('click', async e => {
      const ph = e.target.closest('[data-media]');
      if (ph) { const m = await import('./media.js').catch(() => null); m?.openMedia?.(ph.dataset.media, { list: $$('[data-media]', el).map(x => x.dataset.media) }); return; }
      if (e.target.closest('#inst-x')) { store.set('ft.home.install', 'off'); $('#home-install', el)?.remove(); return; }
      if (e.target.closest('#inst-go') && installPrompt) {
        const p = installPrompt;
        installPrompt = null; window.ftInstallPrompt = null; // ein Angebot lässt sich nur einmal zeigen
        try { await p.prompt(); await p.userChoice; } catch { /* abgebrochen */ }
        $('#home-install', el)?.remove();
      }
    });

    if (admin) mailTrouble(el).catch(() => {});
    // Änderungsprotokoll nur für Admins (Mitglieder bekommen es vom Server ohnehin nicht) – ganz unten
    if (admin) St.api('GET', '/api/changes?limit=10').then(res => {
      const box = el.querySelector('#home-changes');
      if (!box) return;
      const rows = Array.isArray(res) ? res : (res?.rows || res?.changes || []);
      box.innerHTML = `<h3>${esc(t('Änderungsprotokoll'))}</h3>${rows.length ? rows.map(r => `<div class="change-row"><time>${esc(changeTime(r.ts))}</time><span>${r.user_name ? `<b>${esc(r.ki ? kiName(r.user_name) : r.user_name)}</b> · ` : ''}${esc(ACTIONS[r.action] ? t(ACTIONS[r.action]) : r.action)}: ${esc(summaryText(r))}</span></div>`).join('') : `<p class="muted small">${esc(t('Noch keine Änderungen.'))}</p>`}
        <a class="small" href="#/history">${esc(t('Alle Änderungen'))} →</a>`;
    }).catch(() => {});
  },
};
