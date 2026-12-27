/** Pergunta no meio da tarefa e arquivos da pasta de trabalho (quem resolve é a ponte). */
import { supabase } from '@/lib/supabase';

export interface QuestionOption { label: string; description?: string }
export interface AskedQuestion { question: string; header?: string; multiSelect?: boolean; options: QuestionOption[] }
export interface ChatQuestion { id: string; sessionId: string; questions: AskedQuestion[]; expiresAt: string }
export interface QuestionAnswer { question: string; answer: string }

export async function getPendingQuestion(sessionId: string): Promise<ChatQuestion | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('chat_questions')
    .select('id,session_id,questions,expires_at')
    .eq('session_id', sessionId)
    .eq('status', 'pending')
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: true })
    .limit(1);
  if (error) throw error;
  const r = data?.[0];
  return r ? { id: r.id, sessionId: r.session_id, questions: r.questions as AskedQuestion[], expiresAt: r.expires_at } : null;
}

export async function answerQuestion(id: string, answers: QuestionAnswer[]): Promise<void> {
  if (!supabase) throw new Error('Supabase não configurado');
  const { error, count } = await supabase
    .from('chat_questions')
    .update({ status: 'answered', answers, answered_at: new Date().toISOString() }, { count: 'exact' })
    .eq('id', id)
    .eq('status', 'pending');
  if (error) throw error;
  if (count === 0) throw new Error('ela já foi respondida ou o tempo acabou');
}

let seq = 0;
export function subscribeQuestions(sessionId: string, onChange: () => void): () => void {
  const sb = supabase;
  if (!sb) return () => {};
  const ch = sb
    .channel(`chat-questions:${++seq}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_questions', filter: `session_id=eq.${sessionId}` }, () => onChange())
    .subscribe();
  return () => { sb.removeChannel(ch); };
}

const FILES_TTL_MS = 60_000;
const filesCache = new Map<string, { at: number; files: Promise<string[]> }>();

/** Lista da pasta da conversa (vazio = pasta padrão do colaborador). Uma ida à ponte por minuto. */
export function listWorkFiles(agentId: string, folder: string | null): Promise<string[]> {
  const key = `${agentId}|${folder ?? ''}`;
  const hit = filesCache.get(key);
  if (hit && Date.now() - hit.at < FILES_TTL_MS) return hit.files;
  const files = requestFiles(agentId, folder);
  filesCache.set(key, { at: Date.now(), files });
  files.catch(() => { if (filesCache.get(key)?.files === files) filesCache.delete(key); });
  return files;
}

async function requestFiles(agentId: string, folder: string | null): Promise<string[]> {
  if (!supabase) return [];
  const { data: req, error } = await supabase.from('work_file_requests').insert({ agent_id: agentId, folder }).select('id').single();
  if (error) throw error;
  const deadline = Date.now() + 12_000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 350));
    const { data } = await supabase.from('work_file_requests').select('status,files,error').eq('id', req.id).maybeSingle();
    if (data?.status === 'done') return (data.files as string[]) ?? [];
    if (data?.status === 'error') throw new Error(data.error || 'erro ao listar arquivos');
  }
  throw new Error('a ponte não respondeu');
}
