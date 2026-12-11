/**
 * Modo decoração — modelo PURO (sem three/DOM): overrides salvos por empresa sobre a
 * planta procedural, catálogo, travas, validação de posição e alcance.
 *
 * Assinaturas fixas (consumidas por engine/decor-controller/UI).
 */
import { FURNITURE_SIZES, blockingFootprint } from './furniture-sizes';
import { approachSolver } from './layout';
import type { ApproachPref, ApproachSolver } from './layout';
import { NavGrid } from './nav';
import type {
  DecorAdded,
  DecorOverrides,
  DecorPlacement,
  DecorRoomInfo,
  DecorRoomStyle,
  FloorKind,
  FloorPlan,
  FurnitureSpec,
  FurnitureType,
  Rect,
  RoomKind,
  RoomSpec,
  Spot,
  SpotKind,
  SpotPose,
  Vec2,
  WallSpec,
} from './types';

export interface CatalogItem {
  type: FurnitureType;
  /** Nome PT-BR exibido no card. */
  label: string;
}

export interface CatalogCategory {
  id: 'office' | 'living' | 'kitchen' | 'leisure' | 'plants' | 'garden';
  label: string;
  items: CatalogItem[];
}

export interface DecorLock {
  movable: boolean;
  removable: boolean;
  /** Motivo PT-BR quando algo está travado. */
  reason?: string;
}

/** Passo da grade de posicionamento (m). */
export const DECOR_GRID = 0.25;
/** Passo fino (Shift). */
export const DECOR_GRID_FINE = 0.05;

const LABELS: Record<FurnitureType, string> = {
  desk: 'Mesa',
  deskChair: 'Cadeira',
  monitor: 'Monitor',
  ceoDesk: 'Mesa da diretoria',
  execChair: 'Cadeira executiva',
  meetingTable: 'Mesa de reunião',
  meetingChair: 'Cadeira de reunião',
  tvScreen: 'TV',
  whiteboard: 'Quadro branco',
  sofa: 'Sofá',
  sofaL: 'Sofá em L',
  armchair: 'Poltrona',
  beanbag: 'Pufe',
  coffeeTable: 'Mesa de centro',
  rug: 'Tapete',
  coffeeMachine: 'Cafeteira',
  kitchenCounter: 'Bancada',
  fridge: 'Geladeira',
  waterCooler: 'Bebedouro',
  barStool: 'Banqueta',
  diningTable: 'Mesa de refeição',
  diningChair: 'Cadeira de refeição',
  toiletStall: 'Cabine do banheiro',
  sinkCounter: 'Pia',
  bookshelf: 'Estante',
  cabinet: 'Armário',
  plantLarge: 'Planta grande',
  plantSmall: 'Planta pequena',
  plantHanging: 'Planta pendente',
  floorLamp: 'Luminária de piso',
  pendantLamp: 'Pendente',
  receptionDesk: 'Recepção',
  logoWall: 'Painel da marca',
  nameplate: 'Placa',
  outdoorSofa: 'Sofá externo',
  pergola: 'Pergolado',
  tree: 'Árvore',
  bush: 'Arbusto',
  rock: 'Pedra',
  groundLight: 'Luz de jardim',
  bench: 'Banco',
  printer: 'Impressora',
  phoneBooth: 'Cabine de ligação',
  serverRack: 'Rack de servidores',
  nocWall: 'Telão de status',
  consoleDesk: 'Mesa de monitoramento',
  studioCamera: 'Câmera',
  ringLight: 'Ring light',
  podcastTable: 'Mesa de podcast',
  backdrop: 'Painel do estúdio',
  acousticPanel: 'Painel acústico',
  stage: 'Palco',
  podium: 'Púlpito',
  auditoriumSeat: 'Poltrona de auditório',
  projectionScreen: 'Tela de projeção',
  poolTable: 'Mesa de sinuca',
  arcadeCabinet: 'Fliperama',
  consoleStand: 'Videogame',
  dartboard: 'Alvo de dardos',
  microwave: 'Micro-ondas',
  stairs: 'Escada',
  stairHouse: 'Casinha da escada',
  railing: 'Guarda-corpo',
  barCounter: 'Balcão de bar',
  parasol: 'Guarda-sol',
  planter: 'Floreira',
  helicopter: 'Helicóptero',
  helipadMarking: 'Área de pouso',
  windsock: 'Biruta',
};

function category(id: CatalogCategory['id'], label: string, types: FurnitureType[]): CatalogCategory {
  return { id, label, items: types.map((type) => ({ type, label: LABELS[type] })) };
}

export const DECOR_CATALOG: readonly CatalogCategory[] = [
  category('office', 'Escritório', ['desk', 'deskChair', 'execChair', 'bookshelf', 'cabinet', 'printer', 'phoneBooth', 'meetingChair', 'serverRack']),
  category('living', 'Estar', ['sofa', 'sofaL', 'armchair', 'beanbag', 'coffeeTable', 'rug', 'floorLamp']),
  // Sem micro-ondas: ele só existe em cima da bancada gerada (preso a ela).
  category('kitchen', 'Copa', ['coffeeMachine', 'waterCooler', 'fridge', 'kitchenCounter', 'diningTable', 'diningChair', 'barStool']),
  category('leisure', 'Lazer e estúdio', ['poolTable', 'arcadeCabinet', 'consoleStand', 'ringLight', 'studioCamera', 'podcastTable', 'auditoriumSeat']),
  category('plants', 'Plantas e luz', ['plantLarge', 'plantSmall', 'plantHanging', 'pendantLamp']),
  // Área externa: jardim, terraço e laje (guarda-sol, floreira e balcão só entram em área externa).
  category('garden', 'Externo', ['tree', 'bush', 'rock', 'bench', 'outdoorSofa', 'groundLight', 'parasol', 'planter', 'barCounter']),
];

const USER_PREFIX = 'user:';
const HEX = /^#[0-9a-f]{6}$/i;
const FLOOR_KINDS: ReadonlySet<string> = new Set<FloorKind>(['wood', 'woodDark', 'tile', 'carpet', 'concrete', 'deck', 'marble']);
const GARDEN_ONLY: ReadonlySet<FurnitureType> = new Set<FurnitureType>(['tree', 'bush', 'rock']);
const INDOOR_ONLY: ReadonlySet<FurnitureType> = new Set<FurnitureType>([
  'desk',
  'deskChair',
  'execChair',
  'bookshelf',
  'cabinet',
  'printer',
  'phoneBooth',
  'coffeeMachine',
  'waterCooler',
  'fridge',
  'kitchenCounter',
  'ceoDesk',
  'receptionDesk',
  'sinkCounter',
  'toiletStall',
  'tvScreen',
  'whiteboard',
  'monitor',
  'serverRack',
  'nocWall',
  'consoleDesk',
  'studioCamera',
  'ringLight',
  'podcastTable',
  'backdrop',
  'acousticPanel',
  'stage',
  'podium',
  'auditoriumSeat',
  'projectionScreen',
  'poolTable',
  'arcadeCabinet',
  'consoleStand',
  'dartboard',
  'microwave',
]);
/** Só em área externa (jardim, terraço, laje). */
const OUTDOOR_ONLY: ReadonlySet<FurnitureType> = new Set<FurnitureType>(['parasol', 'planter', 'barCounter']);
/** Escada e casinha da escada: a ligação entre os andares depende delas. */
const STAIR_TYPES: ReadonlySet<FurnitureType> = new Set<FurnitureType>(['stairs', 'stairHouse']);
/** Heliponto: helicóptero, área de pouso e biruta são fixos (fora do catálogo). */
const HELIPAD_TYPES: ReadonlySet<FurnitureType> = new Set<FurnitureType>(['helicopter', 'helipadMarking', 'windsock']);
/** Cadeiras soltas (não bloqueiam a navegação): um móvel bloqueante não pode ficar em cima delas. */
const CHAIR_TYPES: ReadonlySet<FurnitureType> = new Set<FurnitureType>(['deskChair', 'execChair', 'meetingChair', 'diningChair', 'barStool', 'auditoriumSeat']);
/** Assentos de descanso: na laje viram lugar da laje (a simulação escolhe a laje por esse tipo). */
const REST_SEATS: ReadonlySet<SpotKind> = new Set<SpotKind>(['sofa', 'armchair', 'beanbag', 'outdoorSeat', 'counter']);
/** Rótulo dos spots sem móvel dono. */
const LOOSE_SPOT_LABELS: Partial<Record<SpotKind, string>> = { standTalk: 'ponto de conversa', window: 'lugar da janela' };
/** Folga de cada lado do vão de porta/aberto. */
const DOOR_CLEAR = 0.7;
/** Meia largura da área livre em volta do patamar de cada lance (StairLink.bottom/top). */
const LANDING_CLEAR = 0.4;
const NAV_CELL = 0.25;
/** Mesma folga que a grade de navegação dá aos móveis (nav.ts): a passagem continua andável. */
const NAV_PAD = 0.1;
/**
 * Folga entre pegada e ponto de aproximação: a mesma da busca do layout.ts (folga da grade +
 * meia diagonal de célula), para o ponto continuar numa célula andável.
 */
