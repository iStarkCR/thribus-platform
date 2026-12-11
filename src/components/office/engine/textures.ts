/**
 * Texturas procedurais (canvas) do escritório 3D. O build é single-file, então
 * logo, placas, quadro branco, TV e telas de monitor são desenhados aqui — nada
 * de imagens externas. Todas em SRGBColorSpace, com cache por chave.
 */
import * as THREE from 'three';
import type { MonitorScreenKind, TextureKit } from './contracts';
import { C, hashString, safeHex } from './palette';
import type { SystemComponentStatus, SystemStatus } from './types';

const DISPLAY_FONT = '"Space Grotesk", Manrope, sans-serif';
const TEXT_FONT = 'Manrope, "Space Grotesk", sans-serif';
const ANISOTROPY = 4;

const FOREST_TOP = '#142014';
const FOREST_BOTTOM = '#090e09';
const MARK_LIGHT = '#f0ece2';
const MARK_DARK = '#1a1f1a';
const BRAND_SAGE = '#6b8f5e';
const SCREEN_BG = '#0e1311';

const MONITOR_W = 512;
const MONITOR_H = 1024;
// A tela do monitor é 16:9 mas mostra 512x512 px da tira: desenhamos num espaço
// virtual mais largo e comprimimos em X, para as formas não saírem esticadas.
const MONITOR_VW = Math.round(MONITOR_W * (16 / 9));

type Ctx2D = CanvasRenderingContext2D;
type Draw = (g: Ctx2D, w: number, h: number) => void;
type Rand = () => number;

// ─── utilitários ─────────────────────────────────────────────────────────────

