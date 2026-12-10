import { create } from 'zustand';
import type { IdeaBrief, Panel, SimulationPersona, SimulationSummary } from '@/lib/ideaSimModel';
import { buildMetricsDigest, computeMetrics } from '@/lib/ideaSimMetrics';
import { chunk, runPool } from '@/lib/ideaSimRunner';
import { useAppStore } from '@/hooks/useAppStore';
import {
  SimulatorHttpError,
  cancelSimulation, finalizeSimulation, runBatch, setSimulationStatus, startSimulation,
  type SimulationResult,
} from '@/services/ideaSimulator';

export type RunPhase = 'idle' | 'generating' | 'synthesizing' | 'done' | 'error' | 'canceled';

export interface RunState {
  phase: RunPhase;
  simulationId: string | null;
  total: number;
  done: number;
  /** Personas already saved when this execution started (resume); excluded from the ETA rate. */
  doneAtStart: number;
  failedSlots: number[];
  personas: SimulationPersona[];
  summary: SimulationSummary | null;
  error: string | null;
  startedAt: number | null;
  elapsedMs: number;
}

const BATCH_SIZE = 10;
const CONCURRENCY = 8;
const RETRIES = 2;

const IDLE: RunState = {
  phase: 'idle',
  simulationId: null,
  total: 0,
  done: 0,
  doneAtStart: 0,
  failedSlots: [],
  personas: [],
  summary: null,
  error: null,
  startedAt: null,
  elapsedMs: 0,
};

interface ActiveRun {
  simulationId: string;
  controller: AbortController;
}

// Module scope on purpose: the run must survive the page unmounting (route change)
// and be visible again when the user comes back to /simulator.
const useRunStore = create<RunState>(() => IDLE);
let active: ActiveRun | null = null;
// If startSimulation failed, the edited brief/panel exist only here: resume uses them.
let last: { simulationId: string; panel: Panel; brief: IdeaBrief | null } | null = null;
let ticker: ReturnType<typeof setInterval> | null = null;

export const getRunState = (): RunState => useRunStore.getState();

function messageOf(e: unknown): string {
  const msg = (e as { message?: unknown } | null)?.message;
  return typeof msg === 'string' && msg ? msg : 'falha inesperada';
}

// Com status HTTP a Edge Function respondeu (e já gravou o erro na simulação, se era o caso).
function serverAnswered(e: unknown): boolean {
  return typeof (e as { status?: unknown } | null)?.status === 'number';
}

function startTicker(startedAt: number) {
  if (ticker) clearInterval(ticker);
  ticker = setInterval(() => {
    const s = useRunStore.getState();
    if (s.startedAt === startedAt && (s.phase === 'generating' || s.phase === 'synthesizing')) {
      useRunStore.setState({ elapsedMs: Date.now() - startedAt });
    } else if (ticker) {
      clearInterval(ticker);
      ticker = null;
    }
  }, 1000);
}

