/** Catálogo de ferramentas: junta as do time interno (cortex_tools) e as HTTP dos agentes de cliente (tools). */
import { agentsWithAccess, type AccessAgent, type AccessRule } from '@/lib/skillCatalog';
import type { Agent, Tool } from '@/types';

export type ToolAgent = Pick<Agent, 'id' | 'name' | 'client' | 'tools'>;

export type ToolOrigin = 'bukowiski' | 'claude' | 'chatgpt' | 'cliente';
export type ToolKind = 'nativa' | 'conector' | 'especialista' | 'script' | 'app' | 'http';

export interface CatalogTool extends AccessRule {
  id: string;
  /** claude:Bash · mcp:rea · agent:code-reviewer · gpt:web · script:x · app:x · http:nome */
  key: string;
  name: string;
  description: string;
  origin: ToolOrigin;
  kind: ToolKind;
  category: string;
  enabled: boolean;
  controllable: boolean;
  essential: boolean;
  missingSince: string | null;
  http?: Tool;
}

export interface ToolUse { label: string; engine: 'claude' | 'gpt' | 'cliente'; agentId: string; uses: number; lastUsedAt: string }
export interface UseStat { uses: number; lastUsedAt: string }

export const TOOL_CATEGORIES = [
  'Terminal e Mac', 'Arquivos e código', 'Internet e navegador', 'Imagem, vídeo e design', 'Equipe e agentes', 'Agenda e tarefas',
  'Dados e finanças', 'Análise e qualidade', 'Comercial e atendimento', 'Outras',
];
export const KIND_LABEL: Record<ToolKind, string> = {
  nativa: 'nativa', conector: 'conector', especialista: 'especialista', script: 'script do Mac', app: 'só no app', http: 'API',
};
export const ORIGIN_LABEL: Record<ToolOrigin, string> = { bukowiski: 'Bukowiski', claude: 'Claude', chatgpt: 'ChatGPT', cliente: 'APIs dos agentes' };

/** Por que o painel só mostra. */
export function toolLocked(t: CatalogTool): string | undefined {
  if (t.controllable) return undefined;
  if (t.kind === 'http') return 'Quem recebe é definido em Colaboradores, nas ferramentas de cada agente.';
  if (t.kind === 'app') return `Só existe no seu app do ${t.origin === 'chatgpt' ? 'ChatGPT' : 'Claude'}: nenhum colaborador recebe.`;
  if (t.kind === 'script') return 'Roda pelo Terminal: quem tem o Terminal consegue usar.';
  return 'O GPT não deixa desligar esta por execução.';
}

const HTTP_GUESS: Array<[string, RegExp]> = [
  ['Agenda e tarefas', /agend|marcar|reserv|horario/],
  ['Dados e finanças', /boleto|fatura|pagamento|mensalidade|desconto|pix|financiamento|investimento|carteira_atual|cupom|voucher/],
];
export const httpCategory = (t: Pick<Tool, 'name' | 'category'>) =>
  t.category || HTTP_GUESS.find(([, re]) => re.test(t.name))?.[0] || 'Comercial e atendimento';

export const fromHttp = (t: Tool): CatalogTool => ({
  id: t.id, key: `http:${t.name}`, name: t.name, description: t.description, origin: /^thribus/i.test(t.scope) ? 'bukowiski' : 'cliente', kind: 'http',
  category: httpCategory(t), enabled: t.active, controllable: false, essential: false, missingSince: null,
  accessRestricted: false, accessAgentIds: [], accessSectorIds: [], http: t,
});

/** id → nome; quem tem xará ganha o cliente ao lado. */
export function agentNames(agents: ToolAgent[]): Map<string, string> {
  const count = new Map<string, number>();
  for (const a of agents) count.set(a.name, (count.get(a.name) ?? 0) + 1);
  return new Map(agents.map((a) => [a.id, count.get(a.name)! > 1 ? `${a.name} (${a.client})` : a.name]));
}

/** Agentes que recebem a ferramenta HTTP: a mesma regra do worker (nome na lista + cliente ou global). */
export function httpAgents(t: Tool, agents: ToolAgent[]): ToolAgent[] {
  const scope = t.scope.toLowerCase();
  return agents.filter((a) => a.tools.includes(t.name) && (scope === 'global' || scope === a.client.toLowerCase()));
}

const GPT_LABEL: Record<string, string> = {
  Bash: 'gpt:terminal', Edit: 'gpt:editar', WebSearch: 'gpt:web', Read: 'gpt:ver-imagem', Task: 'gpt:agentes', mcp__codex_apps: 'gpt:apps',
};
// O CLI troca espaço e ponto do nome do conector por _.
const mcpKey = (server: string) => `mcp:${server.replace(/[^\w-]/g, '_')}`;

