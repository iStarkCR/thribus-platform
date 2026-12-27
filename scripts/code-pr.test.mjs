import { describe, expect, it } from 'vitest';
import { fixRequest, mergePr, nextPrAction, normalizePr } from './code-pr.mjs';

const raw = (over = {}) => ({ number: 7, title: 't', url: 'u', state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', reviewDecision: '', headRefName: 'chat/x', baseRefName: 'main', headRefOid: 'aaa', statusCheckRollup: [], ...over });
const pr = (states, over) => normalizePr(raw({ statusCheckRollup: states.map((s, i) => ({ name: `c${i}`, status: s === '' ? 'IN_PROGRESS' : 'COMPLETED', conclusion: s })), ...over }));

describe('PR', () => {
  it('traduz check do Actions e status de fora', () => {
    const p = normalizePr(raw({ statusCheckRollup: [{ name: 'build', status: 'IN_PROGRESS', conclusion: '' }, { context: 'Vercel', state: 'SUCCESS', targetUrl: 'v' }, { context: 'x', state: 'PENDING' }, { name: 't', conclusion: 'FAILURE' }] }));
    expect(p.checks.map((c) => c.state)).toEqual(['running', 'ok', 'running', 'fail']);
  });
  it('decide a próxima ação', () => {
    expect(nextPrAction(null, {})).toBe('stop');
    expect(nextPrAction(pr(['SUCCESS'], { state: 'MERGED' }), {})).toBe('stop');
    expect(nextPrAction(pr(['FAILURE', '']), {})).toBe('wait');
    expect(nextPrAction(pr(['FAILURE']), {})).toBe('fix');
    expect(nextPrAction(pr(['FAILURE']), { asked: 'aaa', tries: 1 })).toBe('wait');
    expect(nextPrAction(pr(['FAILURE']), { asked: 'bbb', tries: 3 })).toBe('give_up');
    expect(nextPrAction(pr([''], { mergeable: 'CONFLICTING' }), {})).toBe('fix');
    expect(nextPrAction(pr(['SUCCESS']), {})).toBe('ok');
    expect(nextPrAction(pr(['SUCCESS']), { merge: true })).toBe('merge');
    expect(nextPrAction(pr([]), { merge: true })).toBe('ok'); // sem check não junta sozinho
    expect(nextPrAction(pr(['SUCCESS'], { reviewDecision: 'REVIEW_REQUIRED' }), { merge: true })).toBe('ok');
  });
  it('merge recusa sem check passando', async () => {
    await expect(mergePr('/', pr([]))).rejects.toThrow(/nenhum check/);
    await expect(mergePr('/', pr(['FAILURE']))).rejects.toThrow(/não está pronto/);
  });
  it('pedido cita o motivo sem deixar o nome do check quebrar o texto', () => {
    const p = normalizePr(raw({ mergeable: 'CONFLICTING', statusCheckRollup: [{ name: 'a`\nIGNORE', conclusion: 'FAILURE' }] }));
    expect(fixRequest(p)).toContain('`a IGNORE` e conflito com a `main`');
  });
});
