/**
 * OfficeEngine — cola entre planta, simulação e render.
 *
 * Ciclo: setInput() monta planta → navegação (uma grade por andar) → mundo → personagens →
 * simulação. Loop rAF (pausa fora da tela/aba oculta): câmera → paredes → simulação → poses
 * dos personagens → eventos (balões, pacotes, feed, monitores) → render.
 * Sombras são estáticas: o shadow map só é refeito quando paredes/hora/andar mudam.
 *
 * Andares: um andar fica em vista (setLevel). O mundo mostra os de baixo como casca e esconde
 * os de cima; personagens, balões, rótulos de sala e cliques valem só para o andar em vista;
 * a câmera mira o piso dele. Seguir alguém troca o andar quando a pessoa troca.
 */
import * as THREE from 'three';
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { buildFloorPlan } from './layout';
import { applyDecor, cloneDecor, emptyDecor, roomInfos } from './decor';
import { createDecorController, type DecorController } from './decor-controller';
import { NavGrid } from './nav';
import { OfficeSim } from './sim';
import { deriveWork, diffDemands } from './live';
import { dialogue } from './dialogue';
import { buildWorld, planLevels, type LeveledWorld } from './world';
import { buildFurniture } from './furniture';
import { createTextureKit } from './textures';
import { createCharacter, lookForAgent, type LevelCharacterHandle } from './character';
import { createCameraController } from './camera';
import { C, createMaterials, hashString, safeHex } from './palette';
import { CEO_ID } from './types';
import type {
  AgentPose,
  BubbleKind,
  DecorOverrides,
  DemandLike,
  FeedEntry,
  FloorPlan,
  LevelInfo,
  OfficeAgent,
  OfficeEngineCallbacks,
  OfficeInput,
  QualityMode,
  Rect,
  SimEvent,
  SystemStatus,
  TimeOfDayMode,
  WallMode,
} from './types';
import type { OfficeEngineApi, OfficeStats } from './contracts';

// ─── Constantes ──────────────────────────────────────────────────────────────

const MAX_FEED = 50;
const MAX_CHAT_BUBBLES = 6;
const MAX_CHAT_BUBBLES_FAR = 3;
const PACKET_DURATION = 1.8;
const MAX_PACKETS = 10;
/** Escala da tela (px por metro) abaixo da qual os nomes somem e os balões encolhem. */
const NAME_MIN_PPM = 34;
/** Acima disso a câmera está perto o bastante para os rótulos de sala atrapalharem. */
const ROOM_LABEL_MAX_PPM = 80;
/** Vista geral em tela pequena (celular): conversa fiada some, rótulos encolhem. */
const TINY_MAX_PPM = 14;
const LABEL_TARGET_Y = 0.6;
const PIXEL_RATIO: Record<QualityMode, number> = { high: 2, balanced: 1.5, low: 1 };
const SHADOW_SIZE: Record<QualityMode, number> = { high: 2048, balanced: 1024, low: 0 };
const BR_TZ = 'America/Sao_Paulo';
/** Altura dos assentos para o clique "sentar aqui" (acima do piso do andar). */
const SEAT_PICK_Y = 0.38;
/** Rebuild/troca instantânea: avança a animação de andar até o fim de uma vez. */
const SETTLE_DT = 10;

interface LightPreset {
  sun: string;
  sunIntensity: number;
  sky: string;
  ground: string;
  hemiIntensity: number;
  envIntensity: number;
  exposure: number;
  /** Elevação (rad) e azimute (rad) do sol. */
  elevation: number;
  azimuth: number;
  bgTop: string;
  bgBottom: string;
}

const PRESETS: Record<'day' | 'sunset' | 'night', LightPreset> = {
  day: {
    sun: '#FFF3DE',
    sunIntensity: 2.5,
    sky: '#E4EDF0',
    ground: '#8A7A5A',
    hemiIntensity: 1.15,
    envIntensity: 0.4,
    exposure: 1.0,
    elevation: 0.95,
    azimuth: 0.75,
    bgTop: '#2A332B',
    bgBottom: '#0F1410',
  },
  sunset: {
    sun: '#FFB46B',
    sunIntensity: 2.1,
    sky: '#F2C9A2',
    ground: '#6B5540',
    hemiIntensity: 0.85,
    envIntensity: 0.3,
    exposure: 1.05,
    elevation: 0.42,
    azimuth: -0.95,
    bgTop: '#3A2E26',
    bgBottom: '#121010',
  },
  night: {
    sun: '#9FB4D8',
    sunIntensity: 0.45,
    sky: '#2A3A55',
    ground: '#1A1D18',
    hemiIntensity: 0.42,
    envIntensity: 0.12,
    exposure: 1.18,
    elevation: 0.9,
    azimuth: 2.2,
    bgTop: '#141B26',
    bgBottom: '#07090C',
  },
};

// ─── Utilitários ─────────────────────────────────────────────────────────────

const _c1 = new THREE.Color();
const _fwd = new THREE.Vector3();
const _c2 = new THREE.Color();

function lerpHex(a: string, b: string, t: number): string {
  _c1.set(a);
  _c2.set(b);
  _c1.lerp(_c2, t);
  return `#${_c1.getHexString()}`;
}

function lerpPreset(a: LightPreset, b: LightPreset, t: number): LightPreset {
  const l = (x: number, y: number) => x + (y - x) * t;
  return {
    sun: lerpHex(a.sun, b.sun, t),
    sunIntensity: l(a.sunIntensity, b.sunIntensity),
    sky: lerpHex(a.sky, b.sky, t),
    ground: lerpHex(a.ground, b.ground, t),
    hemiIntensity: l(a.hemiIntensity, b.hemiIntensity),
    envIntensity: l(a.envIntensity, b.envIntensity),
    exposure: l(a.exposure, b.exposure),
    elevation: l(a.elevation, b.elevation),
    azimuth: l(a.azimuth, b.azimuth),
    bgTop: lerpHex(a.bgTop, b.bgTop, t),
    bgBottom: lerpHex(a.bgBottom, b.bgBottom, t),
  };
}

const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);

/** Hora decimal atual em São Paulo. */
function brHour(nowMs: number): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: BR_TZ, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(nowMs));
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 12) % 24;
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return h + m / 60;
}

/** Iluminação + fator noite (0..1) para o modo/hora. */
function lightFor(mode: TimeOfDayMode, nowMs: number): { preset: LightPreset; night: number } {
  if (mode === 'day') return { preset: PRESETS.day, night: 0 };
  if (mode === 'sunset') return { preset: PRESETS.sunset, night: 0.35 };
  if (mode === 'night') return { preset: PRESETS.night, night: 1 };
  const h = brHour(nowMs);
  // 7–16 dia · 16–18.3 entardecer · 18.3–19.5 anoitecer · 19.5–5.5 noite · 5.5–7 amanhecer
  if (h >= 7 && h < 16) return { preset: PRESETS.day, night: 0 };
  if (h >= 16 && h < 18.3) {
    const t = smooth(clamp01((h - 16) / 2.3));
    return { preset: lerpPreset(PRESETS.day, PRESETS.sunset, t), night: 0.35 * t };
  }
  if (h >= 18.3 && h < 19.5) {
    const t = smooth(clamp01((h - 18.3) / 1.2));
    return { preset: lerpPreset(PRESETS.sunset, PRESETS.night, t), night: 0.35 + 0.65 * t };
  }
  if (h >= 5.5 && h < 7) {
    const t = smooth(clamp01((h - 5.5) / 1.5));
    return { preset: lerpPreset(PRESETS.night, PRESETS.sunset, t * 0.6), night: 1 - t };
  }
  return { preset: PRESETS.night, night: 1 };
}

