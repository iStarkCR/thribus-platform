/**
 * Seletor de modelo DENTRO da conversa: um badge por motor (Claude e GPT), cada um com
 * os limites do próprio plano e os próprios modelos. A escolha é POR conversa: lê/grava
 * o override da sessão (chat_sessions.model_override/effort_override). Sem override →
 * AUTO (roteador decide por mensagem, só entre os Claude). Trocar aqui só afeta ESTA
 * conversa.
 *
 * O badge GPT só existe pro super-admin (a conta ChatGPT é pessoal) e depois que a ponte
 * gravou os limites do plano: antes disso ela não tem como atender um modelo gpt-*.
 */

import { useEffect, useState } from 'react';
import { ChevronDown, Check, Zap, Sparkles } from 'lucide-react';
import { clsx } from 'clsx';
import {
  CORTEX_BRAINS, GPT_BRAINS, SOLO_EFFORT_LEVELS, EFFORT_LEVELS, brainOf, effortIndex, isGptModel,
  getSessionOverride, saveSessionOverride, cortexBrainConfigured,
  getBrainLimits, subscribeBrainLimits,
  type CortexModel, type CortexEffort, type BrainEngine, type BrainLimitsByEngine,
} from '@/services/cortexBrain';
import { EffortSlider } from '@/components/cortex/EffortSlider';
import { LimitsInline, PlanLimits, hasLimits } from '@/components/cortex/PlanLimits';
import { useAccess } from '@/hooks/useRole';

interface BarState {
  mode: 'auto' | 'manual';
  model: CortexModel;
  effort: CortexEffort;
}

const MENU_GAP_PX = 84; // cabeçalho do chat (68) + margens do menu

const DEFAULT_BAR: BarState = { mode: 'auto', model: 'opus', effort: 'high' };

const ENGINES: Record<BrainEngine, { label: string; dot: string; defaultEffort: CortexEffort; note: string }> = {
  claude: {
    label: 'Claude',
    dot: 'bg-brand-bright',
    defaultEffort: 'high',
    note: 'Plano Claude do time (Max), compartilhado por todos os colaboradores. Atualiza a cada ~2min.',
  },
  gpt: {
    label: 'GPT',
    dot: 'bg-creme',
    defaultEffort: 'medium', // esforço alto consome a cota do Plus bem mais rápido
    note: 'Plano ChatGPT Plus. Atualiza a cada ~5min e ao fim de cada resposta do GPT.',
  },
};

export interface BrainDraft { model: CortexModel; effort: CortexEffort }

/** `onDraftChange`: chat novo (sem sessão) — a escolha fica como rascunho e o
 *  pai aplica no createSession. Sem ele, chat novo fica travado em AUTO. */
