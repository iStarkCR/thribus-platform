/**
 * Aba "Escritório" de Colaboradores Digitais: monta o motor 3D (engine.ts) e o
 * HUD em React por cima do canvas. O motor é imperativo; aqui só alimentamos
 * entrada (time + demandas reais) e refletimos o que ele reporta (seleção,
 * feed, contadores). Ver docs/ESCRITORIO-3D.md.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { clsx } from 'clsx';
import {
  AlertTriangle,
  Armchair,
  ArrowRightLeft,
  BrickWall,
  Briefcase,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronsDown,
  Coffee,
  Focus,
  Gamepad2,
  Gauge,
  House,
  Hourglass,
  Info,
  Loader2,
  Maximize2,
  MessageCircle,
  Minimize2,
  Minus,
  MonitorX,
  Moon,
  PackagePlus,
  Plus,
  Presentation,
  RotateCcw,
  RotateCw,
  Scissors,
  Send,
  Signpost,
  Sun,
  SunMoon,
  Sunset,
  Tag,
  Users,
  X,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import thribusMark from '@/assets/thribus-mark.svg';
import type { Agent, Sector } from '@/types';
import type { Demand } from '@/services/demands';
import type { AgentLive } from '@/lib/agent-live-stats';
import {
  decorKey,
  loadOfficeLayout,
  readCachedOfficeLayout,
  readOfficeLayoutDraft,
  saveOfficeLayout,
  subscribeOfficeLayout,
  writeOfficeLayoutDraft,
  type OfficeLayoutDraft,
  type OfficeLayoutScope,
} from '@/services/office-layout';
import {
  listStatusComponents,
  listStatusIncidents,
  platformConfigured,
  type StatusComponent,
  type StatusIncident,
} from '@/services/platform';
import { createOfficeEngine } from './engine/engine';
import type { OfficeEngineApi, OfficeStats } from './engine/contracts';
import {
  CEO_ID,
  type DecorOverrides,
  type DecorRoomInfo,
  type DecorRoomStyle,
  type DecorSelection,
  type DecorState,
  type FeedEntry,
  type FeedKind,
  type LevelInfo,
  type OfficeAgent,
  type OfficeInput,
  type OfficeSector,
  type QualityMode,
  type SystemComponentStatus,
  type SystemStatus,
  type TimeOfDayMode,
  type WallMode,
} from './engine/types';
import { safeHex } from './engine/palette';
import { OfficeInspector } from './OfficeInspector';
import { OfficeDecorPanel, type DecorConfirm } from './OfficeDecorPanel';
import { INTERNAL_COMPANY, companyLabel } from './OfficeChat';
import './office.css';

// ─── Preferências (localStorage) ─────────────────────────────────────────────

const PREFS_KEY = 'office:prefs';
const HINT_KEY = 'office:hint-dismissed';
const NO_COMPANY = 'Sem empresa';
const FEED_KEEP = 50;
/** Fator aplicado à distância da câmera (< 1 aproxima). */
const ZOOM_STEP = 0.8;
const DECOR_IDLE: DecorState = { active: false, dirty: false, canUndo: false, canRedo: false, placing: null, invalid: null };
const STATUS_POLL_MS = 60_000;
const STATUS_INCIDENTS_LIMIT = 50;
/** Falhas seguidas antes de o telão cair para "Sem dados" (rede voltando do sono, soluço do Supabase). */
const STATUS_FAILURES_TO_CLEAR = 3;

interface LayoutNotice {
  tone: 'busy' | 'ok' | 'info' | 'error';
  text: string;
  retry?: () => void;
}

interface OfficePrefs {
  wallMode: WallMode;
  timeOfDay: TimeOfDayMode;
  quality: QualityMode;
  showNames: boolean;
  showRoomLabels: boolean;
}

const WALL_MODES: { value: WallMode; label: string; icon: LucideIcon }[] = [
  { value: 'up', label: 'Paredes altas', icon: BrickWall },
  { value: 'cutaway', label: 'Corte', icon: Scissors },
  { value: 'down', label: 'Paredes baixas', icon: ChevronsDown },
];
const TIME_MODES: { value: TimeOfDayMode; label: string; icon: LucideIcon }[] = [
  { value: 'auto', label: 'Automático', icon: SunMoon },
  { value: 'day', label: 'Dia', icon: Sun },
  { value: 'sunset', label: 'Pôr do sol', icon: Sunset },
  { value: 'night', label: 'Noite', icon: Moon },
];
const QUALITY_MODES: { value: QualityMode; label: string; icon?: LucideIcon }[] = [
  { value: 'high', label: 'Alta' },
  { value: 'balanced', label: 'Equilibrada' },
  { value: 'low', label: 'Leve' },
];

function defaultQuality(): QualityMode {
  if (typeof window === 'undefined') return 'balanced';
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency ?? 8 : 8;
  return coarse || cores <= 4 ? 'low' : 'balanced';
}

function readPrefs(): OfficePrefs {
  const base: OfficePrefs = { wallMode: 'cutaway', timeOfDay: 'auto', quality: defaultQuality(), showNames: true, showRoomLabels: true };
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return base;
    const p = JSON.parse(raw) as Partial<Record<keyof OfficePrefs, unknown>>;
    return {
      wallMode: WALL_MODES.some((m) => m.value === p.wallMode) ? (p.wallMode as WallMode) : base.wallMode,
      timeOfDay: TIME_MODES.some((m) => m.value === p.timeOfDay) ? (p.timeOfDay as TimeOfDayMode) : base.timeOfDay,
      quality: QUALITY_MODES.some((m) => m.value === p.quality) ? (p.quality as QualityMode) : base.quality,
      showNames: typeof p.showNames === 'boolean' ? p.showNames : base.showNames,
      showRoomLabels: typeof p.showRoomLabels === 'boolean' ? p.showRoomLabels : base.showRoomLabels,
    };
  } catch {
    return base;
  }
}

function readHintDismissed(): boolean {
  try {
    return localStorage.getItem(HINT_KEY) === '1';
  } catch {
    return false;
  }
}

// ─── Entrada do motor ────────────────────────────────────────────────────────

const companyOf = (a: Agent) => a.client?.trim() || NO_COMPANY;

function agentName(a: Agent): string {
  return a.displayName?.trim() || a.name;
}

function buildInput(company: string, list: Agent[], sectorById: Map<string, Sector>, ceoName?: string): OfficeInput {
  const used = new Map<string, OfficeSector>();
  const officeAgents: OfficeAgent[] = list.map((a) => {
    const sec = a.sectorId ? sectorById.get(a.sectorId) : undefined;
    if (sec && !used.has(sec.id)) {
      const os: OfficeSector = { id: sec.id, name: sec.name, color: safeHex(sec.color), sortOrder: sec.sortOrder };
      if (sec.parentId) os.parentId = sec.parentId;
      used.set(sec.id, os);
    }
    return {
      id: a.id,
      name: agentName(a),
      role: a.sector,
      sectorId: sec ? sec.id : null,
      status: a.status,
      isSupervisor: !!a.isSupervisor,
      color: a.color || undefined,
      avatarUrl: a.avatarUrl || undefined,
    };
  });
  return {
    companyName: companyLabel(company),
    agents: officeAgents,
    sectors: [...used.values()].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    ceoName: ceoName || undefined,
  };
}

/** Chave estável do que importa ao motor — evita reconstruir o mundo a cada render. */
function inputKeyOf(company: string, list: Agent[], sectorById: Map<string, Sector>, ceoName?: string): string {
  const parts = [company, ceoName ?? ''];
  for (const a of list) {
    const sec = a.sectorId ? sectorById.get(a.sectorId) : undefined;
    parts.push(
      [a.id, a.status, agentName(a), a.sector, a.isSupervisor ? 1 : 0, a.color ?? '', a.avatarUrl ?? '', sec ? `${sec.id}:${sec.name}:${sec.color ?? ''}:${sec.sortOrder}:${sec.parentId ?? ''}` : ''].join('|'),
    );
  }
  return parts.join('\n');
}

// ─── Feed ────────────────────────────────────────────────────────────────────