function createCanvas(w: number, h: number): { canvas: HTMLCanvasElement; g: Ctx2D } {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d');
  if (!g) throw new Error('Canvas 2D indisponível');
  return { canvas, g };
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

function rgb(hex: string): [number, number, number] {
  let h = safeHex(hex).slice(1);
  if (h.length === 3) h = h.replace(/./g, (c) => c + c);
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex(r: number, g: number, b: number): string {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

function rgba(hex: string, a: number): string {
  const [r, g, b] = rgb(hex);
  return `rgba(${r},${g},${b},${a})`;
}

function mixHex(a: string, b: string, t: number): string {
  const [r1, g1, b1] = rgb(a);
  const [r2, g2, b2] = rgb(b);
  return toHex(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t);
}

/** Clareia cores de setor muito escuras para manter contraste sobre fundo escuro. */
function vivid(hex: string, minLuma = 0.5): string {
  const [r, g, b] = rgb(hex);
  const l = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  if (l >= minLuma) return toHex(r, g, b);
  return mixHex(toHex(r, g, b), '#ffffff', (minLuma - l) / (1 - l));
}

/** Escurece cores muito claras para manter contraste sobre papel. */
function deep(hex: string, maxLuma = 0.45): string {
  const [r, g, b] = rgb(hex);
  const l = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  if (l <= maxLuma) return toHex(r, g, b);
  return mixHex(toHex(r, g, b), '#000000', (l - maxLuma) / l);
}

function rr(g: Ctx2D, x: number, y: number, w: number, h: number, r: number): void {
  const k = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath();
  g.moveTo(x + k, y);
  g.arcTo(x + w, y, x + w, y + h, k);
  g.arcTo(x + w, y + h, x, y + h, k);
  g.arcTo(x, y + h, x, y, k);
  g.arcTo(x, y, x + w, y, k);
  g.closePath();
}

function fillRR(g: Ctx2D, x: number, y: number, w: number, h: number, r: number, style: string | CanvasGradient): void {
  rr(g, x, y, w, h, r);
  g.fillStyle = style;
  g.fill();
}

function pill(g: Ctx2D, x: number, y: number, w: number, h: number, style: string): void {
  fillRR(g, x, y, w, h, h / 2, style);
}

function dot(g: Ctx2D, x: number, y: number, r: number, style: string): void {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fillStyle = style;
  g.fill();
}

function forestBackground(g: Ctx2D, w: number, h: number): void {
  const bg = g.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, FOREST_TOP);
  bg.addColorStop(1, FOREST_BOTTOM);
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
}

// ─── texto ───────────────────────────────────────────────────────────────────

function measureSpaced(g: Ctx2D, text: string, spacing: number): number {
  let w = 0;
  let n = 0;
  for (const ch of text) {
    w += g.measureText(ch).width + spacing;
    n++;
  }
  return n > 0 ? w - spacing : 0;
}

/** Desenha caractere a caractere (letter-spacing portátil). Retorna o x final. */
function drawSpaced(g: Ctx2D, text: string, x: number, y: number, spacing: number): number {
  let cx = x;
  for (const ch of text) {
    g.fillText(ch, cx, y);
    cx += g.measureText(ch).width + spacing;
  }
  return cx;
}

function setFont(g: Ctx2D, weight: number, px: number, family: string): void {
  g.font = `${weight} ${px}px ${family}`;
}

/** Maior tamanho (entre min e max) em que o texto cabe em maxW. Deixa a fonte aplicada. */
function fitFont(g: Ctx2D, text: string, weight: number, family: string, maxPx: number, minPx: number, maxW: number, spacingEm = 0): number {
  let px = maxPx;
  for (; px > minPx; px -= 1) {
    setFont(g, weight, px, family);
    if (measureSpaced(g, text, spacingEm * px) <= maxW) return px;
  }
  setFont(g, weight, minPx, family);
  return minPx;
}

function ellipsize(g: Ctx2D, text: string, maxW: number, spacing = 0): string {
  if (measureSpaced(g, text, spacing) <= maxW) return text;
  const chars = Array.from(text);
  while (chars.length > 1 && measureSpaced(g, `${chars.join('').trimEnd()}…`, spacing) > maxW) chars.pop();
  return `${chars.join('').trimEnd()}…`;
}

function wrapLines(g: Ctx2D, text: string, maxW: number, maxLines: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (let i = 0; i < words.length; i++) {
    const next = cur ? `${cur} ${words[i]}` : words[i];
    if (!cur || g.measureText(next).width <= maxW) {
      cur = next;
      continue;
    }
    lines.push(cur);
    if (lines.length === maxLines - 1) {
      cur = words.slice(i).join(' ');
      break;
    }
    cur = words[i];
  }
  if (cur) lines.push(cur);
  return lines.slice(0, maxLines).map((l) => ellipsize(g, l, maxW));
}

// ─── marca ───────────────────────────────────────────────────────────────────

function apexPath(g: Ctx2D): void {
  g.beginPath();
  g.moveTo(23, 26.5);
  g.lineTo(32, 11);
  g.lineTo(41, 26.5);
}

/**
 * Δ da marca com a geometria de public/logo/thribus-mark.svg (viewBox 64).
 * (x, y) = canto do viewBox no canvas; k = px por unidade do viewBox.
 * O vão entre triângulo e ápice ouro é recortado numa camada própria (máscara do SVG).
 */
function drawMark(g: Ctx2D, x: number, y: number, k: number, stroke: string): void {
  const size = Math.ceil(64 * k);
  const { canvas: layer, g: l } = createCanvas(size, size);
  l.setTransform(k, 0, 0, k, 0, 0);
  l.lineJoin = 'round';
  l.lineWidth = 6;
  l.strokeStyle = stroke;
  l.beginPath();
  l.moveTo(8, 53);
  l.lineTo(56, 53);
  l.lineTo(32, 11);
  l.closePath();
  l.stroke();
  l.globalCompositeOperation = 'destination-out';
  l.lineCap = 'round';
  l.lineWidth = 10.5;
  apexPath(l);
  l.stroke();
  l.globalCompositeOperation = 'source-over';
  const gold = l.createLinearGradient(23, 11, 41, 26.5);
  gold.addColorStop(0, '#e2c684');
  gold.addColorStop(1, '#c6a45a');
  l.strokeStyle = gold;
  l.lineWidth = 6;
  apexPath(l);
  l.stroke();
  g.drawImage(layer, x, y);
  layer.width = 0;
  layer.height = 0;
}

const WORD = 'thribus';

function wordmarkWidth(g: Ctx2D, px: number): number {
  setFont(g, 700, px, DISPLAY_FONT);
  return measureSpaced(g, `${WORD}.`, -0.025 * px);
}

function drawWordmark(g: Ctx2D, x: number, baseline: number, px: number, color: string): void {
  setFont(g, 700, px, DISPLAY_FONT);
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  g.fillStyle = color;
  const end = drawSpaced(g, WORD, x, baseline, -0.025 * px);
  g.fillStyle = BRAND_SAGE;
  g.fillText('.', end, baseline);
}

// ─── desenhos ────────────────────────────────────────────────────────────────

function drawRoofSign(companyName: string): Draw {
  return (g, w, h) => {
    const bg = g.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#4E6E43');
    bg.addColorStop(1, '#3A5532');
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    rr(g, 14, 14, w - 28, h - 28, 26);
    g.strokeStyle = 'rgba(198,164,90,0.85)';
    g.lineWidth = 8;
    g.stroke();
    const name = companyName.trim() || 'Thribus Tech';
    const k = (h * 0.58) / 42;
    const markW = 48 * k;
    const gap = h * 0.16;
    const px = fitFont(g, name, 700, DISPLAY_FONT, Math.round(h * 0.42), 36, w - markW - gap - 140, -0.02);
    const textW = measureSpaced(g, name, -0.02 * px);
    const x0 = (w - (markW + gap + textW)) / 2;
    drawMark(g, x0 - 8 * k, h / 2 - 32 * k, k, MARK_LIGHT);
    setFont(g, 700, px, DISPLAY_FONT);
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    g.fillStyle = MARK_LIGHT;
    drawSpaced(g, name, x0 + markW + gap, h / 2 + px * 0.36, -0.02 * px);
  };
}

function drawLogoSign(companyName: string, dark: boolean): Draw {
  return (g, w, h) => {
    if (dark) forestBackground(g, w, h);
    else {
      const bg = g.createLinearGradient(0, 0, w, h);
      bg.addColorStop(0, C.creme);
      bg.addColorStop(1, C.linen);
      g.fillStyle = bg;
      g.fillRect(0, 0, w, h);
    }
    const glow = g.createRadialGradient(w * 0.24, h * 0.3, 0, w * 0.24, h * 0.3, w * 0.62);
    glow.addColorStop(0, dark ? 'rgba(107,143,94,0.16)' : 'rgba(255,255,255,0.55)');
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = glow;
    g.fillRect(0, 0, w, h);
    rr(g, 18, 18, w - 36, h - 36, 22);
    g.strokeStyle = dark ? 'rgba(107,143,94,0.32)' : 'rgba(107,143,94,0.45)';
    g.lineWidth = 2;
    g.stroke();

    const ink = dark ? MARK_LIGHT : MARK_DARK;
    const k = 4.4;
    const markW = 48 * k;
    const gap = 46;
    let px = 148;
    while (px > 84 && markW + gap + wordmarkWidth(g, px) > w - 150) px -= 4;
    const wordW = wordmarkWidth(g, px);
    const x0 = (w - (markW + gap + wordW)) / 2;
    drawMark(g, x0 - 8 * k, h / 2 - 32 * k, k, ink);

    const tx = x0 + markW + gap;
    const name = companyName.trim().toUpperCase();
    const baseline = h / 2 + (name ? px * 0.12 : px * 0.34);
    drawWordmark(g, tx, baseline, px, ink);
    if (name) {
      const spEm = 0.22;
      const npx = fitFont(g, name, 600, TEXT_FONT, 32, 18, wordW, spEm);
      g.fillStyle = dark ? C.sageMist : '#7a705c';
      drawSpaced(g, ellipsize(g, name, wordW, npx * spEm), tx + 4, baseline + 30 + npx, npx * spEm);
    }
  };
}

function drawLogoMark(transparent: boolean): Draw {
  return (g, w) => {
    const k = w / 64;
    if (!transparent) {
      rr(g, k * 0.5, k * 0.5, w - k, w - k, 14 * k);
      const bg = g.createLinearGradient(0, 0, w, w);
      bg.addColorStop(0, FOREST_TOP);
      bg.addColorStop(1, FOREST_BOTTOM);
      g.fillStyle = bg;
      g.fill();
      g.strokeStyle = 'rgba(107,143,94,0.4)';
      g.lineWidth = k;
      g.stroke();
    }
    drawMark(g, 0, 0, k, MARK_LIGHT);
  };
}

function drawNameplate(text: string, sub: string | undefined, accent: string): Draw {
  return (g, w, h) => {
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#343832');
    bg.addColorStop(1, '#242822');
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(255,255,255,0.07)';
    g.fillRect(0, 0, w, 3);
    g.fillStyle = 'rgba(0,0,0,0.25)';
    g.fillRect(0, h - 3, w, 3);
    fillRR(g, 22, 22, 8, h - 44, 4, vivid(accent, 0.35));

    const x = 50;
    const maxW = w - x - 26;
    const main = text.trim() || ' ';
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    if (sub && sub.trim()) {
      const px = fitFont(g, main, 700, TEXT_FONT, 44, 26, maxW);
      g.fillStyle = C.creme;
      g.fillText(ellipsize(g, main, maxW), x, 18 + px * 0.92);
      setFont(g, 500, 26, TEXT_FONT);
      g.fillStyle = 'rgba(217,207,186,0.85)';
      g.fillText(ellipsize(g, sub.trim(), maxW), x, h - 24);
    } else {
      const px = fitFont(g, main, 700, TEXT_FONT, 50, 28, maxW);
      g.fillStyle = C.creme;
      g.fillText(ellipsize(g, main, maxW), x, h / 2 + px * 0.36);
    }
  };
}

function penLine(g: Ctx2D, r: Rand, x0: number, y0: number, x1: number, y1: number): void {
  g.moveTo(x0, y0);
  g.quadraticCurveTo((x0 + x1) / 2 + (r() - 0.5) * 7, (y0 + y1) / 2 + (r() - 0.5) * 7, x1, y1);
}

function penRect(g: Ctx2D, r: Rand, x: number, y: number, w: number, h: number, color: string): void {
  g.beginPath();
  penLine(g, r, x, y, x + w, y);
  penLine(g, r, x + w, y, x + w, y + h);
  penLine(g, r, x + w, y + h, x, y + h);
  penLine(g, r, x, y + h, x + 2, y - 3);
  g.strokeStyle = color;
  g.lineWidth = 4.5;
  g.stroke();
}

/** "Escrita" cursiva ilegível: zigue-zague com variação de amplitude. */
function scribble(g: Ctx2D, r: Rand, x: number, y: number, len: number, amp: number, color: string, width = 3.2): void {
  g.beginPath();
  g.moveTo(x, y);
  const phase = r() * 6;
  for (let cx = x; cx < x + len; ) {
    cx += 5 + r() * 5;
    const lift = r() < 0.1 ? amp * 1.3 : 0;
    g.lineTo(cx, y + Math.sin(cx * 0.42 + phase) * amp * (0.55 + r() * 0.6) - lift);
  }
  g.strokeStyle = color;
  g.lineWidth = width;
  g.stroke();
}

function penArrow(g: Ctx2D, r: Rand, x0: number, y0: number, x1: number, y1: number, color: string): void {
  g.beginPath();
  penLine(g, r, x0, y0, x1, y1);
  const a = Math.atan2(y1 - y0, x1 - x0);
  const s = 17;
  g.moveTo(x1, y1);
  g.lineTo(x1 - Math.cos(a - 0.45) * s, y1 - Math.sin(a - 0.45) * s);
  g.moveTo(x1, y1);
  g.lineTo(x1 - Math.cos(a + 0.45) * s, y1 - Math.sin(a + 0.45) * s);
  g.strokeStyle = color;
  g.lineWidth = 4;
  g.stroke();
}

function drawWhiteboard(seed: number): Draw {
  return (g, w, h) => {
    const r = mulberry32(seed ^ 0x9e3779b9);
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#fbfaf6');
    bg.addColorStop(1, '#f1eee7');
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 7; i++) {
      g.beginPath();
      g.ellipse(r() * w, r() * h, 60 + r() * 120, 16 + r() * 30, r() * Math.PI, 0, Math.PI * 2);
      g.fillStyle = 'rgba(120,125,120,0.045)';
      g.fill();
    }
    g.lineCap = 'round';
    g.lineJoin = 'round';
    const inks = ['#24324f', '#2e6b4a', '#b4483a', '#23272b'];
    const ink = () => inks[Math.floor(r() * inks.length)];

    // fluxograma
    const bw = 168;
    const bh = 78;
    const cells: Array<[number, number]> = [
      [70, 64],
      [312, 64],
      [554, 64],
      [312, 236],
      [70, 236],
    ];
    const boxes = cells.map(([x, y]) => ({ x: x + (r() - 0.5) * 24, y: y + (r() - 0.5) * 18 }));
    const flowInk = ink();
    boxes.forEach((bx, i) => {
      const color = i === 2 && r() < 0.6 ? '#2e6b4a' : flowInk;
      penRect(g, r, bx.x, bx.y, bw, bh, color);
      scribble(g, r, bx.x + 20, bx.y + 30, bw - 40 - r() * 40, 5, color);
      if (r() < 0.6) scribble(g, r, bx.x + 20, bx.y + 56, bw - 70 - r() * 40, 4, color, 2.6);
    });
    const arrowInk = ink();
    penArrow(g, r, boxes[0].x + bw + 6, boxes[0].y + bh / 2, boxes[1].x - 8, boxes[1].y + bh / 2, arrowInk);
    penArrow(g, r, boxes[1].x + bw + 6, boxes[1].y + bh / 2, boxes[2].x - 8, boxes[2].y + bh / 2, arrowInk);
    penArrow(g, r, boxes[1].x + bw / 2, boxes[1].y + bh + 6, boxes[3].x + bw / 2, boxes[3].y - 8, arrowInk);
    penArrow(g, r, boxes[3].x - 6, boxes[3].y + bh / 2, boxes[4].x + bw + 8, boxes[4].y + bh / 2, '#b4483a');
    g.beginPath();
    g.ellipse(boxes[2].x + bw / 2, boxes[2].y + bh / 2, bw * 0.62, bh * 0.78, -0.05, 0, Math.PI * 2);
    g.strokeStyle = 'rgba(180,72,58,0.85)';
    g.lineWidth = 3.5;
    g.stroke();

    // post-its
    const notes = ['#b9d3a6', '#ebd38e', '#e6d9bd', '#b9d3a6'];
    const nCount = 3 + Math.floor(r() * 2);
    for (let i = 0; i < nCount; i++) {
      const s = 96;
      const cx = 812 + (i % 2) * 112 + (r() - 0.5) * 14;
      const cy = 96 + Math.floor(i / 2) * 122 + (r() - 0.5) * 14;
      g.save();
      g.translate(cx, cy);
      g.rotate((r() - 0.5) * 0.18);
      g.fillStyle = 'rgba(0,0,0,0.10)';
      g.fillRect(-s / 2 + 4, -s / 2 + 6, s, s);
      g.fillStyle = notes[(i + seed) % notes.length];
      g.fillRect(-s / 2, -s / 2, s, s);
      g.fillStyle = 'rgba(0,0,0,0.05)';
      g.fillRect(-s / 2, -s / 2, s, s * 0.18);
      for (let k = 0; k < 3; k++) scribble(g, r, -s / 2 + 12, -s / 2 + 34 + k * 20, s - 30 - r() * 26, 3, '#3a3f3a', 2.4);
      g.restore();
    }

    // mini gráfico
    const gx = 92;
    const gy = 382;
    const gw = 340;
    const gh = 140;
    g.beginPath();
    penLine(g, r, gx, gy, gx, gy + gh);
    penLine(g, r, gx, gy + gh, gx + gw, gy + gh);
    g.strokeStyle = '#23272b';
    g.lineWidth = 4;
    g.stroke();
    const bars = 5;
    for (let i = 0; i < bars; i++) {
      const bh2 = gh * (0.25 + (i / bars) * 0.55 + r() * 0.15);
      const bx = gx + 26 + i * 60;
      penRect(g, r, bx, gy + gh - bh2, 34, bh2, '#2e6b4a');
      g.beginPath();
      for (let y = gy + gh - bh2 + 12; y < gy + gh - 4; y += 14) {
        g.moveTo(bx + 4, y + 8);
        g.lineTo(bx + 30, y);
      }
      g.strokeStyle = 'rgba(46,107,74,0.55)';
      g.lineWidth = 2;
      g.stroke();
    }
    penArrow(g, r, gx + 20, gy + gh - 30, gx + gw - 20, gy + 6, '#b4483a');

    // anotações
    for (let i = 0; i < 4; i++) {
      const y = 404 + i * 34;
      const col = i === 0 ? '#24324f' : '#23272b';
      dot(g, 560, y - 2, 5, col);
      scribble(g, r, 578, y, 150 + r() * 200, 4.5, col);
    }
    g.beginPath();
    penLine(g, r, 578, 416, 760, 412);
    g.strokeStyle = '#b4483a';
    g.lineWidth = 3;
    g.stroke();

    // moldura
    g.lineWidth = 16;
    g.strokeStyle = '#c4c8c4';
    g.strokeRect(8, 8, w - 16, h - 16);
    g.lineWidth = 2;
    g.strokeStyle = '#9ea39e';
    g.strokeRect(16, 16, w - 32, h - 32);
  };
}

function drawTv(title: string): Draw {
  return (g, w, h) => {
    forestBackground(g, w, h);
    const glow = g.createRadialGradient(w / 2, h * 0.36, 0, w / 2, h * 0.36, w * 0.55);
    glow.addColorStop(0, 'rgba(107,143,94,0.20)');
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = glow;
    g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(107,143,94,0.08)';
    for (let x = 48; x < w; x += 48) for (let y = 48; y < h; y += 48) g.fillRect(x - 1, y - 1, 2, 2);

    const k = 2.7;
    drawMark(g, w / 2 - 32 * k, 70 - 11 * k, k, MARK_LIGHT);
    const px = 88;
    const ww = wordmarkWidth(g, px);
    drawWordmark(g, (w - ww) / 2, 290, px, MARK_LIGHT);
    fillRR(g, w / 2 - 36, 320, 72, 4, 2, C.gold);

    setFont(g, 600, 46, TEXT_FONT);
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    g.fillStyle = 'rgba(240,236,226,0.92)';
    const lines = wrapLines(g, title, w - 180, 2);
    const base = lines.length > 1 ? 392 : 408;
    lines.forEach((line, i) => g.fillText(line, w / 2, base + i * 56));

    pill(g, 90, h - 44, w - 180, 6, 'rgba(240,236,226,0.12)');
    pill(g, 90, h - 44, (w - 180) * 0.38, 6, BRAND_SAGE);
  };
}

// ─── telão de status (sala de servidores) ────────────────────────────────────

const STATUS_STYLE: Record<SystemComponentStatus, { label: string; color: string; rank: number }> = {
  operational: { label: 'Operacional', color: '#58DCA0', rank: 0 },
  maintenance: { label: 'Manutenção', color: '#5AB0FF', rank: 1 },
  degraded: { label: 'Degradado', color: '#FFB340', rank: 2 },
  partial_outage: { label: 'Falha parcial', color: '#FF7A3D', rank: 3 },
  major_outage: { label: 'Fora do ar', color: '#FF453A', rank: 4 },
};

const STATUS_ORDER: readonly SystemComponentStatus[] = ['operational', 'degraded', 'partial_outage', 'major_outage', 'maintenance'];

function statusStyle(s: SystemComponentStatus): { label: string; color: string; rank: number } {
  return STATUS_STYLE[s] ?? STATUS_STYLE.operational;
}

function formatUptime(v: number | null): string | null {
  if (v === null || !Number.isFinite(v)) return null;
  const pct = Math.max(0, Math.min(100, v));
  return `${pct >= 99.995 ? '100' : pct.toFixed(2).replace('.', ',')}%`;
}

function formatUpdatedAt(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  try {
    const txt = new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
    return `Atualizado em ${txt}`;
  } catch {
    return null;
  }
}

/** Chave de cache: só o que aparece no desenho. */
function nocKey(status: SystemStatus | null): string {
  if (!status) return 'noc|null';
  const parts = status.components.map((c) => [c.name, c.status, formatUptime(c.uptime30d) ?? ''].join('\u0001'));
  return `noc|${formatUpdatedAt(status.updatedAt) ?? ''}|${status.openIncidents}|${parts.join('\u0002')}`;
}

function statusDot(g: Ctx2D, x: number, y: number, r: number, color: string): void {
  dot(g, x, y, r * 1.9, rgba(color, 0.16));
  dot(g, x, y, r, color);
  dot(g, x - r * 0.3, y - r * 0.3, r * 0.35, 'rgba(255,255,255,0.35)');
}

function drawNocHeader(g: Ctx2D, w: number, sub: string | null): void {
  const k = 1.55;
  drawMark(g, 56 - 8 * k, 84 - 32 * k, k, MARK_LIGHT);
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  setFont(g, 700, 62, DISPLAY_FONT);
  g.fillStyle = MARK_LIGHT;
  drawSpaced(g, 'Status dos sistemas', 150, sub ? 86 : 106, -0.01 * 62);
  if (sub) {
    setFont(g, 500, 30, TEXT_FONT);
    g.fillStyle = 'rgba(169,191,160,0.85)';
    g.fillText(sub, 152, 130);
  }
  g.fillStyle = rgba(C.gold, 0.7);
  g.fillRect(56, 168, w - 112, 3);
}

function drawNoc(status: SystemStatus | null): Draw {
  return (g, w, h) => {
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#0d1511');
    bg.addColorStop(1, '#070b09');
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(107,143,94,0.07)';
    for (let x = 64; x < w; x += 64) for (let y = 64; y < h; y += 64) g.fillRect(x - 1.5, y - 1.5, 3, 3);

    if (!status) {
      drawNocHeader(g, w, null);
      const k = 3.6;
      g.globalAlpha = 0.5;
      drawMark(g, w / 2 - 32 * k, h * 0.5 - 34 * k, k, MARK_LIGHT);
      g.globalAlpha = 1;
      setFont(g, 700, 76, DISPLAY_FONT);
      g.textAlign = 'center';
      g.fillStyle = 'rgba(240,236,226,0.9)';
      g.fillText('Sem dados de status', w / 2, h * 0.5 + 200);
      return;
    }

    drawNocHeader(g, w, formatUpdatedAt(status.updatedAt));

    // Resumo à direita do cabeçalho.
    const comps = status.components;
    const problems = comps.filter((c) => statusStyle(c.status).rank >= 2).length;
    const inMaint = comps.filter((c) => c.status === 'maintenance').length;
    if (comps.length > 0) {
      const worst = comps.reduce((a, c) => (statusStyle(c.status).rank > statusStyle(a.status).rank ? c : a));
      const col = statusStyle(worst.status).color;
      const text =
        problems > 0
          ? `${problems} ${problems === 1 ? 'sistema com problema' : 'sistemas com problema'}`
          : inMaint > 0
            ? `${inMaint} em manutenção`
            : 'Todos operacionais';
      setFont(g, 700, 34, TEXT_FONT);
      const tw = g.measureText(text).width;
      const pw = tw + 110;
      const px = w - 56 - pw;
      fillRR(g, px, 56, pw, 72, 36, rgba(col, 0.16));
      rr(g, px, 56, pw, 72, 36);
      g.strokeStyle = rgba(col, 0.6);
      g.lineWidth = 3;
      g.stroke();
      statusDot(g, px + 44, 92, 13, col);
      g.textAlign = 'left';
      g.fillStyle = MARK_LIGHT;
      g.fillText(text, px + 76, 104);
    }

    // Grade de componentes (piores primeiro para o problema ficar à vista).
    const top = 200;
    const bottom = h - 96;
    const left = 56;
    const right = w - 56;
    if (comps.length === 0) {
      setFont(g, 600, 52, TEXT_FONT);
      g.textAlign = 'center';
      g.fillStyle = 'rgba(240,236,226,0.7)';
      g.fillText('Nenhum componente monitorado', w / 2, (top + bottom) / 2 + 18);
    } else {
      const sorted = comps
        .map((c, i) => ({ c, i }))
        .sort((a, b) => statusStyle(b.c.status).rank - statusStyle(a.c.status).rank || a.i - b.i)
        .map((e) => e.c);
      const n = sorted.length;
      const cols = n <= 2 ? n : n <= 4 ? 2 : n <= 9 ? 3 : 4;
      const maxRows = 5;
      const cap = cols * maxRows;
      const overflow = n > cap ? n - (cap - 1) : 0;
      const shown = overflow ? sorted.slice(0, cap - 1) : sorted;
      const cells = shown.length + (overflow ? 1 : 0);
      const rows = Math.ceil(cells / cols);
      const gap = 22;
      const cw = (right - left - gap * (cols - 1)) / cols;
      const ch = Math.min(200, (bottom - top - gap * (rows - 1)) / rows);
      const s = Math.max(0.62, Math.min(1, ch / 190));
      const y0 = top + (bottom - top - (rows * ch + (rows - 1) * gap)) / 2;
      for (let i = 0; i < cells; i++) {
        const x = left + (i % cols) * (cw + gap);
        const y = y0 + Math.floor(i / cols) * (ch + gap);
        fillRR(g, x, y, cw, ch, 18, 'rgba(255,255,255,0.045)');
        if (i >= shown.length) {
          setFont(g, 600, Math.round(40 * s), TEXT_FONT);
          g.textAlign = 'center';
          g.fillStyle = 'rgba(240,236,226,0.7)';
          g.fillText(`+${overflow} componentes`, x + cw / 2, y + ch / 2 + 14 * s);
          continue;
        }
        const c = shown[i];
        const st = statusStyle(c.status);
        fillRR(g, x, y, 10, ch, 5, st.color);
        if (st.rank >= 2) {
          rr(g, x, y, cw, ch, 18);
          g.strokeStyle = rgba(st.color, 0.45);
          g.lineWidth = 3;
          g.stroke();
        }
        const pad = 30 * s;
        statusDot(g, x + 24 + pad, y + ch / 2, 16 * s, st.color);
        const tx = x + 24 + pad * 2 + 20 * s;
        const uptime = formatUptime(c.uptime30d);
        setFont(g, 700, Math.round(44 * s), TEXT_FONT);
        const upW = uptime ? g.measureText(uptime).width : 0;
        const nameMax = cw - (tx - x) - (uptime ? upW + 44 : 24);
        g.textAlign = 'left';
        g.textBaseline = 'alphabetic';
        fitFont(g, c.name || '—', 700, TEXT_FONT, Math.round(44 * s), Math.round(26 * s), nameMax);
        g.fillStyle = MARK_LIGHT;
        g.fillText(ellipsize(g, c.name || '—', nameMax), tx, y + ch / 2 - 6 * s);
        setFont(g, 600, Math.round(30 * s), TEXT_FONT);
        g.fillStyle = st.color;
        g.fillText(st.label, tx, y + ch / 2 + 36 * s);
        if (uptime) {
          g.textAlign = 'right';
          setFont(g, 700, Math.round(44 * s), TEXT_FONT);
          g.fillStyle = MARK_LIGHT;
          g.fillText(uptime, x + cw - 26, y + ch / 2 - 4 * s);
          setFont(g, 500, Math.round(24 * s), TEXT_FONT);
          g.fillStyle = 'rgba(169,191,160,0.8)';
          g.fillText('uptime 30 dias', x + cw - 26, y + ch / 2 + 30 * s);
        }
      }
    }

    // Rodapé: incidentes abertos + legenda.
    const fy = h - 46;
    if (Number.isFinite(status.openIncidents)) {
      const inc = Math.max(0, Math.floor(status.openIncidents));
      const incCol = inc === 0 ? '#58DCA0' : '#FF453A';
      const incText = inc === 0 ? 'Nenhum incidente aberto' : `${inc} ${inc === 1 ? 'incidente aberto' : 'incidentes abertos'}`;
      statusDot(g, 70, fy - 10, 10, incCol);
      setFont(g, 600, 32, TEXT_FONT);
      g.textAlign = 'left';
      g.fillStyle = 'rgba(240,236,226,0.88)';
      g.fillText(incText, 94, fy);
    }
    setFont(g, 500, 24, TEXT_FONT);
    let lx = w - 56;
    g.textAlign = 'right';
    for (let i = STATUS_ORDER.length - 1; i >= 0; i--) {
      const st = statusStyle(STATUS_ORDER[i]);
      g.fillStyle = 'rgba(240,236,226,0.6)';
      g.fillText(st.label, lx, fy - 2);
      lx -= g.measureText(st.label).width + 22;
      dot(g, lx, fy - 10, 8, st.color);
      lx -= 36;
    }
  };
}

// ─── slide do auditório ──────────────────────────────────────────────────────

function drawSlides(title: string): Draw {
  return (g, w, h) => {
    const r = mulberry32(hashString(`slides|${title}`));
    const bg = g.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, C.creme);
    bg.addColorStop(1, C.linen);
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    g.fillStyle = FOREST_TOP;
    g.fillRect(0, 0, 18, h);
    g.fillStyle = C.gold;
    g.fillRect(18, 0, 4, h);

    const k = 1.05;
    drawMark(g, 70 - 8 * k, 64 - 32 * k, k, MARK_DARK);
    drawWordmark(g, 128, 78, 36, MARK_DARK);
    setFont(g, 600, 24, TEXT_FONT);
    g.textAlign = 'right';
    g.fillStyle = 'rgba(63,90,54,0.7)';
    g.fillText('01', w - 64, 74);

    const tx = 96;
    const maxW = w * 0.56;
    const text = title.trim() || 'Treinamento';
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    let px = 84;
    setFont(g, 700, px, DISPLAY_FONT);
    let lines = wrapLines(g, text, maxW, 2);
    while (px > 48 && lines.some((l) => l.endsWith('…'))) {
      px -= 4;
      setFont(g, 700, px, DISPLAY_FONT);
      lines = wrapLines(g, text, maxW, 2);
    }
    g.fillStyle = FOREST_TOP;
    const ty = 230;
    lines.forEach((line, i) => g.fillText(line, tx, ty + i * px * 1.08));
    const ly = ty + (lines.length - 1) * px * 1.08 + 34;
    fillRR(g, tx, ly, 120, 7, 3.5, C.gold);

    // Marcadores (texto abstrato: barras).
    const by = ly + 70;
    for (let i = 0; i < 4; i++) {
      const y = by + i * 62;
      dot(g, tx + 10, y, 9, i === 0 ? C.gold : BRAND_SAGE);
      pill(g, tx + 40, y - 9, 220 + r() * 300, 18, 'rgba(20,32,20,0.55)');
      if (r() < 0.5) pill(g, tx + 40, y + 16, 120 + r() * 160, 10, 'rgba(20,32,20,0.22)');
    }

    // Quadro à direita: gráfico simples na paleta.
    const cx = w * 0.66;
    const cy = 200;
    const cw = w - cx - 72;
    const chh = h - cy - 130;
    fillRR(g, cx, cy, cw, chh, 22, '#ffffff');
    rr(g, cx, cy, cw, chh, 22);
    g.strokeStyle = 'rgba(107,143,94,0.35)';
    g.lineWidth = 3;
    g.stroke();
    pill(g, cx + 30, cy + 30, cw * 0.5, 14, 'rgba(20,32,20,0.5)');
    const n = 5;
    const slot = (cw - 60) / n;
    const base = cy + chh - 40;
    const maxBar = chh - 120;
    for (let i = 0; i < n; i++) {
      const bh = maxBar * (0.3 + (i / n) * 0.5 + r() * 0.2);
      fillRR(g, cx + 30 + i * slot + slot * 0.18, base - bh, slot * 0.64, bh, 10, i === n - 1 ? C.gold : i % 2 ? BRAND_SAGE : C.sageDeep);
    }
    g.fillStyle = 'rgba(20,32,20,0.2)';
    g.fillRect(cx + 24, base, cw - 48, 3);

    pill(g, 96, h - 52, w - 192, 6, 'rgba(20,32,20,0.1)');
    pill(g, 96, h - 52, (w - 192) * 0.2, 6, BRAND_SAGE);
  };
}

