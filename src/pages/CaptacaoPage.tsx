import { useCallback, useEffect, useRef, useState } from 'react';
import { clsx } from 'clsx';
import { ChevronLeft, ChevronRight, Download, Radar, Search, Trash2 } from 'lucide-react';
import { BasesCard } from '@/components/captacao/BasesCard';
import { ImportModal } from '@/components/captacao/ImportModal';
import { ProspectDrawer } from '@/components/captacao/ProspectDrawer';
import { ProspectTable } from '@/components/captacao/ProspectTable';
import { SearchCard, type NewSearch } from '@/components/captacao/SearchCard';
import { useAppStore } from '@/hooks/useAppStore';
import { downloadFile } from '@/lib/ideaSimExport';
import {
  COMPANY_SIZES, isActive, OFFERS, STATUSES, statusPatch, toCsv,
  type CompanySize, type Contact, type Offer, type Prospect, type ProspectBase, type ProspectFacets, type ProspectFilter,
  type ProspectInput, type ProspectSearch, type ProspectSort, type ProspectStatus,
} from '@/lib/prospects';
import { listAll, PAGE_SIZE, prospectStore, type ProspectPatch, type ProspectTarget } from '@/services/prospects';

const n = (v: number) => v.toLocaleString('pt-BR');
const plural = (v: number, one: string, many: string) => `${n(v)} ${v === 1 ? one : many}`;
const byCount = (r: Record<string, number>) => Object.entries(r).sort((a, b) => b[1] - a[1]);
const toast = (msg: string, tone: 'green' | 'amber' | 'red' = 'green') => useAppStore.getState().addToast(msg, tone);
const fail = (e: unknown) => toast((e as Error).message || 'Falha inesperada', 'red');

const NO_FILTER: ProspectFilter = { baseId: null, text: '', segment: null, status: null, worked: null, companySize: null, offer: null, city: null, has: [] };
const NO_FACETS: ProspectFacets = { total: 0, phone: 0, email: 0, instagram: 0, worked: 0, sizes: {}, offers: {}, offered: 0, segments: {}, statuses: {}, cities: {} };
const KPIS: { key: Contact; label: string }[] = [
  { key: 'phone', label: 'Telefones' }, { key: 'instagram', label: 'Instagrams' }, { key: 'email', label: 'E-mails' },
];
const VISIBLE_CLASSES = 10;

