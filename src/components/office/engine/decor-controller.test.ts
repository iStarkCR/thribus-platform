import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorldHandles } from './contracts';
import { applyDecor, emptyDecor } from './decor';
import { createDecorController, type DecorController, type DecorSceneRef } from './decor-controller';
import { buildFloorPlan } from './layout';
import { hashString } from './palette';
import type { DecorOverrides, DecorRoomInfo, DecorSelection, DecorState, FloorPlan, FurnitureSpec, OfficeAgent, OfficeInput, RoomSpec } from './types';
import { copyId, lookId } from './world';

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
    ],
    agents: [
      agent('ag-sup', 'Orion', 'sec-prod', { isSupervisor: true }),
      agent('ag-p1', 'Atlas', 'sec-prod'),
      agent('ag-p2', 'Hydra', 'sec-prod'),
      agent('ag-v1', 'Carina', 'sec-vendas'),
    ],
  };
}

const BASE = buildFloorPlan(input());

function find(plan: FloorPlan, pred: (f: FurnitureSpec) => boolean, what: string): FurnitureSpec {
  const f = plan.furniture.find(pred);
  if (!f) throw new Error(`sem ${what} na planta`);
  return f;
}

// ─── DOM/mundo falsos (ambiente node) ────────────────────────────────────────

const W = 800;
const H = 600;

interface FakeEvent {
  target: unknown;
  pointerId: number;
  isPrimary: boolean;
  button: number;
  buttons: number;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  pointerType: string;
  clientX: number;
  clientY: number;
  preventDefault: ReturnType<typeof vi.fn>;
  stopPropagation: ReturnType<typeof vi.fn>;
}

interface Harness {
  ctl: DecorController;
  items: {
    pick: ReturnType<typeof vi.fn>;
    add: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
    has: ReturnType<typeof vi.fn>;
    setHighlight: ReturnType<typeof vi.fn>;
    setGhost: ReturnType<typeof vi.fn>;
  };
  /** Id que o pick devolve (o móvel "sob o cursor"). */
  under: { id: string | null };
  /** Cena ligada: o teste troca level/elevation como o engine faz ao mudar de andar. */
  scene: DecorSceneRef;
  sel: () => DecorSelection | null | undefined;
  room: () => DecorRoomInfo | null | undefined;
  state: () => DecorState | undefined;
  fire(type: string, over?: Partial<FakeEvent>): FakeEvent;
}

/** Câmera olhando reto para baixo: o centro da tela cai em (x, z). */
function cameraOver(x: number, z: number): THREE.PerspectiveCamera {
  const cam = new THREE.PerspectiveCamera(50, W / H, 0.1, 500);
  cam.position.set(x, 30, z + 0.001);
  cam.lookAt(x, 0, z);
  cam.updateMatrixWorld();
  return cam;
}

interface SceneOpts {
  base?: FloorPlan;
  level?: number;
  elevation?: number;
}

