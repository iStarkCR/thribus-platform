/**
 * Uma conversa de verdade ao lado da principal ou sozinha numa janela. Voz, código,
 * demandas e edição ficam só na principal. Uma conversa por montagem: use `key={session.id}`.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, AppWindow, ArrowDown, ArrowLeftToLine, ArrowRight, FileDown, Lightbulb, Loader2, Paperclip, Send, Square, X, type LucideIcon } from 'lucide-react';
import { ArtifactPanel } from '@/components/chat/ArtifactPanel';
import { AskCard } from '@/components/chat/AskCard';
import { AttachmentChips } from '@/components/chat/AttachmentChips';
import { LostRuns } from '@/components/chat/CommandBlock';
import { PaneMessage, type Outgoing } from '@/components/chat/PaneMessage';
import { ReplyQuote } from '@/components/chat/ReplyQuote';
import { InviteButton, RoomBar } from '@/components/chat/RoomBar';
import { CodeError } from '@/components/code/CodeStates';
import { CortexBrainBar } from '@/components/cortex/CortexBrainBar';
import { HasCodePanel, LocalPathContext } from '@/components/shared/LocalPathContext';
import { ThinkingActivity } from '@/components/shared/ThinkingActivity';
import { useAppStore } from '@/hooks/useAppStore';
import { useArtifactPanel, type ArtifactRef } from '@/hooks/useArtifactPanel';
import { useAttachments } from '@/hooks/useAttachments';
import { useComposerMenu, type PanelCommand } from '@/hooks/useComposerMenu';
import { useFileDrop } from '@/hooks/useFileDrop';
import { useIsMobile } from '@/hooks/useIsMobile';
import { useOpenPath } from '@/hooks/useOpenPath';
import { usePendingQuestion } from '@/hooks/usePendingQuestion';
import { useRoom } from '@/hooks/useRoom';
import { useSessionMessages } from '@/hooks/useSessionMessages';
import { publishRequest, restoreRequest } from '@/lib/artifactRequests';
import { isTurnMessage, runningRequest, waitingRequest } from '@/lib/chatTurn';
import { isMacApp } from '@/lib/native';
import { addressed, lastSpeaker } from '@/lib/room';
import { HEADER_TITLE_CLASS, titleColorStyle } from '@/lib/sessionTitle';
import type { ArtifactVersion } from '@/services/artifacts';
import { answerQuestion } from '@/services/chatInteraction';
import { ensureWorkFolder, isolatePreference, renameSession, setSessionIsolate, setSessionWorkingDir, touchSession, type ChatSession } from '@/services/chatSessions';
import { buildReplyContent, cancelMessage, retryTurn, sendMessage, type Attachment, type ChatMessage, type ReplyRef } from '@/services/collaboratorChat';

const AT_BOTTOM_PX = 60;
const MAX_INPUT_PX = 180;
const STALE_MS = 15_000; // a ponte costuma pegar o pedido em segundos

const toast = (text: string, type: 'green' | 'red' = 'red') => useAppStore.getState().addToast(text, type);

export function ConversationPane({ session, userId, agentName, onClose, onOpenMain, onNewWindow, onSessionChange, drafts, keptFiles, fill = false }: {
  session: ChatSession;
  userId: string;
  agentName: string;
  onClose?: () => void;
  onOpenMain?: () => void;
  onNewWindow?: () => void;
  /** Título ou pasta mudou por aqui: quem guarda a lista de conversas atualiza a dela. */
  onSessionChange?: (patch: Partial<ChatSession>) => void;
  /** Texto e anexos não enviados, por conversa: sobrevivem quando ela muda de lugar na tela. */
  drafts?: Map<string, string>;
  keptFiles?: Map<string, Attachment[]>;
  /** Ocupa a janela inteira, com o artifact aberto ao lado. */
  fill?: boolean;
}) {
  const agents = useAppStore((s) => s.agents);
  const host = agents.find((a) => a.id === session.agentId);
  const people = useMemo(() => agents.filter((a) => a.client === host?.client), [agents, host?.client]);
  const { guestIds, join, invite, dismiss } = useRoom(session.id);
  const nameOf = useCallback((id: string) => agents.find((a) => a.id === id)?.name ?? agentName, [agents, agentName]);
  const isMobile = useIsMobile();
  const { messages, error, refresh, append } = useSessionMessages(session.id, userId);
  const { artifact, close: closeArtifact } = useArtifactPanel();
  const files = useAttachments(userId, session.id, (path) => { void takeFolder(path); }, keptFiles);
  const fileDrop = useFileDrop((e) => { void files.drop(e); });
  // Sem painel de código aqui: fora do app do Mac, abrir um caminho cairia no da conversa principal.
  const openPath = useOpenPath(session.id, false);
  const [input, setInput] = useState(() => drafts?.get(session.id) ?? '');
  useLayoutEffect(() => { drafts?.set(session.id, input); }, [drafts, session.id, input]);
  const [replyTo, setReplyTo] = useState<ReplyRef | null>(null);
  const [planMode, setPlanMode] = useState(false);
  const [sending, setSending] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const stick = useRef(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const running = messages && runningRequest(messages);
  const waiting = messages && waitingRequest(messages);
  const { question, refresh: refreshQuestion } = usePendingQuestion(session.id, Boolean(running));
  const lastMessage = messages?.filter(isTurnMessage).pop();
  const suggestion = lastMessage?.role === 'assistant' && lastMessage.status === 'done' ? lastMessage.meta?.suggestion ?? null : null;
  const speakingTo = replyTo?.agentId ?? lastSpeaker(messages ?? [], guestIds, session.agentId);
  const speaker = nameOf(speakingTo);
  const hasDraft = Boolean(input.trim()) || files.attachments.length > 0;

  const rows = useMemo(() => {
    const byId = new Map(messages?.map((m) => [m.id, m]));
    let lastAsk: string | null = null;
    return (messages ?? []).map((m) => {
      if (m.role === 'user') lastAsk = m.id;
      const askId = m.meta?.reply_to ?? lastAsk;
      return { m, askId, ask: askId ? byId.get(askId) : undefined };
    });
  }, [messages]);

  const queuedId = waiting?.status === 'pending' ? waiting.id : null;
  const [stale, setStale] = useState(false);
  useEffect(() => {
    setStale(false);
    if (!queuedId) return;
    const t = window.setTimeout(() => setStale(true), STALE_MS);
    return () => window.clearTimeout(t);
  }, [queuedId]);

  // Acompanha o fim enquanto o usuário está nele: o texto se revela, imagens carregam e o campo cresce.
  useEffect(() => {
    const box = scrollRef.current;
    const content = contentRef.current;
    if (!box || !content) return;
    const follow = new ResizeObserver(() => { if (stick.current) box.scrollTop = box.scrollHeight; });
    follow.observe(content);
    follow.observe(box);
    return () => follow.disconnect();
  }, []);
  const toBottom = () => {
    stick.current = true;
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  };

  useEffect(() => { inputRef.current?.focus(); }, []);
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, MAX_INPUT_PX)}px`;
  }, [input]);

  async function say({ text, attachments = [], reply = null, plan = planMode, to }: Outgoing): Promise<boolean> {
    if (sending) return false;
    setSending(true);
    const first = messages?.length === 0;
    try {
      const { targets: [target, ...next], invite: called } = to
        ? { targets: [guestIds.includes(to) ? to : session.agentId], invite: [] }
        : addressed(text, { hostId: session.agentId, guestIds, people, fallback: reply?.agentId ?? lastSpeaker(messages ?? [], guestIds, session.agentId) });
      const meta = plan || next.length ? { ...(plan ? { plan: true } : {}), ...(next.length ? { room: { next } } : {}) } : null;
      await join(session.id, called);
      append(await sendMessage(session.id, target, userId, buildReplyContent(reply, text), attachments, false, meta));
    } catch (e) {
      toast('Falha ao enviar: ' + (e as Error).message);
      return false;
    } finally {
      setSending(false);
    }
    toBottom();
    touchSession(session.id).catch(() => { /* só ordena a lista */ });
    if (first) {
      const title = (text || attachments[0]?.name || 'Anexo').slice(0, 40);
      renameSession(session.id, title).then(() => onSessionChange?.({ title })).catch(() => { /* fica “Nova conversa” */ });
    }
    return true;
  }
  // Estáveis pro texto já renderizado não ser refeito a cada tecla.
  const sayRef = useRef(say);
  sayRef.current = say;
  const onSay = useCallback((o: Outgoing) => { void sayRef.current(o); }, []);
  const onText = useCallback((text: string, to?: string) => { void sayRef.current({ text, to }); }, []);
  const onReply = useCallback((ref: ReplyRef) => { setReplyTo(ref); inputRef.current?.focus(); }, []);
  const onRunPlan = useCallback((to: string) => { setPlanMode(false); void sayRef.current({ text: 'Plano aprovado. Pode executar.', plan: false, to }); }, []);
  const onRetry = useCallback((m: ChatMessage) => { retryTurn(m.id).then(refresh).catch((e: Error) => toast('Falha ao tentar de novo: ' + e.message)); }, [refresh]);
  const onAdjustPlan = useCallback(() => { setPlanMode(true); inputRef.current?.focus(); }, []);

  async function submit() {
    const text = input.trim();
    if (!hasDraft || sending || files.uploading > 0) return;
    // Com pergunta aberta a execução está parada esperando: o que ele digita é a resposta.
    if (question && !files.attachments.length) {
      setInput('');
      try {
        await answerQuestion(question.id, question.questions.map((q) => ({ question: q.question, answer: text })));
      } catch (e) {
        setInput(text);
        toast('Não consegui responder: ' + (e as Error).message);
      }
      void refreshQuestion();
      return;
    }
    const draft = { text, attachments: files.attachments, reply: replyTo };
    setInput('');
    setReplyTo(null);
    files.set([]);
    if (await say(draft)) return;
    setInput((cur) => (cur ? `${text}\n${cur}` : text));
    setReplyTo(draft.reply);
    files.set(draft.attachments);
  }

  async function stop(id: string) {
    try {
      await cancelMessage(id);
      await refresh();
    } catch (e) {
      toast('Falha ao parar: ' + (e as Error).message);
    }
  }

  async function takeFolder(path: string) {
    try {
      const folder = await ensureWorkFolder(path);
      const isolate = messages?.length ? session.isolate : isolatePreference.get();
      await setSessionWorkingDir(session.id, folder.path);
      if (isolate !== session.isolate) await setSessionIsolate(session.id, isolate);
      onSessionChange?.({ workingDir: folder.path, isolate });
      toast(`Pasta de trabalho: ${folder.label}`, 'green');
    } catch (e) {
      toast('Não consegui usar esta pasta: ' + (e as Error).message);
    }
  }

  function askAboutArtifact(text: string) {
    if (isMobile) closeArtifact(); // cobre a conversa inteira
    onSay({ text, plan: false });
  }

  const commands: PanelCommand[] = [
    { id: 'plano', label: planMode ? 'Desligar modo plano' : 'Modo plano', hint: 'planeja antes de executar', icon: <Lightbulb size={15} />, keywords: ['plan', 'planejar'], run: () => setPlanMode((on) => !on) },
    { id: 'anexar', label: 'Anexar arquivo', hint: 'img · PDF · vídeo', icon: <Paperclip size={15} />, keywords: ['arquivo', 'file', 'upload', 'attach'], run: () => fileRef.current?.click() },
    ...(onNewWindow ? [{ id: 'janela', label: 'Abrir em outra janela', hint: 'esta conversa numa janela só dela', icon: <AppWindow size={15} />, keywords: ['window', 'separar'], run: onNewWindow }] : []),
  ];
  const menu = useComposerMenu({ input, setInput, commands, people, agentId: session.agentId, folder: session.workingDir, guestIds });

  function onKeyDown(e: React.KeyboardEvent) {
    if (menu.onKeyDown(e)) return;
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); }
    else if (e.key === 'Tab' && !e.shiftKey && !input && suggestion && !question) { e.preventDefault(); setInput(suggestion); }
    else if (e.key === 'Escape') { if (replyTo) setReplyTo(null); else if (!hasDraft) onClose?.(); }
  }

  const folderName = session.workingDir?.split('/').pop();
  return (
    <LocalPathContext.Provider value={openPath}>
    <HasCodePanel.Provider value={false}>
      <section
        aria-label={`Conversa: ${session.title}`}
        className={`flex min-w-0 min-h-0 bg-surface-0 ${fill ? 'relative flex-1' : 'absolute inset-0 z-[62] md:relative md:inset-auto md:z-auto md:flex-1 md:basis-0 md:min-w-[380px] border-l border-default'}`}
      >
        <div {...fileDrop.handlers} className="relative flex flex-1 min-w-0 min-h-0 flex-col">
          {fileDrop.over && (
            <div className="absolute inset-2 z-[63] pointer-events-none rounded-2xl border-2 border-dashed border-brand/60 bg-surface-1/80 flex flex-col items-center justify-center gap-1.5 px-6 text-center">
              <FileDown size={26} className="text-brand-bright" />
              <div className="text-[15px] font-semibold text-creme">Solte aqui</div>
              <div className="text-[13px] text-creme-mute">{isMacApp() ? 'Arquivo vira anexo. Pasta vira a pasta de trabalho desta conversa.' : 'O arquivo vira anexo desta conversa.'}</div>
            </div>
          )}

          <header className="flex items-center gap-1 h-14 md:h-16 pl-4 pr-2 border-b border-default shrink-0">
            <div className="flex-1 min-w-0 mr-1">
              <h2 className={`truncate ${HEADER_TITLE_CLASS[session.titleSize ?? 'md']} font-bold text-creme`} style={titleColorStyle(session.color)} title={session.title}>{session.title}</h2>
              <div className="truncate text-[12px] text-creme-faint" title={session.workingDir ?? undefined}>{[session.agentId, ...guestIds].map(nameOf).join(', ')}{folderName && ` · ${folderName}`}</div>
            </div>
            {host && <InviteButton people={people} hostId={host.id} guestIds={guestIds} onInvite={invite} className={HEADER_BUTTON} />}
            {onOpenMain && <HeaderButton icon={ArrowLeftToLine} label="Abrir na principal" onClick={onOpenMain} />}
            {onNewWindow && <HeaderButton icon={AppWindow} label="Abrir em outra janela" onClick={onNewWindow} />}
            {onClose && <HeaderButton icon={X} label="Fechar" onClick={onClose} />}
          </header>

          <div className="relative flex-1 min-h-0">
            <div
              ref={scrollRef}
              onScroll={(e) => {
                const el = e.currentTarget;
                stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < AT_BOTTOM_PX;
                setAtBottom(stick.current);
              }}
              className="absolute inset-0 overflow-y-auto"
            >
              <div ref={contentRef} className="mx-auto w-full max-w-3xl px-4 py-5 space-y-3">
                {!messages && !error && <div className="flex items-center gap-2 text-[13px] text-creme-faint"><Loader2 size={14} className="animate-spin" /> Carregando a conversa…</div>}
                {!messages && error && <CodeError message={`Não consegui carregar a conversa: ${error}`} onRetry={() => { void refresh(); }} />}
                {messages?.length === 0 && <p className="text-[13.5px] leading-relaxed text-creme-mute">Conversa vazia. Escreva a primeira mensagem para {agentName}.</p>}
                {rows.map(({ m, askId, ask }) => (
                  <PaneMessage
                    key={m.id}
                    message={m}
                    askId={askId}
                    startedAt={ask?.startedAt ?? null}
                    durationMs={ask?.durationMs ?? null}
                    agentName={nameOf(m.agentId)}
                    inRoom={guestIds.length > 0}
                    nameOf={nameOf}
                    onRetry={onRetry}
                    last={m === lastMessage}
                    onSay={onSay}
                    onText={onText}
                    onReply={onReply}
                    onRunPlan={onRunPlan}
                    onAdjustPlan={onAdjustPlan}
                  />
                ))}
                {messages && messages.length > 0 && <LostRuns scope={session.id} onAction={onText} />}
                {waiting && !question && (stale ? (
                  <div role="status" className="flex items-start gap-2.5 rounded-xl border border-semantic-amber/30 bg-semantic-amber/10 px-3.5 py-3 text-[13px] text-creme-dim">
                    <AlertTriangle size={15} className="mt-0.5 shrink-0 text-semantic-amber" />
                    <span>Sem resposta da ponte no Mac. A mensagem fica na fila e sai quando ela voltar.</span>
                  </div>
                ) : (
                  <ThinkingActivity agentId={waiting.agentId} agentName={nameOf(waiting.agentId)} refId={waiting.id} queuedAt={waiting.createdAt} startedAt={waiting.startedAt ?? null} />
                ))}
              </div>
            </div>
            {!atBottom && (
              <button onClick={toBottom} className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full border border-default bg-surface-2 shadow-xl text-[12.5px] font-semibold text-creme-dim hover:text-creme hover:bg-surface-hover transition-colors">
                <ArrowDown size={14} className="text-brand-bright" /> Ir para o fim
              </button>
            )}
          </div>

          <div className="border-t border-default shrink-0">
            <div className="mx-auto w-full max-w-3xl px-3 py-3">
              {replyTo && <div className="mb-2"><ReplyQuote role={replyTo.role} text={replyTo.text} agentName={replyTo.by ?? agentName} onCancel={() => setReplyTo(null)} /></div>}
              {question && <AskCard key={question.id} question={question} agentName={running ? nameOf(running.agentId) : agentName} onAnswered={() => { void refreshQuestion(); }} />}
              {suggestion && !input && !question && (
                <button onClick={() => { setInput(suggestion); inputRef.current?.focus(); }} title="Usar esta sugestão (Tab)" className="flex items-center gap-2 mb-2 max-w-full px-2.5 py-1.5 rounded-xl border border-dashed border-brand/35 text-[13px] text-creme-mute hover:text-creme hover:border-brand/60 hover:bg-surface-hover transition-colors">
                  <ArrowRight size={13} className="shrink-0 text-brand-bright" />
                  <span className="truncate">{suggestion}</span>
                </button>
              )}
              {host && <RoomBar host={host} guestIds={guestIds} people={people} speakingTo={speakingTo} onPick={(p) => { setInput((cur) => `@${p.name} ${cur}`); inputRef.current?.focus(); }} onDismiss={dismiss} />}
              <AttachmentChips attachments={files.attachments} uploading={files.uploading} onRemove={files.remove} />
              <input ref={fileRef} type="file" multiple className="hidden" onChange={(e) => { void files.add(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
              <div className="relative rounded-2xl border border-default bg-surface-2 px-2 pt-2 pb-1.5 focus-within:border-brand/60 transition-colors">
                {menu.menu}
                <textarea
                  ref={inputRef}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={onKeyDown}
                  onPaste={(e) => {
                    const pasted = Array.from(e.clipboardData.files);
                    if (pasted.length) { e.preventDefault(); void files.add(pasted); }
                  }}
                  rows={1}
                  aria-label={`Mensagem para ${speaker}`}
                  placeholder={question ? 'Escreva sua resposta…' : `Mensagem para ${speaker}…`}
                  className="block w-full resize-none bg-transparent px-2 py-1 text-[16px] md:text-[15px] leading-[1.5] text-creme placeholder-creme-faint outline-none"
                />
                <div className="flex items-center gap-1 mt-1">
                  <button onClick={() => fileRef.current?.click()} aria-label="Anexar arquivo" title="Anexar arquivo" className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 text-creme-faint hover:text-creme hover:bg-surface-hover transition-colors"><Paperclip size={17} /></button>
                  <CortexBrainBar sessionId={session.id} compact />
                  {planMode && (
                    <button onClick={() => setPlanMode(false)} title="Só leitura: planeja e espera você aprovar. Clique pra desligar" className="flex items-center gap-1 px-2 py-1 rounded-full bg-brand/15 text-brand-bright text-[11.5px] min-w-0">
                      <Lightbulb size={12} className="shrink-0" /> <span className="truncate">Modo plano</span> <X size={12} className="shrink-0" />
                    </button>
                  )}
                  <span className="flex-1" />
                  {running && (
                    <button onClick={() => { void stop(running.id); }} aria-label="Parar a resposta" title="Parar a resposta" className="w-10 h-10 rounded-xl bg-semantic-red/15 text-semantic-red flex items-center justify-center shrink-0 hover:bg-semantic-red/25 transition-colors"><Square size={14} className="fill-current" /></button>
                  )}
                  {(!running || hasDraft) && (
                    <button onClick={() => { void submit(); }} disabled={!hasDraft || sending || files.uploading > 0} aria-label="Enviar" title="Enviar" className="w-10 h-10 rounded-xl bg-brand text-white flex items-center justify-center shrink-0 disabled:opacity-40 hover:bg-brand-bright transition-colors">
                      {sending ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
        {fill && (
          <ArtifactPanel
            artifact={artifact}
            docked
            onClose={closeArtifact}
            onPublish={(a: ArtifactVersion | ArtifactRef) => askAboutArtifact(publishRequest(a))}
            onRestore={(v) => askAboutArtifact(restoreRequest(v))}
          />
        )}
      </section>
    </HasCodePanel.Provider>
    </LocalPathContext.Provider>
  );
}

const HEADER_BUTTON = 'w-10 h-10 md:w-8 md:h-8 rounded-lg flex items-center justify-center shrink-0 text-creme-faint hover:text-creme hover:bg-surface-hover transition-colors';

function HeaderButton({ icon: Icon, label, onClick }: { icon: LucideIcon; label: string; onClick: () => void }) {
  return <button onClick={onClick} aria-label={label} title={label} className={HEADER_BUTTON}><Icon size={16} /></button>;
}
