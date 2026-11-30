/**
 * Motor de voz `claude-live`: STT streaming → Claude Haiku em streaming → TTS frase a frase.
 * Não depende da OpenAI (serve de fallback quando o Realtime cai).
 *
 * - STT: Deepgram (nova-3, pt-BR) via stt-token, ou Web Speech do navegador (lib/voice/stt).
 * - LLM: edge voice-claude (SSE da Messages API), com as mesmas tools do realtime:
 *   perguntar_bukowiski delega ao daemon (assíncrono; o resultado volta como
 *   tool_result, ou como nota "[resultado da tarefa …]" se a conversa seguiu antes)
 *   e encerrar_voz fecha a sessão depois da despedida.
 * - TTS: edge tts existente, frase a frase assim que cada uma fecha no stream;
 *   sem áudio do provedor (browser/erro), cai pro speechSynthesis do navegador.
 * - Barge-in: fala válida (não ruído, não eco) durante a resposta aborta o
 *   stream do Claude e para o áudio na hora.
 */

import { sendMessage, saveVoiceTranscript, waitForReply } from '@/services/collaboratorChat';
import { cleanForSpeech, extractSentences, type VoiceState, type VoiceTurn } from '@/lib/voiceMode';
import { isNoiseTranscript, toolOutputText } from '@/lib/voice/prompt';
import { VOICE_TOOL, readPedido } from '@/lib/voice/tools';
import { withTimeout, type VoiceEngine, type VoiceEngineCallbacks, type VoiceTask } from '@/lib/voice/engine';
import {
  ClaudeStreamAccumulator, normalizeHistory, shouldBargeIn,
  type ChatTurn, type ContentBlock, type SseEvent,
} from '@/lib/voice/claudeStream';
import { createStt, type SttHandlers, type SttSession } from '@/lib/voice/stt';

const TOOL_TIMEOUT_MS = 10 * 60 * 1000;
const END_FALLBACK_MS = 8000;
const SILENCE_1S = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';

/** Saída de fala (fila de TTS). Abstraída pra testar a lógica sem DOM. */
export interface SpeechOut {
  enqueue(sentence: string): void;
  /** Para na hora e descarta a fila (barge-in). */
  stop(): void;
  isPlaying(): boolean;
  /** Texto das últimas frases faladas/na fila (pra reconhecer eco). */
  spokenText(): string;
  /** Resolve quando a fila escoar. */
  whenIdle(): Promise<void>;
  dispose(): void;
}

export interface ClaudeLiveDeps {
  llm: (req: { system: string; messages: ChatTurn[] }, signal: AbortSignal) => AsyncIterable<SseEvent>;
  /** Valida que o voice-claude está acessível (chave/permissão). Lança se não. */
  ping: () => Promise<void>;
  /** Sobe o STT (o motor passa os handlers e o stream do mic). */
  createStt: (h: SttHandlers, mic: MediaStream) => Promise<SttSession>;
  tts: (text: string) => Promise<Blob | null>;
  getSttToken: () => Promise<string | null>;
}

export interface ClaudeLiveVoiceOpts extends VoiceEngineCallbacks {
  agentId: string;
  userId: string;
  instructions: string;
  ensureSessionId: () => Promise<string | null>;
  deps: Partial<ClaudeLiveDeps> & Pick<ClaudeLiveDeps, 'llm' | 'ping' | 'tts'>;
  /** Testes: injeta a saída de fala e pula mic/AudioContext. */
  speechOut?: SpeechOut;
}

type ToolBatch = { results: Map<string, ContentBlock | null> };

const PENDING_NOTE = JSON.stringify({ pendente: 'Ainda rodando em segundo plano. O resultado chega depois como [resultado da tarefa].' });

export class ClaudeLiveVoice implements VoiceEngine {
  readonly id = 'claude-live' as const;
  private o: ClaudeLiveVoiceOpts;
  private cancelled = false;

  private mic: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private micAnalyser: AnalyserNode | null = null;
  private rafId = 0;
  private stt: SttSession | null = null;
  private sttRestarts = 0;
  private out: SpeechOut | null;
  private muted = false;

