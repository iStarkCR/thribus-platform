/**
 * Simulação do Escritório 3D — o "cérebro" dos personagens. Módulo PURO (sem three/DOM).
 * Ver docs/ESCRITORIO-3D.md, seção "Simulação".
 *
 * Modelo: cada colaborador executa um plano (lista de passos: ir, ficar, sumir, ação).
 * Quando o plano acaba, `decide()` escolhe o próximo por utilidade — necessidades
 * estilo simulador de vida (energia, bexiga, social, conforto) ponderadas pelo
 * trabalho real (setWork). Coordenação entre personagens (conversa, reunião,
 * recados ao supervisor/CEO) usa reserva de spots com 1 ocupante.
 *
 * Determinismo: todo sorteio passa por mulberry32 (seed + hash do id) e o relógio
 * é interno (soma dos dt), então o mesmo seed reproduz a mesma cena.
 *
 * Andares: uma NavLike por andar (índice = level). Ir a um spot de outro andar é um
 * único passo 'go' em pernas: caminho até o patamar do lance certo no andar atual,
 * lance de escada (anda pelo `path` do StairLink, altura interpolada, troca de andar na
 * metade) e caminho no andar seguinte. Escolhas pesam o desvio pela escada (travelCost).
 */
import { LEVEL_H } from './furniture-sizes';
import { CEO_ID, HELIPAD_ROOM, MEETING_HEAD_GROUP } from './types';
import type {
  ActivityKind,
  AgentPose,
  AgentWork,
  AnimState,
  BubbleKind,
  DemandEvent,
  DialogueApi,
  DialogueLine,
  FeedKind,
  FloorPlan,
  HeldItem,
  NavLike,
  OfficeAgent,
  OfficeAgentStatus,
  OfficeSector,
  Persona,
  Rng,
  RoomKind,
  SimEvent,
  SoloPlace,
  Spot,
  SpotKind,
  StairLink,
  Vec2,
} from './types';
import type { MaintenanceDialogue, RooftopDialogue } from './dialogue';

export interface SimOptions {
  seed: number;
  dialogue: DialogueApi & MaintenanceDialogue & RooftopDialogue;
  /** Id do CEO humano. Default: primeiro agente com `human: true`; senão CEO_ID. */
  ceoId?: string | null;
  /** Supervisor que recebe escalonamentos e leva o resumo ao CEO. Default: primeiro `isSupervisor` não humano. */
  supervisorId?: string | null;
  ceoName?: string;
}

// ─── Constantes ──────────────────────────────────────────────────────────────

const TAU = Math.PI * 2;
const MAX_DT = 0.25;
const SEAT_TIME = 0.4;
const TURN_RATE = 9;
const PATHS_PER_UPDATE = 4;
const STUCK_TIME = 6;
const MAX_CONVOS = 3;
const MAX_ERRANDS = 3;
const SEPARATION_DIST = 0.4;
const SEPARATION_PUSH = 0.6;
const MEETING_TIME = 40;
const MEETING_GATHER_TIMEOUT = 35;
const CONVO_GATHER_TIMEOUT = 45;
const CHAT_MS = 3400;
const WORK_MS = 4200;
const THINK_MS = 3200;
const MEETING_LINE_MS = 3800;
const MON_AT_DESK = 0.35;
const MON_AWAY = 0.12;
const DEFAULT_SEAT_Y = 0.32;
/** Reunião geral sem encerramento manual termina sozinha depois disto. */
const ALL_HANDS_MAX = 900;
const ALL_HANDS_GATHER_TIMEOUT = 50;
/** Avatar controlado anda um pouco mais rápido que o time. */
const PLAYER_SPEED = 1.7;
/** Quanto o supervisor segura a mesa esperando uma visita. */
const HOLD_DESK = 45;
/** Quanto a visita espera o supervisor chegar na mesa antes de voltar e tentar depois. */
const VISIT_WAIT = 150;
const MAX_VISIT_TRIES = 4;
/** Clique a até esta distância de um assento livre = sentar nele. */
const SEAT_PICK_DIST = 0.75;
const PLAYER_SEAT_KINDS: readonly SpotKind[] = [
  'sofa',
  'armchair',
  'beanbag',
  'outdoorSeat',
  'counter',
  'meeting',
  'visitor',
  'desk',
  'ceoDesk',
  'cooDesk',
  'audience',
  'gaming',
  'studioSeat',
  'nocSeat',
  'rooftopSeat',
];
/** Lugares de mesa de trabalho (com dono). */
const DESK_KINDS: readonly SpotKind[] = ['desk', 'ceoDesk', 'cooDesk'];
const MATCH_GATHER_TIMEOUT = 45;
/** Videogame em andamento só aceita quem chega se ainda faltar isto (s). */
const GAME_JOIN_MIN_LEFT = 25;
const TRAINING_TIME = 45;
const TRAINING_GATHER_TIMEOUT = 40;
const TRAINING_MIN_AUDIENCE = 3;
const TRAINING_MAX_AUDIENCE = 8;
const INCIDENT_CHECK = 2;
const INFRA_RE = /infra|sre|devops|argos|plataforma|opera[cç]|seguran|heimdall/i;
const STUDIO_RE = /market|conte[uú]do|social|m[ií]dia|copy|design|criativ/i;

// Andares e escada.
/** Velocidade no lance (m/s em planta) de quem anda a 1.2 m/s no piso; escala com o passo de cada um. */
const STAIR_SPEED = 0.45;
const STAIR_REF_SPEED = 1.2;
/** Mão de cada sentido no lance: sobe por um lado, desce pelo outro (não se atravessam). */
const STAIR_LANE = 0.2;
/** Dois no mesmo sentido não começam o lance juntos: o segundo espera no patamar. */
const STAIR_STAGGER = 1.1;
/** Custo de escolha: cada metro de lance vale isto em metros de piso, mais um pedágio por andar. */
const STAIR_COST_PER_M = 2.6;
const LEVEL_PENALTY = 5;
/** Encontro em outro andar: tempo de reunir = estimativa de viagem × folga + margem. */
const GATHER_SLACK = 1.25;
const GATHER_MARGIN = 10;
/** Avatar no patamar empurrando para dentro do lance (alinhamento mínimo) sobe/desce sozinho. */
const STEER_STAIR_DIST = 0.6;
const STEER_STAIR_ALIGN = 0.55;
/** Laje: chance de o descanso/conversa de quem está livre ser lá em cima (só há rng extra se existir laje). */
const ROOFTOP_REST_ODDS = 0.18;
const ROOFTOP_SOCIAL_ODDS = 0.22;
/** Descanso no(s) outro(s) andar(es) com área de estar (leitura, descompressão). */
const UPPER_REST_ODDS = 0.2;
const HANGOUT_MAX = 4;
const HANGOUT_JOIN_MIN_LEFT = 30;

const SOFA_KINDS: readonly SpotKind[] = ['sofa', 'armchair', 'beanbag'];
const MUG_SEAT_KINDS: readonly SpotKind[] = ['sofa', 'armchair', 'beanbag', 'counter'];
const CHAT_SEAT_KINDS: readonly SpotKind[] = ['sofa', 'armchair', 'beanbag', 'outdoorSeat', 'counter'];
const ROOFTOP_KINDS: readonly SpotKind[] = ['rooftopSeat', 'rooftopBar'];
const EMPTY_SPOTS: readonly Spot[] = [];
const BOTH_WAYS: readonly boolean[] = [true, false];

// ─── Tipos internos ──────────────────────────────────────────────────────────

type WorkMode = 'none' | 'doing' | 'waiting' | 'error';
type PlanKind =
  | 'desk'
  | 'coffee'
  | 'water'
  | 'snack'
  | 'printer'
  | 'bathroom'
  | 'rest'
  | 'chat'
  | 'meeting'
  | 'errand'
  | 'leave'
  | 'away'
  | 'player'
  | 'idle'
  | 'pool'
  | 'game'
  | 'arcade'
  | 'studio'
  | 'server'
  | 'monitor'
  | 'hangout';
type NeedKey = 'energy' | 'social' | 'comfort';
/**
 * record = gravação solo no estúdio; podcast = dois sentados alternando falas;
 * hangout = conversa em grupo (2–4) num conjunto de assentos/balcão da laje.
 */
type MatchKind = 'pool' | 'game' | 'record' | 'podcast' | 'hangout';
type ErrandKind = 'delegate' | 'summon' | 'handoff' | 'escalate' | 'report';
/** wait = alvo ocupado (em reunião): fica na fila sem gastar tentativa. */
type ErrandResult = 'ok' | 'retry' | 'drop' | 'wait';

interface Step {
  k: 'go' | 'stay' | 'hide' | 'do';
  /** go: spot de destino (já reservado por quem montou o plano). */
  spot: Spot | null;
  /** go: escolhe e reserva o spot só quando o passo começa (ex.: pia depois da cabine). */
  pick: ((a: Actor) => Spot | null) | null;
  /** go: destino livre (sem spot). */
  point: Vec2 | null;
  /** go com point: andar do destino (null = o andar em que estiver ao calcular o caminho). */
  level: number | null;
  /** go com point: yaw ao chegar. */
  face: number | null;
  dur: number;
  anim: AnimState | null;
  label: string;
  activity: ActivityKind;
  /** stay na própria mesa (anim/rótulo dinâmicos conforme o trabalho). */
  desk: boolean;
  /** stay de descanso: conversa sentada congela o relógio; demanda nova encurta. */
  rest: boolean;
  until: ((a: Actor) => boolean) | null;
  fn: ((a: Actor) => void) | null;
}

interface Trans {
  fx: number;
  fz: number;
  fy: number;
  fyaw: number;
  tx: number;
  tz: number;
  ty: number;
  tyaw: number;
  t: number;
  /** Sentando neste spot; null = levantando. */
  into: Spot | null;
}

/** Lance de escada já precomputado: as duas mãos (subir/descer) e o custo de escolha. */
interface StairInfo {
  link: StairLink;
  /** Comprimento do `path` em planta. */
  len: number;
  /** Custo em metros de piso equivalentes (lance + pedágio do andar). */
  cost: number;
  /** Mão de subida (bottom → top) e de descida (top → bottom), pontas no patamar exato. */
  up: Lane;
  down: Lane;
}

/** Mão de um sentido: pontos em planta e, em cada um, a fração já subida/descida (0 → 1). */
interface Lane {
  pts: Vec2[];
  rise: number[];
}

/** Travessia de um lance em curso (ninguém para no meio: só termina no outro patamar). */
interface StairRun {
  info: StairInfo;
  up: boolean;
  pts: Vec2[];
  /** Fração da altura em cada ponto de `pts` (patamares planos, degraus lineares). */
  rise: number[];
  /** Distância acumulada até cada ponto de `pts`. */
  cum: number[];
  total: number;
  d: number;
  seg: number;
  speed: number;
  fromLevel: number;
  toLevel: number;
  fromY: number;
  toY: number;
}

interface Convo {
  a: Actor;
  b: Actor;
  spotA: Spot;
  spotB: Spot;
  lines: DialogueLine[];
  idx: number;
  nextAt: number;
  createdAt: number;
  /** Tempo máximo para os dois chegarem (maior quando um vem de outro andar). */
  gather: number;
  started: boolean;
  ended: boolean;
  seated: boolean;
  /** Rótulos prontos ("Conversando com X") para não montar string a cada frame. */
  labelA: string;
  labelB: string;
}

/** Atividade em grupo fora da mesa: sinuca, videogame, gravação/podcast no estúdio. */
interface Match {
  kind: MatchKind;
  people: Actor[];
  seats: Map<string, Spot>;
  /** Videogame/laje: assentos do conjunto (quem chega depois senta num livre). */
  group: readonly Spot[];
  createdAt: number;
  /** Tempo máximo para reunir (maior quando alguém vem de outro andar). */
  gather: number;
  started: boolean;
  ended: boolean;
  dur: number;
  endAt: number;
  /** Sinuca: índice (em people) de quem está na tacada. */
  turn: number;
  turnAt: number;
  idx: number;
  nextAt: number;
  /** Laje: conversa em curso entre dois do grupo (troca de dupla a cada assunto). */
  lines: DialogueLine[];
  talkers: [Actor, Actor] | null;
}

interface Meeting {
  title: string;
  /** Reunião geral chamada pela UI: entra todo mundo, termina quando a UI encerra. */
  allHands: boolean;
  /** Treinamento no auditório (sintético): cede lugar a reunião geral e kickoff reais. */
  training: boolean;
  host: Actor | null;
  people: Actor[];
  seats: Map<string, Spot>;
  createdAt: number;
  /** Tempo máximo para reunir antes de começar mesmo sem todos (maior com gente de outro andar). */
  gather: number;
  started: boolean;
  ended: boolean;
  endAt: number;
  nextAt: number;
  idx: number;
}

interface Errand {
  kind: ErrandKind;
  to: string | null;
  title: string;
  tries: number;
}

interface VisitTarget {
  spot: Spot | null;
  point: Vec2 | null;
  /** Andar do ponto (o da mesa visitada). */
  level: number;
  face: number | null;
}

interface Actor {
  readonly id: string;
  readonly idx: number;
  readonly name: string;
  readonly sectorId: string | null;
  readonly human: boolean;
  readonly isSupervisor: boolean;
  readonly persona: Persona;
  readonly rng: Rng;
  readonly walkSpeed: number;
  readonly desk: Spot | null;
  readonly rate: { energy: number; social: number; comfort: number; bladder: number };
  readonly pose: AgentPose;
  /** Conteúdo/marketing: grava no estúdio de tempos em tempos. */
  readonly studio: boolean;
  /** Afinidade com infra (nome > cargo > setor); 0.5 = só Tecnologia (reserva para monitorar incidente). */
  readonly infra: number;
  /** -1 = ainda não sorteado (sorteio preguiçoso: plantas sem as salas não gastam rng). */
  nextStudioAt: number;
  nextServerAt: number;
  match: Match | null;
  status: OfficeAgentStatus;
  energy: number;
  social: number;
  comfort: number;
  bladder: number;
  x: number;
  z: number;
  y: number;
  /** Andar atual (na escada troca na metade do lance). */
  level: number;
  /** Altura absoluta do piso sob os pés. */
  floorY: number;
  /** Lance em curso: enquanto existir, o plano não anda (ninguém para em cima da escada). */
  stair: StairRun | null;
  /** O caminho atual termina no patamar deste lance (próxima perna = subir/descer). */
  stairNext: { info: StairInfo; up: boolean } | null;
  yaw: number;
  targetYaw: number;
  speed: number;
  visible: boolean;
  away: boolean;
  held: HeldItem;
  mugUntil: number;
  nextSip: number;
  sipUntil: number;
  typing: boolean;
  typeUntil: number;
  nextTypeAt: number;
  plan: Step[];
  si: number;
  st: number;
  stepInit: boolean;
  planVer: number;
  planKind: PlanKind;
  path: Vec2[] | null;
  pathRem: number[];
  pi: number;
  bestRem: number;
  noProg: number;
  repaths: number;
  /** Saindo de spot dentro do móvel (cabine): o próximo caminho começa por aqui, não pelo snap do nav. */
  exitVia: Vec2 | null;
  trans: Trans | null;
  atSpot: Spot | null;
  goal: Spot | null;
  seated: boolean;
  convo: Convo | null;
  meeting: Meeting | null;
  errands: Errand[];
  returnToDesk: boolean;
  label: string;
  activity: ActivityKind;
  anim: AnimState;
  overrideAnim: AnimState | null;
  overrideUntil: number;
  overrideLabel: string | null;
  overrideLabelUntil: number;
  bubbleUntil: number;
  speakUntil: number;
  work: AgentWork | null;
  mode: WorkMode;
  nextWorkBubble: number;
  monOn: boolean | null;
  monAct: number;
  /** Avatar do usuário: não decide sozinho, só obedece a clique/teclado. */
  controlled: boolean;
  steerX: number;
  steerZ: number;
  steering: boolean;
  /** Supervisor esperando visita: fica na mesa até este instante. */
  holdDeskUntil: number;
}

// ─── Utilitários puros ───────────────────────────────────────────────────────

