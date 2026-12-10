/**
 * Simulador de Ideias v2 — modelo de domínio compartilhado (tipos + rótulos).
 *
 * Fonte única dos tipos usados pelas libs puras (slots/métricas/export), pelo
 * service (src/services/ideaSimulator.ts) e pela UI (src/components/simulator).
 * As Edge Functions (Deno) não importam de src/: elas duplicam as listas de
 * enum em supabase/functions/_shared/sim.ts — mantenha as duas em sincronia.
 */

// ─── Enums ─────────────────────────────────────────────────────────────────

export type Stance = 'loves' | 'hates' | 'skeptical' | 'curious' | 'neutral';
export type SimStatus = 'draft' | 'pending' | 'running' | 'synthesizing' | 'done' | 'error' | 'canceled';
export type PersonaKind = 'b2c' | 'b2b';
export type Intent = 'certeza_sim' | 'provavel_sim' | 'talvez' | 'provavel_nao' | 'certeza_nao';
export type ObjectionCategory = 'preco' | 'confianca' | 'ja_existe' | 'nao_preciso' | 'complexidade' | 'privacidade' | 'timing' | 'outro';
export type PraiseCategory = 'valor' | 'praticidade' | 'economia' | 'inovacao' | 'confianca' | 'outro';
export type ObjectionSeverity = 'nenhuma' | 'contornavel' | 'bloqueante';
export type Predisposition = 'entusiasta' | 'aberto' | 'neutro' | 'cetico' | 'resistente';
export type Audience = 'cliente' | 'interno';
export type Recommendation = 'seguir' | 'ajustar' | 'pivotar' | 'abandonar';
export type PriceUnit = 'mes' | 'ano' | 'unico' | 'uso';
export type Region = 'N' | 'NE' | 'CO' | 'SE' | 'S';
export type Harshness = 'amigavel' | 'realista' | 'duro';
export type PanelAudience = 'b2c' | 'b2b' | 'misto';
export type SentimentBucket = 'positive' | 'neutral' | 'negative';

export const STANCES: Stance[] = ['loves', 'curious', 'neutral', 'skeptical', 'hates'];
export const INTENTS: Intent[] = ['certeza_sim', 'provavel_sim', 'talvez', 'provavel_nao', 'certeza_nao'];
export const OBJECTION_CATEGORIES: ObjectionCategory[] = ['preco', 'confianca', 'ja_existe', 'nao_preciso', 'complexidade', 'privacidade', 'timing', 'outro'];
export const PRAISE_CATEGORIES: PraiseCategory[] = ['valor', 'praticidade', 'economia', 'inovacao', 'confianca', 'outro'];
export const SEVERITIES: ObjectionSeverity[] = ['nenhuma', 'contornavel', 'bloqueante'];
export const PREDISPOSITIONS: Predisposition[] = ['entusiasta', 'aberto', 'neutro', 'cetico', 'resistente'];
export const REGIONS: Region[] = ['N', 'NE', 'CO', 'SE', 'S'];

// ─── Rótulos PT-BR ─────────────────────────────────────────────────────────

export const STANCE_LABEL: Record<Stance, string> = {
  loves: 'amou', curious: 'curioso', neutral: 'neutro', skeptical: 'cético', hates: 'odiou',
};
export const INTENT_LABEL: Record<Intent, string> = {
  certeza_sim: 'Com certeza compraria',
  provavel_sim: 'Provavelmente compraria',
  talvez: 'Talvez',
  provavel_nao: 'Provavelmente não',
  certeza_nao: 'Com certeza não',
};
export const OBJECTION_LABEL: Record<ObjectionCategory, string> = {
  preco: 'Preço', confianca: 'Confiança', ja_existe: 'Já existe', nao_preciso: 'Não preciso',
  complexidade: 'Complexidade', privacidade: 'Privacidade', timing: 'Momento', outro: 'Outro',
};
export const PRAISE_LABEL: Record<PraiseCategory, string> = {
  valor: 'Valor', praticidade: 'Praticidade', economia: 'Economia', inovacao: 'Inovação', confianca: 'Confiança', outro: 'Outro',
};
export const SEVERITY_LABEL: Record<ObjectionSeverity, string> = {
  nenhuma: 'Nenhuma', contornavel: 'Contornável', bloqueante: 'Bloqueante',
};
export const PREDISPOSITION_LABEL: Record<Predisposition, string> = {
  entusiasta: 'Entusiasta', aberto: 'Aberto', neutro: 'Neutro', cetico: 'Cético', resistente: 'Resistente',
};
export const REGION_LABEL: Record<Region, string> = {
  N: 'Norte', NE: 'Nordeste', CO: 'Centro-Oeste', SE: 'Sudeste', S: 'Sul',
};
export const RECOMMENDATION_LABEL: Record<Recommendation, string> = {
  seguir: 'Seguir', ajustar: 'Ajustar', pivotar: 'Pivotar', abandonar: 'Abandonar',
};
export const PRICE_UNIT_LABEL: Record<PriceUnit, string> = {
  mes: '/mês', ano: '/ano', unico: 'pagamento único', uso: '/uso',
};
export const HARSHNESS_LABEL: Record<Harshness, string> = {
  amigavel: 'Amigável', realista: 'Realista', duro: 'Duro',
};

