/**
 * Interface comum dos motores do modo voz do painel + fábrica com fallback.
 *
 *   openai-realtime → claude-live → classic
 *
 * - openai-realtime: OpenAI Realtime (WebRTC, fala↔fala), Claude via tool.
 * - claude-live: STT streaming (Deepgram ou Web Speech) → Claude Haiku em
 *   streaming (edge voice-claude) → TTS frase a frase. Não depende da OpenAI.
 * - classic: VAD local → transcribe → daemon → TTS (fila half-duplex).
 *
 * O overlay do painel é o mesmo pros três: mesmos estados/callbacks.
 */

import type { VoiceState, VoiceTurn } from '@/lib/voiceMode';

export type VoiceEngineId = 'openai-realtime' | 'claude-live' | 'classic';

export const VOICE_ENGINE_CHAIN: readonly VoiceEngineId[] = ['openai-realtime', 'claude-live', 'classic'];

export const VOICE_ENGINE_LABEL: Record<VoiceEngineId, { full: string; short: string; hint: string }> = {
  'openai-realtime': { full: 'Tempo real', short: 'Real', hint: 'Tempo real (OpenAI Realtime)' },
  'claude-live': { full: 'Claude Live', short: 'Claude', hint: 'Claude Live (STT streaming → Claude Haiku → TTS)' },
  classic: { full: 'Clássico', short: 'Clássico', hint: 'Modo clássico (transcrição + daemon + TTS)' },
};

/** Tarefa disparada pelo painel (ex.: briefing do dia). */
export interface VoiceTask {
  label: string;
  /** Pedido mandado como mensagem NORMAL pro daemon (resposta estruturada no chat). */
  pedido: string;
  /** Instrução pro motor anunciar a tarefa em voz. */
  announce: string;
  /** Instrução pro motor falar o resultado (o conteúdo vai em seguida). */
  speak: string;
  onSent?: (sid: string) => void;
}

/** Callbacks que todos os motores entendem (nomes iguais aos já usados no painel). */
export interface VoiceEngineCallbacks {
  onState?: (s: VoiceState) => void;
  onLevel?: (rms: number) => void;
  onPlaybackLevel?: (rms: number) => void;
  onTurns?: (turns: VoiceTurn[]) => void;
  /** Legenda ao vivo: o que o usuário disse / o que o assistente está falando. */
  onCaption?: (c: { role: 'user' | 'assistant'; text: string }) => void;
  onError?: (e: Error) => void;
  /** Sessão terminou sozinha (pedido de encerrar). */
  onEnd?: () => void;
  /**
   * Conexão do motor caiu no meio da sessão. Se definido, o motor NÃO chama
   * onError/onEnd: quem chamou decide (ex.: reconectar no próximo motor da cadeia).
   */
  onConnectionLost?: (e: Error) => void;
}

export interface VoiceEngine {
  readonly id: VoiceEngineId;
  start(): Promise<void>;
  stop(): void;
  setMuted(b: boolean): void;
  /** Só motores que conseguem anunciar/falar o resultado de uma tarefa em voz. */
  runTask?(t: VoiceTask): Promise<void>;
  /** Fila editável (só o clássico tem). */
  editTurn?(id: string, text: string): void;
  removeTurn?(id: string): void;
}

/** Cadeia de tentativa a partir do motor preferido (o clássico é sempre o último). */
export function fallbackChain(preferred: VoiceEngineId): VoiceEngineId[] {
  const i = VOICE_ENGINE_CHAIN.indexOf(preferred);
  return VOICE_ENGINE_CHAIN.slice(i < 0 ? 0 : i);
}

/** Próximo motor da cadeia depois de `id` (null se já é o último). */
export function nextEngine(id: VoiceEngineId): VoiceEngineId | null {
  const i = VOICE_ENGINE_CHAIN.indexOf(id);
  return i >= 0 && i < VOICE_ENGINE_CHAIN.length - 1 ? VOICE_ENGINE_CHAIN[i + 1] : null;
}

export interface CreateVoiceEngineOpts {
  preferred: VoiceEngineId;
  /** Monta (sem iniciar) o motor `id`. null = indisponível aqui → pula pro próximo. */
  build: (id: VoiceEngineId) => VoiceEngine | null;
  /** Chamado antes de cada start (o painel guarda a ref pra poder fechar durante a conexão). */
  onAttempt?: (engine: VoiceEngine) => void;
  /** Motor `from` falhou ao iniciar; vai tentar `to`. */
  onFallback?: (from: VoiceEngineId, to: VoiceEngineId, err: Error) => void;
  /** Usuário desistiu durante a conexão → para tudo e devolve null. */
  isCancelled?: () => boolean;
}

/**
 * Inicia o motor preferido; se falhar ao iniciar (sessão, SDP, timeout, chave
 * ausente…), tenta o próximo da cadeia. Devolve o motor rodando, ou null se
 * cancelado / nenhum subiu.
 */
export async function createVoiceEngine(o: CreateVoiceEngineOpts): Promise<VoiceEngine | null> {
  const chain = fallbackChain(o.preferred);
  let lastErr: Error | null = null;
  for (let k = 0; k < chain.length; k++) {
    if (o.isCancelled?.()) return null;
    const id = chain[k];
    const engine = o.build(id);
    if (!engine) continue;
    o.onAttempt?.(engine);
    try {
      await engine.start();
      if (o.isCancelled?.()) { engine.stop(); return null; }
      return engine;
    } catch (e) {
      lastErr = e instanceof Error ? e : new Error(String(e));
      try { engine.stop(); } catch { /* noop */ }
      if (o.isCancelled?.()) return null;
      const to = chain.slice(k + 1).find(Boolean);
      if (to) o.onFallback?.(id, to, lastErr);
    }
  }
  if (lastErr) throw lastErr;
  return null;
}

/** Promise com prazo: rejeita com `msg` se não resolver em `ms`. */
export function withTimeout<T>(p: Promise<T>, ms: number, msg: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(msg)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}
