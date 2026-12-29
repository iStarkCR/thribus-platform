/**
 * Chamada de voz do painel: UMA, global, acima das páginas. Ela está sempre em uma conversa
 * (`place`) e muda de conversa sem cair. O TalkPage só informa o que está aberto (`setOpen`);
 * a orbe e o TalkPage mostram e controlam.
 *
 * Dois motores: tempo real (RealtimeVoice) e, se ele não abrir, o clássico (VoiceController).
 */
import { create } from 'zustand';
import { useAppStore } from '@/hooks/useAppStore';
import { isNoise, isStopPhrase, mapVoiceState, type VoiceState } from '@/hooks/useOrbConversation';
import { arrivalNote, buildRealtimeInstructions, RealtimeVoice, type VoicePlace } from '@/lib/realtimeVoice';
import { VoiceController, type VoiceTurn } from '@/lib/voiceMode';
import { OTHER_CHAT_TOOL, otherChat } from '@/lib/otherChat';
import { supabase } from '@/lib/supabase';
import { askedAloud, followMode, followQuestion, pickArrival, where, worthTelling, yesOrNo } from '@/lib/voiceFollow';
import { answerQuestion } from '@/services/chatInteraction';
import { createSession, getSession, renameSession, touchSession, UNTITLED } from '@/services/chatSessions';
import { cancelMessage, findReply, listMessages, sendMessage, waitForReply, type ChatMessage } from '@/services/collaboratorChat';
import { listVoiceNews, subscribeVoiceNews, type FinishedTask, type OpenQuestion } from '@/services/voiceWatch';
import { quickAck, transcribeBlob, ttsBlob } from '@/services/voiceSkill';

export type VoiceEngine = 'realtime' | 'classic';
/** Flutuante (orbe; no celular, pílula), coluna ao lado do chat ou tela cheia. */
export type VoiceView = 'float' | 'split' | 'full';
type SessionDraft = NonNullable<Parameters<typeof createSession>[2]>;

const BUKOWISKI_ID = 'bukowiski-thribus';
const ENGINE_KEY = 'thribus.voiceEngine';
const VIEW_KEY = 'thribus.voiceView';
const SETTLE_MS = { ask: 1500, auto: 700 }; // ele pode só estar passando pelas conversas
const RENEW_MS = 55 * 60_000; // a OpenAI encerra a sessão aos 60 min
const REDIAL_GAP_MS = 30_000;
const WATCH_MS = 8000;
const CLASSIC_REPLY_MS = 240_000;

