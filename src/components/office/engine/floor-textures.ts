/**
 * Texturas procedurais de piso e grama (canvas) usadas pelo world.ts.
 * Todas repetíveis sem emenda (seamless) e mapeadas em world-space:
 * u = x / SURFACE_WORLD_SIZE[kind]. Determinísticas (seed fixa por tipo).
 */
import * as THREE from 'three';
import type { FloorKind } from './types';

export type SurfaceKind = FloorKind | 'grass';

/** Metros cobertos por uma repetição da textura. */
export const SURFACE_WORLD_SIZE: Record<SurfaceKind, number> = {
  wood: 2.4,
  woodDark: 2.4,
  tile: 1.2,
  carpet: 1.0,
  concrete: 3.0,
  deck: 1.68,
  marble: 2.4,
  grass: 4.0,
};

const SEEDS: Record<SurfaceKind, number> = {
  wood: 0x51a7,
  woodDark: 0x2b19,
  tile: 0x7e11,
  carpet: 0x4c03,
  concrete: 0x9d35,
  deck: 0x6a4f,
  marble: 0x3b8d,
  grass: 0x1f97,
};

type Ctx = CanvasRenderingContext2D;
type Rand = () => number;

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

function hexRgb(hex: string): [number, number, number] {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.replace(/./g, (c) => c + c);
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgba(r: number, g: number, b: number, a = 1): string {
  return `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${a})`;
}

function lerpHex(a: string, b: string, t: number, jitter = 0, rand?: Rand): string {
  const ca = hexRgb(a);
  const cb = hexRgb(b);
  const k = rand && jitter > 0 ? 1 + (rand() - 0.5) * 2 * jitter : 1;
  return rgba(
    Math.min(255, (ca[0] + (cb[0] - ca[0]) * t) * k),
    Math.min(255, (ca[1] + (cb[1] - ca[1]) * t) * k),
    Math.min(255, (ca[2] + (cb[2] - ca[2]) * t) * k),
  );
}

/** Ruído de valor periódico (período inteiro) em [0,1] — base das manchas sem emenda. */
function periodicNoise(rand: Rand, period: number): (u: number, v: number) => number {
  const P = Math.max(1, Math.round(period));
  const lat = new Float32Array(P * P);
  for (let i = 0; i < lat.length; i++) lat[i] = rand();
  return (u, v) => {
    const x = u * P;
    const y = v * P;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    let fx = x - x0;
    let fy = y - y0;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    const xa = ((x0 % P) + P) % P;
    const ya = ((y0 % P) + P) % P;
    const xb = (xa + 1) % P;
    const yb = (ya + 1) % P;
    const a = lat[ya * P + xa];
    const b = lat[ya * P + xb];
    const c = lat[yb * P + xa];
    const d = lat[yb * P + xb];
    const top = a + (b - a) * fx;
    const bot = c + (d - c) * fx;
    return top + (bot - top) * fy;
  };
}

/**
 * Passada por pixel: manchas de baixa frequência (multiplicativas) + grão.
 * A baixa frequência é amostrada numa grade 1/4 para custar pouco em 1024².
 */
function pixelPass(g: Ctx, S: number, rand: Rand, lowAmp: number, grain: number, periods: number[]): void {
  const img = g.getImageData(0, 0, S, S);
  const d = img.data;
  const G = Math.max(8, S >> 2);
  const field = new Float32Array(G * G);
  if (lowAmp > 0 && periods.length > 0) {
    const fns = periods.map((p) => periodicNoise(rand, p));
    for (let gy = 0; gy < G; gy++) {
      for (let gx = 0; gx < G; gx++) {
        let n = 0;
        let ws = 0;
        for (let k = 0; k < fns.length; k++) {
          const w = 1 / (k + 1);
          n += fns[k](gx / G, gy / G) * w;
          ws += w;
        }
        field[gy * G + gx] = (n / ws) * 2 - 1;
      }
    }
  }
  const scale = G / S;
  for (let y = 0; y < S; y++) {
    const row = Math.min(G - 1, Math.floor(y * scale)) * G;
    for (let x = 0; x < S; x++) {
      const f = 1 + lowAmp * field[row + Math.min(G - 1, Math.floor(x * scale))];
      const gr = grain > 0 ? (rand() - 0.5) * grain : 0;
      const i = (y * S + x) * 4;
      d[i] = d[i] * f + gr;
      d[i + 1] = d[i + 1] * f + gr;
      d[i + 2] = d[i + 2] * f + gr;
    }
  }
  g.putImageData(img, 0, 0);
}

/** Chama `fn(dx, dy)` para a posição original e para as cópias que atravessam a borda. */
function forWrap(x: number, y: number, w: number, h: number, S: number, fn: (dx: number, dy: number) => void): void {
  const xs = [0];
  const ys = [0];
  if (x < 0) xs.push(S);
  if (x + w > S) xs.push(-S);
  if (y < 0) ys.push(S);
  if (y + h > S) ys.push(-S);
  for (const dx of xs) for (const dy of ys) fn(dx, dy);
}

// ─── Tábuas (carvalho, nogueira, deck) ───────────────────────────────────────

interface PlankStyle {
  rows: number;
  light: string;
  dark: string;
  /** Fração de S (comprimento mínimo/máximo da tábua). */
  minLen: number;
  maxLen: number;
  gap: number;
  gapColor: string;
  grain: number;
  knots: number;
  grainDark: string;
  grainLight: string;
}

function drawPlank(g: Ctx, x: number, y: number, w: number, h: number, base: string, seed: number, st: PlankStyle, k: number): void {
  const r = mulberry32(seed);
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  g.fillStyle = base;
  g.fillRect(x, y, w, h);

  // Tom levemente diferente nas pontas: quebra a uniformidade de cada tábua.
  const grd = g.createLinearGradient(x, 0, x + w, 0);
  grd.addColorStop(0, `rgba(255,240,220,${0.03 + r() * 0.05})`);
  grd.addColorStop(0.5, 'rgba(0,0,0,0)');
  grd.addColorStop(1, `rgba(40,20,5,${0.03 + r() * 0.06})`);
  g.fillStyle = grd;
  g.fillRect(x, y, w, h);

  const lines = Math.max(3, Math.round((h / (3.4 * k)) * st.grain));
  const step = Math.max(2, 6 * k);
  for (let i = 0; i < lines; i++) {
    const yy = y + r() * h;
    const amp = r() * h * 0.1;
    const freq = ((1 + r() * 2.5) * Math.PI * 2) / Math.max(1, w);
    const ph = r() * Math.PI * 2;
    g.strokeStyle = r() < 0.72 ? st.grainDark : st.grainLight;
    g.globalAlpha = 0.05 + r() * 0.14;
    g.lineWidth = (0.6 + r() * 1.1) * k;
    g.beginPath();
    for (let sx = 0; sx <= w + step; sx += step) {
      const yv = yy + Math.sin(sx * freq + ph) * amp + Math.sin(sx * freq * 3.1 + ph * 2) * amp * 0.3;
      if (sx === 0) g.moveTo(x + sx, yv);
      else g.lineTo(x + sx, yv);
    }
    g.stroke();
  }
  g.globalAlpha = 1;

  if (r() < st.knots) {
    const cx = x + (0.15 + r() * 0.7) * w;
    const cy = y + h * (0.3 + r() * 0.4);
    const rx = (3 + r() * 5) * k;
    const ry = rx * (0.45 + r() * 0.25);
    for (let ring = 3; ring >= 1; ring--) {
      g.fillStyle = st.grainDark;
      g.globalAlpha = 0.1 + (3 - ring) * 0.08;
      g.beginPath();
      g.ellipse(cx, cy, rx * ring * 0.7, ry * ring * 0.7, 0, 0, Math.PI * 2);
      g.fill();
    }
    g.globalAlpha = 1;
  }
  g.restore();

  // Juntas: topo da fileira e ponta esquerda; filete claro simula o chanfro.
  g.fillStyle = st.gapColor;
  g.fillRect(x, y, w, st.gap);
  g.fillRect(x, y, st.gap, h);
  g.fillStyle = 'rgba(255,245,230,0.10)';
  g.fillRect(x + st.gap, y + st.gap, w - st.gap, Math.max(1, k));
}

function drawPlanks(g: Ctx, S: number, rand: Rand, st: PlankStyle, k: number): void {
  const rowH = S / st.rows;
  for (let row = 0; row < st.rows; row++) {
    const y = row * rowH;
    let x = rand() * S;
    const end = x + S;
    while (x < end - 1) {
      let len = (st.minLen + rand() * (st.maxLen - st.minLen)) * S;
      if (end - (x + len) < st.minLen * S * 0.5) len = end - x;
      len = Math.min(len, end - x);
      const base = lerpHex(st.light, st.dark, rand(), 0.035, rand);
      const seed = (rand() * 4294967296) >>> 0;
      const px = x % S;
      forWrap(px, 0, len, 0, S, (dx) => drawPlank(g, px + dx, y, len, rowH, base, seed, st, k));
      x += len;
    }
  }
}

function drawWood(g: Ctx, S: number, rand: Rand, k: number): void {
  drawPlanks(
    g,
    S,
    rand,
    {
      rows: 12,
      light: '#D6AD7E',
      dark: '#B4834F',
      minLen: 0.3,
      maxLen: 0.62,
      gap: Math.max(1, 1.3 * k),
      gapColor: 'rgba(70,42,20,0.55)',
      grain: 1,
      knots: 0.14,
      grainDark: '#7A4E2C',
      grainLight: '#E8C8A0',
    },
    k,
  );
  pixelPass(g, S, rand, 0.035, 6, [4, 8]);
}

function drawWoodDark(g: Ctx, S: number, rand: Rand, k: number): void {
  drawPlanks(
    g,
    S,
    rand,
    {
      rows: 10,
      light: '#80583A',
      dark: '#563826',
      minLen: 0.35,
      maxLen: 0.7,
      gap: Math.max(1, 1.4 * k),
      gapColor: 'rgba(22,12,6,0.6)',
      grain: 1.2,
      knots: 0.18,
      grainDark: '#2E1B10',
      grainLight: '#9C7452',
    },
    k,
  );
  pixelPass(g, S, rand, 0.04, 5, [4, 8]);
}

function drawDeck(g: Ctx, S: number, rand: Rand, k: number): void {
  const rows = 12;
  drawPlanks(
    g,
    S,
    rand,
    {
      rows,
      light: '#AE7B50',
      dark: '#865838',
      minLen: 0.45,
      maxLen: 1.0,
      gap: Math.max(2, 3.6 * k),
      gapColor: '#2A1C12',
      grain: 0.8,
      knots: 0.08,
      grainDark: '#5E3C24',
      grainLight: '#C99A70',
    },
    k,
  );
  // Parafusos sobre os barrotes (a cada 1/4 da repetição).
  const rowH = S / rows;
  g.fillStyle = 'rgba(32,22,14,0.55)';
  for (let row = 0; row < rows; row++) {
    for (let j = 0; j < 4; j++) {
      const x = (j + 0.5) * (S / 4);
      for (const f of [0.3, 0.72]) {
        g.beginPath();
        g.arc(x, row * rowH + rowH * f, Math.max(0.8, 1.2 * k), 0, Math.PI * 2);
        g.fill();
      }
    }
  }
  pixelPass(g, S, rand, 0.06, 7, [3, 6]);
}

// ─── Porcelanato ─────────────────────────────────────────────────────────────

function drawTile(g: Ctx, S: number, rand: Rand, k: number): void {
  const n = 2;
  const ts = S / n;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      g.fillStyle = lerpHex('#E9E6DF', '#DEDAD2', rand(), 0.012, rand);
      g.fillRect(i * ts, j * ts, ts, ts);
      // Leve brilho diagonal por peça (porcelanato polido).
      const grd = g.createLinearGradient(i * ts, j * ts, (i + 1) * ts, (j + 1) * ts);
      grd.addColorStop(0, 'rgba(255,255,255,0.07)');
      grd.addColorStop(1, 'rgba(0,0,0,0.03)');
      g.fillStyle = grd;
      g.fillRect(i * ts, j * ts, ts, ts);
    }
  }
  pixelPass(g, S, rand, 0.025, 5, [6, 12]);
  // Pintas sutis.
  for (let i = 0; i < 260 * (S / 512) ** 2; i++) {
    g.fillStyle = rand() < 0.5 ? 'rgba(120,112,100,0.18)' : 'rgba(255,255,255,0.25)';
    g.fillRect(rand() * S, rand() * S, Math.max(1, k), Math.max(1, k));
  }
  const gw = Math.max(1.5, 2.6 * k);
  g.fillStyle = '#C7C1B6';
  for (let i = 0; i <= n; i++) {
    const p = i * ts - gw / 2;
    g.fillRect(p, 0, gw, S);
    g.fillRect(0, p, S, gw);
  }
}

