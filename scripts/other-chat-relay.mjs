/**
 * O agente fala de outra conversa do Charles sem sair desta: consulta o andamento ou entrega
 * um pedido lá. A regra mora em src/lib/otherChat.ts (a chamada de voz usa a mesma); aqui
 * ela só vira ferramenta da execução, presa ao dono da conversa.
 */
import { makeMcpRelay } from './mcp-relay.mjs';

const SERVER = 'conversas';
/** Nome da ferramenta como o claude a vê. */
export const OTHER_CHAT_TOOL_NAME = `mcp__${SERVER}__outra_conversa`;

export const OTHER_CHAT_NOTE =
  '\n\nOUTRA CONVERSA: se o Charles perguntar por um trabalho, ou mandar fazer algo, que é de outra conversa do painel, ' +
  `use a ferramenta ${OTHER_CHAT_TOOL_NAME} em vez de procurar em arquivos, na memória ou de fazer você mesmo. ` +
  'Diga sempre em qual conversa consultou ou entregou; na dúvida entre duas, pergunte a ele.';

/** `mod` = src/lib/otherChat.ts compilado. ctx: { userId, currentId, currentTitle, canSend }. */
export function makeOtherChatRelay({ sb, mod }) {
  const { name, description, parameters } = mod.OTHER_CHAT_TOOL;
  return makeMcpRelay({
    name: SERVER,
    tool: { name, description, inputSchema: parameters },
    run: async (ctx, args) => (await mod.otherChat(sb, ctx, args ?? {})).text,
  });
}
