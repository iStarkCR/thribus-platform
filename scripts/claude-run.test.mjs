import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { accessArgs, canSplit, joinAnswer } from './claude-run.mjs';

const settings = (args) => args.filter((a, i) => args[i - 1] === '--settings').map((s) => JSON.parse(s));
const limits = { hiddenSkills: ['meta-api'], deniedTools: ['Workflow'] };

describe('o que a execução pode fazer', () => {
  it('só leitura com ferramenta desligada: um --settings só, com a trava e o bloqueio', () => {
    const args = accessArgs({ readOnly: true, limits });
    const [only, ...others] = settings(args);
    expect(others).toEqual([]);
    expect(args.slice(0, 2)).toEqual(['--permission-mode', 'dontAsk']);
    expect(only.permissions).toEqual({ deny: ['Workflow'] });
    expect(only.skillOverrides).toEqual({ 'meta-api': 'off' });
    const [{ matcher, hooks: [{ type, command }] }] = only.hooks.PreToolUse;
    expect([matcher, type]).toEqual(['*', 'command']);
    expect(existsSync(/"([^"]+plan-gate\.mjs)"$/.exec(command)[1])).toBe(true);
  });
  it('só leitura sem bloqueio leva só a trava; bloqueio sem só leitura não leva trava', () => {
    expect(Object.keys(settings(accessArgs({ readOnly: true, limits: { hiddenSkills: [], deniedTools: [] } }))[0])).toEqual(['hooks']);
    expect(accessArgs({ limits })).toEqual(['--permission-mode', 'bypassPermissions', '--settings', '{"skillOverrides":{"meta-api":"off"},"permissions":{"deny":["Workflow"]}}']);
  });
  it('Ultracode vai junto dos bloqueios; em só leitura ou sem a ferramenta, não tem como', () => {
    expect(settings(accessArgs({ ultracode: true }))).toEqual([{ ultracode: true }]);
    expect(settings(accessArgs({ ultracode: true, limits: { ...limits, deniedTools: ['WebSearch'] } }))).toEqual([
      { skillOverrides: { 'meta-api': 'off' }, permissions: { deny: ['WebSearch'] }, ultracode: true },
    ]);
    expect([canSplit({}), canSplit({ limits: { deniedTools: [] } }), canSplit({ readOnly: true }), canSplit({ limits })]).toEqual([true, true, false, false]);
  });
  it('execução comum não leva --settings', () => {
    expect(accessArgs({ limits: { hiddenSkills: [], deniedTools: [] } })).toEqual(['--permission-mode', 'bypassPermissions']);
    expect(accessArgs({})).toEqual(['--permission-mode', 'bypassPermissions']);
  });
});

describe('continuação da resposta', () => {
  const usage = (n) => ({ costUsd: n, inputTokens: n, outputTokens: n, cacheReadTokens: n, totalTokens: 2 * n, durationMs: n, numTurns: 1, model: 'm' });
  const first = { isError: false, text: 'Lancei.', sessionId: 'S', usage: usage(1) };
  it('soma o texto e os tokens; o custo é o último', () => {
    expect(joinAnswer(first, { isError: false, text: 'Acabou.', usage: usage(5) }, null))
      .toEqual({ ...first, text: 'Lancei.\n\nAcabou.', usage: { ...usage(6), costUsd: 5, totalTokens: 12, numTurns: 2 } });
    expect(joinAnswer(first, { isError: false, text: '', usage: usage(1) }, null).text).toBe('Lancei.');
  });
  it('limite do plano vira erro, pra outro motor assumir', () => {
    expect(joinAnswer(first, { isError: true, text: "You've hit your session limit", usage: usage(1) }, { scope: 'claude' }))
      .toMatchObject({ isError: true, text: "You've hit your session limit", sessionId: 'S' });
  });
  it('outro erro aparece no texto e a resposta continua valendo', () => {
    expect(joinAnswer(first, { isError: true, text: 'API Error: 500', usage: usage(1) }, null))
      .toMatchObject({ isError: false, text: 'Lancei.\n\n_Parei antes do fim: API Error: 500_' });
  });
  it('erro que já estava lá não é encoberto', () => {
    const failed = { ...first, isError: true, text: 'quebrou' };
    expect(joinAnswer(failed, { isError: false, text: 'Acabou.', usage: usage(1) }, null)).toMatchObject({ isError: true, text: 'quebrou' });
  });
});
