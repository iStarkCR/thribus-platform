import { useEffect, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { CodeError, CodeLoading } from '@/components/code/CodeStates';
import { useCodeRequest } from '@/hooks/useCodeRequest';
import { openTerminal } from '@/lib/native';
import { askCode } from '@/services/codeWork';

/** Shell de verdade na pasta da conversa. Só existe no app do Mac. */
export function TerminalTab({ sessionId }: { sessionId: string }) {
  const { data, error, reload } = useCodeRequest(sessionId, () => askCode(sessionId, 'info', {}));
  if (error) return <CodeError message={error} onRetry={() => void reload()} />;
  if (!data) return <CodeLoading>Achando a pasta…</CodeLoading>;
  return <Shell key={data.cwd} cwd={data.cwd} />;
}

function Shell({ cwd }: { cwd: string }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const css = getComputedStyle(box);
    const term = new Terminal({ fontFamily: '"JetBrains Mono", Menlo, monospace', fontSize: 12.5, cursorBlink: true, scrollback: 5000, theme: { background: css.backgroundColor, foreground: css.color, cursor: css.color } });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(box);
    fit.fit();
    let gone = false;
    let shell: Awaited<ReturnType<typeof openTerminal>> | null = null;
    openTerminal(cwd, term.cols, term.rows, (d) => term.write(d), () => { if (!gone) term.write('\r\n[sessão encerrada]\r\n'); })
      .then((s) => {
        if (gone) { s.close(); return; }
        shell = s;
        s.resize(term.cols, term.rows);
        term.focus();
      })
      .catch((e) => { if (!gone) setError(String((e as Error).message ?? e)); });
    const typed = term.onData((d) => shell?.write(d));
    const sized = term.onResize(({ cols, rows }) => shell?.resize(cols, rows));
    const watch = new ResizeObserver(() => { if (box.clientWidth) fit.fit(); });
    watch.observe(box);
    return () => { gone = true; watch.disconnect(); typed.dispose(); sized.dispose(); shell?.close(); term.dispose(); };
  }, [cwd]);
  return (
    <div className="flex flex-1 min-h-0 flex-col">
      <div className="truncate border-b border-default px-4 py-2 font-mono text-[11.5px] text-creme-faint" title={cwd}>{cwd}</div>
      {error ? <CodeError message={error} /> : <div ref={boxRef} className="flex-1 min-h-0 overflow-hidden bg-surface-0 p-2 text-creme" />}
    </div>
  );
}
