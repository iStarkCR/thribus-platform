import { describe, expect, it } from 'vitest';
import type { AgentInfo, RunEvent, TaskItem } from '@/services/runEvents';
import { buildRunTree, mergeRows } from './runTree';

const at = (s: number) => new Date(Date.UTC(2026, 11, 26, 12, 0, s)).toISOString();
let seq = 0;
/** Passo `id` que começou no segundo `start` e, com `end`, terminou nele. */
const step = (id: string, start: number, over: Partial<RunEvent> & { end?: number } = {}): RunEvent => {
  const { end, ...rest } = over;
  return {
    id, seq: seq++, kind: 'tool', label: 'Bash', detail: id, input: 'x', result: null,
    createdAt: at(start), finishedAt: end == null ? null : at(end), toolUseId: `t-${id}`, parentToolUseId: null, data: null, ...rest,
  };
};
const agent = (id: string, start: number, info: Partial<AgentInfo> = {}, over: Partial<RunEvent> & { end?: number } = {}) =>
  step(id, start, {
    label: 'Agent',
    data: { agent: { name: id, type: 'Explore', status: 'running', activity: null, tokens: null, tools: null, ms: null, summary: null, ...info } },
    ...over,
  });
const tasks = (id: string, ...items: TaskItem[]) => step(id, 0, { kind: 'tasks', label: 'tasks', data: { items } });
const task = (id: string, status: TaskItem['status']): TaskItem => ({ id, text: `T${id}`, active: null, status });
const ids = (rows: RunEvent[]) => rows.map((e) => e.id);

describe('buildRunTree', () => {
  it('separa os passos de cada subagente, inclusive dentro de outro', () => {
    const t = buildRunTree([
      step('a', 0, { end: 1 }),
      agent('A', 1), agent('B', 1),
      step('a1', 2, { parentToolUseId: 't-A' }), step('b1', 3, { parentToolUseId: 't-B' }),
      agent('N', 4, {}, { parentToolUseId: 't-A' }), step('n1', 5, { parentToolUseId: 't-N' }),
      step('b', 6),
    ], true);
    expect(ids(t.steps)).toEqual(['a', 'b']);
    expect(t.agents.map((n) => n.info.name)).toEqual(['A', 'B']);
    expect(ids(t.agents[0].steps)).toEqual(['a1']);
    expect(ids(t.agents[1].steps)).toEqual(['b1']);
    expect(ids(t.agents[0].agents[0].steps)).toEqual(['n1']);
    expect([t.total, t.working]).toEqual([3, 3]);
  });

  it('passo sem dono conhecido fica no principal até o dono aparecer', () => {
    const orphan = step('x', 1, { parentToolUseId: 't-A' });
    expect(ids(buildRunTree([orphan], true).steps)).toEqual(['x']);
    const t = buildRunTree([orphan, agent('A', 2)], true);
    expect(t.steps).toEqual([]);
    expect(ids(t.agents[0].steps)).toEqual(['x']);
  });

  it('sem fim registrado, o passo acaba quando o próximo do mesmo grupo começa', () => {
    const t = buildRunTree([
      step('a', 0), agent('A', 5), step('a1', 6, { parentToolUseId: 't-A' }), step('a2', 9, { parentToolUseId: 't-A' }), step('b', 20), step('c', 30, { end: 31 }),
    ], true);
    expect(t.ends).toEqual([at(5), at(30), at(31)]);
    expect(t.agents[0].ends).toEqual([at(9), null]);
  });

  it('a lista de maior seq vale, e as chamadas dela não viram passo', () => {
    const t = buildRunTree([
      tasks('l1', task('1', 'pending')),
      step('c', 0, { label: 'TaskCreate' }), step('u', 1, { label: 'TaskUpdate' }), step('w', 2, { label: 'TodoWrite' }), step('o', 3, { label: 'TaskOutput' }),
      tasks('l2', task('1', 'completed'), task('2', 'in_progress')),
    ], true);
    expect(t.tasks?.map((i) => i.status)).toEqual(['completed', 'in_progress']);
    expect(ids(t.steps)).toEqual(['o']);
    expect(buildRunTree([tasks('l1', task('1', 'pending')), tasks('l2')], true).tasks).toBeNull();
    expect(buildRunTree([], true).tasks).toBeNull();
  });

  it('o status vem do principal: nem passo de subagente, nem chamada da lista', () => {
    const main = [step('a', 0), step('c', 1, { label: 'TaskUpdate' }), agent('A', 2), step('a1', 3, { parentToolUseId: 't-A' })];
    expect(buildRunTree(main, true).latest?.id).toBe('A');
    expect(buildRunTree(main.slice(0, 2), true).latest?.id).toBe('a');
    expect(buildRunTree(main.slice(1, 2), true).latest?.id).toBe('c');
    expect(buildRunTree(main.slice(3), true).latest).toBeNull();
  });

  it('só conta como rodando enquanto a execução está em andamento', () => {
    const rows = [agent('A', 0), agent('B', 0, { status: 'done' })];
    expect(buildRunTree(rows, true)).toMatchObject({ total: 2, working: 1 });
    expect(buildRunTree(rows, false)).toMatchObject({ total: 2, working: 0 });
  });

  it('o workflow é um cartão com os agentes dentro, e só eles contam', () => {
    const t = buildRunTree([agent('W', 0, { type: 'workflow' }), agent('x', 1, {}, { parentToolUseId: 't-W' }), agent('y', 1, { status: 'done' }, { parentToolUseId: 't-W' })], true);
    expect(t).toMatchObject({ total: 2, working: 1 });
    expect(t.agents).toHaveLength(1);
    expect(t.agents[0].agents.map((a) => a.row.id)).toEqual(['x', 'y']);
  });

  it('histórico antigo e GPT: delegação sem dados é um passo comum', () => {
    const t = buildRunTree([step('g', 0, { label: 'Task' }), step('h', 1, { label: 'Agent' })], false);
    expect(ids(t.steps)).toEqual(['g', 'h']);
    expect(t.agents).toEqual([]);
  });

  it('ferramenta que abre passos próprios vira cartão mesmo sem os dados', () => {
    const t = buildRunTree([step('s', 0, { label: 'Skill', end: 9 }), step('s1', 1, { parentToolUseId: 't-s' })], false);
    expect(t.steps).toEqual([]);
    expect(t.agents[0]).toMatchObject({ running: false, info: { name: 's', status: 'done' } });
  });
});

describe('mergeRows', () => {
  const a = step('a', 0), b = agent('b', 1), c = step('c', 2);
  const copy = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

  it('nada mudou: devolve a mesma lista', () => {
    const prev = [a, b];
    expect(mergeRows(prev, copy(prev), true)).toBe(prev);
    expect(mergeRows(prev, [copy(b)], false)).toBe(prev);
  });
  it('troca só a linha que mudou e encaixa a nova na ordem', () => {
    const done = { ...copy(b), finishedAt: at(9) };
    const next = mergeRows([a, c], [done], false);
    expect(ids(next)).toEqual(['a', 'b', 'c']);
    expect(next[0]).toBe(a);
    const moved = copy(b);
    moved.data!.agent!.activity = 'lendo';
    expect(mergeRows([a, b, c], [moved], false)[1]).toBe(moved);
  });
  it('na releitura completa, o que sumiu do banco sai', () => {
    expect(ids(mergeRows([a, b, c], [copy(a), copy(c)], true))).toEqual(['a', 'c']);
  });
});
