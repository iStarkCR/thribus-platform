/**
 * Organograma vivo: cada atividade real vira uma sequência de pulsos.
 *
 * Módulo puro (sem DOM): recebe eventos da fila (`diffDemands`), aprovações,
 * memória e rotinas, e devolve "batidas" — cada batida registra uma linha no
 * Fluxo ao vivo e anima uma ou mais cadeias de trechos (rotas) no organograma.
 */
import { CEO_ID, type DemandEvent, type DemandLike } from '@/components/office/engine/types';
import { shortTitle } from '@/components/office/engine/live';

export type PulseKind = 'dispatch' | 'handoff' | 'memory' | 'done' | 'escalate' | 'reject';

export const PULSE_COLOR: Record<PulseKind, string> = {
  dispatch: 'rgb(var(--gold-bright))',
  handoff: 'rgb(var(--semantic-blue))',
  memory: '#a78bfa',
  done: 'rgb(var(--brand-bright))',
  escalate: 'rgb(var(--semantic-red))',
  reject: 'rgb(var(--creme-faint))',
};

/** Trechos do organograma. `reverse` percorre no sentido contrário (subida). */
export type Route =
  | { kind: 'ceo' } // Charles → Bukowiski
  | { kind: 'brain' } // Cortex Brain → Bukowiski
  | { kind: 'systems' } // Sistemas → Cortex Brain
  | { kind: 'sector'; agentId: string } // Bukowiski → setor do colaborador
  | { kind: 'rail'; agentId: string } // setor → colaborador
  | { kind: 'arc'; from: string; to: string }; // colaborador → colaborador

export type NodeRef =
  | { node: 'ceo' | 'brain' | 'coo' | 'systems' }
  | { node: 'sector' | 'agent'; agentId: string };

export interface PulseStep {
  route: Route;
  pulse: PulseKind;
  reverse?: boolean;
  /** Nó que acende quando o pulso chega. */
  arrive?: NodeRef;
}

export interface FeedLine {
  pulse: PulseKind;
  who: string;
  what: string;
  /** Horário real da atividade (ISO); ausente = agora. */
  at?: string;
}

export interface Beat {
  log?: FeedLine;
  /** Cadeias rodam em paralelo; os trechos de uma cadeia, em sequência. */
  chains: PulseStep[][];
  /** Nós que acendem no início da batida (sem pulso). */
  flash?: { ref: NodeRef; pulse: PulseKind }[];
}

export interface PulseContext {
  supervisorId: string | null;
  /** Nome de exibição (colaborador, supervisor ou CEO). */
  name: (id: string) => string;
  /** Colaborador desenhado no organograma (fora o supervisor). */
  inChart: (id: string) => boolean;
  /** Demanda raiz = pedido do Charles (sem demanda-mãe). */
  isRoot: (demandId: string) => boolean;
}

const down = (agentId: string, pulse: PulseKind): PulseStep[] => [
  { route: { kind: 'sector', agentId }, pulse, arrive: { node: 'sector', agentId } },
  { route: { kind: 'rail', agentId }, pulse, arrive: { node: 'agent', agentId } },
];
const up = (agentId: string, pulse: PulseKind): PulseStep[] => [
  { route: { kind: 'rail', agentId }, pulse, reverse: true, arrive: { node: 'sector', agentId } },
  { route: { kind: 'sector', agentId }, pulse, reverse: true, arrive: { node: 'coo' } },
];
const ceoToCoo = (pulse: PulseKind): PulseStep => ({ route: { kind: 'ceo' }, pulse, arrive: { node: 'coo' } });
const cooToCeo = (pulse: PulseKind): PulseStep => ({ route: { kind: 'ceo' }, pulse, reverse: true, arrive: { node: 'ceo' } });
const arc = (from: string, to: string): PulseStep => ({ route: { kind: 'arc', from, to }, pulse: 'handoff', arrive: { node: 'agent', agentId: to } });

