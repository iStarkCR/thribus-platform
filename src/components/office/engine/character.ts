/**
 * Personagem do Escritório 3D (render, three). Ver docs/ESCRITORIO-3D.md.
 *
 * Corpo = UMA SkinnedMesh com esqueleto procedural e skinning rígido: cada peça é
 * montada com o GeoBuilder (cor por vértice) já na pose de ligação e fica 100% presa
 * a um osso. Itens de mão (caneca, papéis, notebook, celular, taco, controle) e o
 * ponto ouro do marcador também são peças do corpo, ligadas a ossos próprios que vão
 * a escala ~0 quando não usados — tudo continua numa única draw call com `mats.solid`.
 *
 * Convenções da pose de ligação: personagem olhando para +Z, esquerda dele em +X.
 * Rotação em X: membros pendurados (braços/coxas) vão para a FRENTE com ângulo
 * negativo; tronco/cabeça inclinam para a frente com ângulo positivo.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GeoBuilder } from './geo';
import { C, HAIR_COLORS, PANTS_COLORS, SHOE_COLORS, SKIN_TONES, hashString, mix, safeHex, shade } from './palette';
import type { Materials } from './palette';
import type { CharacterHandle, CharacterLook, HairStyle, Outfit } from './contracts';
import type { AgentPose, AnimState, HeldItem, IndicatorState, OfficeAgent } from './types';

// ─── Medidas (m) — tabela "Escala" do doc ────────────────────────────────────

const HIP_Y = 0.52;
const LEG_TOP = 0.5;
const LEG_X = 0.085;
const KNEE_Y = 0.25;
const ANKLE_Y = 0.045;
const THIGH_LEN = LEG_TOP - KNEE_Y;
const SHIN_LEN = KNEE_Y - ANKLE_Y;
const SPINE_Y = 0.6;
const SHOULDER_Y = 0.86;
const SHOULDER_X = 0.195;
const ELBOW_Y = 0.685;
const WRIST_Y = 0.53;
const HAND_Y = 0.495;
const NECK_Y = 0.895;
const HEAD_Y = 1.165;
const HEAD_R = 0.235;
const HEAD_A = HEAD_R;
const HEAD_B = HEAD_R * 0.93;
const HEAD_C = HEAD_R * 0.97;
const EYE_Y = 1.158;
const MOUTH_Y = 1.078;
const MARKER_Y = 1.87;
const MARKER_R = 0.095;
const TORSO_ZS = 0.64;
const UPPER_ARM = SHOULDER_Y - ELBOW_Y;
/** Cotovelo até o centro da mão. */
const FOREARM = ELBOW_Y - HAND_Y;
const SEAT_DEFAULT = 0.32;
/** Osso do quadril acima do assento quando sentado. */
const SEAT_HIP = 0.075;
const BLEND_TIME = 0.25;
/** Metros por ciclo de passada (2 passos). */
const STRIDE = 1.0;
const ITEM_HIDDEN = 1e-4;
const HALF_PI = Math.PI / 2;
const TAU = Math.PI * 2;

/** Caneca relativa ao centro da mão direita (referencial do personagem). */
const MUG_OFF: readonly [number, number, number] = [0.05, 0.03, 0.035];
const PHONE_OFF: readonly [number, number, number] = [0.03, 0.015, 0.012];
/** Taco de sinuca: modelado ao longo de +Z a partir da pegada (mão direita). */
const CUE_LEN = 1.1;
/** Quanto do taco sobra atrás da mão na tacada. */
const CUE_BACK = 0.15;

// ─── Esqueleto ───────────────────────────────────────────────────────────────

const B_ROOT = 0;
const B_HIPS = 1;
const B_SPINE = 2;
const B_HEAD = 3;
const B_EYES = 4;
const B_SHL = 5;
const B_ELL = 6;
const B_HAL = 7;
const B_SHR = 8;
const B_ELR = 9;
const B_HAR = 10;
const B_THL = 11;
const B_KNL = 12;
const B_FTL = 13;
const B_THR = 14;
const B_KNR = 15;
const B_FTR = 16;
const B_MUG = 17;
const B_PHONE = 18;
const B_PAPERS = 19;
const B_LAPTOP = 20;
const B_MARKER = 21;
const B_CUE = 22;
const B_PAD = 23;
const BONE_COUNT = 24;

/** Ossos com slot de quaternion no vetor de pose (0..16). */
const QN = 17;
const S_HIP_Y = QN * 4;
const S_HIP_Z = S_HIP_Y + 1;
const S_ROOT_Y = S_HIP_Y + 2;
const S_SHIN = S_HIP_Y + 3;
const S_MUG_TILT = S_HIP_Y + 4;
const S_PHONE_EAR = S_HIP_Y + 5;
/** Taco: 0 = em pé ao lado do corpo, 1 = alinhado da mão direita à ponte (mão esquerda). */
const S_CUE_AIM = S_HIP_Y + 6;
/** Altura da base do taco em relação ao chão quando ele está em pé. */
const S_CUE_LIFT = S_HIP_Y + 7;
/** Controle: 0 = na mão direita, 1 = entre as duas mãos. */
const S_PAD = S_HIP_Y + 8;
const S_PAD_PITCH = S_HIP_Y + 9;
const S_PAD_ROLL = S_HIP_Y + 10;
const CHANNELS = S_HIP_Y + 11;
const BLEND_BONES = [B_HIPS, B_SPINE, B_HEAD, B_SHL, B_ELL, B_HAL, B_SHR, B_ELR, B_HAR, B_THL, B_KNL, B_FTL, B_THR, B_KNR, B_FTR] as const;

interface BoneDef {
  name: string;
  parent: number;
  x: number;
  y: number;
  z: number;
}

function boneDefs(bw: number): BoneDef[] {
  const sx = SHOULDER_X * bw;
  const lx = LEG_X * bw;
  const d = (name: string, parent: number, x: number, y: number, z = 0): BoneDef => ({ name, parent, x, y, z });
  return [
    d('root', -1, 0, 0),
    d('hips', B_ROOT, 0, HIP_Y),
    d('spine', B_HIPS, 0, SPINE_Y),
    d('head', B_SPINE, 0, NECK_Y),
    d('eyes', B_HEAD, 0, EYE_Y, 0.2),
    d('shoulderL', B_SPINE, sx, SHOULDER_Y),
    d('elbowL', B_SHL, sx, ELBOW_Y),
    d('handL', B_ELL, sx, WRIST_Y),
    d('shoulderR', B_SPINE, -sx, SHOULDER_Y),
    d('elbowR', B_SHR, -sx, ELBOW_Y),
    d('handR', B_ELR, -sx, WRIST_Y),
    d('thighL', B_HIPS, lx, LEG_TOP),
    d('kneeL', B_THL, lx, KNEE_Y),
    d('footL', B_KNL, lx, ANKLE_Y),
    d('thighR', B_HIPS, -lx, LEG_TOP),
    d('kneeR', B_THR, -lx, KNEE_Y),
    d('footR', B_KNR, -lx, ANKLE_Y),
    d('mug', B_HAR, -sx, HAND_Y),
    d('phone', B_HAR, -sx, HAND_Y),
    d('papers', B_HAL, sx, HAND_Y),
    d('laptop', B_HAL, sx, HAND_Y),
    d('marker', B_ROOT, 0, MARKER_Y),
    d('cue', B_HAR, -sx, HAND_Y),
    d('controller', B_HAR, -sx, HAND_Y),
  ];
}

// ─── Utilitários ─────────────────────────────────────────────────────────────

function clamp(v: number, a: number, b: number): number {
  return v < a ? a : v > b ? b : v;
}

function sstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function fract(v: number): number {
  return v - Math.floor(v);
}

/** Janela suave em [a, b] (sobe/desce em `edge`). */
function bump(u: number, a: number, b: number, edge = 0.06): number {
  return sstep(a, a + edge, u) * (1 - sstep(b - edge, b, u));
}

function angleDelta(from: number, to: number): number {
  const d = to - from;
  return Math.atan2(Math.sin(d), Math.cos(d));
}

