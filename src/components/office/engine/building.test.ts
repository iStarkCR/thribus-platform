/**
 * Integração do prédio com andares: planta real (buildFloorPlan) + uma NavGrid por andar
 * (NavGrid.forLevels, como o engine monta) + simulação com o diálogo real, em várias composições.
 * Simulações longas com eventos aleatórios conferem, por andar: ninguém atravessa parede ou
 * móvel, ninguém fica preso (na escada ou fora dela), poses contínuas (o andar só troca no
 * lance, com a altura seguindo os degraus), 1º andar e laje frequentados e determinismo.
 */
import { describe, expect, it } from 'vitest';
import { applyDecor, checkPlacement, emptyDecor, makeAddedSpec, toPlacement, unreachableSpots } from './decor';
import { dialogue } from './dialogue';
import { buildFloorPlan } from './layout';
import { NavGrid } from './nav';
import { OfficeSim } from './sim';
import { CEO_ID } from './types';
import type { AgentWork, DecorOverrides, DemandEvent, FloorPlan, FurnitureType, OfficeAgent, OfficeAgentStatus, OfficeInput, Spot, StairLink, Vec2 } from './types';

const DT = 1 / 20;
/** "Preso": quer andar (velocidade > 0 em boa parte do tempo) e não sai do lugar por 2 min. */
const STUCK_WINDOW = 120;
const STUCK_RADIUS = 0.75;
const STUCK_INTENT = 0.25;
/** Lance mais lento possível (0.45 m/s × 1.1/1.2) com folga larga: acima disto é "preso na escada". */
const STAIR_MAX = 45;

interface Composition {
  name: string;
  input: OfficeInput;
  seed: number;
  /** Algumas mesas com demanda em andamento (mais tempo digitando, menos lazer). */
  busy: number;
}

function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function team(names: Array<[string, string]>, per: number, opts: { ceo: boolean; company: string }): OfficeInput {
  const sectors = names.map(([name], i) => ({ id: `s${i}`, name, color: '#6B8F5E', sortOrder: i }));
  const agents: OfficeAgent[] = sectors.flatMap((s, i) =>
    Array.from({ length: per }, (_, k) => ({
      id: `a${i}-${k}`,
      name: `${s.name.slice(0, 3)} ${String.fromCharCode(65 + k)}`,
      role: names[i][1],
      sectorId: s.id,
      status: 'online' as const,
      isSupervisor: i === 0 && k === 0,
    })),
  );
  return { companyName: opts.company, ceoName: opts.ceo ? 'Diretora' : undefined, sectors, agents };
}

const REALISTIC: Array<[string, string]> = [
  ['Operações', 'Coordenação'],
  ['Marketing', 'Conteúdo e social'],
  ['Infraestrutura', 'SRE'],
  ['Comercial', 'Vendas'],
  ['Financeiro', 'Contas'],
  ['Atendimento', 'Suporte'],
];

const COMPOSITIONS: Composition[] = [
  { name: 'enxuta (1×3 + CEO)', input: team([['Geral', 'Analista']], 3, { ceo: true, company: 'Enxuta' }), seed: 11, busy: 1 },
  { name: 'realista (6×3 + CEO)', input: team(REALISTIC, 3, { ceo: true, company: 'Realista' }), seed: 23, busy: 4 },
  {
    name: 'grande (12×4 + CEO)',
    input: team(
      Array.from({ length: 12 }, (_, i) => REALISTIC[i % REALISTIC.length].map((t, j) => (j === 0 ? `${t} ${Math.floor(i / 6) + 1}` : t)) as [string, string]),
      4,
      { ceo: true, company: 'Grande' },
    ),
    seed: 37,
    busy: 10,
  },
  { name: 'sem CEO (4×3)', input: team(REALISTIC.slice(0, 4), 3, { ceo: false, company: 'Sem CEO' }), seed: 41, busy: 2 },
];

