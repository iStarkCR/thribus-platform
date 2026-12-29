/**
 * Modo voz em TEMPO REAL — OpenAI Realtime (gpt-realtime) via WebRTC como camada
 * de voz, Bukowiski (Claude na ponte) como cérebro.
 *
 * - Fala ↔ fala direto com a OpenAI: VAD semântico (eagerness low). A resposta e a
 *   interrupção saem daqui, só depois da transcrição confirmar que houve fala —
 *   ruído/eco não interrompe nem vira pergunta.
 * - Consulta rápida → tool `perguntar_bukowiski`: a fala vira mensagem is_voice (sessão
 *   leve da ponte) e o resultado volta como function_call_output pro modelo resumir em voz.
 * - Trabalho → tool `executar_na_conversa`: a fala vira mensagem normal, na sessão e no
 *   modelo da conversa. Ninguém espera por ela aqui: quem avisa o fim é o dono da chamada.
 * - Transcrições dos dois lados ficam gravadas no chat ('done', não disparam a ponte).
 * - A chamada muda de conversa sem cair (`moveTo`). Cada fala pertence à conversa em que
 *   COMEÇOU, mesmo que a troca aconteça no meio dela.
 *
 * Mesma interface de callbacks/estados do VoiceController (o overlay do painel
 * é o mesmo pros dois motores).
 */

import { createRealtimeSession, OPENAI_REALTIME_CALLS_URL } from '@/services/realtime';
import { dropTranscript, requestFromTranscript, sendMessage, saveVoiceTranscript, waitForReply, type ChatMessage } from '@/services/collaboratorChat';
import type { VoiceState, VoiceTurn } from '@/lib/voiceMode';
import { createNoiseGate } from '@/lib/noiseGate';
import { OTHER_CHAT_TOOL } from '@/lib/otherChat';

const TOOL_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_TOOL_OUTPUT = 6000;
const TRANSCRIPT_WAIT_MS = 6000;

/** Conversa em que a voz está. `sessionId` nulo = ainda não criada (nasce na primeira fala). */
export interface VoicePlace { sessionId: string | null; agentId: string; title: string | null }

export interface RealtimeVoiceOpts {
  userId: string;
  instructions: string | Promise<string>;
  voice?: string;
  /** Conversa em que a voz está agora. */
  place: () => VoicePlace;
  /** Id da conversa do lugar (cria se não houver, com as primeiras palavras de título). */
  ensureSessionId: (place: VoicePlace, firstWords?: string) => Promise<string | null>;
  /** Trabalho que começou na ponte: quem recebe avisa quando terminar (`notify`). */
  onWork?: (msg: ChatMessage, pedido: string, place: VoicePlace) => void;
  /** Pedido que este motor mesmo espera. 'left' = parou de esperar sem a resposta: falta alguém avisar. */
  onAwait?: (messageId: string, state: 'waiting' | 'answered' | 'left') => void;
  /** Ferramentas da chamada (trocar de conversa, responder pergunta, parar tarefa). `quiet` = não falar por cima. */
  onTool?: (name: string, args: Record<string, unknown>) => Promise<{ output: Record<string, unknown>; quiet?: boolean }>;
  onState?: (s: VoiceState) => void;
  onLevel?: (rms: number) => void;
  onPlaybackLevel?: (rms: number) => void;
  onTurns?: (turns: VoiceTurn[]) => void;
  /** Legenda ao vivo: o que o usuário disse / o que o assistente está falando. */
  onCaption?: (c: { role: 'user' | 'assistant'; text: string }) => void;
  onError?: (e: Error) => void;
  /** Sessão terminou sozinha: ele pediu pra encerrar ou a conexão caiu. */
  onEnd?: (why: 'asked' | 'dropped') => void;
}

const tool = (name: string, description: string, properties: Record<string, unknown> = {}, required: string[] = []) =>
  ({ type: 'function', name, description, parameters: { type: 'object', properties, required } });
const PEDIDO = { type: 'string', description: 'O pedido com as palavras dele, em PT-BR, completado só com o que falta da conversa para ser entendido sozinho (nomes, números, o que ele quer).' };