function harness(initial: DecorOverrides = emptyDecor(), camera = cameraOver(0, 0), opts: SceneOpts = {}): Harness {
  const handlers = new Map<string, Array<(e: unknown) => void>>();
  const container = {
    addEventListener: (type: string, h: (e: unknown) => void) => {
      handlers.set(type, [...(handlers.get(type) ?? []), h]);
    },
    removeEventListener: () => {},
  };
  const canvas = {
    style: { cursor: '' },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: W, height: H }),
    setPointerCapture: () => {},
    hasPointerCapture: () => false,
    releasePointerCapture: () => {},
    focus: () => {},
  };
  const under = { id: null as string | null };
  const items = {
    pick: vi.fn(() => under.id),
    add: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    has: vi.fn(() => true),
    setHighlight: vi.fn(),
    setGhost: vi.fn(),
  };
  const world = { items, restyleRooms: vi.fn(() => true) } as unknown as WorldHandles;
  let sel: DecorSelection | null | undefined;
  let room: DecorRoomInfo | null | undefined;
  let state: DecorState | undefined;
  const ctl = createDecorController(
    {
      container: container as unknown as HTMLElement,
      canvas: canvas as unknown as HTMLCanvasElement,
      camera,
      cb: {
        onDecorSelect: (s) => {
          sel = s;
        },
        onDecorRoom: (r) => {
          room = r;
        },
        onDecorState: (s) => {
          state = s;
        },
      },
      agentName: () => 'Colaborador',
      markShadowDirty: () => {},
    },
    initial,
  );
  const base = opts.base ?? BASE;
  const scene: DecorSceneRef = { basePlan: base, plan: applyDecor(base, initial), world, level: opts.level ?? 0, elevation: opts.elevation ?? 0 };
  ctl.bind(scene);
  return {
    ctl,
    items,
    under,
    scene,
    sel: () => sel,
    room: () => room,
    state: () => state,
    fire(type, over = {}) {
      const e: FakeEvent = {
        target: canvas,
        pointerId: 1,
        isPrimary: true,
        button: 0,
        buttons: type === 'pointerup' || type === 'click' ? 0 : 1,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        pointerType: 'mouse',
        clientX: W / 2,
        clientY: H / 2,
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        ...over,
      };
      for (const h of handlers.get(type) ?? []) h(e);
      return e;
    },
  };
}

/** Clique simples (pointerdown + pointerup + click) sobre o que `under` aponta. */
function click(h: Harness, id: string | null): void {
  h.under.id = id;
  h.fire('pointerdown');
  h.fire('pointerup');
  h.fire('click');
}

let live: Harness[] = [];

function make(initial?: DecorOverrides, camera?: THREE.PerspectiveCamera, opts?: SceneOpts): Harness {
  const h = harness(initial, camera, opts);
  live.push(h);
  return h;
}

beforeEach(() => {
  // showFlash usa window.setTimeout; no node o global basta.
  vi.stubGlobal('window', globalThis);
});

afterEach(() => {
  for (const h of live) h.ctl.dispose();
  live = [];
  vi.unstubAllGlobals();
});

const SOFA = find(BASE, (f) => f.type === 'sofa' && !f.size && !f.label, 'sofá');
const MEETING_TABLE = find(BASE, (f) => f.type === 'meetingTable', 'mesa de reunião');
const ISLAND = find(BASE, (f) => f.type === 'kitchenCounter' && f.size !== undefined, 'ilha da copa');
const RUG = find(BASE, (f) => f.type === 'rug' && (f.size !== undefined || f.label !== undefined), 'tapete gerado');
const PLANT = find(BASE, (f) => f.type === 'plantLarge' && f.variant === undefined, 'planta grande gerada');

// ─── Testes ──────────────────────────────────────────────────────────────────