// ─── telas de monitor (tira vertical repetível) ──────────────────────────────

function drawCode(g: Ctx2D, a: string, r: Rand, W: number, H: number): void {
  const LH = 32;
  const rows = Math.floor(H / LH);
  const ident = 'rgba(240,236,226,0.8)';
  const punct = 'rgba(240,236,226,0.32)';
  const comment = 'rgba(169,191,160,0.38)';
  const tokens = [ident, ident, ident, C.goldBright, '#d9c48f', C.sageBright, punct];
  const x0 = 100;
  const ind = 56;
  const th = 14;
  let depth = 0;
  for (let i = 0; i < rows; i++) {
    const y = i * LH + (LH - th) / 2;
    pill(g, 30, y + 2, 18 + (i % 3) * 8, th - 4, 'rgba(240,236,226,0.13)');
    const roll = r();
    if (roll < 0.08) continue;
    if (roll < 0.2 && depth > 0) {
      depth--;
      pill(g, x0 + depth * ind, y, 26, th, punct);
      continue;
    }
    let x = x0 + depth * ind;
    if (roll < 0.3) {
      pill(g, x, y, 150 + r() * 380, th, comment);
      continue;
    }
    const n = 2 + Math.floor(r() * 4);
    for (let t = 0; t < n; t++) {
      const tw = t === 0 ? 60 + r() * 60 : 30 + r() * 150;
      if (x + tw > W - 40) break;
      const col = t === 0 ? (r() < 0.65 ? a : C.goldBright) : tokens[Math.floor(r() * tokens.length)];
      pill(g, x, y, tw, th, col);
      x += tw + 16;
    }
    if (depth < 3 && r() < 0.24 && x + 26 < W - 40) {
      pill(g, x, y, 26, th, punct);
      depth++;
    }
  }
  const cr = 4 + Math.floor(r() * (rows - 8));
  g.fillStyle = a;
  g.fillRect(x0 + 2 * ind + 220, cr * LH + 5, 7, LH - 10);
}

