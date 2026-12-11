import {
  ATTITUDE_BY_STANCE,
  INTENTS,
  INTENT_LABEL,
  OBJECTION_CATEGORIES,
  OBJECTION_LABEL,
  PRAISE_CATEGORIES,
  PRAISE_LABEL,
  REGIONS,
  REGION_LABEL,
  SEVERITIES,
  SEVERITY_LABEL,
  STANCES,
  STANCE_LABEL,
  UF_REGION,
  type DebateParticipant,
  type Dist,
  type IdeaBrief,
  type MetricDelta,
  type MetricsComparison,
  type MetricsDigest,
  type PanelSegment,
  type PersonaFilter,
  type Recommendation,
  type Region,
  type SegmentCut,
  type SentimentBucket,
  type SimulationMetrics,
  type SimulationPersona,
} from '@/lib/ideaSimModel';

const AGE_BANDS = ['18-24', '25-34', '35-44', '45-54', '55-64', '65+'];
const BAND_LABEL: Record<string, string> = {
  A: 'Classe A', B: 'Classe B', C: 'Classe C', 'D/E': 'Classe D/E',
  MEI: 'MEI', Pequena: 'Pequena empresa', 'Média': 'Média empresa', Grande: 'Grande empresa',
};
const KIND_LABEL: Record<string, string> = { b2c: 'Consumidor (B2C)', b2b: 'Empresa (B2B)' };
const SKEPTIC_PREDISPOSITIONS = ['cetico', 'resistente'];

const round1 = (x: number) => Math.round(x * 10) / 10;
const round2 = (x: number) => Math.round(x * 100) / 100;
const pctOf = (count: number, total: number) => (total > 0 ? round1((count / total) * 100) : 0);
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const isT2B = (p: SimulationPersona) => p.intent === 'certeza_sim' || p.intent === 'provavel_sim';

export function attitudeOf(p: SimulationPersona): number {
  return p.attitude ?? ATTITUDE_BY_STANCE[p.stance];
}

export function sentimentOf(p: SimulationPersona): SentimentBucket {
  const a = attitudeOf(p);
  return a >= 1 ? 'positive' : a <= -1 ? 'negative' : 'neutral';
}

export function isV2(p: SimulationPersona): boolean {
  return p.intent != null;
}

export function percentile(values: number[], p: number): number {
  if (!values.length) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const rank = (Math.min(100, Math.max(0, p)) / 100) * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (rank - lo);
}

export function noisePp(n: number): number {
  return n > 0 ? round1(196 * Math.sqrt(0.25 / n)) : 0;
}

export function scoreFrom(t2b: number, pf: number | null, bl: number): number {
  const raw = pf == null
    ? (0.5 * t2b + 0.2 * (1 - bl)) / 0.7
    : 0.5 * t2b + 0.3 * pf + 0.2 * (1 - bl);
  // Snap float noise first: 0.455 vira 0.45499999… e arredondaria pra baixo.
  const score = Math.round(Math.round(raw * 1e6) / 1e4);
  return Math.min(100, Math.max(0, score));
}

export function recommendationFor(score: number): Recommendation {
  if (score >= 60) return 'seguir';
  if (score >= 45) return 'ajustar';
  if (score >= 30) return 'pivotar';
  return 'abandonar';
}

export function ageBandOf(age: number): string {
  if (age < 25) return '18-24';
  if (age < 35) return '25-34';
  if (age < 45) return '35-44';
  if (age < 55) return '45-54';
  if (age < 65) return '55-64';
  return '65+';
}

export function regionOf(uf: string | null): Region | null {
  return uf ? UF_REGION[uf.trim().toUpperCase()] ?? null : null;
}

// ─── Agregados ─────────────────────────────────────────────────────────────

function sentimentCounts(personas: SimulationPersona[]) {
  const c = { positive: 0, neutral: 0, negative: 0 };
  for (const p of personas) c[sentimentOf(p)]++;
  return c;
}