const APPROACH_CLEAR = 0.3;
/** Meia largura de um personagem parado (assento/ponto de uso contra parede). */
const BODY_HALF = 0.15;
/** Meia largura do ponto de assento contra a pegada de outro móvel. */
const SEAT_HALF = 0.05;
const OVERLAP_TOL = 1e-3;
const HALF_PI = Math.PI / 2;
const TAU = Math.PI * 2;
/**
 * Jardim a leste do centro do prédio: posição medida a partir da parede leste (que anda para
 * fora quando a equipe cresce) em vez do canto oeste do terreno. 'site' segue medido a partir
 * do canto oeste de plan.site, que fica a distância fixa da parede oeste; entradas antigas
 * com 'site' continuam válidas (e a rede de segurança do applyDecor descarta as que caírem
 * dentro de uma sala).
 */
const SITE_EAST = 'site-e';
// Tetos do JSON externo: um registro remoto gigante não pode travar o escritório.
const MAX_MOVED = 2000;
const MAX_REMOVED = 2000;
const MAX_ADDED = 500;
const MAX_ROOMS = 200;

export function emptyDecor(): DecorOverrides {
  return { v: 1, moved: {}, removed: [], added: [], rooms: {} };
}

export function isDecorEmpty(ov: DecorOverrides | null | undefined): boolean {
  if (!ov) return true;
  return (
    Object.keys(ov.moved).length === 0 &&
    ov.removed.length === 0 &&
    ov.added.length === 0 &&
    Object.values(ov.rooms).every((s) => typeof s.paint !== 'string' && s.floor === undefined)
  );
}

// ─── Validação de JSON externo ───────────────────────────────────────────────

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isType(v: unknown): v is FurnitureType {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(FURNITURE_SIZES, v);
}

function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isId(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= 200 && v !== '__proto__';
}

function readPlacement(v: Record<string, unknown>): DecorPlacement | null {
  if (!isType(v.type) || !isId(v.roomId) || !isNum(v.dx) || !isNum(v.dz) || !isNum(v.rot)) return null;
  return { type: v.type, roomId: v.roomId, dx: v.dx, dz: v.dz, rot: v.rot };
}

/** Valida/normaliza JSON vindo do banco/localStorage. null se irrecuperável. */
export function sanitizeDecor(raw: unknown): DecorOverrides | null {
  if (!isRecord(raw)) return null;
  if (raw.v !== undefined && raw.v !== 1) return null;
  const out = emptyDecor();

  // Acima do teto, fica com as primeiras entradas válidas na ordem do JSON.
  if (isRecord(raw.moved)) {
    let n = 0;
    for (const id in raw.moved) {
      if (n >= MAX_MOVED) break;
      if (!Object.prototype.hasOwnProperty.call(raw.moved, id)) continue;
      const value = raw.moved[id];
      // Só ids gerados (`${roomId}:${type}-${n}`); itens do usuário mudam de lugar dentro de `added`.
      if (!isId(id) || !id.includes(':') || id.startsWith(USER_PREFIX) || !isRecord(value)) continue;
      const p = readPlacement(value);
      if (!p) continue;
      out.moved[id] = p;
      n++;
    }
  }

  if (Array.isArray(raw.removed)) {
    const seen = new Set<string>();
    for (const r of raw.removed) {
      if (out.removed.length >= MAX_REMOVED) break;
      if (!isRecord(r) || !isId(r.id) || !isType(r.type) || seen.has(r.id)) continue;
      seen.add(r.id);
      out.removed.push({ id: r.id, type: r.type });
    }
  }

  if (Array.isArray(raw.added)) {
    const seen = new Set<string>();
    for (const a of raw.added) {
      if (out.added.length >= MAX_ADDED) break;
      if (!isRecord(a) || !isId(a.id) || !a.id.startsWith(USER_PREFIX) || a.id.length <= USER_PREFIX.length || seen.has(a.id)) continue;
      const p = readPlacement(a);
      if (!p) continue;
      seen.add(a.id);
      const item: DecorAdded = { id: a.id, ...p };
      if (typeof a.color === 'string' && HEX.test(a.color)) item.color = a.color;
      if (isNum(a.variant) && a.variant >= 0) item.variant = Math.floor(a.variant);
      out.added.push(item);
    }
  }

  if (isRecord(raw.rooms)) {
    let n = 0;
    for (const id in raw.rooms) {
      if (n >= MAX_ROOMS) break;
      if (!Object.prototype.hasOwnProperty.call(raw.rooms, id)) continue;
      const value = raw.rooms[id];
      if (!isId(id) || !isRecord(value)) continue;
      const style: DecorRoomStyle = {};
      if (value.paint === null) style.paint = null;
      else if (typeof value.paint === 'string' && HEX.test(value.paint)) style.paint = value.paint;
      if (typeof value.floor === 'string' && FLOOR_KINDS.has(value.floor)) style.floor = value.floor as FloorKind;
      if (style.paint === undefined && style.floor === undefined) continue;
      out.rooms[id] = style;
      n++;
    }
  }
  return out;
}

/** Cópia profunda (para pilha de desfazer). */
export function cloneDecor(ov: DecorOverrides): DecorOverrides {
  return JSON.parse(JSON.stringify(ov)) as DecorOverrides;
}

// ─── Utilidades geométricas ──────────────────────────────────────────────────

function r4(n: number): number {
  const v = Math.round(n * 1e4) / 1e4;
  return v === 0 ? 0 : v;
}

/** (-PI, PI], sem ruído em múltiplos de PI/4 (mesma regra da planta). */
function normRot(a: number): number {
  let r = a % TAU;
  if (r > Math.PI) r -= TAU;
  if (r <= -Math.PI) r += TAU;
  const q = Math.round(r / (Math.PI / 4));
  if (Math.abs(r - q * (Math.PI / 4)) < 1e-9) r = q * (Math.PI / 4);
  if (r <= -Math.PI + 1e-12) r = Math.PI;
  return r === 0 ? 0 : r;
}

