import {
  useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction,
} from 'react';
import { flushSync } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import { clsx } from 'clsx';
import {
  AlertTriangle, BarChart3, ChevronDown, Download, FileCode2, FileSpreadsheet, FileText, GitBranch, GitCompare,
  History, LayoutDashboard, Loader2, MessagesSquare, Plus, RotateCcw, Search, Swords, Users,
} from 'lucide-react';
import type { IdeaBrief, Panel, PersonaFilter, SimStatus } from '@/lib/ideaSimModel';
import { computeMetrics } from '@/lib/ideaSimMetrics';
import {
  buildPersonasCsv, buildReportHtml, buildReportMarkdown, downloadFile, exportFileName,
  type SimulationExportInput,
} from '@/lib/ideaSimExport';
import {
  cancelSimulation, createVersion, getSimulation, listDebates, listQuestions, listSimulations, listVersions,
  type SimulationListItem, type SimulationResult,
} from '@/services/ideaSimulator';
import { getRunState, useSimulationRun } from '@/hooks/useSimulationRun';
import { useAppStore } from '@/hooks/useAppStore';
import { IdeaComposer } from '@/components/simulator/IdeaComposer';
import { RunProgress } from '@/components/simulator/RunProgress';
import { ResultHeader } from '@/components/simulator/ResultHeader';
import { OverviewTab } from '@/components/simulator/OverviewTab';
import { MetricsTab } from '@/components/simulator/MetricsTab';
import { PersonasTab } from '@/components/simulator/PersonasTab';
import { QuestionsTab } from '@/components/simulator/QuestionsTab';
import { DebateTab } from '@/components/simulator/DebateTab';
import { CompareView } from '@/components/simulator/CompareView';
import { RecommendationBadge, recommendationTone, toneClasses } from '@/components/simulator/charts';

type Tab = 'overview' | 'personas' | 'metrics' | 'debate' | 'questions';
type ExportFormat = 'md' | 'html' | 'csv';
interface AskPreset { personaIds: string[]; filter: PersonaFilter }

const TAB_ORDER: Tab[] = ['overview', 'personas', 'metrics', 'debate', 'questions'];
const RESUMABLE: SimStatus[] = ['pending', 'running', 'synthesizing', 'error', 'canceled'];

const STATUS_META: Record<SimStatus, { label: string; cls: string }> = {
  draft: { label: 'rascunho', cls: 'chip-muted' },
  pending: { label: 'pendente', cls: 'chip-muted' },
  running: { label: 'rodando', cls: 'chip-blue' },
  synthesizing: { label: 'sintetizando', cls: 'chip-blue' },
  done: { label: 'concluída', cls: 'chip-green' },
  error: { label: 'interrompida', cls: 'chip-red' },
  canceled: { label: 'cancelada', cls: 'chip-amber' },
};

const parseTab = (v: string | null): Tab => (TAB_ORDER.indexOf(v as Tab) >= 0 ? (v as Tab) : 'overview');

const toast = (message: string, tone: 'green' | 'amber' | 'red' | 'blue') => useAppStore.getState().addToast(message, tone);

function errorText(e: unknown): string {
  const msg = (e as { message?: unknown } | null)?.message;
  return typeof msg === 'string' && msg ? msg : 'falha inesperada';
}

