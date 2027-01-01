/**
 * O que o colaborador está fazendo por trás da resposta: a lista de tarefas, os
 * subagentes (cada um com os passos dele) e os passos (tool calls) do principal.
 * `ThinkingActivity` = antes do texto chegar; `MessageSteps` = embaixo da resposta.
 */
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, ChevronDown, ChevronRight, ChevronLeft, Wrench, X, Copy, Check, Download, MessageCircleQuestion, ListChecks, UploadCloud, Timer, Circle, CircleDot, CircleStop, CircleX } from 'lucide-react';
import type { AgentInfo, RunEvent, TaskItem } from '@/services/runEvents';
import { buildRunTree, type AgentNode, type RunTree } from '@/lib/runTree';
import { formatElapsed, spanMs, useNow } from '@/lib/elapsed';
import { useRunEvents } from '@/hooks/useRunEvents';
import { formatTokens } from '@/components/demands/demandUtils';
import { AgentFace } from '@/components/shared/AgentFace';
import { CodeViewer } from '@/components/shared/CodeViewer';
import { Markdown } from '@/components/shared/Markdown';

// Identa JSON quando o input é JSON (tool params); senão devolve cru.
function prettyInput(raw: string, label: string | null): { text: string; lang: string } {
  const t = raw.trim();
  if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'))) {
    try { return { text: JSON.stringify(JSON.parse(t), null, 2), lang: 'json' }; } catch { /* não é JSON */ }
  }
  return { text: raw, lang: label === 'Bash' ? 'bash' : 'texto' };
}
const looksMarkdown = (s: string) => /(^|\n)#{1,4}\s|\n\s*\|.*\|\s*\n\s*\|?[-:| ]+\||\*\*[^*\n]+\*\*|```|(^|\n)[-*]\s/.test(s);

/** Ação disparada a partir do resultado de um passo (vai pro chat / demandas / hub). */
export type StepAction = 'explica' | 'edai' | 'resume' | 'demand' | 'hub';
export type OnStepAct = (action: StepAction, ev: RunEvent) => void;

// ─── Visualização do raciocínio (preferência do usuário) ────────────────────
// Como os passos/raciocínio do colaborador aparecem no chat:
//   normal    → só a resposta (nenhum passo, nem o "Executado N passos")
//   pensando  → passo atual no indicador + lista expansível sob demanda (default)
//   detalhado → lista de passos aberta automaticamente, ao vivo
// Persistida em localStorage; instâncias sincronizam via CustomEvent.
export type ReasoningView = 'normal' | 'pensando' | 'detalhado';
const RV_KEY = 'talk:reasoning-view';
const RV_EVENT = 'talk:reasoning-view-changed';

export function getReasoningView(): ReasoningView {
  try {
    const v = localStorage.getItem(RV_KEY);
    if (v === 'normal' || v === 'detalhado') return v;
  } catch { /* privado/SSR */ }
  return 'pensando';
}
export function setReasoningView(v: ReasoningView): void {
  try { localStorage.setItem(RV_KEY, v); } catch { /* quota/privado */ }
  window.dispatchEvent(new CustomEvent(RV_EVENT, { detail: v }));
}
export function useReasoningView(): ReasoningView {
  const [v, setV] = useState<ReasoningView>(getReasoningView);
  useEffect(() => {
    const on = (e: Event) => setV((e as CustomEvent).detail as ReasoningView);
    window.addEventListener(RV_EVENT, on);
    return () => window.removeEventListener(RV_EVENT, on);
  }, []);
  return v;
}

/** Cronômetro próprio: o segundo que passa redesenha só o número, não a lista inteira. */
function Clock({ since }: { since: string }) {
  return <>{formatElapsed(spanMs(since, null, useNow(true)))}</>;
}

