import { Columns2, Loader2, Mic, MicOff, PhoneOff } from 'lucide-react';
import { VoiceOffer } from '@/components/voice/VoiceOffer';
import { voiceLook } from '@/components/voice/voiceLook';
import { useVoiceCall } from '@/hooks/useVoiceCall';

const WIDTH = 232;
const btn = 'w-8 h-8 rounded-lg flex items-center justify-center transition-colors';

/** Ao lado da orbe durante a chamada: estado, em que conversa a voz está e os controles. */
export function VoiceCard({ orb, onOpen, onExpand }: { orb: { x: number; y: number; size: number }; onOpen: () => void; onExpand?: () => void }) {
  const active = useVoiceCall((s) => s.active);
  const state = useVoiceCall((s) => s.state);
  const muted = useVoiceCall((s) => s.muted);
  const connecting = useVoiceCall((s) => s.connecting);
  const title = useVoiceCall((s) => s.title);
  const sessionId = useVoiceCall((s) => s.sessionId);
  const working = useVoiceCall((s) => s.work.length);
  const { toggleMute, hangUp } = useVoiceCall.getState();
  if (!active) return null;
  const { label, color } = voiceLook(state, muted, connecting);
  const toLeft = orb.x + orb.size / 2 > window.innerWidth / 2;
  const nearBottom = orb.y + orb.size / 2 > window.innerHeight / 2;
  return (
    <div
      className="fixed z-[60] rounded-2xl bg-[#0b120d]/95 border border-white/10 shadow-2xl backdrop-blur p-3"
      style={{
        width: WIDTH,
        left: toLeft ? orb.x - WIDTH - 14 : orb.x + orb.size + 14,
        ...(nearBottom ? { bottom: window.innerHeight - orb.y - orb.size } : { top: orb.y }),
      }}
    >
      <div role="status" className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.16em]" style={{ color: `rgb(${color})` }}>
        <span className="w-1.5 h-1.5 rounded-full animate-pulse" style={{ background: `rgb(${color})` }} />
        {label}
      </div>
      <button onClick={onOpen} disabled={!sessionId} title={sessionId ? 'Abrir esta conversa' : undefined} className="mt-1 block w-full text-left text-[13px] font-semibold text-white truncate enabled:hover:underline">
        {title ?? 'Conversa nova'}
      </button>
      {working > 0 && (
        <div className="mt-1 flex items-center gap-1.5 text-[12px] text-white/60">
          <Loader2 size={12} className="animate-spin" /> {working === 1 ? '1 tarefa rodando' : `${working} tarefas rodando`}
        </div>
      )}
      <div className="mt-2 flex items-center gap-1">
        <button onClick={toggleMute} title={muted ? 'Religar o microfone' : 'Pausar o microfone'} className={`${btn} ${muted ? 'bg-semantic-red/15 text-semantic-red' : 'text-white/70 hover:text-white hover:bg-white/10'}`}>
          {muted ? <MicOff size={16} /> : <Mic size={16} />}
        </button>
        {onExpand && (
          <button onClick={onExpand} title="Mostrar ao lado do chat" className={`${btn} text-white/70 hover:text-white hover:bg-white/10`}><Columns2 size={16} /></button>
        )}
        <button onClick={() => hangUp()} title="Encerrar a chamada" className={`${btn} ml-auto text-semantic-red hover:bg-semantic-red/15`}><PhoneOff size={16} /></button>
      </div>
      <VoiceOffer className="mt-2.5 pt-2.5 border-t border-white/10" />
    </div>
  );
}
