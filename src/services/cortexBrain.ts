/**
 * Cortex Brain — o "cérebro" do time. Modelo + capacidade (esforço) + uso real.
 *
 * A escolha de modelo é POR conversa: o override vive em `chat_sessions`
 * (model_override/effort_override) — ver getSessionOverride/saveSessionOverride.
 * Sem override, a sessão roda em AUTO (a ponte roteia por mensagem). O
 * `cortex_brain_config` scope='global' segue só pra budget/teto de contexto e
 * fallback. A ponte grava custo/tokens reais em `cortex_usage`.
 */

import { supabase } from '@/lib/supabase';

export const cortexBrainConfigured = Boolean(supabase);

// ─── Catálogo Cortex Brain (rebrand dos modelos reais) ──────────────────────
// `model` é o alias do CLI (claude --model <alias>) — resolve sozinho pro modelo
// atual. `effortable` = esforço (capacidade) faz efeito (todos menos o haiku).

// 'opus'/'sonnet'/'haiku'/'fable' são ALIASES do CLI (resolvem pro modelo atual).
// 'claude-opus-5' é um ID fixo (geração anterior do Opus) — seleção manual só.
export type ClaudeModel = 'opus' | 'sonnet' | 'haiku' | 'fable' | 'claude-opus-5';
/** Modelos do plano ChatGPT (IDs do Codex). A ponte roda gpt-* no codex-engine. */
export type GptModel = 'gpt-6.3-astra' | 'gpt-6.1-terra' | 'gpt-6-luna';
export type CortexModel = ClaudeModel | GptModel;
export type BrainEngine = 'claude' | 'gpt';
export type CortexEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra';

export interface CortexBrain {
  model: CortexModel;
  /** Nome de marca exibido no painel. */
  name: string;
  /** Nome curto pro badge do chat. */
  short: string;
  /** Modelo real por trás (pra você saber qual é qual). */
  real: string;
  tagline: string;
  /** Esforço faz efeito? (CLI só aplica --effort em opus/fable) */
  effortable: boolean;
  /** 1 (lento) a 5 (rápido) — barrinha de velocidade. */
  speed: number;
  /** 1 a 5 — barrinha de inteligência. */
  intel: number;
  /** ~custo relativo por execução (1 barato, 5 caro). */
  cost: number;
}

export const CORTEX_BRAINS: CortexBrain[] = [
  {
    model: 'opus',
    name: 'Cortex Brain Max',
    short: 'Max',
    real: 'Claude Opus 5.6 · 1M',
    tagline: 'Mais inteligente. Raciocínio profundo: relatórios, decisões, código difícil.',
    effortable: true,
    speed: 2,
    intel: 5,
    cost: 5,
  },
  {
    model: 'claude-opus-5',
    name: 'Cortex Brain Opus 5',
    short: 'Opus 5',
    real: 'Claude Opus 5 · 1M',
    tagline: 'Opus geração anterior. Premium, raciocínio forte — anterior ao 5.6.',
    effortable: true,
    speed: 2,
    intel: 5,
    cost: 5,
  },
  {
    model: 'sonnet',
    name: 'Cortex Brain Core',
    short: 'Core',
    real: 'Claude Sonnet 5.6',
    tagline: 'Equilíbrio velocidade/qualidade. Padrão para a maioria das demandas.',
    effortable: true,
    speed: 4,
    intel: 4,
    cost: 3,
  },
  {
    model: 'haiku',
    name: 'Cortex Brain Fast',
    short: 'Fast',
    real: 'Claude Haiku 5.5',
    tagline: 'Mais rápido e barato. Volume, triagem e respostas curtas.',
    effortable: false,
    speed: 5,
    intel: 2,
    cost: 1,
  },
  {
    model: 'fable',
    name: 'Cortex Brain Fable',
    short: 'Fable',
    real: 'Fable 5.2',
    tagline: 'Criativo. Conteúdo, copy e brainstorming com mais imaginação.',
    effortable: true,
    speed: 3,
    intel: 4,
    cost: 4,
  },
];

