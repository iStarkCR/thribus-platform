import { describe, expect, it } from 'vitest';
import {
  DECOR_CATALOG,
  applyDecor,
  attachedIds,
  checkPlacement,
  decorLock,
  emptyDecor,
  furnitureLabel,
  isDecorEmpty,
  levelOf,
  makeAddedSpec,
  roomAt,
  roomInfos,
  sanitizeDecor,
  snapXZ,
  spotsForFurniture,
  toPlacement,
  unreachableSpots,
} from './decor';
import { FURNITURE_SIZES, blockingFootprint } from './furniture-sizes';
import { T_EXT, buildFloorPlan } from './layout';
import { NavGrid } from './nav';
import { CEO_ID, HELIPAD_ROOM } from './types';
import type {
  DecorOverrides,
  DecorPlacement,
  FloorPlan,
  FurnitureSpec,
  FurnitureType,
  LevelInfo,
  OfficeAgent,
  OfficeInput,
  RoomSpec,
  Spot,
  StairLink,
  Vec2,
  WallSpec,
} from './types';

// ─── Empresa fictícia ────────────────────────────────────────────────────────

function agent(id: string, name: string, sectorId: string | null, extra: Partial<OfficeAgent> = {}): OfficeAgent {
  return { id, name, role: 'Colaborador', sectorId, status: 'online', isSupervisor: false, ...extra };
}

function input(): OfficeInput {
  return {
    companyName: 'Empresa Exemplo',
    ceoName: 'Diretora Teste',
    sectors: [
      { id: 'sec-prod', name: 'Produto', color: '#4A90D9', sortOrder: 0 },
      { id: 'sec-vendas', name: 'Vendas', color: '#E07A5F', sortOrder: 1 },
      { id: 'sec-ops', name: 'Operações', color: '#81B29A', sortOrder: 2 },
    ],
    agents: [
      agent('ag-sup', 'Orion', 'sec-ops', { isSupervisor: true }),
      agent('ag-o1', 'Lyra', 'sec-ops'),
      agent('ag-o2', 'Vega', 'sec-ops'),
      agent('ag-p1', 'Atlas', 'sec-prod'),
      agent('ag-p2', 'Hydra', 'sec-prod'),
      agent('ag-p3', 'Pyxis', 'sec-prod'),
      agent('ag-p4', 'Draco', 'sec-prod'),
      // Número ímpar: sobra uma mesa sem dono na ilha.
      agent('ag-p5', 'Lynx', 'sec-prod'),
      agent('ag-v1', 'Carina', 'sec-vendas'),
    ],
  };
}

const BASE = buildFloorPlan(input());

/** Composição parecida com a de produção (supervisor sem colegas na Gestão, CEO presente). */
function prodLikeInput(): OfficeInput {
  const team = (sectorId: string, names: string[]): OfficeAgent[] => names.map((n, i) => agent(`${sectorId}-${i}`, n, sectorId));
  return {
    companyName: 'Empresa Exemplo',
    ceoName: 'Diretora Teste',
    sectors: [
      { id: 'g', name: 'Gestão', color: '#6B8F5E', sortOrder: 0 },
      { id: 't', name: 'Tecnologia · Operações', color: '#6366f1', sortOrder: 1 },
      { id: 'r', name: 'Receita · Crescimento', color: '#10b981', sortOrder: 2 },
      { id: 's', name: 'Suporte', color: '#8b5cf6', sortOrder: 2 },
      { id: 'c', name: 'Cliente · Atendimento', color: '#14b8a6', sortOrder: 3 },
      { id: 'j', name: 'Governança', color: '#64748b', sortOrder: 4 },
      { id: 'm', name: 'Marketing · Conteúdo', color: '#e56b6f', sortOrder: 5 },
    ],
    agents: [
      agent('sup', 'Orion', 'g', { isSupervisor: true }),
      ...team('t', ['Ara', 'Crux', 'Lepus', 'Mensa', 'Norma', 'Pavo']),
      ...team('r', ['Tucana', 'Volans', 'Lyra', 'Vega']),
      ...team('c', ['Atlas', 'Hydra', 'Pyxis', 'Draco']),
      ...team('s', ['Lynx']),
      ...team('j', ['Carina']),
      ...team('m', ['Indus', 'Musca']),
    ],
  };
}

/** A mesma empresa depois de crescer: dois setores novos de 4 pessoas alargam o prédio. */
function grownInput(): OfficeInput {
  const base = input();
  return {
    ...base,
    sectors: [...base.sectors, { id: 'sec-mkt', name: 'Marketing', color: '#F2CC8F', sortOrder: 3 }, { id: 'sec-fin', name: 'Financeiro', color: '#3D405B', sortOrder: 4 }],
    agents: [
      ...base.agents,
      ...['Ara', 'Crux', 'Lepus', 'Mensa'].map((n, i) => agent(`ag-m${i}`, n, 'sec-mkt')),
      ...['Norma', 'Pavo', 'Tucana', 'Volans'].map((n, i) => agent(`ag-f${i}`, n, 'sec-fin')),
    ],
  };
}

// ─── Auxiliares ──────────────────────────────────────────────────────────────

function furn(plan: FloorPlan, id: string): FurnitureSpec {
  const f = plan.furniture.find((x) => x.id === id);
  if (!f) throw new Error(`móvel ${id} não existe`);
  return f;
}

function room(plan: FloorPlan, id: string): RoomSpec {
  const r = plan.rooms.find((x) => x.id === id);
  if (!r) throw new Error(`sala ${id} não existe`);
  return r;
}

function linked(plan: FloorPlan, furnitureId: string): Spot[] {
  return plan.spots.filter((s) => s.furnitureId === furnitureId);
}

/** Mundo → referencial do móvel (inversa da rotação Y do three). */
function local(f: FurnitureSpec, x: number, z: number): Vec2 {
  const dx = x - f.x;
  const dz = z - f.z;
  return [Math.cos(f.rot) * dx - Math.sin(f.rot) * dz, Math.sin(f.rot) * dx + Math.cos(f.rot) * dz];
}

