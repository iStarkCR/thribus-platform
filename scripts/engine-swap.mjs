/**
 * Troca automática de motor (regras puras, testáveis fora da ponte).
 *
 * Plano sem limite → o outro motor responde, só naquela mensagem. A escolha da conversa
 * não muda: quando o plano renova, a próxima mensagem volta sozinha pro modelo escolhido.
 */
import { isGptModel } from './codex-engine.mjs';

const TO_GPT = { opus: 'gpt-6.3-astra', fable: 'gpt-6.3-astra', sonnet: 'gpt-6.1-terra', haiku: 'gpt-6-luna' };
const TO_CLAUDE = { 'gpt-6.3-astra': 'opus', 'gpt-6.1-terra': 'sonnet', 'gpt-6-luna': 'haiku' };
const family = (model) => /opus|fable|sonnet|haiku/.exec(String(model || ''))?.[0] ?? null;

// `@gpt …` / `@claude …` no começo da mensagem: só ela vai pro outro motor, a escolha da
// conversa não muda.
const MENTION = /^\s*@(gpt|claude)\b[\s,:]*/i;
export const engineMention = (body) => MENTION.exec(String(body ?? ''))?.[1].toLowerCase() ?? null;
export const stripMention = (body) => String(body ?? '').replace(MENTION, '');

/**
 * O GPT não alcança tudo; o que falta ele escreve num bloco ```claude. Vira um cartão de
 * confirmação do painel: o Claude tem acesso total, então nada passa sem o clique e sem o
 * pedido inteiro à vista.
 */
export function offerClaude(text, { claudeOut = false } = {}) {
  return String(text ?? '').replace(/```claude[ \t]*\n([\s\S]*?)```/g, (_, raw) => {
    const task = raw.trim().slice(0, 4000);
    if (!task) return '';
    if (claudeOut) return `**Fica pro Claude, quando o limite renovar:** ${task}`;
    return `\`\`\`confirm\n${JSON.stringify({ action: 'Passar pro Claude', detail: task, confirm: `@claude ${task}`, cancel: 'Não precisa passar pro Claude.' })}\n\`\`\``;
  }).trim();
}

export const engineOfModel = (model) => (isGptModel(model) ? 'gpt' : 'claude');
export const swapModel = (model) => (isGptModel(model) ? TO_CLAUDE[model] : TO_GPT[family(model)]) ?? null;

const SCOPE_BY_TYPE = { seven_day_opus: 'claude:opus', seven_day_sonnet: 'claude:sonnet', seven_day_overage_included: 'claude:fable' };

/**
 * Erro do CLI do claude é limite do plano? → { scope, resetsAt } ou null.
 * `info` = último rate_limit_event da execução. O texto decide (429 passageiro do servidor
 * não é limite do plano); o evento só diz qual limite e quando renova.
 */
export function claudeLimit(text, info = null) {
  const m = /you['’]ve (?:hit|reached) your ([^·\n]*?)limit|out of (?:usage|extra usage|usage credits)/i.exec(String(text || ''));
  if (!m || /fast/i.test(m[1] || '')) return null;
  const rejected = info?.status === 'rejected' ? info : null;
  const named = family((m[1] || '').toLowerCase());
  return {
    scope: SCOPE_BY_TYPE[rejected?.rateLimitType] ?? (named ? `claude:${named}` : 'claude'),
    resetsAt: rejected?.resetsAt ? rejected.resetsAt * 1000 : null,
  };
}

const HOLD_MS = 300_000; // sem horário de renovação conhecido: tenta de novo em 5min

/** Quem está sem limite agora. Só em memória: no boot a sonda de limites preenche de novo. */
export function makeLimitBook(now = Date.now) {
  const scopes = new Map(); // 'gpt' | 'claude' | 'claude:<família>' → { until, resetsAt, failedAt }
  const live = (scope) => {
    const s = scopes.get(scope);
    if (s && s.until <= now()) scopes.delete(scope);
    return scopes.get(scope) ?? null;
  };
  const put = (scope, resetsAt, failedAt) => scopes.set(scope, { until: resetsAt ?? now() + HOLD_MS, resetsAt, failedAt });
  return {
    /** Uma execução bateu no limite. */
    hit(scope, resetsAt = null) { put(scope, resetsAt, now()); },
    /** Leitura periódica do plano (linha de cortex_brain_limits). */
    sync(engine, row, exhausted = row?.overall_status === 'rejected') {
      const before = scopes.get(engine);
      if (exhausted) {
        const resets = [['five_h_status', 'five_h_reset'], ['seven_d_status', 'seven_d_reset']]
          .filter(([status, reset]) => row[status] === 'rejected' && row[reset]).map(([, reset]) => Date.parse(row[reset]));
        put(engine, resets.length ? Math.max(...resets) : before?.resetsAt ?? null, before?.failedAt ?? 0);
      } else if (before && now() - before.failedAt >= HOLD_MS) {
        // Falha recente vale mais que a leitura, que pode estar atrasada.
        scopes.delete(engine);
      }
    },
    /** null = dá pra usar; senão { until, resetsAt } (resetsAt null = horário desconhecido). */
    out(model) {
      const engine = engineOfModel(model);
      return live(engine) ?? (engine === 'claude' ? live(`claude:${family(model)}`) : null);
    },
  };
}

const NAMES = { claude: 'Claude', gpt: 'GPT' };

export function whenLabel(ms, now = Date.now()) {
  const d = new Date(ms);
  const time = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === new Date(now).toDateString()) return `às ${time}`;
  return `${d.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '')} às ${time}`;
}
const back = (o, now) => (o?.resetsAt ? ` (volta ${whenLabel(o.resetsAt, now)})` : '');

