/** Uma mensagem no ConversationPane: os mesmos estados do chat principal, sem voz, edição e demandas. */
import { memo, useCallback, useState } from 'react';
import { ArrowRight, Check, Copy, CornerDownRight, FileDiff, FileText, GitPullRequest, History, Lightbulb, ListChecks, Pencil, Pin, Reply, Volume2, type LucideIcon } from 'lucide-react';
import { CommandArea } from '@/components/chat/CommandBlock';
import { MessageAttachments } from '@/components/chat/MessageAttachments';
import { ReplyQuote } from '@/components/chat/ReplyQuote';
import { RoomTurnLine } from '@/components/chat/RoomBar';
import { StreamingMarkdown } from '@/components/chat/StreamingMarkdown';
import { btn, btnMain } from '@/components/code/CodeStates';
import { RestoredNote, restoreFiles } from '@/components/code/MessageFiles';
import { RoutingBadge } from '@/components/cortex/RoutingBadge';
import { AgentFace } from '@/components/shared/AgentFace';
import { MessageSteps } from '@/components/shared/ThinkingActivity';
import { useAppStore } from '@/hooks/useAppStore';
import { useArtifactPanel, type ArtifactRef } from '@/hooks/useArtifactPanel';
import { plainImages } from '@/lib/generatedImage';
import { openAppWindow } from '@/lib/native';
import { ROOM_TURN } from '@/lib/room';
import { parseReply, summarizeForQuote, type Attachment, type ChatMessage, type ReplyRef } from '@/services/collaboratorChat';

/** `to` = só este responde, cite quem citar. */
export interface Outgoing { text: string; attachments?: Attachment[]; reply?: ReplyRef | null; plan?: boolean; to?: string }

interface Props {
  message: ChatMessage;
  /** Pedido que esta resposta atende: dono dos passos e do tempo. */
  askId: string | null;
  startedAt: string | null;
  durationMs: number | null;
  /** Quem fala nesta mensagem; na sala muda de uma pra outra. */
  agentName: string;
  inRoom: boolean;
  nameOf: (agentId: string) => string;
  onRetry: (m: ChatMessage) => void;
  last: boolean;
  onSay: (o: Outgoing) => void;
  onText: (text: string, to?: string) => void;
  onReply: (ref: ReplyRef) => void;
  onRunPlan: (to: string) => void;
  onAdjustPlan: () => void;
}

const LONG_ASK = 440;
const LONG_ANSWER = 1200;
const BRIEFING = '[[briefing]]'; // pedido do botão "Ouvir briefing do dia" (TalkPage)
const NEXT_STEPS = ['Detalha isso', 'Resume em 1 linha', 'Próximos passos', 'Vira relatório'];
const ACTIONS = 'flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity';

export const PaneMessage = memo(function PaneMessage(p: Props) {
  const m = p.message;
  if (m.role === 'system') return <Compacted message={m} onText={p.onText} />;
  if (m.meta?.type === 'files_restored') {
    const { sessionId, meta: { point } } = m;
    return <RestoredNote text={m.content} onUndo={point && sessionId ? () => restoreFiles(sessionId, point) : undefined} />;
  }
  if (m.meta?.type === ROOM_TURN) return <RoomTurnLine message={m} nameOf={p.nameOf} onRetry={p.onRetry} />;
  return m.role === 'user' ? <Ask {...p} /> : <Answer {...p} />;
});

