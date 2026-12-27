import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadArtifact, loadArtifactContent } from './artifacts';

const db = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[], selects: [] as string[], fail: false,
}));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: () => {
      let columns: string[] = [];
      let rows = db.rows;
      const pick = () => rows.map((r) => Object.fromEntries(columns.map((c) => [c, r[c]])));
      const error = () => (db.fail ? { message: 'fora do ar' } : null);
      const query = {
        select: (list: string) => { db.selects.push(list); columns = list.split(','); return query; },
        eq: (column: string, value: unknown) => { rows = rows.filter((r) => r[column] === value); return query; },
        order: async () => ({ data: pick(), error: error() }),
        maybeSingle: async () => ({ data: pick()[0] ?? null, error: error() }),
      };
      return query;
    },
  },
}));

const row = (id: string, session: string, version: number) => ({
  id, key: 'dashboard', version, title: 'Painel', type: null, format: 'html', content: `<p>${id}</p>`,
  file: `/x/${id}.html`, session_id: session, demand_id: null, created_at: '2026-12-26T10:00:00Z',
});

describe('artifacts', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    Object.assign(db, { rows: [row('a2', 'a', 2), row('a1', 'a', 1), row('b1', 'b', 1)], selects: [], fail: false });
  });

  it('a lista traz só as versões da mesma conversa, sem baixar o conteúdo de nenhuma', async () => {
    const versions = await loadArtifact('a1');
    expect(versions.map((v) => v.id)).toEqual(['a2', 'a1']);
    expect(versions[0]).toMatchObject({ key: 'dashboard', version: 2, title: 'Painel', format: 'html', file: '/x/a2.html', sessionId: 'a' });
    expect(versions[0]).not.toHaveProperty('content');
    expect(db.selects.join()).not.toContain('content');
  });

  it('o conteúdo vem de uma versão só, pelo id', async () => {
    expect(await loadArtifactContent('a1')).toBe('<p>a1</p>');
    expect(db.selects).toEqual(['content']);
  });

  it('artifact apagado: lista vazia, e o conteúdo avisa', async () => {
    expect(await loadArtifact('sumiu')).toEqual([]);
    await expect(loadArtifactContent('sumiu')).rejects.toThrow('não existe mais');
  });

  it('falha do banco vira mensagem pro usuário', async () => {
    db.fail = true;
    await expect(loadArtifact('a1')).rejects.toThrow('Confira a internet');
    await expect(loadArtifactContent('a1')).rejects.toThrow('Confira a internet');
  });
});
