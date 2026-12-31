// Verwandtschaftsrechner: Beziehung zwischen zwei Personen inkl. Verbindungsweg.
import * as St from '../store.js';
import { S } from '../store.js';
import { esc, icon, personCard, pickPerson, emptyState } from '../ui.js';
import { relationship, relationshipPath, bloodRelation } from '../kinship.js';
import { t, tn, th, N_ } from '../i18n.js';

export default {
  title: N_('Verwandtschaft'),
  inspector: false,
  render(el, route) {
    let a = St.person(route.query.get('a')) || St.startPerson();
    let b = St.person(route.query.get('b')) || St.currentPerson();
    if (!a || !S.data.persons.length) { el.innerHTML = `<div class="page">${emptyState(t('Keine Personen vorhanden'))}</div>`; return; }
    if (b && a.id === b.id) b = null;
    const go = (na, nb) => window.FT.go(`#/kinship?a=${encodeURIComponent(na || '')}&b=${encodeURIComponent(nb || '')}`);

    let result = '';
    if (a && b) {
      const r = relationship(a.id, b.id);
      const rev = relationship(b.id, a.id);
      const path = relationshipPath(a.id, b.id);
      const br = bloodRelation(a.id, b.id);
      const lcas = br ? br.lca.map(St.person).filter(Boolean) : [];
      // Umkehrung als ganzer Satz – "Nicht verwandt"/"Entfernt verbunden" passen nicht in "A ist … von B";
      // hat die Sprache ein Wort für den Weg (tr Bacanak, Dünür; en „Brother-in-law (…)“), steht es wie sonst da
      const revSteps = rev.kind === 'path' ? rev.path.length - 1 : 0;
      const back = rev.kind === 'none' ? t('Die beiden Personen sind nicht miteinander verwandt.')
        : rev.kind === 'path' && !rev.named ? tn(revSteps, 'Die beiden sind über {n} Schritt entfernt miteinander verbunden.', 'Die beiden sind über {n} Schritte entfernt miteinander verbunden.')
          : t('Umgekehrt ist {a} für {b}: {beziehung}', { a: St.fullName(a), b: St.fullName(b), beziehung: rev.label });
      // Grad nach § 1589 BGB = Zahl der vermittelnden Geburten (up + down)
      const grad = br ? br.up + br.down : 0;
      const line = br && (br.up === 0 || br.down === 0)
        ? t('Blutsverwandt in gerader Linie im {n}. Grad (§ 1589 BGB)', { n: grad })
        : t('Blutsverwandt in der Seitenlinie im {n}. Grad (§ 1589 BGB)', { n: grad });
      const steps = path ? path.length - 1 : 0;
      result = `<div class="panel kin-result">
        <div class="muted">${esc(t('{b} ist für {a}:', { a: St.fullName(a), b: St.fullName(b) }))}</div>
        <h2>${esc(r.label)}</h2>
        <div class="muted">${esc(back)}</div>
        ${br && br.up + br.down > 0 ? `<p class="small muted" style="margin-top:8px">${esc(line)}${lcas.length ? ` · ${th('Gemeinsame Vorfahren: {namen}', { namen: lcas.map(p => `<a href="#/family/${esc(p.id)}">${esc(St.fullName(p))}</a>`).join(' & ') })}` : ''}</p>` : ''}
        ${path ? `<h4 class="sub" style="margin-top:20px">${esc(tn(steps, 'Verbindungsweg ({n} Schritt)', 'Verbindungsweg ({n} Schritte)'))}</h4>
          <div class="kin-path">${path.map((s, i) => `${i ? `<div class="arrow"><span>${esc(s.edge)}</span><i aria-hidden="true">→</i></div>` : ''}${personCard(St.person(s.id), { size: 's' })}`).join('')}</div>` : ''}
      </div>`;
    }

    el.innerHTML = `<div class="page">
      <p class="muted">${esc(t('Berechnet die Verwandtschaftsbeziehung zwischen zwei beliebigen Personen – mit deutschen Bezeichnungen (Cousin 2. Grades, Großonkel, Schwägerin …) und dem kürzesten Verbindungsweg.'))}</p>
      <div class="kin-grid">
        <div><div class="col-head" style="margin-bottom:6px">${esc(t('Person {x}', { x: 'A' }))}</div>${personCard(a, { size: 'l', attrs: `data-pick="a" title="${esc(t('Andere Person'))}"` })}<button class="btn small" data-pick="a" style="margin-top:8px">${icon('search', 13)} ${esc(t('Andere Person'))}</button></div>
        <button class="btn kin-swap" data-swap${b ? '' : ' disabled'}><span aria-hidden="true">⇄</span> ${esc(t('Tauschen'))}</button>
        <div><div class="col-head" style="margin-bottom:6px">${esc(t('Person {x}', { x: 'B' }))}</div>${b ? personCard(b, { size: 'l', attrs: `data-pick="b" title="${esc(t('Andere Person'))}"` }) : `<button type="button" class="pcard placeholder size-l" data-pick="b">${icon('plus', 16)} ${esc(t('Person wählen'))}</button>`}<button class="btn small" data-pick="b" style="margin-top:8px">${icon('search', 13)} ${esc(b ? t('Andere Person') : t('Person wählen'))}</button></div>
      </div>
      ${result}
    </div>`;
    el.querySelector('.page').addEventListener('click', async e => {
      // Auswahl für A bzw. B: der Knopf und die ganze Karte (bzw. das gestrichelte Feld) darüber
      const pk = e.target.closest('[data-pick]');
      if (pk) {
        const c = await pickPerson({ title: t('Person {x} wählen', { x: pk.dataset.pick.toUpperCase() }), allowNew: false });
        if (!c) return;
        return pk.dataset.pick === 'a' ? go(c.id, b?.id) : go(a.id, c.id);
      }
      if (e.target.closest('[data-swap]')) return go(b?.id, a.id);
      const card = e.target.closest('.pcard[data-pid]');
      if (card) window.FT.openPerson(card.dataset.pid);
    });
  },
};

