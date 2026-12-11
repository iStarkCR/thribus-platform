import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { FurnitureContext, TextureKit } from './contracts';
import { SIGNAL_MESH, buildFurniture, setSignalNight } from './furniture';
import { EXEC_SETUP_VARIANT, FURNITURE_SIZES, TV_TOP_MAX, blockingFootprint, isVideoWall, tvMount } from './furniture-sizes';
import { GeoBuilder } from './geo';
import { C } from './palette';
import type { Materials } from './palette';
import type { FurnitureSpec, FurnitureType } from './types';
import { CEO_ID } from './types';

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
  // occupyD: idem na profundidade (a biruta sai do mastro, na origem, para um lado só).
  const cases: Array<{ type: FurnitureType; extra?: Partial<FurnitureSpec>; above: number; occupy?: number; occupyD?: number }> = [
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
    // Heliponto: o helicóptero não ocupa a largura inteira (é o diâmetro do rotor, com as pás paradas).
    { type: 'helicopter', above: 0.01, occupy: 0.8 },
    { type: 'helipadMarking', extra: { size: { w: 13, d: 13, h: 0.08 } }, above: 0.01 },
    { type: 'windsock', above: 0.01, occupy: 0.5, occupyD: 0.45 },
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
      expect(box.max.z - box.min.z).toBeGreaterThan(size.d * (c.occupyD ?? 0.85));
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

describe('suítes executivas', () => {
  /** Telas registradas pelo móvel (agentId de cada uma). */
  function monitorsOf(extra: Partial<FurnitureSpec>): string[] {
    const { ctx } = fakeContext();
    const owners: string[] = [];
    ctx.registerMonitor = (agentId) => owners.push(agentId);
    buildFurniture(spec('s:ceoDesk', 'ceoDesk', extra), ctx);
    return owners;
  }

  it('mesa com a variante da Diretoria ganha o ultrawide (duas metades) do próprio dono; as outras seguem iguais', () => {
    expect(monitorsOf({ agentId: CEO_ID })).toEqual([CEO_ID, CEO_ID]);
    expect(monitorsOf({ agentId: 'sup', variant: EXEC_SETUP_VARIANT })).toEqual(['sup', 'sup']);
    expect(monitorsOf({ agentId: 'sup' })).toEqual(['sup']);
    expect(monitorsOf({ agentId: 'sup', variant: 4 })).toEqual(['sup']);
    // Sem dono: tela estática, nada registrado.
    expect(monitorsOf({ variant: EXEC_SETUP_VARIANT })).toEqual([]);
  });

  it('cadeira executiva usa a cor do spec no couro; sem cor, a variante de sempre', () => {
    const leatherOf = (extra: Partial<FurnitureSpec>): Set<string> => {
      const { ctx } = fakeContext();
      buildFurniture(spec('c', 'execChair', extra), ctx);
      const col = ctx.b.build()!.getAttribute('color');
      const out = new Set<string>();
      const c = new THREE.Color();
      for (let i = 0; i < col.count; i++) out.add(c.setRGB(col.getX(i), col.getY(i), col.getZ(i)).getHexString());
      return out;
    };
    const has = (set: Set<string>, hex: string): boolean => set.has(new THREE.Color(hex).getHexString());
    expect(has(leatherOf({ color: '#6B3D22' }), '#6B3D22')).toBe(true);
    expect(has(leatherOf({ color: '#232523' }), '#232523')).toBe(true);
    expect(has(leatherOf({ variant: 0 }), '#34372F')).toBe(true);
    expect(has(leatherOf({ variant: 1 }), C.walnut)).toBe(true);
  });
});

describe('heliponto', () => {
  it('helicóptero: pintura preta brilhante com sombra, vidros fumê, luzes de sinalização e Δ ouro na deriva', () => {
    const { ctx, added } = fakeContext();
    buildFurniture(spec('helipad:helicopter-0', 'helicopter'), ctx);
    const mesh = (name: string) => added.find((o): o is THREE.Mesh => o instanceof THREE.Mesh && o.name === name)!;
    const body = mesh('heli-body');
    expect(body.material).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect((body.material as THREE.MeshPhysicalMaterial).clearcoat).toBe(1);
    expect(body.castShadow).toBe(true);
    expect(mesh('heli-glass').material).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(mesh(SIGNAL_MESH)).toBeDefined();
    // Ouro (filete e Δ) na pintura; o Δ fica nas duas faces da deriva, acima do fenestron.
    const pos = body.geometry.getAttribute('position');
    const col = body.geometry.getAttribute('color');
    const gold = new THREE.Color(C.gold);
    let finGold = 0;
    for (let i = 0; i < pos.count; i++) {
      const isGold = Math.abs(col.getX(i) - gold.r) < 1e-3 && Math.abs(col.getY(i) - gold.g) < 1e-3 && Math.abs(col.getZ(i) - gold.b) < 1e-3;
      if (isGold && pos.getZ(i) < -5.6 && pos.getY(i) > 2.9) finGold++;
    }
    expect(finGold).toBeGreaterThan(0);
    // Sem texto nem texturas: nada de matrícula ou marca de terceiros.
    for (const o of added) expect(((o as THREE.Mesh).material as THREE.MeshStandardMaterial).map ?? null).toBeNull();
  });

  it('pegada bloqueia só o corpo: fuselagem, esquis e cauda, não o disco do rotor', () => {
    expect(blockingFootprint('helicopter')).toEqual({ w: 2.6, d: 12.8 });
    expect(blockingFootprint('windsock')).toEqual({ w: 0.3, d: 0.3 });
    expect(blockingFootprint('helipadMarking')).toBeUndefined();
    const { box } = builtBounds('helicopter');
    // Esquis e fuselagem dentro da pegada na largura; o rotor passa dela.
    const { ctx, added } = fakeContext();
    buildFurniture(spec('h', 'helicopter'), ctx);
    const bodyBox = new THREE.Box3().setFromObject(added.find((o) => o.name === 'heli-body')!);
    expect(bodyBox.max.x).toBeLessThanOrEqual(1.3 + 1e-6);
    expect(bodyBox.max.z - bodyBox.min.z).toBeLessThanOrEqual(12.8 + 0.01);
    expect(box.max.x).toBeGreaterThan(5);
    expect(box.max.y).toBeGreaterThan(3.5);
  });

  it('luzes de sinalização: fracas de dia, acesas à noite (material compartilhado)', () => {
    const { ctx, added } = fakeContext();
    buildFurniture(spec('p', 'helipadMarking', { size: { w: 13, d: 13, h: 0.08 } }), ctx);
    const lights = added.find((o): o is THREE.Mesh => o instanceof THREE.Mesh && o.name === SIGNAL_MESH)!;
    const mat = lights.material as THREE.MeshBasicMaterial;
    setSignalNight(ctx.mats, 0);
    const day = mat.color.r;
    setSignalNight(ctx.mats, 1);
    expect(mat.color.r).toBeCloseTo(1, 6);
    expect(day).toBeLessThan(0.6);
    // Uma malha só para todas as luzes do perímetro (verdes e brancas nos cantos).
    expect(added.filter((o) => o.name === SIGNAL_MESH)).toHaveLength(1);
    const colors = new Set<string>();
    const col = lights.geometry.getAttribute('color');
    const c = new THREE.Color();
    for (let i = 0; i < col.count; i++) colors.add(c.setRGB(col.getX(i), col.getY(i), col.getZ(i)).getHexString());
    expect(colors.size).toBe(2);
  });

  it('determinístico', () => {
    for (const type of ['helicopter', 'helipadMarking', 'windsock'] as const) {
      const a = fakeContext();
      buildFurniture(spec('x:1', type), a.ctx);
      const b = fakeContext();
      buildFurniture(spec('x:1', type), b.ctx);
      expect(Array.from(a.ctx.b.build()!.getAttribute('position').array)).toEqual(Array.from(b.ctx.b.build()!.getAttribute('position').array));
    }
  });
});
