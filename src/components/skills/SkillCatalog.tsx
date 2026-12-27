import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, KeyRound, Loader2, Lock, Search, Sparkles } from 'lucide-react';
import type { SkillCatalogData } from '@/hooks/useSkillCatalog';
import { enginesLabel, filterSkills, idleDays, idleLabel, IDLE_DAYS, sourceLabel, type CatalogSkill, type SkillFilter, type SkillOrigin, type SkillSort, type SkillStatus } from '@/lib/skillCatalog';
import { CatalogAccess } from '@/components/skills/CatalogAccess';
import { CatalogDetail } from '@/components/skills/CatalogDetail';
import { NewSkillModal, type SkillDraft } from '@/components/skills/NewSkillModal';

const STATUS: Array<[SkillStatus, string]> = [
  ['all', 'Todas'], ['on', 'Ativas'], ['off', 'Desligadas'], ['idle', `${IDLE_DAYS}+ dias sem uso`], ['review', 'A revisar'], ['attention', 'Com alerta'],
];
const SELECT = 'max-w-[150px] pl-3 pr-8 py-1 rounded-md bg-surface-2 border border-default text-[12px] font-medium text-creme cursor-pointer focus:outline-none focus:border-brand';

/** Skills do Mac (Bukowiski, Claude ou ChatGPT): lista, conteúdo editável e quem pode usar. */
export function SkillCatalog({ origin, data, creating, onCloseCreate, onOrigin, setDirty, leave }: {
  origin: SkillOrigin;
  data: SkillCatalogData;
  creating: boolean;
  onCloseCreate: () => void;
  onOrigin: (o: SkillOrigin) => void;
  setDirty: (dirty: boolean) => void;
  /** Pergunta antes de largar uma edição aberta; false = ficar. */
  leave: () => Promise<boolean>;
}) {
  const { skills, agents, sectors, loading, error } = data;
  const [search, setSearch] = useState('');
  const [sectorId, setSectorId] = useState('');
  const [status, setStatus] = useState<SkillStatus>('all');
  const [engine, setEngine] = useState<SkillFilter['engine']>('');
  const [sort, setSort] = useState<SkillSort>('recent');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<SkillDraft | null>(null);

  const shown = useMemo(() => filterSkills(skills, { origin, search, sectorId, status, engine }, sort), [skills, origin, search, sectorId, status, engine, sort]);
  const selected = skills.find((s) => s.id === selectedId && s.origin === origin) ?? null;
  const sectorName = useMemo(() => new Map(sectors.map((s) => [s.id, s.name])), [sectors]);
  useEffect(() => { setSectorId(''); setStatus('all'); setEngine(''); }, [origin]);

  async function select(id: string) {
    if (id !== selectedId && await leave()) setSelectedId(id);
  }

  if (error && !skills.length) return <p className="p-6 text-[13px] text-semantic-red">Não deu pra carregar as skills: {error}</p>;

  return (
    <>
      <div className="flex items-center gap-2 mb-3 flex-wrap">
        {STATUS.map(([key, label]) => {
          const n = filterSkills(skills, { origin, search: '', sectorId, status: key, engine }, 'name').length;
          return (
            <button key={key} onClick={() => setStatus(key)} aria-pressed={status === key}
              className={`px-2.5 py-1 rounded-full text-[12px] font-semibold border transition-colors ${status === key ? 'bg-brand/15 border-brand/40 text-brand-bright' : 'border-default text-creme-mute hover:text-creme hover:border-hover'}`}>
              {label} <span className="font-mono text-[11px] opacity-70">{n}</span>
            </button>
          );
        })}
        <div className="ml-auto flex items-center gap-2">
          {origin !== 'chatgpt' && (
            <select aria-label="Onde roda" value={engine} onChange={(e) => setEngine(e.target.value as SkillFilter['engine'])} className={SELECT}>
              <option value="">Motores</option>
              <option value="both">Nos dois</option>
              <option value="claude">Roda no Claude</option>
              <option value="gpt">Roda no GPT</option>
            </select>
          )}
          <select aria-label="Setor" value={sectorId} onChange={(e) => setSectorId(e.target.value)} className={SELECT}>
            <option value="">Todos setores</option>
            {sectors.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            <option value="none">Sem setor</option>
          </select>
          <select aria-label="Ordem" value={sort} onChange={(e) => setSort(e.target.value as SkillSort)} className={SELECT}>
            <option value="recent">Recentes</option>
            <option value="idle">Mais paradas</option>
            <option value="name">A→Z</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-[320px_minmax(0,1fr)_280px] gap-3 h-[calc(100vh/1.1-190px)] min-h-[500px]">
        <div className="bg-surface-2 border border-default rounded-[10px] flex flex-col overflow-hidden">
          <div className="p-3 border-b border-default relative">
            <Search size={14} className="absolute left-5 top-1/2 -translate-y-1/2 text-creme-faint" />
            <input type="text" placeholder="Buscar skill..." value={search} onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-surface-1 border border-default text-[13px] text-creme placeholder-creme-faint focus:outline-none focus:border-brand" />
          </div>
          <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
            {loading ? (
              <p className="p-4 text-[12.5px] text-creme-faint flex items-center gap-2"><Loader2 size={13} className="animate-spin" /> Carregando…</p>
            ) : shown.length === 0 ? (
              <p className="p-4 text-center text-[12.5px] text-creme-faint">
                {skills.length ? 'Nenhuma skill com esse filtro.' : 'Nenhuma skill ainda. A ponte do Mac preenche esta lista quando estiver no ar.'}
              </p>
            ) : shown.map((s) => (
              <Row key={s.id} skill={s} selected={s.id === selectedId} sector={s.sectorId ? sectorName.get(s.sectorId) : undefined} onClick={() => select(s.id)} />
            ))}
          </div>
        </div>

        {selected ? (
          <>
            <CatalogDetail key={selected.id} skill={selected} data={data} onDirty={setDirty} onDeleted={() => setSelectedId(null)} onCopy={setDraft} />
            <CatalogAccess skill={selected} agents={agents} sectors={sectors} patch={(p) => data.patch(selected.id, p)}
              onOrigin={async (o) => { await data.patch(selected.id, { origin: o }); onOrigin(o); }} />
          </>
        ) : (
          <div className="col-span-2 bg-surface-2 border border-default rounded-[10px] flex items-center justify-center">
            <div className="text-center">
              <Sparkles size={28} className="text-creme-faint mx-auto mb-2 opacity-50" />
              <p className="text-[13px] text-creme-faint">Selecione uma skill pra ver, editar e definir quem usa</p>
            </div>
          </div>
        )}
      </div>

      {(creating || draft) && (
        <NewSkillModal draft={draft} sectors={sectors} taken={skills.map((s) => s.slug)}
          onClose={() => { setDraft(null); onCloseCreate(); }}
          onSaved={async (id) => { setDraft(null); onCloseCreate(); await data.refetch(); setDirty(false); onOrigin('bukowiski'); setSelectedId(id); }} />
      )}
    </>
  );
}

function Row({ skill: s, selected, sector, onClick }: { skill: CatalogSkill; selected: boolean; sector?: string; onClick: () => void }) {
  const idle = (idleDays(s) ?? Infinity) >= IDLE_DAYS;
  return (
    <button onClick={onClick} className={`w-full text-left p-2.5 rounded-lg border transition-all ${selected ? 'bg-brand/10 border-brand/30' : 'bg-surface-1 border-default hover:border-hover hover:bg-surface-hover'} ${s.enabled ? '' : 'opacity-60'}`}>
      <div className="flex items-center gap-1.5">
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${s.enabled ? 'bg-semantic-green' : 'bg-creme-faint'}`} title={s.enabled ? 'Ativa' : 'Desligada'} />
        <span className={`text-[13px] font-semibold truncate ${selected ? 'text-brand-bright' : 'text-creme'}`}>{s.slug}</span>
        <span className="ml-auto flex items-center gap-1 shrink-0">
          {s.syncState === 'conflict' || s.syncState === 'error' || s.missingSince ? <AlertTriangle size={11} className="text-semantic-red" aria-label="Precisa de atenção" /> : null}
          {s.hasSecret && <KeyRound size={11} className="text-semantic-amber" aria-label="Tem chave escrita no arquivo" />}
          {s.accessRestricted && <Lock size={11} className="text-semantic-amber" aria-label="Acesso restrito" />}
          {s.reviewedAt && <CheckCircle2 size={11} className="text-semantic-green" aria-label="Revisada" />}
        </span>
      </div>
      <div className="text-[11px] text-creme-faint truncate mt-0.5">{enginesLabel(s)} · {sector ?? 'Sem setor'} · {sourceLabel(s)}</div>
      <div className={`text-[11px] mt-0.5 ${idle ? 'text-semantic-amber' : 'text-creme-faint'}`}>
        {idleLabel(s)}{s.usageCount > 0 && ` · ${s.usageCount} ${s.usageCount === 1 ? 'uso' : 'usos'}`}
      </div>
    </button>
  );
}
