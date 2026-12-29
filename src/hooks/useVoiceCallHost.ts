import { useEffect } from 'react';
import { voiceLook } from '@/components/voice/voiceLook';
import { useAppStore } from '@/hooks/useAppStore';
import { useSession } from '@/hooks/useSession';
import { useVoiceCall } from '@/hooks/useVoiceCall';
import { onMainHidden, onQuickPinned, voiceIsland } from '@/lib/native';

/** Liga a chamada ao que está fora dela: login, janelas do Mac e ilha do iPhone. Um só por janela. */
export function useVoiceCallHost() {
  const { user } = useSession();
  const userId = user?.id;
  const rawName = ((user?.user_metadata?.name as string | undefined) ?? user?.email?.split('@')[0] ?? 'Charles').split(' ')[0];
  const active = useVoiceCall((s) => s.active);
  const state = useVoiceCall((s) => s.state);
  const muted = useVoiceCall((s) => s.muted);
  const agentId = useVoiceCall((s) => s.agentId);
  const agentName = useAppStore((s) => s.agents.find((a) => a.id === agentId)?.name) ?? 'Bukowiski';

  useEffect(() => {
    useVoiceCall.getState().setUser(userId ? { id: userId, name: rawName } : null);
  }, [userId, rawName]);

  // Janela escondida ou voz ligada na janela rápida (mesmo microfone): esta desliga, a tarefa segue.
  useEffect(() => {
    const stop = () => useVoiceCall.getState().hangUp({ keepTask: true });
    const offs = [onMainHidden(stop), onQuickPinned((pinned) => { if (pinned) stop(); })];
    return () => { offs.forEach((off) => off()); stop(); };
  }, []);

  useEffect(() => {
    if (!active) return;
    voiceIsland('start', 'listening', 'Ouvindo', agentName);
    // Botão de microfone da ilha, com o app em segundo plano.
    const w = window as unknown as { __thribusVoice?: { toggleMute: () => void } };
    w.__thribusVoice = { toggleMute: () => useVoiceCall.getState().toggleMute() };
    return () => { delete w.__thribusVoice; voiceIsland('end'); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
  useEffect(() => {
    if (!active) return;
    const phase = muted ? 'muted' : state === 'idle' ? 'listening' : state;
    voiceIsland('update', phase, muted ? 'Mic pausado' : voiceLook(state, false).label, agentName);
  }, [active, state, muted, agentName]);
}
