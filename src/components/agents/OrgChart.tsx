import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Zap } from 'lucide-react';
import type { Agent, Sector } from '@/types';
import { useAppStore } from '@/hooks/useAppStore';
import { aggregateForAgents, type AgentLive } from '@/lib/agent-live-stats';
import type { Demand } from '@/services/demands';
import { deriveWork, diffDemands } from '@/components/office/engine/live';
import { CEO_ID } from '@/components/office/engine/types';
import { PulseEngine } from '@/lib/pulse-engine';
import {
  PULSE_COLOR,
  beatsForApproval,
  beatsForDecision,
  beatsForEvent,
  beatsForMemory,
  beatsForRoutine,
  replayToday,
  type Beat,
  type FeedLine,
  type NodeRef,
  type PulseContext,
  type PulseKind,
  type Route,
} from '@/lib/org-pulses';
import { todayRoutines } from '@/lib/routines-today';
import { memoryStats, type MemoryStats } from '@/services/collaboratorMemory';
import { listRoutineRuns, subscribeRoutineRuns, type RoutineRun } from '@/services/routineRuns';
import { listRoutines, subscribeRoutines, type Routine } from '@/services/routines';
import { decideApproval, listPendingApprovals, subscribeApprovals, type PendingApproval } from '@/services/approvals';
import { BrainCard, CeoCard, CooNode, SectorColumn, SystemsStrip, type LastRequest } from './OrgNodes';
import { ApprovalsPanel, LiveFeed, TodayRoutinesPanel, type FeedItem } from './OrgPanels';

interface OrgChartProps {
  agents: Agent[];
  sectors: Sector[];
  demands: Demand[];
  byAgent: Map<string, AgentLive>;
  demandsConfigured: boolean;
  ceoName?: string;
  onSelectAgent: (a: Agent) => void;
}

interface Box {
  l: number;
  t: number;
  r: number;
  b: number;
  cx: number;
  cy: number;
}

interface Geo {
  w: number;
  h: number;
  boxes: Map<string, Box>;
  systemsCeo: string | null;
  systemsBrain: string | null;
  ceo: string | null;
  brain: string | null;
  ceoLabel: { x: number; y: number } | null;
  brainLabel: { x: number; y: number } | null;
  /** setor → curva saindo do Bukowiski */
  sector: Map<string, string>;
  /** colaborador → trilho lateral do setor até o card */
  rail: Map<string, string>;
  /** só o cotovelo do trilho até o card (fio estático) */
  elbow: Map<string, string>;
  trunk: Map<string, string>;
}

const NODE = { systems: 'systems', ceo: 'ceo', brain: 'brain', coo: 'coo' } as const;
const secKey = (id: string | null) => `sec:${id ?? '__none__'}`;
const colKey = (k: string) => `col:${k}`;

const MAX_CONCURRENT = 3;
const MAX_QUEUE = 10;
const FEED_MAX = 8;
const POLL_MS = 60_000;
const DURATION: Record<Route['kind'], number> = { ceo: 900, brain: 800, systems: 900, sector: 820, rail: 560, arc: 1050 };

/** Setores numa linha só: abaixo disso por coluna, a área rola na horizontal. */
const COL_MIN = 140;
const COL_GAP = 12;

const SP_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' });
const isToday = (iso: string | null, today: string) => !!iso && SP_DAY.format(Date.parse(iso)) === today;

/** Curva vertical: sai pela base de cima, entra pelo topo de baixo. */
function vcurve(x1: number, y1: number, x2: number, y2: number): string {
  const dy = Math.max(22, (y2 - y1) * 0.5);
  return `M ${x1} ${y1} C ${x1} ${y1 + dy}, ${x2} ${y2 - dy}, ${x2} ${y2}`;
}

