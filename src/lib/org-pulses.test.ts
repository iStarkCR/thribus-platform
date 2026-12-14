import { describe, expect, it } from 'vitest';
import { CEO_ID, type DemandLike } from '@/components/office/engine/types';
import { beatsForApproval, beatsForDecision, beatsForEvent, beatsForRoutine, replayToday, type Beat, type PulseContext } from './org-pulses';

const NAMES: Record<string, string> = { sup: 'Bukowiski', [CEO_ID]: 'Charles', ana: 'Ana', bia: 'Bia' };
const ROOTS = new Set(['root']);
const ctx: PulseContext = {
  supervisorId: 'sup',
  name: (id) => NAMES[id] ?? id,
  inChart: (id) => id === 'ana' || id === 'bia',
  isRoot: (id) => ROOTS.has(id),
};

const routes = (beats: Beat[]) => beats.map((b) => b.chains.map((c) => c.map((s) => `${s.route.kind}${s.reverse ? '↑' : ''}`).join('>')));
const logs = (beats: Beat[]) => beats.map((b) => b.log?.who ?? null);

describe('beatsForEvent', () => {
  it('pedido do CEO desce CEO → Bukowiski → setor → colaborador', () => {
    const beats = beatsForEvent({ kind: 'delegation', from: CEO_ID, to: 'ana', title: 'Relatório', demandId: 'root' }, ctx);
    expect(logs(beats)).toEqual(['Charles → Bukowiski', 'Bukowiski → Ana']);
    expect(routes(beats)).toEqual([['ceo'], ['sector>rail']]);
    expect(beats.map((b) => b.log?.pulse)).toEqual(['dispatch', 'dispatch']);
  });

  it('pedido do CEO pro próprio Bukowiski para no COO', () => {
    const beats = beatsForEvent({ kind: 'delegation', from: CEO_ID, to: 'sup', title: 'X', demandId: 'root' }, ctx);
    expect(routes(beats)).toEqual([['ceo']]);
  });

  it('subdemanda entre colaboradores vira consulta (arco)', () => {
    const beats = beatsForEvent({ kind: 'delegation', from: 'ana', to: 'bia', title: 'Dúvida', demandId: 'd2' }, ctx);
    expect(beats).toHaveLength(1);
    expect(beats[0].log?.pulse).toBe('handoff');
    expect(beats[0].chains[0][0].route).toEqual({ kind: 'arc', from: 'ana', to: 'bia' });
  });

  it('entrega de pedido raiz sobe até o CEO; subdemanda para no Bukowiski', () => {
    const root = beatsForEvent({ kind: 'done', agentId: 'ana', title: 'Relatório', demandId: 'root' }, ctx);
    expect(routes(root)).toEqual([['rail↑>sector↑'], ['ceo↑']]);
    expect(root.every((b) => b.log?.pulse === 'done')).toBe(true);

    const child = beatsForEvent({ kind: 'done', agentId: 'ana', title: 'Parte', demandId: 'child' }, ctx);
    expect(routes(child)).toEqual([['rail↑>sector↑']]);
  });

  it('erro sempre escala até o CEO', () => {
    const beats = beatsForEvent({ kind: 'error', agentId: 'bia', title: 'Falhou', demandId: 'child' }, ctx);
    expect(routes(beats)).toEqual([['rail↑>sector↑'], ['ceo↑']]);
    expect(beats.every((b) => b.log?.pulse === 'escalate')).toBe(true);
  });

  it('kickoff do supervisor distribui em paralelo', () => {
    const beats = beatsForEvent({ kind: 'kickoff', lead: 'sup', members: ['ana', 'bia', 'fora'], title: 'Projeto', demandId: 'p' }, ctx);
    expect(beats[0].chains).toHaveLength(2);
    expect(beats[0].log?.who).toBe('Bukowiski → 2 colaboradores');
  });

  it('colaborador fora do organograma não gera pulso', () => {
    expect(beatsForEvent({ kind: 'delegation', from: 'sup', to: 'fora', title: 'X', demandId: 'd' }, ctx)).toEqual([]);
    expect(beatsForEvent({ kind: 'started', agentId: 'fora', title: 'X', demandId: 'd' }, ctx)).toEqual([]);
  });

  it('início de execução só acende o card, sem linha no fluxo', () => {
    const beats = beatsForEvent({ kind: 'started', agentId: 'ana', title: 'X', demandId: 'd' }, ctx);
    expect(beats).toEqual([{ chains: [], flash: [{ ref: { node: 'agent', agentId: 'ana' }, pulse: 'dispatch' }] }]);
  });
});