  private history: ChatTurn[] = [];
  private inbox: string[] = [];
  private batch: ToolBatch | null = null;
  private handledCalls = new Set<string>();
  private streaming = false;
  private streamAbort: AbortController | null = null;
  private streamAcc: ClaudeStreamAccumulator | null = null;
  private gen = 0;
  private userSpeaking = false;
  private endRequested = false;
  private endTimer: ReturnType<typeof setTimeout> | null = null;
  private abort = new AbortController();
  private turns: VoiceTurn[] = [];
  private state: VoiceState = 'idle';

  constructor(opts: ClaudeLiveVoiceOpts) {
    this.o = opts;
    this.out = opts.speechOut ?? null;
  }

  async start(): Promise<void> {
    this.cancelled = false;
    try {
      // Valida o cérebro antes de abrir o mic: sem chave/permissão, o painel cai pro clássico.
      await withTimeout(this.o.deps.ping(), 6000, 'voice-claude: tempo esgotado');
      if (this.cancelled) return this._teardown();
      if (this.o.speechOut) { this._setState('listening'); return; } // modo teste

      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microfone indisponível neste navegador.');
      this.mic = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (this.cancelled) return this._teardown();
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.audioCtx = new Ctx();
      if (this.audioCtx.state === 'suspended') await this.audioCtx.resume().catch(() => {});
      this.micAnalyser = this.audioCtx.createAnalyser();
      this.micAnalyser.fftSize = 1024;
      this.micAnalyser.smoothingTimeConstant = 0.6;
      this.audioCtx.createMediaStreamSource(this.mic).connect(this.micAnalyser);
      // Criado no gesto do clique (autoplay).
      this.out = new BrowserSpeechOut(this.o.deps.tts, this.audioCtx, () => this._refreshState(), (l) => this.o.onPlaybackLevel?.(l));

      await this._startStt();
      if (this.cancelled) return this._teardown();
      this._setState('listening');
      this._meter();
    } catch (e) {
      this._teardown();
      throw e;
    }
  }

  stop(): void {
    this.cancelled = true;
    this._teardown();
  }

  setMuted(b: boolean): void {
    this.muted = b;
    this.stt?.setMuted(b);
    this.mic?.getAudioTracks().forEach((t) => { t.enabled = !b; });
    if (b) { this.userSpeaking = false; this._refreshState(); }
  }

  /** Briefing etc.: anuncia, roda no daemon como mensagem normal e fala o resultado. */
  async runTask(t: VoiceTask): Promise<void> {
    if (this.cancelled) return;
    this._enqueueInput(`[instrução do sistema] ${t.announce}`);
    const turn: VoiceTurn = { id: `task-${Date.now()}`, text: t.label, status: 'processing' };
    this.turns = [...this.turns, turn].slice(-12);
    this._emitTurns();
    this._refreshState();
    let note: string;
    try {
      const sid = await this.o.ensureSessionId();
      if (!sid) throw new Error('sem conversa ativa');
      const sent = await sendMessage(sid, this.o.agentId, this.o.userId, t.pedido);
      t.onSent?.(sid);
      const res = await waitForReply(sent, { timeoutMs: TOOL_TIMEOUT_MS, intervalMs: 700, signal: this.abort.signal });
      if (res.kind === 'done') note = `${t.speak}\n\n${toolOutputText(res.content)}`;
      else if (res.kind === 'error') note = `A tarefa "${t.label}" deu erro (${res.error.slice(0, 300)}). Diga isso com honestidade, em uma frase.`;
      else if (res.kind === 'cancelled') note = `A tarefa "${t.label}" foi cancelada. Avise em uma frase.`;
      else note = `"${t.label}" ainda está sendo montado. Diga em uma frase que vai aparecer no chat quando terminar.`;
    } catch (e) {
      note = `Não deu pra rodar "${t.label}" (${(e as Error).message}). Diga isso em uma frase.`;
    }
    if (this.cancelled) return;
    turn.status = 'done';
    this._emitTurns();
    this._enqueueInput(`[instrução do sistema] ${note}`);
  }

