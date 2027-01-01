import { clsx } from 'clsx';
import { BookMarked, Brain, Crown, Database, MessageCircle } from 'lucide-react';
import type { Agent } from '@/types';
import { AgentFace } from '@/components/shared/AgentFace';
import type { SectorLive } from '@/lib/agent-live-stats';
import type { MemoryStats } from '@/services/collaboratorMemory';
import type { RoutineRunDetail } from '@/services/routineRuns';

type BoxRef = (el: HTMLElement | null) => void;

const fmt = (n: number) => n.toLocaleString('pt-BR');
const hm = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

/** Plataformas da operação (rótulo — o status vem da varredura do daemon). */
const SYSTEMS = [
  { name: 'Talki', mono: 'T', color: '#2ebe82' },
  { name: 'Coolify', mono: 'C', color: '#9a8cff' },
  { name: 'Supabase', mono: 'S', color: '#3ecf8e' },
  { name: 'Vercel', mono: 'V', color: '#c4c5c2' },
  { name: 'Cloudflare', mono: 'CF', color: '#f6913e' },
  { name: 'Asaas · Stripe', mono: 'A/S', color: '#8b97ff' },
  { name: 'n8n', mono: 'n8n', color: '#ff6d8a' },
  { name: 'Evolution API', mono: 'E', color: '#4ade80' },
];

export function SystemsStrip({ boxRef, systems, checkedAt }: { boxRef: BoxRef; systems: RoutineRunDetail['systems'] | undefined; checkedAt: string | null }) {
  const down = systems?.down ?? [];
  return (
    <div ref={boxRef} className="flex flex-col items-center gap-2.5">
      <div className="flex items-center gap-2.5 text-[11px] text-creme-faint">
        <span className="font-mono text-[10px] tracking-[0.2em]">SISTEMAS</span>
        {systems ? (
          down.length ? (
            <span className="text-semantic-red font-semibold" title={down.map((d) => `${d.name} (${d.status})`).join(', ')}>
              {down.length} fora do ar · {down.map((d) => d.name).join(', ')}
            </span>
          ) : (
            <span className="text-creme-mute">
              <b className="text-brand-bright">{systems.total}/{systems.total}</b> apps rodando
            </span>
          )
        ) : (
          <span>sem varredura registrada</span>
        )}
        {checkedAt && <span>· varredura {hm(checkedAt)}</span>}
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        {SYSTEMS.map((s) => (
          <div key={s.name} className="flex items-center gap-2 rounded-[11px] bg-surface-1 border border-default pl-1 pr-3 py-1 text-[12px] font-semibold text-creme-dim">
            <span
              className="w-6 h-6 rounded-[7px] flex items-center justify-center font-mono text-[9.5px] font-bold"
              style={{ color: s.color, background: `color-mix(in srgb, ${s.color} 15%, transparent)` }}
            >
              {s.mono}
            </span>
            {s.name}
          </div>
        ))}
      </div>
    </div>
  );
}

export interface LastRequest {
  title: string;
  agentName: string;
  done: boolean;
  at: string;
}

