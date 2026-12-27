/** Janela rápida do Mac (rota /rapido): fala com o Bukowiski por cima de qualquer app. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AudioLines, Loader2, Mic, PanelTopOpen, Plus, Send, Square, X } from 'lucide-react';
import { ArtifactPanel } from '@/components/chat/ArtifactPanel';
import { AskCard } from '@/components/chat/AskCard';
import { StreamingMarkdown } from '@/components/chat/StreamingMarkdown';
import { useAppStore } from '@/hooks/useAppStore';
import { useArtifactPanel } from '@/hooks/useArtifactPanel';
import { initFont } from '@/hooks/useFont';
import { useOrbConversation, type VoiceState } from '@/hooks/useOrbConversation';
import { usePendingQuestion } from '@/hooks/usePendingQuestion';
import { useSession } from '@/hooks/useSession';
import { initFontScale, initGlass, initTheme } from '@/hooks/useTheme';
import { runningRequest, waitingRequest } from '@/lib/chatTurn';
import { hideQuick, onQuickShown, openInMain, pinQuick } from '@/lib/native';
import { supabase } from '@/lib/supabase';
import { answerQuestion } from '@/services/chatInteraction';
import { cancelMessage, parseReply, type ChatMessage } from '@/services/collaboratorChat';

const AGENT = 'Bukowiski';
/** Conversa parada há mais que isso recomeça limpa: contexto antigo deixa a resposta lenta. */
const STALE_MS = 12 * 60 * 60_000;
const VOICE_LABEL: Record<VoiceState, string> = {
  idle: 'Ligando o microfone…',
  listening: 'Ouvindo. Pode falar.',
  talking: 'Ouvindo você…',
  thinking: 'Pensando…',
  speaking: 'Respondendo. Fale para interromper.',
};
const iconBtn = 'w-10 h-10 rounded-xl flex items-center justify-center shrink-0 text-creme-mute hover:text-creme hover:bg-surface-hover transition-colors';

/** Escondida, a janela continua carregada: aqui ela sabe quando está na tela. */
function useOnScreen(): boolean {
  const [onScreen, setOnScreen] = useState(() => !document.hidden);
  useEffect(() => {
    const onChange = () => setOnScreen(!document.hidden);
    document.addEventListener('visibilitychange', onChange);
    const off = onQuickShown(() => {
      setOnScreen(true);
      // Tema, fonte e cor podem ter mudado na janela principal.
      initTheme(); initGlass(); initFontScale(); initFont();
      window.dispatchEvent(new CustomEvent('thribus-workspace-change', { detail: { id: null } }));
    });
    return () => { document.removeEventListener('visibilitychange', onChange); off(); };
  }, []);
  return onScreen;
}

export function QuickPage() {
  const { session, loading, configured } = useSession();
  const onScreen = useOnScreen();
  const [round, setRound] = useState(0);
  // Só monta a conversa na primeira vez que a janela aparece: no início do app a principal
  // está abrindo a mesma, e as duas criariam uma cada.
  const [used, setUsed] = useState(onScreen);
  useEffect(() => { if (onScreen) setUsed(true); }, [onScreen]);

  return (
    <div className="fixed inset-0 flex flex-col rounded-xl border border-default bg-surface-1 text-creme overflow-hidden">
      {/* A janela nativa corta os cantos em 16px: o fundo da página precisa ser o do cartão, senão sobra uma ponta escura. */}
      <style>{'html, body { background: rgb(var(--surface-1)) !important; } body::before { display: none !important; }'}</style>
      {loading || !used ? null
        : configured && !session ? <LoggedOut />
        : <QuickChat key={round} onScreen={onScreen} onRestart={() => { useArtifactPanel.getState().close(); setRound((r) => r + 1); }} />}
    </div>
  );
}

function LoggedOut() {
  // Quem entrou pela janela principal já tem a sessão salva: recarregar é o que faz esta ver.
  useEffect(() => onQuickShown(() => {
    void supabase?.auth.getSession().then(({ data }) => { if (data.session) window.location.reload(); });
  }), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') void hideQuick(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div data-tauri-drag-region="deep" className="flex-1 flex flex-col items-center justify-center gap-4 p-6 text-center">
      <p className="text-[15px] text-creme">Entre na sua conta para falar com o {AGENT}.</p>
      <button autoFocus onClick={() => { void openInMain('/login'); void hideQuick(); }} className="min-h-10 px-4 rounded-xl bg-brand text-white text-[13.5px] font-semibold hover:bg-brand-bright transition-colors">Abrir o Thribus</button>
    </div>
  );
}

