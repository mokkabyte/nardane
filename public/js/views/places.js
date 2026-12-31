// Orte: Liste, Karte (Leaflet; Kartenbilder und Koordinatensuche laut S.me.map, siehe MAP in server.mjs), Ortsdetails, Zusammenführen.
import * as St from '../store.js';
import { S } from '../store.js';
import { $, $$, esc, icon, personLink, toast, errorToast, confirmDialog, emptyState } from '../ui.js';
import { saveError, syncFields } from '../inspector.js';
import { t, tn, N_, compare, getLang } from '../i18n.js';
import { fmtDate } from '../dates.js';

let leafletPromise = null;
export function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  leafletPromise ||= new Promise((resolve, reject) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
    // Prüfsummen (Subresource Integrity, wie von Leaflet veröffentlicht): ein verändertes Skript vom CDN wird nicht ausgeführt
    css.integrity = 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=';
    css.crossOrigin = 'anonymous';
    document.head.append(css);
    const s = document.createElement('script');
    s.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
    s.integrity = 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=';
    s.crossOrigin = 'anonymous';
    s.onload = () => resolve(window.L);
    const fail = () => { css.remove(); s.remove(); leafletPromise = null; reject(new Error(t('Karte konnte nicht geladen werden (offline?)'))); };
    s.onerror = fail;
    css.onerror = fail; // z. B. Prüfsumme passt nicht – sonst erschiene die Karte ohne Stile
    document.head.append(s);
  });
  return leafletPromise;
}

const extern = (url, text) => `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(text)}</a>`;
/** Quellenangabe der Karte: Mitwirkende von OpenStreetMap oder die eingestellte (FT_TILE_ATTRIBUTION), davon nur Text und Verweise. */
function mapSource(html) {
  if (!html) return `&copy; ${extern('https://www.openstreetmap.org/copyright', t('OpenStreetMap-Mitwirkende'))}`;
  const nur = n => [...n.childNodes].map(k => (k.nodeType === 3 ? esc(k.data) : k.tagName === 'A' && /^https?:/i.test(k.getAttribute('href') || '') ? extern(k.href, k.textContent) : nur(k))).join('');
  return nur(new DOMParser().parseFromString(html, 'text/html').body);
}

const state = { q: '', sel: null, route: null };

/**
 * Batch-Operationen zum Zusammenführen: Ereignisse der Duplikate auf `keepId` umhängen, Duplikate löschen.
 * fill: leere Felder des Zielorts (Region, Land, Koordinaten, Notizen) aus den Duplikaten ergänzen.
 */
export function placeMergeOps(keepId, dupIds, { fill = false } = {}) {
  const ops = [];
  const keep = St.place(keepId);
  if (fill && keep) {
    const patch = {};
    for (const d of dupIds.map(St.place).filter(Boolean)) {
      for (const k of ['county', 'state', 'country', 'notes']) if (!keep[k] && !patch[k] && d[k]) patch[k] = d[k];
      if (keep.lat == null && patch.lat == null && d.lat != null && d.lon != null) { patch.lat = d.lat; patch.lon = d.lon; }
    }
    if (Object.keys(patch).length) ops.push({ op: 'update', entity: 'places', id: keepId, data: patch });
  }
  for (const id of dupIds) {
    for (const ev of S.placeEvents.get(id) || []) ops.push({ op: 'update', entity: 'events', id: ev.id, data: { place_id: keepId } });
    ops.push({ op: 'delete', entity: 'places', id });
  }
  return ops;
}
// Suche wie in searchPersons: türkische Buchstaben/Akzente egal (St.searchTerms), jedes Wort muss vorkommen
const { searchTerms, searchMatches: matches } = St;
const coarse = () => { try { return matchMedia('(pointer: coarse)').matches; } catch { return false; } };
const narrow = () => { try { return matchMedia('(max-width: 860px)').matches; } catch { return false; } };

