// Kleines KI-Programm für Tests: spricht MCP über Streamable HTTP wie die echten, in der aktuellen Fassung (jede Anfrage für sich) oder
// in einer älteren (mit „initialize“). Gelesen an der Quelle: modelcontextprotocol.io/specification, Fassungen 2026-07-28 und 2025-11-25.
export const MODERN = '2026-07-28', LEGACY = '2025-11-25';
const META = 'io.modelcontextprotocol/';

export function mcp(url, key, { version = MODERN, headers = {} } = {}) {
  let id = 0, agreed = version === MODERN ? MODERN : null;
  const ich = { name: 'test-programm', version: '1.0.0' };
  /** Eine Anfrage ohne jede Nachhilfe → { status, headers, text, json } */
  const post = async (body, extra = {}) => {
    const r = await fetch(`${url}/mcp`, {
      method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(key ? { Authorization: `Bearer ${key}` } : {}), ...headers, ...extra },
    });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* leer oder kein JSON */ }
    return { status: r.status, headers: r.headers, text, json };
  };
  const ask = (method, params = {}, extra = {}) => {
    const modern = version === MODERN;
    if (modern) params = { ...params, _meta: { [`${META}protocolVersion`]: MODERN, [`${META}clientInfo`]: ich, [`${META}clientCapabilities`]: {} } };
    return post({ jsonrpc: '2.0', id: ++id, method, params }, {
      ...(modern ? { 'Mcp-Method': method, ...(method === 'tools/call' ? { 'Mcp-Name': params.name } : {}) } : {}), ...(agreed ? { 'MCP-Protocol-Version': agreed } : {}), ...extra,
    });
  };
  return {
    post, ask,
    /** Verbinden: Ergebnis von server/discover bzw. initialize */
    async connect() {
      if (version === MODERN) return (await ask('server/discover')).json.result;
      const r = (await ask('initialize', { protocolVersion: version, capabilities: {}, clientInfo: ich })).json.result;
      agreed = r.protocolVersion;
      await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, { 'MCP-Protocol-Version': agreed });
      return r;
    },
    tools: async () => (await ask('tools/list')).json.result.tools,
    /** Werkzeug aufrufen → { ok, out (Antwort als Objekt), text } */
    async call(name, args = {}) {
      const r = await ask('tools/call', { name, arguments: args });
      if (!r.json?.result) return { ok: false, status: r.status, text: r.json?.error?.message ?? r.text, out: null };
      const { content, isError } = r.json.result, text = content[0].text;
      return { ok: !isError, status: r.status, text, out: isError ? null : JSON.parse(text) };
    },
  };
}
