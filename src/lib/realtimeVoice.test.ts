import { describe, it, expect, vi, beforeEach } from 'vitest';

const sendMessage = vi.fn();
const waitForReply = vi.fn();
const saveVoiceTranscript = vi.fn();
const requestFromTranscript = vi.fn();
const dropTranscript = vi.fn(async () => {});
vi.mock('@/services/collaboratorChat', () => ({
  sendMessage: (...a: unknown[]) => sendMessage(...a),
  waitForReply: (...a: unknown[]) => waitForReply(...a),
  saveVoiceTranscript: (...a: unknown[]) => saveVoiceTranscript(...a),
  requestFromTranscript: (...a: unknown[]) => requestFromTranscript(...a),
  dropTranscript: (...a: unknown[]) => dropTranscript(...(a as [])),
}));
vi.mock('@/services/realtime', () => ({ createRealtimeSession: vi.fn(), OPENAI_REALTIME_CALLS_URL: '' }));

import { RealtimeVoice, arrivalNote, buildRealtimeInstructions, isNoiseTranscript, type RealtimeVoiceOpts, type VoicePlace } from './realtimeVoice';

type Internals = { dc: { readyState: string; send: (s: string) => void }; _onEvent: (e: unknown) => void };

const SITE: VoicePlace = { sessionId: 's1', agentId: 'a', title: 'Site' };
const LOJA: VoicePlace = { sessionId: 's2', agentId: 'b', title: 'Loja' };

