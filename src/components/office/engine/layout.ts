/**
 * Planta do Escritório 3D (módulo puro, sem three/DOM). Especificação: docs/ESCRITORIO-3D.md, "Planta".
 *
 * Prédio retangular centrado na origem: faixa norte de salas (z menores, fundo), corredor
 * leste-oeste, faixa sul de salas (frente, entrada principal na recepção) e, a leste, o
 * Lounge & Café ocupando a profundidade toda, aberto para o corredor. Terraço (deck) fora do
 * prédio a leste do lounge; jardim em volta.
 *
 * Determinística: mesma entrada → mesma planta (nada de Math.random; variações vêm do hash dos ids).
 *
 * Convenções (types.ts): X leste, Z sul. Móvel rot 0 = frente para +Z; Spot.rot = yaw para onde o
 * personagem olha (0 = +Z, PI/2 = +X). Mesa/mesa executiva: frente = lado de quem senta (monitor no
 * fundo). Balcão da recepção: frente = lado das visitas. Itens de parede: fundo encostado na face
 * interna da parede.
 */
import { CEO_ID } from './types';
import type {
  FloorKind,
  FloorPlan,
  FurnitureSpec,
  FurnitureType,
  OfficeAgent,
  OfficeInput,
  OfficeSector,
  Opening,
  OpeningKind,
  Rect,
  RoomKind,
  RoomSpec,
  Spot,
  SpotKind,
  SpotPose,
  Vec2,
  WallSpec,
} from './types';
import { FURNITURE_SIZES, SEAT_Y, blockingFootprint } from './furniture-sizes';

// ─── Escala ──────────────────────────────────────────────────────────────────

export const WALL_EXT_H = 2.6;
export const WALL_INT_H = 2.5;
export const T_EXT = 0.18;
export const T_INT = 0.12;
export const CORRIDOR_D = 2.4;
export const BAND_D = 7.0;
export const DOOR_W = 1.0;
export const ENTRY_W = 1.8;
export const WINDOW_W = 1.6;
export const SILL = 0.8;
export const WIN_TOP = 2.2;
export const LOUNGE_W = 10.5;

export const CEO_ROOM_W = 10.5;
/** Largura antiga da Diretoria, usada só na distribuição dos setores pelas faixas. */
const CEO_ASSIGN_W = 5.5;
/** Onde a divisória de vidro corta a Diretoria (m a partir da parede oeste). */
export const CEO_SPLIT_U = 5.4;
export const COO_ROOM_MIN_W = 5.0;
export const RECEPTION_W = 6.0;
export const MEETING_W = 7.0;
export const BATHROOM_W = 3.6;
/**
 * Salas fixas que não entram na escolha de faixa dos setores (assignW 0).
 * NOC + estúdio = auditório + jogos: as duas faixas ganham a mesma largura, então
 * o espaço colaborativo, a recepção e a Diretoria ficam do tamanho de antes e a
 * decoração salva nelas continua no lugar.
 */
export const NOC_W = 7.5;
export const STUDIO_W = 8.0;
export const AUDITORIUM_W = 8.5;
export const GAME_W = 7.0;
export const SECTOR_MIN_W = 5.0;
/** Sala de uma pessoa só em setores de apoio (jurídico/governança/contabilidade). */
export const COMPACT_ROOM_W = 3.8;
const COMPACT_SECTOR = /jur[ií]dic|governan|legal|contab|compliance/i;
/** Setores de tecnologia ganham ambiente escuro (paredes pretas). */
const DARK_SECTOR = /tecnolog|\btech\b|\bti\b|engenharia|devops|infra/i;
const DARK_PAINT = '#1A1C1E';
export const ISLAND_PITCH = 2.1;
export const TERRACE_W = 6.0;
export const TERRACE_D = 10.0;
/** Profundidade total do prédio (norte + corredor + sul). */
export const BUILDING_D = BAND_D * 2 + CORRIDOR_D;
/** Jardim em volta do prédio (m). */
export const SITE_MARGIN = { north: 6, west: 6, eastBeyondTerrace: 8, south: 10 } as const;

/** Largura da sala de setor para n colaboradores (ilhas de 2 mesas, passo 2.1 m). */
export function sectorRoomWidth(n: number): number {
  return Math.max(SECTOR_MIN_W, Math.ceil(n / 2) * ISLAND_PITCH + 2.0);
}

// ─── Utilidades puras ────────────────────────────────────────────────────────

// Cópias locais de palette.ts: aquele módulo importa three e este precisa rodar em node.
const C = {
  sage: '#6B8F5E',
  sageBright: '#8CC47A',
  sageDeep: '#3F5A36',
  sageMist: '#A9BFA0',
  forest: '#142014',
  gold: '#C6A45A',
  sand: '#D9CFBA',
  concrete: '#A7A39A',
} as const;

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function safeHex(hex: string | null | undefined, fallback: string = C.sage): string {
  if (!hex) return fallback;
  const h = hex.trim().startsWith('#') ? hex.trim() : `#${hex.trim()}`;
  return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(h) ? h : fallback;
}

const EPS = 1e-6;
const HALF_PI = Math.PI / 2;
const FS = FURNITURE_SIZES;

function r4(n: number): number {
  const v = Math.round(n * 1e4) / 1e4;
  return v === 0 ? 0 : v;
}

