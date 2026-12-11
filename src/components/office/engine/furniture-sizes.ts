/**
 * Medidas canônicas dos móveis (metros) — fonte única para a planta (pegadas,
 * encostar na parede) e para os construtores (dimensões do modelo).
 * w = largura em X local, d = profundidade em Z local (frente = +Z), h = altura.
 * Itens de parede (`wall: true`) têm a face de trás encostada no plano z = -d/2.
 */
import type { FurnitureType } from './types';

export interface FurnitureSize {
  w: number;
  d: number;
  h: number;
  /** Altura do assento (cadeiras/sofás). */
  seat?: number;
  /** Fixado na parede (TV, quadro, placa). */
  wall?: boolean;
  /** Altura da base quando montado na parede (ou apoiado numa bancada, ex.: micro-ondas). */
  mount?: number;
  /** Bloqueia navegação por padrão. */
  blocks: boolean;
}

export const SEAT_Y = 0.32;
export const DESK_H = 0.64;
export const COUNTER_H = 0.92;
/** Altura entre pisos de andares vizinhos (pé-direito 3.0 + laje 0.2). */
export const LEVEL_H = 3.2;

export const FURNITURE_SIZES: Record<FurnitureType, FurnitureSize> = {
  desk: { w: 1.2, d: 0.65, h: DESK_H, blocks: true },
  deskChair: { w: 0.55, d: 0.55, h: 0.9, seat: SEAT_Y, blocks: false },
  monitor: { w: 0.6, d: 0.2, h: 0.45, blocks: false },
  ceoDesk: { w: 1.8, d: 0.85, h: 0.66, blocks: true },
  execChair: { w: 0.65, d: 0.65, h: 1.0, seat: SEAT_Y, blocks: false },
  meetingTable: { w: 3.2, d: 1.2, h: DESK_H, blocks: true },
  meetingChair: { w: 0.5, d: 0.5, h: 0.85, seat: SEAT_Y, blocks: false },
  tvScreen: { w: 1.8, d: 0.08, h: 1.05, wall: true, mount: 0.85, blocks: false },
  whiteboard: { w: 1.6, d: 0.06, h: 1.0, wall: true, mount: 0.8, blocks: false },
  sofa: { w: 2.0, d: 0.85, h: 0.72, seat: 0.34, blocks: true },
  sofaL: { w: 2.4, d: 1.7, h: 0.72, seat: 0.34, blocks: true },
  armchair: { w: 0.85, d: 0.8, h: 0.75, seat: 0.34, blocks: true },
  beanbag: { w: 0.75, d: 0.75, h: 0.5, seat: 0.2, blocks: true },
  coffeeTable: { w: 1.0, d: 0.6, h: 0.36, blocks: true },
  rug: { w: 2.4, d: 1.6, h: 0.01, blocks: false },
  coffeeMachine: { w: 0.6, d: 0.5, h: 1.25, blocks: true },
  kitchenCounter: { w: 3.0, d: 0.65, h: COUNTER_H, blocks: true },
  fridge: { w: 0.75, d: 0.7, h: 1.85, blocks: true },
  waterCooler: { w: 0.35, d: 0.35, h: 1.15, blocks: true },
  barStool: { w: 0.4, d: 0.4, h: 0.66, seat: 0.62, blocks: false },
  diningTable: { w: 1.6, d: 0.9, h: DESK_H, blocks: true },
  diningChair: { w: 0.45, d: 0.45, h: 0.8, seat: SEAT_Y, blocks: false },
  toiletStall: { w: 1.1, d: 1.5, h: 2.0, blocks: true },
  sinkCounter: { w: 1.6, d: 0.55, h: 0.85, blocks: true },
  bookshelf: { w: 1.2, d: 0.35, h: 1.9, blocks: true },
  cabinet: { w: 0.9, d: 0.45, h: 0.9, blocks: true },
  plantLarge: { w: 0.6, d: 0.6, h: 1.6, blocks: true },
  plantSmall: { w: 0.35, d: 0.35, h: 0.7, blocks: true },
  plantHanging: { w: 0.4, d: 0.4, h: 1.2, blocks: true },
  floorLamp: { w: 0.4, d: 0.4, h: 1.7, blocks: true },
  pendantLamp: { w: 0.5, d: 0.5, h: 1.2, blocks: false },
  receptionDesk: { w: 2.4, d: 0.8, h: 1.0, blocks: true },
  logoWall: { w: 3.2, d: 0.12, h: 2.3, wall: true, mount: 0, blocks: true },
  nameplate: { w: 0.6, d: 0.04, h: 0.15, wall: true, mount: 1.45, blocks: false },
  outdoorSofa: { w: 2.2, d: 0.9, h: 0.7, seat: 0.34, blocks: true },
  pergola: { w: 4.0, d: 3.5, h: 2.6, blocks: false },
  tree: { w: 2.6, d: 2.6, h: 4.5, blocks: true },
  bush: { w: 1.0, d: 1.0, h: 0.8, blocks: true },
  rock: { w: 0.8, d: 0.6, h: 0.45, blocks: true },
  groundLight: { w: 0.15, d: 0.15, h: 0.4, blocks: false },
  bench: { w: 1.4, d: 0.45, h: 0.45, seat: 0.4, blocks: true },
  printer: { w: 0.7, d: 0.55, h: 1.0, blocks: true },
  phoneBooth: { w: 1.1, d: 1.1, h: 2.2, blocks: true },
  // Sala de servidores
  serverRack: { w: 0.6, d: 1.0, h: 2.0, blocks: true },
  nocWall: { w: 3.0, d: 0.08, h: 1.5, wall: true, mount: 0.85, blocks: false },
  consoleDesk: { w: 2.4, d: 0.9, h: DESK_H, blocks: true },
  // Estúdio
  studioCamera: { w: 0.7, d: 0.7, h: 1.55, blocks: false },
  ringLight: { w: 0.5, d: 0.5, h: 1.8, blocks: false },
  podcastTable: { w: 1.4, d: 0.9, h: DESK_H, blocks: true },
  backdrop: { w: 2.6, d: 0.2, h: 2.3, blocks: true },
  acousticPanel: { w: 1.2, d: 0.05, h: 0.8, wall: true, mount: 1.0, blocks: false },
  // Auditório. Palco baixo: quem está em pé nele (e o púlpito) fica no y do piso, então
  // a altura é só o que esconde a sola. Tela: base >= 0.5 para ir junto com a parede no
  // corte; topo 2.35 < parede 2.5.
  stage: { w: 5.0, d: 2.0, h: 0.06, blocks: false },
  podium: { w: 0.6, d: 0.5, h: 1.1, blocks: true },
  auditoriumSeat: { w: 0.55, d: 0.55, h: 0.9, seat: SEAT_Y, blocks: true },
  projectionScreen: { w: 3.2, d: 0.06, h: 1.8, wall: true, mount: 0.55, blocks: false },
  // Sala de jogos (alturas na escala de 1.45 m: mesa de sinuca na altura do quadril)
  poolTable: { w: 2.4, d: 1.35, h: 0.62, blocks: true },
  arcadeCabinet: { w: 0.75, d: 0.8, h: 1.8, blocks: true },
  consoleStand: { w: 1.6, d: 0.45, h: 0.5, blocks: true },
  dartboard: { w: 0.5, d: 0.06, h: 0.5, wall: true, mount: 1.15, blocks: false },
  // Copa: vai em cima da bancada (base em COUNTER_H).
  microwave: { w: 0.5, d: 0.38, h: 0.3, mount: COUNTER_H, blocks: false },
  // Andares. Escada em U: dois lances lado a lado (w) e patamar no fundo; d = comprimento em planta.
  stairs: { w: 2.6, d: 6.2, h: LEVEL_H, blocks: true },
  stairHouse: { w: 3.2, d: 6.8, h: 2.6, blocks: true },
  railing: { w: 2.0, d: 0.08, h: 1.05, blocks: true },
  barCounter: { w: 2.4, d: 0.7, h: 1.05, blocks: true },
  parasol: { w: 2.4, d: 2.4, h: 2.4, blocks: false },
  planter: { w: 1.2, d: 0.5, h: 0.55, blocks: true },
  // Heliponto. Helicóptero: w = diâmetro do rotor, d = nariz à cauda, h = topo da deriva; a pegada
  // que bloqueia é só a do corpo (ver blockingFootprint). Marcação: placa de pouso quadrada (size).
  // Biruta: mastro na origem, a biruta sopra para +Z (d cobre a biruta dos dois lados da origem).
  helicopter: { w: 11.0, d: 13.0, h: 3.95, blocks: true },
  helipadMarking: { w: 13.0, d: 13.0, h: 0.08, blocks: false },
  windsock: { w: 0.6, d: 3.6, h: 3.2, blocks: true },
};

