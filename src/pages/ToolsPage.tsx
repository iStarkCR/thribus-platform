import { useMemo, useState } from 'react';
import { clsx } from 'clsx';
import { ChevronRight, Lock, Plus, Search, Wrench } from 'lucide-react';
import { AppsCatalog } from '@/components/tools/AppsCatalog';
import { ToolLogo } from '@/components/tools/ToolLogo';
import { ToolModal } from '@/components/tools/ToolModal';
import { ToolPanel } from '@/components/tools/ToolPanel';
import { useAppStore } from '@/hooks/useAppStore';
import { useAccess } from '@/hooks/useRole';
import { useToolCatalog } from '@/hooks/useToolCatalog';
import { idleLabel } from '@/lib/skillCatalog';
import { agentNames, filterTools, groupByCategory, isTracked, KIND_LABEL, ORIGIN_LABEL, totalUse, usersOf, type CatalogTool, type ToolFilter, type ToolUser } from '@/lib/toolCatalog';
import type { Tool } from '@/types';

const SELECT = 'max-w-[220px] pl-3 pr-8 py-1.5 rounded-md bg-surface-2 border border-default text-[12.5px] font-medium text-creme cursor-pointer focus:outline-none focus:border-brand';
const ORIGINS: ToolFilter['origin'][] = ['all', 'bukowiski', 'claude', 'chatgpt', 'cliente'];
const EMPTY: ToolFilter = { origin: 'all', search: '', category: '', agentId: '', status: 'all' };

