import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { NeuralSphere } from '@/components/visual/NeuralSphere';
import { onQuickPinned } from '@/lib/native';
import { useAppStore } from '@/hooks/useAppStore';
import { useWakeWordListener, extractWakeCommand } from '@/hooks/useWakeWordListener';
import { useOrbConversation } from '@/hooks/useOrbConversation';
import { useVoiceCall } from '@/hooks/useVoiceCall';
import { useVoiceCallHost } from '@/hooks/useVoiceCallHost';
import { useIsMobile } from '@/hooks/useIsMobile';
import { OrbChat } from '@/components/voice/OrbChat';
import { VoiceCard } from '@/components/voice/VoiceCard';
import { VoicePill } from '@/components/voice/VoicePill';
import { voiceLook } from '@/components/voice/voiceLook';

const ORB_SIZE = 88;
const MARGIN = 18;
// No chat ela tem lugar próprio: o canto de baixo é do campo de mensagem.
const POS_KEY = { page: 'orbPos', chat: 'orbPosChat' };
type Spot = keyof typeof POS_KEY;

type Pos = { x: number; y: number };

function defaultPos(spot: Spot): Pos {
  const w = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const h = typeof window !== 'undefined' ? window.innerHeight : 800;
  return { x: w - ORB_SIZE - MARGIN, y: spot === 'chat' ? 84 : h - ORB_SIZE - MARGIN };
}

function loadPos(spot: Spot): Pos {
  if (typeof localStorage === 'undefined') return defaultPos(spot);
  try {
    const raw = localStorage.getItem(POS_KEY[spot]);
    if (raw) {
      const p = JSON.parse(raw) as Pos;
      if (typeof p.x === 'number' && typeof p.y === 'number') return clamp(p);
    }
  } catch { /* noop */ }
  return defaultPos(spot);
}

function clamp(p: Pos): Pos {
  const w = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const h = typeof window !== 'undefined' ? window.innerHeight : 800;
  return {
    x: Math.min(Math.max(MARGIN, p.x), w - ORB_SIZE - MARGIN),
    y: Math.min(Math.max(MARGIN, p.y), h - ORB_SIZE - MARGIN),
  };
}

// Toque curto de confirmação da wake word (sobe de tom = "acordei"). Best-effort:
// se o navegador bloquear áudio sem gesto, falha em silêncio.
function wakeChime(): void {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const gain = ctx.createGain();
    gain.connect(ctx.destination);
    gain.gain.setValueAtTime(0.07, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.28);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(740, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1180, ctx.currentTime + 0.14);
    osc.connect(gain);
    osc.start();
    osc.stop(ctx.currentTime + 0.3);
    osc.onended = () => { void ctx.close(); };
  } catch { /* sem chime — o flash visual continua */ }
}

