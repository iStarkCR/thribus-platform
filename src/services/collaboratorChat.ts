/**
 * Chat direto com colaborador (Bukowiski etc.).
 *
 * Painel insere a msg do usuário (role='user', status='pending'); o daemon do
 * Claude Code grava a resposta (role='assistant'). Painel acompanha via realtime.
 */

import { supabase } from '@/lib/supabase';
import { plainImages } from '@/lib/generatedImage';

export type ChatRole = 'user' | 'assistant' | 'system'; // 'system' = marcador de compactação (divisor + TL;DR)
export type ChatStatus = 'pending' | 'processing' | 'done' | 'error' | 'cancelled';
export type ChatChannel = 'thribus' | 'telegram' | 'talki';

export interface Attachment {
  path: string;   // caminho no bucket chat-attachments (ou `local:…`, só uma chave, quando há `local`)
  name: string;
  mime: string;
  size: number;
  previewUrl?: string; // object URL local (miniatura instantânea no composer, antes do upload terminar)
  local?: string; // caminho no Mac: o arquivo não subiu, a ponte lê direto dele
}

export interface ChatMessage {
  id: string;
  sessionId: string | null;
  agentId: string;
  userId: string;
  role: ChatRole;
  content: string;
  status: ChatStatus;
  channel: ChatChannel;
  error: string | null;
  attachments: Attachment[];
  createdAt: string;
  /** Ponte pegou a msg (fim da fila). Só na msg do usuário. */
  startedAt?: string | null;
  finishedAt?: string | null;
  /** Quanto levou pra processar o pedido (msg do usuário). */
  durationMs?: number | null;
  meta?: ChatMessageMeta | null;
}

/** Metadados de mensagens especiais (callback de demanda, pedido mandado pro quadro…). */
export interface ChatMessageMeta {
  type?: 'demand_callback' | 'sent_to_demands' | 'files_restored' | 'pr_fix' | 'pr_update' | 'room_turn';
  demand_id?: string;
  status?: 'done' | 'error';
  title?: string;
  consumed?: boolean;
  recovered?: boolean;
  /** Resposta do assistente → id da msg do usuário que ela responde. */
  reply_to?: string;
  /** Msg do usuário lida no meio de uma tarefa → id do pedido que estava rodando (a resposta sai nele). */
  steered_into?: string;
  /** Pedido feito de dentro de outra conversa (por voz ou pelo agente dela). */
  from_chat?: { id: string | null; title: string | null };
  /** Passagem da tarefa em andamento pro time: o painel pede, a ponte responde. */
  to_team?: 'requested' | 'unavailable' | 'moved';
  /** Sessão do claude que foi junto com a demanda (o chat segue numa cópia). */
  moved_session?: string;
  /** Modo plano: no pedido, a ponte trava a edição; na resposta, o painel oferece executar. */
  plan?: boolean;
  /** Foto da pasta: antes desta mensagem ou, no aviso de retorno, antes de voltar. */
  point?: string;
  /** O que a resposta mudou nos arquivos. */
  changes?: { from: string; to: string; files: number; add: number; del: number };
  /** PR que gerou o pedido de correção ou o aviso. */
  number?: number;
  url?: string;
  /** O que o usuário provavelmente vai querer dizer depois desta resposta. */
  suggestion?: string;
  /** O plano do modelo escolhido estava sem limite e o outro motor respondeu. */
  swap?: EngineSwap;
  /** Sala: quem fala depois (`next`) e, na vez passada por um colega, de quem veio e o que ele pediu. */
  room?: { next?: string[]; from?: string; ask?: string; origin?: string; passes?: number };
}

export interface EngineSwap {
  from: 'claude' | 'gpt';
  model: string;
  effort: string | null;
  until: string | null; // renovação do plano esgotado; null = horário desconhecido
}

// ─── Reply / quote (estilo WhatsApp) ────────────────────────────────────────
// Sem coluna no banco: a referência da mensagem citada viaja num MARCADOR no
// início do `content` da mensagem do usuário — `<!--reply {json}-->\n<texto>`.
// O marcador é invisível ao usuário (parseReply o separa pra render) e é lido
// pela ponte (bukowiski-bridge) pra injetar o contexto da citação no prompt do
// Claude. Só mensagens role='user' carregam o marcador.
export interface ReplyRef {
  id: string;
  role: ChatRole;
  text: string; // trecho resumido da mensagem citada
  agentId?: string; // na sala, quem disse
  by?: string;
}

