/**
 * O Claude passa uma tarefa pro GPT no meio do próprio turno.
 *
 * A ponte sobe um servidor MCP só em 127.0.0.1 e dá a cada execução do claude um token que
 * morre com ela. É a ponte (e não o claude) que roda o Codex: ela tem a fila de 1 turno por
 * vez que o login do ChatGPT exige e sabe de quem é a conversa. Execução sem token não
 * enxerga a ferramenta.
 */
import { makeMcpRelay } from './mcp-relay.mjs';

const TOOL = {
  name: 'pedir',
  description:
    'Passa uma tarefa pro GPT e espera a resposta. Use pra GERAR ou EDITAR IMAGEM (post, banner, criativo, ' +
    'ilustração, foto) e quando uma segunda opinião de outro modelo ajudar. Ele lê a pasta de trabalho, mas não ' +
    'edita nada, não tem rede nem acesso a banco e servidores, e não vê esta conversa: escreva um pedido completo.',
  inputSchema: {
    type: 'object',
    properties: {
      tarefa: {
        type: 'string',
        description: 'Pedido autossuficiente. Imagem: diga o que mostrar, formato (quadrado, retrato 4:5, paisagem 16:9), estilo, cores em hex e o texto exato, se houver. Uma imagem por pedido.',
      },
      imagens: { type: 'array', items: { type: 'string' }, description: 'Caminhos locais de imagens de referência ou pra editar.' },
    },
    required: ['tarefa'],
  },
};
/** Nome da ferramenta como o claude a vê. */
export const GPT_TOOL = `mcp__gpt__${TOOL.name}`;

/** `ask(ctx, { task, images }, signal)` → texto da resposta. */
export const makeGptRelay = ({ ask }) => makeMcpRelay({
  name: 'gpt',
  tool: TOOL,
  run(ctx, args, signal) {
    const task = typeof args?.tarefa === 'string' ? args.tarefa.trim() : '';
    if (!task) throw new Error('faltou a tarefa');
    return ask(ctx, { task, images: Array.isArray(args.imagens) ? args.imagens.map(String) : [] }, signal);
  },
});