function mulberry(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickOf<T>(arr: readonly T[], r: number): T {
  return arr[Math.min(arr.length - 1, Math.floor(r * arr.length))];
}

function pickWeighted<T>(arr: readonly T[], weights: readonly number[], r: number): T {
  let total = 0;
  for (const w of weights) total += w;
  let acc = 0;
  for (let i = 0; i < arr.length; i++) {
    acc += weights[i] / total;
    if (r < acc) return arr[i];
  }
  return arr[arr.length - 1];
}

/** Luminância aproximada (sRGB 0..1) de um hex #rrggbb. */
function lumaOf(hex: string): number {
  const c = new THREE.Color(hex);
  const srgb = c.getRGB(new THREE.Color(), THREE.SRGBColorSpace);
  return 0.2126 * srgb.r + 0.7152 * srgb.g + 0.0722 * srgb.b;
}

// ─── Aparência determinística ────────────────────────────────────────────────

const HAIR_STYLES: readonly HairStyle[] = ['short', 'buzz', 'side', 'bob', 'long', 'bun', 'ponytail', 'curly', 'bald'];
const HAIR_WEIGHTS = [16, 9, 13, 12, 13, 10, 11, 11, 5] as const;
const STAFF_OUTFITS: readonly Outfit[] = ['tee', 'polo', 'shirt', 'hoodie'];
const OUTFIT_WEIGHTS = [30, 25, 25, 20] as const;
const BEARD_FRIENDLY: ReadonlySet<HairStyle> = new Set<HairStyle>(['short', 'buzz', 'side', 'curly', 'bald']);
const BLAZER_FOREST = mix(C.forest, C.sageDeep, 0.5);
const BLAZER_GRAPHITE = '#3A3F3A';

/** CEO humano: visual fixo, feito a partir das fotos de referência dele. */
const CEO_LOOK: CharacterLook = {
  skin: '#C68B63',
  hair: '#17120F',
  hairStyle: 'quiff',
  shirt: '#25335A',
  accent: C.sage,
  pants: '#222F4F',
  shoes: '#1E1A18',
  outfit: 'blazer',
  glasses: true,
  beard: true,
  build: 1.12,
  inner: C.white,
  openCollar: true,
  beardStyle: 'light',
  glassesStyle: 'rimless',
  bracelet: true,
};

export function lookForAgent(agent: OfficeAgent, sectorColor: string): CharacterLook {
  const r = mulberry(hashString(agent.id));
  const base = safeHex(sectorColor, safeHex(agent.color, C.sage));
  // Ordem fixa de sorteios: mudar a ordem muda a aparência de todo mundo.
  const skin = pickOf(SKIN_TONES, r());
  const hair = pickOf(HAIR_COLORS, r());
  const hairStyle = pickWeighted(HAIR_STYLES, HAIR_WEIGHTS, r());
  const pants = pickOf(PANTS_COLORS, r());
  const shoes = pickOf(SHOE_COLORS, r());
  const glasses = r() < 0.25;
  const beard = r() < (BEARD_FRIENDLY.has(hairStyle) ? 0.3 : 0.05);
  const build = 0.92 + r() * 0.16;
  const tintMode = r();
  const tintAmt = r();
  const outfitRoll = r();
  const formalRoll = r();

  // Mesma família de cor por setor ("uniformizado"), mas sem dois iguais.
  let shirt =
    tintMode < 0.4
      ? mix(base, C.creme, 0.06 + tintAmt * 0.24)
      : tintMode < 0.75
        ? mix(base, C.white, 0.1 + tintAmt * 0.2)
        : shade(base, -(0.04 + tintAmt * 0.12));
  let outfit = pickWeighted(STAFF_OUTFITS, OUTFIT_WEIGHTS, outfitRoll);
  let accent = lumaOf(base) < 0.3 ? shade(base, 0.45) : shade(base, -0.32);
  let pantsOut: string = pants;
  let shoesOut: string = shoes;

  if (agent.human) return { ...CEO_LOOK };
  if (agent.isSupervisor) {
    outfit = 'blazer';
    shirt = formalRoll < 0.5 ? BLAZER_FOREST : BLAZER_GRAPHITE;
    accent = C.gold;
    if (lumaOf(shoes) > 0.6) shoesOut = C.charcoal;
  }

  return { skin, hair, hairStyle, shirt, accent, pants: pantsOut, shoes: shoesOut, outfit, glasses, beard, build };
}

// ─── Geometrias auxiliares ───────────────────────────────────────────────────

type ThetaRange = (phi: number) => readonly [number, number];

/**
 * Casca elipsoidal com borda variável (cabelo, barba): θ (a partir do topo) vai de
 * t0(φ) a t1(φ). Mesma parametrização da SphereGeometry (φ = π/2 aponta para +Z).
 */
function shellGeo(
  ax: number,
  ay: number,
  az: number,
  phi0: number,
  phiLen: number,
  range: ThetaRange,
  ws: number,
  hs: number,
  flare = 0,
  taper = 0,
): THREE.BufferGeometry {
  const pos = new Float32Array((ws + 1) * (hs + 1) * 3);
  const nor = new Float32Array(pos.length);
  const idx: number[] = [];
  const n = new THREE.Vector3();
  let k = 0;
  for (let iy = 0; iy <= hs; iy++) {
    const v = iy / hs;
    // flare abre a borda (chanel/longo); taper encosta a borda na cabeça (sem "aba" de capacete).
    const tp = 1 - taper * sstep(0.5, 1, v);
    const grow = (1 + flare * v * v) * tp;
    for (let ix = 0; ix <= ws; ix++) {
      const phi = phi0 + (ix / ws) * phiLen;
      const [t0, t1] = range(phi);
      const th = t0 + (t1 - t0) * v;
      const ux = -Math.cos(phi) * Math.sin(th);
      const uy = Math.cos(th);
      const uz = Math.sin(phi) * Math.sin(th);
      pos[k] = ax * ux * grow;
      pos[k + 1] = ay * uy * tp;
      pos[k + 2] = az * uz * grow;
      n.set(ux / ax, uy / ay, uz / az).normalize();
      nor[k] = n.x;
      nor[k + 1] = n.y;
      nor[k + 2] = n.z;
      k += 3;
    }
  }
  for (let iy = 0; iy < hs; iy++) {
    for (let ix = 0; ix < ws; ix++) {
      const a = iy * (ws + 1) + ix + 1;
      const b = iy * (ws + 1) + ix;
      const c = (iy + 1) * (ws + 1) + ix;
      const d = (iy + 1) * (ws + 1) + ix + 1;
      idx.push(a, b, d, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

/** Distância angular (0..π) de φ até a frente (+Z). */
function fromFront(phi: number): number {
  const d = phi - HALF_PI;
  return Math.abs(Math.atan2(Math.sin(d), Math.cos(d)));
}

/** Linha do cabelo: θ máximo na frente, nas laterais e na nuca. */
function hairline(front: number, side: number, back: number, frontWidth = 0.5): ThetaRange {
  const out: [number, number] = [0, 0];
  return (phi) => {
    const a = fromFront(phi);
    out[1] =
      a <= frontWidth
        ? front
        : a <= HALF_PI
          ? front + (side - front) * sstep(frontWidth, HALF_PI, a)
          : side + (back - side) * sstep(HALF_PI, Math.PI, a);
    return out;
  };
}

/** Anel triangular equilátero (Δ da marca) no plano XY, centrado no baricentro. */
function triangleRing(circumR: number, stroke: number, depth: number): THREE.ExtrudeGeometry {
  const corner = (r: number, i: number): [number, number] => {
    const a = HALF_PI + (i * TAU) / 3;
    return [Math.cos(a) * r, Math.sin(a) * r];
  };
  const shape = new THREE.Shape();
  shape.moveTo(...corner(circumR, 0));
  shape.lineTo(...corner(circumR, 1));
  shape.lineTo(...corner(circumR, 2));
  shape.closePath();
  const inner = circumR - 2 * stroke;
  const hole = new THREE.Path();
  hole.moveTo(...corner(inner, 0));
  hole.lineTo(...corner(inner, 2));
  hole.lineTo(...corner(inner, 1));
  hole.closePath();
  shape.holes.push(hole);
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 1 });
  g.translate(0, 0, -depth / 2);
  return g;
}

/** Z da superfície frontal da cabeça em (x, y) — para apoiar olhos, boca etc. */
function faceZ(x: number, y: number): number {
  const u = 1 - (x / HEAD_A) ** 2 - ((y - HEAD_Y) / HEAD_B) ** 2;
  return HEAD_C * Math.sqrt(Math.max(0, u));
}

/** Rotações (rx, ry) que alinham o +Z de uma peça com a normal da cabeça em (x, y). */
function faceRot(x: number, y: number): { rx: number; ry: number } {
  const z = faceZ(x, y);
  return {
    rx: -Math.atan2((y - HEAD_Y) / HEAD_B ** 2, z / HEAD_C ** 2),
    ry: Math.atan2(x / HEAD_A ** 2, z / HEAD_C ** 2),
  };
}

/** Barra fina entre dois pontos no plano horizontal y (hastes dos óculos). */
function barXZ(b: GeoBuilder, x0: number, z0: number, x1: number, z1: number, y: number, t: number, color: string): void {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  b.box(t, t, len, color, { x: (x0 + x1) / 2, y, z: (z0 + z1) / 2, ry: Math.atan2(dx, dz) }, { grad: 0 });
}

// ─── Montagem do corpo ───────────────────────────────────────────────────────

interface BodyOut {
  geometry: THREE.BufferGeometry;
  defs: BoneDef[];
}

function buildBody(look: CharacterLook): BodyOut {
  const bw = look.build;
  const defs = boneDefs(bw);
  const G: GeoBuilder[] = [];
  for (let i = 0; i < BONE_COUNT; i++) G.push(new GeoBuilder());

  const skin = look.skin;
  const skinShade = shade(skin, -0.06);
  const outfit = look.outfit;
  const sh = look.shirt;
  const jacket = outfit === 'blazer' || outfit === 'suit';
  const tucked = outfit === 'shirt';
  const hoodie = outfit === 'hoodie';
  const shortSleeve = outfit === 'tee' || outfit === 'polo';
  const innerCol = look.inner ?? C.creme;

  // ── Quadril / pernas ──
  const hips = G[B_HIPS];
  hips.cyl(0.142 * bw, 0.136 * bw, 0.16, look.pants, { y: 0.527, sz: 0.66 }, 16, { grad: 0.05 });
  if (tucked) {
    hips.cyl(0.157 * bw, 0.157 * bw, 0.028, '#2A2522', { y: 0.598, sz: TORSO_ZS }, 16, { grad: 0 });
    hips.box(0.03, 0.022, 0.008, C.steel, { y: 0.598, z: 0.157 * bw * TORSO_ZS + 0.003 }, { grad: 0 });
  }
  if (outfit === 'blazer' || outfit === 'suit') {
    // Barra do paletó cobrindo o quadril, aberta na frente abaixo do botão.
    const gap = 0.75;
    const skirt = new THREE.CylinderGeometry(0.158 * bw, 0.166 * bw, 0.085, 20, 1, true, gap / 2, TAU - gap);
    hips.add(skirt, look.shirt, { y: 0.505, sz: TORSO_ZS + 0.02 }, { grad: 0.04 });
    skirt.dispose();
  }
  const sole = lumaOf(look.shoes) > 0.6 ? shade(look.shoes, -0.2) : shade(look.shoes, 0.18);
  for (const side of [1, -1] as const) {
    const x = side * LEG_X * bw;
    const th = G[side > 0 ? B_THL : B_THR];
    const kn = G[side > 0 ? B_KNL : B_KNR];
    const ft = G[side > 0 ? B_FTL : B_FTR];
    th.sphere(0.059 * bw, look.pants, { x, y: LEG_TOP - 0.004 }, 10, 7);
    th.cyl(0.065 * bw, 0.057 * bw, THIGH_LEN, look.pants, { x, y: LEG_TOP - THIGH_LEN / 2 }, 10, { grad: 0.03 });
    th.sphere(0.052 * bw, look.pants, { x, y: KNEE_Y }, 10, 7);
    kn.cyl(0.056 * bw, 0.05 * bw, SHIN_LEN + 0.005, look.pants, { x, y: KNEE_Y - (SHIN_LEN + 0.005) / 2 }, 10, { grad: 0.06 });
    ft.rbox(0.098, 0.066, 0.17, 0.03, look.shoes, { x, y: 0.034, z: 0.03 }, { grad: 0.08 });
    ft.box(0.093, 0.014, 0.163, sole, { x, y: 0.007, z: 0.03 }, { grad: 0 });
  }

  // ── Tronco (osso spine) ──
  const sp = G[B_SPINE];
  const rTop = (hoodie ? 0.174 : 0.168) * bw;
  const rBot = (jacket ? 0.166 : hoodie ? 0.162 : tucked ? 0.152 : 0.155) * bw;
  const yBot = tucked ? 0.585 : jacket ? 0.53 : 0.535;
  const hT = SHOULDER_Y - yBot;
  const torsoR = (y: number) => rBot + ((rTop - rBot) * (y - yBot)) / hT;
  /** Ponto na frente do tronco (elipse) em (x, y): z e giro para apoiar detalhes. */
  const onTorso = (x: number, y: number) => {
    const rx = torsoR(y);
    const rz = rx * TORSO_ZS;
    const z = rz * Math.sqrt(Math.max(0, 1 - (x / rx) ** 2));
    return { z, ry: Math.atan2(x / (rx * rx), z / (rz * rz)) };
  };
  sp.cyl(rTop, rBot, hT, sh, { y: yBot + hT / 2, sz: TORSO_ZS }, 16);
  sp.sphere(rTop, sh, { y: SHOULDER_Y, sy: 0.32, sz: TORSO_ZS }, 16, 6);

  const neckTop = SHOULDER_Y + rTop * 0.3;
  if (outfit === 'tee') {
    sp.torus(0.058, 0.011, shade(sh, -0.14), { y: neckTop, rx: HALF_PI, sy: 0.9 }, TAU, 5, 16);
  } else if (outfit === 'polo' || outfit === 'shirt') {
    const collar = shade(sh, outfit === 'shirt' ? 0.1 : -0.07);
    sp.torus(0.058, 0.014, collar, { y: neckTop, rx: HALF_PI, sy: 0.9 }, TAU, 5, 16);
    for (const side of [1, -1] as const) {
      const f = onTorso(side * 0.035, 0.875);
      sp.box(0.046, outfit === 'shirt' ? 0.036 : 0.03, 0.008, collar, {
        x: side * 0.034,
        y: 0.878,
        z: f.z + 0.012,
        rz: side * 0.65,
        rx: -0.35,
      }, { grad: 0 });
    }
    const pz = onTorso(0, 0.8).z;
    sp.box(0.022, outfit === 'shirt' ? 0.24 : 0.085, 0.005, shade(sh, -0.07), {
      y: outfit === 'shirt' ? 0.73 : 0.83,
      z: pz + 0.001,
    }, { grad: 0 });
    const buttons = outfit === 'shirt' ? [0.84, 0.78, 0.72, 0.66] : [0.85, 0.815];
    for (const by of buttons) sp.sphere(0.0055, C.creme, { y: by, z: onTorso(0, by).z + 0.004 }, 6, 4);
    if (outfit === 'shirt') {
      const p = onTorso(0.075 * bw, 0.755);
      sp.box(0.05, 0.052, 0.006, shade(sh, -0.06), { x: 0.075 * bw, y: 0.755, z: p.z + 0.002, ry: p.ry }, { grad: 0 });
    }
  } else if (hoodie) {
    sp.cyl(rBot + 0.004, rBot + 0.003, 0.032, shade(sh, -0.12), { y: yBot + 0.014, sz: TORSO_ZS }, 16, { grad: 0 });
    sp.sphere(1, shade(sh, -0.06), { y: 0.885, z: -0.085, sx: 0.15 * bw, sy: 0.075, sz: 0.1 }, 12, 7);
    sp.torus(0.06, 0.017, shade(sh, -0.1), { y: neckTop, rx: HALF_PI, sy: 0.9 }, TAU, 5, 16);
    for (const side of [1, -1] as const) {
      const cy = 0.82;
      sp.cyl(0.0055, 0.0055, 0.09, C.creme, { x: side * 0.032, y: cy, z: onTorso(side * 0.032, cy).z + 0.008 }, 5, { grad: 0 });
      sp.sphere(0.009, C.creme, { x: side * 0.032, y: cy - 0.048, z: onTorso(side * 0.032, cy - 0.048).z + 0.009 }, 6, 4);
    }
    const pk = onTorso(0, 0.625);
    sp.box(0.17 * bw, 0.075, 0.008, shade(sh, -0.08), { y: 0.625, z: pk.z + 0.002 }, { grad: 0 });
  } else if (jacket) {
    // Camisa creme em V + lapelas + (gravata sage no terno | pino ouro no blazer).
    const vTop = 0.872;
    const vBot = 0.7;
    const vHalf = 0.062;
    const vz = onTorso(0, 0.8).z;
    const vShape = new THREE.Shape();
    vShape.moveTo(-vHalf, vTop);
    vShape.lineTo(0, vBot);
    vShape.lineTo(vHalf, vTop);
    vShape.closePath();
    const vGeo = new THREE.ExtrudeGeometry(vShape, { depth: 0.008, bevelEnabled: false, curveSegments: 1 });
    sp.add(vGeo, innerCol, { z: vz - 0.002 }, { grad: 0 });
    vGeo.dispose();
    const lapel = shade(sh, -0.16);
    const edge = shade(sh, 0.2);
    const seam = shade(sh, -0.3);
    const lapLen = Math.hypot(vHalf, vTop - vBot);
    const lapAng = Math.atan2(vHalf, vTop - vBot);
    for (const side of [1, -1] as const) {
      // Lapela larga com vivo claro na borda + ponta da gola (entalhe) no alto.
      sp.box(0.044, lapLen + 0.01, 0.01, lapel, {
        x: side * (vHalf / 2 + 0.02),
        y: (vTop + vBot) / 2 + 0.004,
        z: vz + 0.009,
        rz: -side * lapAng,
      }, { grad: 0 });
      sp.box(0.004, lapLen, 0.011, edge, {
        x: side * (vHalf / 2 - 0.001),
        y: (vTop + vBot) / 2,
        z: vz + 0.0095,
        rz: -side * lapAng,
      }, { grad: 0 });
      sp.box(0.034, 0.024, 0.01, lapel, { x: side * (vHalf + 0.03), y: vTop - 0.012, z: vz + 0.004, rz: side * 0.55 }, { grad: 0 });
      // Bolso com lapela nos quadris.
      const hp = onTorso(side * 0.1 * bw, 0.585);
      sp.box(0.078, 0.016, 0.008, shade(sh, -0.08), { x: side * 0.1 * bw, y: 0.585, z: hp.z + 0.003, ry: hp.ry }, { grad: 0 });
      sp.box(0.078, 0.003, 0.009, seam, { x: side * 0.1 * bw, y: 0.593, z: hp.z + 0.003, ry: hp.ry }, { grad: 0 });
    }
    // Gola do paletó por trás do pescoço.
    sp.torus(0.07, 0.017, lapel, { y: neckTop - 0.012, rx: -HALF_PI }, Math.PI, 5, 12);
    sp.torus(0.058, 0.013, innerCol, { y: neckTop, rx: HALF_PI, sy: 0.9 }, TAU, 5, 16);
    // Bolso do peito (esquerdo) com lenço na cor de destaque.
    {
      const px = 0.098 * bw;
      const pp = onTorso(px, 0.79);
      sp.box(0.056, 0.005, 0.006, seam, { x: px, y: 0.786, z: pp.z + 0.003, ry: pp.ry }, { grad: 0 });
      sp.push({ x: px, y: 0.795, z: pp.z + 0.004, ry: pp.ry }, () => {
        sp.box(0.044, 0.012, 0.006, look.accent, {}, { grad: 0 });
        for (const dx of [-0.013, 0.008]) sp.box(0.016, 0.016, 0.005, shade(look.accent, 0.12), { x: dx, y: 0.008, rz: 0.78 }, { grad: 0 });
      });
    }
    if (look.openCollar) {
      // Gola aberta: pele no decote + pontas da gola por cima das lapelas.
      const throat = new THREE.Shape();
      throat.moveTo(-0.028, vTop);
      throat.lineTo(0, vTop - 0.062);
      throat.lineTo(0.028, vTop);
      throat.closePath();
      const tGeo = new THREE.ExtrudeGeometry(throat, { depth: 0.004, bevelEnabled: false, curveSegments: 1 });
      sp.add(tGeo, skinShade, { z: vz + 0.004 }, { grad: 0 });
      tGeo.dispose();
      for (const side of [1, -1] as const) {
        const cp = onTorso(side * 0.05, 0.856);
        sp.box(0.052, 0.04, 0.008, innerCol, {
          x: side * 0.05,
          y: 0.856,
          z: cp.z + 0.018,
          ry: cp.ry,
          rz: side * 0.95,
          rx: -0.25,
        }, { grad: 0 });
      }
    }
    for (const by of [0.665, 0.615]) sp.sphere(0.0095, '#1E1A18', { y: by, z: onTorso(0, by).z + 0.004, sz: 0.6 }, 8, 5);
    if (outfit === 'suit') {
      sp.box(0.026, 0.022, 0.012, C.sage, { y: 0.868, z: vz + 0.008 }, { grad: 0 });
      const tie = new THREE.Shape();
      tie.moveTo(-0.012, 0.86);
      tie.lineTo(0.012, 0.86);
      tie.lineTo(0.019, 0.735);
      tie.lineTo(0, 0.712);
      tie.lineTo(-0.019, 0.735);
      tie.closePath();
      const tieGeo = new THREE.ExtrudeGeometry(tie, { depth: 0.008, bevelEnabled: false, curveSegments: 1 });
      sp.add(tieGeo, C.sage, { z: vz + 0.004 }, { grad: 0.15 });
      tieGeo.dispose();
      const pq = onTorso(0.088 * bw, 0.8);
      sp.box(0.034, 0.014, 0.008, C.creme, { x: 0.088 * bw, y: 0.8, z: pq.z + 0.004, ry: pq.ry, rz: 0.12 }, { grad: 0 });
    } else {
      // Pino Δ ouro na lapela.
      const pin = onTorso(0.066, 0.828);
      const tri = triangleRing(0.019, 0.0048, 0.004);
      sp.add(tri, C.goldBright, { x: 0.066, y: 0.828, z: pin.z + 0.017, rz: -lapAng * 0.5 }, { grad: 0 });
      tri.dispose();
    }
  }
  if (!jacket) {
    // Crachá: cartão creme com faixa na cor de destaque.
    const bx = 0.078 * bw;
    const by = 0.765;
    const p = onTorso(bx, by);
    sp.push({ x: bx, y: by, z: p.z + 0.004, ry: p.ry }, () => {
      sp.box(0.044, 0.058, 0.007, C.white, {}, { grad: 0 });
      sp.box(0.045, 0.017, 0.008, look.accent, { y: 0.02 }, { grad: 0 });
      sp.box(0.026, 0.004, 0.008, shade(look.accent, -0.2), { y: -0.012 }, { grad: 0 });
    });
  }

  // ── Braços ──
  const hand = shade(skin, -0.02);
  for (const side of [1, -1] as const) {
    const x = side * SHOULDER_X * bw;
    const shB = G[side > 0 ? B_SHL : B_SHR];
    const elB = G[side > 0 ? B_ELL : B_ELR];
    const haB = G[side > 0 ? B_HAL : B_HAR];
    // Esferas de junta claramente maiores ou menores que os cilindros (iguais geram "losangos" de z-fight).
    shB.sphere((shortSleeve ? 0.058 : jacket ? 0.056 : 0.052) * bw, sh, { x, y: SHOULDER_Y - 0.006 }, 12, 8);
    if (shortSleeve) {
      shB.cyl(0.055 * bw, 0.058 * bw, 0.09, sh, { x, y: 0.82 }, 10, { grad: 0.05 });
      shB.cyl(0.043, 0.041, 0.105, skin, { x, y: (0.785 + ELBOW_Y) / 2 }, 10, { grad: 0.02 });
      elB.sphere(0.037, skin, { x, y: ELBOW_Y }, 8, 6);
      elB.cyl(0.04, 0.035, ELBOW_Y - WRIST_Y, skin, { x, y: (ELBOW_Y + WRIST_Y) / 2 }, 10, { grad: 0.02 });
    } else {
      shB.cyl(0.046 * bw, 0.047 * bw, SHOULDER_Y - ELBOW_Y, sh, { x, y: (SHOULDER_Y + ELBOW_Y) / 2 }, 10, { grad: 0.03 });
      elB.sphere(0.043 * bw, sh, { x, y: ELBOW_Y }, 8, 6);
      const cuffY = WRIST_Y + 0.012;
      elB.cyl(0.046 * bw, 0.042 * bw, ELBOW_Y - cuffY, sh, { x, y: (ELBOW_Y + cuffY) / 2 }, 10, { grad: 0.03 });
      if (jacket) {
        elB.cyl(0.04, 0.04, 0.02, innerCol, { x, y: cuffY - 0.006 }, 10, { grad: 0 });
      } else {
        elB.cyl(0.045 * bw, 0.045 * bw, hoodie ? 0.026 : 0.018, shade(sh, hoodie ? -0.12 : -0.08), {
          x,
          y: cuffY + 0.004,
        }, 10, { grad: 0 });
      }
    }
    haB.sphere(0.043, hand, { x, y: HAND_Y, z: 0.004, sx: 0.85, sy: 1.12, sz: 0.95 }, 10, 8);
    haB.sphere(0.017, hand, { x: x - side * 0.012, y: HAND_Y + 0.012, z: 0.034 }, 6, 5);
    if (look.bracelet && side > 0) haB.torus(0.037, 0.0062, '#C9CED1', { x, y: WRIST_Y - 0.006, rx: HALF_PI }, TAU, 5, 14);
  }

  // ── Cabeça ──
  const hd = G[B_HEAD];
  hd.cyl(0.05, 0.054, 0.1, skinShade, { y: 0.94 }, 10);
  hd.sphere(HEAD_R, skin, { y: HEAD_Y, sy: HEAD_B / HEAD_R, sz: HEAD_C / HEAD_R }, 18, 14);
  for (const side of [1, -1] as const) {
    hd.sphere(0.044, shade(skin, -0.04), { x: side * 0.226, y: 1.148, z: -0.005, sx: 0.42, sy: 1, sz: 0.72 }, 8, 6);
  }
  // Nariz, boca, bochechas, sobrancelhas.
  hd.sphere(0.019, shade(skin, -0.05), { y: 1.118, z: faceZ(0, 1.118) - 0.004, sy: 0.85, sz: 0.75 }, 8, 6);
  {
    const r = faceRot(0, MOUTH_Y);
    hd.torus(0.024, 0.0062, mix('#6B2E2A', skin, 0.3), {
      y: MOUTH_Y + 0.012,
      z: faceZ(0, MOUTH_Y + 0.012) - 0.002,
      rx: r.rx,
      rz: Math.PI,
    }, Math.PI, 5, 10);
  }
  const blush = mix(skin, '#E8847A', lumaOf(skin) > 0.55 ? 0.32 : 0.2);
  const brow = look.hairStyle === 'bald' ? shade(skin, -0.5) : mix(look.hair, '#2A211C', 0.3);
  for (const side of [1, -1] as const) {
    const cx = side * 0.125;
    const cr = faceRot(cx, 1.098);
    hd.sphere(0.03, blush, { x: cx, y: 1.098, z: faceZ(cx, 1.098) - 0.004, ry: cr.ry, sy: 0.6, sz: 0.3 }, 8, 6);
    const bx = side * 0.086;
    const br = faceRot(bx, 1.214);
    hd.box(0.056, 0.013, 0.012, brow, { x: bx, y: 1.214, z: faceZ(bx, 1.214) + 0.001, ry: br.ry, rx: br.rx, rz: -side * 0.1 }, { grad: 0 });
  }
  // Olhos (osso próprio para piscar).
  const ey = G[B_EYES];
  for (const side of [1, -1] as const) {
    const ex = side * 0.083;
    const er = faceRot(ex, EYE_Y);
    const ez = faceZ(ex, EYE_Y) - 0.004;
    ey.sphere(0.028, '#2A2420', { x: ex, y: EYE_Y, z: ez, ry: er.ry, rx: er.rx, sx: 0.8, sy: 1.15, sz: 0.45 }, 10, 8);
    ey.sphere(0.0078, C.white, { x: ex + 0.007, y: EYE_Y + 0.011, z: ez + 0.0105 }, 6, 4);
  }
  buildHair(hd, look);
  if (look.beard) buildBeard(hd, look);
  if (look.glasses) buildGlasses(hd, look.glassesStyle === 'rimless');

  // ── Itens de mão (ossos-filhos das mãos; escala ~0 quando guardados) ──
  const sx = SHOULDER_X * bw;
  {
    const mug = G[B_MUG];
    const mx = -sx + MUG_OFF[0];
    const my = HAND_Y + MUG_OFF[1];
    const mz = MUG_OFF[2];
    mug.cyl(0.04, 0.037, 0.085, C.white, { x: mx, y: my, z: mz }, 14, { grad: 0.06 });
    mug.cyl(0.0412, 0.0402, 0.02, C.sage, { x: mx, y: my + 0.004, z: mz }, 14, { grad: 0 });
    mug.cyl(0.033, 0.033, 0.004, '#4A2F1F', { x: mx, y: my + 0.0445, z: mz }, 12, { grad: 0 });
    mug.torus(0.021, 0.0065, C.white, { x: mx - 0.04, y: my + 0.002, z: mz }, TAU, 5, 12);
  }
  {
    const ph = G[B_PHONE];
    const px = -sx + PHONE_OFF[0];
    const py = HAND_Y + PHONE_OFF[1];
    const pz = PHONE_OFF[2];
    ph.box(0.011, 0.075, 0.038, '#1E2220', { x: px, y: py, z: pz }, { grad: 0 });
    ph.box(0.002, 0.066, 0.031, '#5E8F7A', { x: px + 0.0062, y: py, z: pz }, { grad: 0 });
  }
  {
    const pp = G[B_PAPERS];
    pp.box(0.006, 0.21, 0.16, C.sage, { x: sx + 0.034, y: HAND_Y - 0.055, z: 0.03 }, { grad: 0 });
    pp.box(0.012, 0.2, 0.15, C.white, { x: sx + 0.026, y: HAND_Y - 0.05, z: 0.03 }, { grad: 0 });
  }
  {
    const lp = G[B_LAPTOP];
    const lx = sx + 0.036;
    const ly = HAND_Y - 0.09;
    lp.box(0.022, 0.23, 0.31, '#3A3F3B', { x: lx, y: ly, z: 0.02 }, { grad: 0.05 });
    lp.box(0.023, 0.004, 0.302, '#252826', { x: lx, y: ly - 0.004, z: 0.02 }, { grad: 0 });
    const logo = triangleRing(0.03, 0.008, 0.002);
    lp.add(logo, C.creme, { x: lx + 0.0115, y: ly + 0.02, z: 0.02, ry: HALF_PI }, { grad: 0 });
    logo.dispose();
    lp.sphere(0.006, C.goldBright, { x: lx + 0.012, y: ly + 0.02 + 0.033, z: 0.02 }, 6, 4);
  }
  {
    // Segmentos ao longo de +Z (cyl gira com rx = π/2: rTop fica do lado da ponta).
    const cue = G[B_CUE];
    const seg = (z0: number, z1: number, rBack: number, rFront: number, color: string) =>
      cue.cyl(rFront, rBack, z1 - z0, color, { x: -sx, y: HAND_Y, z: (z0 + z1) / 2, rx: HALF_PI }, 8, { grad: 0 });
    const b = -CUE_BACK;
    const tip = CUE_LEN - CUE_BACK;
    seg(b, b + 0.012, 0.0158, 0.0165, '#1E1A18');
    seg(b + 0.012, b + 0.33, 0.0165, 0.0148, C.walnutDark);
    seg(b + 0.33, b + 0.344, 0.0152, 0.0152, C.gold);
    seg(b + 0.344, b + 0.47, 0.0148, 0.0134, C.sageDeep);
    seg(b + 0.47, tip - 0.03, 0.0128, 0.0086, mix(C.oakLight, C.creme, 0.45));
    seg(tip - 0.03, tip - 0.008, 0.0086, 0.0086, C.white);
    seg(tip - 0.008, tip, 0.0084, 0.0078, '#4E6E8E');
  }
  {
    // Controle: +Y = face de cima (botões), -Z = lado das pegadas (voltado para quem joga).
    const pad = G[B_PAD];
    const body = '#2E3330';
    const dark = '#191C1A';
    pad.push({ x: -sx, y: HAND_Y }, () => {
      pad.rbox(0.16, 0.03, 0.068, 0.013, body, {}, { grad: 0.15 });
      for (const side of [1, -1] as const) {
        pad.sphere(1, body, { x: side * 0.062, y: -0.009, z: -0.034, rx: 0.45, sx: 0.029, sy: 0.024, sz: 0.046 }, 8, 6);
        pad.box(0.036, 0.01, 0.014, dark, { x: side * 0.052, y: 0.007, z: 0.034 }, { grad: 0 });
      }
      pad.cyl(0.011, 0.012, 0.013, dark, { x: 0.04, y: 0.019, z: 0.007 }, 8, { grad: 0 });
      pad.cyl(0.011, 0.012, 0.013, dark, { x: -0.022, y: 0.019, z: -0.016 }, 8, { grad: 0 });
      pad.box(0.026, 0.005, 0.008, dark, { x: 0.022, y: 0.016, z: -0.016 }, { grad: 0 });
      pad.box(0.008, 0.005, 0.026, dark, { x: 0.022, y: 0.016, z: -0.016 }, { grad: 0 });
      const buttons = [C.sageBright, C.goldBright, C.creme, C.sage] as const;
      buttons.forEach((col, i) => {
        const a = (i * TAU) / 4;
        pad.sphere(0.0065, col, { x: -0.048 + Math.cos(a) * 0.013, y: 0.016, z: 0.005 + Math.sin(a) * 0.013 }, 6, 4);
      });
      pad.box(0.034, 0.004, 0.006, C.sageBright, { y: 0.0155, z: 0.026 }, { grad: 0 });
    });
  }
  // Ponto ouro no ápice do Δ (o anel em si é uma malha à parte, com cor de estado).
  G[B_MARKER].sphere(0.021, C.goldBright, { y: MARKER_Y + MARKER_R + 0.006 }, 10, 8);

  // ── Skinning rígido + mescla ──
  const parts: THREE.BufferGeometry[] = [];
  for (let bi = 0; bi < BONE_COUNT; bi++) {
    const g = G[bi].build();
    if (!g) continue;
    const n = g.getAttribute('position').count;
    const si = new Uint16Array(n * 4);
    const sw = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      si[i * 4] = bi;
      sw[i * 4] = 1;
    }
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    parts.push(g);
  }
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  const geometry = weldVertices(merged);
  merged.dispose();
  return { geometry, defs };
}

/**
 * Solda vértices idênticos (posição, normal, cor, osso) e gera índice. Equivale ao
 * mergeVertices do three para este layout, mas com hash numérico — ~10x mais rápido,
 * o que importa porque o escritório monta dezenas de personagens de uma vez.
 */
function weldVertices(src: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = src.getAttribute('position').array as Float32Array;
  const nor = src.getAttribute('normal').array as Float32Array;
  const col = src.getAttribute('color').array as Float32Array;
  const bone = src.getAttribute('skinIndex').array as Uint16Array;
  const n = pos.length / 3;
  const K = 10;
  const q = new Int32Array(n * K);
  const uniq = new Int32Array(n);
  const chain = new Int32Array(n);
  const bucket = new Map<number, number>();
  const index = n < 65536 ? new Uint16Array(n) : new Uint32Array(n);
  let count = 0;
  for (let i = 0; i < n; i++) {
    const o = i * K;
    q[o] = Math.round(pos[i * 3] * 1e5);
    q[o + 1] = Math.round(pos[i * 3 + 1] * 1e5);
    q[o + 2] = Math.round(pos[i * 3 + 2] * 1e5);
    q[o + 3] = Math.round(nor[i * 3] * 1e3);
    q[o + 4] = Math.round(nor[i * 3 + 1] * 1e3);
    q[o + 5] = Math.round(nor[i * 3 + 2] * 1e3);
    q[o + 6] = Math.round(col[i * 3] * 1e3);
    q[o + 7] = Math.round(col[i * 3 + 1] * 1e3);
    q[o + 8] = Math.round(col[i * 3 + 2] * 1e3);
    q[o + 9] = bone[i * 4];
    let h = 2166136261;
    for (let k = 0; k < K; k++) h = Math.imul(h ^ q[o + k], 16777619);
    const first = bucket.get(h);
    let u = first ?? -1;
    while (u >= 0) {
      const p = uniq[u] * K;
      let same = true;
      for (let k = 0; k < K; k++) {
        if (q[p + k] !== q[o + k]) {
          same = false;
          break;
        }
      }
      if (same) break;
      u = chain[u];
    }
    if (u < 0) {
      u = count++;
      uniq[u] = i;
      chain[u] = first ?? -1;
      bucket.set(h, u);
    }
    index[i] = u;
  }
  const out = new THREE.BufferGeometry();
  const copy = (name: string, size: number, Ctor: Float32ArrayConstructor | Uint16ArrayConstructor) => {
    const a = src.getAttribute(name).array as ArrayLike<number>;
    const dst = new Ctor(count * size);
    for (let u = 0; u < count; u++) {
      const from = uniq[u] * size;
      for (let k = 0; k < size; k++) dst[u * size + k] = a[from + k];
    }
    out.setAttribute(name, new THREE.BufferAttribute(dst, size));
  };
  copy('position', 3, Float32Array);
  copy('normal', 3, Float32Array);
  copy('color', 3, Float32Array);
  copy('skinIndex', 4, Uint16Array);
  copy('skinWeight', 4, Float32Array);
  out.setIndex(new THREE.BufferAttribute(index, 1));
  return out;
}

function buildHair(b: GeoBuilder, look: CharacterLook): void {
  const col = look.hair;
  const cy = HEAD_Y + 0.008;
  const cz = -0.006;
  const A = HEAD_A + 0.016;
  const B = HEAD_B + 0.018;
  const Cz = HEAD_C + 0.016;
  const shell = (
    front: number,
    side: number,
    back: number,
    o: { grow?: number; top?: number; flare?: number; fw?: number; color?: string; taper?: number } = {},
  ) => {
    const g0 = o.grow ?? 0;
    const geo = shellGeo(A + g0, B + g0 + (o.top ?? 0), Cz + g0, 0, TAU, hairline(front, side, back, o.fw ?? 0.5), 24, 10, o.flare ?? 0, o.taper ?? 0.05);
    b.add(geo, o.color ?? col, { y: cy, z: cz }, { grad: 0.14 });
    geo.dispose();
  };
  /** Mechas na franja: quebram a borda lisa da casca (fica cabelo, não capacete). */
  const fringe = (theta: number, spots: readonly number[], size: number, sweep = 0, color = col) => {
    spots.forEach((d, i) => {
      const phi = HALF_PI + d;
      const sz = size * (i % 2 === 0 ? 0.92 : 1.08);
      const th = theta + 0.05;
      const st = Math.sin(th);
      b.sphere(1, color, {
        x: A * -Math.cos(phi) * st,
        y: cy + B * Math.cos(th) - 0.004,
        z: cz + Cz * Math.sin(phi) * st - 0.004,
        ry: Math.atan2(-Math.cos(phi), Math.sin(phi)),
        rx: -(HALF_PI - th),
        rz: sweep,
        sx: sz,
        sy: sz * 0.62,
        sz: sz * 0.34,
      }, 8, 5);
    });
  };
  switch (look.hairStyle) {
    case 'bald':
      return;
    case 'buzz':
      shell(1.15, 1.52, 2.12, { grow: -0.009, color: mix(col, look.skin, 0.32), taper: 0.03 });
      return;
    case 'short':
      shell(1.1, 1.5, 2.2, { top: 0.012 });
      fringe(1.1, [-0.42, -0.14, 0.14, 0.42], 0.055);
      return;
    case 'side':
      shell(1.08, 1.48, 2.2, { top: 0.018 });
      fringe(1.06, [-0.5, -0.22, 0.06, 0.32], 0.066, -0.45);
      b.sphere(1, col, { x: 0.1, y: cy + 0.17, z: 0.1, sx: 0.12, sy: 0.05, sz: 0.1, rz: -0.55, rx: 0.5 }, 10, 6);
      return;
    case 'bob':
      shell(1.3, 2.25, 2.32, { fw: 0.55, flare: 0.1, grow: 0.006, top: 0.01, taper: 0 });
      fringe(1.26, [-0.36, -0.12, 0.12, 0.36], 0.05);
      return;
    case 'long':
      shell(1.3, 2.3, 2.45, { fw: 0.55, flare: 0.08, grow: 0.006, top: 0.01, taper: 0 });
      fringe(1.26, [-0.3, 0, 0.3], 0.052);
      b.sphere(1, col, { y: 1.0, z: -0.13, sx: 0.2, sy: 0.27, sz: 0.1 }, 12, 10);
      for (const side of [1, -1] as const) {
        b.sphere(1, col, { x: side * 0.17, y: 1.0, z: 0.02, sx: 0.055, sy: 0.15, sz: 0.07 }, 10, 8);
      }
      return;
    case 'bun':
      shell(1.12, 1.45, 1.95);
      b.sphere(0.088, col, { y: HEAD_Y + 0.2, z: -0.13 }, 12, 10);
      b.torus(0.05, 0.012, shade(col, -0.3), { y: HEAD_Y + 0.172, z: -0.112, rx: -2.14 }, TAU, 5, 14);
      return;
    case 'ponytail':
      shell(1.12, 1.48, 2.0, { top: 0.008 });
      b.sphere(0.03, look.accent, { y: HEAD_Y + 0.07, z: -0.238 }, 8, 6);
      b.sphere(1, col, { y: HEAD_Y - 0.05, z: -0.27, sx: 0.06, sy: 0.15, sz: 0.06, rx: 0.3 }, 10, 8);
      return;
    case 'quiff': {
      // Penteado para trás, liso e com brilho: laterais rentes e um topete baixo na frente.
      const sheen = shade(col, 0.07);
      shell(1.12, 1.55, 2.2, { top: 0.014, grow: -0.002 });
      b.sphere(1, col, { y: cy + 0.188, z: -0.03, sx: 0.155, sy: 0.058, sz: 0.205, rx: -0.1 }, 16, 10);
      b.sphere(1, col, { y: cy + 0.205, z: 0.085, sx: 0.14, sy: 0.058, sz: 0.095, rx: -0.5 }, 14, 9);
      b.sphere(1, sheen, { x: 0.045, y: cy + 0.238, z: 0.0, sx: 0.022, sy: 0.008, sz: 0.13, rx: -0.12 }, 8, 5);
      return;
    }
    case 'curly': {
      const line = hairline(1.05, 1.45, 2.1);
      shell(1.05, 1.45, 2.1, { grow: -0.004 });
      const N = 64;
      const light = shade(col, 0.08);
      for (let i = 0; i < N; i++) {
        const yv = 1 - (2 * (i + 0.5)) / N;
        const th = Math.acos(yv);
        const phi = fract((i * 0.381966) + 0.25) * TAU;
        if (th > line(phi)[1] - 0.12) continue;
        const rr = Math.sin(th);
        const r = 0.055 + (0.016 * ((i * 7) % 5)) / 4;
        b.ico(r, i % 3 === 0 ? light : col, {
          x: A * -Math.cos(phi) * rr,
          y: cy + B * yv,
          z: cz + Cz * Math.sin(phi) * rr,
          rx: i * 0.7,
          ry: i * 1.3,
        });
      }
      return;
    }
  }
}

function buildBeard(b: GeoBuilder, look: CharacterLook): void {
  const out: [number, number] = [0, 2.95];
  const range: ThetaRange = (phi) => {
    out[0] = 2.1 + (1.85 - 2.1) * sstep(0.2, 1.25, fromFront(phi));
    return out;
  };
  const col = shade(look.hair, -0.04);
  if (look.beardStyle === 'light') {
    // Sombra de barba nas bochechas + barba cheia rente à mandíbula + bigode fino + cavanhaque.
    const g = shellGeo(HEAD_A + 0.004, HEAD_B + 0.005, HEAD_C + 0.005, 0.1 * Math.PI, 0.8 * Math.PI, range, 16, 6);
    b.add(g, mix(look.hair, look.skin, 0.5), { y: HEAD_Y, z: 0.004 }, { grad: 0.06 });
    g.dispose();
    const jawOut: [number, number] = [0, 2.95];
    const jaw: ThetaRange = (phi) => {
      jawOut[0] = 2.4 + (2.15 - 2.4) * sstep(0.2, 1.25, fromFront(phi));
      return jawOut;
    };
    const j = shellGeo(HEAD_A + 0.009, HEAD_B + 0.011, HEAD_C + 0.011, 0.1 * Math.PI, 0.8 * Math.PI, jaw, 16, 6);
    b.add(j, col, { y: HEAD_Y, z: 0.004 }, { grad: 0.08 });
    j.dispose();
    b.sphere(0.03, col, { y: 1.096, z: faceZ(0, 1.096) - 0.002, sx: 1.3, sy: 0.27, sz: 0.5 }, 10, 6);
    b.sphere(0.03, col, { y: 1.035, z: faceZ(0, 1.035) - 0.006, sx: 0.95, sy: 0.85, sz: 0.5 }, 10, 6);
    return;
  }
  const g = shellGeo(HEAD_A + 0.01, HEAD_B + 0.012, HEAD_C + 0.012, 0.1 * Math.PI, 0.8 * Math.PI, range, 16, 6);
  b.add(g, col, { y: HEAD_Y, z: 0.004 }, { grad: 0.1 });
  g.dispose();
  b.sphere(0.03, col, { y: 1.094, z: faceZ(0, 1.094) - 0.003, sx: 1.5, sy: 0.38, sz: 0.55 }, 10, 6);
}

function buildGlasses(b: GeoBuilder, rimless: boolean): void {
  const y = EYE_Y;
  if (rimless) {
    // Lentes retangulares sem aro (só o contorno claro), ponte e hastes douradas.
    const edge = '#E9EEEC';
    const metal = C.goldBright;
    for (const side of [1, -1] as const) {
      b.push({ x: side * 0.086, y, z: 0.241, ry: side * 0.3 }, () => {
        b.box(0.088, 0.0045, 0.0045, edge, { y: 0.026 }, { grad: 0 });
        b.box(0.082, 0.0045, 0.0045, edge, { y: -0.025 }, { grad: 0 });
        b.box(0.0045, 0.05, 0.0045, edge, { x: side * 0.043 }, { grad: 0 });
        b.box(0.0045, 0.046, 0.0045, edge, { x: -side * 0.042 }, { grad: 0 });
      });
      barXZ(b, side * 0.127, 0.222, side * 0.205, 0.145, y + 0.016, 0.006, metal);
      barXZ(b, side * 0.205, 0.145, side * 0.24, 0.02, y + 0.016, 0.006, metal);
    }
    b.cyl(0.0035, 0.0035, 0.05, metal, { y: y + 0.02, z: 0.247, rz: HALF_PI }, 5, { grad: 0 });
    return;
  }
  const frame = C.charcoal;
  for (const side of [1, -1] as const) {
    b.torus(0.04, 0.0055, frame, { x: side * 0.085, y, z: 0.238, ry: side * 0.3 }, TAU, 4, 16);
    barXZ(b, side * 0.123, 0.226, side * 0.205, 0.145, y + 0.006, 0.008, frame);
    barXZ(b, side * 0.205, 0.145, side * 0.24, 0.02, y + 0.006, 0.008, frame);
  }
  b.cyl(0.005, 0.005, 0.052, frame, { y: y + 0.008, z: 0.245, rz: HALF_PI }, 5, { grad: 0 });
}

// ─── Pose procedural ─────────────────────────────────────────────────────────

const F_SPINE = 0;
const F_ROOT = 1;
const F_HEAD = 2;

interface IkReq {
  w: number;
  frame: number;
  t: THREE.Vector3;
  /** Alvo secundário (outro referencial) misturado ao principal por k2 — ex.: caneca indo à boca. */
  t2: THREE.Vector3;
  frame2: number;
  k2: number;
  /** Direção para onde o cotovelo aponta, relativa ao ombro (referencial do spine). */
  pole: THREE.Vector3;
}

interface EvalIn {
  /** Tempo próprio do personagem (s, com fase e ritmo individuais). */
  tt: number;
  /** Tempo desde o início do AnimState atual. */
  tau: number;
  /** 0 = em pé, 1 = sentado. */
  s: number;
  /** Altura atual do osso do quadril (já considera sentar). */
  hipBase: number;
  /** Inclinação para baixo das coxas quando sentado. */
  thD: number;
  /** Alongamento da canela quando sentado (pés alcançam o chão). */
  shinK: number;
  speed: number;
  walkPh: number;
  held: HeldItem;
  relaxed: boolean;
  /** Ombro em X (já com `build`). */
  sx: number;
  phase: number;
  ikL: IkReq;
  ikR: IkReq;
}

const _e = new THREE.Euler();
const _q = new THREE.Quaternion();
const _qa = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _S = new THREE.Vector3();
const _d = new THREE.Vector3();
const _a1 = new THREE.Vector3();
const _b1 = new THREE.Vector3();
const _c1 = new THREE.Vector3();
const _a2 = new THREE.Vector3();
const _b2 = new THREE.Vector3();
const _c2 = new THREE.Vector3();
const _m1 = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const X_AXIS = new THREE.Vector3(1, 0, 0);
const Q_PHONE_TEXT = new THREE.Quaternion()
  .setFromAxisAngle(X_AXIS, -2.18)
  .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -HALF_PI));
