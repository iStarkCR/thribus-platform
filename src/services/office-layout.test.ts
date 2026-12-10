import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DecorOverrides } from '@/components/office/engine/types';
import {
  decorKey,
  isDeniedError,
  isMissingTableError,
  loadOfficeLayout,
  readCachedOfficeLayout,
  readOfficeLayoutDraft,
  resetOfficeLayout,
  saveOfficeLayout,
  subscribeOfficeLayout,
  writeOfficeLayoutDraft,
} from './office-layout';

type Result = { data?: unknown; error: unknown };
interface FakeChannel {
  name: string;
  bindings: Array<{ event: string; filter?: string }>;
  status?: (s: string) => void;
  removed: boolean;
}

// Supabase falso controlado por teste; `sb = null` (padrão) exercita o caminho só do
// localStorage, o mesmo da pré-visualização. vi.mock é içado para antes dos imports.
const h = vi.hoisted(() => {
  const state = {
    on: false,
    select: (): Promise<Result> => Promise.resolve({ data: null, error: null }),
    upsert: (_row: Record<string, unknown>): Promise<Result> => Promise.resolve({ error: null }),
    upserts: [] as Array<Record<string, unknown>>,
    channels: [] as FakeChannel[],
  };
  const sb = {
    from() {
      const q = {
        select: () => q,
        eq: () => q,
        maybeSingle: () => state.select(),
        upsert: (row: Record<string, unknown>) => {
          state.upserts.push(row);
          return state.upsert(row);
        },
      };
      return q;
    },
    channel(name: string) {
      const rec: FakeChannel = { name, bindings: [], removed: false };
      state.channels.push(rec);
      const ch = {
        rec,
        on(_t: string, opts: { event: string; filter?: string }) {
          rec.bindings.push({ event: opts.event, filter: opts.filter });
          return ch;
        },
        subscribe(cb: (s: string) => void) {
          rec.status = cb;
          return ch;
        },
      };
      return ch;
    },
    removeChannel(ch: { rec: FakeChannel }) {
      ch.rec.removed = true;
      return Promise.resolve('ok');
    },
  };
  return { state, sb };
});

vi.mock('@/lib/supabase', () => ({
  get supabase() {
    return h.state.on ? h.sb : null;
  },
}));

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(k: string) {
    return this.map.has(k) ? this.map.get(k)! : null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, String(v));
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
  keys() {
    return [...this.map.keys()];
  }
}

const SAMPLE: DecorOverrides = {
  v: 1,
  moved: { 'lounge:sofa-1': { type: 'sofa', roomId: 'lounge', dx: 1.25, dz: 2, rot: 0 } },
  removed: [{ id: 'reception:plantLarge-1', type: 'plantLarge' }],
  added: [{ id: 'user:abc-1', type: 'plantSmall', roomId: 'site', dx: 3, dz: 4, rot: Math.PI / 2 }],
  rooms: { lounge: { paint: '#6B8F5E', floor: 'wood' } },
};

const SCOPE = { workspaceId: 'ws-ficticio', companyKey: 'Empresa Exemplo (Interno)' };

let storage: MemoryStorage;
beforeEach(() => {
  storage = new MemoryStorage();
  vi.stubGlobal('localStorage', storage);
  h.state.on = false;
  h.state.select = () => Promise.resolve({ data: null, error: null });
  h.state.upsert = () => Promise.resolve({ error: null });
  h.state.upserts = [];
  h.state.channels = [];
});

describe('classificação de erro do PostgREST (objeto simples, não Error)', () => {
  it('reconhece tabela ausente por código ou mensagem', () => {
    expect(isMissingTableError({ code: 'PGRST205', message: "Could not find the table 'public.office_layouts' in the schema cache" })).toBe(true);
    expect(isMissingTableError({ code: '42P01', message: 'relation "public.office_layouts" does not exist' })).toBe(true);
    expect(isMissingTableError({ message: 'relation "office_layouts" does not exist' })).toBe(true);
    expect(isMissingTableError({ code: '23505', message: 'duplicate key' })).toBe(false);
    expect(isMissingTableError(new Error('Failed to fetch'))).toBe(false);
  });

  it('reconhece acesso negado', () => {
    expect(isDeniedError({ code: '42501', message: 'new row violates row-level security policy' })).toBe(true);
    expect(isDeniedError({ code: 'PGRST301', message: 'JWT expired' })).toBe(true);
    expect(isDeniedError({ code: 'PGRST116', message: 'multiple rows' })).toBe(false);
    expect(isDeniedError(null)).toBe(false);
  });
});

