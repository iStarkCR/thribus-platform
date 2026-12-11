/**
 * Monta o mundo inteiro (planta real de 3 andares) em node, com um canvas 2D de mentira só para
 * as texturas procedurais: confere grupos por andar, casca/esconder na troca de andar, laje com
 * vão da escada e a cobertura sem nada em cima do deque.
 */
import * as THREE from 'three';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TextureKit } from './contracts';
import { SIGNAL_MESH, buildFurniture } from './furniture';
import { FURNITURE_SIZES } from './furniture-sizes';
import { buildFloorPlan } from './layout';
import { createMaterials, type Materials } from './palette';
import { buildWorld, type LeveledWorld } from './world';
import { HELIPAD_ROOM } from './types';
import type { FloorPlan, OfficeAgent, OfficeInput, Rect } from './types';

let savedDocument: unknown;

/** Contexto 2D que aceita tudo (desenhos viram no-op). */
function fakeContext2d(): CanvasRenderingContext2D {
  return new Proxy({} as CanvasRenderingContext2D, {
    get: (_t, prop) => {
      if (prop === 'getImageData') return (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h });
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient' || prop === 'createPattern') return () => ({ addColorStop: () => {} });
      if (prop === 'measureText') return () => ({ width: 10 });
      return () => undefined;
    },
    set: () => true,
  });
}

beforeAll(() => {
  savedDocument = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = {
    createElement: () => ({ width: 0, height: 0, style: {}, getContext: () => fakeContext2d() }),
  };
});

afterAll(() => {
  (globalThis as { document?: unknown }).document = savedDocument;
});

function fakeTextures(): TextureKit {
  const cache = new Map<string, THREE.Texture>();
  return new Proxy({} as TextureKit, {
    get: (_t, prop) => (...args: unknown[]) => {
      const key = `${String(prop)}|${JSON.stringify(args)}`;
      let t = cache.get(key);
      if (!t) cache.set(key, (t = new THREE.Texture()));
      return t;
    },
  });
}

function agent(id: string, name: string, sectorId: string | null, extra: Partial<OfficeAgent> = {}): OfficeAgent {
  return { id, name, role: 'Colaborador', sectorId, status: 'online', isSupervisor: false, ...extra };
}

const INPUT: OfficeInput = {
  companyName: 'Empresa Teste',
  ceoName: 'Pessoa CEO',
  sectors: [
    { id: 's-gestao', name: 'Gestão', color: '#C6A45A', sortOrder: 0 },
    { id: 's-tec', name: 'Tecnologia', color: '#4A90D9', sortOrder: 1 },
    { id: 's-mkt', name: 'Conteúdo MKT', color: '#E56B6F', sortOrder: 2 },
  ],
  agents: [
    agent('sup', 'Supervisor Teste', 's-gestao', { isSupervisor: true }),
    agent('t1', 'Pessoa A', 's-tec'),
    agent('t2', 'Pessoa B', 's-tec'),
    agent('m1', 'Pessoa C', 's-mkt'),
  ],
};

function inside(r: Rect, x: number, z: number, inset: number): boolean {
  return x > r.x + inset && x < r.x + r.w - inset && z > r.z + inset && z < r.z + r.d - inset;
}