/** Substituem as ferramentas que a edge function `realtime-session` põe no token (as dos apps antigos). */
const TOOLS = [
  tool('perguntar_bukowiski',
    'Consulta rápida ao Bukowiski completo: dado ao vivo de sistemas, clientes, agenda, financeiro, código, ou memória antiga fora do contexto. ' +
    'NÃO use para conversa, opinião, estratégia, explicação ou o que já está no contexto. Não serve para mandar fazer trabalho.',
    { pedido: PEDIDO }, ['pedido']),
  tool('executar_na_conversa',
    'Manda o agente FAZER um trabalho nesta conversa (implementar, corrigir, criar, enviar, publicar, analisar a fundo, continuar a tarefa) ou passa a ele um recado sobre a tarefa que já está rodando. ' +
    'Roda em segundo plano, com o contexto inteiro da conversa; você será avisado quando terminar.',
    { pedido: PEDIDO }, ['pedido']),
  { type: 'function', ...OTHER_CHAT_TOOL },
  tool('trocar_de_conversa',
    'Leva a voz para a conversa que está aberta na tela dele. Use quando ele aceitar (ir=true) ou recusar (ir=false) a sua pergunta sobre a troca, ou quando ele pedir para você ir para lá.',
    { ir: { type: 'boolean' } }, ['ir']),
  tool('responder_pergunta',
    'Entrega ao agente a resposta dele para uma pergunta que está em aberto. Use só depois que ele responder de fato.',
    { pergunta_id: { type: 'string' }, respostas: { type: 'array', items: { type: 'string' }, description: 'Uma resposta por pergunta, na ordem. Se ele escolheu uma opção, use o texto exato dela.' } },
    ['pergunta_id', 'respostas']),
  tool('parar_tarefa', 'Para a tarefa que o agente está executando nesta conversa. Use só quando ele pedir para parar a TAREFA; se ele só interromper a sua fala, não use.'),
  tool('encerrar_voz', 'Encerra a chamada quando ele pede para parar, sair ou desligar a conversa por voz.'),
];

/** Fala com texto exato, com o contexto que o modelo precisa saber junto dela. */
interface Line { note: string; say: string }

type ServerEvent = { type: string; [k: string]: unknown };
type FunctionCallItem = { type: 'function_call'; name: string; call_id: string; arguments: string };

// Resposta do Claude → texto enxuto pro modelo de voz resumir (sem código/blocos da ponte).
function toolOutputText(s: string): string {
  return (s || '')
    .replace(/```[\s\S]*?```/g, ' [bloco omitido] ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\s{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_TOOL_OUTPUT);
}

// Transcrição de ruído/eco: vazia, sem letras latinas (ruído vira chinês/russo no
// transcritor) ou alucinação clássica de legenda.
export function isNoiseTranscript(t: string): boolean {
  const letters = t.replace(/[^\p{Script=Latin}]/gu, '');
  if (letters.length < 2) return true;
  return /amara\.org|legendas? (pela|por)|inscreva-se|transcri[çc][ãa]o (de|por)/i.test(t);
}

type ContextMessage = Pick<ChatMessage, 'role' | 'content'>;
const contextLines = (userName: string, context: ContextMessage[]) => context
  .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content.trim())
  .slice(-16)
  .map((m) => `${m.role === 'user' ? userName : 'Bukowiski'}: ${m.content.replace(/```[\s\S]*?```/g, '[bloco]').replace(/\s+/g, ' ').slice(0, 700)}`);

/** O que o modelo precisa saber ao chegar em outra conversa. */
export function arrivalNote(p: { userName: string; title: string | null; context: ContextMessage[] }): string {
  const lines = contextLines(p.userName, p.context);
  return [
    `[Vocês mudaram de conversa. A partir de agora estão em "${p.title ?? 'conversa nova'}": pedidos novos são sobre ela, não sobre a anterior.]`,
    ...(lines.length ? ['Contexto recente dela:', ...lines] : ['Ela ainda está vazia.']),
  ].join('\n');
}

