import type { ReactNode } from 'react';
import { clsx } from 'clsx';
import {
  Activity, AlertTriangle, CheckCircle2, CircleDashed, FileText, FlaskConical, Gauge, Lightbulb,
  PencilLine, Quote, ShieldAlert, Sparkles, Tag, Target, ThumbsDown, ThumbsUp, TrendingDown, TrendingUp,
  UserCheck, Users, XCircle,
} from 'lucide-react';
import type { SimulationResult } from '@/services/ideaSimulator';
import {
  RECOMMENDATION_LABEL, STANCE_LABEL,
  type MaterialCoverage, type MaterialRef, type MaterialReview, type NextStep, type Recommendation, type SegmentCut,
  type SimulationMetrics, type SimulationPersona,
} from '@/lib/ideaSimModel';
import { attitudeOf, fmtPct } from '@/lib/ideaSimMetrics';
import {
  HBars, InfoHint, MeterBar, PersonaAvatar, RecommendationBadge, ScoreRing, SectionCard, StackedBar,
  fmtNoise, recommendationTone, toneClasses, type ChartTone,
} from '@/components/simulator/charts';

const STANCE_TONE: Record<string, ChartTone> = { loves: 'green', curious: 'brand', neutral: 'muted', skeptical: 'amber', hates: 'red' };

const BANDS: { rec: Recommendation; range: string }[] = [
  { rec: 'seguir', range: '60–100' },
  { rec: 'ajustar', range: '45–59' },
  { rec: 'pivotar', range: '30–44' },
  { rec: 'abandonar', range: '0–29' },
];

const COLS = ['', 'md:grid-cols-1', 'md:grid-cols-2', 'md:grid-cols-3'];

const fmtPts = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 1 });

