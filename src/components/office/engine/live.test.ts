import { describe, expect, it } from 'vitest';
import { deriveWork, diffDemands, shortTitle, type DiffContext } from './live';
import type { DemandEvent, DemandLike } from './types';

// 2026-12-10 12:00 em Brasília (UTC-3).
const NOW = Date.parse('2026-12-10T12:00:00-03:00');
const minAgo = (m: number): string => new Date(NOW - m * 60_000).toISOString();

let counter = 0;
function demand(p: Partial<DemandLike> & { agentId: string }): DemandLike {
  counter++;
  return {
    id: p.id ?? `d${counter}`,
    agentId: p.agentId,
    title: p.title ?? `Demanda ${counter}`,
    status: p.status ?? 'todo',
    parentId: p.parentId ?? null,
    dependsOn: p.dependsOn ?? [],
    orchestrate: p.orchestrate ?? false,
    finishedAt: p.finishedAt ?? null,
    createdAt: p.createdAt ?? minAgo(60),
    updatedAt: p.updatedAt ?? minAgo(60),
  };
}

const AGENTS = new Set(['sup', 'ana', 'bia', 'caio', 'duda']);
const ctx = (over: Partial<DiffContext> = {}): DiffContext => ({
  agentIds: AGENTS,
  supervisorId: 'sup',
  ceoId: '__ceo__',
  nowMs: NOW,
  ...over,
});
const kinds = (evs: DemandEvent[]): string[] => evs.map((e) => e.kind);

describe('shortTitle', () => {
  it('apara e colapsa espaços', () => {
    expect(shortTitle('  Revisar   contrato \n do  fornecedor  ')).toBe('Revisar contrato do fornecedor');
  });

  it('corta em 60 com reticências', () => {
    const long = 'a'.repeat(80);
    const out = shortTitle(long);
    expect(Array.from(out)).toHaveLength(60);
    expect(out.endsWith('…')).toBe(true);
  });

  it('não mexe em título com exatamente o limite', () => {
    const s = 'b'.repeat(60);
    expect(shortTitle(s)).toBe(s);
  });

  it('respeita max customizado e não deixa espaço antes das reticências', () => {
    expect(shortTitle('Relatório mensal de vendas', 11)).toBe('Relatório…');
  });
});

describe('deriveWork', () => {
  it('separa por status, ignora agentes fora do conjunto e cria entradas vazias', () => {
    const work = deriveWork(
      [
        demand({ id: 'a1', agentId: 'ana', status: 'doing', title: 'Fazer deploy' }),
        demand({ id: 'a2', agentId: 'ana', status: 'waiting' }),
        demand({ id: 'a3', agentId: 'ana', status: 'error' }),
        demand({ id: 'a4', agentId: 'ana', status: 'todo' }),
        demand({ id: 'x1', agentId: 'fora', status: 'doing' }),
      ],
      AGENTS,
      NOW,
    );
    expect(work.has('fora')).toBe(false);
    expect(work.get('bia')).toEqual({ doing: [], waiting: [], error: [], todo: [], doneToday: 0 });
    const ana = work.get('ana');
    expect(ana?.doing).toEqual([{ id: 'a1', title: 'Fazer deploy' }]);
    expect(ana?.waiting.map((w) => w.id)).toEqual(['a2']);
    expect(ana?.error.map((w) => w.id)).toEqual(['a3']);
    expect(ana?.todo.map((w) => w.id)).toEqual(['a4']);
  });

  it('ordena itens por updatedAt desc e corta títulos', () => {
    const work = deriveWork(
      [
        demand({ id: 'old', agentId: 'bia', status: 'doing', updatedAt: minAgo(50) }),
        demand({ id: 'new', agentId: 'bia', status: 'doing', updatedAt: minAgo(1), title: 'x'.repeat(100) }),
        demand({ id: 'mid', agentId: 'bia', status: 'doing', updatedAt: minAgo(10) }),
      ],
      AGENTS,
      NOW,
    );
    const doing = work.get('bia')?.doing ?? [];
    expect(doing.map((w) => w.id)).toEqual(['new', 'mid', 'old']);
    expect(Array.from(doing[0].title)).toHaveLength(60);
  });

  it('conta concluídas hoje no fuso America/Sao_Paulo', () => {
    const work = deriveWork(
      [
        // 23:30 BRT de ontem = 02:30 UTC de hoje: NÃO conta.
        demand({ agentId: 'caio', status: 'done', finishedAt: '2026-12-09T23:30:00-03:00' }),
        // 00:10 BRT de hoje: conta.
        demand({ agentId: 'caio', status: 'done', finishedAt: '2026-12-10T00:10:00-03:00' }),
        // sem finishedAt: usa updatedAt (hoje).
        demand({ agentId: 'caio', status: 'done', finishedAt: null, updatedAt: minAgo(30) }),
        // sem finishedAt, updatedAt ontem: não conta.
        demand({ agentId: 'caio', status: 'done', finishedAt: null, updatedAt: '2026-12-09T20:00:00-03:00' }),
      ],
      AGENTS,
      NOW,
    );
    expect(work.get('caio')?.doneToday).toBe(2);
  });

  it('título vazio ganha rótulo padrão', () => {
    const work = deriveWork([demand({ agentId: 'ana', status: 'doing', title: '   ' })], AGENTS, NOW);
    expect(work.get('ana')?.doing[0].title).toBe('Demanda sem título');
  });
});

