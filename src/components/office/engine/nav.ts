/**
 * Grade de navegação do Escritório 3D (módulo puro, sem three). Uma grade por andar.
 *
 * - Térreo (level 0): grade uniforme sobre `plan.site` (jardim andável). Andares de cima: grade
 *   sobre `plan.bounds`, andável só dentro das salas daquele andar que não são vão de escada
 *   ('stairwell'). Célula (c, r) tem centro em (originX + (c + 0.5) * cell, originZ + (r + 0.5) * cell).
 *   Linha 0 = norte (z mínimo).
 * - Bloqueio testado no CENTRO da célula: fora da área, faixa das paredes do andar
 *   (espessura/2 + folga) exceto vãos de porta/aberto, pegadas dos móveis do andar (+ folga).
 * - A* 8 direções sem cortar quina + suavização por linha de visada.
 */
import type { FloorPlan, FurnitureSpec, NavGridInfo, NavLike, Rect, Vec2, WallSpec } from './types';

const WALL_CLEARANCE = 0.16;
/** Recuo nas bordas do vão da porta para o personagem não raspar no batente. */
const DOOR_EDGE_MARGIN = 0.08;
const FURNITURE_CLEARANCE = 0.1;
const NEAREST_MAX_DIST = 4;
const MAX_EXPANSIONS = 80_000;
const CACHE_SIZE = 64;
/**
 * Peso levemente acima de 1 na heurística: desempata nós de mesmo f a favor de
 * quem está mais perto do destino e corta muitas expansões em área aberta
 * (custo máximo: caminho 0,1% mais longo, irrelevante depois da suavização).
 */
const H_WEIGHT = 1.001;
const CORNER_EPS = 1e-9;
const OPEN = 1;
const CLOSED = 2;

function heuristic(c: number, r: number, gc: number, gr: number): number {
  const dx = c > gc ? c - gc : gc - c;
  const dr = r > gr ? r - gr : gr - r;
  const lo = dx < dr ? dx : dr;
  return (dx + dr + (Math.SQRT2 - 2) * lo) * H_WEIGHT;
}

/** Faixa de índices cujos CENTROS caem em [min, max]. */
function centerRange(min: number, max: number, origin: number, cell: number, count: number): [number, number] {
  return [Math.max(0, Math.ceil((min - origin) / cell - 0.5)), Math.min(count - 1, Math.floor((max - origin) / cell - 0.5))];
}

function stampWall(blocked: Uint8Array, info: NavGridInfo, wall: WallSpec): void {
  const [ax, az] = wall.a;
  const [bx, bz] = wall.b;
  const len = Math.hypot(bx - ax, bz - az);
  if (len < 1e-6) return;
  const ux = (bx - ax) / len;
  const uz = (bz - az) / len;
  const half = wall.thickness / 2 + WALL_CLEARANCE;

  // Vãos livres (porta/aberto) como pares [t0, t1] ao longo do eixo a→b.
  const gaps: number[] = [];
  for (const o of wall.openings) {
    if (o.kind !== 'door' && o.kind !== 'open') continue;
    const t0 = Math.min(o.t0, o.t1) + DOOR_EDGE_MARGIN;
    const t1 = Math.max(o.t0, o.t1) - DOOR_EDGE_MARGIN;
    if (t1 > t0) gaps.push(t0, t1);
  }

  const { cell, originX, originZ, cols, rows } = info;
  // A faixa se estende `half` além das pontas: fecha a quina externa onde duas paredes se encontram.
  const pad = half * Math.SQRT2;
  const [c0, c1] = centerRange(Math.min(ax, bx) - pad, Math.max(ax, bx) + pad, originX, cell, cols);
  const [r0, r1] = centerRange(Math.min(az, bz) - pad, Math.max(az, bz) + pad, originZ, cell, rows);
  for (let r = r0; r <= r1; r++) {
    const pz = originZ + (r + 0.5) * cell - az;
    for (let c = c0; c <= c1; c++) {
      const px = originX + (c + 0.5) * cell - ax;
      const t = px * ux + pz * uz;
      if (t < -half || t > len + half) continue;
      if (Math.abs(pz * ux - px * uz) > half) continue;
      let inGap = false;
      for (let k = 0; k < gaps.length; k += 2) {
        if (t >= gaps[k] && t <= gaps[k + 1]) {
          inGap = true;
          break;
        }
      }
      if (!inGap) blocked[r * cols + c] = 1;
    }
  }
}

