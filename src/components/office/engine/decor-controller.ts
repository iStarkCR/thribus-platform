/**
 * Modo decoração — sessão de edição e interação (ponteiro/teclado) sobre o mundo editável.
 *
 * O engine cria um controller ao entrar no modo, liga-o a cada cena montada (bind) e
 * chama update() a cada frame. A sessão (DecorOverrides) e o desfazer/refazer vivem aqui:
 * cada edição gera uma sessão nova → applyDecor sobre a planta base → diff dos móveis
 * aplicado em world.items (sem reconstruir a cena).
 *
 * Os listeners ficam em FASE DE CAPTURA no container do engine: rodam antes dos da
 * câmera (no canvas), então arrastar um móvel ou um atalho tratado não vira pan/reset.
 *
 * Só o andar em vista (DecorSceneRef.level) é editável: pick, arraste e posicionamento no
 * plano y = elevation, salas e colisões daquele andar. Trocar de andar no meio de um arraste
 * o cancela; o fantasma do catálogo recomeça no andar novo.
 */
import * as THREE from 'three';
import {
  DECOR_CATALOG,
  applyDecor,
  attachedIds,
  checkPlacement,
  cloneDecor,
  decorLock,
  emptyDecor,
  furnitureLabel,
  levelOf,
  makeAddedSpec,
  newUserId,
  roomAt,
  roomInfos,
  snapXZ,
  toPlacement,
  type DecorLock,
} from './decor';
import { FURNITURE_SIZES } from './furniture-sizes';
import { hashString } from './palette';
import { copyId, lookId } from './world';
import type { WorldHandles } from './contracts';
import type {
  DecorAdded,
  DecorOverrides,
  DecorRoomInfo,
  DecorRoomStyle,
  DecorSelection,
  DecorState,
  FloorPlan,
  FurnitureSpec,
  FurnitureType,
  OfficeEngineCallbacks,
} from './types';

/** Mesmo limiar da câmera: até aqui é clique, acima é arraste. */
const DRAG_THRESHOLD_PX = 6;
const HALF_PI = Math.PI / 2;
const MAX_UNDO = 100;
/** Tempo em que o motivo de uma ação recusada (girar, duplicar, remover) fica à vista. */
const FLASH_MS = 1800;
const DUPLICATE_GAP = 0.25;
const NO_IGNORE: ReadonlySet<string> = new Set();
const CATALOG_TYPES: ReadonlySet<FurnitureType> = new Set(DECOR_CATALOG.flatMap((c) => c.items.map((i) => i.type)));

export interface DecorSceneRef {
  readonly basePlan: FloorPlan;
  /** Planta em vigor; o controller troca a cada edição. */
  plan: FloorPlan;
  readonly world: WorldHandles;
  /** Andar em vista: só ele é editável (pick, arraste e posicionar no plano y = elevation). */
  level: number;
  elevation: number;
}

export interface DecorHost {
  /** Elemento passado ao createOfficeEngine (pai do canvas). */
  container: HTMLElement;
  canvas: HTMLCanvasElement;
  camera: THREE.Camera;
  cb: OfficeEngineCallbacks;
  /** Nome de exibição do dono de uma mesa (trava "Mesa de X"). */
  agentName(agentId: string): string;
  markShadowDirty(): void;
}

export interface DecorController {
  readonly session: DecorOverrides;
  /** Liga à cena montada (null enquanto ela é descartada/reconstruída). */
  bind(scene: DecorSceneRef | null): void;
  /** Por frame: arraste, fantasma de posicionamento e cursor de hover. */
  update(): void;
  rotate(dir: 1 | -1): void;
  remove(): void;
  duplicate(): void;
  startPlacing(type: FurnitureType): void;
  cancel(): void;
  undo(): void;
  redo(): void;
  /**
   * Pinta/troca o piso de uma sala do andar em vista (entra no desfazer) e a seleciona.
   * Estilo vazio só seleciona (lista de salas do painel). Sala de outro andar: ignorado.
   */
  setRoomStyle(roomId: string, style: DecorRoomStyle): void;
  resetAll(): void;
  /** Salas editáveis do andar em vista. */
  rooms(): DecorRoomInfo[];
  /** Remove listeners e timers. Não mexe no mundo (o engine reconstrói a cena). */
  dispose(): void;
}

interface Pose {
  x: number;
  z: number;
  rot: number;
}

interface PointerPos {
  x: number;
  y: number;
  /** Shift: grade fina. */
  fine: boolean;
}

interface Press {
  pointerId: number;
  x: number;
  y: number;
  moved: boolean;
  /** Móvel (já resolvido para o dono) sob o pointerdown, se dá para mover. */
  item: FurnitureSpec | null;
  grabX: number;
  grabZ: number;
}

