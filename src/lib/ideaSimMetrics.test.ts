import { describe, it, expect } from 'vitest';
import {
  STANCE_BY_ATTITUDE,
  type IdeaBrief,
  type Intent,
  type ObjectionSeverity,
  type PanelSegment,
  type SimulationPersona,
} from '@/lib/ideaSimModel';
import {
  ageBandOf,
  attitudeOf,
  buildMetricsDigest,
  compareMetrics,
  computeMetrics,
  filterPersonas,
  fmtBRL,
  fmtPct,
  fmtSigned,
  noisePp,
  percentile,
  pickDebateParticipants,
  recommendationFor,
  regionOf,
  scoreFrom,
  sentimentOf,
  stratifiedSample,
} from '@/lib/ideaSimMetrics';

let seq = 0;

function persona(over: Partial<SimulationPersona> = {}): SimulationPersona {
  seq++;
  const attitude = over.attitude === undefined ? 0 : over.attitude;
  return {
    id: `p-${seq}`,
    slotNo: seq,
    name: `Pessoa ${seq}`,
    bio: null,
    stance: attitude == null ? 'neutral' : STANCE_BY_ATTITUDE[String(attitude)],
    reactionText: null,
    createdAt: '2026-12-10T12:00:00Z',
    kind: 'b2c',
    segment: 'autonomos',
    age: 34,
    uf: 'SP',
    city: 'São Paulo',
    band: 'C',
    occupation: 'Eletricista',
    predisposition: 'neutro',
    attitude,
    intent: 'talvez',
    nps: 7,
    wtpBrl: null,
    tooExpensiveBrl: null,
    objectionCategory: 'preco',
    objectionSeverity: 'contornavel',
    praiseCategory: 'praticidade',
    profile: null,
    ...over,
  };
}

function legacyPersona(stance: SimulationPersona['stance'], over: Partial<SimulationPersona> = {}): SimulationPersona {
  return persona({
    stance, attitude: null, intent: null, nps: null, kind: null, segment: null, age: null, uf: null, city: null,
    band: null, occupation: null, predisposition: null, objectionCategory: null, objectionSeverity: null,
    praiseCategory: null, ...over,
  });
}

const BRIEF: IdeaBrief = {
  title: 'Agenda fácil', one_liner: 'Agenda por WhatsApp pra autônomos', problem: '', solution: '',
  target_audience: '', business_model: '', price_brl: 50, price_unit: 'mes', differentials: [], competitors: [],
  assumptions: [], region: 'Brasil',
};
const NO_PRICE: IdeaBrief = { ...BRIEF, price_brl: null, price_unit: null };

/** Painel v2 com contagens exatas de T2B, PF (wtp ≥ 50) e BL. */
function panel(n: number, t2b: number, pf: number, bl: number): SimulationPersona[] {
  return Array.from({ length: n }, (_, i) => persona({
    intent: (i < t2b ? 'provavel_sim' : 'talvez') as Intent,
    wtpBrl: i < pf ? 60 : i % 2 ? 10 : null,
    objectionSeverity: (i >= n - bl ? 'bloqueante' : 'contornavel') as ObjectionSeverity,
  }));
}

