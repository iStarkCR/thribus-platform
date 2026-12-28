/** Comandos rodados pelo botão do chat. Ficam fora da tela: trocar de conversa não para o comando nem perde a saída. */
import { createContext } from 'react';
import { create } from 'zustand';
import { FitAddon } from '@xterm/addon-fit';
import type { Terminal } from '@xterm/xterm';
import { openTerminal, type TerminalHandle } from '@/lib/native';
import { MAX_OUTPUT } from '@/lib/shellCommand';
import { newTerminal } from '@/lib/terminal';
import { askCode } from '@/services/codeWork';

/** `sessão/mensagem` de onde o bloco está. null = ali não dá pra rodar, porque não se sabe a pasta. */
export const CommandScope = createContext<string | null>(null);

export const RUN_ROWS = 16;
const FORCE_STOP_MS = 3000;

export interface CommandRun {
  id: number;
  command: string;
  /** null = ainda não abriu. */
  cwd: string | null;
  /** null = rodando. */
  code: number | null;
  /** A pessoa mandou parar. */
  stopped: boolean;
  /** O comando nem chegou a rodar. */
  error: string | null;
  /** Linhas com texto, pra caixa crescer junto com a saída. */
  rows: number;
}
interface Screen { term: Terminal; fit: FitAddon; host: HTMLElement; shell: TerminalHandle | null; typing: boolean }

const screens = new Map<number, Screen>();
let lastId = 0;

interface State {
  runs: Record<string, CommandRun>;
  /** Blocos e mensagens na tela. Execução sem bloco aparece no fim da mensagem; sem mensagem, no fim da conversa. */
  blocks: Record<string, number>;
}
export const useCommandRuns = create<State>(() => ({ runs: {}, blocks: {} }));

const runOf = (key: string): CommandRun | undefined => useCommandRuns.getState().runs[key];
function patch(key: string, id: number, change: Partial<CommandRun>) {
  const run = runOf(key);
  if (run?.id === id) useCommandRuns.setState(({ runs }) => ({ runs: { ...runs, [key]: { ...run, ...change } } }));
}

/** Avisa que o bloco (`sessão/mensagem/…`) ou a mensagem (`sessão/mensagem`) está na tela. */
export function holdBlock(key: string): () => void {
  const count = (by: number) => useCommandRuns.setState(({ blocks }) => ({ blocks: { ...blocks, [key]: (blocks[key] ?? 0) + by } }));
  count(1);
  return () => count(-1);
}

export function startRun(key: string, command: string) {
  closeRun(key);
  const run: CommandRun = { id: ++lastId, command, cwd: null, code: null, stopped: false, error: null, rows: 1 };
  useCommandRuns.setState(({ runs }) => ({ runs: { ...runs, [key]: run } }));
}

function usedRows({ buffer: { active }, rows }: Terminal, running: boolean): number {
  if (active.type === 'alternate' || active.baseY > 0) return rows;
  let used = rows;
  while (used > 0 && !active.getLine(used - 1)?.translateToString(true).trim()) used--;
  return running ? Math.max(used, active.cursorY + 1) : used;
}

/** Põe a saída em `box`. Na primeira vez, é aqui que o comando começa: antes não se sabe a largura. */
export function showRun(key: string, box: HTMLElement): () => void {
  const run = runOf(key);
  if (!run) return () => {};
  let screen = screens.get(run.id);
  if (screen) box.append(screen.host);
  else {
    const term = newTerminal(box, RUN_ROWS);
    const fit = new FitAddon();
    const host = document.createElement('div');
    screen = { term, fit, host, shell: null, typing: false };
    screens.set(run.id, screen);
    box.append(host);
    term.loadAddon(fit);
    term.open(host);
    void launch(key, run, screen, box);
  }
  const shown = screen;
  const { term, fit, host } = shown;
  if (shown.typing && document.activeElement === document.body) term.focus(); // mudou de lugar no meio da digitação
  const resize = () => {
    const cols = box.clientWidth ? fit.proposeDimensions()?.cols : undefined;
    if (cols && cols !== term.cols) term.resize(cols, RUN_ROWS);
  };
  resize();
  const watch = new ResizeObserver(resize);
  watch.observe(box);
  return () => {
    watch.disconnect();
    if (host.parentElement !== box) return;
    shown.typing = host.contains(document.activeElement);
    host.remove();
  };
}

