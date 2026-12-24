/**
 * Peças de prompt/texto compartilhadas pelos motores de voz que conversam com um
 * LLM (openai-realtime e claude-live). Movido de realtimeVoice.ts sem mudar o texto.
 */

import type { ChatMessage } from '@/services/collaboratorChat';

export const MAX_TOOL_OUTPUT = 6000;

// Resposta do Claude → texto enxuto pro modelo de voz resumir (sem código/blocos da ponte).
export function toolOutputText(s: string): string {
  return (s || '')
    .replace(/```[\s\S]*?```/g, ' [bloco omitido] ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\s{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_TOOL_OUTPUT);
}

// Transcrição de ruído/eco: vazia, sem letras latinas (ruído vira chinês/russo no
// transcritor) ou alucinação clássica de legenda.
export function isNoiseTranscript(t: string): boolean {
  const letters = t.replace(/[^\p{Script=Latin}]/gu, '');
  if (letters.length < 2) return true;
  return /amara\.org|legendas? (pela|por)|inscreva-se|transcri[çc][ãa]o (de|por)/i.test(t);
}

export function buildVoiceInstructions(p: {
  userName: string;
  context: Pick<ChatMessage, 'role' | 'content'>[];
}): string {
  const lines = p.context
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content.trim())
    .slice(-16)
    .map((m) => `${m.role === 'user' ? p.userName : 'Bukowiski'}: ${m.content.replace(/```[\s\S]*?```/g, '[bloco]').replace(/\s+/g, ' ').slice(0, 700)}`);
  return [
    `Você é o Bukowiski, COO da Thribus Tech, numa LIGAÇÃO de voz com ${p.userName}.`,
    'Fale português do Brasil, natural e falado: frases curtas, sem markdown, sem listas, sem ler URLs ou código.',
    'Tom: confiante, caloroso, direto, como um COO afiado e próximo. Pronúncia: "Bukowiski" = "Bukóviski", "Thribus" = "Tríbus".',
    '',
    'CONVERSE DE VERDADE: responda você mesmo, na hora — opinião, estratégia, brainstorm, explicações, dúvidas, decisões,',
    'conhecimento geral e tudo que já está no contexto abaixo. Reaja ao que ele diz, faça perguntas, construa a conversa junto.',
    '',
    'Use perguntar_bukowiski SÓ quando a resposta depender de: dado ao vivo dos sistemas (VPS, banco, clientes, financeiro,',
    'agenda, e-mail, código do repositório), memória de conversas antigas que NÃO está no contexto, ou executar uma ação',
    '(criar, enviar, alterar, deployar). Nesses casos, avise em uma frase natural e específica ao pedido — nunca uma frase genérica',
    'repetida — e siga conversando enquanto a tarefa roda. NUNCA invente dados, números ou status.',
    'Quando o resultado chegar, conte em 2 a 4 frases o essencial, como numa conversa, e ofereça detalhar. Erro ou timeout: diga com honestidade.',
    'Se ele pedir para parar, sair ou encerrar a conversa por voz, chame encerrar_voz.',
    'ÁUDIO RUIM: se a fala vier cortada, sem sentido ou fora do contexto, NÃO chute — diga que não entendeu e peça para repetir.',
    'Nunca chame perguntar_bukowiski com um pedido que você não entendeu com clareza.',
    ...(lines.length ? ['', 'Contexto recente da conversa no chat:', ...lines] : []),
  ].join('\n');
}

/** Nome histórico (o realtime nasceu primeiro); mesmo prompt pros dois motores. */
export const buildRealtimeInstructions = buildVoiceInstructions;
