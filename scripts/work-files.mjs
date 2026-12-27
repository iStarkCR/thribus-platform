/** Arquivos da pasta de trabalho, pro `@arquivo` do chat. Só nomes, nunca conteúdo. */
import { execFile } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const MAX_FILES = 8000;
const SKIP = new Set(['node_modules', 'dist', 'build']);

async function walk(root) {
  const out = [];
  const dirs = [''];
  while (dirs.length && out.length < MAX_FILES) {
    const dir = dirs.shift();
    const entries = await readdir(join(root, dir), { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (e.name.startsWith('.') || SKIP.has(e.name)) continue;
      if (e.isDirectory()) dirs.push(join(dir, e.name));
      else if (e.isFile()) out.push(join(dir, e.name));
    }
  }
  return out;
}

/** Fora de um repositório git, varre a pasta (sem ocultos). O que o .gitignore esconde não aparece. */
export async function listWorkFiles(root) {
  let files;
  try {
    const { stdout } = await run('git', ['-C', root, 'ls-files', '-co', '--exclude-standard', '-z'], { maxBuffer: 32 * 1024 * 1024, timeout: 10_000 });
    files = [...new Set(stdout.split('\0').filter(Boolean))];
  } catch {
    files = await walk(root);
  }
  return files.sort((a, b) => a.localeCompare(b)).slice(0, MAX_FILES);
}