describe('diffDemands — primeira carga', () => {
  it('só replays de delegação criadas há até 15 min, sem eventos de status', () => {
    const parent = demand({ id: 'p', agentId: 'sup', status: 'doing', createdAt: minAgo(40) });
    const next = [
      parent,
      demand({ id: 'k1', agentId: 'ana', parentId: 'p', status: 'doing', createdAt: minAgo(5) }),
      demand({ id: 'k2', agentId: 'bia', parentId: 'p', status: 'done', createdAt: minAgo(30) }),
    ];
    const evs = diffDemands(null, next, ctx());
    expect(evs).toEqual([{ kind: 'delegation', from: 'sup', to: 'ana', title: next[1].title, demandId: 'k1' }]);
  });

  it('máximo de 4 replays, os mais recentes, em ordem cronológica', () => {
    const next = [1, 2, 3, 4, 5, 6].map((m) =>
      demand({ id: `r${m}`, agentId: m % 2 ? 'ana' : 'bia', createdAt: minAgo(m) }),
    );
    const evs = diffDemands(null, next, ctx());
    expect(evs.map((e) => e.demandId)).toEqual(['r4', 'r3', 'r2', 'r1']);
    expect(evs.every((e) => e.kind === 'delegation' && e.from === '__ceo__')).toBe(true);
  });

  it('inclui kickoff quando aplicável', () => {
    const next = [
      demand({ id: 'p', agentId: 'sup', orchestrate: true, createdAt: minAgo(8) }),
      demand({ id: 'k1', agentId: 'ana', parentId: 'p', createdAt: minAgo(3) }),
      demand({ id: 'k2', agentId: 'bia', parentId: 'p', createdAt: minAgo(2) }),
    ];
    const evs = diffDemands(null, next, ctx());
    expect(evs[0]).toMatchObject({ kind: 'kickoff', lead: 'sup', members: ['ana', 'bia'], demandId: 'p' });
    expect(kinds(evs)).toEqual(['kickoff', 'delegation', 'delegation', 'delegation']);
  });
});

describe('diffDemands — demandas novas', () => {
  const base = [demand({ id: 'p', agentId: 'ana', status: 'doing' })];

  it('filha com pai de outro agente → delegação do agente do pai', () => {
    const kid = demand({ id: 'k', agentId: 'bia', parentId: 'p', title: 'Levantar dados' });
    expect(diffDemands(base, [...base, kid], ctx())).toEqual([
      { kind: 'delegation', from: 'ana', to: 'bia', title: 'Levantar dados', demandId: 'k' },
    ]);
  });

  it('filha do mesmo agente do pai → nada', () => {
    const kid = demand({ id: 'k', agentId: 'ana', parentId: 'p' });
    expect(diffDemands(base, [...base, kid], ctx())).toEqual([]);
  });

  it('pai inexistente → supervisor; sem supervisor → CEO', () => {
    const kid = demand({ id: 'k', agentId: 'bia', parentId: 'sumiu' });
    expect(diffDemands([], [kid], ctx())[0]).toMatchObject({ from: 'sup', to: 'bia' });
    expect(diffDemands([], [kid], ctx({ supervisorId: null }))[0]).toMatchObject({ from: '__ceo__', to: 'bia' });
  });

  it('sem pai → CEO; sem CEO → supervisor; sem nenhum → nada', () => {
    const d = demand({ id: 'n', agentId: 'caio' });
    expect(diffDemands([], [d], ctx())[0]).toMatchObject({ kind: 'delegation', from: '__ceo__', to: 'caio' });
    expect(diffDemands([], [d], ctx({ ceoId: null }))[0]).toMatchObject({ from: 'sup', to: 'caio' });
    expect(diffDemands([], [d], ctx({ ceoId: null, supervisorId: null }))).toEqual([]);
  });

  it('origem igual ao destino → nada', () => {
    const d = demand({ id: 'n', agentId: 'sup' });
    expect(diffDemands([], [d], ctx({ ceoId: null }))).toEqual([]);
  });

  it('destino fora do conjunto → nada; pai fora do conjunto → nada', () => {
    const outsider = demand({ id: 'o', agentId: 'fora' });
    expect(diffDemands([], [outsider], ctx())).toEqual([]);
    const parent = demand({ id: 'pf', agentId: 'fora' });
    const kid = demand({ id: 'kf', agentId: 'ana', parentId: 'pf' });
    expect(diffDemands([parent], [parent, kid], ctx())).toEqual([]);
  });

  it('título da delegação é cortado', () => {
    const d = demand({ id: 'n', agentId: 'caio', title: `  ${'z'.repeat(90)}  ` });
    const [ev] = diffDemands([], [d], ctx());
    expect(ev.title.length).toBe(60);
    expect(ev.title.endsWith('…')).toBe(true);
  });
});

