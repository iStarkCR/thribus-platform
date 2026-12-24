import { describe, it, expect } from 'vitest';
import { ClaudeStreamAccumulator, SseParser, looksLikeEcho, normalizeHistory, shouldBargeIn, type SseEvent } from './claudeStream';
import { DeepgramAccumulator, deepgramUrl } from './stt';

const ev = (data: Record<string, unknown>): SseEvent => ({ event: String(data.type), data: JSON.stringify(data) });

describe('SseParser', () => {
  it('monta eventos que chegam quebrados entre chunks, ignora comentário e aceita CRLF', () => {
    const p = new SseParser();
    expect(p.push('event: content_block_delta\r\ndata: {"a"')).toEqual([]);
    const out = p.push(':1}\r\n: ping\r\n\r\nevent: x\ndata: 1\ndata: 2\n\n');
    expect(out).toEqual([
      { event: 'content_block_delta', data: '{"a":1}' },
      { event: 'x', data: '1\n2' },
    ]);
  });

  it('flush solta o último evento sem linha em branco', () => {
    const p = new SseParser();
    p.push('event: message_stop\ndata: {"type":"message_stop"}');
    expect(p.flush()).toEqual([{ event: 'message_stop', data: '{"type":"message_stop"}' }]);
  });
});

describe('ClaudeStreamAccumulator', () => {
  it('acumula texto e monta o input do tool_use a partir dos input_json_delta', () => {
    const acc = new ClaudeStreamAccumulator();
    const deltas: string[] = [];
    const events = [
      ev({ type: 'message_start', message: { id: 'm' } }),
      ev({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
      ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Vou checar ' } }),
      ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'a VPS.' } }),
      ev({ type: 'content_block_stop', index: 0 }),
      ev({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'tu1', name: 'perguntar_bukowiski', input: {} } }),
      ev({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"ped' } }),
      ev({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: 'ido": "status da VPS"}' } }),
      ev({ type: 'content_block_stop', index: 1 }),
      ev({ type: 'message_delta', delta: { stop_reason: 'tool_use' } }),
      ev({ type: 'message_stop' }),
    ];
    for (const e of events) { const r = acc.push(e); if (r.textDelta) deltas.push(r.textDelta); }
    expect(deltas).toEqual(['Vou checar ', 'a VPS.']);
    expect(acc.text()).toBe('Vou checar a VPS.');
    expect(acc.stopReason).toBe('tool_use');
    expect(acc.done).toBe(true);
    expect(acc.toolUses()).toEqual([{ id: 'tu1', name: 'perguntar_bukowiski', input: { pedido: 'status da VPS' } }]);
    expect(acc.content()).toEqual([
      { type: 'text', text: 'Vou checar a VPS.' },
      { type: 'tool_use', id: 'tu1', name: 'perguntar_bukowiski', input: { pedido: 'status da VPS' } },
    ]);
  });

  it('tool_use sem argumentos vira input {} e evento de erro vira error', () => {
    const acc = new ClaudeStreamAccumulator();
    acc.push(ev({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 't', name: 'encerrar_voz', input: {} } }));
    acc.push(ev({ type: 'content_block_stop', index: 0 }));
    expect(acc.toolUses()[0].input).toEqual({});
    acc.push(ev({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }));
    expect(acc.error?.message).toContain('Overloaded');
  });
});

describe('normalizeHistory', () => {
  it('junta papéis repetidos e põe tool_result antes do texto', () => {
    const h = normalizeHistory([
      { role: 'user', content: 'oi' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'perguntar_bukowiski', input: {} }] },
      { role: 'user', content: 'e aí?' },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'x' }] },
    ]);
    expect(h).toHaveLength(3);
    expect(h[2]).toEqual({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'x' }, { type: 'text', text: 'e aí?' }] });
  });

  it('corte não começa com assistant nem com tool_result órfão; vazias saem', () => {
    const h = normalizeHistory([
      { role: 'user', content: 'a' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'x', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] },
      { role: 'assistant', content: '   ' },
      { role: 'assistant', content: 'feito' },
      { role: 'user', content: 'valeu' },
    ], 3);
    expect(h).toEqual([{ role: 'user', content: 'valeu' }]);
  });
});

describe('eco × barge-in', () => {
  const spoken = 'O caixa fechou positivo em doze mil. Quer que eu detalhe?';
  it('reconhece eco da própria fala', () => {
    expect(looksLikeEcho('caixa fechou positivo', spoken)).toBe(true);
    expect(looksLikeEcho('espera, muda o assunto', spoken)).toBe(false);
  });
  it('parcial precisa de 2 palavras reais; final aceita 1; ruído e eco nunca cortam', () => {
    expect(shouldBargeIn('espera', spoken, false)).toBe(false);
    expect(shouldBargeIn('espera aí', spoken, false)).toBe(true);
    expect(shouldBargeIn('para', spoken, true)).toBe(true);
    expect(shouldBargeIn('…', spoken, true)).toBe(false);
    expect(shouldBargeIn('quer que eu detalhe', spoken, true)).toBe(false);
  });
});

describe('Deepgram', () => {
  it('URL usa nova-3, pt-BR e o keyterm Bukowiski', () => {
    const u = new URL(deepgramUrl());
    expect(u.searchParams.get('model')).toBe('nova-3');
    expect(u.searchParams.get('language')).toBe('pt-BR');
    expect(u.searchParams.getAll('keyterm')).toContain('Bukowiski');
  });

  it('acumula is_final e fecha no speech_final / UtteranceEnd', () => {
    const a = new DeepgramAccumulator();
    const res = (t: string, is_final: boolean, speech_final = false) => ({ type: 'Results', is_final, speech_final, channel: { alternatives: [{ transcript: t }] } });
    expect(a.push(res('me dá', false))).toEqual({ partial: 'me dá' });
    expect(a.push(res('me dá o status', true))).toEqual({ partial: 'me dá o status' });
    expect(a.push(res('da VPS', false))).toEqual({ partial: 'me dá o status da VPS' });
    expect(a.push(res('da VPS', true, true))).toEqual({ final: 'me dá o status da VPS' });
    expect(a.push(res('oi', true))).toEqual({ partial: 'oi' });
    expect(a.push({ type: 'UtteranceEnd' })).toEqual({ final: 'oi' });
    expect(a.push({ type: 'UtteranceEnd' })).toEqual({});
  });
});
