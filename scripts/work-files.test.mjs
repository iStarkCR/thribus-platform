import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { listWorkFiles } from './work-files.mjs';

function folder() {
  const dir = mkdtempSync(join(tmpdir(), 'work-files-'));
  mkdirSync(join(dir, 'src'));
  mkdirSync(join(dir, 'node_modules'));
  for (const f of ['src/ação nova.ts', 'a.md', '.env', 'node_modules/x.js']) writeFileSync(join(dir, f), 'x');
  return dir;
}

describe('work-files', () => {
  it('pasta comum: sem ocultos nem node_modules', async () => {
    expect(await listWorkFiles(folder())).toEqual(['a.md', 'src/ação nova.ts']);
  });
  it('repositório: respeita o .gitignore', async () => {
    const dir = folder();
    execFileSync('git', ['init', '-q', dir]);
    writeFileSync(join(dir, '.gitignore'), '.env\nnode_modules\n');
    expect(await listWorkFiles(dir)).toEqual(['.gitignore', 'a.md', 'src/ação nova.ts']);
  });
});
