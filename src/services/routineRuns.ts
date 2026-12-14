/**
 * Execuções das rotinas do daemon (briefing, varredura de alerta) — tabela
 * `ops_routine_runs`, gravada pelo proactive.v2.js do Bukowiski no Mac.
 * Também traz o snapshot da memória local (vault + índice de conversas).
 */
import { supabase } from '@/lib/supabase';

export type RoutineRunStatus = 'ok' | 'alert' | 'error';

export interface RoutineRunDetail {
  /** Agenda vigente no daemon (env BUKOWISKI_BRIEFING_AT / BUKOWISKI_ALERT_HOURS). */
  schedule?: { briefing?: string; alerts?: number[] };
  /** Varredura pedida na hora (WhatsApp), fora da agenda. */
  manual?: boolean;
  /** Apps monitorados no Coolify (varredura de alerta / briefing). */
  systems?: { total: number; down: { name: string; status: string }[] } | null;
  /** Memória que só existe no Mac: vault markdown + memory.db (FTS das conversas). */
  memory?: {
    vaultNotes?: number;
    vaultFacts?: number;
    clients?: number;
    indexedMessages?: number;
    indexedConversations?: number;
  } | null;
}

export interface RoutineRun {
  id: string;
  routine: string;
  status: RoutineRunStatus;
  summary: string | null;
  detail: RoutineRunDetail;
  ranAt: string;
}

interface Row {
  id: string;
  routine: string;
  status: RoutineRunStatus;
  summary: string | null;
  detail: RoutineRunDetail | null;
  ran_at: string;
}

const toRun = (r: Row): RoutineRun => ({
  id: r.id,
  routine: r.routine,
  status: r.status,
  summary: r.summary,
  detail: r.detail ?? {},
  ranAt: r.ran_at,
});

/** Últimas execuções (mais recente primeiro). Tabela ausente → lista vazia. */
export async function listRoutineRuns(limit = 30): Promise<RoutineRun[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('ops_routine_runs')
    .select('id, routine, status, summary, detail, ran_at')
    .order('ran_at', { ascending: false })
    .limit(limit);
  if (error) {
    // Migration ainda não aplicada: o painel mostra "aguardando o daemon".
    if (error.code === '42P01' || error.code === 'PGRST205') return [];
    throw error;
  }
  return (data as Row[]).map(toRun);
}

let seq = 0;
export function subscribeRoutineRuns(onInsert: (run: RoutineRun) => void): () => void {
  const sb = supabase;
  if (!sb) return () => {};
  const ch = sb
    .channel(`ops-routine-runs:${++seq}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'ops_routine_runs' }, (p) => onInsert(toRun(p.new as Row)))
    .subscribe();
  return () => { sb.removeChannel(ch); };
}