function angleDiff(a: number, b: number): number {
  const d = (((a - b) % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2);
  return d - Math.PI;
}

function expectRigid(before: FurnitureSpec, after: FurnitureSpec, sb: { x: number; z: number; rot: number }, sa: { x: number; z: number; rot: number }): void {
  const lb = local(before, sb.x, sb.z);
  const la = local(after, sa.x, sa.z);
  expect(la[0]).toBeCloseTo(lb[0], 3);
  expect(la[1]).toBeCloseTo(lb[1], 3);
  expect(angleDiff(sa.rot - after.rot, sb.rot - before.rot)).toBeCloseTo(0, 6);
}

function placement(plan: FloorPlan, type: FurnitureType, roomId: string, x: number, z: number, rot: number): DecorPlacement {
  const rect = roomId === 'site' ? plan.site : room(plan, roomId).rect;
  return { type, roomId, dx: x - rect.x, dz: z - rect.z, rot };
}

function insideFootprint(f: FurnitureSpec, x: number, z: number): boolean {
  if (!f.footprint) return false;
  const [lx, lz] = local(f, x, z);
  return Math.abs(lx) < f.footprint.w / 2 && Math.abs(lz) < f.footprint.d / 2;
}

/** Só o que está no andar (paredes, móveis, spots). */
function ground<T extends { level?: number }>(list: readonly T[], level = 0): T[] {
  return list.filter((x) => levelOf(x) === level);
}

function decor(part: Partial<DecorOverrides>): DecorOverrides {
  return { ...emptyDecor(), ...part };
}

function ignoreOf(plan: FloorPlan, id: string): Set<string> {
  return new Set([id, ...attachedIds(plan, id)]);
}

/** Ponto no trecho cheio de uma parede (fora de vãos de porta/aberto). */
function inWall(walls: readonly WallSpec[], x: number, z: number): boolean {
  return walls.some((w) => {
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    const ux = (w.b[0] - w.a[0]) / len;
    const uz = (w.b[1] - w.a[1]) / len;
    const t = (x - w.a[0]) * ux + (z - w.a[1]) * uz;
    const n = Math.abs((z - w.a[1]) * ux - (x - w.a[0]) * uz);
    if (t < 0 || t > len || n >= w.thickness / 2) return false;
    return !w.openings.some((o) => (o.kind === 'door' || o.kind === 'open') && t >= Math.min(o.t0, o.t1) && t <= Math.max(o.t0, o.t1));
  });
}

/** Pose de mundo com o roomId que o controller daria (sala do centro, no andar do móvel). */
function posedAt(plan: FloorPlan, f: FurnitureSpec, x: number, z: number, rot: number): FurnitureSpec {
  const r = roomAt(plan, x, z, levelOf(f));
  return { ...f, x, z, rot, roomId: r && r !== 'site' ? r.id : r === 'site' ? 'site' : f.roomId };
}

function spec(type: FurnitureType, x: number, z: number, rot = 0, id = 'ghost:teste'): FurnitureSpec {
  return makeAddedSpec(BASE, type, id, x, z, rot);
}

/** Ponto relativo ao canto noroeste da sala (a mobília da sala é gerada relativa a ele). */
function inRoom(plan: FloorPlan, roomId: string, dx: number, dz: number): Vec2 {
  const r = room(plan, roomId).rect;
  return [r.x + dx, r.z + dz];
}

const lounge = room(BASE, 'lounge');
const loungeCenter: Vec2 = [lounge.rect.x + lounge.rect.w / 2, lounge.rect.z + lounge.rect.d / 2];

// ─── Ligações geradas pela planta ────────────────────────────────────────────

describe('ligações da planta (layout.ts)', () => {
  it('spots apontam para o móvel dono; só papo em pé e janela ficam soltos', () => {
    const ids = new Set(BASE.furniture.map((f) => f.id));
    for (const s of BASE.spots) {
      if (s.kind === 'standTalk' || s.kind === 'window') expect(s.furnitureId, s.id).toBeUndefined();
      else {
        expect(s.furnitureId, s.id).toBeDefined();
        expect(ids.has(s.furnitureId!), s.id).toBe(true);
      }
    }
    // Assento de mesa aponta para a MESA, não para a cadeira.
    for (const s of BASE.spots.filter((sp) => sp.kind === 'desk' || sp.kind === 'ceoDesk' || sp.kind === 'cooDesk')) {
      expect(['desk', 'ceoDesk']).toContain(furn(BASE, s.furnitureId!).type);
    }
    expect(linked(BASE, 'lounge:sofa-0')).toHaveLength(3);
  });

  it('cadeiras de mesa e de visita do COO presas à mesa; mesa de centro solta', () => {
    for (const f of BASE.furniture) {
      if (f.type === 'deskChair' || f.type === 'execChair') {
        expect(f.attachedTo, f.id).toBeDefined();
        // Mesa de trabalho, mesa de reunião (geral ou privativa das suítes) ou console da sala de servidores.
        expect(['desk', 'ceoDesk', 'meetingTable', 'consoleDesk']).toContain(furn(BASE, f.attachedTo!).type);
      }
      if (f.type === 'coffeeTable' || f.type === 'meetingTable') expect(f.attachedTo, f.id).toBeUndefined();
      // Visitas do COO, reunião privativa da Diretoria e lugares do podcast.
      if (f.type === 'meetingChair') expect(Boolean(f.attachedTo), f.id).toBe(f.roomId === 'coo' || f.roomId === 'ceo' || f.roomId === 'studio');
      if (f.type === 'microwave') expect(furn(BASE, f.attachedTo!).type).toBe('kitchenCounter');
      if (f.type === 'auditoriumSeat') expect(f.attachedTo, f.id).toBeUndefined();
    }
  });
});

// ─── applyDecor ──────────────────────────────────────────────────────────────

describe('applyDecor', () => {
  it('sem overrides devolve a própria planta', () => {
    expect(applyDecor(BASE, null)).toBe(BASE);
    expect(applyDecor(BASE, emptyDecor())).toBe(BASE);
    expect(applyDecor(BASE, decor({ rooms: { ceo: { paint: null } } }))).toBe(BASE);
  });

  it('reaplicar a posição atual de todo móvel não muda a planta', () => {
    const ov = emptyDecor();
    for (const f of BASE.furniture) {
      if (!decorLock(BASE, f).movable) continue;
      const pl = toPlacement(BASE, f);
      if (pl) ov.moved[f.id] = pl;
    }
    expect(Object.keys(ov.moved).length).toBeGreaterThan(50);
    expect(JSON.stringify(applyDecor(BASE, ov))).toBe(JSON.stringify(BASE));
  });

  it('mover um sofá leva os 3 assentos junto (rígido, inclusive approach)', () => {
    const before = furn(BASE, 'lounge:sofa-0');
    const rot = before.rot + Math.PI / 2;
    const ov = decor({ moved: { [before.id]: placement(BASE, 'sofa', 'lounge', loungeCenter[0], loungeCenter[1], rot) } });
    const plan = applyDecor(BASE, ov);
    const after = furn(plan, before.id);
    expect(after.x).toBeCloseTo(loungeCenter[0], 4);
    expect(after.z).toBeCloseTo(loungeCenter[1], 4);
    expect(angleDiff(after.rot, rot)).toBeCloseTo(0, 9);
    const seatsBefore = linked(BASE, before.id);
    expect(seatsBefore).toHaveLength(3);
    for (const sb of seatsBefore) {
      const sa = plan.spots.find((s) => s.id === sb.id)!;
      expectRigid(before, after, sb, sa);
      const ab = local(before, sb.approach![0], sb.approach![1]);
      const aa = local(after, sa.approach![0], sa.approach![1]);
      expect(aa[0]).toBeCloseTo(ab[0], 3);
      expect(aa[1]).toBeCloseTo(ab[1], 3);
      expect(sa.roomId).toBe('lounge');
    }
    expect(unreachableSpots(plan)).toEqual([]);
  });

  it('mover a mesa de um colaborador leva cadeira e spots; deskByAgent continua valendo', () => {
    const deskSpot = BASE.spots.find((s) => s.id === BASE.deskByAgent['ag-p1'])!;
    const desk = furn(BASE, deskSpot.furnitureId!);
    expect(desk.agentId).toBe('ag-p1');
    const chair = BASE.furniture.find((f) => f.attachedTo === desk.id)!;
    expect(chair.type).toBe('deskChair');
    const spotsBefore = linked(BASE, desk.id);
    expect(spotsBefore.map((s) => s.kind).sort()).toEqual(['desk', 'visitor']);

    const rot = desk.rot + Math.PI / 2;
    const plan = applyDecor(BASE, decor({ moved: { [desk.id]: placement(BASE, 'desk', desk.roomId, desk.x + 0.5, desk.z, rot) } }));
    const deskAfter = furn(plan, desk.id);
    expect(deskAfter.x).toBeCloseTo(desk.x + 0.5, 4);
    expect(deskAfter.agentId).toBe('ag-p1');
    expectRigid(desk, deskAfter, chair, furn(plan, chair.id));
    for (const sb of spotsBefore) {
      const sa = plan.spots.find((s) => s.id === sb.id)!;
      expectRigid(desk, deskAfter, sb, sa);
      expect(sa.approach).toBeDefined();
    }
    expect(plan.deskByAgent).toEqual(BASE.deskByAgent);
    const resolved = plan.spots.find((s) => s.id === plan.deskByAgent['ag-p1'])!;
    expect(resolved.agentId).toBe('ag-p1');
    expect(resolved.x).not.toBeCloseTo(deskSpot.x, 2);
  });

  it('remover um sofá remove os assentos dele', () => {
    const plan = applyDecor(BASE, decor({ removed: [{ id: 'lounge:sofa-0', type: 'sofa' }] }));
    expect(plan.furniture.some((f) => f.id === 'lounge:sofa-0')).toBe(false);
    expect(plan.furniture).toHaveLength(BASE.furniture.length - 1);
    expect(linked(plan, 'lounge:sofa-0')).toHaveLength(0);
    expect(plan.spots).toHaveLength(BASE.spots.length - 3);
  });

  it('remover mesa livre leva a cadeira presa junto', () => {
    const desk = BASE.furniture.find((f) => f.type === 'desk' && !f.agentId)!;
    expect(desk).toBeDefined();
    const chairs = BASE.furniture.filter((f) => f.attachedTo === desk.id);
    expect(chairs).toHaveLength(1);
    const plan = applyDecor(BASE, decor({ removed: [{ id: desk.id, type: 'desk' }] }));
    expect(plan.furniture.some((f) => f.id === desk.id || f.id === chairs[0].id)).toBe(false);
  });

  it('mesa com dono, itens de parede, banheiro e cadeira presa não saem', () => {
    const owned = furn(BASE, BASE.spots.find((s) => s.id === BASE.deskByAgent['ag-v1'])!.furnitureId!);
    const ceoDesk = BASE.furniture.find((f) => f.type === 'ceoDesk' && f.agentId === CEO_ID)!;
    const chair = BASE.furniture.find((f) => f.attachedTo === owned.id)!;
    const keep = [
      owned,
      ceoDesk,
      chair,
      ...BASE.furniture.filter((f) => FURNITURE_SIZES[f.type].wall),
      ...BASE.furniture.filter((f) => f.type === 'toiletStall' || f.type === 'sinkCounter'),
    ];
    const plan = applyDecor(BASE, decor({ removed: keep.map((f) => ({ id: f.id, type: f.type })) }));
    expect(JSON.stringify(plan)).toBe(JSON.stringify(BASE));
  });

  it('overrides obsoletos são ignorados', () => {
    const sofa = furn(BASE, 'lounge:sofa-0');
    const ov = decor({
      moved: {
        'lounge:sofa-99': placement(BASE, 'sofa', 'lounge', loungeCenter[0], loungeCenter[1], 0),
        [sofa.id]: placement(BASE, 'armchair', 'lounge', loungeCenter[0], loungeCenter[1], 0),
        'lounge:sofa-1': { type: 'sofa', roomId: 'sector-nao-existe', dx: 1, dz: 1, rot: 0 },
      },
      removed: [
        { id: sofa.id, type: 'armchair' },
        { id: 'sector-nao-existe:desk-0', type: 'desk' },
      ],
      added: [
        { id: 'user:fantasma', type: 'sofa', roomId: 'sala-fantasma', dx: 1, dz: 1, rot: 0 },
        { id: 'user:tipo-ruim', type: 'naoExiste' as FurnitureType, roomId: 'lounge', dx: 1, dz: 1, rot: 0 },
        { id: 'sem-prefixo', type: 'plantSmall', roomId: 'lounge', dx: 1, dz: 1, rot: 0 },
      ],
      rooms: { 'sala-fantasma': { floor: 'tile' } },
    });
    expect(JSON.stringify(applyDecor(BASE, ov))).toBe(JSON.stringify(BASE));
  });

  it('não muta a planta de entrada', () => {
    const snapshot = JSON.stringify(BASE);
    const desk = furn(BASE, BASE.spots.find((s) => s.id === BASE.deskByAgent['ag-sup'])!.furnitureId!);
    const ov = decor({
      moved: {
        'lounge:sofa-0': placement(BASE, 'sofa', 'lounge', loungeCenter[0], loungeCenter[1], 0),
        [desk.id]: placement(BASE, 'ceoDesk', 'coo', desk.x + 0.25, desk.z, desk.rot + Math.PI),
      },
      removed: [{ id: 'lounge:sofa-1', type: 'sofa' }],
      added: [{ id: 'user:planta', type: 'plantLarge', roomId: 'lounge', dx: 2, dz: 6, rot: 0 }],
      rooms: { lounge: { paint: '#112233', floor: 'tile' } },
    });
    const plan = applyDecor(BASE, ov);
    expect(JSON.stringify(BASE)).toBe(snapshot);
    expect(JSON.stringify(plan)).not.toBe(snapshot);
    // Visitas do COO acompanham a mesa do supervisor.
    for (const id of BASE.furniture.filter((f) => f.attachedTo === desk.id).map((f) => f.id)) {
      expectRigid(desk, furn(plan, desk.id), furn(BASE, id), furn(plan, id));
    }
  });

  it('pintura e piso por sala; null volta ao padrão gerado', () => {
    const plan = applyDecor(BASE, decor({ rooms: { lounge: { paint: '#112233', floor: 'tile' }, ceo: { paint: null, floor: 'marble' } } }));
    expect(room(plan, 'lounge').paint).toBe('#112233');
    expect(room(plan, 'lounge').floor).toBe('tile');
    expect(room(plan, 'ceo').paint).toBe(room(BASE, 'ceo').paint);
    expect(room(plan, 'ceo').floor).toBe('marble');
    expect(room(BASE, 'lounge').paint).toBeUndefined();
    const infos = roomInfos(plan);
    expect(infos.some((r) => r.kind === 'corridor')).toBe(false);
    expect(infos.find((r) => r.id === 'lounge')).toEqual({ id: 'lounge', label: 'Lounge & Café', kind: 'lounge', paint: '#112233', floor: 'tile', outdoor: false });
    expect(infos.find((r) => r.id === 'terrace')?.outdoor).toBe(true);
    expect(roomInfos(BASE).find((r) => r.id === 'meeting')?.paint).toBeNull();
  });

  it('sofá adicionado ganha 3 assentos com approach livre e alcançável', () => {
    const id = 'user:teste-sofa';
    const plan = applyDecor(BASE, decor({ added: [{ id, ...placement(BASE, 'sofa', 'lounge', loungeCenter[0], loungeCenter[1], 0) }] }));
    const f = furn(plan, id);
    expect(f.roomId).toBe('lounge');
    expect(f.footprint).toEqual(blockingFootprint('sofa'));
    expect(f.variant).toEqual(expect.any(Number));
    const seats = linked(plan, id);
    expect(seats).toHaveLength(3);
    const blocking = plan.furniture.filter((x) => x.footprint);
    for (const s of seats) {
      expect(s.kind).toBe('sofa');
      expect(s.pose).toBe('sit');
      expect(s.seatY).toBe(FURNITURE_SIZES.sofa.seat);
      expect(s.group).toBe(id);
      expect(s.roomId).toBe('lounge');
      const [ax, az] = s.approach!;
      for (const b of blocking) expect(insideFootprint(b, ax, az), `${s.id} em ${b.id}`).toBe(false);
      expect(Math.hypot(ax - s.x, az - s.z)).toBeLessThan(1.6);
    }
    expect(new Set(seats.map((s) => s.id)).size).toBe(3);
    const bad = unreachableSpots(plan);
    for (const s of seats) expect(bad).not.toContain(s.id);
  });

  it('cor e variante salvas valem no item adicionado', () => {
    const plan = applyDecor(BASE, decor({ added: [{ id: 'user:pufe', type: 'beanbag', roomId: 'lounge', dx: 4.5, dz: 8, rot: 0, color: '#ABCDEF', variant: 5 }] }));
    const f = furn(plan, 'user:pufe');
    expect(f.color).toBe('#ABCDEF');
    expect(f.variant).toBe(5);
    expect(linked(plan, f.id).map((s) => s.kind)).toEqual(['beanbag']);
  });
});

// ─── sanitizeDecor ───────────────────────────────────────────────────────────

describe('sanitizeDecor', () => {
  it('rejeita o que não dá para aproveitar', () => {
    for (const raw of [null, undefined, 'x', 42, [], { v: 2 }, { v: '1' }]) expect(sanitizeDecor(raw)).toBeNull();
    expect(sanitizeDecor({})).toEqual(emptyDecor());
    expect(sanitizeDecor({ v: 1, moved: [], removed: {}, added: 'x', rooms: 3 })).toEqual(emptyDecor());
  });

  it('descarta entradas inválidas e mantém as válidas', () => {
    const ok = { type: 'sofa', roomId: 'lounge', dx: 1, dz: 2, rot: 0 };
    const out = sanitizeDecor({
      v: 1,
      moved: {
        'lounge:sofa-0': ok,
        'lounge:sofa-1': { ...ok, dx: 'x' },
        'lounge:sofa-2': { ...ok, type: 'naoExiste' },
        'lounge:sofa-3': { ...ok, dz: Number.NaN },
        'lounge:sofa-4': { ...ok, rot: Number.POSITIVE_INFINITY },
        'lounge:sofa-5': { ...ok, roomId: '' },
        'lounge:sofa-6': { ...ok, type: 'toString' },
        semdoispontos: ok,
        'user:abc': ok,
      },
      removed: [{ id: 'lounge:sofa-0', type: 'sofa' }, { id: 5, type: 'sofa' }, { id: 'x:y-0', type: 'bogus' }, 'lixo', { id: 'lounge:sofa-0', type: 'sofa' }],
      added: [
        { id: 'user:a1', type: 'plantLarge', roomId: 'lounge', dx: 1, dz: 1, rot: 0, color: '#ABCDEF', variant: 3.7 },
        { id: 'semprefixo', type: 'plantLarge', roomId: 'lounge', dx: 1, dz: 1, rot: 0 },
        { id: 'user:', type: 'plantLarge', roomId: 'lounge', dx: 1, dz: 1, rot: 0 },
        { id: 'user:a2', type: 'plantSmall', roomId: 'site', dx: 1, dz: 1, rot: 0, color: 'red', variant: -1 },
        { id: 'user:a1', type: 'plantSmall', roomId: 'lounge', dx: 1, dz: 1, rot: 0 },
        { id: 'user:a3', type: 'plantSmall', roomId: 'lounge', dx: 1, rot: 0 },
      ],
      rooms: { lounge: { paint: '#112233', floor: 'tile' }, ceo: { paint: null }, meeting: { paint: 'blue', floor: 'lava' }, reception: 'x', bathroom: { floor: 'marble', extra: 1 } },
    });
    expect(out).toEqual({
      v: 1,
      moved: { 'lounge:sofa-0': ok },
      removed: [{ id: 'lounge:sofa-0', type: 'sofa' }],
      added: [
        { id: 'user:a1', type: 'plantLarge', roomId: 'lounge', dx: 1, dz: 1, rot: 0, color: '#ABCDEF', variant: 3 },
        { id: 'user:a2', type: 'plantSmall', roomId: 'site', dx: 1, dz: 1, rot: 0 },
      ],
      rooms: { lounge: { paint: '#112233', floor: 'tile' }, ceo: { paint: null }, bathroom: { floor: 'marble' } },
    });
  });

  it('JSON gigante é cortado nos tetos, ficando com as primeiras entradas válidas', () => {
    const ok = { type: 'plantSmall', roomId: 'lounge', dx: 1, dz: 1, rot: 0 };
    const moved: Record<string, unknown> = { 'lixo:a-0': { ...ok, dx: 'x' } };
    for (let i = 0; i < 2500; i++) moved[`lounge:plantSmall-${i}`] = ok;
    const rooms: Record<string, unknown> = { lixo: { floor: 'lava' } };
    for (let i = 0; i < 250; i++) rooms[`sala-${i}`] = { floor: 'tile' };
    const out = sanitizeDecor({
      v: 1,
      moved,
      removed: [{ id: 'lixo', type: 'bogus' }, ...Array.from({ length: 2500 }, (_, i) => ({ id: `lounge:sofa-${i}`, type: 'sofa' }))],
      added: ['lixo', ...Array.from({ length: 600 }, (_, i) => ({ id: `user:p${i}`, ...ok }))],
      rooms,
    })!;
    const movedIds = Object.keys(out.moved);
    expect(movedIds).toHaveLength(2000);
    expect(movedIds[0]).toBe('lounge:plantSmall-0');
    expect(movedIds[1999]).toBe('lounge:plantSmall-1999');
    expect(out.removed).toHaveLength(2000);
    expect(out.removed[1999].id).toBe('lounge:sofa-1999');
    expect(out.added).toHaveLength(500);
    expect(out.added[499].id).toBe('user:p499');
    const roomIds = Object.keys(out.rooms);
    expect(roomIds).toHaveLength(200);
    expect(roomIds[0]).toBe('sala-0');
    expect(roomIds[199]).toBe('sala-199');
  });

  it('__proto__ no JSON não contamina objetos', () => {
    const out = sanitizeDecor(
      JSON.parse('{"v":1,"moved":{"__proto__":{"type":"sofa","roomId":"lounge","dx":1,"dz":1,"rot":0}},"rooms":{"__proto__":{"floor":"tile"}}}'),
    )!;
    expect(Object.keys(out.moved)).toEqual([]);
    expect(Object.keys(out.rooms)).toEqual([]);
    expect(Object.getPrototypeOf(out.rooms)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).floor).toBeUndefined();
  });

  it('ida e volta em JSON (sanitize + apply) é estável', () => {
    const sofa = furn(BASE, 'lounge:sofa-0');
    const ov = decor({
      moved: { [sofa.id]: placement(BASE, 'sofa', 'lounge', loungeCenter[0], loungeCenter[1], 0) },
      removed: [{ id: 'lounge:sofa-1', type: 'sofa' }],
      added: [{ id: 'user:cafe', type: 'coffeeMachine', roomId: 'lounge', dx: 4.5, dz: 6, rot: Math.PI, variant: 2 }],
      rooms: { lounge: { floor: 'tile' }, ceo: { paint: '#3F5A36' } },
    });
    const back = sanitizeDecor(JSON.parse(JSON.stringify(ov)));
    expect(back).toEqual(ov);
    const a = applyDecor(BASE, ov);
    const b = applyDecor(BASE, back);
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    // Reextrair a posição da planta aplicada devolve o mesmo override.
    const re = toPlacement(a, furn(a, sofa.id))!;
    expect(re.roomId).toBe('lounge');
    expect(re.dx).toBeCloseTo(ov.moved[sofa.id].dx, 4);
    expect(re.dz).toBeCloseTo(ov.moved[sofa.id].dz, 4);
    expect(JSON.stringify(applyDecor(BASE, decor({ ...ov, moved: { [sofa.id]: re } })))).toBe(JSON.stringify(a));
    expect(isDecorEmpty(ov)).toBe(false);
    expect(isDecorEmpty(decor({ rooms: { ceo: { paint: null } } }))).toBe(true);
  });
});