/**
 * Variante da mesa executiva (`ceoDesk`) com o setup da Diretoria: ultrawide curvo branco, Mac
 * mini, teclado e mouse pretos. As duas suítes usam (CEO e supervisor); a mesa com agentId CEO_ID
 * também ganha o setup mesmo sem a variante.
 */
export const EXEC_SETUP_VARIANT = 1;

/** Topo máximo de uma TV de parede: 0,1 m abaixo da parede interna (2,5 m). */
export const TV_TOP_MAX = 2.4;

/**
 * Telão: TV com `size.h` maior que a padrão. Fica numa estrutura que desce até o piso e continua
 * à vista quando a parede dela está no corte (o world não a esconde junto com a parede).
 */
export function isVideoWall(spec: { type: FurnitureType; size?: { h?: number } }): boolean {
  return spec.type === 'tvScreen' && (spec.size?.h ?? 0) > FURNITURE_SIZES.tvScreen.h + 0.1;
}

/**
 * Altura da base da TV de altura `h`: a padrão fica na altura de sempre (`mount`); o telão fica
 * com o topo em TV_TOP_MAX (mais alto que a cadeira na frente dele).
 */
export function tvMount(h: number): number {
  const base = FURNITURE_SIZES.tvScreen.mount ?? 0.85;
  return h > FURNITURE_SIZES.tvScreen.h + 0.1 ? Math.max(0.1, TV_TOP_MAX - h) : base;
}

/** Pegada que bloqueia a navegação. Árvore bloqueia só o tronco; biruta, só o mastro. */
export function blockingFootprint(type: FurnitureType, size?: { w: number; d: number }): { w: number; d: number } | undefined {
  const s = FURNITURE_SIZES[type];
  if (!s.blocks) return undefined;
  if (type === 'tree') return { w: 0.6, d: 0.6 };
  // Helicóptero: fuselagem, esquis e cone de cauda (o disco do rotor fica no alto, não bloqueia).
  if (type === 'helicopter') return { w: 2.6, d: 12.8 };
  if (type === 'windsock') return { w: 0.3, d: 0.3 };
  return { w: size?.w ?? s.w, d: size?.d ?? s.d };
}