describe('primitivas', () => {
  it('attitude/sentimento com fallback pela postura', () => {
    expect(attitudeOf(persona({ attitude: -2 }))).toBe(-2);
    expect(attitudeOf(legacyPersona('loves'))).toBe(2);
    expect(sentimentOf(persona({ attitude: 1 }))).toBe('positive');
    expect(sentimentOf(persona({ attitude: 0 }))).toBe('neutral');
    expect(sentimentOf(legacyPersona('skeptical'))).toBe('negative');
  });

  it('percentile com interpolação linear', () => {
    expect(percentile([], 50)).toBe(0);
    expect(percentile([10], 25)).toBe(10);
    expect(percentile([4, 1, 3, 2], 50)).toBe(2.5);
    expect(percentile([1, 2, 3, 4, 5], 25)).toBe(2);
    expect(percentile([10, 20], 75)).toBe(17.5);
    expect(percentile([3, 9, 1], 0)).toBe(1);
    expect(percentile([3, 9, 1], 100)).toBe(9);
  });

  it('ruído ±pp', () => {
    expect(noisePp(200)).toBe(6.9);
    expect(noisePp(100)).toBe(9.8);
    expect(noisePp(0)).toBe(0);
  });

  it('score: fórmulas com e sem preço + faixas', () => {
    expect(scoreFrom(0.42, 0.35, 0.3)).toBe(46);
    expect(scoreFrom(0.6, 0.7, 0.05)).toBe(70);
    expect(scoreFrom(0.15, 0.2, 0.5)).toBe(24);
    expect(scoreFrom(0.42, null, 0.3)).toBe(50);
    expect(scoreFrom(1, 1, 0)).toBe(100);
    expect(scoreFrom(0, 0, 1)).toBe(0);
    expect(recommendationFor(60)).toBe('seguir');
    expect(recommendationFor(59)).toBe('ajustar');
    expect(recommendationFor(45)).toBe('ajustar');
    expect(recommendationFor(44)).toBe('pivotar');
    expect(recommendationFor(30)).toBe('pivotar');
    expect(recommendationFor(29)).toBe('abandonar');
  });

  it('faixa etária e região', () => {
    expect(ageBandOf(18)).toBe('18-24');
    expect(ageBandOf(25)).toBe('25-34');
    expect(ageBandOf(64)).toBe('55-64');
    expect(ageBandOf(71)).toBe('65+');
    expect(regionOf('ba')).toBe('NE');
    expect(regionOf('DF')).toBe('CO');
    expect(regionOf(null)).toBeNull();
    expect(regionOf('XX')).toBeNull();
  });
});

