import { useState } from 'react';
import { ArrowRightLeft } from 'lucide-react';
import { arrivals, DEFAULT_ARRIVALS, followMode, parseArrivals } from '@/lib/voiceFollow';

/** Como a chamada de voz acompanha a troca de conversa. Guardado neste aparelho. */
export function VoiceFollowConfig() {
  const [auto, setAuto] = useState(() => followMode.get() === 'auto');
  const [text, setText] = useState(() => arrivals.get().join('\n'));
  const toggle = () => { followMode.set(auto ? 'ask' : 'auto'); setAuto(!auto); };
  const edit = (value: string) => { setText(value); arrivals.set(parseArrivals(value)); };

  return (
    <div className="space-y-3">
      <label className="flex items-center justify-between gap-3 cursor-pointer">
        <div className="flex items-start gap-2.5">
          <ArrowRightLeft size={16} className="text-brand mt-0.5 shrink-0" />
          <div>
            <div className="text-[13.5px] font-semibold text-creme">Trocar de conversa sem perguntar</div>
            <div className="text-[12px] text-creme-faint">Ao abrir outra conversa durante a chamada, a voz vai junto. Desligado, ela pergunta antes.</div>
          </div>
        </div>
        <button role="switch" aria-checked={auto} aria-label="Trocar de conversa sem perguntar" onClick={toggle} className={`w-11 h-6 rounded-full relative transition-colors shrink-0 ${auto ? 'bg-brand' : 'bg-surface-3 border border-default'}`}>
          <span className={`absolute top-[3px] w-[18px] h-[18px] rounded-full bg-white transition-all ${auto ? 'left-[calc(100%-21px)]' : 'left-[3px]'}`} />
        </button>
      </label>
      <div>
        <label htmlFor="voice-arrivals" className="text-[13.5px] font-semibold text-creme">Falas de chegada</label>
        <div className="text-[12px] text-creme-faint mb-1.5">Uma por linha. A voz sorteia uma quando muda de conversa.</div>
        <textarea id="voice-arrivals" className="input w-full resize-y" rows={5} value={text} onChange={(e) => edit(e.target.value)} onBlur={() => setText(arrivals.get().join('\n'))} placeholder={DEFAULT_ARRIVALS.join('\n')} />
      </div>
    </div>
  );
}