export function OverviewTab({ sim, metrics }: { sim: SimulationResult; metrics: SimulationMetrics }) {
  const s = sim.summary;
  const rec = metrics.recommendation ?? s?.recommendation ?? null;
  const hasScore = metrics.score != null && metrics.scoreParts != null;
  const coverage = s?.material_coverage ?? [];
  const materials = sim.materials ?? [];
  const showMaterial = materials.length > 0 || sim.materialReview != null || coverage.length > 0;
  const showSignals = metrics.bestSegment != null || metrics.skepticConversionPct != null || metrics.blPct != null;
  const segmentRows = metrics.bySegment.slice(0, 6);

  const insights: ReactNode[] = [];
  if (s?.new_angles?.length) {
    insights.push(
      <SectionCard key="angles" title="Ângulos novos" icon={<Lightbulb />} hint="Usos, públicos ou posicionamentos que apareceram nas reações e não estavam na ficha.">
        <PointList items={s.new_angles} tone="brand" />
      </SectionCard>,
    );
  }
  if (s?.risks?.length) {
    insights.push(
      <SectionCard key="risks" title="Riscos" icon={<ShieldAlert />} iconTone="amber">
        <PointList items={s.risks} tone="amber" />
      </SectionCard>,
    );
  }
  if (s?.ideal_customer || s?.pricing_insight) {
    insights.push(
      <SectionCard key="fit" title="Cliente ideal e preço" icon={<Target />} iconTone="gold">
        <div className="space-y-4">
          {s.ideal_customer && (
            <div>
              <div className="mb-1.5 flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-creme-faint">
                <UserCheck size={11} /> Quem mais compra
              </div>
              <p className="text-[12.5px] leading-relaxed text-creme-mute">{s.ideal_customer}</p>
            </div>
          )}
          {s.pricing_insight && (
            <div className={clsx(s.ideal_customer && 'border-t border-default pt-3.5')}>
              <div className="mb-1.5 flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-creme-faint">
                <Tag size={11} /> Leitura de preço
              </div>
              <p className="text-[12.5px] leading-relaxed text-creme-mute">{s.pricing_insight}</p>
            </div>
          )}
        </div>
      </SectionCard>,
    );
  }

  return (
    <div className="space-y-3">
      <div className="grid gap-3 md:grid-cols-3">
        <VerdictCard sim={sim} metrics={metrics} rec={rec} className={hasScore ? 'md:col-span-2' : 'md:col-span-3'} />
        {hasScore && <ScoreBreakdown metrics={metrics} rec={rec} />}
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <SectionCard
          className={showSignals ? 'md:col-span-2' : 'md:col-span-3'}
          title="Sentimento do painel"
          icon={<Users />}
          hint="Positivo = atitude ≥ 1 (amou ou curioso). Negativo = atitude ≤ −1 (cético ou odiou). Neutro = atitude 0."
          right={<span className="font-mono text-[11px] text-creme-faint">n = {metrics.n} · {fmtNoise(metrics.noisePp)}</span>}
        >
          <StackedBar
            height={30}
            legend
            parts={[
              { label: 'Positivo', value: metrics.sentiment.positive, tone: 'green' },
              { label: 'Neutro', value: metrics.sentiment.neutral, tone: 'muted' },
              { label: 'Negativo', value: metrics.sentiment.negative, tone: 'red' },
            ]}
            format={(p, pct) => (
              <>
                {fmtPct(pct)} <span className="font-normal text-creme-faint">({p.value})</span>
              </>
            )}
          />
          <div className="mt-4 grid grid-cols-5 gap-2">
            {metrics.stance.map((d) => (
              <div key={d.key} className="min-w-0 rounded-xl border border-default bg-creme/[0.02] px-2.5 py-2" title={`${d.label}: ${d.count}`}>
                <div className="truncate text-[10px] font-bold uppercase tracking-wider text-creme-faint">{d.label}</div>
                <div className={clsx('mt-0.5 text-[17px] font-bold leading-tight tabular-nums', toneClasses(STANCE_TONE[d.key] ?? 'neutral').text)}>
                  {fmtPct(d.pct)}
                </div>
              </div>
            ))}
          </div>
          {segmentRows.length > 1 && (
            <div className="mt-4 border-t border-default pt-4">
              <div className="mb-2.5 flex items-center gap-2 text-[10.5px] font-bold uppercase tracking-wider text-creme-faint">
                Por segmento
                <span className="ml-auto font-mono font-normal normal-case tracking-normal">positivo / negativo</span>
              </div>
              <SegmentSentiment rows={segmentRows} />
            </div>
          )}
        </SectionCard>
        {showSignals && <SignalsCard metrics={metrics} />}
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <SectionCard
          title="Objeções"
          icon={<ThumbsDown />}
          iconTone="red"
          hint="Categoria da principal objeção de cada persona, em % do painel."
        >
          <ListWithBars items={metrics.objections} tone="red" points={s?.top_objections ?? []} pointsTitle="O que mais pesou" empty="Nenhuma objeção registrada." />
        </SectionCard>
        <SectionCard
          title="Elogios"
          icon={<ThumbsUp />}
          iconTone="green"
          hint="Categoria do principal elogio de cada persona, em % do painel."
        >
          <ListWithBars items={metrics.praises} tone="green" points={s?.top_praises ?? []} pointsTitle="O que mais atraiu" empty="Nenhum elogio registrado." />
        </SectionCard>
      </div>

      {insights.length > 0 && <div className={clsx('grid gap-3', COLS[insights.length])}>{insights}</div>}

      {(s?.next_steps?.length ?? 0) > 0 && <NextSteps steps={s?.next_steps ?? []} />}

      {showMaterial && <MaterialCard materials={materials} review={sim.materialReview} coverage={coverage} />}
    </div>
  );
}

