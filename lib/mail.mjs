// E-Mail-Versand ohne Abhängigkeiten: kleiner SMTP-Client (node:net/node:tls) + Vorlagen für Einladung/Passwort.
//
// Umgebungsvariablen:
//   MAIL_TRANSPORT  'smtp' (Standard, wenn SMTP_HOST gesetzt) | 'file' (schreibt .eml nach FT_DATA/outbox – für Tests)
//   SMTP_HOST, SMTP_PORT (465/587), SMTP_SECURE 'ssl' | 'starttls' (| 'none' nur für lokale Test-Server)
//   SMTP_USER, SMTP_PASS, MAIL_FROM (Absender, Standard SMTP_USER), MAIL_FROM_NAME (Standard: Name der App)
//   SMTP_TIMEOUT (ms, Standard 20000)
// Zugangsdaten nie in Dateien des Projekts ablegen – SMTP_PASS kommt nur aus der Umgebung.
// Vorlagen in Deutsch, Englisch und Türkisch (lang: 'de' | 'en' | 'tr', Texte über tr()/trn() aus lib/i18n.mjs).
// Fehlermeldungen des Versands (MailError) bleiben deutsch: Sie landen nur im Server-Log.
import net from 'node:net';
import tls from 'node:tls';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { domainToASCII, fileURLToPath } from 'node:url';
import { tr, trn, lt } from './i18n.mjs';
import { isLang, localeOf } from '../public/js/i18n.js';
import { NAME, KENNUNG } from '../public/js/marke.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

export class MailError extends Error {
  constructor(message, { code = null, status = 502, kind = 'net' } = {}) {
    super(message);
    this.name = 'MailError';
    this.code = code; // SMTP-Antwortcode, falls vorhanden
    this.status = status;
    this.kind = kind; // Ursache, siehe „Geht der Versand?“
  }
}

/** Mail-Konfiguration aus der Umgebung. */
export function mailConfig(env = process.env) {
  const host = (env.SMTP_HOST || '').trim();
  const transport = (env.MAIL_TRANSPORT || (host ? 'smtp' : '')).trim().toLowerCase();
  const sec = (env.SMTP_SECURE || '').trim().toLowerCase();
  let secure = ['ssl', 'tls', 'true', '1', 'yes', 'ja'].includes(sec) ? 'ssl' : sec === 'starttls' ? 'starttls' : sec === 'none' ? 'none' : '';
  const port = +env.SMTP_PORT || (secure === 'starttls' ? 587 : secure === 'none' ? 25 : 465);
  if (!secure) secure = port === 465 ? 'ssl' : 'starttls'; // nie stillschweigend unverschlüsselt
  return {
    transport, host, port, secure,
    user: env.SMTP_USER || '',
    pass: env.SMTP_PASS || '',
    // Datei-Versand (Tests) braucht keine echte Absenderadresse → Platzhalter, sonst schlägt jeder Versand fehl
    from: (env.MAIL_FROM || env.SMTP_USER || '').trim() || (transport === 'file' ? `${KENNUNG}@localhost.localdomain` : ''),
    fromName: env.MAIL_FROM_NAME || NAME,
    outbox: path.join(path.resolve(env.FT_DATA || path.join(ROOT, 'data')), 'outbox'),
    timeout: +env.SMTP_TIMEOUT || 20000,
  };
}

/** Ist ein Versandweg eingerichtet? (für GET /api/me → mail) */
export function mailEnabled(env = process.env) {
  const c = mailConfig(env);
  if (c.transport === 'file') return true;
  return c.transport === 'smtp' && !!c.host && !!c.from;
}
export const mailConfigured = mailEnabled;

// ---------- Adressen & Kopfzeilen ----------

const CTL = /[\u0000-\u001f\u007f]/g;
/** Kopfzeilen-Text ohne Steuerzeichen (verhindert CRLF-Injection). */
const oneLine = s => String(s ?? '').replace(CTL, ' ').replace(/\s+/g, ' ').trim();