/** Batidas de um evento da fila de demandas. */
export function beatsForEvent(ev: DemandEvent, ctx: PulseContext, at?: string): Beat[] {
  const { supervisorId: sup, name, inChart } = ctx;
  const coo = sup ? name(sup) : 'Bukowiski';
  const ceo = name(CEO_ID);

  switch (ev.kind) {
    case 'delegation': {
      const beats: Beat[] = [];
      if (ev.from === CEO_ID) {
        beats.push({ log: { pulse: 'dispatch', who: `${ceo} → ${coo}`, what: `pedido: ${ev.title}`, at }, chains: [[ceoToCoo('dispatch')]] });
        if (ev.to === sup || !inChart(ev.to)) return beats;
        beats.push({ log: { pulse: 'dispatch', who: `${coo} → ${name(ev.to)}`, what: ev.title, at }, chains: [down(ev.to, 'dispatch')] });
        return beats;
      }
      if (ev.from === sup) {
        if (!inChart(ev.to)) return [];
        return [{ log: { pulse: 'dispatch', who: `${coo} → ${name(ev.to)}`, what: ev.title, at }, chains: [down(ev.to, 'dispatch')] }];
      }
      // Subdemanda de um colaborador pra outro = consulta.
      if (!inChart(ev.from) || !inChart(ev.to)) return [];
      return [{ log: { pulse: 'handoff', who: `${name(ev.from)} → ${name(ev.to)}`, what: `consulta: ${ev.title}`, at }, chains: [[arc(ev.from, ev.to)]] }];
    }

    case 'kickoff': {
      const members = ev.members.filter(inChart);
      if (!members.length) return [];
      const who = `${ev.lead === sup ? coo : name(ev.lead)} → ${members.length} colaboradores`;
      const chains = ev.lead === sup || !inChart(ev.lead)
        ? members.map((m) => down(m, 'dispatch'))
        : members.map((m) => [arc(ev.lead, m)]);
      return [{ log: { pulse: 'dispatch', who, what: ev.title, at }, chains }];
    }

    case 'handoff':
      if (!inChart(ev.from) || !inChart(ev.to)) return [];
      return [{ log: { pulse: 'handoff', who: `${name(ev.from)} → ${name(ev.to)}`, what: `passou adiante: ${ev.title}`, at }, chains: [[arc(ev.from, ev.to)]] }];

    case 'done': {
      const beats: Beat[] = [];
      if (ev.agentId !== sup && inChart(ev.agentId)) {
        beats.push({ log: { pulse: 'done', who: `${name(ev.agentId)} → ${coo}`, what: `entregou: ${ev.title}`, at }, chains: [up(ev.agentId, 'done')] });
      }
      if (ctx.isRoot(ev.demandId)) {
        beats.push({ log: { pulse: 'done', who: `${coo} → ${ceo}`, what: `entregue: ${ev.title}`, at }, chains: [[cooToCeo('done')]] });
      }
      return beats;
    }

    case 'error': {
      const beats: Beat[] = [];
      if (ev.agentId !== sup && inChart(ev.agentId)) {
        beats.push({ log: { pulse: 'escalate', who: `${name(ev.agentId)} → ${coo}`, what: `travou: ${ev.title}`, at }, chains: [up(ev.agentId, 'escalate')] });
      }
      beats.push({ log: { pulse: 'escalate', who: `${coo} → ${ceo}`, what: `escalou: ${ev.title}`, at }, chains: [[cooToCeo('escalate')]] });
      return beats;
    }

    case 'started':
    case 'waiting':
      if (!inChart(ev.agentId)) return [];
      return [{ chains: [], flash: [{ ref: { node: 'agent', agentId: ev.agentId }, pulse: 'dispatch' }] }];
  }
}

/**
 * Reencenação de hoje ao abrir a tela: as últimas `max` demandas do dia
 * (delegação + desfecho, se já houve), com o horário real de cada uma.
 */
export function replayToday(
  demands: DemandLike[],
  supervisorId: string | null,
  nowMs: number,
  max = 5,
): { ev: DemandEvent; at: string }[] {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' });
  const today = day.format(nowMs);
  const byId = new Map(demands.map((d) => [d.id, d]));
  const todays = demands
    .filter((d) => d.createdAt && day.format(Date.parse(d.createdAt)) === today)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .slice(-max);

  const out: { ev: DemandEvent; at: string }[] = [];
  for (const d of todays) {
    const title = shortTitle(d.title) || 'Demanda sem título';
    const parent = d.parentId ? byId.get(d.parentId) : undefined;
    const from = parent ? parent.agentId : d.parentId ? supervisorId ?? CEO_ID : CEO_ID;
    if (from !== d.agentId) out.push({ ev: { kind: 'delegation', from, to: d.agentId, title, demandId: d.id }, at: d.createdAt });
    const end = d.finishedAt ?? d.updatedAt;
    if (d.status === 'done') out.push({ ev: { kind: 'done', agentId: d.agentId, title, demandId: d.id }, at: end });
    if (d.status === 'error') out.push({ ev: { kind: 'error', agentId: d.agentId, title, demandId: d.id }, at: end });
  }
  return out;
}