function QuickChat({ onScreen, onRestart }: { onScreen: boolean; onRestart: () => void }) {
  const conv = useOrbConversation(onScreen);
  const { messages, voiceActive, state, startVoice, stopVoice, send: sendToAgent } = conv;
  const [text, setText] = useState('');
  const [answering, setAnswering] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const { artifact, close: closeArtifact } = useArtifactPanel();

  const running = runningRequest(messages);
  const last = messages[messages.length - 1] as ChatMessage | undefined;
  const sessionId = last?.sessionId ?? null;
  const { question, refresh: refreshQuestion } = usePendingQuestion(sessionId, running !== null);
  const thinking = !question && waitingRequest(messages) !== null;

  // Conferida na hora em que a janela aparece: escondida, ela não renderiza e a conta ficaria parada.
  const isStale = () => !running && !voiceActive && !!last?.createdAt && Date.now() - new Date(last.createdAt).getTime() > STALE_MS;
  const staleRef = useRef(isStale);
  staleRef.current = isStale;
  const moved = useRef(false);
  useEffect(() => {
    inputRef.current?.focus();
    return onQuickShown(() => {
      if (staleRef.current() || moved.current) onRestart();
      else if (!useArtifactPanel.getState().artifact) inputRef.current?.focus();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Com a voz ligada a janela não some ao perder o foco; se sumir mesmo assim, o microfone desliga.
  useEffect(() => { void pinQuick(voiceActive); }, [voiceActive]);
  useEffect(() => { if (!onScreen && voiceActive) stopVoice({ keepTask: true }); }, [onScreen, voiceActive, stopVoice]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      if (useAppStore.getState().lightbox || useArtifactPanel.getState().artifact) return; // o Esc é deles
      if (voiceActive) stopVoice(); else void hideQuick();
    };
    // Na captura, roda antes do Esc que fecha o painel: depois dele, este esconderia a janela junto.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [voiceActive, stopVoice]);

  // A resposta cresce entre um evento e outro (efeito de digitação): acompanha o fim pelo tamanho.
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useEffect(() => {
    const box = scrollRef.current!;
    const ro = new ResizeObserver(() => { if (stick.current) box.scrollTop = box.scrollHeight; });
    ro.observe(contentRef.current!);
    ro.observe(box);
    return () => ro.disconnect();
  }, []);
  const send = useCallback((body: string) => { stick.current = true; sendToAgent(body); }, [sendToAgent]);

  async function submit() {
    const body = text.trim();
    if (!body || answering) return;
    if (!question) { setText(''); send(body); return; }
    setAnswering(true);
    try {
      await answerQuestion(question.id, question.questions.map((q) => ({ question: q.question, answer: body })));
      setText('');
    } catch (e) {
      useAppStore.getState().addToast('Não consegui responder: ' + (e as Error).message, 'red');
    }
    setAnswering(false);
    void refreshQuestion();
  }

  function stop() {
    if (voiceActive) { stopVoice(); return; }
    if (running) cancelMessage(running.id).catch((e: Error) => useAppStore.getState().addToast('Não consegui parar: ' + e.message, 'red'));
  }

  function continueInMain() {
    if (voiceActive) stopVoice({ keepTask: true });
    moved.current = sessionId !== null; // agora é da principal: a próxima chamada começa outra
    void openInMain(sessionId ? `/talk?session=${sessionId}` : '/talk');
    void hideQuick();
  }

  return (
    <>
      <header data-tauri-drag-region="deep" className="flex items-center gap-1 pl-4 pr-2 py-1 border-b border-default shrink-0 select-none cursor-default">
        <span className="flex-1 min-w-0 text-[13.5px] font-bold text-creme truncate">{AGENT}</span>
        <button onClick={continueInMain} title="Continuar na janela principal" className="h-10 px-3 rounded-xl flex items-center gap-1.5 text-[12.5px] font-semibold text-creme-mute hover:text-creme hover:bg-surface-hover transition-colors">
          <PanelTopOpen size={16} /> Continuar na janela principal
        </button>
        <button onClick={() => { void conv.resetSession({ keepTask: true }); inputRef.current?.focus(); }} disabled={!messages.length} aria-label="Nova conversa" title="Nova conversa" className={`${iconBtn} disabled:opacity-40`}><Plus size={17} /></button>
        <button onClick={() => { if (voiceActive) stopVoice({ keepTask: true }); void hideQuick(); }} aria-label="Esconder" title="Esconder (Esc)" className={iconBtn}><X size={17} /></button>
      </header>

      <div
        ref={scrollRef}
        onScroll={(e) => { const b = e.currentTarget; stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 48; }}
        className="flex-1 min-h-0 overflow-y-auto"
      >
        <div ref={contentRef} className="px-4 py-4 space-y-4">
          {!messages.length && <p className="text-[14px] text-creme-mute">Pergunte ou peça algo. Esc esconde esta janela.</p>}
          {messages.map((m) => <Message key={m.id} message={m} onAction={send} />)}
          {thinking && !voiceActive && <div role="status" className="flex items-center gap-2 text-[13px] text-creme-mute"><Loader2 size={14} className="animate-spin" /> Pensando…</div>}
        </div>
      </div>

      <div className="p-3 border-t border-default shrink-0">
        {question && <AskCard key={question.id} question={question} agentName={AGENT} onAnswered={() => void refreshQuestion()} />}
        {voiceActive && (
          <div className="mb-2 flex items-center gap-2.5 rounded-xl bg-brand/10 pl-3.5 pr-1.5 py-1.5">
            {state === 'idle' || state === 'thinking'
              ? <Loader2 size={17} className="shrink-0 animate-spin text-brand-bright" />
              : state === 'speaking'
                ? <AudioLines size={17} className="shrink-0 animate-pulse text-gold-bright" />
                : <Mic size={17} className={`shrink-0 text-brand-bright ${state === 'talking' ? 'animate-pulse' : ''}`} />}
            <span role="status" className="flex-1 min-w-0 text-[13.5px] font-medium text-creme">{VOICE_LABEL[state]}</span>
            <button onClick={() => stopVoice()} className="min-h-9 px-3 rounded-lg text-[12.5px] font-semibold text-creme-mute hover:text-creme hover:bg-surface-hover transition-colors">Encerrar voz</button>
          </div>
        )}
        <div className="flex items-end gap-1.5">
          <textarea
            ref={inputRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); } }}
            rows={Math.min(5, text.split('\n').length)}
            aria-label={`Mensagem para o ${AGENT}`}
            placeholder={question ? 'Escreva sua resposta…' : `Mensagem para o ${AGENT}…`}
            className="flex-1 min-w-0 resize-none bg-surface-2 border border-default rounded-xl px-3.5 py-2 text-[15px] leading-[1.45] text-creme placeholder-creme-faint outline-none focus:border-brand transition-colors"
          />
          {conv.sttSupported && !voiceActive && (
            <button onClick={() => startVoice()} aria-label="Falar" title="Falar" className={iconBtn}><Mic size={18} /></button>
          )}
          {running && (
            // Id provisório: a mensagem ainda está sendo gravada, não há o que cancelar.
            <button onClick={stop} disabled={!voiceActive && running.id.startsWith('tmp-')} aria-label="Parar" title="Parar" className="w-10 h-10 rounded-xl bg-semantic-red/15 text-semantic-red flex items-center justify-center shrink-0 hover:bg-semantic-red/25 disabled:opacity-40 transition-colors"><Square size={14} className="fill-current" /></button>
          )}
          {(!running || text.trim()) && (
            <button onClick={() => void submit()} disabled={!text.trim() || answering} aria-label="Enviar" title="Enviar" className="w-10 h-10 rounded-xl bg-brand text-white flex items-center justify-center shrink-0 hover:bg-brand-bright disabled:opacity-40 transition-colors">
              {answering ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
            </button>
          )}
        </div>
      </div>
      <ArtifactPanel artifact={artifact} onClose={closeArtifact} />
    </>
  );
}

function Message({ message: m, onAction }: { message: ChatMessage; onAction: (text: string) => void }) {
  if (m.role === 'system') return null;
  if (m.role === 'assistant') {
    return <div className="text-[14.5px] leading-[1.6] text-creme"><StreamingMarkdown text={m.content} streaming={m.status === 'processing'} onAction={onAction} /></div>;
  }
  return (
    <div className="flex justify-end">
      <div className="max-w-[88%] px-3.5 py-2 rounded-2xl rounded-br-md bg-brand-dim text-white text-[14.5px] leading-[1.5] whitespace-pre-wrap break-words">
        {parseReply(m.content).body}
        {m.status === 'error' && <div className="mt-1 text-[12px] text-white/80">Não deu certo: {m.error}</div>}
        {m.status === 'cancelled' && <div className="mt-1 text-[12px] text-white/80">Parada</div>}
      </div>
    </div>
  );
}
