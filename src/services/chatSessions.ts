/**
 * Sessões + pastas do chat com colaborador (estilo Claude).
 * Cada sessão é uma conversa; pastas organizam sessões. Tudo por (user, agente).
 */

import { ROOM_TURN } from '@/lib/room';
import type { TitleSize } from '@/lib/sessionTitle';
import { supabase } from '@/lib/supabase';
import { addGuests, listGuests } from '@/services/chatRoom';

export interface ChatFolder {
  id: string;
  name: string;
  sortOrder: number;
  parentId: string | null;
  color: string | null;
}

export interface ChatSession {
  id: string;
  agentId: string;
  folderId: string | null;
  title: string;
  updatedAt: string;
  contextTokens: number;
  archivedAt: string | null;
  color: string | null;
  titleSize: TitleSize | null;    // null = normal
  pinnedAt: string | null;
  workingDir: string | null;
  compactedAt: string | null;     // última compactação (caminho C)
  compactRequested: boolean;      // botão "Compactar" disparado, aguardando a ponte
  isolate: boolean;               // trabalha numa cópia própria do repositório
  source: string;                 // 'panel' (digitada) | 'claude_code' (espelho cc-mirror) | 'side' (lateral, fora das listas)
}

const FOLDER_COLS = 'id,name,sort_order,parent_id,color';
const toFolder = (r: { id: string; name: string; sort_order: number; parent_id: string | null; color: string | null }): ChatFolder => ({
  id: r.id, name: r.name, sortOrder: r.sort_order, parentId: r.parent_id, color: r.color,
});

const SESSION_COLS = 'id,agent_id,folder_id,title,updated_at,context_tokens,archived_at,color,title_size,pinned_at,working_dir,compacted_at,compact_requested,source,isolate';
interface SessionRow {
  id: string; agent_id: string; folder_id: string | null; title: string; updated_at: string;
  context_tokens: number | null; archived_at: string | null; color: string | null; title_size: TitleSize | null; pinned_at: string | null;
  working_dir: string | null; compacted_at: string | null; compact_requested: boolean | null; source: string | null; isolate: boolean | null;
}
const toSession = (r: SessionRow): ChatSession => ({
  id: r.id, agentId: r.agent_id, folderId: r.folder_id, title: r.title, updatedAt: r.updated_at,
  contextTokens: r.context_tokens ?? 0, archivedAt: r.archived_at ?? null, color: r.color ?? null, titleSize: r.title_size ?? null, pinnedAt: r.pinned_at ?? null,
  workingDir: r.working_dir ?? null, compactedAt: r.compacted_at ?? null, compactRequested: r.compact_requested ?? false,
  source: r.source ?? 'panel', isolate: r.isolate ?? false,
});

export async function listFolders(agentId: string, userId: string): Promise<ChatFolder[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('chat_folders')
    .select(FOLDER_COLS)
    .eq('agent_id', agentId)
    .eq('user_id', userId)
    .order('sort_order', { ascending: true });
  if (error) throw error;
  return (data ?? []).map(toFolder);
}

export async function createFolder(
  agentId: string,
  userId: string,
  name: string,
  opts: { parentId?: string | null; color?: string | null } = {},
): Promise<ChatFolder> {
  if (!supabase) throw new Error('Supabase não configurado');
  const { data, error } = await supabase
    .from('chat_folders')
    .insert({ agent_id: agentId, user_id: userId, name, parent_id: opts.parentId ?? null, color: opts.color ?? null })
    .select(FOLDER_COLS)
    .single();
  if (error) throw error;
  return toFolder(data);
}

export async function updateFolder(id: string, patch: { name?: string; color?: string | null; parentId?: string | null }): Promise<void> {
  if (!supabase) return;
  const row: Record<string, unknown> = {};
  if (patch.name !== undefined) row.name = patch.name;
  if (patch.color !== undefined) row.color = patch.color;
  if (patch.parentId !== undefined) row.parent_id = patch.parentId;
  const { error } = await supabase.from('chat_folders').update(row).eq('id', id);
  if (error) throw error;
}

export async function deleteFolder(id: string): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.from('chat_folders').delete().eq('id', id);
  if (error) throw error;
}