export function CeoCard({ boxRef, name, approvals, deliveredToday, lastRequest }: {
  boxRef: BoxRef;
  name: string;
  approvals: number;
  deliveredToday: number;
  lastRequest: LastRequest | null;
}) {
  const initials = name.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  return (
    <div ref={boxRef} className="relative rounded-2xl bg-surface-2 border border-default p-4 flex flex-col justify-between gap-4">
      <div>
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl flex items-center justify-center text-[16px] font-extrabold text-creme bg-creme/[0.07] border border-default shrink-0">
            {initials || 'CEO'}
          </div>
          <div className="min-w-0">
            <div className="font-mono text-[10px] tracking-[0.2em] text-creme-faint">VOCÊ · CEO</div>
            <div className="text-[17px] font-extrabold text-creme truncate">{name}</div>
            <div className="text-[12px] text-creme-mute">CEO · define o rumo</div>
          </div>
        </div>
        <div className="mt-4 rounded-xl bg-surface-1 border border-default px-3 py-2.5">
          <div className="flex items-center gap-1.5 font-mono text-[9.5px] tracking-[0.14em] uppercase text-creme-faint">
            <span className="w-1.5 h-1.5 rounded-full bg-gold-bright shadow-[0_0_8px_rgb(var(--gold-bright))]" />
            último pedido
            {lastRequest && <span className="ml-auto tracking-normal">{hm(lastRequest.at)}</span>}
          </div>
          {lastRequest ? (
            <>
              <div className="mt-1 text-[12.5px] font-semibold text-creme truncate" title={lastRequest.title}>{lastRequest.title}</div>
              <div className="text-[11px] text-creme-mute">
                {lastRequest.done ? `entregue por ${lastRequest.agentName}` : `com ${lastRequest.agentName} · em andamento`}
              </div>
            </>
          ) : (
            <div className="mt-1 text-[12px] text-creme-faint">nenhum pedido hoje</div>
          )}
        </div>
      </div>
      <div>
        <div className="flex gap-2.5">
          <div className="flex-1 rounded-xl bg-surface-1 border border-default px-3 py-2">
            <div className={clsx('font-mono text-[20px] font-bold leading-none tabular-nums', approvals ? 'text-gold-bright' : 'text-creme-faint')}>{approvals}</div>
            <div className="text-[9.5px] tracking-[0.08em] uppercase text-creme-faint mt-1.5">Para aprovar</div>
          </div>
          <div className="flex-1 rounded-xl bg-surface-1 border border-default px-3 py-2">
            <div className={clsx('font-mono text-[20px] font-bold leading-none tabular-nums', deliveredToday ? 'text-brand-bright' : 'text-creme-faint')}>{deliveredToday}</div>
            <div className="text-[9.5px] tracking-[0.08em] uppercase text-creme-faint mt-1.5">Entregues a você</div>
          </div>
        </div>
        <div className="mt-3 flex items-center gap-1.5 text-[11px] text-creme-faint">
          <MessageCircle size={12} /> fala com o Bukowiski por WhatsApp · Painel · Voz
        </div>
      </div>
    </div>
  );
}

export function BrainCard({ boxRef, stats, local, localAt }: {
  boxRef: BoxRef;
  stats: MemoryStats | null;
  local: RoutineRunDetail['memory'] | undefined;
  localAt: string | null;
}) {
  const n = (v: number | undefined | null) => (v == null ? '—' : fmt(v));
  return (
    <div
      ref={boxRef}
      className="relative rounded-2xl border p-4 overflow-hidden"
      style={{
        background: 'linear-gradient(150deg, rgb(var(--surface-2)) 0%, rgb(var(--surface-2)) 55%, color-mix(in srgb, #a78bfa 14%, rgb(var(--surface-2))) 135%)',
        borderColor: 'color-mix(in srgb, #a78bfa 24%, transparent)',
      }}
    >
      <div className="pointer-events-none absolute -right-36 -top-56 w-[420px] h-[420px] rounded-full" style={{ background: 'radial-gradient(circle, rgba(167,139,250,0.14), transparent 70%)' }} />
      <div className="relative flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl flex items-center justify-center text-[#a78bfa] bg-[#a78bfa]/10 border border-[#a78bfa]/25 shrink-0">
          <Brain size={20} />
        </div>
        <div>
          <div className="text-[16px] font-extrabold text-creme">Cortex Brain</div>
          <div className="text-[11.5px] text-creme-mute">Segundo cérebro · memória persistente do time</div>
        </div>
      </div>

      <div className="relative grid sm:grid-cols-2 gap-2.5 my-3.5">
        <div className="rounded-xl bg-creme/[0.025] border border-default px-3 py-2.5">
          <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-creme">
            <BookMarked size={14} className="text-[#a78bfa]" /> Vault
            <span className="ml-auto font-mono text-[9.5px] tracking-[0.08em] uppercase text-creme-faint">curado</span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="font-mono text-[19px] font-bold text-creme">{n(local?.vaultNotes)}</span>
            <span className="text-[11px] text-creme-mute">notas · {n(local?.vaultFacts)} fatos datados</span>
          </div>
          <div className="text-[11px] text-creme-faint mt-0.5">
            {local ? `markdown no Mac · lido ${localAt ? hm(localAt) : ''}` : 'aguardando o daemon publicar'}
          </div>
        </div>
        <div className="rounded-xl bg-creme/[0.025] border border-default px-3 py-2.5">
          <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-creme">
            <Database size={14} className="text-[#a78bfa]" /> Banco de memória
            <span className="ml-auto font-mono text-[9.5px] tracking-[0.08em] uppercase text-creme-faint">ao vivo</span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="font-mono text-[19px] font-bold text-creme">{n(stats?.facts)}</span>
            <span className="text-[11px] text-creme-mute">fatos</span>
          </div>
          <div className="text-[11px] text-creme-faint mt-0.5">
            {local?.indexedMessages != null
              ? `+ ${fmt(local.indexedMessages)} mensagens indexadas em ${n(local.indexedConversations)} conversas`
              : 'espelho do bukowiski_memory'}
          </div>
        </div>
      </div>

      <div className="relative grid grid-cols-2 sm:grid-cols-4 gap-2.5 border-t border-default pt-3">
        {[
          { v: stats?.facts, l: 'Fatos gravados' },
          { v: local?.clients, l: 'Clientes mapeados' },
          { v: stats?.decisions, l: 'Decisões registradas' },
          { v: stats?.projects, l: 'Projetos mapeados' },
        ].map((s) => (
          <div key={s.l}>
            <div className="font-mono text-[22px] font-bold leading-none text-[#c4b5fd] tabular-nums">{n(s.v)}</div>
            <div className="text-[9.5px] tracking-[0.08em] uppercase text-creme-mute mt-1.5">{s.l}</div>
          </div>
        ))}
      </div>

      {stats?.last && (
        <div className="relative mt-3 flex items-center gap-2 text-[11.5px] text-creme-mute">
          <span className="w-1.5 h-1.5 rounded-full bg-[#a78bfa] shrink-0" />
          <span className="truncate">último registro · {stats.last.fact}</span>
          <span className="ml-auto font-mono text-[10.5px] text-creme-faint shrink-0">{new Date(stats.last.at).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} {hm(stats.last.at)}</span>
        </div>
      )}
    </div>
  );
}