function countMap<T>(items: T[], keyOf: (item: T) => string | null): Map<string, number> {
  const m = new Map<string, number>();
  for (const item of items) {
    const k = keyOf(item);
    if (k != null) m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}

function distOf<K extends string>(keys: readonly K[], labelOf: (k: K) => string, counts: Map<string, number>, total: number): Dist[] {
  return keys.map((key) => {
    const count = counts.get(key) ?? 0;
    return { key, label: labelOf(key), count, pct: pctOf(count, total) };
  });
}

function categoryDist<K extends string>(keys: readonly K[], labels: Record<K, string>, counts: Map<string, number>, total: number): Dist[] {
  return distOf(keys, (k) => labels[k], counts, total)
    .filter((d) => d.count > 0)
    .sort((a, b) => b.count - a.count);
}

function npsOf(personas: SimulationPersona[]): number | null {
  const scores = personas.map((p) => p.nps).filter((v): v is number => v != null);
  if (!scores.length) return null;
  const promoters = scores.filter((s) => s >= 9).length;
  const detractors = scores.filter((s) => s <= 6).length;
  return Math.round(((promoters - detractors) / scores.length) * 100);
}

/** WTP de quem pagaria algo (> 0). Quem não pagaria entra no PF como 0, não na mediana. */
function payersOf(v2: SimulationPersona[]): number[] {
  return v2.map((p) => p.wtpBrl ?? 0).filter((v) => v > 0);
}

function quartiles(values: number[]): { median: number; p25: number; p75: number; count: number } | null {
  if (!values.length) return null;
  return {
    median: round2(percentile(values, 50)),
    p25: round2(percentile(values, 25)),
    p75: round2(percentile(values, 75)),
    count: values.length,
  };
}

function cutOf(key: string, label: string, group: SimulationPersona[]): SegmentCut {
  const v2 = group.filter(isV2);
  const s = sentimentCounts(group);
  const payers = payersOf(v2);
  return {
    key,
    label,
    n: group.length,
    positivePct: pctOf(s.positive, group.length),
    negativePct: pctOf(s.negative, group.length),
    t2bPct: v2.length ? pctOf(v2.filter(isT2B).length, v2.length) : null,
    nps: npsOf(v2),
    wtpMedian: payers.length ? round2(percentile(payers, 50)) : null,
  };
}

function cutsBy(
  personas: SimulationPersona[],
  keyOf: (p: SimulationPersona) => string | null,
  order: readonly string[],
  labelOf: (key: string) => string,
): SegmentCut[] {
  const groups = new Map<string, SimulationPersona[]>();
  for (const p of personas) {
    const k = keyOf(p);
    if (k == null || k === '') continue;
    const g = groups.get(k);
    if (g) g.push(p);
    else groups.set(k, [p]);
  }
  const rank = (k: string) => {
    const i = order.indexOf(k);
    return i === -1 ? order.length : i;
  };
  return Array.from(groups.keys())
    .sort((a, b) => rank(a) - rank(b) || groups.get(b)!.length - groups.get(a)!.length)
    .map((k) => cutOf(k, labelOf(k), groups.get(k)!));
}

function priceCurveOf(wtpAll: number[], tooExpensive: number[], total: number): SimulationMetrics['priceCurve'] {
  const points = wtpAll.concat(tooExpensive).filter((v) => v > 0);
  if (!points.length) return null;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const steps = max > min ? 12 : 1;
  const curve: { price: number; wouldPayPct: number; tooExpensivePct: number }[] = [];
  for (let i = 0; i < steps; i++) {
    const raw = steps === 1 ? min : min + ((max - min) * i) / (steps - 1);
    const price = i === 0 ? min : i === steps - 1 ? max : max - min >= 12 ? Math.round(raw) : round2(raw);
    if (curve.length && curve[curve.length - 1].price === price) continue;
    curve.push({
      price,
      wouldPayPct: pctOf(wtpAll.filter((w) => w >= price).length, total),
      tooExpensivePct: pctOf(tooExpensive.filter((t) => t <= price).length, total),
    });
  }
  return curve;
}

function pickExtremes(cuts: SegmentCut[], n: number, legacy: boolean): { best: SegmentCut | null; worst: SegmentCut | null } {
  const metric = (c: SegmentCut) => (legacy ? c.positivePct : c.t2bPct);
  const minN = Math.max(5, n * 0.05);
  const eligible = cuts.filter((c) => c.n >= minN && metric(c) != null);
  if (eligible.length < 2) return { best: null, worst: null };
  const best = eligible.reduce((acc, c) => (metric(c)! > metric(acc)! ? c : acc));
  const worst = eligible.reduce((acc, c) => (metric(c)! < metric(acc)! ? c : acc));
  if (metric(best) === metric(worst)) return { best: null, worst: null };
  return { best, worst };
}

export function computeMetrics(personas: SimulationPersona[], brief: IdeaBrief | null, segments?: PanelSegment[]): SimulationMetrics {
  const n = personas.length;
  const v2 = personas.filter(isV2);
  const nV2 = v2.length;
  const legacy = n > 0 && nV2 === 0;
  const hasV2 = nV2 > 0;
  const price = brief?.price_brl != null && brief.price_brl > 0 ? brief.price_brl : null;

  const s = sentimentCounts(personas);
  const stance = distOf(STANCES, (k) => capitalize(STANCE_LABEL[k]), countMap(personas, (p) => p.stance), n);

  const t2bCount = v2.filter(isT2B).length;
  const blCount = v2.filter((p) => p.objectionSeverity === 'bloqueante').length;
  const wtpAll = v2.map((p) => p.wtpBrl ?? 0);
  const pfCount = price != null ? wtpAll.filter((w) => w >= price).length : null;

  const npsScores = v2.map((p) => p.nps).filter((v): v is number => v != null);
  const npsHist = npsScores.length ? Array.from({ length: 11 }, (_, i) => npsScores.filter((v) => v === i).length) : null;
  const promoters = npsScores.filter((v) => v >= 9).length;
  const detractors = npsScores.filter((v) => v <= 6).length;

  const wtp = quartiles(payersOf(v2));
  const tooExpensiveValues = v2.map((p) => p.tooExpensiveBrl).filter((v): v is number => v != null && v > 0);
  const tooExpensive = quartiles(tooExpensiveValues);

  const t2b = hasV2 ? t2bCount / nV2 : null;
  const pf = hasV2 && pfCount != null ? pfCount / nV2 : null;
  const bl = hasV2 ? blCount / nV2 : null;
  const score = t2b != null && bl != null ? scoreFrom(t2b, pf, bl) : null;

  const segmentLabel = new Map((segments ?? []).map((seg) => [seg.key, seg.label] as [string, string]));
  const bySegment = cutsBy(personas, (p) => p.segment, (segments ?? []).map((seg) => seg.key), (k) => segmentLabel.get(k) ?? k);
  const { best, worst } = pickExtremes(bySegment, n, legacy);

  const skeptics = personas.filter((p) => p.predisposition != null && SKEPTIC_PREDISPOSITIONS.indexOf(p.predisposition) !== -1);

  return {
    n,
    legacy,
    sentiment: {
      ...s,
      positivePct: pctOf(s.positive, n),
      neutralPct: pctOf(s.neutral, n),
      negativePct: pctOf(s.negative, n),
    },
    stance,
    intent: hasV2 ? distOf(INTENTS, (k) => INTENT_LABEL[k], countMap(v2, (p) => p.intent), nV2) : null,
    t2bPct: hasV2 ? pctOf(t2bCount, nV2) : null,
    nps: npsOf(v2),
    npsDist: npsScores.length ? { promoters, passives: npsScores.length - promoters - detractors, detractors } : null,
    npsHist,
    wtp,
    tooExpensive,
    priceBrl: price,
    pfPct: hasV2 && pfCount != null ? pctOf(pfCount, nV2) : null,
    acceptableRange: wtp && tooExpensive && wtp.p25 < tooExpensive.median ? { low: wtp.p25, high: tooExpensive.median } : null,
    priceCurve: hasV2 ? priceCurveOf(wtpAll, tooExpensiveValues, nV2) : null,
    blPct: hasV2 ? pctOf(blCount, nV2) : null,
    severity: hasV2 ? distOf(SEVERITIES, (k) => SEVERITY_LABEL[k], countMap(v2, (p) => p.objectionSeverity), nV2) : null,
    objections: categoryDist(OBJECTION_CATEGORIES, OBJECTION_LABEL, countMap(v2, (p) => p.objectionCategory), nV2),
    praises: categoryDist(PRAISE_CATEGORIES, PRAISE_LABEL, countMap(v2, (p) => p.praiseCategory), nV2),
    bySegment,
    byAge: cutsBy(personas, (p) => (p.age != null ? ageBandOf(p.age) : null), AGE_BANDS, (k) => (k === '65+' ? '65+ anos' : `${k} anos`)),
    byBand: cutsBy(personas, (p) => p.band, Object.keys(BAND_LABEL), (k) => BAND_LABEL[k] ?? k),
    byRegion: cutsBy(personas, (p) => regionOf(p.uf), REGIONS, (k) => REGION_LABEL[k as Region]),
    byKind: cutsBy(personas, (p) => p.kind, Object.keys(KIND_LABEL), (k) => KIND_LABEL[k] ?? k),
    skepticConversionPct: skeptics.length ? pctOf(skeptics.filter((p) => attitudeOf(p) >= 1).length, skeptics.length) : null,
    noisePp: noisePp(n),
    score,
    scoreParts: t2b != null && bl != null
      ? { t2b: round1(t2b * 100), pf: pf != null ? round1(pf * 100) : null, noBlock: round1((1 - bl) * 100) }
      : null,
    recommendation: score != null ? recommendationFor(score) : null,
    bestSegment: best,
    worstSegment: worst,
  };
}

export function buildMetricsDigest(m: SimulationMetrics, brief: IdeaBrief | null, segments?: PanelSegment[]): MetricsDigest {
  const labelOf = (c: SegmentCut) => segments?.find((s) => s.key === c.key)?.label ?? c.label;
  const shares = (items: Dist[]) => items.map((d) => ({ key: d.key, label: d.label, pct: d.pct }));
  return {
    n: m.n,
    positive_pct: m.sentiment.positivePct,
    neutral_pct: m.sentiment.neutralPct,
    negative_pct: m.sentiment.negativePct,
    t2b_pct: m.t2bPct,
    nps: m.nps,
    wtp_median: m.wtp?.median ?? null,
    too_expensive_median: m.tooExpensive?.median ?? null,
    price_brl: m.priceBrl,
    price_unit: m.priceBrl != null ? brief?.price_unit ?? null : null,
    pf_pct: m.pfPct,
    bl_pct: m.blPct,
    score: m.score,
    recommendation: m.recommendation,
    objection_categories: shares(m.objections),
    praise_categories: shares(m.praises),
    segments: m.bySegment.map((c) => ({ key: c.key, label: labelOf(c), n: c.n, positive_pct: c.positivePct, t2b_pct: c.t2bPct })),
    best_segment: m.bestSegment ? labelOf(m.bestSegment) : null,
    worst_segment: m.worstSegment ? labelOf(m.worstSegment) : null,
    skeptic_conversion_pct: m.skepticConversionPct,
    noise_pp: m.noisePp,
  };
}

// ─── Comparação A/B ────────────────────────────────────────────────────────

export function compareMetrics(a: SimulationMetrics, b: SimulationMetrics, pa?: SimulationPersona[], pb?: SimulationPersona[]): MetricsComparison {
  const noise = Math.max(a.noisePp, b.noisePp);
  // Score é média ponderada de proporções (pesos somam 1) → mesmo teto de ruído; NPS = P − D → até 2×.
  const threshold: Record<MetricDelta['unit'], number | null> = { pct: noise, score: noise, pts: noise * 2, brl: null };

  const delta = (
    key: string,
    label: string,
    va: number | null,
    vb: number | null,
    unit: MetricDelta['unit'],
    higherIsBetter = true,
  ): MetricDelta => {
    const d = va != null && vb != null ? (unit === 'brl' ? round2(vb - va) : round1(vb - va)) : null;
    const t = threshold[unit];
    return { key, label, a: va, b: vb, delta: d, unit, higherIsBetter, withinNoise: d != null && t != null && Math.abs(d) < t };
  };

  const deltas: MetricDelta[] = [
    delta('score', 'Score', a.score, b.score, 'score'),
    delta('positivePct', 'Positivo', a.sentiment.positivePct, b.sentiment.positivePct, 'pct'),
    delta('negativePct', 'Negativo', a.sentiment.negativePct, b.sentiment.negativePct, 'pct', false),
    delta('t2bPct', 'Comprariam (T2B)', a.t2bPct, b.t2bPct, 'pct'),
    delta('nps', 'NPS', a.nps, b.nps, 'pts'),
    delta('pfPct', 'Pagariam o preço (PF)', a.pfPct, b.pfPct, 'pct'),
    delta('blPct', 'Objeção bloqueante', a.blPct, b.blPct, 'pct', false),
    delta('wtpMedian', 'Pagariam (mediana)', a.wtp?.median ?? null, b.wtp?.median ?? null, 'brl'),
  ];

  let paired: MetricsComparison['paired'] = null;
  if (pa && pb) {
    const bySlot = new Map<number, SimulationPersona>();
    for (const p of pa) if (p.slotNo != null) bySlot.set(p.slotNo, p);
    const counts = { matched: 0, improved: 0, worsened: 0, same: 0 };
    for (const p of pb) {
      const prev = p.slotNo != null ? bySlot.get(p.slotNo) : undefined;
      if (!prev) continue;
      counts.matched++;
      const diff = attitudeOf(p) - attitudeOf(prev);
      if (diff > 0) counts.improved++;
      else if (diff < 0) counts.worsened++;
      else counts.same++;
    }
    if (counts.matched) paired = counts;
  }

  return { deltas, paired, noisePp: noise };
}

// ─── Filtro / amostragem ───────────────────────────────────────────────────

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const has = <T>(list: T[] | undefined, value: T | null) => !list || !list.length || (value != null && list.indexOf(value) !== -1);

function haystackOf(p: SimulationPersona): string {
  return fold([
    p.name, p.occupation, p.city, p.uf, p.segment?.replace(/-/g, ' '), p.bio, p.reactionText,
    p.profile?.archetype, p.profile?.main_pain, p.profile?.objection, p.profile?.praise,
  ].filter(Boolean).join(' \n '));
}

export function filterPersonas(personas: SimulationPersona[], f: PersonaFilter): SimulationPersona[] {
  const terms = f.search ? fold(f.search).split(/\s+/).filter(Boolean) : [];
  return personas.filter((p) => {
    if (!has(f.stances, p.stance)) return false;
    if (!has(f.sentiments, sentimentOf(p))) return false;
    if (!has(f.segments, p.segment)) return false;
    if (!has(f.bands, p.band)) return false;
    if (!has(f.regions, regionOf(p.uf))) return false;
    if (!has(f.kinds, p.kind)) return false;
    if (!has(f.intents, p.intent)) return false;
    if (f.ageMin != null && (p.age == null || p.age < f.ageMin)) return false;
    if (f.ageMax != null && (p.age == null || p.age > f.ageMax)) return false;
    if (f.wtpMin != null || f.wtpMax != null) {
      const wtp = p.wtpBrl ?? (isV2(p) ? 0 : null);
      if (wtp == null) return false;
      if (f.wtpMin != null && wtp < f.wtpMin) return false;
      if (f.wtpMax != null && wtp > f.wtpMax) return false;
    }
    if (terms.length) {
      const hay = haystackOf(p);
      if (terms.some((t) => hay.indexOf(t) === -1)) return false;
    }
    return true;
  });
}

function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: T[], rand: () => number): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

