// Offline-Datei „Ohne Internet ansehen“: Der Server liefert nur das Gerüst – das Programm als eine einzige HTML-Seite, ohne
// jede Angabe aus dem Stammbaum. Daten und Fotos holt der Browser über die schon gefilterten Wege des Kontos, verschlüsselt
// sie und setzt sie an den Marken ein (public/js/offline/erstellen.js, format.js). Aufbau und Grenzen: docs/OFFLINE-FILE.md.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { NAME, QUELLTEXT, mitName } from '../public/js/marke.js';

/** Ansichten, die den Server brauchen oder nur dem Bearbeiten dienen: nicht im Menü (app.js, allowed) und nicht in der Datei. */
export const OHNE_ANSICHTEN = ['settings', 'users', 'history', 'access', 'ki', 'suggestions', 'news', 'check', 'todos'];
const OHNE = new Set([...OHNE_ANSICHTEN.map(v => `views/${v}.js`), 'suggest.js']);
const START = 'offline/start.js';

const base64 = b => Buffer.from(b).toString('base64');
const MIME = { '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp' };

// Relative Adressen in import/export-Anweisungen und import(…): Gruppe 1 = davor, 3 = Adresse
const IMPORT = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"`])(\.{1,2}\/[^'"`\n]+)\2/g;

/**
 * Programmteile ab der Passwortseite einsammeln. Module stehen als data:-Adressen in der importmap; relative Adressen gibt
 * es dort nicht, deshalb bekommt jedes einen Namen „ft/…“. import() auf eine weggelassene Ansicht bleibt unaufgelöst: Die
 * Aufrufer fangen das ab oder bieten sie gar nicht an.
 */
function programm(js) {
  const alle = fs.readdirSync(js, { recursive: true }).map(f => f.split(path.sep).join('/')).filter(f => f.endsWith('.js'));
  const imports = {}, offen = [START];
  while (offen.length) {
    const f = offen.pop();
    if (imports[`ft/${f}`]) continue;
    const src = fs.readFileSync(path.join(js, f), 'utf8').replace(IMPORT, (_, vor, q, adresse) => {
      const ziel = path.posix.join(path.posix.dirname(f), adresse);
      // Wörterbücher: import(`./i18n/${lang}/index.js`)
      const muster = new RegExp(`^${ziel.split(/\$\{\w+\}/).map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^/]+')}$`);
      const treffer = alle.filter(x => muster.test(x)), da = treffer.filter(x => !OHNE.has(x));
      if (!treffer.length || (!da.length && !vor.includes('('))) throw new Error(`Offline-Datei: ${f} braucht ${adresse}, das dort fehlt`);
      offen.push(...da);
      return `${vor}${q}ft/${ziel}${q}`;
    });
    imports[`ft/${f}`] = `data:text/javascript;base64,${base64(`${src}\n//# sourceURL=ft/${f}`)}`;
  }
  return imports;
}

/**
 * Läuft in der Datei vor allem anderen, auch in sehr alten Browsern (deshalb ohne moderne Schreibweise): Speicher des
 * Browsers durch einen flüchtigen ersetzen – nichts aus der Datei bleibt auf dem Gerät – und prüfen, ob er sie öffnen kann.
 * sprache: wie in der App (detectLang) die erste passende des Browsers, sonst die beim Erstellen.
 */
