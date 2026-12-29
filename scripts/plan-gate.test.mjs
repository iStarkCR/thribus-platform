import { describe, expect, it } from 'vitest';
import { allows, readOnlyBash } from './plan-gate.mjs';

describe('plan-gate', () => {
  it.each([
    'ls -la', 'cat a.txt | head -20', 'grep -rn "a|b" src', "git log --oneline -5 && git diff HEAD~1", 'git -C "/tmp/x y" status',
    'find . -name "*.ts" 2>/dev/null | wc -l', 'rg foo src 2>&1 | sort -u', 'git branch -a', 'git stash list', 'cd src; ls',
  ])('lê: %s', (c) => expect(readOnlyBash(c)).toBe(true));
  it.each([
    'rm a.txt', 'ls; rm a', 'ls && rm a', 'ls | xargs rm', 'ls\nrm a', 'ls & rm a', 'echo oi > a.txt', 'echo oi >> a', 'cat a 2> b',
    'echo $(rm a)', 'echo `rm a`', 'echo "$(rm a)"', 'echo "`rm a`"', 'cat <(rm a)', 'find . -delete', 'find . -del\\ete', 'find . -d"elete"',
    'find . {-delete,-print}', 'find . ${x:--delete}', 'find . "$X"', 'find . -exec rm {} +', 'rg --pre ./x.sh a', 'sort -o a b', 'sort -uo a b',
    'sort --output=a b', 'tree -o a', 'git push', 'git checkout .', 'git branch nova', 'git -c core.pager=x log', 'git diff --output=a',
    'git grep -Ovi x', 'git stash', 'git remote add a b', 'sed -i s/a/b/ x', 'node -e 1', 'FOO=1 rm a', 'curl -X POST x', 'npm test', '', 'echo "a',
    'uniq a b', 'date 010100002030', 'ls >&2 rm', "awk 'BEGIN{system(\"rm a\")}'",
  ])('barra: %s', (c) => expect(readOnlyBash(c)).toBe(false));
  it('ferramentas: só leitura e a pergunta', () => {
    for (const t of ['Read', 'Grep', 'WebFetch', 'Skill', 'mcp__charles__perguntar', 'mcp__conversas__outra_conversa', 'mcp__cal__list_events', 'mcp__x__get-page']) expect(allows(t)).toBe(true);
    for (const t of ['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'mcp__gpt__pedir', 'mcp__cal__create_event', 'mcp__x__get_or_create', 'mcp__db__execute_sql', 'CronCreate', 'Inventada']) expect(allows(t)).toBe(false);
    expect(allows('Bash', { command: 'ls', run_in_background: true })).toBe(false);
    expect(allows('Agent', { prompt: 'x' })).toBe(true);
    expect(allows('Agent', { isolation: 'worktree' })).toBe(false);
  });
});
