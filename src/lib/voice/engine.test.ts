import { describe, it, expect, vi } from 'vitest';
import { createVoiceEngine, fallbackChain, nextEngine, withTimeout, type VoiceEngine, type VoiceEngineId } from './engine';

function fake(id: VoiceEngineId, fail?: string): VoiceEngine & { started: boolean; stopped: boolean } {
  const e = {
    id, started: false, stopped: false,
    async start() { if (fail) throw new Error(fail); e.started = true; },
    stop() { e.stopped = true; },
    setMuted() {},
  };
  return e;
}

describe('cadeia de motores', () => {
  it('realtime → claude-live → classic', () => {
    expect(fallbackChain('openai-realtime')).toEqual(['openai-realtime', 'claude-live', 'classic']);
    expect(fallbackChain('claude-live')).toEqual(['claude-live', 'classic']);
    expect(fallbackChain('classic')).toEqual(['classic']);
    expect(nextEngine('openai-realtime')).toBe('claude-live');
    expect(nextEngine('classic')).toBeNull();
  });
});

describe('createVoiceEngine', () => {
  it('sobe o preferido quando ele inicia', async () => {
    const onFallback = vi.fn();
    const e = await createVoiceEngine({ preferred: 'openai-realtime', build: (id) => fake(id), onFallback });
    expect(e?.id).toBe('openai-realtime');
    expect(onFallback).not.toHaveBeenCalled();
  });

  it('realtime falha (sessão/SDP) → claude-live; claude-live falha → clássico', async () => {
    const built: ReturnType<typeof fake>[] = [];
    const onFallback = vi.fn();
    const e = await createVoiceEngine({
      preferred: 'openai-realtime',
      build: (id) => { const f = fake(id, id === 'classic' ? undefined : `${id} caiu`); built.push(f); return f; },
      onFallback,
    });
    expect(e?.id).toBe('classic');
    expect(onFallback.mock.calls.map((c) => [c[0], c[1], (c[2] as Error).message])).toEqual([
      ['openai-realtime', 'claude-live', 'openai-realtime caiu'],
      ['claude-live', 'classic', 'claude-live caiu'],
    ]);
    expect(built.slice(0, 2).every((f) => f.stopped)).toBe(true); // quem falhou é limpo
  });

  it('build null pula o motor (indisponível aqui)', async () => {
    const e = await createVoiceEngine({ preferred: 'openai-realtime', build: (id) => (id === 'openai-realtime' ? null : fake(id)) });
    expect(e?.id).toBe('claude-live');
  });

  it('cancelado durante a conexão: para o motor e devolve null', async () => {
    let cancelled = false;
    const f = fake('openai-realtime');
    const e = await createVoiceEngine({ preferred: 'openai-realtime', build: () => f, onAttempt: () => { cancelled = true; }, isCancelled: () => cancelled });
    expect(e).toBeNull();
    expect(f.stopped).toBe(true);
  });

  it('todos falham → propaga o último erro', async () => {
    await expect(createVoiceEngine({ preferred: 'claude-live', build: (id) => fake(id, `${id} off`) })).rejects.toThrow('classic off');
  });
});

describe('withTimeout', () => {
  it('rejeita quando estoura o prazo', async () => {
    vi.useFakeTimers();
    const p = withTimeout(new Promise(() => {}), 5000, 'Realtime SDP: tempo esgotado');
    vi.advanceTimersByTime(5000);
    await expect(p).rejects.toThrow('tempo esgotado');
    vi.useRealTimers();
  });
});