const stored = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => {
  try { return allowed.find((v) => v === localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
const store = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* quota/privado */ } };
const toast = (text: string, color: 'red' | 'amber') => useAppStore.getState().addToast(text, color);

interface StartOptions {
  engine?: VoiceEngine;
  /** Comando que veio junto da palavra de ativação. */
  say?: string;
  /** Pasta e modelo escolhidos na tela inicial, se a conversa ainda não existir. */
  draft?: () => SessionDraft;
}

export interface VoiceTask { label: string; pedido: string; announce: string; speak: string; onSent?: (sid: string) => void }

interface VoiceCall {
  active: boolean;
  connecting: boolean;
  running: VoiceEngine;
  state: VoiceState;
  muted: boolean;
  caption: { user: string; assistant: string };
  turns: VoiceTurn[];
  /** Trabalho pedido por voz que ainda roda na ponte. */
  work: VoiceTurn[];
  level: number;
  playLevel: number;
  view: VoiceView;
  sessionId: string | null;
  title: string | null;
  agentId: string;
  /** Conversa que a chamada criou na primeira fala (o TalkPage abre se nada estiver aberto). */
  createdId: string | null;
  /** Conversa aberta na tela, ou a última que esteve. */
  open: VoicePlace | null;
  onScreen: boolean;
  /** Conversa para onde a voz ofereceu ir. */
  offer: VoicePlace | null;

  setUser: (user: { id: string; name: string } | null) => void;
  setOpen: (open: VoicePlace) => void;
  leaveChat: () => void;
  start: (opts?: StartOptions) => Promise<void>;
  /** `keepTask`: só desliga o microfone; o pedido em andamento segue. */
  hangUp: (opts?: { keepTask?: boolean }) => void;
  toggleMute: () => void;
  switchEngine: () => void;
  setView: (view: VoiceView) => void;
  answerOffer: (go: boolean) => void;
  dropSession: (id: string) => void;
  editTurn: (id: string, text: string) => void;
  removeTurn: (id: string) => void;
  /** Tarefa do painel narrada em voz. Falso = sem tempo real; quem chamou resolve por texto. */
  runTask: (task: VoiceTask, draft?: () => SessionDraft) => Promise<boolean>;
}

const IDLE = {
  active: false, connecting: false, state: 'idle' as VoiceState, muted: false, caption: { user: '', assistant: '' },
  turns: [], work: [], level: 0, playLevel: 0, sessionId: null, title: null, createdId: null, offer: null,
};

export const useVoiceCall = create<VoiceCall>((set, get) => {
  let user: { id: string; name: string } | null = null;
  let engine: RealtimeVoice | VoiceController | null = null;
  let place: VoicePlace = { sessionId: null, agentId: BUKOWISKI_ID, title: null };
  let draft: (() => SessionDraft) | undefined;
  let creating: { place: VoicePlace; id: Promise<string | null> } | null = null;
  let abort = new AbortController();
  let inflight: string | null = null; // pedido do motor clássico em andamento
  let refused: string | null = null; // conversa em que ele preferiu não ter a voz
  let settle: ReturnType<typeof setTimeout> | null = null;
  let renew: ReturnType<typeof setTimeout> | null = null;
  let renewDue = false;
  let lastDial = 0;
  let stopWatch: (() => void) | null = null;
  const awaited = new Set<string>();
  const told = new Set<string>();
  const questions = new Map<string, OpenQuestion>();
  const smooth = { level: 0, play: 0, levelAt: 0, playAt: 0 };

  const realtime = () => (engine instanceof RealtimeVoice ? engine : null);
  const isHere = (sessionId: string | null) => sessionId !== null && sessionId === place.sessionId;

  function settleAt(next: VoicePlace) {
    place = next;
    set({ sessionId: next.sessionId, title: next.title, agentId: next.agentId, offer: null });
  }

  /** Falas simultâneas antes de a conversa existir esperam a mesma criação. */
  async function ensureSession(at: VoicePlace, firstWords?: string): Promise<string | null> {
    if (at.sessionId && at.title === UNTITLED && firstWords) {
      at.title = firstWords.slice(0, 40);
      if (place === at) set({ title: at.title });
      void renameSession(at.sessionId, at.title).catch(() => {});
    }
    if (at.sessionId || !user) return at.sessionId;
    if (creating?.place !== at) {
      const id = createSession(at.agentId, user.id, { ...draft?.(), title: firstWords?.slice(0, 40) })
        .then((s) => {
          at.sessionId = s.id;
          at.title = s.title;
          if (place === at) set({ sessionId: s.id, title: s.title });
          if (get().active) set({ createdId: s.id });
          return s.id;
        })
        .catch(() => null)
        .finally(() => { if (creating?.place === at) creating = null; });
      creating = { place: at, id };
    }
    return creating!.id;
  }

  // ─── Medidores (esfera): suavizados e no máximo ~12 atualizações por segundo ───
  function onLevel(rms: number) {
    smooth.level = smooth.level * 0.7 + Math.min(1, rms / 0.25) * 0.3;
    const now = performance.now();
    if (now - smooth.levelAt > 80) { smooth.levelAt = now; set({ level: smooth.level }); }
  }
  function onPlaybackLevel(rms: number) {
    smooth.play = smooth.play * 0.6 + Math.min(1, rms / 0.18) * 0.4;
    const now = performance.now();
    if (now - smooth.playAt > 70) { smooth.playAt = now; set({ playLevel: smooth.play }); }
  }

  // ─── Troca de conversa ─────────────────────────────────────────────────────────
  function considerOpen() {
    if (settle) { clearTimeout(settle); settle = null; }
    const { active, open, onScreen, offer } = get();
    if (!active) return;
    if (!onScreen || !open?.sessionId || open.sessionId === place.sessionId) {
      if (offer) { set({ offer: null }); realtime()?.dropLine(); }
      if (open?.sessionId !== refused) refused = null;
      return;
    }
    if (open.sessionId === refused || open.sessionId === offer?.sessionId) return;
    refused = null;
    const go = followMode.get() === 'auto' || !place.sessionId;
    settle = setTimeout(() => {
      settle = null;
      const target = get().open;
      if (!get().active || !target?.sessionId || target.sessionId === place.sessionId) return;
      if (go) { void moveTo(target); return; }
      set({ offer: target });
      const question = followQuestion(target.title);
      const rt = realtime();
      if (rt) rt.say(question, `[Ele abriu outra conversa${target.title ? `, "${target.title}"` : ''}. Você continua na anterior até ele aceitar. Quando ele responder, chame trocar_de_conversa com ir=true ou ir=false.]`);
      else if (engine instanceof VoiceController) engine.say(question);
    }, go ? SETTLE_MS.auto : SETTLE_MS.ask);
  }

  async function moveTo(target: VoicePlace) {
    const next = { ...target };
    settleAt(next);
    refused = null;
    const phrase = pickArrival();
    if (engine instanceof VoiceController) { engine.say(phrase); return; }
    const context = await listMessages(next.sessionId!).catch(() => [] as ChatMessage[]);
    if (place === next) realtime()?.say(phrase, arrivalNote({ userName: user?.name ?? 'Usuário', title: next.title, context }));
  }

  function answerOffer(go: boolean) {
    const { open, offer } = get();
    const target = open?.sessionId && open.sessionId !== place.sessionId ? open : offer;
    if (!target?.sessionId) return false;
    realtime()?.dropLine();
    if (go) void moveTo(target);
    else { refused = target.sessionId; set({ offer: null }); }
    return true;
  }

  // ─── Avisos: tarefas que terminam e perguntas em aberto ────────────────────────
  const placeOf = async (sessionId: string): Promise<VoicePlace> => {
    if (isHere(sessionId)) return place;
    const s = await getSession(sessionId).catch(() => null);
    return { sessionId, agentId: s?.agentId ?? place.agentId, title: s?.title ?? null };
  };

  async function tellFinished(t: FinishedTask) {
    const sid = t.sessionId!;
    const at = await placeOf(sid);
    const here = isHere(sid);
    const failed = t.status === 'error';
    const rt = realtime();
    if (!rt) {
      if (engine instanceof VoiceController) engine.say(`${failed ? 'Deu erro na tarefa' : 'Terminou a tarefa'} ${where(at.title, here)}.`);
      return;
    }
    const result = failed ? t.error ?? 'erro na ponte' : t.result ?? await findReply(sid, t.id, t.createdAt).catch(() => '');
    if (realtime() !== rt) return;
    await rt.notify([
      `[Uma tarefa ${failed ? 'deu ERRO' : 'TERMINOU'} ${where(at.title, here)}. Avise agora${here ? '' : ', começando por dizer de qual conversa é'}, em ${here ? '2 a 4' : '1 ou 2'} frases, só o essencial.]`,
      `Pedido: ${t.request.replace(/\s+/g, ' ').slice(0, 300)}`,
      `${failed ? 'Erro' : 'Resultado'}: ${speakable(result).slice(0, here ? 4000 : 1500)}`,
    ].join('\n'), at);
  }

  async function tellQuestion(q: OpenQuestion) {
    const at = await placeOf(q.sessionId);
    const here = isHere(q.sessionId);
    const rt = realtime();
    if (rt) {
      await rt.notify(`[O agente parou ${where(at.title, here)} e precisa de uma resposta dele. Diga isso${here ? '' : ', começando por dizer de qual conversa é'}, e faça a pergunta de forma natural. ` +
        `Quando ele responder, chame responder_pergunta com pergunta_id="${q.id}".]\n${askedAloud(q.questions)}`, at);
    } else if (engine instanceof VoiceController) {
      engine.say(`Preciso de uma resposta sua ${where(at.title, here)}. ${q.questions[0]?.question ?? ''} Responda na tela.`);
    }
  }

  function watch(userId: string) {
    const since = new Date().toISOString();
    let busy = false;
    let again = false;
    let on = true;
    const check = async () => {
      if (busy) { again = true; return; }
      busy = true;
      try {
        const news = await listVoiceNews(userId, since, get().work.map((w) => w.id));
        if (!on) return;
        for (const t of news.finished) {
          if (told.has(t.id) || awaited.has(t.id)) continue;
          told.add(t.id);
          const seeing = get().onScreen ? get().open?.sessionId ?? null : null;
          const asked = t.result !== null || get().work.some((w) => w.id === t.id);
          if (worthTelling(t, seeing, asked)) await tellFinished(t);
        }
        if (news.closed.length) set((s) => ({ work: s.work.filter((w) => !news.closed.includes(w.id)) }));
        const pending = new Set(news.questions.map((q) => q.id));
        for (const id of questions.keys()) if (!pending.has(id)) questions.delete(id);
        for (const q of news.questions) {
          if (questions.has(q.id)) continue;
          questions.set(q.id, q);
          await tellQuestion(q);
        }
      } catch { /* rede fora: a próxima volta cobre */ } finally {
        busy = false;
        if (again && on) { again = false; void check(); }
      }
    };
    let soon: ReturnType<typeof setTimeout> | null = null;
    const off = subscribeVoiceNews(userId, () => { soon ??= setTimeout(() => { soon = null; void check(); }, 600); });
    const every = setInterval(() => void check(), WATCH_MS);
    void check();
    return () => { on = false; off(); clearInterval(every); if (soon) clearTimeout(soon); };
  }

  // ─── Ferramentas que o motor em tempo real devolve pra cá ──────────────────────
  async function onTool(name: string, args: Record<string, unknown>): Promise<{ output: Record<string, unknown>; quiet?: boolean }> {
    if (name === 'trocar_de_conversa') {
      const go = args.ir !== false;
      if (!answerOffer(go)) return { output: { erro: 'nenhuma outra conversa aberta na tela' } };
      // Na ida, quem fala é a frase de chegada.
      return go ? { output: { ok: true }, quiet: true } : { output: { ok: true, instrucao: 'Você fica nesta conversa. Confirme em poucas palavras e não pergunte de novo.' } };
    }
    if (name === OTHER_CHAT_TOOL.name) {
      if (!user || !supabase) return { output: { erro: 'sem acesso às conversas' } };
      const { text, sent } = await otherChat(supabase, { userId: user.id, currentId: place.sessionId, currentTitle: place.title }, args);
      if (sent) set((s) => ({ work: [...s.work, { id: sent.id, text: sent.pedido, status: 'processing' }] }));
      return { output: { resultado: text } };
    }
    if (name === 'responder_pergunta') {
      const q = questions.get(String(args.pergunta_id ?? ''));
      const answers = (Array.isArray(args.respostas) ? args.respostas : [args.respostas]).map((a) => String(a ?? '').trim());
      if (!q) return { output: { erro: 'essa pergunta já foi respondida ou expirou' } };
      if (q.questions.some((_, i) => !answers[i])) return { output: { erro: `faltam respostas: são ${q.questions.length} perguntas` } };
      await answerQuestion(q.id, q.questions.map((x, i) => ({ question: x.question, answer: answers[i] })));
      return { output: { ok: true, instrucao: 'Confirme em poucas palavras; o agente vai continuar.' } };
    }
    if (name === 'parar_tarefa') {
      if (!place.sessionId) return { output: { erro: 'nada rodando' } };
      const open = (await listMessages(place.sessionId)).filter((m) => m.role === 'user' && (m.status === 'pending' || m.status === 'processing'));
      if (!open.length) return { output: { erro: 'nada rodando nesta conversa' } };
      await Promise.all(open.map((m) => cancelMessage(m.id)));
      const ids = new Set(open.map((m) => m.id));
      set((s) => ({ work: s.work.filter((w) => !ids.has(w.id)) }));
      return { output: { ok: true } };
    }
    return { output: { erro: `ferramenta desconhecida: ${name}` } };
  }

  // ─── Motores ───────────────────────────────────────────────────────────────────
  async function dialRealtime(): Promise<RealtimeVoice | null> {
    if (!user) return null;
    const me = user;
    const at = place;
    const mine = () => engine === rt;
    const rt: RealtimeVoice = new RealtimeVoice({
      userId: me.id,
      instructions: (at.sessionId ? listMessages(at.sessionId).catch(() => []) : Promise.resolve([]))
        .then((context) => buildRealtimeInstructions({ userName: me.name, title: at.title, context })),
      place: () => place,
      ensureSessionId: ensureSession,
      onWork: (msg, pedido) => {
        set((s) => ({ work: [...s.work, { id: msg.id, text: pedido, status: 'processing' }] }));
        if (msg.sessionId) touchSession(msg.sessionId).catch(() => {});
      },
      onAwait: (id, state) => {
        if (state === 'waiting') { awaited.add(id); return; }
        if (state === 'answered') told.add(id);
        awaited.delete(id);
      },
      onTool,
      onState: (s) => {
        if (!mine()) return;
        set({ state: mapVoiceState(s) });
        if (renewDue && s === 'listening') void redial();
      },
      onLevel,
      onPlaybackLevel,
      onTurns: (turns) => { if (mine()) set({ turns }); },
      onCaption: (c) => set((s) => ({ caption: c.role === 'user' ? { user: c.text, assistant: '' } : { ...s.caption, assistant: c.text } })),
      onError: (e) => toast(e.message, 'red'),
      onEnd: (why) => {
        if (!mine()) return;
        if (why === 'dropped' && Date.now() - lastDial > REDIAL_GAP_MS) { void redial(); return; }
        if (why === 'dropped') toast('A chamada de voz caiu.', 'red');
        get().hangUp({ keepTask: true });
      },
    });
    engine = rt;
    lastDial = Date.now();
    renewDue = false;
    set({ running: 'realtime', connecting: true });
    try {
      await rt.start();
      if (!mine()) return null;
      if (renew) clearTimeout(renew);
      renew = setTimeout(() => { renewDue = true; if (get().state === 'listening') void redial(); }, RENEW_MS);
      if (get().muted) rt.setMuted(true);
      return rt;
    } catch (e) {
      if (!mine()) return null; // desligou durante a conexão
      toast(`Voz em tempo real indisponível (${(e as Error).message}). Usando o modo clássico.`, 'amber');
      await dialClassic();
      return null;
    } finally {
      if (engine !== null) set({ connecting: false });
    }
  }

  /** Refaz a ligação na mesma conversa: sessão perto do limite ou conexão que caiu. */
  async function redial() {
    const old = engine;
    engine = null;
    old?.stop();
    if (get().active) await dialRealtime();
  }

  async function classicReply(text: string, at: VoicePlace): Promise<string> {
    if (!user) return '';
    const sid = await ensureSession(at, text);
    if (!sid) return '';
    let sent: ChatMessage;
    try {
      sent = await sendMessage(sid, at.agentId, user.id, text, undefined, true);
    } catch (e) {
      toast('Falha ao enviar: ' + (e as Error).message, 'red');
      return '';
    }
    inflight = sent.id;
    awaited.add(sent.id);
    touchSession(sid).catch(() => {});
    const res = await waitForReply(sent, { timeoutMs: CLASSIC_REPLY_MS, intervalMs: 800, signal: abort.signal });
    if (res.kind !== 'timeout') told.add(sent.id);
    awaited.delete(sent.id);
    if (inflight === sent.id) inflight = null;
    return res.kind === 'done' ? res.content : '';
  }

  async function dialClassic() {
    const ctrl: VoiceController = new VoiceController({
      transcribe: async (b) => (await transcribeBlob(place.agentId, b)) ?? '',
      tts: (t) => ttsBlob(place.agentId, t),
      sendAndAwait: (t, mark) => classicReply(t, (mark as VoicePlace | undefined) ?? place),
      mark: () => place,
      intercept: (t) => {
        const yes = get().offer ? yesOrNo(t) : null;
        return yes !== null && answerOffer(yes);
      },
      quickAck: (t) => quickAck(place.agentId, t),
      isNoise,
      isStopPhrase, // "parar"/"Bukowiski parar" corta a resposta no meio
      bargeAck: 'Beleza, anotei. Termino isso e já já vejo seu pedido.',
      onState: (s) => { if (engine === ctrl) set({ state: mapVoiceState(s) }); },
      onLevel,
      onPlaybackLevel,
      onTurns: (turns) => { if (engine === ctrl) set({ turns }); },
      onTranscript: (t) => { set({ caption: { user: t, assistant: '' } }); if (isStopPhrase(t)) get().hangUp(); },
      onReply: (t) => set((s) => ({ caption: { ...s.caption, assistant: t } })),
      onError: (e) => toast(e.message, 'red'),
    });
    engine = ctrl;
    set({ running: 'classic' });
    await ctrl.start();
    if (engine !== ctrl) return;
    if (!ctrl.active) { get().hangUp({ keepTask: true }); return; } // microfone negado: o motor já avisou
    if (get().muted) ctrl.setMuted(true);
  }

  return {
    ...IDLE,
    running: stored(ENGINE_KEY, ['realtime', 'classic'], 'realtime'),
    view: stored(VIEW_KEY, ['float', 'split', 'full'], 'float'),
    agentId: BUKOWISKI_ID,
    open: null,
    onScreen: false,

    setUser: (next) => { user = next; },
    setOpen: (open) => {
      if (isHere(open.sessionId) && open.title !== place.title) { place.title = open.title; set({ title: open.title }); }
      set({ open, onScreen: true });
      considerOpen();
    },
    leaveChat: () => { set({ onScreen: false }); considerOpen(); },

    start: async (opts = {}) => {
      if (engine) { if (opts.say) await speakFor(opts.say); return; }
      if (!user) return;
      draft = opts.draft;
      abort = new AbortController();
      refused = null;
      settleAt({ ...(get().open ?? { sessionId: null, agentId: BUKOWISKI_ID, title: null }) });
      set({ active: true, createdId: null });
      const { id } = user;
      if ((opts.engine ?? stored(ENGINE_KEY, ['realtime', 'classic'], 'realtime')) === 'realtime') await dialRealtime();
      else await dialClassic();
      if (get().active) stopWatch ??= watch(id);
      if (opts.say) await speakFor(opts.say);
    },

    hangUp: ({ keepTask = false } = {}) => {
      if (!get().active) return;
      const running = inflight;
      inflight = null;
      if (running && !keepTask) cancelMessage(running).catch(() => { /* melhor esforço */ });
      const old = engine;
      engine = null;
      old?.stop();
      abort.abort();
      stopWatch?.();
      stopWatch = null;
      if (settle) clearTimeout(settle);
      if (renew) clearTimeout(renew);
      settle = renew = null;
      renewDue = false;
      awaited.clear(); told.clear(); questions.clear();
      smooth.level = smooth.play = 0;
      set(IDLE);
    },

    toggleMute: () => {
      const muted = !get().muted;
      set({ muted });
      engine?.setMuted(muted);
    },

    switchEngine: () => {
      const next: VoiceEngine = get().running === 'realtime' ? 'classic' : 'realtime';
      store(ENGINE_KEY, next);
      const old = engine;
      engine = null;
      old?.stop();
      if (renew) clearTimeout(renew);
      void (next === 'realtime' ? dialRealtime() : dialClassic());
    },

    setView: (view) => { store(VIEW_KEY, view); set({ view }); },
    answerOffer: (go) => { answerOffer(go); },
    dropSession: (id) => { if (isHere(id)) settleAt({ sessionId: null, agentId: place.agentId, title: null }); },
    editTurn: (id, text) => engine?.editTurn(id, text),
    removeTurn: (id) => engine?.removeTurn(id),

    runTask: async (task, from) => {
      if (!get().active) await get().start({ engine: 'realtime', draft: from });
      const rt = realtime();
      if (rt) void rt.runTask(task);
      return rt !== null;
    },
  };

  async function speakFor(text: string) {
    if (engine instanceof VoiceController) engine.injectText(text);
    else await realtime()?.hear(text);
  }
});

const speakable = (s: string) => s.replace(/```[\s\S]*?```/g, ' ').replace(/!\[[^\]]*\]\([^)]*\)/g, '').trim();