export function CortexBrainBar({ className, sessionId, compact = false, draft, onDraftChange }: {
  className?: string; sessionId?: string | null; compact?: boolean;
  draft?: BrainDraft | null; onDraftChange?: (d: BrainDraft | null) => void;
}) {
  const [state, setState] = useState<BarState>(DEFAULT_BAR);
  const [open, setOpen] = useState<BrainEngine | null>(null);
  const [room, setRoom] = useState(0); // espaço livre acima do badge: o menu abre pra cima e a tela inicial corta o excesso
  const [limits, setLimits] = useState<BrainLimitsByEngine>({ claude: null, gpt: null });
  const { isAdmin, loading: accessLoading } = useAccess();
  const isAuto = state.mode === 'auto';
  const brain = brainOf(state.model);
  const engine: BrainEngine = !isAuto && isGptModel(state.model) ? 'gpt' : 'claude';
  const drafting = !sessionId && !!onDraftChange;
  const locked = !sessionId && !drafting; // chat novo sem rascunho → só AUTO
  const showGpt = !locked && !accessLoading && isAdmin && (hasLimits(limits.gpt) || engine === 'gpt');

  const load = () => {
    if (!sessionId) {
      setState(drafting && draft ? { mode: 'manual', model: draft.model, effort: draft.effort } : DEFAULT_BAR);
      return;
    }
    getSessionOverride(sessionId)
      .then((o) => setState({ mode: o.mode, model: o.model ?? DEFAULT_BAR.model, effort: o.effort ?? DEFAULT_BAR.effort }))
      .catch(() => {});
  };
  useEffect(() => { if (cortexBrainConfigured) load(); }, [sessionId, draft?.model, draft?.effort]);

  useEffect(() => {
    let on = true;
    const refresh = () => { getBrainLimits().then((l) => { if (on) setLimits(l); }).catch(() => {}); };
    refresh();
    const unsub = subscribeBrainLimits(refresh);
    return () => { on = false; unsub(); };
  }, []);

  if (!cortexBrainConfigured) return null;

  async function update(patch: Partial<BarState>) {
    const next = { ...state, ...patch };
    if (!sessionId) {
      if (!drafting) return; // chat novo sem rascunho: ignora o clique
      setState(next);
      onDraftChange!(next.mode === 'manual' ? { model: next.model, effort: next.effort } : null);
      return;
    }
    setState(next);
    try {
      await saveSessionOverride(sessionId, next.mode === 'manual'
        ? { mode: 'manual', model: next.model, effort: next.effort }
        : { mode: 'auto' });
    } catch { /* silencioso — é só um controle rápido */ }
  }

  // Trocar de motor volta o esforço pro padrão dele; dentro do mesmo motor, mantém.
  const pick = (model: CortexModel, target: BrainEngine) =>
    update({ mode: 'manual', model, ...(target === engine ? {} : { effort: ENGINES[target].defaultEffort }) });

  const badge = (id: BrainEngine) => {
    const active = engine === id;
    const lim = limits[id];
    const choice = !active ? null : isAuto ? 'Auto' : brain.short;
    return (
      <button
        key={id}
        onClick={(e) => {
          if (open !== id) load();
          const rect = e.currentTarget.getBoundingClientRect();
          const zoom = rect.height / e.currentTarget.offsetHeight; // o painel usa zoom CSS: rect vem escalado, maxHeight não
          setRoom(rect.top / zoom - MENU_GAP_PX);
          setOpen((o) => (o === id ? null : id));
        }}
        aria-expanded={open === id}
        className={clsx(
          'flex items-center gap-1.5 whitespace-nowrap transition-colors hover:bg-surface-hover',
          compact ? 'h-[30px] px-2.5 rounded-full border text-[12px]' : 'px-2 py-1 rounded-lg border text-[13px]',
          active ? 'border-default' : compact ? 'border-default opacity-60 hover:opacity-100' : 'border-transparent opacity-70 hover:opacity-100',
        )}
        title={locked
          ? 'Envie a primeira mensagem pra escolher o modelo desta conversa'
          : `${ENGINES[id].label}: modelos e limites do plano${active ? ' (respondendo esta conversa)' : ''}`}
      >
        <span className={clsx('w-1.5 h-1.5 rounded-full shrink-0', active ? ENGINES[id].dot : 'bg-creme-faint/50')} />
        <span className="font-semibold text-creme-dim">{ENGINES[id].label}</span>
        {choice && <span className="text-creme-mute">{choice}</span>}
        {!compact && hasLimits(lim) && <LimitsInline limits={lim} />}
        <ChevronDown size={12} className="text-creme-faint" />
      </button>
    );
  };

  const openLimits = open && limits[open];
  const levels = open === 'gpt' ? SOLO_EFFORT_LEVELS : EFFORT_LEVELS;
  const effortHere = open === engine && !isAuto && brain.effortable;

  return (
    <div className={clsx('relative flex items-center gap-1', className)}>
      {badge('claude')}
      {showGpt && badge('gpt')}

      {open && (
        <>
          <div className="fixed inset-0 z-[60]" onClick={() => setOpen(null)} />
          <div
            className="absolute bottom-full mb-2 left-0 z-[61] w-72 overflow-y-auto rounded-xl border border-default bg-surface-1 shadow-2xl p-2"
            style={{ maxHeight: `min(70vh, ${room}px)` }}
          >
            <div className="px-1.5 py-1 text-[10px] font-bold uppercase tracking-wider text-creme-faint">{ENGINES[open].label}</div>
            {hasLimits(openLimits || null) && (
              <div className="px-1.5 pt-1 pb-2.5 mb-1.5 border-b border-default">
                <PlanLimits limits={openLimits as NonNullable<typeof openLimits>} note={showGpt ? `${ENGINES[open].note} Se esgotar, o ${ENGINES[open === 'gpt' ? 'claude' : 'gpt'].label} responde no lugar até renovar.` : ENGINES[open].note} />
              </div>
            )}
            {locked && (
              <div className="px-1.5 pb-1.5 text-[10.5px] text-creme-faint">
                Envie a primeira mensagem pra escolher o modelo desta conversa.
              </div>
            )}
            <div className={clsx('space-y-0.5', locked && 'opacity-50 pointer-events-none')}>
              {open === 'claude' && (
                <button
                  onClick={() => update({ mode: 'auto' })}
                  className={clsx(
                    'w-full text-left px-2 py-1.5 rounded-lg flex items-center gap-2 transition-colors',
                    isAuto ? 'bg-brand/10' : 'hover:bg-surface-hover',
                  )}
                >
                  <Sparkles size={13} className={isAuto ? 'text-brand-bright shrink-0' : 'text-creme-faint shrink-0'} />
                  <div className="flex-1 min-w-0">
                    <div className="text-[12.5px] font-semibold text-creme flex items-center gap-1.5">
                      Cortex Brain Auto
                      <span className="font-mono text-[10px] text-creme-faint">roteia por mensagem</span>
                    </div>
                  </div>
                  {isAuto && <Check size={14} className="text-brand-bright shrink-0" />}
                </button>
              )}
              {(open === 'gpt' ? GPT_BRAINS : CORTEX_BRAINS).map((b) => {
                const active = !isAuto && state.model === b.model;
                return (
                  <button
                    key={b.model}
                    onClick={() => pick(b.model, open)}
                    className={clsx(
                      'w-full text-left px-2 py-1.5 rounded-lg flex items-center gap-2 transition-colors',
                      active ? 'bg-brand/10' : 'hover:bg-surface-hover',
                    )}
                  >
                    <div className="flex-1 min-w-0">
                      <div className="text-[12.5px] font-semibold text-creme flex items-center gap-1.5 flex-wrap">
                        {b.name}
                        <span className="font-mono text-[10px] text-creme-faint">{b.real}</span>
                      </div>
                      {open === 'gpt' && <div className="text-[10.5px] text-creme-faint leading-snug">{b.tagline}</div>}
                    </div>
                    {active && <Check size={14} className="text-brand-bright shrink-0" />}
                  </button>
                );
              })}
            </div>

            {effortHere ? (
              <div className="mt-2 pt-2.5 border-t border-default px-2 pb-1">
                <div className="flex items-center gap-1.5 mb-2.5">
                  <Zap size={12} className="text-brand-bright" />
                  <span className="text-[12px] text-creme-mute">Esforço</span>
                  <span className="text-[12px] font-bold text-creme">{levels[effortIndex(state.effort, levels)].label}</span>
                </div>
                <EffortSlider value={state.effort} levels={levels} onChange={(e) => update({ effort: e })} />
                {state.effort === 'ultra' && <p className="mt-2.5 text-[10.5px] text-creme-faint leading-snug">{levels[effortIndex('ultra', levels)].hint}</p>}
              </div>
            ) : open === 'claude' && (
              <div className="mt-2 pt-2 border-t border-default px-2 text-[10.5px] text-creme-faint">
                {isAuto
                  ? 'Auto: o roteador escolhe o modelo por mensagem. Pra ligar vários agentes numa mensagem, escreva "usa o ultracode".'
                  : <>Capacidade ajusta só o <strong className="text-creme-mute font-semibold">Max</strong> e o{' '}<strong className="text-creme-mute font-semibold">Fable</strong>.</>}
              </div>
            )}
            {open === 'gpt' && (
              <p className="mt-2 pt-2 border-t border-default px-2 text-[10.5px] text-creme-faint leading-snug">
                O GPT lê e edita só a pasta da conversa, sem banco, VPS ou skills. Escolha uma pasta de trabalho pra Claude e GPT verem os mesmos arquivos.
              </p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
