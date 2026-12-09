import { useEffect, useRef, useState } from 'react';
import {
  Users, Sparkles, Loader2, AlertTriangle, Send, X, Info, Clock,
  ThumbsUp, ThumbsDown, HelpCircle, Eye, Minus, Play, MessageCircle,
} from 'lucide-react';
import { clsx } from 'clsx';
import {
  runSimulation, listSimulations, getSimulation,
  chatWithPersona, listPersonaMessages,
  type Stance, type SimulationResult, type SimulationListItem,
  type SimulationPersona, type PersonaMessage,
} from '@/services/ideaSimulator';

const STANCE_META: Record<Stance, { label: string; color: string; Icon: typeof ThumbsUp }> = {
  loves:     { label: 'amou',    color: 'text-semantic-green bg-semantic-green/10 border-semantic-green/30', Icon: ThumbsUp },
  hates:     { label: 'odiou',   color: 'text-semantic-red bg-semantic-red/10 border-semantic-red/30',       Icon: ThumbsDown },
  skeptical: { label: 'cético',  color: 'text-semantic-amber bg-semantic-amber/10 border-semantic-amber/30', Icon: HelpCircle },
  curious:   { label: 'curioso', color: 'text-brand-bright bg-brand/10 border-brand/30',                     Icon: Eye },
  neutral:   { label: 'neutro',  color: 'text-creme-faint bg-surface-3 border-default',                      Icon: Minus },
};

const DEFAULT_PERSONAS = 28;

