import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { otherChat, rankChats } from './otherChat';

type Row = Record<string, unknown>;
const SITE = '11111111-0000-4000-8000-000000000001';
const LOJA = '22222222-0000-4000-8000-000000000002';
const AQUI = '33333333-0000-4000-8000-000000000003';
const now = new Date().toISOString();
const chat = (id: string, title: string, over: Row = {}): Row => ({ id, title, agent_id: `ag-${title}`, user_id: 'u', source: 'panel', archived_at: null, updated_at: now, ...over });
const said = (session_id: string, content: string, over: Row = {}): Row => ({ id: `m${Math.random()}`, session_id, role: 'user', content, status: 'done', error: null, created_at: now, started_at: null, meta: null, ...over });

/** O bastante do cliente do Supabase: filtra de verdade, para o teste pegar conversa de outro dono. */
function fakeDb(tables: Record<string, Row[]>) {
  const from = (name: string) => {
    let rows = [...(tables[name] ??= [])];
    let patch: Row | null = null;
    const q: Record<string, unknown> = {};
    const keep = (f: (r: Row) => boolean) => { rows = rows.filter(f); return q; };
    Object.assign(q, {
      select: () => q,
      eq: (k: string, v: unknown) => keep((r) => r[k] === v),
      neq: (k: string, v: unknown) => keep((r) => r[k] !== v),
      is: (k: string, v: unknown) => keep((r) => (r[k] ?? null) === v),
      in: (k: string, v: unknown[]) => keep((r) => v.includes(r[k])),
      gt: (k: string, v: string) => keep((r) => String(r[k]) > v),
      or: (s: string) => { const w = s.split(',').map((x) => x.split('%')[1].toLowerCase()); return keep((r) => w.some((x) => String(r.title).toLowerCase().includes(x))); },
      order: (k: string, o: { ascending: boolean }) => { rows.sort((a, b) => String(a[k]).localeCompare(String(b[k])) * (o.ascending ? 1 : -1)); return q; },
      limit: (n: number) => { rows = rows.slice(0, n); return q; },
      insert: (r: Row) => { const row = { id: 'novo', ...r }; tables[name].push(row); rows = [row]; return q; },
      update: (p: Row) => { patch = p; return q; },
      single: async () => ({ data: rows[0], error: null }),
      then: (ok: (v: unknown) => unknown) => { if (patch) rows.forEach((r) => Object.assign(r, patch)); return Promise.resolve({ data: rows, error: null }).then(ok); },
    });
    return q;
  };
  return { from } as unknown as SupabaseClient;
}
const base = () => ({
  chat_sessions: [chat(SITE, 'Site novo'), chat(LOJA, 'Loja de exemplo'), chat(AQUI, 'Site novo, dúvidas')],
  collaborator_messages: [said(SITE, 'Troca o rodapé'), said(LOJA, 'Qual a cor do botão?')] as Row[],
  chat_questions: [] as Row[], run_events: [] as Row[], team_demands: [] as Row[],
});
const ctx = { userId: 'u', currentId: AQUI, currentTitle: 'Planilha' };
const run = (t: Record<string, Row[]>, args: Row, over: Row = {}) => otherChat(fakeDb(t), { ...ctx, ...over }, args);

describe('achar a conversa', () => {
  const c = (id: string, title: string, asks: string[] = []) => ({ id, title, agent_id: 'a', updated_at: now, asks });
  it('ignora acento, caixa e palavras vazias', () => {
    expect(rankChats('o pedido da COBRANCA', [c('1', 'Cobrança'), c('2', 'Site')]).sure?.id).toBe('1');
  });
  it('duas parecidas: não escolhe', () => {
    const r = rankChats('site', [c('1', 'Site novo'), c('2', 'Site antigo')]);
    expect(r.sure).toBe(null);
    expect(r.list).toHaveLength(2);
  });
  it('mais palavras desempatam', () => {
    expect(rankChats('site antigo', [c('1', 'Site novo'), c('2', 'Site antigo')]).sure?.id).toBe('2');
  });
  it('só o conteúdo bate: mostra, mas não age sozinha', () => {
    const r = rankChats('rodapé', [c('1', 'Site', ['troca o rodapé'])]);
    expect(r.list).toHaveLength(1);
    expect(r.sure).toBe(null);
  });
});