export function buildRealtimeInstructions(p: { userName: string; title?: string | null; context: ContextMessage[] }): string {
  const lines = contextLines(p.userName, p.context);
  return [
    `Você é o Bukowiski, COO da Thribus Tech, numa LIGAÇÃO de voz com ${p.userName}.`,
    'Fale português do Brasil, natural e falado: frases curtas, sem markdown, sem listas, sem ler URLs ou código.',
    'Tom: confiante, caloroso, direto, como um COO afiado e próximo. Pronúncia: "Bukowiski" = "Bukóviski", "Thribus" = "Tríbus".',
    '',
    'CONVERSE DE VERDADE: responda você mesmo, na hora — opinião, estratégia, brainstorm, explicações, dúvidas, decisões,',
    'conhecimento geral e tudo que já está no contexto abaixo. Reaja ao que ele diz, faça perguntas, construa a conversa junto.',
    '',
    'Use perguntar_bukowiski SÓ quando a resposta depender de dado ao vivo dos sistemas (VPS, banco, clientes, financeiro, agenda,',
    'e-mail, código do repositório) ou de memória de conversas antigas que NÃO está no contexto.',
    'Use executar_na_conversa quando ele mandar FAZER algo (criar, corrigir, enviar, alterar, publicar) ou der uma instrução sobre',
    'o trabalho em andamento. O agente trabalha em segundo plano: siga conversando e não diga que terminou antes do aviso.',
    'Se o assunto for de OUTRA conversa do painel (andamento ou instrução nova para lá), use outra_conversa e diga o nome dela.',
    'Em todos os casos, avise em uma frase natural e específica ao pedido — nunca uma frase genérica repetida. NUNCA invente dados, números ou status.',
    'Quando um resultado chegar, conte em 2 a 4 frases o essencial, como numa conversa, e ofereça detalhar. Erro ou timeout: diga com honestidade.',
    'A chamada acompanha ele entre as conversas do painel. Aviso sobre outra conversa: comece dizendo de qual conversa é.',
    'Se ele pedir para parar, sair ou encerrar a conversa por voz, chame encerrar_voz.',
    'ÁUDIO RUIM: se a fala vier cortada, sem sentido ou fora do contexto, NÃO chute — diga que não entendeu e peça para repetir.',
    'Nunca passe adiante um pedido que você não entendeu com clareza.',
    ...(lines.length ? ['', `Contexto recente da conversa no chat${p.title ? ` ("${p.title}")` : ''}:`, ...lines] : []),
  ].join('\n');
}

export class RealtimeVoice {
  private o: RealtimeVoiceOpts;
  private cancelled = false;
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private mic: MediaStream | null = null;
  private sendStream: MediaStream | null = null;
  private audioEl: HTMLAudioElement | null = null;
  private audioCtx: AudioContext | null = null;
  private micAnalyser: AnalyserNode | null = null;
  private outAnalyser: AnalyserNode | null = null;
  private rafId = 0;
  private disconnectTimer: ReturnType<typeof setTimeout> | null = null;

  private userSpeaking = false;
  private playing = false;
  private responseActive = false;
  private responsePending = false;
  private spoke = false; // a resposta em curso já falou algo
  private awaitingTranscript: ReturnType<typeof setTimeout> | null = null;
  private line: Line | null = null; // fala pronta esperando uma brecha (a mais nova vale)
  private speakingLine: Line | null = null;
  private turnPlaces = new Map<string, VoicePlace>(); // item de áudio → conversa em que a fala começou
  private pendingPlace: VoicePlace | null = null;
  private replyPlace: VoicePlace | null = null;
  /** Última fala dele, até a resposta dela terminar: se virar pedido, é esta linha que vira. */
  private lastSpoken: { place: VoicePlace; row: Promise<ChatMessage | null>; answering?: boolean } | null = null;
  private endRequested = false;
  private markReady: () => void = () => {};
  private ready = new Promise<void>((resolve) => { this.markReady = resolve; });
  private handledCalls = new Set<string>();
  private abort = new AbortController();
  private turns: VoiceTurn[] = [];
  private state: VoiceState = 'idle';
  private captionResp = '';
  private captionText = '';