function VerdictCard({ sim, metrics, rec, className }: { sim: SimulationResult; metrics: SimulationMetrics; rec: Recommendation | null; className?: string }) {
  const s = sim.summary;
  const t = toneClasses(recommendationTone(rec));
  const voices = panelVoices(sim.personas);
  return (
    <SectionCard className={clsx('flex flex-col', className)} title="Veredito" icon={<Sparkles />} right={rec ? <RecommendationBadge value={rec} /> : undefined}>
      {s ? (
        <>
          {s.headline && <p className="text-[18px] font-bold leading-snug tracking-tight text-creme md:text-[20px]">{s.headline}</p>}
          <p className={clsx('whitespace-pre-line text-[13.5px] leading-relaxed text-creme-mute', s.headline && 'mt-2.5')}>{s.verdict}</p>
          {rec && s.recommendation_reason && (
            <div className={clsx('mt-4 flex items-start gap-3 rounded-xl border px-3.5 py-3', t.soft, t.border)}>
              <Gauge size={15} className={clsx('mt-0.5 shrink-0', t.text)} />
              <p className="text-[12.5px] leading-relaxed text-creme-dim">
                <span className={clsx('font-bold', t.text)}>Por que {RECOMMENDATION_LABEL[rec].toLowerCase()}: </span>
                {s.recommendation_reason}
              </p>
            </div>
          )}
        </>
      ) : (
        <p className="text-[13px] leading-relaxed text-creme-faint">
          O veredito ainda não foi gerado. Os números abaixo já refletem as {metrics.n} personas que responderam.
        </p>
      )}
      {voices.length > 0 && (
        <div className="mt-auto pt-5">
          <div className="mb-2 flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-creme-faint">
            <Quote size={11} /> Vozes do painel
          </div>
          <div className={clsx('grid gap-2', voices.length > 1 && 'sm:grid-cols-2')}>
            {voices.map((v) => <VoiceTile key={v.persona.id} {...v} />)}
          </div>
        </div>
      )}
    </SectionCard>
  );
}

const INTENT_RANK: Record<string, number> = { certeza_sim: 4, provavel_sim: 3, talvez: 2, provavel_nao: 1, certeza_nao: 0 };

/** Reação mais forte de cada lado: dá rosto ao número sem escolher a dedo. */
function panelVoices(personas: SimulationPersona[]): { persona: SimulationPersona; tone: ChartTone }[] {
  const withQuote = personas.filter((p) => p.reactionText?.trim());
  const strength = (p: SimulationPersona) => attitudeOf(p) * 100 + (p.intent ? INTENT_RANK[p.intent] ?? 2 : 2) * 10 + (p.nps ?? 5);
  const order = (a: SimulationPersona, b: SimulationPersona) => strength(b) - strength(a) || (a.slotNo ?? 0) - (b.slotNo ?? 0);
  const fans = withQuote.filter((p) => attitudeOf(p) >= 1).sort(order);
  const critics = withQuote.filter((p) => attitudeOf(p) <= -1).sort((a, b) => strength(a) - strength(b) || (a.slotNo ?? 0) - (b.slotNo ?? 0));
  const out: { persona: SimulationPersona; tone: ChartTone }[] = [];
  if (fans.length) out.push({ persona: fans[0], tone: 'green' });
  if (critics.length) out.push({ persona: critics[0], tone: 'red' });
  return out;
}

function VoiceTile({ persona: p, tone }: { persona: SimulationPersona; tone: ChartTone }) {
  const t = toneClasses(tone);
  const place = p.city && p.uf ? `${p.city}/${p.uf}` : p.city || p.uf;
  const meta = [p.occupation, place].filter(Boolean).join(' · ');
  return (
    <figure className={clsx('flex min-w-0 flex-col rounded-xl border border-default border-l-2 bg-creme/[0.02] px-3.5 py-3', tone === 'green' ? 'border-l-semantic-green/70' : 'border-l-semantic-red/70')}>
      <blockquote className="line-clamp-3 text-[12.5px] leading-relaxed text-creme-dim">“{p.reactionText?.trim()}”</blockquote>
      <figcaption className="mt-auto flex min-w-0 items-center gap-2 pt-2.5">
        <PersonaAvatar name={p.name} size={24} />
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-[12px] font-semibold text-creme">{p.name}{p.age != null && <span className="font-normal text-creme-mute">, {p.age}</span>}</div>
          {meta && <div className="truncate text-[10.5px] text-creme-faint" title={meta}>{meta}</div>}
        </div>
        <span className={clsx('shrink-0 rounded-full px-1.5 py-px text-[9.5px] font-bold uppercase tracking-wider', t.soft, t.text)}>{STANCE_LABEL[p.stance]}</span>
      </figcaption>
    </figure>
  );
}

