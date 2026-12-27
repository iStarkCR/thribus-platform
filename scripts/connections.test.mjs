import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseClaudeDirectory, parseGptApps } from './apps-catalog.mjs';
import { makeConnections } from './connections.mjs';
import { safeUrl } from './mcp-oauth.mjs';
import { fakeDb, fakeOauthMcp } from './test-helpers/fake-oauth-mcp.mjs';

const BACK = 'https://painel.exemplo/conectar';
let service; let db; let dir; let can; let errors; let conn;
const row = () => db.cortex_connections.find((r) => r.key === 'falso');
const ask = (extra) => db.cortex_connections.push({ key: 'falso', app_id: 'claude:falso', name: 'Falso', status: 'pedido', redirect_uri: BACK, ...extra });
const make = () => makeConnections({
  sb: fakeDb(db, { cortex_connections: 'key' }), dir, owners: new Set(['charles']), allowed: async () => can, gptApps: async () => [], gptConnected: async () => ['novo'],
  log: { log() {}, error: (m) => errors.push(m) },
});
async function start(opts) {
  service = await fakeOauthMcp(opts);
  db = { cortex_connections: [], cortex_tools: [{ key: 'mcp:falso' }], cortex_apps: [{ id: 'claude:falso', name: 'Falso', description: 'Teste', category: 'Outras', server_url: service.url }] };
}
/** O que o navegador e a página de volta fazem. */
async function authorize() {
  const r = await fetch(row().auth_url, { redirect: 'manual' });
  const q = new URL(r.headers.get('location')).searchParams;
  expect(q.get('state')).toBe(row().state);
  Object.assign(row(), { status: 'codigo', code: q.get('code'), iss: q.get('iss') });
}
async function connect() { ask(); await conn.tick(); await authorize(); await conn.tick(); }
async function rpc(run, method) {
  const { url, headers } = JSON.parse(run.claude).mcpServers.falso;
  const r = await fetch(url, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: {} }) });
  return { status: r.status, body: r.ok ? await r.json() : null };
}

beforeEach(async () => { errors = []; can = new Set(['falso']); dir = join(mkdtempSync(join(tmpdir(), 'conn-')), 'c'); await start(); conn = make(); });
afterEach(() => service.close());

describe('conectar', () => {
  it('autoriza, guarda a credencial só no Mac e entrega aos dois motores', async () => {
    await connect();
    expect(errors).toEqual([]);
    expect(row()).toMatchObject({ status: 'conectado', code: null, auth_url: null, state: null });
    expect(service.seen.registered[0]).toMatchObject({ client_name: 'Thribus Platform', redirect_uris: [BACK] });
    const file = join(dir, 'falso.json');
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const { cred } = JSON.parse(readFileSync(file, 'utf8'));
    expect(JSON.stringify(db)).not.toContain(cred.accessToken);

    const run = await conn.open({ agentId: 'a', userId: 'charles' });
    expect(run.claude + JSON.stringify(run.codex)).not.toContain(cred.accessToken);
    expect((await rpc(run, 'tools/call')).body.result.content[0].text).toContain('abacaxi');
    run.close();
    expect((await rpc(run, 'tools/call')).status).toBe(401);
  });
  it('serviço sem registro automático avisa que exige app próprio', async () => {
    service.close(); await start({ registration: false }); conn = make();
    ask(); await conn.tick();
    expect(row()).toMatchObject({ status: 'erro', error: expect.stringContaining('aplicativo registrado') });
    expect(db.cortex_apps[0].auth).toBe('own_app');
  });
  it('serviço que só aceita voltar pelo computador conecta pelo endereço local', async () => {
    service.close(); await start({ onlyLocal: true }); conn = make();
    ask(); await conn.tick();
    const page = await fetch(row().auth_url); // segue até a ponte, como o navegador
    expect(await page.text()).toContain('Autorizado');
    await conn.tick();
    expect(row().status).toBe('conectado');
    expect(await (await fetch(`${new URL(service.seen.registered[0].redirect_uris[0]).origin}/voltar?state=x&code=y`)).text()).toContain('venceu');
  });
  it('serviço com lista de aprovados fica marcado, sem botão que nunca funciona', async () => {
    service.close(); await start({ blocked: true }); conn = make();
    ask(); await conn.tick();
    expect(row()).toMatchObject({ status: 'erro', error: expect.stringContaining('lista aprovada') });
    expect(db.cortex_apps[0].auth).toBe('blocked');
  });
  it('sem registro, a plataforma se identifica pela página pública', async () => {
    service.close(); await start({ registration: false, clientPage: true }); conn = make();
    const page = JSON.parse(readFileSync('public/oauth-client.json', 'utf8'));
    ask({ redirect_uri: page.redirect_uris[0] }); await conn.tick();
    expect(new URL(row().auth_url).searchParams.get('client_id')).toBe(page.client_id);
    await authorize(); await conn.tick();
    expect(row().status).toBe('conectado');
  });
  it('resposta de outro serviço é recusada', async () => {
    ask(); await conn.tick(); await authorize();
    row().iss = 'https://impostor.exemplo';
    await conn.tick();
    expect(row()).toMatchObject({ status: 'erro', error: expect.stringContaining('outro serviço') });
    expect(existsSync(join(dir, 'falso.json'))).toBe(false);
  });
  it('desconectar apaga a credencial e tira das ferramentas', async () => {
    await connect();
    row().status = 'desconectar'; await conn.tick();
    expect([existsSync(join(dir, 'falso.json')), db.cortex_connections, db.cortex_tools]).toEqual([false, [], []]);
  });
});