function isRightAngle(rot: number): boolean {
  const q = rot / HALF_PI;
  return Math.abs(q - Math.round(q)) < 1e-6;
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function inRect(r: Rect, x: number, z: number): boolean {
  return x >= r.x && x <= r.x + r.w && z >= r.z && z <= r.z + r.d;
}

/** Andar de sala, parede, móvel ou spot (ausente = térreo). */
export function levelOf(item: { level?: number }): number {
  return item.level ?? 0;
}

function onLevel<T extends { level?: number }>(list: readonly T[], level: number): T[] {
  return list.filter((item) => levelOf(item) === level);
}

/** Vãos da escada do andar (salas sem piso). */
function wellsOn(plan: FloorPlan, level: number): RoomSpec[] {
  return plan.rooms.filter((r) => r.kind === 'stairwell' && levelOf(r) === level);
}

function inWell(wells: readonly RoomSpec[], x: number, z: number): boolean {
  return wells.some((r) => inRect(r.rect, x, z));
}

/**
 * Busca de approach do andar: só móveis e paredes dele, e o vão da escada entra como obstáculo
 * (do lado do patamar ele não tem guarda-corpo, e a busca acharia um ponto no ar).
 */
function levelSolver(plan: FloorPlan, furniture: readonly FurnitureSpec[], level: number): ApproachSolver {
  const voids = wellsOn(plan, level).map(
    (r): FurnitureSpec => ({ id: `void:${r.id}`, type: 'stairs', x: r.rect.x + r.rect.w / 2, z: r.rect.z + r.rect.d / 2, rot: 0, roomId: r.id, footprint: { w: r.rect.w, d: r.rect.d } }),
  );
  return approachSolver([...onLevel(furniture, level), ...voids], onLevel(plan.walls, level));
}

/** Referencial de uma posição salva: origem de dx/dz, retângulo que contém o centro e a sala gravada no móvel. */
interface Anchor {
  x: number;
  z: number;
  rect: Rect;
  roomId: string;
  level: number;
  /** Vão da escada: nada fica gravado nele (não tem piso). */
  void: boolean;
}

function anchorFor(plan: FloorPlan, roomId: string): Anchor | undefined {
  const { site, bounds } = plan;
  if (roomId === 'site') return { x: site.x, z: site.z, rect: site, roomId: 'site', level: 0, void: false };
  if (roomId === SITE_EAST) return { x: bounds.x + bounds.w, z: site.z, rect: site, roomId: 'site', level: 0, void: false };
  const r = plan.rooms.find((room) => room.id === roomId);
  return r ? { x: r.rect.x, z: r.rect.z, rect: r.rect, roomId, level: levelOf(r), void: r.kind === 'stairwell' } : undefined;
}

/**
 * Onde procurar a aproximação: a sala; no jardim, só a faixa do terreno do lado de fora
 * do prédio em que o ponto está (o terreno inteiro contém o prédio, e a busca acharia
 * um ponto dentro de uma sala, do outro lado da parede externa).
 */
function regionFor(plan: FloorPlan, roomId: string, x: number, z: number): Rect {
  if (roomId !== 'site') {
    const r = plan.rooms.find((room) => room.id === roomId);
    if (r) return r.rect;
  }
  const { site: s, bounds: b } = plan;
  const bx1 = b.x + b.w;
  const bz1 = b.z + b.d;
  if (z <= b.z) return { x: s.x, z: s.z, w: s.w, d: b.z - s.z };
  if (z >= bz1) return { x: s.x, z: bz1, w: s.w, d: s.z + s.d - bz1 };
  if (x <= b.x) return { x: s.x, z: s.z, w: b.x - s.x, d: s.d };
  if (x >= bx1) return { x: bx1, z: s.z, w: s.x + s.w - bx1, d: s.d };
  return s;
}

/** Sala em que o móvel fica gravado: na divisa entre duas salas, a que ele já tinha. */
function homeOf(plan: FloorPlan, spec: FurnitureSpec, room: RoomSpec | 'site'): RoomSpec | 'site' {
  if (room === 'site') return room;
  const own = plan.rooms.find((r) => r.id === spec.roomId);
  return own && levelOf(own) === levelOf(spec) && inRect(own.rect, spec.x, spec.z) ? own : room;
}

function inHome(plan: FloorPlan, home: RoomSpec | 'site', x: number, z: number): boolean {
  return home === 'site' ? roomAt(plan, x, z) === 'site' : inRect(home.rect, x, z);
}

/** Local (frente = +Z) → mundo, rotação Y do three. */
function toWorld(x: number, z: number, rot: number, lx: number, lz: number): Vec2 {
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  return [x + c * lx + s * lz, z - s * lx + c * lz];
}

/** Translação + rotação em torno do centro antigo: leva (ox, oz, orot) para (nx, nz, nrot). */
function rigid(ox: number, oz: number, orot: number, nx: number, nz: number, nrot: number): { delta: number; point(x: number, z: number): Vec2 } {
  const delta = nrot - orot;
  return { delta, point: (x, z) => toWorld(nx, nz, delta, x - ox, z - oz) };
}

/** Centro dentro do retângulo com margem de meia pegada (girada); sem pegada, a medida do móvel. */
function clampInto(rect: Rect, type: FurnitureType, size: { w: number; d: number } | undefined, rot: number, x: number, z: number): Vec2 {
  const base = FURNITURE_SIZES[type];
  const fp = blockingFootprint(type, size);
  const w = fp?.w ?? size?.w ?? base.w;
  const d = fp?.d ?? size?.d ?? base.d;
  const c = Math.abs(Math.cos(rot));
  const s = Math.abs(Math.sin(rot));
  const ex = (c * w + s * d) / 2;
  const ez = (s * w + c * d) / 2;
  const clamp = (v: number, lo: number, hi: number): number => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));
  return [clamp(x, rect.x + ex, rect.x + rect.w - ex), clamp(z, rect.z + ez, rect.z + rect.d - ez)];
}

interface Box {
  x: number;
  z: number;
  hw: number;
  hd: number;
  rot: number;
}

function corners(b: Box): Vec2[] {
  return [
    toWorld(b.x, b.z, b.rot, -b.hw, -b.hd),
    toWorld(b.x, b.z, b.rot, b.hw, -b.hd),
    toWorld(b.x, b.z, b.rot, b.hw, b.hd),
    toWorld(b.x, b.z, b.rot, -b.hw, b.hd),
  ];
}

/** Menor sobreposição entre os eixos separadores (SAT); <= 0 = não se tocam. */
function penetration(a: Box, b: Box): number {
  const ca = corners(a);
  const cb = corners(b);
  let min = Infinity;
  for (const f of [a, b]) {
    const c = Math.cos(f.rot);
    const s = Math.sin(f.rot);
    for (const [ax, az] of [
      [c, -s],
      [s, c],
    ]) {
      let a0 = Infinity;
      let a1 = -Infinity;
      let b0 = Infinity;
      let b1 = -Infinity;
      for (const [x, z] of ca) {
        const p = x * ax + z * az;
        a0 = Math.min(a0, p);
        a1 = Math.max(a1, p);
      }
      for (const [x, z] of cb) {
        const p = x * ax + z * az;
        b0 = Math.min(b0, p);
        b1 = Math.max(b1, p);
      }
      min = Math.min(min, Math.min(a1, b1) - Math.max(a0, b0));
    }
  }
  return min;
}

function reach(b: Box): number {
  return Math.hypot(b.hw, b.hd);
}

/** Ponto estritamente dentro da caixa (com tolerância). */
function covers(b: Box, x: number, z: number): boolean {
  const dx = x - b.x;
  const dz = z - b.z;
  const c = Math.cos(b.rot);
  const s = Math.sin(b.rot);
  return Math.abs(c * dx - s * dz) < b.hw - OVERLAP_TOL && Math.abs(s * dx + c * dz) < b.hd - OVERLAP_TOL;
}

function chairBox(f: FurnitureSpec): Box {
  const size = f.size ?? FURNITURE_SIZES[f.type];
  return { x: f.x, z: f.z, hw: size.w / 2, hd: size.d / 2, rot: f.rot };
}

function footprintBox(f: FurnitureSpec): Box | null {
  if (!f.footprint) return null;
  return { x: f.x, z: f.z, hw: f.footprint.w / 2, hd: f.footprint.d / 2, rot: f.rot };
}

/** Trechos cheios da parede (vãos de porta/aberto excluídos) como caixas alinhadas aos eixos. */
function wallSegments(w: WallSpec): Box[] {
  const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
  if (len < 1e-6) return [];
  const ux = (w.b[0] - w.a[0]) / len;
  const uz = (w.b[1] - w.a[1]) / len;
  const gaps = w.openings
    .filter((o) => o.kind === 'door' || o.kind === 'open')
    .map((o) => [Math.min(o.t0, o.t1), Math.max(o.t0, o.t1)] as const)
    .sort((p, q) => p[0] - q[0]);
  const out: Box[] = [];
  let t = 0;
  const push = (t0: number, t1: number): void => {
    if (t1 - t0 < 1e-6) return;
    const mid = (t0 + t1) / 2;
    const half = (t1 - t0) / 2;
    const x = w.a[0] + ux * mid;
    const z = w.a[1] + uz * mid;
    const alongX = Math.abs(ux) > Math.abs(uz);
    out.push({ x, z, hw: alongX ? half : w.thickness / 2, hd: alongX ? w.thickness / 2 : half, rot: 0 });
  };
  for (const [g0, g1] of gaps) {
    push(t, g0);
    t = Math.max(t, g1);
  }
  push(t, len);
  return out;
}

function lowerLabel(type: FurnitureType): string {
  const l = LABELS[type];
  return /^[A-Z]{2}/.test(l) ? l : l.charAt(0).toLowerCase() + l.slice(1);
}

// ─── Aplicação ───────────────────────────────────────────────────────────────

/**
 * Aplica overrides sobre a planta gerada SEM mutar a entrada. Entradas obsoletas
 * (id inexistente, tipo diferente, sala sumiu, tipo desconhecido, sala de outro andar,
 * vão da escada) são ignoradas. Peças presas (attachedTo) e spots (furnitureId) acompanham
 * o móvel movido/removido; nada troca de andar (o andar vem da sala gravada).
 */