export async function listSessions(agentId: string, userId: string): Promise<ChatSession[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('chat_sessions')
    .select(SESSION_COLS)
    .eq('agent_id', agentId)
    .eq('user_id', userId)
    .neq('source', 'side')
    .order('updated_at', { ascending: false });
  if (error) throw error;
  return ((data ?? []) as SessionRow[]).map(toSession);
}

export async function getSession(id: string): Promise<ChatSession | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.from('chat_sessions').select(SESSION_COLS).eq('id', id).maybeSingle();
  if (error) throw error;
  return data ? toSession(data as SessionRow) : null;
}

/** Conversas recentes do usuário (todos os colaboradores) — destino do retorno de uma demanda. */
export async function listRecentSessions(userId: string, limit = 25): Promise<ChatSession[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('chat_sessions')
    .select(SESSION_COLS)
    .eq('user_id', userId)
    .is('archived_at', null)
    .neq('source', 'side')
    .order('updated_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return ((data ?? []) as SessionRow[]).map(toSession);
}

export async function createSession(
  agentId: string,
  userId: string,
  opts: { folderId?: string | null; title?: string; workingDir?: string | null; isolate?: boolean; modelOverride?: string | null; effortOverride?: string | null } = {},
): Promise<ChatSession> {
  if (!supabase) throw new Error('Supabase não configurado');
  const { data, error } = await supabase
    .from('chat_sessions')
    .insert({
      agent_id: agentId,
      user_id: userId,
      folder_id: opts.folderId ?? null,
      title: opts.title ?? UNTITLED,
      working_dir: opts.workingDir ?? null,
      isolate: Boolean(opts.workingDir && opts.isolate),
      model_override: opts.modelOverride ?? null,
      effort_override: opts.modelOverride ? opts.effortOverride ?? null : null,
    })
    .select(SESSION_COLS)
    .single();
  if (error) throw error;
  return toSession(data as SessionRow);
}

/** Conversa lateral: fora das listas; a ponte parte de uma cópia da sessão da principal. */
export async function createSideSession(parent: ChatSession, userId: string): Promise<ChatSession> {
  if (!supabase) throw new Error('Supabase não configurado');
  const { data: own } = await supabase.from('chat_sessions').select('model_override,effort_override').eq('id', parent.id).maybeSingle();
  const { data, error } = await supabase
    .from('chat_sessions')
    .insert({
      agent_id: parent.agentId, user_id: userId, title: `Lateral de ${parent.title}`, working_dir: parent.workingDir,
      source: 'side', side_of: parent.id,
      model_override: own?.model_override ?? null, effort_override: own?.effort_override ?? null,
    })
    .select(SESSION_COLS)
    .single();
  if (error) throw error;
  return toSession(data as SessionRow);
}

export async function findSideSession(parentId: string): Promise<ChatSession | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('chat_sessions')
    .select(SESSION_COLS)
    .eq('side_of', parentId)
    .order('created_at', { ascending: false })
    .limit(1);
  if (error) throw error;
  return data?.[0] ? toSession(data[0] as SessionRow) : null;
}

/** Título de conversa que ainda não ganhou o nome da primeira fala. */
export const UNTITLED = 'Nova conversa';

export async function renameSession(id: string, title: string): Promise<void> {
  if (!supabase || !id) return; // id falsy → evita .eq('id', "undefined") → uuid error
  const { error } = await supabase.from('chat_sessions').update({ title, updated_at: new Date().toISOString() }).eq('id', id);
  if (error) throw error;
}

export async function moveSession(id: string, folderId: string | null): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.from('chat_sessions').update({ folder_id: folderId }).eq('id', id);
  if (error) throw error;
}

export async function deleteSession(id: string): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.from('chat_sessions').delete().eq('id', id);
  if (error) throw error;
}

export async function setSessionArchived(id: string, archived: boolean): Promise<string | null> {
  if (!supabase) return null;
  const archivedAt = archived ? new Date().toISOString() : null;
  const { error } = await supabase.from('chat_sessions').update({ archived_at: archivedAt }).eq('id', id);
  if (error) throw error;
  return archivedAt;
}

export async function setSessionColor(id: string, color: string | null): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.from('chat_sessions').update({ color }).eq('id', id);
  if (error) throw error;
}

export async function setSessionTitleSize(id: string, titleSize: TitleSize | null): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.from('chat_sessions').update({ title_size: titleSize }).eq('id', id);
  if (error) throw error;
}

