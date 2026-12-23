import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '@/services/collaboratorChat';
import { isTurnMessage, runningRequest, waitingRequest } from './chatTurn';

type M = Pick<ChatMessage, 'id' | 'role' | 'status' | 'meta' | 'startedAt'>;
const user = (id: string, status: M['status'], extra: Partial<M> = {}): M => ({ id, role: 'user', status, meta: null, startedAt: null, ...extra });
const bot = (id: string, status: M['status'], reply_to: string): M => ({ id, role: 'assistant', status, meta: { reply_to }, startedAt: null });
const running = { startedAt: '2026-12-23T00:00:00Z' };

describe('turno do chat com mensagem no meio', () => {
  it('Parar cancela o que está rodando, não o que espera na fila', () => {
    expect(runningRequest([user('a', 'processing', running), user('b', 'processing')])?.id).toBe('a');
  });

  it('sem nenhum começado, vale o último da fila', () => {
    expect(runningRequest([user('a', 'pending'), user('b', 'pending')])?.id).toBe('b');
    expect(runningRequest([user('a', 'done')])).toBeNull();
  });

  it('mensagem lida no meio não encerra o turno que segue rodando', () => {
    const msgs = [user('a', 'processing', running), user('b', 'done', { meta: { steered_into: 'a' }, ...running })];
    expect(isTurnMessage(msgs[1])).toBe(false);
    expect(waitingRequest(msgs)?.id).toBe('a');
  });

  it('com resposta aparecendo, o indicador some; a da fila volta a ser acompanhada depois', () => {
    expect(waitingRequest([user('a', 'processing', running), bot('r', 'processing', 'a')])).toBeNull();
    expect(waitingRequest([user('a', 'processing', running), bot('r', 'processing', 'a'), user('b', 'processing')])?.id).toBe('b');
    expect(waitingRequest([user('a', 'processing', running), user('b', 'processing')])?.id).toBe('a');
  });

  it('último pedido fechado = ninguém esperando', () => {
    expect(waitingRequest([user('a', 'done'), bot('r', 'done', 'a')])).toBeNull();
  });
});
