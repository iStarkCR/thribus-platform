/** Regras da chamada de voz entre conversas: preferências, falas prontas e o que merece aviso. */
import type { AskedQuestion } from '@/services/chatInteraction';

const FOLLOW_KEY = 'thribus.voiceFollow';
const ARRIVALS_KEY = 'thribus.voiceArrivals';

export const DEFAULT_ARRIVALS = [
  'Tô aqui.',
  'Já tô pronto aqui.',
  'Bukowiski na área.',
  'Cheguei. Pode falar.',
  'Pronto, tô nessa conversa.',
];

export type FollowMode = 'ask' | 'auto';

const read = (key: string): string | null => {
  try { return localStorage.getItem(key); } catch { return null; }
};
const write = (key: string, value: string) => {
  try { localStorage.setItem(key, value); } catch { /* quota/privado */ }
};

export const followMode = {
  get: (): FollowMode => (read(FOLLOW_KEY) === 'auto' ? 'auto' : 'ask'),
  set: (mode: FollowMode) => write(FOLLOW_KEY, mode),
};

export const parseArrivals = (text: string): string[] => text.split('\n').map((l) => l.trim()).filter(Boolean);

export const arrivals = {
  get(): string[] {
    const list = parseArrivals(read(ARRIVALS_KEY) ?? '');
    return list.length ? list : DEFAULT_ARRIVALS;
  },
  set: (list: string[]) => write(ARRIVALS_KEY, list.join('\n')),
};

let lastArrival = '';
/** Sorteia uma fala sem repetir a anterior. */
export function pickArrival(list = arrivals.get(), random = Math.random): string {
  const fresh = list.filter((l) => l !== lastArrival);
  const pool = fresh.length ? fresh : list;
  lastArrival = pool[Math.floor(random() * pool.length)];
  return lastArrival;
}

const named = (title: string | null) => (title ? `, a "${title}"` : '');
export const followQuestion = (title: string | null) => `Vi que você está em outra conversa${named(title)}. Quer que eu vá para lá?`;

/** "Sim" e "não" ditos no motor clássico, que não tem modelo pra interpretar. Frase longa é pedido, não resposta. */
export function yesOrNo(text: string): boolean | null {
  const t = text.toLowerCase().normalize('NFD').replace(/[^a-z\s]/g, '').trim();
  if (t.split(/\s+/).length > 4) return null;
  if (/^(nao|fica|deixa|depois|continua|negativo)\b/.test(t)) return false;
  if (/^(sim|pode|vem|vai|bora|claro|isso|quero|ok|beleza|por favor|uhum|aham)\b/.test(t)) return true;
  return null;
}

const QUICK_REPLY_MS = 30_000;

/** Resposta rápida na conversa que está na tela não vira aviso: ele já está vendo. */
export function worthTelling(row: { sessionId: string | null; durationMs: number | null }, seeing: string | null, own: boolean): boolean {
  if (!row.sessionId) return false;
  return own || row.sessionId !== seeing || (row.durationMs ?? 0) >= QUICK_REPLY_MS;
}

export const where = (title: string | null, here: boolean) => (here ? 'nesta conversa' : `na conversa "${title ?? 'sem título'}"`);

export const askedAloud = (questions: AskedQuestion[]) =>
  questions.map((q) => `${q.question}${q.options.length ? ` Opções: ${q.options.map((o) => o.label).join('; ')}.` : ''}`).join(' ');
