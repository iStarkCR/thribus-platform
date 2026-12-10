import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { clsx } from 'clsx';
import { Check, CircleStop, Info, Loader2, RotateCcw, Timer, TriangleAlert, X } from 'lucide-react';
import { STANCE_LABEL, type SimulationPersona, type Stance } from '@/lib/ideaSimModel';
import { computeMetrics, fmtPct } from '@/lib/ideaSimMetrics';
import { PersonaAvatar, StackedBar } from './charts';

type Phase = 'generating' | 'synthesizing' | 'error' | 'canceled';
type StepState = 'done' | 'active' | 'error' | 'paused' | 'pending';

interface Props {
  total: number;
  done: number;
  /** Personas already saved when this execution started; they don't count toward the ETA rate. */
  doneAtStart: number;
  personas: SimulationPersona[];
  phase: Phase;
  error: string | null;
  failedCount: number;
  elapsedMs: number;
  onCancel: () => void;
  onResume: () => void;
  /** Stalled run (no local execution): lets the user mark it canceled. */
  onDiscard?: () => void;
}

const MURAL_SIZE = 12;

const STANCE_CHIP: Record<Stance, string> = {
  loves: 'text-semantic-green bg-semantic-green/10 border-semantic-green/30',
  curious: 'text-brand-bright bg-brand/10 border-brand/30',
  neutral: 'text-creme-mute bg-creme/[0.04] border-default',
  skeptical: 'text-semantic-amber bg-semantic-amber/10 border-semantic-amber/30',
  hates: 'text-semantic-red bg-semantic-red/10 border-semantic-red/30',
};

const TITLE: Record<Phase, string> = {
  generating: 'Ouvindo o painel',
  synthesizing: 'Sintetizando o veredito',
  error: 'Simulação interrompida',
  canceled: 'Simulação cancelada',
};

function fmtClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function fmtRemaining(ms: number): string {
  const s = Math.max(5, Math.round(ms / 5000) * 5);
  if (s < 60) return `≈ ${s} s restantes`;
  const m = Math.round(s / 60);
  return `≈ ${m} min restante${m > 1 ? 's' : ''}`;
}

