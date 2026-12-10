import { describe, expect, it } from 'vitest';
import { FURNITURE_SIZES, blockingFootprint } from './furniture-sizes';
import { BAND_D, CORRIDOR_D, ENTRY_W, T_EXT, T_INT, WALL_EXT_H, WALL_INT_H, WINDOW_W, buildFloorPlan } from './layout';
import { NavGrid } from './nav';
import { CEO_ID } from './types';
import type { FloorPlan, FurnitureSpec, OfficeAgent, OfficeInput, OfficeSector, Rect, Vec2, WallSpec } from './types';

// ─── Entradas sintéticas ─────────────────────────────────────────────────────

function agent(id: string, name: string, sectorId: string | null, extra: Partial<OfficeAgent> = {}): OfficeAgent {
  return { id, name, role: 'Colaborador', sectorId, status: 'online', isSupervisor: false, ...extra };
}

function team(prefix: string, sectorId: string, n: number): OfficeAgent[] {
  return Array.from({ length: n }, (_, i) => agent(`${prefix}-${i}`, `${prefix.toUpperCase()} ${String.fromCharCode(65 + i)}`, sectorId));
}

const SECTORS: OfficeSector[] = [
  { id: 's-gestao', name: 'Gestão', color: '#C6A45A', sortOrder: 0 },
  { id: 's-tec', name: 'Tecnologia · Operações', color: '#4A90D9', sortOrder: 1 },
  { id: 's-suporte', name: 'Suporte', color: '#E07A5F', sortOrder: 5 },
  { id: 's-receita', name: 'Receita · Crescimento', color: '#F2C14E', sortOrder: 2 },
  { id: 's-cliente', name: 'Cliente · Atendimento', color: '#81B29A', sortOrder: 3 },
  { id: 's-gov', name: 'Governança', color: '#6D597A', sortOrder: 4 },
  { id: 's-mkt', name: 'Conteúdo MKT', color: 'e56b6f', sortOrder: 6 },
];

function realisticInput(): OfficeInput {
  return {
    companyName: 'Thribus Tech',
    ceoName: 'Charles',
    sectors: SECTORS,
    agents: [
      agent('a-buk', 'Bukowiski', 's-gestao', { isSupervisor: true, role: 'Gestão · COO' }),
      ...team('tec', 's-tec', 6),
      ...team('sup', 's-suporte', 1),
      ...team('rec', 's-receita', 4),
      ...team('cli', 's-cliente', 4),
      ...team('gov', 's-gov', 1),
      ...team('mkt', 's-mkt', 2),
    ],
  };
}

function bigInput(): OfficeInput {
  const sectors: OfficeSector[] = Array.from({ length: 12 }, (_, i) => ({
    id: `sec-${i}`,
    name: `Setor ${String(i + 1).padStart(2, '0')}`,
    color: i % 3 === 0 ? '#6B8F5E' : i % 3 === 1 ? '#4A90D9' : '#E07A5F',
    sortOrder: 11 - i,
  }));
  const agents = sectors.flatMap((s, i) => team(`t${i}`, s.id, 3));
  agents[0].isSupervisor = true;
  return { companyName: 'Empresa Grande', ceoName: 'Diretora', sectors, agents };
}

/** Supervisor com colegas de setor, humano explícito, agentes sem setor e com setor inexistente. */
function edgeInput(): OfficeInput {
  return {
    companyName: 'Borda',
    sectors: [
      { id: 'g', name: 'Gestão', color: 'nope', sortOrder: 0 },
      { id: 'x', name: 'Operações', color: '#123456', sortOrder: 1 },
    ],
    agents: [
      agent('human-1', 'Fundadora', null, { human: true }),
      agent('sup-1', 'Zeta', 'g', { isSupervisor: true }),
      agent('sup-2', 'Alfa', 'x', { isSupervisor: true }),
      ...team('g', 'g', 3),
      agent('lone', 'Sozinho', null),
      agent('ghost', 'Fantasma', 'nao-existe'),
      agent('op-1', 'Operador', 'x'),
      agent('op-1', 'Duplicado', 'x'),
    ],
  };
}

// ─── Geometria auxiliar ──────────────────────────────────────────────────────

const EPS = 1e-6;

function inRect(r: Rect, x: number, z: number, eps = EPS): boolean {
  return x >= r.x - eps && x <= r.x + r.w + eps && z >= r.z - eps && z <= r.z + r.d + eps;
}

