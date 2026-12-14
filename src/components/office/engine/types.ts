/**
 * Contratos do Escritório 3D (aba "Escritório" em Colaboradores Digitais).
 *
 * Sistema de coordenadas: 1 unidade = 1 metro. Y para cima, piso em y = 0.
 * X cresce para leste, Z cresce para sul. A câmera padrão fica a sudeste
 * (+X, +Z) olhando para noroeste — logo as paredes externas SUL e LESTE são
 * as "da frente" (cortadas no modo corte) e NORTE/OESTE são as "do fundo".
 *
 * Módulos puros (sem three): layout.ts, nav.ts, sim.ts, live.ts, dialogue.ts.
 * Módulos de render (three): palette.ts, geo.ts, textures.ts, furniture.ts,
 * world.ts, character.ts, camera.ts, engine.ts.
 */

// ─── Entrada (vinda da página) ───────────────────────────────────────────────

export type OfficeAgentStatus = 'online' | 'standby' | 'offline';

export interface OfficeAgent {
  id: string;
  /** Nome de exibição (displayName ?? name). */
  name: string;
  /** Cargo/função curta — vem de agent.sector (ex.: "Engenharia · Dev"). */
  role: string;
  sectorId: string | null;
  status: OfficeAgentStatus;
  isSupervisor: boolean;
  /** Cor própria do colaborador (hex) quando houver. */
  color?: string;
  avatarUrl?: string;
  /** true = humano (CEO). Não tem chat nem demandas. */
  human?: boolean;
}

export interface OfficeSector {
  id: string;
  name: string;
  /** Hex (#rrggbb). Fallback: Sage da marca. */
  color: string;
  sortOrder: number;
  /**
   * Sub-setor de outro (ex.: QA dentro de Desenvolvimento): a sala fica colada na do setor-pai,
   * na mesma faixa, separada por divisória de vidro com porta.
   */
  parentId?: string;
}

export interface OfficeInput {
  companyName: string;
  agents: OfficeAgent[];
  sectors: OfficeSector[];
  /** Nome do CEO humano (usuário logado). Ausente = sala do CEO sem personagem. */
  ceoName?: string;
}

// ─── Planta ──────────────────────────────────────────────────────────────────

/** Retângulo no plano XZ: canto mínimo (x, z), largura em X (w), profundidade em Z (d). */
export interface Rect {
  x: number;
  z: number;
  w: number;
  d: number;
}

export type Vec2 = [number, number];

export type RoomKind =
  | 'sector'
  | 'ceo'
  | 'coo'
  | 'meeting'
  | 'lounge'
  | 'bathroom'
  | 'reception'
  | 'corridor'
  | 'terrace'
  | 'noc'
  | 'studio'
  | 'auditorium'
  | 'gameRoom'
  // Prédio com andares: vão da escada no andar de cima (sem piso, com guarda-corpo) e deque da laje.
  | 'stairwell'
  | 'rooftop';

export type FloorKind = 'wood' | 'woodDark' | 'tile' | 'carpet' | 'concrete' | 'deck' | 'marble';

export interface RoomSpec {
  id: string;
  kind: RoomKind;
  /** Rótulo exibido na planta (ex.: "Tecnologia · Operações", "Lounge & Café"). */
  label: string;
  rect: Rect;
  floor: FloorKind;
  /** Cor de destaque (hex) — cor do setor ou da marca. */
  accent: string;
  /** Pintura das faces internas das paredes (ausente = creme padrão). */
  paint?: string;
  sectorId?: string;
  outdoor?: boolean;
  /** Andar (índice em FloorPlan.levels). Ausente = 0 (térreo). */
  level?: number;
}

export type OpeningKind = 'door' | 'window' | 'glass' | 'open';

export interface Opening {
  /** Distância (m) a partir de `a` ao longo da parede. t0 < t1. */
  t0: number;
  t1: number;
  kind: OpeningKind;
  /** Para window/glass: altura do peitoril e do topo do vão. */
  sill?: number;
  top?: number;
}

