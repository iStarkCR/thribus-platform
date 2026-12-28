import { afterEach, describe, expect, it, vi } from 'vitest';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  codexEffort, codexEnv, createLink, createTurn, isGptModel, limitsRow, permissionConfig, runCodex, toolStep,
} from './codex-engine.mjs';

afterEach(() => vi.unstubAllEnvs());

const usage = (input, cached, output) => ({ inputTokens: input, cachedInputTokens: cached, outputTokens: output, totalTokens: input + output });

describe('isolamento', () => {
  it('o processo não herda segredos da ponte', () => {
    const env = codexEnv({ PATH: '/bin', HOME: '/h', SUPABASE_SERVICE_ROLE_KEY: 'x', MEMORY_PG_PASSWORD: 'x', CLAUDE_CODE_OAUTH_TOKEN: 'x', OPENAI_API_KEY: 'x' });
    expect(Object.keys(env).sort()).toEqual(['CODEX_HOME', 'GIT_CONFIG_GLOBAL', 'HOME', 'PATH', 'TMPDIR']);
  });

  it('nega rede, /tmp alheio e .env; libera só os caminhos extras pedidos', () => {
    const c = permissionConfig(['/anexos']);
    const { filesystem, network } = c.permissions[c.default_permissions];
    expect(network.enabled).toBe(false);
    expect(filesystem['/private/tmp']).toBe('deny');
    expect(filesystem['/anexos']).toBe('read');
    expect(filesystem[':workspace_roots']).toMatchObject({ '.': 'write', '**/.env': 'deny', '**/.env.*': 'deny' });
    expect(filesystem).not.toHaveProperty(':root');
  });
});

describe('mapeamentos', () => {
  it('reconhece modelo GPT e limita o esforço', () => {
    expect(isGptModel('gpt-6.1-terra')).toBe(true);
    expect(isGptModel('claude-opus-5')).toBe(false);
    expect(isGptModel(null)).toBe(false);
    expect(codexEffort('ultra')).toBe('max');
    expect(codexEffort(null)).toBe('medium');
  });

  it('comando sai sem o invólucro do shell', () => {
    expect(toolStep({ type: 'commandExecution', command: "/bin/zsh -lc 'ls -la'" })).toMatchObject({ label: 'Bash', detail: 'ls -la' });
    expect(toolStep({ type: 'commandExecution', command: '/bin/zsh -lc ./checa.sh' }).detail).toBe('./checa.sh');
    expect(toolStep({ type: 'agentMessage' })).toBeNull();
  });

  it('limites viram a linha openai', () => {
    const snap = { primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: 1766430000 }, secondary: { usedPercent: 46, windowDurationMins: 10080, resetsAt: 1766880000 } };
    expect(limitsRow(snap)).toMatchObject({ id: 'openai', five_h_utilization: 0.12, seven_d_utilization: 0.46, overall_status: 'allowed', five_h_reset: new Date(1766430000000).toISOString() });
    expect(limitsRow({ ...snap, primary: { ...snap.primary, usedPercent: 100 } })).toMatchObject({ five_h_status: 'rejected', overall_status: 'rejected' });
    expect(limitsRow(snap, false).overall_status).toBe('rejected');
    expect(limitsRow(null)).toBeNull();
  });
});