// ─── Carpete ─────────────────────────────────────────────────────────────────

function drawCarpet(g: Ctx, S: number, rand: Rand, k: number): void {
  // Placas de carpete 0.5 m em quarto de volta (sentido do fio alternado).
  g.fillStyle = '#A09A90';
  g.fillRect(0, 0, S, S);
  const n = 2;
  const ts = S / n;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const horiz = (i + j) % 2 === 0;
      g.fillStyle = lerpHex('#A39D93', '#958F85', rand());
      g.fillRect(i * ts, j * ts, ts, ts);
      const lines = Math.round(ts / (1.6 * k));
      for (let l = 0; l < lines; l++) {
        const p = (l + rand() * 0.6) * (ts / lines);
        g.fillStyle = rand() < 0.5 ? 'rgba(60,54,46,0.10)' : 'rgba(255,250,240,0.08)';
        if (horiz) g.fillRect(i * ts, j * ts + p, ts, Math.max(1, k * 0.9));
        else g.fillRect(i * ts + p, j * ts, Math.max(1, k * 0.9), ts);
      }
    }
  }
  pixelPass(g, S, rand, 0.04, 26, [4, 8]);
  g.fillStyle = 'rgba(40,36,30,0.16)';
  for (let i = 0; i <= n; i++) {
    const p = i * ts - 0.5 * k;
    g.fillRect(p, 0, Math.max(1, k), S);
    g.fillRect(0, p, S, Math.max(1, k));
  }
}