export function applyDecor(base: FloorPlan, ov: DecorOverrides | null | undefined): FloorPlan {
  if (!ov || isDecorEmpty(ov)) return base;

  const rooms = base.rooms.map((r) => {
    const st = Object.prototype.hasOwnProperty.call(ov.rooms, r.id) ? ov.rooms[r.id] : undefined;
    if (!st) return r;
    const next: RoomSpec = { ...r };
    // paint null = padrão gerado, que é o que `base` já tem.
    if (typeof st.paint === 'string') next.paint = st.paint;
    if (st.floor !== undefined && FLOOR_KINDS.has(st.floor)) next.floor = st.floor;
    return next;
  });

  // Removidos (com as peças presas e os spots ligados).
  const drop = new Set<string>();
  const baseById = new Map(base.furniture.map((f) => [f.id, f]));
  for (const r of ov.removed) {
    const f = baseById.get(r.id);
    if (!f || f.type !== r.type || drop.has(f.id) || !decorLock(base, f).removable) continue;
    drop.add(f.id);
    for (const a of base.furniture) if (a.attachedTo === f.id) drop.add(a.id);
  }
  const furniture = drop.size > 0 ? base.furniture.filter((f) => !drop.has(f.id)) : base.furniture.slice();
  let spots = drop.size > 0 ? base.spots.filter((s) => !s.furnitureId || !drop.has(s.furnitureId)) : base.spots.slice();

  // Movidos: transformação rígida do móvel, dos presos e dos spots ligados.
  const movedSpots = new Set<string>();
  const index = new Map(furniture.map((f, i) => [f.id, i]));
  for (const [id, pl] of Object.entries(ov.moved)) {
    const i = index.get(id);
    if (i === undefined) continue;
    const f = furniture[i];
    if (f.type !== pl.type || !isNum(pl.dx) || !isNum(pl.dz) || !isNum(pl.rot) || !decorLock(base, f).movable) continue;
    const anchor = anchorFor(base, pl.roomId);
    if (!anchor || anchor.void || anchor.level !== levelOf(f)) continue;
    const rot = normRot(pl.rot);
    const [nx, nz] = clampInto(anchor.rect, f.type, f.size, rot, anchor.x + pl.dx, anchor.z + pl.dz);
    const x = r4(nx);
    const z = r4(nz);
    // Jardim salvo que caiu dentro de uma sala (entrada antiga, prédio mudou): fica onde foi gerado.
    if (anchor.roomId === 'site' && roomAt(base, x, z) !== 'site') continue;
    const roomId = anchor.roomId;
    const move = rigid(f.x, f.z, f.rot, x, z, rot);
    // Peça presa que sairia da sala (ex.: mesa da reunião geral que cresceu com o time depois
    // de movida): a entrada fica obsoleta e o conjunto volta à pose gerada.
    const r = anchor.rect;
    const outside = furniture.some((a) => {
      if (a.attachedTo !== f.id) return false;
      const [ax, az] = move.point(a.x, a.z);
      // Meia medida da peça (girada ou não, o lado menor basta para não entrar na parede).
      const sz = FURNITURE_SIZES[a.type];
      const m = Math.min(sz.w, sz.d) / 2;
      return ax < r.x + m || ax > r.x + r.w - m || az < r.z + m || az > r.z + r.d - m;
    });
    // Peça presa que cairia em cima de outro móvel ou cadeira (a planta ganhou peças presas
    // depois de salvo, ex.: cadeiras de visita das suítes): mesma regra, volta à pose gerada.
    const own = new Set([f.id, ...furniture.filter((a) => a.attachedTo === f.id).map((a) => a.id)]);
    const onTop = furniture.some((a) => {
      if (a.attachedTo !== f.id) return false;
      const [ax, az] = move.point(a.x, a.z);
      return furniture.some((o) => {
        if (own.has(o.id) || levelOf(o) !== levelOf(f)) return false;
        const box = footprintBox(o) ?? (FURNITURE_SIZES[o.type].seat !== undefined ? chairBox(o) : null);
        return box !== null && covers(box, ax, az);
      });
    });
    if (outside || onTop) continue;
    furniture[i] = { ...f, x, z, rot, roomId };
    const owners = new Set([f.id]);
    furniture.forEach((a, k) => {
      if (a.attachedTo !== f.id) return;
      owners.add(a.id);
      const [ax, az] = move.point(a.x, a.z);
      furniture[k] = { ...a, x: r4(ax), z: r4(az), rot: normRot(a.rot + move.delta), roomId };
    });
    spots = spots.map((s) => {
      if (!s.furnitureId || !owners.has(s.furnitureId)) return s;
      movedSpots.add(s.id);
      const [sx, sz] = move.point(s.x, s.z);
      const next: Spot = { ...s, x: r4(sx), z: r4(sz), rot: normRot(s.rot + move.delta), roomId };
      if (s.approach) {
        const [ax, az] = move.point(s.approach[0], s.approach[1]);
        next.approach = [r4(ax), r4(az)];
      }
      return next;
    });
  }

  // Adicionados pelo usuário.
  const added: FurnitureSpec[] = [];
  const ids = new Set(furniture.map((f) => f.id));
  const roomsPlan: FloorPlan = { ...base, rooms };
  for (const a of ov.added) {
    if (!isType(a.type) || !a.id.startsWith(USER_PREFIX) || ids.has(a.id) || !isNum(a.dx) || !isNum(a.dz) || !isNum(a.rot)) continue;
    const anchor = anchorFor(base, a.roomId);
    if (!anchor || anchor.void) continue;
    const rot = normRot(a.rot);
    const [x, z] = clampInto(anchor.rect, a.type, undefined, rot, anchor.x + a.dx, anchor.z + a.dz);
    if (anchor.roomId === 'site' && roomAt(base, x, z) !== 'site') continue;
    const spec = makeAddedSpec(roomsPlan, a.type, a.id, x, z, rot, anchor.level);
    // A sala salva manda (o centro pode cair na divisa entre duas salas).
    spec.roomId = anchor.roomId;
    if (a.color && HEX.test(a.color)) spec.color = a.color;
    if (isNum(a.variant) && a.variant >= 0) spec.variant = Math.floor(a.variant);
    ids.add(a.id);
    furniture.push(spec);
    added.push(spec);
  }

  const plan: FloorPlan = { ...base, rooms, furniture, spots };
  if (movedSpots.size === 0 && added.length === 0) return plan;

  // Um solver por andar: o approach só esbarra em móveis e paredes do próprio andar.
  const solvers = new Map<number, ApproachSolver>();
  const solverAt = (level: number): ApproachSolver => {
    let solver = solvers.get(level);
    if (!solver) {
      solver = levelSolver(base, furniture, level);
      solvers.set(level, solver);
    }
    return solver;
  };
  // Aproximação rígida que caiu em móvel/parede/fora da sala: refaz a busca a partir da mesma direção.
  plan.spots = spots.map((s) => {
    if (!movedSpots.has(s.id) || !s.approach) return s;
    const solver = solverAt(levelOf(s));
    const region = regionFor(base, s.roomId, s.x, s.z);
    const [ax, az] = s.approach;
    if (solver.clear(region, ax, az)) return s;
    const dist = Math.hypot(ax - s.x, az - s.z);
    const pref: ApproachPref = dist < 1e-6 ? 'self' : { dir: Math.atan2(ax - s.x, az - s.z), dist };
    const found = solver.find(s, pref, region);
    return found ? { ...s, approach: found } : s;
  });
  for (const spec of added) plan.spots.push(...spotsWith(plan, spec, solverAt(levelOf(spec))));
  return plan;
}

export function furnitureLabel(type: FurnitureType): string {
  return LABELS[type] ?? type;
}

/**
 * Sala do andar `level` que contém o ponto; 'site' = jardim (só no térreo: dentro de plan.site,
 * fora das salas); null = fora do terreno ou, acima do térreo, fora das salas do andar (laje
 * fora do deque, fora do prédio). O vão da escada vence a sala em volta.
 */
export function roomAt(plan: FloorPlan, x: number, z: number, level = 0): RoomSpec | 'site' | null {
  let hit: RoomSpec | null = null;
  for (const r of plan.rooms) {
    if (levelOf(r) !== level || !inRect(r.rect, x, z)) continue;
    if (r.kind === 'stairwell') return r;
    hit ??= r;
  }
  if (hit) return hit;
  return level === 0 && inRect(plan.site, x, z) ? 'site' : null;
}

