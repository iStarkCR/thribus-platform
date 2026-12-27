import { useCallback, useEffect, useState } from 'react';
import { getPendingQuestion, subscribeQuestions, type ChatQuestion } from '@/services/chatInteraction';

/** Pergunta aberta nesta conversa. `running` liga uma releitura leve, caso o realtime caia. */
export function usePendingQuestion(sessionId: string | null, running: boolean) {
  const [question, setQuestion] = useState<ChatQuestion | null>(null);
  const refresh = useCallback(async () => {
    if (!sessionId) return;
    try {
      const q = await getPendingQuestion(sessionId);
      setQuestion((cur) => (cur?.id === q?.id ? cur : q));
    } catch { /* tabela ainda não existe ou rede fora: sem card */ }
  }, [sessionId]);

  useEffect(() => {
    setQuestion(null);
    if (!sessionId) return;
    void refresh();
    return subscribeQuestions(sessionId, () => { void refresh(); });
  }, [sessionId, refresh]);

  const open = question !== null;
  useEffect(() => {
    if (!running && !open) return;
    const t = window.setInterval(() => { void refresh(); }, 8000);
    return () => window.clearInterval(t);
  }, [running, open, refresh]);

  return { question: question?.sessionId === sessionId ? question : null, refresh };
}