  constructor(opts: RealtimeVoiceOpts) { this.o = opts; }

  async start(): Promise<void> {
    this.cancelled = false;
    try {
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
      const src = this.audioCtx.createMediaStreamSource(this.mic);
      // Ruído de fundo constante é cortado antes de ir pra OpenAI; sem worklet, vai o mic cru.
      try {
        const gate = await createNoiseGate(this.audioCtx);
        const dest = this.audioCtx.createMediaStreamDestination();
        src.connect(gate);
        gate.connect(dest);
        gate.connect(this.micAnalyser);
        this.sendStream = dest.stream;
      } catch {
        src.connect(this.micAnalyser);
        this.sendStream = this.mic;
      }
      if (this.cancelled) return this._teardown();

      // Criado no gesto do clique (autoplay); o stream remoto entra no ontrack.
      this.audioEl = new Audio();
      this.audioEl.autoplay = true;

      const session = await createRealtimeSession({ voice: this.o.voice ?? 'ash', instructions: await this.o.instructions, clientTurns: true });
      if (this.cancelled) return this._teardown();

      const pc = new RTCPeerConnection();
      this.pc = pc;
      pc.ontrack = (e) => {
        const remote = e.streams[0];
        if (this.audioEl) { this.audioEl.srcObject = remote; void this.audioEl.play().catch(() => {}); }
        if (this.audioCtx && remote) {
          this.outAnalyser = this.audioCtx.createAnalyser();
          this.outAnalyser.fftSize = 256;
          this.outAnalyser.smoothingTimeConstant = 0.6;
          this.audioCtx.createMediaStreamSource(remote).connect(this.outAnalyser); // só mede; quem toca é o <audio>
        }
      };
      pc.onconnectionstatechange = () => {
        const st = pc.connectionState;
        if (st === 'connected' && this.disconnectTimer) { clearTimeout(this.disconnectTimer); this.disconnectTimer = null; }
        if (st === 'failed' || st === 'closed') this._fail(new Error(`Conexão de voz ${st === 'failed' ? 'falhou' : 'fechada'}.`));
        // 'disconnected' costuma se recuperar sozinho — só derruba se persistir.
        if (st === 'disconnected' && !this.disconnectTimer) {
          this.disconnectTimer = setTimeout(() => {
            this.disconnectTimer = null;
            if (pc.connectionState === 'disconnected') this._fail(new Error('Conexão de voz caiu.'));
          }, 6000);
        }
      };

      const dc = pc.createDataChannel('oai-events');
      this.dc = dc;
      dc.onopen = () => {
        this._send({ type: 'session.update', session: { type: 'realtime', tools: TOOLS } });
        this.markReady();
        this._flushResponse();
      };
      dc.onmessage = (ev) => {
        try { this._onEvent(JSON.parse(ev.data) as ServerEvent); } catch { /* evento malformado */ }
      };
      const out = this.sendStream ?? this.mic;
      out.getAudioTracks().forEach((t) => pc.addTrack(t, out));

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const r = await fetch(`${OPENAI_REALTIME_CALLS_URL}?model=${encodeURIComponent(session.model)}`, {
        method: 'POST',
        body: offer.sdp,
        headers: { Authorization: `Bearer ${session.value}`, 'Content-Type': 'application/sdp' },
      });
      if (!r.ok) throw new Error(`Realtime SDP ${r.status}: ${(await r.text().catch(() => '')).slice(0, 160)}`);
      const answer = await r.text();
      if (this.cancelled) return this._teardown();
      await pc.setRemoteDescription({ type: 'answer', sdp: answer });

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
    this.mic?.getAudioTracks().forEach((t) => { t.enabled = !b; });
  }

  /**
   * Tarefa disparada pelo painel (ex.: briefing do dia): anuncia em voz, roda no
   * Claude por trás como mensagem NORMAL (resposta estruturada no chat) e, quando
   * chega, fala o essencial. `onSent` recebe a conversa onde a tarefa foi gravada.
   */
  async runTask(t: { label: string; pedido: string; announce: string; speak: string; onSent?: (sid: string) => void }): Promise<void> {
    await this._channelOpen();
    if (this.cancelled) return;
    if (!this.responseActive) this._send({ type: 'response.create', response: { instructions: t.announce } });

    const turn: VoiceTurn = { id: `task-${Date.now()}`, text: t.label, status: 'processing' };
    this.turns = [...this.turns, turn].slice(-12);
    this._emitTurns();
    this._refreshState();

    let note: string;
    const place = this.o.place();
    try {
      const sid = await this.o.ensureSessionId(place);
      if (!sid) throw new Error('sem conversa ativa');
      const sent = await sendMessage(sid, place.agentId, this.o.userId, t.pedido);
      t.onSent?.(sid);
      const res = await this._reply(sent);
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
    void this.notify(note, place);
  }

  /** Conta algo a ele assim que houver uma brecha. `place` = conversa de que se trata. */
  async notify(note: string, place: VoicePlace): Promise<void> {
    await this._channelOpen();
    this._note(note);
    this._respond(place);
    this._refreshState();
  }

  /** Diz uma frase exata (chegada, pergunta de troca). A mais nova substitui a que ainda não saiu. */
  say(text: string, note: string): void {
    this.line = { say: text, note };
    this._flushResponse();
  }

  /** A frase ainda não dita perdeu o sentido (ele voltou pra conversa em que a voz está). */
  dropLine(): void { this.line = null; }

  /** O que ele disse por texto (comando junto da palavra de ativação). */
  async hear(text: string): Promise<void> {
    await this._channelOpen();
    if (this.cancelled) return;
    this._send({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } });
    this._heard(text, this.o.place());
  }

  private _note(text: string): void {
    this._send({ type: 'conversation.item.create', item: { type: 'message', role: 'system', content: [{ type: 'input_text', text }] } });
  }

  private async _reply(sent: ChatMessage) {
    this.o.onAwait?.(sent.id, 'waiting');
    const res = await waitForReply(sent, { timeoutMs: TOOL_TIMEOUT_MS, intervalMs: 700, signal: this.abort.signal });
    this.o.onAwait?.(sent.id, this.cancelled || res.kind === 'timeout' ? 'left' : 'answered');
    return res;
  }

  private async _channelOpen(): Promise<void> {
    if (this.dc?.readyState !== 'open') await this.ready;
  }

  // Turnos aqui são tarefas já delegadas ao Claude — não há fila editável.
  editTurn(): void { /* noop */ }
  removeTurn(): void { /* noop */ }

  // ─── Eventos do servidor ─────────────────────────────────────────────────────
  private _onEvent(evt: ServerEvent): void {
    if (this.cancelled) return;
    switch (evt.type) {
      case 'input_audio_buffer.speech_started':
        this.userSpeaking = true;
        if (evt.item_id) this.turnPlaces.set(String(evt.item_id), this.o.place());
        break;
      case 'input_audio_buffer.speech_stopped':
        this.userSpeaking = false;
        this._awaitTranscript();
        break;
      case 'output_audio_buffer.started':
        this.playing = true; break;
      case 'output_audio_buffer.stopped':
      case 'output_audio_buffer.cleared':
        this.playing = false;
        if (this.endRequested) { this._end('asked'); return; }
        break;
      case 'response.created':
        this.responseActive = true;
        this.spoke = false;
        if (this.lastSpoken) this.lastSpoken.answering = true;
        if (!this.speakingLine) this.responsePending = false; // a nova resposta já enxerga os outputs de tool enviados
        break;
      case 'response.done':
        this.responseActive = false;
        this.speakingLine = null;
        this._onResponseDone(evt);
        if (this.lastSpoken?.answering) this.lastSpoken = null;
        this._flushResponse();
        break;
      case 'conversation.item.input_audio_transcription.completed': {
        const t = String(evt.transcript ?? '').trim();
        const place = this._turnPlace(evt);
        this._transcriptArrived();
        if (isNoiseTranscript(t)) {
          // Ruído/eco virou "fala": tira do contexto pra o modelo não responder a isso.
          if (evt.item_id) this._send({ type: 'conversation.item.delete', item_id: evt.item_id });
          this._flushResponse();
          break;
        }
        this._heard(t, place);
        break;
      }
      case 'conversation.item.input_audio_transcription.failed':
        this._transcriptArrived();
        this._userTurn(this._turnPlace(evt)); // sem texto pra julgar — o áudio está no contexto, responde
        break;
      case 'response.output_audio_transcript.delta':
      case 'response.audio_transcript.delta': {
        const rid = String(evt.response_id ?? '');
        if (rid !== this.captionResp) { this.captionResp = rid; this.captionText = ''; }
        this.captionText += String(evt.delta ?? '');
        this.o.onCaption?.({ role: 'assistant', text: this.captionText });
        return;
      }
      case 'response.output_audio_transcript.done':
      case 'response.audio_transcript.done':
        this.spoke = true;
        // Frase pronta (chegada, pergunta de troca) é da chamada, não da conversa.
        if (!this.speakingLine) void this._persist('assistant', String(evt.transcript ?? ''), this.replyPlace ?? this.o.place());
        break;
      case 'error': {
        const err = (evt.error ?? {}) as { message?: string; code?: string };
        // Corrida benigna: response.create com outra resposta ativa → tenta no próximo done.
        if (err.code === 'conversation_already_has_active_response') {
          if (this.speakingLine) { this.line ??= this.speakingLine; this.speakingLine = null; } else this.responsePending = true;
          break;
        }
        this.speakingLine = null;
        this.o.onError?.(new Error(`Realtime: ${err.message ?? 'erro'}`));
        break;
      }
      default:
        return;
    }
    this._refreshState();
  }

  private _onResponseDone(evt: ServerEvent): void {
    const output = ((evt.response as { output?: unknown[] } | undefined)?.output ?? []) as Array<{ type?: string }>;
    for (const item of output) {
      if (item.type !== 'function_call') continue;
      const call = item as FunctionCallItem;
      if (this.handledCalls.has(call.call_id)) continue;
      this.handledCalls.add(call.call_id);
      let args: Record<string, unknown> = {};
      try { args = JSON.parse(call.arguments || '{}') as Record<string, unknown>; } catch { /* args inválidos */ }
      if (call.name === 'encerrar_voz') {
        this.endRequested = true;
        this._toolOutput(call.call_id, { ok: true, instrucao: 'Despeça-se em uma frase curta.' });
        setTimeout(() => this._end('asked'), 6000); // caso o áudio de despedida não venha
      } else if (call.name === 'perguntar_bukowiski' || call.name === 'executar_na_conversa') {
        void this._delegate(call.call_id, String(args.pedido ?? ''), call.name === 'executar_na_conversa', this.replyPlace ?? this.o.place());
      } else {
        if (call.name === 'trocar_de_conversa') this._forgetSpoken();
        void this._callTool(call, args);
      }
    }
  }

  private async _callTool(call: FunctionCallItem, args: Record<string, unknown>): Promise<void> {
    const res = await this.o.onTool?.(call.name, args).catch((e: Error) => ({ output: { erro: e.message }, quiet: false }));
    if (this.cancelled) return;
    this._toolOutput(call.call_id, res?.output ?? { erro: `ferramenta desconhecida: ${call.name}` }, res?.quiet);
  }

  private _forgetSpoken(): void {
    const row = this.lastSpoken?.row;
    this.lastSpoken = null;
    void row?.then((r) => (r ? dropTranscript(r.id) : undefined)).catch(() => { /* fica no chat */ });
  }

  /** A fala que gerou o pedido vira o próprio pedido; sem fala pra usar, entra uma mensagem nova. */
  private async _request(place: VoicePlace, pedido: string, isVoice: boolean): Promise<ChatMessage> {
    const spoken = this.lastSpoken?.place === place ? this.lastSpoken : null;
    this.lastSpoken = null;
    const row = await spoken?.row;
    if (row) return requestFromTranscript(row.id, pedido, isVoice);
    const sid = await this.o.ensureSessionId(place);
    if (!sid) throw new Error('sem conversa ativa');
    return sendMessage(sid, place.agentId, this.o.userId, pedido, undefined, isVoice);
  }

  private async _delegate(callId: string, pedido: string, work: boolean, place: VoicePlace): Promise<void> {
    if (!pedido.trim()) { this._toolOutput(callId, { erro: 'pedido vazio' }); return; }
    if (work) {
      const announced = this.spoke;
      try {
        const sent = await this._request(place, pedido, false);
        this.o.onWork?.(sent, pedido, place);
        this._toolOutput(callId, { iniciado: true, instrucao: 'Diga em uma frase curta que começou. Você será avisado quando terminar.' }, announced);
      } catch (e) {
        this._toolOutput(callId, { erro: (e as Error).message });
      }
      return;
    }
    const turn: VoiceTurn = { id: callId, text: pedido, status: 'processing' };
    this.turns = [...this.turns, turn].slice(-12);
    this._emitTurns();
    this._refreshState();
    let output: Record<string, unknown>;
    try {
      const res = await this._reply(await this._request(place, pedido, true));
      if (res.kind === 'done') output = { resposta: toolOutputText(res.content) || '(resposta vazia)' };
      else if (res.kind === 'error') output = { erro: res.error.slice(0, 500) };
      else if (res.kind === 'cancelled') output = { erro: 'tarefa cancelada' };
      else output = { pendente: 'Ainda processando. Você será avisado quando terminar.' };
    } catch (e) {
      output = { erro: (e as Error).message };
    }
    if (this.cancelled) return;
    if (place.sessionId !== this.o.place().sessionId) output.conversa = place.title ?? 'a anterior';
    turn.status = 'done';
    this._emitTurns();
    this._toolOutput(callId, output, false, place);
  }

  private _turnPlace(evt: ServerEvent): VoicePlace {
    const id = String(evt.item_id ?? '');
    const place = this.turnPlaces.get(id) ?? this.o.place();
    this.turnPlaces.delete(id);
    return place;
  }

  // Entre o fim da fala e a transcrição ninguém fala: a resposta sairia sem ver o que ele disse.
  private _awaitTranscript(): void {
    this._transcriptArrived();
    this.awaitingTranscript = setTimeout(() => { this.awaitingTranscript = null; this._flushResponse(); }, TRANSCRIPT_WAIT_MS);
  }

  private _transcriptArrived(): void {
    if (this.awaitingTranscript) clearTimeout(this.awaitingTranscript);
    this.awaitingTranscript = null;
  }

  private _heard(text: string, place: VoicePlace): void {
    this.o.onCaption?.({ role: 'user', text });
    this.lastSpoken = { place, row: this._persist('user', text, place) };
    this._userTurn(place);
  }

  // Turno real do usuário: corta o que o assistente estiver falando e responde
  // (se ele já voltou a falar, _flushResponse espera o próximo turno).
  private _userTurn(place: VoicePlace): void {
    if (this.responseActive) this._send({ type: 'response.cancel' });
    if (this.playing) this._send({ type: 'output_audio_buffer.clear' });
    this.pendingPlace = null;
    this._respond(place);
  }

  private _respond(place: VoicePlace): void {
    this.pendingPlace ??= place;
    this.responsePending = true;
    this._flushResponse();
  }

  private _toolOutput(callId: string, output: Record<string, unknown>, quiet = false, place = this.o.place()): void {
    this._send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: callId, output: JSON.stringify(output) } });
    if (!quiet) this._respond(place);
  }

  // Pede resposta só quando não há outra em curso e o usuário não está falando
  // (aí a resposta sai no fim do turno dele, já vendo o output da tool).
  private _flushResponse(): void {
    if (this.responseActive || this.speakingLine || this.userSpeaking || this.awaitingTranscript) return;
    if (this.responsePending) {
      this.responsePending = false;
      this.replyPlace = this.pendingPlace;
      this.pendingPlace = null;
      this._send({ type: 'response.create' });
      return;
    }
    if (!this.line || this.dc?.readyState !== 'open') return;
    this.speakingLine = this.line;
    this.line = null;
    this.replyPlace = this.o.place();
    this._note(this.speakingLine.note);
    this._send({ type: 'response.create', response: { instructions: `Diga exatamente esta frase, em português do Brasil, e mais nada: "${this.speakingLine.say}"`, tool_choice: 'none' } });
  }

  private _send(evt: Record<string, unknown>): void {
    if (this.dc?.readyState === 'open') this.dc.send(JSON.stringify(evt));
  }

  private async _persist(role: 'user' | 'assistant', text: string, place: VoicePlace): Promise<ChatMessage | null> {
    if (!text.trim()) return null;
    try {
      const sid = await this.o.ensureSessionId(place, text);
      return sid ? (await saveVoiceTranscript(sid, place.agentId, this.o.userId, role, text)) ?? null : null;
    } catch (e) {
      this.o.onError?.(new Error(`Falha ao gravar fala: ${(e as Error).message}`));
      return null;
    }
  }

  // ─── Estado / medidores ──────────────────────────────────────────────────────
  private _refreshState(): void {
    if (this.cancelled) return;
    const toolsRunning = this.turns.some((t) => t.status === 'processing');
    if (this.userSpeaking) this._setState('speaking');
    else if (this.playing) this._setState('playing');
    else if (this.responseActive || toolsRunning) this._setState('processing');
    else this._setState('listening');
  }

  private _setState(s: VoiceState): void {
    if (this.state === s) return;
    this.state = s;
    this.o.onState?.(s);
  }

  private _emitTurns(): void { this.o.onTurns?.(this.turns.map((t) => ({ ...t }))); }

  private _meter(): void {
    const micBuf = new Uint8Array(1024);
    const outBuf = new Uint8Array(256);
    const rms = (a: AnalyserNode, buf: Uint8Array<ArrayBuffer>) => {
      a.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
      return Math.sqrt(sum / buf.length);
    };
    const tick = () => {
      if (this.cancelled) return;
      if (this.micAnalyser) this.o.onLevel?.(this.mic?.getAudioTracks()[0]?.enabled === false ? 0 : rms(this.micAnalyser, micBuf));
      if (this.outAnalyser) this.o.onPlaybackLevel?.(this.playing ? rms(this.outAnalyser, outBuf) : 0);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private _end(why: 'asked' | 'dropped'): void {
    if (this.cancelled) return;
    this.stop();
    this.o.onEnd?.(why);
  }

  private _fail(e: Error): void {
    if (this.cancelled) return;
    console.warn('[voz]', e.message);
    this._end('dropped');
  }

  private _teardown(): void {
    this.abort.abort();
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = 0;
    if (this.disconnectTimer) { clearTimeout(this.disconnectTimer); this.disconnectTimer = null; }
    this._transcriptArrived();
    this.markReady();
    try { this.dc?.close(); } catch { /* noop */ }
    this.dc = null;
    if (this.pc) { this.pc.onconnectionstatechange = null; this.pc.close(); }
    this.pc = null;
    this.mic?.getTracks().forEach((t) => t.stop());
    this.sendStream?.getTracks().forEach((t) => t.stop());
    this.mic = null;
    this.sendStream = null;
    if (this.audioEl) { this.audioEl.pause(); this.audioEl.srcObject = null; }
    this.audioEl = null;
    if (this.audioCtx && this.audioCtx.state !== 'closed') this.audioCtx.close().catch(() => {});
    this.audioCtx = null;
    this.micAnalyser = null;
    this.outAnalyser = null;
    this.turns = [];
    this.o.onTurns?.([]);
    this.state = 'idle';
    this.o.onState?.('idle');
  }
}