/** Personen mit einem Ereignis an diesem Ort (bei Familienereignissen beide Partner) – auch für den Ortsfilter der Personenliste. */
export function persons(placeId) {
  const out = new Map();
  for (const ev of S.placeEvents.get(placeId) || []) {
    const ids = ev.person_id ? [ev.person_id] : [St.family(ev.family_id)?.man_id, St.family(ev.family_id)?.woman_id];
    for (const id of ids.filter(Boolean)) out.set(id, St.person(id));
  }
  return [...out.values()].filter(Boolean);
}

export default {
  title: N_('Orte'),
  inspector: false,
  render(el, route) {
    // Die Route wählt nur beim Navigieren aus – beim Neuzeichnen gilt die aktuelle Auswahl weiter
    if (route !== state.route && route.arg) state.sel = route.arg;
    state.route = route;
    const karte = (!St.offline() && S.me?.map) || {}; // { tiles, attribution, geocoder }, leer = abgeschaltet
    if (!S.data.places.length) {
      el.innerHTML = `<div class="page">${emptyState(t('Noch keine Orte'), t('Orte entstehen automatisch, wenn du bei einem Ereignis einen Ort einträgst.'))}</div>`;
      return;
    }
    el.innerHTML = `<div class="page" style="max-width:none">
      <div class="split">
        <div>
          <div class="filters"><input type="search" id="pl-q" placeholder="${esc(t('Ort suchen …'))}" value="${esc(state.q)}"><span class="list-count" id="pl-count"></span></div>
          <div class="list-wrap" data-keep-scroll="places"><table class="list"><thead><tr><th>${esc(t('Ort'))}</th><th>${esc(t('Region / Land'))}</th><th title="${esc(t('Ereignisse'))}">${esc(t('Ereig.'))}</th></tr></thead><tbody id="pl-body"></tbody></table></div>
        </div>
        <div class="detail">
          ${St.offline() ? `<p class="muted small">${esc(t('Die Karte braucht Internet und fehlt deshalb in der Offline-Datei.'))}</p>`
    : karte.tiles ? `<div class="map" id="pl-map"><div class="empty small">${esc(t('Karte wird geladen …'))}</div></div>` : ''}
          <div class="panel panel-pad" id="pl-detail" style="margin-top:14px"></div>
        </div>
      </div></div>`;
    const body = $('#pl-body', el);
    const draw = () => {
      const terms = searchTerms(state.q);
      const rows = S.data.places.filter(p => matches(terms, St.placeName(p)))
        .sort((a, b) => compare(a.name || a.state || a.country, b.name || b.state || b.country));
      body.innerHTML = rows.map(p => `<tr data-id="${esc(p.id)}" class="${p.id === state.sel ? 'on' : ''}">
        <td><button type="button" class="cell-btn" data-open>${esc(St.placeName(p, { short: true }) || '—')}</button>${p.lat != null ? ` <span class="muted" title="${esc(t('Koordinaten vorhanden'))}">${icon('places', 12)}</span>` : ''}</td>
        <td class="muted small">${esc([p.county, p.state, p.country].filter(Boolean).join(', '))}</td>
        <td>${(S.placeEvents.get(p.id) || []).length || ''}</td></tr>`).join('');
      $('#pl-count', el).textContent = tn(rows.length, '{n} Ort', '{n} Orte');
    };
    draw();
    $('#pl-q', el).addEventListener('input', e => { state.q = e.target.value; draw(); });

    let map = null, gone = false, markers = new Map();
    const select = id => {
      state.sel = id;
      $$('tr.on', body).forEach(x => x.classList.remove('on'));
      body.querySelector(`tr[data-id="${CSS.escape(id)}"]`)?.classList.add('on');
      renderDetail(id);
      showOnMap(id);
    };
    const showOnMap = id => {
      const p = St.place(id);
      if (map && p?.lat != null) { map.setView([p.lat, p.lon], Math.max(map.getZoom(), 9)); markers.get(id)?.openPopup(); }
    };
    body.addEventListener('click', e => {
      const tr = e.target.closest('tr[data-id]');
      if (!tr) return;
      select(tr.dataset.id);
      // Am Handy steht das Detail unter der Liste – dorthin springen
      if (narrow()) $('.detail', el)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    const renderDetail = id => {
      const box = $('#pl-detail', el);
      const p = St.place(id);
      const n = p ? persons(p.id).length : 0;
      const toList = n ? `<p style="margin:0 0 8px"><a class="btn small" href="#/persons?place=${esc(encodeURIComponent(p.id))}">${icon('persons', 13)} ${esc(tn(n, '{n} Person anzeigen', 'Alle {n} Personen anzeigen'))}</a></p>` : '';
      // Orte sind gemeinsamer Bestand: Mitglieder ändern nur selbst angelegte Orte; löschen/zusammenführen nur als Admin
      const admin = St.can('admin');
      const edit = admin || (!!p && St.can('add') && !!p.created_by && p.created_by === St.me()?.user?.id);
      if (!p) { box.innerHTML = `<p class="muted">${esc(edit ? t('Wähle einen Ort aus der Liste, um ihn zu bearbeiten.') : t('Wähle einen Ort aus der Liste, um ihn anzusehen.'))}</p>`; return; }
      const evs = (S.placeEvents.get(p.id) || []).slice().sort((a, b) => (a.date_sort || '9').localeCompare(b.date_sort || '9'));
      const evRows = evs.map(ev => `<div class="rel-row pl-ev"><span class="muted">${esc(fmtDate(ev.date))}</span><span>${esc(St.eventLabel(ev))}</span>${ev.person_id ? personLink(St.person(ev.person_id), { dates: false }) : [St.family(ev.family_id)?.man_id, St.family(ev.family_id)?.woman_id].filter(Boolean).map(i => personLink(St.person(i), { dates: false })).join(' & ')}</div>`).join('') || `<p class="muted small">${esc(t('Keine Ereignisse'))}</p>`;
      if (!edit) {
        const rows = [[t('Ort'), p.name], [t('Kreis / Bezirk'), p.county], [t('Bundesland / Provinz'), p.state], [t('Land'), p.country],
          [t('Koordinaten'), p.lat != null && p.lon != null ? `${p.lat}, ${p.lon}` : '']].filter(([, v]) => v);
        box.innerHTML = `
          <div class="page-head" style="margin-bottom:8px"><h3 style="margin:0">${esc(St.placeName(p) || t('Ort'))}</h3></div>
          <table class="list" style="margin-bottom:6px"><tbody>${rows.map(([k, v]) => `<tr><td class="muted small" style="width:40%">${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</tbody></table>
          ${p.notes ? `<p style="white-space:pre-wrap">${esc(p.notes)}</p>` : ''}
          <h4 class="sub">${esc(t('Ereignisse an diesem Ort ({n})', { n: evs.length }))}</h4>
          ${toList}${evRows}`;
        return;
      }
      box.dataset.rec = `places:${p.id}`;
      const others = S.data.places.filter(x => x.id !== p.id).sort((a, b) => compare(St.placeName(a), St.placeName(b)));
      box.innerHTML = `
        <div class="page-head" style="margin-bottom:8px"><h3 style="margin:0">${esc(St.placeName(p) || t('Ort'))}</h3>
          <div class="btn-row">${karte.geocoder ? `<button class="btn small" data-geo>${icon('search', 13)} ${esc(t('Koordinaten suchen'))}</button>` : ''}${admin ? `<button class="btn small danger" data-del title="${esc(t('Löschen'))}" aria-label="${esc(t('Löschen'))}">${icon('trash', 13)}</button>` : ''}</div></div>
        <div class="save-status rec-status" role="status" aria-live="polite"></div>
        ${karte.geocoder && !karte.tiles ? `<p class="muted small">${esc(t('Koordinaten suchen'))}: ${mapSource('')}</p>` : ''}
        <div class="grid2">
          <label class="field"><span>${esc(t('Ort'))}</span><input data-f="name" value="${esc(p.name)}"></label>
          <label class="field"><span>${esc(t('Kreis / Bezirk (İlçe)'))}</span><input data-f="county" value="${esc(p.county)}"></label>
          <label class="field"><span>${esc(t('Bundesland / Provinz (İl)'))}</span><input data-f="state" value="${esc(p.state)}"></label>
          <label class="field"><span>${esc(t('Land'))}</span><input data-f="country" value="${esc(p.country)}"></label>
          <label class="field"><span>${esc(t('Breitengrad'))}</span><input data-f="lat" value="${esc(p.lat ?? '')}" placeholder="${esc(t('z. B. 52.5200'))}"></label>
          <label class="field"><span>${esc(t('Längengrad'))}</span><input data-f="lon" value="${esc(p.lon ?? '')}" placeholder="${esc(t('z. B. 13.4050'))}"></label>
        </div>
        <label class="field"><span>${esc(t('Notizen'))}</span><textarea data-f="notes" rows="2">${esc(p.notes)}</textarea></label>
        ${admin ? `<div class="field"><span>${esc(t('Mit anderem Ort zusammenführen (Duplikat)'))}</span>
          <div class="btn-row"><select id="pl-merge" style="flex:1 1 180px;min-width:0"><option value="">${esc(t('Ort wählen …'))}</option>${others.map(o => `<option value="${esc(o.id)}">${esc(St.placeName(o))}</option>`).join('')}</select><button class="btn small" data-merge>${esc(t('Zusammenführen'))}</button></div>
        </div>` : ''}
        <h4 class="sub">${esc(t('Ereignisse an diesem Ort ({n})', { n: evs.length }))}</h4>
        ${toList}${evRows}`;
      // Sicher speichern wie in der Bearbeitungsleiste (Warteschlange bei Funkloch); silent: nicht unter dem Cursor neu zeichnen
      box.querySelectorAll('[data-f]').forEach(inp => inp.addEventListener('input', () => {
        let v = inp.value;
        if (inp.dataset.f === 'lat' || inp.dataset.f === 'lon') v = v.trim() === '' ? null : parseFloat(v.replace(',', '.'));
        if (v !== null && typeof v === 'number' && !Number.isFinite(v)) return;
        St.saveField('places', p.id, { [inp.dataset.f]: v }, { delay: 500, source: 'places', silent: true, base: { [inp.dataset.f]: inp.defaultValue } }).catch(saveError);
      }));
      syncFields();
      if (admin) $('[data-del]', box).onclick = async () => {
        const n = evs.length;
        if (!(await confirmDialog(tn(n, 'Ort „{name}“ löschen? {n} Ereignis verliert seine Ortsangabe.', 'Ort „{name}“ löschen? {n} Ereignisse verlieren ihre Ortsangabe.', { name: St.placeName(p) }), { ok: t('Löschen'), danger: true }))) return;
        try { await St.remove('places', p.id); state.sel = null; } catch (e) { errorToast(e); }
      };
      if (admin) $('[data-merge]', box).onclick = async () => {
        const target = $('#pl-merge', box).value;
        if (!target) return toast(t('Bitte einen Zielort wählen'));
        const n = evs.length;
        if (!(await confirmDialog(tn(n, '„{von}“ in „{nach}“ zusammenführen? {n} Ereignis wird umgehängt und dieser Ort gelöscht.', '„{von}“ in „{nach}“ zusammenführen? Alle {n} Ereignisse werden umgehängt und dieser Ort gelöscht.', { von: St.placeName(p), nach: St.placeName(St.place(target)) }), { ok: t('Zusammenführen') }))) return;
        // Ziel schon vor dem Neuzeichnen durch batch() auswählen, danach die URL vom gelöschten Ort lösen
        state.sel = target;
        try {
          await St.batch(placeMergeOps(target, [p.id]));
          window.FT.go(`#/places/${encodeURIComponent(target)}`);
          toast(t('Orte zusammengeführt'), 'ok');
        } catch (e) { state.sel = p.id; errorToast(e); }
      };
      if (karte.geocoder) $('[data-geo]', box).onclick = async () => {
        const q = St.placeName(p);
        if (!q) return;
        try {
          const url = new URL(karte.geocoder);
          for (const [k, v] of Object.entries({ format: 'json', limit: 1, q })) url.searchParams.set(k, v);
          const r = await fetch(url, { headers: { 'Accept-Language': getLang() } });
          if (!r.ok) throw new Error(t('Fehler {status}', { status: r.status }));
          const res = await r.json();
          if (!res.length) return toast(t('Kein Treffer gefunden – Koordinaten bitte manuell eintragen'), 'error');
          await St.update('places', p.id, { lat: +(+res[0].lat).toFixed(5), lon: +(+res[0].lon).toFixed(5) }, { silent: true });
          toast(t('Gefunden: {ort}', { ort: res[0].display_name }), 'ok', 4500);
          // Gespeichert ist es in jedem Fall – angezeigt nur, wenn die Ansicht noch offen und der Ort noch gewählt ist
          if (gone) return;
          if (state.sel === p.id) renderDetail(p.id);
          refreshMarkers();
          draw();
        } catch (e) { errorToast(e); }
      };
    };

    const refreshMarkers = () => {
      if (!map) return;
      for (const m of markers.values()) m.remove();
      markers = new Map();
      const pts = [];
      for (const p of S.data.places) {
        if (p.lat == null || p.lon == null) continue;
        const ps = persons(p.id);
        const m = window.L.circleMarker([p.lat, p.lon], { radius: 6 + Math.min(10, ps.length), color: '#8c1d2e', weight: 2, fillColor: '#c0485a', fillOpacity: .55 })
          .addTo(map)
          .bindPopup(`<b>${esc(St.placeName(p))}</b><br>${ps.slice(0, 12).map(x => `<a href="#/family/${esc(x.id)}">${esc(St.fullName(x))}</a>`).join('<br>')}${ps.length > 12 ? `<br>… ${esc(t('und {n} weitere', { n: ps.length - 12 }))}` : ''}`);
        m.on('click', () => select(p.id));
        markers.set(p.id, m);
        pts.push([p.lat, p.lon]);
      }
      return pts;
    };

    if (karte.tiles) loadLeaflet().then(L => {
      const box = $('#pl-map', el);
      if (gone || !box) return; // Ansicht inzwischen verlassen
      box.innerHTML = '';
      // Touch: Die Karte fängt sonst das Wischen der Seite ab – verschieben erst nach Antippen
      const lock = coarse();
      map = L.map(box, { scrollWheelZoom: !lock, dragging: !lock, touchZoom: !lock, zoomControl: false }).setView([45, 20], 4);
      L.control.zoom({ zoomInTitle: t('Vergrößern (+)'), zoomOutTitle: t('Verkleinern (−)') }).addTo(map); // Leaflet beschriftet sonst englisch
      if (lock) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'map-unlock';
        b.textContent = t('Zum Verschieben der Karte antippen');
        b.onclick = e => { e.stopPropagation(); map.dragging.enable(); map.touchZoom.enable(); b.remove(); };
        box.append(b);
      }
      L.tileLayer(karte.tiles, { maxZoom: 18, attribution: mapSource(karte.attribution) }).addTo(map);
      const pts = refreshMarkers();
      if (pts.length > 1) map.fitBounds(pts, { padding: [30, 30], maxZoom: 9, animate: false });
      else if (pts.length === 1) map.setView(pts[0], 8);
      if (state.sel) showOnMap(state.sel); // das Detail steht schon da – nicht unter dem Cursor neu zeichnen
    }).catch(e => { const box = $('#pl-map', el); if (!gone && box) box.innerHTML = `<div class="empty small">${esc(e.message)}</div>`; });

    renderDetail(state.sel);
    // Gespeichert (auch nachgesendet): Liste und Kartenpunkte auffrischen
    const off = St.on('save', x => { if (x.state === 'saved' && x.entity === 'places') { draw(); refreshMarkers(); } });
    return () => {
      off();
      gone = true;
      const m = map;
      map = null;
      if (!m) return;
      // stop() beendet nur das Schwenken. Der Abschluss einer Zoom-Animation (nach 250 ms) greift noch auf die Karte zu → erst danach entfernen
      try { m.stop(); m.off(); } catch (e) { console.warn(e); }
      setTimeout(() => { try { m.remove(); } catch (e) { console.warn(e); } }, 350);
    };
  },
  onChange: info => info.silent || false,
};