export async function setSessionPinned(id: string, pinned: boolean): Promise<string | null> {
  if (!supabase) return null;
  const pinnedAt = pinned ? new Date().toISOString() : null;
  const { error } = await supabase.from('chat_sessions').update({ pinned_at: pinnedAt }).eq('id', id);
  if (error) throw error;
  return pinnedAt;
}

// Pasta de trabalho da conversa — o bridge usa como cwd do claude (null = default
// do colaborador). Ver cortex_work_folders (allowlist) + [[work-folders]].
export async function setSessionWorkingDir(id: string, path: string | null): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.from('chat_sessions').update({ working_dir: path }).eq('id', id);
  if (error) throw error;
}

export async function setSessionIsolate(id: string, isolate: boolean): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.from('chat_sessions').update({ isolate }).eq('id', id);
  if (error) throw error;
}

const ISOLATE_KEY = 'thribus.isolate';
/** Última escolha de “cópia própria” vale pra próxima conversa. Nasce ligada. */
export const isolatePreference = {
  get: () => { try { return localStorage.getItem(ISOLATE_KEY) !== '0'; } catch { return true; } },
  set: (on: boolean) => { try { localStorage.setItem(ISOLATE_KEY, on ? '1' : '0'); } catch { /* sem storage, vale só agora */ } },
};

// Compactar conversa (caminho C): seta a flag; a ponte gera o resumo, insere o
// marcador (role='system'), grava a semente e zera a sessão do claude. O
// histórico visual fica intacto. Ver bukowiski-bridge.mjs / [[chat-blocos-ricos]].
export async function requestCompaction(sessionId: string): Promise<void> {
  if (!supabase) throw new Error('Supabase não configurado');
  const { error } = await supabase.from('chat_sessions').update({ compact_requested: true }).eq('id', sessionId);
  if (error) throw error;
}

// ─── Pastas de trabalho (curadas + "Abrir pasta…") ─────────────────────────
export interface WorkFolder { id: string; label: string; path: string; sort: number }
export async function listWorkFolders(): Promise<WorkFolder[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('cortex_work_folders')
    .select('id,label,path,sort')
    .eq('active', true)
    .order('sort', { ascending: true })
    .order('label', { ascending: true });
  if (error) throw error;
  return (data ?? []).map((r) => ({ id: r.id, label: r.label, path: r.path, sort: r.sort }));
}
export async function addWorkFolder(label: string, path: string): Promise<WorkFolder> {
  if (!supabase) throw new Error('Supabase não configurado');
  const { data, error } = await supabase
    .from('cortex_work_folders')
    .insert({ label, path, sort: 90 })
    .select('id,label,path,sort')
    .single();
  if (error) throw error;
  return { id: data.id, label: data.label, path: data.path, sort: data.sort };
}

/** Pasta fora da lista curada entra nela: a ponte só roda em pasta cadastrada. */
export async function ensureWorkFolder(path: string): Promise<WorkFolder> {
  const clean = path.replace(/\/+$/, '');
  const known = (await listWorkFolders()).find((f) => f.path === clean);
  return known ?? addWorkFolder(clean.split('/').pop() || clean, clean);
}

// ─── Navegador de pastas (via bridge) ──────────────────────────────────────
// O painel não acessa o filesystem; pede pro bridge listar os subdiretórios de
// um caminho (vazio = home do daemon) e espera a resposta. Ver [[work-folders]].
export interface FsEntry { name: string; path: string }
export interface FsListing { base: string; items: FsEntry[] }
export async function browseFolder(path: string | null): Promise<FsListing> {
  if (!supabase) throw new Error('Supabase não configurado');
  const { data: ins, error } = await supabase
    .from('fs_browse_requests')
    .insert({ path: path ?? '' })
    .select('id')
    .single();
  if (error) throw error;
  const id = ins.id as string;

  return new Promise<FsListing>((res, rej) => {
    let done = false;
    const finish = (fn: () => void) => { if (done) return; done = true; clearInterval(poll); clearTimeout(timer); fn(); };
    const check = async () => {
      const { data } = await supabase!
        .from('fs_browse_requests')
        .select('status,entries,error')
        .eq('id', id)
        .maybeSingle();
      if (!data || data.status === 'pending') return;
      if (data.status === 'error') finish(() => rej(new Error(data.error || 'erro ao listar pasta')));
      else finish(() => res((data.entries as FsListing) ?? { base: path ?? '', items: [] }));
    };
    const poll = setInterval(check, 500);
    const timer = setTimeout(() => finish(() => rej(new Error('o bridge não respondeu (offline?)'))), 15000);
    check();
  });
}

