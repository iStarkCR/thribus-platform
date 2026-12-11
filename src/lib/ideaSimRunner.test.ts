import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chunk, isRetryable, runPool } from '@/lib/ideaSimRunner';

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

async function ticks(n: number) {
  for (let i = 0; i < n; i++) await Promise.resolve();
}

function httpError(status: number, retryAfterMs: number | null = null) {
  return Object.assign(new Error(`http ${status}`), { status, retryAfterMs });
}

describe('chunk', () => {
  it('divide em lotes do tamanho pedido, último menor', () => {
    expect(chunk(range(23), 10).map((c) => c.length)).toEqual([10, 10, 3]);
    expect(chunk(range(23), 10)[2]).toEqual([20, 21, 22]);
  });

  it('lista vazia → nenhum lote; tamanho inválido vira 1', () => {
    expect(chunk([], 10)).toEqual([]);
    expect(chunk([1, 2], 0)).toEqual([[1], [2]]);
  });
});

describe('isRetryable', () => {
  it('429 e 5xx são transitórios', () => {
    expect(isRetryable(httpError(429))).toBe(true);
    expect(isRetryable(httpError(500))).toBe(true);
    expect(isRetryable(httpError(502))).toBe(true);
    expect(isRetryable(httpError(504))).toBe(true);
    expect(isRetryable(httpError(546))).toBe(true);
  });

  it('4xx de regra de negócio não repetem', () => {
    for (const s of [400, 401, 403, 404, 409, 413, 422]) expect(isRetryable(httpError(s))).toBe(false);
  });

  it('erros de rede e do functions-js repetem', () => {
    expect(isRetryable(new TypeError('Failed to fetch'))).toBe(true);
    expect(isRetryable(new TypeError('Load failed'))).toBe(true);
    expect(isRetryable(Object.assign(new Error('Failed to send a request to the Edge Function'), { name: 'FunctionsFetchError' }))).toBe(true);
    expect(isRetryable(Object.assign(new Error('Relay Error'), { name: 'FunctionsRelayError', context: { status: 200 } }))).toBe(true);
  });

  it('lê o status da Response em context (FunctionsHttpError cru)', () => {
    const e = Object.assign(new Error('Edge Function returned a non-2xx status code'), { name: 'FunctionsHttpError' });
    expect(isRetryable(Object.assign(e, { context: { status: 503 } }))).toBe(true);
    expect(isRetryable(Object.assign(new Error('x'), { context: { status: 409 } }))).toBe(false);
  });

  it('abort e erros genéricos não repetem', () => {
    expect(isRetryable(Object.assign(new Error('aborted'), { name: 'AbortError' }))).toBe(false);
    expect(isRetryable(new Error('simulação não está rodando'))).toBe(false);
    expect(isRetryable(null)).toBe(false);
    expect(isRetryable('boom')).toBe(false);
  });
});

