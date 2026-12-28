import { describe, expect, it } from 'vitest';
import { addressed, lastSpeaker, mentions } from './room';

const people = [
  { id: 'buk', name: 'Bukowiski' }, { id: 'gin', name: 'Ginsburg' }, { id: 'ark', name: 'Arkad' },
  { id: 'ama', name: 'Amanda' }, { id: 'amal', name: 'Amanda Lima' },
];
const room = (guestIds: string[], fallback?: string) => ({ hostId: 'buk', guestIds, people, fallback });

describe('mentions', () => {
  it('acha na ordem, sem ligar pra caixa e acento, uma vez só', () => {
    expect(mentions('@ginsburg olha isso, e @Árkad paga. Né, @Ginsburg?', people).ids).toEqual(['gin', 'ark']);
  });
  it('nome composto vence o curto', () => {
    expect(mentions('@Amanda Lima, faz o post', people).ids).toEqual(['amal']);
    expect(mentions('@Amanda faz o post', people).ids).toEqual(['ama']);
  });
  it('e-mail, arquivo, pacote e palavra maior não chamam ninguém', () => {
    for (const t of ['manda pra x@arkad.com', 'abre @arkad/contrato.pdf', 'veja @arkad.pdf', '@arkadiano', '@gpt faz']) {
      expect(mentions(t, people)).toEqual({ ids: [], all: false });
    }
  });
  it('pontuação depois do nome não atrapalha', () => {
    expect(mentions('fala com (@Arkad). Depois @Ginsburg.', people).ids).toEqual(['ark', 'gin']);
  });
});

describe('addressed', () => {
  it('citar quem está fora chama pra conversa', () => {
    expect(addressed('@Ginsburg a multa vale?', room([]))).toEqual({ targets: ['gin'], invite: ['gin'] });
    expect(addressed('@Ginsburg a multa vale?', room(['gin']))).toEqual({ targets: ['gin'], invite: [] });
  });
  it('@todos: convidados e o dono fecha', () => {
    expect(addressed('@todos o que acham?', room(['gin', 'ark']))).toEqual({ targets: ['gin', 'ark', 'buk'], invite: [] });
    expect(addressed('@todos e @Arkad', room(['gin']))).toEqual({ targets: ['gin', 'ark', 'buk'], invite: ['ark'] });
  });
  it('sem citar, segue com quem ele falava, se ainda está na sala', () => {
    expect(addressed('e o prazo?', room(['gin'], 'gin')).targets).toEqual(['gin']);
    expect(addressed('e o prazo?', room([], 'gin')).targets).toEqual(['buk']);
    expect(addressed('e o prazo?', room(['gin'])).targets).toEqual(['buk']);
  });
});

describe('lastSpeaker', () => {
  const said = (agentId: string, type?: 'demand_callback') => ({ role: 'assistant' as const, agentId, meta: type ? { type } : null });
  it('o último que respondeu; retorno de demanda não conta', () => {
    expect(lastSpeaker([said('buk'), said('gin'), said('buk', 'demand_callback')], ['gin'], 'buk')).toBe('gin');
    expect(lastSpeaker([said('gin')], [], 'buk')).toBe('buk');
    expect(lastSpeaker([], ['gin'], 'buk')).toBe('buk');
  });
});
