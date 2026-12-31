// Familienansicht – zentrale Bearbeitungsansicht:
// Großeltern, Eltern, Person mit Partner, Kinder und Geschwister.
import * as St from '../store.js';
import { S } from '../store.js';
import { $, $$, esc, icon, RINGS, personCard, placeholderCard, emptyState, personMissing, errorToast } from '../ui.js';
import { addParent, addPartner, fillPartner, addChild, addSibling, canAddRelative, canAddParent } from '../relatives.js';
import { editFamily, personHints } from '../inspector.js'; // personHints: „Geschichte lesen | 3 Fotos“ unter der mittleren Karte (nur am Handy sichtbar)
import { relationship } from '../kinship.js';
import { t, N_, getLang } from '../i18n.js';
import { fmtDate } from '../dates.js';

// Türkisch unterscheidet die Großmutter nach der Seite: babaanne (Vaterseite), anneanne (Mutterseite) – wie kinship.js
const TR_GRANDMOTHER = { f: 'Babaanne', m: 'Anneanne' };
/** Rolle eines Großelternteils; kind 'gf' = Großvater, 'gm' = Großmutter; side 'f' = Vaterseite, 'm' = Mutterseite. */
const grandRole = (kind, side) => (kind === 'gf' ? t('Großvater') : getLang() === 'tr' ? TR_GRANDMOTHER[side] : t('Großmutter'));

const selectedFamily = new Map(); // personId → familyId (gewählte Partnerschaft)
const selectedParents = new Map(); // personId → familyId (gewählte Elternfamilie)

// Zuletzt gezeigte Person: Einblend-Animation, Fokus und Ansage nur beim Personenwechsel –
// Speichern aus der Leiste zeichnet ruhig neu (onChange). Beim Verlassen der Ansicht zurückgesetzt.
let lastPid = null;
let live = null; // { el, route, off } der aktiven Familienansicht

/** Voller Name als Hinweis an der Karte – sehr lange Namen sind darauf gekürzt. */
const fullTitle = p => `title="${esc(St.fullName(p))}"`;

function slot(p, opts, placeholder) {
  return p ? personCard(p, opts) : placeholder;
}

/** Handy: Bearbeitungsleiste als Vollbild öffnen (am großen Bildschirm steht sie daneben). */
function openDetails() {
  if (!matchMedia('(max-width: 860px)').matches || document.getElementById('app')?.classList.contains('with-inspector')) return;
  document.getElementById('btn-inspector')?.click();
}

/** Unsichtbarer Live-Bereich (bleibt über Neuzeichnen hinweg bestehen, sonst sagen Bildschirmleser nichts an). */
function announce(text) {
  let box = document.getElementById('fam-live');
  if (!box) {
    box = document.createElement('div');
    box.id = 'fam-live';
    box.className = 'fam-sr';
    box.setAttribute('role', 'status');
    box.setAttribute('aria-live', 'polite');
    box.setAttribute('aria-atomic', 'true');
    document.body.appendChild(box);
  }
  box.textContent = '';
  setTimeout(() => { box.textContent = text; }, 60);
}

export default {
  title: N_('Familienansicht'),
  inspector: true,
  render(el, route) {
    live = { el, route, off: renderView(el, route) };
    return () => {
      const l = live;
      live = null;
      l?.off?.();
      // Ansicht verlassen (nicht nur neu gezeichnet) → nächster Besuch zählt als Neueinstieg
      setTimeout(() => { if (!live) lastPid = null; }, 0);
    };
  },
  /** Änderung gespeichert (z. B. aus der Bearbeitungsleiste): Karten und Linien ruhig neu, Fokus und Scrollstand bleiben. */
  onChange() {
    if (!live || !live.el.isConnected) return false;
    const p = St.personFor(live.route.arg);
    if (!p || p.id !== lastPid) return false; // Person gelöscht oder gewechselt → normal neu aufbauen
    const el = live.el;
    const top = el.scrollTop;
    const scrollers = $$('[data-keep-scroll]', el).map(x => [x.dataset.keepScroll, x.scrollTop]);
    const ae = document.activeElement;
    const focusPid = ae && el.contains(ae) ? ae.closest('.pcard[data-pid]')?.dataset.pid : null;
    const focusAct = ae && el.contains(ae) && !focusPid ? ae.closest('[data-act], [data-action]') : null;
    const actSel = focusAct ? `[data-${focusAct.dataset.act ? 'act' : 'action'}="${CSS.escape(focusAct.dataset.act || focusAct.dataset.action)}"]${focusAct.dataset.fid ? `[data-fid="${CSS.escape(focusAct.dataset.fid)}"]` : ''}` : null;
    try { live.off?.(); } catch (e) { console.error(e); }
    live.off = renderView(el, live.route, { quiet: true });
    el.scrollTop = top;
    for (const [k, y] of scrollers) { const x = $(`[data-keep-scroll="${k}"]`, el); if (x) x.scrollTop = y; }
    const again = focusPid ? $(`.pcard[data-pid="${CSS.escape(focusPid)}"]`, el) : actSel ? $(actSel, el) : null;
    again?.focus({ preventScroll: true });
    return true;
  },
};

