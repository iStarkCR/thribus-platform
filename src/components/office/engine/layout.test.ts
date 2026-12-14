import { describe, expect, it } from 'vitest';
import { EXEC_SETUP_VARIANT, FURNITURE_SIZES, LEVEL_H, blockingFootprint, isVideoWall, tvMount } from './furniture-sizes';
import {
  AUDITORIUM_W,
  BAND_D,
  CEO_ROOM_W,
  CEO_SUITE_FINISH,
  DEPARTMENT_MIN_SEATS,
  CORRIDOR_D,
  DECK_GATE,
  ENTRY_W,
  EXEC_LEATHER_BLACK,
  EXEC_LEATHER_BROWN,
  GAME_W,
  HELIPAD_PAD,
  HELIPAD_W,
  LOUNGE_W,
  MEETING_MAX_SEATS,
  MEETING_MIN_SEATS,
  MEETING_SEAT_PITCH,
  MEETING_TV_BOTTOM,
  MEETING_TV_H,
  MEETING_TV_MARGIN,
  MEETING_W,
  NOC_W,
  STAIR_LANDING,
  STAIR_U0,
  STUDIO_W,
  T_EXT,
  T_INT,
  WALL_EXT_H,
  WALL_INT_H,
  WINDOW_W,
  buildFloorPlan,
  itemLevel,
  nocDesksWidth,
  sectorRoomWidth,
  levelElevation,
  levelOf,
  meetingRoomWidth,
  planLevels,
  stairRoute,
} from './layout';
import { NavGrid } from './nav';
import { CEO_ID, HELIPAD_ROOM, MEETING_HEAD_GROUP } from './types';
import type { FloorPlan, FurnitureSpec, OfficeAgent, OfficeInput, OfficeSector, Rect, RoomKind, RoomSpec, Spot, SpotKind, StairLink, Vec2, WallSpec } from './types';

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

function onePersonInput(): OfficeInput {
  return { companyName: 'Um', ceoName: 'Ana', sectors: [{ id: 's1', name: 'Vendas', color: '#123456', sortOrder: 0 }], agents: [agent('p1', 'Paulo', 's1')] };
}

function noCeoInput(): OfficeInput {
  const q = Array.from({ length: 3 }, (_, i): OfficeSector => ({ id: `q${i}`, name: `Setor ${i}`, color: '#336699', sortOrder: i }));
  return { companyName: 'Q', sectors: q, agents: q.map((s, i) => agent(`m${i}`, `M ${i}`, s.id)) };
}

/** Composições de equipe usadas nos testes de andares (nome, entrada). */
const COMPOSITIONS: Array<[string, () => OfficeInput]> = [
  ['vazia (0 setores)', () => ({ companyName: 'Vazia', agents: [], sectors: [] })],
  ['só CEO', () => ({ companyName: 'Só CEO', agents: [], sectors: SECTORS, ceoName: 'Charles' })],
  ['uma pessoa', onePersonInput],
  ['realista', realisticInput],
  ['12 setores', bigInput],
  ['sem CEO', noCeoInput],
  ['borda', edgeInput],
];

/** Entrada sem ids repetidos (a planta ignora o segundo). */
function dedupe(input: OfficeInput): OfficeInput {
  return { ...input, agents: input.agents.filter((a, i, all) => all.findIndex((b) => b.id === a.id) === i) };
}

function isHuman(a: OfficeAgent): boolean {
  return a.human === true || a.id === CEO_ID;
}

/**
 * Mesma regra de buildFloorPlan: há CEO (ceoName ou humano), o primeiro supervisor (ordem da
 * entrada) ganha a suíte do térreo e `team` = quem divide a sala da equipe com ele.
 */
function roles(input: OfficeInput): { hasCeo: boolean; sup: OfficeAgent | undefined; team: OfficeAgent[]; staff: OfficeAgent[] } {
  const agents = dedupe(input).agents;
  const staff = agents.filter((a) => !isHuman(a));
  const sup = staff.find((a) => a.isSupervisor);
  const sectorIds = new Set(input.sectors.map((x) => x.id));
  const supSector = sup?.sectorId && sectorIds.has(sup.sectorId) ? sup.sectorId : null;
  const team = staff.filter((a) => a !== sup && (a.isSupervisor || (supSector !== null && a.sectorId === supSector)));
  return { hasCeo: Boolean(input.ceoName?.trim() || agents.find(isHuman)?.name), sup, team, staff };
}

// ─── Geometria auxiliar ──────────────────────────────────────────────────────

const EPS = 1e-6;
const lv = itemLevel;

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

/** Mundo → referencial do móvel (inversa da rotação Y do three). */
function toLocal(f: FurnitureSpec, x: number, z: number): Vec2 {
  const dx = x - f.x;
  const dz = z - f.z;
  return [Math.cos(f.rot) * dx - Math.sin(f.rot) * dz, Math.sin(f.rot) * dx + Math.cos(f.rot) * dz];
}

/** Referencial do móvel → mundo. */
function toWorld(f: FurnitureSpec, lx: number, lz: number): Vec2 {
  const c = Math.cos(f.rot);
  const s = Math.sin(f.rot);
  return [f.x + c * lx + s * lz, f.z - s * lx + c * lz];
}

function insideFootprint(f: FurnitureSpec, x: number, z: number, pad = 0): boolean {
  if (!f.footprint) return false;
  const [lx, lz] = toLocal(f, x, z);
  return Math.abs(lx) < f.footprint.w / 2 + pad && Math.abs(lz) < f.footprint.d / 2 + pad;
}

