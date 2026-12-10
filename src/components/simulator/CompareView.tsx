import { useMemo, type ReactNode } from 'react';
import { clsx } from 'clsx';
import {
  ArrowRight, FileDiff, GitCompare, Minus, ThumbsDown, ThumbsUp, TrendingDown, TrendingUp, UserCheck, X,
} from 'lucide-react';
import {
  HARSHNESS_LABEL, OBJECTION_LABEL, PRAISE_LABEL, PRICE_UNIT_LABEL,
  type Dist, type IdeaBrief, type MetricDelta, type MetricsComparison, type SimulationMetrics, type SimulationPersona,
} from '@/lib/ideaSimModel';
import { compareMetrics, computeMetrics, fmtBRL, fmtPct, fmtSigned } from '@/lib/ideaSimMetrics';
import type { SimulationResult } from '@/services/ideaSimulator';

interface CompareViewProps {
  a: SimulationResult;
  b: SimulationResult;
  onClose(): void;
}

type Trend = 'better' | 'worse' | 'flat' | 'none';

const AUDIENCE_LABEL: Record<string, string> = { b2c: 'B2C', b2b: 'B2B', misto: 'B2C + B2B' };

function metricsOf(sim: SimulationResult): SimulationMetrics {
  return computeMetrics(sim.personas, sim.brief, sim.panel?.config.segments);
}

// Mesmo slot_no só é a mesma pessoa se o painel foi sorteado igual (mesma semente e config).
function samePeople(a: SimulationResult, b: SimulationResult): { pa: SimulationPersona[]; pb: SimulationPersona[] } | null {
  const bySlot = new Map<number, SimulationPersona>();
  for (const p of a.personas) if (p.slotNo != null) bySlot.set(p.slotNo, p);
  const pa: SimulationPersona[] = [];
  const pb: SimulationPersona[] = [];
  for (const p of b.personas) {
    const prev = p.slotNo != null ? bySlot.get(p.slotNo) : undefined;
    if (prev && prev.name === p.name && prev.age === p.age) {
      pa.push(prev);
      pb.push(p);
    }
  }
  return pb.length ? { pa, pb } : null;
}

function versionLabel(sim: SimulationResult): string {
  return `v${sim.version}`;
}

function fmtValue(v: number | null, unit: MetricDelta['unit']): string {
  if (v == null) return '—';
  if (unit === 'pct') return fmtPct(v);
  if (unit === 'brl') return fmtBRL(v);
  if (unit === 'pts') return fmtSigned(Math.round(v));
  return String(Math.round(v));
}

function fmtDelta(d: number | null, unit: MetricDelta['unit']): string {
  if (d == null) return '—';
  if (unit === 'pct') return fmtSigned(d, 'pp');
  if (unit === 'brl') return `${d > 0 ? '+' : d < 0 ? '−' : ''}${fmtBRL(Math.abs(d))}`;
  return fmtSigned(d);
}

function trendOf(delta: number | null, higherIsBetter: boolean, withinNoise = false): Trend {
  if (delta == null) return 'none';
  if (delta === 0 || withinNoise) return 'flat';
  return delta > 0 === higherIsBetter ? 'better' : 'worse';
}

const TREND_CHIP: Record<Trend, string> = {
  better: 'chip-green',
  worse: 'chip-red',
  flat: 'chip-muted',
  none: 'chip-muted',
};

function TrendIcon({ delta }: { delta: number | null }) {
  if (!delta) return <Minus size={11} />;
  return delta > 0 ? <TrendingUp size={11} /> : <TrendingDown size={11} />;
}

// ─── O que mudou entre as versões ──────────────────────────────────────────

interface Change { label: string; before: string; after: string }

const BRIEF_FIELDS: { key: keyof IdeaBrief; label: string }[] = [
  { key: 'one_liner', label: 'Resumo' },
  { key: 'problem', label: 'Problema' },
  { key: 'solution', label: 'Solução' },
  { key: 'target_audience', label: 'Público' },
  { key: 'business_model', label: 'Modelo de negócio' },
  { key: 'differentials', label: 'Diferenciais' },
  { key: 'competitors', label: 'Concorrentes' },
  { key: 'assumptions', label: 'Hipóteses' },
  { key: 'region', label: 'Região' },
  { key: 'title', label: 'Título' },
];

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