function SegmentSentiment({ rows }: { rows: SegmentCut[] }) {
  return (
    <div className="space-y-2.5">
      {rows.map((r) => {
        const neutral = Math.max(0, Math.round((100 - r.positivePct - r.negativePct) * 10) / 10);
        return (
          <div key={r.key} className="grid grid-cols-[minmax(90px,30%)_minmax(0,1fr)_auto] items-center gap-3">
            <span className="truncate text-[12px] text-creme-dim" title={`${r.label} · n = ${r.n}`}>{r.label}</span>
            <StackedBar
              height={8}
              parts={[
                { label: 'Positivo', value: r.positivePct, tone: 'green' },
                { label: 'Neutro', value: neutral, tone: 'muted' },
                { label: 'Negativo', value: r.negativePct, tone: 'red' },
              ]}
            />
            <span className="w-[86px] text-right font-mono text-[11px] tabular-nums">
              <span className="text-semantic-green">{fmtPct(r.positivePct)}</span>
              <span className="text-creme-faint"> / </span>
              <span className="text-semantic-red">{fmtPct(r.negativePct)}</span>
            </span>
          </div>
        );
      })}
    </div>
  );
}

function ScoreBreakdown({ metrics, rec }: { metrics: SimulationMetrics; rec: Recommendation | null }) {
  const p = metrics.scoreParts;
  if (!p) return null;
  const withPrice = p.pf != null;
  const parts: { label: string; value: number; weight: number; tone: ChartTone }[] = [
    { label: 'Comprariam (T2B)', value: p.t2b, weight: withPrice ? 0.5 : 0.5 / 0.7, tone: 'brand' },
    ...(p.pf != null ? [{ label: 'Aceitam o preço da ficha', value: p.pf, weight: 0.3, tone: 'gold' as ChartTone }] : []),
    { label: 'Sem objeção bloqueante', value: p.noBlock, weight: withPrice ? 0.2 : 0.2 / 0.7, tone: 'green' },
  ];
  return (
    <SectionCard
      title="Composição do score"
      icon={<Gauge />}
      hint="O score sai das respostas, pelo código. A IA não escolhe o número nem a recomendação."
    >
      <div className="flex flex-wrap items-center justify-center gap-4">
        <ScoreRing score={metrics.score} recommendation={rec} size={104} />
        <div className="min-w-[136px] flex-1 space-y-1">
          {BANDS.map((b) => {
            const active = b.rec === rec;
            return (
              <div key={b.rec} className={clsx('flex items-center gap-2 rounded-md px-2 py-1 text-[11.5px]', active && toneClasses(recommendationTone(b.rec)).soft)}>
                <span className={clsx('h-1.5 w-1.5 shrink-0 rounded-full', toneClasses(recommendationTone(b.rec)).bar, !active && 'opacity-50')} />
                <span className={active ? clsx('font-bold', toneClasses(recommendationTone(b.rec)).text) : 'text-creme-faint'}>{RECOMMENDATION_LABEL[b.rec]}</span>
                <span className={clsx('ml-auto whitespace-nowrap font-mono tabular-nums', active ? 'text-creme-dim' : 'text-creme-faint')}>{b.range}</span>
              </div>
            );
          })}
        </div>
      </div>
      <div className="mt-4 space-y-3 border-t border-default pt-4">
        {parts.map((part) => (
          <div key={part.label}>
            <div className="flex items-baseline justify-between gap-2 text-[12px]">
              <span className="truncate text-creme-dim">{part.label}</span>
              <span className="shrink-0 font-mono font-semibold tabular-nums text-creme">{fmtPct(part.value)}</span>
            </div>
            <MeterBar pct={part.value} tone={part.tone} height={6} className="mt-1.5" />
            <div className="mt-1 flex justify-between font-mono text-[10.5px] text-creme-faint">
              <span>peso {Math.round(part.weight * 100)}%</span>
              <span>+{fmtPts(part.value * part.weight)} pts</span>
            </div>
          </div>
        ))}
        {!withPrice && <p className="text-[11px] text-creme-faint">Ficha sem preço: os pesos de intenção e bloqueio foram redistribuídos.</p>}
      </div>
    </SectionCard>
  );
}

