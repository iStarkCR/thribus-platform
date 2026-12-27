/**
 * Pergunta no meio da tarefa: o claude chama a ferramenta, o painel mostra as opções e a
 * MESMA execução continua com a resposta. Sem resposta no prazo, ele segue com o resto.
 */
import { makeMcpRelay } from './mcp-relay.mjs';

const MAX_QUESTIONS = 4;
const MAX_OPTIONS = 6;

const TOOL = {
  name: 'perguntar',
  description:
    'Pergunta algo ao Charles NO MEIO da tarefa, com opções prontas, e espera a resposta sem encerrar o turno. ' +
    'Só pro ESSENCIAL: decisão que é dele e muda o que você faz a seguir (gastar ou mover dinheiro que ele não pediu, ' +
    'apagar algo sem volta, falar com cliente ou publicar algo que ele não pediu) ou informação que só ele tem. ' +
    'NÃO use pra confirmar o que ele já pediu (a não ser o item 5 de AUTONOMIA) nem pra escolha com padrão óbvio: decida, siga e diga o que assumiu. ' +
    'Antes de perguntar, faça tudo que não depende da resposta. Ele pode responder com texto livre, fora das opções.',
  inputSchema: {
    type: 'object',
    properties: {
      perguntas: {
        type: 'array', minItems: 1, maxItems: MAX_QUESTIONS,
        items: {
          type: 'object',
          properties: {
            pergunta: { type: 'string', description: 'A pergunta completa, entendível sem ler o resto da conversa.' },
            titulo: { type: 'string', description: 'Rótulo de 1 a 3 palavras.' },
            varias: { type: 'boolean', description: 'true se ele puder marcar mais de uma opção.' },
            opcoes: {
              type: 'array', minItems: 2, maxItems: MAX_OPTIONS,
              description: 'A recomendada vem primeiro.',
              items: {
                type: 'object',
                properties: { texto: { type: 'string' }, detalhe: { type: 'string', description: 'O que acontece se ele escolher esta.' } },
                required: ['texto'],
              },
            },
          },
          required: ['pergunta', 'opcoes'],
        },
      },
    },
    required: ['perguntas'],
  },
};
/** Nome da ferramenta como o claude a vê. */
export const ASK_TOOL = `mcp__charles__${TOOL.name}`;

export const ASK_NOTE =
  '\n\nPERGUNTA NO MEIO DA TAREFA: se falta algo essencial (veja AUTONOMIA) que só o Charles decide, use a ferramenta ' +
  `${ASK_TOOL} em vez de encerrar o turno com um bloco \`\`\`confirm ou com a pergunta no texto: ele responde e você ` +
  'segue na mesma execução. O bloco ```confirm fica pra quando a tarefa já acabou e a confirmação é sobre um próximo passo.';

const clean = (v, max) => String(v ?? '').trim().slice(0, max);

/** Argumentos da ferramenta → o que vai pro painel. */
export function toQuestions(args) {
  const list = (Array.isArray(args?.perguntas) ? args.perguntas : []).slice(0, MAX_QUESTIONS).map((q) => ({
    question: clean(q?.pergunta, 600),
    header: clean(q?.titulo, 40),
    multiSelect: q?.varias === true,
    options: (Array.isArray(q?.opcoes) ? q.opcoes : []).slice(0, MAX_OPTIONS)
      .map((o) => ({ label: clean(o?.texto ?? o, 120), description: clean(o?.detalhe, 300) }))
      .filter((o) => o.label),
  })).filter((q) => q.question);
  if (!list.length) throw new Error('faltou a pergunta');
  return list;
}

/** Resposta do painel → texto pro claude. */
export const answerText = (answers) =>
  `O Charles respondeu:\n${(answers ?? []).map((a) => `- ${a.question}\n  → ${a.answer}`).join('\n')}\n\nContinue a tarefa a partir disso.`;

const NO_ANSWER =
  'O Charles não respondeu a tempo. Não faça o que dependia dessa resposta: conclua todo o resto e, na resposta final, ' +
  'deixe a pergunta em aberto. Ele responde quando puder.';

const sleep = (ms, signal) => new Promise((resolve) => {
  if (signal.aborted) { resolve(); return; }
  const done = () => { clearTimeout(t); signal.removeEventListener('abort', done); resolve(); };
  const t = setTimeout(done, ms);
  signal.addEventListener('abort', done);
});

/**
 * ctx: { sessionId, messageId, userId, agentId, hold }. `hold.waiting` conta as perguntas
 * abertas: esperar o Charles não gasta o tempo máximo da tarefa.
 */
export function makeAskRelay({ sb, timeoutMs, pollMs = 1500 }) {
  return makeMcpRelay({
    name: 'charles',
    tool: TOOL,
    async run(ctx, args, signal) {
      const questions = toQuestions(args);
      const deadline = Date.now() + timeoutMs;
      const { data: row, error } = await sb.from('chat_questions').insert({
        session_id: ctx.sessionId, message_id: ctx.messageId, user_id: ctx.userId, agent_id: ctx.agentId,
        questions, expires_at: new Date(deadline).toISOString(),
      }).select('id').single();
      if (error) throw new Error(`Não consegui mostrar a pergunta no painel (${error.message}). Siga sem o que depende dela e pergunte na resposta final.`);
      const close = (status) => sb.from('chat_questions').update({ status }).eq('id', row.id).eq('status', 'pending').select('id');
      const read = async () => (await sb.from('chat_questions').select('status,answers').eq('id', row.id).maybeSingle()).data;
      ctx.hold.waiting += 1;
      try {
        while (Date.now() < deadline) {
          await sleep(Math.min(pollMs, Math.max(1, deadline - Date.now())), signal);
          if (signal.aborted) { await close('cancelled'); return ''; }
          const cur = await read();
          if (cur?.status === 'answered') return answerText(cur.answers);
          if (cur && cur.status !== 'pending') return NO_ANSWER;
        }
        const { data: closed } = await close('expired');
        if (closed?.length) return NO_ANSWER;
        const cur = await read(); // respondeu no último instante
        return cur?.status === 'answered' ? answerText(cur.answers) : NO_ANSWER;
      } finally {
        ctx.hold.waiting -= 1;
      }
    },
  });
}
