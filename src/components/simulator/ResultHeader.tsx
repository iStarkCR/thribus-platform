import type { ReactNode } from 'react';
import { clsx } from 'clsx';
import { CalendarDays, Clock, Coins, FileText, GitBranch, Info, Users } from 'lucide-react';
import type { SimulationResult } from '@/services/ideaSimulator';
import type { SimStatus, SimulationMetrics } from '@/lib/ideaSimModel';
import { fmtBRL, fmtPct, fmtSigned } from '@/lib/ideaSimMetrics';
import {
  KpiCard, MeterBar, RecommendationBadge, ScoreRing, StackedBar,
  fmtMoney, fmtNoise, priceUnitSuffix, recommendationTone, type ChartTone,
} from '@/components/simulator/charts';

const STATUS_CHIP: Partial<Record<SimStatus, { label: string; cls: string }>> = {
  draft: { label: 'rascunho', cls: 'chip-muted' },
  pending: { label: 'pendente', cls: 'chip-muted' },
  running: { label: 'rodando', cls: 'chip-blue' },
  synthesizing: { label: 'sintetizando', cls: 'chip-blue' },
  error: { label: 'interrompida', cls: 'chip-red' },
  canceled: { label: 'cancelada', cls: 'chip-amber' },
};

const SCORE_HINT = 'Score de viabilidade (0–100), calculado pelo código, não pela IA: 50% intenção de compra (T2B) + 30% aceitam o preço da ficha + 20% sem objeção bloqueante. Sem preço na ficha, os pesos são redistribuídos. ≥ 60 seguir · 45–59 ajustar · 30–44 pivotar · < 30 abandonar.';

function fmtUsd(v: number): string {
  return `US$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: v > 0 && v < 1 ? 3 : 2 })}`;
}

function fmtDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' })} · ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
}

function firstLine(text: string): string {
  const line = text.trim().split('\n')[0] ?? '';
  return line.length > 90 ? `${line.slice(0, 88).trimEnd()}…` : line;
}

function MetaChip({ icon, children, className }: { icon: ReactNode; children: ReactNode; className?: string }) {
  return (
    <span className={clsx(
      'inline-flex items-center gap-1.5 rounded-full border border-default bg-surface-2/70 px-2.5 py-1 text-[11.5px] font-medium tabular-nums text-creme-dim',
      '[&>svg]:h-3 [&>svg]:w-3 [&>svg]:shrink-0 [&>svg]:text-creme-faint',
      className,
    )}>
      {icon}
      {children}
    </span>
  );
}