const FEED_ICON: Record<FeedKind, { icon: LucideIcon; cls: string }> = {
  delegation: { icon: Send, cls: 'text-brand-bright bg-brand/12' },
  handoff: { icon: ArrowRightLeft, cls: 'text-brand-bright bg-brand/12' },
  done: { icon: CheckCircle2, cls: 'text-semantic-green bg-semantic-green/12' },
  error: { icon: AlertTriangle, cls: 'text-semantic-red bg-semantic-red/12' },
  started: { icon: Zap, cls: 'text-brand-bright bg-brand/12' },
  waiting: { icon: Hourglass, cls: 'text-semantic-amber bg-semantic-amber/12' },
  chat: { icon: MessageCircle, cls: 'text-creme-dim bg-creme/[0.06]' },
  meeting: { icon: Users, cls: 'text-gold-bright bg-gold/12' },
  break: { icon: Coffee, cls: 'text-creme-dim bg-creme/[0.06]' },
};

function relTime(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return 'agora';
  const m = Math.max(1, Math.round(s / 60));
  if (m < 60) return `há ${m} min`;
  return `há ${Math.floor(m / 60)} h`;
}

function exitFullscreen(): void {
  if (typeof document !== 'undefined' && document.fullscreenElement) void document.exitFullscreen().catch(() => {});
}

// ─── Status dos sistemas (telão da sala de servidores) ───────────────────────

/** status_components.status → telão. Valor fora da lista conta como degradado, como na página de Status. */
const COMPONENT_STATUS: Record<string, SystemComponentStatus | undefined> = {
  operational: 'operational',
  degraded_performance: 'degraded',
  degraded: 'degraded',
  partial_outage: 'partial_outage',
  major_outage: 'major_outage',
  maintenance: 'maintenance',
};

function toSystemStatus(components: StatusComponent[], incidents: StatusIncident[], updatedAt: string): SystemStatus | null {
  const openIncidents = incidents.filter((i) => i.status !== 'resolved').length;
  if (components.length === 0 && openIncidents === 0) return null;
  return {
    updatedAt,
    components: components.map((c) => ({
      id: c.id,
      name: c.name,
      status: COMPONENT_STATUS[c.status] ?? 'degraded',
      uptime30d: Number.isFinite(c.uptime30dPct) ? c.uptime30dPct : null,
    })),
    openIncidents,
  };
}

/** Mesmo estado, ignorando a hora da consulta. */
function sameStatus(a: SystemStatus | null, b: SystemStatus | null): boolean {
  if (!a || !b) return a === b;
  return a.openIncidents === b.openIncidents && JSON.stringify(a.components) === JSON.stringify(b.components);
}

// ─── Andares ─────────────────────────────────────────────────────────────────

function sameLevels(a: LevelInfo[], b: LevelInfo[]): boolean {
  return a.length === b.length && a.every((l, i) => l.index === b[i].index && l.label === b[i].label && l.kind === b[i].kind && l.elevation === b[i].elevation);
}

