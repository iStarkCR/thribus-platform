import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { clsx } from 'clsx';
import { Search, SlidersHorizontal, X, MessagesSquare, ArrowUpDown, Users, Sparkles } from 'lucide-react';
import {
  STANCES, STANCE_LABEL, INTENTS, INTENT_LABEL, REGIONS, REGION_LABEL,
  type Stance, type Intent, type Region, type PanelSegment, type PersonaFilter, type SimulationPersona,
} from '@/lib/ideaSimModel';
import type { SimulationResult } from '@/services/ideaSimulator';
import { attitudeOf, filterPersonas, regionOf } from '@/lib/ideaSimMetrics';
import { PersonaAvatar } from './charts';
import { PersonaProfile, StanceChip, bandText, personaTitle, personaTagline } from './PersonaProfile';
import { PersonaChat } from './PersonaChat';

type SortKey = 'panel' | 'positive' | 'negative' | 'intent' | 'wtp' | 'name';

const SORT_LABEL: Record<SortKey, string> = {
  panel: 'Ordem do painel',
  positive: 'Mais favoráveis',
  negative: 'Mais críticos',
  intent: 'Intenção de compra',
  wtp: 'Quanto pagaria',
  name: 'Nome (A–Z)',
};

const AGE_BANDS = [
  { key: '18-24', min: 18, max: 24 },
  { key: '25-34', min: 25, max: 34 },
  { key: '35-44', min: 35, max: 44 },
  { key: '45-54', min: 45, max: 54 },
  { key: '55-64', min: 55, max: 64 },
  { key: '65+', min: 65, max: 120 },
];

const BAND_ORDER = ['A', 'B', 'C', 'D/E', 'MEI', 'Pequena', 'Média', 'Grande'];

const STANCE_ON: Record<Stance, string> = {
  loves: 'bg-semantic-green/15 border-semantic-green/40 text-semantic-green',
  curious: 'bg-brand/15 border-brand/40 text-brand-bright',
  neutral: 'bg-surface-4 border-hover text-creme',
  skeptical: 'bg-semantic-amber/15 border-semantic-amber/40 text-semantic-amber',
  hates: 'bg-semantic-red/15 border-semantic-red/40 text-semantic-red',
};

const STANCE_DOT: Record<Stance, string> = {
  loves: 'bg-semantic-green', curious: 'bg-brand-bright', neutral: 'bg-creme-faint', skeptical: 'bg-semantic-amber', hates: 'bg-semantic-red',
};

interface FilterState {
  search: string;
  stances: Stance[];
  segment: string;
  band: string;
  region: Region | '';
  intent: Intent | '';
  age: string;
  wtpMin: string;
  wtpMax: string;
}

const EMPTY_FILTER: FilterState = { search: '', stances: [], segment: '', band: '', region: '', intent: '', age: '', wtpMin: '', wtpMax: '' };

function toPersonaFilter(f: FilterState): PersonaFilter {
  const out: PersonaFilter = {};
  if (f.search.trim()) out.search = f.search.trim();
  if (f.stances.length) out.stances = f.stances;
  if (f.segment) out.segments = [f.segment];
  if (f.band) out.bands = [f.band];
  if (f.region) out.regions = [f.region];
  if (f.intent) out.intents = [f.intent];
  const age = AGE_BANDS.find((b) => b.key === f.age);
  if (age) { out.ageMin = age.min; out.ageMax = age.max; }
  if (f.wtpMin !== '' && Number.isFinite(Number(f.wtpMin))) out.wtpMin = Number(f.wtpMin);
  if (f.wtpMax !== '' && Number.isFinite(Number(f.wtpMax))) out.wtpMax = Number(f.wtpMax);
  return out;
}

const INTENT_RANK = INTENTS.reduce((acc, k, i) => ({ ...acc, [k]: i }), {} as Record<Intent, number>);

function sortPersonas(list: SimulationPersona[], key: SortKey): SimulationPersona[] {
  const arr = list.slice();
  const byName = (a: SimulationPersona, b: SimulationPersona) => a.name.localeCompare(b.name, 'pt-BR');
  switch (key) {
    case 'panel': return arr.sort((a, b) => (a.slotNo ?? 1e9) - (b.slotNo ?? 1e9) || a.createdAt.localeCompare(b.createdAt));
    case 'positive': return arr.sort((a, b) => attitudeOf(b) - attitudeOf(a) || byName(a, b));
    case 'negative': return arr.sort((a, b) => attitudeOf(a) - attitudeOf(b) || byName(a, b));
    case 'intent': return arr.sort((a, b) => (a.intent ? INTENT_RANK[a.intent] : 9) - (b.intent ? INTENT_RANK[b.intent] : 9) || byName(a, b));
    case 'wtp': return arr.sort((a, b) => (b.wtpBrl ?? 0) - (a.wtpBrl ?? 0) || byName(a, b));
    case 'name': return arr.sort(byName);
  }
}

