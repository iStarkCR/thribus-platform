/**
 * Painel de artifact: documento em markdown ou página interativa, com as versões. Pode ficar ao
 * lado da conversa (docked), ocupar a janela (fill) ou abrir por cima da tela.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AppWindow, Check, Copy, Download, FileText, RotateCw, SquareArrowOutUpRight, Undo2, UploadCloud, X } from 'lucide-react';
import { ArtifactFrame } from '@/components/chat/ArtifactFrame';
import { btn, CodeEmpty, CodeError, CodeLoading } from '@/components/code/CodeStates';
import { Markdown } from '@/components/shared/Markdown';
import { useAppStore } from '@/hooks/useAppStore';
import { useArtifactPanel, type ArtifactRef } from '@/hooks/useArtifactPanel';
import { useCodeRequest } from '@/hooks/useCodeRequest';
import { openAppWindow } from '@/lib/native';
import { loadArtifact, loadArtifactContent, type ArtifactVersion } from '@/services/artifacts';

export type ArtifactData = ArtifactRef;

interface PanelProps {
  onClose: () => void;
  docked?: boolean;
  fill?: boolean;
  onPublish?: (a: ArtifactVersion | ArtifactRef) => void;
  onRestore?: (v: ArtifactVersion) => void;
}

const iconBtn = 'flex h-10 w-10 md:h-8 md:w-8 shrink-0 items-center justify-center rounded-lg text-creme-mute hover:text-creme hover:bg-surface-hover disabled:opacity-50 transition-colors';
const when = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const fileName = (title: string) => title.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'artefato';
const toast = (message: string) => useAppStore.getState().addToast(message, 'red');

export function ArtifactPanel({ artifact, ...props }: PanelProps & { artifact: ArtifactRef | null }) {
  return artifact && <Panel key={artifact.id ?? artifact.content} artifact={artifact} {...props} />;
}

function Panel({ artifact, onClose, docked, fill, onPublish, onRestore }: PanelProps & { artifact: ArtifactRef }) {
  const { data: versions, error, reload } = useCodeRequest(artifact.id ?? '', async () => (artifact.id ? loadArtifact(artifact.id) : []));
  const [shownId, setShownId] = useState(artifact.id);
  const [run, setRun] = useState(0);
  const [copied, setCopied] = useState(false);
  const newest = versions?.[0];
  const version = versions?.find((v) => v.id === shownId);
  // O documento já vem inteiro no bloco da resposta: abre na hora, e basta em mensagem antiga ou cópia de conversa.
  const own = shownId === artifact.id ? artifact.content : undefined;
  const wanted = own === undefined ? shownId : undefined;
  const { data: loaded, error: contentError, reload: reloadContent } = useCodeRequest(wanted ?? '', async () => (wanted ? { id: wanted, text: await loadArtifactContent(wanted) } : null));
  // Logo depois da troca, `loaded` ainda é da versão anterior.
  const content = own ?? (loaded?.id === shownId ? loaded?.text : undefined);
  const ready = content !== undefined;
  const shown = version ?? (own !== undefined ? artifact : null);
  const title = version?.title ?? artifact.title;
  const type = version ? version.type : artifact.type;
  const html = (version ?? artifact).format === 'html';

  const newestId = newest?.id;
  const lastNewest = useRef<string>();
  useEffect(() => {
    if (!newestId) return;
    const before = lastNewest.current;
    lastNewest.current = newestId;
    if (before) setShownId((id) => (id === before ? newestId : id)); // quem escolheu uma antiga fica nela
  }, [newestId]);

  // Artifact de outra conversa com o mesmo nome fica nesta lista pra sempre: recarrega só quando ela muda.
  const announced = useArtifactPanel((s) => s.seen.get(newest?.key ?? ''));
  const unknown = announced?.filter((id) => !versions?.some((v) => v.id === id)).join();
  useEffect(() => { if (unknown) void reload(true); }, [unknown, reload]);

  const copy = () => navigator.clipboard.writeText(content ?? '').then(
    () => { setCopied(true); setTimeout(() => setCopied(false), 1500); },
    () => toast('Não consegui copiar'),
  );
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([content ?? ''], { type: html ? 'text/html' : 'text/markdown' }));
    a.download = `${fileName(title)}.${html ? 'html' : 'md'}`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const openWindow = () => openAppWindow(`/janela/artifact/${shownId}`, title).catch((e: Error) => toast(e.message));

  const Icon = html ? AppWindow : FileText;
  return (
    <Shell docked={docked} fill={fill} title={title} onClose={onClose}>
      <div className="flex items-center gap-2.5 px-4 pt-3 pb-1 shrink-0">
        <Icon size={17} className="shrink-0 text-brand-bright" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] font-bold text-creme" title={title}>{title}</div>
          {(html || type) && <div className="truncate text-[11.5px] text-creme-faint">{html ? 'Página interativa' : type}</div>}
        </div>
        {artifact.id && shown && !fill && <button onClick={openWindow} aria-label="Abrir em outra janela" title="Abrir em outra janela" className={iconBtn}><SquareArrowOutUpRight size={15} /></button>}
        {!fill && <button onClick={onClose} aria-label="Fechar" title="Fechar" className={iconBtn}><X size={17} /></button>}
      </div>

      {shown && (
        <div className="flex flex-wrap items-center gap-1.5 px-4 pb-2.5 border-b border-default shrink-0">
          {version && newest && (
            <select
              value={version.id}
              onChange={(e) => setShownId(e.target.value)}
              aria-label="Versão"
              className="h-10 md:h-8 min-w-0 max-w-full rounded-lg border border-default bg-surface-3 px-2 text-[16px] md:text-[12.5px] text-creme-dim"
            >
              {versions.map((v) => <option key={v.id} value={v.id}>Versão {v.version} de {newest.version} · {when(v.createdAt)}</option>)}
            </select>
          )}
          {error && <button onClick={() => void reload(true)} className="text-[12px] font-semibold text-semantic-amber hover:underline">As versões não carregaram. Tentar de novo</button>}
          {version && version.id !== newestId && onRestore && <button onClick={() => onRestore(version)} disabled={!ready} className={`${btn} h-10 md:h-8`}><Undo2 size={13} /> Voltar para esta versão</button>}
          <div className="ml-auto flex items-center gap-0.5">
            {onPublish && (
              <button onClick={() => onPublish(shown)} disabled={!ready} title="Gera um link pra mandar ao cliente" className="mr-1 flex h-10 md:h-8 items-center gap-1.5 rounded-lg border border-gold/40 bg-gold/15 px-2.5 text-[12.5px] font-semibold text-gold hover:bg-gold/25 disabled:opacity-50 transition-colors">
                <UploadCloud size={13} /> Publicar no Hub
              </button>
            )}
            {html && <button onClick={() => setRun((n) => n + 1)} disabled={!ready} aria-label="Recarregar a página" title="Recarregar a página" className={iconBtn}><RotateCw size={14} /></button>}
            <button onClick={() => void copy()} disabled={!ready} aria-label={copied ? 'Copiado' : 'Copiar'} title={html ? 'Copiar o código' : 'Copiar'} className={iconBtn}>{copied ? <Check size={14} className="text-brand-bright" /> : <Copy size={14} />}</button>
            <button onClick={download} disabled={!ready} aria-label="Baixar" title={html ? 'Baixar .html' : 'Baixar .md'} className={iconBtn}><Download size={14} /></button>
          </div>
        </div>
      )}

      {shown && ready
        ? html
          ? <ArtifactFrame key={`${shownId}-${run}`} html={content} title={title} onRetry={() => setRun((n) => n + 1)} />
          : (
            <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5">
              <div className="mx-auto max-w-3xl text-[15px] leading-[1.7] text-creme">
                {content ? <Markdown text={content} /> : <p className="text-creme-mute">Documento vazio.</p>}
              </div>
            </div>
          )
        : shown && contentError
          ? <CodeError message={contentError} onRetry={() => void reloadContent()} />
          : !shown && error
            ? <CodeError message={error} onRetry={() => { void reload(); if (contentError) void reloadContent(); }} />
            : !shown && versions
              ? <CodeEmpty>Este artifact não existe mais. A conversa de onde ele veio pode ter sido apagada.</CodeEmpty>
              : <CodeLoading>Abrindo…</CodeLoading>}
    </Shell>
  );
}

function Shell({ docked, fill, title, onClose, children }: { docked?: boolean; fill?: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const overlay = !docked && !fill;
  const boxRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // Em tela cheia (Escritório) só aparece o que está dentro do elemento ampliado.
  const [host, setHost] = useState<Element>(() => document.fullscreenElement ?? document.body);
  useEffect(() => {
    const on = () => setHost(document.fullscreenElement ?? document.body);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  useEffect(() => {
    if (!overlay) return;
    boxRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      const { lightbox, confirmRequest, promptRequest } = useAppStore.getState();
      if (e.key === 'Escape' && !lightbox && !confirmRequest && !promptRequest) closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [overlay, host]);

  if (docked) {
    return (
      <aside
        aria-label={title}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}
        className="absolute inset-0 z-[62] md:static md:z-auto md:w-[min(46vw,720px)] flex flex-col min-h-0 min-w-0 bg-surface-1 border-l border-default"
      >
        {children}
      </aside>
    );
  }
  if (fill) return <section aria-label={title} className="flex h-dvh min-h-0 w-full flex-col bg-surface-1">{children}</section>;
  return createPortal(
    <div className="fixed inset-0 z-[88] flex justify-end" onClick={onClose}>
      <div className="absolute inset-0 bg-black/50 backdrop-blur-[2px]" />
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="relative h-full w-full max-w-[min(760px,92vw)] flex flex-col bg-surface-1 border-l border-default shadow-2xl outline-none animate-[artifactIn_.22s_ease-out]"
        onClick={(e) => e.stopPropagation()}
      >
        <style>{`@keyframes artifactIn{from{transform:translateX(24px);opacity:.4}to{transform:translateX(0);opacity:1}}`}</style>
        {children}
      </div>
    </div>,
    host,
  );
}
