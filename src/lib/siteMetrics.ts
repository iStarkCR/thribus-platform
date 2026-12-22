/** Regras puras da tela Sites: período em dias, série do gráfico e rótulos. */
import type { DateRange } from './dateRanges';

const DAY_MS = 24 * 60 * 60 * 1000;
const ROLLING = new Set(['7d', '30d', '3m', '12m']);

export interface DayRange {
  from: string;
  to: string;
}

export interface DailyPoint {
  day: string;
  visits: number;
  leads: number;
}

export interface Bucket extends DailyPoint {
  /** Último dia do grupo (igual a `day` quando cada barra é um dia). */
  end: string;
}

function isoDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const parseDay = (day: string) => new Date(`${day}T12:00:00`);

export function addDays(day: string, n: number): string {
  const d = parseDay(day);
  d.setDate(d.getDate() + n);
  return isoDay(d);
}

/** Quantos dias há de `from` a `to`, contando os dois. */
export function daysBetween(from: string, to: string): number {
  return Math.round((parseDay(to).getTime() - parseDay(from).getTime()) / DAY_MS) + 1;
}

/**
 * Converte o período do filtro em dias inteiros, que é como a contagem é guardada.
 * "Últimos 7 dias" vira hoje + 6 anteriores, e o período de comparação fica do mesmo tamanho.
 */
export function toDayRange(range: DateRange, now = new Date()): DayRange {
  const from = ROLLING.has(range.key) ? new Date(range.from.getTime() + DAY_MS) : range.from;
  const to = range.to ? new Date(range.to.getTime() - 1) : now;
  return { from: isoDay(from), to: isoDay(to) };
}

/** Preenche os dias sem visita e agrupa pra caber em até `max` barras. */
export function buildBuckets(daily: DailyPoint[], range: DayRange, max = 31): Bucket[] {
  if (daily.length === 0) return [];
  // "Todo período" começa em 1970: o gráfico começa no primeiro dia com dado.
  const first = daily[0].day > range.from && range.from < '2020-01-01' ? daily[0].day : range.from;
  const days = daysBetween(first, range.to);
  const step = Math.max(1, Math.ceil(days / max));
  const byDay = new Map(daily.map((d) => [d.day, d]));

  const out: Bucket[] = [];
  for (let i = 0; i < days; i += step) {
    const day = addDays(first, i);
    const bucket: Bucket = { day, end: addDays(first, Math.min(i + step, days) - 1), visits: 0, leads: 0 };
    for (let j = i; j < Math.min(i + step, days); j++) {
      const p = byDay.get(addDays(first, j));
      if (p) {
        bucket.visits += p.visits;
        bucket.leads += p.leads;
      }
    }
    out.push(bucket);
  }
  return out;
}

export function formatDay(day: string): string {
  return `${day.slice(8, 10)}/${day.slice(5, 7)}`;
}

/** Teto "redondo" do eixo, sempre par pra a linha do meio ser um número inteiro. */
export function niceMax(value: number): number {
  if (value <= 4) return 4;
  const pow = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 4, 5, 6, 8, 10].map((m) => m * pow).find((m) => m >= value && m % 2 === 0);
  return step ?? 2 * pow * 10;
}

export function rate(part: number, total: number): string {
  if (total <= 0) return '—';
  return `${((part / total) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
}

/** Variação % contra o período anterior. `null` = sem base pra comparar. */
export function change(current: number, previous: number): number | null {
  return previous > 0 ? ((current - previous) / previous) * 100 : null;
}

const SOURCES: Record<string, string> = {
  google: 'Google',
  instagram: 'Instagram',
  facebook: 'Facebook',
  whatsapp: 'WhatsApp',
  tiktok: 'TikTok',
  youtube: 'YouTube',
  bing: 'Bing',
  direto: 'Acesso direto',
  outros: 'Outros sites',
};

export function sourceLabel(source: string): string {
  const paid = source.endsWith('_ads');
  const base = paid ? source.slice(0, -4) : source;
  const label = SOURCES[base] ?? base;
  return paid ? `${label} (anúncio)` : label;
}
