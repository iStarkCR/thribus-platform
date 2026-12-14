/**
 * Pré-visualização do Escritório 3D sem login/Supabase (office-preview.html).
 * Time interno sintético + demandas que evoluem sozinhas para exercitar os
 * eventos do motor (delegação, reunião, entrega, dependência liberada, erro).
 * Não entra no build de produção: o vite build só usa index.html.
 */
import { StrictMode, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import type { Agent, AgentStatus, Sector } from '@/types';
import type { Demand, DemandStatus } from '@/services/demands';
import { aggregateByAgent } from '@/lib/agent-live-stats';
import { OfficeView } from './OfficeView';
import { INTERNAL_COMPANY } from './OfficeChat';
import type { SystemStatus } from './engine/types';
import '@/styles/globals.css';
import './office.css';

// Tema escuro + Liquid Glass, como o app aplica antes de montar o React.
const root = document.documentElement;
root.classList.remove('light');
root.classList.add('glass');
root.style.setProperty('--font-ui', "'Manrope', system-ui, sans-serif");

// ─── Time sintético ──────────────────────────────────────────────────────────

const WS = 'ws-thribus-interno';
const STAMP = '2026-01-05T12:00:00.000Z';

function sector(id: string, name: string, color: string, sortOrder: number, parentId?: string): Sector {
  return { id, workspaceId: WS, slug: id, name, color, sortOrder, parentId };
}

// Organograma de dez/2026: QA dentro de Desenvolvimento, Produto dentro de Comercial, Infra &
// Segurança na sala de servidores.
const SECTORS: Sector[] = [
  sector('sec-gestao', 'Gestão', '#6B8F5E', 0),
  sector('sec-dev', 'Desenvolvimento', '#6366f1', 1),
  sector('sec-qa', 'QA · Testes', '#f97316', 2, 'sec-dev'),
  sector('sec-infra', 'Infra & Segurança', '#0ea5e9', 3),
  sector('sec-dados', 'Dados & BI', '#eab308', 4),
  sector('sec-comercial', 'Comercial', '#3b82f6', 5),
  sector('sec-produto', 'Produto', '#ec4899', 6, 'sec-comercial'),
  sector('sec-suporte', 'Suporte', '#8b5cf6', 7),
  sector('sec-cliente', 'Cliente · Atendimento', '#14b8a6', 8),
  sector('sec-receita', 'Receita · Crescimento', '#10b981', 9),
  sector('sec-governanca', 'Governança', '#64748b', 10),
  sector('sec-marketing', 'Marketing · Conteúdo', '#6B8F5E', 11),
];

function agent(id: string, name: string, sectorId: string, role: string, opts: { status?: AgentStatus; isSupervisor?: boolean } = {}): Agent {
  return {
    id,
    name,
    client: INTERNAL_COMPANY,
    sector: role,
    type: 'operacional',
    status: opts.status ?? 'online',
    model: 'claude-sonnet-5-5',
    systemPrompt: '',
    tools: [],
    workspaceId: WS,
    sectorId,
    isSupervisor: opts.isSupervisor ?? false,
    stats: { today: 0, resolution: 0, avgResponseTime: 0, escalated: 0 },
    createdAt: STAMP,
    updatedAt: STAMP,
  };
}

const AGENTS: Agent[] = [
  agent('bukowiski', 'Bukowiski', 'sec-gestao', 'COO', { isSupervisor: true }),
  agent('turing', 'Turing', 'sec-dev', 'Engenharia · Dev'),
  agent('atlas', 'Atlas', 'sec-dev', 'Automação n8n'),
  agent('deming', 'Deming', 'sec-qa', 'QA · Testes', { status: 'standby' }),
  agent('argos', 'Argos', 'sec-infra', 'Infra / SRE'),
  agent('heimdall', 'Heimdall', 'sec-infra', 'Segurança · Acesso'),
  agent('codd', 'Codd', 'sec-dados', 'Dados · BI'),
  agent('marina', 'Marina', 'sec-dados', 'Análises / BI', { status: 'standby' }),
  agent('estee', 'Estée', 'sec-comercial', 'Vendas · SDR'),
  agent('gabriel', 'Gabriel', 'sec-comercial', 'Vendas · CRM (Talki)', { status: 'standby' }),
  agent('beatriz', 'Beatriz', 'sec-comercial', 'Vendas · BI', { status: 'standby' }),
  agent('thiago', 'Thiago', 'sec-comercial', 'Vendas · Colaboradores Digitais', { status: 'standby' }),
  agent('larissa', 'Larissa', 'sec-comercial', 'Vendas · Treinamentos de IA', { status: 'standby' }),
  agent('pedro', 'Pedro', 'sec-comercial', 'Vendas · BarberAI', { status: 'standby' }),
  agent('drucker', 'Drucker', 'sec-produto', 'Produto · PM'),
  agent('watson', 'Watson', 'sec-suporte', 'Suporte (hub)'),
  agent('lucas', 'Lucas', 'sec-suporte', 'Suporte · Talki', { status: 'standby' }),
  agent('camila', 'Camila', 'sec-suporte', 'Suporte · BarberAI', { status: 'standby' }),
  agent('rafael', 'Rafael', 'sec-suporte', 'Suporte · Thribus Platform', { status: 'standby' }),
  agent('juliana', 'Juliana', 'sec-suporte', 'Suporte · Financeiro', { status: 'standby' }),
  agent('arkad', 'Arkad', 'sec-receita', 'Financeiro'),
  agent('bernays', 'Bernays', 'sec-receita', 'Marketing'),
  agent('bianca', 'Bianca', 'sec-receita', 'Vendas · Fibra'),
  agent('florence', 'Florence', 'sec-cliente', 'Customer Success'),
  agent('iris', 'Íris', 'sec-cliente', 'Recepção · triagem'),
  agent('lente', 'Lente', 'sec-cliente', 'Customer Insight'),
  agent('ginsburg', 'Ginsburg', 'sec-governanca', 'Jurídico'),
  agent('atena', 'Atena', 'sec-marketing', 'Estratégia de conteúdo'),
  agent('ogilvy', 'Ogilvy', 'sec-marketing', 'Redação · Campanhas'),
];

const SUPERVISOR = 'bukowiski';

const TASKS: Record<string, string[]> = {
  argos: ['Ajustar alertas de latência do worker', 'Rotacionar certificados do proxy', 'Revisar uso de disco da VPS'],
  atlas: ['Automatizar relatório semanal de vendas', 'Fluxo de follow-up de propostas', 'Webhook de novos leads no CRM'],
  codd: ['Painel de churn semanal', 'Consulta de inadimplência por plano', 'Base de métricas do trimestre'],
  drucker: ['Especificar fila de demandas v2', 'Priorizar backlog do sprint', 'Roteiro de onboarding de clientes'],
  heimdall: ['Auditar acessos do painel', 'Revisar permissões do banco', 'Checklist de segurança do deploy'],
  turing: ['Refatorar fila de webhooks', 'Corrigir paginação do relatório', 'Revisar PR do módulo de cobrança'],
  marina: ['Análise de tempo médio de resposta', 'Relatório de chamados reabertos'],
  arkad: ['Conciliação de recebíveis do mês', 'Projeção de caixa para 90 dias', 'Fechamento de custos de IA'],
  bernays: ['Pauta de posts da semana', 'Briefing da campanha de fim de ano'],
  bianca: ['Proposta comercial fibra 500 Mega', 'Follow-up de leads quentes'],
  estee: ['Cadência de prospecção B2B', 'Qualificar leads do formulário do site'],
  florence: ['Plano de sucesso para contas novas', 'Revisão de saúde das contas'],
  iris: ['Triagem de mensagens da manhã', 'Roteamento de chamados urgentes'],
  lente: ['Sintetizar feedback de clientes', 'Mapa de dores do trimestre'],
  watson: ['Fila de suporte nível 1', 'Base de respostas do suporte'],
  ginsburg: ['Revisar contrato de prestação de serviço', 'Parecer sobre termos de uso e LGPD'],
  atena: ['Calendário editorial do mês', 'Estratégia de conteúdo para reels'],
  ogilvy: ['Copy da campanha de lançamento', 'Roteiro de três reels'],
  deming: ['Regressão do fluxo de demandas', 'Teste de carga do worker', 'Checklist de testes do release'],
  gabriel: ['Demonstração do CRM para lead novo', 'Proposta de implantação do Talki'],
  beatriz: ['Proposta de painel de BI', 'Diagnóstico de dados para prospect'],
  thiago: ['Apresentação de colaboradores digitais', 'Escopo de agente para cliente novo'],
  larissa: ['Proposta de treinamento de IA', 'Agenda de turmas do trimestre'],
  pedro: ['Demonstração do BarberAI', 'Follow-up de barbearias em teste'],
  lucas: ['Chamado de canal desconectado no Talki', 'Dúvida sobre etiquetas no Talki'],
  camila: ['Ajuste de agenda no BarberAI', 'Dúvida sobre comissões no BarberAI'],
  rafael: ['Chamado de integração do painel', 'Dúvida sobre permissões de workspace'],
  juliana: ['Enviar segunda via de fatura', 'Reemitir nota fiscal de novembro'],
};

const PARENT_TITLES = ['Revisão operacional da semana', 'Plano do próximo trimestre', 'Preparar reunião de resultados', 'Ajustes pedidos pelo CEO'];

/** Projetos com reunião de alinhamento (pai orquestrado com várias filhas de uma vez). */
const KICKOFFS: { title: string; members: string[] }[] = [
  { title: 'Campanha de fim de ano', members: ['bernays', 'ogilvy', 'atena'] },
  { title: 'Melhorias do atendimento', members: ['watson', 'iris', 'lente'] },
  { title: 'Fechamento do mês', members: ['arkad', 'codd'] },
  { title: 'Nova automação de vendas', members: ['atlas', 'estee', 'bianca'] },
];

// ─── Demandas sintéticas ─────────────────────────────────────────────────────

let seq = 0;
const iso = (ms: number) => new Date(ms).toISOString();
const pick = <T,>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)];

