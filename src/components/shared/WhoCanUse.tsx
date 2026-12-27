import { agentsWithAccess, type AccessAgent, type AccessRule } from '@/lib/skillCatalog';
import { BUKOWISKI_ID } from '@/services/cortexSkills';
import type { Sector } from '@/types';

const flip = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

/** Quais colaboradores podem usar uma skill ou ferramenta, por pessoa ou por setor. */
export function WhoCanUse({ item, agents, sectors, locked, count, patch }: {
  item: AccessRule;
  agents: AccessAgent[];
  sectors: Sector[];
  /** Por que não dá pra mudar aqui; vazio = dá. */
  locked?: string;
  /** No lugar de "N de M"; também esconde a lista. */
  count?: string;
  patch: (p: Partial<AccessRule>) => Promise<void>;
}) {
  const allowed = new Set(agentsWithAccess(item, agents).map((a) => a.id));
  const groups = [
    ...sectors.map((s) => ({ id: s.id, name: s.name, members: agents.filter((a) => a.sectorId === s.id) })),
    { id: '', name: 'Sem setor', members: agents.filter((a) => !sectors.some((s) => s.id === a.sectorId)) },
  ].filter((g) => g.members.length);

  return (
    <>
      <div className="p-4 pb-2">
        <div className="flex items-baseline justify-between">
          <h3 className="text-[13px] font-bold text-creme">Quem pode usar</h3>
          <span className="text-[12px] text-creme-faint">{count ?? `${allowed.size} de ${agents.length}`}</span>
        </div>
        {locked ? <p className="text-[12px] text-creme-faint mt-1">{locked}</p> : (
          <div className="flex gap-1.5 mt-2">
            <Choice on={!item.accessRestricted} onClick={() => patch({ accessRestricted: false })}>Todos</Choice>
            <Choice on={item.accessRestricted} onClick={() => patch({ accessRestricted: true })}>Escolher</Choice>
            <Choice on={item.accessRestricted && allowed.size === 1 && allowed.has(BUKOWISKI_ID)}
              onClick={() => patch({ accessRestricted: true, accessAgentIds: [BUKOWISKI_ID], accessSectorIds: [] })}>Só Bukowiski</Choice>
          </div>
        )}
      </div>
      <div className="flex-1 overflow-y-auto px-4 pb-4 space-y-3">
        {!count && groups.map((g) => {
          const whole = item.accessSectorIds.includes(g.id);
          const fixed = Boolean(locked) || !item.accessRestricted;
          return (
            <fieldset key={g.id || 'none'} disabled={fixed} className="disabled:opacity-70">
              <label className="flex items-center gap-2 text-[12px] font-semibold text-creme-mute">
                {g.id && !fixed && <input type="checkbox" checked={whole} onChange={() => patch({ accessSectorIds: flip(item.accessSectorIds, g.id) })} />}
                {g.name}
              </label>
              {g.members.map((a) => (
                <label key={a.id} className="flex items-center gap-2 pl-4 py-0.5 text-[13px] text-creme">
                  <input type="checkbox" checked={allowed.has(a.id)} disabled={whole} onChange={() => patch({ accessAgentIds: flip(item.accessAgentIds, a.id) })} />
                  {a.name}
                </label>
              ))}
            </fieldset>
          );
        })}
      </div>
    </>
  );
}

export function Choice({ on, onClick, children }: { on: boolean; onClick: () => void; children: string }) {
  return (
    <button onClick={onClick} aria-pressed={on} className={`px-2 py-1 rounded-md text-[12px] font-semibold border transition-colors ${on ? 'bg-brand/15 border-brand/40 text-brand-bright' : 'border-default text-creme-mute hover:text-creme'}`}>{children}</button>
  );
}