/** Lado GPT do seletor. Fora de CORTEX_BRAINS de propósito: o padrão do time
 *  (cortex_brain_config) e o roteador Auto só trabalham com os Claude. */
export const GPT_BRAINS: CortexBrain[] = [
  {
    model: 'gpt-6.3-astra',
    name: 'GPT Astra',
    short: 'Astra',
    real: 'GPT-6.3',
    tagline: 'O mais forte. Problema difícil e código; gasta mais cota.',
    effortable: true,
    speed: 2,
    intel: 5,
    cost: 5,
  },
  {
    model: 'gpt-6.1-terra',
    name: 'GPT Terra',
    short: 'Terra',
    real: 'GPT-6.1',
    tagline: 'Dia a dia. Bom equilíbrio entre qualidade e cota.',
    effortable: true,
    speed: 4,
    intel: 4,
    cost: 3,
  },
  {
    model: 'gpt-6-luna',
    name: 'GPT Luna',
    short: 'Luna',
    real: 'GPT-6',
    tagline: 'Rápido. Respostas curtas e volume; quase não gasta cota.',
    effortable: true,
    speed: 5,
    intel: 3,
    cost: 1,
  },
];

export const isGptModel = (model: string | null | undefined): model is GptModel => /^gpt-/.test(model ?? '');

export function brainOf(model: CortexModel): CortexBrain {
  return [...CORTEX_BRAINS, ...GPT_BRAINS].find((b) => b.model === model) ?? CORTEX_BRAINS[0];
}

/** Níveis de capacidade (esforço), do mais rápido ao mais inteligente. 6 divisões:
 * as 5 do CLI (low→max) + Ultracode no topo, que divide a tarefa entre vários agentes. */
export const EFFORT_LEVELS: Array<{ value: CortexEffort; label: string; hint: string }> = [
  { value: 'low', label: 'Rápido', hint: 'Resposta direta, menos raciocínio.' },
  { value: 'medium', label: 'Médio', hint: 'Equilíbrio bom.' },
  { value: 'high', label: 'Alto', hint: 'Padrão recomendado.' },
  { value: 'xhigh', label: 'Muito alto', hint: 'Pensa bastante antes de agir.' },
  { value: 'max', label: 'Máximo', hint: 'Raciocínio máximo.' },
  { value: 'ultra', label: 'Ultracode', hint: 'Divide tarefa grande entre vários agentes em paralelo, que conferem uns aos outros. Gasta bem mais do plano.' },
];

/** Sem o Ultracode: ele é do Claude, e só por escolha na conversa ou na demanda. */
export const SOLO_EFFORT_LEVELS = EFFORT_LEVELS.filter((l) => l.value !== 'ultra');

export function effortIndex(e: CortexEffort, levels = EFFORT_LEVELS): number {
  return Math.max(0, levels.findIndex((l) => l.value === e));
}

// ─── Config ─────────────────────────────────────────────────────────────────
/** 'auto' = Cortex Router decide o modelo por mensagem; 'manual' = modelo fixo. */
export type CortexMode = 'auto' | 'manual';

// Teto de contexto: quanto a conversa acumula (tokens do turno) antes de o daemon
// rotacionar / a ponte resetar a sessão. O gatilho REAL da ponte é 70% deste
// valor (CONTEXT_RESET_FRACTION) — compacta antes de encostar no teto; o custo
// por turno escala linear com a janela. Piso 100k; teto 1M (janela do Max).
export const CONTEXT_LIMIT_MIN = 100_000;
export const CONTEXT_LIMIT_MAX = 1_000_000;
export const CONTEXT_LIMIT_STEP = 50_000;
export const CONTEXT_RESET_FRACTION = 0.7;

const clampContext = (n: number) =>
  Math.min(CONTEXT_LIMIT_MAX, Math.max(CONTEXT_LIMIT_MIN, Math.round(n) || CONTEXT_LIMIT_MIN));

