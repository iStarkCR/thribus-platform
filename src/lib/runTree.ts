/** Linhas de run_events → o que a tela mostra: lista de tarefas, subagentes com os passos de cada um, passos do principal. */
import type { AgentInfo, RunEvent, TaskItem } from '@/services/runEvents';

export interface StepGroup {
  steps: RunEvent[];
  /** Fim de cada passo, na mesma posição de `steps`. null = ainda rodando ou sem fim conhecido. */
  ends: (string | null)[];
  agents: AgentNode[];
}
export interface AgentNode extends StepGroup {
  row: RunEvent;
  info: AgentInfo;
  running: boolean;
}
export interface RunTree extends StepGroup {
  tasks: TaskItem[] | null;
  /** Último passo do agente principal. Chamar um subagente conta; o que o subagente faz, não. */
  latest: RunEvent | null;
  /** Subagentes em qualquer nível: todos, e os que estão rodando. Workflow não conta: contam os agentes dele. */
  total: number;
  working: number;
}

// A lista de tarefas já mostra o efeito destas chamadas: como passo, seriam só ruído.
const TASK_TOOLS = new Set(['TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet', 'TodoWrite']);

// Ferramenta que abriu passos próprios sem mandar o resumo do subagente (ex.: skill que roda à parte).
const infoFromRow = (e: RunEvent): AgentInfo => ({
  name: e.detail || e.label || 'Subagente', type: null, status: e.finishedAt ? 'done' : 'running',
  activity: null, tokens: null, tools: null, ms: null, summary: null,
});

/** `live`: a execução ainda está em andamento; sem ela, ninguém conta como rodando. */
export function buildRunTree(events: RunEvent[], live: boolean): RunTree {
  const parents = new Set(events.map((e) => e.parentToolUseId));
  const nodes = new Map<string, AgentNode>();
  for (const e of events) {
    if (!e.toolUseId || !(e.data?.agent || parents.has(e.toolUseId))) continue;
    const info = e.data?.agent ?? infoFromRow(e);
    nodes.set(e.toolUseId, { row: e, info, running: live && info.status === 'running', steps: [], ends: [], agents: [] });
  }

  const people = [...nodes.values()].filter((n) => n.info.type !== 'workflow');
  const tree: RunTree = {
    tasks: null, steps: [], ends: [], agents: [], latest: null,
    total: people.length, working: people.filter((n) => n.running).length,
  };
  let lastTaskCall: RunEvent | null = null;
  for (const e of events) {
    if (e.kind === 'tasks') {
      tree.tasks = e.data?.items?.length ? e.data.items : null;
      continue;
    }
    const isTaskCall = TASK_TOOLS.has(e.label ?? '');
    const group = (e.parentToolUseId && nodes.get(e.parentToolUseId)) || tree;
    // Passo sem fim registrado termina quando o próximo do MESMO grupo começa.
    if (group.steps.length) group.ends[group.steps.length - 1] ??= e.createdAt;
    const node = e.toolUseId ? nodes.get(e.toolUseId) : undefined;
    if (node) group.agents.push(node);
    else if (!isTaskCall) {
      group.steps.push(e);
      group.ends.push(e.finishedAt);
    }
    if (!e.parentToolUseId) {
      if (isTaskCall) lastTaskCall = e;
      else tree.latest = e;
    }
  }
  tree.latest ??= lastTaskCall;
  return tree;
}

const sameRow = (a: RunEvent, b: RunEvent) =>
  (Object.keys(b) as (keyof RunEvent)[]).every((k) => (k === 'data' ? JSON.stringify(a.data) === JSON.stringify(b.data) : a[k] === b[k]));

/**
 * Junta as linhas relidas às que já estavam na tela. Linha que não mudou continua sendo o
 * mesmo objeto (e a lista também), senão cada passo novo redesenharia todos os outros.
 * `full`: `rows` é a lista inteira, então o que não veio saiu.
 */
export function mergeRows(prev: RunEvent[], rows: RunEvent[], full: boolean): RunEvent[] {
  const known = new Map(prev.map((e) => [e.id, e]));
  const fresh = rows.map((r) => {
    const old = known.get(r.id);
    return old && sameRow(old, r) ? old : r;
  });
  let next = fresh;
  if (!full) {
    for (const e of fresh) known.set(e.id, e);
    next = [...known.values()].sort((a, b) => a.seq - b.seq || Date.parse(a.createdAt) - Date.parse(b.createdAt));
  }
  return next.length === prev.length && next.every((e, i) => e === prev[i]) ? prev : next;
}
