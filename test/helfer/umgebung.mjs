// Gemeinsame Testumgebung: Demodaten in einem Wegwerf-Ordner, laufender Server, angemeldete Clients.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { seed, DEMO } from './seed.mjs';
import { startServer, client } from './server.mjs';

export { DEMO };
export async function umgebung({ persons = 900, env = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-test-'));
  const info = await seed(dir, { persons });
  let srv = await startServer(dir, { env });
  const clients = {};
  return {
    dir, info,
    get url() { return srv.url; }, get log() { return srv.log(); }, get child() { return srv.child; },
    async als(rolle) { if (!clients[rolle]) { const c = client(srv.url); await c.login(DEMO[rolle], DEMO.password); clients[rolle] = c; } return clients[rolle]; },
    gast: () => client(srv.url),
    async neustart() { await srv.stop(); for (const k of Object.keys(clients)) delete clients[k]; srv = await startServer(dir, { env }); },
    async stopServer() { await srv.stop(); },
    async ende() { await srv.stop(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}
/** Mengen je Entität aus GET /api/tree bzw. JSON-Export */
export const mengen = t => Object.fromEntries(['persons', 'families', 'children', 'events', 'places', 'names', 'media', 'media_links', 'sources', 'citations', 'todos', 'labels'].map(k => [k, (t[k] || []).length]));
/** Mails aus dem Datei-Versand (MAIL_TRANSPORT=file): [{ betreff, an, text }] – entschlüsselt, älteste zuerst */
export function mails(d) {
  const o = path.join(d, 'outbox');
  if (!fs.existsSync(o)) return [];
  return fs.readdirSync(o).filter(f => f.endsWith('.eml')).sort().map(f => {
    const [kopf, ...rest] = fs.readFileSync(path.join(o, f), 'utf8').split('\r\n\r\n');
    const wort = s => s.replace(/\r\n /g, '').replace(/=\?UTF-8\?B\?([^?]*)\?=/g, (_, b) => Buffer.from(b, 'base64').toString('utf8'));
    const text = Buffer.from(rest.join('\n\n').replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');
    const zeile = name => wort(new RegExp(`^${name}: ([\\s\\S]*?)\\r\\n(?! )`, 'm').exec(kopf)[1]);
    return { betreff: zeile('Subject'), an: zeile('To'), text };
  });
}
