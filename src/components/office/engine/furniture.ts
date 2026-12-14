/**
 * Construtores de móveis do escritório 3D. Cada FurnitureType desenha sólidos
 * low-poly com cor por vértice no GeoBuilder do contexto — que já está no
 * referencial LOCAL do móvel (origem = centro no piso, frente = +Z) — e só cria
 * objetos à parte (ctx.add) para o que precisa de material próprio: telas,
 * placas texturizadas, vidro, espelho, galão e lâmpadas.
 *
 * Escala pensada para personagens estilizados de 1.45 m (assento 0.32, mesa 0.64).
 * Variações são determinísticas (spec.variant + hash do id).
 */
import * as THREE from 'three';
import type { FurnitureContext, MonitorScreenKind } from './contracts';
import { GeoBuilder } from './geo';
import type { Xf } from './geo';
import { COUNTER_H, DESK_H, EXEC_SETUP_VARIANT, FURNITURE_SIZES, SEAT_Y, isVideoWall, tvMount } from './furniture-sizes';
import { C, hashString, mix, safeHex, shade } from './palette';
import type { Materials } from './palette';
import type { FurnitureSpec, FurnitureType } from './types';
import { CEO_ID } from './types';

export const MONITOR_KINDS: readonly MonitorScreenKind[] = ['code', 'chart', 'chat', 'design', 'doc'];

/** Conteúdo do monitor de um colaborador (estável por id). */
export function monitorKindFor(id: string): MonitorScreenKind {
  return MONITOR_KINDS[hashString(id) % MONITOR_KINDS.length];
}

// ─── cores locais ────────────────────────────────────────────────────────────

const OLIVE = '#7C8551';
const TERRACOTTA = '#B8714E';
const INK = '#1B1E1B';
const INOX = '#BFC3C0';
const PORCELAIN = '#F4F2EC';
const COFFEE = '#3B2618';
const SOIL = '#4A3626';
const MUSTARD = '#C9A24E';

const BOOK_COLORS = [
  C.sageDeep,
  C.sage,
  C.creme,
  C.sand,
  TERRACOTTA,
  '#3A4A5E',
  OLIVE,
  MUSTARD,
  C.walnut,
  '#8E3B2F',
  C.charcoal,
  '#D8CDB5',
  '#5E7F8C',
] as const;
const LEAF = [C.foliage, C.foliageDeep, '#5E8F4A', C.foliageLight] as const;
const POTS = [C.pot, C.potDark, TERRACOTTA, C.creme, '#B9B2A4'] as const;
const MUG_COLORS = [C.creme, C.sage, C.charcoal, MUSTARD, C.sand, PORCELAIN] as const;

interface Upholstery {
  frame: string;
  cushion: string;
}

const UPHOLSTERY: readonly Upholstery[] = [
  { frame: C.linen, cushion: '#F1EBDF' },
  { frame: C.sand, cushion: C.linen },
  { frame: '#CFC6B3', cushion: C.creme },
  { frame: '#B9C2A9', cushion: '#E4E6D6' },
];

// ─── kit por móvel ───────────────────────────────────────────────────────────

type Rand = () => number;
type V3 = readonly [number, number, number];

interface Kit {
  spec: FurnitureSpec;
  ctx: FurnitureContext;
  b: GeoBuilder;
  w: number;
  d: number;
  h: number;
  /** Cor de destaque normalizada (setor) — Sage quando ausente. */
  accent: string;
  /** true quando o spec trouxe cor própria. */
  tinted: boolean;
  /** Variante (inteiro >= 0): spec.variant ou derivada do id. */
  v: number;
  r: Rand;
}

function mulberry32(seed: number): Rand {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeKit(spec: FurnitureSpec, ctx: FurnitureContext): Kit {
  const base = FURNITURE_SIZES[spec.type] ?? { w: 0.5, d: 0.5, h: 0.5 };
  const seed = hashString(spec.id);
  const v = spec.variant !== undefined && Number.isFinite(spec.variant) ? Math.max(0, Math.floor(spec.variant)) : seed % 12;
  return {
    spec,
    ctx,
    b: ctx.b,
    w: spec.size?.w ?? base.w,
    d: spec.size?.d ?? base.d,
    h: spec.size?.h ?? base.h,
    accent: safeHex(spec.color, C.sage),
    tinted: !!spec.color,
    v,
    r: mulberry32(seed ^ Math.imul(v + 1, 0x9e3779b1)),
  };
}

function pick<T>(arr: readonly T[], i: number): T {
  const n = arr.length;
  return arr[((Math.floor(i) % n) + n) % n];
}

// ─── primitivas auxiliares ───────────────────────────────────────────────────

function rb(b: GeoBuilder, w: number, h: number, d: number, r: number, color: string, xf?: Xf, segments = 1): void {
  b.rbox(w, h, d, r, color, xf, { segments });
}

/** rbox apoiado: xf.y = base. */
function rbOn(b: GeoBuilder, w: number, h: number, d: number, r: number, color: string, xf: Xf = {}, segments = 1): void {
  rb(b, w, h, d, r, color, { ...xf, y: (xf.y ?? 0) + h / 2 }, segments);
}

const _up = new THREE.Vector3(0, 1, 0);
const _one = new THREE.Vector3(1, 1, 1);

/** Cilindro entre dois pontos locais (hastes, caules, braços de luminária). */
function stick(b: GeoBuilder, from: V3, to: V3, r0: number, r1: number, color: string, radial = 6): void {
  const a = new THREE.Vector3(from[0], from[1], from[2]);
  const dir = new THREE.Vector3(to[0], to[1], to[2]).sub(a);
  const len = dir.length();
  if (len < 1e-4) return;
  const mid = a.addScaledVector(dir, 0.5);
  const q = new THREE.Quaternion().setFromUnitVectors(_up, dir.divideScalar(len));
  b.push(new THREE.Matrix4().compose(mid, q, _one), () => b.cyl(r1, r0, len, color, undefined, radial));
}

/** Ponto local (ox, oy, oz) de um sub-objeto posicionado em (x, y, z) com yaw ry. */
function at(x: number, y: number, z: number, ry: number, ox: number, oy: number, oz: number): THREE.Vector3 {
  const c = Math.cos(ry);
  const s = Math.sin(ry);
  return new THREE.Vector3(x + ox * c + oz * s, y + oy, z - ox * s + oz * c);
}

/** Adiciona um objeto especial no referencial local do móvel (sem projetar sombra). */
function place<T extends THREE.Object3D>(ctx: FurnitureContext, obj: T, xf: Xf, receiveShadow = false): T {
  obj.position.set(xf.x ?? 0, xf.y ?? 0, xf.z ?? 0);
  obj.rotation.set(xf.rx ?? 0, xf.ry ?? 0, xf.rz ?? 0, 'YXZ');
  obj.scale.set(xf.sx ?? 1, xf.sy ?? 1, xf.sz ?? 1);
  obj.castShadow = false;
  obj.receiveShadow = receiveShadow;
  ctx.add(obj);
  return obj;
}

function glowBulb(ctx: FurnitureContext, radius: number, xf: Xf): void {
  place(ctx, new THREE.Mesh(new THREE.SphereGeometry(radius, 8, 6), ctx.mats.lampGlow), xf);
}

function glowDisk(ctx: FurnitureContext, radius: number, xf: Xf): void {
  place(ctx, new THREE.Mesh(new THREE.CircleGeometry(radius, 14), ctx.mats.lampGlow), { rx: -Math.PI / 2, ...xf });
}

// ─── materiais especiais (cacheados: nada de material novo por móvel) ────────

const screenMats = new WeakMap<THREE.Texture, THREE.MeshBasicMaterial>();
const printMats = new WeakMap<THREE.Texture, Map<string, THREE.MeshStandardMaterial>>();

/** Tela emissiva sem dono (TV, monitor da recepção): compartilhada por textura. */
function screenMaterial(tex: THREE.Texture): THREE.MeshBasicMaterial {
  let m = screenMats.get(tex);
  if (!m) {
    m = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
    screenMats.set(tex, m);
  }
  return m;
}

interface PrintOpts {
  roughness?: number;
  /** Intensidade emissiva do próprio mapa (placa levemente retroiluminada). */
  glow?: number;
  transparent?: boolean;
}

/** Impresso iluminado pela cena (placas, quadro, logo do tapete): compartilhado por textura + opções. */
function printMaterial(tex: THREE.Texture, o: PrintOpts = {}): THREE.MeshStandardMaterial {
  const transparent = o.transparent ?? false;
  const key = `${o.roughness ?? 0.7}|${o.glow ?? 0}|${transparent ? 1 : 0}`;
  let byOpts = printMats.get(tex);
  if (!byOpts) printMats.set(tex, (byOpts = new Map()));
  let m = byOpts.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ map: tex, roughness: o.roughness ?? 0.7, metalness: 0, transparent, depthWrite: !transparent });
    if (o.glow) {
      m.emissive.set('#ffffff');
      m.emissiveMap = tex;
      m.emissiveIntensity = o.glow;
    }
    if (transparent) {
      m.polygonOffset = true;
      m.polygonOffsetFactor = -1;
      m.polygonOffsetUnits = -1;
    }
    byOpts.set(key, m);
  }
  return m;
}

interface ExtraMats {
  water: THREE.MeshStandardMaterial;
  mirror: THREE.MeshStandardMaterial;
  ringLight: THREE.MeshBasicMaterial;
  /** Emissivo com cor por vértice (arte do fliperama, botões acesos). */
  glow: THREE.MeshBasicMaterial;
  /** LEDs dos racks em duas fases: o world pisca variando a cor (multiplica a do vértice). */
  ledA: THREE.MeshBasicMaterial;
  ledB: THREE.MeshBasicMaterial;
  /** Luz de gravação da câmera. */
  tally: THREE.MeshBasicMaterial;
  /** Anel do ring light: sempre aceso (o lampGlow fica apagado de dia). */
  studioLight: THREE.MeshBasicMaterial;
  /** Pintura preta brilhante (verniz) do helicóptero; cor por vértice (filete e Δ ouro). */
  heliPaint: THREE.MeshPhysicalMaterial;
  /** Vidro fumê do helicóptero: opaco e espelhado (sem ordenar transparência). */
  heliGlass: THREE.MeshStandardMaterial;
  /** Luzes de sinalização (heliponto, navegação, biruta): cor por vértice, fracas de dia e acesas à noite. */
  signal: THREE.MeshBasicMaterial;
}

/** Intensidade das luzes de sinalização de dia (1 = noite plena). */
const SIGNAL_DAY = 0.45;

const extraMats = new WeakMap<Materials, ExtraMats>();

function extras(mats: Materials): ExtraMats {
  let e = extraMats.get(mats);
  if (!e) {
    e = {
      water: new THREE.MeshStandardMaterial({
        color: '#8EC5E6',
        transparent: true,
        opacity: 0.55,
        roughness: 0.08,
        metalness: 0.05,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      mirror: new THREE.MeshStandardMaterial({ color: '#E4ECEA', roughness: 0.06, metalness: 0.85 }),
      ringLight: new THREE.MeshBasicMaterial({ color: '#4FB8FF', toneMapped: false, side: THREE.DoubleSide }),
      glow: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
      ledA: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
      ledB: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
      tally: new THREE.MeshBasicMaterial({ color: '#FF3B30', toneMapped: false }),
      studioLight: new THREE.MeshBasicMaterial({ color: '#FFF3DC', toneMapped: false }),
      heliPaint: new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.06 }),
      heliGlass: new THREE.MeshStandardMaterial({ color: '#0E1A1E', roughness: 0.05, metalness: 0.85 }),
      signal: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
    };
    e.signal.color.setScalar(SIGNAL_DAY);
    extraMats.set(mats, e);
  }
  return e;
}

/** Malha emissiva (cor por vértice) montada num GeoBuilder próprio, no referencial local do móvel. */
function glowMesh(ctx: FurnitureContext, mat: THREE.Material, name: string, draw: (g: GeoBuilder) => void): void {
  const g = new GeoBuilder();
  draw(g);
  const geo = g.build();
  if (!geo) return;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  place(ctx, mesh, {});
}

// ─── ganchos para o world (telão de status, LEDs dos racks) ──────────────────

/**
 * Nome da tela do telão de status. Cada nocWall cria a sua com MeshBasicMaterial
 * próprio (map inicial = tex.nocWall(null)); o world acha a malha por este nome e troca
 * o map por tex.nocWall(status). A textura é do TextureKit (o world não descarta).
 */
export const NOC_WALL_MESH = 'noc-wall';
/** LEDs dos racks (materiais compartilhados ledA/ledB; ver updateRackLeds). */
export const RACK_LED_MESH = 'rack-leds';

/** Luzes do heliponto, do helicóptero e da biruta (malha com o material `signal`). */
export const SIGNAL_MESH = 'signal-lights';

/** Acende as luzes de sinalização com a noite (0 = dia, 1 = noite); chamado pelo setNight do world. */
export function setSignalNight(mats: Materials, night: number): void {
  const n = Math.min(1, Math.max(0, Number.isFinite(night) ? night : 0));
  extras(mats).signal.color.setScalar(SIGNAL_DAY + (1 - SIGNAL_DAY) * n);
}

/** Pisca os LEDs dos racks (opcional, em WorldHandles.update; `time` em segundos). Custa só 2 cores. */
export function updateRackLeds(mats: Materials, time: number): void {
  const e = extras(mats);
  const a = Math.sin(time * 5.3) + 0.6 * Math.sin(time * 13.1 + 1.7);
  const b = Math.sin(time * 4.1 + 2.2) + 0.6 * Math.sin(time * 11.3);
  e.ledA.color.setScalar(a > -0.35 ? 1 : 0.35);
  e.ledB.color.setScalar(b > -0.2 ? 1 : 0.3);
}

// ─── shapes extrudadas ───────────────────────────────────────────────────────
// b.extrude mapeia o ponto (sx, sy) do shape para (x = sx, z = -sy).

function roundedRectShape(w: number, d: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  const x = w / 2;
  const y = d / 2;
  const k = Math.max(0.001, Math.min(r, x - 0.001, y - 0.001));
  s.moveTo(-x + k, -y);
  s.lineTo(x - k, -y);
  s.absarc(x - k, -y + k, k, -Math.PI / 2, 0, false);
  s.lineTo(x, y - k);
  s.absarc(x - k, y - k, k, 0, Math.PI / 2, false);
  s.lineTo(-x + k, y);
  s.absarc(-x + k, y - k, k, Math.PI / 2, Math.PI, false);
  s.lineTo(-x, -y + k);
  s.absarc(-x + k, -y + k, k, Math.PI, Math.PI * 1.5, false);
  return s;
}

/**
 * Faixa em arco abaulada para +Z: centro do círculo em (0, cz) no plano XZ,
 * raios externo/interno, abertura ±theta medida a partir de +Z.
 */
function arcBandShape(ro: number, ri: number, theta: number, cz: number): THREE.Shape {
  const s = new THREE.Shape();
  const cy = -cz;
  s.absarc(0, cy, ro, -Math.PI / 2 - theta, -Math.PI / 2 + theta, false);
  s.absarc(0, cy, ri, -Math.PI / 2 + theta, -Math.PI / 2 - theta, true);
  s.closePath();
  return s;
}

// ─── peças reutilizáveis ─────────────────────────────────────────────────────

/** Monitor apoiado em (x, baseY, z) com yaw ry; a tela olha para +Z local. */
function addMonitor(
  k: Kit,
  x: number,
  baseY: number,
  z: number,
  ry: number,
  agentId: string | undefined,
  accent: string,
  kind?: MonitorScreenKind,
): void {
  const { b, ctx } = k;
  const sw = 0.54;
  const sh = (sw * 9) / 16;
  const bez = 0.014;
  const cy = 0.12 + sh / 2 + bez;
  b.push({ x, y: baseY, z, ry }, () => {
    b.box(0.22, 0.014, 0.16, C.charcoal, { y: 0.007, z: -0.03 });
    b.box(0.045, cy - 0.01, 0.022, C.charcoal, { y: (cy - 0.01) / 2 + 0.01, z: -0.045 });
    rb(b, sw + bez * 2, sh + bez * 2, 0.022, 0.008, INK, { y: cy });
    b.box(sw * 0.6, sh * 0.62, 0.03, '#2A2E2A', { y: cy, z: -0.024 });
  });
  const base = ctx.tex.monitorScreen(kind ?? monitorKindFor(agentId ?? k.spec.id), accent);
  const geo: THREE.BufferGeometry = new THREE.PlaneGeometry(sw, sh);
  const p = at(x, baseY, z, ry, 0, cy, 0.0135);
  const xf: Xf = { x: p.x, y: p.y, z: p.z, ry };
  if (agentId) {
    // Material e offset próprios: o world liga/desliga e rola o conteúdo por colaborador.
    const mat = new THREE.MeshBasicMaterial({ map: base.clone(), toneMapped: false });
    const screen: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> = new THREE.Mesh(geo, mat);
    screen.name = `monitor:${agentId}`;
    place(ctx, screen, xf);
    ctx.registerMonitor(agentId, screen);
  } else {
    place(ctx, new THREE.Mesh(geo, screenMaterial(base)), xf);
  }
}

/** Tela plana em arco de raio R (côncava para +Z); u0..u1 = trecho do arco, centrado em 0. */
function curvedScreenGeo(u0: number, u1: number, h: number, R: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(u1 - u0, h, 12, 1);
  const pos = g.getAttribute('position');
  const mid = (u0 + u1) / 2;
  for (let i = 0; i < pos.count; i++) {
    const a = (pos.getX(i) + mid) / R;
    pos.setXYZ(i, R * Math.sin(a), pos.getY(i), R * (1 - Math.cos(a)));
  }
  g.computeVertexNormals();
  return g;
}

/**
 * Monitor ultrawide curvo (32:9) branco: moldura preta fina, traseira branca com
 * anel de luz, coluna branca e base em V preta. A tela vira duas metades com
 * conteúdos diferentes (duas janelas lado a lado), ambas ligadas ao dono.
 */
function addUltrawide(k: Kit, x: number, baseY: number, z: number, agentId: string | undefined, accent: string): void {
  const { b, ctx } = k;
  const sw = 1.0;
  const sh = sw * (9 / 32);
  const R = 1.0;
  const bez = 0.012;
  const cy = 0.16 + sh / 2 + bez;
  const theta = (sw / 2 + bez) / R;
  const white = '#F1F2F0';
  const band = (ri: number, ro: number, th: number, hh: number, color: string) => {
    b.push({ ry: Math.PI }, () => b.extrude(arcBandShape(ro, ri, th, -R), hh, color, { y: cy - hh / 2 }, { grad: 0.04 }));
  };
  b.push({ x, y: baseY, z }, () => {
    band(R, R + 0.008, theta, sh + bez * 2, INK);
    band(R + 0.008, R + 0.03, theta, sh + bez * 2 - 0.004, white);
    band(R + 0.03, R + 0.06, theta * 0.62, sh * 0.62, white);
    // Coluna + base em V.
    b.box(0.05, cy - 0.02, 0.026, white, { y: (cy - 0.02) / 2 + 0.012, z: -0.09 });
    b.cyl(0.075, 0.075, 0.03, white, { y: cy, z: -0.072, rx: Math.PI / 2 }, 20);
    for (const sx of [-1, 1]) {
      stick(b, [0, 0.008, -0.09], [sx * 0.24, 0.008, 0.06], 0.012, 0.012, INK);
    }
    b.box(0.07, 0.014, 0.05, INK, { y: 0.007, z: -0.09 });
  });
  // Anel de luz na traseira (material próprio: brilha à noite).
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.052, 0.068, 40), extras(ctx.mats).ringLight);
  place(ctx, ring, { x, y: baseY + cy, z: z - 0.088, ry: Math.PI });

  const kinds = MONITOR_KINDS;
  const first = hashString(agentId ?? k.spec.id) % kinds.length;
  const halves: [number, number][] = [
    [-sw / 2, -0.004],
    [0.004, sw / 2],
  ];
  halves.forEach(([u0, u1], i) => {
    const base = ctx.tex.monitorScreen(kinds[(first + i * 2) % kinds.length], accent);
    const xf: Xf = { x, y: baseY + cy, z: z + 0.003 };
    if (!agentId) {
      place(ctx, new THREE.Mesh(curvedScreenGeo(u0, u1, sh, R), screenMaterial(base)), xf);
      return;
    }
    const mat = new THREE.MeshBasicMaterial({ map: base.clone(), toneMapped: false });
    const screen: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> = new THREE.Mesh(curvedScreenGeo(u0, u1, sh, R), mat);
    screen.name = `monitor:${agentId}`;
    place(ctx, screen, xf);
    ctx.registerMonitor(agentId, screen);
  });
}

/** Mac mini prata (vista de cima: quadrado de cantos arredondados). */
function macMini(b: GeoBuilder, x: number, y: number, z: number, ry: number): void {
  b.push({ x, y, z, ry }, () => {
    b.cyl(0.07, 0.07, 0.006, '#2A2C2E', { y: 0.003 }, 20);
    rbOn(b, 0.17, 0.04, 0.17, 0.03, '#D5D8DA', { y: 0.005 }, 3);
    b.box(0.004, 0.004, 0.002, '#F2F7F4', { x: -0.065, y: 0.02, z: 0.085 }, { grad: 0 });
  });
}

/** Teclado prata com teclas pretas e teclado numérico + mouse preto baixo. */
function ceoKeyboardMouse(b: GeoBuilder, x: number, y: number, z: number, mouseX: number): void {
  b.push({ x, y, z }, () => {
    rb(b, 0.44, 0.012, 0.12, 0.012, '#C9CCCE', { y: 0.006, rx: 0.03 });
    b.box(0.295, 0.004, 0.098, '#1C1D1F', { x: -0.065, y: 0.0135 }, { grad: 0 });
    b.box(0.098, 0.004, 0.098, '#1C1D1F', { x: 0.155, y: 0.0135 }, { grad: 0 });
  });
  b.sphere(1, '#19191B', { x: mouseX, y: y + 0.002, z: z + 0.01, sx: 0.031, sy: 0.014, sz: 0.054 }, 14, 8);
}

function keyboardSet(b: GeoBuilder, x: number, y: number, z: number, dark: boolean): void {
  const body = dark ? '#2E322D' : '#ECEAE4';
  const keys = dark ? '#41463F' : '#D4D0C6';
  b.box(0.38, 0.016, 0.13, body, { x, y: y + 0.008, z });
  b.box(0.35, 0.004, 0.1, keys, { x, y: y + 0.017, z });
  b.box(0.055, 0.022, 0.085, body, { x: x + 0.29, y: y + 0.011, z: z + 0.01 });
}

function mug(b: GeoBuilder, x: number, y: number, z: number, color: string, s = 1): void {
  b.cyl(0.036 * s, 0.032 * s, 0.09 * s, color, { x, y: y + 0.045 * s, z }, 10);
  b.cyl(0.031 * s, 0.031 * s, 0.004, COFFEE, { x, y: y + 0.088 * s, z }, 10);
  b.torus(0.024 * s, 0.007 * s, color, { x: x + 0.038 * s, y: y + 0.048 * s, z }, Math.PI * 2, 4, 8);
}

/** Vasinho com folhagem (mesas, estantes, bancadas). */
function sprig(b: GeoBuilder, r: Rand, x: number, y: number, z: number, s: number, pot: string): void {
  b.cyl(0.055 * s, 0.042 * s, 0.1 * s, pot, { x, y: y + 0.05 * s, z }, 10);
  b.cyl(0.05 * s, 0.05 * s, 0.006, SOIL, { x, y: y + 0.098 * s, z }, 10);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + r() * 0.8;
    b.ico(0.05 * s * (0.8 + r() * 0.45), pick(LEAF, i + Math.floor(r() * 4)), {
      x: x + Math.cos(a) * 0.032 * s,
      y: y + (0.13 + r() * 0.06) * s,
      z: z + Math.sin(a) * 0.032 * s,
      ry: r() * 3,
    });
  }
}

function notebook(b: GeoBuilder, x: number, y: number, z: number, ry: number, cover: string): void {
  b.push({ x, y, z, ry }, () => {
    b.box(0.17, 0.014, 0.23, cover, { y: 0.007 });
    b.box(0.158, 0.012, 0.215, PORCELAIN, { x: 0.008, y: 0.008 });
    b.cyl(0.005, 0.005, 0.14, C.gold, { x: 0.115, y: 0.006, rx: Math.PI / 2 }, 6);
  });
}

function paperStack(b: GeoBuilder, r: Rand, x: number, y: number, z: number): void {
  for (let i = 0; i < 3; i++) {
    b.box(0.21, 0.006, 0.29, i === 1 ? '#EDEAE2' : PORCELAIN, { x: x + (r() - 0.5) * 0.02, y: y + 0.003 + i * 0.006, z, ry: (r() - 0.5) * 0.3 });
  }
}

function deskLamp(k: Kit, x: number, y: number, z: number): void {
  const { b, ctx } = k;
  b.cyl(0.055, 0.065, 0.02, C.charcoal, { x, y: y + 0.01, z }, 10);
  stick(b, [x, y + 0.02, z], [x, y + 0.3, z - 0.06], 0.008, 0.008, C.gold);
  stick(b, [x, y + 0.3, z - 0.06], [x, y + 0.34, z + 0.12], 0.007, 0.007, C.gold);
  b.cyl(0.028, 0.06, 0.08, C.gold, { x, y: y + 0.31, z: z + 0.14, rx: -0.35 }, 10);
  glowBulb(ctx, 0.024, { x, y: y + 0.275, z: z + 0.155 });
  ctx.registerLamp(new THREE.Vector3(x, y + 0.3, z + 0.14), 0.8);
}

/** Abajur de mesa (base e haste ouro, cúpula com boca acesa vista de cima). */
function tableLamp(k: Kit, x: number, y: number, z: number, shadeColor: string = C.creme): void {
  const { b, ctx } = k;
  b.cyl(0.06, 0.07, 0.02, C.gold, { x, y: y + 0.01, z }, 12);
  b.cyl(0.01, 0.01, 0.3, C.gold, { x, y: y + 0.17, z }, 6);
  b.cyl(0.08, 0.11, 0.13, shadeColor, { x, y: y + 0.365, z }, 14);
  glowDisk(ctx, 0.072, { x, y: y + 0.432, z });
  ctx.registerLamp(new THREE.Vector3(x, y + 0.36, z), 1.0);
}

function potWithRim(b: GeoBuilder, radius: number, height: number, color: string, x = 0, y = 0, z = 0): void {
  b.cyl(radius, radius * 0.78, height, color, { x, y: y + height / 2, z }, 14);
  b.cyl(radius * 1.04, radius * 1.04, 0.03, shade(color, -0.06), { x, y: y + height - 0.015, z }, 14);
  b.cyl(radius * 0.94, radius * 0.94, 0.01, SOIL, { x, y: y + height - 0.012, z }, 12);
}

/** Folha achatada presa no ponto (x, y, z), apontando para o yaw dado e caindo `droop` rad. */
function leaf(b: GeoBuilder, x: number, y: number, z: number, yaw: number, droop: number, len: number, wid: number, color: string, seg: [number, number] = [8, 4]): void {
  b.push({ x, y, z, ry: yaw }, () => {
    b.push({ rx: droop }, () => b.sphere(0.5, color, { z: len / 2, sx: wid, sy: 0.035, sz: len }, seg[0], seg[1]));
  });
}

