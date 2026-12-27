/**
 * Git e arquivos da pasta de uma conversa: cópia isolada (worktree), pontos de retorno,
 * mudanças, leitura e edição.
 *
 * Ponto de retorno = foto da pasta inteira num commit solto (refs/thribus/…), feita com um
 * índice temporário: não mexe na branch, no índice nem nos arquivos. Pega o que veio de Bash
 * e de subagente; o que o .gitignore esconde fica de fora.
 */
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { appendFile, copyFile, lstat, mkdir, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';

const MAX_DIFF = 400 * 1024;
const MAX_TEXT = 400 * 1024;
const MAX_UNTRACKED = 20 * 1024 * 1024; // vídeo solto na pasta não entra na foto
const MAX_FILES = 400;

export function git(dir, args, { env, input, timeout = 30_000 } = {}) {
  return new Promise((res, rej) => {
    const child = execFile('git', ['-C', dir, ...args], {
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C', ...env }, maxBuffer: 64 * 1024 * 1024, timeout,
    }, (err, out, stderr) => {
      if (err) rej(Object.assign(new Error((stderr || err.message).trim().slice(0, 400)), { code: err.code }));
      else res(out);
    });
    child.stdin.on('error', () => { /* git saiu antes de ler */ });
    child.stdin.end(input ?? '');
  });
}
const line = async (dir, args, opts) => (await git(dir, args, opts)).trim();
const ok = (p) => p.then(() => true, () => false);

export async function repoOf(dir) {
  try {
    const [top, common, own, prefix] = (await git(dir, ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir', '--git-dir', '--show-prefix'])).split('\n');
    return { top, common, linked: own !== common, prefix: prefix || '' };
  } catch { return null; }
}

/** Branch principal do repositório, como o remoto diz. Sem remoto: null. */
export async function baseRef(dir) {
  const head = await line(dir, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).catch(() => '');
  for (const ref of [head, 'origin/main', 'origin/master'].filter(Boolean)) {
    if (await ok(git(dir, ['rev-parse', '--verify', '-q', `${ref}^{commit}`]))) return ref;
  }
  return null;
}

// ── Cópia isolada ───────────────────────────────────────────────────────────

const short = (id) => String(id).replace(/[^a-z0-9]/gi, '').slice(0, 8).toLowerCase();
export const inside = (root, p) => p === root || p.startsWith(root.endsWith(sep) ? root : root + sep);

function worktreePath(root, sessionId, repo) {
  const tag = createHash('sha1').update(repo.common).digest('hex').slice(0, 6);
  const name = basename(dirname(repo.common)).replace(/[^\w.-]+/g, '-').slice(0, 40);
  return join(root, `${name}-${short(sessionId)}-${tag}`);
}

// Dependências e .env não vêm no git. No APFS a cópia é um clone: rápida e sem ocupar espaço,
// e um `npm install` na cópia não mexe na pasta original.
async function bringIgnored(from, to) {
  for (const f of await readdir(from).catch(() => [])) {
    if (/^\.env(\.|$)/.test(f) && !existsSync(join(to, f))) await copyFile(join(from, f), join(to, f)).catch(() => {});
  }
  const deps = join(from, 'node_modules');
  if (process.platform !== 'darwin' || !existsSync(deps) || existsSync(join(to, 'node_modules'))) return;
  const src = await realpath(deps);
  await new Promise((done) => {
    execFile('cp', ['-cR', src, join(to, 'node_modules')], { timeout: 120_000 }, (err) => {
      if (!err) return done();
      rm(join(to, 'node_modules'), { recursive: true, force: true }).then(done, done); // pela metade é pior que sem
    });
  });
}

const making = new Map();
/** Worktree da conversa (cria na primeira vez). null se a pasta não é repositório ou já é um worktree. */
export function ensureWorktree({ root, sessionId, folder }) {
  const key = `${sessionId}|${folder}`;
  if (!making.has(key)) making.set(key, makeWorktree({ root, sessionId, folder }).finally(() => making.delete(key)));
  return making.get(key);
}
async function makeWorktree({ root, sessionId, folder }) {
  const repo = await repoOf(folder);
  if (!repo || repo.linked) return null;
  const path = worktreePath(root, sessionId, repo);
  const branch = `chat/${short(sessionId)}`;
  const out = { path, cwd: resolve(path, repo.prefix), folder, branch };
  if (existsSync(join(path, '.git'))) return { ...out, created: false };

  await mkdir(root, { recursive: true, mode: 0o700 });
  const base = await baseRef(repo.top);
  if (base) await git(repo.top, ['fetch', '-q', 'origin', base.replace(/^origin\//, '')], { timeout: 20_000 }).catch(() => {});
  const known = await ok(git(repo.top, ['show-ref', '--verify', '-q', `refs/heads/${branch}`]));
  await git(repo.top, known
    ? ['worktree', 'add', '-f', path, branch]
    : ['worktree', 'add', '-f', '--no-track', '-b', branch, path, base ?? 'HEAD'], { timeout: 120_000 });
  await bringIgnored(repo.top, path);
  if (repo.prefix) await bringIgnored(folder, out.cwd);
  // `node_modules/` no .gitignore não cobre todo caso; o que a ponte trouxe nunca pode virar commit.
  for (const f of ['node_modules', '.env']) {
    if (existsSync(join(path, f)) && !(await ok(git(path, ['check-ignore', '-q', f])))) {
      await mkdir(join(repo.common, 'info'), { recursive: true });
      await appendFile(join(repo.common, 'info', 'exclude'), `\n/${f}\n`);
    }
  }
  await mkdir(out.cwd, { recursive: true }); // subpasta que ainda não foi commitada
  const dirty = Boolean(await line(repo.top, ['status', '--porcelain']).catch(() => ''));
  return { ...out, created: true, base: base ?? 'HEAD', dirty };
}

const REBUILT = /^(.*\/)?(node_modules|dist|build|\.next|\.vite|\.turbo|coverage|\.DS_Store|[^/]*\.tsbuildinfo)\/?$/;
/** Algo ignorado pelo git que não dá pra refazer (saída gerada, .env alterado). */
async function hasOwnIgnored(path, main) {
  const list = (await git(path, ['status', '--porcelain', '--ignored', '-z'])).split('\0').filter((l) => l.startsWith('!! ')).map((l) => l.slice(3));
  for (const f of list) {
    if (REBUILT.test(f)) continue;
    const [mine, theirs] = await Promise.all([readFile(join(path, f)).catch(() => null), readFile(join(main, f)).catch(() => null)]);
    if (!mine || !theirs || !mine.equals(theirs)) return true;
  }
  return false;
}

/** Remove cópias paradas. Só sai a que não tem nada a perder: limpa e sem commit fora do remoto. */
export async function sweepWorktrees(root, isIdle) {
  const gone = [];
  for (const name of await readdir(root).catch(() => [])) {
    const path = join(root, name);
    const tag = /-([a-z0-9]{8})-[0-9a-f]{6}$/.exec(name)?.[1];
    if (!tag || !existsSync(join(path, '.git')) || !(await isIdle(tag))) continue;
    try {
      const repo = await repoOf(path);
      if (!repo || resolve(repo.top) !== resolve(await realpath(path))) continue;
      if (await line(path, ['status', '--porcelain'])) continue;
      const base = await baseRef(path);
      const extra = await line(path, ['rev-list', '--count', 'HEAD', '--not', '--remotes']);
      const main = dirname(repo.common);
      if (!base || extra !== '0' || (await hasOwnIgnored(path, main))) continue;
      await git(main, ['worktree', 'remove', path]);
      await git(main, ['branch', '-D', `chat/${tag}`]).catch(() => {});
      gone.push(path);
    } catch (e) { console.error('[worktree] limpeza:', e.message); }
  }
  return gone;
}

// ── Pontos de retorno ───────────────────────────────────────────────────────

const WHO = { GIT_AUTHOR_NAME: 'Thribus', GIT_AUTHOR_EMAIL: 'ponte@localhost', GIT_COMMITTER_NAME: 'Thribus', GIT_COMMITTER_EMAIL: 'ponte@localhost' };
const SHA = /^[0-9a-f]{40}$/;
const refDir = (sessionId) => `refs/thribus/${String(sessionId).replace(/[^\w-]/g, '')}`;

/** Fotografa a pasta. Com `ref`, guarda; sem, serve só pra comparar. */
export async function snapshot(dir, ref = null) {
  const repo = await repoOf(dir);
  if (!repo) return null;
  const index = join(tmpdir(), `thribus-index-${randomUUID()}`);
  const env = { GIT_INDEX_FILE: index, ...WHO };
  try {
    const gitDir = await line(repo.top, ['rev-parse', '--absolute-git-dir']);
    await copyFile(join(gitDir, 'index'), index).catch(() => {}); // aproveita o cache: só relê o que mudou
    await git(repo.top, ['add', '-u'], { env });
    const loose = (await git(repo.top, ['ls-files', '-o', '--exclude-standard', '-z'], { env })).split('\0').filter((f) => f && !f.endsWith('/'));
    const fit = [];
    for (const f of loose) {
      const s = await lstat(join(repo.top, f)).catch(() => null);
      if (s && s.size <= MAX_UNTRACKED) fit.push(f);
    }
    if (fit.length) {
      await git(repo.top, ['--literal-pathspecs', 'add', '--pathspec-from-file=-', '--pathspec-file-nul'], { env, input: fit.join('\0') });
    }
    const tree = await line(repo.top, ['write-tree'], { env });
    const head = await line(repo.top, ['rev-parse', '-q', '--verify', 'HEAD']).catch(() => '');
    const sha = await line(repo.top, ['commit-tree', tree, ...(head ? ['-p', head] : []), '-m', 'ponto de retorno'], { env });
    if (ref) await git(repo.top, ['update-ref', ref, sha]);
    return sha;
  } finally {
    await rm(index, { force: true });
  }
}
export const checkpoint = (dir, sessionId, name) => snapshot(dir, `${refDir(sessionId)}/${String(name).replace(/[^\w-]/g, '')}`);

export async function prunePoints(dir, days = 30) {
  const old = Date.now() / 1000 - days * 86400;
  const refs = (await git(dir, ['for-each-ref', '--format=%(committerdate:unix) %(refname)', 'refs/thribus/'])).split('\n').filter(Boolean);
  const dead = refs.map((r) => r.split(' ')).filter(([at]) => Number(at) < old);
  if (dead.length) await git(dir, ['update-ref', '--stdin'], { input: dead.map(([, ref]) => `delete ${ref}\n`).join('') });
  return dead.length;
}

async function assertPoint(dir, sessionId, sha) {
  if (!SHA.test(sha ?? '')) throw new Error('ponto de retorno inválido');
  const hit = await line(dir, ['for-each-ref', `--points-at=${sha}`, '--format=%(refname)', `${refDir(sessionId)}/`]);
  if (!hit) throw new Error('ponto de retorno não é desta conversa ou já expirou');
}

async function statuses(dir, from, to) {
  const parts = (await git(dir, ['diff', '--name-status', '--no-renames', '--relative', '-z', from, to])).split('\0');
  const out = [];
  for (let i = 0; i + 1 < parts.length; i += 2) out.push({ status: parts[i], path: parts[i + 1] });
  return out;
}

const WILL = { A: 'delete', D: 'recreate' }; // do ponto até agora: o que surgiu sai, o que sumiu volta
export async function restorePlan(dir, sessionId, sha) {
  await assertPoint(dir, sessionId, sha);
  return (await statuses(dir, sha, await snapshot(dir))).map((f) => ({ path: f.path, action: WILL[f.status] ?? 'revert' }));
}

/** Volta os arquivos ao ponto. Commits e branch ficam; o estado de agora vira um ponto novo. */
export async function restore(dir, sessionId, sha) {
  await assertPoint(dir, sessionId, sha);
  const undo = await checkpoint(dir, sessionId, `undo-${Date.now()}`);
  const files = await statuses(dir, sha, undo);
  const back = files.filter((f) => f.status !== 'A').map((f) => f.path);
  if (back.length) {
    await git(dir, ['--literal-pathspecs', 'restore', `--source=${sha}`, '--worktree', '--pathspec-from-file=-', '--pathspec-file-nul'], { input: back.join('\0') });
  }
  for (const f of files) if (f.status === 'A') await rm(join(dir, f.path), { force: true });
  return { undo, files: files.length };
}

// ── Mudanças ────────────────────────────────────────────────────────────────

const PLAIN_ENV = /(^|\/)\.env\.(example|sample|template|dist)$/i;
const SECRET = /(^|\/)(\.env(\.[^/]*)?|\.npmrc|\.netrc|id_(rsa|dsa|ecdsa|ed25519)|credentials[^/]*|[^/]*\.(pem|key|p8|p12|pfx|jks|keystore|mobileprovision))$/i;
export const isSecret = (path) => SECRET.test(path) && !PLAIN_ENV.test(path);

async function changesBetween(dir, from, to) {
  const flags = ['--relative', '-M', '-z', from, to];
  const [names, nums] = await Promise.all([git(dir, ['diff', '--name-status', ...flags]), git(dir, ['diff', '--numstat', ...flags])]);
  const stat = new Map();
  const n = nums.split('\0');
  for (let i = 0; i < n.length; i++) {
    const m = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(n[i]);
    if (!m) continue;
    const path = m[3] || n[(i += 2)]; // renomeado: "a\tb\t" + antigo + novo
    stat.set(path, { add: Number(m[1]) || 0, del: Number(m[2]) || 0, binary: m[1] === '-' });
  }
  const files = [];
  const p = names.split('\0');
  for (let i = 0; i < p.length && p[i];) {
    const status = p[i][0];
    const moved = status === 'R' || status === 'C';
    const old = moved ? p[i + 1] : null;
    const path = moved ? p[i + 2] : p[i + 1];
    files.push({ path, old, status, secret: isSecret(path) || Boolean(old && isSecret(old)), ...(stat.get(path) ?? { add: 0, del: 0, binary: false }) });
    i += moved ? 3 : 2;
  }
  return files;
}
const total = (files) => ({ files: files.length, add: files.reduce((s, f) => s + f.add, 0), del: files.reduce((s, f) => s + f.del, 0) });

/** Resumo do que uma resposta mudou, ou null. */
export async function summarize(dir, from) {
  if (!SHA.test(from ?? '')) throw new Error('ponto de retorno inválido');
  const to = await snapshot(dir);
  const files = to ? await changesBetween(dir, from, to) : [];
  return files.length ? { from, to, ...total(files) } : null;
}

/** Sem `from`/`to`: tudo que a branch tem além da principal (cópia isolada) ou que não foi commitado (pasta direta). */
export async function changes(dir, { from, to, isolated } = {}) {
  if (!(await repoOf(dir))) return { repo: false, files: [], add: 0, del: 0 };
  if (from || to) {
    if (!SHA.test(from ?? '') || !SHA.test(to ?? '')) throw new Error('intervalo inválido');
  } else {
    const base = isolated ? await baseRef(dir) : null;
    from = base ? await line(dir, ['merge-base', 'HEAD', base]) : await line(dir, ['rev-parse', '--verify', 'HEAD']);
    to = await snapshot(dir);
  }
  const files = await changesBetween(dir, from, to);
  return { repo: true, from, to, ...total(files), files: files.slice(0, MAX_FILES), count: files.length };
}

export async function fileDiff(dir, { from, to, path, old }) {
  if (!SHA.test(from ?? '') || !SHA.test(to ?? '')) throw new Error('intervalo inválido');
  if (typeof path !== 'string' || !path) throw new Error('arquivo não informado');
  if (isSecret(path) || (old && isSecret(old))) throw new Error('arquivo de credencial: o conteúdo não sai do Mac');
  const patch = await git(dir, ['--literal-pathspecs', 'diff', '--relative', '--no-ext-diff', '--no-textconv', '--no-color', '-M', from, to, '--', ...(old ? [old] : []), path]);
  return { patch: patch.slice(0, MAX_DIFF), cut: patch.length > MAX_DIFF };
}

// ── Arquivos ────────────────────────────────────────────────────────────────

const hashOf = (buf) => createHash('sha256').update(buf).digest('hex');

/** Caminho real de um arquivo da pasta. Recusa saída por `..` ou link, .git, credencial e ignorado pelo git. */
async function safeFile(dir, path) {
  if (typeof path !== 'string' || !path) throw new Error('arquivo não informado');
  const root = await realpath(dir);
  const real = await realpath(resolve(root, path)).catch(() => { throw new Error('arquivo não encontrado'); });
  const rel = relative(root, real);
  if (!inside(root, real) || rel.split(sep).includes('.git')) throw new Error('arquivo fora da pasta da conversa');
  if (isSecret(rel) || isSecret(path)) throw new Error('arquivo de credencial: o conteúdo não sai do Mac');
  if ((await repoOf(root)) && (await ok(git(root, ['check-ignore', '-q', '--', rel])))) throw new Error('arquivo ignorado pelo git: o conteúdo não sai do Mac');
  if (!(await stat(real)).isFile()) throw new Error('não é um arquivo');
  return real;
}

export async function readText(dir, path) {
  const real = await safeFile(dir, path);
  if ((await stat(real)).size > MAX_TEXT) throw new Error('arquivo grande demais pra abrir aqui (mais de 400 KB)');
  const buf = await readFile(real);
  if (buf.includes(0)) return { binary: true };
  return { content: buf.toString('utf8'), hash: hashOf(buf) };
}

/** Só grava por cima da versão que a pessoa abriu. */
export async function writeText(dir, { path, content, hash }) {
  if (typeof content !== 'string' || content.length > MAX_TEXT) throw new Error('conteúdo inválido');
  const real = await safeFile(dir, path);
  if (hashOf(await readFile(real)) !== hash) throw new Error('o arquivo mudou desde que você abriu; reabra antes de salvar');
  await writeFile(real, content);
  return { hash: hashOf(Buffer.from(content)) };
}
