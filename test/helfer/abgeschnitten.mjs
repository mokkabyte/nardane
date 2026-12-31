// Misst im Browser, welche sichtbaren Beschriftungen abgeschnitten sind: page.evaluate(abgeschnitten, 'body').
// art: 'weg' (hart abgeschnitten), 'raus' (ragt aus Knopf oder Etikett), 'punkte' (mit … gekürzt), 'feld' (Auswahl oder
// Platzhalter passt nicht ins Eingabefeld). px = so viel fehlt. Waagrecht Rollbares zählt nicht.
export function abgeschnitten(wurzel = 'body') {
  const out = [], sichtbar = e => e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const melde = (art, e, text, px) => out.push({ art, px: Math.round(px), text: text.replace(/\s+/g, ' ').trim().slice(0, 60), wo: `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}${typeof e.className === 'string' && e.className ? `.${e.className.trim().split(/\s+/).join('.')}` : ''}` });
  const cv = document.createElement('canvas').getContext('2d');
  for (const w of document.querySelectorAll(wurzel)) {
    const texte = document.createTreeWalker(w, NodeFilter.SHOW_TEXT);
    while (texte.nextNode()) {
      const n = texte.currentNode, e = n.parentElement;
      if (!n.data.trim() || e.closest('svg, script, style, option, .sr-only, .leaflet-container, .tree-viewport, .ch-viewport, [inert]') || !sichtbar(e)) continue;
      if (e.closest('thead')?.offsetWidth === 1) continue; // Spaltenköpfe nur für Vorleseprogramme
      const r = document.createRange();
      r.selectNodeContents(n);
      const zeilen = [...r.getClientRects()].filter(q => q.width > 1 && q.height > 1);
      if (!zeilen.length) continue;
      const fs = parseFloat(getComputedStyle(e).fontSize);
      // Umriss der Schrift: ohne den leeren Teil über und unter den Buchstaben
      const box = { l: Math.min(...zeilen.map(q => q.left)), r: Math.max(...zeilen.map(q => q.right)), o: Math.min(...zeilen.map(q => (q.top + q.bottom) / 2 - fs * 0.36)), u: Math.max(...zeilen.map(q => (q.top + q.bottom) / 2 + fs * 0.36)) };
      const knopf = e.matches('.ring > small') ? null : e.closest('button, .btn, .chip, .act, .badge'); // das Hochzeitsdatum steht mit Absicht neben dem Ring
      const bisher = out.length;
      let quer = true, hoch = true;
      for (let a = e; a && a !== document.documentElement; a = a.parentElement) {
        const s = getComputedStyle(a);
        if (s.display === 'inline' || s.display === 'contents') continue;
        const k = a.getBoundingClientRect(), l = k.left + a.clientLeft, o = k.top + a.clientTop;
        if (quer && s.overflowX !== 'visible') {
          const px = Math.max(l - box.l, box.r - l - a.clientWidth);
          if (/auto|scroll/.test(s.overflowX) && a.scrollWidth > a.clientWidth + 1) quer = false;
          else if (px > 1) { melde(s.textOverflow === 'ellipsis' && a.scrollWidth > a.clientWidth ? 'punkte' : 'weg', a, n.data, px); quer = false; }
        }
        if (hoch && s.overflowY !== 'visible') {
          const px = Math.max(o - box.o, box.u - o - a.clientHeight);
          if (/auto|scroll/.test(s.overflowY)) hoch = false;
          else if (px > 1) { melde(s.webkitLineClamp !== 'none' ? 'punkte' : 'weg', a, n.data, px); hoch = false; }
        }
        if (s.position === 'fixed') break;
      }
      if (quer && (box.l < -1 || box.r > innerWidth + 1)) melde('weg', e, n.data, Math.max(-box.l, box.r - innerWidth));
      if (knopf && out.length === bisher && getComputedStyle(knopf).display !== 'inline') {
        const k = knopf.getBoundingClientRect(), px = Math.max(k.left - box.l, box.r - k.right, k.top - box.o, box.u - k.bottom);
        if (px > 1) melde('raus', knopf, n.data, px);
      }
    }
    for (const f of w.querySelectorAll('select, input:not([type=checkbox], [type=radio], [type=color], [type=file], [type=hidden])')) {
      if (!sichtbar(f) || f.closest('[inert]')) continue;
      const s = getComputedStyle(f), text = f.tagName === 'SELECT' ? f.selectedOptions[0]?.textContent.trim() : f.type === 'date' ? '00.00.0000' : f.value ? '' : f.placeholder;
      if (!text) continue;
      cv.font = s.font;
      // Platz für Pfeil und Kalendersymbol (das × im leeren Suchfeld lässt sich nicht messen)
      const symbol = f.tagName === 'SELECT' ? (s.appearance !== 'none' ? 16 : 0) : f.type === 'date' ? 22 : 0;
      const px = cv.measureText(text).width - (f.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) - symbol);
      if (px > 1) melde('feld', f, text, px);
    }
  }
  return out;
}