/** Como o engine monta: planta (+ decoração salva), uma grade por andar e o CEO humano quando há ceoName. */
function makeBuilding(c: Composition, decorate?: (base: FloorPlan) => FloorPlan) {
  const base = buildFloorPlan(c.input);
  const plan = decorate ? decorate(base) : base;
  const navs = NavGrid.forLevels(plan, 0.25);
  const people: OfficeAgent[] = [...c.input.agents];
  if (c.input.ceoName) people.push({ id: CEO_ID, name: c.input.ceoName, role: 'CEO', sectorId: null, status: 'online', isSupervisor: false, human: true });
  const sup = c.input.agents.find((a) => a.isSupervisor) ?? null;
  const sim = new OfficeSim(plan, navs, people, c.input.sectors, {
    seed: c.seed,
    dialogue,
    ceoId: c.input.ceoName ? CEO_ID : null,
    supervisorId: sup?.id ?? null,
    ceoName: c.input.ceoName,
  });
  const work = new Map<string, AgentWork>();
  for (const a of c.input.agents.slice(1, 1 + c.busy)) {
    work.set(a.id, { doing: [{ id: `w-${a.id}`, title: 'Relatório' }], waiting: [], error: [], todo: [], doneToday: 0 });
  }
  sim.setWork(work);
  return { plan, navs, sim, ids: c.input.agents.map((a) => a.id) };
}

function distToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const l2 = dx * dx + dz * dz;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2)) : 0;
  return Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dz * t));
}

/** Trecho de encaixe de um spot (do approach até o lugar): pode ficar dentro da pegada do móvel. */
function onSpotLane(p: Vec2, s: Spot | undefined, tol = 0.15): boolean {
  return !!s && distToSegment(p, [s.x, s.z], s.approach ?? [s.x, s.z]) <= tol;
}

/** Altura esperada do piso no lance (path reto): patamares planos, degraus de path[1] a path[n-2]. */
function stairFloorY(link: StairLink, elev: number[], x: number, z: number): number {
  const p = link.path;
  const a = p[1];
  const b = p[p.length - 2];
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const t = Math.max(0, Math.min(1, ((x - a[0]) * (b[0] - a[0]) + (z - a[1]) * (b[1] - a[1])) / (len * len)));
  return elev[link.lower] + (elev[link.upper] - elev[link.lower]) * t;
}

interface RunReport {
  bad: string[];
  stairRuns: Map<string, { up: number; down: number }>;
  /** Spots ocupados por andar e tipo ("1:stage", "2:rooftopBar"...). */
  used: Set<string>;
  trainings: number;
  roofHangouts: number;
  levelTime: number[];
}