/** Marca com `value` as células cujo centro cai no retângulo (bordas inclusas). */
function stampRect(blocked: Uint8Array, info: NavGridInfo, rect: Rect, value: 0 | 1): void {
  const { cell, originX, originZ, cols, rows } = info;
  const [c0, c1] = centerRange(rect.x, rect.x + rect.w, originX, cell, cols);
  const [r0, r1] = centerRange(rect.z, rect.z + rect.d, originZ, cell, rows);
  for (let r = r0; r <= r1; r++) blocked.fill(value, r * cols + c0, r * cols + c1 + 1);
}

function stampFurniture(blocked: Uint8Array, info: NavGridInfo, f: FurnitureSpec): void {
  if (!f.footprint) return;
  const hw = f.footprint.w / 2 + FURNITURE_CLEARANCE;
  const hd = f.footprint.d / 2 + FURNITURE_CLEARANCE;
  const cos = Math.cos(f.rot);
  const sin = Math.sin(f.rot);
  const ex = Math.abs(cos) * hw + Math.abs(sin) * hd;
  const ez = Math.abs(sin) * hw + Math.abs(cos) * hd;
  const { cell, originX, originZ, cols, rows } = info;
  const [c0, c1] = centerRange(f.x - ex, f.x + ex, originX, cell, cols);
  const [r0, r1] = centerRange(f.z - ez, f.z + ez, originZ, cell, rows);
  for (let r = r0; r <= r1; r++) {
    const dz = originZ + (r + 0.5) * cell - f.z;
    for (let c = c0; c <= c1; c++) {
      const dx = originX + (c + 0.5) * cell - f.x;
      // Mundo → local: inversa da rotação Y do three (local = R(-rot) * mundo).
      const lx = cos * dx - sin * dz;
      const lz = sin * dx + cos * dz;
      if (Math.abs(lx) <= hw && Math.abs(lz) <= hd) blocked[r * cols + c] = 1;
    }
  }
}

export class NavGrid implements NavLike {
  readonly info: NavGridInfo;

  private readonly blocked: Uint8Array;
  private readonly cols: number;
  private readonly rows: number;
  private readonly cell: number;
  private readonly originX: number;
  private readonly originZ: number;
  private readonly size: number;

  // Buffers do A* reaproveitados entre buscas. Uma entrada só vale se seen[i] === gen,
  // então nada precisa ser limpo entre buscas.
  private readonly gScore: Float32Array;
  private readonly fScore: Float32Array;
  private readonly parent: Int32Array;
  private readonly seen: Uint32Array;
  private readonly state: Uint8Array;
  private readonly heap: Int32Array;
  private readonly heapPos: Int32Array;
  private heapSize = 0;
  private gen = 0;

  /** LRU (ordem de inserção do Map) por par de células → caminho bruto do A* (null = sem caminho). */
  private readonly cache = new Map<number, Int32Array | null>();

  /** lostWith: alcance sem o móvel (por célula de partida) e cópia da grade para carimbar o móvel. */
  private baseReach: Uint8Array | null = null;
  private baseReachKey = '';
  private scratch: Uint8Array | null = null;

  private constructor(info: NavGridInfo, blocked: Uint8Array) {
    this.info = info;
    this.blocked = blocked;
    this.cols = info.cols;
    this.rows = info.rows;
    this.cell = info.cell;
    this.originX = info.originX;
    this.originZ = info.originZ;
    this.size = info.cols * info.rows;
    this.gScore = new Float32Array(this.size);
    this.fScore = new Float32Array(this.size);
    this.parent = new Int32Array(this.size);
    this.seen = new Uint32Array(this.size);
    this.state = new Uint8Array(this.size);
    this.heap = new Int32Array(this.size);
    this.heapPos = new Int32Array(this.size);
  }

