import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Plus, X, Loader2, Check, Sparkles, CalendarClock, Zap, ChevronDown, ChevronRight, ShieldCheck, Link2, MessageSquare,
} from 'lucide-react';
import { createDemand, type Demand } from '@/services/demands';
import { listWorkFolders, listRecentSessions, type WorkFolder, type ChatSession } from '@/services/chatSessions';
import { EFFORT_LEVELS, GPT_BRAINS, SOLO_EFFORT_LEVELS, getBrainLimits, isGptModel } from '@/services/cortexBrain';
import { hasLimits } from '@/components/cortex/PlanLimits';
import { useAccess } from '@/hooks/useRole';
import { PRIORITIES, brIso, brParts, nextSlot, formatStart, formatUntil } from './demandUtils';

const BUKOWISKI_ID = 'bukowiski-thribus';

const MODELS: { value: string; label: string }[] = [
  { value: '', label: 'Padrão (Cortex Brain)' },
  { value: 'opus', label: 'Opus — mais capaz' },
  { value: 'sonnet', label: 'Sonnet — equilíbrio' },
  { value: 'haiku', label: 'Haiku — rápido e barato' },
  { value: 'fable', label: 'Fable — máximo' },
];
const GPT_HINT: Record<string, string> = { 'gpt-6.3-astra': 'mais forte', 'gpt-6.1-terra': 'equilíbrio', 'gpt-6-luna': 'rápido' };
const MAX_TIMES: { value: number | ''; label: string }[] = [
  { value: '', label: 'Padrão (2h)' },
  { value: 15, label: '15 min' },
  { value: 30, label: '30 min' },
  { value: 60, label: '1 h' },
  { value: 120, label: '2 h' },
  { value: 240, label: '4 h' },
  { value: 480, label: '8 h' },
];
const GATE_NOTE =
  '⚠️ GATE: requer OK explícito do Charles antes de QUALQUER ação de produção/deploy/SQL/gasto/DNS/exclusão. Pare e peça confirmação.';

type StartMode = 'now' | 'schedule';