/** Folha arqueada em dois segmentos (palmeiras). */
function frond(b: GeoBuilder, x: number, y: number, z: number, yaw: number, d1: number, d2: number, len: number, wid: number, c1: string, c2: string): void {
  const l1 = len * 0.55;
  const l2 = len * 0.5;
  b.push({ x, y, z, ry: yaw }, () => {
    b.push({ rx: d1 }, () => {
      b.sphere(0.5, c1, { z: l1 / 2, sx: wid, sy: 0.03, sz: l1 }, 6, 3);
      b.push({ z: l1 * 0.9, rx: d2 }, () => b.sphere(0.5, c2, { z: l2 / 2, sx: wid * 0.8, sy: 0.03, sz: l2 }, 6, 3));
    });
  });
}

function upholstery(k: Kit): Upholstery {
  return pick(UPHOLSTERY, k.v);
}

/** Almofadas decorativas: setor/sage e oliva, como nas referências. */
function pillowColors(k: Kit): [string, string, string] {
  return [k.tinted ? k.accent : C.sage, OLIVE, mix(MUSTARD, C.sand, 0.25)];
}

function pillow(b: GeoBuilder, x: number, y: number, z: number, color: string, ry: number, s = 1): void {
  rb(b, 0.36 * s, 0.34 * s, 0.11 * s, 0.055 * s, color, { x, y, z, rx: -0.3, ry, rz: ry * 0.3 });
}

function stubLegs(b: GeoBuilder, w: number, d: number, inset: number, height: number, color: string, z0 = 0): void {
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) b.cyl(0.022, 0.015, height, color, { x: sx * (w / 2 - inset), y: height / 2, z: z0 + sz * (d / 2 - inset) }, 8);
  }
}

// ─── estações de trabalho ────────────────────────────────────────────────────

function desk(k: Kit): void {
  const { b, w, d, h, r, spec } = k;
  const top = 0.04;
  const legH = h - top;
  rb(b, w, top, d, 0.014, C.oakLight, { y: h - top / 2 });
  b.box(w - 0.03, 0.014, d - 0.03, C.oak, { y: legH - 0.007 });

  // Estrutura em trenó, grafite fino.
  const lx = w / 2 - 0.07;
  const lz = d / 2 - 0.06;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) b.boxOn(0.034, legH - 0.014, 0.034, C.charcoal, { x: sx * lx, z: sz * lz });
    b.boxOn(0.04, 0.022, d - 0.08, C.charcoal, { x: sx * lx });
    b.box(0.03, 0.035, d - 0.12, C.charcoal, { x: sx * lx, y: legH - 0.032 });
  }
  b.box(w - 0.18, 0.035, 0.03, C.charcoal, { y: legH - 0.032, z: -lz });

  // Painel frontal (lado oposto a quem senta) e divisória baixa na cor do setor.
  b.box(w - 0.2, 0.3, 0.018, mix(k.accent, C.linen, 0.6), { y: legH - 0.2, z: -lz + 0.03 });
  rb(b, w - 0.06, 0.26, 0.03, 0.012, mix(k.accent, C.linen, 0.45), { y: h + 0.13, z: -d / 2 + 0.018 });
  b.box(w - 0.07, 0.016, 0.034, k.accent, { y: h + 0.255, z: -d / 2 + 0.018 });

  // Feltro, teclado e mouse (frente = quem senta).
  const zk = d / 2 - 0.19;
  b.box(0.8, 0.004, 0.32, mix(mix(k.accent, C.charcoal, 0.5), C.linen, 0.18), { y: h + 0.002, z: zk + 0.01 });
  keyboardSet(b, -0.04, h + 0.004, zk, r() < 0.4);

  addMonitor(k, 0, h, -d / 2 + 0.17, 0, spec.agentId, k.accent);

  // Itens pessoais variando por colaborador.
  const left = r();
  const right = r();
  if (left < 0.45) mug(b, -0.47, h, 0.04, pick(MUG_COLORS, k.v + Math.floor(r() * 6)));
  else if (left < 0.8) sprig(b, r, -0.47, h, -0.13, 1, pick(POTS, k.v));
  else paperStack(b, r, -0.42, h, 0.02);
  if (right < 0.22) deskLamp(k, 0.47, h, -0.18);
  else if (right < 0.6) notebook(b, 0.45, h, 0.06, -0.25 + r() * 0.5, pick(BOOK_COLORS, k.v + 3));
  else if (right < 0.8) b.box(0.07, 0.008, 0.145, C.charcoal, { x: 0.42, y: h + 0.004, z: 0.08, ry: 0.4 });
  if (left >= 0.45 && r() < 0.35) mug(b, 0.36, h, -0.12, pick(MUG_COLORS, k.v + 1));
}

function deskChair(k: Kit): void {
  const { b } = k;
  const seatY = FURNITURE_SIZES.deskChair.seat ?? SEAT_Y;
  const fabric = k.accent;
  for (let i = 0; i < 5; i++) {
    b.push({ ry: (i / 5) * Math.PI * 2 + 0.31 }, () => {
      b.box(0.036, 0.03, 0.24, C.charcoal, { y: 0.058, z: 0.12 });
      b.cyl(0.022, 0.022, 0.028, INK, { y: 0.022, z: 0.235, rz: Math.PI / 2 }, 8);
    });
  }
  b.cyl(0.045, 0.05, 0.04, C.charcoal, { y: 0.066 }, 10);
  b.cyl(0.02, 0.02, seatY - 0.15, C.steel, { y: 0.08 + (seatY - 0.15) / 2 }, 8);
  b.box(0.2, 0.03, 0.2, C.charcoal, { y: seatY - 0.08 });
  rb(b, 0.46, 0.07, 0.44, 0.034, fabric, { y: seatY - 0.035, z: 0.01 });
  // Lâmina em L que liga o assento ao encosto.
  b.box(0.05, 0.022, 0.2, C.charcoal, { y: seatY - 0.08, z: -0.13 });
  b.box(0.05, 0.26, 0.022, C.charcoal, { y: seatY + 0.04, z: -0.235, rx: -0.06 });
  rb(b, 0.42, 0.38, 0.07, 0.034, fabric, { y: seatY + 0.3, z: -0.215, rx: -0.1 });
  rb(b, 0.38, 0.33, 0.02, 0.01, shade(fabric, -0.3), { y: seatY + 0.3, z: -0.256, rx: -0.1 });
}

/** Cadeira executiva de couro: cor do spec (suítes: preta ou marrom); sem cor, pela variante. */
function execChair(k: Kit): void {
  const { b } = k;
  const seatY = FURNITURE_SIZES.execChair.seat ?? SEAT_Y;
  const leather = k.tinted ? k.accent : k.v % 2 === 0 ? '#34372F' : C.walnut;
  const seam = shade(leather, -0.28);
  for (let i = 0; i < 5; i++) {
    b.push({ ry: (i / 5) * Math.PI * 2 + 0.31 }, () => {
      b.box(0.04, 0.032, 0.28, '#9EA29F', { y: 0.06, z: 0.14 });
      b.cyl(0.024, 0.024, 0.03, INK, { y: 0.024, z: 0.275, rz: Math.PI / 2 }, 8);
    });
  }
  b.cyl(0.05, 0.055, 0.045, '#9EA29F', { y: 0.068 }, 10);
  b.cyl(0.024, 0.024, seatY - 0.16, C.steel, { y: 0.09 + (seatY - 0.16) / 2 }, 8);
  b.box(0.24, 0.03, 0.24, C.charcoal, { y: seatY - 0.09 });
  rb(b, 0.54, 0.09, 0.5, 0.04, leather, { y: seatY - 0.045, z: 0.02 });
  // Encosto alto com costuras horizontais.
  b.box(0.06, 0.3, 0.03, C.charcoal, { y: seatY + 0.04, z: -0.26, rx: -0.08 });
  rb(b, 0.52, 0.66, 0.09, 0.045, leather, { y: seatY + 0.39, z: -0.25, rx: -0.12 });
  for (let i = 0; i < 3; i++) {
    const yy = seatY + 0.24 + i * 0.16;
    b.box(0.44, 0.012, 0.01, seam, { y: yy, z: -0.204 + (yy - seatY - 0.39) * 0.12, rx: -0.12 });
  }
  // Braços.
  for (const sx of [-1, 1]) {
    b.box(0.03, 0.16, 0.03, C.charcoal, { x: sx * 0.27, y: seatY + 0.04, z: -0.02 });
    rb(b, 0.07, 0.04, 0.34, 0.018, leather, { x: sx * 0.28, y: seatY + 0.14, z: 0.0 });
  }
}

function seatChair(k: Kit, wood: string, seat: string, slatted: boolean): void {
  const { b } = k;
  const seatY = FURNITURE_SIZES.meetingChair.seat ?? SEAT_Y;
  const legH = seatY - 0.05;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      b.cyl(0.017, 0.013, legH, wood, { x: sx * 0.185, y: legH / 2, z: sz * 0.175 }, 8);
    }
    // Montantes traseiros sobem até o encosto.
    stick(b, [sx * 0.185, legH, -0.175], [sx * 0.18, 0.8, -0.22], 0.016, 0.013, wood);
  }
  b.box(0.36, 0.03, 0.03, wood, { y: legH - 0.02, z: 0.175 });
  b.box(0.36, 0.03, 0.03, wood, { y: legH - 0.02, z: -0.175 });
  rb(b, 0.44, 0.055, 0.42, 0.022, seat, { y: seatY - 0.0275, z: 0.01 });
  if (slatted) {
    b.box(0.38, 0.06, 0.025, wood, { y: 0.77, z: -0.217, rx: -0.12 });
    for (const x of [-0.1, 0, 0.1]) b.box(0.025, 0.3, 0.018, wood, { x, y: 0.58, z: -0.195, rx: -0.12 });
  } else {
    rb(b, 0.42, 0.19, 0.035, 0.015, wood, { y: 0.68, z: -0.208, rx: -0.12 });
  }
}

function meetingChair(k: Kit): void {
  const seat = k.tinted ? mix(k.accent, C.linen, 0.35) : k.v % 2 === 0 ? C.creme : mix(C.sage, C.linen, 0.3);
  seatChair(k, C.oak, seat, false);
}

function diningChair(k: Kit): void {
  const seat = k.tinted ? mix(k.accent, C.linen, 0.45) : pick([C.linen, mix(C.sage, C.linen, 0.35), C.sand], k.v);
  seatChair(k, C.walnut, seat, true);
}

function barStool(k: Kit): void {
  const { b } = k;
  const seatY = FURNITURE_SIZES.barStool.seat ?? 0.62;
  const metal = k.v % 2 === 0 ? C.charcoal : C.gold;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) stick(b, [sx * 0.15, 0, sz * 0.15], [sx * 0.095, seatY - 0.04, sz * 0.095], 0.013, 0.011, metal);
  }
  b.torus(0.125, 0.009, metal, { y: 0.24, rx: Math.PI / 2 }, Math.PI * 2, 4, 16);
  b.cyl(0.13, 0.12, 0.03, C.walnut, { y: seatY - 0.045 }, 12);
  const top = k.tinted ? mix(k.accent, C.linen, 0.3) : pick([C.walnut, C.linen, OLIVE], k.v);
  b.cyl(0.165, 0.16, 0.05, top, { y: seatY - 0.02 }, 14);
}

function ceoDesk(k: Kit): void {
  const { b, w, d, h, r, spec } = k;
  const top = 0.05;
  const legH = h - top;
  rb(b, w, top, d, 0.016, C.walnut, { y: h - top / 2 });
  // Filete ouro em volta do tampo.
  for (const sz of [-1, 1]) b.box(w - 0.03, 0.008, 0.006, C.gold, { y: h - top / 2, z: sz * (d / 2 + 0.002) });
  for (const sx of [-1, 1]) b.box(0.006, 0.008, d - 0.03, C.gold, { x: sx * (w / 2 + 0.002), y: h - top / 2 });

  for (const sx of [-1, 1]) rbOn(b, 0.06, legH, d - 0.08, 0.012, C.walnutDark, { x: sx * (w / 2 - 0.06) });
  // Painel do lado das visitas (-Z) com filete ouro.
  b.boxOn(w - 0.2, legH - 0.16, 0.025, C.walnutDark, { y: 0.16, z: -d / 2 + 0.07 });
  b.box(w - 0.2, 0.012, 0.03, C.gold, { y: 0.16 + (legH - 0.16) * 0.62, z: -d / 2 + 0.07 });
  // Gaveteiro com frentes voltadas para quem senta (+Z).
  const px = w / 2 - 0.36;
  const pd = d - 0.2;
  const pFront = 0.02 + pd / 2;
  rbOn(b, 0.46, legH - 0.04, pd, 0.012, C.walnut, { x: px, z: 0.02 });
  for (let i = 0; i < 3; i++) {
    const gy = 0.1 + i * 0.165;
    if (i > 0) b.box(0.44, 0.006, 0.004, C.walnutDark, { x: px, y: gy, z: pFront + 0.001 });
    b.box(0.12, 0.012, 0.016, C.gold, { x: px, y: gy + 0.1, z: pFront + 0.008 });
  }

  if (spec.agentId === CEO_ID || spec.variant === EXEC_SETUP_VARIANT) {
    // Setup da Diretoria (CEO e suíte do supervisor): ultrawide curvo, Mac mini, teclado prata/preto
    // e mouse preto. A tela é do dono da mesa (liga/desliga com ele).
    b.box(0.92, 0.004, 0.4, '#22352A', { x: 0.04, y: h + 0.002, z: d / 2 - 0.25 });
    ceoKeyboardMouse(b, -0.1, h + 0.004, d / 2 - 0.235, 0.26);
    addUltrawide(k, 0, h, -d / 2 + 0.22, spec.agentId, safeHex(spec.color, C.sage));
    macMini(b, w / 2 - 0.25, h, -0.07, 0.12);
    tableLamp(k, -w / 2 + 0.2, h, -d / 2 + 0.2);
    sprig(b, r, -w / 2 + 0.17, h, d / 2 - 0.2, 1.05, pick(POTS, k.v + 1));
    b.push({ x: w / 2 - 0.12, y: h, z: -d / 2 + 0.17, ry: -0.35 }, () => {
      b.box(0.13, 0.16, 0.014, C.gold, { y: 0.08, rx: -0.15 });
      b.box(0.1, 0.125, 0.004, C.sageMist, { y: 0.08, z: 0.008, rx: -0.15 });
    });
    mug(b, w / 2 - 0.27, h, d / 2 - 0.2, C.sage);
    return;
  }
  // Tampo: couro, teclado, monitor, luminária, porta-retrato e planta.
  b.box(0.66, 0.004, 0.42, '#3A2B22', { y: h + 0.002, z: d / 2 - 0.26 });
  keyboardSet(b, -0.08, h + 0.004, d / 2 - 0.24, true);
  addMonitor(k, -0.05, h, -d / 2 + 0.2, 0, spec.agentId, safeHex(spec.color, C.gold));
  tableLamp(k, -w / 2 + 0.2, h, -d / 2 + 0.2);
  sprig(b, r, -w / 2 + 0.45, h, -d / 2 + 0.15, 1.1, pick(POTS, k.v + 1));
  const fx = w / 2 - 0.22;
  const fz = -d / 2 + 0.2;
  b.push({ x: fx, y: h, z: fz, ry: -0.35 }, () => {
    b.box(0.13, 0.16, 0.014, C.gold, { y: 0.08, rx: -0.15 });
    b.box(0.1, 0.125, 0.004, pick([C.sageMist, C.sand, '#9FB8C8'], k.v), { y: 0.08, z: 0.008, rx: -0.15 });
  });
  notebook(b, w / 2 - 0.3, h, 0.12, 0.15, C.walnutDark);
  mug(b, 0.42, h, -0.05, PORCELAIN);
}

function meetingTable(k: Kit): void {
  const { b, w, d, h, r } = k;
  const rad = Math.min(0.45, d / 2 - 0.01);
  b.extrude(roundedRectShape(w, d, rad), 0.05, C.walnut, { y: h - 0.05 }, { grad: 0 });
  b.extrude(roundedRectShape(w - 0.06, d - 0.06, rad - 0.03), 0.03, C.walnutDark, { y: h - 0.08 }, { grad: 0 });
  // Base dupla.
  for (const sx of [-1, 1]) {
    const x = sx * w * 0.3;
    rbOn(b, 0.12, h - 0.1, d * 0.42, 0.02, C.charcoal, { x, y: 0.02 });
    rbOn(b, 0.2, 0.03, d * 0.62, 0.012, C.charcoal, { x });
    b.box(0.16, 0.02, d * 0.55, C.charcoal, { x, y: h - 0.09 });
  }
  b.box(w * 0.6, 0.05, 0.05, C.charcoal, { y: h - 0.12 });

  // Centro: viva-voz, plantinha e alguns cadernos/notebooks pela mesa.
  b.cyl(0.09, 0.1, 0.03, C.charcoal, { y: h + 0.015 }, 12);
  b.cyl(0.03, 0.03, 0.004, C.sageBright, { y: h + 0.031 }, 10);
  sprig(b, r, w * 0.18, h, 0, 1.1, pick(POTS, k.v));
  const seats = Math.max(2, Math.floor(w / 0.75));
  for (let i = 0; i < seats; i++) {
    for (const sz of [-1, 1]) {
      const roll = r();
      if (roll > 0.42) continue;
      const x = -w / 2 + (i + 0.5) * (w / seats) + (r() - 0.5) * 0.1;
      const z = sz * (d / 2 - 0.2);
      if (roll < 0.16) {
        b.box(0.32, 0.016, 0.22, '#B9BDB9', { x, y: h + 0.008, z, ry: (r() - 0.5) * 0.3 });
      } else notebook(b, x, h, z, (r() - 0.5) * 0.5, pick(BOOK_COLORS, i + (sz > 0 ? 3 : 0)));
    }
  }
}

function diningTable(k: Kit): void {
  const { b, w, d, h, r } = k;
  rb(b, w, 0.045, d, 0.016, C.oakLight, { y: h - 0.0225 });
  b.box(w - 0.12, 0.06, d - 0.12, C.oak, { y: h - 0.075 });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) b.cyl(0.03, 0.022, h - 0.045, C.walnut, { x: sx * (w / 2 - 0.09), y: (h - 0.045) / 2, z: sz * (d / 2 - 0.09) }, 8);
  }
  b.cyl(0.06, 0.05, 0.16, pick([C.creme, C.sage, TERRACOTTA], k.v), { y: h + 0.08 }, 10);
  b.ico(0.08, C.foliageLight, { y: h + 0.2 });
  b.ico(0.06, C.foliage, { x: 0.05, y: h + 0.24, z: 0.02 });
  if (r() < 0.6) mug(b, w * 0.25, h, d * 0.2, pick(MUG_COLORS, k.v));
}

function standaloneMonitor(k: Kit): void {
  const baseY = k.spec.size?.h ?? DESK_H;
  addMonitor(k, 0, baseY, 0, 0, k.spec.agentId, k.accent);
}

// ─── paredes: TV, quadro, logo, placa ────────────────────────────────────────

/**
 * TV de parede na medida do spec (`size`, senão FURNITURE_SIZES). A tela usa a proporção do
 * painel (até 16:9 de altura); mais larga que 16:9, pede a textura na mesma proporção (o
 * desenho se espalha em vez de esticar a marca). Telão (isVideoWall): dois montantes e um trilho
 * até o piso, rentes à parede, para ficar de pé quando a parede está no corte.
 */
function tvScreen(k: Kit): void {
  const { b, w, d, h, ctx } = k;
  const mount = tvMount(h);
  const back = -d / 2;
  const cy = mount + h / 2;
  if (isVideoWall(k.spec)) {
    for (const sx of [-1, 1]) b.box(0.08, mount + h * 0.5, 0.05, C.charcoal, { x: sx * (w / 2 - 0.45), y: (mount + h * 0.5) / 2, z: back + 0.025 });
    b.box(w - 0.7, 0.05, 0.06, C.charcoal, { y: 0.025, z: back + 0.03 });
  }
  b.box(w * 0.3, h * 0.4, 0.03, C.charcoal, { y: cy, z: back + 0.015 });
  rb(b, w, h, 0.035, 0.01, '#111311', { y: cy, z: back + 0.0475 });
  const sw = w - 0.04;
  const sh = Math.min(h - 0.04, (sw * 9) / 16);
  const aspect = sw / sh;
  const title = k.spec.label ?? 'Reunião geral';
  const tex = aspect > 16 / 9 + 0.01 ? ctx.tex.tvScreen(title, aspect) : ctx.tex.tvScreen(title);
  place(ctx, new THREE.Mesh(new THREE.PlaneGeometry(sw, sh), screenMaterial(tex)), { y: cy, z: back + 0.068 });
  // Barra de som sob a tela comum; o telão vai quase até o piso e dispensa.
  if (mount >= 0.5) rb(b, w * 0.45, 0.06, 0.075, 0.02, '#1E211E', { y: mount - 0.08, z: back + 0.0375 });
}

function whiteboard(k: Kit): void {
  const { b, w, d, h, ctx } = k;
  const mount = FURNITURE_SIZES.whiteboard.mount ?? 0.8;
  const back = -d / 2;
  const fw = w;
  const fh = Math.min(h, (fw * 9) / 16);
  const cy = mount + 0.05 + fh / 2;
  rb(b, fw, fh, 0.025, 0.006, '#C9CCC8', { y: cy, z: back + 0.0125 });
  const trayY = cy - fh / 2 - 0.012;
  b.box(fw * 0.55, 0.02, 0.06, '#B5B9B5', { y: trayY, z: back + 0.03 });
  ['#24324F', '#2E6B4A', '#B4483A'].forEach((c, i) => {
    b.cyl(0.009, 0.009, 0.12, c, { x: -0.16 + i * 0.1, y: trayY + 0.019, z: back + 0.035, rz: Math.PI / 2 }, 6);
  });
  b.box(0.1, 0.025, 0.04, C.charcoal, { x: 0.2, y: trayY + 0.022, z: back + 0.035 });
  const tex = ctx.tex.whiteboard(hashString(k.spec.id));
  place(ctx, new THREE.Mesh(new THREE.PlaneGeometry(fw - 0.004, fh - 0.004), printMaterial(tex, { roughness: 0.35 })), { y: cy, z: back + 0.0275 }, true);
}

function logoWall(k: Kit): void {
  const { b, w, d, h, ctx } = k;
  const back = -d / 2;
  const panelD = 0.06;
  const front = back + panelD;
  b.boxOn(w, h, panelD, C.forest, { z: back + panelD / 2 }, { grad: 0.04 });
  // Ripas verticais sutis.
  const pitch = 0.09;
  const n = Math.floor((w - 0.06) / pitch);
  for (let i = 0; i < n; i++) {
    const x = -((n - 1) * pitch) / 2 + i * pitch;
    b.boxOn(0.034, h - 0.08, 0.02, shade(C.forest, i % 2 ? 0.05 : 0.085), { x, y: 0.04, z: front + 0.01 }, { grad: 0.05 });
  }
  b.boxOn(w, 0.06, panelD + 0.04, C.charcoal, { z: back + (panelD + 0.04) / 2 });

  // Placa com a logo + moldura ouro fina.
  const signW = Math.min(2.0, w * 0.62);
  const signH = signW / 2;
  const sy = Math.min(h - signH / 2 - 0.32, 1.38);
  const sz = front + 0.035;
  b.box(signW + 0.05, signH + 0.05, 0.03, '#0D150D', { y: sy, z: sz });
  const fz = sz + 0.017;
  for (const s of [-1, 1]) {
    b.box(signW + 0.05, 0.012, 0.012, C.gold, { y: sy + s * (signH / 2 + 0.019), z: fz });
    b.box(0.012, signH + 0.05, 0.012, C.gold, { x: s * (signW / 2 + 0.019), y: sy, z: fz });
  }
  const tex = ctx.tex.logoSign(ctx.companyName, true);
  place(ctx, new THREE.Mesh(new THREE.PlaneGeometry(signW, signH), printMaterial(tex, { roughness: 0.55, glow: 0.22 })), { y: sy, z: sz + 0.0165 }, true);

  // Dois spots no topo, inclinados para a placa.
  for (const s of [-1, 1]) {
    const lx = s * signW * 0.32;
    b.box(0.03, 0.03, 0.26, C.charcoal, { x: lx, y: h - 0.06, z: front + 0.13 });
    b.cyl(0.035, 0.045, 0.1, C.gold, { x: lx, y: h - 0.095, z: front + 0.27, rx: 0.6 }, 10);
    glowBulb(ctx, 0.028, { x: lx, y: h - 0.13, z: front + 0.25 });
    ctx.registerLamp(new THREE.Vector3(lx, h - 0.12, front + 0.27), 0.9);
  }
}

function nameplate(k: Kit): void {
  const { b, w, d, h, ctx, spec } = k;
  const mount = FURNITURE_SIZES.nameplate.mount ?? 1.45;
  const [main = '', ...rest] = (spec.label ?? '').split(' · ');
  const sub = rest.join(' · ').trim() || undefined;
  const cy = mount + h / 2;
  const back = -d / 2;
  b.box(w * 0.5, h * 0.5, 0.006, C.charcoal, { y: cy, z: back + 0.003 });
  rb(b, w, h, 0.016, 0.004, '#2A2D28', { y: cy, z: back + 0.014 });
  const tex = ctx.tex.nameplate(main.trim() || 'Sala', sub, k.accent);
  place(ctx, new THREE.Mesh(new THREE.PlaneGeometry(w - 0.006, h - 0.006), printMaterial(tex, { roughness: 0.6, glow: 0.12 })), { y: cy, z: back + 0.0245 }, true);
}

// ─── estofados e lounge ──────────────────────────────────────────────────────

function sofa(k: Kit): void {
  const { b, w, d, h } = k;
  const seat = FURNITURE_SIZES.sofa.seat ?? 0.34;
  const { frame, cushion } = upholstery(k);
  const legY = 0.07;
  const arm = 0.17;
  stubLegs(b, w, d, 0.08, legY, C.walnut);
  rb(b, w, 0.17, d, 0.04, frame, { y: legY + 0.085 });
  for (const sx of [-1, 1]) rb(b, arm, 0.51, d, 0.06, frame, { x: sx * (w / 2 - arm / 2), y: legY + 0.255 });
  rb(b, w - 0.02, h - legY, 0.2, 0.07, frame, { y: legY + (h - legY) / 2, z: -d / 2 + 0.1 });

  const iw = w - arm * 2;
  const n = w >= 1.7 ? 3 : 2;
  const cw = iw / n;
  const cd = d - 0.22;
  for (let i = 0; i < n; i++) {
    const cx = -iw / 2 + cw * (i + 0.5);
    rb(b, cw - 0.012, 0.13, cd, 0.05, cushion, { x: cx, y: seat - 0.065, z: d / 2 - cd / 2 - 0.005 });
    rb(b, cw - 0.02, 0.36, 0.15, 0.06, cushion, { x: cx, y: seat + 0.17, z: -d / 2 + 0.27, rx: -0.16 });
  }
  const [p0, p1, p2] = pillowColors(k);
  pillow(b, -iw / 2 + 0.2, seat + 0.19, -d / 2 + 0.37, p0, 0.22);
  pillow(b, iw / 2 - 0.2, seat + 0.19, -d / 2 + 0.37, p1, -0.22);
  if (k.v % 3 === 1) pillow(b, iw / 2 - 0.42, seat + 0.17, -d / 2 + 0.38, p2, -0.1, 0.85);
}

