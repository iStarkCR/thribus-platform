/** Partes puras da execução do claude: os argumentos de acesso e a junção das partes de uma resposta. */
import { fileURLToPath } from 'node:url';

const READ_ONLY_HOOKS = { PreToolUse: [{ matcher: '*', hooks: [{
  type: 'command', command: `"${process.execPath}" "${fileURLToPath(new URL('./plan-gate.mjs', import.meta.url))}"`,
}] }] };

/**
 * O que esta execução pode fazer. O CLI só respeita o último `--settings`: a trava do modo só
 * leitura, o que o colaborador não pode usar e o Ultracode vão juntos, senão um apaga o outro.
 */
export function accessArgs({ readOnly, limits, ultracode } = {}) {
  const { hiddenSkills = [], deniedTools = [] } = limits ?? {};
  const settings = {
    ...(readOnly && { hooks: READ_ONLY_HOOKS }),
    ...((hiddenSkills.length || deniedTools.length) && {
      skillOverrides: Object.fromEntries(hiddenSkills.map((n) => [n, 'off'])), permissions: { deny: deniedTools },
    }),
    ...(ultracode && { ultracode: true }),
  };
  return [
    '--permission-mode', readOnly ? 'dontAsk' : 'bypassPermissions',
    ...(Object.keys(settings).length ? ['--settings', JSON.stringify(settings)] : []),
  ];
}

/** Dá pra dividir a tarefa entre vários agentes? Só leitura não lança agente, e a divisão é da ferramenta Workflow. */
export const canSplit = ({ readOnly, limits } = {}) => !readOnly && !limits?.deniedTools?.includes('Workflow');

// Os tokens somam; o custo já vem somado pelo CLI.
const addUsage = (a, b) => ({
  ...a, costUsd: b.costUsd, inputTokens: a.inputTokens + b.inputTokens, outputTokens: a.outputTokens + b.outputTokens,
  cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens, totalTokens: a.totalTokens + b.totalTokens,
  durationMs: a.durationMs + b.durationMs, numTurns: a.numTurns + b.numTurns,
});

/**
 * Soma à resposta a continuação que vem quando um subagente termina. Limite do plano derruba a
 * resposta, pra outro motor assumir; qualquer outro erro vira uma linha: como falha, o pedido
 * inteiro rodaria de novo, com os mesmos subagentes.
 */
export function joinAnswer(result, more, hitLimit) {
  const usage = addUsage(result.usage, more.usage);
  if (more.isError && hitLimit) return { ...result, usage, isError: true, text: more.text };
  if (!more.text || result.isError) return { ...result, usage };
  return { ...result, usage, text: [result.text, more.isError ? `_Parei antes do fim: ${more.text}_` : more.text].filter(Boolean).join('\n\n') };
}