const Q_LAP = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -HALF_PI);
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const Q_CUE_UP = new THREE.Quaternion().setFromUnitVectors(Z_AXIS, new THREE.Vector3(0, 1, 0));
const _qc = new THREE.Quaternion();
const _qd = new THREE.Quaternion();
const _hr = new THREE.Vector3();
const _hl = new THREE.Vector3();
const _w = new THREE.Vector3();
/** Origem dos ossos de item no referencial da mão (centro da mão). */
const ITEM_REST = new THREE.Vector3(0, HAND_Y - WRIST_Y, 0);
/** Linha da tacada (referencial raiz): pegada ao lado do quadril direito e ponte sobre a mesa. */
const AIM_GRIP: readonly [number, number, number] = [-0.15, 0.775, -0.1];
const AIM_BRIDGE: readonly [number, number, number] = [-0.03, 0.755, 0.44];
/** Meia distância entre as pegadas do controle (= mãos na pose de jogo). */
const PAD_GRIP_X = 0.064;
/** Centro do controle relativo à mão direita (referencial do corpo) quando seguro com uma mão. */
const PAD_ONE_HAND = new THREE.Vector3(0.058, 0.01, 0.034);
/** Centro do controle relativo ao ponto médio das mãos: as pegadas ficam nas palmas. */
const PAD_TWO_HANDS = new THREE.Vector3(0, 0.024, 0.028);

