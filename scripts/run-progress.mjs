/**
 * Subagentes e lista de tarefas de uma execução do claude, a partir dos eventos do CLI.
 *
 * O CLI conta o andamento em pedaços: o passo `Agent` diz quem foi chamado, os avisos `task_*`
 * dizem o que ele faz e quando acaba, e a lista só existe como chamadas TaskCreate/TaskUpdate.
 * Aqui isso vira estado, e cada mudança sai por `emit`:
 *   { kind: 'agent', toolUseId, agent, ended }   { kind: 'tasks', items }
 * Um workflow lança os agentes dele sem passar por chamadas, então cada um entra aqui como passo:
 *   { kind: 'tool', toolUseId, parentToolUseId, agent, label, detail, input }
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const MAX_SUMMARY = 4000;
const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

// O rótulo do que o subagente está fazendo vem pronto do CLI, em inglês.
const DOING = [
  [/^Running command$/, 'Rodando comando'], [/^Running task$/, 'Trabalhando'], [/^Running /, 'Rodando: '],
  [/^Reading file$/, 'Lendo arquivo'], [/^Reading /, 'Lendo '],
  [/^Writing file$/, 'Escrevendo arquivo'], [/^Writing /, 'Escrevendo '],
  [/^Editing (file|notebook)$/, 'Editando arquivo'], [/^Editing (notebook )?/, 'Editando '],
  [/^Searching the web$/, 'Pesquisando na web'], [/^Searching$/, 'Procurando'], [/^Searching for /, 'Procurando '],
  [/^Finding files$/, 'Procurando arquivos'], [/^Finding /, 'Procurando '],
  [/^Fetching web page$/, 'Abrindo página'], [/^Fetching /, 'Abrindo '], [/^Monitoring:? ?/, 'Acompanhando '],
];
function doing(text) {
  const s = clip(text, 200);
  const [from, to] = DOING.find(([re]) => re.test(s)) ?? [];
  return (from ? s.replace(from, to).trim() : s) || null;
}

/** No máximo um `send` a cada `ms`; a última mudança sempre sai. */
function paced(ms, send) {
  let timer = null;
  let last = -Infinity;
  const now = () => { clearTimeout(timer); timer = null; last = Date.now(); send(); };
  return {
    now,
    push() {
      if (timer) return;
      const wait = last + ms - Date.now();
      if (wait <= 0) now();
      else timer = setTimeout(now, wait);
    },
    flush() { if (timer) now(); },
    /** Este estado já foi gravado por outro caminho. */
    sent() { clearTimeout(timer); timer = null; last = Date.now(); },
  };
}

/** Tarefas que a conversa já tinha: o CLI guarda uma por arquivo. Pasta ausente = nenhuma. */
export function savedTasks(sessionId, home) {
  const dir = join(home, '.claude', 'tasks', String(sessionId));
  try {
    return readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => {
      try { return JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch { return null; }
    }).filter((t) => t?.id && t.subject && !t.metadata?._internal);
  } catch { return []; }
}

const textOf = (content) => (typeof content === 'string' ? content
  : Array.isArray(content) ? content.map((c) => (typeof c === 'string' ? c : c?.text ?? '')).join('\n') : '');
const firstText = (content) => (Array.isArray(content) ? textOf(content.slice(0, 1)) : textOf(content)).trim();

const AGENT = new Set(['Agent', 'Task']);
const LIST = new Set(['TaskCreate', 'TaskUpdate', 'TaskList', 'TodoWrite']);
const ENDED = { completed: 'done', failed: 'error', killed: 'stopped', stopped: 'stopped' };
const STATUS = new Set(['pending', 'in_progress', 'completed']);

