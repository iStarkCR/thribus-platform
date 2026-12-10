import { useEffect, useMemo, useRef, useState } from 'react';
import { clsx } from 'clsx';
import { MessagesSquare, Send, Loader2, Shuffle, X, Filter, History, AlertTriangle, Lightbulb } from 'lucide-react';
import {
  STANCE_LABEL, INTENT_LABEL, REGION_LABEL,
  type GroupAnswer, type GroupQuestion, type PersonaFilter, type SimulationPersona,
} from '@/lib/ideaSimModel';
import { askGroup, listQuestions, type SimulationResult } from '@/services/ideaSimulator';
import { filterPersonas, sentimentOf, stratifiedSample, fmtPct, fmtBRL } from '@/lib/ideaSimMetrics';
import { PersonaAvatar, StackedBar, HBars } from './charts';
import { personaTitle, personaTagline, fmtPrice, bandText } from './PersonaProfile';

const MAX_GROUP = 30;

type GroupMode = 'preset' | 'all' | 'positive' | 'negative' | 'skeptic' | 'segment';
type AnswerStance = GroupAnswer['answerStance'];

const ANSWER_META: Record<AnswerStance, { label: string; chip: string; text: string }> = {
  sim: { label: 'Sim', chip: 'chip-green', text: 'text-semantic-green' },
  depende: { label: 'Depende', chip: 'chip-amber', text: 'text-semantic-amber' },
  nao: { label: 'Não', chip: 'chip-red', text: 'text-semantic-red' },
};
const ANSWER_ORDER: AnswerStance[] = ['sim', 'depende', 'nao'];

const SENTIMENT_LABEL = { positive: 'positivos', neutral: 'neutros', negative: 'negativos' } as const;

const fmtWhen = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

function answerCounts(answers: GroupAnswer[]) {
  const c: Record<AnswerStance, number> = { sim: 0, depende: 0, nao: 0 };
  answers.forEach((a) => { c[a.answerStance] += 1; });
  const total = answers.length;
  const pct = (n: number) => (total ? Math.round((n / total) * 1000) / 10 : 0);
  return { c, total, pct: { sim: pct(c.sim), depende: pct(c.depende), nao: pct(c.nao) } };
}

function describeFilter(f: PersonaFilter | null, segLabel: (k: string) => string): string {
  if (!f) return 'grupo escolhido';
  const parts: string[] = [];
  if (f.sentiments?.length) parts.push(f.sentiments.map((s) => SENTIMENT_LABEL[s]).join(' e '));
  if (f.stances?.length) parts.push(f.stances.map((s) => STANCE_LABEL[s]).join(', '));
  if (f.segments?.length) parts.push(f.segments.map(segLabel).join(', '));
  if (f.bands?.length) parts.push(f.bands.map(bandText).join(', '));
  if (f.regions?.length) parts.push(f.regions.map((r) => REGION_LABEL[r]).join(', '));
  if (f.intents?.length) parts.push(f.intents.map((i) => INTENT_LABEL[i].toLowerCase()).join(', '));
  if (f.ageMin != null || f.ageMax != null) parts.push(f.ageMax != null && f.ageMax < 120 ? `${f.ageMin ?? 18}–${f.ageMax} anos` : `${f.ageMin}+ anos`);
  if (f.wtpMin != null || f.wtpMax != null) parts.push(`pagaria ${f.wtpMin != null ? `≥ ${fmtBRL(f.wtpMin)}` : ''}${f.wtpMin != null && f.wtpMax != null ? ' e ' : ''}${f.wtpMax != null ? `≤ ${fmtBRL(f.wtpMax)}` : ''}`);
  if (f.search) parts.push(`“${f.search}”`);
  return parts.length ? parts.join(' · ') : 'todos';
}