/**
 * Duplica uma conversa (fork): cria uma nova sessão com o mesmo histórico, pra
 * ramificar sem mexer na original. A nova NÃO herda a sessão do claude nem a
 * janela de contexto — o daemon recomeça o contexto semeando com o histórico
 * copiado na próxima mensagem.
 */
export async function forkSession(source: ChatSession, userId: string): Promise<ChatSession> {
  if (!supabase) throw new Error('Supabase não configurado');
  const created = await createSession(source.agentId, userId, { folderId: source.folderId, title: `${source.title} (cópia)` });
  if (source.color) await setSessionColor(created.id, source.color);
  if (source.titleSize) await setSessionTitleSize(created.id, source.titleSize);
  await addGuests(created.id, await listGuests(source.id));
  const { data: msgs, error } = await supabase
    .from('collaborator_messages')
    .select('role,content,channel,attachments,created_at,agent_id,meta')
    .eq('session_id', source.id)
    .eq('status', 'done')
    .order('created_at', { ascending: true });
  if (error) throw error;
  if (msgs && msgs.length) {
    // A vez passada entre colegas fica de fora: sem o meta, viraria fala do usuário.
    const rows = msgs.filter((m) => (m.meta as { type?: string } | null)?.type !== ROOM_TURN).map((m) => ({
      session_id: created.id, agent_id: m.agent_id, user_id: userId,
      role: m.role, content: m.content, status: 'done', channel: m.channel,
      attachments: m.attachments ?? null, created_at: m.created_at,
    }));
    const { error: insErr } = await supabase.from('collaborator_messages').insert(rows);
    if (insErr) throw insErr;
  }
  return { ...created, color: source.color, titleSize: source.titleSize };
}

/**
 * Volta a conversa: apaga a mensagem de `fromCreatedAt` e tudo que veio depois, e solta a sessão
 * do motor, que ainda lembraria do que saiu. A ponte recomeça do histórico que ficou.
 */
export async function rewindSession(id: string, fromCreatedAt: string): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.rpc('rewind_chat_session', { p_session_id: id, p_from: fromCreatedAt });
  if (error) throw error;
}

export async function touchSession(id: string): Promise<void> {
  if (!supabase || !id) return; // id falsy → evita .eq('id', "undefined") → uuid error
  await supabase.from('chat_sessions').update({ updated_at: new Date().toISOString() }).eq('id', id);
}

// ─── Uso agregado por sessão (tokens/custo consumidos por conversa) ───────────
export interface SessionUsage {
  costUsd: number;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  runs: number;
  lastAt: string | null;
}

/** Mapa session_id → canal de origem (telegram/talki/thribus). */
export async function getSessionsChannels(agentId: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!supabase) return out;
  const { data, error } = await supabase.rpc('chat_session_channels', { p_agent_id: agentId });
  if (error) throw error;
  for (const r of (data ?? []) as Array<{ session_id: string; channel: string }>) {
    out.set(String(r.session_id), r.channel);
  }
  return out;
}

/** Mapa session_id → uso somado (via RPC chat_session_usage). */
export async function getSessionsUsage(agentId: string): Promise<Map<string, SessionUsage>> {
  const out = new Map<string, SessionUsage>();
  if (!supabase) return out;
  const { data, error } = await supabase.rpc('chat_session_usage', { p_agent_id: agentId });
  if (error) throw error;
  for (const r of (data ?? []) as Array<Record<string, number | string | null>>) {
    out.set(String(r.session_id), {
      costUsd: Number(r.cost_usd) || 0,
      totalTokens: Number(r.total_tokens) || 0,
      inputTokens: Number(r.input_tokens) || 0,
      outputTokens: Number(r.output_tokens) || 0,
      cacheReadTokens: Number(r.cache_read_tokens) || 0,
      runs: Number(r.runs) || 0,
      lastAt: (r.last_at as string) ?? null,
    });
  }
  return out;
}