function renderView(el, route, { quiet = false } = {}) {
  const p = St.personFor(route.arg);
  if (!p && S.data.persons.length) { personMissing(el, route.arg); lastPid = null; return null; }
  if (!p) {
    el.innerHTML = St.can('admin')
      ? emptyState(t('Noch keine Personen'), t('Lege die erste Person an oder importiere eine GEDCOM-Datei.'),
        `<div class="btn-row" style="justify-content:center;margin-top:12px"><button class="btn primary" data-first>${esc(t('Erste Person anlegen'))}</button><a class="btn" href="#/settings">${esc(t('GEDCOM importieren'))}</a></div>`)
      : emptyState(t('Noch keine Personen'), St.can('add') ? t('Lege die erste Person an.') : '',
        St.can('add') ? `<div class="btn-row" style="justify-content:center;margin-top:12px"><button class="btn primary" data-first>${esc(t('Erste Person anlegen'))}</button></div>` : '');
    $('[data-first]', el)?.addEventListener('click', () => window.FT.newPersonDialog());
    lastPid = null;
    return null;
  }
  if (!route.arg) history.replaceState(null, '', `#/family/${p.id}`);
  St.setCurrent(p.id);
  // Personenwechsel innerhalb der Ansicht: danach die mittlere Karte fokussieren und ansagen –
  // aber nur, wenn der Fokus vorher in der Ansicht lag (nicht aus Suche oder Leiste herausreißen)
  const changed = lastPid !== p.id;
  const switched = changed && lastPid !== null && !quiet;
  const ae = document.activeElement;
  const focusHere = !ae || ae === document.body || el.contains(ae);
  lastPid = p.id;

  const pfs = St.parentFamilies(p.id);
  let pfIdx = Math.max(0, pfs.findIndex(x => x.family.id === selectedParents.get(p.id)));
  const pf = pfs[pfIdx] || null;
  const father = pf?.father || null, mother = pf?.mother || null;
  const gpOf = par => (par ? St.parentsOf(par.id) : { father: null, mother: null });
  const gpF = gpOf(father), gpM = gpOf(mother);

  const partners = St.partnerFamilies(p.id);
  let fam = partners.find(x => x.family.id === selectedFamily.get(p.id)) || partners[0] || null;
  const kids = fam ? St.childrenOfFamily(fam.family.id) : [];
  const sibs = St.siblingsOf(p.id);
  const start = St.startPerson();
  const rel = start && start.id !== p.id ? relationship(start.id, p.id) : null;

  // „+“-Platzhalter nur mit Recht zum Ergänzen (Person bearbeitbar, betroffene Familie änderbar)
  const ghost = (size = '') => `<div class="pcard ghost${size ? ' size-' + size : ''}" aria-hidden="true"></div>`;
  const gpSlot = (q, par, kind, side) => {
    const role = grandRole(kind, side);
    if (q) return { html: personCard(q, { size: 's', role }), filled: true };
    return par && canAddParent(par.id, St.parentFamilies(par.id)[0]?.family.id)
      ? { html: placeholderCard(role, kind === 'gf' ? 'add-father' : 'add-mother', `data-of="${esc(par.id)}"`), filled: true }
      : { html: ghost('s'), filled: false };
  };
  const canParent = canAddParent(p.id, pf?.family.id);
  // Ohne sichtbare Elternfamilie entstünde eine neue Elternfamilie → wie „+ Vater/Mutter“ prüfen
  const canSibling = pfs.length ? canAddRelative(p.id, pfs[0].family.id) : canAddParent(p.id);
  const canPartner = canAddRelative(p.id);
  const canChild = canAddRelative(p.id, fam?.family.id);
  const canEditFam = f => St.can('editFamily', f.id);

  // Leere Generationszeilen gar nicht erst zeichnen (z. B. Betrachter, deren Freigabe die Eltern nicht umfasst):
  // die Bühne rückt nach oben, statt ein leeres Drittel zu zeigen.
  const gps = [gpSlot(gpF.father, father, 'gf', 'f'), gpSlot(gpF.mother, father, 'gm', 'f'), gpSlot(gpM.father, mother, 'gf', 'm'), gpSlot(gpM.mother, mother, 'gm', 'm')];
  const showGp = gps.some(x => x.filled);
  const showParents = !!(father || mother || canParent);
  const showSibHead = sibs.length > 0 || canSibling;

  // Frühestes datiertes Ereignis (Nikah oder Hochzeit) – mit Symbol davor, damit klar ist, welches gemeint ist
  const firstMarr = f => {
    const evs = St.familyEventsOf(f.id).filter(e => (e.type === 'MARR' || e.type === '_NIKAH') && e.date);
    return evs.sort((a, b) => String(a.date_sort || '').localeCompare(String(b.date_sort || '')))[0] || St.marriageEvent(f);
  };
  const marrSym = ev => (ev?.type === '_NIKAH' ? '☪\uFE0E' : '⚭');
  const marr = fam ? firstMarr(fam.family) : null;
  const marrDate = marr?.date ? fmtDate(marr.date) : '';
  const famLabel = f => {
    const m = firstMarr(f.family);
    return `${esc(f.partner ? St.fullName(f.partner) : t('Unbekannter Partner'))}${m?.date ? ` <small>${marrSym(m)} ${esc(fmtDate(m.date))}</small>` : ''}`;
  };
  const famEditable = fam ? canEditFam(fam.family) : false;
  const ringTitle = fam ? (famEditable ? t('Familie bearbeiten (Hochzeit, Scheidung, Kinder …)') : t('Familie ansehen (Hochzeit, Scheidung, Kinder …)')) : '';
  // Name des Ring-Knopfs mit Datum als ganzer Satz (das sichtbare Datum allein wäre kein verständlicher Name)
  const ringLabel = !marrDate ? ringTitle : marr.type === '_NIKAH'
    ? (famEditable ? t('Familie bearbeiten – Nikah am {date}', { date: marrDate }) : t('Familie ansehen – Nikah am {date}', { date: marrDate }))
    : (famEditable ? t('Familie bearbeiten – Hochzeit am {date}', { date: marrDate }) : t('Familie ansehen – Hochzeit am {date}', { date: marrDate }));

  el.innerHTML = `
    <div class="fam-top">
      <div class="fam-crumb">
        ${rel ? `<span class="chip rel-chip" title="${esc(t('Beziehung zur Hauptperson {name}', { name: St.fullName(start) }))}">${icon('kinship', 13)} ${esc(rel.label)}</span>` : (start?.id === p.id ? `<span class="chip rel-chip">${icon('home', 13)} ${esc(t('Hauptperson'))}</span>` : '')}
      </div>
      <div class="btn-row">
        ${start && start.id !== p.id ? `<a class="btn small" href="#/family/${esc(start.id)}">${icon('home', 14)} ${esc(t('Zur Hauptperson'))}</a>` : ''}
        <a class="btn small" href="#/tree/${esc(p.id)}">${icon('tree', 14)} ${esc(t('Baum'))}</a>
        <a class="btn small" href="#/charts?type=pedigree&person=${esc(p.id)}">${icon('charts', 14)} ${esc(t('Diagramm'))}</a>
        <a class="btn small" href="#/reports?type=person&person=${esc(p.id)}">${icon('reports', 14)} ${esc(t('Bericht'))}</a>
      </div>
    </div>
    <div class="fam-stage${changed ? ' fam-in' : ''}${showParents ? '' : ' no-parents'}" data-keep-scroll="stage">
      <svg class="fam-lines" aria-hidden="true"></svg>
      ${showParents ? `<div class="fam-grid${showGp ? '' : ' no-gp'}">
        <div class="fam-half left">
          ${showGp ? `<div class="gp-pair" data-pair="f">${gps[0].html}${gps[1].html}</div>` : ''}
          <div class="par-slot" data-slot="father">${slot(father, { role: t('Vater') }, canParent ? placeholderCard(t('Vater hinzufügen'), 'add-father', `data-of="${esc(p.id)}" data-fid="${esc(pf?.family.id || '')}"`) : ghost())}</div>
        </div>
        <div class="fam-half right">
          ${showGp ? `<div class="gp-pair" data-pair="m">${gps[2].html}${gps[3].html}</div>` : ''}
          <div class="par-slot" data-slot="mother">${slot(mother, { role: t('Mutter') }, canParent ? placeholderCard(t('Mutter hinzufügen'), 'add-mother', `data-of="${esc(p.id)}" data-fid="${esc(pf?.family.id || '')}"`) : ghost())}</div>
        </div>
      </div>` : ''}
      ${pf && father && mother ? `<button class="ring parents-ring" data-act="edit-family" data-fid="${esc(pf.family.id)}" title="${esc(canEditFam(pf.family) ? t('Ehe der Eltern bearbeiten') : t('Ehe der Eltern ansehen'))}">${RINGS}</button>` : ''}
      ${pfs.length > 1 ? `<div class="pf-switch seg">${pfs.map((x, i) => `<button class="${i === pfIdx ? 'on' : ''}" data-act="pick-pf" data-fid="${esc(x.family.id)}">${esc(parentsLabel(x.rel, i))}</button>`).join('')}</div>` : ''}

      <div class="center-row">
        <div class="sib-col${showSibHead ? '' : ' empty'}">
          ${showSibHead ? `<div class="col-head">${esc(t('Geschwister'))}${sibs.length ? ` <em>${sibs.length}</em>` : ''}</div>` : ''}
          ${sibs.length ? `<div class="sib-list" data-keep-scroll="sibs">${sibs.map(s => personCard(s.person, { size: 's', role: s.half ? t('Halbgeschwister') : '' })).join('')}</div>` : ''}
          ${canSibling ? placeholderCard(t('Geschwister||hinzufügen'), 'add-sibling', 'data-size="s"') : ''}
        </div>
        <div class="self-slot" data-slot="self">${personCard(p, { size: 'l', selected: true, showPlaces: true, attrs: fullTitle(p) })}${personHints(p)}</div>
        <div class="partner-col${!fam && !canPartner ? ' empty' : ''}">
          ${fam ? `<button class="ring${marrDate ? ' has-date' : ''}" data-act="edit-family" data-fid="${esc(fam.family.id)}" title="${esc(ringTitle)}" aria-label="${esc(ringLabel)}">${RINGS}${marrDate ? `<small class="ring-date" aria-hidden="true">${marrSym(marr)} ${esc(marrDate)}</small>` : ''}</button>` : '<span class="ring-spacer"></span>'}
          <div class="partner-slot" data-slot="partner">
            ${fam?.partner ? personCard(fam.partner, { role: partnerRole(fam), attrs: fullTitle(fam.partner) })
  : (fam ? canAddRelative(p.id, fam.family.id) : canPartner) ? placeholderCard(t('Partner hinzufügen'), fam ? 'fill-partner' : 'add-partner', fam ? `data-fid="${esc(fam.family.id)}"` : '')
    : ghost()}
            ${partners.length > 1 || (fam && canPartner) ? `<div class="partner-list">
              ${partners.length > 1 ? partners.map(f => `<button class="pchip${f === fam ? ' on' : ''}" data-act="pick-fam" data-fid="${esc(f.family.id)}">${famLabel(f)}</button>`).join('') : ''}
              ${fam && canPartner ? `<button class="pchip add" data-act="add-partner">${icon('plus', 12)} ${esc(t('Weiterer Partner'))}</button>` : ''}
            </div>` : ''}
          </div>
        </div>
      </div>

      ${kids.length || canChild ? `<div class="kids-head col-head">${esc(t('Kinder'))}${kids.length ? ` <em>${kids.length}</em>` : ''}${fam?.partner ? ` <span class="muted">${esc(t('mit {name}', { name: St.fullName(fam.partner) }))}</span>` : ''}</div>
      <div class="kids-row${kids.length > 5 ? ' many' : ''}">
        ${kids.map(k => personCard(k, { size: kids.length > 5 ? 's' : 'm' })).join('')}
        ${canChild ? placeholderCard(t('Kind hinzufügen'), 'add-child', fam ? `data-fid="${esc(fam.family.id)}"` : '') : ''}
      </div>` : ''}
    </div>
    <div class="fam-hint muted small"><span class="hint-keys">${esc(t('Klick auf eine Person zentriert sie · Pfeiltasten ↑ ↓ ← → navigieren, ⇧↑ zur Mutter · Enter öffnet die markierte Karte · Ringe öffnen Ehe/Familie'))}</span><span class="hint-touch">${esc(t('Tippen auf eine Person zentriert sie · Ringe öffnen Ehe/Familie'))}</span></div>`;

  const stage = $('.fam-stage', el);
  $('[data-slot="self"] .pcard-text', stage)?.insertAdjacentHTML('beforeend', `<div class="pcard-open">${icon('user', 14)}${esc(t('Details ansehen'))}</div>`);
  const draw = () => drawLines(stage);
  requestAnimationFrame(draw);
  const ro = new ResizeObserver(draw);
  ro.observe(stage);
  $$('img', stage).forEach(img => img.addEventListener('load', draw, { once: true }));

  if (switched) {
    // nach app.render (das ggf. selbst fokussiert) – deshalb erst danach
    setTimeout(() => {
      if (!stage.isConnected) return;
      if (focusHere) $('[data-slot="self"] .pcard', stage)?.focus({ preventScroll: true });
      announce(t('Jetzt in der Mitte: {name}', { name: St.fullName(p) }));
    }, 0);
  }

  const open = pid => window.FT.openPerson(pid, { view: 'family' });
  const onClick = async e => {
    const act = e.target.closest('[data-action], [data-act]');
    if (act) {
      e.stopPropagation();
      const a = act.dataset.action || act.dataset.act;
      try { await handle(a, act, p, fam); } catch (err) { errorToast(err); }
      return;
    }
    const card = e.target.closest('.pcard[data-pid]');
    if (!card) return;
    if (card.dataset.pid !== p.id) open(card.dataset.pid);
    else openDetails(); // die mittlere Person ist schon geöffnet – am Handy zeigt erst die Leiste Lebensdaten und Fotos
  };
  el.addEventListener('click', onClick);

  // Enter/Leertaste auf einer fokussierten Karte öffnet sie. Am Ansichtselement (nicht am document), damit eine
  // globale Tastatur-Delegation für Karten nicht doppelt auslöst: wer zuerst handelt, setzt defaultPrevented.
  const onCardKey = e => {
    if (e.defaultPrevented || (e.key !== 'Enter' && e.key !== ' ') || e.metaKey || e.ctrlKey || e.altKey) return;
    const card = e.target.closest?.('.pcard[data-pid]');
    // die mittlere Person ist schon geöffnet: Klick auslösen lassen (öffnet am Handy die Leiste) → nichts abfangen
    if (!card || !stage.contains(card) || card.dataset.pid === p.id) return;
    e.preventDefault();
    e.stopPropagation();
    open(card.dataset.pid);
  };
  el.addEventListener('keydown', onCardKey);

  const onKey = e => {
    if (document.querySelector('.modal-wrap')) return; // offener Dialog hat Vorrang
    if (e.defaultPrevented) return;
    if (e.target.closest?.('input, textarea, select, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey) return;
    let target = null;
    if (e.key === 'ArrowUp') target = e.shiftKey ? (mother || father) : (father || mother);
    else if (e.key === 'ArrowDown' && !e.shiftKey) target = kids[0];
    else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.shiftKey) {
      const all = [...sibs.map(s => s.person), p].sort((a, b) => (St.birthEvent(a)?.date_sort || '9').localeCompare(St.birthEvent(b)?.date_sort || '9'));
      const i = all.findIndex(x => x.id === p.id);
      target = all[i + (e.key === 'ArrowLeft' ? -1 : 1)] || (e.key === 'ArrowRight' ? fam?.partner : null);
    }
    if (target) { e.preventDefault(); open(target.id); }
  };
  document.addEventListener('keydown', onKey);
  return () => { ro.disconnect(); el.removeEventListener('click', onClick); el.removeEventListener('keydown', onCardKey); document.removeEventListener('keydown', onKey); };
}

/** Beschriftung der Elternfamilie im Umschalter (leibliche, Adoptiv-, Pflegeeltern …). */
function parentsLabel(rel, i) {
  if (rel === 'natural') return t('Leibliche Eltern');
  if (rel === 'adopted') return t('Adoptiveltern');
  if (rel === 'foster') return t('Pflegeeltern');
  return t('Eltern {n}', { n: i + 1 });
}

function partnerRole(f) {
  const rt = f.family.rel_type;
  const g = f.partner?.gender;
  if (rt === 'divorced') return g === 'M' ? t('Ex-Ehemann') : g === 'F' ? t('Ex-Ehefrau') : t('Ex-Partner');
  if (rt === 'partner' || rt === 'unknown') return g === 'F' ? t('Partnerin') : t('Partner');
  if (rt === 'engaged') return g === 'F' ? t('Verlobte') : t('Verlobter');
  return g === 'M' ? t('Ehemann') : g === 'F' ? t('Ehefrau') : t('Ehepartner');
}

async function handle(a, btn, p, fam) {
  switch (a) {
    // data-fid nur bei den direkten Eltern-Platzhaltern (gewählte Elternfamilie, z. B. Adoptiveltern)
    case 'add-father': await addParent(btn.dataset.of || p.id, 'M', btn.dataset.fid || null); break;
    case 'add-mother': await addParent(btn.dataset.of || p.id, 'F', btn.dataset.fid || null); break;
    case 'add-sibling': await addSibling(p.id); break;
    case 'add-partner': {
      const fid = await addPartner(p.id);
      if (fid) { selectedFamily.set(p.id, fid); window.FT.go(location.hash); }
      break;
    }
    case 'fill-partner': await fillPartner(p.id, btn.dataset.fid); break;
    case 'add-child': await addChild(p.id, btn.dataset.fid || null); break;
    case 'edit-family': await editFamily(btn.dataset.fid); break;
    case 'pick-fam': selectedFamily.set(p.id, btn.dataset.fid); window.FT.go(location.hash); break;
    case 'pick-pf': selectedParents.set(p.id, btn.dataset.fid); window.FT.go(location.hash); break;
    default:
  }
}

// ---------- Verbindungslinien ----------

function drawLines(stage) {
  const svg = $('.fam-lines', stage);
  if (!svg) return;
  const sr = stage.getBoundingClientRect();
  const box = el => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (!r.width) return null;
    return { l: r.left - sr.left + stage.scrollLeft, r: r.right - sr.left + stage.scrollLeft, t: r.top - sr.top + stage.scrollTop, b: r.bottom - sr.top + stage.scrollTop, cx: (r.left + r.right) / 2 - sr.left + stage.scrollLeft, cy: (r.top + r.bottom) / 2 - sr.top + stage.scrollTop };
  };
  svg.setAttribute('width', stage.scrollWidth);
  svg.setAttribute('height', stage.scrollHeight);
  const paths = [];
  const line = (x1, y1, x2, y2) => paths.push(`M${x1},${y1}L${x2},${y2}`);
  const elbow = (x1, y1, x2, y2) => {
    const my = (y1 + y2) / 2;
    paths.push(`M${x1},${y1}V${my}H${x2}V${y2}`);
  };

  // Großeltern → Eltern
  for (const [pair, slotName] of [['f', 'father'], ['m', 'mother']]) {
    const cards = $$(`.gp-pair[data-pair="${pair}"] .pcard[data-pid]`, stage).map(box).filter(Boolean);
    const par = box($(`[data-slot="${slotName}"] .pcard`, stage));
    if (!cards.length || !par) continue;
    // Schmales Layout: Großvater und Großmutter untereinander – kurze senkrechte Verbindung, Abstammung ab der Mitte
    // unter dem Stapel (keine schräge Paarlinie durch den Spalt)
    const stackedGp = cards.length === 2 && cards[1].t >= cards[0].b - 2;
    if (stackedGp) {
      line(cards[0].cx, cards[0].b, cards[1].cx, cards[1].t);
      elbow(cards[1].cx, cards[1].b, par.cx, par.t);
      continue;
    }
    if (cards.length === 2) line(cards[0].r, cards[0].cy, cards[1].l, cards[1].cy);
    const x = cards.length === 2 ? (cards[0].r + cards[1].l) / 2 : cards[0].cx;
    const y = cards.length === 2 ? cards[0].cy : cards[0].b;
    elbow(x, y, par.cx, par.t);
  }
  // Eltern → Person
  const fa = box($('[data-slot="father"] .pcard[data-pid]', stage));
  const mo = box($('[data-slot="mother"] .pcard[data-pid]', stage));
  const self = box($('[data-slot="self"] .pcard', stage));
  if (self && (fa || mo)) {
    let x, y;
    // Paarlinie waagerecht in der gemeinsamen Höhe beider Karten (verschieden hohe Karten: keine schräge Linie)
    if (fa && mo) {
      const lo = Math.max(fa.t, mo.t), hi = Math.min(fa.b, mo.b);
      y = hi > lo ? (lo + hi) / 2 : (fa.cy + mo.cy) / 2;
      line(fa.r, y, mo.l, y); x = (fa.r + mo.l) / 2;
    } else { const o = fa || mo; x = o.cx; y = o.b; }
    // steht die Person fast genau darunter: gerade Linie statt eines kleinen Knicks
    if (fa && mo && Math.abs(x - self.cx) < 30) line(x, y, x, self.t); else elbow(x, y, self.cx, self.t);
    const ring = $('.parents-ring', stage);
    if (ring && fa && mo) { ring.style.left = `${x}px`; ring.style.top = `${y}px`; }
  }
  // Person ↔ Partner
  const partner = box($('[data-slot="partner"] .pcard[data-pid]', stage));
  const ring = box($('.partner-col > .ring', stage));
  const ringDate = box($('.partner-col > .ring .ring-date', stage));
  // schmales Layout: Partner steht unter der Person (Ring dazwischen) statt daneben
  const stacked = !!(self && partner && partner.t >= self.b - 2);
  if (self && partner) {
    if (stacked) elbow(self.cx, self.b, partner.cx, partner.t);
    else line(self.r, self.cy, partner.l, partner.cy);
  }
  // Paar → Kinder: die Linie beginnt nie im Hochzeitsdatum (Etikett unter bzw. neben dem Ring)
  const kids = $$('.kids-row .pcard[data-pid]', stage).map(box).filter(Boolean);
  if (self && kids.length) {
    let sx = self.cx, sy = self.b;
    if (stacked) {
      // unter Partnerkarte und Partnerliste weiter
      const col = box($('[data-slot="partner"]', stage)) || partner;
      sx = partner.cx; sy = col.b;
    } else if (partner) {
      sx = ring ? ring.cx : (self.r + partner.l) / 2;
      sy = ring ? ring.cy : self.cy;
      if (ring && ringDate && ringDate.t > ring.cy && ringDate.l <= sx && ringDate.r >= sx) sy = ringDate.b;
    }
    const top = Math.min(...kids.map(k => k.t));
    const busY = top - 18;
    const rows = new Map();
    for (const k of kids) { const key = Math.round(k.t); if (!rows.has(key)) rows.set(key, []); rows.get(key).push(k); }
    const first = [...rows.values()][0];
    // Kind der ersten Reihe fast genau unter dem Paar: Linie gerade durchziehen statt mit kleinem Versatz
    const under = first.find(k => Math.abs(k.cx - sx) < 10);
    if (under) sx = under.cx;
    paths.push(`M${sx},${sy}V${busY}`);
    const xs = first.map(k => k.cx).concat(sx);
    line(Math.min(...xs), busY, Math.max(...xs), busY);
    for (const k of first) line(k.cx, busY, k.cx, k.t);
  }
  svg.innerHTML = `<path d="${paths.join('')}" />`;
}