describe('buildWorld com andares', () => {
  let plan: FloorPlan;
  let mats: Materials;
  let world: LeveledWorld;

  beforeAll(() => {
    plan = buildFloorPlan(INPUT);
    mats = createMaterials();
    world = buildWorld(plan, { quality: 'low', furnish: buildFurniture, mats, tex: fakeTextures() });
  });

  afterAll(() => {
    world.dispose();
    mats.dispose();
  });

  const levelGroup = (i: number) => world.root.getObjectByName(`level-${i}`) as THREE.Group;
  const interior = (i: number) => levelGroup(i).getObjectByName('interior') as THREE.Group;

  it('um grupo por andar; só o térreo à vista no começo', () => {
    expect(plan.levels?.length).toBe(3);
    for (const l of plan.levels ?? []) expect(levelGroup(l.index)).toBeTruthy();
    expect(levelGroup(0).visible).toBe(true);
    expect(levelGroup(1).visible).toBe(false);
    expect(levelGroup(2).visible).toBe(false);
    expect(world.levelLift(0)).toBe(0);
    expect(world.levelLift(1)).toBeNull();
  });

  it('laje do 1º andar tem o vão da escada aberto e a cobertura não põe nada em cima do deque', () => {
    const slab = levelGroup(1).getObjectByName('slab@1') as THREE.Mesh;
    expect(slab).toBeTruthy();
    const well = plan.rooms.find((r) => r.kind === 'stairwell' && r.level === 1)!;
    const pos = slab.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      // Nada da laje (nem rodapé) dentro do vão abaixo do piso; só as faces das bordas.
      if (pos.getY(i) > 0.12) continue;
      expect(inside(well.rect, pos.getX(i), pos.getZ(i), 0.25)).toBe(false);
    }
    const roof = levelGroup(2).getObjectByName('roof@2') as THREE.Mesh;
    expect(roof).toBeTruthy();
    const deck = plan.rooms.find((r) => r.kind === 'rooftop')!;
    const rp = roof.geometry.getAttribute('position');
    for (let i = 0; i < rp.count; i++) {
      // Acima do meio-fio (placas, condensadoras, jardineiras, platibanda) só fora do deque.
      if (rp.getY(i) < 0.16) continue;
      expect(inside(deck.rect, rp.getX(i), rp.getZ(i), 0.3)).toBe(false);
    }
    const sign = levelGroup(2).getObjectByName('roof-sign') as THREE.Mesh | undefined;
    if (sign) expect(inside(deck.rect, sign.position.x, sign.position.z, -0.5)).toBe(false);
  });

  it('heliponto: placas, condensadoras e pintura do nome fora dele; o nome continua pintado no resto da laje', () => {
    const roof = levelGroup(2).getObjectByName('roof@2') as THREE.Mesh;
    const pad = plan.rooms.find((r) => r.id === HELIPAD_ROOM)!;
    const rp = roof.geometry.getAttribute('position');
    for (let i = 0; i < rp.count; i++) {
      if (rp.getY(i) < 0.16) continue;
      expect(inside(pad.rect, rp.getX(i), rp.getZ(i), 0.3)).toBe(false);
    }
    const sign = levelGroup(2).getObjectByName('roof-sign') as THREE.Mesh;
    expect(sign).toBeTruthy();
    const { width, height } = (sign.geometry as THREE.PlaneGeometry).parameters;
    // A pintura (girada para o piso: largura em X, altura em Z) fica inteira a oeste do heliponto.
    expect(sign.position.x + width / 2).toBeLessThan(pad.rect.x);
    expect(height).toBeGreaterThan(1);
  });

  it('heliponto: helicóptero na laje com pintura que projeta sombra; luzes de sinalização acendem à noite', () => {
    const heli = plan.furniture.find((f) => f.type === 'helicopter')!;
    const node = levelGroup(2).getObjectByName(`f:${heli.id}`)!;
    expect(node).toBeTruthy();
    const body = node.getObjectByName('heli-body') as THREE.Mesh;
    expect(body.castShadow).toBe(true);
    const lights: THREE.Mesh[] = [];
    levelGroup(2).traverse((o) => {
      if (o.name === SIGNAL_MESH) lights.push(o as THREE.Mesh);
    });
    expect(lights.length).toBeGreaterThanOrEqual(3);
    const mat = lights[0].material as THREE.MeshBasicMaterial;
    world.setNight(0);
    const day = mat.color.r;
    world.setNight(1);
    expect(mat.color.r).toBeGreaterThan(day);
    world.setNight(0);
    // Rótulo da sala fora do helicóptero (borda sul do heliponto).
    const label = world.roomLabels.find((l) => l.roomId === HELIPAD_ROOM)!;
    expect(label.text).toBe('Heliponto');
    expect(label.z).toBeGreaterThan(heli.z + FURNITURE_SIZES.helicopter.d / 2);
  });

  it('subir de andar: os de cima descem animados, os de baixo viram casca quando o de cima pousa', () => {
    world.setActiveLevel(1);
    expect(world.updateRoof(0.1)).toBe(true);
    expect(world.levelAnimating).toBe(true);
    expect(levelGroup(1).visible).toBe(true);
    expect(world.levelLift(1)!).toBeGreaterThan(0);
    // Enquanto o 1º andar desce, o térreo ainda mostra o interior.
    expect(interior(0).visible).toBe(true);
    world.updateRoof(10);
    expect(world.levelAnimating).toBe(false);
    expect(world.levelLift(1)).toBe(0);
    expect(levelGroup(1).position.y).toBeCloseTo(plan.levels![1].elevation, 6);
    expect(interior(0).visible).toBe(false);
    expect(interior(1).visible).toBe(true);
    expect(levelGroup(2).visible).toBe(false);
    // Casca: paredes do térreo inteiras (sem corte) e móveis mesclados à vista pela janela.
    world.updateWalls('cutaway', [Math.SQRT1_2, Math.SQRT1_2], 0.016);
    const extS = levelGroup(0).getObjectByName('walls-extS') as THREE.Mesh;
    const extSLow = levelGroup(0).getObjectByName('walls-extS-low') as THREE.Mesh;
    const intX = levelGroup(0).getObjectByName('walls-intX') as THREE.Mesh;
    expect(extS.visible).toBe(true);
    expect(extSLow.visible).toBe(false);
    expect(intX.visible).toBe(true);
    expect((levelGroup(0).getObjectByName('furniture') as THREE.Mesh).visible).toBe(true);
    // O andar em vista corta a fachada da frente.
    const extS1 = levelGroup(1).getObjectByName('walls-extS@1') as THREE.Mesh;
    const extS1Low = levelGroup(1).getObjectByName('walls-extS-low@1') as THREE.Mesh;
    expect(extS1.visible).toBe(false);
    expect(extS1Low.visible).toBe(true);
  });

  it('a laje em vista deixa o prédio inteiro; voltar ao térreo recolhe os de cima', () => {
    world.setRoof(true);
    world.updateRoof(10);
    expect(levelGroup(2).visible).toBe(true);
    expect(interior(1).visible).toBe(false);
    expect(interior(2).visible).toBe(true);
    world.setRoof(false);
    world.updateRoof(10);
    expect(levelGroup(2).visible).toBe(false);
    expect(levelGroup(1).visible).toBe(true);
    expect(interior(1).visible).toBe(true);
    world.setActiveLevel(0);
    world.updateRoof(0.2);
    // Descendo: o 1º andar sobe e some; o térreo já volta inteiro.
    expect(interior(0).visible).toBe(true);
    expect(world.levelLift(1)!).toBeGreaterThan(0);
    world.updateRoof(10);
    expect(levelGroup(1).visible).toBe(false);
    expect(world.levelLift(1)).toBeNull();
  });

  it('na casca só somem os especiais de dentro; jardim, móveis mesclados e escada ficam', () => {
    world.setActiveLevel(2);
    world.updateRoof(10);
    const shell = levelGroup(0).getObjectByName('shell') as THREE.Group;
    expect(shell.visible).toBe(true);
    expect(interior(0).visible).toBe(false);
    const merged = shell.getObjectByName('furniture') as THREE.Mesh;
    expect(merged.geometry.getAttribute('position').count).toBeGreaterThan(0);
    // Telas dos monitores (especiais de dentro) ficam no interior, que some.
    let screens = 0;
    interior(0).traverse((o) => {
      if (o.name.startsWith('monitor:')) screens++;
    });
    expect(screens).toBeGreaterThan(0);
    world.setActiveLevel(0);
    world.updateRoof(10);
    expect(interior(0).visible).toBe(true);
  });

  it('modo editável: itens por andar e pick só no andar em vista', () => {
    const editable = buildWorld(plan, { quality: 'low', furnish: buildFurniture, mats, tex: fakeTextures(), editable: true });
    try {
      const deckItem = plan.furniture.find((f) => f.level === 2 && f.type === 'barCounter')!;
      expect(editable.items?.has(deckItem.id)).toBe(true);
      const items2 = (editable.root.getObjectByName('level-2') as THREE.Group).getObjectByName('furniture-items') as THREE.Group;
      expect(items2.getObjectByName(`f:${deckItem.id}`)).toBeTruthy();
      // Raio de cima para baixo sobre o balcão do bar: com o térreo em vista não pega nada da laje.
      const ray = new THREE.Raycaster(new THREE.Vector3(deckItem.x, 30, deckItem.z), new THREE.Vector3(0, -1, 0));
      editable.root.updateMatrixWorld(true);
      expect(editable.items!.pick(ray)).not.toBe(deckItem.id);
      editable.setActiveLevel(2);
      editable.updateRoof(10);
      editable.root.updateMatrixWorld(true);
      expect(editable.items!.pick(ray)).toBe(deckItem.id);
    } finally {
      editable.dispose();
    }
  });
});

