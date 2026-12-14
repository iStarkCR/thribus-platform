/**
 * Planta do Escritório 3D (módulo puro, sem three/DOM). Especificação: docs/ESCRITORIO-3D.md,
 * "Planta" e "Andares".
 *
 * Prédio retangular centrado na origem, com três andares no mesmo XZ (`plan.levels`):
 * - Térreo (0): faixa norte de salas (z menores, fundo), corredor leste-oeste, faixa sul de salas
 *   (frente, entrada principal na recepção) e, a leste, o Lounge & Café ocupando a profundidade
 *   toda, aberto para o corredor, com o núcleo da escada encostado na parede norte. Terraço (deck)
 *   fora do prédio a leste do lounge; jardim em volta. No oeste da faixa norte, a suíte do
 *   supervisor ('coo'); a reunião geral cresce com o time (uma cadeira por colaborador).
 * - 1º andar (1): mesmas faixas e corredor; a Diretoria do CEO ('ceo') logo acima da suíte do
 *   supervisor, estúdio e auditório no fim das faixas (perto da escada), até duas salas de
 *   convivência por faixa na sobra; na coluna leste o vão da escada, o patamar e o lounge.
 * - Laje (2): deque com guarda-corpo sobre a coluna leste e a casinha da escada; logo a oeste, o
 *   heliponto (helicóptero estacionado), ligado ao deque por um portão no guarda-corpo.
 * Escada em U (`plan.stairs`): lance A térreo → 1º andar na pista sul, subindo de oeste para leste;
 * lance B 1º andar → laje na pista norte (junto da parede), subindo de leste para oeste.
 *
 * Determinística: mesma entrada → mesma planta (nada de Math.random; variações vêm do hash dos ids).
 *
 * Convenções (types.ts): X leste, Z sul. Móvel rot 0 = frente para +Z; Spot.rot = yaw para onde o
 * personagem olha (0 = +Z, PI/2 = +X). Mesa/mesa executiva: frente = lado de quem senta (monitor no
 * fundo). Balcão da recepção: frente = lado das visitas. Itens de parede: fundo encostado na face
 * interna da parede. Salas, paredes, móveis e spots do térreo omitem `level`; os de cima o trazem,
 * sempre igual ao da sala.
 */
import { CEO_ID, HELIPAD_ROOM, MEETING_HEAD_GROUP } from './types';
import type {
  FloorKind,
  FloorPlan,
  FurnitureFinish,
  FurnitureSpec,
  FurnitureType,
  LevelInfo,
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
  StairLink,
  Vec2,
  WallSpec,
} from './types';
import { COUNTER_H, EXEC_SETUP_VARIANT, FURNITURE_SIZES, LEVEL_H, SEAT_Y, blockingFootprint } from './furniture-sizes';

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

/** Largura fixa das suítes executivas (Diretoria do CEO e suíte do supervisor). */
export const CEO_ROOM_W = 10.5;
/** Largura antiga da Diretoria, usada só na distribuição dos setores pelas faixas. */
const CEO_ASSIGN_W = 5.5;
/** Onde a divisória de vidro corta a suíte (m a partir da parede oeste). */
export const CEO_SPLIT_U = 5.4;
export const COO_ROOM_MIN_W = 5.0;
/**
 * Couro das cadeiras executivas das suítes (Diretoria e supervisor): preto na mesa de reunião
 * privativa, marrom na mesa (a do dono e as duas de visita na frente dela).
 */
export const EXEC_LEATHER_BLACK = '#232523';
export const EXEC_LEATHER_BROWN = '#6B3D22';
export const RECEPTION_W = 6.0;
/** Largura mínima da sala de reunião geral (a de antes: mesa de 3,6 m com 4 cadeiras por lado). */
export const MEETING_W = 7.0;
/** Reunião geral: uma cadeira executiva por colaborador nas laterais, de MIN a MAX (16 por lado). */
export const MEETING_MIN_SEATS = 8;
export const MEETING_MAX_SEATS = 32;
/** Passo das cadeiras executivas ao longo da mesa (0,65 de cadeira + folga). */
export const MEETING_SEAT_PITCH = 0.8;
const MEETING_TABLE_MIN = 3.6;
/** Folgas da sala de reunião: face da parede oeste → centro da cabeceira; ponta da mesa → face da parede do telão. */
const MEETING_HEAD_CLEAR = 1.14;
const MEETING_FOOT_CLEAR = 1.64;
/**
 * Telão da reunião geral: base acima do encosto da cadeira da cabeceira (na frente dele) e topo
 * 0,1 m abaixo da parede interna; o que sobra de parede soma MARGIN nas duas pontas.
 */
export const MEETING_TV_BOTTOM = 0.95;
export const MEETING_TV_H = r4(WALL_INT_H - 0.1 - MEETING_TV_BOTTOM);
export const MEETING_TV_MARGIN = 1.2;
export const BATHROOM_W = 3.6;
/**
 * Salas fixas que não entram na escolha de faixa dos setores (assignW 0).
 * Térreo: NOC (norte) = jogos (sul), as duas faixas ganham a mesma largura, então o espaço
 * colaborativo, a recepção e a Diretoria ficam do tamanho de antes e a decoração salva nelas
 * continua no lugar. Estúdio e auditório ficam no 1º andar.
 */
export const NOC_W = 7.5;
export const STUDIO_W = 8.0;
export const AUDITORIUM_W = 8.5;
export const GAME_W = 7.5;
/**
 * 1º andar: a sobra da faixa vira 1 sala de convivência (2 acima de LEISURE_SPLIT_W, de tipos
 * alternados); abaixo de LEISURE_MIN_W soma na sala fixa vizinha.
 */
const LEISURE_SPLIT_W = 18.0;
const LEISURE_MIN_W = 3.0;
/** Nomes das salas de convivência por tipo (sem número: a segunda do mesmo tipo no andar usa o 2º nome). */
const LEISURE_LABELS: Record<'reading' | 'chill', readonly [string, string]> = {
  reading: ['Espaço de leitura', 'Biblioteca'],
  chill: ['Área de descompressão', 'Sala de descanso'],
};
/**
 * Núcleo da escada no lounge (coluna leste), encostado na parede norte e correndo em X: ponta
 * oeste a STAIR_U0 m do eixo da parede oeste do lounge. Pista B (norte, junto da parede) e pista A
 * (sul), cada uma com metade de `FURNITURE_SIZES.stairs.w`; comprimento `FURNITURE_SIZES.stairs.d`.
 * Sobra a oeste o pé da escada (térreo) e a saída da casinha (laje); a leste, o patamar do 1º andar.
 */
export const STAIR_U0 = 2.7;
/**
 * Distância da ponta do lance até `bottom`/`top` do StairLink: o ponto fica fora da pegada do
 * móvel + folga da grade (célula 0.25) e a altura linear ao longo do path erra pouco nas pontas.
 */
export const STAIR_LANDING = 0.3;
export const SECTOR_MIN_W = 5.0;
/** Espaço colaborativo mais estreito que ainda vira sala (porta + nicho verde). */
const OPEN_NICHE_W = 1.6;
/** Sala de uma pessoa só em setores de apoio (jurídico/governança/contabilidade). */
export const COMPACT_ROOM_W = 3.8;
const COMPACT_SECTOR = /jur[ií]dic|governan|legal|contab|compliance/i;
/** Setores de tecnologia ganham ambiente escuro (paredes pretas). */
const DARK_SECTOR = /tecnolog|\btech\b|\bti\b|engenharia|desenvolv|devops|infra/i;
const DARK_PAINT = '#1A1C1E';
export const ISLAND_PITCH = 2.1;
/**
 * Setor com sub-setores (ex.: Desenvolvimento com QA) é um departamento: sala grande, com mesas
 * vagas até este número para o time crescer.
 */
export const DEPARTMENT_MIN_SEATS = 8;
/** Setor de infraestrutura/segurança: senta na sala de servidores em vez de ganhar sala própria. */
const NOC_SECTOR = /infra|seguran|\bsre\b|devops|servidor/i;
/** Acabamento dos móveis da Diretoria do CEO (1º andar). */
export const CEO_SUITE_FINISH: FurnitureFinish = 'black';
/**
 * Heliponto na laje (sala `HELIPAD_ROOM`): faixa a oeste do deque com a profundidade toda do
 * prédio. A placa de pouso (quadrada) fica no centro; o helicóptero estacionado sobre o H.
 */
export const HELIPAD_W = 14.0;
export const HELIPAD_PAD = 13.0;
/** Portão no guarda-corpo oeste do deque (v a partir da borda norte): passagem deque → heliponto. */
export const DECK_GATE: readonly [number, number] = [5.6, 8.2];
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

/** Largura que a sala de servidores ganha a leste para as mesas do setor de infra (n pessoas). */
export function nocDesksWidth(n: number): number {
  return n > 0 ? Math.ceil(n / 2) * ISLAND_PITCH + 1.4 : 0;
}

/** Cadeiras nas laterais da mesa de reunião geral para n colaboradores. */
export function meetingSeats(n: number): number {
  return Math.min(MEETING_MAX_SEATS, Math.max(MEETING_MIN_SEATS, n));
}

/** Comprimento da mesa de reunião com `perSide` cadeiras no lado mais cheio. */
function meetingTableLength(perSide: number): number {
  return r4(Math.max(MEETING_TABLE_MIN, perSide * MEETING_SEAT_PITCH + 0.4));
}

/** Largura da sala de reunião geral (eixo a eixo das divisórias) para `seats` cadeiras laterais. */
export function meetingRoomWidth(seats: number): number {
  const need = MEETING_HEAD_CLEAR + 0.5 + meetingTableLength(Math.ceil(seats / 2)) + MEETING_FOOT_CLEAR + T_INT;
  return Math.max(MEETING_W, Math.ceil(need * 10 - EPS) / 10);
}

