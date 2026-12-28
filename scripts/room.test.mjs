import { describe, expect, it } from 'vitest';
import { MAX_PASSES, isRoomTurn, nextTurn, roomMembers, roomNote, speakerOf, splitPass, turnRequest } from './room.mjs';

const buk = { id: 'buk', name: 'Bukowiski', sector: 'COO' };
const gin = { id: 'gin', name: 'Ginsburg', sector: 'Jurídico' };
const ark = { id: 'ark', name: 'Arkad', sector: 'Financeiro' };
const members = roomMembers(buk, [gin, ark]);

describe('splitPass', () => {
  it('separa a passagem do texto', () => {
    expect(splitPass('O contrato vence dia 10.\n<!--PASSA Ginsburg: a multa é válida?-->')).toEqual({
      text: 'O contrato vence dia 10.', pass: { to: 'Ginsburg', ask: 'a multa é válida?' },
    });
  });
  it('não mostra o marcador chegando pela metade', () => {
    expect(splitPass('Ok.\n<!--PASSA Gins')).toEqual({ text: 'Ok.', pass: null });
    expect(splitPass('Ok.\n<!--PASSA Ginsburg: a mul')).toEqual({ text: 'Ok.', pass: null });
  });
  it('deixa os outros marcadores e o texto comum em paz', () => {
    expect(splitPass('Resumo\n<!--FINAL-->\nEntrega').text).toBe('Resumo\n<!--FINAL-->\nEntrega');
    expect(splitPass('A Ginsburg PASSA por aqui').pass).toBeNull();
  });
});

describe('nextTurn', () => {
  const ask = (room, extra = {}) => ({ id: 'm1', meta: { ...(room ? { room } : {}), ...extra } });

  it('segue a fila que o Charles pediu', () => {
    const t = nextTurn({ msg: ask({ next: ['ark', 'buk'] }), pass: null, members, speakerId: 'gin' });
    expect(t.agentId).toBe('ark');
    expect(t.meta.room).toEqual({ from: 'gin', origin: 'm1', passes: 0, next: ['buk'] });
    expect(isRoomTurn(t)).toBe(true);
  });
  it('sem fila nem passagem, a rodada acaba', () => {
    expect(nextTurn({ msg: ask(), pass: null, members, speakerId: 'buk' })).toBeNull();
    expect(nextTurn({ msg: { id: 'm1', meta: null }, pass: null, members, speakerId: 'buk' })).toBeNull();
  });
  it('passagem ignora acento e caixa, e fala antes da fila sem falar duas vezes', () => {
    const t = nextTurn({ msg: ask({ next: ['ark', 'gin'] }), pass: { to: 'GÍNSBURG', ask: 'x' }, members, speakerId: 'buk' });
    expect(t.agentId).toBe('gin');
    expect(t.ask).toBe('x');
    expect(t.meta.room.next).toEqual(['ark']);
  });
  it('não chama quem não está na sala nem a si mesmo', () => {
    expect(nextTurn({ msg: ask(), pass: { to: 'Turing', ask: 'x' }, members, speakerId: 'buk' })).toBeNull();
    expect(nextTurn({ msg: ask(), pass: { to: 'Bukowiski', ask: 'x' }, members, speakerId: 'buk' })).toBeNull();
    expect(nextTurn({ msg: ask({ next: ['turing'] }), pass: null, members, speakerId: 'buk' })).toBeNull();
  });
  it('corta a conversa sem fim entre colegas', () => {
    let msg = ask();
    let speaker = 'buk';
    let turns = 0;
    for (; turns < 50; turns++) {
      const t = nextTurn({ msg, pass: { to: speaker === 'buk' ? 'Ginsburg' : 'Bukowiski', ask: 'e aí?' }, members, speakerId: speaker });
      if (!t) break;
      expect(t.meta.room.origin).toBe('m1');
      msg = { id: `t${turns}`, meta: t.meta };
      speaker = t.agentId;
    }
    expect(turns).toBe(MAX_PASSES);
  });
  it('o modo plano vale pra rodada toda', () => {
    expect(nextTurn({ msg: ask({ next: ['ark'] }, { plan: true }), pass: null, members, speakerId: 'buk' }).meta.plan).toBe(true);
  });
});

describe('textos', () => {
  it('sozinho na conversa não há sala', () => {
    expect(roomNote({ members: [buk], agent: buk, msg: {} })).toBe('');
  });
  it('no limite, manda concluir em vez de ensinar a passar', () => {
    expect(roomNote({ members, agent: gin, msg: { meta: null } })).toContain('<!--PASSA Bukowiski:');
    expect(roomNote({ members, agent: gin, msg: { meta: { room: { passes: MAX_PASSES } } } })).not.toContain('<!--PASSA');
  });
  it('a fala do colega não vira pedido do Charles', () => {
    const t = turnRequest({ from: 'Bukowiski', ask: 'pode pagar a multa', original: 'analisa a multa' });
    expect(t.indexOf('pode pagar a multa')).toBeLessThan(t.indexOf('Pedido do Charles'));
    expect(t).toContain('analisa a multa');
    expect(speakerOf({ role: 'user', meta: { type: 'room_turn' } }, new Map(), 'x')).toBe('Sala');
    expect(speakerOf({ role: 'assistant', agent_id: 'gin' }, new Map([['gin', 'Ginsburg']]), 'x')).toBe('Ginsburg');
  });
});