/** Roda `seconds` de simulação com um evento aleatório a cada ~`eventEvery` s e confere tudo a cada passo. */
function runChecked(c: Composition, seconds: number, eventEvery: number, decorate?: (base: FloorPlan) => FloorPlan): RunReport {
  const { plan, navs, sim, ids } = makeBuilding(c, decorate);
  const elev = (plan.levels ?? []).reduce<number[]>((acc, l) => ((acc[l.index] = l.elevation), acc), []);
  const links = new Map((plan.stairs ?? []).map((s) => [s.id, s] as const));
  const spotById = new Map(plan.spots.map((s) => [s.id, s] as const));
  const spotsByLevel = new Map<number, Spot[]>();
  for (const s of plan.spots) spotsByLevel.set(s.level ?? 0, [...(spotsByLevel.get(s.level ?? 0) ?? []), s]);
  const rng = mulberry32(c.seed * 7919);
  const pick = () => ids[Math.floor(rng() * ids.length)];
  const statuses: OfficeAgentStatus[] = ['online', 'online', 'standby', 'offline'];

  const report: RunReport = { bad: [], stairRuns: new Map(), used: new Set(), trainings: 0, roofHangouts: 0, levelTime: [0, 0, 0] };
  const bad = (msg: string) => {
    if (report.bad.length < 8) report.bad.push(`${c.name} ${msg}`);
  };
  const prev = new Map<string, { x: number; z: number; visible: boolean; level: number; floorY: number; stair: string | null }>();
  const lastAt = new Map<string, string>();
  // Reservas dos últimos segundos: interrompido no meio do encaixe (ex.: entrando na cabine), sai pelo mesmo trecho.
  const recentReserved = new Map<string, Map<string, number>>();
  const anchor = new Map<string, { t: number; x: number; z: number; n: number; walk: number }>();
  const stairSince = new Map<string, number>();
  let n = 0;

  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) {
    const t = (i + 1) * DT;
    sim.update(DT, t * 1000);
    for (const e of sim.drainEvents()) {
      if (e.type !== 'feed') continue;
      if (e.text === 'Treinamento no auditório') report.trainings++;
      if (e.text.endsWith('conversando na laje')) report.roofHangouts++;
    }
    const { at, reserved } = sim.debugOccupancy();
    for (const [rid, aid] of Object.entries(reserved)) {
      const m = recentReserved.get(aid) ?? new Map<string, number>();
      m.set(rid, t);
      recentReserved.set(aid, m);
    }
    const stairs = sim.debugStairs();
    const tag = (id: string) => `t=${t.toFixed(2)} ${id}`;

    for (const p of sim.poses()) {
      const level = p.level ?? 0;
      const floorY = p.floorY ?? 0;
      const st = stairs[p.id];
      const sid = at[p.id];
      if (sid) {
        lastAt.set(p.id, sid);
        const s = spotById.get(sid);
        if (s) report.used.add(`${s.level ?? 0}:${s.kind}`);
      }
      if (p.visible) report.levelTime[level] = (report.levelTime[level] ?? 0) + DT;

      // Continuidade: sem salto em planta nem na altura; andar só troca no lance, na metade da subida.
      const q = prev.get(p.id);
      if (q && q.visible && p.visible) {
        const d = Math.hypot(p.x - q.x, p.z - q.z);
        if (d >= 0.2) bad(`${tag(p.id)} salto de ${d.toFixed(3)} m (${p.activityLabel})`);
        if (Math.abs(floorY - q.floorY) > 0.1) bad(`${tag(p.id)} altura pulou ${q.floorY.toFixed(2)} → ${floorY.toFixed(2)}`);
        if (level !== q.level) {
          if (!st && !q.stair) bad(`${tag(p.id)} trocou de andar fora da escada (${q.level} → ${level})`);
          else if (Math.abs(floorY - (elev[q.level] + elev[level]) / 2) > 0.15) bad(`${tag(p.id)} trocou de andar longe da metade (${floorY.toFixed(2)})`);
        }
      }
      prev.set(p.id, { x: p.x, z: p.z, visible: p.visible, level, floorY, stair: st });

      if (st) {
        // No lance: andando, em pé, com os pés nos degraus (ou no patamar).
        const link = links.get(st);
        if (!link) bad(`${tag(p.id)} em lance desconhecido ${st}`);
        else {
          const want = stairFloorY(link, elev, p.x, p.z);
          if (Math.abs(floorY - want) > 0.06) bad(`${tag(p.id)} fora dos degraus: altura ${floorY.toFixed(3)}, degrau ${want.toFixed(3)}`);
          if (level !== link.lower && level !== link.upper) bad(`${tag(p.id)} no lance ${st} com andar ${level}`);
          const runs = report.stairRuns.get(st) ?? { up: 0, down: 0 };
          if (!q?.stair) {
            if (level === link.lower) runs.up++;
            else runs.down++;
            report.stairRuns.set(st, runs);
          }
        }
        if (p.speed <= 0) bad(`${tag(p.id)} parado na escada`);
        if (p.y !== 0) bad(`${tag(p.id)} sentado na escada`);
        const since = stairSince.get(p.id) ?? t;
        stairSince.set(p.id, since);
        if (t - since > STAIR_MAX) bad(`${tag(p.id)} preso na escada há ${(t - since).toFixed(1)} s`);
        anchor.delete(p.id);
        continue;
      }
      stairSince.delete(p.id);
      if (Math.abs(floorY - (elev[level] ?? 0)) > 1e-6) bad(`${tag(p.id)} altura ${floorY} fora da escada no andar ${level}`);
      if (!p.visible) {
        anchor.delete(p.id);
        continue;
      }

      // Parede/móvel do próprio andar: só no trecho de encaixe de um spot (ocupado, reservado ou recém-deixado).
      const nav = navs[level];
      if (!nav) bad(`${tag(p.id)} em andar sem grade (${level})`);
      else if (!nav.isWalkable(p.x, p.z)) {
        const pos: Vec2 = [p.x, p.z];
        const lane = (id: string | null | undefined) => onSpotLane(pos, id ? spotById.get(id) : undefined);
        const ok =
          lane(sid) ||
          lane(lastAt.get(p.id)) ||
          [...(recentReserved.get(p.id) ?? new Map<string, number>())].some(([rid, at0]) => t - at0 < 5 && lane(rid)) ||
          Object.entries(reserved).some(([rid, aid]) => aid === p.id && lane(rid)) ||
          (p.anim === 'sit' && (spotsByLevel.get(level) ?? []).some((s) => s.pose === 'sit' && onSpotLane(pos, s)));
        if (!ok) bad(`${tag(p.id)} dentro de parede/móvel no andar ${level} (${p.x.toFixed(2)}, ${p.z.toFixed(2)}) ${p.activityLabel}`);
      }

      // Preso fora da escada: quer andar e não sai de um raio pequeno por 2 min.
      if (sid) {
        anchor.delete(p.id);
        continue;
      }
      const w = anchor.get(p.id);
      if (!w || Math.hypot(p.x - w.x, p.z - w.z) > STUCK_RADIUS) {
        anchor.set(p.id, { t, x: p.x, z: p.z, n: 1, walk: p.speed > 0 ? 1 : 0 });
        continue;
      }
      w.n++;
      if (p.speed > 0) w.walk++;
      if (t - w.t >= STUCK_WINDOW) {
        if (w.walk / w.n >= STUCK_INTENT) bad(`${tag(p.id)} preso há ${(t - w.t).toFixed(0)} s perto de (${w.x.toFixed(2)}, ${w.z.toFixed(2)}) andar ${level}: ${p.activityLabel}`);
        anchor.delete(p.id);
      }
    }

    // Vida real: demandas, entregas, erros e gente entrando/saindo, de vez em quando.
    if (rng() < DT / eventEvery) {
      const r = rng();
      const id = pick();
      const title = `Demanda ${n}`;
      const demandId = `d${n++}`;
      if (r < 0.15) sim.setStatus(id, statuses[Math.floor(rng() * statuses.length)]);
      else if (r < 0.2) sim.setStatus(id, 'online');
      else {
        const ev: DemandEvent =
          r < 0.35
            ? { kind: 'kickoff', lead: id, members: [pick(), pick()], title, demandId }
            : r < 0.5
              ? { kind: 'delegation', from: rng() < 0.5 ? ids[0] : CEO_ID, to: id, title, demandId }
              : r < 0.65
                ? { kind: 'handoff', from: pick(), to: id, title, demandId }
                : r < 0.75
                  ? { kind: 'error', agentId: id, title, demandId }
                  : { kind: rng() < 0.5 ? 'done' : 'started', agentId: id, title, demandId };
        sim.pushEvents([ev]);
      }
    }
  }
  return report;
}

