// Anmeldung: Passwort-Hashes (scrypt), Sitzungen in der Datenbank, Einmal-Tokens, Login-Bremse.
// Klartext-Tokens verlassen den Server nur im Cookie bzw. im Einladungs-/Reset-Link – gespeichert wird nur ihr SHA-256.
import crypto from 'node:crypto';
import net from 'node:net';
import { promisify } from 'node:util';
import { httpError } from './db.mjs';
import { passwordIssue } from '../public/js/passwords.js';
import { sendMail, loginLinkMail } from './mail.mjs';
import { lt, mailLang } from './i18n.mjs';

const scrypt = promisify(crypto.scrypt);

// scrypt-Parameter werden im Hash mitgespeichert → lassen sich später erhöhen, alte Hashes bleiben gültig
const SCRYPT = { N: 32768, r: 8, p: 1 };
const KEYLEN = 64;
const maxmem = (N, r) => 256 * N * r; // großzügig über dem Bedarf (128·N·r)

export const COOKIE = 'ft_session';
export const SESSION_DAYS = 30; // Administratoren (gleitend: jede Nutzung verlängert)
export const MEMBER_SESSION_DAYS = 120; // alle anderen – Verwandte kommen oft nur alle paar Wochen vorbei
export const INVITE_DAYS = 14;
export const RESET_HOURS = 2;
export const LOGIN_LINK_HOURS = 2;
/** Gleitende Sitzungsdauer in Tagen: Admins 30, Mitglieder 120. */
export const sessionDays = user => (user?.role === 'admin' ? SESSION_DAYS : MEMBER_SESSION_DAYS);
const DAY = 864e5;

export const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');
export const newToken = () => crypto.randomBytes(32).toString('base64url');
export const inDays = d => new Date(Date.now() + d * DAY).toISOString();
export const inHours = h => new Date(Date.now() + h * 3600e3).toISOString();
export const isExpired = iso => !iso || !(Date.parse(iso) > Date.now());

// ---------- Passwörter ----------

/**
 * Mindestanforderungen (gemeinsame Regeln mit dem Browser, public/js/passwords.js): Länge, keine bekannten oder
 * erratbaren Passwörter, nicht E-Mail/Name. ctx = { email, name, admin }.
 * Meldung = deutscher Schlüssel + Platzhalter – der Server übersetzt sie beim Senden in die Sprache der Anfrage.
 */
export function checkPassword(pw, ctx = {}) {
  const issue = passwordIssue(pw, ctx);
  if (issue) throw httpError(400, issue.key, issue.params);
}

