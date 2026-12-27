import { useEffect, useState } from 'react';
import { Pencil, X } from 'lucide-react';
import { ToolLogo } from '@/components/tools/ToolLogo';
import { WhoCanUse } from '@/components/shared/WhoCanUse';
import { idleLabel, type AccessAgent } from '@/lib/skillCatalog';
import { httpAgents, isTracked, KIND_LABEL, ORIGIN_LABEL, TOOL_CATEGORIES, toolLocked, totalUse, type CatalogTool, type ToolAgent, type ToolUser } from '@/lib/toolCatalog';
import type { ToolPatch } from '@/services/cortexTools';
import type { Sector } from '@/types';

const TOP = 6;

/** Coluna da direita: o que é, quem usa de verdade e quem pode usar. */
export function ToolPanel({ tool, users, usageReady, nameOf, agents, team, patch, onEdit, onClose }: {
  tool: CatalogTool;
  users: ToolUser[];
  usageReady: boolean;
  nameOf: (agentId: string) => string;
  /** Todos os agentes (os de cliente recebem as APIs). */
  agents: ToolAgent[];
  team: { agents: AccessAgent[]; sectors: Sector[] };
  patch: (p: ToolPatch) => Promise<void>;
  onEdit: () => void;
  onClose: () => void;
}) {
  const [category, setCategory] = useState(tool.category);
  const [all, setAll] = useState(false);
  useEffect(() => setCategory(tool.category), [tool.category]);
  const total = totalUse(users);
  const saveCategory = () => {
    const next = category.trim();
    if (!next) setCategory(tool.category);
    else if (next !== tool.category) patch({ category: next });
  };

  return (
    <aside aria-label={`Detalhes de ${tool.name}`} className="fixed inset-x-0 bottom-0 z-40 max-h-[80vh] lg:static lg:max-h-none lg:h-full bg-surface-2 border border-default rounded-[10px] flex flex-col overflow-y-auto">
      <div className="p-4 border-b border-default">
        <div className="flex items-start gap-2.5">
          <ToolLogo tool={tool} />
          <div className="min-w-0">
            <h3 className="text-[14px] font-bold text-creme break-words">{tool.name}</h3>
            <p className="text-[12px] text-creme-faint mt-0.5">{ORIGIN_LABEL[tool.origin]} · {KIND_LABEL[tool.kind]}</p>
          </div>
          <button onClick={onClose} aria-label="Fechar detalhes" className="ml-auto text-creme-faint hover:text-creme p-0.5"><X size={14} /></button>
        </div>
        <p className="text-[12.5px] text-creme-mute leading-relaxed mt-2">{tool.description}</p>
        {tool.missingSince && <p className="text-[12px] text-semantic-amber mt-2">Não está mais no Mac desde {new Date(tool.missingSince).toLocaleDateString('pt-BR')}.</p>}
        {tool.essential && <p className="text-[12px] text-creme-faint mt-2">Essencial: sem ela o colaborador para de fazer o básico.</p>}
        {tool.http ? (
          <>
            <p className="text-[12px] font-mono text-creme-faint break-all mt-2">{tool.http.method} {tool.http.endpoint}</p>
            <button className="btn btn-ghost mt-3" onClick={onEdit}><Pencil size={12} /> Editar</button>
          </>
        ) : (
          <label className="block mt-3">
            <span className="text-[12px] font-semibold text-creme-mute">Categoria</span>
            <input className="input mt-1" list="tool-panel-categories" value={category} onChange={(e) => setCategory(e.target.value)}
              onBlur={saveCategory} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
            <datalist id="tool-panel-categories">{TOOL_CATEGORIES.map((c) => <option key={c} value={c} />)}</datalist>
          </label>
        )}
      </div>

      <section className="p-4 border-b border-default">
        <h3 className="text-[13px] font-bold text-creme">Quem usa</h3>
        {!isTracked(tool) ? (
          <p className="text-[12px] text-creme-faint mt-1">Roda fora da plataforma, então o uso não fica registrado.</p>
        ) : !usageReady ? (
          <p className="text-[12px] text-creme-faint mt-1">Uso ainda não carregado.</p>
        ) : !users.length ? (
          <p className="text-[12px] text-creme-faint mt-1">Ninguém usou até agora.</p>
        ) : (
          <>
            <p className="text-[12px] text-creme-faint mt-0.5">{total.uses.toLocaleString('pt-BR')} {total.uses === 1 ? 'uso' : 'usos'} · {idleLabel(total).toLowerCase()}</p>
            <ul className="mt-2 space-y-1">
              {(all ? users : users.slice(0, TOP)).map((u) => (
                <li key={u.agentId} className="flex items-baseline gap-2 text-[13px] text-creme" title={`Último uso em ${new Date(u.lastUsedAt).toLocaleDateString('pt-BR')}`}>
                  <span className="truncate">{nameOf(u.agentId)}</span>
                  <span className="ml-auto font-mono text-[12px] text-creme-mute">{u.uses.toLocaleString('pt-BR')}</span>
                </li>
              ))}
            </ul>
            {users.length > TOP && <button onClick={() => setAll(!all)} className="text-[12px] text-brand-bright mt-2">{all ? 'Mostrar menos' : `Ver os ${users.length}`}</button>}
          </>
        )}
        {tool.kind === 'script' && isTracked(tool) && <p className="text-[12px] text-creme-faint mt-2">Conta quem rodou pela plataforma. Execução agendada no Mac não entra.</p>}
      </section>

      {tool.http ? <Receivers agents={httpAgents(tool.http, agents)} nameOf={nameOf} /> : (
        <WhoCanUse item={tool} agents={team.agents} sectors={team.sectors} patch={patch} locked={toolLocked(tool)}
          count={tool.kind === 'app' ? 'ninguém do time' : tool.kind === 'script' ? 'pelo Terminal' : undefined} />
      )}
    </aside>
  );
}

function Receivers({ agents, nameOf }: { agents: ToolAgent[]; nameOf: (id: string) => string }) {
  return (
    <section className="p-4">
      <h3 className="text-[13px] font-bold text-creme">Quem pode usar</h3>
      <p className="text-[12px] text-creme-faint mt-1">{agents.length ? 'Quem recebe é definido em Colaboradores.' : 'Nenhum agente tem esta ferramenta. Ligue em Colaboradores.'}</p>
      <ul className="mt-2 space-y-1">
        {agents.map((a) => <li key={a.id} className="text-[13px] text-creme">{nameOf(a.id)}</li>)}
      </ul>
    </section>
  );
}