describe('telão da reunião geral', () => {
  it('fica à vista na vista padrão em corte (não some junto com a parede, como o quadro branco)', () => {
    const plan = buildFloorPlan(INPUT);
    const mats = createMaterials();
    const world = buildWorld(plan, { quality: 'low', furnish: buildFurniture, mats, tex: fakeTextures() });
    try {
      const tv = plan.furniture.find((f) => f.roomId === 'meeting' && f.type === 'tvScreen')!;
      const board = plan.furniture.find((f) => f.roomId === 'meeting' && f.type === 'whiteboard')!;
      const tvNode = world.root.getObjectByName(`f:${tv.id}`)!;
      const boardNode = world.root.getObjectByName(`f:${board.id}`)!;
      expect(tvNode).toBeDefined();
      expect(boardNode).toBeDefined();
      const shown = (o: THREE.Object3D): boolean => {
        for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
        return true;
      };
      const underWallItems = (o: THREE.Object3D): boolean => {
        for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p.name.startsWith('wall-items-')) return true;
        return false;
      };
      expect(underWallItems(tvNode)).toBe(false);
      expect(underWallItems(boardNode)).toBe(true);
      // Câmera padrão (diagonal sudeste): todas as paredes internas no corte.
      for (let i = 0; i < 10; i++) world.updateWalls('cutaway', [Math.SQRT1_2, Math.SQRT1_2], 1);
      expect(shown(tvNode)).toBe(true);
      expect(shown(boardNode)).toBe(false);
      // Telão de frente para a câmera padrão (+X) e com a cabeceira do CEO na frente.
      expect(Math.sin(tv.rot)).toBeCloseTo(1, 6);
    } finally {
      world.dispose();
      mats.dispose();
    }
  });
});
