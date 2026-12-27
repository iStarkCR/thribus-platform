import { createContext } from 'react';

export type OpenPath = (path: string, how: 'open' | 'reveal') => void;

/** Quem abre um caminho do Mac citado na resposta. null = o caminho aparece só como texto. */
export const LocalPathContext = createContext<OpenPath | null>(null);

/** Falso na conversa que não tem painel de código próprio: abrir lá mostraria o arquivo de outra conversa. */
export const HasCodePanel = createContext(true);

const MAX_LENGTH = 1024; // limite do macOS; também segura o custo das regex em texto hostil
const LINE = /(?::(\d{1,7})(?:[:-]\d{1,7})?|#L(\d{1,7})(?:C\d{1,7})?(?:-L?\d{1,7}(?:C\d{1,7})?)?)$/;
// Aspas, glob, shell, esquema de URL (`:`), caractere invisível e `..`: nada disso é um caminho claro.
const NOT_PATH = /["'`<>|{}$;&\\*?:\p{Cc}\p{Cf}]|(?:^|\/)\.\.(?:\/|$)/u;
const ABSOLUTE = /^(?:~|\/Users|\/Volumes)\/\S/;
const RELATIVE = /^[\p{L}\p{N}_.][\p{L}\p{M}\p{N}_.@+=,~#%-]*(?:\/[\p{L}\p{M}\p{N}_.@+=,~#%-]+)+$/u;
const EXTENSION = /\.(?=\w*[a-z])\w{1,12}$/i;
const SITE_WITHOUT_SCHEME = /^[^./][^./]*\.[^/]*\//; // thribus.com/pagina.html

/** Separa o `:12`, `:12:5` ou `#L12` do fim. */
export function splitLine(text: string): { path: string; line?: number } {
  const m = text.length <= MAX_LENGTH ? LINE.exec(text) : null;
  return m ? { path: text.slice(0, m.index), line: Number(m[1] ?? m[2]) } : { path: text };
}

// `~/bin/publica.sh prod`, `/Users/c/x --flag`, `/Users/c/a.md /Users/c/b.md`
function isCommand(path: string): boolean {
  if (/\s(?:--?[a-z]|~?\/)/i.test(path)) return true;
  const [first, ...rest] = path.slice(path.lastIndexOf('/') + 1).split(/\s+/);
  return rest.length > 0 && EXTENSION.test(first);
}

/** Código inline que só pode ser um caminho. Na dúvida, não. */
export function isPathCode(code: string): boolean {
  if (code.length > MAX_LENGTH) return false;
  const { path } = splitLine(code.trim());
  if (NOT_PATH.test(path)) return false;
  if (ABSOLUTE.test(path)) return !isCommand(path);
  return RELATIVE.test(path) && EXTENSION.test(path) && !SITE_WITHOUT_SCHEME.test(path);
}

/** Destino de `[x](destino)`: aqui o autor já disse que é arquivo, então basta não ser outra coisa. */
export function isPathLink(target: string): boolean {
  if (target.length > MAX_LENGTH) return false;
  const { path } = splitLine(target);
  if (NOT_PATH.test(path)) return false;
  if (ABSOLUTE.test(path)) return true;
  return !/^[/#@~\s]/.test(path) && !SITE_WITHOUT_SCHEME.test(path) && (path.includes('/') || EXTENSION.test(path));
}
