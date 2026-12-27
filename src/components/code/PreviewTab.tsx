import { useEffect, useState } from 'react';
import { AppWindow, Camera, ExternalLink, Loader2, Play, Square } from 'lucide-react';
import { btn, btnMain, CodeEmpty, CodeError, CodeLoading } from '@/components/code/CodeStates';
import { useCodeRequest } from '@/hooks/useCodeRequest';
import { isMacApp, openPreviewWindow } from '@/lib/native';
import { askCode } from '@/services/codeWork';

export function PreviewTab({ sessionId }: { sessionId: string }) {
  const { data, error, reload } = useCodeRequest(sessionId, () => askCode(sessionId, 'preview_status', {}));
  const [busy, setBusy] = useState<'start' | 'shot' | 'stop' | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const [path, setPath] = useState('/');
  const [image, setImage] = useState<string | null>(null);
  const url = data?.url ?? null;
  const mac = isMacApp();
  // Mantém o projeto no ar enquanto a aba está aberta (parado, a ponte derruba em 45 min).
  useEffect(() => {
    if (!url) return;
    const id = setInterval(() => void reload(true), 5 * 60_000);
    return () => clearInterval(id);
  }, [url, reload]);

  const run = async (what: 'start' | 'shot' | 'stop', job: () => Promise<unknown>) => {
    setBusy(what);
    setFail(null);
    try { await job(); } catch (e) { setFail((e as Error).message); }
    setBusy(null);
  };
  const shoot = async () => setImage((await askCode(sessionId, 'preview_shot', { path: path.startsWith('/') ? path : `/${path}` }, 45_000)).image);
  const start = () => run('start', async () => {
    const r = await askCode(sessionId, 'preview_start', {}, 75_000);
    await reload(true);
    if (mac) await openPreviewWindow(r.url);
    else await shoot();
  });
  const stop = () => run('stop', async () => { await askCode(sessionId, 'preview_stop', {}); setImage(null); await reload(true); });

  if (!data && !error) return <CodeLoading>Consultando a ponte…</CodeLoading>;
  return (
    <div className="flex-1 min-h-0 overflow-y-auto">
      {(fail || error) && <CodeError message={(fail ?? error)!} />}
      {!url && (
        <CodeEmpty>
          <p>Sobe o projeto desta conversa no Mac {mac ? 'e abre numa janela separada.' : 'e mostra uma captura da tela.'}</p>
          <button onClick={() => void start()} disabled={busy !== null} className={`${btnMain} mt-3`}>
            {busy === 'start' ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />} {busy === 'start' ? 'Subindo o projeto…' : 'Iniciar'}
          </button>
        </CodeEmpty>
      )}
      {url && (
        <div className="space-y-3 px-4 py-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex-1 min-w-[150px] font-mono text-[12.5px] text-creme-mute">{url}</span>
            {mac
              ? <button onClick={() => void run('start', () => openPreviewWindow(url))} className={btnMain}><AppWindow size={13} /> Abrir janela</button>
              : <a href={url} target="_blank" rel="noopener noreferrer" title="Só abre no Mac onde a ponte roda" className={btn}><ExternalLink size={13} /> Abrir neste Mac</a>}
            <button onClick={() => void stop()} disabled={busy !== null} className={btn}><Square size={12} /> Parar</button>
          </div>
          <form onSubmit={(e) => { e.preventDefault(); void run('shot', shoot); }} className="flex items-center gap-2">
            <input value={path} onChange={(e) => setPath(e.target.value)} aria-label="Página" className="flex-1 min-w-0 rounded-lg border border-default bg-surface-2 px-3 py-1.5 font-mono text-[16px] md:text-[12.5px] text-creme outline-none focus:border-brand" />
            <button type="submit" disabled={busy !== null} className={btn}>{busy === 'shot' ? <Loader2 size={13} className="animate-spin" /> : <Camera size={13} />} Capturar</button>
          </form>
          {image && <img src={image} alt={`Captura de ${path}`} className="w-full rounded-xl border border-default" />}
        </div>
      )}
    </div>
  );
}