/** Trilho na lateral esquerda da coluna: desce do setor e entra no card do colaborador. */
const railTo = (rx: number, top: number, a: Box) => `M ${rx} ${top} V ${a.cy - 9} Q ${rx} ${a.cy} ${rx + 9} ${a.cy} H ${a.l}`;
const elbowTo = (rx: number, a: Box) => `M ${rx} ${a.cy - 9} Q ${rx} ${a.cy} ${rx + 9} ${a.cy} H ${a.l}`;

/** Consulta entre colaboradores: mesmo setor abaula pela direita; setores diferentes, por cima. */
function arcPath(a: Box, b: Box, sameColumn: boolean): string {
  if (sameColumn) {
    const x = Math.max(a.r, b.r) + 22 + Math.abs(a.cy - b.cy) * 0.12;
    return `M ${a.r} ${a.cy} C ${x} ${a.cy}, ${x} ${b.cy}, ${b.r} ${b.cy}`;
  }
  const ltr = b.cx > a.cx;
  const x1 = ltr ? a.r : a.l;
  const x2 = ltr ? b.l : b.r;
  const my = Math.min(a.t, b.t) - 22 - Math.abs(x2 - x1) * 0.06;
  return `M ${x1} ${a.cy} C ${x1 + (ltr ? 50 : -50)} ${my}, ${x2 + (ltr ? -50 : 50)} ${my}, ${x2} ${b.cy}`;
}

function resolveAgent(agents: Agent[], ref: string | null): Agent | null {
  if (!ref) return null;
  const r = ref.toLowerCase();
  return (
    agents.find((a) => a.id === ref) ??
    agents.find((a) => a.id.startsWith(`${r}-`)) ??
    agents.find((a) => a.name.toLowerCase() === r) ??
    null
  );
}