function fieldText(v: IdeaBrief[keyof IdeaBrief]): string {
  if (Array.isArray(v)) return v.map(norm).filter(Boolean).join(' · ');
  return v == null ? '' : norm(String(v));
}

function priceText(b: IdeaBrief | null): string {
  if (!b || b.price_brl == null) return 'sem preço';
  const unit = b.price_unit ? PRICE_UNIT_LABEL[b.price_unit] : '';
  return unit.charAt(0) === '/' ? `${fmtBRL(b.price_brl)}${unit}` : `${fmtBRL(b.price_brl)} ${unit}`.trim();
}

function panelText(sim: SimulationResult): string {
  const c = sim.panel?.config;
  if (!c) return `${sim.personas.length} personas (v1)`;
  return `${c.persona_count} personas · ${AUDIENCE_LABEL[c.audience] ?? c.audience} · ${HARSHNESS_LABEL[c.harshness]}`;
}

function segmentsText(sim: SimulationResult): string {
  const segs = sim.panel?.config.segments ?? [];
  return segs.map((s) => `${norm(s.label)} ${Math.round(s.share * 100)}%`).join(' · ');
}

function materialsText(sim: SimulationResult): string {
  const list = sim.materials ?? [];
  return list.length ? list.map((m) => m.name).join(' · ') : 'nenhum';
}

function diffSimulations(a: SimulationResult, b: SimulationResult): Change[] {
  const out: Change[] = [];
  const push = (label: string, before: string, after: string) => {
    if (before !== after) out.push({ label, before: before || '—', after: after || '—' });
  };
  if (a.brief && b.brief) {
    push('Preço', priceText(a.brief), priceText(b.brief));
    for (const f of BRIEF_FIELDS) push(f.label, fieldText(a.brief[f.key]), fieldText(b.brief[f.key]));
  } else {
    push('Ideia', norm(a.ideaText), norm(b.ideaText));
  }
  push('Painel', panelText(a), panelText(b));
  push('Segmentos', segmentsText(a), segmentsText(b));
  push('Material', materialsText(a), materialsText(b));
  return out;
}

// ─── Componentes ───────────────────────────────────────────────────────────

function VersionTag({ label, accent }: { label: string; accent?: boolean }) {
  return (
    <span
      className={clsx(
        'text-[11.5px] font-mono font-bold px-2 py-0.5 rounded-md border',
        accent ? 'bg-brand/10 border-brand/30 text-brand-bright' : 'bg-surface-3 border-default text-creme-mute',
      )}
    >
      {label}
    </span>
  );
}

function SectionTitle({ icon, children, aside }: { icon: ReactNode; children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex items-center gap-2 mb-3">
      <span className="text-creme-mute">{icon}</span>
      <h3 className="text-[13px] font-bold text-creme">{children}</h3>
      {aside && <span className="ml-auto">{aside}</span>}
    </div>
  );
}

function DeltaCard({ d, la }: { d: MetricDelta; la: string }) {
  const trend = trendOf(d.delta, d.higherIsBetter, d.withinNoise);
  return (
    <div className={clsx('card p-3.5 transition-opacity', d.withinNoise && 'opacity-60')}>
      <div className="text-[10.5px] uppercase tracking-wider font-bold text-creme-faint truncate">{d.label}</div>
      <div className="mt-2.5 flex items-end justify-between gap-2">
        <span className="text-[24px] font-extrabold text-creme tabular-nums leading-none tracking-tight">
          {fmtValue(d.b, d.unit)}
        </span>
        <span className={clsx('chip inline-flex items-center gap-1 shrink-0', TREND_CHIP[trend])}>
          <TrendIcon delta={d.delta} />
          {fmtDelta(d.delta, d.unit)}
        </span>
      </div>
      <div className="mt-2 text-[11px] text-creme-faint tabular-nums truncate">
        {la}: <span className="text-creme-mute">{fmtValue(d.a, d.unit)}</span>
        {d.withinNoise && <span> · dentro do ruído</span>}
      </div>
    </div>
  );
}

