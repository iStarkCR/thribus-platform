/** Janela própria de uma conversa, do código dela ou de um artifact, sem o menu do painel. */
import { useEffect, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { ArtifactPanel } from '@/components/chat/ArtifactPanel';
import { ConversationPane } from '@/components/chat/ConversationPane';
import { CodePanel } from '@/components/code/CodePanel';
import { btnMain, CodeEmpty, CodeError } from '@/components/code/CodeStates';
import { LocalPathContext } from '@/components/shared/LocalPathContext';
import { useAppStore } from '@/hooks/useAppStore';
import { useArtifactPanel } from '@/hooks/useArtifactPanel';
import { useCodeRequest } from '@/hooks/useCodeRequest';
import { useOpenPath } from '@/hooks/useOpenPath';
import { useSession } from '@/hooks/useSession';
import { useSessionMessages } from '@/hooks/useSessionMessages';
import { publishRequest, restoreRequest } from '@/lib/artifactRequests';
import { isMacApp } from '@/lib/native';
import { loadArtifact } from '@/services/artifacts';
import { getSession, touchSession, type ChatSession } from '@/services/chatSessions';
import { sendMessage, subscribeChat } from '@/services/collaboratorChat';

const REPLY_SETTLED_MS = 1500; // a resposta chega em pedaços; a versão nova só existe no fim

export function WindowPage() {
  const { kind = '', id = '' } = useParams();
  const { user, loading } = useSession();
  let body: ReactNode;
  if (loading) body = <Opening />;
  else if (!user) body = <SignedOut />;
  else if (kind === 'conversa' || kind === 'codigo') body = <SessionWindow key={id} id={id} userId={user.id} code={kind === 'codigo'} />;
  else if (kind === 'artifact') body = <ArtifactWindow key={id} id={id} userId={user.id} />;
  else body = <CodeEmpty>Esta janela não existe.</CodeEmpty>;
  return <div className="fixed inset-0 flex overflow-hidden bg-surface-0">{body}</div>;
}

function Opening() {
  return <div className="m-auto flex items-center gap-2 text-[13px] text-creme-faint"><Loader2 size={14} className="animate-spin" /> Abrindo…</div>;
}

function SignedOut() {
  return (
    <div className="m-auto max-w-sm px-6 text-center text-[14px] leading-relaxed text-creme-mute">
      {isMacApp()
        ? 'Você saiu da conta. Entre pela janela principal e volte aqui.'
        : <><p className="mb-4">Entre na sua conta para abrir esta janela.</p><Link to="/login" className={btnMain}>Entrar</Link></>}
    </div>
  );
}

function useTitle(title: string | undefined) {
  useEffect(() => {
    if (!title) return;
    const before = document.title;
    document.title = title;
    return () => { document.title = before; };
  }, [title]);
}

const toast = (text: string, type: 'green' | 'red') => useAppStore.getState().addToast(text, type);

/** Esta janela não mostra a conversa, então o aviso diz pra onde o pedido foi. */
async function sendTo(load: Promise<ChatSession | null>, userId: string, text: string): Promise<boolean> {
  try {
    const session = await load;
    if (!session) throw new Error('a conversa não existe mais');
    await sendMessage(session.id, session.agentId, userId, text);
    touchSession(session.id).catch(() => { /* só ordena a lista */ });
    toast(`Pedido enviado pra conversa “${session.title}”`, 'green');
    return true;
  } catch (e) {
    toast('Falha ao enviar: ' + (e as Error).message, 'red');
    return false;
  }
}

function SessionWindow({ id, userId, code }: { id: string; userId: string; code: boolean }) {
  const { data: session, error, loading, reload } = useCodeRequest(id, () => getSession(id));
  const agentName = useAppStore((s) => s.agents.find((a) => a.id === session?.agentId)?.name) ?? 'Colaborador';
  useTitle(session ? (code ? `Código · ${session.title}` : session.title) : undefined);
  // Nome e pasta mudam na janela principal.
  useEffect(() => {
    const onFocus = () => { void reload(true); };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [reload]);

  if (!session) {
    if (loading) return <Opening />;
    return error
      ? <CodeError message={`Não consegui abrir: ${error}`} onRetry={() => { void reload(); }} />
      : <CodeEmpty>Esta conversa não existe mais.</CodeEmpty>;
  }
  if (code) return <CodeWindow session={session} userId={userId} />;
  return <ConversationPane session={session} userId={userId} agentName={agentName} onSessionChange={() => { void reload(true); }} fill />;
}

function CodeWindow({ session, userId }: { session: ChatSession; userId: string }) {
  const { messages } = useSessionMessages(session.id, userId);
  const lastReply = messages?.filter((m) => m.role === 'assistant' && m.status === 'done').pop();
  return (
    <CodePanel
      sessionId={session.id}
      hasFolder={Boolean(session.workingDir)}
      isolated={session.isolate}
      version={lastReply?.id ?? ''}
      onSend={(text) => sendTo(Promise.resolve(session), userId, text)}
      fill
    />
  );
}

function ArtifactWindow({ id, userId }: { id: string; userId: string }) {
  const { data: versions, reload } = useCodeRequest(id, () => loadArtifact(id));
  const opened = versions?.find((v) => v.id === id);
  const newest = versions?.[0];
  const sessionId = newest?.sessionId ?? null; // artifact de demanda não tem conversa pra receber o pedido
  const openPath = useOpenPath(sessionId, false);
  useTitle(newest?.title);

  // Sem conversa na tela, é aqui que o painel descobre que saiu versão nova.
  useEffect(() => { if (newest) useArtifactPanel.getState().see(newest.key, newest.id); }, [newest]);
  useEffect(() => {
    if (!sessionId) return;
    let timer = 0;
    const off = subscribeChat(userId, (info) => {
      if (info?.sessionId !== sessionId) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { void reload(true); }, REPLY_SETTLED_MS);
    });
    return () => { window.clearTimeout(timer); off(); };
  }, [sessionId, userId, reload]);

  const ask = sessionId ? (text: string) => { void sendTo(getSession(sessionId), userId, text); } : undefined;
  return (
    <LocalPathContext.Provider value={openPath}>
      <ArtifactPanel
        artifact={{ id, title: opened?.title ?? 'Artifact', format: opened?.format }}
        onClose={() => window.close()}
        onPublish={ask && ((a) => ask(publishRequest(a)))}
        onRestore={ask && ((v) => ask(restoreRequest(v)))}
        fill
      />
    </LocalPathContext.Provider>
  );
}
