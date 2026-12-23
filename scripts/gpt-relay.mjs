/**
 * O Claude passa uma tarefa pro GPT no meio do próprio turno.
 *
 * A ponte sobe um servidor MCP só em 127.0.0.1 e dá a cada execução do claude um token que
 * morre com ela. É a ponte (e não o claude) que roda o Codex: ela tem a fila de 1 turno por
 * vez que o login do ChatGPT exige e sabe de quem é a conversa. Execução sem token não
 * enxerga a ferramenta.
 */
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

const TOOL = {
  name: 'pedir',
  description:
    'Passa uma tarefa pro GPT e espera a resposta. Use pra GERAR ou EDITAR IMAGEM (post, banner, criativo, ' +
    'ilustração, foto) e quando uma segunda opinião de outro modelo ajudar. Ele lê a pasta de trabalho, mas não ' +
    'edita nada, não tem rede nem acesso a banco e servidores, e não vê esta conversa: escreva um pedido completo.',
  inputSchema: {
    type: 'object',
    properties: {
      tarefa: {
        type: 'string',
        description: 'Pedido autossuficiente. Imagem: diga o que mostrar, formato (quadrado, retrato 4:5, paisagem 16:9), estilo, cores em hex e o texto exato, se houver. Uma imagem por pedido.',
      },
      imagens: { type: 'array', items: { type: 'string' }, description: 'Caminhos locais de imagens de referência ou pra editar.' },
    },
    required: ['tarefa'],
  },
};
/** Nome da ferramenta como o claude a vê. */
export const GPT_TOOL = `mcp__gpt__${TOOL.name}`;
const KEEPALIVE_MS = 15_000;

/** `ask(ctx, { task, images }, signal)` → texto da resposta. */
export function makeGptRelay({ ask }) {
  const open = new Map(); // token → ctx da execução
  let listening = null;

  async function call(ctx, args, res) {
    // Cabeçalho já: o cliente MCP desiste se a resposta não COMEÇA em 60s, e imagem demora.
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    res.write(': ok\n\n');
    const beat = setInterval(() => res.write(': ok\n\n'), KEEPALIVE_MS);
    const abort = new AbortController();
    res.on('close', () => { if (!res.writableFinished) abort.abort(); });
    try {
      const task = typeof args?.tarefa === 'string' ? args.tarefa.trim() : '';
      if (!task) throw new Error('faltou a tarefa');
      const images = Array.isArray(args.imagens) ? args.imagens.map(String) : [];
      return { content: [{ type: 'text', text: await ask(ctx, { task, images }, abort.signal) }] };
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
      json({ result: { protocolVersion: m.params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'gpt', version: '1.0.0' } } });
    } else if (m.method === 'tools/list') json({ result: { tools: [TOOL] } });
    else if (m.method === 'ping') json({ result: {} });
    else if (m.method === 'tools/call' && m.params?.name === TOOL.name) {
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
        mcpConfig: JSON.stringify({ mcpServers: { gpt: { type: 'http', url: `http://127.0.0.1:${port}/mcp`, headers: { Authorization: `Bearer ${token}` }, alwaysLoad: true } } }),
        close: () => open.delete(token),
      };
    },
  };
}