describe('createTurn', () => {
  it('junta o texto em ordem, devolve a resposta final e desconta o uso anterior', () => {
    const texts = [];
    const steps = [];
    const t = createTurn({ onText: (x) => texts.push(x), onEvent: (e) => steps.push(e) });
    t.handle('thread/tokenUsage/updated', { tokenUsage: { total: usage(1000, 800, 50), last: usage(1000, 800, 50) } });
    t.handle('turn/started', {});
    t.handle('item/agentMessage/delta', { itemId: 'm1', delta: 'Vou olhar.' });
    t.handle('item/completed', { item: { id: 'm1', type: 'agentMessage', text: 'Vou olhar.', phase: 'commentary' } });
    t.handle('item/started', { item: { id: 'c1', type: 'commandExecution', command: 'ls' } });
    t.handle('item/completed', { item: { id: 'c1', type: 'commandExecution', command: 'ls', aggregatedOutput: 'a.txt', exitCode: 0 } });
    t.handle('item/agentMessage/delta', { itemId: 'm2', delta: 'Tem 1 arquivo.' });
    t.handle('item/completed', { item: { id: 'm2', type: 'agentMessage', text: 'Tem 1 arquivo.', phase: 'final_answer' } });
    t.handle('thread/tokenUsage/updated', { tokenUsage: { total: usage(3000, 2300, 90), last: usage(2000, 1500, 40) } });
    const r = t.result({ model: 'gpt-6-luna', durationMs: 5 });
    expect(texts.at(-1)).toBe('Vou olhar.\n\nTem 1 arquivo.');
    expect(r.text).toBe('Tem 1 arquivo.');
    expect(r.usedTools).toBe(true);
    expect(r.contextTokens).toBe(2040);
    expect(r.usage).toMatchObject({ inputTokens: 500, cacheReadTokens: 1500, outputTokens: 40, totalTokens: 540, costUsd: 0, numTurns: 1 });
    expect(steps).toEqual([
      { kind: 'tool', toolUseId: 'c1', label: 'Bash', detail: 'ls', input: 'ls' },
      { kind: 'tool_result', toolUseId: 'c1', result: 'a.txt' },
    ]);
  });
});

describe('imagem', () => {
  it('avisa o arquivo pronto; falha não conta como imagem', () => {
    const images = [];
    const steps = [];
    const t = createTurn({ onImage: (p) => images.push(p), onEvent: (e) => steps.push(e) });
    t.handle('item/started', { item: { id: 'i1', type: 'imageGeneration', status: 'in_progress', result: '' } });
    t.handle('item/completed', { item: { id: 'i1', type: 'imageGeneration', status: 'completed', revisedPrompt: 'a leaf', savedPath: '/g/a.png' } });
    t.handle('item/completed', { item: { id: 'i2', type: 'imageGeneration', status: 'failed', failure: { message: 'recusada' } } });
    expect(images).toEqual(['/g/a.png']);
    expect(steps.filter((s) => s.kind === 'tool_result').map((s) => s.result)).toEqual(['a leaf', 'recusada']);
  });
  it('só leitura tira a escrita da pasta e mantém os segredos barrados', () => {
    const roots = (ro) => permissionConfig([], ro).permissions.thribus.filesystem[':workspace_roots'];
    expect(roots(false)['.']).toBe('write');
    expect(roots(true)).toMatchObject({ '.': 'read', '**/.env': 'deny' });
  });
});

describe('conexão com o GPT', () => {
  afterEach(() => vi.useRealTimers());
  const setup = () => {
    vi.useFakeTimers();
    const events = [];
    const link = createLink({ onEvent: (e) => events.push(e) });
    return { link, said: () => events.map((e) => e.detail ?? e.result) };
  };
  const cmd = { id: 'c1', type: 'commandExecution', command: 'npm test' };
  const drop = { willRetry: true, error: { message: 'stream disconnected' } };

  it('silêncio longo avisa uma vez e fecha quando o GPT volta', () => {
    const { link, said } = setup();
    link.handle('turn/started', {});
    vi.advanceTimersByTime(60_000);
    link.check();
    expect(said()).toEqual([]);
    vi.advanceTimersByTime(30_000);
    link.check();
    link.check();
    expect(said()).toEqual(['sem resposta, aguardando']);
    link.handle('item/started', { item: { id: 'r', type: 'reasoning' } });
    expect(said()).toEqual(['sem resposta, aguardando', 'o GPT voltou a responder']);
  });

  it('comando demorado não é silêncio do GPT', () => {
    const { link, said } = setup();
    link.handle('turn/started', {});
    link.handle('item/started', { item: cmd });
    vi.advanceTimersByTime(600_000);
    link.check();
    expect(said()).toEqual([]);
    link.handle('item/completed', { item: cmd });
    vi.advanceTimersByTime(90_000);
    link.check();
    expect(said()).toEqual(['sem resposta, aguardando']);
  });

  it('várias tentativas da mesma queda viram um aviso só; erro sem nova tentativa não avisa', () => {
    const { link, said } = setup();
    link.handle('turn/started', {});
    link.handle('error', { ...drop, willRetry: false });
    link.handle('error', drop);
    link.handle('error', drop);
    link.end();
    link.end();
    expect(said()).toEqual(['caiu, tentando de novo', 'a execução terminou']);
  });
});