function drawChart(g: Ctx2D, a: string, r: Rand, W: number, H: number): void {
  const P = H / 2;
  for (let p = 0; p < 2; p++) {
    const y0 = p * P;
    fillRR(g, 30, y0 + 24, W - 60, P - 48, 22, '#151d1a');
    pill(g, 66, y0 + 52, 190, 16, 'rgba(240,236,226,0.72)');
    pill(g, 270, y0 + 52, 86, 16, rgba(a, 0.55));
    const tw = (W - 132 - 40) / 3;
    for (let k = 0; k < 3; k++) {
      const x = 66 + k * (tw + 20);
      fillRR(g, x, y0 + 90, tw, 98, 14, 'rgba(255,255,255,0.045)');
      pill(g, x + 18, y0 + 108, 70 + r() * 40, 10, 'rgba(240,236,226,0.3)');
      fillRR(g, x + 18, y0 + 132, 90 + r() * 70, 32, 8, k === 0 ? a : 'rgba(240,236,226,0.86)');
      pill(g, x + tw - 74, y0 + 140, 54, 16, k === 2 ? rgba(C.goldBright, 0.85) : rgba(C.sageBright, 0.85));
    }
    const cx0 = 74;
    const cx1 = W - 74;
    const cy0 = y0 + 218;
    const cy1 = y0 + P - 58;
    g.fillStyle = 'rgba(240,236,226,0.07)';
    for (let k = 0; k <= 3; k++) g.fillRect(cx0, cy0 + (k * (cy1 - cy0)) / 3, cx1 - cx0, 2);
    const n = p === 0 ? 10 : 12;
    const vals: number[] = [];
    let v = 0.3 + r() * 0.2;
    for (let i = 0; i < n; i++) {
      v = Math.max(0.12, Math.min(0.95, v + (r() - 0.38) * 0.22));
      vals.push(v);
    }
    if (p === 0) {
      const slot = (cx1 - cx0) / n;
      const bw = slot * 0.56;
      vals.forEach((val, i) => {
        const bh = val * (cy1 - cy0);
        fillRR(g, cx0 + i * slot + (slot - bw) / 2, cy1 - bh, bw, bh, 8, i === n - 2 ? C.goldBright : a);
      });
      g.setLineDash([14, 12]);
      g.strokeStyle = 'rgba(240,236,226,0.5)';
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(cx0, cy1 - 0.74 * (cy1 - cy0));
      g.lineTo(cx1, cy1 - 0.74 * (cy1 - cy0));
      g.stroke();
      g.setLineDash([]);
    } else {
      const pts = vals.map((val, i): [number, number] => [cx0 + (i * (cx1 - cx0)) / (n - 1), cy1 - val * (cy1 - cy0)]);
      g.beginPath();
      g.moveTo(cx0, cy1);
      for (const [x, y] of pts) g.lineTo(x, y);
      g.lineTo(cx1, cy1);
      g.closePath();
      const grd = g.createLinearGradient(0, cy0, 0, cy1);
      grd.addColorStop(0, rgba(a, 0.45));
      grd.addColorStop(1, rgba(a, 0.02));
      g.fillStyle = grd;
      g.fill();
      g.beginPath();
      pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.strokeStyle = a;
      g.lineWidth = 6;
      g.lineJoin = 'round';
      g.stroke();
      g.beginPath();
      pts.forEach(([x, y], i) => {
        const yy = y + (cy1 - y) * 0.45 + (r() - 0.5) * 10;
        if (i) g.lineTo(x, yy);
        else g.moveTo(x, yy);
      });
      g.strokeStyle = rgba(C.goldBright, 0.85);
      g.lineWidth = 4;
      g.stroke();
      for (const [x, y] of pts) dot(g, x, y, 7, C.creme);
    }
  }
}

