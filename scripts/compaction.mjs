/**
 * Regras de compactação de conversa (puras, testáveis fora da ponte).
 *
 * Teto = o da própria conversa (slider do chat) ou o padrão do time (/cortex-brain).
 */
/** Janela ocupada no último passo, a partir do `usage` de uma mensagem do claude. */
export const contextSize = (u) =>
  (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.output_tokens || 0);

export const sessionLimit = (sess, teamLimit) => sess?.context_limit_override || teamLimit;
export const overLimit = (sess, teamLimit) => (sess?.context_tokens || 0) > sessionLimit(sess, teamLimit);

/**
 * Ainda precisa compactar? Avaliado com a linha RELIDA na hora de rodar: entre entrar na
 * fila e rodar, outra mensagem pode ter aberto uma sessão nova — compactar com a foto
 * antiga resumia a sessão velha e apagava a troca do meio (casos de 20 e 22/12/2026).
 */
export const shouldCompact = (sess, teamLimit) => Boolean(sess && (sess.compact_requested || overLimit(sess, teamLimit)));

/**
 * Corte do resumo: tudo a partir daqui NÃO está nele e volta como histórico no reinício.
 * Mensagem ainda sem resposta (na fila ou em execução) foi criada antes do resumo mas não
 * entrou nele, então o corte recua pra logo antes da mais antiga delas.
 */
export function summaryCutoff(oldestOpenCreatedAt, now = Date.now()) {
  const open = oldestOpenCreatedAt ? Date.parse(oldestOpenCreatedAt) : NaN;
  return new Date(Number.isFinite(open) && open < now ? open - 1 : now).toISOString();
}
