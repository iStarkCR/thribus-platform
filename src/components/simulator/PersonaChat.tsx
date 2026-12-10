import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { clsx } from 'clsx';
import { Send, Loader2, MessageCircle } from 'lucide-react';
import type { SimulationPersona } from '@/lib/ideaSimModel';
import { chatWithPersona, listPersonaMessages } from '@/services/ideaSimulator';
import { PersonaAvatar } from './charts';
import { StanceChip } from './PersonaProfile';

interface ChatLine { role: 'user' | 'assistant'; content: string; error?: boolean }

const SUGGESTIONS = [
  'Quanto você pagaria?',
  'O que te faria mudar de ideia?',
  'Você indicaria pra alguém?',
];

function TypingBubble() {
  return (
    <div className="inline-flex items-center gap-1 px-3.5 py-3 rounded-2xl rounded-tl-md bg-surface-2 border border-default">
      {[0, 160, 320].map((d) => <span key={d} className="typing-dot" style={{ animationDelay: `${d}ms` }} />)}
    </div>
  );
}

export function PersonaChat({ persona }: { persona: SimulationPersona }) {
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [input, setInput] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  const activeId = useRef<string | null>(null);
  const firstName = persona.name.split(' ')[0];
  const opening = persona.profile?.reaction_long || persona.reactionText || null;

  useEffect(() => {
    let alive = true;
    activeId.current = persona.id;
    setLoading(true);
    setSending(false);
    setLines([]);
    setInput('');
    listPersonaMessages(persona.id)
      .then((h) => { if (alive) setLines(h.map((m) => ({ role: m.role, content: m.content }))); })
      .catch(() => { /* sem histórico: começa da reação */ })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; activeId.current = null; };
  }, [persona.id]);

  // Rola só o container do chat — scrollIntoView arrastaria a página inteira.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: lines.length > 2 ? 'smooth' : 'auto' });
  }, [lines, sending, loading]);

  // Histórico vazio: a reação da persona abre a conversa (o backend persiste no 1º envio).
  const shown: ChatLine[] = lines.length === 0 && opening ? [{ role: 'assistant', content: opening }] : lines;
  const asked = new Set(lines.filter((l) => l.role === 'user').map((l) => l.content.trim().toLowerCase()));
  const suggestions = SUGGESTIONS.filter((s) => !asked.has(s.toLowerCase()));

  const send = async (raw: string) => {
    const text = raw.trim();
    if (!text || sending || loading) return;
    setLines((prev) => [...(prev.length === 0 && opening ? [{ role: 'assistant' as const, content: opening }] : prev), { role: 'user', content: text }]);
    setInput('');
    setSending(true);
    const pid = persona.id;
    try {
      const reply = await chatWithPersona(pid, text);
      if (activeId.current === pid) setLines((prev) => [...prev, { role: 'assistant', content: reply }]);
    } catch (e) {
      if (activeId.current !== pid) return;
      setLines((prev) => [...prev, { role: 'assistant', content: `Não consegui responder agora: ${(e as Error).message}`, error: true }]);
      setInput(text);
    } finally {
      if (activeId.current === pid) setSending(false);
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="px-4 py-3 border-b border-default flex items-center gap-2.5 shrink-0">
        <div className="relative">
          <PersonaAvatar name={persona.name} size={32} />
          <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-semantic-green border-2 border-surface-1" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-bold text-creme truncate">Conversa com {firstName}</div>
          <div className="text-[10.5px] font-mono text-creme-faint truncate">IA no papel da persona</div>
        </div>
        <StanceChip stance={persona.stance} />
      </div>

      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-3">
        {loading ? (
          <div className="h-full flex items-center justify-center text-[12px] text-creme-faint gap-2">
            <Loader2 size={13} className="animate-spin" /> abrindo conversa…
          </div>
        ) : shown.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center gap-2 text-creme-faint px-6">
            <MessageCircle size={22} className="opacity-60" />
            <p className="text-[12px] leading-relaxed">Pergunte a {firstName} por que reagiu assim, quanto pagaria ou o que mudaria a opinião.</p>
          </div>
        ) : shown.map((m, i) => {
          const mine = m.role === 'user';
          const showAvatar = !mine && (i === 0 || shown[i - 1].role !== 'assistant');
          return (
            <div key={i} className={clsx('flex items-end gap-2 animate-toast-in', mine ? 'justify-end' : 'justify-start')}>
              {!mine && (
                <div className="w-6 shrink-0">{showAvatar && <PersonaAvatar name={persona.name} size={24} />}</div>
              )}
              <div className={clsx(
                'max-w-[82%] px-3.5 py-2.5 text-[13px] leading-relaxed whitespace-pre-wrap break-words',
                mine
                  ? 'bg-brand/15 border border-brand/25 text-creme rounded-2xl rounded-br-md'
                  : m.error
                    ? 'bg-semantic-red/10 border border-semantic-red/30 text-semantic-red rounded-2xl rounded-bl-md'
                    : 'bg-surface-2 border border-default text-creme-dim rounded-2xl rounded-bl-md',
              )}>
                {m.content}
              </div>
            </div>
          );
        })}
        {sending && (
          <div className="flex items-end gap-2">
            <div className="w-6 shrink-0"><PersonaAvatar name={persona.name} size={24} /></div>
            <TypingBubble />
          </div>
        )}
      </div>

      <div className="border-t border-default p-3 space-y-2 shrink-0">
        {suggestions.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {suggestions.map((s) => (
              <button
                key={s}
                onClick={() => send(s)}
                disabled={sending || loading}
                className="text-[11.5px] px-2.5 py-1 rounded-full border border-default bg-surface-2 text-creme-mute hover:text-creme hover:border-brand/40 hover:bg-brand/10 transition-colors disabled:opacity-40"
              >
                {s}
              </button>
            ))}
          </div>
        )}
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => { e.preventDefault(); send(input); }}
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={loading}
            maxLength={1000}
            placeholder={`Mensagem pra ${firstName}…`}
            className="input !py-2 !text-[13px] flex-1"
          />
          <button
            type="submit"
            disabled={sending || loading || !input.trim()}
            className="btn btn-accent !px-3 !py-2 disabled:opacity-40 disabled:pointer-events-none"
            aria-label="Enviar"
          >
            {sending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
          </button>
        </form>
      </div>
    </div>
  );
}
