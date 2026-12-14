/**
 * Pulso elétrico sobre um <svg>: cometa (rastro via dasharray + núcleo branco
 * com halo) percorrendo um path, e um anel que se expande na chegada.
 * Imperativo de propósito — um rAF só para todos os pulsos, sem re-render do React.
 */
const SVGNS = 'http://www.w3.org/2000/svg';

interface Live {
  g: SVGGElement;
  glow: SVGPathElement;
  trace: SVGPathElement;
  heads: SVGCircleElement[];
  len: number;
  tail: number;
  reverse: boolean;
  dur: number;
  color: string;
  t0: number;
  resolve: () => void;
}

interface Spark {
  c: SVGCircleElement;
  t0: number;
}

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVGNS, tag);
  for (const k in attrs) e.setAttribute(k, String(attrs[k]));
  return e;
}

export interface TravelOptions {
  reverse?: boolean;
  /** ms */
  duration?: number;
  /** comprimento do rastro, px */
  tail?: number;
}

export class PulseEngine {
  private live = new Set<Live>();
  private sparks = new Set<Spark>();
  private raf = 0;
  private svg: SVGSVGElement;
  private glowFilter: string;

  constructor(svg: SVGSVGElement, glowFilterId: string) {
    this.svg = svg;
    this.glowFilter = `url(#${glowFilterId})`;
  }

  /** Resolve quando o pulso chega (ou na hora, se o path for vazio). */
  travel(d: string, color: string, { reverse = false, duration = 820, tail = 56 }: TravelOptions = {}): Promise<void> {
    return new Promise((resolve) => {
      const g = el('g', {});
      const glow = el('path', { d, fill: 'none', stroke: color, 'stroke-width': 2.4, 'stroke-opacity': 0, 'stroke-linecap': 'round' });
      const trace = el('path', { d, fill: 'none', stroke: color, 'stroke-width': 2.2, 'stroke-linecap': 'round', filter: this.glowFilter });
      const halo = el('circle', { r: 8, fill: color, opacity: 0.35, filter: this.glowFilter });
      const ring = el('circle', { r: 4, fill: color });
      const core = el('circle', { r: 1.8, fill: '#fff' });
      g.append(glow, trace, halo, ring, core);
      this.svg.appendChild(g);
      const len = trace.getTotalLength();
      if (!len) {
        g.remove();
        resolve();
        return;
      }
      trace.setAttribute('stroke-dasharray', `${tail} ${len + tail * 2}`);
      this.live.add({ g, glow, trace, heads: [halo, ring, core], len, tail, reverse, dur: duration, color, t0: performance.now(), resolve });
      this.kick();
    });
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    for (const p of this.live) {
      p.g.remove();
      p.resolve();
    }
    for (const s of this.sparks) s.c.remove();
    this.live.clear();
    this.sparks.clear();
  }

  private kick(): void {
    if (!this.raf) this.raf = requestAnimationFrame(this.frame);
  }

  private frame = (now: number): void => {
    for (const p of this.live) {
      const t = Math.min(1, (now - p.t0) / p.dur);
      const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      const pos = p.reverse ? (1 - e) * p.len : e * p.len;
      const pt = p.trace.getPointAtLength(pos);
      for (const h of p.heads) {
        h.setAttribute('cx', String(pt.x));
        h.setAttribute('cy', String(pt.y));
      }
      // Rastro atrás da cabeça, no sentido do movimento.
      p.trace.setAttribute('stroke-dashoffset', String(-(p.reverse ? pos : pos - p.tail)));
      p.glow.setAttribute('stroke-opacity', (Math.sin(Math.PI * t) * 0.3).toFixed(3));
      if (t >= 1) {
        this.live.delete(p);
        p.g.remove();
        const c = el('circle', { cx: pt.x, cy: pt.y, r: 3, fill: 'none', stroke: p.color, 'stroke-width': 1.6 });
        this.svg.appendChild(c);
        this.sparks.add({ c, t0: now });
        p.resolve();
      }
    }
    for (const s of this.sparks) {
      const t = Math.min(1, (now - s.t0) / 520);
      s.c.setAttribute('r', String(3 + t * 15));
      s.c.setAttribute('opacity', ((1 - t) * 0.8).toFixed(3));
      if (t >= 1) {
        this.sparks.delete(s);
        s.c.remove();
      }
    }
    this.raf = this.live.size || this.sparks.size ? requestAnimationFrame(this.frame) : 0;
  };
}
