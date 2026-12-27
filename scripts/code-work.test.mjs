import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { changes, checkpoint, ensureWorktree, fileDiff, isSecret, readText, restore, restorePlan, summarize, sweepWorktrees, writeText } from './code-work.mjs';

const S = 'abcd1234-0000-4000-8000-000000000000';
let base, repo, wt;
const g = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const put = (dir, f, t) => { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), t); };
const get = (dir, f) => readFileSync(join(dir, f), 'utf8');

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'code work ')));
  const origin = join(base, 'origin.git');
  repo = join(base, 'meu app');
  wt = join(base, 'wt');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  execFileSync('git', ['clone', '-q', origin, repo], { stdio: 'ignore' });
  g(repo, 'config', 'user.email', 't@t'); g(repo, 'config', 'user.name', 't');
  put(repo, 'a.txt', 'um\ndois\n'); put(repo, 'src/b.ts', 'b\n'); put(repo, '.gitignore', 'node_modules/\n.env\nlog/\n');
  g(repo, 'add', '.'); g(repo, 'commit', '-qm', 'x'); g(repo, 'push', '-q', 'origin', 'HEAD:main'); g(repo, 'fetch', '-q');
  put(repo, '.env', 'K=1'); put(repo, 'node_modules/x/i.js', '1');
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

describe('pontos de retorno', () => {
  it('volta edição, criação e exclusão sem mexer em commit, índice ou ignorado', async () => {
    put(repo, 'novo [1].txt', 'antes');
    g(repo, 'add', 'a.txt');
    const status = g(repo, 'status', '--porcelain');
    const sha = await checkpoint(repo, S, 'm1');
    expect(g(repo, 'status', '--porcelain')).toBe(status);
    put(repo, 'a.txt', 'mudou'); rmSync(join(repo, 'src/b.ts')); put(repo, 'novo [1].txt', 'depois'); put(repo, 'extra/c.txt', 'c'); put(repo, 'log/l', 'l');
    g(repo, 'commit', '-qam', 'dele');
    const head = g(repo, 'rev-parse', 'HEAD');
    expect((await restorePlan(repo, S, sha)).sort((x, y) => x.path.localeCompare(y.path))).toEqual([
      { path: 'a.txt', action: 'revert' }, { path: 'extra/c.txt', action: 'delete' }, { path: 'novo [1].txt', action: 'revert' }, { path: 'src/b.ts', action: 'recreate' },
    ]);
    const r = await restore(repo, S, sha);
    expect([get(repo, 'a.txt'), get(repo, 'src/b.ts'), get(repo, 'novo [1].txt'), existsSync(join(repo, 'extra/c.txt')), get(repo, 'log/l')]).toEqual(['um\ndois\n', 'b\n', 'antes', false, 'l']);
    expect(g(repo, 'rev-parse', 'HEAD')).toBe(head);
    await restore(repo, S, r.undo); // desfaz o retorno
    expect([get(repo, 'a.txt'), existsSync(join(repo, 'src/b.ts')), get(repo, 'extra/c.txt')]).toEqual(['mudou', false, 'c']);
  });
  it('recusa ponto de outra conversa ou inventado', async () => {
    const sha = await checkpoint(repo, 'outra', 'm1');
    await expect(restore(repo, S, sha)).rejects.toThrow(/não é desta conversa/);
    await expect(restore(repo, S, 'HEAD')).rejects.toThrow(/inválido/);
  });
});

describe('mudanças', () => {
  it('conta por arquivo, segue renomeado e não mostra credencial', async () => {
    const from = await checkpoint(repo, S, 'm1');
    expect(await summarize(repo, from)).toBeNull();
    put(repo, 'a.txt', 'um\ntres\nquatro\n'); g(repo, 'mv', 'src/b.ts', 'src/c d.ts'); put(repo, 'key.pem', 'segredo');
    const sum = await summarize(repo, from);
    expect(sum).toMatchObject({ files: 3, add: 3, del: 1 });
    const c = await changes(repo, sum);
    expect(c.files.find((f) => f.status === 'R')).toMatchObject({ path: 'src/c d.ts', old: 'src/b.ts' });
    expect(c.files.find((f) => f.path === 'key.pem').secret).toBe(true);
    expect((await fileDiff(repo, { ...sum, path: 'a.txt' })).patch).toContain('+quatro');
    await expect(fileDiff(repo, { ...sum, path: 'key.pem' })).rejects.toThrow(/credencial/);
    await expect(fileDiff(repo, { from: '--output=x', to: sum.to, path: 'a.txt' })).rejects.toThrow(/inválido/);
    expect((await changes(repo)).files.map((f) => f.path)).toContain('a.txt');
  });
  it('pasta sem git', async () => {
    expect(await changes(wt = mkdtempSync(join(tmpdir(), 'sem-git-')))).toMatchObject({ repo: false });
  });
});

