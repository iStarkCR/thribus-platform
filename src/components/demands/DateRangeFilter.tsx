/**
 * Filtro de data do quadro de demandas: atalhos (Hoje, Ontem, Amanhã, semana,
 * mês, todas) + calendário pra escolher um INTERVALO (1º clique = início, 2º =
 * fim). Datas em 'YYYY-MM-DD' no fuso do Brasil, intervalo inclusivo.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, ChevronDown } from 'lucide-react';
import { brParts } from './demandUtils';

export interface DateRange { from: string; to: string }
export type RangeValue = DateRange | null; // null = todas as datas

const WEEK = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

// Aritmética de datas em UTC puro sobre 'YYYY-MM-DD' (sem fuso no meio do caminho).
const toUtc = (ymd: string) => { const [y, m, d] = ymd.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const fromUtc = (t: number) => new Date(t).toISOString().slice(0, 10);
export const addDays = (ymd: string, n: number) => fromUtc(toUtc(ymd) + n * 86_400_000);
const dow = (ymd: string) => new Date(toUtc(ymd)).getUTCDay();
const dm = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;

export function todayBR(): string { return brParts().date; }
export function dayRange(ymd: string): DateRange { return { from: ymd, to: ymd }; }

/** 'YYYY-MM-DD' (Brasil) de um ISO. */
export function ymdOf(iso: string): string { return brParts(new Date(iso)).date; }
export function inRange(ymd: string, r: RangeValue): boolean { return !r || (ymd >= r.from && ymd <= r.to); }

function presets(today: string): { id: string; label: string; range: RangeValue }[] {
  const weekStart = addDays(today, -((dow(today) + 6) % 7)); // segunda
  const monthStart = `${today.slice(0, 8)}01`;
  const [y, m] = today.split('-').map(Number);
  const monthEnd = fromUtc(Date.UTC(y, m, 0));
  return [
    { id: 'today', label: 'Hoje', range: dayRange(today) },
    { id: 'yesterday', label: 'Ontem', range: dayRange(addDays(today, -1)) },
    { id: 'tomorrow', label: 'Amanhã', range: dayRange(addDays(today, 1)) },
    { id: 'week', label: 'Esta semana', range: { from: weekStart, to: addDays(weekStart, 6) } },
    { id: 'next7', label: 'Próximos 7 dias', range: { from: today, to: addDays(today, 6) } },
    { id: 'last7', label: 'Últimos 7 dias', range: { from: addDays(today, -6), to: today } },
    { id: 'month', label: 'Este mês', range: { from: monthStart, to: monthEnd } },
    { id: 'all', label: 'Todas as datas', range: null },
  ];
}

export function rangeLabel(r: RangeValue, today = todayBR()): string {
  if (!r) return 'Todas as datas';
  const p = presets(today).find((x) => x.range && x.range.from === r.from && x.range.to === r.to);
  if (p) return r.from === r.to ? `${p.label} · ${dm(r.from)}` : p.label;
  return r.from === r.to ? dm(r.from) : `${dm(r.from)} – ${dm(r.to)}`;
}