function containsRect(outer: Rect, inner: Rect, eps = EPS): boolean {
  return inRect(outer, inner.x, inner.z, eps) && inRect(outer, inner.x + inner.w, inner.z + inner.d, eps);
}

interface Box {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

function overlapArea(a: Box, b: Box): number {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const d = Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0);
  return w > 0 && d > 0 ? w * d : 0;
}

function rectBox(r: Rect): Box {
  return { x0: r.x, x1: r.x + r.w, z0: r.z, z1: r.z + r.d };
}

function wallBox(w: WallSpec): Box {
  const h = w.thickness / 2;
  return {
    x0: Math.min(w.a[0], w.b[0]) - (w.a[0] === w.b[0] ? h : 0),
    x1: Math.max(w.a[0], w.b[0]) + (w.a[0] === w.b[0] ? h : 0),
    z0: Math.min(w.a[1], w.b[1]) - (w.a[1] === w.b[1] ? h : 0),
    z1: Math.max(w.a[1], w.b[1]) + (w.a[1] === w.b[1] ? h : 0),
  };
}

function wallLen(w: WallSpec): number {
  return Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
}

/** AABB (conservadora) da pegada rotacionada. */
function footprintBox(f: FurnitureSpec, pad = 0): Box | null {
  if (!f.footprint) return null;
  const c = Math.abs(Math.cos(f.rot));
  const s = Math.abs(Math.sin(f.rot));
  const hw = f.footprint.w / 2 + pad;
  const hd = f.footprint.d / 2 + pad;
  const ex = c * hw + s * hd;
  const ez = s * hw + c * hd;
  return { x0: f.x - ex, x1: f.x + ex, z0: f.z - ez, z1: f.z + ez };
}

function insideFootprint(f: FurnitureSpec, x: number, z: number): boolean {
  if (!f.footprint) return false;
  const dx = x - f.x;
  const dz = z - f.z;
  const lx = Math.cos(f.rot) * dx - Math.sin(f.rot) * dz;
  const lz = Math.sin(f.rot) * dx + Math.cos(f.rot) * dz;
  return Math.abs(lx) < f.footprint.w / 2 && Math.abs(lz) < f.footprint.d / 2;
}

/** Sobreposição exata de duas pegadas rotacionadas (eixos separadores), com tolerância. */
function footprintsOverlap(a: FurnitureSpec, b: FurnitureSpec, tol = 1e-3): boolean {
  const corners = (f: FurnitureSpec): Vec2[] => {
    const hw = f.footprint!.w / 2;
    const hd = f.footprint!.d / 2;
    const c = Math.cos(f.rot);
    const s = Math.sin(f.rot);
    // Local → mundo (rotação Y do three): x = c * lx + s * lz, z = -s * lx + c * lz.
    return ([[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]] as Vec2[]).map(([lx, lz]) => [f.x + c * lx + s * lz, f.z - s * lx + c * lz]);
  };
  const ca = corners(a);
  const cb = corners(b);
  const axes: Vec2[] = [a, b].flatMap((f) => [
    [Math.cos(f.rot), -Math.sin(f.rot)] as Vec2,
    [Math.sin(f.rot), Math.cos(f.rot)] as Vec2,
  ]);
  for (const [ax, az] of axes) {
    const pa = ca.map(([x, z]) => x * ax + z * az);
    const pb = cb.map(([x, z]) => x * ax + z * az);
    if (Math.min(...pa) >= Math.max(...pb) - tol || Math.min(...pb) >= Math.max(...pa) - tol) return false;
  }
  return true;
}

function isRightAngle(rot: number): boolean {
  const q = rot / (Math.PI / 2);
  return Math.abs(q - Math.round(q)) < 1e-9;
}

// ─── Validação completa ──────────────────────────────────────────────────────

const DESK_KINDS = new Set(['desk', 'cooDesk', 'ceoDesk']);
const ROOMS_WITH_DOOR = new Set(['sector', 'ceo', 'coo', 'meeting', 'bathroom', 'reception']);

