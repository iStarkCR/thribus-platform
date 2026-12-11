/**
 * Câmera estilo simulador de vida: órbita em volta de um alvo no piso, giro em
 * passos de 90° (diagonais), arrastar move "agarrando o chão", botão direito gira
 * livre, roda/pinça aproximam em direção ao ponteiro. O "chão" é o piso do andar em
 * vista (setElevation): alvo, pan e zoom acontecem nessa altura, e trocar de andar
 * anima o alvo em y. Ver docs/ESCRITORIO-3D.md.
 */
import { PerspectiveCamera } from 'three';
import type { CameraController } from './contracts';
import type { Rect, Vec2 } from './types';

const FOV_DEG = 30;
const NEAR = 0.5;
const FAR = 400;
/** Altura da mira: o olhar centra no tronco dos personagens, não nos pés. */
const AIM_Y = 0.6;
const DAMP_K = 9;
/** Troca de andar: o alvo sobe/desce um pouco mais devagar que o pan (acompanha o andar pousando). */
const ELEV_DAMP_K = 6;
/** Durante arrasto/pinça o alvo amortece mais rápido para o chão "grudar" no ponteiro. */
const GRAB_DAMP_K = 20;
const YAW_HOME = Math.PI / 4;
const YAW_STEP = Math.PI / 2;
const TWO_PI = Math.PI * 2;
const PITCH_HOME = 0.92;
const PITCH_MIN = 0.5;
const PITCH_MAX = 1.38;
const DIST_MIN = 5;
const DIST_MAX_OVER_FIT = 1.7;
const FIT_MARGIN = 0.95;
/** O topo das paredes do fundo também precisa caber no enquadramento. */
const FIT_TOP_Y = 2.6;
const DRAG_THRESHOLD_PX = 6;
/** Fração de volta completa por altura da tela arrastada. */
const ROTATE_SPEED = 0.8;
const WHEEL_SPEED = 0.0015;
/** Pinça do trackpad chega como wheel + ctrlKey com deltas bem menores. */
const WHEEL_PINCH_SPEED = 0.01;
/** Distâncias por segundo (pan pelo teclado escala com o zoom). */
const KEY_PAN_SPEED = 0.9;
const KEY_ZOOM_IN = 0.8;
const KEY_ZOOM_OUT = 1.25;
const EPS_POS = 1e-4;
const EPS_ANG = 1e-5;
const MAX_DT = 0.1;

const KEY_FWD = 1;
const KEY_BACK = 2;
const KEY_LEFT = 4;
const KEY_RIGHT = 8;

const MODE_NONE = 0;
const MODE_PAN = 1;
const MODE_ROTATE = 2;

/** Elementos de UI dentro do `dom` que não devem iniciar gestos de câmera. */
const UI_SELECTOR =
  'button,a,input,textarea,select,label,[contenteditable="true"],[data-camera-ignore]';

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function damp(cur: number, goal: number, a: number, eps: number): number {
  const diff = goal - cur;
  if (diff === 0) return cur;
  return Math.abs(diff) <= eps ? goal : cur + diff * a;
}

function wrapAngle(a: number): number {
  if (a > Math.PI) return a - TWO_PI;
  if (a < -Math.PI) return a + TWO_PI;
  return a;
}

function panKeyFlag(code: string): number {
  switch (code) {
    case 'KeyW':
    case 'ArrowUp':
      return KEY_FWD;
    case 'KeyS':
    case 'ArrowDown':
      return KEY_BACK;
    case 'KeyA':
    case 'ArrowLeft':
      return KEY_LEFT;
    case 'KeyD':
    case 'ArrowRight':
      return KEY_RIGHT;
    default:
      return 0;
  }
}

