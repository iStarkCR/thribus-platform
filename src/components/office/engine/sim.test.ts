import { describe, expect, it } from 'vitest';
import { dialogue as realDialogue } from './dialogue';
import type { MaintenanceDialogue, RooftopDialogue } from './dialogue';
import { FURNITURE_SIZES, LEVEL_H } from './furniture-sizes';
import { buildFloorPlan } from './layout';
import { NavGrid } from './nav';
import { OfficeSim } from './sim';
import { CEO_ID, MEETING_HEAD_GROUP } from './types';
import type {
  AgentPose,
  AgentWork,
  DemandEvent,
  DialogueApi,
  FloorPlan,
  FurnitureSpec,
  NavLike,
  OfficeAgent,
  OfficeAgentStatus,
  OfficeInput,
  OfficeSector,
  RoomSpec,
  SimEvent,
  Spot,
  StairLink,
  Vec2,
  WallSpec,
} from './types';

// ─── Fixtures ────────────────────────────────────────────────────────────────

function room(id: string, kind: RoomSpec['kind'], x: number, z: number, w: number, d: number): RoomSpec {
  return { id, kind, label: id, rect: { x, z, w, d }, floor: 'wood', accent: '#6B8F5E' };
}

function sit(id: string, kind: Spot['kind'], x: number, z: number, rot: number, roomId: string, extra: Partial<Spot> = {}): Spot {
  return { id, kind, x, z, rot, pose: 'sit', seatY: 0.32, roomId, approach: [x + Math.sin(rot) * 0.6, z + Math.cos(rot) * 0.6], ...extra };
}

function stand(id: string, kind: Spot['kind'], x: number, z: number, rot: number, roomId: string, extra: Partial<Spot> = {}): Spot {
  return { id, kind, x, z, rot, pose: 'stand', roomId, ...extra };
}

/**
 * Planta mínima: sala de setor com 3 mesas, lounge (café, água, 2 sofás, par de
 * standTalk), banheiro (cabine + pia), sala do COO (mesa + visitante), sala de
 * reunião (anfitrião + 3 cadeiras) e entrada do lado de fora.
 */
function makePlan(): FloorPlan {
  const spots: Spot[] = [
    sit('desk-a1', 'desk', 1.5, 2, Math.PI, 'sec', { agentId: 'a1' }),
    sit('desk-a2', 'desk', 4, 2, Math.PI, 'sec', { agentId: 'a2' }),
    sit('desk-a3', 'desk', 6.5, 2, Math.PI, 'sec', { agentId: 'a3' }),
    sit('coo-desk', 'cooDesk', 3, 9, Math.PI, 'coo', { agentId: 'sup' }),
    stand('coo-visitor', 'visitor', 3, 10.6, Math.PI, 'coo'),
    stand('coffee', 'coffee', 10, 1, Math.PI, 'lounge', { approach: [10, 1.6] }),
    stand('water', 'water', 12, 1, Math.PI, 'lounge'),
    sit('sofa-1', 'sofa', 11, 4, Math.PI, 'lounge', { group: 'sofaA', seatY: 0.34 }),
    sit('sofa-2', 'sofa', 12, 4, Math.PI, 'lounge', { group: 'sofaA', seatY: 0.34 }),
    stand('talk-1', 'standTalk', 16, 2, Math.PI / 2, 'lounge', { group: 'talkA' }),
    stand('talk-2', 'standTalk', 17, 2, -Math.PI / 2, 'lounge', { group: 'talkA' }),
    stand('toilet', 'toilet', 16, 10, 0, 'bath'),
    stand('sink', 'sink', 18, 8, Math.PI, 'bath'),
    stand('meet-host', 'meetingHost', 7, 9, Math.PI / 2, 'meet'),
    sit('meet-1', 'meeting', 9, 8, -Math.PI / 2, 'meet'),
    sit('meet-2', 'meeting', 9, 9, -Math.PI / 2, 'meet'),
    sit('meet-3', 'meeting', 9, 10, -Math.PI / 2, 'meet'),
  ];
  return {
    bounds: { x: 0, z: 0, w: 20, d: 12 },
    site: { x: -5, z: -5, w: 30, d: 22 },
    rooms: [
      room('sec', 'sector', 0, 0, 8, 6),
      room('lounge', 'lounge', 8, 0, 12, 6),
      room('coo', 'coo', 0, 6, 6, 6),
      room('meet', 'meeting', 6, 6, 8, 6),
      room('bath', 'bathroom', 14, 6, 6, 6),
    ],
    walls: [],
    furniture: [],
    spots,
    entrance: [-2, 6],
    deskByAgent: { a1: 'desk-a1', a2: 'desk-a2', a3: 'desk-a3', sup: 'coo-desk' },
    roomBySector: { s1: 'sec' },
    companyName: 'Teste',
  };
}

/** Caminho reto: o destino é o único ponto. */
const straightNav: NavLike = {
  findPath: (_from: Vec2, to: Vec2) => [[to[0], to[1]]],
  nearestWalkable: (p: Vec2) => p,
  isWalkable: () => true,
  lineClear: () => true,
};

const fakeDialogue: DialogueApi & MaintenanceDialogue & RooftopDialogue = {
  topicFor: () => 'general',
  smallTalk: (a, b) => [
    { speaker: 0, text: `oi ${b.name}` },
    { speaker: 1, text: `oi ${a.name}` },
    { speaker: 0, text: 'tudo certo?' },
    { speaker: 1, text: 'tudo.' },
  ],
  soloLine: (_p, place, rng) => (rng() < 0.5 ? `solo ${place}` : null),
  delegate: (toName, title) => `delegate ${toName} ${title}`,
  acceptDelegation: (fromName) => `accept ${fromName}`,
  handoff: (toName, title) => `handoff ${toName} ${title}`,
  thanksHandoff: (fromName) => `thanks ${fromName}`,
  escalate: (supName, title) => `escalate ${supName} ${title}`,
  reassure: (name) => `reassure ${name}`,
  done: (title) => `done ${title}`,
  started: (title) => `started ${title}`,
  waiting: (title) => `waiting ${title}`,
  working: (title) => `working ${title}`,
  kickoffOpen: (title) => `open ${title}`,
  kickoffMember: (title) => `member ${title}`,
  allHandsOpen: () => 'allhands open',
  allHandsMember: (title) => `allhands ${title ?? '-'}`,
  ceoReport: (ceoName, doneToday, open) => `report ${ceoName} ${doneToday} ${open}`,
  ceoReply: () => 'reply',
  poolLine: () => 'pool',
  gameLine: () => 'game',
  trainingOpen: () => 'training open',
  trainingMember: () => 'training member',
  studioLine: () => 'studio',
  serverLine: (component) => `server ${component ?? '-'}`,
  maintenanceLine: (component) => `maintenance ${component}`,
  rooftopLine: (rng) => (rng() < 0.5 ? 'rooftop solo' : null),
  rooftopTalk: (a, b) => [
    { speaker: 0, text: `laje ${b.name}` },
    { speaker: 1, text: `laje ${a.name}` },
    { speaker: 0, text: 'que vista' },
  ],
};

const SECTORS: OfficeSector[] = [
  { id: 's1', name: 'Tecnologia', color: '#6B8F5E', sortOrder: 0 },
  { id: 's2', name: 'Receita', color: '#C6A45A', sortOrder: 1 },
];

function makeAgents(): OfficeAgent[] {
  return [
    { id: 'a1', name: 'Atena', role: 'Dev', sectorId: 's1', status: 'online', isSupervisor: false },
    { id: 'a2', name: 'Ogilvy', role: 'Dev', sectorId: 's1', status: 'online', isSupervisor: false },
    { id: 'a3', name: 'Turing', role: 'Vendas', sectorId: 's2', status: 'online', isSupervisor: false },
    { id: 'sup', name: 'Bukowiski', role: 'COO', sectorId: null, status: 'online', isSupervisor: true },
  ];
}

function makeSim(seed = 7, agents = makeAgents()): { sim: OfficeSim; plan: FloorPlan } {
  const plan = makePlan();
  const sim = new OfficeSim(plan, straightNav, agents, SECTORS, {
    seed,
    dialogue: fakeDialogue,
    ceoId: CEO_ID,
    supervisorId: 'sup',
    ceoName: 'Charles',
  });
  return { sim, plan };
}

const DT = 0.1;

/** Roda `seconds` de simulação; `each` recebe os eventos de cada passo. */
function run(sim: OfficeSim, seconds: number, each?: (events: SimEvent[], step: number) => void): SimEvent[] {
  const all: SimEvent[] = [];
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) {
    sim.update(DT, i * DT * 1000);
    const ev = sim.drainEvents();
    if (each) each(ev, i);
    for (const e of ev) all.push(e);
  }
  return all;
}

function work(partial: Partial<AgentWork>): AgentWork {
  return { doing: [], waiting: [], error: [], todo: [], doneToday: 0, ...partial };
}

function says(events: SimEvent[], agentId: string): Array<Extract<SimEvent, { type: 'say' }>> {
  return events.filter((e): e is Extract<SimEvent, { type: 'say' }> => e.type === 'say' && e.agentId === agentId);
}

// ─── Testes ──────────────────────────────────────────────────────────────────

