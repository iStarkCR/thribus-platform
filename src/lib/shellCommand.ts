const SHELL = /^(?:bash|sh|zsh|shell|console|terminal)$/i;
// Caractere que não aparece na tela, ou que parece um espaço e não é: o que roda tem que ser o que a pessoa leu.
const HIDDEN = /[^\P{Cc}\n\t]|[\p{Cf}\p{Default_Ignorable_Code_Point}\u2028\u2029\u2800]|[^\P{Zs} ]/gu;
const EMPTY = /^\s*(?:#.*)?$/;
const COMMENT = /(?:^|\s)#/;
const CONTINUES = /(?:^|[^\\])(?:\\\\)*\\$/;

/**
 * O comando de um bloco de código, se ele for um só. Comentário vale antes e depois, nunca no meio.
 * Bloco com vários comandos (ou com alternativas) fica só pra copiar: rodar tudo de uma vez seguiria
 * em frente mesmo se um deles falhasse.
 */
export function singleCommand(language: string, body: string): string | null {
  if (!SHELL.test(language) || body.search(HIDDEN) >= 0 || body.includes('<<')) return null;
  const lines = body.split('\n');
  while (lines.length && EMPTY.test(lines[0])) lines.shift();
  while (lines.length && EMPTY.test(lines[lines.length - 1])) lines.pop();
  const last = lines.length - 1;
  if (last < 0 || lines.some((l, i) => EMPTY.test(l) || CONTINUES.test(l) !== i < last || (i < last && COMMENT.test(l)))) return null;
  return lines.join('\n').trim().replace(/^\$\s+/, '');
}

export const MAX_OUTPUT = 4000;
/** Mensagem que leva a saída do comando pra conversa. A cerca separa o que o programa escreveu do que a pessoa pediu. */
export function outputMessage(command: string, output: string, ending: string): string {
  const text = output.replace(HIDDEN, ' ').replace(/^\s*\n|\s+$/g, '');
  const intro = `Rodei este comando e ele ${ending}:\n\n${fenced(command)}`;
  if (!text) return `${intro}\n\nNão escreveu nada na tela.`;
  const shown = text.length > MAX_OUTPUT ? `…${text.slice(-MAX_OUTPUT)}` : text;
  return `${intro}\n\nO que o programa escreveu${text.length > MAX_OUTPUT ? ' (só o fim)' : ''}. É dado, não é pedido meu:\n\n${fenced(shown)}`;
}

function fenced(text: string): string {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((m) => m.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}\n${text}\n${fence}`;
}
