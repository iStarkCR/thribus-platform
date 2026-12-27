/** Catálogo de skills do Bukowiski, do Claude e do ChatGPT: tipos e regras da tela (sem banco). */

export type SkillOrigin = 'bukowiski' | 'claude' | 'chatgpt';
export type SkillEngine = 'claude' | 'gpt';
export type SkillSource = 'personal' | 'command' | 'panel' | 'plugin' | 'synced' | 'bundled' | 'gpt' | 'gpt-app';
export type SyncState = 'synced' | 'pending' | 'conflict' | 'force' | 'reload' | 'error';

export interface AccessRule { accessRestricted: boolean; accessAgentIds: string[]; accessSectorIds: string[] }

export interface CatalogSkill extends AccessRule {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  origin: SkillOrigin;
  source: SkillSource;
  pluginName: string | null;
  managed: boolean;
  enabled: boolean;
  engines: SkillEngine[];
  /** O que a skill pede e o GPT da ponte não alcança. */
  gptNeeds: string[];
  sectorId: string | null;
  usageCount: number;
  lastUsedAt: string | null;
  reviewedAt: string | null;
  hasSecret: boolean;
  missingSince: string | null;
  syncState: SyncState;
  syncError: string | null;
}

export type SkillStatus = 'all' | 'on' | 'off' | 'review' | 'idle' | 'attention';
export interface SkillFilter { origin: SkillOrigin; search: string; sectorId: string; status: SkillStatus; engine: SkillEngine | 'both' | '' }

/** Skill de plugin e do app Claude é trocada a cada atualização: só leitura aqui. */
export const isEditable = (s: CatalogSkill) => !s.missingSince && ['personal', 'command', 'panel'].includes(s.source);
/** Liga/desliga e acesso só valem onde o motor respeita a configuração. */
export const isControllable = (s: CatalogSkill) => isEditable(s) || s.source === 'bundled' || s.source === 'gpt';
/** Por que não dá pra ligar/desligar por aqui. */
export const lockedReason = (s: CatalogSkill) => (s.source === 'gpt-app'
  ? 'Só existe no app do ChatGPT: o painel mostra, mas quem controla é o app.'
  : 'Vem de um plugin: liga, desliga e acesso são no app do Claude.');
export const ENGINE_NAME: Record<SkillEngine, string> = { claude: 'Claude', gpt: 'GPT' };
export const enginesLabel = (s: Pick<CatalogSkill, 'engines'>) => (['claude', 'gpt'] as const).filter((e) => s.engines.includes(e)).map((e) => ENGINE_NAME[e]).join(' + ');

export const IDLE_DAYS = 60;
const DAY = 86_400_000;
export const idleDays = (s: Pick<CatalogSkill, 'lastUsedAt'>, now = Date.now()) =>
  s.lastUsedAt ? Math.max(0, Math.floor((now - Date.parse(s.lastUsedAt)) / DAY)) : null;

export function idleLabel(s: Pick<CatalogSkill, 'lastUsedAt'>, now = Date.now()): string {
  const d = idleDays(s, now);
  if (d === null) return 'sem uso registrado';
  if (d === 0) return 'usada nas últimas 24h';
  if (d < 60) return `${d} ${d === 1 ? 'dia' : 'dias'} sem usar`;
  return `${Math.floor(d / 30)} meses sem usar`;
}

export function sourceLabel(s: Pick<CatalogSkill, 'source' | 'pluginName' | 'origin'>): string {
  switch (s.source) {
    case 'command': return 'comando';
    case 'panel': return 'painel';
    case 'plugin': return `plugin ${s.pluginName}`;
    case 'synced': return 'app Claude';
    case 'bundled': return 'nativa';
    case 'gpt': return s.pluginName ? `plugin ${s.pluginName}` : 'nativa';
    case 'gpt-app': return 'só no app ChatGPT';
    default: return s.origin === 'claude' ? 'instalada' : 'própria';
  }
}

const needsAttention = (s: CatalogSkill) => s.syncState === 'conflict' || s.syncState === 'error' || s.hasSecret || Boolean(s.missingSince);
const fold = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function matchesStatus(s: CatalogSkill, status: SkillStatus, now = Date.now()): boolean {
  switch (status) {
    case 'on': return s.enabled;
    case 'off': return !s.enabled;
    case 'review': return !s.reviewedAt;
    case 'idle': return (idleDays(s, now) ?? Infinity) >= IDLE_DAYS;
    case 'attention': return needsAttention(s);
    default: return true;
  }
}

export type SkillSort = 'recent' | 'idle' | 'name';
export function filterSkills(skills: CatalogSkill[], f: SkillFilter, sort: SkillSort, now = Date.now()): CatalogSkill[] {
  const q = fold(f.search.trim());
  const used = (s: CatalogSkill) => (s.lastUsedAt ? Date.parse(s.lastUsedAt) : 0);
  return skills
    .filter((s) => s.origin === f.origin
      && (!f.sectorId || (f.sectorId === 'none' ? !s.sectorId : s.sectorId === f.sectorId))
      && (!f.engine || (f.engine === 'both' ? s.engines.length === 2 : s.engines.includes(f.engine)))
      && matchesStatus(s, f.status, now)
      && (!q || fold(`${s.slug} ${s.name} ${s.description ?? ''}`).includes(q)))
    .sort((a, b) => (sort === 'name' ? 0 : sort === 'recent' ? used(b) - used(a) : used(a) - used(b)) || a.slug.localeCompare(b.slug));
}

export interface AccessAgent { id: string; name: string; sectorId?: string }
export const agentsWithAccess = <T extends AccessAgent>(s: AccessRule, agents: T[]): T[] => agents.filter((a) =>
  !s.accessRestricted || s.accessAgentIds.includes(a.id) || Boolean(a.sectorId && s.accessSectorIds.includes(a.sectorId)));

/** Chave colada no texto: não pode ir pro banco nem pro histórico. */
export const pastedSecret = (text: string): boolean =>
  /\b(?:sk|rk|sbp|sb_secret|nfp|vcp|ghp|github_pat|xoxb|EAA|AIza)[-_]?(?=[\w-]*\d)[\w-]{20,}|\beyJ[\w-]{15,}\.[\w-]{15,}|\$aact_[\w:-]{10,}/.test(text);