describe('decor-controller: gestos', () => {
  it('Alt/Ctrl+arraste (giro da câmera) não vira clique: a seleção fica', () => {
    const h = make();
    click(h, SOFA.id);
    expect(h.sel()?.id).toBe(SOFA.id);

    // Giro: pointerdown com Alt não registra press; o click que o navegador manda no fim não seleciona nada.
    h.under.id = MEETING_TABLE.id;
    h.fire('pointerdown', { altKey: true });
    h.fire('pointermove', { altKey: true, clientX: W / 2 + 80 });
    h.fire('pointerup', { altKey: true, clientX: W / 2 + 80 });
    h.fire('click', { altKey: true, clientX: W / 2 + 80 });
    expect(h.sel()?.id).toBe(SOFA.id);

    h.under.id = null;
    h.fire('pointerdown', { ctrlKey: true });
    h.fire('click', { ctrlKey: true });
    expect(h.sel()?.id).toBe(SOFA.id);
  });

  it('pointerup perdido: hover sem botão depois não arrasta nem grava o móvel', () => {
    const h = make();
    h.under.id = SOFA.id;
    h.fire('pointerdown');
    // Soltou sobre um overlay (pointerup/click nunca chegam); volta ao canvas sem botão.
    h.under.id = null;
    h.fire('pointermove', { buttons: 0, clientX: W / 2 + 120, clientY: H / 2 + 40 });
    h.fire('pointermove', { buttons: 0, clientX: W / 2 + 140, clientY: H / 2 + 60 });
    expect(h.items.setGhost).not.toHaveBeenCalled();
    expect(h.ctl.session).toEqual(emptyDecor());
    expect(h.state()?.dirty).toBe(false);
  });

  it('toque sobre um móvel segue para a câmera (pinça com 2 dedos); mouse não', () => {
    const h = make();
    h.under.id = SOFA.id;
    const down = h.fire('pointerdown', { pointerType: 'touch' });
    expect(down.preventDefault).toHaveBeenCalled();
    expect(down.stopPropagation).not.toHaveBeenCalled();

    // O move que cruza o limiar começa o arraste e é engolido (a câmera não faz pan).
    const move = h.fire('pointermove', { pointerType: 'touch', clientX: W / 2 + 30 });
    expect(move.stopPropagation).toHaveBeenCalled();
    expect(h.items.setGhost).toHaveBeenCalledWith(SOFA.id, true);

    // pointerup chega à câmera para ela liberar o dedo.
    const up = h.fire('pointerup', { pointerType: 'touch', clientX: W / 2 + 30 });
    expect(up.stopPropagation).not.toHaveBeenCalled();

    const mouse = h.fire('pointerdown', { pointerId: 2 });
    expect(mouse.stopPropagation).toHaveBeenCalled();
  });

  it('2º dedo cancela o press do 1º e segue para a câmera', () => {
    const h = make();
    h.under.id = SOFA.id;
    h.fire('pointerdown', { pointerType: 'touch' });
    const second = h.fire('pointerdown', { pointerType: 'touch', pointerId: 2, isPrimary: false, clientX: W / 2 + 200 });
    expect(second.stopPropagation).not.toHaveBeenCalled();
    h.fire('pointermove', { pointerType: 'touch', clientX: W / 2 - 60 });
    expect(h.items.setGhost).not.toHaveBeenCalled();
  });
});

