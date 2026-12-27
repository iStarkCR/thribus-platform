/**
 * Demandas do time Thribus — fila que o Bukowiski/time executa.
 * O painel cria/move; o daemon (service role) processa as 'todo'.
 */
import { supabase } from '@/lib/supabase';

export type DemandStatus = 'todo' | 'doing' | 'waiting' | 'done' | 'error';

export interface Demand {
  id: string;
  userId: string;
  agentId: string;
  title: string;
  description: string | null;
  project: string | null;
  status: DemandStatus;
  priority: number;
  result: string | null;
  error: string | null;
  parentId: string | null;
  costUsd: number;
  durationMs: number;
  totalTokens: number;
  retryCount: number;
  dependsOn: string[];
  dueDate: string | null;
  tags: string[];
  orchestrate: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  /** Início da execução: a ponte só pega quando chegar a hora. null = legado (roda já / due_date). */
  scheduledAt: string | null;
  /** Execução configurável (null = Cortex Brain global). */
  model: string | null;
  effort: string | null;
  maxMinutes: number | null;
  workingDir: string | null;
  /** Conversa do chat que recebe o resultado ao terminar. */
  callbackSessionId: string | null;
  originMessageId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Quando a demanda entra (ou entrou) na fila — o que define "a demanda do dia". */
export function demandStartAt(d: Pick<Demand, 'scheduledAt' | 'dueDate' | 'status' | 'createdAt'>): string {
  // Legado sem scheduled_at: na fila, o due_date era o agendamento.
  return d.scheduledAt ?? (d.status === 'todo' && d.dueDate ? d.dueDate : d.createdAt);
}

/** Na fila mas ainda esperando o horário agendado. */
export function isScheduledFuture(d: Pick<Demand, 'scheduledAt' | 'dueDate' | 'status' | 'createdAt'>, now = Date.now()): boolean {
  return d.status === 'todo' && new Date(demandStartAt(d)).getTime() > now;
}

export const demandsConfigured = Boolean(supabase);

interface Row {
  id: string; user_id: string; agent_id: string; title: string;
  description: string | null; project: string | null; status: DemandStatus;
  priority: number; result: string | null; error: string | null;
  parent_id: string | null; created_at: string; updated_at: string;
  cost_usd: number | null; duration_ms: number | null; total_tokens: number | null;
  retry_count: number | null; depends_on: string[] | null; due_date: string | null;
  tags: string[] | null; orchestrate: boolean | null;
  started_at: string | null; finished_at: string | null;
  scheduled_at?: string | null; model?: string | null; effort?: string | null;
  max_minutes?: number | null; working_dir?: string | null;
  callback_session_id?: string | null; origin_message_id?: string | null;
}

const toDemand = (r: Row): Demand => ({
  id: r.id, userId: r.user_id, agentId: r.agent_id, title: r.title,
  description: r.description, project: r.project, status: r.status,
  priority: r.priority, result: r.result, error: r.error,
  parentId: r.parent_id,
  costUsd: r.cost_usd ?? 0, durationMs: r.duration_ms ?? 0, totalTokens: r.total_tokens ?? 0,
  retryCount: r.retry_count ?? 0, dependsOn: r.depends_on ?? [], dueDate: r.due_date,
  tags: r.tags ?? [], orchestrate: r.orchestrate ?? false,
  startedAt: r.started_at, finishedAt: r.finished_at,
  scheduledAt: r.scheduled_at ?? null,
  model: r.model ?? null, effort: r.effort ?? null, maxMinutes: r.max_minutes ?? null,
  workingDir: r.working_dir ?? null,
  callbackSessionId: r.callback_session_id ?? null, originMessageId: r.origin_message_id ?? null,
  createdAt: r.created_at, updatedAt: r.updated_at,
});

export async function listDemands(_userId: string): Promise<Demand[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('team_demands')
    .select('*')
    .order('priority', { ascending: false })
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data as Row[]).map(toDemand); // RLS já filtra por usuário / super-admin
}

export async function getDemand(id: string): Promise<Demand | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.from('team_demands').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data ? toDemand(data as Row) : null;
}

/** Para uma demanda na fila ou rodando: a ponte vê o status e encerra a execução. */
export async function stopDemand(id: string): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase
    .from('team_demands')
    .update({ status: 'error', error: 'Parada por você.', finished_at: new Date().toISOString() })
    .eq('id', id)
    .in('status', ['todo', 'doing']);
  if (error) throw error;
}

// Texto escrito por agente: a ponte não trata como ordem do Charles (scripts/delegated.mjs).
export const DELEGATED_TAG = 'delegada';

export async function createDemand(
  userId: string,
  input: {
    title: string; description?: string; project?: string; agentId?: string; priority?: number;
    parentId?: string; dueDate?: string | null; tags?: string[]; dependsOn?: string[]; orchestrate?: boolean;
    scheduledAt?: string | null; model?: string | null; effort?: string | null; maxMinutes?: number | null;
    workingDir?: string | null; callbackSessionId?: string | null; originMessageId?: string | null;
  },
): Promise<Demand> {
  if (!supabase) throw new Error('Supabase não configurado');
  const { data, error } = await supabase
    .from('team_demands')
    .insert({
      user_id: userId,
      agent_id: input.agentId ?? 'bukowiski-thribus',
      title: input.title,
      description: input.description ?? null,
      project: input.project ?? null,
      priority: input.priority ?? 0,
      parent_id: input.parentId ?? null,
      due_date: input.dueDate ?? null,
      tags: input.tags ?? [],
      depends_on: input.dependsOn ?? [],
      orchestrate: input.orchestrate ?? false,
      // Sem início explícito = agora (nunca mais "sem data → roda quando der").
      scheduled_at: input.scheduledAt ?? new Date().toISOString(),
      model: input.model ?? null,
      effort: input.effort ?? null,
      max_minutes: input.maxMinutes ?? null,
      working_dir: input.workingDir ?? null,
      callback_session_id: input.callbackSessionId ?? null,
      origin_message_id: input.originMessageId ?? null,
    })
    .select('*')
    .single();
  if (error) throw error;
  return toDemand(data as Row);
}

