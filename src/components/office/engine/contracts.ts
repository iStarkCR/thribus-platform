/**
 * Contratos dos módulos de render (dependem de three). Ver docs/ESCRITORIO-3D.md.
 * Cada módulo implementa a sua parte; o engine.ts só conversa por estas interfaces.
 */
import type * as THREE from 'three';
import type { GeoBuilder } from './geo';
import type { Materials } from './palette';
import type {
  AgentPose,
  BubbleKind,
  DecorOverrides,
  DecorRoomInfo,
  DecorRoomStyle,
  DemandLike,
  FeedEntry,
  FurnitureSpec,
  FurnitureType,
  IndicatorState,
  OfficeInput,
  QualityMode,
  Rect,
  RoomKind,
  RoomSpec,
  SystemStatus,
  TimeOfDayMode,
  Vec2,
  WallMode,
  LevelInfo,
} from './types';

// ─── textures.ts ─────────────────────────────────────────────────────────────

export type MonitorScreenKind = 'code' | 'chart' | 'chat' | 'design' | 'doc';

/** Texturas procedurais (canvas). Todas em SRGBColorSpace. */
export interface TextureKit {
  /** Placa horizontal 2:1 — Δ + "thribus." + linha com o nome da empresa. `dark` = fundo floresta. */
  logoSign(companyName: string, dark: boolean): THREE.Texture;
  /** Δ da marca num tile quadrado (fundo transparente quando `transparent`). */
  logoMark(transparent: boolean): THREE.Texture;
  /** Pintura do telhado 16:5 — Δ + nome da empresa em letras grandes, fundo floresta com filete ouro. */
  roofSign(companyName: string): THREE.Texture;
  /** Telão da sala de servidores 2:1 com o status REAL; null = "Sem dados de status". Cache por conteúdo. */
  nocWall(status: SystemStatus | null): THREE.Texture;
  /** Slide 16:9 do auditório (marca Thribus + título). */
  slides(title: string): THREE.Texture;
  /** Plaquinha de porta/mesa: texto principal + subtítulo opcional, filete na cor de destaque. 4:1 */
  nameplate(text: string, sub: string | undefined, accent: string): THREE.Texture;
  /** Quadro branco com rabiscos/diagramas determinísticos. 16:9 */
  whiteboard(seed: number): THREE.Texture;
  /**
   * Tela da TV da sala de reunião: logo + título. 16:9; `aspect` (largura/altura) > 16:9 desenha
   * o mesmo conteúdo numa tela mais larga (telão), sem esticar. Mesma instância por (título, proporção).
   */
  tvScreen(title: string, aspect?: number): THREE.Texture;
  /**
   * Conteúdo de monitor em tira vertical repetível (wrapT = RepeatWrapping) para
   * rolar via offset.y. Proporção 1:2 (a tela mostra metade da altura por vez).
   * Instância compartilhada por (kind, accent) — clone() para offset próprio.
   */
  monitorScreen(kind: MonitorScreenKind, accent: string): THREE.Texture;
  dispose(): void;
}

// ─── furniture.ts ────────────────────────────────────────────────────────────

export interface FurnitureContext {
  /** Sólidos com cor por vértice. Já está no referencial LOCAL do móvel (origem = centro no piso, frente = +Z). */
  b: GeoBuilder;
  /** Objetos especiais (vidro, telas, planos texturizados, lâmpadas) no referencial LOCAL do móvel. */
  add(obj: THREE.Object3D): void;
  mats: Materials;
  tex: TextureKit;
  /** Registra a tela de um monitor (o world liga/desliga e rola o conteúdo). */
  registerMonitor(agentId: string, screen: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>): void;
  /** Registra uma fonte de luz quente (posição LOCAL, raio da poça no piso) — acesa à noite. */
  registerLamp(local: THREE.Vector3, radius: number): void;
  companyName: string;
}

export type FurnishFn = (spec: FurnitureSpec, ctx: FurnitureContext) => void;

// ─── world.ts ────────────────────────────────────────────────────────────────

export interface RoomLabel {
  roomId: string;
  text: string;
  color: string;
  kind: RoomKind;
  x: number;
  z: number;
}

export interface WorldBuildOptions {
  quality: QualityMode;
  furnish: FurnishFn;
  mats: Materials;
  tex: TextureKit;
  /**
   * Modo decoração: cada móvel vira um THREE.Group próprio (geometria LOCAL + especiais,
   * userData.furnitureId), sem fusão nem itens presos aos grupos de parede, e
   * WorldHandles.items fica disponível. Mais draw calls; só enquanto edita.
   */
  editable?: boolean;
}

