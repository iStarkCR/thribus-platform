/**
 * Conversa lateral: pergunta à parte, com o contexto da principal, sem entrar no histórico
 * dela. A ponte roda numa cópia da sessão e só leitura, então dá pra usar com tarefa em curso.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeftToLine, Columns2, Loader2, Plus, Send, Square, X } from 'lucide-react';
import { AskCard } from '@/components/chat/AskCard';
import { CommandArea } from '@/components/chat/CommandBlock';
import { StreamingMarkdown } from '@/components/chat/StreamingMarkdown';
import { useAppStore } from '@/hooks/useAppStore';
import { dropRuns } from '@/hooks/useCommandRuns';
import { usePendingQuestion } from '@/hooks/usePendingQuestion';
import { answerQuestion } from '@/services/chatInteraction';
import { cancelMessage, listMessages, sendMessage, subscribeChat, type ChatMessage } from '@/services/collaboratorChat';
import { createSideSession, findSideSession, type ChatSession } from '@/services/chatSessions';
import { runningRequest } from '@/lib/chatTurn';

export function SideChat({ parent, userId, agentName, onClose, onBring }: {
  parent: ChatSession;
  userId: string;
  agentName: string;
  onClose: () => void;
  onBring: (text: string) => void;
}) {
  const [sideId, setSideId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const running = runningRequest(messages);

  useEffect(() => {
    let on = true;
    setSideId(null); setMessages([]);
    findSideSession(parent.id).then((s) => { if (on && s) setSideId(s.id); }).catch(() => {});
    inputRef.current?.focus();
    return () => { on = false; };
  }, [parent.id]);

  const refresh = useCallback(async (id: string) => {
    try { setMessages(await listMessages(id)); } catch { /* o próximo evento traz */ }
  }, []);
  useEffect(() => {
    if (!sideId) return;
    void refresh(sideId);
    return subscribeChat(userId, (info) => { if (!info?.sessionId || info.sessionId === sideId) void refresh(sideId); });
  }, [sideId, userId, refresh]);
  const busy = running !== null;
  const { question, refresh: refreshQuestion } = usePendingQuestion(sideId, busy);
  useEffect(() => {
    if (!busy || !sideId) return;
    const t = window.setInterval(() => { void refresh(sideId); }, 8000);
    return () => window.clearInterval(t);
  }, [busy, sideId, refresh]);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [messages]);

  async function send() {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      if (question) {
        await answerQuestion(question.id, question.questions.map((q) => ({ question: q.question, answer: body })));
        setText('');
        await refreshQuestion();
        return;
      }
      let id = sideId;
      if (!id) { id = (await createSideSession(parent, userId)).id; setSideId(id); }
      await sendMessage(id, parent.agentId, userId, body);
      setText('');
      await refresh(id);
    } catch (e) {
      useAppStore.getState().addToast('Falha na conversa lateral: ' + (e as Error).message, 'red');
    } finally {
      setSending(false);
    }
  }

  async function stop(id: string) {
    try {
      await cancelMessage(id);
      if (sideId) await refresh(sideId);
    } catch (e) {
      useAppStore.getState().addToast('Falha ao parar: ' + (e as Error).message, 'red');
    }
  }

  return (
    <aside aria-label="Conversa lateral" className="absolute inset-0 z-[62] md:static md:z-auto md:w-[400px] md:min-w-0 flex flex-col min-h-0 bg-surface-1 border-l border-default">
      <div className="flex items-center gap-2 px-4 py-3 border-b border-default shrink-0">
        <Columns2 size={16} className="text-brand-bright shrink-0" />
        <div className="flex-1 min-w-0">
          <div className="text-[13.5px] font-bold text-creme">Conversa lateral</div>
          <div className="text-[11.5px] text-creme-faint truncate">Só leitura · não entra em “{parent.title}”</div>
        </div>
        {messages.length > 0 && !busy && (
          <button onClick={() => { if (sideId) dropRuns(sideId); setSideId(null); setMessages([]); inputRef.current?.focus(); }} title="Começar outra" className="w-8 h-8 rounded-lg flex items-center justify-center text-creme-faint hover:text-creme hover:bg-surface-hover"><Plus size={16} /></button>
        )}
        <button onClick={onClose} title="Fechar" className="w-8 h-8 rounded-lg flex items-center justify-center text-creme-faint hover:text-creme hover:bg-surface-hover"><X size={17} /></button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-4">
        {messages.length === 0 && (
          <p className="text-[13px] leading-relaxed text-creme-mute">
            Pergunte algo à parte. {agentName} conhece a conversa principal, e a tarefa de lá segue rodando.
          </p>
        )}
        {messages.map((m) => (m.role === 'user' ? (
          <div key={m.id} className="flex justify-end">
            <div className="max-w-[88%] px-3.5 py-2 rounded-2xl rounded-br-md bg-brand-dim text-white text-[14px] leading-[1.5] whitespace-pre-wrap">
              {m.content}
              {m.status === 'error' && <div className="mt-1 text-[11px] text-white/80">erro: {m.error}</div>}
              {m.status === 'cancelled' && <div className="mt-1 text-[11px] text-white/80">parada</div>}
            </div>
          </div>
        ) : m.role === 'assistant' ? (
          <div key={m.id} className="text-[14px] leading-[1.6] text-creme">
            <CommandArea scope={m.sessionId && `${m.sessionId}/${m.id}`}>
              <StreamingMarkdown text={m.content} streaming={m.status === 'processing'} />
            </CommandArea>
            {m.status === 'done' && (
              <button onClick={() => onBring(m.content)} className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-default bg-surface-3 text-[11.5px] font-semibold text-creme-mute hover:text-creme hover:border-brand/40 transition-colors">
                <ArrowLeftToLine size={12} /> Levar pra principal
              </button>
            )}
          </div>
        ) : null))}
        {busy && !question && !messages.some((m) => m.role === 'assistant' && m.status === 'processing') && (
          <div className="flex items-center gap-2 text-[12.5px] text-creme-faint"><Loader2 size={13} className="animate-spin" /> Pensando…</div>
        )}
        <div ref={endRef} />
      </div>

      {question && (
        <div className="px-3 pt-3 shrink-0">
          <AskCard key={question.id} question={question} agentName={agentName} onAnswered={refreshQuestion} />
        </div>
      )}
      <div className="p-3 border-t border-default shrink-0 flex items-end gap-2">
        <textarea
          ref={inputRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); }
            else if (e.key === 'Escape') onClose();
          }}
          rows={2}
          placeholder={question ? 'Escreva sua resposta…' : 'Pergunta à parte…'}
          className="flex-1 resize-none bg-surface-2 border border-default rounded-xl px-3 py-2 text-[16px] md:text-[14px] leading-[1.45] text-creme placeholder-creme-faint outline-none focus:border-brand"
        />
        {running && !(question && text.trim()) ? (
          <button onClick={() => void stop(running.id)} title="Parar" className="w-10 h-10 rounded-xl bg-semantic-red/15 text-semantic-red flex items-center justify-center shrink-0 hover:bg-semantic-red/25"><Square size={14} className="fill-current" /></button>
        ) : (
          <button onClick={() => void send()} disabled={sending || !text.trim()} title="Enviar" className="w-10 h-10 rounded-xl bg-brand text-white flex items-center justify-center shrink-0 disabled:opacity-40 hover:bg-brand-bright">
            {sending ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
          </button>
        )}
      </div>
    </aside>
  );
}