describe('aprovações', () => {
  it('pedido de autorização sobe do colaborador até o CEO', () => {
    expect(routes(beatsForApproval('Deploy', 'ana', ctx))).toEqual([['rail↑>sector↑'], ['ceo↑']]);
    expect(routes(beatsForApproval('Plano', null, ctx))).toEqual([['ceo↑']]);
  });

  it('decisão desce do CEO; recusa usa o pulso cinza', () => {
    const ok = beatsForDecision('Deploy', 'ana', true, ctx);
    expect(routes(ok)).toEqual([['ceo'], ['sector>rail']]);
    expect(ok[0].log?.what).toBe('aprovou: Deploy');
    const no = beatsForDecision('Deploy', 'ana', false, ctx);
    expect(no[1].chains[0].every((s) => s.pulse === 'reject')).toBe(true);
  });
});

describe('beatsForRoutine', () => {
  const at = '2026-12-14T12:00:00Z';
  it('briefing enviado vai do Bukowiski ao CEO', () => {
    const beats = beatsForRoutine({ routine: 'briefing', status: 'ok', summary: null, ranAt: at }, ctx);
    expect(routes(beats)).toEqual([['ceo↑']]);
    expect(beats[0].log).toMatchObject({ pulse: 'done', what: 'briefing matinal enviado', at });
  });

  it('varredura ok grava no Brain; com alerta também avisa o CEO', () => {
    expect(routes(beatsForRoutine({ routine: 'alerta', status: 'ok', summary: '8/8 apps rodando', ranAt: at }, ctx))).toEqual([['systems']]);
    const alert = beatsForRoutine({ routine: 'alerta', status: 'alert', summary: '1 fora do ar', ranAt: at }, ctx);
    expect(routes(alert)).toEqual([['systems'], ['ceo↑']]);
  });
});

describe('replayToday', () => {
  const NOW = Date.parse('2026-12-14T15:00:00-03:00');
  const d = (p: Partial<DemandLike> & { id: string; agentId: string }): DemandLike => ({
    title: p.id,
    status: 'todo',
    parentId: null,
    dependsOn: [],
    orchestrate: false,
    finishedAt: null,
    createdAt: '2026-12-14T10:00:00-03:00',
    updatedAt: '2026-12-14T10:00:00-03:00',
    ...p,
  });

  it('reencena só demandas de hoje, com origem e desfecho', () => {
    const list = [
      d({ id: 'ontem', agentId: 'ana', createdAt: '2026-12-13T22:00:00-03:00' }),
      d({ id: 'root', agentId: 'sup', status: 'done', finishedAt: '2026-12-14T11:00:00-03:00' }),
      d({ id: 'kid', agentId: 'ana', parentId: 'root', status: 'error', createdAt: '2026-12-14T10:05:00-03:00' }),
    ];
    const out = replayToday(list, 'sup', NOW);
    expect(out.map((o) => o.ev.kind)).toEqual(['delegation', 'done', 'delegation', 'error']);
    expect(out[0].ev).toMatchObject({ from: CEO_ID, to: 'sup' });
    expect(out[2].ev).toMatchObject({ from: 'sup', to: 'ana' });
    expect(out[1].at).toBe('2026-12-14T11:00:00-03:00');
  });

  it('limita às últimas N demandas do dia', () => {
    const list = Array.from({ length: 8 }, (_, i) => d({ id: `x${i}`, agentId: 'ana', createdAt: `2026-12-14T0${i + 1}:00:00-03:00` }));
    const out = replayToday(list, 'sup', NOW, 3);
    expect(out.map((o) => (o.ev as { demandId: string }).demandId)).toEqual(['x5', 'x6', 'x7']);
  });
});
