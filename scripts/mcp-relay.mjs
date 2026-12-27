/**
 * Servidor MCP da própria ponte, com UMA ferramenta, só em 127.0.0.1. Cada execução do
 * claude ganha um token que morre com ela; sem token não se enxerga a ferramenta.
 */
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

const KEEPALIVE_MS = 15_000;

/** `run(ctx, args, signal)` → texto da resposta. Erro vira resposta de erro da ferramenta. */
export function makeMcpRelay({ name, tool, run }) {
  const open = new Map(); // token → ctx da execução
  let listening = null;

  async function call(ctx, args, res) {
    // Cabeçalho já: o cliente MCP desiste se a resposta não COMEÇA em 60s.
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    res.write(': ok\n\n');
    const beat = setInterval(() => res.write(': ok\n\n'), KEEPALIVE_MS);
    const abort = new AbortController();
    res.on('close', () => { if (!res.writableFinished) abort.abort(); });
    try {
      return { content: [{ type: 'text', text: await run(ctx, args, abort.signal) }] };
    } catch (e) {
      return { content: [{ type: 'text', text: e.message }], isError: true };
    } finally {
      clearInterval(beat);
    }
  }

  async function handle(req, res) {
    const ctx = open.get(String(req.headers.authorization || '').replace(/^Bearer /, ''));
    if (!ctx) { res.writeHead(401).end(); return; }
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    let body = '';
    for await (const chunk of req) body += chunk;
    const m = JSON.parse(body);
    if (m.id == null) { res.writeHead(202).end(); return; } // notificação
    const json = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, ...o })); };
    if (m.method === 'initialize') {
      json({ result: { protocolVersion: m.params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name, version: '1.0.0' } } });
    } else if (m.method === 'tools/list') json({ result: { tools: [tool] } });
    else if (m.method === 'ping') json({ result: {} });
    else if (m.method === 'tools/call' && m.params?.name === tool.name) {
      const result = await call(ctx, m.params.arguments, res);
      res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: m.id, result })}\n\n`);
    } else json({ error: { code: -32601, message: `não suportado: ${m.method}` } });
  }

  const server = createServer((req, res) => {
    handle(req, res).catch(() => { if (!res.headersSent) res.writeHead(400); res.end(); });
  });
  server.unref();
  const listen = () => (listening ??= new Promise((resolve, reject) => {
    server.once('error', (e) => { listening = null; reject(e); });
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  }));

  return {
    /** → { mcpConfig, close }. `mcpConfig` vai no --mcp-config do claude. */
    async open(ctx) {
      const port = await listen();
      const token = randomUUID();
      open.set(token, ctx);
      return {
        // alwaysLoad: adiada atrás do ToolSearch, o Haiku achava a ferramenta e não conseguia chamar.
        mcpConfig: JSON.stringify({ mcpServers: { [name]: { type: 'http', url: `http://127.0.0.1:${port}/mcp`, headers: { Authorization: `Bearer ${token}` }, alwaysLoad: true } } }),
        close: () => open.delete(token),
      };
    },
  };
}
