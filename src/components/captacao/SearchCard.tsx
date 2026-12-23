import { useState } from 'react';
import { clsx } from 'clsx';
import { Check, Loader2, MapPin, Search, X } from 'lucide-react';
import {
  classify, isActive, SEARCH_CLASSES, UNCLASSIFIED,
  type ProspectBase, type ProspectSearch, type SearchTerm,
} from '@/lib/prospects';

const DEPTHS = [{ depth: 1, label: '20' }, { depth: 3, label: '60' }, { depth: 6, label: '120' }];
const PLACE_KEY = 'captacao:lugar';

export interface NewSearch { terms: SearchTerm[]; place: string; depth: number; baseId: string | null }

interface Props {
  bases: ProspectBase[];
  search: ProspectSearch | null;
  /** Empresas já captadas por classe na base da pesquisa em andamento. */
  counts: Record<string, number>;
  onStart: (s: NewSearch) => Promise<void>;
  onCancel: (id: string) => void;
}

export function SearchCard({ bases, search, counts, onStart, onCancel }: Props) {
  return (
    <section className="card p-3.5" aria-label="Pesquisar no Google">
      {search && isActive(search)
        ? <LiveSearch search={search} counts={counts} onCancel={onCancel} />
        : <SearchForm bases={bases} last={search} onStart={onStart} />}
    </section>
  );
}

const pill = 'flex items-center gap-2.5 h-11 rounded-full bg-[#EDE8DC] px-4 text-[#161f1a]';

function SearchForm({ bases, last, onStart }: { bases: ProspectBase[]; last: ProspectSearch | null; onStart: Props['onStart'] }) {
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [place, setPlace] = useState(() => localStorage.getItem(PLACE_KEY) ?? '');
  const [depth, setDepth] = useState(1);
  const [baseId, setBaseId] = useState('');
  const [sending, setSending] = useState(false);

  const typed = query.trim();
  const terms: SearchTerm[] = SEARCH_CLASSES.filter((c) => picked.includes(c.segment));
  if (typed) {
    const segment = classify(typed);
    terms.unshift({ segment: segment === UNCLASSIFIED ? typed[0].toUpperCase() + typed.slice(1) : segment, query: typed });
  }
  const ready = terms.length > 0 && place.trim().length > 1 && !sending;

  const submit = async () => {
    if (!ready) return;
    localStorage.setItem(PLACE_KEY, place.trim());
    setSending(true);
    try {
      await onStart({ terms: terms.slice(0, 12), place: place.trim(), depth, baseId: baseId || null });
      setQuery('');
      setPicked([]);
    } finally {
      setSending(false);
    }
  };

  return (
    <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="space-y-3">
      <label className={pill}>
        <Search size={16} className="text-[#4f7e54] shrink-0" />
        <input
          value={query} onChange={(e) => setQuery(e.target.value)} maxLength={80}
          placeholder="O que procurar?" aria-label="Que empresas procurar"
          className="min-w-0 flex-1 bg-transparent text-[14px] font-medium outline-none placeholder:text-[#161f1a]/50"
        />
        <span className="text-[12px] font-bold text-[#4f7e54]">Google</span>
      </label>

      <div className="grid grid-cols-2 gap-1.5">
        {SEARCH_CLASSES.map(({ segment }) => {
          const on = picked.includes(segment);
          return (
            <button
              key={segment} type="button" aria-pressed={on} title={segment}
              onClick={() => setPicked(on ? picked.filter((s) => s !== segment) : [...picked, segment])}
              className={clsx(
                'h-9 px-2.5 rounded-lg border text-left text-[12.5px] font-medium truncate transition-colors',
                on ? 'bg-brand/20 border-brand/60 text-creme' : 'border-default text-creme-mute hover:text-creme hover:border-hover',
              )}
            >
              {segment.split(' ')[0]}
            </button>
          );
        })}
      </div>

      <label className="relative block">
        <MapPin size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-creme-mute" />
        <input
          value={place} onChange={(e) => setPlace(e.target.value)} maxLength={100}
          placeholder="Cidade e UF" aria-label="Cidade e UF" className="input !pl-8 !py-2 !text-[13px]"
        />
      </label>

      <div className="flex items-center justify-between gap-2">
        <span className="text-[12.5px] text-creme-mute">Máximo por classe</span>
        <div className="flex rounded-lg border border-default p-0.5">
          {DEPTHS.map((d) => (
            <button
              key={d.depth} type="button" aria-pressed={depth === d.depth} onClick={() => setDepth(d.depth)}
              className={clsx('px-2.5 py-1 rounded-md text-[12px] font-semibold tabular-nums', depth === d.depth ? 'bg-brand/25 text-creme' : 'text-creme-mute hover:text-creme')}
            >
              {d.label}
            </button>
          ))}
        </div>
      </div>

      <select value={baseId} onChange={(e) => setBaseId(e.target.value)} aria-label="Guardar em" className="input !py-2 !text-[13px]">
        <option value="">Guardar em uma base nova</option>
        {bases.map((b) => <option key={b.id} value={b.id}>Guardar em: {b.name}</option>)}
      </select>

      <button type="submit" disabled={!ready} className="btn btn-accent w-full justify-center !py-2.5 !text-[13px] disabled:opacity-40 disabled:cursor-not-allowed">
        {sending ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} />}
        Pesquisar{terms.length > 1 ? ` ${terms.length} classes` : ''}
      </button>

      {last?.status === 'error' && (
        <p role="alert" className="text-[12.5px] text-semantic-red">A última pesquisa parou: {last.error}</p>
      )}
    </form>
  );
}

