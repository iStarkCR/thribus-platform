/**
 * Página interativa feita pela IA, isolada do resto: roda num iframe sem a origem da plataforma,
 * então não lê a sessão, não chama comando do app do Mac e não acessa a rede.
 *
 * Usa uma página própria (public/artifact-frame.html) em vez de `srcdoc`: a CSP do app do Mac
 * passaria pro iframe e bloquearia todo script. No app ela vem do site, porque o Tauri trata
 * qualquer endereço local como parte do app.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { CodeError, CodeLoading } from '@/components/code/CodeStates';
import { isTauri } from '@/lib/native';
import { SITE } from '@/services/connections';

const LOAD_MS = 8_000;

export function ArtifactFrame({ html, title, onRetry }: { html: string; title: string; onRetry: () => void }) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');

  // Layout effect: a moldura pode responder antes de um efeito comum rodar.
  useLayoutEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const frame = frameRef.current?.contentWindow;
      if (!frame || e.source !== frame || e.data?.artifact !== 'ready') return;
      frame.postMessage({ html }, '*'); // a origem do iframe é opaca: não há destino a informar
      setState('ready');
    };
    window.addEventListener('message', onMessage);
    const timer = setTimeout(() => setState((s) => (s === 'loading' ? 'failed' : s)), LOAD_MS);
    return () => { window.removeEventListener('message', onMessage); clearTimeout(timer); };
  }, [html]);

  return (
    <div className="relative flex-1 min-h-0">
      <iframe
        ref={frameRef}
        src={`${isTauri() ? SITE : ''}/artifact-frame.html`}
        title={title}
        sandbox="allow-scripts allow-forms"
        referrerPolicy="no-referrer"
        style={{ colorScheme: 'light' }}
        className="absolute inset-0 h-full w-full border-0 bg-white"
      />
      {state !== 'ready' && (
        <div className="absolute inset-0 bg-surface-1">
          {state === 'loading'
            ? <CodeLoading>Abrindo a página…</CodeLoading>
            : <CodeError message="A página não abriu. Confira a internet." onRetry={onRetry} />}
        </div>
      )}
    </div>
  );
}
