/**
 * Paleta Thribus aplicada ao escritório 3D + materiais compartilhados.
 * Cores em hex sRGB; THREE.Color converte para o espaço linear de trabalho.
 */
import * as THREE from 'three';

export const C = {
  // Marca
  sage: '#6B8F5E',
  sageBright: '#8CC47A',
  sageDeep: '#3F5A36',
  sageMist: '#A9BFA0',
  forest: '#142014',
  ink: '#090E09',
  creme: '#F0ECE2',
  cremeWarm: '#EDE8DC',
  sand: '#D9CFBA',
  linen: '#E6DDCB',
  gold: '#C6A45A',
  goldBright: '#E2C684',
  // Arquitetura
  wall: '#EEE9DE',
  wallShade: '#DCD5C6',
  baseboard: '#2B2F2A',
  frame: '#2B2F2A',
  oak: '#B8875A',
  oakLight: '#D2A878',
  walnut: '#6E4A32',
  walnutDark: '#4E3424',
  concrete: '#A7A39A',
  concreteLight: '#C4C0B6',
  charcoal: '#2B2F2A',
  steel: '#8E9290',
  white: '#F7F6F2',
  glass: '#CFE3DA',
  tile: '#E4E1DA',
  marble: '#ECE8E0',
  // Exterior
  grass: '#6A9450',
  grassDark: '#4F7A3C',
  foliage: '#4F7D3F',
  foliageLight: '#7FA864',
  foliageDeep: '#365C2C',
  trunk: '#5E4330',
  stone: '#A29D92',
  stoneDark: '#7D786E',
  deck: '#9C6B45',
  asphalt: '#3B3E3C',
  sidewalk: '#BDB8AD',
  pot: '#C9BFAE',
  potDark: '#3A3D38',
  // Estado (marcador Δ)
  working: '#58DCA0',
  idle: '#F0ECE2',
  waiting: '#FF9F0A',
  error: '#FF453A',
  talking: '#8CC47A',
  warmLight: '#FFC872',
} as const;

export const SKIN_TONES = ['#F2D3BD', '#E8BE9F', '#D9A47F', '#C08560', '#9A6444', '#6F4630'] as const;
export const HAIR_COLORS = ['#1F1A17', '#3B2A20', '#5A3E2B', '#8A5A35', '#C99A5B', '#B5B0A8', '#2E2E30', '#6E2F22'] as const;
export const PANTS_COLORS = ['#2B2F2A', '#3A4250', '#4A4038', '#5C6B5A', '#2F3A4A', '#6B6258'] as const;
export const SHOE_COLORS = ['#1E1E1E', '#F2EFE8', '#5A3E2B', '#2B2F2A'] as const;

const tmp = new THREE.Color();

/** Clareia (f > 0, rumo ao branco) ou escurece (f < 0, rumo ao preto) um hex. */
export function shade(hex: string, f: number): string {
  tmp.set(hex);
  if (f >= 0) tmp.lerp(new THREE.Color('#ffffff'), Math.min(1, f));
  else tmp.lerp(new THREE.Color('#000000'), Math.min(1, -f));
  return `#${tmp.getHexString()}`;
}

/** Interpola dois hex. */
export function mix(a: string, b: string, t: number): string {
  tmp.set(a).lerp(new THREE.Color(b), t);
  return `#${tmp.getHexString()}`;
}

/** Normaliza hex vindo do banco (aceita "#abc", "abc", null). */
export function safeHex(hex: string | null | undefined, fallback: string = C.sage): string {
  if (!hex) return fallback;
  const h = hex.trim().startsWith('#') ? hex.trim() : `#${hex.trim()}`;
  return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(h) ? h : fallback;
}

/** Hash estável de string → inteiro 32 bits (para variações determinísticas). */
export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export interface Materials {
  /** Sólidos com cor por vértice (mundo estático e personagens). */
  solid: THREE.MeshStandardMaterial;
  /** Vidro de janelas/divisórias. */
  glass: THREE.MeshStandardMaterial;
  /** Lâmpadas/luminárias acesas (cor muda com a hora). */
  lampGlow: THREE.MeshBasicMaterial;
  /** Janelas acesas à noite (vidro emissivo). */
  windowGlow: THREE.MeshBasicMaterial;
  /** Poça de luz quente no piso (aditiva). */
  lightPool: THREE.MeshBasicMaterial;
  /** Sombra-blob sob personagens. */
  blob: THREE.MeshBasicMaterial;
  dispose(): void;
}

function radialTexture(inner: string, outer: string, size = 128): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grd.addColorStop(0, inner);
  grd.addColorStop(1, outer);
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function createMaterials(): Materials {
  const solid = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.02 });
  const glass = new THREE.MeshStandardMaterial({
    color: C.glass,
    roughness: 0.08,
    metalness: 0.1,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const lampGlow = new THREE.MeshBasicMaterial({ color: C.warmLight });
  const windowGlow = new THREE.MeshBasicMaterial({ color: '#FFD9A0', transparent: true, opacity: 0, depthWrite: false });
  const poolTex = radialTexture('rgba(255,200,120,0.55)', 'rgba(255,200,120,0)');
  const lightPool = new THREE.MeshBasicMaterial({
    map: poolTex,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const blobTex = radialTexture('rgba(0,0,0,0.42)', 'rgba(0,0,0,0)');
  const blob = new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false });
  return {
    solid,
    glass,
    lampGlow,
    windowGlow,
    lightPool,
    blob,
    dispose() {
      poolTex.dispose();
      blobTex.dispose();
      for (const m of [solid, glass, lampGlow, windowGlow, lightPool, blob]) m.dispose();
    },
  };
}