interface Drag {
  pointerId: number;
  origin: FurnitureSpec;
  attached: FurnitureSpec[];
  ignore: ReadonlySet<string>;
  grabX: number;
  grabZ: number;
  /** Pose mostrada agora. */
  pose: Pose;
  rot: number;
  reason: string | null;
}

interface Placing {
  type: FurnitureType;
  /** Id definitivo sorteado no início: o fantasma já tem a aparência do item final. */
  id: string;
  rot: number;
  /** Pose do fantasma no mundo (null = ainda não foi adicionado). */
  pose: Pose | null;
  reason: string | null;
}

/** (-PI, PI], limpando ruído de float em múltiplos de 90°. */
function wrapRot(a: number): number {
  let r = a % (Math.PI * 2);
  if (r > Math.PI) r -= Math.PI * 2;
  if (r <= -Math.PI) r += Math.PI * 2;
  const q = Math.round(r / HALF_PI);
  if (Math.abs(r - q * HALF_PI) < 1e-6) r = q * HALF_PI;
  if (r <= -Math.PI + 1e-9) r = Math.PI;
  return r === 0 ? 0 : r;
}

function samePose(a: Pose, b: Pose): boolean {
  return a.x === b.x && a.z === b.z && a.rot === b.rot;
}

function poseOf(f: FurnitureSpec): Pose {
  return { x: f.x, z: f.z, rot: f.rot };
}

/** Prévia do arraste: mesma transformação rígida que o applyDecor aplica aos presos. */
function rigid(f: FurnitureSpec, from: Pose, to: Pose, roomId: string): FurnitureSpec {
  const dr = to.rot - from.rot;
  const c = Math.cos(dr);
  const s = Math.sin(dr);
  const dx = f.x - from.x;
  const dz = f.z - from.z;
  return { ...f, x: to.x + c * dx + s * dz, z: to.z - s * dx + c * dz, rot: wrapRot(f.rot + dr), roomId };
}

function sameLook(a: FurnitureSpec, b: FurnitureSpec): boolean {
  return (
    a.type === b.type &&
    a.variant === b.variant &&
    a.color === b.color &&
    a.label === b.label &&
    a.agentId === b.agentId &&
    a.size?.w === b.size?.w &&
    a.size?.d === b.size?.d &&
    a.size?.h === b.size?.h
  );
}

function roomsKey(plan: FloorPlan): string {
  return plan.rooms.map((r) => `${r.id}:${r.paint ?? ''}:${r.floor}`).join('|');
}

function roomLabelOf(plan: FloorPlan, roomId: string): string {
  if (roomId === 'site') return 'Jardim';
  return plan.rooms.find((r) => r.id === roomId)?.label ?? '';
}

function roomIdAt(plan: FloorPlan, x: number, z: number, level: number, fallback: string): string {
  const r = roomAt(plan, x, z, level);
  return r === 'site' ? 'site' : r ? r.id : fallback;
}

/** O móvel na pose nova, no mesmo andar (nada troca de andar arrastando). */
function posed(f: FurnitureSpec, p: Pose, plan: FloorPlan): FurnitureSpec {
  return { ...f, x: p.x, z: p.z, rot: p.rot, roomId: roomIdAt(plan, p.x, p.z, levelOf(f), f.roomId) };
}

/** DecorAdded não guarda size/label: a cópia de um item com tamanho ou rótulo próprios sairia diferente. */
function canDuplicate(f: FurnitureSpec): boolean {
  return CATALOG_TYPES.has(f.type) && !f.size && !f.label;
}