describe('computeMetrics', () => {
  it('buckets de sentimento e postura somam n', () => {
    const personas = [2, 2, 1, 1, 1, 0, 0, -1, -2, -2].map((a) => persona({ attitude: a }));
    const m = computeMetrics(personas, BRIEF);
    expect(m.n).toBe(10);
    expect(m.sentiment.positive + m.sentiment.neutral + m.sentiment.negative).toBe(10);
    expect(m.sentiment).toMatchObject({ positive: 5, neutral: 2, negative: 3, positivePct: 50, neutralPct: 20, negativePct: 30 });
    expect(m.stance.map((d) => d.key)).toEqual(['loves', 'curious', 'neutral', 'skeptical', 'hates']);
    expect(m.stance.reduce((s, d) => s + d.count, 0)).toBe(10);
    expect(m.stance[0]).toMatchObject({ label: 'Amou', count: 2, pct: 20 });
  });

  it('T2B, intenção e NPS clássico', () => {
    const personas = [
      ...[10, 9, 9].map((nps) => persona({ nps, intent: 'certeza_sim' })),
      ...[8, 7].map((nps) => persona({ nps, intent: 'provavel_sim' })),
      ...[6, 5, 3, 0, 6].map((nps) => persona({ nps, intent: 'provavel_nao' })),
    ];
    const m = computeMetrics(personas, BRIEF);
    expect(m.t2bPct).toBe(50);
    expect(m.intent!.map((d) => d.count)).toEqual([3, 2, 0, 5, 0]);
    expect(m.npsDist).toEqual({ promoters: 3, passives: 2, detractors: 5 });
    expect(m.nps).toBe(-20);
    expect(m.npsHist).toEqual([1, 0, 0, 1, 0, 1, 2, 1, 1, 2, 1]);
  });

  it('PF conta wtp null como 0 e WTP usa só quem pagaria', () => {
    const personas = [
      persona({ wtpBrl: 80, tooExpensiveBrl: 120 }),
      persona({ wtpBrl: 50, tooExpensiveBrl: 90 }),
      persona({ wtpBrl: 30, tooExpensiveBrl: 60 }),
      persona({ wtpBrl: 20, tooExpensiveBrl: 40 }),
      persona({ wtpBrl: null }),
    ];
    const m = computeMetrics(personas, BRIEF);
    expect(m.pfPct).toBe(40);
    expect(m.priceBrl).toBe(50);
    expect(m.wtp).toEqual({ median: 40, p25: 27.5, p75: 57.5, count: 4 });
    expect(m.tooExpensive).toEqual({ median: 75, p25: 55, p75: 97.5, count: 4 });
    expect(m.acceptableRange).toEqual({ low: 27.5, high: 75 });

    const curve = m.priceCurve!;
    expect(curve[0]).toEqual({ price: 20, wouldPayPct: 80, tooExpensivePct: 0 });
    expect(curve[curve.length - 1]).toEqual({ price: 120, wouldPayPct: 0, tooExpensivePct: 80 });
    expect(curve.length).toBeGreaterThan(8);
  });

  it('score nos 3 exemplos de referência', () => {
    const cases: [number, number, number, number, string][] = [
      [42, 35, 30, 46, 'ajustar'],
      [60, 70, 5, 70, 'seguir'],
      [15, 20, 50, 24, 'abandonar'],
    ];
    for (const [t2b, pf, bl, score, rec] of cases) {
      const m = computeMetrics(panel(100, t2b, pf, bl), BRIEF);
      expect(m.t2bPct).toBe(t2b);
      expect(m.pfPct).toBe(pf);
      expect(m.blPct).toBe(bl);
      expect(m.score).toBe(score);
      expect(m.recommendation).toBe(rec);
      expect(m.scoreParts).toEqual({ t2b, pf, noBlock: 100 - bl });
    }
  });

  it('sem preço na ficha: PF null e score renormalizado', () => {
    const m = computeMetrics(panel(100, 42, 35, 30), NO_PRICE);
    expect(m.priceBrl).toBeNull();
    expect(m.pfPct).toBeNull();
    expect(m.score).toBe(50);
    expect(m.recommendation).toBe('ajustar');
    expect(m.scoreParts).toEqual({ t2b: 42, pf: null, noBlock: 70 });
  });

  it('legado (só stance): legacy true e métricas v2 nulas', () => {
    const personas = (['loves', 'loves', 'curious', 'neutral', 'skeptical', 'hates'] as const).map((s) => legacyPersona(s));
    const m = computeMetrics(personas, null);
    expect(m.legacy).toBe(true);
    expect(m.sentiment).toMatchObject({ positive: 3, neutral: 1, negative: 2 });
    expect(m.score).toBeNull();
    expect(m.recommendation).toBeNull();
    expect(m.scoreParts).toBeNull();
    expect(m.intent).toBeNull();
    expect(m.t2bPct).toBeNull();
    expect(m.nps).toBeNull();
    expect(m.wtp).toBeNull();
    expect(m.pfPct).toBeNull();
    expect(m.blPct).toBeNull();
    expect(m.priceCurve).toBeNull();
    expect(m.objections).toEqual([]);
    expect(m.bySegment).toEqual([]);
  });

  it('vazio não é legado', () => {
    const m = computeMetrics([], BRIEF);
    expect(m.legacy).toBe(false);
    expect(m.score).toBeNull();
    expect(m.sentiment.positivePct).toBe(0);
  });

  it('objeções/elogios desc por count, pct sobre v2', () => {
    const personas = [
      persona({ objectionCategory: 'confianca', praiseCategory: 'economia' }),
      persona({ objectionCategory: 'confianca' }),
      persona({ objectionCategory: 'confianca' }),
      persona({ objectionCategory: 'preco' }),
      legacyPersona('hates'),
    ];
    const m = computeMetrics(personas, BRIEF);
    expect(m.objections).toEqual([
      { key: 'confianca', label: 'Confiança', count: 3, pct: 75 },
      { key: 'preco', label: 'Preço', count: 1, pct: 25 },
    ]);
    expect(m.praises[0]).toMatchObject({ key: 'praticidade', count: 3 });
  });

  it('cortes, melhor/pior segmento e conversão de céticos', () => {
    const segments: PanelSegment[] = [
      { key: 'autonomos', label: 'Autônomos', kind: 'b2c', share: 0.5, description: '', occupations: [] },
      { key: 'saloes', label: 'Donos de salão', kind: 'b2b', share: 0.5, description: '', occupations: [] },
    ];
    const personas = [
      ...Array.from({ length: 10 }, (_, i) => persona({ segment: 'saloes', kind: 'b2b', band: 'MEI', uf: 'BA', age: 41, intent: i < 6 ? 'provavel_sim' : 'talvez', attitude: i < 6 ? 1 : 0 })),
      ...Array.from({ length: 10 }, (_, i) => persona({ segment: 'autonomos', intent: i < 2 ? 'certeza_sim' : 'provavel_nao', attitude: i < 2 ? 2 : -1, predisposition: 'cetico' })),
      persona({ segment: 'outros' }),
    ];
    const m = computeMetrics(personas, BRIEF, segments);
    expect(m.bySegment.map((c) => c.key)).toEqual(['autonomos', 'saloes', 'outros']);
    expect(m.bySegment[1]).toMatchObject({ label: 'Donos de salão', n: 10, positivePct: 60, t2bPct: 60 });
    expect(m.bestSegment!.key).toBe('saloes');
    expect(m.worstSegment!.key).toBe('autonomos');
    expect(m.byRegion.map((c) => c.key)).toEqual(['NE', 'SE']);
    expect(m.byRegion[0].label).toBe('Nordeste');
    expect(m.byBand.map((c) => c.label)).toEqual(['Classe C', 'MEI']);
    expect(m.byKind.map((c) => c.n)).toEqual([11, 10]);
    expect(m.byAge.map((c) => c.key)).toEqual(['25-34', '35-44']);
    expect(m.skepticConversionPct).toBe(20);
  });
});

