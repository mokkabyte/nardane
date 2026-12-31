// Inhalt der Offline-Datei: packen, verschlüsseln, entschlüsseln (WebCrypto) – gemeinsam für das Erstellen in der App
// (erstellen.js) und die Passwortseite der Datei (start.js).
//
// Klartext  = [4 Byte: Länge der Angaben][Angaben als JSON, möglichst gzip][Fotos hintereinander]
// Schlüssel = PBKDF2-SHA-256 aus dem Passwort (zufälliges Salz), Verschlüsselung AES-256-GCM (zufälliger IV)
// Kopf      = unverschlüsselt und ohne Persönliches: { v, runden, salz, iv, gz, laenge, sprache, stand }
// Die Angaben enthalten das Verzeichnis der Fotos: [{ pfad, typ, ab, n }].

export const RUNDEN = 600000;
const TEIL = 3 * 1024 * 1024; // je Abschnitt der Datei; durch 3 teilbar, damit Base64 ohne Füllzeichen auskommt

/** Kann dieser Browser verschlüsseln? (nur in sicherem Kontext: https, eigener Rechner, lokale Datei) */
export const kannVerschluesseln = () => !!globalThis.crypto?.subtle;

async function schluessel(passwort, salz, runden, wozu) {
  // NFC: Umlaute kommen je nach System zusammengesetzt oder zerlegt an
  const roh = await crypto.subtle.importKey('raw', new TextEncoder().encode(passwort.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salz, iterations: runden }, roh, { name: 'AES-GCM', length: 256 }, false, [wozu]);
}

const durch = async (bytes, strom) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(strom)).arrayBuffer());

/** angaben (JSON-fähig) und fotos [{ pfad, blob }] verschlüsseln → { kopf, daten } */
export async function verschluesseln(passwort, angaben, fotos = []) {
  const teile = [], verzeichnis = [];
  let ab = 0;
  for (const f of fotos) {
    const b = new Uint8Array(await f.blob.arrayBuffer());
    verzeichnis.push({ pfad: f.pfad, typ: f.blob.type, ab, n: b.length });
    teile.push(b);
    ab += b.length;
  }
  let json = new TextEncoder().encode(JSON.stringify({ ...angaben, fotos: verzeichnis }));
  const gz = typeof CompressionStream === 'function';
  if (gz) json = await durch(json, new CompressionStream('gzip'));
  const klar = new Uint8Array(4 + json.length + ab);
  new DataView(klar.buffer).setUint32(0, json.length);
  klar.set(json, 4);
  let i = 4 + json.length;
  for (const b of teile) { klar.set(b, i); i += b.length; }
  const salz = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await schluessel(passwort, salz, RUNDEN, 'encrypt');
  const daten = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, klar));
  return { kopf: { v: 1, runden: RUNDEN, salz: btoa(String.fromCharCode(...salz)), iv: btoa(String.fromCharCode(...iv)), gz, laenge: daten.length }, daten };
}

/** Umkehrung: { angaben, foto(eintrag) → Blob }. Falsches Passwort → OperationError. */
export async function entschluesseln(passwort, kopf, daten) {
  const key = await schluessel(passwort, vonBase64(kopf.salz), kopf.runden, 'decrypt');
  const klar = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: vonBase64(kopf.iv) }, key, daten));
  const start = 4 + new DataView(klar.buffer).getUint32(0);
  let json = klar.subarray(4, start);
  if (kopf.gz) json = await durch(json, new DecompressionStream('gzip'));
  return {
    angaben: JSON.parse(new TextDecoder().decode(json)),
    foto: f => new Blob([klar.subarray(start + f.ab, start + f.ab + f.n)], { type: f.typ }),
  };
}

// ---------- Datei zusammensetzen und lesen ----------

function vonBase64(text) {
  if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(text);
  const s = atob(text), out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
/** Bytes als Base64-Abschnitte (der Browser wandelt sie ohne den Umweg über riesige Zeichenketten um). */
async function alsBase64(bytes) {
  const out = [];
  for (let i = 0; i < bytes.length; i += TEIL) {
    out.push(await new Promise((ok, fehler) => {
      const r = new FileReader();
      r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1));
      r.onerror = () => fehler(r.error);
      r.readAsDataURL(new Blob([bytes.subarray(i, i + TEIL)]));
    }));
  }
  return out;
}

/** Fertige Datei: Gerüst vom Server (lib/offline.mjs), an den beiden Marken Kopf und Daten eingesetzt. */
export async function zusammensetzen(geruest, kopf, daten) {
  const [vorn, mitte, hinten] = geruest.split(/<!--FT-(?:KOPF|DATEN)-->/);
  if (hinten == null) throw new Error('FT-Marken fehlen');
  return new Blob([vorn, `<script type="application/json" id="ft-kopf">${JSON.stringify(kopf).replace(/</g, '\\u003c')}</script>`, mitte,
    ...(await alsBase64(daten)).flatMap(x => ['<script type="text/plain" class="ft-daten">', x, '</script>\n']), hinten], { type: 'text/html' });
}

/** Verschlüsselte Daten aus der geöffneten Datei; null, wenn etwas fehlt (abgebrochene Kopie). */
export function datenLesen(kopf) {
  const teile = [...document.querySelectorAll('script.ft-daten')].map(x => vonBase64(x.textContent));
  const n = teile.reduce((s, x) => s + x.length, 0);
  if (n !== kopf.laenge) return null;
  const out = new Uint8Array(n);
  let i = 0;
  for (const x of teile) { out.set(x, i); i += x.length; }
  return out;
}
