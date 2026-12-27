import { describe, expect, it } from 'vitest';
import type { CalendarEvent, ReminderItem } from '@/lib/native';
import { dayBounds, eventRows, nextRow, reminderRows } from './today';

const at = (h: number, m = 0, dayOffset = 0) => new Date(2026, 11, 26 + dayOffset, h, m).getTime();
const now = at(14, 30);
const event = (id: string, start: number, end: number, allDay = false): CalendarEvent => ({ id, title: id, start, end, allDay, calendar: 'Trabalho', location: null });
const reminder = (id: string, due: number | null, dueHasTime = true): ReminderItem => ({ id, title: id, list: 'Lembretes', due, dueHasTime });

it('o dia vai da meia-noite à meia-noite seguinte', () => {
  expect(dayBounds(now)).toEqual({ from: at(0), to: at(0, 0, 1) });
});

describe('eventRows', () => {
  it('ordena e diz o que passou, o que está rolando e o que vem', () => {
    const rows = eventRows([event('call', at(16), at(17)), event('férias', at(0), at(0, 0, 1), true), event('daily', at(9), at(9, 15)), event('almoço', at(14), at(15))], now);
    expect(rows.map((r) => [r.id, r.when, r.state])).toEqual([
      ['férias', 'Dia todo', 'ahead'],
      ['daily', '09:00 às 09:15', 'past'],
      ['almoço', '14:00 às 15:00', 'now'],
      ['call', '16:00 às 17:00', 'ahead'],
    ]);
  });

  it('evento que começou ontem ou termina amanhã mostra só a ponta de hoje', () => {
    expect(eventRows([event('a', at(22, 0, -1), at(8))], now)[0]).toMatchObject({ when: 'até 08:00', state: 'past' });
    expect(eventRows([event('b', at(23), at(2, 0, 1))], now)[0].when).toBe('a partir de 23:00');
    expect(eventRows([event('acabou à meia-noite', at(22, 0, -1), at(0))], now)).toEqual([]);
    expect(eventRows([event('c', at(10, 0, -1), at(10, 0, 2))], now)[0]).toMatchObject({ when: 'Dia todo', at: null });
  });
});

describe('reminderRows', () => {
  it('traz os de hoje e os atrasados; amanhã e sem data ficam de fora', () => {
    const rows = reminderRows([reminder('amanhã', at(9, 0, 1)), reminder('solto', null), reminder('noite', at(20)), reminder('hoje', at(0), false), reminder('ontem', at(0, 0, -1), false), reminder('manhã', at(10))], now);
    expect(rows.map((r) => [r.id, r.when, r.state])).toEqual([
      ['ontem', '25/12', 'late'],
      ['hoje', 'Hoje', 'ahead'],
      ['manhã', '10:00', 'late'],
      ['noite', '20:00', 'ahead'],
    ]);
  });
});

it('nextRow pega o próximo com hora, entre eventos e lembretes', () => {
  const rows = [...eventRows([event('almoço', at(14), at(15)), event('call', at(16), at(17))], now), ...reminderRows([reminder('ligar', at(15, 30)), reminder('hoje', at(0), false)], now)];
  expect(nextRow(rows, now)?.id).toBe('ligar');
  expect(nextRow([], now)).toBeNull();
});
