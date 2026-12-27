import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isCumulative, spentBefore } from './session-cost.mjs';

const line = (usd) => JSON.stringify({ type: 'cost-state', sessionId: 's', totalCostUSD: usd });

describe('custo por execução', () => {
  const home = mkdtempSync(join(tmpdir(), 'cost-'));
  const dir = join(home, '.claude/projects/-x');
  mkdirSync(dir, { recursive: true });
  const put = (id, lines) => writeFileSync(join(dir, `${id}.jsonl`), `${lines.join('\n')}\n`);

  it('usa o último total gravado', () => {
    put('a', [line(0.06), '{"type":"user"}', line(0.12), '{"type":"last-prompt"}']);
    expect(spentBefore('a', home)).toBe(0.12);
  });
  it('acha o total mesmo longe do fim', () => {
    put('b', [line(0.5), JSON.stringify({ type: 'user', x: 'á'.repeat(400_000) })]);
    expect(spentBefore('b', home)).toBe(0.5);
  });
  it('conversa nova, só do motor antigo ou sem arquivo: zero', () => {
    put('c', ['{"type":"user"}']);
    expect([spentBefore('c', home), spentBefore('nada', home), spentBefore(null, home), spentBefore('a', '/nao/existe')]).toEqual([0, 0, 0, 0]);
  });
  it('só os motores novos acumulam', () => {
    expect(['2.1.201', '2.1.276', '2.1.277', '2.1.358', '2.2.0', '3.0.1', undefined].map(isCumulative))
      .toEqual([false, false, true, true, true, true, false]);
  });
});
