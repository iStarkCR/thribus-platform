/**
 * Chat compacto com um colaborador dentro do Escritório 3D. Reaproveita os
 * serviços do chat (sessões, mensagens, realtime) — mesmo fluxo do TalkPage e
 * do orbe, só que numa sessão dedicada "Escritório" por colaborador, para não
 * misturar com as conversas do painel.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ExternalLink, Loader2, MessageCircle, RotateCcw, Send, Square } from 'lucide-react';
import type { Agent } from '@/types';
import { useSession } from '@/hooks/useSession';
import { useAppStore } from '@/hooks/useAppStore';
import {
  cancelMessage,
  chatConfigured,
  listMessages,
  parseReply,
  sendMessage,
  subscribeChat,
  type ChatMessage,
} from '@/services/collaboratorChat';
import { createSession, listSessions, touchSession, type ChatSession } from '@/services/chatSessions';
import { StreamingMarkdown } from '@/components/chat/StreamingMarkdown';
import { ThinkingActivity } from '@/components/shared/ThinkingActivity';
import { AgentFace } from '@/components/shared/AgentFace';
import { splitFinalMarker } from '@/components/shared/Markdown';
import type { OfficeEngineApi } from './engine/contracts';

/**
 * Empresa cujo time a ponte (bukowiski-bridge, rodando no Mac do Charles)
 * atende. Colaboradores de clientes rodam pelo worker de canais (Talki,
 * WhatsApp), que não responde mensagens enviadas pelo painel — então o chat
 * inline só é oferecido para o time interno.
 */
export const INTERNAL_COMPANY = 'Thribus Tech (Interno)';

/** Título da sessão dedicada (uma por colaborador) usada pelo Escritório. */
export const OFFICE_SESSION_TITLE = 'Escritório';

/** Sem a ponte marcar 'processing' nesse tempo, ela provavelmente está offline. */
const BRIDGE_STALE_MS = 15000;
/** Na thread compacta só as últimas mensagens; o histórico completo fica no chat. */
const MAX_VISIBLE = 40;
const ACK_LINE = 'Recebi, já vejo isso.';

const findOfficeSession = (sessions: ChatSession[]) =>
  sessions.find((x) => x.source === 'panel' && !x.archivedAt && x.title === OFFICE_SESSION_TITLE) ?? null;

export function companyLabel(name: string): string {
  return name.replace(/\s*\(interno\)\s*$/i, '').trim() || name;
}

