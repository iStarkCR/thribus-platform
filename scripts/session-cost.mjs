/**
 * Custo de UMA execução do claude.
 *
 * Desde a 2.1.277 o `total_cost_usd` de quem retoma uma conversa vem somado com tudo que ela
 * já gastou (o total fica na linha `cost-state` do transcript). Lançado direto, cada mensagem
 * cobraria a conversa inteira de novo.
 */
import { closeSync, existsSync, fstatSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';

const MARK = '"type":"cost-state"';
const TAIL_BYTES = 256 * 1024;

export const isCumulative = (version) => {
  const [major = 0, minor = 0, patch = 0] = String(version ?? '').split('.').map(Number);
  return major > 2 || (major === 2 && (minor > 1 || (minor === 1 && patch >= 277)));
};

function lastTotal(text) {
  const at = text.lastIndexOf(MARK);
  if (at < 0) return null;
  const line = text.slice(text.lastIndexOf('\n', at) + 1).split('\n', 1)[0];
  try { return Number(JSON.parse(line).totalCostUSD) || 0; } catch { return null; }
}

function tailOf(file) {
  const fd = openSync(file, 'r');
  try {
    const { size } = fstatSync(fd);
    const buf = Buffer.alloc(Math.min(size, TAIL_BYTES));
    readSync(fd, buf, 0, buf.length, size - buf.length);
    return buf.toString('utf8');
  } finally { closeSync(fd); }
}

/** Quanto a conversa já tinha gasto antes desta execução (0 se nenhum motor novo passou por ela). */
export function spentBefore(sessionId, home) {
  if (!sessionId) return 0;
  const root = join(home, '.claude', 'projects');
  try {
    const [file] = readdirSync(root).map((d) => join(root, d, `${sessionId}.jsonl`)).filter((f) => existsSync(f))
      .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
    if (!file) return 0;
    return lastTotal(tailOf(file)) ?? lastTotal(readFileSync(file, 'utf8')) ?? 0; // o total é gravado no fim de cada execução
  } catch { return 0; }
}
