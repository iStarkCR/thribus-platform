/**
 * Regras e textos dos extras do chat: modo plano, conversa lateral, `/skill` e sugestão da
 * próxima mensagem.
 */

// Painel antigo manda o modo plano só no texto; os dois jeitos travam a edição.
export const isPlan = (msg) => msg.meta?.plan === true || /\[MODO PLANO:/.test(msg.content || '');

export const PLAN_NOTE =
  '\n\n[MODO PLANO — só leitura: qualquer edição, comando que altera algo ou envio é bloqueado. Investigue o que precisar ' +
  'e devolva o PLANO como resposta final: o objetivo em 1 frase, os passos em ordem com os arquivos/sistemas de cada um, ' +
  'os riscos e como conferir que deu certo. Não crie demanda e não tente executar: o Charles aprova pelo painel e aí você ' +
  'executa nesta mesma conversa.]';

export const SIDE_NOTE =
  '[CONVERSA LATERAL — o Charles abriu uma pergunta à parte. Você tem o contexto da conversa principal, mas ela segue por ' +
  'outra cópia sua: não continue nem refaça a tarefa de lá. Aqui é só leitura, sem demanda e sem ação. Responda direto e curto.]\n\n';

const SKILL_CMD = /^\s*\/([a-z0-9][\w-]*(?::[\w-]+)?)(?=\s|$)/i;

/** Mensagem que começa com `/slug` de skill que existe → aviso pra carregá-la; senão ''. */
export function skillNote(body, exists) {
  const slug = SKILL_CMD.exec(String(body ?? ''))?.[1];
  if (!slug || !exists(slug)) return '';
  return `[O Charles escolheu a skill "${slug}" no menu. Carregue-a com a ferramenta Skill (skill: "${slug}") antes de qualquer outra coisa e siga-a neste pedido.]\n\n`;
}

export const SUGGEST_NOTE =
  '\n\nPRÓXIMA MENSAGEM: termine a resposta com uma última linha <!--PROXIMA: texto-->, em que texto é o que o Charles ' +
  'provavelmente vai querer te dizer em seguida, na voz dele, com 2 a 12 palavras (ex.: <!--PROXIMA: pode publicar-->). ' +
  'O painel esconde a linha e oferece como sugestão. Sem um próximo passo natural, não escreva a linha.';

const MARK = '<!--PROXIMA:';
const LEFT = /\n?[ \t]*<!--PROXIMA:[\s\S]*?-->/g;

/**
 * Tira a sugestão do texto. Serve também pro texto ainda chegando (marcador pela metade). Resposta
 * em partes (o subagente terminou depois) pode trazer uma em cada: vale a do fim, as outras somem.
 */
export function splitSuggestion(text) {
  const { text: rest, suggestion } = lastSuggestion(text);
  return { text: rest.replace(LEFT, ''), suggestion };
}

function lastSuggestion(text) {
  const src = String(text ?? '').replace(/\n\s*<(!-?)?$/, ''); // o marcador começando a chegar
  const at = src.lastIndexOf('<!--');
  if (at < 0) return { text: src, suggestion: null };
  const tail = src.slice(at);
  if (MARK.startsWith(tail)) return { text: src.slice(0, at).trimEnd(), suggestion: null };
  if (!tail.startsWith(MARK)) return { text: src, suggestion: null };
  const end = tail.indexOf('-->');
  const rest = end < 0 ? '' : tail.slice(end + 3).trim();
  const suggestion = end < 0 ? '' : tail.slice(MARK.length, end).replace(/\s+/g, ' ').trim();
  return {
    text: [src.slice(0, at).trimEnd(), rest].filter(Boolean).join('\n\n'),
    suggestion: suggestion && suggestion.length <= 140 ? suggestion : null,
  };
}