describe('OfficeSim', () => {
  it('todos começam sentados na própria mesa', () => {
    const { sim, plan } = makeSim();
    for (const id of ['a1', 'a2', 'a3', 'sup']) {
      const desk = plan.spots.find((s) => s.id === plan.deskByAgent[id]) as Spot;
      const p = sim.getPose(id);
      expect(p).toBeDefined();
      if (!p) continue;
      expect(p.x).toBeCloseTo(desk.x, 5);
      expect(p.z).toBeCloseTo(desk.z, 5);
      expect(p.y).toBeCloseTo(desk.seatY ?? 0.32, 5);
      expect(p.yaw).toBeCloseTo(desk.rot, 5);
      expect(p.visible).toBe(true);
      expect(['sit', 'sitType']).toContain(p.anim);
    }
    sim.update(DT, 0);
    const ev = sim.drainEvents();
    for (const id of ['a1', 'a2', 'a3', 'sup']) {
      const p = sim.getPose(id);
      expect(p && ['sit', 'sitType'].includes(p.anim)).toBe(true);
      expect(p?.speed).toBe(0);
      expect(ev.some((e) => e.type === 'monitor' && e.agentId === id && e.on)).toBe(true);
    }
  });

  it('sem trabalho: em 10 min alguém pega café ou senta no sofá, há conversa e as poses ficam finitas', () => {
    const { sim } = makeSim();
    const visited = new Set<string>();
    let chats = 0;
    let feedChat = 0;
    let firstUp = Infinity;
    run(sim, 600, (ev, step) => {
      const occ = sim.debugOccupancy();
      for (const spotId of Object.values(occ.at)) if (spotId) visited.add(spotId);
      for (const e of ev) {
        if (e.type === 'say' && e.kind === 'chat') {
          chats++;
          expect(e.durationMs).toBe(3400);
        }
        if (e.type === 'feed' && e.kind === 'chat') feedChat++;
      }
      for (const p of sim.poses()) {
        expect(Number.isFinite(p.x) && Number.isFinite(p.z) && Number.isFinite(p.y) && Number.isFinite(p.yaw) && Number.isFinite(p.speed)).toBe(true);
        if (p.speed > 0 && firstUp === Infinity) firstUp = step * DT;
      }
    });
    expect(visited.has('coffee') || visited.has('sofa-1') || visited.has('sofa-2')).toBe(true);
    expect(chats).toBeGreaterThan(0);
    expect(feedChat).toBeGreaterThan(0);
    // A cena precisa parecer viva logo de cara.
    expect(firstUp).toBeLessThan(60);
  });

  it('nunca dois agentes ocupam o mesmo spot ao mesmo tempo', () => {
    for (const seed of [1, 2, 3]) {
      const { sim } = makeSim(seed);
      run(sim, 600, () => {
        const { at, reserved } = sim.debugOccupancy();
        const seen = new Set<string>();
        for (const [agentId, spotId] of Object.entries(at)) {
          if (!spotId) continue;
          expect(seen.has(spotId)).toBe(false);
          seen.add(spotId);
          // Quem está fisicamente num spot é o dono da reserva dele.
          expect(reserved[spotId]).toBe(agentId);
        }
      });
    }
  });

  it('delegação do supervisor: quem recebe vai até a sala dele, o supervisor espera na mesa', () => {
    const { sim } = makeSim();
    sim.pushEvents([{ kind: 'delegation', from: 'sup', to: 'a1', title: 'Relatório mensal', demandId: 'd1' }]);
    const first = sim.drainEvents();
    expect(first).toContainEqual({ type: 'packet', from: 'sup', to: 'a1', label: 'Relatório mensal' });
    expect(first.some((e) => e.type === 'feed' && e.kind === 'delegation' && e.text === 'Bukowiski delegou para Atena: Relatório mensal')).toBe(true);

    let visited = false;
    let supLeftDesk = false;
    let delegatedWhileVisiting = false;
    const events = run(sim, 90, (ev) => {
      const at = sim.debugOccupancy().at;
      if (at.a1 === 'coo-visitor') visited = true;
      if (!visited && at.sup !== 'coo-desk') supLeftDesk = true;
      if (at.a1 === 'coo-visitor' && ev.some((e) => e.type === 'say' && e.agentId === 'sup' && e.text === 'delegate Atena Relatório mensal')) {
        delegatedWhileVisiting = true;
      }
    });
    expect(visited).toBe(true);
    expect(supLeftDesk).toBe(false);
    expect(delegatedWhileVisiting).toBe(true);
    expect(says(events, 'a1').some((e) => e.text === 'accept Bukowiski')).toBe(true);
    // Visita acabou: cada um na sua mesa.
    expect(sim.debugOccupancy().at.a1).toBe('desk-a1');
    expect(sim.debugOccupancy().at.sup).toBe('coo-desk');
  });

  it('supervisor em reunião: quem foi chamado só conversa depois que ele volta para a mesa', () => {
    const { sim } = makeSim();
    sim.pushEvents([{ kind: 'kickoff', lead: 'sup', members: ['a2', 'a3'], title: 'Planejamento', demandId: 'k1' }]);
    run(sim, 3);
    sim.pushEvents([{ kind: 'delegation', from: 'sup', to: 'a1', title: 'Relatório mensal', demandId: 'd9' }]);
    let talkedAwayFromDesk = false;
    let talked = false;
    run(sim, 240, (ev) => {
      for (const e of ev) {
        if (e.type !== 'say' || e.agentId !== 'sup' || e.text !== 'delegate Atena Relatório mensal') continue;
        talked = true;
        if (sim.debugOccupancy().at.sup !== 'coo-desk') talkedAwayFromDesk = true;
      }
    });
    expect(talked).toBe(true);
    expect(talkedAwayFromDesk).toBe(false);
  });

  it('reunião geral: todos vão para a sala (cadeiras + em pé) e voltam às mesas ao encerrar', () => {
    const { sim } = makeSim();
    expect(sim.callAllHands()).toBe(true);
    expect(sim.allHandsActive()).toBe(true);
    const meetingSpots = new Set(['meet-host', 'meet-1', 'meet-2', 'meet-3']);
    let allIn = false;
    const events = run(sim, 60, () => {
      const at = sim.debugOccupancy().at;
      if (['a1', 'a2', 'a3', 'sup'].every((id) => at[id] && (meetingSpots.has(at[id] as string) || (at[id] as string).startsWith('allhands-stand')))) {
        allIn = true;
      }
    });
    expect(allIn).toBe(true);
    expect(events.some((e) => e.type === 'say' && e.text === 'allhands open')).toBe(true);
    sim.endAllHands();
    expect(sim.allHandsActive()).toBe(false);
    run(sim, 40);
    const at = sim.debugOccupancy().at;
    expect(at.a1).toBe('desk-a1');
    expect(at.sup).toBe('coo-desk');
  });

  it('avatar controlado: anda até o clique, obedece ao teclado e volta a decidir sozinho ao soltar', () => {
    const agents: OfficeAgent[] = [...makeAgents(), { id: CEO_ID, name: 'Charles', role: 'CEO', sectorId: null, status: 'online', isSupervisor: false, human: true }];
    const { sim } = makeSim(7, agents);
    sim.setControlled(CEO_ID, true);
    expect(sim.commandMove(CEO_ID, 15, 3)).toBe(true);
    run(sim, 30);
    let p = sim.getPose(CEO_ID);
    expect(p && Math.hypot(p.x - 15, p.z - 3)).toBeLessThan(0.05);
    expect(p?.speed).toBe(0);
    // Parado no ponto: não decide ir a lugar nenhum sozinho.
    run(sim, 60);
    p = sim.getPose(CEO_ID);
    expect(p && Math.hypot(p.x - 15, p.z - 3)).toBeLessThan(0.05);
    // Clique perto do sofá: senta nele.
    sim.commandMove(CEO_ID, 11.2, 4.1);
    run(sim, 20);
    expect(sim.debugOccupancy().at[CEO_ID]).toBe('sofa-1');
    // Teclado: levanta e anda para +X.
    sim.steer(CEO_ID, 1, 0);
    run(sim, 3);
    p = sim.getPose(CEO_ID);
    expect(p && p.x).toBeGreaterThan(11.5);
    expect(sim.debugOccupancy().at[CEO_ID]).toBe(null);
    sim.steer(CEO_ID, 0, 0);
    sim.setControlled(CEO_ID, false);
    run(sim, 5);
    // Solto: volta a decidir sozinho (sem mesa nesta planta, fica circulando).
    expect(['Explorando o escritório', 'Sentado', 'Andando pelo escritório']).not.toContain(sim.getPose(CEO_ID)?.activityLabel);
  });

  it('delegação do CEO: pacote, feed "Você delegou" e aceite do destinatário', () => {
    const { sim } = makeSim();
    sim.pushEvents([{ kind: 'delegation', from: CEO_ID, to: 'a3', title: 'Proposta', demandId: 'd2' }]);
    const events = [...sim.drainEvents(), ...run(sim, 3)];
    expect(events).toContainEqual({ type: 'packet', from: CEO_ID, to: 'a3', label: 'Proposta' });
    expect(events.some((e) => e.type === 'feed' && e.kind === 'delegation' && e.text === 'Você delegou para Turing: Proposta')).toBe(true);
    expect(says(events, 'a3').some((e) => e.text === 'accept Charles')).toBe(true);
  });

  it('handoff: pacote, feed, papéis na mão e agradecimento', () => {
    const { sim } = makeSim();
    sim.pushEvents([{ kind: 'handoff', from: 'a2', to: 'a3', title: 'Briefing', demandId: 'd3' }]);
    let papers = false;
    const events = [
      ...sim.drainEvents(),
      ...run(sim, 60, () => {
        if (sim.getPose('a2')?.held === 'papers') papers = true;
      }),
    ];
    expect(events).toContainEqual({ type: 'packet', from: 'a2', to: 'a3', label: 'Briefing' });
    expect(events.some((e) => e.type === 'feed' && e.kind === 'handoff' && e.text === 'Ogilvy entregou para Turing: Briefing')).toBe(true);
    expect(papers).toBe(true);
    expect(says(events, 'a2').some((e) => e.text === 'handoff Turing Briefing')).toBe(true);
    expect(says(events, 'a3').some((e) => e.text === 'thanks Ogilvy')).toBe(true);
  });

  it('erro: vai ao visitante do COO, escala e o supervisor tranquiliza (uma vez por demanda)', () => {
    const { sim } = makeSim();
    const w = new Map<string, AgentWork>([['a3', work({ error: [{ id: 'd9', title: 'Integração' }] })]]);
    sim.setWork(w);
    sim.pushEvents([{ kind: 'error', agentId: 'a3', title: 'Integração', demandId: 'd9' }]);
    let reachedVisitor = false;
    const events = [
      ...sim.drainEvents(),
      ...run(sim, 60, () => {
        if (sim.debugOccupancy().at.a3 === 'coo-visitor') reachedVisitor = true;
        expect(sim.getPose('a3')?.indicator === 'error' || sim.getPose('a3')?.indicator === 'talking').toBe(true);
      }),
    ];
    expect(reachedVisitor).toBe(true);
    expect(events.filter((e) => e.type === 'feed' && e.kind === 'error')).toHaveLength(1);
    expect(says(events, 'a3').filter((e) => e.text === 'escalate Bukowiski Integração')).toHaveLength(1);
    expect(says(events, 'sup').some((e) => e.text === 'reassure Turing')).toBe(true);
    // Reaplicar o mesmo trabalho não gera novo escalonamento.
    sim.setWork(w);
    const again = run(sim, 60);
    expect(says(again, 'a3').some((e) => e.text.startsWith('escalate'))).toBe(false);
  });

  it('kickoff: reunião com anfitrião apresentando e membros sentados', () => {
    const { sim } = makeSim();
    sim.pushEvents([{ kind: 'kickoff', lead: 'a1', members: ['a2', 'a3'], title: 'Lançamento', demandId: 'd5' }]);
    let presenting = false;
    let seated = 0;
    const events = [
      ...sim.drainEvents(),
      ...run(sim, 90, () => {
        const at = sim.debugOccupancy().at;
        if (at.a1 === 'meet-host' && sim.getPose('a1')?.anim === 'present') presenting = true;
        if (at.a2?.startsWith('meet-') && sim.getPose('a2')?.y && sim.getPose('a2')?.activity === 'meeting') seated++;
      }),
    ];
    expect(events.some((e) => e.type === 'feed' && e.kind === 'meeting' && e.text === 'Reunião: Lançamento')).toBe(true);
    expect(presenting).toBe(true);
    expect(seated).toBeGreaterThan(0);
    expect(says(events, 'a1').some((e) => e.text === 'open Lançamento')).toBe(true);
    expect(says(events, 'a2').some((e) => e.text === 'member Lançamento') || says(events, 'a3').some((e) => e.text === 'member Lançamento')).toBe(true);
  });

  it('offline: vai até a entrada e some; voltando, reaparece na entrada e volta à mesa', () => {
    const { sim, plan } = makeSim();
    run(sim, 5);
    sim.setStatus('a2', 'offline');
    let gone = -1;
    const events = run(sim, 60, (_ev, step) => {
      const p = sim.getPose('a2');
      if (gone < 0 && p && !p.visible) gone = step;
    });
    expect(gone).toBeGreaterThanOrEqual(0);
    const p = sim.getPose('a2');
    expect(p?.visible).toBe(false);
    expect(p?.activity).toBe('away');
    expect(p?.indicator).toBe('away');
    expect(p?.x).toBeCloseTo(plan.entrance[0], 3);
    expect(p?.z).toBeCloseTo(plan.entrance[1], 3);
    const mon = events.filter((e): e is Extract<SimEvent, { type: 'monitor' }> => e.type === 'monitor' && e.agentId === 'a2');
    expect(mon[mon.length - 1]?.on).toBe(false);

    sim.setStatus('a2', 'online');
    sim.update(DT, 0);
    const back = sim.getPose('a2');
    expect(back?.visible).toBe(true);
    expect(Math.hypot((back?.x ?? 0) - plan.entrance[0], (back?.z ?? 0) - plan.entrance[1])).toBeLessThan(0.5);
    let atDesk = false;
    run(sim, 30, () => {
      if (sim.debugOccupancy().at.a2 === 'desk-a2') atDesk = true;
    });
    expect(atDesk).toBe(true);
  });

  it('agente que começa offline fica invisível e com monitor desligado', () => {
    const agents = makeAgents().map((a) => (a.id === 'a3' ? { ...a, status: 'offline' as const } : a));
    const { sim } = makeSim(7, agents);
    const events = run(sim, 30);
    expect(sim.getPose('a3')?.visible).toBe(false);
    expect(events.some((e) => e.type === 'monitor' && e.agentId === 'a3' && !e.on && e.activity === 0)).toBe(true);
    expect(events.some((e) => e.type === 'say' && e.agentId === 'a3')).toBe(false);
  });

  it('mesmo seed reproduz as mesmas posições após 2 min', () => {
    const a = makeSim(42).sim;
    const b = makeSim(42).sim;
    run(a, 120);
    run(b, 120);
    const pa = a.poses().map((p) => [p.id, p.x, p.z, p.yaw, p.anim, p.visible]);
    const pb = b.poses().map((p) => [p.id, p.x, p.z, p.yaw, p.anim, p.visible]);
    expect(pa).toEqual(pb);
    const c = makeSim(43).sim;
    run(c, 120);
    const pc = c.poses().map((p) => [p.id, p.x, p.z, p.yaw, p.anim, p.visible]);
    expect(pc).not.toEqual(pa);
  });

  it('com demanda em andamento passa mais de 60% do tempo digitando na mesa', () => {
    const { sim } = makeSim(11);
    sim.setWork(new Map([['a1', work({ doing: [{ id: 'd1', title: 'API de cobrança' }] })]]));
    let typing = 0;
    let total = 0;
    let thinkBubbles = 0;
    run(sim, 600, (ev) => {
      const p = sim.getPose('a1');
      total++;
      if (p?.anim === 'sitType') typing++;
      expect(p?.indicator === 'working' || p?.indicator === 'talking').toBe(true);
      for (const e of ev) if (e.type === 'say' && e.agentId === 'a1' && e.text === 'working API de cobrança') thinkBubbles++;
    });
    expect(typing / total).toBeGreaterThan(0.6);
    expect(thinkBubbles).toBeGreaterThan(2);
    expect(sim.getPose('a1')?.activityLabel.startsWith('Trabalhando em:') || sim.getPose('a1')?.activity !== 'working').toBe(true);
  });

  it('waiting: pensa na mesa com indicador âmbar e rótulo de aprovação', () => {
    const { sim } = makeSim(5);
    sim.setWork(new Map([['a2', work({ waiting: [{ id: 'd7', title: 'Contrato' }] })]]));
    run(sim, 30);
    const p = sim.getPose('a2');
    expect(p?.indicator === 'waiting' || p?.indicator === 'talking').toBe(true);
    if (sim.debugOccupancy().at.a2 === 'desk-a2') {
      expect(p?.anim).toBe('think');
      expect(p?.activityLabel).toBe('Aguardando aprovação: Contrato');
    }
  });

  it('CEO humano fica na mesa e recebe o resumo do supervisor', () => {
    const plan = makePlan();
    plan.spots.push(sit('ceo-desk', 'ceoDesk', 1.5, 10, Math.PI, 'coo', { agentId: CEO_ID }));
    plan.deskByAgent[CEO_ID] = 'ceo-desk';
    const agents: OfficeAgent[] = [
      ...makeAgents(),
      { id: CEO_ID, name: 'Charles', role: 'CEO', sectorId: null, status: 'online', isSupervisor: false, human: true },
    ];
    const sim = new OfficeSim(plan, straightNav, agents, SECTORS, {
      seed: 3,
      dialogue: fakeDialogue,
      ceoId: CEO_ID,
      supervisorId: 'sup',
      ceoName: 'Charles',
    });
    sim.setWork(
      new Map([
        ['a1', work({ doing: [{ id: 'x1', title: 'A' }], doneToday: 2 })],
        ['a2', work({ waiting: [{ id: 'x2', title: 'B' }], doneToday: 1 })],
      ]),
    );
    let atDesk = 0;
    let total = 0;
    const events = run(sim, 900, () => {
      total++;
      if (sim.debugOccupancy().at[CEO_ID] === 'ceo-desk') atDesk++;
    });
    expect(atDesk / total).toBeGreaterThan(0.8);
    expect(says(events, 'sup').some((e) => e.text === 'report Charles 3 2')).toBe(true);
    expect(says(events, CEO_ID).some((e) => e.text === 'reply')).toBe(true);
  });

  it('say() da UI emite balão com a duração pedida', () => {
    const { sim } = makeSim();
    sim.say('a1', 'Olá', 'chat', 5000);
    expect(sim.drainEvents()).toContainEqual({ type: 'say', agentId: 'a1', text: 'Olá', kind: 'chat', durationMs: 5000 });
    expect(sim.drainEvents()).toHaveLength(0);
  });

  it('interromper no meio do encaixe: sentar é desfeito sem teleporte; levantar segue normal', () => {
    const FDT = 1 / 20;
    for (const phase of ['sitting', 'standing'] as const) {
      const { sim } = makeSim(7);
      const prev = new Map<string, { x: number; z: number; y: number }>();
      let caught: { id: string; x: number; z: number; y: number } | null = null;
      for (let i = 0; i < 20 * 600 && !caught; i++) {
        sim.update(FDT, 0);
        sim.drainEvents();
        for (const p of sim.poses()) {
          const q = prev.get(p.id);
          prev.set(p.id, { x: p.x, z: p.z, y: p.y });
          if (caught || !q || p.anim !== 'sit' || p.y < 0.06 || p.y > 0.22) continue;
          const rising = p.y > q.y + 1e-6;
          const falling = p.y < q.y - 1e-6;
          if ((phase === 'sitting' && rising) || (phase === 'standing' && falling)) caught = { id: p.id, x: p.x, z: p.z, y: p.y };
        }
      }
      expect(caught).not.toBeNull();
      if (!caught) continue;
      sim.setStatus(caught.id, 'offline');
      let last = { x: caught.x, z: caught.z, y: caught.y };
      let stoodUp = false;
      for (let i = 0; i < 40; i++) {
        sim.update(FDT, 0);
        const p = sim.getPose(caught.id);
        if (!p) break;
        expect(Math.hypot(p.x - last.x, p.z - last.z)).toBeLessThan(0.2);
        if (i === 0) expect(p.y).toBeLessThan(caught.y);
        if (p.y === 0) stoodUp = true;
        else if (stoodUp) expect(p.y).toBe(0);
        last = { x: p.x, z: p.z, y: p.y };
      }
      expect(stoodUp).toBe(true);
    }
  });
});

// ─── Salas novas (servidores, estúdio, auditório, jogos) ─────────────────────

/**
 * Planta mínima + faixa sul com as salas novas: sala de servidores (2 racks + posto),
 * estúdio (palco de gravação + 2 lugares de podcast), auditório (palco + 6 poltronas),
 * sala de jogos (sinuca, sofá do videogame com 3 lugares, fliperama). Mesmos `group`
 * que o layout usa (mesa de sinuca/podcast, 'gaming', 'auditorium').
 */