describe('usar', () => {
  it('outra conta e colaborador sem acesso não recebem; tirar o acesso vale no meio da execução', async () => {
    await connect();
    expect(await conn.open({ agentId: 'a', userId: 'outra-pessoa' })).toBeNull();
    const run = await conn.open({ agentId: 'a', userId: 'charles' });
    can = new Set();
    expect((await rpc(run, 'tools/list')).status).toBe(403);
    expect(await conn.open({ agentId: 'a', userId: 'charles' })).toBeNull();
  });
  it('acesso vencido se renova uma vez só, mesmo com chamadas juntas', async () => {
    service.close(); await start({ expiresIn: 1 }); conn = make(); await connect();
    const run = await conn.open({ agentId: 'a', userId: 'charles' });
    const all = await Promise.all([1, 2, 3].map(() => rpc(run, 'tools/list')));
    expect(all.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(service.seen.refreshes).toBe(1);
  });
  it('acesso revogado lá no serviço pede pra conectar de novo', async () => {
    await connect();
    const run = await conn.open({ agentId: 'a', userId: 'charles' });
    service.expireAll();
    expect((await rpc(run, 'tools/list')).status).toBe(200);
    service.revoke();
    expect((await rpc(run, 'tools/list')).status).toBe(502);
    expect(row()).toMatchObject({ status: 'erro', error: expect.stringContaining('conecte de novo') });
  });
});

describe('catálogo', () => {
  it('lê o diretório do Claude e ignora o que não é remoto ou não é https', () => {
    const item = (o) => `{"_id":"1","title":"X","oneLiner":"diz \\"oi\\" {","type":"remote","categories":["topic-designs-media"],${o}}`;
    const chunk = [item('"slug":"canva-connector","serverUrl":"https://mcp.canva.com/mcp"'), item('"slug":"gpt","serverUrl":"https://x.com"'), item('"slug":"ruim","serverUrl":"http://x.com"')].join(',');
    const apps = parseClaudeDirectory(`<script>self.__next_f.push([1,${JSON.stringify(chunk)}])</script>`);
    expect(apps.map((a) => [a.id, a.conn_key, a.category])).toEqual([['claude:canva-connector', 'canva', 'Imagem, vídeo e design'], ['claude:gpt', 'gpt-app', 'Imagem, vídeo e design']]);
  });
  it('app do ChatGPT leva o link de conexão e a situação', () => {
    expect(parseGptApps([{ id: 'c1', name: 'Gmail', installUrl: 'https://chatgpt.com/apps/gmail/c1', isAccessible: true, distributionChannel: 'DEFAULT_OAI_CATALOG' }, { id: 'c2', name: 'Sem link' }]))
      .toMatchObject([{ id: 'gpt:c1', auth: 'chatgpt', connected: true, link_url: 'https://chatgpt.com/apps/gmail/c1', rank: 0 }]);
  });
  it('conectar no ChatGPT aparece no painel, e o que saiu de lá some', async () => {
    db.cortex_apps.push({ id: 'gpt:novo', source: 'chatgpt', connected: false }, { id: 'gpt:velho', source: 'chatgpt', connected: true });
    db.cortex_connections.push({ key: 'chatgpt', status: 'pedido' });
    await conn.tick();
    expect(db.cortex_apps.slice(1).map((a) => a.connected)).toEqual([true, false]);
    expect(db.cortex_connections).toEqual([]);
  });
  it('plugin conhecido vem na frente e entre os oficiais', () => {
    const link = 'https://chatgpt.com/apps/x';
    const apps = parseGptApps([{ id: 'a', name: 'Aleatório', installUrl: link }, { id: 'b', name: 'Oficial', installUrl: link, distributionChannel: 'DEFAULT_OAI_CATALOG' }, { id: 'c', name: 'Figma', installUrl: link, plugin: true }]);
    expect(apps.map((a) => [a.name, a.rank])).toEqual([['Figma', 0], ['Oficial', 2], ['Aleatório', 10_000]]);
  });
  it('app repetido na lista do ChatGPT entra uma vez só', () => {
    const app = { id: 'c1', name: 'Gmail', installUrl: 'https://chatgpt.com/apps/gmail/c1' };
    expect(parseGptApps([app, { ...app }])).toHaveLength(1);
  });
  it('endereço inseguro não passa', () => {
    for (const u of ['http://x.com', 'javascript:alert(1)', 'file:///etc/passwd']) expect(() => safeUrl(u)).toThrow();
  });
});