function isEditable(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  const tag = t.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

export function createDecorController(host: DecorHost, initial: DecorOverrides): DecorController {
  const { container, canvas, cb } = host;
  const baseline = JSON.stringify(initial);
  let session = initial;
  const undoStack: DecorOverrides[] = [];
  const redoStack: DecorOverrides[] = [];

  let scene: DecorSceneRef | null = null;
  /** Andar em vista na última vez que a cena foi lida (a troca chega pelo DecorSceneRef). */
  let viewLevel = 0;
  let byId = new Map<string, FurnitureSpec>();
  const locks = new Map<string, DecorLock>();

  let selectedId: string | null = null;
  let selectedRoomId: string | null = null;
  let drag: Drag | null = null;
  let placing: Placing | null = null;
  let press: Press | null = null;
  let swallowClick = false;
  let pointer: PointerPos | null = null;
  let hoverDirty = false;
  let flash: { reason: string; timer: number } | null = null;
  // Sentinelas que nunca batem com uma emissão real: a 1ª sempre sai.
  let lastSel = '\u0000';
  let lastRoom = '\u0000';
  let lastState = '';
  let disposed = false;

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const hit = new THREE.Vector3();

  // ─── Planta / travas ──────────────────────────────────────────────────────

  function setPlan(plan: FloorPlan): void {
    if (scene) scene.plan = plan;
    byId = new Map(plan.furniture.map((f) => [f.id, f]));
    locks.clear();
  }

  function lockOf(plan: FloorPlan, f: FurnitureSpec): DecorLock {
    let l = locks.get(f.id);
    if (!l) {
      l = decorLock(plan, f, host.agentName);
      locks.set(f.id, l);
    }
    return l;
  }

  function ignoreFor(plan: FloorPlan, id: string): ReadonlySet<string> {
    return new Set([id, ...attachedIds(plan, id)]);
  }

  // ─── Emissões (só quando mudam) ───────────────────────────────────────────

  function emitState(): void {
    const state: DecorState = {
      active: true,
      dirty: JSON.stringify(session) !== baseline,
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0,
      placing: placing?.type ?? null,
      invalid: drag?.reason ?? placing?.reason ?? flash?.reason ?? null,
    };
    const key = JSON.stringify(state);
    if (key === lastState) return;
    lastState = key;
    cb.onDecorState?.(state);
  }

  function emitSelection(): void {
    if (!scene) return;
    const f = selectedId ? byId.get(selectedId) : undefined;
    let sel: DecorSelection | null = null;
    if (f) {
      const lock = lockOf(scene.plan, f);
      sel = {
        id: f.id,
        type: f.type,
        label: furnitureLabel(f.type),
        roomId: f.roomId,
        roomLabel: roomLabelOf(scene.plan, f.roomId),
        movable: lock.movable,
        removable: lock.removable,
        duplicable: canDuplicate(f),
      };
      if (lock.reason) sel.lockReason = lock.reason;
    } else {
      selectedId = null;
    }
    const key = sel ? JSON.stringify(sel) : '';
    if (key === lastSel) return;
    lastSel = key;
    cb.onDecorSelect?.(sel);
  }

  function emitRoom(): void {
    if (!scene) return;
    const info = selectedRoomId ? (roomInfos(scene.plan, scene.level).find((r) => r.id === selectedRoomId) ?? null) : null;
    if (!info) selectedRoomId = null;
    const key = info ? JSON.stringify(info) : '';
    if (key === lastRoom) return;
    lastRoom = key;
    cb.onDecorRoom?.(info);
  }

  function emitAll(): void {
    emitSelection();
    emitRoom();
    emitState();
  }

  // ─── Visual: contorno e cursor ────────────────────────────────────────────

  function refreshHighlight(): void {
    const items = scene?.world.items;
    if (!items) return;
    if (drag) items.setHighlight(drag.origin.id, drag.reason ? 'invalid' : 'selected');
    else if (placing?.pose) items.setHighlight(placing.id, placing.reason ? 'invalid' : 'selected');
    else if (selectedId) items.setHighlight(selectedId, flash ? 'invalid' : 'selected');
    else items.setHighlight(null, 'none');
  }

  function setCursor(c: string): void {
    if (canvas.style.cursor !== c) canvas.style.cursor = c;
  }

  function showFlash(reason: string): void {
    if (flash) window.clearTimeout(flash.timer);
    flash = {
      reason,
      timer: window.setTimeout(() => {
        flash = null;
        refreshHighlight();
        emitState();
      }, FLASH_MS),
    };
    refreshHighlight();
    emitState();
  }

  function clearFlash(): void {
    if (!flash) return;
    window.clearTimeout(flash.timer);
    flash = null;
    refreshHighlight();
    emitState();
  }

  function select(id: string | null): void {
    clearFlash();
    selectedId = id;
    refreshHighlight();
    emitSelection();
  }

  // ─── Raios ────────────────────────────────────────────────────────────────

  function aim(cx: number, cy: number): boolean {
    const r = canvas.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, host.camera);
    return true;
  }

  /** Ponto do piso do andar em vista sob o ponteiro. */
  function floorAt(cx: number, cy: number): [number, number] | null {
    ground.constant = -(scene?.elevation ?? 0);
    if (!aim(cx, cy) || !raycaster.ray.intersectPlane(ground, hit)) return null;
    return [hit.x, hit.z];
  }

  /** Móvel do andar em vista sob o ponteiro, já resolvido para o dono (cadeira presa → mesa). */
  function pickAt(cx: number, cy: number): FurnitureSpec | null {
    const items = scene?.world.items;
    if (!scene || !items || !aim(cx, cy)) return null;
    const id = items.pick(raycaster);
    const f = id ? byId.get(id) : undefined;
    // Andar de baixo visto pelo vão da escada ou pela borda do prédio: não é editável daqui.
    if (!f || levelOf(f) !== scene.level) return null;
    return (f.attachedTo ? byId.get(f.attachedTo) : undefined) ?? f;
  }

  function viewCenter(): PointerPos {
    const r = canvas.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, fine: false };
  }

  // ─── Sessão ───────────────────────────────────────────────────────────────

  function syncItems(prev: FloorPlan, next: FloorPlan): void {
    const items = scene?.world.items;
    if (!items) return;
    const before = new Map(prev.furniture.map((f) => [f.id, f]));
    for (const f of next.furniture) {
      const old = before.get(f.id);
      before.delete(f.id);
      if (!old || !sameLook(old, f)) items.add(f);
      else if (old.x !== f.x || old.z !== f.z || old.rot !== f.rot || old.roomId !== f.roomId) items.update(f);
    }
    for (const id of before.keys()) items.remove(id);
  }

  function applySession(): void {
    if (!scene) {
      emitState();
      return;
    }
    const prev = scene.plan;
    const next = applyDecor(scene.basePlan, session);
    setPlan(next);
    syncItems(prev, next);
    if (roomsKey(prev) !== roomsKey(next)) scene.world.restyleRooms(next.rooms);
    host.markShadowDirty();
    if (selectedId && !byId.has(selectedId)) selectedId = null;
    hoverDirty = true;
    refreshHighlight();
    emitAll();
  }

  function commit(next: DecorOverrides): void {
    if (JSON.stringify(next) === JSON.stringify(session)) {
      emitAll();
      return;
    }
    undoStack.push(session);
    if (undoStack.length > MAX_UNDO) undoStack.shift();
    redoStack.length = 0;
    session = next;
    applySession();
  }

  /** Grava a nova pose: `moved` para itens gerados, a própria entrada para os adicionados. */
  function commitPose(f: FurnitureSpec, p: Pose): boolean {
    if (!scene) return false;
    const pl = toPlacement(scene.plan, posed(f, p, scene.plan));
    if (!pl) return false;
    const next = cloneDecor(session);
    if (f.id.startsWith('user:')) {
      const i = next.added.findIndex((a) => a.id === f.id);
      if (i < 0) return false;
      next.added[i] = { ...next.added[i], roomId: pl.roomId, dx: pl.dx, dz: pl.dz, rot: pl.rot };
    } else {
      next.moved[f.id] = pl;
    }
    commit(next);
    return true;
  }

  function addedEntry(plan: FloorPlan, f: FurnitureSpec, color?: string, variant?: number): DecorAdded | null {
    const pl = toPlacement(plan, f);
    if (!pl) return null;
    const entry: DecorAdded = { ...pl, id: f.id };
    const c = color ?? f.color;
    if (c) entry.color = c;
    const v = variant ?? f.variant;
    if (v !== undefined) entry.variant = v;
    return entry;
  }

  // ─── Arraste ──────────────────────────────────────────────────────────────

  function beginDrag(p: Press, f: FurnitureSpec): void {
    const items = scene?.world.items;
    if (!scene || !items) return;
    clearFlash();
    const attached = attachedIds(scene.plan, f.id)
      .map((id) => byId.get(id))
      .filter((a): a is FurnitureSpec => a !== undefined);
    drag = {
      pointerId: p.pointerId,
      origin: f,
      attached,
      ignore: new Set([f.id, ...attached.map((a) => a.id)]),
      grabX: p.grabX,
      grabZ: p.grabZ,
      pose: poseOf(f),
      rot: f.rot,
      reason: null,
    };
    items.setGhost(f.id, true);
    for (const a of attached) items.setGhost(a.id, true);
    try {
      canvas.setPointerCapture(p.pointerId);
    } catch {
      // ponteiro já inativo
    }
    selectedId = f.id;
    setCursor('grabbing');
    host.markShadowDirty();
    refreshHighlight();
    emitSelection();
    emitState();
  }

  function showDrag(p: Pose): void {
    const items = scene?.world.items;
    if (!drag || !scene || !items || samePose(p, drag.pose)) return;
    const main = posed(drag.origin, p, scene.plan);
    drag.reason = checkPlacement(scene.plan, main, drag.ignore);
    drag.pose = p;
    items.update(main);
    for (const a of drag.attached) items.update(rigid(a, poseOf(drag.origin), p, main.roomId));
    refreshHighlight();
    emitState();
  }

  function dragTo(pt: PointerPos): void {
    if (!drag) return;
    const at = floorAt(pt.x, pt.y);
    if (!at) return;
    const [x, z] = snapXZ(at[0] - drag.grabX, at[1] - drag.grabZ, pt.fine, [drag.origin.x, drag.origin.z]);
    showDrag({ x, z, rot: drag.rot });
  }

  /**
   * Solta (pt) ou cancela (null). O visual sempre volta à origem; se a posição for
   * válida, a sessão nova reposiciona tudo pelo diff (inclusive o ajuste do applyDecor).
   */
  function endDrag(pt: PointerPos | null): void {
    const d = drag;
    if (!d) return;
    if (pt) dragTo(pt);
    drag = null;
    try {
      if (canvas.hasPointerCapture(d.pointerId)) canvas.releasePointerCapture(d.pointerId);
    } catch {
      // ponteiro já inativo
    }
    const items = scene?.world.items;
    if (items) {
      for (const f of [d.origin, ...d.attached]) {
        items.update(f);
        items.setGhost(f.id, false);
      }
    }
    host.markShadowDirty();
    hoverDirty = true;
    setCursor('');
    if (pt && d.reason === null && !samePose(d.pose, poseOf(d.origin)) && commitPose(d.origin, d.pose)) return;
    refreshHighlight();
    emitState();
  }

  // ─── Posicionamento (catálogo) ────────────────────────────────────────────

  function showPlacing(p: Pose): void {
    const items = scene?.world.items;
    if (!placing || !scene || !items) return;
    if (placing.pose && samePose(p, placing.pose)) return;
    // Id definitivo (a aparência sai do id); o pick ignora itens em fantasma.
    const ghost = makeAddedSpec(scene.plan, placing.type, placing.id, p.x, p.z, p.rot, scene.level);
    placing.reason = checkPlacement(scene.plan, ghost, NO_IGNORE);
    if (placing.pose) {
      items.update(ghost);
    } else {
      items.add(ghost);
      items.setGhost(placing.id, true);
    }
    placing.pose = p;
    refreshHighlight();
    emitState();
  }

  function placingTo(pt: PointerPos): void {
    if (!placing) return;
    const at = floorAt(pt.x, pt.y);
    if (!at) return;
    const [x, z] = snapXZ(at[0], at[1], pt.fine);
    showPlacing({ x, z, rot: placing.rot });
  }

  function stopPlacing(): void {
    if (!placing) return;
    if (placing.pose) scene?.world.items?.remove(placing.id);
    placing = null;
    setCursor('');
    hoverDirty = true;
    refreshHighlight();
    emitState();
  }

  function placeAt(pt: PointerPos): void {
    if (!placing || !scene) return;
    placingTo(pt);
    const cur = placing;
    if (!cur.pose || cur.reason) return;
    const f = makeAddedSpec(scene.plan, cur.type, cur.id, cur.pose.x, cur.pose.z, cur.pose.rot, scene.level);
    const entry = addedEntry(scene.plan, f);
    if (!entry) return;
    stopPlacing();
    const next = cloneDecor(session);
    next.added.push(entry);
    selectedId = entry.id;
    commit(next);
  }

  // ─── Ações ────────────────────────────────────────────────────────────────

  function cancelTransient(): void {
    endDrag(null);
    stopPlacing();
    clearFlash();
  }

  // ─── Andar ────────────────────────────────────────────────────────────────

  /**
   * O andar em vista mudou: o arraste volta à origem, o fantasma do catálogo recomeça no andar
   * novo (no próximo update) e a seleção de outro andar cai.
   */
  function levelChanged(): void {
    if (!scene) return;
    viewLevel = scene.level;
    endDrag(null);
    if (placing?.pose) {
      scene.world.items?.remove(placing.id);
      placing.pose = null;
      placing.reason = null;
    }
    clearFlash();
    const f = selectedId ? byId.get(selectedId) : undefined;
    if (f && levelOf(f) !== viewLevel) selectedId = null;
    press = null;
    hoverDirty = true;
    refreshHighlight();
    // A sala selecionada de outro andar sai em emitRoom (só lista as do andar em vista).
    emitAll();
  }

  /** A troca de andar é vista no update; ações e gestos entre dois frames conferem antes. */
  function syncLevel(): void {
    if (scene && scene.level !== viewLevel) levelChanged();
  }

  function rotate(dir: 1 | -1): void {
    syncLevel();
    if (!scene) return;
    // 1 = horário visto de cima; rotação positiva em Y é anti-horária vista de cima.
    const delta = -dir * HALF_PI;
    if (drag) {
      drag.rot = wrapRot(drag.rot + delta);
      showDrag({ x: drag.pose.x, z: drag.pose.z, rot: drag.rot });
      return;
    }
    if (placing) {
      placing.rot = wrapRot(placing.rot + delta);
      if (placing.pose) showPlacing({ x: placing.pose.x, z: placing.pose.z, rot: placing.rot });
      return;
    }
    const f = selectedId ? byId.get(selectedId) : undefined;
    if (!f) return;
    const lock = lockOf(scene.plan, f);
    if (!lock.movable) {
      showFlash(lock.reason ?? 'Este item não pode ser girado');
      return;
    }
    const p: Pose = { x: f.x, z: f.z, rot: wrapRot(f.rot + delta) };
    const reason = checkPlacement(scene.plan, posed(f, p, scene.plan), ignoreFor(scene.plan, f.id));
    if (reason) {
      showFlash(reason);
      return;
    }
    clearFlash();
    if (!commitPose(f, p)) showFlash('Fora do terreno');
  }

  function remove(): void {
    syncLevel();
    if (!scene || drag || placing) return;
    const f = selectedId ? byId.get(selectedId) : undefined;
    if (!f) return;
    const lock = lockOf(scene.plan, f);
    if (!lock.removable) {
      showFlash(lock.reason ?? 'Este item não pode ser removido');
      return;
    }
    clearFlash();
    const next = cloneDecor(session);
    if (f.id.startsWith('user:')) {
      next.added = next.added.filter((a) => a.id !== f.id);
    } else {
      delete next.moved[f.id];
      next.removed.push({ id: f.id, type: f.type });
    }
    selectedId = null;
    commit(next);
  }

  function duplicate(): void {
    syncLevel();
    if (!scene || drag || placing) return;
    const src = selectedId ? byId.get(selectedId) : undefined;
    if (!src) return;
    if (!canDuplicate(src)) {
      showFlash('Este item não pode ser duplicado');
      return;
    }
    const plan = scene.plan;
    // Herda a aparência do original (formas sorteadas pelo id) e a variante efetiva dele:
    // num item gerado ela vem do hash do id, que mudaria com o id novo.
    const id = copyId(newUserId(), src.id);
    const variant = src.variant ?? hashString(lookId(src.id)) % 12;
    const level = levelOf(src);
    const room = roomIdAt(plan, src.x, src.z, level, src.roomId);
    const size = FURNITURE_SIZES[src.type];
    const c = Math.cos(src.rot);
    const s = Math.sin(src.rot);
    const ax = size.w + DUPLICATE_GAP;
    const az = size.d + DUPLICATE_GAP;
    // Lados do móvel em coordenadas de mundo: direita, esquerda, frente, trás.
    const offsets: Array<[number, number]> = [
      [c * ax, -s * ax],
      [-c * ax, s * ax],
      [s * az, c * az],
      [-s * az, -c * az],
    ];
    for (const [ox, oz] of offsets) {
      const [x, z] = snapXZ(src.x + ox, src.z + oz, false, [src.x, src.z]);
      // checkPlacement só testa o centro de quem não bloqueia (tapete, cadeira): sem isso a
      // cópia pularia a parede para a sala vizinha.
      if (roomIdAt(plan, x, z, level, '') !== room) continue;
      const f = makeAddedSpec(plan, src.type, id, x, z, src.rot, level);
      if (checkPlacement(plan, f, NO_IGNORE)) continue;
      const entry = addedEntry(plan, f, src.color, variant);
      if (!entry) continue;
      clearFlash();
      const next = cloneDecor(session);
      next.added.push(entry);
      selectedId = id;
      commit(next);
      return;
    }
    showFlash('Sem espaço livre ao lado');
  }

  function startPlacing(type: FurnitureType): void {
    syncLevel();
    endDrag(null);
    stopPlacing();
    select(null);
    placing = { type, id: newUserId(), rot: 0, pose: null, reason: null };
    setCursor('copy');
    placingTo(pointer ?? viewCenter());
    emitState();
    // Esc/R funcionam logo após clicar no catálogo (o foco estava no painel).
    canvas.focus({ preventScroll: true });
  }

  function undo(): void {
    syncLevel();
    cancelTransient();
    const prev = undoStack.pop();
    if (!prev) return;
    redoStack.push(session);
    session = prev;
    applySession();
  }

  function redo(): void {
    syncLevel();
    cancelTransient();
    const next = redoStack.pop();
    if (!next) return;
    undoStack.push(session);
    session = next;
    applySession();
  }

  function setRoomStyle(roomId: string, style: DecorRoomStyle): void {
    syncLevel();
    if (!scene || !roomInfos(scene.plan, scene.level).some((r) => r.id === roomId)) return;
    const base = scene.basePlan.rooms.find((r) => r.id === roomId);
    if (!base) return;
    // Igual ao gerado = sem override (null e ausente dão no mesmo sobre a planta base).
    const next = cloneDecor(session);
    const merged: DecorRoomStyle = { ...next.rooms[roomId] };
    if (style.paint !== undefined) {
      if (style.paint === null || style.paint.toLowerCase() === base.paint?.toLowerCase()) delete merged.paint;
      else merged.paint = style.paint;
    }
    if (style.floor !== undefined) {
      if (style.floor === base.floor) delete merged.floor;
      else merged.floor = style.floor;
    }
    if (merged.paint === undefined && merged.floor === undefined) delete next.rooms[roomId];
    else next.rooms[roomId] = merged;
    selectedRoomId = roomId;
    commit(next);
  }

  function resetAll(): void {
    cancelTransient();
    commit(emptyDecor());
  }

  /** Esc em cascata; false = nada a cancelar (deixa o evento seguir para a UI). */
  function escape(): boolean {
    if (drag) {
      endDrag(null);
      return true;
    }
    if (placing) {
      stopPlacing();
      return true;
    }
    if (selectedId) {
      select(null);
      return true;
    }
    if (selectedRoomId) {
      selectedRoomId = null;
      emitRoom();
      return true;
    }
    return false;
  }

  // ─── Entrada ──────────────────────────────────────────────────────────────

  const onPointerDown = (e: PointerEvent) => {
    if (e.target !== canvas) return;
    syncLevel();
    if (drag) {
      // Segundo dedo durante o arraste: não vira pan da câmera.
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    swallowClick = false;
    press = null;
    if (!e.isPrimary) return;
    // Botão direito/meio e Ctrl/Alt+esquerdo giram a câmera.
    if (e.button !== 0 || e.ctrlKey || e.altKey) return;
    press = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, moved: false, item: null, grabX: 0, grabZ: 0 };
    if (placing || !scene) return;
    const f = pickAt(e.clientX, e.clientY);
    if (!f || !lockOf(scene.plan, f).movable) return;
    press.item = f;
    const at = floorAt(e.clientX, e.clientY);
    if (at) {
      press.grabX = at[0] - f.x;
      press.grabZ = at[1] - f.z;
    }
    e.preventDefault();
    // Toque segue para a câmera: ela precisa conhecer o 1º dedo para o 2º virar pinça.
    // O arraste não vira pan: o move que cruza o limiar (o mesmo da câmera) é engolido.
    if (e.pointerType !== 'touch') e.stopPropagation();
    canvas.focus({ preventScroll: true });
  };

  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerType !== 'touch' || drag) {
      pointer = { x: e.clientX, y: e.clientY, fine: e.shiftKey };
      hoverDirty = true;
    }
    if (drag) {
      if (e.pointerId !== drag.pointerId) return;
      e.stopPropagation();
      // pointerup perdido (soltou fora da janela sem captura).
      if (e.pointerType === 'mouse' && e.buttons === 0) {
        endDrag({ x: e.clientX, y: e.clientY, fine: e.shiftKey });
        swallowClick = true;
      }
      return;
    }
    const p = press;
    if (!p || e.pointerId !== p.pointerId || p.moved) return;
    // Botão já solto: o pointerup se perdeu fora do container (mouse sem captura antes do limiar).
    if ((e.buttons & 1) === 0) {
      press = null;
      return;
    }
    if (Math.hypot(e.clientX - p.x, e.clientY - p.y) <= DRAG_THRESHOLD_PX) return;
    p.moved = true;
    if (p.item) {
      e.stopPropagation();
      beginDrag(p, p.item);
    }
  };

  const onPointerUp = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    // Toque: a câmera precisa liberar o dedo (senão o próximo toque vira 2º dedo).
    if (e.pointerType !== 'touch') e.stopPropagation();
    endDrag({ x: e.clientX, y: e.clientY, fine: e.shiftKey });
    swallowClick = true;
  };

  const onPointerCancel = (e: PointerEvent) => {
    if (drag && e.pointerId === drag.pointerId) endDrag(null);
    if (press?.pointerId === e.pointerId) press = null;
  };

  const onPointerLeave = () => {
    if (drag) return;
    pointer = null;
    hoverDirty = true;
  };

  const onClick = (e: MouseEvent) => {
    if (e.target !== canvas) return;
    syncLevel();
    const p = press;
    press = null;
    if (swallowClick) {
      swallowClick = false;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    // Fim de um gesto de câmera: pan (moved) ou giro com Ctrl/Alt/botão do meio, que não
    // registra press. Não é clique.
    if (!p || p.moved) return;
    e.stopPropagation();
    if (!scene) return;
    const pt: PointerPos = { x: e.clientX, y: e.clientY, fine: e.shiftKey };
    if (placing) {
      placeAt(pt);
      return;
    }
    const f = pickAt(pt.x, pt.y);
    if (f) {
      select(f.id);
      return;
    }
    select(null);
    const at = floorAt(pt.x, pt.y);
    const room = at ? roomAt(scene.plan, at[0], at[1], scene.level) : null;
    selectedRoomId = room && room !== 'site' ? room.id : null;
    emitRoom();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (isEditable(e.target)) return;
    syncLevel();
    const key = e.key.toLowerCase();
    const mod = (e.ctrlKey || e.metaKey) && !e.altKey;
    let handled = true;
    if (mod && key === 'z') {
      if (e.shiftKey) redo();
      else undo();
    } else if (mod && key === 'y') {
      redo();
    } else if (mod && key === 'd') {
      // Sempre consumido: Ctrl/Cmd+D do navegador cria favorito.
      if (!e.repeat) duplicate();
    } else if (e.ctrlKey || e.metaKey || e.altKey) {
      handled = false;
    } else if (e.code === 'KeyR' || key === '.' || key === ',') {
      // Consumido mesmo sem alvo: no modo decoração R é "girar", nunca "resetar a vista".
      if (!e.repeat) rotate(e.code === 'KeyR' ? (e.shiftKey ? -1 : 1) : key === '.' ? 1 : -1);
    } else if (key === 'delete' || key === 'backspace') {
      if (!selectedId || drag || placing) handled = false;
      else if (!e.repeat) remove();
    } else if (key === 'escape') {
      handled = escape();
    } else {
      handled = false;
    }
    if (!handled) return;
    e.preventDefault();
    e.stopPropagation();
  };

  container.addEventListener('pointerdown', onPointerDown, true);
  container.addEventListener('pointermove', onPointerMove, true);
  container.addEventListener('pointerup', onPointerUp, true);
  container.addEventListener('pointercancel', onPointerCancel, true);
  container.addEventListener('click', onClick, true);
  container.addEventListener('keydown', onKeyDown, true);
  container.addEventListener('pointerleave', onPointerLeave);

  // ─── API ──────────────────────────────────────────────────────────────────

  return {
    get session() {
      return session;
    },
    bind(next) {
      if (drag) {
        try {
          if (canvas.hasPointerCapture(drag.pointerId)) canvas.releasePointerCapture(drag.pointerId);
        } catch {
          // ponteiro já inativo
        }
        drag = null;
      }
      press = null;
      swallowClick = false;
      scene = next;
      if (!next || disposed) return;
      viewLevel = next.level;
      setPlan(next.plan);
      if (placing) placing.pose = null;
      const sel = selectedId ? byId.get(selectedId) : undefined;
      if (!sel || levelOf(sel) !== viewLevel) selectedId = null;
      setCursor(placing ? 'copy' : '');
      hoverDirty = true;
      refreshHighlight();
      emitAll();
    },
    update() {
      if (!scene || disposed) return;
      syncLevel();
      if (drag) {
        if (pointer) dragTo(pointer);
        return;
      }
      if (placing) {
        // Toque não tem hover: o fantasma começa no centro da vista e vai para onde tocar.
        if (pointer) placingTo(pointer);
        else if (!placing.pose) placingTo(viewCenter());
        return;
      }
      if (!hoverDirty) return;
      hoverDirty = false;
      const f = pointer ? pickAt(pointer.x, pointer.y) : null;
      setCursor(f ? (lockOf(scene.plan, f).movable ? 'grab' : 'pointer') : '');
    },
    rotate,
    remove,
    duplicate,
    startPlacing,
    cancel() {
      cancelTransient();
      select(null);
      emitState();
    },
    undo,
    redo,
    setRoomStyle,
    resetAll,
    rooms() {
      return scene ? roomInfos(scene.plan, scene.level) : [];
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (drag) {
        try {
          if (canvas.hasPointerCapture(drag.pointerId)) canvas.releasePointerCapture(drag.pointerId);
        } catch {
          // ponteiro já inativo
        }
      }
      drag = null;
      placing = null;
      press = null;
      if (flash) window.clearTimeout(flash.timer);
      flash = null;
      container.removeEventListener('pointerdown', onPointerDown, true);
      container.removeEventListener('pointermove', onPointerMove, true);
      container.removeEventListener('pointerup', onPointerUp, true);
      container.removeEventListener('pointercancel', onPointerCancel, true);
      container.removeEventListener('click', onClick, true);
      container.removeEventListener('keydown', onKeyDown, true);
      container.removeEventListener('pointerleave', onPointerLeave);
      setCursor('');
      scene = null;
    },
  };
}
