import { describe, expect, it } from 'vitest';
import { buildFloorPlan } from './layout';
import { NavGrid } from './nav';
import { HELIPAD_ROOM } from './types';
import type { FloorPlan, FurnitureSpec, Opening, Rect, RoomKind, RoomSpec, Vec2, WallSpec } from './types';

function wall(id: string, a: Vec2, b: Vec2, exterior: boolean, openings: Opening[] = []): WallSpec {
  const horizontal = a[1] === b[1];
  return {
    id,
    a,
    b,
    exterior,
    normal: horizontal ? [0, 1] : [1, 0],
    thickness: exterior ? 0.18 : 0.12,
    height: exterior ? 3.0 : 2.8,
    openings,
  };
}

function makePlan(bounds: Rect, site: Rect, walls: WallSpec[], furniture: FurnitureSpec[] = []): FloorPlan {
  return {
    bounds,
    site,
    rooms: [],
    walls,
    furniture,
    spots: [],
    entrance: [site.x, site.z],
    deskByAgent: {},
    roomBySector: {},
    companyName: 'Teste',
  };
}

function desk(id: string, x: number, z: number, rot: number): FurnitureSpec {
  return { id, type: 'desk', x, z, rot, roomId: 'r', footprint: { w: 1.2, d: 0.65 } };
}

const DOOR_CENTER: Vec2 = [5, 3];