/** Atitude (-2..2) → postura exibida. Mesma regra da Edge Function. */
export const STANCE_BY_ATTITUDE: Record<string, Stance> = {
  '2': 'loves', '1': 'curious', '0': 'neutral', '-1': 'skeptical', '-2': 'hates',
};
/** Postura → atitude (fallback de simulações antigas, sem `attitude`). */
export const ATTITUDE_BY_STANCE: Record<Stance, number> = {
  loves: 2, curious: 1, neutral: 0, skeptical: -1, hates: -2,
};

/** UF → região (IBGE). */
export const UF_REGION: Record<string, Region> = {
  AC: 'N', AM: 'N', AP: 'N', PA: 'N', RO: 'N', RR: 'N', TO: 'N',
  AL: 'NE', BA: 'NE', CE: 'NE', MA: 'NE', PB: 'NE', PE: 'NE', PI: 'NE', RN: 'NE', SE: 'NE',
  DF: 'CO', GO: 'CO', MS: 'CO', MT: 'CO',
  ES: 'SE', MG: 'SE', RJ: 'SE', SP: 'SE',
  PR: 'S', RS: 'S', SC: 'S',
};

// ─── Ficha da ideia ────────────────────────────────────────────────────────

export interface IdeaBrief {
  title: string;
  one_liner: string;
  problem: string;
  solution: string;
  target_audience: string;
  business_model: string;
  price_brl: number | null;
  price_unit: PriceUnit | null;
  differentials: string[];
  competitors: string[];
  assumptions: string[];        // hipóteses a validar
  region: string;               // texto livre: "Brasil", "São Paulo capital"...
}

// ─── Painel (config + slots sorteados pelo código) ─────────────────────────

export interface PanelSegment {
  key: string;                  // slug estável (ex: "dono-pme-servicos")
  label: string;
  kind: PersonaKind;
  share: number;                // 0..1 — somam 1
  description: string;
  occupations: string[];        // rodízio de ocupações dentro do segmento
}

export interface PanelConfig {
  persona_count: number;        // 10..200
  audience: PanelAudience;
  regions: Region[] | null;     // null = Brasil inteiro (pesos IBGE)
  ufs: string[] | null;         // restringe a UFs específicas (ex: só SP) — tem precedência sobre regions
  age_min: number;              // 18..80
  age_max: number;
  harshness: Harshness;         // muda o mix de predisposição
  segments: PanelSegment[];
  seed: number;                 // mesma seed = mesmas pessoas (A/B)
}

export interface PersonaSlot {
  slot_no: number;              // 1..N
  kind: PersonaKind;
  segment: string;              // PanelSegment.key
  segment_label: string;
  name: string;                 // "Maria Souza"
  age: number;
  uf: string;
  city: string;
  band: string;                 // b2c: 'A' | 'B' | 'C' | 'D/E' — b2b: 'MEI' | 'Pequena' | 'Média' | 'Grande'
  occupation: string;
  predisposition: Predisposition;
  speech: string;               // dica de estilo de fala (ex: "direto, usa gíria")
}

export interface Panel {
  config: PanelConfig;
  slots: PersonaSlot[];
}

// ─── Material ──────────────────────────────────────────────────────────────

export interface MaterialRef {
  name: string;
  mime: string;
  size: number;
  path: string | null;          // Storage (só PDF); null pra .md/.txt lidos no browser
  chars: number;
  pages: number | null;
  audience: Audience;           // cliente = personas reagem; interno = só revisado
  status: 'ok' | 'scanned' | 'truncated' | 'error';
}