function drawChat(g: Ctx2D, a: string, r: Rand, W: number, H: number): void {
  const slot = 128;
  const n = Math.floor(H / slot);
  const textOnAccent = rgba('#0e1311', 0.5);
  for (let i = 0; i < n; i++) {
    const y0 = i * slot;
    const mine = i % 2 === 1 ? r() < 0.85 : r() < 0.15;
    const lines = 1 + Math.floor(r() * 3);
    const bh = 26 + lines * 24;
    const bw = 300 + r() * 300;
    const by = y0 + (slot - bh) / 2;
    const bx = mine ? W - 48 - bw : 112;
    if (!mine) {
      dot(g, 66, by + bh - 22, 22, rgba(C.sage, 0.75));
      dot(g, 66, by + bh - 22, 9, rgba(C.creme, 0.6));
    }
    fillRR(g, bx, by, bw, bh, 22, mine ? a : '#1d2723');
    for (let k = 0; k < lines; k++) {
      const lw = (bw - 52) * (k === lines - 1 ? 0.45 + r() * 0.5 : 0.92 + r() * 0.08);
      pill(g, bx + 26, by + 18 + k * 24, lw, 11, mine ? textOnAccent : 'rgba(240,236,226,0.62)');
    }
  }
}

function drawDesign(g: Ctx2D, a: string, r: Rand, W: number, H: number): void {
  const P = H / 2;
  // painel 1: prancheta com layout
  for (let k = 0; k < 6; k++) fillRR(g, 22, 44 + k * 62, 40, 40, 10, k === 1 ? rgba(a, 0.8) : 'rgba(240,236,226,0.14)');
  const ax = 92;
  const ay = 32;
  const aw = W - 132;
  const ah = P - 64;
  fillRR(g, ax, ay, aw, ah, 10, '#ebe7de');
  fillRR(g, ax, ay, aw, 44, 10, '#1d2420');
  dot(g, ax + 30, ay + 22, 9, BRAND_SAGE);
  for (let k = 0; k < 4; k++) pill(g, ax + aw - 300 + k * 70, ay + 16, 52, 12, 'rgba(240,236,226,0.5)');
  const hy = ay + 64;
  const hh = 150;
  fillRR(g, ax + 24, hy, aw - 48, hh, 12, a);
  g.save();
  rr(g, ax + 24, hy, aw - 48, hh, 12);
  g.clip();
  g.strokeStyle = 'rgba(255,255,255,0.18)';
  g.lineWidth = 10;
  for (let x = -hh; x < aw; x += 46) {
    g.beginPath();
    g.moveTo(ax + 24 + x, hy + hh);
    g.lineTo(ax + 24 + x + hh, hy);
    g.stroke();
  }
  g.restore();
  pill(g, ax + 56, hy + 44, 280, 24, 'rgba(14,19,17,0.75)');
  pill(g, ax + 56, hy + 84, 200, 14, 'rgba(14,19,17,0.45)');
  const cw = (aw - 48 - 40) / 3;
  const cy = hy + hh + 22;
  const chh = ay + ah - cy - 22;
  for (let k = 0; k < 3; k++) {
    const cx = ax + 24 + k * (cw + 20);
    fillRR(g, cx, cy, cw, chh, 10, '#f8f6f1');
    fillRR(g, cx + 12, cy + 12, cw - 24, chh * 0.45, 8, k === 1 ? rgba(C.gold, 0.6) : '#d9cfba');
    pill(g, cx + 14, cy + chh * 0.6, cw * 0.7, 12, 'rgba(43,47,42,0.6)');
    pill(g, cx + 14, cy + chh * 0.6 + 24, cw * 0.45, 10, 'rgba(43,47,42,0.35)');
  }
  const sel = Math.floor(r() * 3);
  const sx = ax + 24 + sel * (cw + 20) - 6;
  g.strokeStyle = a;
  g.lineWidth = 4;
  g.strokeRect(sx, cy - 6, cw + 12, chh + 12);
  for (const [hx, hy2] of [
    [sx, cy - 6],
    [sx + cw + 12, cy - 6],
    [sx, cy + chh + 6],
    [sx + cw + 12, cy + chh + 6],
  ]) {
    g.fillStyle = '#ffffff';
    g.fillRect(hx - 7, hy2 - 7, 14, 14);
    g.strokeRect(hx - 7, hy2 - 7, 14, 14);
  }

  // painel 2: paleta, tipografia, componentes, camadas
  const y0 = P;
  fillRR(g, 30, y0 + 24, W - 60, P - 48, 22, '#151d1a');
  const sw = [a, C.gold, C.creme, C.sage, '#2b3a2b'];
  sw.forEach((c, k) => {
    dot(g, 100 + k * 112, y0 + 100, 42, c);
    g.strokeStyle = 'rgba(240,236,226,0.25)';
    g.lineWidth = 3;
    g.stroke();
  });
  fillRR(g, 64, y0 + 176, 340, 44, 8, 'rgba(240,236,226,0.9)');
  pill(g, 64, y0 + 240, 260, 18, 'rgba(240,236,226,0.55)');
  pill(g, 64, y0 + 272, 300, 12, 'rgba(240,236,226,0.3)');
  pill(g, 64, y0 + 294, 240, 12, 'rgba(240,236,226,0.3)');
  fillRR(g, 64, y0 + 340, 190, 56, 28, a);
  pill(g, 104, y0 + 362, 110, 12, 'rgba(14,19,17,0.55)');
  rr(g, 274, y0 + 340, 190, 56, 28);
  g.strokeStyle = rgba(a, 0.9);
  g.lineWidth = 4;
  g.stroke();
  pill(g, 314, y0 + 362, 110, 12, rgba(a, 0.8));
  const lx = W - 330;
  fillRR(g, lx, y0 + 60, 266, P - 124, 14, 'rgba(255,255,255,0.04)');
  for (let k = 0; k < 9; k++) {
    const ly = y0 + 82 + k * 38;
    if (k === 3) fillRR(g, lx + 8, ly - 8, 250, 32, 8, rgba(a, 0.35));
    fillRR(g, lx + 20 + (k % 3 === 2 ? 22 : 0), ly, 16, 16, 4, 'rgba(240,236,226,0.35)');
    pill(g, lx + 48 + (k % 3 === 2 ? 22 : 0), ly + 3, 90 + r() * 90, 10, 'rgba(240,236,226,0.4)');
  }
}