function writeQ(o: Float32Array, bone: number, q: THREE.Quaternion): void {
  const i = bone * 4;
  o[i] = q.x;
  o[i + 1] = q.y;
  o[i + 2] = q.z;
  o[i + 3] = q.w;
}

function readQ(o: Float32Array, bone: number, q: THREE.Quaternion): THREE.Quaternion {
  const i = bone * 4;
  return q.set(o[i], o[i + 1], o[i + 2], o[i + 3]);
}

function fk(o: Float32Array, bone: number, x: number, y: number, z: number, order: THREE.EulerOrder): void {
  _e.set(x, y, z, order);
  writeQ(o, bone, _q.setFromEuler(_e));
}

function req(ik: IkReq, w: number, frame: number, tx: number, ty: number, tz: number, px: number, py: number, pz: number): void {
  ik.w = w;
  ik.frame = frame;
  ik.k2 = 0;
  ik.t.set(tx, ty, tz);
  ik.pole.set(px, py, pz);
}

/** Leva `p` (referencial raiz ou cabeça) para o referencial do spine usando a pose em `o`. */
function toSpine(o: Float32Array, frame: number, p: THREE.Vector3): void {
  if (frame === F_ROOT) {
    p.y -= o[S_ROOT_Y] + o[S_HIP_Y];
    p.z -= o[S_HIP_Z];
    p.applyQuaternion(readQ(o, B_HIPS, _qa).invert());
    p.y -= SPINE_Y - HIP_Y;
    p.applyQuaternion(readQ(o, B_SPINE, _qa).invert());
  } else if (frame === F_HEAD) {
    p.applyQuaternion(readQ(o, B_HEAD, _qa));
    p.y += NECK_Y - SPINE_Y;
  }
}

