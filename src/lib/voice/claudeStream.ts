/**
 * Lógica PURA do motor claude-live (sem DOM, testável):
 * - SseParser: SSE cru (chunks de texto) → eventos { event, data }.
 * - ClaudeStreamAccumulator: eventos de streaming da Messages API → texto
 *   incremental + blocos finais (text / tool_use com o JSON montado aos pedaços).
 * - normalizeHistory: garante a alternância user/assistant que a API exige.
 * - looksLikeEcho / shouldBargeIn: decide se uma transcrição durante a fala do
 *   assistente é o usuário interrompendo ou só o eco da própria voz.
 */

import { isNoiseTranscript } from '@/lib/voice/prompt';

// ─── SSE ─────────────────────────────────────────────────────────────────────
export interface SseEvent { event: string; data: string }

export class SseParser {
  private buf = '';

  /** Alimenta um pedaço do stream; devolve os eventos que fecharam. */
  push(chunk: string): SseEvent[] {
    this.buf += chunk.replace(/\r\n?/g, '\n');
    const out: SseEvent[] = [];
    let idx: number;
    while ((idx = this.buf.indexOf('\n\n')) >= 0) {
      const raw = this.buf.slice(0, idx);
      this.buf = this.buf.slice(idx + 2);
      const ev = parseSseBlock(raw);
      if (ev) out.push(ev);
    }
    return out;
  }

  /** Fim do stream: solta o que sobrou (evento sem a linha em branco final). */
  flush(): SseEvent[] {
    const raw = this.buf;
    this.buf = '';
    const ev = raw.trim() ? parseSseBlock(raw) : null;
    return ev ? [ev] : [];
  }
}

function parseSseBlock(raw: string): SseEvent | null {
  let event = 'message';
  const data: string[] = [];
  for (const line of raw.split('\n')) {
    if (!line || line.startsWith(':')) continue; // comentário/keepalive
    const c = line.indexOf(':');
    const field = c < 0 ? line : line.slice(0, c);
    let value = c < 0 ? '' : line.slice(c + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') event = value;
    else if (field === 'data') data.push(value);
  }
  if (!data.length) return null;
  return { event, data: data.join('\n') };
}

// ─── Stream da Messages API ──────────────────────────────────────────────────
export type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; tool_use_id: string; content: string };

export interface ChatTurn { role: 'user' | 'assistant'; content: string | ContentBlock[] }

export interface ToolUse { id: string; name: string; input: Record<string, unknown> }

type AccBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; json: string; input: Record<string, unknown> };

export class ClaudeStreamAccumulator {
  private blocks: AccBlock[] = [];
  stopReason: string | null = null;
  error: Error | null = null;
  done = false;

  /** Processa um evento SSE; devolve o pedaço de texto novo (se houver). */
  push(ev: SseEvent): { textDelta?: string } {
    let d: Record<string, unknown>;
    try { d = JSON.parse(ev.data) as Record<string, unknown>; } catch { return {}; }
    const type = String(d.type ?? ev.event);
    switch (type) {
      case 'content_block_start': {
        const i = Number(d.index ?? this.blocks.length);
        const cb = (d.content_block ?? {}) as Record<string, unknown>;
        if (cb.type === 'tool_use') {
          this.blocks[i] = { type: 'tool_use', id: String(cb.id ?? ''), name: String(cb.name ?? ''), json: '', input: {} };
        } else if (cb.type === 'text') {
          const text = String(cb.text ?? '');
          this.blocks[i] = { type: 'text', text };
          if (text) return { textDelta: text };
        }
        return {};
      }
      case 'content_block_delta': {
        const i = Number(d.index ?? 0);
        const delta = (d.delta ?? {}) as Record<string, unknown>;
        const b = this.blocks[i];
        if (delta.type === 'text_delta') {
          const t = String(delta.text ?? '');
          if (b?.type === 'text') b.text += t;
          else this.blocks[i] = { type: 'text', text: t };
          return t ? { textDelta: t } : {};
        }
        if (delta.type === 'input_json_delta' && b?.type === 'tool_use') b.json += String(delta.partial_json ?? '');
        return {};
      }
      case 'content_block_stop': {
        const b = this.blocks[Number(d.index ?? 0)];
        if (b?.type === 'tool_use') b.input = parseToolInput(b.json);
        return {};
      }
      case 'message_delta': {
        const delta = (d.delta ?? {}) as Record<string, unknown>;
        if (delta.stop_reason) this.stopReason = String(delta.stop_reason);
        return {};
      }
      case 'message_stop':
        this.done = true;
        return {};
      case 'error': {
        const err = (d.error ?? {}) as { type?: string; message?: string };
        this.error = new Error(`Claude: ${err.message ?? err.type ?? 'erro no stream'}`);
        return {};
      }
      default:
        return {};
    }
  }