// ─── checkPlacement ──────────────────────────────────────────────────────────

describe('checkPlacement', () => {
  const none = new Set<string>();

  it('nenhum móvel gerado é recusado onde já está', () => {
    for (const f of BASE.furniture) {
      if (!decorLock(BASE, f).movable) continue;
      expect(checkPlacement(BASE, f, new Set([f.id, ...BASE.furniture.filter((a) => a.attachedTo === f.id).map((a) => a.id)])), f.id).toBeNull();
    }
  });

  it('aceita posição livre e o próprio móvel onde está', () => {
    const sofa = furn(BASE, 'lounge:sofa-0');
    expect(checkPlacement(BASE, sofa, new Set([sofa.id]))).toBeNull();
    expect(checkPlacement(BASE, spec('plantLarge', loungeCenter[0], loungeCenter[1]), none)).toBeNull();
    // Não bloqueante: só precisa do centro numa sala.
    expect(checkPlacement(BASE, spec('deskChair', sofa.x, sofa.z), none)).toBeNull();
  });

  it('recusa parede atravessada e encostando além da face', () => {
    const div = BASE.walls.find((w) => w.id.startsWith('div-n-'))!;
    const x = div.a[0];
    const z = (div.a[1] + div.b[1]) / 2;
    expect(checkPlacement(BASE, spec('bookshelf', x, z, 0), none)).toBe('Atravessa a parede');
    // Estante girada (0,35 m em X) invadindo 5 cm a face leste da divisória.
    const face = x + div.thickness / 2;
    expect(checkPlacement(BASE, spec('bookshelf', face + FURNITURE_SIZES.bookshelf.d / 2 - 0.05, z, Math.PI / 2), none)).toBe('Encostando na parede');
    expect(checkPlacement(BASE, spec('bookshelf', face + FURNITURE_SIZES.bookshelf.d / 2 + 0.01, z, Math.PI / 2), none)).toBeNull();
  });

  it('recusa sobreposição com outro móvel', () => {
    const fridge = furn(BASE, 'lounge:fridge-0');
    expect(checkPlacement(BASE, spec('plantLarge', fridge.x, fridge.z), none)).toBe('Ocupado por geladeira');
    expect(checkPlacement(BASE, spec('plantLarge', fridge.x, fridge.z), new Set([fridge.id]))).toBeNull();
  });

  it('recusa bloquear porta', () => {
    const ext = BASE.walls.find((w) => w.id === 'ext-s')!;
    const door = ext.openings.find((o) => o.kind === 'door')!;
    const x = ext.a[0] + (door.t0 + door.t1) / 2;
    expect(checkPlacement(BASE, spec('plantSmall', x, ext.a[1] + 0.5), none)).toBe('Bloqueia a porta');
    const corr = BASE.walls.find((w) => w.id.startsWith('corr-n-') && w.openings.some((o) => o.kind === 'door'))!;
    const cd = corr.openings.find((o) => o.kind === 'door')!;
    expect(checkPlacement(BASE, spec('plantSmall', corr.a[0] + (cd.t0 + cd.t1) / 2, corr.a[1] - 0.45), none)).toBe('Bloqueia a porta');
  });

  it('jardim x área interna', () => {
    expect(checkPlacement(BASE, spec('tree', loungeCenter[0], loungeCenter[1]), none)).toBe('Só no jardim');
    expect(checkPlacement(BASE, spec('rock', room(BASE, 'terrace').rect.x + 3, room(BASE, 'terrace').rect.z + 1), none)).toBe('Só no jardim');
    const gx = BASE.site.x + 1.5;
    const gz = BASE.site.z + 1.5;
    expect(roomAt(BASE, gx, gz)).toBe('site');
    expect(checkPlacement(BASE, spec('desk', gx, gz), none)).toBe('Esse móvel é de área interna');
    expect(checkPlacement(BASE, spec('plantSmall', BASE.site.x - 3, gz), none)).toBe('Fora do terreno');
    expect(checkPlacement(BASE, spec('bush', BASE.site.x + 0.1, gz), none)).toBe('Fora do terreno');
  });

  it('recusa rotação fora de 90° dentro do prédio', () => {
    expect(checkPlacement(BASE, spec('plantLarge', loungeCenter[0], loungeCenter[1], Math.PI / 6), none)).toBe('Gire em passos de 90°');
  });

  it('nenhum móvel gerado é recusado onde já está, com qualquer tamanho de equipe', () => {
    const plan = buildFloorPlan(grownInput());
    for (const f of plan.furniture) {
      if (decorLock(plan, f).movable) expect(checkPlacement(plan, f, ignoreOf(plan, f.id)), f.id).toBeNull();
    }
  });
});

describe('checkPlacement: cadeiras presas e spots ligados acompanham a pose nova', () => {
  const none = new Set<string>();

  it('girar de costas para a sala o que está encostado na parede externa é recusado', () => {
    for (const id of ['lounge:coffeeMachine-0', 'lounge:fridge-0', 'lounge:waterCooler-0', 'corridor:printer-0']) {
      const f = furn(BASE, id);
      expect(checkPlacement(BASE, { ...f, rot: f.rot + Math.PI }, ignoreOf(BASE, id)), id).toBe('O ponto de uso fica fora da sala');
    }
  });

  it('mesa virada com a cadeira para a divisória é recusada (cadeira e assento iriam para a sala vizinha)', () => {
    const desk = furn(BASE, 'sector-sec-vendas:desk-0');
    expect(desk.agentId).toBe('ag-v1');
    // Encostada na divisória oeste da sala, com a cadeira virada para ela.
    const r = room(BASE, desk.roomId).rect;
    expect(checkPlacement(BASE, posedAt(BASE, desk, r.x + 0.55, r.z + 2.3, -Math.PI / 2), ignoreOf(BASE, desk.id))).toBe('A cadeira fica fora da sala');
  });

  it('toda pose aceita da mesa deixa cadeira e spots na sala, fora de parede e de outro móvel', () => {
    const desk = furn(BASE, 'sector-sec-vendas:desk-0');
    const r = room(BASE, desk.roomId).rect;
    const bad: string[] = [];
    let accepted = 0;
    for (let x = r.x - 0.5; x <= r.x + r.w + 0.5; x += 0.5) {
      for (let z = r.z - 0.5; z <= r.z + r.d + 0.5; z += 0.5) {
        for (const rot of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
          const pose = posedAt(BASE, desk, x, z, rot);
          if (checkPlacement(BASE, pose, ignoreOf(BASE, desk.id))) continue;
          accepted++;
          const plan = applyDecor(BASE, decor({ moved: { [desk.id]: toPlacement(BASE, pose)! } }));
          const home = room(plan, furn(plan, desk.id).roomId).rect;
          for (const p of [...plan.furniture.filter((f) => f.attachedTo === desk.id), ...linked(plan, desk.id)]) {
            const where = `${p.id} com a mesa em (${x}, ${z}, ${rot})`;
            if (p.x < home.x || p.x > home.x + home.w || p.z < home.z || p.z > home.z + home.d) bad.push(`${where}: fora da sala`);
            if (inWall(ground(plan.walls), p.x, p.z)) bad.push(`${where}: na parede`);
            const hit = ground(plan.furniture).find((o) => o.id !== desk.id && insideFootprint(o, p.x, p.z));
            if (hit) bad.push(`${where}: dentro de ${hit.id}`);
          }
        }
      }
    }
    expect(accepted).toBeGreaterThan(50);
    expect(bad).toEqual([]);
  });

  it('móvel novo (fantasma) não tem peças ligadas para conferir', () => {
    expect(checkPlacement(BASE, spec('sofa', loungeCenter[0], loungeCenter[1], Math.PI), none)).toBeNull();
  });
});

describe('checkPlacement: lugares dos outros móveis', () => {
  const none = new Set<string>();

  it('móvel bloqueante não fica em cima de cadeira, assento ou ponto de uso de outro móvel', () => {
    // A mesa da reunião geral só tem cadeiras executivas.
    const meetingChair = BASE.furniture.find((f) => f.type === 'execChair' && f.roomId === 'meeting')!;
    expect(checkPlacement(BASE, spec('plantSmall', meetingChair.x, meetingChair.z), none)).toBe('Em cima de cadeira executiva');
    const coffee = linked(BASE, 'lounge:coffeeMachine-0')[0];
    expect(checkPlacement(BASE, spec('plantSmall', coffee.x, coffee.z), none)).toBe('Em cima de cafeteira');
    const talk = BASE.spots.find((s) => s.kind === 'standTalk' && s.roomId === 'lounge')!;
    expect(checkPlacement(BASE, spec('plantSmall', talk.x, talk.z), none)).toBe('Em cima de ponto de conversa');
    // Tapete não bloqueia: pode ficar sob a cadeira.
    expect(checkPlacement(BASE, spec('rug', meetingChair.x, meetingChair.z), none)).toBeNull();
  });

  it('recusa móvel que tampa o acesso a outro lugar (vaso, pia, visita)', () => {
    const [bx, bz] = inRoom(BASE, 'bathroom', 1.05, 2.55);
    expect(checkPlacement(BASE, spec('bookshelf', bx, bz, 0), none)).toBe('Bloqueia o acesso a cabine do banheiro');
    expect(checkPlacement(BASE, spec('bookshelf', bx, bz, Math.PI / 2), none)).toBe('Bloqueia o acesso a pia');
    // Estante colada no ponto de visita da primeira mesa: não cobre o ponto, só o acesso.
    const visit = linked(BASE, 'sector-sec-prod:desk-0').find((s) => s.kind === 'visitor')!;
    expect(checkPlacement(BASE, spec('bookshelf', visit.x - 0.3, visit.z - 0.2, 0), none)).toBe('Bloqueia o acesso a mesa');
  });

  it('pose aceita mantém o approach de todos os outros lugares numa célula andável', () => {
    const before = NavGrid.fromPlan(BASE);
    const walkable = ground(BASE.spots).filter((s) => before.isWalkable(...(s.approach ?? [s.x, s.z])));
    const bad: string[] = [];
    let accepted = 0;
    for (const roomId of ['bathroom', 'sector-sec-prod', 'lounge']) {
      const r = room(BASE, roomId).rect;
      for (let x = r.x + 0.25; x < r.x + r.w; x += 0.5) {
        for (let z = r.z + 0.25; z < r.z + r.d; z += 0.5) {
          for (const rot of [0, Math.PI / 2]) {
            const ghost = spec('bookshelf', x, z, rot);
            if (checkPlacement(BASE, ghost, none)) continue;
            accepted++;
            const nav = NavGrid.fromPlan(applyDecor(BASE, decor({ added: [{ id: 'user:estante', ...toPlacement(BASE, ghost)! }] })));
            for (const s of walkable) if (!nav.isWalkable(...(s.approach ?? [s.x, s.z]))) bad.push(`${s.id} com estante em (${x}, ${z}, ${rot})`);
          }
        }
      }
    }
    expect(accepted).toBeGreaterThan(20);
    expect(bad).toEqual([]);
  });
});