function FilterSelect({ label, value, onChange, children }: { label: string; value: string; onChange: (v: string) => void; children: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="block text-[10px] uppercase tracking-wider font-bold text-creme-faint mb-1">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className="input !py-1.5 !px-2 !text-[12px] !rounded-md">
        {children}
      </select>
    </label>
  );
}

const PersonaListItem = memo(function PersonaListItem({ p, selected, onSelect }: { p: SimulationPersona; selected: boolean; onSelect: (id: string) => void }) {
  const tagline = personaTagline(p);
  return (
    <button
      data-pid={p.id}
      onClick={() => onSelect(p.id)}
      className={clsx(
        'w-full text-left p-2.5 rounded-xl border transition-colors',
        selected ? 'bg-brand/10 border-brand/35' : 'bg-surface-1 border-default hover:border-hover hover:bg-surface-hover',
      )}
    >
      <div className="flex items-start gap-2.5">
        <PersonaAvatar name={p.name} size={36} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className={clsx('text-[13px] font-semibold truncate', selected ? 'text-brand-bright' : 'text-creme')}>{personaTitle(p)}</span>
            <span className="ml-auto"><StanceChip stance={p.stance} /></span>
          </div>
          {tagline && <div className="text-[11px] text-creme-faint truncate mt-0.5">{tagline}</div>}
          {p.reactionText && (
            <p className="text-[11.5px] text-creme-mute italic leading-snug line-clamp-2 mt-1">“{p.reactionText}”</p>
          )}
        </div>
      </div>
    </button>
  );
});

