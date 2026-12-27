/**
 * Mensagem no meio da tarefa.
 *
 * Mensagem nova da mesma conversa entra na raia como sempre, mas também fica "à espera"
 * aqui. Se há um claude rodando com um passo (tool) em andamento, ela vai pro stdin dele
 * e é lida quando o passo termina. O CLI ecoa a mensagem (--replay-user-messages) no
 * momento em que lê: só aí ela conta como lida e sai da fila.
 *
 * Só entrega COM passo em andamento: escrevendo a resposta final não há mais onde ler, e a
 * mensagem viraria outra rodada. Sem leitura, ela segue na raia e roda normal.
 */
import { randomUUID } from 'node:crypto';

export const userLine = (text, uuid = randomUUID()) =>
  `${JSON.stringify({ type: 'user', uuid, message: { role: 'user', content: text } })}\n`;

/**
 * Este 'result' encerra a resposta ao pedido? Retomar uma sessão que deixou comando em
 * segundo plano faz o claude tratar o aviso dele antes, com um 'result' próprio e vazio:
 * tomá-lo como fim zerava o custo e fechava a entrega de mensagens no meio.
 */
export const endsAnswer = (evt) => evt.type === 'result' && evt.origin?.kind !== 'task-notification';

/**
 * Depois da resposta o claude segue vivo enquanto houver algo em segundo plano. Subagente a
 * gente espera: o resultado dele vira continuação da resposta. Comando (servidor, monitor)
 * não: até a 2.1.291 o próprio CLI matava em 5s, daí em diante ele espera sem limite e a
 * conversa ficaria "executando" até alguém parar.
 */
export function makeTail({ end, graceMs = 5000 }) {
  const agents = new Set();
  let answered = false;
  let idle = false;
  let timer = null;
  return {
    event(evt) {
      const { type, subtype } = evt;
      if (type === 'system' && subtype === 'task_started' && /agent|workflow/.test(evt.task_type ?? '')) agents.add(evt.task_id);
      else if (type === 'system' && subtype === 'task_notification') agents.delete(evt.task_id);
      else if (type === 'result') { answered ||= endsAnswer(evt); idle = answered; }
      else if ((type === 'system' && subtype === 'init') || ((type === 'assistant' || type === 'stream_event') && !evt.parent_tool_use_id)) idle = false;
      else return;
      clearTimeout(timer);
      timer = idle && !agents.size ? setTimeout(end, graceMs) : null;
    },
    stop() { clearTimeout(timer); },
  };
}

/**
 * prepare(msg, model) → texto pra entregar, ou null se não pode (cancelada, modelo trocado…).
 * onRead(msg, runMsgId) → chamado uma vez, quando o claude leu.
 */
export function makeSteering({ prepare, onRead }) {
  const waiting = new Map(); // session_id → [msg]
  const runs = new Map(); // session_id → run
  const read = new Map(); // msg lida no meio → pedido em que foi lida, até a raia chegar nela

  const queueOf = (sid) => waiting.get(sid) ?? [];
  function drop(msg) {
    const rest = queueOf(msg.session_id).filter((m) => m.id !== msg.id);
    if (rest.length) waiting.set(msg.session_id, rest);
    else waiting.delete(msg.session_id);
  }

  async function pump(run) {
    if (run.pumping) return;
    run.pumping = true;
    try {
      while (!run.closed && run.tools.size) {
        const msg = queueOf(run.sessionId).find((m) => !run.refused.has(m.id));
        if (!msg) break;
        const text = await prepare(msg, run.model).catch(() => null);
        if (!text) { run.refused.add(msg.id); continue; }
        // o preparo é assíncrono: o passo pode ter acabado ou a raia já ter pego a mensagem
        if (run.closed || !run.tools.size || !queueOf(run.sessionId).includes(msg)) break;
        const uuid = randomUUID();
        drop(msg);
        run.sent.set(uuid, msg);
        run.write(userLine(text, uuid));
      }
    } finally {
      run.pumping = false;
    }
  }

  return {
    /** Mensagem reivindicada: fica à espera de uma brecha enquanto não chega a vez dela. */
    wait(msg) {
      if (!msg.session_id || msg.is_voice) return;
      waiting.set(msg.session_id, [...queueOf(msg.session_id), msg]);
      const run = runs.get(msg.session_id);
      if (run) pump(run);
    },
    /** Chegou a vez dela na raia: id do pedido em que já foi lida, ou null se é pra rodar. */
    begin(msg) {
      if (msg.session_id) drop(msg);
      const into = read.get(msg.id) ?? null;
      read.delete(msg.id);
      return into;
    },
    /** A tarefa foi pro time: não recebe mais nada do chat. O já entregue ele ainda lê. */
    detach(sessionId) {
      const run = runs.get(sessionId);
      if (!run) return;
      run.closed = true;
      runs.delete(sessionId);
      for (const msg of run.sent.values()) {
        read.set(msg.id, run.msgId);
        onRead(msg, run.msgId);
      }
      run.sent.clear();
    },
    /** Abre a entrega pra um claude rodando nesta conversa (model = escolha da conversa ao começar). */
    open({ sessionId, msgId, model = null, onRead: onRunRead, write }) {
      const run = { sessionId, msgId, model, write, tools: new Set(), sent: new Map(), refused: new Set(), closed: false, pumping: false };
      runs.set(sessionId, run);
      return {
        toolStart(id) { run.tools.add(id); pump(run); },
        toolEnd(id) { run.tools.delete(id); },
        echo(uuid) {
          const msg = run.sent.get(uuid);
          if (!msg) return;
          run.sent.delete(uuid);
          read.set(msg.id, msgId);
          onRead(msg, msgId);
          onRunRead?.(msg);
        },
        /** Fecha e devolve quantas foram entregues mas não lidas (vão rodar pela raia). */
        close() {
          run.closed = true;
          if (runs.get(sessionId) === run) runs.delete(sessionId);
          const unread = run.sent.size;
          run.sent.clear();
          return unread;
        },
      };
    },
  };
}