function sofaL(k: Kit): void {
  const { b, w, d, h } = k;
  const seat = FURNITURE_SIZES.sofaL.seat ?? 0.34;
  const { frame, cushion } = upholstery(k);
  const legY = 0.07;
  const arm = 0.17;
  const mainD = Math.min(0.9, d * 0.55);
  const chaiseW = Math.min(0.9, w * 0.4);
  const zMain = -d / 2 + mainD / 2;
  const chaiseX = w / 2 - chaiseW / 2;
  const chaiseD = d - mainD;
  const zChaise = -d / 2 + mainD + chaiseD / 2;

  stubLegs(b, w, mainD, 0.08, legY, C.walnut, zMain);
  for (const sx of [-1, 1]) b.cyl(0.022, 0.015, legY, C.walnut, { x: chaiseX + sx * (chaiseW / 2 - 0.08), y: legY / 2, z: d / 2 - 0.08 }, 8);
  rb(b, w, 0.17, mainD, 0.04, frame, { y: legY + 0.085, z: zMain });
  rb(b, chaiseW, 0.17, chaiseD + 0.04, 0.04, frame, { x: chaiseX, y: legY + 0.085, z: zChaise - 0.02 });
  rb(b, w - 0.02, h - legY, 0.2, 0.07, frame, { y: legY + (h - legY) / 2, z: -d / 2 + 0.1 });
  rb(b, arm, 0.51, mainD, 0.06, frame, { x: -w / 2 + arm / 2, y: legY + 0.255, z: zMain });
  rb(b, 0.12, 0.42, d - 0.2, 0.05, frame, { x: w / 2 - 0.06, y: legY + 0.21, z: 0.1 });

  // Assento principal (2 almofadas) + chaise (almofada longa).
  const mx0 = -w / 2 + arm;
  const mx1 = w / 2 - chaiseW;
  const mcw = (mx1 - mx0) / 2;
  const cd = mainD - 0.22;
  for (let i = 0; i < 2; i++) {
    const cx = mx0 + mcw * (i + 0.5);
    rb(b, mcw - 0.012, 0.13, cd, 0.05, cushion, { x: cx, y: seat - 0.065, z: -d / 2 + 0.2 + cd / 2 + 0.01 });
    rb(b, mcw - 0.02, 0.36, 0.15, 0.06, cushion, { x: cx, y: seat + 0.17, z: -d / 2 + 0.27, rx: -0.16 });
  }
  const chW = chaiseW - 0.13;
  const chX = w / 2 - 0.12 - chW / 2;
  rb(b, chW, 0.13, d - 0.22, 0.05, cushion, { x: chX, y: seat - 0.065, z: -d / 2 + 0.2 + (d - 0.22) / 2 + 0.01 });
  rb(b, chW - 0.02, 0.36, 0.15, 0.06, cushion, { x: chX, y: seat + 0.17, z: -d / 2 + 0.27, rx: -0.16 });
  const [p0, p1, p2] = pillowColors(k);
  pillow(b, mx0 + 0.2, seat + 0.19, -d / 2 + 0.37, p0, 0.22);
  pillow(b, chX + chW / 2 - 0.2, seat + 0.19, -d / 2 + 0.37, p1, -0.25);
  pillow(b, mx1 - 0.24, seat + 0.17, -d / 2 + 0.38, p2, -0.08, 0.85);
}

function armchair(k: Kit): void {
  const { b, w, d, h, r } = k;
  const seat = FURNITURE_SIZES.armchair.seat ?? 0.34;
  const frame = k.tinted
    ? mix(k.accent, C.linen, 0.45)
    : pick([C.linen, mix(C.sage, C.linen, 0.35), mix(OLIVE, C.linen, 0.4), '#B98A63'], k.v);
  const cushion = shade(frame, 0.12);
  const legY = 0.1;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) stick(b, [sx * (w / 2 - 0.05), 0, sz * (d / 2 - 0.05)], [sx * (w / 2 - 0.1), legY + 0.02, sz * (d / 2 - 0.1)], 0.014, 0.02, C.walnut);
  }
  rb(b, w - 0.04, 0.12, d - 0.04, 0.04, frame, { y: legY + 0.06 });
  for (const sx of [-1, 1]) rb(b, 0.13, 0.46, d - 0.08, 0.05, frame, { x: sx * (w / 2 - 0.085), y: legY + 0.23, z: 0.01 });
  rb(b, w - 0.04, h - legY, 0.16, 0.06, frame, { y: legY + (h - legY) / 2, z: -d / 2 + 0.08, rx: -0.06 });
  rb(b, w - 0.3, 0.12, d - 0.22, 0.05, cushion, { y: seat - 0.06, z: 0.06 });
  rb(b, w - 0.32, 0.32, 0.12, 0.05, cushion, { y: seat + 0.16, z: -d / 2 + 0.21, rx: -0.15 });
  if (r() < 0.55) pillow(b, 0.08, seat + 0.16, -d / 2 + 0.31, k.tinted ? shade(k.accent, -0.1) : OLIVE, -0.2, 0.75);
}

function beanbag(k: Kit): void {
  const { b } = k;
  const col = k.tinted ? mix(k.accent, C.linen, 0.25) : pick([C.sage, OLIVE, C.sand, '#C9A86A', C.sageMist], k.v);
  b.sphere(0.37, col, { y: 0.19, sy: 0.52 }, 14, 10);
  b.sphere(0.3, shade(col, -0.05), { y: 0.3, z: -0.16, sx: 1.05, sy: 0.72, sz: 0.7 }, 14, 10);
  b.sphere(0.2, shade(col, 0.06), { y: 0.33, z: 0.08, sx: 1.2, sy: 0.3, sz: 1.1 }, 12, 6);
}

function coffeeTable(k: Kit): void {
  const { b, w, d, h, r } = k;
  const oval = k.v % 3 === 2;
  if (oval) {
    b.cyl(0.5, 0.5, 0.035, C.oakLight, { y: h - 0.0175, sx: w, sz: d }, 20);
    b.cyl(0.5, 0.5, 0.02, C.oak, { y: h - 0.045, sx: w - 0.06, sz: d - 0.06 }, 20);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + Math.PI / 2;
      stick(b, [Math.cos(a) * w * 0.36, 0, Math.sin(a) * d * 0.36], [Math.cos(a) * w * 0.28, h - 0.05, Math.sin(a) * d * 0.28], 0.016, 0.022, C.walnut);
    }
  } else {
    rb(b, w, 0.035, d, 0.012, C.oakLight, { y: h - 0.0175 });
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) b.cyl(0.024, 0.018, h - 0.035, C.walnut, { x: sx * (w / 2 - 0.07), y: (h - 0.035) / 2, z: sz * (d / 2 - 0.07) }, 8);
    }
    b.box(w - 0.12, 0.02, d - 0.12, C.oak, { y: 0.1 });
    b.box(0.3, 0.02, 0.22, pick(BOOK_COLORS, k.v + 2), { x: w * 0.18, y: 0.12, z: 0, ry: 0.15 });
  }
  // Decoração por cima.
  const roll = r();
  const x0 = -w * 0.2;
  const stack = 2 + Math.floor(r() * 2);
  for (let i = 0; i < stack; i++) {
    b.box(0.24 - i * 0.03, 0.03, 0.17 - i * 0.02, pick(BOOK_COLORS, k.v + i * 3), { x: x0, y: h + 0.015 + i * 0.03, z: 0, ry: (r() - 0.5) * 0.4 });
  }
  if (roll < 0.5) {
    rb(b, 0.34, 0.016, 0.2, 0.006, C.walnut, { x: w * 0.2, y: h + 0.008, z: 0.02 });
    mug(b, w * 0.2 - 0.07, h + 0.016, 0.02, PORCELAIN, 0.8);
    mug(b, w * 0.2 + 0.07, h + 0.016, 0.03, C.sage, 0.8);
  } else {
    b.cyl(0.05, 0.065, 0.14, pick([C.creme, C.sage, TERRACOTTA, C.charcoal], k.v), { x: w * 0.2, y: h + 0.07, z: 0 }, 10);
    b.ico(0.07, C.foliage, { x: w * 0.2, y: h + 0.18, z: 0 });
    b.ico(0.05, C.foliageLight, { x: w * 0.2 + 0.04, y: h + 0.21, z: 0.03 });
  }
}

function rug(k: Kit): void {
  const { b, w, d, ctx, spec } = k;
  const isLogo = spec.label === 'logo';
  const inner = isLogo ? mix(k.accent, C.forest, 0.6) : mix(k.accent, C.sand, 0.55);
  const flat = { grad: 0 };
  b.box(w, 0.01, d, C.creme, { y: 0.005 }, flat);
  b.box(w - 0.14, 0.011, d - 0.14, inner, { y: 0.0055 }, flat);
  // Filete interno.
  const line = isLogo ? mix(inner, C.gold, 0.45) : shade(inner, 0.28);
  const iw = w - 0.42;
  const id = d - 0.42;
  if (iw > 0.2 && id > 0.2) {
    for (const s of [-1, 1]) {
      b.box(iw, 0.0115, 0.028, line, { y: 0.00575, z: (s * id) / 2 }, flat);
      b.box(0.028, 0.0115, id, line, { x: (s * iw) / 2, y: 0.00575 }, flat);
    }
  }
  if (isLogo) {
    const s = Math.min(w, d) * 0.55;
    const mat = printMaterial(ctx.tex.logoMark(true), { roughness: 0.95, transparent: true });
    place(ctx, new THREE.Mesh(new THREE.PlaneGeometry(s, s), mat), { y: 0.0135, rx: -Math.PI / 2 }, true);
  }
}

function outdoorSofa(k: Kit): void {
  const { b, w, d, h } = k;
  const seat = FURNITURE_SIZES.outdoorSofa.seat ?? 0.34;
  const wood = C.deck;
  const woodDark = shade(wood, -0.15);
  const cushion = pick(['#ECE6D8', C.linen, '#E2DCCD'], k.v);
  for (const sx of [-1, 1]) {
    const x = sx * (w / 2 - 0.045);
    for (const sz of [-1, 1]) b.boxOn(0.07, 0.55, 0.07, wood, { x, z: sz * (d / 2 - 0.035) });
    rb(b, 0.09, 0.04, d, 0.012, wood, { x, y: 0.55 });
    for (let i = 0; i < 3; i++) b.box(0.03, 0.06, d - 0.1, woodDark, { x, y: 0.2 + i * 0.11 });
  }
  b.box(w - 0.12, 0.08, 0.05, wood, { y: 0.16, z: d / 2 - 0.04 });
  b.box(w - 0.12, 0.08, 0.05, wood, { y: 0.16, z: -d / 2 + 0.04 });
  b.box(w - 0.14, 0.03, d - 0.1, woodDark, { y: 0.205 });
  for (let i = 0; i < 4; i++) b.box(w - 0.14, 0.065, 0.03, wood, { y: 0.3 + i * 0.11, z: -d / 2 + 0.04 - i * 0.012, rx: -0.12 });

  const n = w >= 1.8 ? 3 : 2;
  const iw = w - 0.18;
  const cw = iw / n;
  const cd = d - 0.2;
  for (let i = 0; i < n; i++) {
    const cx = -iw / 2 + cw * (i + 0.5);
    rb(b, cw - 0.012, 0.13, cd, 0.045, cushion, { x: cx, y: seat - 0.065, z: d / 2 - cd / 2 - 0.02 });
    rb(b, cw - 0.02, Math.min(0.36, h - seat), 0.13, 0.05, cushion, { x: cx, y: seat + 0.17, z: -d / 2 + 0.17, rx: -0.18 });
  }
  const [p0, p1] = pillowColors(k);
  pillow(b, -iw / 2 + 0.2, seat + 0.18, -d / 2 + 0.3, p0, 0.22);
  pillow(b, iw / 2 - 0.2, seat + 0.18, -d / 2 + 0.3, p1, -0.22);
}

function pergola(k: Kit): void {
  const { b, w, d, h, r } = k;
  const wood = C.deck;
  const post = 0.12;
  const px = w / 2 - 0.12;
  const pz = d / 2 - 0.12;
  const xs = w > 4.6 ? [-px, 0, px] : [-px, px];
  for (const x of xs) {
    for (const sz of [-1, 1]) {
      b.boxOn(0.2, 0.06, 0.2, C.concreteLight, { x, z: sz * pz });
      b.boxOn(post, h - 0.18, post, wood, { x, y: 0.06, z: sz * pz });
    }
  }
  for (const sz of [-1, 1]) b.box(w + 0.3, 0.18, 0.08, shade(wood, -0.06), { y: h - 0.09, z: sz * pz });
  const n = Math.max(4, Math.round(w / 0.32));
  const span = w + 0.1;
  for (let i = 0; i < n; i++) {
    const x = -span / 2 + (i + 0.5) * (span / n);
    b.box(0.05, 0.1, d + 0.3, shade(wood, 0.06), { x, y: h + 0.05 });
  }
  // Trepadeira sobre as ripas e caindo nas pontas das vigas.
  const clusters = 4 + Math.floor(r() * 3);
  for (let i = 0; i < clusters; i++) {
    const x = (r() - 0.5) * (w - 0.4);
    const z = (r() < 0.5 ? -1 : 1) * pz + (r() - 0.5) * 0.5;
    b.ico(0.2 + r() * 0.14, pick(LEAF, i), { x, y: h + 0.14, z, sy: 0.55, ry: r() * 3 });
    if (r() < 0.5) b.ico(0.12, pick(LEAF, i + 1), { x: x + 0.05, y: h - 0.12, z: z + (z > 0 ? 0.08 : -0.08), sy: 1.3 });
  }
}

function bench(k: Kit): void {
  const { b, w, d } = k;
  const seat = FURNITURE_SIZES.bench.seat ?? 0.4;
  const concrete = k.v % 2 === 0;
  for (const sx of [-1, 1]) {
    const x = sx * (w / 2 - 0.18);
    if (concrete) rbOn(b, 0.12, seat - 0.035, d - 0.04, 0.01, C.concreteLight, { x });
    else {
      for (const sz of [-1, 1]) b.boxOn(0.035, seat - 0.035, 0.035, C.charcoal, { x, z: sz * (d / 2 - 0.05) });
      b.box(0.035, 0.03, d - 0.08, C.charcoal, { x, y: 0.08 });
      b.box(0.035, 0.03, d - 0.08, C.charcoal, { x, y: seat - 0.05 });
    }
  }
  const slats = 3;
  const sd = (d - 0.02) / slats;
  for (let i = 0; i < slats; i++) {
    b.box(w, 0.035, sd - 0.015, i % 2 ? C.oak : shade(C.oak, -0.06), { y: seat - 0.0175, z: -d / 2 + 0.01 + sd * (i + 0.5) });
  }
}

// ─── copa, banheiro, equipamentos ────────────────────────────────────────────

function coffeeMachine(k: Kit): void {
  const { b, w, d } = k;
  const cab = 0.86;
  const wood = k.v % 2 === 0 ? C.walnut : C.creme;
  b.boxOn(w - 0.04, 0.06, d - 0.06, C.charcoal, { z: -0.02 });
  rbOn(b, w, cab - 0.09, d, 0.01, wood, { y: 0.06 });
  const front = d / 2 + 0.001;
  b.box(0.006, cab - 0.14, 0.004, shade(wood, -0.25), { y: 0.06 + (cab - 0.09) / 2, z: front });
  for (const sx of [-1, 1]) b.box(0.014, 0.14, 0.018, C.gold, { x: sx * 0.035, y: cab - 0.18, z: front + 0.008 });
  b.boxOn(w + 0.02, 0.03, d + 0.02, C.marble, { y: cab - 0.03 });

  // Espresso inox com faixa ouro.
  const y0 = cab;
  const mz = -0.05;
  rbOn(b, 0.44, 0.34, 0.32, 0.03, INOX, { y: y0, z: mz });
  b.box(0.448, 0.026, 0.328, C.gold, { y: y0 + 0.29, z: mz });
  b.boxOn(0.36, 0.012, 0.26, C.charcoal, { y: y0 + 0.34, z: mz });
  b.boxOn(0.38, 0.025, 0.13, C.charcoal, { y: y0, z: 0.17 });
  for (const sx of [-0.09, 0.09]) {
    b.cyl(0.036, 0.036, 0.045, C.charcoal, { x: sx, y: y0 + 0.2, z: 0.145 }, 10);
    b.box(0.024, 0.02, 0.1, C.walnutDark, { x: sx, y: y0 + 0.175, z: 0.2 });
    b.cyl(0.028, 0.022, 0.05, PORCELAIN, { x: sx, y: y0 + 0.05, z: 0.15 }, 8);
  }
  b.cyl(0.036, 0.036, 0.012, C.gold, { y: y0 + 0.25, z: 0.114, rx: Math.PI / 2 }, 12);
  b.cyl(0.029, 0.029, 0.006, C.creme, { y: y0 + 0.25, z: 0.12, rx: Math.PI / 2 }, 12);
  stick(b, [0.2, y0 + 0.25, 0.08], [0.215, y0 + 0.1, 0.14], 0.006, 0.005, INOX);
  for (let i = 0; i < 3; i++) b.cyl(0.03, 0.025, 0.05, i === 1 ? C.sage : PORCELAIN, { x: -0.1 + i * 0.1, y: y0 + 0.377, z: mz }, 8);
}

function kitchenCounter(k: Kit): void {
  const { b, w, d, h, r } = k;
  const kick = 0.08;
  const top = 0.04;
  const body = h - top - kick;
  b.boxOn(w - 0.04, kick, d - 0.1, C.charcoal, { z: -0.04 });
  rbOn(b, w, body, d - 0.03, 0.008, C.creme, { y: kick, z: -0.015 });
  const frontZ = d / 2 - 0.03;
  const groove = shade(C.creme, -0.14);
  const n = Math.max(1, Math.round(w / 0.6));
  const mw = w / n;
  for (let i = 1; i < n; i++) b.box(0.008, body - 0.02, 0.004, groove, { x: -w / 2 + i * mw, y: kick + body / 2, z: frontZ + 0.001 });
  for (let i = 0; i < n; i++) {
    const cx = -w / 2 + (i + 0.5) * mw;
    if (n > 2 && i % 3 === 1) {
      for (let g = 1; g < 3; g++) b.box(mw - 0.04, 0.006, 0.004, groove, { x: cx, y: kick + (body * g) / 3, z: frontZ + 0.001 });
      for (let g = 0; g < 3; g++) b.box(0.16, 0.014, 0.018, C.gold, { x: cx, y: kick + (body * (g + 0.72)) / 3, z: frontZ + 0.009 });
    } else {
      b.box(0.16, 0.014, 0.018, C.gold, { x: cx, y: kick + body - 0.07, z: frontZ + 0.009 });
    }
  }
  b.boxOn(w + 0.02, top, d + 0.01, C.marble, { y: h - top, z: 0.005 }, { grad: 0.04 });
  b.boxOn(w, 0.1, 0.02, shade(C.marble, -0.04), { y: h, z: -d / 2 + 0.01 });

  // Cuba e torneira gooseneck ouro.
  const sinkX = w >= 1.4 ? w / 2 - 0.6 : 0;
  b.box(0.52, 0.004, 0.38, '#9A9E9C', { x: sinkX, y: h + 0.002, z: 0.02 }, { grad: 0 });
  b.box(0.46, 0.004, 0.32, '#6F7472', { x: sinkX, y: h + 0.003, z: 0.02 }, { grad: 0 });
  b.cyl(0.022, 0.022, 0.003, '#4A4E4C', { x: sinkX, y: h + 0.0055, z: 0.06 }, 10);
  faucet(b, sinkX, h, -d / 2 + 0.07, 0.17, 0.24, C.gold);

  // Itens distribuídos fora da área da cuba.
  const slots: number[] = [];
  for (let x = -w / 2 + 0.25; x <= w / 2 - 0.2; x += 0.38) if (Math.abs(x - sinkX) > 0.42) slots.push(x);
  const kinds = ['fruit', 'jars', 'board', 'plant', 'kettle'] as const;
  const shift = Math.floor(r() * kinds.length);
  slots.slice(0, 4).forEach((x, i) => {
    const kind = kinds[(i + shift) % kinds.length];
    if (kind === 'fruit') fruitBowl(b, r, x, h, 0.02);
    else if (kind === 'jars') {
      for (let j = 0; j < 3; j++) {
        const jh = 0.12 + j * 0.035;
        const jx = x - 0.09 + j * 0.09;
        b.cyl(0.04, 0.04, jh, '#DCD5C4', { x: jx, y: h + jh / 2, z: -d / 2 + 0.12 }, 10);
        b.cyl(0.042, 0.042, 0.02, C.oak, { x: jx, y: h + jh + 0.01, z: -d / 2 + 0.12 }, 10);
      }
    } else if (kind === 'board') {
      b.box(0.3, 0.4, 0.02, C.oakLight, { x, y: h + 0.2, z: -d / 2 + 0.045, rx: -0.12 });
      b.box(0.22, 0.3, 0.02, C.oak, { x: x + 0.12, y: h + 0.15, z: -d / 2 + 0.07, rx: -0.12 });
    } else if (kind === 'plant') sprig(b, r, x, h, -d / 2 + 0.14, 1.3, pick(POTS, k.v + i));
    else {
      b.cyl(0.075, 0.085, 0.16, INOX, { x, y: h + 0.08, z: -0.05 }, 12);
      b.cyl(0.02, 0.02, 0.03, C.charcoal, { x, y: h + 0.175, z: -0.05 }, 8);
      b.torus(0.06, 0.01, C.charcoal, { x: x - 0.08, y: h + 0.1, z: -0.05 }, Math.PI, 4, 8);
    }
  });
}

function faucet(b: GeoBuilder, x: number, y: number, z: number, reach: number, height: number, metal: string): void {
  b.cyl(0.024, 0.028, 0.03, metal, { x, y: y + 0.015, z }, 10);
  b.cyl(0.013, 0.015, height, metal, { x, y: y + height / 2, z }, 8);
  const rr = reach / 2;
  b.torus(rr, 0.012, metal, { x, y: y + height, z: z + rr, ry: -Math.PI / 2 }, Math.PI, 5, 10);
  b.cyl(0.014, 0.012, 0.05, metal, { x, y: y + height - 0.025, z: z + reach }, 8);
}

function fruitBowl(b: GeoBuilder, r: Rand, x: number, y: number, z: number): void {
  b.cyl(0.13, 0.08, 0.06, '#E8E2D4', { x, y: y + 0.03, z }, 12);
  const fruits = ['#E08A2E', '#C8452F', '#E8C547', '#8DB24A', '#E08A2E'];
  for (let i = 0; i < 5; i++) {
    const a = (i / 4) * Math.PI * 2 + r();
    const rr = i === 4 ? 0 : 0.055;
    b.sphere(0.036, fruits[i], { x: x + Math.cos(a) * rr, y: y + 0.075 + (i === 4 ? 0.035 : 0), z: z + Math.sin(a) * rr }, 8, 6);
  }
}

function fridge(k: Kit): void {
  const { b, w, d, h } = k;
  const retro = k.v % 2 === 0;
  if (retro) {
    const body = '#E9E1CC';
    const feet = 0.05;
    const bd = d - 0.04;
    const frontZ = -0.02 + bd / 2;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) b.cyl(0.02, 0.026, feet, C.steel, { x: sx * (w / 2 - 0.1), y: feet / 2, z: sz * (bd / 2 - 0.1) - 0.02 }, 8);
    }
    rbOn(b, w, h - feet, bd, 0.08, body, { y: feet, z: -0.02 }, 2);
    const split = feet + (h - feet) * 0.68;
    b.box(w - 0.17, 0.012, 0.006, shade(body, -0.2), { y: split, z: frontZ + 0.001 });
    rb(b, 0.035, 0.22, 0.04, 0.012, INOX, { x: w / 2 - 0.13, y: split + 0.17, z: frontZ + 0.025 });
    rb(b, 0.035, 0.3, 0.04, 0.012, INOX, { x: w / 2 - 0.13, y: split - 0.22, z: frontZ + 0.025 });
    b.box(0.13, 0.032, 0.006, C.gold, { y: h - 0.16, z: frontZ + 0.002 });
  } else {
    const frontZ = d / 2 - 0.015;
    b.boxOn(w - 0.04, 0.05, d - 0.08, C.charcoal, { z: -0.02 });
    rbOn(b, w, h - 0.05, d - 0.03, 0.02, INOX, { y: 0.05, z: -0.015 });
    const split = 0.66;
    b.box(w - 0.04, 0.01, 0.006, '#7F8481', { y: split, z: frontZ + 0.001 });
    b.box(0.008, h - split - 0.04, 0.006, '#7F8481', { y: split + (h - split) / 2, z: frontZ + 0.001 });
    for (const sx of [-1, 1]) b.box(0.022, 0.8, 0.03, C.charcoal, { x: sx * 0.045, y: split + 0.55, z: frontZ + 0.02 });
    b.box(0.4, 0.022, 0.03, C.charcoal, { y: split - 0.08, z: frontZ + 0.02 });
    b.box(0.14, 0.24, 0.006, '#2A2E2A', { x: -w / 4, y: 1.18, z: frontZ + 0.003 });
  }
}

function waterCooler(k: Kit): void {
  const { b, ctx } = k;
  rbOn(b, 0.32, 0.82, 0.32, 0.03, C.white);
  b.box(0.22, 0.2, 0.006, '#3A3F3A', { y: 0.66, z: 0.161 });
  b.box(0.2, 0.025, 0.07, C.charcoal, { y: 0.575, z: 0.17 });
  b.box(0.03, 0.04, 0.035, '#4F86B8', { x: -0.05, y: 0.73, z: 0.175 });
  b.box(0.03, 0.04, 0.035, '#C0554A', { x: 0.05, y: 0.73, z: 0.175 });
  b.cyl(0.1, 0.12, 0.04, '#DDE3E2', { y: 0.84 }, 12);
  b.cyl(0.035, 0.035, 0.18, '#E6E8E6', { x: 0.19, y: 0.55 }, 8);
  const profile: Array<[number, number]> = [
    [0.035, 0.84],
    [0.04, 0.88],
    [0.1, 0.92],
    [0.13, 0.96],
    [0.13, 1.1],
    [0.12, 1.135],
    [0.001, 1.14],
  ];
  const geo = new THREE.LatheGeometry(
    profile.map(([rr, y]) => new THREE.Vector2(rr, y)),
    14,
  );
  place(ctx, new THREE.Mesh(geo, extras(ctx.mats).water), {});
}