function isTextField(t: HTMLElement | null): boolean {
  return !!t && (t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
}

// ─── Componente ──────────────────────────────────────────────────────────────

export interface OfficeViewProps {
  agents: Agent[];
  sectors: Sector[];
  demands: Demand[];
  byAgent: Map<string, AgentLive>;
  demandsConfigured: boolean;
  /** Nome do usuário logado (CEO humano). Ausente = sala do CEO vazia. */
  ceoName?: string;
  onOpenChat: (a: Agent) => void;
  onConfig: (a: Agent) => void;
  /** Saída do estado de erro (ex.: voltar ao Organograma). */
  onExit?: () => void;
  /** Força o chat inline indisponível (pré-visualização sem login). */
  chatDisabledReason?: string;
  /** Usuário logado: sem ele o layout do modo decoração fica só neste navegador. */
  userId?: string | null;
  /**
   * Status para o telão da sala de servidores. Informado (inclusive null), substitui a consulta
   * periódica a status_components/status_incidents (pré-visualização).
   */
  systemStatus?: SystemStatus | null;
}

type Phase = 'loading' | 'ready' | 'error';

export function OfficeView({
  agents,
  sectors,
  demands,
  byAgent,
  demandsConfigured,
  ceoName,
  onOpenChat,
  onConfig,
  onExit,
  chatDisabledReason,
  userId = null,
  systemStatus,
}: OfficeViewProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<OfficeEngineApi | null>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [prefs, setPrefs] = useState<OfficePrefs>(readPrefs);
  const [feed, setFeed] = useState<FeedEntry[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [following, setFollowing] = useState(false);
  const [controlling, setControlling] = useState(false);
  const [allHands, setAllHands] = useState(false);
  // Andares: o motor manda (seletor, seguir alguém, foco em sala de outro andar); a UI espelha.
  const [levels, setLevels] = useState<LevelInfo[]>([]);
  const [level, setLevel] = useState(0);
  const [hintDismissed, setHintDismissed] = useState(readHintDismissed);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const fullscreenEnabled = typeof document !== 'undefined' && !!document.fullscreenEnabled;
  // Modo decoração
  const [decorating, setDecorating] = useState(false);
  const [decorState, setDecorState] = useState<DecorState>(DECOR_IDLE);
  const [decorSel, setDecorSel] = useState<DecorSelection | null>(null);
  const [decorRoom, setDecorRoom] = useState<DecorRoomInfo | null>(null);
  /** Salas editáveis do andar em vista (lista do painel). */
  const [decorRoomList, setDecorRoomList] = useState<DecorRoomInfo[]>([]);
  const [decorConfirm, setDecorConfirm] = useState<DecorConfirm>(null);
  const [layoutNotice, setLayoutNotice] = useState<LayoutNotice | null>(null);
  /** Layout salvo da empresa atual já carregado (antes disso decorar partiria de uma base velha). */
  const [layoutLoaded, setLayoutLoaded] = useState(false);
  /** Sessão que começou de um rascunho recuperado: ainda precisa ser salva. */
  const [decorUnsynced, setDecorUnsynced] = useState(false);
  /** Rascunho de uma sessão anterior oferecido no painel. */
  const [draftOffer, setDraftOffer] = useState<OfficeLayoutDraft | null>(null);
  /** Empresa escolhida no seletor enquanto a sessão tinha alterações (aguarda confirmação). */
  const [switchTarget, setSwitchTarget] = useState<string | null>(null);
  const decoratingRef = useRef(false);
  decoratingRef.current = decorating;
  const decorDirty = decorating && (decorState.dirty || decorUnsynced);
  const decorDirtyRef = useRef(false);
  decorDirtyRef.current = decorDirty;
  const decorConfirmRef = useRef<DecorConfirm>(null);
  decorConfirmRef.current = decorConfirm;
  /** decorKey dos overrides em vigor no motor (null = ainda não informado a este motor). */
  const appliedLayoutRef = useRef<string | null>(null);
  /** Mudança remota que chegou durante a decoração: aplicada se a sessão não salvar nada. */
  const pendingRemoteRef = useRef<{ data: DecorOverrides | null } | null>(null);
  /** Escopo da sessão de decoração em andamento (onde o rascunho é gravado). */
  const decorScopeRef = useRef<OfficeLayoutScope | null>(null);
  /** A sessão já gravou rascunho (voltar a "sem alterações" apaga; antes disso o antigo fica). */
  const draftTouchedRef = useRef(false);
  /** Layout salvo antes de recuperar um rascunho: volta a ele se a sessão for descartada. */
  const recoverBaseRef = useRef<{ data: DecorOverrides } | null>(null);
  const saveSeqRef = useRef(0);
  /** Último save por escopo: resultado de um save superado não vira aviso nem retry. */
  const latestSaveRef = useRef(new Map<string, number>());

  // ─── Empresas ──────────────────────────────────────────────────────────────
  const companies = useMemo(() => {
    const map = new Map<string, { key: string; count: number; hasSupervisor: boolean }>();
    for (const a of agents) {
      const key = companyOf(a);
      const c = map.get(key) ?? { key, count: 0, hasSupervisor: false };
      c.count++;
      if (a.isSupervisor) c.hasSupervisor = true;
      map.set(key, c);
    }
    return [...map.values()].sort((a, b) => companyLabel(a.key).localeCompare(companyLabel(b.key)));
  }, [agents]);

  const defaultCompany = useMemo(() => {
    if (companies.some((c) => c.key === INTERNAL_COMPANY)) return INTERNAL_COMPANY;
    const withSup = companies.find((c) => c.hasSupervisor);
    if (withSup) return withSup.key;
    return companies.reduce<string | null>((best, c) => (best === null || c.count > (companies.find((x) => x.key === best)?.count ?? 0) ? c.key : best), null);
  }, [companies]);

  const [pickedCompany, setPickedCompany] = useState<string | null>(null);
  const company = pickedCompany && companies.some((c) => c.key === pickedCompany) ? pickedCompany : defaultCompany ?? NO_COMPANY;

  const companyAgents = useMemo(() => agents.filter((a) => companyOf(a) === company), [agents, company]);
  const agentById = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);
  const sectorById = useMemo(() => new Map(sectors.map((s) => [s.id, s])), [sectors]);

  const inputKey = inputKeyOf(company, companyAgents, sectorById, ceoName);
  const input = useMemo(
    () => buildInput(company, companyAgents, sectorById, ceoName),
    // A chave cobre tudo que buildInput lê; arrays novos com o mesmo conteúdo não reconstroem.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [inputKey],
  );

  const idsKey = companyAgents.map((a) => a.id).join(',');
  const companyIds = useMemo(() => new Set(idsKey ? idsKey.split(',') : []), [idsKey]);
  const companyDemands = useMemo(
    () => (demandsConfigured ? demands.filter((d) => companyIds.has(d.agentId)) : []),
    [demands, companyIds, demandsConfigured],
  );

  // ─── Motor ─────────────────────────────────────────────────────────────────
  const cbRef = useRef({
    onSelect: (_id: string | null) => {},
    onFeed: (_e: FeedEntry) => {},
    onDecorSelect: (_sel: DecorSelection | null) => {},
    onDecorRoom: (_room: DecorRoomInfo | null) => {},
    onDecorState: (_s: DecorState) => {},
    onLevelChange: (_level: number) => {},
  });
  cbRef.current.onSelect = (id) => {
    if (decoratingRef.current) return;
    setSelectedId(id);
    setFollowing(false);
  };
  cbRef.current.onFeed = (entry) => setFeed((prev) => [entry, ...prev].slice(0, FEED_KEEP));
  cbRef.current.onDecorSelect = (sel) => setDecorSel(sel);
  cbRef.current.onDecorRoom = (room) => setDecorRoom(room);
  cbRef.current.onDecorState = (s) => setDecorState(s);
  cbRef.current.onLevelChange = (l) => setLevel(l);

  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let alive = true;
    let api: OfficeEngineApi;
    const p = prefsRef.current;
    /** Andares da planta montada (trocar de empresa remonta). */
    const readLevels = () => {
      const next = api.getLevels();
      setLevels((prev) => (sameLevels(prev, next) ? prev : next));
      setLevel(api.getLevel());
    };
    try {
      api = createOfficeEngine(
        host,
        {
          onSelect: (id) => alive && cbRef.current.onSelect(id),
          onFeed: (entry) => alive && cbRef.current.onFeed(entry),
          onReady: () => {
            if (!alive) return;
            setPhase('ready');
            readLevels();
          },
          onLevelChange: (l) => alive && cbRef.current.onLevelChange(l),
          onFollowChange: (f) => alive && setFollowing(f),
          onAllHandsChange: (on) => alive && setAllHands(on),
          onDecorSelect: (sel) => alive && cbRef.current.onDecorSelect(sel),
          onDecorRoom: (room) => alive && cbRef.current.onDecorRoom(room),
          onDecorState: (st) => alive && cbRef.current.onDecorState(st),
          onError: (err) => {
            console.error('[office] erro no motor 3D', err);
            if (alive) setPhase('error');
          },
        },
        { quality: p.quality },
      );
    } catch (err) {
      console.error('[office] não foi possível iniciar o 3D', err);
      setPhase('error');
      return;
    }
    api.setWallMode(p.wallMode);
    api.setTimeOfDay(p.timeOfDay);
    api.setShowNames(p.showNames);
    api.setShowRoomLabels(p.showRoomLabels);
    appliedLayoutRef.current = null;
    setEngine(api);
    return () => {
      alive = false;
      api.dispose();
      setEngine(null);
    };
  }, []);

  // ─── Layout salvo (modo decoração) ─────────────────────────────────────────
  const workspaceId = useMemo(() => companyAgents.find((a) => a.workspaceId)?.workspaceId ?? null, [companyAgents]);
  const layoutScope = useMemo<OfficeLayoutScope>(() => ({ workspaceId, companyKey: company }), [workspaceId, company]);

  const applyLayout = useCallback(
    (ov: DecorOverrides | null) => {
      if (!engine) return;
      const key = decorKey(ov);
      if (key === appliedLayoutRef.current) return;
      appliedLayoutRef.current = key;
      engine.setDecorOverrides(key ? ov : null);
    },
    [engine],
  );

  /** Sai do modo decoração (commit = mantém as edições). Retorna os overrides em vigor. */
  const leaveDecor = useCallback(
    (commit: boolean): DecorOverrides | null => {
      if (!engine) return null;
      const changed = commit && decorDirtyRef.current;
      const ov = engine.setDecorMode(false, commit);
      decoratingRef.current = false;
      decorScopeRef.current = null;
      draftTouchedRef.current = false;
      setDecorating(false);
      setDecorState(DECOR_IDLE);
      setDecorUnsynced(false);
      setDraftOffer(null);
      setDecorSel(null);
      setDecorRoom(null);
      setDecorConfirm(null);
      setSwitchTarget(null);
      const pending = pendingRemoteRef.current;
      pendingRemoteRef.current = null;
      const base = recoverBaseRef.current;
      recoverBaseRef.current = null;
      if (changed) appliedLayoutRef.current = decorKey(ov);
      else if (pending) applyLayout(pending.data);
      // Rascunho recuperado e não salvo: o motor ficou com ele como base; volta ao salvo.
      else if (base) applyLayout(base.data);
      return ov;
    },
    [engine, applyLayout],
  );

  // Escopo mudou decorando sem passar pelo seletor (ex.: workspace do time recarregado):
  // encerra antes de carregar o layout novo (precisa rodar antes do efeito abaixo). As
  // alterações continuam no rascunho da empresa anterior.
  useEffect(() => {
    if (!decoratingRef.current) return;
    const dirty = decorDirtyRef.current;
    leaveDecor(false);
    if (dirty) setLayoutNotice({ tone: 'info', text: 'Decoração interrompida: recupere o rascunho no modo decoração' });
  }, [layoutScope, leaveDecor]);

  // Declarado antes do setInput: na troca de empresa o motor já recebe os overrides
  // (cache local) antes da planta nova e monta uma vez só; o remoto confirma depois.
  useEffect(() => {
    if (!engine) return;
    let alive = true;
    setLayoutLoaded(false);
    applyLayout(readCachedOfficeLayout(layoutScope));
    const fromRemote = (ov: DecorOverrides | null) => {
      if (!alive) return;
      if (decoratingRef.current) pendingRemoteRef.current = { data: ov };
      else applyLayout(ov);
    };
    loadOfficeLayout(layoutScope, userId)
      .then((rec) => fromRemote(rec ? rec.data : null))
      .catch((err) => console.warn('[office] não foi possível carregar o layout salvo', err))
      .finally(() => {
        if (alive) setLayoutLoaded(true);
      });
    const unsub = subscribeOfficeLayout(layoutScope, userId, fromRemote);
    return () => {
      alive = false;
      unsub();
    };
  }, [engine, layoutScope, userId, applyLayout]);

  useEffect(() => {
    if (engine && input.agents.length > 0) engine.setInput(input);
  }, [engine, input]);

  useEffect(() => {
    engine?.setDemands(companyDemands);
  }, [engine, companyDemands]);

  // ─── Status dos sistemas (telão da sala de servidores) ─────────────────────
  const [fetchedStatus, setFetchedStatus] = useState<SystemStatus | null>(null);
  const statusFromProp = systemStatus !== undefined;
  useEffect(() => {
    if (statusFromProp || !platformConfigured) return;
    let alive = true;
    let busy = false;
    let lastAt = 0;
    let warned = false;
    let failures = 0;
    const load = async () => {
      if (busy || document.hidden) return;
      busy = true;
      lastAt = Date.now();
      try {
        const [components, incidents] = await Promise.all([listStatusComponents(), listStatusIncidents(STATUS_INCIDENTS_LIMIT)]);
        if (!alive) return;
        const next = toSystemStatus(components, incidents, new Date().toISOString());
        // Estado igual: mantém o objeto (e a hora em que ele apareceu) para o telão não ser
        // redesenhado nem gerar textura nova a cada consulta.
        setFetchedStatus((prev) => (sameStatus(prev, next) ? prev : next));
        failures = 0;
        warned = false;
      } catch (err) {
        if (!alive) return;
        if (!warned) {
          warned = true;
          console.warn('[office] status dos sistemas indisponível', err);
        }
        // Uma ou duas consultas falhas mantêm o último estado bom: zerar derrubaria o monitor
        // do NOC e a volta anunciaria o mesmo incidente de novo no feed.
        if (++failures >= STATUS_FAILURES_TO_CLEAR) setFetchedStatus(null);
      } finally {
        busy = false;
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), STATUS_POLL_MS);
    const onVisibility = () => {
      if (!document.hidden && Date.now() - lastAt >= STATUS_POLL_MS) void load();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [statusFromProp]);

  const liveStatus = systemStatus !== undefined ? systemStatus : fetchedStatus;
  useEffect(() => {
    engine?.setSystemStatus(liveStatus);
  }, [engine, liveStatus]);

  // ─── Preferências ──────────────────────────────────────────────────────────
  const updatePrefs = useCallback((patch: Partial<OfficePrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      } catch {
        /* quota/privado */
      }
      return next;
    });
  }, []);

  useEffect(() => {
    engine?.setWallMode(prefs.wallMode);
  }, [engine, prefs.wallMode]);

  useEffect(() => {
    engine?.setTimeOfDay(prefs.timeOfDay);
  }, [engine, prefs.timeOfDay]);
  useEffect(() => {
    engine?.setQuality(prefs.quality);
  }, [engine, prefs.quality]);
  useEffect(() => {
    engine?.setShowNames(prefs.showNames);
  }, [engine, prefs.showNames]);
  useEffect(() => {
    engine?.setShowRoomLabels(prefs.showRoomLabels);
  }, [engine, prefs.showRoomLabels]);

  // ─── Tela cheia ────────────────────────────────────────────────────────────
  useEffect(() => {
    const on = () => setIsFullscreen(!!rootRef.current && document.fullscreenElement === rootRef.current);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) exitFullscreen();
    else void rootRef.current?.requestFullscreen().catch(() => {});
  };

  // ─── Andares ───────────────────────────────────────────────────────────────
  const multiLevel = levels.length > 1;
  const roofLevel = levels.find((l) => l.kind === 'roof') ?? null;
  /** O botão de telhado equivale à laje em vista. */
  const roof = roofLevel !== null && level === roofLevel.index;

  const goLevel = useCallback(
    (l: number) => {
      if (!engine) return;
      engine.setLevel(l);
      setLevel(engine.getLevel());
    },
    [engine],
  );

  const toggleRoof = () => {
    if (!engine) return;
    // Ligar põe a laje em vista; desligar volta ao andar de antes (o motor lembra qual).
    engine.setRoof(!roof);
    setLevel(engine.getLevel());
  };

  // PageUp/PageDown sobem/descem um andar. Fora de campos de texto e sem Ctrl/Cmd/Alt
  // (Ctrl+PageUp/PageDown trocam a aba do navegador).
  useEffect(() => {
    if (!engine || levels.length < 2) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== 'PageUp' && e.key !== 'PageDown') || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (isTextField(t)) return;
      // Painéis com rolagem (feed, inspetor, catálogo): PageUp/PageDown rolam o painel.
      if (t?.closest('.overflow-y-auto')) return;
      const inOffice = !t || t === document.body || t === document.documentElement || !!rootRef.current?.contains(t);
      if (!inOffice) return;
      e.preventDefault();
      if (e.repeat) return;
      const i = levels.findIndex((l) => l.index === level);
      const next = levels[i + (e.key === 'PageUp' ? 1 : -1)];
      if (next) goLevel(next.index);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [engine, levels, level, goLevel]);

  // ─── Dica de controles ─────────────────────────────────────────────────────
  const dismissHint = useCallback(() => {
    setHintDismissed((was) => {
      if (!was) {
        try {
          localStorage.setItem(HINT_KEY, '1');
        } catch {
          /* quota/privado */
        }
      }
      return true;
    });
  }, []);

  // ─── Seleção / foco ────────────────────────────────────────────────────────
  const stopFollowing = useCallback(
    (id: string | null) => {
      if (engine && id) engine.focusAgent(id, false);
      setFollowing(false);
    },
    [engine],
  );

  const pickAgent = useCallback(
    (id: string) => {
      if (!engine || decoratingRef.current) return;
      engine.select(id);
      engine.focusAgent(id);
      setSelectedId(id);
      setFollowing(false);
    },
    [engine],
  );

  const closeInspector = useCallback(() => {
    if (following) stopFollowing(selectedId);
    engine?.select(null);
    setSelectedId(null);
  }, [engine, following, selectedId, stopFollowing]);

  const toggleFollow = () => {
    if (!engine || !selectedId) return;
    if (following) stopFollowing(selectedId);
    else {
      engine.focusAgent(selectedId, true);
      setFollowing(true);
    }
  };

  const switchCompany = (key: string) => {
    engine?.select(null);
    setSelectedId(null);
    setFollowing(false);
    setFeed([]);
    setPickedCompany(key);
    if (engine) setPhase('loading');
  };

  const changeCompany = (key: string) => {
    if (key === company) return;
    // Decorando com alterações: confirma no rodapé do painel antes de descartar.
    if (decoratingRef.current && decorDirtyRef.current) {
      setSwitchTarget(key);
      setDecorConfirm('switch');
      return;
    }
    switchCompany(key);
  };

  // ─── Modo decoração: entrar/sair/salvar ────────────────────────────────────
  const enterDecor = () => {
    if (!engine || phase !== 'ready' || !layoutLoaded || decorating) return;
    engine.select(null);
    setSelectedId(null);
    setFollowing(false);
    if (controlling) {
      engine.setAvatarControl(false);
      setControlling(false);
    }
    if (allHands) {
      engine.endAllHands();
      setAllHands(false);
    }
    pendingRemoteRef.current = null;
    recoverBaseRef.current = null;
    draftTouchedRef.current = false;
    decorScopeRef.current = layoutScope;
    const draft = readOfficeLayoutDraft(layoutScope);
    const offer = draft && decorKey(draft.data) !== (appliedLayoutRef.current ?? '') ? draft : null;
    // Igual ao que já está em vigor (ex.: salvou e o rascunho não foi limpo): nada a oferecer.
    if (draft && !offer) writeOfficeLayoutDraft(layoutScope, null);
    setDraftOffer(offer);
    setDecorUnsynced(false);
    decoratingRef.current = true;
    setDecorating(true);
    // Antes do setDecorMode: se o motor emitir o estado na hora, o dele prevalece.
    setDecorState({ ...DECOR_IDLE, active: true });
    setDecorSel(null);
    setDecorRoom(null);
    setDecorConfirm(null);
    // Um "Tentar de novo" pendente sobrevive: a sessão nova nasce sem alterações e
    // "Concluir" não reenvia nada.
    setLayoutNotice((n) => (n?.retry ? n : null));
    engine.setDecorMode(true);
    // Decora o andar em vista; o motor pode ter trocado ao entrar no modo.
    setLevel(engine.getLevel());
  };

  /** Troca a sessão atual (ainda sem alterações) pelo rascunho guardado. */
  const recoverDraft = () => {
    const draft = draftOffer;
    if (!engine || !decoratingRef.current || !draft) return;
    // O motor não troca a sessão em andamento: sai sem salvar, põe o rascunho como base e
    // reabre. Como a base já é o rascunho, a sessão fica marcada como não salva.
    const saved = engine.setDecorMode(false, false);
    if (!recoverBaseRef.current) recoverBaseRef.current = { data: saved };
    appliedLayoutRef.current = decorKey(draft.data);
    engine.setDecorOverrides(draft.data);
    setDraftOffer(null);
    setDecorUnsynced(true);
    setDecorState({ ...DECOR_IDLE, active: true });
    setDecorSel(null);
    setDecorRoom(null);
    setDecorConfirm(null);
    engine.setDecorMode(true);
  };

  const dropDraft = () => {
    if (decorScopeRef.current) writeOfficeLayoutDraft(decorScopeRef.current, null);
    setDraftOffer(null);
  };

  /** Descarte confirmado pelo usuário: o rascunho também vai embora. */
  const discardDecor = () => {
    if (decorScopeRef.current) writeOfficeLayoutDraft(decorScopeRef.current, null);
    leaveDecor(false);
  };

  const confirmSwitch = () => {
    const key = switchTarget;
    discardDecor();
    if (key && key !== company) switchCompany(key);
  };

  /** X do painel / botão da barra: com alterações, pede confirmação no rodapé. */
  const requestCloseDecor = () => {
    if (decorDirty) setDecorConfirm('discard');
    else leaveDecor(false);
  };

  const persistLayout = (scope: OfficeLayoutScope, ov: DecorOverrides) => {
    const seq = ++saveSeqRef.current;
    const k = `${scope.workspaceId ?? ''}\u0000${scope.companyKey}`;
    latestSaveRef.current.set(k, seq);
    const isLatest = () => latestSaveRef.current.get(k) === seq;
    setLayoutNotice({ tone: 'busy', text: 'Salvando layout…' });
    saveOfficeLayout(scope, ov, userId).then(
      (where) => {
        if (isLatest()) setLayoutNotice({ tone: 'ok', text: where === 'remote' ? 'Layout salvo' : 'Salvo neste navegador' });
      },
      (err) => {
        console.error('[office] falha ao salvar o layout', err);
        // Um save mais novo da mesma empresa já inclui estas edições: o retry reenviaria a versão velha.
        if (!isLatest()) return;
        // Fora do modo decoração não há outro jeito de reenviar (a sessão nova nasce sem alterações).
        setLayoutNotice({ tone: 'error', text: 'Não foi possível salvar o layout no servidor', retry: () => persistLayout(scope, ov) });
      },
    );
  };

  const saveDecor = () => {
    const dirty = decorDirtyRef.current;
    const scope = decorScopeRef.current ?? layoutScope;
    const ov = leaveDecor(true);
    if (!dirty || !ov) return;
    // O save grava o cache local (pendente até o servidor confirmar) antes de qualquer rede.
    writeOfficeLayoutDraft(scope, null);
    persistLayout(scope, ov);
  };

  // Rascunho da sessão a cada edição: trocar de aba, navegar ou recarregar não perde a
  // decoração (o painel oferece recuperar ao reabrir o modo).
  useEffect(() => {
    const scope = decorScopeRef.current;
    if (!engine || !decoratingRef.current || !scope) return;
    if (decorState.dirty || decorUnsynced) {
      draftTouchedRef.current = true;
      writeOfficeLayoutDraft(scope, engine.getDecorOverrides());
      setDraftOffer(null);
    } else if (draftTouchedRef.current) writeOfficeLayoutDraft(scope, null);
  }, [engine, decorState, decorUnsynced]);

  useEffect(() => {
    if (!decorDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [decorDirty]);

  const setRoomStyle = (roomId: string, style: DecorRoomStyle) => {
    if (!engine) return;
    engine.decorSetRoomStyle(roomId, style);
    setDecorRoom(engine.decorRooms().find((r) => r.id === roomId) ?? null);
  };

  /** Lista do painel: estilo vazio só seleciona a sala; a câmera vai até ela. */
  const pickDecorRoom = (roomId: string) => {
    if (!engine) return;
    setRoomStyle(roomId, {});
    engine.focusRoom(roomId);
  };

  // Salas da lista: só as do andar em vista (relidas ao trocar de andar ou remontar a cena).
  useEffect(() => {
    setDecorRoomList(engine && decorating ? engine.decorRooms() : []);
  }, [engine, decorating, level, phase]);

  // Desfazer/refazer também mudam a sala aberta no painel: relê do motor.
  const decorRoomId = decorRoom?.id ?? null;
  useEffect(() => {
    if (!engine || !decorating || !decorRoomId) return;
    setDecorRoom(engine.decorRooms().find((r) => r.id === decorRoomId) ?? null);
  }, [engine, decorating, decorRoomId, decorState]);

  // Atalhos com o foco fora do canvas (painel, barra ou nada focado). Com o foco no
  // canvas o controlador do motor trata em captura e não deixa o evento subir.
  useEffect(() => {
    if (!engine || !decorating) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (t && (t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
      if (t && hostRef.current?.contains(t)) return;
      const inOffice = !t || t === document.body || t === document.documentElement || !!rootRef.current?.contains(t);
      if (!inOffice) return;
      const key = e.key.toLowerCase();
      const mod = e.metaKey || e.ctrlKey;
      if (e.key === 'Escape') {
        if (decorConfirmRef.current) setDecorConfirm(null);
        else engine.decorCancel();
        return;
      }
      if (mod && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) engine.decorRedo();
        else engine.decorUndo();
        return;
      }
      if (mod && key === 'y') {
        e.preventDefault();
        engine.decorRedo();
        return;
      }
      if (mod && key === 'd') {
        e.preventDefault();
        if (!e.repeat) engine.decorDuplicate();
        return;
      }
      if (mod || e.altKey) return;
      // Mesmo mapeamento do controlador do motor (decor-controller.ts).
      if (e.code === 'KeyR' || e.key === '.' || e.key === ',') {
        e.preventDefault();
        if (!e.repeat) engine.decorRotate(e.code === 'KeyR' ? (e.shiftKey ? -1 : 1) : e.key === '.' ? 1 : -1);
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        if (!e.repeat) engine.decorRemove();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [engine, decorating]);

  useEffect(() => {
    if (!layoutNotice || layoutNotice.tone === 'busy' || layoutNotice.retry) return;
    const id = window.setTimeout(() => setLayoutNotice(null), layoutNotice.tone === 'error' ? 6000 : 3500);
    return () => window.clearTimeout(id);
  }, [layoutNotice]);

  // Seleção que deixou de existir (troca de empresa, colaborador removido).
  useEffect(() => {
    if (selectedId && selectedId !== CEO_ID && !companyIds.has(selectedId)) {
      setSelectedId(null);
      setFollowing(false);
    }
  }, [selectedId, companyIds]);

  const handleOpenChat = (a: Agent) => {
    exitFullscreen();
    onOpenChat(a);
  };
  const handleConfig = (a: Agent) => {
    exitFullscreen();
    onConfig(a);
  };

  // ─── Derivados p/ HUD ──────────────────────────────────────────────────────
  const nameOf = useCallback(
    (id: string): string | null => {
      if (id === CEO_ID) return ceoName || 'Você';
      const a = agentById.get(id);
      return a ? agentName(a) : null;
    },
    [agentById, ceoName],
  );

  const legend = useMemo(() => {
    return input.sectors.map((s) => {
      const members = companyAgents.filter((a) => a.sectorId === s.id);
      // Setor só de supervisores (Gestão) não tem sala própria: foca o supervisor.
      const onlySup = members.length > 0 && members.every((a) => a.isSupervisor);
      return { ...s, count: members.length, focusAgentId: onlySup ? members[0].id : null };
    });
  }, [input.sectors, companyAgents]);

  const selectedAgent = selectedId && selectedId !== CEO_ID ? agentById.get(selectedId) ?? null : null;
  const selectedSector = selectedAgent?.sectorId ? sectorById.get(selectedAgent.sectorId) : undefined;
  const selectedDemands = useMemo(
    () => (selectedId ? companyDemands.filter((d) => d.agentId === selectedId) : []),
    [companyDemands, selectedId],
  );
  const inspectorOpen = !!selectedId && (selectedId === CEO_ID || !!selectedAgent);
  const multiCompany = companies.length > 1;

  return (
    <div
      ref={rootRef}
      className={clsx(
        'office-root relative flex-1 min-h-0 rounded-2xl overflow-hidden border border-default select-none',
        prefs.quality === 'low' && 'is-lite',
      )}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && controlling && !inspectorOpen) {
          engine?.setAvatarControl(false);
          setControlling(false);
          return;
        }
        if (e.key !== 'Escape' || !inspectorOpen) return;
        const t = e.target as HTMLElement;
        if (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT') return;
        closeInspector();
      }}
    >
      {/* Canvas + rótulos: o motor é dono deste nó (React não renderiza filhos aqui). */}
      <div
        ref={hostRef}
        className="absolute inset-0"
        onPointerDown={hintDismissed ? undefined : dismissHint}
        onWheel={hintDismissed ? undefined : dismissHint}
        onKeyDown={hintDismissed ? undefined : (e) => (e.key === 'q' || e.key === 'e' || e.key === 'Q' || e.key === 'E') && dismissHint()}
      />

      {phase === 'error' ? (
        <ErrorState onExit={onExit} />
      ) : (
        <>
          {phase === 'loading' && <LoadingState />}

          {/* Topo: marca + empresa + contadores | barra de ferramentas. Com painel lateral
              aberto fica só à esquerda dele (senão os menus e a 2ª linha da barra ficam por
              baixo do painel); no celular some na decoração (o painel tem o X para sair). */}
          <div
            className={clsx(
              'absolute left-3 top-3 z-20 flex-wrap items-start justify-between gap-2 pointer-events-none',
              decorating ? 'hidden md:flex' : 'flex',
              inspectorOpen || decorating ? 'right-3 md:right-[384px]' : 'right-3',
            )}
          >
            <div className="office-hud glass-panel pointer-events-auto flex items-center gap-2.5 bg-surface-2/80 border border-default rounded-xl pl-2 pr-3 py-2 max-w-full">
              <img src={thribusMark} alt="Thribus" className="w-8 h-8 rounded-lg shrink-0" draggable={false} />
              <div className="min-w-0">
                {multiCompany ? (
                  <CompanyPicker
                    value={company}
                    options={companies.map((c) => ({ key: c.key, label: companyLabel(c.key), count: c.count }))}
                    onChange={changeCompany}
                  />
                ) : (
                  <div className="text-[13.5px] font-bold text-creme leading-tight truncate">{companyLabel(company)}</div>
                )}
                <LiveCounters engine={engine} ready={phase === 'ready'} />
              </div>
            </div>

            <div className="office-hud glass-panel pointer-events-auto flex flex-wrap items-center gap-0.5 bg-surface-2/80 border border-default rounded-xl p-1 max-w-full">
              <div className="flex items-center gap-0.5" role="group" aria-label="Paredes">
                {WALL_MODES.map((m) => (
                  <ToolButton key={m.value} title={m.label} active={prefs.wallMode === m.value} onClick={() => updatePrefs({ wallMode: m.value })}>
                    <m.icon size={15} />
                  </ToolButton>
                ))}
              </div>
              <Divider />
              <ToolButton title="Girar para a esquerda (Q)" onClick={() => engine?.rotate(-1)}>
                <RotateCcw size={15} />
              </ToolButton>
              <ToolButton title="Girar para a direita (E)" onClick={() => engine?.rotate(1)}>
                <RotateCw size={15} />
              </ToolButton>
              <ToolButton title="Aproximar" className="hidden md:flex" onClick={() => engine?.zoom(ZOOM_STEP)}>
                <Plus size={15} />
              </ToolButton>
              <ToolButton title="Afastar" className="hidden md:flex" onClick={() => engine?.zoom(1 / ZOOM_STEP)}>
                <Minus size={15} />
              </ToolButton>
              <ToolButton
                title="Centralizar"
                onClick={() => {
                  engine?.resetView();
                  setFollowing(false);
                }}
              >
                <Focus size={15} />
              </ToolButton>
              {multiLevel && (
                <>
                  <Divider />
                  <LevelSwitch levels={levels} value={level} onChange={goLevel} />
                </>
              )}
              <Divider />
              {ceoName && (
                <ToolButton
                  title={controlling ? 'Soltar meu avatar (Esc)' : 'Controlar meu avatar'}
                  active={controlling}
                  disabled={decorating}
                  onClick={() => {
                    const next = !controlling;
                    if (engine?.setAvatarControl(next)) setControlling(next);
                  }}
                >
                  <Gamepad2 size={15} />
                </ToolButton>
              )}
              <ToolButton
                title={allHands ? 'Encerrar reunião geral' : 'Reunião geral: todos para a sala de reunião'}
                active={allHands}
                disabled={decorating}
                onClick={() => {
                  if (!engine) return;
                  if (allHands) {
                    engine.endAllHands();
                    setAllHands(false);
                  } else if (engine.callAllHands()) {
                    // O motor põe em vista o andar da sala de reunião (o seletor segue por onLevelChange).
                    setAllHands(true);
                  }
                }}
              >
                <Presentation size={15} />
              </ToolButton>
              {/* Telhado = laje em vista (prédio inteiro e o terraço da laje); também na decoração. */}
              <ToolButton title={roof ? 'Sair da laje' : 'Ver a laje'} active={roof} disabled={!roofLevel} onClick={toggleRoof}>
                <House size={15} />
              </ToolButton>
              <ToolButton
                title={decorating ? 'Sair do modo decoração' : 'Modo decoração'}
                active={decorating}
                disabled={!decorating && (phase !== 'ready' || !layoutLoaded)}
                onClick={() => (decorating ? requestCloseDecor() : enterDecor())}
              >
                <Armchair size={15} />
              </ToolButton>
              <Divider />
              <HudMenu
                title="Hora do dia"
                value={prefs.timeOfDay}
                options={TIME_MODES}
                onChange={(v) => updatePrefs({ timeOfDay: v })}
                icon={(TIME_MODES.find((m) => m.value === prefs.timeOfDay) ?? TIME_MODES[0]).icon}
              />
              <ToolButton title={prefs.showNames ? 'Ocultar nomes' : 'Mostrar nomes'} active={prefs.showNames} onClick={() => updatePrefs({ showNames: !prefs.showNames })}>
                <Tag size={15} />
              </ToolButton>
              <ToolButton
                title={prefs.showRoomLabels ? 'Ocultar rótulos das salas' : 'Mostrar rótulos das salas'}
                active={prefs.showRoomLabels}
                onClick={() => updatePrefs({ showRoomLabels: !prefs.showRoomLabels })}
              >
                <Signpost size={15} />
              </ToolButton>
              <HudMenu title="Qualidade" value={prefs.quality} options={QUALITY_MODES} onChange={(v) => updatePrefs({ quality: v })} icon={Gauge} />
              {fullscreenEnabled && (
                <ToolButton title={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'} onClick={toggleFullscreen}>
                  {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                </ToolButton>
              )}
            </div>
          </div>

          {/* Base: feed real | legenda de setores */}
          <div
            className={clsx(
              'absolute left-3 bottom-3 z-20 items-end gap-3 pointer-events-none',
              // No celular o painel de decoração ocupa a base (bottom sheet).
              decorating ? 'hidden md:flex' : 'flex',
              inspectorOpen || decorating ? 'right-3 md:right-[384px]' : 'right-3',
            )}
          >
            <ActivityFeed entries={feed} nameOf={nameOf} onPick={pickAgent} />
            {legend.length > 0 && (
              <div className="hidden sm:flex flex-1 min-w-0 justify-center">
                <div className="office-hud glass-panel pointer-events-auto flex items-center gap-1 overflow-x-auto office-scroll bg-surface-2/80 border border-default rounded-xl p-1 max-w-full">
                  {legend.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => (s.focusAgentId ? engine?.focusAgent(s.focusAgentId) : engine?.focusSector(s.id))}
                      title={`Ir para ${s.name}`}
                      className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11.5px] font-semibold text-creme-dim hover:text-creme hover:bg-surface-hover whitespace-nowrap transition-colors"
                    >
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ background: s.color, boxShadow: `0 0 6px ${s.color}` }} />
                      {s.name}
                      <span className="text-[10px] font-bold text-creme-faint">{s.count}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Avatar sob controle: como andar */}
          {controlling && phase === 'ready' && (
            <div className="absolute left-1/2 -translate-x-1/2 top-[64px] z-20 pointer-events-none max-w-[calc(100%-24px)]">
              <div className="office-fade-up office-hud glass-panel pointer-events-auto flex items-center gap-2 bg-surface-2/80 border border-default rounded-full pl-3.5 pr-1.5 py-1 text-[11.5px] text-creme-mute">
                <Gamepad2 size={13} className="text-brand shrink-0" />
                <span className="truncate">Clique no chão para andar · clique num sofá ou cadeira para sentar · WASD ou setas movem · Esc solta</span>
                <button
                  type="button"
                  onClick={() => {
                    engine?.setAvatarControl(false);
                    setControlling(false);
                  }}
                  title="Soltar avatar"
                  aria-label="Soltar avatar"
                  className="w-6 h-6 grid place-items-center rounded-full hover:bg-surface-hover text-creme-dim hover:text-creme transition-colors"
                >
                  <X size={13} />
                </button>
              </div>
            </div>
          )}

          {/* Dica de controles (some na 1ª interação) */}
          {!hintDismissed && phase === 'ready' && !decorating && (
            <div className="absolute left-1/2 -translate-x-1/2 bottom-[68px] z-20 pointer-events-none max-w-[calc(100%-24px)] hidden md:block">
              <div className="office-fade-up office-hud glass-panel pointer-events-auto flex items-center gap-2 bg-surface-2/80 border border-default rounded-full pl-3.5 pr-1.5 py-1 text-[11.5px] text-creme-mute">
                <span className="truncate">
                  Arraste para mover · botão direito gira · Q/E giram 90° · role para aproximar · clique num colaborador
                  {multiLevel && ' · PageUp/PageDown trocam o andar'}
                </span>
                <button
                  type="button"
                  onClick={dismissHint}
                  title="Entendi"
                  aria-label="Fechar dica"
                  className="w-6 h-6 rounded-full flex items-center justify-center text-creme-faint hover:text-creme hover:bg-surface-hover shrink-0"
                >
                  <X size={12} />
                </button>
              </div>
            </div>
          )}

          {/* Decoração: posição inválida (vermelho) ou item do catálogo sendo posicionado */}
          {decorating && (decorState.invalid || decorState.placing) && (
            <div className="absolute inset-x-3 md:right-[384px] top-3 md:top-[64px] z-20 flex justify-center pointer-events-none">
              <div
                role="status"
                className={clsx(
                  'office-fade-up office-hud glass-panel flex items-center gap-2 max-w-full bg-surface-2/80 border rounded-full px-3.5 py-1.5 text-[11.5px] font-semibold',
                  decorState.invalid ? 'border-semantic-red/50 text-semantic-red' : 'border-default text-creme-mute',
                )}
              >
                {decorState.invalid ? <AlertTriangle size={13} className="shrink-0" /> : <PackagePlus size={13} className="shrink-0 text-brand" />}
                <span className="truncate">{decorState.invalid ?? 'Clique no piso para posicionar · Esc cancela'}</span>
              </div>
            </div>
          )}

          {/* Resultado do salvar (dentro do .office-root: aparece também em tela cheia) */}
          {layoutNotice && !decorating && (
            <div
              className={clsx(
                'absolute inset-x-3 z-20 flex justify-center pointer-events-none',
                controlling ? 'top-[104px]' : 'top-[64px]',
                inspectorOpen && 'md:right-[384px]',
              )}
            >
              <div
                role="status"
                aria-live="polite"
                className={clsx(
                  'office-fade-up office-hud glass-panel pointer-events-auto flex items-center gap-2 max-w-full bg-surface-2/80 border rounded-full px-3.5 py-1.5 text-[11.5px] font-semibold',
                  layoutNotice.tone === 'error' ? 'border-semantic-red/50 text-semantic-red' : 'border-default text-creme-dim',
                )}
              >
                {layoutNotice.tone === 'busy' ? (
                  <Loader2 size={13} className="shrink-0 animate-spin text-creme-mute" />
                ) : layoutNotice.tone === 'ok' ? (
                  <CheckCircle2 size={13} className="shrink-0 text-semantic-green" />
                ) : layoutNotice.tone === 'info' ? (
                  <Info size={13} className="shrink-0 text-creme-mute" />
                ) : (
                  <AlertTriangle size={13} className="shrink-0" />
                )}
                <span className="truncate">{layoutNotice.text}</span>
                {layoutNotice.retry && (
                  <>
                    <button
                      type="button"
                      onClick={layoutNotice.retry}
                      className="shrink-0 px-2 py-0.5 rounded-full bg-semantic-red/10 hover:bg-semantic-red/20 transition-colors"
                    >
                      Tentar de novo
                    </button>
                    <button
                      type="button"
                      onClick={() => setLayoutNotice(null)}
                      title="Fechar"
                      aria-label="Fechar aviso"
                      className="shrink-0 -mr-1.5 w-6 h-6 rounded-full flex items-center justify-center text-creme-faint hover:text-creme hover:bg-surface-hover"
                    >
                      <X size={12} />
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {decorating && (
            <OfficeDecorPanel
              engine={engine}
              companyName={companyLabel(company)}
              state={decorDirty && !decorState.dirty ? { ...decorState, dirty: true } : decorState}
              selection={decorSel}
              room={decorRoom}
              rooms={decorRoomList}
              onPickRoom={pickDecorRoom}
              levels={levels}
              level={level}
              onLevel={goLevel}
              confirm={decorConfirm}
              onConfirmChange={setDecorConfirm}
              onRoomStyle={setRoomStyle}
              onSave={saveDecor}
              onDiscard={discardDecor}
              onClose={requestCloseDecor}
              switchTo={switchTarget ? companyLabel(switchTarget) : null}
              onConfirmSwitch={confirmSwitch}
              draft={decorDirty ? null : draftOffer}
              onRecoverDraft={recoverDraft}
              onDropDraft={dropDraft}
            />
          )}

          {inspectorOpen && selectedId && !decorating && (
            <OfficeInspector
              engine={engine}
              agentId={selectedId}
              agent={selectedAgent}
              ceoName={ceoName}
              sector={selectedSector ? { name: selectedSector.name, color: safeHex(selectedSector.color) } : null}
              live={demandsConfigured && selectedAgent ? byAgent.get(selectedAgent.id) ?? { open: 0, doneToday: 0, escalated: 0, active: false, total: 0 } : null}
              demands={selectedDemands}
              following={following}
              onToggleFollow={toggleFollow}
              onClose={closeInspector}
              onOpenChat={handleOpenChat}
              onConfig={handleConfig}
              chatDisabledReason={chatDisabledReason}
            />
          )}
        </>
      )}
    </div>
  );
}

// ─── Peças do HUD ────────────────────────────────────────────────────────────

function Divider() {
  return <span className="w-px h-5 bg-creme/10 mx-0.5 shrink-0" aria-hidden />;
}

function ToolButton({
  title,
  active,
  disabled,
  onClick,
  className,
  children,
}: {
  title: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={clsx(
        'w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-colors disabled:opacity-35 disabled:pointer-events-none',
        active ? 'bg-brand/15 text-brand-bright' : 'text-creme-mute hover:text-creme hover:bg-surface-hover',
        className,
      )}
    >
      {children}
    </button>
  );
}

/** Seletor de andar (segmentado, do térreo à laje), no mesmo estilo dos botões da barra. */
function LevelSwitch({ levels, value, onChange }: { levels: LevelInfo[]; value: number; onChange: (level: number) => void }) {
  return (
    <div className="flex items-center gap-0.5" role="group" aria-label="Andar">
      {levels.map((l) => {
        const on = l.index === value;
        return (
          <button
            key={l.index}
            type="button"
            title={`${l.label} · PageUp/PageDown trocam o andar`}
            aria-pressed={on}
            onClick={() => onChange(l.index)}
            className={clsx(
              'h-8 px-2.5 rounded-lg flex items-center justify-center shrink-0 whitespace-nowrap text-[11.5px] font-semibold transition-colors',
              on ? 'bg-brand/15 text-brand-bright' : 'text-creme-mute hover:text-creme hover:bg-surface-hover',
            )}
          >
            {l.label}
          </button>
        );
      })}
    </div>
  );
}

/** Fecha popovers ao clicar fora ou apertar Esc. */
function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, close]);
  return ref;
}

function HudMenu<T extends string>({
  title,
  value,
  options,
  onChange,
  icon: Icon,
}: {
  title: string;
  value: T;
  options: { value: T; label: string; icon?: LucideIcon }[];
  onChange: (v: T) => void;
  icon: LucideIcon;
}) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useDismiss(open, close);
  const current = options.find((o) => o.value === value);
  return (
    <div ref={ref} className="relative">
      <ToolButton title={`${title}: ${current?.label ?? ''}`} active={open} onClick={() => setOpen((o) => !o)}>
        <Icon size={15} />
      </ToolButton>
      {open && (
        <div
          role="menu"
          className="office-fade-up office-hud glass-panel absolute right-0 top-full mt-1.5 z-40 min-w-[168px] bg-surface-2/95 border border-default rounded-xl p-1 shadow-pop"
        >
          <div className="px-2.5 pt-1.5 pb-1 text-[10px] font-bold uppercase tracking-[0.1em] text-creme-faint">{title}</div>
          {options.map((o) => (
            <button
              key={o.value}
              type="button"
              role="menuitemradio"
              aria-checked={o.value === value}
              onClick={() => {
                onChange(o.value);
                setOpen(false);
              }}
              className={clsx(
                'w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[12.5px] text-left transition-colors',
                o.value === value ? 'text-creme bg-brand/12' : 'text-creme-dim hover:text-creme hover:bg-surface-hover',
              )}
            >
              {o.icon ? <o.icon size={14} className="shrink-0" /> : null}
              <span className="flex-1">{o.label}</span>
              {o.value === value && <Check size={13} className="text-brand-bright shrink-0" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function CompanyPicker({
  value,
  options,
  onChange,
}: {
  value: string;
  options: { key: string; label: string; count: number }[];
  onChange: (key: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useDismiss(open, close);
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        title="Trocar de empresa"
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex items-center gap-1 text-[13.5px] font-bold text-creme leading-tight hover:text-brand-bright transition-colors max-w-full"
      >
        <span className="truncate">{companyLabel(value)}</span>
        <ChevronDown size={13} className={clsx('shrink-0 text-creme-faint transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div
          role="menu"
          className="office-fade-up office-hud glass-panel absolute left-0 top-full mt-2 z-40 min-w-[220px] max-h-[280px] overflow-y-auto office-scroll bg-surface-2/95 border border-default rounded-xl p-1 shadow-pop"
        >
          <div className="px-2.5 pt-1.5 pb-1 text-[10px] font-bold uppercase tracking-[0.1em] text-creme-faint">Empresa</div>
          {options.map((o) => (
            <button
              key={o.key}
              type="button"
              role="menuitemradio"
              aria-checked={o.key === value}
              onClick={() => {
                onChange(o.key);
                setOpen(false);
              }}
              className={clsx(
                'w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[12.5px] text-left transition-colors',
                o.key === value ? 'text-creme bg-brand/12' : 'text-creme-dim hover:text-creme hover:bg-surface-hover',
              )}
            >
              <Building2 size={13} className="shrink-0 text-creme-faint" />
              <span className="flex-1 truncate">{o.label}</span>
              <span className="text-[10.5px] font-bold text-creme-faint">{o.count}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function sameStats(a: OfficeStats, b: OfficeStats): boolean {
  return a.inOffice === b.inOffice && a.working === b.working && a.onBreak === b.onBreak && a.talking === b.talking;
}

/** Contadores ao vivo (1 s). Isolado para não re-renderizar o HUD inteiro. */
function LiveCounters({ engine, ready }: { engine: OfficeEngineApi | null; ready: boolean }) {
  const [stats, setStats] = useState<OfficeStats | null>(null);
  useEffect(() => {
    if (!engine || !ready) {
      setStats(null);
      return;
    }
    const read = () => {
      const next = engine.getStats();
      setStats((prev) => (prev && sameStats(prev, next) ? prev : next));
    };
    read();
    const id = window.setInterval(read, 1000);
    return () => window.clearInterval(id);
  }, [engine, ready]);

  const items: { icon: LucideIcon; value: number | undefined; label: string; cls: string }[] = [
    { icon: Building2, value: stats?.inOffice, label: 'no escritório', cls: 'text-creme-dim' },
    { icon: Briefcase, value: stats?.working, label: 'trabalhando', cls: 'text-brand-bright' },
    { icon: Coffee, value: stats?.onBreak, label: 'em pausa', cls: 'text-semantic-amber' },
    { icon: MessageCircle, value: stats?.talking, label: 'conversando', cls: 'text-gold-bright' },
  ];
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 mt-0.5 text-[11px] text-creme-mute">
      {items.map((it) => (
        <span key={it.label} className="inline-flex items-center gap-1 whitespace-nowrap" title={it.label}>
          <it.icon size={11} className={it.cls} />
          <span className="font-mono font-bold tabular-nums text-creme">{it.value ?? '—'}</span>
          <span className="hidden lg:inline">{it.label}</span>
        </span>
      ))}
    </div>
  );
}

function ActivityFeed({
  entries,
  nameOf,
  onPick,
}: {
  entries: FeedEntry[];
  nameOf: (id: string) => string | null;
  onPick: (id: string) => void;
}) {
  const [open, setOpen] = useState(() => typeof window === 'undefined' || (window.matchMedia?.('(min-width: 768px)').matches ?? true));
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 20000);
    return () => window.clearInterval(id);
  }, [open, entries]);

  const shown = entries;
  return (
    <div className="office-hud glass-panel pointer-events-auto w-[300px] max-w-full shrink-0 bg-surface-2/80 border border-default rounded-xl overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-surface-hover/60 transition-colors"
      >
        <span className="relative flex w-2 h-2 shrink-0">
          <span className="w-2 h-2 rounded-full bg-brand-bright animate-pulse-dot" />
        </span>
        <span className="text-[11px] font-bold uppercase tracking-[0.1em] text-creme-mute flex-1">Atividade do time</span>
        {entries.length > 0 && <span className="text-[10.5px] font-bold text-creme-faint tabular-nums">{entries.length}</span>}
        <ChevronDown size={13} className={clsx('text-creme-faint transition-transform', !open && 'rotate-180')} />
      </button>
      {open && (
        <div className="px-2 pb-2 max-h-[min(44vh,420px)] overflow-y-auto overscroll-contain office-scroll [overflow-anchor:auto]">
          {shown.length === 0 ? (
            <p className="px-1.5 pb-1 text-[12px] text-creme-faint leading-snug">
              Sem movimentações ainda — as delegações e entregas do time aparecem aqui.
            </p>
          ) : (
            <ul className="space-y-1">
              {shown.map((e) => {
                const meta = FEED_ICON[e.kind] ?? FEED_ICON.chat;
                const people = e.agentIds.map((id) => ({ id, name: nameOf(id) })).filter((p): p is { id: string; name: string } => !!p.name);
                return (
                  <li key={e.id} className="office-fade-up flex items-start gap-2 rounded-lg px-1.5 py-1.5 hover:bg-surface-hover/50">
                    <span className={clsx('w-6 h-6 rounded-md flex items-center justify-center shrink-0 mt-px', meta.cls)}>
                      <meta.icon size={12} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-[12px] text-creme-dim leading-snug line-clamp-2">{e.text}</div>
                      <div className="flex flex-wrap items-center gap-1 mt-1">
                        {people.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => onPick(p.id)}
                            className="text-[10.5px] font-semibold px-1.5 py-px rounded-md bg-creme/[0.06] text-creme-mute hover:text-creme hover:bg-brand/15 transition-colors"
                          >
                            {p.name}
                          </button>
                        ))}
                        <span className="text-[10.5px] text-creme-faint ml-auto">{relTime(e.at, now)}</span>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function LoadingState() {
  return (
    <div className="absolute inset-0 z-10 flex items-center justify-center pointer-events-none">
      <div className="office-fade-up flex flex-col items-center gap-3">
        <div className="relative">
          <img src={thribusMark} alt="" className="w-14 h-14 rounded-2xl" draggable={false} />
          <Loader2 size={18} className="absolute -right-2 -bottom-2 text-brand-bright animate-spin" />
        </div>
        <div className="text-[13px] font-semibold text-creme-dim">Montando o escritório…</div>
      </div>
    </div>
  );
}

function ErrorState({ onExit }: { onExit?: () => void }) {
  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center p-6">
      <div className="office-hud glass-panel max-w-[380px] text-center bg-surface-2/90 border border-default rounded-2xl px-6 py-7">
        <div className="w-12 h-12 rounded-xl bg-surface-3 border border-default flex items-center justify-center mx-auto mb-3">
          <MonitorX size={20} className="text-creme-faint" />
        </div>
        <p className="text-[14px] font-semibold text-creme mb-1">Seu navegador não conseguiu iniciar o 3D</p>
        <p className="text-[12.5px] text-creme-mute leading-relaxed mb-4">
          Ative a aceleração por hardware nas configurações do navegador ou abra a plataforma em outro navegador. O organograma mostra o mesmo time.
        </p>
        {onExit && (
          <button type="button" onClick={onExit} className="btn btn-accent mx-auto">
            <Users size={13} /> Voltar ao Organograma
          </button>
        )}
      </div>
    </div>
  );
}
