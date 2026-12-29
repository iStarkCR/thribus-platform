/**
 * Trava de só leitura (modo plano e conversa lateral). Roda como hook PreToolUse do claude.
 *
 * O `--permission-mode plan` do CLI não basta: no modo -p ele barra Write/Edit mas executa
 * `rm` pelo Bash. Aqui só passa o que está na lista. A ponte usa junto do modo `dontAsk`,
 * que nega o que ninguém liberou: se este arquivo falhar, a edição continua barrada.
 */
import { fileURLToPath } from 'node:url';

const TOOLS = new Set([
  'Read', 'Grep', 'Glob', 'LS', 'NotebookRead', 'WebSearch', 'WebFetch', 'TodoWrite', 'ToolSearch', 'Skill',
  'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet', 'mcp__charles__perguntar', 'mcp__conversas__outra_conversa', // nesses modos ela só consulta
]);
const MCP_READ = /^mcp__.+__(get|list|search|read|find|fetch)([_-]|$)/i;
const MCP_WRITE = /(create|update|delete|remove|write|send|set|insert|post|publish|upsert|execute|run)/i;

const PLAIN = new Set(['ls', 'cat', 'head', 'tail', 'wc', 'grep', 'egrep', 'fgrep', 'pwd', 'echo', 'stat', 'du', 'df', 'which', 'cut', 'tr', 'jq', 'diff', 'basename', 'dirname', 'realpath', 'true', 'cd']);
const GIT = new Set(['status', 'log', 'show', 'diff', 'ls-files', 'ls-tree', 'blame', 'rev-parse', 'grep', 'shortlog', 'describe', 'cat-file']);

/** Linha de comando → lista de comandos (cada um uma lista de palavras), ou null se tem algo que não dá pra garantir. */
export function parseCommands(line) {
  const cmds = [[]];
  let word = null;
  const end = () => { if (word !== null) cmds.at(-1).push(word); word = null; };
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "'") {
      const j = line.indexOf("'", i + 1);
      if (j < 0) return null;
      word = (word ?? '') + line.slice(i + 1, j);
      i = j;
    } else if (c === '"') {
      word ??= '';
      for (i++; line[i] !== '"'; i++) {
        if (i >= line.length || line[i] === '`' || line[i] === '$') return null;
        if (line[i] === '\\') i++;
        word += line[i] ?? '';
      }
    } else if (c === '\\') {
      i++;
      if (i >= line.length || line[i] === '\n') return null;
      word = (word ?? '') + line[i];
    } else if (c === ' ' || c === '\t') end();
    else if (c === '|' || c === ';' || c === '\n' || c === '&') {
      const two = line[i + 1] === c;
      if (c === '&' && !two) return null; // segundo plano
      if (c === '|' && line[i + 1] === '&') return null;
      end();
      cmds.push([]);
      if (two) i++;
    } else if (c === '>') { // só o descarte de erros
      const m = /^>(&1|\s*\/dev\/null)(?=[\s|;&]|$)/.exec(line.slice(i));
      if (!m || (word !== null && word !== '2' && word !== '1')) return null;
      word = null;
      i += m[0].length - 1;
    } else if ('<$`(){}!#'.includes(c)) return null;
    else word = (word ?? '') + c;
  }
  end();
  return cmds.filter((x) => x.length);
}

function gitReads(args) {
  let a = args;
  while (a[0] === '-C' || a[0] === '--no-pager') a = a.slice(a[0] === '-C' ? 2 : 1);
  const [sub, ...rest] = a;
  if (sub === 'branch') return rest.every((x) => ['-a', '-r', '-v', '-vv', '--list', '--show-current', '--all'].includes(x));
  if (sub === 'remote') return rest.every((x) => x === '-v');
  if (sub === 'worktree' || sub === 'stash') return rest[0] === 'list';
  if (!GIT.has(sub)) return false;
  return !rest.some((x) => /^--(output|open-files-in-pager|ext-diff|textconv|filters)/.test(x) || (sub === 'grep' && /^-\w*O/.test(x)));
}

function reads([cmd, ...args]) {
  if (PLAIN.has(cmd)) return true;
  if (cmd === 'git') return gitReads(args);
  if (cmd === 'find') return !args.some((a) => /^-(exec|ok|delete|fprint|fls)/.test(a));
  if (cmd === 'rg') return !args.some((a) => /^--(pre|hostname-bin)/.test(a));
  if (cmd === 'sort' || cmd === 'tree') return !args.some((a) => /^-\w*o/.test(a) || /^--(o|compress)/.test(a));
  if (cmd === 'date') return args.every((a) => a.startsWith('+') || a === '-u');
  return false;
}

export function readOnlyBash(command) {
  const cmds = parseCommands(String(command ?? ''));
  return Boolean(cmds?.length) && cmds.every(reads);
}

export function allows(tool, input = {}) {
  if (tool === 'Bash') return !input.run_in_background && readOnlyBash(input.command);
  if (tool === 'Task' || tool === 'Agent') return !input.isolation; // os passos do subagente passam por aqui também
  return TOOLS.has(tool) || (MCP_READ.test(tool) && !MCP_WRITE.test(tool.split('__').at(-1)));
}

const DENIED =
  'Só leitura: esta execução não edita, não executa nem envia nada. Use Read, Grep, Glob ou comando de leitura simples ' +
  '(ls, cat, grep, git log, git diff). O que precisar mudar entra como passo na sua resposta.';

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  const e = JSON.parse(raw);
  const ok = allows(e.tool_name, e.tool_input ?? {});
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: ok ? 'allow' : 'deny', permissionDecisionReason: ok ? 'leitura' : DENIED },
  }));
}