// ─── Cimento queimado ────────────────────────────────────────────────────────

function drawConcrete(g: Ctx, S: number, rand: Rand, k: number): void {
  g.fillStyle = '#BAB6AD';
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 14; i++) {
    const cx = rand() * S;
    const cy = rand() * S;
    const rr = (0.12 + rand() * 0.25) * S;
    const light = rand() < 0.5;
    const a = 0.05 + rand() * 0.07;
    forWrap(cx - rr, cy - rr, rr * 2, rr * 2, S, (dx, dy) => {
      const grd = g.createRadialGradient(cx + dx, cy + dy, 0, cx + dx, cy + dy, rr);
      grd.addColorStop(0, light ? `rgba(255,252,245,${a})` : `rgba(80,74,66,${a})`);
      grd.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grd;
      g.fillRect(cx + dx - rr, cy + dy - rr, rr * 2, rr * 2);
    });
  }
  // Marcas de desempenadeira.
  for (let i = 0; i < 26; i++) {
    const cx = rand() * S;
    const cy = rand() * S;
    const rr = (0.1 + rand() * 0.3) * S;
    const a0 = rand() * Math.PI * 2;
    const a1 = a0 + 0.6 + rand() * 0.8;
    const lw = (6 + rand() * 12) * k;
    g.strokeStyle = rand() < 0.6 ? 'rgba(255,255,250,0.035)' : 'rgba(70,64,56,0.03)';
    g.lineWidth = lw;
    forWrap(cx - rr - lw, cy - rr - lw, (rr + lw) * 2, (rr + lw) * 2, S, (dx, dy) => {
      g.beginPath();
      g.arc(cx + dx, cy + dy, rr, a0, a1);
      g.stroke();
    });
  }
  pixelPass(g, S, rand, 0.06, 9, [3, 6, 12]);
  // Junta de dilatação na borda da repetição (grade de 3 m).
  const jw = Math.max(1.5, 2.2 * k);
  g.fillStyle = 'rgba(70,66,60,0.4)';
  g.fillRect(0, 0, jw, S);
  g.fillRect(0, 0, S, jw);
  g.fillStyle = 'rgba(255,255,250,0.12)';
  g.fillRect(jw, 0, Math.max(1, k), S);
  g.fillRect(0, jw, S, Math.max(1, k));
}