export interface WallSpec {
  id: string;
  /** Eixo da parede (centro da espessura). Sempre alinhada a X ou a Z. */
  a: Vec2;
  b: Vec2;
  exterior: boolean;
  /**
   * Normal no plano XZ. Externa: aponta para FORA do prédio.
   * Interna: aponta para +X ou +Z (convenção), usada só para o corte.
   */
  normal: Vec2;
  thickness: number;
  /** Altura cheia (m). Externa 3.0, interna 2.8. */
  height: number;
  openings: Opening[];
  /** Interna de vidro (sala de reunião, diretoria): painel envidraçado acima de 1.0 m. */
  glass?: boolean;
  /** Andar. Ausente = 0 (térreo). */
  level?: number;
}

export type FurnitureType =
  | 'desk'
  | 'deskChair'
  | 'monitor'
  | 'ceoDesk'
  | 'execChair'
  | 'meetingTable'
  | 'meetingChair'
  | 'tvScreen'
  | 'whiteboard'
  | 'sofa'
  | 'sofaL'
  | 'armchair'
  | 'beanbag'
  | 'coffeeTable'
  | 'rug'
  | 'coffeeMachine'
  | 'kitchenCounter'
  | 'fridge'
  | 'waterCooler'
  | 'barStool'
  | 'diningTable'
  | 'diningChair'
  | 'toiletStall'
  | 'sinkCounter'
  | 'bookshelf'
  | 'cabinet'
  | 'plantLarge'
  | 'plantSmall'
  | 'plantHanging'
  | 'floorLamp'
  | 'pendantLamp'
  | 'receptionDesk'
  | 'logoWall'
  | 'nameplate'
  | 'outdoorSofa'
  | 'pergola'
  | 'tree'
  | 'bush'
  | 'rock'
  | 'groundLight'
  | 'bench'
  | 'printer'
  | 'phoneBooth'
  // Salas novas: servidores, estúdio, auditório, jogos, copa.
  | 'serverRack'
  | 'nocWall'
  | 'consoleDesk'
  | 'studioCamera'
  | 'ringLight'
  | 'podcastTable'
  | 'backdrop'
  | 'acousticPanel'
  | 'stage'
  | 'podium'
  | 'auditoriumSeat'
  | 'projectionScreen'
  | 'poolTable'
  | 'arcadeCabinet'
  | 'consoleStand'
  | 'dartboard'
  | 'microwave'
  // Andares: escada (lance em U), casinha da escada na laje e mobília da laje.
  | 'stairs'
  | 'stairHouse'
  | 'railing'
  | 'barCounter'
  | 'parasol'
  | 'planter'
  // Heliponto na laje: helicóptero estacionado, marcação do pouso (asfalto, círculo, H, luzes) e biruta.
  | 'helicopter'
  | 'helipadMarking'
  | 'windsock';

export interface FurnitureSpec {
  id: string;
  type: FurnitureType;
  /** Centro do objeto no piso. */
  x: number;
  z: number;
  /** Rotação em Y (radianos). 0 = "frente" do móvel voltada para +Z. */
  rot: number;
  roomId: string;
  /** Variação visual determinística (0..n). */
  variant?: number;
  /** Cor de destaque (hex) — ex.: cor do setor na cadeira/almofada. */
  color?: string;
  /** Texto (placa de nome, rótulo da sala no quadro). */
  label?: string;
  /** Dono (mesa/monitor de um colaborador). */
  agentId?: string;
  /** Pegada no piso para bloquear navegação (antes da rotação). Ausente = não bloqueia. */
  footprint?: { w: number; d: number };
  /** Dimensões explícitas quando o tipo é escalável (rug, tapete, mesa de reunião...). */
  size?: { w: number; d: number; h?: number };
  /**
   * Peça "presa" a outra: acompanha quando a outra é movida/girada e some junto
   * quando ela é removida (cadeira → mesa, cadeiras de visita → mesa do supervisor).
   */
  attachedTo?: string;
  /** Andar; sempre igual ao da sala (roomId). Ausente = 0 (térreo). */
  level?: number;
  /** Acabamento: 'black' troca madeira, tecido e metal do móvel por tons de preto (dourado e plantas ficam). */
  finish?: FurnitureFinish;
}