/** Todas as ferramentas numa lista só: as do time interno (super-admin) e as APIs dos agentes. */
export function ToolsPage() {
  const { isAdmin, loading } = useAccess();
  const admin = isAdmin && !loading;
  const { tools, agents, team, usage, usageReady, error, patch } = useToolCatalog(admin);
  const toggleTool = useAppStore((s) => s.toggleTool);
  const askConfirm = useAppStore((s) => s.askConfirm);

  const [filter, setFilter] = useState<ToolFilter>(EMPTY);
  const [grouped, setGrouped] = useState(true);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [tab, setTab] = useState<'tools' | 'apps'>('tools');
  const [editing, setEditing] = useState<Tool | null>(null);
  const set = (p: Partial<ToolFilter>) => setFilter((f) => ({ ...f, ...p }));

  const names = useMemo(() => agentNames(agents), [agents]);
  const nameOf = (id: string) => names.get(id) ?? 'Colaborador removido';
  const people = useMemo(() => [...names].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR')), [names]);
  const users = useMemo(() => new Map(tools.map((t) => [t.id, usersOf(t, usage, agents)])), [tools, usage, agents]);
  const categories = useMemo(() => groupByCategory(tools).map(([c]) => c), [tools]);
  const shown = useMemo(() => filterTools(tools, filter, team.agents, agents)
    .sort((a, b) => totalUse(users.get(b.id)!).uses - totalUse(users.get(a.id)!).uses), [tools, filter, team.agents, agents, users]);
  const groups: Array<[string, CatalogTool[]]> = grouped ? groupByCategory(shown) : [['', shown]];
  const selected = tools.find((t) => t.id === selectedId) ?? null;

  async function toggle(t: CatalogTool) {
    if (t.http) return toggleTool(t.id);
    if (t.enabled && t.essential && !(await askConfirm({
      title: `Desligar ${t.name}`, message: 'Os colaboradores param de conseguir fazer o básico enquanto ela estiver desligada.', confirmLabel: 'Desligar',
    }))) return;
    patch(t.id, { enabled: !t.enabled });
  }
  const flip = (c: string) => setClosed((prev) => { const next = new Set(prev); if (!next.delete(c)) next.add(c); return next; });

  return (
    <>
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2 text-[15px] font-bold text-creme">
          <Wrench size={16} className="text-creme-mute" /> Ferramentas
          <span className="ml-2 chip chip-muted">{tools.length}</span>
        </div>
        <button className="btn btn-accent" onClick={() => setShowNew(true)}><Plus size={13} /> Nova Ferramenta</button>
      </div>

      {admin && (
        <div role="tablist" className="flex gap-4 mb-3 border-b border-default">
          {([['tools', 'Ferramentas'], ['apps', 'Conectar apps']] as const).map(([id, label]) => (
            <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
              className={clsx('pb-2 -mb-px text-[13px] font-semibold border-b-2', tab === id ? 'border-brand text-creme' : 'border-transparent text-creme-mute hover:text-creme')}>{label}</button>
          ))}
        </div>
      )}

      {admin && tab === 'apps' ? <AppsCatalog /> : (<>
      {admin && (
        <div className="flex items-center gap-1.5 mb-3 flex-wrap">
          {ORIGINS.map((o) => (
            <button key={o} onClick={() => set({ origin: o })} aria-pressed={filter.origin === o}
              className={clsx('px-2.5 py-1 rounded-full text-[12px] font-semibold border transition-colors', filter.origin === o ? 'bg-brand/15 border-brand/40 text-brand-bright' : 'border-default text-creme-mute hover:text-creme hover:border-hover')}>
              {o === 'all' ? 'Todas' : ORIGIN_LABEL[o]} <span className="font-mono text-[11px] opacity-70">{o === 'all' ? tools.length : tools.filter((t) => t.origin === o).length}</span>
            </button>
          ))}
        </div>
      )}

      <div className="flex items-center gap-2 mb-4 flex-wrap">
        <div className="relative w-full sm:w-[280px]">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-creme-faint" />
          <input type="text" value={filter.search} onChange={(e) => set({ search: e.target.value })} placeholder="Buscar ferramenta..." className="input pl-9" />
        </div>
        <select aria-label="Categoria" value={filter.category} onChange={(e) => set({ category: e.target.value })} className={SELECT}>
          <option value="">Todas categorias</option>
          {categories.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <select aria-label="Quem pode usar" value={filter.agentId} onChange={(e) => set({ agentId: e.target.value })} className={SELECT}>
          <option value="">Colaboradores</option>
          {people.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <select aria-label="Situação" value={filter.status} onChange={(e) => set({ status: e.target.value as ToolFilter['status'] })} className={SELECT}>
          <option value="all">Situação</option>
          <option value="on">Só ligadas</option>
          <option value="off">Só desligadas</option>
        </select>
        <label className="flex items-center gap-2 text-[12.5px] font-medium text-creme-mute cursor-pointer lg:ml-auto">
          <input type="checkbox" checked={grouped} onChange={(e) => setGrouped(e.target.checked)} /> Dividir por categoria
        </label>
      </div>

      {error && <p role="alert" className="mb-3 text-[12.5px] text-semantic-red">{error}</p>}

      <div className={clsx('grid gap-3 lg:h-[calc(100vh/1.1-275px)] lg:min-h-[460px]', selected && 'lg:grid-cols-[minmax(0,1fr)_300px]')}>
        <div className="lg:overflow-y-auto lg:min-h-0 space-y-4 pr-1">
          {!shown.length && (
            <div className="bg-surface-2 border border-default rounded-[10px] px-8 py-12 text-center text-[13.5px] text-creme-mute">
              {tools.length ? 'Nenhuma ferramenta com esse filtro.' : 'Nenhuma ferramenta ainda.'}
            </div>
          )}
          {groups.map(([category, list]) => {
            const open = !closed.has(category);
            return (
              <section key={category || 'all'} aria-label={category || 'Todas'}>
                {category && (
                  <button onClick={() => flip(category)} aria-expanded={open} className="flex items-center gap-2 mb-2 text-[13.5px] font-bold text-creme">
                    <ChevronRight size={14} className={clsx('text-creme-faint transition-transform', open && 'rotate-90')} />
                    {category} <span className="chip chip-muted text-[11.5px]">{list.length}</span>
                  </button>
                )}
                {open && (
                  <div className={clsx('grid gap-2.5 grid-cols-1 sm:grid-cols-2', selected ? 'xl:grid-cols-3' : 'lg:grid-cols-3 xl:grid-cols-4')}>
                    {list.map((t) => (
                      <Card key={t.id} tool={t} users={users.get(t.id)!} usageReady={usageReady} nameOf={nameOf} selected={t.id === selectedId}
                        onOpen={() => setSelectedId(t.id === selectedId ? null : t.id)} onToggle={() => toggle(t)} />
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
        {selected && (
          <ToolPanel key={selected.id} tool={selected} users={users.get(selected.id)!} usageReady={usageReady} nameOf={nameOf} agents={agents} team={team}
            patch={(p) => patch(selected.id, p)} onEdit={() => setEditing(selected.http!)} onClose={() => setSelectedId(null)} />
        )}
      </div>
      </>)}

      {showNew && <ToolModal onClose={() => setShowNew(false)} />}
      {editing && <ToolModal tool={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function Card({ tool: t, users, usageReady, nameOf, selected, onOpen, onToggle }: {
  tool: CatalogTool; users: ToolUser[]; usageReady: boolean; nameOf: (id: string) => string; selected: boolean; onOpen: () => void; onToggle: () => void;
}) {
  const total = totalUse(users);
  const canToggle = t.controllable || Boolean(t.http);
  return (
    <div className={clsx('relative bg-surface-2 border rounded-[10px] transition-all', selected ? 'border-brand/50' : 'border-default hover:border-hover', !t.enabled && 'opacity-60')}>
      <button onClick={onOpen} aria-pressed={selected} className="w-full h-full text-left p-3.5 flex flex-col">
        <span className="flex items-center gap-2.5 pr-10 w-full">
          <ToolLogo tool={t} />
          <span className="min-w-0">
            <span className="flex items-center gap-1.5">
              <span className={clsx('text-[13px] font-bold text-creme truncate', t.http && 'font-mono text-xs')}>{t.name}</span>
              {t.accessRestricted && <Lock size={11} className="text-semantic-amber shrink-0" aria-label="Acesso restrito" />}
            </span>
            <span className="block text-[11px] text-creme-faint mt-0.5 truncate">{ORIGIN_LABEL[t.origin]} · {KIND_LABEL[t.kind]}{t.missingSince && ' · fora do Mac'}</span>
          </span>
        </span>
        <span className="text-[12.5px] text-creme-mute leading-relaxed mt-1.5 line-clamp-2">{t.description}</span>
        <span className="mt-auto pt-2.5 text-[12px] w-full">
          {!isTracked(t) ? <span className="text-creme-faint">Uso não registrado</span>
            : !usageReady ? <span className="text-creme-faint">&nbsp;</span>
            : !users.length ? <span className="text-creme-faint">Ninguém usou ainda</span> : (
              <>
                <span className="block text-creme truncate">{users.slice(0, 2).map((u) => nameOf(u.agentId)).join(', ')}{users.length > 2 && ` +${users.length - 2}`}</span>
                <span className="block text-[11px] text-creme-faint">{total.uses.toLocaleString('pt-BR')} {total.uses === 1 ? 'uso' : 'usos'} · {idleLabel(total).toLowerCase()}</span>
              </>
            )}
        </span>
      </button>
      {canToggle && (
        <button role="switch" aria-checked={t.enabled} aria-label={`${t.enabled ? 'Desligar' : 'Ligar'} ${t.name}`} onClick={onToggle}
          className={clsx('absolute top-3.5 right-3.5 w-[30px] h-[18px] rounded-full transition-all', t.enabled ? 'bg-brand/30 border border-brand' : 'bg-surface-0 border border-default')}>
          <span className={clsx('absolute top-[3px] w-[10px] h-[10px] rounded-full transition-all', t.enabled ? 'left-[calc(100%-13px)] bg-brand-bright' : 'left-[3px] bg-creme-faint')} />
        </button>
      )}
    </div>
  );
}
