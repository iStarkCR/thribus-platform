/** Mensagens de uma conversa, ao vivo. Uma conversa por montagem: troque com `key`. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { listMessages, subscribeChat, type ChatMessage } from '@/services/collaboratorChat';

const BURST_MS = 350; // cada pedaço da resposta gera um evento; a rajada vira no máximo ~3 leituras por segundo
const POLL_MS = 10_000; // com pedido aberto, cobre o realtime caído

const isOpen = (m: ChatMessage) => m.status === 'pending' || m.status === 'processing';

export function useSessionMessages(sessionId: string | null, userId: string) {
  const [messages, setMessages] = useState<ChatMessage[] | null>(null); // null = ainda não carregou
  const [error, setError] = useState('');
  const asked = useRef(0);
  const shown = useRef(0);

  const refresh = useCallback(async () => {
    if (!sessionId) return;
    const turn = ++asked.current;
    try {
      const list = await listMessages(sessionId);
      if (turn < shown.current) return; // uma leitura mais nova chegou antes
      shown.current = turn;
      setMessages(list);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [sessionId]);

  useEffect(() => {
    if (!sessionId) return;
    void refresh();
    let last = Date.now();
    let timer: number | null = null;
    const poke = () => {
      if (timer !== null) return;
      timer = window.setTimeout(() => { timer = null; last = Date.now(); void refresh(); }, Math.max(0, BURST_MS - (Date.now() - last)));
    };
    const off = subscribeChat(userId, (info) => { if (!info?.sessionId || info.sessionId === sessionId) poke(); });
    window.addEventListener('focus', poke); // o Mac dormiu ou a janela ficou parada: o que chegou nesse tempo não gera evento
    return () => { if (timer !== null) window.clearTimeout(timer); off(); window.removeEventListener('focus', poke); };
  }, [refresh, sessionId, userId]);

  const waiting = messages?.some(isOpen) ?? false;
  useEffect(() => {
    if (!waiting) return;
    const t = window.setInterval(() => { void refresh(); }, POLL_MS);
    return () => window.clearInterval(t);
  }, [waiting, refresh]);

  /** Mostra na hora a mensagem que acabou de ser gravada. */
  const append = useCallback((m: ChatMessage) => {
    shown.current = ++asked.current; // leitura em andamento saiu antes dela e a apagaria da tela
    setMessages((cur) => (cur?.some((x) => x.id === m.id) ? cur : [...(cur ?? []), m]));
    void refresh();
  }, [refresh]);

  return { messages, error, refresh, append };
}