/** Captação — pesquisa empresas no Google e organiza as bases de prospecção. */
export function CaptacaoPage() {
  const [filter, setFilter] = useState(NO_FILTER);
  const [text, setText] = useState('');
  const [sort, setSort] = useState<ProspectSort>('recent');
  const [page, setPage] = useState(0);
  const [rev, setRev] = useState(0);
  const [bases, setBases] = useState<ProspectBase[]>([]);
  const [facets, setFacets] = useState(NO_FACETS);
  const [data, setData] = useState<{ rows: Prospect[]; total: number } | null>(null);
  const [searches, setSearches] = useState<ProspectSearch[]>([]);
  const [watch, setWatch] = useState(0);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [wholeFilter, setWholeFilter] = useState(false);
  const [open, setOpen] = useState<Prospect | null>(null);
  const [importing, setImporting] = useState(false);
  const [allClasses, setAllClasses] = useState(false);
  const askConfirm = useAppStore((s) => s.askConfirm);
  const askPrompt = useAppStore((s) => s.askPrompt);

  const refresh = useCallback(() => setRev((v) => v + 1), []);
  const clearSelection = () => { setSelected(new Set()); setWholeFilter(false); };
  const patchFilter = useCallback((patch: Partial<ProspectFilter>) => {
    setFilter((f) => ({ ...f, ...patch }));
    setPage(0);
    clearSelection();
  }, []);
  const openBase = (baseId: string | null) => { setText(''); setAllClasses(false); patchFilter({ ...NO_FILTER, baseId }); };

  useEffect(() => {
    const t = setTimeout(() => { if (text !== filter.text) patchFilter({ text }); }, 250);
    return () => clearTimeout(t);
  }, [text, filter.text, patchFilter]);

  useEffect(() => {
    let on = true;
    prospectStore.list(filter, sort, page).then((r) => { if (on) setData(r); }, fail);
    return () => { on = false; };
  }, [filter, sort, page, rev]);

  useEffect(() => {
    let on = true;
    Promise.all([prospectStore.listBases(), prospectStore.facets(filter.baseId)])
      .then(([b, f]) => { if (on) { setBases(b); setFacets(f); } }, fail);
    return () => { on = false; };
  }, [filter.baseId, rev]);

  // Acompanha a pesquisa enquanto houver uma ativa; a tabela recarrega quando ela anda.
  const seen = useRef('');
  useEffect(() => {
    let on = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      const list = await prospectStore.listSearches();
      if (!on) return;
      setSearches(list);
      const mark = list.map((s) => [s.id, s.status, s.term, s.stage, s.percent, s.found].join()).join('|');
      if (mark !== seen.current) { seen.current = mark; refresh(); }
      if (list.some(isActive)) timer = setTimeout(() => void tick().catch(fail), 1500);
    };
    void tick().catch(fail);
    return () => { on = false; clearTimeout(timer); };
  }, [watch, refresh]);

  const search = searches.filter(isActive).pop() ?? searches[0] ?? null;
  const live = search && isActive(search) && search.baseId === filter.baseId ? search : null;
  const base = bases.find((b) => b.id === filter.baseId) ?? null;
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const filtered = !!(filter.text || filter.segment || filter.status || filter.worked !== null || filter.companySize || filter.offer || filter.city || filter.has.length);
  const picked = wholeFilter ? total : selected.size;
  const target: ProspectTarget = wholeFilter ? { filter } : { ids: [...selected] };

  const startSearch = async ({ baseId, ...req }: NewSearch) => {
    try {
      const names = req.terms.map((t) => t.segment);
      const id = baseId ?? await prospectStore.createBase(
        `${req.place}: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` e mais ${names.length - 3}` : ''}`, 'google',
      );
      await prospectStore.startSearch({ ...req, baseId: id });
      setSort('recent');
      openBase(id);
      setWatch((v) => v + 1);
    } catch (e) { fail(e); }
  };

  const cancelSearch = async (id: string) => {
    try { await prospectStore.cancelSearch(id); setWatch((v) => v + 1); } catch (e) { fail(e); }
  };

  const importRows = async (to: { baseId: string } | { name: string }, rows: ProspectInput[], onProgress: (done: number) => void) => {
    const baseId = 'baseId' in to ? to.baseId : await prospectStore.createBase(to.name, 'planilha');
    const r = await prospectStore.merge(baseId, rows, onProgress);
    setImporting(false);
    openBase(baseId);
    refresh();
    toast(`${plural(r.added, 'empresa nova', 'empresas novas')}${r.updated ? `, ${n(r.updated)} já estavam na base` : ''}`);
  };

  const rename = async (b: ProspectBase) => {
    const name = await askPrompt({ title: 'Renomear base', initial: b.name, confirmLabel: 'Salvar' });
    if (name) await prospectStore.renameBase(b.id, name).then(refresh, fail);
  };

  const removeBase = async (b: ProspectBase) => {
    if (!await askConfirm({ title: `Apagar ${b.name}?`, message: `As ${plural(b.count, 'empresa', 'empresas')} dessa base serão apagadas. Não dá para desfazer.`, confirmLabel: 'Apagar', danger: true })) return;
    await prospectStore.deleteBase(b.id).then(() => { if (filter.baseId === b.id) openBase(null); refresh(); setWatch((v) => v + 1); }, fail);
  };

  const patchOne = async (p: Prospect, patch: ProspectPatch) => {
    setOpen((o) => (o?.id === p.id ? { ...o, ...patch } : o));
    setData((d) => d && { ...d, rows: d.rows.map((r) => (r.id === p.id ? { ...r, ...patch } : r)) });
    await prospectStore.update({ ids: [p.id] }, patch).then(refresh, (e) => { fail(e); refresh(); });
  };

  const bulk = async (work: Promise<unknown>, done: string) => {
    try { await work; clearSelection(); refresh(); toast(done); } catch (e) { fail(e); refresh(); }
  };

  const bulkMove = async (to: string) => {
    try {
      const baseId = to === 'nova' ? await askPrompt({ title: 'Nova base', placeholder: 'Nome da base', confirmLabel: 'Criar e mover' }).then((name) => name && prospectStore.createBase(name, 'planilha')) : to;
      if (!baseId) return;
      const moved = await prospectStore.move(target, baseId);
      clearSelection();
      refresh();
      toast(`${plural(moved, 'empresa movida', 'empresas movidas')}${moved < picked ? `, ${n(picked - moved)} já estavam lá` : ''}`);
    } catch (e) { fail(e); refresh(); }
  };

  const bulkClass = async () => {
    const segment = await askPrompt({ title: 'Mudar classe', label: `${plural(picked, 'empresa', 'empresas')}`, placeholder: 'Ex.: Saúde', confirmLabel: 'Mudar' });
    if (segment) await bulk(prospectStore.update(target, { segment }), `Classe ${segment} aplicada`);
  };

  const bulkRemove = async () => {
    if (!await askConfirm({ title: `Apagar ${plural(picked, 'empresa', 'empresas')}?`, message: 'Não dá para desfazer.', confirmLabel: 'Apagar', danger: true })) return;
    await bulk(prospectStore.remove(target), `${plural(picked, 'empresa apagada', 'empresas apagadas')}`);
  };

  const exportCsv = async () => {
    try {
      const all = selected.size && !wholeFilter ? (data?.rows ?? []).filter((r) => selected.has(r.id)) : await listAll(filter, sort);
      downloadFile(`${(base?.name ?? 'captacao').replace(/[^\p{L}\p{N}]+/gu, '-')}.csv`, toCsv(all), 'text/csv');
    } catch (e) { fail(e); }
  };

  const classes = byCount(facets.segments);
  const shown = allClasses ? classes : classes.filter(([s], i) => i < VISIBLE_CLASSES || s === filter.segment);

  return (
    <>
      <h1 className="flex items-center gap-2 text-[15px] font-bold text-creme mb-4"><Radar size={16} className="text-creme-mute" /> Captação</h1>

      <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[290px_minmax(0,1fr)] gap-4 items-start">
        <div className="space-y-4 min-w-0">
          <SearchCard
            bases={bases} search={search} onStart={startSearch} onCancel={cancelSearch}
            counts={live ? facets.segments : {}}
          />
          <BasesCard bases={bases} current={filter.baseId} onOpen={openBase} onImport={() => setImporting(true)} onRename={rename} onDelete={removeBase} />
        </div>

        <section className="card overflow-hidden" aria-label={base?.name ?? 'Todas as empresas'}>
          <div className="grid grid-cols-2 xl:grid-cols-4 border-b border-default">
            <div className="px-5 py-3.5">
              <p className="text-[13px] text-creme-mute truncate" title={base?.name}>{base?.name ?? 'Todas as empresas'}</p>
              <p className="text-[30px] leading-tight font-extrabold tabular-nums text-brand-bright">{n(facets.total)}</p>
            </div>
            {KPIS.map(({ key, label }) => {
              const on = filter.has.includes(key);
              return (
                <button
                  key={key} aria-pressed={on} title={on ? 'Mostrar todas' : `Mostrar só com ${label.toLowerCase().slice(0, -1)}`}
                  onClick={() => patchFilter({ has: on ? filter.has.filter((c) => c !== key) : [...filter.has, key] })}
                  className={clsx('px-5 py-3.5 text-left border-l border-default transition-colors', on ? 'bg-brand/15' : 'hover:bg-surface-hover')}
                >
                  <span className="block text-[13px] text-creme-mute">{label}</span>
                  <span className="block text-[30px] leading-tight font-extrabold tabular-nums text-creme">{n(facets[key])}</span>
                </button>
              );
            })}
          </div>

          {classes.length > 1 && (
            <div className="flex flex-wrap gap-1.5 px-4 pt-3">
              {shown.map(([s, count]) => {
                const on = filter.segment === s;
                return (
                  <button
                    key={s} aria-pressed={on} onClick={() => patchFilter({ segment: on ? null : s })}
                    className={clsx('inline-flex items-center gap-2 h-8 px-3 rounded-lg border text-[12.5px] transition-colors', on ? 'bg-brand/20 border-brand/60 text-creme font-semibold' : 'border-default text-creme-dim hover:border-hover')}
                  >
                    <span className="max-w-[180px] truncate">{s}</span><span className="font-mono text-[11.5px] text-creme-mute tabular-nums">{n(count)}</span>
                  </button>
                );
              })}
              {classes.length > VISIBLE_CLASSES && (
                <button onClick={() => setAllClasses(!allClasses)} className="h-8 px-2 text-[12.5px] font-semibold text-brand-bright hover:text-creme">
                  {allClasses ? 'Mostrar menos' : `Mais ${classes.length - VISIBLE_CLASSES}`}
                </button>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-b border-default min-h-[58px]">
            {picked > 0 ? (
              <>
                <span className="text-[13px] font-semibold text-creme mr-1">{plural(picked, 'marcada', 'marcadas')}</span>
                {!wholeFilter && total > selected.size && selected.size === data?.rows.length && (
                  <button onClick={() => setWholeFilter(true)} className="text-[13px] font-semibold text-brand-bright hover:text-creme mr-1">Marcar as {n(total)}</button>
                )}
                <button onClick={bulkClass} className="btn btn-ghost">Mudar classe</button>
                <Picker label="Mudar status" options={STATUSES.map((s) => [s.key, s.label])} onPick={(s) => bulk(prospectStore.update(target, statusPatch(s as ProspectStatus)), 'Status atualizado')} />
                <Picker label="Definir serviço" options={[...OFFERS.map((o): [string, string] => [o.key, o.label]), ['none', 'A definir']]} onPick={(o) => bulk(prospectStore.update(target, { offers: o === 'none' ? [] : [o as Offer] }), 'Serviço definido')} />
                <Picker label="Já trabalhado" options={[['sim', 'Marcar como trabalhado'], ['nao', 'Marcar como não trabalhado']]} onPick={(v) => bulk(prospectStore.update(target, { worked: v === 'sim' }), v === 'sim' ? 'Marcados como trabalhados' : 'Marcados como não trabalhados')} />
                <Picker label="Mover para" options={[['nova', 'Nova base…'], ...bases.filter((b) => b.id !== filter.baseId).map((b): [string, string] => [b.id, b.name])]} onPick={bulkMove} />
                <button onClick={exportCsv} className="btn btn-ghost"><Download size={13} /> Exportar</button>
                <button onClick={bulkRemove} className="btn btn-danger"><Trash2 size={13} /> Apagar</button>
                <button onClick={clearSelection} className="ml-auto text-[13px] text-creme-mute hover:text-creme">Desmarcar</button>
              </>
            ) : (
              <>
                <label className="relative flex-1 min-w-[140px]">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-creme-mute" />
                  <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Buscar empresa" aria-label="Filtrar empresas" className="input !pl-8 !py-2 !text-[13px]" />
                </label>
                <select value={filter.status ?? ''} onChange={(e) => patchFilter({ status: (e.target.value || null) as ProspectStatus | null })} aria-label="Status" className="input !w-auto !py-2 !text-[13px]">
                  <option value="">Todos os status</option>
                  {STATUSES.map((s) => <option key={s.key} value={s.key}>{s.label} ({n(facets.statuses[s.key] ?? 0)})</option>)}
                </select>
                <select value={filter.worked === null ? '' : filter.worked ? 'sim' : 'nao'} onChange={(e) => patchFilter({ worked: e.target.value ? e.target.value === 'sim' : null })} aria-label="Já trabalhado" className="input !w-auto !py-2 !text-[13px]">
                  <option value="">Trabalhados ou não</option>
                  <option value="sim">Já trabalhados ({n(facets.worked)})</option>
                  <option value="nao">Não trabalhados ({n(facets.total - facets.worked)})</option>
                </select>
                <select value={filter.offer ?? ''} onChange={(e) => patchFilter({ offer: (e.target.value || null) as Offer | 'none' | null })} aria-label="Serviço" className="input !w-auto !py-2 !text-[13px]">
                  <option value="">Todos os serviços</option>
                  {OFFERS.map((o) => <option key={o.key} value={o.key}>{o.label} ({n(facets.offers[o.key] ?? 0)})</option>)}
                  <option value="none">A definir ({n(facets.total - facets.offered)})</option>
                </select>
                {Object.keys(facets.sizes).length > 0 && (
                  <select value={filter.companySize ?? ''} onChange={(e) => patchFilter({ companySize: (e.target.value || null) as CompanySize | null })} aria-label="Porte" className="input !w-auto !py-2 !text-[13px]">
                    <option value="">Todos os portes</option>
                    {COMPANY_SIZES.map((s) => <option key={s.key} value={s.key}>{s.label} ({n(facets.sizes[s.key] ?? 0)})</option>)}
                  </select>
                )}
                <select value={filter.city ?? ''} onChange={(e) => patchFilter({ city: e.target.value || null })} aria-label="Cidade" className="input !w-auto max-w-[165px] !py-2 !text-[13px]">
                  <option value="">Todas as cidades</option>
                  {byCount(facets.cities).slice(0, 300).map(([c, count]) => <option key={c} value={c}>{c} ({n(count)})</option>)}
                </select>
                <select value={sort} onChange={(e) => { setSort(e.target.value as ProspectSort); setPage(0); clearSelection(); }} aria-label="Ordem" className="input !w-auto !py-2 !text-[13px]">
                  <option value="recent">Mais recentes</option>
                  <option value="name">Nome</option>
                  <option value="rating">Melhor nota</option>
                  <option value="reviews">Mais avaliadas</option>
                </select>
                <button onClick={exportCsv} disabled={!total} aria-label="Exportar" title="Exportar para Excel" className="btn btn-ghost !p-2.5 disabled:opacity-40"><Download size={14} /></button>
              </>
            )}
          </div>

          {data && (total > 0 ? (
            <ProspectTable
              rows={data.rows} selected={wholeFilter ? new Set(data.rows.map((r) => r.id)) : selected} live={live}
              onOpen={setOpen} onStatus={(p, status) => void patchOne(p, statusPatch(status))} onWorked={(p, worked) => void patchOne(p, { worked })}
              onSelect={(ids, on) => {
                const next = new Set(wholeFilter ? data.rows.map((r) => r.id) : selected);
                ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
                setWholeFilter(false);
                setSelected(next);
              }}
            />
          ) : (
            <p className="px-6 py-16 text-center text-[14px] text-creme-mute">
              {live ? 'As empresas aparecem aqui assim que o Google responder.'
                : filtered ? 'Nenhuma empresa com esse filtro.'
                  : 'Pesquise no Google ou suba uma planilha para começar.'}
            </p>
          ))}

          {total > PAGE_SIZE && (
            <div className="flex items-center justify-end gap-2 px-4 py-2.5 border-t border-default text-[13px] text-creme-mute tabular-nums">
              {n(page * PAGE_SIZE + 1)} a {n(Math.min((page + 1) * PAGE_SIZE, total))} de {n(total)}
              <button onClick={() => { setPage(page - 1); clearSelection(); }} disabled={page === 0} aria-label="Página anterior" className="btn btn-ghost !px-2 disabled:opacity-40"><ChevronLeft size={14} /></button>
              <button onClick={() => { setPage(page + 1); clearSelection(); }} disabled={page + 1 >= pages} aria-label="Próxima página" className="btn btn-ghost !px-2 disabled:opacity-40"><ChevronRight size={14} /></button>
            </div>
          )}
        </section>
      </div>

      {importing && <ImportModal bases={bases} onImport={importRows} onClose={() => setImporting(false)} />}
      {open && <ProspectDrawer key={open.id} prospect={open} segments={classes.map(([s]) => s)} onPatch={(patch) => void patchOne(open, patch)} onClose={() => setOpen(null)} />}
    </>
  );
}

/** Menu nativo de ação: escolher dispara e volta ao rótulo. */
function Picker({ label, options, onPick }: { label: string; options: (readonly [string, string])[]; onPick: (key: string) => void }) {
  return (
    <select value="" onChange={(e) => onPick(e.target.value)} aria-label={label} className="btn btn-ghost appearance-none max-w-[170px]">
      <option value="" disabled>{label}</option>
      {options.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
    </select>
  );
}
