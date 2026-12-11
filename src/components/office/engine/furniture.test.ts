import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { FurnitureContext, TextureKit } from './contracts';
import { buildFurniture } from './furniture';
import { FURNITURE_SIZES, TV_TOP_MAX, isVideoWall, tvMount } from './furniture-sizes';
import { GeoBuilder } from './geo';
import { C } from './palette';
import type { Materials } from './palette';
import type { FurnitureSpec, FurnitureType } from './types';

/** Texturas e materiais falsos (sem canvas): uma textura por (método, argumentos). */
function fakeContext(): { ctx: FurnitureContext; added: THREE.Object3D[]; logo: THREE.Texture } {
  const texCache = new Map<string, THREE.Texture>();
  const tex = new Proxy({} as TextureKit, {
    get: (_t, prop) => (...args: unknown[]) => {
      const key = `${String(prop)}|${JSON.stringify(args)}`;
      let t = texCache.get(key);
      if (!t) texCache.set(key, (t = new THREE.Texture()));
      return t;
    },
  });
  const matCache = new Map<string | symbol, THREE.Material>();
  const mats = new Proxy({} as Materials, {
    get: (_t, prop) => {
      let m = matCache.get(prop);
      if (!m) matCache.set(prop, (m = new THREE.MeshBasicMaterial()));
      return m;
    },
  });
  const added: THREE.Object3D[] = [];
  const ctx: FurnitureContext = {
    b: new GeoBuilder(),
    add: (o) => added.push(o),
    mats,
    tex,
    registerMonitor: () => {},
    registerLamp: () => {},
    companyName: 'Empresa Teste',
  };
  return { ctx, added, logo: tex.logoMark(true) };
}

function spec(id: string, type: FurnitureType, extra: Partial<FurnitureSpec> = {}): FurnitureSpec {
  return { id, type, x: 0, z: 0, rot: 0, roomId: 'r', ...extra };
}

function logoMaterial(added: THREE.Object3D[], from: number, logo: THREE.Texture): THREE.MeshStandardMaterial {
  const found = added
    .slice(from)
    .filter((o): o is THREE.Mesh => o instanceof THREE.Mesh)
    .map((o) => o.material)
    .find((m): m is THREE.MeshStandardMaterial => m instanceof THREE.MeshStandardMaterial && m.map === logo);
  if (!found) throw new Error('logo não encontrado');
  return found;
}

describe('printMaterial', () => {
  it('cada móvel recebe o material de logo que pediu, mesmo com a textura compartilhada', () => {
    const { ctx, added, logo } = fakeContext();
    buildFurniture(spec('studio:podcastTable', 'podcastTable'), ctx);
    const table = logoMaterial(added, 0, logo);

    const rugFrom = added.length;
    buildFurniture(spec('reception:rug-0', 'rug', { label: 'logo', size: { w: 3, d: 2 } }), ctx);
    const rug = logoMaterial(added, rugFrom, logo);

    const podiumFrom = added.length;
    buildFurniture(spec('auditorium:podium', 'podium'), ctx);
    const podium = logoMaterial(added, podiumFrom, logo);

    expect(table.roughness).toBe(0.6);
    expect(rug.roughness).toBe(0.95);
    expect(rug.emissiveIntensity).toBe(1);
    expect(rug.emissive.getHex()).toBe(0x000000);
    expect(podium.roughness).toBe(0.5);
    expect(podium.emissiveMap).toBe(logo);
    expect(podium.emissiveIntensity).toBe(0.25);
  });

  it('mesmas opções continuam compartilhando o material', () => {
    const { ctx, added, logo } = fakeContext();
    buildFurniture(spec('a', 'rug', { label: 'logo', size: { w: 3, d: 2 } }), ctx);
    const first = logoMaterial(added, 0, logo);
    const from = added.length;
    buildFurniture(spec('b', 'rug', { label: 'logo', size: { w: 2, d: 2 } }), ctx);
    expect(logoMaterial(added, from, logo)).toBe(first);
  });
});

/** Caixa de tudo o que o móvel desenhou (sólidos do builder + especiais) no referencial local. */
function builtBounds(type: FurnitureType, extra: Partial<FurnitureSpec> = {}): { box: THREE.Box3; finite: boolean; specials: number } {
  const { ctx, added } = fakeContext();
  buildFurniture(spec(`t:${type}`, type, extra), ctx);
  const box = new THREE.Box3();
  let finite = true;
  const geo = ctx.b.build();
  expect(geo).not.toBeNull();
  const visit = (g: THREE.BufferGeometry, m: THREE.Matrix4 | null) => {
    const pos = g.getAttribute('position');
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      if (m) v.applyMatrix4(m);
      if (!Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.z)) finite = false;
      else box.expandByPoint(v);
    }
  };
  if (geo) visit(geo, null);
  for (const o of added) {
    o.updateMatrix();
    o.traverse((c) => {
      if (c instanceof THREE.Mesh) visit(c.geometry, o.matrix);
    });
  }
  return { box, finite, specials: added.length };
}

