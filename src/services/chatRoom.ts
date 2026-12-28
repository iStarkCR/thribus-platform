/** Colaboradores convidados pra uma conversa. O dono dela é o `agentId` da sessão. */
import { supabase } from '@/lib/supabase';

export async function listGuests(sessionId: string): Promise<string[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('chat_session_guests')
    .select('agent_id')
    .eq('session_id', sessionId)
    .is('left_at', null)
    .order('joined_at', { ascending: true });
  if (error) throw error;
  return (data ?? []).map((r) => r.agent_id as string);
}

/** Quem já esteve na conversa volta com a memória dela. */
export async function addGuests(sessionId: string, agentIds: string[]): Promise<void> {
  if (!supabase || !agentIds.length) return;
  const { error } = await supabase
    .from('chat_session_guests')
    .upsert(agentIds.map((id) => ({ session_id: sessionId, agent_id: id, left_at: null })), { onConflict: 'session_id,agent_id' });
  if (error) throw error;
}

export async function removeGuest(sessionId: string, agentId: string): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase
    .from('chat_session_guests')
    .update({ left_at: new Date().toISOString() })
    .eq('session_id', sessionId)
    .eq('agent_id', agentId);
  if (error) throw error;
}
