/** Agenda e lembretes do Mac arrumados pro cartão "Hoje". */
import type { CalendarEvent, ReminderItem } from '@/lib/native';

export interface TodayRow { key: string; id: string; title: string; when: string; at: number | null; state: 'past' | 'now' | 'late' | 'ahead' }

export function dayBounds(now: number): { from: number; to: number } {
  const from = new Date(now); from.setHours(0, 0, 0, 0);
  const to = new Date(from); to.setDate(to.getDate() + 1);
  return { from: from.getTime(), to: to.getTime() };
}

const clock = (t: number) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const day = (t: number) => new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });

export function eventRows(events: CalendarEvent[], now: number): TodayRow[] {
  const { from, to } = dayBounds(now);
  return events
    .filter((e) => e.start < to && (e.end > from || e.start >= from))
    .map((e) => {
      const whole = e.allDay || (e.start <= from && e.end >= to);
      const when = whole ? 'Dia todo' : e.start < from ? `até ${clock(e.end)}` : e.end > to ? `a partir de ${clock(e.start)}` : `${clock(e.start)} às ${clock(e.end)}`;
      const state: TodayRow['state'] = whole ? 'ahead' : e.end <= now ? 'past' : e.start <= now ? 'now' : 'ahead';
      return { key: `${e.id}-${e.start}`, id: e.id, title: e.title, when, at: whole ? null : e.start, state };
    })
    .sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
}

/** Vencem hoje ou já venceram; o mais atrasado primeiro. Sem data fica de fora. */
export function reminderRows(reminders: ReminderItem[], now: number): TodayRow[] {
  const { from, to } = dayBounds(now);
  return reminders
    .flatMap((r) => (r.due !== null && r.due < to ? [{ ...r, due: r.due }] : []))
    .sort((a, b) => a.due - b.due)
    .map((r) => {
      const late = r.dueHasTime ? r.due < now : r.due < from;
      const time = r.dueHasTime ? clock(r.due) : '';
      const when = r.due < from ? `${day(r.due)} ${time}`.trim() : time || 'Hoje';
      return { key: r.id, id: r.id, title: r.title, when, at: r.dueHasTime ? r.due : null, state: late ? 'late' as const : 'ahead' as const };
    });
}

/** O próximo compromisso com hora marcada que ainda não começou. */
export function nextRow(rows: TodayRow[], now: number): TodayRow | null {
  return rows.filter((r) => r.at !== null && r.at > now).sort((a, b) => a.at! - b.at!)[0] ?? null;
}