export interface MaterialReview {
  strengths: string[];
  gaps: string[];
  suggested_edits: string[];
}

// ─── Persona ───────────────────────────────────────────────────────────────

export interface PersonaProfile {
  bio: string;
  reaction_long: string;        // 1ª fala no chat (~250 chars)
  main_pain: string;
  objection: string;
  praise: string;
  change_mind: string;          // o que faria mudar de ideia
  tech_level: number;           // 1..5
  archetype: string;
}

export interface SimulationPersona {
  id: string;
  slotNo: number | null;
  name: string;
  bio: string | null;
  stance: Stance;
  reactionText: string | null;  // citação curta (card)
  createdAt: string;
  // v2 — null em simulações antigas
  kind: PersonaKind | null;
  segment: string | null;
  age: number | null;
  uf: string | null;
  city: string | null;
  band: string | null;
  occupation: string | null;
  predisposition: Predisposition | null;
  attitude: number | null;
  intent: Intent | null;
  nps: number | null;
  wtpBrl: number | null;
  tooExpensiveBrl: number | null;
  objectionCategory: ObjectionCategory | null;
  objectionSeverity: ObjectionSeverity | null;
  praiseCategory: PraiseCategory | null;
  profile: PersonaProfile | null;
}

/** Linha crua de idea_simulation_personas (snake_case) — o service mapeia pra SimulationPersona. */
export interface PersonaRow {
  id: string;
  slot_no: number | null;
  name: string;
  bio: string | null;
  stance: Stance;
  reaction_text: string | null;
  created_at: string;
  kind: PersonaKind | null;
  segment: string | null;
  age: number | null;
  uf: string | null;
  city: string | null;
  band: string | null;
  occupation: string | null;
  predisposition: Predisposition | null;
  attitude: number | null;
  intent: Intent | null;
  nps: number | null;
  wtp_brl: number | string | null;          // numeric chega como string do PostgREST
  too_expensive_brl: number | string | null;
  objection_category: ObjectionCategory | null;
  objection_severity: ObjectionSeverity | null;
  praise_category: PraiseCategory | null;
  profile: PersonaProfile | null;
}

export const PERSONA_COLUMNS =
  'id, slot_no, name, bio, stance, reaction_text, created_at, kind, segment, age, uf, city, band, occupation, predisposition, attitude, intent, nps, wtp_brl, too_expensive_brl, objection_category, objection_severity, praise_category, profile';

// ─── Métricas (calculadas no front, determinísticas) ───────────────────────

export interface Dist {
  key: string;
  label: string;
  count: number;
  pct: number;                  // 0..100, sobre o n do corte
}

export interface SegmentCut {
  key: string;
  label: string;
  n: number;
  positivePct: number;
  negativePct: number;
  t2bPct: number | null;
  nps: number | null;
  wtpMedian: number | null;
}

export interface SimulationMetrics {
  n: number;
  legacy: boolean;              // true = simulação antiga (só stance): score/intenção/WTP nulos
  sentiment: {
    positive: number; neutral: number; negative: number;
    positivePct: number; neutralPct: number; negativePct: number;
  };
  stance: Dist[];               // ordem de STANCES
  intent: Dist[] | null;        // ordem de INTENTS
  t2bPct: number | null;        // % certeza_sim + provavel_sim
  nps: number | null;           // -100..100
  npsDist: { promoters: number; passives: number; detractors: number } | null;
  npsHist: number[] | null;     // 11 posições (0..10) com contagens
  wtp: { median: number; p25: number; p75: number; count: number } | null;
  tooExpensive: { median: number; p25: number; p75: number; count: number } | null;
  priceBrl: number | null;      // preço da ficha
  pfPct: number | null;         // % com wtp >= preço da ficha
  acceptableRange: { low: number; high: number } | null;  // Van Westendorp simplificado
  priceCurve: { price: number; wouldPayPct: number; tooExpensivePct: number }[] | null;
  blPct: number | null;         // % objeção bloqueante
  severity: Dist[] | null;
  objections: Dist[];           // categorias, desc por count
  praises: Dist[];
  bySegment: SegmentCut[];
  byAge: SegmentCut[];          // 18-24, 25-34, 35-44, 45-54, 55-64, 65+
  byBand: SegmentCut[];
  byRegion: SegmentCut[];
  byKind: SegmentCut[];
  skepticConversionPct: number | null;  // % dos slots cetico/resistente que terminaram positivos
  noisePp: number;              // ±pp (95%) para proporções com este n
  score: number | null;         // 0..100
  scoreParts: { t2b: number; pf: number | null; noBlock: number } | null;  // 0..100 cada
  recommendation: Recommendation | null;
  bestSegment: SegmentCut | null;
  worstSegment: SegmentCut | null;
}

