/**
 * "Rotinas de hoje" do organograma: agenda do daemon (briefing + varreduras)
 * e rotinas do painel (`team_routines`) cruzadas com as execuções reais do dia.
 * Tudo no fuso de Brasília. Módulo puro.
 */
import type { RoutineRun } from '@/services/routineRuns';
import type { Routine } from '@/services/routines';

export type SlotState = 'done' | 'alert' | 'error' | 'running' | 'next' | 'missed';

export interface RoutineSlot {
  time: string; // HH:MM
  state: SlotState;
}

export interface RoutineTile {
  key: string;
  name: string;
  owner: string;
  detail: string;
  icon: 'briefing' | 'check' | 'routine';
  slots: RoutineSlot[];
}

export interface TodayRoutines {
  tiles: RoutineTile[];
  done: number;
  total: number;
  /** Próxima rotina do painel que não cai hoje. */
  upcoming: { title: string; owner: string; at: string } | null;
}

/** Padrões do daemon (proactive.v2.js) quando nenhuma execução trouxe a agenda. */
const DEFAULT_BRIEFING = '08:00';
const DEFAULT_ALERTS = [9, 13, 17];
/** Depois disso sem registro, o horário conta como perdido. */
const GRACE_MIN = 10;

const SP = 'America/Sao_Paulo';
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: SP });
const hmFmt = new Intl.DateTimeFormat('en-GB', { timeZone: SP, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

const dayOf = (ms: number): string => dayFmt.format(ms);
const hmOf = (ms: number): string => hmFmt.format(ms);
const minutesOf = (hm: string): number => {
  const [h, m] = hm.split(':').map(Number);
  return h * 60 + (m || 0);
};
const pad = (n: number): string => String(n).padStart(2, '0');

function slotState(time: string, run: RoutineRun | undefined, nowMin: number): SlotState {
  if (run) return run.status === 'ok' ? 'done' : run.status;
  const t = minutesOf(time);
  if (nowMin < t) return 'next';
  return nowMin < t + GRACE_MIN ? 'running' : 'missed';
}

export function todayRoutines(
  runs: RoutineRun[],
  team: Routine[],
  nowMs: number,
  agentName: (id: string) => string,
): TodayRoutines {
  const today = dayOf(nowMs);
  const nowMin = minutesOf(hmOf(nowMs));
  const todays = runs.filter((r) => dayOf(Date.parse(r.ranAt)) === today);
  const schedule = runs.find((r) => r.detail.schedule)?.detail.schedule;
  const briefingAt = schedule?.briefing ?? DEFAULT_BRIEFING;
  const alertHours = schedule?.alerts?.length ? schedule.alerts : DEFAULT_ALERTS;

  const tiles: RoutineTile[] = [];

  const briefingRun = todays.find((r) => r.routine === 'briefing');
  tiles.push({
    key: 'daemon:briefing',
    name: 'Briefing matinal',
    owner: 'Bukowiski',
    detail: 'WhatsApp do Charles',
    icon: 'briefing',
    slots: [{ time: briefingAt, state: slotState(briefingAt, briefingRun, nowMin) }],
  });

  tiles.push({
    key: 'daemon:alerta',
    name: 'Checagem dos servidores',
    owner: 'Bukowiski',
    detail: 'sistemas · pagamentos · custo de IA',
    icon: 'check',
    slots: alertHours.map((h) => {
      const time = `${pad(h)}:00`;
      const run = todays.find((r) => r.routine === 'alerta' && !r.detail.manual && Number(hmOf(Date.parse(r.ranAt)).slice(0, 2)) === h);
      return { time, state: slotState(time, run, nowMin) };
    }),
  });

  let upcoming: TodayRoutines['upcoming'] = null;
  const teamTiles: RoutineTile[] = [];
  for (const r of team.filter((x) => x.active).sort((a, b) => a.nextRunAt.localeCompare(b.nextRunAt))) {
    const ranToday = r.lastRunAt && dayOf(Date.parse(r.lastRunAt)) === today;
    const dueToday = dayOf(Date.parse(r.nextRunAt)) === today;
    if (ranToday || dueToday) {
      teamTiles.push({
        key: `team:${r.id}`,
        name: r.title,
        owner: agentName(r.agentId),
        detail: 'rotina do painel',
        icon: 'routine',
        slots: [{ time: r.runTime, state: ranToday ? 'done' : slotState(r.runTime, undefined, nowMin) }],
      });
    } else if (!upcoming) {
      upcoming = { title: r.title, owner: agentName(r.agentId), at: r.nextRunAt };
    }
  }
  tiles.push(...teamTiles.sort((a, b) => a.slots[0].time.localeCompare(b.slots[0].time)));

  const all = tiles.flatMap((t) => t.slots);
  return {
    tiles,
    done: all.filter((s) => s.state === 'done' || s.state === 'alert').length,
    total: all.length,
    upcoming,
  };
}