export function ResultHeader({ sim, metrics, elapsedLabel, actions }: {
  sim: SimulationResult;
  metrics: SimulationMetrics;
  elapsedLabel?: string;
  actions: ReactNode;
}) {
  const m = metrics;
  const title = sim.title?.trim() || sim.brief?.title?.trim() || firstLine(sim.ideaText) || 'Simulação sem título';
  const oneLiner = sim.brief?.one_liner?.trim() || (sim.ideaText.trim() !== title ? sim.ideaText.trim() : '');
  const target = sim.personaTarget ?? sim.panel?.slots.length ?? null;
  const partial = target != null && m.n < target;
  const status = sim.status !== 'done' ? STATUS_CHIP[sim.status] : undefined;
  const fileCount = sim.materials?.length ?? 0;
  const created = fmtDate(sim.createdAt);
  const rec = m.recommendation ?? sim.summary?.recommendation ?? null;
  const unit = priceUnitSuffix(sim.brief);
  const noise = fmtNoise(m.noisePp);

  const npsTotal = m.npsDist ? m.npsDist.promoters + m.npsDist.passives + m.npsDist.detractors : 0;
  const npsPct = (v: number) => (npsTotal ? Math.round((v / npsTotal) * 100) : 0);
  const npsTone: ChartTone = m.nps == null ? 'neutral' : m.nps >= 30 ? 'green' : m.nps >= 0 ? 'amber' : 'red';

  const wtpMedian = m.wtp?.median ?? null;
  const wtpTone: ChartTone = wtpMedian == null || m.priceBrl == null
    ? 'neutral'
    : wtpMedian >= m.priceBrl ? 'green' : wtpMedian >= m.priceBrl * 0.7 ? 'amber' : 'red';

  return (
    <div className="space-y-3">
      <div className="card flex flex-col gap-4 p-4 md:flex-row md:items-start md:p-5">
        <div className="min-w-0 flex-1">
          {created && (
            <div className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-creme-faint">
              <CalendarDays size={11} /> {created}
            </div>
          )}
          <h2 className="mt-1 text-[20px] font-bold leading-tight text-creme md:text-[22px]">{title}</h2>
          {oneLiner && <p className="mt-1.5 max-w-4xl text-[13px] leading-relaxed text-creme-mute line-clamp-2">{oneLiner}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <MetaChip icon={<Users />} className={partial ? 'border-semantic-amber/30 text-semantic-amber' : undefined}>
              {partial ? `${m.n} de ${target} personas` : `${m.n} personas`}
            </MetaChip>
            <MetaChip icon={<GitBranch />}>v{sim.version}</MetaChip>
            {elapsedLabel && <MetaChip icon={<Clock />}>{elapsedLabel}</MetaChip>}
            <MetaChip icon={<Coins />}>{fmtUsd(sim.costUsd)}</MetaChip>
            {fileCount > 0 && <MetaChip icon={<FileText />}>{fileCount === 1 ? '1 arquivo' : `${fileCount} arquivos`}</MetaChip>}
            {status && <span className={clsx('chip', status.cls)}>{status.label}</span>}
            {m.legacy && <span className="chip chip-muted">legado</span>}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2 md:justify-end">{actions}</div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard
          label="Score"
          tone={recommendationTone(rec)}
          hint={SCORE_HINT}
          value={
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <ScoreRing score={m.score} recommendation={rec} size={54} />
              <div className="min-w-0 space-y-1">
                {rec ? <RecommendationBadge value={rec} /> : <span className="block text-[12px] font-semibold tracking-normal text-creme-faint">sem score</span>}
                <span className="block text-[11px] font-medium tracking-normal text-creme-faint">
                  {m.score != null ? 'de 100 pontos' : 'simulação legado'}
                </span>
              </div>
            </div>
          }
        />
        <KpiCard
          label="Positivo"
          tone="green"
          hint={`Atitude ≥ 1: amou ou ficou curioso. Margem de ${noise} (95%) com ${m.n} personas.`}
          value={fmtPct(m.sentiment.positivePct)}
          sub={`${m.sentiment.positive} de ${m.n} · amou ou curioso`}
        >
          <MeterBar pct={m.sentiment.positivePct} tone="green" height={4} />
        </KpiCard>
        <KpiCard
          label="Negativo"
          tone="red"
          hint={`Atitude ≤ −1: cético ou odiou. Margem de ${noise} (95%).`}
          value={fmtPct(m.sentiment.negativePct)}
          sub={`${m.sentiment.negative} de ${m.n} · cético ou odiou`}
        >
          <MeterBar pct={m.sentiment.negativePct} tone="red" height={4} />
        </KpiCard>
        <KpiCard
          label="Comprariam"
          tone={m.t2bPct == null ? 'neutral' : 'brand'}
          hint="Top-2-box: % que respondeu “com certeza compraria” ou “provavelmente compraria” numa escala de 5 pontos. Intenção declarada superestima a compra real; use pra comparar versões e segmentos."
          value={fmtPct(m.t2bPct)}
          sub={m.t2bPct == null ? 'não coletado (legado)' : 'com certeza + provavelmente'}
        >
          {m.t2bPct != null && <MeterBar pct={m.t2bPct} tone="brand" height={4} />}
        </KpiCard>
        <KpiCard
          label="NPS"
          tone={npsTone}
          hint="“De 0 a 10, quanto recomendaria?” NPS = % promotores (9–10) − % detratores (0–6), de −100 a +100. O ± é o ruído das proporções neste n."
          value={
            <span className="flex flex-wrap items-baseline gap-x-1.5">
              {fmtSigned(m.nps)}
              {m.nps != null && <span className="text-[12px] font-medium tracking-normal text-creme-faint">{fmtNoise(m.noisePp, '')}</span>}
            </span>
          }
          sub={m.npsDist ? `${npsPct(m.npsDist.promoters)}% promotores · ${npsPct(m.npsDist.detractors)}% detratores` : 'não coletado (legado)'}
        >
          {m.npsDist && npsTotal > 0 && (
            <StackedBar
              height={4}
              parts={[
                { label: 'Detratores', value: m.npsDist.detractors, tone: 'red' },
                { label: 'Neutros', value: m.npsDist.passives, tone: 'amber' },
                { label: 'Promotores', value: m.npsDist.promoters, tone: 'green' },
              ]}
            />
          )}
        </KpiCard>
        <KpiCard
          label="Pagariam"
          tone={wtpTone}
          hint="Mediana do quanto cada persona disse que pagaria, entre quem pagaria algo. “Pagam o preço” = % do painel com disposição ≥ preço da ficha (quem não pagaria nada conta como R$ 0)."
          value={
            <span className="flex flex-wrap items-baseline gap-x-0.5">
              {fmtMoney(wtpMedian)}
              {wtpMedian != null && unit && <span className="text-[12px] font-medium tracking-normal text-creme-faint">{unit}</span>}
            </span>
          }
          sub={
            m.wtp == null
              ? (m.legacy ? 'não coletado (legado)' : 'ninguém pagaria')
              : m.priceBrl != null
                ? `ficha ${fmtBRL(m.priceBrl)}${unit} · ${fmtPct(m.pfPct)} pagam`
                : 'mediana · ficha sem preço'
          }
        >
          {m.pfPct != null && <MeterBar pct={m.pfPct} tone="gold" height={4} />}
        </KpiCard>
      </div>

      <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-creme-faint">
        <Info size={11} className="mt-[3px] shrink-0" />
        Personas sintéticas geradas por IA sobre um painel sorteado. Servem pra achar ângulos e riscos, não pra decidir sozinho.
      </p>
    </div>
  );
}
