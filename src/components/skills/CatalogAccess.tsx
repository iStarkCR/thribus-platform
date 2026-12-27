import { Choice, WhoCanUse } from '@/components/shared/WhoCanUse';
import { ENGINE_NAME, idleLabel, isControllable, isEditable, lockedReason, type AccessAgent, type CatalogSkill, type SkillEngine, type SkillOrigin } from '@/lib/skillCatalog';
import type { SkillPatch } from '@/services/cortexSkills';
import type { Sector } from '@/types';

const FIELD = 'w-full mt-1 px-2.5 py-1.5 rounded-lg bg-surface-1 border border-default text-[13px] text-creme focus:outline-none focus:border-brand';
const LABEL = 'text-[12px] font-semibold text-creme-mute';

/** Coluna da direita: uso, motores, setor, de quem é e quais colaboradores podem usar. */
export function CatalogAccess({ skill, agents, sectors, patch, onOrigin }: {
  skill: CatalogSkill;
  agents: AccessAgent[];
  sectors: Sector[];
  patch: (p: SkillPatch) => Promise<void>;
  onOrigin: (o: SkillOrigin) => void;
}) {
  return (
    <div className="bg-surface-2 border border-default rounded-[10px] flex flex-col overflow-hidden">
      <div className="p-4 border-b border-default space-y-3">
        <div>
          <div className="text-[14px] font-bold text-creme">{idleLabel(skill)}</div>
          <div className="text-[12px] text-creme-faint">
            {skill.lastUsedAt ? `${skill.usageCount} ${skill.usageCount === 1 ? 'uso' : 'usos'} · último em ${new Date(skill.lastUsedAt).toLocaleDateString('pt-BR')}` : 'Nenhuma chamada registrada'}
          </div>
        </div>
        <Engines skill={skill} patch={patch} />
        <label className="block">
          <span className={LABEL}>Setor</span>
          <select className={FIELD} value={skill.sectorId ?? ''} onChange={(e) => patch({ sectorId: e.target.value || null })}>
            <option value="">Sem setor</option>
            {sectors.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label className="block">
          <span className={LABEL}>De quem é</span>
          <select className={FIELD} value={skill.origin} disabled={skill.origin === 'chatgpt'} onChange={(e) => onOrigin(e.target.value as SkillOrigin)}>
            <option value="bukowiski">Bukowiski (feita pela Thribus)</option>
            <option value="claude">Claude (nativa, plugin ou instalada)</option>
            {skill.origin === 'chatgpt' && <option value="chatgpt">ChatGPT (nativa ou plugin)</option>}
          </select>
        </label>
      </div>

      <WhoCanUse item={skill} agents={agents} sectors={sectors} patch={patch}
        locked={isControllable(skill) ? undefined : lockedReason(skill)} count={skill.source === 'gpt-app' ? 'fora do painel' : undefined} />
      <p className="px-4 py-3 border-t border-default text-[12px] text-creme-faint">Pessoas: só super-admin vê e edita este catálogo.</p>
    </div>
  );
}

/** Claude, GPT ou os dois. Só as do Mac dão escolha; as outras são de um motor só. */
function Engines({ skill, patch }: { skill: CatalogSkill; patch: (p: SkillPatch) => Promise<void> }) {
  const on = (e: SkillEngine) => skill.engines.includes(e);
  const choose = (engines: SkillEngine[]) => patch({ engines });
  const needs = skill.gptNeeds.join(', ').replace(/, ([^,]*)$/, ' e $1');
  if (!isEditable(skill)) {
    return (
      <div>
        <span className={LABEL}>Onde roda</span>
        <p className="text-[12px] text-creme-faint mt-0.5">
          Só no {ENGINE_NAME[skill.engines[0]]}.{skill.source !== 'bundled' && ' "Copiar pra editar" cria uma que roda nos dois.'}
        </p>
      </div>
    );
  }
  return (
    <div>
      <span className={LABEL}>Onde roda</span>
      <div className="flex gap-1.5 mt-1">
        <Choice on={on('claude') && on('gpt')} onClick={() => choose(['claude', 'gpt'])}>Nos dois</Choice>
        <Choice on={on('claude') && !on('gpt')} onClick={() => choose(['claude'])}>Só Claude</Choice>
        <Choice on={!on('claude') && on('gpt')} onClick={() => choose(['gpt'])}>Só GPT</Choice>
      </div>
      {needs && (
        <p className={`text-[12px] mt-1.5 ${on('gpt') ? 'text-semantic-amber' : 'text-creme-faint'}`}>
          O texto pede {needs}, que o GPT da plataforma não alcança. Nele, essa parte vira um pedido pro Claude.
        </p>
      )}
    </div>
  );
}