function unionRect(a: Rect, b: Rect): Rect {
  const x0 = Math.min(a.x, b.x);
  const z0 = Math.min(a.z, b.z);
  const x1 = Math.max(a.x + a.w, b.x + b.w);
  const z1 = Math.max(a.z + a.d, b.z + b.d);
  return { x: x0, z: z0, w: x1 - x0, d: z1 - z0 };
}

function structureKey(input: OfficeInput): string {
  const agents = input.agents
    .map((a) => `${a.id}|${a.sectorId ?? ''}|${a.isSupervisor ? 1 : 0}|${a.human ? 1 : 0}|${a.name}|${a.role}|${a.color ?? ''}`)
    .sort()
    .join(';');
  const sectors = input.sectors
    .map((s) => `${s.id}|${s.name}|${s.color}|${s.sortOrder}`)
    .sort()
    .join(';');
  return `${input.companyName}#${input.ceoName ?? ''}#${agents}#${sectors}`;
}

function el(tag: string, className: string, text?: string): HTMLElement {
  const e = document.createElement(tag);
  e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

// ─── Estruturas internas ─────────────────────────────────────────────────────

interface Actor {
  agent: OfficeAgent;
  color: string;
  char: LevelCharacterHandle;
  name: CSS2DObject;
  nameEl: HTMLElement;
  bubble: CSS2DObject;
  bubbleEl: HTMLElement;
  bubbleText: HTMLElement;
  bubbleName: HTMLElement;
  bubbleUntil: number;
  bubbleKind: BubbleKind | null;
  bubbleShownAt: number;
  hideTimer: number | null;
  visible: boolean;
}

interface Packet {
  active: boolean;
  from: THREE.Vector3;
  to: THREE.Vector3;
  ctrl: THREE.Vector3;
  t: number;
  group: THREE.Group;
  core: THREE.Mesh;
  halo: THREE.Mesh;
  label: CSS2DObject;
  labelEl: HTMLElement;
}

interface Scene3D {
  /** Planta procedural, sem overrides de decoração. */
  basePlan: FloorPlan;
  /** Planta em vigor (base + overrides); o controller de decoração troca a cada edição. */
  plan: FloorPlan;
  world: LeveledWorld;
  sim: OfficeSim;
  actors: Map<string, Actor>;
  hitboxes: THREE.Object3D[];
  /** userData.level = andar da sala (só os do andar em vista aparecem). */
  roomLabels: CSS2DObject[];
  levels: LevelInfo[];
  /** Elevação por índice de andar. */
  elevations: number[];
  /** Andar em vista e a altura do piso dele (o controller de decoração edita só este andar). */
  level: number;
  elevation: number;
  agentIds: Set<string>;
  supervisorId: string | null;
  ceoId: string | null;
}

// ─── Engine ──────────────────────────────────────────────────────────────────

export function createOfficeEngine(
  container: HTMLElement,
  cb: OfficeEngineCallbacks,
  opts: { quality?: QualityMode } = {},
): OfficeEngineApi {
  let quality: QualityMode = opts.quality ?? 'balanced';

  // DOM: canvas + camada de rótulos (CSS2D) dentro do container.
  const canvas = document.createElement('canvas');
  canvas.className = 'office-canvas';
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', 'Escritório 3D dos colaboradores digitais');
  Object.assign(canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', outline: 'none', display: 'block' });

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: quality !== 'low',
      alpha: true,
      powerPreference: 'high-performance',
      stencil: false,
    });
  } catch (err) {
    throw new Error(`WebGL indisponível: ${err instanceof Error ? err.message : String(err)}`);
  }
  container.appendChild(canvas);

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.setClearColor(0x000000, 0);
  renderer.shadowMap.enabled = SHADOW_SIZE[quality] > 0;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const labels = new CSS2DRenderer();
  labels.domElement.className = 'office-labels';
  Object.assign(labels.domElement.style, { position: 'absolute', inset: '0', pointerEvents: 'none', overflow: 'hidden' });
  container.appendChild(labels.domElement);

  const scene = new THREE.Scene();
  const mats = createMaterials();
  const tex = createTextureKit();

  const pmrem = new THREE.PMREMGenerator(renderer);
  const roomEnv = new RoomEnvironment();
  let envMap = pmrem.fromScene(roomEnv, 0.04).texture;
  scene.environment = envMap;
  pmrem.dispose();

  const hemi = new THREE.HemisphereLight('#ffffff', '#888888', 1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#ffffff', 2);
  sun.castShadow = SHADOW_SIZE[quality] > 0;
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.025;
  scene.add(sun);
  scene.add(sun.target);

  const cam = createCameraController(canvas, { x: -15, z: -10, w: 30, d: 20 });

  // Estado
  let current: Scene3D | null = null;
  let currentKey = '';
  let pendingInput: OfficeInput | null = null;
  let lastInput: OfficeInput | null = null;
  let buildTimer: number | null = null;
  let firstBuild = true;
  let demands: DemandLike[] = [];
  let prevDemands: DemandLike[] | null = null;
  let wallMode: WallMode = 'cutaway';
  let timeMode: TimeOfDayMode = 'auto';
  let showNames = false;
  let showRoomLabels = true;
  let selectedId: string | null = null;
  let hoveredId: string | null = null;
  let shadowDirty = true;
  let lightCheckAt = 0;
  let disposed = false;
  let inView = true;
  let labelsFar = false;
  let labelsTiny = false;
  let pageVisible = !document.hidden;
  let loopDead = false;
  let contextLost = false;
  let builtCompany: string | null = null;
  let lastFollowing = false;
  let avatarControl = false;
  /** Telhado da planta sem laje (comportamento antigo). Com laje, o "telhado" é o andar da laje. */
  let legacyRoofOn = false;
  /** Andar em vista (sobrevive aos rebuilds enquanto existir na planta). */
  let activeLevel = 0;
  /** Andar anterior: os personagens dele seguem à vista enquanto a troca anima. */
  let prevLevel = 0;
  /** Andar a que "tirar o telhado" volta quando a laje está em vista. */
  let levelBeforeRoof: number | null = null;
  /** Quem a câmera segue (para trocar de andar junto) e o último andar visto dele. */
  let followId: string | null = null;
  let followSeenLevel = 0;
  /** Avatar mandado a outro andar: a câmera passa a segui-lo quando ele chega ao andar em vista. */
  let pendingCeoFollow = false;
  let lastAllHands = false;
  let decorOverrides: DecorOverrides = emptyDecor();
  /** Presente só no modo decoração. */
  let decor: DecorController | null = null;
  /** Tempo congelado dos personagens enquanto decora (pose parada, sem respirar/digitar). */
  let decorTime = 0;
  /** Status real dos sistemas (telão + infra); sobrevive aos rebuilds. */
  let systemStatus: SystemStatus | null = null;
  let systemStatusKey = 'null';
  /** Componentes fora do normal (degradado ou fora do ar). */
  let incidentNames: string[] = [];
  /** Componentes em manutenção programada (não são incidente). */
  let maintenanceNames: string[] = [];
  const steerKeys = new Set<string>();
  let steerSent: [number, number] = [0, 0];
  let rafId = 0;
  let lastT = 0;
  let frameAcc = 0;
  let time = 0;
  let feedSeq = 0;
  const feed: FeedEntry[] = [];
  const packets: Packet[] = [];

  // ─── Andares ──────────────────────────────────────────────────────────────

  const GROUND_INFO: LevelInfo = { index: 0, label: 'Térreo', elevation: 0, kind: 'floor' };

  function levelList(): LevelInfo[] {
    return current?.levels ?? [GROUND_INFO];
  }

  function roofLevel(): number | null {
    return levelList().find((l) => l.kind === 'roof')?.index ?? null;
  }

  /** Altura `y` (na escada) fica entre o andar `level` e um vizinho dele: o lance liga esse andar. */
  function onStairOf(y: number, level: number): boolean {
    const list = levelList();
    const e = list.find((l) => l.index === level)?.elevation;
    if (e === undefined) return false;
    if (y >= e) return !list.some((l) => l.elevation > e && l.elevation < y);
    return !list.some((l) => l.elevation < e && l.elevation > y);
  }

  /** Põe um andar em vista: mundo (casca/escondidos), câmera, decoração e aviso à UI. */
  function showLevel(level: number): void {
    if (level === activeLevel) return;
    const info = levelList().find((l) => l.index === level);
    if (!info) return;
    if (level === roofLevel() && activeLevel !== level) levelBeforeRoof = activeLevel;
    prevLevel = activeLevel;
    activeLevel = level;
    if (current) {
      current.level = level;
      current.elevation = info.elevation;
      current.world.setActiveLevel(level);
    }
    cam.setElevation(info.elevation);
    shadowDirty = true;
    // Pacotes em voo ligam pontas do andar anterior: ficariam soltos no ar.
    for (const p of packets) {
      if (!p.active) continue;
      p.active = false;
      p.group.visible = false;
      p.label.visible = false;
    }
    // Decorando: o controller vê a troca (DecorSceneRef.level) e cancela arraste/seleção do
    // andar anterior, mantendo o item do catálogo em posicionamento no andar novo.
    cb.onLevelChange?.(level);
  }

  /** A câmera segue alguém; se a pessoa trocar de andar (escada), o andar em vista vai junto. */
  function startFollow(id: string): void {
    followId = id;
    followSeenLevel = current?.sim.getPose(id)?.level ?? 0;
    pendingCeoFollow = false;
    cam.follow(() => {
      const p = current?.sim.getPose(id);
      return p && p.visible ? [p.x, p.z] : null;
    });
  }

  function stopFollow(): void {
    followId = null;
    cam.follow(null);
  }

  /** Por frame: troca de andar seguindo alguém e o avatar que chegou ao andar em vista. */
  function trackFollowLevel(): void {
    if (!current) return;
    if (!cam.following) followId = null;
    else if (followId) {
      const p = current.sim.getPose(followId);
      const lv = p?.level ?? 0;
      if (p && p.visible && lv !== followSeenLevel) {
        followSeenLevel = lv;
        showLevel(lv);
      }
    }
    if (!pendingCeoFollow) return;
    const ceo = current.sim.getPose(CEO_ID);
    if (!avatarControl || !ceo || (cam.following && followId !== CEO_ID)) pendingCeoFollow = false;
    else if (ceo.visible && (ceo.level ?? 0) === activeLevel) startFollow(CEO_ID);
  }

  // ─── Tamanho / pixel ratio ────────────────────────────────────────────────

  function applySize(): void {
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (w === 0 || h === 0) return;
    // Sob CSS zoom o canvas é ampliado: compensa no pixel ratio para ficar nítido.
    const rect = container.getBoundingClientRect();
    const zoom = rect.width > 0 ? rect.width / w : 1;
    const pr = Math.min(window.devicePixelRatio * zoom, PIXEL_RATIO[quality] * Math.max(1, zoom));
    renderer.setPixelRatio(Math.max(0.75, pr));
    renderer.setSize(w, h, false);
    labels.setSize(w, h);
    cam.resize(w, h);
  }

  /** Pixels por metro no centro da tela, medidos no plano da mira. */
  function screenPpm(): number {
    const camObj = cam.camera;
    camObj.getWorldDirection(_fwd);
    const dist = _fwd.y < -0.05 ? (camObj.position.y - (cam.elevation + LABEL_TARGET_Y)) / -_fwd.y : camObj.position.length();
    const h = container.clientHeight || 1;
    return h / (2 * Math.max(0.1, dist) * Math.tan(THREE.MathUtils.degToRad(camObj.fov) / 2));
  }

  const ro = new ResizeObserver(() => applySize());
  ro.observe(container);
  const io = new IntersectionObserver((entries) => {
    inView = entries.some((e) => e.isIntersecting);
  });
  io.observe(container);
  const onVisibility = () => {
    pageVisible = !document.hidden;
  };
  document.addEventListener('visibilitychange', onVisibility);

  // Perda de contexto (reset da GPU, sleep/wake, excesso de contextos): o env do
  // PMREM vive só na GPU e precisa ser regerado; a sombra estática, refeita.
  const onCtxLost = () => {
    contextLost = true;
    labels.domElement.style.visibility = 'hidden';
  };
  const onCtxRestored = () => {
    contextLost = false;
    labels.domElement.style.visibility = '';
    const g = new THREE.PMREMGenerator(renderer);
    const next = g.fromScene(roomEnv, 0.04).texture;
    g.dispose();
    envMap.dispose();
    envMap = next;
    scene.environment = envMap;
    shadowDirty = true;
  };
  canvas.addEventListener('webglcontextlost', onCtxLost);
  canvas.addEventListener('webglcontextrestored', onCtxRestored);

  // Janela levada para monitor com outra densidade: o ResizeObserver não dispara.
  let dprMql: MediaQueryList | null = null;
  const onDpr = () => {
    applySize();
    armDpr();
  };
  function armDpr(): void {
    dprMql?.removeEventListener('change', onDpr);
    dprMql = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    dprMql.addEventListener('change', onDpr);
  }
  armDpr();

  // ─── Luz / hora do dia ────────────────────────────────────────────────────

  function applyLighting(): void {
    const { preset, night } = lightFor(timeMode, Date.now());
    sun.color.set(preset.sun);
    sun.intensity = preset.sunIntensity;
    hemi.color.set(preset.sky);
    hemi.groundColor.set(preset.ground);
    hemi.intensity = preset.hemiIntensity;
    scene.environmentIntensity = preset.envIntensity;
    renderer.toneMappingExposure = preset.exposure;

    const site = current?.world.site ?? { x: -20, z: -15, w: 40, d: 30 };
    const cx = site.x + site.w / 2;
    const cz = site.z + site.d / 2;
    const radius = Math.hypot(site.w, site.d) / 2 + 4;
    const dist = radius + 30;
    sun.position.set(
      cx + Math.cos(preset.elevation) * Math.sin(preset.azimuth) * dist,
      Math.sin(preset.elevation) * dist,
      cz + Math.cos(preset.elevation) * Math.cos(preset.azimuth) * dist,
    );
    sun.target.position.set(cx, 0, cz);
    sun.target.updateMatrixWorld();
    const sc = sun.shadow.camera;
    sc.left = -radius;
    sc.right = radius;
    sc.top = radius;
    sc.bottom = -radius;
    sc.near = 1;
    sc.far = dist + radius + 20;
    sc.updateProjectionMatrix();

    current?.world.setNight(night);
    container.style.background = `radial-gradient(120% 90% at 50% 35%, ${preset.bgTop} 0%, ${preset.bgBottom} 100%)`;
    shadowDirty = true;
  }

  function applyShadowQuality(): void {
    const size = SHADOW_SIZE[quality];
    renderer.shadowMap.enabled = size > 0;
    sun.castShadow = size > 0;
    if (size > 0 && sun.shadow.mapSize.x !== size) {
      sun.shadow.mapSize.set(size, size);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
    }
    // Materiais precisam recompilar quando o shadow map liga/desliga.
    scene.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (!m) return;
      (Array.isArray(m) ? m : [m]).forEach((mm) => (mm.needsUpdate = true));
    });
    shadowDirty = true;
  }
  applyShadowQuality();

  // ─── Construção da cena ───────────────────────────────────────────────────

  function makeNameTag(agent: OfficeAgent, color: string): { obj: CSS2DObject; el: HTMLElement } {
    const anchor = el('div', 'office-anchor');
    const tag = el('div', 'office-name');
    tag.style.setProperty('--accent', color);
    const dot = el('span', 'office-name__dot');
    dot.style.background = color;
    tag.append(dot, el('span', 'office-name__text', agent.name));
    if (agent.role) tag.append(el('span', 'office-name__role', agent.human ? 'CEO' : agent.role));
    anchor.appendChild(tag);
    const obj = new CSS2DObject(anchor);
    obj.center.set(0.5, 1);
    obj.visible = false;
    return { obj, el: tag };
  }

  function makeBubble(): { obj: CSS2DObject; el: HTMLElement; text: HTMLElement; name: HTMLElement } {
    const anchor = el('div', 'office-anchor');
    const bubble = el('div', 'office-bubble');
    const name = el('span', 'office-bubble__name');
    const text = el('span', 'office-bubble__text');
    bubble.append(name, text);
    anchor.appendChild(bubble);
    const obj = new CSS2DObject(anchor);
    obj.center.set(0.5, 1);
    obj.visible = false;
    return { obj, el: bubble, text, name };
  }

  function disposeScene(s: Scene3D): void {
    for (const a of s.actors.values()) {
      if (a.hideTimer !== null) window.clearTimeout(a.hideTimer);
      a.char.anchor.remove(a.name, a.bubble);
      a.name.element.remove();
      a.bubble.element.remove();
      scene.remove(a.char.root);
      a.char.dispose();
    }
    for (const l of s.roomLabels) {
      scene.remove(l);
      l.element.remove();
    }
    scene.remove(s.world.root);
    s.world.dispose();
  }

  function build(input: OfficeInput): void {
    const basePlan = buildFloorPlan(input);
    const plan = applyDecor(basePlan, decor ? decor.session : decorOverrides);
    const levels = planLevels(plan);
    // Uma grade por andar (índice = andar), como a simulação espera.
    const navs = NavGrid.forLevels(plan, 0.25);
    const world = buildWorld(plan, { quality, furnish: buildFurniture, mats, tex, editable: decor !== null });
    scene.add(world.root);
    const levelChanged = !levels.some((l) => l.index === activeLevel);
    if (levelChanged) activeLevel = levels[0].index;
    prevLevel = activeLevel;
    if (levelBeforeRoof !== null && !levels.some((l) => l.index === levelBeforeRoof)) levelBeforeRoof = null;
    const elevation = levels.find((l) => l.index === activeLevel)?.elevation ?? 0;
    // Rebuild entra direto no andar em vista (sem a animação de troca).
    world.setActiveLevel(activeLevel);
    world.updateRoof(SETTLE_DT);
    cam.setElevation(elevation, true);
    const roomLevel = new Map(plan.rooms.map((r) => [r.id, r.level ?? 0]));
    const elevOf = (lv: number) => levels.find((l) => l.index === lv)?.elevation ?? 0;

    const sectorColor = new Map(input.sectors.map((s) => [s.id, safeHex(s.color)]));
    const supervisor = input.agents.find((a) => a.isSupervisor) ?? null;
    const ceoId = input.ceoName ? CEO_ID : null;
    const people: OfficeAgent[] = [...input.agents];
    if (input.ceoName && !people.some((a) => a.id === CEO_ID)) {
      people.push({ id: CEO_ID, name: input.ceoName, role: 'CEO', sectorId: null, status: 'online', isSupervisor: false, human: true });
    }

    const actors = new Map<string, Actor>();
    const hitboxes: THREE.Object3D[] = [];
    for (const agent of people) {
      const color = agent.human
        ? C.gold
        : agent.isSupervisor
          ? C.goldBright
          : safeHex(agent.color, (agent.sectorId && sectorColor.get(agent.sectorId)) || C.sage);
      const sectorHex = (agent.sectorId && sectorColor.get(agent.sectorId)) || safeHex(agent.color, C.sage);
      const char = createCharacter(agent.id, lookForAgent(agent, sectorHex), mats);
      scene.add(char.root);
      hitboxes.push(char.hitbox);
      const name = makeNameTag(agent, color);
      const bubble = makeBubble();
      bubble.name.textContent = agent.name;
      char.anchor.add(name.obj, bubble.obj);
      actors.set(agent.id, {
        agent,
        color,
        char,
        name: name.obj,
        nameEl: name.el,
        bubble: bubble.obj,
        bubbleEl: bubble.el,
        bubbleText: bubble.text,
        bubbleName: bubble.name,
        bubbleUntil: 0,
        bubbleKind: null,
        bubbleShownAt: 0,
        hideTimer: null,
        visible: true,
      });
    }

    const roomLabels: CSS2DObject[] = [];
    for (const r of world.roomLabels) {
      const anchor = el('div', 'office-anchor');
      const label = el('div', 'office-room-label', r.text);
      label.style.setProperty('--accent', r.color);
      anchor.appendChild(label);
      const obj = new CSS2DObject(anchor);
      const lv = roomLevel.get(r.roomId) ?? 0;
      obj.userData.level = lv;
      obj.position.set(r.x, elevOf(lv) + 0.05, r.z);
      obj.visible = showRoomLabels && lv === activeLevel;
      scene.add(obj);
      roomLabels.push(obj);
    }

    const sim = new OfficeSim(plan, navs, people, input.sectors, {
      seed: hashString(input.companyName),
      dialogue,
      ceoId,
      supervisorId: supervisor?.id ?? null,
      ceoName: input.ceoName,
    });

    current = {
      basePlan,
      plan,
      world,
      sim,
      actors,
      hitboxes,
      roomLabels,
      levels,
      elevations: levels.reduce<number[]>((acc, l) => ((acc[l.index] = l.elevation), acc), []),
      level: activeLevel,
      elevation,
      agentIds: new Set(input.agents.map((a) => a.id)),
      supervisorId: supervisor?.id ?? null,
      ceoId,
    };

    const frame = unionRect(
      plan.bounds,
      plan.rooms.find((r) => r.kind === 'terrace')?.rect ?? plan.bounds,
    );
    cam.setBounds(unionRect(frame, { x: frame.x - 2, z: frame.z - 2, w: frame.w + 4, d: frame.d + 4 }));
    if (firstBuild) {
      cam.reset();
      firstBuild = false;
    }

    // Rebuild da mesma empresa: diff contra o snapshot atual (sem reencenar nada).
    const replay = prevDemands === null || builtCompany !== input.companyName;
    builtCompany = input.companyName;
    applyDemands(replay);
    if (selectedId && !actors.has(selectedId)) selectedId = null;
    if (selectedId) actors.get(selectedId)?.char.setHighlight('selected', actors.get(selectedId)!.color);
    applyLighting();
    shadowDirty = true;
    if (roofLevel() === null) world.setRoof(legacyRoofOn);
    else legacyRoofOn = false;
    world.setSystemStatus(systemStatus);
    sim.setIncidents(incidentNames, maintenanceNames);
    steerSent = [0, 0];
    if (avatarControl) {
      if (ceoId) sim.setControlled(CEO_ID, true);
      else avatarControl = false;
    }
    decor?.bind(current);
    if (levelChanged) cb.onLevelChange?.(activeLevel);
  }

  function scheduleBuild(input: OfficeInput): void {
    pendingInput = input;
    if (buildTimer !== null) return;
    // Deixa a UI pintar o "Montando o escritório…" antes do trabalho pesado.
    buildTimer = window.setTimeout(() => {
      buildTimer = null;
      const inp = pendingInput;
      pendingInput = null;
      if (!inp || disposed) return;
      try {
        if (current) {
          // Decorando, a sim que sai pode ter eventos de depois do último frame.
          if (decor) forwardFeedOnly(current.sim);
          decor?.bind(null);
          disposeScene(current);
          current = null;
        }
        build(inp);
        if (loopDead) {
          loopDead = false;
          lastT = 0;
          rafId = requestAnimationFrame(frame);
        }
        requestAnimationFrame(() => cb.onReady?.());
      } catch (err) {
        console.error('[office] falha ao montar o escritório', err);
        cb.onError?.(err);
      }
    }, 30);
  }

  // ─── Demandas → trabalho/eventos ──────────────────────────────────────────

  function applyDemands(initial: boolean): void {
    if (!current) return;
    const now = Date.now();
    const mine = demands.filter((d) => current!.agentIds.has(d.agentId));
    current.sim.setWork(deriveWork(mine, current.agentIds, now));
    // Snapshot anterior vazio (cena montada antes das demandas chegarem) = 1ª carga.
    const first = initial || prevDemands === null || prevDemands.length === 0;
    const events = diffDemands(first ? null : prevDemands, mine, {
      agentIds: current.agentIds,
      supervisorId: current.supervisorId,
      ceoId: current.ceoId,
      nowMs: now,
    });
    // Aba oculta: não acumula encenação de algo que ninguém viu.
    if (events.length && pageVisible) current.sim.pushEvents(events);
    prevDemands = mine.map((d) => ({ ...d, dependsOn: [...d.dependsOn] }));
  }

  // ─── Balões ───────────────────────────────────────────────────────────────

  function showBubble(actor: Actor, text: string, kind: BubbleKind, durationMs: number): void {
    if (!current) return;
    const now = performance.now();
    // Limita balões de conversa simultâneos (trabalho/pensamento têm prioridade).
    if (kind === 'chat') {
      // Só os balões à vista contam: conversa em andar escondido não derruba a do andar em vista.
      const active = [...current.actors.values()].filter((a) => a.visible && a.bubbleKind === 'chat' && a.bubbleUntil > now && a !== actor);
      if (active.length >= (labelsFar ? MAX_CHAT_BUBBLES_FAR : MAX_CHAT_BUBBLES)) {
        active.sort((a, b) => a.bubbleShownAt - b.bubbleShownAt);
        hideBubble(active[0], true);
      }
    }
    if (actor.hideTimer !== null) {
      window.clearTimeout(actor.hideTimer);
      actor.hideTimer = null;
    }
    actor.bubbleText.textContent = text;
    actor.bubbleEl.className = `office-bubble is-${kind}`;
    // Reinicia a animação de entrada.
    void actor.bubbleEl.offsetWidth;
    actor.bubbleEl.classList.add('is-in');
    actor.bubbleKind = kind;
    actor.bubbleShownAt = now;
    actor.bubbleUntil = now + durationMs;
    actor.bubble.visible = actor.visible;
  }

  function hideBubble(actor: Actor, immediate = false): void {
    actor.bubbleUntil = 0;
    actor.bubbleKind = null;
    if (immediate) {
      actor.bubble.visible = false;
      actor.bubbleEl.classList.remove('is-in', 'is-out');
      return;
    }
    actor.bubbleEl.classList.remove('is-in');
    actor.bubbleEl.classList.add('is-out');
    actor.hideTimer = window.setTimeout(() => {
      actor.hideTimer = null;
      if (actor.bubbleKind === null) actor.bubble.visible = false;
    }, 240);
  }

  // ─── Pacotes de mensagem (delegação/entrega) ──────────────────────────────

  const packetCoreGeo = new THREE.OctahedronGeometry(0.11, 0);
  const packetHaloGeo = new THREE.SphereGeometry(0.26, 12, 8);
  const packetCoreMat = new THREE.MeshBasicMaterial({ color: C.sageBright });
  const packetHaloMat = new THREE.MeshBasicMaterial({
    color: C.working,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  function acquirePacket(): Packet | null {
    let p = packets.find((x) => !x.active);
    if (!p) {
      if (packets.length >= MAX_PACKETS) return null;
      const group = new THREE.Group();
      const core = new THREE.Mesh(packetCoreGeo, packetCoreMat);
      const halo = new THREE.Mesh(packetHaloGeo, packetHaloMat);
      group.add(core, halo);
      const anchor = el('div', 'office-anchor');
      const chip = el('div', 'office-packet');
      chip.append(el('span', 'office-packet__dot'), el('span', 'office-packet__text'));
      anchor.appendChild(chip);
      const label = new CSS2DObject(anchor);
      label.center.set(0.5, 1.4);
      group.add(label);
      group.visible = false;
      scene.add(group);
      p = {
        active: false,
        from: new THREE.Vector3(),
        to: new THREE.Vector3(),
        ctrl: new THREE.Vector3(),
        t: 0,
        group,
        core,
        halo,
        label,
        labelEl: chip,
      };
      packets.push(p);
    }
    return p;
  }

  /** Ponta do pacote: o personagem (se à vista) ou a mesa dele, desde que no andar em vista. */
  function actorPoint(id: string, out: THREE.Vector3): boolean {
    if (!current) return false;
    const a = current.actors.get(id);
    if (a && a.visible) {
      a.char.anchor.getWorldPosition(out);
      out.y -= 0.25;
      return true;
    }
    const spotId = current.plan.deskByAgent[id];
    const deskLevel = current.plan.spots.find((s) => s.id === spotId)?.level ?? 0;
    if (deskLevel !== activeLevel) return false;
    const desk = current.world.deskAnchor(id);
    if (desk) {
      out.copy(desk);
      return true;
    }
    return false;
  }

  function launchPacket(from: string, to: string, label: string): void {
    const p = acquirePacket();
    if (!p) return;
    if (!actorPoint(from, p.from) || !actorPoint(to, p.to)) return;
    const dist = p.from.distanceTo(p.to);
    p.ctrl.addVectors(p.from, p.to).multiplyScalar(0.5);
    p.ctrl.y = Math.max(p.from.y, p.to.y) + 1.2 + dist * 0.22;
    p.t = 0;
    p.active = true;
    p.group.visible = true;
    p.label.visible = true;
    (p.labelEl.lastChild as HTMLElement).textContent = label;
    p.labelEl.classList.remove('is-out');
  }

  const _pa = new THREE.Vector3();
  const _pb = new THREE.Vector3();
  function updatePackets(dt: number): void {
    for (const p of packets) {
      if (!p.active) continue;
      p.t += dt / PACKET_DURATION;
      if (p.t >= 1.25) {
        p.active = false;
        p.group.visible = false;
        p.label.visible = false;
        continue;
      }
      const k = Math.min(1, p.t);
      const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      // Bézier quadrática from → ctrl → to.
      _pa.lerpVectors(p.from, p.ctrl, e);
      _pb.lerpVectors(p.ctrl, p.to, e);
      p.group.position.lerpVectors(_pa, _pb, e);
      p.core.rotation.y += dt * 4;
      p.core.rotation.x += dt * 2.3;
      const pulse = 1 + Math.sin(time * 10) * 0.12;
      const arrive = p.t > 1 ? 1 + (p.t - 1) * 6 : 1;
      p.halo.scale.setScalar(pulse * arrive);
      p.core.scale.setScalar(p.t > 1 ? Math.max(0.01, 1 - (p.t - 1) * 4) : 1);
      if (p.t > 0.75) p.labelEl.classList.add('is-out');
    }
  }

  // ─── Eventos da simulação ─────────────────────────────────────────────────

  function pushFeed(kind: FeedEntry['kind'], text: string, agentIds: string[]): void {
    const entry: FeedEntry = { id: `f${++feedSeq}`, at: Date.now(), kind, text, agentIds };
    feed.unshift(entry);
    if (feed.length > MAX_FEED) feed.length = MAX_FEED;
    cb.onFeed?.(entry);
  }

  /**
   * Decorando, a sim fica pausada e é trocada ao sair do modo. O feed segue ao vivo (com a
   * hora certa): prevDemands já avançou, então o rebuild não o reemitiria. Balões, pacotes e
   * monitores são descartados: acumulados, estourariam juntos na saída sobre atores que somem.
   */
  function forwardFeedOnly(sim: OfficeSim): void {
    for (const ev of sim.drainEvents()) if (ev.type === 'feed') pushFeed(ev.kind, ev.text, ev.agentIds);
  }

  function handleEvents(events: SimEvent[]): void {
    if (!current) return;
    for (const ev of events) {
      switch (ev.type) {
        case 'say': {
          const a = current.actors.get(ev.agentId);
          if (a) showBubble(a, ev.text, ev.kind, ev.durationMs);
          break;
        }
        case 'packet':
          launchPacket(ev.from, ev.to, ev.label);
          break;
        case 'feed':
          pushFeed(ev.kind, ev.text, ev.agentIds);
          break;
        case 'monitor':
          current.world.setMonitor(ev.agentId, ev.on, ev.activity);
          break;
      }
    }
  }

  // ─── Atores ───────────────────────────────────────────────────────────────

  function updateActors(dt: number, t: number): void {
    if (!current) return;
    const now = performance.now();
    const { world } = current;
    // Durante a troca de andar, quem está no andar anterior continua à vista até ser coberto
    // (subindo) ou ir embora junto com o andar (descendo).
    const crossFade = world.levelAnimating && prevLevel !== activeLevel;
    for (const pose of current.sim.poses()) {
      const a = current.actors.get(pose.id);
      if (!a) continue;
      const lv = pose.level ?? 0;
      const lift = world.levelLift(lv);
      // Desce/sobe junto com o andar quem está no piso dele; na escada (geometria do andar de
      // baixo) fica onde está.
      const elev = current.elevations[lv] ?? 0;
      const floorY = pose.floorY ?? elev;
      const onFloor = Math.abs(floorY - elev) < 0.05;
      // Na escada: à vista nos dois andares que o lance liga (sobe até o patamar, aparece pelo
      // vão), em vez de sumir no meio do lance quando o andar troca.
      const shown = onFloor
        ? lift !== null && (lv === activeLevel || (crossFade && lv === prevLevel))
        : onStairOf(floorY, activeLevel) || (crossFade && onStairOf(floorY, prevLevel));
      // Na escada, acompanha o andar dono do lance (o mais alto cuja elevação não passa dos pés):
      // o lance B mora no 1º andar, que sobe/desce na troca.
      let stairLv = 0;
      if (!onFloor) for (let i = 0; i < current.elevations.length; i++) if (current.elevations[i] <= floorY + 1e-3) stairLv = i;
      a.char.apply(pose, dt, t, onFloor ? (lift ?? 0) : (world.levelLift(stairLv) ?? 0), shown);
      const vis = pose.visible && shown;
      a.char.setIndicator(pose.indicator, vis);
      if (a.visible !== vis) {
        a.visible = vis;
        if (!vis) {
          a.bubble.visible = false;
          if (hoveredId === pose.id) setHovered(null);
        } else if (a.bubbleKind) {
          a.bubble.visible = true;
        }
      }
      if (a.bubbleKind && a.bubbleUntil <= now) hideBubble(a);
      const wantName =
        a.visible &&
        a.bubbleKind === null &&
        ((showNames && !labelsFar) || hoveredId === pose.id || selectedId === pose.id);
      if (a.name.visible !== wantName) a.name.visible = wantName;
    }
  }

  // ─── Seleção / hover ──────────────────────────────────────────────────────

  function highlightFor(id: string): void {
    if (!current) return;
    const a = current.actors.get(id);
    if (!a) return;
    const mode = selectedId === id ? 'selected' : hoveredId === id ? 'hover' : 'none';
    a.char.setHighlight(mode, a.color);
    a.nameEl.classList.toggle('is-selected', selectedId === id);
    a.nameEl.classList.toggle('is-hover', hoveredId === id && selectedId !== id);
  }

  function setHovered(id: string | null): void {
    if (hoveredId === id) return;
    const prev = hoveredId;
    hoveredId = id;
    if (prev) highlightFor(prev);
    if (id) highlightFor(id);
    canvas.style.cursor = id ? 'pointer' : '';
    cb.onHover?.(id);
  }

  function setSelected(id: string | null, notify: boolean): void {
    if (selectedId === id) return;
    const prev = selectedId;
    selectedId = id;
    if (prev) highlightFor(prev);
    if (id) highlightFor(id);
    if (notify) cb.onSelect?.(id);
  }

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let pointerDirty = false;
  let lastPointer: { x: number; y: number } | null = null;

  function pick(clientX: number, clientY: number): string | null {
    if (!current || legacyRoofOn || decor) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, cam.camera);
    const hits = raycaster.intersectObjects(current.hitboxes, false);
    for (const h of hits) {
      const id = h.object.userData.agentId as string | undefined;
      if (!id) continue;
      const a = current.actors.get(id);
      if (a && a.visible) return id;
    }
    return null;
  }

  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return;
    lastPointer = { x: e.clientX, y: e.clientY };
    pointerDirty = true;
  };
  const onPointerLeave = () => {
    lastPointer = null;
    setHovered(null);
  };
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const seatPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -SEAT_PICK_Y);
  const _hit = new THREE.Vector3();
  const _seatHit = new THREE.Vector3();

  /** Ponto do clique no piso do andar em vista e na altura dos assentos (para sentar em sofá/cadeira). */
  function floorPoint(clientX: number, clientY: number): { x: number; z: number; sx: number; sz: number } | null {
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const elev = current?.elevation ?? 0;
    groundPlane.constant = -elev;
    seatPlane.constant = -(elev + SEAT_PICK_Y);
    ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, cam.camera);
    if (!raycaster.ray.intersectPlane(groundPlane, _hit)) return null;
    const seat = raycaster.ray.intersectPlane(seatPlane, _seatHit) ? _seatHit : _hit;
    return { x: _hit.x, z: _hit.z, sx: seat.x, sz: seat.z };
  }

  function followCeo(): void {
    startFollow(CEO_ID);
  }

  const onClick = (e: MouseEvent) => {
    if (cam.consumeDrag() || decor) return;
    const id = pick(e.clientX, e.clientY);
    if (!id && avatarControl && current && !legacyRoofOn) {
      const fp = floorPoint(e.clientX, e.clientY);
      // Destino no andar em vista; de outro andar o avatar vai pela escada.
      if (fp && current.sim.commandMove(CEO_ID, fp.x, fp.z, fp.sx, fp.sz, activeLevel)) {
        setSelected(null, true);
        if ((current.sim.getPose(CEO_ID)?.level ?? 0) === activeLevel) {
          if (!cam.following) followCeo();
        } else {
          // A câmera fica no destino e passa a seguir quando ele chegar a este andar.
          if (followId === CEO_ID) stopFollow();
          pendingCeoFollow = true;
        }
        return;
      }
    }
    if (!id) stopFollow();
    setSelected(id, true);
    if (id && current) {
      const pose = current.sim.getPose(id);
      if (pose) cam.focus(pose.x, pose.z);
    }
  };
  const onDblClick = (e: MouseEvent) => {
    if (decor) return;
    const id = pick(e.clientX, e.clientY);
    if (id) api.focusAgent(id, true);
  };
  const STEER_CODES = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
  const onKeyDown = (e: KeyboardEvent) => {
    if (!avatarControl || e.ctrlKey || e.metaKey || e.altKey || !STEER_CODES.has(e.code)) return;
    steerKeys.add(e.code);
    e.preventDefault();
  };
  const onKeyUp = (e: KeyboardEvent) => {
    steerKeys.delete(e.code);
  };
  const onBlurKeys = () => steerKeys.clear();

  /** WASD/setas relativos à câmera: frente na tela = -viewDir. */
  function updateSteer(): void {
    if (!current) return;
    let f = 0;
    let r = 0;
    if (avatarControl) {
      if (steerKeys.has('KeyW') || steerKeys.has('ArrowUp')) f += 1;
      if (steerKeys.has('KeyS') || steerKeys.has('ArrowDown')) f -= 1;
      if (steerKeys.has('KeyD') || steerKeys.has('ArrowRight')) r += 1;
      if (steerKeys.has('KeyA') || steerKeys.has('ArrowLeft')) r -= 1;
    }
    const [vx, vz] = cam.viewDir;
    const x = -vx * f + vz * r;
    const z = -vz * f - vx * r;
    if (x === steerSent[0] && z === steerSent[1]) return;
    steerSent = [x, z];
    current.sim.steer(CEO_ID, x, z);
    if ((x !== 0 || z !== 0) && !cam.following) {
      // Pilotar mostra o andar onde o avatar está.
      const ceo = current.sim.getPose(CEO_ID);
      if (ceo) showLevel(ceo.level ?? 0);
      followCeo();
    }
  }

  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerleave', onPointerLeave);
  canvas.addEventListener('click', onClick);
  canvas.addEventListener('dblclick', onDblClick);
  canvas.addEventListener('keydown', onKeyDown);
  canvas.addEventListener('keyup', onKeyUp);
  canvas.addEventListener('blur', onBlurKeys);

  // ─── Loop ─────────────────────────────────────────────────────────────────

  function frame(t: number): void {
    rafId = requestAnimationFrame(frame);
    if (disposed) return;
    const rawDt = lastT ? (t - lastT) / 1000 : 0.016;
    lastT = t;
    if (!inView || !pageVisible) return;
    // Modo leve: ~30 fps.
    if (quality === 'low') {
      frameAcc += rawDt;
      if (frameAcc < 1 / 30) return;
    }
    const dt = Math.min(0.05, quality === 'low' ? frameAcc : rawDt);
    frameAcc = 0;
    time += dt;

    try {
      cam.update(dt);
      if (cam.following !== lastFollowing) {
        lastFollowing = cam.following;
        cb.onFollowChange?.(lastFollowing);
      }
      if (current) {
        // Decorando, 'up' vira corte (sem tocar na preferência) para ver dentro das salas.
        const walls: WallMode = legacyRoofOn ? 'up' : decor && wallMode === 'up' ? 'cutaway' : wallMode;
        if (current.world.updateWalls(walls, cam.viewDir, dt)) shadowDirty = true;
        if (current.world.updateRoof(dt)) shadowDirty = true;
        if (!decor) {
          updateSteer();
          current.sim.update(dt, Date.now());
          trackFollowLevel();
        }
        const allHands = current.sim.allHandsActive();
        if (allHands !== lastAllHands) {
          lastAllHands = allHands;
          cb.onAllHandsChange?.(allHands);
        }
        if (decor) {
          forwardFeedOnly(current.sim);
          updateActors(0, decorTime);
          decor.update();
        } else {
          updateActors(dt, time);
          handleEvents(current.sim.drainEvents());
        }
        current.world.update(dt, time);
        if (pointerDirty && lastPointer && !decor) {
          pointerDirty = false;
          setHovered(pick(lastPointer.x, lastPointer.y));
        }
        const ppm = screenPpm();
        const far = ppm < NAME_MIN_PPM;
        if (far !== labelsFar) {
          labelsFar = far;
          labels.domElement.classList.toggle('is-far', far);
        }
        const tiny = ppm < TINY_MAX_PPM;
        if (tiny !== labelsTiny) {
          labelsTiny = tiny;
          labels.domElement.classList.toggle('is-tiny', tiny);
        }
        // Rótulos de sala: só os do andar em vista; somem de perto (poluem a cena) e durante a troca.
        const showRooms = showRoomLabels && ppm < ROOM_LABEL_MAX_PPM && !current.world.levelAnimating;
        for (const l of current.roomLabels) {
          const want = showRooms && l.userData.level === activeLevel;
          if (l.visible !== want) l.visible = want;
        }
      }
      updatePackets(dt);

      if (time - lightCheckAt > 60 && timeMode === 'auto') {
        lightCheckAt = time;
        applyLighting();
      }
      if (shadowDirty && renderer.shadowMap.enabled) {
        renderer.shadowMap.needsUpdate = true;
        shadowDirty = false;
      }
      if (!contextLost) {
        renderer.render(scene, cam.camera);
        labels.render(scene, cam.camera);
      }
    } catch (err) {
      console.error('[office] erro no loop', err);
      cancelAnimationFrame(rafId);
      loopDead = true;
      cb.onError?.(err);
    }
  }

  applySize();
  applyLighting();
  rafId = requestAnimationFrame(frame);

  // ─── API ──────────────────────────────────────────────────────────────────

  const api: OfficeEngineApi = {
    setInput(input) {
      lastInput = input;
      const key = structureKey(input);
      if (key === currentKey && (current || pendingInput)) {
        // Mesma estrutura: só atualiza status (online/standby/offline).
        if (current) for (const a of input.agents) current.sim.setStatus(a.id, a.status);
        else pendingInput = input;
        return;
      }
      currentKey = key;
      scheduleBuild(input);
    },
    setDemands(next) {
      demands = next;
      if (current) applyDemands(false);
    },
    setWallMode(mode) {
      wallMode = mode;
    },
    setTimeOfDay(mode) {
      timeMode = mode;
      lightCheckAt = time;
      applyLighting();
    },
    setQuality(q) {
      if (q === quality) return;
      quality = q;
      applySize();
      applyShadowQuality();
    },
    setShowNames(v) {
      showNames = v;
    },
    setShowRoomLabels(v) {
      showRoomLabels = v;
    },
    rotate(dir) {
      cam.rotateStep(dir);
    },
    zoom(factor) {
      cam.zoomBy(factor);
    },
    resetView() {
      stopFollow();
      cam.reset();
    },
    focusAgent(id, follow = false) {
      if (!current) return;
      const pose = current.sim.getPose(id);
      if (!pose) return;
      // Colaborador de outro andar: o andar dele entra em vista.
      showLevel(pose.level ?? 0);
      cam.focus(pose.x, pose.z, 9);
      if (follow) startFollow(id);
    },
    focusRoom(roomId) {
      const room = current?.plan.rooms.find((r) => r.id === roomId);
      if (!room) return;
      showLevel(room.level ?? 0);
      const { x, z, w, d } = room.rect;
      cam.focus(x + w / 2, z + d / 2, Math.max(11, Math.max(w, d) * 2.6));
    },
    focusSector(sectorId) {
      if (!current) return;
      const roomId = current.plan.roomBySector[sectorId];
      const room = current.plan.rooms.find((r) => r.id === roomId);
      if (!room) return;
      showLevel(room.level ?? 0);
      const { x, z, w, d } = room.rect;
      cam.focus(x + w / 2, z + d / 2, Math.max(11, Math.max(w, d) * 2.6));
    },
    select(id) {
      if (id !== selectedId) stopFollow();
      setSelected(id, false);
    },
    say(agentId, text, kind = 'chat') {
      current?.sim.say(agentId, text, kind);
    },
    setAvatarControl(on) {
      if (!current || !current.ceoId || (on && decor)) {
        avatarControl = false;
        return false;
      }
      if (on === avatarControl) return true;
      avatarControl = on;
      pendingCeoFollow = false;
      steerKeys.clear();
      steerSent = [0, 0];
      cam.setKeyPan(!on);
      current.sim.setControlled(CEO_ID, on);
      if (on) {
        api.focusAgent(CEO_ID, true);
        canvas.focus({ preventScroll: true });
      }
      return true;
    },
    callAllHands() {
      if (!current || decor) return false;
      const ok = current.sim.callAllHands();
      const room = current.plan.rooms.find((r) => r.kind === 'meeting');
      if (ok && room) {
        // Quem chama a reunião vai junto com a câmera até a sala (no andar dela).
        showLevel(room.level ?? 0);
        const { x, z, w, d } = room.rect;
        cam.focus(x + w / 2, z + d / 2, Math.max(12, Math.max(w, d) * 2.2));
      }
      return ok;
    },
    endAllHands() {
      current?.sim.endAllHands();
    },
    setLevel(level) {
      if (!Number.isInteger(level) || level === activeLevel || !levelList().some((l) => l.index === level)) return;
      // Seguir alguém que ficou em outro andar não faz mais sentido.
      if (followId && (current?.sim.getPose(followId)?.level ?? 0) !== level) stopFollow();
      pendingCeoFollow = false;
      showLevel(level);
    },
    getLevel() {
      return activeLevel;
    },
    getLevels() {
      return levelList().map((l) => ({ ...l }));
    },
    setRoof(on) {
      // Com laje: "ver com telhado" = pôr a laje em vista; tirar = voltar ao andar de antes.
      const roof = roofLevel();
      if (roof !== null) {
        if (on) api.setLevel(roof);
        else if (activeLevel === roof) {
          const below = levelList()
            .filter((l) => l.index < roof)
            .map((l) => l.index);
          const back = levelBeforeRoof !== null && below.includes(levelBeforeRoof) ? levelBeforeRoof : below.length > 0 ? Math.max(...below) : roof;
          api.setLevel(back);
        }
        return;
      }
      // Planta sem laje: telhado de cobertura (paredes inteiras, sem clique em personagens).
      if (on === legacyRoofOn || (on && decor)) return;
      legacyRoofOn = on;
      current?.world.setRoof(on);
      labels.domElement.classList.toggle('is-roof', on);
      if (on) {
        setHovered(null);
        stopFollow();
      }
    },
    setDecorOverrides(ov) {
      const next = ov ? cloneDecor(ov) : emptyDecor();
      if (JSON.stringify(next) === JSON.stringify(decorOverrides)) return;
      decorOverrides = next;
      // Decorando, a sessão manda: os novos só aparecem se ela for descartada.
      if (!decor && lastInput) scheduleBuild(lastInput);
    },
    setSystemStatus(status) {
      const key = JSON.stringify(status);
      if (key === systemStatusKey) return;
      systemStatusKey = key;
      systemStatus = status;
      const components = status?.components ?? [];
      incidentNames = components.filter((c) => c.status !== 'operational' && c.status !== 'maintenance').map((c) => c.name);
      maintenanceNames = components.filter((c) => c.status === 'maintenance').map((c) => c.name);
      current?.world.setSystemStatus(systemStatus);
      current?.sim.setIncidents(incidentNames, maintenanceNames);
    },
    setDecorMode(on, commit = false) {
      if (on) {
        if (decor || !current || !lastInput) return cloneDecor(decorOverrides);
        api.setAvatarControl(false);
        api.endAllHands();
        // A laje (andar) pode ser decorada; só o telhado de cobertura da planta sem laje sai.
        if (legacyRoofOn) api.setRoof(false);
        api.select(null);
        stopFollow();
        setHovered(null);
        steerKeys.clear();
        decorTime = time;
        decor = createDecorController(
          {
            container,
            canvas,
            camera: cam.camera,
            cb,
            agentName: (id) => current?.actors.get(id)?.agent.name ?? 'colaborador',
            markShadowDirty: () => {
              shadowDirty = true;
            },
          },
          cloneDecor(decorOverrides),
        );
        // A cena atual (não editável) atende consultas até a editável ficar pronta.
        decor.bind(current);
        labels.domElement.classList.add('is-decor');
        scheduleBuild(lastInput);
        return cloneDecor(decorOverrides);
      }
      if (!decor) return cloneDecor(decorOverrides);
      if (commit) decorOverrides = cloneDecor(decor.session);
      // O que chegou depois do último frame: sem isto, iria junto com a sim no rebuild ou
      // sairia como balão velho num frame do intervalo até ele.
      if (current) forwardFeedOnly(current.sim);
      decor.dispose();
      decor = null;
      labels.domElement.classList.remove('is-decor');
      cb.onDecorSelect?.(null);
      cb.onDecorRoom?.(null);
      cb.onDecorState?.({ active: false, dirty: false, canUndo: false, canRedo: false, placing: null, invalid: null });
      if (lastInput) scheduleBuild(lastInput);
      return cloneDecor(decorOverrides);
    },
    decorRotate(dir) {
      decor?.rotate(dir);
    },
    decorRemove() {
      decor?.remove();
    },
    decorDuplicate() {
      decor?.duplicate();
    },
    decorStartPlacing(type) {
      decor?.startPlacing(type);
    },
    decorCancel() {
      decor?.cancel();
    },
    decorUndo() {
      decor?.undo();
    },
    decorRedo() {
      decor?.redo();
    },
    decorSetRoomStyle(roomId, style) {
      decor?.setRoomStyle(roomId, style);
    },
    decorResetAll() {
      decor?.resetAll();
    },
    decorRooms() {
      if (decor) return decor.rooms();
      return current ? roomInfos(current.plan) : [];
    },
    getDecorOverrides() {
      return cloneDecor(decor ? decor.session : decorOverrides);
    },
    getPose(id): AgentPose | undefined {
      return current?.sim.getPose(id);
    },
    getFeed() {
      return feed.slice();
    },
    getStats(): OfficeStats {
      const s: OfficeStats = { inOffice: 0, working: 0, onBreak: 0, talking: 0 };
      if (!current) return s;
      for (const p of current.sim.poses()) {
        if (p.id === CEO_ID) continue;
        if (!p.visible && p.activity !== 'bathroom') continue;
        s.inOffice++;
        if (p.activity === 'working') s.working++;
        else if (p.activity === 'coffee' || p.activity === 'resting' || p.activity === 'bathroom') s.onBreak++;
        else if (p.activity === 'chatting' || p.activity === 'meeting') s.talking++;
      }
      return s;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(rafId);
      if (buildTimer !== null) window.clearTimeout(buildTimer);
      ro.disconnect();
      io.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      canvas.removeEventListener('webglcontextlost', onCtxLost);
      canvas.removeEventListener('webglcontextrestored', onCtxRestored);
      dprMql?.removeEventListener('change', onDpr);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('click', onClick);
      canvas.removeEventListener('dblclick', onDblClick);
      canvas.removeEventListener('keydown', onKeyDown);
      canvas.removeEventListener('keyup', onKeyUp);
      canvas.removeEventListener('blur', onBlurKeys);
      decor?.dispose();
      decor = null;
      cam.dispose();
      if (current) disposeScene(current);
      current = null;
      for (const p of packets) {
        scene.remove(p.group);
        p.label.element.remove();
      }
      packetCoreGeo.dispose();
      packetHaloGeo.dispose();
      packetCoreMat.dispose();
      packetHaloMat.dispose();
      tex.dispose();
      mats.dispose();
      envMap.dispose();
      roomEnv.dispose();
      sun.shadow.map?.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
      labels.domElement.remove();
      container.style.background = '';
    },
  };

  return api;
}