/** Duas salas (x 0..5 e 5..10, z 0..6) separadas por parede interna em x = 5 com porta de 1 m (z 2.5..3.5). */
function twoRooms(withDoor: boolean): FloorPlan {
  const window = (t0: number, t1: number): Opening => ({ t0, t1, kind: 'window', sill: 0.8, top: 2.2 });
  return makePlan(
    { x: 0, z: 0, w: 10, d: 6 },
    { x: -1, z: -1, w: 12, d: 8 },
    [
      wall('north', [0, 0], [10, 0], true, [window(1, 3)]),
      wall('south', [0, 6], [10, 6], true, [window(6.5, 8.5)]),
      wall('west', [0, 0], [0, 6], true),
      wall('east', [10, 0], [10, 6], true),
      wall('mid', [5, 0], [5, 6], false, withDoor ? [{ t0: 2.5, t1: 3.5, kind: 'door' }] : []),
    ],
    // Mesa girada 90° entre a origem dos testes e a porta: comprida em Z (z 1.4..2.6).
    [desk('desk', 2.5, 2, Math.PI / 2)],
  );
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Amostra densamente (cell/8) cada segmento; devolve o primeiro ponto bloqueado encontrado. */
function firstBlockedPoint(nav: NavGrid, start: Vec2, path: Vec2[]): Vec2 | null {
  const step = nav.info.cell / 8;
  let [px, pz] = start;
  for (const [qx, qz] of path) {
    const len = Math.hypot(qx - px, qz - pz);
    const n = Math.max(1, Math.ceil(len / step));
    for (let i = 0; i <= n; i++) {
      const x = px + ((qx - px) * i) / n;
      const z = pz + ((qz - pz) * i) / n;
      if (!nav.isWalkable(x, z)) return [x, z];
    }
    px = qx;
    pz = qz;
  }
  return null;
}

function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

describe('NavGrid.fromPlan', () => {
  const nav = NavGrid.fromPlan(twoRooms(true));

  it('cobre o site com a grade', () => {
    expect(nav.info).toEqual({ cell: 0.25, originX: -1, originZ: -1, cols: 48, rows: 32 });
    const ascii = nav.toAscii().split('\n');
    expect(ascii).toHaveLength(32);
    expect(ascii.every((l) => l.length === 48 && /^[#.]+$/.test(l))).toBe(true);
  });

  it('bloqueia paredes (inclusive janelas) e libera o vão da porta', () => {
    expect(nav.isWalkable(5, 1)).toBe(false);
    expect(nav.isWalkable(2, 0)).toBe(false); // janela na parede norte
    expect(nav.isWalkable(7.5, 6)).toBe(false); // janela na parede sul
    expect(nav.isWalkable(2, 0.6)).toBe(true);
    expect(nav.isWalkable(5, 3)).toBe(true);
    // Folga do batente: borda do vão continua bloqueada.
    expect(nav.isWalkable(5, 2.4)).toBe(false);
    expect(NavGrid.fromPlan(twoRooms(false)).isWalkable(5, 3)).toBe(false);
  });

  it('fora do prédio é andável; fora do site não', () => {
    expect(nav.isWalkable(-0.6, 3)).toBe(true);
    expect(nav.isWalkable(-3, 0)).toBe(false);
    expect(nav.isWalkable(20, 20)).toBe(false);
    expect(nav.isWalkable(Number.NaN, 0)).toBe(false);
  });

  it('bloqueia a pegada do móvel respeitando a rotação', () => {
    expect(nav.isWalkable(2.5, 2)).toBe(false);
    expect(nav.isWalkable(2.5, 2.6)).toBe(false); // comprida em Z depois de girar 90°
    expect(nav.isWalkable(3.1, 2)).toBe(true); // sem girar estaria bloqueado (meia largura 0.7)
    const unrotated = NavGrid.fromPlan(makePlan(twoRooms(true).bounds, twoRooms(true).site, [], [desk('d', 2.5, 2, 0)]));
    expect(unrotated.isWalkable(3.1, 2)).toBe(false);
    expect(unrotated.isWalkable(2.5, 2.6)).toBe(true);
  });
});

describe('NavGrid.findPath', () => {
  const nav = NavGrid.fromPlan(twoRooms(true));
  const from: Vec2 = [1.2, 2.0];
  const to: Vec2 = [8, 1.5];

  it('vai de uma sala à outra passando pelo vão da porta', () => {
    const path = nav.findPath(from, to);
    expect(path).not.toBeNull();
    const pts = path as Vec2[];
    expect(pts.some((p) => dist(p, DOOR_CENTER) < 0.6)).toBe(true);
    // Toda travessia de x = 5 acontece dentro do vão (z 2.5..3.5).
    let prev = from;
    for (const p of pts) {
      if ((prev[0] - 5) * (p[0] - 5) < 0) {
        const k = (5 - prev[0]) / (p[0] - prev[0]);
        const z = prev[1] + (p[1] - prev[1]) * k;
        expect(z).toBeGreaterThan(2.5);
        expect(z).toBeLessThan(3.5);
      }
      prev = p;
    }
  });

  it('exclui a origem e termina exatamente no destino', () => {
    const pts = nav.findPath(from, to) as Vec2[];
    expect(pts[pts.length - 1]).toEqual(to);
    expect(pts[0]).not.toEqual(from);
  });

  it('sem a porta não há caminho', () => {
    const closed = NavGrid.fromPlan(twoRooms(false));
    expect(closed.findPath(from, to)).toBeNull();
  });

  it('nenhum ponto ou segmento do caminho atravessa célula bloqueada', () => {
    expect(firstBlockedPoint(nav, from, nav.findPath(from, to) as Vec2[])).toBeNull();
    const rng = mulberry32(7);
    let found = 0;
    for (let i = 0; i < 80; i++) {
      const a: Vec2 = [rng() * 12 - 1, rng() * 8 - 1];
      const b: Vec2 = [rng() * 12 - 1, rng() * 8 - 1];
      const path = nav.findPath(a, b);
      if (!path) continue;
      found++;
      // Origem bloqueada é trocada pelo ponto andável mais próximo (1o ponto do caminho).
      const start = nav.isWalkable(a[0], a[1]) ? a : path[0];
      expect(firstBlockedPoint(nav, start, path)).toBeNull();
      for (const p of path) expect(nav.isWalkable(p[0], p[1])).toBe(true);
    }
    expect(found).toBeGreaterThan(40);
  });

  it('suaviza um corredor reto para poucos pontos', () => {
    const corridor = NavGrid.fromPlan(
      makePlan({ x: 0, z: 0, w: 20, d: 2.4 }, { x: 0, z: 0, w: 20, d: 2.4 }, [
        wall('n', [0, 0], [20, 0], true),
        wall('s', [0, 2.4], [20, 2.4], true),
        wall('w', [0, 0], [0, 2.4], true),
        wall('e', [20, 0], [20, 2.4], true),
      ]),
    );
    const end: Vec2 = [19, 1.5];
    const path = corridor.findPath([1, 0.9], end) as Vec2[];
    expect(path).not.toBeNull();
    expect(path.length).toBeLessThanOrEqual(3);
    expect(path[path.length - 1]).toEqual(end);
  });

  it('origem == destino devolve [to]', () => {
    const p: Vec2 = [3.3, 4.4];
    expect(nav.findPath(p, p)).toEqual([p]);
    expect(nav.findPath([3.3, 4.4], [3.35, 4.45])).toEqual([[3.35, 4.45]]);
  });

  it('destino bloqueado vira o ponto andável mais próximo; origem bloqueada entra como 1o ponto', () => {
    const blockedTo: Vec2 = [5, 1]; // dentro da parede
    const path = nav.findPath([2, 4.5], blockedTo) as Vec2[];
    const end = path[path.length - 1];
    expect(nav.isWalkable(end[0], end[1])).toBe(true);
    expect(dist(end, blockedTo)).toBeLessThan(0.5);

    const blockedFrom: Vec2 = [2.5, 2]; // dentro da mesa
    const back = nav.findPath(blockedFrom, [2, 4.5]) as Vec2[];
    expect(nav.isWalkable(back[0][0], back[0][1])).toBe(true);
    expect(dist(back[0], blockedFrom)).toBeLessThan(1);
  });

  it('resultado do cache é igual ao da primeira busca e respeita os pontos exatos', () => {
    const a = nav.findPath(from, to);
    const b = nav.findPath(from, to);
    expect(b).toEqual(a);
    const near: Vec2 = [to[0] + 0.01, to[1] + 0.01];
    const c = nav.findPath(from, near) as Vec2[];
    expect(c[c.length - 1]).toEqual(near);
  });
});

describe('NavGrid.lineClear', () => {
  const nav = NavGrid.fromPlan(twoRooms(true));

  it('livre dentro da sala e pelo vão da porta; bloqueada por parede, móvel ou ponta bloqueada', () => {
    expect(nav.lineClear([1, 4.5], [4, 4.5])).toBe(true);
    expect(nav.lineClear([3, 3], [7, 3])).toBe(true);
    expect(nav.lineClear([3, 1], [7, 1])).toBe(false); // parede x = 5 fora do vão
    expect(nav.lineClear([1.2, 2], [4, 2])).toBe(false); // mesa em (2.5, 2)
    expect(nav.lineClear([5, 1], [5, 1.5])).toBe(false); // origem dentro da parede
    expect(nav.lineClear([2, 4.5], [5, 1])).toBe(false); // destino dentro da parede
    expect(nav.lineClear([2, 4.5], [2, 4.5])).toBe(true);
  });

  it('nunca diz "livre" para um segmento que passa por célula bloqueada', () => {
    const rng = mulberry32(31);
    let clear = 0;
    let blocked = 0;
    for (let i = 0; i < 400; i++) {
      const a: Vec2 = [rng() * 12 - 1, rng() * 8 - 1];
      const b: Vec2 = [a[0] + (rng() - 0.5) * 6, a[1] + (rng() - 0.5) * 6];
      if (nav.lineClear(a, b)) {
        clear++;
        expect(firstBlockedPoint(nav, a, [b])).toBeNull();
      } else blocked++;
    }
    expect(clear).toBeGreaterThan(50);
    expect(blocked).toBeGreaterThan(50);
  });

  it('cada trecho do findPath tem visada livre', () => {
    const from: Vec2 = [1.2, 2.0];
    const path = nav.findPath(from, [8, 1.5]) as Vec2[];
    let prev = from;
    for (const p of path) {
      expect(nav.lineClear(prev, p)).toBe(true);
      prev = p;
    }
  });
});

describe('NavGrid.nearestWalkable', () => {
  const nav = NavGrid.fromPlan(twoRooms(true));

  it('devolve o próprio ponto quando já é andável', () => {
    const p: Vec2 = [2, 4.5];
    expect(nav.nearestWalkable(p)).toBe(p);
  });

  it('ponto dentro da parede vai para uma célula andável próxima', () => {
    const p: Vec2 = [5, 1];
    const q = nav.nearestWalkable(p);
    expect(nav.isWalkable(q[0], q[1])).toBe(true);
    expect(dist(p, q)).toBeLessThan(0.5);
    // Centro de célula.
    const { cell, originX, originZ } = nav.info;
    expect(((q[0] - originX) / cell - 0.5) % 1).toBeCloseTo(0, 6);
    expect(((q[1] - originZ) / cell - 0.5) % 1).toBeCloseTo(0, 6);
  });

  it('ponto fora do site volta para dentro', () => {
    const q = nav.nearestWalkable([-2, 3]);
    expect(nav.isWalkable(q[0], q[1])).toBe(true);
  });
});

/**
 * Térreo = twoRooms(true). 1º andar: sala oeste (com o vão da escada dentro dela) e sala leste,
 * parede do meio com porta em outro lugar (z 0.5..1.5) e uma mesa só do andar de cima.
 */
function twoLevels(): FloorPlan {
  const base = twoRooms(true);
  const room = (id: string, kind: RoomKind, rect: Rect): RoomSpec => ({ id, kind, label: id, rect, floor: 'wood', accent: '#6B8F5E', level: 1 });
  return {
    ...base,
    rooms: [room('west-1', 'lounge', { x: 0, z: 0, w: 5, d: 6 }), room('well-1', 'stairwell', { x: 1, z: 1, w: 2, d: 1.5 }), room('east-1', 'sector', { x: 5, z: 0, w: 5, d: 6 })],
    walls: [...base.walls, { ...wall('mid-1', [5, 0], [5, 6], false, [{ t0: 0.5, t1: 1.5, kind: 'door' }]), level: 1 }],
    furniture: [...base.furniture, { ...desk('desk-1', 7.5, 4.5, 0), roomId: 'east-1', level: 1 }],
    levels: [
      { index: 0, label: 'Térreo', elevation: 0, kind: 'floor' },
      { index: 1, label: '1º andar', elevation: 3.2, kind: 'floor' },
    ],
  };
}

describe('NavGrid por andar', () => {
  const plan = twoLevels();
  const [nav0, nav1] = NavGrid.forLevels(plan);

  it('térreo igual ao de antes: paredes, salas e móveis de cima não entram', () => {
    expect(NavGrid.forLevels(plan)).toHaveLength(2);
    expect(nav0.toAscii()).toBe(NavGrid.fromPlan(twoRooms(true)).toAscii());
    expect(NavGrid.fromPlan(plan, 0.25, 0).toAscii()).toBe(nav0.toAscii());
    expect(nav0.isWalkable(7.5, 4.5)).toBe(true); // mesa só do 1º andar
    expect(nav0.isWalkable(5, 3)).toBe(true); // porta do térreo
    expect(nav0.isWalkable(5, 1)).toBe(false); // porta só do 1º andar
  });

  it('andar de cima: grade sobre bounds, andável só nas salas do andar e fora do vão', () => {
    expect(nav1.info).toEqual({ cell: 0.25, originX: 0, originZ: 0, cols: 40, rows: 24 });
    // Paredes e móveis do térreo não existem lá em cima.
    expect(nav1.isWalkable(2.5, 2.75)).toBe(true);
    expect(nav0.isWalkable(2.5, 2.6)).toBe(false);
    expect(nav1.isWalkable(0.4, 3)).toBe(true);
    // Vão da escada (sala 'stairwell' dentro de outra sala) e móveis/paredes do andar bloqueiam.
    for (const [x, z] of [
      [1.2, 1.2],
      [2, 1.75],
      [2.8, 2.4],
    ] as Vec2[]) {
      expect(nav1.isWalkable(x, z), `${x},${z}`).toBe(false);
    }
    expect(nav1.isWalkable(7.5, 4.5)).toBe(false);
    expect(nav1.isWalkable(5, 3)).toBe(false);
    expect(nav1.isWalkable(5, 1)).toBe(true);
    // Fora das salas do andar (fora do prédio) não há piso.
    expect(nav1.isWalkable(-0.5, 3)).toBe(false);
    expect(nav1.isWalkable(10.5, 3)).toBe(false);
  });

  it('caminhos no andar de cima passam pela porta dele e nunca pelo vão', () => {
    const from: Vec2 = [8.5, 2.5];
    expect(nav1.isWalkable(from[0], from[1])).toBe(true);
    const path = nav1.findPath(from, [0.5, 2]) as Vec2[];
    expect(path).not.toBeNull();
    let prev: Vec2 = from;
    for (const p of path) {
      if ((prev[0] - 5) * (p[0] - 5) < 0) {
        const z = prev[1] + ((p[1] - prev[1]) * (5 - prev[0])) / (p[0] - prev[0]);
        expect(z).toBeGreaterThan(0.5);
        expect(z).toBeLessThan(1.5);
      }
      prev = p;
    }
    expect(firstBlockedPoint(nav1, from, path)).toBeNull();
    const rng = mulberry32(5);
    let found = 0;
    for (let i = 0; i < 60; i++) {
      const a: Vec2 = [rng() * 10, rng() * 6];
      const b: Vec2 = [rng() * 10, rng() * 6];
      const p = nav1.findPath(a, b);
      if (!p) continue;
      found++;
      const start = nav1.isWalkable(a[0], a[1]) ? a : p[0];
      expect(firstBlockedPoint(nav1, start, p)).toBeNull();
      for (const q of p) expect(q[0] >= 1 && q[0] <= 3 && q[1] >= 1 && q[1] <= 2.5, `${q} no vão`).toBe(false);
    }
    expect(found).toBeGreaterThan(40);
    const q = nav1.nearestWalkable([2, 1.75]);
    expect(nav1.isWalkable(q[0], q[1])).toBe(true);
  });

  it('planta sem andares: uma grade só (térreo)', () => {
    expect(NavGrid.forLevels(twoRooms(true))).toHaveLength(1);
  });
});

/** Prédio 50×30 num terreno 60×40: corredor central, 10 salas por faixa com porta, mesas e árvores. */
function bigOffice(): FloorPlan {
  const walls: WallSpec[] = [];
  const furniture: FurnitureSpec[] = [];
  const x0 = 5;
  const x1 = 55;
  const z0 = 5;
  const z1 = 35;
  const cN = 18.8;
  const cS = 21.2;
  const roomDoors: Opening[] = [];
  const windows: Opening[] = [];
  for (let k = 0; k < 10; k++) {
    roomDoors.push({ t0: k * 5 + 2, t1: k * 5 + 3, kind: 'door' });
    windows.push({ t0: k * 5 + 1, t1: k * 5 + 4, kind: 'window', sill: 0.8, top: 2.2 });
  }
  walls.push(wall('n', [x0, z0], [x1, z0], true, windows));
  walls.push(wall('s', [x0, z1], [x1, z1], true, [{ t0: 2, t1: 3.2, kind: 'door' }, ...windows.slice(1)]));
  walls.push(wall('w', [x0, z0], [x0, z1], true));
  walls.push(wall('e', [x1, z0], [x1, z1], true, [{ t0: 14.5, t1: 15.5, kind: 'door' }]));
  walls.push(wall('cn', [x0, cN], [x1, cN], false, roomDoors));
  walls.push(wall('cs', [x0, cS], [x1, cS], false, roomDoors));
  for (let k = 1; k < 10; k++) {
    const x = x0 + k * 5;
    walls.push(wall(`dn${k}`, [x, z0], [x, cN], false));
    walls.push(wall(`ds${k}`, [x, cS], [x, z1], false));
  }
  for (let k = 0; k < 10; k++) {
    const cx = x0 + k * 5 + 2.5;
    for (const [zA, zB] of [
      [z0 + 4, z0 + 8],
      [cS + 4, cS + 8],
    ]) {
      furniture.push(desk(`d${k}a${zA}`, cx - 1, zA, 0));
      furniture.push(desk(`d${k}b${zA}`, cx + 1, zA, 0));
      furniture.push(desk(`d${k}c${zB}`, cx, zB, Math.PI / 2));
    }
  }
  const rng = mulberry32(99);
  for (let i = 0; i < 30; i++) {
    const outsideZ = rng() < 0.5 ? rng() * 4 + 0.5 : 35.5 + rng() * 4;
    furniture.push({ id: `tree${i}`, type: 'tree', x: rng() * 60, z: outsideZ, rot: 0, roomId: 'garden', footprint: { w: 0.6, d: 0.6 } });
  }
  return makePlan({ x: x0, z: z0, w: x1 - x0, d: z1 - z0 }, { x: 0, z: 0, w: 60, d: 40 }, walls, furniture);
}

describe('NavGrid desempenho', () => {
  it('200 buscas aleatórias numa grade 60×40 m em < 1.5 s', () => {
    const nav = NavGrid.fromPlan(bigOffice());
    expect(nav.info.cols).toBe(240);
    expect(nav.info.rows).toBe(160);
    const rng = mulberry32(2024);
    const pairs: [Vec2, Vec2][] = [];
    for (let i = 0; i < 200; i++) pairs.push([[rng() * 60, rng() * 40], [rng() * 60, rng() * 40]]);

    const t0 = performance.now();
    let found = 0;
    for (const [a, b] of pairs) if (nav.findPath(a, b)) found++;
    const elapsed = performance.now() - t0;

    expect(found).toBeGreaterThan(180);
    expect(elapsed).toBeLessThan(1500);
  });
});

describe('NavGrid.lostWith (decoração: móvel que fecha passagem)', () => {
  it('aponta os alvos que deixam de ser alcançáveis com o móvel a mais; o resto e a grade ficam iguais', () => {
    const nav = NavGrid.fromPlan(twoRooms(true));
    const from: Vec2 = [1, 1];
    const east: Vec2 = [8, 3];
    const west: Vec2 = [1, 5];
    // Armário na frente da porta (lado oeste): a sala leste some do alcance; a oeste continua.
    const plug: FurnitureSpec = { id: 'plug', type: 'bookshelf', x: 4.4, z: 3, rot: Math.PI / 2, roomId: 'r', footprint: { w: 1.6, d: 0.4 } };
    expect(nav.lostWith(plug, from, [east, west])).toEqual([0]);
    // Longe da porta: nada se perde.
    const far: FurnitureSpec = { ...plug, x: 1.2, z: 4 };
    expect(nav.lostWith(far, from, [east, west])).toEqual([]);
    // Alvo já inalcançável sem o móvel não conta; a grade original segue sem o móvel.
    const closed = NavGrid.fromPlan(twoRooms(false));
    expect(closed.lostWith(plug, from, [east])).toEqual([]);
    expect(nav.isWalkable(4.4, 3)).toBe(true);
    expect(nav.findPath(from, east)).not.toBeNull();
  });
});

describe('NavGrid na planta real', () => {
  function composition(n: number, per: number, ceo: boolean) {
    const sectors = Array.from({ length: n }, (_, i) => ({ id: `s${i}`, name: `Setor ${i}`, color: '#6B8F5E', sortOrder: i }));
    const agents = sectors.flatMap((s, i) =>
      Array.from({ length: per }, (_, k) => ({ id: `a${i}-${k}`, name: `P${i}${k}`, role: 'Colaborador', sectorId: s.id, status: 'online' as const, isSupervisor: i === 0 && k === 0 })),
    );
    return buildFloorPlan({ companyName: 'Empresa Exemplo', sectors, agents, ceoName: ceo ? 'Diretora' : undefined });
  }

  it('andares de cima: toda célula andável se alcança a partir do patamar (sem bolsões)', () => {
    for (const [n, per, ceo] of [[1, 3, true], [6, 3, true], [12, 4, true], [4, 3, false], [0, 0, true]] as const) {
      const plan = composition(n, per, ceo);
      const navs = NavGrid.forLevels(plan);
      for (let lv = 1; lv < navs.length; lv++) {
        const nav = navs[lv];
        const link = (plan.stairs ?? []).find((l) => l.lower === lv || l.upper === lv)!;
        const land = nav.nearestWalkable(link.lower === lv ? link.bottom : link.top);
        const { cell, originX, originZ, cols, rows } = nav.info;
        const at = (c: number, r: number) => nav.isWalkable(originX + (c + 0.5) * cell, originZ + (r + 0.5) * cell);
        let total = 0;
        for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (at(c, r)) total++;
        const seen = new Uint8Array(cols * rows);
        const start = [Math.floor((land[0] - originX) / cell), Math.floor((land[1] - originZ) / cell)];
        const queue = [start];
        seen[start[1] * cols + start[0]] = 1;
        let count = 0;
        while (queue.length) {
          const [c, r] = queue.pop()!;
          count++;
          for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nc = c + dc;
            const nr = r + dr;
            if (nc < 0 || nr < 0 || nc >= cols || nr >= rows || seen[nr * cols + nc] || !at(nc, nr)) continue;
            seen[nr * cols + nc] = 1;
            queue.push([nc, nr]);
          }
        }
        expect(count, `${n}x${per}${ceo ? '+CEO' : ''} andar ${lv}`).toBe(total);
        // Laje: o heliponto (passando pelo portão do deque) faz parte do mesmo bloco, dos dois lados do helicóptero.
        if (lv === 2) {
          const pad = plan.rooms.find((r) => r.id === HELIPAD_ROOM)!;
          const heli = plan.furniture.find((f) => f.type === 'helicopter')!;
          for (const [x, z] of [
            [pad.rect.x + 0.6, pad.rect.z + pad.rect.d / 2],
            [heli.x + 3, heli.z],
            [heli.x - 3, heli.z],
            [heli.x, pad.rect.z + pad.rect.d - 0.6],
          ] as const) {
            const c = Math.floor((x - originX) / cell);
            const r = Math.floor((z - originZ) / cell);
            expect(at(c, r) && seen[r * cols + c] === 1, `${n}x${per} heliponto em (${x.toFixed(1)}, ${z.toFixed(1)})`).toBe(true);
          }
          expect(nav.isWalkable(heli.x, heli.z)).toBe(false);
        }
      }
    }
  });
});
