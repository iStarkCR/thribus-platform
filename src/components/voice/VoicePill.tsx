import { Mic, MicOff, X } from 'lucide-react';
import { VoiceOffer } from '@/components/voice/VoiceOffer';
import { voiceLook } from '@/components/voice/voiceLook';
import { useVoiceCall } from '@/hooks/useVoiceCall';

/** Chamada de voz no celular: pílula colada no notch. `onOpen` abre em tela cheia. */
export function VoicePill({ className, onOpen }: { className: string; onOpen: () => void }) {
  const call = useVoiceCall();
  const { label, color } = voiceLook(call.state, call.muted, call.connecting);
  const lvl = call.state === 'speaking' ? call.playLevel : call.level;
  return (
    <div className={`${className} top-1.5 left-1/2 -translate-x-1/2 z-[66] flex flex-col items-center gap-1.5`}>
      <div className="flex items-center gap-1 h-10 pl-1.5 pr-1 rounded-full bg-black border border-white/10 shadow-[0_8px_24px_-8px_rgba(0,0,0,0.8)]">
        <button onClick={onOpen} title="Abrir o modo voz" className="flex items-center gap-2 pr-1">
          <span className="relative w-7 h-7 rounded-full flex items-center justify-center" style={{ background: `radial-gradient(circle, rgba(${color}/0.9) 0%, rgba(${color}/0.25) 70%)`, transform: `scale(${1 + lvl * 0.35})`, transition: 'transform 80ms linear' }}>
            <span className="w-2 h-2 rounded-full bg-white/90" />
          </span>
          <span className="text-[12px] font-semibold whitespace-nowrap" style={{ color: `rgb(${color})` }}>{label}</span>
          <span className="flex items-end gap-[2px] h-4">
            {[0.55, 1, 0.7, 0.85].map((k, i) => (
              <span key={i} className="w-[3px] rounded-full" style={{ height: `${Math.max(3, Math.min(16, 3 + lvl * 16 * k))}px`, background: `rgb(${color})` }} />
            ))}
          </span>
        </button>
        <button onClick={call.toggleMute} title={call.muted ? 'Religar o microfone' : 'Pausar o microfone'} className={`w-8 h-8 rounded-full flex items-center justify-center ${call.muted ? 'text-semantic-red' : 'text-white/70'}`}>
          {call.muted ? <MicOff size={15} /> : <Mic size={15} />}
        </button>
        <button onClick={() => call.hangUp()} title="Encerrar o modo voz" className="w-8 h-8 rounded-full flex items-center justify-center text-white/70">
          <X size={15} />
        </button>
      </div>
      <VoiceOffer className="w-[260px] p-3 rounded-2xl bg-black border border-white/10 shadow-[0_8px_24px_-8px_rgba(0,0,0,0.8)]" />
    </div>
  );
}