/** Texto do erro quando não há pra quem passar. */
export function limitMessage(engine, own, other, now = Date.now()) {
  const from = `O limite do plano ${NAMES[engine]} esgotou${back(own, now)}.`;
  const rest = engine === 'gpt' ? 'claude' : 'gpt';
  return other ? `${from} O do ${NAMES[rest]} também${back(other, now)}. Reenvie quando um deles renovar.` : `${from} Reenvie depois da renovação.`;
}

// O que um motor fez vai pro outro provedor: segredo que apareceu num comando não pode ir junto.
export const redact = (s) => String(s ?? '')
  .replace(/\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi, '$1 ***')
  .replace(/\b(?:eyJ[\w-]{8,}(?:\.[\w-]+)*|(?:sk|sb|pk|rk|gh[pousr]|xox[abprs]|EAA)[-_]?[\w-]{16,}|AKIA\w{12,}|\$aact_\S+)/g, '***')
  .replace(/((?:pass(?:word|wd)?|senha|secret|token|api[-_]?key|service[-_]?role[-_]?key|apikey)["']?\s*[=:]\s*)(["']?)[^\s"'&]+\2/gi, '$1***')
  .replace(/(:\/\/[^\s:/@]+:)[^\s@]+@/g, '$1***@')
  .replace(/\b[a-f0-9]{32,}\b/gi, '***');

const MAX_STEPS = 40;
const MAX_PARTIAL = 6000;

/**
 * Aviso pro motor que assume. `steps` = [{ label, detail }] do que o anterior executou NESTA
 * mensagem; saída de ferramenta não vai (pode ter dado de cliente ou segredo).
 */
export function swapNote({ from, resetsAt = null, steps = [], partial = '', now = Date.now() }) {
  const name = NAMES[from];
  const head = `[SISTEMA — o plano do ${name} está sem limite${resetsAt ? ` até ${whenLabel(resetsAt, now).replace(/^às /, '')}` : ''}, então você responde esta mensagem no lugar dele.` +
    (from === 'claude' ? ' O que você não alcança fica pra quando o Claude renovar: diga isso em vez de sugerir trocar o modelo.' : '');
  const done = soFar(steps, partial);
  if (!done) return `${head}]\n\n`;
  return `${head}\nEle parou NO MEIO desta mensagem. ${CARE}${done}]\n\n`;
}
const CARE = 'Continue de onde parou: confira o estado antes de refazer e não repita ação com efeito externo.';
function soFar(steps, partial) {
  const text = redact(partial).trim();
  const kept = steps.slice(-MAX_STEPS);
  const done = kept.map((s) => `- ${s.label}${s.detail ? `: ${redact(s.detail)}` : ''}`).join('\n');
  return (done ? `\nO que já foi executado${steps.length > kept.length ? ` (últimos ${kept.length} de ${steps.length} passos)` : ''}:\n${done}` : '') +
    (text ? `\nO que já tinha sido escrito (a sua resposta SUBSTITUI este texto, então precisa valer sozinha):\n${text.slice(-MAX_PARTIAL)}` : '');
}

// Demanda não tem ninguém esperando na tela: sem limite, ela volta pra fila com este motivo
// no campo de erro do card. O prefixo é o que diz, ao retomar, que ela parou no meio.
const PAUSED = 'Limite do plano';
export const wasPaused = (error) => String(error ?? '').startsWith(PAUSED);
export function pauseLabel({ engine, takeover = false, resetsAt = null, now = Date.now() }) {
  const other = engine === 'gpt' ? 'claude' : 'gpt';
  return `${PAUSED} ${NAMES[engine]}: ${takeover ? `o ${NAMES[other]} assume` : `continua ${resetsAt ? whenLabel(resetsAt, now) : 'quando renovar'}`}`;
}

/** Aviso pra quem retoma a demanda. `from` = motor que esgotou, se quem retoma é o outro. */
export function pauseNote({ from = null, steps = [], partial = '' }) {
  const done = soFar(steps, partial);
  const head = `[SISTEMA — ${from ? `o plano do ${NAMES[from]} está sem limite, então você faz esta demanda no lugar dele.` : 'esta demanda tinha parado no limite do plano e agora continua com você.'}` +
    (from === 'claude' ? ' O que você não alcança, deixe escrito como pendência.' : '');
  return `${head}${done ? ` ${CARE}${done}` : ''}]\n\n`;
}