describe('diffDemands — kickoff', () => {
  it('pai orquestrador com 2+ filhas novas → kickoff primeiro e delegações', () => {
    const parent = demand({ id: 'p', agentId: 'ana', orchestrate: true, title: 'Lançamento do site' });
    const kids = [
      demand({ id: 'k1', agentId: 'bia', parentId: 'p', updatedAt: minAgo(2) }),
      demand({ id: 'k2', agentId: 'caio', parentId: 'p', updatedAt: minAgo(1) }),
      demand({ id: 'k3', agentId: 'bia', parentId: 'p', updatedAt: minAgo(1) }),
    ];
    const evs = diffDemands([parent], [parent, ...kids], ctx());
    expect(evs[0]).toEqual({
      kind: 'kickoff',
      lead: 'ana',
      members: ['bia', 'caio'],
      title: 'Lançamento do site',
      demandId: 'p',
    });
    expect(kinds(evs)).toEqual(['kickoff', 'delegation', 'delegation', 'delegation']);
  });

  it('pai do supervisor (sem orchestrate) também gera kickoff', () => {
    const parent = demand({ id: 'p', agentId: 'sup' });
    const kids = [
      demand({ id: 'k1', agentId: 'ana', parentId: 'p' }),
      demand({ id: 'k2', agentId: 'bia', parentId: 'p' }),
    ];
    expect(diffDemands([parent], [parent, ...kids], ctx())[0].kind).toBe('kickoff');
  });

  it('pai comum ou só uma filha → sem kickoff', () => {
    const plain = demand({ id: 'p', agentId: 'ana' });
    const kids = [
      demand({ id: 'k1', agentId: 'bia', parentId: 'p' }),
      demand({ id: 'k2', agentId: 'caio', parentId: 'p' }),
    ];
    expect(kinds(diffDemands([plain], [plain, ...kids], ctx()))).toEqual(['delegation', 'delegation']);

    const orch = demand({ id: 'q', agentId: 'ana', orchestrate: true });
    const one = demand({ id: 'k3', agentId: 'bia', parentId: 'q' });
    expect(kinds(diffDemands([orch], [orch, one], ctx()))).toEqual(['delegation']);
  });

  it('filhas antigas não contam para o kickoff', () => {
    const parent = demand({ id: 'p', agentId: 'ana', orchestrate: true });
    const oldKid = demand({ id: 'k1', agentId: 'bia', parentId: 'p' });
    const newKid = demand({ id: 'k2', agentId: 'caio', parentId: 'p' });
    expect(kinds(diffDemands([parent, oldKid], [parent, oldKid, newKid], ctx()))).toEqual(['delegation']);
  });
});