export type FurnitureFinish = 'black';

export type SpotKind =
  | 'desk'
  | 'ceoDesk'
  | 'cooDesk'
  | 'visitor'
  | 'coffee'
  | 'water'
  | 'fridge'
  | 'counter'
  | 'sofa'
  | 'armchair'
  | 'beanbag'
  | 'toilet'
  | 'sink'
  | 'meeting'
  | 'meetingHost'
  | 'standTalk'
  | 'window'
  | 'outdoorSeat'
  | 'whiteboard'
  | 'printer'
  | 'reception'
  | 'rack'
  | 'nocSeat'
  | 'studioSeat'
  | 'studioStage'
  | 'audience'
  | 'stage'
  | 'pool'
  | 'gaming'
  | 'arcade'
  // Laje.
  | 'rooftopSeat'
  | 'rooftopBar';

export type SpotPose = 'sit' | 'stand';

/** Ponto de interesse onde um personagem fica (sentado/em pé) virado para `rot`. */
export interface Spot {
  id: string;
  kind: SpotKind;
  x: number;
  z: number;
  /** Yaw para onde o personagem olha quando está no spot (0 = olhando para +Z). */
  rot: number;
  pose: SpotPose;
  /** Altura do assento quando pose = 'sit'. */
  seatY?: number;
  roomId: string;
  /** Dono exclusivo (mesa do colaborador). */
  agentId?: string;
  /** Agrupa spots próximos (sofás do mesmo conjunto, cadeiras da mesma mesa). */
  group?: string;
  /**
   * Ponto de aproximação andável (fora do móvel) de onde o personagem
   * "entra" no spot. Ausente = o próprio (x, z).
   */
  approach?: Vec2;
  /** Móvel dono do spot: move/gira/some junto no modo decoração. Ausente = spot solto (janela, papo em pé). */
  furnitureId?: string;
  /** Andar; sempre igual ao da sala (roomId). Ausente = 0 (térreo). */
  level?: number;
}

/** Um andar do prédio. Todos compartilham o mesmo sistema XZ (empilhados); só muda a altura. */
export interface LevelInfo {
  index: number;
  /** "Térreo", "1º andar", "Laje". */
  label: string;
  /** Altura do piso (m). Térreo 0; cada andar soma LEVEL_H. */
  elevation: number;
  /** 'roof' = laje (área externa no topo do prédio). */
  kind: 'floor' | 'roof';
}

/**
 * Um lance de escada entre dois andares vizinhos. `path` vai do patamar de baixo (andar
 * `lower`) ao de cima (andar `upper`), em planta. Com 4+ pontos, o primeiro e o último trechos
 * são patamares planos (bottom → início dos degraus, fim dos degraus → top) e a altura sobe de
 * forma linear entre path[1] e path[n-2]; com 2–3 pontos, sobe ao longo do path inteiro.
 * `bottom`/`top` são pontos andáveis na NavGrid do respectivo andar.
 */
export interface StairLink {
  id: string;
  lower: number;
  upper: number;
  bottom: Vec2;
  top: Vec2;
  /** Pontos em planta do lance, de bottom a top (inclui os dois). */
  path: Vec2[];
}

export interface FloorPlan {
  /** Contorno do prédio. */
  bounds: Rect;
  /** Terreno (jardim + calçada), contém bounds. */
  site: Rect;
  rooms: RoomSpec[];
  walls: WallSpec[];
  furniture: FurnitureSpec[];
  spots: Spot[];
  /** Ponto de entrada (porta principal, lado de fora). */
  entrance: Vec2;
  /** agentId → spotId da mesa dele. */
  deskByAgent: Record<string, string>;
  /** sectorId → roomId. */
  roomBySector: Record<string, string>;
  companyName: string;
  /** Andares, do térreo à laje. Ausente = só o térreo. */
  levels?: LevelInfo[];
  /** Lances de escada entre andares vizinhos. */
  stairs?: StairLink[];
}

// ─── Navegação ───────────────────────────────────────────────────────────────

export interface NavGridInfo {
  /** Tamanho da célula (m). */
  cell: number;
  originX: number;
  originZ: number;
  cols: number;
  rows: number;
}

