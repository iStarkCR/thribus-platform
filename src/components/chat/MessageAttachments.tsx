/**
 * Renderiza os anexos de uma mensagem: imagem (preview), vídeo (player),
 * texto/código (chip com PRÉVIA no viewer), arquivo/PDF (chip pra baixar) e
 * arquivo que ficou no Mac (chip que abre lá).
 */
import { useContext, useEffect, useState } from 'react';
import { FileText, Download, Eye, FolderSearch, HardDrive } from 'lucide-react';
import { attachmentUrl, type Attachment } from '@/services/collaboratorChat';
import { CodeViewerModal, langFromName } from '@/components/shared/CodeViewer';
import { LocalPathContext } from '@/components/shared/LocalPathContext';
import { useAppStore } from '@/hooks/useAppStore';
import { formatSize } from '@/lib/attachmentFiles';
import { isMacApp } from '@/lib/native';

const RESIGN_MS = 50 * 60_000; // o endereço assinado vale 1h

export function MessageAttachments({ items }: { items: Attachment[] }) {
  const openLightbox = useAppStore((s) => s.openLightbox);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<{ name: string; content: string; lang?: string } | null>(null);

  const stored = items.filter((a) => !a.local).map((a) => a.path);
  const key = stored.join('|'); // a lista vem nova a cada leitura da conversa; assinar de novo recarregaria as imagens
  useEffect(() => {
    if (!key) return;
    let on = true;
    const sign = () => Promise.all(stored.map((path) => attachmentUrl(path).then((u) => [path, u] as const)))
      .then((pairs) => {
        const ok = pairs.filter((p): p is [string, string] => !!p[1]);
        if (on) setUrls(Object.fromEntries(ok));
      })
      .catch(() => {});
    void sign();
    const t = window.setInterval(sign, RESIGN_MS);
    return () => { on = false; window.clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!items.length) return null;

  const openPreview = async (a: Attachment) => {
    const url = urls[a.path] ?? (await attachmentUrl(a.path));
    if (!url) return;
    try {
      const txt = await fetch(url).then((r) => r.text());
      setPreview({ name: a.name, content: txt, lang: langFromName(a.name, a.mime) ?? undefined });
    } catch { /* silencioso */ }
  };

  return (
    <>
      <div className="flex flex-wrap gap-2 mb-1.5">
        {items.map((a) => {
          if (a.local) return <LocalChip key={a.path} name={a.name} size={a.size} path={a.local} />;
          const url = urls[a.path];
          if (/^image\//.test(a.mime)) {
            const openGallery = () => {
              const images = items
                .filter((x) => /^image\//.test(x.mime) && urls[x.path])
                .map((x) => ({ url: urls[x.path], alt: x.name }));
              openLightbox(url, a.name, images);
            };
            return url
              ? <button key={a.path} type="button" onClick={openGallery} className="block cursor-zoom-in"><img src={url} alt={a.name} className="max-h-44 rounded-lg border border-default object-cover" /></button>
              : <Chip key={a.path} a={a} />;
          }
          if (/^video\//.test(a.mime)) {
            return url
              ? <video key={a.path} src={url} controls className="max-h-56 max-w-full rounded-lg border border-default" />
              : <Chip key={a.path} a={a} />;
          }
          const textLike = langFromName(a.name, a.mime);
          return <Chip key={a.path} a={a} url={url} onPreview={textLike ? () => openPreview(a) : undefined} />;
        })}
      </div>
      {preview && <CodeViewerModal filename={preview.name} content={preview.content} language={preview.lang} onClose={() => setPreview(null)} />}
    </>
  );
}

const CHIP = 'flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-surface-3 border border-default text-[12px] text-creme-dim max-w-[240px]';

function Chip({ a, url, onPreview }: { a: Attachment; url?: string; onPreview?: () => void }) {
  return (
    <div className={CHIP}>
      <FileText size={14} className="shrink-0 text-creme-faint" />
      <span className="truncate">{a.name}</span>
      {a.size > 0 && <span className="text-creme-faint shrink-0">{formatSize(a.size)}</span>}
      {onPreview && (
        <button onClick={onPreview} title="Ver prévia" className="shrink-0 text-creme-faint hover:text-brand-bright ml-0.5"><Eye size={13} /></button>
      )}
      {url && <a href={url} target="_blank" rel="noreferrer" title="Baixar" className="shrink-0 text-creme-faint hover:text-creme"><Download size={12} /></a>}
    </div>
  );
}

function LocalChip({ name, size, path }: { name: string; size: number; path: string }) {
  const open = useContext(LocalPathContext);
  const label = (
    <>
      <HardDrive size={14} className="shrink-0 text-creme-faint" />
      <span className="min-w-0">
        <span className="block truncate">{name}</span>
        <span className="block text-[11px] text-creme-faint">{size > 0 && `${formatSize(size)} · `}no seu Mac</span>
      </span>
    </>
  );
  if (!open) return <div title={path} className={CHIP}>{label}</div>;
  return (
    <div className={`${CHIP} hover:border-brand/40 transition-colors`}>
      <button onClick={() => open(path, 'open')} title={`Abrir ${path}`} className="flex items-center gap-1.5 min-w-0 text-left hover:text-creme">{label}</button>
      {isMacApp() && (
        <button onClick={() => open(path, 'reveal')} aria-label={`Mostrar ${name} no Finder`} title="Mostrar no Finder" className="shrink-0 p-1 -mr-1 rounded text-creme-faint hover:text-creme"><FolderSearch size={14} /></button>
      )}
    </div>
  );
}
