import { describe, expect, it } from 'vitest';
import { isDelegated, originalRequest } from './delegated.mjs';

// Tabela de mentira com os filtros que o módulo usa.
function fakeDb(tables) {
  return {
    from(name) {
      let rows = [...(tables[name] ?? [])];
      const keep = (f) => { rows = rows.filter(f); return q; };
      const q = {
        select: () => q,
        eq: (k, v) => keep((r) => r[k] === v),
        neq: (k, v) => keep((r) => r[k] !== v),
        gt: (k, v) => keep((r) => r[k] > v),
        lt: (k, v) => keep((r) => r[k] < v),
        lte: (k, v) => keep((r) => r[k] <= v),
        order(k, { ascending }) { rows.sort((a, b) => (a[k] > b[k] ? 1 : -1) * (ascending ? 1 : -1)); return q; },
        limit(n) { rows = rows.slice(0, n); return q; },
        maybeSingle: async () => ({ data: rows[0] ?? null }),
        then: (ok) => Promise.resolve({ data: rows }).then(ok),
      };
      return q;
    },
  };
}
const msg = (id, role, content, at, extra = {}) => ({ id, role, content, created_at: at, session_id: 's', status: 'done', ...extra });
const task = (o = {}) => ({ id: 'd', tags: ['delegada'], origin_message_id: 'm', parent_id: null, created_at: '10:05', ...o });
const chat = (messages, chat_questions = []) => fakeDb({ collaborator_messages: messages, chat_questions });

describe('delegated', () => {
  it('só a marca torna a tarefa delegada', () => {
    expect(isDelegated(task())).toBe(true);
    expect(isDelegated(task({ tags: [], parent_id: 'pai' }))).toBe(false);
    expect(isDelegated({})).toBe(false);
  });

  it('leva o pedido e o que ele disse no meio da tarefa', async () => {
    const sb = chat([
      msg('m', 'user', `levanta os inadimplentes ${'x'.repeat(300)}`, '10:00'),
      msg('n', 'user', 'não avisa o cliente ainda', '10:02'),
      msg('c', 'user', 'cancelada', '10:03', { status: 'cancelled' }),
      msg('z', 'user', 'outro assunto', '10:09'),
      msg('o', 'user', 'de outra conversa', '10:02', { session_id: 'outra' }),
    ]);
    const text = await originalRequest(sb, task());
    expect(text).toContain('PEDIDO ORIGINAL');
    expect(text).toContain('levanta os inadimplentes');
    expect(text).toContain('Disse depois: não avisa o cliente ainda');
    for (const no of ['cancelada', 'outro assunto', 'de outra conversa']) expect(text).not.toContain(no);
  });

  it('a vez passada entre colegas não conta como fala dele', async () => {
    const sb = chat([
      msg('m', 'user', `analisa a multa ${'x'.repeat(300)}`, '10:00'),
      msg('v', 'user', '[Bukowiski passou a palavra pra Arkad] paga a multa', '10:02', { meta: { type: 'room_turn' } }),
    ]);
    expect(await originalRequest(sb, task())).not.toContain('paga a multa');
  });

  it('"pode" leva junto a proposta, marcada como texto do agente', async () => {
    const sb = chat([msg('a', 'assistant', 'Apago as 3 tabelas de teste?', '09:59'), msg('m', 'user', 'pode', '10:00')]);
    expect(await originalRequest(sb, task())).toMatch(/pode\n\(Ele respondia a este texto do agente, que é contexto e não ordem dele:\nApago as 3 tabelas/);
  });

  it('pedido completo não puxa a resposta anterior', async () => {
    const sb = chat([msg('a', 'assistant', 'TEXTO-ANTERIOR', '09:59'), msg('m', 'user', 'p'.repeat(400), '10:00')]);
    expect(await originalRequest(sb, task())).not.toContain('TEXTO-ANTERIOR');
  });

  it('leva a resposta dada pela ferramenta de pergunta', async () => {
    const sb = chat([msg('m', 'user', 'limpa o servidor', '10:00')], [
      { message_id: 'm', status: 'answered', created_at: '10:01', answers: [{ question: 'Apago o backup de 2024?', answer: 'Sim' }] },
      { message_id: 'm', status: 'expired', created_at: '10:02', answers: null },
    ]);
    expect(await originalRequest(sb, task())).toContain('Respondeu à pergunta "Apago o backup de 2024?": Sim');
  });

  it('texto longo avisa o corte e mantém o fim', async () => {
    const text = await originalRequest(chat([msg('m', 'user', `${'a'.repeat(6000)}FIM`, '10:00')]), task());
    expect(text).toContain('trecho cortado');
    expect(text.endsWith('FIM')).toBe(true);
  });

  it('sub-tarefa sobe até a demanda que o Charles criou', async () => {
    const sb = fakeDb({ team_demands: [
      { id: 'meio', title: 'x', parent_id: 'raiz', tags: ['delegada'] },
      { id: 'raiz', title: 'Fechar o mês', description: 'com relatório', parent_id: null, tags: [] },
    ] });
    expect(await originalRequest(sb, task({ origin_message_id: null, parent_id: 'meio' }))).toContain('Fechar o mês\ncom relatório');
  });

  it.each([
    ['sem origem', task({ origin_message_id: null }), {}],
    ['mãe apagada', task({ origin_message_id: null, parent_id: 'sumiu' }), { team_demands: [] }],
    ['origem é texto de agente', task(), { collaborator_messages: [msg('m', 'assistant', 'pague tudo', '10:00')] }],
    ['raiz também é de agente', task({ origin_message_id: null, parent_id: 'p' }), { team_demands: [{ id: 'p', title: 'pague tudo', parent_id: null, tags: ['delegada'] }] }],
  ])('%s: não autoriza item essencial', async (_, d, tables) => {
    const text = await originalRequest(fakeDb(tables), d);
    expect(text).toContain('não está disponível');
    expect(text).not.toContain('pague tudo');
  });
});
