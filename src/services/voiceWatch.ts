/** O que a chamada de voz precisa avisar: tarefas que terminaram e perguntas em aberto, em qualquer conversa. */
import { supabase } from '@/lib/supabase';
import { subscribeChat, type ChatMessageMeta } from '@/services/collaboratorChat';
import type { AskedQuestion } from '@/services/chatInteraction';

export interface FinishedTask {
  id: string;
  sessionId: string | null;
  status: 'done' | 'error';
  request: string;
  error: string | null;
  createdAt: string;
  durationMs: number | null;
  /** Retorno de demanda: a própria linha já é a resposta. */
  result: string | null;
}
export interface OpenQuestion { id: string; sessionId: string; questions: AskedQuestion[] }

interface Row {
  id: string; session_id: string | null; status: string; content: string; error: string | null;
  created_at: string; duration_ms: number | null; meta: ChatMessageMeta | null;
}
const COLS = 'id,session_id,status,content,error,created_at,duration_ms,meta';

/** Vez de colega, mensagem lida no meio de outra e tarefa que foi pro quadro não são fim de tarefa. */
const isEnd = (m: ChatMessageMeta | null) => m?.type !== 'room_turn' && !m?.steered_into && m?.to_team !== 'moved';

/** `mine`: pedidos feitos por voz; `closed` diz quais não rodam mais, mesmo sem aviso a dar (parados, lidos no meio de outro). */
export async function listVoiceNews(userId: string, since: string, mine: string[]): Promise<{ finished: FinishedTask[]; questions: OpenQuestion[]; closed: string[] }> {
  if (!supabase) return { finished: [], questions: [], closed: [] };
  const [tasks, demands, asked, own] = await Promise.all([
    supabase.from('collaborator_messages').select(COLS)
      .eq('user_id', userId).eq('role', 'user').eq('channel', 'thribus').in('status', ['done', 'error'])
      .gte('finished_at', since).order('finished_at', { ascending: false }).limit(20),
    supabase.from('collaborator_messages').select(COLS)
      .eq('user_id', userId).eq('role', 'assistant').eq('meta->>type', 'demand_callback')
      .gte('created_at', since).order('created_at', { ascending: false }).limit(20),
    supabase.from('chat_questions').select('id,session_id,questions')
      .eq('user_id', userId).eq('status', 'pending').gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: true }).limit(10),
    mine.length
      ? supabase.from('collaborator_messages').select('id').in('id', mine).in('status', ['done', 'error', 'cancelled'])
      : { data: [], error: null },
  ]);
  const error = tasks.error ?? demands.error ?? asked.error ?? own.error;
  if (error) throw error;
  const base = (r: Row) => ({ id: r.id, sessionId: r.session_id, createdAt: r.created_at, durationMs: r.duration_ms });
  return {
    finished: [
      ...((tasks.data ?? []) as Row[]).filter((r) => isEnd(r.meta)).map((r): FinishedTask => ({
        ...base(r), status: r.status === 'error' ? 'error' : 'done', request: r.content, error: r.error, result: null,
      })),
      ...((demands.data ?? []) as Row[]).map((r): FinishedTask => ({
        ...base(r), status: r.meta?.status === 'error' ? 'error' : 'done', request: r.meta?.title ?? '', error: null, result: r.content,
      })),
    ],
    questions: ((asked.data ?? []) as { id: string; session_id: string; questions: AskedQuestion[] }[])
      .map((q) => ({ id: q.id, sessionId: q.session_id, questions: q.questions })),
    closed: ((own.data ?? []) as { id: string }[]).map((r) => r.id),
  };
}

let seq = 0;
export function subscribeVoiceNews(userId: string, onChange: () => void): () => void {
  const sb = supabase;
  if (!sb) return () => {};
  const offChat = subscribeChat(userId, () => onChange());
  const ch = sb
    .channel(`voice-questions:${++seq}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_questions', filter: `user_id=eq.${userId}` }, () => onChange())
    .subscribe();
  return () => { offChat(); sb.removeChannel(ch); };
}