/** Sobreposição exata de duas pegadas rotacionadas (eixos separadores), com tolerância. */
function footprintsOverlap(a: FurnitureSpec, b: FurnitureSpec, tol = 1e-3): boolean {
  const corners = (f: FurnitureSpec): Vec2[] => {
    const hw = f.footprint!.w / 2;
    const hd = f.footprint!.d / 2;
    return ([[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]] as Vec2[]).map(([lx, lz]) => toWorld(f, lx, lz));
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

function room(plan: FloorPlan, id: string): RoomSpec {
  const r = plan.rooms.find((x) => x.id === id);
  expect(r, `sala ${id}`).toBeDefined();
  return r!;
}

function link(plan: FloorPlan, lower: number): StairLink {
  const s = plan.stairs?.find((l) => l.lower === lower);
  expect(s, `lance ${lower} → ${lower + 1}`).toBeDefined();
  return s!;
}

/** Ponto de partida de cada andar: entrada principal no térreo, chegada da escada nos de cima. */
function anchorOf(plan: FloorPlan, level: number): Vec2 {
  return level === 0 ? plan.entrance : plan.stairs!.find((s) => s.upper === level)!.top;
}

// ─── Validação completa ──────────────────────────────────────────────────────

const DESK_KINDS = new Set(['desk', 'cooDesk', 'ceoDesk']);
const ROOMS_WITH_DOOR = new Set(['sector', 'ceo', 'coo', 'meeting', 'bathroom', 'reception', 'noc', 'studio', 'auditorium', 'gameRoom']);
const GLASS_ROOMS = new Set(['ceo', 'coo', 'meeting', 'noc']);
/** Salas de convivência do 1º andar (kind lounge, mas com porta no corredor como as de faixa). */
const LEISURE_ROOM = /^(reading|chill)-1(-2)?$/;

function validatePlan(plan: FloorPlan, input: OfficeInput): void {
  const { bounds, site } = plan;
  const roomById = new Map(plan.rooms.map((r) => [r.id, r]));
  const spotById = new Map(plan.spots.map((s) => [s.id, s]));

  // Ids únicos (em todos os andares juntos).
  for (const list of [plan.rooms, plan.walls, plan.furniture, plan.spots, plan.stairs ?? []] as Array<Array<{ id: string }>>) {
    expect(new Set(list.map((o) => o.id)).size).toBe(list.length);
  }

  // Três andares; itens do térreo omitem `level`, os de cima o trazem.
  expect(plan.levels).toEqual([
    { index: 0, label: 'Térreo', elevation: 0, kind: 'floor' },
    { index: 1, label: '1º andar', elevation: LEVEL_H, kind: 'floor' },
    { index: 2, label: 'Laje', elevation: 2 * LEVEL_H, kind: 'roof' },
  ]);
  for (const list of [plan.rooms, plan.walls, plan.furniture, plan.spots] as Array<Array<{ id: string; level?: number }>>) {
    for (const o of list) {
      expect([0, 1, 2], o.id).toContain(lv(o));
      if (o.level !== undefined) expect(o.level, o.id).toBeGreaterThan(0);
    }
  }

  // Prédio centrado, terreno contém tudo.
  expect(bounds.x).toBeCloseTo(-bounds.w / 2, 6);
  expect(bounds.z).toBeCloseTo(-bounds.d / 2, 6);
  expect(bounds.d).toBeCloseTo(BAND_D * 2 + CORRIDOR_D, 6);
  expect(containsRect(site, bounds)).toBe(true);
  expect(inRect(site, plan.entrance[0], plan.entrance[1])).toBe(true);

  // Térreo e 1º andar: salas cobrem o prédio sem sobreposição. Laje: só o deque, sobre a coluna leste.
  for (const level of [0, 1]) {
    const inner = plan.rooms.filter((r) => !r.outdoor && lv(r) === level);
    for (const r of inner) expect(containsRect(bounds, r.rect), r.id).toBe(true);
    for (let i = 0; i < inner.length; i++) {
      for (let j = i + 1; j < inner.length; j++) {
        expect(overlapArea(rectBox(inner[i].rect), rectBox(inner[j].rect)), `${inner[i].id} x ${inner[j].id}`).toBeLessThan(EPS);
      }
    }
    const innerArea = inner.reduce((s, r) => s + r.rect.w * r.rect.d, 0);
    expect(innerArea, `área do andar ${level}`).toBeCloseTo(bounds.w * bounds.d, 4);
  }
  const roof = plan.rooms.filter((r) => lv(r) === 2);
  expect(roof.map((r) => r.id)).toEqual(['rooftop', HELIPAD_ROOM]);
  expect(roof[0]).toMatchObject({ kind: 'rooftop', outdoor: true, floor: 'deck' });
  expect(roof[0].rect).toEqual(roomById.get('lounge')!.rect);
  // Heliponto: logo a oeste do deque, com a profundidade toda do prédio, sem sobrepor o deque.
  const helipad = roof[1];
  expect(helipad).toMatchObject({ kind: 'rooftop', label: 'Heliponto', outdoor: true, floor: 'concrete' });
  expect(helipad.rect.x + helipad.rect.w).toBeCloseTo(roof[0].rect.x, 6);
  expect([helipad.rect.z, helipad.rect.w, helipad.rect.d]).toEqual([bounds.z, HELIPAD_W, bounds.d]);
  expect(containsRect(bounds, helipad.rect)).toBe(true);
  expect(overlapArea(rectBox(roof[0].rect), rectBox(helipad.rect))).toBeLessThan(EPS);
  const terrace = plan.rooms.find((r) => r.kind === 'terrace');
  expect(lv(terrace!)).toBe(0);
  expect(terrace?.outdoor).toBe(true);
  expect(terrace?.floor).toBe('deck');
  expect(containsRect(site, terrace!.rect)).toBe(true);
  expect(overlapArea(rectBox(terrace!.rect), rectBox(bounds))).toBeLessThan(EPS);

  // Paredes: alinhadas, aberturas dentro do comprimento, sem sobreposição no mesmo andar.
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
      if (lv(a) !== lv(b)) continue;
      const area = overlapArea(wallBox(a), wallBox(b));
      // Só as quinas externas (T_EXT x T_EXT) podem se sobrepor.
      const max = a.exterior && b.exterior ? T_EXT * T_EXT + EPS : EPS;
      expect(area, `${a.id} x ${b.id}`).toBeLessThan(max);
    }
  }
  for (const level of [0, 1]) expect(plan.walls.filter((w) => w.exterior && lv(w) === level), `externas do andar ${level}`).toHaveLength(4);
  expect(plan.walls.filter((w) => lv(w) === 2)).toHaveLength(0);

  // Toda sala de faixa com porta na parede do corredor do próprio andar; diretoria/reunião com vidro.
  for (const r of plan.rooms.filter((rm) => ROOMS_WITH_DOOR.has(rm.kind) || LEISURE_ROOM.test(rm.id))) {
    const corrWalls = plan.walls.filter((w) => w.id.startsWith('corr-') && lv(w) === lv(r));
    const corrZ = r.rect.z + (r.rect.z < 0 ? r.rect.d : 0);
    const inRoom = (w: WallSpec, o: { t0: number; t1: number }): boolean => w.a[0] + o.t0 >= r.rect.x - EPS && w.a[0] + o.t1 <= r.rect.x + r.rect.w + EPS;
    const found = corrWalls.find((w) => Math.abs(w.a[1] - corrZ) < EPS && w.openings.some((o) => o.kind === 'door' && inRoom(w, o)));
    expect(found, `porta de ${r.id}`).toBeDefined();
    const door = found!.openings.find((o) => o.kind === 'door' && inRoom(found!, o))!;
    expect(door.t1 - door.t0).toBeCloseTo(1.0, 6);
    expect(Boolean(found!.glass), `vidro em ${r.id}`).toBe(GLASS_ROOMS.has(r.kind));
  }
  const ext = (level: number, nx: number, nz: number): WallSpec => plan.walls.find((w) => w.exterior && lv(w) === level && w.normal[0] === nx && w.normal[1] === nz)!;
  const reception = plan.rooms.find((r) => r.kind === 'reception')!;
  const extS = ext(0, 0, 1);
  const entry = extS.openings.find((o) => o.kind === 'door')!;
  expect(entry.t1 - entry.t0).toBeCloseTo(ENTRY_W, 6);
  expect(extS.a[0] + entry.t0).toBeGreaterThanOrEqual(reception.rect.x);
  expect(extS.a[0] + entry.t1).toBeLessThanOrEqual(reception.rect.x + reception.rect.w);
  const extE = ext(0, 1, 0);
  expect(extE.openings.filter((o) => o.kind === 'open')).toHaveLength(1);
  expect(extE.openings.filter((o) => o.kind === 'glass').length).toBeGreaterThanOrEqual(2);
  // 1º andar: fachada sem porta, vidro na altura do terraço.
  for (const w of plan.walls.filter((x) => x.exterior && lv(x) === 1)) expect(w.openings.some((o) => o.kind === 'door' || o.kind === 'open'), w.id).toBe(false);
  expect(ext(1, 1, 0).openings.filter((o) => o.kind === 'glass').length).toBeGreaterThanOrEqual(1);

  // Janela nenhuma atrás da parede-logo.
  const logo = plan.furniture.find((f) => f.type === 'logoWall')!;
  const extW = ext(0, -1, 0);
  const logoBox = { z0: logo.z - FURNITURE_SIZES.logoWall.w / 2, z1: logo.z + FURNITURE_SIZES.logoWall.w / 2 };
  for (const o of extW.openings) {
    const z0 = extW.a[1] + o.t0;
    const z1 = extW.a[1] + o.t1;
    expect(z1 <= logoBox.z0 || z0 >= logoBox.z1, 'janela atrás da logo').toBe(true);
  }

  // Móveis: andar = andar da sala.
  for (const f of plan.furniture) {
    expect(inRect(site, f.x, f.z), f.id).toBe(true);
    expect(f.footprint).toEqual(blockingFootprint(f.type, f.size));
    const r = roomById.get(f.roomId);
    if (f.roomId === 'site') {
      expect(r).toBeUndefined();
      expect(lv(f), f.id).toBe(0);
    } else {
      expect(r, f.id).toBeDefined();
      expect(lv(f), `andar de ${f.id}`).toBe(lv(r!));
    }
    if (r && f.type !== 'nameplate') expect(inRect(r.rect, f.x, f.z), f.id).toBe(true);
    // Dentro do prédio/terraço tudo é ortogonal; no jardim árvores, arbustos e pedras giram livres.
    if (f.footprint && f.roomId !== 'site') expect(isRightAngle(f.rot), f.id).toBe(true);
  }
  // Laços grandes juntam as violações e conferem uma vez só (expect por par é caro).
  const problems: string[] = [];
  for (const level of [0, 1, 2]) {
    const blocking = plan.furniture.filter((f) => f.footprint && lv(f) === level);
    const boxes = blocking.map((f) => footprintBox(f)!);
    const walls = plan.walls.filter((w) => lv(w) === level);
    const wallBoxes = walls.map(wallBox);
    for (let i = 0; i < blocking.length; i++) {
      for (let j = i + 1; j < blocking.length; j++) {
        // AABBs separadas já garantem pegadas separadas; o teste exato só roda quando elas se tocam.
        if (overlapArea(boxes[i], boxes[j]) > 0 && footprintsOverlap(blocking[i], blocking[j])) problems.push(`${blocking[i].id} x ${blocking[j].id}`);
      }
      walls.forEach((w, k) => {
        if (overlapArea(boxes[i], wallBoxes[k]) >= 1e-4) problems.push(`${blocking[i].id} na parede ${w.id}`);
      });
    }
    // Vãos de porta/aberto livres dos dois lados.
    for (const w of walls) {
      const alongX = w.a[1] === w.b[1];
      for (const o of w.openings) {
        if (o.kind !== 'door' && o.kind !== 'open') continue;
        const gap: Box = alongX
          ? { x0: w.a[0] + o.t0, x1: w.a[0] + o.t1, z0: w.a[1] - 0.7, z1: w.a[1] + 0.7 }
          : { x0: w.a[0] - 0.7, x1: w.a[0] + 0.7, z0: w.a[1] + o.t0, z1: w.a[1] + o.t1 };
        for (const f of blocking) if (overlapArea(gap, footprintBox(f, 0.1)!) >= EPS) problems.push(`${f.id} trava ${w.id}`);
      }
    }
  }
  expect(problems).toEqual([]);

  // Spots: andar = andar da sala; aproximação dentro da sala e fora de móveis do mesmo andar.
  const blockingByLevel = [0, 1, 2].map((level) => plan.furniture.filter((f) => f.footprint && lv(f) === level));
  for (const s of plan.spots) {
    const r = roomById.get(s.roomId);
    expect(r, s.id).toBeDefined();
    expect(lv(s), `andar de ${s.id}`).toBe(lv(r!));
    expect(r!.kind, s.id).not.toBe('stairwell');
    expect(inRect(r!.rect, s.x, s.z), `${s.id} fora da sala`).toBe(true);
    if (s.pose === 'sit') expect(s.seatY, s.id).toBeGreaterThan(0);
    expect(s.approach, s.id).toBeDefined();
    const [ax, az] = s.approach!;
    expect(inRect(site, ax, az), `${s.id} approach fora do terreno`).toBe(true);
    expect(inRect(r!.rect, ax, az), `${s.id} approach fora da sala`).toBe(true);
    const inside = blockingByLevel[lv(s)].filter((f) => insideFootprint(f, ax, az)).map((f) => f.id);
    expect(inside, `${s.id} approach dentro de móvel`).toEqual([]);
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

  // Suítes: a do primeiro supervisor no térreo ('coo', oeste da faixa norte, largura fixa) e a
  // Diretoria do CEO no 1º andar, no mesmo retângulo. A sala da equipe só existe com mais gente.
  const { hasCeo, sup, team } = roles(input);
  const suite = roomById.get('coo');
  const diretoria = roomById.get('ceo');
  expect(Boolean(suite), 'suíte do supervisor').toBe(Boolean(sup));
  expect(Boolean(diretoria), 'Diretoria do CEO').toBe(hasCeo);
  expect(plan.rooms.filter((r) => r.kind === 'ceo'), 'uma Diretoria só').toHaveLength(hasCeo ? 1 : 0);
  for (const [r, level, kind] of [
    [suite, 0, 'coo'],
    [diretoria, 1, 'ceo'],
  ] as const) {
    if (!r) continue;
    expect(r.kind).toBe(kind);
    expect(lv(r), r.id).toBe(level);
    expect(r.rect, r.id).toEqual({ x: bounds.x, z: bounds.z, w: CEO_ROOM_W, d: BAND_D });
    expect([r.floor, r.paint], r.id).toEqual(['woodDark', '#6B8F5E']);
  }
  const cooTeam = roomById.get('coo-team');
  expect(Boolean(cooTeam), 'sala da equipe do supervisor').toBe(Boolean(sup) && team.length > 0);
  if (cooTeam) {
    expect(cooTeam.kind).toBe('coo');
    expect(lv(cooTeam)).toBe(0);
    expect(cooTeam.rect.x).toBeCloseTo(bounds.x + CEO_ROOM_W, 6);
    expect(cooTeam.rect.z).toBe(bounds.z);
  }
  if (sup) expect(plan.rooms.find((r) => r.kind === 'coo' && r.id !== 'coo-team')?.id).toBe('coo');

  // Mesas: todo colaborador tem a sua no térreo; o CEO, na Diretoria do 1º andar.
  for (const a of input.agents) {
    const spotId = plan.deskByAgent[a.id];
    expect(spotId, `mesa de ${a.id}`).toBeDefined();
    const spot = spotById.get(spotId)!;
    expect(DESK_KINDS.has(spot.kind), spot.id).toBe(true);
    if (isHuman(a)) {
      expect(spot.kind).toBe('ceoDesk');
      expect(spot.agentId).toBe(CEO_ID);
      expect(spot.roomId).toBe('ceo');
      expect(lv(spot), spot.id).toBe(1);
    } else {
      expect(lv(spot), spot.id).toBe(0);
      expect(spot.agentId).toBe(a.id);
      if (a === sup) {
        expect(spot.kind).toBe('cooDesk');
        expect(spot.roomId).toBe('coo');
      } else if (team.includes(a)) {
        expect(spot.kind).toBe(a.isSupervisor ? 'cooDesk' : 'desk');
        expect(spot.roomId).toBe('coo-team');
      } else if (a.sectorId && plan.roomBySector[a.sectorId]) {
        expect(spot.roomId).toBe(plan.roomBySector[a.sectorId]);
      }
    }
  }
  if (hasCeo) expect(spotById.get(plan.deskByAgent[CEO_ID])?.kind).toBe('ceoDesk');
  if (sup?.sectorId && input.sectors.some((x) => x.id === sup.sectorId)) expect(plan.roomBySector[sup.sectorId]).toBe('coo');
  // Cabeceira da mesa privativa de cada suíte: do dono.
  for (const [roomId, owner] of [
    ['coo', sup?.id],
    ['ceo', CEO_ID],
  ] as const) {
    if (!roomById.has(roomId)) continue;
    const head = plan.spots.filter((x) => x.roomId === roomId && x.kind === 'visitor' && x.agentId);
    expect(head.map((x) => x.agentId), roomId).toEqual([owner]);
  }
  for (const roomId of Object.values(plan.roomBySector)) expect(roomById.has(roomId)).toBe(true);
  const ownedDesks = plan.spots.filter((s) => DESK_KINDS.has(s.kind) && s.agentId);
  expect(new Set(ownedDesks.map((s) => s.agentId)).size).toBe(ownedDesks.length);

  // Furniture "desk"/"ceoDesk" carrega o dono para o monitor.
  for (const a of input.agents.filter((ag) => !ag.human && ag.id !== CEO_ID)) {
    expect(plan.furniture.some((f) => (f.type === 'desk' || f.type === 'ceoDesk') && f.agentId === a.id), `monitor de ${a.id}`).toBe(true);
  }
}

/**
 * Navegação real (nav.ts), andar por andar: a âncora (entrada no térreo, chegada da escada nos de
 * cima) alcança todo approach do andar e as pontas dos lances que saem/chegam nele.
 */
function validateNav(plan: FloorPlan): void {
  const grids = NavGrid.forLevels(plan);
  expect(grids).toHaveLength(3);
  grids.forEach((nav, level) => {
    const anchor = anchorOf(plan, level);
    expect(nav.isWalkable(anchor[0], anchor[1]), `âncora do andar ${level}`).toBe(true);
    const targets: Array<[string, Vec2]> = plan.spots.filter((s) => lv(s) === level).map((s) => [s.id, s.approach!]);
    for (const l of plan.stairs!) {
      if (l.lower === level) targets.push([`${l.id} bottom`, l.bottom]);
      if (l.upper === level) targets.push([`${l.id} top`, l.top]);
    }
    for (const [id, p] of targets) {
      expect(nav.isWalkable(p[0], p[1]), `${id} não andável`).toBe(true);
      const path = nav.findPath(anchor, p);
      expect(path, `${id} inalcançável`).not.toBeNull();
      const end = path![path!.length - 1];
      expect(Math.hypot(end[0] - p[0], end[1] - p[1]), id).toBeLessThan(0.05);
    }
  });
}

// ─── Testes ──────────────────────────────────────────────────────────────────

describe('buildFloorPlan', () => {
  it('entrada realista: planta válida, todo colaborador com mesa', () => {
    const input = realisticInput();
    const plan = buildFloorPlan(input);
    validatePlan(plan, input);

    const ground = plan.rooms.filter((r) => lv(r) === 0);
    const kinds = ground.map((r) => r.kind);
    // Supervisor sozinho na Gestão: só a suíte ('coo'); a Diretoria do CEO fica no 1º andar.
    for (const k of ['coo', 'reception', 'meeting', 'bathroom', 'lounge', 'corridor', 'terrace', 'noc', 'gameRoom'] as const) {
      expect(kinds.filter((x) => x === k), k).toHaveLength(1);
    }
    expect(kinds).not.toContain('ceo');
    expect(plan.rooms.find((r) => r.kind === 'ceo')?.level).toBe(1);
    expect(plan.rooms.some((r) => r.id === 'coo-team')).toBe(false);
    // Setor dos supervisores não ganha sala; os outros 6 ganham (o espaço colaborativo não tem setor).
    const sectorRooms = plan.rooms.filter((r) => r.kind === 'sector' && r.sectorId);
    expect(sectorRooms.map((r) => r.sectorId).sort()).toEqual(['s-cliente', 's-gov', 's-mkt', 's-receita', 's-suporte', 's-tec']);
    expect(plan.roomBySector['s-gestao']).toBe('coo');
    expect(plan.deskByAgent[CEO_ID]).toBeDefined();
    for (const r of sectorRooms) expect(r.label).toBe(SECTORS.find((s) => s.id === r.sectorId)!.name);
    expect(sectorRooms.find((r) => r.sectorId === 's-mkt')!.accent).toBe('#e56b6f');

    // Faixas iguais e lounge a leste com profundidade total.
    const lounge = room(plan, 'lounge');
    expect(lounge.rect.d).toBeCloseTo(plan.bounds.d, 6);
    expect(lounge.rect.x + lounge.rect.w).toBeCloseTo(plan.bounds.x + plan.bounds.w, 6);
    const band = (north: boolean) =>
      ground.filter((r) => !r.outdoor && r.kind !== 'lounge' && r.kind !== 'corridor' && (r.rect.z < 0) === north).reduce((s, r) => s + r.rect.w, 0);
    expect(band(true)).toBeCloseTo(band(false), 6);
    expect(band(true)).toBeCloseTo(lounge.rect.x - plan.bounds.x, 6);

    // Mobiliário principal.
    const count = (t: string) => plan.furniture.filter((f) => f.type === t).length;
    expect(count('logoWall')).toBe(1);
    expect(count('receptionDesk')).toBe(1);
    // Telão da reunião geral + reunião privativa da suíte (térreo) e da Diretoria (1º andar) + videogame.
    expect(count('tvScreen')).toBe(4);
    expect(count('whiteboard')).toBe(1);
    expect(count('toiletStall')).toBe(2);
    // Terraço do jardim (térreo) e deque da laje.
    expect(plan.furniture.filter((f) => f.type === 'pergola').map((f) => f.roomId)).toEqual(['terrace', 'rooftop']);
    expect(count('tree')).toBeGreaterThan(8);
    expect(plan.furniture.some((f) => f.type === 'rug' && f.label === 'logo')).toBe(true);
    expect(plan.furniture.find((f) => f.type === 'nameplate' && f.roomId === 'ceo')?.label).toBe('Charles · CEO');
    expect(plan.furniture.find((f) => f.type === 'nameplate' && f.roomId === 'coo')?.label).toBe('Bukowiski');
    expect(room(plan, 'coo').label).toBe('Gestão');
    expect(room(plan, 'ceo').label).toBe('Diretoria');

    const spotCount = (k: string) => plan.spots.filter((s) => s.kind === k && lv(s) === 0).length;
    // 18 mesas com dono; o espaço colaborativo ganha mesas livres.
    expect(plan.spots.filter((s) => s.kind === 'desk' && s.agentId).length).toBe(18);
    expect(plan.spots.filter((s) => s.kind === 'desk' && !s.agentId).every((s) => s.roomId === 'team-open')).toBe(true);
    expect(spotCount('cooDesk')).toBe(1);
    expect(spotCount('ceoDesk')).toBe(0);
    expect(plan.spots.filter((s) => s.kind === 'ceoDesk' && lv(s) === 1)).toHaveLength(1);
    // 19 colaboradores nas laterais + a cabeceira do CEO.
    expect(spotCount('meeting')).toBe(20);
    expect(spotCount('meetingHost')).toBe(1);
    expect(spotCount('coffee')).toBe(4);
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

  it('caminhos: em cada andar, todos os approaches e as pontas da escada são alcançáveis', () => {
    for (const input of [realisticInput(), edgeInput(), bigInput()]) validateNav(buildFloorPlan(input));
  }, 20_000);

  it('é determinística', () => {
    const a = JSON.stringify(buildFloorPlan(realisticInput()));
    const b = JSON.stringify(buildFloorPlan(JSON.parse(JSON.stringify(realisticInput())) as OfficeInput));
    expect(a).toBe(b);
    for (const [, make] of COMPOSITIONS) expect(JSON.stringify(buildFloorPlan(make()))).toBe(JSON.stringify(buildFloorPlan(make())));
  });

  it('jardim: quando o prédio alarga, o mesmo id continua sendo a mesma árvore, arbusto ou pedra', () => {
    // A decoração salva remove/move itens do jardim pelo id: um id que passa a apontar para
    // outro item removeria a árvore errada.
    const GARDEN = new Set(['tree', 'bush', 'rock']);
    // Tamanhos do setor novo que alargam cada prédio (na grande, setor pequeno cabe no espaço colaborativo).
    const cases: Array<[OfficeInput, number[]]> = [
      [realisticInput(), [1, 4, 8]],
      [bigInput(), [8, 12]],
    ];
    for (const [base, sizes] of cases) {
      const small = buildFloorPlan(base);
      for (const n of sizes) {
        const grown = buildFloorPlan({
          ...base,
          sectors: [...base.sectors, { id: 's-novo', name: 'Novo setor', color: '#336699', sortOrder: 9 }],
          agents: [...base.agents, ...team('novo', 's-novo', n)],
        });
        expect(grown.bounds.w).toBeGreaterThan(small.bounds.w);
        const byId = new Map(grown.furniture.map((f) => [f.id, f]));
        let shared = 0;
        for (const f of small.furniture) {
          if (f.roomId !== 'site' || !GARDEN.has(f.type)) continue;
          const g = byId.get(f.id);
          if (!g) continue;
          shared++;
          expect(g.type, f.id).toBe(f.type);
          expect(g.z, f.id).toBeCloseTo(f.z, 4);
          // Mesma distância da parede oeste (fileiras norte/sul/oeste) ou da leste (fileira leste).
          const fromWest = g.x - grown.bounds.x - (f.x - small.bounds.x);
          const fromEast = g.x - (grown.bounds.x + grown.bounds.w) - (f.x - (small.bounds.x + small.bounds.w));
          expect(Math.min(Math.abs(fromWest), Math.abs(fromEast)), `${f.id} (+${n})`).toBeLessThan(1e-3);
        }
        expect(shared).toBeGreaterThan(20);
      }
    }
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
    validatePlan(plan, dedupe(input));
    // Sem ceoName mas com humano: sala do CEO existe e o humano usa a mesa executiva.
    expect(plan.spots.find((s) => s.id === plan.deskByAgent['human-1'])?.kind).toBe('ceoDesk');
    expect(plan.deskByAgent[CEO_ID]).toBe(plan.deskByAgent['human-1']);
    // Primeiro supervisor (ordem da entrada) na suíte; o outro e os 3 de Gestão na sala da equipe, logo depois.
    expect(plan.spots.find((s) => s.id === plan.deskByAgent['sup-1'])?.roomId).toBe('coo');
    for (const id of ['sup-2', 'g-0', 'g-1', 'g-2']) expect(plan.spots.find((s) => s.id === plan.deskByAgent[id])?.roomId).toBe('coo-team');
    expect(plan.spots.filter((s) => s.kind === 'cooDesk')).toHaveLength(2);
    // Suíte: 2 cadeiras de visita na frente da mesa, 6 da mesa privativa + a cabeceira do dono;
    // equipe: 2 cadeiras de visita por supervisor.
    expect(plan.spots.filter((s) => s.kind === 'visitor' && s.roomId === 'coo' && s.pose === 'sit')).toHaveLength(9);
    expect(plan.spots.filter((s) => s.kind === 'visitor' && s.roomId === 'coo' && s.pose === 'stand')).toHaveLength(0);
    expect(plan.spots.filter((s) => s.kind === 'visitor' && s.roomId === 'coo-team' && s.pose === 'sit')).toHaveLength(2);
    const coo = room(plan, 'coo');
    const team = room(plan, 'coo-team');
    expect([coo.label, team.label]).toEqual(['Gestão', 'Equipe de Gestão']);
    expect(team.accent).toBe('#C6A45A');
    expect(team.rect.x).toBeCloseTo(coo.rect.x + coo.rect.w, 6);
    // Divisória de vidro entre a suíte e a sala da equipe.
    const divider = plan.walls.find((w) => lv(w) === 0 && w.a[0] === w.b[0] && Math.abs(w.a[0] - team.rect.x) < EPS && w.a[1] < 0);
    expect(divider?.glass).toBe(true);
    // Sem setor e setor inexistente → Equipe geral.
    const general = plan.rooms.find((r) => r.label === 'Equipe geral')!;
    for (const id of ['lone', 'ghost']) expect(plan.spots.find((s) => s.id === plan.deskByAgent[id])?.roomId).toBe(general.id);
    expect(plan.roomBySector.g).toBe('coo');
    expect(plan.roomBySector.x).toBe(plan.spots.find((s) => s.id === plan.deskByAgent['op-1'])?.roomId);
    expect(plan.deskByAgent['nao-existe']).toBeUndefined();
  });
});

// ─── Andares ─────────────────────────────────────────────────────────────────

/** Salas de faixa (oeste da coluna leste) de um andar, de oeste para leste. */
function bandRooms(plan: FloorPlan, north: boolean, level: number): RoomSpec[] {
  const columnX = room(plan, 'lounge').rect.x;
  return plan.rooms
    .filter((r) => lv(r) === level && !r.outdoor && r.kind !== 'corridor' && r.rect.x + r.rect.w <= columnX + EPS && r.rect.z < 0 === north)
    .sort((a, b) => a.rect.x - b.rect.x);
}

/** Núcleo da escada em coordenadas de mundo. */
function stairCore(plan: FloorPlan): Box {
  const lounge = room(plan, 'lounge').rect;
  const x0 = lounge.x + STAIR_U0;
  const z0 = lounge.z + T_EXT / 2;
  return { x0, x1: x0 + FURNITURE_SIZES.stairs.d, z0, z1: z0 + FURNITURE_SIZES.stairs.w };
}

describe('andares', () => {
  it('composições: planta válida e navegável em todos os andares', () => {
    for (const [name, make] of COMPOSITIONS) {
      const input = make();
      const plan = buildFloorPlan(input);
      try {
        validatePlan(plan, dedupe(input));
        validateNav(plan);
      } catch (e) {
        throw new Error(`${name}: ${(e as Error).message}`);
      }
    }
  }, 30_000);

  it('térreo perde estúdio e auditório; 1º andar tem os dois no fim das faixas e convivência na sobra', () => {
    expect(GAME_W).toBe(NOC_W);
    for (const [name, make] of COMPOSITIONS) {
      const plan = buildFloorPlan(make());
      const ground = plan.rooms.filter((r) => lv(r) === 0).map((r) => r.kind);
      expect(ground, name).not.toContain('studio');
      expect(ground, name).not.toContain('auditorium');
      expect(bandRooms(plan, true, 0).map((r) => r.kind).slice(-1), name).toEqual(['noc']);
      expect(bandRooms(plan, false, 0).map((r) => r.kind).slice(-3), name).toEqual(['meeting', 'gameRoom', 'bathroom']);

      const bandW = room(plan, 'lounge').rect.x - plan.bounds.x;
      const hasCeo = roles(make()).hasCeo;
      for (const [north, fixedId, fixedW] of [
        [true, 'studio', STUDIO_W],
        [false, 'auditorium', AUDITORIUM_W],
      ] as const) {
        const list = bandRooms(plan, north, 1);
        const fixed = list[list.length - 1];
        expect(fixed.id, name).toBe(fixedId);
        expect(fixed.level).toBe(1);
        expect(fixed.rect.w, `${name}: ${fixedId}`).toBeCloseTo(fixedW, 6);
        expect(list.reduce((s, r) => s + r.rect.w, 0), `${name}: faixa do 1º andar`).toBeCloseTo(bandW, 6);
        // Diretoria do CEO no começo da faixa norte; convivência (no máximo 2) entre ela e a sala fixa.
        const head = north && hasCeo ? 1 : 0;
        if (head) expect(list[0].id, name).toBe('ceo');
        const leisure = list.slice(head, -1);
        expect(leisure.length, name).toBeGreaterThan(0);
        expect(leisure.length, name).toBeLessThanOrEqual(2);
        leisure.forEach((r, i) => {
          expect(r.kind).toBe('lounge');
          expect(r.id, name).toMatch(LEISURE_ROOM);
          expect(r.rect.w, `${name}: ${r.id}`).toBeGreaterThanOrEqual(3);
          // Uma sala só até 18 m; acima disso duas, cada uma com metade.
          if (leisure.length === 1) expect(r.rect.w, `${name}: ${r.id}`).toBeLessThanOrEqual(18 + EPS);
          else expect(r.rect.w, `${name}: ${r.id}`).toBeGreaterThan(9 - 0.1);
          // Nunca duas vizinhas do mesmo tipo.
          if (i > 0) expect(r.id.split('-')[0], name).not.toBe(leisure[i - 1].id.split('-')[0]);
        });
      }
      // Rótulos do 1º andar: sem repetição e sem número ("Espaço de leitura 3" não existe).
      const labels = plan.rooms.filter((r) => lv(r) === 1 && r.kind !== 'corridor' && r.kind !== 'stairwell').map((r) => r.label);
      expect(new Set(labels).size, `${name}: ${labels.join(' | ')}`).toBe(labels.length);
      for (const r of plan.rooms.filter((x) => LEISURE_ROOM.test(x.id))) expect(r.label, name).not.toMatch(/\d/);
      // Coluna leste do 1º andar: vão da escada, patamar e lounge; corredor no mesmo z do térreo.
      expect(room(plan, 'corridor-1').rect).toEqual(room(plan, 'corridor').rect);
      expect(room(plan, 'stairwell-1').kind).toBe('stairwell');
      expect(room(plan, 'landing-1').kind).toBe('corridor');
      expect(room(plan, 'lounge-1').kind).toBe('lounge');
      for (const id of ['corridor-1', 'stairwell-1', 'landing-1', 'lounge-1', 'rooftop']) expect(levelOf(plan, id), id).toBe(id === 'rooftop' ? 2 : 1);
    }
  });

  it('dois lances: path reto sobre a pista certa, pontas fora do móvel, escada e casinha na convenção de furniture.ts', () => {
    for (const [name, make] of COMPOSITIONS) {
      const plan = buildFloorPlan(make());
      const core = stairCore(plan);
      expect(plan.stairs!.map((s) => s.id)).toEqual(['stair-0-1', 'stair-1-2']);
      const a = link(plan, 0);
      const b = link(plan, 1);
      expect([a.upper, b.upper]).toEqual([1, 2]);
      for (const l of [a, b]) {
        expect(l.path[0]).toEqual(l.bottom);
        expect(l.path[l.path.length - 1]).toEqual(l.top);
        for (const p of l.path) expect(p[1], l.id).toBe(l.bottom[1]);
        expect(Math.abs(l.top[0] - l.bottom[0]), l.id).toBeCloseTo(FURNITURE_SIZES.stairs.d + 2 * STAIR_LANDING, 6);
      }
      // A: pista sul, sobe de oeste para leste. B: pista norte (junto da parede), de leste para oeste.
      expect(a.bottom[0]).toBeCloseTo(core.x0 - STAIR_LANDING, 6);
      expect(a.top[0]).toBeCloseTo(core.x1 + STAIR_LANDING, 6);
      expect(b.bottom[0]).toBeCloseTo(core.x1 + STAIR_LANDING, 6);
      expect(b.top[0]).toBeCloseTo(core.x0 - STAIR_LANDING, 6);
      expect(a.bottom[1]).toBeCloseTo((core.z0 + core.z1) / 2 + FURNITURE_SIZES.stairs.w / 4, 6);
      expect(b.bottom[1]).toBeCloseTo((core.z0 + core.z1) / 2 - FURNITURE_SIZES.stairs.w / 4, 6);

      // Móvel `stairs` sobre o núcleo inteiro nos dois andares de baixo.
      const stairs = plan.furniture.filter((f) => f.type === 'stairs');
      expect(stairs.map((f) => [f.roomId, lv(f), f.variant]), name).toEqual([
        ['lounge', 0, 0],
        ['stairwell-1', 1, 1],
      ]);
      for (const f of stairs) {
        expect(footprintBox(f)!.x0).toBeCloseTo(core.x0, 6);
        expect(footprintBox(f)!.x1).toBeCloseTo(core.x1, 6);
        expect(footprintBox(f)!.z0).toBeCloseTo(core.z0, 6);
        expect(footprintBox(f)!.z1).toBeCloseTo(core.z1, 6);
        // furniture.ts: variant 0 = lance na pista -X local subindo para +Z; variant 1 = pista +X subindo para -Z.
        const l = f.variant === 0 ? a : b;
        const lane = f.variant === 0 ? -1 : 1;
        const up = f.variant === 0 ? 1 : -1;
        const [, laneZ] = toWorld(f, (lane * FURNITURE_SIZES.stairs.w) / 4, 0);
        expect(laneZ, `${f.id} pista`).toBeCloseTo(l.bottom[1], 6);
        const [ux, uz] = toWorld(f, 0, up);
        const rise: Vec2 = [l.top[0] - l.bottom[0], l.top[1] - l.bottom[1]];
        expect(((ux - f.x) * rise[0] + (uz - f.z) * rise[1]) / Math.hypot(...rise), `${f.id} sobe`).toBeCloseTo(1, 6);
        // Pontas andáveis: fora da pegada + folga da grade.
        expect(insideFootprint(f, l.bottom[0], l.bottom[1], 0.2)).toBe(false);
        expect(insideFootprint(f, l.top[0], l.top[1], 0.2)).toBe(false);
      }

      // Casinha na laje cobre o núcleo; a frente (+Z local, porta de 2.2 m) dá para o topo do lance B.
      const house = plan.furniture.filter((f) => f.type === 'stairHouse');
      expect(house).toHaveLength(1);
      const h = house[0];
      expect([h.roomId, lv(h)]).toEqual(['rooftop', 2]);
      const hb = footprintBox(h)!;
      expect(hb.x0 <= core.x0 + EPS && hb.x1 >= core.x1 - EPS && hb.z0 <= core.z0 + EPS && hb.z1 >= core.z1 - EPS, 'casinha cobre o núcleo').toBe(true);
      const [tx, tz] = toLocal(h, b.top[0], b.top[1]);
      expect(tz, 'topo à frente da casinha').toBeGreaterThan(FURNITURE_SIZES.stairHouse.d / 2);
      expect(Math.abs(tx), 'topo no vão da porta').toBeLessThan(1.0);
      expect(insideFootprint(h, b.top[0], b.top[1], 0.2)).toBe(false);
    }
  });

  it('vão da escada: sem piso no 1º andar, guarda-corpo na borda, aberto só no patamar', () => {
    const plan = buildFloorPlan(realisticInput());
    const core = stairCore(plan);
    const [nav0, nav1] = NavGrid.forLevels(plan);
    const well = room(plan, 'stairwell-1');
    const lounge1 = room(plan, 'lounge-1');
    const landing = room(plan, 'landing-1');
    expect(well.rect.x).toBeCloseTo(room(plan, 'lounge').rect.x, 6);
    expect(well.rect.x + well.rect.w).toBeCloseTo(core.x1, 6);
    expect(well.rect.z + well.rect.d).toBeCloseTo(core.z1, 6);
    expect(landing.rect.x).toBeCloseTo(core.x1, 6);
    expect(lounge1.rect.z).toBeCloseTo(core.z1, 6);
    // Pé da escada (térreo) andável; o mesmo ponto no 1º andar é vão.
    const foot: Vec2 = [core.x0 - 1.0, (core.z0 + core.z1) / 2];
    expect(nav0.isWalkable(foot[0], foot[1])).toBe(true);
    expect(nav1.isWalkable(foot[0], foot[1])).toBe(false);
    for (const x of [core.x0 + 1, (core.x0 + core.x1) / 2, core.x1 - 1]) {
      for (const z of [core.z0 + 0.6, core.z1 - 0.6]) {
        expect(nav0.isWalkable(x, z)).toBe(false);
        expect(nav1.isWalkable(x, z)).toBe(false);
      }
    }
    // Guarda-corpo do 1º andar: da parede oeste até a ponta leste do vão, rente à borda sul.
    const rails = plan.furniture.filter((f) => f.type === 'railing' && lv(f) === 1);
    expect(rails).toHaveLength(1);
    const rb = footprintBox(rails[0])!;
    expect(rb.z0).toBeCloseTo(core.z1, 6);
    expect(rb.x0).toBeCloseTo(well.rect.x + T_INT / 2, 6);
    expect(rb.x1).toBeCloseTo(core.x1, 6);
    expect(rails[0].roomId).toBe('lounge-1');
    // Patamar livre e ligado ao lounge do andar.
    const path = nav1.findPath(link(plan, 0).top, [lounge1.rect.x + lounge1.rect.w / 2, lounge1.rect.z + lounge1.rect.d / 2]);
    expect(path).not.toBeNull();
    // Nenhuma janela atrás da escada (térreo e 1º andar).
    for (const level of [0, 1]) {
      const extN = plan.walls.find((w) => w.exterior && lv(w) === level && w.normal[1] < 0)!;
      for (const o of extN.openings) {
        const x0 = extN.a[0] + o.t0;
        const x1 = extN.a[0] + o.t1;
        expect(x1 <= core.x0 || x0 >= core.x1, `janela atrás da escada no andar ${level}`).toBe(true);
      }
    }
  });

  it('laje: deque cercado, resto da laje não andável, assentos e bar alcançáveis', () => {
    for (const [name, make] of COMPOSITIONS) {
      const plan = buildFloorPlan(make());
      const deck = room(plan, 'rooftop').rect;
      const nav2 = NavGrid.fromPlan(plan, 0.25, 2);
      expect(nav2.info.originX).toBe(plan.bounds.x);
      expect(nav2.info.originZ).toBe(plan.bounds.z);
      const pad = room(plan, HELIPAD_ROOM).rect;
      expect(nav2.isWalkable(deck.x + deck.w / 2, deck.z + deck.d / 2 + 2)).toBe(true);
      expect(nav2.isWalkable(pad.x - 2, deck.z + deck.d / 2), `${name}: laje fora do deque e do heliponto`).toBe(false);
      expect(nav2.isWalkable(deck.x + deck.w + 1, deck.z + deck.d / 2)).toBe(false);

      // Guarda-corpo (ou a casinha) em toda a volta do deque; na divisa oeste, só o portão para o heliponto fica aberto.
      const edgeItems = plan.furniture.filter((f) => lv(f) === 2 && (f.type === 'railing' || f.type === 'stairHouse'));
      const covered = (x: number, z: number): boolean => edgeItems.some((f) => insideFootprint(f, x, z, 1e-6));
      const inset = FURNITURE_SIZES.railing.d / 2;
      const [g0, g1] = DECK_GATE;
      for (let t = 0.05; t < 1; t += 0.01) {
        const x = deck.x + t * deck.w;
        const z = deck.z + t * deck.d;
        expect(covered(x, deck.z + inset), `${name}: borda norte em x=${x.toFixed(2)}`).toBe(true);
        expect(covered(x, deck.z + deck.d - inset), `${name}: borda sul`).toBe(true);
        const inGate = z > deck.z + g0 && z < deck.z + g1;
        expect(covered(deck.x + inset, z), `${name}: divisa oeste em z=${z.toFixed(2)}`).toBe(!inGate);
        expect(covered(deck.x + deck.w - inset, z), `${name}: borda leste`).toBe(true);
      }
      // Portão: passa-se do deque para o heliponto em linha reta.
      const gz = deck.z + (g0 + g1) / 2;
      expect(nav2.lineClear([deck.x + 1.2, gz], [deck.x - 1.2, gz]), `${name}: portão do heliponto`).toBe(true);

      const spots = plan.spots.filter((s) => lv(s) === 2);
      const seats = spots.filter((s) => s.kind === 'rooftopSeat');
      const bar = spots.filter((s) => s.kind === 'rooftopBar');
      expect(seats.length).toBeGreaterThanOrEqual(8);
      expect(bar.length).toBeGreaterThanOrEqual(2);
      for (const s of seats) expect(s.pose, s.id).toBe('sit');
      for (const s of bar) {
        expect(s.pose, s.id).toBe('stand');
        expect(plan.furniture.find((f) => f.id === s.furnitureId)?.type).toBe('barCounter');
      }
      // Rodas de conversa: grupos de 2+ assentos.
      const groups = new Map<string, number>();
      for (const s of [...seats, ...bar]) groups.set(s.group ?? '', (groups.get(s.group ?? '') ?? 0) + 1);
      expect(groups.has('')).toBe(false);
      for (const [g, n] of groups) expect(n, g).toBeGreaterThanOrEqual(2);
      const types = new Set(plan.furniture.filter((f) => lv(f) === 2).map((f) => f.type));
      for (const t of ['barCounter', 'barStool', 'outdoorSofa', 'coffeeTable', 'parasol', 'planter', 'stairHouse', 'railing'] as const) expect(types.has(t), t).toBe(true);
    }
  });

  it('heliponto: a oeste do deque, guarda-corpo nas bordas do prédio, helicóptero sobre a área de pouso, alcançável pelo portão', () => {
    for (const [name, make] of COMPOSITIONS) {
      const plan = buildFloorPlan(make());
      const pad = room(plan, HELIPAD_ROOM).rect;
      const nav2 = NavGrid.fromPlan(plan, 0.25, 2);
      const items = plan.furniture.filter((f) => f.roomId === HELIPAD_ROOM);
      for (const f of items) expect(lv(f), f.id).toBe(2);
      const one = (type: FurnitureSpec['type']): FurnitureSpec => {
        const list = items.filter((f) => f.type === type);
        expect(list, `${name}: ${type}`).toHaveLength(1);
        return list[0];
      };
      const marking = one('helipadMarking');
      const heli = one('helicopter');
      const sock = one('windsock');
      // Área de pouso quadrada no centro da sala; helicóptero sobre o H, alinhado com ela.
      expect(marking.size).toMatchObject({ w: HELIPAD_PAD, d: HELIPAD_PAD });
      expect(marking.footprint).toBeUndefined();
      expect(marking.x).toBeCloseTo(pad.x + pad.w / 2, 6);
      expect(marking.z).toBeCloseTo(pad.z + pad.d / 2, 6);
      expect([heli.x, heli.z, heli.rot]).toEqual([marking.x, marking.z, marking.rot]);
      const landing: Rect = { x: marking.x - HELIPAD_PAD / 2, z: marking.z - HELIPAD_PAD / 2, w: HELIPAD_PAD, d: HELIPAD_PAD };
      expect(containsRect(pad, landing), name).toBe(true);
      // Rotor e comprimento inteiros sobre a área de pouso; bloqueia só o corpo (fuselagem, esquis e cauda).
      const size = FURNITURE_SIZES.helicopter;
      expect(containsRect(landing, { x: heli.x - size.w / 2, z: heli.z - size.d / 2, w: size.w, d: size.d }), name).toBe(true);
      expect(heli.footprint).toEqual({ w: 2.6, d: 12.8 });
      expect(nav2.isWalkable(heli.x, heli.z), `${name}: corpo do helicóptero`).toBe(false);
      expect(nav2.isWalkable(heli.x + 3, heli.z), `${name}: debaixo do rotor, ao lado da fuselagem`).toBe(true);
      // Nada além da marcação e do helicóptero em cima da área de pouso.
      for (const f of items) {
        if (f === marking || f === heli) continue;
        const fp = f.footprint ?? { w: FURNITURE_SIZES[f.type].w, d: f.type === 'windsock' ? 0.3 : FURNITURE_SIZES[f.type].d };
        const box = { x0: f.x - fp.w / 2, x1: f.x + fp.w / 2, z0: f.z - fp.d / 2, z1: f.z + fp.d / 2 };
        if (f.type !== 'railing') expect(overlapArea(box, rectBox(landing)), `${name}: ${f.id} na área de pouso`).toBe(0);
      }
      expect(inRect(pad, sock.x, sock.z)).toBe(true);
      // Guarda-corpo nas bordas norte e sul (bordas do prédio); a oeste, o resto da laje (sem guarda-corpo, não andável).
      const rails = items.filter((f) => f.type === 'railing');
      expect(rails).toHaveLength(2);
      const covered = (x: number, z: number): boolean => rails.some((f) => insideFootprint(f, x, z, 1e-6));
      const inset = FURNITURE_SIZES.railing.d / 2;
      for (let t = 0.01; t < 1; t += 0.01) {
        const x = pad.x + t * pad.w;
        expect(covered(x, pad.z + inset), `${name}: borda norte em x=${x.toFixed(2)}`).toBe(true);
        expect(covered(x, pad.z + pad.d - inset), `${name}: borda sul em x=${x.toFixed(2)}`).toBe(true);
      }
      expect(nav2.isWalkable(pad.x + 0.3, pad.z + pad.d / 2 + 1)).toBe(true);
      expect(nav2.isWalkable(pad.x - 0.5, pad.z + pad.d / 2 + 1)).toBe(false);
      // Par de conversa ao lado do helicóptero, alcançável a partir do patamar da escada (pelo portão do deque).
      const talk = plan.spots.filter((x) => x.group === 'talk-heli');
      expect(talk.map((x) => [x.kind, x.roomId, lv(x)])).toEqual(Array(2).fill(['standTalk', HELIPAD_ROOM, 2]));
      const from = plan.stairs!.find((l) => l.upper === 2)!.top;
      for (const sp of talk) {
        expect(Math.hypot(sp.x - heli.x, sp.z - heli.z), sp.id).toBeLessThan(5);
        const path = nav2.findPath(from, sp.approach!);
        expect(path, `${name}: ${sp.id}`).not.toBeNull();
        const end = path![path!.length - 1];
        expect(Math.hypot(end[0] - sp.approach![0], end[1] - sp.approach![1])).toBeLessThan(0.05);
      }
    }
  });

  it('térreo: lounge reorganizado em volta da escada, ids de antes mantidos', () => {
    const plan = buildFloorPlan(realisticInput());
    const lounge = room(plan, 'lounge');
    const core = stairCore(plan);
    const byId = new Map(plan.furniture.map((f) => [f.id, f]));
    for (const id of [
      'lounge:kitchenCounter-0',
      'lounge:kitchenCounter-1',
      'lounge:fridge-0',
      'lounge:coffeeMachine-0',
      'lounge:coffeeMachine-1',
      'lounge:waterCooler-0',
      'lounge:phoneBooth-0',
      'lounge:plantSmall-0',
      'lounge:plantLarge-3',
      'lounge:diningTable-0',
      'lounge:diningTable-1',
      'lounge:microwave-0',
      'lounge:sofa-1',
      'lounge:beanbag-1',
      'lounge:stairs-0',
    ]) {
      expect(byId.get(id)?.roomId, id).toBe('lounge');
    }
    for (const id of ['lounge.coffee-3', 'lounge.counter-11', 'lounge.fridge-0', 'lounge.water-0', 'lounge.window-1']) expect(plan.spots.some((s) => s.id === id), id).toBe(true);
    // Copa encostada na parede oeste, de frente para o lounge; quem usa olha para a parede.
    const wallFace = lounge.rect.x + T_INT / 2;
    for (const t of ['kitchenCounter-0', 'fridge-0', 'coffeeMachine-0', 'coffeeMachine-1']) {
      const f = byId.get(`lounge:${t}`)!;
      expect(f.rot, t).toBeCloseTo(Math.PI / 2, 9);
      expect(f.x - FURNITURE_SIZES[f.type].d / 2, t).toBeCloseTo(wallFace, 6);
    }
    for (const s of plan.spots.filter((x) => x.roomId === 'lounge' && (x.kind === 'coffee' || x.kind === 'fridge' || x.kind === 'water'))) {
      expect(s.rot, s.id).toBeCloseTo(-Math.PI / 2, 9);
    }
    // Micro-ondas continua em cima da bancada principal.
    const mw = byId.get('lounge:microwave-0')!;
    expect(mw.attachedTo).toBe('lounge:kitchenCounter-0');
    expect(insideFootprint(byId.get('lounge:kitchenCounter-0')!, mw.x, mw.z)).toBe(true);
    // Nada bloqueante em cima do núcleo além da própria escada; ilha e mesas ao sul dele.
    for (const f of plan.furniture.filter((x) => lv(x) === 0 && x.footprint && x.type !== 'stairs')) {
      expect(overlapArea(footprintBox(f)!, core), f.id).toBeLessThan(EPS);
    }
    for (const t of ['kitchenCounter-1', 'diningTable-0', 'diningTable-1']) expect(footprintBox(byId.get(`lounge:${t}`)!)!.z0, t).toBeGreaterThan(core.z1 + 0.6);
  });

  it('consultas: levelOf, levelElevation, planLevels, itemLevel e stairRoute', () => {
    const plan = buildFloorPlan(realisticInput());
    expect(levelOf(plan, 'lounge')).toBe(0);
    expect(levelOf(plan, 'studio')).toBe(1);
    expect(levelOf(plan, 'auditorium')).toBe(1);
    expect(levelOf(plan, 'rooftop')).toBe(2);
    expect(levelOf(plan, 'site')).toBe(0);
    expect([0, 1, 2].map((l) => levelElevation(plan, l))).toEqual([0, LEVEL_H, 2 * LEVEL_H]);
    expect(planLevels(plan)).toBe(plan.levels);
    expect(itemLevel({})).toBe(0);
    expect(itemLevel({ level: 2 })).toBe(2);
    expect(stairRoute(plan, 1, 1)).toEqual([]);
    expect(stairRoute(plan, 0, 2)!.map((s) => [s.link.id, s.up])).toEqual([
      ['stair-0-1', true],
      ['stair-1-2', true],
    ]);
    expect(stairRoute(plan, 2, 0)!.map((s) => [s.link.id, s.up])).toEqual([
      ['stair-1-2', false],
      ['stair-0-1', false],
    ]);
    expect(stairRoute(plan, 0, 3)).toBeNull();
    // Planta antiga (sem andares): só o térreo.
    const legacy: FloorPlan = { ...plan, levels: undefined, stairs: undefined };
    expect(planLevels(legacy)).toEqual([{ index: 0, label: 'Térreo', elevation: 0, kind: 'floor' }]);
    expect(levelElevation(legacy, 1)).toBe(LEVEL_H);
    expect(stairRoute(legacy, 0, 1)).toBeNull();
    expect(NavGrid.forLevels(legacy)).toHaveLength(1);
  });
});

// ─── Salas novas ─────────────────────────────────────────────────────────────

const NEW_ROOMS: Array<{ kind: RoomKind; label: string; w: number; floor: string; north: boolean; level: number }> = [
  { kind: 'noc', label: 'Sala de servidores', w: NOC_W, floor: 'concrete', north: true, level: 0 },
  { kind: 'studio', label: 'Estúdio', w: STUDIO_W, floor: 'carpet', north: true, level: 1 },
  { kind: 'auditorium', label: 'Auditório', w: AUDITORIUM_W, floor: 'carpet', north: false, level: 1 },
  { kind: 'gameRoom', label: 'Sala de jogos', w: GAME_W, floor: 'wood', north: false, level: 0 },
];

/** Spots esperados por sala: [tipo, pose, mínimo, máximo]. */
const NEW_SPOTS: Record<string, Array<[SpotKind, 'sit' | 'stand', number, number]>> = {
  noc: [
    ['rack', 'stand', 2, 6],
    ['nocSeat', 'sit', 1, 1],
  ],
  studio: [
    ['studioStage', 'stand', 1, 1],
    ['studioSeat', 'sit', 2, 2],
  ],
  auditorium: [
    ['stage', 'stand', 1, 1],
    ['audience', 'sit', 12, 36],
  ],
  gameRoom: [
    ['pool', 'stand', 2, 2],
    ['gaming', 'sit', 2, 3],
    ['arcade', 'stand', 1, 1],
  ],
};

function facing(s: Spot, x: number, z: number): number {
  const d = Math.hypot(x - s.x, z - s.z);
  return (Math.sin(s.rot) * (x - s.x) + Math.cos(s.rot) * (z - s.z)) / d;
}

describe('salas novas', () => {
  const inputs: Array<[string, OfficeInput]> = [
    ['realista', realisticInput()],
    ['borda', edgeInput()],
    ['grande', bigInput()],
    ['vazia', { companyName: 'Vazia', agents: [], sectors: [] }],
  ];

  it('existem uma vez cada, no fim das faixas do seu andar, com largura fixa', () => {
    for (const [name, input] of inputs) {
      const plan = buildFloorPlan(input);
      for (const nr of NEW_ROOMS) {
        const rooms = plan.rooms.filter((r) => r.kind === nr.kind);
        expect(rooms, `${name}: ${nr.kind}`).toHaveLength(1);
        expect(rooms[0].label).toBe(nr.label);
        expect(rooms[0].floor).toBe(nr.floor);
        expect(rooms[0].rect.w).toBeCloseTo(nr.w, 6);
        expect(lv(rooms[0]), `${name}: andar de ${nr.kind}`).toBe(nr.level);
        expect(rooms[0].rect.z < 0, `${name}: faixa de ${nr.kind}`).toBe(nr.north);
      }
      expect(bandRooms(plan, true, 0).map((r) => r.kind).slice(-1), name).toEqual(['noc']);
      expect(bandRooms(plan, false, 0).map((r) => r.kind).slice(-3), name).toEqual(['meeting', 'gameRoom', 'bathroom']);
      expect(bandRooms(plan, true, 1).map((r) => r.kind).slice(-1), name).toEqual(['studio']);
      expect(bandRooms(plan, false, 1).map((r) => r.kind).slice(-1), name).toEqual(['auditorium']);
      expect(room(plan, 'lounge').rect.w).toBeCloseTo(LOUNGE_W, 6);
    }
  });

  it('não mudam o lado do corredor de nenhum setor', () => {
    // Distribuição de antes das salas novas (assignW delas = 0).
    const plan = buildFloorPlan(realisticInput());
    const side = (north: boolean) =>
      plan.rooms
        .filter((r) => r.kind === 'sector' && r.sectorId && r.rect.z < 0 === north)
        .map((r) => r.sectorId)
        .sort();
    expect(side(true)).toEqual(['s-cliente', 's-suporte', 's-tec']);
    expect(side(false)).toEqual(['s-gov', 's-mkt', 's-receita']);
  });

  it('salas de antes ficam com os mesmos ids e larguras da produção (decoração salva continua no lugar)', () => {
    const one = (prefix: string, sectorId: string, names: string[]): OfficeAgent[] => names.map((n, i) => agent(`${prefix}-${i}`, n, sectorId));
    const prodLike: OfficeInput = {
      companyName: 'Empresa Exemplo',
      ceoName: 'Diretora Teste',
      sectors: [
        { id: 'g', name: 'Gestão', color: '#6B8F5E', sortOrder: 0 },
        { id: 't', name: 'Tecnologia · Operações', color: '#6366f1', sortOrder: 1 },
        { id: 'r', name: 'Receita · Crescimento', color: '#10b981', sortOrder: 2 },
        { id: 's', name: 'Suporte', color: '#8b5cf6', sortOrder: 2 },
        { id: 'c', name: 'Cliente · Atendimento', color: '#14b8a6', sortOrder: 3 },
        { id: 'j', name: 'Governança', color: '#64748b', sortOrder: 4 },
        { id: 'm', name: 'Marketing · Conteúdo', color: '#e56b6f', sortOrder: 5 },
      ],
      agents: [
        agent('sup', 'Orion', 'g', { isSupervisor: true }),
        ...one('t', 't', ['Ara', 'Crux', 'Lepus', 'Mensa', 'Norma', 'Pavo']),
        ...one('r', 'r', ['Tucana', 'Volans', 'Lyra', 'Vega']),
        ...one('c', 'c', ['Atlas', 'Hydra', 'Pyxis', 'Draco']),
        ...one('s', 's', ['Lynx']),
        ...one('j', 'j', ['Carina']),
        ...one('m', 'm', ['Indus', 'Musca']),
      ],
    };
    // Faixa norte | faixa sul do térreo, de oeste para leste (sem NOC e jogos): [produção, agora].
    // Produção = planta publicada (Diretoria 'ceo' + sala do COO 'coo' no térreo, reunião de 7 m).
    // Agora: a Diretoria vira a suíte do supervisor ('coo', mesmo lugar e largura, CEO no 1º andar),
    // a sala do COO de antes só fica se houver mais gente da supervisão ('coo-team'), a reunião
    // cresce com o time (uma cadeira por colaborador) e a sobra vai para o espaço colaborativo ou a
    // recepção (nunca para a suíte nem para setor). O que muda em cada caso:
    // - realista: 'coo' 5 some (supervisor sozinho), reunião 7 → 11,8 (19 pessoas): a faixa sul
    //   passa a ser a maior, a recepção volta a 6 e o norte ganha espaço colaborativo de 6,4.
    // - produção: 'coo' 5 some, reunião 7 → 11,8; o norte fica 1,2 m menor: espaço colaborativo
    //   de 5 no norte e a recepção absorve o resto (6 → 9,8); o espaço colaborativo do sul (8,6) some.
    //   A largura do prédio é a mesma da produção (45,1 + lounge): a suíte fica no mesmo retângulo.
    // - grande: 'coo' 7,1 vira suíte 10,5 + equipe 5 (2 colegas de setor do supervisor); reunião
    //   16,6 (teto de 32 cadeiras); espaço colaborativo passa do sul (7,2) para o norte (5) e a
    //   recepção absorve 0,5.
    // - borda: 'coo' 11,9 vira suíte 10,5 + equipe 9,3; reunião fica em 7 (8 pessoas); recepção
    //   absorve 3,2 no lugar do espaço colaborativo de 5,8 do sul.
    // - só CEO / uma pessoa: a Diretoria sobe para o 1º andar; espaço colaborativo ocupa o lugar dela.
    // - vazia, sem CEO: iguais à produção.
    const cases: Array<[string, OfficeInput, string, string]> = [
      [
        'realista',
        realisticInput(),
        'ceo 10.5, coo 5, sector-s-tec 8.3, sector-s-cliente 6.2, sector-s-suporte 5 | reception 9.4, sector-s-receita 6.2, sector-s-gov 3.8, sector-s-mkt 5, meeting 7, bathroom 3.6',
        'coo 10.5, sector-s-tec 8.3, sector-s-cliente 6.2, sector-s-suporte 5, team-open 6.4 | reception 6, sector-s-receita 6.2, sector-s-gov 3.8, sector-s-mkt 5, meeting 11.8, bathroom 3.6',
      ],
      [
        'produção',
        prodLike,
        'ceo 10.5, coo 5, sector-t 8.3, sector-s 5, sector-j 3.8, sector-m 5 | reception 6, sector-r 6.2, sector-c 6.2, team-open 8.6, meeting 7, bathroom 3.6',
        'coo 10.5, sector-t 8.3, sector-s 5, sector-j 3.8, sector-m 5, team-open 5 | reception 9.8, sector-r 6.2, sector-c 6.2, meeting 11.8, bathroom 3.6',
      ],
      [
        'grande',
        bigInput(),
        'ceo 10.5, coo 7.1, sector-sec-11 6.2, sector-sec-9 6.2, sector-sec-7 6.2, sector-sec-5 6.2, sector-sec-3 6.2, sector-sec-1 6.2 | reception 6, sector-sec-10 6.2, sector-sec-8 6.2, sector-sec-6 6.2, sector-sec-4 6.2, sector-sec-2 6.2, team-open 7.2, meeting 7, bathroom 3.6',
        'coo 10.5, coo-team 5, sector-sec-11 6.2, sector-sec-9 6.2, sector-sec-7 6.2, sector-sec-5 6.2, sector-sec-3 6.2, sector-sec-1 6.2, team-open 5 | reception 6.5, sector-sec-10 6.2, sector-sec-8 6.2, sector-sec-6 6.2, sector-sec-4 6.2, sector-sec-2 6.2, meeting 16.6, bathroom 3.6',
      ],
      [
        'borda',
        edgeInput(),
        'ceo 10.5, coo 11.9, team-general 5 | reception 6, sector-x 5, team-open 5.8, meeting 7, bathroom 3.6',
        'coo 10.5, coo-team 9.3, team-general 5 | reception 9.2, sector-x 5, meeting 7, bathroom 3.6',
      ],
      ['vazia', { companyName: 'Vazia', agents: [], sectors: [] }, 'team-open 16.6 | reception 6, meeting 7, bathroom 3.6', 'team-open 16.6 | reception 6, meeting 7, bathroom 3.6'],
      [
        'só CEO',
        { companyName: 'Solo', ceoName: 'Ana', agents: [], sectors: [] },
        'ceo 10.5, team-open 6.1 | reception 6, meeting 7, bathroom 3.6',
        'team-open 16.6 | reception 6, meeting 7, bathroom 3.6',
      ],
      ['uma pessoa', onePersonInput(), 'ceo 11.6, sector-s1 5 | reception 6, meeting 7, bathroom 3.6', 'sector-s1 5, team-open 11.6 | reception 6, meeting 7, bathroom 3.6'],
      [
        'sem CEO',
        noCeoInput(),
        'sector-q0 5, sector-q1 5, sector-q2 5, team-open 1.6 | reception 6, meeting 7, bathroom 3.6',
        'sector-q0 5, sector-q1 5, sector-q2 5, team-open 1.6 | reception 6, meeting 7, bathroom 3.6',
      ],
    ];
    const skip = new Set<RoomKind>(['noc', 'gameRoom', 'corridor', 'lounge', 'terrace']);
    const band = (plan: FloorPlan, north: boolean): string =>
      plan.rooms
        .filter((r) => lv(r) === 0 && !skip.has(r.kind) && r.rect.z < 0 === north)
        .sort((a, b) => a.rect.x - b.rect.x)
        .map((r) => `${r.id} ${r.rect.w}`)
        .join(', ');
    /** Retângulo da 'ceo' de produção: oeste da faixa norte, 10,5 × 7 (a largura do prédio sai da faixa norte + NOC). */
    const prodCeoRect = (prod: string): Rect | null => {
      if (!prod.startsWith('ceo ')) return null;
      const northW = prod
        .split(' | ')[0]
        .split(', ')
        .reduce((acc, r) => acc + Number(r.split(' ')[1]), NOC_W);
      return { x: -(northW + LOUNGE_W) / 2, z: -(2 * BAND_D + CORRIDOR_D) / 2, w: CEO_ROOM_W, d: BAND_D };
    };
    for (const [name, input, prod, expected] of cases) {
      const plan = buildFloorPlan(input);
      expect(`${band(plan, true)} | ${band(plan, false)}`, name).toBe(expected);
      // CEO + supervisor: a suíte é a Diretoria de produção (mesmo lado, largura e profundidade,
      // encostada na parede oeste); onde a largura do prédio não muda, o mesmo retângulo exato.
      const old = prodCeoRect(prod);
      const { hasCeo, sup } = roles(input);
      if (!old || !hasCeo || !sup) continue;
      const suite = room(plan, 'coo').rect;
      expect(suite.x, name).toBe(plan.bounds.x);
      for (const k of ['z', 'w', 'd'] as const) expect(suite[k], `${name}: ${k}`).toBeCloseTo(old[k], 6);
      expect(room(plan, 'ceo').rect, name).toEqual(suite);
      if (name === 'produção') expect(suite.x, name).toBeCloseTo(old.x, 6);
    }
  });

  it('têm os lugares esperados, ligados a móveis da própria sala e alcançáveis no próprio andar', () => {
    for (const [name, input] of inputs) {
      const plan = buildFloorPlan(input);
      const grids = NavGrid.forLevels(plan);
      const byId = new Map(plan.furniture.map((f) => [f.id, f]));
      for (const nr of NEW_ROOMS) {
        const r = plan.rooms.find((x) => x.kind === nr.kind)!;
        const nav = grids[lv(r)];
        const inRoom = plan.spots.filter((s) => s.roomId === r.id);
        for (const [kind, pose, min, max] of NEW_SPOTS[nr.kind]) {
          const list = inRoom.filter((s) => s.kind === kind);
          expect(list.length, `${name}: ${kind}`).toBeGreaterThanOrEqual(min);
          expect(list.length, `${name}: ${kind}`).toBeLessThanOrEqual(max);
          for (const s of list) expect(s.pose, s.id).toBe(pose);
        }
        for (const s of inRoom) {
          const owner = byId.get(s.furnitureId ?? '');
          expect(owner, `${name}: dono de ${s.id}`).toBeDefined();
          expect(owner!.roomId, s.id).toBe(r.id);
          expect(lv(s), s.id).toBe(nr.level);
          const path = nav.findPath(anchorOf(plan, nr.level), s.approach!);
          expect(path, `${name}: ${s.id} inalcançável`).not.toBeNull();
        }
        // Itens novos de parede: fundo na face interna de uma parede do mesmo andar.
        for (const f of plan.furniture.filter((x) => x.roomId === r.id && FURNITURE_SIZES[x.type].wall && x.type !== 'nameplate')) {
          const back: Vec2 = [f.x - (Math.sin(f.rot) * FURNITURE_SIZES[f.type].d) / 2, f.z - (Math.cos(f.rot) * FURNITURE_SIZES[f.type].d) / 2];
          const onWall = plan.walls.some((w) => {
            if (lv(w) !== lv(f)) return false;
            const alongX = w.a[1] === w.b[1];
            const [along, across, axis] = alongX ? [back[0], back[1], w.a[1]] : [back[1], back[0], w.a[0]];
            const lo = Math.min(alongX ? w.a[0] : w.a[1], alongX ? w.b[0] : w.b[1]);
            const hi = Math.max(alongX ? w.a[0] : w.a[1], alongX ? w.b[0] : w.b[1]);
            return along >= lo && along <= hi && Math.abs(Math.abs(across - axis) - w.thickness / 2) < 1e-3;
          });
          expect(onWall, `${name}: ${f.id} fora da parede`).toBe(true);
        }
      }
    }
  });

  it('pares e grupos: sinuca em lados opostos, podcast frente a frente, plateia olhando para o palco', () => {
    const plan = buildFloorPlan(realisticInput());
    const of = (kind: SpotKind) => plan.spots.filter((s) => s.kind === kind);
    const furn = (id: string) => plan.furniture.find((f) => f.id === id)!;

    const pool = of('pool');
    expect(new Set(pool.map((s) => s.group)).size).toBe(1);
    const table = furn(pool[0].furnitureId!);
    expect(table.type).toBe('poolTable');
    for (const s of pool) expect(facing(s, table.x, table.z)).toBeGreaterThan(0.5);
    expect(Math.sign(pool[0].z - table.z)).toBe(-Math.sign(pool[1].z - table.z));

    const podcast = of('studioSeat');
    expect(podcast[0].group).toBe(podcast[1].group);
    expect(furn(podcast[0].furnitureId!).type).toBe('podcastTable');
    expect(facing(podcast[0], podcast[1].x, podcast[1].z)).toBeCloseTo(1, 6);
    expect(facing(podcast[1], podcast[0].x, podcast[0].z)).toBeCloseTo(1, 6);
    for (const c of plan.furniture.filter((f) => f.attachedTo === podcast[0].furnitureId)) expect(c.type).toBe('meetingChair');

    const stage = of('stage')[0];
    expect(furn(stage.furnitureId!).type).toBe('stage');
    const screen = plan.furniture.find((f) => f.type === 'projectionScreen')!;
    expect(screen.roomId).toBe('auditorium');
    for (const s of of('audience')) {
      expect(s.group).toBe('auditorium');
      expect(furn(s.furnitureId!).type).toBe('auditoriumSeat');
      expect(facing(s, screen.x, s.z)).toBeCloseTo(1, 6);
    }
    expect(plan.furniture.some((f) => f.type === 'podium' && f.roomId === 'auditorium')).toBe(true);

    const gaming = of('gaming');
    expect(new Set(gaming.map((s) => s.group)).size).toBe(1);
    const tv = plan.furniture.find((f) => f.type === 'tvScreen' && f.roomId === 'gameRoom')!;
    for (const s of gaming) expect(facing(s, tv.x, s.z)).toBeCloseTo(1, 6);
    expect(plan.furniture.some((f) => f.type === 'consoleStand' && f.roomId === 'gameRoom')).toBe(true);
    expect(plan.furniture.some((f) => f.type === 'dartboard' && f.roomId === 'gameRoom')).toBe(true);
    expect(furn(of('arcade')[0].furnitureId!).type).toBe('arcadeCabinet');

    const nocSeat = of('nocSeat')[0];
    expect(furn(nocSeat.furnitureId!).type).toBe('consoleDesk');
    for (const s of of('rack')) {
      const rack = furn(s.furnitureId!);
      expect(rack.type).toBe('serverRack');
      expect(facing(s, rack.x, rack.z)).toBeCloseTo(1, 6);
    }
    expect(plan.furniture.filter((f) => f.type === 'serverRack').length).toBeGreaterThanOrEqual(4);
    expect(furn(of('studioStage')[0].furnitureId!).type).toBe('backdrop');
  });

  it('telão do NOC no fundo da sala de servidores, de frente para o console e sem janela atrás', () => {
    for (const [name, input] of inputs) {
      const plan = buildFloorPlan(input);
      const noc = plan.rooms.find((r) => r.kind === 'noc')!;
      const walls = plan.furniture.filter((f) => f.type === 'nocWall');
      expect(walls, name).toHaveLength(1);
      const tv = walls[0];
      expect(tv.roomId).toBe(noc.id);
      // Faixa norte: fundo encostado na parede externa norte, olhando para o sul (+Z).
      expect(tv.rot).toBe(0);
      expect(tv.z - FURNITURE_SIZES.nocWall.d / 2).toBeCloseTo(noc.rect.z + T_EXT / 2, 6);
      const seat = plan.spots.find((s) => s.kind === 'nocSeat')!;
      expect(facing(seat, tv.x, tv.z)).toBeGreaterThan(0.99);
      const extN = plan.walls.find((w) => w.exterior && lv(w) === 0 && w.normal[1] < 0)!;
      const half = FURNITURE_SIZES.nocWall.w / 2;
      for (const o of extN.openings) {
        const x0 = extN.a[0] + o.t0;
        const x1 = extN.a[0] + o.t1;
        expect(x1 <= tv.x - half || x0 >= tv.x + half, `${name}: janela atrás do telão`).toBe(true);
      }
    }
  });

  it('copa maior: segunda cafeteira, micro-ondas na bancada e mesa extra com grupo próprio', () => {
    const plan = buildFloorPlan(realisticInput());
    const lounge = plan.furniture.filter((f) => f.roomId === 'lounge');
    expect(lounge.filter((f) => f.type === 'coffeeMachine')).toHaveLength(2);
    expect(lounge.filter((f) => f.type === 'diningTable')).toHaveLength(2);
    const mw = lounge.find((f) => f.type === 'microwave')!;
    const counter = plan.furniture.find((f) => f.id === mw.attachedTo)!;
    expect(counter.type).toBe('kitchenCounter');
    expect(insideFootprint(counter, mw.x, mw.z)).toBe(true);
    // Itens que já existiam continuam com os mesmos ids.
    for (const id of ['lounge:kitchenCounter-0', 'lounge:kitchenCounter-1', 'lounge:coffeeMachine-0', 'lounge:diningTable-0', 'lounge:sofa-1', 'lounge:beanbag-1']) {
      expect(plan.furniture.some((f) => f.id === id), id).toBe(true);
    }
    expect(plan.spots.filter((s) => s.group === 'dining-2')).toHaveLength(4);
    expect(plan.spots.filter((s) => s.group === 'dining')).toHaveLength(4);
    const coffee = plan.spots.filter((s) => s.kind === 'coffee' && s.roomId === 'lounge');
    expect(new Set(coffee.map((s) => s.furnitureId)).size).toBe(2);
    // O 1º andar tem o próprio café (ida ao café prefere o mesmo andar).
    expect(plan.spots.filter((s) => s.kind === 'coffee' && lv(s) === 1).length).toBeGreaterThanOrEqual(1);
    expect(plan.spots.filter((s) => s.kind === 'water' && lv(s) === 1).length).toBeGreaterThanOrEqual(1);
  });
});

// ─── Suítes executivas ───────────────────────────────────────────────────────

/** Assinatura dos móveis de uma sala sem o prefixo do id da sala, o dono e o texto da placa. */
function roomFurniture(plan: FloorPlan, roomId: string): unknown[] {
  const strip = (id: string | undefined) => id?.slice(roomId.length);
  return plan.furniture
    .filter((f) => f.roomId === roomId)
    .map((f) => ({ id: strip(f.id), type: f.type, x: f.x, z: f.z, rot: f.rot, size: f.size, color: f.color, variant: f.variant, attachedTo: strip(f.attachedTo) }));
}

describe('suítes executivas', () => {
  const supOnly = (): OfficeInput => ({ ...realisticInput(), ceoName: undefined });
  const ceoOnly = (): OfficeInput => ({ ...realisticInput(), agents: realisticInput().agents.map((a) => ({ ...a, isSupervisor: false })) });

  it('CEO + supervisor: suíte do supervisor no térreo e Diretoria do CEO idêntica logo acima', () => {
    for (const input of [realisticInput(), bigInput(), edgeInput()]) {
      const plan = buildFloorPlan(input);
      const { sup } = roles(input);
      const coo = room(plan, 'coo');
      const ceo = room(plan, 'ceo');
      expect([coo.kind, lv(coo), ceo.kind, lv(ceo), ceo.label]).toEqual(['coo', 0, 'ceo', 1, 'Diretoria']);
      expect(ceo.rect).toEqual(coo.rect);
      // Mesma mobília, no mesmo lugar (só o dono da mesa e da cabeceira, a placa e o acabamento
      // da Diretoria mudam: couro marrom vira preto).
      const sameLeather = (list: unknown[]) => list.map((f) => ((f as FurnitureSpec).color === EXEC_LEATHER_BROWN ? { ...(f as FurnitureSpec), color: EXEC_LEATHER_BLACK } : f));
      expect(sameLeather(roomFurniture(plan, 'coo'))).toEqual(roomFurniture(plan, 'ceo'));
      const desk = (roomId: string) => plan.furniture.find((f) => f.roomId === roomId && f.type === 'ceoDesk')!;
      expect(desk('ceo').agentId).toBe(CEO_ID);
      expect(desk('coo').agentId).toBe(sup!.id);
      // Mesma mesa nas duas: ultrawide, Mac mini, teclado e mouse (variante do setup da Diretoria);
      // a mesa da sala da equipe continua a executiva comum.
      expect(plan.furniture.filter((f) => f.type === 'ceoDesk' && f.agentId === CEO_ID).map((f) => f.roomId)).toEqual(['ceo']);
      expect([desk('ceo').variant, desk('coo').variant]).toEqual([EXEC_SETUP_VARIANT, EXEC_SETUP_VARIANT]);
      for (const f of plan.furniture.filter((x) => x.type === 'ceoDesk' && x.roomId !== 'ceo' && x.roomId !== 'coo')) expect(f.variant, f.id).toBeUndefined();
      const plate = (roomId: string) => plan.furniture.find((f) => f.roomId === roomId && f.type === 'nameplate')!.label;
      expect(plate('coo')).toBe(sup!.name);
      expect(plate('ceo')).toMatch(/ · CEO$/);
      // Lugares: mesma posição; a mesa vira cooDesk do supervisor e a cabeceira privativa é dele.
      const spots = (roomId: string) =>
        plan.spots
          .filter((s) => s.roomId === roomId)
          .map((s) => ({ kind: s.kind === 'cooDesk' ? 'ceoDesk' : s.kind, x: s.x, z: s.z, rot: s.rot, approach: s.approach, owned: Boolean(s.agentId) }));
      expect(spots('coo')).toEqual(spots('ceo'));
      expect(plan.spots.find((s) => s.roomId === 'coo' && s.kind === 'cooDesk')?.agentId).toBe(sup!.id);
      expect(plan.spots.find((s) => s.roomId === 'ceo' && s.kind === 'ceoDesk')?.agentId).toBe(CEO_ID);
      expect(plan.spots.find((s) => s.roomId === 'coo' && s.kind === 'visitor' && s.agentId)?.group).toBe('coo-meeting');
      expect(plan.spots.find((s) => s.roomId === 'ceo' && s.kind === 'visitor' && s.agentId)?.group).toBe('ceo-meeting');
      // Divisória de vidro com porta nas duas, cada uma no próprio andar.
      const part = (id: string) => plan.walls.find((w) => w.id === id)!;
      const [p0, p1] = [part('coo-partition'), part('ceo-partition')];
      expect([lv(p0), lv(p1), p0.glass, p1.glass]).toEqual([0, 1, true, true]);
      expect([p1.a, p1.b, p1.openings]).toEqual([p0.a, p0.b, p0.openings]);
      expect(p0.openings.filter((o) => o.kind === 'door')).toHaveLength(1);
      // Janelas na parede externa norte das duas (o 1º andar repete a fachada).
      for (const level of [0, 1]) {
        const extN = plan.walls.find((w) => w.exterior && lv(w) === level && w.normal[1] < 0)!;
        const inSuite = extN.openings.filter((o) => o.kind === 'window' && extN.a[0] + o.t0 >= coo.rect.x && extN.a[0] + o.t1 <= coo.rect.x + CEO_ROOM_W);
        expect(inSuite.length, `janelas da suíte no andar ${level}`).toBeGreaterThan(0);
      }
      // Parede para o corredor com vidro nas duas.
      for (const level of [0, 1]) {
        const corr = plan.walls.find((w) => w.id.startsWith('corr-n') && lv(w) === level && w.a[0] <= coo.rect.x + 1 && w.b[0] >= coo.rect.x + CEO_ROOM_W - 1);
        expect(corr?.glass, `vidro do corredor no andar ${level}`).toBe(true);
      }
    }
  });

  it('casos: só CEO (Diretoria em cima), só supervisor (suíte embaixo), nenhum dos dois', () => {
    const only = buildFloorPlan(ceoOnly());
    expect(only.rooms.some((r) => r.kind === 'coo')).toBe(false);
    expect(lv(room(only, 'ceo'))).toBe(1);
    expect(room(only, 'ceo').rect.x).toBe(only.bounds.x);
    validatePlan(only, ceoOnly());

    const sup = buildFloorPlan(supOnly());
    expect(sup.rooms.some((r) => r.kind === 'ceo')).toBe(false);
    expect(sup.deskByAgent[CEO_ID]).toBeUndefined();
    expect(room(sup, 'coo').rect).toEqual({ x: sup.bounds.x, z: sup.bounds.z, w: CEO_ROOM_W, d: BAND_D });
    // Sem CEO a cabeceira da reunião geral fica livre.
    expect(sup.spots.find((s) => s.group === MEETING_HEAD_GROUP)?.agentId).toBeUndefined();
    validatePlan(sup, supOnly());
    validateNav(sup);

    const none = buildFloorPlan(noCeoInput());
    expect(none.rooms.some((r) => r.kind === 'ceo' || r.kind === 'coo')).toBe(false);
  });

  it('largura da suíte fixa: a igualação das faixas nunca a alarga nem infla setor', () => {
    const base = realisticInput();
    for (let n = 0; n <= 14; n++) {
      for (const sortOrder of [-1, 9]) {
        const input: OfficeInput = {
          ...base,
          sectors: [...base.sectors, { id: 's-novo', name: 'Novo setor', color: '#336699', sortOrder }],
          agents: [...base.agents, ...team('novo', 's-novo', n)],
        };
        const plan = buildFloorPlan(input);
        const tag = `+${n} (${sortOrder})`;
        expect(room(plan, 'coo').rect.w, tag).toBe(CEO_ROOM_W);
        expect(room(plan, 'ceo').rect.w, tag).toBe(CEO_ROOM_W);
        for (const r of plan.rooms.filter((x) => x.kind === 'sector' && x.sectorId)) {
          const members = input.agents.filter((a) => a.sectorId === r.sectorId && !a.isSupervisor).length;
          expect(r.rect.w, `${tag} ${r.id}`).toBeLessThanOrEqual(Math.max(5.0, Math.ceil(members / 2) * 2.1 + 2.0) + EPS);
        }
        // Faixas iguais e espaço colaborativo do norte nunca é um nicho ao lado da suíte.
        const north = plan.rooms.find((x) => x.id === 'team-open' && lv(x) === 0 && x.rect.z < 0);
        if (north) expect(north.rect.w, tag).toBeGreaterThanOrEqual(5.0 - EPS);
      }
    }
  });

  it('setor do supervisor aponta para a suíte; supervisor extra sem sala de setor, para a sala da equipe', () => {
    const input = edgeInput();
    input.agents.push(agent('sup-3', 'Beta', 'sem-sala', { isSupervisor: true }));
    input.sectors.push({ id: 'sem-sala', name: 'Projetos', color: '#334455', sortOrder: 7 });
    const plan = buildFloorPlan(input);
    expect(plan.roomBySector.g).toBe('coo');
    expect(plan.roomBySector['sem-sala']).toBe('coo-team');
    validatePlan(plan, dedupe(input));
  });

  it('toda cadeira das suítes é executiva: pretas na mesa privativa, marrons na mesa do dono e nas visitas (pretas na Diretoria)', () => {
    for (const input of [realisticInput(), edgeInput()]) {
      const plan = buildFloorPlan(input);
      for (const roomId of ['coo', 'ceo']) {
        const inRoom = plan.furniture.filter((f) => f.roomId === roomId);
        const chairs = inRoom.filter((f) => f.type === 'execChair' || f.type === 'meetingChair' || f.type === 'deskChair' || f.type === 'diningChair' || f.type === 'barStool');
        for (const c of chairs) expect(c.type, c.id).toBe('execChair');
        const table = inRoom.find((f) => f.type === 'meetingTable')!;
        const desk = inRoom.find((f) => f.type === 'ceoDesk')!;
        const atTable = chairs.filter((c) => c.attachedTo === table.id);
        const atDesk = chairs.filter((c) => c.attachedTo === desk.id);
        expect([atTable.length, atDesk.length, chairs.length], roomId).toEqual([7, 3, 10]);
        // Diretoria do CEO com acabamento preto: o couro da mesa também é preto.
        const deskLeather = roomId === 'ceo' && CEO_SUITE_FINISH === 'black' ? EXEC_LEATHER_BLACK : EXEC_LEATHER_BROWN;
        for (const c of atTable) expect(c.color, c.id).toBe(EXEC_LEATHER_BLACK);
        for (const c of atDesk) expect(c.color, c.id).toBe(deskLeather);
        // Lugares da mesa privativa: um por cadeira preta (cabeceira do dono incluída).
        const meeting = plan.spots.filter((x) => x.roomId === roomId && x.group === `${roomId}-meeting`);
        expect(meeting).toHaveLength(7);
        for (const sp of meeting) expect(plan.furniture.find((f) => f.id === sp.furnitureId)?.color, sp.id).toBe(EXEC_LEATHER_BLACK);
        // Visitas sentadas na frente da mesa, de frente para o dono, cada uma na sua cadeira marrom.
        const owner = plan.spots.find((x) => x.roomId === roomId && (x.kind === 'ceoDesk' || x.kind === 'cooDesk'))!;
        const visits = plan.spots.filter((x) => x.roomId === roomId && x.kind === 'visitor' && x.group === `${roomId}-desk`);
        expect(visits).toHaveLength(2);
        for (const v of visits) {
          expect(v.pose, v.id).toBe('sit');
          expect(Math.sin(v.rot) * (owner.x - v.x) + Math.cos(v.rot) * (owner.z - v.z), v.id).toBeGreaterThan(1.2);
          expect(plan.furniture.find((f) => f.id === v.furnitureId)?.color, v.id).toBe(deskLeather);
        }
      }
      // Reunião geral e sala da equipe continuam como eram (executivas sem cor própria; visitas de reunião).
      for (const c of plan.furniture.filter((f) => f.roomId === 'meeting' && f.type === 'execChair')) expect(c.color, c.id).toBeUndefined();
      const team = plan.furniture.filter((f) => f.roomId === 'coo-team');
      for (const c of team.filter((f) => f.type === 'execChair')) expect(c.color, c.id).toBeUndefined();
      if (team.length > 0) expect(team.some((f) => f.type === 'meetingChair')).toBe(true);
    }
  });
});

// ─── Reunião geral ───────────────────────────────────────────────────────────

describe('reunião geral', () => {
  it('uma cadeira executiva por colaborador nas laterais (8 a 32), cabeceira do CEO à esquerda', () => {
    for (const [name, make] of [...COMPOSITIONS, ['só supervisor', () => ({ ...realisticInput(), ceoName: undefined })] as [string, () => OfficeInput]]) {
      const input = make();
      const plan = buildFloorPlan(input);
      const { hasCeo, staff } = roles(input);
      const meeting = room(plan, 'meeting');
      const inRoom = plan.furniture.filter((f) => f.roomId === 'meeting');
      const tables = inRoom.filter((f) => f.type === 'meetingTable');
      expect(tables, name).toHaveLength(1);
      const table = tables[0];
      const chairs = inRoom.filter((f) => f.type === 'execChair' || f.type === 'meetingChair' || f.type === 'deskChair' || f.type === 'diningChair');
      for (const c of chairs) {
        expect(c.type, `${name}: ${c.id}`).toBe('execChair');
        expect(c.attachedTo, `${name}: ${c.id}`).toBe(table.id);
      }
      const seats = plan.spots.filter((s) => s.roomId === 'meeting' && s.kind === 'meeting');
      const head = seats.filter((s) => s.group === MEETING_HEAD_GROUP);
      const sides = seats.filter((s) => s.group === 'meeting');
      expect(head, name).toHaveLength(1);
      expect(sides.length, name).toBe(Math.min(MEETING_MAX_SEATS, Math.max(MEETING_MIN_SEATS, staff.length)));
      expect(chairs.length, name).toBe(seats.length);
      for (const s of seats) expect(plan.furniture.find((f) => f.id === s.furnitureId)?.type, s.id).toBe('execChair');
      // Cabeceira: na ponta oeste da mesa (esquerda na vista padrão), olhando para leste; do CEO.
      const tb = footprintBox(table)!;
      expect(head[0].x, name).toBeLessThan(tb.x0);
      expect(Math.abs(head[0].z - table.z), name).toBeLessThan(EPS);
      expect(Math.sin(head[0].rot), name).toBeCloseTo(1, 6);
      expect(head[0].agentId, name).toBe(hasCeo ? CEO_ID : undefined);
      // Laterais: dos dois lados da mesa, olhando para ela, ao longo do comprimento, sem sobrepor.
      const north = sides.filter((s) => s.z < table.z);
      const south = sides.filter((s) => s.z > table.z);
      expect(north.length + south.length).toBe(sides.length);
      expect(Math.abs(north.length - south.length), name).toBeLessThanOrEqual(1);
      for (const s of sides) {
        expect(s.x, s.id).toBeGreaterThan(tb.x0);
        expect(s.x, s.id).toBeLessThan(tb.x1);
        expect(Math.cos(s.rot) * Math.sign(table.z - s.z), s.id).toBeCloseTo(1, 6);
      }
      for (const row of [north, south]) {
        const xs = row.map((s) => s.x).sort((a, b) => a - b);
        for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1], name).toBeCloseTo(MEETING_SEAT_PITCH, 6);
        // Quem tem menos cadeiras deixa vaga a ponta leste, não a da cabeceira.
        if (row.length > 0) expect(xs[0], name).toBeCloseTo(Math.min(...sides.map((s) => s.x)), 6);
      }
      // A sala cresce para caber a mesa (largura mínima = a de antes).
      expect(meeting.rect.w, name).toBeCloseTo(meetingRoomWidth(sides.length), 6);
      expect(meeting.rect.w, name).toBeGreaterThanOrEqual(MEETING_W);
      expect(tb.x0 - meeting.rect.x, name).toBeGreaterThan(1.5);
      expect(meeting.rect.x + meeting.rect.w - tb.x1, name).toBeGreaterThan(1.5);

      // Telão na parede oeste, atrás da cabeceira (parede do fundo na vista padrão, à vista no
      // corte), olhando para a mesa, quase a parede toda e acima do encosto da cabeceira.
      const tvs = inRoom.filter((f) => f.type === 'tvScreen');
      expect(tvs, name).toHaveLength(1);
      const tv = tvs[0];
      const wallLen = BAND_D - T_EXT / 2 - T_INT / 2;
      expect(Math.sin(tv.rot), name).toBeCloseTo(1, 6);
      expect(tv.x - FURNITURE_SIZES.tvScreen.d / 2, name).toBeCloseTo(meeting.rect.x + T_INT / 2, 6);
      expect(tv.x, name).toBeLessThan(head[0].x);
      expect(Math.abs(tv.z - head[0].z), name).toBeLessThan(0.05);
      expect(tv.size!.w, name).toBeCloseTo(Math.floor((wallLen - MEETING_TV_MARGIN) * 20 + 1e-6) / 20, 6);
      expect(tv.size!.w, name).toBeGreaterThan(5.5);
      const tvH = tv.size!.h ?? 0;
      expect(tvH).toBe(MEETING_TV_H);
      expect(isVideoWall(tv), name).toBe(true);
      expect(tvMount(tvH), name).toBeCloseTo(MEETING_TV_BOTTOM, 6);
      expect(tvMount(tvH) + tvH, name).toBeLessThanOrEqual(WALL_INT_H - 0.1 + 1e-9);
      expect(tvMount(tvH), name).toBeGreaterThan(FURNITURE_SIZES.execChair.h - 0.1);
      // Cabe na parede (sobra nas duas pontas) e não cruza porta nem janela dela.
      const zFaceN = meeting.rect.z + T_INT / 2;
      const zFaceS = meeting.rect.z + meeting.rect.d - T_EXT / 2;
      expect(tv.z - tv.size!.w / 2, name).toBeGreaterThan(zFaceN + 0.5);
      expect(tv.z + tv.size!.w / 2, name).toBeLessThan(zFaceS - 0.5);
      const west = plan.walls.find((w) => lv(w) === 0 && w.a[0] === w.b[0] && Math.abs(w.a[0] - meeting.rect.x) < EPS && w.a[1] > 0)!;
      expect(west, name).toBeDefined();
      for (const o of west.openings) {
        const z0 = Math.min(west.a[1], west.b[1]) + o.t0;
        const z1 = Math.min(west.a[1], west.b[1]) + o.t1;
        expect(z1 <= tv.z - tv.size!.w / 2 || z0 >= tv.z + tv.size!.w / 2, `${name}: ${o.kind} atrás do telão`).toBe(true);
      }
      // Quem apresenta fica ao lado do telão, olhando para a mesa, longe da cabeceira e da porta.
      const host = plan.spots.filter((s) => s.roomId === 'meeting' && s.kind === 'meetingHost');
      expect(host, name).toHaveLength(1);
      expect(host[0].x, name).toBeLessThan(tb.x0);
      expect(host[0].x - tv.x, name).toBeLessThan(0.8);
      expect(Math.sin(host[0].rot), name).toBeCloseTo(1, 6);
      expect(Math.hypot(host[0].x - head[0].x, host[0].z - head[0].z), name).toBeGreaterThan(1.2);
      expect(Math.hypot(host[0].x - head[0].approach![0], host[0].z - head[0].approach![1]), name).toBeGreaterThan(1.2);
      const doors = plan.walls
        .filter((w) => w.id.startsWith('corr-s') && lv(w) === 0)
        .flatMap((w) => w.openings.filter((o) => o.kind === 'door').map((o) => [w.a[0] + o.t0, w.a[0] + o.t1] as const))
        .filter(([x0, x1]) => x0 >= meeting.rect.x - EPS && x1 <= meeting.rect.x + meeting.rect.w + EPS);
      expect(doors, name).toHaveLength(1);
      expect(doors[0][0] - host[0].x, `${name}: quem apresenta longe da porta`).toBeGreaterThan(2);
      // Nada bloqueante (vaso, móvel) na frente da tela.
      for (const f of inRoom.filter((x) => x.footprint)) {
        const fb = footprintBox(f)!;
        if (fb.z1 > tv.z - tv.size!.w / 2 && fb.z0 < tv.z + tv.size!.w / 2) expect(fb.x0, f.id).toBeGreaterThan(tv.x + 0.15);
      }
      // Quadro branco foi para a parede leste.
      const board = inRoom.find((f) => f.type === 'whiteboard')!;
      expect(board.x, name).toBeGreaterThan(tb.x1);
    }
  });

  it('tamanhos: vazia = sala e mesa de antes; 19 pessoas ≈ 9–10 por lado; 36 pessoas no teto de 32', () => {
    const size = (input: OfficeInput) => {
      const plan = buildFloorPlan(input);
      const table = plan.furniture.find((f) => f.roomId === 'meeting' && f.type === 'meetingTable')!;
      return { w: room(plan, 'meeting').rect.w, table: table.size!.w, seats: plan.spots.filter((s) => s.roomId === 'meeting' && s.kind === 'meeting').length };
    };
    expect(size({ companyName: 'Vazia', agents: [], sectors: [] })).toEqual({ w: MEETING_W, table: 3.6, seats: MEETING_MIN_SEATS + 1 });
    expect(size(realisticInput())).toEqual({ w: 11.8, table: 8.4, seats: 19 + 1 });
    expect(size(bigInput())).toEqual({ w: 16.6, table: 13.2, seats: MEETING_MAX_SEATS + 1 });
    expect(meetingRoomWidth(MEETING_MIN_SEATS)).toBe(MEETING_W);
  });
});

// ─── 1º andar: convivência ───────────────────────────────────────────────────

describe('convivência do 1º andar', () => {
  it('no máximo 2 por faixa, tipos alternados, rótulos únicos sem número e lugares espalhados pela largura', () => {
    for (const [name, make] of COMPOSITIONS) {
      const plan = buildFloorPlan(make());
      const grids = NavGrid.forLevels(plan);
      const leisure = plan.rooms.filter((r) => LEISURE_ROOM.test(r.id));
      expect(leisure.length, name).toBeGreaterThan(0);
      expect(leisure.length, name).toBeLessThanOrEqual(4);
      for (const r of leisure) {
        expect(lv(r)).toBe(1);
        const reading = r.id.startsWith('reading');
        expect(['Espaço de leitura', 'Biblioteca', 'Área de descompressão', 'Sala de descanso'], r.id).toContain(r.label);
        expect(r.label === 'Espaço de leitura' || r.label === 'Biblioteca', r.id).toBe(reading);
        const seats = plan.spots.filter((s) => s.roomId === r.id && s.pose === 'sit');
        expect(seats.length, `${name}: ${r.id}`).toBeGreaterThanOrEqual(reading ? 2 : 4);
        for (const s of seats) expect(reading ? ['armchair'] : ['sofa', 'beanbag'], s.id).toContain(s.kind);
        // Sem chão vazio: lugares nas duas pontas e nenhum vão grande entre eles.
        const xs = [...new Set(seats.map((s) => Math.round(s.x * 10) / 10))].sort((a, b) => a - b);
        expect(xs[0] - r.rect.x, `${name}: ${r.id} oeste`).toBeLessThan(3.2);
        expect(r.rect.x + r.rect.w - xs[xs.length - 1], `${name}: ${r.id} leste`).toBeLessThan(3.2);
        for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1], `${name}: ${r.id}`).toBeLessThan(3.0);
        // Lugares alcançáveis da chegada da escada.
        for (const s of seats) expect(grids[1].findPath(anchorOf(plan, 1), s.approach!), s.id).not.toBeNull();
      }
    }
  });
});