function Ask({ message: m, agentName, onSay, onReply }: Props) {
  const [open, setOpen] = useState(false);
  const { reply, body } = parseReply(m.content);
  if (body.startsWith(BRIEFING)) {
    return <div className="flex justify-end"><span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-gold/40 bg-gold/10 text-gold-bright text-[13px] font-semibold"><Volume2 size={13} /> Briefing do dia</span></div>;
  }
  const long = body.length > LONG_ASK;
  return (
    <div className="group flex flex-col items-end gap-1">
      <div title={timeOf(m)} className="max-w-[88%] min-w-0 px-3.5 py-2.5 rounded-[18px] rounded-br-md bg-brand-dim text-white text-[15px] leading-[1.5]">
        {reply && <div className="mb-2"><ReplyQuote role={reply.role} text={reply.text} agentName={reply.by ?? agentName} variant="onBrand" /></div>}
        {m.attachments.length > 0 && <MessageAttachments items={m.attachments} />}
        {body && (
          <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">
            {long && !open ? `${body.slice(0, LONG_ASK).trimEnd()}… ` : body}
            {long && <button onClick={() => setOpen(!open)} className="ml-1 text-[13px] font-semibold text-white/85 underline underline-offset-2 hover:text-white">{open ? 'ver menos' : 'ver mais'}</button>}
          </span>
        )}
        {m.status === 'cancelled' && <div className="mt-1 text-[11.5px] text-white/80">parada</div>}
        {m.status === 'error' && (
          <div className="mt-1 text-[11.5px] text-white/80">
            erro: {m.error}{' '}
            <button onClick={() => onSay({ text: body, attachments: m.attachments, reply, plan: Boolean(m.meta?.plan) })} className="font-semibold underline underline-offset-2 hover:text-white">Reenviar</button>
          </div>
        )}
      </div>
      {m.meta?.plan && <Note icon={Lightbulb}>Modo plano</Note>}
      {m.meta?.from_chat && <Note icon={CornerDownRight}>{`Pedida em ${m.meta.from_chat.title ? `“${m.meta.from_chat.title}”` : 'outra conversa'}`}</Note>}
      {m.meta?.type === 'pr_fix' && <Note icon={GitPullRequest}>Pedido automático do PR</Note>}
      {m.meta?.type === 'sent_to_demands' && <Note icon={ListChecks}>Mandada pro quadro de demandas</Note>}
      {m.meta?.steered_into && <Note icon={Check}>Lida durante a tarefa</Note>}
      <div className={ACTIONS}>
        <Act icon={Reply} label="Responder" onClick={() => onReply(quote(m))} />
        <Act icon={Copy} label="Copiar" onClick={() => copy(body)} />
      </div>
    </div>
  );
}

