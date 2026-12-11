import { describe, expect, it } from 'vitest';
import { fitStructure, planLevels, subtractRects } from './world';
import type { FloorPlan, FurnitureSpec, Rect, StairLink } from './types';

const area = (rs: readonly Rect[]) => rs.reduce((s, r) => s + r.w * r.d, 0);

function overlap(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const d = Math.min(a.z + a.d, b.z + b.d) - Math.max(a.z, b.z);
  return w > 0 && d > 0 ? w * d : 0;
}

describe('subtractRects (laje com vão da escada)', () => {
  const outer: Rect = { x: -5, z: -3, w: 10, d: 6 };

  it('sem buraco devolve o próprio retângulo', () => {
    expect(subtractRects(outer, [])).toEqual([outer]);
    expect(subtractRects(outer, [{ x: 20, z: 20, w: 1, d: 1 }])).toEqual([outer]);
  });

  it('tira o vão do meio e da borda sem sobrar nem faltar área', () => {
    const holes: Rect[] = [
      { x: -1, z: -1, w: 2, d: 2 },
      { x: 3, z: -3.5, w: 4, d: 2 },
    ];
    const pieces = subtractRects(outer, holes);
    const cut = holes.reduce((s, h) => s + overlap(outer, h), 0);
    expect(area(pieces)).toBeCloseTo(area([outer]) - cut, 6);
    for (const p of pieces) {
      for (const h of holes) expect(overlap(p, h)).toBeCloseTo(0, 9);
      expect(p.x).toBeGreaterThanOrEqual(outer.x - 1e-9);
      expect(p.z).toBeGreaterThanOrEqual(outer.z - 1e-9);
      expect(p.x + p.w).toBeLessThanOrEqual(outer.x + outer.w + 1e-9);
      expect(p.z + p.d).toBeLessThanOrEqual(outer.z + outer.d + 1e-9);
    }
    for (let i = 0; i < pieces.length; i++) {
      for (let j = i + 1; j < pieces.length; j++) expect(overlap(pieces[i], pieces[j])).toBeCloseTo(0, 9);
    }
  });
});

describe('fitStructure (escada e casinha seguem plan.stairs)', () => {
  // Núcleo centrado na origem correndo em X: pista A ao sul (z = +0.65), pista B ao norte (z = -0.65).
  const flightA: StairLink = { id: 'a', lower: 0, upper: 1, bottom: [-3.4, 0.65], top: [3.4, 0.65], path: [[-3.4, 0.65], [-3.1, 0.65], [3.1, 0.65], [3.4, 0.65]] };
  const flightB: StairLink = { id: 'b', lower: 1, upper: 2, bottom: [3.4, -0.65], top: [-3.4, -0.65], path: [[3.4, -0.65], [3.1, -0.65], [-3.1, -0.65], [-3.4, -0.65]] };
  const stairs = (variant: number, rot: number, level: number): FurnitureSpec => ({ id: `s${level}`, type: 'stairs', x: 0, z: 0, rot, roomId: 'r', variant, level });

  it('planta coerente com a convenção: nada muda', () => {
    const s0 = stairs(0, Math.PI / 2, 0);
    const s1 = stairs(1, Math.PI / 2, 1);
    expect(fitStructure(s0, [flightA, flightB], 0)).toBe(s0);
    expect(fitStructure(s1, [flightA, flightB], 1)).toBe(s1);
  });

  it('girada ao contrário: volta 180° (a pegada é a mesma)', () => {
    const fit = fitStructure(stairs(0, -Math.PI / 2, 0), [flightA, flightB], 0);
    expect(fit.rot).toBeCloseTo(Math.PI / 2, 9);
    expect(fit.variant).toBe(0);
    const up = fitStructure(stairs(1, -Math.PI / 2, 1), [flightA, flightB], 1);
    expect(up.rot).toBeCloseTo(Math.PI / 2, 9);
    expect(up.variant).toBe(1);
  });

  it('lance na outra pista: espelha (variant + 2)', () => {
    const north: StairLink = { ...flightA, bottom: [-3.4, -0.65], top: [3.4, -0.65], path: flightA.path.map(([x]) => [x, -0.65]) };
    const fit = fitStructure(stairs(0, Math.PI / 2, 0), [north], 0);
    expect(fit.rot).toBeCloseTo(Math.PI / 2, 9);
    expect(fit.variant).toBe(2);
  });

  it('casinha vira a porta (+Z local) para a saída do lance que chega na laje', () => {
    const house: FurnitureSpec = { id: 'h', type: 'stairHouse', x: 0.3, z: -0.1, rot: Math.PI / 2, roomId: 'rooftop', level: 2 };
    const fit = fitStructure(house, [flightA, flightB], 2);
    expect(Math.sin(fit.rot)).toBeCloseTo(-1, 9);
    const kept = fitStructure({ ...house, rot: -Math.PI / 2 }, [flightA, flightB], 2);
    expect(kept.rot).toBeCloseTo(-Math.PI / 2, 9);
  });

  it('sem lances (planta de um andar) ou outro tipo: devolve o próprio spec', () => {
    const s = stairs(0, 0, 0);
    expect(fitStructure(s, [], 0)).toBe(s);
    const sofa: FurnitureSpec = { id: 'x', type: 'sofa', x: 0, z: 0, rot: 0, roomId: 'r' };
    expect(fitStructure(sofa, [flightA], 0)).toBe(sofa);
  });
});

describe('planLevels', () => {
  const base = { rooms: [], walls: [], furniture: [], spots: [] } as unknown as FloorPlan;

  it('planta sem andares = só o térreo', () => {
    expect(planLevels(base)).toEqual([{ index: 0, label: 'Térreo', elevation: 0, kind: 'floor' }]);
  });

  it('ordena por índice', () => {
    const plan = {
      ...base,
      levels: [
        { index: 2, label: 'Laje', elevation: 6.4, kind: 'roof' as const },
        { index: 0, label: 'Térreo', elevation: 0, kind: 'floor' as const },
        { index: 1, label: '1º andar', elevation: 3.2, kind: 'floor' as const },
      ],
    };
    expect(planLevels(plan).map((l) => l.index)).toEqual([0, 1, 2]);
  });
});