// ─── Mármore ─────────────────────────────────────────────────────────────────

function drawMarble(g: Ctx, S: number, rand: Rand, k: number): void {
  g.fillStyle = '#EDE9E2';
  g.fillRect(0, 0, S, S);
  pixelPass(g, S, rand, 0.035, 3, [3, 6, 12]);

  const vein = (color: string, alpha: number, width: number, steps: number) => {
    const pts: [number, number][] = [];
    let x = rand() * S;
    let y = rand() * S;
    let ang = Math.PI / 4 + (rand() - 0.5) * 1.1;
    const stepLen = S / 26;
    for (let i = 0; i < steps; i++) {
      pts.push([x, y]);
      ang += (rand() - 0.5) * 0.7;
      x += Math.cos(ang) * stepLen;
      y += Math.sin(ang) * stepLen;
    }
    // Desenha nas 9 cópias para a veia atravessar as bordas sem emenda.
    for (const dx of [-S, 0, S]) {
      for (const dy of [-S, 0, S]) {
        g.strokeStyle = color;
        g.globalAlpha = alpha;
        g.lineWidth = width;
        g.lineCap = 'round';
        g.lineJoin = 'round';
        g.beginPath();
        g.moveTo(pts[0][0] + dx, pts[0][1] + dy);
        for (let i = 1; i < pts.length - 1; i++) {
          const mx = (pts[i][0] + pts[i + 1][0]) / 2;
          const my = (pts[i][1] + pts[i + 1][1]) / 2;
          g.quadraticCurveTo(pts[i][0] + dx, pts[i][1] + dy, mx + dx, my + dy);
        }
        g.stroke();
      }
    }
    g.globalAlpha = 1;
  };
  for (let i = 0; i < 7; i++) {
    const w = (0.8 + rand() * 2) * k;
    vein('#8E8A83', 0.22 + rand() * 0.2, w, 18 + Math.floor(rand() * 16));
    vein('#A6A29A', 0.14, w * 0.5, 8 + Math.floor(rand() * 8));
  }
  for (let i = 0; i < 2; i++) vein('#C6A45A', 0.22, (0.8 + rand()) * k, 14 + Math.floor(rand() * 10));

  const n = 2;
  const ts = S / n;
  g.fillStyle = 'rgba(165,158,146,0.5)';
  const jw = Math.max(1, 1.2 * k);
  for (let i = 0; i <= n; i++) {
    g.fillRect(i * ts - jw / 2, 0, jw, S);
    g.fillRect(0, i * ts - jw / 2, S, jw);
  }
}

