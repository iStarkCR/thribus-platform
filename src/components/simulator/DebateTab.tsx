import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { clsx } from 'clsx';
import {
  Swords, Play, Shuffle, Loader2, AlertTriangle, Gavel, Award, ArrowRight, TrendingUp, TrendingDown,
  History, FastForward, RotateCcw, Plus, ThumbsUp, ThumbsDown,
} from 'lucide-react';
import { DEBATE_ROUNDS, type Debate, type DebateParticipant, type DebateTurn, type SimulationPersona } from '@/lib/ideaSimModel';
import { startDebate, debateRound, listDebates, type SimulationResult } from '@/services/ideaSimulator';
import { pickDebateParticipants } from '@/lib/ideaSimMetrics';
import { PersonaAvatar } from './charts';
import { StanceChip, AttitudeChip, personaTitle, personaTagline } from './PersonaProfile';

type Side = DebateParticipant['side'];

const ROUND_LABEL = ['Abertura', 'Réplica', 'Considerações finais'];
const DRAFT_ID = 'draft';

const fmtWhen = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

const debateTitle = (d: Debate) => d.topic?.trim() || 'Debate aberto sobre a ideia';

function sideCounts(parts: DebateParticipant[]) {
  return { pro: parts.filter((p) => p.side === 'pro').length, contra: parts.filter((p) => p.side === 'contra').length };
}

function orderedRounds(d: Debate) {
  return d.rounds.slice().sort((a, b) => a.round - b.round);
}

function totalTurns(d: Debate) {
  return d.rounds.reduce((n, r) => n + r.turns.length, 0);
}

function TypingDots() {
  return (
    <span className="inline-flex items-center gap-1 py-1">
      {[0, 160, 320].map((d) => <span key={d} className="typing-dot" style={{ animationDelay: `${d}ms` }} />)}
    </span>
  );
}

function RoundProgress({ done, current }: { done: number; current: number | null }) {
  return (
    <div className="flex items-center gap-1.5">
      {Array.from({ length: DEBATE_ROUNDS }, (_, i) => i + 1).map((r) => (
        <span
          key={r}
          className={clsx(
            'h-1.5 w-8 rounded-full transition-colors',
            r <= done ? 'bg-brand-bright' : r === current ? 'bg-brand/50 animate-pulse' : 'bg-surface-4',
          )}
        />
      ))}
    </div>
  );
}

function TurnBubble({ persona, side, text }: { persona: SimulationPersona | undefined; side: Side; text: string | null }) {
  const pro = side === 'pro';
  const name = persona?.name ?? 'Persona';
  return (
    <div className={clsx('flex items-end gap-2.5 animate-modal-in', !pro && 'flex-row-reverse')}>
      <PersonaAvatar name={name} size={32} />
      <div className={clsx('flex flex-col max-w-[78%] min-w-0', pro ? 'items-start' : 'items-end')}>
        <div className={clsx('flex items-center gap-1.5 mb-1 text-[10.5px]', !pro && 'flex-row-reverse')}>
          <span className="font-semibold text-creme-dim">{persona ? personaTitle(persona) : name}</span>
          {persona?.occupation && <span className="text-creme-faint truncate max-w-[180px]">{persona.occupation}</span>}
        </div>
        <div className={clsx(
          'px-3.5 py-2.5 text-[13px] leading-relaxed text-creme-dim border',
          pro
            ? 'bg-semantic-green/[0.07] border-semantic-green/25 rounded-2xl rounded-bl-md'
            : 'bg-semantic-red/[0.07] border-semantic-red/25 rounded-2xl rounded-br-md',
        )}>
          {text ?? <TypingDots />}
        </div>
      </div>
    </div>
  );
}

