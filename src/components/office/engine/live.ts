/**
 * Trabalho ao vivo do Escritório 3D: converte `team_demands` em estado por
 * colaborador (deriveWork) e em eventos encenáveis (diffDemands).
 * Módulo puro — sem three, sem DOM.
 */
import type { AgentWork, DemandEvent, DemandLike } from './types';

const REPLAY_WINDOW_MS = 15 * 60 * 1000;
const MAX_REPLAYS = 4;
const MAX_EVENTS = 12;
const UNTITLED = 'Demanda sem título';

// "Hoje" é o dia civil do Brasil, não o dia UTC: uma entrega às 23:30 BRT já é
// o dia seguinte em UTC e não pode contar como "hoje" na manhã seguinte.
const SP_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function shortTitle(s: string, max = 60): string {
  const clean = s.trim().replace(/\s+/g, ' ');
  // Array.from conta code points: não parte emoji/acentos compostos ao meio.
  const chars = Array.from(clean);
  if (chars.length <= max) return clean;
  return chars.slice(0, Math.max(0, max - 1)).join('').trimEnd() + '…';
}

function titleOf(d: DemandLike): string {
  return shortTitle(d.title) || UNTITLED;
}

/** ms epoch; 0 quando ausente/inválido (vai para o fim das ordenações). */
function timeOf(iso: string | null): number {
  if (!iso) return 0;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
}

function dayKey(ms: number): string {
  return SP_DAY.format(ms);
}

function emptyWork(): AgentWork {
  return { doing: [], waiting: [], error: [], todo: [], doneToday: 0 };
}

/**
 * Estado de trabalho por colaborador. Todo agente de `agentIds` ganha uma
 * entrada (vazia se não tiver demandas); demandas de agentes fora do conjunto
 * são ignoradas. Itens ordenados por updatedAt desc.
 */
export function deriveWork(
  demands: DemandLike[],
  agentIds: ReadonlySet<string>,
  nowMs: number,
): Map<string, AgentWork> {
  const out = new Map<string, AgentWork>();
  for (const id of agentIds) out.set(id, emptyWork());

  const today = dayKey(nowMs);
  const sorted = demands
    .filter((d) => agentIds.has(d.agentId))
    .sort((a, b) => timeOf(b.updatedAt) - timeOf(a.updatedAt));

  for (const d of sorted) {
    const work = out.get(d.agentId);
    if (!work) continue;
    if (d.status === 'done') {
      const at = timeOf(d.finishedAt) || timeOf(d.updatedAt);
      if (at && dayKey(at) === today) work.doneToday++;
      continue;
    }
    work[d.status].push({ id: d.id, title: titleOf(d) });
  }
  return out;
}

export interface DiffContext {
  agentIds: ReadonlySet<string>;
  supervisorId: string | null;
  ceoId: string | null;
  nowMs: number;
}

interface Candidate {
  ev: DemandEvent;
  ts: number;
  seq: number;
}

function indexById(list: DemandLike[]): Map<string, DemandLike> {
  const m = new Map<string, DemandLike>();
  for (const d of list) m.set(d.id, d);
  return m;
}

/**
 * Eventos encenáveis entre dois snapshots de demandas.
 *
 * Saída: kickoffs primeiro, depois os demais em ordem cronológica (mais antigo
 * primeiro; empate mantém a ordem de geração, ex.: `done` antes do `handoff`).
 * Máx. 12 por chamada — kickoff tem prioridade, o resto mantém os mais recentes.
 */
