/**
 * Tarefa longa do chat → time.
 *  • TeamAsk: depois de 3 min rodando, pergunta se vai pro time. Ignorar = segue aqui.
 *  • DemandCard: andamento, na conversa, do que foi mandado pro quadro.
 */
import { useEffect, useState } from 'react';
import { AlertCircle, Check, ListChecks, Loader2, Square, Timer, X } from 'lucide-react';
import { formatElapsed, spanMs, useNow } from '@/lib/elapsed';
import { MessageSteps, type OnStepAct } from '@/components/shared/ThinkingActivity';
import { useAppStore } from '@/hooks/useAppStore';
import { getSessionOverride } from '@/services/cortexBrain';
import { requestTeamHandoff, type ChatMessage } from '@/services/collaboratorChat';
import { getDemand, stopDemand, subscribeDemand, type Demand } from '@/services/demands';

const ASK_AFTER_MS = 3 * 60_000;

export function TeamAsk({ message, onKeep, onMute }: { message: ChatMessage; onKeep: () => void; onMute: () => void }) {
  const now = useNow(true, 5000);
  const [claude, setClaude] = useState(false); // no GPT a passagem ainda não existe
  const [sending, setSending] = useState(false);
  const ran = spanMs(message.startedAt, null, now) ?? 0;
  const due = ran >= ASK_AFTER_MS;
  const state = message.meta?.to_team;

  useEffect(() => {
    if (!due || !message.sessionId) return;
    let on = true;
    getSessionOverride(message.sessionId).then((o) => { if (on) setClaude(!o.model?.startsWith('gpt')); }).catch(() => { if (on) setClaude(true); });
    return () => { on = false; };
  }, [due, message.sessionId]);

  if (!due || (!claude && !state)) return null;
  const moving = sending || state === 'requested';

  async function move() {
    setSending(true);
    try { await requestTeamHandoff(message.id, message.meta ?? null); }
    catch (e) {
      setSending(false);
      useAppStore.getState().addToast('Não consegui mandar pro time: ' + (e as Error).message, 'red');
    }
  }

  return (
    <div className="mb-2 rounded-2xl border border-brand/35 bg-brand/[0.07] px-3.5 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
      <ListChecks size={15} className="text-brand-bright shrink-0" />
      {state === 'unavailable' ? (
        <span className="flex-1 min-w-[180px] text-[12.5px] text-creme-mute">Quem está respondendo agora é o GPT, e ele ainda não passa tarefa em andamento. Segue por aqui.</span>
      ) : moving ? (
        <span className="flex-1 min-w-[180px] text-[12.5px] text-creme-dim flex items-center gap-2"><Loader2 size={13} className="animate-spin" /> Passando pro time, sem parar o que está rodando…</span>
      ) : (
        <>
          <span className="flex-1 min-w-[180px] text-[12.5px] text-creme-mute leading-snug">
            <b className="text-creme font-semibold">Já são {Math.floor(ran / 60_000)} min.</b> Mando pro time? Ele continua de onde está e o chat fica livre.
          </span>
          <button onClick={move} className="px-3 py-1.5 rounded-lg bg-brand text-white text-[12.5px] font-semibold hover:bg-brand-bright transition-colors">Mandar pro time</button>
          <button onClick={onKeep} className="px-3 py-1.5 rounded-lg bg-surface-3 border border-default text-[12.5px] font-semibold text-creme-dim hover:text-creme transition-colors">Continuar aqui</button>
          <button onClick={onMute} className="text-[11.5px] text-creme-faint hover:text-creme-mute underline underline-offset-2">não perguntar mais nesta conversa</button>
        </>
      )}
      {state === 'unavailable' && <button onClick={onKeep} title="Fechar" className="shrink-0 text-creme-faint hover:text-creme"><X size={14} /></button>}
    </div>
  );
}

const DONE: Record<string, string> = { done: 'Concluída', error: 'Falhou', waiting: 'Esperando você' };

export function DemandCard({ demandId, agentNames, onOpen, onStepAct }: {
  demandId: string; agentNames: Record<string, string>; onOpen: () => void; onStepAct?: OnStepAct;
}) {
  const [d, setD] = useState<Demand | null>(null);
  const [gone, setGone] = useState(false);
  const active = d?.status === 'doing' || d?.status === 'todo';
  const now = useNow(active);

  useEffect(() => {
    let on = true;
    const load = () => getDemand(demandId).then((x) => { if (on) { setD(x); setGone(!x); } }).catch(() => {});
    load();
    const unsub = subscribeDemand(demandId, load);
    return () => { on = false; unsub(); };
  }, [demandId]);

  if (gone) return <span className="mr-0.5 text-[11px] text-creme-faint">A demanda foi apagada do quadro</span>;
  if (!d) return null;
  const who = agentNames[d.agentId] ?? 'O time';
  const clock = d.startedAt ? formatElapsed(d.status === 'doing' ? spanMs(d.startedAt, null, now) : d.durationMs || spanMs(d.startedAt, d.finishedAt)) : '';
  const stopped = d.status === 'error' && d.error === 'Parada por você.';

  async function stop() {
    try { await stopDemand(demandId); }
    catch (e) { useAppStore.getState().addToast('Não consegui parar: ' + (e as Error).message, 'red'); }
  }

  return (
    <div onClick={(e) => e.stopPropagation()} className="w-full max-w-[85%] md:max-w-[460px] rounded-xl border border-default bg-surface-2/70 px-3 py-2">
      <div className="flex items-center gap-2 text-[12.5px]">
        {d.status === 'doing' ? <Loader2 size={13} className="shrink-0 text-brand-bright animate-spin" />
          : d.status === 'todo' ? <ListChecks size={13} className="shrink-0 text-brand-bright" />
          : d.status === 'done' ? <Check size={13} className="shrink-0 text-brand-bright" />
          : <AlertCircle size={13} className="shrink-0 text-semantic-amber" />}
        <span className="min-w-0 flex-1 truncate text-creme-dim font-semibold">
          {d.status === 'doing' ? `${who} trabalhando em segundo plano` : d.status === 'todo' ? `Na fila do time · ${who}` : stopped ? 'Parada por você' : DONE[d.status]}
        </span>
        {clock && <span className="shrink-0 inline-flex items-center gap-1 font-mono tabular-nums text-[11.5px] text-creme-faint"><Timer size={11} /> {clock}</span>}
        {active && (
          <button onClick={stop} title="Parar esta demanda" className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-default text-[11px] font-semibold text-creme-faint hover:text-creme hover:bg-surface-hover transition-colors">
            <Square size={10} /> Parar
          </button>
        )}
      </div>
      {(d.status === 'error' || d.status === 'todo') && !stopped && d.error && <div className="mt-1 text-[11.5px] text-creme-mute line-clamp-2">{d.error}</div>}
      <MessageSteps refId={demandId} live={d.status === 'doing'} durationMs={null} onAct={onStepAct} className="mt-1" />
      <button onClick={onOpen} className="mt-1 text-[11px] text-creme-faint hover:text-creme-mute underline underline-offset-2">
        {active ? 'ver no quadro · o resultado volta aqui' : 'ver no quadro'}
      </button>
    </div>
  );
}
