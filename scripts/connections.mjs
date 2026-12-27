/**
 * Apps conectados pela plataforma (cortex_connections). A credencial fica só no Mac, em
 * ~/.thribus/connections, e serve ao Claude e ao GPT: os dois falam com um servidor local
 * da ponte, que renova o acesso e confere a cada chamada se o colaborador pode usar.
 */
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { CLAUDE_DIRECTORY, parseClaudeDirectory, parseGptApps } from './apps-catalog.mjs';
import { begin, discover, finish, refresh, safeUrl } from './mcp-oauth.mjs';

const DAY_MS = 86_400_000;
const PROBE_BATCH = 12;
const RENEW_BEFORE_MS = 60_000;
const PASS_UP = ['accept', 'content-type', 'mcp-session-id', 'mcp-protocol-version', 'last-event-id'];
const PASS_DOWN = ['content-type', 'mcp-session-id', 'mcp-protocol-version'];
const KEY = /^[a-z0-9-]{1,60}$/;
/** Pedido do painel pra reler os apps da conta ChatGPT (conectar lá não avisa ninguém). */
const GPT_REFRESH = 'chatgpt';
const LOCAL_RETURN = '/voltar';

/** Conexões guardadas neste Mac, sem a credencial. */
export function listConnections(dir) {
  let files = [];
  try { files = readdirSync(dir); } catch { /* nenhuma ainda */ }
  return files.filter((f) => f.endsWith('.json') && KEY.test(f.slice(0, -5))).flatMap((f) => {
    try {
      const { name, description, category } = JSON.parse(readFileSync(join(dir, f), 'utf8'));
      return [{ key: f.slice(0, -5), name, description, category }];
    } catch { return []; }
  });
}

/** Ids dos apps que os plugins baixados pelo app do ChatGPT usam. */
export function localPluginApps(dir) {
  let plugins = [];
  try { plugins = readdirSync(dir); } catch { /* app do ChatGPT sem plugins */ }
  return [...new Set(plugins.flatMap((p) => {
    try { return Object.values(JSON.parse(readFileSync(join(dir, p, '.app.json'), 'utf8')).apps).map((a) => a.id).filter(Boolean); } catch { return []; }
  }))];
}