  /**
   * Grade do andar `level` (índice em plan.levels; 0 = térreo). Só paredes e móveis daquele andar
   * entram; planta sem andares = térreo de sempre.
   */
  static fromPlan(plan: FloorPlan, cell = 0.25, level = 0): NavGrid {
    const area = level === 0 ? plan.site : plan.bounds;
    const cols = Math.max(1, Math.ceil(area.w / cell - 1e-9));
    const rows = Math.max(1, Math.ceil(area.d / cell - 1e-9));
    const info: NavGridInfo = { cell, originX: area.x, originZ: area.z, cols, rows };
    const blocked = new Uint8Array(cols * rows);
    const onLevel = (o: { level?: number }): boolean => (o.level ?? 0) === level;

    if (level === 0) {
      // A última coluna/linha pode passar da borda do site quando a medida não é múltipla da célula.
      const maxX = area.x + area.w;
      const maxZ = area.z + area.d;
      for (let r = 0; r < rows; r++) {
        const cz = area.z + (r + 0.5) * cell;
        for (let c = 0; c < cols; c++) {
          const cx = area.x + (c + 0.5) * cell;
          if (cx > maxX || cz > maxZ) blocked[r * cols + c] = 1;
        }
      }
    } else {
      // Andar de cima: piso só nas salas; o vão da escada fica de fora (mesmo encostado numa sala).
      blocked.fill(1);
      const rooms = plan.rooms.filter(onLevel);
      for (const r of rooms) if (r.kind !== 'stairwell') stampRect(blocked, info, r.rect, 0);
      for (const r of rooms) if (r.kind === 'stairwell') stampRect(blocked, info, r.rect, 1);
    }
    for (const w of plan.walls) if (onLevel(w)) stampWall(blocked, info, w);
    for (const f of plan.furniture) if (onLevel(f)) stampFurniture(blocked, info, f);
    return new NavGrid(info, blocked);
  }

  isWalkable(x: number, z: number): boolean {
    return this.cellAt(x, z) >= 0;
  }

  nearestWalkable(p: Vec2): Vec2 {
    const [x, z] = p;
    if (this.cellAt(x, z) >= 0) return p;

    const { cell, originX, originZ } = this;
    const pc = Math.floor((x - originX) / cell);
    const pr = Math.floor((z - originZ) / cell);
    let best = -1;
    let bestD2 = Infinity;
    const consider = (c: number, r: number): void => {
      if (!this.free(c, r)) return;
      const dx = originX + (c + 0.5) * cell - x;
      const dz = originZ + (r + 0.5) * cell - z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = r * this.cols + c;
      }
    };

    const maxRing = Math.ceil(NEAREST_MAX_DIST / cell);
    for (let ring = 0; ring <= maxRing; ring++) {
      // Nenhuma célula do anel `ring` tem centro a menos de (ring - 0.5) * cell de p.
      if (best >= 0) {
        const minD = (ring - 0.5) * cell;
        if (minD * minD > bestD2) break;
      }
      for (let c = pc - ring; c <= pc + ring; c++) {
        consider(c, pr - ring);
        if (ring > 0) consider(c, pr + ring);
      }
      for (let r = pr - ring + 1; r <= pr + ring - 1; r++) {
        consider(pc - ring, r);
        consider(pc + ring, r);
      }
    }