/** Format: scrypt$N$r$p$salt$hash (Base64) */
export async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const { N, r, p } = SCRYPT;
  const key = await scrypt(String(pw).normalize('NFC'), salt, KEYLEN, { N, r, p, maxmem: maxmem(N, r) });
  return `scrypt$${N}$${r}$${p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(pw, stored) {
  if (typeof pw !== 'string' || typeof stored !== 'string') return false;
  const [alg, n, r, p, salt, hash] = stored.split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const N = +n, R = +r, P = +p;
  if (!(N >= 1024 && N <= 2 ** 20 && R >= 1 && R <= 32 && P >= 1 && P <= 16)) return false;
  const want = Buffer.from(hash, 'base64');
  try {
    const key = await scrypt(pw.normalize('NFC'), Buffer.from(salt, 'base64'), want.length, { N, r: R, p: P, maxmem: maxmem(N, R) });
    return key.length === want.length && crypto.timingSafeEqual(key, want);
  } catch {
    return false;
  }
}

/** Gleiche Rechenzeit für unbekannte Konten (keine Konten-Ermittlung über die Antwortzeit). */
let dummy = null;
export async function burnTime(pw) {
  dummy ||= await hashPassword(crypto.randomBytes(16).toString('hex'));
  await verifyPassword(String(pw || ''), dummy);
}

// ---------- E-Mail ----------

export const normEmail = e => (typeof e === 'string' ? e.trim().toLowerCase() : '');
export function checkEmail(e) {
  const v = normEmail(e);
  if (v.length > 254 || !/^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]{2,}$/.test(v)) throw httpError(400, 'Bitte eine gültige E-Mail-Adresse angeben.');
  return v;
}

// ---------- Anfrage-Infos ----------

/**
 * Konfiguration – vom Server einmal gesetzt: { secureCookie, trustProxy, appUrl }.
 * trustProxy = FT_TRUST_PROXY: Adressen/Netze der Reverse Proxys (z. B. „192.0.2.10“ oder „10.0.0.0/8“, kommagetrennt).
 * Nur Anfragen, die direkt von dort kommen, dürfen X-Forwarded-For/-Proto setzen – sonst könnte jeder im LAN die
 * Login-Bremse umgehen. „1“ vertraut nur einem Proxy auf diesem Rechner (Loopback).
 */
const cfg = { secureCookie: false, proxies: null, publicHost: '', publicHttps: false };
export function configure(o = {}) {
  if ('secureCookie' in o) cfg.secureCookie = !!o.secureCookie;
  if ('trustProxy' in o) cfg.proxies = parseProxyList(o.trustProxy === true ? '1' : o.trustProxy === false ? '' : o.trustProxy);
  if ('appUrl' in o) {
    let u = null;
    try { u = o.appUrl ? new URL(o.appUrl) : null; } catch { u = null; }
    cfg.publicHost = u ? u.hostname.toLowerCase() : '';
    cfg.publicHttps = u?.protocol === 'https:';
  }
}

/** FT_TRUST_PROXY → net.BlockList (null = keinem Proxy vertrauen). Wirft bei ungültigen Einträgen. */
export function parseProxyList(v) {
  const s = String(v ?? '').trim();
  if (!s || /^(0|false|no|nein|off|aus)$/i.test(s)) return null;
  return addressList(/^(1|true|yes|ja|on)$/i.test(s) ? ['127.0.0.1', '::1'] : s.split(/[\s,;]+/).filter(Boolean),
    it => httpError(400, 'FT_TRUST_PROXY: ungültige Adresse „{it}“ (erwartet z. B. 192.0.2.10 oder 10.0.0.0/8)', { it }));
}

/** Adressen und Netze („192.0.2.10“, „10.0.0.0/8“, „2001:db8::/64“) → net.BlockList. fail(Eintrag) = Fehler für einen ungültigen. */
export function addressList(items, fail) {
  const list = new net.BlockList();
  for (const it of items) {
    const [addr, bits, extra] = it.split('/');
    const type = net.isIPv4(addr) ? 'ipv4' : net.isIPv6(addr) ? 'ipv6' : null;
    const n = bits === undefined ? null : Number(bits);
    if (!type || extra !== undefined || (n !== null && !(Number.isInteger(n) && n >= 0 && n <= (type === 'ipv4' ? 32 : 128)))) {
      throw fail(it);
    }
    if (n === null) list.addAddress(addr, type); else list.addSubnet(addr, n, type);
  }
  return list;
}

/** Manche Proxys hängen den Port an („192.0.2.7:51000“, „[2001:db8::7]:51000“): Er wechselt je Verbindung und gehört nicht zur Adresse. */
const ohnePort = s => (/^\d+(\.\d+){3}:\d+$/.test(s) ? s.split(':')[0] : s.replace(/^\[([^\]]*)\](:\d+)?$/, '$1'));
const bareIp = a => String(a || '').replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '');
/** Steht die Adresse in der Liste (addressList)? */
export function inList(list, ip) {
  const a = bareIp(ip), type = net.isIPv4(a) ? 'ipv4' : net.isIPv6(a) ? 'ipv6' : null;
  return !!type && list.check(a, type);
}
/** Kommt die Anfrage direkt von einem vertrauenswürdigen Reverse Proxy? */
export const fromTrustedProxy = req => !!cfg.proxies && inList(cfg.proxies, req.socket?.remoteAddress);
/** Nennt der Proxy den Besucher (X-Forwarded-For, X-Real-IP)? Ohne das sähen alle Besucher aus wie der Proxy selbst. */
export const namesVisitor = req => !!(String(req.headers['x-forwarded-for'] || '').replace(/[\s,]/g, '') || String(req.headers['x-real-ip'] || '').trim());

/** Nennt er genau einen? Reicht er ein X-Forwarded-For durch, das der Besucher selbst geschrieben hat, widerspricht ihm sein eigenes X-Real-IP. */
export function namesOneVisitor(req) {
  const real = ohnePort(String(req.headers['x-real-ip'] || '').trim());
  return namesVisitor(req) && (!real || (!!net.isIP(real) && inList(addressList([bareIp(real)], it => new Error(it)), clientIp(req))));
}

const LOOPBACK = /^(127(\.\d{1,3}){3}|::1|::ffff:127(\.\d{1,3}){3})$/;
const LOCAL_HOST_HEADERS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
export const hostOf = req => String(req.headers.host || '').replace(/:\d+$/, '').toLowerCase();

/**
 * HTTPS? Direkt (TLS), per FT_SECURE_COOKIE, über X-Forwarded-Proto eines vertrauenswürdigen Proxys –
 * oder automatisch, wenn die Anfrage über die öffentliche https-Adresse aus APP_URL kommt.
 */
export function isHttps(req) {
  if (cfg.secureCookie || req.socket?.encrypted) return true;
  if (fromTrustedProxy(req) && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'https') return true;
  return cfg.publicHttps && !!cfg.publicHost && hostOf(req) === cfg.publicHost;
}

/** Client-IP; hinter einem vertrauenswürdigen Proxy der von ihm angehängte (letzte) X-Forwarded-For-Eintrag. */
export function clientIp(req) {
  if (fromTrustedProxy(req)) {
    const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
    if (xff.length) return bareIp(ohnePort(xff[xff.length - 1]));
    if (req.headers['x-real-ip']) return bareIp(String(req.headers['x-real-ip']).trim());
  }
  return bareIp(req.socket?.remoteAddress);
}

/**
 * Schlüssel für die Bremsen: IPv4 je Adresse, IPv6 je /64-Netz. So viel bekommt schon ein einzelner Anschluss; je Adresse gezählt,
 * hätte jeder Angreifer beliebig viele Versuche.
 */
export function netKey(ip) {
  const a = String(ip || '').split('%')[0].toLowerCase();
  if (!net.isIPv6(a)) return a;
  const [l, r] = a.split('::').map(x => (x ? x.split(':') : []));
  const nullen = r ? Array(Math.max(0, 8 - l.length - r.length - (a.includes('.') ? 1 : 0))).fill('0') : [];
  const kopf = [...l, ...nullen, ...(r || [])].slice(0, 4).map(x => parseInt(x, 16).toString(16));
  return kopf.every(x => x === '0') ? a : `${kopf.join(':')}::/64`; // ::1 und andere Schreibweisen von IPv4 bleiben ganz
}
export const clientNet = req => netKey(clientIp(req));

/** Direkt vom eigenen Rechner (Loopback, ohne Proxy-Header, lokaler Hostname gegen DNS-Rebinding). */
export function isLocalRequest(req) {
  if (!LOOPBACK.test(String(req.socket?.remoteAddress || ''))) return false;
  if (req.headers['x-forwarded-for'] || req.headers.forwarded || req.headers['x-real-ip']) return false;
  return LOCAL_HOST_HEADERS.has(hostOf(req));
}

export function readCookie(req, name = COOKIE) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return null; }
    }
  }
  return null;
}

const cookieValue = (req, name, value, maxAgeSec) =>
  `${name}=${encodeURIComponent(value)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${Math.max(0, Math.trunc(maxAgeSec))}${isHttps(req) ? '; Secure' : ''}`;
export const sessionCookie = (req, value, maxAgeSec) => cookieValue(req, COOKIE, value, maxAgeSec);

// ---------- Bekannte Geräte ----------
// Wo sich ein Konto einmal angemeldet hat, bleibt ein zweites Cookie liegen, auch nach dem Abmelden. Es meldet niemanden an, sondern
// nimmt dieses Gerät nur von den Bremsen aus, die Fremde auslösen können (server.mjs, login()): Sonst sperrte jeder, der die
// E-Mail-Adresse kennt, mit falschen Passwörtern den Inhaber aus. Inhalt: Zufallswert und je Konto ein Siegel, das nur der Server
// prüfen kann. Es hängt am Passwort-Hash, gilt also nach einem Passwortwechsel nicht mehr; gespeichert wird nichts.
export const DEVICE_COOKIE = 'ft_device';
const DEVICE_DAYS = 400; // mehr erlauben Browser nicht
const seal = (user, nonce) => crypto.createHmac('sha256', user?.password_hash || user?.created_at || 'niemand').update(`${user?.id}|${nonce}`).digest('base64url');
function readDevice(req) {
  const [nonce, ...seals] = String(readCookie(req, DEVICE_COOKIE) || '').split('.');
  return /^[\w-]{22}$/.test(nonce) ? { nonce, seals: seals.filter(s => /^[\w-]{43}$/.test(s)).slice(0, 5) } : { nonce: '', seals: [] };
}
/** War dieses Konto hier schon einmal angemeldet? Auch ohne Passwort (nur Anmeldelink), deshalb nur für den Hinweis „neues Gerät“. Rechnet für unbekannte Konten genauso lange. */
export function seenDevice(req, user) {
  const { nonce, seals } = readDevice(req);
  if (!nonce) return '';
  const want = Buffer.from(seal(user, nonce));
  return seals.filter(s => crypto.timingSafeEqual(Buffer.from(s), want)).length && user ? nonce : '';
}
/** Kennung des Geräts für die Anmeldebremsen, sonst ''. */
export const knownDevice = (req, user) => { const id = seenDevice(req, user); return user?.password_hash ? id : ''; };
/** Set-Cookie-Wert: dieses Gerät für das Konto merken (bis zu fünf Konten, z. B. auf dem Familien-Tablet). */
export function deviceCookie(req, user) {
  const { nonce = '', seals } = readDevice(req);
  const id = nonce || crypto.randomBytes(16).toString('base64url'), own = seal(user, id);
  return cookieValue(req, DEVICE_COOKIE, [id, own, ...seals.filter(s => s !== own)].slice(0, 6).join('.'), DEVICE_DAYS * 86400);
}

// ---------- Sitzungen ----------

// Passwort erneut eingeben: gilt danach 10 Minuten, nur für diese Sitzung und nur im Arbeitsspeicher. Wer sich eben mit dem Passwort
// angemeldet oder eines gesetzt hat, muss es nicht gleich noch einmal tippen; ein Anmeldelink aus der E-Mail zählt nicht.
export const CONFIRM_MS = 10 * 60e3;
const confirmed = new Map(); // Sitzung → gilt bis (ms)
export const confirmSession = id => { confirmed.set(id, Date.now() + CONFIRM_MS); };
export const sessionConfirmed = id => confirmed.get(id) > Date.now();
export function pruneConfirmed() { for (const [id, t] of confirmed) if (t <= Date.now()) confirmed.delete(id); }

/**
 * Neue Sitzung anlegen → Set-Cookie-Werte. Eine evtl. noch bestehende Sitzung dieses Browsers wird beendet.
 * typed: Das Passwort wurde eben eingegeben oder gesetzt (siehe confirmSession).
 */
export function startSession(db, req, user, { typed = false } = {}) {
  const old = readCookie(req);
  if (old && old.length <= 200) db.deleteSession(sha256(old));
  const token = newToken();
  const days = sessionDays(user);
  db.createSession({
    id: sha256(token), user_id: user.id, expires_at: inDays(days),
    user_agent: req.headers['user-agent'] || '', ip: clientIp(req),
  });
  if (typed) confirmSession(sha256(token));
  const fresh = db.updateUser(user.id, { last_login_at: new Date().toISOString() }); // mit dem eben gesetzten Passwort
  return [sessionCookie(req, token, days * 86400), deviceCookie(req, fresh)];
}

let writePause = 0; // bis dahin keine Sitzungs-Vermerke mehr versuchen
/**
 * Vermerke an der Sitzung sind nebensächlich: Lassen sie sich nicht speichern (Platte voll, Datenbank gesperrt), muss der
 * Stammbaum trotzdem lesbar bleiben. Nach einem Fehler 5 Minuten Pause – sonst schriebe jede Anfrage ins Protokoll.
 * true = gespeichert.
 */
function tryWrite(fn) {
  if (Date.now() < writePause) return false;
  try { fn(); return true; } catch (e) {
    writePause = Date.now() + 5 * 60e3;
    console.error(lt('Sitzung nicht speicherbar (nächster Versuch in 5 Minuten):'), e.message);
    return false;
  }
}

/**
 * Angemeldeter Benutzer der Anfrage → { user, session, cookie? } oder null.
 * Gleitender Ablauf: höchstens stündlich wird last_seen/expires fortgeschrieben und das Cookie erneuert.
 */
export function resolveSession(db, req) {
  const token = readCookie(req);
  if (!token || token.length > 200) return null;
  const session = db.session(sha256(token));
  if (!session) return null;
  if (isExpired(session.expires_at)) { tryWrite(() => db.deleteSession(session.id)); return null; }
  const user = db.user(session.user_id);
  if (!user || user.status !== 'active') return null;
  // Leerlaufgrenze der AKTUELLEN Rolle: Eine lange unbenutzte Mitglieder-Sitzung (120 Tage) endet, sobald das Konto
  // zum Admin (30 Tage) wird – sonst bekäme ein vergessenes Gerät nach der Beförderung Admin-Rechte.
  const idle = Date.now() - Date.parse(session.last_seen_at || session.created_at || '');
  if (Number.isFinite(idle) && idle > sessionDays(user) * 86400e3) { tryWrite(() => db.deleteSession(session.id)); return null; }
  let cookie = null;
  if (Date.now() - Date.parse(session.last_seen_at || 0) > 3600e3) {
    const days = sessionDays(user);
    if (tryWrite(() => db.touchSession(session.id, inDays(days), clientIp(req)))) {
      cookie = [sessionCookie(req, token, days * 86400)];
      if (!knownDevice(req, user)) cookie.push(deviceCookie(req, user)); // Sitzung aus der Zeit vor diesem Cookie, neues Passwort
    }
  }
  return { user, session, cookie };
}

export function endSession(db, req) {
  const token = readCookie(req);
  if (token && token.length <= 200) db.deleteSession(sha256(token));
  return sessionCookie(req, '', 0);
}

// ---------- Bremse gegen Durchprobieren ----------

/**
 * Wachsende Sperre je Schlüssel (IP oder Konto): nach `free` Fehlversuchen 1 s, 2 s, 4 s … bis `max`.
 * Ohne weitere Fehlversuche verfällt der Zähler nach `window`.
 */
export class Throttle {
  constructor({ free = 3, base = 1000, max = 15 * 60e3, window = 30 * 60e3 } = {}) {
    Object.assign(this, { free, base, max, window });
    this.m = new Map();
  }
  entry(key) {
    const e = this.m.get(key);
    if (e && Date.now() - e.last > this.window && Date.now() > e.until) { this.m.delete(key); return null; }
    return e || null;
  }
  /** Verbleibende Sperrzeit in Sekunden (0 = frei). */
  wait(key) {
    const e = key && this.entry(key);
    return e ? Math.max(0, Math.ceil((e.until - Date.now()) / 1000)) : 0;
  }
  fail(key) {
    if (!key) return;
    const t = Date.now();
    const e = this.entry(key) || { fails: 0, last: t, until: 0 };
    e.fails++;
    e.last = t;
    if (e.fails > this.free) e.until = t + Math.min(this.base * 2 ** (e.fails - this.free - 1), this.max);
    this.m.set(key, e);
    // Viele wechselnde Adressen dürfen weder den Speicher füllen noch jede Anfrage durch alle Einträge schicken
    if (this.m.size > 20000 && t > (this.pruned || 0) + 60e3) { this.pruned = t; this.prune(); }
    if (this.m.size > 200000) this.m.delete(this.m.keys().next().value); // ältester Eintrag
  }
  reset(key) { this.m.delete(key); }
  prune() { for (const k of [...this.m.keys()]) this.entry(k); }
}

/** 429 mit Retry-After, wenn einer der Schlüssel gesperrt ist. */
export function throttled(pairs) {
  const wait = Math.max(0, ...pairs.map(([t, k]) => t.wait(k)));
  if (!wait) return;
  const e = wait >= 120 // Minuten erst ab 120 s – {n} ist dort immer ≥ 2, eine Einzahl „1 Minute“ kommt nicht vor
    ? httpError(429, 'Zu viele Versuche – bitte {n} Minuten warten.', { n: Math.ceil(wait / 60) })
    : httpError(429, 'Zu viele Versuche – bitte {n} s warten.', { n: wait });
  e.headers = { 'Retry-After': String(wait) };
  throw e;
}

// ---------- Anmeldelink per E-Mail (ohne Passwort) ----------

/**
 * Abstand zwischen zwei Link-Mails an dieselbe Adresse: 2, 4, 8 … Minuten, höchstens eine Stunde. Links gelten 2 Stunden und
 * werden durch eine neue Anforderung nicht ungültig: Im Postfach liegt also immer ein gültiger, auch wenn ein Fremder dauernd
 * welche anfordert, und füllen kann er es nicht. Nach dem Einlösen fängt es von vorn an.
 */
export const mailPause = () => new Throttle({ free: 0, base: 2 * 60e3, max: 60 * 60e3, window: 3 * 3600e3 });

const linkGuard = new Throttle({ free: 5, max: 60 * 60e3 }); // Anforderungen je IP – wie „Passwort vergessen“
const redeemGuard = new Throttle({ free: 10, max: 10 * 60e3 }); // ungültige Anmeldelinks je IP
const linkMails = mailPause();

/** Ziel nach der Anmeldung (#/family/<id> …): nur interne App-Routen, keine Anmelde-Links, begrenzte Länge. */
export function safeNext(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (s.length > 200 || !/^#\/[A-Za-z0-9/_\-.~%]*$/.test(s)) return '';
  if (/^#\/(invite|reset|login-link)(\/|$)/.test(s)) return '';
  return s;
}

/** Link zusammensetzen: <base>/#/login-link/<token>[?next=<ziel>] */
export const loginLinkUrl = (base, token, next = '') =>
  `${String(base).replace(/\/+$/, '')}/#/login-link/${token}${safeNext(next) ? `?next=${encodeURIComponent(safeNext(next))}` : ''}`;

/** Neuen Anmeldelink anlegen und senden. Ältere bleiben gültig, sonst könnte ein Fremder den Link des Inhabers laufend entwerten. */
async function sendLoginLink(ctx, u, { base, next, lang }) {
  const { db } = ctx;
  const token = newToken();
  db.createToken({ id: sha256(token), user_id: u.id, kind: 'login', expires_at: inHours(LOGIN_LINK_HOURS), created_by: null });
  const treeName = typeof ctx.treeName === 'function' ? ctx.treeName() : ctx.treeName;
  const m = loginLinkMail({ email: u.email, name: u.name, treeName, url: loginLinkUrl(base, token, next), hours: LOGIN_LINK_HOURS, lang });
  await (ctx.sendMail || sendMail)(m); // ctx.sendMail nur in Tests
}

/**
 * POST /api/auth/link { email, next? } → immer { ok: true } (verrät nicht, ob es das Konto gibt).
 * POST /api/auth/link/redeem { token } → Sitzung wie beim Login (Cookie), { ok: true }.
 * ctx = { req, res, method, parts, lang, db, send, readJSON, baseUrl, appUrl, mailOk, treeName, signedIn } (ohne Anmeldung).
 */
export async function loginLinkApi(ctx) {
  const { req, res, method, db } = ctx;
  const parts = ctx.parts || [];
  const i = parts.indexOf('link');
  const sub = i >= 0 ? parts[i + 1] : undefined;
  if (i < 0 || method !== 'POST' || (sub && sub !== 'redeem') || parts.length > i + 2) {
    return ctx.send(res, 404, { error: 'Unbekannter Endpunkt' });
  }
  const ip = clientNet(req);

  if (sub === 'redeem') {
    const body = await ctx.readJSON(req, 4096);
    throttled([[redeemGuard, ip]]);
    const token = body.token;
    const t = typeof token === 'string' && token.length >= 20 && token.length <= 200 ? db.token(sha256(token)) : null;
    const u = t && db.user(t.user_id);
    const ok = t && t.kind === 'login' && !t.used_at && !isExpired(t.expires_at) && u && u.status === 'active';
    if (!ok || !db.useToken(t.id)) {
      redeemGuard.fail(ip);
      throw httpError(410, 'Dieser Anmeldelink ist ungültig, abgelaufen oder wurde bereits verwendet. Bitte einen neuen anfordern.');
    }
    db.invalidateTokens(u.id, 'login'); // die übrigen Links aus dem Postfach
    linkMails.reset(u.email);
    const known = seenDevice(req, u), cookie = startSession(db, req, u);
    ctx.signedIn?.(u, 'login_link', !!known);
    return ctx.send(res, 200, { ok: true }, { 'Set-Cookie': cookie });
  }

  const body = await ctx.readJSON(req, 4096);
  throttled([[linkGuard, ip]]);
  linkGuard.fail(ip); // jede Anfrage zählt
  const email = normEmail(body.email);
  const u = email && email.length <= 254 ? db.userByEmail(email) : null;
  const mailOk = typeof ctx.mailOk === 'function' ? ctx.mailOk() : !!ctx.mailOk;
  if (u && u.status === 'active' && mailOk) {
    // Unangemeldet: nur vertrauenswürdige Adresse (APP_URL bzw. lokal) – sonst Link-Fälschung per Host-Header
    const base = ctx.baseUrl || ctx.appUrl || null;
    if (!base) console.warn(lt('Anmeldelink: APP_URL ist nicht gesetzt – kein Link verschickt (Host-Header nicht vertrauenswürdig).'));
    else if (!linkMails.wait(email)) {
      linkMails.fail(email);
      // Erst antworten, dann Token anlegen und senden: Die Antwortzeit soll nicht verraten, ob es das Konto gibt.
      const lang = mailLang(u, ctx.lang);
      const next = safeNext(body.next);
      res.once('finish', () => setImmediate(() => sendLoginLink(ctx, u, { base, next, lang }).catch(e => console.error(lt('Anmeldelink:'), e.message))));
    }
  }
  return ctx.send(res, 200, { ok: true });
}

/** Nur für Tests: Bremsen und Merker zurücksetzen. */
export function _resetLoginLinkState() {
  linkMails.m.clear();
  linkGuard.m.clear();
  redeemGuard.m.clear();
}