function drawDoc(g: Ctx2D, a: string, r: Rand, W: number, H: number): void {
  const LH = 32;
  const rows = Math.floor(H / LH);
  const px0 = 150;
  const px1 = W - 110;
  for (let k = 0; k < rows; k += 2) pill(g, 28, k * LH + 12, 60 + (k % 3) * 14, 8, 'rgba(240,236,226,0.14)');
  g.fillStyle = '#e9e5dc';
  g.fillRect(px0, 0, px1 - px0, H);
  g.fillStyle = 'rgba(0,0,0,0.25)';
  g.fillRect(px0 - 6, 0, 6, H);
  const head = deep(a, 0.42);
  const ink = 'rgba(43,47,42,0.62)';
  const tx = px0 + 60;
  const tw = px1 - px0 - 120;
  let row = 0;
  while (row < rows) {
    const left = rows - row;
    const roll = r();
    if (roll < 0.22 && left >= 3) {
      pill(g, tx, row * LH + 8, 220 + r() * 240, 18, head);
      row += 2;
    } else if (roll < 0.36 && left >= 5) {
      fillRR(g, tx, row * LH + 8, tw, 4 * LH - 16, 10, rgba(a, 0.28));
      g.beginPath();
      g.moveTo(tx + 40, (row + 4) * LH - 16);
      g.lineTo(tx + 160, row * LH + 50);
      g.lineTo(tx + 250, (row + 4) * LH - 40);
      g.lineTo(tx + 320, row * LH + 70);
      g.lineTo(tx + 460, (row + 4) * LH - 16);
      g.closePath();
      g.fillStyle = rgba(a, 0.45);
      g.fill();
      row += 5;
    } else if (roll < 0.5 && left >= 3) {
      const items = Math.min(left - 1, 2 + Math.floor(r() * 3));
      for (let k = 0; k < items; k++) {
        dot(g, tx + 10, (row + k) * LH + 16, 6, head);
        pill(g, tx + 30, (row + k) * LH + 11, 200 + r() * (tw - 260), 11, ink);
      }
      row += items + 1;
    } else {
      const lines = Math.min(left, 3 + Math.floor(r() * 3));
      for (let k = 0; k < lines; k++) {
        const lw = k === lines - 1 && lines > 1 ? tw * (0.3 + r() * 0.5) : tw * (0.9 + r() * 0.1);
        pill(g, tx, (row + k) * LH + 11, lw, 11, ink);
      }
      row += lines + 1;
    }
  }
}