/** Edição ao vivo dos móveis (só existe quando o world foi montado com editable). */
export interface WorldItems {
  /**
   * Id do móvel mais próximo sob o raio, ou null. Ignora itens em fantasma (setGhost) e
   * o que estiver atrás de uma parede visível (cheia ou baixa).
   */
  pick(raycaster: THREE.Raycaster): string | null;
  /** Cria o grupo do móvel (spec completo, já com footprint). Substitui se o id já existir. */
  add(spec: FurnitureSpec): void;
  /** Reposiciona (x, z, rot; altura do jardim recalculada) sem reconstruir a geometria. */
  update(spec: FurnitureSpec): void;
  remove(id: string): void;
  has(id: string): boolean;
  /** Contorno de seleção: ouro (selected), vermelho (invalid) ou nenhum. Um por vez. */
  setHighlight(id: string | null, mode: 'selected' | 'invalid' | 'none'): void;
  /** Deixa o item semitransparente (fantasma de arraste/posicionamento) ou normal. */
  setGhost(id: string, ghost: boolean): void;
}

export interface WorldHandles {
  root: THREE.Group;
  /**
   * Anima as alturas das paredes conforme o modo e a direção XZ (alvo → câmera).
   * Retorna true se alguma altura mudou neste frame (o engine reatualiza o shadow map).
   */
  updateWalls(mode: WallMode, viewDir: Vec2, dt: number): boolean;
  setMonitor(agentId: string, on: boolean, activity: number): void;
  /** 0 = dia pleno, 1 = noite. Janelas/luminárias/luzes de jardim acompanham. */
  setNight(n: number): void;
  update(dt: number, time: number): void;
  /** Telhado sobre o prédio (vista de cima "fechada"); desce/sobe animado. */
  /**
   * Andar em vista: mostra os andares <= level (os de baixo como casca do prédio, sem
   * personagens) e esconde os de cima. Com a laje em vista, o prédio fica inteiro.
   */
  setActiveLevel(level: number): void;
  setRoof(on: boolean): void;
  /** Presente só com WorldBuildOptions.editable. */
  items: WorldItems | null;
  /** Redesenha o(s) telão(ões) da sala de servidores com o status real (null = sem dados). */
  setSystemStatus(status: SystemStatus | null): void;
  /**
   * Refaz pintura das paredes e pisos a partir de `rooms` (RoomSpec.paint/floor), sem
   * reconstruir móveis. Retorna true (o engine refaz a sombra).
   */
  restyleRooms(rooms: RoomSpec[]): boolean;
  /** Avança a animação do telhado. true se ele se moveu (o engine refaz a sombra). */
  updateRoof(dt: number): boolean;
  roomLabels: RoomLabel[];
  /** Ponto acima do monitor do colaborador (para pacotes de mensagem). */
  deskAnchor(agentId: string): THREE.Vector3 | null;
  bounds: Rect;
  site: Rect;
  dispose(): void;
}

// ─── character.ts ────────────────────────────────────────────────────────────

export type HairStyle = 'short' | 'buzz' | 'side' | 'bob' | 'long' | 'bun' | 'ponytail' | 'curly' | 'bald' | 'quiff';
export type Outfit = 'tee' | 'shirt' | 'hoodie' | 'blazer' | 'suit' | 'polo';

export interface CharacterLook {
  skin: string;
  hair: string;
  hairStyle: HairStyle;
  /** Cor principal da roupa (deriva da cor do setor/colaborador). */
  shirt: string;
  /** Detalhe (gola, crachá, lapela) — ouro para supervisores. */
  accent: string;
  pants: string;
  shoes: string;
  outfit: Outfit;
  glasses: boolean;
  beard: boolean;
  /** Escala de largura do corpo (0.92..1.08; o CEO vai um pouco além). */
  build: number;
  /** Camisa sob blazer/terno (padrão creme). */
  inner?: string;
  /** Gola aberta, sem gravata (padrão: gravata no terno). */
  openCollar?: boolean;
  /** 'light' = bigode + cavanhaque + sombra de barba. */
  beardStyle?: 'full' | 'light';
  /** 'rimless' = lentes sem aro, ponte e hastes douradas. */
  glassesStyle?: 'frame' | 'rimless';
  /** Pulseira prata no pulso esquerdo. */
  bracelet?: boolean;
}

export interface CharacterHandle {
  readonly id: string;
  readonly root: THREE.Group;
  /** Proxy invisível para raycast (userData.agentId = id). */
  readonly hitbox: THREE.Object3D;
  /** Ponto acima da cabeça (para balões/nome); acompanha sentar/levantar. */
  readonly anchor: THREE.Object3D;
  apply(pose: AgentPose, dt: number, time: number): void;
  setIndicator(state: IndicatorState, visible: boolean): void;
  setHighlight(mode: 'none' | 'hover' | 'selected', color: string): void;
  dispose(): void;
}

// ─── camera.ts ───────────────────────────────────────────────────────────────