function SignalsCard({ metrics }: { metrics: SimulationMetrics }) {
  const { bestSegment: best, worstSegment: worst } = metrics;
  const metricOf = (c: NonNullable<typeof best>) => (metrics.legacy ? c.positivePct : c.t2bPct ?? c.positivePct);
  const metricLabel = metrics.legacy ? 'positivos' : 'comprariam';
  return (
    <SectionCard title="Onde está o sinal" icon={<Activity />} hint="Segmentos comparados só entre cortes com pelo menos 5 pessoas (ou 5% do painel).">
      <div className="divide-y divide-default">
        {best && (
          <SignalRow icon={<TrendingUp />} tone="green" label="Melhor segmento" value={best.label} metric={fmtPct(metricOf(best))} detail={`${metricLabel} · n = ${best.n}`} />
        )}
        {worst && (
          <SignalRow icon={<TrendingDown />} tone="red" label="Pior segmento" value={worst.label} metric={fmtPct(metricOf(worst))} detail={`${metricLabel} · n = ${worst.n}`} />
        )}
        {metrics.skepticConversionPct != null && (
          <SignalRow
            icon={<UserCheck />}
            tone="brand"
            label="Céticos convertidos"
            value="Chegaram desconfiados e saíram positivos"
            metric={fmtPct(metrics.skepticConversionPct)}
          />
        )}
        {metrics.blPct != null && (
          <SignalRow
            icon={<ShieldAlert />}
            tone="amber"
            label="Objeção bloqueante"
            value="Não comprariam de jeito nenhum"
            metric={fmtPct(metrics.blPct)}
          />
        )}
      </div>
    </SectionCard>
  );
}