describe('cópia isolada', () => {
  it('nasce da principal com .env e dependências, sem sujar o git nem a pasta original', async () => {
    g(repo, 'switch', '-qc', 'outra'); put(repo, 'a.txt', 'sujo');
    const w = await ensureWorktree({ root: wt, sessionId: S, folder: join(repo, 'src') });
    expect(w).toMatchObject({ created: true, cwd: join(w.path, 'src'), branch: 'chat/abcd1234', dirty: true });
    expect(g(w.path, 'branch', '--show-current')).toBe('chat/abcd1234');
    expect([get(w.path, 'a.txt'), get(w.path, '.env'), g(w.path, 'status', '--porcelain')]).toEqual(['um\ndois\n', 'K=1', '']);
    if (process.platform === 'darwin') { put(w.path, 'node_modules/x/i.js', '2'); expect(get(repo, 'node_modules/x/i.js')).toBe('1'); }
    expect((await ensureWorktree({ root: wt, sessionId: S, folder: repo })).created).toBe(false);
    put(w.path, 'a.txt', 'z'); g(w.path, 'commit', '-qam', 'z');
    expect((await changes(w.path, { isolated: true })).files.map((f) => f.path)).toEqual(['a.txt']);
  });
  it('limpeza poupa mudança, commit não enviado e conversa em uso', async () => {
    const w = await ensureWorktree({ root: wt, sessionId: S, folder: repo });
    expect(await sweepWorktrees(wt, () => false)).toEqual([]);
    put(w.path, 'n.txt', '1'); expect(await sweepWorktrees(wt, () => true)).toEqual([]);
    g(w.path, 'add', '.'); g(w.path, 'commit', '-qm', 'n'); expect(await sweepWorktrees(wt, () => true)).toEqual([]);
    g(w.path, 'push', '-q', 'origin', 'HEAD:refs/heads/chat/abcd1234');
    put(w.path, 'log/saida.csv', '1'); expect(await sweepWorktrees(wt, () => true)).toEqual([]);
    rmSync(join(w.path, 'log'), { recursive: true });
    put(w.path, '.env', 'K=2'); expect(await sweepWorktrees(wt, () => true)).toEqual([]);
    put(w.path, '.env', 'K=1');
    expect(await sweepWorktrees(wt, (t) => t === 'abcd1234')).toEqual([w.path]);
    expect(existsSync(w.path)).toBe(false);
  });
  it('fora de repositório ou já num worktree não isola', async () => {
    g(repo, 'worktree', 'add', '-q', join(base, 'outro'));
    expect(await ensureWorktree({ root: wt, sessionId: S, folder: join(base, 'outro') })).toBeNull();
    expect(await ensureWorktree({ root: wt, sessionId: S, folder: tmpdir() })).toBeNull();
  });
});

describe('arquivos', () => {
  it('lê e grava só dentro da pasta', async () => {
    const f = await readText(repo, 'a.txt');
    expect(f.content).toBe('um\ndois\n');
    const w = await writeText(repo, { path: 'a.txt', content: 'novo', hash: f.hash });
    expect(get(repo, 'a.txt')).toBe('novo');
    await expect(writeText(repo, { path: 'a.txt', content: 'x', hash: f.hash })).rejects.toThrow(/mudou/);
    expect(w.hash).toBe((await readText(repo, 'a.txt')).hash);
    writeFileSync(join(base, 'fora.txt'), 'x'); symlinkSync(join(base, 'fora.txt'), join(repo, 'link.txt'));
    for (const p of ['../fora.txt', 'link.txt', '.git/config', join(base, 'fora.txt')]) await expect(readText(repo, p)).rejects.toThrow(/fora da pasta/);
    await expect(readText(repo, '.env')).rejects.toThrow(/credencial/);
    await expect(readText(repo, 'node_modules/x/i.js')).rejects.toThrow(/ignorado/);
  });
  it('reconhece credencial', () => {
    expect(['.env', 'x/.env.local', 'id_rsa', 'a/credentials.local.md', 'k.pem'].every(isSecret)).toBe(true);
    expect(['.env.example', 'src/env.ts', 'keys.ts'].some(isSecret)).toBe(false);
  });
});