/** `allowed(agentId)` → chaves liberadas; `owners` = de quem é a conversa que pode usar; `gptApps()` → lista do Codex; `gptConnected()` → ids já conectados. */
export function makeConnections({ sb, dir, owners, allowed, gptApps, gptConnected, onChange = () => {}, log = console }) {
  const pending = new Map(); // chave → o que falta pra trocar o código (morre com a ponte)
  const runs = new Map(); // token da execução → colaborador
  const renewing = new Map();
  let listening = null;
  let catalogAt = 0;
  let ticking = false;

  const db = async (q) => { const { data, error } = await q; if (error) throw new Error(error.message); return data; };
  const path = (key) => join(dir, `${key}.json`);
  const load = (key) => { try { return JSON.parse(readFileSync(path(key), 'utf8')); } catch { return null; } };
  function store(key, conn) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(`${path(key)}.tmp`, JSON.stringify(conn), { mode: 0o600 });
    renameSync(`${path(key)}.tmp`, path(key));
  }
  const setRow = (key, patch) => db(sb.from('cortex_connections').update({ ...patch, updated_at: new Date().toISOString() }).eq('key', key));

  // ─── Conectar ─────────────────────────────────────────────────────────────
  async function connected(row, app, cred) {
    store(row.key, { name: app.name, description: app.description, category: app.category, url: app.server_url, cred });
    await setRow(row.key, { status: 'conectado', code: null, iss: null, error: null, auth_url: null, state: null });
    await onChange();
    log.log(`[apps] ${row.key} conectado`);
  }

  const STEPS = {
    async pedido(row, app) {
      if (row.key === GPT_REFRESH) {
        await markGpt();
        return db(sb.from('cortex_connections').delete().eq('key', row.key));
      }
      const found = await discover(app.server_url);
      await db(sb.from('cortex_apps').update({ auth: found.auth }).eq('id', app.id));
      if (found.auth === 'own_app') throw new Error('este serviço só aceita um aplicativo registrado por você no painel dele');
      if (found.auth === 'key') throw new Error('este serviço pede uma chave de acesso, não tem autorização pelo navegador');
      if (found.auth === 'open') return connected(row, app, null);
      const local = `http://127.0.0.1:${await listen()}${LOCAL_RETURN}`;
      const { url, state, pending: rest } = await begin(found, safeUrl(row.redirect_uri), local).catch(async (e) => {
        if (!e.blocked) throw e;
        await db(sb.from('cortex_apps').update({ auth: 'blocked' }).eq('id', app.id));
        throw new Error('este serviço só conecta programas de uma lista aprovada por ele, e a plataforma não está nela');
      });
      pending.set(row.key, { ...rest, state });
      await setRow(row.key, { status: 'autorizar', auth_url: url, state, error: null });
    },
    async codigo(row, app) {
      const rest = pending.get(row.key);
      pending.delete(row.key);
      if (!rest) throw new Error('a ponte reiniciou no meio da autorização, conecte de novo');
      await connected(row, app, await finish(rest, row.code, row.iss));
    },
    async desconectar(row) {
      rmSync(path(row.key), { force: true });
      await db(sb.from('cortex_tools').delete().eq('key', `mcp:${row.key}`));
      await db(sb.from('cortex_connections').delete().eq('key', row.key));
      await onChange();
      log.log(`[apps] ${row.key} desconectado`);
    },
  };

  async function tick() {
    if (ticking) return;
    ticking = true;
    try {
      const rows = await db(sb.from('cortex_connections').select('key,app_id,status,redirect_uri,code,iss').in('status', Object.keys(STEPS)).limit(20));
      await Promise.all(rows.map(async (row) => {
        try {
          const noApp = row.status === 'desconectar' || row.key === GPT_REFRESH;
          const [app] = noApp ? [{}] : await db(sb.from('cortex_apps').select('id,name,description,category,server_url').eq('id', row.app_id));
          if (!app?.server_url && !noApp) throw new Error('app fora do catálogo');
          await STEPS[row.status](row, app);
        } catch (e) {
          log.error(`[apps] ${row.key}: ${e.message}`);
          await setRow(row.key, { status: 'erro', error: e.message.slice(0, 300), code: null, auth_url: null, state: null });
        }
      }));
    } finally { ticking = false; }
  }

  // ─── Catálogo ─────────────────────────────────────────────────────────────
  async function saveApps(apps) {
    const updated_at = new Date().toISOString();
    for (let i = 0; i < apps.length; i += 500) await db(sb.from('cortex_apps').upsert(apps.slice(i, i + 500).map((a) => ({ ...a, updated_at })), { onConflict: 'id' }));
  }
  async function syncGpt() {
    const list = await gptApps();
    if (!list?.length) return;
    await saveApps(parseGptApps(list));
    await onChange();
  }
  /** Só a situação: responde em segundos, a lista inteira leva minutos. */
  async function markGpt() {
    const ids = (await gptConnected()).map((id) => `gpt:${id}`);
    const now = await db(sb.from('cortex_apps').select('id').eq('source', 'chatgpt').eq('connected', true).limit(1000));
    const gone = now.map((a) => a.id).filter((id) => !ids.includes(id));
    if (gone.length) await db(sb.from('cortex_apps').update({ connected: false }).in('id', gone));
    if (ids.length) await db(sb.from('cortex_apps').update({ connected: true }).in('id', ids));
    await onChange();
  }
  async function syncClaude() {
    const r = await fetch(CLAUDE_DIRECTORY, { signal: AbortSignal.timeout(30_000) });
    const apps = r.ok ? parseClaudeDirectory(await r.text()) : [];
    if (apps.length < 100) throw new Error(`o diretório do Claude mudou de formato (${apps.length} lidos), mantido o anterior`);
    await saveApps(apps);
    log.log(`[apps] ${apps.length} conectores do Claude no catálogo`);
  }
  async function syncCatalog() {
    if (Date.now() - catalogAt > DAY_MS) {
      catalogAt = Date.now();
      for (const run of [syncClaude, syncGpt]) await run().catch((e) => log.error('[apps] catálogo:', e.message));
    }
    // Aos poucos, dos mais usados pros menos: o painel já mostra o que dá pra conectar direto.
    const rows = await db(sb.from('cortex_apps').select('id,server_url').eq('source', 'claude').is('auth', null).order('rank').limit(PROBE_BATCH));
    await Promise.all(rows.map(async (a) => {
      const auth = await discover(a.server_url).then((d) => d.auth, () => 'key');
      await db(sb.from('cortex_apps').update({ auth }).eq('id', a.id));
    }));
  }

  // ─── Entregar aos motores ─────────────────────────────────────────────────
  async function credential(key, force) {
    const conn = load(key);
    if (!conn?.cred) return conn;
    const { cred } = conn;
    if (!force && (!cred.expiresAt || cred.expiresAt - Date.now() > RENEW_BEFORE_MS)) return conn;
    if (!cred.refreshToken) return force ? null : conn;
    if (!renewing.has(key)) {
      renewing.set(key, refresh(cred).then((next) => {
        const now = load(key);
        if (!now) return null; // desconectado enquanto renovava
        store(key, { ...now, cred: next });
        return { ...now, cred: next };
      }).finally(() => renewing.delete(key)));
    }
    return renewing.get(key);
  }
  const lost = (key) => setRow(key, { status: 'erro', error: 'o acesso expirou, conecte de novo' }).catch((e) => log.error('[apps]', e.message));

  async function forward(key, req, body, signal) {
    for (const force of [false, true]) {
      let conn;
      try { conn = await credential(key, force); } catch (e) { if (e.denied) await lost(key); throw e; }
      if (!conn) { await lost(key); throw new Error('o acesso expirou'); }
      const headers = Object.fromEntries(PASS_UP.filter((h) => req.headers[h]).map((h) => [h, req.headers[h]]));
      if (conn.cred) headers.authorization = `Bearer ${conn.cred.accessToken}`;
      const r = await fetch(safeUrl(conn.url), { method: req.method, headers, body: body.length ? body : undefined, signal, redirect: 'error' });
      if (r.status !== 401 || !conn.cred) return r;
      await r.body?.cancel();
    }
    await lost(key);
    throw new Error('o serviço recusou o acesso');
  }

  /** Volta da autorização pelo próprio Mac: o `state` sorteado pela ponte é o que vale. */
  async function localReturn(url, res) {
    const state = url.searchParams.get('state');
    const key = [...pending].find(([, p]) => state && p.state === state)?.[0];
    const say = (text) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(`<!doctype html><title>Thribus Platform</title><p style="font:15px system-ui;padding:32px">${text}</p>`); };
    if (!key) return say('Este pedido de conexão venceu. Volte à plataforma e conecte de novo.');
    const code = url.searchParams.get('code');
    await setRow(key, code ? { status: 'codigo', code, iss: url.searchParams.get('iss'), state: null, auth_url: null } : { status: 'erro', error: 'autorização cancelada', state: null, auth_url: null });
    return say(code ? 'Autorizado. Pode fechar esta aba e voltar à plataforma.' : 'Não conectou: a autorização foi cancelada.');
  }

  async function handle(req, res) {
    const at = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'GET' && at.pathname === LOCAL_RETURN) return localReturn(at, res);
    const run = runs.get(String(req.headers.authorization || '').replace(/^Bearer /, ''));
    const key = req.url.match(/^\/([a-z0-9-]{1,60})$/)?.[1];
    if (!run || !key) { res.writeHead(401).end(); return; }
    // Conferido a cada chamada: desligar no painel vale até pra quem já está trabalhando.
    if (!(await allowed(run.agentId)).has(key)) { res.writeHead(403).end(); return; }
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const abort = new AbortController();
    res.on('close', () => { if (!res.writableFinished) abort.abort(); });
    const r = await forward(key, req, Buffer.concat(chunks), abort.signal);
    res.writeHead(r.status, Object.fromEntries(PASS_DOWN.filter((h) => r.headers.get(h)).map((h) => [h, r.headers.get(h)])));
    if (r.body) await pipeline(Readable.fromWeb(r.body), res); else res.end();
  }
  const server = createServer((req, res) => {
    handle(req, res).catch(() => { if (!res.headersSent) res.writeHead(502); res.end(); });
  });
  server.unref();
  const listen = () => (listening ??= new Promise((resolve, reject) => {
    server.once('error', (e) => { listening = null; reject(e); });
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  }));

  /** Conexões desta execução: { claude: --mcp-config, codex: mcp_servers, close }, ou null. */
  async function open({ agentId, userId }) {
    if (!agentId || !owners.has(userId)) return null;
    const can = await allowed(agentId);
    const keys = listConnections(dir).map((c) => c.key).filter((k) => can.has(k));
    if (!keys.length) return null;
    const port = await listen();
    const token = randomUUID();
    runs.set(token, { agentId });
    const headers = { Authorization: `Bearer ${token}` };
    const url = (k) => `http://127.0.0.1:${port}/${k}`;
    return {
      claude: JSON.stringify({ mcpServers: Object.fromEntries(keys.map((k) => [k, { type: 'http', url: url(k), headers }])) }),
      codex: Object.fromEntries(keys.map((k) => [k, { url: url(k), http_headers: headers, default_tools_approval_mode: 'approve' }])),
      close: () => runs.delete(token),
    };
  }

  return { tick, syncCatalog, syncGpt, open };
}