// ─── Grama ───────────────────────────────────────────────────────────────────

const GRASS_BLADES = ['#3E6A2E', '#4A7536', '#5C8A43', '#6E9B50', '#7FA864', '#557F3D'];

function drawGrass(g: Ctx, S: number, rand: Rand, k: number): void {
  g.fillStyle = '#5E8A46';
  g.fillRect(0, 0, S, S);
  pixelPass(g, S, rand, 0.12, 10, [2, 4, 8]);
  const blades = Math.round(9000 * (S / 512) ** 2);
  g.lineCap = 'round';
  for (let i = 0; i < blades; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const len = (3 + rand() * 6) * k;
    const ang = rand() * Math.PI * 2;
    const ex = Math.cos(ang) * len;
    const ey = Math.sin(ang) * len;
    g.strokeStyle = GRASS_BLADES[Math.floor(rand() * GRASS_BLADES.length)];
    g.globalAlpha = 0.5 + rand() * 0.45;
    g.lineWidth = (0.9 + rand() * 0.8) * k;
    forWrap(Math.min(x, x + ex), Math.min(y, y + ey), Math.abs(ex), Math.abs(ey), S, (dx, dy) => {
      g.beginPath();
      g.moveTo(x + dx, y + dy);
      g.lineTo(x + ex + dx, y + ey + dy);
      g.stroke();
    });
  }
  g.globalAlpha = 1;
  // Touceiras escuras (trevo) e flores miúdas.
  for (let i = 0; i < 46; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const r = (2 + rand() * 4) * k;
    g.fillStyle = 'rgba(40,70,30,0.16)';
    forWrap(x - r, y - r, r * 2, r * 2, S, (dx, dy) => {
      g.beginPath();
      g.arc(x + dx, y + dy, r, 0, Math.PI * 2);
      g.fill();
    });
  }
  for (let i = 0; i < 16; i++) {
    g.fillStyle = rand() < 0.6 ? 'rgba(250,248,236,0.85)' : 'rgba(240,214,110,0.85)';
    g.beginPath();
    g.arc(rand() * S, rand() * S, Math.max(0.8, 1.3 * k), 0, Math.PI * 2);
    g.fill();
  }
}

const DRAW: Record<SurfaceKind, (g: Ctx, S: number, rand: Rand, k: number) => void> = {
  wood: drawWood,
  woodDark: drawWoodDark,
  tile: drawTile,
  carpet: drawCarpet,
  concrete: drawConcrete,
  deck: drawDeck,
  marble: drawMarble,
  grass: drawGrass,
};

/**
 * Gera a textura (CanvasTexture sRGB, RepeatWrapping). `size` em pixels
 * (potência de 2). Quem chama é dono da textura: use `disposeSurfaceTexture`.
 */
export function createSurfaceTexture(kind: SurfaceKind, size: number): THREE.CanvasTexture {
  const S = Math.max(64, Math.round(size));
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  if (!g) throw new Error('Canvas 2D indisponível');
  DRAW[kind](g, S, mulberry32(SEEDS[kind]), S / 512);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  tex.name = `surface|${kind}`;
  return tex;
}

/** Libera a textura e o canvas de origem. */
export function disposeSurfaceTexture(tex: THREE.Texture): void {
  tex.dispose();
  const img = tex.image as HTMLCanvasElement | undefined;
  if (img && 'width' in img) {
    img.width = 0;
    img.height = 0;
  }
}