describe('decorKey', () => {
  it('ignora a ordem das chaves (jsonb reordena)', () => {
    const reordered = JSON.parse(
      '{"rooms":{"lounge":{"floor":"wood","paint":"#6B8F5E"}},"added":[{"rot":1.5707963267948966,"dz":4,"dx":3,"roomId":"site","type":"plantSmall","id":"user:abc-1"}],"removed":[{"type":"plantLarge","id":"reception:plantLarge-1"}],"moved":{"lounge:sofa-1":{"rot":0,"dz":2,"dx":1.25,"roomId":"lounge","type":"sofa"}},"v":1}',
    ) as DecorOverrides;
    expect(decorKey(reordered)).toBe(decorKey(SAMPLE));
  });

  it('vazio e null dão a mesma chave', () => {
    expect(decorKey(null)).toBe('');
    expect(decorKey({ v: 1, moved: {}, removed: [], added: [], rooms: { lounge: { paint: null } } })).toBe('');
    expect(decorKey(SAMPLE)).not.toBe('');
  });
});

describe('persistência sem Supabase (localStorage)', () => {
  it('salva, lê e restaura por (workspace, empresa)', async () => {
    expect(await loadOfficeLayout(SCOPE, 'user-1')).toBeNull();
    expect(await saveOfficeLayout(SCOPE, SAMPLE, 'user-1')).toBe('local');
    expect(storage.keys()).toEqual(['office:layout:ws-ficticio:Empresa Exemplo (Interno)']);

    const rec = await loadOfficeLayout(SCOPE, 'user-1');
    expect(rec?.source).toBe('local');
    expect(decorKey(rec?.data)).toBe(decorKey(SAMPLE));
    expect(decorKey(readCachedOfficeLayout(SCOPE))).toBe(decorKey(SAMPLE));

    // Outra empresa / sem workspace não enxergam este layout.
    expect(await loadOfficeLayout({ ...SCOPE, companyKey: 'Outra Empresa' }, 'user-1')).toBeNull();
    expect(readCachedOfficeLayout({ workspaceId: null, companyKey: SCOPE.companyKey })).toBeNull();

    expect(await resetOfficeLayout(SCOPE, 'user-1')).toBe('local');
    expect(await loadOfficeLayout(SCOPE, 'user-1')).toBeNull();
    expect(storage.keys()).toEqual([]);
  });

  it('descarta cache corrompido sem lançar', async () => {
    storage.setItem('office:layout:local:Empresa Exemplo', '{nao-e-json');
    expect(readCachedOfficeLayout({ workspaceId: null, companyKey: 'Empresa Exemplo' })).toBeNull();
    storage.setItem('office:layout:local:Empresa Exemplo', JSON.stringify({ data: { v: 7 } }));
    expect(await loadOfficeLayout({ workspaceId: null, companyKey: 'Empresa Exemplo' }, null)).toBeNull();
  });

  it('realtime vira no-op', () => {
    const unsub = subscribeOfficeLayout(SCOPE, 'user-1', () => {
      throw new Error('não deveria chamar');
    });
    expect(() => unsub()).not.toThrow();
  });
});

describe('rascunho da sessão de decoração', () => {
  it('grava, lê e apaga por (workspace, empresa), inclusive vazio', () => {
    expect(readOfficeLayoutDraft(SCOPE)).toBeNull();
    writeOfficeLayoutDraft(SCOPE, SAMPLE);
    expect(storage.keys()).toEqual(['office:layout-draft:ws-ficticio:Empresa Exemplo (Interno)']);
    const draft = readOfficeLayoutDraft(SCOPE);
    expect(decorKey(draft?.data)).toBe(decorKey(SAMPLE));
    expect(draft?.savedAt).toEqual(expect.any(String));
    // O rascunho não é o layout salvo.
    expect(readCachedOfficeLayout(SCOPE)).toBeNull();
    expect(readOfficeLayoutDraft({ ...SCOPE, companyKey: 'Outra Empresa' })).toBeNull();

    // Sessão que restaurou o padrão: rascunho vazio também é recuperável.
    writeOfficeLayoutDraft(SCOPE, { v: 1, moved: {}, removed: [], added: [], rooms: {} });
    expect(readOfficeLayoutDraft(SCOPE)?.data).toBeTruthy();

    writeOfficeLayoutDraft(SCOPE, null);
    expect(readOfficeLayoutDraft(SCOPE)).toBeNull();
    storage.setItem('office:layout-draft:ws-ficticio:Empresa Exemplo (Interno)', '{nao-e-json');
    expect(readOfficeLayoutDraft(SCOPE)).toBeNull();
  });
});