describe('andamento', () => {
  it('conta o que está rodando, os passos e a pergunta em aberto', async () => {
    const t = base();
    t.collaborator_messages.push(said(LOJA, 'Muda o botão', { id: 'job', status: 'processing', started_at: now }));
    t.run_events.push({ ref_id: 'job', kind: 'tool', seq: 1, label: 'Edit', detail: 'botao.tsx' });
    t.chat_questions.push({ session_id: LOJA, status: 'pending', expires_at: '9999', questions: [{ question: 'Azul ou verde?' }] });
    const { text, sent } = await run(t, { acao: 'andamento', assunto: 'loja' });
    expect(sent).toBeUndefined();
    expect(text).toContain('Conversa "Loja de exemplo"');
    expect(text).toContain('no pedido "Muda o botão"');
    expect(text).toContain('Edit: botao.tsx');
    expect(text).toContain('Azul ou verde?');
  });
  it('nada rodando: diz isso e traz a última resposta', async () => {
    const t = base();
    t.collaborator_messages.push(said(LOJA, 'Pronto, ficou verde.', { role: 'assistant', created_at: '9999' }));
    const { text } = await run(t, { acao: 'andamento', assunto: 'loja' });
    expect(text).toContain('nada rodando agora');
    expect(text).toContain('ficou verde');
  });
});

describe('pedir', () => {
  it('entrega na conversa certa, com o agente dela e a origem', async () => {
    const t = base();
    const { text, sent } = await run(t, { acao: 'pedir', assunto: 'loja', pedido: 'Deixa o botão azul' });
    expect(t.collaborator_messages[t.collaborator_messages.length - 1]).toMatchObject({
      session_id: LOJA, agent_id: 'ag-Loja de exemplo', user_id: 'u', role: 'user', status: 'pending', content: 'Deixa o botão azul',
      is_voice: false, meta: { from_chat: { id: AQUI, title: 'Planilha' } },
    });
    expect(sent).toMatchObject({ sessionId: LOJA, title: 'Loja de exemplo' });
    expect(text).toContain('"Loja de exemplo"');
  });
  it('na dúvida não entrega; com o código, entrega', async () => {
    const t = base();
    t.chat_sessions.push(chat('44444444-0000-4000-8000-000000000004', 'Site antigo'));
    const before = t.collaborator_messages.length;
    const r = await run(t, { acao: 'pedir', assunto: 'site', pedido: 'Troca a fonte' });
    expect(r.text).toContain('Nada foi feito');
    expect(r.text).toContain('Site antigo');
    expect(t.collaborator_messages).toHaveLength(before);
    const ok = await run(t, { acao: 'pedir', assunto: 'site', conversa_id: SITE.slice(0, 8), pedido: 'Troca a fonte' });
    expect(ok.sent?.sessionId).toBe(SITE);
  });
  it('nunca alcança a conversa atual, a de outra pessoa nem a arquivada', async () => {
    const t = base();
    t.chat_sessions.push(chat('55555555-0000-4000-8000-000000000005', 'Contrato', { user_id: 'outro' }), chat('66666666-0000-4000-8000-000000000006', 'Contrato velho', { archived_at: now }));
    for (const conversa_id of [undefined, '55555555', '66666666', AQUI]) {
      const r = await run(t, { acao: 'pedir', assunto: 'contrato', conversa_id, pedido: 'x' });
      expect(r.sent).toBeUndefined();
      expect(r.text).not.toContain('Contrato');
    }
  });
  it('pedido que veio de outra conversa só consulta', async () => {
    await expect(run(base(), { acao: 'pedir', assunto: 'loja', pedido: 'x' }, { canSend: false })).rejects.toThrow('só dá para consultar');
  });
});
