// Testserver: eigener Datenordner, freier Port, kein Mailversand, keine Nachtsicherung.
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.once('error', no); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });

export async function startServer(dataDir, { port, env = {}, root = ROOT } = {}) {
  port ||= await freePort();
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(FT_|SMTP_|MAIL_|APP_URL|TZ$)/.test(k)));
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.mjs'], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...base, HOST: '127.0.0.1', PORT: String(port), FT_DATA: dataDir, FT_BACKUPS: '0', FT_DIGEST: '0', FT_TEST_HOOKS: '1', ...env },
  });
  let log = '';
  child.stdout.on('data', d => { log += d; }); child.stderr.on('data', d => { log += d; });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 300; i++) { // die Demo zeichnet beim ersten Start ihre Bilder, das dauert auf langsamen Rechnern
    if (child.exitCode != null) throw new Error(`Server beendet (${child.exitCode}):\n${log}`);
    try { if ((await fetch(`${url}/api/health`)).ok) break; } catch { /* noch nicht bereit */ }
    await new Promise(r => setTimeout(r, 100));
    if (i === 299) { child.kill('SIGKILL'); throw new Error(`Server antwortet nicht:\n${log}`); } // sonst endet der Testlauf nie
  }
  return { url, port, child, log: () => log, stop: () => new Promise(r => { if (child.exitCode != null) return r(); child.once('exit', r); child.kill('SIGTERM'); }) };
}

/** Kleiner API-Client mit Sitzungs-Cookie */
export function client(url) {
  let cookie = '';
  const call = async (method, p, body, headers = {}) => {
    const r = await fetch(url + p, { method, redirect: 'manual', headers: { 'X-FT': '1', 'Accept-Language': 'de', ...(cookie ? { Cookie: cookie } : {}), ...(body !== undefined && !Buffer.isBuffer(body) ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body) });
    for (const c of r.headers.getSetCookie()) { const [kv] = c.split(';'); if (kv.startsWith('ft_session=')) cookie = kv; }
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch { /* kein JSON */ }
    return { status: r.status, headers: r.headers, text, json };
  };
  return { get: (p, h) => call('GET', p, undefined, h), post: (p, b = {}, h) => call('POST', p, b, h), put: (p, b, h) => call('PUT', p, b, h), del: (p, h) => call('DELETE', p, undefined, h), call, cookie: () => cookie,
    login: async (email, password) => { const r = await call('POST', '/api/auth/login', { email, password }); if (r.status !== 200) throw new Error(`Login ${email}: ${r.status} ${r.text}`); return r; } };
}
