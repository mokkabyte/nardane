// Übersetzungs-Prüfung: findet Übersetzungsschlüssel (t/th/tn/N_/tr/trn, httpError, error:) und noch nicht
// übersetzte deutsche Texte in der Oberfläche.  node tools/i18n-check.mjs [--all]
// Ausnahmen: Kommentar „i18n-ignore“ in derselben oder der Zeile davor; „i18n-ignore-file“ in den ersten Zeilen.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LANG_IDS } from '../public/js/i18n.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const REGEX_BEFORE = /(?:^|[(,=:[!&|?{};+\-*%<>~^]|\b(?:return|typeof|case|do|else|in|of|new|delete|void|throw|yield|await))\s*$/;

/**
 * Zerlegt JavaScript grob in Zeichenketten, Template-Texte und Code (Kommentare und Regex-Literale werden übersprungen).
 * Rückgabe: { lits: [{ value, line, kind: 'str'|'tpl', before, plain }], comments: Map(line → text) }
 * before = Code (Zeichenketten durch '' ersetzt) unmittelbar vor dem Literal; plain = Template ohne ${…}.
 */
export function scanSource(src) {
  const lits = [], comments = new Map();
  let i = 0, line = 1, code = '';
  // own = Kommentar steht allein in seiner Zeile (gilt dann auch für die nächste Zeile)
  const addComment = (ln, text) => {
    const own = /(^|\n)[ \t]*$/.test(src.slice(0, i));
    const prev = comments.get(ln);
    comments.set(ln, { text: (prev?.text || '') + text, own: prev ? prev.own : own });
  };
  const tail = () => code.slice(-160);

  function readString(q) {
    const startLine = line;
    let v = '';
    i++;
    while (i < src.length && src[i] !== q) {
      if (src[i] === '\\') { v += src[i] + (src[i + 1] ?? ''); if (src[i + 1] === '\n') line++; i += 2; continue; }
      if (src[i] === '\n') line++;
      v += src[i++];
    }
    i++;
    return { v: unescape(v), startLine };
  }

  function readTemplate() {
    const startLine = line, before = tail();
    let text = '', chunk = '', chunkLine = line, hasExpr = false;
    const chunks = [];
    i++;
    while (i < src.length && src[i] !== '`') {
      if (src[i] === '\\') { chunk += src[i + 1] ?? ''; text += src[i + 1] ?? ''; i += 2; continue; }
      if (src[i] === '$' && src[i + 1] === '{') {
        hasExpr = true;
        chunks.push({ value: chunk, line: chunkLine });
        chunk = '';
        text += '${}';
        i += 2;
        const saved = code;
        code = '';
        scan('}');
        code = saved + '(…)';
        i++; // }
        chunkLine = line;
        continue;
      }
      if (src[i] === '\n') line++;
      chunk += src[i]; text += src[i]; i++;
    }
    i++;
    chunks.push({ value: chunk, line: chunkLine });
    if (!hasExpr) lits.push({ value: text, line: startLine, kind: 'str', before });
    else for (const c of chunks) if (c.value.trim()) lits.push({ value: c.value, line: c.line, kind: 'tpl', before: '', plain: text });
    code += "''";
  }

  function scan(stop) {
    let depth = 0;
    while (i < src.length) {
      const c = src[i], n = src[i + 1];
      if (stop && c === stop && depth === 0) return;
      if (c === '{') depth++;
      if (c === '}') depth--;
      if (c === '\n') { line++; code += c; i++; continue; }
      if (c === '/' && n === '/') {
        const e = src.indexOf('\n', i);
        addComment(line, src.slice(i, e < 0 ? src.length : e));
        i = e < 0 ? src.length : e;
        continue;
      }
      if (c === '/' && n === '*') {
        const e = src.indexOf('*/', i + 2);
        const body = src.slice(i, e < 0 ? src.length : e + 2);
        addComment(line, body);
        line += (body.match(/\n/g) || []).length;
        i = e < 0 ? src.length : e + 2;
        continue;
      }
      if (c === '/' && REGEX_BEFORE.test(code)) {
        // Regex-Literal überspringen
        i++;
        let cls = false;
        while (i < src.length) {
          const ch = src[i];
          if (ch === '\\') { i += 2; continue; }
          if (ch === '\n') break;
          if (ch === '[') cls = true;
          else if (ch === ']') cls = false;
          else if (ch === '/' && !cls) { i++; break; }
          i++;
        }
        while (/[a-z]/i.test(src[i] || '')) i++;
        code += 'R';
        continue;
      }
      if (c === "'" || c === '"') {
        const before = tail();
        const { v, startLine } = readString(c);
        lits.push({ value: v, line: startLine, kind: 'str', before });
        code += "''";
        continue;
      }
      if (c === '`') { readTemplate(); continue; }
      code += c;
      i++;
    }
  }
  scan(null);
  return { lits, comments };
}

