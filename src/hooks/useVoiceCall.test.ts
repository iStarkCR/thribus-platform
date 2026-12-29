import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FinishedTask, OpenQuestion } from '@/services/voiceWatch';

type Opts = {
  place: () => { sessionId: string | null; title: string | null };
  ensureSessionId: (p: unknown, words?: string) => Promise<string | null>;
  onState: (s: string) => void;
  onEnd: (why: 'asked' | 'dropped') => void;
  onWork: (m: unknown, pedido: string, p: unknown) => void;
  onTool: (name: string, args: Record<string, unknown>) => Promise<{ output: Record<string, unknown>; quiet?: boolean }>;
};
const h = vi.hoisted(() => ({
  engines: [] as { o: unknown; say: ReturnType<typeof vi.fn>; notify: ReturnType<typeof vi.fn>; hear: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; setMuted: ReturnType<typeof vi.fn>; dropLine: ReturnType<typeof vi.fn> }[],
  news: { finished: [] as unknown[], questions: [] as unknown[], closed: [] as string[] },
  answerQuestion: vi.fn(async () => {}),
  otherChat: vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ text: 'tudo parado' })),
  renameSession: vi.fn(async (_id: string, _title: string) => {}),
  createSession: vi.fn(async (_a: string, _u: string, o: { title?: string }) => ({ id: 'nova', title: o.title ?? 'Nova conversa' })),
}));

vi.mock('@/lib/realtimeVoice', () => ({
  RealtimeVoice: class {
    o: unknown;
    start = async () => {};
    say = vi.fn(); notify = vi.fn(async () => {}); hear = vi.fn(async () => {}); stop = vi.fn(); setMuted = vi.fn(); dropLine = vi.fn();
    constructor(o: unknown) { this.o = o; h.engines.push(this); }
  },
  arrivalNote: ({ title }: { title: string }) => `nota ${title}`,
  buildRealtimeInstructions: () => '',
}));
vi.mock('@/hooks/useOrbConversation', () => ({ isNoise: () => false, isStopPhrase: () => false, mapVoiceState: (s: string) => (s === 'playing' ? 'speaking' : s) }));
vi.mock('@/hooks/useAppStore', () => ({ useAppStore: { getState: () => ({ addToast: () => {} }) } }));
vi.mock('@/services/voiceSkill', () => ({ quickAck: vi.fn(), transcribeBlob: vi.fn(), ttsBlob: vi.fn() }));
vi.mock('@/services/chatInteraction', () => ({ answerQuestion: h.answerQuestion }));
vi.mock('@/services/chatSessions', () => ({
  UNTITLED: 'Nova conversa', renameSession: h.renameSession, createSession: h.createSession, touchSession: async () => {},
  getSession: async (id: string) => ({ id, agentId: 'a', title: id === 'loja' ? 'Loja' : 'Site' }),
}));
vi.mock('@/services/collaboratorChat', () => ({ cancelMessage: vi.fn(async () => {}), findReply: async () => 'Botão azul no ar', listMessages: async () => [], sendMessage: vi.fn(), waitForReply: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: 'banco' }));
vi.mock('@/lib/otherChat', () => ({ OTHER_CHAT_TOOL: { name: 'outra_conversa' }, otherChat: h.otherChat }));
vi.mock('@/services/voiceWatch', () => ({ listVoiceNews: async () => h.news, subscribeVoiceNews: () => () => {} }));

const prefs = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (k: string) => prefs.get(k) ?? null, setItem: (k: string, v: string) => prefs.set(k, v) });

const { useVoiceCall } = await import('./useVoiceCall');
const { DEFAULT_ARRIVALS } = await import('@/lib/voiceFollow');
const call = () => useVoiceCall.getState();
const engine = () => h.engines[h.engines.length - 1];
const opts = () => engine().o as Opts;
const site = { sessionId: 'site', agentId: 'a', title: 'Site' };
const loja = { sessionId: 'loja', agentId: 'a', title: 'Loja' };
const task = (over: Partial<FinishedTask> = {}): FinishedTask => ({ id: 't1', sessionId: 'loja', status: 'done', request: 'muda o botão', error: null, createdAt: '', durationMs: 5000, result: null, ...over });

beforeEach(async () => {
  vi.useFakeTimers();
  prefs.clear();
  h.news = { finished: [], questions: [], closed: [] };
  h.engines.length = 0;
  h.answerQuestion.mockClear();
  call().setUser({ id: 'u', name: 'Charles' });
  call().setOpen(site);
  await call().start();
});
afterEach(() => { call().hangUp(); vi.useRealTimers(); });