// ─── Conversa dentro da demanda (thread) ────────────────────────────────────
export interface DemandMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  status: 'pending' | 'processing' | 'done' | 'error';
  error: string | null;
  createdAt: string;
}

interface MsgRow {
  id: string; role: 'user' | 'assistant'; content: string;
  status: 'pending' | 'processing' | 'done' | 'error'; error: string | null; created_at: string;
}

export async function listDemandMessages(demandId: string): Promise<DemandMessage[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('demand_messages')
    .select('id,role,content,status,error,created_at')
    .eq('demand_id', demandId)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data as MsgRow[]).map((r) => ({
    id: r.id, role: r.role, content: r.content, status: r.status, error: r.error, createdAt: r.created_at,
  }));
}

/**
 * Responde ao colaborador DENTRO da mesma demanda: grava uma mensagem do Charles
 * ('pending') e marca a demanda como 'doing'. A ponte lê o thread, executa e
 * devolve a resposta como nova mensagem — sem criar card novo.
 */
export async function sendDemandReply(demandId: string, userId: string, text: string): Promise<DemandMessage> {
  if (!supabase) throw new Error('Supabase não configurado');
  const { data, error } = await supabase
    .from('demand_messages')
    .insert({ demand_id: demandId, user_id: userId, role: 'user', content: text, status: 'pending' })
    .select('id,role,content,status,error,created_at')
    .single();
  if (error) throw error;
  await supabase.from('team_demands').update({ status: 'doing' }).eq('id', demandId);
  const r = data as MsgRow;
  return { id: r.id, role: r.role, content: r.content, status: r.status, error: r.error, createdAt: r.created_at };
}

let msgSeq = 0;
export function subscribeDemandMessages(demandId: string, onChange: () => void): () => void {
  const sb = supabase;
  if (!sb) return () => {};
  const ch = sb
    .channel(`demand-msgs:${demandId}:${++msgSeq}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'demand_messages', filter: `demand_id=eq.${demandId}` }, () => onChange())
    .subscribe();
  return () => { sb.removeChannel(ch); };
}

export async function updateDemand(
  id: string,
  patch: {
    status?: DemandStatus; title?: string; description?: string | null; project?: string | null;
    agentId?: string; priority?: number; dueDate?: string | null; tags?: string[]; dependsOn?: string[];
    orchestrate?: boolean; scheduledAt?: string | null; model?: string | null; effort?: string | null;
    maxMinutes?: number | null; workingDir?: string | null;
  },
): Promise<void> {
  if (!supabase) return;
  const row: Record<string, unknown> = {};
  if (patch.status !== undefined) row.status = patch.status;
  if (patch.title !== undefined) row.title = patch.title;
  if (patch.description !== undefined) row.description = patch.description;
  if (patch.project !== undefined) row.project = patch.project;
  if (patch.agentId !== undefined) row.agent_id = patch.agentId;
  if (patch.priority !== undefined) row.priority = patch.priority;
  if (patch.dueDate !== undefined) row.due_date = patch.dueDate;
  if (patch.tags !== undefined) row.tags = patch.tags;
  if (patch.dependsOn !== undefined) row.depends_on = patch.dependsOn;
  if (patch.orchestrate !== undefined) row.orchestrate = patch.orchestrate;
  if (patch.scheduledAt !== undefined) row.scheduled_at = patch.scheduledAt;
  if (patch.model !== undefined) row.model = patch.model;
  if (patch.effort !== undefined) row.effort = patch.effort;
  if (patch.maxMinutes !== undefined) row.max_minutes = patch.maxMinutes;
  if (patch.workingDir !== undefined) row.working_dir = patch.workingDir;
  const { error } = await supabase.from('team_demands').update(row).eq('id', id);
  if (error) throw error;
}

/**
 * Re-enfileira uma demanda (ex: após erro): volta pra 'todo', limpa erro e zera a
 * contabilidade desnormalizada (a ponte faz SET no re-run, então recomeça do zero).
 */
export async function retryDemand(id: string): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase
    .from('team_demands')
    .update({
      status: 'todo', error: null, retry_count: 0, started_at: null, finished_at: null,
      cost_usd: 0, total_tokens: 0, duration_ms: 0, result: null,
      // re-rodar = agora (sem isso uma demanda agendada pro futuro esperaria de novo)
      scheduled_at: new Date().toISOString(),
    })
    .eq('id', id);
  if (error) throw error;
}

export async function deleteDemand(id: string): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.from('team_demands').delete().eq('id', id);
  if (error) throw error;
}

/** Realtime de uma demanda só (cartão de andamento no chat). */
export function subscribeDemand(id: string, onChange: () => void): () => void {
  const sb = supabase;
  if (!sb) return () => {};
  const ch = sb
    .channel(`team-demand:${id}:${++demandsSeq}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'team_demands', filter: `id=eq.${id}` }, () => onChange())
    .subscribe();
  return () => { sb.removeChannel(ch); };
}

/** Realtime — o Kanban vê as demandas moverem sozinhas (todo→doing→done). */
let demandsSeq = 0;
export function subscribeDemands(userId: string, onChange: () => void): () => void {
  const sb = supabase;
  if (!sb) return () => {};
  const ch = sb
    .channel(`team-demands:${userId}:${++demandsSeq}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'team_demands' }, () => onChange())
    .subscribe();
  return () => { sb.removeChannel(ch); };
}