  // ─── Entrada (STT) ───────────────────────────────────────────────────────────
  private async _startStt(): Promise<void> {
    const handlers: SttHandlers = {
      onPartial: (t) => this._onPartial(t),
      onFinal: (t) => this._onFinal(t),
      onError: (e) => { void this._onSttError(e); },
    };
    const factory = this.o.deps.createStt
      ?? ((h: SttHandlers, mic: MediaStream) => createStt(h, mic, this.o.deps.getSttToken ?? (async () => null)));
    this.stt = await factory(handlers, this.mic!);
    if (this.muted) this.stt.setMuted(true);
  }

  private async _onSttError(e: Error): Promise<void> {
    if (this.cancelled) return;
    this.stt?.stop();
    this.stt = null;
    if (this.sttRestarts++ >= 3 || !this.mic) { this.o.onError?.(e); return; }
    try { await this._startStt(); } catch (err) { this.o.onError?.(err as Error); }
  }

  // _onPartial/_onFinal são públicos só pros testes (o STT chama via handlers).
  /** Fala parcial: mostra a legenda e, se for o usuário de verdade por cima da resposta, corta. */
  _onPartial(text: string): void {
    if (this.cancelled || this.muted) return;
    const busy = this.streaming || !!this.out?.isPlaying();
    if (busy && !shouldBargeIn(text, this.out?.spokenText() ?? '', false)) return;
    if (!busy && isNoiseTranscript(text)) return;
    this.userSpeaking = true;
    this.o.onCaption?.({ role: 'user', text });
    if (busy) this._interrupt();
    this._refreshState();
  }

  _onFinal(text: string): void {
    if (this.cancelled || this.muted) return;
    const t = text.trim();
    this.userSpeaking = false;
    this.sttRestarts = 0; // STT entregando: quedas anteriores não contam mais pro limite
    const busy = this.streaming || !!this.out?.isPlaying();
    if (isNoiseTranscript(t) || (busy && !shouldBargeIn(t, this.out?.spokenText() ?? '', true))) {
      // Um parcial pode ter cortado o stream (barge-in) sem pump: retoma inbox/tools pendentes.
      this._refreshState();
      this._pump();
      return;
    }
    this.o.onCaption?.({ role: 'user', text: t });
    this._persist('user', t);
    if (busy) this._interrupt();
    this._enqueueInput(t);
  }

  // ─── Conversa ────────────────────────────────────────────────────────────────
  private _enqueueInput(text: string): void {
    if (this.cancelled) return;
    this.inbox.push(text);
    this._pump();
  }

  /** Corta a resposta em curso: aborta o stream do Claude e cala o áudio. */
  private _interrupt(): void {
    if (this.streaming) {
      this.gen++;
      this.streamAbort?.abort();
      this.streamAbort = null;
      this.streaming = false;
      // O que já foi gerado entra no histórico (marcado como cortado) — tool_use incompleto fica de fora.
      const partial = this.streamAcc?.text().trim();
      this.streamAcc = null;
      if (partial) {
        this.history.push({ role: 'assistant', content: `${partial} [interrompido]` });
        this._persist('assistant', partial);
      }
    }
    this.out?.stop();
    this._refreshState();
  }

  /** Inicia o próximo turno quando nada está em streaming. */
  private _pump(): void {
    if (this.cancelled || this.streaming) return;
    if (this.batch && [...this.batch.results.values()].every(Boolean)) {
      this.history.push({ role: 'user', content: [...this.batch.results.values()] as ContentBlock[] });
      this.batch = null;
      void this._runTurn();
      return;
    }
    if (!this.inbox.length) { this._maybeEnd(); return; }
    this._closeBatch();
    const text = this.inbox.join('\n');
    this.inbox = [];
    this.history.push({ role: 'user', content: text });
    void this._runTurn();
  }

