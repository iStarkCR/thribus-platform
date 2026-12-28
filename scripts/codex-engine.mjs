/**
 * Motor GPT da ponte — roda o Codex com o login do plano ChatGPT (sem API key).
 *
 * `runCodex()` devolve o MESMO contrato do runClaude da ponte
 * ({ text, usage, sessionId, contextTokens, usedTools }) e aceita os mesmos callbacks
 * (onText, onEvent, onSession, onSpawn), então streaming, passos, Parar e memória
 * funcionam igual nos dois motores.
 *
 * Um processo `codex app-server` por turno (sobe em ~100ms): mantém o ciclo de vida
 * do claude (killTree, timeout, shutdown limpo) sem um servidor longo pra vigiar.
 *
 * Isolamento: o GPT só enxerga a pasta da conversa + ferramentas do sistema. Nada de
 * ~/.thribus, ~/.ssh, ~/.claude, .env, nem rede no shell (ver permissionConfig). O
 * processo também não herda o ambiente da ponte (service role, tokens).
 *
 * Login: CODEX_HOME próprio (~/.thribus/codex), separado do app do ChatGPT — a OpenAI
 * pede 1 auth.json por fluxo e nunca em paralelo; por isso a ponte roda 1 turno GPT
 * por vez.
 */

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const APP_BIN = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex';
const TMP_DIR = '/private/tmp/thribus-gpt';
const HANDSHAKE_MS = 30_000;

export const codexBin = () => process.env.BRIDGE_CODEX_BIN || APP_BIN;
export const codexHome = () => process.env.BRIDGE_CODEX_HOME || join(homedir(), '.thribus/codex');
export const isGptModel = (m) => /^gpt-/.test(String(m || ''));
export const loginCommand = () => `mkdir -p "${codexHome()}" && CODEX_HOME="${codexHome()}" "${codexBin()}" login`;

const fail = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra });

/** null = pronto pra uso; senão o motivo (vai pro chat). */
export function codexUnavailable() {
  if (!existsSync(codexBin())) return 'o app do ChatGPT não está instalado neste Mac';
  if (!existsSync(join(codexHome(), 'auth.json'))) return 'falta o login do ChatGPT na ponte';
  return null;
}