function demand(
  agentId: string,
  title: string,
  status: DemandStatus,
  at: number,
  extra: Partial<Pick<Demand, 'parentId' | 'dependsOn' | 'orchestrate' | 'error'>> = {},
): Demand {
  seq += 1;
  return {
    id: `dem-${seq}`,
    userId: 'preview',
    agentId,
    title,
    description: null,
    project: null,
    status,
    priority: 1,
    result: null,
    error: extra.error ?? null,
    parentId: extra.parentId ?? null,
    costUsd: 0,
    durationMs: 0,
    totalTokens: 0,
    retryCount: 0,
    dependsOn: extra.dependsOn ?? [],
    dueDate: null,
    tags: [],
    orchestrate: extra.orchestrate ?? false,
    startedAt: status === 'todo' ? null : iso(at),
    finishedAt: status === 'done' ? iso(at) : null,
    scheduledAt: null,
    model: null,
    effort: null,
    maxMinutes: null,
    workingDir: null,
    callbackSessionId: null,
    originMessageId: null,
    createdAt: iso(at),
    updatedAt: iso(at),
  };
}

function initialDemands(now: number): Demand[] {
  const min = 60_000;
  const parent = demand(SUPERVISOR, 'Revisão operacional da semana', 'doing', now - 40 * min);
  const churn = demand('codd', 'Painel de churn semanal', 'doing', now - 4 * min, { parentId: parent.id });
  return [
    parent,
    demand('turing', 'Refatorar fila de webhooks', 'doing', now - 30 * min, { parentId: parent.id }),
    churn,
    demand('heimdall', 'Auditar acessos do painel', 'doing', now - 2 * min, { parentId: parent.id }),
    demand('atlas', 'Automatizar relatório semanal de vendas', 'todo', now - 4 * min, { parentId: parent.id, dependsOn: [churn.id] }),
    demand('bianca', 'Proposta comercial fibra 500 Mega', 'doing', now - 20 * min),
    demand('watson', 'Fila de suporte nível 1', 'doing', now - 50 * min),
    demand('ginsburg', 'Revisar contrato de prestação de serviço', 'waiting', now - 25 * min),
    demand('arkad', 'Conciliação de recebíveis do mês', 'error', now - 12 * min, { error: 'Extrato do banco indisponível' }),
    demand('florence', 'Revisão de saúde das contas', 'done', now - 70 * min),
    demand('estee', 'Qualificar leads do formulário do site', 'done', now - 45 * min),
    demand('ogilvy', 'Roteiro de três reels', 'done', now - 15 * min),
  ];
}