export interface CortexBrainConfig {
  /** 'auto' = roteador escolhe; 'manual' = o `model` abaixo é fixo (override). */
  mode: CortexMode;
  model: CortexModel;
  effort: CortexEffort;
  monthlyBudgetUsd: number;
  maxBudgetUsd: number;
  /** Teto de contexto (tokens) antes de rotacionar/resetar a conversa. */
  contextLimitTokens: number;
}

export const DEFAULT_CORTEX_CONFIG: CortexBrainConfig = {
  mode: 'auto',
  model: 'opus',
  effort: 'high',
  monthlyBudgetUsd: 0,
  maxBudgetUsd: 0,
  contextLimitTokens: CONTEXT_LIMIT_MIN,
};

interface ConfigRow {
  mode?: CortexMode | null;
  model: CortexModel;
  effort: CortexEffort;
  monthly_budget_usd: number | string;
  max_budget_usd: number | string;
  context_limit_tokens: number | string | null;
}

export async function getCortexConfig(): Promise<CortexBrainConfig> {
  if (!supabase) return DEFAULT_CORTEX_CONFIG;
  const { data, error } = await supabase
    .from('cortex_brain_config')
    .select('mode,model,effort,monthly_budget_usd,max_budget_usd,context_limit_tokens')
    .eq('scope', 'global')
    .maybeSingle();
  if (error) throw error;
  if (!data) return DEFAULT_CORTEX_CONFIG;
  const r = data as ConfigRow;
  return {
    mode: r.mode === 'manual' ? 'manual' : 'auto',
    model: r.model,
    effort: r.effort === 'ultra' ? 'max' : r.effort, // como a ponte: Ultracode não é nível global
    monthlyBudgetUsd: Number(r.monthly_budget_usd) || 0,
    maxBudgetUsd: Number(r.max_budget_usd) || 0,
    contextLimitTokens: clampContext(Number(r.context_limit_tokens)),
  };
}

export async function saveCortexConfig(cfg: CortexBrainConfig): Promise<void> {
  if (!supabase) throw new Error('Supabase não configurado');
  const { error } = await supabase.from('cortex_brain_config').upsert(
    {
      scope: 'global',
      mode: cfg.mode,
      model: cfg.model,
      effort: cfg.effort,
      monthly_budget_usd: cfg.monthlyBudgetUsd,
      max_budget_usd: cfg.maxBudgetUsd,
      context_limit_tokens: clampContext(cfg.contextLimitTokens),
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'scope' },
  );
  if (error) throw error;
}

// ─── Roteamento (badge por resposta) ────────────────────────────────────────
// Em modo auto a ponte grava tier/reason em cortex_usage (ref_id = id da msg do
// usuário). O chat lê isso pra mostrar "roteado: opus · high — sinal pesado".
// Resposta do GPT nunca é roteada (tier nulo), mas entra pra mostrar quem respondeu.

export interface RoutingInfo {
  model: string;
  effort: string | null;
  tier: string | null;
  reason: string | null;
}

interface RoutingRow {
  ref_id: string | null;
  model: string | null;
  effort: string | null;
  tier: string | null;
  reason: string | null;
}

/** Roteamento por mensagem do usuário (ref_id → info). Vazio em erro/sem migration. */
export async function getRoutingForRefs(refIds: string[]): Promise<Record<string, RoutingInfo>> {
  if (!supabase || !refIds.length) return {};
  const { data, error } = await supabase
    .from('cortex_usage')
    .select('ref_id,model,effort,tier,reason')
    .eq('kind', 'chat')
    .in('ref_id', refIds)
    .or('tier.not.is.null,model.like.gpt-*');
  if (error || !data) return {};
  const out: Record<string, RoutingInfo> = {};
  for (const r of data as RoutingRow[]) {
    if (r.ref_id) out[r.ref_id] = { model: r.model ?? '', effort: r.effort, tier: r.tier, reason: r.reason };
  }
  return out;
}