describe('checkPlacement x clamp do applyDecor', () => {
  const none = new Set<string>();

  it('recusa pegada que passa da borda de uma sala sem parede', () => {
    // Borda sul do terraço (jardim do outro lado) e passagem aberta corredor → lounge (z = 0).
    const terrace = room(BASE, 'terrace').rect;
    const lounge = room(BASE, 'lounge').rect;
    expect(checkPlacement(BASE, spec('outdoorSofa', terrace.x + 3.11, terrace.z + terrace.d), none)).toBe('Passa da borda da sala');
    expect(checkPlacement(BASE, spec('kitchenCounter', lounge.x - 0.3, 0), none)).toBe('Passa da borda da sala');
    expect(checkPlacement(BASE, spec('kitchenCounter', lounge.x + 0.2, 0), none)).toBe('Passa da borda da sala');
  });

  it('pose aceita é exatamente a pose aplicada (o clamp não desloca nada)', () => {
    const lounge = room(BASE, 'lounge').rect;
    const terrace = room(BASE, 'terrace').rect;
    let accepted = 0;
    const jumps: string[] = [];
    const scan = (type: FurnitureType, x0: number, x1: number, z0: number, z1: number): void => {
      for (let x = x0; x <= x1; x += 0.25) {
        for (let z = z0; z <= z1; z += 0.25) {
          for (const rot of [0, Math.PI / 2]) {
            const ghost = spec(type, x, z, rot);
            if (checkPlacement(BASE, ghost, none)) continue;
            accepted++;
            const id = `user:${type}`;
            const f = furn(applyDecor(BASE, decor({ added: [{ id, ...toPlacement(BASE, ghost)! }] })), id);
            if (Math.abs(f.x - ghost.x) > 1e-3 || Math.abs(f.z - ghost.z) > 1e-3) jumps.push(`${type} (${x}, ${z}, ${rot}) -> (${f.x}, ${f.z})`);
          }
        }
      }
    };
    scan('kitchenCounter', lounge.x - 2, lounge.x + 2, -1.5, 1.5);
    scan('rug', lounge.x - 2, lounge.x + 2, -1.5, 1.5);
    scan('outdoorSofa', terrace.x, terrace.x + terrace.w, terrace.z + terrace.d - 1, terrace.z + terrace.d + 1);
    expect(accepted).toBeGreaterThan(20);
    expect(jumps).toEqual([]);
  });
});

describe('snapXZ relativo à pose de origem', () => {
  const none = new Set<string>();

  it('estante encostada na parede desliza ao longo dela', () => {
    const shelf = furn(BASE, 'ceo:bookshelf-0');
    const ign = ignoreOf(BASE, shelf.id);
    // Grade do mundo: o centro pula para dentro da parede.
    const [ax, az] = snapXZ(shelf.x + 1.03, shelf.z + 0.02);
    expect(checkPlacement(BASE, posedAt(BASE, shelf, ax, az, shelf.rot), ign)).toBe('Encostando na parede');
    const [x, z] = snapXZ(shelf.x + 1.03, shelf.z + 0.02, false, [shelf.x, shelf.z]);
    expect(x).toBeCloseTo(shelf.x + 1, 6);
    expect(z).toBe(shelf.z);
    expect(checkPlacement(BASE, posedAt(BASE, shelf, x, z, shelf.rot), ign)).toBeNull();
    // Duplicar: a cópia ao lado continua encostada.
    const [dx, dz] = snapXZ(shelf.x + FURNITURE_SIZES.bookshelf.w + 0.25, shelf.z, false, [shelf.x, shelf.z]);
    expect(dx).toBeCloseTo(shelf.x + 1.5, 6);
    expect(dz).toBe(shelf.z);
    expect(checkPlacement(BASE, makeAddedSpec(BASE, 'bookshelf', 'user:copia', dx, dz, shelf.rot), none)).toBeNull();
  });

  it('sem origem continua na grade do mundo, sem ruído de ponto flutuante', () => {
    expect(snapXZ(1.13, -0.12)).toEqual([1.25, 0]);
    expect(snapXZ(1.13, -0.07, true)).toEqual([1.15, -0.05]);
    expect(snapXZ(0.4, 0.6, false, [0.1, 0.1])).toEqual([0.35, 0.6]);
  });
});

describe('jardim quando a equipe cresce', () => {
  const none = new Set<string>();
  const GROWN = buildFloorPlan(grownInput());
  const east = (p: FloorPlan): number => p.bounds.x + p.bounds.w;
  const west = (p: FloorPlan): number => p.bounds.x;

  it('item salvo no jardim mantém a distância da parede mais próxima', () => {
    expect(GROWN.bounds.w).toBeGreaterThan(BASE.bounds.w);
    const tree = makeAddedSpec(BASE, 'tree', 'user:arvore', east(BASE) + 3, -7, 0);
    const rock = makeAddedSpec(BASE, 'rock', 'user:pedra', east(BASE) - 2, BASE.bounds.z - 2.5, 0);
    const bush = makeAddedSpec(BASE, 'bush', 'user:arbusto', west(BASE) - 3, 2, 0);
    for (const f of [tree, rock, bush]) expect(checkPlacement(BASE, f, none), f.id).toBeNull();
    const pTree = toPlacement(BASE, tree)!;
    const pRock = toPlacement(BASE, rock)!;
    const pBush = toPlacement(BASE, bush)!;
    expect([pTree.roomId, pRock.roomId, pBush.roomId]).toEqual(['site-e', 'site-e', 'site']);
    // Ida e volta pelo JSON.
    expect(sanitizeDecor(JSON.parse(JSON.stringify(decor({ added: [{ id: tree.id, ...pTree }] }))))!.added[0].roomId).toBe('site-e');

    const ov = decor({ added: [{ id: tree.id, ...pTree }, { id: rock.id, ...pRock }, { id: bush.id, ...pBush }] });
    const same = applyDecor(BASE, ov);
    for (const f of [tree, rock, bush]) {
      expect(furn(same, f.id).x).toBeCloseTo(f.x, 4);
      expect(furn(same, f.id).roomId).toBe('site');
    }
    const plan = applyDecor(GROWN, ov);
    const t = furn(plan, tree.id);
    expect(t.x).toBeCloseTo(east(GROWN) + 3, 4);
    expect(t.z).toBeCloseTo(-7, 4);
    expect(t.roomId).toBe('site');
    expect(roomAt(plan, t.x, t.z)).toBe('site');
    expect(checkPlacement(plan, t, new Set([t.id]))).toBeNull();
    expect(furn(plan, rock.id).x).toBeCloseTo(east(GROWN) - 2, 4);
    expect(furn(plan, bush.id).x).toBeCloseTo(west(GROWN) - 3, 4);
    for (const f of plan.furniture.filter((x) => x.id.startsWith('user:'))) expect(roomAt(plan, f.x, f.z), f.id).toBe('site');
  });

  it("entrada antiga 'site' que cairia dentro do prédio é descartada", () => {
    const legacy = { id: 'user:velha', type: 'tree' as const, roomId: 'site', dx: east(BASE) + 3 - BASE.site.x, dz: -7 - BASE.site.z, rot: 0 };
    expect(furn(applyDecor(BASE, decor({ added: [legacy] })), legacy.id).x).toBeCloseTo(east(BASE) + 3, 4);
    const plan = applyDecor(GROWN, decor({ added: [legacy] }));
    expect(plan.furniture.some((f) => f.id === legacy.id)).toBe(false);
    expect(unreachableSpots(plan)).toEqual([]);
  });

  it('assento no jardim encostado na parede externa tem approach no jardim, não na sala', () => {
    // Junto da parede oeste (0,3 m da face externa), num trecho sem arbustos.
    const bench = makeAddedSpec(BASE, 'bench', 'user:banco', west(BASE) - T_EXT / 2 - FURNITURE_SIZES.bench.d / 2 - 0.3, BASE.bounds.z + 0.7, Math.PI / 2);
    expect(roomAt(BASE, bench.x, bench.z)).toBe('site');
    expect(checkPlacement(BASE, bench, none)).toBeNull();
    const plan = applyDecor(BASE, decor({ added: [{ id: bench.id, ...toPlacement(BASE, bench)! }] }));
    const seats = linked(plan, bench.id);
    expect(seats).toHaveLength(2);
    for (const s of seats) expect(roomAt(plan, s.approach![0], s.approach![1]), s.id).toBe('site');
    expect(unreachableSpots(plan)).toEqual([]);
  });
});

// ─── Travas, catálogo, spots de itens novos, alcance ─────────────────────────

describe('decorLock e catálogo', () => {
  it('travas', () => {
    const tv = BASE.furniture.find((f) => f.type === 'tvScreen')!;
    expect(decorLock(BASE, tv)).toEqual({ movable: false, removable: false, reason: 'Preso na parede' });
    const owned = furn(BASE, BASE.spots.find((s) => s.id === BASE.deskByAgent['ag-p2'])!.furnitureId!);
    expect(decorLock(BASE, owned, (id) => (id === 'ag-p2' ? 'Hydra' : '?'))).toEqual({
      movable: true,
      removable: false,
      reason: 'Mesa de Hydra: dá para mover, não remover',
    });
    expect(decorLock(BASE, owned).reason).toBe('Mesa com dono: dá para mover, não remover');
    const chair = BASE.furniture.find((f) => f.attachedTo === owned.id)!;
    expect(decorLock(BASE, chair)).toEqual({ movable: false, removable: false, reason: 'Acompanha a mesa' });
    const stall = BASE.furniture.find((f) => f.type === 'toiletStall')!;
    expect(decorLock(BASE, stall)).toEqual({ movable: true, removable: false, reason: 'Banheiro precisa dele' });
    expect(decorLock(BASE, furn(BASE, 'lounge:sofa-0'))).toEqual({ movable: true, removable: true });
  });

  it('catálogo com rótulos PT-BR e todo tipo com nome', () => {
    expect(DECOR_CATALOG.map((c) => c.label)).toEqual(['Escritório', 'Estar', 'Copa', 'Lazer e estúdio', 'Plantas e luz', 'Externo']);
    for (const c of DECOR_CATALOG) for (const it of c.items) expect(it.label).toBe(furnitureLabel(it.type));
    for (const t of Object.keys(FURNITURE_SIZES) as FurnitureType[]) expect(furnitureLabel(t)).not.toBe(t);
    expect(furnitureLabel('sofa')).toBe('Sofá');
  });
});

describe('spotsForFurniture', () => {
  it('cadeira de reunião vira assento de reunião só na sala de reunião', () => {
    const meeting = room(BASE, 'meeting');
    const inMeeting = makeAddedSpec(BASE, 'meetingChair', 'user:c1', meeting.rect.x + 1.2, meeting.rect.z + 1.2, 0);
    expect(inMeeting.roomId).toBe('meeting');
    const s1 = spotsForFurniture(BASE, inMeeting);
    expect(s1.map((s) => [s.kind, s.group])).toEqual([['meeting', 'meeting']]);
    const inLounge = makeAddedSpec(BASE, 'meetingChair', 'user:c2', loungeCenter[0], loungeCenter[1], 0);
    expect(spotsForFurniture(BASE, inLounge).map((s) => s.kind)).toEqual(['visitor']);
    expect(spotsForFurniture(BASE, makeAddedSpec(BASE, 'plantLarge', 'user:p', loungeCenter[0], loungeCenter[1], 0))).toEqual([]);
  });

  it('cafeteira virada para a parede gira os pontos de uso para dentro da sala', () => {
    // Sala 6 x 6 isolada: frente da cafeteira (rot PI) dá na parede norte.
    const rect = { x: 0, z: 0, w: 6, d: 6 };
    const wall = (id: string, a: Vec2, b: Vec2, normal: Vec2) => ({ id, a, b, exterior: true, normal, thickness: 0.18, height: 2.6, openings: [] });
    const plan: FloorPlan = {
      bounds: rect,
      site: { x: -4, z: -4, w: 14, d: 14 },
      rooms: [{ id: 'sala', kind: 'lounge', label: 'Sala', rect, floor: 'wood', accent: '#6B8F5E' }],
      walls: [
        wall('n', [-0.09, 0], [6.09, 0], [0, -1]),
        wall('s', [-0.09, 6], [6.09, 6], [0, 1]),
        wall('w', [0, -0.09], [0, 6.09], [-1, 0]),
        wall('e', [6, -0.09], [6, 6.09], [1, 0]),
      ],
      furniture: [],
      spots: [],
      entrance: [3, 7],
      deskByAgent: {},
      roomBySector: {},
      companyName: 'Teste',
    };
    const machine = makeAddedSpec(plan, 'coffeeMachine', 'user:cafe', 3, 0.09 + FURNITURE_SIZES.coffeeMachine.d / 2, Math.PI);
    const spots = spotsForFurniture(plan, machine);
    expect(spots.map((s) => s.id)).toEqual(['user:cafe.coffee-0', 'user:cafe.coffee-1']);
    for (const s of spots) {
      expect(s.z).toBeGreaterThan(0.5);
      expect(s.approach).toEqual([s.x, s.z]);
      expect(s.furnitureId).toBe('user:cafe');
      // Olhando para a máquina.
      expect(Math.sin(s.rot) * (machine.x - s.x) + Math.cos(s.rot) * (machine.z - s.z)).toBeGreaterThan(0);
    }
  });
});

// ─── Salas novas (servidores, estúdio, auditório, jogos, copa maior) ─────────