export function AddDemandModal({
  userId, agents, projects = [], demands = [], onClose, onCreated,
}: {
  userId: string;
  agents: { id: string; name: string }[];
  projects?: string[];
  demands?: Demand[];
  onClose: () => void;
  onCreated: (d: Demand) => void;
}) {
  const slot = useMemo(() => nextSlot(), []);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [acceptance, setAcceptance] = useState('');
  const [project, setProject] = useState('');
  const [agentId, setAgentId] = useState(BUKOWISKI_ID);
  const [orchestrate, setOrchestrate] = useState(false);
  const [priority, setPriority] = useState(0);
  // Início: por padrão AGENDADO no próximo horário redondo — "sem hora = roda já"
  // era o que fazia demanda disparar na hora sem o Charles querer.
  const [startMode, setStartMode] = useState<StartMode>('schedule');
  const [startDate, setStartDate] = useState(slot.date);
  const [startTime, setStartTime] = useState(slot.time);
  const [dueDate, setDueDate] = useState('');
  const [dueTime, setDueTime] = useState('');
  const [tagsRaw, setTagsRaw] = useState('');
  // avançado
  const [advanced, setAdvanced] = useState(false);
  const [model, setModel] = useState('');
  const [effort, setEffort] = useState('');
  const [maxMinutes, setMaxMinutes] = useState<number | ''>('');
  const [workingDir, setWorkingDir] = useState('');
  const [callbackSessionId, setCallbackSessionId] = useState('');
  const [gate, setGate] = useState(false);
  const [deps, setDeps] = useState<string[]>([]);
  const [folders, setFolders] = useState<WorkFolder[]>([]);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [gptOn, setGptOn] = useState(false);
  const { isAdmin, loading: accessLoading } = useAccess();
  const showGpt = gptOn && isAdmin && !accessLoading; // conta ChatGPT é pessoal: mesma regra do badge no chat

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Opções do avançado só carregam quando abre (não pesa o modal simples).
  useEffect(() => {
    if (!advanced) return;
    listWorkFolders().then(setFolders).catch(() => {});
    listRecentSessions(userId).then(setSessions).catch(() => {});
    getBrainLimits().then((l) => setGptOn(hasLimits(l.gpt))).catch(() => {});
  }, [advanced, userId]);

  const collaborators = useMemo(
    () => [...agents].sort((a, b) => (a.id === BUKOWISKI_ID ? -1 : b.id === BUKOWISKI_ID ? 1 : a.name.localeCompare(b.name))),
    [agents],
  );
  const openDemands = useMemo(() => demands.filter((d) => d.status !== 'done').slice(0, 40), [demands]);
  const agentLabel = (id: string) => agents.find((a) => a.id === id)?.name ?? id;

  const startIso = startMode === 'now' ? null : startDate && startTime ? brIso(startDate, startTime) : null;
  const startSummary = startMode === 'now'
    ? 'Entra na fila assim que você salvar.'
    : startIso
      ? `Começa ${formatStart(startIso)} (${formatUntil(startIso)}).`
      : 'Escolha data e hora de início.';

  function quick(kind: 'now' | '1h' | 'today18' | 'tomorrow8' | 'monday8') {
    if (kind === 'now') { setStartMode('now'); return; }
    setStartMode('schedule');
    const now = new Date();
    if (kind === '1h') {
      const p = brParts(new Date(now.getTime() + 3_600_000));
      setStartDate(p.date); setStartTime(p.time);
    } else if (kind === 'today18') {
      setStartDate(brParts(now).date); setStartTime('18:00');
    } else if (kind === 'tomorrow8') {
      setStartDate(brParts(new Date(now.getTime() + 86_400_000)).date); setStartTime('08:00');
    } else {
      // dia da semana da data de HOJE no Brasil (meio-dia BR = mesmo dia em UTC)
      const dow = new Date(`${brParts(now).date}T12:00:00-03:00`).getUTCDay();
      const add = ((1 - dow + 7) % 7) || 7; // próxima segunda (hoje segunda → semana que vem)
      setStartDate(brParts(new Date(now.getTime() + add * 86_400_000)).date); setStartTime('08:00');
    }
  }

  async function submit() {
    if (!title.trim()) { setError('Dê um título à demanda'); return; }
    if (startMode === 'schedule') {
      if (!startIso) { setError('Escolha data e hora de início (ou "Agora")'); return; }
      if (new Date(startIso).getTime() < Date.now() - 60_000) { setError('O horário de início já passou — escolha um futuro ou use "Agora"'); return; }
    }
    const dueIso = dueDate ? brIso(dueDate, dueTime || '23:59') : null;
    if (dueDate && !dueIso) { setError('Data do prazo de entrega inválida'); return; }
    if (dueIso && startIso && new Date(dueIso) < new Date(startIso)) { setError('O prazo de entrega está antes do início'); return; }
    setSaving(true); setError(null);
    try {
      const tags = tagsRaw.split(',').map((t) => t.trim()).filter(Boolean);
      if (gate && !tags.includes('gate')) tags.push('gate');
      let desc = description.trim();
      if (acceptance.trim()) desc = `${desc ? `${desc}\n\n` : ''}Critério de pronto:\n${acceptance.trim()}`;
      if (gate) desc = desc ? `${GATE_NOTE}\n\n${desc}` : GATE_NOTE;
      const d = await createDemand(userId, {
        title: title.trim(),
        description: desc || undefined,
        project: project.trim() || undefined,
        agentId: orchestrate ? BUKOWISKI_ID : agentId,
        orchestrate,
        priority,
        scheduledAt: startMode === 'now' ? new Date().toISOString() : startIso,
        dueDate: dueIso,
        tags,
        dependsOn: deps,
        model: model || null,
        effort: effort || null,
        maxMinutes: maxMinutes === '' ? null : maxMinutes,
        workingDir: workingDir || null,
        callbackSessionId: callbackSessionId || null,
      });
      onCreated(d);
    } catch (e) { setError((e as Error).message); } finally { setSaving(false); }
  }

  // Portal pro body: /demands roda com [zoom:1.1]; sem portal o modal herda o zoom.
  return createPortal(
    <div className="fixed inset-0 bg-black/55 backdrop-blur-sm flex items-center justify-center z-[70] p-4" onClick={onClose}>
      <div className="bg-surface-1 border border-default rounded-2xl w-full max-w-xl max-h-[88vh] flex flex-col shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-default shrink-0">
          <div className="text-[15px] font-bold text-creme flex items-center gap-2"><Plus size={16} className="text-brand" /> Nova demanda</div>
          <button onClick={onClose} className="text-creme-faint hover:text-creme"><X size={17} /></button>
        </div>
        <div className="p-5 space-y-3.5 overflow-y-auto">
          {error && <div className="px-3 py-2 rounded-lg bg-semantic-red/10 text-semantic-red text-[12px]">{error}</div>}
          <Field label="Título">
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ex: Montar proposta PJ pra Padaria Pão Quente" autoFocus />
          </Field>
          <Field label="Descrição / contexto (o que o time precisa saber)">
            <textarea className="input min-h-[80px] resize-y" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Detalhe a tarefa, links, dados…" />
          </Field>

          {/* Início da execução */}
          <div className="rounded-xl border border-default bg-surface-2/40 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-creme-mute flex items-center gap-1.5"><CalendarClock size={13} className="text-brand-bright" /> Início da execução</div>
              <div className="flex rounded-lg border border-default overflow-hidden text-[12px] font-semibold">
                <button onClick={() => setStartMode('now')} className={`flex items-center gap-1 px-2.5 py-1 transition-colors ${startMode === 'now' ? 'bg-brand/15 text-brand-bright' : 'text-creme-faint hover:text-creme'}`}><Zap size={12} /> Agora</button>
                <button onClick={() => setStartMode('schedule')} className={`flex items-center gap-1 px-2.5 py-1 transition-colors ${startMode === 'schedule' ? 'bg-brand/15 text-brand-bright' : 'text-creme-faint hover:text-creme'}`}><CalendarClock size={12} /> Agendar</button>
              </div>
            </div>
            {startMode === 'schedule' && (
              <>
                <div className="flex gap-2">
                  <input type="date" max="9999-12-31" className="input flex-1" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                  <input type="time" className="input w-[110px]" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {([
                    ['1h', 'Daqui 1h'], ['today18', 'Hoje 18:00'], ['tomorrow8', 'Amanhã 08:00'], ['monday8', 'Segunda 08:00'],
                  ] as const).map(([k, l]) => (
                    <button key={k} onClick={() => quick(k)} className="px-2 py-1 rounded-md border border-default text-[11.5px] text-creme-mute hover:text-creme hover:bg-surface-hover transition-colors">{l}</button>
                  ))}
                </div>
              </>
            )}
            <div className={`text-[12px] ${startIso || startMode === 'now' ? 'text-creme-dim' : 'text-semantic-amber'}`}>{startSummary}</div>
          </div>

          {/* Orquestrador */}
          <button
            onClick={() => setOrchestrate((v) => !v)}
            className={`w-full flex items-start gap-2.5 px-3 py-2.5 rounded-xl border text-left transition-colors ${orchestrate ? 'border-gold/40 bg-gold/10' : 'border-default bg-surface-1 hover:bg-surface-hover'}`}
          >
            <Sparkles size={15} className={`mt-0.5 shrink-0 ${orchestrate ? 'text-gold-bright' : 'text-creme-faint'}`} />
            <div>
              <div className={`text-[12.5px] font-semibold ${orchestrate ? 'text-gold-bright' : 'text-creme-dim'}`}>Deixar o Bukowiski orquestrar</div>
              <div className="text-[11px] text-creme-faint">Ele avalia, executa o que dá e quebra/delega o resto pro time certo.</div>
            </div>
          </button>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Responsável">
              <select className="input disabled:opacity-50" value={agentId} disabled={orchestrate} onChange={(e) => setAgentId(e.target.value)}>
                {orchestrate
                  ? <option>Bukowiski decide</option>
                  : collaborators.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label="Projeto (opcional)">
              <input className="input" list="demand-projects" value={project} onChange={(e) => setProject(e.target.value)} placeholder="Ex: CORTEX" />
              <datalist id="demand-projects">{projects.map((p) => <option key={p} value={p} />)}</datalist>
            </Field>
          </div>

          <Field label="Prioridade">
            <div className="flex gap-1.5">
              {PRIORITIES.map((p) => (
                <button
                  key={p.key}
                  onClick={() => setPriority(p.value)}
                  className={`flex-1 px-2 py-1.5 rounded-lg text-[12px] font-semibold border transition-colors ${priority === p.value ? 'border-brand bg-brand/10 text-brand-bright' : 'border-default text-creme-mute hover:bg-surface-hover'}`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Prazo de entrega (opcional)">
              <div className="flex gap-1.5">
                <input type="date" max="9999-12-31" className="input flex-1" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
                <input
                  type="time"
                  className="input w-[96px] disabled:opacity-40"
                  value={dueTime}
                  disabled={!dueDate}
                  onChange={(e) => setDueTime(e.target.value)}
                  title="Hora do prazo (vazio = fim do dia). Não agenda nada — só sinaliza o prazo."
                />
              </div>
            </Field>
            <Field label="Tags (vírgula)">
              <input className="input" value={tagsRaw} onChange={(e) => setTagsRaw(e.target.value)} placeholder="cobrança, urgente" />
            </Field>
          </div>

          {/* Mais opções */}
          <button onClick={() => setAdvanced((v) => !v)} className="flex items-center gap-1.5 text-[12px] font-semibold text-creme-mute hover:text-creme">
            {advanced ? <ChevronDown size={14} /> : <ChevronRight size={14} />} Mais opções
            <span className="font-normal text-creme-faint">— critério de pronto, dependências, modelo, tempo, pasta, retorno no chat</span>
          </button>
          {advanced && (
            <div className="space-y-3.5 border-l-2 border-default pl-3.5">
              <Field label="Critério de pronto">
                <textarea className="input min-h-[56px] resize-y" value={acceptance} onChange={(e) => setAcceptance(e.target.value)} placeholder="O que precisa estar entregue pra considerar feito (ex: planilha no Drive + resumo de 5 linhas)" />
              </Field>

              <div className="grid grid-cols-3 gap-3">
                <Field label="Modelo">
                  <select className="input" value={model} onChange={(e) => { setModel(e.target.value); if (isGptModel(e.target.value) && effort === 'ultra') setEffort('max'); }}>
                    {MODELS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                    {showGpt && GPT_BRAINS.map((b) => <option key={b.model} value={b.model}>{b.name} — {GPT_HINT[b.model]}</option>)}
                  </select>
                </Field>
                <Field label="Esforço">
                  <select className="input" value={effort} onChange={(e) => setEffort(e.target.value)}>
                    <option value="">Padrão</option>
                    {(isGptModel(model) ? SOLO_EFFORT_LEVELS : EFFORT_LEVELS).map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
                  </select>
                </Field>
                <Field label="Tempo máximo">
                  <select className="input" value={maxMinutes} onChange={(e) => setMaxMinutes(e.target.value === '' ? '' : Number(e.target.value))}>
                    {MAX_TIMES.map((t) => <option key={String(t.value)} value={t.value}>{t.label}</option>)}
                  </select>
                </Field>
              </div>
              {isGptModel(model) && (
                <p className="text-[11.5px] leading-snug text-creme-mute">
                  O GPT trabalha só na pasta escolhida: sem banco, VPS ou skills. Uma tarefa por vez, contando o chat.
                </p>
              )}

              <div className="grid grid-cols-2 gap-3">
                <Field label="Pasta de trabalho">
                  <select className="input" value={workingDir} onChange={(e) => setWorkingDir(e.target.value)}>
                    <option value="">Padrão do colaborador</option>
                    {folders.map((f) => <option key={f.id} value={f.path}>{f.label}</option>)}
                  </select>
                </Field>
                <Field label={<span className="flex items-center gap-1"><MessageSquare size={11} /> Devolver resultado no chat</span>}>
                  <select className="input" value={callbackSessionId} onChange={(e) => setCallbackSessionId(e.target.value)}>
                    <option value="">Não (só no quadro)</option>
                    {sessions.map((s) => <option key={s.id} value={s.id}>{agentLabel(s.agentId)} · {s.title.slice(0, 40)}</option>)}
                  </select>
                </Field>
              </div>

              {openDemands.length > 0 && (
                <Field label={<span className="flex items-center gap-1"><Link2 size={11} /> Depende de (só roda depois dessas)</span>}>
                  <div className="max-h-32 overflow-y-auto rounded-lg border border-default p-1 space-y-0.5">
                    {openDemands.map((d) => {
                      const on = deps.includes(d.id);
                      return (
                        <button key={d.id} onClick={() => setDeps((prev) => (on ? prev.filter((x) => x !== d.id) : [...prev, d.id]))} className={`w-full text-left flex items-center gap-1.5 px-2 py-1 rounded text-[11.5px] ${on ? 'bg-brand/10 text-brand-bright' : 'text-creme-mute hover:bg-surface-hover'}`}>
                          {on ? <Check size={11} className="shrink-0" /> : <span className="w-[11px] shrink-0" />}
                          <span className="truncate">{d.title}</span>
                        </button>
                      );
                    })}
                  </div>
                </Field>
              )}

              <button
                onClick={() => setGate((v) => !v)}
                className={`w-full flex items-start gap-2.5 px-3 py-2.5 rounded-xl border text-left transition-colors ${gate ? 'border-semantic-amber/40 bg-semantic-amber/10' : 'border-default bg-surface-1 hover:bg-surface-hover'}`}
              >
                <ShieldCheck size={15} className={`mt-0.5 shrink-0 ${gate ? 'text-semantic-amber' : 'text-creme-faint'}`} />
                <div>
                  <div className={`text-[12.5px] font-semibold ${gate ? 'text-semantic-amber' : 'text-creme-dim'}`}>Exigir minha aprovação antes de ações sensíveis</div>
                  <div className="text-[11px] text-creme-faint">Produção, deploy, SQL, gasto, DNS ou exclusão: o colaborador para e pede seu OK.</div>
                </div>
              </button>
            </div>
          )}
        </div>
        <div className="px-5 py-3.5 border-t border-default flex items-center justify-between gap-2 shrink-0">
          <div className="text-[11.5px] text-creme-faint truncate">{startSummary}</div>
          <div className="flex gap-2 shrink-0">
            <button onClick={onClose} className="px-4 py-2 rounded-xl text-[13px] font-semibold text-creme-mute hover:bg-surface-hover transition-colors">Cancelar</button>
            <button onClick={submit} disabled={saving} className="flex items-center gap-2 px-4 py-2 rounded-xl text-[13px] font-semibold bg-brand text-white hover:bg-brand-bright disabled:opacity-40 transition-colors">
              {saving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} {startMode === 'now' ? 'Adicionar à fila' : 'Agendar demanda'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function Field({ label, children }: { label: React.ReactNode; children: React.ReactNode }) {
  return (
    <div>
      <label className="text-[11px] font-bold uppercase tracking-wider text-creme-mute mb-1 block">{label}</label>
      {children}
    </div>
  );
}
