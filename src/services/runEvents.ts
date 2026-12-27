/**
 * run_events — passos que o colaborador executa "por trás" (tool calls), pra
 * mostrar ao vivo no chat enquanto o "está pensando…" aparece. A ponte grava;
 * o painel assina por ref_id (id da mensagem de chat ou da demanda).
 */
import { supabase } from '@/lib/supabase';

/** Situação de um subagente, gravada na linha da chamada que o abriu. */
export interface AgentInfo {
  name: string;
  type: string | null;
  status: 'running' | 'done' | 'error' | 'stopped';
  activity: string | null;
  tokens: number | null;
  tools: number | null;
  ms: number | null;
  summary: string | null;
}

export interface TaskItem {
  id: string;
  text: string;
  /** A mesma tarefa no gerúndio ("Corrigindo o login"). */
  active: string | null;
  status: 'pending' | 'in_progress' | 'completed';
}

export interface RunEvent {
  id: string;
  seq: number;
  /** 'tool' = passo · 'tasks' = a lista de tarefas da execução. */
  kind: string;
  label: string | null;
  detail: string | null;
  input: string | null;
  result: string | null;
  createdAt: string;
  /** Fim do passo (tool_result chegou). Duração = finishedAt - createdAt. */
  finishedAt: string | null;
  toolUseId: string | null;
  /** toolUseId da chamada que abriu o subagente dono do passo; null = agente principal. */
  parentToolUseId: string | null;
  data: { agent?: AgentInfo; items?: TaskItem[] } | null;
}

interface Row {
  id: string; seq: number; kind: string; label: string | null; detail: string | null; input: string | null; result: string | null;
  created_at: string; finished_at?: string | null; tool_use_id?: string | null; parent_tool_use_id?: string | null; data?: RunEvent['data'];
}

/** Passos do ref em ordem. Com `ids`, só essas linhas. */
export async function listRunEvents(refId: string, ids?: string[]): Promise<RunEvent[]> {
  if (!supabase || !refId) return [];
  let query = supabase.from('run_events').select('*').eq('ref_id', refId);
  if (ids) query = query.in('id', ids);
  // Do fim pro começo: se a API cortar uma lista enorme, ficam os passos mais novos.
  const { data, error } = await query.order('seq', { ascending: false }).order('created_at', { ascending: false });
  if (error) throw error;
  return (data as Row[]).reverse().map((r) => ({
    id: r.id, seq: r.seq, kind: r.kind, label: r.label, detail: r.detail, input: r.input, result: r.result,
    createdAt: r.created_at, finishedAt: r.finished_at ?? null,
    toolUseId: r.tool_use_id ?? null, parentToolUseId: r.parent_tool_use_id ?? null, data: r.data ?? null,
  }));
}

let seqN = 0;
/** `onChange` recebe o id da linha que mudou, ou null quando é preciso reler tudo (conexão aberta ou refeita, linha apagada). */
export function subscribeRunEvents(refId: string, onChange: (id: string | null) => void): () => void {
  const sb = supabase;
  if (!sb || !refId) return () => {};
  const ch = sb
    .channel(`run-events:${refId}:${++seqN}`)
    // '*' (não só INSERT): o fim de cada passo chega como UPDATE (finished_at/result).
    .on('postgres_changes', { event: '*', schema: 'public', table: 'run_events', filter: `ref_id=eq.${refId}` }, (p) => onChange((p.new as { id?: string }).id ?? null))
    .subscribe((status) => { if (status === 'SUBSCRIBED') onChange(null); });
  return () => { sb.removeChannel(ch); };
}
