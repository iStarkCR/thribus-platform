/**
 * Mundo estático do Escritório 3D: terreno-diorama (grama, estratos de terra,
 * plinto grafite com a placa da marca, calçada e rua), laje, pisos
 * texturizados, paredes com corte animado por grupo de orientação, móveis
 * (injetados via opts.furnish), poças de luz e janelas acesas à noite.
 * Ver docs/ESCRITORIO-3D.md (Render).
 *
 * Desempenho: o estático vira poucas malhas mescladas por material, sem
 * PointLight, matrixAutoUpdate = false. Draw calls do mundo (sem telas e
 * objetos especiais): chão 1 + grama 1 + pisos <= 7 + móveis 1 + paredes 6
 * visíveis (+ vidros por grupo) + poças 1 + janelas noturnas <= 4.
 *
 * Modo editável (decoração): cada móvel é um Group próprio (uma malha por móvel,
 * sem poças de luz) para mover/girar/remover ao vivo; custa ~250-350 draw calls
 * a mais e só vale enquanto edita.
 *
 * Andares: um grupo por andar (position.y = elevação) com piso, paredes, móveis mesclados
 * e poças do andar; terreno, jardim e rua ficam no térreo. Andar de cima = laje com
 * espessura (faixa no prumo da fachada + borda de concreto) e vão aberto na escada; a laje
 * de cobertura leva placas solares, condensadoras e o nome pintado fora do deque e do heliponto.
 * setActiveLevel: andares acima somem (sobem animados, como o telhado de antes), o andar
 * em vista tem o corte de paredes, os de baixo viram casca (fachada inteira, sem móveis
 * internos nem paredes internas; escada e jardim ficam). Vidro e lâmpadas dos móveis são
 * mesclados por andar (guarda-corpos e arandelas não custam draw call cada).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GeoBuilder, xfMatrix } from './geo';
import { C, hashString, mix, safeHex, shade } from './palette';
import { FURNITURE_SIZES, LEVEL_H, isVideoWall } from './furniture-sizes';
import { NOC_WALL_MESH, RACK_LED_MESH, setSignalNight, updateRackLeds } from './furniture';
import { SURFACE_WORLD_SIZE, createSurfaceTexture, disposeSurfaceTexture } from './floor-textures';
import { HELIPAD_ROOM } from './types';
import type { FurnitureContext, RoomLabel, WorldBuildOptions, WorldHandles, WorldItems } from './contracts';
import type {
  FloorKind,
  FloorPlan,
  FurnitureSpec,
  FurnitureType,
  LevelInfo,
  Opening,
  QualityMode,
  Rect,
  RoomSpec,
  StairLink,
  SystemStatus,
  Vec2,
  WallMode,
  WallSpec,
} from './types';

// ─── Constantes ──────────────────────────────────────────────────────────────

/** Grama abaixo do piso: a laje e o deck aparecem como borda elevada. */
const GRASS_Y = -0.08;
const STREET_Y = GRASS_Y - 0.1;
const EARTH_BOTTOM = -0.55;
const PLINTH_BOTTOM = -1.15;
const PLINTH_MARGIN = 0.4;
const SLAB_THICK = 0.12;
const SLAB_MARGIN = 0.15;
const GRAVEL_W = 0.4;
/** Pisos acima da laje (y = 0) para evitar z-fighting; corredor um pouco abaixo das salas. */
const FLOOR_Y = 0.006;
const CORRIDOR_FLOOR_Y = 0.003;
const STRIPE_TOP = 0.011;
const POOL_LIFT = 0.012;

const DOOR_TOP = 2.0;
const WINDOW_SILL = 0.8;
const WINDOW_TOP = 2.2;
const GLASS_WALL_SILL = 1.0;
const BASEBOARD_H = 0.1;
const BASEBOARD_OUT = 0.012;
const FRAME_W = 0.05;
const FRAME_D = 0.07;
const MULLION_STEP_WINDOW = 1.25;
const MULLION_STEP_GLASS = 1.2;
/** Faces voltadas para X um pouco mais escuras: lê melhor as quinas em qualquer luz. */
const X_FACE_TONE = 0.93;

const CUT_H = 0.6;
const DOWN_H = 0.2;
const WALL_DAMP = 10;
const WALL_EPS = 0.01;

const SIDEWALK_D = 1.6;
const CURB_W = 0.15;
const STREET_D = 3.4;
const FAR_WALK = 0.9;

const WALL_COLOR = C.wall;
const CAP_COLOR = mix(C.charcoal, C.wall, 0.15);
const SLAB_COLOR = C.concreteLight;
const PLINTH_COLOR = '#1C201B';
const TOPSOIL = '#4B3727';
const EARTH = '#6A5040';
const BEDROCK = '#857F73';
const GRAVEL = mix(C.stone, C.sand, 0.45);

const HIGHLIGHT_COLOR = { selected: '#E2C684', invalid: '#FF453A' } as const;
const GHOST_OPACITY = 0.5;
const WALL_PICK_TOL = 0.02;

const SCREEN_OFF = new THREE.Color('#0b0f0d');
const LAMP_DAY = new THREE.Color('#8a7a60');
const LAMP_NIGHT = new THREE.Color(C.warmLight);

const TEX_SIZE: Record<QualityMode, number> = { high: 1024, balanced: 512, low: 256 };
const GRASS_CELL: Record<QualityMode, number> = { high: 1.0, balanced: 1.25, low: 2.0 };

const FLOOR_ROUGHNESS: Record<FloorKind, number> = {
  wood: 0.62,
  woodDark: 0.55,
  tile: 0.38,
  carpet: 0.98,
  concrete: 0.72,
  deck: 0.86,
  marble: 0.3,
};

/** Assentos no jardim ganham um piso de pedra em vez de afundar até a grama. */
const PAD_TYPES = new Set<FurnitureType>([
  'bench',
  'outdoorSofa',
  'armchair',
  'beanbag',
  'diningTable',
  'diningChair',
  'coffeeTable',
  'barStool',
  'sofa',
]);

// ─── Utilitários ─────────────────────────────────────────────────────────────

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function inRect(r: Rect, x: number, z: number, pad = 0): boolean {
  return x >= r.x - pad && x <= r.x + r.w + pad && z >= r.z - pad && z <= r.z + r.d + pad;
}

function expandRect(r: Rect, m: number): Rect {
  return { x: r.x - m, z: r.z - m, w: r.w + 2 * m, d: r.d + 2 * m };
}

function unionRect(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x);
  const z = Math.min(a.z, b.z);
  return { x, z, w: Math.max(a.x + a.w, b.x + b.w) - x, d: Math.max(a.z + a.d, b.z + b.d) - z };
}

function intersectRect(a: Rect, b: Rect): Rect | null {
  const x0 = Math.max(a.x, b.x);
  const z0 = Math.max(a.z, b.z);
  const x1 = Math.min(a.x + a.w, b.x + b.w);
  const z1 = Math.min(a.z + a.d, b.z + b.d);
  return x1 > x0 && z1 > z0 ? { x: x0, z: z0, w: x1 - x0, d: z1 - z0 } : null;
}

function rectFrom(x0: number, z0: number, x1: number, z1: number): Rect {
  return { x: Math.min(x0, x1), z: Math.min(z0, z1), w: Math.abs(x1 - x0), d: Math.abs(z1 - z0) };
}

/** Distância de um ponto ao retângulo (0 dentro). */
function rectDist(r: Rect, x: number, z: number): number {
  const dx = Math.max(r.x - x, 0, x - (r.x + r.w));
  const dz = Math.max(r.z - z, 0, z - (r.z + r.d));
  return Math.hypot(dx, dz);
}