  text(): string {
    return this.blocks.filter((b): b is Extract<AccBlock, { type: 'text' }> => b?.type === 'text').map((b) => b.text).join('');
  }

  toolUses(): ToolUse[] {
    return this.blocks
      .filter((b): b is Extract<AccBlock, { type: 'tool_use' }> => b?.type === 'tool_use')
      .map((b) => ({ id: b.id, name: b.name, input: b.input }));
  }

  /** Conteúdo do turno do assistente pro histórico (texto vazio é descartado). */
  content(): ContentBlock[] {
    const out: ContentBlock[] = [];
    for (const b of this.blocks) {
      if (!b) continue;
      if (b.type === 'text') { if (b.text.trim()) out.push({ type: 'text', text: b.text }); }
      else out.push({ type: 'tool_use', id: b.id, name: b.name, input: b.input });
    }
    return out;
  }
}

function parseToolInput(json: string): Record<string, unknown> {
  if (!json.trim()) return {};
  try {
    const v = JSON.parse(json) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

// ─── Histórico ───────────────────────────────────────────────────────────────
const asBlocks = (c: ChatTurn['content']): ContentBlock[] => (typeof c === 'string' ? (c.trim() ? [{ type: 'text', text: c }] : []) : c);

/**
 * Junta mensagens seguidas do mesmo papel (a API exige alternância), descarta
 * vazias, corta pras últimas `max` e garante que começa num `user` sem
 * tool_result órfão (o tool_use dele ficou de fora do corte).
 */
export function normalizeHistory(history: ChatTurn[], max = 40): ChatTurn[] {
  const merged: ChatTurn[] = [];
  for (const m of history) {
    const blocks = asBlocks(m.content);
    if (!blocks.length) continue;
    const last = merged[merged.length - 1];
    if (last && last.role === m.role) {
      const lb = asBlocks(last.content);
      // tool_result precisa vir antes de texto dentro da mensagem do usuário.
      const all = [...lb, ...blocks];
      last.content = m.role === 'user'
        ? [...all.filter((b) => b.type === 'tool_result'), ...all.filter((b) => b.type !== 'tool_result')]
        : all;
    } else {
      merged.push({ role: m.role, content: typeof m.content === 'string' ? m.content : [...blocks] });
    }
  }
  let out = merged.slice(-max);
  while (out.length && (out[0].role !== 'user' || asBlocks(out[0].content).some((b) => b.type === 'tool_result'))) out = out.slice(1);
  return out;
}

// ─── Eco × barge-in ──────────────────────────────────────────────────────────
const words = (s: string): string[] =>
  s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);

/**
 * O que o mic "ouviu" é o próprio assistente falando? (AEC não pega tudo, e a
 * Web Speech não usa o nosso stream com echoCancellation.) Eco = quase todas as
 * palavras ouvidas aparecem no que está sendo falado agora.
 */
export function looksLikeEcho(heard: string, spoken: string): boolean {
  const h = words(heard);
  if (!h.length) return true;
  const s = new Set(words(spoken));
  if (!s.size) return false;
  const hit = h.filter((w) => s.has(w)).length;
  return hit / h.length >= 0.7;
}

/**
 * Transcrição durante a fala do assistente deve interromper? Precisa ser fala
 * de verdade (não ruído, não eco). Parcial exige 2+ palavras (evita cortar por
 * um "é" solto); final basta 1 ("para").
 */
export function shouldBargeIn(text: string, spoken: string, final: boolean): boolean {
  const t = text.trim();
  if (!t || isNoiseTranscript(t)) return false;
  if (looksLikeEcho(t, spoken)) return false;
  return words(t).length >= (final ? 1 : 2);
}