describe('persistência com Supabase', () => {
  const LOCAL_KEY = 'office:layout:ws-ficticio:Empresa Exemplo (Interno)';
  const MISSING = { code: 'PGRST205', message: "Could not find the table 'public.office_layouts' in the schema cache" };
  const localEntry = () => JSON.parse(storage.getItem(LOCAL_KEY) ?? 'null') as { data: DecorOverrides; pending?: boolean } | null;
  // Módulo novo por teste: `remoteDisabled` (tabela ausente) dura a sessão do módulo.
  const fresh = async () => {
    vi.resetModules();
    return import('./office-layout');
  };

  beforeEach(() => {
    h.state.on = true;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('save só local (tabela ausente) sobe no load seguinte em vez de ser apagado', async () => {
    let svc = await fresh();
    h.state.upsert = () => Promise.resolve({ error: MISSING });
    expect(await svc.saveOfficeLayout(SCOPE, SAMPLE, 'user-1')).toBe('local');
    expect(localEntry()?.pending).toBe(true);

    // Recarregou depois da migration: tabela existe, sem linha.
    svc = await fresh();
    h.state.upsert = () => Promise.resolve({ error: null });
    h.state.upserts = [];
    const rec = await svc.loadOfficeLayout(SCOPE, 'user-1');
    expect(rec?.source).toBe('remote');
    expect(decorKey(rec?.data)).toBe(decorKey(SAMPLE));
    expect(h.state.upserts).toHaveLength(1);
    expect(decorKey(h.state.upserts[0].data as DecorOverrides)).toBe(decorKey(SAMPLE));
    expect(localEntry()?.pending).toBeUndefined();
    expect(decorKey(svc.readCachedOfficeLayout(SCOPE))).toBe(decorKey(SAMPLE));
  });

  it('save negado continua pendente enquanto o servidor recusar', async () => {
    const svc = await fresh();
    h.state.upsert = () => Promise.resolve({ error: { code: 'PGRST301', message: 'JWT expired' } });
    expect(await svc.saveOfficeLayout(SCOPE, SAMPLE, 'user-1')).toBe('local');
    const rec = await svc.loadOfficeLayout(SCOPE, 'user-1');
    expect(rec?.source).toBe('local');
    expect(decorKey(rec?.data)).toBe(decorKey(SAMPLE));
    expect(localEntry()?.pending).toBe(true);
  });

  it('pendente perde para um remoto mais novo e vence um mais velho', async () => {
    const svc = await fresh();
    h.state.upsert = () => Promise.reject(new TypeError('Failed to fetch'));
    await expect(svc.saveOfficeLayout(SCOPE, SAMPLE, 'user-1')).rejects.toThrow('Failed to fetch');
    expect(localEntry()?.pending).toBe(true);

    const other: DecorOverrides = { v: 1, moved: {}, removed: [], added: [], rooms: { lounge: { floor: 'tile' } } };
    const savedAt = Date.parse((JSON.parse(storage.getItem(LOCAL_KEY)!) as { updatedAt: string }).updatedAt);
    // Formato do Postgres: '+00:00' com microssegundos.
    const pgTime = (ms: number) => new Date(ms).toISOString().replace('Z', '123+00:00');

    h.state.upsert = () => Promise.resolve({ error: null });
    h.state.select = () => Promise.resolve({ data: { data: other, updated_at: pgTime(savedAt - 60_000), updated_by: 'user-2' }, error: null });
    const older = await svc.loadOfficeLayout(SCOPE, 'user-1');
    expect(decorKey(older?.data)).toBe(decorKey(SAMPLE));
    expect(h.state.upserts[h.state.upserts.length - 1]?.company_key).toBe(SCOPE.companyKey);

    // Novo save pendente, mas alguém salvou depois: o remoto vence e substitui o cache.
    h.state.upsert = () => Promise.reject(new TypeError('Failed to fetch'));
    await expect(svc.saveOfficeLayout(SCOPE, SAMPLE, 'user-1')).rejects.toThrow();
    h.state.upserts = [];
    h.state.select = () => Promise.resolve({ data: { data: other, updated_at: pgTime(Date.now() + 60_000), updated_by: 'user-2' }, error: null });
    const newer = await svc.loadOfficeLayout(SCOPE, 'user-1');
    expect(decorKey(newer?.data)).toBe(decorKey(other));
    expect(h.state.upserts).toHaveLength(0);
    expect(localEntry()?.pending).toBeUndefined();
  });

  it('restaurar padrão pendente também sobe (não some do cache)', async () => {
    const svc = await fresh();
    h.state.upsert = () => Promise.resolve({ error: { code: '42501', message: 'new row violates row-level security policy' } });
    expect(await svc.resetOfficeLayout(SCOPE, 'user-1')).toBe('local');
    expect(localEntry()?.pending).toBe(true);
    expect(svc.readCachedOfficeLayout(SCOPE)).toBeNull();

    h.state.upsert = () => Promise.resolve({ error: null });
    h.state.upserts = [];
    h.state.select = () => Promise.resolve({ data: { data: SAMPLE, updated_at: '2020-01-01T00:00:00.000000+00:00', updated_by: 'user-2' }, error: null });
    expect(await svc.loadOfficeLayout(SCOPE, 'user-1')).toBeNull();
    expect(h.state.upserts).toHaveLength(1);
    expect(decorKey(h.state.upserts[0].data as DecorOverrides)).toBe('');
    expect(storage.getItem(LOCAL_KEY)).toBeNull();
  });

  it('cache pendente inválido nunca sobe como layout vazio', async () => {
    const svc = await fresh();
    storage.setItem(LOCAL_KEY, JSON.stringify({ data: { v: 7 }, updatedAt: new Date().toISOString(), pending: true }));
    h.state.select = () => Promise.resolve({ data: { data: SAMPLE, updated_at: '2020-01-01T00:00:00+00:00', updated_by: 'user-2' }, error: null });
    const rec = await svc.loadOfficeLayout(SCOPE, 'user-1');
    expect(decorKey(rec?.data)).toBe(decorKey(SAMPLE));
    expect(h.state.upserts).toHaveLength(0);
  });

  it('resposta de load mais velha que um save não reverte nem apaga o cache', async () => {
    const svc = await fresh();
    let release!: (r: Result) => void;
    h.state.select = () => new Promise<Result>((r) => (release = r));
    const loading = svc.loadOfficeLayout(SCOPE, 'user-1');
    expect(await svc.saveOfficeLayout(SCOPE, SAMPLE, 'user-1')).toBe('remote');
    release({ data: null, error: null });
    const rec = await loading;
    expect(decorKey(rec?.data)).toBe(decorKey(SAMPLE));
    expect(decorKey(svc.readCachedOfficeLayout(SCOPE))).toBe(decorKey(SAMPLE));
  });

  it('realtime só escuta INSERT/UPDATE filtrados pelo workspace (sem DELETE global)', async () => {
    const svc = await fresh();
    const unsub = svc.subscribeOfficeLayout(SCOPE, 'user-1', () => {});
    expect(h.state.channels).toHaveLength(1);
    const { bindings } = h.state.channels[0];
    expect(bindings.map((b) => b.event).sort()).toEqual(['INSERT', 'UPDATE']);
    expect(bindings.every((b) => b.filter === 'workspace_id=eq.ws-ficticio')).toBe(true);
    unsub();
    expect(h.state.channels[0].removed).toBe(true);
  });

  it('cleanup durante o backoff de reconexão não deixa canal vivo', async () => {
    vi.useFakeTimers();
    const svc = await fresh();
    const unsub = svc.subscribeOfficeLayout(SCOPE, 'user-1', () => {});
    const first = h.state.channels[0];
    first.status?.('CHANNEL_ERROR');
    expect(first.removed).toBe(true);

    // Reconecta depois do backoff.
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.state.channels).toHaveLength(2);
    h.state.channels[1].status?.('TIMED_OUT');

    unsub();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.state.channels).toHaveLength(2);
    expect(h.state.channels.every((c) => c.removed)).toBe(true);
  });
});