/** Linha de um passo — clicável quando tem input/resultado pra abrir o processo. */
const StepRow = memo(function StepRow({ e, end, running, onOpen }: { e: RunEvent; end: string | null; running: boolean; onOpen: (id: string) => void }) {
  const openable = Boolean(e.input || e.result);
  const took = end ? formatElapsed(spanMs(e.createdAt, end)) : '';
  const timed = running || Boolean(took);
  const inner = (
    <>
      <Wrench size={11} className="mt-0.5 shrink-0 text-brand-bright/70" />
      <span className="font-semibold text-creme-mute shrink-0">{verbFor(e.label)}</span>
      {e.detail && <span className="text-creme-faint font-mono break-all">{e.detail}</span>}
      {timed && (
        <span className={`ml-auto shrink-0 self-center font-mono tabular-nums text-[10.5px] ${running ? 'text-brand-bright/80' : 'text-creme-faint/70'}`} title={running ? 'rodando' : 'tempo deste passo'}>
          {running ? <Clock since={e.createdAt} /> : took}
        </span>
      )}
      {openable && <ChevronRight size={11} className={`shrink-0 text-creme-faint/60 self-center ${timed ? '' : 'ml-auto'}`} />}
    </>
  );
  return openable ? (
    <button onClick={() => onOpen(e.id)} className="w-full min-h-10 md:min-h-0 flex items-center md:items-start gap-1.5 text-[11.5px] leading-snug text-left hover:bg-surface-hover rounded px-1 -mx-1 py-0.5">{inner}</button>
  ) : (
    <div className="flex items-start gap-1.5 text-[11.5px] leading-snug px-1 py-0.5">{inner}</div>
  );
});