// ─── Teto de contexto POR conversa ──────────────────────────────────────────
// chat_sessions.context_limit_override: null = segue o padrão do time
// (cortex_brain_config.context_limit_tokens, ajustado em /cortex-brain). Serve pra
// liberar mais contexto numa conversa de processo longo sem mudar o padrão.
export async function getSessionContextLimit(sessionId: string): Promise<number | null> {
  if (!supabase || !sessionId) return null;
  const { data, error } = await supabase
    .from('chat_sessions')
    .select('context_limit_override')
    .eq('id', sessionId)
    .maybeSingle();
  if (error || !data?.context_limit_override) return null;
  return Number(data.context_limit_override);
}

export async function saveSessionContextLimit(sessionId: string, tokens: number | null): Promise<void> {
  if (!supabase || !sessionId) throw new Error('sessão inválida');
  const { error } = await supabase
    .from('chat_sessions')
    .update({ context_limit_override: tokens == null ? null : clampContext(tokens) })
    .eq('id', sessionId);
  if (error) throw error;
}

// ─── Override por sessão (modelo/esforço POR conversa) ──────────────────────
// A escolha de modelo é POR conversa: fica em chat_sessions.model_override /
// effort_override. null = sem override → a sessão segue AUTO (roteador decide).
// O cortex_brain_config global segue existindo, mas só pra budget/teto de
// contexto/fallback — não decide mais o modelo de toda sessão.

export interface SessionOverride {
  mode: 'auto' | 'manual';
  model: CortexModel | null;
  effort: CortexEffort | null;
}

export async function getSessionOverride(sessionId: string): Promise<SessionOverride> {
  if (!supabase || !sessionId) return { mode: 'auto', model: null, effort: null };
  const { data, error } = await supabase
    .from('chat_sessions')
    .select('model_override,effort_override')
    .eq('id', sessionId)
    .maybeSingle();
  if (error || !data || !data.model_override) return { mode: 'auto', model: null, effort: null };
  return {
    mode: 'manual',
    model: data.model_override as CortexModel,
    effort: (data.effort_override as CortexEffort) ?? 'high',
  };
}

export async function saveSessionOverride(
  sessionId: string,
  patch: { mode: 'auto' | 'manual'; model?: CortexModel; effort?: CortexEffort },
): Promise<void> {
  if (!supabase || !sessionId) throw new Error('sessão inválida');
  const { error } = await supabase
    .from('chat_sessions')
    .update({
      model_override: patch.mode === 'manual' ? patch.model ?? null : null,
      effort_override: patch.mode === 'manual' ? patch.effort ?? null : null,
    })
    .eq('id', sessionId);
  if (error) throw error;
}

// ─── Uso & limites ──────────────────────────────────────────────────────────
export interface UsageRow {
  id: string;
  kind: 'demand' | 'chat';
  model: string | null;
  costUsd: number;
  totalTokens: number;
  durationMs: number;
  numTurns: number;
  createdAt: string;
}

export interface UsageSummary {
  /** custo/execuções/tokens nos últimos 30 dias */
  costMonth: number;
  costToday: number;
  cost7d: number;
  executions: number;
  totalTokens: number;
  avgDurationMs: number;
  /** custo por modelo (alias → usd) */
  byModel: Array<{ model: string; cost: number; runs: number }>;
  recent: UsageRow[];
}

interface UsageRowDB {
  id: string;
  kind: 'demand' | 'chat';
  model: string | null;
  cost_usd: number | string;
  total_tokens: number;
  duration_ms: number;
  num_turns: number;
  created_at: string;
}