describe('diffDemands — transições de status', () => {
  it('doing → started, error → error, waiting → waiting', () => {
    const a = demand({ id: 'a', agentId: 'ana', status: 'todo' });
    const b = demand({ id: 'b', agentId: 'bia', status: 'doing' });
    const c = demand({ id: 'c', agentId: 'caio', status: 'doing' });
    const evs = diffDemands(
      [a, b, c],
      [
        { ...a, status: 'doing', updatedAt: minAgo(3) },
        { ...b, status: 'error', updatedAt: minAgo(2) },
        { ...c, status: 'waiting', updatedAt: minAgo(1) },
      ],
      ctx(),
    );
    expect(evs).toEqual([
      { kind: 'started', agentId: 'ana', title: a.title, demandId: 'a' },
      { kind: 'error', agentId: 'bia', title: b.title, demandId: 'b' },
      { kind: 'waiting', agentId: 'caio', title: c.title, demandId: 'c' },
    ]);
  });

  it('done → done + handoff para dependentes de outros agentes', () => {
    const a = demand({ id: 'a', agentId: 'ana', status: 'doing', title: 'Briefing' });
    const dep1 = demand({ id: 'x', agentId: 'bia', dependsOn: ['a'] });
    const dep2 = demand({ id: 'y', agentId: 'ana', dependsOn: ['a'] });
    const dep3 = demand({ id: 'z', agentId: 'caio', dependsOn: ['a', 'outra'] });
    const evs = diffDemands(
      [a, dep1, dep2, dep3],
      [{ ...a, status: 'done', updatedAt: minAgo(1) }, dep1, dep2, dep3],
      ctx(),
    );
    expect(evs).toEqual([
      { kind: 'done', agentId: 'ana', title: 'Briefing', demandId: 'a' },
      { kind: 'handoff', from: 'ana', to: 'bia', title: 'Briefing', demandId: 'a' },
      { kind: 'handoff', from: 'ana', to: 'caio', title: 'Briefing', demandId: 'a' },
    ]);
  });

  it('dois dependentes do mesmo agente → um handoff só', () => {
    const a = demand({ id: 'a', agentId: 'ana', status: 'doing' });
    const d1 = demand({ id: 'x', agentId: 'bia', dependsOn: ['a'] });
    const d2 = demand({ id: 'y', agentId: 'bia', dependsOn: ['a'] });
    const evs = diffDemands([a, d1, d2], [{ ...a, status: 'done' }, d1, d2], ctx());
    expect(kinds(evs)).toEqual(['done', 'handoff']);
  });

  it('sem mudança de status, → todo ou agente fora do conjunto → nada', () => {
    const a = demand({ id: 'a', agentId: 'ana', status: 'doing' });
    const b = demand({ id: 'b', agentId: 'bia', status: 'error' });
    const f = demand({ id: 'f', agentId: 'fora', status: 'todo' });
    const evs = diffDemands(
      [a, b, f],
      [{ ...a, updatedAt: minAgo(1) }, { ...b, status: 'todo' }, { ...f, status: 'doing' }],
      ctx(),
    );
    expect(evs).toEqual([]);
  });

  it('demanda nova já em doing não gera started', () => {
    const d = demand({ id: 'n', agentId: 'ana', status: 'doing' });
    expect(kinds(diffDemands([], [d], ctx()))).toEqual(['delegation']);
  });
});

describe('diffDemands — dedupe e limite', () => {
  it('deduplica entradas repetidas no snapshot', () => {
    const d = demand({ id: 'n', agentId: 'ana' });
    expect(diffDemands([], [d, { ...d }], ctx())).toHaveLength(1);
  });

  it('máximo de 12, mantendo os mais recentes e priorizando kickoff', () => {
    const prev: DemandLike[] = [];
    const next: DemandLike[] = [];
    for (let i = 0; i < 20; i++) {
      const d = demand({ id: `s${i}`, agentId: 'bia', status: 'todo' });
      prev.push(d);
      next.push({ ...d, status: 'doing', updatedAt: minAgo(i + 10) });
    }
    const parent = demand({ id: 'p', agentId: 'ana', orchestrate: true });
    prev.push(parent);
    next.push(parent);
    next.push(demand({ id: 'k1', agentId: 'bia', parentId: 'p', updatedAt: minAgo(200) }));
    next.push(demand({ id: 'k2', agentId: 'caio', parentId: 'p', updatedAt: minAgo(200) }));

    const evs = diffDemands(prev, next, ctx());
    expect(evs).toHaveLength(12);
    expect(evs[0].kind).toBe('kickoff');
    const started = evs.slice(1).map((e) => e.demandId);
    // 11 mais recentes (s0 = 10 min atrás é o mais novo), em ordem cronológica.
    expect(started).toEqual(['s10', 's9', 's8', 's7', 's6', 's5', 's4', 's3', 's2', 's1', 's0']);
  });
});