describe('runPool', () => {
  beforeEach(() => { vi.spyOn(Math, 'random').mockReturnValue(0); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('nunca passa da concorrência máxima e devolve resultados na ordem dos itens', async () => {
    let active = 0;
    let peak = 0;
    const worker = async (n: number) => {
      active++;
      peak = Math.max(peak, active);
      await ticks(((n * 7) % 5) + 1);
      active--;
      return `r${n}`;
    };
    const { results, errors } = await runPool(range(25), worker, { concurrency: 4, retries: 0, sleep: async () => {} });
    expect(peak).toBe(4);
    expect(errors).toEqual([]);
    expect(results).toEqual(range(25).map((n) => `r${n}`));
  });

  it('lista vazia resolve na hora', async () => {
    const worker = vi.fn(async () => 1);
    const out = await runPool([], worker, { concurrency: 3, retries: 2 });
    expect(out).toEqual({ results: [], errors: [] });
    expect(worker).not.toHaveBeenCalled();
  });

  it('repete só erros transitórios, com backoff exponencial', async () => {
    const sleep = vi.fn(async (_ms: number) => {});
    const attempts: Record<string, number[]> = { a: [], b: [] };
    const worker = async (item: string, attempt: number) => {
      attempts[item].push(attempt);
      if (item === 'a' && attempt < 2) throw httpError(503);
      if (item === 'b') throw httpError(409);
      return item.toUpperCase();
    };
    const { results, errors } = await runPool(['a', 'b'], worker, { concurrency: 2, retries: 2, baseDelayMs: 100, sleep });
    expect(attempts.a).toEqual([0, 1, 2]);
    expect(attempts.b).toEqual([0]);
    expect(results).toEqual(['A', null]);
    expect(errors).toHaveLength(1);
    expect(errors[0].index).toBe(1);
    expect(errors[0].item).toBe('b');
    expect((errors[0].error as Error & { status: number }).status).toBe(409);
    // jitter zerado: metade do exponencial (100·2^0/2, 100·2^1/2)
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([50, 100]);
  });

  it('desiste depois de `retries` tentativas extras', async () => {
    const worker = vi.fn(async () => { throw httpError(502); });
    const { results, errors } = await runPool([1], worker, { concurrency: 1, retries: 2, sleep: async () => {} });
    expect(worker).toHaveBeenCalledTimes(3);
    expect(results).toEqual([null]);
    expect(errors[0].error.message).toBe('http 502');
  });

  it('converte valores não-Error em Error', async () => {
    const worker = async () => { throw 'falhou'; };
    const { errors } = await runPool([1], worker, { concurrency: 1, retries: 0 });
    expect(errors[0].error).toBeInstanceOf(Error);
    expect(errors[0].error.message).toBe('falhou');
  });

  it('429 usa retryAfterMs, reduz a concorrência (mín. 2) e avisa onRateLimit', async () => {
    const sleep = vi.fn(async (_ms: number) => {});
    const onRateLimit = vi.fn();
    let limited = false;
    // itens em andamento = do 1º start até concluir (inclui quem está em backoff)
    let inFlight = 0;
    let peakOnNewStart = 0;
    const worker = async (n: number, attempt: number) => {
      if (attempt === 0) {
        inFlight++;
        if (limited) peakOnNewStart = Math.max(peakOnNewStart, inFlight);
      }
      await ticks(3);
      if (n < 3 && attempt === 0) {
        limited = true;
        throw httpError(429, 4000);
      }
      inFlight--;
      return n;
    };
    const { results, errors } = await runPool(range(16), worker, { concurrency: 4, retries: 2, sleep, onRateLimit });
    expect(errors).toEqual([]);
    expect(results).toEqual(range(16));
    expect(onRateLimit.mock.calls.map((c) => c[0])).toEqual([3, 2, 2]);
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([4000, 4000, 4000]);
    expect(peakOnNewStart).toBeGreaterThan(0);
    expect(peakOnNewStart).toBeLessThanOrEqual(2);
  });

  it('429 sem retryAfterMs cai no backoff normal', async () => {
    const sleep = vi.fn(async (_ms: number) => {});
    let first = true;
    const worker = async () => {
      if (first) { first = false; throw httpError(429); }
      return 'ok';
    };
    await runPool([1], worker, { concurrency: 3, retries: 1, baseDelayMs: 1000, sleep });
    expect(sleep).toHaveBeenCalledWith(500);
  });

  it('concorrência 1 não sobe para 2 em 429', async () => {
    const onRateLimit = vi.fn();
    let first = true;
    const worker = async () => {
      if (first) { first = false; throw httpError(429, 10); }
      return 1;
    };
    await runPool([1, 2], worker, { concurrency: 1, retries: 1, sleep: async () => {}, onRateLimit });
    expect(onRateLimit).toHaveBeenCalledWith(1);
  });

  it('abort: não agenda novos itens e marca os não iniciados como cancelados', async () => {
    const ctrl = new AbortController();
    const started: number[] = [];
    const worker = async (n: number) => {
      started.push(n);
      if (n === 1) ctrl.abort();
      await ticks(2);
      return n * 10;
    };
    const { results, errors } = await runPool(range(6), worker, { concurrency: 2, retries: 2, signal: ctrl.signal, sleep: async () => {} });
    expect(started).toEqual([0, 1]);
    expect(results).toEqual([0, 10, null, null, null, null]);
    expect(errors.map((e) => e.index)).toEqual([2, 3, 4, 5]);
    expect(errors.every((e) => e.error.message === 'cancelado' && e.error.name === 'AbortError')).toBe(true);
  });

  it('abort durante o backoff encerra sem esperar o sleep', async () => {
    const ctrl = new AbortController();
    const worker = vi.fn(async () => { throw httpError(503); });
    const sleep = vi.fn(() => {
      ctrl.abort();
      return new Promise<void>(() => {});
    });
    const { results, errors } = await runPool([1, 2, 3], worker, { concurrency: 1, retries: 3, signal: ctrl.signal, sleep });
    expect(worker).toHaveBeenCalledTimes(1);
    expect(results).toEqual([null, null, null]);
    expect(errors.map((e) => [e.index, e.error.message])).toEqual([[0, 'cancelado'], [1, 'cancelado'], [2, 'cancelado']]);
  });

  it('falha de item em andamento depois do abort vira cancelado, sem retry', async () => {
    const ctrl = new AbortController();
    const worker = vi.fn(async () => {
      ctrl.abort();
      throw httpError(503);
    });
    const { errors } = await runPool([1], worker, { concurrency: 1, retries: 3, signal: ctrl.signal, sleep: async () => {} });
    expect(worker).toHaveBeenCalledTimes(1);
    expect(errors[0].error.message).toBe('cancelado');
  });

  it('signal já abortado não chama o worker', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const worker = vi.fn(async () => 1);
    const { results, errors } = await runPool([1, 2], worker, { concurrency: 2, retries: 0, signal: ctrl.signal });
    expect(worker).not.toHaveBeenCalled();
    expect(results).toEqual([null, null]);
    expect(errors).toHaveLength(2);
  });
});