const STAGE_TEXT = { fila: 'Abrindo o Google', maps: 'Lendo os resultados do Google', sites: 'Procurando e-mail e Instagram nos sites' };

function LiveSearch({ search, counts, onCancel }: { search: ProspectSearch; counts: Record<string, number>; onCancel: Props['onCancel'] }) {
  const waiting = search.status === 'pending';
  const term = search.terms[search.term] ?? search.terms[0];
  const progress = (search.term + search.percent / 100) / search.terms.length;
  return (
    <div className="space-y-3" aria-live="polite">
      <div className="flex items-center gap-2.5">
        <span className="w-9 h-9 rounded-full bg-brand text-white font-bold text-[14px] grid place-items-center shrink-0">B</span>
        <p className="min-w-0 flex-1 text-[13.5px] font-bold text-creme leading-snug">Bernays, agente de marketing</p>
        <button onClick={() => onCancel(search.id)} className="btn btn-ghost !px-2.5 shrink-0"><X size={13} /> Parar</button>
      </div>

      <div className={pill}>
        <Search size={16} className="text-[#4f7e54] shrink-0" />
        <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{term.query} em {search.place}</span>
        <span className="text-[12px] font-bold text-[#4f7e54]">Google</span>
      </div>

      <div className="h-1.5 rounded-full bg-creme/10 overflow-hidden">
        <div className="h-full rounded-full bg-brand-bright transition-[width] duration-700" style={{ width: `${Math.max(3, progress * 100)}%` }} />
      </div>
      <p className="text-[12.5px] text-creme-mute">{waiting ? 'Na fila. A ponte do Mac precisa estar ligada.' : STAGE_TEXT[search.stage]}</p>

      <ul className="space-y-1">
        {search.terms.map((t, i) => {
          const done = i < search.term;
          const now = i === search.term && !waiting;
          return (
            <li key={`${t.segment}${t.query}`} className={clsx('flex items-center gap-2 h-9 px-2.5 rounded-lg border text-[12.5px] font-medium', now ? 'border-brand/60 bg-brand/15 text-creme' : 'border-default text-creme-mute')}>
              {done ? <Check size={13} className="text-brand-bright" /> : now ? <Loader2 size={13} className="animate-spin text-brand-bright" /> : <span className="w-[13px]" />}
              <span className="flex-1 truncate">{t.segment}</span>
              {(done || now) && <span className="font-mono tabular-nums">{counts[t.segment] ?? 0}</span>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
