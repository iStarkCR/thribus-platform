import { describe, expect, it } from 'vitest';
import { makeSteering } from './steering.mjs';
import { canMove, demandText, runningNote } from './to-team.mjs';

describe('tarefa do chat que vai pro time', () => {
  it('título na primeira linha; contexto só do que foi dito', () => {
    const { title, description } = demandText({
      body: '\n Auditar RLS \nem todas as tabelas', reply: 'qual banco?',
      recent: [{ who: 'Charles', text: 'oi\n\ntudo' }, { who: 'Bukowiski', text: '  ' }],
    });
    expect(title).toBe('Auditar RLS');
    expect(description).toContain('respondendo a: "qual banco?"');
    expect(description).toContain('Charles: oi tudo');
    expect(description).not.toContain('Bukowiski:');
  });

  it('só passa com o Claude rodando numa sessão conhecida do painel', () => {
    const ok = { requested: true, engine: 'claude', source: 'panel', sessionId: 's' };
    expect(canMove(ok)).toBe('yes');
    expect(canMove({ ...ok, requested: false })).toBe('no');
    expect(canMove({ ...ok, sessionId: null })).toBe('wait');
    expect(canMove({ ...ok, engine: 'gpt' })).toBe('unavailable');
    expect(canMove({ ...ok, source: 'claude_code' })).toBe('unavailable');
  });

  it('o aviso do chat diz que a tarefa continua', () => {
    expect(runningNote('X')).toMatch(/"X".*CONTINUA rodando/s);
  });

  it('depois da passagem, o chat não entrega mais nada pra tarefa; o já entregue conta como lido', async () => {
    const lines = [];
    const reads = [];
    const st = makeSteering({ prepare: async (m) => m.id, onRead: (m, into) => reads.push([m.id, into]) });
    const run = st.open({ sessionId: 's', msgId: 'M1', write: (l) => lines.push(l) });
    run.toolStart('t');
    st.wait({ id: 'M2', session_id: 's' });
    await new Promise((r) => setTimeout(r, 0));
    st.detach('s');
    expect(reads).toEqual([['M2', 'M1']]);
    st.wait({ id: 'M3', session_id: 's' });
    run.toolStart('t2');
    await new Promise((r) => setTimeout(r, 0));
    expect(lines).toHaveLength(1);
    expect(st.begin({ id: 'M2', session_id: 's' })).toBe('M1');
    expect(st.begin({ id: 'M3', session_id: 's' })).toBeNull();
    expect(run.close()).toBe(0);
  });
});