export interface CameraController {
  readonly camera: THREE.PerspectiveCamera;
  /** Direção XZ normalizada do alvo para a câmera. */
  readonly viewDir: Vec2;
  setBounds(r: Rect): void;
  rotateStep(dir: 1 | -1): void;
  zoomBy(factor: number): void;
  focus(x: number, z: number, distance?: number): void;
  /** Segue um ponto (null para parar). Interação manual de pan cancela o follow. */
  follow(get: (() => Vec2 | null) | null): void;
  /** true enquanto há um alvo sendo seguido. */
  readonly following: boolean;
  /** Liga/desliga o pan por WASD/setas (desligado quando o avatar está sob controle). */
  setKeyPan(on: boolean): void;
  reset(): void;
  resize(width: number, height: number): void;
  /** Avança o amortecimento. Retorna true se a câmera se moveu. */
  update(dt: number): boolean;
  /** true se o último pointerup encerrou um arrasto (o engine ignora o clique). Zera ao ler. */
  consumeDrag(): boolean;
  dispose(): void;
}

// ─── engine.ts (API usada pela UI React) ─────────────────────────────────────

export interface OfficeStats {
  inOffice: number;
  working: number;
  onBreak: number;
  talking: number;
}

export interface OfficeEngineApi {
  setInput(input: OfficeInput): void;
  setDemands(demands: DemandLike[]): void;
  setWallMode(mode: WallMode): void;
  setTimeOfDay(mode: TimeOfDayMode): void;
  setQuality(q: QualityMode): void;
  setShowNames(v: boolean): void;
  setShowRoomLabels(v: boolean): void;
  rotate(dir: 1 | -1): void;
  zoom(factor: number): void;
  resetView(): void;
  focusAgent(id: string, follow?: boolean): void;
  focusSector(sectorId: string): void;
  /** Centraliza a câmera numa sala qualquer (servidores, estúdio, auditório...). */
  focusRoom(roomId: string): void;
  select(id: string | null): void;
  /** Balão disparado pela UI (ex.: resposta do chat inline aparece sobre o personagem). */
  say(agentId: string, text: string, kind?: BubbleKind): void;
  /** Controle do avatar do CEO (clique no chão anda/senta, WASD/setas movem). false se não há CEO. */
  setAvatarControl(on: boolean): boolean;
  /** Reunião geral: todo mundo para a sala de reunião (câmera vai junto). */
  callAllHands(): boolean;
  endAllHands(): void;
  /** Telhado sobre o prédio (paredes ficam inteiras enquanto ele estiver visível). */
  /** Troca o andar em vista (0 = térreo). Ignora índice inexistente. */
  setLevel(level: number): void;
  getLevel(): number;
  getLevels(): LevelInfo[];
  setRoof(on: boolean): void;
  /** Overrides salvos da empresa atual: aplicados em todo build (reconstrói se mudaram). */
  setDecorOverrides(ov: DecorOverrides | null): void;
  /** Status real dos sistemas (telão + comportamento da infra). Reaplicado após rebuild. */
  setSystemStatus(status: SystemStatus | null): void;
  /**
   * Entra/sai do modo decoração (pausa a simulação, móveis editáveis, sem avatar/telhado/reunião).
   * Ao sair: commit=true mantém as edições como overrides em vigor; false descarta as da sessão.
   * Retorna os overrides em vigor depois da chamada. Sem cena montada: no-op.
   */
  setDecorMode(on: boolean, commit?: boolean): DecorOverrides;
  /** Gira o selecionado 90° (1 = horário visto de cima). */
  decorRotate(dir: 1 | -1): void;
  decorRemove(): void;
  /** Duplica o selecionado ao lado (sem dono) e já seleciona a cópia. */
  decorDuplicate(): void;
  /** Começa a posicionar um tipo do catálogo: fantasma segue o cursor, clique fixa, Esc cancela. */
  decorStartPlacing(type: FurnitureType): void;
  /** Cancela posicionamento/arraste e tira a seleção. */
  decorCancel(): void;
  decorUndo(): void;
  decorRedo(): void;
  /** Pinta/troca o piso de uma sala (entra no undo). */
  decorSetRoomStyle(roomId: string, style: DecorRoomStyle): void;
  /** Volta tudo ao padrão da planta dentro da sessão (entra no undo; salvar persiste). */
  decorResetAll(): void;
  /** Salas editáveis da planta atual (para a UI de pintura). */
  decorRooms(): DecorRoomInfo[];
  /** Overrides da sessão atual (ou os em vigor fora do modo). */
  getDecorOverrides(): DecorOverrides;
  getPose(id: string): AgentPose | undefined;
  getFeed(): FeedEntry[];
  getStats(): OfficeStats;
  dispose(): void;
}

