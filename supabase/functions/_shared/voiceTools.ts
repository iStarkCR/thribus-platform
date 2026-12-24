// Tools do modo voz — fonte única pros dois motores que conversam com um LLM:
//   - realtime-session (OpenAI Realtime: formato { type:'function', name, description, parameters })
//   - voice-claude     (Anthropic Messages API: formato { name, description, input_schema })
// Os nomes são contrato com o cliente (src/lib/voice/tools.ts) — não renomear sem mexer lá.

export interface VoiceToolDef {
  name: string;
  description: string;
  parameters: { type: 'object'; properties: Record<string, unknown>; required?: string[] };
}

export const VOICE_TOOLS: VoiceToolDef[] = [
  {
    name: 'perguntar_bukowiski',
    description:
      'Delega ao Bukowiski completo (Claude com acesso a sistemas, dados, memória, código, VPS, clientes, agenda, financeiro). ' +
      'Use SÓ quando precisar de dado ao vivo dos sistemas, memória antiga fora do contexto ou executar uma ação. ' +
      'NÃO use para conversa, opinião, estratégia, brainstorm, explicação ou o que já está no contexto — responda direto. ' +
      'Pode levar de segundos a minutos.',
    parameters: {
      type: 'object',
      properties: {
        pedido: {
          type: 'string',
          description: 'O pedido completo e autocontido, em PT-BR, com todo o contexto necessário da conversa (nomes, números, o que o usuário quer).',
        },
      },
      required: ['pedido'],
    },
  },
  {
    name: 'encerrar_voz',
    description: 'Encerra o modo voz quando o usuário pede para parar/sair/desligar a conversa por voz.',
    parameters: { type: 'object', properties: {} },
  },
];

/** Formato da OpenAI Realtime API (session.tools). */
export function toOpenAIRealtimeTools(tools: VoiceToolDef[] = VOICE_TOOLS) {
  return tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.parameters }));
}

/** Formato da Anthropic Messages API (tools). */
export function toAnthropicTools(tools: VoiceToolDef[] = VOICE_TOOLS) {
  return tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
}
