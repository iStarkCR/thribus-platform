import { afterEach, describe, expect, it, vi } from 'vitest';
import { VoiceController } from './voiceMode';

afterEach(() => vi.unstubAllGlobals());

function setup(audioState = 'running') {
  const track = { stop: vi.fn() };
  let grant!: () => void;
  let resume!: () => void;
  const source = vi.fn();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => new Promise((r) => { grant = () => r({ getTracks: () => [track] }); }) } });
  vi.stubGlobal('window', {
    AudioContext: class {
      state = audioState;
      createMediaStreamSource = source;
      resume = () => new Promise<void>((r) => { resume = r; });
      close = async () => { this.state = 'closed'; };
    },
  });
  const onState = vi.fn();
  const onError = vi.fn();
  const voice = new VoiceController({ transcribe: async () => '', tts: async () => null, sendAndAwait: async () => '', onState, onError });
  return { voice, track, source, onState, onError, grant: () => grant(), resume: () => resume() };
}

describe('VoiceController: encerrar antes de o microfone abrir', () => {
  it('solta o microfone liberado depois e não começa a ouvir', async () => {
    const t = setup();
    const started = t.voice.start();
    t.voice.stop();
    t.grant();
    await started;
    expect(t.track.stop).toHaveBeenCalledOnce();
    expect(t.voice.active).toBe(false);
    expect(t.onState).not.toHaveBeenCalledWith('listening');
    expect(t.onError).not.toHaveBeenCalled();
  });

  it('vale também enquanto o áudio acorda', async () => {
    const t = setup('suspended');
    const started = t.voice.start();
    t.grant();
    await new Promise((r) => setTimeout(r));
    t.voice.stop();
    t.resume();
    await started;
    expect(t.track.stop).toHaveBeenCalledOnce();
    expect(t.source).not.toHaveBeenCalled();
    expect(t.onError).not.toHaveBeenCalled();
  });
});

describe('VoiceController: fala e conversa', () => {
  type Internals = { speechMark: unknown; _ingest: (b: Blob, ms: number) => Promise<void> };
  const speak = async (voice: VoiceController, mark: unknown) => {
    (voice as unknown as Internals).speechMark = mark;
    await (voice as unknown as Internals)._ingest(new Blob(), 900);
  };

  it('manda a fala para a conversa em que ela começou, não para a atual', async () => {
    const sendAndAwait = vi.fn(async () => '');
    const voice = new VoiceController({ transcribe: async () => 'muda a cor', tts: async () => null, sendAndAwait, mark: () => 'loja' });
    await speak(voice, 'site');
    expect(sendAndAwait.mock.calls).toEqual([['muda a cor', 'site']]);
  });

  it('fala resolvida por quem chamou não vira pedido', async () => {
    const sendAndAwait = vi.fn(async () => '');
    const voice = new VoiceController({ transcribe: async () => 'sim', tts: async () => null, sendAndAwait, intercept: (t) => t === 'sim' });
    await speak(voice, 'site');
    expect(sendAndAwait).not.toHaveBeenCalled();
  });
});
