import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { clsx } from 'clsx';
import {
  ArrowLeft, ArrowRight, Check, ChevronDown, CircleCheck, ClipboardPaste, FileSearch, Info, Lightbulb, Loader2, Lock,
  PenLine, Play, Plus, Sparkles, Target, TriangleAlert, Users, X,
} from 'lucide-react';
import {
  PRICE_UNIT_LABEL,
  type IdeaBrief, type MaterialRef, type MaterialReview, type Panel, type PanelAudience,
  type PanelConfig as PanelCfg, type PriceUnit,
} from '@/lib/ideaSimModel';
import { buildSlots, defaultPanelConfig, estimateRun, newSeed } from '@/lib/ideaSimSlots';
import {
  SimulatorHttpError, discardDraft, extractPdf, prepareIdea, suggestPanel, uploadMaterial,
  type ExtractResult, type MaterialInput,
} from '@/services/ideaSimulator';
import { KIND_META, MaterialDropzone, materialKind, type DraftFileState, type DraftMaterial } from './MaterialDropzone';
import { PanelConfig, fmtEta, fmtUsd, normalizeShares, runnableConfig } from './PanelConfig';

const MAX_IDEA_CHARS = 8000;
const MAX_MATERIAL_CHARS = 300000;
const STAGE_ROTATE_MS = 3800;
const PRICE_UNITS: PriceUnit[] = ['mes', 'ano', 'unico', 'uso'];
const B2B_AUDIENCE = /\b(b2b|empresas?|pmes?|cnpj|lojistas?|varejistas?|cl[íi]nicas?|escrit[óo]rios?|ind[úu]strias?|gestores|distribuidores)\b/i;
const IDEA_PLACEHOLDER =
  'Ex.: Um app que lê a conta de luz pela foto e avisa o melhor horário pra ligar chuveiro e máquina de lavar. ' +
  'Assinatura de R$ 9,90/mês, foco em famílias de classe C no Nordeste, que hoje não sabem por que a conta veio alta.';

export interface IdeaComposerInitial {
  simulationId: string;
  ideaText: string;
  brief: IdeaBrief;
  panel: Panel | null;
  materials: MaterialRef[];
  materialReview: MaterialReview | null;
  version: number;
}

interface Props {
  initial?: IdeaComposerInitial | null;
  onRun: (args: { simulationId: string; brief: IdeaBrief; panel: Panel }) => void;
  busy?: boolean;
}

interface Extracted {
  text: string;
  path: string | null;
  pages: number | null;
  chars: number;
  status: MaterialRef['status'];
  /** PDF que o servidor não conseguiu abrir (senha, corrompido): motivo vindo da Edge. Segue o fluxo de colar texto. */
  unreadable?: string;
}
type StageState = 'doing' | 'done' | 'warn' | 'error';
interface Stage { key: string; label: string; state: StageState }

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

function fmtChars(n: number): string {
  return n < 1000 ? `${n} caracteres` : `${Math.round(n / 1000).toLocaleString('pt-BR')} mil caracteres`;
}

/** Ficha vinda da Edge/banco (jsonb): garante o formato antes de editar. */
function normalizeBrief(b: Partial<IdeaBrief> | null | undefined): IdeaBrief {
  const s = (v: unknown) => (typeof v === 'string' ? v : '');
  const l = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  const price = typeof b?.price_brl === 'number' && Number.isFinite(b.price_brl) ? b.price_brl : null;
  return {
    title: s(b?.title),
    one_liner: s(b?.one_liner),
    problem: s(b?.problem),
    solution: s(b?.solution),
    target_audience: s(b?.target_audience),
    business_model: s(b?.business_model),
    price_brl: price,
    price_unit: price == null ? null : b?.price_unit && PRICE_UNITS.includes(b.price_unit) ? b.price_unit : 'mes',
    differentials: l(b?.differentials),
    competitors: l(b?.competitors),
    assumptions: l(b?.assumptions),
    region: s(b?.region),
  };
}

function cleanBrief(b: IdeaBrief): IdeaBrief {
  const list = (xs: string[]) => xs.map((x) => x.trim()).filter(Boolean);
  return {
    ...b,
    title: b.title.trim(),
    one_liner: b.one_liner.trim(),
    problem: b.problem.trim(),
    solution: b.solution.trim(),
    target_audience: b.target_audience.trim(),
    business_model: b.business_model.trim(),
    region: b.region.trim(),
    differentials: list(b.differentials),
    competitors: list(b.competitors),
    assumptions: list(b.assumptions),
    price_unit: b.price_brl == null ? null : b.price_unit ?? 'mes',
  };
}

const guessAudience = (b: IdeaBrief): PanelAudience => (B2B_AUDIENCE.test(b.target_audience) ? 'b2b' : 'b2c');