/** O que dá para fazer com o móvel. `nameOf` resolve o nome do dono de mesas. */
export function decorLock(plan: FloorPlan, spec: FurnitureSpec, nameOf?: (agentId: string) => string): DecorLock {
  if (FURNITURE_SIZES[spec.type].wall) return { movable: false, removable: false, reason: 'Preso na parede' };
  // Escada, casinha e o que fica no vão: a ligação entre os andares (e a navegação) depende deles.
  if (STAIR_TYPES.has(spec.type) || plan.rooms.some((r) => r.id === spec.roomId && r.kind === 'stairwell')) {
    return { movable: false, removable: false, reason: 'A escada é fixa' };
  }
  if (spec.type === 'railing') return { movable: false, removable: false, reason: 'O guarda-corpo é fixo' };
  if (HELIPAD_TYPES.has(spec.type)) return { movable: false, removable: false, reason: 'O heliponto é fixo' };
  // Sem a peça dona (planta antiga/inconsistente) a cadeira vira um móvel comum.
  if (spec.attachedTo && plan.furniture.some((f) => f.id === spec.attachedTo)) {
    return { movable: false, removable: false, reason: spec.type === 'microwave' ? 'Fica em cima da bancada' : 'Acompanha a mesa' };
  }
  if ((spec.type === 'desk' || spec.type === 'ceoDesk') && spec.agentId) {
    const name = nameOf?.(spec.agentId)?.trim();
    return { movable: true, removable: false, reason: `${name ? `Mesa de ${name}` : 'Mesa com dono'}: dá para mover, não remover` };
  }
  if (spec.type === 'toiletStall' || spec.type === 'sinkCounter') return { movable: true, removable: false, reason: 'Banheiro precisa dele' };
  if (spec.type === 'stage') return { movable: true, removable: false, reason: 'Palco do auditório: dá para mover, não remover' };
  // A mesa da reunião geral leva as cadeiras de todo o time (lugares da reunião e da reunião geral).
  if (spec.type === 'meetingTable' && plan.rooms.some((r) => r.id === spec.roomId && r.kind === 'meeting') && plan.furniture.some((f) => f.attachedTo === spec.id)) {
    return { movable: true, removable: false, reason: 'Mesa da reunião geral: dá para mover, não remover' };
  }
  return { movable: true, removable: true };
}

/**
 * Encaixa na grade (DECOR_GRID; fine → DECOR_GRID_FINE). Com `origin` (pose atual do móvel
 * arrastado/duplicado) encaixa o DESLOCAMENTO: a grade do mundo não coincide com a face das
 * paredes, e um móvel encostado precisa deslizar sem desgrudar nem entrar na parede.
 */
export function snapXZ(x: number, z: number, fine = false, origin?: Vec2): Vec2 {
  const g = fine ? DECOR_GRID_FINE : DECOR_GRID;
  const [ox, oz] = origin ?? [0, 0];
  return [r4(ox + Math.round((x - ox) / g) * g), r4(oz + Math.round((z - oz) / g) * g)];
}

/**
 * null = posição válida; senão o motivo em PT-BR. `ignore` = ids que não contam como
 * obstáculo (o próprio móvel e os presos a ele).
 */
export function checkPlacement(plan: FloorPlan, spec: FurnitureSpec, ignore: ReadonlySet<string>): string | null {
  const level = levelOf(spec);
  const room = roomAt(plan, spec.x, spec.z, level);
  if (room === null) return outsideReason(plan, level);
  if (room !== 'site' && room.kind === 'stairwell') return 'No vão da escada';
  if (room === 'site' && INDOOR_ONLY.has(spec.type)) return 'Esse móvel é de área interna';
  if (room !== 'site' && GARDEN_ONLY.has(spec.type)) return 'Só no jardim';
  if (room !== 'site' && !room.outdoor && OUTDOOR_ONLY.has(spec.type)) return 'Só em área externa';
  if (overVoid(plan, spec, level)) return 'No vão da escada';
  if (onLandingArea(plan, spec, level)) return 'Na área de pouso do heliponto';

  const fp = blockingFootprint(spec.type, spec.size);
  const blocked = fp ? checkFootprint(plan, spec, fp, ignore, room) : null;
  if (blocked) return blocked;

  // applyDecor contém o centro na sala gravada; o que ele deslocaria (pegada passando de uma
  // divisa sem parede) é recusado aqui, para a pose salva ser a pose validada.
  const home = homeOf(plan, spec, room);
  const [cx, cz] = clampInto(home === 'site' ? plan.site : home.rect, spec.type, spec.size, normRot(spec.rot), spec.x, spec.z);
  if (Math.abs(cx - spec.x) > 1e-3 || Math.abs(cz - spec.z) > 1e-3) return home === 'site' ? 'Fora do terreno' : 'Passa da borda da sala';

  return checkLinked(plan, spec, ignore, home);
}

/** Motivo para um ponto fora de toda sala do andar. */
function outsideReason(plan: FloorPlan, level: number): string {
  if (level === 0) return 'Fora do terreno';
  return plan.levels?.find((l) => l.index === level)?.kind === 'roof' ? 'Fora do deque' : 'Fora do prédio';
}

function rectBox(r: Rect): Box {
  return { x: r.x + r.w / 2, z: r.z + r.d / 2, hw: r.w / 2, hd: r.d / 2, rot: 0 };
}

/** Pegada (ou a medida, em quem não bloqueia: tapete, cadeira) avançando sobre o vão da escada do andar. */
function overVoid(plan: FloorPlan, spec: FurnitureSpec, level: number): boolean {
  const wells = wellsOn(plan, level);
  if (wells.length === 0) return false;
  const base = FURNITURE_SIZES[spec.type];
  const fp = blockingFootprint(spec.type, spec.size);
  const w = fp?.w ?? spec.size?.w ?? base.w;
  const d = fp?.d ?? spec.size?.d ?? base.d;
  const box: Box = { x: spec.x, z: spec.z, hw: w / 2, hd: d / 2, rot: spec.rot };
  return wells.some((r) => penetration(box, rectBox(r.rect)) > OVERLAP_TOL);
}

/**
 * Pegada (ou a medida, em quem não bloqueia: tapete, cadeira) sobre a área de pouso do heliponto
 * do andar: o helicóptero pousa ali, nada do catálogo fica em cima.
 */
function onLandingArea(plan: FloorPlan, spec: FurnitureSpec, level: number): boolean {
  if (HELIPAD_TYPES.has(spec.type)) return false;
  const pads = plan.furniture.filter((f) => f.type === 'helipadMarking' && levelOf(f) === level);
  if (pads.length === 0) return false;
  const base = FURNITURE_SIZES[spec.type];
  const fp = blockingFootprint(spec.type, spec.size);
  const box: Box = { x: spec.x, z: spec.z, hw: (fp?.w ?? spec.size?.w ?? base.w) / 2, hd: (fp?.d ?? spec.size?.d ?? base.d) / 2, rot: spec.rot };
  return pads.some((p) => {
    const size = p.size ?? FURNITURE_SIZES.helipadMarking;
    return penetration(box, { x: p.x, z: p.z, hw: size.w / 2, hd: size.d / 2, rot: p.rot }) > OVERLAP_TOL;
  });
}

/** Patamares (início/fim de lance) que ficam neste andar. */
function landingsOn(plan: FloorPlan, level: number): Vec2[] {
  const out: Vec2[] = [];
  for (const s of plan.stairs ?? []) {
    if (s.lower === level) out.push(s.bottom);
    if (s.upper === level) out.push(s.top);
  }
  return out;
}