function sinkCounter(k: Kit): void {
  const { b, w, d, h, ctx } = k;
  const top = 0.04;
  b.boxOn(w, top, d, C.marble, { y: h - top }, { grad: 0.04 });
  const cabH = 0.34;
  const cabFront = -0.02 + (d - 0.04) / 2;
  rbOn(b, w - 0.04, cabH, d - 0.04, 0.01, C.walnut, { y: h - top - cabH, z: -0.02 });
  const n = w >= 1.2 ? 2 : 1;
  for (let i = 1; i < n * 2; i++) {
    b.box(0.006, cabH - 0.03, 0.004, C.walnutDark, { x: -w / 2 + 0.02 + (i * (w - 0.04)) / (n * 2), y: h - top - cabH / 2, z: cabFront + 0.001 });
  }
  for (let i = 0; i < n * 2; i++) {
    const cx = -w / 2 + 0.02 + ((i + 0.5) * (w - 0.04)) / (n * 2);
    b.box(0.1, 0.012, 0.016, C.gold, { x: cx, y: h - top - 0.06, z: cabFront + 0.008 });
  }

  const mirror = extras(ctx.mats).mirror;
  for (let i = 0; i < n; i++) {
    const bx = n === 1 ? 0 : i === 0 ? -w / 4 : w / 4;
    b.cyl(0.19, 0.15, 0.13, C.white, { x: bx, y: h + 0.065, z: 0.03 }, 14);
    b.cyl(0.165, 0.165, 0.004, '#DDE2E0', { x: bx, y: h + 0.131, z: 0.03 }, 14);
    // Torneira alta e espelho redondo com aro ouro.
    const fz = -d / 2 + 0.07;
    b.cyl(0.02, 0.024, 0.02, C.gold, { x: bx, y: h + 0.01, z: fz }, 8);
    b.cyl(0.011, 0.013, 0.28, C.gold, { x: bx, y: h + 0.14, z: fz }, 8);
    b.box(0.022, 0.022, 0.16, C.gold, { x: bx, y: h + 0.27, z: fz + 0.07 });
    b.box(0.012, 0.06, 0.012, C.gold, { x: bx + 0.03, y: h + 0.27, z: fz, rz: -0.4 });
    const my = Math.max(h + 0.62, 1.48);
    b.torus(0.27, 0.012, C.gold, { x: bx, y: my, z: -d / 2 + 0.012 }, Math.PI * 2, 6, 28);
    place(ctx, new THREE.Mesh(new THREE.CircleGeometry(0.265, 28), mirror), { x: bx, y: my, z: -d / 2 + 0.011 });
  }
  b.cyl(0.03, 0.035, 0.12, C.charcoal, { x: n === 1 ? 0.28 : 0, y: h + 0.06, z: -d / 2 + 0.1 }, 8);
  b.cyl(0.006, 0.006, 0.04, C.gold, { x: n === 1 ? 0.28 : 0, y: h + 0.14, z: -d / 2 + 0.1 }, 6);
}

function toiletStall(k: Kit): void {
  const { b, w, d, h } = k;
  const lift = 0.12;
  const ph = h - lift - 0.1;
  const graphite = '#3B403A';
  const sage = mix(C.sage, C.linen, 0.1);
  const part = k.v % 2 === 0 ? graphite : mix(C.sage, C.charcoal, 0.25);
  const door = k.v % 2 === 0 ? sage : graphite;
  const t = 0.025;
  const cy = lift + ph / 2;
  for (const sx of [-1, 1]) {
    b.box(t, ph, d - 0.02, part, { x: sx * (w / 2 - t / 2), y: cy, z: -0.01 });
    for (const sz of [-1, 1]) b.cyl(0.014, 0.02, lift, C.steel, { x: sx * (w / 2 - t / 2), y: lift / 2, z: sz * (d / 2 - 0.12) }, 6);
  }
  b.box(w - t * 2, ph, 0.02, mix(C.tile, C.white, 0.3), { y: cy, z: -d / 2 + 0.01 });
  // Frente: pilastras + porta com fresta.
  const doorW = Math.min(0.62, w - 0.3);
  const pil = (w - doorW - 0.02) / 2;
  for (const sx of [-1, 1]) b.box(pil, ph, t, part, { x: sx * (w / 2 - pil / 2), y: cy, z: d / 2 - t / 2 });
  b.box(doorW, ph - 0.04, t, door, { y: cy - 0.01, z: d / 2 - t / 2 });
  b.box(w + 0.02, 0.035, 0.04, C.steel, { y: lift + ph + 0.0175, z: d / 2 - t / 2 });
  b.box(0.02, 0.1, 0.03, C.gold, { x: doorW / 2 - 0.07, y: 1.0, z: d / 2 + 0.012 });
  b.box(0.05, 0.02, 0.006, C.sageBright, { x: doorW / 2 - 0.07, y: 1.12, z: d / 2 + 0.003 });

  // Vaso branco.
  const tz = -d / 2 + 0.02;
  rbOn(b, 0.38, 0.36, 0.16, 0.04, C.white, { y: 0.42, z: tz + 0.08 });
  b.box(0.05, 0.012, 0.03, C.steel, { y: 0.785, z: tz + 0.08 });
  b.cyl(0.17, 0.12, 0.34, C.white, { y: 0.17, z: tz + 0.36, sz: 1.3 }, 12);
  b.cyl(0.18, 0.18, 0.03, '#ECEAE5', { y: 0.355, z: tz + 0.36, sz: 1.3 }, 12);
  b.cyl(0.055, 0.055, 0.1, C.white, { x: -w / 2 + t + 0.07, y: 0.7, z: 0.05, rz: Math.PI / 2 }, 10);
  b.box(0.02, 0.02, 0.12, C.steel, { x: -w / 2 + t + 0.01, y: 0.76, z: 0.05 });
}

function bookshelf(k: Kit): void {
  const { b, w, d, h, r } = k;
  const wood = k.v % 2 === 0 ? C.walnut : C.oak;
  const t = 0.028;
  const plinth = 0.07;
  for (const sx of [-1, 1]) b.boxOn(t, h, d, wood, { x: sx * (w / 2 - t / 2) });
  b.box(w, t, d, wood, { y: h - t / 2 });
  b.boxOn(w - t * 2, plinth, d - 0.02, shade(wood, -0.2));
  b.boxOn(w - t * 2, h - t - plinth, 0.012, shade(wood, -0.28), { y: plinth, z: -d / 2 + 0.006 });
  const levels = 5;
  const inner = h - t - plinth;
  const lh = inner / levels;
  for (let i = 1; i < levels; i++) b.box(w - t * 2, t * 0.8, d - 0.02, wood, { y: plinth + i * lh });
  const x0 = -w / 2 + t + 0.02;
  const x1 = w / 2 - t - 0.02;
  for (let i = 0; i < levels; i++) {
    const y0 = plinth + i * lh + (i === 0 ? 0 : t * 0.4);
    fillShelf(b, r, x0, x1, y0, lh - t - 0.04, d, k.v + i * 5);
  }
  sprig(b, r, (r() - 0.5) * (w - 0.4), h, 0, 1.2, pick(POTS, k.v + 2));
}

function fillShelf(b: GeoBuilder, r: Rand, x0: number, x1: number, y0: number, maxH: number, d: number, salt: number): void {
  let x = x0 + r() * 0.08;
  let c = salt;
  const back = -d / 2 + 0.012;
  while (x < x1 - 0.03) {
    const roll = r();
    if (roll < 0.12 && x1 - x > 0.16) {
      // Objeto decorativo.
      const cx = x + 0.07;
      const deco = Math.floor(r() * 3);
      if (deco === 0) {
        b.cyl(0.04, 0.05, 0.13, pick([C.creme, C.sage, TERRACOTTA, C.charcoal], c), { x: cx, y: y0 + 0.065, z: 0 }, 10);
        b.ico(0.05, pick(LEAF, c), { x: cx, y: y0 + 0.16, z: 0 });
      } else if (deco === 1) {
        b.sphere(0.045, C.gold, { x: cx, y: y0 + 0.045, z: 0 }, 10, 8);
      } else {
        b.box(0.11, 0.14, 0.012, C.gold, { x: cx, y: y0 + 0.07, z: -0.03, rx: -0.15 });
        b.box(0.085, 0.11, 0.004, pick([C.sageMist, C.sand, '#9FB8C8'], c), { x: cx, y: y0 + 0.07, z: -0.022, rx: -0.15 });
      }
      x += 0.16;
    } else if (roll < 0.2) {
      x += 0.06 + r() * 0.1;
    } else if (roll < 0.3 && x1 - x > 0.26) {
      // Pilha deitada.
      const nStack = 2 + Math.floor(r() * 2);
      for (let s = 0; s < nStack; s++) {
        const bh = 0.035 + r() * 0.015;
        b.box(0.22 - s * 0.02, bh, 0.17, pick(BOOK_COLORS, c++), { x: x + 0.12, y: y0 + bh / 2 + s * 0.045, z: back + 0.1, ry: (r() - 0.5) * 0.2 });
      }
      x += 0.26;
    } else {
      const run = 3 + Math.floor(r() * 6);
      for (let j = 0; j < run && x < x1 - 0.03; j++) {
        const bw = 0.022 + r() * 0.024;
        const bh = maxH * (0.62 + r() * 0.36);
        const bd = 0.17 + r() * 0.06;
        const lean = j === run - 1 && r() < 0.25 ? 0.18 : 0;
        b.box(bw, bh, bd, pick(BOOK_COLORS, c++ * 7 + j), { x: x + bw / 2 + lean * bh * 0.5, y: y0 + bh / 2, z: back + bd / 2, rz: -lean });
        x += bw + 0.002 + lean * bh;
      }
      x += 0.02;
    }
  }
}

function cabinet(k: Kit): void {
  const { b, w, d, h, r } = k;
  const wood = pick([C.walnut, C.oak, C.creme], k.v);
  const legH = 0.1;
  stubLegs(b, w, d, 0.06, legH, k.v % 2 === 0 ? C.charcoal : C.gold);
  rbOn(b, w, h - legH, d, 0.012, wood, { y: legH });
  const doors = w >= 1.1 ? 3 : 2;
  const frontZ = d / 2 + 0.001;
  for (let i = 1; i < doors; i++) b.box(0.006, h - legH - 0.03, 0.004, shade(wood, -0.25), { x: -w / 2 + (i * w) / doors, y: legH + (h - legH) / 2, z: frontZ });
  for (let i = 0; i < doors; i++) {
    const cx = -w / 2 + ((i + 0.5) * w) / doors;
    b.box(0.012, 0.12, 0.016, C.gold, { x: cx + (i % 2 === 0 ? 1 : -1) * (w / doors / 2 - 0.05), y: legH + (h - legH) * 0.6, z: frontZ + 0.008 });
  }
  if (r() < 0.5) sprig(b, r, -w * 0.3, h, 0, 1.2, pick(POTS, k.v));
  else tableLamp(k, -w * 0.3, h, 0, pick([C.creme, C.linen], k.v));
  for (let i = 0; i < 2; i++) b.box(0.26, 0.035, 0.2, pick(BOOK_COLORS, k.v + i * 4), { x: w * 0.2, y: h + 0.0175 + i * 0.035, z: 0, ry: (r() - 0.5) * 0.3 });
}

function printer(k: Kit): void {
  const { b, w, d } = k;
  const base = 0.5;
  rbOn(b, w, base, d, 0.012, '#CFCDC6');
  for (let i = 1; i < 3; i++) b.box(w - 0.04, 0.006, 0.004, '#A9A79F', { y: (base * i) / 3, z: d / 2 + 0.001 });
  for (let i = 0; i < 3; i++) b.box(0.18, 0.016, 0.016, C.charcoal, { y: (base * (i + 0.7)) / 3, z: d / 2 + 0.008 });
  const body = 0.36;
  rbOn(b, w - 0.04, body, d - 0.04, 0.025, '#F1F0EC', { y: base });
  b.box(w - 0.2, 0.05, 0.02, '#3A3F3A', { y: base + 0.2, z: (d - 0.04) / 2 + 0.001 });
  b.box(w - 0.24, 0.006, 0.18, '#DAD8D2', { y: base + 0.17, z: d / 2 - 0.03 });
  b.box(0.21, 0.012, 0.25, PORCELAIN, { y: base + 0.18, z: d / 2 - 0.1 });
  rbOn(b, w - 0.08, 0.05, d - 0.08, 0.012, '#E4E2DC', { y: base + body });
  b.push({ x: w / 2 - 0.17, y: base + body + 0.035, z: d / 2 - 0.08, rx: 0.45 }, () => {
    b.box(0.22, 0.02, 0.1, C.charcoal);
    b.box(0.1, 0.004, 0.06, C.sageBright, { x: -0.04, y: 0.011 });
  });
}

function phoneBooth(k: Kit): void {
  const { b, w, d, h, ctx } = k;
  const felt = k.tinted ? mix(k.accent, C.linen, 0.35) : mix(C.sage, C.linen, 0.25);
  const frame = C.charcoal;
  const wallH = h - 0.18;
  b.boxOn(w, 0.06, d, frame);
  rbOn(b, w, 0.12, d, 0.02, frame, { y: h - 0.12 });
  // Painéis de feltro no fundo (-Z) e à esquerda (-X); vidro na frente e à direita.
  b.boxOn(w - 0.08, wallH, 0.05, felt, { y: 0.06, z: -d / 2 + 0.025 });
  b.boxOn(0.05, wallH, d - 0.08, felt, { x: -w / 2 + 0.025, y: 0.06 });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) b.boxOn(0.04, wallH, 0.04, frame, { x: sx * (w / 2 - 0.02), y: 0.06, z: sz * (d / 2 - 0.02) });
  }
  place(ctx, new THREE.Mesh(new THREE.PlaneGeometry(w - 0.08, wallH), ctx.mats.glass), { y: 0.06 + wallH / 2, z: d / 2 - 0.02 });
  place(ctx, new THREE.Mesh(new THREE.PlaneGeometry(d - 0.08, wallH), ctx.mats.glass), { x: w / 2 - 0.02, y: 0.06 + wallH / 2, ry: Math.PI / 2 });
  b.box(0.02, 0.45, 0.03, C.gold, { x: w / 2 - 0.12, y: 1.05, z: d / 2 - 0.0 });
  // Banquinho e prateleira lateral.
  b.cyl(0.03, 0.04, 0.32, frame, { y: 0.06 + 0.16, z: -d / 2 + 0.3 }, 8);
  rbOn(b, 0.4, 0.06, 0.34, 0.025, k.tinted ? k.accent : OLIVE, { y: 0.38, z: -d / 2 + 0.3 });
  b.box(0.26, 0.03, 0.42, C.oak, { x: -w / 2 + 0.05 + 0.13, y: 0.76, z: 0.05 });
  b.box(0.12, 0.012, 0.18, '#B9BDB9', { x: -w / 2 + 0.05 + 0.13, y: 0.781, z: 0.05 });
  ctx.registerLamp(new THREE.Vector3(0, h - 0.2, 0), 0.6);
}

function receptionDesk(k: Kit): void {
  const { b, w, d, h, ctx, r } = k;
  // Balcão em arco abaulado para +Z (lado das visitas).
  const sag = Math.min(0.32, d * 0.45);
  const R = ((w / 2) ** 2 + sag ** 2) / (2 * sag);
  const theta = Math.asin(Math.min(1, w / 2 / R));
  const cz = d / 2 - R;
  const band = Math.min(0.56, d * 0.7);
  const flat = { grad: 0.06 };
  b.extrude(arcBandShape(R - 0.04, R - 0.1, theta, cz), 0.08, C.charcoal, {}, flat);
  b.extrude(arcBandShape(R, R - 0.07, theta, cz), h - 0.1, C.creme, { y: 0.08 }, flat);
  b.extrude(arcBandShape(R + 0.004, R - 0.02, theta, cz), 0.12, C.forest, { y: h * 0.62 }, { grad: 0 });
  b.extrude(arcBandShape(R + 0.03, R - 0.2, theta + 0.004, cz), 0.04, C.walnut, { y: h - 0.02 }, { grad: 0 });
  b.extrude(arcBandShape(R - 0.07, R - band, theta, cz), 0.03, C.oakLight, { y: 0.7 }, { grad: 0 });
  for (const s of [-1, 1]) {
    const mid = R - band / 2;
    b.boxOn(0.04, 0.73, band, C.creme, { x: s * mid * Math.sin(theta), z: cz + mid * Math.cos(theta), ry: s * theta });
  }
  // Δ da marca na frente.
  const logo = Math.min(0.36, h * 0.36);
  place(ctx, new THREE.Mesh(new THREE.PlaneGeometry(logo, logo), printMaterial(ctx.tex.logoMark(false), { roughness: 0.5, glow: 0.15 })), { y: 0.08 + logo / 2 + 0.1, z: d / 2 + 0.006 }, true);

  // Atrás do balcão: monitor (voltado para quem atende), teclado e planta no peitoril.
  const mx = Math.min(0.45, w * 0.18);
  const ledgeZ = (x: number, rr: number) => cz + Math.sqrt(Math.max(0, rr * rr - x * x));
  const mz = ledgeZ(mx, R - 0.07) - 0.14;
  addMonitor(k, mx, 0.73, mz, Math.PI, undefined, C.sage);
  keyboardSet(b, mx + 0.04, 0.73, mz - 0.25, false);
  const px = -w / 2 + 0.35;
  const pz = (ledgeZ(px, R + 0.03) + ledgeZ(px, R - 0.2)) / 2;
  sprig(b, r, px, h + 0.02, pz, 1.2, pick(POTS, k.v));
}

// ─── plantas, luminárias, exterior ───────────────────────────────────────────

function plantLarge(k: Kit): void {
  const { b, h, r } = k;
  const kind = k.v % 3;
  const potColor = pick(POTS, Math.floor(k.v / 3) + kind);
  const potH = 0.42;
  potWithRim(b, 0.2, potH, potColor);
  if (kind === 0) {
    // Costela-de-adão: folhas largas em espiral, as de baixo mais abertas.
    const n = 8;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const a = i * 2.399 + r() * 0.4;
      const rho = 0.05 + (1 - t) * 0.13 + r() * 0.04;
      const ty = potH + 0.28 + t * (h - potH - 0.6) + r() * 0.08;
      const tx = Math.cos(a) * rho;
      const tz = Math.sin(a) * rho;
      stick(b, [0, potH - 0.01, 0], [tx, ty, tz], 0.012, 0.009, '#5C7F3E', 5);
      leaf(b, tx, ty, tz, Math.atan2(Math.cos(a), Math.sin(a)), 0.5 - t * 0.85, 0.28 + r() * 0.08, 0.26 + r() * 0.06, pick(LEAF, i));
    }
  } else if (kind === 1) {
    // Palmeira (areca): hastes finas com folhas arqueadas.
    for (let s = 0; s < 3; s++) {
      const a = s * 2.1 + r();
      const lean = 0.05 + r() * 0.05;
      const top: V3 = [Math.cos(a) * lean, h - 0.45 - r() * 0.25, Math.sin(a) * lean];
      stick(b, [0, potH - 0.01, 0], top, 0.016, 0.011, '#7A8A4A', 6);
      for (let f = 0; f < 4; f++) {
        const yaw = a + f * 1.57 + r() * 0.5;
        frond(b, top[0], top[1], top[2], yaw, -0.35 + r() * 0.25, 0.7 + r() * 0.3, 0.44 + r() * 0.12, 0.13, pick(LEAF, f + s), pick(LEAF, f + s + 1));
      }
    }
  } else {
    // Ficus: tronco fino e copa em cachos.
    const trunkTop = h * 0.62;
    stick(b, [0, potH - 0.01, 0], [0.03, trunkTop, -0.02], 0.028, 0.02, C.trunk, 6);
    stick(b, [0.02, trunkTop * 0.85, -0.01], [-0.14, trunkTop + 0.12, 0.06], 0.014, 0.01, C.trunk, 5);
    b.ico(0.24, C.foliage, { x: 0.02, y: h - 0.32, z: 0 }, 1);
    b.ico(0.19, C.foliageDeep, { x: -0.14, y: h - 0.5, z: 0.08 }, 1);
    for (let i = 0; i < 4; i++) {
      const a = i * 1.7 + r();
      b.ico(0.13 + r() * 0.06, pick(LEAF, i + 1), { x: Math.cos(a) * 0.17, y: h - 0.45 + r() * 0.28, z: Math.sin(a) * 0.17, ry: r() * 3 });
    }
  }
}

function plantSmall(k: Kit): void {
  const { b, h, r } = k;
  const kind = k.v % 3;
  const potColor = pick(POTS, k.v + 1);
  const potH = 0.26;
  potWithRim(b, 0.13, potH, potColor);
  if (kind === 0) {
    // Espada-de-são-jorge.
    for (let i = 0; i < 7; i++) {
      const a = i * 2.4 + r();
      const bh = (h - potH) * (0.6 + r() * 0.45);
      const rr = 0.02 + r() * 0.05;
      b.cone(0.045, bh, i % 2 ? C.foliageDeep : '#6E8F45', {
        x: Math.cos(a) * rr,
        y: potH + bh / 2 - 0.02,
        z: Math.sin(a) * rr,
        ry: a,
        rx: Math.sin(a) * 0.12,
        rz: -Math.cos(a) * 0.12,
        sz: 0.3,
      }, 4);
    }
  } else if (kind === 1) {
    b.ico(0.16, C.foliage, { y: potH + 0.14 }, 1);
    b.ico(0.11, C.foliageLight, { x: 0.08, y: potH + 0.2, z: 0.04 });
    b.ico(0.1, C.foliageDeep, { x: -0.07, y: potH + 0.1, z: -0.05 });
  } else {
    // Jiboia pendente.
    b.ico(0.12, C.foliage, { y: potH + 0.09 });
    b.ico(0.09, C.foliageLight, { x: 0.06, y: potH + 0.12, z: -0.04 });
    for (let i = 0; i < 3; i++) {
      const a = i * 2.1 + r();
      for (let j = 0; j < 3; j++) {
        b.ico(0.055 - j * 0.008, pick(LEAF, i + j), { x: Math.cos(a) * (0.13 + j * 0.01), y: potH - 0.02 - j * 0.08, z: Math.sin(a) * (0.13 + j * 0.01) });
      }
    }
  }
}

function plantHanging(k: Kit): void {
  const { b, h, r } = k;
  const metal = k.v % 2 === 0 ? C.gold : C.walnut;
  const standH = Math.min(0.75, h - 0.4);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.5;
    stick(b, [Math.cos(a) * 0.17, 0, Math.sin(a) * 0.17], [Math.cos(a) * 0.12, standH, Math.sin(a) * 0.12], 0.011, 0.011, metal);
  }
  b.torus(0.125, 0.01, metal, { y: standH, rx: Math.PI / 2 }, Math.PI * 2, 4, 16);
  b.torus(0.145, 0.008, metal, { y: standH * 0.4, rx: Math.PI / 2 }, Math.PI * 2, 4, 16);
  potWithRim(b, 0.13, 0.2, pick(POTS, k.v), 0, standH - 0.02, 0);
  const top = standH + 0.18;
  b.ico(0.15, C.foliage, { y: top + 0.08 }, 1);
  b.ico(0.1, C.foliageLight, { x: 0.07, y: top + 0.14, z: 0.03 });
  for (let i = 0; i < 4; i++) {
    const a = i * 1.6 + r();
    for (let j = 0; j < 4; j++) {
      b.ico(0.06 - j * 0.008, pick(LEAF, i + j), { x: Math.cos(a) * (0.15 + j * 0.012), y: top - 0.04 - j * 0.11, z: Math.sin(a) * (0.15 + j * 0.012) });
    }
  }
}

function floorLamp(k: Kit): void {
  const { b, h, ctx } = k;
  const shadeTop = h - 0.04;
  if (k.v % 2 === 0) {
    b.cyl(0.15, 0.16, 0.03, C.charcoal, { y: 0.015 }, 14);
    b.cyl(0.012, 0.012, shadeTop - 0.3, C.gold, { y: 0.03 + (shadeTop - 0.3) / 2 }, 6);
  } else {
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.4;
      stick(b, [Math.cos(a) * 0.18, 0, Math.sin(a) * 0.18], [0, shadeTop - 0.34, 0], 0.014, 0.012, C.walnut);
    }
    b.cyl(0.012, 0.012, 0.12, C.gold, { y: shadeTop - 0.32 }, 6);
  }
  b.cyl(0.17, 0.2, 0.28, C.creme, { y: shadeTop - 0.14 }, 16);
  b.torus(0.17, 0.006, C.gold, { y: shadeTop, rx: Math.PI / 2 }, Math.PI * 2, 4, 18);
  glowDisk(ctx, 0.155, { y: shadeTop + 0.002 });
  ctx.registerLamp(new THREE.Vector3(0, shadeTop - 0.14, 0), 1.4);
}

function pendantLamp(k: Kit): void {
  // Luminária de chão em arco: base pesada, arco ouro e cúpula pendente à frente (+Z).
  const { b, ctx } = k;
  b.cyl(0.17, 0.18, 0.05, C.marble, { y: 0.025 }, 14);
  b.cyl(0.013, 0.013, 1.28, C.gold, { y: 0.05 + 0.64 }, 6);
  const arcR = 0.42;
  const top = 1.32;
  b.torus(arcR, 0.013, C.gold, { y: top, z: arcR, ry: -Math.PI / 2 }, Math.PI, 5, 14);
  const sx = 0;
  const sz = arcR * 2;
  b.cyl(0.01, 0.01, 0.12, C.gold, { x: sx, y: top - 0.06, z: sz }, 6);
  b.sphere(0.2, C.gold, { x: sx, y: top - 0.12, z: sz, sy: 0.55 }, 12, 6);
  glowBulb(ctx, 0.06, { x: sx, y: top - 0.2, z: sz });
  ctx.registerLamp(new THREE.Vector3(sx, top - 0.18, sz), 1.2);
}

function tree(k: Kit): void {
  const { b, h, r } = k;
  const kind = k.v % 4;
  if (kind === 2) {
    // Cipreste: cones empilhados.
    b.cyl(0.08, 0.12, 0.7, C.trunk, { y: 0.35 }, 7);
    const tones = [C.foliageDeep, C.foliage, '#456F37'];
    for (let i = 0; i < 4; i++) {
      const cr = 0.95 - i * 0.2;
      const ch = 1.5 - i * 0.15;
      b.cone(cr, ch, tones[i % 3], { y: 0.6 + i * 0.85 + ch / 2, ry: r() * 2 }, 8);
    }
    return;
  }
  if (kind === 3) {
    // Coqueiro: tronco segmentado levemente curvo + folhas longas arqueadas.
    const lean = 0.05 + r() * 0.05;
    const yaw = r() * Math.PI * 2;
    const segs = 6;
    const segH = (h - 0.6) / segs;
    let x = 0;
    let y = 0;
    let z = 0;
    for (let i = 0; i < segs; i++) {
      const step = lean * (i + 1) * 0.35;
      const nx = x + Math.cos(yaw) * step;
      const nz = z + Math.sin(yaw) * step;
      stick(b, [x, y, z], [nx, y + segH, nz], 0.15 - i * 0.012, 0.14 - i * 0.012, i % 2 ? C.trunk : shade(C.trunk, 0.06), 7);
      x = nx;
      y += segH;
      z = nz;
    }
    for (let f = 0; f < 10; f++) {
      const a = (f / 10) * Math.PI * 2 + r() * 0.3;
      frond(b, x, y, z, a, -0.25 + r() * 0.25, 0.7 + r() * 0.35, 1.5 + r() * 0.4, 0.5, pick(LEAF, f), pick(LEAF, f + 1));
    }
    b.sphere(0.13, C.walnutDark, { x, y: y - 0.08, z }, 8, 6);
    return;
  }
  // Copa arredondada: verde (0) ou ipê amarelo (1).
  const ipe = kind === 1;
  const tones = ipe ? ['#E2C25A', '#D6AE45', C.goldBright, C.foliage] : [C.foliage, C.foliageLight, C.foliageDeep, '#5E8F4A'];
  const trunkH = h * 0.48;
  b.cyl(0.11, 0.17, trunkH, C.trunk, { y: trunkH / 2 }, 8);
  stick(b, [0, trunkH * 0.7, 0], [0.55, trunkH + 0.5, 0.2], 0.06, 0.035, C.trunk, 6);
  stick(b, [0, trunkH * 0.8, 0], [-0.45, trunkH + 0.55, -0.25], 0.055, 0.03, C.trunk, 6);
  const cy = h - 1.1;
  b.ico(0.95, tones[0], { y: cy, ry: r() * 3, sy: 0.9 }, 1);
  const n = 5 + Math.floor(r() * 2);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + r() * 0.5;
    const rr = 0.6 + r() * 0.3;
    b.ico(0.5 + r() * 0.25, tones[1 + (i % 3)], { x: Math.cos(a) * rr, y: cy - 0.25 + r() * 0.6, z: Math.sin(a) * rr, ry: r() * 3 });
  }
}