function drawMonitor(kind: MonitorScreenKind, accent: string): Draw {
  return (g, w, h) => {
    g.fillStyle = SCREEN_BG;
    g.fillRect(0, 0, w, h);
    g.save();
    g.scale(w / MONITOR_VW, 1);
    g.lineCap = 'round';
    const a = vivid(accent);
    const r = mulberry32(hashString(`${kind}|${accent}`));
    if (kind === 'code') drawCode(g, a, r, MONITOR_VW, h);
    else if (kind === 'chart') drawChart(g, a, r, MONITOR_VW, h);
    else if (kind === 'chat') drawChat(g, a, r, MONITOR_VW, h);
    else if (kind === 'design') drawDesign(g, a, r, MONITOR_VW, h);
    else drawDoc(g, a, r, MONITOR_VW, h);
    g.restore();
  };
}

// ─── fontes ──────────────────────────────────────────────────────────────────

const FONT_PROBES = ['700 64px "Space Grotesk"', '700 40px Manrope', '600 40px Manrope', '500 32px Manrope'];

function fontsSettled(): boolean {
  if (typeof document === 'undefined' || !document.fonts) return true;
  try {
    return FONT_PROBES.every((f) => document.fonts.check(f));
  } catch {
    return true;
  }
}

function waitForFonts(): Promise<void> {
  const fonts = document.fonts;
  return Promise.all(FONT_PROBES.map((f) => fonts.load(f).catch(() => [])))
    .then(() => fonts.ready)
    .then(
      () => undefined,
      () => undefined,
    );
}