function validatePlan(plan: FloorPlan, input: OfficeInput): void {
  const { bounds, site } = plan;
  const roomById = new Map(plan.rooms.map((r) => [r.id, r]));
  const spotById = new Map(plan.spots.map((s) => [s.id, s]));

  // Ids únicos.
  for (const list of [plan.rooms, plan.walls, plan.furniture, plan.spots] as Array<Array<{ id: string }>>) {
    expect(new Set(list.map((o) => o.id)).size).toBe(list.length);
  }

  // Prédio centrado, terreno contém tudo.
  expect(bounds.x).toBeCloseTo(-bounds.w / 2, 6);
  expect(bounds.z).toBeCloseTo(-bounds.d / 2, 6);
  expect(bounds.d).toBeCloseTo(BAND_D * 2 + CORRIDOR_D, 6);
  expect(containsRect(site, bounds)).toBe(true);
  expect(inRect(site, plan.entrance[0], plan.entrance[1])).toBe(true);

  // Salas internas: dentro do prédio e sem sobreposição; terraço fora do prédio, dentro do terreno.
  const inner = plan.rooms.filter((r) => !r.outdoor);
  for (const r of inner) expect(containsRect(bounds, r.rect), r.id).toBe(true);
  for (let i = 0; i < inner.length; i++) {
    for (let j = i + 1; j < inner.length; j++) {
      expect(overlapArea(rectBox(inner[i].rect), rectBox(inner[j].rect)), `${inner[i].id} x ${inner[j].id}`).toBeLessThan(EPS);
    }
  }
  const terrace = plan.rooms.find((r) => r.kind === 'terrace');
  expect(terrace?.outdoor).toBe(true);
  expect(terrace?.floor).toBe('deck');
  expect(containsRect(site, terrace!.rect)).toBe(true);
  expect(overlapArea(rectBox(terrace!.rect), rectBox(bounds))).toBeLessThan(EPS);
  const innerArea = inner.reduce((s, r) => s + r.rect.w * r.rect.d, 0);
  expect(innerArea).toBeCloseTo(bounds.w * bounds.d, 4);

  // Paredes: alinhadas, aberturas dentro do comprimento, sem sobreposição.
  const center: Vec2 = [bounds.x + bounds.w / 2, bounds.z + bounds.d / 2];
  for (const w of plan.walls) {
    const alongX = w.a[1] === w.b[1];
    const alongZ = w.a[0] === w.b[0];
    expect(alongX !== alongZ, w.id).toBe(true);
    const len = wallLen(w);
    expect(len, w.id).toBeGreaterThan(0.1);
    let last = -Infinity;
    for (const o of w.openings) {
      expect(o.t0, w.id).toBeGreaterThanOrEqual(0);
      expect(o.t1, w.id).toBeLessThanOrEqual(len + EPS);
      expect(o.t1, w.id).toBeGreaterThan(o.t0);
      expect(o.t0, `${w.id} aberturas sobrepostas`).toBeGreaterThanOrEqual(last - EPS);
      last = o.t1;
      if (o.kind === 'window') {
        expect(o.t1 - o.t0).toBeCloseTo(WINDOW_W, 6);
        expect(o.sill).toBeDefined();
        expect(o.top).toBeDefined();
        expect(w.exterior).toBe(true);
      }
    }
    if (w.exterior) {
      expect(w.thickness).toBe(T_EXT);
      expect(w.height).toBe(WALL_EXT_H);
      const mid: Vec2 = [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2];
      expect(w.normal[0] * (mid[0] - center[0]) + w.normal[1] * (mid[1] - center[1]), w.id).toBeGreaterThan(0);
    } else {
      expect(w.thickness).toBe(T_INT);
      expect(w.height).toBe(WALL_INT_H);
      expect(w.normal).toEqual(alongX ? [0, 1] : [1, 0]);
      expect(containsRect(bounds, { x: wallBox(w).x0, z: wallBox(w).z0, w: wallBox(w).x1 - wallBox(w).x0, d: wallBox(w).z1 - wallBox(w).z0 })).toBe(true);
    }
  }
  for (let i = 0; i < plan.walls.length; i++) {
    for (let j = i + 1; j < plan.walls.length; j++) {
      const a = plan.walls[i];
      const b = plan.walls[j];
      const area = overlapArea(wallBox(a), wallBox(b));
      // Só as quinas externas (T_EXT x T_EXT) podem se sobrepor.
      const max = a.exterior && b.exterior ? T_EXT * T_EXT + EPS : EPS;
      expect(area, `${a.id} x ${b.id}`).toBeLessThan(max);
    }
  }
  const extWalls = plan.walls.filter((w) => w.exterior);
  expect(extWalls).toHaveLength(4);

  // Toda sala com porta na parede do corredor; diretoria/reunião com vidro.
  const corrWalls = plan.walls.filter((w) => w.id.startsWith('corr-'));
  for (const r of plan.rooms.filter((rm) => ROOMS_WITH_DOOR.has(rm.kind))) {
    const corrZ = r.rect.z + (r.rect.z < 0 ? r.rect.d : 0);
    const found = corrWalls.find(
      (w) =>
        Math.abs(w.a[1] - corrZ) < EPS &&
        w.openings.some((o) => o.kind === 'door' && w.a[0] + o.t0 >= r.rect.x - EPS && w.a[0] + o.t1 <= r.rect.x + r.rect.w + EPS),
    );
    expect(found, `porta de ${r.id}`).toBeDefined();
    const door = found!.openings.find((o) => o.kind === 'door' && w0(found!) + o.t0 >= r.rect.x - EPS && w0(found!) + o.t1 <= r.rect.x + r.rect.w + EPS)!;
    expect(door.t1 - door.t0).toBeCloseTo(1.0, 6);
    expect(Boolean(found!.glass), `vidro em ${r.id}`).toBe(r.kind === 'ceo' || r.kind === 'coo' || r.kind === 'meeting');
  }
  const reception = plan.rooms.find((r) => r.kind === 'reception')!;
  const extS = extWalls.find((w) => w.normal[1] > 0)!;
  const entry = extS.openings.find((o) => o.kind === 'door')!;
  expect(entry.t1 - entry.t0).toBeCloseTo(ENTRY_W, 6);
  expect(extS.a[0] + entry.t0).toBeGreaterThanOrEqual(reception.rect.x);
  expect(extS.a[0] + entry.t1).toBeLessThanOrEqual(reception.rect.x + reception.rect.w);
  const extE = extWalls.find((w) => w.normal[0] > 0)!;
  expect(extE.openings.filter((o) => o.kind === 'open')).toHaveLength(1);
  expect(extE.openings.filter((o) => o.kind === 'glass').length).toBeGreaterThanOrEqual(2);

  // Janela nenhuma atrás da parede-logo.
  const logo = plan.furniture.find((f) => f.type === 'logoWall')!;
  const extW = extWalls.find((w) => w.normal[0] < 0)!;
  const logoBox = { z0: logo.z - FURNITURE_SIZES.logoWall.w / 2, z1: logo.z + FURNITURE_SIZES.logoWall.w / 2 };
  for (const o of extW.openings) {
    const z0 = extW.a[1] + o.t0;
    const z1 = extW.a[1] + o.t1;
    expect(z1 <= logoBox.z0 || z0 >= logoBox.z1, 'janela atrás da logo').toBe(true);
  }

  // Móveis.
  const blocking = plan.furniture.filter((f) => f.footprint);
  for (const f of plan.furniture) {
    expect(inRect(site, f.x, f.z), f.id).toBe(true);
    expect(f.footprint).toEqual(blockingFootprint(f.type, f.size));
    const room = roomById.get(f.roomId);
    if (f.roomId === 'site') expect(room).toBeUndefined();
    else expect(room, f.id).toBeDefined();
    if (room && f.type !== 'nameplate') expect(inRect(room.rect, f.x, f.z), f.id).toBe(true);
    // Dentro do prédio/terraço tudo é ortogonal; no jardim árvores, arbustos e pedras giram livres.
    if (f.footprint && f.roomId !== 'site') expect(isRightAngle(f.rot), f.id).toBe(true);
  }
  for (let i = 0; i < blocking.length; i++) {
    for (let j = i + 1; j < blocking.length; j++) {
      expect(footprintsOverlap(blocking[i], blocking[j]), `${blocking[i].id} x ${blocking[j].id}`).toBe(false);
    }
    for (const w of plan.walls) {
      expect(overlapArea(footprintBox(blocking[i])!, wallBox(w)), `${blocking[i].id} na parede ${w.id}`).toBeLessThan(1e-4);
    }
  }
  // Vãos de porta/aberto livres dos dois lados.
  for (const w of plan.walls) {
    const alongX = w.a[1] === w.b[1];
    for (const o of w.openings) {
      if (o.kind !== 'door' && o.kind !== 'open') continue;
      const gap: Box = alongX
        ? { x0: w.a[0] + o.t0, x1: w.a[0] + o.t1, z0: w.a[1] - 0.7, z1: w.a[1] + 0.7 }
        : { x0: w.a[0] - 0.7, x1: w.a[0] + 0.7, z0: w.a[1] + o.t0, z1: w.a[1] + o.t1 };
      for (const f of blocking) expect(overlapArea(gap, footprintBox(f, 0.1)!), `${f.id} trava ${w.id}`).toBeLessThan(EPS);
    }
  }

  // Spots.
  for (const s of plan.spots) {
    const room = roomById.get(s.roomId);
    expect(room, s.id).toBeDefined();
    expect(inRect(room!.rect, s.x, s.z), `${s.id} fora da sala`).toBe(true);
    if (s.pose === 'sit') expect(s.seatY, s.id).toBeGreaterThan(0);
    expect(s.approach, s.id).toBeDefined();
    const [ax, az] = s.approach!;
    expect(inRect(site, ax, az), `${s.id} approach fora do terreno`).toBe(true);
    expect(inRect(room!.rect, ax, az), `${s.id} approach fora da sala`).toBe(true);
    for (const f of blocking) expect(insideFootprint(f, ax, az), `${s.id} approach dentro de ${f.id}`).toBe(false);
    if (s.pose === 'sit') expect(Math.hypot(ax - s.x, az - s.z), `${s.id} approach longe`).toBeLessThan(1.6);
  }
  const groups = new Map<string, number>();
  for (const s of plan.spots.filter((sp) => sp.kind === 'standTalk')) groups.set(s.group!, (groups.get(s.group!) ?? 0) + 1);
  for (const [g, n] of groups) {
    expect(n, g).toBe(2);
    const [p, q] = plan.spots.filter((s) => s.group === g);
    expect(Math.hypot(p.x - q.x, p.z - q.z)).toBeCloseTo(1.0, 6);
    // Olham um para o outro.
    expect(Math.sin(p.rot) * (q.x - p.x) + Math.cos(p.rot) * (q.z - p.z)).toBeCloseTo(1.0, 6);
    expect(Math.sin(q.rot) * (p.x - q.x) + Math.cos(q.rot) * (p.z - q.z)).toBeCloseTo(1.0, 6);
  }

  // Mesas: todo colaborador (e o CEO) tem a sua.
  const supSector = input.agents.find((a) => a.isSupervisor && !a.human)?.sectorId ?? null;
  for (const a of input.agents) {
    const spotId = plan.deskByAgent[a.id];
    expect(spotId, `mesa de ${a.id}`).toBeDefined();
    const spot = spotById.get(spotId)!;
    expect(DESK_KINDS.has(spot.kind), spot.id).toBe(true);
    const human = a.human === true || a.id === CEO_ID;
    if (human) {
      expect(spot.kind).toBe('ceoDesk');
      expect(spot.agentId).toBe(CEO_ID);
    } else {
      expect(spot.agentId).toBe(a.id);
      if (a.isSupervisor) {
        expect(spot.kind).toBe('cooDesk');
        expect(roomById.get(spot.roomId)!.kind).toBe('coo');
      } else if (a.sectorId && a.sectorId === supSector) {
        expect(roomById.get(spot.roomId)!.kind).toBe('coo');
      } else if (a.sectorId && plan.roomBySector[a.sectorId]) {
        expect(spot.roomId).toBe(plan.roomBySector[a.sectorId]);
      }
    }
  }
  if (input.ceoName) {
    const s = spotById.get(plan.deskByAgent[CEO_ID]);
    expect(s?.kind).toBe('ceoDesk');
    expect(plan.rooms.some((r) => r.kind === 'ceo')).toBe(true);
  }
  for (const roomId of Object.values(plan.roomBySector)) expect(roomById.has(roomId)).toBe(true);
  const ownedDesks = plan.spots.filter((s) => DESK_KINDS.has(s.kind) && s.agentId);
  expect(new Set(ownedDesks.map((s) => s.agentId)).size).toBe(ownedDesks.length);

  // Furniture "desk"/"ceoDesk" carrega o dono para o monitor.
  for (const a of input.agents.filter((ag) => !ag.human && ag.id !== CEO_ID)) {
    expect(plan.furniture.some((f) => (f.type === 'desk' || f.type === 'ceoDesk') && f.agentId === a.id), `monitor de ${a.id}`).toBe(true);
  }
}