/** Normaliza para (-PI, PI] e encaixa em múltiplos de PI/4 quando a diferença é só ruído. */
function normAngle(a: number): number {
  let r = a % (Math.PI * 2);
  if (r > Math.PI) r -= Math.PI * 2;
  if (r <= -Math.PI) r += Math.PI * 2;
  const q = Math.round(r / (Math.PI / 4));
  if (Math.abs(r - q * (Math.PI / 4)) < 1e-9) r = q * (Math.PI / 4);
  if (r <= -Math.PI + 1e-12) r = Math.PI;
  return r === 0 ? 0 : r;
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function byName(a: OfficeAgent, b: OfficeAgent): number {
  return cmp(a.name, b.name) || cmp(a.id, b.id);
}

function isHuman(a: OfficeAgent): boolean {
  return a.human === true || a.id === CEO_ID;
}

function sortKey(s: OfficeSector): number {
  return Number.isFinite(s.sortOrder) ? s.sortOrder : 0;
}

// ─── Acúmulo de móveis e spots ───────────────────────────────────────────────

/** Onde procurar o ponto de aproximação: direção/distância preferidas (assento) ou o próprio spot. */
export type ApproachPref = { dir: number; dist: number } | 'self';

interface PendingSpot {
  spot: Spot;
  pref: ApproachPref;
  region: Rect;
}

interface FurnitureExtra {
  color?: string;
  label?: string;
  agentId?: string;
  size?: { w: number; d: number; h?: number };
  attachedTo?: string;
  /** Id fixo em vez do sequencial (jardim: ligado à posição, não à ordem de geração). */
  id?: string;
}

interface SpotExtra {
  agentId?: string;
  group?: string;
  furnitureId?: string;
}

class PlanBuilder {
  readonly furniture: FurnitureSpec[] = [];
  readonly spots: Spot[] = [];
  readonly pending: PendingSpot[] = [];
  private readonly seq = new Map<string, number>();

  private nextId(prefix: string): string {
    const n = this.seq.get(prefix) ?? 0;
    this.seq.set(prefix, n + 1);
    return `${prefix}-${n}`;
  }

  add(roomId: string, type: FurnitureType, x: number, z: number, rot: number, extra: FurnitureExtra = {}): FurnitureSpec {
    const spec: FurnitureSpec = { id: extra.id ?? this.nextId(`${roomId}:${type}`), type, x: r4(x), z: r4(z), rot: normAngle(rot), roomId };
    if (extra.color) spec.color = extra.color;
    if (extra.label) spec.label = extra.label;
    if (extra.agentId) spec.agentId = extra.agentId;
    if (extra.size) spec.size = { ...extra.size };
    const fp = blockingFootprint(type, extra.size);
    if (fp) spec.footprint = fp;
    if (extra.attachedTo) spec.attachedTo = extra.attachedTo;
    this.furniture.push(spec);
    return spec;
  }

  spot(
    roomId: string,
    region: Rect,
    kind: SpotKind,
    x: number,
    z: number,
    rot: number,
    pose: SpotPose,
    seatY: number | undefined,
    pref: ApproachPref,
    extra: SpotExtra = {},
  ): Spot {
    const spot: Spot = { id: this.nextId(`${roomId}.${kind}`), kind, x: r4(x), z: r4(z), rot: normAngle(rot), pose, roomId };
    if (pose === 'sit') spot.seatY = seatY ?? SEAT_Y;
    if (extra.agentId) spot.agentId = extra.agentId;
    if (extra.group) spot.group = extra.group;
    if (extra.furnitureId) spot.furnitureId = extra.furnitureId;
    this.spots.push(spot);
    this.pending.push({ spot, pref, region });
    return spot;
  }
}

// ─── Referencial local de sala ───────────────────────────────────────────────

/**
 * Referencial da sala: u ao longo de X (oeste → leste, 0 = eixo da parede oeste), v a partir da
 * parede do fundo (0 = eixo da parede externa) rumo ao corredor. Na faixa sul o eixo v aponta
 * para -Z, então a mesma receita serve às duas faixas. Rotação local r: 0 = olhando para o
 * corredor (+v), PI/2 = leste (+u).
 */
interface Frame {
  id: string;
  rect: Rect;
  /** true: v cresce com Z (faixa norte e salas em coordenadas de mundo). */
  forward: boolean;
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  accent: string;
}

function fpos(f: Frame, u: number, v: number): Vec2 {
  return [f.rect.x + u, f.forward ? f.rect.z + v : f.rect.z + f.rect.d - v];
}

function frot(f: Frame, r: number): number {
  return f.forward ? r : Math.PI - r;
}

function put(b: PlanBuilder, f: Frame, type: FurnitureType, u: number, v: number, r: number, extra?: FurnitureExtra): FurnitureSpec {
  const [x, z] = fpos(f, u, v);
  return b.add(f.id, type, x, z, frot(f, r), extra);
}

/** Tapete sempre com rot 0 no mundo: size.w ao longo de X, size.d ao longo de Z. */
function rugAt(b: PlanBuilder, f: Frame, u: number, v: number, w: number, d: number, color: string, label?: string): void {
  const [x, z] = fpos(f, u, v);
  b.add(f.id, 'rug', x, z, 0, { size: { w, d, h: FS.rug.h }, color, label });
}

function seatAt(
  b: PlanBuilder,
  f: Frame,
  kind: SpotKind,
  u: number,
  v: number,
  r: number,
  seatY: number | undefined,
  pref: { dir: number; dist: number },
  extra?: SpotExtra,
): Spot {
  const [x, z] = fpos(f, u, v);
  return b.spot(f.id, f.rect, kind, x, z, frot(f, r), 'sit', seatY, { dir: frot(f, pref.dir), dist: pref.dist }, extra);
}

function standAt(b: PlanBuilder, f: Frame, kind: SpotKind, u: number, v: number, r: number, extra?: SpotExtra): Spot {
  const [x, z] = fpos(f, u, v);
  return b.spot(f.id, f.rect, kind, x, z, frot(f, r), 'stand', undefined, 'self', extra);
}

/** Spot em pé olhando para um alvo (coordenadas locais). */
function standFacing(b: PlanBuilder, f: Frame, kind: SpotKind, u: number, v: number, target: Vec2, extra?: SpotExtra): Spot {
  const [x, z] = fpos(f, u, v);
  const [tx, tz] = fpos(f, target[0], target[1]);
  return b.spot(f.id, f.rect, kind, x, z, Math.atan2(tx - x, tz - z), 'stand', undefined, 'self', extra);
}

/** Porta para o corredor em [u0, u0 + DOOR_W] + placa com o nome da sala do lado do corredor. */
function corridorDoor(b: PlanBuilder, f: Frame, u0: number, label: string, plateSide: 1 | -1): [number, number] {
  const u1 = u0 + DOOR_W;
  const plateU = plateSide > 0 ? u1 + 0.45 : u0 - 0.45;
  put(b, f, 'nameplate', plateU, BAND_D + T_INT / 2 + FS.nameplate.d / 2, 0, { label, color: f.accent });
  return [r4(f.rect.x + u0), r4(f.rect.x + u1)];
}

function westDoorU(f: Frame): number {
  return f.uMin + 0.35;
}

// ─── Salas da faixa ──────────────────────────────────────────────────────────

type BandKind = 'ceo' | 'coo' | 'sector' | 'reception' | 'meeting' | 'bathroom' | 'noc' | 'studio' | 'auditorium' | 'gameRoom';

interface BandRoom {
  kind: BandKind;
  id: string;
  label: string;
  w: number;
  accent: string;
  floor: FloorKind;
  paint?: string;
  sectorId?: string;
  members: OfficeAgent[];
  sups: OfficeAgent[];
  /**
   * Largura usada só para decidir a faixa (norte/sul) de cada setor. Mantém a
   * distribuição de antes quando uma sala muda de tamanho por gosto (Diretoria
   * maior, jurídico compacto): os setores não trocam de lado no corredor.
   */
  assignW?: number;
}

interface BandResult {
  door: [number, number];
  /** Paredes internas da sala (ex.: divisória de vidro da Diretoria). */
  walls?: WallSpec[];
  /** Porta principal (só recepção), em X de mundo. */
  entry?: [number, number];
}

const DESK_SEAT_OFFSET = FS.desk.d + 0.3;
const ISLAND_VC = BAND_D / 2;

/**
 * Ilhas de 2 mesas frente a frente (coladas pelo fundo), lado a lado em X com passo 2.1 m.
 * seats[2j] senta do lado do fundo (-v, olhando para o corredor), seats[2j + 1] do lado do corredor.
 */
function placeIslands(
  b: PlanBuilder,
  f: Frame,
  seats: Array<OfficeAgent | null>,
  uCenter: number,
  chairColor: string,
  freeSpots: boolean,
  desks: Record<string, string>,
): void {
  const k = seats.length / 2;
  for (let j = 0; j < k; j++) {
    const u = uCenter + (j - (k - 1) / 2) * ISLAND_PITCH;
    const group = `${f.id}:isl-${j}`;
    for (let side = 0; side < 2; side++) {
      const agent = seats[2 * j + side];
      const s = side === 0 ? -1 : 1;
      const seatV = ISLAND_VC + s * DESK_SEAT_OFFSET;
      const face = s < 0 ? 0 : Math.PI;
      const desk = put(b, f, 'desk', u, ISLAND_VC + (s * FS.desk.d) / 2, s < 0 ? Math.PI : 0, { agentId: agent?.id, color: chairColor });
      put(b, f, 'deskChair', u, seatV, face, { color: chairColor, attachedTo: desk.id });
      if (agent || freeSpots) {
        const spot = seatAt(b, f, 'desk', u, seatV, face, FS.deskChair.seat, { dir: face + Math.PI, dist: 0.55 }, { agentId: agent?.id, group, furnitureId: desk.id });
        if (agent) desks[agent.id] = spot.id;
      }
      if (agent) standFacing(b, f, 'visitor', u + s * 1.05, ISLAND_VC + s * 0.85, [u, seatV], { furnitureId: desk.id });
    }
  }
  rugAt(b, f, uCenter, ISLAND_VC, k * ISLAND_PITCH + 0.3, 3.7, f.accent);
}

function cornerPlants(b: PlanBuilder, f: Frame): void {
  const flip = hashString(f.id) % 2 === 0;
  put(b, f, flip ? 'plantLarge' : 'plantSmall', f.uMin + 0.45, f.vMin + 0.45, 0);
  put(b, f, flip ? 'plantSmall' : 'plantLarge', f.uMax - 0.45, f.vMin + 0.45, 0);
}

/** Mesa encostada no fundo voltada para dentro da sala (quem senta olha para o corredor). */
function backDesk(f: Frame, type: 'desk' | 'ceoDesk'): { seatV: number; deskFrontV: number } {
  const seatV = f.vMin + FS.bookshelf.d + 0.95;
  const deskV = seatV + 0.4 + FS[type].d / 2;
  return { seatV, deskFrontV: deskV + FS[type].d / 2 };
}

function furnishSector(b: PlanBuilder, f: Frame, room: BandRoom, desks: Record<string, string>): BandResult {
  const n = room.members.length;
  if (n === 1) {
    const agent = room.members[0];
    const uc = Math.max(f.uMin + 1.4, (f.uMin + f.uMax) / 2 - 0.6);
    const { seatV, deskFrontV } = backDesk(f, 'desk');
    put(b, f, 'bookshelf', uc, f.vMin + FS.bookshelf.d / 2, 0);
    const desk = put(b, f, 'desk', uc, deskFrontV - FS.desk.d / 2, Math.PI, { agentId: agent.id, color: f.accent });
    put(b, f, 'deskChair', uc, seatV, 0, { color: f.accent, attachedTo: desk.id });
    const spot = seatAt(b, f, 'desk', uc, seatV, 0, FS.deskChair.seat, { dir: Math.PI, dist: 0.55 }, { agentId: agent.id, group: `${f.id}:solo`, furnitureId: desk.id });
    desks[agent.id] = spot.id;
    standFacing(b, f, 'visitor', uc, deskFrontV + 0.6, [uc, seatV], { furnitureId: desk.id });
    rugAt(b, f, uc, 2.4, 2.6, 3.0, f.accent);
    put(b, f, 'armchair', f.uMax - 0.5, 5.3, -HALF_PI, { color: f.accent });
    put(b, f, 'floorLamp', f.uMax - 0.3, 4.4, 0);
    put(b, f, 'plantLarge', f.uMax - 0.45, f.vMin + 0.45, 0);
    put(b, f, 'plantSmall', f.uMax - 0.4, f.vMax - 0.4, 0);
  } else {
    let seats: Array<OfficeAgent | null>;
    if (n === 0) {
      const k = Math.max(1, Math.floor((f.rect.w - 2.0) / ISLAND_PITCH));
      seats = new Array<OfficeAgent | null>(k * 2).fill(null);
    } else {
      seats = [...room.members];
      if (seats.length % 2 === 1) seats.push(null);
    }
    placeIslands(b, f, seats, (f.uMin + f.uMax) / 2, f.accent, n === 0, desks);
    put(b, f, 'bookshelf', f.uMax - FS.bookshelf.d / 2, 1.65, -HALF_PI);
    cornerPlants(b, f);
  }
  return { door: corridorDoor(b, f, westDoorU(f), room.label, 1) };
}

function furnishCeo(b: PlanBuilder, f: Frame, plateLabel: string, desks: Record<string, string>): BandResult {
  // Área da mesa (oeste): mesa no mesmo lugar de sempre, estante atrás, sofá encostado na divisória.
  const uc = f.uMin + 1.9;
  const { seatV, deskFrontV } = backDesk(f, 'ceoDesk');
  put(b, f, 'bookshelf', uc, f.vMin + FS.bookshelf.d / 2, 0);
  const desk = put(b, f, 'ceoDesk', uc, deskFrontV - FS.ceoDesk.d / 2, Math.PI, { agentId: CEO_ID });
  put(b, f, 'execChair', uc, seatV, 0, { attachedTo: desk.id });
  const spot = seatAt(b, f, 'ceoDesk', uc, seatV, 0, FS.execChair.seat, { dir: Math.PI, dist: 0.55 }, { agentId: CEO_ID, furnitureId: desk.id });
  desks[CEO_ID] = spot.id;
  standFacing(b, f, 'visitor', uc, deskFrontV + 0.6, [uc, seatV], { furnitureId: desk.id });
  rugAt(b, f, uc, 2.3, 2.4, 3.0, f.accent);

  const split = f.uMin + CEO_SPLIT_U;
  const sofaU = split - T_INT / 2 - FS.sofa.d / 2 - 0.08;
  put(b, f, 'sofa', sofaU, 2.4, -HALF_PI, { color: C.sage });
  put(b, f, 'coffeeTable', sofaU - FS.sofa.d / 2 - 0.4 - FS.coffeeTable.d / 2, 2.4, HALF_PI);
  rugAt(b, f, sofaU - 0.6, 2.4, 1.7, 2.6, C.sand);
  put(b, f, 'floorLamp', split - T_INT / 2 - 0.3, f.vMin + 0.4, 0);

  // Sala de reunião privativa (leste): TV na parede norte, mesa no eixo norte-sul,
  // 3 cadeiras de cada lado e a cadeira executiva do CEO na cabeceira, de frente para a TV.
  const mu = (split + T_INT / 2 + f.uMax) / 2;
  const tl = 2.8;
  const tw = 1.1;
  const tv0 = 2.15;
  const tvC = tv0 + tl / 2;
  put(b, f, 'tvScreen', mu, f.vMin + FS.tvScreen.d / 2, 0);
  rugAt(b, f, mu, tvC + 0.15, 3.4, 4.5, C.sageDeep);
  const table = put(b, f, 'meetingTable', mu, tvC, HALF_PI, { size: { w: tl, d: tw, h: FS.meetingTable.h } });
  for (const dv of [-0.85, 0, 0.85]) {
    for (const side of [-1, 1] as const) {
      const r = side < 0 ? HALF_PI : -HALF_PI;
      const cu = mu + side * (tw / 2 + 0.38);
      const chair = put(b, f, 'meetingChair', cu, tvC + dv, r, { color: C.sage, attachedTo: table.id });
      seatAt(b, f, 'visitor', cu, tvC + dv, r, FS.meetingChair.seat, { dir: r + Math.PI, dist: 0.55 }, { group: 'ceo-meeting', furnitureId: chair.id });
    }
  }
  const headV = tv0 + tl + 0.5;
  const head = put(b, f, 'execChair', mu, headV, Math.PI, { attachedTo: table.id });
  seatAt(b, f, 'visitor', mu, headV, Math.PI, FS.execChair.seat, { dir: 0, dist: 0.6 }, { group: 'ceo-meeting', agentId: CEO_ID, furnitureId: head.id });
  put(b, f, 'cabinet', f.uMax - FS.cabinet.d / 2 - 0.05, tvC, -HALF_PI);
  put(b, f, 'plantLarge', f.uMax - 0.45, f.vMin + 0.45, 0);
  put(b, f, 'plantLarge', split + T_INT / 2 + 0.45, f.vMin + 0.45, 0);
  put(b, f, 'plantSmall', f.uMax - 0.4, f.vMax - 0.4, 0);

  // Divisória de vidro (parede baixa sólida + vidro) com porta perto do corredor.
  const [px0, pz0] = fpos(f, split, f.vMin);
  const [px1, pz1] = fpos(f, split, f.vMax);
  const partition = wallSpec('ceo-partition', [px0, pz0], [px1, pz1], false, [1, 0], true);
  const len = Math.abs(pz1 - pz0);
  partition.openings.push(opening('door', r4(len - 1.75), r4(len - 0.75)));
  return { door: corridorDoor(b, f, westDoorU(f), plateLabel, 1), walls: [partition] };
}

const COO_BAY_W = 2.7;

/** Largura útil (entre faces de parede) que a sala do COO precisa. */
function cooNeed(supervisors: number, members: number): number {
  const k = Math.ceil(members / 2);
  return 0.35 + supervisors * COO_BAY_W + (k > 0 ? 0.3 + k * ISLAND_PITCH + 1.5 : 0.35);
}

function cooRoomWidth(supervisors: number, members: number): number {
  return Math.max(COO_ROOM_MIN_W, Math.ceil((cooNeed(supervisors, members) + T_EXT / 2 + T_INT / 2) * 10) / 10);
}

function furnishCoo(b: PlanBuilder, f: Frame, room: BandRoom, desks: Record<string, string>): BandResult {
  const sups = room.sups;
  const extra = Math.max(0, f.uMax - f.uMin - cooNeed(sups.length, room.members.length));
  const execStart = f.uMin + 0.35 + extra / 2;
  sups.forEach((sup, i) => {
    const ub = execStart + COO_BAY_W / 2 + i * COO_BAY_W;
    const { seatV, deskFrontV } = backDesk(f, 'ceoDesk');
    const desk = put(b, f, 'ceoDesk', ub, deskFrontV - FS.ceoDesk.d / 2, Math.PI, { agentId: sup.id });
    put(b, f, 'execChair', ub, seatV, 0, { attachedTo: desk.id });
    const spot = seatAt(b, f, 'cooDesk', ub, seatV, 0, FS.execChair.seat, { dir: Math.PI, dist: 0.55 }, { agentId: sup.id, furnitureId: desk.id });
    desks[sup.id] = spot.id;
    const chairV = deskFrontV + 0.4;
    for (const du of [-0.45, 0.45]) {
      put(b, f, 'meetingChair', ub + du, chairV, Math.PI, { color: f.accent, attachedTo: desk.id });
      seatAt(b, f, 'visitor', ub + du, chairV, Math.PI, FS.meetingChair.seat, { dir: 0, dist: 0.55 }, { group: `coo-visit-${i}`, furnitureId: desk.id });
    }
    rugAt(b, f, ub, 2.3, 2.4, 3.4, f.accent);
  });
  if (room.members.length > 0) {
    const k = Math.ceil(room.members.length / 2);
    const execEnd = execStart + sups.length * COO_BAY_W;
    const seats: Array<OfficeAgent | null> = [...room.members];
    if (seats.length % 2 === 1) seats.push(null);
    placeIslands(b, f, seats, execEnd + 0.3 + (k * ISLAND_PITCH + 1.5) / 2, f.accent, false, desks);
  }
  put(b, f, 'bookshelf', f.uMax - FS.bookshelf.d / 2, f.vMin + 1.2, -HALF_PI);
  put(b, f, 'plantLarge', f.uMin + 0.45, f.vMin + 0.45, 0);
  put(b, f, 'plantSmall', f.uMax - 0.4, f.vMax - 0.4, 0);
  const plate = sups.map((s) => s.name).join(' · ') || room.label;
  return { door: corridorDoor(b, f, westDoorU(f), plate, 1) };
}

function furnishReception(b: PlanBuilder, f: Frame, companyName: string): BandResult {
  const vc = BAND_D / 2;
  put(b, f, 'logoWall', f.uMin + FS.logoWall.d / 2, vc, HALF_PI, { label: companyName, color: C.forest });
  const deskU = f.uMin + FS.logoWall.d + 0.9 + FS.receptionDesk.d / 2;
  const desk = put(b, f, 'receptionDesk', deskU, vc, HALF_PI);
  standAt(b, f, 'reception', f.uMin + FS.logoWall.d + 0.45, vc, HALF_PI, { furnitureId: desk.id });

  // Entrada e porta do corredor alinhadas: caminho reto da rua ao corredor, ao lado do balcão.
  const ue = (deskU + FS.receptionDesk.d / 2 + f.uMax) / 2;
  rugAt(b, f, ue, f.vMin + 1.25, 2.4, 1.4, C.forest, 'logo');
  put(b, f, 'sofa', f.uMax - FS.sofa.d / 2 - 0.05, 4.7, -HALF_PI, { color: C.sage });
  put(b, f, 'plantSmall', f.uMax - 0.4, 3.25, 0);
  put(b, f, 'floorLamp', f.uMax - 0.3, 6.05, 0);
  put(b, f, 'plantLarge', f.uMin + 0.45, f.vMax - 0.45, 0);
  put(b, f, 'plantLarge', f.uMax - 0.45, f.vMin + 0.45, 0);
  return {
    door: corridorDoor(b, f, ue - DOOR_W / 2, 'Recepção', 1),
    entry: [r4(f.rect.x + ue - ENTRY_W / 2), r4(f.rect.x + ue + ENTRY_W / 2)],
  };
}

function furnishMeeting(b: PlanBuilder, f: Frame, hasCeo: boolean): BandResult {
  const uc = (f.uMin + f.uMax) / 2;
  const vc = BAND_D / 2;
  const tw = 3.6;
  const td = 1.2;
  put(b, f, 'meetingTable', uc, vc, 0, { size: { w: tw, d: td, h: FS.meetingTable.h } });
  rugAt(b, f, uc, vc, 5.8, 3.6, f.accent);
  const chair = (u: number, v: number, r: number): void => {
    const c = put(b, f, 'meetingChair', u, v, r, { color: f.accent });
    seatAt(b, f, 'meeting', u, v, r, FS.meetingChair.seat, { dir: r + Math.PI, dist: 0.55 }, { group: 'meeting', furnitureId: c.id });
  };
  for (const du of [-1.2, -0.4, 0.4, 1.2]) {
    chair(uc + du, vc - td / 2 - 0.3, 0);
    chair(uc + du, vc + td / 2 + 0.3, Math.PI);
  }
  // Cabeceira oeste (esquerda na vista padrão, junto da TV): cadeira executiva do CEO.
  if (hasCeo) {
    const hu = uc - tw / 2 - 0.5;
    const c = put(b, f, 'execChair', hu, vc, HALF_PI);
    seatAt(b, f, 'meeting', hu, vc, HALF_PI, FS.execChair.seat, { dir: -HALF_PI, dist: 0.6 }, { group: 'meeting', agentId: CEO_ID, furnitureId: c.id });
  } else chair(uc - tw / 2 - 0.45, vc, HALF_PI);
  chair(uc + tw / 2 + 0.45, vc, -HALF_PI);

  // TV na parede oeste (fundo para a câmera padrão, sempre visível); quadro na leste.
  const tv = put(b, f, 'tvScreen', f.uMin + FS.tvScreen.d / 2, vc, HALF_PI);
  standAt(b, f, 'meetingHost', f.uMin + 0.6, vc - FS.tvScreen.w / 2 - 0.45, HALF_PI, { furnitureId: tv.id });
  const board = put(b, f, 'whiteboard', f.uMax - FS.whiteboard.d / 2, vc, -HALF_PI);
  standAt(b, f, 'whiteboard', f.uMax - 0.65, vc + FS.whiteboard.w / 2 + 0.3, HALF_PI, { furnitureId: board.id });

  put(b, f, 'plantLarge', f.uMin + 0.45, f.vMin + 0.45, 0);
  put(b, f, 'plantSmall', f.uMax - 0.45, f.vMin + 0.45, 0);
  put(b, f, 'plantSmall', f.uMin + 0.4, f.vMax - 0.4, 0);
  return { door: corridorDoor(b, f, f.uMax - 0.35 - DOOR_W, 'Reunião geral', -1) };
}

function furnishBathroom(b: PlanBuilder, f: Frame): BandResult {
  const sinkV = 3.4;
  const sink = put(b, f, 'sinkCounter', f.uMin + FS.sinkCounter.d / 2, sinkV, HALF_PI);
  for (const dv of [-0.4, 0.4]) standAt(b, f, 'sink', f.uMin + FS.sinkCounter.d + 0.4, sinkV + dv, -HALF_PI, { furnitureId: sink.id });
  rugAt(b, f, f.uMin + FS.sinkCounter.d + 0.45, sinkV, 0.6, 1.4, C.sageMist);
  const stallU = f.uMax - FS.toiletStall.d / 2;
  for (const v of [3.2, 3.2 + FS.toiletStall.w + 0.05]) {
    const stall = put(b, f, 'toiletStall', stallU, v, -HALF_PI);
    // Dentro da cabine: some da vista; entra/sai pela porta (approach).
    const [x, z] = fpos(f, stallU + 0.1, v);
    b.spot(f.id, f.rect, 'toilet', x, z, frot(f, -HALF_PI), 'stand', undefined, { dir: frot(f, -HALF_PI), dist: 1.2 }, { furnitureId: stall.id });
  }
  put(b, f, 'plantSmall', f.uMin + 0.4, f.vMin + 0.4, 0);
  put(b, f, 'plantSmall', f.uMax - 0.4, f.vMax - 0.4, 0);
  return { door: corridorDoor(b, f, westDoorU(f), 'Banheiros', 1) };
}

// ─── Salas fixas novas (servidores, estúdio, auditório, jogos) ───────────────

/** Distância do centro do móvel ao ponto em pé na frente dele (mesma regra de spotsForFurniture). */
function frontStand(type: FurnitureType): number {
  return FS[type].d / 2 + 0.45;
}

function furnishNoc(b: PlanBuilder, f: Frame): BandResult {
  const uc = (f.uMin + f.uMax) / 2;
  // Telão no fundo (parede externa): de frente para a câmera padrão e para quem está no console.
  put(b, f, 'nocWall', uc, f.vMin + FS.nocWall.d / 2, 0);
  const deskV = f.vMin + 1.7;
  const desk = put(b, f, 'consoleDesk', uc, deskV, 0);
  const seatV = deskV + FS.consoleDesk.d / 2 + 0.4;
  put(b, f, 'deskChair', uc, seatV, Math.PI, { color: f.accent, attachedTo: desk.id });
  seatAt(b, f, 'nocSeat', uc, seatV, Math.PI, FS.deskChair.seat, { dir: 0, dist: 0.55 }, { furnitureId: desk.id });

  // Duas fileiras de racks de frente uma para a outra (corredor frio no meio), no eixo da sala.
  const rowOff = 0.6 + FS.serverRack.d / 2;
  for (const side of [-1, 1] as const) {
    const u = uc + side * rowOff;
    const r = side < 0 ? HALF_PI : -HALF_PI;
    [4.0, 4.6, 5.2].forEach((v, i) => {
      const rack = put(b, f, 'serverRack', u, v, r);
      // Lugares em zigue-zague no corredor frio: dois personagens não ficam ombro a ombro.
      if ((side < 0) === (i === 1)) return;
      standAt(b, f, 'rack', u - side * frontStand('serverRack'), v, r + Math.PI, { furnitureId: rack.id });
    });
  }
  put(b, f, 'plantSmall', f.uMax - 0.4, f.vMax - 0.4, 0);
  return { door: corridorDoor(b, f, westDoorU(f), 'Sala de servidores', 1) };
}

function furnishStudio(b: PlanBuilder, f: Frame, companyName: string): BandResult {
  const uc = (f.uMin + f.uMax) / 2;
  // Set de vídeo no fundo: painel da marca, quem grava olha para a câmera (e para a câmera padrão).
  const backdrop = put(b, f, 'backdrop', uc, f.vMin + FS.backdrop.d / 2, 0, { label: companyName });
  const sv = f.vMin + FS.backdrop.d + 0.7;
  standAt(b, f, 'studioStage', uc, sv, 0, { furnitureId: backdrop.id });
  put(b, f, 'studioCamera', uc, sv + 2.0, Math.PI);
  for (const side of [-1, 1] as const) put(b, f, 'ringLight', uc + side * 1.15, sv + 1.15, (side * -3 * Math.PI) / 4);
  const bw = FS.backdrop.w / 2;
  for (const side of [-1, 1] as const) {
    const edge = side < 0 ? f.uMin : f.uMax;
    put(b, f, 'acousticPanel', (edge + uc + side * bw) / 2, f.vMin + FS.acousticPanel.d / 2, 0);
  }
  for (const v of [3.2, 5.0]) put(b, f, 'acousticPanel', f.uMin + FS.acousticPanel.d / 2, v, HALF_PI);

  // Podcast: mesa no eixo norte-sul, dois lugares frente a frente (vistos de perfil pela câmera padrão).
  const tv = 4.9;
  const table = put(b, f, 'podcastTable', uc, tv, HALF_PI);
  rugAt(b, f, uc, tv, 2.8, 2.2, C.sageDeep);
  const seatOff = FS.podcastTable.d / 2 + 0.35;
  for (const side of [-1, 1] as const) {
    const r = side < 0 ? HALF_PI : -HALF_PI;
    put(b, f, 'meetingChair', uc + side * seatOff, tv, r, { color: f.accent, attachedTo: table.id });
    seatAt(b, f, 'studioSeat', uc + side * seatOff, tv, r, FS.meetingChair.seat, { dir: r + Math.PI, dist: 0.55 }, { group: table.id, furnitureId: table.id });
  }
  put(b, f, 'plantLarge', f.uMax - 0.45, f.vMax - 0.45, 0);
  return { door: corridorDoor(b, f, westDoorU(f), 'Estúdio', 1) };
}

function furnishAuditorium(b: PlanBuilder, f: Frame, companyName: string): BandResult {
  const vc = BAND_D / 2;
  // Palco na parede oeste (tela visível da câmera padrão); plateia olhando para oeste.
  put(b, f, 'projectionScreen', f.uMin + FS.projectionScreen.d / 2, vc, HALF_PI, { label: `Treinamento ${companyName}` });
  const stage = put(b, f, 'stage', f.uMin + FS.stage.d / 2, vc, HALF_PI);
  // Púlpito e quem apresenta na ponta do palco do lado da câmera: não tampam o meio da tela.
  const podiumU = f.uMin + 1.25;
  put(b, f, 'podium', podiumU, vc - 2.05, HALF_PI);
  standAt(b, f, 'stage', podiumU, vc - 1.2, HALF_PI, { furnitureId: stage.id });

  // 4 fileiras x 6 poltronas, corredor central.
  const rowU0 = f.uMin + FS.stage.d + 1.2;
  const pitch = 0.6;
  // Fileiras espaçadas para sobrar passagem atrás de cada poltrona (elas bloqueiam a NavGrid).
  const rowPitch = 1.2;
  const rows = 4;
  for (let i = 0; i < rows; i++) {
    const u = rowU0 + i * rowPitch;
    for (const side of [-1, 1] as const) {
      for (let k = 0; k < 3; k++) {
        const v = vc + side * (0.5 + pitch / 2 + k * pitch);
        const seat = put(b, f, 'auditoriumSeat', u, v, -HALF_PI, { color: f.accent });
        seatAt(b, f, 'audience', u, v, -HALF_PI, FS.auditoriumSeat.seat, { dir: HALF_PI, dist: 0.6 }, { group: 'auditorium', furnitureId: seat.id });
      }
    }
  }
  rugAt(b, f, rowU0 + ((rows - 1) * rowPitch) / 2, vc, (rows - 1) * rowPitch + 1.6, 0.9, f.accent);
  put(b, f, 'plantLarge', f.uMin + 0.45, f.vMin + 0.45, 0);
  put(b, f, 'plantLarge', f.uMin + 0.45, f.vMax - 0.45, 0);
  put(b, f, 'plantLarge', f.uMax - 0.45, f.vMin + 0.45, 0);
  return { door: corridorDoor(b, f, f.uMax - 0.35 - DOOR_W, 'Auditório', -1) };
}

function furnishGameRoom(b: PlanBuilder, f: Frame): BandResult {
  // Canto do videogame na parede oeste: rack baixo + TV, sofá de frente para ela.
  const gv = 2.2;
  put(b, f, 'consoleStand', f.uMin + FS.consoleStand.d / 2, gv, HALF_PI);
  put(b, f, 'tvScreen', f.uMin + FS.tvScreen.d / 2, gv, HALF_PI);
  const sofaU = f.uMin + FS.consoleStand.d + 2.0 + FS.sofa.d / 2;
  rugAt(b, f, (f.uMin + FS.consoleStand.d + sofaU) / 2 + 0.2, gv, 2.6, 2.6, f.accent);
  const sofa = put(b, f, 'sofa', sofaU, gv, -HALF_PI, { color: f.accent });
  for (const dv of [-0.6, 0, 0.6]) {
    seatAt(b, f, 'gaming', sofaU - 0.08, gv + dv, -HALF_PI, FS.sofa.seat, { dir: -HALF_PI, dist: 0.55 }, { group: 'gaming', furnitureId: sofa.id });
  }
  put(b, f, 'floorLamp', sofaU, f.vMin + 0.45, 0);

  const av = 4.5;
  const arcade = put(b, f, 'arcadeCabinet', f.uMin + FS.arcadeCabinet.d / 2, av, HALF_PI);
  standAt(b, f, 'arcade', f.uMin + FS.arcadeCabinet.d / 2 + frontStand('arcadeCabinet'), av, -HALF_PI, { furnitureId: arcade.id });

  // Sinuca: dois jogadores em lados opostos da mesa, defasados para não ficarem frente a frente.
  const pu = (f.uMin + f.uMax) / 2 + 1.1;
  const pv = 4.9;
  const table = put(b, f, 'poolTable', pu, pv, 0);
  const off = frontStand('poolTable');
  // No referencial do móvel (não do da sala, espelhado na faixa sul): igual a spotsForFurniture.
  const c = Math.cos(table.rot);
  const s = Math.sin(table.rot);
  for (const [lx, lz, face] of [
    [-0.5, off, Math.PI],
    [0.5, -off, 0],
  ] as const) {
    b.spot(f.id, f.rect, 'pool', table.x + c * lx + s * lz, table.z - s * lx + c * lz, table.rot + face, 'stand', undefined, 'self', { group: table.id, furnitureId: table.id });
  }

  put(b, f, 'dartboard', f.uMin + 2.1, f.vMax - FS.dartboard.d / 2, Math.PI);
  put(b, f, 'plantLarge', f.uMax - 0.45, f.vMin + 0.45, 0);
  put(b, f, 'plantSmall', f.uMin + 0.4, f.vMax - 0.4, 0);
  return { door: corridorDoor(b, f, f.uMax - 0.35 - DOOR_W, 'Sala de jogos', -1) };
}

// ─── Lounge, corredor, terraço ───────────────────────────────────────────────

function furnishLounge(b: PlanBuilder, f: Frame, zN: number): void {
  const V = (z: number): number => z - zN;
  const back = f.vMin;

  // Copa ao longo da parede norte.
  const counter = put(b, f, 'kitchenCounter', 4.0, back + FS.kitchenCounter.d / 2, 0);
  const fridge = put(b, f, 'fridge', 2.075, back + FS.fridge.d / 2, 0);
  standAt(b, f, 'fridge', 2.075, back + FS.fridge.d + 0.45, Math.PI, { furnitureId: fridge.id });
  const coffee = put(b, f, 'coffeeMachine', 5.85, back + FS.coffeeMachine.d / 2, 0);
  standAt(b, f, 'coffee', 5.55, back + 1.05, Math.PI, { furnitureId: coffee.id });
  standAt(b, f, 'coffee', 6.2, back + 1.05, Math.PI, { furnitureId: coffee.id });
  const water = put(b, f, 'waterCooler', 6.95, back + FS.waterCooler.d / 2 + 0.05, 0);
  standAt(b, f, 'water', 6.95, back + 0.95, Math.PI, { furnitureId: water.id });
  put(b, f, 'phoneBooth', 0.65, back + FS.phoneBooth.d / 2 + 0.03, 0);
  put(b, f, 'plantSmall', 1.45, back + 0.25, 0);

  // Ilha com banquetas (olhando para a copa).
  const islandV = V(-5.3);
  const islandD = 0.9;
  put(b, f, 'kitchenCounter', 4.0, islandV, 0, { size: { w: 2.4, d: islandD, h: FS.kitchenCounter.h } });
  for (const u of [3.1, 3.7, 4.3, 4.9]) {
    const sv = islandV + islandD / 2 + 0.3;
    const stool = put(b, f, 'barStool', u, sv, Math.PI);
    seatAt(b, f, 'counter', u, sv, Math.PI, FS.barStool.seat, { dir: 0, dist: 0.55 }, { group: 'counter', furnitureId: stool.id });
  }

  // Mesa de refeição.
  const dv = V(-4.6);
  put(b, f, 'diningTable', 7.1, dv, 0);
  for (const [du, side] of [
    [-0.4, -1],
    [0.4, -1],
    [-0.4, 1],
    [0.4, 1],
  ] as const) {
    const cv = dv + side * (FS.diningTable.d / 2 + 0.3);
    const r = side < 0 ? 0 : Math.PI;
    const chair = put(b, f, 'diningChair', 7.1 + du, cv, r);
    seatAt(b, f, 'counter', 7.1 + du, cv, r, FS.diningChair.seat, { dir: r + Math.PI, dist: 0.55 }, { group: 'dining', furnitureId: chair.id });
  }

  // Dois conjuntos de estar encostados na parede sul.
  const sets: Array<{ c: number; rug: string; accent: string; lampU: number }> = [
    { c: 2.4, rug: C.sageMist, accent: C.sage, lampU: 0.5 },
    { c: 6.6, rug: C.sand, accent: C.gold, lampU: 8.5 },
  ];
  sets.forEach((s, i) => {
    const group = `lounge-${i + 1}`;
    const sofaV = f.vMax - FS.sofa.d / 2 - 0.05;
    const sofa = put(b, f, 'sofa', s.c, sofaV, Math.PI, { color: s.accent });
    for (const du of [-0.6, 0, 0.6]) seatAt(b, f, 'sofa', s.c + du, sofaV - 0.08, Math.PI, FS.sofa.seat, { dir: Math.PI, dist: 0.55 }, { group, furnitureId: sofa.id });
    put(b, f, 'coffeeTable', s.c, V(5.95), 0);
    for (const du of [-0.55, 0.55]) {
      const chair = put(b, f, 'armchair', s.c + du, V(4.85), 0, { color: s.accent });
      seatAt(b, f, 'armchair', s.c + du, V(4.85) + 0.05, 0, FS.armchair.seat, { dir: 0, dist: 0.55 }, { group, furnitureId: chair.id });
    }
    rugAt(b, f, s.c, V(6.3), 3.0, 3.4, s.rug);
    put(b, f, 'floorLamp', s.lampU, f.vMax - 0.5, 0);
  });
  for (const [u, color] of [
    [4.05, C.sageBright],
    [4.95, C.gold],
  ] as const) {
    const bag = put(b, f, 'beanbag', u, V(7.35), Math.PI, { color });
    seatAt(b, f, 'beanbag', u, V(7.35), Math.PI, FS.beanbag.seat, { dir: Math.PI, dist: 0.55 }, { group: 'beanbags', furnitureId: bag.id });
  }

  // Conversas em pé (pares a 1 m, frente a frente) fora da passagem corredor → terraço.
  const talks: Array<[number, number]> = [
    [1.0, V(-2.9)],
    [5.7, V(-2.5)],
    [3.9, V(2.6)],
  ];
  talks.forEach(([u, v], i) => {
    standAt(b, f, 'standTalk', u, v, HALF_PI, { group: `talk-${i + 1}` });
    standAt(b, f, 'standTalk', u + 1.0, v, -HALF_PI, { group: `talk-${i + 1}` });
  });
  // Junto ao vidro leste (painéis ao lado da abertura do terraço).
  for (const z of [-2.5, 2.5]) standAt(b, f, 'window', f.uMax - 0.46, V(z), HALF_PI);

  put(b, f, 'plantLarge', 0.45, V(-1.9), 0);
  put(b, f, 'plantLarge', 0.45, V(1.9), 0);
  put(b, f, 'plantLarge', f.uMax - 0.46, back + 0.45, 0);
  put(b, f, 'plantLarge', f.uMax - 0.46, V(4.2), 0);

  // Copa maior (sempre no fim: os ids acima não mudam). Micro-ondas na bancada, entre os
  // enfeites e a cuba que furniture.ts desenha nela.
  const coffee2 = put(b, f, 'coffeeMachine', 8.1, back + FS.coffeeMachine.d / 2, 0);
  standAt(b, f, 'coffee', 7.8, back + 1.05, Math.PI, { furnitureId: coffee2.id });
  standAt(b, f, 'coffee', 8.45, back + 1.05, Math.PI, { furnitureId: coffee2.id });
  put(b, f, 'microwave', 4.3, back + 0.03 + FS.microwave.d / 2, 0, { attachedTo: counter.id });
  const du2 = 9.3;
  put(b, f, 'diningTable', du2, dv, 0);
  for (const [du, side] of [
    [-0.4, -1],
    [0.4, -1],
    [-0.4, 1],
    [0.4, 1],
  ] as const) {
    const cv = dv + side * (FS.diningTable.d / 2 + 0.3);
    const r = side < 0 ? 0 : Math.PI;
    const chair = put(b, f, 'diningChair', du2 + du, cv, r);
    seatAt(b, f, 'counter', du2 + du, cv, r, FS.diningChair.seat, { dir: r + Math.PI, dist: 0.55 }, { group: 'dining-2', furnitureId: chair.id });
  }
}

interface Slot {
  lo: number;
  hi: number;
}

/** Centro livre mais próximo de `target` para um item de meia largura `half` (passo 5 cm). */
function pickSlot(lo: number, hi: number, half: number, taken: Slot[], target: number): number | null {
  let best: number | null = null;
  let bestD = Infinity;
  const steps = Math.floor((hi - lo - 2 * half) / 0.05 + EPS);
  for (let i = 0; i <= steps; i++) {
    const x = lo + half + i * 0.05;
    if (taken.some((s) => x + half > s.lo && x - half < s.hi)) continue;
    const d = Math.abs(x - target);
    if (d < bestD - EPS) {
      bestD = d;
      best = x;
    }
  }
  return best;
}

function furnishCorridor(
  b: PlanBuilder,
  room: RoomSpec,
  northTaken: Slot[],
  southTaken: Slot[],
): void {
  const { x, z, w, d } = room.rect;
  const id = room.id;
  const zNorthFace = z + T_INT / 2;
  const zSouthFace = z + d - T_INT / 2;
  const lo = x + 1.2;
  const hi = x + w - 0.4;
  const mid = x + w / 2;

  b.add(id, 'plantLarge', x + T_EXT / 2 + 0.4, z + d / 2, 0);
  const px = pickSlot(lo, hi, FS.printer.w / 2 + 0.1, northTaken, mid);
  if (px !== null) {
    const pz = zNorthFace + FS.printer.d / 2;
    const printer = b.add(id, 'printer', px, pz, 0);
    b.spot(id, room.rect, 'printer', px, pz + FS.printer.d / 2 + 0.45, Math.PI, 'stand', undefined, 'self', { furnitureId: printer.id });
    southTaken = [...southTaken, { lo: px - 1.2, hi: px + 1.2 }];
  }
  const bx = pickSlot(lo, hi, FS.bench.w / 2 + 0.1, southTaken, mid + 3);
  if (bx !== null) {
    b.add(id, 'bench', bx, zSouthFace - FS.bench.d / 2, Math.PI, { color: C.sage });
    southTaken = [...southTaken, { lo: bx - 1.0, hi: bx + 1.0 }];
  }
  const target = x + w - 0.6;
  const ex = pickSlot(lo, x + w - 0.2, FS.plantSmall.w / 2 + 0.05, southTaken, target);
  if (ex !== null && Math.abs(ex - target) < 1.5) b.add(id, 'plantSmall', ex, zSouthFace - FS.plantSmall.d / 2 - 0.05, 0);
}

function furnishTerrace(b: PlanBuilder, f: Frame): void {
  const V = (z: number): number => z - f.rect.z;
  const cu = 3.4;
  const cv = V(2.4);
  put(b, f, 'pergola', cu, cv, 0, { size: { w: 4.0, d: 4.4, h: FS.pergola.h } });
  rugAt(b, f, cu, cv, 3.2, 2.6, C.sand);
  put(b, f, 'coffeeTable', cu, cv, 0);
  for (const [v, r] of [
    [V(4.0), Math.PI],
    [V(0.8), 0],
  ] as const) {
    const sofa = put(b, f, 'outdoorSofa', cu, v, r, { color: C.sage });
    const seatV = v + (r === 0 ? 0.08 : -0.08);
    for (const du of [-0.65, 0, 0.65]) seatAt(b, f, 'outdoorSeat', cu + du, seatV, r, FS.outdoorSofa.seat, { dir: r, dist: 0.55 }, { group: 'terrace', furnitureId: sofa.id });
  }
  const benchV = V(-4.5);
  const bench = put(b, f, 'bench', cu, benchV, 0, { color: C.sage });
  for (const du of [-0.35, 0.35]) seatAt(b, f, 'outdoorSeat', cu + du, benchV + 0.05, 0, FS.bench.seat, { dir: 0, dist: 0.55 }, { group: 'terrace-bench', furnitureId: bench.id });
  // Par de conversa junto ao guarda-corpo leste.
  standAt(b, f, 'standTalk', 5.2, V(-2.8), 0, { group: 'talk-terrace' });
  standAt(b, f, 'standTalk', 5.2, V(-1.8), Math.PI, { group: 'talk-terrace' });
  put(b, f, 'plantLarge', 0.55, V(-4.5), 0);
  put(b, f, 'plantLarge', 0.55, V(4.5), 0);
  put(b, f, 'plantSmall', 5.6, V(-4.55), 0);
  put(b, f, 'plantSmall', 5.6, V(4.55), 0);
  for (const [u, z] of [
    [5.85, -4.85],
    [5.85, 0],
    [5.85, 4.85],
    [1.6, -4.85],
    [1.6, 4.85],
  ] as const) {
    put(b, f, 'groundLight', u, V(z), 0);
  }
}

// ─── Jardim ──────────────────────────────────────────────────────────────────

interface GardenCtx {
  bounds: Rect;
  site: Rect;
  terrace: Rect;
  entryX: number;
}

interface Disc {
  x: number;
  z: number;
  r: number;
}

function rectDist(r: Rect, x: number, z: number): number {
  const dx = Math.max(r.x - x, 0, x - (r.x + r.w));
  const dz = Math.max(r.z - z, 0, z - (r.z + r.d));
  return Math.hypot(dx, dz);
}

function insideInset(r: Rect, x: number, z: number, m: number): boolean {
  return x >= r.x + m && x <= r.x + r.w - m && z >= r.z + m && z <= r.z + r.d - m;
}

function buildGarden(b: PlanBuilder, g: GardenCtx): void {
  const { bounds, site, terrace, entryX } = g;
  const id = 'site';
  const discs: Disc[] = [];
  const zS = bounds.z + bounds.d;
  const xW = bounds.x;
  const xE = bounds.x + bounds.w;
  const zN = bounds.z;
  const siteBottom = site.z + site.d;
  const siteRight = site.x + site.w;
  const free = (x: number, z: number, r: number): boolean => discs.every((o) => Math.hypot(o.x - x, o.z - z) >= o.r + r);
  const onPath = (x: number, z: number, half: number): boolean => z > zS && Math.abs(x - entryX) < half;

  // Vasos ladeando a entrada.
  for (const s of [-1, 1]) {
    const x = entryX + s * 1.45;
    const z = zS + T_EXT / 2 + 0.45;
    b.add(id, 'plantLarge', x, z, 0);
    discs.push({ x, z, r: 0.4 });
  }
  // Caminho até a calçada: luzes de chão dos dois lados.
  for (let z = zS + 1.9; z <= siteBottom - 2.4; z += 2.1) {
    b.add(id, 'groundLight', entryX - 1.0, z, 0);
    b.add(id, 'groundLight', entryX + 1.0, z, 0);
  }

  // Arbustos ao longo das paredes externas (fora), com falhas por hash. Ids de árvore, arbusto e
  // pedra saem da posição (fileira + distância da parede oeste/norte), não da ordem de geração:
  // quando o prédio alarga, o mesmo id continua sendo o mesmo item e a decoração salva não troca de item.
  const off = T_EXT / 2 + 0.75;
  const bush = (x: number, z: number, key: string): void => {
    if (hashString(key) % 5 === 0) return;
    if (!free(x, z, 0.5)) return;
    b.add(id, 'bush', x, z, ((hashString(key) % 8) * Math.PI) / 4, { id: `${id}:${key}` });
    discs.push({ x, z, r: 0.5 });
  };
  for (let x = xW + 0.9; x <= xE - 0.9 + EPS; x += 2.3) {
    bush(x, zN - off, `bush-n-${Math.round((x - xW) * 10)}`);
    if (Math.abs(x - entryX) > 2.7) bush(x, zS + off, `bush-s-${Math.round((x - xW) * 10)}`);
  }
  for (let z = zN + 0.9; z <= zS - 0.9 + EPS; z += 2.3) {
    bush(xW - off, z, `bush-w-${Math.round(z * 10)}`);
    if (z < terrace.z - 0.8 || z > terrace.z + terrace.d + 0.8) bush(xE + off, z, `bush-e-${Math.round(z * 10)}`);
  }

  // Árvores: atrás (norte/oeste) mais perto, na frente (sul/leste) longe o bastante para não tampar o prédio.
  const trees: Array<Disc & { key: string }> = [];
  const treeOk = (x: number, z: number): boolean => {
    if (!insideInset(site, x, z, 1.4)) return false;
    if (z > siteBottom - 3.2) return false;
    if (onPath(x, z, 2.8)) return false;
    if (rectDist(terrace, x, z) < 2.4) return false;
    const minWall = z > zS || x > xE ? 4.6 : 3.0;
    if (rectDist(bounds, x, z) < minWall) return false;
    return trees.every((t) => Math.hypot(t.x - x, t.z - z) >= 3.6) && free(x, z, 0.9);
  };
  const tryTree = (x: number, z: number, key: string): void => {
    const h = hashString(key);
    if (h % 100 >= 80) return;
    const jx = (((h >>> 8) % 100) / 100 - 0.5) * 1.6;
    const jz = (((h >>> 16) % 100) / 100 - 0.5) * 1.2;
    const tx = x + jx;
    const tz = z + jz;
    if (!treeOk(tx, tz)) return;
    b.add(id, 'tree', tx, tz, ((h >>> 4) % 16) * (Math.PI / 8), { id: `${id}:${key}` });
    trees.push({ x: tx, z: tz, r: 1.3, key });
  };
  const northZ = Math.max(site.z + 2.0, zN - 4.0);
  for (let x = site.x + 2.2, i = 0; x <= siteRight - 2.2; x += 4.4, i++) tryTree(x, northZ, `tree-n-${i}`);
  const westX = Math.max(site.x + 2.0, xW - 4.0);
  for (let z = zN - 0.5, i = 0; z <= zS + 4.0; z += 4.4, i++) tryTree(westX, z, `tree-w-${i}`);
  const southZ = Math.min(siteBottom - 4.4, zS + 5.6);
  for (let x = site.x + 2.2, i = 0; x <= siteRight - 2.2; x += 4.6, i++) tryTree(x, southZ, `tree-s-${i}`);
  const eastX = Math.min(siteRight - 2.0, terrace.x + terrace.w + 3.2);
  for (let z = zN - 1.0, i = 0; z <= zS + 4.0; z += 4.4, i++) tryTree(eastX, z, `tree-e-${i}`);
  discs.push(...trees.map((t) => ({ x: t.x, z: t.z, r: 0.5 })));

  // Pedras perto de algumas árvores.
  let rocks = 0;
  trees.forEach((t, i) => {
    if (rocks >= 10 || i % 2 === 1) return;
    const h = hashString(`rock-${t.key}`);
    const a = ((h % 360) * Math.PI) / 180;
    const x = t.x + Math.sin(a) * 1.7;
    const z = t.z + Math.cos(a) * 1.7;
    if (!insideInset(site, x, z, 0.8) || z > siteBottom - 2.2) return;
    if (rectDist(bounds, x, z) < 1.4 || rectDist(terrace, x, z) < 0.6 || onPath(x, z, 1.6)) return;
    if (!free(x, z, 0.45)) return;
    b.add(id, 'rock', x, z, a, { id: `${id}:rock-${t.key}` });
    discs.push({ x, z, r: 0.45 });
    rocks++;
  });

  // Banco ao lado do caminho, olhando para ele.
  for (const s of [1, -1]) {
    const x = entryX + s * 2.4;
    const z = zS + 5.0;
    if (x < site.x + 1 || x > siteRight - 1 || !free(x, z, 0.8)) continue;
    b.add(id, 'bench', x, z, s > 0 ? -HALF_PI : HALF_PI, { color: C.sage });
    discs.push({ x, z, r: 0.8 });
    break;
  }
}

// ─── Paredes e janelas ───────────────────────────────────────────────────────

function opening(kind: OpeningKind, t0: number, t1: number): Opening {
  const o: Opening = { t0: r4(t0), t1: r4(t1), kind };
  if (kind === 'window') {
    o.sill = SILL;
    o.top = WIN_TOP;
  } else if (kind === 'glass') {
    o.sill = 0;
    o.top = WIN_TOP;
  }
  return o;
}

function wallSpec(id: string, a: Vec2, b: Vec2, exterior: boolean, normal: Vec2, glass = false): WallSpec {
  const w: WallSpec = {
    id,
    a: [r4(a[0]), r4(a[1])],
    b: [r4(b[0]), r4(b[1])],
    exterior,
    normal,
    thickness: exterior ? T_EXT : T_INT,
    height: exterior ? WALL_EXT_H : WALL_INT_H,
    openings: [],
  };
  if (glass) w.glass = true;
  return w;
}

/** Coordenada ao longo da parede (X para paredes norte/sul, Z para oeste/leste). */
function alongStart(w: WallSpec): number {
  return w.a[1] === w.b[1] ? w.a[0] : w.a[1];
}

interface CorridorRoom {
  x0: number;
  x1: number;
  glass: boolean;
  door: [number, number];
}

/** Parede do corredor em trechos contíguos agrupados por "vidro". */
function corridorWalls(prefix: string, z: number, rooms: CorridorRoom[], xStart: number, xEnd: number): WallSpec[] {
  const out: WallSpec[] = [];
  let i = 0;
  while (i < rooms.length) {
    let j = i;
    while (j + 1 < rooms.length && rooms[j + 1].glass === rooms[i].glass) j++;
    const ax = i === 0 ? xStart : rooms[i].x0;
    const bx = j === rooms.length - 1 ? xEnd : rooms[j].x1;
    const w = wallSpec(`${prefix}-${out.length}`, [ax, z], [bx, z], false, [0, 1], rooms[i].glass);
    for (let k = i; k <= j; k++) w.openings.push(opening('door', rooms[k].door[0] - w.a[0], rooms[k].door[1] - w.a[0]));
    out.push(w);
    i = j + 1;
  }
  return out;
}

/** Móveis altos que não podem ficar na frente de janela. */
const TALL_TYPES = new Set<FurnitureType>([
  'bookshelf',
  'fridge',
  'logoWall',
  'tvScreen',
  'whiteboard',
  'phoneBooth',
  'toiletStall',
  'coffeeMachine',
  'waterCooler',
  'serverRack',
  'backdrop',
  'arcadeCabinet',
  'projectionScreen',
  // Itens de parede que cruzam a faixa da janela (peitoril 0.8 → topo 2.2).
  'nocWall',
  'acousticPanel',
  'dartboard',
]);

function furnitureAabb(f: FurnitureSpec): { x0: number; x1: number; z0: number; z1: number } {
  const base = FS[f.type];
  const w = f.size?.w ?? base.w;
  const d = f.size?.d ?? base.d;
  const c = Math.abs(Math.cos(f.rot));
  const s = Math.abs(Math.sin(f.rot));
  const ex = (c * w + s * d) / 2;
  const ez = (s * w + c * d) / 2;
  return { x0: f.x - ex, x1: f.x + ex, z0: f.z - ez, z1: f.z + ez };
}

/**
 * Janelas por sala em cada parede externa: margem de 0.7 m dos eixos das paredes que a
 * delimitam, fora de vãos já existentes e de móveis altos encostados na parede.
 */
function addWindows(wall: WallSpec, spans: Slot[], furniture: FurnitureSpec[]): void {
  const horizontal = wall.a[1] === wall.b[1];
  const start = alongStart(wall);
  const blocked: Slot[] = wall.openings.map((o) => ({ lo: start + o.t0 - 0.3, hi: start + o.t1 + 0.3 }));
  const face = horizontal ? wall.a[1] - wall.normal[1] * (wall.thickness / 2) : wall.a[0] - wall.normal[0] * (wall.thickness / 2);
  for (const f of furniture) {
    if (!TALL_TYPES.has(f.type)) continue;
    const bb = furnitureAabb(f);
    let near: boolean;
    if (horizontal) near = wall.normal[1] < 0 ? bb.z0 <= face + 0.5 : bb.z1 >= face - 0.5;
    else near = wall.normal[0] < 0 ? bb.x0 <= face + 0.5 : bb.x1 >= face - 0.5;
    if (!near) continue;
    blocked.push(horizontal ? { lo: bb.x0 - 0.15, hi: bb.x1 + 0.15 } : { lo: bb.z0 - 0.15, hi: bb.z1 + 0.15 });
  }
  blocked.sort((p, q) => p.lo - q.lo);
  const added: Opening[] = [];
  for (const span of spans) {
    let cursor = span.lo;
    const free: Slot[] = [];
    for (const bl of blocked) {
      if (bl.hi <= cursor || bl.lo >= span.hi) continue;
      if (bl.lo > cursor) free.push({ lo: cursor, hi: Math.min(bl.lo, span.hi) });
      cursor = Math.max(cursor, bl.hi);
    }
    if (cursor < span.hi) free.push({ lo: cursor, hi: span.hi });
    for (const fr of free) {
      const len = fr.hi - fr.lo;
      const n = Math.floor((len + 1.2) / (WINDOW_W + 1.2) + EPS);
      if (n < 1) continue;
      const gap = (len - n * WINDOW_W) / n;
      for (let i = 0; i < n; i++) {
        const c0 = fr.lo + gap / 2 + i * (WINDOW_W + gap);
        added.push(opening('window', c0 - start, c0 + WINDOW_W - start));
      }
    }
  }
  wall.openings.push(...added);
  wall.openings.sort((p, q) => p.t0 - q.t0);
}

// ─── Aproximação andável dos spots ───────────────────────────────────────────

// Folgas usadas pela grade de navegação (nav.ts) + margem de meia diagonal de célula (0.25 m),
// para o ponto cair numa célula livre mesmo arredondando para o centro.
const NAV_WALL_CLEAR = 0.16;
const NAV_FURN_CLEAR = 0.1;
const NAV_DOOR_EDGE = 0.08;
const CELL_SAFETY = 0.2;

interface Blocker {
  x: number;
  z: number;
  cos: number;
  sin: number;
  hw: number;
  hd: number;
  reach: number;
}

function toBlockers(furniture: readonly FurnitureSpec[]): Blocker[] {
  const out: Blocker[] = [];
  for (const f of furniture) {
    if (!f.footprint) continue;
    const hw = f.footprint.w / 2 + NAV_FURN_CLEAR + CELL_SAFETY;
    const hd = f.footprint.d / 2 + NAV_FURN_CLEAR + CELL_SAFETY;
    out.push({ x: f.x, z: f.z, cos: Math.cos(f.rot), sin: Math.sin(f.rot), hw, hd, reach: Math.hypot(hw, hd) });
  }
  return out;
}

function hitsBlocker(bl: Blocker, x: number, z: number): boolean {
  const dx = x - bl.x;
  const dz = z - bl.z;
  if (Math.abs(dx) > bl.reach || Math.abs(dz) > bl.reach) return false;
  const lx = bl.cos * dx - bl.sin * dz;
  const lz = bl.sin * dx + bl.cos * dz;
  return Math.abs(lx) < bl.hw && Math.abs(lz) < bl.hd;
}

function hitsWall(w: WallSpec, x: number, z: number): boolean {
  const [ax, az] = w.a;
  const [bx, bz] = w.b;
  const len = Math.hypot(bx - ax, bz - az);
  if (len < EPS) return false;
  const ux = (bx - ax) / len;
  const uz = (bz - az) / len;
  const px = x - ax;
  const pz = z - az;
  const half = w.thickness / 2 + NAV_WALL_CLEAR + CELL_SAFETY;
  const t = px * ux + pz * uz;
  if (t < -half || t > len + half) return false;
  if (Math.abs(pz * ux - px * uz) > half) return false;
  for (const o of w.openings) {
    if (o.kind !== 'door' && o.kind !== 'open') continue;
    if (t >= o.t0 + NAV_DOOR_EDGE + CELL_SAFETY && t <= o.t1 - NAV_DOOR_EDGE - CELL_SAFETY) return false;
  }
  return true;
}

export interface ApproachSolver {
  /** Ponto livre para ficar em pé (dentro de `region`, fora de pegadas e paredes, com folga da grade). */
  clear(region: Rect, x: number, z: number): boolean;
  /** Mesma busca da geração da planta; null = nada livre em volta. */
  find(spot: Spot, pref: ApproachPref, region: Rect): Vec2 | null;
}

/** Busca de aproximação da planta, reaproveitada pelo modo decoração (engine/decor.ts). */
export function approachSolver(furniture: readonly FurnitureSpec[], walls: readonly WallSpec[]): ApproachSolver {
  const blockers = toBlockers(furniture);
  const clearAmong = (near: Blocker[], region: Rect, x: number, z: number): boolean =>
    insideInset(region, x, z, 0.02) && !near.some((bl) => hitsBlocker(bl, x, z)) && !walls.some((w) => hitsWall(w, x, z));
  return {
    clear: (region, x, z) => clearAmong(blockers, region, x, z),
    find(spot, pref, region) {
      const near = blockers.filter((bl) => Math.hypot(bl.x - spot.x, bl.z - spot.z) < bl.reach + 4);
      return findApproach(spot, pref, (x, z) => clearAmong(near, region, x, z));
    },
  };
}

function resolveApproaches(pending: PendingSpot[], furniture: FurnitureSpec[], walls: WallSpec[]): void {
  const solver = approachSolver(furniture, walls);
  for (const p of pending) p.spot.approach = solver.find(p.spot, p.pref, p.region) ?? [p.spot.x, p.spot.z];
}

function findApproach(spot: Spot, pref: ApproachPref, clear: (x: number, z: number) => boolean): Vec2 | null {
  const candidates: Vec2[] = [];
  const along = (dir: number, d: number): void => {
    candidates.push([spot.x + Math.sin(dir) * d, spot.z + Math.cos(dir) * d]);
  };
  if (pref === 'self') candidates.push([spot.x, spot.z]);
  else {
    const { dir, dist } = pref;
    for (let i = 0; i <= 8; i++) along(dir, dist + i * 0.1);
    for (const a of [HALF_PI, -HALF_PI, Math.PI / 4, -Math.PI / 4, (3 * Math.PI) / 4, (-3 * Math.PI) / 4, Math.PI]) {
      for (let i = 0; i <= 8; i++) along(dir + a, 0.5 + i * 0.1);
    }
  }
  // Último recurso: espiral em volta do spot.
  for (let ring = 1; ring <= 30; ring++) {
    for (let k = 0; k < 24; k++) along((k / 24) * Math.PI * 2, ring * 0.1);
  }
  for (const [x, z] of candidates) if (clear(x, z)) return [r4(x), r4(z)];
  return null;
}

// ─── Montagem ────────────────────────────────────────────────────────────────

function uniqueAgents(agents: OfficeAgent[]): OfficeAgent[] {
  const seen = new Set<string>();
  const out: OfficeAgent[] = [];
  for (const a of agents) {
    if (seen.has(a.id)) continue;
    seen.add(a.id);
    out.push(a);
  }
  return out;
}

function sectorFloor(key: string): FloorKind {
  return hashString(key) % 2 === 0 ? 'wood' : 'carpet';
}

export function buildFloorPlan(input: OfficeInput): FloorPlan {
  const agents = uniqueAgents(input.agents);
  const sectorById = new Map<string, OfficeSector>();
  for (const s of input.sectors) if (!sectorById.has(s.id)) sectorById.set(s.id, s);
  const validSector = (id: string | null): string | null => (id && sectorById.has(id) ? id : null);

  // ── Quem vai para onde ──
  const humans = agents.filter(isHuman);
  const staff = agents.filter((a) => !isHuman(a));
  const sups = staff.filter((a) => a.isSupervisor).sort(byName);
  const firstSup = staff.find((a) => a.isSupervisor);
  const supSectorId = firstSup ? validSector(firstSup.sectorId) : null;
  const cooMembers: OfficeAgent[] = [];
  const general: OfficeAgent[] = [];
  const bySector = new Map<string, OfficeAgent[]>();
  for (const a of staff) {
    if (a.isSupervisor) continue;
    const sid = validSector(a.sectorId);
    if (sid === null) general.push(a);
    else if (sid === supSectorId) cooMembers.push(a);
    else {
      const list = bySector.get(sid);
      if (list) list.push(a);
      else bySector.set(sid, [a]);
    }
  }
  cooMembers.sort(byName);
  general.sort(byName);

  const ceoName = input.ceoName?.trim() || humans[0]?.name || '';
  const hasCeo = ceoName !== '';
  const hasCoo = sups.length > 0;
  const supSector = supSectorId ? sectorById.get(supSectorId) : undefined;

  // ── Faixas ──
  const north: BandRoom[] = [];
  if (hasCeo) {
    north.push({ kind: 'ceo', id: 'ceo', label: 'Diretoria', w: CEO_ROOM_W, assignW: CEO_ASSIGN_W, accent: C.sage, floor: 'woodDark', paint: C.sage, members: [], sups: [] });
  }
  if (hasCoo) {
    north.push({
      kind: 'coo',
      id: 'coo',
      label: supSector?.name ?? 'Supervisão',
      w: cooRoomWidth(sups.length, cooMembers.length),
      accent: supSector ? safeHex(supSector.color, C.gold) : C.gold,
      floor: 'woodDark',
      sectorId: supSectorId ?? undefined,
      members: cooMembers,
      sups,
    });
  }
  const sectorRooms: BandRoom[] = [...sectorById.values()]
    .filter((s) => (bySector.get(s.id)?.length ?? 0) > 0)
    .sort((a, b) => sortKey(a) - sortKey(b) || cmp(a.name, b.name) || cmp(a.id, b.id))
    .map((s) => {
      const members = [...(bySector.get(s.id) ?? [])].sort(byName);
      const dark = DARK_SECTOR.test(s.name);
      const room: BandRoom = {
        kind: 'sector' as const,
        id: `sector-${s.id}`,
        label: s.name,
        w: COMPACT_SECTOR.test(s.name) && members.length <= 1 ? COMPACT_ROOM_W : sectorRoomWidth(members.length),
        assignW: sectorRoomWidth(members.length),
        accent: safeHex(s.color, C.sage),
        floor: dark ? 'woodDark' : sectorFloor(s.id),
        sectorId: s.id,
        members,
        sups: [],
      };
      if (dark) room.paint = DARK_PAINT;
      return room;
    });
  if (general.length > 0) {
    sectorRooms.push({
      kind: 'sector',
      id: 'team-general',
      label: 'Equipe geral',
      w: sectorRoomWidth(general.length),
      accent: C.sage,
      floor: sectorFloor('team-general'),
      members: general,
      sups: [],
    });
  }

  const reception: BandRoom = { kind: 'reception', id: 'reception', label: 'Recepção', w: RECEPTION_W, accent: C.sage, floor: 'marble', members: [], sups: [] };
  const meeting: BandRoom = { kind: 'meeting', id: 'meeting', label: 'Reunião geral', w: MEETING_W, accent: C.sageDeep, floor: 'carpet', members: [], sups: [] };
  const bathroom: BandRoom = { kind: 'bathroom', id: 'bathroom', label: 'Banheiros', w: BATHROOM_W, accent: C.sageMist, floor: 'tile', members: [], sups: [] };
  const fixed = (kind: BandKind, label: string, w: number, accent: string, floor: FloorKind, paint?: string): BandRoom => {
    const r: BandRoom = { kind, id: kind, label, w, assignW: 0, accent, floor, members: [], sups: [] };
    if (paint) r.paint = paint;
    return r;
  };
  // No fim das faixas, perto do lounge; assignW 0 mantém cada setor do lado do corredor de antes.
  const northEnd = [
    fixed('noc', 'Sala de servidores', NOC_W, C.sageBright, 'concrete', DARK_PAINT),
    fixed('studio', 'Estúdio', STUDIO_W, C.sage, 'carpet'),
  ];
  const southEnd = [
    meeting,
    fixed('auditorium', 'Auditório', AUDITORIUM_W, C.sageDeep, 'carpet'),
    fixed('gameRoom', 'Sala de jogos', GAME_W, C.gold, 'wood'),
    bathroom,
  ];

  const northSectors: BandRoom[] = [];
  const southSectors: BandRoom[] = [];
  const assignSum = (list: BandRoom[]): number => list.reduce((s, r) => s + (r.assignW ?? r.w), 0);
  let wN = assignSum([...north, ...northEnd]);
  let wS = assignSum([reception, ...southEnd]);
  for (const r of sectorRooms) {
    if (wN <= wS + EPS) {
      northSectors.push(r);
      wN += r.assignW ?? r.w;
    } else {
      southSectors.push(r);
      wS += r.assignW ?? r.w;
    }
  }

  // ── Iguala as faixas ──
  const openRoom = (w: number): BandRoom => ({
    kind: 'sector',
    id: 'team-open',
    label: 'Espaço colaborativo',
    w,
    accent: C.sage,
    floor: sectorFloor('team-open'),
    members: [],
    sups: [],
  });
  // Igualar as faixas usa as larguras reais (a distribuição acima usou assignW).
  const realW = (list: BandRoom[]): number => list.reduce((acc, r) => acc + r.w, 0);
  const diff = r4(realW([reception, ...southSectors, ...southEnd]) - realW([...north, ...northSectors, ...northEnd]));
  // Sobra de largura nunca infla sala de setor (cada setor fica do tamanho da equipe).
  if (diff > EPS) {
    const ceoRoom = north.find((r) => r.kind === 'ceo');
    if (diff >= SECTOR_MIN_W || north.length === 0) northSectors.push(openRoom(diff));
    else if (ceoRoom) ceoRoom.w += diff;
    else north[north.length - 1].w += diff;
  } else if (diff < -EPS) {
    if (-diff >= SECTOR_MIN_W) southSectors.push(openRoom(-diff));
    else reception.w -= diff;
  }
  const northRooms = [...north, ...northSectors, ...northEnd];
  const southRooms = [reception, ...southSectors, ...southEnd];
  for (const r of [...northRooms, ...southRooms]) r.w = r4(r.w);
  const bandW = r4(Math.max(...[northRooms, southRooms].map((rs) => rs.reduce((s, r) => s + r.w, 0))));

  // ── Geometria ──
  const W = r4(bandW + LOUNGE_W);
  const D = BUILDING_D;
  const x0 = r4(-W / 2);
  const xL = r4(x0 + bandW);
  const xE = r4(W / 2);
  const zN = -D / 2;
  const zCn = zN + BAND_D;
  const zCs = zCn + CORRIDOR_D;
  const zS = D / 2;
  const bounds: Rect = { x: x0, z: zN, w: W, d: D };
  const terraceRect: Rect = { x: r4(xE + T_EXT / 2), z: -TERRACE_D / 2, w: TERRACE_W, d: TERRACE_D };
  const siteX = r4(x0 - SITE_MARGIN.west);
  const siteZ = zN - SITE_MARGIN.north;
  const site: Rect = {
    x: siteX,
    z: siteZ,
    w: r4(terraceRect.x + terraceRect.w + SITE_MARGIN.eastBeyondTerrace - siteX),
    d: zS + SITE_MARGIN.south - siteZ,
  };

  const b = new PlanBuilder();
  const desks: Record<string, string> = {};
  const rooms: RoomSpec[] = [];
  const innerWalls: WallSpec[] = [];
  const northCorr: CorridorRoom[] = [];
  const southCorr: CorridorRoom[] = [];
  let entry: [number, number] = [x0 + 3.0, x0 + 3.0 + ENTRY_W];

  const layBand = (list: BandRoom[], isNorth: boolean): void => {
    let x = x0;
    list.forEach((r, i) => {
      const rect: Rect = { x: r4(x), z: isNorth ? zN : zCs, w: r.w, d: BAND_D };
      const spec: RoomSpec = { id: r.id, kind: r.kind as RoomKind, label: r.label, rect, floor: r.floor, accent: r.accent };
      if (r.sectorId) spec.sectorId = r.sectorId;
      if (r.paint) spec.paint = r.paint;
      rooms.push(spec);
      const f: Frame = {
        id: r.id,
        rect,
        forward: isNorth,
        uMin: i === 0 ? T_EXT / 2 : T_INT / 2,
        uMax: r.w - T_INT / 2,
        vMin: T_EXT / 2,
        vMax: BAND_D - T_INT / 2,
        accent: r.accent,
      };
      let res: BandResult;
      switch (r.kind) {
        case 'ceo':
          res = furnishCeo(b, f, `${ceoName} · CEO`, desks);
          break;
        case 'coo':
          res = furnishCoo(b, f, r, desks);
          break;
        case 'reception':
          res = furnishReception(b, f, input.companyName);
          break;
        case 'meeting':
          res = furnishMeeting(b, f, hasCeo);
          break;
        case 'bathroom':
          res = furnishBathroom(b, f);
          break;
        case 'noc':
          res = furnishNoc(b, f);
          break;
        case 'studio':
          res = furnishStudio(b, f, input.companyName);
          break;
        case 'auditorium':
          res = furnishAuditorium(b, f, input.companyName);
          break;
        case 'gameRoom':
          res = furnishGameRoom(b, f);
          break;
        default:
          res = furnishSector(b, f, r, desks);
      }
      if (res.entry) entry = res.entry;
      if (res.walls) innerWalls.push(...res.walls);
      const glass = r.kind === 'ceo' || r.kind === 'coo' || r.kind === 'meeting' || r.kind === 'noc';
      (isNorth ? northCorr : southCorr).push({ x0: rect.x, x1: r4(rect.x + rect.w), glass, door: res.door });
      x += r.w;
    });
  };
  layBand(northRooms, true);
  layBand(southRooms, false);

  const corridor: RoomSpec = {
    id: 'corridor',
    kind: 'corridor',
    label: 'Corredor',
    rect: { x: x0, z: zCn, w: bandW, d: CORRIDOR_D },
    floor: 'concrete',
    accent: C.concrete,
  };
  const lounge: RoomSpec = { id: 'lounge', kind: 'lounge', label: 'Lounge & Café', rect: { x: xL, z: zN, w: LOUNGE_W, d: D }, floor: 'wood', accent: C.gold };
  const terrace: RoomSpec = { id: 'terrace', kind: 'terrace', label: 'Terraço', rect: terraceRect, floor: 'deck', accent: C.sageBright, outdoor: true };
  rooms.push(corridor, lounge, terrace);

  furnishLounge(
    b,
    { id: lounge.id, rect: lounge.rect, forward: true, uMin: T_INT / 2, uMax: LOUNGE_W - T_EXT / 2, vMin: T_EXT / 2, vMax: D - T_EXT / 2, accent: lounge.accent },
    zN,
  );
  const plateSlots = (list: CorridorRoom[]): Slot[] => list.map((c) => ({ lo: c.door[0] - 0.5, hi: c.door[1] + 0.5 }));
  const plates = (zSide: number): Slot[] =>
    b.furniture
      .filter((f) => f.type === 'nameplate' && Math.abs(f.z - zSide) < 0.2)
      .map((f) => ({ lo: f.x - FS.nameplate.w / 2 - 0.1, hi: f.x + FS.nameplate.w / 2 + 0.1 }));
  furnishCorridor(b, corridor, [...plateSlots(northCorr), ...plates(zCn + 0.08)], [...plateSlots(southCorr), ...plates(zCs - 0.08)]);
  furnishTerrace(b, {
    id: terrace.id,
    rect: terraceRect,
    forward: true,
    uMin: 0,
    uMax: TERRACE_W,
    vMin: 0,
    vMax: TERRACE_D,
    accent: terrace.accent,
  });
  const entryX = r4((entry[0] + entry[1]) / 2);
  buildGarden(b, { bounds, site, terrace: terraceRect, entryX });

  // ── Paredes ──
  const h = T_EXT / 2;
  const extN = wallSpec('ext-n', [x0 - h, zN], [xE + h, zN], true, [0, -1]);
  const extS = wallSpec('ext-s', [x0 - h, zS], [xE + h, zS], true, [0, 1]);
  const extW = wallSpec('ext-w', [x0, zN - h], [x0, zS + h], true, [-1, 0]);
  const extE = wallSpec('ext-e', [xE, zN - h], [xE, zS + h], true, [1, 0]);
  extS.openings.push(opening('door', entry[0] - extS.a[0], entry[1] - extS.a[0]));
  const doorZ = (z: number): number => z - extE.a[1];
  extE.openings.push(opening('glass', doorZ(-3.5), doorZ(-1.5)), opening('open', doorZ(-1.5), doorZ(1.5)), opening('glass', doorZ(1.5), doorZ(3.5)));

  const walls: WallSpec[] = [extN, extS, extW, extE];
  walls.push(...corridorWalls('corr-n', zCn, northCorr, x0 + T_EXT / 2, xL + T_INT / 2));
  walls.push(...corridorWalls('corr-s', zCs, southCorr, x0 + T_EXT / 2, xL + T_INT / 2));
  const dividers = (list: BandRoom[], prefix: string, za: number, zb: number): void => {
    let x = x0;
    list.forEach((r, i) => {
      x += r.w;
      const glass = r.kind === 'ceo' && list[i + 1]?.kind === 'coo';
      walls.push(wallSpec(`${prefix}-${i}`, [x, za], [x, zb], false, [1, 0], glass));
    });
  };
  dividers(northRooms, 'div-n', zN + T_EXT / 2, zCn - T_INT / 2);
  dividers(southRooms, 'div-s', zCs + T_INT / 2, zS - T_EXT / 2);
  walls.push(...innerWalls);

  // ── Janelas ──
  const m = 0.7;
  const cuts = innerWalls.filter((w) => w.a[0] === w.b[0]).map((w) => w.a[0]);
  const splitSlot = (sl: Slot): Slot[] => {
    let out = [sl];
    for (const x of cuts) out = out.flatMap((o) => (x > o.lo && x < o.hi ? [{ lo: o.lo, hi: x - m }, { lo: x + m, hi: o.hi }] : [o]));
    return out.filter((o) => o.hi - o.lo > 0.5);
  };
  const spansX = (list: CorridorRoom[]): Slot[] => [...list.flatMap((c) => splitSlot({ lo: c.x0 + m, hi: c.x1 - m })), { lo: xL + m, hi: xE - m }];
  addWindows(extN, spansX(northCorr), b.furniture);
  addWindows(extS, spansX(southCorr), b.furniture);
  addWindows(
    extW,
    [
      ...(northRooms.length > 0 ? [{ lo: zN + m, hi: zCn - m }] : []),
      { lo: zCs + m, hi: zS - m },
    ],
    b.furniture,
  );
  addWindows(extE, [{ lo: zN + m, hi: zS - m }], b.furniture);

  // ── Spots: aproximação andável ──
  resolveApproaches(b.pending, b.furniture, walls);

  // ── Índices ──
  if (hasCeo) for (const hmn of humans) desks[hmn.id] = desks[CEO_ID];
  const deskByAgent: Record<string, string> = {};
  for (const a of agents) if (desks[a.id]) deskByAgent[a.id] = desks[a.id];
  if (hasCeo && desks[CEO_ID]) deskByAgent[CEO_ID] = desks[CEO_ID];
  const roomBySector: Record<string, string> = {};
  for (const r of [...northRooms, ...southRooms]) if (r.kind === 'sector' && r.sectorId) roomBySector[r.sectorId] = r.id;
  if (hasCoo) {
    if (supSectorId) roomBySector[supSectorId] = 'coo';
    for (const s of sups) {
      const sid = validSector(s.sectorId);
      if (sid && !roomBySector[sid]) roomBySector[sid] = 'coo';
    }
  }

  return {
    bounds,
    site,
    rooms,
    walls,
    furniture: b.furniture,
    spots: b.spots,
    entrance: [entryX, r4(zS + T_EXT / 2 + 1.0)],
    deskByAgent,
    roomBySector,
    companyName: input.companyName,
  };
}
