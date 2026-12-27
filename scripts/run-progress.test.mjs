import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeProgress, savedTasks } from './run-progress.mjs';

// Formatos capturados do CLI (2.1.201 e 2.1.358), sem os campos que não entram na conta.
const use = (id, name, input, parent = null) => ({ type: 'assistant', parent_tool_use_id: parent, message: { content: [{ type: 'tool_use', id, name, input }] } });
const res = (id, content, extra = {}, parent = null) => ({
  type: 'user', session_id: 'S1', parent_tool_use_id: parent, ...('r' in extra && { tool_use_result: extra.r }),
  message: { content: [{ type: 'tool_result', tool_use_id: id, content, ...(extra.err && { is_error: true }) }] },
});
const sys = (subtype, fields) => ({ type: 'system', subtype, ...fields });
const text = (t) => [{ type: 'text', text: t }];
const started = (task_id, tool_use_id, description, type = 'general-purpose') =>
  sys('task_started', { task_id, tool_use_id, description, subagent_type: type, task_type: 'local_agent', prompt: 'x' });
const did = (task_id, tool_use_id, description, n) =>
  sys('task_progress', { task_id, tool_use_id, description, usage: { total_tokens: 1000 + n, tool_uses: n, duration_ms: 100 * n }, last_tool_name: 'Bash' });
const ended = (task_id, tool_use_id, status, summary, usage) => sys('task_notification', { task_id, tool_use_id, status, summary, ...(usage && { usage }) });
const LAUNCHED = "Async agent launched successfully. (This tool result is internal metadata — never quote it)\nagentId: a1 (internal ID)";

