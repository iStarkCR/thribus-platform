/**
 * Painel do colaborador selecionado no Escritório 3D: status, atividade ao vivo
 * (pose da simulação), números reais das demandas, demandas abertas e ações.
 * Desktop: painel lateral direito. Celular: bottom sheet.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { clsx } from 'clsx';
import {
  ArrowLeft,
  ChevronRight,
  Crown,
  ExternalLink,
  LocateFixed,
  MessageCircle,
  Settings,
  X,
} from 'lucide-react';
import type { Agent } from '@/types';
import type { Demand } from '@/services/demands';
import type { AgentLive } from '@/lib/agent-live-stats';
import type { OfficeEngineApi } from './engine/contracts';
import type { ActivityKind, IndicatorState } from './engine/types';
import { OfficeChat } from './OfficeChat';

const STATUS = {
  online: { label: 'Online', dot: 'bg-semantic-green', text: 'text-semantic-green', pulse: true },
  standby: { label: 'Standby', dot: 'bg-semantic-amber', text: 'text-semantic-amber', pulse: false },
  offline: { label: 'Offline', dot: 'bg-creme-faint', text: 'text-creme-faint', pulse: false },
} as const;

const INDICATOR_DOT: Record<IndicatorState, string> = {
  working: 'bg-brand-bright',
  idle: 'bg-creme-mute',
  waiting: 'bg-semantic-amber',
  error: 'bg-semantic-red',
  talking: 'bg-semantic-green',
  away: 'bg-creme-faint',
};

const DEMAND_ORDER: Partial<Record<Demand['status'], number>> = { error: 0, waiting: 1, doing: 2 };
const DEMAND_CHIP: Partial<Record<Demand['status'], { label: string; cls: string }>> = {
  error: { label: 'Travada', cls: 'bg-semantic-red/10 text-semantic-red border-semantic-red/25' },
  waiting: { label: 'Aguardando', cls: 'bg-semantic-amber/10 text-semantic-amber border-semantic-amber/25' },
  doing: { label: 'Em andamento', cls: 'bg-brand/10 text-brand-bright border-brand/25' },
};

interface LiveActivity {
  label: string;
  kind: ActivityKind;
  indicator: IndicatorState;
}

export interface OfficeInspectorProps {
  engine: OfficeEngineApi | null;
  agentId: string;
  /** null = CEO humano (CEO_ID). */
  agent: Agent | null;
  ceoName?: string;
  sector: { name: string; color: string } | null;
  /** null = demandas não configuradas (sem números reais). */
  live: AgentLive | null;
  demands: Demand[];
  following: boolean;
  onToggleFollow: () => void;
  onClose: () => void;
  onOpenChat: (a: Agent) => void;
  onConfig: (a: Agent) => void;
  chatDisabledReason?: string;
}