describe('decor-controller: duplicar', () => {
  it('seleção diz se dá para duplicar', () => {
    const h = make();
    click(h, SOFA.id);
    expect(h.sel()?.duplicable).toBe(true);
    click(h, MEETING_TABLE.id);
    expect(h.sel()?.duplicable).toBe(false);
    click(h, ISLAND.id);
    expect(h.sel()?.duplicable).toBe(false);
    click(h, RUG.id);
    expect(h.sel()?.duplicable).toBe(false);
  });

  it('item com tamanho próprio (ilha da copa) não vira cópia de tamanho padrão', () => {
    const h = make();
    click(h, ISLAND.id);
    h.ctl.duplicate();
    expect(h.ctl.session.added).toEqual([]);
    expect(h.state()?.invalid).toBe('Este item não pode ser duplicado');
  });

  it('cópia herda a aparência do original (id de aparência e variante efetiva)', () => {
    const h = make();
    click(h, PLANT.id);
    h.ctl.duplicate();
    expect(h.ctl.session.added).toHaveLength(1);
    const copy = h.ctl.session.added[0];
    expect(copy.id.startsWith('user:')).toBe(true);
    expect(lookId(copy.id)).toBe(PLANT.id);
    // Sem variante explícita, furniture.ts deriva do hash do id: a cópia grava a do original.
    expect(copy.variant).toBe(hashString(PLANT.id) % 12);
    expect(h.sel()?.id).toBe(copy.id);

    // Cópia da cópia continua com a aparência do original.
    h.ctl.duplicate();
    expect(h.ctl.session.added).toHaveLength(2);
    expect(lookId(h.ctl.session.added[1].id)).toBe(PLANT.id);
    expect(h.ctl.session.added[1].variant).toBe(copy.variant);
  });

  it('cópia de item que não bloqueia não pula a parede para a sala vizinha', () => {
    // Duas salas lado a lado (parede vertical comum, faixas de z sobrepostas).
    const rooms = BASE.rooms.filter((r) => r.kind !== 'corridor' && !r.outdoor && (r.level ?? 0) === 0);
    let pair: [RoomSpec, RoomSpec] | null = null;
    for (const a of rooms) {
      for (const b of rooms) {
        const shared = Math.min(a.rect.z + a.rect.d, b.rect.z + b.rect.d) - Math.max(a.rect.z, b.rect.z);
        if (a !== b && Math.abs(a.rect.x + a.rect.w - b.rect.x) < 0.3 && shared > 2 && a.rect.w > 6 && b.rect.w > 3) pair = [a, b];
      }
    }
    if (!pair) throw new Error('sem duas salas vizinhas na planta');
    const [a, b] = pair;
    const z = Math.max(a.rect.z, b.rect.z) + 1;
    // Tapete do catálogo encostado na parede leste da sala A: a cópia "à direita" cairia na B.
    const initial: DecorOverrides = {
      ...emptyDecor(),
      added: [{ id: 'user:rug-a', type: 'rug', roomId: a.id, dx: a.rect.w - 1.25, dz: z - a.rect.z, rot: 0, variant: 3 }],
    };
    const h = make(initial);
    click(h, 'user:rug-a');
    expect(h.sel()?.duplicable).toBe(true);
    h.ctl.duplicate();
    const copy = h.ctl.session.added.find((x) => x.id !== 'user:rug-a');
    expect(copy).toBeDefined();
    expect(copy!.roomId).toBe(a.id);
    expect(copy!.variant).toBe(3);
  });
});

describe('decor-controller: posicionar do catálogo', () => {
  it('o fantasma já é o item final (mesmo id) e fica fora da sessão até fixar', () => {
    const meeting = BASE.rooms.find((r) => r.kind === 'meeting');
    if (!meeting) throw new Error('sem sala de reunião');
    // Canto da sala, longe da mesa: tapete não bloqueia, só precisa do centro na sala.
    const x = meeting.rect.x + 1.4;
    const z = meeting.rect.z + meeting.rect.d - 1.0;
    const h = make(emptyDecor(), cameraOver(x, z));
    h.ctl.startPlacing('rug');
    expect(h.items.add).toHaveBeenCalledTimes(1);
    const ghost = h.items.add.mock.calls[0][0] as FurnitureSpec;
    expect(ghost.id.startsWith('user:')).toBe(true);
    expect(h.items.setGhost).toHaveBeenCalledWith(ghost.id, true);
    expect(h.ctl.session.added).toEqual([]);

    h.fire('pointerdown');
    h.fire('pointerup');
    h.fire('click');
    expect(h.items.remove).toHaveBeenCalledWith(ghost.id);
    expect(h.ctl.session.added.map((a) => a.id)).toEqual([ghost.id]);
    expect(h.ctl.session.added[0].variant).toBe(ghost.variant);
  });
});

// ─── Andares ─────────────────────────────────────────────────────────────────

