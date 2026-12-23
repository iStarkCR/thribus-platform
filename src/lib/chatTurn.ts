import type { ChatMessage } from '@/services/collaboratorChat';

type TurnMessage = Pick<ChatMessage, 'id' | 'role' | 'status' | 'meta' | 'startedAt'>;

const isOpen = (m: TurnMessage) => m.role === 'user' && (m.status === 'pending' || m.status === 'processing');

/** Fora da conta de turnos: retorno de demanda e mensagem lida no meio de outra tarefa. */
export const isTurnMessage = (m: TurnMessage) => m.meta?.type !== 'demand_callback' && !m.meta?.steered_into;

/** Pedido que está RODANDO; se nenhum começou, o último da fila. É ele que o Parar cancela. */
export function runningRequest<T extends TurnMessage>(messages: T[]): T | null {
  const open = messages.filter(isOpen);
  return open.find((m) => m.startedAt) ?? open[open.length - 1] ?? null;
}

/** Pedido aberto que ainda não tem resposta aparecendo (é o que o "pensando" acompanha). */
export function waitingRequest<T extends TurnMessage>(messages: T[]): T | null {
  const turns = messages.filter(isTurnMessage);
  for (let i = turns.length - 1; i >= 0; i--) {
    const m = turns[i];
    if (m.role === 'assistant' && m.status === 'processing') return null;
    if (m.role !== 'user') continue;
    if (!isOpen(m)) return null; // pedido fechado = turno acabou
    // Na fila atrás de outro que roda sem texto ainda: acompanha o que está rodando.
    const running = runningRequest(turns);
    const streaming = turns.some((x) => x.role === 'assistant' && x.status === 'processing');
    return running && !streaming ? running : m;
  }
  return null;
}