function Answer({ message: m, askId, startedAt, durationMs, agentName, inRoom, last, onText, onReply, onRunPlan, onAdjustPlan }: Props) {
  const openArtifact = useOpenArtifact(m.sessionId);
  const live = m.status === 'pending' || m.status === 'processing';
  const done = m.status === 'done';
  const callback = m.meta?.type === 'demand_callback';
  const changes = m.meta?.changes;
  return (
    <div className="group min-w-0">
      <div className="flex items-center gap-2 mb-1.5" title={timeOf(m)}>
        <span className="w-[22px] h-[22px] rounded-[7px] bg-brand text-surface-0 text-[12px] font-extrabold flex items-center justify-center shrink-0"><AgentFace id={m.agentId} name={agentName} /></span>
        <span className="text-[13px] font-bold text-creme-dim">{agentName}</span>
        {callback && <span className={`inline-flex items-center gap-1 text-[11px] font-semibold ${m.meta?.status === 'error' ? 'text-semantic-red' : 'text-semantic-green'}`}><ListChecks size={12} /> Retorno da demanda</span>}
      </div>
      <div className="text-creme text-[15px] leading-[1.6]">
        <CommandArea scope={m.sessionId && `${m.sessionId}/${m.id}`} onAction={onText}>
          <StreamingMarkdown text={m.content} streaming={live} onAction={onText} onOpenArtifact={openArtifact} />
        </CommandArea>
        {live && <span className="inline-block w-[2px] h-[1.1em] -mb-[2px] ml-0.5 bg-brand-bright align-middle animate-[twBlink_1.05s_step-end_infinite]" />}
        {m.status === 'error' && <div className="mt-1 text-[12px] text-semantic-red">erro: {m.error}</div>}
        {m.status === 'cancelled' && <div className="mt-1 text-[12px] text-creme-faint">parada</div>}
      </div>
      {!callback && <MessageSteps refId={askId} live={live} startedAt={startedAt} durationMs={durationMs} />}
      {done && changes && (
        <button onClick={() => { openAppWindow(`/janela/codigo/${m.sessionId}`, 'Código').catch((e: Error) => fail(e.message)); }} title="Ver as mudanças em outra janela" className={`${btn} mt-2.5`}>
          <FileDiff size={13} className="text-brand-bright" /> {changes.files} {changes.files === 1 ? 'arquivo' : 'arquivos'}
          <span className="font-mono text-[11.5px]"><span className="text-semantic-green">+{changes.add}</span> <span className="text-semantic-red">−{changes.del}</span></span>
        </button>
      )}
      {m.meta?.swap && <RoutingBadge swap={m.meta.swap} />}
      {done && (
        <div className={`${ACTIONS} mt-1`}>
          <Act icon={Reply} label="Responder" onClick={() => onReply(quote(m, inRoom ? agentName : undefined))} />
          <Act icon={Copy} label="Copiar" onClick={() => copy(m.content)} />
          {m.content.length > LONG_ANSWER && <Act icon={FileText} label="Abrir no painel" onClick={() => openArtifact({ title: `Resposta de ${agentName}`, type: 'análise', content: m.content })} />}
        </div>
      )}
      {done && last && (m.meta?.plan ? (
        <div className="flex flex-wrap gap-2 mt-3">
          <button onClick={() => onRunPlan(m.agentId)} className={btnMain}><Check size={14} /> Executar o plano</button>
          <button onClick={onAdjustPlan} className={btn}><Pencil size={13} /> Ajustar</button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-1.5 mt-3">
          {NEXT_STEPS.map((t) => (
            <button key={t} onClick={() => onText(t, m.agentId)} className="flex items-center gap-1 pl-2 pr-2.5 py-1 rounded-lg bg-surface-3 border border-brand/25 text-creme-dim text-[12px] font-medium hover:border-brand/50 hover:text-creme hover:bg-surface-hover transition-colors">
              <ArrowRight size={12} className="text-brand-bright" /> {t}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

/** O painel de artifact é um só: os pedidos dele voltam pra conversa onde foi aberto. */
function useOpenArtifact(sessionId: string | null) {
  return useCallback((a: ArtifactRef) => useArtifactPanel.getState().open({ ...a, sessionId: sessionId ?? undefined }), [sessionId]);
}

export function Compacted({ message: m, onText }: { message: ChatMessage; onText: (t: string) => void }) {
  const [open, setOpen] = useState(false);
  const openArtifact = useOpenArtifact(m.sessionId);
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <span className="flex-1 border-t border-default" />
        <span className="flex items-center gap-1.5 text-[11.5px] font-semibold text-creme-faint"><Pin size={11} className="text-brand-bright" /> Contexto compactado</span>
        <span className="flex-1 border-t border-default" />
      </div>
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="mx-auto flex items-center gap-1.5 text-[12px] font-semibold text-brand-bright hover:text-brand">
        <History size={12} /> {open ? 'Recolher o resumo' : 'Ver o resumo'}
      </button>
      {open && <div className="rounded-xl border border-default bg-surface-2 px-4 py-3 text-[14px] text-creme-dim"><StreamingMarkdown text={m.content} streaming={false} onAction={onText} onOpenArtifact={openArtifact} /></div>}
    </div>
  );
}

function Note({ icon: Icon, children }: { icon: LucideIcon; children: string }) {
  return <span className="flex items-center gap-1 text-[11px] font-semibold text-creme-faint"><Icon size={12} className="text-brand-bright" /> {children}</span>;
}

function Act({ icon: Icon, label, onClick }: { icon: LucideIcon; label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} aria-label={label} title={label} className="w-7 h-7 [@media(hover:none)]:w-10 [@media(hover:none)]:h-10 rounded-lg flex items-center justify-center text-creme-faint hover:text-creme hover:bg-surface-hover transition-colors">
      <Icon size={13} />
    </button>
  );
}

const quote = (m: ChatMessage, by?: string): ReplyRef => ({ id: m.id, role: m.role, text: summarizeForQuote(m.content), ...(by ? { agentId: m.agentId, by } : {}) });
const timeOf = (m: ChatMessage) => new Date(m.createdAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const fail = (text: string) => useAppStore.getState().addToast(text, 'red');

function copy(text: string) {
  navigator.clipboard.writeText(plainImages(text).trim())
    .then(() => useAppStore.getState().addToast('Copiado', 'green'))
    .catch(() => fail('Não consegui copiar'));
}