describe('móveis dos andares', () => {
  const TOL = 0.05;
  // occupy: fração da largura ocupada (o lance de cima usa só uma pista; a outra é o vão).
  const cases: Array<{ type: FurnitureType; extra?: Partial<FurnitureSpec>; above: number; occupy?: number }> = [
    { type: 'stairs', extra: { variant: 0 }, above: 1.0 },
    { type: 'stairs', extra: { variant: 1 }, above: 1.0, occupy: 0.45 },
    { type: 'stairs', extra: { variant: 2 }, above: 1.0 },
    { type: 'stairs', extra: { variant: 3 }, above: 1.0, occupy: 0.45 },
    { type: 'stairHouse', above: 0.05 },
    { type: 'railing', above: 0.01 },
    { type: 'railing', extra: { size: { w: 3.7, d: 0.08 } }, above: 0.01 },
    { type: 'barCounter', above: 0.5 },
    { type: 'parasol', above: 0.12 },
    { type: 'parasol', extra: { color: '#3A4A5E' }, above: 0.12 },
    { type: 'planter', extra: { variant: 0 }, above: 0.7 },
    { type: 'planter', extra: { variant: 1 }, above: 0.7 },
    { type: 'planter', extra: { variant: 2 }, above: 0.7 },
  ];

  for (const c of cases) {
    it(`${c.type} ${JSON.stringify(c.extra ?? {})}: geometria finita dentro da medida`, () => {
      const size = { ...FURNITURE_SIZES[c.type], ...(c.extra?.size ?? {}) };
      const { box, finite } = builtBounds(c.type, c.extra);
      expect(finite).toBe(true);
      expect(box.isEmpty()).toBe(false);
      expect(box.min.x).toBeGreaterThanOrEqual(-size.w / 2 - TOL);
      expect(box.max.x).toBeLessThanOrEqual(size.w / 2 + TOL);
      expect(box.min.z).toBeGreaterThanOrEqual(-size.d / 2 - TOL);
      expect(box.max.z).toBeLessThanOrEqual(size.d / 2 + TOL);
      expect(box.min.y).toBeGreaterThanOrEqual(-TOL);
      expect(box.max.y).toBeLessThanOrEqual(size.h + c.above);
      // Ocupa a medida (não é um cubo genérico de fallback).
      expect(box.max.x - box.min.x).toBeGreaterThan(size.w * (c.occupy ?? 0.85));
      expect(box.max.z - box.min.z).toBeGreaterThan(size.d * 0.85);
    });
  }

  it('guarda-corpo usa size.w como comprimento', () => {
    const short = builtBounds('railing', { size: { w: 1.2, d: 0.08 } }).box;
    const long = builtBounds('railing', { size: { w: 4.5, d: 0.08 } }).box;
    expect(short.max.x - short.min.x).toBeCloseTo(1.2, 1);
    expect(long.max.x - long.min.x).toBeCloseTo(4.5, 1);
  });

  /** Centro dos degraus (vértices cor de carvalho) da metade de cima do lance. */
  function highEndZ(variant: number): { z: number; x: number } {
    const { ctx } = fakeContext();
    buildFurniture(spec('s', 'stairs', { variant }), ctx);
    const geo = ctx.b.build()!;
    const pos = geo.getAttribute('position');
    const col = geo.getAttribute('color');
    const oak = new THREE.Color(C.oak);
    const om = Math.max(oak.r, oak.g, oak.b);
    const h = FURNITURE_SIZES.stairs.h;
    let sz = 0;
    let sx = 0;
    let n = 0;
    for (let i = 0; i < pos.count; i++) {
      const r = col.getX(i);
      const g = col.getY(i);
      const b = col.getZ(i);
      const m = Math.max(r, g, b);
      if (m <= 0 || Math.abs(g / m - oak.g / om) > 0.06 || Math.abs(b / m - oak.b / om) > 0.06) continue;
      if (pos.getY(i) < h * 0.6) continue;
      sz += pos.getZ(i);
      sx += pos.getX(i);
      n++;
    }
    expect(n).toBeGreaterThan(0);
    return { z: sz / n, x: sx / n };
  }

  it('escada: térreo sobe para +Z na pista -X; andar de cima sobe para -Z na pista +X; variant + 2 espelha', () => {
    const v0 = highEndZ(0);
    const v1 = highEndZ(1);
    const v2 = highEndZ(2);
    const v3 = highEndZ(3);
    expect(v0.z).toBeGreaterThan(1.2);
    expect(v0.x).toBeLessThan(0);
    expect(v1.z).toBeLessThan(-1.2);
    expect(v1.x).toBeGreaterThan(0);
    expect(v2.z).toBeGreaterThan(1.2);
    expect(v2.x).toBeGreaterThan(0);
    expect(v3.z).toBeLessThan(-1.2);
    expect(v3.x).toBeLessThan(0);
  });

  it('escada respeita a altura do andar (size.h) e o último degrau fica rente ao piso de cima', () => {
    const { box } = builtBounds('stairs', { variant: 1, size: { w: 2.6, d: 6.2, h: 3.0 } });
    expect(box.max.y).toBeLessThanOrEqual(3.0 + 1.0);
    const { ctx } = fakeContext();
    buildFurniture(spec('s', 'stairs', { variant: 0 }), ctx);
    const geo = ctx.b.build()!;
    const pos = geo.getAttribute('position');
    // Nenhum sólido cruza o plano do piso de cima dentro da pista do lance, exceto corrimão/vidro.
    let maxTread = 0;
    for (let i = 0; i < pos.count; i++) {
      if (Math.abs(pos.getX(i) + 0.65) < 0.5) maxTread = Math.max(maxTread, Math.min(pos.getY(i), FURNITURE_SIZES.stairs.h + 0.5));
    }
    expect(maxTread).toBeGreaterThan(FURNITURE_SIZES.stairs.h - 0.1);
  });

  it('o vidro dos guarda-corpos é especial com o material de vidro compartilhado', () => {
    for (const type of ['railing', 'stairs', 'stairHouse'] as const) {
      const { ctx, added } = fakeContext();
      buildFurniture(spec('g', type), ctx);
      const glass = added.filter((o) => o instanceof THREE.Mesh && o.material === ctx.mats.glass);
      expect(glass.length).toBeGreaterThan(0);
    }
  });

  it('determinístico: mesmo id e variante geram a mesma geometria', () => {
    for (const type of ['planter', 'barCounter', 'parasol', 'stairs'] as const) {
      const a = fakeContext();
      buildFurniture(spec('x:1', type), a.ctx);
      const b = fakeContext();
      buildFurniture(spec('x:1', type), b.ctx);
      const ga = a.ctx.b.build()!.getAttribute('position').array;
      const gb = b.ctx.b.build()!.getAttribute('position').array;
      expect(ga.length).toBe(gb.length);
      expect(Array.from(ga.slice(0, 300))).toEqual(Array.from(gb.slice(0, 300)));
    }
  });
});