describe('buildMetricsDigest', () => {
  it('resume as métricas com rótulos de segmento', () => {
    const personas = [
      ...Array.from({ length: 6 }, () => persona({ segment: 'a', intent: 'provavel_sim', attitude: 1, wtpBrl: 70 })),
      ...Array.from({ length: 6 }, () => persona({ segment: 'b', intent: 'provavel_nao', attitude: -1, objectionSeverity: 'bloqueante' })),
    ];
    const segments: PanelSegment[] = [
      { key: 'a', label: 'Segmento A', kind: 'b2c', share: 0.5, description: '', occupations: [] },
      { key: 'b', label: 'Segmento B', kind: 'b2c', share: 0.5, description: '', occupations: [] },
    ];
    const m = computeMetrics(personas, BRIEF);
    const d = buildMetricsDigest(m, BRIEF, segments);
    expect(d).toMatchObject({
      n: 12, positive_pct: 50, negative_pct: 50, t2b_pct: 50, pf_pct: 50, bl_pct: 50,
      price_brl: 50, price_unit: 'mes', wtp_median: 70, score: m.score, recommendation: m.recommendation,
      best_segment: 'Segmento A', worst_segment: 'Segmento B', noise_pp: m.noisePp,
    });
    expect(d.segments).toEqual([
      { key: 'a', label: 'Segmento A', n: 6, positive_pct: 100, t2b_pct: 100 },
      { key: 'b', label: 'Segmento B', n: 6, positive_pct: 0, t2b_pct: 0 },
    ]);
    expect(d.objection_categories).toEqual([{ key: 'preco', label: 'Preço', pct: 100 }]);
    expect(buildMetricsDigest(computeMetrics(personas, NO_PRICE), NO_PRICE).price_unit).toBeNull();
  });
});

describe('compareMetrics', () => {
  it('deltas, ruído e pareamento por slotNo', () => {
    const pa = Array.from({ length: 10 }, (_, i) => persona({ slotNo: i + 1, attitude: 0 }));
    const pb = [
      ...[1, 2, 3, 4].map((slotNo) => persona({ slotNo, attitude: 1, intent: 'provavel_sim' })),
      ...[5, 6].map((slotNo) => persona({ slotNo, attitude: -1 })),
      ...[7, 8, 9, 10].map((slotNo) => persona({ slotNo, attitude: 0 })),
      persona({ slotNo: 99, attitude: 2 }),
    ];
    const ma = computeMetrics(pa, BRIEF);
    const mb = computeMetrics(pb, BRIEF);
    const c = compareMetrics(ma, mb, pa, pb);
    expect(c.paired).toEqual({ matched: 10, improved: 4, worsened: 2, same: 4 });
    expect(c.noisePp).toBe(Math.max(ma.noisePp, mb.noisePp));

    const pos = c.deltas.find((d) => d.key === 'positivePct')!;
    expect(pos.delta).toBe(45.5);
    expect(pos.withinNoise).toBe(false);
    expect(c.deltas.find((d) => d.key === 'negativePct')!.higherIsBetter).toBe(false);
    expect(c.deltas.map((d) => d.key)).toEqual(['score', 'positivePct', 'negativePct', 't2bPct', 'nps', 'pfPct', 'blPct', 'wtpMedian']);
    expect(c.deltas.find((d) => d.key === 'wtpMedian')!.delta).toBeNull();

    const big = computeMetrics(panel(200, 84, 70, 60), BRIEF);
    const near = computeMetrics(panel(200, 92, 70, 60), BRIEF);
    const t2b = compareMetrics(big, near).deltas.find((d) => d.key === 't2bPct')!;
    expect(t2b.delta).toBe(4);
    expect(t2b.withinNoise).toBe(true);
    expect(compareMetrics(big, near).paired).toBeNull();
  });
});