/**
 * IK analítico de 2 ossos (ombro + cotovelo-dobradiça) no referencial do spine.
 * Mistura sobre o FK já escrito em `o` com o peso do pedido.
 */
function solveArm(o: Float32Array, side: 1 | -1, sx: number, ik: IkReq): void {
  const shBone = side > 0 ? B_SHL : B_SHR;
  const elBone = side > 0 ? B_ELL : B_ELR;
  _v.copy(ik.t);
  toSpine(o, ik.frame, _v);
  if (ik.k2 > 0) {
    _v2.copy(ik.t2);
    toSpine(o, ik.frame2, _v2);
    _v.lerp(_v2, clamp(ik.k2, 0, 1));
  }
  _S.set(side * sx, SHOULDER_Y - SPINE_Y, 0);
  _d.subVectors(_v, _S);
  const L1 = UPPER_ARM;
  const L2 = FOREARM;
  const dist = clamp(_d.length(), Math.abs(L1 - L2) + 0.01, L1 + L2 - 0.002);
  const cosG = clamp((L1 * L1 + L2 * L2 - dist * dist) / (2 * L1 * L2), -1, 1);
  const flex = Math.PI - Math.acos(cosG);
  // Referencial local do braço (pose de ligação, já com o cotovelo dobrado).
  _a1.set(0, -L1 - L2 * Math.cos(flex), L2 * Math.sin(flex)).normalize();
  _b1.set(0, -1, 0).addScaledVector(_a1, _a1.y).normalize();
  _c1.crossVectors(_a1, _b1);
  // Referencial alvo.
  _a2.copy(_d).normalize();
  _b2.copy(ik.pole).addScaledVector(_a2, -ik.pole.dot(_a2));
  if (_b2.lengthSq() < 1e-8) _b2.set(0, -1, 0).addScaledVector(_a2, _a2.y);
  _b2.normalize();
  _c2.crossVectors(_a2, _b2);
  _m1.makeBasis(_a1, _b1, _c1).transpose();
  _m2.makeBasis(_a2, _b2, _c2).multiply(_m1);
  _q.setFromRotationMatrix(_m2);
  const w = clamp(ik.w, 0, 1);
  if (w < 0.999) _q.copy(readQ(o, shBone, _qb).slerp(_q, w));
  writeQ(o, shBone, _q);
  _q.setFromAxisAngle(X_AXIS, -flex);
  if (w < 0.999) _q.copy(readQ(o, elBone, _qb).slerp(_q, w));
  writeQ(o, elBone, _q);
}

/** Olhar em volta de vez em quando (yaw da cabeça). */
function lookAround(tt: number, phase: number): number {
  const u = fract(tt / 9 + phase);
  return 0.5 * (bump(u, 0.12, 0.3) - bump(u, 0.55, 0.72));
}

/** Pedido padrão "mãos no colo" (referencial raiz) com peso w. */
function lapHands(e: EvalIn, hipZ: number, w: number): void {
  const pivot = e.hipBase - (HIP_Y - LEG_TOP);
  const handZ = hipZ + 0.11;
  const top = pivot + 0.064 - (handZ - hipZ) * Math.tan(e.thD) + 0.036;
  req(e.ikL, w, F_ROOT, 0.105, top, handZ, 0.14, -0.2, -0.25);
  req(e.ikR, w, F_ROOT, -0.105, top, handZ, -0.14, -0.2, -0.25);
}

