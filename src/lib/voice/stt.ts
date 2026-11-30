/**
 * STT plugável do motor claude-live — nenhum caminho passa pela OpenAI.
 *
 * 1. Deepgram streaming (WebSocket, nova-3, pt-BR, keyterms) quando a edge
 *    function stt-token devolve um token (DEEPGRAM_API_KEY configurada).
 * 2. Senão, Web Speech API do navegador (pt-BR), no mesmo esquema do
 *    useWakeWordListener (reinicia no onend natural).
 */

export interface SttHandlers {
  /** Texto parcial da fala em curso (acumulado). */
  onPartial: (text: string) => void;
  /** Enunciado fechado. */
  onFinal: (text: string) => void;
  /** Falha que derrubou o STT (o motor decide se recria). */
  onError: (e: Error) => void;
}

export interface SttSession {
  readonly kind: 'deepgram' | 'webspeech';
  stop(): void;
  setMuted(b: boolean): void;
}

export const DEEPGRAM_KEYTERMS = ['Bukowiski', 'Thribus', 'Texnet', 'Talki', 'Cortex'];

export function deepgramUrl(keyterms: string[] = DEEPGRAM_KEYTERMS): string {
  const p = new URLSearchParams({
    model: 'nova-3',
    language: 'pt-BR',
    interim_results: 'true',
    smart_format: 'true',
    punctuate: 'true',
    endpointing: '400',
    utterance_end_ms: '1200',
    vad_events: 'true',
  });
  for (const k of keyterms) p.append('keyterm', k);
  return `wss://api.deepgram.com/v1/listen?${p.toString()}`;
}

/**
 * Monta enunciados a partir das mensagens da Deepgram (pura, testável):
 * `is_final` acumula, `speech_final`/`UtteranceEnd` fecham o enunciado.
 */
export class DeepgramAccumulator {
  private finals: string[] = [];

  /** Devolve { partial } enquanto fala e { final } quando o enunciado fecha. */
  push(msg: unknown): { partial?: string; final?: string } {
    const m = (msg ?? {}) as { type?: string; is_final?: boolean; speech_final?: boolean; channel?: { alternatives?: { transcript?: string }[] } };
    if (m.type === 'UtteranceEnd') return this._close();
    if (m.type !== 'Results') return {};
    const t = (m.channel?.alternatives?.[0]?.transcript ?? '').trim();
    if (m.is_final) {
      if (t) this.finals.push(t);
      if (m.speech_final) return this._close();
      return this.finals.length ? { partial: this.finals.join(' ') } : {};
    }
    const partial = [...this.finals, t].filter(Boolean).join(' ');
    return partial ? { partial } : {};
  }

  private _close(): { final?: string } {
    const text = this.finals.join(' ').trim();
    this.finals = [];
    return text ? { final: text } : {};
  }
}

class DeepgramStt implements SttSession {
  readonly kind = 'deepgram' as const;
  private ws: WebSocket | null = null;
  private rec: MediaRecorder | null = null;
  private keepAlive: ReturnType<typeof setInterval> | null = null;
  private stopped = false;
  private acc = new DeepgramAccumulator();

  constructor(private h: SttHandlers) {}