function smooth01(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(ix: number, iz: number, seed: number): number {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ seed;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Ruído de valor suave (macro-variação da grama). */
function vnoise(x: number, z: number, seed: number): number {
  const x0 = Math.floor(x);
  const z0 = Math.floor(z);
  const fx = smooth01(x - x0);
  const fz = smooth01(z - z0);
  const a = hash2(x0, z0, seed);
  const b = hash2(x0 + 1, z0, seed);
  const c = hash2(x0, z0 + 1, seed);
  const d = hash2(x0 + 1, z0 + 1, seed);
  const top = a + (b - a) * fx;
  return top + (c + (d - c) * fx - top) * fz;
}

/** Estático: congela matrizes (o loop não recalcula nada disso). */
function freeze(o: THREE.Object3D): void {
  o.traverse((c) => {
    c.matrixAutoUpdate = false;
    c.updateMatrix();
  });
}

function meshFrom(
  geo: THREE.BufferGeometry | null,
  mat: THREE.Material,
  name: string,
  castShadow: boolean,
  receiveShadow: boolean,
): THREE.Mesh | null {
  if (!geo) return null;
  const m = new THREE.Mesh(geo, mat);
  m.name = name;
  m.castShadow = castShadow;
  m.receiveShadow = receiveShadow;
  m.matrixAutoUpdate = false;
  m.updateMatrix();
  return m;
}

/** Deixa só position/normal/color (requisito do merge global) e garante não-indexada. */
function sanitize(g: THREE.BufferGeometry): THREE.BufferGeometry {
  let geo = g;
  if (geo.index) {
    const ni = geo.toNonIndexed();
    geo.dispose();
    geo = ni;
  }
  for (const name of Object.keys(geo.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'color') geo.deleteAttribute(name);
  }
  geo.morphAttributes = {};
  if (!geo.getAttribute('normal')) geo.computeVertexNormals();
  if (!geo.getAttribute('color')) {
    const n = geo.getAttribute('position').count;
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  }
  geo.clearGroups();
  return geo;
}

function toneByNormal(geo: THREE.BufferGeometry | null): void {
  if (!geo) return;
  const n = geo.getAttribute('normal');
  const c = geo.getAttribute('color');
  if (!n || !c) return;
  for (let i = 0; i < n.count; i++) {
    if (Math.abs(n.getX(i)) < 0.5) continue;
    c.setXYZ(i, c.getX(i) * X_FACE_TONE, c.getY(i) * X_FACE_TONE, c.getZ(i) * X_FACE_TONE);
  }
  c.needsUpdate = true;
}

/** Mescla partes sanitizadas numa malha; se o merge falhar, cada parte vira malha própria. */
function mergedMeshes(parts: THREE.BufferGeometry[], mat: THREE.Material, name: string): THREE.Mesh[] {
  if (parts.length === 0) return [];
  const merged = mergeGeometries(parts, false);
  if (merged) {
    for (const p of parts) p.dispose();
    merged.computeBoundingBox();
    merged.computeBoundingSphere();
    const m = meshFrom(merged, mat, name, true, true);
    return m ? [m] : [];
  }
  const out: THREE.Mesh[] = [];
  for (const p of parts) {
    const m = meshFrom(p, mat, `${name}-part`, true, true);
    if (m) out.push(m);
  }
  return out;
}

/** BoxGeometry unitária só com as 4 faces laterais (sem topo/base). */
function sidesOnlyBox(): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(1, 1, 1);
  const idx = g.getIndex();
  if (!idx) return g;
  const keep: number[] = [];
  // Grupos do BoxGeometry: 0 +x, 1 -x, 2 +y, 3 -y, 4 +z, 5 -z.
  for (const grp of g.groups) {
    if (grp.materialIndex === 2 || grp.materialIndex === 3) continue;
    for (let i = grp.start; i < grp.start + grp.count; i++) keep.push(idx.getX(i));
  }
  g.setIndex(keep);
  g.clearGroups();
  return g;
}

// ─── Geometria manual (pisos, grama, poças) ──────────────────────────────────

interface QuadAcc {
  pos: number[];
  uv: number[];
  col: number[];
}

function newAcc(): QuadAcc {
  return { pos: [], uv: [], col: [] };
}

/** Quad horizontal virado para cima com UV em world-space (u = x / S). */
function pushQuad(acc: QuadAcc, r: Rect, y: number, S: number, swap: boolean, color: THREE.Color): void {
  const x0 = r.x;
  const z0 = r.z;
  const x1 = r.x + r.w;
  const z1 = r.z + r.d;
  const verts: Vec2[] = [
    [x0, z0],
    [x0, z1],
    [x1, z1],
    [x0, z0],
    [x1, z1],
    [x1, z0],
  ];
  for (const [x, z] of verts) {
    acc.pos.push(x, y, z);
    acc.uv.push(swap ? z / S : x / S, swap ? x / S : z / S);
    acc.col.push(color.r, color.g, color.b);
  }
}

function accGeometry(acc: QuadAcc): THREE.BufferGeometry | null {
  if (acc.pos.length === 0) return null;
  const g = new THREE.BufferGeometry();
  const n = acc.pos.length / 3;
  const normals = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) normals[i * 3 + 1] = 1;
  g.setAttribute('position', new THREE.Float32BufferAttribute(acc.pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(acc.uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(acc.col, 3));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

interface Darkener {
  x: number;
  z: number;
  r: number;
  k: number;
}

function buildGrass(site: Rect, cell: number, S: number, slab: Rect, decks: Rect[], darkeners: Darkener[]): THREE.BufferGeometry {
  const nx = Math.max(1, Math.ceil(site.w / cell));
  const nz = Math.max(1, Math.ceil(site.d / cell));
  const verts = (nx + 1) * (nz + 1);
  const pos = new Float32Array(verts * 3);
  const nor = new Float32Array(verts * 3);
  const uv = new Float32Array(verts * 2);
  const col = new Float32Array(verts * 3);
  let v = 0;
  for (let j = 0; j <= nz; j++) {
    const z = site.z + (site.d * j) / nz;
    for (let i = 0; i <= nx; i++) {
      const x = site.x + (site.w * i) / nx;
      pos[v * 3] = x;
      pos[v * 3 + 1] = GRASS_Y;
      pos[v * 3 + 2] = z;
      nor[v * 3 + 1] = 1;
      uv[v * 2] = x / S;
      uv[v * 2 + 1] = z / S;

      const m1 = vnoise(x / 7, z / 7, 11);
      const m2 = vnoise(x / 3, z / 3, 29);
      const dry = smooth01((vnoise(x / 11, z / 11, 47) - 0.6) / 0.25);
      let r = 0.9 + 0.12 * m1 + 0.08 * dry;
      let g = 0.93 + 0.07 * m1 + 0.03 * m2;
      let b = 0.88 + 0.08 * m2 - 0.06 * dry;
      // Oclusão falsa junto à laje, ao deck e sob as copas.
      let f = 1;
      const ds = rectDist(slab, x, z);
      if (ds < 1.4) f *= 0.8 + 0.2 * smooth01(ds / 1.4);
      for (const d of decks) {
        const dd = rectDist(d, x, z);
        if (dd < 0.8) f *= 0.86 + 0.14 * smooth01(dd / 0.8);
      }
      for (const d of darkeners) {
        const dd = Math.hypot(x - d.x, z - d.z);
        if (dd < d.r) f *= 1 - d.k * (1 - smooth01(dd / d.r));
      }
      r *= f;
      g *= f;
      b *= f;
      col[v * 3] = r;
      col[v * 3 + 1] = g;
      col[v * 3 + 2] = b;
      v++;
    }
  }
  const index: number[] = [];
  const row = nx + 1;
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * row + i;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      index.push(a, c, d, a, d, b);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(index);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

interface Lamp {
  x: number;
  y: number;
  z: number;
  r: number;
}

function buildPools(lamps: Lamp[]): THREE.BufferGeometry | null {
  if (lamps.length === 0) return null;
  const pos: number[] = [];
  const uv: number[] = [];
  for (const l of lamps) {
    const x0 = l.x - l.r;
    const x1 = l.x + l.r;
    const z0 = l.z - l.r;
    const z1 = l.z + l.r;
    pos.push(x0, l.y, z0, x0, l.y, z1, x1, l.y, z1, x0, l.y, z0, x1, l.y, z1, x1, l.y, z0);
    uv.push(0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 1, 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

// ─── Paredes ─────────────────────────────────────────────────────────────────

type GroupKey = 'extN' | 'extS' | 'extE' | 'extW' | 'intX' | 'intZ';

const GROUP_NORMAL: Record<GroupKey, Vec2> = {
  extN: [0, -1],
  extS: [0, 1],
  extE: [1, 0],
  extW: [-1, 0],
  intX: [0, 1],
  intZ: [1, 0],
};

const GROUP_KEYS: GroupKey[] = ['extN', 'extS', 'extE', 'extW', 'intX', 'intZ'];

interface WallFrame {
  w: WallSpec;
  key: GroupKey;
  alongX: boolean;
  a: Vec2;
  /** Direção unitária a → b (sempre alinhada a X ou Z). */
  u: Vec2;
  L: number;
  t: number;
  H: number;
  /** Prolongamento nas pontas para fechar quinas/encontros. */
  ext0: number;
  ext1: number;
  /** +1 se o lado +perp (+Z nas paredes em X, +X nas paredes em Z) é o lado de fora. */
  outSign: number;
  openings: Opening[];
  /** Trechos pintados (face voltada para uma sala com RoomSpec.paint). */
  paint: PaintSpan[];
}

interface PaintSpan {
  s0: number;
  s1: number;
  /** Lado da face pintada: +1 = +perp, -1 = -perp. */
  facing: 1 | -1;
  color: string;
}

/** Rodapé alto (lambri) mais escuro até esta altura, com filete ouro no topo. */
const WAINSCOT_H = 1.0;
const PAINT_OFF = 0.004;

/** Trechos de parede que fazem fronteira com salas pintadas. */
function paintSpans(f: WallFrame, rooms: readonly RoomSpec[]): PaintSpan[] {
  const out: PaintSpan[] = [];
  const ht = f.t / 2;
  const line = f.alongX ? f.a[1] : f.a[0];
  const origin = f.alongX ? f.a[0] : f.a[1];
  const dir = f.alongX ? f.u[0] : f.u[1];
  for (const r of rooms) {
    if (!r.paint) continue;
    const lo = f.alongX ? r.rect.z : r.rect.x;
    const hi = lo + (f.alongX ? r.rect.d : r.rect.w);
    const facing = Math.abs(line - lo) <= ht + 0.05 ? 1 : Math.abs(line - hi) <= ht + 0.05 ? -1 : 0;
    // Divisória interna (ex.: vidro da Diretoria): as duas faces dão para a mesma sala.
    const inner = facing === 0 && line - ht > lo && line + ht < hi;
    if (facing === 0 && !inner) continue;
    const a0 = f.alongX ? r.rect.x : r.rect.z;
    const a1 = a0 + (f.alongX ? r.rect.w : r.rect.d);
    const s0 = Math.max(-f.ext0, Math.min((a0 - origin) * dir, (a1 - origin) * dir));
    const s1 = Math.min(f.L + f.ext1, Math.max((a0 - origin) * dir, (a1 - origin) * dir));
    if (s1 - s0 <= 0.01) continue;
    const color = safeHex(r.paint);
    if (inner) out.push({ s0, s1, facing: 1, color }, { s0, s1, facing: -1, color });
    else out.push({ s0, s1, facing: facing as 1 | -1, color });
  }
  return out;
}

/** Pinta [s0,s1]x[y0,y1] nas faces marcadas: lambri escuro, filete ouro e cor da sala acima. */
function paintWall(b: GeoBuilder, plane: THREE.BufferGeometry, f: WallFrame, s0: number, s1: number, y0: number, y1: number, lowOnly = false): void {
  const ht = f.t / 2;
  for (const sp of f.paint) {
    const a = Math.max(s0, sp.s0);
    const c = Math.min(s1, sp.s1);
    if (c - a < 1e-3) continue;
    const p = sp.facing * (ht + PAINT_OFF);
    const dark = mix(sp.color, C.forest, 0.42);
    const bands: [number, number, string][] = lowOnly
      ? [[0, Infinity, dark]]
      : [
          [0, WAINSCOT_H - 0.018, dark],
          [WAINSCOT_H - 0.018, WAINSCOT_H + 0.018, C.gold],
          [WAINSCOT_H + 0.018, Infinity, sp.color],
        ];
    for (const [b0, b1, color] of bands) {
      const lo = Math.max(y0, b0);
      const hi = Math.min(y1, b1);
      if (hi - lo > 1e-3) wPlane(b, plane, f, a, c, lo, hi, p, sp.facing, color);
    }
  }
}

interface WallGroup {
  key: GroupKey;
  /** Mantidas para refazer a pintura (restyleRooms) sem remontar o mundo. */
  frames: WallFrame[];
  exterior: boolean;
  normal: Vec2;
  fullH: number;
  full: THREE.Mesh | null;
  low: THREE.Mesh | null;
  glass: THREE.Mesh | null;
  glow: THREE.Mesh | null;
  /** Itens presos na parede (TV, quadro, placas): somem junto com a parede cheia. */
  items: THREE.Object3D[];
  /** Altura atual da malha baixa (m). */
  h: number;
  showingFull: boolean;
  /** Itens de parede só no andar em vista (na casca ficam escondidos). */
  itemsOn: boolean;
}

function wallAlongX(w: WallSpec): boolean {
  return Math.abs(w.b[0] - w.a[0]) >= Math.abs(w.b[1] - w.a[1]);
}

function near(p: Vec2, q: Vec2, eps = 0.02): boolean {
  return Math.abs(p[0] - q[0]) <= eps && Math.abs(p[1] - q[1]) <= eps;
}

function exteriorNormal(w: WallSpec, bounds: Rect): Vec2 {
  const [nx, nz] = w.normal;
  if (Math.abs(nx) + Math.abs(nz) > 0.5) return Math.abs(nx) > Math.abs(nz) ? [Math.sign(nx), 0] : [0, Math.sign(nz)];
  const cx = bounds.x + bounds.w / 2;
  const cz = bounds.z + bounds.d / 2;
  return wallAlongX(w) ? [0, w.a[1] >= cz ? 1 : -1] : [w.a[0] >= cx ? 1 : -1, 0];
}

/**
 * Quanto prolongar a ponta `p` (sentido `outward` no eixo da parede) para fechar o
 * encontro com uma parede perpendicular: em quina (L) até a face externa da outra;
 * em T só até passar do eixo dela (a ponta some dentro da outra parede). Zero se
 * outra parede colinear continua dali. Nunca encolhe a parede.
 */
function endExtension(w: WallSpec, p: Vec2, outward: number, walls: WallSpec[]): number {
  const ax = wallAlongX(w);
  const pc = ax ? p[0] : p[1];
  const pq = ax ? p[1] : p[0];
  const tol = 0.02;
  let best = 0;
  for (const o of walls) {
    if (o === w) continue;
    if (wallAlongX(o) === ax) {
      if (near(o.a, p) || near(o.b, p)) return 0;
      continue;
    }
    const oc = ax ? o.a[0] : o.a[1];
    const o0 = ax ? Math.min(o.a[1], o.b[1]) : Math.min(o.a[0], o.b[0]);
    const o1 = ax ? Math.max(o.a[1], o.b[1]) : Math.max(o.a[0], o.b[0]);
    if (Math.abs(pc - oc) > o.thickness / 2 + tol) continue;
    if (pq < o0 - w.thickness / 2 - tol || pq > o1 + w.thickness / 2 + tol) continue;
    const isCorner = Math.min(Math.abs(pq - o0), Math.abs(pq - o1)) <= (o.thickness + w.thickness) / 2 + tol;
    const desired = isCorner ? oc + (outward * Math.min(w.thickness, o.thickness)) / 2 : oc + outward * 0.02;
    best = Math.max(best, (desired - pc) * outward);
  }
  return Math.min(best, 0.3);
}

function normalizeOpenings(list: Opening[], L: number): Opening[] {
  const sorted = list
    .map((o) => ({ ...o, t0: clamp(Math.min(o.t0, o.t1), 0, L), t1: clamp(Math.max(o.t0, o.t1), 0, L) }))
    .filter((o) => o.t1 - o.t0 > 0.05)
    .sort((a, b) => a.t0 - b.t0);
  const out: Opening[] = [];
  let cur = -Infinity;
  for (const o of sorted) {
    const t0 = Math.max(o.t0, cur);
    if (o.t1 - t0 < 0.05) continue;
    out.push({ ...o, t0 });
    cur = o.t1;
  }
  return out;
}

function makeFrame(w: WallSpec, walls: WallSpec[], bounds: Rect): WallFrame | null {
  const dx = w.b[0] - w.a[0];
  const dz = w.b[1] - w.a[1];
  const alongX = Math.abs(dx) >= Math.abs(dz);
  const L = alongX ? Math.abs(dx) : Math.abs(dz);
  if (L < 0.05) return null;
  const dir = (alongX ? Math.sign(dx) : Math.sign(dz)) || 1;
  const u: Vec2 = alongX ? [dir, 0] : [0, dir];
  const t = w.thickness > 0.02 ? w.thickness : w.exterior ? 0.18 : 0.12;
  const H = w.height > 0.5 ? w.height : w.exterior ? 2.6 : 2.5;
  let key: GroupKey;
  let outSign = 1;
  if (w.exterior) {
    const n = exteriorNormal(w, bounds);
    outSign = (alongX ? n[1] : n[0]) >= 0 ? 1 : -1;
    key = n[0] > 0.5 ? 'extE' : n[0] < -0.5 ? 'extW' : n[1] > 0.5 ? 'extS' : 'extN';
  } else {
    key = alongX ? 'intX' : 'intZ';
  }
  return {
    w,
    key,
    alongX,
    a: [w.a[0], w.a[1]],
    u,
    L,
    t,
    H,
    ext0: endExtension(w, w.a, -dir, walls),
    ext1: endExtension(w, w.b, dir, walls),
    outSign,
    openings: normalizeOpenings(w.openings ?? [], L),
    paint: [],
  };
}

/** Ponto do mundo para (s ao longo da parede, p perpendicular). */
function wallPoint(f: WallFrame, s: number, p: number): Vec2 {
  return [f.a[0] + f.u[0] * s + (f.alongX ? 0 : p), f.a[1] + f.u[1] * s + (f.alongX ? p : 0)];
}

/** Caixa fechada em coordenadas da parede. */
function wBox(b: GeoBuilder, f: WallFrame, s0: number, s1: number, y0: number, y1: number, p0: number, p1: number, color: string): void {
  const len = Math.abs(s1 - s0);
  const h = y1 - y0;
  const dp = p1 - p0;
  if (len < 1e-3 || h < 1e-3 || dp < 1e-3) return;
  const [x, z] = wallPoint(f, (s0 + s1) / 2, (p0 + p1) / 2);
  b.box(f.alongX ? len : dp, h, f.alongX ? dp : len, color, { x, y: (y0 + y1) / 2, z }, { grad: 0 });
}

/** Caixa sem topo + tampa colorida (topo de parede legível no corte). */
function wCapped(
  b: GeoBuilder,
  sides: THREE.BufferGeometry,
  f: WallFrame,
  s0: number,
  s1: number,
  y0: number,
  y1: number,
  p0: number,
  p1: number,
): void {
  const len = Math.abs(s1 - s0);
  const h = y1 - y0;
  const dp = p1 - p0;
  if (len < 1e-3 || h < 1e-3 || dp < 1e-3) return;
  const [x, z] = wallPoint(f, (s0 + s1) / 2, (p0 + p1) / 2);
  const sx = f.alongX ? len : dp;
  const sz = f.alongX ? dp : len;
  b.add(sides, WALL_COLOR, { x, y: (y0 + y1) / 2, z, sx, sy: h, sz }, { grad: 0 });
  b.plane(sx, sz, CAP_COLOR, { x, y: y1, z });
}

/** Plano vertical no eixo da parede (offset p), virado para +perp (facing 1) ou -perp. */
function wPlane(
  b: GeoBuilder,
  plane: THREE.BufferGeometry,
  f: WallFrame,
  s0: number,
  s1: number,
  y0: number,
  y1: number,
  p: number,
  facing: number,
  color: string = C.white,
): void {
  const len = Math.abs(s1 - s0);
  const h = y1 - y0;
  if (len < 1e-3 || h < 1e-3) return;
  const [x, z] = wallPoint(f, (s0 + s1) / 2, p);
  // PlaneGeometry olha para +Z; ry = π/2 leva para +X.
  const ry = f.alongX ? (facing >= 0 ? 0 : Math.PI) : facing >= 0 ? Math.PI / 2 : -Math.PI / 2;
  b.add(plane, color, { x, y: (y0 + y1) / 2, z, ry, sx: len, sy: h }, { grad: 0 });
}

function mullions(
  b: GeoBuilder,
  f: WallFrame,
  s0: number,
  s1: number,
  step: number,
  y0: number,
  y1: number,
  width: number,
  depth: number,
  ends: boolean,
): void {
  const len = s1 - s0;
  if (len < 0.1) return;
  const n = Math.max(1, Math.round(len / step));
  const from = ends ? 0 : 1;
  const to = ends ? n : n - 1;
  for (let i = from; i <= to; i++) {
    const c = clamp(s0 + (len * i) / n, s0 + width / 2, s1 - width / 2);
    wBox(b, f, c - width / 2, c + width / 2, y0, y1, -depth / 2, depth / 2, C.frame);
  }
}

function sillOf(o: Opening): number {
  return o.kind === 'window' ? (o.sill ?? WINDOW_SILL) : o.kind === 'glass' ? (o.sill ?? 0) : 0;
}

interface FullBuilders {
  b: GeoBuilder;
  glass: GeoBuilder;
  glow: GeoBuilder | null;
}

/** Parede cheia: trechos sólidos, vergas, peitoris, esquadrias, vidros e luz noturna. */
function emitFullWall(f: WallFrame, B: FullBuilders, sides: THREE.BufferGeometry, plane: THREE.BufferGeometry): void {
  const { b } = B;
  const H = f.H;
  const ht = f.t / 2;

  const glassPartition = (s0: number, s1: number, y0: number) => {
    const vs0 = Math.max(s0, 0);
    const vs1 = Math.min(s1, f.L);
    wBox(b, f, s0, s1, y0, y0 + 0.05, -ht - 0.008, ht + 0.008, C.frame);
    wBox(b, f, s0, s1, H - 0.05, H, -ht, ht, C.frame);
    if (vs1 - vs0 > 0.02) {
      wPlane(B.glass, plane, f, vs0, vs1, y0 + 0.05, H - 0.05, 0, 1);
      mullions(b, f, vs0, vs1, MULLION_STEP_GLASS, y0 + 0.05, H - 0.05, 0.045, 0.06, true);
    }
  };

  const solid = (s0: number, s1: number) => {
    if (s1 - s0 < 1e-3) return;
    if (f.w.glass) {
      wBox(b, f, s0, s1, 0, GLASS_WALL_SILL, -ht, ht, WALL_COLOR);
      paintWall(b, plane, f, s0, s1, 0, GLASS_WALL_SILL);
      glassPartition(s0, s1, GLASS_WALL_SILL);
    } else {
      wCapped(b, sides, f, s0, s1, 0, H, -ht, ht);
      paintWall(b, plane, f, s0, s1, 0, H);
    }
  };

  const opening = (o: Opening) => {
    const { t0, t1 } = o;
    if (o.kind === 'door') {
      const top = clamp(o.top ?? DOOR_TOP, 0.5, H);
      if (H - top > 0.01) {
        if (f.w.glass) glassPartition(t0, t1, top);
        else {
          wCapped(b, sides, f, t0, t1, top, H, -ht, ht);
          paintWall(b, plane, f, t0, t1, top, H);
        }
      }
      // Batentes grafite levemente salientes (guarnição).
      const cd = ht + 0.015;
      wBox(b, f, t0, t0 + FRAME_W, 0, top, -cd, cd, C.frame);
      wBox(b, f, t1 - FRAME_W, t1, 0, top, -cd, cd, C.frame);
      wBox(b, f, t0, t1, top - FRAME_W, top, -cd, cd, C.frame);
      return;
    }
    if (o.kind === 'open') {
      // Vão aberto externo ganha verga alinhada às janelas: a fachada não "quebra" no topo.
      const top = o.top ?? (f.w.exterior ? WINDOW_TOP : undefined);
      if (top !== undefined && H - top > 0.05) {
        wCapped(b, sides, f, t0, t1, Math.max(0.5, top), H, -ht, ht);
        paintWall(b, plane, f, t0, t1, Math.max(0.5, top), H);
        if (f.w.exterior) wBox(b, f, t0, t1, top - FRAME_W, top, -FRAME_D / 2, FRAME_D / 2, C.frame);
      }
      return;
    }
    // window / glass
    const sill = clamp(sillOf(o), 0, H - 0.3);
    const top = clamp(o.top ?? (o.kind === 'window' ? WINDOW_TOP : Math.min(H - 0.3, 2.3)), sill + 0.2, H);
    if (sill > 0.01) {
      wBox(b, f, t0, t1, 0, sill, -ht, ht, WALL_COLOR);
      paintWall(b, plane, f, t0, t1, 0, sill);
    }
    if (H - top > 0.01) {
      wCapped(b, sides, f, t0, t1, top, H, -ht, ht);
      paintWall(b, plane, f, t0, t1, top, H);
    }
    const fd = FRAME_D / 2;
    wBox(b, f, t0, t0 + FRAME_W, sill, top, -fd, fd, C.frame);
    wBox(b, f, t1 - FRAME_W, t1, sill, top, -fd, fd, C.frame);
    wBox(b, f, t0 + FRAME_W, t1 - FRAME_W, sill, sill + FRAME_W, -fd, fd, C.frame);
    wBox(b, f, t0 + FRAME_W, t1 - FRAME_W, top - FRAME_W, top, -fd, fd, C.frame);
    mullions(b, f, t0 + FRAME_W, t1 - FRAME_W, MULLION_STEP_WINDOW, sill + FRAME_W, top - FRAME_W, 0.04, 0.055, false);
    wPlane(B.glass, plane, f, t0 + FRAME_W / 2, t1 - FRAME_W / 2, sill + FRAME_W / 2, top - FRAME_W / 2, 0, 1);
    if (f.w.exterior) {
      if (sill > 0.05) {
        // Peitoril de pedra saliente para fora.
        const p0 = f.outSign > 0 ? 0 : -(ht + 0.05);
        const p1 = f.outSign > 0 ? ht + 0.05 : 0;
        wBox(b, f, t0 - 0.05, t1 + 0.05, sill - 0.035, sill + 0.015, p0, p1, C.concreteLight);
      }
      if (B.glow) {
        wPlane(B.glow, plane, f, t0 + FRAME_W, t1 - FRAME_W, sill + FRAME_W, top - FRAME_W, -f.outSign * 0.012, f.outSign);
      }
    }
  };

  let cur = -f.ext0;
  for (const o of f.openings) {
    if (o.t0 > cur) solid(cur, o.t0);
    opening(o);
    cur = Math.max(cur, o.t1);
  }
  const end = f.L + f.ext1;
  if (end > cur) solid(cur, end);
}

/** Parede baixa de altura unitária (escala em Y): só vãos de porta/abertos. */
function emitLowWall(f: WallFrame, lb: GeoBuilder, sides: THREE.BufferGeometry, plane: THREE.BufferGeometry, fullH: number): void {
  const hu = f.H / fullH;
  const ht = f.t / 2;
  const solid = (s0: number, s1: number) => {
    if (s1 - s0 < 1e-3) return;
    wCapped(lb, sides, f, s0, s1, 0, hu, -ht, ht);
    paintWall(lb, plane, f, s0, s1, 0, hu, true);
  };
  let cur = -f.ext0;
  for (const o of f.openings) {
    if (o.kind !== 'door' && o.kind !== 'open') continue;
    if (o.t0 > cur) solid(cur, o.t0);
    cur = Math.max(cur, o.t1);
  }
  const end = f.L + f.ext1;
  if (end > cur) solid(cur, end);
}

/**
 * Trechos [s0, s1] ao longo da parede em que o lado `facing` dá para um vão (escada do andar
 * de cima, sem piso): ali não há rodapé.
 */
function voidSpans(f: WallFrame, voids: readonly Rect[], facing: 1 | -1): [number, number][] {
  const out: [number, number][] = [];
  const line = f.alongX ? f.a[1] : f.a[0];
  const face = line + facing * (f.t / 2);
  const origin = f.alongX ? f.a[0] : f.a[1];
  const dir = f.alongX ? f.u[0] : f.u[1];
  for (const r of voids) {
    const p0 = f.alongX ? r.z : r.x;
    const p1 = p0 + (f.alongX ? r.d : r.w);
    // O vão precisa encostar na face deste lado (ou passar por ela).
    const touches = facing > 0 ? p0 <= face + 0.05 && p1 > face + 0.02 : p1 >= face - 0.05 && p0 < face - 0.02;
    if (!touches) continue;
    const a0 = f.alongX ? r.x : r.z;
    const a1 = a0 + (f.alongX ? r.w : r.d);
    out.push([Math.min((a0 - origin) * dir, (a1 - origin) * dir), Math.max((a0 - origin) * dir, (a1 - origin) * dir)]);
  }
  return out;
}

/** Rodapé grafite nas duas faces (estático: fica abaixo de qualquer corte). Sem rodapé sobre vão. */
function emitBaseboards(gb: GeoBuilder, f: WallFrame, voids: readonly Rect[] = []): void {
  const hp = f.t / 2 + BASEBOARD_OUT;
  const skip = voids.length > 0 ? { [1]: voidSpans(f, voids, 1), [-1]: voidSpans(f, voids, -1) } : null;
  // Em porta a guarnição cobre a ponta (recua 3 mm); nas demais pontas o rodapé contorna.
  const run = (s0: number, startDoor: boolean, s1: number, endDoor: boolean) => {
    const a = s0 + (startDoor ? 0.003 : -BASEBOARD_OUT);
    const b = s1 + (endDoor ? -0.003 : BASEBOARD_OUT);
    if (b - a <= 0.02) return;
    if (!skip || (skip[1].length === 0 && skip[-1].length === 0)) {
      wBox(gb, f, a, b, 0, BASEBOARD_H, -hp, hp, C.baseboard);
      return;
    }
    for (const side of [1, -1] as const) {
      const [p0, p1] = side > 0 ? [0, hp] : [-hp, 0];
      for (const [x0, x1] of freeIntervals(a, b, skip[side])) if (x1 - x0 > 0.02) wBox(gb, f, x0, x1, 0, BASEBOARD_H, p0, p1, C.baseboard);
    }
  };
  let cur = -f.ext0;
  let prevDoor = false;
  for (const o of f.openings) {
    const floorLevel = o.kind === 'door' || o.kind === 'open' || (o.kind === 'glass' && sillOf(o) < 0.05);
    if (!floorLevel) continue;
    if (o.t0 > cur + 0.01) run(cur, prevDoor, o.t0, o.kind === 'door');
    cur = Math.max(cur, o.t1);
    prevDoor = o.kind === 'door';
  }
  const end = f.L + f.ext1;
  if (end > cur + 0.01) run(cur, prevDoor, end, false);
}

// ─── Monitores ───────────────────────────────────────────────────────────────

interface Screen {
  agentId: string;
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  mat: THREE.MeshBasicMaterial;
  map: THREE.Texture | null;
  on: boolean;
  activity: number;
  phase: number;
}

type MappedMaterial = THREE.Material & { map: THREE.Texture | null };

interface NocScreen {
  /** Material original (o fantasma do modo decoração troca o da malha por um clone). */
  mat: MappedMaterial;
  /** Id do móvel: sai da lista quando o item é removido no modo editável. */
  owner: string;
}

function hasMap(m: THREE.Material): m is MappedMaterial {
  return 'map' in m;
}

function setMap(m: THREE.Material, map: THREE.Texture): void {
  if (!hasMap(m) || m.map === map) return;
  // Sem map -> com map muda o programa do shader; troca entre texturas não.
  if (!m.map) m.needsUpdate = true;
  m.map = map;
}

// ─── Móveis editáveis ────────────────────────────────────────────────────────

interface GhostSlot {
  material: THREE.Material | THREE.Material[];
  castShadow: boolean;
}

interface ItemEntry {
  spec: FurnitureSpec;
  group: THREE.Group;
  /** Telas registradas por este móvel (saem de screens/screenList ao remover). */
  screens: Screen[];
  pad: THREE.Mesh | null;
  /** Materiais originais enquanto o item está como fantasma. */
  ghost: Map<THREE.Mesh, GhostSlot> | null;
  /** Andar do móvel (grupo de itens do andar onde ele mora). */
  level: number;
}

const _box = new THREE.Box3();

/** Caixa do conteúdo de `group` no referencial do próprio grupo (ignora `skip`). */
function localBounds(group: THREE.Object3D, skip: ReadonlySet<THREE.Object3D>): THREE.Box3 {
  const out = new THREE.Box3();
  const visit = (o: THREE.Object3D, parent: THREE.Matrix4) => {
    for (const c of o.children) {
      if (skip.has(c)) continue;
      const m = parent.clone().multiply(c.matrix);
      const mesh = c as THREE.Mesh;
      if (mesh.isMesh) {
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        if (mesh.geometry.boundingBox) out.union(_box.copy(mesh.geometry.boundingBox).applyMatrix4(m));
      }
      visit(c, m);
    }
  };
  visit(group, new THREE.Matrix4());
  return out;
}

/** 12 arestas de uma caixa como LineSegments (24 vértices). */
function boxEdges(b: THREE.Box3): THREE.BufferGeometry {
  const { min: a, max: z } = b;
  const c = [
    [a.x, a.y, a.z],
    [z.x, a.y, a.z],
    [z.x, a.y, z.z],
    [a.x, a.y, z.z],
    [a.x, z.y, a.z],
    [z.x, z.y, a.z],
    [z.x, z.y, z.z],
    [a.x, z.y, z.z],
  ];
  const edges = [0, 1, 1, 2, 2, 3, 3, 0, 4, 5, 5, 6, 6, 7, 7, 4, 0, 4, 1, 5, 2, 6, 3, 7];
  const pos = new Float32Array(edges.length * 3);
  edges.forEach((i, k) => pos.set(c[i], k * 3));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.computeBoundingSphere();
  return g;
}

// ─── Aparência herdada (Duplicar) ────────────────────────────────────────────

const USER_PREFIX = 'user:';
const LOOK_SEP = '~';

/**
 * Id que semeia a aparência: furniture.ts sorteia formas (folhas, pedra, monitor) a partir
 * do id. Uma cópia feita com Duplicar tem id 'user:<único>~<id do original>' e, assim,
 * sai idêntica ao original, inclusive depois de salva e recarregada.
 */
export function lookId(id: string): string {
  if (!id.startsWith(USER_PREFIX)) return id;
  const i = id.indexOf(LOOK_SEP);
  return i < 0 ? id : id.slice(i + 1);
}

/** Id de item adicionado (`uniqueId` = newUserId()) que herda a aparência de `sourceId`. */
export function copyId(uniqueId: string, sourceId: string): string {
  return `${uniqueId}${LOOK_SEP}${lookId(sourceId)}`;
}

function lookSpec(spec: FurnitureSpec): FurnitureSpec {
  const id = lookId(spec.id);
  return id === spec.id ? spec : { ...spec, id };
}

// ─── Andares ─────────────────────────────────────────────────────────────────

const GROUND_LEVEL: LevelInfo = { index: 0, label: 'Térreo', elevation: 0, kind: 'floor' };

/** Andares da planta (térreo sozinho quando a planta não traz `levels`), em ordem de índice. */
export function planLevels(plan: FloorPlan): LevelInfo[] {
  if (!plan.levels || plan.levels.length === 0) return [GROUND_LEVEL];
  return [...plan.levels].sort((a, b) => a.index - b.index);
}

/** Retângulo menos buracos, em faixas (grade pelas bordas dos buracos; células livres unidas em X). */
export function subtractRects(outer: Rect, holes: readonly Rect[]): Rect[] {
  const x1 = outer.x + outer.w;
  const z1 = outer.z + outer.d;
  const cut: Rect[] = [];
  for (const h of holes) {
    const c = intersectRect(outer, h);
    if (c && c.w > 1e-3 && c.d > 1e-3) cut.push(c);
  }
  if (cut.length === 0) return [outer];
  const uniq = (v: number[]) => [...new Set(v.map((n) => Math.round(n * 1e4) / 1e4))].sort((a, b) => a - b);
  const xs = uniq([outer.x, x1, ...cut.flatMap((h) => [h.x, h.x + h.w])]);
  const zs = uniq([outer.z, z1, ...cut.flatMap((h) => [h.z, h.z + h.d])]);
  const out: Rect[] = [];
  for (let j = 0; j < zs.length - 1; j++) {
    let run: Rect | null = null;
    const cz = (zs[j] + zs[j + 1]) / 2;
    for (let i = 0; i < xs.length - 1; i++) {
      const cx = (xs[i] + xs[i + 1]) / 2;
      if (cut.some((h) => cx > h.x && cx < h.x + h.w && cz > h.z && cz < h.z + h.d)) {
        if (run) out.push(run);
        run = null;
      } else if (run) {
        run.w = xs[i + 1] - run.x;
      } else {
        run = { x: xs[i], z: zs[j], w: xs[i + 1] - xs[i], d: zs[j + 1] - zs[j] };
      }
    }
    if (run) out.push(run);
  }
  return out;
}

/** Trechos livres de [lo, hi] depois de tirar os cortes. */
function freeIntervals(lo: number, hi: number, cuts: readonly [number, number][]): [number, number][] {
  const sorted = cuts.filter(([a, b]) => b > lo && a < hi).sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  let cur = lo;
  for (const [a, b] of sorted) {
    if (a > cur) out.push([cur, Math.min(a, hi)]);
    cur = Math.max(cur, b);
  }
  if (cur < hi) out.push([cur, hi]);
  return out.filter(([a, b]) => b - a > 1e-3);
}

function wrapPi(a: number): number {
  let r = a % (Math.PI * 2);
  if (r > Math.PI) r -= Math.PI * 2;
  if (r <= -Math.PI) r += Math.PI * 2;
  return r;
}

/** Entre `rot` e `rot + π` (a pegada não muda), o que leva o +Z local mais perto de `dir`. */
function facingRot(rot: number, dir: Vec2): number {
  const score = (t: number) => Math.sin(t) * dir[0] + Math.cos(t) * dir[1];
  const flip = wrapPi(rot + Math.PI);
  return score(flip) > score(rot) + 1e-6 ? flip : rot;
}

function nearestLink(links: readonly StairLink[], x: number, z: number, ok: (l: StairLink) => boolean): StairLink | null {
  let best: StairLink | null = null;
  let bestD = Infinity;
  for (const l of links) {
    if (!ok(l) || l.path.length === 0) continue;
    const mx = l.path.reduce((s, p) => s + p[0], 0) / l.path.length;
    const mz = l.path.reduce((s, p) => s + p[1], 0) / l.path.length;
    const dd = Math.hypot(mx - x, mz - z);
    if (dd < bestD) {
      bestD = dd;
      best = l;
    }
  }
  return best;
}

/**
 * Escada e casinha seguem o lance de plan.stairs: o desenho (degrau alto, pista do lance, porta
 * da casinha) precisa bater com o caminho que a simulação percorre. Só gira 180° e espelha a
 * pista (variant + 2): a pegada no piso continua a mesma da planta.
 */
export function fitStructure(spec: FurnitureSpec, links: readonly StairLink[], level: number): FurnitureSpec {
  if (links.length === 0) return spec;
  if (spec.type === 'stairs') {
    const link = nearestLink(links, spec.x, spec.z, (l) => l.lower === level);
    if (!link) return spec;
    const upper = (spec.variant ?? 0) % 2 === 1;
    const rise: Vec2 = [link.top[0] - link.bottom[0], link.top[1] - link.bottom[1]];
    // variant 0 sobe para +Z local; variant 1, para -Z.
    const rot = facingRot(spec.rot, upper ? [-rise[0], -rise[1]] : rise);
    const n = link.path.length;
    const mx = link.path.reduce((s, p) => s + p[0], 0) / n - spec.x;
    const mz = link.path.reduce((s, p) => s + p[1], 0) / n - spec.z;
    const lx = mx * Math.cos(rot) - mz * Math.sin(rot);
    const lane = upper ? 1 : -1;
    const mirror = Math.abs(lx) > 0.1 && Math.sign(lx) !== lane;
    const variant = (upper ? 1 : 0) + (mirror ? 2 : 0);
    return rot === spec.rot && variant === spec.variant ? spec : { ...spec, rot, variant };
  }
  if (spec.type === 'stairHouse') {
    const link = nearestLink(links, spec.x, spec.z, (l) => l.upper === level);
    if (!link) return spec;
    const rot = facingRot(spec.rot, [link.top[0] - spec.x, link.top[1] - spec.z]);
    return rot === spec.rot ? spec : { ...spec, rot };
  }
  return spec;
}

// ─── Lajes e cobertura ───────────────────────────────────────────────────────

/** Laje dos andares de cima: borda de concreto saliente; abaixo dela, faixa no prumo da fachada. */
const UPPER_SLAB_T = 0.2;
const UPPER_SLAB_MARGIN = 0.12;
/** Beiral da cobertura (laje) — o mesmo do telhado de antes. */
const ROOF_EAVE = 0.22;
const ROOF_EDGE = '#3A3F3A';
const ROOF_MEMBRANE = '#9A9E96';
const ROOF_MEMBRANE_T = 0.012;
/** Pé-direito das paredes externas quando o andar de baixo não tem parede. */
const DEFAULT_WALL_H = 2.6;
/** Troca de andar: o de cima desce/sobe como o telhado de antes. */
const LEVEL_LIFT = 4.5;
const LEVEL_ANIM_T = 0.7;

/**
 * Laje de um andar de cima (referencial do andar: y = 0 é o piso). Faixa creme do topo das
 * paredes de baixo até a laje, borda de concreto saliente com filete ouro e, na cobertura,
 * impermeabilização. Vãos (escada) ficam abertos e mostram a espessura.
 */
function emitUpperSlab(b: GeoBuilder, outer: Rect, voids: readonly Rect[], bandBottom: number, roof: boolean): void {
  const slabBottom = -UPPER_SLAB_T;
  if (slabBottom - bandBottom > 0.01) {
    const h = slabBottom - bandBottom;
    for (const r of subtractRects(outer, voids)) {
      b.box(r.w, h, r.d, WALL_COLOR, { x: r.x + r.w / 2, y: bandBottom + h / 2, z: r.z + r.d / 2 }, { grad: 0.06 });
    }
  }
  const edge = expandRect(outer, roof ? ROOF_EAVE : UPPER_SLAB_MARGIN);
  const top = roof ? -ROOF_MEMBRANE_T : 0;
  for (const r of subtractRects(edge, voids)) {
    b.box(r.w, top - slabBottom, r.d, roof ? ROOF_EDGE : SLAB_COLOR, { x: r.x + r.w / 2, y: (top + slabBottom) / 2, z: r.z + r.d / 2 }, { grad: 0.12 });
  }
  if (roof) {
    for (const r of subtractRects(expandRect(outer, ROOF_EAVE - 0.25), voids)) {
      b.box(r.w, ROOF_MEMBRANE_T, r.d, ROOF_MEMBRANE, { x: r.x + r.w / 2, y: -ROOF_MEMBRANE_T / 2, z: r.z + r.d / 2 }, { grad: 0 });
    }
    return;
  }
  // Filete ouro na face da borda, perto do topo.
  const fy = top - 0.03;
  const o = 0.004;
  const flat = { grad: 0 };
  b.box(edge.w + 2 * o, 0.014, 0.008, C.gold, { x: edge.x + edge.w / 2, y: fy, z: edge.z - o }, flat);
  b.box(edge.w + 2 * o, 0.014, 0.008, C.gold, { x: edge.x + edge.w / 2, y: fy, z: edge.z + edge.d + o }, flat);
  b.box(0.008, 0.014, edge.d, C.gold, { x: edge.x - o, y: fy, z: edge.z + edge.d / 2 }, flat);
  b.box(0.008, 0.014, edge.d, C.gold, { x: edge.x + edge.w + o, y: fy, z: edge.z + edge.d / 2 }, flat);
}

interface RoofSign {
  x: number;
  z: number;
  w: number;
  h: number;
}

/**
 * Cobertura (referencial do andar da laje: y = 0 é o piso). Platibanda creme com filete ouro
 * (onde o deque encosta na borda vira meio-fio baixo: o guarda-corpo de vidro fica por dentro),
 * placas solares na faixa norte, condensadoras ao sul, jardineiras na borda livre e a área da
 * pintura com o nome — tudo fora do deque. Retorna onde a pintura cabe (ou null).
 */
function emitRoofTop(rb: GeoBuilder, outer: Rect, decks: readonly Rect[]): RoofSign | null {
  const o = expandRect(outer, ROOF_EAVE);
  const pH = 0.4;
  const pT = 0.25;
  const curbH = 0.12;
  const near = 0.45;
  const flat = { grad: 0 };
  const ox1 = o.x + o.w;
  const oz1 = o.z + o.d;

  const run = (alongX: boolean, fixed: number, a0: number, a1: number, covered: [number, number][]) => {
    const free = freeIntervals(a0, a1, covered);
    const draw = (a: number, b: number, h: number, color: string) => {
      const len = b - a;
      if (len < 0.02) return;
      const c = (a + b) / 2;
      if (alongX) {
        rb.box(len, h, pT, color, { x: c, y: h / 2, z: fixed }, { grad: 0.12 });
        rb.box(len + 0.02, 0.03, pT + 0.02, C.gold, { x: c, y: h, z: fixed }, flat);
      } else {
        rb.box(pT, h, len, color, { x: fixed, y: h / 2, z: c }, { grad: 0.12 });
        rb.box(pT + 0.02, 0.03, len + 0.02, C.gold, { x: fixed, y: h, z: c }, flat);
      }
    };
    for (const [a, b] of free) draw(a, b, pH, C.creme);
    for (const [a, b] of freeIntervals(a0, a1, free)) draw(a, b, curbH, C.concreteLight);
  };
  const spanX = (d: Rect): [number, number] => [d.x <= outer.x + near ? o.x : d.x, d.x + d.w >= outer.x + outer.w - near ? ox1 : d.x + d.w];
  const spanZ = (d: Rect): [number, number] => [d.z <= outer.z + near ? o.z : d.z, d.z + d.d >= outer.z + outer.d - near ? oz1 : d.z + d.d];
  const touchN = decks.filter((d) => Math.abs(d.z - outer.z) < near).map(spanX);
  const touchS = decks.filter((d) => Math.abs(d.z + d.d - (outer.z + outer.d)) < near).map(spanX);
  const touchW = decks.filter((d) => Math.abs(d.x - outer.x) < near).map(spanZ);
  const touchE = decks.filter((d) => Math.abs(d.x + d.w - (outer.x + outer.w)) < near).map(spanZ);
  run(true, o.z + pT / 2, o.x, ox1, touchN);
  run(true, oz1 - pT / 2, o.x, ox1, touchS);
  run(false, o.x + pT / 2, o.z + pT, oz1 - pT, touchW);
  run(false, ox1 - pT / 2, o.z + pT, oz1 - pT, touchE);

  /** Faixas em X ocupadas por deques que cruzam [z0, z1] (com folga). */
  const deckX = (z0: number, z1: number, pad: number): [number, number][] =>
    decks.filter((d) => d.z - pad < z1 && d.z + d.d + pad > z0).map((d) => [d.x - pad, d.x + d.w + pad]);
  const clearOf = (x: number, z: number, pad: number) => decks.every((d) => rectDist(d, x, z) > pad);

  // Placas solares em fileiras na faixa norte.
  const solarZ1 = o.z + 1.1 + 1.3 + 0.6;
  for (let row = 0; row < 2; row++) {
    const z = o.z + 1.1 + row * 1.3;
    for (const [a, b] of freeIntervals(o.x + 0.7, ox1 - 0.7, deckX(z - 0.6, z + 0.6, 0.4))) {
      const cols = Math.floor((b - a) / 1.15);
      if (cols < 1) continue;
      const pw = (b - a) / cols;
      for (let i = 0; i < cols; i++) {
        const x = a + pw * (i + 0.5);
        rb.box(pw - 0.12, 0.05, 0.95, '#C9CCC8', { x, y: 0.32, z, rx: -0.32 }, flat);
        rb.box(pw - 0.2, 0.06, 0.86, '#25313A', { x, y: 0.335, z: z + 0.005, rx: -0.32 }, flat);
        rb.box(0.05, 0.3, 0.05, C.steel, { x: x - pw / 2 + 0.15, y: 0.15, z: z - 0.3 });
        rb.box(0.05, 0.3, 0.05, C.steel, { x: x + pw / 2 - 0.15, y: 0.15, z: z - 0.3 });
      }
    }
  }
  // Condensadoras (ar-condicionado) na faixa sul.
  const condZ = oz1 - 1.0;
  for (let i = 0; i < 3; i++) {
    const x = o.x + 1.2 + i * 1.1;
    if (!clearOf(x, condZ, 0.8)) continue;
    rb.box(0.9, 0.6, 0.55, '#D6D8D4', { x, y: 0.3, z: condZ }, { grad: 0.1 });
    rb.cyl(0.2, 0.2, 0.02, '#3A3F3A', { x, y: 0.61, z: condZ }, 16);
  }
  // Jardineiras ao longo da borda leste (ou oeste, se o deque ocupa a leste), entre placas e condensadoras.
  let planterX: number | null = null;
  for (const gx of [ox1 - 0.9, o.x + 0.9]) {
    const zs: number[] = [];
    for (let z = solarZ1 + 0.4; z < condZ - 0.9; z += 1.6) if (clearOf(gx, z, 1.0)) zs.push(z);
    if (zs.length < 2) continue;
    planterX = gx;
    for (const z of zs) {
      rb.box(0.9, 0.3, 1.3, C.walnut, { x: gx, y: 0.15, z }, { grad: 0.1 });
      rb.box(0.8, 0.02, 1.2, '#4A3626', { x: gx, y: 0.3, z }, flat);
      rb.ico(0.32, C.foliage, { x: gx, y: 0.5, z: z - 0.25 });
      rb.ico(0.26, C.foliageLight, { x: gx + 0.05, y: 0.45, z: z + 0.3 });
    }
    break;
  }
  // Pintura do nome: maior trecho livre entre as placas e as condensadoras.
  const z0 = solarZ1 + 0.1;
  const z1 = condZ - 0.5;
  const cuts = deckX(z0, z1, 0.5);
  if (planterX !== null) cuts.push([planterX - 0.7, planterX + 0.7]);
  let best: [number, number] | null = null;
  for (const iv of freeIntervals(o.x + pT + 0.3, ox1 - pT - 0.3, cuts)) if (!best || iv[1] - iv[0] > best[1] - best[0]) best = iv;
  if (!best) return null;
  const signW = Math.min(best[1] - best[0] - 1.2, 14);
  const signH = signW * (5 / 16);
  if (signW <= 3 || signH > z1 - z0) return null;
  return { x: (best[0] + best[1]) / 2, z: (z0 + z1) / 2, w: signW, h: signH };
}

/** Especial (vidro/lâmpada) assado no referencial do andar, só com posição e normal, para mesclar. */
function bakeSpecial(src: THREE.BufferGeometry, m: THREE.Matrix4): THREE.BufferGeometry {
  const g = src.index ? src.toNonIndexed() : src.clone();
  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
  }
  g.morphAttributes = {};
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  g.clearGroups();
  g.applyMatrix4(m);
  return g;
}

function mergedSpecial(parts: THREE.BufferGeometry[], mat: THREE.Material, name: string): THREE.Mesh | null {
  if (parts.length === 0) return null;
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) return null;
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return meshFrom(merged, mat, name, false, false);
}

// ─── buildWorld ──────────────────────────────────────────────────────────────

/** Mundo com andares: além do contrato, expõe ao engine a animação de troca de andar. */
export interface LeveledWorld extends WorldHandles {
  /** Deslocamento vertical atual do andar (animação de troca); null se o andar está escondido. */
  levelLift(level: number): number | null;
  /** Algum andar descendo/subindo agora. */
  readonly levelAnimating: boolean;
}

type LevelMode = 'active' | 'shell' | 'hidden';

/** Móveis de um andar mesclados: sólidos, vidro e lâmpadas (uma malha de cada). */
interface Bucket {
  solid: THREE.BufferGeometry[];
  glass: THREE.BufferGeometry[];
  glow: THREE.BufferGeometry[];
}

interface LevelNode {
  info: LevelInfo;
  index: number;
  /** position.y = elevação + deslocamento da animação. */
  group: THREE.Group;
  /**
   * Especiais soltos (telas, placas, impressos) e poças de dentro do prédio: somem quando o
   * andar vira casca (andar de cima em vista). Pela janela ainda se veem os móveis mesclados.
   */
  interior: THREE.Group;
  /** Móveis mesclados, escada e o que fica fora do prédio (jardim, terraço): sempre à vista. */
  shell: THREE.Group;
  /** Móveis editáveis (modo decoração). */
  items: THREE.Group;
  rooms: RoomSpec[];
  walls: WallSpec[];
  frames: WallFrame[];
  groups: WallGroup[];
  base: GeoBuilder;
  merged: Bucket;
  lamps: Lamp[];
  outLamps: Lamp[];
  floorMeshes: Map<FloorKind, THREE.Mesh>;
  floorKey: string;
  pools: THREE.Mesh[];
  mode: LevelMode;
  /** Casca aplicada (interior escondido): só depois que o andar de cima pousa. */
  shelled: boolean;
  /** Paredes entram direto no estado final na próxima updateWalls (andar que acabou de surgir). */
  snapWalls: boolean;
  /** 0 = recolhido acima (invisível), 1 = no lugar. */
  t: number;
  target: number;
}

export function buildWorld(plan: FloorPlan, opts: WorldBuildOptions): LeveledWorld {
  const { mats, tex } = opts;
  const quality = opts.quality;
  const shared = new Set<THREE.Material>([mats.solid, mats.glass, mats.lampGlow, mats.windowGlow, mats.lightPool, mats.blob]);
  const ownedTextures: THREE.Texture[] = [];
  const surfaceTextures: THREE.Texture[] = [];

  const root = new THREE.Group();
  root.name = 'office-world';

  const site = plan.site;
  const bounds = plan.bounds;
  const texSize = TEX_SIZE[quality] ?? 512;
  const sides = sidesOnlyBox();
  const vplane = new THREE.PlaneGeometry(1, 1);
  const links = plan.stairs ?? [];

  // ── Andares ──
  const levels = planLevels(plan);
  const roomLevel = new Map(plan.rooms.map((r) => [r.id, r.level ?? 0]));
  const nodes = new Map<number, LevelNode>();

  const placeNode = (n: LevelNode) => {
    const e = n.t * n.t * (3 - 2 * n.t);
    n.group.position.y = n.info.elevation + (1 - e) * LEVEL_LIFT;
    n.group.visible = n.t > 0;
    n.group.updateMatrix();
  };
  const makeNode = (info: LevelInfo, rooms: RoomSpec[], walls: WallSpec[]): LevelNode => {
    const group = new THREE.Group();
    group.name = `level-${info.index}`;
    group.matrixAutoUpdate = false;
    const interior = new THREE.Group();
    interior.name = 'interior';
    const shell = new THREE.Group();
    shell.name = 'shell';
    const items = new THREE.Group();
    items.name = 'furniture-items';
    // Congelado: só os grupos movidos recalculam a matriz (updateMatrix em placeEntry).
    items.matrixAutoUpdate = false;
    group.add(interior, shell, items);
    root.add(group);
    const visible = info.index === 0;
    const n: LevelNode = {
      info,
      index: info.index,
      group,
      interior,
      shell,
      items,
      rooms,
      walls,
      frames: [],
      groups: [],
      base: new GeoBuilder(),
      merged: { solid: [], glass: [], glow: [] },
      lamps: [],
      outLamps: [],
      floorMeshes: new Map(),
      floorKey: '',
      pools: [],
      mode: visible ? 'active' : 'hidden',
      shelled: false,
      snapWalls: false,
      t: visible ? 1 : 0,
      target: visible ? 1 : 0,
    };
    placeNode(n);
    return n;
  };
  for (const info of levels) {
    nodes.set(
      info.index,
      makeNode(
        info,
        plan.rooms.filter((r) => (r.level ?? 0) === info.index),
        plan.walls.filter((w) => (w.level ?? 0) === info.index),
      ),
    );
  }
  const node0 = nodes.get(0) ?? nodes.get(levels[0].index)!;
  const levelOf = (spec: FurnitureSpec): number => {
    const l = spec.level ?? roomLevel.get(spec.roomId) ?? 0;
    return nodes.has(l) ? l : node0.index;
  };
  const roofNode = [...nodes.values()].find((n) => n.info.kind === 'roof') ?? null;
  // Planta sem laje: telhado de cobertura sobre o andar mais alto (o "ver com telhado" de antes).
  const topNode = nodes.get(levels[levels.length - 1].index)!;
  const virtualRoof = roofNode
    ? null
    : makeNode({ index: topNode.index + 1, label: 'Telhado', elevation: topNode.info.elevation + LEVEL_H, kind: 'roof' }, [], []);
  const allNodes = [...nodes.values(), ...(virtualRoof ? [virtualRoof] : [])];
  let active = node0.index;
  let levelsDirty = false;

  // ── Retângulos de referência (térreo) ──
  let outer: Rect | null = null;
  for (const w of node0.walls) {
    if (!w.exterior) continue;
    const ht = (w.thickness || 0.18) / 2;
    const r = rectFrom(Math.min(w.a[0], w.b[0]) - ht, Math.min(w.a[1], w.b[1]) - ht, Math.max(w.a[0], w.b[0]) + ht, Math.max(w.a[1], w.b[1]) + ht);
    outer = outer ? unionRect(outer, r) : r;
  }
  const outerRect: Rect = outer ?? bounds;
  /** Faces internas das paredes externas: o vão da escada não corta a laje sob a parede. */
  const extT = node0.walls.find((w) => w.exterior)?.thickness || 0.18;
  const innerRect = expandRect(outerRect, -extT);
  const voidsOf = (n: LevelNode): Rect[] =>
    n.rooms.flatMap((r) => {
      const v = r.kind === 'stairwell' ? intersectRect(r.rect, innerRect) : null;
      return v && v.w > 0.05 && v.d > 0.05 ? [v] : [];
    });
  const slabRect: Rect = expandRect(unionRect(bounds, outerRect), SLAB_MARGIN);
  const decks = node0.rooms.filter((r) => r.outdoor || r.kind === 'terrace');

  const siteS = site.z + site.d;
  const southMargin = siteS - (slabRect.z + slabRect.d);
  const sidewalkD = southMargin >= 4 ? SIDEWALK_D : clamp(southMargin * 0.35, 0.6, SIDEWALK_D);
  const sidewalkN = siteS - sidewalkD;
  const streetZ0 = siteS + CURB_W;
  const streetZ1 = streetZ0 + STREET_D;
  const tileEnd = streetZ1 + CURB_W + FAR_WALK;
  const tile: Rect = { x: site.x, z: site.z, w: site.w, d: tileEnd - site.z };

  /** Áreas pavimentadas no nível do piso (patamar, caminho) — móveis ali não descem à grama. */
  const raised: Rect[] = [];
  const groundY = (x: number, z: number): number => {
    if (inRect(slabRect, x, z)) return 0;
    for (const r of raised) if (inRect(r, x, z)) return 0;
    for (const r of node0.rooms) if (inRect(r.rect, x, z)) return 0;
    if (z >= sidewalkN - 0.05 && inRect(site, x, z)) return 0;
    return GRASS_Y;
  };

  const gb = node0.base; // chão do térreo: sem sombra projetada, recebe sombra
  const rng = mulberry32(hashString(`${plan.companyName}|terrain`));

  // ── Diorama: plinto grafite, friso ouro, estratos de terra ──
  {
    const p = expandRect(tile, PLINTH_MARGIN);
    gb.box(p.w, EARTH_BOTTOM - PLINTH_BOTTOM, p.d, PLINTH_COLOR, { x: p.x + p.w / 2, y: (EARTH_BOTTOM + PLINTH_BOTTOM) / 2, z: p.z + p.d / 2 }, { grad: 0.25 });
    const t = expandRect(tile, PLINTH_MARGIN + 0.006);
    gb.box(t.w, 0.025, t.d, C.gold, { x: t.x + t.w / 2, y: EARTH_BOTTOM - 0.05, z: t.z + t.d / 2 }, { grad: 0 });

    const cx = tile.x + tile.w / 2;
    const cz = tile.z + tile.d / 2;
    const rockTop = -0.42;
    gb.box(tile.w, rockTop - EARTH_BOTTOM, tile.d, BEDROCK, { x: cx, y: (rockTop + EARTH_BOTTOM) / 2, z: cz }, { grad: 0.15 });
    const earthTop = STREET_Y - 0.06;
    gb.box(tile.w, earthTop - rockTop, tile.d, EARTH, { x: cx, y: (earthTop + rockTop) / 2, z: cz }, { grad: 0.1 });
    const soilTop = GRASS_Y - 0.012;
    gb.box(site.w, soilTop - earthTop, site.d, TOPSOIL, { x: site.x + site.w / 2, y: (soilTop + earthTop) / 2, z: site.z + site.d / 2 }, { grad: 0 });
    // Borda de grama na lateral do terreno.
    const lip = expandRect(site, 0.004);
    gb.box(lip.w, 0.046, lip.d, C.grassDark, { x: lip.x + lip.w / 2, y: GRASS_Y - 0.004 - 0.023, z: lip.z + lip.d / 2 }, { grad: 0 });

    // Pedras incrustadas nas laterais.
    const sidesList: { x0: number; z0: number; x1: number; z1: number }[] = [
      { x0: tile.x, z0: tile.z, x1: tile.x + tile.w, z1: tile.z },
      { x0: tile.x, z0: tile.z + tile.d, x1: tile.x + tile.w, z1: tile.z + tile.d },
      { x0: tile.x, z0: tile.z, x1: tile.x, z1: tile.z + tile.d },
      { x0: tile.x + tile.w, z0: tile.z, x1: tile.x + tile.w, z1: tile.z + tile.d },
    ];
    for (const s of sidesList) {
      const len = Math.hypot(s.x1 - s.x0, s.z1 - s.z0);
      const n = Math.floor(len / 1.1);
      for (let i = 0; i < n; i++) {
        const t01 = (i + 0.2 + rng() * 0.6) / n;
        const r = 0.05 + rng() * 0.07;
        const y = EARTH_BOTTOM + 0.07 + rng() * (STREET_Y - 0.1 - (EARTH_BOTTOM + 0.07));
        gb.ico(r, mix(C.stone, C.stoneDark, rng()), {
          x: s.x0 + (s.x1 - s.x0) * t01,
          y,
          z: s.z0 + (s.z1 - s.z0) * t01,
          rx: rng() * 3,
          ry: rng() * 3,
          sy: 0.7,
        });
      }
    }
  }

  // ── Calçada, meio-fio e rua (borda sul) ──
  let crossX: number | null = null;
  {
    const x0 = site.x;
    const w = site.w;
    // Base escura das juntas + placas de concreto.
    gb.box(w, -0.012 - (GRASS_Y - 0.03), sidewalkD, '#8C877C', { x: x0 + w / 2, y: (GRASS_Y - 0.03 - 0.012) / 2, z: sidewalkN + sidewalkD / 2 }, { grad: 0 });
    const n = Math.max(1, Math.round(w / 1.5));
    const slabL = w / n;
    for (let i = 0; i < n; i++) {
      const c = mix(C.sidewalk, C.concreteLight, (i % 2) * 0.35 + rng() * 0.15);
      gb.box(slabL - 0.03, 0.04, sidewalkD - 0.06, c, { x: x0 + slabL * (i + 0.5), y: -0.02, z: sidewalkN + sidewalkD / 2 - 0.015 }, { grad: 0 });
    }
    const baseY = STREET_Y - 0.06;
    gb.box(w, 0 - baseY, CURB_W, C.concreteLight, { x: x0 + w / 2, y: baseY / 2, z: siteS + CURB_W / 2 }, { grad: 0.1 });
    gb.box(w, STREET_Y - baseY, STREET_D, C.asphalt, { x: x0 + w / 2, y: (STREET_Y + baseY) / 2, z: streetZ0 + STREET_D / 2 }, { grad: 0 });
    gb.box(w, STREET_Y + 0.1 - baseY, CURB_W, C.concreteLight, { x: x0 + w / 2, y: (STREET_Y + 0.1 + baseY) / 2, z: streetZ1 + CURB_W / 2 }, { grad: 0.1 });
    gb.box(w, STREET_Y + 0.09 - baseY, FAR_WALK, C.sidewalk, { x: x0 + w / 2, y: (STREET_Y + 0.09 + baseY) / 2, z: streetZ1 + CURB_W + FAR_WALK / 2 }, { grad: 0 });
    // Faixas laterais brancas.
    for (const z of [streetZ0 + 0.25, streetZ1 - 0.25]) {
      gb.box(w - 0.4, 0.006, 0.08, '#E7E3DA', { x: x0 + w / 2, y: STREET_Y + 0.003, z }, { grad: 0 });
    }
  }

  // ── Laje do prédio (borda visível) + cascalho em volta ──
  {
    const s = slabRect;
    gb.box(s.w, SLAB_THICK, s.d, SLAB_COLOR, { x: s.x + s.w / 2, y: -SLAB_THICK / 2, z: s.z + s.d / 2 }, { grad: 0.12 });
    const gy0 = GRASS_Y - 0.01;
    const gy1 = GRASS_Y + 0.012;
    const strips: Rect[] = [
      rectFrom(s.x - GRAVEL_W, s.z - GRAVEL_W, s.x + s.w + GRAVEL_W, s.z),
      rectFrom(s.x - GRAVEL_W, s.z + s.d, s.x + s.w + GRAVEL_W, s.z + s.d + GRAVEL_W),
      rectFrom(s.x - GRAVEL_W, s.z, s.x, s.z + s.d),
      rectFrom(s.x + s.w, s.z, s.x + s.w + GRAVEL_W, s.z + s.d),
    ];
    for (const r of strips) {
      gb.box(r.w, gy1 - gy0, r.d, GRAVEL, { x: r.x + r.w / 2, y: (gy0 + gy1) / 2, z: r.z + r.d / 2 }, { grad: 0 });
    }
    // Perfil metálico de borda do canteiro.
    const e = expandRect(s, GRAVEL_W + 0.01);
    const ey = GRASS_Y + 0.008;
    gb.box(e.w, 0.04, 0.02, C.charcoal, { x: e.x + e.w / 2, y: ey, z: e.z }, { grad: 0 });
    gb.box(e.w, 0.04, 0.02, C.charcoal, { x: e.x + e.w / 2, y: ey, z: e.z + e.d }, { grad: 0 });
    gb.box(0.02, 0.04, e.d, C.charcoal, { x: e.x, y: ey, z: e.z + e.d / 2 }, { grad: 0 });
    gb.box(0.02, 0.04, e.d, C.charcoal, { x: e.x + e.w, y: ey, z: e.z + e.d / 2 }, { grad: 0 });
  }

  // ── Terraço / áreas externas do térreo: plataforma elevada com borda ──
  const emitDecks = (b: GeoBuilder, list: readonly RoomSpec[]) => {
    for (const r of list) {
      const rr = r.rect;
      const fascia = r.floor === 'deck' ? C.walnutDark : C.concrete;
      const y0 = GRASS_Y - 0.03;
      b.box(rr.w, 0 - y0, rr.d, fascia, { x: rr.x + rr.w / 2, y: y0 / 2, z: rr.z + rr.d / 2 }, { grad: 0.2 });
      const bw = 0.12;
      const by = (0 + STRIPE_TOP + 0.001) / 2;
      const bh = STRIPE_TOP + 0.001;
      const trim = r.floor === 'deck' ? shade(C.deck, -0.22) : C.concreteLight;
      const touches = (x: number, z: number) => inRect(slabRect, x, z, 0.05);
      const edges: { r: Rect; mid: Vec2 }[] = [
        { r: { x: rr.x, z: rr.z, w: rr.w, d: bw }, mid: [rr.x + rr.w / 2, rr.z] },
        { r: { x: rr.x, z: rr.z + rr.d - bw, w: rr.w, d: bw }, mid: [rr.x + rr.w / 2, rr.z + rr.d] },
        { r: { x: rr.x, z: rr.z + bw, w: bw, d: rr.d - 2 * bw }, mid: [rr.x, rr.z + rr.d / 2] },
        { r: { x: rr.x + rr.w - bw, z: rr.z + bw, w: bw, d: rr.d - 2 * bw }, mid: [rr.x + rr.w, rr.z + rr.d / 2] },
      ];
      for (const e of edges) {
        if (touches(e.mid[0], e.mid[1]) || e.r.w <= 0 || e.r.d <= 0) continue;
        b.box(e.r.w, bh, e.r.d, trim, { x: e.r.x + e.r.w / 2, y: by, z: e.r.z + e.r.d / 2 }, { grad: 0 });
      }
    }
  };
  // O deck fica num trecho contínuo do chão (mesma ordem de antes): trocar o piso do
  // terraço só reescreve as cores desse trecho, sem remontar o chão inteiro.
  const groundHead = gb.build();
  const deckGeo = (() => {
    const b = new GeoBuilder();
    emitDecks(b, decks);
    return b.build();
  })();
  const deckStart = groundHead ? groundHead.getAttribute('position').count : 0;
  const deckCount = deckGeo ? deckGeo.getAttribute('position').count : 0;
  let deckKey = decks.map((r) => (r.floor === 'deck' ? 1 : 0)).join('');

  // ── Faixa de cor do setor no piso (perto do corredor), por andar ──
  for (const n of nodes.values()) {
    const corridors = n.rooms.filter((r) => r.kind === 'corridor');
    const corridorZ = corridors.length
      ? corridors.reduce((s, r) => s + r.rect.z + r.rect.d / 2, 0) / corridors.length
      : bounds.z + bounds.d / 2;
    for (const r of n.rooms) {
      // Diretoria, suíte do supervisor e salas de setor: faixa na cor da sala (equipe da supervisão sem cor: ouro).
      const accent = r.kind === 'sector' || r.kind === 'ceo' ? safeHex(r.accent) : r.kind === 'coo' ? safeHex(r.accent, C.gold) : null;
      if (!accent || r.rect.w < 1.6 || r.rect.d < 1.6) continue;
      const corridorIsSouth = r.rect.z + r.rect.d / 2 < corridorZ;
      const z = corridorIsSouth ? r.rect.z + r.rect.d - 0.45 : r.rect.z + 0.45;
      const h = STRIPE_TOP - FLOOR_Y + 0.002;
      n.base.box(r.rect.w - 0.9, h, 0.1, accent, { x: r.rect.x + r.rect.w / 2, y: FLOOR_Y - 0.002 + h / 2, z }, { grad: 0 });
    }
  }

  // ── Paredes (por andar: quinas e pintura só com as do mesmo andar) ──
  for (const n of nodes.values()) {
    for (const w of n.walls) {
      const f = makeFrame(w, n.walls, bounds);
      if (!f) continue;
      f.paint = paintSpans(f, n.rooms);
      n.frames.push(f);
    }
  }

  // Porta principal: externa do térreo mais próxima de plan.entrance.
  let mainDoor: { f: WallFrame; o: Opening; dist: number } | null = null;
  for (const f of node0.frames) {
    if (!f.w.exterior) continue;
    for (const o of f.openings) {
      if (o.kind !== 'door') continue;
      const [x, z] = wallPoint(f, (o.t0 + o.t1) / 2, 0);
      const dist = Math.hypot(x - plan.entrance[0], z - plan.entrance[1]);
      if (!mainDoor || dist < mainDoor.dist) mainDoor = { f, o, dist };
    }
  }

  // ── Entrada: patamar, capacho, caminho de placas e faixa de pedestres ──
  if (mainDoor) {
    const { f, o } = mainDoor;
    const ht = f.t / 2;
    const n = GROUP_NORMAL[f.key];
    const doorW = o.t1 - o.t0;
    const face = wallPoint(f, (o.t0 + o.t1) / 2, f.outSign * ht);
    const along: Vec2 = f.alongX ? [1, 0] : [0, 1];
    const at = (fwd: number, side: number): Vec2 => [face[0] + n[0] * fwd + along[0] * side, face[1] + n[1] * fwd + along[1] * side];
    const boxAt = (f0: number, f1: number, halfW: number, y0: number, y1: number, color: string): Rect => {
      const p0 = at(f0, -halfW);
      const p1 = at(f1, halfW);
      const r = rectFrom(p0[0], p0[1], p1[0], p1[1]);
      gb.box(r.w, y1 - y0, r.d, color, { x: r.x + r.w / 2, y: (y0 + y1) / 2, z: r.z + r.d / 2 }, { grad: 0 });
      return r;
    };
    const landing = 1.2;
    // Largo o bastante para os vasos que ladeiam a porta ficarem sobre o patamar.
    raised.push(boxAt(0, landing, doorW / 2 + 1.0, GRASS_Y - 0.02, 0, SLAB_COLOR));
    boxAt(0.25, 0.85, doorW / 2 + 0.05, 0, 0.012, '#33362F');

    let pathEnd: number;
    if (n[1] > 0.5) pathEnd = sidewalkN - face[1];
    else if (n[1] < -0.5) pathEnd = face[1] - (site.z + 0.3);
    else if (n[0] > 0.5) pathEnd = site.x + site.w - 0.3 - face[0];
    else pathEnd = face[0] - (site.x + 0.3);
    const len = pathEnd - landing;
    if (len > 0.3) {
      raised.push(boxAt(landing, pathEnd, 0.7, GRASS_Y - 0.03, -0.012, '#6F6A60'));
      const count = Math.max(1, Math.round(len / 0.62));
      const step = len / count;
      for (let i = 0; i < count; i++) {
        const c = mix(C.stone, C.sidewalk, 0.35 + rng() * 0.4);
        boxAt(landing + i * step + 0.03, landing + (i + 1) * step - 0.03, 0.65, -0.04, 0, c);
      }
    }
    if (n[1] > 0.5) crossX = face[0];
  }

  // Faixa de pedestres + tracejado central amarelo.
  {
    const midZ = (streetZ0 + streetZ1) / 2;
    if (crossX !== null) {
      for (let i = -3; i <= 3; i++) {
        gb.box(0.4, 0.007, STREET_D - 0.9, '#EDEAE2', { x: crossX + i * 0.8, y: STREET_Y + 0.0035, z: midZ }, { grad: 0 });
      }
    }
    for (let x = site.x + 1.0; x + 1.4 < site.x + site.w - 0.5; x += 3.0) {
      if (crossX !== null && x + 1.4 > crossX - 3.0 && x < crossX + 3.0) continue;
      gb.box(1.4, 0.006, 0.1, C.goldBright, { x: x + 0.7, y: STREET_Y + 0.003, z: midZ }, { grad: 0 });
    }
  }

  // Grupos de parede, por andar. Nomes do térreo como antes; andares de cima com sufixo.
  for (const n of nodes.values()) {
    const tag = n.index === 0 ? '' : `@${n.index}`;
    for (const key of GROUP_KEYS) {
      const list = n.frames.filter((f) => f.key === key);
      if (list.length === 0) continue;
      const exterior = key.startsWith('ext');
      const fullH = Math.max(...list.map((f) => f.H));
      const fb: FullBuilders = { b: new GeoBuilder(), glass: new GeoBuilder(), glow: exterior ? new GeoBuilder() : null };
      const lb = new GeoBuilder();
      for (const f of list) {
        emitFullWall(f, fb, sides, vplane);
        emitLowWall(f, lb, sides, vplane, fullH);
        emitBaseboards(n.base, f, voidsOf(n));
      }
      const fullGeo = fb.b.build();
      toneByNormal(fullGeo);
      const lowGeo = lb.build();
      toneByNormal(lowGeo);
      const full = meshFrom(fullGeo, mats.solid, `walls-${key}${tag}`, true, true);
      const low = meshFrom(lowGeo, mats.solid, `walls-${key}-low${tag}`, true, true);
      const glass = fb.glass.toMesh(mats.glass, { castShadow: false, receiveShadow: false, name: `glass-${key}${tag}` });
      const glow = fb.glow ? fb.glow.toMesh(mats.windowGlow, { castShadow: false, receiveShadow: false, name: `glow-${key}${tag}` }) : null;
      if (low) low.visible = false;
      if (glow) glow.visible = false;
      for (const m of [full, low, glass, glow]) if (m) n.group.add(m);
      n.groups.push({ key, frames: list, exterior, normal: GROUP_NORMAL[key], fullH, full, low, glass, glow, items: [], h: fullH, showingFull: true, itemsOn: true });
    }
  }

  // ── Lajes dos andares de cima e cobertura (laje com placas solares, condensadoras e o Δ) ──
  const signs: { node: LevelNode; sign: RoofSign }[] = [];
  for (const n of allNodes) {
    if (n.index === node0.index) continue;
    const below = [...nodes.values()].filter((m) => m.index < n.index).sort((a, b) => b.index - a.index)[0];
    const wallH = below && below.walls.length > 0 ? Math.max(...below.walls.map((w) => (w.height > 0.5 ? w.height : DEFAULT_WALL_H))) : DEFAULT_WALL_H;
    const baseElev = below ? below.info.elevation : n.info.elevation - LEVEL_H;
    const bandBottom = Math.min(-UPPER_SLAB_T, baseElev + wallH - n.info.elevation);
    const roof = n.info.kind === 'roof';
    emitUpperSlab(n.base, outerRect, voidsOf(n), bandBottom, roof);
    if (roof && outerRect.w > 2 && outerRect.d > 2) {
      const deckRects = n.rooms.filter((r) => r.kind !== 'stairwell').map((r) => r.rect);
      const sign = emitRoofTop(n.base, outerRect, deckRects);
      if (sign) signs.push({ node: n, sign });
    }
  }
  for (const { node, sign } of signs) {
    // Pintura: Δ + nome da empresa (lido de frente pela rua, ao sul).
    const signMat = new THREE.MeshStandardMaterial({ map: tex.roofSign(plan.companyName), roughness: 0.85 });
    signMat.polygonOffset = true;
    signMat.polygonOffsetFactor = -2;
    signMat.polygonOffsetUnits = -2;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(sign.w, sign.h), signMat);
    mesh.name = 'roof-sign';
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(sign.x, 0.012, sign.z);
    mesh.receiveShadow = true;
    freeze(mesh);
    node.group.add(mesh);
  }

  // ── Pisos (por andar, uma malha por FloorKind, UV em world-space; vão da escada sem piso) ──
  // Material + textura por tipo ficam em cache pela vida do mundo: trocar o piso no
  // modo decoração não redesenha o canvas (caro) a cada clique.
  const floorMats = new Map<FloorKind, THREE.MeshStandardMaterial>();
  const floorMat = (kind: FloorKind): THREE.MeshStandardMaterial => {
    let mat = floorMats.get(kind);
    if (!mat) {
      const map = createSurfaceTexture(kind, texSize);
      surfaceTextures.push(map);
      mat = new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: FLOOR_ROUGHNESS[kind], metalness: 0 });
      floorMats.set(kind, mat);
    }
    return mat;
  };
  const floorGeos = (rooms: readonly RoomSpec[]): Map<FloorKind, THREE.BufferGeometry> => {
    const floorAcc = new Map<FloorKind, QuadAcc>();
    const tint = new THREE.Color();
    const voids = rooms.filter((r) => r.kind === 'stairwell').map((r) => r.rect);
    for (const r of rooms) {
      if (r.kind === 'stairwell') continue;
      const kind = r.floor;
      const S = SURFACE_WORLD_SIZE[kind];
      let acc = floorAcc.get(kind);
      if (!acc) {
        acc = newAcc();
        floorAcc.set(kind, acc);
      }
      const v = 0.95 + ((hashString(r.id) % 1000) / 1000) * 0.05;
      if (kind === 'carpet') tint.set(mix('#ffffff', safeHex(r.accent), 0.28)).multiplyScalar(v);
      else tint.setRGB(v, v, v);
      const swap = r.rect.d > r.rect.w * 1.15;
      for (const piece of subtractRects(r.rect, voids)) pushQuad(acc, piece, r.kind === 'corridor' ? CORRIDOR_FLOOR_Y : FLOOR_Y, S, swap, tint);
    }
    const out = new Map<FloorKind, THREE.BufferGeometry>();
    for (const [kind, acc] of floorAcc) {
      const geo = accGeometry(acc);
      if (geo) out.set(kind, geo);
    }
    return out;
  };
  const floorKeyOf = (rooms: readonly RoomSpec[]) => rooms.map((r) => `${r.id}:${r.floor}`).join('|');
  const floorName = (n: LevelNode, kind: FloorKind) => (n.index === 0 ? `floor-${kind}` : `floor-${kind}@${n.index}`);
  for (const n of nodes.values()) {
    n.floorKey = floorKeyOf(n.rooms);
    for (const [kind, geo] of floorGeos(n.rooms)) {
      const m = meshFrom(geo, floorMat(kind), floorName(n, kind), false, true);
      if (!m) continue;
      n.group.add(m);
      n.floorMeshes.set(kind, m);
    }
  }

  // ── Móveis ──
  const screens = new Map<string, Screen[]>();
  const screenList: Screen[] = [];
  const darkeners: Darkener[] = [];
  const wallItemParts = new Map<WallGroup, THREE.BufferGeometry[]>();
  const wallItemNodes = new Map<WallGroup, THREE.Group>();
  let warned = false;

  /** Grupo de parede (do mesmo andar) que hospeda um item de parede acima do corte (null = móvel comum). */
  const hostGroup = (spec: { type: FurnitureType; x: number; z: number; size?: { h?: number } }, n: LevelNode): WallGroup | null => {
    const size = FURNITURE_SIZES[spec.type];
    // Telão fica de pé e à vista no corte (é o fundo da reunião geral na vista padrão).
    if (!size.wall || (size.mount ?? 0) < 0.5 || isVideoWall(spec)) return null;
    let best: GroupKey | null = null;
    let bestD = Infinity;
    for (const f of n.frames) {
      const along = f.alongX ? (spec.x - f.a[0]) * f.u[0] : (spec.z - f.a[1]) * f.u[1];
      if (along < -f.ext0 - 0.1 || along > f.L + f.ext1 + 0.1) continue;
      const d = Math.abs(f.alongX ? spec.z - f.a[1] : spec.x - f.a[0]);
      if (d <= f.t / 2 + 0.3 && d < bestD) {
        bestD = d;
        best = f.key;
      }
    }
    return best ? (n.groups.find((g) => g.key === best) ?? null) : null;
  };

  const registerScreen = (agentId: string, mesh: Screen['mesh'], owner: THREE.Object3D): Screen => {
    // Material e textura próprios: liga/desliga e rola sem afetar outras telas.
    const src = mesh.material;
    const mat = src.clone();
    let map: THREE.Texture | null = null;
    if (src.map) {
      map = src.map.clone();
      map.offset.y = (hashString(`${agentId}|${screenList.length}`) % 1000) / 1000;
      mat.map = map;
      ownedTextures.push(map);
    }
    mat.color.copy(SCREEN_OFF);
    mesh.material = mat;
    let p: THREE.Object3D | null = mesh;
    while (p && p !== owner) p = p.parent;
    if (!p) owner.add(mesh);
    const s: Screen = { agentId, mesh, mat, map, on: false, activity: 0, phase: (hashString(agentId) % 628) / 100 };
    screenList.push(s);
    const list = screens.get(agentId);
    if (list) list.push(s);
    else screens.set(agentId, [s]);
    return s;
  };

  const editable = opts.editable === true;
  const entries = new Map<string, ItemEntry>();
  let highlight: { id: string; mode: 'selected' | 'invalid'; line: THREE.LineSegments } | null = null;
  const highlightMats = new Map<'selected' | 'invalid', THREE.LineBasicMaterial>();
  /** Clones translúcidos por material original (compartilhados entre fantasmas). */
  const ghostMats = new Map<THREE.Material, { plain?: THREE.Material; invalid?: THREE.Material }>();

  const ghostMaterial = (src: THREE.Material, invalid: boolean): THREE.Material => {
    let pair = ghostMats.get(src);
    if (!pair) {
      pair = {};
      ghostMats.set(src, pair);
    }
    const key = invalid ? 'invalid' : 'plain';
    let m = pair[key];
    if (!m) {
      m = src.clone();
      m.transparent = true;
      m.opacity = src.opacity * GHOST_OPACITY;
      m.depthWrite = false;
      if (invalid) {
        if ('color' in m && m.color instanceof THREE.Color) m.color.set(HIGHLIGHT_COLOR.invalid);
        if ('emissive' in m && m.emissive instanceof THREE.Color) m.emissive.set(HIGHLIGHT_COLOR.invalid).multiplyScalar(0.25);
      }
      pair[key] = m;
    }
    return m;
  };

  const restoreGhost = (e: ItemEntry) => {
    if (!e.ghost) return;
    for (const [mesh, slot] of e.ghost) {
      mesh.material = slot.material;
      mesh.castShadow = slot.castShadow;
    }
    e.ghost = null;
  };

  /** Liga (ou reaplica) o fantasma: vermelho quando o contorno do item está como inválido. */
  const applyGhost = (e: ItemEntry) => {
    const invalid = highlight?.id === e.spec.id && highlight.mode === 'invalid';
    if (!e.ghost) {
      const slots = new Map<THREE.Mesh, GhostSlot>();
      e.group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) slots.set(mesh, { material: mesh.material, castShadow: mesh.castShadow });
      });
      e.ghost = slots;
    }
    for (const [mesh, slot] of e.ghost) {
      mesh.material = Array.isArray(slot.material) ? slot.material.map((m) => ghostMaterial(m, invalid)) : ghostMaterial(slot.material, invalid);
      mesh.castShadow = false;
    }
  };

  // ── Sala de servidores: telão de status e LEDs dos racks ──
  const nocScreens: NocScreen[] = [];
  let nocStatus: SystemStatus | null = null;
  let nocStatusSet = false;
  /** Textura do status atual (do TextureKit, que é o dono: nunca descartada aqui). */
  let nocTex: THREE.Texture | null = null;
  /** Há racks com LEDs (material compartilhado de furniture.ts): o update pisca. */
  let rackLeds = false;

  const applyNoc = (n: NocScreen) => {
    if (!nocStatusSet) return;
    nocTex ??= tex.nocWall(nocStatus);
    setMap(n.mat, nocTex);
    const ghost = ghostMats.get(n.mat);
    if (ghost?.plain) setMap(ghost.plain, nocTex);
    if (ghost?.invalid) setMap(ghost.invalid, nocTex);
  };

  const collectServerRoom = (objs: readonly THREE.Object3D[], owner: string) => {
    for (const o of objs) {
      o.traverse((c) => {
        const mesh = c as THREE.Mesh;
        if (!mesh.isMesh) return;
        if (mesh.name === RACK_LED_MESH) rackLeds = true;
        if (mesh.name !== NOC_WALL_MESH || Array.isArray(mesh.material) || !hasMap(mesh.material)) return;
        const n: NocScreen = { mat: mesh.material, owner };
        nocScreens.push(n);
        applyNoc(n);
      });
    }
  };

  /** Telões do item removido: o material é dele (furniture.ts cria um por telão). */
  const dropNoc = (owner: string) => {
    for (let i = nocScreens.length - 1; i >= 0; i--) {
      const n = nocScreens[i];
      if (n.owner !== owner) continue;
      nocScreens.splice(i, 1);
      if (nocScreens.some((o) => o.mat === n.mat)) continue;
      const ghost = ghostMats.get(n.mat);
      if (ghost) {
        ghost.plain?.dispose();
        ghost.invalid?.dispose();
        ghostMats.delete(n.mat);
      }
      n.mat.dispose();
    }
  };

  function setSystemStatus(status: SystemStatus | null): void {
    nocStatus = status;
    nocStatusSet = true;
    nocTex = null;
    for (const n of nocScreens) applyNoc(n);
  }

  const padMesh = (spec: FurnitureSpec): THREE.Mesh | null => {
    const size = spec.size ?? FURNITURE_SIZES[spec.type];
    const b = new GeoBuilder();
    b.box(size.w + 0.5, 0 - (GRASS_Y - 0.02), size.d + 0.5, mix(C.stone, C.sidewalk, 0.5), { y: (GRASS_Y - 0.02) / 2 }, { grad: 0 });
    return b.toMesh(mats.solid, { castShadow: false, receiveShadow: true, name: 'pad' });
  };

  /** Posição/rotação + altura do jardim (e o piso de pedra) a partir do spec atual. */
  const placeEntry = (e: ItemEntry) => {
    const { group } = e;
    const spec = fitStructure(e.spec, links, e.level);
    const inGarden = e.level === node0.index && groundY(spec.x, spec.z) < 0;
    const needPad = inGarden && PAD_TYPES.has(spec.type);
    group.position.set(spec.x, inGarden && !needPad ? GRASS_Y : 0, spec.z);
    group.rotation.set(0, spec.rot, 0);
    if (needPad !== (e.pad !== null)) {
      const ghosted = e.ghost !== null;
      restoreGhost(e);
      if (e.pad) {
        e.pad.removeFromParent();
        e.pad.geometry.dispose();
        e.pad = null;
      } else {
        e.pad = padMesh(spec);
        if (e.pad) group.add(e.pad);
      }
      if (ghosted) applyGhost(e);
    }
    group.updateMatrix();
    group.updateMatrixWorld(true);
  };

  const unregisterScreen = (s: Screen) => {
    const i = screenList.indexOf(s);
    if (i >= 0) screenList.splice(i, 1);
    const list = screens.get(s.agentId)?.filter((x) => x !== s);
    if (list && list.length > 0) screens.set(s.agentId, list);
    else screens.delete(s.agentId);
    if (s.map) {
      const t = ownedTextures.indexOf(s.map);
      if (t >= 0) ownedTextures.splice(t, 1);
      s.map.dispose();
    }
    const ghost = ghostMats.get(s.mat);
    if (ghost) {
      ghost.plain?.dispose();
      ghost.invalid?.dispose();
      ghostMats.delete(s.mat);
    }
    s.mat.dispose();
  };

  const clearHighlight = () => {
    if (!highlight) return;
    highlight.line.removeFromParent();
    highlight.line.geometry.dispose();
    highlight = null;
  };

  /** Some com o item: geometrias e telas próprias. Materiais compartilhados (mats.*, caches de furniture.ts) ficam. */
  const dropEntry = (e: ItemEntry) => {
    if (highlight?.id === e.spec.id) clearHighlight();
    restoreGhost(e);
    entries.delete(e.spec.id);
    e.group.removeFromParent();
    e.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) mesh.geometry.dispose();
    });
    for (const s of e.screens) unregisterScreen(s);
    dropNoc(e.spec.id);
  };

  /** Especiais que seguem à vista na casca do andar: escada e o que está fora do prédio (jardim, terraço). */
  const keepsInShell = (spec: { type: FurnitureType; x: number; z: number }): boolean => spec.type === 'stairs' || !inRect(bounds, spec.x, spec.z);

  /** Móvel no referencial LOCAL dentro de um Group próprio (null se o furnish falhar). */
  const buildEntry = (spec: FurnitureSpec, level: number): ItemEntry | null => {
    const item = new GeoBuilder();
    const local: THREE.Object3D[] = [];
    const localScreens: [string, Screen['mesh']][] = [];
    const ctx: FurnitureContext = {
      b: item,
      add: (obj) => {
        local.push(obj);
      },
      mats,
      tex,
      registerMonitor: (agentId, screen) => {
        localScreens.push([agentId, screen]);
      },
      registerLamp: () => {},
      companyName: plan.companyName,
    };
    let geo: THREE.BufferGeometry | null = null;
    try {
      opts.furnish(lookSpec(fitStructure(spec, links, level)), ctx);
      geo = item.build();
    } catch (err) {
      if (!warned) {
        warned = true;
        console.warn(`[office] falha ao montar móvel "${spec.type}" (${spec.id}); seguindo sem ele.`, err);
      }
      item.build()?.dispose();
      for (const o of local) {
        o.traverse((c) => (c as THREE.Mesh).geometry?.dispose());
      }
      return null;
    }
    const group = new THREE.Group();
    group.name = `f:${spec.id}`;
    group.userData.furnitureId = spec.id;
    const body = meshFrom(geo, mats.solid, 'body', true, true);
    if (body) group.add(body);
    for (const o of local) group.add(o);
    const e: ItemEntry = { spec, group, screens: [], pad: null, ghost: null, level };
    for (const [agentId, mesh] of localScreens) e.screens.push(registerScreen(agentId, mesh, group));
    collectServerRoom(local, spec.id);
    freeze(group);
    placeEntry(e);
    return e;
  };

  function setHighlight(id: string | null, mode: 'selected' | 'invalid' | 'none'): void {
    // Chamado a cada pointermove durante o arraste: nada a refazer se não mudou.
    if (highlight && highlight.id === id && highlight.mode === mode) return;
    const prevId = highlight?.id ?? null;
    clearHighlight();
    const e = id ? entries.get(id) : undefined;
    if (e && mode !== 'none') {
      const box = localBounds(e.group, new Set<THREE.Object3D>(e.pad ? [e.pad] : []));
      if (!box.isEmpty()) {
        let mat = highlightMats.get(mode);
        if (!mat) {
          mat = new THREE.LineBasicMaterial({ color: HIGHLIGHT_COLOR[mode], transparent: true, opacity: 0.95, depthTest: false, toneMapped: false });
          highlightMats.set(mode, mat);
        }
        const line = new THREE.LineSegments(boxEdges(box.expandByScalar(0.03)), mat);
        line.name = 'decor-highlight';
        line.renderOrder = 10;
        // Fora do pick: o raio de Line tem 1 m de tolerância e roubaria o clique dos vizinhos.
        line.raycast = () => {};
        line.matrixAutoUpdate = false;
        line.updateMatrix();
        e.group.add(line);
        highlight = { id: e.spec.id, mode, line };
      }
    }
    for (const gid of new Set([prevId, highlight?.id ?? null])) {
      const g = gid ? entries.get(gid) : undefined;
      if (g?.ghost) applyGhost(g);
    }
  }

  function addItem(spec: FurnitureSpec): void {
    const prev = entries.get(spec.id);
    const wasGhost = prev?.ghost != null;
    const mode = highlight?.id === spec.id ? highlight.mode : null;
    if (prev) dropEntry(prev);
    const level = levelOf(spec);
    const e = buildEntry(spec, level);
    if (!e) return;
    entries.set(spec.id, e);
    nodes.get(level)!.items.add(e.group);
    e.group.updateMatrixWorld(true);
    if (mode) setHighlight(spec.id, mode);
    if (wasGhost) applyGhost(e);
  }

  const wallBlockers: THREE.Object3D[] = [];

  const itemsApi: WorldItems = {
    pick(raycaster) {
      // Só o andar em vista. Parede opaca visível na frente esconde o móvel: sem isso o raio a
      // atravessa e pega o que está atrás. Vidro não conta (dá para pegar o que se vê pela janela).
      const n = nodes.get(active);
      if (!n) return null;
      wallBlockers.length = 0;
      for (const g of n.groups) {
        const m = g.showingFull ? g.full : g.low;
        if (m?.visible) wallBlockers.push(m);
      }
      const wall = wallBlockers.length > 0 ? raycaster.intersectObjects(wallBlockers, false)[0] : undefined;
      // Folga: itens de parede (TV, quadro, placas) ficam rente à face e devem ganhar dela.
      const maxDist = wall ? wall.distance + WALL_PICK_TOL : Infinity;
      for (const hit of raycaster.intersectObject(n.items, true)) {
        if (hit.distance > maxDist) return null;
        let o: THREE.Object3D | null = hit.object;
        while (o && typeof o.userData.furnitureId !== 'string') o = o.parent;
        const e = o ? entries.get(o.userData.furnitureId as string) : undefined;
        // Fantasmas (arraste/posicionamento) são prévia, não alvo.
        if (e && !e.ghost) return e.spec.id;
      }
      return null;
    },
    add: addItem,
    update(spec) {
      const e = entries.get(spec.id);
      if (!e) return;
      e.spec = spec;
      const level = levelOf(spec);
      if (level !== e.level) {
        e.level = level;
        nodes.get(level)!.items.add(e.group);
      }
      placeEntry(e);
    },
    remove(id) {
      const e = entries.get(id);
      if (e) dropEntry(e);
    },
    has: (id) => entries.has(id),
    setHighlight,
    setGhost(id, ghost) {
      const e = entries.get(id);
      if (!e) return;
      if (ghost) applyGhost(e);
      else restoreGhost(e);
    },
  };

  if (editable) {
    for (const spec of plan.furniture) {
      addItem(spec);
      if (levelOf(spec) !== node0.index) continue;
      if (spec.type === 'tree') darkeners.push({ x: spec.x, z: spec.z, r: 2.2, k: 0.2 });
      else if (spec.type === 'bush') darkeners.push({ x: spec.x, z: spec.z, r: 0.9, k: 0.15 });
    }
  }

  if (!editable) {
    for (const raw of plan.furniture) {
      const level = levelOf(raw);
      const n = nodes.get(level)!;
      const spec = fitStructure(raw, links, level);
      const inGarden = level === node0.index && groundY(spec.x, spec.z) < 0;
      const pad = inGarden && PAD_TYPES.has(spec.type);
      const yOff = inGarden && !pad ? GRASS_Y : 0;
      const item = new GeoBuilder();
      const local: THREE.Object3D[] = [];
      const localScreens: [string, Screen['mesh']][] = [];
      const localLamps: [THREE.Vector3, number][] = [];
      const ctx: FurnitureContext = {
        b: item,
        add: (obj) => {
          local.push(obj);
        },
        mats,
        tex,
        registerMonitor: (agentId, screen) => {
          localScreens.push([agentId, screen]);
        },
        registerLamp: (p, radius) => {
          localLamps.push([p.clone(), radius]);
        },
        companyName: plan.companyName,
      };
      const xf = { x: spec.x, y: yOff, z: spec.z, ry: spec.rot };
      let geo: THREE.BufferGeometry | null = null;
      try {
        item.push(xf, () => opts.furnish(lookSpec(spec), ctx));
        geo = item.build();
      } catch (err) {
        if (!warned) {
          warned = true;
          console.warn(`[office] falha ao montar móvel "${spec.type}" (${spec.id}); seguindo sem ele.`, err);
        }
        item.build()?.dispose();
        for (const o of local) {
          o.traverse((c) => (c as THREE.Mesh).geometry?.dispose());
        }
        continue;
      }
      const host = hostGroup(spec, n);
      const outside = keepsInShell(spec);
      const bucket = n.merged;
      if (geo) {
        const clean = sanitize(geo);
        if (host) {
          const list = wallItemParts.get(host);
          if (list) list.push(clean);
          else wallItemParts.set(host, [clean]);
        } else {
          bucket.solid.push(clean);
        }
      }

      const matrix = xfMatrix(xf);
      // Vidro e lâmpadas (materiais compartilhados) entram numa malha só por andar: guarda-corpos,
      // arandelas e luminárias não custam uma draw call cada.
      const loose: THREE.Object3D[] = [];
      for (const o of local) {
        const mesh = o as THREE.Mesh;
        const mat = mesh.isMesh && !Array.isArray(mesh.material) ? mesh.material : null;
        if (!host && mat && mesh.children.length === 0 && (mat === mats.glass || mat === mats.lampGlow)) {
          mesh.updateMatrix();
          const baked = bakeSpecial(mesh.geometry, matrix.clone().multiply(mesh.matrix));
          (mat === mats.glass ? bucket.glass : bucket.glow).push(baked);
          mesh.geometry.dispose();
          continue;
        }
        loose.push(o);
      }
      if (loose.length > 0 || localScreens.length > 0) {
        const grp = new THREE.Group();
        grp.name = `f:${spec.id}`;
        grp.position.set(spec.x, yOff, spec.z);
        grp.rotation.y = spec.rot;
        for (const o of loose) grp.add(o);
        for (const [id, mesh] of localScreens) registerScreen(id, mesh, grp);
        collectServerRoom(loose, spec.id);
        freeze(grp);
        if (host) {
          let node = wallItemNodes.get(host);
          if (!node) {
            node = new THREE.Group();
            node.name = `wall-items-${host.key}`;
            wallItemNodes.set(host, node);
          }
          node.add(grp);
        } else {
          (outside ? n.shell : n.interior).add(grp);
        }
      }
      for (const [p, radius] of localLamps) {
        const w = p.applyMatrix4(matrix);
        (outside ? n.outLamps : n.lamps).push({ x: w.x, y: yOff + POOL_LIFT, z: w.z, r: Math.max(0.2, radius) });
      }
      if (pad) {
        const size = spec.size ?? FURNITURE_SIZES[spec.type];
        gb.push({ x: spec.x, z: spec.z, ry: spec.rot }, () => {
          gb.box(size.w + 0.5, 0 - (GRASS_Y - 0.02), size.d + 0.5, mix(C.stone, C.sidewalk, 0.5), { y: (GRASS_Y - 0.02) / 2 }, { grad: 0 });
        });
      }
      if (level !== node0.index) continue;
      if (spec.type === 'tree') darkeners.push({ x: spec.x, z: spec.z, r: 2.2, k: 0.2 });
      else if (spec.type === 'bush') darkeners.push({ x: spec.x, z: spec.z, r: 0.9, k: 0.15 });
    }
  }

  for (const n of allNodes) {
    const tag = n.index === 0 ? '' : `@${n.index}`;
    const bucket = n.merged;
    for (const m of mergedMeshes(bucket.solid, mats.solid, `furniture${tag}`)) n.shell.add(m);
    const glass = mergedSpecial(bucket.glass, mats.glass, `furniture-glass${tag}`);
    if (glass) n.shell.add(glass);
    const glow = mergedSpecial(bucket.glow, mats.lampGlow, `furniture-lamps${tag}`);
    if (glow) n.shell.add(glow);
    bucket.solid.length = 0;
    bucket.glass.length = 0;
    bucket.glow.length = 0;
    for (const g of n.groups) {
      const parts = wallItemParts.get(g);
      if (parts) {
        for (const m of mergedMeshes(parts, mats.solid, `wall-items-${g.key}${tag}`)) {
          n.group.add(m);
          g.items.push(m);
        }
      }
      const node = wallItemNodes.get(g);
      if (node) {
        freeze(node);
        n.group.add(node);
        g.items.push(node);
      }
    }
  }

  // ── Grama ──
  {
    const S = SURFACE_WORLD_SIZE.grass;
    const geo = buildGrass(site, GRASS_CELL[quality] ?? 1.25, S, slabRect, decks.map((d) => d.rect), darkeners);
    const map = createSurfaceTexture('grass', texSize);
    surfaceTextures.push(map);
    const mat = new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: 0.96, metalness: 0 });
    const m = meshFrom(geo, mat, 'grass', false, true);
    if (m) node0.group.add(m);
  }

  // ── Chão estático do térreo (terreno, laje, deck, rodapés, calçada) e base dos andares de cima ──
  const ground = (() => {
    const parts = [groundHead, deckGeo, gb.build()].filter((g): g is THREE.BufferGeometry => g !== null);
    if (parts.length <= 1) return meshFrom(parts[0] ?? null, mats.solid, 'ground', false, true);
    const geo = mergeGeometries(parts, false);
    for (const p of parts) p.dispose();
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    return meshFrom(geo, mats.solid, 'ground', false, true);
  })();
  if (ground) node0.group.add(ground);
  for (const n of allNodes) {
    if (n === node0) continue;
    const m = meshFrom(n.base.build(), mats.solid, n.info.kind === 'roof' ? `roof@${n.index}` : `slab@${n.index}`, true, true);
    if (m) n.group.add(m);
  }

  // ── Placa da marca no plinto (frente sul do diorama) ──
  {
    const plaqueTex = tex.logoSign(plan.companyName, true);
    const mat = new THREE.MeshStandardMaterial({ map: plaqueTex, roughness: 0.5, metalness: 0.05 });
    const pw = 0.9;
    const ph = 0.45;
    const faceZ = tile.z + tile.d + PLINTH_MARGIN;
    const cy = (PLINTH_BOTTOM + EARTH_BOTTOM) / 2 - 0.02;
    const frame = new THREE.Mesh(new THREE.BoxGeometry(pw + 0.04, ph + 0.04, 0.008), new THREE.MeshStandardMaterial({ color: C.gold, roughness: 0.35, metalness: 0.6 }));
    frame.position.set(tile.x + tile.w / 2, cy, faceZ + 0.004);
    const plaque = new THREE.Mesh(new THREE.PlaneGeometry(pw, ph), mat);
    plaque.position.set(tile.x + tile.w / 2, cy, faceZ + 0.0085);
    frame.name = 'plinth-plaque-frame';
    plaque.name = 'plinth-plaque';
    node0.group.add(frame, plaque);
    freeze(frame);
    freeze(plaque);
  }

  // ── Poças de luz (acesas à noite), por andar; as de fora do prédio ficam na casca ──
  for (const n of allNodes) {
    const tag = n.index === 0 ? '' : `@${n.index}`;
    for (const [list, parent, name] of [
      [n.lamps, n.interior, `light-pools${tag}`],
      [n.outLamps, n.shell, `light-pools-out${tag}`],
    ] as const) {
      const pools = meshFrom(buildPools(list), mats.lightPool, name, false, false);
      if (!pools) continue;
      pools.renderOrder = 2;
      pools.visible = false;
      parent.add(pools);
      n.pools.push(pools);
    }
  }

  root.matrixAutoUpdate = false;
  root.updateMatrix();
  for (const n of allNodes) {
    n.interior.updateMatrix();
    n.shell.updateMatrix();
    n.items.updateMatrix();
    n.interior.matrixAutoUpdate = false;
    n.shell.matrixAutoUpdate = false;
  }
  root.updateMatrixWorld(true);
  sides.dispose();
  vplane.dispose();

  const roomLabels: RoomLabel[] = plan.rooms
    .filter((r: RoomSpec) => r.kind !== 'corridor' && r.kind !== 'stairwell')
    .map((r) => ({
      roomId: r.id,
      text: r.label,
      color: safeHex(r.accent),
      kind: r.kind,
      x: r.rect.x + r.rect.w / 2,
      // Heliponto: rótulo na borda sul (o helicóptero ocupa o centro).
      z: r.id === HELIPAD_ROOM ? r.rect.z + r.rect.d - 0.9 : r.rect.z + r.rect.d / 2,
    }));

  // ── Estado dinâmico ──
  let night = 0;
  let wallsInit = false;

  const screenGain = () => 1 + 0.2 * night;

  function applyScreen(s: Screen, breath = 1): void {
    if (s.on) s.mat.color.setScalar(screenGain() * breath);
    else s.mat.color.copy(SCREEN_OFF);
  }

  /** Visibilidade das malhas de um grupo de parede (cheia/baixa, itens, janelas acesas). */
  function syncGroup(g: WallGroup): void {
    if (g.full) g.full.visible = g.showingFull;
    if (g.glass) g.glass.visible = g.showingFull;
    if (g.low) g.low.visible = !g.showingFull;
    for (const o of g.items) o.visible = g.itemsOn && g.showingFull;
    if (g.glow) g.glow.visible = g.showingFull && night > 0.01;
  }

  function syncGlow(): void {
    const lit = night > 0.01;
    for (const n of allNodes) {
      for (const g of n.groups) if (g.glow) g.glow.visible = lit && g.showingFull;
      for (const p of n.pools) p.visible = lit;
    }
  }

  function showFull(g: WallGroup): void {
    g.showingFull = true;
    syncGroup(g);
  }

  function showLow(g: WallGroup): void {
    g.showingFull = false;
    syncGroup(g);
  }

  function applyLowScale(g: WallGroup): void {
    if (!g.low) return;
    g.low.scale.y = Math.max(0.001, g.h);
    g.low.updateMatrix();
  }

  function targetFor(g: WallGroup, mode: WallMode, vx: number, vz: number): number {
    if (mode === 'up') return g.fullH;
    if (mode === 'down') return Math.min(DOWN_H, g.fullH);
    if (g.exterior) return g.normal[0] * vx + g.normal[1] * vz > 0.2 ? Math.min(CUT_H, g.fullH) : g.fullH;
    // Internas: X (normal em Z) e Z (normal em X).
    const facing = g.key === 'intX' ? Math.abs(vz) : Math.abs(vx);
    return facing > 0.3 ? Math.min(CUT_H, g.fullH) : g.fullH;
  }

  function updateWalls(mode: WallMode, viewDir: Vec2, dt: number): boolean {
    let changed = false;
    const k = 1 - Math.exp(-WALL_DAMP * Math.max(0, dt));
    const [vx, vz] = viewDir;
    for (const n of allNodes) {
      // Andar escondido (ou subindo para sumir) fica como está; a casca tem as paredes inteiras.
      if (n.mode === 'hidden') continue;
      const snap = !wallsInit || n.snapWalls;
      n.snapWalls = false;
      for (const g of n.groups) {
        const target = n.mode === 'active' ? targetFor(g, mode, vx, vz) : g.fullH;
        const wantLow = target < g.fullH - WALL_EPS;
        if (snap) {
          // Primeira chamada (ou andar que acabou de surgir): entra direto no estado final.
          if (wantLow) {
            g.h = target;
            showLow(g);
          } else {
            g.h = g.fullH;
            showFull(g);
          }
          applyLowScale(g);
          changed = true;
          continue;
        }
        if (wantLow) {
          if (g.showingFull) {
            // Ao baixar: troca na hora para a malha baixa e anima a partir da altura cheia.
            g.h = g.fullH;
            showLow(g);
            changed = true;
          }
          if (g.h !== target) {
            const next = Math.abs(target - g.h) <= WALL_EPS ? target : g.h + (target - g.h) * k;
            if (next !== g.h) {
              g.h = Math.abs(target - next) <= WALL_EPS ? target : next;
              applyLowScale(g);
              changed = true;
            }
          }
        } else if (!g.showingFull) {
          // Ao subir: anima a baixa até a altura cheia e só então troca para a cheia.
          const next = g.h + (g.fullH - g.h) * k;
          if (Math.abs(g.fullH - next) <= WALL_EPS || !g.low) {
            g.h = g.fullH;
            applyLowScale(g);
            showFull(g);
            changed = true;
          } else if (next !== g.h) {
            g.h = next;
            applyLowScale(g);
            changed = true;
          }
        }
      }
    }
    wallsInit = true;
    return changed;
  }

  // ── Andares em vista ──

  /**
   * Casca: telas, impressos, itens de parede e poças de dentro somem (a laje de cima cobre);
   * paredes (inteiras, ver updateWalls), móveis mesclados, escada e jardim ficam: pela janela
   * o andar continua mobiliado.
   */
  function applyShell(n: LevelNode, on: boolean): void {
    n.shelled = on;
    n.interior.visible = !on;
    // Modo editável: um grupo por móvel (centenas de malhas). Na casca ficam fora para não
    // dobrar o custo de desenho enquanto se decora outro andar.
    if (editable) n.items.visible = !on;
    for (const g of n.groups) {
      g.itemsOn = !on;
      syncGroup(g);
    }
  }

  function setActiveLevel(level: number): void {
    if (!nodes.has(level)) return;
    active = level;
    for (const n of nodes.values()) {
      const mode: LevelMode = n.index === level ? 'active' : n.index < level ? 'shell' : 'hidden';
      if (mode === n.mode) continue;
      const prev = n.mode;
      n.mode = mode;
      n.target = mode === 'hidden' ? 0 : 1;
      // A casca entra no tick, quando o andar de cima pousar (até lá o interior segue à vista).
      if (mode !== 'shell' && n.shelled) applyShell(n, false);
      if (mode === 'active' && prev === 'hidden' && n.t === 0) n.snapWalls = true;
    }
    levelsDirty = true;
  }

  let beforeRoof: number | null = null;

  function setRoof(on: boolean): void {
    if (roofNode) {
      if (on && active !== roofNode.index) {
        beforeRoof = active;
        setActiveLevel(roofNode.index);
      } else if (!on && active === roofNode.index) {
        const below = [...nodes.keys()].filter((i) => i < roofNode.index);
        const back = beforeRoof !== null && below.includes(beforeRoof) ? beforeRoof : below.length > 0 ? Math.max(...below) : roofNode.index;
        setActiveLevel(back);
      }
      return;
    }
    if (virtualRoof) virtualRoof.target = on ? 1 : 0;
  }

  /** Anima a troca de andar (e o telhado da planta sem laje). true se algo mudou (o engine refaz a sombra). */
  function updateRoof(dt: number): boolean {
    let moved = levelsDirty;
    levelsDirty = false;
    const step = Math.max(0, dt) / LEVEL_ANIM_T;
    for (const n of allNodes) {
      if (n.t === n.target) continue;
      n.t = n.target > n.t ? Math.min(n.target, n.t + step) : Math.max(n.target, n.t - step);
      placeNode(n);
      moved = true;
    }
    for (const n of nodes.values()) {
      if (n.mode !== 'shell' || n.shelled) continue;
      const above = [...nodes.values()].filter((m) => m.index > n.index && m.mode !== 'hidden');
      if (above.every((m) => m.t >= 1)) {
        applyShell(n, true);
        moved = true;
      }
    }
    return moved;
  }

  function setMonitor(agentId: string, on: boolean, activity: number): void {
    const list = screens.get(agentId);
    if (!list) return;
    for (const s of list) {
      s.on = on;
      s.activity = clamp(Number.isFinite(activity) ? activity : 0, 0, 1);
      applyScreen(s);
    }
  }

  function setNight(n: number): void {
    night = clamp(Number.isFinite(n) ? n : 0, 0, 1);
    mats.windowGlow.opacity = 0.55 * night;
    mats.lightPool.opacity = 0.9 * night;
    mats.lampGlow.color.copy(LAMP_DAY).lerp(LAMP_NIGHT, night);
    setSignalNight(mats, night);
    for (const s of screenList) applyScreen(s);
    syncGlow();
  }

  function update(dt: number, time: number): void {
    const gain = screenGain();
    const step = Math.max(0, dt);
    for (const s of screenList) {
      if (!s.on) continue;
      if (s.map) {
        const y = s.map.offset.y + (0.02 + 0.1 * s.activity) * step;
        s.map.offset.y = y - Math.floor(y);
      }
      s.mat.color.setScalar(gain * (0.95 + 0.05 * Math.sin(time * 1.3 + s.phase)));
    }
    if (rackLeds) updateRackLeds(mats, time);
  }

  function deskAnchor(agentId: string): THREE.Vector3 | null {
    // Calculada na hora: no modo editável a mesa (e o monitor) pode ter sido movida.
    const screen = screens.get(agentId)?.[0];
    if (screen) {
      const v = new THREE.Vector3();
      screen.mesh.getWorldPosition(v);
      v.y += 0.35;
      return v;
    }
    // Sem monitor registrado: usa a mesa da planta como referência.
    const spotId = plan.deskByAgent[agentId];
    const spot = spotId ? plan.spots.find((s) => s.id === spotId) : undefined;
    if (!spot) return null;
    const elev = nodes.get(spot.level ?? 0)?.info.elevation ?? 0;
    return new THREE.Vector3(spot.x, elev + 1.25, spot.z);
  }

  /** Troca a geometria no lugar: mantém escala (g.h), visibilidade e posição na cena. */
  function swapGeometry(mesh: THREE.Mesh | null, geo: THREE.BufferGeometry | null): void {
    if (!geo) return;
    if (!mesh) {
      geo.dispose();
      return;
    }
    mesh.geometry.dispose();
    mesh.geometry = geo;
  }

  function restyleWalls(n: LevelNode, rooms: readonly RoomSpec[]): void {
    let sidesGeo: THREE.BufferGeometry | null = null;
    let planeGeo: THREE.BufferGeometry | null = null;
    for (const g of n.groups) {
      let changed = false;
      for (const f of g.frames) {
        const next = paintSpans(f, rooms);
        if (JSON.stringify(next) === JSON.stringify(f.paint)) continue;
        f.paint = next;
        changed = true;
      }
      if (!changed) continue;
      sidesGeo ??= sidesOnlyBox();
      planeGeo ??= new THREE.PlaneGeometry(1, 1);
      // Vidro/brilho não dependem da pintura e rodapés moram na base: só cheia e baixa são refeitas.
      const fb: FullBuilders = { b: new GeoBuilder(), glass: new GeoBuilder(), glow: null };
      const lb = new GeoBuilder();
      for (const f of g.frames) {
        emitFullWall(f, fb, sidesGeo, planeGeo);
        emitLowWall(f, lb, sidesGeo, planeGeo, g.fullH);
      }
      fb.glass.build()?.dispose();
      const fullGeo = fb.b.build();
      toneByNormal(fullGeo);
      swapGeometry(g.full, fullGeo);
      const lowGeo = lb.build();
      toneByNormal(lowGeo);
      swapGeometry(g.low, lowGeo);
    }
    sidesGeo?.dispose();
    planeGeo?.dispose();
  }

  function restyleFloors(n: LevelNode, rooms: readonly RoomSpec[]): void {
    const key = floorKeyOf(rooms);
    if (key === n.floorKey) return;
    n.floorKey = key;
    const geos = floorGeos(rooms);
    for (const [kind, mesh] of n.floorMeshes) {
      if (geos.has(kind)) continue;
      mesh.removeFromParent();
      mesh.geometry.dispose();
      n.floorMeshes.delete(kind);
    }
    for (const [kind, geo] of geos) {
      const mesh = n.floorMeshes.get(kind);
      if (mesh) {
        swapGeometry(mesh, geo);
        continue;
      }
      const m = meshFrom(geo, floorMat(kind), floorName(n, kind), false, true);
      if (!m) continue;
      n.group.add(m);
      n.floorMeshes.set(kind, m);
    }
  }

  /** Borda/fáscia do terraço depende de o piso ser deck: reescreve só as cores desse trecho do chão. */
  function restyleDecks(rooms: readonly RoomSpec[]): void {
    const next = decks.map((d) => rooms.find((r) => r.id === d.id) ?? d);
    const key = next.map((r) => (r.floor === 'deck' ? 1 : 0)).join('');
    if (key === deckKey || !ground || deckCount === 0) return;
    const b = new GeoBuilder();
    emitDecks(b, next);
    const geo = b.build();
    const src = geo?.getAttribute('color');
    const dst = ground.geometry.getAttribute('color');
    if (src && dst && src.count === deckCount) {
      (dst.array as Float32Array).set(src.array as Float32Array, deckStart * 3);
      dst.needsUpdate = true;
      deckKey = key;
    }
    geo?.dispose();
  }

  function restyleRooms(rooms: RoomSpec[]): boolean {
    for (const n of nodes.values()) {
      const mine = rooms.filter((r) => (r.level ?? 0) === n.index);
      restyleWalls(n, mine);
      restyleFloors(n, mine);
    }
    restyleDecks(rooms);
    return true;
  }

  function levelLift(level: number): number | null {
    const n = nodes.get(level);
    if (!n || !n.group.visible) return null;
    return n.group.position.y - n.info.elevation;
  }

  function dispose(): void {
    clearHighlight();
    for (const e of entries.values()) restoreGhost(e);
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.geometry?.dispose();
      const list = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of list) if (mat && !shared.has(mat)) mat.dispose();
    });
    // Pisos fora de uso, contornos e fantasmas não estão (mais) na cena.
    const usedFloors = new Set<FloorKind>();
    for (const n of allNodes) for (const kind of n.floorMeshes.keys()) usedFloors.add(kind);
    for (const [kind, mat] of floorMats) if (!usedFloors.has(kind)) mat.dispose();
    for (const mat of highlightMats.values()) mat.dispose();
    for (const pair of ghostMats.values()) {
      pair.plain?.dispose();
      pair.invalid?.dispose();
    }
    floorMats.clear();
    for (const n of allNodes) n.floorMeshes.clear();
    highlightMats.clear();
    ghostMats.clear();
    entries.clear();
    for (const t of ownedTextures) t.dispose();
    for (const t of surfaceTextures) disposeSurfaceTexture(t);
    ownedTextures.length = 0;
    surfaceTextures.length = 0;
    screens.clear();
    screenList.length = 0;
    nocScreens.length = 0;
    nocTex = null;
    root.clear();
  }

  return {
    root,
    updateWalls,
    setMonitor,
    setNight,
    update,
    setActiveLevel,
    setRoof,
    items: editable ? itemsApi : null,
    setSystemStatus,
    restyleRooms,
    updateRoof,
    roomLabels,
    deskAnchor,
    bounds,
    site,
    dispose,
    levelLift,
    get levelAnimating() {
      return allNodes.some((n) => n.t !== n.target);
    },
  };
}
