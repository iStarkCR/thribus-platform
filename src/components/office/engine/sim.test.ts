import { describe, expect, it } from 'vitest';
import { buildFloorPlan } from './layout';
import { NavGrid } from './nav';
import { OfficeSim } from './sim';
import { CEO_ID } from './types';
import type {
  AgentWork,
  DemandEvent,
  DialogueApi,
  FloorPlan,
  NavLike,
  OfficeAgent,
  OfficeAgentStatus,
  OfficeInput,
  OfficeSector,
  RoomSpec,
  SimEvent,
  Spot,
  Vec2,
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

const fakeDialogue: DialogueApi = {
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

/** Mesma montagem do engine: planta e NavGrid reais, com o CEO humano. */
function makeRealSim(sectorCount: number, perSector: number, seed: number): { sim: OfficeSim; plan: FloorPlan; nav: NavGrid; ids: string[] } {
  const input = officeInput(sectorCount, perSector);
  const plan = buildFloorPlan(input);
  const nav = NavGrid.fromPlan(plan);
  const people: OfficeAgent[] = [
    ...input.agents,
    { id: CEO_ID, name: 'Diretora', role: 'CEO', sectorId: null, status: 'online', isSupervisor: false, human: true },
  ];
  const sim = new OfficeSim(plan, nav, people, input.sectors, {
    seed,
    dialogue: fakeDialogue,
    ceoId: CEO_ID,
    supervisorId: input.agents[0].id,
    ceoName: 'Diretora',
  });
  return { sim, plan, nav, ids: input.agents.map((a) => a.id) };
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
      const { sim, plan, nav } = makeRealSim(sectors, per, seed);
      const spotById = new Map(plan.spots.map((s) => [s.id, s] as const));
      const sitSpots = plan.spots.filter((s) => s.pose === 'sit');
      const lastAt = new Map<string, string>();
      const bad: string[] = [];
      runReal(sim, seconds, (step) => {
        const occ = sim.debugOccupancy();
        for (const p of sim.poses()) {
          const at = occ.at[p.id];
          if (at) lastAt.set(p.id, at);
          if (!p.visible || nav.isWalkable(p.x, p.z)) continue;
          const pos: Vec2 = [p.x, p.z];
          const last = lastAt.get(p.id);
          if (onSpotLane(pos, at ? spotById.get(at) : undefined) || onSpotLane(pos, last ? spotById.get(last) : undefined)) continue;
          if (Object.entries(occ.reserved).some(([sid, aid]) => aid === p.id && onSpotLane(pos, spotById.get(sid)))) continue;
          // Sentando/levantando (inclusive desfazendo o encaixe depois de uma interrupção).
          if (p.anim === 'sit' && sitSpots.some((s) => onSpotLane(pos, s))) continue;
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
          if (!p.visible || p.speed <= 0 || nav.isWalkable(p.x, p.z)) continue;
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
      const { sim, plan, nav, ids } = makeRealSim(6, 3, seed);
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
          if (p.visible && !nav.isWalkable(p.x, p.z) && !plan.spots.some((s) => onSpotLane([p.x, p.z], s)) && bad.length < 5) {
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
