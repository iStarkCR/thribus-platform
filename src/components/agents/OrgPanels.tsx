import type { ReactNode } from 'react';
import { clsx } from 'clsx';
import { Check, Clock, Repeat, ServerCog, Sun, X } from 'lucide-react';
import type { Agent } from '@/types';
import { AgentFace } from '@/components/shared/AgentFace';
import type { PendingApproval } from '@/services/approvals';
import type { RoutineSlot, TodayRoutines } from '@/lib/routines-today';
import { PULSE_COLOR, type PulseKind } from '@/lib/org-pulses';

const hm = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

function ago(iso: string, now: number): string {
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (m < 1) return 'agora';
  if (m < 60) return `há ${m} min`;
  const h = Math.floor(m / 60);
  return h < 24 ? `há ${h}h` : `há ${Math.floor(h / 24)}d`;
}

function Panel({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <div className="rounded-2xl bg-surface-1 border border-default px-4 pt-3.5 pb-4 min-w-0">
      <div className="flex items-center gap-2 mb-3">
        <span className="font-mono text-[10.5px] tracking-[0.2em] uppercase text-creme-mute font-semibold">{title}</span>
        {right}
      </div>
      {children}
    </div>
  );
}

// ─── Rotinas de hoje ─────────────────────────────────────────────────────────

const ICONS = { briefing: Sun, check: ServerCog, routine: Repeat } as const;
const ICON_COLOR = { briefing: 'rgb(var(--gold-bright))', check: '#6366f1', routine: 'rgb(var(--brand-bright))' } as const;

const SLOT_DOT: Record<RoutineSlot['state'], string> = {
  done: 'bg-brand-bright',
  alert: 'bg-semantic-red',
  error: 'bg-semantic-red',
  running: 'bg-gold-bright animate-pulse',
  next: 'bg-surface-4',
  missed: 'bg-creme-faint/50',
};

function slotPill(slots: RoutineSlot[]): { text: string; cls: string } {
  const running = slots.find((s) => s.state === 'running');
  if (running) return { text: 'rodando agora', cls: 'text-gold-bright bg-gold-bright/10' };
  const bad = slots.filter((s) => s.state === 'alert' || s.state === 'error');
  const next = slots.find((s) => s.state === 'next');
  if (bad.length && !next) return { text: `${bad.length} com alerta`, cls: 'text-semantic-red bg-semantic-red/10' };
  if (next) return { text: `às ${next.time}`, cls: 'text-creme-mute bg-creme/[0.06]' };
  const missed = slots.filter((s) => s.state === 'missed').length;
  if (missed === slots.length) return { text: 'sem registro', cls: 'text-creme-faint bg-creme/[0.04]' };
  const last = [...slots].reverse().find((s) => s.state === 'done' || s.state === 'alert');
  return { text: `✓ feito ${last?.time ?? ''}`.trim(), cls: 'text-brand-bright bg-brand-bright/10' };
}