/** Prüft und normalisiert eine Adresse (IDN-Domain → Punycode). Wirft bei Unsinn. */
export function normalizeAddress(addr) {
  const s = String(addr ?? '').trim();
  if (!s || s.length > 254 || /[\s<>()[\]\\,;:"\u0000-\u001f\u007f]/.test(s)) throw new MailError(lt('Ungültige E-Mail-Adresse'), { status: 400, kind: 'recipient' });
  const at = s.lastIndexOf('@');
  const local = s.slice(0, at), domain = s.slice(at + 1);
  if (at < 1 || !domain || !/^[\x21-\x7e]+$/.test(local) || local.length > 64 || local.includes('@')) throw new MailError(lt('Ungültige E-Mail-Adresse'), { status: 400, kind: 'recipient' });
  const ascii = domainToASCII(domain.toLowerCase());
  if (!ascii || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(ascii) || ascii.split('.').some(l => !l || l.startsWith('-') || l.endsWith('-'))) {
    throw new MailError(lt('Ungültige E-Mail-Adresse'), { status: 400, kind: 'recipient' });
  }
  return `${local}@${ascii}`;
}

/** RFC 2047: UTF-8-Wörter (Base64), höchstens 75 Zeichen je Wort, Zeichen nie zerteilt. */
export function encodeWords(text) {
  const words = [];
  let cur = [];
  let size = 0;
  for (const ch of String(text)) {
    const b = Buffer.byteLength(ch);
    if (size + b > 45 && cur.length) { words.push(cur.join('')); cur = []; size = 0; }
    cur.push(ch);
    size += b;
  }
  if (cur.length) words.push(cur.join(''));
  return words.map(w => `=?UTF-8?B?${Buffer.from(w, 'utf8').toString('base64')}?=`);
}

/** Kopfzeilen-Wert: ASCII bleibt lesbar (gefaltet), alles andere als encoded-words. */
function headerText(value) {
  const v = oneLine(value);
  if (/^[\x20-\x7e]*$/.test(v) && !/=\?/.test(v)) return fold(v.split(' '));
  return encodeWords(v).join('\r\n ');
}
function fold(tokens) {
  const lines = [];
  let line = '';
  for (const t of tokens) {
    if (line && line.length + 1 + t.length > 72) { lines.push(line); line = t; } else line = line ? `${line} ${t}` : t;
  }
  lines.push(line);
  return lines.join('\r\n ');
}

/** „Name <adresse>“ mit sicher kodiertem Anzeigenamen. */
export function formatAddress(a) {
  const obj = typeof a === 'string' ? { address: a } : (a || {});
  const address = normalizeAddress(obj.address);
  const name = oneLine(obj.name);
  if (!name) return address;
  if (/^[A-Za-z0-9!#$%&'*+\-/=?^_`{|}~ ]+$/.test(name)) return `${name} <${address}>`;
  if (/^[\x20-\x7e]+$/.test(name) && !/=\?/.test(name)) return `"${name.replace(/(["\\])/g, '\\$1')}" <${address}>`;
  return `${encodeWords(name).join(' ')} <${address}>`;
}

// ---------- Nachricht ----------

/** Quoted-Printable (UTF-8), Zeilen ≤ 76 Zeichen, CRLF. */
export function quotedPrintable(str) {
  return String(str ?? '').replace(/\r\n|\r/g, '\n').split('\n').map(line => {
    const bytes = Buffer.from(line, 'utf8');
    const out = [];
    let cur = '';
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      const last = i === bytes.length - 1;
      const plain = (b >= 33 && b <= 126 && b !== 61) || ((b === 32 || b === 9) && !last);
      // „From “ am Zeilenanfang würde von manchen Servern verändert; „.“ regelt das Dot-Stuffing
      const tok = plain && !(i === 0 && line.startsWith('From ')) ? String.fromCharCode(b) : `=${b.toString(16).toUpperCase().padStart(2, '0')}`;
      if (cur.length + tok.length > 75) { out.push(`${cur}=`); cur = ''; }
      cur += tok;
    }
    out.push(cur);
    return out.join('\r\n');
  }).join('\r\n');
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const p2 = n => String(n).padStart(2, '0');
function rfcDate(d = new Date()) {
  return `${DAYS[d.getUTCDay()]}, ${p2(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())} +0000`;
}

/**
 * Baut die komplette Nachricht (CRLF, 7-Bit-sicher). Gibt { raw, messageId, from, to } zurück.
 * from/to: 'adresse' oder { name, address }; to darf ein Array sein.
 */
export function buildMessage({ from, to, subject = '', text = '', html = '', replyTo = null, date = new Date(), headers = {} }) {
  const fromAddr = normalizeAddress(typeof from === 'string' ? from : from?.address);
  const rcpts = (Array.isArray(to) ? to : [to]).filter(Boolean);
  if (!rcpts.length) throw new MailError(lt('Kein Empfänger'), { status: 400 });
  const toAddrs = rcpts.map(r => normalizeAddress(typeof r === 'string' ? r : r.address));
  const messageId = `<${crypto.randomBytes(12).toString('hex')}.${Date.now().toString(36)}@${fromAddr.split('@')[1]}>`;
  const h = [
    `From: ${formatAddress(from)}`,
    `To: ${rcpts.map(formatAddress).join(',\r\n ')}`,
    `Subject: ${headerText(subject)}`,
    `Date: ${rfcDate(date)}`,
    `Message-ID: ${messageId}`,
    'MIME-Version: 1.0',
  ];
  if (replyTo) h.push(`Reply-To: ${formatAddress(replyTo)}`);
  for (const [k, v] of Object.entries(headers)) {
    if (!/^X-[A-Za-z0-9-]+$|^Auto-Submitted$|^List-Unsubscribe(-Post)?$/.test(k)) continue; // nur harmlose Zusatz-Kopfzeilen
    // List-Unsubscribe: „<https://…>“ – nur eine geprüfte http(s)-Adresse in spitzen Klammern
    if (k === 'List-Unsubscribe') { h.push(`${k}: <${safeUrl(String(v).replace(/^<|>$/g, ''))}>`); continue; }
    // RFC 8058 (Ein-Klick-Abmeldung): nur genau dieser Wert
    if (k === 'List-Unsubscribe-Post') { h.push(`${k}: List-Unsubscribe=One-Click`); continue; }
    h.push(`${k}: ${headerText(v)}`);
  }
  const part = (type, body) => [`Content-Type: ${type}; charset=utf-8`, 'Content-Transfer-Encoding: quoted-printable', '', quotedPrintable(body)].join('\r\n');
  let body;
  if (html) {
    const boundary = `=_ft_${crypto.randomBytes(12).toString('hex')}`;
    h.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
    body = [
      'Dies ist eine MIME-Nachricht.',
      `--${boundary}`, part('text/plain', text || htmlToText(html)),
      `--${boundary}`, part('text/html', html),
      `--${boundary}--`, '',
    ].join('\r\n');
  } else {
    h.push('Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable');
    body = quotedPrintable(text);
  }
  return { raw: `${h.join('\r\n')}\r\n\r\n${body}`, messageId, from: fromAddr, to: toAddrs };
}

const htmlToText = html => String(html).replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|h\d|tr)>/gi, '\n').replace(/<[^<>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
  .replace(/\n{3,}/g, '\n\n').trim();

/** Punkt am Zeilenanfang verdoppeln (RFC 5321 4.5.2); Zeilenenden auf CRLF. */
export function dotStuff(raw) {
  return String(raw).replace(/\r\n|\r|\n/g, '\r\n').replace(/^\./gm, '..');
}

// ---------- SMTP ----------

const isLoopback = h => /^(127(\.\d{1,3}){3}|::1|\[::1\]|localhost)$/i.test(h);

const certError = e => (/CERT|SIGNATURE|SELF_SIGNED|ALTNAME/i.test(e.code || '') || /certificate/i.test(e.message || '')
  ? new MailError(lt('TLS-Zertifikat des Mailservers ungültig ({error})', { error: e.code || e.message }), { kind: 'config' }) : null);

function connect(cfg, tlsOpts) {
  return new Promise((resolve, reject) => {
    const servername = net.isIP(cfg.host) ? undefined : cfg.host;
    const s = cfg.secure === 'ssl'
      ? tls.connect({ host: cfg.host, port: cfg.port, servername, ...tlsOpts })
      : net.connect({ host: cfg.host, port: cfg.port });
    const timer = setTimeout(() => { s.destroy(); reject(new MailError(lt('Zeitüberschreitung beim Verbindungsaufbau zum Mailserver'))); }, cfg.timeout);
    const fail = e => {
      clearTimeout(timer);
      s.destroy();
      reject(certError(e) || new MailError(lt('Mailserver nicht erreichbar ({error})', { error: e.code || e.message })));
    };
    s.once('error', fail);
    s.once(cfg.secure === 'ssl' ? 'secureConnect' : 'connect', () => { clearTimeout(timer); s.off('error', fail); resolve(s); });
  });
}

function upgrade(sock, cfg, tlsOpts) {
  return new Promise((resolve, reject) => {
    const servername = net.isIP(cfg.host) ? undefined : cfg.host;
    const s = tls.connect({ socket: sock, host: cfg.host, servername, ...tlsOpts }); // host: Zertifikatsprüfung
    const timer = setTimeout(() => { s.destroy(); reject(new MailError(lt('Zeitüberschreitung bei STARTTLS'))); }, cfg.timeout);
    s.once('error', e => { clearTimeout(timer); s.destroy(); reject(certError(e) || new MailError(lt('TLS-Fehler ({error})', { error: e.code || e.message }))); });
    s.once('secureConnect', () => { clearTimeout(timer); s.removeAllListeners('error'); resolve(s); });
  });
}

/** Zeilenweiser Leser für SMTP-Antworten (mehrzeilig „250-…“ bis „250 …“). */
function smtpIO(timeout) {
  let sock = null, buf = '', pending = null, error = null;
  const lines = [];
  const settle = (fn, v) => { const p = pending; pending = null; clearTimeout(p.timer); fn === 'ok' ? p.resolve(v) : p.reject(v); };
  const pump = () => {
    if (!pending) return;
    const idx = lines.findIndex(l => /^\d{3}(?: |$)/.test(l));
    if (idx >= 0) {
      const rl = lines.splice(0, idx + 1);
      settle('ok', { code: +rl[idx].slice(0, 3), lines: rl.map(l => l.slice(4)), text: rl.map(l => l.slice(4)).join(' ') });
    } else if (error) settle('err', error);
  };
  const onData = chunk => {
    buf += chunk.toString('latin1');
    if (buf.length > 1e6) return onError(new MailError(lt('Ungültige Antwort des Mailservers')));
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { lines.push(buf.slice(0, i).replace(/\r$/, '')); buf = buf.slice(i + 1); }
    pump();
  };
  const onError = e => { error ||= e instanceof MailError ? e : new MailError(lt('Verbindungsfehler ({error})', { error: e.code || e.message })); if (pending) settle('err', error); };
  const onClose = () => onError(new MailError(lt('Mailserver hat die Verbindung beendet')));
  return {
    attach(s) { sock = s; s.on('data', onData); s.on('error', onError); s.on('close', onClose); },
    detach() {
      sock.off('data', onData); sock.off('error', onError); sock.off('close', onClose);
      sock = null;
      // Nach STARTTLS darf nichts mehr im Puffer stehen (sonst eingeschleuste Klartext-Befehle)
      if (lines.length || buf) throw new MailError(lt('Unerwartete Daten vor STARTTLS'));
    },
    reply() {
      return new Promise((resolve, reject) => {
        if (error && !lines.length) return reject(error);
        pending = { resolve, reject, timer: setTimeout(() => onError(new MailError(lt('Zeitüberschreitung: Mailserver antwortet nicht'))), timeout) };
        pump();
      });
    },
    send(line) { sock.write(`${line}\r\n`); },
    write(data) { sock.write(data); },
  };
}

async function expect(io, codes, what) {
  const r = await io.reply();
  const ok = Array.isArray(codes) ? codes.includes(r.code) : r.code === codes;
  if (!ok) {
    const msg = what === 'auth' ? lt('Anmeldung am Mailserver fehlgeschlagen ({code})', { code: r.code }) : lt('Mailserver lehnt ab ({what}): {answer}', { what, answer: `${r.code} ${r.text}`.slice(0, 250) });
    // 4xx = vorübergehend; 5.7.x beim Empfänger heißt oft „Absender gehört nicht zum Postfach“ oder „nicht angemeldet“ (Postfix prüft beides erst dort)
    const kind = what === 'Empfänger' && !(r.code >= 500 && /^5\.7\./.test(r.text)) ? 'recipient'
      : r.code < 500 || what === 'Begrüßung' || what === 'STARTTLS' ? 'net' : what === 'auth' ? 'login' : 'refused';
    throw new MailError(msg, { code: r.code, kind });
  }
  return r;
}

async function ehlo(io, name) {
  io.send(`EHLO ${name}`);
  let r = await io.reply();
  if (r.code !== 250) {
    io.send(`HELO ${name}`);
    r = await io.reply();
    if (r.code !== 250) throw new MailError(lt('Mailserver lehnt ab ({what}): {answer}', { what: 'HELO', answer: r.code }), { code: r.code });
    return new Map();
  }
  const ext = new Map();
  for (const l of r.lines.slice(1)) {
    const [k, ...rest] = l.trim().split(/[\s=]+/);
    if (k) ext.set(k.toUpperCase(), rest.join(' '));
  }
  return ext;
}

const b64 = s => Buffer.from(s, 'utf8').toString('base64');

/** Verbinden, anmelden, work(io) ausführen, beenden. */
async function smtpSession(cfg, tlsOpts, work) {
  if (!cfg.host) throw new MailError(lt('SMTP_HOST fehlt'), { status: 500, kind: 'config' });
  if (cfg.secure === 'none' && cfg.user && !isLoopback(cfg.host)) throw new MailError(lt('Anmeldung ohne Verschlüsselung wird nicht unterstützt'), { status: 500, kind: 'config' });
  const name = cfg.ehloName || (os.hostname().replace(/[^A-Za-z0-9.-]/g, '') || 'localhost');
  let sock = await connect(cfg, tlsOpts);
  const io = smtpIO(cfg.timeout);
  io.attach(sock);
  try {
    await expect(io, 220, 'Begrüßung');
    let ext = await ehlo(io, name);
    if (cfg.secure === 'starttls') {
      if (!ext.has('STARTTLS')) throw new MailError(lt('Mailserver bietet kein STARTTLS an'), { kind: 'config' });
      io.send('STARTTLS');
      await expect(io, 220, 'STARTTLS');
      io.detach();
      sock = await upgrade(sock, cfg, tlsOpts);
      io.attach(sock);
      ext = await ehlo(io, name);
    }
    if (cfg.user) {
      const methods = (ext.get('AUTH') || '').toUpperCase().split(/\s+/);
      if (methods.includes('PLAIN')) {
        io.send(`AUTH PLAIN ${b64(`\0${cfg.user}\0${cfg.pass}`)}`);
        await expect(io, 235, 'auth');
      } else if (methods.includes('LOGIN')) {
        io.send('AUTH LOGIN');
        await expect(io, 334, 'auth');
        io.send(b64(cfg.user));
        await expect(io, 334, 'auth');
        io.send(b64(cfg.pass));
        await expect(io, 235, 'auth');
      } else throw new MailError(lt('Mailserver bietet keine unterstützte Anmeldung (PLAIN/LOGIN)'), { kind: 'config' });
    }
    const result = await work?.(io);
    io.send('QUIT');
    await io.reply().catch(() => {});
    return result;
  } finally {
    sock.destroy();
  }
}

/**
 * Versendet eine fertige Nachricht per SMTP. cfg wie mailConfig(); tlsOpts z. B. { ca } für Tests.
 * envelope = { from, to: [adressen], raw }.
 */
export const smtpSend = (cfg, envelope, tlsOpts = {}) => smtpSession(cfg, tlsOpts, async io => {
  io.send(`MAIL FROM:<${normalizeAddress(envelope.from)}>`);
  await expect(io, 250, 'Absender');
  for (const r of envelope.to) {
    io.send(`RCPT TO:<${normalizeAddress(r)}>`);
    await expect(io, [250, 251], 'Empfänger');
  }
  io.send('DATA');
  await expect(io, 354, 'DATA');
  io.write(`${dotStuff(envelope.raw).replace(/(\r\n)?$/, '\r\n')}.\r\n`);
  const done = await expect(io, 250, 'Nachricht');
  return { response: `${done.code} ${done.text}` };
});

/** Absenderadresse geprüft – ein Fehler hier trifft jede Mail. */
function senderAddress(cfg) {
  try { return normalizeAddress(cfg.from); } catch (e) { throw new MailError(`MAIL_FROM: ${e.message}`, { status: 503, kind: 'config' }); }
}

/**
 * Mail versenden: { to, subject, text, html, replyTo }. Absender aus MAIL_FROM/MAIL_FROM_NAME.
 * opts: { env, config (überschreibt mailConfig), tls (z. B. { ca } für Test-Server), force (auch kurz nach abgelehnter Anmeldung) }.
 * Rückgabe: { transport, messageId, file? }.
 */
export async function sendMail(msg, opts = {}) {
  const cfg = { ...mailConfig(opts.env || process.env), ...(opts.config || {}) };
  if (cfg.transport !== 'file' && cfg.transport !== 'smtp') throw new MailError(lt('E-Mail-Versand ist nicht eingerichtet'), { status: 503 });
  if (!cfg.from) throw new MailError(lt('MAIL_FROM fehlt'), { status: 503, kind: 'config' });
  const built = buildMessage({ ...msg, from: { name: cfg.fromName, address: senderAddress(cfg) } });
  if (cfg.transport === 'file') {
    fs.mkdirSync(cfg.outbox, { recursive: true });
    const file = path.join(cfg.outbox, `${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(4).toString('hex')}.eml`);
    fs.writeFileSync(file, built.raw, { mode: 0o600 });
    return { transport: 'file', messageId: built.messageId, file };
  }
  while (!opts.force && attempt && trouble?.kind === 'login') await attempt; // nach einer Ablehnung nicht mehrere auf einmal probieren
  if (!opts.force && Date.now() - loginRefusedAt < LOGIN_PAUSE) throw new MailError(lt('kein neuer Versuch, der Mailserver hat die Anmeldung vor Kurzem abgelehnt'), { kind: 'login' });
  const run = smtpSend(cfg, { from: built.from, to: built.to, raw: built.raw }, opts.tls).then(r => { noteSuccess(); return r; }, e => { noteFailure(e); throw e; });
  const mine = attempt = run.catch(() => {}).then(() => { if (attempt === mine) attempt = null; });
  const res = await run;
  return { transport: 'smtp', messageId: built.messageId, response: res.response };
}

// ---------- Geht der Versand? ----------
// Jede Sendung und jede Probe (mailCheck, Zeitplan in server.mjs) hinterlässt hier ihr Ergebnis. Ursachen (MailError.kind):
//   'login'      Anmeldung abgelehnt          'config'  Einstellungen passen nicht (Verschlüsselung, Zertifikat, Absender)
//   'net'        nicht erreichbar, 4xx        'refused' Absender oder Mail abgelehnt, SMTP_USER fehlt (merkt nur eine Sendung, keine Probe)
//   'recipient'  nur diese eine Adresse abgelehnt – keine Störung
// Die ersten beiden gelten sofort als Störung (alarm). 'net' erst, wenn es nach zehn Minuten noch nicht geht, 'refused' beim zweiten Mal.

const LOGIN_PAUSE = 60 * 60e3; // nach abgelehnter Anmeldung höchstens ein Versuch je Stunde, sonst sperrt der Anbieter das Postfach
const NET_GRACE = 10 * 60e3;
let trouble = null; // { kind, since, at (letzter Fehlschlag), alarm }
let loginRefusedAt = 0, attempt = null, onTrouble = () => {}; // attempt: laufende Sendung

function noteFailure(e) {
  const kind = e instanceof MailError ? e.kind : 'net';
  if (kind === 'recipient') return noteSuccess({ delivered: false });
  const now = Date.now(), at = new Date(now).toISOString();
  const old = trouble?.alarm || trouble?.kind === kind ? trouble : null;
  if (kind === 'login') loginRefusedAt = now;
  trouble = {
    kind: old?.alarm && kind === 'net' ? old.kind : kind, // ist der Server zwischendurch nicht erreichbar, bleibt die bekannte Ursache stehen
    since: old?.since || at, at,
    alarm: !!old?.alarm || kind === 'login' || kind === 'config' || (!!old && (kind !== 'net' || now - Date.parse(old.since) >= NET_GRACE)),
  };
  onTrouble(trouble, e);
}
function noteSuccess({ delivered = true } = {}) {
  loginRefusedAt = 0;
  if (!trouble || (trouble.kind === 'refused' && !delivered)) return;
  trouble = null;
  onTrouble(null);
}

/** Beim Start: letzten Stand übernehmen (oder null) und jede Änderung melden: fn(trouble | null, MailError). false = kein Mailserver eingerichtet. */
export function watchMail(state, fn) {
  if (!mailEnabled() || mailConfig().transport !== 'smtp') return false;
  if (['login', 'config', 'net', 'refused'].includes(state?.kind) && Date.parse(state.since) && Date.parse(state.at)) trouble = state;
  onTrouble = fn;
  return true;
}
/** Störung { kind, since, at } oder null. Ein einzelner Aussetzer im Netz ist noch keine. */
export const mailTrouble = () => (trouble?.alarm ? trouble : null);
/** Geht gerade gar keine Mail hinaus? Dann gar nicht erst anbieten bzw. versuchen – die nächste Probe hebt das wieder auf. */
export const mailDown = () => !!trouble?.alarm && trouble.kind !== 'refused';

/** Probe ohne Mail: verbinden, anmelden, beenden. Wirft nie, das Ergebnis steht in mailTrouble(). */
export async function mailCheck() {
  const cfg = mailConfig();
  try {
    senderAddress(cfg);
    await smtpSession(cfg, {});
    noteSuccess({ delivered: false });
  } catch (e) { noteFailure(e); }
}

// ---------- Vorlagen ----------

export const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = u => {
  let url;
  try { url = new URL(String(u)); } catch { throw new MailError(lt('Ungültiger Link'), { status: 500 }); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new MailError(lt('Ungültiger Link'), { status: 500 });
  return url.href;
};
// Farben wie in der App (Logo: Wein #6b1420, Creme #fdf0e0); Text ≥ 4.5:1 auf Weiß, Weiß auf Wein 12:1
const ACCENT = '#6b1420';
const INK = '#2b1d17', MUTED = '#6a5950', LINE = '#e7d9c6', PAGE = '#f6eee2';

/**
 * Gemeinsamer HTML-Rahmen (Tabellen-Layout + Inline-Styles für Mailprogramme).
 * paragraphs/blocks/footerHtml sind fertiges, bereits escaptes HTML; footer sind reine Texte (werden escaped).
 * blocks erscheinen nach dem Knopf (z. B. Abschnitte des Familienbriefs).
 */
function layout({ lang = 'de', preheader, heading, paragraphs, quote, button, url, footer, blocks = [], footerHtml = [], linkHint = true }) {
  const p = t => `<p style="margin:0 0 16px;font-size:16px;line-height:1.55;color:${INK}">${t}</p>`;
  // App-Symbol als PNG (WebP zeigt Outlook nicht) vom selben Server wie der Link
  const logo = new URL('/img/icon-192.png', url).href;
  return `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(heading)}</title></head>
<body style="margin:0;padding:0;background:${PAGE};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PAGE};padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid ${LINE}">
<tr><td style="background:${ACCENT};padding:18px 28px;color:#fdf0e0;font-size:18px;font-weight:600;letter-spacing:.2px"><img src="${escapeHtml(logo)}" width="28" height="28" alt="" style="display:inline-block;width:28px;height:28px;border:0;border-radius:6px;vertical-align:middle;margin-right:10px"><span style="vertical-align:middle">${escapeHtml(NAME)}</span></td></tr>
<tr><td style="padding:28px 28px 8px">
<h1 style="margin:0 0 18px;font-size:22px;line-height:1.3;color:${INK}">${escapeHtml(heading)}</h1>
${paragraphs.map(p).join('\n')}
${quote ? `<div style="margin:0 0 20px;padding:14px 16px;background:#fbf4ea;border-left:4px solid ${ACCENT};border-radius:6px;font-size:15px;line-height:1.55;color:#3d302a;white-space:pre-wrap">${escapeHtml(quote).replace(/\r?\n/g, '<br>')}</div>` : ''}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px"><tr><td style="border-radius:8px;background:${ACCENT}">
<a href="${escapeHtml(url)}" style="display:inline-block;padding:13px 26px;font-size:16px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px">${escapeHtml(button)}</a>
</td></tr></table>
${linkHint ? `<p style="margin:0 0 8px;font-size:13px;line-height:1.5;color:${MUTED}">${escapeHtml(tr(lang, 'Falls der Knopf nicht funktioniert, diesen Link im Browser öffnen:'))}</p>
<p style="margin:0 0 24px;font-size:13px;line-height:1.5;word-break:break-all"><a href="${escapeHtml(url)}" style="color:${ACCENT}">${escapeHtml(url)}</a></p>` : ''}
${blocks.join('\n')}
</td></tr>
<tr><td style="padding:16px 28px 22px;border-top:1px solid ${LINE};font-size:12px;line-height:1.5;color:${MUTED}">${[...footer.map(escapeHtml), ...footerHtml].join('<br>')}</td></tr>
</table></td></tr></table></body></html>`;
}

const langIn = l => (isLang(l) ? l : 'de');
const hello = (lang, name) => (name ? tr(lang, 'Hallo {name},', { name }) : tr(lang, 'Hallo,'));
const fillIn = (s, p) => s.replace(/\{(\w+)\}/g, (m, k) => (k in p ? String(p[k] ?? '') : m));
/** HTML-Satz wie th() im Browser: übersetzte Vorlage escaped, Werte (bereits escaped bzw. Markup) roh eingesetzt. */
const htmlLine = (template, p) => fillIn(escapeHtml(template), p);

/**
 * Einladung: { email, name, inviter, treeName, url, message, days = 14, access: 'read'|'edit', lang = 'de' }.
 * Gibt { to, subject, text, html } für sendMail zurück. Persönliche Nachricht bleibt reiner Text.
 */
export function inviteMail({ email, name = '', inviter = '', treeName = '', url, message = '', days = 14, access = null, lang = 'de' }) {
  const l = langIn(lang);
  const link = safeUrl(url);
  const tree = oneLine(treeName) || NAME;
  const who = oneLine(inviter) || tr(l, 'Jemand');
  const hi = hello(l, oneLine(name));
  // ganze Sätze (Satzbau unterscheidet sich je Sprache); im HTML wird der Stammbaumname fett
  // access 'edit' = darf ergänzen (Mitwirkende) oder bearbeiten – „ergänzen“ stimmt für beide
  const invited = access === 'edit'
    ? tr(l, '{who} hat dich eingeladen, den Stammbaum „{tree}“ anzusehen und zu ergänzen.')
    : tr(l, '{who} hat dich eingeladen, den Stammbaum „{tree}“ anzusehen.');
  const valid = trn(l, days, 'Der Link ist {n} Tag gültig und kann nur einmal verwendet werden.', 'Der Link ist {n} Tage gültig und kann nur einmal verwendet werden.');
  const ignore = tr(l, 'Wenn du mit dieser Einladung nichts anfangen kannst, ignoriere diese E-Mail einfach.');
  const tip = tr(l, 'Tipp: Öffne den Link auf dem Handy und wähle im Browser „Zum Home-Bildschirm hinzufügen“ – dann startet der Stammbaum wie eine App.');
  const msg = String(message ?? '').replace(/\r\n?/g, '\n').trim().slice(0, 5000);
  const subject = tr(l, '{who} lädt dich zum Stammbaum „{tree}“ ein', { who, tree });
  const text = [
    hi, '',
    fillIn(invited, { who, tree }),
    ...(msg ? ['', tr(l, 'Persönliche Nachricht:'), ...msg.split('\n').map(x => `> ${x}`)] : []),
    '', tr(l, 'Einladung annehmen und Passwort festlegen:'), link, '',
    tip, '',
    valid, '',
    ignore,
  ].join('\n');
  const html = layout({
    lang: l,
    preheader: tr(l, '{who} hat dich zum Stammbaum „{tree}“ eingeladen.', { who, tree }),
    heading: tr(l, 'Du bist eingeladen'),
    paragraphs: [escapeHtml(hi), htmlLine(invited, { who: escapeHtml(who), tree: `<strong>${escapeHtml(tree)}</strong>` })],
    quote: msg,
    button: tr(l, 'Einladung annehmen'),
    url: link,
    blocks: [tipBlock(tip)],
    footer: [valid, ignore],
  });
  return { to: { name: oneLine(name), address: email }, subject, text, html };
}

/** Passwort zurücksetzen: { email, name, treeName, url, hours = 2, lang = 'de' }. */
export function resetMail({ email, name = '', treeName = '', url, hours = 2, lang = 'de' }) {
  const l = langIn(lang);
  const link = safeUrl(url);
  const tree = oneLine(treeName) || NAME;
  const hi = hello(l, oneLine(name));
  const valid = trn(l, hours, 'Der Link ist {n} Stunde gültig und kann nur einmal verwendet werden.', 'Der Link ist {n} Stunden gültig und kann nur einmal verwendet werden.');
  const ignore = tr(l, 'Du hast das nicht angefordert? Dann ignoriere diese E-Mail – dein Passwort bleibt unverändert.');
  const requested = tr(l, 'für deinen Zugang zum Stammbaum „{tree}“ wurde ein neues Passwort angefordert.');
  const subject = tr(l, 'Passwort zurücksetzen – {tree}', { tree });
  const text = [hi, '', fillIn(requested, { tree }), '', tr(l, 'Neues Passwort festlegen:'), link, '', valid, '', ignore].join('\n');
  const html = layout({
    lang: l,
    preheader: tr(l, 'Link zum Festlegen eines neuen Passworts'),
    heading: tr(l, 'Passwort zurücksetzen'),
    paragraphs: [escapeHtml(hi), htmlLine(requested, { tree: `<strong>${escapeHtml(tree)}</strong>` })],
    button: tr(l, 'Neues Passwort festlegen'),
    url: link,
    footer: [valid, ignore],
  });
  return { to: { name: oneLine(name), address: email }, subject, text, html };
}

// ---------- Bausteine: Hinweis-Kasten, Abschnitte, Datum ----------

/** Kleiner Hinweis-Kasten (Text wird escaped). */
const tipBlock = text => `<div style="margin:0 0 20px;padding:12px 14px;background:#fbf4ea;border-radius:8px;font-size:14px;line-height:1.5;color:#3d302a">${escapeHtml(text)}</div>`;

/** Abschnitt mit Überschrift und Punkten (Punkte sind fertiges, escaptes HTML). */
function sectionBlock(heading, items) {
  if (!items.length) return '';
  return `<h2 style="margin:8px 0 10px;font-size:17px;line-height:1.35;color:${INK}">${escapeHtml(heading)}</h2>
<ul style="margin:0 0 20px;padding:0 0 0 20px;font-size:15px;line-height:1.55;color:${INK}">${items.map(i => `<li style="margin:0 0 6px">${i}</li>`).join('')}</ul>`;
}

/** Name(n) als Link in die App (HTML) – Nutzerdaten escaped. */
const linkHtml = (text, url) => (url ? `<a href="${escapeHtml(safeUrl(url))}" style="color:${ACCENT};text-decoration:none;font-weight:600">${escapeHtml(text)}</a>` : `<strong>${escapeHtml(text)}</strong>`);

const dayFmt = new Map();
/** „12. Dezember“ / „12 December“ / „12 Aralık“ – Kalendertag ohne Jahr in der Sprache der Mail. */
export function dayMonth(lang, d, m) {
  const loc = localeOf(langIn(lang));
  if (!dayFmt.has(loc)) dayFmt.set(loc, new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'long', timeZone: 'UTC' }));
  return dayFmt.get(loc).format(new Date(Date.UTC(2000, m - 1, d)));
}

/** Namen eines Paares: „A & B“ (Nutzerdaten, unübersetzt). */
const pair = names => names.filter(Boolean).join(' & ');

// ---------- Anmeldelink ----------

/** Anmeldelink (ohne Passwort): { email, name, treeName, url, hours = 2, lang = 'de' }. */
export function loginLinkMail({ email, name = '', treeName = '', url, hours = 2, lang = 'de' }) {
  const l = langIn(lang);
  const link = safeUrl(url);
  const tree = oneLine(treeName) || NAME;
  const hi = hello(l, oneLine(name));
  const valid = trn(l, hours, 'Der Link ist {n} Stunde gültig und kann nur einmal verwendet werden.', 'Der Link ist {n} Stunden gültig und kann nur einmal verwendet werden.');
  const ignore = tr(l, 'Du hast das nicht angefordert? Dann ignoriere diese E-Mail einfach – ohne den Link kann sich niemand anmelden.');
  const lead = tr(l, 'mit diesem Link meldest du dich ohne Passwort beim Stammbaum „{tree}“ an.');
  const subject = tr(l, 'Dein Anmeldelink – {tree}', { tree });
  const text = [hi, '', fillIn(lead, { tree }), '', tr(l, 'Jetzt anmelden:'), link, '', valid, '', ignore].join('\n');
  const html = layout({
    lang: l,
    preheader: tr(l, 'Mit einem Klick angemeldet – ohne Passwort'),
    heading: tr(l, 'Anmelden mit einem Klick'),
    paragraphs: [escapeHtml(hi), htmlLine(lead, { tree: `<strong>${escapeHtml(tree)}</strong>` })],
    button: tr(l, 'Jetzt anmelden'),
    url: link,
    footer: [valid, ignore],
  });
  return { to: { name: oneLine(name), address: email }, subject, text, html };
}

// ---------- Familienbrief ----------

/**
 * Monatlicher Familienbrief. Alle Inhalte kommen bereits gefiltert (nur der eigene Ausschnitt) aus lib/digest.mjs:
 * {
 *   email, name, lang, treeName, appUrl, monthLabel, unsubscribeUrl, preview,
 *   upcoming: [{ kind: 'birthday'|'wedding'|'memorial', d, m, years, names: [..], url }],
 *   news: { persons: [{ name, url }], morePersons, photos, marriages: [{ names: [a, b], url }] },
 *   question: { name, url } | null,
 * }
 * Nutzerdaten (Namen, Stammbaumname) werden escaped und nie übersetzt.
 */
export function familyLetterMail({ email, name = '', lang = 'de', treeName = '', appUrl, monthLabel = '', unsubscribeUrl = '', preview = false,
  upcoming = [], news = {}, question = null }) {
  const l = langIn(lang);
  const home = safeUrl(`${String(appUrl).replace(/\/+$/, '')}/#/home`);
  const tree = oneLine(treeName) || NAME;
  const hi = hello(l, oneLine(name));
  const lead = tr(l, 'hier ist der Familienbrief für {month} aus dem Stammbaum „{tree}“.');
  const blocks = [], text = [hi, '', fillIn(lead, { month: monthLabel, tree }), ''];

  // Jahrestage – ganze Sätze je Art (Satzbau unterscheidet sich je Sprache)
  const annLine = (a, html) => {
    const date = dayMonth(l, a.d, a.m);
    const who = a.kind === 'wedding' ? pair(a.names) : a.names[0] || '';
    const w = html ? linkHtml(who, a.url) : who;
    const p = { date: html ? escapeHtml(date) : date, name: w, names: w };
    const tpl = a.kind === 'birthday'
      ? trn(l, a.years, '{date}: {name} wird {n} Jahr alt.', '{date}: {name} wird {n} Jahre alt.')
      : a.kind === 'wedding'
        ? trn(l, a.years, '{date}: {names} sind seit {n} Jahr verheiratet.', '{date}: {names} sind seit {n} Jahren verheiratet.')
        : trn(l, a.years, '{date}: Vor {n} Jahr ist {name} verstorben.', '{date}: Vor {n} Jahren ist {name} verstorben.');
    return html ? fillIn(escapeHtml(tpl), p) : fillIn(tpl, p);
  };
  if (upcoming.length) {
    const h = tr(l, 'Jahrestage in den nächsten Wochen');
    blocks.push(sectionBlock(h, upcoming.map(a => annLine(a, true))));
    text.push(h, ...upcoming.map(a => `- ${annLine(a, false)}`), '');
  }

  // Neu im Stammbaum
  const persons = news.persons || [], marriages = news.marriages || [];
  const more = Math.max(0, +news.morePersons || 0), photos = Math.max(0, +news.photos || 0);
  const newsHtml = [], newsText = [];
  if (persons.length) {
    const n = persons.length + more;
    const head = trn(l, n, '{n} neue Person:', '{n} neue Personen:');
    const moreTxt = more ? ` ${trn(l, more, 'und {n} weitere', 'und {n} weitere')}` : '';
    newsHtml.push(`${escapeHtml(head)} ${persons.map(p => linkHtml(p.name, p.url)).join(', ')}${escapeHtml(moreTxt)}`);
    newsText.push(`- ${head} ${persons.map(p => p.name).join(', ')}${moreTxt}`);
  }
  if (marriages.length) {
    const head = trn(l, marriages.length, '{n} neue Ehe eingetragen:', '{n} neue Ehen eingetragen:');
    newsHtml.push(`${escapeHtml(head)} ${marriages.map(m => linkHtml(pair(m.names), m.url)).join(', ')}`);
    newsText.push(`- ${head} ${marriages.map(m => pair(m.names)).join(', ')}`);
  }
  if (photos) {
    const line = trn(l, photos, '{n} neues Foto', '{n} neue Fotos');
    newsHtml.push(escapeHtml(line));
    newsText.push(`- ${line}`);
  }
  if (newsHtml.length) {
    const h = tr(l, 'Neu im Stammbaum');
    blocks.push(sectionBlock(h, newsHtml));
    text.push(h, ...newsText, '');
  }

  // Eine Frage zum Mithelfen
  if (question?.name && question.url) {
    const h = tr(l, 'Kannst du helfen?');
    const q = tr(l, 'Weißt du, wann {name} geboren ist?');
    const hint = tr(l, 'Öffne die Person und trag es ein oder schick eine Korrektur – jede Kleinigkeit hilft.');
    blocks.push(`<h2 style="margin:8px 0 10px;font-size:17px;line-height:1.35;color:${INK}">${escapeHtml(h)}</h2>
<p style="margin:0 0 6px;font-size:15px;line-height:1.55;color:${INK}">${fillIn(escapeHtml(q), { name: linkHtml(question.name, question.url) })}</p>
<p style="margin:0 0 20px;font-size:14px;line-height:1.5;color:${MUTED}">${escapeHtml(hint)}</p>`);
    text.push(h, fillIn(q, { name: question.name }), hint, safeUrl(question.url), '');
  }

  const why = tr(l, 'Du bekommst den Familienbrief einmal im Monat, weil du Zugang zum Stammbaum „{tree}“ hast.', { tree });
  const off = tr(l, 'Keine Familienbriefe mehr bekommen');
  const footerHtml = unsubscribeUrl ? [`<a href="${escapeHtml(safeUrl(unsubscribeUrl))}" style="color:${MUTED}">${escapeHtml(off)}</a>`] : [];
  text.push(tr(l, 'Stammbaum öffnen:'), home, '', why);
  if (unsubscribeUrl) text.push(`${off}: ${safeUrl(unsubscribeUrl)}`);
  const subject = (preview ? `[${tr(l, 'Vorschau')}] ` : '') + tr(l, 'Familienbrief {month} – {tree}', { month: monthLabel, tree });
  const html = layout({
    lang: l,
    preheader: tr(l, 'Jahrestage und Neues aus der Familie'),
    heading: tr(l, 'Neues aus der Familie'),
    paragraphs: [escapeHtml(hi), htmlLine(lead, { month: escapeHtml(monthLabel), tree: `<strong>${escapeHtml(tree)}</strong>` })],
    blocks,
    button: tr(l, 'Stammbaum öffnen'),
    url: home,
    linkHint: false,
    footer: [why],
    footerHtml,
  });
  return {
    to: { name: oneLine(name), address: email }, subject, text: text.join('\n'), html,
    headers: unsubscribeUrl
      ? { 'List-Unsubscribe': safeUrl(unsubscribeUrl), 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click', 'Auto-Submitted': 'auto-generated' }
      : { 'Auto-Submitted': 'auto-generated' },
  };
}

// ---------- Tägliche Zusammenfassung für Admins ----------

/**
 * Änderungen anderer seit der letzten Zusammenfassung: { email, name, lang, treeName, url (#/history), total,
 * users: [{ name, count }], persons: [{ name, count }], morePersons }.
 */
export function adminSummaryMail({ email, name = '', lang = 'de', treeName = '', url, total = 0, users = [], persons = [], morePersons = 0 }) {
  const l = langIn(lang);
  const link = safeUrl(url);
  const tree = oneLine(treeName) || NAME;
  const hi = hello(l, oneLine(name));
  const lead = trn(l, total, 'seit der letzten Zusammenfassung gab es {n} Änderung im Stammbaum „{tree}“.', 'seit der letzten Zusammenfassung gab es {n} Änderungen im Stammbaum „{tree}“.');
  const userLine = u => trn(l, u.count, '{user}: {n} Änderung', '{user}: {n} Änderungen', { user: u.name });
  const personLine = p => trn(l, p.count, '{name}: {n} Änderung', '{name}: {n} Änderungen', { name: p.name });
  const hU = tr(l, 'Wer hat etwas geändert?'), hP = tr(l, 'Betroffene Personen');
  const moreTxt = morePersons > 0 ? trn(l, morePersons, 'und {n} weitere', 'und {n} weitere') : '';
  const blocks = [sectionBlock(hU, users.map(u => escapeHtml(userLine(u))))];
  if (persons.length) blocks.push(sectionBlock(hP, [...persons.map(p => escapeHtml(personLine(p))), ...(moreTxt ? [escapeHtml(moreTxt)] : [])]));
  const why = tr(l, 'Du bekommst diese Zusammenfassung, weil du sie in den Einstellungen eingeschaltet hast.');
  const text = [
    hi, '', fillIn(lead, { tree }), '',
    hU, ...users.map(u => `- ${userLine(u)}`), '',
    ...(persons.length ? [hP, ...persons.map(p => `- ${personLine(p)}`), ...(moreTxt ? [`- ${moreTxt}`] : []), ''] : []),
    tr(l, 'Änderungen ansehen:'), link, '', why,
  ].join('\n');
  const html = layout({
    lang: l,
    preheader: tr(l, 'Tageszusammenfassung der Änderungen'),
    heading: tr(l, 'Änderungen im Stammbaum'),
    paragraphs: [escapeHtml(hi), htmlLine(lead, { tree: `<strong>${escapeHtml(tree)}</strong>` })],
    blocks,
    button: tr(l, 'Änderungen ansehen'),
    url: link,
    linkHint: false,
    footer: [why],
  });
  const subject = trn(l, total, '{n} Änderung im Stammbaum „{tree}“', '{n} Änderungen im Stammbaum „{tree}“', { tree });
  return { to: { name: oneLine(name), address: email }, subject, text, html, headers: { 'Auto-Submitted': 'auto-generated' } };
}