function mulberry32(seed: number): Rng {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a 32 bits (mesmo algoritmo de palette.hashString, que não pode ser importado aqui por depender de three). */
function hashId(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function normAngle(a: number): number {
  let r = a % TAU;
  if (r > Math.PI) r -= TAU;
  else if (r <= -Math.PI) r += TAU;
  return r;
}

function angleDelta(from: number, to: number): number {
  return normAngle(to - from);
}

function turnToward(cur: number, target: number, maxStep: number): number {
  const d = angleDelta(cur, target);
  if (Math.abs(d) <= maxStep) return normAngle(target);
  return normAngle(cur + Math.sign(d) * maxStep);
}

function range(rng: Rng, lo: number, hi: number): number {
  return lo + (hi - lo) * rng();
}

function smoothstep(k: number): number {
  return k * k * (3 - 2 * k);
}

/** "A", "A e B", "A, B e C"; acima de `max` itens: "A, B e mais N". */
function listPhrase(items: readonly string[], max: number): string {
  const n = items.length;
  if (n <= 1) return items[0] ?? '';
  if (n <= max) return `${items.slice(0, -1).join(', ')} e ${items[n - 1]}`;
  return `${items.slice(0, max - 1).join(', ')} e mais ${n - (max - 1)}`;
}

function pathLength(pts: readonly Vec2[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return len;
}

/**
 * Fração da altura em cada vértice do path, no sentido da travessia. Com 4+ pontos o primeiro
 * e o último trechos são patamares planos (o lance vai de path[1] a path[n-2], como os degraus
 * desenhados); com 2–3 pontos a altura sobe ao longo do path inteiro.
 */
function riseProfile(pts: readonly Vec2[]): number[] {
  const n = pts.length;
  const cum = [0];
  for (let i = 1; i < n; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const s0 = n >= 4 ? cum[1] : 0;
  const s1 = n >= 4 ? cum[n - 2] : cum[n - 1];
  const span = s1 - s0;
  return cum.map((s) => (span > 1e-6 ? Math.min(1, Math.max(0, (s - s0) / span)) : s > s0 ? 1 : 0));
}

/**
 * Mão de um sentido do lance: pontas no patamar exato (continuidade com o piso), miolo
 * deslocado `off` para a direita de quem anda. Direita no plano XZ (Y para cima) = (-dz, dx).
 */
function laneOf(pts: readonly Vec2[], off: number): Lane {
  const prof = riseProfile(pts);
  const out: Vec2[] = [[pts[0][0], pts[0][1]]];
  const rise: number[] = [0];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-6) continue;
    const ux = (bx - ax) / len;
    const uz = (bz - az) / len;
    const nx = -uz * off;
    const nz = ux * off;
    const e = Math.min(0.35, len * 0.25);
    const k = e / len;
    out.push([ax + ux * e + nx, az + uz * e + nz], [bx - ux * e + nx, bz - uz * e + nz]);
    rise.push(prof[i] + (prof[i + 1] - prof[i]) * k, prof[i + 1] - (prof[i + 1] - prof[i]) * k);
  }
  const last = pts[pts.length - 1];
  out.push([last[0], last[1]]);
  rise.push(1);
  return { pts: out, rise };
}

function makeStep(k: Step['k'], o: Partial<Step>): Step {
  return {
    k,
    spot: null,
    pick: null,
    point: null,
    level: null,
    face: null,
    dur: 0,
    anim: null,
    label: '',
    activity: 'walking',
    desk: false,
    rest: false,
    until: null,
    fn: null,
    ...o,
  };
}

function goSpot(spot: Spot, label: string, activity: ActivityKind): Step {
  return makeStep('go', { spot, label, activity });
}

function goPick(pick: (a: Actor) => Spot | null, label: string, activity: ActivityKind): Step {
  return makeStep('go', { pick, label, activity });
}

function goPoint(point: Vec2, face: number | null, label: string, activity: ActivityKind, level: number | null = null): Step {
  return makeStep('go', { point, face, label, activity, level });
}

function stay(dur: number, anim: AnimState | null, label: string, activity: ActivityKind, rest = false): Step {
  return makeStep('stay', { dur, anim, label, activity, rest });
}

function waitUntil(until: (a: Actor) => boolean, timeout: number, label: string, activity: ActivityKind): Step {
  return makeStep('stay', { dur: timeout, until, label, activity });
}

function act(fn: (a: Actor) => void): Step {
  return makeStep('do', { fn });
}

// ─── Simulação ───────────────────────────────────────────────────────────────

export class OfficeSim {
  private readonly fp: FloorPlan;
  /** Índice = andar. Um só = térreo (andares sem nav não são alcançáveis). */
  private readonly navs: NavLike[];
  private readonly dialogue: DialogueApi & MaintenanceDialogue & RooftopDialogue;
  private readonly seed: number;
  private readonly rng: Rng;
  private readonly actors: Actor[] = [];
  private readonly byId = new Map<string, Actor>();
  private readonly spotById = new Map<string, Spot>();
  private readonly spotsByKind = new Map<SpotKind, Spot[]>();
  private readonly roomKind = new Map<string, RoomKind>();
  private readonly roomLevel = new Map<string, number>();
  /** Elevação do piso de cada andar navegável. */
  private readonly elev: number[] = [];
  private readonly stairs: StairInfo[] = [];
  /** Último início de lance por `id:sentido` (escalonamento no patamar). */
  private readonly stairStartAt = new Map<string, number>();
  /** Andares alcançáveis a partir do térreo (com nav e ligados por escada). */
  private readonly reach = new Set<number>([0]);
  private readonly occ = new Map<string, Actor>();
  private readonly ownedDesks = new Set<string>();
  private readonly talkPairs: Array<[Spot, Spot]>;
  private readonly poolPairs: Array<[Spot, Spot]>;
  private readonly podcastPairs: Array<[Spot, Spot]>;
  private readonly gameGroups: Spot[][] = [];
  private readonly seatGroups: Spot[][] = [];
  /** Conjuntos de assentos/balcão da laje (conversa em grupo). */
  private readonly hangoutGroups: Spot[][] = [];
  private readonly convos: Convo[] = [];
  private readonly matches: Match[] = [];
  private readonly hasLeisure: boolean;
  private readonly hasStudio: boolean;
  private readonly hasServers: boolean;
  private readonly hasRooftop: boolean;
  /** Andares (além do atual de cada um) com área de estar: destino de descanso de vez em quando. */
  private readonly restLevels: number[];
  /** Nomes dos sistemas com incidente (setIncidents, sem os em manutenção); vazio = nada fora do normal ou sem dados. */
  private incidents: string[] = [];
  private incidentLabel = '';
  /** Sistemas em manutenção programada: não são incidente (sem alarme nem posto fixo). */
  private maintenance: string[] = [];
  private maintenanceLabel = '';
  /** Manutenção nova: o mais "infra" ainda vai passar uma vez na sala de servidores. */
  private maintenanceCheck = false;
  private monitor: Actor | null = null;
  private nextIncidentCheck = 0;
  private nextServerLineAt = 0;
  /** -1 = sorteia no primeiro update; Infinity = sem auditório ou treinamento em curso. */
  private nextTrainingAt: number;
  private readonly timers: Array<{ at: number; fn: () => void }> = [];
  private readonly escalated = new Set<string>();
  private readonly poseList: AgentPose[] = [];
  private readonly meetingRoomId: string | null;
  private readonly cooRoomIds: Set<string>;
  private readonly ceoId: string;
  private readonly ceoName: string;
  private readonly ceo: Actor | null;
  private readonly supervisor: Actor | null;
  private meeting: Meeting | null = null;
  private events: SimEvent[] = [];
  private work: ReadonlyMap<string, AgentWork> = new Map();
  private t = 0;
  private frame = 0;
  private pathBudget = PATHS_PER_UPDATE;
  private nextReportAt: number;

  constructor(plan: FloorPlan, nav: NavLike | NavLike[], agents: OfficeAgent[], sectors: OfficeSector[], opts: SimOptions) {
    this.fp = plan;
    this.navs = Array.isArray(nav) ? nav.slice() : [nav];
    if (this.navs.length === 0) throw new Error('OfficeSim: nav vazio');
    this.dialogue = opts.dialogue;
    this.seed = (Number.isFinite(opts.seed) ? Math.floor(opts.seed) : 0) >>> 0;
    this.rng = mulberry32((this.seed ^ 0x9e3779b9) >>> 0);

    for (let i = 0; i < this.navs.length; i++) {
      this.elev.push(plan.levels?.find((l) => l.index === i)?.elevation ?? i * LEVEL_H);
    }
    for (const r of plan.rooms) {
      this.roomKind.set(r.id, r.kind);
      this.roomLevel.set(r.id, r.level ?? 0);
    }
    this.buildStairs();
    for (const s of plan.spots) {
      this.spotById.set(s.id, s);
      // Spot de andar sem nav (ou inalcançável) não entra nas escolhas.
      if (!this.reachable(this.spotLevel(s))) continue;
      const list = this.spotsByKind.get(s.kind);
      if (list) list.push(s);
      else this.spotsByKind.set(s.kind, [s]);
    }
    this.meetingRoomId = plan.rooms.find((r) => r.kind === 'meeting')?.id ?? null;
    this.cooRoomIds = new Set(plan.rooms.filter((r) => r.kind === 'coo').map((r) => r.id));
    this.talkPairs = this.buildPairs('standTalk', 3);
    // Lados opostos da mesa de sinuca podem passar de 3 m.
    this.poolPairs = this.buildPairs('pool', 4.5);
    this.podcastPairs = this.buildPairs('studioSeat', 3);
    this.buildSeatGroups();
    this.buildGameGroups();
    this.buildHangoutGroups();
    const has = (k: SpotKind) => (this.spotsByKind.get(k)?.length ?? 0) > 0;
    this.hasLeisure = this.poolPairs.length > 0 || this.gameGroups.length > 0 || has('arcade');
    this.hasStudio = this.podcastPairs.length > 0 || has('studioStage');
    this.hasServers = has('rack') || has('nocSeat');
    this.hasRooftop = has('rooftopSeat') || has('rooftopBar');
    const restLevels = new Set<number>();
    for (const k of SOFA_KINDS) for (const s of this.spotsByKind.get(k) ?? EMPTY_SPOTS) restLevels.add(this.spotLevel(s));
    this.restLevels = [...restLevels].sort((p, q) => p - q);
    this.nextTrainingAt = has('stage') && has('audience') ? -1 : Infinity;

    const sectorName = new Map(sectors.map((s) => [s.id, s.name] as const));
    const human = agents.find((a) => a.human === true) ?? null;
    this.ceoId = opts.ceoId ?? human?.id ?? CEO_ID;

    const seen = new Set<string>();
    for (const ag of agents) {
      if (seen.has(ag.id)) continue;
      seen.add(ag.id);
      const a = this.createActor(ag, this.actors.length, ag.sectorId ? sectorName.get(ag.sectorId) ?? '' : '');
      this.actors.push(a);
      this.byId.set(a.id, a);
      this.poseList.push(a.pose);
    }

    const ceo = this.byId.get(this.ceoId) ?? (human ? this.byId.get(human.id) : undefined);
    this.ceo = ceo && ceo.human ? ceo : null;
    this.ceoName = opts.ceoName ?? this.ceo?.name ?? 'CEO';
    const supId = opts.supervisorId ?? agents.find((a) => a.isSupervisor && !a.human)?.id ?? null;
    const sup = supId ? this.byId.get(supId) : undefined;
    this.supervisor = sup && !sup.human ? sup : null;
    this.nextReportAt = range(this.rng, 150, 300);

    for (const a of this.actors) {
      a.anim = this.resolveAnim(a);
      this.writePose(a);
    }
  }

  // ─── API pública ───────────────────────────────────────────────────────────

  setWork(work: ReadonlyMap<string, AgentWork>): void {
    this.work = work;
    for (const a of this.actors) {
      if (a.human) continue;
      const w = work.get(a.id) ?? null;
      const prev = a.mode;
      a.work = w;
      a.mode = !w
        ? 'none'
        : w.doing.length > 0
          ? 'doing'
          : w.waiting.length > 0
            ? 'waiting'
            : w.error.length > 0
              ? 'error'
              : 'none';
      if (a.mode !== prev) {
        a.nextWorkBubble = this.t + range(a.rng, 8, 30);
        if (a.mode === 'doing') this.shortenBreak(a);
      }
      const s = this.currentStep(a);
      if (s && s.k === 'stay' && s.desk) {
        a.label = this.deskLabel(a);
        a.activity = this.deskActivity(a);
      }
      if (w) for (const e of w.error) this.escalate(a, e.id, e.title);
    }
  }

  setStatus(agentId: string, status: OfficeAgentStatus): void {
    const a = this.byId.get(agentId);
    if (!a || a.status === status) return;
    const prev = a.status;
    a.status = status;
    if (status === 'offline') {
      a.errands.length = 0;
      this.interrupt(a);
      this.decide(a);
      return;
    }
    if (prev === 'offline') {
      this.interrupt(a);
      if (a.away) {
        a.away = false;
        const e = this.fp.entrance;
        this.placeAt(a, e[0], e[1], 0);
        a.y = 0;
        a.seated = false;
        a.visible = true;
      }
      a.returnToDesk = true;
      this.decide(a);
    }
  }

  pushEvents(events: DemandEvent[]): void {
    for (const ev of events) {
      switch (ev.kind) {
        case 'delegation':
          this.onDelegation(ev.from, ev.to, ev.title);
          break;
        case 'handoff':
          this.onHandoff(ev.from, ev.to, ev.title);
          break;
        case 'kickoff':
          this.onKickoff(ev.lead, ev.members, ev.title);
          break;
        case 'started': {
          const a = this.byId.get(ev.agentId);
          this.feed('started', `${this.nameOf(ev.agentId)} começou: ${ev.title}`, [ev.agentId]);
          if (a && this.present(a)) this.speak(a, this.dialogue.started(ev.title, a.rng), 'think', THINK_MS);
          break;
        }
        case 'done': {
          const a = this.byId.get(ev.agentId);
          this.feed('done', `${this.nameOf(ev.agentId)} concluiu: ${ev.title}`, [ev.agentId]);
          if (a && this.present(a)) {
            if (a.speed === 0 && !a.trans) {
              a.overrideAnim = 'celebrate';
              a.overrideUntil = this.t + 1.6;
            }
            this.speak(a, this.dialogue.done(ev.title, a.rng), 'work', WORK_MS);
          }
          break;
        }
        case 'waiting': {
          const a = this.byId.get(ev.agentId);
          this.feed('waiting', `${this.nameOf(ev.agentId)} aguarda aprovação: ${ev.title}`, [ev.agentId]);
          if (a && this.present(a)) this.speak(a, this.dialogue.waiting(ev.title, a.rng), 'think', THINK_MS);
          break;
        }
        case 'error': {
          const a = this.byId.get(ev.agentId);
          this.feed('error', `${this.nameOf(ev.agentId)} travou em: ${ev.title}`, [ev.agentId]);
          if (a) this.escalate(a, ev.demandId, ev.title);
          break;
        }
      }
    }
  }

  /** UI pediu um balão (chat inline). O render substitui o balão atual. */
  say(agentId: string, text: string, kind: BubbleKind, durationMs?: number): void {
    const a = this.byId.get(agentId);
    if (!a) return;
    const ms = durationMs ?? (kind === 'chat' ? CHAT_MS : kind === 'work' ? WORK_MS : THINK_MS);
    this.speak(a, text, kind, ms);
  }

  /**
   * Sistemas fora do normal (nomes dos componentes do status real). Não vazio: o
   * colaborador mais "infra" presente vai para o posto da sala de servidores e fica
   * monitorando até a lista voltar vazia. `maintenance` = componentes em manutenção
   * programada: não contam como incidente (mesmo se vierem também em `names`); quando
   * aparece um novo, o mais "infra" passa uma vez na sala para acompanhar, sem alarme e
   * sem ficar preso ao posto. Reaplicar as mesmas listas não faz nada.
   */
  setIncidents(names: string[], maintenance: string[] = []): void {
    const clean = (l: string[]) => [...new Set(l.map((n) => n.trim()).filter((n) => n.length > 0))];
    const planned = clean(maintenance);
    const fresh = planned.some((n) => !this.maintenance.includes(n));
    this.maintenance = planned;
    this.maintenanceLabel = listPhrase(planned, 3);
    if (planned.length === 0) this.maintenanceCheck = false;
    else if (fresh) {
      this.maintenanceCheck = true;
      this.nextIncidentCheck = 0;
    }
    const list = clean(names).filter((n) => !planned.includes(n));
    if (list.length === this.incidents.length && list.every((n, i) => n === this.incidents[i])) return;
    this.incidents = list;
    this.incidentLabel = listPhrase(list, 3);
    const m = this.monitor;
    if (list.length === 0) this.monitor = null;
    else this.nextIncidentCheck = 0;
    if (m && m.planKind === 'monitor') {
      // Sai do posto (lista vazia) ou replaneja no mesmo lugar com o rótulo novo.
      this.interrupt(m);
      if (list.length === 0) m.returnToDesk = true;
      this.decide(m);
    }
  }

  // ─── Avatar controlado ─────────────────────────────────────────────────────

  /** Liga/desliga o controle manual de um personagem (o avatar do CEO). */
  setControlled(agentId: string, on: boolean): void {
    const a = this.byId.get(agentId);
    if (!a || a.controlled === on) return;
    a.controlled = on;
    a.steerX = 0;
    a.steerZ = 0;
    a.steering = false;
    if (on && a.meeting) this.leaveMeeting(a);
    this.interrupt(a);
    if (on) this.setPlan(a, 'player', [this.playerIdle(a)]);
    else {
      a.returnToDesk = true;
      this.decide(a);
    }
  }

  /**
   * Clique no chão: anda até lá (ou senta no assento livre mais próximo do clique).
   * `level` = andar do clique (o andar em vista); ausente = o andar atual do avatar. Em
   * outro andar o avatar vai pela escada. false = sem avatar controlado, fora do escritório,
   * coordenada inválida ou andar inexistente/inalcançável.
   */
  commandMove(agentId: string, x: number, z: number, seatX = x, seatZ = z, level?: number): boolean {
    const a = this.byId.get(agentId);
    if (!a || !a.controlled || !this.inOffice(a) || !Number.isFinite(x) || !Number.isFinite(z)) return false;
    const lv = level ?? a.level;
    if (!Number.isInteger(lv) || !this.reachable(lv)) return false;
    const sx = Number.isFinite(seatX) ? seatX : x;
    const sz = Number.isFinite(seatZ) ? seatZ : z;
    const seat = this.seatNear(a, sx, sz, lv) ?? this.seatNear(a, x, z, lv);
    const p = this.navAt(lv).nearestWalkable([x, z]);
    // Ponto fora do bloco andável do andar (bolsão fechado por móveis): recusa em vez de
    // deixar o fallback de caminho teletransportar o avatar para lá.
    if (!seat && !this.connectedOnLevel(lv, p)) return false;
    this.interrupt(a);
    a.steering = false;
    // No lance, o andar "atual" já é o de chegada.
    const cur = a.stair ? a.stair.toLevel : a.level;
    const other = lv !== cur;
    if (seat) {
      this.claim(a, seat);
      const atDesk = seat === a.desk;
      this.setPlan(a, 'player', [
        goSpot(seat, other ? this.levelGoLabel(cur, lv) : atDesk ? 'Indo para a mesa' : 'Indo sentar', 'walking'),
        atDesk ? makeStep('stay', { dur: Infinity, desk: true }) : stay(Infinity, null, 'Sentado', 'resting'),
      ]);
      return true;
    }
    const label = other ? this.levelGoLabel(cur, lv) : 'Andando pelo escritório';
    this.setPlan(a, 'player', [goPoint(p, null, label, 'walking', lv), stay(Infinity, null, 'Explorando o escritório', 'resting')]);
    return true;
  }

  /** Direção de movimento pelo teclado, no plano do mundo (0,0 = parado). */
  steer(agentId: string, x: number, z: number): void {
    const a = this.byId.get(agentId);
    if (!a || !a.controlled) return;
    const len = Math.hypot(x, z);
    a.steerX = len > 1e-3 ? x / len : 0;
    a.steerZ = len > 1e-3 ? z / len : 0;
  }

  // ─── Reunião geral ─────────────────────────────────────────────────────────

  /** Chama todo mundo que está no escritório para a sala de reunião. */
  callAllHands(): boolean {
    const roomId = this.meetingRoomId;
    if (!roomId) return false;
    if (this.meeting) {
      if (this.meeting.allHands) return true;
      this.endMeeting(this.meeting);
    }
    const m: Meeting = {
      title: 'Reunião geral',
      allHands: true,
      training: false,
      host: null,
      people: [],
      seats: new Map(),
      createdAt: this.t,
      gather: ALL_HANDS_GATHER_TIMEOUT,
      started: false,
      ended: false,
      endAt: Infinity,
      nextAt: 0,
      idx: 0,
    };
    this.meeting = m;
    const ceo = this.ceo;
    const host = ceo && this.present(ceo) && !ceo.controlled ? ceo : this.supervisor && this.present(this.supervisor) ? this.supervisor : null;
    if (host) this.joinAllHands(host, m, true);
    for (const p of this.actors) {
      if (p === host || p.controlled || !this.present(p)) continue;
      this.joinAllHands(p, m, false);
    }
    this.feed('meeting', 'Reunião geral convocada: todos para a sala de reunião', m.people.map((p) => p.id));
    return true;
  }

  endAllHands(): void {
    const m = this.meeting;
    if (m && m.allHands) {
      this.feed('meeting', 'Reunião geral encerrada', m.people.map((p) => p.id));
      this.endMeeting(m);
    }
  }

  allHandsActive(): boolean {
    return !!this.meeting && this.meeting.allHands && !this.meeting.ended;
  }

  update(dt: number, _nowMs: number): void {
    const step = Math.min(MAX_DT, Math.max(0, Number.isFinite(dt) ? dt : 0));
    this.t += step;
    this.frame++;
    this.pathBudget = PATHS_PER_UPDATE;
    this.runTimers();
    this.updateReports();
    this.updateTraining();
    this.updateIncidents();

    const n = this.actors.length;
    // Rodízio de quem começa: sem isso os primeiros da lista monopolizariam o orçamento de findPath.
    const start = n > 0 ? this.frame % n : 0;
    for (let k = 0; k < n; k++) {
      const a = this.actors[(start + k) % n];
      this.updateNeeds(a, step);
      // No lance o plano espera: a travessia sempre termina no outro patamar.
      if (a.stair) {
        // O plano espera o lance, mas o rótulo já é o do próximo destino (ex.: reunião geral
        // chamada no meio da escada).
        const next = a.stepInit ? undefined : a.plan[a.si];
        if (next && next.k === 'go') {
          a.label = next.label;
          a.activity = next.activity;
        }
        this.advanceStair(a, step);
      } else if (a.controlled && (a.steerX !== 0 || a.steerZ !== 0)) this.steerTick(a, step);
      else {
        if (a.steering) {
          a.steering = false;
          a.speed = 0;
        }
        this.runPlan(a, step);
      }
      if (a.held === 'mug' && this.t >= a.mugUntil) {
        a.held = null;
        const s = this.currentStep(a);
        if (s && s.k === 'stay' && s.desk) {
          a.label = this.deskLabel(a);
          a.activity = this.deskActivity(a);
        }
      }
      if (!a.trans) a.yaw = turnToward(a.yaw, a.targetYaw, TURN_RATE * step);
    }

    this.updateConvos();
    this.updateMatches();
    this.updateMeeting();

    for (let i = 0; i < n; i++) {
      const a = this.actors[i];
      a.anim = this.resolveAnim(a);
      this.writePose(a);
      this.syncMonitor(a);
    }
  }

  getPose(id: string): AgentPose | undefined {
    return this.byId.get(id)?.pose;
  }

  /** Mesmo array (e mesmos objetos) a cada chamada — copie se precisar guardar. */
  poses(): AgentPose[] {
    return this.poseList;
  }

  drainEvents(): SimEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  /** Inspeção para testes: reservas de spot e o spot em que cada agente está fisicamente. */
  debugOccupancy(): { reserved: Record<string, string>; at: Record<string, string | null> } {
    const reserved: Record<string, string> = {};
    for (const [spotId, a] of this.occ) reserved[spotId] = a.id;
    const at: Record<string, string | null> = {};
    for (const a of this.actors) at[a.id] = a.atSpot ? a.atSpot.id : null;
    return { reserved, at };
  }

  /** Inspeção para testes: id do lance que cada um está atravessando (null = no piso). */
  debugStairs(): Record<string, string | null> {
    const out: Record<string, string | null> = {};
    for (const a of this.actors) out[a.id] = a.stair ? a.stair.info.link.id : null;
    return out;
  }

  // ─── Construção ────────────────────────────────────────────────────────────

  private createActor(ag: OfficeAgent, idx: number, sectorName: string): Actor {
    const rng = mulberry32((this.seed ^ hashId(ag.id)) >>> 0);
    const human = ag.human === true;
    const desk = this.resolveDesk(ag);
    const per = (lo: number, hi: number) => 1 / range(rng, lo, hi);
    const rate = human
      ? { energy: per(700, 1000), social: 0, comfort: 0, bladder: 0 }
      : { energy: per(600, 900), social: per(540, 840), comfort: per(660, 960), bladder: per(900, 1350) };
    const persona: Persona = {
      id: ag.id,
      name: ag.name,
      role: ag.role,
      topic: this.dialogue.topicFor(sectorName, ag.role),
    };
    const infra = (INFRA_RE.test(ag.name) ? 4 : 0) + (INFRA_RE.test(ag.role) ? 2 : 0) + (INFRA_RE.test(sectorName) ? 1 : 0);
    const pose: AgentPose = {
      id: ag.id,
      x: 0,
      z: 0,
      yaw: 0,
      y: 0,
      anim: 'idle',
      held: null,
      visible: true,
      activity: 'working',
      activityLabel: '',
      indicator: 'idle',
      speed: 0,
      level: 0,
      floorY: 0,
    };
    const a: Actor = {
      id: ag.id,
      idx,
      name: ag.name,
      sectorId: ag.sectorId,
      human,
      isSupervisor: ag.isSupervisor,
      persona,
      rng,
      walkSpeed: range(rng, 1.1, 1.3),
      desk,
      rate,
      pose,
      studio: !human && (STUDIO_RE.test(sectorName) || STUDIO_RE.test(ag.role)),
      infra: human ? 0 : infra > 0 ? infra : persona.topic === 'tech' ? 0.5 : 0,
      nextStudioAt: -1,
      nextServerAt: -1,
      match: null,
      status: ag.status,
      energy: 0,
      social: 0,
      comfort: 0,
      bladder: 0,
      x: 0,
      z: 0,
      y: 0,
      level: 0,
      floorY: this.elevOf(0),
      stair: null,
      stairNext: null,
      yaw: 0,
      targetYaw: 0,
      speed: 0,
      visible: true,
      away: false,
      held: null,
      mugUntil: 0,
      nextSip: 0,
      sipUntil: 0,
      typing: false,
      typeUntil: 0,
      nextTypeAt: range(rng, 0, 8),
      plan: [],
      si: 0,
      st: 0,
      stepInit: false,
      planVer: 0,
      planKind: 'idle',
      path: null,
      pathRem: [],
      pi: 0,
      bestRem: Infinity,
      noProg: 0,
      repaths: 0,
      exitVia: null,
      trans: null,
      atSpot: null,
      goal: null,
      seated: false,
      convo: null,
      meeting: null,
      errands: [],
      returnToDesk: false,
      label: 'Na mesa',
      activity: 'working',
      anim: 'idle',
      overrideAnim: null,
      overrideUntil: 0,
      overrideLabel: null,
      overrideLabelUntil: 0,
      bubbleUntil: 0,
      speakUntil: 0,
      work: null,
      mode: 'none',
      nextWorkBubble: range(rng, 10, 40),
      monOn: null,
      monAct: -1,
      controlled: false,
      steerX: 0,
      steerZ: 0,
      steering: false,
      holdDeskUntil: 0,
    };

    if (!human) {
      // Necessidades semeadas: parte do time já quer levantar nos primeiros 20–60 s.
      a.energy = rng() * 0.55;
      a.social = rng() * 0.55;
      a.comfort = rng() * 0.55;
      a.bladder = rng() * 0.6;
      if (idx % 3 === this.seed % 3 || rng() < 0.3) {
        const r = rng();
        const key: NeedKey = r < 0.34 ? 'energy' : r < 0.67 ? 'social' : 'comfort';
        a[key] = Math.max(0, 0.7 - rate[key] * range(rng, 15, 50));
      }
    } else {
      a.energy = rng() * 0.5;
    }

    if (ag.status === 'offline') {
      const e = this.fp.entrance;
      a.x = e[0];
      a.z = e[1];
      a.away = true;
      a.visible = false;
      this.setPlan(a, 'away', [stay(Infinity, 'idle', 'Fora do escritório', 'away')]);
      a.label = 'Fora do escritório';
      a.activity = 'away';
    } else if (desk) {
      this.occ.set(desk.id, a);
      a.atSpot = desk;
      a.seated = desk.pose === 'sit';
      this.placeAt(a, desk.x, desk.z, this.spotLevel(desk));
      a.y = a.seated ? desk.seatY ?? DEFAULT_SEAT_Y : 0;
      a.yaw = desk.rot;
      a.targetYaw = desk.rot;
      this.setPlan(a, 'desk', [goSpot(desk, 'Na mesa', 'working'), makeStep('stay', { dur: range(rng, 1, 5), desk: true })]);
    } else {
      const b = this.fp.bounds;
      const p = this.navAt(0).nearestWalkable([b.x + b.w / 2, b.z + b.d / 2]);
      a.x = p[0];
      a.z = p[1];
      this.setPlan(a, 'idle', [stay(range(rng, 2, 6), 'idle', 'Circulando', 'resting')]);
    }
    return a;
  }

  // ─── Andares e escada ──────────────────────────────────────────────────────

  private navAt(level: number): NavLike {
    return this.navs[level] ?? this.navs[0];
  }

  private navOf(a: Actor): NavLike {
    return this.navAt(a.level);
  }

  private elevOf(level: number): number {
    return this.elev[level] ?? level * LEVEL_H;
  }

  /** Andar de um spot: o próprio, senão o da sala (spots gerados pela sim não têm `level`). */
  private spotLevel(s: Spot): number {
    return s.level ?? this.roomLevel.get(s.roomId) ?? 0;
  }

  /**
   * p alcança um patamar de escada do andar (todo andar com escada é um bloco só a partir do
   * patamar). Sem escada no andar (planta de um andar só) não há como checar: aceita.
   */
  private connectedOnLevel(level: number, p: Vec2): boolean {
    const nav = this.navAt(level);
    for (const link of this.fp.stairs ?? []) {
      const land = link.lower === level ? link.bottom : link.upper === level ? link.top : null;
      if (!land) continue;
      const from = nav.nearestWalkable(land);
      if (Math.hypot(from[0] - p[0], from[1] - p[1]) < 1e-6) return true;
      return nav.findPath(from, p) !== null;
    }
    return true;
  }

  /** Andar com nav e ligado ao térreo por escada (o térreo sempre). */
  private reachable(level: number): boolean {
    return this.reach.has(level);
  }

  /** Coloca no piso de um andar (sem animação: só para reaparecer/destravar). */
  private placeAt(a: Actor, x: number, z: number, level: number): void {
    a.x = x;
    a.z = z;
    a.level = level;
    a.floorY = this.elevOf(level);
    a.stair = null;
    a.stairNext = null;
  }

  /** Lances entre andares com nav; alcance a partir do térreo. */
  private buildStairs(): void {
    const nLevels = this.navs.length;
    for (const link of this.fp.stairs ?? []) {
      const ok =
        Number.isInteger(link.lower) &&
        Number.isInteger(link.upper) &&
        link.lower >= 0 &&
        link.upper < nLevels &&
        link.lower < link.upper &&
        link.path.length >= 2;
      if (!ok) continue;
      const path = link.path;
      const len = pathLength(path);
      if (len < 1e-3) continue;
      const rev = path.slice().reverse();
      this.stairs.push({
        link,
        len,
        cost: len * STAIR_COST_PER_M + LEVEL_PENALTY,
        up: laneOf(path, STAIR_LANE),
        down: laneOf(rev, STAIR_LANE),
      });
    }
    // Andares alcançáveis: BFS a partir do térreo pelos lances válidos.
    for (let changed = true; changed; ) {
      changed = false;
      for (const s of this.stairs) {
        const { lower, upper } = s.link;
        if (this.reach.has(lower) && !this.reach.has(upper)) {
          this.reach.add(upper);
          changed = true;
        } else if (this.reach.has(upper) && !this.reach.has(lower)) {
          this.reach.add(lower);
          changed = true;
        }
      }
    }
  }

  /**
   * Próximo lance para ir de (x, z) no andar `from` em direção ao andar `to`, escolhido pelo
   * patamar mais perto somado à distância da saída até o destino. null = sem ligação.
   */
  private nextStair(from: number, x: number, z: number, to: number, tx: number, tz: number): StairInfo | null {
    const up = to > from;
    let best: StairInfo | null = null;
    let bd = Infinity;
    for (const s of this.stairs) {
      const l = s.link;
      if (up ? (l.lower !== from || l.upper > to) : (l.upper !== from || l.lower < to)) continue;
      const e = up ? l.bottom : l.top;
      const o = up ? l.top : l.bottom;
      const d = Math.hypot(e[0] - x, e[1] - z) + Math.hypot(tx - o[0], tz - o[1]);
      if (d < bd) {
        bd = d;
        best = s;
      }
    }
    return best;
  }

  /**
   * Custo (metros de piso equivalentes) de ir de (fx, fz) no andar `from` até (tx, tz) no
   * andar `to`. No mesmo andar é a distância reta (igual à de antes dos andares); entre
   * andares soma o caminho até cada patamar e o custo dos lances. Infinity = inalcançável.
   */
  private travelCost(from: number, fx: number, fz: number, to: number, tx: number, tz: number): number {
    if (from === to) return Math.hypot(tx - fx, tz - fz);
    if (!this.reachable(to)) return Infinity;
    let cost = 0;
    let x = fx;
    let z = fz;
    let l = from;
    for (let guard = 0; l !== to && guard < 8; guard++) {
      const s = this.nextStair(l, x, z, to, tx, tz);
      if (!s) return Infinity;
      const up = to > l;
      const e = up ? s.link.bottom : s.link.top;
      const o = up ? s.link.top : s.link.bottom;
      cost += Math.hypot(e[0] - x, e[1] - z) + s.cost;
      x = o[0];
      z = o[1];
      l = up ? s.link.upper : s.link.lower;
    }
    if (l !== to) return Infinity;
    return cost + Math.hypot(tx - x, tz - z);
  }

  private travelTo(a: Actor, s: Spot): number {
    return this.travelCost(a.level, a.x, a.z, this.spotLevel(s), s.x, s.z);
  }

  /** Quanto o desvio pela escada acrescenta (0 no mesmo andar): penalidade de pares/encontros. */
  private levelExtra(a: Actor, x: number, z: number, level: number): number {
    if (level === a.level) return 0;
    return this.travelCost(a.level, a.x, a.z, level, x, z) - Math.hypot(x - a.x, z - a.z);
  }

  /**
   * Tempo para reunir quem vem de outro andar: estimativa da viagem com folga. No mesmo
   * andar fica o `base` de sempre (o comportamento de um andar só não muda).
   */
  private gatherFor(base: number, members: ReadonlyArray<readonly [Actor, Spot]>): number {
    let g = base;
    for (const [p, s] of members) {
      if (this.spotLevel(s) === p.level) continue;
      const eta = this.travelTo(p, s) / p.walkSpeed;
      if (Number.isFinite(eta)) g = Math.max(g, eta * GATHER_SLACK + GATHER_MARGIN);
    }
    return g;
  }

  /** "Subindo para o 1º andar", "Descendo para o térreo", "Subindo para a laje". */
  private levelGoLabel(from: number, to: number): string {
    return `${to > from ? 'Subindo' : 'Descendo'} para ${this.levelPhrase(to)}`;
  }

  private levelPhrase(level: number): string {
    const info = this.fp.levels?.find((l) => l.index === level);
    if (info?.kind === 'roof') return 'a laje';
    if (level === 0) return 'o térreo';
    const label = info?.label.trim();
    return label ? `o ${label.charAt(0).toLowerCase()}${label.slice(1)}` : `o ${level}º andar`;
  }

  /** Começa o lance do fim do caminho atual (espera no patamar se alguém acabou de começar no mesmo sentido). */
  private startStair(a: Actor, info: StairInfo, up: boolean, stagger: boolean): boolean {
    const key = `${info.link.id}:${up ? 'u' : 'd'}`;
    const lane = up ? info.up : info.down;
    if (stagger && this.t - (this.stairStartAt.get(key) ?? -Infinity) < STAIR_STAGGER) {
      a.speed = 0;
      a.targetYaw = Math.atan2(lane.pts[1][0] - lane.pts[0][0], lane.pts[1][1] - lane.pts[0][1]);
      return false;
    }
    this.stairStartAt.set(key, this.t);
    const pts: Vec2[] = [];
    const rise: number[] = [];
    const first = lane.pts[0];
    if (Math.hypot(first[0] - a.x, first[1] - a.z) > 1e-3) {
      pts.push([a.x, a.z]);
      rise.push(0);
    }
    for (const p of lane.pts) pts.push(p);
    for (const h of lane.rise) rise.push(h);
    const cum = new Array<number>(pts.length);
    cum[0] = 0;
    for (let i = 1; i < pts.length; i++) cum[i] = cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    const fromLevel = up ? info.link.lower : info.link.upper;
    const toLevel = up ? info.link.upper : info.link.lower;
    a.stair = {
      info,
      up,
      pts,
      rise,
      cum,
      total: cum[pts.length - 1],
      d: 0,
      seg: 0,
      speed: STAIR_SPEED * ((a.controlled ? PLAYER_SPEED : a.walkSpeed) / STAIR_REF_SPEED),
      fromLevel,
      toLevel,
      fromY: this.elevOf(fromLevel),
      toY: this.elevOf(toLevel),
    };
    a.stairNext = null;
    a.path = null;
    a.speed = a.stair.speed;
    return true;
  }

  /** Anda no lance; troca de andar na metade da altura e termina no patamar de cima/baixo. */
  private advanceStair(a: Actor, dt: number): void {
    const r = a.stair;
    if (!r) return;
    r.d = Math.min(r.total, r.d + r.speed * dt);
    while (r.seg < r.pts.length - 2 && r.cum[r.seg + 1] <= r.d) r.seg++;
    const p = r.pts[r.seg];
    const q = r.pts[r.seg + 1];
    const segLen = r.cum[r.seg + 1] - r.cum[r.seg];
    const k = segLen > 1e-9 ? Math.min(1, (r.d - r.cum[r.seg]) / segLen) : 1;
    a.x = p[0] + (q[0] - p[0]) * k;
    a.z = p[1] + (q[1] - p[1]) * k;
    if (segLen > 1e-9) a.targetYaw = Math.atan2(q[0] - p[0], q[1] - p[1]);
    // Altura pelos degraus (patamares planos nas pontas), não pela fração do caminho.
    const f = r.rise[r.seg] + (r.rise[r.seg + 1] - r.rise[r.seg]) * k;
    a.floorY = r.fromY + (r.toY - r.fromY) * f;
    a.level = f >= 0.5 ? r.toLevel : r.fromLevel;
    a.y = 0;
    a.speed = r.speed;
    if (r.d < r.total) return;
    const end = r.pts[r.pts.length - 1];
    a.x = end[0];
    a.z = end[1];
    a.level = r.toLevel;
    a.floorY = r.toY;
    a.stair = null;
    a.speed = 0;
    // A perna seguinte (outro lance ou o destino) é calculada pelo passo 'go' em curso.
    a.path = null;
  }

  /** Avatar no patamar empurrando para dentro do lance: sobe/desce sozinho. */
  private steerIntoStair(a: Actor): boolean {
    for (const s of this.stairs) {
      for (const up of BOTH_WAYS) {
        const l = s.link;
        if ((up ? l.lower : l.upper) !== a.level) continue;
        // Direção de entrada pelo eixo do lance (a mão começa em diagonal por causa do desvio lateral).
        const path = l.path;
        const e = up ? path[0] : path[path.length - 1];
        const n = up ? path[1] : path[path.length - 2];
        if (Math.hypot(e[0] - a.x, e[1] - a.z) > STEER_STAIR_DIST) continue;
        const dx = n[0] - e[0];
        const dz = n[1] - e[1];
        const len = Math.hypot(dx, dz);
        if (len < 1e-6 || (a.steerX * dx + a.steerZ * dz) / len < STEER_STAIR_ALIGN) continue;
        return this.startStair(a, s, up, false);
      }
    }
    return false;
  }

  private resolveDesk(ag: OfficeAgent): Spot | null {
    const direct = this.fp.deskByAgent[ag.id] ?? (ag.human ? this.fp.deskByAgent[CEO_ID] : undefined);
    const s = direct ? this.spotById.get(direct) : undefined;
    if (s) {
      this.ownedDesks.add(s.id);
      return s;
    }
    const kind: SpotKind | null = ag.human ? 'ceoDesk' : ag.isSupervisor ? 'cooDesk' : null;
    if (!kind) return null;
    const list = this.spotsByKind.get(kind) ?? EMPTY_SPOTS;
    for (const sp of list) {
      if (sp.agentId === ag.id) {
        this.ownedDesks.add(sp.id);
        return sp;
      }
    }
    for (const sp of list) {
      if (!sp.agentId && !this.ownedDesks.has(sp.id)) {
        this.ownedDesks.add(sp.id);
        return sp;
      }
    }
    return null;
  }

  private buildPairs(kind: SpotKind, maxLooseDist: number): Array<[Spot, Spot]> {
    const out: Array<[Spot, Spot]> = [];
    const groups = new Map<string, Spot[]>();
    const loose: Spot[] = [];
    for (const s of this.spotsByKind.get(kind) ?? EMPTY_SPOTS) {
      if (s.group) {
        const g = groups.get(s.group);
        if (g) g.push(s);
        else groups.set(s.group, [s]);
      } else loose.push(s);
    }
    for (const g of groups.values()) {
      for (let i = 0; i + 1 < g.length; i += 2) out.push([g[i], g[i + 1]]);
    }
    // Sem group: pareia vizinhos próximos na ordem em que vieram.
    for (let i = 0; i + 1 < loose.length; i += 2) {
      const p = loose[i];
      const q = loose[i + 1];
      if (Math.hypot(p.x - q.x, p.z - q.z) < maxLooseDist) out.push([p, q]);
    }
    return out;
  }

  private buildGameGroups(): void {
    const groups = new Map<string, Spot[]>();
    for (const s of this.spotsByKind.get('gaming') ?? EMPTY_SPOTS) {
      const key = s.group ?? `room:${s.roomId}`;
      const g = groups.get(key);
      if (g) g.push(s);
      else groups.set(key, [s]);
    }
    for (const g of groups.values()) this.gameGroups.push(g);
  }

  private buildSeatGroups(): void {
    const groups = new Map<string, Spot[]>();
    for (const k of CHAT_SEAT_KINDS) {
      for (const s of this.spotsByKind.get(k) ?? EMPTY_SPOTS) {
        if (!s.group) continue;
        const g = groups.get(s.group);
        if (g) g.push(s);
        else groups.set(s.group, [s]);
      }
    }
    for (const g of groups.values()) if (g.length >= 2) this.seatGroups.push(g);
  }

  // ─── Plano / passos ────────────────────────────────────────────────────────

  private setPlan(a: Actor, kind: PlanKind, steps: Step[]): void {
    a.plan = steps;
    a.si = 0;
    a.st = 0;
    a.stepInit = false;
    a.planKind = kind;
    a.planVer++;
  }

  private currentStep(a: Actor): Step | undefined {
    return a.stepInit ? a.plan[a.si] : undefined;
  }

  private runPlan(a: Actor, dt: number): void {
    let rem = dt;
    for (let guard = 0; guard < 8; guard++) {
      if (a.si >= a.plan.length) this.decide(a);
      const s = a.plan[a.si];
      if (!s) return;
      const ver = a.planVer;
      if (!a.stepInit) {
        a.stepInit = true;
        a.st = 0;
        this.initStep(a, s);
        if (a.planVer !== ver) continue;
      }
      const done = this.tickStep(a, s, rem);
      if (a.planVer !== ver) {
        rem = 0;
        continue;
      }
      if (!done) return;
      a.si++;
      a.stepInit = false;
      rem = 0;
    }
  }

  private initStep(a: Actor, s: Step): void {
    switch (s.k) {
      case 'go':
        a.path = null;
        a.repaths = 0;
        a.noProg = 0;
        a.bestRem = Infinity;
        if (s.pick) {
          const sp = s.pick(a);
          s.spot = sp && this.claim(a, sp) ? sp : null;
        }
        a.label = s.label;
        a.activity = s.activity;
        break;
      case 'stay':
        if (s.desk) {
          a.label = this.deskLabel(a);
          a.activity = this.deskActivity(a);
        } else {
          a.label = s.label;
          a.activity = s.activity;
        }
        a.speed = 0;
        break;
      case 'hide':
        a.visible = false;
        a.speed = 0;
        a.label = s.label;
        a.activity = s.activity;
        break;
      case 'do':
        break;
    }
  }

  private tickStep(a: Actor, s: Step, dt: number): boolean {
    // Encaixe herdado de uma interrupção: termina antes de um passo que não anda (tickGo já cuida do dele).
    if (a.trans && s.k !== 'go' && !this.advanceTrans(a, dt)) return false;
    switch (s.k) {
      case 'go':
        return this.tickGo(a, s, dt);
      case 'stay':
        if (s.desk) this.deskTick(a);
        if (!(s.rest && a.convo)) a.st += dt;
        if (s.until && s.until(a)) return true;
        return a.st >= s.dur;
      case 'hide':
        a.st += dt;
        if (a.st < s.dur) return false;
        a.visible = true;
        return true;
      case 'do':
        if (s.fn) s.fn(a);
        return true;
    }
  }

  private tickGo(a: Actor, s: Step, dt: number): boolean {
    let rem = dt;
    if (a.trans) {
      if (!this.advanceTrans(a, rem)) return false;
      if (a.seated) return true;
      rem = 0;
    }
    const spot = s.spot;
    if (!spot && !s.point) return true;
    if (spot && a.atSpot === spot) {
      if (spot.pose === 'sit' && !a.seated) {
        this.startSeatIn(a, spot);
        return false;
      }
      if (spot.pose === 'stand') a.targetYaw = spot.rot;
      return true;
    }
    if (a.seated) {
      this.startUnseat(a);
      return false;
    }
    if (a.atSpot) {
      if (a.atSpot.approach && !this.navOf(a).isWalkable(a.x, a.z)) a.exitVia = a.atSpot.approach;
      this.release(a.atSpot, a);
      a.atSpot = null;
    }
    if (!a.path) {
      if (this.pathBudget <= 0) {
        a.speed = 0;
        return false;
      }
      this.pathBudget--;
      this.computePath(a, s);
    }
    const r = this.walk(a, rem);
    if (r === 0) return false;
    if (r === 2) {
      if (a.repaths < 1) {
        a.repaths++;
        a.path = null;
        a.stairNext = null;
        a.noProg = 0;
        a.bestRem = Infinity;
        return false;
      }
      this.abort(a);
      return false;
    }
    a.speed = 0;
    const next = a.stairNext;
    if (next) {
      // Perna até o patamar concluída: o lance começa (ou espera o escalonamento no patamar).
      this.startStair(a, next.info, next.up, true);
      return false;
    }
    a.path = null;
    if (spot) {
      if (spot.pose === 'sit') {
        this.startSeatIn(a, spot);
        return false;
      }
      a.atSpot = spot;
      a.goal = null;
      a.targetYaw = spot.rot;
      return true;
    }
    if (s.face !== null) a.targetYaw = s.face;
    return true;
  }

  private computePath(a: Actor, s: Step): void {
    const spot = s.spot;
    let dest: Vec2 = spot ? spot.approach ?? [spot.x, spot.z] : (s.point as Vec2);
    const destLevel = spot ? this.spotLevel(spot) : s.level ?? a.level;
    a.stairNext = null;
    // Outro andar: esta perna vai só até o patamar do próximo lance.
    let stairEntry: Vec2 | null = null;
    if (destLevel !== a.level) {
      const info = this.nextStair(a.level, a.x, a.z, destLevel, dest[0], dest[1]);
      if (info) {
        const up = destLevel > a.level;
        stairEntry = up ? info.link.bottom : info.link.top;
        dest = stairEntry;
        a.stairNext = { info, up };
      } else {
        // Sem lance até lá (dado inconsistente): reaparece no andar do destino e segue dali.
        const p = this.navAt(destLevel).nearestWalkable([a.x, a.z]);
        this.placeAt(a, p[0], p[1], destLevel);
        a.exitVia = null;
      }
    }
    const nav = this.navOf(a);
    // De dentro do móvel o snap do findPath cairia do lado errado da divisória: sai pela frente.
    const via = a.exitVia;
    a.exitVia = null;
    const found = nav.findPath(via ?? [a.x, a.z], dest);
    let path: Vec2[];
    if (found) path = via ? [via, ...found] : found.slice();
    else {
      const p = nav.nearestWalkable(dest);
      a.x = p[0];
      a.z = p[1];
      path = [];
    }
    // O lance começa exatamente no patamar (continuidade da pose com a mão da escada).
    if (stairEntry) {
      const last = path.length > 0 ? path[path.length - 1] : ([a.x, a.z] as Vec2);
      const gap = Math.hypot(stairEntry[0] - last[0], stairEntry[1] - last[1]);
      if (gap > 1e-3 && gap < 0.8) path.push([stairEntry[0], stairEntry[1]]);
    } else if (spot && spot.pose === 'stand') {
      // Spot em pé termina exatamente no (x, z) dele — o nav pode ter "encaixado" o destino
      // numa célula vizinha. Sem approach, só completa se o encaixe foi curto (não atravessa parede).
      const last = path.length > 0 ? path[path.length - 1] : ([a.x, a.z] as Vec2);
      const gap = Math.hypot(spot.x - last[0], spot.z - last[1]);
      if (gap > 1e-3 && (spot.approach || gap < 0.8)) path.push([spot.x, spot.z]);
    }
    const rem = new Array<number>(path.length);
    for (let i = path.length - 1; i >= 0; i--) {
      rem[i] = i === path.length - 1 ? 0 : rem[i + 1] + Math.hypot(path[i + 1][0] - path[i][0], path[i + 1][1] - path[i][1]);
    }
    a.path = path;
    a.pathRem = rem;
    a.pi = 0;
    a.bestRem = Infinity;
    a.noProg = 0;
  }

  /** 0 = andando, 1 = chegou, 2 = travado. */
  private walk(a: Actor, dt: number): 0 | 1 | 2 {
    const path = a.path;
    if (!path) return 1;
    let budget = a.walkSpeed * dt;
    while (a.pi < path.length) {
      const p = path[a.pi];
      const dx = p[0] - a.x;
      const dz = p[1] - a.z;
      const d = Math.hypot(dx, dz);
      if (d < 1e-5) {
        a.pi++;
        continue;
      }
      a.targetYaw = Math.atan2(dx, dz);
      if (d <= budget) {
        a.x = p[0];
        a.z = p[1];
        budget -= d;
        a.pi++;
        continue;
      }
      if (budget > 0) {
        const k = budget / d;
        a.x += dx * k;
        a.z += dz * k;
        this.separate(a, dx / d, dz / d, dt, p);
      }
      break;
    }
    if (a.pi >= path.length) {
      a.speed = 0;
      return 1;
    }
    a.speed = a.walkSpeed;
    const p = path[a.pi];
    const remaining = Math.hypot(p[0] - a.x, p[1] - a.z) + a.pathRem[a.pi];
    if (remaining < a.bestRem - 0.2) {
      a.bestRem = remaining;
      a.noProg = 0;
    } else {
      a.noProg += dt;
      if (a.noProg > STUCK_TIME) return 2;
    }
    return 0;
  }

  /**
   * Desvio lateral leve entre quem anda a < 0.4 m (sem travar ninguém). Só aceita o
   * empurrão se o resto do trecho até `target` continuar com visada livre: a reta
   * validada pelo findPath pode passar rente a parede/móvel.
   */
  private separate(a: Actor, dirX: number, dirZ: number, dt: number, target: Vec2): void {
    const nav = this.navOf(a);
    for (const b of this.actors) {
      // Outro andar (mesmo XZ) ou no lance: não empurra.
      if (b === a || !b.visible || b.speed <= 0 || b.level !== a.level || b.stair) continue;
      const ox = b.x - a.x;
      const oz = b.z - a.z;
      const d2 = ox * ox + oz * oz;
      if (d2 >= SEPARATION_DIST * SEPARATION_DIST) continue;
      const d = Math.sqrt(d2);
      const px = dirZ;
      const pz = -dirX;
      let side = px * ox + pz * oz;
      if (Math.abs(side) < 1e-4) side = a.idx < b.idx ? 1 : -1;
      const push = SEPARATION_PUSH * dt * (1 - d / SEPARATION_DIST) * Math.sign(side);
      const nx = a.x - px * push;
      const nz = a.z - pz * push;
      if (nav.isWalkable(nx, nz) && nav.lineClear([nx, nz], target)) {
        a.x = nx;
        a.z = nz;
      }
    }
  }

  private startSeatIn(a: Actor, spot: Spot): void {
    a.speed = 0;
    a.trans = {
      fx: a.x,
      fz: a.z,
      fy: a.y,
      fyaw: a.yaw,
      tx: spot.x,
      tz: spot.z,
      ty: spot.seatY ?? DEFAULT_SEAT_Y,
      tyaw: spot.rot,
      t: 0,
      into: spot,
    };
  }

  private startUnseat(a: Actor): void {
    a.speed = 0;
    const s = a.atSpot;
    const to: Vec2 = s?.approach ?? [a.x, a.z];
    a.trans = { fx: a.x, fz: a.z, fy: a.y, fyaw: a.yaw, tx: to[0], tz: to[1], ty: 0, tyaw: a.yaw, t: 0, into: null };
  }

  /** Avança o "encaixe" sentar/levantar. true quando termina. */
  private advanceTrans(a: Actor, dt: number): boolean {
    const tr = a.trans;
    if (!tr) return true;
    tr.t += dt;
    const k = Math.min(1, tr.t / SEAT_TIME);
    const e = smoothstep(k);
    a.x = tr.fx + (tr.tx - tr.fx) * e;
    a.z = tr.fz + (tr.tz - tr.fz) * e;
    a.y = tr.fy + (tr.ty - tr.fy) * e;
    a.yaw = normAngle(tr.fyaw + angleDelta(tr.fyaw, tr.tyaw) * e);
    a.speed = 0;
    if (k < 1) return false;
    a.trans = null;
    a.targetYaw = a.yaw;
    if (tr.into) {
      a.seated = true;
      a.atSpot = tr.into;
      if (a.goal === tr.into) a.goal = null;
    } else {
      a.seated = false;
      a.y = 0;
    }
    return true;
  }

  // ─── Avatar controlado (internos) ──────────────────────────────────────────

  private playerIdle(a: Actor): Step {
    return a.atSpot && a.atSpot === a.desk && a.seated
      ? makeStep('stay', { dur: Infinity, desk: true })
      : stay(Infinity, null, a.seated ? 'Sentado' : 'Explorando o escritório', 'resting');
  }

  private seatNear(a: Actor, x: number, z: number, level: number): Spot | null {
    let best: Spot | null = null;
    let bd = SEAT_PICK_DIST;
    for (const k of PLAYER_SEAT_KINDS) {
      for (const s of this.spotsByKind.get(k) ?? EMPTY_SPOTS) {
        if (s.pose !== 'sit' || !this.canUse(s, a) || this.spotLevel(s) !== level) continue;
        const d = Math.hypot(s.x - x, s.z - z);
        if (d < bd) {
          bd = d;
          best = s;
        }
      }
    }
    return best;
  }

  /** Movimento direto pelo teclado, deslizando nas paredes. */
  private steerTick(a: Actor, dt: number): void {
    if (!a.steering) {
      a.steering = true;
      this.interrupt(a);
      this.setPlan(a, 'player', [stay(Infinity, null, 'Explorando o escritório', 'resting')]);
      a.stepInit = true;
      a.st = 0;
      a.label = 'Explorando o escritório';
      a.activity = 'walking';
    }
    if (a.trans) {
      this.advanceTrans(a, dt);
      return;
    }
    if (a.seated) {
      this.startUnseat(a);
      return;
    }
    if (a.atSpot) {
      this.release(a.atSpot, a);
      a.atSpot = null;
    }
    const nav = this.navOf(a);
    const step = PLAYER_SPEED * dt;
    const nx = a.x + a.steerX * step;
    const nz = a.z + a.steerZ * step;
    const stuck = !nav.isWalkable(a.x, a.z);
    let moved = false;
    if (stuck || nav.isWalkable(nx, nz)) {
      a.x = nx;
      a.z = nz;
      moved = true;
    } else if (this.steerIntoStair(a)) {
      return;
    } else if (nav.isWalkable(nx, a.z)) {
      a.x = nx;
      moved = true;
    } else if (nav.isWalkable(a.x, nz)) {
      a.z = nz;
      moved = true;
    }
    a.targetYaw = Math.atan2(a.steerX, a.steerZ);
    a.speed = moved ? PLAYER_SPEED : 0;
  }

  /** Supervisor (ou quem recebe visita) volta para a mesa e espera lá (`hold` s; mais se a visita vem de outro andar). */
  private callToDesk(a: Actor, hold = HOLD_DESK): void {
    if (!a.desk || a.human || !this.inOffice(a)) return;
    a.holdDeskUntil = Math.max(a.holdDeskUntil, this.t + hold);
    if (this.arrived(a, a.desk)) return;
    if (this.isFree(a)) {
      this.interrupt(a);
      this.decide(a);
    } else a.returnToDesk = true;
  }

  private atDesk(a: Actor): boolean {
    return !!a.desk && this.arrived(a, a.desk);
  }

  /** Quanto segurar a mesa esperando `visitor` chegar até `to` (só cresce quando ele vem de outro andar). */
  private holdFor(visitor: Actor, to: Spot | null): number {
    return to ? this.gatherFor(HOLD_DESK, [[visitor, to]]) : HOLD_DESK;
  }

  // ─── Reserva de spots ──────────────────────────────────────────────────────

  private canUse(s: Spot, a: Actor): boolean {
    if (s.agentId && s.agentId !== a.id) return false;
    const cur = this.occ.get(s.id);
    return !cur || cur === a;
  }

  private claim(a: Actor, s: Spot): boolean {
    if (!this.canUse(s, a)) return false;
    this.occ.set(s.id, a);
    if (a.goal && a.goal !== s && a.goal !== a.atSpot) this.release(a.goal, a);
    a.goal = s;
    return true;
  }

  private release(s: Spot, a: Actor): void {
    if (this.occ.get(s.id) === a) this.occ.delete(s.id);
  }

  /** Spot livre mais "perto" (custo de viagem: trocar de andar pesa o desvio pela escada) + sorteio. */
  private findSpot(a: Actor, kinds: readonly SpotKind[], jitter: number, filter?: (s: Spot) => boolean): Spot | null {
    let best: Spot | null = null;
    let bestScore = Infinity;
    for (const k of kinds) {
      for (const s of this.spotsByKind.get(k) ?? EMPTY_SPOTS) {
        if (!this.canUse(s, a) || (filter && !filter(s))) continue;
        const score = this.travelTo(a, s) + a.rng() * jitter;
        if (score < bestScore) {
          bestScore = score;
          best = s;
        }
      }
    }
    return best;
  }

  private arrived(a: Actor, s: Spot | undefined): boolean {
    return !!s && a.atSpot === s && !a.trans && (s.pose !== 'sit' || a.seated);
  }

  // ─── Interrupção ───────────────────────────────────────────────────────────

  private interrupt(a: Actor): void {
    const tr = a.trans;
    if (tr && tr.into) {
      // Sentando: toca o encaixe de trás para frente a partir da pose atual (smoothstep é
      // simétrico, então trocar as pontas e espelhar t não teleporta). Levantar em curso segue.
      a.trans = {
        fx: tr.tx,
        fz: tr.tz,
        fy: tr.ty,
        fyaw: tr.tyaw,
        tx: tr.fx,
        tz: tr.fz,
        ty: tr.fy,
        tyaw: tr.fyaw,
        t: SEAT_TIME - tr.t,
        into: null,
      };
    }
    if (a.goal && a.goal !== a.atSpot) this.release(a.goal, a);
    a.goal = null;
    if (a.convo) this.endConvo(a.convo);
    if (a.meeting) this.leaveMeeting(a);
    if (a.match) this.leaveMatch(a);
    if (a.held === 'phone' || a.held === 'papers' || a.held === 'cue' || a.held === 'controller') a.held = null;
    // Parou no trecho que entra/sai do móvel (cabine): o próximo caminho começa pela ponta andável dele.
    const path = a.path;
    const nav = this.navOf(a);
    if (path && !a.stair && !nav.isWalkable(a.x, a.z)) {
      const next = path[a.pi];
      const prev = a.pi > 0 ? path[a.pi - 1] : undefined;
      if (next && nav.isWalkable(next[0], next[1])) a.exitVia = next;
      else if (prev && nav.isWalkable(prev[0], prev[1])) a.exitVia = prev;
    }
    a.path = null;
    a.stairNext = null;
    // No lance continua andando até o patamar (a.stair segue); parado no piso, zera.
    if (!a.stair) a.speed = 0;
    if (!a.away) a.visible = true;
    a.overrideAnim = null;
    this.setPlan(a, 'idle', []);
  }

  private abort(a: Actor): void {
    const kind = a.planKind;
    this.interrupt(a);
    if (a.status === 'offline') {
      // Travou saindo: some direto pela entrada em vez de voltar para a mesa.
      const p = this.navAt(0).nearestWalkable(this.fp.entrance);
      this.placeAt(a, p[0], p[1], 0);
      a.exitVia = null;
      this.planLeave(a);
      return;
    }
    if (kind === 'desk' && a.desk && a.atSpot !== a.desk) {
      const lv = this.spotLevel(a.desk);
      const p = this.navAt(lv).nearestWalkable(a.desk.approach ?? [a.desk.x, a.desk.z]);
      this.placeAt(a, p[0], p[1], lv);
      a.exitVia = null;
    }
    this.planDesk(a);
  }

  private shortenBreak(a: Actor): void {
    const k = a.planKind;
    if (k === 'pool' || k === 'game' || k === 'arcade' || k === 'hangout') {
      // Lazer para na hora; a sinuca sem o parceiro acaba para o outro também.
      this.interrupt(a);
      a.returnToDesk = true;
      this.decide(a);
      return;
    }
    const s = this.currentStep(a);
    if (s && s.k === 'stay' && s.rest) a.st = Math.max(a.st, s.dur - 4);
  }

  // ─── Decisão (utilidade) ───────────────────────────────────────────────────

  private decide(a: Actor): void {
    if (a.goal && a.goal !== a.atSpot) this.release(a.goal, a);
    a.goal = null;
    if (a.status === 'offline') {
      if (a.away) this.setPlan(a, 'away', [stay(Infinity, 'idle', 'Fora do escritório', 'away')]);
      else this.planLeave(a);
      return;
    }
    if (a.controlled) {
      this.setPlan(a, 'player', [this.playerIdle(a)]);
      return;
    }
    const m0 = this.meeting;
    if (m0 && m0.allHands && !m0.ended && !a.meeting && this.present(a)) {
      a.returnToDesk = false;
      this.joinAllHands(a, m0, false);
      return;
    }
    if (a.holdDeskUntil > this.t && a.desk) {
      this.planDesk(a, Math.max(3, a.holdDeskUntil - this.t));
      return;
    }
    if (a.errands.length > 0 && this.planErrand(a)) return;
    if (this.monitor === a && this.incidents.length > 0) {
      if (a.bladder >= 0.92 && this.planBathroom(a)) return;
      if (this.planMonitor(a)) return;
    }
    if (a.returnToDesk) {
      a.returnToDesk = false;
      this.planDesk(a);
      return;
    }
    if (a.human) {
      if (a.energy >= 0.75 && this.planCoffee(a)) return;
      this.planDesk(a, range(a.rng, 8, 16));
      return;
    }

    const m = a.mode;
    const standby = a.status === 'standby';
    if (a.bladder >= (m === 'doing' ? 0.92 : 0.85)) {
      if (this.planBathroom(a)) return;
      a.bladder = 0.75;
    }
    const thr = m === 'doing' ? 0.9 : m === 'none' ? (standby ? 0.55 : 0.7) : 0.85;
    let need: NeedKey = 'energy';
    let v = a.energy;
    if (a.social > v) {
      need = 'social';
      v = a.social;
    }
    const comfort = standby ? a.comfort * 1.2 : a.comfort;
    if (comfort > v) {
      need = 'comfort';
      v = comfort;
    }
    if (v >= thr) {
      if (this.planForNeed(a, need)) return;
      // Sem recurso livre agora: alivia a necessidade para tentar de novo mais tarde.
      a[need] = Math.max(0, thr - 0.1 - a.rng() * 0.1);
    }
    if ((m === 'none' || m === 'doing') && this.planDuty(a)) return;
    if (m === 'none' && !standby && a.rng() < 0.025 && this.planPrinter(a)) return;
    this.planDesk(a);
  }

  private planForNeed(a: Actor, need: NeedKey): boolean {
    const m = a.mode;
    if (need === 'energy') {
      const r = a.rng();
      if (r < 0.15 && m === 'none' && this.planSnack(a)) return true;
      if (r < 0.75) return this.planCoffee(a) || this.planWater(a);
      return this.planWater(a) || this.planCoffee(a);
    }
    if (need === 'social') {
      if (m !== 'none') return this.planWater(a) || this.planCoffee(a);
      if (this.hasLeisure && this.tryLeisure(a, true)) return true;
      if (this.hasRooftop && a.rng() < ROOFTOP_SOCIAL_ODDS && this.tryHangout(a)) return true;
      if (this.tryChat(a)) return true;
      if (a.rng() < 0.5 && this.planCoffee(a)) return true;
      return this.planRestAny(a);
    }
    if (m === 'none' && this.hasLeisure && this.tryLeisure(a, false)) return true;
    return this.planRestAny(a);
  }

  /** Sala de jogos: sinuca/videogame em grupo (social) ou videogame/fliperama (conforto). */
  private tryLeisure(a: Actor, social: boolean): boolean {
    // Odds baixas de propósito: o café/lounge continua sendo o ponto de encontro principal.
    const r = a.rng();
    if (social) {
      if (r < 0.18) return this.tryPool(a) || this.tryGame(a, true);
      if (r < 0.28) return this.tryGame(a, true) || this.tryPool(a);
      return false;
    }
    if (r < 0.12) return this.tryGame(a, false) || this.planArcade(a);
    if (r < 0.2) return this.planArcade(a) || this.tryGame(a, false);
    return false;
  }

  /** Estúdio (conteúdo/marketing) e sala de servidores (infra), de tempos em tempos. */
  private planDuty(a: Actor): boolean {
    const t = this.t;
    if (a.studio && this.hasStudio) {
      if (a.nextStudioAt < 0) a.nextStudioAt = t + range(a.rng, 40, 180);
      else if (t >= a.nextStudioAt) {
        const ok = a.rng() < 0.6 && this.planStudio(a);
        a.nextStudioAt = t + (ok ? range(a.rng, 480, 900) : range(a.rng, 45, 90));
        if (ok) return true;
      }
    }
    if (a.infra >= 1 && this.hasServers) {
      if (a.nextServerAt < 0) a.nextServerAt = t + range(a.rng, 40, 180);
      else if (t >= a.nextServerAt) {
        const ok = a.rng() < 0.6 && this.planServer(a);
        a.nextServerAt = t + (ok ? range(a.rng, 240, 480) : range(a.rng, 45, 90));
        if (ok) return true;
      }
    }
    return false;
  }

  private planRestAny(a: Actor): boolean {
    // Andares: só quem está livre sobe à laje ou vai descansar em outro andar (sorteio extra só se existirem).
    if (a.mode === 'none') {
      if (this.hasRooftop && a.rng() < ROOFTOP_REST_ODDS && this.planRest(a, 'rooftop')) return true;
      if (this.restLevels.length > 1 && a.rng() < UPPER_REST_ODDS && this.planRestElsewhere(a)) return true;
    }
    const standby = a.status === 'standby';
    const r = a.rng();
    const order: Array<'sofa' | 'window' | 'terrace'> =
      r < (standby ? 0.65 : 0.45) ? ['sofa', 'terrace', 'window'] : r < 0.75 ? ['window', 'sofa', 'terrace'] : ['terrace', 'sofa', 'window'];
    for (const o of order) if (this.planRest(a, o)) return true;
    return false;
  }

  private restScale(a: Actor): number {
    if (a.mode === 'doing') return 0.4;
    if (a.mode !== 'none') return 0.6;
    return a.status === 'standby' ? 1.4 : 1;
  }

  /** Descanso num sofá/poltrona/pufe de outro andar (leitura, descompressão), de vez em quando. */
  private planRestElsewhere(a: Actor): boolean {
    const others = this.restLevels.filter((l) => l !== a.level);
    if (others.length === 0) return false;
    const level = others[Math.min(others.length - 1, Math.floor(a.rng() * others.length))];
    return this.planRest(a, 'sofa', level);
  }

  private planRest(a: Actor, place: 'sofa' | 'window' | 'terrace' | 'mug' | 'rooftop', level?: number): boolean {
    const kinds: readonly SpotKind[] =
      place === 'sofa'
        ? SOFA_KINDS
        : place === 'mug'
          ? MUG_SEAT_KINDS
          : place === 'window'
            ? ['window']
            : place === 'rooftop'
              ? ROOFTOP_KINDS
              : ['outdoorSeat'];
    const spot = this.findSpot(a, kinds, place === 'rooftop' ? 4 : 6, level === undefined ? undefined : (s) => this.spotLevel(s) === level);
    if (!spot) return false;
    this.claim(a, spot);
    const scale = this.restScale(a);
    const mug = a.held === 'mug';
    const spotLevel = this.spotLevel(spot);
    const climb = spotLevel !== a.level ? this.levelGoLabel(a.level, spotLevel) : null;
    if (place === 'rooftop') {
      const bar = spot.kind === 'rooftopBar';
      // Chegar lá em cima custa escada: fica mais que num sofá do térreo.
      const dur = range(a.rng, 60, 140) * scale;
      this.setPlan(a, 'rest', [
        goSpot(spot, climb ?? 'Indo descansar', 'walking'),
        act((x) => {
          if (bar && x.held === null) {
            // Balcão do bar: bebida na mão, gole de vez em quando (anim 'drink').
            x.held = 'mug';
            x.mugUntil = this.t + dur + 20;
            x.nextSip = this.t + range(x.rng, 1, 3);
            x.energy = Math.max(0, x.energy - 0.3);
          }
          if (x.rng() < 0.45 && this.t >= x.bubbleUntil) {
            const line = this.dialogue.rooftopLine(x.rng);
            if (line) this.speak(x, line, 'think', 2800);
          }
          if (spot.pose === 'sit') this.maybeSeatTalk(x, spot);
        }),
        stay(dur, null, bar ? 'No bar da laje' : 'Na laje', 'resting', true),
      ]);
      return true;
    }
    let label: string;
    let goLabel: string;
    let solo: SoloPlace;
    let dur: number;
    if (place === 'window') {
      label = 'Olhando a vista';
      goLabel = 'Indo até a janela';
      solo = 'window';
      dur = range(a.rng, 15, 35);
    } else if (place === 'terrace') {
      label = 'Na varanda';
      goLabel = 'Indo para a varanda';
      solo = 'terrace';
      dur = range(a.rng, 30, 70);
    } else {
      label = mug ? 'Tomando café' : spot.kind === 'sofa' ? 'No sofá' : 'Descansando';
      goLabel = mug ? 'Tomando café' : 'Indo descansar';
      solo = 'sofa';
      dur = mug ? range(a.rng, 25, 50) : range(a.rng, 30, 90);
    }
    dur *= scale;
    const activity: ActivityKind = mug ? 'coffee' : 'resting';
    let anim: AnimState | null = null;
    let phone = false;
    if (spot.pose === 'stand' && !mug) {
      const r = a.rng();
      if (r < 0.35) {
        anim = 'phone';
        phone = true;
      } else if (r < 0.5) anim = 'stretch';
    }
    this.setPlan(a, 'rest', [
      goSpot(spot, climb ?? goLabel, climb ? 'walking' : activity),
      act((x) => {
        if (phone && x.held === null) x.held = 'phone';
        if (x.rng() < 0.35 && this.t >= x.bubbleUntil) {
          const line = this.dialogue.soloLine(x.persona, solo, x.rng);
          if (line) this.speak(x, line, 'think', 2800);
        }
        if (spot.pose === 'sit') this.maybeSeatTalk(x, spot);
      }),
      stay(dur, anim, label, activity, true),
      act((x) => {
        if (x.held === 'phone') x.held = null;
      }),
    ]);
    return true;
  }

  private planCoffee(a: Actor): boolean {
    const spot = this.findSpot(a, ['coffee'], 1.5);
    if (!spot) return false;
    this.claim(a, spot);
    this.setPlan(a, 'coffee', [
      goSpot(spot, 'Pegando café', 'coffee'),
      stay(range(a.rng, 4, 6), 'idle', 'Pegando café', 'coffee'),
      act((x) => {
        x.held = 'mug';
        x.mugUntil = this.t + range(x.rng, 60, 90);
        x.nextSip = this.t + range(x.rng, 2, 5);
        x.energy = Math.min(x.energy, 0.05);
        this.afterCoffee(x);
      }),
    ]);
    return true;
  }

  private afterCoffee(a: Actor): void {
    if (a.status === 'offline') {
      this.decide(a);
      return;
    }
    if (a.errands.length > 0 && this.planErrand(a)) return;
    if (a.human || a.mode !== 'none') {
      this.planDesk(a);
      return;
    }
    const r = a.rng();
    if (r < 0.3 && a.social > 0.3 && this.tryChat(a)) return;
    if (r < 0.65 && this.planRest(a, 'mug')) return;
    if (r < 0.75 && this.planRest(a, 'window')) return;
    this.planDesk(a);
  }

  private planWater(a: Actor): boolean {
    const spot = this.findSpot(a, ['water'], 1.5);
    if (!spot) return false;
    this.claim(a, spot);
    this.setPlan(a, 'water', [
      goSpot(spot, 'Pegando água', 'coffee'),
      stay(3, 'drink', 'Tomando água', 'coffee'),
      act((x) => {
        x.energy = Math.max(0, x.energy - 0.35);
        x.social = Math.max(0, x.social - 0.1);
      }),
    ]);
    return true;
  }

  private planSnack(a: Actor): boolean {
    const spot = this.findSpot(a, ['fridge'], 1.5);
    if (!spot) return false;
    this.claim(a, spot);
    this.setPlan(a, 'snack', [
      goSpot(spot, 'Pegando um lanche', 'coffee'),
      stay(range(a.rng, 3, 5), 'idle', 'Pegando um lanche', 'coffee'),
      act((x) => {
        x.energy = Math.max(0, x.energy - 0.45);
      }),
    ]);
    return true;
  }

  private planPrinter(a: Actor): boolean {
    const spot = this.findSpot(a, ['printer'], 2);
    if (!spot) return false;
    this.claim(a, spot);
    this.setPlan(a, 'printer', [
      goSpot(spot, 'Indo até a impressora', 'walking'),
      stay(range(a.rng, 4, 7), 'idle', 'Na impressora', 'working'),
      act((x) => {
        if (x.held === null) x.held = 'papers';
        x.returnToDesk = true;
      }),
      goPick((x) => x.desk, 'Indo para a mesa', 'walking'),
      act((x) => {
        if (x.held === 'papers') x.held = null;
      }),
    ]);
    return true;
  }

  private planBathroom(a: Actor): boolean {
    const toilet = this.findSpot(a, ['toilet'], 1);
    if (!toilet) return false;
    this.claim(a, toilet);
    this.setPlan(a, 'bathroom', [
      goSpot(toilet, 'Indo ao banheiro', 'bathroom'),
      act((x) => {
        x.held = null;
        x.bladder = 0;
      }),
      makeStep('hide', { dur: range(a.rng, 20, 35), label: 'No banheiro', activity: 'bathroom' }),
      goPick((x) => this.findSpot(x, ['sink'], 0.5), 'No banheiro', 'bathroom'),
      stay(4, 'idle', 'Lavando as mãos', 'bathroom'),
    ]);
    return true;
  }

  private planDesk(a: Actor, dur?: number): void {
    const desk = a.desk;
    if (!desk) {
      if (!a.human && a.status !== 'offline' && this.planRestAny(a)) return;
      this.setPlan(a, 'idle', [stay(range(a.rng, 4, 8), 'idle', 'Circulando', 'resting')]);
      return;
    }
    this.claim(a, desk);
    const d = dur ?? (a.mode === 'doing' ? range(a.rng, 6, 12) : range(a.rng, 4, 8));
    this.setPlan(a, 'desk', [goSpot(desk, 'Indo para a mesa', 'walking'), makeStep('stay', { dur: d, desk: true })]);
  }

  private planLeave(a: Actor): void {
    this.setPlan(a, 'leave', [
      goPoint(this.fp.entrance, null, 'Saindo do escritório', 'walking', 0),
      act((x) => {
        if (x.atSpot) this.release(x.atSpot, x);
        x.atSpot = null;
        x.seated = false;
        x.y = 0;
        x.held = null;
        x.visible = false;
        x.away = true;
      }),
      stay(Infinity, 'idle', 'Fora do escritório', 'away'),
    ]);
  }

  // ─── Mesa ──────────────────────────────────────────────────────────────────

  private deskLabel(a: Actor): string {
    const w = a.work;
    if (!a.human && w) {
      if (a.mode === 'doing') return `Trabalhando em: ${w.doing[0].title}`;
      if (a.mode === 'waiting') return `Aguardando aprovação: ${w.waiting[0].title}`;
      if (a.mode === 'error') return `Resolvendo um problema: ${w.error[0].title}`;
    }
    return a.held === 'mug' ? 'Tomando café' : 'Na mesa';
  }

  private deskActivity(a: Actor): ActivityKind {
    if (a.mode === 'waiting') return 'waiting';
    if (a.mode === 'none' && a.held === 'mug') return 'coffee';
    return 'working';
  }

  private deskTick(a: Actor): void {
    const t = this.t;
    if (a.mode === 'none' && a.status !== 'standby') {
      if (t >= a.nextTypeAt) {
        a.typeUntil = t + (a.human ? range(a.rng, 10, 25) : range(a.rng, 5, 12));
        a.nextTypeAt = a.typeUntil + (a.human ? range(a.rng, 4, 10) : range(a.rng, 12, 35));
      }
      a.typing = t < a.typeUntil;
    } else a.typing = false;

    if (a.human || t < a.nextWorkBubble || t < a.bubbleUntil) return;
    const w = a.work;
    if (a.mode === 'doing' && w) {
      this.speak(a, this.dialogue.working(w.doing[0].title, a.rng), 'think', THINK_MS);
      a.nextWorkBubble = t + range(a.rng, 40, 90);
    } else if (a.mode === 'waiting' && w) {
      this.speak(a, this.dialogue.waiting(w.waiting[0].title, a.rng), 'think', THINK_MS);
      a.nextWorkBubble = t + range(a.rng, 55, 68);
    } else {
      if (a.mode === 'none' && a.rng() < 0.2) {
        const line = this.dialogue.soloLine(a.persona, 'desk', a.rng);
        if (line) this.speak(a, line, 'think', 2800);
      }
      a.nextWorkBubble = t + range(a.rng, 50, 120);
    }
  }

  // ─── Conversa paralela ─────────────────────────────────────────────────────

  /** `b` está parado na mesa/descanso e pode ser chamado por `a` (conversa, jogo, treinamento, gravação). */
  private canChat(b: Actor, a: Actor, allowDoing = false): boolean {
    if (b === a || b.human || !this.present(b) || b.convo || b.meeting || b.trans) return false;
    if (b.errands.length > 0 || b.status === 'offline') return false;
    if (b.mode !== 'none' && !(allowDoing && b.mode === 'doing')) return false;
    if (b.planKind !== 'desk' && b.planKind !== 'rest') return false;
    const s = this.currentStep(b);
    return !!s && s.k === 'stay';
  }

  /** Parceiro preferido: mesmo setor, perto, com vontade de socializar (+ sorteio). */
  private bestPartner(a: Actor, ok: (b: Actor) => boolean): Actor | null {
    let partner: Actor | null = null;
    let bestScore = -Infinity;
    for (const b of this.actors) {
      if (!ok(b)) continue;
      const d = this.travelCost(a.level, a.x, a.z, b.level, b.x, b.z);
      if (!Number.isFinite(d)) continue;
      const score = (b.sectorId && b.sectorId === a.sectorId ? 1.5 : 0) - d * 0.08 + b.social + a.rng() * 0.6;
      if (score > bestScore) {
        bestScore = score;
        partner = b;
      }
    }
    return partner;
  }

  private tryChat(a: Actor): boolean {
    if (this.convos.length >= MAX_CONVOS || !this.present(a)) return false;
    const b = this.bestPartner(a, (x) => this.canChat(x, a));
    if (!b) return false;
    const place = this.findChatPlace(a, b);
    if (!place) return false;
    const lines = this.dialogue.smallTalk(a.persona, b.persona, this.rng);
    if (lines.length === 0) return false;

    this.interrupt(b);
    this.claim(a, place.sa);
    this.claim(b, place.sb);
    const c = this.openConvo(a, b, place.sa, place.sb, lines, place.seated);
    c.gather = this.gatherFor(CONVO_GATHER_TIMEOUT, [
      [a, place.sa],
      [b, place.sb],
    ]);
    this.setPlan(a, 'chat', this.chatSteps(c, place.sa, b));
    this.setPlan(b, 'chat', this.chatSteps(c, place.sb, a));
    return true;
  }

  private chatSteps(c: Convo, spot: Spot, other: Actor): Step[] {
    return [
      goSpot(spot, `Indo conversar com ${other.name}`, 'walking'),
      waitUntil(() => c.ended, 120, `Conversando com ${other.name}`, 'chatting'),
      act((x) => {
        x.social = Math.min(x.social, 0.05);
      }),
    ];
  }

  private findChatPlace(a: Actor, b: Actor): { sa: Spot; sb: Spot; seated: boolean } | null {
    const mx = (a.x + b.x) / 2;
    const mz = (a.z + b.z) / 2;
    let best: { sa: Spot; sb: Spot; seated: boolean } | null = null;
    let bestScore = Infinity;
    for (const [p, q] of this.talkPairs) {
      if (!this.canUse(p, a) || !this.canUse(q, b) || !this.canUse(p, b) || !this.canUse(q, a)) continue;
      const score = Math.hypot((p.x + q.x) / 2 - mx, (p.z + q.z) / 2 - mz) + this.pairExtra(a, b, p, q) + a.rng() * 4;
      if (score < bestScore) {
        bestScore = score;
        best = this.assignPair(a, p, q, false);
      }
    }
    for (const g of this.seatGroups) {
      let p: Spot | null = null;
      let q: Spot | null = null;
      let pd = Infinity;
      for (let i = 0; i < g.length; i++) {
        if (!this.canUse(g[i], a) || !this.canUse(g[i], b)) continue;
        for (let j = i + 1; j < g.length; j++) {
          if (!this.canUse(g[j], a) || !this.canUse(g[j], b)) continue;
          const d = Math.hypot(g[i].x - g[j].x, g[i].z - g[j].z);
          if (d < pd) {
            pd = d;
            p = g[i];
            q = g[j];
          }
        }
      }
      if (!p || !q) continue;
      const score = Math.hypot((p.x + q.x) / 2 - mx, (p.z + q.z) / 2 - mz) + 2 + this.pairExtra(a, b, p, q) + a.rng() * 4;
      if (score < bestScore) {
        bestScore = score;
        best = this.assignPair(a, p, q, true);
      }
    }
    return best;
  }

  /** Desvio pela escada para os dois chegarem ao par (0 quando todos estão no mesmo andar). */
  private pairExtra(a: Actor, b: Actor, p: Spot, q: Spot): number {
    const lp = this.spotLevel(p);
    const lq = this.spotLevel(q);
    if (lp === a.level && lq === a.level && lp === b.level) return 0;
    return Math.min(this.levelExtra(a, p.x, p.z, lp) + this.levelExtra(b, q.x, q.z, lq), this.levelExtra(a, q.x, q.z, lq) + this.levelExtra(b, p.x, p.z, lp));
  }

  private assignPair(a: Actor, p: Spot, q: Spot, seated: boolean): { sa: Spot; sb: Spot; seated: boolean } {
    const dp = this.travelTo(a, p);
    const dq = this.travelTo(a, q);
    return dp <= dq ? { sa: p, sb: q, seated } : { sa: q, sb: p, seated };
  }

  /** Dois sentados no mesmo conjunto (sofás) podem puxar conversa sem sair do lugar. */
  private maybeSeatTalk(a: Actor, spot: Spot): void {
    if (!spot.group || this.convos.length >= MAX_CONVOS || a.convo || a.human) return;
    let b: Actor | null = null;
    for (const o of this.actors) {
      if (o === a || o.human || o.convo || o.meeting || !o.visible || !o.seated || o.planKind !== 'rest') continue;
      if (o.atSpot && o.atSpot !== spot && o.atSpot.group === spot.group) {
        b = o;
        break;
      }
    }
    if (!b || !b.atSpot || a.rng() > 0.6) return;
    const lines = this.dialogue.smallTalk(a.persona, b.persona, this.rng);
    if (lines.length === 0) return;
    this.openConvo(a, b, spot, b.atSpot, lines, true);
  }

  private openConvo(a: Actor, b: Actor, spotA: Spot, spotB: Spot, lines: DialogueLine[], seated: boolean): Convo {
    const c: Convo = {
      a,
      b,
      spotA,
      spotB,
      lines,
      idx: 0,
      nextAt: 0,
      createdAt: this.t,
      gather: CONVO_GATHER_TIMEOUT,
      started: false,
      ended: false,
      seated,
      labelA: `Conversando com ${b.name}`,
      labelB: `Conversando com ${a.name}`,
    };
    a.convo = c;
    b.convo = c;
    this.convos.push(c);
    return c;
  }

  private updateConvos(): void {
    const t = this.t;
    for (let i = this.convos.length - 1; i >= 0; i--) {
      const c = this.convos[i];
      if (c.ended) {
        this.convos.splice(i, 1);
        continue;
      }
      if (!c.started) {
        if (this.arrived(c.a, c.spotA) && this.arrived(c.b, c.spotB)) {
          c.started = true;
          c.nextAt = t + 0.5;
          if (!c.seated) {
            c.a.overrideAnim = 'wave';
            c.a.overrideUntil = t + 1.0;
          }
          this.feed('chat', `${c.a.name} e ${c.b.name} batendo papo ${this.placePhrase(c.spotA, c.seated)}`, [c.a.id, c.b.id]);
        } else if (t - c.createdAt > c.gather) {
          this.endConvo(c);
          continue;
        } else continue;
      }
      if (!c.seated) {
        c.a.targetYaw = Math.atan2(c.b.x - c.a.x, c.b.z - c.a.z);
        c.b.targetYaw = Math.atan2(c.a.x - c.b.x, c.a.z - c.b.z);
      }
      if (t < c.nextAt) continue;
      if (c.idx < c.lines.length) {
        const line = c.lines[c.idx++];
        this.speak(line.speaker === 0 ? c.a : c.b, line.text, 'chat', CHAT_MS);
        c.nextAt = t + range(this.rng, 2.8, 3.6);
      } else {
        this.endConvo(c);
      }
    }
  }

  private endConvo(c: Convo): void {
    if (c.ended) return;
    c.ended = true;
    for (const p of [c.a, c.b]) {
      if (p.convo !== c) continue;
      p.convo = null;
      if (c.started) p.social = Math.min(p.social, 0.1);
    }
    const i = this.convos.indexOf(c);
    if (i >= 0) this.convos.splice(i, 1);
  }

  private placePhrase(s: Spot, seated: boolean): string {
    const kind = this.roomKind.get(s.roomId);
    if (kind === 'terrace') return 'na varanda';
    if (kind === 'rooftop') return s.roomId === HELIPAD_ROOM ? 'no heliponto' : 'na laje';
    if (kind === 'lounge') return seated ? 'no lounge' : 'no café';
    if (kind === 'reception') return 'na recepção';
    if (kind === 'gameRoom') return 'na sala de jogos';
    if (seated) return 'no sofá';
    return 'no corredor';
  }

  // ─── Sala de jogos, estúdio (partidas e gravações) ─────────────────────────

  /** Par livre mais perto de `a` (o lado mais perto fica com `a`). */
  private freePair(pairs: ReadonlyArray<[Spot, Spot]>, a: Actor, b: Actor): [Spot, Spot] | null {
    let best: [Spot, Spot] | null = null;
    let bd = Infinity;
    for (const [p, q] of pairs) {
      if (!this.canUse(p, a) || !this.canUse(q, b) || !this.canUse(p, b) || !this.canUse(q, a)) continue;
      const d = Math.hypot((p.x + q.x) / 2 - a.x, (p.z + q.z) / 2 - a.z) + this.pairExtra(a, b, p, q);
      if (d < bd) {
        bd = d;
        const r = this.assignPair(a, p, q, false);
        best = [r.sa, r.sb];
      }
    }
    return best;
  }

  private nearestFree(a: Actor, spots: readonly Spot[], skip?: ReadonlySet<Spot>): Spot | null {
    let best: Spot | null = null;
    let bd = Infinity;
    for (const s of spots) {
      if (!this.canUse(s, a) || (skip && skip.has(s))) continue;
      const d = this.travelTo(a, s);
      if (d < bd) {
        bd = d;
        best = s;
      }
    }
    return best;
  }

  /** Quem entra já deve estar livre (parceiros interrompidos antes). */
  private openMatch(kind: MatchKind, members: ReadonlyArray<[Actor, Spot]>, dur: number, group: readonly Spot[]): Match {
    const g: Match = {
      kind,
      people: [],
      seats: new Map(),
      group,
      createdAt: this.t,
      gather: this.gatherFor(MATCH_GATHER_TIMEOUT, members),
      started: false,
      ended: false,
      dur,
      endAt: Infinity,
      turn: 0,
      turnAt: 0,
      idx: 0,
      nextAt: 0,
      lines: [],
      talkers: null,
    };
    for (const [p, s] of members) this.joinMatch(g, p, s);
    this.matches.push(g);
    return g;
  }

  private joinMatch(g: Match, p: Actor, s: Spot): void {
    this.claim(p, s);
    p.match = g;
    g.people.push(p);
    g.seats.set(p.id, s);
  }

  private matchSteps(g: Match, spot: Spot, goLabel: string, label: string, activity: ActivityKind, held: HeldItem): Step[] {
    return [
      goSpot(spot, goLabel, 'walking'),
      act((x) => {
        if (held && x.match === g) x.held = held;
      }),
      waitUntil((x) => x.match !== g, g.gather + g.dur + 30, label, activity),
      act((x) => {
        if (x.match === g) this.leaveMatch(x);
        if (x.held === 'cue' || x.held === 'controller') x.held = null;
        if (!g.started) return;
        if (g.kind === 'pool') {
          x.social = Math.min(x.social, 0.05);
          x.comfort = Math.min(x.comfort, 0.2);
        } else if (g.kind === 'game') {
          x.comfort = Math.min(x.comfort, 0.05);
          x.social = Math.min(x.social, 0.35);
        }
      }),
    ];
  }

  private leaveMatch(a: Actor): void {
    const g = a.match;
    a.match = null;
    if (!g) return;
    const i = g.people.indexOf(a);
    if (i >= 0) g.people.splice(i, 1);
    g.seats.delete(a.id);
    const needsTwo = g.kind === 'pool' || g.kind === 'podcast' || g.kind === 'hangout';
    if (g.people.length === 0 || (needsTwo && g.people.length < 2)) this.endMatch(g);
    else if (g.turn >= g.people.length) g.turn = 0;
  }

  private endMatch(g: Match): void {
    if (g.ended) return;
    g.ended = true;
    for (const p of g.people) if (p.match === g) p.match = null;
    const i = this.matches.indexOf(g);
    if (i >= 0) this.matches.splice(i, 1);
  }

  private tryPool(a: Actor): boolean {
    if (this.poolPairs.length === 0) return false;
    const b = this.bestPartner(a, (x) => this.canChat(x, a));
    if (!b) return false;
    const pair = this.freePair(this.poolPairs, a, b);
    if (!pair) return false;
    this.interrupt(b);
    const g = this.openMatch(
      'pool',
      [
        [a, pair[0]],
        [b, pair[1]],
      ],
      range(a.rng, 60, 120),
      EMPTY_SPOTS,
    );
    this.setPlan(a, 'pool', this.matchSteps(g, pair[0], 'Indo jogar sinuca', `Jogando sinuca com ${b.name}`, 'resting', 'cue'));
    this.setPlan(b, 'pool', this.matchSteps(g, pair[1], 'Indo jogar sinuca', `Jogando sinuca com ${a.name}`, 'resting', 'cue'));
    return true;
  }

  /** Videogame: entra numa partida em andamento com lugar livre ou abre outra (com 0–2 colegas se `social`). */
  private tryGame(a: Actor, social: boolean): boolean {
    if (this.gameGroups.length === 0) return false;
    for (const g of this.matches) {
      if (g.kind !== 'game' || (g.started && g.endAt - this.t < GAME_JOIN_MIN_LEFT)) continue;
      const seat = this.nearestFree(a, g.group);
      if (!seat) continue;
      this.joinMatch(g, a, seat);
      this.setPlan(a, 'game', this.gameSteps(g, seat));
      return true;
    }
    for (const grp of this.gameGroups) {
      if (this.matches.some((g) => g.group === grp)) continue;
      const first = this.nearestFree(a, grp);
      if (!first) continue;
      const members: Array<[Actor, Spot]> = [[a, first]];
      const taken = new Set<Spot>([first]);
      const extra = social ? (a.rng() < 0.5 ? 2 : 1) : 0;
      for (let k = 0; k < extra; k++) {
        const b = this.bestPartner(a, (x) => this.canChat(x, a) && !members.some((mm) => mm[0] === x));
        const seat = b ? this.nearestFree(b, grp, taken) : null;
        if (!b || !seat) break;
        members.push([b, seat]);
        taken.add(seat);
      }
      for (let k = 1; k < members.length; k++) this.interrupt(members[k][0]);
      const g = this.openMatch('game', members, range(a.rng, 40, 90), grp);
      for (const [p, s] of members) this.setPlan(p, 'game', this.gameSteps(g, s));
      return true;
    }
    return false;
  }

  private gameSteps(g: Match, seat: Spot): Step[] {
    return this.matchSteps(g, seat, 'Indo jogar videogame', 'Jogando videogame', 'resting', 'controller');
  }

  /** Fliperama: em pé, mãos nos controles do gabinete (sem segurar nada). */
  private planArcade(a: Actor): boolean {
    const spot = this.findSpot(a, ['arcade'], 2);
    if (!spot) return false;
    this.claim(a, spot);
    this.setPlan(a, 'arcade', [
      goSpot(spot, 'Indo ao fliperama', 'walking'),
      act((x) => {
        if (x.rng() < 0.5 && this.t >= x.bubbleUntil) this.speak(x, this.dialogue.gameLine(x.rng), 'think', THINK_MS);
      }),
      stay(range(a.rng, 30, 60), 'game', 'No fliperama', 'resting'),
      act((x) => {
        x.comfort = Math.min(x.comfort, 0.1);
      }),
    ]);
    return true;
  }

  /** Estúdio: podcast a dois (outro colega de conteúdo livre) ou gravação solo na frente do painel. */
  private planStudio(a: Actor): boolean {
    if (this.podcastPairs.length > 0 && a.rng() < 0.5) {
      const b = this.bestPartner(a, (x) => x.studio && this.canChat(x, a, true));
      const pair = b ? this.freePair(this.podcastPairs, a, b) : null;
      if (b && pair) {
        this.interrupt(b);
        const g = this.openMatch(
          'podcast',
          [
            [a, pair[0]],
            [b, pair[1]],
          ],
          range(a.rng, 40, 80),
          EMPTY_SPOTS,
        );
        this.setPlan(a, 'studio', this.matchSteps(g, pair[0], 'Indo para o estúdio', `Gravando podcast com ${b.name}`, 'working', null));
        this.setPlan(b, 'studio', this.matchSteps(g, pair[1], 'Indo para o estúdio', `Gravando podcast com ${a.name}`, 'working', null));
        return true;
      }
    }
    const stage = this.findSpot(a, ['studioStage'], 1);
    if (!stage) return false;
    const g = this.openMatch('record', [[a, stage]], range(a.rng, 40, 80), EMPTY_SPOTS);
    this.setPlan(a, 'studio', this.matchSteps(g, stage, 'Indo para o estúdio', 'Gravando no estúdio', 'working', null));
    return true;
  }

  // ─── Laje (conversa em grupo) ──────────────────────────────────────────────

  /** Rodas da laje: pelo `group` do layout; spots sem grupo se juntam por vizinhança (≤ 2.2 m). */
  private buildHangoutGroups(): void {
    const groups = new Map<string, Spot[]>();
    const loose: Spot[][] = [];
    for (const k of ROOFTOP_KINDS) {
      for (const s of this.spotsByKind.get(k) ?? EMPTY_SPOTS) {
        if (s.group) {
          const g = groups.get(s.group);
          if (g) g.push(s);
          else groups.set(s.group, [s]);
          continue;
        }
        const near = loose.find((g) => g[0].kind === s.kind && g.some((o) => Math.hypot(o.x - s.x, o.z - s.z) <= 2.2));
        if (near) near.push(s);
        else loose.push([s]);
      }
    }
    for (const g of [...groups.values(), ...loose]) if (g.length >= 2) this.hangoutGroups.push(g);
  }

  /**
   * Conversa em grupo na laje: entra numa roda em andamento com lugar livre ou abre outra
   * num conjunto de assentos/balcão com 1–3 colegas livres (2–4 no total).
   */
  private tryHangout(a: Actor): boolean {
    if (this.hangoutGroups.length === 0 || !this.present(a)) return false;
    for (const g of this.matches) {
      if (g.kind !== 'hangout' || g.people.length >= HANGOUT_MAX || (g.started && g.endAt - this.t < HANGOUT_JOIN_MIN_LEFT)) continue;
      const seat = this.nearestFree(a, g.group);
      if (!seat) continue;
      this.joinMatch(g, a, seat);
      this.setPlan(a, 'hangout', this.hangoutSteps(g, a, seat));
      return true;
    }
    let grp: Spot[] | null = null;
    let free: Spot[] = [];
    let best = Infinity;
    for (const cand of this.hangoutGroups) {
      if (this.matches.some((g) => g.group === cand)) continue;
      const f = cand.filter((s) => this.canUse(s, a));
      if (f.length < 2) continue;
      const score = this.travelTo(a, f[0]) + a.rng() * 6;
      if (score < best) {
        best = score;
        grp = cand;
        free = f;
      }
    }
    if (!grp) return false;
    const want = Math.min(HANGOUT_MAX, free.length, 2 + Math.floor(a.rng() * 3));
    const first = this.nearestFree(a, free);
    if (!first) return false;
    const members: Array<[Actor, Spot]> = [[a, first]];
    const taken = new Set<Spot>([first]);
    while (members.length < want) {
      const b = this.bestPartner(a, (x) => this.canChat(x, a) && !members.some((m) => m[0] === x));
      const seat = b ? this.nearestFree(b, free, taken) : null;
      if (!b || !seat) break;
      members.push([b, seat]);
      taken.add(seat);
    }
    if (members.length < 2) return false;
    for (let k = 1; k < members.length; k++) this.interrupt(members[k][0]);
    const g = this.openMatch('hangout', members, range(a.rng, 70, 140), grp);
    for (const [p, s] of members) this.setPlan(p, 'hangout', this.hangoutSteps(g, p, s));
    return true;
  }

  /** Rótulo com quem já está na roda quando a pessoa entra (como nas outras partidas). */
  private hangoutSteps(g: Match, p: Actor, seat: Spot): Step[] {
    const lv = this.spotLevel(seat);
    const bar = seat.kind === 'rooftopBar';
    const others = g.people.filter((o) => o !== p).map((o) => o.name);
    const label = others.length > 0 ? `Na laje com ${listPhrase(others, 2)}` : 'Na laje';
    return [
      goSpot(seat, lv !== p.level ? this.levelGoLabel(p.level, lv) : 'Indo conversar', 'walking'),
      act((x) => {
        if (bar && x.match === g && x.held === null) {
          // Balcão do bar: bebida na mão, gole de vez em quando.
          x.held = 'mug';
          x.mugUntil = this.t + g.dur + 40;
          x.nextSip = this.t + range(x.rng, 2, 5);
        }
      }),
      waitUntil((x) => x.match !== g, g.gather + g.dur + 30, label, 'chatting'),
      act((x) => {
        if (x.match === g) this.leaveMatch(x);
        if (!g.started) return;
        x.social = Math.min(x.social, 0.05);
        x.comfort = Math.min(x.comfort, 0.3);
      }),
    ];
  }

  /** Uma dupla do grupo conversa um assunto inteiro; acabou, troca a dupla (os outros ouvem). */
  private hangoutLine(g: Match): void {
    const t = this.t;
    const here = g.people.filter((p) => this.arrived(p, g.seats.get(p.id)));
    const pair = g.talkers;
    const valid = pair && here.includes(pair[0]) && here.includes(pair[1]);
    if (!valid || g.idx >= g.lines.length) {
      if (here.length < 2) {
        g.nextAt = t + 1;
        return;
      }
      const i = g.turn % here.length;
      const j = (i + 1 + Math.floor(this.rng() * (here.length - 1))) % here.length;
      g.turn++;
      g.talkers = [here[i], here[j]];
      g.lines = this.dialogue.rooftopTalk(here[i].persona, here[j].persona, this.rng);
      g.idx = 0;
      if (pair) {
        // Pausa curta entre um assunto e outro (o primeiro já começa).
        g.nextAt = t + range(this.rng, 2, 4);
        return;
      }
    }
    const talkers = g.talkers as [Actor, Actor];
    const line = g.lines[g.idx++];
    if (line) this.speak(talkers[line.speaker], line.text, 'chat', CHAT_MS);
    g.nextAt = t + range(this.rng, 2.8, 3.6);
  }

  private updateMatches(): void {
    const t = this.t;
    for (let i = this.matches.length - 1; i >= 0; i--) {
      const g = this.matches[i];
      if (!g.started) {
        // Videogame começa com o primeiro que sentar e a laje com os dois primeiros; os outros entram depois.
        let arrivedN = 0;
        for (const p of g.people) if (this.arrived(p, g.seats.get(p.id))) arrivedN++;
        const ready = g.kind === 'game' ? arrivedN > 0 : g.kind === 'hangout' ? arrivedN >= 2 : arrivedN === g.people.length;
        if (!ready) {
          if (t - g.createdAt > g.gather) this.endMatch(g);
          continue;
        }
        g.started = true;
        g.endAt = t + g.dur;
        g.turnAt = t + range(this.rng, 3.5, 4.5);
        g.nextAt = t + range(this.rng, 1, 2.5);
        this.feedMatch(g);
      }
      if (t >= g.endAt) {
        this.endMatch(g);
        continue;
      }
      if (g.kind === 'pool') {
        if (t < g.turnAt) continue;
        const shooter = g.people[g.turn];
        g.turn = (g.turn + 1) % g.people.length;
        g.turnAt = t + range(this.rng, 3.5, 4.5);
        if (shooter && this.rng() < 0.5 && t >= shooter.bubbleUntil) this.speak(shooter, this.dialogue.poolLine(shooter.rng), 'chat', CHAT_MS);
        continue;
      }
      if (t >= g.nextAt) this.matchLine(g);
    }
  }

  private matchLine(g: Match): void {
    const t = this.t;
    const n = g.people.length;
    if (g.kind === 'hangout') {
      this.hangoutLine(g);
      return;
    }
    if (g.kind === 'podcast') {
      const p = g.people[g.idx++ % n];
      this.speak(p, this.dialogue.studioLine(p.rng), 'chat', CHAT_MS);
      g.nextAt = t + range(this.rng, 3, 3.8);
      return;
    }
    if (g.kind === 'record') {
      const p = g.people[0];
      this.speak(p, this.dialogue.studioLine(p.rng), 'work', WORK_MS);
      g.nextAt = t + range(this.rng, 5, 7);
      return;
    }
    g.nextAt = t + range(this.rng, 7, 12);
    const p = g.people[Math.min(n - 1, Math.floor(this.rng() * n))];
    if (!this.arrived(p, g.seats.get(p.id)) || t < p.bubbleUntil) return;
    if (n > 1) this.speak(p, this.dialogue.gameLine(p.rng), 'chat', CHAT_MS);
    else if (this.rng() < 0.5) this.speak(p, this.dialogue.gameLine(p.rng), 'think', THINK_MS);
  }

  private feedMatch(g: Match): void {
    const names = g.people.map((p) => p.name);
    const ids = g.people.map((p) => p.id);
    if (g.kind === 'pool') this.feed('break', `${listPhrase(names, 2)} jogando sinuca`, ids);
    else if (g.kind === 'game') this.feed('break', `${listPhrase(names, 3)} no videogame`, ids);
    else if (g.kind === 'podcast') this.feed('meeting', `${listPhrase(names, 2)} gravando podcast no estúdio`, ids);
    else if (g.kind === 'hangout') this.feed('chat', `${listPhrase(names, 3)} conversando na laje`, ids);
    else this.feed('started', `${names[0]} gravando no estúdio`, ids);
  }

  // ─── Sala de servidores (rotina e incidentes) ──────────────────────────────

  /**
   * Rotina da infra: em pé num rack (pensando) ou no posto (digitando). O posto fica livre durante incidente.
   * `check` = visita única por manutenção programada nova (fala sempre, rótulo da manutenção).
   */
  private planServer(a: Actor, check = false): boolean {
    const free = this.incidents.length === 0;
    const seatFirst = free && a.rng() < 0.4;
    const spot = seatFirst
      ? this.findSpot(a, ['nocSeat'], 1) ?? this.findSpot(a, ['rack'], 2)
      : this.findSpot(a, ['rack'], 2) ?? (free ? this.findSpot(a, ['nocSeat'], 1) : null);
    if (!spot) return false;
    this.claim(a, spot);
    const seated = spot.pose === 'sit';
    this.setPlan(a, 'server', [
      goSpot(spot, 'Indo para a sala de servidores', 'walking'),
      act((x) => {
        if ((check || x.rng() < 0.6) && this.t >= x.bubbleUntil) this.speak(x, this.serverRoomLine(x), 'think', THINK_MS);
      }),
      seated
        ? stay(range(a.rng, 30, 60), 'sitType', check ? `Acompanhando manutenção: ${this.maintenanceLabel}` : 'Acompanhando os painéis', 'working')
        : stay(range(a.rng, 20, 40), 'think', check ? `Acompanhando manutenção: ${this.maintenanceLabel}` : 'Verificando os servidores', 'working'),
    ]);
    return true;
  }

  /** Incidente > manutenção programada > rotina. */
  private serverRoomLine(a: Actor): string {
    if (this.incidents.length > 0) return this.dialogue.serverLine(this.incidents[0], a.rng);
    if (this.maintenance.length > 0) return this.dialogue.maintenanceLine(this.maintenance[0], a.rng);
    return this.dialogue.serverLine(null, a.rng);
  }

  /** Posto do monitoramento (rack se o posto estiver tomado); replaneja no mesmo lugar quando o tempo acaba. */
  private planMonitor(a: Actor): boolean {
    const spot = this.findSpot(a, ['nocSeat'], 0) ?? this.findSpot(a, ['rack'], 0);
    if (!spot) return false;
    this.claim(a, spot);
    const seated = spot.pose === 'sit';
    this.setPlan(a, 'monitor', [
      goSpot(spot, 'Indo para a sala de servidores', 'walking'),
      stay(range(a.rng, 60, 120), seated ? 'sitType' : 'think', `Monitorando: ${this.incidentLabel}`, 'working'),
    ]);
    return true;
  }

  private updateIncidents(): void {
    if (this.incidents.length === 0) {
      if (this.maintenanceCheck && this.t >= this.nextIncidentCheck) this.checkMaintenance();
      return;
    }
    // Com incidente alguém fica no posto: a manutenção programada já está coberta.
    this.maintenanceCheck = false;
    const t = this.t;
    const mon = this.monitor;
    if (mon && mon.planKind === 'monitor' && t >= this.nextServerLineAt && t >= mon.bubbleUntil) {
      const s = this.currentStep(mon);
      if (s && s.k === 'stay') {
        this.speak(mon, this.dialogue.serverLine(this.incidents[0], mon.rng), 'think', THINK_MS);
        this.nextServerLineAt = t + range(mon.rng, 25, 45);
      }
    }
    if (t < this.nextIncidentCheck) return;
    this.nextIncidentCheck = t + INCIDENT_CHECK;
    if (mon && this.inOffice(mon)) return;
    this.monitor = null;
    const best = this.bestInfra();
    // Em reunião real (kickoff/geral) espera acabar; treinamento cede.
    if (!best || (best.meeting && !best.meeting.training)) return;
    this.monitor = best;
    this.nextServerLineAt = t + range(best.rng, 6, 12);
    this.feed('error', `${best.name} monitorando: ${this.incidentLabel}`, [best.id]);
    if (this.canDrop(best)) {
      this.interrupt(best);
      this.decide(best);
    }
  }

  /** Manutenção programada nova: o mais "infra" passa uma vez na sala de servidores, sem alarme nem posto fixo. */
  private checkMaintenance(): void {
    this.nextIncidentCheck = this.t + INCIDENT_CHECK;
    const best = this.hasServers ? this.bestInfra() : null;
    if (!best) {
      this.maintenanceCheck = false;
      return;
    }
    // Planejada, nada urgente: não tira ninguém de reunião, treinamento ou partida; tenta de novo depois.
    if (best.meeting || best.match || !this.canDrop(best)) return;
    this.maintenanceCheck = false;
    this.interrupt(best);
    if (this.planServer(best, true)) this.feed('started', `${best.name} acompanhando manutenção programada: ${this.maintenanceLabel}`, [best.id]);
    else this.decide(best);
  }

  private bestInfra(): Actor | null {
    let best: Actor | null = null;
    let score = 0;
    for (const a of this.actors) {
      if (a.human || a.controlled || !this.inOffice(a) || a.infra <= score) continue;
      best = a;
      score = a.infra;
    }
    return best;
  }

  /** Dá para largar o que está fazendo e ir monitorar agora? Recado, banheiro e saída terminam antes. */
  private canDrop(a: Actor): boolean {
    if (a.meeting) return a.meeting.training;
    const k = a.planKind;
    return k !== 'errand' && k !== 'bathroom' && k !== 'leave' && k !== 'away' && k !== 'player' && k !== 'meeting';
  }

  // ─── Treinamento no auditório ──────────────────────────────────────────────

  private updateTraining(): void {
    const t = this.t;
    if (this.nextTrainingAt < 0) {
      this.nextTrainingAt = t + range(this.rng, 300, 600);
      return;
    }
    if (t < this.nextTrainingAt) return;
    this.nextTrainingAt = this.startTraining() ? Infinity : t + 30;
  }

  /** Supervisor livre apresenta no palco; 3–8 ociosos sentam na plateia. */
  private startTraining(): boolean {
    const sup = this.supervisor;
    if (!sup || this.meeting || sup === this.monitor || sup.controlled) return false;
    if (!this.present(sup) || sup.errands.length > 0 || sup.holdDeskUntil > this.t || !this.isFree(sup)) return false;
    const cands = this.actors.filter((b) => this.canChat(b, sup));
    if (cands.length < TRAINING_MIN_AUDIENCE) return false;
    const stage = this.findSpot(sup, ['stage'], 0);
    if (!stage) return false;
    let seats = (this.spotsByKind.get('audience') ?? EMPTY_SPOTS).filter((s) => !s.agentId && !this.occ.has(s.id));
    if (seats.some((s) => s.roomId === stage.roomId)) seats = seats.filter((s) => s.roomId === stage.roomId);
    seats.sort((p, q) => Math.hypot(p.x - stage.x, p.z - stage.z) - Math.hypot(q.x - stage.x, q.z - stage.z));
    const want = TRAINING_MIN_AUDIENCE + Math.floor(this.rng() * (TRAINING_MAX_AUDIENCE - TRAINING_MIN_AUDIENCE + 1));
    const n = Math.min(want, cands.length, seats.length);
    if (n < TRAINING_MIN_AUDIENCE) return false;
    for (let i = cands.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      const tmp = cands[i];
      cands[i] = cands[j];
      cands[j] = tmp;
    }
    const m: Meeting = {
      title: 'Treinamento',
      allHands: false,
      training: true,
      host: sup,
      people: [],
      seats: new Map(),
      createdAt: this.t,
      gather: TRAINING_GATHER_TIMEOUT,
      started: false,
      ended: false,
      endAt: Infinity,
      nextAt: 0,
      idx: 0,
    };
    this.meeting = m;
    this.joinTraining(sup, m, stage, true);
    for (let i = 0; i < n; i++) this.joinTraining(cands[i], m, seats[i], false);
    this.feed('meeting', 'Treinamento no auditório', m.people.map((p) => p.id));
    return true;
  }

  private joinTraining(p: Actor, m: Meeting, seat: Spot, host: boolean): void {
    this.interrupt(p);
    this.claim(p, seat);
    this.extendGather(m, TRAINING_GATHER_TIMEOUT, p, seat);
    p.meeting = m;
    m.people.push(p);
    m.seats.set(p.id, seat);
    this.setPlan(p, 'meeting', [
      goSpot(seat, host ? 'Indo para o auditório' : 'Indo para o treinamento', 'meeting'),
      this.waitMeeting(m, TRAINING_TIME, host ? 'Conduzindo o treinamento' : 'No treinamento'),
      act((x) => {
        x.returnToDesk = true;
      }),
    ]);
  }

  // ─── Reunião (kickoff) ─────────────────────────────────────────────────────

  /**
   * Kickoff de demanda real. Conduzido pelo supervisor, acontece na mesa de reunião privativa da
   * suíte dele quando todos os presentes cabem nos lugares dela (ele na cabeceira); senão, e para
   * os outros, na sala de reunião geral (quem conduz apresenta ao lado do telão).
   */
  private onKickoff(leadId: string, memberIds: string[], title: string): void {
    const ids = [leadId, ...memberIds.filter((m) => m !== leadId)];
    const prev = this.meeting;
    // Kickoff vem de demanda real: o treinamento sintético cede a vez, mas só se o kickoff de fato acontecer.
    const people: Actor[] = [];
    if (!prev || prev.training) {
      const seen = new Set<string>();
      for (const id of ids) {
        if (seen.has(id)) continue;
        seen.add(id);
        const p = this.byId.get(id);
        if (p && !p.human && this.present(p) && (!p.meeting || p.meeting.training)) people.push(p);
      }
    }
    const lead = people.length > 0 && people[0].id === leadId ? people[0] : null;
    const suite = people.length >= 2 && lead ? this.suiteSeats(lead, people) : null;
    this.feed('meeting', suite && lead ? `Reunião na sala de ${lead.name}: ${title}` : `Reunião: ${title}`, ids);
    const assigned = suite ?? (people.length >= 2 ? this.meetingRoomSeats(lead, people) : []);
    if (assigned.length < 2) return;
    if (prev) this.endMeeting(prev);

    const m: Meeting = {
      title,
      allHands: false,
      training: false,
      host: lead && assigned.some(([p]) => p === lead) ? lead : null,
      people: [],
      seats: new Map(),
      createdAt: this.t,
      gather: this.gatherFor(MEETING_GATHER_TIMEOUT, assigned),
      started: false,
      ended: false,
      endAt: Infinity,
      nextAt: 0,
      idx: 0,
    };
    this.meeting = m;
    for (const [p, seat] of assigned) {
      this.interrupt(p);
      p.errands.length = Math.min(p.errands.length, MAX_ERRANDS);
      this.claim(p, seat);
      p.meeting = m;
      m.people.push(p);
      m.seats.set(p.id, seat);
      this.setPlan(p, 'meeting', [
        goSpot(seat, 'Indo para a reunião', 'meeting'),
        this.waitMeeting(m, MEETING_TIME, `Em reunião: ${title}`),
        act((x) => {
          x.returnToDesk = true;
        }),
      ]);
    }
  }

  /**
   * Mesa de reunião privativa da suíte de quem conduz (a cabeceira com o id dele, numa sala 'coo'):
   * ele na cabeceira e os demais nos lugares livres mais perto dela. null = não tem suíte ou alguém
   * não cabe (a reunião vai para a sala geral).
   */
  private suiteSeats(lead: Actor, people: readonly Actor[]): Array<[Actor, Spot]> | null {
    const visitors = this.spotsByKind.get('visitor') ?? EMPTY_SPOTS;
    const head = visitors.find((s) => s.agentId === lead.id && s.group !== undefined && this.roomKind.get(s.roomId) === 'coo');
    if (!head || !this.canUse(head, lead)) return null;
    const others = people.filter((p) => p !== lead);
    const table = visitors.filter((s) => s !== head && s.group === head.group && !s.agentId);
    // Visita de fora sentada à mesa (esperando o dono da sala): reunião privativa não acontece ali.
    const inMeeting = new Set(people);
    if (table.some((s) => { const who = this.occ.get(s.id); return who !== undefined && !inMeeting.has(who); })) return null;
    const seats = table
      .filter((s) => !this.occ.has(s.id))
      .sort((p, q) => Math.hypot(p.x - head.x, p.z - head.z) - Math.hypot(q.x - head.x, q.z - head.z));
    if (seats.length < others.length) return null;
    return [[lead, head], ...others.map((p, i): [Actor, Spot] => [p, seats[i]])];
  }

  /** Sala de reunião geral: quem conduz no lugar de apresentar, os demais nas cadeiras mais perto da cabeceira. */
  private meetingRoomSeats(lead: Actor | null, people: readonly Actor[]): Array<[Actor, Spot]> {
    const roomId = this.meetingRoomId;
    if (!roomId) return [];
    const inRoom = (s: Spot) => s.roomId === roomId;
    const hostSpots = (this.spotsByKind.get('meetingHost') ?? EMPTY_SPOTS).filter((s) => inRoom(s) && !this.occ.has(s.id));
    const hostSpot = lead ? hostSpots[0] ?? null : null;
    let chairs = (this.spotsByKind.get('meeting') ?? EMPTY_SPOTS).filter((s) => inRoom(s) && !s.agentId && !this.occ.has(s.id));
    if (chairs.length === 0) chairs = (this.spotsByKind.get('meeting') ?? EMPTY_SPOTS).filter((s) => !s.agentId && !this.occ.has(s.id));
    // Reunião pequena ocupa os lugares mais perto da cabeceira (a do CEO); sem cabeceira, os do anfitrião.
    const ref = this.meetingHead() ?? hostSpot;
    if (ref) {
      const hx = ref.x;
      const hz = ref.z;
      chairs = chairs.slice().sort((p, q) => Math.hypot(p.x - hx, p.z - hz) - Math.hypot(q.x - hx, q.z - hz));
    }
    const assigned: Array<[Actor, Spot]> = [];
    let ci = 0;
    for (const p of people) {
      const seat = p === lead && hostSpot ? hostSpot : chairs[ci++];
      if (!seat) break;
      assigned.push([p, seat]);
    }
    return assigned;
  }

  /**
   * Põe alguém na reunião geral, sempre sentado enquanto houver cadeira: a reservada (cabeceira do
   * CEO) primeiro; anfitrião sem cadeira própria fica na cabeceira livre; os demais nas cadeiras
   * livres mais perto da cabeceira. Acabando as cadeiras, o anfitrião apresenta em pé ao lado do
   * telão e o resto fica em pé ao redor da mesa.
   */
  private joinAllHands(p: Actor, m: Meeting, asHost: boolean): void {
    const roomId = this.meetingRoomId;
    if (!roomId) return;
    const free = (s: Spot) => s.roomId === roomId && this.canUse(s, p);
    let seat: Spot | null = null;
    seat = (this.spotsByKind.get('meeting') ?? EMPTY_SPOTS).find((s) => s.agentId === p.id && free(s)) ?? null;
    const head = this.meetingHead();
    if (!seat && asHost && head && free(head)) seat = head;
    if (!seat) seat = this.findSpotNear(p, 'meeting', head ?? this.meetingCenter(), free);
    if (!seat && asHost) seat = (this.spotsByKind.get('meetingHost') ?? EMPTY_SPOTS).find(free) ?? null;
    if (!seat) seat = this.standingSpot(p);
    if (!seat) return;
    this.interrupt(p);
    p.errands.length = Math.min(p.errands.length, MAX_ERRANDS);
    this.claim(p, seat);
    if (!m.started) this.extendGather(m, ALL_HANDS_GATHER_TIMEOUT, p, seat);
    p.meeting = m;
    if (asHost) m.host = p;
    m.people.push(p);
    m.seats.set(p.id, seat);
    this.setPlan(p, 'meeting', [
      goSpot(seat, 'Indo para a reunião geral', 'meeting'),
      this.waitMeeting(m, ALL_HANDS_MAX, 'Na reunião geral'),
      act((x) => {
        x.returnToDesk = true;
      }),
    ]);
  }

  /**
   * Fica na reunião até ela acabar. Salvaguarda: prazo contado da criação com o tempo de
   * reunir atual (cresce com quem vem de outro andar), sempre depois do fim normal.
   */
  private waitMeeting(m: Meeting, length: number, label: string): Step {
    return waitUntil(() => m.ended || this.t - m.createdAt > m.gather + length + 60, Infinity, label, 'meeting');
  }

  /** Quem entra vindo de outro andar ganha tempo para chegar antes de a reunião começar sem ele. */
  private extendGather(m: Meeting, base: number, p: Actor, seat: Spot): void {
    if (this.spotLevel(seat) === p.level) return;
    m.gather = Math.max(m.gather, this.t - m.createdAt + this.gatherFor(base, [[p, seat]]));
  }

  private meetingCenterCache: Vec2 | null = null;
  private meetingHeadCache: Spot | null | undefined = undefined;

  /** Lugar da cabeceira da mesa de reunião (o do CEO): "perto da cabeceira" mede a partir dele. */
  private meetingHead(): Spot | null {
    if (this.meetingHeadCache === undefined) {
      const inRoom = (this.spotsByKind.get('meeting') ?? EMPTY_SPOTS).filter((s) => s.roomId === this.meetingRoomId);
      this.meetingHeadCache = inRoom.find((s) => s.group === MEETING_HEAD_GROUP) ?? inRoom.find((s) => s.agentId !== undefined && this.isCeo(s.agentId)) ?? null;
    }
    return this.meetingHeadCache;
  }

  private meetingCenter(): { x: number; z: number } {
    if (!this.meetingCenterCache) {
      const r = this.fp.rooms.find((x) => x.id === this.meetingRoomId);
      this.meetingCenterCache = r ? [r.rect.x + r.rect.w / 2, r.rect.z + r.rect.d / 2] : [0, 0];
    }
    return { x: this.meetingCenterCache[0], z: this.meetingCenterCache[1] };
  }

  private standSpots: Spot[] | null = null;

  /** Lugares em pé na sala de reunião (gerados uma vez): grade andável longe das cadeiras. */
  private standingSpot(p: Actor): Spot | null {
    if (!this.standSpots) {
      const out: Spot[] = [];
      const r = this.fp.rooms.find((x) => x.id === this.meetingRoomId);
      if (r) {
        const c = this.meetingCenter();
        const nav = this.navAt(r.level ?? 0);
        const taken: Vec2[] = (this.spotsByKind.get('meeting') ?? EMPTY_SPOTS)
          .concat(this.spotsByKind.get('meetingHost') ?? EMPTY_SPOTS)
          .filter((s) => s.roomId === r.id)
          .map((s) => [s.x, s.z]);
        const cands: Vec2[] = [];
        for (let x = r.rect.x + 0.55; x <= r.rect.x + r.rect.w - 0.55; x += 0.6) {
          for (let z = r.rect.z + 0.55; z <= r.rect.z + r.rect.d - 0.55; z += 0.6) {
            if (nav.isWalkable(x, z)) cands.push([x, z]);
          }
        }
        cands.sort((u, v) => Math.hypot(u[0] - c.x, u[1] - c.z) - Math.hypot(v[0] - c.x, v[1] - c.z));
        for (const q of cands) {
          if (taken.some((t) => Math.hypot(t[0] - q[0], t[1] - q[1]) < 0.62)) continue;
          taken.push(q);
          out.push({
            id: `allhands-stand-${out.length}`,
            kind: 'standTalk',
            x: q[0],
            z: q[1],
            rot: Math.atan2(c.x - q[0], c.z - q[1]),
            pose: 'stand',
            roomId: r.id,
          });
        }
      }
      this.standSpots = out;
    }
    for (const s of this.standSpots) if (this.canUse(s, p)) return s;
    return null;
  }

  private updateMeeting(): void {
    const m = this.meeting;
    if (!m) return;
    const t = this.t;
    if (!m.started) {
      let ready = true;
      for (const p of m.people) {
        if (!this.arrived(p, m.seats.get(p.id))) {
          ready = false;
          break;
        }
      }
      if (!ready && t - m.createdAt < m.gather) return;
      m.started = true;
      m.endAt = t + (m.allHands ? ALL_HANDS_MAX : m.training ? TRAINING_TIME : MEETING_TIME);
      m.nextAt = t + 0.8;
    }
    if (t >= m.endAt) {
      this.endMeeting(m);
      return;
    }
    if (t < m.nextAt) return;
    if (m.training) {
      this.trainingLine(m);
      m.nextAt = t + range(this.rng, 3.6, 4.6);
      return;
    }
    const n = m.people.length;
    for (let tries = 0; tries < n; tries++) {
      const p = m.people[m.idx % n];
      m.idx++;
      if (!this.arrived(p, m.seats.get(p.id))) continue;
      const opener = m.host ? p === m.host : p === m.people[0];
      let text: string;
      if (m.allHands) {
        const doing = p.work && p.work.doing.length > 0 ? p.work.doing[0].title : null;
        text = opener ? this.dialogue.allHandsOpen(p.rng) : this.dialogue.allHandsMember(doing, p.rng);
      } else text = opener ? this.dialogue.kickoffOpen(m.title, p.rng) : this.dialogue.kickoffMember(m.title, p.rng);
      this.speak(p, text, 'work', MEETING_LINE_MS);
      break;
    }
    m.nextAt = t + range(this.rng, 3.6, 4.6);
  }

  /** Quem apresenta fala 2 de cada 3 vezes; a plateia comenta de vez em quando. */
  private trainingLine(m: Meeting): void {
    const host = m.host;
    if (host && m.idx++ % 3 !== 2 && this.arrived(host, m.seats.get(host.id))) {
      this.speak(host, this.dialogue.trainingOpen(host.rng), 'work', MEETING_LINE_MS);
      return;
    }
    const seated = m.people.filter((p) => p !== host && this.arrived(p, m.seats.get(p.id)));
    if (seated.length === 0) return;
    const p = seated[Math.min(seated.length - 1, Math.floor(this.rng() * seated.length))];
    this.speak(p, this.dialogue.trainingMember(p.rng), 'work', MEETING_LINE_MS);
  }

  private endMeeting(m: Meeting): void {
    if (m.ended) return;
    m.ended = true;
    for (const p of m.people) {
      if (p.meeting !== m) continue;
      p.meeting = null;
      p.returnToDesk = true;
    }
    if (this.meeting === m) this.meeting = null;
    if (m.training) this.nextTrainingAt = this.t + range(this.rng, 600, 960);
  }

  private leaveMeeting(a: Actor): void {
    const m = a.meeting;
    a.meeting = null;
    if (!m) return;
    const i = m.people.indexOf(a);
    if (i >= 0) m.people.splice(i, 1);
    m.seats.delete(a.id);
    if (m.host === a) m.host = null;
    if (m.training ? !m.host || m.people.length < 2 : !m.allHands && m.people.length < 2) this.endMeeting(m);
  }

  // ─── Recados (delegação, entrega, escalonamento, relatório) ────────────────

  private onDelegation(from: string, to: string, title: string): void {
    this.emit({ type: 'packet', from, to, label: title });
    const toName = this.nameOf(to);
    const fromCeo = this.isCeo(from);
    const fromName = fromCeo ? this.ceoName : this.nameOf(from);
    this.feed('delegation', fromCeo ? `Você delegou para ${toName}: ${title}` : `${fromName} delegou para ${toName}: ${title}`, [from, to]);
    const toA = this.byId.get(to);
    if (!toA || toA.human) return;
    const fromA = fromCeo ? null : this.byId.get(from) ?? null;
    if (fromA && !fromA.human && fromA !== toA && (fromA.isSupervisor || fromA === this.supervisor)) {
      // Quem recebe a demanda vai até a sala do supervisor (ele espera na mesa).
      if (this.inOffice(fromA) && this.inOffice(toA) && this.hasOfficeVisitor(fromA) && toA.errands.length < MAX_ERRANDS) {
        this.callToDesk(fromA, this.holdFor(toA, fromA.desk));
        this.addErrand(toA, { kind: 'summon', to: fromA.id, title, tries: 0 });
        return;
      }
      if (this.inOffice(fromA) && this.inOffice(toA)) {
        // Supervisor ocupado acumula até MAX_ERRANDS visitas; o excedente fica só no pacote.
        if (fromA.errands.length < MAX_ERRANDS) this.addErrand(fromA, { kind: 'delegate', to, title, tries: 0 });
        return;
      }
    }
    // Sem visita: o destinatário confirma quando o pacote chega.
    this.later(1.6, () => {
      if (this.present(toA)) this.speak(toA, this.dialogue.acceptDelegation(fromName, toA.rng), 'work', WORK_MS);
    });
  }

  private onHandoff(from: string, to: string, title: string): void {
    this.emit({ type: 'packet', from, to, label: title });
    const fromName = this.isCeo(from) ? this.ceoName : this.nameOf(from);
    this.feed('handoff', `${fromName} entregou para ${this.nameOf(to)}: ${title}`, [from, to]);
    const fromA = this.byId.get(from);
    const toA = this.byId.get(to);
    if (!toA || toA.human) return;
    if (fromA && !fromA.human && fromA !== toA && this.inOffice(fromA) && this.inOffice(toA) && fromA.errands.length < MAX_ERRANDS) {
      this.addErrand(fromA, { kind: 'handoff', to, title, tries: 0 });
      return;
    }
    this.later(1.6, () => {
      if (this.present(toA)) this.speak(toA, this.dialogue.thanksHandoff(fromName, toA.rng), 'work', WORK_MS);
    });
  }

  private escalate(a: Actor, demandId: string, title: string): void {
    if (this.escalated.has(demandId)) return;
    this.escalated.add(demandId);
    const sup = this.supervisor;
    if (a.human || !sup || sup === a || !this.inOffice(sup) || !this.inOffice(a)) return;
    if (a.errands.length >= MAX_ERRANDS) return;
    this.addErrand(a, { kind: 'escalate', to: sup.id, title, tries: 0 });
  }

  private addErrand(a: Actor, e: Errand): void {
    a.errands.push(e);
    if (this.isFree(a)) {
      this.interrupt(a);
      this.decide(a);
    }
  }

  /** Pode largar o que está fazendo para um recado agora? */
  private isFree(a: Actor): boolean {
    if (!this.present(a) || a.convo || a.meeting) return false;
    const k = a.planKind;
    return (
      k === 'desk' ||
      k === 'rest' ||
      k === 'idle' ||
      k === 'water' ||
      k === 'printer' ||
      k === 'pool' ||
      k === 'game' ||
      k === 'arcade' ||
      k === 'hangout' ||
      k === 'server' ||
      k === 'monitor'
    );
  }

  private planErrand(a: Actor): boolean {
    while (a.errands.length > 0) {
      const e = a.errands[0];
      const r = this.buildErrand(a, e);
      if (r === 'ok') {
        a.errands.shift();
        return true;
      }
      if (r === 'drop') {
        a.errands.shift();
        continue;
      }
      if (r === 'wait') return false;
      e.tries++;
      if (e.tries >= 4) a.errands.shift();
      return false;
    }
    return false;
  }

  private buildErrand(a: Actor, e: Errand): ErrandResult {
    const target = e.to ? this.byId.get(e.to) ?? null : null;
    if (!target || !this.inOffice(target) || !this.inOffice(a)) return 'drop';
    const title = e.title;

    if (e.kind === 'summon') {
      const sup = target;
      if (sup.meeting) return 'wait';
      const spot = this.officeVisitor(a, sup);
      if (!spot) return 'retry';
      this.claim(a, spot);
      this.callToDesk(sup, this.holdFor(a, spot));
      let talked = false;
      this.setPlan(a, 'errand', [
        goSpot(spot, `Indo até ${sup.name}`, 'delegating'),
        waitUntil(() => this.atDesk(sup), VISIT_WAIT, `Esperando ${sup.name}`, 'waiting'),
        act((x) => {
          // Só conversa com ele presente na mesa; senão volta e tenta mais tarde.
          if (!this.atDesk(sup)) {
            this.requeueVisit(x, e);
            return;
          }
          talked = true;
          this.speak(sup, this.dialogue.delegate(x.name, title, sup.rng), 'work', WORK_MS);
          sup.targetYaw = Math.atan2(x.x - sup.x, x.z - sup.z);
          this.later(2.6, () => {
            if (this.present(x)) this.speak(x, this.dialogue.acceptDelegation(sup.name, x.rng), 'work', WORK_MS);
          });
        }),
        stay(6, null, `Recebendo demanda de ${sup.name}`, 'delegating'),
        act((x) => {
          if (talked) sup.holdDeskUntil = Math.min(sup.holdDeskUntil, this.t + 2);
          x.returnToDesk = true;
        }),
      ]);
      return 'ok';
    }

    if (e.kind === 'delegate' || e.kind === 'handoff') {
      const toSup = e.kind === 'handoff' && target.isSupervisor && !target.human;
      if (toSup && target.meeting) return 'wait';
      if (toSup) this.callToDesk(target, this.holdFor(a, target.desk));
      const v = this.visitTarget(a, target.desk, 'side', null);
      if (!v) return 'drop';
      const handoff = e.kind === 'handoff';
      const goLabel = handoff ? `Entregando para ${target.name}` : `Indo até ${target.name}`;
      const steps: Step[] = [];
      if (handoff) {
        steps.push(
          act((x) => {
            x.held = 'papers';
          }),
        );
      }
      steps.push(this.visitGo(v, goLabel, 'delegating'));
      if (toSup) steps.push(waitUntil(() => this.atDesk(target), VISIT_WAIT, `Esperando ${target.name}`, 'waiting'));
      steps.push(
        act((x) => {
          if (toSup && !this.atDesk(target)) {
            this.requeueVisit(x, e);
            return;
          }
          if (handoff) {
            this.speak(x, this.dialogue.handoff(target.name, title, x.rng), 'work', WORK_MS);
            this.later(2.2, () => {
              if (this.present(target)) this.speak(target, this.dialogue.thanksHandoff(x.name, target.rng), 'work', WORK_MS);
            });
          } else {
            this.speak(x, this.dialogue.delegate(target.name, title, x.rng), 'work', WORK_MS);
            target.overrideLabel = `Recebendo demanda de ${x.name}`;
            target.overrideLabelUntil = this.t + 6;
            this.later(2.5, () => {
              if (this.present(target)) this.speak(target, this.dialogue.acceptDelegation(x.name, target.rng), 'work', WORK_MS);
            });
          }
          if (!v.spot) x.targetYaw = Math.atan2(target.x - x.x, target.z - x.z);
        }),
        stay(handoff ? 3.5 : 4.5, null, handoff ? `Entregando para ${target.name}` : `Delegando para ${target.name}`, 'delegating'),
        act((x) => {
          if (x.held === 'papers') x.held = null;
          x.returnToDesk = true;
        }),
      );
      this.setPlan(a, 'errand', steps);
      return 'ok';
    }

    if (e.kind === 'escalate') {
      const sup = target;
      if (sup === a) return 'drop';
      if (sup.meeting) return 'wait';
      let v: VisitTarget | null = null;
      const anyVisitor = (this.spotsByKind.get('visitor') ?? EMPTY_SPOTS).some((s) => this.cooRoomIds.has(s.roomId));
      if (anyVisitor) {
        const spot = this.findSpotNear(a, 'visitor', sup.desk ?? sup, (s) => this.cooRoomIds.has(s.roomId));
        if (!spot) return 'retry';
        this.claim(a, spot);
        v = { spot, point: null, level: this.spotLevel(spot), face: null };
      } else {
        v = this.visitTarget(a, sup.desk, 'front', null);
      }
      if (!v) return 'drop';
      const visit = v;
      this.callToDesk(sup, this.holdFor(a, visit.spot ?? sup.desk));
      this.setPlan(a, 'errand', [
        this.visitGo(visit, `Indo até ${sup.name}`, 'escalating'),
        waitUntil(() => this.atDesk(sup), VISIT_WAIT, `Esperando ${sup.name}`, 'escalating'),
        act((x) => {
          if (!this.atDesk(sup)) {
            this.requeueVisit(x, e);
            return;
          }
          this.speak(x, this.dialogue.escalate(sup.name, title, x.rng), 'work', WORK_MS);
          this.later(2.2, () => {
            if (this.present(sup)) this.speak(sup, this.dialogue.reassure(x.name, sup.rng), 'work', WORK_MS);
          });
          if (!visit.spot) x.targetYaw = Math.atan2(sup.x - x.x, sup.z - x.z);
        }),
        stay(4.5, null, `Resolvendo um problema: ${title}`, 'escalating'),
        act((x) => {
          x.returnToDesk = true;
        }),
      ]);
      return 'ok';
    }

    // report: supervisor leva o resumo real do dia até a sala do CEO.
    const ceo = target;
    const v = this.visitTarget(a, ceo.desk, 'front', ceo.desk ? ceo.desk.roomId : null);
    if (!v) return 'drop';
    let doneToday = 0;
    let open = 0;
    for (const w of this.work.values()) {
      doneToday += w.doneToday;
      open += w.doing.length + w.waiting.length;
    }
    this.setPlan(a, 'errand', [
      this.visitGo(v, `Indo até ${this.ceoName}`, 'walking'),
      act((x) => {
        this.speak(x, this.dialogue.ceoReport(this.ceoName, doneToday, open, x.rng), 'work', WORK_MS);
        this.later(2.6, () => {
          if (this.present(ceo)) this.speak(ceo, this.dialogue.ceoReply(ceo.rng), 'work', WORK_MS);
        });
        if (!v.spot) x.targetYaw = Math.atan2(ceo.x - x.x, ceo.z - x.z);
      }),
      stay(5.5, null, `Conversando com ${this.ceoName}`, 'chatting'),
      act((x) => {
        x.returnToDesk = true;
      }),
    ]);
    return 'ok';
  }

  /** Supervisor não apareceu: volta para a mesa e o recado volta para a fila (até MAX_VISIT_TRIES). */
  private requeueVisit(a: Actor, e: Errand): void {
    if (a.held === 'papers') a.held = null;
    if (e.tries + 1 < MAX_VISIT_TRIES) a.errands.unshift({ ...e, tries: e.tries + 1 });
    this.planDesk(a);
  }

  /** Há cadeira de visita na sala do supervisor (layout com sala do COO)? */
  private hasOfficeVisitor(sup: Actor): boolean {
    return !!sup.desk && (this.spotsByKind.get('visitor') ?? EMPTY_SPOTS).some((s) => this.cooRoomIds.has(s.roomId) && s.roomId === sup.desk?.roomId);
  }

  private officeVisitor(a: Actor, sup: Actor): Spot | null {
    const desk = sup.desk;
    if (!desk) return null;
    return this.deskVisitor(a, desk, desk.roomId);
  }

  private deskCount: Map<string, number> | null = null;

  /**
   * Lugar de visita de uma mesa: o mais perto dela na sala `roomId` (a até 3,5 m, para não usar a
   * cadeira de visita de outra mesa). Numa sala de uma mesa só (suíte da Diretoria e do supervisor)
   * todo lugar de visita é dela: lotado o da frente da mesa, a visita usa a mesa de reunião privativa.
   */
  private deskVisitor(a: Actor, desk: Spot, roomId: string): Spot | null {
    const near = this.findSpotNear(a, 'visitor', desk, (s) => s.roomId === roomId && Math.hypot(s.x - desk.x, s.z - desk.z) < 3.5);
    if (near || roomId !== desk.roomId) return near;
    if (!this.deskCount) {
      this.deskCount = new Map();
      for (const k of DESK_KINDS) for (const s of this.spotsByKind.get(k) ?? EMPTY_SPOTS) this.deskCount.set(s.roomId, (this.deskCount.get(s.roomId) ?? 0) + 1);
    }
    if (this.deskCount.get(roomId) !== 1) return null;
    return this.findSpotNear(a, 'visitor', desk, (s) => s.roomId === roomId);
  }

  private visitGo(v: VisitTarget, label: string, activity: ActivityKind): Step {
    if (v.spot) return goSpot(v.spot, label, activity);
    return goPoint(v.point as Vec2, v.face, label, activity, v.level);
  }

  private findSpotNear(a: Actor, kind: SpotKind, near: { x: number; z: number }, filter: (s: Spot) => boolean): Spot | null {
    let best: Spot | null = null;
    let bd = Infinity;
    for (const s of this.spotsByKind.get(kind) ?? EMPTY_SPOTS) {
      if (!filter(s) || !this.canUse(s, a)) continue;
      const d = Math.hypot(s.x - near.x, s.z - near.z);
      if (d < bd) {
        bd = d;
        best = s;
      }
    }
    return best;
  }

  /**
   * Onde parar para falar com quem está numa mesa: spot 'visitor' livre perto
   * (mesma sala), senão um ponto andável ao lado da cadeira ('side') ou à frente
   * da mesa ('front', sala do CEO). Reserva o spot quando houver.
   */
  private visitTarget(a: Actor, desk: Spot | null, mode: 'side' | 'front', roomId: string | null): VisitTarget | null {
    if (!desk) return null;
    const room = roomId ?? desk.roomId;
    const visitor = this.deskVisitor(a, desk, room);
    const level = this.spotLevel(desk);
    if (visitor && this.claim(a, visitor)) return { spot: visitor, point: null, level, face: null };
    const nav = this.navAt(level);
    const fx = Math.sin(desk.rot);
    const fz = Math.cos(desk.rot);
    const rx = Math.cos(desk.rot);
    const rz = -Math.sin(desk.rot);
    const cands: Vec2[] =
      mode === 'front'
        ? [
            [desk.x + fx * 1.6, desk.z + fz * 1.6],
            [desk.x + fx * 1.6 + rx * 0.8, desk.z + fz * 1.6 + rz * 0.8],
            [desk.x + rx * 1.1, desk.z + rz * 1.1],
          ]
        : [
            [desk.x + rx * 0.8 - fx * 0.15, desk.z + rz * 0.8 - fz * 0.15],
            [desk.x - rx * 0.8 - fx * 0.15, desk.z - rz * 0.8 - fz * 0.15],
            [desk.x - fx * 0.95, desk.z - fz * 0.95],
          ];
    let point: Vec2 | null = null;
    for (const c of cands) {
      if (nav.isWalkable(c[0], c[1])) {
        point = c;
        break;
      }
    }
    if (!point) point = nav.nearestWalkable(cands[0]);
    return { spot: null, point, level, face: Math.atan2(desk.x - point[0], desk.z - point[1]) };
  }

  private updateReports(): void {
    if (this.t < this.nextReportAt) return;
    const sup = this.supervisor;
    const ceo = this.ceo;
    if (!sup || !ceo) {
      this.nextReportAt = Infinity;
      return;
    }
    const ceoReady = !ceo.controlled || this.atDesk(ceo);
    if (ceoReady && !this.meeting?.allHands && this.present(sup) && this.present(ceo) && sup.errands.length === 0 && this.isFree(sup)) {
      this.addErrand(sup, { kind: 'report', to: ceo.id, title: '', tries: 0 });
      this.nextReportAt = this.t + range(this.rng, 360, 600);
    } else {
      this.nextReportAt = this.t + 20;
    }
  }

  // ─── Necessidades, animação, pose ──────────────────────────────────────────

  private updateNeeds(a: Actor, dt: number): void {
    if (dt <= 0 || a.away) return;
    const m = a.mode;
    const mult = a.human ? 1 : m === 'doing' ? 0.6 : m === 'none' ? (a.status === 'standby' ? 1.2 : 1) : 0.75;
    a.energy = Math.min(1, a.energy + a.rate.energy * dt * mult);
    a.social = Math.min(1, a.social + a.rate.social * dt * mult);
    a.comfort = Math.min(1, a.comfort + a.rate.comfort * dt * mult);
    a.bladder = Math.min(1, a.bladder + a.rate.bladder * dt);
    const s = this.currentStep(a);
    if (s && s.k === 'stay' && s.rest) {
      a.comfort = Math.max(0, a.comfort - 0.045 * dt);
      a.energy = Math.max(0, a.energy - 0.004 * dt);
    }
    if (a.convo && a.convo.started) a.social = Math.max(0, a.social - 0.03 * dt);
    else if (a.match && a.match.started && a.match.people.length > 1) a.social = Math.max(0, a.social - 0.03 * dt);
  }

  private resolveAnim(a: Actor): AnimState {
    const t = this.t;
    if (!a.visible) return 'idle';
    if (a.trans) return 'sit';
    if (a.speed > 0) return 'walk';
    if (a.overrideAnim) {
      if (t < a.overrideUntil) return a.overrideAnim;
      a.overrideAnim = null;
    }
    const s = this.currentStep(a);
    const m = a.meeting;
    if (m && m.started && s && s.k === 'stay') {
      if (m.host === a && !a.seated) return 'present';
      return t < a.speakUntil ? 'sitTalk' : a.seated ? 'sit' : 'idle';
    }
    const g = a.match;
    if (g && g.started && s && s.k === 'stay') {
      if (g.kind === 'pool') return g.people[g.turn] === a ? 'aim' : t < a.speakUntil ? 'standTalk' : 'idle';
      if (g.kind === 'game') return 'game';
      if (g.kind === 'record') return 'present';
      if (g.kind === 'hangout') {
        if (t < a.speakUntil) return a.seated ? 'sitTalk' : 'standTalk';
        if (a.held === 'mug' && this.sipping(a)) return 'drink';
        return a.seated ? 'sit' : 'idle';
      }
      return t < a.speakUntil ? 'sitTalk' : 'sit';
    }
    if (t < a.speakUntil) return a.seated ? 'sitTalk' : 'standTalk';
    if (s && s.k === 'stay' && s.desk) {
      if (a.held === 'mug' && this.sipping(a)) return 'drink';
      if (a.mode === 'doing') return 'sitType';
      if (a.mode === 'waiting' || a.mode === 'error') return 'think';
      return a.typing ? 'sitType' : a.seated ? 'sit' : 'idle';
    }
    if (a.held === 'mug' && this.sipping(a)) return 'drink';
    if (s && s.k === 'stay' && s.anim) return s.anim;
    return a.seated ? 'sit' : 'idle';
  }

  private sipping(a: Actor): boolean {
    const t = this.t;
    if (t >= a.nextSip) {
      a.sipUntil = t + 1.6;
      a.nextSip = t + range(a.rng, 5, 10);
    }
    return t < a.sipUntil;
  }

  private writePose(a: Actor): void {
    const p = a.pose;
    const t = this.t;
    p.x = a.x;
    p.z = a.z;
    p.yaw = a.yaw;
    p.y = a.y;
    p.anim = a.anim;
    p.held = a.visible ? a.held : null;
    p.visible = a.visible;
    p.speed = a.speed;
    p.level = a.level;
    p.floorY = a.floorY;
    if (a.away || a.status === 'offline') {
      p.activity = 'away';
      p.activityLabel = a.away ? 'Fora do escritório' : a.label;
      p.indicator = 'away';
      return;
    }
    const c = a.convo;
    if (c && c.started) {
      p.activity = 'chatting';
      p.activityLabel = c.a === a ? c.labelA : c.labelB;
    } else {
      p.activity = a.activity;
      p.activityLabel = a.overrideLabel !== null && t < a.overrideLabelUntil ? a.overrideLabel : a.label;
    }
    const w = a.work;
    const g = a.match;
    if ((c && c.started) || (a.meeting && a.meeting.started) || (g && g.started && g.people.length > 1) || t < a.speakUntil) p.indicator = 'talking';
    else if (w && w.error.length > 0) p.indicator = 'error';
    else if (w && w.waiting.length > 0) p.indicator = 'waiting';
    else if (w && w.doing.length > 0) p.indicator = 'working';
    else p.indicator = 'idle';
  }

  private syncMonitor(a: Actor): void {
    if (!a.desk) return;
    const on = a.status !== 'offline' && !a.away;
    let activity = 0;
    if (on) activity = a.atSpot === a.desk && a.seated ? (a.anim === 'sitType' ? 1 : MON_AT_DESK) : MON_AWAY;
    if (on === a.monOn && activity === a.monAct) return;
    a.monOn = on;
    a.monAct = activity;
    this.emit({ type: 'monitor', agentId: a.id, on, activity });
  }

  // ─── Falas, feed, timers ───────────────────────────────────────────────────

  private speak(a: Actor, text: string, kind: BubbleKind, durationMs: number): void {
    this.emit({ type: 'say', agentId: a.id, text, kind, durationMs });
    a.bubbleUntil = this.t + durationMs / 1000;
    if (kind !== 'think') a.speakUntil = this.t + Math.min(durationMs / 1000, 3.0);
  }

  private feed(kind: FeedKind, text: string, agentIds: string[]): void {
    this.emit({ type: 'feed', kind, text, agentIds });
  }

  private emit(e: SimEvent): void {
    this.events.push(e);
  }

  private later(sec: number, fn: () => void): void {
    this.timers.push({ at: this.t + sec, fn });
  }

  private runTimers(): void {
    if (this.timers.length === 0) return;
    let anyDue = false;
    for (const tm of this.timers) {
      if (tm.at <= this.t) {
        anyDue = true;
        break;
      }
    }
    if (!anyDue) return;
    // Coleta antes de disparar: um timer pode agendar outro.
    const due: Array<() => void> = [];
    for (let i = 0; i < this.timers.length; ) {
      if (this.timers[i].at <= this.t) {
        due.push(this.timers[i].fn);
        this.timers.splice(i, 1);
      } else i++;
    }
    for (const fn of due) fn();
  }

  // ─── Consultas ─────────────────────────────────────────────────────────────

  private inOffice(a: Actor): boolean {
    return a.status !== 'offline' && !a.away;
  }

  private present(a: Actor): boolean {
    return this.inOffice(a) && a.visible;
  }

  private isCeo(id: string): boolean {
    return id === this.ceoId || id === CEO_ID;
  }

  private nameOf(id: string): string {
    if (this.isCeo(id)) return this.ceoName;
    return this.byId.get(id)?.name ?? 'Colaborador';
  }
}