// ─── Trabalho ao vivo (derivado das demandas) ────────────────────────────────

export interface WorkItem {
  id: string;
  title: string;
}

export interface AgentWork {
  doing: WorkItem[];
  waiting: WorkItem[];
  error: WorkItem[];
  todo: WorkItem[];
  doneToday: number;
}

export type DemandEvent =
  | { kind: 'delegation'; from: string; to: string; title: string; demandId: string }
  | { kind: 'handoff'; from: string; to: string; title: string; demandId: string }
  | { kind: 'started'; agentId: string; title: string; demandId: string }
  | { kind: 'done'; agentId: string; title: string; demandId: string }
  | { kind: 'error'; agentId: string; title: string; demandId: string }
  | { kind: 'waiting'; agentId: string; title: string; demandId: string }
  | { kind: 'kickoff'; lead: string; members: string[]; title: string; demandId: string };

// ─── Simulação → render ──────────────────────────────────────────────────────

export type AnimState =
  | 'idle'
  | 'walk'
  | 'sit'
  | 'sitType'
  | 'sitTalk'
  | 'standTalk'
  | 'drink'
  | 'phone'
  | 'wave'
  | 'stretch'
  | 'think'
  | 'celebrate'
  | 'present'
  /** Sinuca: inclinado sobre a mesa, taco indo e vindo. */
  | 'aim'
  /** Videogame: mãos juntas segurando o controle (sentado ou em pé). */
  | 'game';

export type ActivityKind =
  | 'working'
  | 'walking'
  | 'coffee'
  | 'resting'
  | 'bathroom'
  | 'chatting'
  | 'meeting'
  | 'delegating'
  | 'waiting'
  | 'escalating'
  | 'away';

/** Cor/estado do marcador Δ flutuante sobre a cabeça. */
export type IndicatorState = 'working' | 'idle' | 'waiting' | 'error' | 'talking' | 'away';

export type HeldItem = 'mug' | 'papers' | 'laptop' | 'phone' | 'cue' | 'controller' | null;

// ─── Status dos sistemas (telão da sala de servidores) ───────────────────────

export type SystemComponentStatus = 'operational' | 'degraded' | 'partial_outage' | 'major_outage' | 'maintenance';

export interface SystemComponent {
  id: string;
  name: string;
  status: SystemComponentStatus;
  /** Uptime 30 dias (%), quando conhecido. */
  uptime30d: number | null;
}

/** Dados REAIS (status_components/status_incidents); null = sem dados (nunca inventar). */
export interface SystemStatus {
  updatedAt: string | null;
  components: SystemComponent[];
  /** Incidentes abertos (não resolvidos). */
  openIncidents: number;
}

export interface AgentPose {
  id: string;
  x: number;
  z: number;
  /** Yaw (radianos). 0 = olhando para +Z. */
  yaw: number;
  /** Altura do quadril quando sentado (seatY do spot); 0 quando em pé. */
  y: number;
  anim: AnimState;
  held: HeldItem;
  visible: boolean;
  activity: ActivityKind;
  /** Texto curto em PT-BR para o inspetor ("Trabalhando em: …", "Pegando café"). */
  activityLabel: string;
  indicator: IndicatorState;
  /** Velocidade atual (m/s) — controla a cadência do passo. */
  speed: number;
  /** Andar em que está (na escada: o de destino a partir da metade do lance). Ausente = 0. */
  level?: number;
  /** Altura absoluta do piso sob os pés (m): elevação do andar, ou intermediária na escada. Ausente = 0. */
  floorY?: number;
}

export type BubbleKind = 'chat' | 'work' | 'think';

export type FeedKind = 'delegation' | 'handoff' | 'done' | 'error' | 'started' | 'waiting' | 'chat' | 'meeting' | 'break';

export type SimEvent =
  | { type: 'say'; agentId: string; text: string; kind: BubbleKind; durationMs: number }
  | { type: 'packet'; from: string; to: string; label: string }
  | { type: 'feed'; kind: FeedKind; text: string; agentIds: string[] }
  /** Monitor do colaborador: ligado/desligado e intensidade de atividade 0..1. */
  | { type: 'monitor'; agentId: string; on: boolean; activity: number };