async function readMaterial(file: File, onStage: (label: string) => void): Promise<Extracted> {
  if (materialKind(file.name) === 'pdf') {
    onStage(`Enviando ${file.name}…`);
    const up = await uploadMaterial(file);
    onStage(`Lendo ${file.name}…`);
    let ex: ExtractResult;
    try {
      ex = await extractPdf(up.path);
    } catch (e) {
      // 400 = the file itself is unreadable (password, corrupted): retrying won't help, pasting the text will.
      if (e instanceof SimulatorHttpError && e.status === 400) {
        // The paste box already asks for the text; drop the edge's own "cole o texto" hint.
        const reason = e.message.replace(/\s*(?:—|ou)\s*cole o texto\s*$/i, '') || e.message;
        return { text: '', path: up.path, pages: null, chars: 0, status: 'scanned', unreadable: reason };
      }
      throw e;
    }
    return {
      text: ex.text,
      path: up.path,
      pages: ex.pages,
      chars: ex.chars,
      status: ex.scanned ? 'scanned' : ex.truncated ? 'truncated' : 'ok',
    };
  }
  onStage(`Lendo ${file.name}…`);
  const raw = (await file.text()).replace(/^﻿/, '');
  if (!raw.trim()) throw new Error('arquivo sem texto');
  const truncated = raw.length > MAX_MATERIAL_CHARS;
  const text = truncated ? raw.slice(0, MAX_MATERIAL_CHARS) : raw;
  return { text, path: null, pages: null, chars: text.length, status: truncated ? 'truncated' : 'ok' };
}