function run(loadTasks) {
  const out = [];
  const p = makeProgress({ emit: (e) => out.push(e), ...(loadTasks && { loadTasks }) });
  const feed = (...evts) => evts.forEach((e) => p.event(e));
  const last = (id) => out.filter((e) => e.kind === 'agent' && e.toolUseId === id).at(-1);
  const list = () => { vi.advanceTimersByTime(1000); return out.filter((e) => e.kind === 'tasks').at(-1)?.items; };
  const resultOf = (evt) => p.resultOf(evt, evt.message.content[0]);
  return { p, out, feed, last, list, resultOf };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('subagentes', () => {
  it('em primeiro plano: nasce com o passo, conta o andamento e fecha com o relatório', () => {
    const { p, feed, last, resultOf, out } = run();
    feed(use('T1', 'Agent', { description: 'Mapear A', prompt: 'x', subagent_type: 'Explore' }));
    expect(p.agentOf('T1')).toEqual({ name: 'Mapear A', type: 'Explore', status: 'running', activity: null, tokens: null, tools: null, ms: null, summary: null });
    expect(p.agentOf('outro')).toBeUndefined();
    vi.advanceTimersByTime(3000);
    feed(started('a1', 'T1', 'Mapear A', 'Explore'), did('a1', 'T1', 'Running Eco B', 1));
    expect(last('T1')).toMatchObject({ ended: false, agent: { activity: 'Rodando: Eco B', tokens: 1001, tools: 1, ms: 100 } });
    const back = res('T1', [...text('<x>[Subagent hand-back]</x>RELATORIO B')], { r: { status: 'completed', agentType: 'Explore', content: text('RELATORIO B'), totalTokens: 1100, totalToolUseCount: 1, totalDurationMs: 2489 } });
    feed(sys('task_updated', { task_id: 'a1', patch: { status: 'completed' } }), ended('a1', 'T1', 'completed', 'RELATORIO B', { total_tokens: 1004, tool_uses: 1, duration_ms: 2488 }), back);
    expect(last('T1')).toMatchObject({ ended: true, agent: { status: 'done', activity: null, summary: 'RELATORIO B', tokens: 1004 } });
    expect(resultOf(back)).toBe('RELATORIO B');
    const n = out.length;
    p.close();
    vi.advanceTimersByTime(10_000);
    expect(out).toHaveLength(n);
  });

  it('em segundo plano: o lançamento não fecha o passo nem vaza o texto interno', () => {
    const { feed, last, resultOf } = run();
    const back = res('T1', text(LAUNCHED), { r: { isAsync: true, status: 'async_launched', agentId: 'a1' } });
    feed(use('T1', 'Agent', { description: 'Mapear A', run_in_background: true }), started('a1', 'T1', 'Mapear A'), back);
    expect(resultOf(back)).toBeNull();
    expect(last('T1')).toBeUndefined();
    feed(ended('a1', 'T1', 'completed', 'pronto', { total_tokens: 9, tool_uses: 2, duration_ms: 50 }));
    expect(last('T1')).toMatchObject({ ended: true, agent: { status: 'done', summary: 'pronto', tools: 2 } });
  });

  it('dentro de outro subagente: aviso antes do passo e lançamento sem tool_use_result', () => {
    const { p, feed, out, resultOf } = run();
    feed(started('a2', 'T2', 'Neto'), did('a2', 'T2', 'Reading x.ts', 1));
    expect(out).toEqual([]); // o painel ainda não tem a linha
    const back = res('T2', text(LAUNCHED), {}, 'T1');
    feed(use('T2', 'Agent', { description: 'Neto', subagent_type: 'Explore' }, 'T1'));
    expect(p.agentOf('T2')).toMatchObject({ name: 'Neto', type: 'Explore', activity: 'Lendo x.ts', tools: 1 });
    feed(back);
    expect(resultOf(back)).toBeNull();
  });

  it('grava no máximo a cada 2s, e a última mudança sempre sai', () => {
    const { feed, out } = run();
    feed(use('T1', 'Agent', { description: 'A' }), started('a1', 'T1', 'A'));
    for (let i = 1; i <= 50; i++) { feed(did('a1', 'T1', `Running passo ${i}`, i)); vi.advanceTimersByTime(100); }
    vi.advanceTimersByTime(5000);
    expect(out.length).toBeLessThanOrEqual(3);
    expect(out.at(-1).agent).toMatchObject({ activity: 'Rodando: passo 50', tools: 50 });
  });

  it('erro, parado e comando em segundo plano', () => {
    const { feed, last, out } = run();
    feed(use('T1', 'Agent', { description: 'A' }), started('a1', 'T1', 'A'), ended('a1', 'T1', 'failed', 'API Error: 400'));
    expect(last('T1')).toMatchObject({ ended: true, agent: { status: 'error', summary: 'API Error: 400' } });
    feed(use('T2', 'Agent', { description: 'B' }), started('a2', 'T2', 'B'), sys('task_updated', { task_id: 'a2', patch: { status: 'killed' } }), ended('a2', 'T2', 'stopped', 'B'));
    expect(last('T2')).toMatchObject({ ended: true, agent: { status: 'stopped', summary: null } });
    const n = out.length;
    feed(use('T3', 'Bash', { command: 'sleep 9' }), sys('task_started', { task_id: 'b1', tool_use_id: 'T3', task_type: 'local_bash' }), ended('b1', 'T3', 'completed', 'ok'));
    expect(out).toHaveLength(n);
  });

  it('sem nenhum aviso, o retorno do passo fecha o subagente', () => {
    const { feed, last } = run();
    feed(use('T1', 'Task', { description: 'A' }), res('T1', text('feito'), { r: { status: 'completed', content: text('feito'), totalTokens: 7, totalToolUseCount: 3, totalDurationMs: 40 } }));
    expect(last('T1')).toMatchObject({ ended: true, agent: { status: 'done', summary: 'feito', tokens: 7, tools: 3, ms: 40 } });
    feed(use('T2', 'Agent', { description: 'B' }), res('T2', 'Error: quebrou', { r: 'Error: quebrou', err: true }));
    expect(last('T2')).toMatchObject({ ended: true, agent: { status: 'error', summary: 'Error: quebrou' } });
  });

  it('retomado com outra mensagem: volta a rodar no mesmo passo e fecha de novo', () => {
    const { feed, last, resultOf } = run();
    feed(use('T1', 'Agent', { description: 'A' }), started('a1', 'T1', 'A'), ended('a1', 'T1', 'completed', 'um'));
    const back = res('T9', text('{"success":true}'));
    feed(use('T9', 'SendMessage', { to: 'a1' }), started('a1', 'T9', 'A'), back);
    expect(last('T1')).toMatchObject({ ended: false, agent: { status: 'running' } });
    expect(resultOf(back)).toBeUndefined(); // passo comum
    feed(ended('a1', 'T9', 'completed', 'dois'));
    expect(last('T1')).toMatchObject({ ended: true, agent: { status: 'done', summary: 'dois' } });
    expect(last('T9')).toBeUndefined();
  });

  it('retomado de uma mensagem anterior: aparece no passo que o chamou', () => {
    const { feed, last, resultOf } = run();
    const back = res('T9', text('{"success":true}'));
    feed(use('T9', 'SendMessage', { to: 'a1' }), started('a1', 'T9', 'Antigo'), back);
    expect(resultOf(back)).toBeNull();
    feed(ended('a1', 'T9', 'completed', 'fim'));
    expect(last('T9')).toMatchObject({ ended: true, agent: { name: 'Antigo', status: 'done', summary: 'fim' } });
  });

  it('skill que roda à parte: o relatório vem no retorno, depois do aviso que só traz o nome', () => {
    const { feed, last, resultOf } = run();
    const back = res('T1', 'Skill "forkada" completed (forked execution).\n\nResult:\nRELATORIO', { r: { success: true, commandName: 'forkada', status: 'forked', agentId: 'a1', result: 'RELATORIO' } });
    feed(use('T1', 'Skill', { skill: 'forkada' }), started('a1', 'T1', '/forkada'), ended('a1', 'T1', 'completed', '/forkada', { total_tokens: 9, tool_uses: 2, duration_ms: 50 }));
    expect(last('T1')).toMatchObject({ ended: true, agent: { summary: '/forkada' } });
    feed(back);
    expect(resultOf(back)).toBe('RELATORIO');
    expect(last('T1')).toMatchObject({ ended: true, agent: { status: 'done', summary: 'RELATORIO', tokens: 9, tools: 2 } });
  });

  it('skill que roda à parte no motor antigo: sem aviso de subagente, é um passo comum', () => {
    const { out, feed, resultOf } = run();
    const back = res('T1', 'Skill "forkada" completed', { r: { status: 'forked', result: 'RELATORIO' } });
    feed(use('T1', 'Skill', { skill: 'forkada' }), back);
    expect(resultOf(back)).toBeUndefined();
    expect(out).toEqual([]);
  });

  it('execução parada: quem ainda rodava vira parado, quem acabou fica como está', () => {
    const { p, feed, last } = run();
    feed(use('T1', 'Agent', { description: 'A' }), started('a1', 'T1', 'A'), use('T2', 'Agent', { description: 'B' }), started('a2', 'T2', 'B'), ended('a2', 'T2', 'completed', 'ok'));
    p.close();
    expect(last('T1')).toMatchObject({ ended: true, agent: { status: 'stopped', activity: null } });
    expect(last('T2').agent.status).toBe('done');
  });
});

describe('lista de tarefas', () => {
  const create = (id, subject, n, parent = null) => [
    use(id, 'TaskCreate', { subject, description: 'd', activeForm: `Fazendo ${subject}` }, parent),
    res(id, `Task #${n} created successfully: ${subject}`, parent ? {} : { r: { task: { id: String(n), subject } } }, parent),
  ];

  it('cria, avança e apaga; retorno fora de ordem e leitura velha não voltam o estado', () => {
    const { feed, list } = run();
    feed(...create('C1', 'Ler', 1), ...create('C2', 'Corrigir', 2));
    expect(list()).toEqual([
      { id: '1', text: 'Ler', active: 'Fazendo Ler', status: 'pending' }, { id: '2', text: 'Corrigir', active: 'Fazendo Corrigir', status: 'pending' },
    ]);
    feed(use('U1', 'TaskUpdate', { taskId: '1', status: 'in_progress' }), use('U2', 'TaskUpdate', { taskId: '1', status: 'completed' }), use('L', 'TaskList', {}));
    feed(res('L', '#1 [in_progress] Ler\n#2 [pending] Corrigir', { r: { tasks: [{ id: '1', status: 'in_progress' }, { id: '2', status: 'pending' }] } }));
    feed(res('U2', 'Updated task #1 status', { r: { success: true, taskId: '1' } }), res('U1', 'Updated task #1 status', { r: { success: true, taskId: '1' } }));
    expect(list()[0].status).toBe('completed');
    feed(use('U3', 'TaskUpdate', { taskId: '2', status: 'deleted' }), res('U3', 'Updated task #2 deleted', { r: { success: true, taskId: '2' } }));
    feed(use('U4', 'TaskUpdate', { taskId: '9', status: 'completed' }), res('U4', 'Task not found', { r: { success: false, taskId: '9' } }));
    expect(list().map((t) => t.id)).toEqual(['1']);
  });

  it('subagente mexe na mesma lista, só com o texto do retorno', () => {
    const { feed, list } = run();
    feed(...create('C1', 'Principal', 1), ...create('C2', 'Do subagente', 2, 'T1'));
    feed(use('U1', 'TaskUpdate', { taskId: '1', status: 'completed' }, 'T1'), res('U1', 'Updated task #1 status', {}, 'T1'));
    feed(use('U2', 'TaskUpdate', { taskId: '7', status: 'completed' }, 'T1'), res('U2', 'Task not found', {}, 'T1'));
    expect(list().map((t) => [t.text, t.status])).toEqual([['Principal', 'completed'], ['Do subagente', 'pending']]);
  });

  it('leitura posterior corrige o que mudou por fora', () => {
    const { feed, list } = run();
    feed(...create('C1', 'Ler', 1), use('L', 'TaskList', {}), res('L', '#1 [completed] Ler', {}));
    expect(list()[0].status).toBe('completed');
  });

  it('retomada: tarefa de outra mensagem vem do disco, sem as que já tinham acabado', () => {
    const load = vi.fn(() => [
      { id: '1', subject: 'Velha', status: 'completed' }, { id: '2', subject: 'Aberta', status: 'pending' }, { id: '3', subject: 'Alvo', activeForm: 'Fazendo alvo', status: 'completed' },
    ]);
    const { feed, list } = run(load);
    feed(use('U', 'TaskUpdate', { taskId: '3', status: 'in_progress' }), res('U', 'Updated task #3 status', { r: { success: true, taskId: '3' } }));
    expect(list()).toEqual([{ id: '2', text: 'Aberta', active: null, status: 'pending' }, { id: '3', text: 'Alvo', active: 'Fazendo alvo', status: 'in_progress' }]);
    expect(load).toHaveBeenCalledWith('S1');
  });

  it('TodoWrite troca a lista inteira; a do subagente não aparece', () => {
    const { feed, list } = run();
    const todos = (status) => ({ todos: [{ content: 'Ler', status, activeForm: 'Lendo' }] });
    feed(use('W1', 'TodoWrite', todos('in_progress')), res('W1', 'Todos have been modified', { r: { oldTodos: [], newTodos: [] } }));
    feed(use('W2', 'TodoWrite', { todos: [{ content: 'Do sub', status: 'pending' }] }, 'T1'), res('W2', 'Todos have been modified', {}, 'T1'));
    expect(list()).toEqual([{ id: '1', text: 'Ler', active: 'Lendo', status: 'in_progress' }]);
  });

  it('lote de criações vira uma gravação, e o fim da execução não perde a última', () => {
    const { p, feed, out } = run();
    feed(...create('C1', 'Um', 1), ...create('C2', 'Dois', 2), ...create('C3', 'Três', 3));
    p.close();
    const writes = out.filter((e) => e.kind === 'tasks');
    expect(writes.length).toBeLessThanOrEqual(2);
    expect(writes.at(-1).items).toHaveLength(3);
  });

  it('lê as tarefas do disco e aceita a pasta não existir', () => {
    const home = mkdtempSync(join(tmpdir(), 'tarefas-'));
    const dir = join(home, '.claude/tasks/S1');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '1.json'), JSON.stringify({ id: '1', subject: 'Uma', status: 'pending' }));
    writeFileSync(join(dir, '2.json'), '{quebrado');
    writeFileSync(join(dir, '.highwatermark'), '2');
    expect(savedTasks('S1', home).map((t) => t.subject)).toEqual(['Uma']);
    expect(savedTasks('nada', home)).toEqual([]);
  });
});
