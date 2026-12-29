/**
 * Apps que dá pra conectar (cortex_apps) e as conexões (cortex_connections), migration
 * 20261227_cortex_connections.sql. Quem conecta é a ponte (scripts/connections.mjs): o painel
 * só pede, abre a página do serviço e acompanha. A credencial nunca passa por aqui.
 */
import { CONNECT_PATH } from '@/lib/authReturn';
import { supabase } from '@/lib/supabase';

export const SITE = 'https://thribus-platform.vercel.app';
export const PAGE = 48;

export type AppAuth = 'oauth' | 'open' | 'own_app' | 'key' | 'chatgpt' | 'blocked';
export interface ConnectableApp {
  id: string; source: 'claude' | 'chatgpt'; connKey: string | null; name: string; description: string; author: string | null;
  category: string; iconUrl: string | null; linkUrl: string | null; auth: AppAuth | null; connected: boolean;
}
export interface Connection {
  key: string; appId: string | null; name: string; status: 'pedido' | 'autorizar' | 'codigo' | 'conectado' | 'erro' | 'desconectar'; authUrl: string | null; error: string | null; updatedAt: string;
}
export interface AppFilter { source: 'all' | 'claude' | 'chatgpt'; search: string; category: string; onlyConnected: boolean }

interface AppRow {
  id: string; source: 'claude' | 'chatgpt'; conn_key: string | null; name: string; description: string; author: string | null;
  category: string; icon_url: string | null; link_url: string | null; auth: AppAuth | null; connected: boolean;
}

/** O que o usuário digita não pode virar sintaxe do filtro (vírgula, parêntese, curinga). */
export const searchTerm = (text: string) => text.replace(/[^\p{L}\p{N}\s.&+-]/gu, ' ').replace(/\s+/g, ' ').trim();

export async function listApps(f: AppFilter, connectedIds: string[], page: number): Promise<{ apps: ConnectableApp[]; total: number }> {
  if (!supabase) return { apps: [], total: 0 };
  let q = supabase.from('cortex_apps').select('id,source,conn_key,name,description,author,category,icon_url,link_url,auth,connected', { count: 'exact' });
  if (f.source !== 'all') q = q.eq('source', f.source);
  if (f.category) q = q.eq('category', f.category);
  const term = searchTerm(f.search);
  if (term) q = q.or(`name.ilike."%${term}%",description.ilike."%${term}%"`);
  if (f.onlyConnected) q = q.or(`connected.eq.true,id.in.(${connectedIds.map((id) => `"${id}"`).join(',')})`);
  const { data, count, error } = await q.order('rank').order('id').range(page * PAGE, page * PAGE + PAGE - 1);
  if (error) throw new Error(error.message);
  return {
    total: count ?? 0,
    apps: (data as AppRow[]).map((r) => ({
      id: r.id, source: r.source, connKey: r.conn_key, name: r.name, description: r.description, author: r.author,
      category: r.category, iconUrl: r.icon_url, linkUrl: r.link_url, auth: r.auth, connected: r.connected,
    })),
  };
}

export async function listConnections(): Promise<Connection[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.from('cortex_connections').select('key,app_id,name,status,auth_url,error,updated_at');
  if (error) throw new Error(error.message);
  return (data as Array<{ key: string; app_id: string | null; name: string; status: Connection['status']; auth_url: string | null; error: string | null; updated_at: string }>)
    .map((r) => ({ key: r.key, appId: r.app_id, name: r.name, status: r.status, authUrl: r.auth_url, error: r.error, updatedAt: r.updated_at }));
}

/** Link de autorização que ainda vale: o pedido vence em 15 min (cortex_connection_callback). */
export function liveAuthUrl(c: Connection, now = Date.now()): string | null {
  const live = c.status === 'autorizar' && now - Date.parse(c.updatedAt) < 14 * 60_000;
  return live && /^https:\/\//.test(c.authUrl ?? '') ? c.authUrl : null;
}

const redirectUri = () => `${/^https?:$/.test(window.location.protocol) && !/tauri/.test(window.location.hostname) ? window.location.origin : SITE}${CONNECT_PATH}`;

async function write(row: Record<string, unknown>) {
  if (!supabase) throw new Error('Supabase não configurado');
  const { error } = await supabase.from('cortex_connections').upsert({ ...row, error: null, code: null, auth_url: null, state: null, updated_at: new Date().toISOString() }, { onConflict: 'key' });
  if (error) throw new Error(error.message);
}
export const requestConnection = (app: ConnectableApp) => write({ key: app.connKey, app_id: app.id, name: app.name, status: 'pedido', redirect_uri: redirectUri() });
export const disconnect = (c: Connection) => write({ key: c.key, app_id: c.appId, name: c.name, status: 'desconectar' });
/** Relê na conta ChatGPT quais apps estão conectados. */
export const refreshChatgpt = () => write({ key: 'chatgpt', name: 'ChatGPT', status: 'pedido' });

let seq = 0;
export function subscribeConnections(onChange: () => void): () => void {
  const sb = supabase;
  if (!sb) return () => {};
  const ch = sb.channel(`cortex-connections:${++seq}`).on('postgres_changes', { event: '*', schema: 'public', table: 'cortex_connections' }, onChange).subscribe();
  return () => { sb.removeChannel(ch); };
}

/** Página de volta: entrega o código à ponte e devolve o nome do app, ou null se o pedido venceu. */
export async function finishConnection(params: URLSearchParams): Promise<string | null> {
  if (!supabase) throw new Error('Supabase não configurado');
  const { data, error } = await supabase.rpc('cortex_connection_callback', {
    p_state: params.get('state') ?? '', p_code: params.get('code'), p_iss: params.get('iss'), p_error: params.get('error_description') ?? params.get('error'),
  });
  if (error) throw new Error(error.message);
  return data as string | null;
}