function checkFootprint(plan: FloorPlan, spec: FurnitureSpec, fp: { w: number; d: number }, ignore: ReadonlySet<string>, room: RoomSpec | 'site'): string | null {
  if (room !== 'site' && !isRightAngle(spec.rot)) return 'Gire em passos de 90°';
  const box: Box = { x: spec.x, z: spec.z, hw: fp.w / 2, hd: fp.d / 2, rot: spec.rot };
  if (!corners(box).every(([x, z]) => inRect(plan.site, x, z))) return 'Fora do terreno';
  const r = reach(box);
  const level = levelOf(spec);
  const walls = onLevel(plan.walls, level);

  for (const w of walls) {
    for (const seg of wallSegments(w)) {
      if (Math.abs(seg.x - box.x) > r + seg.hw || Math.abs(seg.z - box.z) > r + seg.hd) continue;
      if (penetration(box, seg) <= OVERLAP_TOL) continue;
      // Atravessa quando a pegada cobre a espessura inteira; senão só invade a face.
      const pts = corners(box);
      const across = seg.hw < seg.hd ? pts.map((p) => p[0]) : pts.map((p) => p[1]);
      const c = seg.hw < seg.hd ? seg.x : seg.z;
      const t = Math.min(seg.hw, seg.hd);
      return Math.min(...across) < c - t + OVERLAP_TOL && Math.max(...across) > c + t - OVERLAP_TOL ? 'Atravessa a parede' : 'Encostando na parede';
    }
  }

  const padded: Box = { ...box, hw: box.hw + NAV_PAD, hd: box.hd + NAV_PAD };
  for (const w of walls) {
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    if (len < 1e-6) continue;
    const ux = (w.b[0] - w.a[0]) / len;
    const uz = (w.b[1] - w.a[1]) / len;
    const alongX = Math.abs(ux) > Math.abs(uz);
    for (const o of w.openings) {
      if (o.kind !== 'door' && o.kind !== 'open') continue;
      const mid = (o.t0 + o.t1) / 2;
      const half = Math.abs(o.t1 - o.t0) / 2;
      const gap: Box = {
        x: w.a[0] + ux * mid,
        z: w.a[1] + uz * mid,
        hw: alongX ? half : DOOR_CLEAR,
        hd: alongX ? DOOR_CLEAR : half,
        rot: 0,
      };
      if (penetration(padded, gap) > OVERLAP_TOL) return 'Bloqueia a porta';
    }
  }

  // Quem sobe ou desce passa pelo patamar: ele continua andável e com folga para o corpo.
  for (const [lx, lz] of landingsOn(plan, level)) {
    if (penetration(padded, { x: lx, z: lz, hw: LANDING_CLEAR, hd: LANDING_CLEAR, rot: 0 }) > OVERLAP_TOL) return 'Bloqueia a escada';
  }

  for (const f of plan.furniture) {
    if (f.id === spec.id || ignore.has(f.id) || levelOf(f) !== level) continue;
    const other = footprintBox(f);
    if (!other) continue;
    if (Math.abs(other.x - box.x) > r + reach(other) || Math.abs(other.z - box.z) > r + reach(other)) continue;
    if (penetration(box, other) > OVERLAP_TOL) return `Ocupado por ${lowerLabel(f.type)}`;
  }

  // Lugar de outro móvel (assento, ponto de uso, cadeira solta) não fica embaixo da pegada,
  // e o ponto de aproximação dele continua andável.
  const owners = new Set([spec.id, ...ignore, ...attachedIds(plan, spec.id)]);
  for (const f of plan.furniture) {
    if (owners.has(f.id) || !CHAIR_TYPES.has(f.type) || levelOf(f) !== level) continue;
    if (covers(box, f.x, f.z)) return `Em cima de ${lowerLabel(f.type)}`;
  }
  const access: Box = { ...box, hw: box.hw + APPROACH_CLEAR, hd: box.hd + APPROACH_CLEAR };
  for (const s of plan.spots) {
    if ((s.furnitureId && owners.has(s.furnitureId)) || levelOf(s) !== level) continue;
    if (covers(box, s.x, s.z)) return `Em cima de ${spotLabel(plan, s)}`;
    const [ax, az] = s.approach ?? [s.x, s.z];
    if (covers(access, ax, az)) return `Bloqueia o acesso a ${spotLabel(plan, s)}`;
  }
  if (cutsStairway(plan, spec, fp, ignore, level)) return 'Fecha o caminho da escada';
  return null;
}

/** Grade do andar sem o móvel em edição (e os presos a ele): reaproveitada enquanto a planta e o móvel não mudam. */
const stairwayNav = new WeakMap<FloorPlan, { key: string; nav: NavGrid }>();

/**
 * A escada é o único acesso aos andares de cima: o móvel não pode isolar um patamar (a laje tem
 * um bolsão entre a casinha e o guarda-corpo; o 1º andar, passagens estreitas). Quem chega
 * (pela entrada no térreo, pela escada nos outros) continua alcançando os outros patamares e,
 * nos andares de cima, todos os lugares do andar que alcançava sem o móvel. No térreo só a
 * escada conta (o resto do térreo segue as regras de sempre).
 */
function cutsStairway(plan: FloorPlan, spec: FurnitureSpec, fp: { w: number; d: number }, ignore: ReadonlySet<string>, level: number): boolean {
  const links = plan.stairs ?? [];
  const arrivals = links.filter((s) => s.upper === level).map((s) => s.top);
  const departures = links.filter((s) => s.lower === level).map((s) => s.bottom);
  if (arrivals.length + departures.length === 0) return false;
  const from: Vec2 = level === 0 ? plan.entrance : (arrivals[0] ?? departures[0]);
  const owners = new Set([spec.id, ...ignore]);
  const targets: Vec2[] = [...arrivals, ...departures].filter((p) => p !== from);
  if (level > 0) {
    for (const s of plan.spots) {
      if (levelOf(s) !== level || (s.furnitureId && owners.has(s.furnitureId))) continue;
      targets.push(s.approach ?? [s.x, s.z]);
    }
    // Os lugares do próprio móvel, na pose nova, também têm que continuar alcançáveis (um banco
    // na boca de um vão não pode fechar o acesso ao próprio assento).
    const orig = plan.furniture.find((f) => f.id === spec.id);
    if (orig) {
      const move = rigid(orig.x, orig.z, orig.rot, spec.x, spec.z, spec.rot);
      for (const s of plan.spots) {
        if (!s.furnitureId || !owners.has(s.furnitureId) || levelOf(s) !== level) continue;
        const [ax, az] = s.approach ?? [s.x, s.z];
        targets.push(move.point(ax, az));
      }
    } else for (const s of spotsForFurniture(plan, spec)) targets.push(s.approach ?? [s.x, s.z]);
  }
  if (targets.length === 0) return false;
  const key = `${level}|${[...owners].sort().join(',')}`;
  let hit = stairwayNav.get(plan);
  if (!hit || hit.key !== key) {
    const without: FloorPlan = { ...plan, furniture: plan.furniture.filter((f) => !owners.has(f.id)) };
    hit = { key, nav: NavGrid.fromPlan(without, NAV_CELL, level) };
    stairwayNav.set(plan, hit);
  }
  return hit.nav.lostWith({ ...spec, footprint: fp }, from, targets).length > 0;
}

function spotLabel(plan: FloorPlan, s: Spot): string {
  const owner = s.furnitureId ? plan.furniture.find((f) => f.id === s.furnitureId) : undefined;
  return owner ? lowerLabel(owner.type) : (LOOSE_SPOT_LABELS[s.kind] ?? 'lugar de uso');
}

/**
 * Peças que acompanham o móvel (cadeiras presas e spots ligados) na pose nova: não podem
 * cair fora da sala, na parede, dentro de outro móvel ou em cima de outra cadeira. Só conta
 * o que a mudança causa (a planta gerada pode ter folgas menores que as daqui).
 */
function checkLinked(plan: FloorPlan, spec: FurnitureSpec, ignore: ReadonlySet<string>, home: RoomSpec | 'site'): string | null {
  const orig = plan.furniture.find((f) => f.id === spec.id);
  if (!orig) return checkNewSpots(plan, spec, ignore, home);
  const attached = plan.furniture.filter((a) => a.attachedTo === spec.id);
  const moving = new Set([spec.id, ...attached.map((a) => a.id)]);
  const pieces: Array<{ what: string; x: number; z: number }> = [
    ...attached.map((a) => ({ what: a.type === 'microwave' ? 'O micro-ondas' : 'A cadeira', x: a.x, z: a.z })),
    ...plan.spots
      .filter((s) => s.furnitureId !== undefined && moving.has(s.furnitureId))
      .map((s) => ({ what: s.pose === 'sit' ? 'O assento' : 'O ponto de uso', x: s.x, z: s.z })),
  ];
  if (pieces.length === 0) return null;

  const level = levelOf(spec);
  const move = rigid(orig.x, orig.z, orig.rot, spec.x, spec.z, spec.rot);
  const origRoom = roomAt(plan, orig.x, orig.z, level);
  const origHome = origRoom ? homeOf(plan, orig, origRoom) : null;
  const skip = new Set([...moving, ...ignore]);
  const segs = onLevel(plan.walls, level).flatMap(wallSegments);
  const near = onLevel(plan.furniture, level).filter((f) => !skip.has(f.id));
  const blockers = near.filter((f) => f.footprint);
  const chairs = near.filter((f) => CHAIR_TYPES.has(f.type));
  const wells = wellsOn(plan, level);
  const body = (x: number, z: number, half: number): Box => ({ x, z, hw: half, hd: half, rot: 0 });

  for (const p of pieces) {
    const [x, z] = move.point(p.x, p.z);
    if (!inHome(plan, home, x, z) && (!origHome || inHome(plan, origHome, p.x, p.z))) {
      return `${p.what} fica fora ${home === 'site' ? 'do jardim' : 'da sala'}`;
    }
    if (inWell(wells, x, z) && !inWell(wells, p.x, p.z)) return `${p.what} fica no vão da escada`;
    for (const seg of segs) {
      if (penetration(body(x, z, BODY_HALF), seg) > OVERLAP_TOL && penetration(body(p.x, p.z, BODY_HALF), seg) <= OVERLAP_TOL) return `${p.what} fica na parede`;
    }
    for (const f of blockers) {
      const b = footprintBox(f)!;
      if (penetration(body(x, z, SEAT_HALF), b) > OVERLAP_TOL && penetration(body(p.x, p.z, SEAT_HALF), b) <= OVERLAP_TOL) {
        return `${p.what} fica em cima de ${lowerLabel(f.type)}`;
      }
    }
    for (const c of chairs) {
      const b = chairBox(c);
      if (covers(b, x, z) && !covers(b, p.x, p.z)) return `${p.what} fica em cima de ${lowerLabel(c.type)}`;
    }
  }
  return null;
}