function w0(w: WallSpec): number {
  return w.a[0];
}

/** Navegação real (nav.ts): entrada andável e todo approach alcançável a partir dela. */
function validateNav(plan: FloorPlan): void {
  const nav = NavGrid.fromPlan(plan);
  expect(nav.isWalkable(plan.entrance[0], plan.entrance[1])).toBe(true);
  for (const s of plan.spots) {
    const [ax, az] = s.approach!;
    expect(nav.isWalkable(ax, az), `${s.id} approach não andável`).toBe(true);
    const path = nav.findPath(plan.entrance, [ax, az]);
    expect(path, `${s.id} inalcançável`).not.toBeNull();
    const end = path![path!.length - 1];
    expect(Math.hypot(end[0] - ax, end[1] - az), s.id).toBeLessThan(0.05);
  }
}

// ─── Testes ──────────────────────────────────────────────────────────────────

describe('buildFloorPlan', () => {
  it('entrada realista: planta válida, todo colaborador com mesa', () => {
    const input = realisticInput();
    const plan = buildFloorPlan(input);
    validatePlan(plan, input);

    const kinds = plan.rooms.map((r) => r.kind);
    for (const k of ['ceo', 'coo', 'reception', 'meeting', 'bathroom', 'lounge', 'corridor', 'terrace'] as const) {
      expect(kinds.filter((x) => x === k), k).toHaveLength(1);
    }
    // Setor dos supervisores não ganha sala; os outros 6 ganham.
    const sectorRooms = plan.rooms.filter((r) => r.kind === 'sector');
    expect(sectorRooms.map((r) => r.sectorId).sort()).toEqual(['s-cliente', 's-gov', 's-mkt', 's-receita', 's-suporte', 's-tec']);
    expect(plan.roomBySector['s-gestao']).toBe('coo');
    expect(plan.deskByAgent[CEO_ID]).toBeDefined();
    for (const r of sectorRooms) expect(r.label).toBe(SECTORS.find((s) => s.id === r.sectorId)!.name);
    expect(sectorRooms.find((r) => r.sectorId === 's-mkt')!.accent).toBe('#e56b6f');

    // Faixas iguais e lounge a leste com profundidade total.
    const lounge = plan.rooms.find((r) => r.kind === 'lounge')!;
    expect(lounge.rect.d).toBeCloseTo(plan.bounds.d, 6);
    expect(lounge.rect.x + lounge.rect.w).toBeCloseTo(plan.bounds.x + plan.bounds.w, 6);
    const band = (north: boolean) =>
      plan.rooms
        .filter((r) => !r.outdoor && r.kind !== 'lounge' && r.kind !== 'corridor' && (r.rect.z < 0) === north)
        .reduce((s, r) => s + r.rect.w, 0);
    expect(band(true)).toBeCloseTo(band(false), 6);
    expect(band(true)).toBeCloseTo(lounge.rect.x - plan.bounds.x, 6);

    // Mobiliário principal.
    const count = (t: string) => plan.furniture.filter((f) => f.type === t).length;
    expect(count('logoWall')).toBe(1);
    expect(count('receptionDesk')).toBe(1);
    // Sala de reunião geral + reunião privativa da Diretoria.
    expect(count('tvScreen')).toBe(2);
    expect(count('whiteboard')).toBe(1);
    expect(count('toiletStall')).toBe(2);
    expect(count('pergola')).toBe(1);
    expect(count('tree')).toBeGreaterThan(8);
    expect(plan.furniture.some((f) => f.type === 'rug' && f.label === 'logo')).toBe(true);
    expect(plan.furniture.find((f) => f.type === 'nameplate' && f.roomId === 'ceo')?.label).toBe('Charles · CEO');

    const spotCount = (k: string) => plan.spots.filter((s) => s.kind === k).length;
    expect(spotCount('desk')).toBe(18);
    expect(spotCount('cooDesk')).toBe(1);
    expect(spotCount('ceoDesk')).toBe(1);
    expect(spotCount('meeting')).toBe(10);
    expect(spotCount('meetingHost')).toBe(1);
    expect(spotCount('coffee')).toBe(2);
    expect(spotCount('toilet')).toBe(2);
    expect(spotCount('sink')).toBe(2);
    expect(spotCount('sofa')).toBe(6);
    expect(spotCount('beanbag')).toBe(2);
    expect(spotCount('standTalk')).toBeGreaterThanOrEqual(6);
    for (const k of ['fridge', 'water', 'counter', 'armchair', 'window', 'outdoorSeat', 'whiteboard', 'printer', 'reception', 'visitor']) {
      expect(spotCount(k), k).toBeGreaterThan(0);
    }
    // Banquetas: assento alto.
    expect(plan.spots.find((s) => s.kind === 'counter' && s.group === 'counter')?.seatY).toBe(FURNITURE_SIZES.barStool.seat);
    // Toilet fica dentro da cabine (bloqueada) e entra pela porta.
    const stall = plan.furniture.filter((f) => f.type === 'toiletStall');
    for (const s of plan.spots.filter((sp) => sp.kind === 'toilet')) {
      expect(stall.some((f) => insideFootprint(f, s.x, s.z))).toBe(true);
    }
  });

  it('caminhos: entrada e todos os approaches alcançáveis na grade de navegação', () => {
    for (const input of [realisticInput(), edgeInput(), bigInput()]) validateNav(buildFloorPlan(input));
  });

  it('é determinística', () => {
    const a = JSON.stringify(buildFloorPlan(realisticInput()));
    const b = JSON.stringify(buildFloorPlan(JSON.parse(JSON.stringify(realisticInput())) as OfficeInput));
    expect(a).toBe(b);
    expect(JSON.stringify(buildFloorPlan(bigInput()))).toBe(JSON.stringify(buildFloorPlan(bigInput())));
  });

  it('entrada vazia gera planta válida', () => {
    const empty: OfficeInput = { companyName: 'Vazia', agents: [], sectors: [] };
    const plan = buildFloorPlan(empty);
    validatePlan(plan, empty);
    validateNav(plan);
    expect(plan.rooms.some((r) => r.kind === 'ceo' || r.kind === 'coo')).toBe(false);
    expect(Object.keys(plan.deskByAgent)).toHaveLength(0);

    const onlyCeo: OfficeInput = { companyName: 'Só CEO', agents: [], sectors: SECTORS, ceoName: 'Charles' };
    const p2 = buildFloorPlan(onlyCeo);
    validatePlan(p2, onlyCeo);
    validateNav(p2);
    expect(p2.deskByAgent[CEO_ID]).toBeDefined();
    expect(Object.keys(p2.roomBySector)).toHaveLength(0);
  });

  it('12 setores com 3 colaboradores cada', () => {
    const input = bigInput();
    const plan = buildFloorPlan(input);
    validatePlan(plan, input);
    // A sobra de largura vira "Espaço colaborativo" em vez de inflar setor.
    expect(plan.rooms.filter((r) => r.kind === 'sector' && r.id !== 'team-open')).toHaveLength(11);
    expect(Object.keys(plan.deskByAgent)).toHaveLength(36 + 1);
  });

  it('casos de borda: humano explícito, supervisores em setores diferentes, sem setor e duplicados', () => {
    const input = edgeInput();
    const plan = buildFloorPlan(input);
    const deduped = { ...input, agents: input.agents.filter((a, i, all) => all.findIndex((b) => b.id === a.id) === i) };
    validatePlan(plan, deduped);
    // Sem ceoName mas com humano: sala do CEO existe e o humano usa a mesa executiva.
    expect(plan.spots.find((s) => s.id === plan.deskByAgent['human-1'])?.kind).toBe('ceoDesk');
    expect(plan.deskByAgent[CEO_ID]).toBe(plan.deskByAgent['human-1']);
    // Os dois supervisores na sala do COO, os 3 de Gestão também.
    const coo = plan.rooms.find((r) => r.kind === 'coo')!;
    for (const id of ['sup-1', 'sup-2', 'g-0', 'g-1', 'g-2']) expect(plan.spots.find((s) => s.id === plan.deskByAgent[id])?.roomId).toBe(coo.id);
    expect(plan.spots.filter((s) => s.kind === 'cooDesk')).toHaveLength(2);
    expect(plan.spots.filter((s) => s.kind === 'visitor' && s.roomId === coo.id && s.pose === 'sit')).toHaveLength(4);
    expect(coo.accent).toBe('#C6A45A');
    // Sem setor e setor inexistente → Equipe geral.
    const general = plan.rooms.find((r) => r.label === 'Equipe geral')!;
    for (const id of ['lone', 'ghost']) expect(plan.spots.find((s) => s.id === plan.deskByAgent[id])?.roomId).toBe(general.id);
    expect(plan.roomBySector.g).toBe('coo');
    expect(plan.roomBySector.x).toBe(plan.spots.find((s) => s.id === plan.deskByAgent['op-1'])?.roomId);
    expect(plan.deskByAgent['nao-existe']).toBeUndefined();
  });
});
