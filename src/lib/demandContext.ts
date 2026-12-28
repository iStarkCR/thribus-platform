import { ROOM_TURN } from '@/lib/room';
import type { ChatMessage } from '@/services/collaboratorChat';
import { parseReply, type ReplyRef } from '@/services/collaboratorChat';

const LAST = 8;
const MAX_CHARS = 1500;

/** Pedido + o que estava sendo conversado, pra quem executa a demanda não começar no escuro. */
export function demandDescription(
  text: string,
  { reply = null, messages, agentName, nameOf }: {
    reply?: ReplyRef | null; agentName: string; nameOf?: (agentId: string) => string;
    messages: (Pick<ChatMessage, 'role' | 'status' | 'content'> & Partial<Pick<ChatMessage, 'agentId' | 'meta'>>)[];
  },
): string {
  const recent = messages
    .filter((m) => m.role !== 'system' && m.status === 'done' && m.meta?.type !== ROOM_TURN)
    .slice(-LAST)
    .map((m) => `${m.role === 'user' ? 'Charles' : (m.agentId && nameOf?.(m.agentId)) || agentName}: ${parseReply(m.content).body.replace(/\s+/g, ' ').trim().slice(0, MAX_CHARS)}`);
  return (
    text +
    (reply ? `\n\n[O Charles estava respondendo a: "${reply.text}"]` : '') +
    (recent.length ? `\n\n---\nContexto recente da conversa de onde saiu este pedido:\n${recent.join('\n')}` : '')
  );
}

export const demandTitle = (text: string) => (text.split('\n').find((l) => l.trim())?.trim() ?? text).slice(0, 100);