export function FloatingOrb() {
  const orbEnabled = useAppStore((s) => s.orbEnabled);
  const wakeWordEnabled = useAppStore((s) => s.wakeWordEnabled);
  const sttBusy = useAppStore((s) => s.sttBusy);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const inChat = pathname.startsWith('/talk');
  const spot: Spot = inChat ? 'chat' : 'page';
  useVoiceCallHost();
  const calling = useVoiceCall((s) => s.active);
  const state = useVoiceCall((s) => s.state);
  const muted = useVoiceCall((s) => s.muted);
  const connecting = useVoiceCall((s) => s.connecting);
  const view = useVoiceCall((s) => s.view);
  const [quickVoice, setQuickVoice] = useState(false); // voz ligada na janela rápida do Mac: esta não pode escutar junto

  const [chatOpen, setChatOpen] = useState(false);
  const conv = useOrbConversation(chatOpen); // conversa por texto; sem uso, não mantém canal Supabase
  useEffect(() => onQuickPinned(setQuickVoice), []);

  const [pos, setPos] = useState<Pos>(() => loadPos(spot));
  useEffect(() => setPos(loadPos(spot)), [spot]);
  const [dragging, setDragging] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [wakeFlash, setWakeFlash] = useState(false);
  const dragState = useRef<{ moved: boolean; offX: number; offY: number; startX: number; startY: number; shift: boolean; right: boolean } | null>(null);

  // Mantém o orbe dentro da viewport ao redimensionar.
  useEffect(() => {
    const onResize = () => setPos((p) => clamp(p));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Wake word "Bukowiski" → conversa SÓ por voz (não abre o chat). A esfera muda
  // de cor; "Bukowiski off" encerra. Se o comando veio junto ("Bukowiski, faz X"),
  // ele entra direto na fila — sem precisar repetir. Um toque sonoro curto
  // confirma que ele acordou (feedback de "estou ouvindo").
  const onWake = useCallback((transcript: string) => {
    setWakeFlash(true);
    setTimeout(() => setWakeFlash(false), 2200);
    wakeChime();
    const command = extractWakeCommand(transcript);
    void useVoiceCall.getState().start({ say: command.length >= 4 ? command : undefined });
  }, []);

  useWakeWordListener({
    enabled: orbEnabled && wakeWordEnabled && !calling && !chatOpen && !sttBusy && !quickVoice,
    onWake,
    onError: (err) => {
      if (err === 'mic-denied') useAppStore.getState().addToast('Palavra de ativação sem microfone: libere o mic pro site nas permissões do navegador.', 'red');
    },
  });

  // ─── Drag ──────────────────────────────────────────────────────────────────
  const onPointerDown = (e: React.PointerEvent) => {
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    dragState.current = { moved: false, offX: e.clientX - pos.x, offY: e.clientY - pos.y, startX: e.clientX, startY: e.clientY, shift: e.shiftKey, right: e.button === 2 };
    setDragging(true);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const ds = dragState.current;
    if (!ds) return;
    if (Math.abs(e.clientX - ds.startX) > 4 || Math.abs(e.clientY - ds.startY) > 4) ds.moved = true;
    setPos(clamp({ x: e.clientX - ds.offX, y: e.clientY - ds.offY }));
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const ds = dragState.current;
    dragState.current = null;
    setDragging(false);
    if (!ds) return;
    if (ds.moved) {
      const final = clamp({ x: e.clientX - ds.offX, y: e.clientY - ds.offY });
      setPos(final);
      if (typeof localStorage !== 'undefined') localStorage.setItem(POS_KEY[spot], JSON.stringify(final));
    } else if (ds.shift || ds.right) {
      // Shift+click ou botão direito → conversa por TEXTO (popover). Igual ao CORTEX.
      setChatOpen((o) => !o);
    } else {
      // Clique normal liga e desliga a chamada, igual ao CORTEX.
      setChatOpen(false);
      if (calling) useVoiceCall.getState().hangUp(); else void useVoiceCall.getState().start();
    }
  };

  const openCall = () => {
    const { agentId, sessionId } = useVoiceCall.getState();
    navigate(sessionId ? `/talk?agent=${agentId}&session=${sessionId}` : `/talk?agent=${agentId}`);
  };

  // Sem chamada, o /talk já tem a esfera dele; outra por cima é mais um contexto WebGL.
  // Em chamada, ela aparece em qualquer tela, menos quando o chat mostra a voz em coluna ou tela cheia.
  if (!calling && (!orbEnabled || inChat)) return null;
  if (calling && isMobile) return inChat ? null : <VoicePill className="fixed" onOpen={openCall} />;
  if (calling && inChat && view !== 'float') return null;

  const active = calling || chatOpen;
  const intensity = calling ? 0.95 : chatOpen ? 0.85 : hovered ? 0.7 : wakeFlash ? 0.6 : 0.32;
  const listening = wakeWordEnabled && !calling && !chatOpen;
  const look = voiceLook(state, muted, connecting);
  const hue = calling ? look.hue : 0;
  const haloColor = calling ? look.color : 'var(--brand-bright)';

  return (
    <>
      <button
        aria-label={calling ? 'Encerrar a chamada de voz' : 'Falar com o Bukowiski'}
        title={`Clique pra ${calling ? 'encerrar' : 'falar'} · Shift+click pra texto · Arraste pra mover`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onContextMenu={(e) => e.preventDefault()}
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        className="fixed z-[60] rounded-full select-none touch-none group transition-transform duration-200"
        style={{
          left: pos.x,
          top: pos.y,
          width: ORB_SIZE,
          height: ORB_SIZE,
          cursor: dragging ? 'grabbing' : 'grab',
          transform: hovered && !dragging ? 'scale(1.1)' : 'scale(1)',
        }}
      >
        {/* Halo externo — cor segue o estado do modo voz */}
        <div
          className="absolute -inset-3 rounded-full transition-all duration-500 pointer-events-none"
          style={{
            background: `radial-gradient(circle, rgba(${haloColor}/0.4) 0%, transparent 68%)`,
            opacity: active ? 1 : hovered ? 0.85 : 0.5,
          }}
        />
        <style>{`@keyframes orbBreath{0%,100%{transform:scale(1)}50%{transform:scale(1.07)}}`}</style>
        {/* Esfera — pulsa e muda de cor (hue-rotate) quando em modo voz */}
        <div
          className="absolute inset-0 rounded-full overflow-hidden transition-[filter] duration-500"
          style={{
            WebkitMaskImage: 'radial-gradient(circle, #000 86%, transparent 99%)',
            maskImage: 'radial-gradient(circle, #000 86%, transparent 99%)',
            animation: active ? 'orbBreath 1.7s ease-in-out infinite' : undefined,
            filter: hue ? `hue-rotate(${hue}deg)` : undefined,
          }}
        >
          {/* interactionMultiplier=0: sem repulsão do cursor — em 88px os pontos
              fugindo do mouse parecem a orbe inteira se esquivando do clique. */}
          <NeuralSphere className="absolute inset-0" intensity={intensity} connectScale={0.62} interactionMultiplier={0} parallaxMultiplier={0.4} />
        </div>
        {/* Anel só em hover/ativo */}
        <div className={`absolute inset-0 rounded-full transition-all pointer-events-none ${active ? 'ring-2 ring-brand/50' : hovered ? 'ring-1 ring-brand/30' : ''}`} />
        {active && (
          <div className="absolute inset-0 rounded-full ring-2 ring-brand/40 animate-ping pointer-events-none" />
        )}
        {/* Indicador de wake word ativo */}
        {listening && (
          <span className="absolute top-0.5 right-0.5 w-2.5 h-2.5 rounded-full bg-semantic-red ring-2 ring-surface-1 animate-pulse pointer-events-none" />
        )}
        {/* Feedback ao ouvir "Bukowiski" */}
        {wakeFlash && (
          <span className="absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap px-2 py-1 rounded-lg bg-brand text-white text-[11px] font-semibold shadow-lg pointer-events-none">
            Bukowiski 👂
          </span>
        )}
      </button>

      {!dragging && (
        <VoiceCard orb={{ ...pos, size: ORB_SIZE }} onOpen={openCall} onExpand={inChat ? () => useVoiceCall.getState().setView('split') : undefined} />
      )}
      {chatOpen && (
        <OrbChat orb={{ x: pos.x, y: pos.y, size: ORB_SIZE }} onClose={() => setChatOpen(false)} onVoice={() => { setChatOpen(false); void useVoiceCall.getState().start(); }} conv={conv} />
      )}
    </>
  );
}
