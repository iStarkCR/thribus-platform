/**
 * Ferramentas do time interno (cortex_tools, migration 20261226_cortex_tools_catalog.sql).
 * A ponte inclui e descreve (scripts/tools-sync.mjs) e aplica o bloqueio na próxima execução.
 */
import { supabase } from '@/lib/supabase';
import type { CatalogTool, ToolAgent, ToolKind, ToolOrigin, ToolUse } from '@/lib/toolCatalog';

const COLUMNS = 'id,key,name,description,origin,kind,category,controllable,essential,enabled,access_restricted,access_agent_ids,access_sector_ids,missing_since';
interface Row {
  id: string; key: string; name: string; description: string | null; origin: ToolOrigin; kind: ToolKind; category: string; controllable: boolean;
  essential: boolean; enabled: boolean; access_restricted: boolean; access_agent_ids: string[]; access_sector_ids: string[]; missing_since: string | null;
}

export async function listCortexTools(): Promise<CatalogTool[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.from('cortex_tools').select(COLUMNS).limit(1000);
  if (error) throw new Error(error.message);
  return (data as Row[]).map((r) => ({
    id: r.id, key: r.key, name: r.name, description: r.description ?? '', origin: r.origin, kind: r.kind, category: r.category,
    controllable: r.controllable, essential: r.essential, enabled: r.enabled, accessRestricted: r.access_restricted,
    accessAgentIds: r.access_agent_ids, accessSectorIds: r.access_sector_ids, missingSince: r.missing_since,
  }));
}

/** Agentes de todas as contas; o store só tem os da conta ativa. */
export async function listToolAgents(): Promise<ToolAgent[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.from('agents').select('id,name,client,tools').limit(1000);
  if (error) throw new Error(error.message);
  return (data as Array<Omit<ToolAgent, 'tools'> & { tools: string[] | null }>).map((a) => ({ ...a, tools: a.tools ?? [] }));
}

export async function listToolUsage(): Promise<ToolUse[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.rpc('cortex_tool_usage');
  if (error) throw new Error(error.message);
  return ((data ?? []) as Array<{ label: string; engine: ToolUse['engine']; agent_id: string; uses: number; last_used_at: string }>)
    .map((r) => ({ label: r.label, engine: r.engine, agentId: r.agent_id, uses: Number(r.uses), lastUsedAt: r.last_used_at }));
}

export type ToolPatch = Partial<Pick<CatalogTool, 'enabled' | 'category' | 'accessRestricted' | 'accessAgentIds' | 'accessSectorIds'>>;
export async function updateCortexTool(id: string, p: ToolPatch): Promise<void> {
  if (!supabase) throw new Error('Supabase não configurado');
  const { error } = await supabase.from('cortex_tools').update({
    enabled: p.enabled, category: p.category, access_restricted: p.accessRestricted, access_agent_ids: p.accessAgentIds, access_sector_ids: p.accessSectorIds,
  }).eq('id', id);
  if (error) throw new Error(error.message);
}

let seq = 0;
export function subscribeCortexTools(onChange: () => void): () => void {
  const sb = supabase;
  if (!sb) return () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ch = sb.channel(`cortex-tools:${++seq}`).on('postgres_changes', { event: '*', schema: 'public', table: 'cortex_tools' }, () => {
    clearTimeout(timer);
    timer = setTimeout(onChange, 400);
  }).subscribe();
  return () => { clearTimeout(timer); sb.removeChannel(ch); };
}