function evaluate(o: Float32Array, anim: AnimState, e: EvalIn): void {
  const tt = e.tt;
  const s = e.s;
  const st = 1 - s;
  const br = Math.sin(tt * 1.7);
  const relaxSit = e.relaxed ? 1 : 0;

  let hipY = e.hipBase;
  let hipZ = (relaxSit ? -0.05 : -0.03) * s;
  let rootY = 0;
  const hpX = 0;
  let hpY = 0;
  let hpZ = 0;
  let spX = 0.012 * br + (relaxSit ? -0.05 : 0.03) * s;
  let spY = 0;
  let spZ = 0;
  let hdX = 0.02 * Math.sin(tt * 0.37);
  let hdY = 0;
  let hdZ = 0;
  const thSit = -(HALF_PI - e.thD) * s;
  const knSit = (HALF_PI - e.thD) * s;
  let thLx = thSit;
  let thRx = thSit;
  let thLz = 0.07 * s;
  let thRz = -0.07 * s;
  let knL = knSit;
  let knR = knSit;
  let shLx = 0.03 * Math.sin(tt * 0.6);
  const shLy = 0;
  let shLz = 0.13 + 0.012 * br;
  let elL = -0.16;
  let shRx = 0.03 * Math.sin(tt * 0.6 + 1.3);
  let shRy = 0;
  let shRz = -(0.13 + 0.012 * br);
  let elR = -0.16;
  let haLx = 0;
  let haRx = 0;
  // Pé: além de nivelar a sola, dobra no impulso (dedo para baixo) e no apoio do calcanhar.
  let ftL = 0;
  let ftR = 0;
  let haLz = 0;
  let haRz = 0;
  let mugTilt = 0;
  let phoneEar = 0;
  let cueAim = 0;
  let cueLift = 0.012;
  let pad = 0;
  let padPitch = -0.25;
  let padRoll = 0;
  let rightBusy = false;
  let leftBusy = false;
  const L = e.ikL;
  const R = e.ikR;
  L.w = 0;
  R.w = 0;
  if (s > 0.001) lapHands(e, hipZ, s);

  switch (anim) {
    case 'walk': {
      const ph = e.walkPh;
      const sn = Math.sin(ph);
      const cs = Math.cos(ph);
      const amp = 0.55 * clamp(0.45 + e.speed * 0.45, 0.6, 1.1);
      thLx = -amp * sn;
      thRx = amp * sn;
      thLz = 0.02;
      thRz = -0.02;
      knL = 0.08 + 0.95 * amp * Math.max(0, cs);
      knR = 0.08 + 0.95 * amp * Math.max(0, -cs);
      ftL = 0.55 * Math.max(0, thLx) - 0.2 * Math.max(0, -thLx);
      ftR = 0.55 * Math.max(0, thRx) - 0.2 * Math.max(0, -thRx);
      hipY = HIP_Y + 0.006 - 0.045 * sn * sn;
      hipZ = 0;
      hpY = -0.07 * sn;
      hpZ = 0.025 * sn;
      spY = 0.12 * sn;
      spX = 0.06 + 0.012 * sn * sn;
      hdY = -0.05 * sn;
      hdX = 0.03;
      const arm = 0.42 * amp / 0.55;
      shLx = arm * sn;
      shRx = -arm * sn;
      shLz = 0.12;
      shRz = -0.12;
      elL = -0.2 - 0.3 * Math.max(0, -sn);
      elR = -0.2 - 0.3 * Math.max(0, sn);
      break;
    }
    case 'idle':
    case 'sit': {
      const sway = Math.sin(tt * 0.5);
      hpZ = 0.025 * sway * st;
      thLz -= hpZ;
      thRz -= hpZ;
      spZ = -0.012 * sway * st;
      hdY = lookAround(tt, e.phase);
      hdX += 0.02 * s;
      break;
    }
    case 'sitType': {
      hipZ = -0.01 * s;
      spX = 0.11 + 0.01 * br;
      hdX = 0.05 + 0.025 * Math.sin(tt * 2.3);
      hdY = 0.06 * Math.sin(tt * 0.7);
      const tap = tt * 14;
      req(L, 1, F_ROOT, 0.11, 0.69 + 0.006 * Math.sin(tap), 0.27 + 0.008 * Math.sin(tt * 3.1), 0.28, -0.22, -0.12);
      req(R, 1, F_ROOT, -0.11, 0.69 + 0.006 * Math.sin(tap + Math.PI), 0.27 + 0.008 * Math.sin(tt * 2.7 + 1), -0.28, -0.22, -0.12);
      haLx = 0.12 * Math.sin(tap);
      haRx = 0.12 * Math.sin(tap + Math.PI);
      rightBusy = true;
      leftBusy = true;
      break;
    }
    case 'sitTalk':
    case 'standTalk': {
      hdX += 0.05 * Math.sin(tt * 3.1);
      hdZ = 0.08 * Math.sin(tt * 0.9);
      hdY = 0.12 * Math.sin(tt * 0.45);
      const g = Math.sin(tt * 0.85);
      const wR = sstep(-0.2, 0.6, g);
      const wL = sstep(-0.2, 0.6, -g) * 0.85;
      if (anim === 'standTalk' || s < 0.5) {
        const sway = Math.sin(tt * 0.5);
        hpZ = 0.02 * sway * st;
        thLz -= hpZ;
        thRz -= hpZ;
        if (wR > 0.01) req(R, wR, F_SPINE, -0.15, 0.08 + 0.04 * Math.sin(tt * 2.7), 0.21, -0.3, -0.15, -0.1);
        if (wL > 0.01) req(L, wL, F_SPINE, 0.15, 0.06 + 0.04 * Math.sin(tt * 2.3 + 1), 0.2, 0.3, -0.15, -0.1);
      } else {
        // Sentado: gesticula com uma mão por vez; a outra fica no colo.
        if (wR > 0.3) req(R, (wR - 0.3) / 0.7, F_SPINE, -0.13, 0.12 + 0.03 * Math.sin(tt * 3.1), 0.24, -0.3, -0.2, -0.05);
        else if (wL > 0.3) req(L, (wL - 0.3) / 0.7, F_SPINE, 0.13, 0.11 + 0.03 * Math.sin(tt * 2.9), 0.23, 0.3, -0.2, -0.05);
      }
      haRz = -0.3 * wR;
      haLz = 0.3 * wL;
      rightBusy = wR > 0.2;
      leftBusy = wL > 0.2;
      break;
    }
    case 'drink': {
      const cyc = e.tau % 4.5;
      const raise = sstep(0, 0.35, cyc) * (1 - sstep(1.35, 1.7, cyc));
      mugTilt = 0.55 * sstep(0.3, 0.6, cyc) * (1 - sstep(1.2, 1.45, cyc));
      hdX = 0.08 * raise - 0.12 * mugTilt;
      hdY = lookAround(tt, e.phase) * (1 - raise);
      // Alvo: caneca encostada na boca (referencial da cabeça), vindo da posição de carregar.
      req(R, 1, F_HEAD, -MUG_OFF[0], MOUTH_Y - NECK_Y - 0.012 - MUG_OFF[1], faceZ(0, MOUTH_Y) + 0.055 - MUG_OFF[2], -0.2, -0.2, 0.05);
      R.frame2 = carryMug(e, hipZ, R.t2);
      R.k2 = 1 - raise;
      rightBusy = true;
      break;
    }
    case 'phone': {
      hdZ = 0.1;
      hdX += 0.04 * Math.sin(tt * 2.6);
      hdY = 0.1 * Math.sin(tt * 0.4);
      phoneEar = 1;
      req(R, 1, F_HEAD, -0.275, 0.235, 0.035, -0.15, -0.25, 0.12);
      if (s < 0.5) req(L, 1 - s * 2, F_SPINE, 0.17 * (e.sx / SHOULDER_X), 0.0, -0.02, 0.3, -0.1, -0.15);
      rightBusy = true;
      leftBusy = s < 0.5;
      break;
    }
    case 'wave': {
      shRx = -0.2;
      shRz = -2.55 + 0.28 * Math.sin(tt * 9);
      elR = -0.45;
      haRx = -0.2;
      hdZ = 0.08;
      hdY = -0.15;
      R.w = 0;
      rightBusy = true;
      break;
    }
    case 'stretch': {
      const k = 0.5 + 0.5 * Math.sin(tt * 1.3);
      shLx = shRx = -2.8 + 0.1 * k;
      shLz = 0.45;
      shRz = -0.45;
      elL = elR = -0.12 - 0.12 * k;
      haLx = haRx = -0.4;
      spX = -0.1 - 0.04 * k;
      hdX = -0.18 - 0.05 * k;
      L.w = 0;
      R.w = 0;
      rightBusy = true;
      leftBusy = true;
      break;
    }
    case 'think': {
      hdX = -0.2 + 0.03 * Math.sin(tt * 0.7);
      hdZ = 0.08;
      hdY = 0.15 * Math.sin(tt * 0.25);
      req(R, 1, F_HEAD, -0.015, 0.045, 0.16, -0.05, -0.3, 0.2);
      req(L, 1, F_SPINE, -0.06, 0.06, 0.16, 0.25, -0.2, 0.05);
      haRx = -0.4;
      rightBusy = true;
      leftBusy = true;
      break;
    }
    case 'celebrate': {
      const hop = Math.sin(tt * 7);
      rootY = 0.075 * Math.max(0, hop) * st;
      const crouch = Math.max(0, -hop) * st;
      hipY -= 0.022 * crouch;
      thLx += -0.3 * crouch;
      thRx += -0.3 * crouch;
      knL += 0.6 * crouch;
      knR += 0.6 * crouch;
      shLx = shRx = -2.55;
      shLz = 0.55;
      shRz = -0.55;
      elL = elR = -0.2 - 0.25 * (0.5 + 0.5 * hop);
      hdX = -0.12;
      L.w = 0;
      R.w = 0;
      rightBusy = true;
      leftBusy = true;
      break;
    }
    case 'present': {
      const cyc = e.tau % 6;
      const pt = bump(cyc, 0.5, 2.9, 0.4);
      shRx = -0.03 + (-0.3 + 0.03) * pt;
      shRz = -0.13 + (-1.25 + 0.13) * pt;
      shRy = -0.35 * pt;
      elR = -0.16 + 0.08 * pt;
      hdY = -0.45 * pt + 0.1 * Math.sin(tt * 0.6) * (1 - pt);
      hdX += 0.04 * Math.sin(tt * 2.8) * (1 - pt);
      const g = 1 - pt;
      if (g > 0.01) {
        req(R, g * 0.9, F_SPINE, -0.15, 0.08 + 0.04 * Math.sin(tt * 2.7), 0.21, -0.3, -0.15, -0.1);
        req(L, g * 0.8, F_SPINE, 0.15, 0.06 + 0.04 * Math.sin(tt * 2.3 + 1), 0.2, 0.3, -0.15, -0.1);
      }
      rightBusy = true;
      leftBusy = g > 0.2;
      break;
    }
    case 'aim': {
      // Lado direito do quadril para trás, perna esquerda à frente, tronco ~35° sobre a mesa.
      hipY -= 0.025 * st;
      hipZ = -0.06 * st;
      hpY = -0.22;
      spX = 0.61 + 0.01 * br;
      spY = -0.12;
      spZ = 0;
      hdX = -0.42 + 0.02 * Math.sin(tt * 0.6);
      hdY = 0.3;
      hdZ = 0;
      thLx = thSit - 0.28 * st;
      knL = knSit + 0.3 * st;
      thLz = 0.1 * st + 0.07 * s;
      thRx = thSit + 0.12 * st;
      knR = knSit + 0.05 * st;
      thRz = -0.1 * st - 0.07 * s;
      const [gx, gy, gz] = AIM_GRIP;
      const [bx, by, bz] = AIM_BRIDGE;
      const k = cueStroke(e.tau) / Math.hypot(bx - gx, by - gy, bz - gz);
      req(R, 1, F_ROOT, gx + (bx - gx) * k, gy + (by - gy) * k, gz + (bz - gz) * k, -0.35, 0.3, -1);
      req(L, 1, F_ROOT, bx, by + 0.003 * Math.sin(tt * 1.3), bz, 0.5, -0.4, 0);
      haLx = -0.3;
      cueAim = 1;
      rightBusy = true;
      leftBusy = true;
      break;
    }
    case 'game': {
      // Polegares/antebraços tremendo de leve; de vez em quando uma "curva" inclina corpo e controle.
      const jit = 0.5 * Math.sin(tt * 19) + 0.5 * Math.sin(tt * 31 + 1.3);
      const jit2 = 0.5 * Math.sin(tt * 23 + 0.7) + 0.5 * Math.sin(tt * 29 + 2.1);
      const steer = Math.sin(tt * 0.9) * bump(fract(tt / 6.5 + e.phase), 0.45, 0.85, 0.12);
      spX = 0.1 + 0.05 * s + 0.01 * br + 0.03 * Math.abs(steer);
      spZ = -0.05 * steer;
      hdX = 0.05 + 0.015 * Math.sin(tt * 1.1);
      hdY = 0.06 * steer;
      hdZ = 0.05 * steer;
      const sway = 0.015 * Math.sin(tt * 0.5) * st;
      hpZ = sway;
      thLz -= sway;
      thRz -= sway;
      padRoll = 0.3 * steer;
      padPitch = -0.5 + 0.03 * jit;
      const lift = PAD_GRIP_X * Math.sin(padRoll);
      req(L, 1, F_SPINE, PAD_GRIP_X, 0.07 + lift + 0.004 * jit, 0.22 + 0.003 * jit2, 0.35, -0.3, -0.1);
      req(R, 1, F_SPINE, -PAD_GRIP_X, 0.07 - lift + 0.004 * jit2, 0.22 + 0.003 * jit, -0.35, -0.3, -0.1);
      haLx = 0.1 * jit;
      haRx = 0.1 * jit2;
      pad = 1;
      rightBusy = true;
      leftBusy = true;
      break;
    }
  }

  // ── Itens nas mãos ──
  if (e.held === 'mug' && !rightBusy) {
    req(R, 1, F_SPINE, 0, 0, 0, -0.12, -0.3, -0.12);
    R.frame = carryMug(e, hipZ, R.t);
  } else if (e.held === 'phone' && anim !== 'phone' && !rightBusy) {
    req(R, 1, F_SPINE, -0.07, 0.16, 0.2, -0.15, -0.25, 0);
    hdX = Math.max(hdX, 0.28);
    hdY *= 0.3;
  }
  if ((e.held === 'papers' || e.held === 'laptop') && !leftBusy) {
    if (anim === 'walk') {
      shLx *= 0.3;
      elL = -0.3;
    }
    if (s < 0.5) {
      shLz = e.held === 'laptop' ? 0.22 : 0.17;
      elL = Math.min(elL, -0.3);
    }
  }
  // Taco e controle prevalecem sobre gestos: a mão não larga o item para gesticular.
  if (e.held === 'cue' && anim !== 'aim') {
    if (anim === 'walk') {
      shRx *= 0.15;
      elR = -0.3;
      cueLift = 0.06;
    } else {
      req(R, 1, F_SPINE, -(e.sx + 0.07), 0.03 + 0.005 * Math.sin(tt * 0.8), 0.13, -0.3, -0.25, -0.2);
    }
  } else if (e.held === 'controller' && anim !== 'game') {
    if (anim === 'walk' || anim === 'wave' || anim === 'stretch' || anim === 'celebrate') {
      if (anim === 'walk') shRx *= 0.4;
      padPitch = -0.2;
    } else {
      req(L, 1, F_SPINE, PAD_GRIP_X, 0.035, 0.2, 0.35, -0.3, -0.1);
      req(R, 1, F_SPINE, -PAD_GRIP_X, 0.035, 0.2, -0.35, -0.3, -0.1);
      pad = 1;
      padPitch = -0.35;
    }
  }

  // ── Grava FK ──
  fk(o, B_HIPS, hpX, hpY, hpZ, 'YXZ');
  fk(o, B_SPINE, spX, spY, spZ, 'YXZ');
  fk(o, B_HEAD, hdX, hdY, hdZ, 'YXZ');
  fk(o, B_SHL, shLx, shLy, shLz, 'XZY');
  fk(o, B_ELL, elL, 0, 0, 'XYZ');
  fk(o, B_HAL, haLx, 0, haLz, 'XYZ');
  fk(o, B_SHR, shRx, shRy, shRz, 'XZY');
  fk(o, B_ELR, elR, 0, 0, 'XYZ');
  fk(o, B_HAR, haRx, 0, haRz, 'XYZ');
  fk(o, B_THL, thLx, 0, thLz, 'XZY');
  fk(o, B_KNL, knL, 0, 0, 'XYZ');
  fk(o, B_FTL, ftL - (thLx + knL), 0, 0, 'XYZ');
  fk(o, B_THR, thRx, 0, thRz, 'XZY');
  fk(o, B_KNR, knR, 0, 0, 'XYZ');
  fk(o, B_FTR, ftR - (thRx + knR), 0, 0, 'XYZ');
  o[S_HIP_Y] = hipY;
  o[S_HIP_Z] = hipZ;
  o[S_ROOT_Y] = rootY;
  o[S_SHIN] = 1 + (e.shinK - 1) * s;
  o[S_MUG_TILT] = mugTilt;
  o[S_PHONE_EAR] = phoneEar;
  o[S_CUE_AIM] = cueAim;
  o[S_CUE_LIFT] = cueLift;
  o[S_PAD] = pad;
  o[S_PAD_PITCH] = padPitch;
  o[S_PAD_ROLL] = padRoll;

  // ── IK por cima do FK ──
  if (L.w > 0.001) solveArm(o, 1, e.sx, L);
  if (R.w > 0.001) solveArm(o, -1, e.sx, R);
}