function firstLine(text: string, max = 80): string {
  const line = text.trim().split('\n')[0] ?? '';
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

function simTitle(s: { title: string | null; ideaText: string; brief?: IdeaBrief | null }): string {
  return s.title?.trim() || s.brief?.title?.trim() || firstLine(s.ideaText) || 'Simulação sem título';
}

function fmtElapsed(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${m} min ${r} s` : `${m} min`;
}

function fmtShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace('.', '')} · ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// The run lives in a module store and outlives this page (route change), so whatever
// finishes it reports to the instance mounted now, not to the one that started it.
interface LivePage {
  simIdRef: { current: string | null };
  setSim: Dispatch<SetStateAction<SimulationResult | null>>;
  reload: () => void;
}
let livePage: LivePage | null = null;
const elapsedBySim: Record<string, number> = {};

/** Updates the mounted page's copy of `full`; true when that sim is the one on screen. */
function deliverSim(full: SimulationResult): boolean {
  const page = livePage;
  if (!page) return false;
  // The run store re-renders in SyncLane; without flushSync a reset() right after this
  // commits first and shows one frame of the stale copy (stalled banner / composer).
  flushSync(() => page.setSim((s) => (s?.id === full.id || page.simIdRef.current === full.id ? full : s)));
  return page.simIdRef.current === full.id;
}

function runActive(): boolean {
  const r = getRunState();
  return r.phase === 'generating' || r.phase === 'synthesizing';
}

function otherRunActive(id: string): boolean {
  return runActive() && getRunState().simulationId !== id;
}

// Guards double clicks on Retomar while getSimulation is still in flight.
const resumingIds = new Set<string>();

// ─── UI básica ─────────────────────────────────────────────────────────────

function TabBtn({ active, onClick, icon, label, count }: { active: boolean; onClick: () => void; icon: ReactNode; label: string; count?: number }) {
  return (
    <button
      onClick={onClick}
      className={clsx(
        'flex items-center gap-1.5 px-3 py-2 text-[13px] font-semibold transition-colors border-b-2 -mb-px shrink-0',
        active ? 'text-brand-bright border-brand' : 'text-creme-mute hover:text-creme border-transparent',
      )}
    >
      {icon} {label}
      {count !== undefined && (
        <span className={clsx(
          'text-[11px] font-mono px-1.5 py-px rounded-full tabular-nums',
          active ? 'bg-brand/15 text-brand-bright' : 'bg-surface-3 text-creme-faint',
        )}>
          {count}
        </span>
      )}
    </button>
  );
}

function Menu({ label, icon, width = 260, busy, accent, onOpen, children }: {
  label: string;
  icon: ReactNode;
  width?: number;
  busy?: boolean;
  accent?: boolean;
  onOpen?: () => void;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const toggle = () => {
    if (!open) onOpen?.();
    setOpen(!open);
  };

  return (
    <div ref={ref} className="relative">
      <button
        onClick={toggle}
        aria-expanded={open}
        className={clsx('btn', accent ? 'btn-accent' : 'btn-ghost', open && !accent && 'border-hover text-creme bg-surface-4')}
      >
        {busy ? <Loader2 size={13} className="animate-spin" /> : icon}
        {label}
        <ChevronDown size={12} className={clsx('opacity-60 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div
          className="absolute right-0 top-[calc(100%+6px)] z-50 bg-surface-1 border border-hover rounded-xl shadow-pop overflow-hidden animate-modal-in"
          style={{ width, maxWidth: 'calc(100vw - 32px)' }}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

function MenuItem({ icon, label, sub, onClick, disabled }: { icon: ReactNode; label: string; sub?: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={clsx(
        'w-full px-3 py-2.5 flex items-start gap-2.5 text-left transition-colors',
        disabled ? 'opacity-45 cursor-not-allowed' : 'hover:bg-surface-hover',
      )}
    >
      <span className="mt-0.5 text-creme-mute shrink-0">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[12.5px] font-semibold text-creme">{label}</span>
        {sub && <span className="block text-[11px] text-creme-faint mt-0.5 leading-snug">{sub}</span>}
      </span>
    </button>
  );
}

function ScoreValue({ item }: { item: SimulationListItem }) {
  if (item.score == null) {
    return <span className="text-[11px] font-mono text-creme-faint">{item.status === 'done' ? 'legado' : '—'}</span>;
  }
  const t = toneClasses(recommendationTone(item.recommendation));
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={clsx('text-[11.5px] font-mono font-bold tabular-nums px-1.5 py-px rounded-md border', t.text, t.soft, t.border)}>
        {Math.round(item.score)}
      </span>
      <RecommendationBadge value={item.recommendation} size="sm" />
    </span>
  );
}

// ─── Histórico ─────────────────────────────────────────────────────────────

interface HistoryGroup { key: string; title: string; latest: string; items: SimulationListItem[] }

function groupHistory(items: SimulationListItem[]): HistoryGroup[] {
  const byRoot = new Map<string, SimulationListItem[]>();
  for (const it of items) {
    const key = it.rootId ?? it.id;
    const list = byRoot.get(key);
    if (list) list.push(it);
    else byRoot.set(key, [it]);
  }
  const groups: HistoryGroup[] = [];
  byRoot.forEach((list, key) => {
    list.sort((x, y) => y.version - x.version || y.createdAt.localeCompare(x.createdAt));
    const latest = list.reduce((m, it) => (it.createdAt > m ? it.createdAt : m), '');
    groups.push({ key, title: simTitle(list[0]), latest, items: list });
  });
  return groups.sort((x, y) => y.latest.localeCompare(x.latest));
}

function HistoryMenu({ currentId, onOpen }: { currentId: string | null; onOpen: (id: string) => void }) {
  const [items, setItems] = useState<SimulationListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const load = () => {
    setError(null);
    listSimulations().then(setItems).catch((e) => setError(errorText(e)));
  };

  const groups = useMemo(() => {
    const all = groupHistory(items ?? []);
    const q = fold(query.trim());
    if (!q) return all;
    return all.filter((g) => g.items.some((it) => fold(`${it.title ?? ''} ${it.ideaText}`).indexOf(q) >= 0));
  }, [items, query]);

  return (
    <Menu label="Histórico" icon={<History size={13} />} width={420} onOpen={load}>
      {(close) => (
        <div className="flex flex-col max-h-[70vh]">
          <div className="px-3 pt-3 pb-2.5 border-b border-default">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[13px] font-bold text-creme">Simulações</span>
              {items && <span className="text-[11px] font-mono text-creme-faint tabular-nums">{items.length}</span>}
            </div>
            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-creme-faint pointer-events-none" />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar ideia…"
                className="input !py-1.5 !pl-8 !text-[12.5px] !rounded-md"
              />
            </div>
          </div>
          <div className="flex-1 overflow-y-auto py-1">
            {error ? (
              <div className="px-4 py-6 text-[12px] text-semantic-red flex items-start gap-2">
                <AlertTriangle size={13} className="mt-0.5 shrink-0" /> {error}
              </div>
            ) : !items ? (
              <div className="px-4 py-6 text-[12px] text-creme-faint flex items-center gap-2">
                <Loader2 size={13} className="animate-spin" /> carregando…
              </div>
            ) : groups.length === 0 ? (
              <div className="px-4 py-6 text-[12px] text-creme-faint text-center">
                {items.length ? 'Nada encontrado.' : 'Nenhuma simulação ainda.'}
              </div>
            ) : (
              groups.map((g, gi) => (
                <div key={g.key} className={clsx('px-2 py-2', gi > 0 && 'border-t border-default')}>
                  <div className="px-1.5 pb-1 flex items-center gap-2">
                    <span className="flex-1 min-w-0 text-[12.5px] font-semibold text-creme truncate">{g.title}</span>
                    {g.items.length > 1 && (
                      <span className="text-[10.5px] font-mono text-creme-faint shrink-0">{g.items.length} versões</span>
                    )}
                  </div>
                  {g.items.map((it) => (
                    <button
                      key={it.id}
                      onClick={() => { close(); onOpen(it.id); }}
                      className={clsx(
                        'w-full flex items-center gap-2.5 px-1.5 py-1.5 rounded-lg text-left transition-colors',
                        it.id === currentId ? 'bg-brand/10' : 'hover:bg-surface-hover',
                      )}
                    >
                      <span className={clsx('w-7 shrink-0 text-[11px] font-mono font-bold', it.id === currentId ? 'text-brand-bright' : 'text-creme-mute')}>
                        v{it.version}
                      </span>
                      <ScoreValue item={it} />
                      <span className="text-[11px] text-creme-faint tabular-nums truncate">{fmtShortDate(it.createdAt)}</span>
                      {it.status !== 'done' && (
                        <span className={clsx('chip !text-[10.5px] ml-auto shrink-0', STATUS_META[it.status].cls)}>
                          {STATUS_META[it.status].label}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </Menu>
  );
}

// ─── Estados de carregamento ───────────────────────────────────────────────

function LoadingSkeleton() {
  return (
    <div className="space-y-3" aria-busy>
      <div className="card p-5">
        <div className="h-2.5 w-32 rounded-full bg-surface-3 animate-pulse" />
        <div className="mt-3 h-5 w-2/5 rounded-full bg-surface-3 animate-pulse" />
        <div className="mt-2.5 h-3 w-3/5 rounded-full bg-surface-3/70 animate-pulse" />
        <div className="mt-4 flex gap-2">
          {[0, 1, 2].map((i) => <div key={i} className="h-6 w-24 rounded-full bg-surface-3/70 animate-pulse" />)}
        </div>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        {[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="card h-[104px] animate-pulse" />)}
      </div>
    </div>
  );
}

function ErrorState({ title, message, onRetry, onBack, backLabel }: { title: string; message: string; onRetry: () => void; onBack: () => void; backLabel: string }) {
  return (
    <div className="card max-w-[520px] mx-auto mt-8 p-8 flex flex-col items-center text-center gap-3">
      <div className="w-11 h-11 rounded-xl bg-semantic-red/10 border border-semantic-red/30 text-semantic-red flex items-center justify-center">
        <AlertTriangle size={18} />
      </div>
      <div className="text-[14px] font-bold text-creme">{title}</div>
      <p className="text-[12.5px] text-creme-mute leading-relaxed">{message}</p>
      <div className="flex items-center gap-2 mt-1">
        <button className="btn btn-ghost" onClick={onRetry}><RotateCcw size={13} /> Tentar de novo</button>
        <button className="btn btn-accent" onClick={onBack}>{backLabel}</button>
      </div>
    </div>
  );
}

// ─── Página ────────────────────────────────────────────────────────────────

export function SimulatorPage() {
  const [params, setParams] = useSearchParams();
  const simId = params.get('sim');
  const tab = parseTab(params.get('tab'));
  const compareParam = params.get('compare');
  const compareId = compareParam && compareParam !== simId ? compareParam : null;
  const focusPersonaId = params.get('persona');
  const composing = !simId || params.get('new') === '1';

  const { state: run, start, resume, cancel, reset } = useSimulationRun();
  const [sim, setSim] = useState<SimulationResult | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [other, setOther] = useState<SimulationResult | null>(null);
  const [otherError, setOtherError] = useState<string | null>(null);
  const [versions, setVersions] = useState<SimulationListItem[]>([]);
  const [counts, setCounts] = useState<{ simId: string; questions: number; debates: number } | null>(null);
  const [preset, setPreset] = useState<AskPreset | null>(null);
  const [visited, setVisited] = useState<Tab[]>([tab]);
  const [composerKey, setComposerKey] = useState(0);
  const [creatingVersion, setCreatingVersion] = useState(false);
  const [exporting, setExporting] = useState<ExportFormat | null>(null);
  const simIdRef = useRef(simId);
  simIdRef.current = simId;

  useEffect(() => {
    const page: LivePage = { simIdRef, setSim, reload: () => setReloadKey((k) => k + 1) };
    livePage = page;
    return () => { if (livePage === page) livePage = null; };
  }, []);

  const current = sim && sim.id === simId ? sim : null;
  const metrics = useMemo(
    () => (current ? computeMetrics(current.personas, current.brief, current.panel?.config.segments) : null),
    [current],
  );

  const go = useCallback((patch: Record<string, string | null>, replace = false) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const key of Object.keys(patch)) {
        const value = patch[key];
        if (value == null) next.delete(key);
        else next.set(key, value);
      }
      return next;
    }, { replace });
  }, [setParams]);

  const openSim = useCallback((id: string) => {
    go({ sim: id, tab: null, compare: null, persona: null, new: null });
  }, [go]);

  const newIdea = useCallback(() => {
    go({ sim: null, tab: null, compare: null, persona: null, new: '1' });
    setComposerKey((k) => k + 1);
  }, [go]);

  // ─── Carregamento ──────────────────────────────────────────────────────

  useEffect(() => {
    setLoadError(null);
    if (!simId) return;
    let alive = true;
    getSimulation(simId)
      .then((s) => { if (alive) setSim(s); })
      .catch((e) => { if (alive) setLoadError(errorText(e)); });
    return () => { alive = false; };
  }, [simId, reloadKey]);

  useEffect(() => {
    setVisited([]);
    setPreset(null);
  }, [simId]);

  useEffect(() => {
    setVisited((v) => (v.indexOf(tab) >= 0 ? v : v.concat(tab)));
  }, [tab, simId]);

  const rootId = current ? current.rootId ?? current.id : null;
  const currentStatus = current?.status ?? null;
  useEffect(() => {
    if (!rootId) {
      setVersions([]);
      return;
    }
    let alive = true;
    listVersions(rootId)
      .then((v) => { if (alive) setVersions(v); })
      .catch(() => { if (alive) setVersions([]); });
    return () => { alive = false; };
  }, [rootId, currentStatus]);

  const currentId = current?.id ?? null;
  useEffect(() => {
    if (!currentId || currentStatus !== 'done') return;
    let alive = true;
    Promise.all([listQuestions(currentId), listDebates(currentId)])
      .then(([q, d]) => { if (alive) setCounts({ simId: currentId, questions: q.length, debates: d.length }); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [currentId, currentStatus, tab]);

  useEffect(() => {
    setOtherError(null);
    if (!compareId) {
      setOther(null);
      return;
    }
    let alive = true;
    getSimulation(compareId)
      .then((s) => { if (alive) setOther(s); })
      .catch((e) => { if (alive) setOtherError(errorText(e)); });
    return () => { alive = false; };
  }, [compareId, reloadKey]);

  // ─── Execução ──────────────────────────────────────────────────────────

  // Only module state from here on: this may run after the page that started the run unmounted.
  const finishRun = useCallback(async (id: string) => {
    const r = getRunState();
    if (r.simulationId === id && r.phase === 'done') elapsedBySim[id] = r.elapsedMs;
    try {
      const full = await getSimulation(id);
      if (!deliverSim(full)) toast(`Simulação concluída: ${simTitle(full)}`, 'green');
    } catch (e) {
      toast(`A simulação terminou, mas o resultado não carregou: ${errorText(e)}`, 'red');
      if (livePage?.simIdRef.current === id) livePage.reload();
    } finally {
      const now = getRunState();
      if (now.simulationId === id && now.phase === 'done') reset();
    }
  }, [reset]);

  const handleRun = useCallback(async ({ simulationId, brief, panel }: { simulationId: string; brief: IdeaBrief; panel: Panel }) => {
    go({ sim: simulationId, tab: null, compare: null, persona: null, new: null });
    const summary = await start(simulationId, panel, brief);
    if (summary) await finishRun(simulationId);
  }, [go, start, finishRun]);

  const handleResume = useCallback(async (id: string) => {
    const busyMsg = 'Já tem uma simulação rodando. Espere terminar ou cancele antes de retomar outra.';
    if (otherRunActive(id)) {
      toast(busyMsg, 'amber');
      return;
    }
    if (resumingIds.has(id) || (runActive() && getRunState().simulationId === id)) return;
    resumingIds.add(id);
    try {
      const fresh = await getSimulation(id);
      deliverSim(fresh);
      // Finished meanwhile (e.g. the synthesis completed after a cancel): show it, don't re-finalize.
      if (fresh.status === 'done') {
        const r = getRunState();
        if (r.simulationId === id && r.phase !== 'generating' && r.phase !== 'synthesizing') reset();
        return;
      }
      if (otherRunActive(id)) {
        toast(busyMsg, 'amber');
        return;
      }
      const summary = await resume(fresh);
      if (summary) await finishRun(id);
    } catch (e) {
      toast(`Não consegui retomar: ${errorText(e)}`, 'red');
    } finally {
      resumingIds.delete(id);
    }
  }, [resume, reset, finishRun]);

  const cancelStale = useCallback(async (id: string) => {
    try {
      await cancelSimulation(id);
      livePage?.reload();
    } catch (e) {
      toast(`Não consegui cancelar: ${errorText(e)}`, 'red');
    }
  }, []);

  // ─── Ações do resultado ────────────────────────────────────────────────

  const handleNewVersion = async () => {
    if (!current || creatingVersion) return;
    setCreatingVersion(true);
    try {
      openSim(await createVersion(current));
    } catch (e) {
      toast(`Não consegui criar a nova versão: ${errorText(e)}`, 'red');
    } finally {
      setCreatingVersion(false);
    }
  };

  const handleExport = async (format: ExportFormat) => {
    if (!current || !metrics || exporting) return;
    setExporting(format);
    const title = simTitle(current);
    const segments = current.panel?.config.segments ?? [];
    try {
      if (format === 'csv') {
        downloadFile(exportFileName(title, 'csv'), buildPersonasCsv(current.personas, segments), 'text/csv;charset=utf-8');
      } else {
        const [questions, debates] = await Promise.all([listQuestions(current.id), listDebates(current.id)]);
        const input: SimulationExportInput = {
          title,
          ideaText: current.ideaText,
          brief: current.brief,
          summary: current.summary,
          metrics,
          personas: current.personas,
          segments,
          materials: current.materials,
          materialReview: current.materialReview,
          costUsd: current.costUsd,
          createdAt: current.createdAt,
          version: current.version,
          questions,
          debates,
        };
        if (format === 'md') downloadFile(exportFileName(title, 'md'), buildReportMarkdown(input), 'text/markdown;charset=utf-8');
        else downloadFile(exportFileName(title, 'html'), buildReportHtml(input), 'text/html;charset=utf-8');
      }
    } catch (e) {
      toast(`Falha ao exportar: ${errorText(e)}`, 'red');
    } finally {
      setExporting(null);
    }
  };

  const handleAskGroup = useCallback((personaIds: string[], filter: PersonaFilter) => {
    setPreset({ personaIds, filter });
    go({ tab: 'questions' });
  }, [go]);

  const consumePreset = useCallback(() => setPreset(null), []);

  const composerInitial = useMemo(() => {
    if (!current || current.status !== 'draft' || !current.brief) return null;
    return {
      simulationId: current.id,
      ideaText: current.ideaText,
      brief: current.brief,
      panel: current.panel,
      materials: current.materials ?? [],
      materialReview: current.materialReview,
      version: current.version,
    };
  }, [current]);

  // ─── Vista ─────────────────────────────────────────────────────────────

  const running = run.phase === 'generating' || run.phase === 'synthesizing';
  const localRun = !composing && run.simulationId === simId && run.phase !== 'idle';
  const runningElsewhere = running && run.simulationId !== simId;

  const progressTitle = current ? (
    <div className="mx-auto max-w-[1180px] mb-3 flex items-center gap-2 min-w-0">
      <span className="text-[11px] font-mono font-bold text-creme-faint shrink-0">v{current.version}</span>
      <span className="text-[13px] font-semibold text-creme-mute truncate">{simTitle(current)}</span>
    </div>
  ) : null;

  let body: ReactNode;
  if (composing) {
    body = <IdeaComposer key={`new-${composerKey}`} initial={null} onRun={handleRun} busy={runningElsewhere} />;
  } else if (localRun) {
    body = (
      <>
        {progressTitle}
        <RunProgress
          total={run.total}
          done={run.done}
          doneAtStart={run.doneAtStart}
          personas={run.personas}
          phase={run.phase === 'done' || run.phase === 'idle' ? 'synthesizing' : run.phase}
          error={run.error}
          failedCount={run.failedSlots.length}
          elapsedMs={run.elapsedMs}
          onCancel={cancel}
          onResume={() => { void handleResume(run.simulationId as string); }}
        />
      </>
    );
  } else if (loadError) {
    body = (
      <ErrorState
        title="Não consegui abrir esta simulação"
        message={loadError}
        onRetry={() => setReloadKey((k) => k + 1)}
        onBack={newIdea}
        backLabel="Nova ideia"
      />
    );
  } else if (!current || !metrics) {
    body = <LoadingSkeleton />;
  } else if (current.status === 'draft') {
    body = <IdeaComposer key={`draft-${current.id}`} initial={composerInitial} onRun={handleRun} busy={runningElsewhere} />;
  } else if (current.panel && RESUMABLE.indexOf(current.status) >= 0) {
    const total = current.panel.slots.length;
    const ready = current.personas.filter((p) => p.slotNo != null).length;
    const stalled = current.status !== 'error' && current.status !== 'canceled';
    body = (
      <>
        {progressTitle}
        <RunProgress
          total={total}
          done={ready}
          doneAtStart={0}
          personas={current.personas}
          phase={current.status === 'canceled' ? 'canceled' : 'error'}
          error={stalled
            ? 'A execução não está ativa nesta aba: a página foi fechada ou recarregada no meio, ou ela está rodando em outra aba.'
            : current.error}
          failedCount={Math.max(0, total - ready)}
          elapsedMs={0}
          onCancel={() => undefined}
          onResume={() => { void handleResume(current.id); }}
          onDiscard={stalled ? () => { void cancelStale(current.id); } : undefined}
        />
      </>
    );
  } else if (compareId) {
    if (otherError) {
      body = (
        <ErrorState
          title="Não consegui abrir a versão pra comparar"
          message={otherError}
          onRetry={() => setReloadKey((k) => k + 1)}
          onBack={() => go({ compare: null })}
          backLabel="Voltar ao resultado"
        />
      );
    } else if (!other || other.id !== compareId) {
      body = <LoadingSkeleton />;
    } else {
      const otherFirst = (other.version - current.version || Date.parse(other.createdAt) - Date.parse(current.createdAt)) < 0;
      body = (
        <CompareView
          a={otherFirst ? other : current}
          b={otherFirst ? current : other}
          onClose={() => go({ compare: null })}
        />
      );
    }
  } else {
    const segments = current.panel?.config.segments ?? [];
    const countsFor = counts && counts.simId === current.id ? counts : null;
    const elapsed = elapsedBySim[current.id];
    const compareOptions = versions.filter((v) => v.id !== current.id);

    const actions = (
      <>
        <button
          onClick={handleNewVersion}
          disabled={!current.brief || creatingVersion}
          title={current.brief ? 'Clona ficha, painel e material pra você ajustar e rodar de novo' : 'Simulação v1: comece uma nova ideia'}
          className="btn btn-ghost disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {creatingVersion ? <Loader2 size={13} className="animate-spin" /> : <GitBranch size={13} />}
          Nova versão
        </button>
        {versions.length >= 2 && compareOptions.length > 0 && (
          <Menu label="Comparar" icon={<GitCompare size={13} />} width={300}>
            {(close) => (
              <div className="py-1">
                <div className="px-3 pt-2 pb-1.5 text-[10.5px] uppercase tracking-wider font-bold text-creme-faint">
                  Comparar v{current.version} com
                </div>
                {compareOptions.map((v) => (
                  <MenuItem
                    key={v.id}
                    icon={<span className="text-[11px] font-mono font-bold">v{v.version}</span>}
                    label={v.score != null ? `Score ${Math.round(v.score)}` : STATUS_META[v.status].label}
                    sub={`${fmtShortDate(v.createdAt)}${v.status !== 'done' ? ' · ainda sem resultado' : ''}`}
                    disabled={v.status !== 'done'}
                    onClick={() => { close(); go({ compare: v.id }); }}
                  />
                ))}
              </div>
            )}
          </Menu>
        )}
        <Menu label="Exportar" icon={<Download size={13} />} width={290} busy={exporting !== null}>
          {(close) => (
            <div className="py-1">
              <MenuItem
                icon={<FileCode2 size={14} />}
                label="Relatório HTML"
                sub="Pronto pra abrir no navegador ou salvar em PDF"
                onClick={() => { close(); void handleExport('html'); }}
              />
              <MenuItem
                icon={<FileText size={14} />}
                label="Relatório Markdown"
                sub="Pra colar em docs, Notion ou no chat"
                onClick={() => { close(); void handleExport('md'); }}
              />
              <MenuItem
                icon={<FileSpreadsheet size={14} />}
                label="Personas em CSV"
                sub={`${current.personas.length} linhas, abre no Excel`}
                onClick={() => { close(); void handleExport('csv'); }}
              />
            </div>
          )}
        </Menu>
      </>
    );

    const tabDefs: { id: Tab; label: string; icon: ReactNode; count?: number }[] = [
      { id: 'overview', label: 'Visão geral', icon: <LayoutDashboard size={13} /> },
      { id: 'personas', label: 'Personas', icon: <Users size={13} />, count: current.personas.length },
      { id: 'metrics', label: 'Métricas', icon: <BarChart3 size={13} /> },
      { id: 'debate', label: 'Debate', icon: <Swords size={13} />, count: countsFor?.debates || undefined },
      { id: 'questions', label: 'Perguntas', icon: <MessagesSquare size={13} />, count: countsFor?.questions || undefined },
    ];

    const renderTab = (t: Tab): ReactNode => {
      switch (t) {
        case 'overview': return <OverviewTab sim={current} metrics={metrics} />;
        case 'personas': return (
          <PersonasTab
            sim={current}
            personas={current.personas}
            segments={segments}
            onAskGroup={handleAskGroup}
            focusPersonaId={focusPersonaId}
          />
        );
        case 'metrics': return <MetricsTab sim={current} metrics={metrics} />;
        case 'debate': return <DebateTab sim={current} personas={current.personas} />;
        case 'questions': return (
          <QuestionsTab sim={current} personas={current.personas} preset={preset} onPresetConsumed={consumePreset} />
        );
      }
    };

    body = (
      <div className="space-y-4">
        <ResultHeader
          sim={current}
          metrics={metrics}
          elapsedLabel={elapsed != null ? fmtElapsed(elapsed) : undefined}
          actions={actions}
        />
        <div className="flex items-center gap-1 border-b border-default overflow-x-auto">
          {tabDefs.map((t) => (
            <TabBtn
              key={t.id}
              active={tab === t.id}
              onClick={() => go({ tab: t.id === 'overview' ? null : t.id, persona: null }, true)}
              icon={t.icon}
              label={t.label}
              count={t.count}
            />
          ))}
        </div>
        {TAB_ORDER.filter((t) => visited.indexOf(t) >= 0).map((t) => (
          <div key={`${current.id}-${t}`} className={t === tab ? 'page-enter' : 'hidden'}>
            {renderTab(t)}
          </div>
        ))}
      </div>
    );
  }

  return (
    <>
      <div className="flex items-center justify-between gap-3 mb-4 flex-wrap">
        <div className="flex items-center gap-2 text-[15px] font-bold text-creme min-w-0">
          <Users size={16} className="text-creme-mute shrink-0" /> Simulador de Ideias
          <span className="hidden md:inline text-[12px] font-mono font-normal text-creme-faint ml-1 truncate">
            · teste uma ideia com um painel de personas sintéticas antes de investir
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={newIdea} className={clsx('btn', composing ? 'btn-ghost' : 'btn-accent')}>
            <Plus size={13} /> Nova ideia
          </button>
          <HistoryMenu currentId={composing ? null : simId} onOpen={openSim} />
        </div>
      </div>

      {runningElsewhere && run.simulationId && (
        <button
          onClick={() => openSim(run.simulationId as string)}
          className="w-full mb-4 flex items-center gap-2.5 rounded-xl border border-semantic-blue/30 bg-semantic-blue/10 px-3.5 py-2.5 text-left text-[12.5px] text-semantic-blue hover:bg-semantic-blue/15 transition-colors"
        >
          <span className="w-2 h-2 rounded-full bg-semantic-blue animate-pulse shrink-0" />
          <span className="flex-1 min-w-0">
            Uma simulação está rodando ({run.phase === 'synthesizing' ? 'sintetizando o veredito' : `${run.done}/${run.total} personas`}).
          </span>
          <span className="font-semibold shrink-0">Ver progresso</span>
        </button>
      )}

      {body}
    </>
  );
}
