import { describe, expect, it } from 'vitest';
import { toReview } from './review';

describe('review', () => {
  it('ordena por gravidade e separa a linha do arquivo', () => {
    const r = toReview({ summary: ' ok ', findings: [{ severity: 'x', title: 'c' }, { severity: 'Crítico', title: 'a', file: 'src/a.ts:12' }, { severity: 'important', detail: 'b', file: 'b.ts', line: 3 }] });
    expect(r?.summary).toBe('ok');
    expect(r?.findings.map((f) => [f.severity, f.title, f.file, f.line])).toEqual([['critical', 'a', 'src/a.ts', 12], ['important', 'b', 'b.ts', 3], ['minor', 'c', null, null]]);
  });
  it('sem achado vale; o que não é revisão, não', () => {
    expect(toReview({ findings: [] })).toEqual({ summary: null, findings: [] });
    expect([null, {}, { findings: 'x' }, { findings: [{}] }].map(toReview)).toEqual([null, null, null, null]);
  });
});