/** Telão da reunião geral numa parede com `wallLen` m livres (face a face): quase a parede toda. */
export function meetingTvSize(wallLen: number): { w: number; d: number; h: number } {
  return { w: r4(Math.floor((wallLen - MEETING_TV_MARGIN) * 20 + EPS) / 20), d: FURNITURE_SIZES.tvScreen.d, h: MEETING_TV_H };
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
  variant?: number;
  finish?: FurnitureFinish;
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
  /** Andar do que for adicionado daqui em diante (0 = térreo: o campo fica omitido). */
  level = 0;

  private nextId(prefix: string): string {
    const n = this.seq.get(prefix) ?? 0;
    this.seq.set(prefix, n + 1);
    return `${prefix}-${n}`;
  }

  add(roomId: string, type: FurnitureType, x: number, z: number, rot: number, extra: FurnitureExtra = {}): FurnitureSpec {
    const spec: FurnitureSpec = { id: extra.id ?? this.nextId(`${roomId}:${type}`), type, x: r4(x), z: r4(z), rot: normAngle(rot), roomId };
    if (extra.variant !== undefined) spec.variant = extra.variant;
    if (extra.color) spec.color = extra.color;
    if (extra.label) spec.label = extra.label;
    if (extra.agentId) spec.agentId = extra.agentId;
    if (extra.size) spec.size = { ...extra.size };
    const fp = blockingFootprint(type, extra.size);
    if (fp) spec.footprint = fp;
    if (extra.attachedTo) spec.attachedTo = extra.attachedTo;
    if (extra.finish) spec.finish = extra.finish;
    if (this.level > 0) spec.level = this.level;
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
    if (this.level > 0) spot.level = this.level;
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

/**
 * `ceo`: Diretoria do CEO (1º andar). `cooSuite`: a mesma suíte no térreo, do supervisor (sala
 * 'coo'). `coo`: sala da equipe do supervisor ('coo-team': outros supervisores e o setor dele).
 */
type BandKind =
  | 'ceo'
  | 'cooSuite'
  | 'coo'
  | 'sector'
  | 'reception'
  | 'meeting'
  | 'bathroom'
  | 'noc'
  | 'studio'
  | 'auditorium'
  | 'gameRoom'
  | 'reading'
  | 'chill';

/** Salas de convivência do 1º andar são `lounge` na planta (espaço de descanso, sem setor). */
const ROOM_KIND: Record<BandKind, RoomKind> = {
  ceo: 'ceo',
  cooSuite: 'coo',
  coo: 'coo',
  sector: 'sector',
  reception: 'reception',
  meeting: 'meeting',
  bathroom: 'bathroom',
  noc: 'noc',
  studio: 'studio',
  auditorium: 'auditorium',
  gameRoom: 'gameRoom',
  reading: 'lounge',
  chill: 'lounge',
};

/** Salas da diretoria: divisória de vidro para o corredor e entre elas. */
const EXEC_KINDS: ReadonlySet<BandKind> = new Set<BandKind>(['ceo', 'cooSuite', 'coo']);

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
  /** Supervisores da sala (na suíte, só o dono). */
  sups: OfficeAgent[];
  /** Mesas da sala contando as vagas (departamento). Ausente = uma por membro. */
  capacity?: number;
  /** Sub-setor: a parede com a sala anterior (o setor-pai) é divisória de vidro com porta. */
  joinsPrev?: boolean;
  /**
   * Largura usada só para decidir a faixa (norte/sul) de cada setor. Mantém a
   * distribuição de antes quando uma sala muda de tamanho por gosto (jurídico compacto,
   * reunião que cresce com o time): os setores não trocam de lado no corredor.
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
  const cap = Math.max(n, room.capacity ?? 0);
  if (n === 1 && cap === 1) {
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
  } else if (n === 0 && f.uMax - f.uMin < ISLAND_PITCH + 1.0) {
    // Sobra estreita (espaço colaborativo de ~1.6 m): ilha de mesas não cabe com passagem, então
    // vira um nicho verde sem lugares inalcançáveis.
    put(b, f, 'plantLarge', (f.uMin + f.uMax) / 2, f.vMin + 0.45, 0);
    put(b, f, 'plantSmall', f.uMax - 0.3, ISLAND_VC, 0);
  } else {
    let seats: Array<OfficeAgent | null>;
    if (n === 0) {
      const k = Math.max(1, Math.floor((f.rect.w - 2.0) / ISLAND_PITCH));
      seats = new Array<OfficeAgent | null>(k * 2).fill(null);
    } else {
      // Departamento: mesas vagas completam a capacidade (sem lugar: ninguém senta nelas).
      seats = [...room.members, ...new Array<OfficeAgent | null>(cap - n).fill(null)];
      if (seats.length % 2 === 1) seats.push(null);
    }
    placeIslands(b, f, seats, (f.uMin + f.uMax) / 2, f.accent, n === 0, desks);
    put(b, f, 'bookshelf', f.uMax - FS.bookshelf.d / 2, 1.65, -HALF_PI);
    cornerPlants(b, f);
  }
  return { door: corridorDoor(b, f, westDoorU(f), room.label, 1) };
}

/** Dono de uma suíte executiva: o CEO (Diretoria, 1º andar) ou o supervisor (térreo). */
interface SuiteOwner {
  id: string;
  /** Tipo do lugar na mesa: 'ceoDesk' (CEO) ou 'cooDesk' (supervisor). */
  desk: 'ceoDesk' | 'cooDesk';
  /** Placa da porta. */
  plate: string;
}

/**
 * Suíte executiva (Diretoria): mesa com estante, sofá, sala de reunião privativa atrás da
 * divisória de vidro. A mesma receita serve à Diretoria do CEO (1º andar) e à suíte do supervisor
 * (térreo, logo abaixo): muda só o dono da mesa, da placa e da cabeceira da mesa privativa.
 * Toda cadeira da suíte é executiva: pretas na mesa de reunião privativa, marrons na mesa (o dono
 * e as duas visitas na frente dela).
 */
function furnishSuite(b: PlanBuilder, f: Frame, owner: SuiteOwner, desks: Record<string, string>): BandResult {
  // Diretoria do CEO: todos os móveis com o acabamento dela (preto); couro marrom vira preto.
  const finish = owner.desk === 'ceoDesk' ? CEO_SUITE_FINISH : undefined;
  const deskLeather = finish === 'black' ? EXEC_LEATHER_BLACK : EXEC_LEATHER_BROWN;
  // Área da mesa (oeste): mesa no mesmo lugar de sempre, estante atrás, sofá encostado na divisória.
  // As duas suítes têm a mesma mesa da Diretoria (ultrawide, Mac mini, teclado e mouse pretos).
  const uc = f.uMin + 1.9;
  const { seatV, deskFrontV } = backDesk(f, 'ceoDesk');
  put(b, f, 'bookshelf', uc, f.vMin + FS.bookshelf.d / 2, 0, { finish });
  const desk = put(b, f, 'ceoDesk', uc, deskFrontV - FS.ceoDesk.d / 2, Math.PI, { agentId: owner.id, variant: EXEC_SETUP_VARIANT, finish });
  put(b, f, 'execChair', uc, seatV, 0, { attachedTo: desk.id, color: deskLeather, finish });
  const spot = seatAt(b, f, owner.desk, uc, seatV, 0, FS.execChair.seat, { dir: Math.PI, dist: 0.55 }, { agentId: owner.id, furnitureId: desk.id });
  desks[owner.id] = spot.id;
  // Duas cadeiras executivas de visita na frente da mesa, de frente para o dono.
  const visitV = deskFrontV + 0.45;
  for (const du of [-0.5, 0.5]) {
    const chair = put(b, f, 'execChair', uc + du, visitV, Math.PI, { attachedTo: desk.id, color: deskLeather, finish });
    seatAt(b, f, 'visitor', uc + du, visitV, Math.PI, FS.execChair.seat, { dir: 0, dist: 0.6 }, { group: `${f.id}-desk`, furnitureId: chair.id });
  }
  rugAt(b, f, uc, 2.3, 2.4, 3.0, f.accent);

  const split = f.uMin + CEO_SPLIT_U;
  const sofaU = split - T_INT / 2 - FS.sofa.d / 2 - 0.08;
  put(b, f, 'sofa', sofaU, 2.4, -HALF_PI, { color: C.sage, finish });
  put(b, f, 'coffeeTable', sofaU - FS.sofa.d / 2 - 0.4 - FS.coffeeTable.d / 2, 2.4, HALF_PI, { finish });
  rugAt(b, f, sofaU - 0.6, 2.4, 1.7, 2.6, C.sand);
  put(b, f, 'floorLamp', split - T_INT / 2 - 0.3, f.vMin + 0.4, 0, { finish });

  // Sala de reunião privativa (leste): TV na parede norte, mesa no eixo norte-sul,
  // 3 cadeiras executivas pretas de cada lado e a do dono na cabeceira, de frente para a TV.
  const mu = (split + T_INT / 2 + f.uMax) / 2;
  const tl = 2.8;
  const tw = 1.1;
  const tv0 = 2.15;
  const tvC = tv0 + tl / 2;
  const group = `${f.id}-meeting`;
  put(b, f, 'tvScreen', mu, f.vMin + FS.tvScreen.d / 2, 0);
  rugAt(b, f, mu, tvC + 0.15, 3.4, 4.5, C.sageDeep);
  const table = put(b, f, 'meetingTable', mu, tvC, HALF_PI, { size: { w: tl, d: tw, h: FS.meetingTable.h }, finish });
  for (const dv of [-0.85, 0, 0.85]) {
    for (const side of [-1, 1] as const) {
      const r = side < 0 ? HALF_PI : -HALF_PI;
      const cu = mu + side * (tw / 2 + 0.38);
      const chair = put(b, f, 'execChair', cu, tvC + dv, r, { color: EXEC_LEATHER_BLACK, attachedTo: table.id, finish });
      seatAt(b, f, 'visitor', cu, tvC + dv, r, FS.execChair.seat, { dir: r + Math.PI, dist: 0.55 }, { group, furnitureId: chair.id });
    }
  }
  const headV = tv0 + tl + 0.5;
  const head = put(b, f, 'execChair', mu, headV, Math.PI, { color: EXEC_LEATHER_BLACK, attachedTo: table.id, finish });
  seatAt(b, f, 'visitor', mu, headV, Math.PI, FS.execChair.seat, { dir: 0, dist: 0.6 }, { group, agentId: owner.id, furnitureId: head.id });
  put(b, f, 'cabinet', f.uMax - FS.cabinet.d / 2 - 0.05, tvC, -HALF_PI, { finish });
  put(b, f, 'plantLarge', f.uMax - 0.45, f.vMin + 0.45, 0);
  put(b, f, 'plantLarge', split + T_INT / 2 + 0.45, f.vMin + 0.45, 0);
  put(b, f, 'plantSmall', f.uMax - 0.4, f.vMax - 0.4, 0);

  // Divisória de vidro (parede baixa sólida + vidro) com porta perto do corredor.
  const [px0, pz0] = fpos(f, split, f.vMin);
  const [px1, pz1] = fpos(f, split, f.vMax);
  const partition = wallSpec(`${f.id}-partition`, [px0, pz0], [px1, pz1], false, [1, 0], true, b.level);
  const len = Math.abs(pz1 - pz0);
  partition.openings.push(opening('door', r4(len - 1.75), r4(len - 0.75)));
  return { door: corridorDoor(b, f, westDoorU(f), owner.plate, 1), walls: [partition] };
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

/**
 * Reunião geral: mesa longa no eixo leste-oeste com uma cadeira executiva por colaborador nas
 * laterais (até MEETING_MAX_SEATS) e a do CEO na cabeceira oeste (esquerda na vista padrão).
 * Telão na parede oeste, atrás da cabeceira, ocupando quase a parede toda: é a parede do fundo
 * na vista padrão (o telão fica à vista no corte, de frente para a câmera e com o CEO na frente);
 * quem apresenta fica em pé ao lado dele. Quadro branco na parede leste.
 */
function furnishMeeting(b: PlanBuilder, f: Frame, hasCeo: boolean, seats: number): BandResult {
  const vc = BAND_D / 2;
  const perSide = [Math.ceil(seats / 2), Math.floor(seats / 2)];
  const tl = meetingTableLength(perSide[0]);
  const td = perSide[0] > MEETING_MIN_SEATS / 2 ? 1.4 : 1.2;
  // Folga que sobra do arredondamento da largura da sala fica dividida entre as pontas.
  const extra = Math.max(0, f.uMax - f.uMin - (MEETING_HEAD_CLEAR + 0.5 + tl + MEETING_FOOT_CLEAR));
  const t0 = f.uMin + MEETING_HEAD_CLEAR + 0.5 + extra / 2;
  const uc = t0 + tl / 2;
  const table = put(b, f, 'meetingTable', uc, vc, 0, { size: { w: tl, d: td, h: FS.meetingTable.h } });
  rugAt(b, f, uc, vc, r4(tl + 2.2), r4(td + 2.4), f.accent);

  // Cabeceira oeste: cadeira executiva do CEO (sem CEO, lugar livre de quem conduz).
  const hu = t0 - 0.5;
  const head = put(b, f, 'execChair', hu, vc, HALF_PI, { attachedTo: table.id, variant: 1 });
  seatAt(b, f, 'meeting', hu, vc, HALF_PI, FS.execChair.seat, { dir: -HALF_PI, dist: 0.6 }, { group: MEETING_HEAD_GROUP, agentId: hasCeo ? CEO_ID : undefined, furnitureId: head.id });

  // Laterais, de oeste (perto da cabeceira) para leste; com número ímpar o lado norte/sul de
  // menos cadeiras deixa vago o lugar da ponta leste (o mais longe da cabeceira).
  const off = td / 2 + 0.4;
  perSide.forEach((count, side) => {
    const s = side === 0 ? -1 : 1;
    const r = s < 0 ? 0 : Math.PI;
    for (let i = 0; i < count; i++) {
      const u = t0 + 0.2 + (i + 0.5) * MEETING_SEAT_PITCH;
      const v = vc + s * off;
      const chair = put(b, f, 'execChair', u, v, r, { attachedTo: table.id, variant: 0 });
      seatAt(b, f, 'meeting', u, v, r, FS.execChair.seat, { dir: r + Math.PI, dist: 0.55 }, { group: 'meeting', furnitureId: chair.id });
    }
  });

  // Telão na parede oeste, atrás da cabeceira (olhando para a mesa), centrado na parede; quem
  // apresenta fica ao lado dele, do lado do corredor, longe da cabeceira e da porta (leste).
  const tvV = (f.vMin + f.vMax) / 2;
  const tv = put(b, f, 'tvScreen', f.uMin + FS.tvScreen.d / 2, tvV, HALF_PI, { size: meetingTvSize(f.vMax - f.vMin) });
  standAt(b, f, 'meetingHost', f.uMin + 0.6, vc + 1.6, HALF_PI, { furnitureId: tv.id });
  // Quadro branco na parede leste, de frente para a mesa.
  const board = put(b, f, 'whiteboard', f.uMax - FS.whiteboard.d / 2, vc, -HALF_PI);
  standAt(b, f, 'whiteboard', f.uMax - 0.65, vc + FS.whiteboard.w / 2 + 0.3, HALF_PI, { furnitureId: board.id });

  // Vasos baixos nas sobras da parede do telão (não tampam a tela) e um grande no canto leste.
  put(b, f, 'plantSmall', f.uMin + 0.4, f.vMin + 0.24, 0);
  put(b, f, 'plantSmall', f.uMin + 0.4, f.vMax - 0.4, 0);
  put(b, f, 'plantLarge', f.uMax - 0.45, f.vMin + 0.45, 0);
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

function furnishNoc(b: PlanBuilder, f: Frame, room: BandRoom, desks: Record<string, string>): BandResult {
  // Equipamentos na parte de sempre (NOC_W, a oeste); as mesas do setor de infra, se houver, no
  // trecho que a sala ganhou a leste.
  const deskW = nocDesksWidth(room.members.length);
  const uc = (f.uMin + f.uMax - deskW) / 2;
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
  if (deskW > 0) {
    const seats: Array<OfficeAgent | null> = [...room.members];
    if (seats.length % 2 === 1) seats.push(null);
    placeIslands(b, f, seats, f.uMax - deskW / 2, f.accent, false, desks);
  }
  put(b, f, 'plantSmall', f.uMax - 0.4, f.vMax - 0.4, 0);
  return { door: corridorDoor(b, f, westDoorU(f), room.label, 1) };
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

// ─── Convivência do 1º andar (leitura, descompressão) ────────────────────────

/** Folga entre a parede lateral e o primeiro/último módulo (vasos e estantes dos cantos). */
const MODULE_EDGE = 0.6;

/**
 * Centros dos módulos de largura mínima `pitch` espalhados pela largura útil inteira da sala
 * (sem chão vazio nas salas largas). Sala estreita: um módulo no meio.
 */
function modules(f: Frame, pitch: number): number[] {
  const span = f.uMax - f.uMin - 2 * MODULE_EDGE;
  const n = Math.max(1, Math.floor(span / pitch + EPS));
  if (n === 1) return [(f.uMin + f.uMax) / 2];
  const step = span / n;
  return Array.from({ length: n }, (_, k) => f.uMin + MODULE_EDGE + (k + 0.5) * step);
}

/**
 * Espaço de leitura / biblioteca: estantes no fundo nas duas pontas (janelas no meio), mais
 * estantes no meio e na parede lateral quando a sala é larga, e cantos de leitura (duas poltronas
 * frente a frente, mesinha, luminária e tapete) espalhados pela largura toda.
 */
function furnishReading(b: PlanBuilder, f: Frame, label: string): BandResult {
  const sw = FS.bookshelf.w;
  const shelfV = f.vMin + FS.bookshelf.d / 2;
  const width = f.uMax - f.uMin;
  const wide = width >= 7.5;
  const shelves = wide
    ? [f.uMin + 0.1 + sw / 2, f.uMin + 0.15 + sw * 1.5, f.uMax - 0.15 - sw * 1.5, f.uMax - 0.1 - sw / 2]
    : [f.uMin + 0.1 + sw / 2, f.uMax - 0.1 - sw / 2];
  const uc = (f.uMin + f.uMax) / 2;
  if (width >= 12) shelves.push(uc - sw / 2 - 0.025, uc + sw / 2 + 0.025);
  for (const u of shelves) put(b, f, 'bookshelf', u, shelfV, 0);
  if (wide && width < 12) put(b, f, 'plantSmall', uc, f.vMin + 0.3, 0);
  if (width >= 10) put(b, f, 'bookshelf', f.uMax - FS.bookshelf.d / 2, 1.65, -HALF_PI);

  const vc = 3.5;
  modules(f, 3.1).forEach((u, k) => {
    const group = `${f.id}:nook-${k}`;
    rugAt(b, f, u, vc, 2.9, 2.2, k % 2 === 0 ? C.sand : C.sageMist);
    put(b, f, 'coffeeTable', u, vc, HALF_PI);
    for (const side of [-1, 1] as const) {
      const r = side < 0 ? HALF_PI : -HALF_PI;
      const cu = u + side * 0.95;
      const chair = put(b, f, 'armchair', cu, vc, r, { color: f.accent });
      seatAt(b, f, 'armchair', cu - side * 0.05, vc, r, FS.armchair.seat, { dir: r, dist: 0.55 }, { group, furnitureId: chair.id });
    }
    put(b, f, 'floorLamp', u + 0.95, vc - 0.85, 0);
  });
  put(b, f, 'plantLarge', f.uMax - 0.45, f.vMax - 0.45, 0);
  return { door: corridorDoor(b, f, westDoorU(f), label, 1) };
}

/**
 * Área de descompressão / sala de descanso: módulos alternados de sofá encostado no fundo (mesinha
 * e dois pufes de frente para ele) e roda de três pufes em volta de uma mesinha, espalhados pela
 * largura toda; vasos nos cantos e entre os módulos.
 */
function furnishChill(b: PlanBuilder, f: Frame, label: string): BandResult {
  const sofaV = f.vMin + FS.sofa.d / 2 + 0.05;
  const centers = modules(f, 3.4);
  centers.forEach((u, k) => {
    const group = `${f.id}:chill-${k}`;
    if (k % 2 === 0) {
      rugAt(b, f, u, sofaV + 1.5, 3.0, 3.2, k % 4 === 0 ? C.sand : C.sageMist);
      const sofa = put(b, f, 'sofa', u, sofaV, 0, { color: f.accent });
      for (const du of [-0.6, 0, 0.6]) seatAt(b, f, 'sofa', u + du, sofaV + 0.08, 0, FS.sofa.seat, { dir: 0, dist: 0.55 }, { group, furnitureId: sofa.id });
      put(b, f, 'coffeeTable', u, sofaV + 1.685, 0);
      for (const du of [-0.6, 0.6]) {
        const bag = put(b, f, 'beanbag', u + du, sofaV + 2.75, Math.PI, { color: du < 0 ? C.sageBright : C.gold });
        seatAt(b, f, 'beanbag', u + du, sofaV + 2.75, Math.PI, FS.beanbag.seat, { dir: Math.PI, dist: 0.55 }, { group, furnitureId: bag.id });
      }
      put(b, f, 'floorLamp', u + 1.3, f.vMin + 0.3, 0);
    } else {
      const vc = 3.0;
      rugAt(b, f, u, vc, 3.0, 2.8, C.sand);
      put(b, f, 'coffeeTable', u, vc, 0);
      for (const [du, dv, r, color] of [
        [-0.95, 0, HALF_PI, C.sageBright],
        [0.95, 0, -HALF_PI, C.gold],
        [0, -0.95, 0, C.sage],
      ] as const) {
        const bag = put(b, f, 'beanbag', u + du, vc + dv, r, { color });
        seatAt(b, f, 'beanbag', u + du, vc + dv, r, FS.beanbag.seat, { dir: r + Math.PI, dist: 0.55 }, { group, furnitureId: bag.id });
      }
      // Vaso grande no fundo, entre a roda de pufes e o sofá vizinho.
      put(b, f, 'plantLarge', u, f.vMin + 0.45, 0);
    }
  });
  cornerPlants(b, f);
  put(b, f, 'plantSmall', f.uMax - 0.4, f.vMax - 0.4, 0);
  return { door: corridorDoor(b, f, westDoorU(f), label, 1) };
}

// ─── Lounge, corredor, terraço ───────────────────────────────────────────────

/** Ponto (x, z) no referencial de um móvel: mesma rotação Y de spotsForFurniture e do three. */
function onFurniture(spec: FurnitureSpec, lx: number, lz: number): Vec2 {
  const c = Math.cos(spec.rot);
  const s = Math.sin(spec.rot);
  return [spec.x + c * lx + s * lz, spec.z - s * lx + c * lz];
}

/**
 * Lounge & Café do térreo. O núcleo da escada ocupa a parede norte (u STAIR_U0 → + comprimento),
 * então a copa vai para a parede oeste, de frente para a câmera padrão; ilha e mesas ficam ao sul
 * da escada, baixas, para o lance continuar visível. A ordem das chamadas é a de antes (ids iguais);
 * itens novos entram no fim.
 */
function furnishLounge(b: PlanBuilder, f: Frame, zN: number): void {
  const V = (z: number): number => z - zN;
  const back = f.vMin;
  const wallU = f.uMin;
  const stairV1 = back + FS.stairs.w;

  // Copa na parede oeste: geladeira no canto, bancada, cafeteiras com o filtro de água entre elas.
  const fridgeV = back + 0.06 + FS.fridge.w / 2;
  const counterV = fridgeV + FS.fridge.w / 2 + 0.15 + FS.kitchenCounter.w / 2;
  const coffeeV = counterV + FS.kitchenCounter.w / 2 + 0.2 + FS.coffeeMachine.w / 2;
  const waterV = coffeeV + FS.coffeeMachine.w / 2 + 0.45 + FS.waterCooler.w / 2;
  const coffee2V = waterV + FS.waterCooler.w / 2 + 0.35 + FS.coffeeMachine.w / 2;
  const counter = put(b, f, 'kitchenCounter', wallU + FS.kitchenCounter.d / 2, counterV, HALF_PI);
  const fridge = put(b, f, 'fridge', wallU + FS.fridge.d / 2, fridgeV, HALF_PI);
  standAt(b, f, 'fridge', wallU + FS.fridge.d + 0.45, fridgeV, -HALF_PI, { furnitureId: fridge.id });
  const coffee = put(b, f, 'coffeeMachine', wallU + FS.coffeeMachine.d / 2, coffeeV, HALF_PI);
  standAt(b, f, 'coffee', wallU + 1.05, coffeeV - 0.3, -HALF_PI, { furnitureId: coffee.id });
  standAt(b, f, 'coffee', wallU + 1.05, coffeeV + 0.35, -HALF_PI, { furnitureId: coffee.id });
  const water = put(b, f, 'waterCooler', wallU + FS.waterCooler.d / 2 + 0.05, waterV, HALF_PI);
  standAt(b, f, 'water', wallU + 0.95, waterV, -HALF_PI, { furnitureId: water.id });
  put(b, f, 'phoneBooth', wallU + FS.phoneBooth.d / 2 + 0.03, V(3.2), HALF_PI);
  // Canto verde ao lado do topo do lance (leste do núcleo).
  put(b, f, 'plantSmall', f.uMax - 0.3, stairV1 - 0.35, 0);

  // Ilha com banquetas, olhando para a escada.
  const islandV = 3.95;
  const islandD = 0.9;
  put(b, f, 'kitchenCounter', 4.5, islandV, 0, { size: { w: 2.4, d: islandD, h: FS.kitchenCounter.h } });
  for (const u of [3.6, 4.2, 4.8, 5.4]) {
    const sv = islandV + islandD / 2 + 0.3;
    const stool = put(b, f, 'barStool', u, sv, Math.PI);
    seatAt(b, f, 'counter', u, sv, Math.PI, FS.barStool.seat, { dir: 0, dist: 0.55 }, { group: 'counter', furnitureId: stool.id });
  }

  // Mesas de refeição lado a lado.
  const dv = 4.3;
  const du1 = 6.7;
  put(b, f, 'diningTable', du1, dv, 0);
  for (const [du, side] of [
    [-0.4, -1],
    [0.4, -1],
    [-0.4, 1],
    [0.4, 1],
  ] as const) {
    const cv = dv + side * (FS.diningTable.d / 2 + 0.3);
    const r = side < 0 ? 0 : Math.PI;
    const chair = put(b, f, 'diningChair', du1 + du, cv, r);
    seatAt(b, f, 'counter', du1 + du, cv, r, FS.diningChair.seat, { dir: r + Math.PI, dist: 0.55 }, { group: 'dining', furnitureId: chair.id });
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
    [2.0, 6.2],
    [5.9, 6.3],
    [3.9, V(2.6)],
  ];
  talks.forEach(([u, v], i) => {
    standAt(b, f, 'standTalk', u, v, HALF_PI, { group: `talk-${i + 1}` });
    standAt(b, f, 'standTalk', u + 1.0, v, -HALF_PI, { group: `talk-${i + 1}` });
  });
  // Junto ao vidro leste (painéis ao lado da abertura do terraço).
  for (const z of [-2.5, 2.5]) standAt(b, f, 'window', f.uMax - 0.46, V(z), HALF_PI);

  put(b, f, 'plantLarge', f.uMax - 0.46, back + 1.35, 0);
  put(b, f, 'plantLarge', 0.45, V(1.9), 0);
  put(b, f, 'plantLarge', f.uMax - 0.46, back + 0.45, 0);
  put(b, f, 'plantLarge', f.uMax - 0.46, V(4.2), 0);

  // Copa maior (sempre no fim: os ids acima não mudam). Micro-ondas na bancada, entre os
  // enfeites e a cuba que furniture.ts desenha nela (mesmo ponto do referencial da bancada).
  const coffee2 = put(b, f, 'coffeeMachine', wallU + FS.coffeeMachine.d / 2, coffee2V, HALF_PI);
  standAt(b, f, 'coffee', wallU + 1.05, coffee2V - 0.3, -HALF_PI, { furnitureId: coffee2.id });
  standAt(b, f, 'coffee', wallU + 1.05, coffee2V + 0.35, -HALF_PI, { furnitureId: coffee2.id });
  const [mx, mz] = onFurniture(counter, 0.3, -(FS.kitchenCounter.d / 2 - 0.03 - FS.microwave.d / 2));
  b.add(f.id, 'microwave', mx, mz, counter.rot, { attachedTo: counter.id });
  const du2 = 8.7;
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

  // Escada (lance A + depósito sob o lance B): ver stairsAt.
  stairsAt(b, f, 0);
}

/**
 * Móvel `stairs` sobre o núcleo inteiro (as duas pistas), no frame da coluna leste. Convenção de
 * furniture.ts: variant 0 = lance na pista -X local subindo para +Z local, depósito fechado na
 * pista +X; variant 1 = lance na pista +X subindo para -Z local, pista -X vazia (vão). Com rot PI/2
 * (+Z local = leste, +X local = norte) as duas batem com os lances: A na pista sul subindo para
 * leste, B na pista norte subindo para oeste.
 */
function stairsAt(b: PlanBuilder, f: Frame, variant: 0 | 1): FurnitureSpec {
  const [x, z] = fpos(f, STAIR_U0 + FS.stairs.d / 2, T_EXT / 2 + FS.stairs.w / 2);
  return b.add(f.id, 'stairs', x, z, HALF_PI, { variant });
}

/**
 * Lounge do 1º andar (sala ao sul do vão da escada; o frame `f` é o retângulo dela). Coordenadas
 * em v da coluna leste (a partir do eixo da parede norte), como no térreo; `top` = início da sala.
 * Guarda-corpo na borda do vão (aberto só no patamar, a leste), café na parede oeste, mesa alta
 * com banquetas, sofás frente a frente e poltronas olhando pelo vidro leste.
 */
function furnishLoungeUpper(b: PlanBuilder, f: Frame, top: number): void {
  const V = (vcol: number): number => vcol - top;
  const wallU = f.uMin;
  const stairU1 = STAIR_U0 + FS.stairs.d;

  const rail = FS.railing;
  put(b, f, 'railing', (wallU + stairU1) / 2, rail.d / 2, 0, { size: { w: r4(stairU1 - wallU), d: rail.d, h: rail.h } });

  // Café: bancada curta, cafeteira e filtro de água na parede oeste.
  const counterW = 2.0;
  const counterV = V(top + 0.3) + counterW / 2;
  const coffeeV = counterV + counterW / 2 + 0.2 + FS.coffeeMachine.w / 2;
  const waterV = coffeeV + FS.coffeeMachine.w / 2 + 0.45 + FS.waterCooler.w / 2;
  put(b, f, 'kitchenCounter', wallU + FS.kitchenCounter.d / 2, counterV, HALF_PI, { size: { w: counterW, d: FS.kitchenCounter.d, h: COUNTER_H } });
  const coffee = put(b, f, 'coffeeMachine', wallU + FS.coffeeMachine.d / 2, coffeeV, HALF_PI);
  standAt(b, f, 'coffee', wallU + 1.05, coffeeV - 0.3, -HALF_PI, { furnitureId: coffee.id });
  standAt(b, f, 'coffee', wallU + 1.05, coffeeV + 0.35, -HALF_PI, { furnitureId: coffee.id });
  const water = put(b, f, 'waterCooler', wallU + FS.waterCooler.d / 2 + 0.05, waterV, HALF_PI);
  standAt(b, f, 'water', wallU + 0.95, waterV, -HALF_PI, { furnitureId: water.id });

  // Mesa alta com banquetas dos dois lados.
  const hu = 3.6;
  const hv = V(top + 1.9);
  const hd = 0.8;
  const high = put(b, f, 'kitchenCounter', hu, hv, 0, { size: { w: 1.6, d: hd, h: COUNTER_H } });
  for (const side of [-1, 1] as const) {
    const sv = hv + side * (hd / 2 + 0.3);
    const r = side < 0 ? 0 : Math.PI;
    for (const du of [-0.4, 0.4]) {
      const stool = put(b, f, 'barStool', hu + du, sv, r, { attachedTo: high.id });
      seatAt(b, f, 'counter', hu + du, sv, r, FS.barStool.seat, { dir: r + Math.PI, dist: 0.55 }, { group: 'l1-bar', furnitureId: stool.id });
    }
  }

  // Poltronas olhando pelo vidro leste, mesinha entre elas e o vidro.
  const pu = f.uMax - 1.46;
  for (const vcol of [7.6, 8.8]) {
    const chair = put(b, f, 'armchair', pu, V(vcol), HALF_PI, { color: C.sage });
    seatAt(b, f, 'armchair', pu + 0.05, V(vcol), HALF_PI, FS.armchair.seat, { dir: HALF_PI, dist: 0.55 }, { group: 'l1-view', furnitureId: chair.id });
  }
  put(b, f, 'coffeeTable', pu + 0.8, V(8.2), HALF_PI);
  put(b, f, 'floorLamp', pu, V(9.65), 0);
  for (const vcol of [5.7, 10.7]) standAt(b, f, 'window', f.uMax - 0.46, V(vcol), HALF_PI);

  // Sofás frente a frente (eixo leste-oeste) no sul da sala.
  const su = 3.4;
  const sv = V(13.3);
  rugAt(b, f, su, sv, 3.6, 2.8, C.sand);
  put(b, f, 'coffeeTable', su, sv, HALF_PI);
  for (const side of [-1, 1] as const) {
    const r = side < 0 ? HALF_PI : -HALF_PI;
    const u = su + side * 1.45;
    const sofa = put(b, f, 'sofa', u, sv, r, { color: side < 0 ? C.sage : C.gold });
    for (const dv of [-0.6, 0, 0.6]) seatAt(b, f, 'sofa', u - side * 0.08, sv + dv, r, FS.sofa.seat, { dir: r, dist: 0.55 }, { group: 'l1-sofas', furnitureId: sofa.id });
  }
  put(b, f, 'floorLamp', su - 1.45, sv + 1.45, 0);

  // Roda de pufes no canto sudeste.
  const bu = 7.9;
  const bv = V(13.6);
  rugAt(b, f, bu, bv, 2.8, 2.6, C.sageMist);
  put(b, f, 'coffeeTable', bu, bv, 0);
  for (const [du, dv, r, color] of [
    [-0.95, 0, HALF_PI, C.sageBright],
    [0.95, 0, -HALF_PI, C.gold],
    [0, 0.95, Math.PI, C.sage],
  ] as const) {
    const bag = put(b, f, 'beanbag', bu + du, bv + dv, r, { color });
    seatAt(b, f, 'beanbag', bu + du, bv + dv, r, FS.beanbag.seat, { dir: r + Math.PI, dist: 0.55 }, { group: 'l1-beanbags', furnitureId: bag.id });
  }

  // Conversas em pé.
  for (const [u, vcol, g] of [
    [5.9, 6.3, 'l1-talk-1'],
    [6.6, 11.2, 'l1-talk-2'],
  ] as const) {
    standAt(b, f, 'standTalk', u, V(vcol), HALF_PI, { group: g });
    standAt(b, f, 'standTalk', u + 1.0, V(vcol), -HALF_PI, { group: g });
  }

  put(b, f, 'plantLarge', 0.45, V(10.1), 0);
  put(b, f, 'plantLarge', 0.45, f.vMax - 0.45, 0);
  put(b, f, 'plantLarge', f.uMax - 0.46, f.vMax - 0.45, 0);
  put(b, f, 'plantSmall', f.uMax - 0.46, V(12.6), 0);
}

/**
 * Deque da laje (frame da coluna leste, sem paredes). Casinha da escada com a frente (porta) para
 * oeste, rente à ponta de cima do lance B; guarda-corpo em todo o perímetro, com um portão (vão) na
 * divisa oeste para o heliponto; bar perto da casinha, dois conjuntos de sofás, guarda-sol com mesa,
 * floreiras e luzes de chão.
 */
function furnishRooftop(b: PlanBuilder, f: Frame): void {
  const W = f.rect.w;
  const D = f.rect.d;
  const t = FS.railing.d;
  const houseU0 = STAIR_U0;
  const houseU1 = STAIR_U0 + FS.stairHouse.d;
  const houseD = FS.stairHouse.w;
  put(b, f, 'stairHouse', (houseU0 + houseU1) / 2, houseD / 2, -HALF_PI);

  // Guarda-corpo (frente para dentro do deque): bordas do prédio e divisa com o heliponto, aberta
  // no portão (DECK_GATE). O trecho sul da divisa vai por último: os ids dos outros não mudam.
  const rail = (u: number, v: number, len: number, r: number): void => {
    if (len > 0.3) put(b, f, 'railing', u, v, r, { size: { w: r4(len), d: t, h: FS.railing.h } });
  };
  const [g0, g1] = DECK_GATE;
  rail(t / 2, g0 / 2, g0, HALF_PI);
  rail(W - t / 2, D / 2, D, -HALF_PI);
  rail((t + houseU0) / 2, t / 2, houseU0 - t, 0);
  rail((houseU1 + W - t) / 2, t / 2, W - t - houseU1, 0);
  rail(W / 2, D - t / 2, W - 2 * t, Math.PI);
  rail(t / 2, (g1 + D) / 2, D - g1, HALF_PI);

  // Bar: clientes em pé ao sul do balcão, banquetas nas pontas.
  const barU = (houseU0 + houseU1) / 2;
  const barV = houseD + 1.4;
  const bar = put(b, f, 'barCounter', barU, barV, 0);
  const front = barV + FS.barCounter.d / 2;
  for (const du of [-1.05, 1.05]) put(b, f, 'barStool', barU + du, front + 0.25, Math.PI, { attachedTo: bar.id });
  for (const du of [-0.55, 0, 0.55]) standAt(b, f, 'rooftopBar', barU + du, front + 0.42, Math.PI, { group: 'roof-bar', furnitureId: bar.id });

  // Sofás frente a frente (norte-sul) no meio do deque, sob a pérgola.
  const au = 7.9;
  const av = 8.6;
  put(b, f, 'pergola', au, av, 0, { size: { w: 3.6, d: 4.2, h: FS.pergola.h } });
  rugAt(b, f, au, av, 3.2, 2.6, C.sand);
  put(b, f, 'coffeeTable', au, av, 0);
  for (const [v, r] of [
    [av - 1.6, 0],
    [av + 1.6, Math.PI],
  ] as const) {
    const sofa = put(b, f, 'outdoorSofa', au, v, r, { color: C.sage });
    const seatV = v + (r === 0 ? 0.08 : -0.08);
    for (const du of [-0.65, 0, 0.65]) seatAt(b, f, 'rooftopSeat', au + du, seatV, r, FS.outdoorSofa.seat, { dir: r, dist: 0.55 }, { group: 'roof-lounge', furnitureId: sofa.id });
  }

  // Sofás frente a frente (leste-oeste) no canto sudeste.
  const bu = 7.6;
  const bv = 13.6;
  rugAt(b, f, bu, bv, 2.6, 3.2, C.sageMist);
  put(b, f, 'coffeeTable', bu, bv, HALF_PI);
  for (const side of [-1, 1] as const) {
    const r = side < 0 ? HALF_PI : -HALF_PI;
    const u = bu + side * 1.5;
    const sofa = put(b, f, 'outdoorSofa', u, bv, r, { color: C.gold });
    for (const dv of [-0.65, 0, 0.65]) seatAt(b, f, 'rooftopSeat', u - side * 0.08, bv + dv, r, FS.outdoorSofa.seat, { dir: r, dist: 0.55 }, { group: 'roof-corner', furnitureId: sofa.id });
  }

  // Guarda-sol com mesa e quatro cadeiras no canto sudoeste.
  const pu = 2.7;
  const pv = 13.4;
  const table = put(b, f, 'diningTable', pu, pv, 0);
  put(b, f, 'parasol', pu, pv, 0, { color: C.sage });
  for (const [du, side] of [
    [-0.4, -1],
    [0.4, -1],
    [-0.4, 1],
    [0.4, 1],
  ] as const) {
    const cv = pv + side * (FS.diningTable.d / 2 + 0.3);
    const r = side < 0 ? 0 : Math.PI;
    const chair = put(b, f, 'diningChair', pu + du, cv, r, { attachedTo: table.id });
    seatAt(b, f, 'rooftopSeat', pu + du, cv, r, FS.diningChair.seat, { dir: r + Math.PI, dist: 0.55 }, { group: 'roof-parasol', furnitureId: chair.id });
  }

  // Par de conversa olhando a vista.
  standAt(b, f, 'standTalk', 3.6, 9.6, HALF_PI, { group: 'talk-roof' });
  standAt(b, f, 'standTalk', 4.6, 9.6, -HALF_PI, { group: 'talk-roof' });

  // Floreiras junto do guarda-corpo, vasos e luzes de chão.
  const pd = FS.planter.d / 2 + 0.2;
  for (const [u, v, r] of [
    [pd, houseD + 1.4, HALF_PI],
    [W - pd, houseD + 1.4, -HALF_PI],
    [pd, 9.2, HALF_PI],
    [W - pd, 11.4, -HALF_PI],
    [W / 2, D - pd, Math.PI],
  ] as const) {
    put(b, f, 'planter', u, v, r);
  }
  // Nada na faixa entre a casinha e o guarda-corpo leste: um vaso ali fechava um bolsão
  // andável sem saída (a laje tem que ser um bloco só a partir do patamar).
  for (const [u, v] of [
    [0.45, houseD + 0.3],
    [0.45, D - 0.45],
    [W - 0.45, D - 0.45],
    [W - 0.45, 7.0],
  ] as const) {
    put(b, f, 'groundLight', u, v, 0);
  }
}

/**
 * Heliponto (frame da sala: u a partir da borda oeste, v da borda norte). Guarda-corpo só nas bordas
 * do prédio (norte e sul): a leste fica o deque (portão no guarda-corpo dele), a oeste o resto da laje
 * (luzes de chão marcam a divisa). Placa de pouso no centro com o helicóptero estacionado sobre o H
 * (nariz para o sul, de frente para a câmera padrão), biruta no canto noroeste e um par de conversa
 * em pé ao lado da cabine, entre o helicóptero e o portão.
 */
function furnishHelipad(b: PlanBuilder, f: Frame): void {
  const W = f.rect.w;
  const D = f.rect.d;
  const t = FS.railing.d;
  put(b, f, 'railing', W / 2, t / 2, 0, { size: { w: W, d: t, h: FS.railing.h } });
  put(b, f, 'railing', W / 2, D - t / 2, Math.PI, { size: { w: W, d: t, h: FS.railing.h } });
  const cu = W / 2;
  const cv = D / 2;
  put(b, f, 'helipadMarking', cu, cv, 0, { size: { w: HELIPAD_PAD, d: HELIPAD_PAD, h: FS.helipadMarking.h } });
  put(b, f, 'helicopter', cu, cv, 0);
  put(b, f, 'windsock', 0.7, 1.0, HALF_PI);
  for (const v of [2.6, cv, D - 2.6]) put(b, f, 'groundLight', 0.3, v, 0);
  standAt(b, f, 'standTalk', cu + 3.0, cv + 1.4, HALF_PI, { group: 'talk-heli' });
  standAt(b, f, 'standTalk', cu + 4.0, cv + 1.4, -HALF_PI, { group: 'talk-heli' });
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
  // Arredonda o início e a largura (não as duas pontas): o vão mantém a largura exata.
  const a = r4(t0);
  const o: Opening = { t0: a, t1: r4(a + r4(t1 - t0)), kind };
  if (kind === 'window') {
    o.sill = SILL;
    o.top = WIN_TOP;
  } else if (kind === 'glass') {
    o.sill = 0;
    o.top = WIN_TOP;
  }
  return o;
}

function wallSpec(id: string, a: Vec2, b: Vec2, exterior: boolean, normal: Vec2, glass = false, level = 0): WallSpec {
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
  if (level > 0) w.level = level;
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
function corridorWalls(prefix: string, z: number, rooms: CorridorRoom[], xStart: number, xEnd: number, level: number): WallSpec[] {
  const out: WallSpec[] = [];
  let i = 0;
  while (i < rooms.length) {
    let j = i;
    while (j + 1 < rooms.length && rooms[j + 1].glass === rooms[i].glass) j++;
    const ax = i === 0 ? xStart : rooms[i].x0;
    const bx = j === rooms.length - 1 ? xEnd : rooms[j].x1;
    const w = wallSpec(`${prefix}-${out.length}`, [ax, z], [bx, z], false, [0, 1], rooms[i].glass, level);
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
  // Lance encostado na parede norte (e o depósito sob o lance de cima).
  'stairs',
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

/**
 * Busca de aproximação da planta, reaproveitada pelo modo decoração (engine/decor.ts).
 * `level` (opcional) considera só móveis e paredes daquele andar; ausente = todos os recebidos.
 */
export function approachSolver(furniture: readonly FurnitureSpec[], walls: readonly WallSpec[], level?: number): ApproachSolver {
  const on = (o: { level?: number }): boolean => level === undefined || itemLevel(o) === level;
  const blockers = toBlockers(furniture.filter(on));
  const ws = walls.filter(on);
  const clearAmong = (near: Blocker[], region: Rect, x: number, z: number): boolean =>
    insideInset(region, x, z, 0.02) && !near.some((bl) => hitsBlocker(bl, x, z)) && !ws.some((w) => hitsWall(w, x, z));
  return {
    clear: (region, x, z) => clearAmong(blockers, region, x, z),
    find(spot, pref, region) {
      const near = blockers.filter((bl) => Math.hypot(bl.x - spot.x, bl.z - spot.z) < bl.reach + 4);
      return findApproach(spot, pref, (x, z) => clearAmong(near, region, x, z));
    },
  };
}

/** Aproximação de cada spot entre os móveis e paredes do andar dele. */
function resolveApproaches(pending: PendingSpot[], furniture: FurnitureSpec[], walls: WallSpec[]): void {
  const solvers = new Map<number, ApproachSolver>();
  for (const p of pending) {
    const level = itemLevel(p.spot);
    let solver = solvers.get(level);
    if (!solver) {
      solver = approachSolver(furniture, walls, level);
      solvers.set(level, solver);
    }
    p.spot.approach = solver.find(p.spot, p.pref, p.region) ?? [p.spot.x, p.spot.z];
  }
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
  // Térreo, oeste da faixa norte: suíte do supervisor (a Diretoria de antes, mesmo lugar e tamanho)
  // e, só se houver mais gente da supervisão, a sala da equipe logo depois. A Diretoria do CEO fica
  // no 1º andar, logo acima da suíte.
  const north: BandRoom[] = [];
  const suiteOwner = firstSup && hasCoo ? firstSup : null;
  if (suiteOwner) {
    const supLabel = supSector?.name ?? 'Supervisão';
    const suite: BandRoom = { kind: 'cooSuite', id: 'coo', label: supLabel, w: CEO_ROOM_W, accent: C.sage, floor: 'woodDark', paint: C.sage, members: [], sups: [suiteOwner] };
    if (supSectorId) suite.sectorId = supSectorId;
    north.push(suite);
    const teamSups = sups.filter((s) => s !== suiteOwner);
    if (teamSups.length > 0 || cooMembers.length > 0) {
      north.push({
        kind: 'coo',
        id: 'coo-team',
        label: `Equipe de ${supSector?.name ?? 'supervisão'}`,
        w: cooRoomWidth(teamSups.length, cooMembers.length),
        accent: supSector ? safeHex(supSector.color, C.gold) : C.gold,
        floor: 'woodDark',
        sectorId: supSectorId ?? undefined,
        members: cooMembers,
        sups: teamSups,
      });
    }
  }
  // Setor de infra/segurança senta na sala de servidores (o primeiro pela ordem, sem sub-setores).
  const withMembers = [...sectorById.values()]
    .filter((s) => (bySector.get(s.id)?.length ?? 0) > 0)
    .sort((a, b) => sortKey(a) - sortKey(b) || cmp(a.name, b.name) || cmp(a.id, b.id));
  // Sub-setor: o pai existe, tem sala própria (tem gente, não é o setor do supervisor) e não é
  // sub-setor de ninguém (um nível só). Senão o setor vira sala comum.
  const parentOf = (s: OfficeSector): OfficeSector | null => {
    const p = s.parentId && s.parentId !== s.id ? sectorById.get(s.parentId) : undefined;
    if (!p || p.id === supSectorId || (bySector.get(p.id)?.length ?? 0) === 0) return null;
    if (p.parentId && p.parentId !== p.id && sectorById.has(p.parentId)) return null;
    return p;
  };
  const childrenOf = new Map<string, OfficeSector[]>();
  for (const s of withMembers) {
    const p = parentOf(s);
    if (!p) continue;
    const list = childrenOf.get(p.id);
    if (list) list.push(s);
    else childrenOf.set(p.id, [s]);
  }
  const nocSector = withMembers.find((s) => NOC_SECTOR.test(s.name) && !parentOf(s) && !childrenOf.has(s.id)) ?? null;
  const sectorRoom = (s: OfficeSector, parent: OfficeSector | null, joinsNext: boolean): BandRoom => {
    const members = [...(bySector.get(s.id) ?? [])].sort(byName);
    const dark = DARK_SECTOR.test((parent ?? s).name);
    const dept = childrenOf.has(s.id);
    // Departamento ganha mesas vagas; sala com outra colada a leste usa ilhas (a sala de uma pessoa
    // só põe poltrona e luminária junto da parede leste, onde fica a porta da divisória).
    const capacity = dept ? Math.max(members.length, DEPARTMENT_MIN_SEATS) : joinsNext ? Math.max(members.length, 2) : members.length;
    const room: BandRoom = {
      kind: 'sector' as const,
      id: `sector-${s.id}`,
      label: s.name,
      w: COMPACT_SECTOR.test(s.name) && capacity <= 1 ? COMPACT_ROOM_W : sectorRoomWidth(capacity),
      assignW: sectorRoomWidth(capacity),
      accent: safeHex(s.color, C.sage),
      // O sub-setor tem o piso e a pintura do pai: parece a mesma sala, com a divisória no meio.
      floor: dark ? 'woodDark' : sectorFloor((parent ?? s).id),
      sectorId: s.id,
      members,
      sups: [],
    };
    if (capacity > members.length) room.capacity = capacity;
    if (parent) room.joinsPrev = true;
    if (dark) room.paint = DARK_PAINT;
    return room;
  };
  /** Pai seguido dos sub-setores: vão juntos para a mesma faixa. */
  const sectorGroups: BandRoom[][] = withMembers
    .filter((s) => s !== nocSector && !parentOf(s))
    .map((s) => {
      const kids = childrenOf.get(s.id) ?? [];
      return [sectorRoom(s, null, kids.length > 0), ...kids.map((k, i) => sectorRoom(k, s, i < kids.length - 1))];
    });
  if (general.length > 0) {
    sectorGroups.push([
      {
        kind: 'sector',
        id: 'team-general',
        label: 'Equipe geral',
        w: sectorRoomWidth(general.length),
        accent: C.sage,
        floor: sectorFloor('team-general'),
        members: general,
        sups: [],
      },
    ]);
  }

  const reception: BandRoom = { kind: 'reception', id: 'reception', label: 'Recepção', w: RECEPTION_W, accent: C.sage, floor: 'marble', members: [], sups: [] };
  // Uma cadeira por colaborador: a sala cresce com o time (assignW fixo: setores não trocam de lado).
  const seats = meetingSeats(staff.length);
  const meeting: BandRoom = { kind: 'meeting', id: 'meeting', label: 'Reunião geral', w: meetingRoomWidth(seats), assignW: MEETING_W, accent: C.sageDeep, floor: 'carpet', members: [], sups: [] };
  const bathroom: BandRoom = { kind: 'bathroom', id: 'bathroom', label: 'Banheiros', w: BATHROOM_W, accent: C.sageMist, floor: 'tile', members: [], sups: [] };
  const fixed = (kind: BandKind, label: string, w: number, accent: string, floor: FloorKind, paint?: string): BandRoom => {
    const r: BandRoom = { kind, id: kind, label, w, assignW: 0, accent, floor, members: [], sups: [] };
    if (paint) r.paint = paint;
    return r;
  };
  // No fim das faixas, perto do lounge; assignW 0 mantém cada setor do lado do corredor de antes.
  const noc = fixed('noc', 'Sala de servidores', NOC_W, C.sageBright, 'concrete', DARK_PAINT);
  if (nocSector) {
    // Infra & segurança na sala de servidores: ela alarga a leste com as mesas do setor (só essa
    // parte conta na distribuição das faixas, como uma sala de setor).
    noc.members = [...(bySector.get(nocSector.id) ?? [])].sort(byName);
    noc.sectorId = nocSector.id;
    noc.label = `Servidores · ${nocSector.name}`;
    noc.accent = safeHex(nocSector.color, C.sageBright);
    noc.assignW = nocDesksWidth(noc.members.length);
    noc.w = r4(NOC_W + noc.assignW);
  }
  const northEnd = [noc];
  const southEnd = [meeting, fixed('gameRoom', 'Sala de jogos', GAME_W, C.gold, 'wood'), bathroom];

  const northSectors: BandRoom[] = [];
  const southSectors: BandRoom[] = [];
  const assignSum = (list: BandRoom[]): number => list.reduce((s, r) => s + (r.assignW ?? r.w), 0);
  // Distribuição dos setores como na planta de antes (Diretoria + sala do COO no térreo): nenhum
  // setor troca de lado do corredor por causa da suíte, da Diretoria no 1º andar ou da reunião maior.
  let wN = (hasCeo ? CEO_ASSIGN_W : 0) + (hasCoo ? cooRoomWidth(sups.length, cooMembers.length) : 0) + assignSum(northEnd);
  let wS = assignSum([reception, ...southEnd]);
  for (const group of sectorGroups) {
    if (wN <= wS + EPS) {
      northSectors.push(...group);
      wN += assignSum(group);
    } else {
      southSectors.push(...group);
      wS += assignSum(group);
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
  // Sobra de largura nunca infla sala de setor nem a suíte (largura fixa, CEO_ROOM_W).
  if (diff > EPS) {
    // Faixa norte menor: espaço colaborativo. Sem a suíte, um nicho estreito (>= OPEN_NICHE_W)
    // serve como antes; com ela, sobra menor que uma sala vira um espaço de SECTOR_MIN_W e a
    // recepção (faixa sul) absorve a diferença.
    if (diff >= SECTOR_MIN_W || (north.length === 0 && diff >= OPEN_NICHE_W)) northSectors.push(openRoom(diff));
    else {
      northSectors.push(openRoom(SECTOR_MIN_W));
      reception.w += SECTOR_MIN_W - diff;
    }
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

  // Núcleo da escada (mundo): pista A ao sul, pista B junto da parede norte.
  const stairX0 = r4(xL + STAIR_U0);
  const stairX1 = r4(stairX0 + FS.stairs.d);
  const stairZ1 = r4(zN + T_EXT / 2 + FS.stairs.w);
  const laneA = r4(zN + T_EXT / 2 + (3 * FS.stairs.w) / 4);
  const laneB = r4(zN + T_EXT / 2 + FS.stairs.w / 4);

  const b = new PlanBuilder();
  const desks: Record<string, string> = {};
  const rooms: RoomSpec[] = [];
  const walls: WallSpec[] = [];
  let entry: [number, number] = [x0 + 3.0, x0 + 3.0 + ENTRY_W];

  /** Salas de uma faixa (oeste → leste) no andar `b.level`; devolve os vãos do corredor e paredes internas. */
  const layBand = (list: BandRoom[], isNorth: boolean): { corr: CorridorRoom[]; inner: WallSpec[] } => {
    const corr: CorridorRoom[] = [];
    const inner: WallSpec[] = [];
    let x = x0;
    list.forEach((r, i) => {
      const rect: Rect = { x: r4(x), z: isNorth ? zN : zCs, w: r.w, d: BAND_D };
      const spec: RoomSpec = { id: r.id, kind: ROOM_KIND[r.kind], label: r.label, rect, floor: r.floor, accent: r.accent };
      if (r.sectorId) spec.sectorId = r.sectorId;
      if (r.paint) spec.paint = r.paint;
      if (b.level > 0) spec.level = b.level;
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
          res = furnishSuite(b, f, { id: CEO_ID, desk: 'ceoDesk', plate: `${ceoName} · CEO` }, desks);
          break;
        case 'cooSuite':
          res = furnishSuite(b, f, { id: r.sups[0].id, desk: 'cooDesk', plate: r.sups[0].name }, desks);
          break;
        case 'coo':
          res = furnishCoo(b, f, r, desks);
          break;
        case 'reception':
          res = furnishReception(b, f, input.companyName);
          break;
        case 'meeting':
          res = furnishMeeting(b, f, hasCeo, seats);
          break;
        case 'bathroom':
          res = furnishBathroom(b, f);
          break;
        case 'noc':
          res = furnishNoc(b, f, r, desks);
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
        case 'reading':
          res = furnishReading(b, f, r.label);
          break;
        case 'chill':
          res = furnishChill(b, f, r.label);
          break;
        default:
          res = furnishSector(b, f, r, desks);
      }
      if (res.entry) entry = res.entry;
      if (res.walls) inner.push(...res.walls);
      const glass = EXEC_KINDS.has(r.kind) || r.kind === 'meeting' || r.kind === 'noc';
      corr.push({ x0: rect.x, x1: r4(rect.x + rect.w), glass, door: res.door });
      x += r.w;
    });
    return { corr, inner };
  };

  interface Storey {
    extN: WallSpec;
    extS: WallSpec;
    extW: WallSpec;
    extE: WallSpec;
    list: WallSpec[];
  }
  /** Paredes de um andar: externas, do corredor e divisórias. Ids do térreo sem sufixo; os de cima com `-l<andar>`. */
  const storeyWalls = (level: number, nRooms: BandRoom[], sRooms: BandRoom[], nCorr: CorridorRoom[], sCorr: CorridorRoom[], inner: WallSpec[]): Storey => {
    const sfx = level === 0 ? '' : `-l${level}`;
    const h = T_EXT / 2;
    const extN = wallSpec(`ext-n${sfx}`, [x0 - h, zN], [xE + h, zN], true, [0, -1], false, level);
    const extS = wallSpec(`ext-s${sfx}`, [x0 - h, zS], [xE + h, zS], true, [0, 1], false, level);
    const extW = wallSpec(`ext-w${sfx}`, [x0, zN - h], [x0, zS + h], true, [-1, 0], false, level);
    const extE = wallSpec(`ext-e${sfx}`, [xE, zN - h], [xE, zS + h], true, [1, 0], false, level);
    const list: WallSpec[] = [extN, extS, extW, extE];
    list.push(...corridorWalls(`corr-n${sfx}`, zCn, nCorr, x0 + T_EXT / 2, xL + T_INT / 2, level));
    list.push(...corridorWalls(`corr-s${sfx}`, zCs, sCorr, x0 + T_EXT / 2, xL + T_INT / 2, level));
    /** `corridorAtB`: o corredor fica na ponta b da parede (faixa norte). */
    const dividers = (rs: BandRoom[], prefix: string, za: number, zb: number, corridorAtB: boolean): void => {
      let x = x0;
      rs.forEach((r, i) => {
        x += r.w;
        // Vidro entre salas da diretoria vizinhas (suíte do supervisor | sala da equipe dele) e entre
        // um setor e o sub-setor dele (com porta perto do corredor: é a mesma sala, dividida).
        const next = rs[i + 1];
        const joined = next?.joinsPrev === true;
        const glass = joined || (EXEC_KINDS.has(r.kind) && next !== undefined && EXEC_KINDS.has(next.kind));
        const wall = wallSpec(`${prefix}${sfx}-${i}`, [x, za], [x, zb], false, [1, 0], glass, level);
        if (joined) {
          const len = Math.abs(zb - za);
          wall.openings.push(corridorAtB ? opening('door', r4(len - 1.75), r4(len - 0.75)) : opening('door', 0.75, 1.75));
        }
        list.push(wall);
      });
    };
    dividers(nRooms, 'div-n', zN + T_EXT / 2, zCn - T_INT / 2, true);
    dividers(sRooms, 'div-s', zCs + T_INT / 2, zS - T_EXT / 2, false);
    list.push(...inner);
    return { extN, extS, extW, extE, list };
  };

  /** Janelas nas paredes externas de um andar (móveis altos daquele andar tampam). */
  const storeyWindows = (s: Storey, level: number, nCorr: CorridorRoom[], sCorr: CorridorRoom[], hasNorth: boolean, inner: WallSpec[]): void => {
    const m = 0.7;
    const furn = b.furniture.filter((f) => itemLevel(f) === level);
    const cuts = inner.filter((w) => w.a[0] === w.b[0]).map((w) => w.a[0]);
    const splitSlot = (sl: Slot): Slot[] => {
      let out = [sl];
      for (const x of cuts) out = out.flatMap((o) => (x > o.lo && x < o.hi ? [{ lo: o.lo, hi: x - m }, { lo: x + m, hi: o.hi }] : [o]));
      return out.filter((o) => o.hi - o.lo > 0.5);
    };
    const spansX = (list: CorridorRoom[]): Slot[] => [...list.flatMap((c) => splitSlot({ lo: c.x0 + m, hi: c.x1 - m })), { lo: xL + m, hi: xE - m }];
    addWindows(s.extN, spansX(nCorr), furn);
    addWindows(s.extS, spansX(sCorr), furn);
    addWindows(s.extW, [...(hasNorth ? [{ lo: zN + m, hi: zCn - m }] : []), { lo: zCs + m, hi: zS - m }], furn);
    addWindows(s.extE, [{ lo: zN + m, hi: zS - m }], furn);
  };

  const plateSlots = (list: CorridorRoom[]): Slot[] => list.map((c) => ({ lo: c.door[0] - 0.5, hi: c.door[1] + 0.5 }));
  const plates = (zSide: number): Slot[] =>
    b.furniture
      .filter((f) => f.type === 'nameplate' && itemLevel(f) === b.level && Math.abs(f.z - zSide) < 0.2)
      .map((f) => ({ lo: f.x - FS.nameplate.w / 2 - 0.1, hi: f.x + FS.nameplate.w / 2 + 0.1 }));
  /** Frame de uma sala da coluna leste (u a partir de xL, v a partir de `rect.z`). */
  const columnFrame = (room: RoomSpec, uMin: number, vMin: number, vMax: number): Frame => ({
    id: room.id,
    rect: room.rect,
    forward: true,
    uMin,
    uMax: LOUNGE_W - T_EXT / 2,
    vMin,
    vMax,
    accent: room.accent,
  });

  // ── Térreo ──
  const ground0N = layBand(northRooms, true);
  const ground0S = layBand(southRooms, false);
  const northCorr = ground0N.corr;
  const southCorr = ground0S.corr;
  const innerWalls = [...ground0N.inner, ...ground0S.inner];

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

  furnishLounge(b, columnFrame(lounge, T_INT / 2, T_EXT / 2, D - T_EXT / 2), zN);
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

  // Paredes e janelas do térreo: entrada principal na recepção, terraço a leste do lounge.
  const ground = storeyWalls(0, northRooms, southRooms, northCorr, southCorr, innerWalls);
  ground.extS.openings.push(opening('door', entry[0] - ground.extS.a[0], entry[1] - ground.extS.a[0]));
  const doorZ = (z: number): number => z - ground.extE.a[1];
  ground.extE.openings.push(opening('glass', doorZ(-3.5), doorZ(-1.5)), opening('open', doorZ(-1.5), doorZ(1.5)), opening('glass', doorZ(1.5), doorZ(3.5)));
  walls.push(...ground.list);
  storeyWindows(ground, 0, northCorr, southCorr, northRooms.length > 0, innerWalls);

  // ── 1º andar: eventos e conteúdo ──
  b.level = 1;
  /**
   * Faixa do 1º andar: `head` a oeste (Diretoria, logo acima da suíte do térreo), a sobra em até
   * duas salas de convivência de tipos alternados e a sala fixa no fim (perto da escada).
   */
  const upperBand = (head: BandRoom[], fixedRoom: BandRoom, first: 'reading' | 'chill'): BandRoom[] => {
    const rest = r4(bandW - realW(head) - fixedRoom.w);
    if (rest < LEISURE_MIN_W) {
      fixedRoom.w = r4(fixedRoom.w + rest);
      return [...head, fixedRoom];
    }
    const k = rest > LEISURE_SPLIT_W ? 2 : 1;
    const each = Math.floor((rest / k) * 10 + EPS) / 10;
    const out: BandRoom[] = [];
    for (let i = 0; i < k; i++) {
      const kind = i % 2 === 0 ? first : first === 'reading' ? 'chill' : 'reading';
      const reading = kind === 'reading';
      // Id e rótulo pela posição na faixa (não por contador do andar): a sala do sul não troca
      // de id quando a faixa norte passa a ter duas (o id é a chave da decoração salva).
      const r: BandRoom = {
        kind,
        id: i === 0 ? `${kind}-1` : `${kind}-1-2`,
        label: LEISURE_LABELS[kind][i],
        w: i === 0 ? r4(rest - each * (k - 1)) : each,
        assignW: 0,
        accent: reading ? C.gold : C.sageBright,
        floor: reading ? 'woodDark' : 'carpet',
        members: [],
        sups: [],
      };
      if (reading) r.paint = C.sageDeep;
      out.push(r);
    }
    return [...head, ...out, fixedRoom];
  };
  const diretoria: BandRoom[] = hasCeo
    ? [{ kind: 'ceo', id: 'ceo', label: 'Diretoria', w: CEO_ROOM_W, accent: C.sage, floor: 'woodDark', paint: C.sage, members: [], sups: [] }]
    : [];
  const north1 = upperBand(diretoria, fixed('studio', 'Estúdio', STUDIO_W, C.sage, 'carpet'), 'reading');
  const south1 = upperBand([], fixed('auditorium', 'Auditório', AUDITORIUM_W, C.sageDeep, 'carpet'), 'chill');
  const upperN = layBand(north1, true);
  const upperS = layBand(south1, false);
  const corridor1: RoomSpec = { ...corridor, id: 'corridor-1', rect: { ...corridor.rect }, level: 1 };
  // Coluna leste: vão da escada (pé da escada, lance A e o lance B que sobe dele), patamar a leste
  // (chegada do A, saída do B) e o lounge do andar ao sul. As salas cobrem o andar sem sobrepor.
  const stairwell1: RoomSpec = { id: 'stairwell-1', kind: 'stairwell', label: 'Escada', rect: { x: xL, z: zN, w: r4(stairX1 - xL), d: r4(stairZ1 - zN) }, floor: 'wood', accent: C.gold, level: 1 };
  const landing1: RoomSpec = { id: 'landing-1', kind: 'corridor', label: 'Patamar', rect: { x: stairX1, z: zN, w: r4(xE - stairX1), d: r4(stairZ1 - zN) }, floor: 'wood', accent: C.gold, level: 1 };
  const lounge1: RoomSpec = { id: 'lounge-1', kind: 'lounge', label: 'Lounge do 1º andar', rect: { x: xL, z: stairZ1, w: LOUNGE_W, d: r4(zS - stairZ1) }, floor: 'wood', accent: C.sage, level: 1 };
  rooms.push(corridor1, stairwell1, landing1, lounge1);
  stairsAt(b, columnFrame(stairwell1, 0, 0, stairwell1.rect.d), 1);
  furnishLoungeUpper(b, columnFrame(lounge1, T_INT / 2, 0, lounge1.rect.d - T_EXT / 2), r4(stairZ1 - zN));
  furnishCorridor(b, corridor1, [...plateSlots(upperN.corr), ...plates(zCn + 0.08)], [...plateSlots(upperS.corr), ...plates(zCs - 0.08)]);
  const upperInner = [...upperN.inner, ...upperS.inner];
  const first = storeyWalls(1, north1, south1, upperN.corr, upperS.corr, upperInner);
  const glassZ = (z: number): number => z - first.extE.a[1];
  first.extE.openings.push(opening('glass', glassZ(-3.5), glassZ(-1.5)), opening('glass', glassZ(-1.5), glassZ(1.5)), opening('glass', glassZ(1.5), glassZ(3.5)));
  walls.push(...first.list);
  storeyWindows(first, 1, upperN.corr, upperS.corr, true, upperInner);

  // ── Laje: deque sobre a coluna leste e heliponto logo a oeste (o resto da laje não é andável) ──
  b.level = 2;
  const rooftop: RoomSpec = { id: 'rooftop', kind: 'rooftop', label: 'Terraço da laje', rect: { x: xL, z: zN, w: LOUNGE_W, d: D }, floor: 'deck', accent: C.sageBright, outdoor: true, level: 2 };
  const helipad: RoomSpec = {
    id: HELIPAD_ROOM,
    kind: 'rooftop',
    label: 'Heliponto',
    rect: { x: r4(xL - HELIPAD_W), z: zN, w: HELIPAD_W, d: D },
    floor: 'concrete',
    accent: C.gold,
    outdoor: true,
    level: 2,
  };
  rooms.push(rooftop, helipad);
  furnishRooftop(b, { ...columnFrame(rooftop, 0, 0, D), uMax: LOUNGE_W });
  furnishHelipad(b, { id: helipad.id, rect: helipad.rect, forward: true, uMin: 0, uMax: HELIPAD_W, vMin: 0, vMax: D, accent: helipad.accent });
  b.level = 0;

  // ── Spots: aproximação andável (entre móveis e paredes do próprio andar) ──
  resolveApproaches(b.pending, b.furniture, walls);

  // ── Andares e escada ──
  const levels: LevelInfo[] = [
    { index: 0, label: 'Térreo', elevation: 0, kind: 'floor' },
    { index: 1, label: '1º andar', elevation: LEVEL_H, kind: 'floor' },
    { index: 2, label: 'Laje', elevation: r4(2 * LEVEL_H), kind: 'roof' },
  ];
  const flight = (id: string, lower: number, z: number, fromX: number, toX: number): StairLink => {
    const dir = Math.sign(toX - fromX);
    const bottom: Vec2 = [r4(fromX - dir * STAIR_LANDING), z];
    const top: Vec2 = [r4(toX + dir * STAIR_LANDING), z];
    return { id, lower, upper: lower + 1, bottom, top, path: [[bottom[0], z], [fromX, z], [toX, z], [top[0], z]] };
  };
  const stairs: StairLink[] = [flight('stair-0-1', 0, laneA, stairX0, stairX1), flight('stair-1-2', 1, laneB, stairX1, stairX0)];

  // ── Índices ──
  if (hasCeo) for (const hmn of humans) desks[hmn.id] = desks[CEO_ID];
  const deskByAgent: Record<string, string> = {};
  for (const a of agents) if (desks[a.id]) deskByAgent[a.id] = desks[a.id];
  if (hasCeo && desks[CEO_ID]) deskByAgent[CEO_ID] = desks[CEO_ID];
  const roomBySector: Record<string, string> = {};
  for (const r of [...northRooms, ...southRooms]) if ((r.kind === 'sector' || r.kind === 'noc') && r.sectorId) roomBySector[r.sectorId] = r.id;
  if (hasCoo) {
    // Setor do supervisor → a suíte dele; setor sem sala de outro supervisor → a sala onde ele senta.
    if (supSectorId) roomBySector[supSectorId] = 'coo';
    const spotRoom = new Map(b.spots.map((sp) => [sp.id, sp.roomId] as const));
    for (const s of sups) {
      const sid = validSector(s.sectorId);
      if (sid && !roomBySector[sid]) roomBySector[sid] = spotRoom.get(desks[s.id]) ?? 'coo';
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
    levels,
    stairs,
  };
}

// ─── Andares (consultas sobre a planta) ──────────────────────────────────────

const GROUND_LEVEL: LevelInfo = { index: 0, label: 'Térreo', elevation: 0, kind: 'floor' };

/** Andar de um item da planta (sala, parede, móvel, spot): ausente = 0 (térreo). */
export function itemLevel(o: { level?: number }): number {
  return o.level ?? 0;
}

/** Andares da planta em ordem; planta sem `levels` = só o térreo. */
export function planLevels(plan: FloorPlan): LevelInfo[] {
  return plan.levels && plan.levels.length > 0 ? plan.levels : [GROUND_LEVEL];
}

/** Andar da sala `roomId` (0 se ela não existe, ex.: 'site' do jardim). */
export function levelOf(plan: FloorPlan, roomId: string): number {
  const room = plan.rooms.find((r) => r.id === roomId);
  return room ? itemLevel(room) : 0;
}

/** Altura do piso do andar (m); andar fora de `levels` cai em level * LEVEL_H. */
export function levelElevation(plan: FloorPlan, level: number): number {
  return planLevels(plan).find((l) => l.index === level)?.elevation ?? level * LEVEL_H;
}

/**
 * Lances para ir do andar `from` ao `to`, na ordem de uso: `up` = percorre o path de bottom a top.
 * Vazio quando from === to; null quando falta lance entre dois andares do caminho.
 */
export function stairRoute(plan: FloorPlan, from: number, to: number): Array<{ link: StairLink; up: boolean }> | null {
  const out: Array<{ link: StairLink; up: boolean }> = [];
  const step = to > from ? 1 : -1;
  for (let l = from; l !== to; l += step) {
    const lower = step > 0 ? l : l - 1;
    const link = (plan.stairs ?? []).find((s) => s.lower === lower && s.upper === lower + 1);
    if (!link) return null;
    out.push({ link, up: step > 0 });
  }
  return out;
}
