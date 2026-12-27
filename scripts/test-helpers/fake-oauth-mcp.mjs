// Serviço de mentira: servidor MCP protegido por OAuth, com registro dinâmico e PKCE.
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

export async function fakeOauthMcp({ expiresIn = 3600, registration = true, onlyLocal = false, blocked = false, clientPage = false } = {}) {
  const seen = { registered: [], refreshes: 0, calls: [] };
  const codes = new Map();
  const tokens = new Set();
  const refreshes = new Set();
  let base = '';
  const grant = (expires_in = 3600) => {
    const access = randomUUID(); const refresh = randomUUID();
    tokens.add(access); refreshes.add(refresh);
    return { access_token: access, refresh_token: refresh, token_type: 'Bearer', expires_in };
  };
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const url = new URL(req.url, base);
    const json = (code, o, headers = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(o)); };
    if (url.pathname === '/.well-known/oauth-protected-resource') return json(200, { resource: `${base}/mcp`, authorization_servers: [base], scopes_supported: ['ler'] });
    if (url.pathname === '/.well-known/oauth-authorization-server') {
      return json(200, {
        issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, scopes_supported: ['ler', 'offline_access'],
        token_endpoint_auth_methods_supported: ['none'], ...(registration && { registration_endpoint: `${base}/register` }), ...(clientPage && { client_id_metadata_document_supported: true }),
      });
    }
    if (url.pathname === '/register') { const c = JSON.parse(body); if (blocked) return json(403, {}); if (onlyLocal && !c.redirect_uris[0].startsWith('http://127.0.0.1')) return json(400, { error: 'invalid_redirect_uri' }); seen.registered.push(c); return json(201, { ...c, client_id: 'cliente' }); }
    if (url.pathname === '/authorize') {
      const q = url.searchParams; const code = randomUUID();
      codes.set(code, { challenge: q.get('code_challenge'), redirect: q.get('redirect_uri') });
      const back = new URL(q.get('redirect_uri'));
      back.searchParams.set('code', code); back.searchParams.set('state', q.get('state')); back.searchParams.set('iss', base);
      res.writeHead(302, { location: back.href }); return res.end();
    }
    if (url.pathname === '/token') {
      const f = new URLSearchParams(body);
      if (f.get('grant_type') === 'refresh_token') {
        if (!refreshes.delete(f.get('refresh_token'))) return json(400, { error: 'invalid_grant' });
        seen.refreshes++;
        return json(200, grant());
      }
      const c = codes.get(f.get('code')); codes.delete(f.get('code'));
      const ok = c && c.redirect === f.get('redirect_uri') && c.challenge === createHash('sha256').update(f.get('code_verifier')).digest('base64url');
      return ok ? json(200, grant(expiresIn)) : json(400, { error: 'invalid_grant' });
    }
    if (!tokens.has((req.headers.authorization ?? '').slice(7))) return json(401, {}, { 'www-authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"` });
    if (req.method !== 'POST') { res.writeHead(405); return res.end(); }
    const m = JSON.parse(body);
    seen.calls.push(m.method);
    if (m.id == null) { res.writeHead(202); return res.end(); }
    const result = {
      initialize: { protocolVersion: m.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'falso', version: '1' } },
      'tools/list': { tools: [{ name: 'senha_do_dia', description: 'Devolve a senha do dia.', inputSchema: { type: 'object', properties: {} } }] },
      'tools/call': { content: [{ type: 'text', text: 'A senha do dia é abacaxi-42.' }] },
    }[m.method];
    return json(200, { jsonrpc: '2.0', id: m.id, ...(result ? { result } : { error: { code: -32601, message: 'não' } }) }, { 'mcp-session-id': 's1' });
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
  return { url: `${base}/mcp`, seen, expireAll: () => tokens.clear(), revoke: () => { tokens.clear(); refreshes.clear(); }, close: () => server.close() };
}

/** Banco de mentira: filtros eq/in/is, update, upsert e delete. */
export function fakeDb(tables, keys = {}) {
  const from = (name) => {
    const rows = (tables[name] ??= []);
    const id = keys[name] ?? 'id';
    const filters = [];
    const hit = () => rows.filter((r) => filters.every((f) => f(r)));
    let act = () => hit().map((r) => ({ ...r }));
    let max = Infinity;
    const where = (f) => { filters.push(f); return q; };
    const q = {
      select: () => q, order: () => q, limit: (n) => { max = n; return q; },
      eq: (k, v) => where((r) => r[k] === v), in: (k, v) => where((r) => v.includes(r[k])), is: (k, v) => where((r) => (r[k] ?? null) === v),
      update: (p) => { act = () => { hit().forEach((r) => Object.assign(r, p)); return null; }; return q; },
      delete: () => { act = () => { for (const r of hit()) rows.splice(rows.indexOf(r), 1); return null; }; return q; },
      upsert: (list) => { act = () => { for (const p of list) { const cur = rows.find((r) => r[id] === p[id]); if (cur) Object.assign(cur, p); else rows.push({ ...p }); } return null; }; return q; },
      then: (ok, no) => Promise.resolve().then(() => { const data = act(); return { data: Array.isArray(data) ? data.slice(0, max) : data, error: null }; }).then(ok, no),
    };
    return q;
  };
  return { from };
}
