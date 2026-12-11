import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { FurnitureContext, TextureKit } from './contracts';
import { buildFurniture } from './furniture';
import { GeoBuilder } from './geo';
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
