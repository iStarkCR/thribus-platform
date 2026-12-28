/** Quem está na conversa além do dono. Usado no chat principal e no painel ao lado. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAppStore } from '@/hooks/useAppStore';
import { addGuests, listGuests, removeGuest } from '@/services/chatRoom';

const fail = (what: string, e: unknown) => useAppStore.getState().addToast(`${what}: ${(e as Error).message}`, 'red');

export function useRoom(sessionId: string | null) {
  const [room, setRoom] = useState<{ sessionId: string | null; ids: string[] }>({ sessionId: null, ids: [] });
  const current = useRef(sessionId);
  current.current = sessionId;

  const refresh = useCallback(async () => {
    if (!sessionId) return;
    const ids = await listGuests(sessionId);
    if (current.current === sessionId) setRoom({ sessionId, ids });
  }, [sessionId]);
  useEffect(() => { refresh().catch(() => { /* sem a lista, segue só com o dono */ }); }, [refresh]);

  /** Lança se não gravar: quem envia a mensagem precisa saber. */
  const join = useCallback(async (id: string, agentIds: string[]) => {
    if (!agentIds.length) return;
    await addGuests(id, agentIds);
    setRoom((r) => ({ sessionId: id, ids: [...new Set([...(r.sessionId === id ? r.ids : []), ...agentIds])] }));
  }, []);
  const invite = useCallback((agentId: string) => {
    if (sessionId) join(sessionId, [agentId]).catch((e) => fail('Não consegui chamar', e));
  }, [sessionId, join]);
  const dismiss = useCallback((agentId: string) => {
    if (!sessionId) return;
    removeGuest(sessionId, agentId)
      .then(() => setRoom((r) => ({ ...r, ids: r.ids.filter((x) => x !== agentId) })))
      .catch((e) => fail('Não consegui tirar da conversa', e));
  }, [sessionId]);

  return { guestIds: room.sessionId === sessionId ? room.ids : NONE, join, invite, dismiss };
}
const NONE: string[] = [];