// ─── Contratos dos módulos puros ─────────────────────────────────────────────

/** Id sintético do CEO humano (não existe em `agents`). */
export const CEO_ID = '__ceo__';

/**
 * Grupo do lugar da cabeceira da mesa da reunião geral (o do CEO, à esquerda na vista padrão);
 * os outros lugares da mesa são do grupo 'meeting'. A simulação ocupa primeiro os mais perto dele.
 */
export const MEETING_HEAD_GROUP = 'meeting-head';

/** Id da sala do heliponto na laje (kind 'rooftop', ao lado do deque). */
export const HELIPAD_ROOM = 'helipad';

/** Subconjunto de `Demand` (src/services/demands.ts) usado pelo escritório. */
export interface DemandLike {
  id: string;
  agentId: string;
  title: string;
  status: 'todo' | 'doing' | 'waiting' | 'done' | 'error';
  parentId: string | null;
  dependsOn: string[];
  orchestrate: boolean;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Navegação usada pela simulação (implementada por NavGrid em nav.ts). */
export interface NavLike {
  /** Caminho em pontos do mundo (inclui o destino; exclui a origem). null = sem caminho. */
  findPath(from: Vec2, to: Vec2): Vec2[] | null;
  /** Ponto andável mais próximo (o próprio p se já for andável). */
  nearestWalkable(p: Vec2): Vec2;
  isWalkable(x: number, z: number): boolean;
  /** Segmento reto from → to sem tocar célula bloqueada (pontas incluídas). */
  lineClear(from: Vec2, to: Vec2): boolean;
}

export type Rng = () => number;

export type SectorTopic = 'tech' | 'revenue' | 'client' | 'governance' | 'marketing' | 'support' | 'management' | 'general';

export interface Persona {
  id: string;
  name: string;
  role: string;
  topic: SectorTopic;
}

export interface DialogueLine {
  /** 0 = quem puxou o assunto, 1 = o outro. */
  speaker: 0 | 1;
  text: string;
}

export type SoloPlace = 'coffee' | 'sofa' | 'window' | 'terrace' | 'water' | 'desk';

/** Banco de falas (implementado por dialogue.ts; injetado na simulação). */
export interface DialogueApi {
  topicFor(sectorName: string, role: string): SectorTopic;
  smallTalk(a: Persona, b: Persona, rng: Rng): DialogueLine[];
  soloLine(p: Persona, place: SoloPlace, rng: Rng): string | null;
  delegate(toName: string, title: string, rng: Rng): string;
  acceptDelegation(fromName: string, rng: Rng): string;
  handoff(toName: string, title: string, rng: Rng): string;
  thanksHandoff(fromName: string, rng: Rng): string;
  escalate(supName: string, title: string, rng: Rng): string;
  reassure(name: string, rng: Rng): string;
  done(title: string, rng: Rng): string;
  started(title: string, rng: Rng): string;
  waiting(title: string, rng: Rng): string;
  working(title: string, rng: Rng): string;
  kickoffOpen(title: string, rng: Rng): string;
  kickoffMember(title: string, rng: Rng): string;
  /** Reunião geral: abertura de quem conduz. */
  allHandsOpen(rng: Rng): string;
  /** Reunião geral: atualização de um participante (título da demanda em andamento, se houver). */
  allHandsMember(title: string | null, rng: Rng): string;
  ceoReport(ceoName: string, doneToday: number, open: number, rng: Rng): string;
  ceoReply(rng: Rng): string;  /** Sinuca entre dois (fala de quem joga). */
  poolLine(rng: Rng): string;
  /** Videogame/fliperama. */
  gameLine(rng: Rng): string;
  /** Treinamento no auditório: quem apresenta abre; plateia comenta. */
  trainingOpen(rng: Rng): string;
  trainingMember(rng: Rng): string;
  /** Estúdio (gravação/podcast). */
  studioLine(rng: Rng): string;
  /** Sala de servidores; `component` = nome do sistema com problema, se houver. */
  serverLine(component: string | null, rng: Rng): string;
}

// ─── Engine → React ──────────────────────────────────────────────────────────

export type WallMode = 'up' | 'cutaway' | 'down';
export type TimeOfDayMode = 'auto' | 'day' | 'sunset' | 'night';
export type QualityMode = 'high' | 'balanced' | 'low';

export interface FeedEntry {
  id: string;
  at: number;
  kind: FeedKind;
  text: string;
  agentIds: string[];
}

// ─── Modo decoração ──────────────────────────────────────────────────────────

/**
 * Posição de um móvel RELATIVA ao retângulo da sala (dx = x - rect.x, dz = z - rect.z):
 * sobrevive ao recentramento do prédio quando a equipe muda. Jardim: 'site' = metade oeste
 * (medida de plan.site.x) e 'site-e' = metade leste (medida da parede leste do prédio), para
 * cada item manter a distância da parede mais próxima quando o prédio alarga.
 */
export interface DecorPlacement {
  type: FurnitureType;
  roomId: string;
  dx: number;
  dz: number;
  rot: number;
}

export interface DecorAdded extends DecorPlacement {
  /** Sempre com prefixo 'user:' (não colide com os ids gerados `${roomId}:${type}-${n}`). */
  id: string;
  color?: string;
  variant?: number;
}

export interface DecorRoomStyle {
  /** Cor das paredes (hex). null = volta ao padrão da planta. */
  paint?: string | null;
  floor?: FloorKind;
}

/** Alterações do modo decoração sobre a planta procedural (o que é salvo por empresa). */
export interface DecorOverrides {
  v: 1;
  /** furnitureId gerado → nova posição. Ignorado se o id não existir mais ou o tipo não bater. */
  moved: Record<string, DecorPlacement>;
  removed: Array<{ id: string; type: FurnitureType }>;
  added: DecorAdded[];
  rooms: Record<string, DecorRoomStyle>;
}

export interface DecorSelection {
  id: string;
  type: FurnitureType;
  /** Nome amigável PT-BR do tipo ("Sofá", "Planta grande"). */
  label: string;
  roomId: string;
  roomLabel: string;
  movable: boolean;
  removable: boolean;
  /** Dá para duplicar (tipo do catálogo, sem tamanho/rótulo próprios). */
  duplicable: boolean;
  /** Por que está travado (ex.: "Mesa de Atena: só dá para mover"). */
  lockReason?: string;
}

export interface DecorRoomInfo {
  id: string;
  label: string;
  kind: RoomKind;
  /** Cor atual das paredes (null = padrão creme). */
  paint: string | null;
  floor: FloorKind;
  outdoor: boolean;
}

export interface DecorState {
  active: boolean;
  /** Há alterações desde a última vez que entrou no modo (ou desde o último salvar). */
  dirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  /** Tipo sendo posicionado a partir do catálogo (fantasma segue o cursor). */
  placing: FurnitureType | null;
  /** Motivo da posição inválida durante arraste/posicionamento (PT-BR), ou null. */
  invalid: string | null;
}

export interface OfficeEngineCallbacks {
  onSelect?: (agentId: string | null) => void;
  onHover?: (agentId: string | null) => void;
  onFeed?: (entry: FeedEntry) => void;
  onReady?: () => void;
  onError?: (err: unknown) => void;
  /** A câmera passou a seguir alguém (duplo clique, botão) ou parou (pan, clique no vazio). */
  onFollowChange?: (following: boolean) => void;
  /** Reunião geral começou/terminou (inclusive sozinha, pelo tempo máximo). */
  onAllHandsChange?: (active: boolean) => void;
  /** Modo decoração: móvel selecionado (null = nenhum). */
  onDecorSelect?: (sel: DecorSelection | null) => void;
  /** Modo decoração: sala clicada no piso (para pintar/trocar piso). */
  onDecorRoom?: (room: DecorRoomInfo | null) => void;
  /** Modo decoração: estado (dirty, undo/redo, posicionando, inválido). */
  onDecorState?: (state: DecorState) => void;
  /** Andar em vista mudou (seletor, seguir alguém, foco em sala de outro andar). */
  onLevelChange?: (level: number) => void;
}