/**
 * Item novo (catálogo/duplicado): o personagem anda até o próprio ponto em pé (sinuca, cafeteira,
 * rack...), então ele não pode cair fora da sala, na parede, em outro móvel ou numa cadeira.
 * Assentos ficam de fora: a saída deles é procurada à parte, e cadeira encostada na mesa é normal.
 */
function checkNewSpots(plan: FloorPlan, spec: FurnitureSpec, ignore: ReadonlySet<string>, home: RoomSpec | 'site'): string | null {
  const stands = spotsForFurniture(plan, spec).filter((s) => s.pose === 'stand');
  if (stands.length === 0) return null;
  const level = levelOf(spec);
  const segs = onLevel(plan.walls, level).flatMap(wallSegments);
  const others = onLevel(plan.furniture, level).filter((f) => f.id !== spec.id && !ignore.has(f.id));
  const wells = wellsOn(plan, level);
  const body = (x: number, z: number, half: number): Box => ({ x, z, hw: half, hd: half, rot: 0 });
  for (const s of stands) {
    if (!inHome(plan, home, s.x, s.z)) return `O ponto de uso fica fora ${home === 'site' ? 'do jardim' : 'da sala'}`;
    if (inWell(wells, s.x, s.z)) return 'O ponto de uso fica no vão da escada';
    if (segs.some((seg) => penetration(body(s.x, s.z, BODY_HALF), seg) > OVERLAP_TOL)) return 'O ponto de uso fica na parede';
    for (const f of others) {
      const fp = footprintBox(f);
      const hit = fp ? penetration(body(s.x, s.z, SEAT_HALF), fp) > OVERLAP_TOL : CHAIR_TYPES.has(f.type) && covers(chairBox(f), s.x, s.z);
      if (hit) return `O ponto de uso fica em cima de ${lowerLabel(f.type)}`;
    }
  }
  return null;
}

/**
 * Posição de mundo do spec → DecorPlacement relativo à sala que contém o centro (null fora do
 * terreno). No jardim, a metade leste é medida a partir da parede leste ('site-e'), a oeste a
 * partir do canto oeste do terreno ('site'): as duas referências ficam a distância fixa da
 * parede mais próxima quando a equipe muda e o prédio alarga.
 */
export function toPlacement(plan: FloorPlan, spec: FurnitureSpec): DecorPlacement | null {
  const room = roomAt(plan, spec.x, spec.z, levelOf(spec));
  if (room === null) return null;
  // Na divisa entre duas salas, fica na sala em que já estava.
  const home = homeOf(plan, spec, room);
  const roomId = home !== 'site' ? home.id : spec.x > plan.bounds.x + plan.bounds.w / 2 ? SITE_EAST : 'site';
  const anchor = anchorFor(plan, roomId)!;
  return {
    type: spec.type,
    roomId,
    dx: r4(spec.x - anchor.x),
    dz: r4(spec.z - anchor.z),
    rot: normRot(spec.rot),
  };
}

/**
 * Spec completo de um item novo do catálogo no andar `level` (footprint calculado, roomId pela
 * posição). Fora das salas do andar fica com roomId 'site': o checkPlacement recusa a posição.
 */
export function makeAddedSpec(plan: FloorPlan, type: FurnitureType, id: string, x: number, z: number, rot: number, level = 0): FurnitureSpec {
  const room = roomAt(plan, x, z, level);
  const spec: FurnitureSpec = {
    id,
    type,
    x: r4(x),
    z: r4(z),
    rot: normRot(rot),
    roomId: room && room !== 'site' ? room.id : 'site',
    // Mesma variante que furniture.ts derivaria do id, gravada para não depender do hash de lá.
    variant: hashString(id) % 12,
  };
  const fp = blockingFootprint(type);
  if (fp) spec.footprint = fp;
  if (level !== 0) spec.level = level;
  return spec;
}

// ─── Spots de itens adicionados ──────────────────────────────────────────────

/** Spot no referencial do móvel (frente = +Z); `face`/`dir` relativos à rotação do móvel. */
interface SpotTemplate {
  kind: SpotKind;
  pose: SpotPose;
  lx: number;
  lz: number;
  face: number;
  seatY?: number;
  /** Assento: direção/distância de saída. Em pé: o próprio ponto. */
  out: { dir: number; dist: number } | 'self';
}

const FS = FURNITURE_SIZES;

/** Em pé na frente do móvel, olhando para ele (mesma distância do layout.ts). */
function frontStand(type: FurnitureType): number {
  return FS[type].d / 2 + 0.45;
}

/** Mesmos deslocamentos que layout.ts usa para o tipo. */
function templatesFor(type: FurnitureType, roomKind: RoomKind | undefined): SpotTemplate[] {
  const rooftop = roomKind === 'rooftop';
  const seat = (base: SpotKind, seatY: number | undefined, offsets: Vec2[], dir: number): SpotTemplate[] => {
    const kind: SpotKind = rooftop && REST_SEATS.has(base) ? 'rooftopSeat' : base;
    return offsets.map(([lx, lz]) => ({ kind, pose: 'sit', lx, lz, face: 0, seatY, out: { dir, dist: 0.55 } }));
  };
  const stand = (kind: SpotKind, offsets: Vec2[]): SpotTemplate[] =>
    offsets.map(([lx, lz]) => ({ kind, pose: 'stand', lx, lz, face: Math.PI, out: 'self' }));
  /** Assento virado para o centro do móvel (lz > 0: olha para -Z local), saída por trás. */
  const seatFacing = (kind: SpotKind, seatY: number | undefined, lz: number): SpotTemplate => ({
    kind,
    pose: 'sit',
    lx: 0,
    lz,
    face: lz > 0 ? Math.PI : 0,
    seatY,
    out: { dir: lz > 0 ? 0 : Math.PI, dist: 0.55 },
  });
  switch (type) {
    case 'sofa':
      return seat(roomKind === 'gameRoom' ? 'gaming' : 'sofa', FS.sofa.seat, [[-0.6, 0.08], [0, 0.08], [0.6, 0.08]], 0);
    case 'armchair':
      return seat('armchair', FS.armchair.seat, [[0, 0.05]], 0);
    case 'beanbag':
      return seat('beanbag', FS.beanbag.seat, [[0, 0]], 0);
    case 'outdoorSofa':
      return seat('outdoorSeat', FS.outdoorSofa.seat, [[-0.65, 0.08], [0, 0.08], [0.65, 0.08]], 0);
    case 'bench':
      return seat('outdoorSeat', FS.bench.seat, [[-0.35, 0.05], [0.35, 0.05]], 0);
    case 'diningChair':
      return seat('counter', FS.diningChair.seat, [[0, 0]], Math.PI);
    case 'barStool':
      return seat('counter', FS.barStool.seat, [[0, 0]], Math.PI);
    case 'meetingChair':
      return seat(roomKind === 'meeting' ? 'meeting' : 'visitor', FS.meetingChair.seat, [[0, 0]], Math.PI);
    case 'execChair':
      // As da mesa da reunião geral são executivas: na sala de reunião vira lugar de reunião.
      return roomKind === 'meeting' ? seat('meeting', FS.execChair.seat, [[0, 0]], Math.PI) : [];
    case 'auditoriumSeat':
      return seat('audience', FS.auditoriumSeat.seat, [[0, 0]], Math.PI);
    case 'coffeeMachine':
      return stand('coffee', [[-0.3, 0.8], [0.35, 0.8]]);
    case 'waterCooler':
      return stand('water', [[0, 0.725]]);
    case 'fridge':
      return stand('fridge', [[0, 0.8]]);
    case 'printer':
      return stand('printer', [[0, 0.725]]);
    case 'serverRack':
      return stand('rack', [[0, frontStand('serverRack')]]);
    case 'arcadeCabinet':
      return stand('arcade', [[0, frontStand('arcadeCabinet')]]);
    case 'poolTable': {
      // Lados opostos, defasados; cada um olhando para a mesa.
      const off = frontStand('poolTable');
      return [
        { kind: 'pool', pose: 'stand', lx: -0.5, lz: off, face: Math.PI, out: 'self' },
        { kind: 'pool', pose: 'stand', lx: 0.5, lz: -off, face: 0, out: 'self' },
      ];
    }
    case 'consoleDesk':
      return [seatFacing('nocSeat', FS.deskChair.seat, FS.consoleDesk.d / 2 + 0.4)];
    case 'barCounter': {
      // Em pé no balcão, só no bar da laje (mesmos 3 lugares do gerado); em outra área externa é decorativo.
      const off = FS.barCounter.d / 2 + 0.42;
      return rooftop ? stand('rooftopBar', [[-0.55, off], [0, off], [0.55, off]]) : [];
    }
    // podcastTable: como a mesa de refeição, sem assentos próprios (não traz cadeiras; quem
    // senta usa as cadeiras que o usuário puser ao lado).
    default:
      return [];
  }
}

