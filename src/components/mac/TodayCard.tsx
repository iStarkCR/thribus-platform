/** Agenda e lembretes de hoje, lidos do Calendário e do Lembretes deste Mac. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { CalendarDays, Circle, Plus } from 'lucide-react';
import { useAppStore } from '@/hooks/useAppStore';
import { completeReminder, getCalendarEvents, listReminders, type CalendarEvent, type ReminderItem } from '@/lib/native';
import { CreateOnMacDialog } from '@/components/mac/CreateOnMacDialog';
import { dayBounds, eventRows, nextRow, reminderRows, type TodayRow } from '@/components/mac/today';

const REFRESH_MS = 5 * 60_000;

interface Loaded<T> { items: T[] | null; error: string | null }
const loaded = <T,>(prev: Loaded<T>, r: PromiseSettledResult<T[]>): Loaded<T> =>
  r.status === 'fulfilled' ? { items: r.value, error: null } : { items: prev.items, error: (r.reason as Error).message };

export function TodayCard() {
  const [events, setEvents] = useState<Loaded<CalendarEvent>>({ items: null, error: null });
  const [reminders, setReminders] = useState<Loaded<ReminderItem>>({ items: null, error: null });
  const [now, setNow] = useState(() => Date.now());
  const [creating, setCreating] = useState<'event' | 'reminder' | null>(null);
  const turn = useRef(0);

  const load = useCallback(async () => {
    const mine = ++turn.current;
    const at = Date.now();
    const { from, to } = dayBounds(at);
    const [e, r] = await Promise.allSettled([getCalendarEvents(from, to), listReminders()]);
    if (mine !== turn.current) return;
    setNow(at);
    setEvents((prev) => loaded(prev, e));
    setReminders((prev) => loaded(prev, r));
  }, []);

  useEffect(() => {
    const onFocus = () => { void load(); };
    // App aberto escondido no login: não pede permissão de Calendário com a janela fora da tela.
    const tick = () => { if (!document.hidden) void load(); };
    tick();
    window.addEventListener('focus', onFocus);
    const t = window.setInterval(tick, REFRESH_MS);
    return () => { turn.current++; window.removeEventListener('focus', onFocus); window.clearInterval(t); };
  }, [load]);

  async function complete(id: string) {
    const before = reminders;
    turn.current++; // leitura em andamento traria o lembrete de volta
    setReminders((s) => ({ ...s, items: s.items?.filter((r) => r.id !== id) ?? null }));
    try { await completeReminder(id); }
    catch (e) {
      setReminders(before);
      useAppStore.getState().addToast('Não consegui concluir o lembrete: ' + (e as Error).message, 'red');
    }
  }

  const agenda = eventRows(events.items ?? [], now);
  const todo = reminderRows(reminders.items ?? [], now);
  const next = nextRow([...agenda, ...todo], now);

  return (
    <>
      <section aria-label="Hoje no Mac" className="card p-5 mb-4">
        <div className="flex items-center gap-2 mb-4">
          <CalendarDays size={15} className="text-brand-bright" />
          <h3 className="text-[14px] font-bold text-creme">Hoje</h3>
          <span className="text-[12px] text-creme-faint first-letter:uppercase">{new Date(now).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}</span>
        </div>
        <div className="grid gap-x-8 gap-y-5 md:grid-cols-2">
          <Column title="Agenda" state={events} count={agenda.length} empty="Nenhum evento hoje." onAdd={() => setCreating('event')} addLabel="Novo evento" onRetry={load}>
            {agenda.map((r) => <Row key={r.key} row={r} next={r === next} />)}
          </Column>
          <Column title="Lembretes" state={reminders} count={todo.length} empty="Nada para hoje." onAdd={() => setCreating('reminder')} addLabel="Novo lembrete" onRetry={load}>
            {todo.map((r) => <Row key={r.key} row={r} next={r === next} onComplete={() => void complete(r.id)} />)}
          </Column>
        </div>
      </section>
      {creating && <CreateOnMacDialog kind={creating} onClose={() => setCreating(null)} onCreated={() => void load()} />}
    </>
  );
}

function Column({ title, state, count, empty, onAdd, addLabel, onRetry, children }: {
  title: string; state: Loaded<unknown>; count: number; empty: string;
  onAdd: () => void; addLabel: string; onRetry: () => void; children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-[12px] font-semibold text-creme-mute">{title}</span>
        <button onClick={onAdd} aria-label={addLabel} title={addLabel} className="w-10 h-10 md:w-8 md:h-8 rounded-lg flex items-center justify-center text-creme-mute hover:text-creme hover:bg-surface-hover transition-colors"><Plus size={16} /></button>
      </div>
      {state.error && (
        <div role="alert" className="rounded-xl bg-surface-2 border border-default px-3.5 py-3 mb-2 text-[12.5px] leading-relaxed text-creme-mute">
          {state.error}
          <button onClick={onRetry} className="ml-1.5 font-semibold text-brand-bright hover:underline underline-offset-2">Tentar de novo</button>
        </div>
      )}
      {!state.error && state.items === null && <p className="py-2 text-[13px] text-creme-faint">Carregando…</p>}
      {!state.error && state.items !== null && count === 0 && <p className="py-2 text-[13px] text-creme-faint">{empty}</p>}
      {count > 0 && <ul className="max-h-64 overflow-y-auto -mx-2">{children}</ul>}
    </div>
  );
}

function Row({ row, next, onComplete }: { row: TodayRow; next: boolean; onComplete?: () => void }) {
  return (
    <li className={`flex items-center gap-2 rounded-xl px-2 py-1.5 ${next ? 'bg-brand/10' : ''} ${row.state === 'past' ? 'opacity-50' : ''}`}>
      {onComplete && (
        <button onClick={onComplete} aria-label={`Concluir ${row.title}`} title="Concluir" className="w-10 h-10 md:w-7 md:h-7 -ml-1 rounded-full flex items-center justify-center shrink-0 text-creme-faint hover:text-brand-bright transition-colors"><Circle size={17} /></button>
      )}
      <div className="min-w-0 flex-1">
        <div className="text-[13.5px] font-medium text-creme truncate" title={row.title}>{row.title}</div>
        <div className={`text-[12px] tabular-nums ${row.state === 'late' ? 'text-semantic-red' : 'text-creme-mute'}`}>
          {row.state === 'late' ? `Atrasado, ${row.when}` : row.when}
        </div>
      </div>
      {(next || row.state === 'now') && (
        <span className="shrink-0 text-[11.5px] font-semibold text-brand-bright">{next ? 'A seguir' : 'Agora'}</span>
      )}
    </li>
  );
}