function bush(k: Kit): void {
  const { b, w, h, r } = k;
  const n = 3 + Math.floor(r() * 2);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + r();
    const rr = i === 0 ? 0 : w * 0.22;
    const s = (i === 0 ? 0.42 : 0.3 + r() * 0.08) * Math.min(1.2, h / 0.8);
    b.ico(s, pick(LEAF, i + k.v), { x: Math.cos(a) * rr, y: s * 0.8, z: Math.sin(a) * rr, sy: 0.85, ry: r() * 3 }, i === 0 ? 1 : 0);
  }
  if (k.v % 3 === 0) {
    const flower = pick([C.creme, MUSTARD, '#D98FA0'], k.v);
    for (let i = 0; i < 6; i++) {
      const a = r() * Math.PI * 2;
      b.sphere(0.035, flower, { x: Math.cos(a) * w * 0.3, y: h * (0.55 + r() * 0.4), z: Math.sin(a) * w * 0.3 }, 6, 4);
    }
  }
}

function rock(k: Kit): void {
  const { b, w, d, h, r } = k;
  const seed = hashString(k.spec.id);
  const geo = rockGeometry(seed);
  const tone = mix(C.stone, C.stoneDark, r() * 0.6);
  b.add(geo, tone, { y: h * 0.27, sx: w / 2, sy: h / 1.4, sz: d / 2, ry: r() * Math.PI }, { grad: 0.2 });
  if (r() < 0.6) {
    b.add(geo, shade(tone, 0.08), { x: w * 0.45, y: h * 0.1, z: d * 0.25, sx: w / 5, sy: h / 3.5, sz: d / 4, ry: r() * Math.PI }, { grad: 0.2 });
  }
  geo.dispose();
}

/** Icosaedro com vértices deslocados de forma coerente (mesmo ponto → mesmo deslocamento). */
function rockGeometry(seed: number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const key = (hashString(`${Math.round(x * 1000)},${Math.round(y * 1000)},${Math.round(z * 1000)}`) ^ seed) >>> 0;
    const f = 0.8 + ((key % 1000) / 1000) * 0.4;
    pos.setXYZ(i, x * f, Math.max(-0.42, y * f), z * f);
  }
  g.deleteAttribute('normal');
  g.computeVertexNormals();
  return g;
}

function groundLight(k: Kit): void {
  const { b, h, ctx } = k;
  const postH = h - 0.08;
  b.cyl(0.04, 0.05, postH, C.charcoal, { y: postH / 2 }, 8);
  b.cyl(0.075, 0.06, 0.04, C.charcoal, { y: h - 0.02 }, 10);
  place(ctx, new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.045, 10), ctx.mats.lampGlow), { y: h - 0.062 });
  ctx.registerLamp(new THREE.Vector3(0, h - 0.06, 0), 0.8);
}

// ─── sala de servidores ──────────────────────────────────────────────────────

const LED_GREEN = '#3DFF8E';
const LED_AMBER = '#FFB020';
const LED_BLUE = '#4FB8FF';

function serverRack(k: Kit): void {
  const { b, w, d, h, ctx, r } = k;
  const shell = '#25292B';
  const trim = '#3A3F41';
  const fz = d / 2 - 0.04;
  b.boxOn(w - 0.05, 0.05, d - 0.1, INK, { z: -0.02 });
  rbOn(b, w, h - 0.05, d - 0.04, 0.012, shell, { y: 0.05, z: -0.02 });
  // Ranhuras de ventilação no topo e frisos nas laterais.
  for (let i = 0; i < 6; i++) b.box(w - 0.18, 0.004, 0.035, '#15181A', { y: h + 0.002, z: -d / 2 + 0.16 + i * 0.12 }, { grad: 0 });
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 3; i++) b.box(0.004, h - 0.3, 0.012, '#1E2224', { x: sx * (w / 2 + 0.001), y: h / 2 + 0.02, z: -d / 2 + 0.25 + i * 0.25 }, { grad: 0 });
  }

  // Servidores atrás da porta de malha: placas de alturas variadas (1U/2U/3U) e tampas cegas.
  const x0 = -w / 2 + 0.05;
  const uw = w - 0.1;
  const leds: { x: number; y: number; c: string; a: boolean }[] = [];
  let y = 0.14;
  const yMax = h - 0.14;
  while (y < yMax - 0.06) {
    const roll = r();
    const uh = Math.min(yMax - y, roll < 0.45 ? 0.075 : roll < 0.8 ? 0.15 : 0.225);
    const blank = r() < 0.14;
    const storage = !blank && uh > 0.1 && r() < 0.45;
    const tone = blank ? '#16191B' : pick(['#30363A', '#3A4044', '#2B3033'], Math.floor(r() * 3));
    b.box(uw, uh - 0.008, 0.03, tone, { y: y + uh / 2, z: fz - 0.012 }, { grad: 0.04 });
    if (!blank) {
      // Alças laterais e, nos de storage, baias de disco.
      for (const sx of [-1, 1]) b.box(0.012, uh - 0.03, 0.01, '#4A5054', { x: sx * (uw / 2 - 0.012), y: y + uh / 2, z: fz + 0.004 }, { grad: 0 });
      if (storage) {
        const bays = 6;
        const bw = (uw - 0.08) / bays;
        for (let i = 0; i < bays; i++) {
          const bx = -uw / 2 + 0.04 + (i + 0.5) * bw;
          b.box(bw - 0.008, uh - 0.03, 0.006, '#1F2326', { x: bx, y: y + uh / 2, z: fz + 0.004 }, { grad: 0 });
          leds.push({ x: bx, y: y + uh - 0.022, c: r() < 0.12 ? LED_AMBER : LED_GREEN, a: r() < 0.5 });
        }
      } else {
        const n = 2 + Math.floor(r() * 3);
        for (let i = 0; i < n; i++) {
          const roll2 = r();
          leds.push({ x: x0 + 0.045 + i * 0.024, y: y + uh / 2, c: roll2 < 0.68 ? LED_GREEN : roll2 < 0.86 ? LED_BLUE : LED_AMBER, a: r() < 0.5 });
        }
        b.box(uw * 0.42, Math.min(0.03, uh * 0.4), 0.004, '#22272A', { x: uw * 0.18, y: y + uh / 2, z: fz + 0.004 }, { grad: 0 });
      }
    }
    y += uh;
  }

  // Porta: moldura saliente, puxador e filete ouro no topo.
  const doorH = h - 0.12;
  const doorY = 0.08;
  for (const sx of [-1, 1]) b.boxOn(0.032, doorH, 0.02, trim, { x: sx * (w / 2 - 0.022), y: doorY, z: fz + 0.006 });
  for (const yy of [doorY + 0.016, doorY + doorH - 0.016]) b.box(w - 0.02, 0.032, 0.02, trim, { y: yy, z: fz + 0.006 });
  rb(b, 0.018, 0.22, 0.03, 0.008, C.steel, { x: w / 2 - 0.045, y: h * 0.52, z: fz + 0.022 });
  b.box(w - 0.04, 0.008, 0.006, C.gold, { y: h - 0.01, z: fz + 0.004 }, { grad: 0 });

  const lw = 0.014;
  const lh = 0.009;
  for (const [mat, phase] of [
    [extras(ctx.mats).ledA, true],
    [extras(ctx.mats).ledB, false],
  ] as const) {
    glowMesh(ctx, mat, RACK_LED_MESH, (g) => {
      for (const l of leds) if (l.a === phase) g.box(lw, lh, 0.006, l.c, { x: l.x, y: l.y, z: fz + 0.009 }, { grad: 0 });
    });
  }
}

function nocWall(k: Kit): void {
  const { b, w, d, h, ctx } = k;
  const mount = FURNITURE_SIZES.nocWall.mount ?? 0.85;
  const back = -d / 2;
  const cy = mount + h / 2;
  const sh = Math.min(h - 0.08, (w - 0.08) / 2);
  const sw = sh * 2;
  const fw = sw + 0.08;
  b.box(fw * 0.5, h * 0.6, 0.03, C.charcoal, { y: cy, z: back + 0.015 });
  rb(b, fw, sh + 0.08, 0.045, 0.012, '#101311', { y: cy, z: back + 0.0525 });
  b.box(fw - 0.08, 0.012, 0.008, C.gold, { y: cy - sh / 2 - 0.022, z: back + 0.076 }, { grad: 0 });
  // Material próprio: o world troca o map quando o status real chega (NOC_WALL_MESH).
  const mat = new THREE.MeshBasicMaterial({ map: ctx.tex.nocWall(null), toneMapped: false });
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(sw, sh), mat);
  screen.name = NOC_WALL_MESH;
  screen.userData.nocWall = true;
  place(ctx, screen, { y: cy, z: back + 0.077 });
}

function consoleDesk(k: Kit): void {
  const { b, w, d, h, r } = k;
  const top = 0.045;
  const legH = h - top;
  b.extrude(roundedRectShape(w, d, 0.14), top, '#2F3431', { y: legH }, { grad: 0 });
  b.extrude(roundedRectShape(w - 0.04, d - 0.04, 0.12), 0.02, C.walnut, { y: legH - 0.02 }, { grad: 0 });
  b.box(w - 0.3, 0.01, 0.006, C.gold, { y: h - top / 2, z: d / 2 + 0.001 }, { grad: 0 });
  for (const sx of [-1, 1]) rbOn(b, 0.05, legH - 0.02, d - 0.14, 0.01, C.charcoal, { x: sx * (w / 2 - 0.1) });
  b.boxOn(w - 0.26, legH * 0.55, 0.025, C.charcoal, { y: legH * 0.3, z: -d / 2 + 0.1 });
  // Gaveteiro numa ponta, frentes para quem senta (+Z).
  const px = w / 2 - 0.36;
  rbOn(b, 0.42, legH - 0.1, d - 0.3, 0.01, '#3A3F3C', { x: px, y: 0.04, z: 0.05 });
  for (let i = 0; i < 3; i++) b.box(0.12, 0.012, 0.016, C.gold, { x: px, y: 0.14 + i * 0.16, z: 0.05 + (d - 0.3) / 2 + 0.008 });

  // Três monitores em leque voltados para quem senta.
  const mz = -d / 2 + 0.24;
  addMonitor(k, 0, h, mz, 0, undefined, '#58DCA0', 'chart');
  addMonitor(k, -0.62, h, mz + 0.1, 0.34, undefined, k.accent, 'code');
  addMonitor(k, 0.62, h, mz + 0.1, -0.34, undefined, C.gold, 'chart');

  b.box(0.9, 0.004, 0.3, '#1F2A22', { y: h + 0.002, z: d / 2 - 0.2 }, { grad: 0 });
  keyboardSet(b, -0.06, h + 0.004, d / 2 - 0.2, true);
  b.sphere(1, INK, { x: 0.26, y: h + 0.012, z: d / 2 - 0.18, sx: 0.03, sy: 0.014, sz: 0.05 }, 12, 6);
  // Headset no suporte, caneca e anotações.
  const hx = -w / 2 + 0.28;
  b.cyl(0.05, 0.05, 0.012, C.charcoal, { x: hx, y: h + 0.006, z: 0.12 }, 10);
  b.cyl(0.008, 0.008, 0.22, C.charcoal, { x: hx, y: h + 0.12, z: 0.12 }, 6);
  b.torus(0.075, 0.01, INK, { x: hx, y: h + 0.2, z: 0.12 }, Math.PI, 4, 10);
  for (const sx of [-1, 1]) b.cyl(0.035, 0.035, 0.03, INK, { x: hx + sx * 0.075, y: h + 0.2, z: 0.12, rz: Math.PI / 2 }, 10);
  mug(b, w / 2 - 0.2, h, d / 2 - 0.24, pick(MUG_COLORS, k.v));
  if (r() < 0.6) notebook(b, -w / 2 + 0.55, h, d / 2 - 0.26, 0.2, C.sageDeep);
}

// ─── estúdio ─────────────────────────────────────────────────────────────────

/** Tripé de 3 pernas abrindo do cubo em `hubY` até `spread` no piso. */
function tripod(b: GeoBuilder, hubY: number, spread: number, color: string, yaw = 0): void {
  for (let i = 0; i < 3; i++) {
    const a = yaw + (i / 3) * Math.PI * 2 + Math.PI / 2;
    const fx = Math.cos(a) * spread;
    const fz = Math.sin(a) * spread;
    stick(b, [0, hubY, 0], [fx, 0.012, fz], 0.013, 0.011, color);
    stick(b, [0, hubY * 0.35, 0], [fx * 0.62, hubY * 0.38, fz * 0.62], 0.006, 0.006, color, 5);
    b.sphere(0.018, INK, { x: fx, y: 0.012, z: fz }, 6, 4);
  }
  b.cyl(0.032, 0.038, 0.06, color, { y: hubY }, 10);
}

function studioCamera(k: Kit): void {
  const { b, ctx } = k;
  const hubY = 0.6;
  const headY = 1.1;
  tripod(b, hubY, 0.3, C.charcoal);
  b.cyl(0.018, 0.018, headY - hubY, C.steel, { y: (hubY + headY) / 2 }, 8);
  rbOn(b, 0.11, 0.06, 0.11, 0.015, '#2A2E2C', { y: headY });
  // Barra de pan para trás, com manopla.
  stick(b, [0.05, headY + 0.04, -0.03], [0.1, headY - 0.04, -0.27], 0.009, 0.009, C.charcoal);
  stick(b, [0.1, headY - 0.04, -0.27], [0.1, headY - 0.06, -0.33], 0.016, 0.016, INK);
  // Corpo, lente para +Z, alça e filete ouro.
  const camY = headY + 0.06;
  rbOn(b, 0.15, 0.16, 0.32, 0.025, '#1E2120', { y: camY, z: -0.01 });
  b.box(0.004, 0.02, 0.22, C.gold, { x: 0.077, y: camY + 0.1, z: -0.01 }, { grad: 0 });
  const ly = camY + 0.08;
  b.cyl(0.058, 0.052, 0.16, '#151716', { y: ly, z: 0.22, rx: Math.PI / 2 }, 14);
  b.cyl(0.066, 0.066, 0.025, '#2A2E2C', { y: ly, z: 0.305, rx: Math.PI / 2 }, 14);
  b.cyl(0.048, 0.048, 0.004, '#1E3A4A', { y: ly, z: 0.319, rx: Math.PI / 2 }, 14, { grad: 0 });
  b.box(0.03, 0.035, 0.18, INK, { y: camY + 0.18 });
  for (const zz of [-0.07, 0.08]) b.box(0.03, 0.03, 0.02, INK, { y: camY + 0.17, z: zz });
  // Monitor de retorno virado para o operador (-Z), num braço curto.
  stick(b, [-0.05, camY + 0.15, -0.06], [-0.1, camY + 0.17, -0.1], 0.006, 0.006, C.charcoal);
  b.push({ x: -0.1, y: camY + 0.17, z: -0.1, ry: Math.PI + 0.35 }, () => rb(b, 0.17, 0.11, 0.02, 0.008, INK, {}));
  const ret = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 0.085), screenMaterial(ctx.tex.logoMark(false)));
  place(ctx, ret, { x: -0.1 - Math.sin(0.35) * 0.011, y: camY + 0.17, z: -0.1 - Math.cos(0.35) * 0.011, ry: Math.PI + 0.35 });
  place(ctx, new THREE.Mesh(new THREE.SphereGeometry(0.014, 8, 6), extras(ctx.mats).tally), { y: camY + 0.17, z: 0.11 });
}

function ringLight(k: Kit): void {
  const { b, ctx, h } = k;
  const R = 0.2;
  const ringY = h - R - 0.16;
  const hubY = 0.45;
  tripod(b, hubY, 0.24, C.charcoal, Math.PI);
  b.cyl(0.014, 0.014, ringY - R - 0.06 - hubY, C.steel, { y: (hubY + ringY - R - 0.06) / 2 }, 8);
  // Garfo segurando o anel por baixo.
  stick(b, [0, ringY - R - 0.06, 0], [0, ringY - R + 0.01, 0], 0.012, 0.012, C.charcoal);
  b.torus(R, 0.032, '#2A2E2C', { y: ringY }, Math.PI * 2, 6, 28);
  b.cyl(0.02, 0.02, 0.05, C.gold, { y: ringY - R - 0.03 }, 8);
  place(ctx, new THREE.Mesh(new THREE.RingGeometry(R - 0.022, R + 0.022, 40), extras(ctx.mats).studioLight), { y: ringY, z: 0.034 });
  // Suporte de celular no centro.
  stick(b, [0, ringY - R + 0.02, 0], [0, ringY - 0.07, 0.02], 0.006, 0.006, C.charcoal);
  rb(b, 0.075, 0.14, 0.012, 0.012, INK, { y: ringY, z: 0.026 });
  ctx.registerLamp(new THREE.Vector3(0, ringY, 0.12), 0.9);
}

function podcastTable(k: Kit): void {
  const { b, w, d, h, ctx } = k;
  const top = '#2C2723';
  b.cyl(0.5, 0.5, 0.04, top, { y: h - 0.02, sx: w, sz: d }, 32);
  b.cyl(0.5, 0.5, 0.012, C.gold, { y: h - 0.046, sx: w + 0.008, sz: d + 0.008 }, 32);
  b.cyl(0.5, 0.5, 0.02, C.walnutDark, { y: h - 0.062, sx: w - 0.06, sz: d - 0.06 }, 24);
  for (const sx of [-1, 1]) {
    const x = sx * w * 0.22;
    b.cyl(0.04, 0.05, h - 0.07, C.charcoal, { x, y: (h - 0.07) / 2 }, 10);
    b.cyl(0.2, 0.22, 0.03, C.charcoal, { x, y: 0.015, sz: 0.8 }, 16);
  }
  const s = Math.min(w, d) * 0.32;
  place(ctx, new THREE.Mesh(new THREE.PlaneGeometry(s, s), printMaterial(ctx.tex.logoMark(true), { roughness: 0.6, transparent: true })), { y: h + 0.002, rx: -Math.PI / 2 }, true);

  // Um microfone e um fone para cada lugar (frente a frente em ±Z, virados para o centro).
  for (const sz of [-1, 1]) {
    const bx = -sz * 0.16;
    const bz = sz * (d / 2 - 0.2);
    b.cyl(0.05, 0.055, 0.015, C.charcoal, { x: bx, y: h + 0.0075, z: bz }, 12);
    stick(b, [bx, h + 0.015, bz], [bx, h + 0.17, bz], 0.008, 0.008, C.charcoal);
    stick(b, [bx, h + 0.17, bz], [bx * 0.4, h + 0.21, bz + sz * 0.08], 0.007, 0.007, C.charcoal);
    const m0: V3 = [bx * 0.4, h + 0.2, bz + sz * 0.07];
    const m1: V3 = [bx * 0.3, h + 0.25, bz + sz * 0.17];
    stick(b, m0, m1, 0.024, 0.026, '#1C1F1D', 12);
    b.torus(0.034, 0.005, C.gold, { x: (m0[0] + m1[0]) / 2, y: (m0[1] + m1[1]) / 2, z: (m0[2] + m1[2]) / 2, rx: Math.atan2(m1[2] - m0[2], m1[1] - m0[1]) - Math.PI / 2 }, Math.PI * 2, 4, 14);
    b.sphere(0.034, sz > 0 ? C.sageDeep : C.charcoal, { x: m1[0], y: m1[1] + 0.012, z: m1[2] + sz * 0.012 }, 10, 8);
    // Fone deitado na mesa.
    const fx = sz * 0.36;
    const fz = sz * (d / 2 - 0.16);
    b.torus(0.07, 0.009, INK, { x: fx, y: h + 0.012, z: fz, rx: -Math.PI / 2 }, Math.PI, 4, 10);
    for (const e of [-1, 1]) b.cyl(0.036, 0.036, 0.03, '#2A2E2C', { x: fx + e * 0.07, y: h + 0.015, z: fz }, 12);
  }
  // Mesa de som pequena na cabeceira.
  b.push({ x: w / 2 - 0.25, y: h, z: 0, ry: -Math.PI / 2 }, () => {
    b.box(0.24, 0.035, 0.13, C.charcoal, { y: 0.0175, rx: -0.12 });
    for (let i = 0; i < 4; i++) {
      b.cyl(0.008, 0.008, 0.014, i === 0 ? C.gold : C.creme, { x: -0.08 + i * 0.05, y: 0.04, z: -0.03 }, 6);
      b.box(0.008, 0.004, 0.04, C.steel, { x: -0.08 + i * 0.05, y: 0.038, z: 0.03 }, { grad: 0 });
    }
  });
  mug(b, -w / 2 + 0.24, h, 0.05, PORCELAIN, 0.9);
}

function backdrop(k: Kit): void {
  const { b, w, d, h, ctx } = k;
  const pz = -d / 2 + 0.06;
  for (const sx of [-1, 1]) {
    const x = sx * (w / 2 - 0.04);
    b.boxOn(0.07, 0.03, d, C.charcoal, { x });
    b.boxOn(0.04, h - 0.03, 0.04, C.charcoal, { x, y: 0.03, z: pz });
  }
  b.box(w, 0.04, 0.05, C.charcoal, { y: h - 0.02, z: pz });
  // Lona floresta com dobras verticais sutis e filete ouro na base.
  const pw = w - 0.12;
  const ph = h - 0.14;
  b.boxOn(pw, ph, 0.02, C.forest, { y: 0.08, z: pz }, { grad: 0.05 });
  const folds = Math.max(4, Math.round(pw / 0.32));
  for (let i = 0; i < folds; i++) {
    b.boxOn(pw / folds - 0.02, ph - 0.04, 0.006, shade(C.forest, i % 2 ? 0.04 : 0.07), { x: -pw / 2 + (i + 0.5) * (pw / folds), y: 0.1, z: pz + 0.012 }, { grad: 0.05 });
  }
  b.box(pw, 0.014, 0.006, C.gold, { y: 0.22, z: pz + 0.016 }, { grad: 0 });
  const signW = Math.min(1.5, pw * 0.6);
  const signH = signW / 2;
  const sy = h - 0.2 - signH / 2;
  const tex = ctx.tex.logoSign(ctx.companyName, true);
  place(ctx, new THREE.Mesh(new THREE.PlaneGeometry(signW, signH), printMaterial(tex, { roughness: 0.55, glow: 0.22 })), { y: sy, z: pz + 0.017 }, true);
}

function acousticPanel(k: Kit): void {
  const { b, w, d, h } = k;
  const mount = FURNITURE_SIZES.acousticPanel.mount ?? 1.0;
  const back = -d / 2;
  const cy = mount + h / 2;
  rb(b, w, h, 0.022, 0.006, C.forest, { y: cy, z: back + 0.011 });
  const base = k.tinted ? k.accent : C.sage;
  const tones = [base, mix(base, C.forest, 0.45), mix(base, C.forest, 0.7)];
  // Losangos em pirâmide (cone de 4 lados com a ponta para +Z), malha intercalada.
  const rr = 0.09;
  const z = back + 0.022 + 0.02;
  const fits = (x: number, y: number) => Math.abs(x) + rr <= w / 2 - 0.02 && Math.abs(y) + rr <= h / 2 - 0.02;
  for (let j = -6; j <= 6; j++) {
    for (let i = -8; i <= 8; i++) {
      const odd = (j & 1) !== 0;
      const x = i * rr * 2 + (odd ? rr : 0);
      const y = j * rr;
      if (!fits(x, y)) continue;
      const tone = tones[odd ? 2 : (i + (j >> 1)) & 1];
      b.cone(rr, 0.04, tone, { x, y: cy + y, z, rx: Math.PI / 2 }, 4, { grad: 0 });
    }
  }
  b.box(w - 0.04, 0.008, 0.006, C.gold, { y: cy - h / 2 + 0.01, z: back + 0.025 }, { grad: 0 });
}

// ─── auditório ───────────────────────────────────────────────────────────────

function stage(k: Kit): void {
  const { b, w, d, h } = k;
  rbOn(b, w, h - 0.012, d, 0.008, C.walnutDark);
  b.boxOn(w - 0.016, 0.012, d - 0.016, C.walnut, { y: h - 0.012 }, { grad: 0 });
  const planks = Math.max(3, Math.round(d / 0.2));
  for (let i = 1; i < planks; i++) b.box(w - 0.04, 0.002, 0.008, shade(C.walnut, -0.18), { y: h + 0.001, z: -d / 2 + (i * d) / planks }, { grad: 0 });
  // Filete ouro na quina da frente e das laterais.
  b.box(w, 0.012, 0.014, C.gold, { y: h - 0.006, z: d / 2 - 0.005 }, { grad: 0 });
  for (const sx of [-1, 1]) b.box(0.014, 0.012, d - 0.02, C.gold, { x: sx * (w / 2 - 0.005), y: h - 0.006, z: 0.0 }, { grad: 0 });
  b.box(w - 0.04, 0.006, 0.004, shade(C.gold, -0.1), { y: h * 0.35, z: d / 2 + 0.001 }, { grad: 0 });
  // Passadeira floresta no centro.
  b.box(w * 0.42, 0.004, d * 0.7, C.forest, { y: h + 0.002, z: 0.0 }, { grad: 0 });
  for (const sx of [-1, 1]) b.box(0.01, 0.0045, d * 0.7, C.gold, { x: sx * (w * 0.21 - 0.03), y: h + 0.0025 }, { grad: 0 });
}

function podium(k: Kit): void {
  const { b, w, d, h, ctx } = k;
  b.boxOn(w, 0.05, d, C.walnutDark);
  const bw = w - 0.06;
  const bd = d - 0.1;
  // Tampo inclinado para quem fala (-Z); o corpo acompanha a inclinação.
  const slope = Math.tan(0.2) * (bd / 2);
  const bodyGeo = profileSlab(
    [
      [-bd / 2, 0.05],
      [bd / 2, 0.05],
      [bd / 2, h - 0.1 + slope],
      [-bd / 2, h - 0.1 - slope],
    ],
    bw,
  );
  b.add(bodyGeo, C.walnut);
  bodyGeo.dispose();
  rb(b, w, 0.04, d, 0.012, C.walnutDark, { y: h - 0.08, rx: -0.2 });
  b.box(w - 0.02, 0.008, 0.008, C.gold, { y: h - 0.08 + Math.sin(0.2) * (d / 2), z: d / 2 * Math.cos(0.2) + 0.004 }, { grad: 0 });
  // Frente com painel floresta, moldura ouro e o Δ.
  const fz = bd / 2;
  const ph = (h - 0.17) * 0.6;
  const pcy = 0.05 + (h - 0.17) * 0.55;
  b.box(bw - 0.1, ph, 0.01, C.forest, { y: pcy, z: fz + 0.005 });
  for (const s of [-1, 1]) {
    b.box(bw - 0.08, 0.01, 0.006, C.gold, { y: pcy + s * (ph / 2 + 0.005), z: fz + 0.008 }, { grad: 0 });
    b.box(0.01, ph + 0.02, 0.006, C.gold, { x: s * ((bw - 0.08) / 2), y: pcy, z: fz + 0.008 }, { grad: 0 });
  }
  const ls = Math.min(bw - 0.16, ph - 0.06);
  place(ctx, new THREE.Mesh(new THREE.PlaneGeometry(ls, ls), printMaterial(ctx.tex.logoMark(true), { roughness: 0.5, glow: 0.25, transparent: true })), { y: pcy, z: fz + 0.0115 }, true);
  // Microfone de haste flexível voltado para quem fala e papéis no tampo.
  stick(b, [0.17, h - 0.07, -0.06], [0.17, h + 0.1, -0.11], 0.006, 0.006, C.charcoal);
  stick(b, [0.17, h + 0.1, -0.11], [0.15, h + 0.13, -0.2], 0.006, 0.005, C.charcoal);
  b.sphere(0.018, INK, { x: 0.15, y: h + 0.135, z: -0.21 }, 8, 6);
  b.box(0.21, 0.004, 0.28, PORCELAIN, { x: -0.06, y: h - 0.055, z: -0.02, rx: -0.2 }, { grad: 0 });
}