/** Alvo da mão direita segurando a caneca; devolve o referencial do alvo. */
function carryMug(e: EvalIn, hipZ: number, out: THREE.Vector3): number {
  if (e.s > 0.5) {
    const pivot = e.hipBase - (HIP_Y - LEG_TOP);
    out.set(-0.11, pivot + 0.15, hipZ + 0.17);
    return F_ROOT;
  }
  out.set(-0.15, 0.03, 0.17);
  return F_SPINE;
}

/**
 * Deslocamento da mão do taco ao longo da linha (negativo = para trás): duas puxadas
 * lentas de ensaio, pausa atrás, tacada rápida, segura e volta.
 */
function cueStroke(t: number): number {
  const c = t % 4.6;
  if (c < 2.6) return -0.045 * (1 - Math.cos((c / 1.3) * TAU));
  if (c < 3.2) return -0.1 * sstep(2.6, 3.0, c);
  if (c < 3.4) return -0.1 + 0.18 * sstep(3.2, 3.36, c);
  if (c < 4.0) return 0.08;
  return 0.08 * (1 - sstep(4.0, 4.6, c));
}

/** Pernas sentadas: inclinação das coxas e alongamento da canela para o pé tocar o chão. */
function seatedLegs(seatHip: number, out: EvalIn): void {
  const pivot = seatHip - (HIP_Y - LEG_TOP);
  const foot = SHIN_LEN + ANKLE_Y;
  if (pivot <= foot) {
    out.thD = -Math.asin(clamp((foot - pivot) / THIGH_LEN, 0, 0.9));
    out.shinK = 1;
    return;
  }
  out.thD = Math.min(0.15, Math.asin(clamp((pivot - foot) / THIGH_LEN, 0, 1)));
  const knee = pivot - THIGH_LEN * Math.sin(out.thD);
  out.shinK = clamp((knee - ANKLE_Y) / SHIN_LEN, 1, 1.35);
}

// ─── Estado do marcador ──────────────────────────────────────────────────────

const STATE_COLORS: Record<IndicatorState, THREE.Color> = {
  working: new THREE.Color(C.working),
  idle: new THREE.Color(C.idle),
  waiting: new THREE.Color(C.waiting),
  error: new THREE.Color(C.error),
  talking: new THREE.Color(C.talking),
  away: new THREE.Color(C.idle),
};

const RELAXED_ACTIVITIES = new Set(['resting', 'coffee', 'chatting', 'meeting']);

// ─── createCharacter ─────────────────────────────────────────────────────────

/**
 * Handle do personagem com andares: `levelLift` soma ao piso da pose (andar descendo/subindo na troca
 * de andar) e `shown = false` esconde quem está em outro andar sem mexer na pose (ao reaparecer,
 * entra direto na pose atual).
 */
export interface LevelCharacterHandle extends CharacterHandle {
  apply(pose: AgentPose, dt: number, time: number, levelLift?: number, shown?: boolean): void;
}