// Allowlist: o ambiente da ponte tem service role, senha da memória e token do Claude.
export function codexEnv(base = process.env) {
  const env = {};
  for (const k of ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL']) if (base[k]) env[k] = base[k];
  env.CODEX_HOME = codexHome();
  env.TMPDIR = TMP_DIR;
  env.GIT_CONFIG_GLOBAL = '/dev/null'; // ~/.gitconfig fica fora do sandbox e o git abortaria
  return env;
}

export function permissionConfig(readPaths = [], readOnly = false, skills = []) {
  const filesystem = {
    ':minimal': 'read',
    '/opt/homebrew': 'read',
    '/Library/Developer/CommandLineTools': 'read',
    '/private/tmp': 'deny', // :minimal libera /tmp inteiro (scratch de outras sessões)
    [TMP_DIR]: 'write',
    glob_scan_max_depth: 6,
    ':workspace_roots': {
      '.': readOnly ? 'read' : 'write',
      '**/.env': 'deny',
      '**/.env.*': 'deny',
      '**/*.pem': 'deny',
      '**/*.p8': 'deny',
      '**/credentials.local.md': 'deny',
    },
  };
  for (const p of readPaths) filesystem[p] = 'read';
  return {
    default_permissions: 'thribus',
    permissions: { thribus: { filesystem, network: { enabled: false } } },
    project_doc_fallback_filenames: ['CLAUDE.md'],
    skills: { config: skills }, // liga/desliga por skill só nesta execução
  };
}

// 'ultra' no GPT aciona vários agentes e queima a cota do Plus.
export const codexEffort = (e) => (e === 'ultra' ? 'max' : e || 'medium');

const clip = (s, n) => String(s ?? '').slice(0, n);
const oneLine = (s) => clip(String(s ?? '').replace(/\s+/g, ' ').trim(), 160);
const unwrapShell = (cmd) => {
  const c = String(cmd ?? '').replace(/^\/bin\/(?:zsh|bash|sh) -l?c /, '');
  const m = /^(['"])([\s\S]*)\1$/.exec(c);
  return m ? m[2] : c;
};

/** Item do Codex → passo do painel (mesmos rótulos do Claude), ou null se não é ferramenta. */
export function toolStep(item) {
  switch (item?.type) {
    case 'commandExecution': {
      const cmd = unwrapShell(item.command);
      return { label: 'Bash', detail: oneLine(cmd), input: clip(cmd, 4000) };
    }
    case 'fileChange': {
      const files = (item.changes || []).map((c) => c.path).filter(Boolean);
      return { label: 'Edit', detail: oneLine(files.join(', ')), input: clip((item.changes || []).map((c) => `${c.path}\n${c.diff || ''}`).join('\n\n'), 4000) };
    }
    case 'webSearch':
      return { label: 'WebSearch', detail: oneLine(item.query), input: clip(item.query, 4000) };
    case 'imageView':
      return { label: 'Read', detail: oneLine(item.path), input: clip(item.path, 4000) };
    case 'imageGeneration':
      return { label: 'Imagem', detail: 'gerando com o GPT', input: clip(item.revisedPrompt, 4000) }; // o prompt só chega no fim
    case 'mcpToolCall':
      return { label: `mcp__${item.server}__${item.tool}`, detail: '', input: clip(JSON.stringify(item.arguments ?? {}, null, 2), 4000) };
    case 'collabAgentToolCall':
      return { label: 'Task', detail: oneLine(item.prompt || item.tool), input: clip(item.prompt || item.tool, 4000) };
    default:
      return null;
  }
}

function toolResult(item) {
  if (item.type === 'commandExecution') return clip(item.aggregatedOutput || (item.exitCode ? `saiu com código ${item.exitCode}` : ''), 4000);
  if (item.type === 'imageGeneration') return clip(item.failure?.message || item.revisedPrompt || item.savedPath, 4000);
  if (item.type === 'mcpToolCall') return clip(item.error?.message || JSON.stringify(item.result?.content ?? ''), 4000);
  return item.status ? String(item.status) : '';
}

const num = (v) => Number(v) || 0;

/** Acumula os eventos de UM turno. Puro (sem processo) pra ser testável. */
export function createTurn({ onText, onEvent, onImage } = {}) {
  const safe = (fn, arg) => { try { fn?.(arg); } catch { /* callback nunca derruba o parse */ } };
  let started = false;
  let streamed = '';
  let streamingItem = null;
  let finalText = '';
  let lastText = '';
  let usedTools = false;
  let baseline = null; // total acumulado da thread antes deste turno (retomada)
  let total = null;
  let last = null;
  let calls = 0;
  const open = new Set();

  const step = (item) => {
    const s = toolStep(item);
    if (!s) return false;
    usedTools = true;
    if (!open.has(item.id)) {
      open.add(item.id);
      safe(onEvent, { kind: 'tool', toolUseId: item.id, ...s });
    }
    return true;
  };

  return {
    handle(method, p) {
      if (method === 'turn/started') started = true;
      else if (method === 'thread/tokenUsage/updated') {
        if (!started) { baseline = p.tokenUsage.total; return; }
        total = p.tokenUsage.total;
        last = p.tokenUsage.last;
        calls++;
      } else if (method === 'item/agentMessage/delta') {
        if (p.itemId !== streamingItem && streamed && !streamed.endsWith('\n')) streamed += '\n\n';
        streamingItem = p.itemId;
        streamed += p.delta || '';
        safe(onText, streamed);
      } else if (method === 'item/started') step(p.item);
      else if (method === 'item/completed') {
        if (p.item.type === 'agentMessage') {
          lastText = p.item.text || lastText;
          if (p.item.phase === 'final_answer') finalText = p.item.text || finalText;
        } else if (step(p.item)) {
          safe(onEvent, { kind: 'tool_result', toolUseId: p.item.id, result: toolResult(p.item) });
          if (p.item.type === 'imageGeneration' && p.item.savedPath) safe(onImage, p.item.savedPath);
        }
      }
    },
    get partial() { return streamed; },
    get usedTools() { return usedTools; },
    result({ model, durationMs }) {
      const diff = (k) => Math.max(0, num(total?.[k]) - num(baseline?.[k]));
      const cached = diff('cachedInputTokens');
      const input = Math.max(0, diff('inputTokens') - cached);
      const output = diff('outputTokens');
      return {
        text: (finalText || lastText || streamed).trim(),
        usedTools,
        contextTokens: last ? num(last.totalTokens) : null,
        usage: {
          costUsd: 0, // assinatura: não há custo por execução
          inputTokens: input,
          outputTokens: output,
          cacheReadTokens: cached,
          totalTokens: input + output,
          durationMs,
          numTurns: calls,
          model,
        },
      };
    },
  };
}

// O raciocínio mais longo já visto ficou 56 s mudo; abaixo disso o aviso seria alarme falso.
const SILENCE_MS = 90_000;

/**
 * Passo "Conexão" no painel quando o GPT some no meio do turno. O Codex só percebe a queda
 * depois de minutos sem resposta, então o silêncio também avisa.
 */
export function createLink({ onEvent, silenceMs = SILENCE_MS } = {}) {
  const emit = (e) => { try { onEvent?.(e); } catch { /* callback nunca derruba o turno */ } };
  const running = new Set(); // ferramenta rodando: o silêncio é dela, não do GPT
  let lastSignal = null; // null = o turno não começou
  let open = null; // { id, dropped }
  const close = (result) => {
    if (open) emit({ kind: 'tool_result', toolUseId: open.id, result });
    open = null;
  };
  const show = (detail, input, dropped) => {
    open = { id: `link-${randomUUID()}`, dropped };
    emit({ kind: 'tool', toolUseId: open.id, label: 'Conexão', detail, input, fromBridge: true });
  };
  return {
    handle(method, p) {
      if (method === 'error' && p.willRetry) {
        lastSignal = Date.now();
        if (open?.dropped) return; // outra tentativa da mesma queda
        close('a conexão caiu');
        show('caiu, tentando de novo', clip(p.error?.message || 'sem detalhe', 400), true);
        return;
      }
      // Uso de tokens e afins também chegam durante a queda: só item prova que o GPT voltou.
      if (method !== 'turn/started' && !method.startsWith('item/')) return;
      lastSignal = Date.now();
      if (method === 'item/started' && toolStep(p.item)) running.add(p.item.id);
      else if (method === 'item/completed') running.delete(p.item.id);
      close('o GPT voltou a responder');
    },
    check() {
      if (open || running.size || lastSignal === null || Date.now() - lastSignal < silenceMs) return;
      show('sem resposta, aguardando', 'O GPT parou de responder. Pode ser raciocínio longo ou queda na conexão. Se caiu, a ponte tenta de novo sozinha.', false);
    },
    end() { close('a execução terminou'); },
  };
}

/** Snapshot de limites do Codex → linha de cortex_brain_limits (mesmas colunas do Claude). */
export function limitsRow(snapshot, allowed = null) {
  if (!snapshot) return null;
  const windows = [snapshot.primary, snapshot.secondary].filter(Boolean);
  if (!windows.length) return null;
  const pick = (mins) => windows.find((w) => w.windowDurationMins === mins);
  const util = (w) => (w ? num(w.usedPercent) / 100 : null);
  const reset = (w) => (w?.resetsAt ? new Date(w.resetsAt * 1000).toISOString() : null);
  const status = (w) => (w ? (num(w.usedPercent) >= 100 ? 'rejected' : 'allowed') : null);
  const five = pick(300);
  const week = pick(10080);
  const blocked = allowed === false || !!snapshot.rateLimitReachedType || [five, week].some((w) => status(w) === 'rejected');
  return {
    id: 'openai',
    five_h_utilization: util(five), five_h_reset: reset(five), five_h_status: status(five),
    seven_d_utilization: util(week), seven_d_reset: reset(week), seven_d_status: status(week),
    overall_status: blocked ? 'rejected' : 'allowed',
    updated_at: new Date().toISOString(),
  };
}

function turnError(err) {
  const info = err?.codexErrorInfo;
  if (info === 'usageLimitExceeded' || info === 'rateLimitExceeded') {
    return fail('ELIMIT', 'o limite do plano ChatGPT esgotou. Escolha um modelo Claude nesta conversa e reenvie, ou espere a renovação');
  }
  if (info === 'unauthorized') return fail('EAUTH', `o login do ChatGPT na ponte expirou. Rode no Terminal: ${loginCommand()}`);
  return fail('ECODEX', `GPT: ${clip(err?.message || 'falha sem detalhe', 400)}`);
}

// JSON-RPC por linha no stdin/stdout do app-server.
function openServer({ cwd, onNotify, onActivity }) {
  mkdirSync(TMP_DIR, { recursive: true });
  const child = spawn(codexBin(), ['app-server'], { stdio: ['pipe', 'pipe', 'pipe'], env: codexEnv(), cwd });
  const pending = new Map();
  let seq = 0;
  let buf = '';
  let stderr = '';
  child.stdin.on('error', () => { /* processo já saiu: o close resolve */ });
  const write = (o) => { if (child.stdin.writable) child.stdin.write(`${JSON.stringify(o)}\n`); };
  const failAll = (e) => { for (const p of pending.values()) p.reject(e); pending.clear(); };
  child.stderr.on('data', (d) => { onActivity?.(); stderr = (stderr + d).slice(-2000); });
  child.stdout.on('data', (d) => {
    onActivity?.();
    buf += d;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      if (m.method && m.id != null) {
        // Pedido de aprovação/entrada: ninguém pra responder aqui. Nega em vez de travar.
        write({ id: m.id, error: { code: -32601, message: 'não disponível na ponte' } });
      } else if (m.method) onNotify?.(m.method, m.params || {});
      else if (pending.has(m.id)) {
        const p = pending.get(m.id);
        pending.delete(m.id);
        if (m.error) p.reject(fail('ERPC', m.error.message || 'erro do app-server'));
        else p.resolve(m.result);
      }
    }
  });
  child.on('error', failAll);
  child.on('close', (code) => failAll(fail('EEXIT', `codex saiu com código ${code}: ${clip(stderr.trim(), 300)}`)));
  const call = (method, params) => new Promise((resolve, reject) => {
    const id = ++seq;
    const t = setTimeout(() => { pending.delete(id); reject(fail('ERPC', `codex não respondeu a ${method}`)); }, HANDSHAKE_MS);
    const done = (fn) => (v) => { clearTimeout(t); fn(v); };
    pending.set(id, { resolve: done(resolve), reject: done(reject) });
    write({ id, method, params });
  });
  const init = async () => {
    await call('initialize', {
      clientInfo: { name: 'thribus_platform_bridge', title: 'Thribus Platform', version: '1.0.0' },
      capabilities: { experimentalApi: true }, // expõe activePermissionProfile (conferido em runCodex)
    });
    write({ method: 'initialized', params: {} });
  };
  return { child, call, init };
}

/**
 * Roda um turno. opts: { model, effort, cwd, resumeSessionId, instructions, images,
 * readPaths, readOnly, skillsConfig, toolsConfig, timeoutMs, idleMs, silenceMs, onText, onEvent, onImage, onSession, onSpawn, kill }.
 */
export async function runCodex(prompt, opts = {}) {
  const why = codexUnavailable();
  if (why) throw fail('EAUTH', `GPT indisponível: ${why}. Rode no Terminal: ${loginCommand()}`);
  const kill = opts.kill || ((c) => c.kill('SIGKILL'));
  const startedAt = Date.now();
  let lastActivity = startedAt;
  let threadId = null;
  const turn = createTurn(opts);
  const link = createLink(opts);

  let settle;
  const outcome = new Promise((resolve, reject) => { settle = { resolve, reject }; });
  outcome.catch(() => { /* tratado no await; evita unhandled se o handshake falhar antes */ });

  const srv = openServer({
    cwd: opts.cwd,
    onActivity: () => { lastActivity = Date.now(); },
    onNotify: (method, p) => {
      if (p.threadId !== threadId) return; // subagentes têm thread própria
      turn.handle(method, p);
      link.handle(method, p);
      if (method === 'turn/completed') {
        if (p.turn.status === 'completed') settle.resolve();
        else settle.reject(Object.assign(p.turn.error ? turnError(p.turn.error) : fail('ECODEX', 'GPT: turno interrompido'), { partial: turn.partial }));
      }
    },
  });
  srv.child.on('error', settle.reject);
  srv.child.on('close', (code) => settle.reject(fail('EEXIT', `codex saiu com código ${code} no meio do turno`)));
  try { opts.onSpawn?.(srv.child); } catch { /* noop */ }

  const { timeoutMs = 3_600_000, idleMs = 900_000 } = opts;
  const timer = setInterval(() => {
    link.check();
    const now = Date.now();
    const kind = now - startedAt > timeoutMs ? 'max' : now - lastActivity > idleMs ? 'idle' : null;
    if (!kind) return;
    const mins = Math.round((kind === 'idle' ? idleMs : timeoutMs) / 60000);
    settle.reject(fail('ETIMEOUT', kind === 'idle'
      ? `sem atividade há ${mins}min (travou) — execução interrompida`
      : `passou do teto de ${mins}min — execução interrompida`, { kind, partial: turn.partial }));
  }, Math.min(15_000, idleMs, opts.silenceMs ?? SILENCE_MS));

  try {
    await srv.init();
    const settings = {
      model: opts.model,
      cwd: opts.cwd,
      approvalPolicy: 'never',
      developerInstructions: opts.instructions,
      // A imagem gerada nasce no CODEX_HOME; sem leitura ali o GPT não a copia pra pasta.
      // As skills também moram lá: a cópia limpa das do Mac (gpt-skills.mjs) e as do próprio GPT.
      config: { ...permissionConfig([
        ...['generated_images', 'skills', 'plugins/cache'].map((d) => join(codexHome(), d)), ...(opts.readPaths || []),
      ], opts.readOnly, opts.skillsConfig), ...opts.toolsConfig },
    };
    // Na retomada o uso acumulado da thread chega ANTES da resposta do resume.
    if (opts.resumeSessionId) threadId = opts.resumeSessionId;
    const opened = opts.resumeSessionId
      ? await srv.call('thread/resume', { threadId, excludeTurns: true, ...settings })
      : await srv.call('thread/start', settings);
    threadId = opened.thread.id;
    // Sem o perfil ativo o Codex cairia no sandbox padrão, que lê o disco inteiro.
    if (opened.activePermissionProfile?.id !== 'thribus') {
      throw fail('ESANDBOX', 'GPT: o isolamento de pastas não foi aplicado, execução cancelada');
    }
    try { opts.onSession?.(threadId); } catch { /* noop */ }
    await srv.call('turn/start', {
      threadId,
      input: [
        { type: 'text', text: prompt, text_elements: [] },
        ...(opts.images || []).map((path) => ({ type: 'localImage', path })),
      ],
      model: opts.model,
      effort: codexEffort(opts.effort),
    });
    await outcome;
    return { ...turn.result({ model: opts.model, durationMs: Date.now() - startedAt }), sessionId: threadId };
  } finally {
    clearInterval(timer);
    link.end();
    kill(srv.child);
  }
}

async function withServer(kill, work) {
  if (codexUnavailable()) return null;
  const srv = openServer({});
  try { await srv.init(); return await work(srv.call); } finally { kill(srv.child); }
}
const KILL = (c) => c.kill('SIGKILL');
const installedIds = async (call) => (await call('app/installed', { forceRefresh: true })).apps.map((a) => a.id);

/** Ids dos apps que a conta ChatGPT já conectou, sem gastar cota. */
export const connectedCodexApps = ({ kill = KILL } = {}) => withServer(kill, installedIds);

/**
 * Apps do ChatGPT. A lista dele deixa de fora os que são plugin (Figma, Slack, Notion):
 * esses vêm pelo id (`pluginIds`).
 */
export const listCodexApps = ({ pluginIds = [], kill = KILL } = {}) => withServer(kill, async (call) => {
  const apps = [];
  let cursor;
  do {
    const r = await call('app/list', { limit: 1000, cursor });
    apps.push(...r.data);
    cursor = r.nextCursor;
  } while (cursor);
  for (let i = 0; i < pluginIds.length; i += 100) {
    const r = await call('app/read', { appIds: pluginIds.slice(i, i + 100) });
    apps.push(...r.apps.map((a) => ({ ...a, plugin: true, logoUrl: a.iconUrl })));
  }
  const connected = new Set(await installedIds(call));
  return apps.map((a) => ({ ...a, isAccessible: connected.has(a.id) }));
});

/** Lê os limites do plano sem gastar cota. */
export async function readCodexLimits({ kill = (c) => c.kill('SIGKILL') } = {}) {
  if (codexUnavailable()) return null;
  const srv = openServer({});
  try {
    await srv.init();
    const r = await srv.call('account/rateLimits/read', {});
    return limitsRow(r.rateLimits, r.ordinaryUsageAllowed);
  } finally {
    kill(srv.child);
  }
}
