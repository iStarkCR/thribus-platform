import { useVoiceCall } from '@/hooks/useVoiceCall';

/** A mesma pergunta que a voz faz ao ver outra conversa aberta, para responder com um clique. */
export function VoiceOffer({ className = '' }: { className?: string }) {
  const offer = useVoiceCall((s) => s.offer);
  const answer = useVoiceCall((s) => s.answerOffer);
  if (!offer) return null;
  return (
    <div className={className}>
      <div className="text-[12.5px] leading-snug text-white/90">Levar a voz para <span className="font-semibold">{offer.title ?? 'a conversa aberta'}</span>?</div>
      <div className="mt-2 flex gap-1.5">
        <button onClick={() => answer(true)} className="h-8 px-3 rounded-lg bg-brand text-white text-[12px] font-semibold hover:bg-brand-bright transition-colors">Vir para cá</button>
        <button onClick={() => answer(false)} className="h-8 px-3 rounded-lg border border-white/15 text-white/70 text-[12px] font-semibold hover:text-white hover:bg-white/10 transition-colors">Ficar lá</button>
      </div>
    </div>
  );
}
