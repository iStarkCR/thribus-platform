import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { clsx } from 'clsx';
import { ArrowUpRight, Info, Shuffle, SlidersHorizontal, XCircle, type LucideIcon } from 'lucide-react';
import { PRICE_UNIT_LABEL, RECOMMENDATION_LABEL, type Dist, type IdeaBrief, type Recommendation, type SegmentCut } from '@/lib/ideaSimModel';
import { fmtBRL, fmtPct, fmtSigned, noisePp as noiseOf, recommendationFor } from '@/lib/ideaSimMetrics';

export type ChartTone = 'neutral' | 'muted' | 'green' | 'red' | 'amber' | 'brand' | 'blue' | 'gold';

interface ToneClasses {
  text: string;
  bar: string;
  soft: string;
  border: string;
  stroke: string;
  line: string;
  onBar: string;
}

const TONES: Record<ChartTone, ToneClasses> = {
  neutral: { text: 'text-creme-dim', bar: 'bg-creme-mute/70', soft: 'bg-creme/[0.05]', border: 'border-default', stroke: 'stroke-creme-mute', line: 'via-creme/25', onBar: 'text-surface-0' },
  muted: { text: 'text-creme-faint', bar: 'bg-creme-faint/45', soft: 'bg-creme/[0.03]', border: 'border-default', stroke: 'stroke-creme-faint', line: 'via-creme/10', onBar: 'text-creme' },
  green: { text: 'text-semantic-green', bar: 'bg-semantic-green', soft: 'bg-semantic-green/10', border: 'border-semantic-green/30', stroke: 'stroke-semantic-green', line: 'via-semantic-green/60', onBar: 'text-surface-0' },
  red: { text: 'text-semantic-red', bar: 'bg-semantic-red', soft: 'bg-semantic-red/10', border: 'border-semantic-red/30', stroke: 'stroke-semantic-red', line: 'via-semantic-red/60', onBar: 'text-surface-0' },
  amber: { text: 'text-semantic-amber', bar: 'bg-semantic-amber', soft: 'bg-semantic-amber/10', border: 'border-semantic-amber/30', stroke: 'stroke-semantic-amber', line: 'via-semantic-amber/60', onBar: 'text-surface-0' },
  brand: { text: 'text-brand-bright', bar: 'bg-brand', soft: 'bg-brand/10', border: 'border-brand/30', stroke: 'stroke-brand-bright', line: 'via-brand-bright/60', onBar: 'text-surface-0' },
  blue: { text: 'text-semantic-blue', bar: 'bg-semantic-blue', soft: 'bg-semantic-blue/10', border: 'border-semantic-blue/30', stroke: 'stroke-semantic-blue', line: 'via-semantic-blue/60', onBar: 'text-surface-0' },
  gold: { text: 'text-gold-bright', bar: 'bg-gold', soft: 'bg-gold/10', border: 'border-gold/30', stroke: 'stroke-gold-bright', line: 'via-gold-bright/60', onBar: 'text-surface-0' },
};

export function toneClasses(tone: ChartTone | undefined): ToneClasses {
  return (tone && TONES[tone]) || TONES.neutral;
}

const REC_META: Record<Recommendation, { tone: ChartTone; Icon: LucideIcon; glow: string }> = {
  seguir: { tone: 'green', Icon: ArrowUpRight, glow: '--semantic-green' },
  ajustar: { tone: 'gold', Icon: SlidersHorizontal, glow: '--gold-bright' },
  pivotar: { tone: 'amber', Icon: Shuffle, glow: '--semantic-amber' },
  abandonar: { tone: 'red', Icon: XCircle, glow: '--semantic-red' },
};

export function recommendationTone(rec: Recommendation | null | undefined): ChartTone {
  return rec && REC_META[rec] ? REC_META[rec].tone : 'neutral';
}

export function fmtNoise(pp: number, unit = 'pp'): string {
  return `±${pp.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}${unit ? ` ${unit}` : ''}`;
}

/** WTP vem na unidade da ficha; sem preço na ficha o prompt pede valor mensal. */
export function priceUnitSuffix(brief: IdeaBrief | null | undefined): string {
  if (!brief || brief.price_brl == null || brief.price_brl <= 0) return '/mês';
  if (!brief.price_unit) return '';
  const label = PRICE_UNIT_LABEL[brief.price_unit];
  return label.charAt(0) === '/' ? label : '';
}