function unescape(v) {
  return v.replace(/\\(u\{[0-9a-f]+\}|u[0-9a-f]{4}|x[0-9a-f]{2}|.)/gi, (m, e) => {
    if (e[0] === 'u') return String.fromCodePoint(parseInt(e.replace(/[u{}]/g, ''), 16));
    if (e[0] === 'x') return String.fromCharCode(parseInt(e.slice(1), 16));
    return { n: '\n', t: '\t', r: '\r', 0: '\0' }[e] ?? e;
  });
}

// Wie wird ein Literal benutzt? Anhand des Codes direkt davor.
const ARG = String.raw`(?:[^()]|\([^()]*\))*?`;
const CLIENT_PATTERNS = [
  ['key', new RegExp(String.raw`\b(?:t|th|N_)\(\s*$`)],
  ['plural-one', new RegExp(String.raw`\btn\(${ARG},\s*$`)],
  ['plural-other', new RegExp(String.raw`\btn\(${ARG},\s*''\s*,\s*$`)],
];
// Server: tr(lang, 'Text'), trn(lang, n, 'Einzahl', 'Mehrzahl'), Fehlermeldungen (httpError, { error: 'Text' })
const SERVER_PATTERNS = [
  ['key', new RegExp(String.raw`\b(?:N_)\(\s*$`)],
  ['key', new RegExp(String.raw`\btr\(${ARG},\s*$`)],
  ['key', /\blt\(\s*$/], // Protokoll und Kommandozeile
  ['key', /(?<![.\w])(?:t|no|bad)\(\s*$/], // lib/ki.mjs: Texte, Ablehnungen und Antworten des KI-Zugangs
  ['key', new RegExp(String.raw`(?<![.\w])fail\(${ARG},\s*$`)],
  ['plural-one', new RegExp(String.raw`\bltn\(${ARG},\s*$`)],
  ['plural-other', new RegExp(String.raw`\bltn\(${ARG},\s*''\s*,\s*$`)],
  ['plural-one', new RegExp(String.raw`\btrn\(${ARG},${ARG},\s*$`)],
  ['plural-other', new RegExp(String.raw`\btrn\(${ARG},${ARG},\s*''\s*,\s*$`)],
  ['key', /\bhttpError\(\s*\d+\s*,\s*$/],
  ['key', /\berror:\s*$/],
];
export function usageOf(lit, server = false) {
  if (lit.kind !== 'str') return null;
  const pats = server ? SERVER_PATTERNS : CLIENT_PATTERNS;
  // spezifischere Muster (Mehrzahl-Mehrzahl vor Mehrzahl-Einzahl) zuerst
  for (const kind of ['plural-other', 'plural-one', 'key']) {
    if (pats.some(([k, re]) => k === kind && re.test(lit.before))) return kind;
  }
  return null;
}

const DE_CHARS = /[äöüÄÖÜß]/;
const DE_WORDS = new RegExp(String.raw`(?:^|[^\p{L}])(?:und|oder|nicht|keine?[nrs]?|eine?[nmrs]?|ist|sind|wird|werden|wurde|mit|für|auch|noch|alle[nrs]?|nur|bitte|Familie|Familien|Ereignis|Ereignisse|Datum|Quellen?|Orte?|Speichern|Abbrechen|Bearbeiten|Hinzufügen|Neue?[rs]?|Vorname|Nachname|Geburt|Hochzeit|Eltern|Kinder?|Vater|Mutter|Bilder?|Seite|Ansicht|Einstellungen|Benutzer|Rolle|Suche|Fehler|Hinweis|Jahre?n?|heute|zurück|weiter|Personen|anlegen|löschen|wählen|Unbekannt|unbekannt|Sohn|Tochter|Bruder|Schwester|Geschwister|Enkel|Notizen?|Titel|Beschreibung|Datei|Stadt|von|bis|zum|zur|der|die|das|den|dem|des|ohne|nach|vor|um|wenn|dann|hier|jetzt|Anzahl|Gesamt|Alter|gestorben|geboren|verheiratet|Ehe|Partnerin|Ehemann|Ehefrau|Verwandte?|Startperson|Hauptperson)(?=$|[^\p{L}])`, 'iu');

/** Sieht der (sichtbare) Text deutsch aus? HTML-Tags, Entities und Platzhalter werden ignoriert. */
export function looksGerman(text) {
  // Sichtbar sind Text und die Attribute title/placeholder/aria-label/alt – Klassen, IDs usw. nicht
  const s = String(text)
    .replace(/<[^>]*>/g, tag => ' ' + [...tag.matchAll(/\b(?:title|placeholder|aria-label|alt)="([^"]*)"/g)].map(m => m[1]).join(' ') + ' ')
    .replace(/&[a-z]+;|&#\d+;/gi, ' ')
    .replace(/\$\{\}/g, ' ');
  if (!/\p{L}{2}/u.test(s)) return false;
  return DE_CHARS.test(s) || DE_WORDS.test(s);
}

const IGN = /i18n-ignore(?!-file)/;
const ignoredAt = (comments, line) => IGN.test(comments.get(line)?.text || '') || (!!comments.get(line - 1)?.own && IGN.test(comments.get(line - 1).text));

/** Prüft eine Datei: Schlüssel und Kandidaten für fehlende Übersetzungen. */
export function checkSource(src, file = '', { server = false } = {}) {
  const head = src.split('\n').slice(0, 5).join('\n');
  const { lits, comments } = scanSource(src);
  const keys = [], plurals = [], candidates = [];
  const ignoreFile = /i18n-ignore-file/.test(head);
  for (const lit of lits) {
    const use = usageOf(lit, server);
    if (use === 'key') keys.push({ key: lit.value, file, line: lit.line });
    else if (use === 'plural-other') plurals.push({ key: lit.value, file, line: lit.line });
    else if (use === 'plural-one') { /* Einzahlform steht im Wörterbuch unter der Mehrzahl */ }
    else if (!ignoreFile && !ignoredAt(comments, lit.line) && looksGerman(lit.value)) {
      candidates.push({ file, line: lit.line, text: lit.value.trim().replace(/\s+/g, ' ').slice(0, 120) });
    }
  }
  return { keys, plurals, candidates };
}

/** Dateien der Oberfläche (Browser) und des Servers. */
export function projectFiles(root = ROOT) {
  const out = [];
  const walk = dir => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!(dir.endsWith(`${path.sep}js`) && e.name === 'i18n')) walk(p); }
      else if (/\.m?js$/.test(e.name)) out.push(p);
    }
  };
  walk(path.join(root, 'public', 'js'));
  const server = [path.join(root, 'server.mjs'), ...fs.readdirSync(path.join(root, 'lib')).filter(f => f.endsWith('.mjs')).map(f => path.join(root, 'lib', f))];
  return { client: out.sort(), server };
}

export function checkProject(root = ROOT) {
  const { client, server } = projectFiles(root);
  const keys = [], plurals = [], candidates = [];
  for (const f of client) {
    const r = checkSource(fs.readFileSync(f, 'utf8'), path.relative(root, f));
    keys.push(...r.keys); plurals.push(...r.plurals); candidates.push(...r.candidates);
  }
  // Server: nur Schlüssel (Fehlermeldungen, E-Mails); Protokoll über lt()/ltn(); Kurztexte im Änderungsprotokoll bleiben deutsch
  for (const f of server) {
    const r = checkSource(fs.readFileSync(f, 'utf8'), path.relative(root, f), { server: true });
    keys.push(...r.keys); plurals.push(...r.plurals);
  }
  return { keys, plurals, candidates };
}

export async function loadDicts(root = ROOT) {
  const out = {};
  for (const l of LANG_IDS) if (l !== 'de') out[l] = (await import(path.join(root, 'public', 'js', 'i18n', l, 'index.js'))).default;
  return out;
}

const params = s => [...String(s).matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(',');

/** Fehlende/fehlerhafte Übersetzungen je Sprache. */
export function missing(dicts, { keys, plurals }) {
  const out = [];
  for (const [l, d] of Object.entries(dicts)) {
    for (const k of keys) {
      const v = d[k.key];
      if (typeof v !== 'string' || !v.trim()) out.push({ ...k, lang: l, problem: v == null ? 'missing' : 'empty or not a text' });
      else if (params(v) !== params(k.key)) out.push({ ...k, lang: l, problem: `placeholders {${params(k.key)}} ≠ {${params(v)}}` });
    }
    for (const k of plurals) {
      const v = d[k.key];
      const forms = typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v) : [];
      if (!forms.length || forms.some(x => typeof x !== 'string' || !x.trim())) out.push({ ...k, lang: l, problem: 'plural missing' });
      else if (typeof v === 'object' && !('other' in v)) out.push({ ...k, lang: l, problem: 'plural without "other"' });
    }
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const res = checkProject();
  const dicts = await loadDicts();
  const miss = missing(dicts, res);
  const all = process.argv.includes('--all');
  const uniq = new Set([...res.keys, ...res.plurals].map(k => k.key));
  console.log(`Languages: ${LANG_IDS.join(', ')} · keys: ${uniq.size} · missing or faulty translations: ${miss.length} · untranslated German texts: ${res.candidates.length}`);
  const show = (title, list, fmt) => {
    if (!list.length) return;
    console.log(`\n## ${title}`);
    for (const x of all ? list : list.slice(0, 60)) console.log('  ' + fmt(x));
    if (!all && list.length > 60) console.log(`  … ${list.length - 60} more (--all)`);
  };
  show('Missing or faulty translations', miss, x => `${x.lang} ${x.file}:${x.line} ${x.problem}: ${JSON.stringify(x.key).slice(0, 100)}`);
  show('Untranslated German texts', res.candidates, x => `${x.file}:${x.line} ${JSON.stringify(x.text)}`);
  process.exitCode = miss.length || res.candidates.length ? 1 : 0;
}