function SentimentRow({ label, accent, m }: { label: string; accent?: boolean; m: SimulationMetrics }) {
  const s = m.sentiment;
  const parts = [
    { key: 'pos', pct: s.positivePct, cls: 'bg-semantic-green' },
    { key: 'neu', pct: s.neutralPct, cls: 'bg-creme-faint/40' },
    { key: 'neg', pct: s.negativePct, cls: 'bg-semantic-red' },
  ];
  return (
    <div className="flex items-center gap-3">
      <span className="w-9 shrink-0"><VersionTag label={label} accent={accent} /></span>
      <div className="flex-1 h-3.5 rounded-full bg-surface-3 overflow-hidden flex">
        {parts.map((p) => (
          <div
            key={p.key}
            className={clsx('h-full transition-[width] duration-500 ease-out', p.cls)}
            style={{ width: `${p.pct}%` }}
          />
        ))}
      </div>
      <span className="w-[136px] shrink-0 text-right text-[11.5px] font-mono tabular-nums">
        <span className="text-semantic-green">{fmtPct(s.positivePct)}</span>
        <span className="text-creme-faint"> · {fmtPct(s.neutralPct)} · </span>
        <span className="text-semantic-red">{fmtPct(s.negativePct)}</span>
      </span>
    </div>
  );
}

function PairedCard({ paired, la, lb }: { paired: MetricsComparison['paired']; la: string; lb: string }) {
  if (!paired) {
    return (
      <div className="card p-4">
        <SectionTitle icon={<UserCheck size={14} />}>Mesmas pessoas, antes e depois</SectionTitle>
        <p className="text-[12.5px] text-creme-mute leading-relaxed">
          As duas versões não têm as mesmas pessoas (painel ou semente diferentes), então não dá pra comparar pessoa a pessoa.
          Compare pelos números agregados acima.
        </p>
      </div>
    );
  }
  const { matched, improved, worsened, same } = paired;
  const pct = (n: number) => (matched ? (n / matched) * 100 : 0);
  const net = improved - worsened;
  return (
    <div className="card p-4">
      <SectionTitle
        icon={<UserCheck size={14} />}
        aside={<span className="text-[11px] font-mono text-creme-faint tabular-nums">{matched} pareadas</span>}
      >
        Mesmas pessoas, antes e depois
      </SectionTitle>
      <div className="grid grid-cols-3 gap-2">
        <PairedStat value={improved} label="melhoraram" tone="text-semantic-green" />
        <PairedStat value={worsened} label="pioraram" tone="text-semantic-red" />
        <PairedStat value={same} label="iguais" tone="text-creme-mute" />
      </div>
      <div className="mt-3 h-2.5 rounded-full bg-surface-3 overflow-hidden flex">
        <div className="h-full bg-semantic-green transition-[width] duration-500" style={{ width: `${pct(improved)}%` }} />
        <div className="h-full bg-creme-faint/40 transition-[width] duration-500" style={{ width: `${pct(same)}%` }} />
        <div className="h-full bg-semantic-red transition-[width] duration-500" style={{ width: `${pct(worsened)}%` }} />
      </div>
      <p className="mt-3 text-[11.5px] text-creme-faint leading-relaxed">
        Cada persona de {lb} comparada com ela mesma em {la} (mesmo lugar no painel).
        Saldo:{' '}
        <span className={clsx('font-semibold tabular-nums', net > 0 ? 'text-semantic-green' : net < 0 ? 'text-semantic-red' : 'text-creme-mute')}>
          {fmtSigned(net)} {Math.abs(net) === 1 ? 'pessoa' : 'pessoas'}
        </span>
        .
      </p>
    </div>
  );
}

function PairedStat({ value, label, tone }: { value: number; label: string; tone: string }) {
  return (
    <div className="rounded-xl bg-surface-2 border border-default px-3 py-2.5">
      <div className={clsx('text-[22px] font-extrabold tabular-nums leading-none', tone)}>{value}</div>
      <div className="mt-1 text-[11px] text-creme-faint">{label}</div>
    </div>
  );
}