const TICK_MS = 4000;
/** 1ª delegação logo no início; depois uma a cada ~24 s. */
const FIRST_DELEGATION_TICK = 3;
const DELEGATION_EVERY = 6;
/** Pedido direto do CEO (demanda sem pai) a cada ~40 s. */
const CEO_REQUEST_EVERY = 10;
/** Tempo mínimo trabalhando antes de poder entregar. */
const MIN_WORK_MS = 45_000;
const MAX_DEMANDS = 60;

function update(list: Demand[], id: string, patch: Partial<Demand>, now: number): Demand[] {
  return list.map((d) => (d.id === id ? { ...d, ...patch, updatedAt: iso(now) } : d));
}

function startPatch(now: number): Partial<Demand> {
  return { status: 'doing', startedAt: iso(now), error: null };
}

const age = (d: Demand, now: number) => now - Date.parse(d.updatedAt);

/** Escolhe quem recebe uma nova demanda: de preferência alguém sem nada em andamento. */
function pickAssignee(list: Demand[]): string {
  const busy = new Set(list.filter((d) => d.status === 'doing').map((d) => d.agentId));
  const pool = AGENTS.filter((a) => !a.isSupervisor && a.status !== 'offline');
  const free = pool.filter((a) => !busy.has(a.id));
  return pick(free.length ? free : pool).id;
}

