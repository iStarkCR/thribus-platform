import { useState, type FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { useAppStore } from '@/hooks/useAppStore';
import { createCalendarEvent, createReminder } from '@/lib/native';
import { Field, MacDialog, fieldCls, primaryCls, quietCls } from '@/components/mac/MacDialog';

const pad = (n: number) => String(n).padStart(2, '0');
const DURATIONS = [
  { min: 15, label: '15 minutos' }, { min: 30, label: '30 minutos' }, { min: 45, label: '45 minutos' },
  { min: 60, label: '1 hora' }, { min: 90, label: '1 hora e meia' }, { min: 120, label: '2 horas' }, { min: 180, label: '3 horas' },
];

function nextFullHour(): { date: string; time: string } {
  const d = new Date();
  d.setHours(d.getHours() + 1, 0, 0, 0);
  return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:00` };
}

export function CreateOnMacDialog({ kind, title: initialTitle = '', notes: initialNotes = '', onClose, onCreated }: {
  kind: 'reminder' | 'event';
  title?: string;
  notes?: string;
  onClose: () => void;
  onCreated?: () => void;
}) {
  const isEvent = kind === 'event';
  const [title, setTitle] = useState(initialTitle);
  const [notes, setNotes] = useState(initialNotes);
  const [{ date, time }, setWhen] = useState(nextFullHour);
  const [minutes, setMinutes] = useState(60);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = title.trim() && (!isEvent || (date && time));

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!ready || saving) return;
    setSaving(true); setError(null);
    const at = date ? new Date(`${date}T${time || '00:00'}`).getTime() : undefined;
    const text = notes.trim() || undefined;
    try {
      if (isEvent) await createCalendarEvent({ title: title.trim(), start: at!, end: at! + minutes * 60_000, notes: text });
      else await createReminder({ title: title.trim(), due: at, dueHasTime: Boolean(date && time), notes: text });
      useAppStore.getState().addToast(isEvent ? 'Evento criado no Calendário.' : 'Lembrete criado no Lembretes.', 'green');
      onCreated?.();
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  }

  return (
    <MacDialog title={isEvent ? 'Novo evento no Calendário' : 'Novo lembrete'} onClose={onClose}>
      <form onSubmit={save} className="space-y-4">
        <Field label="Título">
          <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder={isEvent ? 'Reunião com o cliente' : 'O que lembrar'} className={fieldCls} />
        </Field>
        <div className="flex flex-wrap gap-3">
          <Field label={isEvent ? 'Dia' : 'Dia (opcional)'}>
            <input type="date" value={date} onChange={(e) => setWhen((w) => ({ ...w, date: e.target.value }))} className={fieldCls} />
          </Field>
          <Field label={isEvent ? 'Início' : 'Hora (opcional)'}>
            <input type="time" value={time} disabled={!date} onChange={(e) => setWhen((w) => ({ ...w, time: e.target.value }))} className={`${fieldCls} disabled:opacity-40`} />
          </Field>
          {isEvent && (
            <Field label="Duração">
              <select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} className={fieldCls}>
                {DURATIONS.map((d) => <option key={d.min} value={d.min}>{d.label}</option>)}
              </select>
            </Field>
          )}
        </div>
        {!isEvent && date && (
          <button type="button" onClick={() => setWhen({ date: '', time: '' })} className="-mt-2 text-[12.5px] font-semibold text-creme-mute hover:text-creme underline underline-offset-2">Sem data</button>
        )}
        <Field label="Notas">
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} className={`${fieldCls} resize-none leading-relaxed`} />
        </Field>
        {error && <p role="alert" className="text-[13px] text-semantic-red">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={quietCls}>Cancelar</button>
          <button type="submit" disabled={!ready || saving} className={primaryCls}>
            {saving && <Loader2 size={14} className="animate-spin" />} Criar
          </button>
        </div>
      </form>
    </MacDialog>
  );
}