// ─── kit ─────────────────────────────────────────────────────────────────────

interface MakeOpts {
  /** Desenho usa fonte web: redesenha quando as fontes carregarem. */
  text?: boolean;
  setup?: (t: THREE.CanvasTexture) => void;
}

export function createTextureKit(): TextureKit {
  const cache = new Map<string, THREE.CanvasTexture>();
  const pending = new Map<string, () => void>();
  let fontsReady = fontsSettled();
  let waiting = false;

  function hookFonts(): void {
    if (waiting || fontsReady) return;
    waiting = true;
    void waitForFonts().then(() => {
      fontsReady = true;
      waiting = false;
      const jobs = [...pending.values()];
      pending.clear();
      for (const job of jobs) job();
    });
  }

  function make(key: string, w: number, h: number, draw: Draw, opts: MakeOpts = {}): THREE.CanvasTexture {
    const hit = cache.get(key);
    if (hit) return hit;
    const { canvas, g } = createCanvas(w, h);
    draw(g, w, h);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = ANISOTROPY;
    tex.name = key;
    opts.setup?.(tex);
    cache.set(key, tex);
    if (opts.text && !fontsReady) {
      pending.set(key, () => {
        if (cache.get(key) !== tex) return;
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.globalCompositeOperation = 'source-over';
        g.clearRect(0, 0, w, h);
        draw(g, w, h);
        tex.needsUpdate = true;
      });
      hookFonts();
    }
    return tex;
  }

  // Telão de status: o conteúdo muda com os dados reais; guarda só os últimos (o world usa o mais recente).
  const NOC_KEEP = 3;
  const nocKeys: string[] = [];

  return {
    nocWall(status) {
      const key = nocKey(status);
      const at = nocKeys.indexOf(key);
      if (at >= 0) nocKeys.splice(at, 1);
      nocKeys.push(key);
      const tex = make(key, 2048, 1024, drawNoc(status), { text: true });
      while (nocKeys.length > NOC_KEEP) {
        const old = nocKeys.shift();
        if (old === undefined) break;
        pending.delete(old);
        cache.get(old)?.dispose();
        cache.delete(old);
      }
      return tex;
    },
    slides(title) {
      return make(`slides|${title}`, 1280, 720, drawSlides(title), { text: true });
    },
    logoSign(companyName, dark) {
      return make(`logoSign|${dark ? 1 : 0}|${companyName}`, 1024, 512, drawLogoSign(companyName, dark), { text: true });
    },
    logoMark(transparent) {
      return make(`logoMark|${transparent ? 1 : 0}`, 512, 512, drawLogoMark(transparent));
    },
    roofSign(companyName) {
      return make(`roofSign|${companyName}`, 1600, 500, drawRoofSign(companyName), { text: true });
    },
    nameplate(text, sub, accent) {
      const a = safeHex(accent);
      return make(`nameplate|${text}|${sub ?? ''}|${a}`, 512, 128, drawNameplate(text, sub, a), { text: true });
    },
    whiteboard(seed) {
      const s = seed >>> 0;
      return make(`whiteboard|${s}`, 1024, 576, drawWhiteboard(s));
    },
    tvScreen(title, aspect) {
      // Mesma altura (576 px); a largura acompanha a proporção da tela (até 4096 px, ~7:1).
      const w = aspect !== undefined && Number.isFinite(aspect) && aspect > 16 / 9 ? Math.min(4096, Math.round(576 * aspect)) : 1024;
      return make(w === 1024 ? `tv|${title}` : `tv|${title}|${w}`, w, 576, drawTv(title), { text: true });
    },
    monitorScreen(kind, accent) {
      const a = safeHex(accent);
      return make(`monitor|${kind}|${a}`, MONITOR_W, MONITOR_H, drawMonitor(kind, a), {
        setup: (t) => {
          t.wrapS = THREE.ClampToEdgeWrapping;
          t.wrapT = THREE.RepeatWrapping;
          t.repeat.set(1, 0.5);
        },
      });
    },
    dispose() {
      pending.clear();
      nocKeys.length = 0;
      for (const t of cache.values()) {
        t.dispose();
        const img = t.image as HTMLCanvasElement | undefined;
        if (img && 'width' in img) {
          img.width = 0;
          img.height = 0;
        }
      }
      cache.clear();
    },
  };
}