/** Primeira frase legível da resposta (sem markdown), para o balão no 3D. */
export function firstSentence(raw: string, max = 90): string {
  const split = splitFinalMarker(raw);
  const text = (split ? split.answer : raw)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|[-*+]|\d+\.|>)\s+/gm, '')
    .replace(/[*_`~|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';
  const m = /^(.+?[.!?])(?=\s|$)/.exec(text);
  const s = (m ? m[1] : text).trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1).replace(/\s+\S*$/, '');
  return `${cut || s.slice(0, max - 1)}…`;
}

interface OfficeChatProps {
  agent: Agent;
  /** Só `say` é usado: eco da conversa em balões sobre o personagem. */
  engine: Pick<OfficeEngineApi, 'say'> | null;
  onOpenChat: (a: Agent) => void;
  /** Força o estado indisponível (ex.: pré-visualização sem login). */
  disabledReason?: string;
}

export function OfficeChat({ agent, engine, onOpenChat, disabledReason }: OfficeChatProps) {
  const { user, loading } = useSession();
  const userId = user?.id ?? null;
  const name = agent.displayName?.trim() || agent.name;

  let reason: string | null = disabledReason ?? null;
  if (!reason && !chatConfigured) reason = 'O chat precisa da conexão com o servidor, que não está configurada neste ambiente.';
  if (!reason && agent.client !== INTERNAL_COMPANY) {
    reason = `A conversa rápida passa pela ponte do time interno da Thribus Tech. ${name} atende pelos canais de ${companyLabel(agent.client || 'outra empresa')} — use o chat completo.`;
  }
  if (!reason && !loading && !userId) reason = 'Entre na plataforma para conversar com o time.';

  if (reason) {
    return (
      <div className="flex-1 min-h-0 flex flex-col items-center justify-center text-center gap-3 px-6 py-8">
        <div className="w-11 h-11 rounded-xl bg-surface-3 border border-default flex items-center justify-center">
          <MessageCircle size={18} className="text-creme-faint" />
        </div>
        <p className="text-[12.5px] text-creme-mute leading-relaxed max-w-[280px]">{reason}</p>
        <button
          type="button"
          onClick={() => onOpenChat(agent)}
          className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-surface-3 border border-default text-[12.5px] font-semibold text-creme-dim hover:text-creme hover:bg-surface-hover transition-colors"
        >
          <ExternalLink size={13} /> Abrir no chat
        </button>
      </div>
    );
  }

  if (!userId) {
    return (
      <div className="flex-1 min-h-0 flex items-center justify-center text-creme-faint">
        <Loader2 size={16} className="animate-spin" />
      </div>
    );
  }

  // Chave inclui o usuário: troca de conta sem logout não herda sessão/thread.
  return <ChatThread key={`${agent.id}:${userId}`} agent={agent} name={name} userId={userId} engine={engine} onOpenChat={onOpenChat} />;
}

interface ChatThreadProps {
  agent: Agent;
  name: string;
  userId: string;
  engine: Pick<OfficeEngineApi, 'say'> | null;
  onOpenChat: (a: Agent) => void;
}

function ChatThread({ agent, name, userId, engine, onOpenChat }: ChatThreadProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [booting, setBooting] = useState(true);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [bridgeStale, setBridgeStale] = useState(false);
  const sessionRef = useRef<string | null>(null);
  // Boot não conseguiu listar as sessões: o 1º envio procura de novo antes de
  // criar, senão nasce uma "Escritório" duplicada.
  const lookupFailedRef = useRef(false);
  // Respostas já vistas: só ecoamos no 3D as que chegam com o painel aberto.
  const seenRef = useRef<Set<string> | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const engineRef = useRef(engine);
  engineRef.current = engine;
  // Realtime, rede de segurança e envio disparam refetch em paralelo: uma
  // leitura mais antiga que a última aplicada (ou que um update otimista) é
  // descartada, senão a thread "volta no tempo".
  const fetchSeqRef = useRef(0);
  const appliedSeqRef = useRef(0);
  const invalidateReads = () => {
    appliedSeqRef.current = fetchSeqRef.current;
  };

  const refetch = useCallback(async () => {
    const sid = sessionRef.current;
    if (!sid) return;
    const seq = ++fetchSeqRef.current;
    try {
      const msgs = await listMessages(sid);
      if (sessionRef.current !== sid || seq <= appliedSeqRef.current) return;
      appliedSeqRef.current = seq;
      // Boot sem histórico: a primeira leitura boa semeia os "vistos", senão
      // todas as respostas antigas viram balão de uma vez.
      if (!seenRef.current) {
        seenRef.current = new Set(msgs.filter((m) => m.role === 'assistant' && m.status === 'done').map((m) => m.id));
      }
      setMessages(msgs);
    } catch {
      /* silencioso — o realtime/rede de segurança tentam de novo */
    }
  }, []);

  // Sessão dedicada: reusa a "Escritório" mais recente (não arquivada). Se não
  // existir, só cria no primeiro envio — abrir o painel não gera conversa vazia.
  useEffect(() => {
    let alive = true;
    (async () => {
      let s: ChatSession | null = null;
      // null = histórico desconhecido (falha de rede).
      let msgs: ChatMessage[] | null = [];
      try {
        s = findOfficeSession(await listSessions(agent.id, userId));
      } catch {
        lookupFailedRef.current = true;
        msgs = null;
      }
      if (s) msgs = await listMessages(s.id).catch(() => null);
      if (!alive) return;
      // Sessão já definida por outro caminho durante o boot: não sobrescreve
      // (ela é nova, então tudo que chegar nela pode virar balão).
      if (sessionRef.current) {
        seenRef.current = new Set();
        setBooting(false);
        void refetch();
        return;
      }
      sessionRef.current = s?.id ?? null;
      seenRef.current = msgs && new Set(msgs.filter((m) => m.role === 'assistant' && m.status === 'done').map((m) => m.id));
      setMessages(msgs ?? []);
      setBooting(false);
      if (!msgs) void refetch();
    })();
    return () => {
      alive = false;
    };
  }, [agent.id, userId, refetch]);

  // Realtime com throttle (~350 ms): a ponte atualiza a linha a cada chunk do
  // streaming; sem isso cada token viraria um SELECT + re-render da thread.
  useEffect(() => {
    let last = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const throttled = () => {
      const wait = 350 - (Date.now() - last);
      if (wait <= 0) {
        last = Date.now();
        void refetch();
      } else if (!timer) {
        timer = setTimeout(() => {
          timer = null;
          last = Date.now();
          void refetch();
        }, wait);
      }
    };
    const unsub = subscribeChat(userId, (info) => {
      const sid = sessionRef.current;
      if (!sid) return;
      if (info && info.sessionId && info.sessionId !== sid) return;
      throttled();
    });
    return () => {
      if (timer) clearTimeout(timer);
      unsub();
    };
  }, [userId, refetch]);

  const last = messages[messages.length - 1];
  const waiting = !!last && last.role === 'user' && (last.status === 'pending' || last.status === 'processing');
  const lastPending = !!last && last.role === 'user' && last.status === 'pending';

  // Turno em andamento (antes E durante o streaming): a ponte cancela pelo id
  // da mensagem do usuário, que segue 'processing' até a resposta terminar.
  const inflight = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role !== 'user') continue;
      return m.status === 'pending' || m.status === 'processing' ? m : null;
    }
    return null;
  }, [messages]);
  const inflightId = inflight && !inflight.id.startsWith('tmp-') ? inflight.id : null;

  useEffect(() => {
    if (!lastPending) {
      setBridgeStale(false);
      return;
    }
    setBridgeStale(false);
    const t = window.setTimeout(() => setBridgeStale(true), BRIDGE_STALE_MS);
    return () => window.clearTimeout(t);
  }, [last?.id, lastPending]);

  // Rede de segurança enquanto aguarda: cobre canal realtime caído.
  const awaitingKey = inflight?.id ?? null;
  useEffect(() => {
    if (!awaitingKey) return;
    const id = window.setInterval(() => void refetch(), 10000);
    return () => window.clearInterval(id);
  }, [awaitingKey, refetch]);

  // Resposta concluída → primeira frase vira balão sobre o colaborador.
  useEffect(() => {
    const seen = seenRef.current;
    if (!seen) return;
    for (const m of messages) {
      if (m.role !== 'assistant' || m.status !== 'done' || seen.has(m.id)) continue;
      seen.add(m.id);
      const line = firstSentence(m.content);
      if (line) engineRef.current?.say(agent.id, line, 'chat');
    }
  }, [messages, agent.id]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, waiting, bridgeStale, booting]);

  // Composer cresce até ~4 linhas.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 96)}px`;
  }, [input]);

  const ensureSession = async (): Promise<string> => {
    if (sessionRef.current) return sessionRef.current;
    if (lookupFailedRef.current) {
      const found = findOfficeSession(await listSessions(agent.id, userId));
      lookupFailedRef.current = false;
      if (found) {
        sessionRef.current = found.id;
        return found.id;
      }
    }
    const s = await createSession(agent.id, userId, { title: OFFICE_SESSION_TITLE });
    sessionRef.current = s.id;
    return s.id;
  };

  // `textArg`: reenvio de uma mensagem que falhou (não mexe no composer).
  const send = async (textArg?: string) => {
    const fromComposer = textArg === undefined;
    const text = (textArg ?? input).trim();
    // Durante o boot a sessão "Escritório" ainda não foi resolvida: enviar
    // agora criaria uma duplicada e o boot apagaria a mensagem da thread.
    if (!text || sending || booting) return;
    setSending(true);
    if (fromComposer) setInput('');
    const tmpId = `tmp-${Date.now()}`;
    try {
      let sid = await ensureSession();
      invalidateReads();
      setMessages((m) => [
        ...m,
        { id: tmpId, sessionId: sid, agentId: agent.id, userId, role: 'user', content: text, status: 'pending', channel: 'thribus', error: null, attachments: [], createdAt: '' },
      ]);
      try {
        await sendMessage(sid, agent.id, userId, text);
      } catch (e) {
        // Sessão apagada em outro lugar (FK) → recria e reenvia uma vez.
        if (!/foreign key|violates|constraint/i.test((e as Error).message)) throw e;
        sessionRef.current = null;
        sid = await ensureSession();
        await sendMessage(sid, agent.id, userId, text);
      }
      await touchSession(sid).catch(() => {});
      engineRef.current?.say(agent.id, ACK_LINE, 'think');
      await refetch();
    } catch (e) {
      setMessages((m) => m.filter((x) => x.id !== tmpId));
      if (fromComposer) setInput(text);
      useAppStore.getState().addToast(`Falha ao enviar: ${(e as Error).message}`, 'red');
    } finally {
      setSending(false);
    }
  };

  const stop = async (id: string) => {
    const seen = seenRef.current;
    invalidateReads();
    setMessages((list) =>
      list.map((x) => {
        if (x.id === id) return { ...x, status: 'cancelled' };
        if (x.role === 'assistant' && x.status === 'processing') {
          // Resposta interrompida não vira balão no 3D.
          seen?.add(x.id);
          return { ...x, status: 'done' };
        }
        return x;
      }),
    );
    try {
      await cancelMessage(id);
    } catch (e) {
      useAppStore.getState().addToast(`Falha ao parar: ${(e as Error).message}`, 'red');
      // Desfaz o otimista: a turno segue rodando no banco.
      void refetch();
    }
  };

  const visible = useMemo(
    () => messages.filter((m) => m.role !== 'system').slice(-MAX_VISIBLE),
    [messages],
  );
  const hidden = messages.filter((m) => m.role !== 'system').length - visible.length;

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div ref={scrollRef} className="office-scroll flex-1 min-h-0 overflow-y-auto px-3.5 py-3 space-y-3">
        {booting ? (
          <div className="h-full flex items-center justify-center text-creme-faint">
            <Loader2 size={16} className="animate-spin" />
          </div>
        ) : visible.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center gap-2 px-4">
            <div className="w-10 h-10 rounded-xl bg-brand/12 text-brand-bright flex items-center justify-center text-[15px] font-bold"><AgentFace id={agent.id} name={name} /></div>
            <p className="text-[12.5px] text-creme-mute leading-relaxed">
              Fale com {name} sem sair do escritório. A resposta aparece aqui e no balão sobre a mesa.
            </p>
          </div>
        ) : (
          <>
            {hidden > 0 && (
              <button
                type="button"
                onClick={() => onOpenChat(agent)}
                className="w-full text-center text-[11px] text-creme-faint hover:text-creme transition-colors"
              >
                {hidden} mensagens anteriores — ver no chat completo
              </button>
            )}
            {visible.map((m) =>
              m.role === 'user' ? (
                <div key={m.id} className="flex justify-end">
                  <div
                    className={
                      m.status === 'cancelled'
                        ? 'max-w-[86%] px-3 py-2 rounded-2xl rounded-br-md bg-surface-3 border border-default text-creme-mute text-[13px] leading-relaxed whitespace-pre-wrap break-words'
                        : 'max-w-[86%] px-3 py-2 rounded-2xl rounded-br-md bg-brand text-white text-[13px] leading-relaxed whitespace-pre-wrap break-words'
                    }
                  >
                    {parseReply(m.content).body}
                    {m.status === 'cancelled' && <div className="text-[10.5px] mt-1 text-creme-faint">interrompida</div>}
                    {m.status === 'error' && (
                      <div className="text-[11px] mt-1 text-white/80 flex items-center gap-2 flex-wrap">
                        <span className="min-w-0 break-words">erro: {m.error || 'falha ao processar'}</span>
                        <button
                          type="button"
                          onClick={() => void send(parseReply(m.content).body)}
                          disabled={sending}
                          className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-white disabled:opacity-50 shrink-0"
                        >
                          <RotateCcw size={11} /> Reenviar
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div key={m.id} className="flex gap-2">
                  <div className="w-6 h-6 rounded-lg bg-brand/15 text-brand-bright text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                    <AgentFace id={agent.id} name={name} />
                  </div>
                  <div className="min-w-0 flex-1 text-[13px] leading-[1.55] text-creme break-words">
                    <StreamingMarkdown text={m.content} streaming={m.status === 'pending' || m.status === 'processing'} />
                    {m.status === 'error' && <div className="text-[11px] mt-1 text-semantic-red">erro: {m.error || 'falha ao processar'}</div>}
                  </div>
                </div>
              ),
            )}
          </>
        )}

        {waiting && !bridgeStale && (
          <div className="office-chat-thinking">
            <ThinkingActivity agentId={agent.id} agentName={name} refId={inflightId} />
          </div>
        )}
        {waiting && bridgeStale && (
          <div className="flex items-start gap-2 px-3 py-2.5 rounded-xl bg-semantic-amber/10 border border-semantic-amber/30">
            <AlertTriangle size={14} className="text-semantic-amber shrink-0 mt-0.5" />
            <div className="min-w-0 text-[12px] text-creme-dim leading-snug">
              A ponte do time parece offline — a mensagem fica na fila.
            </div>
          </div>
        )}
      </div>

      <div className="px-3 pb-3 pt-2 border-t border-default shrink-0">
        <div className="flex items-end gap-1.5 bg-surface-1/80 border border-default rounded-xl px-2 py-1.5 focus-within:border-brand/60 transition-colors">
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
            rows={1}
            disabled={booting}
            placeholder={`Mensagem para ${name}…`}
            aria-label={`Mensagem para ${name}`}
            className="flex-1 resize-none bg-transparent px-1 py-1 text-[13px] text-creme placeholder-creme-faint outline-none max-h-24 disabled:opacity-50"
          />
          {inflight ? (
            <button
              type="button"
              onClick={() => inflightId && void stop(inflightId)}
              disabled={!inflightId}
              title="Parar resposta"
              aria-label="Parar resposta"
              className="w-8 h-8 rounded-lg bg-surface-3 border border-default text-creme-dim hover:text-creme flex items-center justify-center shrink-0 disabled:opacity-40 transition-colors"
            >
              <Square size={12} className="fill-current" />
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => void send()}
            disabled={!input.trim() || sending || booting}
            title="Enviar"
            aria-label="Enviar"
            className="w-8 h-8 rounded-lg bg-brand text-white flex items-center justify-center shrink-0 disabled:opacity-40 hover:bg-brand-bright transition-colors"
          >
            {sending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
          </button>
        </div>
      </div>
    </div>
  );
}
