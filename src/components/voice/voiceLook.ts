import type { VoiceState } from '@/hooks/useOrbConversation';

/** Cor e rótulo por estado da voz: verde (ouvindo), âmbar (pensando), azul (respondendo). */
export function voiceLook(state: VoiceState, muted: boolean, connecting = false): { label: string; color: string; hue: number } {
  if (connecting) return { label: 'Conectando', color: '244 194 103', hue: -62 };
  if (state === 'thinking') return { label: 'Pensando', color: '244 194 103', hue: -62 };
  if (state === 'speaking') return { label: 'Respondendo', color: '127 176 245', hue: 95 };
  if (state === 'talking') return { label: 'Você falando', color: '124 217 154', hue: 0 };
  return { label: muted ? 'Mic pausado' : 'Ouvindo', color: '124 217 154', hue: 0 };
}