  /** Conversa seguiu antes das tools voltarem: responde com "pendente" e o resultado vira nota depois. */
  private _closeBatch(): void {
    if (!this.batch) return;
    const blocks: ContentBlock[] = [];
    for (const [id, r] of this.batch.results) blocks.push(r ?? { type: 'tool_result', tool_use_id: id, content: PENDING_NOTE });
    this.history.push({ role: 'user', content: blocks });
    this.batch = null;
  }

  private async _runTurn(): Promise<void> {
    const myGen = ++this.gen;
    const ac = new AbortController();
    const acc = new ClaudeStreamAccumulator();
    this.streaming = true;
    this.streamAbort = ac;
    this.streamAcc = acc;
    this._refreshState();

    let emitted = 0;
    const speak = (final: boolean) => {
      let txt = acc.text();
      if (!final && (txt.match(/```/g)?.length ?? 0) % 2 === 1) txt = txt.slice(0, txt.lastIndexOf('```'));
      const clean = cleanForSpeech(txt);
      const { sentences, remaining } = extractSentences(final ? `${clean}\n` : clean);
      const all = [...sentences];
      if (final && remaining.trim().length >= 2) all.push(remaining.trim());
      for (let k = emitted; k < all.length; k++) this.out?.enqueue(all[k]);
      emitted = Math.max(emitted, all.length);
    };

    try {
      const stream = this.o.deps.llm({ system: this.o.instructions, messages: normalizeHistory(this.history) }, ac.signal);
      for await (const ev of stream) {
        if (myGen !== this.gen || this.cancelled) return;
        const r = acc.push(ev);
        if (r.textDelta) {
          this.o.onCaption?.({ role: 'assistant', text: acc.text() });
          speak(false);
        }
        if (acc.error) throw acc.error;
      }
    } catch (e) {
      if (myGen !== this.gen || this.cancelled || ac.signal.aborted) return; // barge-in/stop já cuidou
      this.streaming = false;
      this.streamAbort = null;
      this.streamAcc = null;
      this.o.onError?.(e instanceof Error ? e : new Error(String(e)));
      this._refreshState();
      this._pump();
      return;
    }
    if (myGen !== this.gen || this.cancelled) return;
    this.streaming = false;
    this.streamAbort = null;
    this.streamAcc = null;
    speak(true);

    const content = acc.content();
    if (content.length) this.history.push({ role: 'assistant', content });
    const said = acc.text().trim();
    if (said) this._persist('assistant', said);

    const tools = acc.toolUses().filter((t) => !this.handledCalls.has(t.id));
    if (tools.length) {
      const batch: ToolBatch = { results: new Map() };
      for (const t of tools) {
        this.handledCalls.add(t.id);
        if (t.name === VOICE_TOOL.end) {
          this.endRequested = true;
          batch.results.set(t.id, { type: 'tool_result', tool_use_id: t.id, content: JSON.stringify({ ok: true, instrucao: 'Despeça-se em uma frase curta.' }) });
          if (!this.endTimer) this.endTimer = setTimeout(() => this._end(), END_FALLBACK_MS);
        } else if (t.name === VOICE_TOOL.delegate) {
          batch.results.set(t.id, null);
        } else {
          batch.results.set(t.id, { type: 'tool_result', tool_use_id: t.id, content: JSON.stringify({ erro: `ferramenta desconhecida: ${t.name}` }) });
        }
      }
      this.batch = batch;
      for (const t of tools) if (t.name === VOICE_TOOL.delegate) void this._delegate(t.id, readPedido(t.input), batch);
    }
    this._refreshState();
    this._pump();
  }

  private async _delegate(callId: string, pedido: string, batch: ToolBatch): Promise<void> {
    let output: Record<string, unknown>;
    if (!pedido.trim()) output = { erro: 'pedido vazio' };
    else {
      const turn: VoiceTurn = { id: callId, text: pedido, status: 'processing' };
      this.turns = [...this.turns, turn].slice(-12);
      this._emitTurns();
      this._refreshState();
      try {
        const sid = await this.o.ensureSessionId();
        if (!sid) throw new Error('sem conversa ativa');
        const sent = await sendMessage(sid, this.o.agentId, this.o.userId, pedido, undefined, true);
        const res = await waitForReply(sent, { timeoutMs: TOOL_TIMEOUT_MS, intervalMs: 700, signal: this.abort.signal });
        if (res.kind === 'done') output = { resposta: toolOutputText(res.content) || '(resposta vazia)' };
        else if (res.kind === 'error') output = { erro: res.error.slice(0, 500) };
        else if (res.kind === 'cancelled') output = { erro: 'tarefa cancelada' };
        else output = { pendente: 'Ainda processando. O resultado vai aparecer no chat quando terminar.' };
      } catch (e) {
        output = { erro: (e as Error).message };
      }
      if (this.cancelled) return;
      turn.status = 'done';
      this._emitTurns();
    }
    if (this.cancelled) return;
    if (this.batch === batch && batch.results.has(callId) && batch.results.get(callId) === null) {
      batch.results.set(callId, { type: 'tool_result', tool_use_id: callId, content: JSON.stringify(output) });
      this._refreshState();
      this._pump();
    } else {
      // A conversa já seguiu (tool_result "pendente" foi mandado): entra como nota.
      this._enqueueInput(`[resultado da tarefa "${pedido.slice(0, 200)}"] ${JSON.stringify(output)}`);
    }
  }

  private _maybeEnd(): void {
    if (!this.endRequested || this.streaming || this.batch || this.inbox.length) return;
    const out = this.out;
    if (!out) { this._end(); return; }
    void out.whenIdle().then(() => this._end());
  }

  private _persist(role: 'user' | 'assistant', text: string): void {
    if (!text.trim()) return;
    void this.o.ensureSessionId()
      .then((sid) => (sid ? saveVoiceTranscript(sid, this.o.agentId, this.o.userId, role, text) : undefined))
      .catch((e) => this.o.onError?.(new Error(`Falha ao gravar fala: ${(e as Error).message}`)));
  }

  // ─── Estado / medidores ──────────────────────────────────────────────────────
  private _refreshState(): void {
    if (this.cancelled) return;
    const toolsRunning = this.turns.some((t) => t.status === 'processing');
    if (this.userSpeaking) this._setState('speaking');
    else if (this.out?.isPlaying()) this._setState('playing');
    else if (this.streaming || toolsRunning) this._setState('processing');
    else this._setState('listening');
  }

  private _setState(s: VoiceState): void {
    if (this.state === s) return;
    this.state = s;
    this.o.onState?.(s);
  }

  private _emitTurns(): void { this.o.onTurns?.(this.turns.map((t) => ({ ...t }))); }

  private _meter(): void {
    const buf = new Uint8Array(1024);
    const tick = () => {
      if (this.cancelled || !this.micAnalyser) return;
      if (this.muted) this.o.onLevel?.(0);
      else {
        this.micAnalyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
        this.o.onLevel?.(Math.sqrt(sum / buf.length));
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private _end(): void {
    if (this.cancelled) return;
    this.stop();
    this.o.onEnd?.();
  }

  private _teardown(): void {
    this.gen++;
    this.abort.abort();
    this.streamAbort?.abort();
    this.streamAbort = null;
    this.streaming = false;
    if (this.endTimer) { clearTimeout(this.endTimer); this.endTimer = null; }
    if (this.rafId && typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(this.rafId);
    this.rafId = 0;
    this.stt?.stop();
    this.stt = null;
    this.out?.stop();
    this.out?.dispose();
    this.mic?.getTracks().forEach((t) => t.stop());
    this.mic = null;
    if (this.audioCtx && this.audioCtx.state !== 'closed') this.audioCtx.close().catch(() => {});
    this.audioCtx = null;
    this.micAnalyser = null;
    this.turns = [];
    this.o.onTurns?.([]);
    this.state = 'idle';
    this.o.onState?.('idle');
  }
}

/**
 * Fila de TTS no navegador: busca o áudio de cada frase em paralelo e toca em
 * ordem num <audio> persistente (medido por um analyser pra esfera). Sem áudio
 * do provedor → speechSynthesis pt-BR.
 */
class BrowserSpeechOut implements SpeechOut {
  private audio: HTMLAudioElement;
  private analyser: AnalyserNode | null = null;
  private queue: { text: string; blob: Promise<Blob | null> }[] = [];
  private running = false;
  private playing = false;
  private epoch = 0;
  private recent: string[] = [];
  private finishCurrent: (() => void) | null = null;
  private idleWaiters: (() => void)[] = [];
  private raf = 0;

  constructor(
    private tts: (t: string) => Promise<Blob | null>,
    ctx: AudioContext,
    private onChange: () => void,
    private onLevel: (l: number) => void,
  ) {
    this.audio = new Audio();
    try {
      const src = ctx.createMediaElementSource(this.audio);
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.6;
      src.connect(this.analyser);
      this.analyser.connect(ctx.destination);
    } catch { /* sem medidor — o áudio toca igual */ }
    this.audio.src = SILENCE_1S;
    void this.audio.play().catch(() => {});
  }

  enqueue(sentence: string): void {
    this.recent = [...this.recent, sentence].slice(-4);
    this.queue.push({ text: sentence, blob: this.tts(sentence).catch(() => null) });
    if (!this.running) void this._drain();
  }

  stop(): void {
    this.epoch++;
    this.queue = [];
    this.playing = false; // não conta como tocando enquanto o TTS em voo (descartado) resolve
    try { this.audio.pause(); } catch { /* noop */ }
    try { window.speechSynthesis?.cancel(); } catch { /* noop */ }
    this.finishCurrent?.();
  }

  isPlaying(): boolean { return this.playing || this.queue.length > 0; }
  spokenText(): string { return this.recent.join(' '); }

  whenIdle(): Promise<void> {
    if (!this.isPlaying() && !this.running) return Promise.resolve();
    return new Promise((r) => this.idleWaiters.push(r));
  }

  dispose(): void {
    this.stop();
    if (this.raf) cancelAnimationFrame(this.raf);
    this.audio.src = '';
  }

  private async _drain(): Promise<void> {
    this.running = true;
    const ep = this.epoch;
    while (this.queue.length && ep === this.epoch) {
      const item = this.queue[0];
      this.playing = true;
      this.onChange();
      const blob = await item.blob;
      if (ep !== this.epoch) break;
      this.queue.shift();
      if (blob) await this._playBlob(blob);
      else await this._speakBrowser(item.text);
    }
    this.running = false;
    this.playing = false;
    this.onLevel(0);
    this.onChange();
    if (!this.queue.length) { const w = this.idleWaiters; this.idleWaiters = []; w.forEach((f) => f()); }
    else if (ep !== this.epoch) void this._drain(); // fila nova depois de um stop()
  }

  private _playBlob(blob: Blob): Promise<void> {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(blob);
      let done = false;
      const finish = () => { if (done) return; done = true; this.finishCurrent = null; URL.revokeObjectURL(url); resolve(); };
      this.finishCurrent = finish;
      this.audio.src = url;
      this.audio.onended = finish;
      this.audio.onerror = finish;
      this.audio.play().then(() => this._meter(), finish);
    });
  }

  private _speakBrowser(text: string): Promise<void> {
    const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
    if (!synth) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      const finish = () => { if (done) return; done = true; this.finishCurrent = null; resolve(); };
      this.finishCurrent = finish;
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'pt-BR';
      const v = synth.getVoices().find((x) => x.lang?.toLowerCase().startsWith('pt'));
      if (v) u.voice = v;
      u.onend = finish;
      u.onerror = finish;
      synth.speak(u);
    });
  }

  private _meter(): void {
    if (!this.analyser || this.raf) return;
    const buf = new Uint8Array(this.analyser.fftSize);
    const tick = () => {
      if (!this.playing || !this.analyser) { this.raf = 0; this.onLevel(0); return; }
      this.analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
      this.onLevel(Math.sqrt(sum / buf.length));
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }
}