function auditoriumSeat(k: Kit): void {
  const { b } = k;
  const seatY = FURNITURE_SIZES.auditoriumSeat.seat ?? SEAT_Y;
  const fabric = k.tinted ? mix(k.accent, C.sageDeep, 0.35) : mix(C.sageDeep, C.sage, 0.25);
  const shell = shade(fabric, -0.3);
  for (const sx of [-1, 1]) {
    b.boxOn(0.04, 0.5, 0.44, C.charcoal, { x: sx * 0.255, z: -0.02 });
    rb(b, 0.06, 0.03, 0.42, 0.012, C.walnut, { x: sx * 0.255, y: 0.515, z: 0.0 });
  }
  rb(b, 0.46, 0.09, 0.42, 0.035, fabric, { y: seatY - 0.045, z: 0.05 });
  b.box(0.44, 0.03, 0.38, shell, { y: seatY - 0.105, z: 0.05 });
  rb(b, 0.46, 0.6, 0.1, 0.045, fabric, { y: seatY + 0.28, z: -0.17, rx: -0.1 });
  b.box(0.44, 0.56, 0.03, shell, { y: seatY + 0.27, z: -0.228, rx: -0.1 });
  b.box(0.08, 0.026, 0.006, C.gold, { y: seatY + 0.5, z: -0.27, rx: -0.1 }, { grad: 0 });
}

function projectionScreen(k: Kit): void {
  const { b, w, d, h, ctx, spec } = k;
  const mount = FURNITURE_SIZES.projectionScreen.mount ?? 0.55;
  const back = -d / 2;
  const top = mount + h;
  const caseH = 0.085;
  rb(b, w, caseH, d, 0.025, '#ECEAE4', { y: top - caseH / 2, z: back + d / 2 });
  for (const sx of [-1, 1]) b.box(0.03, caseH + 0.004, d + 0.004, C.charcoal, { x: sx * (w / 2 - 0.015), y: top - caseH / 2, z: back + d / 2 });
  // Lona com borda preta; a imagem ocupa a área útil em 16:9.
  const fTop = top - caseH - 0.01;
  const fBot = mount + 0.04;
  const fh = fTop - fBot;
  const ih = Math.min(fh - 0.08, ((w - 0.2) * 9) / 16);
  const iw = (ih * 16) / 9;
  const fw = iw + 0.08;
  const fcy = fBot + fh / 2;
  b.box(fw, fh, 0.004, '#151715', { y: fcy, z: back + 0.03 }, { grad: 0 });
  b.box(fw + 0.03, 0.026, 0.022, C.charcoal, { y: fBot - 0.008, z: back + 0.03 });
  b.box(0.06, 0.012, 0.012, C.gold, { y: fBot - 0.028, z: back + 0.035 }, { grad: 0 });
  const tex = ctx.tex.slides(spec.label ?? 'Treinamento Thribus');
  place(ctx, new THREE.Mesh(new THREE.PlaneGeometry(iw, ih), screenMaterial(tex)), { y: fcy, z: back + 0.034 });
}

// ─── sala de jogos ───────────────────────────────────────────────────────────

const BALL_COLORS = [C.goldBright, '#2F4A7A', '#C8452F', '#5E3D7A', '#E08A2E', C.sageDeep, '#8E3B2F', INK, MUSTARD] as const;

function poolTable(k: Kit): void {
  const { b, w, d, h, r } = k;
  const felt = k.tinted ? mix(k.accent, C.sageDeep, 0.25) : mix(C.sage, C.sageDeep, 0.4);
  const rail = 0.11;
  const railH = 0.05;
  const bedTop = h - railH + 0.014;
  const apronH = 0.15;
  const legH = h - railH - apronH;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = sx * (w / 2 - 0.22);
      const z = sz * (d / 2 - 0.2);
      rbOn(b, 0.15, legH, 0.15, 0.025, C.walnutDark, { x, z });
      b.box(0.17, 0.035, 0.17, C.walnut, { x, y: legH * 0.5, z });
      b.cyl(0.07, 0.08, 0.03, INK, { x, y: 0.015, z }, 10);
    }
  }
  rbOn(b, w - 0.1, apronH, d - 0.1, 0.015, C.walnut, { y: legH });
  for (const sz of [-1, 1]) b.box(w - 0.3, 0.012, 0.006, C.gold, { y: legH + apronH * 0.45, z: sz * ((d - 0.1) / 2 + 0.002) }, { grad: 0 });
  for (const sx of [-1, 1]) b.box(0.006, 0.012, d - 0.3, C.gold, { x: sx * ((w - 0.1) / 2 + 0.002), y: legH + apronH * 0.45 }, { grad: 0 });
  // Leito de feltro + bandas (tabelas) de madeira com cantoneira de feltro.
  b.boxOn(w - rail * 2 + 0.04, 0.03, d - rail * 2 + 0.04, felt, { y: bedTop - 0.03 }, { grad: 0 });
  for (const sz of [-1, 1]) {
    rbOn(b, w, railH, rail, 0.012, C.walnut, { y: h - railH, z: sz * (d / 2 - rail / 2) });
    b.box(w - rail * 2, 0.026, 0.026, shade(felt, -0.08), { y: bedTop + 0.013, z: sz * (d / 2 - rail - 0.01) });
  }
  for (const sx of [-1, 1]) {
    rbOn(b, rail, railH, d - rail * 2 + 0.002, 0.012, C.walnut, { x: sx * (w / 2 - rail / 2), y: h - railH });
    b.box(0.026, 0.026, d - rail * 2, shade(felt, -0.08), { x: sx * (w / 2 - rail - 0.01), y: bedTop + 0.013 });
  }
  // Marcadores ouro no topo das bandas.
  for (let i = 1; i < 8; i++) {
    if (i === 4) continue;
    for (const sz of [-1, 1]) b.box(0.016, 0.004, 0.016, C.goldBright, { x: -w / 2 + (i * w) / 8, y: h + 0.002, z: sz * (d / 2 - rail / 2), ry: Math.PI / 4 }, { grad: 0 });
  }
  for (let i = 1; i < 4; i++) {
    for (const sx of [-1, 1]) b.box(0.016, 0.004, 0.016, C.goldBright, { x: sx * (w / 2 - rail / 2), y: h + 0.002, z: -d / 2 + (i * d) / 4, ry: Math.PI / 4 }, { grad: 0 });
  }
  // Caçapas: 4 cantos + 2 no meio das bandas longas.
  const pockets: [number, number][] = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) pockets.push([sx * (w / 2 - rail * 0.7), sz * (d / 2 - rail * 0.7)]);
  for (const sz of [-1, 1]) pockets.push([0, sz * (d / 2 - rail * 0.7)]);
  for (const [x, z] of pockets) {
    b.cyl(0.072, 0.072, 0.004, C.gold, { x, y: h + 0.002, z }, 14, { grad: 0 });
    b.cyl(0.06, 0.06, 0.004, INK, { x, y: h + 0.0045, z }, 14, { grad: 0 });
    b.cyl(0.06, 0.04, 0.08, '#3A2A1E', { x, y: h - railH - 0.03, z }, 10);
  }
  // Bolas: branca na cabeceira e as demais meio espalhadas depois da tacada.
  const br = 0.028;
  const by = bedTop + br;
  b.sphere(br, PORCELAIN, { x: -w * 0.27, y: by, z: (r() - 0.5) * 0.2 }, 10, 8);
  const ax = w * 0.18;
  let n = 0;
  for (let row = 0; row < 4; row++) {
    for (let i = 0; i <= row; i++) {
      if (n >= BALL_COLORS.length) break;
      const scatter = r() < 0.45 ? 0.35 : 0.02;
      const x = ax + row * br * 1.75 + (r() - 0.5) * scatter;
      const z = (i - row / 2) * br * 2.02 + (r() - 0.5) * scatter;
      b.sphere(br, BALL_COLORS[(n + k.v) % BALL_COLORS.length], { x: Math.max(-w / 2 + rail + br, Math.min(w / 2 - rail - br, x)), y: by, z: Math.max(-d / 2 + rail + br, Math.min(d / 2 - rail - br, z)) }, 10, 8);
      n++;
    }
  }
  // Taco apoiado na banda do fundo e giz.
  const cz = -(d / 2 - rail / 2);
  const cy = h + 0.013;
  stick(b, [-w * 0.32, cy, cz], [-w * 0.32 + 0.55, cy, cz], 0.014, 0.011, C.walnutDark, 8);
  b.cyl(0.0115, 0.0115, 0.02, C.gold, { x: -w * 0.32 + 0.56, y: cy, z: cz, rz: Math.PI / 2 }, 8);
  stick(b, [-w * 0.32 + 0.57, cy, cz], [-w * 0.32 + 1.42, cy, cz], 0.011, 0.0065, C.oakLight, 8);
  b.cyl(0.0068, 0.0068, 0.012, C.creme, { x: -w * 0.32 + 1.428, y: cy, z: cz, rz: Math.PI / 2 }, 6);
  b.box(0.022, 0.02, 0.022, '#3E6E9E', { x: w / 2 - rail / 2, y: h + 0.01, z: d * 0.2 });
}

/** Barra fina entre dois pontos (x, y) num plano vertical de frente para +Z. */
function bar2d(g: GeoBuilder, x0: number, y0: number, x1: number, y1: number, t: number, color: string, z: number): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  g.box(Math.hypot(dx, dy) + t * 0.5, t, 0.001, color, { x: (x0 + x1) / 2, y: (y0 + y1) / 2, z, rz: Math.atan2(dy, dx) }, { grad: 0 });
}

/** Δ em contorno: base e laterais creme, ápice ouro (como a marca). */
function deltaGlyph(g: GeoBuilder, cx: number, cy: number, s: number, t: number, z: number, base: string = C.creme): void {
  const hgt = s * 0.87;
  const l: [number, number] = [cx - s / 2, cy - hgt / 2];
  const rgt: [number, number] = [cx + s / 2, cy - hgt / 2];
  const top: [number, number] = [cx, cy + hgt / 2];
  const k = 0.62;
  const ml: [number, number] = [l[0] + (top[0] - l[0]) * k, l[1] + (top[1] - l[1]) * k];
  const mr: [number, number] = [rgt[0] + (top[0] - rgt[0]) * k, rgt[1] + (top[1] - rgt[1]) * k];
  bar2d(g, l[0], l[1], rgt[0], rgt[1], t, base, z);
  bar2d(g, l[0], l[1], ml[0], ml[1], t, base, z);
  bar2d(g, rgt[0], rgt[1], mr[0], mr[1], t, base, z);
  bar2d(g, ml[0] + t * 0.3, ml[1] + t * 0.5, top[0], top[1], t, C.goldBright, z + 0.0015);
  bar2d(g, mr[0] - t * 0.3, mr[1] + t * 0.5, top[0], top[1], t, C.goldBright, z + 0.0015);
}

/** Lateral em perfil (pontos z, y) extrudada em X e centrada em x = 0. */
function profileSlab(pts: readonly (readonly [number, number])[], thickness: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false });
  g.rotateY(-Math.PI / 2);
  g.translate(thickness / 2, 0, 0);
  return g;
}

function arcadeCabinet(k: Kit): void {
  const { b, w, d, h, ctx, r } = k;
  const zs = d / 0.8;
  const ys = h / 1.8;
  const P = (z: number, y: number): [number, number] => [z * zs, y * ys];
  const profile = [P(-0.4, 0), P(0.3, 0), P(0.3, 0.62), P(0.4, 0.7), P(0.4, 0.77), P(0.16, 0.85), P(0.08, 1.42), P(0.26, 1.5), P(0.26, 1.8), P(-0.22, 1.8), P(-0.4, 1.52)];
  const sideT = 0.035;
  const bodyGeo = profileSlab(profile, w - sideT * 2);
  b.add(bodyGeo, '#22262A');
  bodyGeo.dispose();
  const sideGeo = profileSlab(profile, sideT);
  const sideColor = k.tinted ? mix(k.accent, C.forest, 0.55) : C.forest;
  for (const sx of [-1, 1]) b.add(sideGeo, sideColor, { x: sx * (w / 2 - sideT / 2) });
  sideGeo.dispose();

  // Arte lateral: faixas diagonais sage/ouro e um Δ em contorno.
  const sideBar = (x: number, z0: number, y0: number, z1: number, y1: number, t: number, color: string) => {
    const dz = z1 - z0;
    const dy = y1 - y0;
    b.box(0.004, Math.hypot(dz, dy), t, color, { x, y: (y0 + y1) / 2, z: (z0 + z1) / 2, rx: Math.atan2(dz, dy) }, { grad: 0 });
  };
  for (const sx of [-1, 1]) {
    const x = sx * (w / 2 + 0.002);
    const stripes = [C.sage, C.goldBright, C.sageBright];
    stripes.forEach((c, i) => sideBar(x, -0.34 * zs, (0.12 + i * 0.075) * ys, 0.22 * zs, (0.48 + i * 0.075) * ys, 0.035, c));
    const tz = -0.16 * zs;
    const ty = 1.12 * ys;
    const s = 0.24;
    const hh = s * 0.87;
    sideBar(x, tz - s / 2, ty - hh / 2, tz + s / 2, ty - hh / 2, 0.022, C.creme);
    sideBar(x, tz - s / 2, ty - hh / 2, tz - s * 0.19, ty + hh * 0.12, 0.022, C.creme);
    sideBar(x, tz + s / 2, ty - hh / 2, tz + s * 0.19, ty + hh * 0.12, 0.022, C.creme);
    sideBar(x, tz - s * 0.15, ty + hh * 0.17, tz, ty + hh / 2, 0.022, C.goldBright);
    sideBar(x, tz + s * 0.15, ty + hh * 0.17, tz, ty + hh / 2, 0.022, C.goldBright);
  }

  // Painel de controle inclinado: alavanca e botões.
  const [ez, ey] = P(0.4, 0.77);
  const [fz, fy] = P(0.16, 0.85);
  const tilt = Math.atan2(fy - ey, ez - fz);
  b.box(w, 0.014, 0.014, C.gold, { y: (P(0.4, 0.7)[1] + ey) / 2, z: ez + 0.005 }, { grad: 0 });
  b.push({ y: (ey + fy) / 2 + 0.002, z: (ez + fz) / 2, rx: tilt }, () => {
    b.box(w - sideT * 2 - 0.02, 0.006, Math.hypot(ez - fz, ey - fy) - 0.02, '#2C312E', {}, { grad: 0 });
    const jx = -w * 0.22;
    b.cyl(0.03, 0.032, 0.01, INK, { x: jx, y: 0.006 }, 12);
    b.cyl(0.006, 0.006, 0.07, C.steel, { x: jx, y: 0.04 }, 6);
    b.sphere(0.022, C.goldBright, { x: jx, y: 0.08 }, 10, 8);
    const btn = [C.sageBright, C.goldBright, C.creme, C.sage, TERRACOTTA, C.gold];
    for (let i = 0; i < 6; i++) {
      const bx = w * 0.02 + (i % 3) * 0.062;
      const bz = (i < 3 ? -0.035 : 0.03) + (i % 3) * -0.008;
      b.cyl(0.019, 0.019, 0.008, INK, { x: bx, y: 0.006, z: bz }, 12);
      b.cyl(0.015, 0.015, 0.014, btn[i], { x: bx, y: 0.012, z: bz }, 12);
    }
  });

  // Moldura da tela, porta de fichas, rodapé.
  const [gz, gy] = P(0.08, 1.42);
  const scz = (fz + gz) / 2;
  const scy = (fy + gy) / 2;
  const slant = -Math.atan2(fz - gz, gy - fy);
  const sh = Math.hypot(gz - fz, gy - fy) - 0.06;
  const sw = w - sideT * 2 - 0.08;
  b.push({ y: scy, z: scz, rx: slant }, () => b.box(w - sideT * 2, sh + 0.05, 0.012, INK, {}, { grad: 0 }));
  const [cz] = P(0.3, 0);
  rb(b, 0.2, 0.24, 0.012, 0.006, '#3A3F3C', { y: 0.38 * ys, z: cz + 0.006 });
  b.box(w - sideT * 2, 0.08, 0.01, INK, { y: 0.04, z: cz + 0.005 });
  const [hz, hy] = P(0.26, 1.5);
  const [, iy] = P(0.26, 1.8);
  const mH = iy - hy - 0.04;
  const mW = w - sideT * 2 - 0.02;
  const my = (hy + iy) / 2;
  b.box(w - sideT * 2, 0.012, 0.016, C.gold, { y: hy + 0.006, z: hz + 0.004 }, { grad: 0 });

  // Arte emissiva própria: Δ subindo por faixas, partículas e placar abstrato.
  glowMesh(ctx, extras(ctx.mats).glow, 'arcade-screen', (g) => {
    const L = 0.0015;
    g.push({ y: scy, z: scz, rx: slant }, () => {
      const z0 = 0.0075;
      g.box(sw, sh, 0.001, '#0A1A11', { z: z0 }, { grad: 0 });
      for (let i = 0; i < 5; i++) g.box(sw, sh * 0.06, 0.001, '#0F2618', { y: -sh / 2 + sh * (0.12 + i * 0.18), z: z0 + L }, { grad: 0 });
      g.box(sw * 0.9, 0.012, 0.001, C.sage, { y: -sh * 0.36, z: z0 + 2 * L }, { grad: 0 });
      for (let i = 0; i < 4; i++) g.box(sw * 0.16, 0.01, 0.001, i % 2 ? C.sageBright : C.gold, { x: -sw * 0.32 + i * sw * 0.21, y: -sh * 0.36 + 0.07 + (i % 2) * 0.05, z: z0 + 2 * L }, { grad: 0 });
      deltaGlyph(g, 0, -sh * 0.08, sh * 0.42, 0.018, z0 + 2 * L);
      g.box(0.026, 0.026, 0.001, C.goldBright, { y: sh * 0.24, z: z0 + 2 * L, rz: Math.PI / 4 }, { grad: 0 });
      for (let i = 0; i < 9; i++) {
        const px = (r() - 0.5) * sw * 0.86;
        const py = sh * (0.02 + r() * 0.36);
        if (Math.abs(px) < sh * 0.24 && py < sh * 0.14) continue;
        const ps = 0.012 + r() * 0.012;
        g.box(ps, ps, 0.001, pick([C.sageBright, C.goldBright, C.creme], i), { x: px, y: py, z: z0 + 2 * L }, { grad: 0 });
      }
      g.box(sw * 0.3, 0.016, 0.001, C.creme, { x: -sw * 0.3, y: sh * 0.43, z: z0 + 2 * L }, { grad: 0 });
      g.box(sw * 0.16, 0.016, 0.001, C.goldBright, { x: sw * 0.36, y: sh * 0.43, z: z0 + 2 * L }, { grad: 0 });
    });
    // Letreiro: faixas sage/ouro e o Δ.
    const zf = hz + 0.003;
    g.box(mW, mH, 0.001, '#173A22', { y: my, z: zf }, { grad: 0 });
    g.box(mW, mH * 0.14, 0.001, C.sage, { y: my - mH * 0.3, z: zf + L }, { grad: 0 });
    g.box(mW, mH * 0.06, 0.001, C.goldBright, { y: my - mH * 0.16, z: zf + L }, { grad: 0 });
    deltaGlyph(g, -mW * 0.28, my + mH * 0.1, mH * 0.5, 0.014, zf + L);
    g.box(mW * 0.36, mH * 0.12, 0.001, C.creme, { x: mW * 0.12, y: my + mH * 0.16, z: zf + L }, { grad: 0 });
    g.box(mW * 0.22, mH * 0.07, 0.001, C.sageBright, { x: mW * 0.05, y: my, z: zf + L }, { grad: 0 });
    // Fendas de ficha acesas.
    for (const sx of [-1, 1]) g.box(0.012, 0.045, 0.001, '#FFB340', { x: sx * 0.045, y: 0.42 * ys, z: cz + 0.0135 }, { grad: 0 });
  });
}

/** Controle de videogame deitado (alças para +Z). */
function gamepad(b: GeoBuilder, x: number, y: number, z: number, ry: number, color: string): void {
  b.push({ x, y, z, ry }, () => {
    rb(b, 0.13, 0.028, 0.07, 0.014, color, { y: 0.014 });
    for (const sx of [-1, 1]) b.sphere(0.03, color, { x: sx * 0.055, y: 0.014, z: 0.03, sx: 0.9, sy: 0.55, sz: 1.2 }, 8, 6);
    for (const sx of [-1, 1]) b.cyl(0.009, 0.009, 0.012, INK, { x: sx * 0.026, y: 0.032, z: 0.012 }, 8);
    b.cyl(0.005, 0.005, 0.004, C.gold, { x: 0.05, y: 0.03, z: -0.008 }, 6);
    b.cyl(0.005, 0.005, 0.004, C.sageBright, { x: 0.035, y: 0.03, z: -0.016 }, 6);
  });
}

function consoleStand(k: Kit): void {
  const { b, w, d, h, r } = k;
  const wood = k.v % 2 === 0 ? C.walnut : C.oak;
  const legH = 0.08;
  stubLegs(b, w, d, 0.07, legH, k.v % 2 === 0 ? C.gold : C.charcoal);
  rbOn(b, w, h - legH, d - 0.03, 0.012, wood, { y: legH, z: -0.015 });
  const fz = d / 2 - 0.029;
  const bodyH = h - legH;
  const cw = w / 3;
  // Nicho central aberto com caixas de jogo; portas ripadas nas laterais.
  b.box(cw - 0.04, bodyH - 0.06, 0.004, '#1E1914', { y: legH + bodyH / 2, z: fz });
  for (let i = 0; i < 7; i++) b.box(0.018, 0.14, 0.006, pick(BOOK_COLORS, k.v + i * 3), { x: -cw / 2 + 0.06 + i * 0.024, y: legH + 0.03 + 0.07, z: fz + 0.002 });
  for (const sx of [-1, 1]) {
    const cx = sx * cw;
    for (let i = 0; i < 6; i++) b.box(0.006, bodyH - 0.05, 0.004, shade(wood, -0.2), { x: cx - cw / 2 + 0.04 + i * ((cw - 0.08) / 5), y: legH + bodyH / 2, z: fz });
    b.box(0.1, 0.012, 0.016, C.gold, { x: cx - sx * (cw / 2 - 0.08), y: legH + bodyH * 0.7, z: fz + 0.008 });
  }
  // Em cima: console (forma própria), barra de som, controles e plantinha.
  rbOn(b, 0.34, 0.075, 0.24, 0.025, '#ECEAE4', { x: -0.32, y: h });
  b.box(0.3, 0.008, 0.2, INK, { x: -0.32, y: h + 0.079 }, { grad: 0 });
  b.box(0.26, 0.006, 0.004, C.sageBright, { x: -0.32, y: h + 0.03, z: 0.121 }, { grad: 0 });
  b.cyl(0.012, 0.012, 0.004, C.gold, { x: -0.18, y: h + 0.045, z: 0.121, rx: Math.PI / 2 }, 8);
  rbOn(b, 0.62, 0.06, 0.08, 0.025, C.charcoal, { x: 0.18, y: h, z: -d / 2 + 0.07 });
  gamepad(b, 0.12, h, 0.08, 0.3, '#2A2E2C');
  gamepad(b, 0.38, h, 0.06, -0.25, C.creme);
  sprig(b, r, w / 2 - 0.13, h, -0.02, 1.15, pick(POTS, k.v));
}

function dartboard(k: Kit): void {
  const { b, w, d, h } = k;
  const mount = FURNITURE_SIZES.dartboard.mount ?? 1.15;
  const back = -d / 2;
  const cy = mount + h / 2;
  rb(b, w, h, 0.02, 0.04, C.walnut, { y: cy, z: back + 0.01 });
  const R = Math.min(w, h) * 0.45;
  const face = back + 0.05;
  b.cyl(R, R, 0.03, '#1B1E1B', { y: cy, z: back + 0.035, rx: Math.PI / 2 }, 32);
  // Anéis em gomos alternados (20 setores), do maior para o menor.
  const layers: [number, string, string][] = [
    [R * 0.78, C.sage, C.gold],
    [R * 0.72, C.creme, INK],
    [R * 0.5, C.sage, C.gold],
    [R * 0.44, C.creme, INK],
  ];
  const seg = (Math.PI * 2) / 20;
  b.push({ y: cy, rx: Math.PI / 2 }, () => {
    layers.forEach(([rad, c0, c1], li) => {
      const wedge = new THREE.CylinderGeometry(rad, rad, 0.004, 2, 1, false, -seg / 2, seg);
      for (let i = 0; i < 20; i++) b.add(wedge, i % 2 ? c1 : c0, { y: face + 0.002 + li * 0.0015, ry: i * seg }, { grad: 0 });
      wedge.dispose();
    });
    b.cyl(R * 0.09, R * 0.09, 0.004, C.sage, { y: face + 0.0085 }, 16, { grad: 0 });
    b.cyl(R * 0.04, R * 0.04, 0.004, C.goldBright, { y: face + 0.01 }, 12, { grad: 0 });
    for (let i = 0; i < 20; i++) {
      const a = i * seg;
      b.box(0.006, 0.004, 0.018, C.creme, { x: Math.sin(a) * R * 0.89, y: face + 0.001, z: Math.cos(a) * R * 0.89, ry: a }, { grad: 0 });
    }
  });
  // Três dardos cravados.
  const darts: [number, number][] = [
    [0.03, 0.02],
    [-0.06, -0.05],
    [0.08, -0.09],
  ];
  darts.forEach(([dx, dy], i) => {
    const p0: V3 = [dx, cy + dy, face + 0.012];
    const p1: V3 = [dx + 0.008, cy + dy + 0.01, face + 0.075];
    stick(b, p0, p1, 0.002, 0.005, i === 1 ? C.gold : C.steel, 6);
    const fc = i === 0 ? C.sage : i === 1 ? C.goldBright : TERRACOTTA;
    b.box(0.03, 0.002, 0.035, fc, { x: p1[0], y: p1[1], z: p1[2] }, { grad: 0 });
    b.box(0.002, 0.03, 0.035, fc, { x: p1[0], y: p1[1], z: p1[2] }, { grad: 0 });
  });
}

// ─── copa ────────────────────────────────────────────────────────────────────