describe('filterPersonas', () => {
  const people = [
    persona({ name: 'Maria Souza', occupation: 'Manicure', attitude: 2, segment: 'saloes', band: 'B', uf: 'BA', kind: 'b2c', intent: 'certeza_sim', age: 28, wtpBrl: 40 }),
    persona({ name: 'João Pereira', occupation: 'Dono de oficina', attitude: -1, segment: 'oficinas', band: 'MEI', uf: 'RS', kind: 'b2b', intent: 'provavel_nao', age: 52, wtpBrl: null }),
    persona({ name: 'Ana Lúcia', occupation: 'Cabeleireira', attitude: 0, segment: 'saloes', band: 'C', uf: 'SP', kind: 'b2c', intent: 'talvez', age: 45, wtpBrl: 15 }),
    legacyPersona('loves', { name: 'Legado Silva' }),
  ];
  const ids = (f: Parameters<typeof filterPersonas>[1]) => filterPersonas(people, f).map((p) => p.name);

  it('filtro vazio devolve todos', () => {
    expect(ids({})).toHaveLength(4);
    expect(ids({ stances: [], segments: [] })).toHaveLength(4);
  });

  it('por campos combinados', () => {
    expect(ids({ sentiments: ['positive'] })).toEqual(['Maria Souza', 'Legado Silva']);
    expect(ids({ stances: ['skeptical'] })).toEqual(['João Pereira']);
    expect(ids({ segments: ['saloes'], bands: ['C'] })).toEqual(['Ana Lúcia']);
    expect(ids({ regions: ['NE', 'S'] })).toEqual(['Maria Souza', 'João Pereira']);
    expect(ids({ kinds: ['b2b'] })).toEqual(['João Pereira']);
    expect(ids({ intents: ['certeza_sim', 'talvez'] })).toEqual(['Maria Souza', 'Ana Lúcia']);
    expect(ids({ ageMin: 30, ageMax: 50 })).toEqual(['Ana Lúcia']);
    expect(ids({ wtpMax: 20 })).toEqual(['João Pereira', 'Ana Lúcia']);
    expect(ids({ wtpMin: 10, sentiments: ['neutral', 'positive'] })).toEqual(['Maria Souza', 'Ana Lúcia']);
  });

  it('busca sem acento e por vários termos', () => {
    expect(ids({ search: 'joao' })).toEqual(['João Pereira']);
    expect(ids({ search: 'LUCIA cabeleireira' })).toEqual(['Ana Lúcia']);
    expect(ids({ search: 'oficina' })).toEqual(['João Pereira']);
    expect(ids({ search: '   ' })).toHaveLength(4);
  });
});

