import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, FileCode2, Pencil, Search } from 'lucide-react';
import { btn, btnMain, CodeEmpty, CodeError, CodeLoading } from '@/components/code/CodeStates';
import { CodeViewer, langFromName } from '@/components/shared/CodeViewer';
import { useAppStore } from '@/hooks/useAppStore';
import { useCodePanel } from '@/hooks/useCodePanel';
import { useCodeRequest } from '@/hooks/useCodeRequest';
import { isMacApp } from '@/lib/native';
import { askCode } from '@/services/codeWork';

const SHOWN = 200;

export function FilesTab({ sessionId }: { sessionId: string }) {
  const target = useCodePanel((s) => s.target);
  return target ? <FileView key={target.path} sessionId={sessionId} path={target.path} line={target.line} /> : <FileList sessionId={sessionId} />;
}

function FileList({ sessionId }: { sessionId: string }) {
  const openFile = useCodePanel((s) => s.openFile);
  const [query, setQuery] = useState('');
  const { data, error, reload } = useCodeRequest(sessionId, () => askCode(sessionId, 'files', {}));
  const hits = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return (data?.files ?? []).filter((f) => words.every((w) => f.toLowerCase().includes(w)));
  }, [data, query]);
  return (
    <div className="flex flex-col min-h-0 flex-1">
      <label className="flex items-center gap-2 px-4 py-2.5 border-b border-default shrink-0 text-creme-faint">
        <Search size={14} />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar arquivo…" aria-label="Buscar arquivo" className="flex-1 min-w-0 bg-transparent text-[16px] md:text-[13.5px] text-creme placeholder-creme-faint outline-none" />
      </label>
      <div className="flex-1 min-h-0 overflow-y-auto py-1">
        {error && <CodeError message={error} onRetry={() => void reload()} />}
        {!data && !error && <CodeLoading>Lendo a pasta…</CodeLoading>}
        {data && hits.length === 0 && <CodeEmpty>{query ? 'Nenhum arquivo com esse nome.' : 'Pasta vazia.'}</CodeEmpty>}
        {hits.slice(0, SHOWN).map((f) => {
          const cut = f.lastIndexOf('/') + 1;
          return (
            <button key={f} onClick={() => openFile(f)} className="w-full flex items-center gap-2 px-4 py-1.5 text-left hover:bg-surface-hover">
              <FileCode2 size={13} className="shrink-0 text-creme-faint" />
              <span className="truncate font-mono text-[12.5px]"><span className="text-creme-faint">{f.slice(0, cut)}</span><span className="text-creme">{f.slice(cut)}</span></span>
            </button>
          );
        })}
        {hits.length > SHOWN && <p className="px-4 py-2 text-[12px] text-creme-faint">Mais {hits.length - SHOWN}. Refine a busca.</p>}
      </div>
    </div>
  );
}

function FileView({ sessionId, path, line }: { sessionId: string; path: string; line: number | null }) {
  const setTarget = useCodePanel.setState;
  const { data, error, reload } = useCodeRequest(`${sessionId}|${path}`, () => askCode(sessionId, 'read', { path }));
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const dirty = draft !== null && draft !== data?.content;

  useEffect(() => {
    if (!line || data?.content === undefined) return;
    const row = boxRef.current?.querySelectorAll('tr')[line - 1];
    row?.scrollIntoView({ block: 'center' });
    row?.classList.add('bg-brand/20');
  }, [line, data]);

  const back = async () => {
    if (dirty && !(await useAppStore.getState().askConfirm({ title: 'Descartar a edição?', message: `${path} tem mudança não salva.`, confirmLabel: 'Descartar', danger: true }))) return;
    setTarget({ target: null });
  };
  const save = async () => {
    if (draft === null || !data?.hash) return;
    setSaving(true);
    try {
      await askCode(sessionId, 'write', { path, content: draft, hash: data.hash });
      setDraft(null);
      await reload(true);
      useAppStore.getState().addToast('Arquivo salvo', 'green');
    } catch (e) {
      useAppStore.getState().addToast('Não salvei: ' + (e as Error).message, 'red');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col min-h-0 flex-1">
      <div className="flex items-center gap-2 px-3 py-2 border-b border-default shrink-0">
        <button onClick={() => void back()} aria-label="Voltar pra lista" className="w-8 h-8 shrink-0 rounded-lg flex items-center justify-center text-creme-faint hover:text-creme hover:bg-surface-hover"><ArrowLeft size={15} /></button>
        <span className="flex-1 min-w-0 truncate font-mono text-[12.5px] text-creme" title={path}>{path}{dirty && ' •'}</span>
        {isMacApp() && data?.content !== undefined && (draft === null
          ? <button onClick={() => setDraft(data.content!)} className={btn}><Pencil size={12} /> Editar</button>
          : <>
              <button onClick={() => setDraft(null)} disabled={saving} className={btn}>Cancelar</button>
              <button onClick={() => void save()} disabled={saving || !dirty} className={btnMain}>{saving ? 'Salvando…' : 'Salvar'}</button>
            </>)}
      </div>
      {error && <CodeError message={error} onRetry={() => void reload()} />}
      {!data && !error && <CodeLoading>Abrindo…</CodeLoading>}
      {data?.binary && <CodeEmpty>Arquivo binário.</CodeEmpty>}
      {data?.content !== undefined && (draft === null
        ? <div ref={boxRef} className="flex-1 min-h-0 overflow-auto p-3"><CodeViewer content={data.content} language={langFromName(path) ?? undefined} maxHeight="none" /></div>
        : (
          <textarea
            autoFocus
            spellCheck={false}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); if (dirty && !saving) void save(); } }}
            aria-label={`Editar ${path}`}
            className="flex-1 min-h-0 resize-none whitespace-pre bg-surface-0 px-4 py-3 font-mono text-[12.5px] leading-[1.6] text-creme outline-none"
          />
        ))}
    </div>
  );
}