  async start(stream: MediaStream, token: string): Promise<void> {
    const ws = new WebSocket(deepgramUrl(), ['bearer', token]);
    this.ws = ws;
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Deepgram: tempo esgotado ao conectar')), 5000);
      ws.onopen = () => { clearTimeout(t); resolve(); };
      ws.onerror = () => { clearTimeout(t); reject(new Error('Deepgram: falha ao conectar')); };
    });
    ws.onerror = null;
    ws.onmessage = (ev) => {
      let msg: unknown;
      try { msg = JSON.parse(String(ev.data)); } catch { return; }
      const r = this.acc.push(msg);
      if (r.partial) this.h.onPartial(r.partial);
      if (r.final) this.h.onFinal(r.final);
    };
    ws.onclose = (ev) => {
      if (!this.stopped) this.h.onError(new Error(`Deepgram fechou a conexão (${ev.code})`));
    };
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((m) => MediaRecorder.isTypeSupported?.(m)) ?? '';
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    // Manda TODOS os pedaços, mesmo mudo: o WebM é um stream contínuo (cabeçalho só
    // no 1º chunk) e pular pedaços no meio corrompe o container na Deepgram. Mudo, a
    // trilha do mic está desabilitada (silêncio) e o motor ignora as transcrições.
    rec.ondataavailable = (e) => {
      if (e.data.size > 0 && ws.readyState === WebSocket.OPEN) ws.send(e.data);
    };
    rec.start(250);
    this.rec = rec;
    // Sem áudio por ~10s a Deepgram fecha (ex.: recorder sem dados): KeepAlive é inofensivo.
    this.keepAlive = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'KeepAlive' }));
    }, 5000);
  }

  /** Mudo = trilha do mic desabilitada pelo motor (silêncio no stream); nada a fazer aqui. */
  setMuted(_b: boolean): void { /* noop */ }

  stop(): void {
    this.stopped = true;
    if (this.keepAlive) clearInterval(this.keepAlive);
    this.keepAlive = null;
    try { if (this.rec && this.rec.state !== 'inactive') this.rec.stop(); } catch { /* noop */ }
    this.rec = null;
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'CloseStream' })); } catch { /* noop */ }
      try { ws.close(); } catch { /* noop */ }
    }
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const SR: any = typeof window !== 'undefined' ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition : null;

export function isWebSpeechSupported(): boolean { return Boolean(SR); }

class WebSpeechStt implements SttSession {
  readonly kind = 'webspeech' as const;
  private rec: any = null;
  private muted = false;
  private stopped = false;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private h: SttHandlers) {}

  start(): void {
    if (!SR) throw new Error('Reconhecimento de voz do navegador indisponível.');
    const rec = new SR();
    rec.lang = 'pt-BR';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onresult = (e: any) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        const t = String(r[0]?.transcript ?? '').trim();
        if (!t) continue;
        if (r.isFinal) this.h.onFinal(t);
        else interim += (interim ? ' ' : '') + t;
      }
      if (interim) this.h.onPartial(interim);
    };
    rec.onerror = (e: any) => {
      const err = String(e?.error ?? '');
      if (err === 'not-allowed' || err === 'service-not-allowed') { this.stopped = true; this.h.onError(new Error('Microfone bloqueado pro reconhecimento de voz.')); }
      // no-speech / aborted / network: o onend reinicia.
    };
    rec.onend = () => {
      if (this.stopped || this.muted) return;
      this.restartTimer = setTimeout(() => { try { rec.start(); } catch { /* já rodando */ } }, 150);
    };
    this.rec = rec;
    rec.start();
  }

  setMuted(b: boolean): void {
    if (this.muted === b) return;
    this.muted = b;
    if (b) { try { this.rec?.abort(); } catch { /* noop */ } }
    else if (!this.stopped) { try { this.rec?.start(); } catch { /* já rodando */ } }
  }

  stop(): void {
    this.stopped = true;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    try { this.rec?.abort(); } catch { /* noop */ }
    this.rec = null;
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/**
 * Sobe o melhor STT disponível: Deepgram (se houver token e conectar) → Web Speech.
 * Lança só se nenhum funcionar.
 */
export async function createStt(h: SttHandlers, stream: MediaStream, getToken: () => Promise<string | null>): Promise<SttSession> {
  const token = await getToken().catch(() => null);
  if (token && typeof WebSocket !== 'undefined' && typeof MediaRecorder !== 'undefined') {
    const dg = new DeepgramStt(h);
    try {
      await dg.start(stream, token);
      return dg;
    } catch {
      dg.stop(); // cai pro navegador
    }
  }
  const ws = new WebSpeechStt(h);
  ws.start();
  return ws;
}
