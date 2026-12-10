// Pool de execução dos lotes de personas: concorrência limitada, retry com
// backoff só para falhas transitórias e recuo automático em rate limit (429).

export function chunk<T>(items: T[], size: number): T[][] {
  const n = Math.max(1, Math.floor(size));
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += n) out.push(items.slice(i, i + n));
  return out;
}

interface ErrorLike {
  name?: unknown;
  message?: unknown;
  status?: unknown;
  retryAfterMs?: unknown;
  context?: unknown;
}

const NETWORK_ERROR = /failed to fetch|failed to send|fetch failed|networkerror|network request failed|load failed|timed? ?out|econnreset|econnrefused|socket hang up/i;

// SimulatorHttpError expõe `status`; FunctionsHttpError cru traz a Response em `context`.
function statusOf(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const e = err as ErrorLike;
  if (typeof e.status === 'number') return e.status;
  const ctx = e.context as { status?: unknown } | null | undefined;
  if (ctx && typeof ctx === 'object' && typeof ctx.status === 'number') return ctx.status;
  return null;
}

function retryAfterOf(err: unknown): number | null {
  const ms = (err as ErrorLike | null)?.retryAfterMs;
  return typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? ms : null;
}

export function isRetryable(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as ErrorLike;
  // Fetch/Relay do functions-js = a request nem chegou à função (rede, timeout, relay).
  if (e.name === 'FunctionsFetchError' || e.name === 'FunctionsRelayError') return true;
  const status = statusOf(err);
  if (status !== null) return status === 0 || status === 429 || status >= 500;
  if (e.name === 'AbortError') return false;
  return typeof e.message === 'string' && NETWORK_ERROR.test(e.message);
}

export interface PoolOptions {
  concurrency: number;
  retries: number;
  baseDelayMs?: number;
  signal?: AbortSignal;
  sleep?: (ms: number) => Promise<void>;
  onRateLimit?: (concurrency: number) => void;
}

export interface PoolResult<T, R> {
  results: (R | null)[];
  errors: { index: number; item: T; error: Error }[];
}

const MIN_CONCURRENCY_ON_429 = 2;
const MAX_DELAY_MS = 60_000;

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function canceledError(): Error {
  const e = new Error('cancelado');
  e.name = 'AbortError';
  return e;
}

function toError(e: unknown): Error {
  if (e instanceof Error) return e;
  const msg = (e as ErrorLike | null)?.message;
  return new Error(typeof msg === 'string' ? msg : String(e));
}

/**
 * Roda `worker` sobre `items` com no máximo `concurrency` itens em andamento.
 * `attempt` começa em 0. Um item em backoff segura a vaga até tentar de novo.
 * Cada 429 reduz a concorrência efetiva em 1 (mín. 2) e chama `onRateLimit`
 * com o novo valor. Nunca rejeita: falhas e cancelamentos vêm em `errors`.
 */
export async function runPool<T, R>(
  items: T[],
  worker: (item: T, attempt: number) => Promise<R>,
  opts: PoolOptions,
): Promise<PoolResult<T, R>> {
  const { retries, signal, onRateLimit } = opts;
  const baseDelay = opts.baseDelayMs ?? 1500;
  const sleep = opts.sleep ?? defaultSleep;
  const results: (R | null)[] = items.map(() => null);
  const errors: PoolResult<T, R>['errors'] = [];
  let limit = Math.max(1, Math.floor(opts.concurrency) || 1);
  let next = 0;
  let active = 0;

  const aborted = new Promise<void>((resolve) => {
    if (!signal) return;
    if (signal.aborted) resolve();
    else signal.addEventListener('abort', () => resolve(), { once: true });
  });

  const delayFor = (err: unknown, attempt: number): number => {
    const jitter = Math.random();
    if (statusOf(err) === 429) {
      limit = Math.max(Math.min(limit, MIN_CONCURRENCY_ON_429), limit - 1);
      onRateLimit?.(limit);
      const ra = retryAfterOf(err);
      if (ra !== null) return Math.min(MAX_DELAY_MS, ra) + Math.round(jitter * baseDelay * 0.2);
    }
    const exp = Math.min(MAX_DELAY_MS, baseDelay * 2 ** attempt);
    return Math.round(exp / 2 + (jitter * exp) / 2);
  };

  const runItem = async (index: number): Promise<void> => {
    const item = items[index];
    for (let attempt = 0; ; attempt++) {
      try {
        results[index] = await worker(item, attempt);
        return;
      } catch (e) {
        if (signal?.aborted) {
          errors.push({ index, item, error: canceledError() });
          return;
        }
        if (attempt >= retries || !isRetryable(e)) {
          errors.push({ index, item, error: toError(e) });
          return;
        }
        await Promise.race([sleep(delayFor(e, attempt)), aborted]);
        if (signal?.aborted) {
          errors.push({ index, item, error: canceledError() });
          return;
        }
      }
    }
  };

  await new Promise<void>((resolve) => {
    const pump = () => {
      if (signal?.aborted) {
        for (; next < items.length; next++) errors.push({ index: next, item: items[next], error: canceledError() });
      }
      while (active < limit && next < items.length) {
        const index = next++;
        active++;
        runItem(index)
          .catch((e) => { errors.push({ index, item: items[index], error: toError(e) }); })
          .then(() => { active--; pump(); });
      }
      if (active === 0 && next >= items.length) {
        signal?.removeEventListener('abort', pump);
        resolve();
      }
    };
    signal?.addEventListener('abort', pump);
    pump();
  });

  errors.sort((a, b) => a.index - b.index);
  return { results, errors };
}
