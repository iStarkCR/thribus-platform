import { describe, expect, it } from 'vitest';
import { agentsWithAccess, enginesLabel, filterSkills, idleLabel, pastedSecret, type CatalogSkill } from './skillCatalog';

const NOW = Date.parse('2026-12-26T12:00:00Z');
const ago = (d: number) => new Date(NOW - d * 86_400_000).toISOString();
const skill = (p: Partial<CatalogSkill>): CatalogSkill => ({
  id: p.slug ?? 'x', slug: 'x', name: 'x', description: null, origin: 'bukowiski', source: 'personal', pluginName: null, managed: false, enabled: true, engines: ['claude'], gptNeeds: [],
  sectorId: null, accessRestricted: false, accessAgentIds: [], accessSectorIds: [], usageCount: 0, lastUsedAt: null, reviewedAt: null,
  hasSecret: false, missingSince: null, syncState: 'synced', syncError: null, ...p,
});

describe('catálogo de skills', () => {
  it('diz há quanto tempo está parada', () => {
    expect(idleLabel({ lastUsedAt: null }, NOW)).toBe('sem uso registrado');
    expect(idleLabel({ lastUsedAt: ago(0.5) }, NOW)).toBe('usada nas últimas 24h');
    expect(idleLabel({ lastUsedAt: ago(1) }, NOW)).toBe('1 dia sem usar');
    expect(idleLabel({ lastUsedAt: ago(184) }, NOW)).toBe('6 meses sem usar');
  });
  it('filtra por origem, uso e setor, e ordena por parada', () => {
    const all = [skill({ slug: 'a', lastUsedAt: ago(1) }), skill({ slug: 'b', lastUsedAt: ago(90), sectorId: 's' }), skill({ slug: 'c' }), skill({ slug: 'd', origin: 'claude' })];
    const f = { origin: 'bukowiski' as const, search: '', sectorId: '', status: 'idle' as const, engine: '' as const };
    expect(filterSkills(all, f, 'idle', NOW).map((s) => s.slug)).toEqual(['c', 'b']);
    expect(filterSkills(all, { ...f, status: 'all', sectorId: 'none' }, 'recent', NOW).map((s) => s.slug)).toEqual(['a', 'c']);
  });
  it('filtra pelo motor', () => {
    const all = [skill({ slug: 'a', engines: ['gpt', 'claude'] }), skill({ slug: 'b' }), skill({ slug: 'c', engines: ['gpt'] })];
    const by = (engine: 'gpt' | 'claude' | 'both') => filterSkills(all, { origin: 'bukowiski', search: '', sectorId: '', status: 'all', engine }, 'name', NOW).map((s) => s.slug);
    expect(by('gpt')).toEqual(['a', 'c']);
    expect(by('claude')).toEqual(['a', 'b']);
    expect(by('both')).toEqual(['a']);
    expect(enginesLabel(all[0])).toBe('Claude + GPT');
  });
  it('acesso por pessoa ou por setor', () => {
    const team = [{ id: 'a', name: 'A', sectorId: 's' }, { id: 'b', name: 'B' }];
    expect(agentsWithAccess(skill({}), team)).toHaveLength(2);
    expect(agentsWithAccess(skill({ accessRestricted: true, accessSectorIds: ['s'] }), team).map((a) => a.id)).toEqual(['a']);
    expect(agentsWithAccess(skill({ accessRestricted: true }), team)).toEqual([]);
  });
  it('percebe chave colada e aceita a marca', () => {
    expect(pastedSecret('KEY=sk_8f3a9c1e7b2d4056a1b2c3d4e5f60718')).toBe(true);
    expect(pastedSecret('KEY=[segredo:ab12cd34] e SUPABASE_SERVICE_ROLE_KEY')).toBe(false);
  });
});