/** Disposição a pagar é estimativa: acima de R$ 10 mostra reais inteiros. */
export function fmtMoney(v: number | null): string {
  return fmtBRL(v != null && Math.abs(v) >= 10 ? Math.round(v) : v);
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Liga depois do 1º paint pra barras/anéis animarem a partir do zero. */
function useEntered(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let inner = 0;
    const outer = requestAnimationFrame(() => { inner = requestAnimationFrame(() => setOn(true)); });
    return () => { cancelAnimationFrame(outer); cancelAnimationFrame(inner); };
  }, []);
  return on;
}

// ─── InfoHint ──────────────────────────────────────────────────────────────

export function InfoHint({ text, className }: { text: ReactNode; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [align, setAlign] = useState<'center' | 'left' | 'right'>('center');
  const place = () => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const half = 140;
    setAlign(r.left < half ? 'left' : window.innerWidth - r.right < half ? 'right' : 'center');
  };
  return (
    <span
      ref={ref}
      tabIndex={0}
      onMouseEnter={place}
      onFocus={place}
      aria-label={typeof text === 'string' ? text : undefined}
      className={clsx('group/hint relative inline-flex shrink-0 cursor-help align-middle rounded-full outline-none', className)}
    >
      <Info size={12} className="text-creme-faint transition-colors group-hover/hint:text-creme-dim group-focus/hint:text-creme-dim" />
      <span
        role="tooltip"
        className={clsx(
          'pointer-events-none invisible absolute bottom-full z-50 mb-2 w-[260px] rounded-lg border border-default bg-surface-3 px-3 py-2 shadow-pop',
          'text-left text-[11.5px] font-normal normal-case leading-relaxed tracking-normal text-creme-dim whitespace-normal',
          'translate-y-1 opacity-0 transition-[opacity,transform] duration-150',
          'group-hover/hint:visible group-hover/hint:translate-y-0 group-hover/hint:opacity-100',
          'group-focus/hint:visible group-focus/hint:translate-y-0 group-focus/hint:opacity-100',
          align === 'center' ? 'left-1/2 -translate-x-1/2' : align === 'left' ? '-left-2' : '-right-2',
        )}
      >
        {text}
      </span>
    </span>
  );
}

// ─── Cartões ───────────────────────────────────────────────────────────────

export function SectionCard({ title, icon, iconTone = 'brand', hint, right, children, className }: {
  title: ReactNode;
  icon?: ReactNode;
  iconTone?: ChartTone;
  hint?: ReactNode;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const t = toneClasses(iconTone);
  return (
    <section className={clsx('card min-w-0 p-4 md:p-5', className)}>
      <header className="mb-3.5 flex flex-wrap items-center gap-2">
        {icon && (
          <span className={clsx('flex h-6 w-6 shrink-0 items-center justify-center rounded-md [&>svg]:h-3.5 [&>svg]:w-3.5', t.soft, t.text)}>{icon}</span>
        )}
        <h3 className="min-w-0 truncate text-[13px] font-bold text-creme">{title}</h3>
        {hint && <InfoHint text={hint} />}
        {right && <div className="ml-auto flex shrink-0 items-center gap-2">{right}</div>}
      </header>
      {children}
    </section>
  );
}

export function KpiCard({ label, value, sub, tone = 'neutral', hint, icon, children, className }: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: ChartTone;
  hint?: ReactNode;
  icon?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  const t = toneClasses(tone);
  return (
    <div className={clsx('card flex min-w-0 flex-col px-4 py-3.5', className)}>
      <span aria-hidden className={clsx('pointer-events-none absolute inset-x-5 top-0 h-px bg-gradient-to-r from-transparent to-transparent', t.line)} />
      <div className="flex min-w-0 items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-creme-faint">
        {icon && <span className={clsx('shrink-0 [&>svg]:h-3 [&>svg]:w-3', t.text)}>{icon}</span>}
        <span className="truncate">{label}</span>
        {hint && <InfoHint text={hint} />}
      </div>
      <div className={clsx('mt-2 text-[26px] font-bold leading-none tracking-tight tabular-nums', tone === 'neutral' ? 'text-creme' : t.text)}>
        {value}
      </div>
      {sub && <div className="mt-1.5 text-[11.5px] leading-snug text-creme-faint">{sub}</div>}
      {children && <div className="mt-auto pt-3">{children}</div>}
    </div>
  );
}

// ─── Score / recomendação ──────────────────────────────────────────────────

export function RecommendationBadge({ value, size = 'md' }: { value: Recommendation | null | undefined; size?: 'sm' | 'md' }) {
  if (!value || !REC_META[value]) return null;
  const { tone, Icon } = REC_META[value];
  const t = toneClasses(tone);
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-full border font-bold uppercase tracking-wider',
        t.text, t.soft, t.border,
        size === 'sm' ? 'px-1.5 py-px text-[9.5px]' : 'px-2 py-0.5 text-[10.5px]',
      )}
    >
      <Icon size={size === 'sm' ? 10 : 12} strokeWidth={2.5} />
      {RECOMMENDATION_LABEL[value]}
    </span>
  );
}

