/** Helpers compartilhados do módulo de Demandas (prioridade, formatação de custo/tempo). */

export interface PriorityLevel { key: 'high' | 'normal' | 'low'; label: string; value: number; color: string; }

export const PRIORITIES: PriorityLevel[] = [
  { key: 'high', label: 'Alta', value: 2, color: '#f59e0b' },
  { key: 'normal', label: 'Normal', value: 0, color: '#64748b' },
  { key: 'low', label: 'Baixa', value: -1, color: '#475569' },
];

/** Prioridade (int, maior = mais urgente) → nível visual. Rotinas (3) caem em "Alta". */
export function priorityMeta(value: number): PriorityLevel {
  if (value >= 2) return PRIORITIES[0];
  if (value <= -1) return PRIORITIES[2];
  return PRIORITIES[1];
}

export function formatCost(usd: number): string {
  if (!usd) return '$0';
  if (usd < 0.01) return '<$0.01';
  return `$${usd.toFixed(2)}`;
}

export function formatDuration(ms: number): string {
  if (!ms) return '—';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}min`;
  const h = Math.floor(m / 60);
  return `${h}h${String(m % 60).padStart(2, '0')}`;
}

export function formatTokens(n: number): string {
  if (!n) return '—';
  if (n >= 1000) return `${(n / 1000).toFixed(n < 10000 ? 1 : 0)}k`;
  return String(n);
}

/** Prazo relativo curto + se está vencido. */
export function dueMeta(dueDate: string | null): { label: string; overdue: boolean } | null {
  if (!dueDate) return null;
  const due = new Date(dueDate).getTime();
  const now = Date.now();
  const diff = due - now;
  const overdue = diff < 0;
  const days = Math.round(Math.abs(diff) / 86_400_000);
  const hrs = Math.round(Math.abs(diff) / 3_600_000);
  const rel = days >= 1 ? `${days}d` : `${hrs}h`;
  return { label: overdue ? `venceu há ${rel}` : `vence em ${rel}`, overdue };
}

/** HH:MM (fuso Brasil) do dueDate salvo, pra pré-popular o input de hora na edição. */
export function dueTimeFromIso(dueDate: string | null): string {
  if (!dueDate) return '';
  return new Date(dueDate).toLocaleTimeString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  });
}

// ─── Data/hora no fuso do Brasil (agendamento) ──────────────────────────────
const TZ = 'America/Sao_Paulo';

/** { date: 'YYYY-MM-DD', time: 'HH:MM' } de um instante, no fuso Brasil. */
export function brParts(d: Date = new Date()): { date: string; time: string } {
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const time = d.toLocaleTimeString('pt-BR', { timeZone: TZ, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' });
  return { date, time };
}

/** 'YYYY-MM-DD' + 'HH:MM' (Brasil, -03:00 fixo — sem horário de verão desde 2019) → ISO.
 *  Data inválida (ex.: ano de 5 dígitos digitado no input) → null, nunca lança. */
export function brIso(date: string, time: string): string | null {
  const d = new Date(`${date}T${time || '00:00'}:00-03:00`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Próximo horário "redondo" (:00/:30) daqui a pelo menos `minAheadMin` minutos. */
export function nextSlot(minAheadMin = 15, now = new Date()): { date: string; time: string } {
  const t = new Date(now.getTime() + minAheadMin * 60_000);
  t.setSeconds(0, 0);
  const m = t.getMinutes();
  t.setMinutes(m === 0 || m === 30 ? m : m < 30 ? 30 : 60);
  return brParts(t);
}

/** "hoje 14:30" · "amanhã 08:00" · "qui 12/12 09:00" */
export function formatStart(iso: string | null, now = new Date()): string {
  if (!iso) return '';
  const d = new Date(iso);
  const { date, time } = brParts(d);
  const today = brParts(now).date;
  const tomorrow = brParts(new Date(now.getTime() + 86_400_000)).date;
  if (date === today) return `hoje ${time}`;
  if (date === tomorrow) return `amanhã ${time}`;
  const wd = d.toLocaleDateString('pt-BR', { timeZone: TZ, weekday: 'short' }).replace('.', '');
  const dm = d.toLocaleDateString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit' });
  return `${wd} ${dm} ${time}`;
}

/** "daqui 25min" · "daqui 3h" · "daqui 2d" (ou "agora"). */
export function formatUntil(iso: string, now = Date.now()): string {
  const diff = new Date(iso).getTime() - now;
  if (diff <= 60_000) return 'agora';
  const min = Math.round(diff / 60_000);
  if (min < 60) return `daqui ${min}min`;
  const h = Math.round(min / 60);
  if (h < 48) return `daqui ${h}h`;
  return `daqui ${Math.round(h / 24)}d`;
}