function delegate(list: Demand[], now: number, round: number): Demand[] {
  // A cada 3 rodadas, um projeto com reunião de alinhamento (kickoff).
  if (round % 3 === 2) {
    const k = KICKOFFS[Math.floor(round / 3) % KICKOFFS.length];
    const parent = demand(SUPERVISOR, k.title, 'doing', now, { orchestrate: true });
    const children: Demand[] = [];
    k.members.forEach((agentId, i) => {
      const prev = children[i - 1];
      children.push(
        demand(agentId, pick(TASKS[agentId]), prev ? 'todo' : 'doing', now, {
          parentId: parent.id,
          dependsOn: prev ? [prev.id] : [],
        }),
      );
    });
    return [...list, parent, ...children];
  }
  const open = list.find((d) => d.agentId === SUPERVISOR && d.status === 'doing' && !d.orchestrate);
  const parent = open ?? demand(SUPERVISOR, pick(PARENT_TITLES), 'doing', now);
  const out = open ? list : [...list, parent];
  const agentId = pickAssignee(out);
  const busy = out.some((d) => d.agentId === agentId && d.status === 'doing');
  return [...out, demand(agentId, pick(TASKS[agentId]), busy ? 'todo' : 'doing', now, { parentId: parent.id })];
}

function evolve(prev: Demand[], now: number, tick: number): Demand[] {
  let list = prev;

  // Bukowiski delega (às vezes com reunião).
  if (tick === FIRST_DELEGATION_TICK || (tick > FIRST_DELEGATION_TICK && (tick - FIRST_DELEGATION_TICK) % DELEGATION_EVERY === 0)) {
    list = delegate(list, now, Math.floor((tick - FIRST_DELEGATION_TICK) / DELEGATION_EVERY));
  }
  if (tick % CEO_REQUEST_EVERY === 7) {
    const agentId = pickAssignee(list);
    list = [...list, demand(agentId, pick(TASKS[agentId]), 'doing', now)];
  }

  // Entregas (e um erro ocasional) de quem já trabalha há algum tempo.
  const ripe = list.filter((d) => d.status === 'doing' && d.agentId !== SUPERVISOR && age(d, now) >= MIN_WORK_MS);
  if (ripe.length && Math.random() < 0.45) {
    const d = pick(ripe);
    list =
      Math.random() < 0.12
        ? update(list, d.id, { status: 'error', error: 'Timeout ao consultar o sistema de origem' }, now)
        : update(list, d.id, { status: 'done', finishedAt: iso(now), durationMs: now - Date.parse(d.startedAt ?? d.createdAt) }, now);
  }

  // De vez em quando alguém para esperando aprovação; depois retoma.
  const doing = list.filter((d) => d.status === 'doing' && d.agentId !== SUPERVISOR && age(d, now) >= 10_000);
  if (doing.length && Math.random() < 0.06) list = update(list, pick(doing).id, { status: 'waiting' }, now);
  for (const d of list) {
    if (d.status === 'waiting' && age(d, now) > 25_000 && Math.random() < 0.3) list = update(list, d.id, { status: 'doing' }, now);
    if (d.status === 'error' && age(d, now) > 30_000 && Math.random() < 0.35) {
      list = update(list, d.id, { ...startPatch(now), retryCount: d.retryCount + 1 }, now);
    }
  }

  // Dependências concluídas liberam a próxima etapa; fila parada começa sozinha.
  const done = new Set(list.filter((d) => d.status === 'done').map((d) => d.id));
  const busy = new Set(list.filter((d) => d.status === 'doing').map((d) => d.agentId));
  for (const d of list) {
    if (d.status !== 'todo') continue;
    if (d.dependsOn.length ? d.dependsOn.every((id) => done.has(id)) : !busy.has(d.agentId) && Math.random() < 0.4) {
      list = update(list, d.id, startPatch(now), now);
      busy.add(d.agentId);
    }
  }

  // Pai fecha quando todas as filhas terminam.
  for (const p of list) {
    if (p.agentId !== SUPERVISOR || p.status !== 'doing') continue;
    const kids = list.filter((d) => d.parentId === p.id);
    if (kids.length && kids.every((k) => k.status === 'done')) list = update(list, p.id, { status: 'done', finishedAt: iso(now) }, now);
  }

  // Mantém a lista enxuta: descarta as concluídas mais antigas.
  if (list.length > MAX_DEMANDS) {
    const drop = new Set(
      list
        .filter((d) => d.status === 'done')
        .sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt))
        .slice(0, list.length - MAX_DEMANDS)
        .map((d) => d.id),
    );
    list = list.filter((d) => !drop.has(d.id));
  }
  return list;
}