// ─── Sub-setores, departamento e infra na sala de servidores ────────────────

/** Organograma de dez/2026: Dev + QA, Comercial + Produto, Infra & Segurança nos servidores. */
const ORG_SECTORS: OfficeSector[] = [
  { id: 'o-gestao', name: 'Gestão', color: '#6B8F5E', sortOrder: 0 },
  { id: 'o-dev', name: 'Desenvolvimento', color: '#6366f1', sortOrder: 1 },
  { id: 'o-qa', name: 'QA · Testes', color: '#f97316', sortOrder: 2, parentId: 'o-dev' },
  { id: 'o-infra', name: 'Infra & Segurança', color: '#0ea5e9', sortOrder: 3 },
  { id: 'o-dados', name: 'Dados & BI', color: '#eab308', sortOrder: 4 },
  { id: 'o-comercial', name: 'Comercial', color: '#3b82f6', sortOrder: 5 },
  { id: 'o-produto', name: 'Produto', color: '#ec4899', sortOrder: 6, parentId: 'o-comercial' },
  { id: 'o-suporte', name: 'Suporte', color: '#8b5cf6', sortOrder: 7 },
  { id: 'o-cliente', name: 'Cliente · Atendimento', color: '#14b8a6', sortOrder: 8 },
  { id: 'o-receita', name: 'Receita · Crescimento', color: '#10b981', sortOrder: 9 },
  { id: 'o-gov', name: 'Governança', color: '#64748b', sortOrder: 10 },
  { id: 'o-mkt', name: 'Amanda Lima MKT', color: '#6B8F5E', sortOrder: 11 },
];