export function DateRangeFilter({ value, onChange }: { value: RangeValue; onChange: (v: RangeValue) => void }) {
  const today = todayBR();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(() => (value?.from ?? today).slice(0, 7)); // 'YYYY-MM'
  const [anchor, setAnchor] = useState<string | null>(null); // 1º clique do intervalo
  const [hover, setHover] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) { setOpen(false); setAnchor(null); } };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); setAnchor(null); } };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const grid = useMemo(() => {
    const first = `${view}-01`;
    const [y, m] = view.split('-').map(Number);
    const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const lead = dow(first);
    const cells: (string | null)[] = Array(lead).fill(null);
    for (let d = 1; d <= days; d++) cells.push(`${view}-${String(d).padStart(2, '0')}`);
    while (cells.length % 7) cells.push(null);
    return cells;
  }, [view]);

  const shiftMonth = (n: number) => {
    const [y, m] = view.split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1 + n, 1));
    setView(fromUtc(t.getTime()).slice(0, 7));
  };

  function pickDay(ymd: string) {
    if (!anchor) { setAnchor(ymd); return; }
    const [from, to] = ymd < anchor ? [ymd, anchor] : [anchor, ymd];
    onChange({ from, to });
    setAnchor(null); setOpen(false);
  }

  // intervalo exibido no calendário: seleção em andamento (anchor→hover) ou o atual
  const shown: DateRange | null = anchor
    ? { from: hover && hover < anchor ? hover : anchor, to: hover && hover > anchor ? hover : anchor }
    : value;
  const [vy, vm] = view.split('-').map(Number);

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => { setOpen((o) => !o); setAnchor(null); setView((value?.from ?? today).slice(0, 7)); }}
        className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12.5px] font-semibold border transition-colors ${value ? 'border-brand/50 bg-brand/10 text-brand-bright' : 'border-default text-creme-mute hover:bg-surface-hover'}`}
        title="Filtrar demandas por data (agendamento/criação)"
      >
        <CalendarDays size={13} /> {rangeLabel(value, today)} <ChevronDown size={12} className="opacity-70" />
      </button>
      {open && (
        <div className="absolute z-50 mt-1.5 left-0 flex rounded-xl border border-default bg-surface-1 shadow-2xl overflow-hidden">
          <div className="w-40 border-r border-default p-1.5 space-y-0.5">
            {presets(today).map((p) => {
              const on = p.range === null ? value === null : !!value && value.from === p.range.from && value.to === p.range.to;
              return (
                <button key={p.id} onClick={() => { onChange(p.range); setOpen(false); setAnchor(null); }} className={`w-full text-left px-2.5 py-1.5 rounded-md text-[12.5px] transition-colors ${on ? 'bg-brand/15 text-brand-bright font-semibold' : 'text-creme-mute hover:bg-surface-hover hover:text-creme'}`}>
                  {p.label}
                </button>
              );
            })}
          </div>
          <div className="p-3 w-[252px]">
            <div className="flex items-center justify-between mb-2">
              <button onClick={() => shiftMonth(-1)} className="w-7 h-7 flex items-center justify-center rounded-md text-creme-faint hover:text-creme hover:bg-surface-hover"><ChevronLeft size={15} /></button>
              <div className="text-[12.5px] font-semibold text-creme capitalize">{MONTHS[vm - 1]} {vy}</div>
              <button onClick={() => shiftMonth(1)} className="w-7 h-7 flex items-center justify-center rounded-md text-creme-faint hover:text-creme hover:bg-surface-hover"><ChevronRight size={15} /></button>
            </div>
            <div className="grid grid-cols-7 gap-y-0.5 text-center">
              {WEEK.map((w, i) => <div key={i} className="text-[10px] font-bold text-creme-faint py-1">{w}</div>)}
              {grid.map((d, i) => {
                if (!d) return <div key={i} />;
                const isEdge = !!shown && (d === shown.from || d === shown.to);
                const inside = !!shown && d > shown.from && d < shown.to;
                return (
                  <button
                    key={i}
                    onClick={() => pickDay(d)}
                    onMouseEnter={() => setHover(d)}
                    className={`h-8 text-[12px] tabular-nums transition-colors ${isEdge ? 'bg-brand text-white font-bold rounded-md' : inside ? 'bg-brand/15 text-creme' : 'text-creme-dim hover:bg-surface-hover rounded-md'} ${d === today && !isEdge ? 'ring-1 ring-brand/60 rounded-md' : ''}`}
                  >
                    {Number(d.slice(8, 10))}
                  </button>
                );
              })}
            </div>
            <div className="text-[11px] text-creme-faint mt-2 min-h-[16px]">
              {anchor ? `De ${dm(anchor)} até… (clique no fim)` : 'Clique no início e no fim do intervalo'}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