// ─── Status fictício (telão da sala de servidores) ───────────────────────────

/** FICTÍCIO, só da pré-visualização: no app o telão mostra status_components/status_incidents reais. */
const SAMPLE_STATUS: SystemStatus = {
  updatedAt: new Date().toISOString(),
  components: [
    { id: 'preview-api', name: 'API', status: 'operational', uptime30d: 99.98 },
    { id: 'preview-db', name: 'Banco de dados', status: 'operational', uptime30d: 99.95 },
    { id: 'preview-bots', name: 'Bots', status: 'operational', uptime30d: 99.9 },
    { id: 'preview-painel', name: 'Painel', status: 'operational', uptime30d: 100 },
    { id: 'preview-integracoes', name: 'Integrações', status: 'degraded', uptime30d: 98.7 },
  ],
  openIncidents: 1,
};

// ─── App ─────────────────────────────────────────────────────────────────────

function PreviewApp() {
  const [demands, setDemands] = useState<Demand[]>(() => initialDemands(Date.now()));
  const tickRef = useRef(0);

  useEffect(() => {
    const id = window.setInterval(() => {
      tickRef.current += 1;
      const tick = tickRef.current;
      setDemands((prev) => evolve(prev, Date.now(), tick));
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, []);

  const byAgent = useMemo(() => aggregateByAgent(demands), [demands]);

  return (
    <div className="fixed inset-0 flex flex-col p-3">
      <OfficeView
        agents={AGENTS}
        sectors={SECTORS}
        demands={demands}
        byAgent={byAgent}
        demandsConfigured
        ceoName="Charles Andrade"
        // Sem login: o layout do modo decoração fica no localStorage deste navegador.
        userId={null}
        systemStatus={SAMPLE_STATUS}
        onOpenChat={(a) => console.info('[preview] abrir chat com', a.name)}
        onConfig={(a) => console.info('[preview] configurar', a.name)}
        chatDisabledReason="Pré-visualização sem login: a conversa rápida funciona dentro da plataforma."
      />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MemoryRouter>
      <PreviewApp />
    </MemoryRouter>
  </StrictMode>,
);
