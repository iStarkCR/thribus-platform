/** Sala: mais de um colaborador na conversa. Aqui só a regra de pra quem vai a mensagem. */
import type { ChatMessage } from '@/services/collaboratorChat';

export interface Person { id: string; name: string }

export const ROOM_TURN = 'room_turn';

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const BEFORE = /(^|[\s([{"'*_,;:])$/;
const AFTER = /^($|[^\p{L}\p{N}_/@.-]|[.-]($|[^\p{L}\p{N}]))/u;

/** Colaboradores citados com @, na ordem em que aparecem. `@todos` = a sala inteira. */
export function mentions(text: string, people: Person[]): { ids: string[]; all: boolean } {
  const src = fold(text);
  const names = [...people].sort((a, b) => b.name.length - a.name.length).map((p) => ({ id: p.id, key: fold(p.name) }));
  const ids: string[] = [];
  let all = false;
  for (let at = src.indexOf('@'); at >= 0; at = src.indexOf('@', at + 1)) {
    if (!BEFORE.test(src.slice(0, at))) continue; // e-mail
    const rest = src.slice(at + 1);
    const is = (key: string) => key !== '' && rest.startsWith(key) && AFTER.test(rest.slice(key.length));
    if (is('todos')) { all = true; continue; }
    const hit = names.find((n) => is(n.key));
    if (hit && !ids.includes(hit.id)) ids.push(hit.id);
  }
  return { ids, all };
}

export interface Addressed {
  /** Quem responde, na ordem. O primeiro recebe a mensagem; os outros falam depois dele. */
  targets: string[];
  /** Citados que ainda não estão na conversa: entram nela. */
  invite: string[];
}

/**
 * Pra quem vai a mensagem: quem foi citado; `@todos`, os convidados e o dono por último, pra
 * fechar; sem citar ninguém, `fallback` (com quem ele estava falando), se ainda estiver na sala.
 */
export function addressed(text: string, { hostId, guestIds, people, fallback }: {
  hostId: string; guestIds: string[]; people: Person[]; fallback?: string | null;
}): Addressed {
  const { ids, all } = mentions(text, people);
  const invite = ids.filter((id) => id !== hostId && !guestIds.includes(id));
  if (all) return { targets: [...guestIds, ...invite, hostId], invite };
  if (ids.length) return { targets: ids, invite };
  return { targets: [fallback && guestIds.includes(fallback) ? fallback : hostId], invite };
}

/** Com quem ele está falando: o último que respondeu e ainda está na sala. */
export function lastSpeaker(messages: Pick<ChatMessage, 'role' | 'agentId' | 'meta'>[], guestIds: string[], hostId: string): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== 'assistant' || m.meta?.type === 'demand_callback') continue;
    return guestIds.includes(m.agentId) ? m.agentId : hostId;
  }
  return hostId;
}