function AvatarStack({ personas, max = 12, pulse }: { personas: SimulationPersona[]; max?: number; pulse?: boolean }) {
  const shown = personas.slice(0, max);
  return (
    <div className="flex items-center">
      <div className="flex -space-x-1.5">
        {shown.map((p, i) => (
          <span
            key={p.id}
            title={p.name}
            className={clsx('rounded-full ring-2 ring-surface-1', pulse && 'animate-pulse')}
            style={pulse ? { animationDelay: `${i * 90}ms` } : undefined}
          >
            <PersonaAvatar name={p.name} size={26} />
          </span>
        ))}
      </div>
      {personas.length > max && (
        <span className="ml-2 text-[11px] font-mono text-creme-faint">+{personas.length - max}</span>
      )}
    </div>
  );
}

function ShortcutChip({ active, onClick, label, count, disabled }: { active: boolean; onClick: () => void; label: string; count: number; disabled?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled || count === 0}
      className={clsx(
        'inline-flex items-center gap-1.5 text-[12px] font-semibold px-2.5 py-1 rounded-full border transition-colors disabled:opacity-40 disabled:pointer-events-none',
        active ? 'bg-brand/15 border-brand/45 text-brand-bright' : 'bg-surface-2 border-default text-creme-mute hover:text-creme hover:border-hover',
      )}
    >
      {label}
      <span className="font-mono text-[10.5px] opacity-70 tabular-nums">{count}</span>
    </button>
  );
}

