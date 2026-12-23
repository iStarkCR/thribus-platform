import { useEffect, useState } from 'react';
import { Download, ImageOff } from 'lucide-react';
import { attachmentUrl } from '@/services/collaboratorChat';
import { useAppStore } from '@/hooks/useAppStore';

/** Imagem gerada pelo GPT: fica no bucket privado, então a URL é assinada na hora. */
export function GeneratedImage({ path, alt }: { path: string; alt: string }) {
  const openLightbox = useAppStore((s) => s.openLightbox);
  const addToast = useAppStore((s) => s.addToast);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let on = true;
    setUrl(null);
    setFailed(false);
    attachmentUrl(path)
      .then((u) => { if (on) { if (u) setUrl(u); else setFailed(true); } })
      .catch(() => { if (on) setFailed(true); });
    return () => { on = false; };
  }, [path]);

  // Assina de novo no clique: a URL vale 1h e a conversa pode estar aberta há mais tempo.
  const open = async () => { const u = (await attachmentUrl(path)) ?? url; if (u) openLightbox(u, alt); };
  const download = async () => {
    try {
      const u = await attachmentUrl(path);
      const res = u ? await fetch(u) : null;
      if (!res?.ok) throw new Error('sem acesso');
      const href = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = href;
      a.download = path.split('/').pop() ?? 'imagem.png';
      a.click();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch {
      addToast('Não deu pra baixar a imagem', 'red');
    }
  };

  if (failed) {
    return (
      <div className="my-2 flex w-fit items-center gap-1.5 rounded-lg border border-default bg-surface-3 px-2.5 py-2 text-[12px] text-creme-mute">
        <ImageOff size={14} className="shrink-0 text-creme-faint" /> Imagem indisponível
      </div>
    );
  }
  if (!url) return <div role="status" aria-label="Carregando imagem" className="my-2 h-72 w-72 max-w-full animate-pulse rounded-xl border border-default bg-surface-2" />;
  return (
    <div className="my-2 w-fit max-w-full">
      <button type="button" onClick={open} title="Ampliar" className="block cursor-zoom-in">
        <img src={url} alt={alt} onError={() => setFailed(true)} className="max-h-[420px] max-w-full rounded-xl border border-default bg-surface-2 object-contain" />
      </button>
      <button type="button" onClick={download} className="mt-1.5 inline-flex h-7 items-center gap-1.5 rounded-lg border border-default px-2 text-[12px] text-creme-mute transition-colors hover:bg-surface-hover hover:text-creme">
        <Download size={13} /> Baixar
      </button>
    </div>
  );
}