// app-server de mentira: fala o mesmo JSON-RPC, sem rede nem cota.
function fakeCodex(behavior) {
  const dir = mkdtempSync(join(tmpdir(), 'codex-fake-'));
  const bin = join(dir, 'codex');
  writeFileSync(bin, `#!${process.execPath}
const send = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
const B = ${JSON.stringify(behavior)};
require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  if (m.method === 'initialize') send({ id: m.id, result: {} });
  if (m.method === 'thread/resume' && B.resumeError) return send({ id: m.id, error: { message: 'thread not found' } });
  if (m.method === 'thread/start' || m.method === 'thread/resume') send({ id: m.id, result: { thread: { id: 't1' }, activePermissionProfile: B.profile === null ? null : { id: 'thribus' } } });
  if (m.method === 'turn/start') {
    send({ id: m.id, result: {} });
    if (B.exit) process.exit(3);
    if (B.hang) return;
    send({ method: 'turn/started', params: { threadId: 't1' } });
    send({ method: 'item/completed', params: { threadId: 'outra', item: { id: 'x', type: 'agentMessage', text: 'de outra thread', phase: 'final_answer' } } });
    if (B.drop) {
      setTimeout(() => {
        send({ method: 'error', params: { threadId: 't1', willRetry: true, error: { message: 'stream disconnected' } } });
        send({ method: 'thread/tokenUsage/updated', params: { threadId: 't1', tokenUsage: { total: {}, last: {} } } });
      }, 400);
      setTimeout(() => {
        send({ method: 'item/completed', params: { threadId: 't1', item: { id: 'm', type: 'agentMessage', text: 'oi', phase: 'final_answer' } } });
        send({ method: 'turn/completed', params: { threadId: 't1', turn: { status: 'completed' } } });
      }, 600);
      return;
    }
    if (!B.error) send({ method: 'item/completed', params: { threadId: 't1', item: { id: 'm', type: 'agentMessage', text: 'oi', phase: 'final_answer' } } });
    send({ method: 'turn/completed', params: { threadId: 't1', turn: B.error ? { status: 'failed', error: { message: 'x', codexErrorInfo: B.error } } : { status: 'completed' } } });
  }
});
`);
  chmodSync(bin, 0o755);
  const home = join(dir, 'home');
  mkdirSync(home);
  if (behavior.login !== false) writeFileSync(join(home, 'auth.json'), '{}');
  vi.stubEnv('BRIDGE_CODEX_BIN', bin);
  vi.stubEnv('BRIDGE_CODEX_HOME', home);
  return dir;
}
const run = (cwd, extra) => runCodex('oi', { model: 'gpt-6-luna', cwd, ...extra });

describe('runCodex', () => {
  it('devolve resposta e sessão, ignorando outras threads', async () => {
    const sessions = [];
    const r = await run(fakeCodex({}), { onSession: (s) => sessions.push(s) });
    expect(r).toMatchObject({ text: 'oi', sessionId: 't1' });
    expect(sessions).toEqual(['t1']);
  });

  it('queda no meio: avisa o silêncio, depois a queda, e termina normal', async () => {
    const events = [];
    const r = await run(fakeCodex({ drop: true }), { silenceMs: 100, onEvent: (e) => events.push(e) });
    expect(r.text).toBe('oi');
    expect(events.map((e) => e.detail ?? e.result)).toEqual([
      'sem resposta, aguardando', 'a conexão caiu', 'caiu, tentando de novo', 'o GPT voltou a responder',
    ]);
    expect(events[2]).toMatchObject({ label: 'Conexão', input: 'stream disconnected', fromBridge: true });
  });

  it.each([
    ['sem login', { login: false }, {}, 'EAUTH'],
    ['limite esgotado', { error: 'usageLimitExceeded' }, {}, 'ELIMIT'],
    ['login expirado', { error: 'unauthorized' }, {}, 'EAUTH'],
    ['isolamento não aplicado', { profile: null }, {}, 'ESANDBOX'],
    ['sessão antiga sumiu', { resumeError: true }, { resumeSessionId: 't0' }, 'ERPC'],
    ['processo caiu', { exit: true }, {}, 'EEXIT'],
    ['travou', { hang: true }, { idleMs: 150 }, 'ETIMEOUT'],
  ])('%s → erro identificável', async (_n, behavior, opts, code) => {
    await expect(run(fakeCodex(behavior), opts)).rejects.toMatchObject({ code });
  });
});