describe('salas novas no modo decoração', () => {
  const none = new Set<string>();
  const of = (plan: FloorPlan, type: FurnitureType): FurnitureSpec[] => plan.furniture.filter((f) => f.type === type);
  const sameSpot = (a: Spot, b: Spot): boolean =>
    a.kind === b.kind && a.pose === b.pose && Math.abs(a.x - b.x) < 1e-3 && Math.abs(a.z - b.z) < 1e-3 && Math.abs(angleDiff(a.rot, b.rot)) < 1e-6;

  it('composição de produção: reaplicar não muda nada e nenhum móvel gerado é recusado onde está', () => {
    const plan = buildFloorPlan(prodLikeInput());
    const ov = emptyDecor();
    for (const f of plan.furniture) {
      if (!decorLock(plan, f).movable) continue;
      expect(checkPlacement(plan, f, ignoreOf(plan, f.id)), f.id).toBeNull();
      const pl = toPlacement(plan, f);
      if (pl) ov.moved[f.id] = pl;
    }
    expect(JSON.stringify(applyDecor(plan, ov))).toBe(JSON.stringify(plan));
    expect(unreachableSpots(plan)).toEqual([]);
  });

  it('travas: itens de parede, palco, micro-ondas e cadeiras do podcast', () => {
    for (const type of ['nocWall', 'projectionScreen', 'acousticPanel', 'dartboard'] as const) {
      const f = of(BASE, type)[0];
      expect(f, type).toBeDefined();
      expect(decorLock(BASE, f), type).toEqual({ movable: false, removable: false, reason: 'Preso na parede' });
    }
    const stage = of(BASE, 'stage')[0];
    expect(decorLock(BASE, stage)).toEqual({ movable: true, removable: false, reason: 'Palco do auditório: dá para mover, não remover' });
    const removed = applyDecor(BASE, decor({ removed: [{ id: stage.id, type: 'stage' }] }));
    expect(JSON.stringify(removed)).toBe(JSON.stringify(BASE));
    const mw = of(BASE, 'microwave')[0];
    expect(decorLock(BASE, mw)).toEqual({ movable: false, removable: false, reason: 'Fica em cima da bancada' });
    const podcast = of(BASE, 'podcastTable')[0];
    for (const c of BASE.furniture.filter((f) => f.attachedTo === podcast.id)) expect(decorLock(BASE, c).reason).toBe('Acompanha a mesa');
    for (const type of ['backdrop', 'consoleDesk', 'poolTable', 'serverRack', 'auditoriumSeat', 'podium'] as const) {
      expect(decorLock(BASE, of(BASE, type)[0]), type).toEqual({ movable: true, removable: true });
    }
  });

  it('remover leva junto o que está preso: bancada → micro-ondas, mesa de podcast → cadeiras e lugares', () => {
    const counter = furn(BASE, of(BASE, 'microwave')[0].attachedTo!);
    const podcast = of(BASE, 'podcastTable')[0];
    const plan = applyDecor(BASE, decor({ removed: [{ id: counter.id, type: 'kitchenCounter' }, { id: podcast.id, type: 'podcastTable' }] }));
    expect(of(plan, 'microwave')).toHaveLength(0);
    expect(plan.furniture.some((f) => f.attachedTo === podcast.id)).toBe(false);
    expect(plan.spots.filter((s) => s.kind === 'studioSeat')).toHaveLength(0);
    expect(plan.spots.filter((s) => s.kind === 'studioStage')).toHaveLength(1);
  });

  it('mesa de sinuca nova não é aceita com jogador na parede, fora da sala ou dentro de móvel', () => {
    // Quem joga vai até o próprio ponto em pé: um ponto na parede do corredor faria o personagem
    // atravessar a parede e mirar de fora da sala.
    const game = room(BASE, 'gameRoom').rect;
    let accepted = 0;
    const reasons = new Set<string>();
    for (let x = game.x + 0.25; x < game.x + game.w; x += 0.5) {
      for (let z = game.z + 0.25; z < game.z + game.d; z += 0.5) {
        for (const rot of [0, Math.PI / 2]) {
          const table = makeAddedSpec(BASE, 'poolTable', 'user:sinuca', x, z, rot);
          const why = checkPlacement(BASE, table, none);
          if (why !== null) {
            reasons.add(why);
            continue;
          }
          accepted++;
          for (const s of spotsForFurniture(BASE, table).filter((sp) => sp.pose === 'stand')) {
            const at = `${s.id} @ ${(x - game.x).toFixed(2)},${(z - game.z).toFixed(2)} rot ${rot.toFixed(2)}`;
            expect(s.x > game.x && s.x < game.x + game.w && s.z > game.z && s.z < game.z + game.d, at).toBe(true);
            expect(inWall(ground(BASE.walls), s.x, s.z), at).toBe(false);
            for (const f of ground(BASE.furniture)) expect(insideFootprint(f, s.x, s.z), `${at} em ${f.id}`).toBe(false);
          }
        }
      }
    }
    expect(accepted).toBeGreaterThan(5);
    expect([...reasons].some((r) => r.startsWith('O ponto de uso'))).toBe(true);
  });

  it('mover a mesa de sinuca leva os dois jogadores junto', () => {
    const table = of(BASE, 'poolTable')[0];
    const r = room(BASE, table.roomId).rect;
    const plan = applyDecor(BASE, decor({ moved: { [table.id]: placement(BASE, 'poolTable', table.roomId, table.x - 0.5, table.z, table.rot) } }));
    const after = furn(plan, table.id);
    expect(after.x).toBeCloseTo(table.x - 0.5, 4);
    expect(after.x).toBeGreaterThan(r.x);
    for (const sb of linked(BASE, table.id)) expectRigid(table, after, sb, plan.spots.find((s) => s.id === sb.id)!);
    expect(unreachableSpots(plan)).toEqual([]);
  });

  it('spotsForFurniture repete os lugares que a planta gera para os tipos novos', () => {
    const plan = buildFloorPlan(prodLikeInput());
    let compared = 0;
    for (const f of plan.furniture) {
      const generated = linked(plan, f.id);
      const fresh = spotsForFurniture(plan, f);
      // Mesa de podcast fica de fora: os lugares gerados vêm com as cadeiras presas a ela; a do catálogo não tem assento.
      if (!['poolTable', 'serverRack', 'arcadeCabinet', 'consoleDesk', 'auditoriumSeat', 'sofa', 'barCounter', 'outdoorSofa', 'diningChair', 'barStool'].includes(f.type)) continue;
      // Racks sem lugar e sofás fora da sala de jogos não entram na comparação.
      if (generated.length === 0) continue;
      if (f.type === 'sofa' && f.roomId !== 'gameRoom') continue;
      expect(fresh.length, f.id).toBe(generated.length);
      for (const g of generated) expect(fresh.some((s) => sameSpot(s, g)), `${g.id} (${f.id})`).toBe(true);
      for (const s of fresh) expect(s.furnitureId).toBe(f.id);
      compared++;
    }
    expect(compared).toBeGreaterThanOrEqual(30);
  });

  it('itens novos do catálogo ganham lugares com grupo, approach livre e alcançável', () => {
    // Sala 8 x 8 isolada com porta ao sul: o resultado não depende da planta gerada.
    const rect = { x: 0, z: 0, w: 8, d: 8 };
    const wall = (id: string, a: Vec2, b: Vec2, normal: Vec2, openings: WallSpec['openings'] = []): WallSpec => ({ id, a, b, exterior: true, normal, thickness: 0.18, height: 2.6, openings });
    const box: FloorPlan = {
      bounds: rect,
      site: { x: -4, z: -4, w: 16, d: 16 },
      rooms: [{ id: 'sala', kind: 'lounge', label: 'Sala', rect, floor: 'wood', accent: '#6B8F5E' }],
      walls: [
        wall('n', [-0.09, 0], [8.09, 0], [0, -1]),
        wall('s', [-0.09, 8], [8.09, 8], [0, 1], [{ t0: 3.59, t1: 4.59, kind: 'door' }]),
        wall('w', [0, -0.09], [0, 8.09], [-1, 0]),
        wall('e', [8, -0.09], [8, 8.09], [1, 0]),
      ],
      furniture: [],
      spots: [],
      entrance: [4, 9.5],
      deskByAgent: {},
      roomBySector: {},
      companyName: 'Teste',
    };
    const cases: Array<{ id: string; type: FurnitureType; kinds: string[]; group?: string | null }> = [
      { id: 'user:sinuca', type: 'poolTable', kinds: ['pool', 'pool'], group: 'user:sinuca' },
      { id: 'user:rack', type: 'serverRack', kinds: ['rack'] },
      { id: 'user:fliper', type: 'arcadeCabinet', kinds: ['arcade'] },
      // Sem cadeiras, sem assento (como a mesa de refeição): ninguém grava sentado no ar.
      { id: 'user:podcast', type: 'podcastTable', kinds: [] },
      { id: 'user:poltrona', type: 'auditoriumSeat', kinds: ['audience'], group: null },
      { id: 'user:console', type: 'consoleDesk', kinds: ['nocSeat'] },
      { id: 'user:video', type: 'consoleStand', kinds: [] },
      { id: 'user:ring', type: 'ringLight', kinds: [] },
    ];
    for (const c of cases) {
      const ghost = makeAddedSpec(box, c.type, c.id, 4, 4, Math.PI / 2);
      expect(checkPlacement(box, ghost, none), c.id).toBeNull();
      const applied = applyDecor(box, decor({ added: [{ id: c.id, ...toPlacement(box, ghost)! }] }));
      const spots = linked(applied, c.id);
      expect(spots.map((s) => s.kind), c.id).toEqual(c.kinds);
      for (const s of spots) {
        if (c.group !== undefined) expect(s.group ?? null, s.id).toBe(c.group);
        const f = furn(applied, c.id);
        if (f.footprint) expect(insideFootprint(f, s.approach![0], s.approach![1]), s.id).toBe(false);
        // Quem usa olha para o móvel (exceto quem senta nele mesmo).
        if (Math.hypot(f.x - s.x, f.z - s.z) > 0.1) expect(Math.sin(s.rot) * (f.x - s.x) + Math.cos(s.rot) * (f.z - s.z), s.id).toBeGreaterThan(0);
      }
      expect(unreachableSpots(applied), c.id).toEqual([]);
    }
    // Na planta: poltrona no auditório entra no grupo do treinamento; sofá na sala de jogos vira lugar de videogame.
    const plan = buildFloorPlan(prodLikeInput());
    const game = room(plan, 'gameRoom');
    const aud = room(plan, 'auditorium');
    const seat = makeAddedSpec(plan, 'auditoriumSeat', 'user:p2', aud.rect.x + aud.rect.w - 1.0, aud.rect.z + 1.0, -Math.PI / 2, levelOf(aud));
    expect(seat.roomId).toBe('auditorium');
    expect(spotsForFurniture(plan, seat).map((s) => [s.kind, s.group])).toEqual([['audience', 'auditorium']]);
    const sofa = makeAddedSpec(plan, 'sofa', 'user:s2', game.rect.x + 3.5, game.rect.z + 1.5, 0, levelOf(game));
    expect(sofa.roomId).toBe('gameRoom');
    expect(spotsForFurniture(plan, sofa).map((s) => s.kind)).toEqual(['gaming', 'gaming', 'gaming']);
  });

  it('móveis das salas novas são de área interna', () => {
    const gx = BASE.site.x + 1.5;
    const gz = BASE.site.z + 1.5;
    for (const type of ['poolTable', 'arcadeCabinet', 'consoleStand', 'ringLight', 'studioCamera', 'podcastTable', 'auditoriumSeat', 'serverRack', 'microwave'] as const) {
      expect(checkPlacement(BASE, spec(type, gx, gz), none), type).toBe('Esse móvel é de área interna');
    }
  });

  it('catálogo: categoria Lazer e estúdio e tipos novos nas categorias da casa', () => {
    const items = (id: string) => DECOR_CATALOG.find((c) => c.id === id)!.items.map((i) => i.type);
    expect(items('leisure')).toEqual(['poolTable', 'arcadeCabinet', 'consoleStand', 'ringLight', 'studioCamera', 'podcastTable', 'auditoriumSeat']);
    expect(items('office')).toContain('serverRack');
    // Micro-ondas só existe em cima da bancada gerada: fora do catálogo (e, por isso, sem duplicar).
    expect(DECOR_CATALOG.flatMap((c) => c.items.map((i) => i.type))).not.toContain('microwave');
    expect(furnitureLabel('poolTable')).toBe('Mesa de sinuca');
    expect(furnitureLabel('arcadeCabinet')).toBe('Fliperama');
    expect(furnitureLabel('auditoriumSeat')).toBe('Poltrona de auditório');
    const all = DECOR_CATALOG.flatMap((c) => c.items.map((i) => i.type));
    expect(new Set(all).size).toBe(all.length);
  });

  it('poltrona de auditório bloqueia: nada fica em cima dela', () => {
    const seat = of(BASE, 'auditoriumSeat')[0];
    expect(checkPlacement(BASE, makeAddedSpec(BASE, 'plantSmall', 'ghost:teste', seat.x, seat.z, 0, levelOf(seat)), none)).toBe('Ocupado por poltrona de auditório');
  });
});

describe('unreachableSpots', () => {
  it('planta intocada: tudo alcançável', () => {
    expect(unreachableSpots(BASE)).toEqual([]);
  });

  it('móvel em cima do approach é apontado', () => {
    const printer = BASE.spots.find((s) => s.kind === 'printer')!;
    const [ax, az] = printer.approach!;
    const plan = applyDecor(BASE, decor({ added: [{ id: 'user:bloqueio', ...placement(BASE, 'phoneBooth', 'corridor', ax, az, 0) }] }));
    expect(unreachableSpots(plan)).toContain(printer.id);
  });
});

// ─── Andares (planta montada à mão) ──────────────────────────────────────────

/**
 * Prédio 13 x 8 com três andares no mesmo XZ, como a planta real: térreo com o núcleo da
 * escada (lance A na pista sul, x 5..11.2), 1º andar com o vão sobre a pista A e o lance B na
 * pista norte, e laje com o deque (x >= 4) cercado de guarda-corpo e a casinha da escada.
 */