describe('a chamada entre conversas', () => {
  it('sair do chat não derruba nem pergunta nada', async () => {
    call().leaveChat();
    await vi.advanceTimersByTimeAsync(5000);
    expect(call().active).toBe(true);
    expect(call().sessionId).toBe('site');
    expect(engine().stop).not.toHaveBeenCalled();
    expect(engine().say).not.toHaveBeenCalled();
  });

  it('ao abrir outra conversa, pergunta e só vai quando ele aceita', async () => {
    call().setOpen(loja);
    await vi.advanceTimersByTimeAsync(2000);
    expect(engine().say.mock.calls[0][0]).toBe('Vi que você está em outra conversa, a "Loja". Quer que eu vá para lá?');
    expect(call().sessionId).toBe('site');
    const res = await opts().onTool('trocar_de_conversa', { ir: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(res.quiet).toBe(true);
    expect(call()).toMatchObject({ sessionId: 'loja', title: 'Loja', offer: null });
    expect(DEFAULT_ARRIVALS).toContain(engine().say.mock.calls[1][0]);
    expect(engine().say.mock.calls[1][1]).toBe('nota Loja');
  });

  it('recusou: não pergunta de novo até ele sair e voltar', async () => {
    call().setOpen(loja);
    await vi.advanceTimersByTimeAsync(2000);
    await opts().onTool('trocar_de_conversa', { ir: false });
    call().setOpen({ ...loja, title: 'Loja nova' });
    await vi.advanceTimersByTimeAsync(5000);
    expect(engine().say).toHaveBeenCalledTimes(1);
    expect(call().sessionId).toBe('site');
    call().setOpen(site);
    call().setOpen(loja);
    await vi.advanceTimersByTimeAsync(2000);
    expect(engine().say).toHaveBeenCalledTimes(2);
  });

  it('voltou antes da pergunta: não pergunta; voltou depois: retira a oferta', async () => {
    call().setOpen(loja);
    await vi.advanceTimersByTimeAsync(500);
    call().setOpen(site);
    await vi.advanceTimersByTimeAsync(3000);
    expect(engine().say).not.toHaveBeenCalled();
    call().setOpen(loja);
    await vi.advanceTimersByTimeAsync(2000);
    expect(call().offer?.sessionId).toBe('loja');
    call().setOpen(site);
    expect(call().offer).toBe(null);
    expect(engine().dropLine).toHaveBeenCalled();
  });

  it('com a troca automática, vai direto com uma das falas dele', async () => {
    prefs.set('thribus.voiceFollow', 'auto');
    prefs.set('thribus.voiceArrivals', 'Bukowiski na área');
    call().setOpen(loja);
    await vi.advanceTimersByTimeAsync(1000);
    expect(call().sessionId).toBe('loja');
    expect(engine().say.mock.calls).toEqual([['Bukowiski na área', 'nota Loja']]);
    expect(h.engines).toHaveLength(1);
  });

  it('conversa vazia recebe o nome da primeira fala, e só dela', async () => {
    call().hangUp();
    call().setOpen({ sessionId: 'vazia', agentId: 'a', title: 'Nova conversa' });
    await call().start();
    await opts().ensureSessionId(opts().place(), 'arruma o rodapé do site');
    await opts().ensureSessionId(opts().place(), 'e o menu também');
    expect(h.renameSession.mock.calls).toEqual([['vazia', 'arruma o rodapé do site']]);
    expect(call().title).toBe('arruma o rodapé do site');
  });

  it('sem conversa aberta, a primeira fala cria uma com as palavras dele', async () => {
    call().hangUp();
    call().setOpen({ sessionId: null, agentId: 'a', title: null });
    await call().start();
    const [a, b] = await Promise.all([opts().ensureSessionId(opts().place(), 'arruma o rodapé do site'), opts().ensureSessionId(opts().place())]);
    expect([a, b]).toEqual(['nova', 'nova']);
    expect(h.createSession).toHaveBeenCalledTimes(1);
    expect(call()).toMatchObject({ sessionId: 'nova', title: 'arruma o rodapé do site', createdId: 'nova' });
  });
});

describe('falar de outra conversa sem sair desta', () => {
  it('consulta o andamento e continua onde está', async () => {
    const r = await opts().onTool('outra_conversa', { acao: 'andamento', assunto: 'loja' });
    expect(r.output).toEqual({ resultado: 'tudo parado' });
    expect(h.otherChat).toHaveBeenLastCalledWith(...['banco', { userId: 'u', currentId: 'site', currentTitle: 'Site' }, { acao: 'andamento', assunto: 'loja' }]);
    expect(call()).toMatchObject({ sessionId: 'site', work: [] });
  });

  it('entrega o pedido lá e avisa quando ele termina', async () => {
    h.otherChat.mockResolvedValueOnce({ text: 'entregue', sent: { id: 't1', sessionId: 'loja', title: 'Loja', pedido: 'muda o botão' } });
    await opts().onTool('outra_conversa', { acao: 'pedir', assunto: 'loja', pedido: 'muda o botão' });
    expect(call().sessionId).toBe('site');
    expect(call().work).toHaveLength(1);
    h.news.finished = [task()];
    await vi.advanceTimersByTimeAsync(10_000);
    expect(engine().notify.mock.calls[0][0]).toContain('TERMINOU na conversa "Loja"');
  });
});

describe('avisos por voz', () => {
  it('conta, uma vez, que a tarefa de outra conversa terminou e de qual é', async () => {
    h.news.finished = [task()];
    await vi.advanceTimersByTimeAsync(30_000);
    expect(engine().notify).toHaveBeenCalledTimes(1);
    const [note, at] = engine().notify.mock.calls[0];
    expect(note).toContain('TERMINOU na conversa "Loja"');
    expect(note).toContain('Botão azul no ar');
    expect(at).toMatchObject({ sessionId: 'loja' });
  });

  it('cala na resposta rápida que ele está vendo, e avisa a que pediu por voz', async () => {
    h.news.finished = [task({ sessionId: 'site' })];
    await vi.advanceTimersByTimeAsync(9000);
    expect(engine().notify).not.toHaveBeenCalled();
    opts().onWork({ id: 't2', sessionId: 'site' }, 'corrige o menu', site);
    expect(call().work).toHaveLength(1);
    h.news = { finished: [task({ id: 't2', sessionId: 'site' })], questions: [], closed: ['t2'] };
    await vi.advanceTimersByTimeAsync(9000);
    expect(engine().notify).toHaveBeenCalledTimes(1);
    expect(call().work).toHaveLength(0);
  });

  it('retorno de demanda sempre é avisado, com o resultado dela', async () => {
    h.news.finished = [task({ sessionId: 'site', durationMs: null, result: 'Relatório pronto' })];
    await vi.advanceTimersByTimeAsync(9000);
    expect(engine().notify.mock.calls[0][0]).toContain('Relatório pronto');
  });

  it('pergunta do agente é falada e a resposta dele volta para ela', async () => {
    const q: OpenQuestion = { id: 'q1', sessionId: 'loja', questions: [{ question: 'Qual cor?', options: [{ label: 'Azul' }] }] };
    h.news.questions = [q];
    await vi.advanceTimersByTimeAsync(20_000);
    expect(engine().notify).toHaveBeenCalledTimes(1);
    expect(engine().notify.mock.calls[0][0]).toContain('pergunta_id="q1"');
    expect((await opts().onTool('responder_pergunta', { pergunta_id: 'q1', respostas: [] })).output.erro).toBeTruthy();
    await opts().onTool('responder_pergunta', { pergunta_id: 'q1', respostas: ['Azul'] });
    expect(h.answerQuestion.mock.calls).toEqual([['q1', [{ question: 'Qual cor?', answer: 'Azul' }]]]);
  });
});

describe('a ligação não cai', () => {
  it('conexão que cai é refeita na mesma conversa, com o microfone como estava', async () => {
    await vi.advanceTimersByTimeAsync(60_000);
    call().toggleMute();
    opts().onEnd('dropped');
    await vi.advanceTimersByTimeAsync(0);
    expect(h.engines).toHaveLength(2);
    expect(call()).toMatchObject({ active: true, sessionId: 'site', muted: true });
    expect(engine().setMuted).toHaveBeenCalledWith(true);
  });

  it('caiu de novo em seguida: desliga em vez de ficar tentando', async () => {
    opts().onEnd('dropped');
    expect(call().active).toBe(false);
  });

  it('renova antes do limite de 60 min, só quando ninguém está falando', async () => {
    opts().onState('playing');
    await vi.advanceTimersByTimeAsync(56 * 60_000);
    expect(h.engines).toHaveLength(1);
    opts().onState('listening');
    await vi.advanceTimersByTimeAsync(0);
    expect(h.engines).toHaveLength(2);
    expect(call().active).toBe(true);
  });

  it('ele pediu para encerrar: desliga', () => {
    opts().onEnd('asked');
    expect(call().active).toBe(false);
  });
});