/** Térreo e 1º andar com um sofá cada no mesmo XZ, vão da escada no 1º e deque na laje. */
function tower(): FloorPlan {
  const rect = { x: 0, z: 0, w: 10, d: 8 };
  const room = (id: string, kind: RoomSpec['kind'], label: string, r: RoomSpec['rect'], level: number, extra: Partial<RoomSpec> = {}): RoomSpec => ({
    id,
    kind,
    label,
    rect: r,
    floor: 'wood',
    accent: '#6B8F5E',
    ...(level ? { level } : {}),
    ...extra,
  });
  const sofa = (id: string, roomId: string, level: number): FurnitureSpec => ({ id, type: 'sofa', x: 5, z: 5, rot: 0, roomId, footprint: { w: 2, d: 0.85 }, ...(level ? { level } : {}) });
  return {
    bounds: rect,
    site: { x: -4, z: -4, w: 18, d: 16 },
    rooms: [
      room('hall', 'lounge', 'Salão', rect, 0),
      room('room-1', 'lounge', 'Sala do 1º andar', rect, 1),
      room('well-1', 'stairwell', 'Vão da escada', { x: 1, z: 1, w: 3, d: 1.2 }, 1),
      room('deck', 'rooftop', 'Terraço da laje', { x: 4, z: 0, w: 6, d: 8 }, 2, { floor: 'deck', outdoor: true }),
    ],
    walls: [],
    furniture: [sofa('hall:sofa-0', 'hall', 0), sofa('room-1:sofa-0', 'room-1', 1)],
    spots: [],
    entrance: [5, 9],
    deskByAgent: {},
    roomBySector: {},
    companyName: 'Teste',
    levels: [
      { index: 0, label: 'Térreo', elevation: 0, kind: 'floor' },
      { index: 1, label: '1º andar', elevation: 3.2, kind: 'floor' },
      { index: 2, label: 'Laje', elevation: 6.4, kind: 'roof' },
    ],
    stairs: [],
  };
}

const TOWER = tower();
const FLOOR_1 = { base: TOWER, level: 1, elevation: 3.2 };

/** Engine trocando o andar em vista (DecorSceneRef) e o frame seguinte. */
function viewLevel(h: Harness, level: number): void {
  h.scene.level = level;
  h.scene.elevation = TOWER.levels![level].elevation;
  h.ctl.update();
}

