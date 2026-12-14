/**
 * GeoBuilder — acumula primitivas com transformação + cor por vértice e gera UMA
 * geometria mesclada. É a base do desempenho: o mundo estático inteiro vira
 * poucas malhas com o material `solid` (vertexColors) da paleta.
 *
 * Convenções:
 *  - Toda primitiva é CENTRADA na posição do Xf (box com y = centro, não base).
 *    Use `boxOn` para apoiar a caixa no chão local (y = base).
 *  - `push(xf, fn)` empilha uma transformação local (posição/rotação/escala).
 *  - Ângulos em radianos. rot Y positivo = anti-horário visto de cima.
 *  - `grad` (0..1) escurece a base da peça (oclusão falsa de contato). Default 0.1.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export interface Xf {
  x?: number;
  y?: number;
  z?: number;
  rx?: number;
  ry?: number;
  rz?: number;
  sx?: number;
  sy?: number;
  sz?: number;
}

export type ColorLike = THREE.ColorRepresentation;

export interface PartOpts {
  /** Escurecimento da base (0 = nenhum). Default 0.1. */
  grad?: number;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _c = new THREE.Color();

export function xfMatrix(xf: Xf | undefined, out = new THREE.Matrix4()): THREE.Matrix4 {
  if (!xf) return out.identity();
  _p.set(xf.x ?? 0, xf.y ?? 0, xf.z ?? 0);
  _e.set(xf.rx ?? 0, xf.ry ?? 0, xf.rz ?? 0, 'YXZ');
  _q.setFromEuler(_e);
  _s.set(xf.sx ?? 1, xf.sy ?? 1, xf.sz ?? 1);
  return out.compose(_p, _q, _s);
}

export class GeoBuilder {
  private parts: THREE.BufferGeometry[] = [];
  private stack: THREE.Matrix4[] = [new THREE.Matrix4()];
  /** Ajuste de cor aplicado a toda peça adicionada (acabamento do móvel). null = cor como veio. */
  tint: ((c: THREE.Color) => void) | null = null;

  /** Matriz corrente (topo da pilha). */
  get matrix(): THREE.Matrix4 {
    return this.stack[this.stack.length - 1];
  }

  /** Executa `fn` com `xf` (ou matriz) composta sobre a transformação atual. */
  push(xf: Xf | THREE.Matrix4, fn: () => void): this {
    const local = xf instanceof THREE.Matrix4 ? xf : xfMatrix(xf, new THREE.Matrix4());
    this.stack.push(this.matrix.clone().multiply(local));
    try {
      fn();
    } finally {
      this.stack.pop();
    }
    return this;
  }

