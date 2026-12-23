import { describe, expect, it } from 'vitest';
import { makeGptRelay } from './gpt-relay.mjs';

const client = (mcpConfig) => {
  const { url, headers } = JSON.parse(mcpConfig).mcpServers.gpt;
  return (method, params, { id = 1, signal, auth = headers.Authorization } = {}) =>
    fetch(url, { method: 'POST', signal, headers: { 'content-type': 'application/json', authorization: auth }, body: JSON.stringify({ jsonrpc: '2.0', id: id ?? undefined, method, params }) });
};
const sse = async (res) => JSON.parse(/^data: (.*)$/m.exec(await res.text())[1]);
const call = (rpc, args, o) => rpc('tools/call', { name: 'pedir', arguments: args }, o);

describe('gpt-relay', () => {
  it('fala MCP: inicia, lista e chama com o contexto da execução', async () => {
    const seen = [];
    const relay = makeGptRelay({ ask: async (ctx, req) => { seen.push([ctx.id, req]); return 'feito'; } });
    const run = await relay.open({ id: 'turno-1' });
    expect(JSON.parse(run.mcpConfig).mcpServers.gpt.alwaysLoad).toBe(true);
    const rpc = client(run.mcpConfig);
    expect((await (await rpc('initialize', { protocolVersion: '2025-06-18' })).json()).result.capabilities).toEqual({ tools: {} });
    expect((await rpc('notifications/initialized', {}, { id: null })).status).toBe(202);
    expect((await (await rpc('tools/list')).json()).result.tools.map((t) => t.name)).toEqual(['pedir']);
    expect((await sse(await call(rpc, { tarefa: ' uma folha ', imagens: ['/a.png'] }))).result).toEqual({ content: [{ type: 'text', text: 'feito' }] });
    expect(seen).toEqual([['turno-1', { task: 'uma folha', images: ['/a.png'] }]]);
  });
  it('erro vira resposta de erro da ferramenta, não queda', async () => {
    const relay = makeGptRelay({ ask: async () => { throw new Error('sem limite'); } });
    const rpc = client((await relay.open({})).mcpConfig);
    expect((await sse(await call(rpc, { tarefa: 'x' }))).result).toEqual({ content: [{ type: 'text', text: 'sem limite' }], isError: true });
    expect((await sse(await call(rpc, {}))).result.isError).toBe(true);
  });
  it('token de outra execução, inválido ou já encerrado não entra', async () => {
    const relay = makeGptRelay({ ask: async () => 'x' });
    const run = await relay.open({});
    const rpc = client(run.mcpConfig);
    expect((await rpc('tools/list', {}, { auth: 'Bearer chute' })).status).toBe(401);
    run.close();
    expect((await rpc('tools/list')).status).toBe(401);
  });
  it('fim normal não conta como desistência', async () => {
    let signal;
    const relay = makeGptRelay({ ask: async (_, __, s) => { signal = s; return 'ok'; } });
    await sse(await call(client((await relay.open({})).mcpConfig), { tarefa: 'x' }));
    await new Promise((r) => setTimeout(r, 50));
    expect(signal.aborted).toBe(false);
  });
  it('responde o cabeçalho na hora e avisa quando o claude some', async () => {
    let aborted = false;
    const relay = makeGptRelay({ ask: (_, __, signal) => new Promise((ok) => signal.addEventListener('abort', () => { aborted = true; ok(''); })) });
    const rpc = client((await relay.open({})).mcpConfig);
    const ctl = new AbortController();
    const res = await call(rpc, { tarefa: 'demorada' }, { signal: ctl.signal });
    expect(res.status).toBe(200);
    ctl.abort();
    await expect.poll(() => aborted).toBe(true);
  });
});
