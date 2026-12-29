import { useEffect, useMemo, useRef, useState } from 'react';
import { clsx } from 'clsx';
import { ExternalLink, Plug, RefreshCw, Search } from 'lucide-react';
import { BrandImage, LogoBox } from '@/components/tools/ToolLogo';
import { useAppStore } from '@/hooks/useAppStore';
import { isBusy, useConnections } from '@/hooks/useConnections';
import { brandByName } from '@/lib/toolBrand';
import { TOOL_CATEGORIES } from '@/lib/toolCatalog';
import { listApps, liveAuthUrl, PAGE, type AppFilter, type ConnectableApp, type Connection } from '@/services/connections';

const SOURCES: Array<[AppFilter['source'], string]> = [['all', 'Todos'], ['claude', 'Claude e GPT'], ['chatgpt', 'Só no GPT']];
const EMPTY: AppFilter = { source: 'all', search: '', category: '', onlyConnected: false };

/** O que dá pra conectar: diretório do Claude (serve aos dois motores) e apps da conta ChatGPT. */
export function AppsCatalog() {
  const { list, ready, error, connect, disconnect, refreshChatgpt } = useConnections();
  const askConfirm = useAppStore((s) => s.askConfirm);
  const [filter, setFilter] = useState(EMPTY);
  const [apps, setApps] = useState<ConnectableApp[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [page, setPage] = useState(0);
  const [failed, setFailed] = useState<string | null>(null);
  const wentToChatgpt = useRef(false);

  const byApp = useMemo(() => new Map(list.map((c) => [c.appId, c])), [list]);
  const refreshing = isBusy(list.find((c) => c.key === 'chatgpt'));
  const settled = list.filter((c) => c.status === 'conectado' || c.status === 'erro').map((c) => `${c.appId}:${c.status}`).sort().join('|');
  const set = (p: Partial<AppFilter>) => { setFilter((f) => ({ ...f, ...p })); setPage(0); };

  useEffect(() => {
    if (!ready || refreshing) return;
    let stale = false;
    const t = setTimeout(() => {
      const ids = list.filter((c) => c.appId && c.status === 'conectado').map((c) => c.appId!);
      listApps(filter, ids, page).then((r) => {
        if (stale) return;
        setApps((prev) => (page ? [...prev.slice(0, page * PAGE), ...r.apps] : r.apps));
        setTotal(r.total);
        setFailed(null);
      }).catch((e) => { if (!stale) setFailed((e as Error).message); });
    }, 250);
    return () => { stale = true; clearTimeout(t); };
    // `settled` resume `list`: não recarrega a cada passo de uma conexão em andamento.
  }, [filter, page, ready, refreshing, settled]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { // conectar no ChatGPT não avisa a plataforma: confere quando a janela volta
    const back = () => { if (wentToChatgpt.current) { wentToChatgpt.current = false; refreshChatgpt(); } };
    window.addEventListener('focus', back);
    return () => window.removeEventListener('focus', back);
  }, [refreshChatgpt]);

  async function remove(c: Connection) {
    if (await askConfirm({ title: `Desconectar ${c.name}`, message: 'Bukowiski e o time perdem o acesso na hora. Pra voltar, é só conectar de novo.', confirmLabel: 'Desconectar' })) disconnect(c);
  }

  return (
    <>
      <div className="flex items-center gap-2 mb-4 flex-wrap">
        <div className="relative w-full sm:w-[280px]">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-creme-faint" />
          <input type="text" value={filter.search} onChange={(e) => set({ search: e.target.value })} placeholder="Buscar app..." className="input pl-9" />
        </div>
        {SOURCES.map(([id, label]) => (
          <button key={id} onClick={() => set({ source: id })} aria-pressed={filter.source === id}
            className={clsx('px-2.5 py-1 rounded-full text-[12px] font-semibold border transition-colors', filter.source === id ? 'bg-brand/15 border-brand/40 text-brand-bright' : 'border-default text-creme-mute hover:text-creme hover:border-hover')}>
            {label}
          </button>
        ))}
        <select aria-label="Categoria do app" value={filter.category} onChange={(e) => set({ category: e.target.value })}
          className="max-w-[220px] pl-3 pr-8 py-1.5 rounded-md bg-surface-2 border border-default text-[12.5px] font-medium text-creme cursor-pointer focus:outline-none focus:border-brand">
          <option value="">Todas categorias</option>
          {TOOL_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <label className="flex items-center gap-2 text-[12.5px] font-medium text-creme-mute cursor-pointer">
          <input type="checkbox" checked={filter.onlyConnected} onChange={(e) => set({ onlyConnected: e.target.checked })} /> Só conectados
        </label>
        <button onClick={refreshChatgpt} disabled={refreshing} className="btn btn-ghost lg:ml-auto"><RefreshCw size={12} className={clsx(refreshing && 'animate-spin')} /> {refreshing ? 'Lendo sua conta ChatGPT…' : 'Atualizar apps do ChatGPT'}</button>
      </div>

      {(error || failed) && <p role="alert" className="mb-3 text-[12.5px] text-semantic-red">{error || failed}</p>}
      <p className="mb-3 text-[12px] text-creme-faint">
        {total === null ? 'Carregando apps…' : `${total.toLocaleString('pt-BR')} ${total === 1 ? 'app' : 'apps'}. Ao conectar, só o Bukowiski recebe. Libere pros outros em "Quem pode usar", na aba Ferramentas.`}
      </p>

      <div className="grid gap-2.5 grid-cols-1 sm:grid-cols-2 xl:grid-cols-3">
        {apps.map((a) => (
          <AppCard key={a.id} app={a} connection={byApp.get(a.id)} onConnect={() => connect(a)} onRemove={remove} onChatgpt={() => { wentToChatgpt.current = true; }}
            onFindInGpt={() => set({ source: 'chatgpt', search: a.name, category: '', onlyConnected: false })} />
        ))}
      </div>
      {total === 0 && <p className="py-12 text-center text-[13.5px] text-creme-mute">Nenhum app com esse filtro.</p>}
      {total !== null && apps.length < total && <button onClick={() => setPage(page + 1)} className="btn btn-ghost mx-auto mt-4 flex">Mostrar mais</button>}
    </>
  );
}

function AppCard({ app, connection: c, onConnect, onRemove, onChatgpt, onFindInGpt }: {
  app: ConnectableApp; connection?: Connection; onConnect: () => void; onRemove: (c: Connection) => void; onChatgpt: () => void; onFindInGpt: () => void;
}) {
  const problem = c?.status === 'erro' ? c.error : null;
  return (
    <article aria-label={app.name} className="flex items-center gap-3 bg-surface-2 border border-default rounded-[10px] p-3">
      <AppIcon app={app} />
      <div className="min-w-0 flex-1">
        <h3 className="text-[13px] font-bold text-creme truncate" title={app.author ? `${app.name}, de ${app.author}` : app.name}>{app.name}</h3>
        <p className={clsx('text-[12px] line-clamp-2', problem ? 'text-semantic-amber' : 'text-creme-mute')}>{problem ? `Não conectou: ${problem}` : app.description}</p>
      </div>
      <div className="shrink-0 text-right">
        <Action app={app} connection={c} onConnect={onConnect} onRemove={onRemove} onChatgpt={onChatgpt} onFindInGpt={onFindInGpt} />
      </div>
    </article>
  );
}

function Action({ app, connection: c, onConnect, onRemove, onChatgpt, onFindInGpt }: Parameters<typeof AppCard>[0]) {
  if (app.auth === 'chatgpt') {
    return app.connected ? <span className="text-[12px] font-semibold text-brand-bright">Conectado no GPT</span> : (
      <a href={app.linkUrl ?? undefined} target="_blank" rel="noreferrer" onClick={onChatgpt} className="btn btn-ghost" aria-label={`Conectar ${app.name} no ChatGPT`}>Conectar <ExternalLink size={12} /></a>
    );
  }
  if (c?.status === 'conectado') {
    return (
      <>
        <span className="block text-[12px] font-semibold text-brand-bright">Conectado</span>
        <button onClick={() => onRemove(c)} className="text-[12px] text-creme-faint hover:text-creme">Desconectar</button>
      </>
    );
  }
  if (c?.status === 'autorizar') {
    const url = liveAuthUrl(c);
    return url ? <a href={url} target="_blank" rel="noreferrer" className="btn btn-ghost" title="Falta autorizar na página do serviço">Autorizar <ExternalLink size={12} /></a>
      : <button onClick={onConnect} className="btn btn-ghost" title="O pedido anterior venceu">Conectar de novo</button>;
  }
  if (isBusy(c)) return <span role="status" className="text-[12px] text-creme-mute">{c!.status === 'desconectar' ? 'Desconectando…' : 'Conectando…'}</span>;
  if (app.auth === 'own_app' || app.auth === 'blocked') {
    return (
      <span className="block max-w-[120px] text-[12px] text-creme-faint">
        {app.auth === 'blocked' ? 'Só conecta apps aprovados' : 'Exige app registrado'}
        <button onClick={onFindInGpt} className="block ml-auto font-semibold text-brand-bright">Ver no GPT</button>
      </span>
    );
  }
  if (app.auth === 'key') return <span className="block max-w-[96px] text-[12px] text-creme-faint" title="O serviço não tem autorização pelo navegador">Exige chave de acesso</span>;
  return <button onClick={onConnect} className="btn btn-ghost" aria-label={`Conectar ${app.name}`}><Plug size={12} /> {c?.status === 'erro' ? 'Tentar de novo' : 'Conectar'}</button>;
}

function AppIcon({ app }: { app: ConnectableApp }) {
  const [broken, setBroken] = useState(false);
  const brand = brandByName(app.name);
  return (
    <LogoBox>
      {app.iconUrl && !broken ? <img src={app.iconUrl} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="w-6 h-6 object-contain" />
        : brand ? <BrandImage brand={brand} />
        : <span className="text-[13px] font-bold text-surface-0">{app.name[0].toUpperCase()}</span>}
    </LogoBox>
  );
}