describe('decor-controller: andares', () => {
  it('só o andar em vista é editável: móvel de outro andar não seleciona; o clique escolhe a sala do andar', () => {
    const h = make(emptyDecor(), cameraOver(5, 5), FLOOR_1);
    click(h, 'hall:sofa-0');
    expect(h.sel() ?? null).toBeNull();
    expect(h.room()?.id).toBe('room-1');
    click(h, 'room-1:sofa-0');
    expect(h.sel()).toMatchObject({ id: 'room-1:sofa-0', roomLabel: 'Sala do 1º andar' });
  });

  it('posicionar usa o piso do andar em vista (plano y = elevação) e grava na sala dele', () => {
    // Câmera oblíqua: o centro da tela cai em (5, 5) no térreo e mais perto dela no 1º andar.
    const cam = new THREE.PerspectiveCamera(50, W / H, 0.1, 500);
    cam.position.set(5, 30, 25);
    cam.lookAt(5, 0, 5);
    cam.updateMatrixWorld();
    const h = make(emptyDecor(), cam, FLOOR_1);
    h.ctl.startPlacing('plantSmall');
    const ghost = h.items.add.mock.calls[0][0] as FurnitureSpec;
    expect([ghost.x, ghost.z, ghost.level, ghost.roomId]).toEqual([5, 7.25, 1, 'room-1']);
    h.fire('pointerdown');
    h.fire('pointerup');
    h.fire('click');
    expect(h.ctl.session.added).toEqual([expect.objectContaining({ id: ghost.id, type: 'plantSmall', roomId: 'room-1', dx: 5, dz: 7.25 })]);
  });

  it('arrastar no 1º andar grava a pose na sala do andar', () => {
    const h = make(emptyDecor(), cameraOver(5, 5), FLOOR_1);
    h.under.id = 'room-1:sofa-0';
    h.fire('pointerdown');
    h.fire('pointermove', { clientX: W / 2 + 60 });
    h.fire('pointerup', { clientX: W / 2 + 60 });
    const moved = h.ctl.session.moved['room-1:sofa-0'];
    expect(moved).toMatchObject({ type: 'sofa', roomId: 'room-1' });
    expect(moved.dx).toBeGreaterThan(5);
    expect(h.ctl.session.moved['hall:sofa-0']).toBeUndefined();
  });

  it('trocar de andar no meio do arraste cancela; a seleção de outro andar cai', () => {
    const h = make(emptyDecor(), cameraOver(5, 5), FLOOR_1);
    h.under.id = 'room-1:sofa-0';
    h.fire('pointerdown');
    h.fire('pointermove', { clientX: W / 2 + 60 });
    expect(h.items.setGhost).toHaveBeenLastCalledWith('room-1:sofa-0', true);
    viewLevel(h, 0);
    expect(h.items.setGhost).toHaveBeenLastCalledWith('room-1:sofa-0', false);
    expect(h.sel() ?? null).toBeNull();
    h.fire('pointerup', { clientX: W / 2 + 80 });
    expect(h.ctl.session).toEqual(emptyDecor());
  });

  it('posicionando, o fantasma recomeça no andar novo (guarda-sol: só na laje)', () => {
    const h = make(emptyDecor(), cameraOver(7, 4), { base: TOWER, level: 2, elevation: 6.4 });
    h.ctl.startPlacing('parasol');
    const ghost = h.items.add.mock.calls[0][0] as FurnitureSpec;
    expect([ghost.level, ghost.roomId]).toEqual([2, 'deck']);
    expect(h.state()?.invalid).toBeNull();
    viewLevel(h, 1);
    expect(h.items.remove).toHaveBeenCalledWith(ghost.id);
    // O update seguinte põe o fantasma de volta, agora no 1º andar.
    h.ctl.update();
    const calls = h.items.add.mock.calls;
    const again = calls[calls.length - 1][0] as FurnitureSpec;
    expect([again.id, again.level, again.roomId]).toEqual([ghost.id, 1, 'room-1']);
    expect(h.state()?.invalid).toBe('Só em área externa');
    viewLevel(h, 2);
    h.ctl.update();
    h.fire('pointerdown');
    h.fire('pointerup');
    h.fire('click');
    expect(h.ctl.session.added.map((a) => [a.type, a.roomId])).toEqual([['parasol', 'deck']]);
  });

  it('salas: lista e estilo só do andar em vista; estilo vazio só seleciona', () => {
    const h = make(emptyDecor(), cameraOver(5, 5), FLOOR_1);
    expect(h.ctl.rooms().map((r) => r.id)).toEqual(['room-1']);
    h.ctl.setRoomStyle('hall', { floor: 'tile' });
    expect(h.ctl.session.rooms).toEqual({});
    h.ctl.setRoomStyle('well-1', { floor: 'tile' });
    expect(h.ctl.session.rooms).toEqual({});
    h.ctl.setRoomStyle('room-1', {});
    expect(h.room()?.id).toBe('room-1');
    expect(h.state()?.canUndo).toBe(false);
    h.ctl.setRoomStyle('room-1', { floor: 'tile' });
    expect(h.ctl.session.rooms).toEqual({ 'room-1': { floor: 'tile' } });
    viewLevel(h, 2);
    expect(h.room() ?? null).toBeNull();
    expect(h.ctl.rooms().map((r) => r.id)).toEqual(['deck']);
  });
});

describe('world: id de aparência', () => {
  it('cópias apontam para o original; ids gerados e do catálogo ficam iguais', () => {
    expect(lookId('lounge:plantLarge-0')).toBe('lounge:plantLarge-0');
    expect(lookId('user:abc-123')).toBe('user:abc-123');
    // Separador só vale em ids do usuário (setor com '~' no id não muda nada).
    expect(lookId('sector-a~b:desk-0')).toBe('sector-a~b:desk-0');
    const first = copyId('user:x1', 'lounge:plantLarge-0');
    expect(lookId(first)).toBe('lounge:plantLarge-0');
    expect(lookId(copyId('user:x2', first))).toBe('lounge:plantLarge-0');
    expect(lookId(copyId('user:x3', 'user:abc-123'))).toBe('user:abc-123');
  });
});