function SideColumn({ side, ids, byId }: { side: Side; ids: string[]; byId: Map<string, SimulationPersona> }) {
  const pro = side === 'pro';
  return (
    <div className={clsx('rounded-xl border p-3 min-w-0', pro ? 'border-semantic-green/25 bg-semantic-green/[0.04]' : 'border-semantic-red/25 bg-semantic-red/[0.04]')}>
      <div className={clsx('flex items-center gap-1.5 mb-2.5 text-[10.5px] uppercase tracking-wider font-bold', pro ? 'text-semantic-green' : 'text-semantic-red')}>
        {pro ? <ThumbsUp size={11} /> : <ThumbsDown size={11} />} {pro ? 'A favor' : 'Contra'}
        <span className="font-mono opacity-70">{ids.length}</span>
      </div>
      <div className="space-y-2">
        {ids.map((id) => {
          const p = byId.get(id);
          if (!p) return null;
          return (
            <div key={id} className="flex items-center gap-2.5 min-w-0">
              <PersonaAvatar name={p.name} size={30} />
              <div className="flex-1 min-w-0">
                <div className="text-[12.5px] font-semibold text-creme truncate">{personaTitle(p)}</div>
                {personaTagline(p) && <div className="text-[10.5px] text-creme-faint truncate">{personaTagline(p)}</div>}
              </div>
              <StanceChip stance={p.stance} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

function DebateSetup({ personas, byId, topic, onTopic, perSide, onPerSide, preview, onShuffle, onStart, busy, error }: {
  personas: SimulationPersona[];
  byId: Map<string, SimulationPersona>;
  topic: string;
  onTopic: (v: string) => void;
  perSide: 3 | 6;
  onPerSide: (v: 3 | 6) => void;
  preview: DebateParticipant[];
  onShuffle: () => void;
  onStart: () => void;
  busy: boolean;
  error: string | null;
}) {
  const pro = preview.filter((p) => p.side === 'pro').map((p) => p.personaId);
  const contra = preview.filter((p) => p.side === 'contra').map((p) => p.personaId);
  const canStart = pro.length >= 2 && contra.length >= 2 && !busy;

  return (
    <div className="card p-5 space-y-4">
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-xl bg-brand/10 border border-brand/25 flex items-center justify-center shrink-0">
          <Swords size={16} className="text-brand-bright" />
        </div>
        <div>
          <h3 className="text-[14px] font-bold text-creme">Novo debate</h3>
          <p className="text-[12px] text-creme-faint leading-relaxed">
            Os mais favoráveis contra os mais críticos, em {DEBATE_ROUNDS} rodadas. No fim, veja quem mudou de ideia e qual argumento pesou.
          </p>
        </div>
      </div>

      <div className="grid md:grid-cols-[minmax(0,1fr)_auto] gap-3 items-end">
        <label className="block">
          <span className="block text-[10.5px] uppercase tracking-wider font-bold text-creme-faint mb-1">Tema (opcional)</span>
          <input
            value={topic}
            onChange={(e) => onTopic(e.target.value)}
            maxLength={300}
            placeholder="Ex: o preço é justo pra quem já resolve isso com planilha?"
            className="input !py-2 !text-[13px]"
          />
        </label>
        <div>
          <span className="block text-[10.5px] uppercase tracking-wider font-bold text-creme-faint mb-1">Tamanho</span>
          <div className="inline-flex p-0.5 rounded-[10px] bg-surface-2 border border-default">
            {([3, 6] as const).map((n) => (
              <button
                key={n}
                onClick={() => onPerSide(n)}
                className={clsx(
                  'px-3 py-1.5 rounded-lg text-[12px] font-semibold font-mono transition-colors',
                  perSide === n ? 'bg-surface-4 text-creme shadow-card' : 'text-creme-mute hover:text-creme',
                )}
              >
                {n} × {n}
              </button>
            ))}
          </div>
        </div>
      </div>

      {personas.length < 4 ? (
        <p className="text-[12px] text-creme-faint">São necessárias pelo menos 4 personas pra montar um debate.</p>
      ) : (
        <div className="grid md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] gap-3 items-center">
          <SideColumn side="pro" ids={pro} byId={byId} />
          <div className="hidden md:flex w-9 h-9 rounded-full bg-surface-3 border border-default items-center justify-center text-[11px] font-bold font-mono text-creme-mute">vs</div>
          <SideColumn side="contra" ids={contra} byId={byId} />
        </div>
      )}

      {personas.length >= 4 && (pro.length < 2 || contra.length < 2) && (
        <p className="text-[12px] text-semantic-amber">Faltam personas de um dos lados — o painel está muito concentrado numa opinião.</p>
      )}

      {error && (
        <div className="text-[12px] text-semantic-red bg-semantic-red/10 border border-semantic-red/30 rounded-md px-3 py-2 flex items-start gap-2">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" /> {error}
        </div>
      )}

      <div className="flex items-center gap-3 flex-wrap">
        <button onClick={onShuffle} disabled={busy || personas.length < 4} className="btn btn-ghost disabled:opacity-40">
          <Shuffle size={13} /> Trocar participantes
        </button>
        <span className="text-[11px] text-creme-faint">cada participante fala uma vez por rodada</span>
        <button onClick={onStart} disabled={!canStart} className="btn btn-accent ml-auto disabled:opacity-40 disabled:pointer-events-none">
          <Play size={13} /> Começar debate
        </button>
      </div>
    </div>
  );
}

function OutcomeCard({ debate, byId }: { debate: Debate; byId: Map<string, SimulationPersona> }) {
  const o = debate.outcome;
  if (!o) return null;
  const up = o.changes.filter((c) => c.toAttitude > c.fromAttitude).length;
  const down = o.changes.filter((c) => c.toAttitude < c.fromAttitude).length;
  const kept = debate.participants.length - o.changes.length;

  return (
    <div className="rounded-2xl border border-gold/30 bg-gradient-to-b from-gold/[0.07] to-surface-1 p-5 space-y-4 shadow-card animate-modal-in">
      <div className="flex items-center gap-2 flex-wrap">
        <Gavel size={15} className="text-gold-bright" />
        <h3 className="text-[14px] font-bold text-creme">Resultado do debate</h3>
        <span className="ml-auto text-[11px] font-mono text-creme-faint">
          {up > 0 && <span className="text-semantic-green">{up} mais {up === 1 ? 'favorável' : 'favoráveis'}</span>}
          {up > 0 && down > 0 && ' · '}
          {down > 0 && <span className="text-semantic-red">{down} mais {down === 1 ? 'crítico' : 'críticos'}</span>}
          {(up > 0 || down > 0) && ' · '}
          {kept} {kept === 1 ? 'manteve' : 'mantiveram'} a posição
        </span>
      </div>

      {o.summary && <p className="text-[13px] text-creme-dim leading-relaxed">{o.summary}</p>}

      {o.decisiveArgument && (
        <div className="rounded-xl border border-gold/30 bg-gold/[0.06] px-4 py-3">
          <div className="flex items-center gap-1.5 text-[10.5px] uppercase tracking-wider font-bold text-gold-bright mb-1">
            <Award size={12} /> Argumento decisivo
          </div>
          <p className="text-[14px] text-creme leading-relaxed">{o.decisiveArgument}</p>
        </div>
      )}

      <div className="grid md:grid-cols-2 gap-2">
        {o.strongestPro && (
          <div className="rounded-xl border border-default border-l-2 border-l-semantic-green bg-surface-2/60 px-3.5 py-3">
            <div className="text-[10.5px] uppercase tracking-wider font-bold text-semantic-green mb-1">Mais forte a favor</div>
            <p className="text-[12.5px] text-creme-dim leading-relaxed">{o.strongestPro}</p>
          </div>
        )}
        {o.strongestContra && (
          <div className="rounded-xl border border-default border-l-2 border-l-semantic-red bg-surface-2/60 px-3.5 py-3">
            <div className="text-[10.5px] uppercase tracking-wider font-bold text-semantic-red mb-1">Mais forte contra</div>
            <p className="text-[12.5px] text-creme-dim leading-relaxed">{o.strongestContra}</p>
          </div>
        )}
      </div>

      <div>
        <h4 className="text-[10.5px] uppercase tracking-wider font-bold text-creme-faint mb-2">Quem mudou de opinião</h4>
        {o.changes.length === 0 ? (
          <p className="text-[12.5px] text-creme-mute">Ninguém mudou de opinião — cada lado saiu com a posição que entrou.</p>
        ) : (
          <div className="grid md:grid-cols-2 gap-2">
            {o.changes.map((c) => {
              const p = byId.get(c.personaId);
              const better = c.toAttitude > c.fromAttitude;
              return (
                <div key={c.personaId} className="flex items-start gap-3 bg-surface-2/60 border border-default rounded-xl p-3">
                  <PersonaAvatar name={p?.name ?? '?'} size={32} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[12.5px] font-semibold text-creme mr-1">{p?.name ?? 'Persona'}</span>
                      <AttitudeChip attitude={c.fromAttitude} />
                      <ArrowRight size={12} className={better ? 'text-semantic-green' : 'text-semantic-red'} />
                      <AttitudeChip attitude={c.toAttitude} />
                      {better
                        ? <TrendingUp size={13} className="text-semantic-green ml-auto" />
                        : <TrendingDown size={13} className="text-semantic-red ml-auto" />}
                    </div>
                    {c.reason && <p className="text-[12px] text-creme-mute italic leading-snug mt-1.5">{c.reason}</p>}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function DebateView({ debate, byId, visible, pendingRound, error, onResume, onSkip }: {
  debate: Debate;
  byId: Map<string, SimulationPersona>;
  visible: number | null;
  pendingRound: number | null;
  error: string | null;
  onResume: (() => void) | null;
  onSkip: (() => void) | null;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const outcomeRef = useRef<HTMLDivElement>(null);
  const rounds = orderedRounds(debate);
  const total = totalTurns(debate);
  const shown = visible == null ? total : Math.min(visible, total);
  const revealing = shown < total;
  const sideOf = useMemo(() => new Map(debate.participants.map((p) => [p.personaId, p.side])), [debate.participants]);
  const ids = (side: Side) => debate.participants.filter((p) => p.side === side).map((p) => p.personaId);
  const { pro, contra } = sideCounts(debate.participants);

  const starts: number[] = [];
  rounds.reduce((acc, r) => { starts.push(acc); return acc + r.turns.length; }, 0);
  const roundsShown = rounds.filter((r, i) => starts[i] + r.turns.length <= shown).length;
  const revealingRound = revealing ? rounds.find((r, i) => shown >= starts[i] && shown < starts[i] + r.turns.length)?.round ?? null : null;
  const currentRound = revealingRound ?? pendingRound;
  const live = visible != null;
  const showOutcome = !!debate.outcome && !revealing;

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && live) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [shown, pendingRound, live]);

  const outcomeShownLive = useRef(false);
  useEffect(() => {
    if (!showOutcome || !live || outcomeShownLive.current) return;
    outcomeShownLive.current = true;
    outcomeRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [showOutcome, live]);

  const statusLabel = currentRound != null
    ? `Rodada ${currentRound} de ${DEBATE_ROUNDS}…`
    : debate.status === 'done' ? 'Debate concluído' : `Interrompido na rodada ${rounds.length + 1}`;

  return (
    <div className="space-y-3">
      <div className="card overflow-hidden">
        <div className="p-4 border-b border-default space-y-3">
          <div className="flex items-start gap-3 flex-wrap">
            <div className="min-w-0 flex-1">
              <div className="text-[10.5px] uppercase tracking-wider font-bold text-creme-faint mb-1 flex items-center gap-1.5">
                <Swords size={11} /> Debate · {pro} × {contra}
              </div>
              <h3 className="text-[16px] font-bold text-creme leading-snug">{debateTitle(debate)}</h3>
            </div>
            <div className="flex flex-col items-end gap-1.5">
              <RoundProgress done={roundsShown} current={currentRound} />
              <span className={clsx(
                'text-[11px] font-mono',
                currentRound != null ? 'text-brand-bright' : debate.status === 'done' ? 'text-creme-faint' : 'text-semantic-amber',
              )}>
                {statusLabel}
              </span>
            </div>
          </div>
          <div className="grid md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] gap-2 items-center">
            <SideStrip side="pro" ids={ids('pro')} byId={byId} />
            <span className="hidden md:block text-[10.5px] font-bold font-mono text-creme-faint px-1">vs</span>
            <SideStrip side="contra" ids={ids('contra')} byId={byId} />
          </div>
        </div>

        <div ref={scrollRef} className="max-h-[60vh] overflow-y-auto px-4 py-4 space-y-3.5 bg-surface-0/20">
          {rounds.map((r, i) => {
            const start = starts[i];
            const visibleHere = Math.max(0, Math.min(r.turns.length, shown - start));
            const typingHere = revealing && shown >= start && shown < start + r.turns.length;
            if (visibleHere === 0 && !typingHere) return null;
            const next: DebateTurn | null = typingHere ? r.turns[shown - start] : null;
            return (
              <div key={r.round} className="space-y-3.5">
                <div className="flex items-center gap-3 pt-1">
                  <span className="h-px flex-1 bg-surface-4" />
                  <span className="text-[10.5px] uppercase tracking-wider font-bold text-creme-faint">
                    Rodada {r.round} · {ROUND_LABEL[r.round - 1] ?? ''}
                  </span>
                  <span className="h-px flex-1 bg-surface-4" />
                </div>
                {r.turns.slice(0, visibleHere).map((t, j) => (
                  <TurnBubble key={j} persona={byId.get(t.personaId)} side={sideOf.get(t.personaId) ?? 'pro'} text={t.text} />
                ))}
                {next && <TurnBubble persona={byId.get(next.personaId)} side={sideOf.get(next.personaId) ?? 'pro'} text={null} />}
              </div>
            );
          })}

          {!revealing && pendingRound != null && (
            <div className="flex flex-col items-center gap-2 py-6 text-center animate-modal-in">
              <TypingDots />
              <div className="text-[13px] font-semibold text-creme">Rodada {pendingRound} de {DEBATE_ROUNDS}…</div>
              <div className="text-[11.5px] text-creme-faint">
                {pendingRound === 1 ? 'As personas estão formulando os argumentos de abertura' : 'Cada um está respondendo ao que o outro lado disse'}
              </div>
            </div>
          )}

          {!revealing && pendingRound == null && total === 0 && (
            <div className="py-8 text-center text-[12px] text-creme-faint">Nenhuma fala registrada.</div>
          )}

          {error && (
            <div className="text-[12px] text-semantic-red bg-semantic-red/10 border border-semantic-red/30 rounded-md px-3 py-2 flex items-start gap-2">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" /> {error}
            </div>
          )}
        </div>

        {(onSkip && revealing) || onResume ? (
          <div className="px-4 py-2.5 border-t border-default flex items-center gap-2">
            {onSkip && revealing && (
              <button onClick={onSkip} className="text-[11.5px] text-creme-mute hover:text-creme inline-flex items-center gap-1">
                <FastForward size={12} /> mostrar tudo
              </button>
            )}
            {onResume && (
              <button onClick={onResume} className="btn btn-ghost ml-auto">
                <RotateCcw size={12} /> Continuar da rodada {rounds.length + 1}
              </button>
            )}
          </div>
        ) : null}
      </div>

      {showOutcome && <div ref={outcomeRef}><OutcomeCard debate={debate} byId={byId} /></div>}
    </div>
  );
}

function SideStrip({ side, ids, byId }: { side: Side; ids: string[]; byId: Map<string, SimulationPersona> }) {
  const pro = side === 'pro';
  return (
    <div className={clsx('flex items-center gap-2 min-w-0', !pro && 'md:flex-row-reverse')}>
      <span className={clsx('text-[10.5px] uppercase tracking-wider font-bold shrink-0', pro ? 'text-semantic-green' : 'text-semantic-red')}>
        {pro ? 'A favor' : 'Contra'}
      </span>
      <div className={clsx('flex -space-x-1', !pro && 'md:flex-row-reverse md:space-x-reverse')}>
        {ids.map((id) => {
          const p = byId.get(id);
          return (
            <span key={id} title={p ? `${personaTitle(p)} · ${personaTagline(p)}` : undefined} className="rounded-full ring-2 ring-surface-1">
              <PersonaAvatar name={p?.name ?? '?'} size={24} />
            </span>
          );
        })}
      </div>
    </div>
  );
}

export function DebateTab({ sim, personas }: { sim: SimulationResult; personas: SimulationPersona[] }) {
  const [debates, setDebates] = useState<Debate[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Debate | null>(null);
  const [topic, setTopic] = useState('');
  const [perSide, setPerSide] = useState<3 | 6>(3);
  const [seed, setSeed] = useState(() => sim.panel?.config.seed ?? 11);
  const [pending, setPending] = useState<{ debateId: string; round: number } | null>(null);
  const [error, setError] = useState<{ debateId: string; message: string } | null>(null);
  const [liveId, setLiveId] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(0);
  const activeSim = useRef<string | null>(null);

  const byId = useMemo(() => new Map(personas.map((p) => [p.id, p])), [personas]);
  const preview = useMemo(() => pickDebateParticipants(personas, perSide, seed), [personas, perSide, seed]);

  useEffect(() => {
    let alive = true;
    activeSim.current = sim.id;
    setDebates([]);
    setActiveId(null);
    setLiveId(null);
    setLoadingList(true);
    listDebates(sim.id)
      .then((ds) => { if (alive) { setDebates(ds); setActiveId((cur) => cur ?? ds[0]?.id ?? null); } })
      .catch(() => { /* sem histórico */ })
      .finally(() => { if (alive) setLoadingList(false); });
    return () => { alive = false; activeSim.current = null; };
  }, [sim.id]);

  const live = liveId ? debates.find((d) => d.id === liveId) ?? null : null;
  const liveTurns = useMemo(() => (live ? orderedRounds(live).reduce<DebateTurn[]>((acc, r) => acc.concat(r.turns), []) : []), [live]);

  // Revela as falas uma a uma, com "digitando…" proporcional ao tamanho da fala.
  useEffect(() => {
    if (revealed >= liveTurns.length) return;
    const next = liveTurns[revealed];
    const t = window.setTimeout(() => setRevealed((n) => n + 1), Math.min(2000, 700 + next.text.length * 4));
    return () => window.clearTimeout(t);
  }, [revealed, liveTurns]);

  const upsert = (d: Debate) => setDebates((prev) => [d, ...prev.filter((x) => x.id !== d.id)].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));

  const continueRounds = async (start: Debate, sid: string) => {
    let d = start;
    for (let r = d.rounds.length + 1; r <= DEBATE_ROUNDS; r++) {
      setPending({ debateId: d.id, round: r });
      d = await debateRound(d.id, r);
      if (activeSim.current !== sid) return;
      upsert(d);
    }
  };

  const start = async () => {
    if (pending) return;
    const sid = sim.id;
    const cleanTopic = topic.trim() || null;
    const participants = preview;
    setError(null);
    setDraft({ id: DRAFT_ID, simulationId: sid, topic: cleanTopic, participants, rounds: [], outcome: null, status: 'running', createdAt: new Date().toISOString() });
    setActiveId(DRAFT_ID);
    setPending({ debateId: DRAFT_ID, round: 1 });
    setLiveId(null);
    setRevealed(0);
    let created: Debate | null = null;
    try {
      created = await startDebate(sid, participants, cleanTopic);
      if (activeSim.current !== sid) return;
      const first = created;
      upsert(first);
      setDraft(null);
      setRevealed(0);
      setLiveId(first.id);
      setActiveId((cur) => (cur === DRAFT_ID ? first.id : cur));
      setTopic('');
      await continueRounds(first, sid);
    } catch (e) {
      if (activeSim.current !== sid) return;
      const failedId = created?.id ?? DRAFT_ID;
      setError({ debateId: failedId, message: (e as Error).message });
      if (!created) { setDraft(null); setActiveId(null); }
    } finally {
      if (activeSim.current === sid) setPending(null);
    }
  };

  const resume = async (d: Debate) => {
    if (pending) return;
    const sid = sim.id;
    setError(null);
    setLiveId(d.id);
    setRevealed(totalTurns(d));
    try {
      await continueRounds(d, sid);
    } catch (e) {
      if (activeSim.current === sid) setError({ debateId: d.id, message: (e as Error).message });
    } finally {
      if (activeSim.current === sid) setPending(null);
    }
  };

  const active = activeId === DRAFT_ID ? draft : debates.find((d) => d.id === activeId) ?? null;
  const busy = pending != null;

  return (
    <div className="grid lg:grid-cols-[minmax(0,1fr)_290px] gap-3 items-start">
      <div className="min-w-0">
        {active ? (
          <DebateView
            key={active.id}
            debate={active}
            byId={byId}
            visible={active.id === liveId ? revealed : null}
            pendingRound={pending?.debateId === active.id ? pending.round : null}
            error={error?.debateId === active.id ? error.message : null}
            onResume={!busy && active.status !== 'done' && active.rounds.length < DEBATE_ROUNDS && active.id !== DRAFT_ID ? () => resume(active) : null}
            onSkip={active.id === liveId ? () => setRevealed(liveTurns.length) : null}
          />
        ) : loadingList ? (
          <div className="card p-10 flex items-center justify-center text-[12px] text-creme-faint gap-2">
            <Loader2 size={13} className="animate-spin" /> carregando debates…
          </div>
        ) : (
          <DebateSetup
            personas={personas}
            byId={byId}
            topic={topic}
            onTopic={setTopic}
            perSide={perSide}
            onPerSide={setPerSide}
            preview={preview}
            onShuffle={() => setSeed((s) => s + 1)}
            onStart={start}
            busy={busy}
            error={error?.debateId === DRAFT_ID ? error.message : null}
          />
        )}
      </div>

      <aside className="card overflow-hidden lg:sticky lg:top-3">
        <div className="px-3.5 py-3 border-b border-default flex items-center gap-2">
          <History size={13} className="text-creme-mute" />
          <h3 className="text-[12.5px] font-bold text-creme">Debates</h3>
          <span className="text-[10.5px] font-mono text-creme-faint">{debates.length}</span>
          <button
            onClick={() => setActiveId(null)}
            className={clsx(
              'ml-auto inline-flex items-center gap-1 text-[11.5px] font-semibold px-2 py-0.5 rounded-full border transition-colors',
              activeId == null ? 'bg-brand/15 border-brand/45 text-brand-bright' : 'border-default text-creme-mute hover:text-creme hover:border-hover',
            )}
          >
            <Plus size={11} /> Novo
          </button>
        </div>
        <div className="max-h-[calc(100vh-260px)] overflow-y-auto p-2 space-y-1.5">
          {draft && (
            <HistoryItem debate={draft} active={activeId === DRAFT_ID} live onClick={() => setActiveId(DRAFT_ID)} />
          )}
          {loadingList ? (
            <div className="py-6 text-center text-[12px] text-creme-faint inline-flex w-full justify-center items-center gap-2">
              <Loader2 size={12} className="animate-spin" /> carregando…
            </div>
          ) : debates.length === 0 && !draft ? (
            <div className="py-6 px-3 text-center text-[12px] text-creme-faint leading-relaxed">
              Os debates aparecem aqui. Um {perSide}×{perSide} leva cerca de um minuto.
            </div>
          ) : debates.map((d) => (
            <HistoryItem
              key={d.id}
              debate={d}
              active={activeId === d.id}
              live={pending?.debateId === d.id || (d.id === liveId && revealed < liveTurns.length)}
              onClick={() => setActiveId(d.id)}
            />
          ))}
        </div>
      </aside>
    </div>
  );
}

function HistoryItem({ debate: d, active, live, onClick }: { debate: Debate; active: boolean; live: boolean; onClick: () => void }) {
  const { pro, contra } = sideCounts(d.participants);
  const status = live
    ? { label: 'ao vivo', cls: 'chip-green' }
    : d.status === 'done'
      ? { label: 'concluído', cls: 'chip-muted' }
      : { label: 'interrompido', cls: 'chip-amber' };
  return (
    <button
      onClick={onClick}
      className={clsx(
        'w-full text-left p-2.5 rounded-lg border transition-colors',
        active ? 'bg-brand/10 border-brand/35' : 'bg-surface-1 border-default hover:border-hover hover:bg-surface-hover',
      )}
    >
      <p className={clsx('text-[12px] leading-snug line-clamp-2', active ? 'text-creme' : 'text-creme-dim')}>{debateTitle(d)}</p>
      <div className="flex items-center gap-1.5 mt-1.5 text-[10px] font-mono text-creme-faint">
        <span className={clsx('chip !text-[9.5px] !px-1.5 !py-0', status.cls, live && 'animate-pulse')}>{status.label}</span>
        <span>{pro}×{contra}</span>
        {d.outcome && <span>· {d.outcome.changes.length} {d.outcome.changes.length === 1 ? 'mudou' : 'mudaram'}</span>}
        <span className="ml-auto">{fmtWhen(d.createdAt)}</span>
      </div>
    </button>
  );
}