/** Passos de um grupo (o principal ou um subagente); abrir um deles navega só dentro do grupo. */
function StepList({ steps, ends, running, onAct, className }: {
  steps: RunEvent[]; ends: (string | null)[]; running: boolean; onAct?: OnStepAct; className: string;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const index = openId ? steps.findIndex((e) => e.id === openId) : -1;
  return (
    <div className={`space-y-0.5 ${className}`}>
      {steps.map((e, i) => <StepRow key={e.id} e={e} end={ends[i]} running={running && !ends[i]} onOpen={setOpenId} />)}
      {index >= 0 && <StepDetailModal events={steps} ends={ends} index={index} onIndex={(i) => setOpenId(steps[i].id)} onAct={onAct} onClose={() => setOpenId(null)} />}
    </div>
  );
}

/** Modal com o processo completo de um passo: comando/input + resultado + ações. */
function StepDetailModal({ events, ends, index, onIndex, onClose, onAct }: {
  events: RunEvent[]; ends: (string | null)[]; index: number; onIndex: (i: number) => void; onClose: () => void; onAct?: OnStepAct;
}) {
  const event = events[index];
  const took = ends[index] ? formatElapsed(spanMs(event.createdAt, ends[index])) : '';
  const inp = event.input ? prettyInput(event.input, event.label) : null;
  const result = event.result ?? '';
  const [tab, setTab] = useState<'fmt' | 'raw'>(looksMarkdown(result) ? 'fmt' : 'raw');
  const [copied, setCopied] = useState(false);
  useEffect(() => { setTab(looksMarkdown(event.result ?? '') ? 'fmt' : 'raw'); setCopied(false); }, [index, event.result]);
  useEffect(() => {
    // Na captura: senão o mesmo Esc fecharia também o painel que está por baixo.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  const copyResult = () => { navigator.clipboard?.writeText(result).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }).catch(() => {}); };
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([result], { type: 'text/markdown' }));
    a.download = `${(event.label || 'resultado').toLowerCase()}-${event.id.slice(0, 6)}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const act = (a: StepAction) => { onAct?.(a, event); onClose(); };
  // Portal: dentro de painéis com backdrop-filter/transform/overflow (inspetor do
  // Escritório) o `fixed` vira relativo ao painel e o modal sai cortado. Em tela
  // cheia só o subtree do fullscreenElement aparece, então ele é o alvo — e o alvo
  // acompanha a troca (Esc sai da tela cheia com o modal aberto).
  const [host, setHost] = useState<Element>(() => document.fullscreenElement ?? document.body);
  useEffect(() => {
    const on = () => setHost(document.fullscreenElement ?? document.body);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  return createPortal(
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[85] p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={`Passo: ${verbFor(event.label)}`} className="bg-surface-1 border border-default rounded-2xl w-full max-w-2xl max-h-[85vh] flex flex-col shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-default shrink-0">
          <div className="text-[13.5px] font-semibold text-creme flex items-center gap-2 min-w-0">
            <Wrench size={14} className="text-brand-bright shrink-0" /> <span className="truncate">{verbFor(event.label)}</span> <span className="font-mono text-[11px] text-creme-faint shrink-0">{event.label}</span>
            {took && <span className="flex items-center gap-1 font-mono text-[11px] text-creme-faint shrink-0" title="tempo deste passo"><Timer size={11} /> {took}</span>}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {events.length > 1 && (
              <div className="flex items-center gap-0.5 mr-1 text-[11px] text-creme-faint">
                <button onClick={() => onIndex(Math.max(0, index - 1))} disabled={index === 0} aria-label="Passo anterior" className="w-10 h-10 md:w-6 md:h-6 flex items-center justify-center rounded-md hover:bg-surface-hover disabled:opacity-30 disabled:hover:bg-transparent"><ChevronLeft size={15} /></button>
                <span className="tabular-nums">{index + 1}/{events.length}</span>
                <button onClick={() => onIndex(Math.min(events.length - 1, index + 1))} disabled={index === events.length - 1} aria-label="Próximo passo" className="w-10 h-10 md:w-6 md:h-6 flex items-center justify-center rounded-md hover:bg-surface-hover disabled:opacity-30 disabled:hover:bg-transparent"><ChevronRight size={15} /></button>
              </div>
            )}
            <button onClick={onClose} aria-label="Fechar" className="w-10 h-10 md:w-6 md:h-6 flex items-center justify-center rounded-md text-creme-faint hover:text-creme"><X size={17} /></button>
          </div>
        </div>
        <div className="p-4 overflow-y-auto space-y-4">
          {inp && (
            <div>
              <div className="text-[10.5px] font-bold uppercase tracking-wider text-creme-faint mb-1.5">Comando / input</div>
              <CodeViewer content={inp.text} language={inp.lang} maxHeight="26vh" />
            </div>
          )}
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <div className="text-[10.5px] font-bold uppercase tracking-wider text-creme-faint">Resultado</div>
              {result && (
                <div className="flex items-center gap-1.5">
                  <div className="flex rounded-lg border border-default overflow-hidden text-[11px] font-semibold">
                    <button onClick={() => setTab('fmt')} className={`px-2.5 py-1 transition-colors ${tab === 'fmt' ? 'bg-brand/15 text-brand-bright' : 'text-creme-faint hover:text-creme'}`}>Formatado</button>
                    <button onClick={() => setTab('raw')} className={`px-2.5 py-1 transition-colors ${tab === 'raw' ? 'bg-brand/15 text-brand-bright' : 'text-creme-faint hover:text-creme'}`}>Bruto</button>
                  </div>
                  <button onClick={copyResult} className="flex items-center gap-1 px-2.5 py-1 rounded-lg border border-default text-[11px] text-creme-faint hover:text-creme transition-colors">{copied ? <Check size={12} /> : <Copy size={12} />} {copied ? 'copiado' : 'copiar'}</button>
                  <button onClick={download} title="Baixar .md" aria-label="Baixar .md" className="flex items-center justify-center w-7 h-7 rounded-lg border border-default text-creme-faint hover:text-creme transition-colors"><Download size={12} /></button>
                </div>
              )}
            </div>
            {result
              ? tab === 'fmt'
                ? <div className="rounded-lg border border-default bg-surface-2/40 px-4 py-3 max-h-[50vh] overflow-y-auto text-[14px] leading-relaxed"><Markdown text={result} /></div>
                : <CodeViewer content={result} language="texto" maxHeight="50vh" />
              : <div className="text-creme-faint text-[12px]">(sem saída registrada)</div>}
          </div>
        </div>
        {onAct && result && (
          <div className="flex items-center gap-2 flex-wrap px-4 py-3 border-t border-default shrink-0">
            <span className="text-[10.5px] font-bold uppercase tracking-wider text-creme-faint mr-0.5">No chat:</span>
            <button onClick={() => act('explica')} className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-surface-3 border border-default text-[12px] font-medium text-creme-dim hover:text-creme hover:border-brand/40 transition-colors"><MessageCircleQuestion size={13} className="text-brand-bright" /> Explica</button>
            <button onClick={() => act('edai')} className="px-2.5 py-1.5 rounded-lg bg-surface-3 border border-default text-[12px] font-medium text-creme-dim hover:text-creme hover:border-brand/40 transition-colors">E daí?</button>
            <button onClick={() => act('resume')} className="px-2.5 py-1.5 rounded-lg bg-surface-3 border border-default text-[12px] font-medium text-creme-dim hover:text-creme hover:border-brand/40 transition-colors">Resume</button>
            <div className="w-px h-5 bg-creme/12 mx-0.5" />
            <button onClick={() => act('demand')} className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-surface-3 border border-default text-[12px] font-medium text-creme-dim hover:text-creme hover:border-brand/40 transition-colors"><ListChecks size={13} className="text-brand-bright" /> Virar demanda</button>
            <button onClick={() => act('hub')} className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-gold/10 border border-gold/40 text-[12px] font-semibold text-gold-bright hover:bg-gold/20 transition-colors"><UploadCloud size={13} /> Publicar no Hub</button>
          </div>
        )}
      </div>
    </div>,
    host,
  );
}

const VERB: Record<string, string> = {
  Bash: 'rodando', Read: 'lendo', Write: 'escrevendo', Edit: 'editando',
  Glob: 'procurando', Grep: 'procurando', WebFetch: 'pesquisando', WebSearch: 'pesquisando',
  Task: 'delegando', Agent: 'delegando', Workflow: 'delegando', SendMessage: 'falando com o subagente',
  Skill: 'usando a skill', SlashCommand: 'usando a skill', ToolSearch: 'buscando a ferramenta',
  TodoWrite: 'planejando', TaskCreate: 'planejando', TaskUpdate: 'planejando', TaskList: 'planejando', TaskGet: 'planejando',
  Read_and_Write_Apple_Notes: 'nas notas',
  'Conexão': 'conexão com o GPT',
};
const verbFor = (label: string | null) => (label && VERB[label]) || `usando ${label || 'ferramenta'}`;
const stepText = (e: RunEvent) => `${verbFor(e.label)}${e.detail ? ` ${e.detail}` : ''}`;
const plural = (n: number, one: string, many: string) => `${n}\u00a0${n === 1 ? one : many}`;

/** `doing` é o passo do principal; `team` só existe com mais de um subagente rodando. */
function statusOf(tree: RunTree): { doing: string; team: string } {
  const team = tree.working > 1 ? `${tree.working} subagentes trabalhando` : '';
  const { latest } = tree;
  // Com vários rodando, o nome do último chamado diria que é só ele.
  const calling = team && tree.agents.some((a) => a.row === latest);
  // Queda já resolvida não é o que ele está fazendo agora.
  const reconnected = latest?.label === 'Conexão' && latest.finishedAt;
  return { doing: calling ? 'delegando' : latest && !reconnected ? stepText(latest) : 'pensando', team };
}

const TASK_STATE: Record<TaskItem['status'], string> = { completed: 'concluída', in_progress: 'em andamento', pending: 'pendente' };

/** Lista de tarefas da execução. Aberta enquanto falta coisa; pronta, vira uma linha. */
function TaskList({ items, live, detailed, className }: { items: TaskItem[]; live: boolean; detailed: boolean; className: string }) {
  const done = items.filter((t) => t.status === 'completed').length;
  const finished = done === items.length;
  const current = live ? items.find((t) => t.status === 'in_progress') : undefined;
  const [choice, setChoice] = useState<boolean | null>(null);
  const open = choice ?? (detailed || (live && !finished));
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    // Rola só a lista: scrollIntoView arrastaria a conversa junto.
    const ul = listRef.current;
    const li = ul?.querySelector<HTMLElement>('[aria-current]');
    if (ul && li) ul.scrollTop = li.offsetTop - ul.clientHeight / 2;
  }, [current?.id, open]);
  return (
    <div className={`max-w-xl rounded-lg border border-default bg-surface-1 px-2.5 text-[12.5px] ${className}`}>
      <button onClick={() => setChoice(!open)} aria-expanded={open} className="w-full min-h-10 md:min-h-8 flex items-center gap-2 text-left text-creme-mute hover:text-creme transition-colors">
        {finished ? <Check size={13} className="shrink-0 text-brand-bright" /> : <ListChecks size={13} className="shrink-0 text-brand-bright" />}
        <span className="shrink-0 font-semibold">Tarefas</span>
        <span className="shrink-0 tabular-nums text-creme-faint">{done} de {items.length}</span>
        <span aria-hidden className="shrink-0 w-14 h-1 rounded-full bg-surface-4 overflow-hidden">
          <span className="block h-full rounded-full bg-brand transition-[width] duration-300" style={{ width: `${(done / items.length) * 100}%` }} />
        </span>
        <span className="min-w-0 flex-1 truncate text-creme-dim">{!open && (current?.active || current?.text)}</span>
        {open ? <ChevronDown size={13} className="shrink-0" /> : <ChevronRight size={13} className="shrink-0" />}
      </button>
      {open && (
        <ul ref={listRef} className="relative pb-2 space-y-1 max-h-60 overflow-y-auto">
          {items.map((t) => {
            const now = t === current;
            const Icon = t.status === 'completed' ? Check : now ? CircleDot : Circle;
            return (
              <li key={t.id} aria-current={now ? 'step' : undefined} className={`flex items-start gap-2 leading-snug ${now ? 'font-semibold text-creme' : t.status === 'completed' ? 'text-creme-faint' : 'text-creme-mute'}`}>
                <Icon size={13} className={`mt-[2px] shrink-0 ${now || t.status === 'completed' ? 'text-brand-bright' : 'text-creme-faint/60'}`} />
                <span className="min-w-0 break-words"><span className="sr-only">{TASK_STATE[t.status]}: </span>{(now && t.active) || t.text}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

const AGENT_STATE: Record<AgentInfo['status'], { text: string; icon: JSX.Element }> = {
  running: { text: 'trabalhando', icon: <Loader2 size={13} className="mt-[2px] shrink-0 animate-spin text-brand-bright" /> },
  done: { text: 'concluído', icon: <Check size={13} className="mt-[2px] shrink-0 text-brand-bright" /> },
  error: { text: 'falhou', icon: <CircleX size={13} className="mt-[2px] shrink-0 text-semantic-red" /> },
  stopped: { text: 'interrompido', icon: <CircleStop size={13} className="mt-[2px] shrink-0 text-semantic-amber" /> },
};
const AGENT_TYPE: Record<string, string> = { 'general-purpose': 'uso geral', Explore: 'exploração', Plan: 'planejamento', workflow: 'vários agentes' };

/** Um subagente: o que ele está fazendo; aberto, os passos dele e o resumo final. */
function AgentCard({ node, detailed, onAct }: { node: AgentNode; detailed: boolean; onAct?: OnStepAct }) {
  const { row, info, steps, ends, agents, running } = node;
  const [choice, setChoice] = useState<boolean | null>(null);
  const [showCall, setShowCall] = useState(false);
  const open = choice ?? detailed;
  // Ficou "rodando" numa execução que já acabou: não chegou ao fim.
  const status = running || info.status !== 'running' ? info.status : 'stopped';
  const { text, icon } = AGENT_STATE[status];
  const took = formatElapsed(info.ms ?? (row.finishedAt ? spanMs(row.createdAt, row.finishedAt) : null));
  const count = info.tools ?? steps.length;
  const last = steps[steps.length - 1];
  const activity = running ? info.activity ?? (last ? stepText(last) : 'Começando') : '';
  const summary = !running && info.summary !== info.name ? info.summary : null;
  const meta = [
    text,
    info.type && (AGENT_TYPE[info.type] ?? info.type),
    count > 0 && plural(count, 'passo', 'passos'),
    info.tokens && `${formatTokens(info.tokens)} tokens`,
    agents.length > 0 && plural(agents.length, 'subagente', 'subagentes'),
  ].filter(Boolean).join(' · ');
  return (
    <div className="max-w-xl rounded-lg border border-default bg-surface-1">
      <button onClick={() => setChoice(!open)} aria-expanded={open} className="w-full flex items-start gap-2 px-2.5 py-2 rounded-lg text-left hover:bg-surface-hover transition-colors">
        {icon}
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-creme-dim">{info.name}</span>
            {(running || took) && <span className="shrink-0 font-mono tabular-nums text-[11px] text-creme-faint">{running ? <Clock since={row.createdAt} /> : took}</span>}
            {open ? <ChevronDown size={13} className="shrink-0 text-creme-faint" /> : <ChevronRight size={13} className="shrink-0 text-creme-faint" />}
          </span>
          <span className="block text-[11px] text-creme-faint">{meta}</span>
          {activity && <span className="block truncate text-[11px] font-mono text-creme-mute">{activity}</span>}
        </span>
      </button>
      {open && (
        <div className="border-t border-default px-2.5 py-2 space-y-2">
          <AgentCards agents={agents} detailed={detailed} onAct={onAct} />
          {steps.length > 0 && <StepList steps={steps} ends={ends} running={running} onAct={onAct} className="px-1 max-h-52 overflow-y-auto" />}
          {summary && (
            <div className="rounded-lg bg-surface-2/60 px-3 py-2 max-h-[40vh] overflow-y-auto text-[13px] leading-relaxed text-creme-dim">
              <Markdown text={summary} />
            </div>
          )}
          {row.input && (
            <button onClick={() => setShowCall(true)} className="min-h-10 md:min-h-0 text-[11px] text-creme-faint hover:text-creme-mute underline underline-offset-2">Ver o pedido</button>
          )}
        </div>
      )}
      {showCall && <StepDetailModal events={[{ ...row, result: info.summary ?? row.result }]} ends={[row.finishedAt]} index={0} onIndex={() => {}} onAct={onAct} onClose={() => setShowCall(false)} />}
    </div>
  );
}

function AgentCards({ agents, detailed, onAct }: { agents: AgentNode[]; detailed: boolean; onAct?: OnStepAct }) {
  return agents.length ? (
    <div className="space-y-1.5">
      {agents.map((a) => <AgentCard key={a.row.id} node={a} detailed={detailed} onAct={onAct} />)}
    </div>
  ) : null;
}

/** A lista de passos começa aberta no modo detalhado, e abre se a pessoa mudar pra ele. */
function useStepsOpen(detailed: boolean) {
  const [open, setOpen] = useState(detailed);
  useEffect(() => { if (detailed) setOpen(true); }, [detailed]);
  return [open, () => setOpen((o) => !o)] as const;
}

/**
 * "Executado N passos" — o processo por trás de uma mensagem/demanda, expansível.
 * Lê os run_events do ref (msg do usuário ou demanda).
 */
// `live`: enquanto a resposta ainda está sendo gerada, acompanha os run_events em
// tempo real — pra ver o que o colaborador consulta NO MEIO da resposta. Concluída,
// vira estática.
// `durationMs`: quanto o pedido levou no total (concluído). `startedAt`: início da
// execução, pro cronômetro ao vivo enquanto roda.
export function MessageSteps({ refId, className = 'mt-1.5', onAct, live = false, durationMs, startedAt }: {
  refId?: string | null; className?: string; onAct?: OnStepAct; live?: boolean;
  durationMs?: number | null; startedAt?: string | null;
}) {
  const view = useReasoningView();
  const quiet = view === 'normal';
  const detailed = view === 'detalhado';
  const [open, toggle] = useStepsOpen(detailed);
  const events = useRunEvents(quiet && !live ? null : refId, live);
  const tree = useMemo(() => buildRunTree(events, live), [events, live]);

  const tasks = tree.tasks && (live || !quiet) && <TaskList items={tree.tasks} live={live} detailed={detailed} className={quiet ? '' : 'mb-1.5'} />;
  if (quiet) return tasks ? <div className={className}>{tasks}</div> : null;

  const { steps, ends, agents } = tree;
  const took = live ? '' : formatElapsed(durationMs);
  if (!steps.length && !agents.length) {
    if (!tasks && !took) return null;
    return (
      <div className={className}>
        {tasks}
        {/* Sem passos (resposta direta): ainda mostra quanto levou. */}
        {took && (
          <div className="flex items-center gap-1 text-[11px] text-creme-faint" title="tempo de processamento do pedido">
            <Timer size={11} /> levou {took}
          </div>
        )}
      </div>
    );
  }

  const { doing, team } = statusOf(tree);
  const crew = live ? team : tree.total > 0 ? plural(tree.total, 'subagente', 'subagentes') : '';
  const ran = steps.length > 0 ? `${live ? 'Executando' : 'Executado'} ${plural(steps.length, 'passo', 'passos')}` : live ? 'Executando' : '';

  return (
    <div className={className}>
      {tasks}
      <button
        onClick={toggle}
        aria-expanded={open}
        disabled={live && !steps.length}
        className={`flex items-center gap-1.5 max-w-full min-h-10 md:min-h-0 text-[11.5px] transition-colors ${live ? 'text-brand-bright/90 enabled:hover:text-brand-bright' : 'text-creme-faint hover:text-creme-mute'}`}
      >
        {live ? <Loader2 size={12} className="animate-spin shrink-0" /> : open ? <ChevronDown size={12} className="shrink-0" /> : <ChevronRight size={12} className="shrink-0" />}
        {ran && <span className="shrink-0">{ran}</span>}
        {crew && <span className="min-w-0 truncate">{ran && '· '}{crew}</span>}
        {live && startedAt && <span className="shrink-0 font-mono tabular-nums" title="rodando há">· <Clock since={startedAt} /></span>}
        {took && <span className="shrink-0 font-mono tabular-nums" title="tempo total do pedido">· levou {took}</span>}
        {live && <span className="min-w-0 shrink-[99] text-creme-faint font-normal truncate max-w-[280px]">· {doing}</span>}
      </button>
      {(live || open) && agents.length > 0 && <div className="mt-1.5"><AgentCards agents={agents} detailed={detailed} onAct={onAct} /></div>}
      {open && steps.length > 0 && <StepList steps={steps} ends={ends} running={live} onAct={onAct} className="mt-1 ml-1 border-l border-default pl-3" />}
    </div>
  );
}

// `queuedAt`: quando a msg entrou (created_at) · `startedAt`: quando a ponte pegou.
// Sem startedAt = ainda na fila → mostra "na fila · Xs"; depois, "· 1min 12s" rodando.
export function ThinkingActivity({ agentId, agentName, refId, onAct, queuedAt, startedAt }: {
  agentId: string; agentName: string; refId?: string | null; onAct?: OnStepAct; queuedAt?: string | null; startedAt?: string | null;
}) {
  const view = useReasoningView();
  // No modo 'normal' os passos ficam invisíveis: só o "está pensando…" e a lista de tarefas.
  const quiet = view === 'normal';
  const detailed = view === 'detalhado';
  const [open, toggle] = useStepsOpen(detailed);
  const events = useRunEvents(refId, true);
  const tree = useMemo(() => buildRunTree(events, true), [events]);
  const { steps, ends, agents, tasks } = tree;
  const { doing, team } = quiet ? { doing: 'pensando', team: '' } : statusOf(tree);
  const inQueue = !startedAt && Boolean(queuedAt);
  const since = startedAt || queuedAt;

  return (
    <div className="flex gap-2.5">
      <div className="w-7 h-7 rounded-full bg-brand/15 text-brand-bright flex items-center justify-center text-[12px] font-bold shrink-0">
        <AgentFace id={agentId} name={agentName} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl rounded-tl-md bg-surface-2 border border-default text-creme-mute text-[15px] max-w-full">
          {!quiet && tree.latest
            ? <Loader2 size={15} className="animate-spin shrink-0" />
            : <span className="flex items-center gap-1 shrink-0"><span className="typing-dot" /><span className="typing-dot" style={{ animationDelay: '.16s' }} /><span className="typing-dot" style={{ animationDelay: '.32s' }} /></span>}
          <span className="truncate">
            {inQueue ? <>Na fila do {agentName}…</> : <>{agentName} está <span className="text-creme-dim">{doing}</span>…</>}
          </span>
          {since && (
            <span className="shrink-0 inline-flex items-center gap-1 font-mono tabular-nums text-[12px] text-creme-faint" title={inQueue ? 'esperando na fila' : 'tempo de execução'}>
              <Timer size={12} /> <Clock since={since} />
            </span>
          )}
          {!quiet && steps.length > 0 && (
            <button
              onClick={toggle}
              aria-expanded={open}
              className="shrink-0 -my-3 -mr-2 py-3 pr-2 rounded-md text-creme-faint hover:text-creme inline-flex items-center gap-0.5 text-[11px]"
              title="Ver o que está acontecendo"
            >
              {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              {open ? 'ocultar' : `ver passos (${steps.length})`}
            </button>
          )}
        </div>
        {tasks && <TaskList items={tasks} live detailed={detailed} className="mt-1.5" />}
        {/* Fora do balão: em tela estreita não cabe ao lado do passo atual. */}
        {team && <div className="mt-2 text-[12px] font-semibold text-creme-mute">{team}</div>}
        {!quiet && agents.length > 0 && <div className="mt-1.5"><AgentCards agents={agents} detailed={detailed} onAct={onAct} /></div>}
        {!quiet && open && steps.length > 0 && <StepList steps={steps} ends={ends} running onAct={onAct} className="mt-1.5 rounded-lg border border-default bg-surface-1 p-2 max-h-52 overflow-y-auto" />}
      </div>
    </div>
  );
}