// Terminador por `-->`; o texto da citação é sanitizado (sem `-->`) ao montar,
// então o JSON nunca contém o terminador e o parse é robusto a `{`/`}` no texto.
const REPLY_MARKER_RE = /^<!--reply ([\s\S]*?)-->\n?/;

/** Resume um trecho pra usar como citação (tira markdown/código, colapsa espaço). */
export function summarizeForQuote(text: string): string {
  return plainImages(parseReply(text).body)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*`_|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

/** Prefixa o marcador de reply no conteúdo (no-op quando não há citação). */
export function buildReplyContent(reply: ReplyRef | null | undefined, text: string): string {
  if (!reply) return text;
  const safe = reply.text.replace(/-->/g, '— >').replace(/\s+/g, ' ').trim().slice(0, 240);
  const meta = JSON.stringify({ id: reply.id, role: reply.role, text: safe, agentId: reply.agentId, by: reply.by });
  return `<!--reply ${meta}-->\n${text}`;
}

/** Separa o marcador de reply do corpo da mensagem. */
export function parseReply(content: string): { reply: ReplyRef | null; body: string } {
  const m = REPLY_MARKER_RE.exec(content);
  if (!m) return { reply: null, body: content };
  try {
    const r = JSON.parse(m[1]) as ReplyRef;
    if (r && typeof r.text === 'string' && typeof r.id === 'string') {
      return { reply: r, body: content.slice(m[0].length) };
    }
  } catch { /* marcador malformado → trata o conteúdo inteiro como texto */ }
  return { reply: null, body: content };
}

const ATTACH_BUCKET = 'chat-attachments';

/** Sobe um arquivo pro bucket e devolve o metadado pra anexar na mensagem. */
export async function uploadAttachment(userId: string, sessionId: string | null, file: File): Promise<Attachment> {
  if (!supabase) throw new Error('Supabase não configurado');
  const safe = file.name.replace(/[^\w.\-]+/g, '_').slice(-80);
  const rand = Math.random().toString(36).slice(2, 10);
  const path = `${userId}/${sessionId ?? 'avulso'}/${Date.now()}-${rand}-${safe}`;
  const { error } = await supabase.storage.from(ATTACH_BUCKET).upload(path, file, {
    contentType: file.type || 'application/octet-stream',
    upsert: false,
  });
  if (error) throw error;
  return { path, name: file.name, mime: file.type || 'application/octet-stream', size: file.size };
}

/** URL assinada (temporária) pra exibir/baixar o anexo no chat. */
export async function attachmentUrl(path: string): Promise<string | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.storage.from(ATTACH_BUCKET).createSignedUrl(path, 3600);
  if (error) return null;
  return data?.signedUrl ?? null;
}

export const chatConfigured = Boolean(supabase);

interface Row {
  id: string;
  session_id: string | null;
  agent_id: string;
  user_id: string;
  role: ChatRole;
  content: string;
  status: ChatStatus;
  channel: ChatChannel;
  error: string | null;
  attachments: Attachment[] | null;
  created_at: string;
  started_at?: string | null;
  finished_at?: string | null;
  duration_ms?: number | null;
  meta?: ChatMessageMeta | null;
}

const toMsg = (r: Row): ChatMessage => ({
  id: r.id,
  sessionId: r.session_id,
  agentId: r.agent_id,
  userId: r.user_id,
  role: r.role,
  content: r.content,
  status: r.status,
  channel: r.channel,
  error: r.error,
  attachments: Array.isArray(r.attachments) ? r.attachments : [],
  createdAt: r.created_at,
  startedAt: r.started_at ?? null,
  finishedAt: r.finished_at ?? null,
  durationMs: r.duration_ms ?? null,
  meta: r.meta ?? null,
});

export async function listMessages(sessionId: string): Promise<ChatMessage[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('collaborator_messages')
    .select('*')
    .eq('session_id', sessionId)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data as Row[]).map(toMsg);
}

export async function sendMessage(
  sessionId: string,
  agentId: string,
  userId: string,
  content: string,
  attachments?: Attachment[],
  isVoice = false,
  meta: ChatMessageMeta | null = null,
): Promise<ChatMessage> {
  if (!supabase) throw new Error('Supabase não configurado');
  const { data, error } = await supabase
    .from('collaborator_messages')
    .insert({
      session_id: sessionId, agent_id: agentId, user_id: userId, role: 'user',
      content, status: 'pending', channel: 'thribus', is_voice: isVoice,
      attachments: attachments && attachments.length ? attachments : null,
      ...(meta ? { meta } : {}),
    })
    .select('*')
    .single();
  if (error) throw error;
  return toMsg(data as Row);
}

/**
 * Pedido mandado pro quadro de demandas em vez de rodar no chat: grava a mensagem
 * do usuário já 'done' (a ponte só pega 'pending', então não executa aqui) com o
 * vínculo da demanda. O resultado volta nesta conversa (callback da ponte).
 */
export async function recordSentToDemands(
  sessionId: string,
  agentId: string,
  userId: string,
  content: string,
  demandId: string,
): Promise<ChatMessage> {
  if (!supabase) throw new Error('Supabase não configurado');
  const { data, error } = await supabase
    .from('collaborator_messages')
    .insert({
      session_id: sessionId, agent_id: agentId, user_id: userId, role: 'user',
      content, status: 'done', channel: 'thribus',
      meta: { type: 'sent_to_demands', demand_id: demandId },
    })
    .select('*')
    .single();
  if (error) throw error;
  return toMsg(data as Row);
}

/**
 * "Editar & reenviar": apaga a mensagem a partir de `fromCreatedAt` (inclusive) e
 * tudo que veio depois nela, pra não duplicar a conversa ao reenviar editado.
 */
export async function deleteMessagesFrom(sessionId: string, fromCreatedAt: string): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase
    .from('collaborator_messages')
    .delete()
    .eq('session_id', sessionId)
    .gte('created_at', fromCreatedAt);
  if (error) throw error;
}

/** Pede pra tarefa em andamento virar demanda sem parar. A ponte faz a passagem em ~2s. */
export async function requestTeamHandoff(messageId: string, meta: ChatMessageMeta | null): Promise<void> {
  if (!supabase) return;
  const { data, error } = await supabase
    .from('collaborator_messages')
    .update({ meta: { ...(meta ?? {}), to_team: 'requested' } })
    .eq('id', messageId)
    .eq('status', 'processing')
    .select('id');
  if (error) throw error;
  if (!data?.length) throw new Error('a tarefa já terminou');
}

/** Vez de um colega que falhou: volta pra fila, e a rodada segue dela. */
export async function retryTurn(messageId: string): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase
    .from('collaborator_messages')
    .update({ status: 'pending', error: null, started_at: null, finished_at: null, duration_ms: null })
    .eq('id', messageId)
    .eq('status', 'error');
  if (error) throw error;
}

/** Botão "Parar": marca a msg do usuário como cancelada → a ponte mata o claude. */
export async function cancelMessage(messageId: string): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase
    .from('collaborator_messages')
    .update({ status: 'cancelled' })
    .eq('id', messageId)
    .in('status', ['pending', 'processing']);
  if (error) throw error;
}

/**
 * Grava uma fala do modo voz em tempo real (transcrição do usuário ou do
 * assistente) já como 'done' — a ponte só pega 'pending', então não dispara o
 * Claude; serve pra conversa falada ficar no histórico do chat.
 */
export async function saveVoiceTranscript(
  sessionId: string,
  agentId: string,
  userId: string,
  role: 'user' | 'assistant',
  content: string,
): Promise<ChatMessage | null> {
  if (!supabase || !content.trim()) return null;
  const { data, error } = await supabase.from('collaborator_messages').insert({
    session_id: sessionId, agent_id: agentId, user_id: userId, role,
    content: content.trim(), status: 'done', channel: 'thribus', is_voice: true,
  }).select('*').single();
  if (error) throw error;
  return toMsg(data as Row);
}

/** Fala dirigida à chamada ("sim, vem pra cá"), não à conversa: sai do chat. */
export async function dropTranscript(id: string): Promise<void> {
  const { error } = await supabase!.from('collaborator_messages').delete().eq('id', id).eq('is_voice', true).eq('status', 'done');
  if (error) throw error;
}

/** A fala já gravada vira o pedido: a ponte pega a mesma mensagem, sem duplicar no chat. */
export async function requestFromTranscript(id: string, content: string, isVoice: boolean): Promise<ChatMessage> {
  if (!supabase) throw new Error('Supabase não configurado');
  const { data, error } = await supabase
    .from('collaborator_messages')
    .update({ content, status: 'pending', is_voice: isVoice })
    .eq('id', id)
    .select('*')
    .single();
  if (error) throw error;
  return toMsg(data as Row);
}

export type ReplyOutcome =
  | { kind: 'done'; content: string }
  | { kind: 'error'; error: string }
  | { kind: 'cancelled' }
  | { kind: 'timeout' };

/** Resposta de um pedido já terminado ('' se não houver). */
export async function findReply(sessionId: string, messageId: string, createdAt: string): Promise<string> {
  if (!supabase) return '';
  const { data } = await supabase
    .from('collaborator_messages')
    .select('content,meta')
    .eq('session_id', sessionId)
    .eq('role', 'assistant')
    .eq('is_voice', false) // ignora as transcrições da própria camada de voz
    .gte('created_at', createdAt)
    .order('created_at', { ascending: false })
    .limit(5);
  // A resposta DESTE pedido (reply_to); sem o vínculo (ponte antiga), a mais
  // recente que não seja retorno de demanda chegando no meio.
  const list = (data ?? []) as { content?: string; meta?: ChatMessageMeta | null }[];
  const hit = list.find((r) => r.meta?.reply_to === messageId) ?? list.find((r) => r.meta?.type !== 'demand_callback');
  return hit?.content ?? '';
}

/**
 * Espera a ponte terminar a mensagem `userMsg` e devolve a resposta DELA. A ponte
 * marca a msg do usuário 'done' só depois de gravar a resposta, e a raia por
 * conversa é serial — então a resposta é o último assistant (não-voz) criado
 * depois da pergunta no instante em que ela vira 'done'.
 */
export async function waitForReply(
  userMsg: ChatMessage,
  opts: { timeoutMs: number; intervalMs?: number; signal?: AbortSignal },
): Promise<ReplyOutcome> {
  if (!supabase || !userMsg.sessionId) return { kind: 'error', error: 'sem sessão' };
  const sb = supabase;
  const deadline = Date.now() + opts.timeoutMs;
  const interval = opts.intervalMs ?? 1500;
  while (Date.now() < deadline) {
    if (opts.signal?.aborted) return { kind: 'cancelled' };
    const { data } = await sb.from('collaborator_messages').select('status,error').eq('id', userMsg.id).maybeSingle();
    const st = (data as { status?: ChatStatus; error?: string | null } | null)?.status;
    if (st === 'cancelled') return { kind: 'cancelled' };
    if (st === 'error') return { kind: 'error', error: (data as { error?: string | null }).error ?? 'erro na ponte' };
    if (st === 'done') return { kind: 'done', content: await findReply(userMsg.sessionId, userMsg.id, userMsg.createdAt) };
    await new Promise((r) => setTimeout(r, interval));
  }
  return { kind: 'timeout' };
}

/**
 * Realtime do thread do usuário. Chama onChange a cada insert/update, passando a
 * sessão afetada (pra quem quiser ignorar eventos de outras conversas). Reconecta
 * sozinho com backoff se o canal cair (Mac dorme, wifi oscila) — antes parava de
 * receber resposta silenciosamente.
 */
let chanSeq = 0;
export function subscribeChat(
  userId: string,
  onChange: (info?: { sessionId: string | null }) => void,
): () => void {
  const sb = supabase;
  if (!sb) return () => {};
  let channel: ReturnType<typeof sb.channel> | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;
  let closed = false;

  const connect = () => {
    if (closed) return;
    // Nome de canal único por assinante — vários componentes (TalkPage + orbe) podem
    // assinar o mesmo userId ao mesmo tempo. Reusar o nome quebra: o Supabase recusa
    // `.on()` num canal já `subscribe()`d.
    const ch = sb
      .channel(`collab-chat:${userId}:${++chanSeq}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'collaborator_messages', filter: `user_id=eq.${userId}` },
        (payload) => {
          const row = (payload.new ?? payload.old) as { session_id?: string } | null;
          onChange({ sessionId: row?.session_id ?? null });
        },
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') { attempt = 0; return; }
        if (closed) return;
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          if (retry) clearTimeout(retry);
          const delay = Math.min(15000, 1000 * 2 ** attempt++); // 1s,2s,4s… até 15s
          retry = setTimeout(() => { sb.removeChannel(ch); connect(); }, delay);
        }
      });
    channel = ch;
  };

  connect();

  return () => {
    closed = true;
    if (retry) clearTimeout(retry);
    if (channel) sb.removeChannel(channel);
  };
}

/**
 * Reescreve a mensagem do usuário num prompt mais claro/estruturado via edge
 * function `improve-prompt` (a chave OpenAI fica server-side, nunca no front).
 * Devolve o texto reescrito.
 */
export async function improvePrompt(agentId: string, text: string): Promise<string> {
  if (!supabase) throw new Error('Supabase não configurado');
  const { data, error } = await supabase.functions.invoke('improve-prompt', {
    body: { agentId, text },
  });
  if (error) throw error;
  return ((data as { improved?: string } | null)?.improved ?? '').trim();
}