export function PersonasTab({ sim, personas, segments, onAskGroup, focusPersonaId }: {
  sim: SimulationResult;
  personas: SimulationPersona[];
  segments: PanelSegment[];
  onAskGroup(personaIds: string[], filter: PersonaFilter): void;
  focusPersonaId?: string | null;
}) {
  const [f, setF] = useState<FilterState>(EMPTY_FILTER);
  const [sort, setSort] = useState<SortKey>('panel');
  const [showFilters, setShowFilters] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(focusPersonaId ?? null);
  const listRef = useRef<HTMLDivElement>(null);
  const scrollToId = useRef<string | null>(null);

  const set = <K extends keyof FilterState>(k: K, v: FilterState[K]) => setF((prev) => ({ ...prev, [k]: v }));

  const options = useMemo(() => {
    const segKeys = Array.from(new Set(personas.map((p) => p.segment).filter((s): s is string => !!s)));
    const rank = (b: string) => { const i = BAND_ORDER.indexOf(b); return i < 0 ? 99 : i; };
    const bands = Array.from(new Set(personas.map((p) => p.band).filter((b): b is string => !!b)))
      .sort((a, b) => rank(a) - rank(b));
    const stanceCount = STANCES.reduce((acc, s) => ({ ...acc, [s]: 0 }), {} as Record<Stance, number>);
    personas.forEach((p) => { stanceCount[p.stance] += 1; });
    return {
      segments: segKeys.map((k) => ({ key: k, label: segments.find((s) => s.key === k)?.label ?? k })),
      bands,
      regions: REGIONS.filter((r) => personas.some((p) => regionOf(p.uf) === r)),
      intents: INTENTS.filter((i) => personas.some((p) => p.intent === i)),
      hasAge: personas.some((p) => p.age != null),
      hasWtp: personas.some((p) => p.intent != null),
      stanceCount,
    };
  }, [personas, segments]);

  const filter = useMemo(() => toPersonaFilter(f), [f]);
  const filtered = useMemo(() => sortPersonas(filterPersonas(personas, filter), sort), [personas, filter, sort]);
  const filteredRef = useRef(filtered);
  filteredRef.current = filtered;

  const advancedCount = [f.segment, f.band, f.region, f.intent, f.age, f.wtpMin, f.wtpMax].filter(Boolean).length;
  const anyFilter = advancedCount > 0 || f.stances.length > 0 || f.search.trim() !== '';
  const hasAdvanced = options.segments.length > 1 || options.bands.length > 1 || options.regions.length > 1
    || options.intents.length > 1 || options.hasAge || options.hasWtp;

  useEffect(() => {
    if (!focusPersonaId) return;
    setSelectedId(focusPersonaId);
    if (!filteredRef.current.some((p) => p.id === focusPersonaId)) setF(EMPTY_FILTER);
    scrollToId.current = focusPersonaId;
  }, [focusPersonaId]);

  useEffect(() => {
    const id = scrollToId.current;
    const box = listRef.current;
    if (!id || !box) return;
    const el = box.querySelector<HTMLElement>(`[data-pid="${id}"]`);
    if (!el) return;
    scrollToId.current = null;
    box.scrollTop = Math.max(0, el.offsetTop - box.clientHeight / 2 + el.offsetHeight / 2);
  });

  const selected = personas.find((p) => p.id === selectedId) ?? filtered[0] ?? null;

  const toggleStance = (s: Stance) =>
    set('stances', f.stances.includes(s) ? f.stances.filter((x) => x !== s) : [...f.stances, s]);

  if (personas.length === 0) {
    return (
      <div className="card p-10 flex flex-col items-center text-center gap-2 text-creme-faint">
        <Users size={26} className="opacity-60" />
        <p className="text-[13px]">Nenhuma persona nesta simulação ainda.</p>
      </div>
    );
  }

  return (
    <div className="grid md:grid-cols-[320px_minmax(0,1fr)] gap-3 md:h-[calc(100vh-200px)] md:min-h-[620px]">
      <aside className="card flex flex-col overflow-hidden max-h-[70vh] md:max-h-none min-h-0">
        <div className="p-3 border-b border-default space-y-2.5 shrink-0">
          <div className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-creme-faint pointer-events-none" />
              <input
                value={f.search}
                onChange={(e) => set('search', e.target.value)}
                placeholder="Nome, profissão, cidade…"
                className="input !py-1.5 !pl-8 !pr-7 !text-[12.5px]"
              />
              {f.search && (
                <button onClick={() => set('search', '')} className="absolute right-2 top-1/2 -translate-y-1/2 text-creme-faint hover:text-creme" aria-label="Limpar busca">
                  <X size={12} />
                </button>
              )}
            </div>
            {hasAdvanced && (
              <button
                onClick={() => setShowFilters((v) => !v)}
                className={clsx(
                  'relative h-[34px] w-[34px] shrink-0 inline-flex items-center justify-center rounded-[10px] border transition-colors',
                  showFilters || advancedCount > 0 ? 'bg-brand/10 border-brand/40 text-brand-bright' : 'bg-surface-2 border-default text-creme-mute hover:text-creme hover:border-hover',
                )}
                title="Filtros"
              >
                <SlidersHorizontal size={14} />
                {advancedCount > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-brand text-[9.5px] font-bold font-mono text-white flex items-center justify-center">
                    {advancedCount}
                  </span>
                )}
              </button>
            )}
          </div>

          <div className="flex flex-wrap gap-1">
            {STANCES.filter((s) => options.stanceCount[s] > 0).map((s) => {
              const on = f.stances.includes(s);
              return (
                <button
                  key={s}
                  onClick={() => toggleStance(s)}
                  className={clsx(
                    'inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-1 rounded-full border transition-colors',
                    on ? STANCE_ON[s] : 'bg-surface-2 border-default text-creme-mute hover:text-creme hover:border-hover',
                  )}
                >
                  <span className={clsx('w-1.5 h-1.5 rounded-full', STANCE_DOT[s])} />
                  {STANCE_LABEL[s]}
                  <span className="font-mono text-[10px] opacity-70 tabular-nums">{options.stanceCount[s]}</span>
                </button>
              );
            })}
          </div>

          {showFilters && hasAdvanced && (
            <div className="grid grid-cols-2 gap-2 pt-0.5 animate-toast-in">
              {options.segments.length > 1 && (
                <div className="col-span-2">
                  <FilterSelect label="Segmento" value={f.segment} onChange={(v) => set('segment', v)}>
                    <option value="">Todos</option>
                    {options.segments.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                  </FilterSelect>
                </div>
              )}
              {options.bands.length > 1 && (
                <FilterSelect label="Classe / porte" value={f.band} onChange={(v) => set('band', v)}>
                  <option value="">Todos</option>
                  {options.bands.map((b) => <option key={b} value={b}>{bandText(b)}</option>)}
                </FilterSelect>
              )}
              {options.regions.length > 1 && (
                <FilterSelect label="Região" value={f.region} onChange={(v) => set('region', v as Region | '')}>
                  <option value="">Brasil</option>
                  {options.regions.map((r) => <option key={r} value={r}>{REGION_LABEL[r]}</option>)}
                </FilterSelect>
              )}
              {options.intents.length > 1 && (
                <FilterSelect label="Intenção" value={f.intent} onChange={(v) => set('intent', v as Intent | '')}>
                  <option value="">Todas</option>
                  {options.intents.map((i) => <option key={i} value={i}>{INTENT_LABEL[i]}</option>)}
                </FilterSelect>
              )}
              {options.hasAge && (
                <FilterSelect label="Idade" value={f.age} onChange={(v) => set('age', v)}>
                  <option value="">Todas</option>
                  {AGE_BANDS.map((b) => <option key={b.key} value={b.key}>{b.key.replace('-', '–')}</option>)}
                </FilterSelect>
              )}
              {options.hasWtp && (
                <div className="col-span-2">
                  <span className="block text-[10px] uppercase tracking-wider font-bold text-creme-faint mb-1">Pagaria (R$)</span>
                  <div className="flex items-center gap-1.5">
                    <input type="number" min={0} inputMode="decimal" value={f.wtpMin} onChange={(e) => set('wtpMin', e.target.value)} placeholder="mín" className="input !py-1.5 !px-2 !text-[12px] !rounded-md font-mono" />
                    <span className="text-creme-faint text-[11px]">até</span>
                    <input type="number" min={0} inputMode="decimal" value={f.wtpMax} onChange={(e) => set('wtpMax', e.target.value)} placeholder="máx" className="input !py-1.5 !px-2 !text-[12px] !rounded-md font-mono" />
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="flex items-center gap-2">
            <ArrowUpDown size={12} className="text-creme-faint shrink-0" />
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as SortKey)}
              className="bg-transparent text-[11.5px] text-creme-mute hover:text-creme focus:outline-none cursor-pointer min-w-0"
            >
              {(Object.keys(SORT_LABEL) as SortKey[]).map((k) => <option key={k} value={k}>{SORT_LABEL[k]}</option>)}
            </select>
            {anyFilter && (
              <button onClick={() => setF(EMPTY_FILTER)} className="ml-auto text-[11px] text-creme-faint hover:text-creme inline-flex items-center gap-1">
                <X size={11} /> limpar
              </button>
            )}
          </div>
        </div>

        <div className="px-3 py-2 border-b border-default flex items-center gap-2 shrink-0 bg-surface-2/40">
          <span className="text-[11.5px] text-creme-mute">
            <b className="font-mono tabular-nums text-creme">{filtered.length}</b> de <span className="font-mono tabular-nums">{personas.length}</span>
          </span>
          <button
            onClick={() => onAskGroup(filtered.map((p) => p.id), filter)}
            disabled={filtered.length === 0}
            title={filtered.length > 30 ? 'Uma amostra estratificada de até 30 responde' : undefined}
            className="ml-auto inline-flex items-center gap-1.5 text-[11.5px] font-semibold px-2.5 py-1 rounded-full border border-brand/40 bg-brand/10 text-brand-bright hover:bg-brand/20 transition-colors disabled:opacity-40 disabled:pointer-events-none"
          >
            <MessagesSquare size={12} /> Perguntar a {filtered.length === personas.length ? 'todos' : `estes ${filtered.length}`}
          </button>
        </div>

        <div ref={listRef} className="relative flex-1 min-h-0 overflow-y-auto p-2 space-y-1.5">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-[12px] text-creme-faint">
              Ninguém com esses filtros.
              <button onClick={() => setF(EMPTY_FILTER)} className="block mx-auto mt-2 text-brand-bright hover:underline">limpar filtros</button>
            </div>
          ) : filtered.map((p) => (
            <PersonaListItem key={p.id} p={p} selected={selected?.id === p.id} onSelect={setSelectedId} />
          ))}
        </div>

        <div className="px-3 py-1.5 border-t border-default text-[10px] font-mono text-creme-faint flex items-center gap-1.5 shrink-0">
          <Sparkles size={10} /> personas sintéticas geradas por IA
        </div>
      </aside>

      {selected ? (
        <section className="card min-h-0 overflow-hidden flex flex-col xl:grid xl:grid-cols-[minmax(0,1fr)_minmax(320px,380px)] 2xl:grid-cols-[minmax(0,1fr)_420px] xl:grid-rows-[minmax(0,1fr)]">
          <div key={selected.id} className="min-w-0 min-h-0 overflow-y-auto max-h-[55vh] md:max-h-none md:flex-1 xl:flex-none animate-toast-in">
            <PersonaProfile persona={selected} segments={segments} priceUnit={sim.brief?.price_unit ?? null} />
          </div>
          <div className="h-[520px] md:h-[440px] xl:h-auto shrink-0 min-h-0 border-t xl:border-t-0 xl:border-l border-default flex flex-col bg-surface-0/30">
            <PersonaChat key={selected.id} persona={selected} />
          </div>
        </section>
      ) : (
        <section className="card flex items-center justify-center text-creme-faint min-h-[300px]">
          <Users size={26} className="opacity-50" />
        </section>
      )}
    </div>
  );
}