function groupFor(type: FurnitureType, kind: SpotKind, id: string, roomKind: RoomKind | undefined): string | undefined {
  if (kind === 'meeting') return 'meeting';
  if (kind === 'audience') return roomKind === 'auditorium' ? 'auditorium' : undefined;
  if (type === 'sofa' || type === 'outdoorSofa' || type === 'bench' || type === 'diningChair' || type === 'barStool') return id;
  if (type === 'poolTable' || type === 'barCounter') return id;
  return undefined;
}

function spotsWith(plan: FloorPlan, spec: FurnitureSpec, solver: ApproachSolver): Spot[] {
  const roomKind = plan.rooms.find((r) => r.id === spec.roomId)?.kind;
  const templates = templatesFor(spec.type, roomKind);
  if (templates.length === 0) return [];
  const seq = new Map<SpotKind, number>();
  const level = levelOf(spec);

  const place = (t: SpotTemplate, turn: number): Spot => {
    const rot = spec.rot + turn;
    const [x, z] = toWorld(spec.x, spec.z, rot, t.lx, t.lz);
    const n = seq.get(t.kind) ?? 0;
    const s: Spot = { id: `${spec.id}.${t.kind}-${n}`, kind: t.kind, x: r4(x), z: r4(z), rot: normRot(rot + t.face), pose: t.pose, roomId: spec.roomId };
    if (t.pose === 'sit') s.seatY = t.seatY;
    const group = groupFor(spec.type, t.kind, spec.id, roomKind);
    if (group) s.group = group;
    if (level !== 0) s.level = level;
    return s;
  };

  // Em pé: o personagem fica no próprio ponto; se a frente estiver encostada em algo, gira o conjunto.
  let turn = 0;
  if (templates.every((t) => t.out === 'self')) {
    for (const cand of [0, HALF_PI, -HALF_PI, Math.PI]) {
      const ok = templates.every((t) => {
        const [x, z] = toWorld(spec.x, spec.z, spec.rot + cand, t.lx, t.lz);
        return solver.clear(regionFor(plan, spec.roomId, x, z), r4(x), r4(z));
      });
      if (ok) {
        turn = cand;
        break;
      }
    }
  }

  return templates.map((t) => {
    const s = place(t, turn);
    seq.set(t.kind, (seq.get(t.kind) ?? 0) + 1);
    const pref: ApproachPref = t.out === 'self' ? 'self' : { dir: spec.rot + t.out.dir, dist: t.out.dist };
    s.approach = solver.find(s, pref, regionFor(plan, spec.roomId, s.x, s.z)) ?? [s.x, s.z];
    s.furnitureId = spec.id;
    return s;
  });
}

/** Spots que um móvel adicionado ganha (sofá → assentos, cafeteira → café...), com furnitureId e approach. */
export function spotsForFurniture(plan: FloorPlan, spec: FurnitureSpec): Spot[] {
  const level = levelOf(spec);
  const furniture = onLevel(plan.furniture, level);
  if (!furniture.some((f) => f.id === spec.id)) furniture.push(spec);
  return spotsWith(plan, spec, levelSolver(plan, furniture, level));
}

/** Ids dos móveis presos a `id` (cadeiras de uma mesa), sem incluir `id`. */
export function attachedIds(plan: FloorPlan, id: string): string[] {
  return plan.furniture.filter((f) => f.attachedTo === id).map((f) => f.id);
}

/** Índices dos andares da planta (sem `levels`, só o térreo). */
function levelIndexes(plan: FloorPlan): number[] {
  return plan.levels && plan.levels.length > 0 ? plan.levels.map((l) => l.index) : [0];
}

/**
 * Spots cujo approach é inalcançável a partir da entrada (NavGrid de cada andar). Acima do
 * térreo, a busca parte do patamar de cada lance cujo outro patamar já é alcançável: um móvel
 * que fecha o caminho até a escada deixa o andar de cima inteiro inalcançável. Vazio = ok.
 */
export function unreachableSpots(plan: FloorPlan): string[] {
  const navs = new Map<number, NavGrid>();
  const navAt = (level: number): NavGrid => {
    let nav = navs.get(level);
    if (!nav) {
      nav = NavGrid.fromPlan(plan, NAV_CELL, level);
      navs.set(level, nav);
    }
    return nav;
  };
  const reaches = (nav: NavGrid, from: Vec2, [x, z]: Vec2): boolean => {
    if (!nav.isWalkable(x, z)) return false;
    const path = nav.findPath(from, [x, z]);
    const end = path?.[path.length - 1];
    return !!end && Math.hypot(end[0] - x, end[1] - z) < 0.05;
  };

  const entrance = plan.entrance;
  if (!navAt(0).isWalkable(entrance[0], entrance[1])) return plan.spots.map((s) => s.id);
  // Pontos de partida por andar: a entrada no térreo e, nos outros, os patamares alcançados.
  const seeds = new Map<number, Vec2[]>(levelIndexes(plan).map((l) => [l, l === 0 ? [entrance] : []]));
  const known = (level: number, p: Vec2): boolean => (seeds.get(level) ?? []).some((q) => q[0] === p[0] && q[1] === p[1]);
  const reachable = (level: number, p: Vec2): boolean => (seeds.get(level) ?? []).some((from) => reaches(navAt(level), from, p));
  const links = plan.stairs ?? [];
  for (let changed = true; changed; ) {
    changed = false;
    for (const s of links) {
      if (!seeds.has(s.lower) || !seeds.has(s.upper)) continue;
      if (!known(s.upper, s.top) && reachable(s.lower, s.bottom) && navAt(s.upper).isWalkable(s.top[0], s.top[1])) {
        seeds.get(s.upper)!.push(s.top);
        changed = true;
      }
      if (!known(s.lower, s.bottom) && reachable(s.upper, s.top) && navAt(s.lower).isWalkable(s.bottom[0], s.bottom[1])) {
        seeds.get(s.lower)!.push(s.bottom);
        changed = true;
      }
    }
  }

  const out: string[] = [];
  for (const s of plan.spots) {
    if (!reachable(levelOf(s), s.approach ?? [s.x, s.z])) out.push(s.id);
  }
  return out;
}

/**
 * Salas editáveis (pintura/piso) para a UI; exclui corredor e vão da escada. Com `level`, só
 * as daquele andar.
 */
export function roomInfos(plan: FloorPlan, level?: number): DecorRoomInfo[] {
  return plan.rooms
    .filter((r) => r.kind !== 'corridor' && r.kind !== 'stairwell' && (level === undefined || levelOf(r) === level))
    .map((r) => ({ id: r.id, label: r.label, kind: r.kind, paint: r.paint ?? null, floor: r.floor, outdoor: r.outdoor === true }));
}

/** Id novo de item adicionado: 'user:' + sufixo único. */
export function newUserId(): string {
  const rnd = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
  return `user:${Date.now().toString(36)}-${rnd}`;
}
