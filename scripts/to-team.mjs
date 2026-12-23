/**
 * Tarefa do chat que vai pro time no meio (textos e regras puras).
 *
 * O claude que está rodando NÃO para: ele só troca de dono (chat → demanda) e segue até o
 * fim na mesma sessão. Quem ganha uma cópia da sessão é o chat, na mensagem seguinte.
 * O vínculo fica em meta da mensagem: { type:'sent_to_demands', demand_id, moved_session }.
 */
const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();

/** Título e descrição da demanda. A descrição só é usada se ela recomeçar do zero. */
export function demandText({ body, reply = null, recent = [] }) {
  const title = (String(body || '').split('\n').map(oneLine).find(Boolean) || 'Tarefa do chat').slice(0, 100);
  const lines = recent.map((m) => `${m.who}: ${oneLine(m.text).slice(0, 1500)}`).filter((l) => !l.endsWith(': '));
  const description =
    String(body || '') +
    (reply ? `\n\n[O Charles estava respondendo a: "${reply}"]` : '') +
    (lines.length ? `\n\n---\nContexto recente da conversa de onde saiu este pedido:\n${lines.join('\n')}` : '');
  return { title, description };
}

/** Aviso pro chat enquanto a tarefa segue em segundo plano. */
export const runningNote = (title) =>
  `[SISTEMA — a tarefa "${title}", que você fazia nesta conversa, foi pro quadro de demandas e CONTINUA rodando em ` +
  'segundo plano, por outra cópia sua. Não continue nem refaça ela aqui; o resultado volta nesta conversa. ' +
  'Atenda só a mensagem abaixo.]\n\n';

/** Retomada da demanda depois de um reinício da ponte ou de "Rodar de novo". */
export const resumeNote = (title) =>
  `[SISTEMA — a tarefa "${title}" veio do chat, roda agora como demanda do quadro e foi interrompida. Retome de onde ` +
  'parou: confira o que já foi feito antes de refazer, não repita ação com efeito externo, e conclua. Entregue o ' +
  'resultado completo.]';

/** Só dá pra passar com o claude já rodando numa sessão conhecida, em conversa do painel. */
export function canMove({ requested, engine, source, sessionId }) {
  if (!requested) return 'no';
  if (engine !== 'claude' || source !== 'panel') return 'unavailable';
  return sessionId ? 'yes' : 'wait';
}