function toInput(d: DraftMaterial, x: Extracted, paste: string | undefined): MaterialInput {
  const kind = materialKind(d.file.name);
  const pastedText = x.status === 'scanned' ? (paste ?? '').trim().slice(0, MAX_MATERIAL_CHARS) : '';
  return {
    name: d.file.name,
    mime: d.file.type || (kind === 'pdf' ? 'application/pdf' : kind === 'md' ? 'text/markdown' : 'text/plain'),
    size: d.file.size,
    path: x.path,
    text: pastedText || x.text,
    audience: d.audience,
    pages: x.pages,
    status: pastedText ? 'ok' : x.unreadable ? 'error' : x.status,
  };
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function IdeaComposer({ initial, onRun, busy }: Props) {
  const [step, setStep] = useState<1 | 2>(initial ? 2 : 1);

  const [ideaText, setIdeaText] = useState(initial?.ideaText ?? '');
  const [drafts, setDrafts] = useState<DraftMaterial[]>([]);
  const [extracted, setExtracted] = useState<Record<string, Extracted>>({});
  const [fileErrors, setFileErrors] = useState<Record<string, string>>({});
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [pasted, setPasted] = useState<Record<string, string>>({});
  const [pasteAsked, setPasteAsked] = useState(false);
  const askedIds = useRef<Set<string>>(new Set());
  const [preparing, setPreparing] = useState(false);
  const [stages, setStages] = useState<Stage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [lastSig, setLastSig] = useState<string | null>(null);

  const [simulationId, setSimulationId] = useState<string | null>(initial?.simulationId ?? null);
  const [brief, setBrief] = useState<IdeaBrief | null>(() => (initial ? normalizeBrief(initial.brief) : null));
  const [config, setConfig] = useState<PanelCfg | null>(initial?.panel?.config ?? null);
  const [materials, setMaterials] = useState<MaterialRef[]>(initial?.materials ?? []);
  const [review, setReview] = useState<MaterialReview | null>(initial?.materialReview ?? null);
  const [rationale, setRationale] = useState<string | null>(null);
  const [panelLoading, setPanelLoading] = useState(false);
  const [panelError, setPanelError] = useState<string | null>(null);
  const panelRequested = useRef(false);
  const ownDraftId = useRef<string | null>(null);

  const sig = JSON.stringify([ideaText.trim(), drafts.map((d) => [d.id, d.audience]), pasted]);
  const unchanged = !!brief && !!simulationId && sig === lastSig;
  const scannedDrafts = drafts.filter((d) => extracted[d.id]?.status === 'scanned');
  const activeStage = stages.find((s) => s.state === 'doing');

  const upsertStage = (s: Stage) =>
    setStages((prev) => (prev.some((x) => x.key === s.key) ? prev.map((x) => (x.key === s.key ? s : x)) : [...prev, s]));

  const loadPanel = async (simId: string, b: IdeaBrief) => {
    setPanelLoading(true);
    setPanelError(null);
    try {
      const res = await suggestPanel(simId, b, guessAudience(b));
      setConfig(defaultPanelConfig(b, normalizeShares(res.segments), newSeed()));
      setRationale(res.rationale || null);
    } catch (e) {
      setPanelError(errMsg(e));
    } finally {
      setPanelLoading(false);
    }
  };

  useEffect(() => {
    if (!initial || initial.panel || panelRequested.current) return;
    panelRequested.current = true;
    void loadPanel(initial.simulationId, normalizeBrief(initial.brief));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fileStates = useMemo(() => {
    const out: Record<string, DraftFileState> = {};
    for (const d of drafts) {
      const x = extracted[d.id];
      if (workingId === d.id) out[d.id] = { state: 'working', note: 'lendo…' };
      else if (fileErrors[d.id]) out[d.id] = { state: 'error', note: fileErrors[d.id] };
      else if (x?.status === 'scanned') {
        out[d.id] = {
          state: 'warn',
          note: (pasted[d.id] ?? '').trim() ? 'texto colado' : x.unreadable ? 'não deu pra abrir' : 'escaneado, sem texto',
        };
      }
      else if (x) {
        out[d.id] = {
          state: x.status === 'truncated' ? 'warn' : 'ok',
          note: [x.pages ? `${x.pages} pág.` : null, fmtChars(x.chars), x.status === 'truncated' ? 'cortado no limite' : null]
            .filter(Boolean).join(' · '),
        };
      }
    }
    return out;
  }, [drafts, extracted, fileErrors, workingId, pasted]);

  const structure = async () => {
    if (preparing) return;
    const text = ideaText.trim();
    if (!text && drafts.length === 0) { setError('Descreva a ideia ou anexe um material.'); return; }
    if (unchanged) { setStep(2); return; }

    setPreparing(true);
    setError(null);
    setStages([]);
    const cache = { ...extracted };
    const errors: Record<string, string> = {};
    try {
      for (const d of drafts) {
        if (cache[d.id]) continue;
        setWorkingId(d.id);
        try {
          const x = await readMaterial(d.file, (label) => upsertStage({ key: d.id, label, state: 'doing' }));
          cache[d.id] = x;
          upsertStage(x.status === 'scanned'
            ? { key: d.id, label: `${d.file.name}: ${x.unreadable ?? 'PDF escaneado, sem texto legível'}`, state: 'warn' }
            : { key: d.id, label: `${d.file.name} lido · ${fmtChars(x.chars)}`, state: 'done' });
        } catch (e) {
          errors[d.id] = errMsg(e);
          upsertStage({ key: d.id, label: `${d.file.name}: ${errMsg(e)}`, state: 'error' });
        }
      }
      setWorkingId(null);
      setExtracted(cache);
      setFileErrors(errors);

      const failed = drafts.filter((d) => errors[d.id]).map((d) => d.file.name);
      if (failed.length) {
        setError(`Não deu pra ler ${failed.join(', ')}. Tente de novo ou remova o arquivo.`);
        return;
      }

      // Ask per file: a PDF added after an earlier paste round still gets its chance.
      const unasked = drafts.filter((d) => cache[d.id]?.status === 'scanned' && !(pasted[d.id] ?? '').trim() && !askedIds.current.has(d.id));
      if (unasked.length) {
        unasked.forEach((d) => askedIds.current.add(d.id));
        setPasteAsked(true);
        return;
      }

      const inputs = drafts.filter((d) => cache[d.id]).map((d) => toInput(d, cache[d.id], pasted[d.id]));
      if (!text && !inputs.some((m) => m.text.trim())) {
        setError('Nenhum material com texto legível. Descreva a ideia ou cole o texto do PDF.');
        return;
      }

      const labels = ['Montando a ficha…', 'Sugerindo os segmentos do painel…', ...(inputs.length ? ['Revisando o material…'] : [])];
      let li = 0;
      upsertStage({ key: 'prepare', label: labels[0], state: 'doing' });
      const timer = setInterval(() => {
        li = Math.min(li + 1, labels.length - 1);
        upsertStage({ key: 'prepare', label: labels[li], state: 'doing' });
      }, STAGE_ROTATE_MS);
      const res = await prepareIdea({ ideaText: text, materials: inputs, parentId: null }).finally(() => clearInterval(timer));
      upsertStage({ key: 'prepare', label: 'Ficha e painel prontos', state: 'done' });

      // Discard only after the new draft exists: a failed prepare must not leave simulationId on a deleted row.
      const previousDraft = ownDraftId.current;
      ownDraftId.current = res.simulationId;
      if (previousDraft && previousDraft !== res.simulationId) void discardDraft(previousDraft).catch(() => {});

      const b = normalizeBrief(res.brief);
      setSimulationId(res.simulationId);
      setBrief(b);
      setMaterials(res.materials);
      setReview(res.materialReview);
      setRationale(res.rationale || null);
      setConfig(defaultPanelConfig(b, normalizeShares(res.suggestedSegments), newSeed()));
      setLastSig(sig);
      setStep(2);
    } catch (e) {
      setError(errMsg(e));
      setStages((prev) => prev.map((s) => (s.state === 'doing' ? { ...s, state: 'error' } : s)));
    } finally {
      setPreparing(false);
      setWorkingId(null);
    }
  };

  if (step === 2 && brief && simulationId) {
    const problem = !brief.title.trim() ? 'Dê um nome à ideia'
      : config && !config.segments.length ? 'Inclua ao menos 1 segmento'
      : config?.segments.some((s) => !s.label.trim()) ? 'Dê nome a todos os segmentos'
      : null;
    const run = () => {
      if (!config || problem || busy) return;
      const cfg = runnableConfig(config);
      // New version with the parent's panel untouched: reuse its exact slots so the A/B stays paired by slot_no.
      const base = initial?.panel;
      const slots = base && base.slots.length > 0 && JSON.stringify(cfg) === JSON.stringify(base.config)
        ? base.slots
        : buildSlots(cfg);
      onRun({ simulationId, brief: cleanBrief(brief), panel: { config: cfg, slots } });
    };

    return (
      <div className="mx-auto max-w-[1180px] space-y-4 page-enter">
        <div className="flex flex-wrap items-center gap-3">
          {!initial && (
            <button type="button" onClick={() => setStep(1)} className="btn btn-ghost">
              <ArrowLeft size={13} /> Ideia e material
            </button>
          )}
          <ComposerSteps step={2} />
          {initial && (
            <span className="ml-auto chip chip-muted">{initial.version > 1 ? `versão ${initial.version}` : 'rascunho'}</span>
          )}
        </div>

        <BriefEditor brief={brief} onChange={setBrief} />

        {(materials.length > 0 || review) && <MaterialReviewCard materials={materials} review={review} />}

        {config ? (
          <PanelConfig value={config} onChange={setConfig} simulationId={simulationId} brief={brief} rationale={rationale} />
        ) : (
          <section className="card p-6 flex flex-col items-center gap-3 text-center">
            {panelError ? (
              <>
                <TriangleAlert size={20} className="text-semantic-red" />
                <p className="text-[12.5px] text-creme-mute">Não deu pra montar o painel: {panelError}</p>
                <button type="button" className="btn btn-ghost" onClick={() => void loadPanel(simulationId, brief)}>
                  <Sparkles size={13} /> Tentar de novo
                </button>
              </>
            ) : (
              <>
                <Loader2 size={20} className={clsx('text-brand-bright', panelLoading && 'animate-spin')} />
                <p className="text-[12.5px] text-creme-mute">Montando o painel de personas…</p>
              </>
            )}
          </section>
        )}

        {config && (
          <RunBar
            count={config.persona_count}
            segments={config.segments.length}
            problem={problem}
            busy={!!busy}
            onRun={run}
          />
        )}
      </div>
    );
  }

  const ctaLabel = preparing ? (activeStage?.label ?? 'Preparando…')
    : unchanged ? 'Continuar para a ficha'
    : pasteAsked && scannedDrafts.length > 0 ? 'Continuar'
    : 'Estruturar com IA';

  return (
    <div className="mx-auto max-w-[880px] page-enter">
      <ComposerSteps step={1} />

      <section className="card relative mt-4 overflow-hidden p-6 md:p-7">
        <div aria-hidden className="pointer-events-none absolute -top-28 -right-24 w-80 h-80 rounded-full bg-brand/10 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute -bottom-32 -left-24 w-72 h-72 rounded-full bg-gold/[0.06] blur-3xl" />

        <div className="relative">
          <div className="flex items-start gap-3.5">
            <span className="w-11 h-11 rounded-xl bg-brand/15 border border-brand/30 text-brand-bright flex items-center justify-center shrink-0 shadow-glow">
              <Lightbulb size={20} />
            </span>
            <div className="min-w-0">
              <h2 className="text-[20px] font-bold text-creme tracking-tight">Qual ideia você quer testar?</h2>
              <p className="mt-1 text-[13px] text-creme-mute leading-relaxed">
                Escreva do seu jeito ou solte o material. A IA monta a ficha, sugere o painel e até 200 personas brasileiras dizem o que acham.
              </p>
            </div>
          </div>

          <div className="relative mt-5">
            <textarea
              value={ideaText}
              onChange={(e) => setIdeaText(e.target.value.slice(0, MAX_IDEA_CHARS))}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void structure(); } }}
              disabled={preparing}
              rows={8}
              autoFocus={!ideaText}
              placeholder={IDEA_PLACEHOLDER}
              className="textarea min-h-[200px] pb-8 text-[14.5px] leading-relaxed placeholder-creme-faint disabled:opacity-60"
            />
            <span
              className={clsx(
                'pointer-events-none absolute bottom-2.5 right-3 text-[10.5px] font-mono tabular-nums',
                ideaText.length > MAX_IDEA_CHARS * 0.9 ? 'text-semantic-amber' : 'text-creme-faint',
              )}
            >
              {ideaText.length.toLocaleString('pt-BR')} / {MAX_IDEA_CHARS.toLocaleString('pt-BR')}
            </span>
          </div>

          <div className="mt-5">
            <div className="mb-2 flex items-center gap-2">
              <span className="text-[11px] uppercase tracking-wider font-bold text-creme-faint">Material de apoio</span>
              <span className="text-[10.5px] text-creme-faint">opcional</span>
            </div>
            <MaterialDropzone files={drafts} onChange={setDrafts} disabled={preparing} fileStates={fileStates} />
          </div>

          {pasteAsked && scannedDrafts.length > 0 && (
            <div className="mt-4 space-y-3">
              {scannedDrafts.map((d) => {
                const unreadable = extracted[d.id]?.unreadable;
                return (
                  <div key={d.id} className="rounded-xl border border-semantic-amber/30 bg-semantic-amber/[0.06] p-3.5 animate-toast-in">
                    <p className="text-[12.5px] font-semibold text-semantic-amber flex items-center gap-1.5">
                      <TriangleAlert size={13} />
                      {unreadable ? `Não deu pra abrir ${d.file.name}` : `${d.file.name} parece ser um PDF escaneado`}
                    </p>
                    <p className="mt-0.5 text-[11.5px] text-creme-mute">
                      {unreadable ? `${capitalize(unreadable)}.` : 'Não deu pra ler o texto.'} Cole o conteúdo abaixo ou siga sem ele.
                    </p>
                    <div className="relative mt-2">
                      <ClipboardPaste size={13} className="pointer-events-none absolute left-3 top-3 text-creme-faint" />
                      <textarea
                        value={pasted[d.id] ?? ''}
                        onChange={(e) => setPasted((p) => ({ ...p, [d.id]: e.target.value }))}
                        disabled={preparing}
                        placeholder="Cole aqui o texto do PDF…"
                        className="textarea min-h-[90px] pl-8 text-[12.5px]"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {stages.length > 0 && (
            <ul className="mt-4 rounded-xl border border-default bg-surface-0/40 px-3.5 py-2.5 space-y-1.5">
              {stages.map((s) => (
                <li key={s.key} className="flex items-center gap-2 text-[12px] animate-toast-in">
                  <StageIcon state={s.state} />
                  <span className={clsx('min-w-0 truncate', s.state === 'doing' ? 'text-creme' : s.state === 'error' ? 'text-semantic-red' : s.state === 'warn' ? 'text-semantic-amber' : 'text-creme-mute')}>
                    {s.label}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {error && (
            <p className="mt-3 flex items-start gap-2 text-[12px] text-semantic-red">
              <TriangleAlert size={13} className="mt-0.5 shrink-0" /> {error}
            </p>
          )}

          <footer className="mt-6 flex flex-col-reverse gap-3 md:flex-row md:items-center">
            <p className="flex items-center gap-1.5 text-[11px] text-creme-faint md:mr-auto">
              <Info size={12} className="shrink-0" /> Personas são geradas por IA: servem pra achar ângulos, não pra decidir sozinho.
            </p>
            <button
              type="button"
              onClick={() => void structure()}
              disabled={preparing || (!ideaText.trim() && drafts.length === 0)}
              className="btn btn-accent justify-center px-5 py-2.5 text-[13px] min-w-[220px] disabled:opacity-50 disabled:pointer-events-none"
            >
              {preparing ? <Loader2 size={14} className="animate-spin" /> : unchanged ? <ArrowRight size={14} /> : <Sparkles size={14} />}
              <span className="truncate max-w-[260px]">{ctaLabel}</span>
              {!preparing && !unchanged && (
                <kbd className="ml-1 hidden md:inline rounded bg-surface-0/25 px-1 text-[10px] font-mono font-normal opacity-80">⌘↵</kbd>
              )}
            </button>
          </footer>
        </div>
      </section>
    </div>
  );
}

function ComposerSteps({ step }: { step: 1 | 2 }) {
  const steps = ['Ideia e material', 'Ficha e painel', 'Simulação'];
  return (
    <ol className="flex flex-wrap items-center gap-2">
      {steps.map((label, i) => {
        const n = i + 1;
        const done = n < step;
        const active = n === step;
        return (
          <li key={label} className="flex items-center gap-2">
            {i > 0 && <span className={clsx('w-6 md:w-10 h-px', done || active ? 'bg-brand/50' : 'bg-creme/10')} />}
            <span
              className={clsx(
                'w-6 h-6 rounded-full border flex items-center justify-center text-[11px] font-bold transition-colors',
                done ? 'bg-brand/15 border-brand/40 text-brand-bright'
                  : active ? 'bg-brand border-brand text-white shadow-glow'
                  : 'bg-surface-3 border-default text-creme-faint',
              )}
            >
              {done ? <Check size={12} strokeWidth={3} /> : n}
            </span>
            <span className={clsx('text-[12px] font-semibold', active ? 'text-creme' : done ? 'text-creme-mute' : 'text-creme-faint')}>
              {label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function StageIcon({ state }: { state: StageState }) {
  if (state === 'doing') return <Loader2 size={13} className="shrink-0 animate-spin text-brand-bright" />;
  if (state === 'done') return <Check size={13} strokeWidth={3} className="shrink-0 text-semantic-green" />;
  if (state === 'warn') return <TriangleAlert size={13} className="shrink-0 text-semantic-amber" />;
  return <X size={13} strokeWidth={3} className="shrink-0 text-semantic-red" />;
}

function SectionHeader({ icon, tone, title, subtitle, right }: {
  icon: ReactNode;
  tone: 'brand' | 'gold';
  title: string;
  subtitle: string;
  right?: ReactNode;
}) {
  return (
    <div className="flex items-start gap-3">
      <span
        className={clsx(
          'w-9 h-9 rounded-xl border flex items-center justify-center shrink-0',
          tone === 'brand' ? 'bg-brand/15 border-brand/25 text-brand-bright' : 'bg-gold/10 border-gold/25 text-gold-bright',
        )}
      >
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <h3 className="text-[13px] font-bold text-creme">{title}</h3>
        <p className="mt-0.5 text-[11.5px] text-creme-faint">{subtitle}</p>
      </div>
      {right}
    </div>
  );
}

function BriefEditor({ brief, onChange }: { brief: IdeaBrief; onChange: (b: IdeaBrief) => void }) {
  const set = <K extends keyof IdeaBrief>(key: K, v: IdeaBrief[K]) => onChange({ ...brief, [key]: v });
  return (
    <section className="card p-5 md:p-6">
      <SectionHeader
        icon={<Target size={17} />}
        tone="brand"
        title="Ficha da ideia"
        subtitle="Montada pela IA a partir do texto e do material. Ajuste o que precisar: as personas reagem a esta ficha."
      />
      <div className="mt-5 grid gap-x-5 gap-y-4 md:grid-cols-2">
        <Field label="Nome" className="md:col-span-2">
          <input
            value={brief.title}
            onChange={(e) => set('title', e.target.value)}
            placeholder="Nome curto da ideia"
            className="input text-[16px] font-bold"
          />
        </Field>
        <Field label="Em uma frase" className="md:col-span-2">
          <input
            value={brief.one_liner}
            onChange={(e) => set('one_liner', e.target.value)}
            placeholder="O que é, pra quem e por que importa"
            className="input text-[13.5px]"
          />
        </Field>
        <Field label="Problema">
          <TextArea value={brief.problem} onChange={(v) => set('problem', v)} placeholder="Que dor real isso resolve?" />
        </Field>
        <Field label="Solução">
          <TextArea value={brief.solution} onChange={(v) => set('solution', v)} placeholder="Como a ideia resolve" />
        </Field>
        <Field label="Público-alvo">
          <TextArea value={brief.target_audience} onChange={(v) => set('target_audience', v)} placeholder="Quem compraria" />
        </Field>
        <Field label="Modelo de negócio">
          <TextArea value={brief.business_model} onChange={(v) => set('business_model', v)} placeholder="Como ganha dinheiro" />
        </Field>
        <Field
          label="Preço"
          hint={brief.price_brl == null ? 'Sem preço, o score usa só intenção de compra e objeções bloqueantes.' : 'As personas dizem quanto pagariam nesta mesma unidade.'}
        >
          <PriceField
            price={brief.price_brl}
            unit={brief.price_unit}
            onChange={(price_brl, price_unit) => onChange({ ...brief, price_brl, price_unit })}
          />
        </Field>
        <Field label="Região" hint="Ex.: Brasil, São Paulo, Nordeste. Vira o padrão do painel.">
          <input
            value={brief.region}
            onChange={(e) => set('region', e.target.value)}
            placeholder="Brasil"
            className="input text-[13px]"
          />
        </Field>
        <Field label="Diferenciais">
          <ListEditor items={brief.differentials} onChange={(v) => set('differentials', v)} placeholder="Um diferencial" addLabel="Adicionar diferencial" />
        </Field>
        <Field label="Concorrentes e alternativas">
          <ListEditor items={brief.competitors} onChange={(v) => set('competitors', v)} placeholder="Concorrente ou jeito atual de resolver" addLabel="Adicionar concorrente" />
        </Field>
        <Field label="Hipóteses a validar" className="md:col-span-2">
          <ListEditor items={brief.assumptions} onChange={(v) => set('assumptions', v)} placeholder="Algo que precisa ser verdade pra ideia dar certo" addLabel="Adicionar hipótese" />
        </Field>
      </div>
    </section>
  );
}

function Field({ label, hint, className, children }: { label: string; hint?: string; className?: string; children: ReactNode }) {
  return (
    <div className={clsx('min-w-0', className)}>
      <span className="mb-1.5 block text-[11px] uppercase tracking-wider font-bold text-creme-faint">{label}</span>
      {children}
      {hint && <p className="mt-1.5 text-[11px] text-creme-faint">{hint}</p>}
    </div>
  );
}

function TextArea({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <textarea
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      rows={3}
      className="textarea min-h-[92px] text-[13px]"
    />
  );
}

function parsePrice(s: string): number | null {
  const t = s.trim();
  if (!t) return null;
  const norm = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : /^\d+\.\d{1,2}$/.test(t) ? t : t.replace(/\./g, '');
  const n = Number(norm);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}

const priceDraft = (n: number | null) =>
  n == null ? '' : n.toLocaleString('pt-BR', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });

function PriceField({ price, unit, onChange }: {
  price: number | null;
  unit: PriceUnit | null;
  onChange: (price: number | null, unit: PriceUnit | null) => void;
}) {
  const [draft, setDraft] = useState(() => priceDraft(price));
  useEffect(() => {
    if (parsePrice(draft) !== price) setDraft(priceDraft(price));
  }, [price, draft]);

  return (
    <div className="flex gap-2">
      <div className="relative flex-1 min-w-0">
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[12px] font-mono text-creme-faint">R$</span>
        <input
          inputMode="decimal"
          value={draft}
          onChange={(e) => {
            const raw = e.target.value.replace(/[^\d,.]/g, '');
            setDraft(raw);
            const n = parsePrice(raw);
            onChange(n, n == null ? null : unit ?? 'mes');
          }}
          placeholder="sem preço definido"
          className="input pl-9 text-[13.5px] font-semibold tabular-nums"
        />
      </div>
      <select
        value={unit ?? 'mes'}
        disabled={price == null}
        onChange={(e) => onChange(price, e.target.value as PriceUnit)}
        className="input w-[150px] text-[13px] disabled:opacity-50"
      >
        {PRICE_UNITS.map((u) => <option key={u} value={u}>{PRICE_UNIT_LABEL[u]}</option>)}
      </select>
    </div>
  );
}

function ListEditor({ items, onChange, placeholder, addLabel }: {
  items: string[];
  onChange: (items: string[]) => void;
  placeholder: string;
  addLabel: string;
}) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const [focusIdx, setFocusIdx] = useState<number | null>(null);
  useEffect(() => {
    if (focusIdx == null) return;
    refs.current[focusIdx]?.focus();
    setFocusIdx(null);
  }, [focusIdx, items.length]);

  const insertAt = (i: number) => {
    const next = [...items];
    next.splice(i, 0, '');
    onChange(next);
    setFocusIdx(i);
  };
  const removeAt = (i: number, focusPrev: boolean) => {
    onChange(items.filter((_, j) => j !== i));
    if (focusPrev && i > 0) setFocusIdx(i - 1);
  };

  return (
    <div className="overflow-hidden rounded-[10px] border border-default bg-surface-2 transition-colors focus-within:border-brand/50 hover:border-hover">
      {items.map((it, i) => (
        <div key={i} className="group flex items-center gap-2 border-b border-default pl-3 pr-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-brand/60 shrink-0" />
          <input
            ref={(el) => { refs.current[i] = el; }}
            value={it}
            onChange={(e) => onChange(items.map((x, j) => (j === i ? e.target.value : x)))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); insertAt(i + 1); }
              else if (e.key === 'Backspace' && it === '') { e.preventDefault(); removeAt(i, true); }
            }}
            placeholder={placeholder}
            className="flex-1 min-w-0 bg-transparent py-2 text-[13px] text-creme placeholder-creme-faint outline-none"
          />
          <button
            type="button"
            onClick={() => removeAt(i, false)}
            title="Remover"
            className="w-6 h-6 rounded-md flex items-center justify-center text-creme-faint/60 hover:text-semantic-red hover:bg-semantic-red/10 transition-colors"
          >
            <X size={12} />
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => insertAt(items.length)}
        className="w-full flex items-center gap-1.5 px-3 py-2 text-[12px] font-semibold text-creme-faint hover:text-brand-bright hover:bg-brand/[0.04] transition-colors"
      >
        <Plus size={13} /> {addLabel}
      </button>
    </div>
  );
}

function MaterialReviewCard({ materials, review }: { materials: MaterialRef[]; review: MaterialReview | null }) {
  const [open, setOpen] = useState(true);
  const summary = review
    ? `${review.strengths.length} pontos fortes · ${review.gaps.length} lacunas · ${review.suggested_edits.length} edições sugeridas`
    : 'A IA leu o material, mas não devolveu revisão.';
  return (
    <section className="card p-5 md:p-6">
      <button type="button" onClick={() => setOpen((o) => !o)} className="w-full text-left" aria-expanded={open}>
        <SectionHeader
          icon={<FileSearch size={17} />}
          tone="gold"
          title="Revisão do material"
          subtitle={summary}
          right={<ChevronDown size={16} className={clsx('mt-1 text-creme-faint transition-transform', open && 'rotate-180')} />}
        />
      </button>

      {materials.length > 0 && (
        <div className="mt-3.5 flex flex-wrap gap-1.5">
          {materials.map((m) => <MaterialChip key={`${m.name}-${m.size}`} material={m} />)}
        </div>
      )}

      {open && review && (
        <div className="mt-4 grid gap-3 md:grid-cols-3 animate-toast-in">
          <ReviewColumn title="Pontos fortes" items={review.strengths} tone="green" icon={<CircleCheck size={13} />} />
          <ReviewColumn title="Lacunas" items={review.gaps} tone="amber" icon={<TriangleAlert size={13} />} />
          <ReviewColumn title="Edições sugeridas" items={review.suggested_edits} tone="blue" icon={<PenLine size={13} />} />
        </div>
      )}
    </section>
  );
}

function MaterialChip({ material: m }: { material: MaterialRef }) {
  const meta = KIND_META[materialKind(m.name) ?? 'txt'];
  const warn = m.status === 'scanned' || m.status === 'error';
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-2 rounded-lg border bg-surface-2 pl-1.5 pr-2.5 py-1 text-[11.5px]',
        warn ? 'border-semantic-amber/40' : 'border-default',
      )}
      title={m.audience === 'cliente' ? 'Cliente: as personas reagem a ele' : 'Interno: só a IA revisou'}
    >
      <span className={clsx('w-6 h-6 rounded-md border flex items-center justify-center', meta.tone)}><meta.Icon size={12} /></span>
      <span className="font-semibold text-creme max-w-[220px] truncate">{m.name}</span>
      <span className="font-mono text-[10.5px] text-creme-faint">
        {[m.pages ? `${m.pages} pág.` : null, m.chars ? fmtChars(m.chars) : null].filter(Boolean).join(' · ')}
      </span>
      {m.audience === 'cliente'
        ? <Users size={11} className="text-brand-bright" />
        : <Lock size={11} className="text-gold-bright" />}
      {warn && <TriangleAlert size={11} className="text-semantic-amber" />}
    </span>
  );
}

function ReviewColumn({ title, items, tone, icon }: { title: string; items: string[]; tone: 'green' | 'amber' | 'blue'; icon: ReactNode }) {
  const color = { green: 'text-semantic-green', amber: 'text-semantic-amber', blue: 'text-semantic-blue' }[tone];
  return (
    <div className="rounded-xl border border-default bg-surface-0/40 p-3.5 min-w-0">
      <h4 className={clsx('mb-2.5 flex items-center gap-1.5 text-[11px] uppercase tracking-wider font-bold', color)}>
        {icon} {title}
      </h4>
      {items.length ? (
        <ul className="space-y-2">
          {items.map((it, i) => (
            <li key={i} className="flex gap-2 text-[12.5px] leading-snug text-creme-mute">
              <span className={clsx('mt-[7px] w-1 h-1 rounded-full shrink-0 bg-current', color)} />
              <span>{it}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[12px] text-creme-faint">—</p>
      )}
    </div>
  );
}

function RunBar({ count, segments, problem, busy, onRun }: {
  count: number;
  segments: number;
  problem: string | null;
  busy: boolean;
  onRun: () => void;
}) {
  const est = estimateRun(count);
  return (
    <div className="sticky bottom-3 z-20">
      <div className="flex flex-col gap-3 rounded-2xl border border-default bg-surface-1/90 px-4 py-3 shadow-pop backdrop-blur-md md:flex-row md:items-center">
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold text-creme">
            <span className="tabular-nums">{count}</span> personas · {segments} segmento{segments === 1 ? '' : 's'}
          </p>
          <p className="text-[11.5px] text-creme-faint">
            {fmtEta(est.seconds)} · {fmtUsd(est.costUsd)} · lotes de 10 em paralelo
          </p>
        </div>
        {problem && (
          <span className="inline-flex items-center gap-1 text-[11.5px] text-semantic-amber">
            <TriangleAlert size={12} /> {problem}
          </span>
        )}
        <button
          type="button"
          onClick={onRun}
          disabled={!!problem || busy}
          className="btn btn-accent justify-center px-5 py-2.5 text-[13px] disabled:opacity-50 disabled:pointer-events-none"
        >
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
          {busy ? 'Outra simulação rodando…' : 'Rodar simulação'}
        </button>
      </div>
    </div>
  );
}