function microwave(k: Kit): void {
  const { b, w, d, h } = k;
  const y0 = FURNITURE_SIZES.microwave.mount ?? COUNTER_H;
  const body = k.v % 2 === 0 ? '#E9E5DA' : INOX;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.cyl(0.012, 0.012, 0.01, C.charcoal, { x: sx * (w / 2 - 0.05), y: y0 + 0.005, z: sz * (d / 2 - 0.05) }, 6);
  rbOn(b, w, h - 0.01, d - 0.03, 0.02, body, { y: y0 + 0.01, z: -0.015 });
  const fz = d / 2 - 0.029;
  const doorW = w * 0.68;
  const dx = -w / 2 + 0.02 + doorW / 2;
  const cy = y0 + 0.01 + (h - 0.01) / 2;
  rb(b, doorW, h - 0.05, 0.012, 0.01, '#1A1D1B', { x: dx, y: cy, z: fz });
  b.box(doorW - 0.08, h - 0.11, 0.004, '#2C3230', { x: dx, y: cy, z: fz + 0.006 }, { grad: 0 });
  b.box(0.014, h - 0.09, 0.02, C.gold, { x: dx + doorW / 2 - 0.03, y: cy, z: fz + 0.012 });
  // Painel: visor e teclas.
  const px = w / 2 - (w - doorW - 0.04) / 2 - 0.01;
  b.box(0.1, 0.032, 0.004, '#101311', { x: px, y: cy + 0.08, z: fz }, { grad: 0 });
  b.box(0.06, 0.012, 0.002, C.sageBright, { x: px, y: cy + 0.08, z: fz + 0.003 }, { grad: 0 });
  for (let i = 0; i < 6; i++) b.box(0.026, 0.016, 0.004, '#B9B6AE', { x: px - 0.028 + (i % 2) * 0.056 * 0.98, y: cy + 0.03 - Math.floor(i / 2) * 0.03, z: fz }, { grad: 0 });
  b.cyl(0.022, 0.022, 0.01, C.charcoal, { x: px, y: cy - 0.075, z: fz + 0.004, rx: Math.PI / 2 }, 12);
}

// ─── andares: escada, casinha da escada e laje ───────────────────────────────

/** Quadrilátero plano a partir de 4 cantos locais (vidro inclinado do guarda-corpo). */
function quadPanel(ctx: FurnitureContext, mat: THREE.Material, pts: readonly [V3, V3, V3, V3]): void {
  const [a, b, c, d] = pts;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c, ...a, ...c, ...d], 3));
  geo.computeVertexNormals();
  place(ctx, new THREE.Mesh(geo, mat), {});
}

/** Lance da escada: s = distância em planta a partir do pé do lance, y = altura. */
interface Flight {
  /** Centro da pista em X local. */
  x: number;
  /** +1 sobe para +Z, -1 sobe para -Z. */
  dir: number;
  len: number;
  rise: number;
}

function flightZ(f: Flight, s: number): number {
  return f.dir * (s - f.len / 2);
}

/** Perfil (s, y) do lance virado para o eixo Z local, extrudado em X com a espessura dada. */
function flightSlab(f: Flight, pts: readonly (readonly [number, number])[], thickness: number): THREE.BufferGeometry {
  return profileSlab(
    pts.map(([s, y]) => [flightZ(f, s), y] as const),
    thickness,
  );
}

/**
 * Escada de um lance por andar (núcleo em U: duas pistas lado a lado em X, comprimento em Z).
 * Convenção local: variant 0 (térreo) = lance na pista -X subindo de z = -d/2 (piso) a z = +d/2
 * (piso do andar de cima), com fechamento (depósito) na pista +X, sob o lance de cima; variant 1
 * = lance na pista +X subindo de z = +d/2 a z = -d/2, e a pista -X fica livre (é o vão).
 * variant + 2 espelha as pistas. O world ajusta rot/variant a partir de plan.stairs para o
 * desenho coincidir com o caminho da simulação. Degraus de carvalho sobre vigas grafite,
 * corrimão ouro e guarda-corpo de vidro no lado aberto.
 */
function stairs(k: Kit): void {
  const { b, w, d, h, ctx } = k;
  const upper = k.v % 2 === 1;
  const mirror = Math.floor(k.v / 2) % 2 === 1;
  const side = (upper ? 1 : -1) * (mirror ? -1 : 1);
  const lane = w / 2;
  const f: Flight = { x: (side * lane) / 2, dir: upper ? -1 : 1, len: d, rise: h };
  const n = Math.max(8, Math.round(h / 0.17));
  const rise = h / n;
  const run = d / n;
  const slope = h / d;
  const cosA = d / Math.hypot(d, h);
  const treadW = lane - 0.16;
  const stringerT = 0.06;
  const depthV = 0.26 / cosA;
  const lip = 0.06;
  // O topo do lance fica rente ao piso de cima: recua alguns milímetros para não brigar com ele.
  const topY = h - 0.006;
  const flat = { grad: 0 };

  // Degraus (espelho aberto) com faixa escura no bocel.
  for (let i = 0; i < n; i++) {
    const top = Math.min(topY, (i + 1) * rise);
    const z = flightZ(f, (i + 0.5) * run);
    const tone = i % 2 === 0 ? C.oak : shade(C.oak, -0.05);
    rb(b, treadW, 0.045, run + 0.03, 0.008, tone, { x: f.x, y: top - 0.0225, z });
    b.box(treadW - 0.02, 0.006, 0.03, shade(C.oak, -0.32), { x: f.x, y: top + 0.001, z: flightZ(f, i * run + 0.02) }, flat);
  }

  // Vigas laterais grafite acompanhando a inclinação (topo um pouco acima da linha dos degraus).
  const s3 = Math.min(d, (topY - lip) / slope);
  const s6 = Math.max(0, (depthV - lip) / slope);
  const lowEnd = Math.max(0, h - depthV + lip);
  const stringer: [number, number][] = [
    [0, 0],
    [0, lip],
    [s3, topY],
    [d, topY],
    [d, lowEnd],
    [s6, 0],
  ];
  const sGeo = flightSlab(f, stringer, stringerT);
  for (const sx of [-1, 1]) b.add(sGeo, C.charcoal, { x: f.x + sx * (treadW / 2 + stringerT / 2) }, { grad: 0.05 });
  sGeo.dispose();

  // Lado aberto: no térreo é a borda de fora da pista; no andar de cima, a borda do vão.
  const edge = treadW / 2 + stringerT / 2;
  const openX = upper ? f.x - side * edge : f.x + side * edge;

  // Fechamento creme sob a viga do lado aberto: o lance lê como um volume sólido.
  if (lowEnd > 0.1) {
    const pGeo = flightSlab(
      f,
      [
        [s6, 0],
        [d, lowEnd],
        [d, 0],
      ],
      0.05,
    );
    b.add(pGeo, C.cremeWarm, { x: openX }, { grad: 0.12 });
    pGeo.dispose();
    const kick = 0.08;
    const baseGeo = flightSlab(
      f,
      [
        [s6, 0],
        [d, 0],
        [d, kick],
        [Math.min(d, s6 + kick / slope), kick],
      ],
      0.06,
    );
    b.add(baseGeo, C.baseboard, { x: openX }, flat);
    baseGeo.dispose();
  }

  // Guarda-corpo de vidro com montantes e corrimão ouro sobre a viga do lado aberto.
  const g0 = lip + 0.05;
  const g1 = 0.88;
  const s0 = 0.12;
  const s1 = d - 0.05;
  const P = (s: number, dy: number): V3 => [openX, slope * s + dy, flightZ(f, s)];
  quadPanel(ctx, ctx.mats.glass, [P(s0, g0), P(s1, g0), P(s1, g1), P(s0, g1)]);
  const posts = Math.max(2, Math.round((s1 - s0) / 1.5));
  const postH = g1 + 0.02 - lip;
  for (let i = 0; i <= posts; i++) {
    const s = s0 + ((s1 - s0) * i) / posts;
    b.box(0.04, postH, 0.04, C.charcoal, { x: openX, y: slope * s + lip + postH / 2, z: flightZ(f, s) });
  }
  const r0 = P(0.04, g1 + 0.04);
  const r1 = P(d - 0.03, g1 + 0.04);
  stick(b, r0, r1, 0.024, 0.024, C.gold, 8);
  b.sphere(0.034, C.goldBright, { x: r0[0], y: r0[1], z: r0[2] }, 10, 8);
  b.box(0.05, g1 + 0.06, 0.05, C.charcoal, { x: openX, y: (g1 + 0.06) / 2, z: flightZ(f, 0.04) });

  // Corrimão de parede ouro em mãos-francesas: no térreo preso ao depósito, em cima à parede.
  const railX = upper ? f.x + side * (treadW / 2 - 0.06) : f.x - side * (treadW / 2 - 0.06);
  const faceX = upper ? side * (w / 2 - 0.02) : -side * 0.02;
  const H = (s: number): V3 => [railX, slope * s + 0.86, flightZ(f, s)];
  stick(b, H(0.3), H(d - 0.3), 0.02, 0.02, C.gold, 8);
  for (const s of [0.5, d / 2, d - 0.5]) stick(b, H(s), [faceX, slope * s + 0.82, flightZ(f, s)], 0.008, 0.008, C.gold, 5);

  if (upper) return;

  // Térreo: depósito fechado na outra pista, sob o lance de cima. Sobe até o piso de cima (o vão
  // da escada no andar de cima deixa ver o topo): parede creme e, no alto, a laje em concreto.
  const cx = -side * (lane / 2);
  const cw = lane - 0.04;
  const slabT = Math.min(0.2, h * 0.1);
  const ch = Math.max(1.8, topY - slabT);
  b.boxOn(cw, ch, d, C.wall, { x: cx }, { grad: 0.08 });
  b.boxOn(cw, topY - ch, d, C.concreteLight, { x: cx, y: ch }, { grad: 0.1 });
  b.box(cw + 0.024, 0.1, d + 0.024, C.baseboard, { x: cx, y: 0.05 }, flat);
  b.box(cw + 0.01, 0.014, d + 0.01, C.gold, { x: cx, y: ch - 0.03 }, flat);
  // Porta do depósito no pé da escada, com puxador ouro (rente à face do depósito).
  const out = -f.dir;
  const faceZ = flightZ(f, 0);
  const dw = Math.min(0.8, cw - 0.3);
  const dh = Math.min(2.0, ch - 0.3);
  b.box(dw + 0.1, dh + 0.05, 0.02, C.frame, { x: cx, y: (dh + 0.05) / 2, z: faceZ + out * 0.01 });
  b.box(dw, dh, 0.012, shade(C.wall, -0.04), { x: cx, y: dh / 2, z: faceZ + out * 0.02 });
  b.box(0.02, 0.24, 0.016, C.gold, { x: cx + side * (dw / 2 - 0.09), y: 1.0, z: faceZ + out * 0.032 });
}

/**
 * Casinha da escada na laje: paredes creme com rodapé grafite, laje plana com beiral e filete
 * ouro, e um vão largo de porta na frente (+Z) com as duas folhas de vidro abertas para dentro
 * (qualquer pista sai por ele). Arandelas acesas à noite ao lado da porta. Tudo dentro de w x d:
 * o corpo recua `inset` e o beiral vai até a borda.
 */
function stairHouse(k: Kit): void {
  const { b, w, d, h, ctx } = k;
  const inset = 0.1;
  const t = 0.18;
  const roofT = 0.2;
  const wallH = h - roofT;
  const bw = w - 2 * inset;
  const front = d / 2 - inset;
  const back = -d / 2 + inset;
  const flat = { grad: 0 };
  const doorW = Math.min(2.2, bw - 2 * t - 0.3);
  const doorH = Math.min(2.05, wallH - 0.25);
  const pier = (bw - doorW) / 2;

  // Paredes: fundo, laterais e os dois pilares + verga da frente.
  b.boxOn(bw, wallH, t, C.wall, { z: back + t / 2 }, { grad: 0.08 });
  for (const sx of [-1, 1]) b.boxOn(t, wallH, front - back - 2 * t, C.wall, { x: sx * (bw / 2 - t / 2), z: (front + back) / 2 }, { grad: 0.08 });
  for (const sx of [-1, 1]) b.boxOn(pier, wallH, t, C.wall, { x: sx * (bw / 2 - pier / 2), z: front - t / 2 }, { grad: 0.08 });
  b.box(doorW, wallH - doorH, t, C.wall, { y: doorH + (wallH - doorH) / 2, z: front - t / 2 });
  // Rodapé grafite por fora.
  b.box(bw + 0.024, 0.1, 0.012, C.baseboard, { y: 0.05, z: back - 0.006 }, flat);
  for (const sx of [-1, 1]) {
    b.box(0.012, 0.1, front - back, C.baseboard, { x: sx * (bw / 2 + 0.006), y: 0.05, z: (front + back) / 2 }, flat);
    b.box(pier + 0.012, 0.1, 0.012, C.baseboard, { x: sx * (bw / 2 - pier / 2 + 0.006), y: 0.05, z: front + 0.006 }, flat);
  }

  // Laje com beiral e filete ouro.
  b.box(w, roofT, d, '#3A3F3A', { y: wallH + roofT / 2 }, { grad: 0.1 });
  b.box(w - 0.3, 0.02, d - 0.3, '#9A9E96', { y: h + 0.01 }, flat);
  // Filete ouro na borda do beiral, saliente (não fica no mesmo plano das faces da laje).
  const fy = wallH + roofT - 0.03;
  b.box(w + 0.02, 0.014, 0.012, C.gold, { y: fy, z: d / 2 + 0.004 }, flat);
  for (const sx of [-1, 1]) b.box(0.012, 0.014, d + 0.02, C.gold, { x: sx * (w / 2 + 0.004), y: fy }, flat);

  // Batentes e soleira da porta.
  const fd = t + 0.03;
  for (const sx of [-1, 1]) b.boxOn(0.06, doorH, fd, C.frame, { x: sx * (doorW / 2 - 0.03), z: front - t / 2 });
  b.box(doorW, 0.06, fd, C.frame, { y: doorH - 0.03, z: front - t / 2 });
  b.boxOn(doorW, 0.012, fd, C.gold, { z: front - t / 2 }, flat);

  // Folhas de vidro abertas para dentro, encostadas nas laterais.
  const leaf = doorW / 2 - 0.06;
  for (const sx of [-1, 1]) {
    const x = sx * (doorW / 2 - 0.06);
    const z = front - t - leaf / 2 - 0.02;
    b.boxOn(0.045, doorH - 0.08, leaf, C.frame, { x, z });
    b.box(0.03, 0.3, 0.02, C.gold, { x: x - sx * 0.03, y: 1.0, z: z + leaf / 2 - 0.08 });
    place(ctx, new THREE.Mesh(new THREE.PlaneGeometry(leaf - 0.1, doorH - 0.26), ctx.mats.glass), { x: x - sx * 0.025, y: (doorH - 0.08) / 2, z, ry: Math.PI / 2 });
  }

  // Interior escuro: pela porta só se vê o começo da descida.
  const inW = bw - 2 * t;
  b.box(inW, 0.01, front - back - 2 * t, '#2A2D29', { y: 0.005, z: (front + back) / 2 }, flat);
  for (let i = 0; i < 4; i++) {
    b.box(inW - 0.2, 0.012, 0.3, shade(C.oak, -0.35 - i * 0.12), { y: 0.008, z: front - t - 0.9 - i * 0.3 }, flat);
  }

  // Arandelas ao lado da porta.
  for (const sx of [-1, 1]) {
    const x = sx * (doorW / 2 + pier / 2);
    rb(b, 0.1, 0.22, 0.06, 0.02, C.charcoal, { x, y: 1.85, z: front + 0.03 });
    place(ctx, new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.16, 0.02), ctx.mats.lampGlow), { x, y: 1.85, z: front + 0.065 });
    ctx.registerLamp(new THREE.Vector3(x, 1.85, front + 0.3), 1.1);
  }
}

/** Guarda-corpo de vidro: perfil de base grafite, montantes e corrimão com filete ouro. Comprimento = size.w. */
function railing(k: Kit): void {
  const { b, w, h, ctx } = k;
  const base = 0.07;
  const cap = 0.04;
  const flat = { grad: 0 };
  b.boxOn(w, base, 0.08, C.charcoal);
  b.box(w, 0.006, 0.086, shade(C.charcoal, 0.15), { y: base - 0.003 }, flat);
  const n = Math.max(1, Math.ceil(w / 1.25));
  for (let i = 0; i <= n; i++) {
    const x = Math.max(-w / 2 + 0.025, Math.min(w / 2 - 0.025, -w / 2 + (w * i) / n));
    b.boxOn(0.04, h - cap - base, 0.04, C.charcoal, { x, y: base });
  }
  rb(b, w, cap, 0.06, 0.012, C.charcoal, { y: h - cap / 2 });
  // Filete ouro embutido no topo do corrimão (sobressai 4 mm: sem brigar com a face de cima).
  b.box(w - 0.01, 0.008, 0.02, C.gold, { y: h }, flat);
  place(ctx, new THREE.Mesh(new THREE.PlaneGeometry(Math.max(0.05, w - 0.04), h - cap - base - 0.02), ctx.mats.glass), { y: base + (h - cap - base) / 2 });
}

/** Balcão de bar da laje: frente ripada com o Δ, tampo de mármore, apoio de pés ouro e garrafas atrás. */
function barCounter(k: Kit): void {
  const { b, w, d, h, r } = k;
  const top = 0.05;
  const over = 0.14;
  const bodyD = d - over;
  const bodyZ = -over / 2;
  const bodyH = h - top;
  const wood = C.walnut;
  const flat = { grad: 0 };
  b.boxOn(w - 0.08, 0.1, bodyD - 0.08, C.charcoal, { z: bodyZ });
  rbOn(b, w, bodyH - 0.1, bodyD, 0.01, shade(wood, -0.08), { y: 0.1, z: bodyZ });
  // Ripado vertical na frente (+Z) e faixa floresta com filete ouro no alto.
  const fz = bodyZ + bodyD / 2;
  const slats = Math.max(6, Math.round((w - 0.06) / 0.075));
  const sw = (w - 0.06) / slats;
  for (let i = 0; i < slats; i++) {
    b.box(sw - 0.014, bodyH - 0.3, 0.022, i % 2 ? C.oak : shade(C.oak, -0.06), { x: -w / 2 + 0.03 + sw * (i + 0.5), y: 0.1 + (bodyH - 0.3) / 2 + 0.02, z: fz + 0.011 });
  }
  b.box(w, 0.13, 0.026, C.forest, { y: bodyH - 0.09, z: fz + 0.013 });
  b.box(w + 0.004, 0.01, 0.03, C.gold, { y: bodyH - 0.155, z: fz + 0.014 }, flat);
  b.push({ z: fz + 0.03 }, () => deltaGlyph(b, 0, bodyH - 0.09, 0.09, 0.012, 0));
  // Apoio de pés ouro sobre mãos-francesas.
  const railZ = fz + 0.12;
  stick(b, [-w / 2 + 0.12, 0.2, railZ], [w / 2 - 0.12, 0.2, railZ], 0.018, 0.018, C.gold, 8);
  for (const x of [-w / 2 + 0.2, 0, w / 2 - 0.2]) stick(b, [x, 0.2, railZ], [x, 0.2, fz + 0.02], 0.01, 0.01, C.gold, 5);
  // Tampo de mármore com quina ouro na frente.
  b.boxOn(w + 0.04, top, d, C.marble, { y: h - top }, { grad: 0.04 });
  b.box(w + 0.04, 0.012, 0.012, C.gold, { y: h - top / 2, z: d / 2 + 0.006 }, flat);
  // Lado de trás: degrau de nogueira sobre o tampo com garrafas.
  const ledgeH = 0.06;
  const ledgeZ = -d / 2 + 0.09;
  rbOn(b, w - 0.1, ledgeH, 0.15, 0.01, C.walnutDark, { y: h, z: ledgeZ });
  const bottles = ['#6E3B1F', '#2F5A35', '#C9D6D0', '#7A2E2A', MUSTARD, '#3A4A5E'];
  const nb = Math.max(4, Math.round(w / 0.28));
  for (let i = 0; i < nb; i++) {
    const x = -w / 2 + 0.18 + ((w - 0.36) * i) / Math.max(1, nb - 1);
    const bh = 0.16 + r() * 0.08;
    const col = pick(bottles, i + k.v);
    const y0 = h + ledgeH;
    b.cyl(0.032, 0.034, bh, col, { x, y: y0 + bh / 2, z: ledgeZ }, 8);
    b.cyl(0.011, 0.014, 0.07, col, { x, y: y0 + bh + 0.035, z: ledgeZ }, 6);
  }
  // Bandeja com copos, planta e luminária no tampo.
  b.box(0.32, 0.012, 0.2, C.walnutDark, { x: -w / 2 + 0.35, y: h + 0.006, z: -0.05 }, flat);
  for (let i = 0; i < 3; i++) b.cyl(0.028, 0.022, 0.11, '#D9E6E0', { x: -w / 2 + 0.26 + i * 0.09, y: h + 0.067, z: -0.05 }, 8);
  sprig(b, r, w / 2 - 0.55, h, -0.08, 1.1, pick(POTS, k.v));
  tableLamp(k, w / 2 - 0.22, h, -0.1, C.creme);
}

/** Guarda-sol: base pesada, haste, lona em gomos creme/sage com babado e ponteira ouro. */
function parasol(k: Kit): void {
  const { b, w, h } = k;
  const R = Math.min(w, k.d) / 2;
  const tip = h - 0.06;
  const rimY = h - 0.52;
  const panels = 8;
  const fabricA = C.creme;
  const fabricB = k.tinted ? k.accent : C.sage;
  b.cyl(0.2, 0.24, 0.05, C.charcoal, { y: 0.025 }, 16);
  b.cyl(0.05, 0.07, 0.08, C.charcoal, { y: 0.09 }, 10);
  b.cyl(0.024, 0.024, tip - 0.1, C.walnut, { y: 0.1 + (tip - 0.1) / 2 }, 8);
  b.cyl(0.032, 0.032, 0.1, C.gold, { y: 1.05 }, 10);
  stick(b, [0.03, 1.08, 0], [0.12, 1.02, 0], 0.008, 0.008, C.gold, 5);
  // Gomos: cada um é uma fatia de cone (com fundo) para projetar sombra.
  for (let i = 0; i < panels; i++) {
    const t0 = (i / panels) * Math.PI * 2;
    const g = new THREE.ConeGeometry(R, tip - rimY, 2, 1, false, t0, (Math.PI * 2) / panels);
    b.add(g, i % 2 === 0 ? fabricA : fabricB, { y: rimY + (tip - rimY) / 2 }, { grad: 0.06 });
    g.dispose();
    // Babado na borda.
    const tm = t0 + Math.PI / panels;
    const chord = 2 * R * Math.sin(Math.PI / panels);
    b.box(chord, 0.09, 0.012, i % 2 === 0 ? fabricB : fabricA, { x: Math.sin(tm) * R * Math.cos(Math.PI / panels), y: rimY - 0.045, z: Math.cos(tm) * R * Math.cos(Math.PI / panels), ry: tm }, { grad: 0 });
    // Varetas por baixo.
    const rx = Math.sin(t0) * R * 0.96;
    const rz = Math.cos(t0) * R * 0.96;
    stick(b, [0, rimY - 0.32, 0], [rx, rimY + 0.01, rz], 0.007, 0.007, C.walnutDark, 4);
  }
  b.sphere(0.045, C.goldBright, { y: tip + 0.02 }, 10, 8);
  b.cone(0.03, 0.08, C.gold, { y: tip + 0.08 }, 8);
}

/** Floreira retangular (madeira, concreto ou aço corten) com capins, arbustos e flores. */
function planter(k: Kit): void {
  const { b, w, d, h, r } = k;
  const kind = k.v % 3;
  const flat = { grad: 0 };
  // Corpo até h - rimH; por cima, moldura (4 réguas) e a terra por dentro dela.
  const rimH = 0.03;
  const bodyH = h - rimH;
  let rim: string;
  if (kind === 0) {
    const slats = Math.max(3, Math.round(bodyH / 0.12));
    const sh = bodyH / slats;
    for (let i = 0; i < slats; i++) {
      rb(b, w, sh - 0.012, d, 0.01, i % 2 ? C.deck : shade(C.deck, -0.08), { y: sh * (i + 0.5) });
    }
    rim = shade(C.deck, 0.06);
  } else if (kind === 1) {
    rbOn(b, w, bodyH, d, 0.03, C.concreteLight, {}, 2);
    b.box(w + 0.006, 0.012, d + 0.006, C.gold, { y: bodyH - 0.04 }, flat);
    rim = C.concreteLight;
  } else {
    b.boxOn(w, bodyH, d, '#8A4B2A', {}, { grad: 0.18 });
    rim = '#6F3A20';
  }
  const rw = 0.045;
  for (const sz of [-1, 1]) b.boxOn(w + 0.02, rimH, rw, rim, { y: bodyH, z: sz * (d / 2 + 0.01 - rw / 2) }, flat);
  for (const sx of [-1, 1]) b.boxOn(rw, rimH, d + 0.02 - 2 * rw, rim, { x: sx * (w / 2 + 0.01 - rw / 2), y: bodyH }, flat);
  b.boxOn(w - 2 * rw + 0.02, rimH * 0.6, d - 2 * rw + 0.02, SOIL, { y: bodyH }, flat);
  // Capins em tufos, arbustos e flores ao longo da floreira.
  const spots = Math.max(2, Math.round(w / 0.38));
  const grass = ['#8A9A5B', OLIVE, '#B8A86A', C.foliageLight];
  for (let i = 0; i < spots; i++) {
    const x = -w / 2 + (w * (i + 0.5)) / spots + (r() - 0.5) * 0.06;
    const z = (r() - 0.5) * (d - 0.2);
    if ((i + k.v) % 3 === 1) {
      b.ico(0.13 + r() * 0.05, pick(LEAF, i + k.v), { x, y: h + 0.1, z, sy: 0.85, ry: r() * 3 });
      b.ico(0.09, pick(LEAF, i + 1), { x: x + 0.07, y: h + 0.17, z: z * 0.5 });
    } else {
      const col = pick(grass, i + k.v);
      for (let j = 0; j < 5; j++) {
        const a = (j / 5) * Math.PI * 2 + r();
        const bh = 0.28 + r() * 0.2;
        b.cone(0.022, bh, col, { x: x + Math.cos(a) * 0.035, y: h + bh / 2 - 0.02, z: z + Math.sin(a) * 0.035, rx: Math.sin(a) * 0.25, rz: -Math.cos(a) * 0.25 }, 4);
      }
    }
    if (r() < 0.5) {
      const flower = pick([C.creme, MUSTARD, '#D98FA0', '#E8E1F0'], i + k.v);
      b.sphere(0.032, flower, { x: x + 0.05, y: h + 0.22 + r() * 0.08, z: z - 0.04 }, 6, 4);
    }
  }
}

// ─── heliponto ───────────────────────────────────────────────────────────────
// Helicóptero executivo bimotor (arte própria, sem marcas de fabricante nem matrícula): preto
// brilhante, vidros fumê, fenestron na cauda, esquis e rotor de 5 pás parado. Só o Δ ouro da
// Thribus na deriva. Referencial: nariz para +Z, origem no meio do comprimento, no piso.

const HALF_PI = Math.PI / 2;
const HELI_PAINT = '#111315';
const HELI_SEAM = '#2C3034';
const HELI_METAL = '#2B2D30';
const HELI_SKID = '#1E2022';
const HELI_YELLOW = '#E3B23C';
const SIGNAL_GREEN = '#47E07B';
const SIGNAL_RED = '#FF3B30';
const SIGNAL_WHITE = '#FFF4DC';