async function execute(
  simulationId: string,
  panel: Panel,
  brief: IdeaBrief | null,
  existing: SimulationPersona[],
  prepare: () => Promise<void>,
): Promise<SimulationSummary | null> {
  active?.controller.abort();
  const controller = new AbortController();
  const run: ActiveRun = { simulationId, controller };
  active = run;
  last = { simulationId, panel, brief };

  const update = (patch: (s: RunState) => Partial<RunState>) => {
    if (active === run) useRunStore.setState(patch);
  };

  const slotOrder = panel.slots.map((s) => s.slot_no);
  const wanted = new Set(slotOrder);
  const collected = new Map<number, SimulationPersona>();
  for (const p of existing) {
    if (p.slotNo != null && wanted.has(p.slotNo)) collected.set(p.slotNo, p);
  }
  const startedAt = Date.now();
  useRunStore.setState({
    ...IDLE,
    phase: 'generating',
    simulationId,
    total: wanted.size,
    done: collected.size,
    doneAtStart: collected.size,
    personas: Array.from(collected.values()),
    startedAt,
  });
  startTicker(startedAt);

  const fail = async (message: string, failedSlots: number[], persist: boolean) => {
    update(() => ({ phase: 'error', error: message, failedSlots, elapsedMs: Date.now() - startedAt }));
    if (persist) await setSimulationStatus(simulationId, 'error', message).catch(() => undefined);
    return null;
  };

  try {
    const pending = slotOrder.filter((n) => !collected.has(n));
    try {
      await prepare();
    } catch (e) {
      return await fail(messageOf(e), pending, false);
    }
    if (controller.signal.aborted) return null;

    if (pending.length) {
      const { errors } = await runPool(
        chunk(pending, BATCH_SIZE),
        async (slots, attempt) => {
          const got = await runBatch(simulationId, slots, controller.signal);
          const fresh = got.filter((p) => p.slotNo != null && wanted.has(p.slotNo) && !collected.has(p.slotNo));
          for (const p of fresh) collected.set(p.slotNo as number, p);
          if (fresh.length) update((s) => ({ personas: s.personas.concat(fresh), done: collected.size }));
          // O lote é idempotente no backend (descarta slots prontos): repetir só gera os que faltaram.
          if (attempt < RETRIES && slots.some((n) => !collected.has(n))) {
            throw new SimulatorHttpError(502, 'lote voltou incompleto');
          }
          return fresh.length;
        },
        { concurrency: CONCURRENCY, retries: RETRIES, signal: controller.signal },
      );
      if (controller.signal.aborted) return null;

      const missing = slotOrder.filter((n) => !collected.has(n));
      if (missing.length) {
        const cause = errors.length ? messageOf(errors[0].error) : null;
        const label = missing.length === 1 ? '1 persona falhou' : `${missing.length} personas falharam`;
        return await fail(cause ? `${label} (${cause})` : label, missing, true);
      }
    }

    update(() => ({ phase: 'synthesizing', failedSlots: [] }));
    const segments = panel.config.segments;
    const metrics = computeMetrics(Array.from(collected.values()), brief, segments);
    const digest = buildMetricsDigest(metrics, brief, segments);
    // Same retry policy as the batches; 409 (state changed) is not retryable, so it never re-finalizes.
    const { results, errors } = await runPool(
      [digest],
      (d) => finalizeSimulation(simulationId, d, controller.signal),
      { concurrency: 1, retries: RETRIES, signal: controller.signal },
    );
    if (controller.signal.aborted) return null;
    const summary = results[0];
    if (!summary) {
      const err = errors.length ? errors[0].error : null;
      return await fail(`Falha ao sintetizar o veredito: ${messageOf(err)}`, [], !serverAnswered(err));
    }
    update(() => ({ phase: 'done', summary, elapsedMs: Date.now() - startedAt }));
    return summary;
  } finally {
    if (active === run) active = null;
  }
}

function start(simId: string, panel: Panel, brief: IdeaBrief, existing: SimulationPersona[] = []) {
  return execute(simId, panel, brief, existing, () => startSimulation(simId, brief, panel));
}

async function resume(sim: SimulationResult): Promise<SimulationSummary | null> {
  const prev = last?.simulationId === sim.id ? last : null;
  // Still draft means startSimulation never persisted the edited brief/panel.
  if (prev && sim.status === 'draft') {
    const brief = prev.brief ?? sim.brief;
    if (brief) {
      return execute(sim.id, prev.panel, brief, sim.personas, () => startSimulation(sim.id, brief, prev.panel));
    }
  }
  if (sim.panel) {
    return execute(sim.id, sim.panel, sim.brief, sim.personas, () => setSimulationStatus(sim.id, 'running'));
  }
  const brief = prev?.brief ?? sim.brief ?? null;
  if (prev && brief) {
    return execute(sim.id, prev.panel, brief, sim.personas, () => startSimulation(sim.id, brief, prev.panel));
  }
  useRunStore.setState({ ...IDLE, phase: 'error', simulationId: sim.id, error: 'Esta simulação não tem painel salvo, não dá pra retomar.' });
  return null;
}

function cancel() {
  const run = active;
  if (!run) return;
  run.controller.abort();
  active = null;
  useRunStore.setState((s) => ({
    phase: 'canceled',
    error: null,
    elapsedMs: s.startedAt != null ? Date.now() - s.startedAt : s.elapsedMs,
  }));
  cancelSimulation(run.simulationId).catch((e) => {
    useAppStore.getState().addToast(`Não consegui marcar a simulação como cancelada: ${messageOf(e)}`, 'red');
  });
}

function reset() {
  active?.controller.abort();
  active = null;
  useRunStore.setState(IDLE);
}

export function useSimulationRun() {
  const state = useRunStore();
  return { state, start, resume, cancel, reset };
}