interface CategoryRow { key: string; label: string; a: number; b: number; delta: number }

function categoryRows(a: Dist[], b: Dist[], labels: Record<string, string>): CategoryRow[] {
  const byKey = new Map<string, CategoryRow>();
  const row = (key: string) => {
    let r = byKey.get(key);
    if (!r) {
      r = { key, label: labels[key] ?? key, a: 0, b: 0, delta: 0 };
      byKey.set(key, r);
    }
    return r;
  };
  for (const d of a) row(d.key).a = d.pct;
  for (const d of b) row(d.key).b = d.pct;
  const rows = Array.from(byKey.values());
  for (const r of rows) r.delta = Math.round((r.b - r.a) * 10) / 10;
  return rows.sort((x, y) => Math.max(y.a, y.b) - Math.max(x.a, x.b));
}

function CategoryDeltas({
  title, icon, rows, la, lb, higherIsBetter, noisePp, barTone,
}: {
  title: string;
  icon: ReactNode;
  rows: CategoryRow[];
  la: string;
  lb: string;
  higherIsBetter: boolean;
  noisePp: number;
  barTone: string;
}) {
  const max = Math.max(1, ...rows.map((r) => Math.max(r.a, r.b)));
  return (
    <div className="card p-4">
      <SectionTitle
        icon={icon}
        aside={
          <span className="flex items-center gap-2 text-[10.5px] font-mono text-creme-faint">
            <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-sm bg-creme-faint/40" />{la}</span>
            <span className="inline-flex items-center gap-1"><span className={clsx('w-2 h-2 rounded-sm', barTone)} />{lb}</span>
          </span>
        }
      >
        {title}
      </SectionTitle>
      {rows.length === 0 ? (
        <p className="text-[12px] text-creme-faint">Sem categorias nesta comparação (simulação v1).</p>
      ) : (
        <div className="space-y-2.5">
          {rows.map((r) => {
            const trend = trendOf(r.delta, higherIsBetter, Math.abs(r.delta) < noisePp);
            return (
              <div key={r.key} className="grid grid-cols-[110px_1fr_auto] items-center gap-3">
                <span className="text-[12px] text-creme-mute truncate">{r.label}</span>
                <div className="space-y-1">
                  <div className="h-1.5 rounded-full bg-surface-3 overflow-hidden">
                    <div className="h-full rounded-full bg-creme-faint/40 transition-[width] duration-500" style={{ width: `${(r.a / max) * 100}%` }} />
                  </div>
                  <div className="h-1.5 rounded-full bg-surface-3 overflow-hidden">
                    <div className={clsx('h-full rounded-full transition-[width] duration-500', barTone)} style={{ width: `${(r.b / max) * 100}%` }} />
                  </div>
                </div>
                <span className="flex items-center gap-2 justify-end">
                  <span className="text-[11px] font-mono text-creme-faint tabular-nums whitespace-nowrap">
                    {fmtPct(r.a)} → <span className="text-creme">{fmtPct(r.b)}</span>
                  </span>
                  <span className={clsx('chip !text-[11px] inline-block min-w-[62px] text-center', TREND_CHIP[trend])}>{fmtSigned(r.delta, 'pp')}</span>
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function CompareView({ a, b, onClose }: CompareViewProps) {
  const ma = useMemo(() => metricsOf(a), [a]);
  const mb = useMemo(() => metricsOf(b), [b]);
  const pair = useMemo(() => samePeople(a, b), [a, b]);
  const cmp = useMemo(() => compareMetrics(ma, mb, pair?.pa, pair?.pb), [ma, mb, pair]);
  const changes = useMemo(() => diffSimulations(a, b), [a, b]);
  const objections = useMemo(() => categoryRows(ma.objections, mb.objections, OBJECTION_LABEL), [ma, mb]);
  const praises = useMemo(() => categoryRows(ma.praises, mb.praises, PRAISE_LABEL), [ma, mb]);

  const la = versionLabel(a);
  const lb = versionLabel(b);
  const title = b.title || b.brief?.title || a.title || b.ideaText;
  const noise = cmp.noisePp.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
  const deltas = cmp.deltas.filter((d) => d.a != null || d.b != null);

  return (
    <div className="space-y-4 page-enter">
      <div className="card p-4 flex items-start gap-3 flex-wrap">
        <div className="w-10 h-10 rounded-xl bg-brand/10 border border-brand/25 text-brand-bright flex items-center justify-center shrink-0">
          <GitCompare size={17} />
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-[10.5px] uppercase tracking-wider font-bold text-creme-faint">Comparação entre versões</div>
          <div className="text-[16px] font-bold text-creme truncate mt-0.5">{title}</div>
          <div className="mt-2 flex items-center gap-1.5 flex-wrap">
            <VersionTag label={la} />
            <ArrowRight size={13} className="text-creme-faint" />
            <VersionTag label={lb} accent />
            <span className="chip chip-muted ml-1">{ma.n} × {mb.n} personas</span>
            {!cmp.paired
              ? <span className="chip chip-amber">pessoas diferentes</span>
              : cmp.paired.matched >= Math.min(ma.n, mb.n)
                ? <span className="chip chip-green">mesmas pessoas · pareado</span>
                : <span className="chip chip-blue">{cmp.paired.matched} pessoas em comum</span>}
            <span className="chip chip-muted">ruído ±{noise} pp</span>
          </div>
        </div>
        <button onClick={onClose} className="btn btn-ghost shrink-0">
          <X size={13} /> Fechar comparação
        </button>
      </div>

      <div className="card p-4">
        <SectionTitle icon={<FileDiff size={14} />}>O que mudou de {la} para {lb}</SectionTitle>
        {changes.length === 0 ? (
          <p className="text-[12.5px] text-creme-mute leading-relaxed">
            Ficha, painel e material idênticos. A diferença entre as versões é só a variação natural da IA, um bom jeito de medir o ruído.
          </p>
        ) : (
          <div className="space-y-2">
            {changes.map((c) => (
              <div key={c.label} className="grid grid-cols-1 md:grid-cols-[130px_1fr] gap-1 md:gap-3 pt-2 first:pt-0 border-t first:border-t-0 border-default">
                <span className="text-[10.5px] uppercase tracking-wider font-bold text-creme-faint md:pt-0.5">{c.label}</span>
                <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] items-start gap-1 md:gap-3 min-w-0">
                  <span className="text-[12.5px] text-creme-faint line-through decoration-creme-faint/40 line-clamp-2">{c.before}</span>
                  <ArrowRight size={12} className="hidden md:block text-creme-faint mt-1" />
                  <span className="text-[12.5px] text-creme-mute line-clamp-2">{c.after}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {deltas.length > 0 && (
        <div className={clsx('grid grid-cols-2 gap-3', deltas.length % 4 !== 0 && deltas.length % 3 === 0 ? 'md:grid-cols-3' : 'md:grid-cols-4')}>
          {deltas.map((d) => <DeltaCard key={d.key} d={d} la={la} />)}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="card p-4">
          <SectionTitle
            icon={<ThumbsUp size={14} />}
            aside={
              <span className="flex items-center gap-2.5 text-[10.5px] text-creme-faint">
                <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-semantic-green" />positivo</span>
                <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-creme-faint/40" />neutro</span>
                <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-semantic-red" />negativo</span>
              </span>
            }
          >
            Sentimento
          </SectionTitle>
          <div className="space-y-3">
            <SentimentRow label={la} m={ma} />
            <SentimentRow label={lb} m={mb} accent />
          </div>
        </div>
        <PairedCard paired={cmp.paired} la={la} lb={lb} />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <CategoryDeltas
          title="Objeções por categoria"
          icon={<ThumbsDown size={14} />}
          rows={objections}
          la={la}
          lb={lb}
          higherIsBetter={false}
          noisePp={cmp.noisePp}
          barTone="bg-semantic-red"
        />
        <CategoryDeltas
          title="Elogios por categoria"
          icon={<ThumbsUp size={14} />}
          rows={praises}
          la={la}
          lb={lb}
          higherIsBetter
          noisePp={cmp.noisePp}
          barTone="bg-semantic-green"
        />
      </div>
    </div>
  );
}
