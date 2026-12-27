import { useCallback, useEffect, useRef, useState } from 'react';
import { useSession } from '@/hooks/useSession';
import { useAppStore } from '@/hooks/useAppStore';
import { listMessages, sendMessage, cancelMessage, subscribeChat, buildReplyContent, type ChatMessage, type ReplyRef } from '@/services/collaboratorChat';
import { listSessions, createSession, touchSession, listFolders, createFolder } from '@/services/chatSessions';
import { ttsBlob, transcribeBlob, quickAck } from '@/services/voiceSkill';
import { VoiceController, type VoiceState as RawVoiceState } from '@/lib/voiceMode';

const BUKOWISKI_ID = 'bukowiski-thribus';
export const ORB_SESSION_KEY = 'orbSessionId'; // sessão dedicada do orbe (não compartilha c/ o painel)
// Pasta-marcador da sessão do orbe. O painel ESCONDE essa pasta e suas sessões,
// pra que orbe e painel nunca compartilhem a mesma conversa (o orbe dá touch e
// viraria a "mais recente", que o painel auto-seleciona).
export const ORB_FOLDER_NAME = '__orbe__';

function norm(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/** Para o modo voz: "off", "para", "chega", "tchau"… (ou "Bukowiski <comando>"). */
export function isStopPhrase(text: string): boolean {
  const t = norm(text).trim();
  const last = t.split(/\s+/).pop() ?? '';
  if (/^(o+f+|o+fi|o+fe|deslig\w*|par\w*|pare|cheg\w*|tchau|stop|encerr\w*|fech\w*|sai|sair|silencio)$/.test(last)) return true;
  if (/[bmp]uk?[oae]?[wv]i?sk?\w*\s+(o+f|deslig|par|cheg|tchau|stop|encerr|fech|sai|silenci)/.test(t)) return true;
  return false;
}

// Alucinações do Whisper sobre silêncio.
export function isNoise(t: string): boolean {
  const s = t.toLowerCase().trim();
  // Ruído transcrito costuma sair em outro alfabeto ("能找到。").
  if (s.replace(/[^\p{Script=Latin}]/gu, '').length < 2) return true;
  return /amara\.org|legendas?\s+(pela|by)|subtitles?\s+by|obrigad[oa] por (assistir|ver)|^muito obrigad|♪|\[(música|musica|aplausos|risos)\]/i.test(s);
}

export type VoiceState = 'idle' | 'listening' | 'talking' | 'thinking' | 'speaking';
// 'speaking' do motor = usuário falando (VAD detectou voz); 'playing' = TTS tocando.
export const mapVoiceState = (s: RawVoiceState): VoiceState =>
  s === 'processing' ? 'thinking'
  : s === 'playing' ? 'speaking'
  : s === 'speaking' ? 'talking'
  : s === 'idle' ? 'idle'
  : 'listening';

/**
 * Conversa única com o Bukowiski (texto + voz). O modo voz usa o VoiceController
 * (motor contínuo, portado do CORTEX): mic aberto o tempo todo, VAD por energia,
 * fala a resposta em frases. O OrbChat é só a view de texto da mesma conversa.
 */
export function useOrbConversation(enabled = false) {
  const { user } = useSession();
  const userId = user?.id ?? null;

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [voiceActive, setVoiceActive] = useState(false);
  const [state, setState] = useState<VoiceState>('idle');

  const sessionRef = useRef<string | null>(null);
  const orbFolderRef = useRef<string | null>(null); // pasta dedicada do orbe
  const ctrlRef = useRef<VoiceController | null>(null);
  const inputSinkRef = useRef<((t: string) => void) | null>(null);
  // resolver da resposta atual (turn-based): a próxima msg assistant 'done' resolve.
  const pendingReplyRef = useRef<((s: string) => void) | null>(null);
  // id da mensagem do usuário EM PROCESSAMENTO agora — pra cancelar (matar o
  // claude na ponte) quando o usuário mandar parar. Limpo quando a resposta chega.
  const inflightMsgIdRef = useRef<string | null>(null);
  // TTS streaming: callback que recebe o conteúdo PARCIAL da resposta em andamento.
  const partialCbRef = useRef<((t: string) => void) | null>(null);

  // ─── Sessão dedicada do orbe (localStorage) + mensagens ─────────────────────
  // Abrir e trocar de conversa acontecem um por vez, e quem envia espera a vez:
  // senão a mensagem cai numa conversa que a tela não vai mostrar.
  const switching = useRef<Promise<unknown>>(Promise.resolve());
  const inTurn = useCallback(<T>(job: () => Promise<T>): Promise<T> => {
    const run = switching.current.then(job);
    switching.current = run.catch(() => {});
    return run;
  }, []);

  async function orbFolder(uid: string): Promise<string> {
    if (!orbFolderRef.current) {
      const folders = await listFolders(BUKOWISKI_ID, uid);
      const folder = folders.find((f) => f.name === ORB_FOLDER_NAME) ?? await createFolder(BUKOWISKI_ID, uid, ORB_FOLDER_NAME);
      orbFolderRef.current = folder.id;
    }
    return orbFolderRef.current;
  }

  async function startSession(uid: string): Promise<string> {
    const { id } = await createSession(BUKOWISKI_ID, uid, { title: 'Orbe — conversa rápida', folderId: await orbFolder(uid) });
    localStorage.setItem(ORB_SESSION_KEY, id);
    return id;
  }

  /** Abre a conversa guardada ou começa outra. Sem rede lança sem mudar nada: criar às cegas perderia a guardada. */
  async function openSession(uid: string): Promise<string> {
    const stored = localStorage.getItem(ORB_SESSION_KEY);
    const [folderId, sessions] = await Promise.all([orbFolder(uid), listSessions(BUKOWISKI_ID, uid)]);
    // Só reusa a sessão guardada se ela existe E está na pasta do orbe. Se o
    // estado antigo apontava p/ uma sessão do painel (contaminada), cria nova.
    let sid = stored && sessions.some((s) => s.id === stored && s.folderId === folderId) ? stored : null;
    let msgs = sid ? await listMessages(sid) : [];
    // Sessão VELHA (última msg > 12h) → começa limpa. A thread eterna da orbe
    // era o que a deixava lenta vs o modo voz do painel: a ponte reprocessava
    // um contexto gordo a cada turno. Conversa rápida pede sessão enxuta.
    const ORB_STALE_MS = 12 * 60 * 60 * 1000;
    const lastAt = msgs.length ? new Date(msgs[msgs.length - 1].createdAt).getTime() : 0;
    if (sid && lastAt && Date.now() - lastAt > ORB_STALE_MS) { sid = null; msgs = []; }
    sid ??= await startSession(uid);
    sessionRef.current = sid;
    setMessages(msgs);
    return sid;
  }

  /** Conversa da próxima mensagem. A chave guardada manda: outra janela pode ter começado uma nova ou levado esta embora. */
  function ensureSession(uid: string): Promise<string> {
    return inTurn(async () => {
      const held = sessionRef.current;
      return held && held === localStorage.getItem(ORB_SESSION_KEY) ? held : openSession(uid);
    });
  }

  useEffect(() => {
    if (userId) inTurn(() => openSession(userId)).catch(() => { /* sem rede: a próxima mensagem tenta de novo */ });
  }, [userId, inTurn]);

  const refetch = useCallback(async () => {
    const sid = sessionRef.current;
    if (!sid) return;
    const rows = await listMessages(sid).catch(() => null);
    // Sem rede fica o que já está na tela; e a conversa pode ter trocado durante a leitura.
    if (rows && sessionRef.current === sid) setMessages(rows);
  }, []);

  useEffect(() => {
    // Só assina o realtime quando o orbe está EM USO (chat aberto ou voz ativa).
    // Ocioso, o orbe flutuante fica montado o app inteiro e antes mantinha um 2º
    // canal Supabase recebendo TODO evento do usuário em paralelo ao painel —
    // duplicava a carga de realtime na sessão longa. Sem uso, não há canal.
    if (!userId || (!enabled && !voiceActive)) return;
    if (sessionRef.current) refetch(); // ao (re)ativar, sincroniza a thread na hora
    else ensureSession(userId).catch(() => { /* sem rede: a próxima mensagem tenta de novo */ });
    // Só refetch se o evento for da sessão do orbe — antes qualquer mensagem de
    // qualquer conversa disparava um SELECT * da thread do orbe à toa.
    let last = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const throttled = () => {
      const wait = 350 - (Date.now() - last);
      if (wait <= 0) { last = Date.now(); refetch(); }
      else if (!timer) { timer = setTimeout(() => { timer = null; last = Date.now(); refetch(); }, wait); }
    };
    const unsub = subscribeChat(userId, (info) => {
      if (info && info.sessionId && info.sessionId !== sessionRef.current) return;
      throttled();
    });
    return () => { if (timer) clearTimeout(timer); unsub(); };
  }, [userId, enabled, voiceActive, refetch]);

  // Resolve a resposta pendente quando a msg assistant 'done' chega (realtime);
  // enquanto 'processing', alimenta o TTS streaming com o conteúdo parcial.
  useEffect(() => {
    if (messages.length === 0) return;
    const last = messages[messages.length - 1];
    if (last.role !== 'assistant') return;
    if (last.status === 'processing' && last.content) partialCbRef.current?.(last.content);
    if (last.status === 'done' && pendingReplyRef.current) {
      const resolve = pendingReplyRef.current;
      pendingReplyRef.current = null;
      resolve(last.content);
    }
  }, [messages]);

  // Envia o texto e RESOLVE com a resposta do daemon (via realtime). Recria a
  // sessão se ela sumiu (FK). Usado pelo modo voz e pelo chat de texto.
  const sendAndAwait = useCallback(async (textArg: string, isVoice = false, replyRef: ReplyRef | null = null): Promise<string> => {
    const text = textArg.trim();
    if (!text || !userId) return '';
    // Reply/quote: o marcador fica embutido no content (invisível na UI, lido pela ponte).
    const content = buildReplyContent(replyRef, text);
    const show = (sessionId: string) => setMessages((m) => [...m, { id: `tmp-${m.length}`, sessionId, agentId: BUKOWISKI_ID, userId, role: 'user', content, status: 'pending', channel: 'thribus', error: null, attachments: [], createdAt: '' }]);
    try {
      let sid = await ensureSession(userId);
      show(sid);
      let sent;
      try {
        sent = await sendMessage(sid, BUKOWISKI_ID, userId, content, undefined, isVoice);
      } catch (e) {
        if (!/foreign key|violates|constraint/i.test((e as Error).message)) throw e;
        sessionRef.current = null;
        sid = await ensureSession(userId); // relê a tela inteira, sem a mensagem que está indo
        show(sid);
        sent = await sendMessage(sid, BUKOWISKI_ID, userId, content, undefined, isVoice);
      }
      if (sessionRef.current !== sid) return ''; // trocou de conversa enquanto gravava: a resposta fica na outra
      inflightMsgIdRef.current = sent.id; // pra cancelar na ponte se pedir parada
      await touchSession(sid);
    } catch (e) {
      setMessages((m) => m.filter((x) => !x.id.startsWith('tmp-')));
      useAppStore.getState().addToast('Falha ao enviar: ' + (e as Error).message, 'red');
      return '';
    }
    // aguarda a resposta do daemon (realtime) — timeout de segurança em 4min
    const reply = await new Promise<string>((resolve) => {
      pendingReplyRef.current = resolve;
      setTimeout(() => { if (pendingReplyRef.current === resolve) { pendingReplyRef.current = null; resolve(''); } }, 240000);
    });
    inflightMsgIdRef.current = null; // resposta chegou (ou timeout) → nada mais a cancelar
    return reply;
  }, [userId]);

  // ─── Modo voz (VoiceController) ─────────────────────────────────────────────
  // `initialText`: comando que veio JUNTO da wake word ("Bukowiski, me dá o
  // status") — entra direto na fila de turnos, sem esperar você repetir.
  const startVoice = useCallback((initialText?: string) => {
    if (ctrlRef.current) {
      if (initialText) ctrlRef.current.injectText(initialText);
      return;
    }
    const ctrl = new VoiceController({
      transcribe: async (blob) => (await transcribeBlob(BUKOWISKI_ID, blob)) ?? '',
      tts: (txt) => ttsBlob(BUKOWISKI_ID, txt),
      sendAndAwait: (t) => sendAndAwait(t, true), // voz → modelo leve na ponte
      quickAck: (t) => quickAck(BUKOWISKI_ID, t),
      isNoise,
      isStopPhrase, // barge-in: "parar"/"Bukowiski parar" corta a resposta no meio
      // Interrompeu com um pedido novo (não "parar") → enfileira e confirma:
      bargeAck: 'Beleza, anotei. Termino isso e já já vejo seu pedido.',
      // TTS streaming: fala frase-a-frase conforme a ponte streama a resposta.
      watchPartial: (cb) => {
        partialCbRef.current = cb;
        return () => { if (partialCbRef.current === cb) partialCbRef.current = null; };
      },
      onState: (s) => setState(mapVoiceState(s)),
      onTranscript: (t) => { if (isStopPhrase(t)) stopVoice(); },
      onError: (e) => useAppStore.getState().addToast(e.message, 'red'),
    });
    ctrlRef.current = ctrl;
    setVoiceActive(true);
    ctrl.start().then(() => {
      // Microfone negado ou ocupado: o motor avisa e não começa; sem isto a tela ficaria "ligando" pra sempre.
      if (ctrlRef.current === ctrl && !ctrl.active) stopVoice({ keepTask: true });
    });
    if (initialText) ctrl.injectText(initialText);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sendAndAwait]);

  // Se o realtime cair, a resposta ainda aparece.
  const awaiting = messages.some((m) => m.status === 'pending' || m.status === 'processing');
  useEffect(() => {
    if (!awaiting || (!enabled && !voiceActive)) return;
    const t = window.setInterval(refetch, 10_000);
    return () => window.clearInterval(t);
  }, [awaiting, enabled, voiceActive, refetch]);

  // `keepTask` só desliga o microfone: o pedido segue e a resposta fica na conversa.
  const stopVoice = useCallback((opts?: { keepTask?: boolean }) => {
    if (!opts?.keepTask) {
      // "Parar" também MATA o processo na ponte (senão o claude segue rodando e
      // queimando a janela mesmo com a voz fechada). Cancela a msg em voo.
      const inflight = inflightMsgIdRef.current;
      inflightMsgIdRef.current = null;
      pendingReplyRef.current = null;
      if (inflight) cancelMessage(inflight).catch(() => { /* best-effort */ });
    }
    ctrlRef.current?.stop();
    ctrlRef.current = null;
    setVoiceActive(false);
    setState('idle');
  }, []);

  useEffect(() => () => { ctrlRef.current?.stop(); ctrlRef.current = null; }, []);

  // "/limpar": abre uma sessão NOVA da orbe (contexto zerado — nada é
  // reprocessado). A antiga fica no histórico da pasta __orbe__.
  const resetSession = useCallback(async (opts?: { keepTask?: boolean }) => {
    if (!userId) return;
    stopVoice(opts);
    try {
      await inTurn(async () => {
        sessionRef.current = await startSession(userId);
        // O pedido que continua é da conversa anterior: parar a voz nesta não pode cancelar ele.
        inflightMsgIdRef.current = null;
        pendingReplyRef.current = null;
        setMessages([]);
      });
    } catch {
      useAppStore.getState().addToast('Não consegui criar a conversa nova.', 'red');
      return;
    }
    useAppStore.getState().addToast('Conversa nova, com o contexto zerado', 'green');
  }, [userId, stopVoice, inTurn]);

  // Chat de texto (OrbChat) — envia sem TTS. `reply` opcional (citação).
  const send = useCallback((textArg: string, replyRef: ReplyRef | null = null) => { void sendAndAwait(textArg, false, replyRef).then(() => refetch()); }, [sendAndAwait, refetch]);

  const waiting = messages.length > 0 && messages[messages.length - 1].role === 'user' && ['pending', 'processing'].includes(messages[messages.length - 1].status);

  return {
    messages,
    voiceActive,
    state,
    listening: state === 'listening',
    talking: state === 'talking',
    speaking: state === 'speaking',
    waiting,
    sttSupported: typeof navigator !== 'undefined' && !!navigator.mediaDevices,
    send,
    startVoice,
    stopVoice,
    resetSession,
    bindInputSink: (fn: ((t: string) => void) | null) => { inputSinkRef.current = fn; },
    listenForInput: () => { /* push-to-talk do input: usa o modo voz */ },
  };
}

export type OrbConversation = ReturnType<typeof useOrbConversation>;