export async function getUsageSummary(): Promise<UsageSummary> {
  const empty: UsageSummary = {
    costMonth: 0, costToday: 0, cost7d: 0, executions: 0,
    totalTokens: 0, avgDurationMs: 0, byModel: [], recent: [],
  };
  if (!supabase) return empty;

  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
  const { data, error } = await supabase
    .from('cortex_usage')
    .select('id,kind,model,cost_usd,total_tokens,duration_ms,num_turns,created_at')
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(500);
  if (error) throw error;

  const rows = (data as UsageRowDB[]) ?? [];
  const now = Date.now();
  const dayAgo = now - 24 * 3600 * 1000;
  const weekAgo = now - 7 * 24 * 3600 * 1000;

  const byModel = new Map<string, { cost: number; runs: number }>();
  let costMonth = 0, costToday = 0, cost7d = 0, totalTokens = 0, durSum = 0, durN = 0;

  for (const r of rows) {
    const cost = Number(r.cost_usd) || 0;
    const t = new Date(r.created_at).getTime();
    costMonth += cost;
    if (t >= dayAgo) costToday += cost;
    if (t >= weekAgo) cost7d += cost;
    totalTokens += r.total_tokens || 0;
    if (r.duration_ms) { durSum += r.duration_ms; durN++; }
    const key = r.model || '—';
    const m = byModel.get(key) ?? { cost: 0, runs: 0 };
    m.cost += cost; m.runs += 1;
    byModel.set(key, m);
  }

  return {
    costMonth, costToday, cost7d,
    executions: rows.length,
    totalTokens,
    avgDurationMs: durN ? Math.round(durSum / durN) : 0,
    byModel: [...byModel.entries()]
      .map(([model, v]) => ({ model, ...v }))
      .sort((a, b) => b.cost - a.cost),
    recent: rows.slice(0, 8).map((r) => ({
      id: r.id, kind: r.kind, model: r.model,
      costUsd: Number(r.cost_usd) || 0, totalTokens: r.total_tokens || 0,
      durationMs: r.duration_ms || 0, numTurns: r.num_turns || 0, createdAt: r.created_at,
    })),
  };
}

let usageSeq = 0;
export function subscribeUsage(onChange: () => void): () => void {
  const sb = supabase;
  if (!sb) return () => {};
  const ch = sb
    .channel(`cortex-usage:${++usageSeq}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'cortex_usage' }, () => onChange())
    .subscribe();
  return () => { sb.removeChannel(ch); };
}

// ─── Limites dos planos (5h + semana) ───────────────────────────────────────
// A ponte grava em cortex_brain_limits: linha 'global' = Claude (headers
// anthropic-ratelimit-unified-*), linha 'openai' = ChatGPT (app-server do Codex).
export interface BrainLimits {
  fiveHUtil: number | null;   // 0..1
  fiveHReset: string | null;  // ISO
  fiveHStatus: string | null;
  sevenDUtil: number | null;
  sevenDReset: string | null;
  sevenDStatus: string | null;
  updatedAt: string | null;
}

export type BrainLimitsByEngine = Record<BrainEngine, BrainLimits | null>;

export async function getBrainLimits(): Promise<BrainLimitsByEngine> {
  const out: BrainLimitsByEngine = { claude: null, gpt: null };
  const sb = supabase;
  if (!sb) return out;
  const { data } = await sb
    .from('cortex_brain_limits')
    .select('id,five_h_utilization,five_h_reset,five_h_status,seven_d_utilization,seven_d_reset,seven_d_status,updated_at')
    .in('id', ['global', 'openai']);
  for (const r of data ?? []) {
    out[r.id === 'openai' ? 'gpt' : 'claude'] = {
      fiveHUtil: r.five_h_utilization == null ? null : Number(r.five_h_utilization),
      fiveHReset: r.five_h_reset,
      fiveHStatus: r.five_h_status,
      sevenDUtil: r.seven_d_utilization == null ? null : Number(r.seven_d_utilization),
      sevenDReset: r.seven_d_reset,
      sevenDStatus: r.seven_d_status,
      updatedAt: r.updated_at,
    };
  }
  return out;
}

let limitsSeq = 0;
export function subscribeBrainLimits(onChange: () => void): () => void {
  const sb = supabase;
  if (!sb) return () => {};
  const ch = sb
    .channel(`cortex-limits:${++limitsSeq}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'cortex_brain_limits' }, () => onChange())
    .subscribe();
  return () => { sb.removeChannel(ch); };
}
