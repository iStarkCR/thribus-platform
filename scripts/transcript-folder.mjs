/** Pasta em que uma conversa do Claude Code rodou por último, lida do transcript dela neste Mac. */
import { readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const SESSION_ID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i; // o id vem do banco e vira nome de arquivo

/** A conversa pode mudar de pasta no meio: vale a última. null sem transcript (o Claude Code apaga os antigos). */
export async function transcriptFolder(claudeSessionId, home = homedir()) {
  if (!SESSION_ID.test(claudeSessionId ?? '')) return null;
  const root = join(home, '.claude', 'projects');
  const found = [];
  for (const dir of await readdir(root).catch(() => [])) {
    const file = join(root, dir, `${claudeSessionId}.jsonl`);
    const st = await stat(file).catch(() => null);
    if (st) found.push({ file, at: st.mtimeMs });
  }
  const [last] = found.sort((a, b) => b.at - a.at);
  if (!last) return null;
  const lines = (await readFile(last.file, 'utf8')).split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"cwd"')) continue;
    try {
      const { cwd } = JSON.parse(lines[i]);
      if (typeof cwd === 'string' && cwd) return cwd;
    } catch { /* linha pela metade: o Claude Code ainda está gravando */ }
  }
  return null;
}