export function SimulatorPage() {
  const [idea, setIdea] = useState('');
  const [count, setCount] = useState(DEFAULT_PERSONAS);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SimulationResult | null>(null);
  const [history, setHistory] = useState<SimulationListItem[]>([]);
  const [chatPersona, setChatPersona] = useState<SimulationPersona | null>(null);

  const loadHistory = () => {
    listSimulations().then(setHistory).catch(() => { /* silencioso */ });
  };
  useEffect(loadHistory, []);

  const run = async () => {
    const text = idea.trim();
    if (!text || running) return;
    setRunning(true); setError(null); setResult(null);
    try {
      const res = await runSimulation(text, count);
      setResult(res);
      loadHistory();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRunning(false);
    }
  };

  const openSimulation = async (id: string) => {
    setError(null); setResult(null); setRunning(true);
    try {
      const res = await getSimulation(id);
      setResult(res);
      setIdea(res.ideaText);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRunning(false);
    }
  };

  return (
    <>
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2 text-[15px] font-bold text-creme">
          <Users size={16} className="text-creme-mute" /> Simulador de Ideias
          <span className="text-[12px] font-mono font-normal text-creme-faint ml-1">
            · testa uma ideia com personas sintéticas antes de investir
          </span>
        </div>
      </div>

      <div className="grid grid-cols-[1fr_300px] gap-3">
        {/* Coluna principal */}
        <div className="space-y-3">
          {/* Entrada */}
          <div className="bg-surface-2 border border-default rounded-[10px] p-4">
            <label className="text-[11px] uppercase tracking-wider font-bold text-creme-faint">Descreva a ideia</label>
            <textarea
              value={idea}
              onChange={(e) => setIdea(e.target.value)}
              disabled={running}
              rows={4}
              placeholder="Ex: um app que lê sua fatura de energia e sugere quando ligar os eletrodomésticos pra pagar menos..."
              className="w-full mt-2 px-3 py-2 rounded-lg bg-surface-1 border border-default text-[13px] text-creme placeholder-creme-faint focus:outline-none focus:border-brand resize-y disabled:opacity-50"
            />
            <div className="flex items-center gap-3 mt-3 flex-wrap">
              <label className="flex items-center gap-2 text-[12px] text-creme-mute">
                Personas:
                <input
                  type="number" min={6} max={50} value={count} disabled={running}
                  onChange={(e) => setCount(Math.max(6, Math.min(50, Number(e.target.value) || DEFAULT_PERSONAS)))}
                  className="w-16 px-2 py-1 rounded-md bg-surface-1 border border-default text-[12px] text-creme focus:outline-none focus:border-brand"
                />
              </label>
              <button
                onClick={run}
                disabled={!idea.trim() || running}
                className="ml-auto px-4 py-2 rounded-lg bg-brand-dim border border-brand text-creme text-[13px] font-semibold hover:bg-brand transition-all disabled:opacity-50 flex items-center gap-2"
              >
                {running ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
                {running ? 'Simulando...' : 'Rodar simulação'}
              </button>
            </div>
            <div className="mt-3 bg-semantic-amber/10 border border-semantic-amber/30 rounded-md p-2.5 text-[11.5px] text-semantic-amber leading-relaxed flex items-start gap-2">
              <Info size={13} className="shrink-0 mt-0.5" />
              São dezenas de personas geradas por <b>UMA IA</b> simulando pontos de vista diferentes — use pra achar ângulos novos, <b>não pra decidir sozinho</b>. Nenhuma dessas vozes é de gente real.
            </div>
            {error && (
              <div className="mt-2 text-[12px] text-semantic-red flex items-start gap-2">
                <AlertTriangle size={13} className="mt-0.5 shrink-0" /> {error}
              </div>
            )}
          </div>

          {running && !result && (
            <div className="bg-surface-2 border border-default rounded-[10px] p-8 text-center text-[12.5px] text-creme-faint flex flex-col items-center gap-3">
              <Loader2 size={22} className="animate-spin text-brand-bright" />
              Gerando personas e discutindo a ideia... isso leva alguns segundos.
            </div>
          )}

          {result && <ResultView result={result} onPersonaClick={setChatPersona} />}
        </div>

        {/* Histórico */}
        <div className="bg-surface-2 border border-default rounded-[10px] flex flex-col overflow-hidden h-fit max-h-[calc(100vh-160px)]">
          <div className="p-3 border-b border-default flex items-center gap-2">
            <Clock size={13} className="text-creme-mute" />
            <h3 className="text-[13px] font-bold text-creme">Simulações anteriores</h3>
          </div>
          <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
            {history.length === 0 && (
              <div className="text-[12px] text-creme-faint text-center py-6">Nenhuma simulação ainda.</div>
            )}
            {history.map((h) => (
              <button
                key={h.id}
                onClick={() => openSimulation(h.id)}
                className={clsx(
                  'w-full text-left p-2.5 rounded-md border transition-colors',
                  result?.id === h.id ? 'bg-brand/10 border-brand/40' : 'bg-surface-1 border-default hover:bg-surface-hover/30',
                )}
              >
                <p className="text-[12px] text-creme line-clamp-2 leading-snug">{h.ideaText}</p>
                <div className="flex items-center gap-2 mt-1.5">
                  <span className={clsx(
                    'text-[10px] font-mono px-1.5 py-px rounded-full',
                    h.status === 'done' ? 'bg-semantic-green/10 text-semantic-green'
                      : h.status === 'error' ? 'bg-semantic-red/10 text-semantic-red'
                      : 'bg-surface-3 text-creme-faint',
                  )}>{h.status}</span>
                  <span className="text-[10px] font-mono text-creme-faint">{new Date(h.createdAt).toLocaleString('pt-BR')}</span>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>

      {chatPersona && (
        <PersonaChat persona={chatPersona} onClose={() => setChatPersona(null)} />
      )}
    </>
  );
}

function ResultView({ result, onPersonaClick }: { result: SimulationResult; onPersonaClick: (p: SimulationPersona) => void }) {
  const s = result.summary;
  return (
    <>
      {s && (
        <div className="bg-surface-2 border border-default rounded-[10px] p-4">
          <h3 className="text-[13px] font-bold text-creme flex items-center gap-2 mb-2">
            <Sparkles size={14} className="text-brand-bright" /> Veredito
          </h3>
          <p className="text-[13px] text-creme-mute leading-relaxed">{s.verdict}</p>
          <div className="grid grid-cols-3 gap-3 mt-4">
            <SummaryList title="Principais objeções" items={s.top_objections} tone="red" />
            <SummaryList title="Principais elogios" items={s.top_praises} tone="green" />
            <SummaryList title="Ângulos novos" items={s.new_angles} tone="brand" />
          </div>
        </div>
      )}

      <div className="bg-surface-2 border border-default rounded-[10px] p-4">
        <h3 className="text-[13px] font-bold text-creme flex items-center gap-2 mb-1">
          <Users size={14} className="text-brand-bright" /> O que as personas disseram
          <span className="text-[11px] font-mono font-normal text-creme-faint">({result.personas.length})</span>
        </h3>
        <p className="text-[11px] text-creme-faint mb-3">Clique numa pessoa pra conversar 1:1 com ela.</p>
        <div className="grid grid-cols-2 gap-2.5">
          {result.personas.map((p) => {
            const meta = STANCE_META[p.stance];
            const StanceIcon = meta.Icon;
            return (
              <button
                key={p.id}
                onClick={() => onPersonaClick(p)}
                className="text-left bg-surface-1 border border-default rounded-xl p-3 hover:border-brand/50 transition-colors group"
              >
                <div className="flex items-center gap-2 mb-1.5">
                  <span className="text-[12.5px] font-bold text-creme">{p.name}</span>
                  <span className={clsx('text-[10px] font-mono px-1.5 py-px rounded-full border inline-flex items-center gap-1', meta.color)}>
                    <StanceIcon size={9} /> {meta.label}
                  </span>
                  <MessageCircle size={12} className="ml-auto text-creme-faint opacity-0 group-hover:opacity-100 transition-opacity" />
                </div>
                {p.bio && <p className="text-[10.5px] text-creme-faint mb-1.5 leading-snug">{p.bio}</p>}
                {p.reactionText && (
                  <p className="text-[12.5px] text-creme-mute leading-relaxed italic">"{p.reactionText}"</p>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}

function SummaryList({ title, items, tone }: { title: string; items: string[]; tone: 'red' | 'green' | 'brand' }) {
  const dot = tone === 'red' ? 'bg-semantic-red' : tone === 'green' ? 'bg-semantic-green' : 'bg-brand-bright';
  return (
    <div className="bg-surface-1 border border-default rounded-md p-3">
      <h4 className="text-[10.5px] uppercase tracking-wider font-bold text-creme-faint mb-2">{title}</h4>
      {(!items || items.length === 0) ? (
        <p className="text-[11px] text-creme-faint">—</p>
      ) : (
        <ul className="space-y-1.5">
          {items.map((it, i) => (
            <li key={i} className="text-[12px] text-creme-mute leading-snug flex items-start gap-2">
              <span className={clsx('w-1.5 h-1.5 rounded-full mt-1.5 shrink-0', dot)} />
              {it}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface ChatLine { role: 'user' | 'assistant'; content: string; error?: boolean }

function PersonaChat({ persona, onClose }: { persona: SimulationPersona; onClose: () => void }) {
  const [messages, setMessages] = useState<ChatLine[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const endRef = useRef<HTMLDivElement>(null);
  const meta = STANCE_META[persona.stance];

  useEffect(() => {
    let alive = true;
    listPersonaMessages(persona.id)
      .then((h: PersonaMessage[]) => { if (alive) setMessages(h.map((m) => ({ role: m.role, content: m.content }))); })
      .catch(() => { /* histórico vazio ok */ })
      .finally(() => alive && setLoadingHistory(false));
    return () => { alive = false; };
  }, [persona.id]);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages, sending]);

  const send = async () => {
    const text = input.trim();
    if (!text || sending) return;
    setMessages((m) => [...m, { role: 'user', content: text }]);
    setInput(''); setSending(true);
    try {
      const reply = await chatWithPersona(persona.id, text);
      setMessages((m) => [...m, { role: 'assistant', content: reply }]);
    } catch (e) {
      setMessages((m) => [...m, { role: 'assistant', content: `Falha: ${(e as Error).message}`, error: true }]);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="bg-surface-2 border border-default rounded-[12px] w-full max-w-lg h-[70vh] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-3 border-b border-default flex items-center gap-2">
          <span className="text-[13px] font-bold text-creme">{persona.name}</span>
          <span className={clsx('text-[10px] font-mono px-1.5 py-px rounded-full border inline-flex items-center gap-1', meta.color)}>
            <meta.Icon size={9} /> {meta.label}
          </span>
          <button onClick={onClose} className="ml-auto p-1 rounded-md text-creme-faint hover:text-creme hover:bg-surface-3 transition-colors">
            <X size={15} />
          </button>
        </div>
        {persona.bio && <div className="px-3 py-2 border-b border-default text-[11px] text-creme-faint">{persona.bio}</div>}

        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {loadingHistory ? (
            <div className="text-[12px] text-creme-faint inline-flex items-center gap-2"><Loader2 size={12} className="animate-spin" /> carregando...</div>
          ) : messages.length === 0 && (
            <div className="text-[12px] text-creme-faint text-center mt-6 leading-relaxed">
              Converse com {persona.name} sobre a ideia. Pergunte por que reagiu assim, o que mudaria de opinião, quanto pagaria...
            </div>
          )}
          {messages.map((m, i) => (
            <div key={i} className={clsx('flex', m.role === 'user' ? 'justify-end' : 'justify-start')}>
              <div className={clsx(
                'max-w-[80%] p-3 rounded-2xl text-[13px] leading-relaxed whitespace-pre-wrap',
                m.role === 'user' ? 'bg-brand/20 text-creme'
                  : m.error ? 'bg-semantic-red/10 border border-semantic-red/40 text-semantic-red'
                  : 'bg-surface-1 border border-default text-creme-mute',
              )}>
                {m.content}
              </div>
            </div>
          ))}
          {sending && (
            <div className="flex justify-start">
              <div className="max-w-[80%] p-3 rounded-2xl text-[13px] bg-surface-1 border border-default text-creme-faint inline-flex items-center gap-2">
                <Loader2 size={13} className="animate-spin" /> {persona.name} está respondendo...
              </div>
            </div>
          )}
          <div ref={endRef} />
        </div>

        <div className="p-3 border-t border-default flex items-center gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && send()}
            disabled={sending}
            placeholder={`Pergunte algo pra ${persona.name}...`}
            className="flex-1 px-3 py-2 rounded-lg bg-surface-1 border border-default text-[13px] text-creme placeholder-creme-faint focus:outline-none focus:border-brand disabled:opacity-50"
          />
          <button onClick={send} disabled={sending} className="p-2 rounded-lg bg-brand-dim border border-brand text-creme hover:bg-brand transition-all disabled:opacity-50">
            {sending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
          </button>
        </div>
      </div>
    </div>
  );
}