async function launch(key: string, { id, command }: CommandRun, screen: Screen, box: HTMLElement) {
  const { term } = screen;
  const measure = (running: boolean) => {
    const rows = usedRows(term, running);
    if (runOf(key)?.rows !== rows) patch(key, id, { rows });
  };
  term.onWriteParsed(() => measure(runOf(key)?.code === null));
  term.onData((d) => screen.shell?.write(d));
  term.onResize(({ cols, rows }) => { screen.shell?.resize(cols, rows); measure(runOf(key)?.code === null); });
  try {
    const { cwd } = await askCode(key.slice(0, key.indexOf('/')), 'info', {});
    if (!screens.has(id)) return;
    patch(key, id, { cwd });
    const shell = await openTerminal({
      cwd, command, cols: term.cols, rows: term.rows,
      onData: (d) => { if (screens.has(id)) term.write(d); },
      onExit: (code) => {
        if (!screens.has(id)) return;
        term.options.disableStdin = true;
        term.write('\x1b[?25l', () => { patch(key, id, { code }); measure(false); });
      },
    });
    if (!screens.has(id)) { shell.close(); return; }
    screen.shell = shell;
    shell.resize(term.cols, term.rows);
    // Quem já foi escrever em outro campo não pode ter o texto desviado pro programa.
    if (runOf(key)?.code === null && box.isConnected && document.activeElement === document.body) term.focus();
  } catch (e) {
    patch(key, id, { error: (e as Error).message });
  }
}

/** Ctrl+C, como no terminal. Se o programa ignorar, encerra. */
export function stopRun(key: string) {
  const run = runOf(key);
  const shell = run && screens.get(run.id)?.shell;
  if (!run || !shell) return;
  patch(key, run.id, { stopped: true });
  shell.write('\x03');
  setTimeout(() => { if (runOf(key)?.id === run.id && runOf(key)?.code === null) shell.close(); }, FORCE_STOP_MS);
}

/** Fecha a saída. O que ainda estiver rodando é encerrado. */
export function closeRun(key: string) {
  const run = runOf(key);
  if (!run) return;
  const screen = screens.get(run.id);
  screens.delete(run.id);
  screen?.shell?.close();
  screen?.term.dispose();
  screen?.host.remove();
  useCommandRuns.setState(({ runs: { [key]: _gone, ...runs } }) => ({ runs }));
}

/** Encerra e esquece as execuções de uma conversa ou de uma mensagem apagada. */
export function dropRuns(scope: string) {
  Object.keys(useCommandRuns.getState().runs).filter((k) => k.startsWith(`${scope}/`)).forEach(closeRun);
}

/** O fim da saída, sem o que o programa escreveu escondido. */
export function outputOf(key: string): string {
  const buffer = screens.get(runOf(key)?.id ?? 0)?.term.buffer.active;
  let text = '';
  for (let y = (buffer?.length ?? 0) - 1; y >= 0 && text.trim().length <= MAX_OUTPUT; y--) {
    const line = buffer!.getLine(y)!;
    let row = '';
    for (let x = 0; x < line.length; x++) {
      const cell = line.getCell(x)!;
      if (cell.getWidth()) row += cell.isInvisible() ? ' ' : cell.getChars() || ' ';
    }
    const wraps = buffer!.getLine(y + 1)?.isWrapped;
    text = (wraps ? row : `${row.trimEnd()}\n`) + text;
  }
  return text;
}