/** Pedido novo esperando o Charles: sobe do colaborador (se houver) até o CEO. */
export function beatsForApproval(title: string, agentId: string | null, ctx: PulseContext): Beat[] {
  const coo = ctx.supervisorId ? ctx.name(ctx.supervisorId) : 'Bukowiski';
  const beats: Beat[] = [];
  if (agentId && ctx.inChart(agentId)) {
    beats.push({ log: { pulse: 'escalate', who: `${ctx.name(agentId)} → ${coo}`, what: `pede autorização: ${title}` }, chains: [up(agentId, 'escalate')] });
  }
  beats.push({ log: { pulse: 'escalate', who: `${coo} → ${ctx.name(CEO_ID)}`, what: `para aprovar: ${title}` }, chains: [[cooToCeo('escalate')]] });
  return beats;
}

/** Decisão do Charles descendo a cadeia. */
export function beatsForDecision(title: string, agentId: string | null, approved: boolean, ctx: PulseContext): Beat[] {
  const pulse: PulseKind = approved ? 'dispatch' : 'reject';
  const coo = ctx.supervisorId ? ctx.name(ctx.supervisorId) : 'Bukowiski';
  const beats: Beat[] = [
    { log: { pulse, who: `${ctx.name(CEO_ID)} → ${coo}`, what: `${approved ? 'aprovou' : 'recusou'}: ${title}` }, chains: [[ceoToCoo(pulse)]] },
  ];
  if (agentId && ctx.inChart(agentId)) beats.push({ chains: [down(agentId, pulse)] });
  return beats;
}

/** Fatos novos no banco de memória (Bukowiski gravando). */
export function beatsForMemory(added: number, lastFact: string | null, ctx: PulseContext): Beat[] {
  const coo = ctx.supervisorId ? ctx.name(ctx.supervisorId) : 'Bukowiski';
  const what = added === 1 && lastFact ? `fato gravado: ${shortTitle(lastFact, 70)}` : `${added} fatos gravados`;
  return [{
    log: { pulse: 'memory', who: `${coo} → Cortex Brain`, what },
    chains: [[{ route: { kind: 'brain' }, pulse: 'memory', reverse: true, arrive: { node: 'brain' } }]],
  }];
}

/** Rotina do daemon que acabou de rodar. */
export function beatsForRoutine(
  run: { routine: string; status: 'ok' | 'alert' | 'error'; summary: string | null; ranAt: string },
  ctx: PulseContext,
): Beat[] {
  const coo = ctx.supervisorId ? ctx.name(ctx.supervisorId) : 'Bukowiski';
  const ceo = ctx.name(CEO_ID);
  const summary = run.summary ?? '';
  if (run.routine === 'briefing') {
    const ok = run.status !== 'error';
    return [{
      log: { pulse: ok ? 'done' : 'escalate', who: `${coo} → ${ceo}`, what: ok ? 'briefing matinal enviado' : `briefing falhou${summary ? `: ${summary}` : ''}`, at: run.ranAt },
      chains: [[cooToCeo(ok ? 'done' : 'escalate')]],
    }];
  }
  const beats: Beat[] = [{
    log: { pulse: run.status === 'ok' ? 'memory' : 'escalate', who: 'Sistemas → Cortex Brain', what: `varredura: ${summary || (run.status === 'ok' ? 'sem alerta' : 'com alerta')}`, at: run.ranAt },
    chains: [[{ route: { kind: 'systems' }, pulse: run.status === 'ok' ? 'memory' : 'escalate', arrive: { node: 'brain' } }]],
    flash: [{ ref: { node: 'systems' }, pulse: run.status === 'ok' ? 'done' : 'escalate' }],
  }];
  if (run.status !== 'ok') {
    beats.push({ log: { pulse: 'escalate', who: `${coo} → ${ceo}`, what: 'alerta enviado no WhatsApp', at: run.ranAt }, chains: [[cooToCeo('escalate')]] });
  }
  return beats;
}
