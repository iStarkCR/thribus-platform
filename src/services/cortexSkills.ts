/**
 * Catálogo de skills (tabela cortex_skills, migration 20261226_cortex_skills_catalog.sql).
 * Quem lê e grava os arquivos do Mac é a ponte (scripts/skills-sync.mjs): editar aqui
 * marca `sync_state = 'pending'` e ela aplica em até ~15s.
 */
import { supabase } from '@/lib/supabase';
import type { AccessAgent, CatalogSkill, SkillEngine, SkillOrigin, SkillSource, SyncState } from '@/lib/skillCatalog';
import { listSectors } from '@/services/sectors';
import type { Sector } from '@/types';

const TEAM_CLIENT = 'Thribus Tech (Interno)'; // o mesmo marcador da ponte
export const BUKOWISKI_ID = 'bukowiski-thribus';

export const cortexSkillsConfigured = Boolean(supabase);

export function slugify(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
}

// Sem o corpo: são centenas de skills e a lista recarrega a cada mudança.
const COLUMNS = 'id,slug,name,description,origin,source,plugin_name,managed,enabled,engines,gpt_needs,sector_id,access_restricted,access_agent_ids,'
  + 'access_sector_ids,usage_count,last_used_at,reviewed_at,has_secret,missing_since,sync_state,sync_error';

interface Row {
  id: string; slug: string; name: string; description: string | null; origin: SkillOrigin; source: SkillSource;
  plugin_name: string | null; managed: boolean; enabled: boolean; engines: SkillEngine[]; gpt_needs: string[]; sector_id: string | null; access_restricted: boolean;
  access_agent_ids: string[]; access_sector_ids: string[]; usage_count: number; last_used_at: string | null;
  reviewed_at: string | null; has_secret: boolean; missing_since: string | null; sync_state: SyncState; sync_error: string | null;
}
const toSkill = (r: Row): CatalogSkill => ({
  id: r.id, slug: r.slug, name: r.name, description: r.description, origin: r.origin, source: r.source,
  pluginName: r.plugin_name, managed: r.managed, enabled: r.enabled, engines: r.engines, gptNeeds: r.gpt_needs, sectorId: r.sector_id,
  accessRestricted: r.access_restricted, accessAgentIds: r.access_agent_ids, accessSectorIds: r.access_sector_ids,
  usageCount: r.usage_count, lastUsedAt: r.last_used_at, reviewedAt: r.reviewed_at, hasSecret: r.has_secret,
  missingSince: r.missing_since, syncState: r.sync_state, syncError: r.sync_error,
});

const db = () => {
  if (!supabase) throw new Error('Supabase não configurado');
  return supabase;
};
async function ok<T>(q: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data;
}

export async function listCortexSkills(): Promise<CatalogSkill[]> {
  return ((await ok(db().from('cortex_skills').select(COLUMNS).order('slug').limit(2000))) as unknown as Row[]).map(toSkill);
}

/** Menu `/` do chat: as que este colaborador pode chamar no Claude, sem o corpo (pesa). */
export async function listSkillMenu(agentId: string): Promise<Pick<CatalogSkill, 'slug' | 'name' | 'description'>[]> {
  const rows = await ok(db().from('cortex_skills')
    .select('slug,name,description,access_restricted,access_agent_ids,access_sector_ids')
    .eq('enabled', true).is('missing_since', null).contains('engines', ['claude']).not('source', 'like', 'gpt%')
    .order('slug').limit(2000)) ?? [];
  if (!rows.some((r) => r.access_restricted)) return rows;
  const agent = await ok(db().from('agents').select('sector_id').eq('id', agentId).maybeSingle());
  return rows.filter((r) => !r.access_restricted || r.access_agent_ids.includes(agentId)
    || Boolean(agent?.sector_id && r.access_sector_ids.includes(agent.sector_id)));
}

export async function getSkillBody(id: string): Promise<string> {
  return ((await ok(db().from('cortex_skills').select('body').eq('id', id).single())) as { body: string }).body;
}

export interface SkillVersion { id: string; description: string | null; body: string; changedBy: 'painel' | 'mac'; createdAt: string }
export async function listSkillVersions(skillId: string): Promise<SkillVersion[]> {
  const rows = await ok(db().from('cortex_skill_versions').select('id,description,body,changed_by,created_at')
    .eq('skill_id', skillId).order('created_at', { ascending: false }).limit(30));
  return (rows ?? []).map((r) => ({ id: r.id, description: r.description, body: r.body, changedBy: r.changed_by, createdAt: r.created_at }));
}

export async function createCortexSkill(userId: string | null, input: {
  name: string; slug: string; description: string; body: string; sectorId: string | null;
}): Promise<CatalogSkill> {
  return toSkill(await ok(db().from('cortex_skills').insert({
    user_id: userId, slug: input.slug, name: input.name, description: input.description, body: input.body,
    sector_id: input.sectorId, origin: 'bukowiski', source: 'panel', managed: true, enabled: true, engines: ['claude', 'gpt'], sync_state: 'pending',
  }).select(COLUMNS).single()) as unknown as Row);
}

export type SkillPatch = Partial<Pick<CatalogSkill,
  'enabled' | 'engines' | 'origin' | 'sectorId' | 'accessRestricted' | 'accessAgentIds' | 'accessSectorIds' | 'reviewedAt'>>;
export async function updateSkill(id: string, p: SkillPatch): Promise<void> {
  const row = {
    enabled: p.enabled, engines: p.engines, origin: p.origin, sector_id: p.sectorId, access_restricted: p.accessRestricted,
    access_agent_ids: p.accessAgentIds, access_sector_ids: p.accessSectorIds, reviewed_at: p.reviewedAt,
  };
  await ok(db().from('cortex_skills').update(row).eq('id', id)); // undefined não vai no JSON
}

export async function saveSkillContent(id: string, content: { description: string; body: string }): Promise<void> {
  await ok(db().from('cortex_skills').update({ ...content, sync_state: 'pending', sync_error: null }).eq('id', id));
}

/** Mudou no painel e no Mac: 'force' grava a do painel, 'reload' traz a do Mac. */
export async function resolveSkillConflict(id: string, keep: 'force' | 'reload'): Promise<void> {
  await ok(db().from('cortex_skills').update({ sync_state: keep, sync_error: null }).eq('id', id));
}

export async function deleteCortexSkill(id: string): Promise<void> {
  await ok(db().from('cortex_skills').delete().eq('id', id));
}

let seq = 0;
export function subscribeCortexSkills(onChange: () => void): () => void {
  const sb = supabase;
  if (!sb) return () => {};
  let timer: ReturnType<typeof setTimeout> | undefined; // a sincronização muda várias de uma vez
  const ch = sb
    .channel(`cortex-skills:${++seq}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'cortex_skills' }, () => {
      clearTimeout(timer);
      timer = setTimeout(onChange, 400);
    })
    .subscribe();
  return () => { clearTimeout(timer); sb.removeChannel(ch); };
}

/** Colaboradores internos (os que rodam pela ponte, no Mac) e os setores da empresa deles. */
export async function listSkillTeam(): Promise<{ agents: AccessAgent[]; sectors: Sector[] }> {
  const rows = (await ok(db().from('agents').select('id,name,sector_id,workspace_id').eq('client', TEAM_CLIENT).order('name'))) ?? [];
  const ws = rows.find((a) => a.id === BUKOWISKI_ID)?.workspace_id ?? rows[0]?.workspace_id;
  return {
    agents: rows.map((a) => ({ id: a.id, name: a.name, sectorId: a.sector_id ?? undefined })),
    sectors: ws ? await listSectors(ws) : [],
  };
}