function makeRoomsPlan(): FloorPlan {
  const plan = makePlan();
  plan.bounds = { x: 0, z: 0, w: 26, d: 18 };
  plan.site = { x: -5, z: -5, w: 36, d: 28 };
  plan.rooms.push(
    room('noc', 'noc', 0, 12, 5, 6),
    room('studio', 'studio', 5, 12, 5, 6),
    room('aud', 'auditorium', 10, 12, 8, 6),
    room('games', 'gameRoom', 18, 12, 8, 6),
  );
  plan.spots.push(
    sit('desk-a4', 'desk', 1.5, 4.5, Math.PI, 'sec', { agentId: 'a4' }),
    sit('desk-a5', 'desk', 4, 4.5, Math.PI, 'sec', { agentId: 'a5' }),
    sit('desk-a6', 'desk', 6.5, 4.5, Math.PI, 'sec', { agentId: 'a6' }),
    sit('desk-a7', 'desk', 7.5, 3.2, Math.PI, 'sec', { agentId: 'a7' }),
    stand('rack-1', 'rack', 1, 14.5, Math.PI / 2, 'noc'),
    stand('rack-2', 'rack', 1, 16, Math.PI / 2, 'noc'),
    sit('noc-seat', 'nocSeat', 3.5, 13.5, Math.PI, 'noc'),
    stand('studio-stage', 'studioStage', 7.5, 13, 0, 'studio'),
    sit('studio-seat-1', 'studioSeat', 6.5, 16, Math.PI / 2, 'studio', { group: 'pod-table' }),
    sit('studio-seat-2', 'studioSeat', 8.5, 16, -Math.PI / 2, 'studio', { group: 'pod-table' }),
    stand('stage', 'stage', 11, 15, Math.PI / 2, 'aud'),
    ...Array.from({ length: 6 }, (_, i) => sit(`audience-${i}`, 'audience', 13.5 + Math.floor(i / 3), 14 + (i % 3) * 0.7, -Math.PI / 2, 'aud', { group: 'auditorium' })),
    stand('pool-1', 'pool', 20, 13.2, Math.PI, 'games', { group: 'pool-table' }),
    stand('pool-2', 'pool', 21, 15.8, 0, 'games', { group: 'pool-table' }),
    ...Array.from({ length: 3 }, (_, i) => sit(`gaming-${i}`, 'gaming', 23.5, 14 + i * 0.6, -Math.PI / 2, 'games', { group: 'gaming' })),
    stand('arcade-1', 'arcade', 25, 17, 0, 'games'),
  );
  Object.assign(plan.deskByAgent, { a4: 'desk-a4', a5: 'desk-a5', a6: 'desk-a6', a7: 'desk-a7' });
  return plan;
}

const ROOM_SECTORS: OfficeSector[] = [
  ...SECTORS,
  { id: 's3', name: 'Marketing', color: '#C6A45A', sortOrder: 2 },
  { id: 's4', name: 'Infraestrutura', color: '#3F5A36', sortOrder: 3 },
];

function makeRoomsAgents(): OfficeAgent[] {
  const extra: OfficeAgent[] = [
    { id: 'a4', name: 'Argos', role: 'SRE', sectorId: 's4', status: 'online', isSupervisor: false },
    { id: 'a5', name: 'Lia', role: 'Social media', sectorId: 's3', status: 'online', isSupervisor: false },
    { id: 'a6', name: 'Nina', role: 'Analista', sectorId: 's2', status: 'online', isSupervisor: false },
    { id: 'a7', name: 'Caio', role: 'Analista', sectorId: 's2', status: 'online', isSupervisor: false },
  ];
  return [...makeAgents(), ...extra].map((a) => (a.id === 'a2' ? { ...a, role: 'Conteúdo', sectorId: 's3' } : a));
}

/** Roda até `stop` devolver true (ou `seconds`). Devolve se parou. */
function runUntil(sim: OfficeSim, seconds: number, stop: (events: SimEvent[]) => boolean): boolean {
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) {
    sim.update(DT, 0);
    if (stop(sim.drainEvents())) return true;
  }
  return false;
}

function makeRoomsSim(seed: number, agents: OfficeAgent[] = makeRoomsAgents()): { sim: OfficeSim; plan: FloorPlan } {
  const plan = makeRoomsPlan();
  const sim = new OfficeSim(plan, straightNav, agents, ROOM_SECTORS, {
    seed,
    dialogue: fakeDialogue,
    ceoId: CEO_ID,
    supervisorId: 'sup',
    ceoName: 'Charles',
  });
  return { sim, plan };
}

interface Seen {
  poolAim: boolean;
  game: boolean;
  arcade: boolean;
  training: boolean;
  studio: boolean;
  server: boolean;
  lines: Set<string>;
  feeds: Set<string>;
}

/** Observa uma rodada inteira e registra cada atividade nova vista com a pose certa. */
function observeRooms(sim: OfficeSim, seconds: number, seen: Seen): void {
  run(sim, seconds, (ev) => {
    for (const e of ev) {
      if (e.type === 'say') seen.lines.add(e.text);
      if (e.type === 'feed') seen.feeds.add(e.text);
    }
    const { at } = sim.debugOccupancy();
    const pose = (id: string) => sim.getPose(id);
    const who = (spot: string) => Object.keys(at).find((id) => at[id] === spot);
    const p1 = who('pool-1');
    const p2 = who('pool-2');
    if (p1 && p2) {
      const a = pose(p1);
      const b = pose(p2);
      if (a?.held === 'cue' && b?.held === 'cue' && (a.anim === 'aim') !== (b.anim === 'aim') && a.indicator === 'talking') seen.poolAim = true;
    }
    for (const [id, spot] of Object.entries(at)) {
      if (!spot) continue;
      const p = pose(id);
      if (!p) continue;
      if (spot.startsWith('gaming-') && p.anim === 'game' && p.held === 'controller' && p.y > 0) seen.game = true;
      if (spot === 'arcade-1' && p.anim === 'game' && p.y === 0) seen.arcade = true;
      if ((id === 'a2' || id === 'a5') && ((spot === 'studio-stage' && p.anim === 'present') || (spot.startsWith('studio-seat') && p.activity === 'working'))) seen.studio = true;
      if (id === 'a4' && ((spot.startsWith('rack-') && p.anim === 'think') || (spot === 'noc-seat' && p.anim === 'sitType'))) seen.server = true;
    }
    if (at.sup === 'stage' && pose('sup')?.anim === 'present') {
      const seated = Object.values(at).filter((s) => s?.startsWith('audience-')).length;
      if (seated >= 3) seen.training = true;
    }
  });
}

describe('OfficeSim: reuniões do supervisor na suíte dele', () => {
  /** Planta mínima + mesa privativa na sala do supervisor: a cabeceira é dele, mais 2 lugares. */
  function makeSuiteSim(seed = 7): { sim: OfficeSim; plan: FloorPlan } {
    const plan = makePlan();
    plan.spots.push(
      sit('coo-head', 'visitor', 5, 7.4, 0, 'coo', { agentId: 'sup', group: 'coo-meeting' }),
      sit('coo-m1', 'visitor', 4.4, 8.6, Math.PI / 2, 'coo', { group: 'coo-meeting' }),
      sit('coo-m2', 'visitor', 5.6, 8.6, -Math.PI / 2, 'coo', { group: 'coo-meeting' }),
    );
    const sim = new OfficeSim(plan, straightNav, makeAgents(), SECTORS, { seed, dialogue: fakeDialogue, ceoId: CEO_ID, supervisorId: 'sup', ceoName: 'Charles' });
    return { sim, plan };
  }
  const SUITE = new Set(['coo-head', 'coo-m1', 'coo-m2']);
  const ROOM = new Set(['meet-host', 'meet-1', 'meet-2', 'meet-3']);
  /** Lugares reservados por `id` (a mesa dele e o que mais tiver pegado). */
  const reservedBy = (sim: OfficeSim, id: string): string[] =>
    Object.entries(sim.debugOccupancy().reserved)
      .filter(([, aid]) => aid === id)
      .map(([sid]) => sid);
  const meetingFeeds = (events: SimEvent[]): string[] => events.filter((e): e is Extract<SimEvent, { type: 'feed' }> => e.type === 'feed' && e.kind === 'meeting').map((e) => e.text);

  it('kickoff do supervisor que cabe na mesa privativa: na suíte dele, ele na cabeceira; feed nomeia a sala', () => {
    const { sim } = makeSuiteSim();
    sim.pushEvents([{ kind: 'kickoff', lead: 'sup', members: ['a2', 'a3'], title: 'Planejamento', demandId: 'k1' }]);
    const first = sim.drainEvents();
    expect(meetingFeeds(first)).toEqual(['Reunião na sala de Bukowiski: Planejamento']);
    expect(reservedBy(sim, 'sup')).toContain('coo-head');
    const seats = [...reservedBy(sim, 'a2'), ...reservedBy(sim, 'a3')].filter((sid) => SUITE.has(sid)).sort();
    expect(seats).toEqual(['coo-m1', 'coo-m2']);

    let allSeated = false;
    let usedRoom = false;
    const events = run(sim, 120, () => {
      const at = sim.debugOccupancy().at;
      if (['sup', 'a2', 'a3'].every((id) => SUITE.has(at[id] ?? '') && (sim.getPose(id)?.y ?? 0) > 0 && sim.getPose(id)?.activity === 'meeting')) allSeated = true;
      if (Object.values(at).some((sp) => sp && ROOM.has(sp))) usedRoom = true;
    });
    expect(allSeated).toBe(true);
    expect(usedRoom).toBe(false);
    // Quem conduz abre sentado (sem telão para apresentar); os outros comentam.
    expect(says(events, 'sup').some((e) => e.text === 'open Planejamento')).toBe(true);
    expect(says(events, 'a2').some((e) => e.text === 'member Planejamento') || says(events, 'a3').some((e) => e.text === 'member Planejamento')).toBe(true);
    // Acabou: cada um na sua mesa.
    run(sim, 40);
    const at = sim.debugOccupancy().at;
    expect([at.sup, at.a2, at.a3]).toEqual(['coo-desk', 'desk-a2', 'desk-a3']);
  });

  it('kickoff do supervisor que não cabe na mesa privativa vai para a sala de reunião geral', () => {
    const { sim } = makeSuiteSim();
    sim.pushEvents([{ kind: 'kickoff', lead: 'sup', members: ['a1', 'a2', 'a3'], title: 'Lançamento', demandId: 'k2' }]);
    expect(meetingFeeds(sim.drainEvents())).toEqual(['Reunião: Lançamento']);
    expect(reservedBy(sim, 'sup')).toContain('meet-host');
    for (const id of ['a1', 'a2', 'a3']) expect(reservedBy(sim, id).some((sid) => ROOM.has(sid)), id).toBe(true);
    expect(['sup', 'a1', 'a2', 'a3'].flatMap((id) => reservedBy(sim, id)).some((sid) => SUITE.has(sid))).toBe(false);
    let presenting = false;
    run(sim, 90, () => {
      if (sim.debugOccupancy().at.sup === 'meet-host' && sim.getPose('sup')?.anim === 'present') presenting = true;
    });
    expect(presenting).toBe(true);
  });

  it('kickoff de outro colaborador e reunião geral continuam na sala de reunião geral', () => {
    const { sim } = makeSuiteSim();
    sim.pushEvents([{ kind: 'kickoff', lead: 'a1', members: ['a2', 'sup'], title: 'Plano', demandId: 'k3' }]);
    expect(meetingFeeds(sim.drainEvents())).toEqual(['Reunião: Plano']);
    expect(reservedBy(sim, 'a1')).toContain('meet-host');
    expect(reservedBy(sim, 'sup').some((sid) => ROOM.has(sid))).toBe(true);
    run(sim, 120);
    expect(sim.callAllHands()).toBe(true);
    let suiteUsed = false;
    run(sim, 60, () => {
      if (Object.values(sim.debugOccupancy().at).some((sp) => sp && SUITE.has(sp))) suiteUsed = true;
    });
    expect(suiteUsed).toBe(false);
    sim.endAllHands();
  });

  it('reunião na suíte em andamento: kickoff novo não tira ninguém do lugar (regra de sempre)', () => {
    const { sim } = makeSuiteSim(3);
    sim.pushEvents([{ kind: 'kickoff', lead: 'sup', members: ['a2'], title: 'Rápida', demandId: 'k4' }]);
    expect(reservedBy(sim, 'sup')).toContain('coo-head');
    expect(reservedBy(sim, 'a2')).toContain('coo-m1');
    sim.pushEvents([{ kind: 'kickoff', lead: 'sup', members: ['a1', 'a3'], title: 'Outra', demandId: 'k5' }]);
    expect(reservedBy(sim, 'a1').some((sid) => SUITE.has(sid) || ROOM.has(sid))).toBe(false);
  });
});

