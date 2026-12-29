import { describe, expect, it } from 'vitest';
import { DEFAULT_ARRIVALS, askedAloud, parseArrivals, pickArrival, where, worthTelling, yesOrNo } from './voiceFollow';

describe('falas de chegada', () => {
  it('uma por linha, sem as vazias', () => {
    expect(parseArrivals(' Tô aqui. \n\nCheguei\n')).toEqual(['Tô aqui.', 'Cheguei']);
  });

  it('não repete a anterior enquanto houver outra', () => {
    const said = Array.from({ length: 30 }, () => pickArrival(DEFAULT_ARRIVALS));
    expect(said.some((s, i) => s === said[i - 1])).toBe(false);
    expect(pickArrival(['só esta'])).toBe('só esta');
    expect(pickArrival(['só esta'])).toBe('só esta');
  });
});

describe('sim ou não', () => {
  it.each(['Sim', 'pode ir', 'Vem pra cá.', 'bora', 'claro'])('"%s" aceita', (t) => expect(yesOrNo(t)).toBe(true));
  it.each(['Não', 'não, fica aí', 'depois'])('"%s" recusa', (t) => expect(yesOrNo(t)).toBe(false));
  it.each(['vai ver o status da VPS agora', 'qual o saldo?'])('"%s" é pedido', (t) => expect(yesOrNo(t)).toBe(null));
});

describe('o que vira aviso', () => {
  const quick = { sessionId: 's1', durationMs: 8000 };
  it('resposta rápida na conversa da tela não', () => expect(worthTelling(quick, 's1', false)).toBe(false));
  it('a mesma em outra conversa, sim', () => expect(worthTelling(quick, 's2', false)).toBe(true));
  it('tarefa longa na conversa da tela, sim', () => expect(worthTelling({ ...quick, durationMs: 60_000 }, 's1', false)).toBe(true));
  it('pedida por voz, sempre', () => expect(worthTelling(quick, 's1', true)).toBe(true));
});

it('diz de qual conversa é e lê as opções', () => {
  expect(where('Loja', false)).toBe('na conversa "Loja"');
  expect(where('Loja', true)).toBe('nesta conversa');
  expect(askedAloud([{ question: 'Qual cor?', options: [{ label: 'Azul' }, { label: 'Verde' }] }])).toBe('Qual cor? Opções: Azul; Verde.');
});