export function OfficeInspector({
  engine,
  agentId,
  agent,
  ceoName,
  sector,
  live,
  demands,
  following,
  onToggleFollow,
  onClose,
  onOpenChat,
  onConfig,
  chatDisabledReason,
}: OfficeInspectorProps) {
  const navigate = useNavigate();
  const [tab, setTab] = useState<'info' | 'chat'>('info');
  const [activity, setActivity] = useState<LiveActivity | null>(null);

  useEffect(() => {
    setTab('info');
  }, [agentId]);

  // Atividade ao vivo: lê a pose da simulação 2x por segundo (só re-renderiza
  // quando o texto/estado muda).
  useEffect(() => {
    if (!engine) {
      setActivity(null);
      return;
    }
    const read = () => {
      const p = engine.getPose(agentId);
      setActivity((prev) => {
        if (!p) return null;
        if (prev && prev.label === p.activityLabel && prev.kind === p.activity && prev.indicator === p.indicator) return prev;
        return { label: p.activityLabel, kind: p.activity, indicator: p.indicator };
      });
    };
    read();
    const id = window.setInterval(read, 500);
    return () => window.clearInterval(id);
  }, [engine, agentId]);

  const openDemands = useMemo(
    () =>
      demands
        .filter((d) => DEMAND_ORDER[d.status] !== undefined)
        .sort((a, b) => (DEMAND_ORDER[a.status] ?? 9) - (DEMAND_ORDER[b.status] ?? 9) || b.updatedAt.localeCompare(a.updatedAt)),
    [demands],
  );

  const isCeo = agent === null;
  const name = isCeo ? ceoName || 'Você' : agent.displayName?.trim() || agent.name;
  const sup = !!agent?.isSupervisor;
  const ink = isCeo || sup ? 'rgb(var(--gold-bright))' : sector?.color || 'rgb(var(--brand-bright))';
  const tint = isCeo || sup
    ? 'rgb(var(--gold-bright) / 0.14)'
    : sector?.color
      ? `color-mix(in srgb, ${sector.color} 16%, transparent)`
      : 'rgb(var(--brand) / 0.14)';
  const st = agent ? STATUS[agent.status] ?? STATUS.offline : STATUS.online;
  const chatMode = tab === 'chat' && agent !== null;

  return (
    <aside
      aria-label={`Detalhes de ${name}`}
      className={clsx(
        'office-inspector office-hud glass-panel absolute z-30 flex flex-col overflow-hidden bg-surface-2/90 border border-default',
        'inset-x-0 bottom-0 rounded-t-2xl max-h-[78%]',
        chatMode && 'h-[78%]',
        'md:inset-x-auto md:right-3 md:top-[64px] md:bottom-3 md:w-[360px] md:max-h-none md:h-auto md:rounded-2xl',
      )}
      // Atalhos do 3D (Q/E giram a câmera) não podem disparar enquanto digita.
      onKeyDown={(e) => e.stopPropagation()}
    >
      {/* Alça do bottom sheet (celular) */}
      <div className="md:hidden flex justify-center pt-2 shrink-0">
        <span className="w-9 h-1 rounded-full bg-creme/15" />
      </div>

      {/* Cabeçalho */}
      <div className="flex items-start gap-3 px-4 pt-3 md:pt-4 pb-3 shrink-0">
        {chatMode && (
          <button
            type="button"
            onClick={() => setTab('info')}
            title="Voltar aos detalhes"
            aria-label="Voltar aos detalhes"
            className="w-7 h-7 -ml-1 mt-2 rounded-lg text-creme-faint hover:text-creme hover:bg-surface-hover flex items-center justify-center shrink-0"
          >
            <ArrowLeft size={15} />
          </button>
        )}
        <div
          className="w-11 h-11 rounded-xl flex items-center justify-center text-[16px] font-bold shrink-0 overflow-hidden"
          style={{ background: tint, color: ink, boxShadow: `inset 0 0 0 1px ${tint}` }}
        >
          {agent?.avatarUrl ? (
            <img src={agent.avatarUrl} alt="" className="w-full h-full object-cover" draggable={false} />
          ) : (
            name.charAt(0).toUpperCase()
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[15px] font-bold tracking-tight text-creme">
            <span className="truncate">{name}</span>
            {(sup || isCeo) && <Crown size={13} className="text-gold-bright shrink-0" />}
          </div>
          <div className="text-[12px] text-creme-mute truncate mt-0.5">{isCeo ? 'Você · CEO' : agent.sector || 'Colaborador digital'}</div>
          {!chatMode && (
            <div className="flex flex-wrap items-center gap-1.5 mt-2">
              {sector && !isCeo && (
                <span
                  className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold px-2 py-0.5 rounded-full border"
                  style={{
                    color: sector.color,
                    borderColor: `color-mix(in srgb, ${sector.color} 35%, transparent)`,
                    background: `color-mix(in srgb, ${sector.color} 10%, transparent)`,
                  }}
                >
                  <span className="w-1.5 h-1.5 rounded-full" style={{ background: sector.color }} />
                  {sector.name}
                </span>
              )}
              {sup && (
                <span className="text-[9.5px] font-bold uppercase tracking-wider bg-gold/12 text-gold-bright border border-gold/30 px-2 py-0.5 rounded-full">
                  Supervisor
                </span>
              )}
              {agent && (
                <span className={clsx('inline-flex items-center gap-1.5 text-[11px] font-semibold', st.text)}>
                  <span className={clsx('w-1.5 h-1.5 rounded-full', st.dot, st.pulse && 'animate-pulse-dot')} />
                  {st.label}
                </span>
              )}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          title="Fechar"
          aria-label="Fechar painel"
          className="w-7 h-7 -mr-1 rounded-lg text-creme-faint hover:text-creme hover:bg-surface-hover flex items-center justify-center shrink-0"
        >
          <X size={15} />
        </button>
      </div>

      {chatMode ? (
        <OfficeChat agent={agent} engine={engine} onOpenChat={onOpenChat} disabledReason={chatDisabledReason} />
      ) : (
        <div className="office-scroll flex-1 min-h-0 overflow-y-auto px-4 pb-4 space-y-4">
          {/* Agora */}
          <div className="rounded-xl bg-surface-1/60 border border-default px-3 py-2.5">
            <div className="text-[10px] font-bold uppercase tracking-[0.1em] text-creme-faint mb-1">Agora</div>
            <div className="flex items-center gap-2 text-[13px] text-creme min-w-0">
              <span className={clsx('w-2 h-2 rounded-full shrink-0', activity ? INDICATOR_DOT[activity.indicator] : 'bg-creme-faint')} />
              <span className="truncate">{activity?.label || (engine ? 'Chegando ao escritório…' : 'Carregando…')}</span>
            </div>
          </div>

          {isCeo ? (
            <p className="text-[12.5px] text-creme-mute leading-relaxed">
              Sua sala é a Diretoria, no 1º andar, logo acima da sala do supervisor. Ele sobe até lá de tempos em tempos com o resumo do que o time entregou; nas reuniões gerais você desce e senta na cabeceira.
            </p>
          ) : (
            <>
              {/* Números reais (team_demands) */}
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { label: 'Em aberto', value: live?.open, tone: 'text-creme' },
                  { label: 'Hoje', value: live?.doneToday, tone: 'text-semantic-green' },
                  { label: 'Escaladas', value: live?.escalated, tone: 'text-semantic-red' },
                ].map((s) => (
                  <div key={s.label} className="rounded-xl bg-surface-1/60 border border-default py-2.5 text-center">
                    <div className={clsx('font-mono text-[18px] font-bold leading-none tabular-nums', s.value ? s.tone : 'text-creme-faint')}>
                      {s.value ? s.value : '—'}
                    </div>
                    <div className="text-[9.5px] text-creme-faint uppercase tracking-[0.08em] font-semibold mt-1.5">{s.label}</div>
                  </div>
                ))}
              </div>

              {/* Demandas abertas */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[10px] font-bold uppercase tracking-[0.1em] text-creme-faint">Demandas</span>
                  <button
                    type="button"
                    onClick={() => {
                      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
                      navigate('/demands');
                    }}
                    className="inline-flex items-center gap-0.5 text-[11.5px] font-semibold text-brand-bright hover:underline"
                  >
                    Ver no quadro <ChevronRight size={12} />
                  </button>
                </div>
                {live === null ? (
                  <p className="text-[12px] text-creme-faint">As demandas do time não estão disponíveis neste ambiente.</p>
                ) : openDemands.length === 0 ? (
                  <p className="text-[12px] text-creme-faint">Nada em andamento agora.</p>
                ) : (
                  <ul className="space-y-1.5">
                    {openDemands.slice(0, 5).map((d) => {
                      const chip = DEMAND_CHIP[d.status];
                      return (
                        <li key={d.id} className="flex items-start gap-2 rounded-lg bg-surface-1/50 border border-default px-2.5 py-2">
                          <span className="min-w-0 flex-1 text-[12.5px] text-creme-dim leading-snug line-clamp-2">{d.title}</span>
                          {chip && (
                            <span className={clsx('shrink-0 text-[9.5px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded-md border', chip.cls)}>
                              {chip.label}
                            </span>
                          )}
                        </li>
                      );
                    })}
                    {openDemands.length > 5 && (
                      <li className="text-[11px] text-creme-faint px-1">+{openDemands.length - 5} no quadro</li>
                    )}
                  </ul>
                )}
              </div>
            </>
          )}

          {/* Ações */}
          <div className="grid grid-cols-2 gap-1.5 pt-1">
            {agent && (
              <>
                <button
                  type="button"
                  onClick={() => setTab('chat')}
                  className="col-span-2 flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-brand/85 border border-brand-bright/25 text-white text-[12.5px] font-semibold hover:bg-brand transition-colors"
                >
                  <MessageCircle size={14} /> Conversar
                </button>
                <ActionButton icon={<ExternalLink size={13} />} label="Abrir no chat" onClick={() => onOpenChat(agent)} />
                <ActionButton icon={<Settings size={13} />} label="Configurar" onClick={() => onConfig(agent)} />
              </>
            )}
            <ActionButton
              icon={<LocateFixed size={13} />}
              label={following ? 'Seguindo' : 'Seguir'}
              active={following}
              onClick={onToggleFollow}
              className="col-span-2"
            />
          </div>
        </div>
      )}
    </aside>
  );
}

function ActionButton({
  icon,
  label,
  onClick,
  active,
  className,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  active?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={clsx(
        'flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border text-[12px] font-semibold transition-colors',
        active
          ? 'bg-brand/15 border-brand/40 text-brand-bright'
          : 'bg-surface-3/70 border-default text-creme-dim hover:text-creme hover:bg-surface-hover',
        className,
      )}
    >
      {icon}
      {label}
    </button>
  );
}
