import { describe, it, expect, vi, beforeEach } from 'vitest';

const sendMessage = vi.fn();
const waitForReply = vi.fn();
const saveVoiceTranscript = vi.fn();
vi.mock('@/services/collaboratorChat', () => ({
  sendMessage: (...a: unknown[]) => sendMessage(...a),
  waitForReply: (...a: unknown[]) => waitForReply(...a),
  saveVoiceTranscript: (...a: unknown[]) => saveVoiceTranscript(...a),
}));

import { ClaudeLiveVoice, type SpeechOut } from './claudeLiveVoice';
import type { ChatTurn, SseEvent } from './claudeStream';

const ev = (data: Record<string, unknown>): SseEvent => ({ event: String(data.type), data: JSON.stringify(data) });
const text = (t: string, index = 0): SseEvent[] => [
  ev({ type: 'content_block_start', index, content_block: { type: 'text', text: '' } }),
  ev({ type: 'content_block_delta', index, delta: { type: 'text_delta', text: t } }),
  ev({ type: 'content_block_stop', index }),
];
const tool = (id: string, name: string, input: unknown, index = 1): SseEvent[] => [
  ev({ type: 'content_block_start', index, content_block: { type: 'tool_use', id, name, input: {} } }),
  ev({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(input) } }),
  ev({ type: 'content_block_stop', index }),
];
const end = (reason = 'end_turn'): SseEvent[] => [ev({ type: 'message_delta', delta: { stop_reason: reason } }), ev({ type: 'message_stop' })];

type Script = SseEvent[] | { before: SseEvent[]; hang: true };

function setup(scripts: Script[]) {
  const calls: ChatTurn[][] = [];
  const signals: AbortSignal[] = [];
  let k = 0;
  const llm = (req: { messages: ChatTurn[] }, signal: AbortSignal) => {
    calls.push(JSON.parse(JSON.stringify(req.messages)));
    signals.push(signal);
    const s = scripts[k++] ?? [...text('ok.'), ...end()];
    return (async function* () {
      const list = Array.isArray(s) ? s : s.before;
      for (const e of list) { await Promise.resolve(); yield e; }
      if (!Array.isArray(s)) {
        await new Promise((_, rej) => signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
      }
    })();
  };
  const spoken: string[] = [];
  let playing = false;
  const out: SpeechOut & { setPlaying: (b: boolean) => void; stops: number } = {
    stops: 0,
    enqueue: (t) => { spoken.push(t); },
    stop: () => { out.stops++; playing = false; },
    isPlaying: () => playing,
    spokenText: () => spoken.slice(-4).join(' '),
    whenIdle: () => Promise.resolve(),
    dispose: () => {},
    setPlaying: (b) => { playing = b; },
  };
  const onEnd = vi.fn();
  const onError = vi.fn();
  const v = new ClaudeLiveVoice({
    agentId: 'a', userId: 'u', instructions: 'SYS',
    ensureSessionId: async () => 's1',
    deps: { llm, ping: async () => {}, tts: async () => null },
    speechOut: out,
    onEnd, onError,
  });
  return { v, calls, signals, spoken, out, onEnd, onError };
}

const flush = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };

describe('ClaudeLiveVoice', () => {
  beforeEach(() => { sendMessage.mockReset(); waitForReply.mockReset(); saveVoiceTranscript.mockReset(); });

  it('fala final vira turno; resposta vai pro TTS frase a frase e é gravada no chat', async () => {
    const { v, calls, spoken } = setup([[...text('Fala, Charles. Tudo certo por aqui hoje.'), ...end()]]);
    await v.start();
    v._onFinal('oi, tudo bem?');
    await flush();
    expect(calls[0]).toEqual([{ role: 'user', content: 'oi, tudo bem?' }]);
    expect(spoken).toEqual(['Fala, Charles.', 'Tudo certo por aqui hoje.']);
    expect(saveVoiceTranscript).toHaveBeenCalledWith('s1', 'a', 'u', 'user', 'oi, tudo bem?');
    expect(saveVoiceTranscript).toHaveBeenCalledWith('s1', 'a', 'u', 'assistant', 'Fala, Charles. Tudo certo por aqui hoje.');
  });

  it('ruído transcrito é ignorado', async () => {
    const { v, calls } = setup([]);
    await v.start();
    v._onFinal(' … ');
    v._onFinal('Legendas pela comunidade Amara.org');
    await flush();
    expect(calls).toHaveLength(0);
  });

  it('perguntar_bukowiski delega ao daemon e devolve o resultado em tool_result', async () => {
    sendMessage.mockResolvedValue({ id: 'm1', sessionId: 's1', createdAt: 't' });
    waitForReply.mockResolvedValue({ kind: 'done', content: 'VPS ok.\n```json\n{"x":1}\n```' });
    const { v, calls, spoken } = setup([
      [...text('Vou checar a VPS agora.'), ...tool('tu1', 'perguntar_bukowiski', { pedido: 'status da VPS' }), ...end('tool_use')],
      [...text('A VPS está ok.'), ...end()],
    ]);
    await v.start();
    v._onFinal('como está a VPS?');
    await flush();
    expect(sendMessage).toHaveBeenCalledWith('s1', 'a', 'u', 'status da VPS', undefined, true);
    expect(calls).toHaveLength(2);
    const last = calls[1][calls[1].length - 1];
    expect(last.role).toBe('user');
    const block = (last.content as { type: string; tool_use_id: string; content: string }[])[0];
    expect(block.type).toBe('tool_result');
    expect(block.tool_use_id).toBe('tu1');
    expect(JSON.parse(block.content).resposta).toBe('VPS ok.\n [bloco omitido]');
    expect(spoken).toEqual(['Vou checar a VPS agora.', 'A VPS está ok.']);
  });

  it('conversa segue antes da tool voltar: tool_result "pendente" e o resultado vira nota depois', async () => {
    let release!: (v: unknown) => void;
    sendMessage.mockResolvedValue({ id: 'm1', sessionId: 's1', createdAt: 't' });
    waitForReply.mockReturnValue(new Promise((r) => { release = r; }));
    const { v, calls } = setup([
      [...text('Vou ver o caixa.'), ...tool('tu1', 'perguntar_bukowiski', { pedido: 'saldo do caixa' }), ...end('tool_use')],
      [...text('Claro, pode falar.'), ...end()],
      [...text('O caixa fechou em doze mil.'), ...end()],
    ]);
    await v.start();
    v._onFinal('qual o saldo do caixa?');
    await flush();
    v._onFinal('enquanto isso, uma ideia');
    await flush();
    const second = calls[1][calls[1].length - 1].content as { type: string; content?: string; text?: string }[];
    expect(second[0].type).toBe('tool_result');
    expect(JSON.parse(second[0].content!).pendente).toBeTruthy();
    expect(second[1]).toEqual({ type: 'text', text: 'enquanto isso, uma ideia' });

    release({ kind: 'done', content: '12 mil' });
    await flush();
    const third = calls[2][calls[2].length - 1];
    expect(third.content).toContain('[resultado da tarefa "saldo do caixa"]');
    expect(third.content).toContain('12 mil');
  });

  it('barge-in: fala real durante o stream aborta o Claude, cala o áudio e vira o próximo turno', async () => {
    const { v, calls, signals, out } = setup([
      { before: text('Então, o plano para o trimestre é o seguinte.'), hang: true },
      [...text('Beleza, mudando.'), ...end()],
    ]);
    await v.start();
    v._onFinal('me fala do plano');
    await flush();
    out.setPlaying(true);
    v._onPartial('espera aí');
    expect(signals[0].aborted).toBe(true);
    expect(out.stops).toBeGreaterThan(0);
    v._onFinal('espera aí, muda de assunto');
    await flush();
    expect(calls[1]).toEqual([
      { role: 'user', content: 'me fala do plano' },
      { role: 'assistant', content: 'Então, o plano para o trimestre é o seguinte. [interrompido]' },
      { role: 'user', content: 'espera aí, muda de assunto' },
    ]);
  });

  it('eco da própria voz durante a fala não interrompe', async () => {
    const { v, calls, out, spoken } = setup([[...text('O caixa fechou positivo em doze mil reais.'), ...end()]]);
    await v.start();
    v._onFinal('e o caixa?');
    await flush();
    expect(spoken.length).toBeGreaterThan(0);
    out.setPlaying(true);
    v._onPartial('caixa fechou positivo');
    v._onFinal('caixa fechou positivo em doze mil');
    await flush();
    expect(out.stops).toBe(0);
    expect(calls).toHaveLength(1);
  });

  it('encerrar_voz: despede e termina a sessão', async () => {
    const { v, calls, onEnd } = setup([
      [...tool('tu9', 'encerrar_voz', {}, 0), ...end('tool_use')],
      [...text('Valeu, até mais.'), ...end()],
    ]);
    await v.start();
    v._onFinal('pode encerrar');
    await flush();
    expect(calls).toHaveLength(2);
    const tr = (calls[1][calls[1].length - 1].content as { type: string; tool_use_id: string }[])[0];
    expect(tr).toMatchObject({ type: 'tool_result', tool_use_id: 'tu9' });
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('runTask anuncia, manda a tarefa como mensagem normal e fala o resultado', async () => {
    sendMessage.mockResolvedValue({ id: 'm1', sessionId: 's1', createdAt: 't' });
    waitForReply.mockResolvedValue({ kind: 'done', content: '## Atenção agora\n- caixa ok' });
    const { v, calls } = setup([[...text('Já puxo o briefing.'), ...end()], [...text('Briefing: caixa ok.'), ...end()]]);
    await v.start();
    const onSent = vi.fn();
    await v.runTask({ label: 'Briefing do dia', pedido: '[[briefing]] monte', announce: 'avise', speak: 'CHEGOU:', onSent });
    await flush();
    expect(calls[0]).toEqual([{ role: 'user', content: '[instrução do sistema] avise' }]);
    expect(sendMessage).toHaveBeenCalledWith('s1', 'a', 'u', '[[briefing]] monte');
    expect(onSent).toHaveBeenCalledWith('s1');
    expect(calls[1][calls[1].length - 1].content).toContain('CHEGOU:\n\n## Atenção agora');
  });

  it('erro do voice-claude no meio vira onError sem travar o próximo turno', async () => {
    const { v, calls, onError } = setup([[ev({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } })], [...text('Voltei.'), ...end()]]);
    await v.start();
    v._onFinal('oi');
    await flush();
    expect(onError).toHaveBeenCalled();
    v._onFinal('tá aí?');
    await flush();
    expect(calls[1]).toEqual([{ role: 'user', content: [{ type: 'text', text: 'oi' }, { type: 'text', text: 'tá aí?' }] }]);
  });
});
