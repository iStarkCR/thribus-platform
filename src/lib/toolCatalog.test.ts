import { describe, expect, it } from 'vitest';
import { agentNames, filterTools, fromHttp, groupByCategory, httpAgents, indexUsage, toolKey, usersOf, type CatalogTool, type ToolAgent } from './toolCatalog';
import type { Tool } from '@/types';

const http = (over: Partial<Tool> = {}): Tool => ({ id: 'h1', name: 'consultar_fatura', description: 'Consulta', endpoint: 'https://x.test', method: 'GET', scope: 'Loja A', active: true, ...over });
const agent = (id: string, client: string, tools: string[] = []): ToolAgent => ({ id, name: id, client, tools });
const internal = (over: Partial<CatalogTool> = {}): CatalogTool => ({
  id: 'i1', key: 'claude:Bash', name: 'Terminal', description: 'Roda comandos', origin: 'claude', kind: 'nativa', category: 'Terminal e Mac', enabled: true,
  controllable: true, essential: true, missingSince: null, accessRestricted: false, accessAgentIds: [], accessSectorIds: [], ...over,
});
const all = { origin: 'all' as const, search: '', category: '', agentId: '', status: 'all' as const };
const agents = [agent('ana', 'Loja A', ['consultar_fatura']), agent('bia', 'Loja B', ['consultar_fatura']), agent('turing', 'Interno')];

describe('uso', () => {
  it('liga cada rótulo gravado à ferramenta certa, por motor', () => {
    expect(toolKey({ label: 'Agent', engine: 'claude' })).toBe('claude:Task');
    expect(toolKey({ label: 'Bash', engine: 'gpt' })).toBe('gpt:terminal');
    expect(toolKey({ label: 'script:x.py', engine: 'claude' })).toBe('script:x.py');
    expect(toolKey({ label: 'mcp__rea', engine: 'claude' })).toBe('mcp:rea');
    expect(toolKey({ label: 'GPT', engine: 'claude' })).toBe('mcp:gpt');
  });
  it('soma por colaborador e ordena por quem mais usa', () => {
    const u = indexUsage([
      { label: 'Agent', engine: 'claude', agentId: 'a', uses: 2, lastUsedAt: '2026-01-02' }, { label: 'Task', engine: 'claude', agentId: 'a', uses: 3, lastUsedAt: '2026-01-01' },
      { label: 'Task', engine: 'claude', agentId: 'b', uses: 9, lastUsedAt: '2026-01-01' },
    ]);
    expect(usersOf(internal({ key: 'claude:Task' }), u, [])).toEqual([{ agentId: 'b', uses: 9, lastUsedAt: '2026-01-01' }, { agentId: 'a', uses: 5, lastUsedAt: '2026-01-02' }]);
  });
  it('conector com espaço e ponto no nome acha o uso', () => {
    const u = indexUsage([{ label: 'mcp__claude_ai_Figma', engine: 'claude', agentId: 'a', uses: 1, lastUsedAt: 'x' }]);
    expect(usersOf(internal({ key: 'mcp:claude.ai Figma' }), u, [])).toHaveLength(1);
  });
  it('mesmo nome em clientes diferentes não mistura o uso', () => {
    const u = indexUsage(['ana', 'bia'].map((agentId) => ({ label: 'consultar_fatura', engine: 'cliente' as const, agentId, uses: 1, lastUsedAt: 'x' })));
    expect(usersOf(fromHttp(http()), u, agents).map((x) => x.agentId)).toEqual(['ana']);
    expect(usersOf(fromHttp(http({ scope: 'global' })), u, agents)).toHaveLength(2);
  });
});

describe('lista', () => {
  it('xará leva o cliente no nome', () => {
    const names = agentNames([{ ...agent('1', 'Loja A'), name: 'Bia' }, { ...agent('2', 'Loja B'), name: 'Bia' }, agent('ana', 'Loja A')]);
    expect([...names.values()]).toEqual(['Bia (Loja A)', 'Bia (Loja B)', 'ana']);
  });
  it('API: recebe quem tem o nome na lista e é do cliente', () => {
    expect(httpAgents(http({ scope: 'loja a' }), agents).map((a) => a.id)).toEqual(['ana']);
  });
  it('filtra por colaborador nas duas famílias e nunca conta o que é só do app', () => {
    const tools = [fromHttp(http()), internal(), internal({ id: 'i2', kind: 'app' }), internal({ id: 'i3', accessRestricted: true })];
    const team = [{ id: 'turing', name: 'Turing' }];
    expect(filterTools(tools, { ...all, agentId: 'turing' }, team, agents).map((t) => t.id)).toEqual(['i1']);
    expect(filterTools(tools, { ...all, agentId: 'ana' }, team, agents).map((t) => t.id)).toEqual(['h1']);
  });
  it('agrupa na ordem padrão, com as criadas à mão antes de Outras', () => {
    const t = ['Outras', 'Minha', 'Terminal e Mac'].map((category, i) => internal({ id: String(i), category }));
    expect(groupByCategory(t).map(([c]) => c)).toEqual(['Terminal e Mac', 'Minha', 'Outras']);
  });
});