export function diffDemands(prev: DemandLike[] | null, next: DemandLike[], ctx: DiffContext): DemandEvent[] {
  const { agentIds, supervisorId, ceoId, nowMs } = ctx;
  const nextById = indexById(next);
  const prevById = prev ? indexById(prev) : null;
  const firstLoad = prevById === null;

  // CEO/supervisor podem ser origem mesmo fora do conjunto (CEO humano não é agente).
  const isActor = (id: string | null): id is string =>
    !!id && (agentIds.has(id) || id === ceoId || id === supervisorId);
  const parentOf = (d: DemandLike): DemandLike | undefined =>
    d.parentId ? nextById.get(d.parentId) ?? prevById?.get(d.parentId) : undefined;
  // Na primeira carga o horário relevante é a criação (replay); depois, o updatedAt.
  const tsOf = (d: DemandLike): number => (firstLoad ? timeOf(d.createdAt) : timeOf(d.updatedAt));

  const seen = new Set<string>();
  let seq = 0;
  const kickoffs: Candidate[] = [];
  const others: Candidate[] = [];
  const push = (list: Candidate[], key: string, ev: DemandEvent, ts: number): void => {
    if (seen.has(key)) return;
    seen.add(key);
    list.push({ ev, ts, seq: seq++ });
  };

  const fresh = firstLoad
    ? next.filter((d) => nowMs - timeOf(d.createdAt) <= REPLAY_WINDOW_MS && timeOf(d.createdAt) > 0)
    : next.filter((d) => !prevById.has(d.id));

  // Kickoff: 2+ filhas novas do mesmo pai orquestrador (ou do supervisor).
  const kidsByParent = new Map<string, DemandLike[]>();
  for (const d of fresh) {
    if (!d.parentId) continue;
    const list = kidsByParent.get(d.parentId);
    if (list) {
      if (!list.some((k) => k.id === d.id)) list.push(d);
    } else {
      kidsByParent.set(d.parentId, [d]);
    }
  }
  for (const [parentId, kids] of kidsByParent) {
    const parent = nextById.get(parentId) ?? prevById?.get(parentId);
    if (!parent || kids.length < 2) continue;
    if (!parent.orchestrate && parent.agentId !== supervisorId) continue;
    if (!isActor(parent.agentId)) continue;
    const members: string[] = [];
    for (const k of kids) {
      if (k.agentId !== parent.agentId && agentIds.has(k.agentId) && !members.includes(k.agentId)) {
        members.push(k.agentId);
      }
    }
    if (members.length === 0) continue;
    const ts = Math.max(...kids.map(tsOf));
    push(kickoffs, `kickoff|${parent.id}`, {
      kind: 'kickoff',
      lead: parent.agentId,
      members,
      title: titleOf(parent),
      demandId: parent.id,
    }, ts);
  }

  // Delegações das demandas novas.
  const delegations: Array<{ d: DemandLike; from: string }> = [];
  for (const d of fresh) {
    if (!agentIds.has(d.agentId)) continue;
    let from: string | null;
    if (d.parentId) {
      const parent = parentOf(d);
      from = parent ? parent.agentId : supervisorId ?? ceoId;
    } else {
      from = ceoId ?? supervisorId;
    }
    if (!isActor(from) || from === d.agentId) continue;
    delegations.push({ d, from });
  }
  const chosen = firstLoad
    ? delegations.sort((x, y) => tsOf(y.d) - tsOf(x.d)).slice(0, MAX_REPLAYS)
    : delegations;
  for (const { d, from } of chosen) {
    push(others, `delegation|${d.id}`, {
      kind: 'delegation',
      from,
      to: d.agentId,
      title: titleOf(d),
      demandId: d.id,
    }, tsOf(d));
  }

  // Transições de status (só a partir da segunda carga).
  if (prevById) {
    const dependents = new Map<string, DemandLike[]>();
    for (const d of next) {
      for (const depId of d.dependsOn) {
        const list = dependents.get(depId);
        if (list) list.push(d);
        else dependents.set(depId, [d]);
      }
    }

    for (const d of next) {
      const before = prevById.get(d.id);
      if (!before || before.status === d.status) continue;
      const ts = tsOf(d);
      const title = titleOf(d);
      const inSet = agentIds.has(d.agentId);
      switch (d.status) {
        case 'doing':
          if (inSet) push(others, `started|${d.id}`, { kind: 'started', agentId: d.agentId, title, demandId: d.id }, ts);
          break;
        case 'error':
          if (inSet) push(others, `error|${d.id}`, { kind: 'error', agentId: d.agentId, title, demandId: d.id }, ts);
          break;
        case 'waiting':
          if (inSet) push(others, `waiting|${d.id}`, { kind: 'waiting', agentId: d.agentId, title, demandId: d.id }, ts);
          break;
        case 'done': {
          if (inSet) push(others, `done|${d.id}`, { kind: 'done', agentId: d.agentId, title, demandId: d.id }, ts);
          if (!isActor(d.agentId)) break;
          for (const dep of dependents.get(d.id) ?? []) {
            if (dep.agentId === d.agentId || !agentIds.has(dep.agentId) || dep.status === 'done') continue;
            push(others, `handoff|${d.id}|${dep.agentId}`, {
              kind: 'handoff',
              from: d.agentId,
              to: dep.agentId,
              title,
              demandId: d.id,
            }, ts);
          }
          break;
        }
        case 'todo':
          break;
      }
    }
  }

  const keptKickoffs = kickoffs.sort((x, y) => x.ts - y.ts || x.seq - y.seq).slice(0, MAX_EVENTS);
  const room = MAX_EVENTS - keptKickoffs.length;
  const keptOthers = others
    .sort((x, y) => y.ts - x.ts || y.seq - x.seq)
    .slice(0, room)
    .sort((x, y) => x.ts - y.ts || x.seq - y.seq);
  return [...keptKickoffs, ...keptOthers].map((c) => c.ev);
}