describe('OfficeSim nas salas novas', () => {
  it('sinuca, videogame, fliperama, estúdio, servidores e treinamento acontecem com as poses certas', () => {
    const seen: Seen = { poolAim: false, game: false, arcade: false, training: false, studio: false, server: false, lines: new Set(), feeds: new Set() };
    for (const seed of [1, 2, 3, 4, 5, 6]) observeRooms(makeRoomsSim(seed).sim, 1800, seen);
    expect(seen.poolAim).toBe(true);
    expect(seen.game).toBe(true);
    expect(seen.arcade).toBe(true);
    expect(seen.studio).toBe(true);
    expect(seen.server).toBe(true);
    expect(seen.training).toBe(true);
    for (const line of ['pool', 'game', 'training open', 'training member', 'studio', 'server -']) expect(seen.lines.has(line), line).toBe(true);
    expect(seen.feeds.has('Treinamento no auditório')).toBe(true);
    expect([...seen.feeds].some((f) => f.endsWith('jogando sinuca'))).toBe(true);
  });

  it('sinuca: os dois seguram o taco e a tacada alterna (nunca os dois ao mesmo tempo)', () => {
    let aims = new Set<string>();
    let both = false;
    for (const seed of [1, 2, 3, 4]) {
      const { sim } = makeRoomsSim(seed);
      run(sim, 1500, () => {
        const { at } = sim.debugOccupancy();
        const players = Object.keys(at).filter((id) => at[id] === 'pool-1' || at[id] === 'pool-2');
        const aiming = players.filter((id) => sim.getPose(id)?.anim === 'aim');
        if (aiming.length > 1) both = true;
        for (const id of aiming) {
          expect(sim.getPose(id)?.held).toBe('cue');
          aims.add(`${seed}:${id}`);
        }
      });
      // Numa mesma partida os dois jogadores chegam a dar tacada.
      const bySeed = [...aims].filter((k) => k.startsWith(`${seed}:`));
      if (bySeed.length >= 2) {
        expect(both).toBe(false);
        return;
      }
      aims = new Set();
    }
    throw new Error('nenhuma partida de sinuca com tacadas dos dois jogadores');
  });

  it('sinuca: a fala sai de quem acabou de tacar (estava na mira e passou a vez)', () => {
    let lines = 0;
    for (const seed of [1, 2, 3, 4]) {
      const { sim } = makeRoomsSim(seed);
      const prevAnim = new Map<string, string | undefined>();
      run(sim, 1500, (ev) => {
        for (const e of ev) {
          if (e.type !== 'say' || e.text !== 'pool') continue;
          lines++;
          expect(prevAnim.get(e.agentId)).toBe('aim');
          expect(sim.getPose(e.agentId)?.anim).not.toBe('aim');
        }
        for (const p of sim.poses()) prevAnim.set(p.id, p.anim);
      });
    }
    expect(lines).toBeGreaterThan(0);
  });

  it('incidente: o mais infra vai para o posto da sala de servidores e fica até normalizar', () => {
    const { sim } = makeRoomsSim(5);
    run(sim, 20);
    sim.setIncidents(['API', 'Banco de dados']);
    let arrivedAt = -1;
    let away = 0;
    const events = run(sim, 300, (_ev, step) => {
      const at = sim.debugOccupancy().at;
      if (arrivedAt < 0 && at.a4 === 'noc-seat') arrivedAt = step;
      else if (arrivedAt >= 0 && at.a4 !== 'noc-seat') away++;
    });
    expect(arrivedAt).toBeGreaterThanOrEqual(0);
    expect(arrivedAt * DT).toBeLessThan(60);
    // Só sai do posto para algo inadiável (banheiro); o resto do tempo está lá.
    expect(away / (3000 - arrivedAt)).toBeLessThan(0.2);
    const p = sim.getPose('a4');
    if (sim.debugOccupancy().at.a4 === 'noc-seat') {
      expect(p?.activityLabel).toBe('Monitorando: API e Banco de dados');
      expect(p?.anim === 'sitType' || p?.anim === 'sit').toBe(true);
    }
    expect(events.filter((e) => e.type === 'feed' && e.text === 'Argos monitorando: API e Banco de dados')).toHaveLength(1);
    expect(says(events, 'a4').some((e) => e.text === 'server API')).toBe(true);

    // Mesma lista de novo: nada muda (o engine reaplica a cada busca).
    sim.setIncidents(['API', 'Banco de dados']);
    expect(sim.drainEvents().some((e) => e.type === 'feed')).toBe(false);

    sim.setIncidents([]);
    let left = false;
    run(sim, 30, () => {
      if (sim.debugOccupancy().at.a4 !== 'noc-seat') left = true;
    });
    expect(left).toBe(true);
    expect(sim.getPose('a4')?.activityLabel.startsWith('Monitorando')).toBe(false);
  });

  it('manutenção programada: sem alarme, uma visita calma à sala de servidores e sem posto fixo', () => {
    const { sim } = makeRoomsSim(5);
    run(sim, 20);
    // Como o engine manda: todos os não operacionais em `names` e os em manutenção à parte.
    sim.setIncidents(['Bots'], ['Bots']);
    const SERVER_SPOTS = new Set(['noc-seat', 'rack-1', 'rack-2']);
    let arrivedAt = -1;
    let leftAt = -1;
    const labels = new Set<string>();
    const events = run(sim, 300, (_ev, step) => {
      const inRoom = SERVER_SPOTS.has(sim.debugOccupancy().at.a4 ?? '');
      if (arrivedAt < 0 && inRoom) arrivedAt = step;
      else if (arrivedAt >= 0 && leftAt < 0 && !inRoom) leftAt = step;
      labels.add(sim.getPose('a4')?.activityLabel ?? '');
    });
    const feeds = events.filter((e): e is Extract<SimEvent, { type: 'feed' }> => e.type === 'feed');
    expect(feeds.some((e) => e.kind === 'error')).toBe(false);
    expect(feeds.filter((e) => e.text === 'Argos acompanhando manutenção programada: Bots')).toHaveLength(1);
    expect(feeds.find((e) => e.text.startsWith('Argos acompanhando'))?.kind).toBe('started');
    const lines = says(events, 'a4').map((e) => e.text);
    expect(lines).toContain('maintenance Bots');
    expect(lines).not.toContain('server Bots');
    expect(labels.has('Acompanhando manutenção: Bots')).toBe(true);
    expect([...labels].some((l) => l.startsWith('Monitorando'))).toBe(false);
    // Passa na sala e volta: a visita dura uma rotina (≤ 60 s), não a janela inteira.
    expect(arrivedAt).toBeGreaterThanOrEqual(0);
    expect(arrivedAt * DT).toBeLessThan(60);
    expect(leftAt).toBeGreaterThan(arrivedAt);
    expect((leftAt - arrivedAt) * DT).toBeLessThan(70);

    // Mesmas listas de novo: nada muda.
    sim.setIncidents(['Bots'], ['Bots']);
    const again = run(sim, 30);
    expect(again.some((e) => e.type === 'feed' && (e.kind === 'error' || e.text.includes('manutenção')))).toBe(false);

    // A manutenção vira incidente: aí sim alarme e posto.
    sim.setIncidents(['Bots']);
    const after = run(sim, 60);
    expect(after.filter((e) => e.type === 'feed' && e.kind === 'error' && e.text === 'Argos monitorando: Bots')).toHaveLength(1);
  });

  it('incidente sem ninguém de infra no escritório: ninguém é escalado', () => {
    const agents = makeRoomsAgents().map((a) => (a.id === 'a4' ? { ...a, status: 'offline' as const } : a));
    const { sim } = makeRoomsSim(5, agents);
    sim.setIncidents(['API']);
    const events = run(sim, 60);
    expect(events.some((e) => e.type === 'feed' && e.text.includes('monitorando'))).toBe(false);
    expect(Object.values(sim.debugOccupancy().at)).not.toContain('noc-seat');
    // Argos volta: assume o posto.
    sim.setStatus('a4', 'online');
    let atSeat = false;
    run(sim, 90, () => {
      if (sim.debugOccupancy().at.a4 === 'noc-seat') atSeat = true;
    });
    expect(atSeat).toBe(true);
  });

  it('nunca dois agentes no mesmo spot e sem saltos de pose (salas novas, incidentes e reuniões)', () => {
    const FDT = 0.05;
    const bad: string[] = [];
    for (const seed of [1, 2, 3]) {
      const { sim } = makeRoomsSim(seed);
      const prev = new Map<string, { x: number; z: number; visible: boolean }>();
      const steps = Math.round(1200 / FDT);
      for (let i = 0; i < steps && bad.length < 5; i++) {
        if (i === Math.round(300 / FDT)) sim.setIncidents(['Bots']);
        if (i === Math.round(500 / FDT)) sim.pushEvents([{ kind: 'kickoff', lead: 'a1', members: ['a3', 'a6'], title: 'Plano', demandId: `k${seed}` }]);
        if (i === Math.round(700 / FDT)) sim.setIncidents([]);
        if (i === Math.round(800 / FDT)) sim.callAllHands();
        if (i === Math.round(860 / FDT)) sim.endAllHands();
        sim.update(FDT, 0);
        sim.drainEvents();
        const tag = `seed ${seed} t=${(i * FDT).toFixed(2)}`;
        const { at, reserved } = sim.debugOccupancy();
        const used = new Set<string>();
        for (const [agentId, spotId] of Object.entries(at)) {
          if (!spotId) continue;
          if (used.has(spotId)) bad.push(`${tag} ${spotId} com dois agentes`);
          used.add(spotId);
          if (reserved[spotId] !== agentId) bad.push(`${tag} ${agentId} em ${spotId} reservado por ${reserved[spotId]}`);
        }
        for (const p of sim.poses()) {
          const q = prev.get(p.id);
          const d = q && q.visible && p.visible ? Math.hypot(p.x - q.x, p.z - q.z) : 0;
          if (d >= 0.2) bad.push(`${tag} ${p.id} salto ${d.toFixed(3)} m (${p.anim}, ${p.activityLabel})`);
          if (p.y < 0 || p.y >= 0.6) bad.push(`${tag} ${p.id} y=${p.y}`);
          prev.set(p.id, { x: p.x, z: p.z, visible: p.visible });
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it('treinamento cede lugar à reunião geral e ao kickoff', () => {
    for (const interrupter of ['allHands', 'kickoff'] as const) {
      const { sim } = makeRoomsSim(2);
      const started = runUntil(sim, 1500, (ev) => ev.some((e) => e.type === 'feed' && e.text === 'Treinamento no auditório'));
      expect(started).toBe(true);
      if (interrupter === 'allHands') sim.callAllHands();
      else sim.pushEvents([{ kind: 'kickoff', lead: 'a1', members: ['a3', 'a6'], title: 'Lançamento', demandId: 'k1' }]);
      let presented = false;
      let kickoff = false;
      run(sim, 60, () => {
        const at = sim.debugOccupancy().at;
        if (at.sup === 'stage' && sim.getPose('sup')?.anim === 'present') presented = true;
        if (at.a1 === 'meet-host' && sim.getPose('a1')?.anim === 'present') kickoff = true;
      });
      expect(presented).toBe(false);
      if (interrupter === 'kickoff') expect(kickoff).toBe(true);
      else {
        expect(sim.allHandsActive()).toBe(true);
        const at = sim.debugOccupancy().at;
        expect(Object.values(at).some((s) => s?.startsWith('audience-'))).toBe(false);
      }
    }
  });

  it('kickoff que não acontece (membros fora) não encerra o treinamento em curso', () => {
    const agents = makeRoomsAgents().map((a) => (a.id === 'a7' ? { ...a, status: 'offline' as const } : a));
    const { sim } = makeRoomsSim(2, agents);
    const started = runUntil(sim, 1500, (ev) => ev.some((e) => e.type === 'feed' && e.text === 'Treinamento no auditório'));
    expect(started).toBe(true);
    sim.pushEvents([{ kind: 'kickoff', lead: 'a1', members: ['a7', 'ghost'], title: 'Lançamento', demandId: 'k1' }]);
    let presented = false;
    let kickoff = false;
    run(sim, 60, () => {
      const at = sim.debugOccupancy().at;
      if (at.sup === 'stage' && sim.getPose('sup')?.anim === 'present') presented = true;
      if (Object.values(at).some((s) => s === 'meet-host' || s?.startsWith('meet-'))) kickoff = true;
    });
    expect(kickoff).toBe(false);
    expect(presented).toBe(true);
  });

  it('avatar controlado senta nas poltronas, no sofá do videogame, no podcast e no posto', () => {
    const agents: OfficeAgent[] = [...makeRoomsAgents(), { id: CEO_ID, name: 'Charles', role: 'CEO', sectorId: null, status: 'online', isSupervisor: false, human: true }];
    const { sim, plan } = makeRoomsSim(7, agents);
    sim.setControlled(CEO_ID, true);
    for (const id of ['audience-0', 'gaming-1', 'studio-seat-1', 'noc-seat']) {
      const s = plan.spots.find((x) => x.id === id) as Spot;
      expect(sim.commandMove(CEO_ID, s.x + 0.1, s.z + 0.1)).toBe(true);
      run(sim, 25);
      expect(sim.debugOccupancy().at[CEO_ID]).toBe(id);
      expect(sim.getPose(CEO_ID)?.y).toBeGreaterThan(0);
    }
  });
});

// ─── Planta e NavGrid reais ──────────────────────────────────────────────────

const REAL_DT = 1 / 20;

function officeInput(sectorCount: number, perSector: number): OfficeInput {
  const sectors: OfficeSector[] = Array.from({ length: sectorCount }, (_, i) => ({
    id: `sec-${i}`,
    name: `Setor ${String(i + 1).padStart(2, '0')}`,
    color: '#6B8F5E',
    sortOrder: sectorCount - 1 - i,
  }));
  const agents: OfficeAgent[] = sectors.flatMap((s, i) =>
    Array.from({ length: perSector }, (_, k) => ({
      id: `t${i}-${k}`,
      name: `T${i} ${String.fromCharCode(65 + k)}`,
      role: 'Colaborador',
      sectorId: s.id,
      status: 'online' as const,
      isSupervisor: i === 0 && k === 0,
    })),
  );
  return { companyName: 'Empresa Grande', ceoName: 'Diretora', sectors, agents };
}

type NavFromPlan = (plan: FloorPlan, cell?: number, level?: number) => NavGrid;

/** Uma NavGrid por andar, como o engine monta (planta sem andares = só o térreo). */
function realNavs(plan: FloorPlan): NavGrid[] {
  const fromPlan: NavFromPlan = NavGrid.fromPlan;
  return Array.from({ length: Math.max(1, plan.levels?.length ?? 1) }, (_, level) => fromPlan(plan, 0.25, level));
}

interface RealSim {
  sim: OfficeSim;
  plan: FloorPlan;
  /** NavGrid do térreo. */
  nav: NavGrid;
  navs: NavGrid[];
  ids: string[];
  /** No piso andável do próprio andar, ou atravessando um lance (a escada não está na grade). */
  walkable(p: AgentPose): boolean;
  /** Spots do andar em que a pose está. */
  spotsAt(p: AgentPose): Spot[];
}

/** Mesma montagem do engine: planta e NavGrid reais (uma por andar), com o CEO humano. */
function makeRealSim(sectorCount: number, perSector: number, seed: number): RealSim {
  const input = officeInput(sectorCount, perSector);
  const plan = buildFloorPlan(input);
  const navs = realNavs(plan);
  const people: OfficeAgent[] = [
    ...input.agents,
    { id: CEO_ID, name: 'Diretora', role: 'CEO', sectorId: null, status: 'online', isSupervisor: false, human: true },
  ];
  const sim = new OfficeSim(plan, navs, people, input.sectors, {
    seed,
    dialogue: fakeDialogue,
    ceoId: CEO_ID,
    supervisorId: input.agents[0].id,
    ceoName: 'Diretora',
  });
  const byLevel = new Map<number, Spot[]>();
  for (const sp of plan.spots) {
    const l = sp.level ?? 0;
    byLevel.set(l, [...(byLevel.get(l) ?? []), sp]);
  }
  return {
    sim,
    plan,
    nav: navs[0],
    navs,
    ids: input.agents.map((a) => a.id),
    walkable: (p) => (navs[p.level ?? 0] ?? navs[0]).isWalkable(p.x, p.z) || !!sim.debugStairs()[p.id],
    spotsAt: (p) => byLevel.get(p.level ?? 0) ?? [],
  };
}

/** `each` devolvendo true para a simulação ali mesmo. */
function runReal(sim: OfficeSim, seconds: number, each: (step: number) => boolean | void): void {
  const steps = Math.round(seconds / REAL_DT);
  for (let i = 0; i < steps; i++) {
    sim.update(REAL_DT, i * REAL_DT * 1000);
    sim.drainEvents();
    if (each(i) === true) return;
  }
}

function distToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const vx = b[0] - a[0];
  const vz = b[1] - a[1];
  const len2 = vx * vx + vz * vz;
  const k = len2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vz) / len2)) : 0;
  return Math.hypot(p[0] - (a[0] + vx * k), p[1] - (a[1] + vz * k));
}

/** Trecho spot ↔ approach: o único lugar onde pisar em célula bloqueada é legítimo (entrar/sair do móvel). */
function onSpotLane(p: Vec2, s: Spot | undefined, tol = 0.15): boolean {
  return !!s && distToSegment(p, [s.x, s.z], s.approach ?? [s.x, s.z]) <= tol;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('OfficeSim com planta e NavGrid reais', () => {
  it('ninguém atravessa parede ou móvel em simulação longa', () => {
    // 12×4 com seed 1250 reproduzia o desvio lateral empurrando o agente para dentro da parede do corredor.
    const cases: Array<[number, number, number, number]> = [
      [12, 4, 1250, 1300],
      [6, 3, 77, 600],
    ];
    for (const [sectors, per, seed, seconds] of cases) {
      const { sim, plan, walkable, spotsAt } = makeRealSim(sectors, per, seed);
      const spotById = new Map(plan.spots.map((s) => [s.id, s] as const));
      const lastAt = new Map<string, string>();
      const bad: string[] = [];
      runReal(sim, seconds, (step) => {
        const occ = sim.debugOccupancy();
        for (const p of sim.poses()) {
          const at = occ.at[p.id];
          if (at) lastAt.set(p.id, at);
          if (!p.visible || walkable(p)) continue;
          const pos: Vec2 = [p.x, p.z];
          const last = lastAt.get(p.id);
          if (onSpotLane(pos, at ? spotById.get(at) : undefined) || onSpotLane(pos, last ? spotById.get(last) : undefined)) continue;
          if (Object.entries(occ.reserved).some(([sid, aid]) => aid === p.id && onSpotLane(pos, spotById.get(sid)))) continue;
          // Sentando/levantando (inclusive desfazendo o encaixe depois de uma interrupção).
          if (p.anim === 'sit' && spotsAt(p).some((s) => s.pose === 'sit' && onSpotLane(pos, s))) continue;
          if (bad.length < 5) bad.push(`seed ${seed} t=${(step * REAL_DT).toFixed(2)} ${p.id} (${p.x.toFixed(3)}, ${p.z.toFixed(3)}) ${p.activityLabel}`);
        }
      });
      expect(bad).toEqual([]);
    }
  });

  it('saída da cabine do banheiro passa pelo approach (não atravessa a divisória)', () => {
    const { sim, plan, nav } = makeRealSim(6, 3, 5);
    const toilets = new Map(plan.spots.filter((s) => s.kind === 'toilet').map((s) => [s.id, s] as const));
    expect(toilets.size).toBeGreaterThan(0);
    for (const s of toilets.values()) {
      // Pré-condição do cenário: spot dentro da pegada da cabine, approach andável na frente da porta.
      expect(nav.isWalkable(s.x, s.z)).toBe(false);
      expect(!!s.approach && nav.isWalkable(s.approach[0], s.approach[1])).toBe(true);
    }
    const prevAt = new Map<string, string | null>();
    const leaving = new Map<string, Spot>();
    const bad: string[] = [];
    let exits = 0;
    runReal(sim, 1500, (step) => {
      const { at } = sim.debugOccupancy();
      for (const p of sim.poses()) {
        const before = prevAt.get(p.id) ?? null;
        const now = at[p.id];
        prevAt.set(p.id, now);
        const left = before !== now && before ? toilets.get(before) : undefined;
        if (left) leaving.set(p.id, left);
        const s = leaving.get(p.id);
        if (!s || !s.approach) continue;
        const pos: Vec2 = [p.x, p.z];
        const lane = Math.hypot(s.approach[0] - s.x, s.approach[1] - s.z);
        if (Math.hypot(p.x - s.x, p.z - s.z) >= lane - 0.02) {
          exits++;
          leaving.delete(p.id);
        } else if (!onSpotLane(pos, s, 0.1)) {
          bad.push(`t=${(step * REAL_DT).toFixed(2)} ${p.id} (${p.x.toFixed(3)}, ${p.z.toFixed(3)}) saindo de ${s.id}`);
          leaving.delete(p.id);
        }
      }
    });
    expect(bad).toEqual([]);
    expect(exits).toBeGreaterThan(0);
  });

  it('interrompido dentro da cabine (entrando ou saindo) sai pela frente', () => {
    for (const phase of ['entering', 'leaving'] as const) {
      const { sim, plan, nav } = makeRealSim(6, 3, 5);
      const toilets = plan.spots.filter((s) => s.kind === 'toilet' && !!s.approach);
      const prev = new Map<string, number>();
      let caught = null as { id: string; spot: Spot } | null;
      runReal(sim, 1500, () => {
        for (const p of sim.poses()) {
          if (!p.visible || p.speed <= 0 || (p.level ?? 0) !== 0 || nav.isWalkable(p.x, p.z)) continue;
          const spot = toilets.find((s) => onSpotLane([p.x, p.z], s, 0.05));
          const d = spot ? Math.hypot(p.x - spot.x, p.z - spot.z) : 0;
          const before = prev.get(p.id);
          prev.set(p.id, d);
          // Fundo da cabine: daqui a divisória lateral fica mais perto que a porta.
          if (!spot || before === undefined || d > 0.35) continue;
          if ((phase === 'entering' && d < before) || (phase === 'leaving' && d > before)) {
            caught = { id: p.id, spot };
            return true;
          }
        }
      });
      expect(caught).not.toBeNull();
      if (!caught) continue;
      const { id, spot } = caught;
      const lane = Math.hypot((spot.approach as Vec2)[0] - spot.x, (spot.approach as Vec2)[1] - spot.z);
      sim.setStatus(id, 'offline');
      let out = false;
      runReal(sim, 5, () => {
        const p = sim.getPose(id);
        if (out || !p) return;
        if (Math.hypot(p.x - spot.x, p.z - spot.z) >= lane - 0.02) out = true;
        else expect(onSpotLane([p.x, p.z], spot, 0.1)).toBe(true);
      });
      expect(out).toBe(true);
    }
  });

  it('sem saltos > 0.2 m por quadro nem parede atravessada em 20 min com interrupções aleatórias (3 seeds)', () => {
    const statuses: OfficeAgentStatus[] = ['online', 'offline', 'standby'];
    for (const seed of [3, 17, 2024]) {
      const { sim, ids, walkable, spotsAt } = makeRealSim(6, 3, seed);
      const rng = mulberry32(seed * 7919);
      const pick = (): string => ids[Math.floor(rng() * ids.length)];
      const prev = new Map<string, { x: number; z: number; visible: boolean }>();
      const bad: string[] = [];
      let n = 0;
      runReal(sim, 1200, (step) => {
        for (const p of sim.poses()) {
          const q = prev.get(p.id);
          if (q && q.visible && p.visible) {
            const d = Math.hypot(p.x - q.x, p.z - q.z);
            if (d > 0.2 && bad.length < 5) bad.push(`seed ${seed} t=${(step * REAL_DT).toFixed(2)} ${p.id} salto ${d.toFixed(3)} m (${p.anim}, ${p.activityLabel})`);
          }
          prev.set(p.id, { x: p.x, z: p.z, visible: p.visible });
          // Interrupções soltam reservas no meio do caminho: aqui vale o trecho de qualquer spot.
          if (p.visible && !walkable(p) && !spotsAt(p).some((s) => onSpotLane([p.x, p.z], s)) && bad.length < 5) {
            bad.push(`seed ${seed} t=${(step * REAL_DT).toFixed(2)} ${p.id} dentro de parede/móvel (${p.x.toFixed(3)}, ${p.z.toFixed(3)}) ${p.activityLabel}`);
          }
        }
        if (rng() < REAL_DT / 1.5) {
          const r = rng();
          const id = pick();
          const title = `Demanda ${n}`;
          const demandId = `d${n++}`;
          if (r < 0.25) sim.setStatus(id, statuses[Math.floor(rng() * statuses.length)]);
          else {
            const ev: DemandEvent =
              r < 0.4
                ? { kind: 'kickoff', lead: id, members: [pick(), pick()], title, demandId }
                : r < 0.55
                  ? { kind: 'delegation', from: rng() < 0.5 ? ids[0] : CEO_ID, to: id, title, demandId }
                  : r < 0.7
                    ? { kind: 'handoff', from: pick(), to: id, title, demandId }
                    : r < 0.8
                      ? { kind: 'error', agentId: id, title, demandId }
                      : { kind: rng() < 0.5 ? 'done' : 'started', agentId: id, title, demandId };
            sim.pushEvents([ev]);
          }
        }
      });
      expect(bad).toEqual([]);
    }
  });
});

function auditoriumInput(n: number, per: number) {
  const sectors: OfficeSector[] = Array.from({ length: n }, (_, i) => ({ id: `s${i}`, name: `Setor ${i}`, color: '#6B8F5E', sortOrder: i }));
  const agents: OfficeAgent[] = sectors.flatMap((s, i) => Array.from({ length: per }, (_, k) => ({ id: `t${i}-${k}`, name: `T${i}${k}`, role: 'Colaborador', sectorId: s.id, status: 'online' as const, isSupervisor: i === 0 && k === 0 })));
  return { companyName: 'Thribus', sectors, agents, ceoName: 'Diretora' };
}

describe('OfficeSim no auditório', () => {
  it('treinamento: ninguém atravessa poltrona alheia no caminho até o seu lugar', () => {
    let trainings = 0;
    const bad: string[] = [];
    for (const [n, per, seed] of [[6, 3, 5], [6, 3, 11], [4, 4, 23]] as const) {
      const inp = auditoriumInput(n, per);
      const plan = buildFloorPlan(inp);
      const nav = realNavs(plan);
      const seats = plan.furniture.filter((f) => f.type === 'auditoriumSeat');
      const fs = FURNITURE_SIZES.auditoriumSeat;
      const spotBy = new Map(plan.spots.map((s) => [s.id, s] as const));
      const people: OfficeAgent[] = [...inp.agents, { id: CEO_ID, name: 'Diretora', role: 'CEO', sectorId: null, status: 'online', isSupervisor: false, human: true }];
      const sim = new OfficeSim(plan, nav, people, inp.sectors, { seed, dialogue: realDialogue, ceoId: CEO_ID, supervisorId: inp.agents[0].id, ceoName: 'Diretora' });
      const lane = (x: number, z: number, s?: Spot) => {
        if (!s) return false;
        const a = s.approach ?? [s.x, s.z];
        const vx = a[0] - s.x, vz = a[1] - s.z, l2 = vx * vx + vz * vz;
        const k = l2 > 0 ? Math.max(0, Math.min(1, ((x - s.x) * vx + (z - s.z) * vz) / l2)) : 0;
        return Math.hypot(x - (s.x + vx * k), z - (s.z + vz * k)) <= 0.15;
      };
      const last = new Map<string, string>();
      const DT = 1 / 20;
      for (let i = 0; i < Math.round(2400 / DT); i++) {
        sim.update(DT, i * DT * 1000);
        for (const e of sim.drainEvents()) if (e.type === 'feed' && e.text === 'Treinamento no auditório') trainings++;
        const { at, reserved } = sim.debugOccupancy();
        for (const p of sim.poses()) {
          if (at[p.id]) last.set(p.id, at[p.id] as string);
          if (!p.visible) continue;
          for (const f of seats) {
            if ((f.level ?? 0) !== (p.level ?? 0)) continue;
            const c = Math.cos(f.rot), s = Math.sin(f.rot);
            const dx = p.x - f.x, dz = p.z - f.z;
            const lx = dx * c - dz * s, lz = dx * s + dz * c;
            if (Math.abs(lx) > fs.w / 2 - 0.05 || Math.abs(lz) > fs.d / 2 - 0.05) continue;
            const own = [at[p.id], last.get(p.id), ...Object.entries(reserved).filter(([, a]) => a === p.id).map(([sid]) => sid)];
            if (own.some((sid) => sid && lane(p.x, p.z, spotBy.get(sid)))) continue;
            if (bad.length < 2000) bad.push(`${n}x${per}/${seed} t=${(i * DT).toFixed(1)} ${p.id} em ${f.id} (${p.activityLabel})`);
          }
        }
      }
    }
    expect(trainings).toBeGreaterThan(0);
    expect(bad).toEqual([]);
  });
});

// ─── Prédio com andares (térreo, 1º andar, laje) ─────────────────────────────

const ELEV = [0, 3.2, 6.4];

function onLevel<T extends { level?: number }>(item: T, level: number): T {
  return { ...item, level };
}

/**
 * Prédio 24 × 14 com escada em U no canto nordeste (lounge), como na planta real: lance A
 * (térreo → 1º) na pista sul subindo de oeste para leste, lance B (1º → laje) na pista norte
 * subindo de leste para oeste. Térreo: setor (parede com 2 portas), corredor, reunião, COO,
 * banheiro, lounge com café e terraço externo. 1º andar: estúdio e auditório com paredes e
 * portas próprias (em outro x que as do térreo), leitura, descompressão, lounge com café.
 * Laje: deque com dois conjuntos de assentos e o balcão do bar.
 */
function makeLevelsPlan(): FloorPlan {
  const desks = Array.from({ length: 7 }, (_, i) => sit(`desk-l${i + 1}`, 'desk', 2 + i * 2.2, 2, 0, 'sec', { agentId: `l${i + 1}` }));
  const ground: Spot[] = [
    ...desks,
    sit('coo-desk', 'cooDesk', 10.5, 12.8, Math.PI, 'coo', { agentId: 'sup' }),
    stand('coo-visitor', 'visitor', 10.5, 10.6, Math.PI, 'coo'),
    stand('coffee', 'coffee', 20, 4.2, Math.PI, 'lounge'),
    stand('water', 'water', 22.5, 4.2, Math.PI, 'lounge'),
    sit('lsofa-1', 'sofa', 19.5, 11, Math.PI, 'lounge', { group: 'lsofa' }),
    sit('lsofa-2', 'sofa', 20.5, 11, Math.PI, 'lounge', { group: 'lsofa' }),
    stand('talk-1', 'standTalk', 21.5, 7, Math.PI / 2, 'lounge', { group: 'ltalk' }),
    stand('talk-2', 'standTalk', 22.5, 7, -Math.PI / 2, 'lounge', { group: 'ltalk' }),
    stand('toilet', 'toilet', 15, 12.5, 0, 'bath'),
    stand('sink', 'sink', 17, 9.2, Math.PI, 'bath'),
    stand('meet-host', 'meetingHost', 1, 11, Math.PI / 2, 'meet'),
    ...[10, 11, 12].flatMap((z) => [sit(`meet-w${z}`, 'meeting', 3, z, Math.PI / 2, 'meet'), sit(`meet-e${z}`, 'meeting', 5.5, z, -Math.PI / 2, 'meet')]),
    sit('terrace-seat', 'outdoorSeat', 26, 7, -Math.PI / 2, 'terrace'),
  ];
  const first: Spot[] = [
    stand('studio-stage', 'studioStage', 2, 2.5, 0, 'studio'),
    sit('pod-1', 'studioSeat', 5, 3.5, Math.PI / 2, 'studio', { group: 'pod' }),
    sit('pod-2', 'studioSeat', 7, 3.5, -Math.PI / 2, 'studio', { group: 'pod' }),
    sit('read-1', 'armchair', 11, 3, Math.PI, 'reading-1', { group: 'read' }),
    sit('read-2', 'armchair', 13, 3, Math.PI, 'reading-1', { group: 'read' }),
    stand('stage', 'stage', 1, 11, Math.PI / 2, 'auditorium'),
    ...Array.from({ length: 6 }, (_, i) => sit(`aud-${i}`, 'audience', 4.5 + Math.floor(i / 3) * 1.5, 10 + (i % 3) * 1.2, -Math.PI / 2, 'auditorium', { group: 'auditorium' })),
    sit('bean-1', 'beanbag', 12, 11, Math.PI, 'chill-1', { group: 'chill' }),
    sit('bean-2', 'beanbag', 13.2, 11, Math.PI, 'chill-1', { group: 'chill' }),
    stand('coffee-1', 'coffee', 20, 4.2, Math.PI, 'lounge-1'),
    sit('l1sofa-1', 'sofa', 20, 10, Math.PI, 'lounge-1', { group: 'l1sofa' }),
    sit('l1sofa-2', 'sofa', 21, 10, Math.PI, 'lounge-1', { group: 'l1sofa' }),
  ].map((s) => onLevel(s, 1));
  const roof: Spot[] = [
    ...[19.5, 20.5, 21.5].map((x, i) => sit(`roof-sofa-${i}`, 'rooftopSeat', x, 7, Math.PI, 'rooftop', { group: 'roof-sofa' })),
    ...[19.5, 21, 22.5].map((x, i) => sit(`roof-parasol-${i}`, 'rooftopSeat', x, 11.5, 0, 'rooftop', { group: 'roof-parasol' })),
    ...[9, 10, 11].map((z, i) => stand(`roof-bar-${i}`, 'rooftopBar', 17, z, -Math.PI / 2, 'rooftop', { group: 'roof-bar' })),
  ].map((s) => onLevel(s, 2));
  const wall = (id: string, a: Vec2, b: Vec2, doors: Array<[number, number]>, level: number): WallSpec => ({
    id,
    a,
    b,
    exterior: false,
    normal: [0, 1],
    thickness: 0.12,
    height: 2.8,
    openings: doors.map(([t0, t1]) => ({ t0, t1, kind: 'door' as const })),
    level,
  });
  const block = (id: string, type: FurnitureSpec['type'], x: number, z: number, w: number, d: number, roomId: string, level: number): FurnitureSpec => ({
    id,
    type,
    x,
    z,
    rot: 0,
    roomId,
    footprint: { w, d },
    level,
  });
  return {
    bounds: { x: 0, z: 0, w: 24, d: 14 },
    site: { x: -4, z: -4, w: 33, d: 22 },
    rooms: [
      room('sec', 'sector', 0, 0, 18, 6),
      room('corr', 'corridor', 0, 6, 18, 2),
      room('meet', 'meeting', 0, 8, 8, 6),
      room('coo', 'coo', 8, 8, 5, 6),
      room('bath', 'bathroom', 13, 8, 5, 6),
      room('lounge', 'lounge', 18, 0, 6, 14),
      { ...room('terrace', 'terrace', 24, 4, 4, 6), outdoor: true },
      ...[
        room('studio', 'studio', 0, 0, 8, 6),
        room('reading-1', 'lounge', 8, 0, 10, 6),
        room('corridor-1', 'corridor', 0, 6, 18, 2),
        room('auditorium', 'auditorium', 0, 8, 9, 6),
        room('chill-1', 'lounge', 9, 8, 9, 6),
        room('lounge-1', 'lounge', 18, 0, 6, 14),
        room('stairwell-1', 'stairwell', 19, 1.4, 3.6, 1.2),
      ].map((r) => onLevel(r, 1)),
      { ...room('rooftop', 'rooftop', 16, 0, 8, 14), outdoor: true, floor: 'deck', level: 2 },
    ],
    walls: [
      wall('w-sec', [0, 6], [18, 6], [[4, 5], [14, 15]], 0),
      wall('w-studio', [0, 6], [8, 6], [[1, 2]], 1),
      wall('w-aud', [0, 8], [9, 8], [[7, 8]], 1),
    ],
    furniture: [
      block('lounge:stairs-0', 'stairs', 20.8, 1.4, 3.6, 2.4, 'lounge', 0),
      block('lounge-1:stairs-0', 'stairs', 20.8, 0.8, 3.6, 1.2, 'lounge-1', 1),
      block('stairwell-1:railing-0', 'railing', 20.8, 2.0, 3.6, 1.2, 'stairwell-1', 1),
      block('rooftop:stairHouse-0', 'stairHouse', 21, 1.5, 4.2, 3.0, 'rooftop', 2),
      block('rooftop:barCounter-0', 'barCounter', 16.5, 10, 0.6, 3.4, 'rooftop', 2),
    ],
    spots: [...ground, ...first, ...roof],
    entrance: [-2, 7],
    deskByAgent: Object.fromEntries(desks.map((d) => [d.agentId as string, d.id])),
    roomBySector: {},
    companyName: 'Teste',
    levels: [
      { index: 0, label: 'Térreo', elevation: 0, kind: 'floor' },
      { index: 1, label: '1º andar', elevation: 3.2, kind: 'floor' },
      { index: 2, label: 'Laje', elevation: 6.4, kind: 'roof' },
    ],
    stairs: [
      { id: 'stair-a', lower: 0, upper: 1, bottom: [18.4, 2.0], top: [23.3, 2.0], path: [[18.4, 2.0], [19.0, 2.0], [22.6, 2.0], [23.3, 2.0]] },
      { id: 'stair-b', lower: 1, upper: 2, bottom: [23.3, 0.8], top: [18.4, 0.8], path: [[23.3, 0.8], [22.6, 0.8], [19.0, 0.8], [18.4, 0.8]] },
    ],
  };
}

/** NavGrid de um andar: só as peças daquele andar; acima do térreo a grade cobre o prédio (ou o deque). */
function levelNav(plan: FloorPlan, level: number): NavGrid {
  const on = (l: number | undefined) => (l ?? 0) === level;
  const flat = <T extends { level?: number }>(x: T): T => ({ ...x, level: undefined });
  const deck = plan.rooms.find((r) => r.kind === 'rooftop')?.rect ?? plan.bounds;
  const area = level === 0 ? plan.site : level === 1 ? plan.bounds : deck;
  return NavGrid.fromPlan({
    ...plan,
    bounds: level === 2 ? deck : plan.bounds,
    site: area,
    levels: undefined,
    stairs: undefined,
    rooms: plan.rooms.filter((r) => on(r.level)).map(flat),
    walls: plan.walls.filter((w) => on(w.level)).map(flat),
    furniture: plan.furniture.filter((f) => on(f.level)).map(flat),
    spots: plan.spots.filter((s) => on(s.level)).map(flat),
  });
}

const LEVEL_SECTORS: OfficeSector[] = [
  { id: 's1', name: 'Tecnologia', color: '#6B8F5E', sortOrder: 0 },
  { id: 's2', name: 'Receita', color: '#C6A45A', sortOrder: 1 },
  { id: 's3', name: 'Marketing', color: '#8CC47A', sortOrder: 2 },
];

function makeLevelsAgents(withCeo = false): OfficeAgent[] {
  const list: OfficeAgent[] = [
    { id: 'l1', name: 'Atena', role: 'Dev', sectorId: 's1', status: 'online', isSupervisor: false },
    { id: 'l2', name: 'Ogilvy', role: 'Conteúdo', sectorId: 's3', status: 'online', isSupervisor: false },
    { id: 'l3', name: 'Turing', role: 'Vendas', sectorId: 's2', status: 'online', isSupervisor: false },
    { id: 'l4', name: 'Lia', role: 'Social media', sectorId: 's3', status: 'online', isSupervisor: false },
    { id: 'l5', name: 'Nina', role: 'Analista', sectorId: 's2', status: 'online', isSupervisor: false },
    { id: 'l6', name: 'Caio', role: 'Analista', sectorId: 's2', status: 'online', isSupervisor: false },
    { id: 'l7', name: 'Hera', role: 'Dev', sectorId: 's1', status: 'online', isSupervisor: false },
    { id: 'sup', name: 'Bukowiski', role: 'COO', sectorId: null, status: 'online', isSupervisor: true },
  ];
  if (withCeo) list.push({ id: CEO_ID, name: 'Charles', role: 'CEO', sectorId: null, status: 'online', isSupervisor: false, human: true });
  return list;
}

interface LevelsSim {
  sim: OfficeSim;
  plan: FloorPlan;
  navs: NavGrid[];
  spotById: Map<string, Spot>;
}

function makeLevelsSim(seed: number, opts: { withCeo?: boolean; agents?: OfficeAgent[]; dialogue?: DialogueApi & MaintenanceDialogue & RooftopDialogue } = {}): LevelsSim {
  const plan = makeLevelsPlan();
  const navs = [0, 1, 2].map((l) => levelNav(plan, l));
  const sim = new OfficeSim(plan, navs, opts.agents ?? makeLevelsAgents(opts.withCeo), LEVEL_SECTORS, {
    seed,
    dialogue: opts.dialogue ?? fakeDialogue,
    ceoId: CEO_ID,
    supervisorId: 'sup',
    ceoName: 'Charles',
  });
  return { sim, plan, navs, spotById: new Map(plan.spots.map((s) => [s.id, s] as const)) };
}

const LDT = 1 / 20;

/** `each` devolvendo true para ali mesmo. Devolve se parou antes do fim. */
function runLevels(sim: OfficeSim, seconds: number, each?: (events: SimEvent[], step: number) => boolean | void): boolean {
  const steps = Math.round(seconds / LDT);
  for (let i = 0; i < steps; i++) {
    sim.update(LDT, i * LDT * 1000);
    if (each?.(sim.drainEvents(), i) === true) return true;
  }
  return false;
}

/** Tempo máximo de um lance: o maior `path` na velocidade de escada do passo mais lento (+ folga). */
function maxStairTime(plan: FloorPlan): number {
  let len = 0;
  for (const st of plan.stairs ?? []) {
    let l = 0;
    for (let i = 1; i < st.path.length; i++) l += Math.hypot(st.path[i][0] - st.path[i - 1][0], st.path[i][1] - st.path[i - 1][1]);
    len = Math.max(len, l);
  }
  // 0.45 m/s para quem anda a 1.2 m/s; o passo mais lento do time é 1.1 m/s. Folga para a mão desviada.
  return (len + 0.6) / (0.45 * (1.1 / 1.2)) + 1;
}

/**
 * Checagens de continuidade por quadro, para todo mundo: sem salto em XZ, floorY igual à
 * elevação do andar fora da escada, andar só troca no lance (na metade), ninguém parado
 * nem esquecido na escada. Devolve as violações (até `max`).
 */
function stairWatcher(sim: OfficeSim, plan: FloorPlan, max = 8) {
  const maxRun = maxStairTime(plan);
  const prev = new Map<string, { x: number; z: number; visible: boolean; level: number; floorY: number; stair: string | null }>();
  const onStairSince = new Map<string, number>();
  const bad: string[] = [];
  const runs: Array<{ id: string; stair: string; up: boolean | null; at: number; from: number }> = [];
  const current = new Map<string, (typeof runs)[number]>();
  let t = 0;
  return {
    bad,
    runs,
    tick(): void {
      t += LDT;
      const stairs = sim.debugStairs();
      for (const p of sim.poses()) {
        const q = prev.get(p.id);
        const st = stairs[p.id];
        const level = p.level ?? 0;
        const floorY = p.floorY ?? 0;
        const tag = `t=${t.toFixed(2)} ${p.id} (${p.activityLabel})`;
        if (q && q.visible && p.visible) {
          const d = Math.hypot(p.x - q.x, p.z - q.z);
          if (d >= 0.2) bad.push(`${tag} salto ${d.toFixed(3)} m`);
          if (Math.abs(floorY - q.floorY) > 0.1) bad.push(`${tag} floorY pulou ${q.floorY.toFixed(2)} → ${floorY.toFixed(2)}`);
          if (level !== q.level && !(st || q.stair)) bad.push(`${tag} trocou de andar fora da escada ${q.level} → ${level}`);
          if (level !== q.level && st && Math.abs(floorY - (ELEV[q.level] + ELEV[level]) / 2) > 0.15) bad.push(`${tag} trocou de andar longe da metade (floorY ${floorY.toFixed(2)})`);
        }
        if (!st && Math.abs(floorY - ELEV[level]) > 1e-6) bad.push(`${tag} floorY ${floorY} fora da escada no andar ${level}`);
        if (st) {
          if (p.speed <= 0) bad.push(`${tag} parado na escada`);
          if (p.y !== 0) bad.push(`${tag} sentado na escada`);
          const since = onStairSince.get(p.id) ?? t;
          onStairSince.set(p.id, since);
          if (t - since > maxRun) bad.push(`${tag} preso na escada há ${(t - since).toFixed(1)} s`);
          if (!q?.stair) {
            const run = { id: p.id, stair: st, up: null, at: t, from: floorY };
            runs.push(run);
            current.set(p.id, run);
          }
          // Sentido: assim que a altura sai do patamar de partida.
          const run = current.get(p.id);
          if (run && run.up === null && floorY !== run.from) run.up = floorY > run.from;
        } else {
          onStairSince.delete(p.id);
          current.delete(p.id);
        }
        prev.set(p.id, { x: p.x, z: p.z, visible: p.visible, level, floorY, stair: st });
      }
      if (bad.length > max) bad.length = max;
    },
  };
}

describe('OfficeSim com andares (planta de teste)', () => {
  it('avatar sobe ao 1º andar e senta, vai à laje e desce ao térreo: escada contínua, andar troca na metade', () => {
    const { sim, plan, spotById } = makeLevelsSim(3, { withCeo: true });
    sim.setControlled(CEO_ID, true);
    const w = stairWatcher(sim, plan);
    const levels: number[] = [];
    const follow = (seconds: number) =>
      runLevels(sim, seconds, () => {
        w.tick();
        const l = sim.getPose(CEO_ID)?.level ?? 0;
        if (levels[levels.length - 1] !== l) levels.push(l);
      });

    // Pufe do 1º andar (clique perto dele, no andar em vista = 1).
    expect(sim.commandMove(CEO_ID, 12.1, 11.1, 12.1, 11.1, 1)).toBe(true);
    follow(LDT);
    expect(sim.getPose(CEO_ID)?.activityLabel).toBe('Subindo para o 1º andar');
    follow(70);
    let p = sim.getPose(CEO_ID);
    expect(sim.debugOccupancy().at[CEO_ID]).toBe('bean-1');
    expect(p?.level).toBe(1);
    expect(p?.floorY).toBeCloseTo(3.2, 6);
    expect(p?.y).toBeGreaterThan(0);
    expect(levels).toEqual([0, 1]);

    // Assento da laje.
    expect(sim.commandMove(CEO_ID, 20.4, 7.1, 20.4, 7.1, 2)).toBe(true);
    follow(60);
    p = sim.getPose(CEO_ID);
    const roofSeat = sim.debugOccupancy().at[CEO_ID];
    expect(roofSeat && spotById.get(roofSeat)?.kind).toBe('rooftopSeat');
    expect(p?.level).toBe(2);
    expect(p?.floorY).toBeCloseTo(6.4, 6);

    // Corredor do térreo: dois lances para baixo.
    expect(sim.commandMove(CEO_ID, 9, 7, 9, 7, 0)).toBe(true);
    follow(LDT);
    expect(sim.getPose(CEO_ID)?.activityLabel).toBe('Descendo para o térreo');
    follow(90);
    p = sim.getPose(CEO_ID);
    expect(p && Math.hypot(p.x - 9, p.z - 7)).toBeLessThan(0.05);
    expect(p?.level).toBe(0);
    expect(p?.floorY).toBe(0);
    expect(levels).toEqual([0, 1, 2, 1, 0]);
    const mine = w.runs.filter((r) => r.id === CEO_ID).map((r) => r.stair);
    expect(mine).toEqual(['stair-a', 'stair-b', 'stair-b', 'stair-a']);
    expect(w.bad).toEqual([]);
  });

  it('API do avatar: sem andar fica no andar atual; andar inexistente devolve false', () => {
    const { sim } = makeLevelsSim(4, { withCeo: true });
    sim.setControlled(CEO_ID, true);
    expect(sim.commandMove(CEO_ID, 12, 11, 12, 11, 1)).toBe(true);
    runLevels(sim, 70);
    expect(sim.getPose(CEO_ID)?.level).toBe(1);
    // Chamada antiga (sem andar): continua no 1º andar.
    expect(sim.commandMove(CEO_ID, 14, 7)).toBe(true);
    runLevels(sim, 20);
    const p = sim.getPose(CEO_ID);
    expect(p?.level).toBe(1);
    expect(p && Math.hypot(p.x - 14, p.z - 7)).toBeLessThan(0.05);
    expect(sim.commandMove(CEO_ID, 14, 7, 14, 7, 3)).toBe(false);
    expect(sim.commandMove(CEO_ID, 14, 7, 14, 7, -1)).toBe(false);
    expect(sim.commandMove(CEO_ID, 14, 7, 14, 7, 0.5)).toBe(false);
  });

  it('avatar no teclado: empurrar para dentro do lance sobe a escada sozinho', () => {
    const { sim, plan } = makeLevelsSim(5, { withCeo: true });
    sim.setControlled(CEO_ID, true);
    expect(sim.commandMove(CEO_ID, 18.4, 2.0)).toBe(true);
    runLevels(sim, 40);
    expect(Math.hypot((sim.getPose(CEO_ID)?.x ?? 0) - 18.4, (sim.getPose(CEO_ID)?.z ?? 0) - 2.0)).toBeLessThan(0.05);
    sim.steer(CEO_ID, 1, 0);
    const w = stairWatcher(sim, plan);
    let climbed = false;
    runLevels(sim, 3, () => {
      w.tick();
      if (sim.debugStairs()[CEO_ID] === 'stair-a') climbed = true;
    });
    expect(climbed).toBe(true);
    // Soltar o teclado no meio do lance não para ninguém na escada.
    sim.steer(CEO_ID, 0, 0);
    runLevels(sim, 15, () => {
      w.tick();
    });
    const p = sim.getPose(CEO_ID);
    expect(sim.debugStairs()[CEO_ID]).toBe(null);
    expect(p?.level).toBe(1);
    expect(p?.floorY).toBeCloseTo(3.2, 6);
    expect(p?.speed).toBe(0);
    expect(w.bad).toEqual([]);
  });

  it('escolhas por andar: café do próprio andar; quem está em cima desce para o banheiro', () => {
    let fromUpstairs = 0;
    let sameFloor = 0;
    let otherFloor = 0;
    let toiletFromAbove = 0;
    for (const seed of [1, 2, 3]) {
      const { sim } = makeLevelsSim(seed);
      const held = new Map<string, Set<string>>();
      /** Andar em que cada um estava (fora da escada) no quadro anterior: o da decisão. */
      const floorOf = new Map<string, number>();
      const cameDown = new Set<string>();
      runLevels(sim, 1500, () => {
        const { reserved, at } = sim.debugOccupancy();
        const stairs = sim.debugStairs();
        const now = new Map<string, Set<string>>();
        for (const [spotId, id] of Object.entries(reserved)) {
          const set = now.get(id) ?? new Set<string>();
          set.add(spotId);
          now.set(id, set);
        }
        for (const p of sim.poses()) {
          const mine = now.get(p.id) ?? new Set<string>();
          const old = held.get(p.id) ?? new Set<string>();
          const lv = floorOf.get(p.id) ?? 0;
          for (const sid of mine) {
            if (old.has(sid)) continue;
            if (sid === 'toilet' && lv > 0) cameDown.add(p.id);
            if ((sid !== 'coffee' && sid !== 'coffee-1') || lv === 2) continue;
            if (lv === 1) fromUpstairs++;
            if ((sid === 'coffee-1') === (lv === 1)) sameFloor++;
            else otherFloor++;
          }
          held.set(p.id, mine);
          if (at[p.id] === 'toilet' && cameDown.has(p.id)) {
            toiletFromAbove++;
            cameDown.delete(p.id);
          }
          if (!stairs[p.id]) floorOf.set(p.id, p.level ?? 0);
        }
      });
    }
    expect(sameFloor + otherFloor).toBeGreaterThan(10);
    expect(sameFloor / (sameFloor + otherFloor)).toBeGreaterThan(0.8);
    expect(fromUpstairs).toBeGreaterThan(0);
    expect(toiletFromAbove).toBeGreaterThan(0);
  });
});

/** Até alguém (fora `skip`) estar parado num andar de cima, fora da escada. */
function runUntilUpstairs(sim: OfficeSim, seconds: number, level: number, skip: ReadonlySet<string> = new Set()): string | null {
  let who: string | null = null;
  runLevels(sim, seconds, () => {
    const st = sim.debugStairs();
    const at = sim.debugOccupancy().at;
    for (const p of sim.poses()) {
      if (skip.has(p.id) || st[p.id] || (p.level ?? 0) !== level || !at[p.id] || p.speed > 0) continue;
      who = p.id;
      return true;
    }
  });
  return who;
}

describe('OfficeSim com andares: vida no prédio', () => {
  it('treinamento e estúdio continuam no 1º andar; a laje recebe visitas, bar e rodas de conversa', () => {
    const seen = { training: false, studio: false, roof: false, bar: false, roofTalk: false };
    const feeds: string[] = [];
    for (const seed of [1, 2, 3, 4]) {
      const { sim, spotById } = makeLevelsSim(seed);
      runLevels(sim, 1800, (ev) => {
        const { at } = sim.debugOccupancy();
        const pose = (id: string) => sim.getPose(id);
        for (const e of ev) {
          if (e.type === 'feed') feeds.push(e.text);
          if (e.type === 'say' && e.text.startsWith('laje ')) {
            const sid = at[e.agentId];
            const p = pose(e.agentId);
            if (sid && spotById.get(sid)?.level === 2 && p?.level === 2) seen.roofTalk = true;
          }
        }
        const sup = pose('sup');
        if (at.sup === 'stage' && sup?.anim === 'present' && sup.level === 1 && sup.floorY === 3.2) {
          const seated = Object.entries(at).filter(([id, sid]) => sid?.startsWith('aud-') && pose(id)?.level === 1 && (pose(id)?.y ?? 0) > 0);
          if (seated.length >= 3) seen.training = true;
        }
        for (const [id, sid] of Object.entries(at)) {
          const p = pose(id);
          const s = sid ? spotById.get(sid) : undefined;
          if (!p || !s) continue;
          if ((id === 'l2' || id === 'l4') && p.level === 1 && ((sid === 'studio-stage' && p.anim === 'present') || (sid?.startsWith('pod-') && p.activity === 'working'))) seen.studio = true;
          if ((s.kind === 'rooftopSeat' || s.kind === 'rooftopBar') && p.level === 2 && p.floorY === 6.4) {
            seen.roof = true;
            if (s.kind === 'rooftopBar' && p.held === 'mug' && p.anim === 'drink') seen.bar = true;
          }
        }
      });
    }
    expect(seen).toEqual({ training: true, studio: true, roof: true, bar: true, roofTalk: true });
    expect(feeds).toContain('Treinamento no auditório');
    expect(feeds.some((f) => / e .+ conversando na laje$/.test(f))).toBe(true);
  });

  it('reunião geral: quem está no 1º andar ou na laje desce para a sala de reunião', () => {
    const { sim, spotById } = makeLevelsSim(2);
    const up1 = runUntilUpstairs(sim, 1800, 1);
    expect(up1).not.toBeNull();
    const up2 = runUntilUpstairs(sim, 1800, 2);
    expect(up2).not.toBeNull();
    const upstairs = [...new Set([up1, up2])] as string[];
    expect(sim.callAllHands()).toBe(true);
    let allIn = false;
    runLevels(sim, 180, () => {
      const at = sim.debugOccupancy().at;
      allIn = sim.poses().every((p) => {
        const sid = at[p.id];
        return !!sid && (sid.startsWith('allhands-stand') || spotById.get(sid)?.roomId === 'meet');
      });
      return allIn;
    });
    expect(allIn).toBe(true);
    for (const id of upstairs) {
      expect(sim.getPose(id)?.level).toBe(0);
      expect(sim.getPose(id)?.floorY).toBe(0);
    }
  });

  it('chamado do supervisor e kickoff chegam a quem está em outro andar', () => {
    const { sim } = makeLevelsSim(3);
    const x = runUntilUpstairs(sim, 1800, 1, new Set(['sup']));
    expect(x).not.toBeNull();
    if (!x) return;
    const name = makeLevelsAgents().find((a) => a.id === x)?.name;
    sim.pushEvents([{ kind: 'delegation', from: 'sup', to: x, title: 'Relatório', demandId: 'd1' }]);
    let visited = false;
    const events: SimEvent[] = [];
    runLevels(sim, 180, (ev) => {
      events.push(...ev);
      if (sim.debugOccupancy().at[x] === 'coo-visitor' && sim.getPose(x)?.level === 0) visited = true;
    });
    expect(visited).toBe(true);
    expect(says(events, 'sup').some((e) => e.text === `delegate ${name} Relatório`)).toBe(true);
    expect(says(events, x).some((e) => e.text === 'accept Bukowiski')).toBe(true);

    const y = runUntilUpstairs(sim, 1800, 1, new Set(['sup', 'l1', 'l3']));
    expect(y).not.toBeNull();
    if (!y) return;
    sim.pushEvents([{ kind: 'kickoff', lead: 'l1', members: [y, 'l3'], title: 'Plano', demandId: 'k1' }]);
    let seated = false;
    const kick: SimEvent[] = [];
    runLevels(sim, 150, (ev) => {
      kick.push(...ev);
      const sid = sim.debugOccupancy().at[y];
      if (sid?.startsWith('meet-') && sim.getPose(y)?.level === 0) seated = true;
    });
    expect(seated).toBe(true);
    expect(says(kick, y).some((e) => e.text === 'member Plano')).toBe(true);
  });

  it('20 min com eventos aleatórios: sem parede atravessada em nenhum andar, sem salto, ninguém parado ou preso na escada (3 seeds)', () => {
    const statuses: OfficeAgentStatus[] = ['online', 'offline', 'standby'];
    for (const seed of [3, 17, 2024]) {
      const { sim, navs, plan } = makeLevelsSim(seed, { withCeo: true });
      const ids = makeLevelsAgents().map((a) => a.id);
      const rng = mulberry32(seed * 7919);
      const pick = (): string => ids[Math.floor(rng() * ids.length)];
      const w = stairWatcher(sim, plan);
      const bad: string[] = [];
      let n = 0;
      runLevels(sim, 1200, (_ev, step) => {
        w.tick();
        const st = sim.debugStairs();
        const { at, reserved } = sim.debugOccupancy();
        const used = new Set<string>();
        for (const [agentId, spotId] of Object.entries(at)) {
          if (!spotId) continue;
          if (used.has(spotId) || reserved[spotId] !== agentId) bad.push(`t=${(step * LDT).toFixed(2)} ${spotId} dividido`);
          used.add(spotId);
        }
        for (const p of sim.poses()) {
          if (!p.visible || st[p.id]) continue;
          const level = p.level ?? 0;
          if (navs[level].isWalkable(p.x, p.z) || plan.spots.some((s) => (s.level ?? 0) === level && onSpotLane([p.x, p.z], s))) continue;
          if (bad.length < 5) bad.push(`seed ${seed} t=${(step * LDT).toFixed(2)} ${p.id} dentro de parede/móvel no andar ${level} (${p.x.toFixed(3)}, ${p.z.toFixed(3)}) ${p.activityLabel}`);
        }
        if (rng() < LDT / 1.5) {
          const r = rng();
          const id = pick();
          const title = `Demanda ${n}`;
          const demandId = `d${n++}`;
          if (r < 0.2) sim.setStatus(id, statuses[Math.floor(rng() * statuses.length)]);
          else if (r < 0.25) sim.callAllHands();
          else if (r < 0.3) sim.endAllHands();
          else {
            const ev: DemandEvent =
              r < 0.4
                ? { kind: 'kickoff', lead: id, members: [pick(), pick()], title, demandId }
                : r < 0.55
                  ? { kind: 'delegation', from: rng() < 0.5 ? 'sup' : CEO_ID, to: id, title, demandId }
                  : r < 0.7
                    ? { kind: 'handoff', from: pick(), to: id, title, demandId }
                    : r < 0.8
                      ? { kind: 'error', agentId: id, title, demandId }
                      : { kind: rng() < 0.5 ? 'done' : 'started', agentId: id, title, demandId };
            sim.pushEvents([ev]);
          }
        }
        if (step % 400 === 0) {
          // Avatar para um andar qualquer de vez em quando (controle liga e desliga).
          sim.setControlled(CEO_ID, rng() < 0.7);
          sim.commandMove(CEO_ID, 2 + rng() * 20, 1 + rng() * 12, 2 + rng() * 20, 1 + rng() * 12, Math.floor(rng() * 3));
        }
      });
      expect(bad).toEqual([]);
      expect(w.bad).toEqual([]);
      expect(w.runs.length).toBeGreaterThan(10);
    }
  });

  it('mesmo seed reproduz as mesmas poses (com andar e altura)', () => {
    const snap = (seed: number) => {
      const { sim } = makeLevelsSim(seed);
      runLevels(sim, 600);
      return sim.poses().map((p) => [p.id, p.x.toFixed(6), p.z.toFixed(6), p.level, (p.floorY ?? 0).toFixed(6), p.anim].join('|'));
    };
    expect(snap(11)).toEqual(snap(11));
    expect(snap(11)).not.toEqual(snap(12));
  });

  it('escada: dois no mesmo sentido não começam juntos; quem sobe e quem desce usam lados opostos do lance', () => {
    const starts = new Map<string, number[]>();
    const sideUp: number[] = [];
    const sideDown: number[] = [];
    for (const seed of [1, 2, 3]) {
      const { sim, plan } = makeLevelsSim(seed);
      const w = stairWatcher(sim, plan);
      runLevels(sim, 1500, () => {
        w.tick();
        const st = sim.debugStairs();
        for (const p of sim.poses()) {
          // Meio do lance A (pista em x 19..22.6, eixo z = 2.0).
          if (st[p.id] !== 'stair-a' || p.x < 20 || p.x > 21.6) continue;
          const run = [...w.runs].reverse().find((r) => r.id === p.id);
          if (run?.up === true) sideUp.push(p.z - 2.0);
          else if (run?.up === false) sideDown.push(p.z - 2.0);
        }
      });
      expect(w.bad).toEqual([]);
      for (const r of w.runs) {
        expect(r.up).not.toBeNull();
        const key = `${seed}:${r.stair}:${r.up ? 'u' : 'd'}`;
        const list = starts.get(key) ?? [];
        list.push(r.at);
        starts.set(key, list);
      }
    }
    let pairs = 0;
    for (const list of starts.values()) {
      for (let i = 1; i < list.length; i++) {
        pairs++;
        expect(list[i] - list[i - 1]).toBeGreaterThanOrEqual(1.1 - 1e-6);
      }
    }
    expect(pairs).toBeGreaterThan(5);
    expect(sideUp.length).toBeGreaterThan(0);
    expect(sideDown.length).toBeGreaterThan(0);
    // Lance A sobe para leste: a mão de subida fica ao sul do eixo, a de descida ao norte.
    for (const d of sideUp) expect(d).toBeCloseTo(0.2, 5);
    for (const d of sideDown) expect(d).toBeCloseTo(-0.2, 5);
  });

  it('nav só do térreo (chamada antiga): a planta com andares fica toda no térreo', () => {
    const plan = makeLevelsPlan();
    const sim = new OfficeSim(plan, levelNav(plan, 0), makeLevelsAgents(true), LEVEL_SECTORS, {
      seed: 5,
      dialogue: fakeDialogue,
      ceoId: CEO_ID,
      supervisorId: 'sup',
      ceoName: 'Charles',
    });
    sim.setControlled(CEO_ID, true);
    expect(sim.commandMove(CEO_ID, 12, 11, 12, 11, 1)).toBe(false);
    expect(sim.commandMove(CEO_ID, 12, 7)).toBe(true);
    const feeds: string[] = [];
    const off = new Set<string>();
    runLevels(sim, 1200, (ev) => {
      for (const e of ev) if (e.type === 'feed') feeds.push(e.text);
      for (const p of sim.poses()) if (p.level !== 0 || p.floorY !== 0) off.add(p.id);
    });
    expect([...off]).toEqual([]);
    expect(feeds.some((f) => f.includes('laje') || f.includes('auditório') || f.includes('estúdio'))).toBe(false);
  });

  it('desempenho: 32 personagens em 3 andares, 10 min de simulação em menos de 3 s', () => {
    const extra: OfficeAgent[] = Array.from({ length: 24 }, (_, i) => ({
      id: `x${i}`,
      name: `Extra ${i}`,
      role: i % 3 === 0 ? 'Conteúdo' : 'Analista',
      sectorId: i % 2 === 0 ? 's2' : 's3',
      status: 'online' as const,
      isSupervisor: false,
    }));
    const { sim } = makeLevelsSim(9, { agents: [...makeLevelsAgents(), ...extra] });
    const t0 = performance.now();
    runLevels(sim, 600);
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(3000);
  });
});

// ─── Prédio real com andares (quando a planta já traz levels/stairs) ─────────

const REAL_HAS_LEVELS = (() => {
  const plan = buildFloorPlan(officeInput(6, 3));
  return (plan.levels?.length ?? 0) >= 3 && (plan.stairs?.length ?? 0) >= 2;
})();

describe.skipIf(!REAL_HAS_LEVELS)('OfficeSim no prédio real (andares da planta)', () => {
  it('lances da planta: patamares andáveis e ligados ao resto do andar de cada lado', () => {
    for (const [n, per] of [[2, 2], [6, 3], [12, 4]] as const) {
      const { plan, navs } = makeRealSim(n, per, 1);
      for (const st of plan.stairs ?? []) {
        expect(navs[st.lower].isWalkable(st.bottom[0], st.bottom[1]), `${n}x${per} ${st.id} bottom`).toBe(true);
        expect(navs[st.upper].isWalkable(st.top[0], st.top[1]), `${n}x${per} ${st.id} top`).toBe(true);
        expect(st.path[0]).toEqual(st.bottom);
        expect(st.path[st.path.length - 1]).toEqual(st.top);
      }
      // De uma mesa do térreo até cada spot de cima: caminho em cada perna.
      const desk = plan.spots.find((s) => s.kind === 'desk') as Spot;
      const a = (plan.stairs ?? []).find((s) => s.lower === 0) as StairLink;
      expect(navs[0].findPath([desk.x, desk.z], a.bottom)).not.toBeNull();
      for (const sp of plan.spots.filter((s) => (s.level ?? 0) > 0)) {
        const l = sp.level ?? 0;
        const arrive = (plan.stairs ?? []).find((s) => s.upper === l) as StairLink;
        const dest = sp.approach ?? [sp.x, sp.z];
        expect(navs[l].findPath(arrive.top, dest), `${n}x${per} ${sp.id}`).not.toBeNull();
      }
    }
  });

  it('simulação longa (3 seeds): por andar ninguém atravessa parede, sem salto, ninguém parado ou preso na escada; laje e treinamento acontecem', () => {
    let roof = 0;
    let training = 0;
    for (const [n, per, seed] of [[6, 3, 7], [6, 3, 1250], [12, 4, 31]] as const) {
      const { sim, plan, walkable, spotsAt } = makeRealSim(n, per, seed);
      const spotById = new Map(plan.spots.map((s) => [s.id, s] as const));
      const supId = 't0-0';
      const w = stairWatcher(sim, plan);
      const lastAt = new Map<string, string>();
      const bad: string[] = [];
      const steps = Math.round(1500 / LDT);
      for (let i = 0; i < steps; i++) {
        sim.update(LDT, i * LDT * 1000);
        for (const e of sim.drainEvents()) if (e.type === 'feed' && e.text === 'Treinamento no auditório') training++;
        w.tick();
        const { at, reserved } = sim.debugOccupancy();
        const used = new Set<string>();
        for (const [agentId, spotId] of Object.entries(at)) {
          if (!spotId) continue;
          if (used.has(spotId) || reserved[spotId] !== agentId) bad.push(`${spotId} dividido`);
          used.add(spotId);
        }
        for (const p of sim.poses()) {
          const sid = at[p.id];
          if (sid) lastAt.set(p.id, sid);
          const s = sid ? spotById.get(sid) : undefined;
          if (s && (s.kind === 'rooftopSeat' || s.kind === 'rooftopBar') && p.level === 2) roof++;
          if (p.id === supId && sid && s?.kind === 'stage' && p.level !== 1) bad.push(`palco fora do 1º andar (${p.level})`);
          if (!p.visible || walkable(p)) continue;
          const pos: Vec2 = [p.x, p.z];
          const lane = (id: string | undefined) => onSpotLane(pos, id ? spotById.get(id) : undefined);
          if (lane(sid ?? undefined) || lane(lastAt.get(p.id))) continue;
          if (Object.entries(reserved).some(([rid, aid]) => aid === p.id && lane(rid))) continue;
          if (p.anim === 'sit' && spotsAt(p).some((x) => x.pose === 'sit' && onSpotLane(pos, x))) continue;
          if (bad.length < 5) bad.push(`${n}x${per}/${seed} t=${(i * LDT).toFixed(2)} ${p.id} dentro de parede/móvel no andar ${p.level} (${p.x.toFixed(3)}, ${p.z.toFixed(3)}) ${p.activityLabel}`);
        }
        if (bad.length >= 5) break;
      }
      expect(bad).toEqual([]);
      expect(w.bad).toEqual([]);
      expect(w.runs.length).toBeGreaterThan(10);
    }
    expect(roof).toBeGreaterThan(0);
    expect(training).toBeGreaterThan(0);
  });

  it('avatar vai à laje pela escada real e volta à própria mesa na Diretoria do 1º andar', () => {
    const { sim, plan } = makeRealSim(6, 3, 3);
    sim.setControlled(CEO_ID, true);
    const seat = plan.spots.find((s) => s.kind === 'rooftopSeat') as Spot;
    const desk = plan.spots.find((s) => s.id === plan.deskByAgent[CEO_ID]) ?? (plan.spots.find((s) => s.kind === 'ceoDesk') as Spot);
    expect([desk.roomId, desk.level]).toEqual(['ceo', 1]);
    expect(sim.getPose(CEO_ID)?.level).toBe(1);
    const w = stairWatcher(sim, plan);
    expect(sim.commandMove(CEO_ID, seat.x, seat.z, seat.x, seat.z, 2)).toBe(true);
    runLevels(sim, 180, () => {
      w.tick();
      return sim.debugOccupancy().at[CEO_ID] === seat.id && (sim.getPose(CEO_ID)?.y ?? 0) > 0;
    });
    expect(sim.debugOccupancy().at[CEO_ID]).toBe(seat.id);
    expect(sim.getPose(CEO_ID)?.level).toBe(2);
    expect(sim.commandMove(CEO_ID, desk.x, desk.z, desk.x, desk.z, 1)).toBe(true);
    runLevels(sim, 180, () => {
      w.tick();
      return sim.debugOccupancy().at[CEO_ID] === desk.id && (sim.getPose(CEO_ID)?.y ?? 0) > 0;
    });
    expect(sim.debugOccupancy().at[CEO_ID]).toBe(desk.id);
    expect(sim.getPose(CEO_ID)?.level).toBe(1);
    expect(w.bad).toEqual([]);
    // Diretoria (1º andar) → laje → Diretoria: um lance para cada lado.
    expect(w.runs.filter((r) => r.id === CEO_ID).map((r) => [r.stair, r.up])).toEqual([
      ['stair-1-2', true],
      ['stair-1-2', false],
    ]);
  });
});

describe.skipIf(!REAL_HAS_LEVELS)('OfficeSim com as suítes e a reunião geral da planta real', () => {
  /** Lugares da mesa da reunião geral, da cabeceira (junto do telão) para a ponta leste. */
  function meetingSeats(plan: FloorPlan): { head: Spot; sides: Spot[] } {
    const seats = plan.spots.filter((s) => s.roomId === 'meeting' && s.kind === 'meeting');
    const head = seats.find((s) => s.group === MEETING_HEAD_GROUP) as Spot;
    const d = (s: Spot) => Math.hypot(s.x - head.x, s.z - head.z);
    return { head, sides: seats.filter((s) => s !== head).sort((p, q) => d(p) - d(q)) };
  }

  it('CEO começa na Diretoria do 1º andar; na reunião geral desce e senta na cabeceira esquerda; todos sentam', () => {
    const { sim, plan, ids } = makeRealSim(6, 3, 7);
    const desk = plan.spots.find((s) => s.id === plan.deskByAgent[CEO_ID]) as Spot;
    const start = sim.getPose(CEO_ID)!;
    expect([desk.kind, desk.roomId, desk.level]).toEqual(['ceoDesk', 'ceo', 1]);
    expect([start.level, start.floorY]).toEqual([1, LEVEL_H]);
    expect(sim.debugOccupancy().at[CEO_ID]).toBe(desk.id);
    const { head, sides } = meetingSeats(plan);
    // Cabeceira do CEO: a da esquerda na vista padrão (oeste), olhando para o telão.
    expect(head.agentId).toBe(CEO_ID);
    expect(head.level ?? 0).toBe(0);
    for (const s of sides) expect(head.x).toBeLessThan(s.x);
    expect(sides.length).toBeGreaterThanOrEqual(ids.length);

    const w = stairWatcher(sim, plan);
    runLevels(sim, 20, () => w.tick());
    expect(sim.callAllHands()).toBe(true);
    const seated = () => {
      const at = sim.debugOccupancy().at;
      return [CEO_ID, ...ids].every((id) => {
        const p = sim.getPose(id)!;
        const spot = plan.spots.find((s) => s.id === at[id]);
        return !p.visible || (spot?.roomId === 'meeting' && spot.kind === 'meeting' && p.y > 0);
      });
    };
    expect(runLevels(sim, 300, () => (w.tick(), seated()))).toBe(true);
    const at = sim.debugOccupancy().at;
    expect(at[CEO_ID]).toBe(head.id);
    expect(sim.getPose(CEO_ID)?.level).toBe(0);
    // Ninguém em pé com cadeira sobrando: todos nos lugares da mesa, os mais perto da cabeceira.
    const used = new Set(ids.filter((id) => sim.getPose(id)!.visible).map((id) => at[id]));
    expect(used.size).toBe(ids.filter((id) => sim.getPose(id)!.visible).length);
    for (const id of used) expect(String(id).startsWith('allhands-stand'), String(id)).toBe(false);
    const ranks = [...used].map((id) => sides.findIndex((s) => s.id === id)).sort((a, b) => a - b);
    expect(ranks[ranks.length - 1]).toBeLessThan(used.size + 2);
    // O CEO desceu pela escada (lance 0-1 descendo) sem saltos.
    expect(w.runs.some((r) => r.id === CEO_ID && r.stair === 'stair-0-1' && r.up === false)).toBe(true);
    expect(w.bad).toEqual([]);

    // Encerrada, ele volta para a Diretoria lá em cima.
    sim.endAllHands();
    expect(runLevels(sim, 240, () => (w.tick(), sim.debugOccupancy().at[CEO_ID] === desk.id))).toBe(true);
    expect(sim.getPose(CEO_ID)?.level).toBe(1);
    expect(w.bad).toEqual([]);
  });

  it('reunião pequena (kickoff) ocupa os lugares mais perto da cabeceira; quem conduz apresenta ao lado do telão', () => {
    const { sim, plan, ids } = makeRealSim(6, 3, 11);
    const { sides } = meetingSeats(plan);
    const host = plan.spots.find((s) => s.roomId === 'meeting' && s.kind === 'meetingHost') as Spot;
    const [lead, a, b] = [ids[3], ids[7], ids[12]];
    runLevels(sim, 5);
    sim.pushEvents([{ kind: 'kickoff', lead, members: [a, b], title: 'Lançamento', demandId: 'k1' }]);
    runLevels(sim, 0.2);
    const reserved = sim.debugOccupancy().reserved;
    const mine = (id: string) => Object.entries(reserved).find(([rid, aid]) => aid === id && rid.startsWith('meeting.'))?.[0];
    expect(mine(lead)).toBe(host.id);
    expect([mine(a), mine(b)].sort()).toEqual([sides[0].id, sides[1].id].sort());
  });

  it('kickoff do supervisor: até 6 convidados na mesa privativa da suíte (ele na cabeceira); mais que isso, na sala de reunião geral', () => {
    const { sim, plan, ids } = makeRealSim(6, 3, 13);
    const sup = ids[0];
    const head = plan.spots.find((s) => s.roomId === 'coo' && s.kind === 'visitor' && s.agentId === sup) as Spot;
    expect(head.group).toBe('coo-meeting');
    const table = new Set(plan.spots.filter((s) => s.roomId === 'coo' && s.group === 'coo-meeting').map((s) => s.id));
    expect(table.size).toBe(7);
    /** Lugares reservados por `id` (a mesa dele e o que mais tiver pegado). */
    const reservedBy = (id: string): string[] => Object.entries(sim.debugOccupancy().reserved).filter(([, aid]) => aid === id).map(([sid]) => sid);
    runLevels(sim, 5);
    const members = [ids[2], ids[5], ids[8], ids[11]];
    sim.pushEvents([{ kind: 'kickoff', lead: sup, members, title: 'Planejamento', demandId: 'k1' }]);
    const feed = sim.drainEvents().filter((e): e is Extract<SimEvent, { type: 'feed' }> => e.type === 'feed' && e.kind === 'meeting');
    expect(feed.map((e) => e.text)).toEqual(['Reunião na sala de T0 A: Planejamento']);
    expect(reservedBy(sup)).toContain(head.id);
    for (const m of members) expect(reservedBy(m).some((sid) => table.has(sid)), m).toBe(true);
    const w = stairWatcher(sim, plan);
    const seated = () => {
      const at = sim.debugOccupancy().at;
      return [sup, ...members].every((id) => table.has(at[id] ?? '') && (sim.getPose(id)?.y ?? 0) > 0);
    };
    expect(runLevels(sim, 200, () => (w.tick(), seated()))).toBe(true);
    expect(w.bad).toEqual([]);
    // Acaba e todo mundo volta; o próximo, com 7 convidados, não cabe: sala de reunião geral.
    runLevels(sim, 120);
    const many = ids.slice(1, 8);
    sim.pushEvents([{ kind: 'kickoff', lead: sup, members: many, title: 'Geral', demandId: 'k2' }]);
    const feed2 = sim.drainEvents().filter((e): e is Extract<SimEvent, { type: 'feed' }> => e.type === 'feed' && e.kind === 'meeting');
    expect(feed2.map((e) => e.text)).toEqual(['Reunião: Geral']);
    const host = plan.spots.find((s) => s.roomId === 'meeting' && s.kind === 'meetingHost') as Spot;
    expect(reservedBy(sup)).toContain(host.id);
    for (const m of many) expect(reservedBy(m).some((sid) => sid.startsWith('meeting.')), m).toBe(true);
  });

  it('chamado do supervisor: quem recebe vai à suíte dele no térreo (lugar de visita da suíte)', () => {
    const { sim, plan, ids } = makeRealSim(6, 3, 5);
    const sup = ids[0];
    const supDesk = plan.spots.find((s) => s.id === plan.deskByAgent[sup]) as Spot;
    expect([supDesk.kind, supDesk.roomId, supDesk.level ?? 0]).toEqual(['cooDesk', 'coo', 0]);
    const visitors = new Set(plan.spots.filter((s) => s.roomId === 'coo' && s.kind === 'visitor').map((s) => s.id));
    runLevels(sim, 5);
    const to = [ids[4], ids[9]];
    sim.pushEvents(to.map((id, i) => ({ kind: 'delegation' as const, from: sup, to: id, title: `Pedido ${i}`, demandId: `dl${i}` })));
    const reached = new Set<string>();
    runLevels(sim, 240, () => {
      const at = sim.debugOccupancy().at;
      for (const id of to) if (at[id] && visitors.has(at[id]!) && (sim.getPose(id)?.level ?? 0) === 0) reached.add(id);
      return reached.size === to.length;
    });
    expect([...reached].sort()).toEqual([...to].sort());
    // Escalonamento (erro) também vai até a suíte.
    const err = ids[14];
    sim.setWork(new Map([[err, { doing: [], waiting: [], error: [{ id: 'e1', title: 'Falha' }], todo: [], doneToday: 0 }]]));
    let escalated = false;
    runLevels(sim, 240, () => {
      const at = sim.debugOccupancy().at[err];
      escalated = !!at && visitors.has(at);
      return escalated;
    });
    expect(escalated).toBe(true);
  });
});