function SignalRow({ icon, tone, label, value, metric, detail }: { icon: ReactNode; tone: ChartTone; label: string; value: string; metric: string; detail?: string }) {
  const t = toneClasses(tone);
  return (
    <div className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0">
      <span className={clsx('mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg [&>svg]:h-3.5 [&>svg]:w-3.5', t.soft, t.text)}>{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="text-[10px] font-bold uppercase tracking-wider text-creme-faint">{label}</div>
        <div className="mt-0.5 flex items-baseline justify-between gap-2">
          <span className="truncate text-[12.5px] font-semibold text-creme" title={value}>{value}</span>
          <span className={clsx('shrink-0 font-mono text-[13px] font-bold tabular-nums', t.text)}>{metric}</span>
        </div>
        {detail && <div className="text-[11px] text-creme-faint">{detail}</div>}
      </div>
    </div>
  );
}

function ListWithBars({ items, tone, points, pointsTitle, empty }: {
  items: SimulationMetrics['objections'];
  tone: ChartTone;
  points: string[];
  pointsTitle: string;
  empty: string;
}) {
  if (!items.length && !points.length) return <p className="text-[12px] text-creme-faint">{empty}</p>;
  return (
    <>
      {items.length > 0 && <HBars items={items} tone={tone} limit={6} />}
      {points.length > 0 && (
        <div className={clsx(items.length > 0 && 'mt-4 border-t border-default pt-3.5')}>
          <div className="mb-2.5 text-[10.5px] font-bold uppercase tracking-wider text-creme-faint">{pointsTitle}</div>
          <PointList items={points} tone={tone} />
        </div>
      )}
    </>
  );
}

function PointList({ items, tone }: { items: string[]; tone: ChartTone }) {
  const t = toneClasses(tone);
  return (
    <ol className="space-y-2.5">
      {items.map((it, i) => (
        <li key={i} className="flex gap-2.5 text-[12.5px] leading-relaxed text-creme-mute">
          <span className={clsx('mt-[2px] flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full text-[10px] font-bold tabular-nums', t.soft, t.text)}>
            {i + 1}
          </span>
          <span className="min-w-0">{it}</span>
        </li>
      ))}
    </ol>
  );
}

function NextSteps({ steps }: { steps: NextStep[] }) {
  return (
    <SectionCard
      title="Próximos passos"
      icon={<FlaskConical />}
      hint="Experimentos baratos pra validar com gente real o que o painel sintético sugeriu."
    >
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {steps.map((st, i) => (
          <div key={i} className="flex flex-col rounded-xl border border-default bg-creme/[0.02] p-3.5">
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand/15 text-[11px] font-bold tabular-nums text-brand-bright">{i + 1}</span>
              <span className="text-[10px] font-bold uppercase tracking-wider text-creme-faint">Experimento</span>
            </div>
            <p className="mt-2 text-[13px] font-semibold leading-snug text-creme">{st.experiment}</p>
            {st.metric && (
              <div className="mt-2.5 flex items-start gap-1.5 rounded-lg bg-brand/[0.06] px-2.5 py-1.5 text-[12px] leading-snug text-creme-dim">
                <Gauge size={12} className="mt-[3px] shrink-0 text-brand-bright" />
                <span><span className="text-creme-faint">Métrica: </span>{st.metric}</span>
              </div>
            )}
            {st.why && <p className="mt-2 text-[11.5px] leading-relaxed text-creme-faint">{st.why}</p>}
          </div>
        ))}
      </div>
    </SectionCard>
  );
}

// ─── Material ──────────────────────────────────────────────────────────────

const FILE_STATUS: Record<MaterialRef['status'], { label: string; cls: string } | null> = {
  ok: null,
  scanned: { label: 'escaneado', cls: 'bg-semantic-amber/10 text-semantic-amber' },
  truncated: { label: 'cortado', cls: 'bg-semantic-amber/10 text-semantic-amber' },
  error: { label: 'erro', cls: 'bg-semantic-red/10 text-semantic-red' },
};

const COVERAGE_META: Record<MaterialCoverage['covered'], { label: string; cls: string; Icon: typeof CheckCircle2 }> = {
  sim: { label: 'Responde', cls: 'bg-semantic-green/10 text-semantic-green border-semantic-green/30', Icon: CheckCircle2 },
  parcial: { label: 'Parcial', cls: 'bg-semantic-amber/10 text-semantic-amber border-semantic-amber/30', Icon: CircleDashed },
  nao: { label: 'Não responde', cls: 'bg-semantic-red/10 text-semantic-red border-semantic-red/30', Icon: XCircle },
};

function fmtSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function fmtChars(n: number): string {
  return n >= 1000 ? `${(n / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil caracteres` : `${n} caracteres`;
}

function MaterialCard({ materials, review, coverage }: { materials: MaterialRef[]; review: MaterialReview | null; coverage: MaterialCoverage[] }) {
  const rows = coverage.slice().sort((a, b) => b.share_pct - a.share_pct);
  const pill = 'rounded-full px-1.5 py-px text-[9.5px] font-bold uppercase tracking-wider';
  return (
    <SectionCard
      title="Material"
      icon={<FileText />}
      iconTone="blue"
      hint="Arquivos marcados como Cliente são o que as personas “viram”. Os internos (playbook, roteiro) só foram revisados."
      right={materials.length > 0 ? <span className="font-mono text-[11px] text-creme-faint">{materials.length === 1 ? '1 arquivo' : `${materials.length} arquivos`}</span> : undefined}
    >
      {materials.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {materials.map((f, i) => {
            const st = FILE_STATUS[f.status];
            const meta = [f.pages ? `${f.pages} pág.` : null, f.chars ? fmtChars(f.chars) : null, f.size ? fmtSize(f.size) : null].filter(Boolean).join(' · ');
            return (
              <div key={`${f.name}-${i}`} className="flex min-w-0 max-w-full items-center gap-2.5 rounded-xl border border-default bg-surface-2/60 px-3 py-2">
                <FileText size={15} className="shrink-0 text-creme-faint" />
                <div className="min-w-0">
                  <div className="max-w-[280px] truncate text-[12.5px] font-semibold text-creme" title={f.name}>{f.name}</div>
                  {meta && <div className="font-mono text-[10.5px] text-creme-faint">{meta}</div>}
                </div>
                <span className={clsx(pill, f.audience === 'cliente' ? 'bg-brand/10 text-brand-bright' : 'bg-creme/[0.05] text-creme-mute')}>
                  {f.audience === 'cliente' ? 'Cliente' : 'Interno'}
                </span>
                {st && <span className={clsx(pill, st.cls)}>{st.label}</span>}
              </div>
            );
          })}
        </div>
      )}

      {review && (
        <div className={clsx('grid gap-3 md:grid-cols-3', materials.length > 0 && 'mt-4')}>
          <ReviewColumn title="Pontos fortes" items={review.strengths} tone="green" icon={<CheckCircle2 />} />
          <ReviewColumn title="Lacunas" items={review.gaps} tone="amber" icon={<AlertTriangle />} />
          <ReviewColumn title="Edições sugeridas" items={review.suggested_edits} tone="blue" icon={<PencilLine />} />
        </div>
      )}

      {rows.length > 0 && (
        <div className={clsx((materials.length > 0 || review) && 'mt-5')}>
          <div className="mb-2 flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-creme-faint">
            Objeções × material
            <InfoHint text="Para cada objeção que apareceu no painel: o material voltado ao cliente já responde a ela?" />
          </div>
          <div className="overflow-x-auto rounded-xl border border-default">
            <table className="w-full min-w-[680px] text-[12.5px]">
              <thead className="bg-surface-2/70 text-[10.5px] uppercase tracking-wider text-creme-faint">
                <tr>
                  <th className="px-3 py-2.5 text-left font-bold">Objeção</th>
                  <th className="w-[170px] px-3 py-2.5 text-left font-bold">Citada por</th>
                  <th className="px-3 py-2.5 text-left font-bold">Material</th>
                  <th className="min-w-[240px] px-3 py-2.5 text-left font-bold">Observação</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const c = COVERAGE_META[r.covered] ?? COVERAGE_META.nao;
                  return (
                    <tr key={`${r.objection}-${i}`} className="border-t border-default align-top transition-colors hover:bg-surface-hover/40">
                      <td className="px-3 py-2.5 font-semibold text-creme">{r.objection}</td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <MeterBar pct={r.share_pct} tone="red" height={5} className="flex-1" />
                          <span className="w-10 shrink-0 text-right font-mono tabular-nums text-creme">{fmtPct(r.share_pct)}</span>
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <span className={clsx('inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10.5px] font-bold', c.cls)}>
                          <c.Icon size={11} /> {c.label}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 leading-relaxed text-creme-mute">{r.note}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </SectionCard>
  );
}

function ReviewColumn({ title, items, tone, icon }: { title: string; items: string[]; tone: ChartTone; icon: ReactNode }) {
  const t = toneClasses(tone);
  return (
    <div className="rounded-xl border border-default bg-creme/[0.02] p-3.5">
      <div className={clsx('mb-2.5 flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider [&>svg]:h-3 [&>svg]:w-3', t.text)}>
        {icon}
        {title}
        <span className="ml-auto font-mono text-creme-faint">{items.length}</span>
      </div>
      {items.length ? (
        <ul className="space-y-2">
          {items.map((it, i) => (
            <li key={i} className="flex gap-2 text-[12px] leading-relaxed text-creme-mute">
              <span className={clsx('mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full', t.bar)} />
              <span className="min-w-0">{it}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[12px] text-creme-faint">—</p>
      )}
    </div>
  );
}