function setup(over: Partial<RealtimeVoiceOpts> = {}) {
  const call = { place: SITE };
  const sent: Record<string, unknown>[] = [];
  const onEnd = vi.fn();
  const rv = new RealtimeVoice({
    userId: 'u', instructions: '',
    place: () => call.place,
    ensureSessionId: async (p) => p.sessionId,
    onEnd,
    ...over,
  });
  const i = rv as unknown as Internals;
  i.dc = { readyState: 'open', send: (s) => sent.push(JSON.parse(s)) };
  return { rv, i, sent, onEnd, call };
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const fnCall = (name: string, args: unknown, call_id = 'c1') => ({
  type: 'response.done',
  response: { output: [{ type: 'function_call', name, call_id, arguments: JSON.stringify(args) }] },
});

describe('RealtimeVoice', () => {
  beforeEach(() => { sendMessage.mockReset(); waitForReply.mockReset(); saveVoiceTranscript.mockReset(); requestFromTranscript.mockReset(); });

  it('delega perguntar_bukowiski ao chat e devolve a resposta como function_call_output', async () => {
    const { i, sent } = setup();
    sendMessage.mockResolvedValue({ id: 'm1', sessionId: 's1', createdAt: 't' });
    waitForReply.mockResolvedValue({ kind: 'done', content: 'VPS ok.\n```json\n{"x":1}\n```' });

    i._onEvent({ type: 'response.created' });
    i._onEvent(fnCall('perguntar_bukowiski', { pedido: 'status da VPS' }));
    await flush(); await flush();

    expect(sendMessage).toHaveBeenCalledWith('s1', 'a', 'u', 'status da VPS', undefined, true);
    const out = sent.find((e) => e.type === 'conversation.item.create') as { item: { call_id: string; output: string } };
    expect(out.item.call_id).toBe('c1');
    expect(JSON.parse(out.item.output).resposta).toBe('VPS ok.\n [bloco omitido]');
    expect(sent[sent.length - 1]).toEqual({ type: 'response.create' });
  });

  it('não pede response.create enquanto outra resposta está ativa; pede no done', async () => {
    const { i, sent } = setup();
    sendMessage.mockResolvedValue({ id: 'm1', sessionId: 's1', createdAt: 't' });
    waitForReply.mockResolvedValue({ kind: 'done', content: 'feito' });

    i._onEvent(fnCall('perguntar_bukowiski', { pedido: 'x' }));
    i._onEvent({ type: 'response.created' }); // usuário puxou outra resposta antes do Claude voltar
    await flush(); await flush();
    expect(sent.some((e) => e.type === 'response.create')).toBe(false);

    i._onEvent({ type: 'response.done', response: { output: [] } });
    expect(sent.filter((e) => e.type === 'response.create')).toHaveLength(1);
  });

  it('runTask anuncia, manda a tarefa como mensagem normal e fala o resultado', async () => {
    const { rv, sent } = setup();
    sendMessage.mockResolvedValue({ id: 'm1', sessionId: 's1', createdAt: 't' });
    waitForReply.mockResolvedValue({ kind: 'done', content: '## Atenção agora\n- caixa ok' });
    const onSent = vi.fn();

    await rv.runTask({ label: 'Briefing do dia', pedido: '[[briefing]] monte', announce: 'avise', speak: 'CHEGOU:', onSent });

    expect(sent[0]).toEqual({ type: 'response.create', response: { instructions: 'avise' } });
    expect(sendMessage).toHaveBeenCalledWith('s1', 'a', 'u', '[[briefing]] monte');
    expect(onSent).toHaveBeenCalledWith('s1');
    const note = sent.find((e) => e.type === 'conversation.item.create') as { item: { role: string; content: { text: string }[] } };
    expect(note.item.role).toBe('system');
    expect(note.item.content[0].text).toContain('CHEGOU:\n\n## Atenção agora');
    expect(sent[sent.length - 1]).toEqual({ type: 'response.create' });
  });

  it('não processa a mesma function_call duas vezes', async () => {
    const { i } = setup();
    sendMessage.mockResolvedValue({ id: 'm1', sessionId: 's1', createdAt: 't' });
    waitForReply.mockResolvedValue({ kind: 'done', content: 'ok' });
    i._onEvent(fnCall('perguntar_bukowiski', { pedido: 'x' }));
    i._onEvent(fnCall('perguntar_bukowiski', { pedido: 'x' }));
    await flush();
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it('grava transcrições dos dois lados no chat', async () => {
    const { i } = setup();
    i._onEvent({ type: 'conversation.item.input_audio_transcription.completed', transcript: 'oi' });
    i._onEvent({ type: 'response.output_audio_transcript.done', transcript: 'fala, Charles' });
    await flush();
    expect(saveVoiceTranscript).toHaveBeenCalledWith('s1', 'a', 'u', 'user', 'oi');
    expect(saveVoiceTranscript).toHaveBeenCalledWith('s1', 'a', 'u', 'assistant', 'fala, Charles');
  });

  it('fala transcrita corta o assistente e pede resposta', () => {
    const { i, sent } = setup();
    i._onEvent({ type: 'response.created' });
    i._onEvent({ type: 'output_audio_buffer.started' });
    i._onEvent({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'u1', transcript: 'espera, muda isso' });
    expect(sent.map((e) => e.type)).toEqual(['response.cancel', 'output_audio_buffer.clear']);
    i._onEvent({ type: 'response.done', response: { status: 'cancelled', output: [] } });
    expect(sent[sent.length - 1]).toEqual({ type: 'response.create' });
  });

  it('ruído transcrito é apagado do contexto e não gera resposta nem interrompe', async () => {
    const { i, sent } = setup();
    i._onEvent({ type: 'response.created' });
    i._onEvent({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'u1', transcript: ' … ' });
    i._onEvent({ type: 'response.done', response: { output: [] } });
    await flush();
    expect(sent).toEqual([{ type: 'conversation.item.delete', item_id: 'u1' }]);
    expect(saveVoiceTranscript).not.toHaveBeenCalled();
  });

  it('não responde enquanto o usuário voltou a falar; responde no turno seguinte', () => {
    const { i, sent } = setup();
    i._onEvent({ type: 'input_audio_buffer.speech_started' });
    i._onEvent({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'u1', transcript: 'então, sobre o contrato' });
    expect(sent).toEqual([]);
    i._onEvent({ type: 'input_audio_buffer.speech_stopped' });
    i._onEvent({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'u2', transcript: 'manda pro jurídico' });
    expect(sent.filter((e) => e.type === 'response.create')).toHaveLength(1);
  });

  it('legenda acumula os deltas da fala do assistente por resposta', () => {
    const { rv } = setup();
    const caps: { role: string; text: string }[] = [];
    (rv as unknown as { o: { onCaption: (c: { role: string; text: string }) => void } }).o.onCaption = (c) => caps.push(c);
    const i = rv as unknown as Internals;
    i._onEvent({ type: 'response.output_audio_transcript.delta', response_id: 'r1', delta: 'Fala, ' });
    i._onEvent({ type: 'response.output_audio_transcript.delta', response_id: 'r1', delta: 'Charles.' });
    i._onEvent({ type: 'response.output_audio_transcript.delta', response_id: 'r2', delta: 'Novo.' });
    expect(caps.map((c) => c.text)).toEqual(['Fala, ', 'Fala, Charles.', 'Novo.']);
  });

  it('encerrar_voz termina a sessão quando o áudio de despedida acaba', () => {
    const { i, onEnd } = setup();
    i._onEvent(fnCall('encerrar_voz', {}));
    i._onEvent({ type: 'output_audio_buffer.started' });
    i._onEvent({ type: 'output_audio_buffer.stopped' });
    expect(onEnd).toHaveBeenCalledTimes(1);
  });
});

const heard = (item_id: string, transcript: string) => ({ type: 'conversation.item.input_audio_transcription.completed', item_id, transcript });
const creates = (sent: Record<string, unknown>[]) => sent.filter((e) => e.type === 'response.create');

describe('RealtimeVoice entre conversas', () => {
  beforeEach(() => {
    for (const f of [sendMessage, waitForReply, saveVoiceTranscript, requestFromTranscript]) f.mockReset();
    saveVoiceTranscript.mockResolvedValue({ id: 'fala-1', sessionId: 's1', createdAt: 't' });
    requestFromTranscript.mockResolvedValue({ id: 'fala-1', sessionId: 's1', createdAt: 't' });
  });

  it('a própria fala vira o pedido de trabalho, e a conversa segue sem esperar por ele', async () => {
    const onWork = vi.fn();
    const { i, sent } = setup({ onWork });
    i._onEvent(heard('u1', 'corrige o menu'));
    i._onEvent({ type: 'response.created' });
    i._onEvent(fnCall('executar_na_conversa', { pedido: 'Corrige o menu do site' }));
    await flush();
    expect(requestFromTranscript).toHaveBeenCalledWith('fala-1', 'Corrige o menu do site', false);
    expect(sendMessage).not.toHaveBeenCalled();
    expect(waitForReply).not.toHaveBeenCalled();
    expect(onWork).toHaveBeenCalledWith(expect.objectContaining({ id: 'fala-1' }), 'Corrige o menu do site', SITE);
    expect(sent[sent.length - 1]).toEqual({ type: 'response.create' }); // não falou antes: avisa que começou
  });

  it('se já avisou que ia começar, não fala de novo', async () => {
    const { i, sent } = setup();
    i._onEvent(heard('u1', 'corrige o menu'));
    i._onEvent({ type: 'response.created' });
    i._onEvent({ type: 'response.output_audio_transcript.done', transcript: 'Já começo.' });
    i._onEvent(fnCall('executar_na_conversa', { pedido: 'Corrige o menu' }));
    await flush();
    expect(creates(sent)).toHaveLength(1);
    expect(sent[sent.length - 1].type).toBe('conversation.item.create');
  });

  it('fala já respondida não é reaproveitada por um pedido que veio depois', async () => {
    sendMessage.mockResolvedValue({ id: 'm9', sessionId: 's1', createdAt: 't' });
    const { i } = setup();
    i._onEvent(heard('u1', 'bom dia'));
    i._onEvent({ type: 'response.created' });
    i._onEvent({ type: 'response.done', response: { output: [] } });
    i._onEvent(fnCall('executar_na_conversa', { pedido: 'publica' }));
    await flush();
    expect(requestFromTranscript).not.toHaveBeenCalled();
    expect(sendMessage).toHaveBeenCalledWith('s1', 'a', 'u', 'publica', undefined, false);
  });

  it('troca no meio da fala: fala, resposta e pedido ficam na conversa em que ela começou', async () => {
    const onWork = vi.fn();
    const { i, call } = setup({ onWork });
    i._onEvent({ type: 'input_audio_buffer.speech_started', item_id: 'u1' });
    call.place = LOJA;
    i._onEvent({ type: 'input_audio_buffer.speech_stopped', item_id: 'u1' });
    i._onEvent(heard('u1', 'muda a cor do botão'));
    i._onEvent({ type: 'response.created' });
    i._onEvent({ type: 'response.output_audio_transcript.done', transcript: 'Vou mudar.' });
    i._onEvent(fnCall('executar_na_conversa', { pedido: 'Muda a cor do botão' }));
    await flush();
    expect(saveVoiceTranscript).toHaveBeenCalledWith('s1', 'a', 'u', 'user', 'muda a cor do botão');
    expect(saveVoiceTranscript).toHaveBeenCalledWith('s1', 'a', 'u', 'assistant', 'Vou mudar.');
    expect(onWork.mock.calls[0][2]).toBe(SITE);
    i._onEvent({ type: 'response.done', response: { output: [] } });
    i._onEvent({ type: 'input_audio_buffer.speech_started', item_id: 'u2' });
    i._onEvent({ type: 'input_audio_buffer.speech_stopped', item_id: 'u2' });
    i._onEvent(heard('u2', 'e aqui?'));
    await flush();
    expect(saveVoiceTranscript).toHaveBeenLastCalledWith('s2', 'b', 'u', 'user', 'e aqui?');
  });

  it('a frase de chegada espera a fala dele e sai com o texto exato', () => {
    const { rv, i, sent } = setup();
    i._onEvent({ type: 'input_audio_buffer.speech_started', item_id: 'u1' });
    rv.say('Tô aqui.', 'mudou');
    expect(sent).toEqual([]);
    i._onEvent({ type: 'input_audio_buffer.speech_stopped', item_id: 'u1' });
    expect(sent).toEqual([]);
    i._onEvent(heard('u1', 'anota isso'));
    expect(creates(sent)).toEqual([{ type: 'response.create' }]);
    i._onEvent({ type: 'response.created' });
    i._onEvent({ type: 'response.done', response: { output: [] } });
    const last = creates(sent)[1] as { response: { instructions: string; tool_choice: string } };
    expect(last.response.instructions).toContain('"Tô aqui."');
    expect(last.response.tool_choice).toBe('none');
    saveVoiceTranscript.mockClear();
    i._onEvent({ type: 'response.created' });
    i._onEvent({ type: 'response.output_audio_transcript.done', transcript: 'Tô aqui.' });
    expect(saveVoiceTranscript).not.toHaveBeenCalled();
  });

  it('só a frase mais nova vale, e a que perdeu o sentido não sai', () => {
    const { rv, i, sent } = setup();
    i._onEvent({ type: 'response.created' });
    rv.say('Vou pra lá?', 'a');
    rv.say('Cheguei.', 'b');
    i._onEvent({ type: 'response.done', response: { output: [] } });
    expect(creates(sent)).toHaveLength(1);
    expect(JSON.stringify(creates(sent)[0])).toContain('Cheguei.');
    rv.say('Vou pra lá?', 'c');
    rv.dropLine();
    i._onEvent({ type: 'response.created' });
    i._onEvent({ type: 'response.done', response: { output: [] } });
    expect(creates(sent)).toHaveLength(1);
  });

  it('aviso que chega durante a frase pronta é dado logo depois dela', async () => {
    const { rv, i, sent } = setup();
    rv.say('Tô aqui.', 'x');
    await rv.notify('terminou', LOJA);
    i._onEvent({ type: 'response.created' });
    i._onEvent({ type: 'response.done', response: { output: [] } });
    expect(creates(sent)).toHaveLength(2);
    expect(creates(sent)[1]).toEqual({ type: 'response.create' });
  });

  it('ferramenta da chamada responde ao modelo; quieta, não puxa fala', async () => {
    const onTool = vi.fn().mockResolvedValue({ output: { ok: true }, quiet: true });
    const { i, sent } = setup({ onTool });
    i._onEvent(fnCall('trocar_de_conversa', { ir: true }));
    await flush();
    expect(onTool).toHaveBeenCalledWith('trocar_de_conversa', { ir: true });
    expect(sent.map((e) => e.type)).toEqual(['conversation.item.create']);
  });

  it('o "sim" da troca de conversa não fica no chat', async () => {
    const { i } = setup({ onTool: async () => ({ output: {}, quiet: true }) });
    i._onEvent(heard('u1', 'Sim, vem'));
    i._onEvent({ type: 'response.created' });
    i._onEvent(fnCall('trocar_de_conversa', { ir: true }));
    await flush();
    expect(dropTranscript).toHaveBeenCalledWith('fala-1');
  });

  it('desligar no meio de uma consulta deixa o aviso para depois', async () => {
    const onAwait = vi.fn();
    let finish!: (r: unknown) => void;
    waitForReply.mockReturnValue(new Promise((r) => { finish = r; }));
    sendMessage.mockResolvedValue({ id: 'm1', sessionId: 's1', createdAt: 't' });
    const { rv, i } = setup({ onAwait });
    i._onEvent(fnCall('perguntar_bukowiski', { pedido: 'x' }));
    await flush();
    expect(onAwait).toHaveBeenLastCalledWith('m1', 'waiting');
    rv.stop();
    finish({ kind: 'cancelled' });
    await flush();
    expect(onAwait).toHaveBeenLastCalledWith('m1', 'left');
  });

  it('a nota de chegada diz a conversa e traz o contexto dela', () => {
    const note = arrivalNote({ userName: 'Charles', title: 'Loja', context: [{ role: 'user', content: 'preço errado' }] });
    expect(note).toContain('"Loja"');
    expect(note).toContain('Charles: preço errado');
  });
});

describe('isNoiseTranscript', () => {
  it('descarta vazio, pontuação e alucinação de legenda; mantém fala curta real', () => {
    expect(isNoiseTranscript('')).toBe(true);
    expect(isNoiseTranscript('...')).toBe(true);
    expect(isNoiseTranscript('Legendas pela comunidade Amara.org')).toBe(true);
    expect(isNoiseTranscript('能找到。')).toBe(true);
    expect(isNoiseTranscript('Спасибо')).toBe(true);
    expect(isNoiseTranscript('ciclo de monitoramento')).toBe(false);
    expect(isNoiseTranscript('sim')).toBe(false);
    expect(isNoiseTranscript('Obrigado.')).toBe(false);
  });
});

describe('buildRealtimeInstructions', () => {
  it('inclui só as últimas 16 falas, sem blocos de código', () => {
    const ctx = Array.from({ length: 20 }, (_, k) => ({ role: (k % 2 ? 'assistant' : 'user') as 'user' | 'assistant', content: `msg ${k} \`\`\`sql\nselect 1\n\`\`\`` }));
    const s = buildRealtimeInstructions({ userName: 'Charles', context: ctx });
    expect(s).not.toContain('msg 3 ');
    expect(s).toContain('msg 19');
    expect(s).not.toContain('select 1');
  });
});
