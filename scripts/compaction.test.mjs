import { describe, expect, it } from 'vitest';
import { overLimit, shouldCompact, summaryCutoff } from './compaction.mjs';

const TEAM = 250_000;

describe('compactação', () => {
  it('teto da conversa vence o do time', () => {
    expect(overLimit({ context_tokens: 300_000 }, TEAM)).toBe(true);
    expect(overLimit({ context_tokens: 300_000, context_limit_override: 500_000 }, TEAM)).toBe(false);
    expect(overLimit({ context_tokens: 150_000, context_limit_override: 100_000 }, TEAM)).toBe(true);
  });

  it('dispensa quando outra mensagem já abriu sessão nova enquanto esperava na fila', () => {
    expect(shouldCompact({ context_tokens: 0 }, TEAM)).toBe(false);
    expect(shouldCompact(null, TEAM)).toBe(false);
  });

  it('botão Compactar vale em qualquer tamanho', () => {
    expect(shouldCompact({ context_tokens: 10_000, compact_requested: true }, TEAM)).toBe(true);
  });

  it('corte recua pra antes da mensagem ainda sem resposta', () => {
    const now = Date.parse('2026-12-22T21:23:22Z');
    expect(summaryCutoff('2026-12-22T21:11:22.000Z', now)).toBe('2026-12-22T21:11:21.999Z');
    expect(summaryCutoff(null, now)).toBe('2026-12-22T21:23:22.000Z');
  });
});