export function TodayRoutinesPanel({ data }: { data: TodayRoutines }) {
  const label = new Date().toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' }).replace(/\./g, '');
  return (
    <Panel title="Rotinas de hoje" right={<span className="ml-auto text-[11px] text-creme-faint">{label} · {data.done} de {data.total} execuções</span>}>
      <div className="h-[3px] rounded-full bg-surface-3 overflow-hidden -mt-1 mb-3">
        <div className="h-full rounded-full bg-gradient-to-r from-brand-dim to-brand-bright transition-[width] duration-700" style={{ width: `${data.total ? (data.done / data.total) * 100 : 0}%` }} />
      </div>
      <div className="grid sm:grid-cols-2 gap-2">
        {data.tiles.map((t) => {
          const Icon = ICONS[t.icon];
          const pill = slotPill(t.slots);
          const running = t.slots.some((s) => s.state === 'running');
          return (
            <div key={t.key} className={clsx('flex gap-2.5 rounded-[13px] bg-surface-2 border px-3 py-2.5', running ? 'border-gold-bright/45' : 'border-default')}>
              <div
                className="w-[30px] h-[30px] rounded-[9px] flex items-center justify-center shrink-0"
                style={{ color: ICON_COLOR[t.icon], background: `color-mix(in srgb, ${ICON_COLOR[t.icon]} 14%, transparent)` }}
              >
                <Icon size={15} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[12.5px] font-bold text-creme truncate" title={t.name}>{t.name}</div>
                <div className="text-[10.5px] text-creme-faint truncate">{t.owner} · {t.detail}</div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 mt-2">
                  <span className="font-mono text-[10.5px] text-creme-mute whitespace-nowrap">{t.slots.map((s) => s.time.replace(':00', 'h')).join(' · ')}</span>
                  {t.slots.length > 1 && (
                    <span className="flex gap-1">
                      {t.slots.map((s) => <i key={s.time} title={`${s.time} · ${s.state}`} className={clsx('w-[7px] h-[7px] rounded-full', SLOT_DOT[s.state])} />)}
                    </span>
                  )}
                  <span className={clsx('ml-auto text-[10px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap', pill.cls)}>{pill.text}</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
      {data.upcoming && (
        <div className="mt-3 flex items-center gap-1.5 text-[11px] text-creme-faint">
          <Clock size={12} />
          <span className="truncate">
            Próxima: {data.upcoming.title} · {new Date(data.upcoming.at).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} {hm(data.upcoming.at)} · {data.upcoming.owner}
          </span>
        </div>
      )}
    </Panel>
  );
}

// ─── Para aprovar ────────────────────────────────────────────────────────────

export function ApprovalsPanel({ items, resolveAgent, colorOf, now, busy, onDecide }: {
  items: PendingApproval[];
  resolveAgent: (ref: string | null) => Agent | null;
  colorOf: (a: Agent | null) => string;
  now: number;
  busy: ReadonlySet<string>;
  onDecide: (item: PendingApproval, approve: boolean) => void;
}) {
  return (
    <Panel
      title="Para aprovar"
      right={
        <>
          <span className={clsx('font-mono text-[10.5px] font-bold rounded-full px-1.5', items.length ? 'bg-gold-bright text-surface-0' : 'bg-surface-3 text-creme-faint')}>{items.length}</span>
          <span className="ml-auto text-[11px] text-creme-faint">decisão do CEO</span>
        </>
      }
    >
      {items.length === 0 ? (
        <div className="text-[12px] text-creme-faint text-center py-5 border border-dashed border-default rounded-xl">Nada pendente — o time está rodando sozinho.</div>
      ) : (
        <div className="flex flex-col gap-2 max-h-[300px] overflow-y-auto pr-0.5">
          {items.map((it) => {
            const a = resolveAgent(it.agentRef);
            const color = colorOf(a);
            const pending = busy.has(it.key);
            return (
              <div key={it.key} className="flex items-center gap-2.5 rounded-[13px] bg-surface-2 border border-default px-2.5 py-2">
                <div className="w-7 h-7 rounded-[9px] flex items-center justify-center text-[12px] font-bold shrink-0" style={{ color, background: `color-mix(in srgb, ${color} 16%, transparent)` }}>
                  <AgentFace id={a?.id} name={a?.name ?? 'Bukowiski'} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[12.5px] font-semibold text-creme truncate" title={it.title}>{it.title}</div>
                  <div className="text-[10.5px] text-creme-faint truncate">{a?.name ?? 'Bukowiski'} · {it.detail} · {ago(it.requestedAt, now)}</div>
                </div>
                <div className="flex gap-1.5 shrink-0">
                  <button
                    disabled={pending}
                    onClick={() => onDecide(it, true)}
                    title="Aprovar"
                    className="w-7 h-7 rounded-[9px] border border-default bg-surface-3 text-creme-mute flex items-center justify-center transition-colors hover:text-brand-bright hover:border-brand-bright/40 hover:bg-brand-bright/15 disabled:opacity-40"
                  >
                    <Check size={14} />
                  </button>
                  <button
                    disabled={pending}
                    onClick={() => onDecide(it, false)}
                    title="Recusar"
                    className="w-7 h-7 rounded-[9px] border border-default bg-surface-3 text-creme-mute flex items-center justify-center transition-colors hover:text-semantic-red hover:border-semantic-red/40 hover:bg-semantic-red/10 disabled:opacity-40"
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Panel>
  );
}

// ─── Fluxo ao vivo ───────────────────────────────────────────────────────────

export interface FeedItem {
  id: string;
  pulse: PulseKind;
  who: string;
  what: string;
  at: string;
}

export function LiveFeed({ items }: { items: FeedItem[] }) {
  return (
    <Panel
      title="Fluxo ao vivo"
      right={
        <span className="ml-auto flex items-center gap-1.5 font-mono text-[10px] tracking-[0.12em] uppercase text-brand-bright">
          <span className="w-1.5 h-1.5 rounded-full bg-brand-bright animate-pulse" /> ao vivo
        </span>
      }
    >
      {items.length === 0 ? (
        <div className="text-[12px] text-creme-faint text-center py-5 border border-dashed border-default rounded-xl">Sem atividade hoje ainda.</div>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {items.map((it, i) => (
            <li key={it.id} className={clsx('flex gap-2.5 px-1 py-1.5 rounded-[9px]', i === 0 && 'bg-creme/[0.025]')}>
              <span className="w-[7px] h-[7px] rounded-full mt-[5px] shrink-0" style={{ background: PULSE_COLOR[it.pulse], boxShadow: `0 0 8px ${PULSE_COLOR[it.pulse]}` }} />
              <div className="min-w-0 flex-1">
                <div className="flex gap-2 text-[11.5px]">
                  <b className="font-bold text-creme truncate">{it.who}</b>
                  <span className="ml-auto font-mono text-[10px] text-creme-faint shrink-0">{hm(it.at)}</span>
                </div>
                <div className="text-[11px] text-creme-mute truncate" title={it.what}>{it.what}</div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