    // Raro (ponto muito longe da área andável): varredura completa para nunca devolver bloqueado.
    if (best < 0) {
      for (let r = 0; r < this.rows; r++) {
        for (let c = 0; c < this.cols; c++) consider(c, r);
      }
    }
    if (best < 0) return [x, z];
    return [this.centerX(best), this.centerZ(best)];
  }

  findPath(from: Vec2, to: Vec2): Vec2[] | null {
    const startSnapped = this.cellAt(from[0], from[1]) < 0;
    const s = startSnapped ? this.nearestWalkable(from) : from;
    const g = this.cellAt(to[0], to[1]) >= 0 ? to : this.nearestWalkable(to);
    const sc = this.cellAt(s[0], s[1]);
    const gc = this.cellAt(g[0], g[1]);
    if (sc < 0 || gc < 0) return null;
    if (sc === gc) return [[g[0], g[1]]];

    const key = sc * this.size + gc;
    let cells: Int32Array | null;
    const hit = this.cache.get(key);
    if (hit !== undefined || this.cache.has(key)) {
      cells = hit ?? null;
      this.cache.delete(key);
      this.cache.set(key, cells);
    } else {
      cells = this.search(sc, gc);
      if (this.cache.size >= CACHE_SIZE) {
        const oldest = this.cache.keys().next().value;
        if (oldest !== undefined) this.cache.delete(oldest);
      }
      this.cache.set(key, cells);
    }
    if (!cells) return null;
    return this.smooth(cells, s, g, startSnapped);
  }

  lineClear(from: Vec2, to: Vec2): boolean {
    return this.traceClear(from[0], from[1], to[0], to[1]);
  }

  toAscii(): string {
    const lines: string[] = [];
    for (let r = 0; r < this.rows; r++) {
      let line = '';
      for (let c = 0; c < this.cols; c++) line += this.blocked[r * this.cols + c] ? '#' : '.';
      lines.push(line);
    }
    return lines.join('\n');
  }

  /** Uma grade por andar da planta (índice = andar); planta sem `levels` = só o térreo. */
  static forLevels(plan: FloorPlan, cell = 0.25): NavGrid[] {
    const count = plan.levels && plan.levels.length > 0 ? Math.max(...plan.levels.map((l) => l.index)) + 1 : 1;
    return Array.from({ length: count }, (_, level) => NavGrid.fromPlan(plan, cell, level));
  }

  /**
   * Decoração: dos `targets` alcançáveis a partir de `from` nesta grade, os que deixam de ser
   * com o móvel `f` a mais (índices em `targets`). Pontas encaixadas como no findPath; a
   * conectividade é a do A* (8 direções sem cortar quina = 4-vizinhança). Sem alocação por
   * chamada além do resultado: o alcance sem o móvel fica guardado por `from`.
   */
  lostWith(f: FurnitureSpec, from: Vec2, targets: readonly Vec2[]): number[] {
    const src = this.snapCell(from);
    if (src < 0 || targets.length === 0) return [];
    const key = `${src}`;
    if (this.baseReachKey !== key || !this.baseReach) {
      this.baseReach ??= new Uint8Array(this.size);
      const gen = this.flood(src, this.blocked);
      for (let i = 0; i < this.size; i++) this.baseReach[i] = this.seen[i] === gen ? 1 : 0;
      this.baseReachKey = key;
    }
    this.scratch ??= new Uint8Array(this.size);
    this.scratch.set(this.blocked);
    stampFurniture(this.scratch, this.info, f);
    const gen = this.scratch[src] ? -1 : this.flood(src, this.scratch);
    const lost: number[] = [];
    for (let k = 0; k < targets.length; k++) {
      const i = this.snapCell(targets[k]);
      if (i >= 0 && this.baseReach[i] && (gen < 0 || this.seen[i] !== gen)) lost.push(k);
    }
    return lost;
  }

  // ─── Internos ──────────────────────────────────────────────────────────────

  /** Índice da célula andável que contém (x, z); -1 se fora da grade ou bloqueada. */
  private cellAt(x: number, z: number): number {
    const c = Math.floor((x - this.originX) / this.cell);
    const r = Math.floor((z - this.originZ) / this.cell);
    // Comparação positiva também rejeita NaN.
    if (!(c >= 0 && c < this.cols && r >= 0 && r < this.rows)) return -1;
    const i = r * this.cols + c;
    return this.blocked[i] === 0 ? i : -1;
  }

  private free(c: number, r: number): boolean {
    return c >= 0 && c < this.cols && r >= 0 && r < this.rows && this.blocked[r * this.cols + c] === 0;
  }

  /** Célula andável do ponto, ou a mais próxima (como as pontas do findPath); -1 se nenhuma. */
  private snapCell(p: Vec2): number {
    const i = this.cellAt(p[0], p[1]);
    if (i >= 0) return i;
    const q = this.nearestWalkable(p);
    return this.cellAt(q[0], q[1]);
  }

  /** Marca em `seen` (com a geração devolvida) as células livres em `grid` ligadas a `start` (4-vizinhança). */
  private flood(start: number, grid: Uint8Array): number {
    const { cols, rows, seen } = this;
    const gen = this.nextGen();
    const queue = this.heap;
    let head = 0;
    let tail = 0;
    seen[start] = gen;
    queue[tail++] = start;
    while (head < tail) {
      const i = queue[head++];
      const c = i % cols;
      const r = (i / cols) | 0;
      if (c > 0 && grid[i - 1] === 0 && seen[i - 1] !== gen) {
        seen[i - 1] = gen;
        queue[tail++] = i - 1;
      }
      if (c < cols - 1 && grid[i + 1] === 0 && seen[i + 1] !== gen) {
        seen[i + 1] = gen;
        queue[tail++] = i + 1;
      }
      if (r > 0 && grid[i - cols] === 0 && seen[i - cols] !== gen) {
        seen[i - cols] = gen;
        queue[tail++] = i - cols;
      }
      if (r < rows - 1 && grid[i + cols] === 0 && seen[i + cols] !== gen) {
        seen[i + cols] = gen;
        queue[tail++] = i + cols;
      }
    }
    return gen;
  }

  private centerX(i: number): number {
    return this.originX + ((i % this.cols) + 0.5) * this.cell;
  }

  private centerZ(i: number): number {
    return this.originZ + (((i / this.cols) | 0) + 0.5) * this.cell;
  }

  private nextGen(): number {
    this.gen = (this.gen + 1) >>> 0;
    if (this.gen === 0) {
      this.seen.fill(0);
      this.gen = 1;
    }
    return this.gen;
  }

  /** A* 8 direções (custo 1 / √2 em células), sem cortar quina. Devolve as células início → fim. */
  private search(start: number, goal: number): Int32Array | null {
    const { cols, rows, blocked, gScore, fScore, parent, seen, state } = this;
    const gen = this.nextGen();
    const goalR = (goal / cols) | 0;
    const goalC = goal - goalR * cols;
    const startR = (start / cols) | 0;

    this.heapSize = 0;
    seen[start] = gen;
    state[start] = OPEN;
    gScore[start] = 0;
    parent[start] = -1;
    fScore[start] = heuristic(start - startR * cols, startR, goalC, goalR);
    this.push(start);

    const SQRT2 = Math.SQRT2;
    let expansions = 0;
    while (this.heapSize > 0) {
      const cur = this.pop();
      if (cur === goal) return this.reconstruct(goal);
      state[cur] = CLOSED;
      if (++expansions > MAX_EXPANSIONS) return null;

      const r = (cur / cols) | 0;
      const c = cur - r * cols;
      const g0 = gScore[cur];
      const n = r > 0 && blocked[cur - cols] === 0;
      const s = r < rows - 1 && blocked[cur + cols] === 0;
      const w = c > 0 && blocked[cur - 1] === 0;
      const e = c < cols - 1 && blocked[cur + 1] === 0;

      if (n) this.relax(cur - cols, cur, g0 + 1, c, r - 1, goalC, goalR, gen);
      if (s) this.relax(cur + cols, cur, g0 + 1, c, r + 1, goalC, goalR, gen);
      if (w) this.relax(cur - 1, cur, g0 + 1, c - 1, r, goalC, goalR, gen);
      if (e) this.relax(cur + 1, cur, g0 + 1, c + 1, r, goalC, goalR, gen);
      if (n && w && blocked[cur - cols - 1] === 0) this.relax(cur - cols - 1, cur, g0 + SQRT2, c - 1, r - 1, goalC, goalR, gen);
      if (n && e && blocked[cur - cols + 1] === 0) this.relax(cur - cols + 1, cur, g0 + SQRT2, c + 1, r - 1, goalC, goalR, gen);
      if (s && w && blocked[cur + cols - 1] === 0) this.relax(cur + cols - 1, cur, g0 + SQRT2, c - 1, r + 1, goalC, goalR, gen);
      if (s && e && blocked[cur + cols + 1] === 0) this.relax(cur + cols + 1, cur, g0 + SQRT2, c + 1, r + 1, goalC, goalR, gen);
    }
    return null;
  }

  private relax(nb: number, from: number, ng: number, nc: number, nr: number, goalC: number, goalR: number, gen: number): void {
    if (this.seen[nb] === gen) {
      if (this.state[nb] === CLOSED || ng >= this.gScore[nb]) return;
      this.gScore[nb] = ng;
      this.parent[nb] = from;
      this.fScore[nb] = ng + heuristic(nc, nr, goalC, goalR);
      this.siftUp(this.heapPos[nb]);
      return;
    }
    this.seen[nb] = gen;
    this.state[nb] = OPEN;
    this.gScore[nb] = ng;
    this.parent[nb] = from;
    this.fScore[nb] = ng + heuristic(nc, nr, goalC, goalR);
    this.push(nb);
  }

  private reconstruct(goal: number): Int32Array {
    let len = 0;
    for (let i = goal; i !== -1; i = this.parent[i]) len++;
    const out = new Int32Array(len);
    for (let i = goal, k = len - 1; i !== -1; i = this.parent[i], k--) out[k] = i;
    return out;
  }

  private push(node: number): void {
    const i = this.heapSize++;
    this.heap[i] = node;
    this.heapPos[node] = i;
    this.siftUp(i);
  }

  private pop(): number {
    const { heap, heapPos } = this;
    const top = heap[0];
    const last = heap[--this.heapSize];
    if (this.heapSize > 0) {
      heap[0] = last;
      heapPos[last] = 0;
      this.siftDown(0);
    }
    return top;
  }

  private siftUp(start: number): void {
    const { heap, heapPos, fScore } = this;
    const node = heap[start];
    const f = fScore[node];
    let i = start;
    while (i > 0) {
      const p = (i - 1) >> 1;
      const pn = heap[p];
      if (fScore[pn] <= f) break;
      heap[i] = pn;
      heapPos[pn] = i;
      i = p;
    }
    heap[i] = node;
    heapPos[node] = i;
  }

  private siftDown(start: number): void {
    const { heap, heapPos, fScore } = this;
    const size = this.heapSize;
    const node = heap[start];
    const f = fScore[node];
    let i = start;
    for (;;) {
      const l = 2 * i + 1;
      if (l >= size) break;
      const rr = l + 1;
      const child = rr < size && fScore[heap[rr]] < fScore[heap[l]] ? rr : l;
      const cn = heap[child];
      if (fScore[cn] >= f) break;
      heap[i] = cn;
      heapPos[cn] = i;
      i = child;
    }
    heap[i] = node;
    heapPos[node] = i;
  }

  /**
   * String pulling guloso: a partir da âncora, pula o próximo ponto enquanto houver
   * visada até o seguinte. Pontos intermediários = centros das células do A*; as
   * pontas usam as posições exatas (s dentro da 1a célula, g dentro da última).
   */
  private smooth(cells: Int32Array, s: Vec2, g: Vec2, includeStart: boolean): Vec2[] {
    const out: Vec2[] = [];
    if (includeStart) out.push([s[0], s[1]]);
    let ax = s[0];
    let az = s[1];
    const last = cells.length - 1;
    for (let i = 1; i < last; i++) {
      const nx = i + 1 === last ? g[0] : this.centerX(cells[i + 1]);
      const nz = i + 1 === last ? g[1] : this.centerZ(cells[i + 1]);
      if (this.traceClear(ax, az, nx, nz)) continue;
      ax = this.centerX(cells[i]);
      az = this.centerZ(cells[i]);
      out.push([ax, az]);
    }
    out.push([g[0], g[1]]);
    return out;
  }

  /**
   * Visada por travessia exata das células (DDA/supercover) em vez de amostragem:
   * não pula quina de célula bloqueada. Ao passar exatamente por um vértice, exige
   * as duas células laterais livres (mesma regra do A* sem cortar quina). A folga
   * de paredes/móveis já está embutida nas células bloqueadas.
   */
  private traceClear(x0: number, z0: number, x1: number, z1: number): boolean {
    const inv = 1 / this.cell;
    const gx0 = (x0 - this.originX) * inv;
    const gz0 = (z0 - this.originZ) * inv;
    const gx1 = (x1 - this.originX) * inv;
    const gz1 = (z1 - this.originZ) * inv;
    let c = Math.floor(gx0);
    let r = Math.floor(gz0);
    if (!this.free(c, r)) return false;
    const dx = gx1 - gx0;
    const dz = gz1 - gz0;
    const stepC = dx > 0 ? 1 : dx < 0 ? -1 : 0;
    const stepR = dz > 0 ? 1 : dz < 0 ? -1 : 0;
    const tDeltaC = stepC !== 0 ? Math.abs(1 / dx) : Infinity;
    const tDeltaR = stepR !== 0 ? Math.abs(1 / dz) : Infinity;
    let tMaxC = stepC > 0 ? (c + 1 - gx0) / dx : stepC < 0 ? (c - gx0) / dx : Infinity;
    let tMaxR = stepR > 0 ? (r + 1 - gz0) / dz : stepR < 0 ? (r - gz0) / dz : Infinity;
    let steps = Math.abs(Math.floor(gx1) - c) + Math.abs(Math.floor(gz1) - r);
    while (steps > 0) {
      const diff = tMaxC - tMaxR;
      if (steps >= 2 && diff > -CORNER_EPS && diff < CORNER_EPS) {
        if (!this.free(c + stepC, r) || !this.free(c, r + stepR)) return false;
        c += stepC;
        r += stepR;
        tMaxC += tDeltaC;
        tMaxR += tDeltaR;
        steps -= 2;
      } else if (tMaxC < tMaxR) {
        c += stepC;
        tMaxC += tDeltaC;
        steps--;
      } else {
        r += stepR;
        tMaxR += tDeltaR;
        steps--;
      }
      if (!this.free(c, r)) return false;
    }
    return true;
  }
}