function vorspann(ohne) {
  var kopf = {};
  try { kopf = JSON.parse(document.getElementById('ft-kopf').textContent); } catch (e) { /* unten: ok = false */ }
  function fluechtig() {
    var m = {}, hat = function (k) { return Object.prototype.hasOwnProperty.call(m, k); };
    return {
      getItem: function (k) { return hat(k) ? m[k] : null; }, setItem: function (k, v) { m[k] = String(v); },
      removeItem: function (k) { delete m[k]; }, clear: function () { m = {}; }
    };
  }
  try {
    Object.defineProperty(window, 'localStorage', { value: fluechtig() });
    Object.defineProperty(window, 'sessionStorage', { value: fluechtig() });
  } catch (e) { if (window.Storage) Storage.prototype.setItem = function () {}; }
  var S = window.HTMLScriptElement;
  var ok = kopf.v === 1 && S && S.supports && S.supports('importmap') && window.crypto && crypto.subtle && (!kopf.gz || window.DecompressionStream);
  var text = {
    de: ['Stammbaum wird geladen …', 'Dieser Browser kann die Datei nicht öffnen. Bitte öffne sie am Computer mit einer aktuellen Version von Chrome, Edge, Firefox oder Safari.'],
    en: ['Loading family tree…', 'This browser cannot open the file. Please open it on a computer with a current version of Chrome, Edge, Firefox or Safari.'],
    tr: ['Soy ağacı yükleniyor …', 'Bu tarayıcı dosyayı açamıyor. Lütfen dosyayı bilgisayarda Chrome, Edge, Firefox veya Safari’nin güncel bir sürümüyle açın.']
  };
  var l = [].concat(navigator.languages || navigator.language, kopf.sprache, 'de').map(function (x) { return String(x).slice(0, 2).toLowerCase(); })
    .filter(function (x) { return text[x]; })[0];
  window.FT_OFFLINE = { kopf: kopf, ohne: ohne, ok: !!ok, sprache: l };
  document.documentElement.lang = l;
  var p = document.querySelector('#boot p');
  p.textContent = text[l][ok ? 0 : 1];
  if (!ok) p.setAttribute('role', 'alert');
}

// Ohne Skripte (Dateivorschau, z. B. am Handy) steht nur das hier
const OHNE_SKRIPT = ['Diese Datei öffnest du am Computer mit Chrome, Edge, Firefox oder Safari.', 'Open this file on a computer with Chrome, Edge, Firefox or Safari.',
  'Bu dosyayı bilgisayarda Chrome, Edge, Firefox veya Safari ile açın.'].join('<br>');

/**
 * Gerüst bauen: { html, module } – html enthält die Marken <!--FT-KOPF--> und <!--FT-DATEN-->. Die Daten stehen zuletzt: So
 * startet auch eine abgebrochene Kopie und kann sagen, dass etwas fehlt.
 */
export function buildShell(publicDir) {
  const lesen = f => fs.readFileSync(path.join(publicDir, f), 'utf8');
  const bild = f => `data:${MIME[path.extname(f)]};base64,${base64(fs.readFileSync(path.join(publicDir, f)))}`;
  const index = mitName(lesen('index.html'));
  const css = [...index.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map(m => m[1]).concat('/css/offline.css')
    .map(f => `<style data-href="${f}">${lesen(f).replace(/url\((["']?)(\/[^"')]+)\1\)/g, (_, _q, u) => `url("${bild(u)}")`)}</style>`).join('\n');
  const body = /<body>([\s\S]*)<\/body>/.exec(index)[1].replace(/<script[\s\S]*?<\/script>/g, '')
    .replace(/(<div id="boot">[\s\S]*?<p)[^>]*>[^<]*(<\/p>)/, (_, a, z) => `${a}>${OHNE_SKRIPT}${z}`);
  const imports = programm(path.join(publicDir, 'js'));
  const skripte = [JSON.stringify({ imports }), `(${vorspann})(${JSON.stringify(OHNE_ANSICHTEN)});`, `import "ft/${START}";`];
  // Keine Verbindung nach außen: alles gesperrt außer dem, was in der Datei selbst steht
  const csp = `default-src 'none'; script-src data: ${skripte.map(s => `'sha256-${crypto.createHash('sha256').update(s).digest('base64')}'`).join(' ')}; `
    + "style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'";
  // Wer die Datei weitergibt, gibt das Programm weiter: Lizenz und Quelltext nennen
  const lizenz = QUELLTEXT ? `<!-- ${NAME}: freie Software (AGPL-3.0-or-later), Quelltext: ${QUELLTEXT} -->\n` : '';
  const html = `<!doctype html>
${lizenz}<html lang="de">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${NAME}</title>
<link rel="icon" href="${bild('/img/favicon.svg')}">
${css}
<script type="importmap">${skripte[0]}</script>
</head>
<body>${body}
<!--FT-KOPF-->
<script>${skripte[1]}</script>
<script type="module">${skripte[2]}</script>
<!--FT-DATEN-->
</body>
</html>
`;
  return { html, module: Object.keys(imports) };
}