function orgInput(): OfficeInput {
  return {
    companyName: 'Thribus Tech',
    ceoName: 'Charles',
    sectors: ORG_SECTORS,
    agents: [
      agent('a-buk', 'Bukowiski', 'o-gestao', { isSupervisor: true }),
      ...team('dev', 'o-dev', 2),
      ...team('qa', 'o-qa', 1),
      ...team('infra', 'o-infra', 2),
      ...team('dados', 'o-dados', 2),
      ...team('com', 'o-comercial', 6),
      ...team('pm', 'o-produto', 1),
      ...team('sup', 'o-suporte', 5),
      ...team('cli', 'o-cliente', 3),
      ...team('rec', 'o-receita', 3),
      ...team('gov', 'o-gov', 1),
      ...team('mkt', 'o-mkt', 2),
    ],
  };
}

describe('sub-setores e infra na sala de servidores', () => {
  const sectorRoom = (plan: FloorPlan, sectorId: string) => room(plan, `sector-${sectorId}`);
  /** Parede entre duas salas vizinhas da mesma faixa (no x da divisa). */
  const between = (plan: FloorPlan, a: RoomSpec, b: RoomSpec) =>
    plan.walls.find((w) => !w.exterior && lv(w) === 0 && w.a[0] === w.b[0] && Math.abs(w.a[0] - (a.rect.x + a.rect.w)) < EPS && Math.abs(w.a[0] - b.rect.x) < EPS && Math.min(w.a[1], w.b[1]) >= a.rect.z - EPS && Math.max(w.a[1], w.b[1]) <= a.rect.z + a.rect.d + EPS);

  it('planta válida e navegável com o organograma novo', () => {
    const input = orgInput();
    const plan = buildFloorPlan(input);
    validatePlan(plan, input);
    validateNav(plan);
  });

  it('sub-setor fica colado a leste do pai, na mesma faixa, com divisória de vidro e porta perto do corredor', () => {
    const plan = buildFloorPlan(orgInput());
    for (const [parentId, childId] of [
      ['o-dev', 'o-qa'],
      ['o-comercial', 'o-produto'],
    ]) {
      const parent = sectorRoom(plan, parentId);
      const child = sectorRoom(plan, childId);
      expect(child.rect.z, childId).toBe(parent.rect.z);
      expect(child.rect.x, childId).toBeCloseTo(parent.rect.x + parent.rect.w, 6);
      // Mesmo piso e pintura: parece uma sala só, dividida.
      expect([child.floor, child.paint], childId).toEqual([parent.floor, parent.paint]);
      const wall = between(plan, parent, child);
      expect(wall, `divisória ${parentId} | ${childId}`).toBeDefined();
      expect(wall!.glass, childId).toBe(true);
      const doors = wall!.openings.filter((o) => o.kind === 'door');
      expect(doors).toHaveLength(1);
      expect(doors[0].t1 - doors[0].t0).toBeCloseTo(1.0, 6);
      // Porta na ponta do corredor (faixa norte: corredor em z maior; sul: em z menor).
      const north = parent.rect.z < 0;
      const z0 = Math.min(wall!.a[1], wall!.b[1]);
      const doorMid = z0 + (doors[0].t0 + doors[0].t1) / 2;
      const corrZ = north ? parent.rect.z + BAND_D : parent.rect.z;
      expect(Math.abs(doorMid - corrZ), childId).toBeLessThan(2.0);
      // Cada sala continua com a própria porta para o corredor e o próprio setor.
      expect(plan.roomBySector[childId]).toBe(child.id);
    }
    // Divisória comum (parede cheia) entre setores sem parentesco.
    const dados = sectorRoom(plan, 'o-dados');
    const next = plan.rooms.find((r) => lv(r) === 0 && r.rect.z === dados.rect.z && Math.abs(r.rect.x - (dados.rect.x + dados.rect.w)) < EPS)!;
    expect(between(plan, dados, next)?.glass ?? false).toBe(false);
  });

  it('setor com sub-setor é departamento: sala grande com mesas vagas e lugar só para quem existe', () => {
    const plan = buildFloorPlan(orgInput());
    for (const [sectorId, members] of [
      ['o-dev', 2],
      ['o-comercial', 6],
    ] as const) {
      const r = sectorRoom(plan, sectorId);
      expect(r.rect.w, sectorId).toBeCloseTo(sectorRoomWidth(DEPARTMENT_MIN_SEATS), 6);
      expect(plan.furniture.filter((f) => f.roomId === r.id && f.type === 'desk'), sectorId).toHaveLength(DEPARTMENT_MIN_SEATS);
      const deskSpots = plan.spots.filter((s) => s.roomId === r.id && s.kind === 'desk');
      expect(deskSpots, sectorId).toHaveLength(members);
      for (const s of deskSpots) expect(s.agentId, s.id).toBeDefined();
    }
    // Desenvolvimento tem o ambiente escuro da tecnologia (e o QA herda).
    expect(sectorRoom(plan, 'o-dev').paint).toBe('#1A1C1E');
    expect(sectorRoom(plan, 'o-qa').paint).toBe('#1A1C1E');
  });

  it('infra & segurança senta na sala de servidores, que alarga com as mesas', () => {
    const input = orgInput();
    const plan = buildFloorPlan(input);
    expect(plan.rooms.some((r) => r.id === 'sector-o-infra')).toBe(false);
    expect(plan.roomBySector['o-infra']).toBe('noc');
    const noc = room(plan, 'noc');
    expect(noc).toMatchObject({ kind: 'noc', label: 'Servidores · Infra & Segurança', sectorId: 'o-infra', accent: '#0ea5e9' });
    expect(noc.rect.w).toBeCloseTo(NOC_W + nocDesksWidth(2), 6);
    for (const a of input.agents.filter((x) => x.sectorId === 'o-infra')) {
      const spot = plan.spots.find((s) => s.id === plan.deskByAgent[a.id])!;
      expect([spot.kind, spot.roomId], a.id).toEqual(['desk', 'noc']);
    }
    // O equipamento continua lá: telão, console livre e racks.
    const inNoc = plan.furniture.filter((f) => f.roomId === 'noc');
    for (const t of ['nocWall', 'consoleDesk', 'serverRack'] as const) expect(inNoc.some((f) => f.type === t), t).toBe(true);
    expect(plan.spots.some((s) => s.roomId === 'noc' && s.kind === 'nocSeat' && !s.agentId)).toBe(true);
    // Sem setor de infra a sala é a de sempre.
    const plain = buildFloorPlan(realisticInput());
    expect(room(plain, 'noc')).toMatchObject({ label: 'Sala de servidores', accent: '#8CC47A' });
    expect(room(plain, 'noc').rect.w).toBeCloseTo(NOC_W, 6);
  });

  it('sub-setor sem pai na planta (pai sem gente, pai inexistente ou neto) vira sala comum', () => {
    const base = orgInput();
    const sectors: OfficeSector[] = [
      ...base.sectors,
      { id: 'o-vazio', name: 'Setor vazio', color: '#999999', sortOrder: 12 },
      { id: 'o-orfao', name: 'Órfão', color: '#888888', sortOrder: 13, parentId: 'o-vazio' },
      { id: 'o-neto', name: 'Neto', color: '#777777', sortOrder: 14, parentId: 'o-qa' },
      { id: 'o-fantasma', name: 'Fantasma', color: '#666666', sortOrder: 15, parentId: 'nao-existe' },
      { id: 'o-auto', name: 'Auto', color: '#555555', sortOrder: 16, parentId: 'o-auto' },
    ];
    const input: OfficeInput = {
      ...base,
      sectors,
      agents: [...base.agents, ...team('orf', 'o-orfao', 2), ...team('neto', 'o-neto', 1), ...team('fan', 'o-fantasma', 1), ...team('auto', 'o-auto', 1)],
    };
    const plan = buildFloorPlan(input);
    validatePlan(plan, input);
    for (const id of ['o-orfao', 'o-neto', 'o-fantasma', 'o-auto']) {
      const r = sectorRoom(plan, id);
      const westWall = plan.walls.find((w) => !w.exterior && lv(w) === 0 && w.a[0] === w.b[0] && Math.abs(w.a[0] - r.rect.x) < EPS && Math.min(w.a[1], w.b[1]) >= r.rect.z - EPS && Math.max(w.a[1], w.b[1]) <= r.rect.z + r.rect.d + EPS);
      expect(westWall?.glass ?? false, id).toBe(false);
    }
  });

  it('Diretoria do CEO com móveis pretos; a suíte do supervisor continua como era', () => {
    const plan = buildFloorPlan(orgInput());
    const black = (roomId: string) => plan.furniture.filter((f) => f.roomId === roomId && f.finish === 'black').map((f) => f.type);
    expect(CEO_SUITE_FINISH).toBe('black');
    expect(new Set(black('ceo'))).toEqual(new Set(['bookshelf', 'ceoDesk', 'execChair', 'sofa', 'coffeeTable', 'floorLamp', 'meetingTable', 'cabinet']));
    expect(black('coo')).toEqual([]);
    // Planta, tapete, TV e placa não são "móveis" do acabamento.
    for (const f of plan.furniture.filter((x) => x.roomId === 'ceo' && ['rug', 'plantLarge', 'plantSmall', 'tvScreen', 'nameplate'].includes(x.type))) expect(f.finish, f.id).toBeUndefined();
  });
});
