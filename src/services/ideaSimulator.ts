/**
 * Simulador de Ideias — service (tabelas idea_simulation* + Edge Functions idea-simulator-*).
 *
 * Personas são vozes de UMA IA simulando pontos de vista: servem pra achar
 * ângulos e objeções, não pra decidir sozinho.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import {
  PERSONA_COLUMNS,
  type Audience, type Debate, type DebateOutcome, type DebateParticipant, type GroupQuestion,
  type GroupSummary, type IdeaBrief, type MaterialRef, type MaterialReview, type MetricsDigest,
  type Panel, type PanelAudience, type PanelSegment, type PersonaFilter, type PersonaRow,
  type Recommendation, type SimStatus, type SimulationPersona, type SimulationSummary,
} from '@/lib/ideaSimModel';

export type { SimulationPersona, SimulationSummary, Stance } from '@/lib/ideaSimModel';

// ─── Tipos ─────────────────────────────────────────────────────────────────

export class SimulatorHttpError extends Error {
  readonly status: number;
  readonly retryAfterMs: number | null;

  constructor(status: number, message: string, retryAfterMs: number | null = null) {
    super(message);
    this.name = 'SimulatorHttpError';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

export interface SimulationRecord {
  id: string;
  ideaText: string;
  title: string | null;
  status: SimStatus;
  brief: IdeaBrief | null;
  panel: Panel | null;
  materials: MaterialRef[] | null;
  materialBrief: string | null;
  materialReview: MaterialReview | null;
  personaTarget: number | null;
  model: string | null;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  summary: SimulationSummary | null;
  metrics: MetricsDigest | null;
  parentId: string | null;
  rootId: string | null;
  version: number;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SimulationResult extends SimulationRecord {
  personas: SimulationPersona[];
}

export interface SimulationListItem {
  id: string;
  title: string | null;
  ideaText: string;
  status: SimStatus;
  score: number | null;
  recommendation: Recommendation | null;
  version: number;
  rootId: string | null;
  parentId: string | null;
  personaTarget: number | null;
  costUsd: number;
  createdAt: string;
}

export interface PersonaMessage {
  role: 'user' | 'assistant';
  content: string;
  createdAt?: string;
}

export interface UploadedFile { path: string; name: string; mime: string; size: number }

export interface ExtractResult { text: string; pages: number; chars: number; scanned: boolean; truncated: boolean }

export interface MaterialInput {
  name: string;
  mime: string;
  size: number;
  path: string | null;
  text: string;
  audience: Audience;
  pages: number | null;
  status: MaterialRef['status'];
}

export interface PrepareResult {
  simulationId: string;
  brief: IdeaBrief;
  suggestedSegments: PanelSegment[];
  rationale: string;
  materialReview: MaterialReview | null;
  materials: MaterialRef[];
}

// ─── Linhas cruas (snake_case) ─────────────────────────────────────────────

type Numeric = number | string | null;

interface SimulationRow {
  id: string;
  idea_text: string;
  title: string | null;
  status: SimStatus;
  brief: IdeaBrief | null;
  panel: Panel | null;
  materials: MaterialRef[] | null;
  material_brief: string | null;
  material_review: MaterialReview | null;
  persona_target: number | null;
  model: string | null;
  tokens_in: number | null;
  tokens_out: number | null;
  cost_usd: Numeric;
  summary: SimulationSummary | null;
  metrics: MetricsDigest | null;
  parent_id: string | null;
  root_id: string | null;
  version: number | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

interface ListRow {
  id: string;
  title: string | null;
  idea_text: string;
  status: SimStatus;
  version: number | null;
  root_id: string | null;
  parent_id: string | null;
  persona_target: number | null;
  cost_usd: Numeric;
  created_at: string;
  score: Numeric;
  recommendation: Recommendation | null;
}

interface QuestionRow {
  id: string;
  simulation_id: string;
  question: string;
  filter: PersonaFilter | null;
  persona_ids: string[] | null;
  answers: { persona_id: string; answer: string; answer_stance: 'sim' | 'nao' | 'depende' }[] | null;
  summary: GroupSummary | null;
  created_at: string;
}

interface DebateRow {
  id: string;
  simulation_id: string;
  topic: string | null;
  participants: { persona_id: string; side: 'pro' | 'contra' }[] | null;
  rounds: { round: number; turns: { persona_id: string; text: string }[] }[] | null;
  outcome: {
    changes: { persona_id: string; from_attitude: number; to_attitude: number; reason: string }[];
    decisive_argument: string;
    strongest_pro: string;
    strongest_contra: string;
    summary: string;
  } | null;
  status: Debate['status'];
  created_at: string;
}

const SIM_COLUMNS =
  'id, idea_text, title, status, brief, panel, materials, material_brief, material_review, persona_target, model, tokens_in, tokens_out, cost_usd, summary, metrics, parent_id, root_id, version, error, created_at, updated_at';
// Sem panel/material_brief: o histórico lista até 100 simulações e o painel tem 200 slots.
const LIST_COLUMNS =
  'id, title, idea_text, status, version, root_id, parent_id, persona_target, cost_usd, created_at, score:metrics->score, recommendation:metrics->>recommendation';
const QUESTION_COLUMNS = 'id, simulation_id, question, filter, persona_ids, answers, summary, created_at';
const DEBATE_COLUMNS = 'id, simulation_id, topic, participants, rounds, outcome, status, created_at';

const BUCKET = 'chat-attachments';
const CHAT_TIMEOUT_MS = 45_000;
const EXTRACT_TIMEOUT_MS = 90_000;
const LONG_TIMEOUT_MS = 150_000;

// ─── Mapeadores ────────────────────────────────────────────────────────────

/** numeric do Postgres chega como string pelo PostgREST. */
function num(v: Numeric | undefined): number | null {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

export function mapPersona(r: PersonaRow): SimulationPersona {
  return {
    id: r.id,
    slotNo: r.slot_no,
    name: r.name,
    bio: r.bio,
    stance: r.stance,
    reactionText: r.reaction_text,
    createdAt: r.created_at,
    kind: r.kind,
    segment: r.segment,
    age: num(r.age),
    uf: r.uf,
    city: r.city,
    band: r.band,
    occupation: r.occupation,
    predisposition: r.predisposition,
    attitude: num(r.attitude),
    intent: r.intent,
    nps: num(r.nps),
    wtpBrl: num(r.wtp_brl),
    tooExpensiveBrl: num(r.too_expensive_brl),
    objectionCategory: r.objection_category,
    objectionSeverity: r.objection_severity,
    praiseCategory: r.praise_category,
    profile: r.profile,
  };
}

function mapRecord(r: SimulationRow): SimulationRecord {
  return {
    id: r.id,
    ideaText: r.idea_text,
    title: r.title,
    status: r.status,
    brief: r.brief,
    panel: r.panel,
    materials: r.materials,
    materialBrief: r.material_brief,
    materialReview: r.material_review,
    personaTarget: r.persona_target,
    model: r.model,
    tokensIn: r.tokens_in ?? 0,
    tokensOut: r.tokens_out ?? 0,
    costUsd: num(r.cost_usd) ?? 0,
    summary: r.summary,
    metrics: r.metrics,
    parentId: r.parent_id,
    rootId: r.root_id,
    version: r.version ?? 1,
    error: r.error,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapListItem(r: ListRow): SimulationListItem {
  return {
    id: r.id,
    title: r.title,
    ideaText: r.idea_text,
    status: r.status,
    score: num(r.score),
    recommendation: r.recommendation,
    version: r.version ?? 1,
    rootId: r.root_id,
    parentId: r.parent_id,
    personaTarget: r.persona_target,
    costUsd: num(r.cost_usd) ?? 0,
    createdAt: r.created_at,
  };
}

function mapQuestion(r: QuestionRow): GroupQuestion {
  return {
    id: r.id,
    simulationId: r.simulation_id,
    question: r.question,
    filter: r.filter,
    personaIds: r.persona_ids ?? [],
    answers: (r.answers ?? []).map((a) => ({ personaId: a.persona_id, answer: a.answer, answerStance: a.answer_stance })),
    summary: r.summary,
    createdAt: r.created_at,
  };
}

function mapOutcome(o: NonNullable<DebateRow['outcome']>): DebateOutcome {
  return {
    changes: (o.changes ?? []).map((c) => ({
      personaId: c.persona_id,
      fromAttitude: c.from_attitude,
      toAttitude: c.to_attitude,
      reason: c.reason,
    })),
    decisiveArgument: o.decisive_argument,
    strongestPro: o.strongest_pro,
    strongestContra: o.strongest_contra,
    summary: o.summary,
  };
}

function mapDebate(r: DebateRow): Debate {
  return {
    id: r.id,
    simulationId: r.simulation_id,
    topic: r.topic,
    participants: (r.participants ?? []).map((p) => ({ personaId: p.persona_id, side: p.side })),
    rounds: (r.rounds ?? [])
      .map((rd) => ({ round: rd.round, turns: (rd.turns ?? []).map((t) => ({ personaId: t.persona_id, text: t.text })) }))
      .sort((a, b) => a.round - b.round),
    outcome: r.outcome ? mapOutcome(r.outcome) : null,
    status: r.status,
    createdAt: r.created_at,
  };
}

// ─── Infra ─────────────────────────────────────────────────────────────────

function db(): SupabaseClient {
  if (!supabase) throw new Error('Supabase não configurado');
  return supabase;
}

async function currentUserId(sb: SupabaseClient): Promise<string> {
  const { data, error } = await sb.auth.getUser();
  if (error || !data.user) throw new SimulatorHttpError(401, 'sessão expirada — entre de novo');
  return data.user.id;
}

function abortError(): Error {
  const e = new Error('cancelado');
  e.name = 'AbortError';
  return e;
}

function statusMessage(status: number): string {
  if (status === 401) return 'sessão expirada — entre de novo';
  if (status === 403) return 'só super-admin usa o simulador';
  if (status === 404) return 'simulação não encontrada';
  if (status === 409) return 'a simulação mudou de estado — recarregue';
  if (status === 413) return 'conteúdo grande demais';
  if (status === 429) return 'limite de requisições atingido — aguarde alguns segundos';
  if (status === 504 || status === 546) return 'o servidor demorou demais pra responder';
  return `erro no servidor (${status})`;
}

async function readErrorBody(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const text = await res.text();
    const parsed: unknown = text ? JSON.parse(text) : null;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

// supabase-js devolve FunctionsHttpError com o corpo real (`{ error, retry_after_ms }`)
// em error.context; sem desembrulhar, a UI mostraria "non-2xx status code".
// Checagem por `name` (não instanceof): sobrevive a cópias duplicadas do functions-js no bundle.
async function toSimulatorError(error: unknown, signal?: AbortSignal): Promise<Error> {
  if (signal?.aborted) return abortError();

  const { name, context } = (error ?? {}) as { name?: string; context?: unknown };
  if (name === 'FunctionsHttpError' || name === 'FunctionsRelayError') {
    const res = context as Response | undefined;
    const status = res?.status || 502;
    const body = res ? await readErrorBody(res) : null;
    const msg = typeof body?.error === 'string' && body.error
      ? body.error
      : typeof body?.message === 'string' && body.message ? body.message : statusMessage(status);
    const retry = Number(body?.retry_after_ms);
    return new SimulatorHttpError(status, msg, Number.isFinite(retry) && retry > 0 ? retry : null);
  }

  if (name === 'FunctionsFetchError') {
    const cause = context as { name?: string } | undefined;
    if (cause?.name === 'AbortError') return new SimulatorHttpError(504, statusMessage(504));
    return new SimulatorHttpError(0, 'falha de rede ao falar com o servidor');
  }

  return error instanceof Error ? error : new Error(String(error));
}

async function invokeFn<T>(
  name: string,
  body: Record<string, unknown>,
  opts: { signal?: AbortSignal; timeout: number },
): Promise<T> {
  const sb = db();
  // functions-js ignora um signal JÁ abortado quando também recebe timeout.
  if (opts.signal?.aborted) throw abortError();
  const { data, error } = await sb.functions.invoke(name, { body, signal: opts.signal, timeout: opts.timeout });
  if (error) throw await toSimulatorError(error, opts.signal);
  if (!data || typeof data !== 'object') throw new SimulatorHttpError(502, 'resposta vazia do simulador');
  const err = (data as { error?: unknown }).error;
  if (typeof err === 'string' && err) throw new SimulatorHttpError(500, err);
  return data as T;
}

// ─── Material ──────────────────────────────────────────────────────────────

export async function uploadMaterial(file: File): Promise<UploadedFile> {
  const sb = db();
  const uid = await currentUserId(sb);
  // `..` no path é recusado pela idea-simulator-extract.
  const safe = file.name.replace(/[^\w.\-]+/g, '_').replace(/\.{2,}/g, '.').slice(-80);
  const rand = Math.random().toString(36).slice(2, 10);
  const path = `${uid}/idea-simulator/${Date.now()}-${rand}-${safe}`;
  const mime = file.type || (/\.pdf$/i.test(file.name) ? 'application/pdf' : 'application/octet-stream');
  const { error } = await sb.storage.from(BUCKET).upload(path, file, { contentType: mime, upsert: false });
  if (error) throw error;
  return { path, name: file.name, mime, size: file.size };
}

export async function extractPdf(path: string): Promise<ExtractResult> {
  const r = await invokeFn<ExtractResult>('idea-simulator-extract', { path }, { timeout: EXTRACT_TIMEOUT_MS });
  return {
    text: r.text ?? '',
    pages: r.pages ?? 0,
    chars: r.chars ?? 0,
    scanned: Boolean(r.scanned),
    truncated: Boolean(r.truncated),
  };
}

// ─── Preparação (ficha + painel) ───────────────────────────────────────────

export async function prepareIdea(input: {
  ideaText: string;
  materials: MaterialInput[];
  parentId?: string | null;
}): Promise<PrepareResult> {
  const r = await invokeFn<{
    simulation_id: string;
    brief: IdeaBrief;
    suggested_segments: PanelSegment[];
    rationale: string;
    material_review: MaterialReview | null;
    materials: MaterialRef[];
  }>('idea-simulator-prepare', {
    action: 'prepare',
    idea_text: input.ideaText,
    materials: input.materials,
    parent_id: input.parentId ?? null,
  }, { timeout: LONG_TIMEOUT_MS });
  return {
    simulationId: r.simulation_id,
    brief: r.brief,
    suggestedSegments: r.suggested_segments ?? [],
    rationale: r.rationale ?? '',
    materialReview: r.material_review ?? null,
    materials: r.materials ?? [],
  };
}

export async function suggestPanel(
  simulationId: string,
  brief: IdeaBrief,
  audience: PanelAudience,
): Promise<{ segments: PanelSegment[]; rationale: string }> {
  const r = await invokeFn<{ suggested_segments: PanelSegment[]; rationale: string }>('idea-simulator-prepare', {
    action: 'panel',
    simulation_id: simulationId,
    brief,
    audience,
  }, { timeout: LONG_TIMEOUT_MS });
  return { segments: r.suggested_segments ?? [], rationale: r.rationale ?? '' };
}

// ─── Execução ──────────────────────────────────────────────────────────────

export async function startSimulation(simulationId: string, brief: IdeaBrief, panel: Panel): Promise<void> {
  const { data, error } = await db()
    .from('idea_simulations')
    .update({
      brief,
      panel,
      title: brief.title.trim() || null,
      persona_target: panel.slots.length,
      status: 'running',
      error: null,
      summary: null,
      metrics: null,
    })
    .eq('id', simulationId)
    .select('id');
  if (error) throw error;
  if (!data?.length) throw new SimulatorHttpError(404, statusMessage(404));
}

export async function setSimulationStatus(simulationId: string, status: SimStatus, error?: string | null): Promise<void> {
  const { error: err } = await db()
    .from('idea_simulations')
    .update({ status, error: error ?? null })
    .eq('id', simulationId);
  if (err) throw err;
}

export async function runBatch(simulationId: string, slotNos: number[], signal?: AbortSignal): Promise<SimulationPersona[]> {
  const r = await invokeFn<{ personas: PersonaRow[] }>('idea-simulator-run', {
    action: 'batch',
    simulation_id: simulationId,
    slot_nos: slotNos,
  }, { signal, timeout: LONG_TIMEOUT_MS });
  return (r.personas ?? []).map(mapPersona);
}

export async function finalizeSimulation(
  simulationId: string,
  digest: MetricsDigest,
  signal?: AbortSignal,
): Promise<SimulationSummary> {
  const r = await invokeFn<{ summary: SimulationSummary }>('idea-simulator-run', {
    action: 'finalize',
    simulation_id: simulationId,
    metrics_digest: digest,
  }, { signal, timeout: LONG_TIMEOUT_MS });
  if (!r.summary) throw new SimulatorHttpError(502, 'a síntese voltou vazia');
  return r.summary;
}

/** Não sobrescreve uma simulação que já terminou (corrida com o finalize). */
export async function cancelSimulation(simulationId: string): Promise<void> {
  const { error } = await db()
    .from('idea_simulations')
    .update({ status: 'canceled' })
    .eq('id', simulationId)
    .in('status', ['pending', 'running', 'synthesizing', 'error']);
  if (error) throw error;
}

// ─── Leitura / versões ─────────────────────────────────────────────────────

export async function listSimulations(): Promise<SimulationListItem[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('idea_simulations')
    .select(LIST_COLUMNS)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw error;
  return ((data ?? []) as unknown as ListRow[]).map(mapListItem);
}

export async function getSimulation(id: string): Promise<SimulationResult> {
  const sb = db();
  const [sim, personas] = await Promise.all([
    sb.from('idea_simulations').select(SIM_COLUMNS).eq('id', id).maybeSingle(),
    sb.from('idea_simulation_personas')
      .select(PERSONA_COLUMNS)
      .eq('simulation_id', id)
      .order('slot_no', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: true }),
  ]);
  if (sim.error) throw sim.error;
  if (!sim.data) throw new SimulatorHttpError(404, statusMessage(404));
  if (personas.error) throw personas.error;
  return {
    ...mapRecord(sim.data as unknown as SimulationRow),
    personas: ((personas.data ?? []) as unknown as PersonaRow[]).map(mapPersona),
  };
}

/**
 * Nova versão em rascunho: mesma ficha/painel/material (mesma seed → A/B pareado por slot).
 * Reaproveita o rascunho filho que já exista do mesmo pai: desistir e clicar de novo não vira v3.
 */
export async function createVersion(parent: SimulationResult): Promise<string> {
  const sb = db();
  const rootId = parent.rootId ?? parent.id;
  const [uid, last, pending] = await Promise.all([
    currentUserId(sb),
    sb.from('idea_simulations')
      .select('version')
      .or(`id.eq.${rootId},root_id.eq.${rootId}`)
      .order('version', { ascending: false })
      .limit(1),
    sb.from('idea_simulations')
      .select('id')
      .eq('parent_id', parent.id)
      .eq('status', 'draft')
      .order('version', { ascending: true })
      .order('created_at', { ascending: true })
      .limit(1),
  ]);
  if (pending.error) throw pending.error;
  const reusable = ((pending.data ?? []) as { id: string }[])[0];
  if (reusable) return reusable.id;
  if (last.error) throw last.error;
  const maxVersion = Math.max(parent.version, ((last.data ?? []) as { version: number | null }[])[0]?.version ?? 1);

  const { data, error } = await sb
    .from('idea_simulations')
    .insert({
      idea_text: parent.ideaText,
      title: parent.title,
      status: 'draft',
      brief: parent.brief,
      panel: parent.panel,
      materials: parent.materials,
      material_brief: parent.materialBrief,
      material_review: parent.materialReview,
      parent_id: parent.id,
      root_id: rootId,
      version: maxVersion + 1,
      created_by: uid,
    })
    .select('id')
    .single();
  if (error) throw error;
  return (data as { id: string }).id;
}

/** Apaga um rascunho abandonado. O filtro por status garante que nada que já rodou some. */
export async function discardDraft(id: string): Promise<void> {
  const { error } = await db().from('idea_simulations').delete().eq('id', id).eq('status', 'draft');
  if (error) throw error;
}

export async function listVersions(rootId: string): Promise<SimulationListItem[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('idea_simulations')
    .select(LIST_COLUMNS)
    .or(`id.eq.${rootId},root_id.eq.${rootId}`)
    .order('version', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) throw error;
  return ((data ?? []) as unknown as ListRow[]).map(mapListItem);
}

// ─── Chat 1:1 ──────────────────────────────────────────────────────────────

export async function chatWithPersona(personaId: string, message: string): Promise<string> {
  const r = await invokeFn<{ reply?: string }>('idea-simulator-chat', {
    mode: 'persona',
    persona_id: personaId,
    message,
  }, { timeout: CHAT_TIMEOUT_MS });
  return r.reply ?? '';
}

export async function listPersonaMessages(personaId: string): Promise<PersonaMessage[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('idea_simulation_messages')
    .select('role, content, created_at')
    .eq('persona_id', personaId)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return ((data ?? []) as { role: PersonaMessage['role']; content: string; created_at: string }[]).map((m) => ({
    role: m.role,
    content: m.content,
    createdAt: m.created_at,
  }));
}

// ─── Pergunta ao grupo ─────────────────────────────────────────────────────

export async function askGroup(
  simulationId: string,
  personaIds: string[],
  question: string,
  filter: PersonaFilter | null,
): Promise<GroupQuestion> {
  const r = await invokeFn<{ question: QuestionRow }>('idea-simulator-chat', {
    mode: 'group',
    simulation_id: simulationId,
    persona_ids: personaIds,
    question,
    filter,
  }, { timeout: LONG_TIMEOUT_MS });
  return mapQuestion(r.question);
}

export async function listQuestions(simulationId: string): Promise<GroupQuestion[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('idea_simulation_questions')
    .select(QUESTION_COLUMNS)
    .eq('simulation_id', simulationId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return ((data ?? []) as unknown as QuestionRow[]).map(mapQuestion);
}

// ─── Debate ────────────────────────────────────────────────────────────────

export async function startDebate(
  simulationId: string,
  participants: DebateParticipant[],
  topic: string | null,
): Promise<Debate> {
  const r = await invokeFn<{ debate: DebateRow }>('idea-simulator-chat', {
    mode: 'debate_round',
    simulation_id: simulationId,
    participants: participants.map((p) => ({ persona_id: p.personaId, side: p.side })),
    topic: topic?.trim() || null,
    round: 1,
  }, { timeout: LONG_TIMEOUT_MS });
  return mapDebate(r.debate);
}

export async function debateRound(debateId: string, round: number): Promise<Debate> {
  const r = await invokeFn<{ debate: DebateRow }>('idea-simulator-chat', {
    mode: 'debate_round',
    debate_id: debateId,
    round,
  }, { timeout: LONG_TIMEOUT_MS });
  return mapDebate(r.debate);
}

export async function listDebates(simulationId: string): Promise<Debate[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('idea_simulation_debates')
    .select(DEBATE_COLUMNS)
    .eq('simulation_id', simulationId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return ((data ?? []) as unknown as DebateRow[]).map(mapDebate);
}