const TOWER_LEVELS: LevelInfo[] = [
  { index: 0, label: 'Térreo', elevation: 0, kind: 'floor' },
  { index: 1, label: '1º andar', elevation: 3.2, kind: 'floor' },
  { index: 2, label: 'Laje', elevation: 6.4, kind: 'roof' },
];
const LANCE_A: StairLink = { id: 'lance-a', lower: 0, upper: 1, bottom: [4.5, 2.04], top: [11.75, 2.04], path: [[4.5, 2.04], [5, 2.04], [11.2, 2.04], [11.75, 2.04]] };
const LANCE_B: StairLink = { id: 'lance-b', lower: 1, upper: 2, bottom: [11.75, 0.74], top: [4.5, 0.74], path: [[11.75, 0.74], [11.2, 0.74], [5, 0.74], [4.5, 0.74]] };

function towerWall(id: string, a: Vec2, b: Vec2, normal: Vec2, level: number, openings: WallSpec['openings'] = [], exterior = true): WallSpec {
  const w: WallSpec = { id, a, b, exterior, normal, thickness: exterior ? 0.18 : 0.12, height: exterior ? 2.6 : 2.5, openings };
  if (level) w.level = level;
  return w;
}

function towerRoom(id: string, kind: RoomSpec['kind'], label: string, rect: RoomSpec['rect'], level: number, extra: Partial<RoomSpec> = {}): RoomSpec {
  const r: RoomSpec = { id, kind, label, rect, floor: 'wood', accent: '#6B8F5E', ...extra };
  if (level) r.level = level;
  return r;
}

function towerItem(id: string, type: FurnitureType, x: number, z: number, rot: number, roomId: string, level: number, extra: Partial<FurnitureSpec> = {}): FurnitureSpec {
  const f: FurnitureSpec = { id, type, x, z, rot, roomId, ...extra };
  const fp = blockingFootprint(type, f.size);
  if (fp && !f.footprint) f.footprint = fp;
  if (level) f.level = level;
  return f;
}

function rail(id: string, x: number, z: number, rot: number, len: number, roomId: string, level: number): FurnitureSpec {
  return towerItem(id, 'railing', x, z, rot, roomId, level, { size: { w: len, d: 0.08, h: 1.05 } });
}

function buildTower(): FloorPlan {
  const ext = (level: number, sfx: string, door: boolean): WallSpec[] => [
    towerWall(`ext-n${sfx}`, [-0.09, 0], [13.09, 0], [0, -1], level),
    towerWall(`ext-s${sfx}`, [-0.09, 8], [13.09, 8], [0, 1], level, door ? [{ t0: 2.09, t1: 3.09, kind: 'door' }] : []),
    towerWall(`ext-w${sfx}`, [0, -0.09], [0, 8.09], [-1, 0], level),
    towerWall(`ext-e${sfx}`, [13, -0.09], [13, 8.09], [1, 0], level),
  ];
  const plan: FloorPlan = {
    bounds: { x: 0, z: 0, w: 13, d: 8 },
    site: { x: -4, z: -4, w: 21, d: 16 },
    rooms: [
      towerRoom('hall', 'lounge', 'Salão', { x: 0, z: 0, w: 13, d: 8 }, 0),
      towerRoom('yard', 'terrace', 'Terraço', { x: 13.2, z: 2, w: 3, d: 4 }, 0, { floor: 'deck', outdoor: true }),
      towerRoom('room-1', 'lounge', 'Sala do 1º andar', { x: 0, z: 0, w: 13, d: 8 }, 1),
      towerRoom('well-1', 'stairwell', 'Vão da escada', { x: 5, z: 1.39, w: 6.2, d: 1.3 }, 1),
      towerRoom('deck', 'rooftop', 'Terraço da laje', { x: 4, z: 0, w: 9, d: 8 }, 2, { floor: 'deck', outdoor: true }),
    ],
    walls: [...ext(0, '', true), towerWall('div-0', [9.5, 5], [9.5, 8], [1, 0], 0, [], false), ...ext(1, '-1', false)],
    furniture: [
      // Térreo: escada inteira (lance A + fechamento sob o B), geladeira e uma estante sob o sofá do 1º andar.
      towerItem('hall:stairs-0', 'stairs', 8.1, 1.39, Math.PI / 2, 'hall', 0, { variant: 0 }),
      towerItem('hall:fridge-0', 'fridge', 2, 0.44, 0, 'hall', 0),
      towerItem('hall:bookshelf-0', 'bookshelf', 2.5, 6.4, 0, 'hall', 0),
      // 1º andar: lance B na pista norte, guarda-corpo do vão (aberto a leste, no patamar) e um sofá.
      towerItem('room-1:stairs-0', 'stairs', 8.1, 0.74, Math.PI / 2, 'room-1', 1, { variant: 1, size: { w: 1.3, d: 6.2, h: 3.2 } }),
      rail('well-1:railing-0', 8.1, 2.65, 0, 6.2, 'well-1', 1),
      rail('well-1:railing-1', 5.04, 2.04, Math.PI / 2, 1.3, 'well-1', 1),
      towerItem('room-1:sofa-0', 'sofa', 2.5, 5.5, 0, 'room-1', 1),
      // Laje: casinha sobre o núcleo, guarda-corpo em volta do deque, sofá externo e floreira.
      towerItem('deck:stairHouse-0', 'stairHouse', 8.1, 1.39, Math.PI / 2, 'deck', 2, { footprint: { w: 2.6, d: 6.2 } }),
      rail('deck:railing-0', 8.5, 0.04, 0, 9, 'deck', 2),
      rail('deck:railing-1', 12.96, 4, Math.PI / 2, 8, 'deck', 2),
      rail('deck:railing-2', 8.5, 7.96, 0, 9, 'deck', 2),
      rail('deck:railing-3', 4.04, 4, Math.PI / 2, 8, 'deck', 2),
      towerItem('deck:outdoorSofa-0', 'outdoorSofa', 8.5, 6.5, Math.PI, 'deck', 2),
      towerItem('deck:planter-0', 'planter', 12.2, 7.4, 0, 'deck', 2),
    ],
    spots: [],
    entrance: [2.59, 9.5],
    deskByAgent: {},
    roomBySector: {},
    companyName: 'Teste',
    levels: TOWER_LEVELS,
    stairs: [LANCE_A, LANCE_B],
  };
  for (const id of ['hall:fridge-0', 'room-1:sofa-0', 'deck:outdoorSofa-0']) plan.spots.push(...spotsForFurniture(plan, furn(plan, id)));
  return plan;
}

const TOWER = buildTower();

function towerSpec(type: FurnitureType, x: number, z: number, level: number, rot = 0, id = 'ghost:andar'): FurnitureSpec {
  return makeAddedSpec(TOWER, type, id, x, z, rot, level);
}

describe('andares: salas e travas', () => {
  it('roomAt olha só o andar pedido; o vão da escada vence a sala em volta; jardim só no térreo', () => {
    expect((roomAt(TOWER, 8, 2, 0) as RoomSpec).id).toBe('hall');
    expect((roomAt(TOWER, 8, 2, 1) as RoomSpec).id).toBe('well-1');
    expect((roomAt(TOWER, 2, 6, 1) as RoomSpec).id).toBe('room-1');
    expect((roomAt(TOWER, 8, 5, 2) as RoomSpec).id).toBe('deck');
    // Laje fora do deque e jardim acima do térreo não são lugar nenhum.
    expect(roomAt(TOWER, 2, 6, 2)).toBeNull();
    expect(roomAt(TOWER, -2, 4, 0)).toBe('site');
    expect(roomAt(TOWER, -2, 4, 1)).toBeNull();
    // Sem andar: térreo (chamadas antigas).
    expect((roomAt(TOWER, 2, 6) as RoomSpec).id).toBe('hall');
  });

  it('salas editáveis por andar, sem vão da escada', () => {
    expect(roomInfos(TOWER).map((r) => r.id)).toEqual(['hall', 'yard', 'room-1', 'deck']);
    expect(roomInfos(TOWER, 0).map((r) => r.id)).toEqual(['hall', 'yard']);
    expect(roomInfos(TOWER, 1).map((r) => r.id)).toEqual(['room-1']);
    expect(roomInfos(TOWER, 2)).toEqual([{ id: 'deck', label: 'Terraço da laje', kind: 'rooftop', paint: null, floor: 'deck', outdoor: true }]);
  });

  it('escada, casinha, guarda-corpo e o que fica no vão são fixos', () => {
    const fixed = { movable: false, removable: false };
    for (const id of ['hall:stairs-0', 'room-1:stairs-0', 'deck:stairHouse-0', 'well-1:railing-0']) {
      expect(decorLock(TOWER, furn(TOWER, id)), id).toEqual({ ...fixed, reason: 'A escada é fixa' });
    }
    expect(decorLock(TOWER, furn(TOWER, 'deck:railing-2'))).toEqual({ ...fixed, reason: 'O guarda-corpo é fixo' });
    expect(decorLock(TOWER, furn(TOWER, 'deck:outdoorSofa-0'))).toEqual({ movable: true, removable: true });
    // Nem o JSON salvo tira ou move.
    const ov = decor({
      removed: ['hall:stairs-0', 'deck:stairHouse-0', 'deck:railing-0', 'well-1:railing-1'].map((id) => ({ id, type: furn(TOWER, id).type })),
      moved: { 'deck:railing-1': { type: 'railing', roomId: 'deck', dx: 4, dz: 4, rot: 0 }, 'room-1:stairs-0': { type: 'stairs', roomId: 'room-1', dx: 3, dz: 5, rot: 0 } },
    });
    expect(JSON.stringify(applyDecor(TOWER, ov))).toBe(JSON.stringify(TOWER));
  });

  it('rótulos PT-BR dos tipos novos', () => {
    expect(['stairs', 'stairHouse', 'railing', 'barCounter', 'parasol', 'planter'].map((t) => furnitureLabel(t as FurnitureType))).toEqual([
      'Escada',
      'Casinha da escada',
      'Guarda-corpo',
      'Balcão de bar',
      'Guarda-sol',
      'Floreira',
    ]);
    const outdoor = DECOR_CATALOG.find((c) => c.id === 'garden')!.items.map((i) => i.type);
    expect(outdoor).toEqual(expect.arrayContaining(['parasol', 'planter', 'barCounter']));
    // Escada, casinha e guarda-corpo não se adicionam.
    const all = DECOR_CATALOG.flatMap((c) => c.items.map((i) => i.type));
    for (const t of ['stairs', 'stairHouse', 'railing'] as const) expect(all).not.toContain(t);
  });
});

