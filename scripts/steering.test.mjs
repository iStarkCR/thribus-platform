import { afterEach, describe, expect, it, vi } from 'vitest';
import { endsAnswer, makeSteering, makeTail } from './steering.mjs';

const tick = () => new Promise((r) => setTimeout(r, 0));
const msg = (id, extra = {}) => ({ id, session_id: 's', content: id, ...extra });

function setup(prepare = async (m) => `texto ${m.id}`) {
  const lines = [];
  const reads = [];
  const st = makeSteering({ prepare, onRead: (m, into) => reads.push([m.id, into]) });
  const open = () => st.open({ sessionId: 's', msgId: 'M1', write: (l) => lines.push(JSON.parse(l)) });
  return { st, lines, reads, open };
}

describe('mensagem no meio da tarefa', () => {
  it('só entrega com passo em andamento, e conta como lida no eco', async () => {
    const { st, lines, reads, open } = setup();
    const run = open();
    st.wait(msg('M2'));
    await tick();
    expect(lines).toHaveLength(0);
    run.toolStart('t1');
    await tick();
    expect(lines[0].message.content).toBe('texto M2');
    expect(reads).toEqual([]);
    run.echo(lines[0].uuid);
    expect(reads).toEqual([['M2', 'M1']]);
    expect(run.close()).toBe(0);
    expect(st.begin(msg('M2'))).toBe('M1');
    expect(st.begin(msg('M2'))).toBeNull();
  });

  it('entregue e não lida volta a rodar pela raia', async () => {
    const { st, open } = setup();
    const run = open();
    run.toolStart('t1');
    st.wait(msg('M2'));
    await tick();
    expect(run.close()).toBe(1);
    expect(st.begin(msg('M2'))).toBeNull();
  });

  it('passo acaba durante o preparo: segura pra próxima brecha', async () => {
    let release;
    const { st, lines, open } = setup(() => new Promise((r) => { release = r; }));
    const run = open();
    run.toolStart('t1');
    st.wait(msg('M2'));
    run.toolEnd('t1');
    release('tarde');
    await tick();
    expect(lines).toHaveLength(0);
    run.toolStart('t2');
    release('agora');
    await tick();
    expect(lines).toHaveLength(1);
  });

  it('recusada não trava as de trás; voz e outra conversa ficam de fora', async () => {
    const { st, lines, open } = setup(async (m) => (m.id === 'gpt' ? null : m.id));
    const run = open();
    st.wait(msg('gpt'));
    st.wait(msg('voz', { is_voice: true }));
    st.wait(msg('outra', { session_id: 'x' }));
    st.wait(msg('M3'));
    run.toolStart('t1');
    await tick();
    expect(lines.map((l) => l.message.content)).toEqual(['M3']);
  });
});

describe('fim da resposta', () => {
  it('aviso de comando em segundo plano não encerra o pedido', () => {
    const notice = { type: 'result', num_turns: 0, total_cost_usd: 0, result: '', origin: { kind: 'task-notification' } };
    expect(endsAnswer(notice)).toBe(false);
    expect(endsAnswer({ type: 'result', num_turns: 2, total_cost_usd: 0.04, result: 'ok' })).toBe(true);
    expect(endsAnswer({ type: 'result', is_error: true, result: 'limite' })).toBe(true);
    expect(endsAnswer({ type: 'assistant' })).toBe(false);
  });
});

describe('depois da resposta', () => {
  const sys = (subtype, o = {}) => ({ type: 'system', subtype, ...o });
  const answer = { type: 'result', result: 'ok' };
  const followUp = { type: 'result', result: 'mais', origin: { kind: 'task-notification' } };
  const setup = () => { vi.useFakeTimers(); const end = vi.fn(); return { end, tail: makeTail({ end, graceMs: 5000 }) }; };
  const feed = (tail, ...evts) => evts.forEach((e) => tail.event(e));
  afterEach(() => vi.useRealTimers());

  it('comando que não termina não prende a conversa', () => {
    const { end, tail } = setup();
    feed(tail, sys('init'), sys('task_started', { task_id: 'b', task_type: 'local_bash' }), answer);
    vi.advanceTimersByTime(4999);
    expect(end).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(end).toHaveBeenCalledOnce();
  });
  it('espera o subagente e a continuação dele', () => {
    const { end, tail } = setup();
    feed(tail, sys('task_started', { task_id: 'a', task_type: 'local_agent' }), answer, { type: 'assistant', parent_tool_use_id: 't' });
    vi.advanceTimersByTime(600_000);
    expect(end).not.toHaveBeenCalled();
    feed(tail, sys('task_notification', { task_id: 'a' }), sys('init'));
    vi.advanceTimersByTime(60_000); // escrevendo a continuação
    expect(end).not.toHaveBeenCalled();
    feed(tail, followUp);
    vi.advanceTimersByTime(5000);
    expect(end).toHaveBeenCalledOnce();
  });
  it('antes da resposta nada encerra; processo que saiu desarma', () => {
    const { end, tail } = setup();
    feed(tail, followUp);
    vi.advanceTimersByTime(60_000);
    feed(tail, answer);
    tail.stop();
    vi.advanceTimersByTime(60_000);
    expect(end).not.toHaveBeenCalled();
  });
});
