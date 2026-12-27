import { describe, expect, it } from 'vitest';
import { makeAskRelay, toQuestions } from './ask-relay.mjs';

// Tabela de mentira: o bastante do cliente do Supabase pra insert/select/update por id.
function fakeDb({ fail } = {}) {
  const rows = [];
  const from = () => {
    const where = [];
    let patch = null;
    let inserted = null;
    const hit = () => rows.filter((r) => where.every(([k, v]) => r[k] === v));
    const q = {
      insert(r) { if (!fail) { inserted = { id: String(rows.length + 1), status: 'pending', answers: null, ...r }; rows.push(inserted); } return q; },
      update(p) { patch = p; return q; },
      select() { return q; },
      eq(k, v) { where.push([k, v]); return q; },
      single: async () => (fail ? { error: { message: fail } } : { data: inserted }),
      maybeSingle: async () => ({ data: hit()[0] ?? null }),
      then(ok) { const h = hit(); if (patch) h.forEach((r) => Object.assign(r, patch)); return Promise.resolve({ data: h }).then(ok); },
    };
    return q;
  };
  return { rows, from };
}
const args = { perguntas: [{ pergunta: 'Qual conta?', titulo: 'Conta', opcoes: [{ texto: 'A', detalhe: 'x' }, { texto: 'B' }] }] };
async function start(sb, o = {}) {
  const ctx = { sessionId: 's', messageId: 'm', userId: 'u', agentId: 'a', hold: { waiting: 0 } };
  const run = await makeAskRelay({ sb, timeoutMs: 2000, pollMs: 10, ...o }).open(ctx);
  const { url, headers } = JSON.parse(run.mcpConfig).mcpServers.charles;
  const ctl = new AbortController();
  const res = fetch(url, { method: 'POST', signal: ctl.signal, headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'perguntar', arguments: args } }) })
    .then((r) => r.text()).then((t) => JSON.parse(/^data: (.*)$/m.exec(t)[1]).result);
  res.catch(() => {});
  return { ctx, res, ctl };
}

describe('ask-relay', () => {
  it('espera, para o relógio e devolve a resposta', async () => {
    const sb = fakeDb();
    const { ctx, res } = await start(sb);
    await expect.poll(() => ctx.hold.waiting).toBe(1);
    expect(sb.rows[0]).toMatchObject({ session_id: 's', message_id: 'm', user_id: 'u', status: 'pending' });
    Object.assign(sb.rows[0], { status: 'answered', answers: [{ question: 'Qual conta?', answer: 'B' }] });
    expect((await res).content[0].text).toContain('→ B');
    expect(ctx.hold.waiting).toBe(0);
  });
  it('sem resposta no prazo: expira e manda seguir com o resto', async () => {
    const sb = fakeDb();
    const { ctx, res } = await start(sb, { timeoutMs: 60 });
    const r = await res;
    expect(r.isError).toBeUndefined();
    expect(r.content[0].text).toContain('conclua todo o resto');
    expect(sb.rows[0].status).toBe('expired');
    expect(ctx.hold.waiting).toBe(0);
  });
  it('parou a execução: a pergunta some do painel', async () => {
    const sb = fakeDb();
    const { ctx, ctl } = await start(sb);
    await expect.poll(() => ctx.hold.waiting).toBe(1);
    ctl.abort();
    await expect.poll(() => sb.rows[0].status).toBe('cancelled');
    await expect.poll(() => ctx.hold.waiting).toBe(0);
  });
  it('banco sem a tabela: erro claro, sem travar', async () => {
    const { ctx, res } = await start(fakeDb({ fail: 'relation does not exist' }));
    expect((await res).isError).toBe(true);
    expect(ctx.hold.waiting).toBe(0);
  });
  it('normaliza as perguntas', () => {
    expect(toQuestions({ perguntas: [{ pergunta: ' x ', opcoes: ['A', { texto: '' }] }] })).toEqual([{ question: 'x', header: '', multiSelect: false, options: [{ label: 'A', description: '' }] }]);
    expect(() => toQuestions({})).toThrow('faltou a pergunta');
  });
});
