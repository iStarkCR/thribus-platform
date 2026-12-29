/** Chamada de voz em tela cheia ou em coluna ao lado do chat. Flutuante, quem mostra é a orbe. */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, Clock, Columns2, ListChecks, Loader2, Maximize2, MessageSquare, Mic, MicOff, Minimize2, Pencil, Trash2, X } from 'lucide-react';
import { NeuralSphere } from '@/components/visual/NeuralSphere';
import { VoiceOffer } from '@/components/voice/VoiceOffer';
import { voiceLook } from '@/components/voice/voiceLook';
import { useIsMobile } from '@/hooks/useIsMobile';
import { useVoiceCall } from '@/hooks/useVoiceCall';

export function VoiceCallView() {
  const call = useVoiceCall();
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const split = call.view === 'split' && !isMobile;
  const turns = [...call.turns, ...call.work];
  const [expandedTurn, setExpandedTurn] = useState<string | null>(null);
  const [editingTurn, setEditingTurn] = useState<string | null>(null);
  const [editTurnText, setEditTurnText] = useState('');
  const openCall = () => navigate(`/talk?agent=${call.agentId}&session=${call.sessionId}`);

  return (
    <div
      className={split
        ? 'relative shrink-0 w-[min(420px,36vw)] min-h-0 border-l border-default flex flex-col items-center justify-start pt-24 overflow-hidden'
        : 'fixed inset-0 z-[65] flex flex-col items-center justify-center overflow-hidden'}
      style={{ background: 'radial-gradient(ellipse at center, #142e1f 0%, #040805 76%)' }}
    >
      <style>{`@keyframes orbDot{0%,100%{opacity:.2;transform:scaleY(1)}50%{opacity:1;transform:scaleY(2.4)}}`}</style>

      {/* Topo: rótulo + mutar mic + fechar */}
      <div className={`absolute top-0 inset-x-0 h-16 flex items-center justify-between gap-2 ${split ? 'px-4' : 'px-7'}`}>
        <div className="min-w-0 truncate text-[11px] font-semibold uppercase tracking-[0.35em] text-creme-faint">Modo voz{call.connecting ? ' · conectando' : ''}{call.muted ? ' · mic pausado' : ''}</div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => call.setView('float')}
            title={isMobile ? 'Minimizar pro topo (chat livre, voz segue ouvindo)' : 'Deixar só a orbe flutuando'}
            className="w-9 h-9 rounded-full border border-default bg-surface-1/60 backdrop-blur text-creme-mute hover:text-creme hover:bg-surface-hover flex items-center justify-center transition-colors"
          >
            <Minimize2 size={16} />
          </button>
          {!isMobile && <button
            onClick={() => call.setView(split ? 'full' : 'split')}
            title={split ? 'Tela cheia' : 'Dividir com o chat (voz ao lado, chat navegável)'}
            className="w-9 h-9 rounded-full border border-default bg-surface-1/60 backdrop-blur text-creme-mute hover:text-creme hover:bg-surface-hover flex items-center justify-center transition-colors"
          >
            {split ? <Maximize2 size={16} /> : <Columns2 size={16} />}
          </button>}
          <button
            onClick={call.switchEngine}
            disabled={call.connecting}
            title={call.running === 'realtime' ? 'Tempo real (OpenAI Realtime). Clique pra usar o modo clássico.' : 'Modo clássico (Whisper + TTS). Clique pra usar tempo real.'}
            className="h-9 px-3 rounded-full border border-default bg-surface-1/60 backdrop-blur text-[11px] font-semibold uppercase tracking-[0.2em] text-creme-mute hover:text-creme hover:bg-surface-hover disabled:opacity-50 transition-colors"
          >
            {call.running === 'realtime' ? (split ? 'Real' : 'Tempo real') : 'Clássico'}
          </button>
          <button
            onClick={call.toggleMute}
            title={call.muted ? 'Religar o microfone' : 'Pausar o microfone (ele não escuta)'}
            className={`w-9 h-9 rounded-full border backdrop-blur flex items-center justify-center transition-colors ${call.muted ? 'border-semantic-red/50 bg-semantic-red/15 text-semantic-red' : 'border-default bg-surface-1/60 text-creme-mute hover:text-creme hover:bg-surface-hover'}`}
          >
            {call.muted ? <MicOff size={17} /> : <Mic size={17} />}
          </button>
          <button
            onClick={() => call.hangUp()}
            title="Encerrar o modo voz"
            className="w-9 h-9 rounded-full border border-default bg-surface-1/60 backdrop-blur text-creme-mute hover:text-creme hover:bg-surface-hover flex items-center justify-center transition-colors"
          >
            <X size={17} />
          </button>
        </div>
      </div>

      {/* Esfera central + status — reage à voz (nível do mic) e muda de COR por
          estado, igual ao CORTEX: verde (ouvindo/falando) → âmbar (pensando) →
          azul (respondendo). */}
      {(() => {
        const { hue, color, label } = voiceLook(call.state, call.muted, call.connecting);
        const talking = call.state === 'talking';
        const responding = call.state === 'speaking';
        const reacting = talking || responding;
        // Você falando → reage ao mic. Ele respondendo → reage ao áudio REAL do TTS.
        const intensity = responding ? 0.6 + call.playLevel * 0.4 : call.state === 'thinking' ? 0.5 : 0.4 + call.level * 0.55;
        const sphereScale = talking ? 1 + call.level * 0.16 : responding ? 1 + call.playLevel * 0.22 : 1;
        const sphereAnim = undefined;
        return (
          <div className="relative z-10 flex flex-col items-center gap-8">
            <style>{`@keyframes orbSpin{to{transform:rotate(360deg)}}@keyframes voiceBreathe{0%,100%{transform:scale(1)}50%{transform:scale(1.06)}}@keyframes voiceRipple{0%{transform:scale(0.9);opacity:.55}100%{transform:scale(1.7);opacity:0}}`}</style>
            <div className={`relative aspect-square ${split ? 'w-[min(26vw,260px)]' : 'w-[min(84vmin,760px)]'}`}>
              {/* Ondas (ripple) emanando — quando você fala ou ele responde */}
              {reacting && [0, 1, 2].map((i) => (
                <span key={i} className="absolute inset-0 rounded-full border-2 pointer-events-none" style={{ borderColor: `rgba(${color}/0.5)`, animation: `voiceRipple ${responding ? 1.9 : 1.5}s ease-out ${i * 0.55}s infinite` }} />
              ))}
              <div
                className="absolute inset-0 rounded-full overflow-hidden transition-[filter,transform] duration-300"
                style={{ WebkitMaskImage: 'radial-gradient(circle, #000 86%, transparent 99%)', maskImage: 'radial-gradient(circle, #000 86%, transparent 99%)', filter: hue ? `hue-rotate(${hue}deg)` : undefined, transform: `scale(${sphereScale})`, animation: sphereAnim }}
              >
                <NeuralSphere className="absolute inset-0" intensity={intensity} interactionMultiplier={0} parallaxMultiplier={0} ambient={false} />
              </div>
              <div className="absolute -inset-6 rounded-full pointer-events-none transition-all duration-500" style={{ background: `radial-gradient(circle, rgba(${color}/${reacting ? 0.32 : 0.22}) 0%, transparent 66%)` }} />
              <div className="absolute -inset-[7%] rounded-full border border-dashed pointer-events-none" style={{ borderColor: `rgba(${color}/0.3)`, animation: 'orbSpin 18s linear infinite' }} />
            </div>
            <div className="flex items-center gap-2.5 px-5 py-2 rounded-full border backdrop-blur transition-all duration-300" style={{ borderColor: `rgba(${color}/0.4)`, background: `rgba(${color}/0.08)` }}>
              <span className="w-2 h-2 rounded-full animate-pulse" style={{ background: `rgb(${color})` }} />
              <span className="text-[12px] font-semibold uppercase tracking-[0.3em]" style={{ color: `rgb(${color})` }}>{label}</span>
            </div>
            {split && call.sessionId && call.sessionId !== call.open?.sessionId && (
              <button onClick={openCall} className="flex items-center gap-1.5 text-[12px] text-brand-bright hover:underline">
                <MessageSquare size={13} /> Voltar à conversa da voz
              </button>
            )}
            {split && <VoiceOffer className="max-w-[320px] text-center [&>div:last-child]:justify-center" />}
          </div>
        );
      })()}

      {/* Tela cheia: a esfera ocupa a altura toda, então a pergunta fica por cima dela. */}
      {!split && <VoiceOffer className="absolute top-20 left-1/2 -translate-x-1/2 z-20 w-max max-w-[90vw] rounded-2xl border border-white/10 bg-black/80 backdrop-blur px-4 py-3 text-center [&>div:last-child]:justify-center" />}

      {/* Legenda ao vivo — o que você disse e o que ele está falando. */}
      {(call.caption.user || call.caption.assistant) && (
        <div className={split
          ? 'relative z-10 mt-6 w-full px-5 space-y-2 text-center'
          : 'absolute bottom-8 right-7 z-10 w-[min(440px,40vw)] space-y-2 text-right'}
        >
          {call.caption.user && <div className="text-[13px] leading-snug text-white/50">Você: {captionTail(call.caption.user, 160)}</div>}
          {call.caption.assistant && <div className="text-[15px] leading-relaxed text-white/90">{captionTail(call.caption.assistant, 320)}</div>}
        </div>
      )}

      {/* Fila de falas — canto inferior esquerdo. Clique no item pra ver o texto
          completo. Mostra o que está processando agora e o que está na fila. */}
      {turns.length > 0 && (() => {
        const pend = turns.filter((t) => t.status !== 'done').length;
        return (
        <div className={`absolute z-10 flex flex-col gap-2 ${split ? 'bottom-4 left-4 right-4' : 'bottom-8 left-7 w-[min(440px,48vw)]'}`}>
          <div className="flex items-center gap-2 text-[12px] font-bold uppercase tracking-[0.22em] text-white/85">
            <ListChecks size={15} className="text-brand-bright" />
            Fila {pend > 0 && <span className="ml-0.5 px-2 py-0.5 rounded-full bg-brand text-white text-[11px]">{pend} pendente{pend > 1 ? 's' : ''}</span>}
          </div>
          <div className={`flex flex-col gap-2 overflow-y-auto pr-1 ${split ? 'max-h-[28vh]' : 'max-h-[52vh]'}`}>
            {turns.map((t) => {
              const done = t.status === 'done';
              const queued = t.status === 'queued';
              const editing = editingTurn === t.id;
              // Etapa NA FILA em edição → textarea + salvar/remover.
              if (queued && editing) {
                return (
                  <div key={t.id} className="flex flex-col gap-2 px-3.5 py-3 rounded-xl border border-brand-bright/60 bg-[#16241a]">
                    <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-brand-bright">Editar etapa</div>
                    <textarea
                      value={editTurnText}
                      onChange={(e) => setEditTurnText(e.target.value)}
                      rows={3}
                      autoFocus
                      className="w-full resize-none rounded-lg bg-black/60 border border-default px-3 py-2 text-[14px] text-white leading-relaxed focus:outline-none focus:border-brand-bright"
                    />
                    <div className="flex items-center gap-2">
                      <button onClick={() => { call.editTurn(t.id, editTurnText.trim()); setEditingTurn(null); }} disabled={!editTurnText.trim()} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand text-white text-[12px] font-semibold disabled:opacity-40 hover:bg-brand-bright transition-colors"><Check size={13} /> Salvar</button>
                      <button onClick={() => setEditingTurn(null)} className="px-3 py-1.5 rounded-lg border border-default text-creme-mute text-[12px] hover:text-creme transition-colors">Cancelar</button>
                      <button onClick={() => { call.removeTurn(t.id); setEditingTurn(null); }} title="Remover da fila" className="ml-auto w-8 h-8 rounded-lg border border-semantic-red/40 text-semantic-red flex items-center justify-center hover:bg-semantic-red/15 transition-colors"><Trash2 size={14} /></button>
                    </div>
                  </div>
                );
              }
              const open = expandedTurn === t.id;
              return (
                <div
                  key={t.id}
                  className={`flex items-start gap-2.5 px-3.5 py-3 rounded-xl border transition-colors ${t.status === 'processing' ? 'border-brand-bright/60 bg-[#16241a]' : done ? 'border-white/10 bg-black/70' : 'border-brand/30 bg-black/80'}`}
                >
                  {t.status === 'processing'
                    ? <Loader2 size={16} className="text-brand-bright animate-spin shrink-0 mt-0.5" />
                    : done
                      ? <Check size={16} className="text-brand-bright shrink-0 mt-0.5" />
                      : <Clock size={16} className="text-brand-bright shrink-0 mt-0.5" />}
                  <button onClick={() => setExpandedTurn(open ? null : t.id)} className="min-w-0 flex-1 text-left">
                    <div className={`text-[10px] font-bold uppercase tracking-[0.18em] mb-1 ${done ? 'text-white/45' : 'text-brand-bright'}`}>
                      {t.status === 'processing' ? 'Respondendo' : done ? 'Feito' : 'Na fila'}
                    </div>
                    <span className={`block text-[14px] leading-relaxed ${done ? 'text-white/60' : 'text-white'} ${open ? 'whitespace-pre-wrap' : 'truncate'}`}>{t.text}</span>
                    <div className="text-[10px] text-white/40 mt-1">{open ? 'tocar pra recolher' : 'tocar pra ver tudo'}</div>
                  </button>
                  {queued && (
                    <button onClick={() => { setEditingTurn(t.id); setEditTurnText(t.text); }} title="Editar etapa" className="shrink-0 w-8 h-8 rounded-lg border border-brand/40 text-brand-bright flex items-center justify-center hover:bg-brand/15 transition-colors">
                      <Pencil size={13} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
        );
      })()}
    </div>
  );
}

// Legenda: mostra só o final do texto (a fala corre; o começo já foi ouvido).
function captionTail(t: string, max: number): string {
  const s = t.trim();
  return s.length > max ? '…' + s.slice(-max) : s;
}