export function RunProgress({ total, done, doneAtStart, personas, phase, error, failedCount, elapsedMs, onCancel, onResume, onDiscard }: Props) {
  const [confirmCancel, setConfirmCancel] = useState(false);
  useEffect(() => {
    if (!confirmCancel) return;
    const t = setTimeout(() => setConfirmCancel(false), 3500);
    return () => clearTimeout(t);
  }, [confirmCancel]);

  const metrics = useMemo(() => (personas.length ? computeMetrics(personas, null) : null), [personas]);
  const recent = useMemo(() => personas.slice(-MURAL_SIZE).reverse(), [personas]);

  const pct = total > 0 ? Math.min(100, (done / total) * 100) : 0;
  const running = phase === 'generating' || phase === 'synthesizing';
  const generationComplete = total > 0 && done >= total;
  // Batches land in concurrent waves: a rate taken from the first few of them overestimates the rest.
  const fresh = done - doneAtStart;
  const remainingMs = phase === 'generating' && done < total && fresh >= Math.max(20, Math.ceil((total - doneAtStart) / 4))
    ? (elapsedMs / fresh) * (total - done)
    : null;

  const listenState: StepState = phase === 'generating' ? 'active'
    : phase === 'synthesizing' || generationComplete ? 'done'
    : phase === 'error' ? 'error' : 'paused';
  const synthState: StepState = phase === 'synthesizing' ? 'active'
    : phase === 'error' && generationComplete ? 'error'
    : 'pending';

  const subtitle = phase === 'generating'
    ? 'Cada pessoa lê a ficha e reage do seu jeito. Elas entram aqui conforme cada lote volta.'
    : phase === 'synthesizing'
      ? `Cruzando ${done} reações com as métricas do painel pra montar o veredito.`
      : phase === 'error'
        ? 'O que já foi gerado está salvo. Retomar continua de onde parou.'
        : `${done} de ${total} personas responderam antes do cancelamento.`;

  return (
    <div className="mx-auto max-w-[1180px] space-y-4 page-enter">
      <section className="card relative overflow-hidden p-5 md:p-6">
        <div aria-hidden className="pointer-events-none absolute -top-28 -right-20 w-80 h-80 rounded-full bg-brand/10 blur-3xl" />
        <div className="relative">
          <div className="flex flex-wrap items-start gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="text-[18px] font-bold text-creme tracking-tight flex items-center gap-2.5">
                {running && <span className="w-2 h-2 rounded-full bg-semantic-green animate-pulse-dot" />}
                {TITLE[phase]}
              </h2>
              <p className="mt-1 text-[12.5px] text-creme-mute">{subtitle}</p>
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-default bg-surface-2 px-2.5 py-1.5 text-[12px] font-mono tabular-nums text-creme-dim">
                <Timer size={13} className="text-creme-faint" /> {fmtClock(elapsedMs)}
              </span>
              {running && (
                <button
                  type="button"
                  onClick={() => {
                    if (!confirmCancel) { setConfirmCancel(true); return; }
                    setConfirmCancel(false);
                    onCancel();
                  }}
                  className={clsx('btn', confirmCancel ? 'btn-danger' : 'btn-ghost')}
                >
                  <CircleStop size={13} /> {confirmCancel ? 'Confirmar cancelamento' : 'Cancelar'}
                </button>
              )}
            </div>
          </div>

          <ol className="mt-5 grid gap-2 md:grid-cols-4">
            <Step n={1} label="Lendo material" state="done" />
            <Step n={2} label="Montando painel" state="done" />
            <Step n={3} label="Ouvindo personas" sub={`${done}/${total}`} state={listenState} />
            <Step n={4} label="Sintetizando veredito" state={synthState} />
          </ol>

          <div className="mt-6 flex flex-col gap-5 md:flex-row md:items-end">
            <div className="shrink-0">
              <div className="flex items-baseline">
                <span className="text-[56px] font-bold leading-none tracking-tight text-creme tabular-nums">{done}</span>
                <span className="ml-1 text-[22px] font-semibold text-creme-faint tabular-nums">/{total}</span>
              </div>
              <p className="mt-1 text-[11px] uppercase tracking-wider font-bold text-creme-faint">personas ouvidas</p>
            </div>
            <div className="flex-1 min-w-0 pb-1">
              <div className="flex items-center justify-between text-[11.5px] mb-1.5">
                <span className="font-mono font-semibold text-creme-mute tabular-nums">{Math.round(pct)}%</span>
                <span className="text-creme-faint">
                  {phase === 'synthesizing' ? 'gerando a síntese…'
                    : remainingMs != null ? fmtRemaining(remainingMs)
                    : phase === 'generating' ? (fresh > 0 ? 'estimando o tempo…' : 'primeiro lote a caminho…')
                    : failedCount > 0 ? `${failedCount} pendente${failedCount > 1 ? 's' : ''}` : ''}
                </span>
              </div>
              <div className="h-2.5 rounded-full bg-surface-3 overflow-hidden">
                <div
                  className={clsx(
                    'h-full rounded-full transition-[width] duration-700 ease-out',
                    phase === 'error' ? 'bg-semantic-red/70'
                      : phase === 'canceled' ? 'bg-semantic-amber/70'
                      : 'bg-[linear-gradient(90deg,rgb(var(--brand)),rgb(var(--brand-bright)),rgb(var(--brand)))] bg-[length:200%_100%] animate-effort-flow',
                  )}
                  style={{ width: `${phase === 'synthesizing' ? 100 : Math.max(pct, running ? 2 : 0)}%` }}
                />
              </div>
            </div>
          </div>

          <div className="mt-5 grid gap-3 md:grid-cols-[minmax(0,1.6fr)_repeat(3,minmax(0,1fr))]">
            <div className="rounded-xl border border-default bg-surface-0/40 p-3.5 min-w-0">
              <div className="flex items-center justify-between mb-2.5">
                <span className="text-[10.5px] uppercase tracking-wider font-bold text-creme-faint">Sentimento</span>
                {running && personas.length > 0 && (
                  <span className="inline-flex items-center gap-1.5 text-[10.5px] font-mono text-semantic-green">
                    <span className="w-1.5 h-1.5 rounded-full bg-semantic-green animate-pulse-dot" /> ao vivo
                  </span>
                )}
              </div>
              {metrics ? (
                <StackedBar
                  height={12}
                  legend
                  parts={[
                    { label: 'Positivo', value: metrics.sentiment.positive, tone: 'green' },
                    { label: 'Neutro', value: metrics.sentiment.neutral, tone: 'neutral' },
                    { label: 'Negativo', value: metrics.sentiment.negative, tone: 'red' },
                  ]}
                />
              ) : (
                <>
                  <div className="h-3 rounded-full bg-surface-3 animate-pulse" />
                  <p className="mt-2 text-[11.5px] text-creme-faint">aguardando as primeiras respostas…</p>
                </>
              )}
            </div>
            <LiveStat
              label="Comprariam"
              value={metrics ? fmtPct(metrics.t2bPct) : '—'}
              sub="com certeza + provavelmente"
              tone="text-brand-bright"
            />
            <LiveStat
              label="NPS parcial"
              value={metrics?.nps == null ? '—' : `${metrics.nps > 0 ? '+' : metrics.nps < 0 ? '−' : ''}${Math.abs(Math.round(metrics.nps))}`}
              sub="promotores − detratores"
              tone={metrics?.nps == null ? 'text-creme' : metrics.nps >= 0 ? 'text-semantic-green' : 'text-semantic-red'}
            />
            <LiveStat
              label="Objeção bloqueante"
              value={metrics ? fmtPct(metrics.blPct) : '—'}
              sub="não comprariam de jeito nenhum"
              tone={metrics?.blPct != null && metrics.blPct >= 30 ? 'text-semantic-red' : 'text-semantic-amber'}
            />
          </div>
        </div>
      </section>

      {phase === 'error' && (
        <Banner tone="red" icon={<TriangleAlert size={16} />} title={failedCount > 0 ? `${failedCount} persona${failedCount > 1 ? 's' : ''} não respondeu${failedCount > 1 ? 'ram' : ''}` : 'A síntese do veredito falhou'} onResume={onResume} onDiscard={onDiscard}>
          {error && <p className="text-[12px] text-creme-mute">{error}</p>}
          <p className="text-[11.5px] text-creme-faint mt-0.5">
            As {done} que já responderam estão salvas. Retomar gera só {failedCount > 0 ? 'as que faltam' : 'a síntese'}.
          </p>
        </Banner>
      )}
      {phase === 'canceled' && (
        <Banner tone="amber" icon={<CircleStop size={16} />} title="Você cancelou a simulação" onResume={onResume}>
          <p className="text-[12px] text-creme-mute">
            {done} de {total} personas foram salvas. Retomar continua do ponto em que parou, com as mesmas pessoas.
          </p>
        </Banner>
      )}

      <section className="card p-5">
        <header className="mb-3.5 flex items-center gap-2">
          <h3 className="text-[13px] font-bold text-creme">Chegando agora</h3>
          <span className="text-[11px] font-mono text-creme-faint tabular-nums">
            {personas.length > MURAL_SIZE ? `últimas ${MURAL_SIZE} de ${personas.length}` : personas.length || ''}
          </span>
        </header>
        {recent.length > 0 ? (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {recent.map((p, i) => <ArrivalCard key={p.id} persona={p} delayMs={Math.min(i, 9) * 45} />)}
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="rounded-xl border border-default bg-surface-1 p-3.5 min-h-[124px] animate-pulse" style={{ animationDelay: `${i * 120}ms` }}>
                <div className="flex items-center gap-2.5">
                  <div className="w-[34px] h-[34px] rounded-full bg-surface-3" />
                  <div className="flex-1 space-y-1.5">
                    <div className="h-2.5 w-2/5 rounded bg-surface-3" />
                    <div className="h-2 w-3/5 rounded bg-surface-3" />
                  </div>
                </div>
                <div className="mt-3.5 space-y-1.5">
                  <div className="h-2 rounded bg-surface-3" />
                  <div className="h-2 w-4/5 rounded bg-surface-3" />
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <p className="flex items-center justify-center gap-1.5 text-[11px] text-creme-faint">
        <Info size={12} /> Personas sintéticas geradas por IA: servem pra achar ângulos, não pra decidir sozinho.
      </p>
    </div>
  );
}

function Step({ n, label, sub, state }: { n: number; label: string; sub?: string; state: StepState }) {
  return (
    <li
      className={clsx(
        'flex items-center gap-2.5 rounded-xl border px-3 py-2.5 transition-colors duration-300',
        state === 'active' ? 'border-brand/40 bg-brand/[0.07]'
          : state === 'error' ? 'border-semantic-red/30 bg-semantic-red/[0.05]'
          : state === 'paused' ? 'border-semantic-amber/30 bg-semantic-amber/[0.05]'
          : 'border-default bg-surface-0/30',
      )}
    >
      <span
        className={clsx(
          'w-6 h-6 rounded-full flex items-center justify-center shrink-0 text-[11px] font-bold border',
          state === 'done' ? 'bg-brand/15 border-brand/40 text-brand-bright'
            : state === 'active' ? 'border-brand/50 text-brand-bright'
            : state === 'error' ? 'bg-semantic-red/15 border-semantic-red/40 text-semantic-red'
            : state === 'paused' ? 'bg-semantic-amber/15 border-semantic-amber/40 text-semantic-amber'
            : 'bg-surface-3 border-default text-creme-faint',
        )}
      >
        {state === 'done' ? <Check size={12} strokeWidth={3} />
          : state === 'active' ? <Loader2 size={13} className="animate-spin" />
          : state === 'error' ? <X size={12} strokeWidth={3} />
          : state === 'paused' ? <CircleStop size={12} />
          : n}
      </span>
      <span className="min-w-0">
        <span className={clsx('block text-[12px] font-semibold truncate', state === 'pending' ? 'text-creme-faint' : 'text-creme')}>{label}</span>
        {sub && <span className="block text-[10.5px] font-mono text-creme-faint tabular-nums">{sub}</span>}
      </span>
    </li>
  );
}

function LiveStat({ label, value, sub, tone }: { label: string; value: string; sub: string; tone: string }) {
  return (
    <div className="rounded-xl border border-default bg-surface-0/40 px-3.5 py-3 min-w-0">
      <p className="text-[10.5px] uppercase tracking-wider font-bold text-creme-faint truncate">{label}</p>
      <p className={clsx('mt-1.5 text-[24px] font-bold leading-none tabular-nums transition-colors', tone)}>{value}</p>
      <p className="mt-1.5 text-[11px] text-creme-faint truncate">{sub}</p>
    </div>
  );
}

function Banner({ tone, icon, title, onResume, onDiscard, children }: {
  tone: 'red' | 'amber';
  icon: ReactNode;
  title: string;
  onResume: () => void;
  onDiscard?: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className={clsx(
        'flex flex-col gap-3 rounded-xl border p-4 md:flex-row md:items-center animate-toast-in',
        tone === 'red' ? 'border-semantic-red/30 bg-semantic-red/[0.06]' : 'border-semantic-amber/30 bg-semantic-amber/[0.06]',
      )}
    >
      <span className={clsx('shrink-0', tone === 'red' ? 'text-semantic-red' : 'text-semantic-amber')}>{icon}</span>
      <div className="min-w-0 flex-1">
        <p className={clsx('text-[13px] font-semibold', tone === 'red' ? 'text-semantic-red' : 'text-semantic-amber')}>{title}</p>
        {children}
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {onDiscard && (
          <button type="button" onClick={onDiscard} className="btn btn-ghost" title="Marca como cancelada. Dá pra retomar depois.">
            <X size={13} /> Descartar
          </button>
        )}
        <button type="button" onClick={onResume} className="btn btn-accent">
          <RotateCcw size={13} /> Retomar
        </button>
      </div>
    </div>
  );
}

function ArrivalCard({ persona: p, delayMs }: { persona: SimulationPersona; delayMs: number }) {
  const place = p.city && p.uf ? `${p.city}/${p.uf}` : p.uf;
  const meta = [p.occupation, place].filter(Boolean).join(' · ');
  return (
    <article
      className="rounded-xl border border-default bg-surface-1 p-3.5 min-h-[124px] shadow-card animate-toast-in"
      style={{ animationDelay: `${delayMs}ms`, animationFillMode: 'both' }}
    >
      <div className="flex items-center gap-2.5">
        <PersonaAvatar name={p.name} size={34} />
        <div className="min-w-0 flex-1">
          <p className="text-[12.5px] font-bold text-creme truncate">
            {p.name}{p.age != null && <span className="font-normal text-creme-mute">, {p.age}</span>}
          </p>
          {meta && <p className="text-[11px] text-creme-faint truncate">{meta}</p>}
        </div>
        <span className={clsx('shrink-0 text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded-full border', STANCE_CHIP[p.stance])}>
          {STANCE_LABEL[p.stance]}
        </span>
      </div>
      {p.reactionText && (
        <p className="mt-2.5 text-[12.5px] leading-relaxed text-creme-mute line-clamp-3">“{p.reactionText}”</p>
      )}
    </article>
  );
}
