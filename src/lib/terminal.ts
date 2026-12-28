import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';

/** Terminal com a fonte do painel e as cores de `box`. */
export function newTerminal(box: HTMLElement, rows?: number): Terminal {
  const css = getComputedStyle(box);
  return new Terminal({
    fontFamily: '"JetBrains Mono", Menlo, monospace', fontSize: 12.5, cursorBlink: true, scrollback: 5000, ...(rows && { rows }),
    theme: { background: css.backgroundColor, foreground: css.color, cursor: css.color },
  });
}
