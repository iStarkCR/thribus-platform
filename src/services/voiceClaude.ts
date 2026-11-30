/**
 * Clients das edge functions do motor de voz claude-live:
 * - voice-claude: Claude (Messages API) em streaming SSE, com as tools do modo voz.
 * - stt-token: token temporário da Deepgram (501 quando não configurada).
 *
 * fetch CRU (não supabase.functions.invoke): precisamos ler o corpo em stream.
 */

import { supabase } from '@/lib/supabase';
import { SseParser, type ChatTurn, type SseEvent } from '@/lib/voice/claudeStream';

async function authHeaders(): Promise<Record<string, string>> {
  if (!supabase) throw new Error('Supabase não configurado');
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY ?? '';
  const { data: s } = await supabase.auth.getSession();
  const token = s?.session?.access_token ?? anonKey;
  return { Authorization: `Bearer ${token}`, apikey: anonKey, 'Content-Type': 'application/json' };
}

const fnUrl = (name: string) => `${import.meta.env.VITE_SUPABASE_URL ?? ''}/functions/v1/${name}`;

async function errorText(r: Response): Promise<string> {
  const t = await r.text().catch(() => '');
  try { const j = JSON.parse(t) as { error?: string; detail?: string }; return [j.error, j.detail].filter(Boolean).join(' — ') || t; } catch { return t; }
}

/** Valida acesso + chave da Anthropic sem gastar token. Lança se indisponível. */
export async function pingVoiceClaude(agentId: string, signal?: AbortSignal): Promise<{ model: string }> {
  const r = await fetch(fnUrl('voice-claude'), { method: 'POST', headers: await authHeaders(), body: JSON.stringify({ agentId, ping: true }), signal });
  if (!r.ok) throw new Error(`voice-claude ${r.status}: ${(await errorText(r)).slice(0, 200)}`);
  const j = (await r.json()) as { ok?: boolean; model?: string };
  if (!j.ok) throw new Error('voice-claude: indisponível');
  return { model: j.model ?? '' };
}

/** Um turno do Claude em streaming: devolve os eventos SSE na ordem em que chegam. */
export async function* streamVoiceClaude(
  req: { agentId: string; system: string; messages: ChatTurn[] },
  signal: AbortSignal,
): AsyncGenerator<SseEvent> {
  const r = await fetch(fnUrl('voice-claude'), { method: 'POST', headers: await authHeaders(), body: JSON.stringify(req), signal });
  if (!r.ok || !r.body) throw new Error(`voice-claude ${r.status}: ${(await errorText(r)).slice(0, 200)}`);
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  const parser = new SseParser();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      for (const ev of parser.push(dec.decode(value, { stream: true }))) yield ev;
    }
    for (const ev of parser.flush()) yield ev;
  } finally {
    reader.releaseLock();
  }
}

/** Token temporário da Deepgram; null quando não configurada (cliente usa Web Speech). */
export async function getSttToken(): Promise<string | null> {
  try {
    const r = await fetch(fnUrl('stt-token'), { method: 'POST', headers: await authHeaders(), body: '{}' });
    if (!r.ok) return null;
    const j = (await r.json()) as { token?: string };
    return j.token || null;
  } catch {
    return null;
  }
}