describe('andares: checkPlacement', () => {
  const none = new Set<string>();

  it('nenhum móvel gerado é recusado onde está, em nenhum andar', () => {
    let checked = 0;
    for (const f of TOWER.furniture) {
      if (!decorLock(TOWER, f).movable) continue;
      expect(checkPlacement(TOWER, f, ignoreOf(TOWER, f.id)), f.id).toBeNull();
      checked++;
    }
    expect(checked).toBe(5);
  });

  it('catálogo externo: guarda-sol, floreira e balcão na laje, no terraço e no jardim; dentro do prédio não', () => {
    expect(checkPlacement(TOWER, towerSpec('parasol', 6.5, 4.5, 2), none)).toBeNull();
    expect(checkPlacement(TOWER, towerSpec('planter', 10, 4.5, 2), none)).toBeNull();
    expect(checkPlacement(TOWER, towerSpec('barCounter', 6, 4.5, 2), none)).toBeNull();
    expect(checkPlacement(TOWER, towerSpec('barCounter', 14.7, 4, 0, Math.PI / 2), none)).toBeNull();
    expect(checkPlacement(TOWER, towerSpec('parasol', -2, 4, 0), none)).toBeNull();
    for (const level of [0, 1]) {
      for (const type of ['parasol', 'planter', 'barCounter'] as const) {
        expect(checkPlacement(TOWER, towerSpec(type, 2.5, 3, level), none), `${type} no andar ${level}`).toBe('Só em área externa');
      }
    }
    // O resto do catálogo também vale na laje (como no terraço do jardim), menos o que é só do jardim.
    expect(checkPlacement(TOWER, towerSpec('outdoorSofa', 8.5, 4.5, 2), none)).toBeNull();
    expect(checkPlacement(TOWER, towerSpec('tree', 8.5, 4.5, 2), none)).toBe('Só no jardim');
  });

  it('laje fora do deque, fora do prédio e vão da escada', () => {
    expect(checkPlacement(TOWER, towerSpec('plantSmall', 2, 4, 2), none)).toBe('Fora do deque');
    expect(checkPlacement(TOWER, towerSpec('plantSmall', -2, 4, 1), none)).toBe('Fora do prédio');
    expect(checkPlacement(TOWER, towerSpec('plantSmall', -20, 4, 0), none)).toBe('Fora do terreno');
    expect(checkPlacement(TOWER, towerSpec('plantLarge', 8, 2, 1), none)).toBe('No vão da escada');
    // Quem não bloqueia também não fica pendurado no vão; afastado dele, pode.
    expect(checkPlacement(TOWER, towerSpec('rug', 6.5, 3.4, 1), none)).toBe('No vão da escada');
    expect(checkPlacement(TOWER, towerSpec('rug', 6.5, 3.6, 1), none)).toBeNull();
    // A pegada do guarda-sol não passa da borda do deque.
    expect(checkPlacement(TOWER, towerSpec('parasol', 5, 4.5, 2), none)).toBe('Passa da borda da sala');
  });

  it('colisões só com móveis e paredes do mesmo andar', () => {
    const fridge = furn(TOWER, 'hall:fridge-0');
    expect(checkPlacement(TOWER, towerSpec('plantLarge', fridge.x, fridge.z, 0), none)).toBe('Ocupado por geladeira');
    expect(checkPlacement(TOWER, towerSpec('plantLarge', fridge.x, fridge.z, 1), none)).toBeNull();
    // Divisória só existe no térreo.
    expect(checkPlacement(TOWER, towerSpec('bookshelf', 9.5, 6.5, 0), none)).toBe('Atravessa a parede');
    expect(checkPlacement(TOWER, towerSpec('bookshelf', 9.5, 6.5, 1), none)).toBeNull();
    // Escada inteira no térreo; no 1º andar só o lance B ocupa a pista norte.
    expect(checkPlacement(TOWER, towerSpec('plantSmall', 8, 0.6, 0), none)).toBe('Ocupado por escada');
    expect(checkPlacement(TOWER, towerSpec('plantSmall', 8, 0.6, 1), none)).toBe('Ocupado por escada');
    expect(checkPlacement(TOWER, towerSpec('plantSmall', 8, 0.6, 2), none)).toBe('Ocupado por casinha da escada');
    expect(checkPlacement(TOWER, towerSpec('plantSmall', 12.8, 4, 2), none)).toBe('Ocupado por guarda-corpo');
    // Sofá e assentos do 1º andar não contam no térreo.
    const seat = linked(TOWER, 'room-1:sofa-0')[0];
    expect(checkPlacement(TOWER, towerSpec('plantSmall', seat.x, seat.z, 1), none)).toBe('Ocupado por sofá');
    const [ax, az] = seat.approach!;
    expect(checkPlacement(TOWER, towerSpec('plantSmall', ax, az, 1), none)).toBe('Bloqueia o acesso a sofá');
    // No térreo, no mesmo XZ, quem ocupa é a estante.
    expect(checkPlacement(TOWER, towerSpec('plantSmall', ax, az, 0), none)).toBe('Ocupado por estante');
    expect(checkPlacement(TOWER, towerSpec('plantSmall', seat.x, seat.z, 0), none)).toBeNull();
  });

  it('patamar de cada lance fica livre no andar dele', () => {
    expect(checkPlacement(TOWER, towerSpec('plantSmall', 4.5, 2.04, 0), none)).toBe('Bloqueia a escada');
    expect(checkPlacement(TOWER, towerSpec('plantSmall', 11.75, 1.4, 1), none)).toBe('Bloqueia a escada');
    expect(checkPlacement(TOWER, towerSpec('plantSmall', 4.5, 0.74, 2), none)).toBe('Bloqueia a escada');
    // O mesmo XZ em outro andar não é patamar.
    expect(checkPlacement(TOWER, towerSpec('plantSmall', 4.5, 2.04, 1), none)).toBeNull();
    // Tapete não bloqueia: pode ficar no patamar.
    expect(checkPlacement(TOWER, towerSpec('rug', 3.2, 2.04, 0), none)).toBeNull();
  });

  it('arrastar o sofá do 1º andar: não avança sobre o vão', () => {
    const sofa = furn(TOWER, 'room-1:sofa-0');
    const ign = ignoreOf(TOWER, sofa.id);
    expect(checkPlacement(TOWER, posedAt(TOWER, sofa, 8, 3, Math.PI), ign)).toBe('No vão da escada');
    expect(checkPlacement(TOWER, posedAt(TOWER, sofa, 6.5, 4.5, 0), ign)).toBeNull();
    // posedAt procura a sala no andar do móvel.
    expect(posedAt(TOWER, sofa, 6.5, 4.5, 0).roomId).toBe('room-1');
  });

  it('ponto de uso de item novo não fica no ar: o lado aberto do vão conta como obstáculo', () => {
    // Bebedouro de frente para o lado aberto do vão (sem guarda-corpo, é o patamar): o ponto em pé gira para fora.
    const cooler = towerSpec('waterCooler', 11.725, 2.04, 1, -Math.PI / 2, 'user:agua');
    const [s] = spotsForFurniture(TOWER, cooler);
    expect(roomAt(TOWER, s.x, s.z, 1)).toMatchObject({ id: 'room-1' });
    expect(levelOf(s)).toBe(1);
    // A posição em si tampa o patamar do lance A.
    expect(checkPlacement(TOWER, cooler, none)).toBe('Bloqueia a escada');
  });
});

describe('andares: applyDecor, spots e alcance', () => {
  it('reaplicar a posição atual de todo móvel não muda a planta', () => {
    const ov = emptyDecor();
    for (const f of TOWER.furniture) {
      if (!decorLock(TOWER, f).movable) continue;
      ov.moved[f.id] = toPlacement(TOWER, f)!;
    }
    expect(ov.moved['room-1:sofa-0'].roomId).toBe('room-1');
    expect(ov.moved['deck:planter-0'].roomId).toBe('deck');
    expect(JSON.stringify(applyDecor(TOWER, ov))).toBe(JSON.stringify(TOWER));
  });

  it('mover no próprio andar leva os assentos junto; sala de outro andar ou vão são ignorados', () => {
    const sofa = furn(TOWER, 'room-1:sofa-0');
    const plan = applyDecor(TOWER, decor({ moved: { [sofa.id]: placement(TOWER, 'sofa', 'room-1', 6.5, 4.5, 0) } }));
    const after = furn(plan, sofa.id);
    expect([after.x, after.z, after.roomId, levelOf(after)]).toEqual([6.5, 4.5, 'room-1', 1]);
    for (const s of linked(plan, sofa.id)) {
      expect(levelOf(s)).toBe(1);
      expect(s.roomId).toBe('room-1');
    }
    for (const roomId of ['hall', 'deck', 'well-1']) {
      const moved = applyDecor(TOWER, decor({ moved: { [sofa.id]: placement(TOWER, 'sofa', roomId, 6.5, 4.5, 0) } }));
      expect(JSON.stringify(moved), roomId).toBe(JSON.stringify(TOWER));
    }
  });

  it('item adicionado herda o andar da sala; na laje os assentos viram lugar da laje', () => {
    const ov = decor({
      added: [
        { id: 'user:guarda-sol', type: 'parasol', roomId: 'deck', dx: 2.5, dz: 4.5, rot: 0 },
        { id: 'user:sofa-laje', type: 'outdoorSofa', roomId: 'deck', dx: 4.5, dz: 4.5, rot: 0 },
        { id: 'user:bar', type: 'barCounter', roomId: 'deck', dx: 2, dz: 2.6, rot: 0 },
        { id: 'user:bar-terreo', type: 'barCounter', roomId: 'yard', dx: 1.5, dz: 2, rot: Math.PI / 2 },
        { id: 'user:no-vao', type: 'plantSmall', roomId: 'well-1', dx: 1, dz: 0.5, rot: 0 },
        { id: 'user:poltrona', type: 'armchair', roomId: 'room-1', dx: 10, dz: 6, rot: 0 },
      ],
    });
    const plan = applyDecor(TOWER, ov);
    expect(plan.furniture.some((f) => f.id === 'user:no-vao')).toBe(false);
    expect([levelOf(furn(plan, 'user:guarda-sol')), furn(plan, 'user:guarda-sol').roomId]).toEqual([2, 'deck']);
    expect(levelOf(furn(plan, 'user:poltrona'))).toBe(1);
    expect(levelOf(furn(plan, 'user:bar-terreo'))).toBe(0);
    expect(furn(plan, 'user:bar-terreo').level).toBeUndefined();

    const seats = linked(plan, 'user:sofa-laje');
    expect(seats.map((s) => [s.kind, s.pose, s.group, levelOf(s)])).toEqual(Array(3).fill(['rooftopSeat', 'sit', 'user:sofa-laje', 2]));
    const bar = linked(plan, 'user:bar');
    expect(bar.map((s) => [s.kind, s.pose, s.group, levelOf(s)])).toEqual(Array(3).fill(['rooftopBar', 'stand', 'user:bar', 2]));
    const counter = furn(plan, 'user:bar');
    // Em pé do lado de fora do balcão, olhando para ele.
    for (const s of bar) expect(Math.sin(s.rot) * (counter.x - s.x) + Math.cos(s.rot) * (counter.z - s.z)).toBeGreaterThan(0);
    // Balcão fora da laje é só decoração; poltrona do 1º andar continua poltrona.
    expect(linked(plan, 'user:bar-terreo')).toEqual([]);
    expect(linked(plan, 'user:poltrona').map((s) => [s.kind, levelOf(s)])).toEqual([['armchair', 1]]);
  });

  it('sofá gerado da laje tem lugares da laje; o approach só esbarra no próprio andar', () => {
    expect(linked(TOWER, 'deck:outdoorSofa-0').map((s) => s.kind)).toEqual(['rooftopSeat', 'rooftopSeat', 'rooftopSeat']);
    const sofa = furn(TOWER, 'room-1:sofa-0');
    const upstairs = spotsForFurniture(TOWER, sofa).map((s) => s.approach);
    const noShelf: FloorPlan = { ...TOWER, furniture: TOWER.furniture.filter((f) => f.id !== 'hall:bookshelf-0') };
    expect(spotsForFurniture(noShelf, sofa).map((s) => s.approach)).toEqual(upstairs);
    // O mesmo sofá no térreo tem a estante na frente: o approach muda.
    const downstairs = spotsForFurniture(TOWER, { ...sofa, level: undefined, roomId: 'hall' }).map((s) => s.approach);
    expect(downstairs).not.toEqual(upstairs);
  });

  it('makeAddedSpec e toPlacement no andar', () => {
    const g = towerSpec('plantSmall', 6, 5, 2, 0, 'user:p');
    expect([g.roomId, g.level]).toEqual(['deck', 2]);
    expect(toPlacement(TOWER, g)).toEqual({ type: 'plantSmall', roomId: 'deck', dx: 2, dz: 5, rot: 0 });
    expect(toPlacement(TOWER, towerSpec('plantSmall', 2, 5, 2))).toBeNull();
    const ground = towerSpec('plantSmall', 6, 5, 0);
    expect(ground.roomId).toBe('hall');
    expect('level' in ground).toBe(false);
  });

  it('tudo alcançável subindo pela escada; fechar o patamar do lance B isola a laje', () => {
    expect(unreachableSpots(TOWER)).toEqual([]);
    const blocked = applyDecor(TOWER, decor({ added: [{ id: 'user:cabine', type: 'phoneBooth', roomId: 'room-1', dx: 12.3, dz: 1.0, rot: 0 }] }));
    const bad = unreachableSpots(blocked);
    const deckSpots = blocked.spots.filter((s) => levelOf(s) === 2).map((s) => s.id);
    expect(deckSpots.length).toBeGreaterThan(0);
    expect([...bad].sort()).toEqual([...deckSpots].sort());
  });
});

// ─── Andares na planta real ──────────────────────────────────────────────────

const REAL = buildFloorPlan(prodLikeInput());
const REAL_LEVELS = (REAL.levels?.length ?? 0) > 1;