function isEditable(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  const tag = t.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

/** Evento do Safari (pinça no trackpad) — não está no lib.dom. */
interface SafariGestureEvent extends Event {
  scale?: number;
  clientX?: number;
  clientY?: number;
}

/** Câmera com andares (o engine usa esta; o contrato base não muda). */
export interface LevelCameraController extends CameraController {
  /** Altura do piso do andar em vista: alvo e planos de pan/zoom acompanham. `instant` pula a animação. */
  setElevation(y: number, instant?: boolean): void;
  /** Altura atual (amortecida) do piso sob o alvo. */
  readonly elevation: number;
}

export function createCameraController(dom: HTMLElement, bounds: Rect): LevelCameraController {
  const initW = dom.clientWidth;
  const initH = dom.clientHeight;
  const camera = new PerspectiveCamera(
    FOV_DEG,
    initW > 0 && initH > 0 ? initW / initH : 16 / 9,
    NEAR,
    FAR,
  );
  const tanHalfFov = Math.tan((FOV_DEG * Math.PI) / 360);
  const viewDir: Vec2 = [Math.sin(YAW_HOME), Math.cos(YAW_HOME)];

  let bX = bounds.x;
  let bZ = bounds.z;
  let bW = Math.max(bounds.w, 0);
  let bD = Math.max(bounds.d, 0);
  let fitDist = DIST_MIN;
  let distMax = DIST_MIN;

  // Alvos (goal) e valores atuais amortecidos (cur).
  let goalX = bX + bW / 2;
  let goalZ = bZ + bD / 2;
  let goalYaw = YAW_HOME;
  let goalPitch = PITCH_HOME;
  let goalDist = DIST_MIN;
  /** Piso do andar em vista (o alvo fica AIM_Y acima dele). */
  let goalElev = 0;
  let curElev = 0;
  let curX = goalX;
  let curZ = goalZ;
  let curYaw = goalYaw;
  let curPitch = goalPitch;
  let curDist = goalDist;

  /** Antes do primeiro update os valores atuais pulam direto para os alvos. */
  let snapPending = true;
  let dirty = true;
  /** Enquanto false, setBounds/resize reenquadram o prédio inteiro. */
  let userMoved = false;
  let followGetter: (() => Vec2 | null) | null = null;
  let wasDrag = false;
  let keyMask = 0;
  /** false = WASD/setas ficam com o avatar controlado (a câmera ignora). */
  let keyPan = true;
  let disposed = false;

  // Ponteiro
  let rectL = 0;
  let rectT = 0;
  let rectW = 1;
  let rectH = 1;
  let downX = 0;
  let downY = 0;
  let lastX = 0;
  let lastY = 0;
  let moved = false;
  let mouseId = -1;
  let mouseMode = MODE_NONE;
  let anchorValid = false;
  let anchorX = 0;
  let anchorZ = 0;
  const touchId = [-1, -1];
  const touchX = [0, 0];
  const touchY = [0, 0];
  let touchCount = 0;
  let pinchCx = 0;
  let pinchCy = 0;
  let pinchSpan = 0;
  let pinchAngle = 0;
  let gestureScale = 1;

  // Saída do raycast (sem alocar).
  let hitX = 0;
  let hitZ = 0;

  // ─── Enquadramento ──────────────────────────────────────────────────────────

  /**
   * Distância mínima para os 8 cantos (piso e topo das paredes) caberem na tela
   * na vista padrão. Fechado: profundidade = D - along, e xc/yc não dependem de D.
   */
  function computeFit(): number {
    const sy = Math.sin(YAW_HOME);
    const cy = Math.cos(YAW_HOME);
    const sp = Math.sin(PITCH_HOME);
    const cp = Math.cos(PITCH_HOME);
    const limX = tanHalfFov * camera.aspect * FIT_MARGIN;
    const limY = tanHalfFov * FIT_MARGIN;
    const tx = bX + bW / 2;
    const tz = bZ + bD / 2;
    let need = 0;
    for (let i = 0; i < 8; i++) {
      const px = (i & 1 ? bX + bW : bX) - tx;
      const pz = (i & 2 ? bZ + bD : bZ) - tz;
      const py = (i & 4 ? FIT_TOP_Y : 0) - AIM_Y;
      const along = px * sy * cp + py * sp + pz * cy * cp;
      const xc = px * cy - pz * sy;
      const yc = -px * sp * sy + py * cp - pz * sp * cy;
      need = Math.max(need, along + Math.abs(xc) / limX, along + Math.abs(yc) / limY);
    }
    return need;
  }

  function recomputeLimits(): void {
    fitDist = Math.max(DIST_MIN, computeFit());
    distMax = Math.max(DIST_MIN, fitDist * DIST_MAX_OVER_FIT);
    if (!userMoved) {
      goalX = bX + bW / 2;
      goalZ = bZ + bD / 2;
      goalDist = fitDist;
    }
    goalDist = clamp(goalDist, DIST_MIN, distMax);
  }

  /**
   * Pan nunca leva o alvo para fora de bounds, mas se ele já estiver fora (foco
   * ou follow num ponto do jardim) permite voltar sem pulo.
   */
  function clampGoalTarget(prevX: number, prevZ: number): void {
    goalX = clamp(goalX, Math.min(bX, prevX), Math.max(bX + bW, prevX));
    goalZ = clamp(goalZ, Math.min(bZ, prevZ), Math.max(bZ + bD, prevZ));
  }

  // ─── Raycast na câmera-alvo ─────────────────────────────────────────────────

  /**
   * Interseção do raio (NDC) com o plano horizontal y = planeY usando o estado
   * ALVO da câmera: o pan fica exato e idempotente mesmo com o amortecimento
   * ainda em curso. Resultado em hitX/hitZ.
   */
  function castGoal(nx: number, ny: number, planeY: number): boolean {
    const sy = Math.sin(goalYaw);
    const cy = Math.cos(goalYaw);
    const sp = Math.sin(goalPitch);
    const cp = Math.cos(goalPitch);
    const ox = goalX + sy * cp * goalDist;
    const oy = goalElev + AIM_Y + sp * goalDist;
    const oz = goalZ + cy * cp * goalDist;
    const ax = nx * tanHalfFov * camera.aspect;
    const ay = ny * tanHalfFov;
    // dir = right * ax + up * ay - back
    const dx = cy * ax - sp * sy * ay - sy * cp;
    const dy = cp * ay - sp;
    const dz = -sy * ax - sp * cy * ay - cy * cp;
    if (dy > -1e-4) return false;
    const t = (planeY - oy) / dy;
    if (t <= 0 || t > FAR) return false;
    hitX = ox + dx * t;
    hitZ = oz + dz * t;
    return true;
  }

  function refreshRect(): void {
    const r = dom.getBoundingClientRect();
    rectL = r.left;
    rectT = r.top;
    rectW = r.width > 0 ? r.width : 1;
    rectH = r.height > 0 ? r.height : 1;
  }

  // Coordenadas pela razão com o bounding rect: robusto a CSS zoom na página.
  function ndcX(clientX: number): number {
    return ((clientX - rectL) / rectW) * 2 - 1;
  }

  function ndcY(clientY: number): number {
    return 1 - ((clientY - rectT) / rectH) * 2;
  }

  // ─── Operações ──────────────────────────────────────────────────────────────

  function setAnchor(clientX: number, clientY: number): void {
    anchorValid = castGoal(ndcX(clientX), ndcY(clientY), goalElev);
    if (anchorValid) {
      anchorX = hitX;
      anchorZ = hitZ;
    }
  }

  /** Mantém o ponto do chão agarrado (âncora) sob o ponteiro. */
  function panTo(clientX: number, clientY: number): void {
    if (!anchorValid) {
      setAnchor(clientX, clientY);
      return;
    }
    if (!castGoal(ndcX(clientX), ndcY(clientY), goalElev)) return;
    followGetter = null;
    userMoved = true;
    const px = goalX;
    const pz = goalZ;
    goalX += anchorX - hitX;
    goalZ += anchorZ - hitZ;
    clampGoalTarget(px, pz);
  }

  /**
   * Zoom multiplicando a distância. Com pivô, o ponto sob o cursor no plano da
   * mira (y = AIM_Y, mesmo plano do alvo) fica parado na tela — exato.
   */
  function zoomToward(factor: number, nx: number, ny: number, pivot: boolean): void {
    if (!Number.isFinite(factor) || factor <= 0) return;
    const oldDist = goalDist;
    const newDist = clamp(oldDist * factor, DIST_MIN, distMax);
    if (newDist === oldDist) return;
    userMoved = true;
    if (pivot && castGoal(nx, ny, goalElev + AIM_Y)) {
      const s = newDist / oldDist;
      const px = goalX;
      const pz = goalZ;
      goalX = hitX + (goalX - hitX) * s;
      goalZ = hitZ + (goalZ - hitZ) * s;
      clampGoalTarget(px, pz);
    }
    goalDist = newDist;
  }

  function rotateStep(dir: 1 | -1): void {
    // Tolerância de 1/4 de passo: perto de um múltiplo conta como "em cima" dele.
    const k = (goalYaw - YAW_HOME) / YAW_STEP;
    const next = dir > 0 ? Math.floor(k + 0.25) + 1 : Math.ceil(k - 0.25) - 1;
    goalYaw = YAW_HOME + next * YAW_STEP;
  }

  function reset(): void {
    followGetter = null;
    userMoved = false;
    // Equivalente de π/4 mais próximo, para não dar voltas inteiras.
    goalYaw = YAW_HOME + Math.round((goalYaw - YAW_HOME) / TWO_PI) * TWO_PI;
    goalPitch = PITCH_HOME;
    goalX = bX + bW / 2;
    goalZ = bZ + bD / 2;
    goalDist = clamp(fitDist, DIST_MIN, distMax);
  }

  function capture(id: number): void {
    try {
      if (!dom.hasPointerCapture(id)) dom.setPointerCapture(id);
    } catch {
      // ponteiro já inativo
    }
  }

  function release(id: number): void {
    try {
      if (dom.hasPointerCapture(id)) dom.releasePointerCapture(id);
    } catch {
      // ponteiro já inativo
    }
  }

  function isUiTarget(t: EventTarget | null): boolean {
    if (!(t instanceof Element) || t === dom) return false;
    const hit = t.closest(UI_SELECTOR);
    return hit !== null && hit !== dom && dom.contains(hit);
  }

  // ─── Mouse / caneta ─────────────────────────────────────────────────────────

  function endMouse(): void {
    if (mouseId === -1) return;
    release(mouseId);
    mouseId = -1;
    mouseMode = MODE_NONE;
  }

  function mouseDown(e: PointerEvent): void {
    // pointerup perdido fora do dom antes do limiar: recomeça o gesto.
    if (mouseId !== -1) endMouse();
    const rotate = e.button === 2 || e.button === 1 || (e.button === 0 && (e.ctrlKey || e.altKey));
    if (e.button !== 0 && !rotate) return;
    e.preventDefault();
    dom.focus({ preventScroll: true });
    refreshRect();
    mouseId = e.pointerId;
    mouseMode = rotate ? MODE_ROTATE : MODE_PAN;
    downX = lastX = e.clientX;
    downY = lastY = e.clientY;
    moved = false;
    wasDrag = false;
    if (!rotate) setAnchor(e.clientX, e.clientY);
  }

  function mouseMove(e: PointerEvent): void {
    if (e.pointerId !== mouseId) return;
    if (e.buttons === 0) {
      endMouse();
      return;
    }
    if (!moved) {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) <= DRAG_THRESHOLD_PX) return;
      moved = true;
      wasDrag = true;
      // Captura só após o limiar: um clique simples mantém o alvo original do click.
      capture(e.pointerId);
    }
    if (mouseMode === MODE_ROTATE) {
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      goalYaw -= (TWO_PI * dx * ROTATE_SPEED) / rectH;
      goalPitch = clamp(goalPitch + (TWO_PI * dy * ROTATE_SPEED) / rectH, PITCH_MIN, PITCH_MAX);
    } else {
      panTo(e.clientX, e.clientY);
    }
    lastX = e.clientX;
    lastY = e.clientY;
  }

  // ─── Toque ──────────────────────────────────────────────────────────────────

  function touchSlot(id: number): number {
    return touchId[0] === id ? 0 : touchId[1] === id ? 1 : -1;
  }

  function beginPinch(): void {
    const dx = touchX[1] - touchX[0];
    const dy = touchY[1] - touchY[0];
    pinchCx = (touchX[0] + touchX[1]) / 2;
    pinchCy = (touchY[0] + touchY[1]) / 2;
    pinchSpan = Math.hypot(dx, dy);
    pinchAngle = Math.atan2(dy, dx);
  }

  function pinchStep(): void {
    const dx = touchX[1] - touchX[0];
    const dy = touchY[1] - touchY[0];
    const cx = (touchX[0] + touchX[1]) / 2;
    const cy = (touchY[0] + touchY[1]) / 2;
    const span = Math.hypot(dx, dy);
    const angle = Math.atan2(dy, dx);
    const nx = ndcX(cx);
    const ny = ndcY(cy);
    const following = followGetter !== null;
    userMoved = true;

    // 1) Arrasto do centro: o chão sob o centro anterior vai para o centro novo.
    if (!following && castGoal(ndcX(pinchCx), ndcY(pinchCy), goalElev)) {
      const ax = hitX;
      const az = hitZ;
      if (castGoal(nx, ny, goalElev)) {
        const px = goalX;
        const pz = goalZ;
        goalX += ax - hitX;
        goalZ += az - hitZ;
        clampGoalTarget(px, pz);
      }
    }

    // 2) Pinça: zoom em direção ao centro dos dedos.
    if (span > 1 && pinchSpan > 1) zoomToward(pinchSpan / span, nx, ny, !following);

    // 3) Torção: gira o conjunto câmera+alvo em volta da vertical sob o centro,
    // o que mantém esse ponto parado na tela (yaw += ângulo segue os dedos).
    const da = wrapAngle(angle - pinchAngle);
    if (da !== 0) {
      const pivot = !following && castGoal(nx, ny, goalElev + AIM_Y);
      goalYaw += da;
      if (pivot) {
        const c = Math.cos(da);
        const s = Math.sin(da);
        const rx = goalX - hitX;
        const rz = goalZ - hitZ;
        goalX = hitX + rx * c + rz * s;
        goalZ = hitZ - rx * s + rz * c;
      }
    }

    pinchCx = cx;
    pinchCy = cy;
    pinchSpan = span;
    pinchAngle = angle;
  }

  function touchDown(e: PointerEvent): void {
    const slot = touchId[0] === -1 ? 0 : touchId[1] === -1 ? 1 : -1;
    if (slot === -1) return;
    e.preventDefault();
    touchId[slot] = e.pointerId;
    touchX[slot] = e.clientX;
    touchY[slot] = e.clientY;
    touchCount++;
    if (touchCount === 1) {
      refreshRect();
      downX = e.clientX;
      downY = e.clientY;
      moved = false;
      wasDrag = false;
      setAnchor(e.clientX, e.clientY);
    } else {
      // Dois dedos nunca viram clique.
      moved = true;
      wasDrag = true;
      capture(touchId[0]);
      capture(touchId[1]);
      beginPinch();
    }
  }

  function touchMove(e: PointerEvent): void {
    const slot = touchSlot(e.pointerId);
    if (slot === -1) return;
    touchX[slot] = e.clientX;
    touchY[slot] = e.clientY;
    if (touchCount === 2) {
      pinchStep();
      return;
    }
    if (!moved) {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) <= DRAG_THRESHOLD_PX) return;
      moved = true;
      wasDrag = true;
      capture(e.pointerId);
    }
    panTo(e.clientX, e.clientY);
  }

  function touchUp(e: PointerEvent): void {
    const slot = touchSlot(e.pointerId);
    if (slot === -1) return;
    touchId[slot] = -1;
    touchCount--;
    release(e.pointerId);
    if (touchCount === 1) {
      // O dedo que ficou passa a arrastar a partir de onde está.
      const other = slot === 0 ? 1 : 0;
      setAnchor(touchX[other], touchY[other]);
    }
  }

  // ─── Listeners ──────────────────────────────────────────────────────────────

  function onPointerDown(e: PointerEvent): void {
    if (isUiTarget(e.target)) return;
    if (e.pointerType === 'touch') touchDown(e);
    else mouseDown(e);
  }

  function onPointerMove(e: PointerEvent): void {
    if (e.pointerType === 'touch') touchMove(e);
    else mouseMove(e);
  }

  function onPointerUp(e: PointerEvent): void {
    if (e.pointerType === 'touch') touchUp(e);
    else if (e.pointerId === mouseId) endMouse();
  }

  /**
   * Só a perda da NOSSA captura encerra o gesto: ao capturarmos um toque, o
   * filho que tinha a captura implícita (canvas) recebe lostpointercapture, que
   * borbulha até aqui e não pode ser confundido com o fim do toque.
   */
  function onLostCapture(e: PointerEvent): void {
    if (e.target === dom) onPointerUp(e);
  }

  function onWheel(e: WheelEvent): void {
    if (isUiTarget(e.target)) return;
    e.preventDefault();
    refreshRect();
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 16;
    else if (e.deltaMode === 2) dy *= rectH;
    const factor = clamp(Math.exp(dy * (e.ctrlKey ? WHEEL_PINCH_SPEED : WHEEL_SPEED)), 0.5, 2);
    if (followGetter !== null) zoomToward(factor, 0, 0, false);
    else zoomToward(factor, ndcX(e.clientX), ndcY(e.clientY), true);
  }

  function onGestureStart(e: Event): void {
    e.preventDefault();
    gestureScale = 1;
  }

  function onGestureChange(e: Event): void {
    e.preventDefault();
    // iOS também dispara gesture* na pinça por toque, já tratada pelos pointer events.
    if (touchCount > 0) return;
    const g = e as SafariGestureEvent;
    const scale = g.scale;
    if (typeof scale !== 'number' || scale <= 0) return;
    const factor = gestureScale / scale;
    gestureScale = scale;
    refreshRect();
    const px = g.clientX;
    const py = g.clientY;
    if (followGetter === null && typeof px === 'number' && typeof py === 'number') {
      zoomToward(factor, ndcX(px), ndcY(py), true);
    } else {
      zoomToward(factor, 0, 0, false);
    }
  }

  function onContextMenu(e: MouseEvent): void {
    e.preventDefault();
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey || isEditable(e.target)) return;
    const flag = keyPan ? panKeyFlag(e.code) : 0;
    if (flag !== 0) {
      keyMask |= flag;
      e.preventDefault();
      return;
    }
    if (e.code === 'KeyQ' || e.code === 'KeyE') {
      if (!e.repeat) rotateStep(e.code === 'KeyE' ? 1 : -1);
    } else if (e.code === 'KeyR') {
      if (!e.repeat) reset();
    } else if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') {
      zoomToward(KEY_ZOOM_IN, 0, 0, false);
    } else if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') {
      zoomToward(KEY_ZOOM_OUT, 0, 0, false);
    } else {
      return;
    }
    e.preventDefault();
  }

  function onKeyUp(e: KeyboardEvent): void {
    const flag = panKeyFlag(e.code);
    if (flag !== 0) keyMask &= ~flag;
  }

  function onBlur(): void {
    keyMask = 0;
  }

  const prevTouchAction = dom.style.touchAction;
  const addedTabIndex = !dom.hasAttribute('tabindex');
  dom.style.touchAction = 'none';
  if (addedTabIndex) dom.tabIndex = 0;

  dom.addEventListener('pointerdown', onPointerDown);
  dom.addEventListener('pointermove', onPointerMove);
  dom.addEventListener('pointerup', onPointerUp);
  dom.addEventListener('pointercancel', onPointerUp);
  dom.addEventListener('lostpointercapture', onLostCapture);
  dom.addEventListener('wheel', onWheel, { passive: false });
  dom.addEventListener('gesturestart', onGestureStart);
  dom.addEventListener('gesturechange', onGestureChange);
  dom.addEventListener('contextmenu', onContextMenu);
  dom.addEventListener('keydown', onKeyDown);
  dom.addEventListener('keyup', onKeyUp);
  dom.addEventListener('blur', onBlur);

  recomputeLimits();

  // ─── Loop ───────────────────────────────────────────────────────────────────

  function update(dt: number): boolean {
    const step = dt > 0 ? Math.min(dt, MAX_DT) : 0;

    if (keyMask !== 0 && step > 0) {
      let f = 0;
      let r = 0;
      if (keyMask & KEY_FWD) f += 1;
      if (keyMask & KEY_BACK) f -= 1;
      if (keyMask & KEY_RIGHT) r += 1;
      if (keyMask & KEY_LEFT) r -= 1;
      if (f !== 0 || r !== 0) {
        const sy = Math.sin(curYaw);
        const cy = Math.cos(curYaw);
        const k = (goalDist * KEY_PAN_SPEED * step) / Math.hypot(f, r);
        const px = goalX;
        const pz = goalZ;
        // frente na tela = -viewDir; direita = (cos yaw, -sin yaw)
        goalX += (-sy * f + cy * r) * k;
        goalZ += (-cy * f - sy * r) * k;
        clampGoalTarget(px, pz);
        followGetter = null;
        userMoved = true;
      }
    }

    if (followGetter !== null) {
      const p = followGetter();
      if (p !== null) {
        goalX = p[0];
        goalZ = p[1];
      }
    }

    let changed = dirty;
    dirty = false;

    if (snapPending) {
      snapPending = false;
      curX = goalX;
      curZ = goalZ;
      curYaw = goalYaw;
      curPitch = goalPitch;
      curDist = goalDist;
      curElev = goalElev;
      changed = true;
    } else if (step > 0) {
      const a = 1 - Math.exp(-step * DAMP_K);
      const grabbing = moved && (mouseMode === MODE_PAN || touchCount > 0);
      const aT = grabbing ? 1 - Math.exp(-step * GRAB_DAMP_K) : a;
      let v = damp(curX, goalX, aT, EPS_POS);
      if (v !== curX) {
        curX = v;
        changed = true;
      }
      v = damp(curZ, goalZ, aT, EPS_POS);
      if (v !== curZ) {
        curZ = v;
        changed = true;
      }
      v = damp(curYaw, goalYaw, a, EPS_ANG);
      if (v !== curYaw) {
        curYaw = v;
        changed = true;
      }
      v = damp(curPitch, goalPitch, a, EPS_ANG);
      if (v !== curPitch) {
        curPitch = v;
        changed = true;
      }
      v = damp(curDist, goalDist, a, EPS_POS);
      if (v !== curDist) {
        curDist = v;
        changed = true;
      }
      v = damp(curElev, goalElev, 1 - Math.exp(-step * ELEV_DAMP_K), EPS_POS);
      if (v !== curElev) {
        curElev = v;
        changed = true;
      }
    }

    if (changed) {
      const sy = Math.sin(curYaw);
      const cy = Math.cos(curYaw);
      const sp = Math.sin(curPitch);
      const cp = Math.cos(curPitch);
      const aimY = curElev + AIM_Y;
      camera.position.set(curX + sy * cp * curDist, aimY + sp * curDist, curZ + cy * cp * curDist);
      camera.lookAt(curX, aimY, curZ);
      viewDir[0] = sy;
      viewDir[1] = cy;
    }
    return changed;
  }

  return {
    camera,
    viewDir,
    setBounds(r: Rect): void {
      bX = r.x;
      bZ = r.z;
      bW = Math.max(r.w, 0);
      bD = Math.max(r.d, 0);
      recomputeLimits();
    },
    rotateStep,
    zoomBy(factor: number): void {
      zoomToward(factor, 0, 0, false);
    },
    focus(x: number, z: number, distance?: number): void {
      followGetter = null;
      userMoved = true;
      goalX = x;
      goalZ = z;
      if (distance !== undefined && Number.isFinite(distance)) {
        goalDist = clamp(distance, DIST_MIN, distMax);
      }
    },
    follow(get: (() => Vec2 | null) | null): void {
      followGetter = get;
      if (get !== null) userMoved = true;
    },
    get following(): boolean {
      return followGetter !== null;
    },
    setKeyPan(on: boolean): void {
      keyPan = on;
      if (!on) keyMask = 0;
    },
    setElevation(y: number, instant = false): void {
      if (!Number.isFinite(y)) return;
      goalElev = y;
      if (instant) {
        curElev = y;
        dirty = true;
      }
    },
    get elevation(): number {
      return curElev;
    },
    reset,
    resize(width: number, height: number): void {
      if (!(width > 0 && height > 0)) return;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      recomputeLimits();
      dirty = true;
    },
    update,
    consumeDrag(): boolean {
      const v = wasDrag;
      wasDrag = false;
      return v;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      dom.removeEventListener('pointerdown', onPointerDown);
      dom.removeEventListener('pointermove', onPointerMove);
      dom.removeEventListener('pointerup', onPointerUp);
      dom.removeEventListener('pointercancel', onPointerUp);
      dom.removeEventListener('lostpointercapture', onLostCapture);
      dom.removeEventListener('wheel', onWheel);
      dom.removeEventListener('gesturestart', onGestureStart);
      dom.removeEventListener('gesturechange', onGestureChange);
      dom.removeEventListener('contextmenu', onContextMenu);
      dom.removeEventListener('keydown', onKeyDown);
      dom.removeEventListener('keyup', onKeyUp);
      dom.removeEventListener('blur', onBlur);
      if (mouseId !== -1) release(mouseId);
      if (touchId[0] !== -1) release(touchId[0]);
      if (touchId[1] !== -1) release(touchId[1]);
      mouseId = -1;
      mouseMode = MODE_NONE;
      touchId[0] = -1;
      touchId[1] = -1;
      touchCount = 0;
      keyMask = 0;
      followGetter = null;
      dom.style.touchAction = prevTouchAction;
      if (addedTabIndex) dom.removeAttribute('tabindex');
    },
  };
}