export function CooNode({ boxRef, agent, running, distributedToday, deliveredToday, last, onSelect }: {
  boxRef: BoxRef;
  agent: Agent | null;
  running: number;
  distributedToday: number;
  deliveredToday: number;
  last: { color: string; text: string } | null;
  onSelect: (a: Agent) => void;
}) {
  return (
    <div
      ref={boxRef}
      onClick={() => agent && onSelect(agent)}
      className={clsx('relative isolate w-full max-w-[620px] rounded-[20px] px-4 pt-3.5 pb-2.5 border', agent && 'cursor-pointer')}
      style={{
        background: 'linear-gradient(180deg, color-mix(in srgb, rgb(var(--gold)) 10%, rgb(var(--surface-2))) 0%, rgb(var(--surface-2)) 75%)',
        borderColor: 'rgb(var(--gold-bright) / 0.4)',
        boxShadow: 'inset 0 0 0 1px rgb(var(--gold-bright) / 0.05), 0 26px 64px -30px rgb(var(--gold) / 0.6)',
      }}
    >
      <div
        className="org-coo-halo pointer-events-none absolute -inset-x-28 -inset-y-12 -z-10"
        style={{ background: 'radial-gradient(closest-side, rgb(var(--gold-bright) / 0.13), transparent)' }}
      />
      <div className="flex items-center gap-3.5">
        <div className="w-[50px] h-[50px] rounded-[15px] flex items-center justify-center text-[19px] font-extrabold text-gold-bright bg-gold-bright/[0.14] border border-gold-bright/30 shrink-0">
          <AgentFace id={agent?.id} name={agent?.name ?? 'Bukowiski'} />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[18px] font-extrabold text-creme">
            {agent?.name ?? 'Bukowiski'}
            <Crown size={15} className="text-gold-bright" style={{ filter: 'drop-shadow(0 0 6px rgb(var(--gold-bright) / 0.5))' }} />
          </div>
          <div className="text-[12px] text-creme-mute">AI-COO · distribui e orquestra o time</div>
        </div>
        <div className="ml-auto hidden sm:flex gap-5">
          {[
            { v: running, l: 'em execução', c: running ? 'text-gold-bright' : 'text-creme-faint' },
            { v: distributedToday, l: 'distribuídas hoje', c: 'text-creme' },
            { v: deliveredToday, l: 'entregues', c: deliveredToday ? 'text-brand-bright' : 'text-creme-faint' },
          ].map((s) => (
            <div key={s.l} className="text-right">
              <div className={clsx('font-mono text-[19px] font-bold leading-none tabular-nums', s.c)}>{s.v}</div>
              <div className="text-[9.5px] tracking-[0.08em] uppercase text-creme-faint mt-1.5">{s.l}</div>
            </div>
          ))}
        </div>
      </div>
      <div className="mt-3 pt-2 border-t border-gold-bright/15 flex items-center gap-2 text-[12px] text-creme-dim">
        <span className="w-[7px] h-[7px] rounded-full shrink-0" style={{ background: last?.color ?? 'rgb(var(--creme-faint))', boxShadow: last ? `0 0 8px ${last.color}` : undefined }} />
        <span className="truncate">{last?.text ?? 'aguardando a próxima atividade…'}</span>
      </div>
    </div>
  );
}