export function makeProgress({ emit, loadTasks = () => [], agentMs = 2000, tasksMs = 500 }) {
  // ── Subagentes ──────────────────────────────────────────────────────────────
  const agents = new Map(); // id do passo → { agent, ended, called, pace }
  const byTask = new Map(); // task_id → id do passo
  const rows = new Set(); // passos que o painel já conhece: antes disso não há o que atualizar

  function open(id, { name, type } = {}) {
    let a = agents.get(id);
    if (!a) {
      a = {
        id, ended: false, called: false,
        agent: { name: clip(name, 160) || 'Subagente', type: type || null, status: 'running', activity: null, tokens: null, tools: null, ms: null, summary: null },
        pace: paced(agentMs, () => { if (rows.has(id)) emit({ kind: 'agent', toolUseId: id, agent: { ...a.agent }, ended: a.ended }); }),
      };
      agents.set(id, a);
    }
    if (type) a.agent.type = type;
    return a;
  }
  function usage(a, u) {
    if (!u) return;
    a.agent.tokens = u.total_tokens ?? a.agent.tokens;
    a.agent.tools = u.tool_uses ?? a.agent.tools;
    a.agent.ms = u.duration_ms ?? a.agent.ms;
  }
  function finish(a, status, summary) {
    a.ended = true;
    Object.assign(a.agent, { status, activity: null, summary: summary ? String(summary).trim().slice(0, MAX_SUMMARY) : a.agent.summary });
    a.pace.now();
  }

  // ── Workflow ────────────────────────────────────────────────────────────────
  const WORKER = { done: 'done', error: 'error' };
  // Agente com resposta estruturada devolve JSON, cortado pelo CLI.
  const preview = (t) => (/^\s*[[{]/.test(t ?? '') ? `\`\`\`json\n${t}\n\`\`\`` : t);
  /** Situação de cada agente do workflow. O CLI manda a lista inteira, e só quando ela muda. */
  function onWorkers(flow, evt) {
    const workers = (evt.workflow_progress ?? []).filter((w) => w.type === 'workflow_agent');
    if (!workers.length) return;
    for (const w of workers) {
      const id = `${flow.id}:${w.index}`;
      const isNew = !agents.has(id);
      const a = open(id, { name: w.label });
      const before = JSON.stringify(a.agent);
      // Workflow parado ou quebrado leva junto quem rodava: o CLI manda como erro.
      const status = w.endedWithRun ? 'stopped' : WORKER[w.state];
      usage(a, { total_tokens: w.tokens, tool_uses: w.toolCalls, duration_ms: w.durationMs });
      if (!status) {
        const again = a.ended; // falhou e o CLI tentou de novo
        a.ended = false;
        Object.assign(a.agent, { status: 'running', activity: w.startedAt ? clip(w.lastToolSummary || w.lastToolName, 200) || null : 'Na fila', ...(again && { summary: null }) });
      }
      if (isNew) {
        emit({ kind: 'tool', toolUseId: id, parentToolUseId: flow.id, agent: { ...a.agent }, label: 'Agent', detail: a.agent.name, input: w.promptPreview });
        rows.add(id);
        a.pace.sent();
      }
      if (status) { if (!a.ended) finish(a, status, status === 'stopped' ? null : w.error || preview(w.resultPreview)); }
      else if (!isNew && JSON.stringify(a.agent) !== before) a.pace.push(); // a lista vem inteira: quase ninguém mudou
    }
    const ready = workers.filter((w) => WORKER[w.state]).length;
    const phase = workers.findLast((w) => !WORKER[w.state])?.phaseTitle;
    flow.agent.activity = clip([phase, `${ready} de ${workers.length} agentes prontos`].filter(Boolean).join(' · '), 200);
  }

  function onTask(evt) {
    if (evt.subtype === 'task_started') {
      if (evt.task_type === 'local_workflow') {
        const flow = open(evt.tool_use_id ?? evt.task_id, { name: evt.description || evt.workflow_name, type: 'workflow' });
        flow.workers = true;
        byTask.set(evt.task_id, flow.id);
        flow.pace.now();
        return;
      }
      if (evt.task_type !== 'local_agent') return; // comando em segundo plano usa os mesmos avisos
      // Subagente retomado (SendMessage) volta com o mesmo task_id: segue no passo em que nasceu.
      const a = open(byTask.get(evt.task_id) ?? evt.tool_use_id ?? evt.task_id, { name: evt.description, type: evt.subagent_type });
      byTask.set(evt.task_id, a.id);
      if (!a.ended) return;
      a.ended = false;
      a.agent.status = 'running';
      a.pace.now();
      return;
    }
    const a = agents.get(byTask.get(evt.task_id));
    if (!a) return;
    if (a.workers) onWorkers(a, evt);
    if (evt.subtype === 'task_progress') {
      usage(a, evt.usage);
      if (a.workers) { a.pace.push(); return; }
      const activity = doing(evt.summary || evt.description);
      a.agent.activity = activity === a.agent.name ? null : activity; // ferramenta sem rótulo: o CLI repete o nome
      a.pace.push();
    } else if (evt.subtype === 'task_updated') {
      const status = ENDED[evt.patch?.status];
      if (!status || a.ended) return;
      a.agent.status = status;
      if (evt.patch.error) a.agent.summary = String(evt.patch.error).slice(0, MAX_SUMMARY);
      a.pace.push(); // o aviso de fim vem logo atrás, com o relatório
    } else if (evt.subtype === 'task_notification') {
      const status = ENDED[evt.status] ?? 'done';
      usage(a, evt.usage);
      if (a.workers) for (const [id, w] of agents) if (id.startsWith(`${a.id}:`) && !w.ended) finish(w, 'stopped', null);
      // Parado, ou workflow que acabou bem: o texto é só a descrição de novo.
      finish(a, status, status === 'stopped' || (a.workers && status === 'done') ? null : evt.summary);
    }
  }

  /** Skill que roda à parte (`context: fork`): o relatório só vem no retorno, o aviso de fim traz o nome dela. */
  const forked = (evt) => evt.tool_use_result?.status === 'forked';
  /** O retorno do passo só diz que o subagente foi pra segundo plano? */
  function launched(a, evt, b) {
    if (b.is_error || forked(evt)) return false;
    const status = evt.tool_use_result?.status;
    return !a.called || (status ? status !== 'completed' : /^Async agent launched/.test(firstText(b.content)));
  }
  const reportOf = (a, evt, b) => (forked(evt) && firstText(evt.tool_use_result.result)) || firstText(evt.tool_use_result?.content)
    || (a.ended && a.agent.summary) || firstText(b.content);

  // ── Lista de tarefas ────────────────────────────────────────────────────────
  const tasks = new Map(); // id → { id, text, active, status, at, touched }
  const calls = new Map(); // id do passo → { name, input, order }
  let todos = null; // TodoWrite manda a lista inteira
  let clock = 0;
  let shown = '[]';
  const items = () => todos ?? [...tasks.values()].sort((x, y) => x.id.localeCompare(y.id, 'en', { numeric: true }))
    .map(({ id, text, active, status }) => ({ id, text, active, status }));
  const list = paced(tasksMs, () => {
    const now = items();
    const key = JSON.stringify(now);
    if (key === shown) return;
    shown = key;
    emit({ kind: 'tasks', items: now });
  });
  const add = (t, order = 0) => tasks.set(String(t.id), {
    id: String(t.id), text: clip(t.subject, 300), active: clip(t.activeForm, 300) || null,
    status: STATUS.has(t.status) ? t.status : 'pending', at: { created: order }, touched: clock,
  });

  /** Tarefa de uma mensagem anterior: traz junto o que ainda está em aberto, não o que já tinha acabado. */
  function recall(id, sessionId) {
    for (const t of loadTasks(sessionId)) {
      if (!tasks.has(String(t.id)) && (t.status !== 'completed' || String(t.id) === id)) add(t);
    }
  }
  function update({ input, order }, sessionId) {
    const id = String(input?.taskId ?? '');
    if (input.status === 'deleted') { tasks.delete(id); return; }
    if (!tasks.has(id)) recall(id, sessionId);
    const t = tasks.get(id);
    if (!t) return;
    // Em lote, os retornos chegam fora de ordem: vale a ordem em que foram pedidos.
    const set = (field, value) => { if (value && order > (t.at[field] ?? 0)) { t[field] = value; t.at[field] = order; } };
    set('status', STATUS.has(input.status) && input.status);
    set('text', clip(input.subject, 300));
    set('active', clip(input.activeForm, 300));
    t.touched = clock;
  }
  function reread(call, evt, b) {
    const found = evt.tool_use_result?.tasks
      ?? [...textOf(b.content).matchAll(/^#(\S+) \[(\w+)\]/gm)].map(([, id, status]) => ({ id, status }));
    const waiting = new Set([...calls.values()].filter((c) => c.name === 'TaskUpdate').map((c) => String(c.input?.taskId)));
    for (const row of found) {
      const t = tasks.get(String(row.id));
      // A leitura pode ser de antes de uma mudança pedida junto com ela: nesse caso não vale.
      if (t && STATUS.has(row.status) && t.touched < call.order && !waiting.has(t.id)) t.status = row.status;
    }
  }
  function onListResult(evt, b) {
    const call = calls.get(b.tool_use_id);
    if (!call) return;
    calls.delete(b.tool_use_id);
    clock++;
    const text = textOf(b.content);
    if (b.is_error || evt.tool_use_result?.success === false || /^Task not found/i.test(text)) return;
    if (call.name === 'TaskCreate') {
      const id = evt.tool_use_result?.task?.id ?? /Task #(\S+) created/.exec(text)?.[1];
      if (id) add({ ...call.input, id, status: 'pending' }, call.order);
    } else if (call.name === 'TaskUpdate') update(call, evt.session_id);
    else if (call.name === 'TaskList') reread(call, evt, b);
    else if (!evt.parent_tool_use_id && Array.isArray(call.input?.todos)) { // no TodoWrite cada agente tem a sua
      todos = call.input.todos.map((t, i) => ({
        id: String(i + 1), text: clip(t.content, 300), active: clip(t.activeForm, 300) || null, status: STATUS.has(t.status) ? t.status : 'pending',
      }));
    }
    list.push();
  }

  return {
    /** Alimentar com todo evento do CLI, antes de tratar o evento. */
    event(evt) {
      if (evt.type === 'system') { onTask(evt); return; }
      const content = Array.isArray(evt.message?.content) ? evt.message.content : [];
      if (evt.type === 'assistant') {
        for (const b of content) {
          if (b?.type !== 'tool_use') continue;
          rows.add(b.id);
          if (AGENT.has(b.name)) {
            const a = open(b.id, { name: b.input?.description, type: b.input?.subagent_type });
            a.called = true;
            a.pace.sent(); // o passo nasce já com este estado (agentOf)
          } else if (LIST.has(b.name)) calls.set(b.id, { name: b.name, input: b.input ?? {}, order: ++clock });
        }
      } else if (evt.type === 'user') {
        for (const b of content) {
          if (b?.type !== 'tool_result') continue;
          onListResult(evt, b);
          const a = agents.get(b.tool_use_id);
          if (!a || (a.ended && !forked(evt)) || launched(a, evt, b)) continue;
          const r = evt.tool_use_result ?? {};
          usage(a, { total_tokens: r.totalTokens, tool_uses: r.totalToolUseCount, duration_ms: r.totalDurationMs });
          finish(a, b.is_error ? 'error' : 'done', reportOf(a, evt, b));
        }
      }
    },
    /** Estado do subagente deste passo, pra gravar junto com ele; undefined = passo comum. */
    agentOf(toolUseId) {
      const a = agents.get(toolUseId);
      return a && { ...a.agent };
    },
    /** O que guardar como resultado do passo: undefined = o de sempre; null = nada, o subagente só foi lançado. */
    resultOf(evt, b) {
      const a = agents.get(b.tool_use_id);
      if (!a) return undefined;
      return launched(a, evt, b) ? null : reportOf(a, evt, b).slice(0, MAX_SUMMARY);
    },
    /** A execução acabou (ou foi parada): ninguém mais avisa o fim de quem ficou rodando. */
    close() {
      list.flush();
      for (const a of agents.values()) {
        if (!a.ended) finish(a, a.agent.status === 'running' ? 'stopped' : a.agent.status, null);
      }
    },
  };
}