export function createCharacter(id: string, look: CharacterLook, mats: Materials): LevelCharacterHandle {
  const { geometry, defs } = buildBody(look);

  const bones: THREE.Bone[] = defs.map((d) => {
    const b = new THREE.Bone();
    b.name = d.name;
    return b;
  });
  defs.forEach((d, i) => {
    const b = bones[i];
    if (d.parent < 0) {
      b.position.set(d.x, d.y, d.z);
    } else {
      const p = defs[d.parent];
      b.position.set(d.x - p.x, d.y - p.y, d.z - p.z);
      bones[d.parent].add(b);
    }
  });
  bones[B_HIPS].rotation.order = 'YXZ';
  bones[B_SPINE].rotation.order = 'YXZ';
  bones[B_HEAD].rotation.order = 'YXZ';

  const root = new THREE.Group();
  root.name = `office-character:${id}`;

  const body = new THREE.SkinnedMesh(geometry, mats.solid);
  body.name = 'body';
  body.castShadow = false;
  body.receiveShadow = true;
  body.add(bones[B_ROOT]);
  root.add(body);
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  body.bind(skeleton);
  // Esfera generosa fixa: evita recomputar o bounding do skinning e cobre braços para cima, marcador e taco.
  body.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.98, 0), 1.25);
  body.boundingBox = new THREE.Box3(new THREE.Vector3(-1, -0.1, -1), new THREE.Vector3(1, 2.2, 1));

  // Marcador Δ: anel com material próprio (cor de estado) preso ao osso do marcador.
  const markerGeo = triangleRing(MARKER_R, 0.024, 0.022);
  const markerMat = new THREE.MeshBasicMaterial({
    color: STATE_COLORS.idle,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
    toneMapped: false,
  });
  const marker = new THREE.Mesh(markerGeo, markerMat);
  marker.name = 'indicator';
  marker.renderOrder = 3;
  bones[B_MARKER].add(marker);

  // Sombra-blob.
  const blobGeo = new THREE.PlaneGeometry(0.66, 0.66);
  blobGeo.rotateX(-HALF_PI);
  const blob = new THREE.Mesh(blobGeo, mats.blob);
  blob.name = 'blob';
  blob.position.y = 0.011;
  blob.renderOrder = 1;
  root.add(blob);

  // Anel de destaque (hover/selecionado) — uma malha, duas espessuras.
  const ringThin = new THREE.RingGeometry(0.34, 0.385, 48);
  ringThin.rotateX(-HALF_PI);
  const ringThick = new THREE.RingGeometry(0.31, 0.42, 48);
  ringThick.rotateX(-HALF_PI);
  const ringMat = new THREE.MeshBasicMaterial({
    color: C.creme,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const ring = new THREE.Mesh(ringThin, ringMat);
  ring.name = 'highlight';
  ring.position.y = 0.014;
  ring.renderOrder = 2;
  ring.visible = false;
  root.add(ring);

  // Hitbox invisível para o raycast do engine.
  const hitGeo = new THREE.BoxGeometry(0.6, 1.5, 0.6);
  hitGeo.translate(0, 0.75, 0);
  const hitMat = new THREE.MeshBasicMaterial({ visible: false });
  const hitbox = new THREE.Mesh(hitGeo, hitMat);
  hitbox.name = 'hitbox';
  hitbox.userData.agentId = id;
  root.add(hitbox);

  const anchor = new THREE.Object3D();
  anchor.name = 'anchor';
  anchor.position.y = MARKER_Y + 0.3;
  root.add(anchor);

  // ── Estado de animação ──
  const seedA = hashString(`${id}:anim`);
  const phase = (seedA % 10007) / 10007;
  const tempo = 0.9 + ((seedA >>> 8) % 1000) / 5000;
  const blinkEvery = 3.4 + ((seedA >>> 4) % 997) / 600;
  const cur = new Float32Array(CHANNELS);
  const from = new Float32Array(CHANNELS);
  const tgt = new Float32Array(CHANNELS);
  const ein: EvalIn = {
    tt: 0,
    tau: 0,
    s: 0,
    hipBase: HIP_Y,
    thD: 0,
    shinK: 1,
    speed: 0,
    walkPh: 0,
    held: null,
    relaxed: false,
    sx: SHOULDER_X * look.build,
    phase,
    ikL: { w: 0, frame: F_SPINE, t: new THREE.Vector3(), t2: new THREE.Vector3(), frame2: F_SPINE, k2: 0, pole: new THREE.Vector3() },
    ikR: { w: 0, frame: F_SPINE, t: new THREE.Vector3(), t2: new THREE.Vector3(), frame2: F_SPINE, k2: 0, pole: new THREE.Vector3() },
  };
  let snap = true;
  let anim: AnimState | null = null;
  let heldNow: HeldItem = null;
  let animStart = 0;
  let blendT = BLEND_TIME;
  let yawSm = 0;
  let lastX = 0;
  let lastZ = 0;
  let lastFloorY = 0;
  let prevY = -1;
  let seatRef = SEAT_DEFAULT;
  let sSm = 0;
  let hipSm = HIP_Y;
  let walkPh = phase * TAU;
  const itemScale = [0, 0, 0, 0, 0, 0];
  const itemBones = [B_MUG, B_PHONE, B_PAPERS, B_LAPTOP, B_CUE, B_PAD];
  const itemKinds: HeldItem[] = ['mug', 'phone', 'papers', 'laptop', 'cue', 'controller'];
  const cueSlot = itemBones.indexOf(B_CUE);
  const padSlot = itemBones.indexOf(B_PAD);
  let indState: IndicatorState = 'idle';
  let indVisible = true;
  let colorState: IndicatorState = 'idle';
  let hlMode: 'none' | 'hover' | 'selected' = 'none';

  for (const b of itemBones) bones[b].scale.setScalar(ITEM_HIDDEN);

  function applyBones(o: Float32Array): void {
    for (const b of BLEND_BONES) {
      const i = b * 4;
      bones[b].quaternion.set(o[i], o[i + 1], o[i + 2], o[i + 3]);
    }
    bones[B_ROOT].position.y = o[S_ROOT_Y];
    bones[B_HIPS].position.set(0, o[S_HIP_Y], o[S_HIP_Z]);
    const k = o[S_SHIN];
    bones[B_KNL].scale.y = k;
    bones[B_KNR].scale.y = k;
    bones[B_FTL].scale.y = 1 / k;
    bones[B_FTR].scale.y = 1 / k;
  }

  /** Centro da mão (referencial do corpo) a partir das rotações já aplicadas aos ossos. */
  function handCenter(hand: number, out: THREE.Vector3): THREE.Vector3 {
    out.copy(ITEM_REST);
    for (let b = hand; b >= 0; b = defs[b].parent) out.applyQuaternion(bones[b].quaternion).add(bones[b].position);
    return out;
  }

  /**
   * Taco: em pé com a base no chão (a mão desliza ao longo dele) ou, mirando, apontado
   * da mão direita para a ponte. `inv` = inversa da rotação da mão direita no corpo.
   */
  function placeCue(o: Float32Array, inv: THREE.Quaternion): void {
    const k = clamp(o[S_CUE_AIM], 0, 1);
    handCenter(B_HAR, _hr);
    _qc.copy(Q_CUE_UP);
    if (k > 0.001) {
      handCenter(B_HAL, _hl).sub(_hr);
      if (_hl.lengthSq() > 1e-6) _qc.slerp(_qd.setFromUnitVectors(Z_AXIS, _hl.normalize()), k);
    }
    const slide = (1 - k) * clamp(CUE_BACK + o[S_CUE_LIFT] - _hr.y, CUE_BACK + 0.12 - CUE_LEN, CUE_BACK);
    _w.copy(Z_AXIS).applyQuaternion(_qc).multiplyScalar(slide).applyQuaternion(inv);
    bones[B_CUE].position.copy(ITEM_REST).add(_w);
    bones[B_CUE].quaternion.copy(inv).multiply(_qc);
  }

  /** Controle entre as duas mãos (ou só na direita), com inclinação própria. */
  function placePad(o: Float32Array, inv: THREE.Quaternion): void {
    const k = clamp(o[S_PAD], 0, 1);
    handCenter(B_HAR, _hr);
    _w.copy(PAD_ONE_HAND);
    if (k > 0.001) {
      handCenter(B_HAL, _hl).sub(_hr).multiplyScalar(0.5).add(PAD_TWO_HANDS);
      _w.lerp(_hl, k);
    }
    _e.set(o[S_PAD_PITCH], 0, o[S_PAD_ROLL], 'ZXY');
    _qc.setFromEuler(_e);
    bones[B_PAD].position.copy(ITEM_REST).add(_w.applyQuaternion(inv));
    bones[B_PAD].quaternion.copy(inv).multiply(_qc);
  }

  /** Mantém os itens "em pé" no referencial do personagem, seja qual for a pose do braço. */
  function orientItems(o: Float32Array, s: number, held: HeldItem): void {
    const qH = bones[B_HIPS].quaternion;
    const qS = bones[B_SPINE].quaternion;
    // Mão direita.
    _qa.copy(qH).multiply(qS).multiply(bones[B_SHR].quaternion).multiply(bones[B_ELR].quaternion).multiply(bones[B_HAR].quaternion).invert();
    const tilt = o[S_MUG_TILT];
    _qb.setFromAxisAngle(X_AXIS, -tilt);
    bones[B_MUG].quaternion.copy(_qa).multiply(_qb);
    _qb.copy(Q_PHONE_TEXT).slerp(_q.identity(), clamp(o[S_PHONE_EAR], 0, 1));
    bones[B_PHONE].quaternion.copy(_qa).multiply(_qb);
    if (held === 'cue' || itemScale[cueSlot] > 0.001) placeCue(o, _qa);
    if (held === 'controller' || itemScale[padSlot] > 0.001) placePad(o, _qa);
    // Mão esquerda (papéis/notebook deitam no colo quando sentado).
    _qa.copy(qH).multiply(qS).multiply(bones[B_SHL].quaternion).multiply(bones[B_ELL].quaternion).multiply(bones[B_HAL].quaternion).invert();
    _qb.identity().slerp(Q_LAP, sstep(0.4, 0.9, s));
    bones[B_PAPERS].quaternion.copy(_qa).multiply(_qb);
    bones[B_LAPTOP].quaternion.copy(_qa).multiply(_qb);
  }

  function apply(pose: AgentPose, dtIn: number, time: number, levelLift = 0, shown = true): void {
    const dt = clamp(dtIn, 0, 0.1);
    const visible = pose.visible && shown;
    root.visible = visible;
    if (!visible) {
      snap = true;
      return;
    }
    // Piso sob os pés: elevação do andar (ou da escada) + deslocamento da troca de andar.
    const floorY = (pose.floorY ?? 0) + levelLift;
    if (!snap && (Math.hypot(pose.x - lastX, pose.z - lastZ) > 1.5 || Math.abs(floorY - lastFloorY) > 1.5)) snap = true;
    lastX = pose.x;
    lastZ = pose.z;
    lastFloorY = floorY;
    root.position.set(pose.x, floorY, pose.z);
    yawSm = snap ? pose.yaw : yawSm + angleDelta(yawSm, pose.yaw) * (1 - Math.exp(-dt * 14));
    root.rotation.y = yawSm;

    // Sentar: pose.y é a altura do assento (0 em pé) e varia durante o encaixe.
    // O alvo final não vem no pose; estima-se pelo assento padrão até estabilizar.
    const y = pose.y;
    let sT = 0;
    let hipT = HIP_Y;
    if (y > 0.004) {
      const dy = prevY < 0 ? 0 : y - prevY;
      if (Math.abs(dy) < 1e-4) seatRef = y;
      else if (dy > 0) seatRef = Math.max(y, SEAT_DEFAULT);
      seatRef = Math.max(seatRef, y);
      sT = clamp(y / seatRef, 0, 1);
      hipT = HIP_Y + (seatRef + SEAT_HIP - HIP_Y) * sT;
    }
    prevY = y;
    const kS = snap ? 1 : 1 - Math.exp(-dt * 16);
    sSm += (sT - sSm) * kS;
    hipSm += (hipT - hipSm) * kS;

    const speed = Math.max(0, pose.speed);
    walkPh = (walkPh + dt * ((TAU * speed) / STRIDE)) % TAU;

    if (pose.anim !== anim || pose.held !== heldNow) {
      if (pose.anim !== anim) animStart = time;
      anim = pose.anim;
      heldNow = pose.held;
      if (snap) blendT = BLEND_TIME;
      else {
        from.set(cur);
        blendT = 0;
      }
    }

    ein.tt = time * tempo + phase * 37;
    ein.tau = time - animStart;
    ein.s = sSm;
    ein.hipBase = hipSm;
    seatedLegs(seatRef + SEAT_HIP, ein);
    ein.speed = speed;
    ein.walkPh = walkPh;
    ein.held = pose.held;
    ein.relaxed = RELAXED_ACTIVITIES.has(pose.activity);
    evaluate(tgt, pose.anim, ein);

    blendT += dt;
    if (blendT >= BLEND_TIME) {
      cur.set(tgt);
    } else {
      const k = sstep(0, 1, blendT / BLEND_TIME);
      for (const b of BLEND_BONES) {
        const i = b * 4;
        const dot = from[i] * tgt[i] + from[i + 1] * tgt[i + 1] + from[i + 2] * tgt[i + 2] + from[i + 3] * tgt[i + 3];
        const sign = dot < 0 ? -1 : 1;
        let len = 0;
        for (let j = 0; j < 4; j++) {
          const v = from[i + j] + (sign * tgt[i + j] - from[i + j]) * k;
          cur[i + j] = v;
          len += v * v;
        }
        len = 1 / Math.sqrt(len || 1);
        for (let j = 0; j < 4; j++) cur[i + j] *= len;
      }
      for (let i = S_HIP_Y; i < CHANNELS; i++) cur[i] = from[i] + (tgt[i] - from[i]) * k;
    }
    applyBones(cur);
    orientItems(cur, sSm, pose.held);

    // Itens: surgem/somem com uma escala rápida.
    const kI = snap ? 1 : 1 - Math.exp(-dt * 18);
    for (let i = 0; i < itemBones.length; i++) {
      const want = pose.held === itemKinds[i] ? 1 : 0;
      itemScale[i] += (want - itemScale[i]) * kI;
      bones[itemBones[i]].scale.setScalar(Math.max(ITEM_HIDDEN, itemScale[i]));
    }

    // Piscar.
    const blink = fract(ein.tt / blinkEvery + phase) < 0.035 ? 0.12 : 1;
    bones[B_EYES].scale.y = blink;

    // Marcador flutuante, âncora, sombra e hitbox acompanham sentar/pular.
    const lift = cur[S_HIP_Y] - HIP_Y + cur[S_ROOT_Y];
    const mb = bones[B_MARKER];
    const markerY = MARKER_Y + lift + 0.035 * Math.sin(time * 1.9 + phase * TAU);
    mb.position.y = markerY;
    mb.rotation.y = time * 0.9 + phase * TAU;
    marker.visible = indVisible;
    if (indVisible) {
      let sc = hlMode === 'selected' ? 1.3 : 1;
      let op = 0.95;
      if (indState === 'idle') op = 0.5;
      else if (indState === 'waiting') {
        const p = 0.5 + 0.5 * Math.sin(time * 4.2);
        op = 0.55 + 0.45 * p;
        sc *= 1 + 0.08 * p;
      } else if (indState === 'error') {
        const p = 0.5 + 0.5 * Math.sin(time * 10);
        op = 0.5 + 0.5 * p;
        sc *= 1 + 0.14 * p;
      } else if (indState === 'talking') {
        sc *= 1 + 0.05 * Math.sin(time * 6);
      }
      markerMat.opacity = op;
      mb.scale.setScalar(sc);
    } else {
      mb.scale.setScalar(ITEM_HIDDEN);
    }
    anchor.position.y = MARKER_Y + lift + 0.3;

    const air = cur[S_ROOT_Y];
    blob.scale.setScalar((1 - 0.2 * sSm) * (1 - 2.5 * air));
    blob.position.z = cur[S_HIP_Z];
    hitbox.scale.y = (1.45 + (cur[S_HIP_Y] - HIP_Y)) / 1.45;
    hitbox.position.y = air;

    if (hlMode === 'selected') {
      const p = 0.5 + 0.5 * Math.sin(time * 4);
      ring.scale.setScalar(1 + 0.05 * p);
      ringMat.opacity = 0.7 + 0.25 * p;
    }

    snap = false;
  }

  function setIndicator(state: IndicatorState, visible: boolean): void {
    indState = state;
    indVisible = visible && state !== 'away';
    if (state !== colorState) {
      colorState = state;
      markerMat.color.copy(STATE_COLORS[state]);
    }
  }

  function setHighlight(mode: 'none' | 'hover' | 'selected', color: string): void {
    hlMode = mode;
    if (mode === 'none') {
      ring.visible = false;
      return;
    }
    ring.visible = true;
    ring.geometry = mode === 'selected' ? ringThick : ringThin;
    ring.scale.setScalar(1);
    ringMat.color.set(mode === 'selected' ? safeHex(color, C.creme) : C.creme);
    ringMat.opacity = mode === 'selected' ? 0.9 : 0.85;
  }

  function dispose(): void {
    root.removeFromParent();
    geometry.dispose();
    skeleton.dispose();
    markerGeo.dispose();
    markerMat.dispose();
    blobGeo.dispose();
    ringThin.dispose();
    ringThick.dispose();
    ringMat.dispose();
    hitGeo.dispose();
    hitMat.dispose();
  }

  // Pose inicial válida antes do primeiro apply (evita um frame na pose de ligação).
  evaluate(cur, 'idle', ein);
  applyBones(cur);
  orientItems(cur, 0, null);

  return { id, root, hitbox, anchor, apply, setIndicator, setHighlight, dispose };
}