const STATUS_DOT: Record<string, string> = {
  online: 'bg-semantic-green',
  standby: 'bg-semantic-amber',
  offline: 'bg-creme-faint',
};

export function SectorColumn({ name, color, agents, live, demandsConfigured, doingTitle, colRef, sectorRef, agentRef, onSelect }: {
  name: string;
  color: string;
  agents: Agent[];
  live: SectorLive;
  demandsConfigured: boolean;
  doingTitle: (agentId: string) => string | null;
  colRef: BoxRef;
  sectorRef: BoxRef;
  agentRef: (id: string) => BoxRef;
  onSelect: (a: Agent) => void;
}) {
  return (
    <div ref={colRef} className="relative min-w-0">
      <div
        ref={sectorRef}
        className="relative rounded-2xl px-3 pt-2.5 pb-2 bg-surface-2 border"
        style={{
          borderColor: `color-mix(in srgb, ${color} 42%, transparent)`,
          boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} 14%, transparent), 0 0 24px -14px ${color}`,
        }}
      >
        <div className="flex items-start gap-2 min-h-[36px]">
          <span className="w-2.5 h-2.5 rounded-full shrink-0 mt-1" style={{ backgroundColor: color, boxShadow: `0 0 8px ${color}` }} />
          <div className="min-w-0 flex-1 text-[12.5px] font-bold text-creme leading-snug">{name}</div>
          <span className="text-[10.5px] font-bold text-creme-faint bg-creme/[0.05] px-1.5 py-px rounded-full shrink-0">{agents.length}</span>
        </div>
        {demandsConfigured && (
          <div className="grid grid-cols-3 gap-1 pt-2 mt-1.5 border-t border-default">
            {[
              { label: 'Aberto', value: live.open, tone: 'text-creme' },
              { label: 'Feito', value: live.doneToday, tone: 'text-semantic-green' },
              { label: 'Escal.', value: live.escalated, tone: 'text-semantic-red' },
            ].map((s) => (
              <div key={s.label} className="text-center">
                <div className={clsx('font-mono text-[14px] font-bold leading-none tabular-nums', s.value ? s.tone : 'text-creme-faint')}>{s.value || '—'}</div>
                <div className="text-[8.5px] text-creme-faint uppercase tracking-[0.07em] font-semibold mt-1">{s.label}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-2 mt-4 pl-4">
        {agents.map((a) => {
          const doing = doingTitle(a.id);
          const off = a.status !== 'online';
          return (
            <button
              key={a.id}
              ref={agentRef(a.id)}
              onClick={() => onSelect(a)}
              title={doing ? `${a.name} · executando: ${doing}` : `${a.name} · ${a.sector}`}
              className={clsx(
                'group relative flex items-center gap-2.5 rounded-[13px] pl-2 pr-2.5 py-2 bg-surface-2 border cursor-pointer transition-all hover:-translate-y-0.5 overflow-hidden text-left',
                doing ? 'border-gold-bright/45' : 'border-default hover:border-brand/40',
                off && !doing && 'opacity-60 hover:opacity-90',
              )}
            >
              <div className="relative shrink-0">
                <div
                  className="w-8 h-8 rounded-[10px] flex items-center justify-center text-[13px] font-bold"
                  style={{ background: `color-mix(in srgb, ${color} 16%, transparent)`, color }}
                >
                  <AgentFace id={a.id} name={a.name} />
                </div>
                <span
                  className={clsx(
                    'absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-surface-2',
                    STATUS_DOT[a.status] ?? STATUS_DOT.offline,
                    a.status === 'online' && 'animate-pulse-dot',
                  )}
                />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[12.5px] font-semibold text-creme truncate">{a.name}</div>
                <div className={clsx('text-[10.5px] truncate', doing ? 'text-gold-bright' : 'text-creme-mute')}>
                  {doing ? `▸ ${doing}` : a.sector}
                </div>
              </div>
              {doing && <span className="org-busy-bar absolute left-0 right-0 bottom-0 h-0.5" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