describe.skipIf(!REAL_LEVELS)('andares na planta real', () => {
  const none = new Set<string>();
  const kindsOn = (level: number): string[] => roomInfos(REAL, level).map((r) => r.kind);

  it('salas por andar: estúdio e auditório no 1º andar, laje com o deque e o heliponto, vão fora da lista', () => {
    expect(REAL.levels!.map((l) => l.kind)).toEqual(['floor', 'floor', 'roof']);
    expect(kindsOn(0)).not.toContain('studio');
    expect(kindsOn(0)).not.toContain('auditorium');
    expect(kindsOn(1)).toEqual(expect.arrayContaining(['studio', 'auditorium']));
    for (const r of roomInfos(REAL, 1)) expect(r.id === 'studio' || r.id === 'auditorium' || r.id === 'ceo' || /-1(-\d+)?$/.test(r.id), r.id).toBe(true);
    const roof = roomInfos(REAL, 2);
    expect(roof.map((r) => [r.id, r.kind, r.outdoor])).toEqual([
      ['rooftop', 'rooftop', true],
      ['helipad', 'rooftop', true],
    ]);
    // Cada sala editável aparece na lista de um andar só; vão e corredor em nenhuma.
    const perLevel = REAL.levels!.flatMap((l) => roomInfos(REAL, l.index).map((r) => r.id));
    expect([...perLevel].sort()).toEqual(roomInfos(REAL).map((r) => r.id).sort());
    expect(roomInfos(REAL).some((r) => r.kind === 'stairwell' || r.kind === 'corridor')).toBe(false);
  });

  it('salas que mudaram: Diretoria no 1º andar, suíte do supervisor e reunião geral no térreo (lista, rótulos e travas)', () => {
    const info = (level: number, id: string) => roomInfos(REAL, level).find((r) => r.id === id);
    expect(info(1, 'ceo')).toEqual({ id: 'ceo', label: 'Diretoria', kind: 'ceo', paint: '#6B8F5E', floor: 'woodDark', outdoor: false });
    expect(info(0, 'coo')).toEqual({ id: 'coo', label: 'Gestão', kind: 'coo', paint: '#6B8F5E', floor: 'woodDark', outdoor: false });
    expect(info(0, 'ceo')).toBeUndefined();
    expect(info(1, 'coo')).toBeUndefined();
    // Mesmo retângulo, um em cima do outro: o piso clicado decide pelo andar em vista.
    const r = REAL.rooms.find((x) => x.id === 'ceo')!.rect;
    const [cx, cz] = [r.x + r.w / 2, r.z + r.d / 2];
    expect((roomAt(REAL, cx, cz, 1) as RoomSpec).id).toBe('ceo');
    expect((roomAt(REAL, cx, cz, 0) as RoomSpec).id).toBe('coo');

    const nameOf = (id: string) => (id === CEO_ID ? 'Diretora Teste' : id === 'sup' ? 'Orion' : '?');
    const desk = (roomId: string) => REAL.furniture.find((f) => f.roomId === roomId && f.type === 'ceoDesk')!;
    expect(decorLock(REAL, desk('ceo'), nameOf)).toEqual({ movable: true, removable: false, reason: 'Mesa de Diretora Teste: dá para mover, não remover' });
    expect(decorLock(REAL, desk('coo'), nameOf)).toEqual({ movable: true, removable: false, reason: 'Mesa de Orion: dá para mover, não remover' });
    for (const roomId of ['ceo', 'coo']) {
      for (const f of REAL.furniture.filter((x) => x.roomId === roomId && (x.type === 'execChair' || x.type === 'meetingChair'))) {
        expect(decorLock(REAL, f).reason, f.id).toBe('Acompanha a mesa');
      }
      const partition = REAL.walls.find((w) => w.id === `${roomId}-partition`)!;
      expect(levelOf(partition), roomId).toBe(roomId === 'ceo' ? 1 : 0);
    }

    // Reunião geral: telão na parede, cadeiras presas à mesa, mesa move mas não sai.
    const inMeeting = REAL.furniture.filter((f) => f.roomId === 'meeting');
    const tv = inMeeting.find((f) => f.type === 'tvScreen')!;
    expect(tv.size?.w).toBeGreaterThan(5);
    expect(decorLock(REAL, tv)).toEqual({ movable: false, removable: false, reason: 'Preso na parede' });
    const table = inMeeting.find((f) => f.type === 'meetingTable')!;
    expect(decorLock(REAL, table)).toEqual({ movable: true, removable: false, reason: 'Mesa da reunião geral: dá para mover, não remover' });
    const chairs = inMeeting.filter((f) => f.type === 'execChair');
    expect(chairs.length).toBe(REAL.spots.filter((s) => s.roomId === 'meeting' && s.kind === 'meeting').length);
    for (const c of chairs) expect(decorLock(REAL, c).reason, c.id).toBe('Acompanha a mesa');
    // Nem o JSON salvo remove a mesa; movida, leva cadeiras e lugares junto.
    expect(JSON.stringify(applyDecor(REAL, decor({ removed: [{ id: table.id, type: 'meetingTable' }] })))).toBe(JSON.stringify(REAL));
    const moved = applyDecor(REAL, decor({ moved: { [table.id]: placement(REAL, 'meetingTable', 'meeting', table.x, table.z + 0.25, table.rot) } }));
    for (const c of chairs) expectRigid(table, furn(moved, table.id), c, furn(moved, c.id));
    // Cadeira executiva nova na sala de reunião vira lugar de reunião; fora dela, nenhum.
    const room0 = REAL.rooms.find((x) => x.id === 'meeting')!;
    const added = makeAddedSpec(REAL, 'execChair', 'user:exec', room0.rect.x + 1.0, room0.rect.z + 1.0, 0);
    expect(spotsForFurniture(REAL, added).map((s) => [s.kind, s.group])).toEqual([['meeting', 'meeting']]);
    expect(spotsForFurniture(REAL, makeAddedSpec(REAL, 'execChair', 'user:exec2', cx, cz, 0, 1))).toEqual([]);
  });

  it('escada, casinha e guarda-corpo travados; nada entra no vão da escada', () => {
    const fixed = REAL.furniture.filter((f) => f.type === 'stairs' || f.type === 'stairHouse' || f.type === 'railing');
    expect(fixed.some((f) => f.type === 'stairs')).toBe(true);
    expect(fixed.some((f) => f.type === 'stairHouse')).toBe(true);
    for (const f of fixed) expect(decorLock(REAL, f), f.id).toMatchObject({ movable: false, removable: false });
    const wells = REAL.rooms.filter((r) => r.kind === 'stairwell');
    expect(wells.length).toBeGreaterThan(0);
    let tried = 0;
    for (const w of wells) {
      for (let x = w.rect.x + 0.25; x < w.rect.x + w.rect.w; x += 0.5) {
        for (let z = w.rect.z + 0.25; z < w.rect.z + w.rect.d; z += 0.5) {
          for (const type of ['plantSmall', 'rug', 'sofa', 'armchair'] as const) {
            expect(checkPlacement(REAL, makeAddedSpec(REAL, type, 'user:vao', x, z, 0, levelOf(w)), none), `${type} em (${x}, ${z})`).toBe('No vão da escada');
            tried++;
          }
        }
      }
    }
    expect(tried).toBeGreaterThan(8);
  });

  it('patamar de cada lance fica livre', () => {
    for (const s of REAL.stairs ?? []) {
      for (const [level, [x, z]] of [[s.lower, s.bottom], [s.upper, s.top]] as const) {
        expect(['Bloqueia a escada', 'Bloqueia a porta'], `${s.id} no andar ${level}`).toContain(checkPlacement(REAL, makeAddedSpec(REAL, 'plantSmall', 'user:patamar', x, z, 0, level), none));
      }
    }
  });

  it('catálogo externo na laje: guarda-sol, floreira e balcão cabem no deque e ficam alcançáveis', () => {
    const deck = REAL.rooms.find((r) => r.kind === 'rooftop')!;
    const level = levelOf(deck);
    const placed: Array<DecorOverrides['added'][number]> = [];
    let taken: FloorPlan = REAL;
    for (const type of ['parasol', 'planter', 'barCounter'] as const) {
      let found: FurnitureSpec | null = null;
      for (let x = deck.rect.x + 0.5; x < deck.rect.x + deck.rect.w && !found; x += 0.25) {
        for (let z = deck.rect.z + 0.5; z < deck.rect.z + deck.rect.d && !found; z += 0.25) {
          for (const rot of [0, Math.PI / 2]) {
            const g = makeAddedSpec(taken, type, `user:${type}`, x, z, rot, level);
            if (checkPlacement(taken, g, none) === null) {
              found = g;
              break;
            }
          }
        }
      }
      expect(found, type).not.toBeNull();
      placed.push({ id: found!.id, ...toPlacement(taken, found!)! });
      taken = applyDecor(REAL, decor({ added: placed }));
    }
    for (const a of placed) {
      const f = furn(taken, a.id);
      expect([f.roomId, levelOf(f)], a.id).toEqual([deck.id, level]);
    }
    expect(linked(taken, 'user:barCounter').map((s) => [s.kind, levelOf(s)])).toEqual(Array(3).fill(['rooftopBar', level]));
    expect(unreachableSpots(taken)).toEqual([]);
    // Dentro do prédio, não.
    const lounge1 = REAL.rooms.find((r) => r.kind === 'lounge' && levelOf(r) === 1)!;
    const c = makeAddedSpec(REAL, 'parasol', 'user:dentro', lounge1.rect.x + lounge1.rect.w / 2, lounge1.rect.z + lounge1.rect.d - 2, 0, 1);
    expect(checkPlacement(REAL, c, none)).toBe('Só em área externa');
  });

  it('móveis gerados de todos os andares: válidos onde estão e no andar da própria sala', () => {
    const roomLevel = new Map(REAL.rooms.map((r) => [r.id, levelOf(r)]));
    for (const f of REAL.furniture) {
      if (f.roomId !== 'site') expect(levelOf(f), f.id).toBe(roomLevel.get(f.roomId));
      if (decorLock(REAL, f).movable) expect(checkPlacement(REAL, f, ignoreOf(REAL, f.id)), f.id).toBeNull();
    }
  });

  /** A planta com o móvel na pose, sem validação (para conferir o que a recusa evita). */
  const forced = (plan: FloorPlan, f: FurnitureSpec): FloorPlan => ({ ...plan, furniture: [...plan.furniture.filter((x) => x.id !== f.id), f] });

  it('laje: balcão que fecha o bolsão entre a casinha e o guarda-corpo é recusado; mais ao sul passa', () => {
    const deck = REAL.rooms.find((r) => r.kind === 'rooftop')!;
    const top = (REAL.stairs ?? []).find((s) => s.upper === levelOf(deck))!.top;
    // Logo ao sul do patamar, de guarda-corpo a casinha: quem sobe não sai mais do bolsão.
    const seal = makeAddedSpec(REAL, 'barCounter', 'user:bar', deck.rect.x + 1.5, top[1] + 1.0, 0, levelOf(deck));
    expect(checkPlacement(REAL, seal, none)).toBe('Fecha o caminho da escada');
    expect(unreachableSpots(forced(REAL, seal)).length).toBeGreaterThan(0);
    // Mais ao sul, na mesma faixa junto ao guarda-corpo oeste, há onde ele caiba sem fechar nada.
    let ok: FurnitureSpec | null = null;
    for (let z = top[1] + 2; z < deck.rect.z + deck.rect.d - 0.5 && !ok; z += 0.25) {
      const f = makeAddedSpec(REAL, 'barCounter', 'user:bar', deck.rect.x + 1.5, z, 0, levelOf(deck));
      if (checkPlacement(REAL, f, none) === null) ok = f;
    }
    expect(ok).not.toBeNull();
    expect(unreachableSpots(forced(REAL, ok!))).toEqual([]);
  });

  it('recusa "Fecha o caminho da escada" só quando fecharia de fato (1º andar e térreo, varredura)', () => {
    const cases: Array<{ level: number; roomId: string; type: FurnitureType }> = [
      { level: 1, roomId: 'lounge-1', type: 'sofa' },
      { level: 0, roomId: 'lounge', type: 'bookshelf' },
    ];
    let refused = 0;
    for (const { level, roomId, type } of cases) {
      const r = REAL.rooms.find((x) => x.id === roomId && levelOf(x) === level)!;
      expect(r, roomId).toBeDefined();
      let accepted = 0;
      let cut = 0;
      for (let x = r.rect.x + 0.5; x < r.rect.x + r.rect.w; x += 0.5) {
        for (let z = r.rect.z + 0.5; z < r.rect.z + r.rect.d; z += 0.5) {
          for (const rot of [0, Math.PI / 2]) {
            const f = makeAddedSpec(REAL, type, `user:${type}`, x, z, rot, level);
            const why = checkPlacement(REAL, f, none);
            if (why === 'Fecha o caminho da escada') {
              refused++;
              // Forçado, deixaria lugar de cima (ou do próprio andar) sem caminho.
              if (cut++ % 4 === 0) expect(unreachableSpots(forced(REAL, f)).length, `${type} em (${x}, ${z}) rot ${rot}`).toBeGreaterThan(0);
            } else if (why === null && accepted++ % 100 === 0) {
              expect(unreachableSpots(forced(REAL, f)), `${type} em (${x}, ${z}) rot ${rot}`).toEqual([]);
            }
          }
        }
      }
      expect(accepted, roomId).toBeGreaterThan(0);
    }
    expect(refused).toBeGreaterThan(0);
  });

  it('heliponto: helicóptero, área de pouso e biruta fixos e fora do catálogo; nada do catálogo na área de pouso', () => {
    const pad = REAL.rooms.find((r) => r.id === HELIPAD_ROOM)!;
    const level = levelOf(pad);
    expect(level).toBe(2);
    const fixed = REAL.furniture.filter((f) => f.type === 'helicopter' || f.type === 'helipadMarking' || f.type === 'windsock');
    expect(fixed.map((f) => f.type).sort()).toEqual(['helicopter', 'helipadMarking', 'windsock']);
    for (const f of fixed) expect(decorLock(REAL, f), f.id).toEqual({ movable: false, removable: false, reason: 'O heliponto é fixo' });
    const all = DECOR_CATALOG.flatMap((c) => c.items.map((i) => i.type));
    for (const t of ['helicopter', 'helipadMarking', 'windsock'] as const) expect(all).not.toContain(t);
    expect((['helicopter', 'helipadMarking', 'windsock'] as const).map((t) => furnitureLabel(t))).toEqual(['Helicóptero', 'Área de pouso', 'Biruta']);
    // Nem o JSON salvo move ou remove.
    const ov = decor({
      removed: fixed.map((f) => ({ id: f.id, type: f.type })),
      moved: Object.fromEntries(fixed.map((f) => [f.id, placement(REAL, f.type, pad.id, f.x + 1, f.z + 1, f.rot)])),
    });
    expect(JSON.stringify(applyDecor(REAL, ov))).toBe(JSON.stringify(REAL));

    // Área de pouso: nada do catálogo em cima (nem tapete ou cadeira, que não bloqueiam), nem passando da borda.
    const marking = fixed.find((f) => f.type === 'helipadMarking')!;
    const half = (marking.size?.w ?? FURNITURE_SIZES.helipadMarking.w) / 2;
    for (const type of ['planter', 'outdoorSofa', 'rug', 'diningChair', 'groundLight', 'parasol'] as const) {
      const f = makeAddedSpec(REAL, type, `user:${type}`, marking.x + 4, marking.z - 4, 0, level);
      expect(checkPlacement(REAL, f, none), type).toBe('Na área de pouso do heliponto');
    }
    expect(checkPlacement(REAL, makeAddedSpec(REAL, 'planter', 'user:borda', marking.x, marking.z + half + 0.1, 0, level), none)).toBe('Na área de pouso do heliponto');
    // Na faixa ao sul da área de pouso, uma floreira cabe e tudo continua alcançável.
    let ok: FurnitureSpec | null = null;
    for (let x = pad.rect.x + 1; x < pad.rect.x + pad.rect.w - 1 && !ok; x += 0.25) {
      const f = makeAddedSpec(REAL, 'planter', 'user:fora', x, pad.rect.z + pad.rect.d - 0.6, Math.PI, level);
      if (checkPlacement(REAL, f, none) === null) ok = f;
    }
    expect(ok).not.toBeNull();
    expect((roomAt(REAL, ok!.x, ok!.z, level) as RoomSpec).id).toBe(HELIPAD_ROOM);
    expect(unreachableSpots(forced(REAL, ok!))).toEqual([]);
    // Fechar o portão do deque (sofá externo atravessado nele) deixa o heliponto sem caminho: recusado.
    const deck = REAL.rooms.find((r) => r.id === 'rooftop')!;
    const gate = makeAddedSpec(REAL, 'outdoorSofa', 'user:portao', deck.rect.x + 0.55, deck.rect.z + 6.9, Math.PI / 2, level);
    expect(checkPlacement(REAL, gate, none)).toBe('Fecha o caminho da escada');
    expect(unreachableSpots(forced(REAL, gate)).some((id) => REAL.spots.find((x) => x.id === id)?.roomId === HELIPAD_ROOM)).toBe(true);
  });
});
