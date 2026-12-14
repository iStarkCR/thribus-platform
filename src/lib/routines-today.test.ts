import { describe, expect, it } from 'vitest';
import { todayRoutines } from './routines-today';
import type { RoutineRun } from '@/services/routineRuns';
import type { Routine } from '@/services/routines';

// 2026-12-14 14:00 em Brasília.
const NOW = Date.parse('2026-12-14T14:00:00-03:00');
const name = (id: string) => ({ 'bukowiski-thribus': 'Bukowiski', codd: 'Codd' })[id] ?? id;

const run = (p: Partial<RoutineRun> & { routine: string; ranAt: string }): RoutineRun => ({
  id: `${p.routine}-${p.ranAt}`,
  status: 'ok',
  summary: null,
  detail: {},
  ...p,
});

const routine = (p: Partial<Routine> & { id: string }): Routine => ({
  agentId: 'codd',
  title: p.id,
  description: null,
  project: null,
  scheduleKind: 'daily',
  runTime: '16:00',
  weekday: 1,
  dayOfMonth: 1,
  active: true,
  nextRunAt: '2026-12-14T16:00:00-03:00',
  lastRunAt: null,
  ...p,
});

describe('todayRoutines', () => {
  it('cruza a agenda do daemon com as execuções de hoje', () => {
    const runs = [
      run({ routine: 'alerta', ranAt: '2026-12-14T13:00:05-03:00', status: 'alert' }),
      run({ routine: 'alerta', ranAt: '2026-12-14T09:00:04-03:00' }),
      run({ routine: 'briefing', ranAt: '2026-12-14T08:00:30-03:00' }),
      run({ routine: 'alerta', ranAt: '2026-12-13T17:00:00-03:00' }), // ontem: não conta
    ];
    const out = todayRoutines(runs, [], NOW, name);
    const [briefing, check] = out.tiles;
    expect(briefing.slots).toEqual([{ time: '08:00', state: 'done' }]);
    expect(check.slots.map((s) => s.state)).toEqual(['done', 'alert', 'next']);
    expect(out.done).toBe(3);
    expect(out.total).toBe(4);
  });

  it('horário passado sem registro vira perdido; dentro da tolerância, rodando', () => {
    const missed = todayRoutines([], [], NOW, name);
    expect(missed.tiles[0].slots[0].state).toBe('missed');
    const running = todayRoutines([], [], Date.parse('2026-12-14T13:04:00-03:00'), name);
    expect(running.tiles[1].slots.map((s) => s.state)).toEqual(['missed', 'running', 'next']);
  });

  it('varredura manual não preenche horário agendado', () => {
    const runs = [run({ routine: 'alerta', ranAt: '2026-12-14T13:20:00-03:00', detail: { manual: true } })];
    expect(todayRoutines(runs, [], NOW, name).tiles[1].slots[1].state).toBe('missed');
  });

  it('usa a agenda que o daemon publicou', () => {
    const runs = [run({ routine: 'alerta', ranAt: '2026-12-14T10:00:00-03:00', detail: { schedule: { briefing: '07:30', alerts: [10, 15] } } })];
    const out = todayRoutines(runs, [], NOW, name);
    expect(out.tiles[0].slots[0].time).toBe('07:30');
    expect(out.tiles[1].slots).toEqual([{ time: '10:00', state: 'done' }, { time: '15:00', state: 'next' }]);
  });

  it('rotinas do painel: as de hoje viram card, a próxima fora de hoje vai pro rodapé', () => {
    const team = [
      routine({ id: 'hoje' }),
      routine({ id: 'feita', runTime: '09:00', nextRunAt: '2026-12-15T09:00:00-03:00', lastRunAt: '2026-12-14T09:00:10-03:00' }),
      routine({ id: 'mensal', nextRunAt: '2027-01-01T09:00:00-03:00' }),
      routine({ id: 'pausada', active: false }),
    ];
    const out = todayRoutines([], team, NOW, name);
    const panel = out.tiles.filter((t) => t.key.startsWith('team:'));
    expect(panel.map((t) => [t.name, t.slots[0].state])).toEqual([['feita', 'done'], ['hoje', 'next']]);
    expect(out.upcoming).toMatchObject({ title: 'mensal', owner: 'Codd' });
  });
});