describe('TV de parede', () => {
  /** Tela (plano texturizado) desenhada pela TV e a proporção da textura que ela pediu. */
  function screenOf(extra: Partial<FurnitureSpec>): { w: number; h: number; tvCalls: unknown[][] } {
    const calls: unknown[][] = [];
    const { ctx, added } = fakeContext();
    const tex = ctx.tex;
    ctx.tex = new Proxy(tex, {
      get: (t, prop, r) => {
        const fn = Reflect.get(t, prop, r) as (...args: unknown[]) => THREE.Texture;
        return prop === 'tvScreen' ? (...args: unknown[]) => (calls.push(args), fn(...args)) : fn;
      },
    });
    buildFurniture(spec('meeting:tv', 'tvScreen', extra), ctx);
    const plane = added.find((o): o is THREE.Mesh => o instanceof THREE.Mesh && o.geometry instanceof THREE.PlaneGeometry)!;
    const p = (plane.geometry as THREE.PlaneGeometry).parameters;
    return { w: p.width, h: p.height, tvCalls: calls };
  }

  it('sem size: medida e altura de sempre, tela 16:9 e textura padrão', () => {
    const base = FURNITURE_SIZES.tvScreen;
    const { box } = builtBounds('tvScreen');
    expect(box.max.x - box.min.x).toBeCloseTo(base.w, 2);
    expect(box.min.y).toBeGreaterThan((base.mount ?? 0) - 0.15);
    expect(box.max.y).toBeCloseTo((base.mount ?? 0) + base.h, 2);
    const s = screenOf({});
    expect(s.w / s.h).toBeCloseTo(16 / 9, 2);
    expect(s.tvCalls).toEqual([['Reunião geral']]);
  });

  it('telão (size): ocupa a medida pedida, topo em TV_TOP_MAX, de pé até o piso e textura na proporção da tela', () => {
    const size = { w: 5.65, d: FURNITURE_SIZES.tvScreen.d, h: 1.45 };
    expect(isVideoWall({ type: 'tvScreen', size })).toBe(true);
    expect(isVideoWall({ type: 'tvScreen' })).toBe(false);
    expect(tvMount(size.h)).toBeCloseTo(TV_TOP_MAX - size.h, 6);
    const { box, finite } = builtBounds('tvScreen', { size });
    expect(finite).toBe(true);
    expect(box.max.x - box.min.x).toBeCloseTo(size.w, 2);
    expect(box.max.z - box.min.z).toBeLessThanOrEqual(size.d + 0.05);
    expect(box.max.y).toBeCloseTo(TV_TOP_MAX, 2);
    // Montantes e trilho até o piso: fica de pé com a parede no corte.
    expect(box.min.y).toBeLessThan(0.01);
    const s = screenOf({ size });
    expect(s.w).toBeCloseTo(size.w - 0.04, 6);
    expect(s.h).toBeCloseTo(size.h - 0.04, 6);
    // A textura é pedida na proporção da tela (o desenho não estica).
    expect(s.tvCalls).toHaveLength(1);
    expect(s.tvCalls[0][1] as number).toBeCloseTo(s.w / s.h, 6);
  });
});
