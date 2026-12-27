import { describe, expect, it } from 'vitest';
import { loadInternal } from './internal-access.mjs';

// Tabela de mentira: select + eq, com erro por tabela.
const fakeDb = (tables, fail = {}) => ({
  from(name) {
    const where = [];
    const run = () => (fail[name] ? { data: null, error: { message: fail[name] } }
      : { data: tables[name].filter((r) => where.every(([k, v]) => r[k] === v)), error: null });
    const q = {
      select: () => q,
      eq(k, v) { where.push([k, v]); return q; },
      maybeSingle: async () => { const r = run(); return { ...r, data: r.data?.[0] ?? null }; },
      then: (ok, no) => Promise.resolve(run()).then(ok, no),
    };
    return q;
  },
});
const tables = {
  agents: [
    { id: 'chefe', client: 'Casa', workspace_id: 'w1' },
    { id: 'dev', client: 'Casa', workspace_id: 'w1' },
    { id: 'vizinho', client: 'Outra', workspace_id: 'w1' },
    { id: 'falso', client: 'Casa', workspace_id: 'w9' },
  ],
  user_workspaces: [{ user_id: 'dono', workspace_id: 'w1' }, { user_id: 'fora', workspace_id: 'w9' }],
  app_user_profiles: [{ user_id: 'dono', is_super_admin: true }, { user_id: 'admin', is_super_admin: true }, { user_id: 'fora', is_super_admin: false }],
};
const load = (sb) => loadInternal(sb, { bossId: 'chefe', teamClient: 'Casa' });

describe('internal-access', () => {
  it('atende o ambiente do Bukowiski e os super admins, sem repetir conta', async () => {
    const r = await load(fakeDb(tables));
    expect([...r.teamIds]).toEqual(['chefe', 'dev']);
    expect(r.userIds).toEqual(['dono', 'admin']);
  });

  it('agente com o nome da empresa em outro ambiente fica de fora', async () => {
    const r = await load(fakeDb(tables));
    expect(r.teamIds.has('falso')).toBe(false);
    expect(r.userIds).not.toContain('fora');
  });

  it.each(['agents', 'user_workspaces', 'app_user_profiles'])('erro em %s não libera ninguém', async (name) => {
    await expect(load(fakeDb(tables, { [name]: 'caiu' }))).rejects.toThrow('caiu');
  });

  it('sem o ambiente do Bukowiski, recusa', async () => {
    await expect(load(fakeDb({ ...tables, agents: [] }))).rejects.toThrow('não encontrado');
  });
});