describe('stratifiedSample', () => {
  const strata: [string, number, number][] = [
    ['grande', 1, 40], ['grande', 0, 35], ['grande', -1, 75],
    ['pequeno', 1, 10], ['pequeno', 0, 15], ['pequeno', -1, 25],
  ];
  const population = strata.flatMap(([segment, attitude, count]) =>
    Array.from({ length: count }, () => persona({ segment, attitude })));

  it('determinístico para a mesma semente', () => {
    const a = stratifiedSample(population, 30, 42).map((p) => p.id);
    expect(a).toHaveLength(30);
    expect(stratifiedSample(population.slice().reverse(), 30, 42).map((p) => p.id).sort()).toEqual(a.slice().sort());
    expect(stratifiedSample(population, 30, 7).map((p) => p.id)).not.toEqual(a);
    expect(new Set(a).size).toBe(30);
  });

  it('proporcional por segmento × sentimento', () => {
    const s = stratifiedSample(population, 40, 1);
    expect(s.filter((p) => p.segment === 'grande')).toHaveLength(30);
    expect(s.filter((p) => p.segment === 'pequeno')).toHaveLength(10);
    expect(s.filter((p) => p.segment === 'grande' && sentimentOf(p) === 'positive')).toHaveLength(8);
    expect(s.filter((p) => p.segment === 'pequeno' && sentimentOf(p) === 'neutral')).toHaveLength(3);
    expect(s.filter((p) => sentimentOf(p) === 'negative')).toHaveLength(20);
  });

  it('k ≥ n devolve todos; k ≤ 0 nenhum', () => {
    expect(stratifiedSample(population.slice(0, 5), 10, 1)).toHaveLength(5);
    expect(stratifiedSample(population, 0, 1)).toEqual([]);
  });
});

describe('pickDebateParticipants', () => {
  const crowd = [
    ...Array.from({ length: 6 }, () => persona({ segment: 'a', attitude: 2 })),
    ...Array.from({ length: 3 }, () => persona({ segment: 'b', attitude: 1 })),
    ...Array.from({ length: 4 }, () => persona({ segment: 'a', attitude: -2 })),
    ...Array.from({ length: 3 }, () => persona({ segment: 'c', attitude: -1 })),
    ...Array.from({ length: 4 }, () => persona({ segment: 'c', attitude: 0 })),
  ];
  const byId = new Map(crowd.map((p) => [p.id, p]));

  it('pró positivos, contra negativos, espalhados e sem repetir', () => {
    const ps = pickDebateParticipants(crowd, 6, 3);
    const pro = ps.filter((p) => p.side === 'pro').map((p) => byId.get(p.personaId)!);
    const contra = ps.filter((p) => p.side === 'contra').map((p) => byId.get(p.personaId)!);
    expect(pro).toHaveLength(6);
    expect(contra).toHaveLength(6);
    expect(new Set(ps.map((p) => p.personaId)).size).toBe(12);
    expect(pro.every((p) => attitudeOf(p) >= 1)).toBe(true);
    expect(contra.every((p) => attitudeOf(p) <= -1)).toBe(true);
    expect(new Set(pro.map((p) => p.segment)).size).toBe(2);
    expect(new Set(contra.map((p) => p.segment)).size).toBe(2);
    expect(ps[0].side).toBe('pro');
    expect(ps[1].side).toBe('contra');
  });

  it('completa com neutros sem colocar a mesma pessoa dos dois lados', () => {
    const few = [persona({ attitude: 2 }), persona({ attitude: -2 }), persona({ attitude: 0 }), persona({ attitude: 0 })];
    const ps = pickDebateParticipants(few, 2, 9);
    expect(ps).toHaveLength(4);
    expect(new Set(ps.map((p) => p.personaId)).size).toBe(4);
  });

  it('determinístico pela semente', () => {
    expect(pickDebateParticipants(crowd, 3, 11)).toEqual(pickDebateParticipants(crowd, 3, 11));
  });
});

describe('formatação', () => {
  it('pct, BRL e sinal', () => {
    expect(fmtPct(42)).toBe('42%');
    expect(fmtPct(42.46, 1)).toBe('42,5%');
    expect(fmtPct(null)).toBe('—');
    expect(fmtBRL(19)).toBe('R$ 19');
    expect(fmtBRL(19.9)).toBe('R$ 19,90');
    expect(fmtBRL(1200)).toBe('R$ 1.200');
    expect(fmtBRL(null)).toBe('—');
    expect(fmtSigned(6, 'pp')).toBe('+6 pp');
    expect(fmtSigned(-3)).toBe('−3');
    expect(fmtSigned(2.5, '%')).toBe('+2,5%');
    expect(fmtSigned(-0.02, 'pp')).toBe('0 pp');
    expect(fmtSigned(null)).toBe('—');
  });
});