/** Ordem canônica (independe da ordem de entrada) pra a semente ser reprodutível. */
function canonical(personas: SimulationPersona[]): SimulationPersona[] {
  return personas.slice().sort((a, b) =>
    (a.slotNo ?? Number.MAX_SAFE_INTEGER) - (b.slotNo ?? Number.MAX_SAFE_INTEGER) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function largestRemainder(sizes: number[], k: number): number[] {
  const total = sizes.reduce((s, v) => s + v, 0);
  const raw = sizes.map((s) => (s * k) / total);
  const out = raw.map((r) => Math.floor(r));
  let left = k - out.reduce((s, v) => s + v, 0);
  const order = raw.map((r, i) => ({ i, rem: r - out[i] })).sort((x, y) => y.rem - x.rem || x.i - y.i);
  for (const { i } of order) {
    if (left <= 0) break;
    out[i]++;
    left--;
  }
  return out;
}

export function stratifiedSample(personas: SimulationPersona[], k: number, seed: number): SimulationPersona[] {
  if (k <= 0) return [];
  if (k >= personas.length) return personas.slice();
  const strata = new Map<string, SimulationPersona[]>();
  for (const p of canonical(personas)) {
    const key = `${p.segment ?? ''}|${sentimentOf(p)}`;
    const g = strata.get(key);
    if (g) g.push(p);
    else strata.set(key, [p]);
  }
  const keys = Array.from(strata.keys()).sort();
  const alloc = largestRemainder(keys.map((key) => strata.get(key)!.length), k);
  const rand = seededRandom(seed);
  const picked = new Set<string>();
  keys.forEach((key, i) => {
    for (const p of shuffle(strata.get(key)!, rand).slice(0, alloc[i])) picked.add(p.id);
  });
  return personas.filter((p) => picked.has(p.id));
}

/** Intercala segmentos: o melhor de cada segmento primeiro, depois o 2º de cada… (pool já vem ordenado). */
function spreadBySegment(pool: SimulationPersona[]): SimulationPersona[] {
  const groups = new Map<string, SimulationPersona[]>();
  for (const p of pool) {
    const key = p.segment ?? '';
    const g = groups.get(key);
    if (g) g.push(p);
    else groups.set(key, [p]);
  }
  const lists = Array.from(groups.values());
  const out: SimulationPersona[] = [];
  for (let round = 0; out.length < pool.length; round++) {
    for (const list of lists) if (round < list.length) out.push(list[round]);
  }
  return out;
}

export function pickDebateParticipants(personas: SimulationPersona[], perSide: number, seed: number): DebateParticipant[] {
  const ordered = shuffle(canonical(personas), seededRandom(seed));
  const used = new Set<string>();
  const pick = (tiers: ((attitude: number) => boolean)[], direction: 1 | -1) => {
    const chosen: SimulationPersona[] = [];
    for (const inTier of tiers) {
      const pool = ordered
        .filter((p) => !used.has(p.id) && inTier(attitudeOf(p)))
        .sort((a, b) => direction * (attitudeOf(b) - attitudeOf(a)));
      for (const p of spreadBySegment(pool)) {
        if (chosen.length >= perSide) return chosen;
        chosen.push(p);
        used.add(p.id);
      }
    }
    return chosen;
  };
  const pro = pick([(a) => a >= 1, (a) => a === 0], 1);
  const contra = pick([(a) => a <= -1, (a) => a === 0], -1);

  const out: DebateParticipant[] = [];
  for (let i = 0; i < Math.max(pro.length, contra.length); i++) {
    if (pro[i]) out.push({ personaId: pro[i].id, side: 'pro' });
    if (contra[i]) out.push({ personaId: contra[i].id, side: 'contra' });
  }
  return out;
}

// ─── Formatação ────────────────────────────────────────────────────────────

const fmtNumber = (n: number, minDigits: number, maxDigits: number) =>
  n.toLocaleString('pt-BR', { minimumFractionDigits: minDigits, maximumFractionDigits: maxDigits });

export function fmtPct(n: number | null, digits = 0): string {
  return n == null ? '—' : `${fmtNumber(n, 0, digits)}%`;
}

export function fmtBRL(n: number | null): string {
  if (n == null) return '—';
  const whole = Math.abs(n - Math.round(n)) < 0.005;
  return `R$ ${whole ? fmtNumber(Math.round(n), 0, 0) : fmtNumber(n, 2, 2)}`;
}

export function fmtSigned(n: number | null, unit?: string): string {
  if (n == null) return '—';
  const r = round1(n);
  const sign = r > 0 ? '+' : r < 0 ? '−' : '';
  const suffix = unit ? (unit === '%' ? '%' : ` ${unit}`) : '';
  return `${sign}${fmtNumber(Math.abs(r), 0, 1)}${suffix}`;
}