/** Rótulo gravado no passo → ferramenta do catálogo. */
export function toolKey({ label, engine }: Pick<ToolUse, 'label' | 'engine'>): string {
  if (engine === 'cliente') return `http:${label}`;
  if (label === 'Imagem') return 'gpt:imagem'; // também quando o Claude pede a imagem ao GPT
  if (engine === 'gpt' && GPT_LABEL[label]) return GPT_LABEL[label];
  if (label.startsWith('mcp__')) return mcpKey(label.slice(5));
  if (engine === 'gpt') return label;
  if (/^(agent|script):/.test(label)) return label;
  return label === 'GPT' ? 'mcp:gpt' : `claude:${label === 'Agent' ? 'Task' : label}`;
}

export type Usage = Map<string, Map<string, UseStat>>;
export interface ToolUser extends UseStat { agentId: string }

/** ferramenta → colaborador → uso */
export function indexUsage(rows: ToolUse[]): Usage {
  const out: Usage = new Map();
  for (const r of rows) {
    const key = toolKey(r);
    const byAgent = out.get(key) ?? out.set(key, new Map()).get(key)!;
    const cur = byAgent.get(r.agentId);
    byAgent.set(r.agentId, { uses: (cur?.uses ?? 0) + r.uses, lastUsedAt: cur && cur.lastUsedAt > r.lastUsedAt ? cur.lastUsedAt : r.lastUsedAt });
  }
  return out;
}

/** Quem usou, do que mais usa pro que menos usa. */
export function usersOf(t: CatalogTool, usage: Usage, agents: ToolAgent[]): ToolUser[] {
  const byAgent = usage.get(t.key.startsWith('mcp:') ? mcpKey(t.key.slice(4)) : t.key) ?? new Map<string, UseStat>();
  // Clientes diferentes podem ter ferramenta com o mesmo nome: cada uma conta só os agentes do seu.
  const reach = t.http && t.http.scope.toLowerCase() !== 'global'
    ? new Set(agents.filter((a) => a.client.toLowerCase() === t.http!.scope.toLowerCase()).map((a) => a.id)) : null;
  return [...byAgent].filter(([id]) => !reach || reach.has(id)).map(([agentId, u]) => ({ agentId, ...u }))
    .sort((a, b) => b.uses - a.uses);
}

export const totalUse = (users: UseStat[]): UseStat => ({
  uses: users.reduce((n, u) => n + u.uses, 0),
  lastUsedAt: users.reduce((max, u) => (u.lastUsedAt > max ? u.lastUsedAt : max), ''),
});

/** App e kit (pasta de ferramentas) rodam fora dos passos gravados: não dá pra saber quem usou. */
export const isTracked = (t: CatalogTool) => t.kind !== 'app' && !t.key.startsWith('gptapp:') && (t.kind !== 'script' || /\.\w+$/.test(t.key));

export interface ToolFilter { origin: ToolOrigin | 'all'; search: string; category: string; agentId: string; status: 'all' | 'on' | 'off' }
const fold = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function filterTools(tools: CatalogTool[], f: ToolFilter, team: AccessAgent[], agents: ToolAgent[]): CatalogTool[] {
  const q = fold(f.search.trim());
  const canUse = (t: CatalogTool) => {
    if (t.http) return httpAgents(t.http, agents).some((a) => a.id === f.agentId);
    return t.kind !== 'app' && agentsWithAccess(t, team).some((a) => a.id === f.agentId);
  };
  return tools.filter((t) => (f.origin === 'all' || t.origin === f.origin)
    && (!f.category || t.category === f.category)
    && (f.status === 'all' || t.enabled === (f.status === 'on'))
    && (!f.agentId || canUse(t))
    && (!q || fold(`${t.name} ${t.key} ${t.description} ${t.http?.endpoint ?? ''}`).includes(q)))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

/** Categorias na ordem padrão; as criadas à mão vêm depois, "Outras" por último. */
export function groupByCategory(tools: CatalogTool[]): Array<[string, CatalogTool[]]> {
  const map = new Map<string, CatalogTool[]>();
  for (const t of tools) map.set(t.category, [...(map.get(t.category) ?? []), t]);
  const rank = (c: string) => (c === 'Outras' ? 99 : TOOL_CATEGORIES.includes(c) ? TOOL_CATEGORIES.indexOf(c) : 50);
  return [...map].sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b, 'pt-BR'));
}