export function OrgChart({ agents, sectors, demands, byAgent, demandsConfigured, ceoName, onSelectAgent }: OrgChartProps) {
  const activeWorkspaceId = useAppStore((s) => s.activeWorkspaceId);
  const addToast = useAppStore((s) => s.addToast);
  const glowId = `org-glow-${useId().replace(/:/g, '')}`;

  const supervisor = useMemo(() => agents.find((a) => a.isSupervisor) ?? null, [agents]);
  const agentById = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);

  const columns = useMemo(() => {
    const bySector = new Map<string, Agent[]>();
    for (const a of agents) {
      if (a.isSupervisor) continue;
      const k = a.sectorId ?? '__none__';
      if (!bySector.has(k)) bySector.set(k, []);
      bySector.get(k)!.push(a);
    }
    const byName = (x: Agent, y: Agent) => x.name.localeCompare(y.name);
    const cols: { key: string; sector: Sector | null; agents: Agent[] }[] = sectors
      .filter((s) => bySector.has(s.id))
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((s) => ({ key: secKey(s.id), sector: s, agents: bySector.get(s.id)!.slice().sort(byName) }));
    if (bySector.has('__none__')) cols.push({ key: secKey(null), sector: null, agents: bySector.get('__none__')!.slice().sort(byName) });
    return cols;
  }, [agents, sectors]);

  /** Colaboradores desenhados (fora o supervisor) e o setor de cada um. */
  const { chartIds, sectorKeyOf, scopeIds } = useMemo(() => {
    const ids = new Set<string>();
    const keyOf = new Map<string, string>();
    for (const c of columns) for (const a of c.agents) { ids.add(a.id); keyOf.set(a.id, c.key); }
    const scope = new Set(ids);
    if (supervisor) scope.add(supervisor.id);
    return { chartIds: ids, sectorKeyOf: keyOf, scopeIds: scope };
  }, [columns, supervisor]);

  // ─── Nós medidos + geometria das linhas ───────────────────────────────────
  const containerRef = useRef<HTMLDivElement>(null);
  const fxRef = useRef<SVGSVGElement>(null);
  const nodeRefs = useRef(new Map<string, HTMLElement>());
  const refCache = useRef(new Map<string, (el: HTMLElement | null) => void>());
  const setRef = useCallback((key: string) => {
    let fn = refCache.current.get(key);
    if (!fn) {
      fn = (el: HTMLElement | null) => {
        if (el) nodeRefs.current.set(key, el);
        else nodeRefs.current.delete(key);
      };
      refCache.current.set(key, fn);
    }
    return fn;
  }, []);

  const [geo, setGeo] = useState<Geo | null>(null);
  const geoRef = useRef<Geo | null>(null);
  const sectorKeyRef = useRef(sectorKeyOf);
  sectorKeyRef.current = sectorKeyOf;

  const measure = useCallback(() => {
    const cont = containerRef.current;
    if (!cont) return;
    const cr = cont.getBoundingClientRect();
    const boxes = new Map<string, Box>();
    nodeRefs.current.forEach((el, key) => {
      const r = el.getBoundingClientRect();
      const l = r.left - cr.left;
      const t = r.top - cr.top;
      boxes.set(key, { l, t, r: l + r.width, b: t + r.height, cx: l + r.width / 2, cy: t + r.height / 2 });
    });
    const sys = boxes.get(NODE.systems);
    const ceo = boxes.get(NODE.ceo);
    const brain = boxes.get(NODE.brain);
    const coo = boxes.get(NODE.coo);
    const g: Geo = {
      w: cont.clientWidth,
      h: cont.scrollHeight,
      boxes,
      systemsCeo: sys && ceo ? vcurve(sys.cx - 24, sys.b, ceo.cx, ceo.t) : null,
      systemsBrain: sys && brain ? vcurve(sys.cx + 24, sys.b, brain.cx, brain.t) : null,
      ceo: ceo && coo ? vcurve(ceo.cx, ceo.b, coo.cx - 70, coo.t) : null,
      brain: brain && coo ? vcurve(brain.cx, brain.b, coo.cx + 70, coo.t) : null,
      // Meio exato da curva simétrica = média das pontas.
      ceoLabel: ceo && coo ? { x: (ceo.cx + coo.cx - 70) / 2, y: (ceo.b + coo.t) / 2 } : null,
      brainLabel: brain && coo ? { x: (brain.cx + coo.cx + 70) / 2, y: (brain.b + coo.t) / 2 } : null,
      sector: new Map(),
      rail: new Map(),
      elbow: new Map(),
      trunk: new Map(),
    };
    for (const col of columns) {
      const s = boxes.get(col.key);
      const c = boxes.get(colKey(col.key));
      if (!s) continue;
      if (coo) g.sector.set(col.key, vcurve(coo.cx, coo.b, s.cx, s.t));
      if (!c) continue;
      const rx = c.l + 6;
      let last = s.b;
      for (const a of col.agents) {
        const ab = boxes.get(a.id);
        if (!ab) continue;
        g.rail.set(a.id, railTo(rx, s.b, ab));
        g.elbow.set(a.id, elbowTo(rx, ab));
        last = ab.cy;
      }
      if (last > s.b) g.trunk.set(col.key, `M ${rx} ${s.b} V ${last - 9}`);
    }
    geoRef.current = g;
    setGeo(g);
  }, [columns]);

  useLayoutEffect(() => {
    measure();
    const raf = requestAnimationFrame(measure);
    return () => cancelAnimationFrame(raf);
  }, [measure]);

  const rafMeasure = useRef(0);
  const relayout = useCallback(() => {
    cancelAnimationFrame(rafMeasure.current);
    rafMeasure.current = requestAnimationFrame(measure);
  }, [measure]);

  useEffect(() => {
    const cont = containerRef.current;
    if (!cont) return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(cont);
    window.addEventListener('resize', measure);
    document.fonts?.ready.then(measure).catch(() => {});
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [measure]);

  // ─── Motor de pulsos + fila de batidas ────────────────────────────────────
  const engineRef = useRef<PulseEngine | null>(null);
  const aliveRef = useRef(true);
  const queueRef = useRef<Beat[][]>([]);
  const runningRef = useRef(0);

  useEffect(() => {
    aliveRef.current = true;
    if (fxRef.current) engineRef.current = new PulseEngine(fxRef.current, glowId);
    return () => {
      aliveRef.current = false;
      queueRef.current = [];
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, [glowId]);

  const [feed, setFeed] = useState<FeedItem[]>([]);
  /** Última atividade animada (a reencenação do dia chega com horário antigo). */
  const [lastLog, setLastLog] = useState<FeedItem | null>(null);
  const feedSeq = useRef(0);
  const pushFeed = useCallback((line: FeedLine) => {
    const item: FeedItem = { id: `f${++feedSeq.current}`, pulse: line.pulse, who: line.who, what: line.what, at: line.at ?? new Date().toISOString() };
    setFeed((prev) => [item, ...prev].sort((a, b) => b.at.localeCompare(a.at)).slice(0, FEED_MAX));
    setLastLog(item);
  }, []);

  const flash = useCallback((ref: NodeRef, pulse: PulseKind) => {
    const key = ref.node === 'sector' ? sectorKeyRef.current.get(ref.agentId) : ref.node === 'agent' ? ref.agentId : ref.node;
    const el = key ? nodeRefs.current.get(key) : undefined;
    if (!el) return;
    el.style.setProperty('--org-fc', PULSE_COLOR[pulse]);
    el.classList.remove('org-flash');
    void el.offsetWidth; // reinicia a animação
    el.classList.add('org-flash');
  }, []);

  const routePath = useCallback((route: Route): string | null => {
    const g = geoRef.current;
    if (!g) return null;
    switch (route.kind) {
      case 'ceo':
        return g.ceo;
      case 'brain':
        return g.brain;
      case 'systems':
        return g.systemsBrain;
      case 'sector': {
        const k = sectorKeyRef.current.get(route.agentId);
        return k ? g.sector.get(k) ?? null : null;
      }
      case 'rail':
        return g.rail.get(route.agentId) ?? null;
      case 'arc': {
        const a = g.boxes.get(route.from);
        const b = g.boxes.get(route.to);
        if (!a || !b) return null;
        return arcPath(a, b, sectorKeyRef.current.get(route.from) === sectorKeyRef.current.get(route.to));
      }
    }
  }, []);

  const play = useCallback(async (beats: Beat[]) => {
    for (const beat of beats) {
      if (!aliveRef.current) return;
      if (beat.log) pushFeed(beat.log);
      beat.flash?.forEach((f) => flash(f.ref, f.pulse));
      const engine = engineRef.current;
      // Aba oculta: registra no fluxo, mas não acumula animação que ninguém vê.
      if (!engine || document.hidden) continue;
      await Promise.all(
        beat.chains.map(async (chain) => {
          for (const step of chain) {
            const d = routePath(step.route);
            if (d) await engine.travel(d, PULSE_COLOR[step.pulse], { reverse: step.reverse, duration: DURATION[step.route.kind] });
            if (!aliveRef.current) return;
            if (step.arrive) flash(step.arrive, step.pulse);
          }
        }),
      );
    }
  }, [flash, pushFeed, routePath]);

  const pump = useCallback(() => {
    while (runningRef.current < MAX_CONCURRENT && queueRef.current.length) {
      const beats = queueRef.current.shift()!;
      runningRef.current++;
      void play(beats).finally(() => {
        runningRef.current--;
        if (aliveRef.current) pump();
      });
    }
  }, [play]);

  const enqueue = useCallback((beats: Beat[]) => {
    if (!beats.length || !aliveRef.current) return;
    queueRef.current.push(beats);
    // Rajada (ex.: muitas demandas de uma vez): o excesso só entra no fluxo, sem animação.
    while (queueRef.current.length > MAX_QUEUE) {
      for (const b of queueRef.current.shift()!) if (b.log) pushFeed(b.log);
    }
    pump();
  }, [pump, pushFeed]);

  // ─── Contexto dos pulsos (nomes, quem está no organograma, pedido raiz) ───
  const demandById = useMemo(() => new Map(demands.map((d) => [d.id, d])), [demands]);
  const ceoFirst = ceoName?.split(/\s+/)[0] || 'CEO';
  const pctx = useMemo<PulseContext>(() => ({
    supervisorId: supervisor?.id ?? null,
    name: (id) => (id === CEO_ID ? ceoFirst : agentById.get(id)?.name ?? id),
    inChart: (id) => chartIds.has(id),
    isRoot: (demandId) => {
      const d = demandById.get(demandId);
      return !!d && !d.parentId;
    },
  }), [supervisor, ceoFirst, agentById, chartIds, demandById]);
  const pctxRef = useRef(pctx);
  pctxRef.current = pctx;
  const scopeRef = useRef(scopeIds);
  scopeRef.current = scopeIds;

  // ─── Fila de demandas → pulsos (1ª carga reencena o dia) ──────────────────
  const prevDemandsRef = useRef<Demand[] | null>(null);
  useEffect(() => {
    if (!demandsConfigured) return;
    const scope = scopeRef.current;
    const supId = pctxRef.current.supervisorId;
    const now = Date.now();
    if (prevDemandsRef.current === null) {
      if (!demands.length) return;
      prevDemandsRef.current = demands;
      const replay = replayToday(demands.filter((d) => scope.has(d.agentId)), supId, now);
      const beats = replay.flatMap((r) => beatsForEvent(r.ev, pctxRef.current, r.at));
      // Espera o layout medir antes de animar.
      window.setTimeout(() => enqueue(beats), 700);
      return;
    }
    const events = diffDemands(prevDemandsRef.current, demands, { agentIds: scope, supervisorId: supId, ceoId: CEO_ID, nowMs: now });
    prevDemandsRef.current = demands;
    for (const ev of events) enqueue(beatsForEvent(ev, pctxRef.current));
  }, [demands, demandsConfigured, enqueue]);

  // ─── Para aprovar ─────────────────────────────────────────────────────────
  const [approvals, setApprovals] = useState<PendingApproval[]>([]);
  const [deciding, setDeciding] = useState<ReadonlySet<string>>(new Set());
  const approvalKeysRef = useRef<Set<string> | null>(null);
  const decidedRef = useRef(new Set<string>());
  const agentsRef = useRef(agents);
  agentsRef.current = agents;

  const loadApprovals = useCallback(() => {
    listPendingApprovals(activeWorkspaceId)
      .then((items) => {
        if (!aliveRef.current) return;
        const fresh = items.filter((i) => !decidedRef.current.has(i.key));
        const prev = approvalKeysRef.current;
        if (prev) {
          for (const it of fresh) {
            if (!prev.has(it.key)) enqueue(beatsForApproval(it.title, resolveAgent(agentsRef.current, it.agentRef)?.id ?? null, pctxRef.current));
          }
        }
        approvalKeysRef.current = new Set(items.map((i) => i.key));
        setApprovals(fresh);
      })
      .catch(() => {});
  }, [activeWorkspaceId, enqueue]);

  useEffect(() => {
    approvalKeysRef.current = null;
    loadApprovals();
    const unsub = subscribeApprovals(loadApprovals);
    const iv = window.setInterval(loadApprovals, POLL_MS); // tool_approvals não tem realtime
    return () => {
      unsub();
      window.clearInterval(iv);
    };
  }, [loadApprovals]);

  const onDecide = useCallback((item: PendingApproval, approve: boolean) => {
    setDeciding((s) => new Set(s).add(item.key));
    decideApproval(item, approve, ceoName ?? 'CEO')
      .then(() => {
        decidedRef.current.add(item.key);
        setApprovals((list) => list.filter((i) => i.key !== item.key));
        enqueue(beatsForDecision(item.title, resolveAgent(agentsRef.current, item.agentRef)?.id ?? null, approve, pctxRef.current));
      })
      .catch(() => addToast('Não consegui registrar a decisão — tenta de novo.', 'red'))
      .finally(() =>
        setDeciding((s) => {
          const next = new Set(s);
          next.delete(item.key);
          return next;
        }),
      );
  }, [addToast, ceoName, enqueue]);

  // ─── Cortex Brain (banco de memória, contagem no servidor) ────────────────
  const [mem, setMem] = useState<MemoryStats | null>(null);
  const memFactsRef = useRef<number | null>(null);
  const supervisorId = supervisor?.id ?? null;
  useEffect(() => {
    if (!supervisorId) return;
    memFactsRef.current = null;
    const load = () =>
      memoryStats(supervisorId)
        .then((s) => {
          if (!s || !aliveRef.current) return;
          const prev = memFactsRef.current;
          if (prev != null && s.facts > prev) enqueue(beatsForMemory(s.facts - prev, s.last?.fact ?? null, pctxRef.current));
          memFactsRef.current = s.facts;
          setMem(s);
        })
        .catch(() => {});
    load();
    const iv = window.setInterval(load, POLL_MS);
    return () => window.clearInterval(iv);
  }, [supervisorId, enqueue]);

  // ─── Rotinas: execuções do daemon + rotinas do painel ─────────────────────
  const [runs, setRuns] = useState<RoutineRun[]>([]);
  useEffect(() => {
    listRoutineRuns(40).then((r) => aliveRef.current && setRuns(r)).catch(() => {});
    return subscribeRoutineRuns((run) => {
      setRuns((prev) => [run, ...prev].slice(0, 60));
      enqueue(beatsForRoutine(run, pctxRef.current));
    });
  }, [enqueue]);

  const [team, setTeam] = useState<Routine[]>([]);
  useEffect(() => {
    const load = () => listRoutines().then((r) => aliveRef.current && setTeam(r)).catch(() => {});
    load();
    return subscribeRoutines(load);
  }, []);

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const iv = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(iv);
  }, []);

  // ─── Derivados ────────────────────────────────────────────────────────────
  const work = useMemo(() => deriveWork(demands, scopeIds, now), [demands, scopeIds, now]);
  const doingTitle = useCallback((id: string) => work.get(id)?.doing[0]?.title ?? null, [work]);

  const today = SP_DAY.format(now);
  const ops = useMemo(() => {
    let running = 0;
    let distributed = 0;
    let delivered = 0;
    let toCeo = 0;
    let last: Demand | null = null;
    for (const d of demands) {
      if (!scopeIds.has(d.agentId)) continue;
      if (d.status === 'doing') running++;
      if (isToday(d.createdAt, today)) distributed++;
      if (d.status === 'done' && isToday(d.finishedAt ?? d.updatedAt, today)) {
        delivered++;
        if (!d.parentId) toCeo++;
      }
      if (!d.parentId && isToday(d.createdAt, today) && (!last || d.createdAt > last.createdAt)) last = d;
    }
    const lastRequest: LastRequest | null = last
      ? { title: last.title, agentName: agentById.get(last.agentId)?.name ?? last.agentId, done: last.status === 'done', at: last.createdAt }
      : null;
    return { running, distributed, delivered, toCeo, lastRequest };
  }, [demands, scopeIds, today, agentById]);

  const systemsRun = runs.find((r) => r.detail.systems);
  const localRun = runs.find((r) => r.detail.memory);
  const routinesToday = useMemo(
    () => todayRoutines(runs, team, now, (id) => agentById.get(id)?.name ?? id),
    [runs, team, now, agentById],
  );
  const colorOf = useCallback((a: Agent | null) => {
    if (!a) return 'rgb(var(--gold-bright))';
    const sector = sectors.find((s) => s.id === a.sectorId);
    return sector?.color ?? 'rgb(var(--brand))';
  }, [sectors]);

  const lastLine = lastLog ? { color: PULSE_COLOR[lastLog.pulse], text: `${lastLog.who} · ${lastLog.what}` } : null;
  const busySectors = new Set(columns.filter((c) => c.agents.some((a) => doingTitle(a.id))).map((c) => c.key));

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 mb-5 text-[12px] text-creme-mute">
        <span className="flex items-center gap-1.5 text-creme-dim">
          <Zap size={13} className="text-brand-bright" />
          Cada pulso é uma atividade real passando pela operação:
        </span>
        {([
          ['dispatch', 'Distribuição'],
          ['handoff', 'Consulta entre colaboradores'],
          ['memory', 'Memória'],
          ['done', 'Entrega'],
          ['escalate', 'Escalada'],
        ] as const).map(([k, label]) => (
          <span key={k} className="flex items-center gap-1.5">
            <span className="w-[7px] h-[7px] rounded-full" style={{ background: PULSE_COLOR[k], boxShadow: `0 0 8px ${PULSE_COLOR[k]}` }} />
            {label}
          </span>
        ))}
      </div>

      {/* overflow-x clip: setor rolado pra fora não deixa linha/pulso vazando pela lateral. */}
      <div ref={containerRef} className="relative" style={{ overflowX: 'clip' }}>
        {/* Fios estáticos + trabalho em andamento (atrás dos nós) */}
        <svg className="absolute left-0 top-0 pointer-events-none overflow-visible" width={geo?.w ?? 0} height={geo?.h ?? 0} style={{ zIndex: 0 }}>
          {geo && (
            <>
              {geo.systemsCeo && <path d={geo.systemsCeo} fill="none" stroke="rgb(var(--brand-bright))" strokeOpacity={0.2} strokeWidth={1.3} strokeDasharray="3 5" />}
              {geo.systemsBrain && <path d={geo.systemsBrain} fill="none" stroke="rgb(var(--brand-bright))" strokeOpacity={0.24} strokeWidth={1.4} />}
              {geo.ceo && <path d={geo.ceo} fill="none" stroke={PULSE_COLOR.dispatch} strokeOpacity={0.38} strokeWidth={1.6} />}
              {geo.brain && <path d={geo.brain} fill="none" stroke={PULSE_COLOR.memory} strokeOpacity={0.38} strokeWidth={1.6} />}
              {geo.ceoLabel && (
                <text x={geo.ceoLabel.x - 10} y={geo.ceoLabel.y + 16} textAnchor="end" className="fill-creme-faint font-mono" fontSize={9.5} letterSpacing={1.2}>
                  PEDIDOS · DECISÕES
                </text>
              )}
              {geo.brainLabel && (
                <text x={geo.brainLabel.x + 10} y={geo.brainLabel.y + 16} textAnchor="start" className="fill-creme-faint font-mono" fontSize={9.5} letterSpacing={1.2}>
                  CONTEXTO · MEMÓRIA
                </text>
              )}
              {columns.map((col) => {
                const color = col.sector?.color ?? 'rgb(var(--brand))';
                const sp = geo.sector.get(col.key);
                const top = geo.boxes.get(col.key);
                return (
                  <g key={col.key}>
                    {sp && <path d={sp} fill="none" stroke={color} strokeOpacity={0.34} strokeWidth={1.5} />}
                    {geo.trunk.get(col.key) && <path d={geo.trunk.get(col.key)} fill="none" stroke={color} strokeOpacity={0.32} strokeWidth={1.5} />}
                    {col.agents.map((a) => {
                      const e = geo.elbow.get(a.id);
                      return e ? <path key={a.id} d={e} fill="none" stroke={color} strokeOpacity={0.32} strokeWidth={1.5} /> : null;
                    })}
                    {top && <circle cx={top.cx} cy={top.t} r={2.6} fill={color} opacity={0.8} />}
                    {/* Setor com alguém executando: distribuição em andamento. */}
                    {sp && busySectors.has(col.key) && (
                      <circle r={2.6} fill={PULSE_COLOR.dispatch} opacity={0.75}>
                        <animateMotion dur="3.2s" repeatCount="indefinite" path={sp} />
                      </circle>
                    )}
                    {col.agents.map((a) => {
                      const rail = geo.rail.get(a.id);
                      return rail && doingTitle(a.id) ? (
                        <circle key={`run-${a.id}`} r={2.4} fill={PULSE_COLOR.dispatch} opacity={0.85}>
                          <animateMotion dur="2.4s" repeatCount="indefinite" path={rail} />
                        </circle>
                      ) : null;
                    })}
                  </g>
                );
              })}
              {geo.boxes.get(NODE.coo) && (
                <circle cx={geo.boxes.get(NODE.coo)!.cx} cy={geo.boxes.get(NODE.coo)!.b} r={3.4} fill={PULSE_COLOR.dispatch} opacity={0.9} />
              )}
            </>
          )}
        </svg>

        {/* Nós */}
        <div className="relative flex flex-col" style={{ zIndex: 1 }}>
          <div className="flex justify-center">
            <SystemsStrip boxRef={setRef(NODE.systems)} systems={systemsRun?.detail.systems} checkedAt={systemsRun?.ranAt ?? null} />
          </div>

          <div className="mt-10 grid gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
            <CeoCard boxRef={setRef(NODE.ceo)} name={ceoName || 'CEO'} approvals={approvals.length} deliveredToday={ops.toCeo} lastRequest={ops.lastRequest} />
            <BrainCard boxRef={setRef(NODE.brain)} stats={mem} local={localRun?.detail.memory} localAt={localRun?.ranAt ?? null} />
          </div>

          <div className="mt-14 mb-16 flex justify-center">
            <CooNode
              boxRef={setRef(NODE.coo)}
              agent={supervisor}
              running={ops.running}
              distributedToday={ops.distributed}
              deliveredToday={ops.delivered}
              last={lastLine}
              onSelect={onSelectAgent}
            />
          </div>

          {/* Só a faixa de setores rola na horizontal; CEO, Brain e Bukowiski ficam sempre à vista. */}
          <div className="overflow-x-auto -mt-3 pt-3 pb-3" onScroll={relayout}>
          <div
            className="grid"
            style={{
              gridTemplateColumns: `repeat(${Math.max(1, columns.length)}, minmax(0, 1fr))`,
              columnGap: COL_GAP,
              minWidth: columns.length * COL_MIN + Math.max(0, columns.length - 1) * COL_GAP,
            }}
          >
            {columns.map((col) => (
              <SectorColumn
                key={col.key}
                name={col.sector?.name ?? 'Sem setor'}
                color={col.sector?.color ?? 'rgb(var(--brand))'}
                agents={col.agents}
                live={aggregateForAgents(byAgent, col.agents.map((a) => a.id))}
                demandsConfigured={demandsConfigured}
                doingTitle={doingTitle}
                colRef={setRef(colKey(col.key))}
                sectorRef={setRef(col.key)}
                agentRef={setRef}
                onSelect={onSelectAgent}
              />
            ))}
          </div>
          </div>
        </div>

        {/* Pulsos (por cima dos nós) */}
        <svg ref={fxRef} className="absolute left-0 top-0 pointer-events-none overflow-visible" width={geo?.w ?? 0} height={geo?.h ?? 0} style={{ zIndex: 2 }}>
          <defs>
            {/* userSpaceOnUse: path reto (bbox de largura 0) também ganha brilho. */}
            <filter id={glowId} filterUnits="userSpaceOnUse" x="-200" y="-200" width="6000" height="6000">
              <feGaussianBlur stdDeviation="2.4" result="b" />
              <feMerge>
                <feMergeNode in="b" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>
        </svg>
      </div>

      <div className="grid gap-4 mt-10 xl:grid-cols-[1.35fr_1fr_1fr] md:grid-cols-2">
        <div className="md:col-span-2 xl:col-span-1">
          <TodayRoutinesPanel data={routinesToday} />
        </div>
        <ApprovalsPanel
          items={approvals}
          resolveAgent={(ref) => resolveAgent(agents, ref)}
          colorOf={colorOf}
          now={now}
          busy={deciding}
          onDecide={onDecide}
        />
        <LiveFeed items={feed} />
      </div>
    </div>
  );
}