export function ScoreRing({ score, recommendation, size = 88, caption }: {
  score: number | null;
  recommendation: Recommendation | null;
  size?: number;
  caption?: string;
}) {
  const on = useEntered();
  const rec = recommendation ?? (score != null ? recommendationFor(score) : null);
  const meta = rec ? REC_META[rec] : null;
  const sw = Math.max(4, Math.round(size * 0.09));
  const c0 = size / 2;
  const r = c0 - sw / 2 - 1;
  const circ = 2 * Math.PI * r;
  const frac = score == null ? 0 : clamp(score, 0, 100) / 100;
  const ticks = size >= 72 ? [30, 45, 60] : [];
  return (
    <div
      className="relative shrink-0"
      style={{ width: size, height: size }}
      role="img"
      aria-label={score == null ? 'Score indisponível' : `Score ${score} de 100`}
      title={score == null ? 'Score indisponível' : `Score ${score} de 100${rec ? ` · ${RECOMMENDATION_LABEL[rec]}` : ''}`}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90 overflow-visible">
        <circle cx={c0} cy={c0} r={r} fill="none" strokeWidth={sw} className="stroke-creme/[0.07]" />
        {frac > 0 && (
          <circle
            cx={c0}
            cy={c0}
            r={r}
            fill="none"
            strokeWidth={sw}
            strokeLinecap="round"
            strokeDasharray={circ}
            strokeDashoffset={on ? circ * (1 - frac) : circ}
            className={clsx(meta ? toneClasses(meta.tone).stroke : 'stroke-creme-faint', 'transition-[stroke-dashoffset] duration-1000 ease-out')}
            style={meta ? { filter: `drop-shadow(0 0 ${Math.max(2, Math.round(size / 16))}px rgb(var(${meta.glow}) / 0.45))` } : undefined}
          />
        )}
        {ticks.map((t) => {
          const a = (t / 100) * 2 * Math.PI;
          const inner = r - sw / 2 - 0.5;
          const outer = r + sw / 2 + 0.5;
          return (
            <line
              key={t}
              x1={c0 + inner * Math.cos(a)}
              y1={c0 + inner * Math.sin(a)}
              x2={c0 + outer * Math.cos(a)}
              y2={c0 + outer * Math.sin(a)}
              strokeWidth={1.5}
              className="stroke-surface-1"
            />
          );
        })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center leading-none">
        <span className="font-bold tabular-nums tracking-tight text-creme" style={{ fontSize: Math.round(size * 0.32) }}>
          {score ?? '—'}
        </span>
        {size >= 84 && (
          <span className="mt-1 font-bold uppercase tracking-wider text-creme-faint" style={{ fontSize: Math.max(9, Math.round(size * 0.085)) }}>
            {caption ?? (score == null ? 'legado' : 'de 100')}
          </span>
        )}
      </div>
    </div>
  );
}

// ─── Barras ────────────────────────────────────────────────────────────────

export function MeterBar({ pct, tone = 'brand', height = 6, className }: { pct: number | null; tone?: ChartTone; height?: number; className?: string }) {
  const on = useEntered();
  const w = pct == null ? 0 : clamp(pct, 0, 100);
  return (
    <div className={clsx('w-full overflow-hidden rounded-full bg-creme/[0.06]', className)} style={{ height }}>
      <div
        className={clsx('h-full rounded-full transition-[width] duration-700 ease-out', toneClasses(tone).bar)}
        style={{ width: on ? `${w}%` : 0, minWidth: w > 0 ? Math.min(height, 4) : 0 }}
      />
    </div>
  );
}

export interface StackPart { label: string; value: number; tone: ChartTone }

export function StackedBar({ parts, height = 12, legend = false, format, className }: {
  parts: StackPart[];
  height?: number;
  legend?: boolean;
  format?: (part: StackPart, pct: number) => ReactNode;
  className?: string;
}) {
  const on = useEntered();
  const total = parts.reduce((s, p) => s + Math.max(0, p.value), 0);
  const pctOf = (v: number) => (total > 0 ? Math.round((Math.max(0, v) / total) * 1000) / 10 : 0);
  const inside = height >= 20;
  return (
    <div className={className}>
      <div
        className="flex w-full gap-[3px] overflow-hidden rounded-full bg-creme/[0.06] transition-[clip-path] duration-700 ease-out"
        style={{ height, clipPath: on ? 'inset(0 0 0 0 round 999px)' : 'inset(0 100% 0 0 round 999px)' }}
      >
        {parts.map((p, i) => {
          if (p.value <= 0) return null;
          const pct = pctOf(p.value);
          const t = toneClasses(p.tone);
          return (
            <div
              key={`${p.label}-${i}`}
              title={`${p.label}: ${fmtPct(pct, 1)}`}
              className={clsx('flex h-full min-w-[3px] items-center justify-center overflow-hidden transition-[flex-grow] duration-500 ease-out', t.bar)}
              style={{ flexGrow: p.value, flexBasis: 0 }}
            >
              {inside && pct >= 8 && (
                <span className={clsx('truncate px-1 text-[11px] font-bold tabular-nums', t.onBar)}>{fmtPct(pct)}</span>
              )}
            </div>
          );
        })}
      </div>
      {legend && (
        <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1.5">
          {parts.map((p, i) => (
            <span key={`${p.label}-${i}`} className="inline-flex items-center gap-1.5 text-[11.5px] text-creme-mute">
              <span className={clsx('h-2 w-2 shrink-0 rounded-full', toneClasses(p.tone).bar)} />
              {p.label}
              <span className="font-mono font-semibold tabular-nums text-creme">{format ? format(p, pctOf(p.value)) : fmtPct(pctOf(p.value))}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function HBars({ items, tone = 'brand', max, valueFormat, toneOf, limit, emptyText = 'Sem dados.', className }: {
  items: Dist[];
  tone?: ChartTone;
  max?: number;
  valueFormat?: (d: Dist) => ReactNode;
  toneOf?: (d: Dist) => ChartTone;
  limit?: number;
  emptyText?: string;
  className?: string;
}) {
  const on = useEntered();
  const rows = limit ? items.slice(0, limit) : items;
  if (!rows.length) return <p className={clsx('text-[12px] text-creme-faint', className)}>{emptyText}</p>;
  const scale = max ?? Math.max(...rows.map((d) => d.pct), 1);
  return (
    <div className={clsx('space-y-2', className)}>
      {rows.map((d) => {
        const w = clamp((d.pct / (scale || 1)) * 100, 0, 100);
        return (
          <div
            key={d.key}
            title={`${d.label}: ${d.count} (${fmtPct(d.pct, 1)})`}
            className="grid grid-cols-[minmax(80px,36%)_minmax(0,1fr)_auto] items-center gap-2.5"
          >
            <span className="truncate text-[12px] text-creme-dim">{d.label}</span>
            <div className="h-2 overflow-hidden rounded-full bg-creme/[0.06]">
              <div
                className={clsx('h-full rounded-full transition-[width] duration-700 ease-out', toneClasses(toneOf ? toneOf(d) : tone).bar)}
                style={{ width: on ? `${w}%` : 0, minWidth: d.count > 0 ? 3 : 0 }}
              />
            </div>
            <span className="min-w-[64px] text-right font-mono text-[11.5px] tabular-nums text-creme">
              {valueFormat ? valueFormat(d) : (
                <>
                  {fmtPct(d.pct)}
                  <span className="ml-1 text-creme-faint">· {d.count}</span>
                </>
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export interface HistogramBin { label: string; count: number; tone?: ChartTone }

export function Histogram({ bins, tone = 'brand', highlight, height = 132, showCounts = true, className }: {
  bins: HistogramBin[];
  tone?: ChartTone;
  highlight?: number[];
  height?: number;
  showCounts?: boolean;
  className?: string;
}) {
  const on = useEntered();
  const max = Math.max(...bins.map((b) => b.count), 1);
  const total = bins.reduce((s, b) => s + b.count, 0);
  const plot = height - (showCounts ? 18 : 2);
  return (
    <div className={className}>
      <div className="relative flex items-end gap-1" style={{ height }}>
        <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-creme/10" />
        {bins.map((b, i) => {
          const hl = !highlight || highlight.indexOf(i) !== -1;
          const h = b.count > 0 ? Math.max(3, (b.count / max) * plot) : 0;
          const pct = total ? Math.round((b.count / total) * 100) : 0;
          return (
            <div key={`${b.label}-${i}`} title={`${b.label}: ${b.count} (${pct}%)`} className="group/bin flex h-full min-w-0 flex-1 flex-col items-center justify-end">
              {showCounts && (
                <span className={clsx('mb-1 font-mono text-[10.5px] tabular-nums', hl ? 'text-creme-dim' : 'text-creme-faint')}>{b.count}</span>
              )}
              <div
                className={clsx(
                  'w-full max-w-[44px] rounded-t-[5px] shadow-[inset_0_1px_0_rgb(255_255_255/0.18)] transition-[height,filter] duration-700 ease-out group-hover/bin:brightness-125',
                  toneClasses(b.tone ?? tone).bar,
                  !hl && 'opacity-35',
                )}
                style={{ height: on ? h : 0 }}
              />
            </div>
          );
        })}
      </div>
      <div className="mt-1.5 flex gap-1">
        {bins.map((b, i) => (
          <span key={`${b.label}-${i}`} className="min-w-0 flex-1 truncate text-center font-mono text-[10.5px] text-creme-faint">{b.label}</span>
        ))}
      </div>
    </div>
  );
}

// ─── Curva de preço ────────────────────────────────────────────────────────

export interface PricePoint { price: number; wouldPayPct: number; tooExpensivePct: number }

function niceStep(span: number, count: number): number {
  const raw = span / Math.max(1, count);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / mag;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
}

function interpolateAt(points: PricePoint[], price: number): PricePoint | null {
  if (price < points[0].price || price > points[points.length - 1].price) return null;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (price <= b.price) {
      const t = b.price === a.price ? 0 : (price - a.price) / (b.price - a.price);
      return {
        price,
        wouldPayPct: Math.round((a.wouldPayPct + t * (b.wouldPayPct - a.wouldPayPct)) * 10) / 10,
        tooExpensivePct: Math.round((a.tooExpensivePct + t * (b.tooExpensivePct - a.tooExpensivePct)) * 10) / 10,
      };
    }
  }
  return null;
}

/** Ponto onde "pagaria" (cai) cruza "caro demais" (sobe). */
function crossingOf(points: PricePoint[]): { price: number; pct: number } | null {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const da = a.wouldPayPct - a.tooExpensivePct;
    const db = b.wouldPayPct - b.tooExpensivePct;
    if (da === 0) return { price: a.price, pct: a.wouldPayPct };
    if (da > 0 && db <= 0) {
      const t = da / (da - db);
      return { price: a.price + t * (b.price - a.price), pct: a.wouldPayPct + t * (b.wouldPayPct - a.wouldPayPct) };
    }
  }
  return null;
}

export function PriceCurve({ points, priceBrl, range, unitSuffix = '', className }: {
  points: PricePoint[];
  priceBrl?: number | null;
  range?: { low: number; high: number } | null;
  unitSuffix?: string;
  className?: string;
}) {
  const gid = `pc${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const boxRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [width, setWidth] = useState(720);
  const on = useEntered();

  // Desenha na largura real (sem viewBox escalado) pra texto e traço ficarem nítidos em qualquer tamanho.
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = () => { if (el.clientWidth > 0) setWidth(el.clientWidth); };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [points.length < 2]);

  if (points.length < 2) {
    return <p className={clsx('text-[12px] text-creme-faint', className)}>Poucas respostas de preço para desenhar a curva.</p>;
  }

  const W = Math.max(280, Math.round(width)), H = 248, L = 40, R = 14, T = 20, B = 28;
  const price = priceBrl != null && priceBrl > 0 ? priceBrl : null;
  let xMin = points[0].price;
  let xMax = points[points.length - 1].price;
  if (price != null) { xMin = Math.min(xMin, price); xMax = Math.max(xMax, price); }
  if (xMax <= xMin) xMax = xMin + 1;
  const pad = (xMax - xMin) * 0.03;
  xMin = Math.max(0, xMin - pad);
  xMax += pad;
  const x = (v: number) => L + ((v - xMin) / (xMax - xMin)) * (W - L - R);
  const y = (pct: number) => T + (1 - clamp(pct, 0, 100) / 100) * (H - T - B);

  const step = niceStep(xMax - xMin, Math.max(3, Math.min(8, Math.floor((W - L - R) / 90))));
  const xTicks: number[] = [];
  for (let v = Math.ceil(xMin / step) * step; v <= xMax + 1e-9; v += step) xTicks.push(Math.round(v * 100) / 100);

  const payPts = points.map((p) => `${x(p.price)},${y(p.wouldPayPct)}`);
  const expPts = points.map((p) => `${x(p.price)},${y(p.tooExpensivePct)}`);
  const area = `${x(points[0].price)},${y(0)} ${payPts.join(' ')} ${x(points[points.length - 1].price)},${y(0)}`;
  const cross = crossingOf(points);
  const atPrice = price != null ? interpolateAt(points, price) : null;
  const shown = hover != null ? points[hover] : atPrice;

  const onMove = (e: ReactMouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width === 0) return;
    const sx = ((e.clientX - rect.left) / rect.width) * W;
    let best = 0;
    let dist = Infinity;
    points.forEach((p, i) => {
      const d = Math.abs(x(p.price) - sx);
      if (d < dist) { dist = d; best = i; }
    });
    setHover(best);
  };

  const draw = (delay: number) => ({
    strokeDasharray: 1,
    strokeDashoffset: on ? 0 : 1,
    transition: `stroke-dashoffset 1.1s cubic-bezier(0.22, 1, 0.36, 1) ${delay}ms`,
  });

  return (
    <div className={className}>
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11.5px] text-creme-mute">
        <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-3.5 rounded-full bg-brand-bright" />Pagariam esse preço</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-3.5 rounded-full bg-semantic-red" />Acham caro demais</span>
        {price != null && (
          <span className="inline-flex items-center gap-1.5"><span className="h-3 w-0 border-l border-dashed border-gold-bright" />Preço da ficha</span>
        )}
        {range && (
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-3.5 rounded-sm bg-brand/15" />Faixa aceitável</span>
        )}
        <span className="ml-auto min-h-[18px] font-mono text-[11.5px] tabular-nums">
          {shown ? (
            <>
              <span className="text-creme">{hover == null ? 'Na ficha, ' : ''}{fmtBRL(shown.price)}{unitSuffix}</span>
              <span className="text-creme-faint"> · </span>
              <span className="text-brand-bright">{fmtPct(shown.wouldPayPct)} pagariam</span>
              <span className="text-creme-faint"> · </span>
              <span className="text-semantic-red">{fmtPct(shown.tooExpensivePct)} acham caro</span>
            </>
          ) : (
            <span className="text-creme-faint">Passe o mouse na curva</span>
          )}
        </span>
      </div>
      <div ref={boxRef} className="w-full">
        <svg
          width={W}
          height={H}
          viewBox={`0 0 ${W} ${H}`}
          className="block max-w-full select-none"
          onMouseMove={onMove}
          onMouseLeave={() => setHover(null)}
          role="img"
          aria-label="Curva de preço: % que pagaria e % que acha caro demais em cada preço"
        >
          <defs>
            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" style={{ stopColor: 'rgb(var(--brand-bright))', stopOpacity: 0.22 }} />
              <stop offset="100%" style={{ stopColor: 'rgb(var(--brand-bright))', stopOpacity: 0 }} />
            </linearGradient>
          </defs>

          {[0, 25, 50, 75, 100].map((v) => (
            <g key={v}>
              <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} strokeWidth={1} className={v === 0 ? 'stroke-creme/15' : 'stroke-creme/[0.06]'} />
              <text x={L - 8} y={y(v) + 3.5} textAnchor="end" fontSize={10.5} className="fill-creme-faint font-mono">{v}%</text>
            </g>
          ))}
          {xTicks.map((v) => {
            const tx = x(v);
            const anchor = tx > W - R - 24 ? 'end' : tx < L + 24 ? 'start' : 'middle';
            return <text key={v} x={tx} y={H - 10} textAnchor={anchor} fontSize={10.5} className="fill-creme-faint font-mono">{fmtBRL(v)}</text>;
          })}

          {range && (
            <g>
              <rect x={x(range.low)} y={T} width={Math.max(1, x(range.high) - x(range.low))} height={H - T - B} className="fill-brand/[0.08]" />
              <text x={(x(range.low) + x(range.high)) / 2} y={T - 6} textAnchor="middle" fontSize={10} className="fill-brand-bright font-semibold">
                faixa aceitável
              </text>
            </g>
          )}

          <polygon points={area} fill={`url(#${gid})`} className="transition-opacity duration-700" opacity={on ? 1 : 0} />
          {/* path (não polyline): pathLength em polyline é instável no WebKit do app Mac */}
          <path d={`M${payPts.join('L')}`} fill="none" strokeWidth={2.25} strokeLinejoin="round" strokeLinecap="round" pathLength={1} className="stroke-brand-bright" style={draw(0)} />
          <path d={`M${expPts.join('L')}`} fill="none" strokeWidth={2.25} strokeLinejoin="round" strokeLinecap="round" pathLength={1} className="stroke-semantic-red" style={draw(150)} />

          {price != null && (
            <g>
              <line x1={x(price)} x2={x(price)} y1={T} y2={H - B} strokeWidth={1.25} strokeDasharray="4 4" className="stroke-gold-bright" />
              {!range && (
                <text x={x(price)} y={T - 6} textAnchor="middle" fontSize={10} className="fill-gold-bright font-semibold">preço da ficha</text>
              )}
            </g>
          )}

          {cross && (
            <g>
              <circle cx={x(cross.price)} cy={y(cross.pct)} r={4.5} strokeWidth={2} className="fill-surface-1 stroke-creme" />
              <text
                x={x(cross.price) + (x(cross.price) > W - 140 ? -10 : 10)}
                y={y(cross.pct) - 10}
                textAnchor={x(cross.price) > W - 140 ? 'end' : 'start'}
                fontSize={11}
                strokeWidth={4}
                paintOrder="stroke"
                strokeLinejoin="round"
                className="fill-creme-dim stroke-surface-1 font-mono"
              >
                cruzam em {fmtBRL(Math.round(cross.price))}
              </text>
            </g>
          )}

          {hover != null && (
            <g>
              <line x1={x(points[hover].price)} x2={x(points[hover].price)} y1={T} y2={H - B} strokeWidth={1} className="stroke-creme/25" />
              <circle cx={x(points[hover].price)} cy={y(points[hover].wouldPayPct)} r={4} strokeWidth={2} className="fill-surface-1 stroke-brand-bright" />
              <circle cx={x(points[hover].price)} cy={y(points[hover].tooExpensivePct)} r={4} strokeWidth={2} className="fill-surface-1 stroke-semantic-red" />
            </g>
          )}
        </svg>
      </div>
    </div>
  );
}

// ─── Tabela de cortes ──────────────────────────────────────────────────────

const SMALL_CUT = 30;

export function SegmentTable({ rows, noisePp, labelHeader = 'Segmento', bestKey, worstKey, priceBrl }: {
  rows: SegmentCut[];
  noisePp: number;
  labelHeader?: string;
  bestKey?: string | null;
  worstKey?: string | null;
  priceBrl?: number | null;
}) {
  if (!rows.length) return <p className="text-[12px] text-creme-faint">Sem dados para este corte.</p>;
  const hasT2b = rows.some((r) => r.t2bPct != null);
  const hasNps = rows.some((r) => r.nps != null);
  const hasWtp = rows.some((r) => r.wtpMedian != null);
  const anySmall = rows.some((r) => r.n < SMALL_CUT);
  const th = 'px-3 py-2.5 font-bold';
  return (
    <div>
      <div className="overflow-x-auto rounded-xl border border-default">
        <table className="w-full min-w-[620px] text-[12.5px]">
          <thead className="bg-surface-2/70 text-[10.5px] uppercase tracking-wider text-creme-faint">
            <tr>
              <th className={clsx(th, 'text-left')}>{labelHeader}</th>
              <th className={clsx(th, 'text-right')}>n</th>
              <th className={clsx(th, 'w-[19%] text-left')}>Positivo</th>
              <th className={clsx(th, 'w-[19%] text-left')}>Negativo</th>
              {hasT2b && <th className={clsx(th, 'text-right')}>Comprariam</th>}
              {hasNps && <th className={clsx(th, 'text-right')}>NPS</th>}
              {hasWtp && <th className={clsx(th, 'text-right')}>Pagaria (mediana)</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const small = r.n < SMALL_CUT;
              const isBest = bestKey != null && r.key === bestKey;
              const isWorst = worstKey != null && r.key === worstKey;
              return (
                <tr key={r.key} className="border-t border-default transition-colors hover:bg-surface-hover/40">
                  <td className="max-w-[260px] px-3 py-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="truncate font-semibold text-creme" title={r.label}>{r.label}</span>
                      {isBest && <span className="shrink-0 rounded-full bg-semantic-green/10 px-1.5 py-px text-[9.5px] font-bold uppercase tracking-wider text-semantic-green">melhor</span>}
                      {isWorst && <span className="shrink-0 rounded-full bg-semantic-red/10 px-1.5 py-px text-[9.5px] font-bold uppercase tracking-wider text-semantic-red">pior</span>}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums text-creme-dim" title={`Margem neste corte: ${fmtNoise(noiseOf(r.n))}`}>
                    {r.n}
                    {small && <span className="ml-1 text-semantic-amber">•</span>}
                  </td>
                  <td className="px-3 py-2"><InlineMeter pct={r.positivePct} tone="green" /></td>
                  <td className="px-3 py-2"><InlineMeter pct={r.negativePct} tone="red" /></td>
                  {hasT2b && <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-creme">{fmtPct(r.t2bPct)}</td>}
                  {hasNps && (
                    <td className={clsx(
                      'px-3 py-2 text-right font-mono font-semibold tabular-nums',
                      r.nps == null ? 'text-creme-faint' : r.nps > 0 ? 'text-semantic-green' : r.nps < 0 ? 'text-semantic-red' : 'text-creme',
                    )}>
                      {fmtSigned(r.nps)}
                    </td>
                  )}
                  {hasWtp && (
                    <td className={clsx(
                      'px-3 py-2 text-right font-mono tabular-nums',
                      priceBrl != null && r.wtpMedian != null && r.wtpMedian >= priceBrl ? 'text-semantic-green' : 'text-creme-dim',
                    )}>
                      {fmtMoney(r.wtpMedian)}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[11px] leading-relaxed text-creme-faint">
        Ruído no painel todo: {fmtNoise(noisePp)} (95%).
        {anySmall && (
          <> <span className="text-semantic-amber">•</span> corte com menos de {SMALL_CUT} pessoas: margem acima de {fmtNoise(noiseOf(SMALL_CUT))}, leia como tendência.</>
        )}
      </p>
    </div>
  );
}

function InlineMeter({ pct, tone }: { pct: number; tone: ChartTone }) {
  return (
    <div className="flex items-center gap-2">
      <MeterBar pct={pct} tone={tone} height={5} className="min-w-[48px] flex-1" />
      <span className="w-10 shrink-0 text-right font-mono tabular-nums text-creme">{fmtPct(pct)}</span>
    </div>
  );
}

// ─── Avatar ────────────────────────────────────────────────────────────────

const AVATAR_TONES = [
  'from-brand/45 to-brand-dim/10 text-brand-glow',
  'from-gold/45 to-gold-dim/10 text-gold-bright',
  'from-semantic-blue/40 to-semantic-blue/10 text-semantic-blue',
  'from-semantic-amber/35 to-semantic-amber/5 text-semantic-amber',
  'from-brand-bright/30 to-semantic-blue/10 text-brand-glow',
  'from-gold-bright/30 to-semantic-amber/10 text-gold-bright',
  'from-semantic-blue/30 to-brand/10 text-creme',
  'from-surface-4 to-surface-2 text-creme-dim',
];

function hashOf(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter((w) => w && !/^(d[aeo]s?|e)$/i.test(w));
  if (!words.length) return '?';
  const first = words[0].charAt(0);
  const last = words.length > 1 ? words[words.length - 1].charAt(0) : '';
  return (first + last).toUpperCase();
}

export function PersonaAvatar({ name, seed, size = 32, className }: { name: string; seed?: string | number; size?: number; className?: string }) {
  const tone = AVATAR_TONES[hashOf(String(seed ?? name)) % AVATAR_TONES.length];
  return (
    <span
      aria-hidden
      title={name}
      className={clsx(
        'inline-flex shrink-0 select-none items-center justify-center rounded-full bg-gradient-to-br font-bold tracking-tight ring-1 ring-inset ring-creme/10',
        tone,
        className,
      )}
      style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.38)) }}
    >
      {initialsOf(name)}
    </span>
  );
}
