import { describe, expect, it } from 'vitest';
import { commentsMessage, parsePatch } from './diff';

const PATCH = `diff --git a/a.ts b/a.ts
index 1..2 100644
--- a/a.ts
+++ b/a.ts
@@ -3,3 +3,3 @@ function x() {
 igual
--- sai
+++ entra
 fim
\\ No newline at end of file
@@ -20 +20,2 @@
 z
+w
`;

describe('diff', () => {
  it('numera as linhas dos dois lados, inclusive as que parecem cabeçalho', () => {
    expect(parsePatch(PATCH).map((l) => [l.kind, l.old, l.now, l.text])).toEqual([
      ['hunk', null, null, 'function x() {'], ['ctx', 3, 3, 'igual'], ['del', 4, null, '-- sai'], ['add', null, 4, '++ entra'], ['ctx', 5, 5, 'fim'],
      ['hunk', null, null, ''], ['ctx', 20, 20, 'z'], ['add', null, 21, 'w'],
    ]);
    expect(parsePatch('Binary files differ')).toEqual([]);
  });
  it('junta os comentários em ordem', () => {
    const c = (path: string, line: number) => ({ id: path + line, path, line, removed: false, code: 'x', text: ` t${line} ` });
    const m = commentsMessage([c('b.ts', 2), c('a.ts', 9), c('a.ts', 1)]);
    expect(m.match(/\*\*(.*?)\*\*/g)).toEqual(['**a.ts:1**', '**a.ts:9**', '**b.ts:2**']);
    expect(m.endsWith('t2')).toBe(true);
  });
});