/** Resumo enxuto das métricas mandado ao `finalize` e gravado em idea_simulations.metrics. */
export interface MetricsDigest {
  n: number;
  positive_pct: number;
  neutral_pct: number;
  negative_pct: number;
  t2b_pct: number | null;
  nps: number | null;
  wtp_median: number | null;
  too_expensive_median: number | null;
  price_brl: number | null;
  price_unit: PriceUnit | null;
  pf_pct: number | null;
  bl_pct: number | null;
  score: number | null;
  recommendation: Recommendation | null;
  objection_categories: { key: string; label: string; pct: number }[];
  praise_categories: { key: string; label: string; pct: number }[];
  segments: { key: string; label: string; n: number; positive_pct: number; t2b_pct: number | null }[];
  best_segment: string | null;
  worst_segment: string | null;
  skeptic_conversion_pct: number | null;
  noise_pp: number;
}

export interface MetricDelta {
  key: string;
  label: string;
  a: number | null;
  b: number | null;
  delta: number | null;         // b - a
  unit: 'pct' | 'pts' | 'brl' | 'score';
  higherIsBetter: boolean;
  withinNoise: boolean;
}

export interface MetricsComparison {
  deltas: MetricDelta[];
  paired: { matched: number; improved: number; worsened: number; same: number } | null;  // por slot_no (mesma seed)
  noisePp: number;
}

// ─── Síntese (veredito) ────────────────────────────────────────────────────

export interface NextStep { experiment: string; metric: string; why: string }
export interface MaterialCoverage {
  objection: string;            // rótulo da categoria
  share_pct: number;            // % do painel que citou
  covered: 'sim' | 'parcial' | 'nao';
  note: string;
}

/** Superconjunto das chaves antigas (verdict, top_*, new_angles) — o legado continua renderizando. */
export interface SimulationSummary {
  verdict: string;
  top_objections: string[];
  top_praises: string[];
  new_angles: string[];
  headline?: string;
  recommendation?: Recommendation;
  recommendation_reason?: string;
  risks?: string[];
  next_steps?: NextStep[];
  ideal_customer?: string;
  pricing_insight?: string;
  material_coverage?: MaterialCoverage[];
}

// ─── Filtro de personas (aba Personas + pergunta ao grupo) ─────────────────

export interface PersonaFilter {
  search?: string;
  stances?: Stance[];
  sentiments?: SentimentBucket[];
  segments?: string[];
  bands?: string[];
  regions?: Region[];
  kinds?: PersonaKind[];
  intents?: Intent[];
  ageMin?: number;
  ageMax?: number;
  wtpMin?: number;
  wtpMax?: number;
}

// ─── Pergunta ao grupo ─────────────────────────────────────────────────────

export interface GroupAnswer {
  personaId: string;
  answer: string;
  answerStance: 'sim' | 'nao' | 'depende';
}

export interface GroupSummary {
  text: string;
  sim_pct: number;
  nao_pct: number;
  depende_pct: number;
  key_points: string[];
}

export interface GroupQuestion {
  id: string;
  simulationId: string;
  question: string;
  filter: PersonaFilter | null;
  personaIds: string[];
  answers: GroupAnswer[];
  summary: GroupSummary | null;
  createdAt: string;
}

// ─── Debate ────────────────────────────────────────────────────────────────

export interface DebateParticipant { personaId: string; side: 'pro' | 'contra' }
export interface DebateTurn { personaId: string; text: string }
export interface DebateRound { round: number; turns: DebateTurn[] }
export interface DebateChange { personaId: string; fromAttitude: number; toAttitude: number; reason: string }
export interface DebateOutcome {
  changes: DebateChange[];
  decisiveArgument: string;
  strongestPro: string;
  strongestContra: string;
  summary: string;
}

export interface Debate {
  id: string;
  simulationId: string;
  topic: string | null;
  participants: DebateParticipant[];
  rounds: DebateRound[];
  outcome: DebateOutcome | null;
  status: 'running' | 'done' | 'error';
  createdAt: string;
}

export const DEBATE_ROUNDS = 3;