/** Seção do casco: [z, meia largura, base, topo, expoente da superelipse (2 = elipse, maior = mais quadrada)]. */
type HullStation = readonly [number, number, number, number, number];

interface HullSec {
  hw: number;
  yc: number;
  hh: number;
  n: number;
}

type Hull = (z: number) => HullSec;

/** Fuselagem + cone de cauda, do fim do cone (dentro do fenestron) à ponta do nariz. */
const HELI_BODY: readonly HullStation[] = [
  [-5.22, 0.16, 2.14, 2.48, 2.0],
  [-4.4, 0.19, 2.1, 2.49, 2.0],
  [-3.4, 0.23, 2.05, 2.5, 2.1],
  [-2.5, 0.29, 1.98, 2.52, 2.2],
  [-1.9, 0.42, 1.74, 2.55, 2.4],
  [-1.3, 0.62, 1.34, 2.6, 2.7],
  [-0.6, 0.85, 0.94, 2.63, 3.0],
  [0.2, 0.96, 0.72, 2.65, 3.2],
  [1.2, 0.98, 0.66, 2.66, 3.2],
  [2.6, 0.98, 0.64, 2.66, 3.2],
  [3.8, 0.97, 0.64, 2.62, 3.0],
  [4.6, 0.93, 0.66, 2.52, 2.8],
  [5.3, 0.84, 0.72, 2.3, 2.6],
  [5.8, 0.66, 0.82, 2.0, 2.4],
  [6.12, 0.4, 0.98, 1.68, 2.2],
  [6.26, 0.18, 1.12, 1.46, 2.0],
  [6.3, 0, 1.27, 1.29, 2.0],
];

/** Carenagem dos motores sobre a cabine (a base fica dentro da fuselagem). */
const HELI_COWL: readonly HullStation[] = [
  [-3.1, 0.02, 2.4, 2.46, 2.0],
  [-2.8, 0.16, 2.4, 2.6, 2.2],
  [-2.2, 0.3, 2.41, 2.76, 2.4],
  [-1.5, 0.48, 2.42, 2.93, 2.6],
  [-0.7, 0.64, 2.44, 3.04, 2.8],
  [0.3, 0.7, 2.46, 3.1, 3.0],
  [1.4, 0.7, 2.48, 3.1, 3.0],
  [2.0, 0.55, 2.5, 2.98, 2.8],
  [2.4, 0.3, 2.53, 2.74, 2.4],
  [2.55, 0.02, 2.58, 2.62, 2.0],
];

/** Carenagem do rotor de cauda (fenestron) em perfil (z, y), com o furo do rotor. */
const HELI_SHROUD: readonly (readonly [number, number])[] = [
  [-5.12, 2.1],
  [-5.2, 1.86],
  [-5.38, 1.68],
  [-5.62, 1.58],
  [-5.9, 1.57],
  [-6.16, 1.65],
  [-6.36, 1.84],
  [-6.44, 2.1],
  [-6.44, 2.42],
  [-6.36, 2.7],
  [-6.14, 2.88],
  [-5.86, 2.95],
  [-5.56, 2.92],
  [-5.32, 2.78],
  [-5.14, 2.56],
];
const HELI_FAN = { z: -5.78, y: 2.24, r: 0.45 } as const;
/** Deriva vertical acima do fenestron (perfil z, y), mais fina que a carenagem. */
const HELI_FIN: readonly (readonly [number, number])[] = [
  [-5.46, 2.82],
  [-5.72, 3.12],
  [-5.94, 3.5],
  [-6.12, 3.88],
  [-6.4, 3.9],
  [-6.46, 3.56],
  [-6.44, 3.06],
  [-6.38, 2.66],
  [-6.0, 2.8],
];
const HELI_FIN_T = 0.2;
/** Placa vertical da ponta do estabilizador (perfil z, y). */
const HELI_ENDPLATE: readonly (readonly [number, number])[] = [
  [-4.32, 2.14],
  [-4.4, 2.55],
  [-4.55, 2.7],
  [-4.86, 2.7],
  [-4.84, 2.2],
  [-4.7, 2.06],
];

function spow(v: number, e: number): number {
  return Math.sign(v) * Math.pow(Math.abs(v), e);
}

/**
 * Casco liso a partir das estações: cada medida é interpolada em z por Hermite cúbico (tangentes
 * por diferença finita), presa entre as duas estações vizinhas para não inchar entre elas.
 */
function makeHull(stations: readonly HullStation[]): Hull {
  const st = [...stations].sort((a, b) => a[0] - b[0]);
  const zs = st.map((x) => x[0]);
  const cols = [1, 2, 3, 4].map((i) => st.map((x) => x[i]));
  const n = zs.length;
  const tan = (ps: number[], i: number): number => {
    const a = Math.max(0, i - 1);
    const b = Math.min(n - 1, i + 1);
    return (ps[b] - ps[a]) / (zs[b] - zs[a]);
  };
  const at = (ps: number[], z: number): number => {
    if (z <= zs[0]) return ps[0];
    if (z >= zs[n - 1]) return ps[n - 1];
    let k = 0;
    while (k < n - 2 && z > zs[k + 1]) k++;
    const h = zs[k + 1] - zs[k];
    const t = (z - zs[k]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    const p0 = ps[k];
    const p1 = ps[k + 1];
    const v = (2 * t3 - 3 * t2 + 1) * p0 + (t3 - 2 * t2 + t) * h * tan(ps, k) + (-2 * t3 + 3 * t2) * p1 + (t3 - t2) * h * tan(ps, k + 1);
    return Math.min(Math.max(p0, p1), Math.max(Math.min(p0, p1), v));
  };
  return (z) => {
    const bot = at(cols[1], z);
    const top = at(cols[2], z);
    return { hw: at(cols[0], z), yc: (bot + top) / 2, hh: (top - bot) / 2, n: at(cols[3], z) };
  };
}

/** Ponto (x, y) da seção no ângulo θ (0 = topo, π/2 = lado +X), `off` metros para fora. */
function hullPoint(s: HullSec, theta: number, off: number): [number, number] {
  const e = 2 / s.n;
  return [(s.hw + off) * spow(Math.sin(theta), e), s.yc + (s.hh + off) * spow(Math.cos(theta), e)];
}

/** θ do lado +X em que a seção (com `off`) passa na altura y (fora da seção: topo ou base). */
function thetaAtY(s: HullSec, y: number, off = 0): number {
  const c = Math.max(-1, Math.min(1, (y - s.yc) / (s.hh + off)));
  return Math.acos(spow(c, s.n / 2));
}

/**
 * Malha sobre o casco: z de zA (frente) a zB (trás), θ de range(z)[0] a range(z)[1], `off` para fora.
 * `mirror` = lado -X (x espelhado, ordem dos vértices invertida). `closed` = volta inteira: as
 * normais da costura são unificadas.
 */
function hullGrid(
  hull: Hull,
  zA: number,
  zB: number,
  nz: number,
  nt: number,
  range: (z: number) => readonly [number, number],
  off: number,
  mirror = false,
  closed = false,
): THREE.BufferGeometry {
  const pos: number[] = [];
  for (let i = 0; i <= nz; i++) {
    const z = zA + ((zB - zA) * i) / nz;
    const s = hull(z);
    const [a, b] = range(z);
    for (let j = 0; j <= nt; j++) {
      const [x, y] = hullPoint(s, a + ((b - a) * j) / nt, off);
      pos.push(mirror ? -x : x, y, z);
    }
  }
  const row = nt + 1;
  const idx: number[] = [];
  for (let i = 0; i < nz; i++) {
    for (let j = 0; j < nt; j++) {
      const a = i * row + j;
      const c = a + 1;
      const b = a + row;
      const d = b + 1;
      if (mirror) idx.push(a, b, c, c, b, d);
      else idx.push(a, c, b, c, d, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  if (closed) {
    const nrm = g.getAttribute('normal') as THREE.BufferAttribute;
    const v = new THREE.Vector3();
    for (let i = 0; i <= nz; i++) {
      const p = i * row;
      const q = p + nt;
      v.set(nrm.getX(p) + nrm.getX(q), nrm.getY(p) + nrm.getY(q), nrm.getZ(p) + nrm.getZ(q));
      if (v.lengthSq() < 1e-12) continue;
      v.normalize();
      nrm.setXYZ(p, v.x, v.y, v.z);
      nrm.setXYZ(q, v.x, v.y, v.z);
    }
  }
  return g;
}

/** Adiciona uma geometria gerada aqui ao builder e a descarta. */
function addOnce(b: GeoBuilder, geo: THREE.BufferGeometry, color: string, xf?: Xf, grad = 0.1): void {
  b.add(geo, color, xf, { grad });
  geo.dispose();
}

/** Como profileSlab, com um furo redondo (centro z, y). */
function holedSlab(pts: readonly (readonly [number, number])[], cz: number, cy: number, r: number, thickness: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
  const hole = new THREE.Path();
  hole.absarc(cz, cy, r, 0, Math.PI * 2, true);
  shape.holes.push(hole);
  const g = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false, curveSegments: 28 });
  g.rotateY(-Math.PI / 2);
  g.translate(thickness / 2, 0, 0);
  return g;
}

function helicopter(k: Kit): void {
  const { b, ctx } = k;
  const e = extras(ctx.mats);
  const paint = new GeoBuilder();
  const glass = new GeoBuilder();
  const body = makeHull(HELI_BODY);
  const cowl = makeHull(HELI_COWL);
  const around = (): readonly [number, number] => [Math.PI, Math.PI * 3];
  const both = (fn: (mirror: boolean, sx: 1 | -1) => void): void => {
    fn(false, 1);
    fn(true, -1);
  };
  /** Faixa do casco entre duas alturas (funções de z), lado +X; `off` para fora. */
  const band = (yTop: (z: number) => number, yBot: (z: number) => number, off: number) => (z: number): readonly [number, number] => {
    const sec = body(z);
    return [thetaAtY(sec, yTop(z), off), thetaAtY(sec, yBot(z), off)];
  };
  const GLASS_OFF = 0.012;
  const SEAM_OFF = 0.004;

  // Fuselagem e cone de cauda numa peça só (costura embaixo, no meio da barriga) + carenagem dos motores.
  addOnce(paint, hullGrid(body, 6.3, -5.22, 96, 36, around, 0, false, true), HELI_PAINT, undefined, 0.12);
  addOnce(paint, hullGrid(cowl, 2.55, -3.1, 40, 28, around, 0, false, true), HELI_PAINT, undefined, 0.06);

  // Para-brisa em duas metades (montante no meio) envolvendo o nariz, janelas do queixo, da porta
  // da cabine de comando, da porta corrediça da cabine e a traseira — dos dois lados.
  both((m) => {
    addOnce(glass, hullGrid(body, 6.02, 4.42, 16, 10, (z) => [0.05, thetaAtY(body(z), 1.62, GLASS_OFF)], GLASS_OFF, m), HELI_PAINT);
    const pane = (z0: number, z1: number, y0: number, y1: number, nz: number) =>
      addOnce(glass, hullGrid(body, z1, z0, nz, 6, band(() => y1, () => y0, GLASS_OFF), GLASS_OFF, m), HELI_PAINT);
    pane(5.05, 5.85, 1.02, 1.48, 8);
    pane(3.3, 4.28, 1.3, 2.3, 8);
    pane(0.8, 2.95, 1.32, 2.3, 12);
    pane(-0.4, 0.42, 1.42, 2.22, 8);
  });

  // Recortes das portas (traço grafite), filete ouro que sobe para o cone de cauda e maçanetas.
  const cheat = (z: number): number => (z >= 0.2 ? 0.92 : 0.92 + (0.2 - z) * 0.42);
  both((m, sx) => {
    for (const z of [4.38, 3.18, 0.66]) {
      addOnce(paint, hullGrid(body, z + 0.008, z - 0.008, 1, 8, band(() => 2.44, () => 1.0, SEAM_OFF), SEAM_OFF, m), HELI_SEAM, undefined, 0);
    }
    addOnce(paint, hullGrid(body, 4.38, 0.66, 24, 1, band(() => 2.455, () => 2.43, SEAM_OFF), SEAM_OFF, m), HELI_SEAM, undefined, 0);
    addOnce(paint, hullGrid(body, 5.78, -2.0, 64, 1, band((z) => cheat(z) + 0.026, (z) => cheat(z) - 0.026, SEAM_OFF), SEAM_OFF, m), C.gold, undefined, 0);
    for (const [z, y] of [
      [3.42, 1.62],
      [0.95, 1.66],
    ] as const) {
      const sec = body(z);
      const [x] = hullPoint(sec, thetaAtY(sec, y), 0.02);
      b.box(0.03, 0.035, 0.15, '#C9CCCE', { x: sx * x, y, z });
    }
  });

  // Fenestron: carenagem com o furo, deriva com o Δ ouro, ventilador de 10 pás e estatores.
  addOnce(paint, holedSlab(HELI_SHROUD, HELI_FAN.z, HELI_FAN.y, HELI_FAN.r, 0.36), HELI_PAINT, undefined, 0.08);
  addOnce(paint, profileSlab(HELI_FIN, HELI_FIN_T), HELI_PAINT, undefined, 0.06);
  // O Δ fica na face de cada lado da deriva; girado ±90°, o x local do desenho é -z (lado +X) ou z.
  const logoZ = -6.12;
  for (const sx of [1, -1] as const) {
    paint.push({ x: sx * (HELI_FIN_T / 2 + 0.003), ry: sx * HALF_PI }, () => deltaGlyph(paint, -sx * logoZ, 3.28, 0.5, 0.07, 0, C.gold));
  }
  const fz = HELI_FAN.z;
  const fy = HELI_FAN.y;
  b.cyl(0.11, 0.11, 0.24, HELI_METAL, { y: fy, z: fz, rz: HALF_PI }, 14);
  b.cyl(0.05, 0.05, 0.25, C.gold, { y: fy, z: fz, rz: HALF_PI }, 12);
  for (let i = 0; i < 10; i++) {
    b.push({ y: fy, z: fz, rx: (i / 10) * Math.PI * 2 }, () => b.box(0.04, 0.33, 0.11, '#3A3D40', { x: 0.03, y: 0.11 + 0.165, ry: 0.55 }));
  }
  for (let i = 0; i < 4; i++) {
    b.push({ y: fy, z: fz, rx: 0.4 + (i / 4) * Math.PI * 2 }, () => b.box(0.03, 0.34, 0.05, HELI_METAL, { x: -0.1, y: 0.11 + 0.17 }));
  }
  stick(b, [0, 1.62, -5.86], [0, 1.3, -6.14], 0.025, 0.02, HELI_SKID, 6);

  // Estabilizador horizontal com placas verticais nas pontas.
  rb(paint, 2.5, 0.06, 0.55, 0.025, HELI_PAINT, { y: 2.3, z: -4.58 });
  for (const sx of [-1, 1]) {
    const g = profileSlab(HELI_ENDPLATE, 0.04);
    paint.add(g, HELI_PAINT, { x: sx * 1.26 }, { grad: 0.05 });
    g.dispose();
  }

  // Esquis: dois tubos com a ponta da frente curvada e dois tubos em arco até a barriga.
  const joint = (x: number, y: number, z: number) => b.sphere(0.06, HELI_SKID, { x, y, z }, 10, 6);
  for (const sx of [-1, 1]) {
    const x = sx * 1.2;
    const path: Array<readonly [number, number]> = [
      [-0.9, 0.075],
      [3.5, 0.075],
      [3.84, 0.13],
      [4.03, 0.28],
      [4.1, 0.46],
    ];
    for (let i = 0; i + 1 < path.length; i++) {
      stick(b, [x, path[i][1], path[i][0]], [x, path[i + 1][1], path[i + 1][0]], 0.06, 0.06, HELI_SKID, 10);
      joint(x, path[i][1], path[i][0]);
    }
    joint(x, 0.46, 4.1);
    for (const cz of [0.1, 2.8]) {
      const arch: Array<readonly [number, number]> = [
        [x, 0.075],
        [sx * 1.14, 0.42],
        [sx * 0.98, 0.62],
        [sx * 0.6, 0.72],
      ];
      for (let i = 0; i + 1 < arch.length; i++) stick(b, [arch[i][0], arch[i][1], cz], [arch[i + 1][0], arch[i + 1][1], cz], 0.05, 0.05, HELI_SKID, 8);
      for (const [ax, ay] of arch.slice(1, 3)) b.sphere(0.05, HELI_SKID, { x: ax, y: ay, z: cz }, 8, 6);
    }
  }

  // Entradas de ar e escapamentos dos dois motores, antena no cone de cauda.
  for (const sx of [-1, 1]) {
    rb(b, 0.03, 0.18, 0.75, 0.01, '#0B0C0D', { x: sx * 0.7, y: 2.84, z: 1.0 });
    for (const dz of [-0.2, 0, 0.2]) b.box(0.035, 0.012, 0.16, '#3A3D40', { x: sx * 0.7, y: 2.84, z: 1.0 + dz });
    stick(b, [sx * 0.4, 2.92, -1.05], [sx * 0.6, 3.04, -1.52], 0.13, 0.12, '#4A4D50', 12);
    stick(b, [sx * 0.42, 2.93, -1.1], [sx * 0.615, 3.05, -1.545], 0.095, 0.09, '#0C0C0C', 10);
  }
  b.box(0.02, 0.16, 0.14, HELI_METAL, { y: 2.57, z: -3.4, rx: -0.3 });

  // Mastro, cubo e rotor principal de 5 pás parado (leve caimento), pontas ouro.
  const mz = 0.9;
  const hubY = 3.44;
  b.cyl(0.12, 0.15, 0.42, HELI_METAL, { y: 3.2, z: mz }, 14);
  b.cyl(0.32, 0.32, 0.12, HELI_METAL, { y: hubY, z: mz }, 20);
  b.cyl(0.2, 0.28, 0.1, '#1D1F21', { y: hubY + 0.11, z: mz }, 20);
  b.cyl(0.07, 0.07, 0.02, C.gold, { y: hubY + 0.17, z: mz }, 14);
  const root = 0.32;
  const tip = 5.5;
  const gold = 0.35;
  for (let i = 0; i < 5; i++) {
    b.push({ y: hubY, z: mz, ry: Math.PI / 5 + (i * Math.PI * 2) / 5 }, () => {
      b.push({ rx: 0.035 }, () => {
        b.box(0.15, 0.09, 0.5, HELI_METAL, { z: 0.45 });
        b.box(0.3, 0.04, tip - root - gold, '#24272A', { z: root + (tip - root - gold) / 2 });
        b.box(0.3, 0.041, gold, C.gold, { z: tip - gold / 2 });
      });
    });
  }

  const paintGeo = paint.build();
  if (paintGeo) {
    const mesh = place(ctx, new THREE.Mesh(paintGeo, e.heliPaint), {}, true);
    mesh.name = 'heli-body';
    mesh.castShadow = true;
  }
  const glassGeo = glass.build();
  if (glassGeo) place(ctx, new THREE.Mesh(glassGeo, e.heliGlass), {}).name = 'heli-glass';
  // Luzes de navegação (verde à direita, vermelha à esquerda, branca na cauda) e anticolisão.
  glowMesh(ctx, e.signal, SIGNAL_MESH, (g) => {
    g.sphere(0.035, SIGNAL_GREEN, { x: 1.29, y: 2.6, z: -4.75 }, 8, 6);
    g.sphere(0.035, SIGNAL_RED, { x: -1.29, y: 2.6, z: -4.75 }, 8, 6);
    g.sphere(0.03, SIGNAL_WHITE, { y: 2.05, z: -6.46 }, 8, 6);
    g.sphere(0.035, SIGNAL_RED, { y: 3.9, z: -6.27 }, 8, 6);
    g.sphere(0.04, SIGNAL_RED, { y: 0.66, z: 1.6 }, 8, 6);
  });
}

/**
 * Placa de pouso (size = quadrado): asfalto escuro, borda branca, círculo amarelo-ouro, H branco
 * grande alinhado com o helicóptero e luzes no perímetro (verdes; brancas nos cantos).
 */
function helipadMarking(k: Kit): void {
  const { b, w, d, ctx } = k;
  const flat = { grad: 0 };
  const slab = 0.012;
  const y = slab + 0.0015;
  b.box(w, slab, d, '#2F3133', { y: slab / 2 }, flat);
  const edge = 0.35;
  const line = 0.22;
  for (const sz of [-1, 1]) b.box(w - 2 * edge, 0.003, line, C.white, { y, z: sz * (d / 2 - edge - line / 2) }, flat);
  for (const sx of [-1, 1]) b.box(line, 0.003, d - 2 * edge - 2 * line, C.white, { x: sx * (w / 2 - edge - line / 2), y }, flat);
  const R = Math.min(w, d) * 0.36;
  const ring = new THREE.RingGeometry(R - 0.45, R, 72, 1);
  ring.rotateX(-Math.PI / 2);
  // Plano (sem espessura) um pouco mais alto que as faixas: não cintila com o asfalto no zoom longe.
  addOnce(b, ring, HELI_YELLOW, { y: slab + 0.004 }, 0);
  // H largo o bastante para as pernas aparecerem dos lados da fuselagem (fora dos esquis).
  const hh = Math.min(4.8, R * 1.0);
  const hw = hh * 0.75;
  const stroke = hh * 0.12;
  for (const sx of [-1, 1]) b.box(stroke, 0.003, hh, C.white, { x: sx * (hw / 2 - stroke / 2), y }, flat);
  b.box(hw - 2 * stroke + 0.004, 0.003, stroke, C.white, { y }, flat);

  // Luzes do perímetro, a cada ~2,1 m.
  const inset = 0.15;
  const ex = w / 2 - inset;
  const ez = d / 2 - inset;
  const nx = Math.max(2, Math.round((2 * ex) / 2.1));
  const nzl = Math.max(2, Math.round((2 * ez) / 2.1));
  const lights: Array<[number, number, boolean]> = [];
  for (let i = 0; i <= nx; i++) {
    const x = -ex + (2 * ex * i) / nx;
    const corner = i === 0 || i === nx;
    lights.push([x, -ez, corner], [x, ez, corner]);
  }
  for (let i = 1; i < nzl; i++) {
    const z = -ez + (2 * ez * i) / nzl;
    lights.push([-ex, z, false], [ex, z, false]);
  }
  for (const [x, z] of lights) b.cyl(0.075, 0.085, 0.03, C.charcoal, { x, y: slab + 0.015, z }, 10);
  glowMesh(ctx, extras(ctx.mats).signal, SIGNAL_MESH, (g) => {
    for (const [x, z, corner] of lights) g.sphere(0.055, corner ? SIGNAL_WHITE : SIGNAL_GREEN, { x, y: slab + 0.03, z, sy: 0.6 }, 10, 5);
  });
}

/** Biruta: mastro grafite, aro e biruta listrada (amarelo-ouro e branco) soprando para +Z, luz no topo. */
function windsock(k: Kit): void {
  const { b, h, ctx } = k;
  const top = h - 0.12;
  b.cyl(0.15, 0.17, 0.05, C.charcoal, { y: 0.025 }, 14);
  b.cyl(0.032, 0.048, top, C.charcoal, { y: top / 2 }, 10);
  b.cyl(0.045, 0.045, 0.1, C.gold, { y: top - 0.05 }, 10);
  b.cyl(0.02, 0.025, 0.06, C.charcoal, { y: top + 0.03 }, 8);
  const mouth = 0.17;
  const end = 0.07;
  const len = 1.5;
  const segs = 5;
  b.push({ y: top - 0.14, rx: 0.28 }, () => {
    stick(b, [0, 0, 0], [0, 0, 0.1], 0.014, 0.014, C.charcoal, 6);
    b.torus(mouth, 0.014, C.gold, { z: 0.1 }, Math.PI * 2, 6, 24);
    for (let i = 0; i < segs; i++) {
      const r0 = mouth - ((mouth - end) * i) / segs;
      const r1 = mouth - ((mouth - end) * (i + 1)) / segs;
      const sl = len / segs;
      b.cyl(r1, r0, sl, i % 2 === 0 ? HELI_YELLOW : C.white, { z: 0.1 + sl * (i + 0.5), rx: HALF_PI }, 16);
    }
  });
  glowMesh(ctx, extras(ctx.mats).signal, SIGNAL_MESH, (g) => g.sphere(0.04, SIGNAL_RED, { y: h - 0.04 }, 8, 6));
}

// ─── despacho ────────────────────────────────────────────────────────────────

const BUILDERS: Record<FurnitureType, (k: Kit) => void> = {
  desk,
  deskChair,
  monitor: standaloneMonitor,
  ceoDesk,
  execChair,
  meetingTable,
  meetingChair,
  tvScreen,
  whiteboard,
  sofa,
  sofaL,
  armchair,
  beanbag,
  coffeeTable,
  rug,
  coffeeMachine,
  kitchenCounter,
  fridge,
  waterCooler,
  barStool,
  diningTable,
  diningChair,
  toiletStall,
  sinkCounter,
  bookshelf,
  cabinet,
  plantLarge,
  plantSmall,
  plantHanging,
  floorLamp,
  pendantLamp,
  receptionDesk,
  logoWall,
  nameplate,
  outdoorSofa,
  pergola,
  tree,
  bush,
  rock,
  groundLight,
  bench,
  printer,
  phoneBooth,
  serverRack,
  nocWall,
  consoleDesk,
  studioCamera,
  ringLight,
  podcastTable,
  backdrop,
  acousticPanel,
  stage,
  podium,
  auditoriumSeat,
  projectionScreen,
  poolTable,
  arcadeCabinet,
  consoleStand,
  dartboard,
  microwave,
  stairs,
  stairHouse,
  railing,
  barCounter,
  parasol,
  planter,
  helicopter,
  helipadMarking,
  windsock,
};

const _hsl = { h: 0, s: 0, l: 0 };

/**
 * Acabamento preto: madeira, tecido, couro e metal viram tons de preto (o mais claro continua um
 * pouco mais claro, para a peça não virar uma mancha). Dourado, plantas e cores fortes (livros,
 * objetos) ficam como estão.
 */
function blackFinish(c: THREE.Color): void {
  c.getHSL(_hsl, THREE.SRGBColorSpace);
  const deg = _hsl.h * 360;
  const gold = deg >= 36 && deg <= 52 && _hsl.s >= 0.4;
  const plant = deg >= 70 && deg <= 170 && _hsl.s >= 0.2 && _hsl.l < 0.75;
  const vivid = _hsl.s >= 0.42 && (deg < 15 || deg >= 36);
  if (gold || plant || vivid) return;
  c.setHSL(_hsl.h, Math.min(_hsl.s, 0.06), 0.07 + 0.09 * _hsl.l, THREE.SRGBColorSpace);
}

/** Constrói um móvel no referencial local do contexto (ver FurnitureContext). */
export function buildFurniture(spec: FurnitureSpec, ctx: FurnitureContext): void {
  const k = makeKit(spec, ctx);
  const fn = BUILDERS[spec.type] as ((k: Kit) => void) | undefined;
  const prevTint = k.b.tint;
  if (spec.finish === 'black') k.b.tint = blackFinish;
  try {
    if (fn) fn(k);
    // Tipo desconhecido (contrato à frente deste módulo): caixa neutra em vez de quebrar o mundo.
    else rbOn(k.b, k.w, k.h, k.d, 0.02, C.sand);
  } finally {
    k.b.tint = prevTint;
  }
}
