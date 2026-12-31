import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { transcriptFolder } from './transcript-folder.mjs';

const home = mkdtempSync(join(tmpdir(), 'transcript-'));
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function put(dir, n, lines, at) {
  const folder = join(home, '.claude/projects', dir);
  mkdirSync(folder, { recursive: true });
  const file = join(folder, `${id(n)}.jsonl`);
  writeFileSync(file, lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n'));
  if (at) utimesSync(file, at, at);
}

describe('pasta do transcript', () => {
  it('conversa que mudou de pasta: vale a última', async () => {
    put('-a', 1, [{ cwd: '/a' }, { cwd: '/b c' }, { type: 'last-prompt' }]);
    expect(await transcriptFolder(id(1), home)).toBe('/b c');
  });
  it('ignora linha pela metade e "cwd" que veio dentro de uma resposta', async () => {
    put('-a', 2, [{ cwd: '/a' }, { type: 'user', toolUseResult: { cwd: '/outra' } }, '{"cwd":"/cort']);
    expect(await transcriptFolder(id(2), home)).toBe('/a');
  });
  it('mesmo id em duas pastas: o transcript mais recente', async () => {
    put('-novo', 3, [{ cwd: '/novo' }], 2_000);
    put('-velho', 3, [{ cwd: '/velho' }], 1_000);
    expect(await transcriptFolder(id(3), home)).toBe('/novo');
  });
  it('sem transcript, sem pasta ou id que não é uuid: null', async () => {
    put('-a', 4, [{ type: 'user' }]);
    expect(await Promise.all([id(9), id(4), null, `../-a/${id(1)}`].map((s) => transcriptFolder(s, home)))).toEqual([null, null, null, null]);
    expect(await transcriptFolder(id(1), '/nao/existe')).toBe(null);
  });
});