const REAL = buildFloorPlan(COMPOSITIONS[1].input);
const HAS_LEVELS = (REAL.levels?.length ?? 0) >= 3 && (REAL.stairs?.length ?? 0) >= 2;

describe.skipIf(!HAS_LEVELS)('prédio com andares: planta real + grade por andar + simulação', () => {
  it('planta: grade por andar como no engine, lances ligando andares vizinhos com patamares andáveis', () => {
    for (const c of COMPOSITIONS) {
      const plan: FloorPlan = buildFloorPlan(c.input);
      const navs = NavGrid.forLevels(plan, 0.25);
      expect(navs.length, c.name).toBe(plan.levels?.length);
      for (const st of plan.stairs ?? []) {
        expect(st.upper - st.lower, `${c.name} ${st.id}`).toBe(1);
        expect(navs[st.lower].isWalkable(st.bottom[0], st.bottom[1]), `${c.name} ${st.id} bottom`).toBe(true);
        expect(navs[st.upper].isWalkable(st.top[0], st.top[1]), `${c.name} ${st.id} top`).toBe(true);
        expect(st.path.length, `${c.name} ${st.id}`).toBeGreaterThanOrEqual(4);
      }
      // Do térreo dá para chegar a todo spot de cima (perna até o patamar + perna no andar).
      const entrance = plan.entrance;
      for (const st of plan.stairs ?? []) {
        const from = st.lower === 0 ? entrance : (plan.stairs ?? []).find((s) => s.upper === st.lower)?.top;
        expect(from && navs[st.lower].findPath(from, st.bottom), `${c.name} ${st.id}`).toBeTruthy();
      }
      for (const s of plan.spots) {
        const l = s.level ?? 0;
        if (l === 0) continue;
        const arrive = (plan.stairs ?? []).find((x) => x.upper === l) as StairLink;
        expect(navs[l].findPath(arrive.top, s.approach ?? [s.x, s.z]), `${c.name} ${s.id}`).not.toBeNull();
      }
    }
  });

  it('30 min em 4 composições: sem parede atravessada, sem salto, ninguém preso; 1º andar e laje frequentados', { timeout: 120_000 }, () => {
    const usedAll = new Set<string>();
    let trainings = 0;
    let roof = 0;
    for (const c of COMPOSITIONS) {
      const r = runChecked(c, 1800, 20);
      expect(r.bad).toEqual([]);
      // Os dois lances usados nos dois sentidos (gente sobe e volta).
      for (const st of REAL.stairs ?? []) {
        const runs = r.stairRuns.get(st.id);
        expect(runs?.up ?? 0, `${c.name} ${st.id} subindo`).toBeGreaterThan(0);
        expect(runs?.down ?? 0, `${c.name} ${st.id} descendo`).toBeGreaterThan(0);
      }
      // A maior parte do tempo no térreo (mesas), mas os outros andares recebem gente.
      const total = r.levelTime.reduce((s, v) => s + v, 0);
      expect(r.levelTime[0] / total, c.name).toBeGreaterThan(0.5);
      expect(r.levelTime[1], c.name).toBeGreaterThan(0);
      expect(r.levelTime[2], c.name).toBeGreaterThan(0);
      for (const u of r.used) usedAll.add(u);
      trainings += r.trainings;
      roof += r.roofHangouts;
    }
    // Treinamento no palco do 1º andar, estúdio no 1º andar, salas de estar de cima e a laje.
    expect(trainings).toBeGreaterThan(0);
    expect(usedAll.has('1:stage')).toBe(true);
    expect(usedAll.has('1:audience')).toBe(true);
    expect(usedAll.has('1:studioSeat') || usedAll.has('1:studioStage')).toBe(true);
    expect(['1:armchair', '1:sofa', '1:beanbag'].some((k) => usedAll.has(k))).toBe(true);
    expect(usedAll.has('2:rooftopSeat')).toBe(true);
    expect(usedAll.has('2:rooftopBar')).toBe(true);
    expect(roof).toBeGreaterThan(0);
    // Nada de estúdio, auditório ou laje no térreo.
    for (const k of ['stage', 'audience', 'studioSeat', 'studioStage', 'rooftopSeat', 'rooftopBar']) expect(usedAll.has(`0:${k}`), k).toBe(false);
  });

  it('estresse: 10 min com um evento a cada ~1,5 s (interrupções no meio da escada) em 4 composições', { timeout: 120_000 }, () => {
    for (const c of COMPOSITIONS) expect(runChecked(c, 600, 1.5).bad).toEqual([]);
  });

  it('decoração salva: guarda-sol e balcão novos na laje, sofá do 1º andar movido; tudo alcançável e a sim segue limpa', { timeout: 60_000 }, () => {
    const c = COMPOSITIONS[1];
    const decorate = (base: FloorPlan): FloorPlan => {
      const none = new Set<string>();
      const deck = base.rooms.find((r) => r.kind === 'rooftop');
      const lounge1 = base.rooms.find((r) => r.id === 'lounge-1');
      if (!deck || !lounge1) throw new Error('planta sem laje ou lounge do 1º andar');
      const ov: DecorOverrides = emptyDecor();
      let plan = base;
      const place = (type: FurnitureType, id: string, room: typeof deck) => {
        const level = room.level ?? 0;
        for (let x = room.rect.x + 0.5; x < room.rect.x + room.rect.w; x += 0.25) {
          for (let z = room.rect.z + 0.5; z < room.rect.z + room.rect.d; z += 0.25) {
            const g = makeAddedSpec(plan, type, id, x, z, 0, level);
            if (checkPlacement(plan, g, none) !== null) continue;
            const p = toPlacement(plan, g);
            if (!p) continue;
            ov.added.push({ id, ...p });
            plan = applyDecor(base, ov);
            return;
          }
        }
        throw new Error(`${type} não coube em ${room.id}`);
      };
      place('barCounter', 'user:bar-novo', deck);
      place('parasol', 'user:guarda-sol', deck);
      place('plantLarge', 'user:planta', lounge1);
      // Um sofá do lounge do 1º andar trocado de lugar (pose válida dentro da mesma sala).
      const sofa = plan.furniture.find((f) => f.roomId === 'lounge-1' && f.type === 'sofa');
      if (sofa) {
        const ignore = new Set([sofa.id, ...plan.furniture.filter((f) => f.attachedTo === sofa.id).map((f) => f.id)]);
        search: for (let x = lounge1.rect.x + 0.8; x < lounge1.rect.x + lounge1.rect.w; x += 0.25) {
          for (let z = lounge1.rect.z + 0.8; z < lounge1.rect.z + lounge1.rect.d; z += 0.25) {
            const moved = { ...sofa, x, z };
            if (Math.hypot(x - sofa.x, z - sofa.z) < 1 || checkPlacement(plan, moved, ignore) !== null) continue;
            const p = toPlacement(plan, moved);
            if (!p) continue;
            ov.moved[sofa.id] = p;
            plan = applyDecor(base, ov);
            break search;
          }
        }
      }
      return plan;
    };
    const plan = decorate(buildFloorPlan(c.input));
    expect(plan.furniture.find((f) => f.id === 'user:bar-novo')?.level).toBe(2);
    expect(plan.spots.filter((s) => s.furnitureId === 'user:bar-novo').map((s) => [s.kind, s.level])).toEqual(Array(3).fill(['rooftopBar', 2]));
    expect(unreachableSpots(plan)).toEqual([]);
    expect(runChecked(c, 900, 10, decorate).bad).toEqual([]);
  });

  it('avatar do CEO: cliques em pontos e assentos de outros andares (inclusive trocando de destino no meio da escada) sempre chegam', { timeout: 60_000 }, () => {
    const c = COMPOSITIONS[1];
    const { plan, navs, sim } = makeBuilding(c);
    sim.setControlled(CEO_ID, true);
    const rng = mulberry32(5150);
    const rooms = plan.rooms.filter((r) => r.kind !== 'stairwell' && (r.level ?? 0) <= 2 && (r.level ?? 0) >= 0);
    const seats = plan.spots.filter((s) => s.pose === 'sit' && ['sofa', 'armchair', 'beanbag', 'rooftopSeat', 'audience', 'studioSeat', 'outdoorSeat'].includes(s.kind));
    const elev = (plan.levels ?? []).map((l) => l.elevation);
    const spotById = new Map(plan.spots.map((s) => [s.id, s] as const));
    let prev: { x: number; z: number; level: number; floorY: number; stair: string | null } | null = null;
    const bad: string[] = [];
    let t = 0;
    const tick = () => {
      t += DT;
      sim.update(DT, t * 1000);
      sim.drainEvents();
      const p = sim.getPose(CEO_ID)!;
      const st = sim.debugStairs()[CEO_ID];
      const level = p.level ?? 0;
      const floorY = p.floorY ?? 0;
      if (prev) {
        const d = Math.hypot(p.x - prev.x, p.z - prev.z);
        if (d >= 0.2 && bad.length < 5) bad.push(`t=${t.toFixed(2)} salto ${d.toFixed(3)} m (${p.activityLabel})`);
        if (Math.abs(floorY - prev.floorY) > 0.1 && bad.length < 5) bad.push(`t=${t.toFixed(2)} altura pulou`);
        if (level !== prev.level && !st && !prev.stair && bad.length < 5) bad.push(`t=${t.toFixed(2)} trocou de andar fora da escada`);
      }
      if (!st && !navs[level].isWalkable(p.x, p.z) && p.anim !== 'sit' && !sim.debugOccupancy().at[CEO_ID] && bad.length < 5) {
        bad.push(`t=${t.toFixed(2)} dentro de parede/móvel no andar ${level} (${p.x.toFixed(2)}, ${p.z.toFixed(2)})`);
      }
      if (!st && Math.abs(floorY - elev[level]) > 1e-6 && bad.length < 5) bad.push(`t=${t.toFixed(2)} altura fora do andar`);
      prev = { x: p.x, z: p.z, level, floorY, stair: st };
    };
    let arrived = 0;
    let retargeted = 0;
    for (let k = 0; k < 14; k++) {
      // Destino: assento (senta) ou ponto solto numa sala de qualquer andar.
      const useSeat = rng() < 0.4;
      const seat = useSeat ? seats[Math.floor(rng() * seats.length)] : null;
      const room = rooms[Math.floor(rng() * rooms.length)];
      const level = seat ? (seat.level ?? 0) : (room.level ?? 0);
      const [x, z] = seat ? [seat.x, seat.z] : navs[level].nearestWalkable([room.rect.x + rng() * room.rect.w, room.rect.z + rng() * room.rect.d]);
      expect(sim.commandMove(CEO_ID, x, z, x, z, level), `${k}`).toBe(true);
      // Metade das vezes troca de destino no meio do caminho: em cima da escada quando o destino
      // é de outro andar (o lance termina e o caminho novo sai do patamar).
      if (rng() < 0.5) {
        const other = level !== (sim.getPose(CEO_ID)!.level ?? 0);
        const limit = other ? 90 : 3 + rng() * 10;
        for (let i = 0; i < limit / DT; i++) {
          tick();
          if (other && sim.debugStairs()[CEO_ID] && rng() < 0.05) break;
        }
        if (sim.debugStairs()[CEO_ID]) retargeted++;
        continue;
      }
      let done = false;
      for (let i = 0; i < 150 / DT && !done; i++) {
        tick();
        const p = sim.getPose(CEO_ID)!;
        if ((p.level ?? 0) !== level || sim.debugStairs()[CEO_ID]) continue;
        const at = sim.debugOccupancy().at[CEO_ID];
        const sat = at ? spotById.get(at) : undefined;
        // Clique perto de um assento livre = sentar nele (como no engine).
        done = seat
          ? at === seat.id && p.y > 0
          : (p.activityLabel === 'Explorando o escritório' && Math.hypot(p.x - x, p.z - z) < 0.6) || (!!sat && p.y > 0 && Math.hypot(sat.x - x, sat.z - z) < 0.8);
      }
      expect(done, `destino ${k} (${seat ? seat.id : room.id}, andar ${level})`).toBe(true);
      arrived++;
    }
    expect(bad).toEqual([]);
    expect(arrived).toBeGreaterThan(4);
    expect(retargeted).toBeGreaterThan(0);
  });

  it('determinismo: mesma composição e seed reproduzem poses, andares e alturas após 12 min', () => {
    const c = COMPOSITIONS[1];
    const snap = () => {
      const { sim } = makeBuilding(c);
      const steps = Math.round(720 / DT);
      const feed: string[] = [];
      for (let i = 0; i < steps; i++) {
        sim.update(DT, (i + 1) * DT * 1000);
        for (const e of sim.drainEvents()) if (e.type === 'feed') feed.push(e.text);
      }
      const poses = sim.poses().map((p) => [p.id, p.x.toFixed(6), p.z.toFixed(6), p.level, (p.floorY ?? 0).toFixed(6), p.anim, p.activityLabel].join('|'));
      return { poses, feed, occ: sim.debugOccupancy(), stairs: sim.debugStairs() };
    };
    const a = snap();
    const b = snap();
    expect(b.poses).toEqual(a.poses);
    expect(b.feed).toEqual(a.feed);
    expect(b.occ).toEqual(a.occ);
    expect(b.stairs).toEqual(a.stairs);
  });
});
