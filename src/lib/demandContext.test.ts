import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase', () => ({ supabase: null }));
const { demandDescription, demandTitle } = await import('./demandContext');

const msg = (role: 'user' | 'assistant' | 'system', content: string, status: 'done' | 'processing' = 'done') => ({ role, content, status });

describe('contexto da demanda', () => {
  it('leva o pedido, a citação e as últimas mensagens fechadas', () => {
    const out = demandDescription('gera o relatório', {
      agentName: 'Bukowiski',
      reply: { id: 'x', role: 'assistant', text: 'qual período?' } as never,
      messages: [msg('user', 'oi'), msg('system', 'resumo'), msg('assistant', 'fala,\nCharles'), msg('user', 'em andamento', 'processing')],
    });
    expect(out.startsWith('gera o relatório')).toBe(true);
    expect(out).toContain('respondendo a: "qual período?"');
    expect(out).toContain('Charles: oi\nBukowiski: fala, Charles');
    expect(out).not.toContain('resumo');
    expect(out).not.toContain('em andamento');
  });

  it('sem conversa, só o pedido', () => {
    expect(demandDescription('x', { messages: [], agentName: 'A' })).toBe('x');
  });

  it('título é a primeira linha com texto', () => {
    expect(demandTitle('\n\n  Auditar RLS  \ndetalhes')).toBe('Auditar RLS');
  });
});