  /** Adiciona uma geometria qualquer (é clonada) com cor e transformação local. */
  add(geo: THREE.BufferGeometry, color: ColorLike, xf?: Xf, opts?: PartOpts): this {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (g === geo) g = geo.clone();
    g.deleteAttribute('uv');
    if (g.getAttribute('uv1')) g.deleteAttribute('uv1');
    if (!g.getAttribute('normal')) g.computeVertexNormals();

    // Cor por vértice com gradiente vertical no espaço local da peça.
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    const n = pos.count;
    const colors = new Float32Array(n * 3);
    _c.set(color);
    if (this.tint) this.tint(_c);
    const grad = opts?.grad ?? 0.1;
    let minY = Infinity;
    let maxY = -Infinity;
    if (grad > 0) {
      for (let i = 0; i < n; i++) {
        const y = pos.getY(i);
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    const span = maxY - minY || 1;
    for (let i = 0; i < n; i++) {
      const k = grad > 0 ? 1 - grad * (1 - (pos.getY(i) - minY) / span) : 1;
      colors[i * 3] = _c.r * k;
      colors[i * 3 + 1] = _c.g * k;
      colors[i * 3 + 2] = _c.b * k;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    _m.copy(this.matrix);
    if (xf) _m.multiply(xfMatrix(xf, new THREE.Matrix4()));
    g.applyMatrix4(_m);
    this.parts.push(g);
    return this;
  }

  /** Caixa centrada no Xf. */
  box(w: number, h: number, d: number, color: ColorLike, xf?: Xf, opts?: PartOpts): this {
    const g = new THREE.BoxGeometry(w, h, d);
    this.add(g, color, xf, opts);
    g.dispose();
    return this;
  }

  /** Caixa apoiada: (x, z) centro, `y` = base. */
  boxOn(w: number, h: number, d: number, color: ColorLike, xf: Xf = {}, opts?: PartOpts): this {
    return this.box(w, h, d, color, { ...xf, y: (xf.y ?? 0) + h / 2 }, opts);
  }

  /** Caixa com cantos arredondados (estofados, tampos). */
  rbox(w: number, h: number, d: number, radius: number, color: ColorLike, xf?: Xf, opts?: PartOpts & { segments?: number }): this {
    const r = Math.min(radius, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001);
    const g = new RoundedBoxGeometry(w, h, d, opts?.segments ?? 2, Math.max(0.001, r));
    this.add(g, color, xf, opts);
    g.dispose();
    return this;
  }

  /** Cilindro (eixo Y) centrado no Xf. */
  cyl(rTop: number, rBot: number, h: number, color: ColorLike, xf?: Xf, radial = 12, opts?: PartOpts): this {
    const g = new THREE.CylinderGeometry(rTop, rBot, h, radial);
    this.add(g, color, xf, opts);
    g.dispose();
    return this;
  }

  sphere(r: number, color: ColorLike, xf?: Xf, wSeg = 12, hSeg = 8, opts?: PartOpts): this {
    const g = new THREE.SphereGeometry(r, wSeg, hSeg);
    this.add(g, color, xf, { grad: 0, ...opts });
    g.dispose();
    return this;
  }

  /** Icosaedro (folhagem low-poly). */
  ico(r: number, color: ColorLike, xf?: Xf, detail = 0, opts?: PartOpts): this {
    const g = new THREE.IcosahedronGeometry(r, detail);
    this.add(g, color, xf, { grad: 0.18, ...opts });
    g.dispose();
    return this;
  }

  cone(r: number, h: number, color: ColorLike, xf?: Xf, radial = 10, opts?: PartOpts): this {
    const g = new THREE.ConeGeometry(r, h, radial);
    this.add(g, color, xf, opts);
    g.dispose();
    return this;
  }

  torus(r: number, tube: number, color: ColorLike, xf?: Xf, arc = Math.PI * 2, radial = 6, tubular = 18, opts?: PartOpts): this {
    const g = new THREE.TorusGeometry(r, tube, radial, tubular, arc);
    this.add(g, color, xf, { grad: 0, ...opts });
    g.dispose();
    return this;
  }

  /** Plano horizontal (virado para cima) centrado no Xf. */
  plane(w: number, d: number, color: ColorLike, xf?: Xf): this {
    const g = new THREE.PlaneGeometry(w, d);
    g.rotateX(-Math.PI / 2);
    this.add(g, color, xf, { grad: 0 });
    g.dispose();
    return this;
  }

  /** Prisma a partir de um contorno 2D (no plano XZ, extrudado em Y a partir de y=0). */
  extrude(shape: THREE.Shape, depth: number, color: ColorLike, xf?: Xf, opts?: PartOpts): this {
    const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
    // Extrude cresce em +Z; deita para crescer em +Y.
    g.rotateX(-Math.PI / 2);
    this.add(g, color, xf, opts);
    g.dispose();
    return this;
  }

  get count(): number {
    return this.parts.length;
  }

  isEmpty(): boolean {
    return this.parts.length === 0;
  }

  /** Mescla tudo numa geometria (null se vazio). Esvazia o builder. */
  build(): THREE.BufferGeometry | null {
    if (this.parts.length === 0) return null;
    const merged = mergeGeometries(this.parts, false);
    for (const p of this.parts) p.dispose();
    this.parts = [];
    if (!merged) return null;
    merged.computeBoundingSphere();
    merged.computeBoundingBox();
    return merged;
  }

  /** Atalho: build + Mesh com o material dado (null se vazio). */
  toMesh(material: THREE.Material, opts?: { castShadow?: boolean; receiveShadow?: boolean; name?: string }): THREE.Mesh | null {
    const g = this.build();
    if (!g) return null;
    const mesh = new THREE.Mesh(g, material);
    mesh.castShadow = opts?.castShadow ?? true;
    mesh.receiveShadow = opts?.receiveShadow ?? true;
    if (opts?.name) mesh.name = opts.name;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    return mesh;
  }
}
