/** Comando de terminal citado na resposta: copia, roda no app do Mac com a saída embaixo ou, fora dele, pede pro agente rodar. */
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Check, Copy, CornerDownLeft, Loader2, Play, RotateCcw, Square, SquareTerminal, X, type LucideIcon } from 'lucide-react';
import { CommandScope, RUN_ROWS, closeRun, holdBlock, outputOf, showRun, startRun, stopRun, useCommandRuns, type CommandRun } from '@/hooks/useCommandRuns';
import { isMacApp, isMainWindow } from '@/lib/native';
import { outputMessage } from '@/lib/shellCommand';

const small = 'inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2 min-h-[30px] [@media(hover:none)]:min-h-[40px] text-[12px] font-semibold text-creme-mute hover:text-creme hover:bg-surface-hover disabled:opacity-50 transition-colors';

function Action({ icon: Icon, label, onClick, disabled }: { icon: LucideIcon; label: string; onClick: () => void; disabled?: boolean }) {
  return <button type="button" onClick={onClick} disabled={disabled} className={small}><Icon size={13} /> {label}</button>;
}

export function CommandBlock({ command, text, nth, onAction }: {
  command: string;
  /** O bloco como veio, com os comentários. */
  text: string;
  /** Quantas vezes o mesmo comando já apareceu antes nesta resposta. */
  nth: number;
  onAction?: (t: string) => void;
}) {
  const scope = useContext(CommandScope);
  const key = `${scope}/${nth}/${command}`;
  const run = useCommandRuns((s) => s.runs[key]);
  const [copied, setCopied] = useState(false);
  const running = run !== undefined && isRunning(run);
  useEffect(() => (scope ? holdBlock(key) : undefined), [scope, key]);
  const here = scope !== null && isMacApp() && isMainWindow();
  const start = () => {
    (document.activeElement as HTMLElement | null)?.blur(); // o teclado vai pro comando quando ele abrir
    startRun(key, command);
  };
  const copy = () => {
    navigator.clipboard?.writeText(command).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }).catch(() => {});
  };
  return (
    <div className="my-2 overflow-hidden rounded-lg border border-default bg-surface-3/50">
      <div className="flex flex-wrap items-start justify-end gap-x-2 gap-y-1 py-1.5 pl-3.5 pr-1.5">
        <code className="min-w-[min(100%,16rem)] flex-1 py-1.5 font-mono text-[12.5px] leading-[1.55] text-creme whitespace-pre-wrap [overflow-wrap:anywhere]">{text.trim()}</code>
        <div className="flex">
          {here && <Action icon={run && !running ? RotateCcw : Play} label={run && !running ? 'Rodar de novo' : 'Rodar'} onClick={start} disabled={running} />}
          {!here && onAction && <Action icon={Play} label="Pedir para rodar" onClick={() => onAction(`Rode este comando e me diga o resultado:\n\n${command}`)} />}
          <Action icon={copied ? Check : Copy} label={copied ? 'Copiado' : 'Copiar'} onClick={copy} />
        </div>
      </div>
      {run && <Output key={run.id} runKey={key} run={run} onAction={onAction} />}
    </div>
  );
}

/** Envolve o texto de uma mensagem e diz aos blocos de qual conversa eles são. */
export function CommandArea({ scope, onAction, children }: { scope: string | null; onAction?: (t: string) => void; children: ReactNode }) {
  useEffect(() => (scope ? holdBlock(scope) : undefined), [scope]);
  return <CommandScope.Provider value={scope}>{children}{scope && <LostRuns scope={scope} onAction={onAction} />}</CommandScope.Provider>;
}

/**
 * Comandos que perderam o lugar na tela: o texto muda quando a resposta termina, e a mensagem parcial
 * some quando a tarefa vai pro time. Continuam aqui, com Parar e Fechar. `scope` é a mensagem ou a conversa.
 */
export function LostRuns({ scope, onAction }: { scope: string; onAction?: (t: string) => void }) {
  const [ready, setReady] = useState(false); // os blocos se apresentam ao montar; antes disso todos pareceriam sumidos
  useEffect(() => setReady(true), []);
  const lost = useCommandRuns(useShallow(({ runs, blocks }) => Object.keys(runs).filter((k) => {
    const message = k.split('/', 2).join('/');
    return k.startsWith(`${scope}/`) && !blocks[k] && (message === scope || !blocks[message]);
  })));
  return ready && lost.map((key) => <LostRun key={key} runKey={key} onAction={onAction} />);
}

function LostRun({ runKey, onAction }: { runKey: string; onAction?: (t: string) => void }) {
  const run = useCommandRuns((s) => s.runs[runKey]);
  if (!run) return null;
  return (
    <div className="my-2 overflow-hidden rounded-lg border border-default bg-surface-3/50">
      <code className="block px-3.5 py-2.5 font-mono text-[12.5px] leading-[1.55] text-creme whitespace-pre-wrap [overflow-wrap:anywhere]">{run.command}</code>
      <Output key={run.id} runKey={runKey} run={run} onAction={onAction} />
    </div>
  );
}

const isRunning = (run: CommandRun) => run.code === null && !run.error;

function Output({ runKey, run, onAction }: { runKey: string; run: CommandRun; onAction?: (t: string) => void }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [line, setLine] = useState(0);
  // De layout: na saída, ainda dá pra saber se a pessoa estava digitando aqui.
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const leave = showRun(runKey, box);
    setLine((box.querySelector('.xterm-screen')?.clientHeight ?? 0) / RUN_ROWS);
    return leave;
  }, [runKey]);
  const { code, error, rows, cwd, stopped } = run;
  const running = isRunning(run);
  const status = error ? `Não rodou: ${error}` : running ? 'Rodando' : code === 0 ? 'Terminou' : stopped ? 'Parado' : `Terminou com erro (código ${code})`;
  return (
    <div className="border-t border-default bg-surface-0 text-creme">
      <div className={rows && !error ? 'px-3.5 py-2.5' : 'h-0 overflow-hidden px-3.5'}>
        <div ref={boxRef} className="overflow-hidden bg-surface-0 text-creme" style={{ height: line ? rows * line : undefined }} />
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-default py-1 pl-3.5 pr-1.5 text-[12px]">
        <span role="status" className={`inline-flex items-center gap-1.5 font-semibold ${running || (stopped && code !== 0) ? 'text-creme-mute' : code === 0 ? 'text-semantic-green' : 'text-semantic-red'}`}>
          {running ? <Loader2 size={13} className="animate-spin" /> : code === 0 ? <Check size={13} /> : <X size={13} />} {status}
        </span>
        {cwd !== null && <span className="flex min-w-0 flex-1 items-center gap-1 text-creme-faint" title={cwd}><SquareTerminal size={12} className="shrink-0" /> <span className="truncate font-mono text-[11.5px]">{cwd.split('/').pop()}</span></span>}
        <div className="ml-auto flex">
          {running && <Action icon={Square} label={stopped ? 'Parando' : 'Parar'} disabled={stopped || cwd === null} onClick={() => stopRun(runKey)} />}
          {code !== null && onAction && <Action icon={CornerDownLeft} label="Enviar saída" onClick={() => onAction(outputMessage(run.command, outputOf(runKey), code === 0 ? 'terminou sem erro' : stopped ? 'parei antes do fim' : `deu erro (código ${code})`))} />}
          {!running && <Action icon={X} label="Fechar" onClick={() => closeRun(runKey)} />}
        </div>
      </div>
    </div>
  );
}