function QuestionResult({ q, byId, segLabel }: { q: GroupQuestion; byId: Map<string, SimulationPersona>; segLabel: (k: string) => string }) {
  const [tab, setTab] = useState<AnswerStance | 'all'>('all');
  const { c, total, pct } = answerCounts(q.answers);
  const answers = q.answers
    .filter((a) => tab === 'all' || a.answerStance === tab)
    .slice()
    .sort((a, b) => ANSWER_ORDER.indexOf(a.answerStance) - ANSWER_ORDER.indexOf(b.answerStance));

  const bySegment = useMemo(() => {
    const groups = new Map<string, { n: number; sim: number }>();
    q.answers.forEach((a) => {
      const seg = byId.get(a.personaId)?.segment;
      if (!seg) return;
      const g = groups.get(seg) ?? { n: 0, sim: 0 };
      g.n += 1;
      if (a.answerStance === 'sim') g.sim += 1;
      groups.set(seg, g);
    });
    return Array.from(groups.entries())
      .map(([key, g]) => ({ key, label: `${segLabel(key)} (${g.n})`, count: g.sim, pct: Math.round((g.sim / g.n) * 1000) / 10 }))
      .sort((a, b) => b.pct - a.pct);
  }, [q.answers, byId, segLabel]);

  return (
    <div className="card p-5 space-y-5 animate-modal-in">
      <div>
        <div className="text-[10.5px] uppercase tracking-wider font-bold text-creme-faint mb-1.5 flex items-center gap-2 flex-wrap">
          Pergunta ao grupo
          <span className="normal-case tracking-normal font-mono font-normal">· {fmtWhen(q.createdAt)} · {total} respostas · {describeFilter(q.filter, segLabel)}</span>
        </div>
        <h3 className="text-[17px] font-bold text-creme leading-snug">“{q.question}”</h3>
      </div>

      {total > 0 && (
        <div className="space-y-2.5">
          <StackedBar
            height={22}
            parts={[
              { label: 'Sim', value: pct.sim, tone: 'green' },
              { label: 'Depende', value: pct.depende, tone: 'amber' },
              { label: 'Não', value: pct.nao, tone: 'red' },
            ]}
          />
          <div className="grid grid-cols-3 gap-2">
            {ANSWER_ORDER.map((k) => (
              <div key={k} className="bg-surface-2/60 border border-default rounded-xl px-3 py-2">
                <div className="text-[10px] uppercase tracking-wider font-bold text-creme-faint">{ANSWER_META[k].label}</div>
                <div className="flex items-baseline gap-1.5 mt-0.5">
                  <span className={clsx('text-[20px] font-bold font-mono tabular-nums leading-none', ANSWER_META[k].text)}>{fmtPct(pct[k])}</span>
                  <span className="text-[11px] font-mono text-creme-faint">{c[k]} de {total}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {q.summary && (
        <div className={clsx('grid gap-4', q.summary.key_points.length > 0 && 'md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]')}>
          <div>
            <h4 className="text-[10.5px] uppercase tracking-wider font-bold text-creme-faint mb-1.5">Resumo</h4>
            <p className="text-[13px] text-creme-dim leading-relaxed">{q.summary.text}</p>
          </div>
          {q.summary.key_points.length > 0 && (
            <div>
              <h4 className="text-[10.5px] uppercase tracking-wider font-bold text-creme-faint mb-1.5">Pontos-chave</h4>
              <ul className="space-y-1.5">
                {q.summary.key_points.map((k, i) => (
                  <li key={i} className="text-[12.5px] text-creme-mute leading-snug flex items-start gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-brand-bright mt-1.5 shrink-0" />
                    {k}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {bySegment.length > 1 && (
        <div>
          <h4 className="text-[10.5px] uppercase tracking-wider font-bold text-creme-faint mb-2">“Sim” por segmento</h4>
          <HBars items={bySegment} tone="green" max={100} />
        </div>
      )}

      <div>
        <div className="flex items-center gap-1 mb-2.5 flex-wrap">
          <h4 className="text-[10.5px] uppercase tracking-wider font-bold text-creme-faint mr-2">Respostas</h4>
          {(['all', ...ANSWER_ORDER] as const).map((k) => (
            <button
              key={k}
              onClick={() => setTab(k)}
              className={clsx(
                'text-[11.5px] font-semibold px-2.5 py-0.5 rounded-full border transition-colors',
                tab === k ? 'bg-surface-4 border-hover text-creme' : 'border-transparent text-creme-faint hover:text-creme',
              )}
            >
              {k === 'all' ? 'Todas' : ANSWER_META[k].label}
              <span className="ml-1 font-mono text-[10px] opacity-70">{k === 'all' ? total : c[k]}</span>
            </button>
          ))}
        </div>
        <div className="grid md:grid-cols-2 gap-2">
          {answers.map((a) => {
            const p = byId.get(a.personaId);
            const meta = ANSWER_META[a.answerStance];
            return (
              <div key={a.personaId} className="bg-surface-2/60 border border-default rounded-xl p-3 flex gap-2.5">
                <PersonaAvatar name={p?.name ?? '?'} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[12.5px] font-semibold text-creme truncate">{p ? personaTitle(p) : 'Persona'}</span>
                    <span className={clsx('chip !text-[10px] !px-1.5 ml-auto shrink-0', meta.chip)}>{meta.label}</span>
                  </div>
                  {p && personaTagline(p) && <div className="text-[10.5px] text-creme-faint truncate">{personaTagline(p)}</div>}
                  <p className="text-[12.5px] text-creme-dim leading-relaxed mt-1.5">{a.answer}</p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function QuestionsTab({ sim, personas, preset, onPresetConsumed }: {
  sim: SimulationResult;
  personas: SimulationPersona[];
  preset: { personaIds: string[]; filter: PersonaFilter } | null;
  onPresetConsumed(): void;
}) {
  const [question, setQuestion] = useState('');
  const [mode, setMode] = useState<GroupMode>('all');
  const [segKey, setSegKey] = useState('');
  const [localPreset, setLocalPreset] = useState<{ personaIds: string[]; filter: PersonaFilter } | null>(null);
  const [salt, setSalt] = useState(0);
  const [questions, setQuestions] = useState<GroupQuestion[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ question: string; group: SimulationPersona[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const activeSim = useRef<string | null>(null);

  useEffect(() => {
    let alive = true;
    activeSim.current = sim.id;
    setQuestions([]);
    setSelectedId(null);
    setLoadingList(true);
    listQuestions(sim.id)
      .then((qs) => { if (alive) { setQuestions(qs); setSelectedId((cur) => cur ?? qs[0]?.id ?? null); } })
      .catch(() => { /* sem histórico */ })
      .finally(() => { if (alive) setLoadingList(false); });
    return () => { alive = false; activeSim.current = null; };
  }, [sim.id]);

  useEffect(() => {
    if (!preset) return;
    setLocalPreset(preset);
    setMode('preset');
    setSalt(0);
    onPresetConsumed();
    textRef.current?.focus();
  }, [preset, onPresetConsumed]);

  const byId = useMemo(() => new Map(personas.map((p) => [p.id, p])), [personas]);

  const segOptions = useMemo(() => {
    const panelSegs = sim.panel?.config.segments ?? [];
    const counts = new Map<string, number>();
    personas.forEach((p) => { if (p.segment) counts.set(p.segment, (counts.get(p.segment) ?? 0) + 1); });
    return Array.from(counts.entries()).map(([key, n]) => ({ key, n, label: panelSegs.find((s) => s.key === key)?.label ?? key }));
  }, [personas, sim.panel]);

  const segLabelMap = useMemo(() => new Map(segOptions.map((s) => [s.key, s.label])), [segOptions]);
  const segLabel = useMemo(() => (k: string) => segLabelMap.get(k) ?? k, [segLabelMap]);

  const counts = useMemo(() => {
    let positive = 0, negative = 0, skeptic = 0;
    personas.forEach((p) => {
      const s = sentimentOf(p);
      if (s === 'positive') positive += 1;
      if (s === 'negative') negative += 1;
      if (p.stance === 'skeptical') skeptic += 1;
    });
    return { all: personas.length, positive, negative, skeptic };
  }, [personas]);

  const group = useMemo(() => {
    if (mode === 'preset' && localPreset) {
      const ids = new Set(localPreset.personaIds);
      return { filter: localPreset.filter, pool: personas.filter((p) => ids.has(p.id)) };
    }
    const filter: PersonaFilter =
      mode === 'positive' ? { sentiments: ['positive'] }
        : mode === 'negative' ? { sentiments: ['negative'] }
          : mode === 'skeptic' ? { stances: ['skeptical'] }
            : mode === 'segment' && segKey ? { segments: [segKey] }
              : {};
    return { filter, pool: filterPersonas(personas, filter) };
  }, [mode, localPreset, segKey, personas]);

  const seed = (sim.panel?.config.seed ?? 7) + salt * 7919;
  const sample = useMemo(
    () => (group.pool.length > MAX_GROUP ? stratifiedSample(group.pool, MAX_GROUP, seed) : group.pool),
    [group.pool, seed],
  );

  const suggestions = useMemo(() => {
    const b = sim.brief;
    const out: string[] = [];
    if (b?.price_brl) out.push(`Você pagaria ${fmtPrice(b.price_brl, b.price_unit ?? 'mes')} por isso?`);
    out.push('O que te faria trocar o que você usa hoje por isso?');
    out.push('Qual o maior motivo pra você não usar?');
    out.push('Onde você esperaria ouvir falar disso pela primeira vez?');
    return out;
  }, [sim.brief]);

  const pick = (m: GroupMode) => { setMode(m); setSalt(0); };

  const submit = async () => {
    const text = question.trim();
    if (!text || sample.length === 0 || asking) return;
    const sid = sim.id;
    setError(null);
    setAsking({ question: text, group: sample });
    try {
      const q = await askGroup(sid, sample.map((p) => p.id), text, group.filter);
      if (activeSim.current !== sid) return;
      setQuestions((prev) => [q, ...prev.filter((x) => x.id !== q.id)]);
      setSelectedId(q.id);
      setQuestion('');
    } catch (e) {
      if (activeSim.current === sid) setError((e as Error).message);
    } finally {
      if (activeSim.current === sid) setAsking(null);
    }
  };

  const selected = questions.find((q) => q.id === selectedId) ?? null;

  return (
    <div className="grid lg:grid-cols-[minmax(0,1fr)_300px] gap-3 items-start">
      <div className="space-y-3 min-w-0">
        <div className="card p-4 space-y-3.5">
          <div className="flex items-center gap-2">
            <MessagesSquare size={15} className="text-brand-bright" />
            <h3 className="text-[13px] font-bold text-creme">Perguntar ao grupo</h3>
            <span className="text-[11px] text-creme-faint">· até {MAX_GROUP} personas respondem em personagem</span>
          </div>

          <div>
            <textarea
              ref={textRef}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(); }}
              maxLength={1000}
              rows={2}
              disabled={!!asking}
              placeholder="Ex: Você trocaria o que usa hoje por isso? O que precisaria ter?"
              className="textarea !min-h-[64px] !text-[13.5px]"
            />
            <div className="flex items-center gap-1.5 mt-2 flex-wrap">
              <Lightbulb size={11} className="text-gold-bright shrink-0" />
              {suggestions.map((s) => (
                <button
                  key={s}
                  onClick={() => { setQuestion(s); textRef.current?.focus(); }}
                  disabled={!!asking}
                  className="text-[11.5px] px-2.5 py-0.5 rounded-full border border-default bg-surface-2 text-creme-mute hover:text-creme hover:border-hover transition-colors disabled:opacity-40"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="text-[10.5px] uppercase tracking-wider font-bold text-creme-faint mb-1.5">Quem responde</div>
            <div className="flex items-center gap-1.5 flex-wrap">
              {localPreset && (
                <span className={clsx(
                  'inline-flex items-center gap-1.5 text-[12px] font-semibold pl-2.5 pr-1 py-1 rounded-full border transition-colors',
                  mode === 'preset' ? 'bg-brand/15 border-brand/45 text-brand-bright' : 'bg-surface-2 border-default text-creme-mute',
                )}>
                  <button onClick={() => pick('preset')} className="inline-flex items-center gap-1.5">
                    <Filter size={11} /> Filtro da aba Personas
                    <span className="font-mono text-[10.5px] opacity-70">{localPreset.personaIds.length}</span>
                  </button>
                  <button
                    onClick={() => { setLocalPreset(null); if (mode === 'preset') pick('all'); }}
                    className="p-0.5 rounded-full hover:bg-surface-4"
                    aria-label="Remover filtro"
                  >
                    <X size={11} />
                  </button>
                </span>
              )}
              <ShortcutChip active={mode === 'all'} onClick={() => pick('all')} label="Todos" count={counts.all} />
              <ShortcutChip active={mode === 'positive'} onClick={() => pick('positive')} label="Positivos" count={counts.positive} />
              <ShortcutChip active={mode === 'negative'} onClick={() => pick('negative')} label="Negativos" count={counts.negative} />
              <ShortcutChip active={mode === 'skeptic'} onClick={() => pick('skeptic')} label="Céticos" count={counts.skeptic} />
              {segOptions.length > 1 && (
                <select
                  value={mode === 'segment' ? segKey : ''}
                  onChange={(e) => { setSegKey(e.target.value); pick(e.target.value ? 'segment' : 'all'); }}
                  className={clsx(
                    'text-[12px] font-semibold px-2.5 py-1 rounded-full border focus:outline-none cursor-pointer max-w-[220px]',
                    mode === 'segment' ? 'bg-brand/15 border-brand/45 text-brand-bright' : 'bg-surface-2 border-default text-creme-mute',
                  )}
                >
                  <option value="">Por segmento…</option>
                  {segOptions.map((s) => <option key={s.key} value={s.key}>{s.label} ({s.n})</option>)}
                </select>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3 flex-wrap pt-0.5">
            <AvatarStack personas={sample} />
            <span className="text-[11.5px] text-creme-faint">
              {group.pool.length > MAX_GROUP
                ? <>amostra de <b className="text-creme-mute font-mono">{sample.length}</b> de {group.pool.length} · estratificada por segmento e sentimento</>
                : <><b className="text-creme-mute font-mono">{sample.length}</b> {sample.length === 1 ? 'persona' : 'personas'}</>}
            </span>
            {group.pool.length > MAX_GROUP && (
              <button
                onClick={() => setSalt((s) => s + 1)}
                disabled={!!asking}
                className="text-[11.5px] text-creme-mute hover:text-creme inline-flex items-center gap-1 disabled:opacity-40"
              >
                <Shuffle size={11} /> outra amostra
              </button>
            )}
            <button
              onClick={submit}
              disabled={!question.trim() || sample.length === 0 || !!asking}
              className="btn btn-accent ml-auto disabled:opacity-40 disabled:pointer-events-none"
            >
              {asking ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
              {asking ? 'Perguntando…' : `Perguntar a ${sample.length}`}
            </button>
          </div>

          {error && (
            <div className="text-[12px] text-semantic-red bg-semantic-red/10 border border-semantic-red/30 rounded-md px-3 py-2 flex items-start gap-2">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" /> {error}
            </div>
          )}
        </div>

        {asking ? (
          <div className="card p-6 flex flex-col items-center text-center gap-3 animate-modal-in">
            <AvatarStack personas={asking.group} max={16} pulse />
            <div className="text-[13px] text-creme font-semibold">Ouvindo {asking.group.length} personas…</div>
            <p className="text-[12px] text-creme-faint max-w-md">“{asking.question}”</p>
            <div className="flex gap-1">{[0, 160, 320].map((d) => <span key={d} className="typing-dot" style={{ animationDelay: `${d}ms` }} />)}</div>
          </div>
        ) : selected ? (
          <QuestionResult key={selected.id} q={selected} byId={byId} segLabel={segLabel} />
        ) : !loadingList && (
          <div className="card p-10 flex flex-col items-center text-center gap-2">
            <MessagesSquare size={26} className="text-creme-faint opacity-60" />
            <p className="text-[13px] text-creme-mute font-semibold">Nenhuma pergunta ainda</p>
            <p className="text-[12px] text-creme-faint max-w-sm leading-relaxed">
              Teste um ângulo específico — preço, canal, uma feature — com o painel inteiro ou só com quem rejeitou a ideia.
            </p>
          </div>
        )}
      </div>

      <aside className="card overflow-hidden lg:sticky lg:top-3">
        <div className="px-3.5 py-3 border-b border-default flex items-center gap-2">
          <History size={13} className="text-creme-mute" />
          <h3 className="text-[12.5px] font-bold text-creme">Histórico</h3>
          <span className="text-[10.5px] font-mono text-creme-faint">{questions.length}</span>
        </div>
        <div className="max-h-[calc(100vh-260px)] overflow-y-auto p-2 space-y-1.5">
          {loadingList ? (
            <div className="py-6 text-center text-[12px] text-creme-faint inline-flex w-full justify-center items-center gap-2">
              <Loader2 size={12} className="animate-spin" /> carregando…
            </div>
          ) : questions.length === 0 ? (
            <div className="py-6 text-center text-[12px] text-creme-faint">As perguntas feitas aparecem aqui.</div>
          ) : questions.map((q) => {
            const { pct } = answerCounts(q.answers);
            const active = q.id === selectedId && !asking;
            return (
              <button
                key={q.id}
                onClick={() => setSelectedId(q.id)}
                className={clsx(
                  'w-full text-left p-2.5 rounded-lg border transition-colors',
                  active ? 'bg-brand/10 border-brand/35' : 'bg-surface-1 border-default hover:border-hover hover:bg-surface-hover',
                )}
              >
                <p className={clsx('text-[12px] leading-snug line-clamp-2', active ? 'text-creme' : 'text-creme-dim')}>{q.question}</p>
                <div className="flex h-1 rounded-full overflow-hidden mt-2 bg-surface-3">
                  <span className="bg-semantic-green" style={{ width: `${pct.sim}%` }} />
                  <span className="bg-semantic-amber" style={{ width: `${pct.depende}%` }} />
                  <span className="bg-semantic-red" style={{ width: `${pct.nao}%` }} />
                </div>
                <div className="flex items-center gap-2 mt-1.5 text-[10px] font-mono text-creme-faint">
                  <span className="text-semantic-green">{fmtPct(pct.sim)} sim</span>
                  <span>· {q.answers.length} resp.</span>
                  <span className="ml-auto">{fmtWhen(q.createdAt)}</span>
                </div>
              </button>
            );
          })}
        </div>
      </aside>
    </div>
  );
}
