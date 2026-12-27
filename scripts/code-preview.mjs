/** Preview: sobe o projeto da conversa em localhost e tira a captura pra quem está fora do Mac. */
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';

const URL_LINE = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d{2,5})/;
const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;
const CHROME = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  join(homedir(), 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
];
// O projeto não pode herdar as chaves da ponte.
const KEEP = ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'TMPDIR', 'NVM_DIR', 'PNPM_HOME'];
export const cleanEnv = (env = process.env) => ({ ...Object.fromEntries(KEEP.filter((k) => env[k]).map((k) => [k, env[k]])), BROWSER: 'none', NO_COLOR: '1' });

export async function devCommand(dir) {
  const pkg = await readFile(join(dir, 'package.json'), 'utf8').then(JSON.parse).catch(() => null);
  const script = ['dev', 'start'].find((s) => pkg?.scripts?.[s]);
  if (!script) throw new Error('não achei um comando "dev" ou "start" no package.json desta pasta');
  const tool = [['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lock', 'bun'], ['bun.lockb', 'bun']].find(([f]) => existsSync(join(dir, f)))?.[1] ?? 'npm';
  return { tool, args: ['run', script] };
}

export function makePreviews({ kill, startMs = 60_000, idleMs = 45 * 60_000 }) {
  const live = new Map(); // conversa → { child, url, dir, at, ready }

  function stop(id) {
    const p = live.get(id);
    if (!p) return false;
    live.delete(id);
    kill(p.child);
    return true;
  }

  async function start(id, dir) {
    const cur = live.get(id);
    if (cur && cur.dir === dir) { cur.at = Date.now(); return { url: await cur.ready }; }
    stop(id);
    const { tool, args } = await devCommand(dir);
    const child = spawn(tool, args, { cwd: dir, env: cleanEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
    const p = { child, dir, url: null, at: Date.now() };
    live.set(id, p);
    let log = '';
    p.ready = new Promise((res, rej) => {
      const fail = (why) => {
        clearTimeout(timer);
        if (live.get(id) === p) stop(id);
        rej(new Error(`${why}${log.trim() ? `: ${log.trim().slice(-400)}` : ''}`));
      };
      const timer = setTimeout(() => fail('o projeto não respondeu a tempo'), startMs);
      const read = (chunk) => {
        if (p.url) return;
        log = (log + String(chunk).replace(ANSI, '')).slice(-4000);
        const port = URL_LINE.exec(log)?.[1];
        if (port) { clearTimeout(timer); p.url = `http://localhost:${port}`; res(p.url); }
      };
      child.stdout.on('data', read);
      child.stderr.on('data', read);
      child.on('error', (e) => fail(e.code === 'ENOENT' ? `${tool} não encontrado` : e.message));
      child.on('exit', () => { if (p.url) { if (live.get(id) === p) live.delete(id); } else fail('o projeto parou ao iniciar'); });
    });
    return { url: await p.ready };
  }

  const status = (id) => {
    const p = live.get(id);
    if (p) p.at = Date.now();
    return { url: p?.url ?? null };
  };

  async function shot(id, path = '/') {
    const p = live.get(id);
    if (!p?.url) throw new Error('o preview não está rodando');
    if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) throw new Error('endereço inválido');
    p.at = Date.now();
    return capture(p.url + path);
  }

  return {
    start, stop, status, shot,
    sweep() { for (const [id, p] of live) if (Date.now() - p.at > idleMs) stop(id); },
    stopAll() { for (const id of [...live.keys()]) stop(id); },
  };
}

const run = (cmd, args, timeout) => new Promise((res, rej) => { execFile(cmd, args, { timeout, killSignal: 'SIGKILL', env: cleanEnv() }, (e) => (e ? rej(e) : res())); });

// O Chrome costuma gravar a imagem e não encerrar: vale o arquivo pronto, não o fim do processo.
async function shootTo(png, chrome, args) {
  const child = spawn(chrome, args, { env: cleanEnv(), stdio: 'ignore' });
  let over = null;
  child.on('error', (e) => { over = e.message; });
  child.on('exit', () => { over ??= 'o Chrome encerrou sem gravar a imagem'; });
  try {
    let size = 0;
    for (const end = Date.now() + 20_000; Date.now() < end;) {
      const now = (await stat(png).catch(() => null))?.size ?? 0;
      if (now && now === size) return;
      if (over && !now) throw new Error(over);
      size = now;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error('a página demorou demais');
  } finally {
    child.kill('SIGKILL');
  }
}

/** Imagem de uma cor só: depois de comprimida linha a linha, sobram poucos valores de byte. */
export function isBlank(png) {
  const data = [];
  for (let i = 8; i + 8 <= png.length;) {
    const len = png.readUInt32BE(i);
    if (png.toString('latin1', i + 4, i + 8) === 'IDAT') data.push(png.subarray(i + 8, i + 8 + len));
    i += len + 12;
  }
  return new Set(inflateSync(Buffer.concat(data))).size <= 10;
}

async function capture(url) {
  const chrome = CHROME.find(existsSync);
  if (!chrome) throw new Error('preciso do Google Chrome neste Mac pra tirar a captura');
  const dir = await mkdtemp(join(tmpdir(), 'thribus-preview-'));
  const png = join(dir, 'p.png');
  const jpg = join(dir, 'p.jpg');
  try {
    // Na primeira partida o Chrome às vezes grava antes de a página pintar.
    for (let n = 0; n < 3; n++) {
      await rm(png, { force: true });
      await shootTo(png, chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--use-mock-keychain', `--user-data-dir=${join(dir, `perfil${n}`)}`,
        '--window-size=1280,800', '--timeout=6000', `--screenshot=${png}`, url]);
      if (!isBlank(await readFile(png))) break;
    }
    await run('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '70', png, '--out', jpg], 15_000);
    return { image: `data:image/jpeg;base64,${(await readFile(jpg)).toString('base64')}` };
  } catch (e) {
    throw new Error(`não consegui tirar a captura: ${String(e.message).slice(0, 160)}`);
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}
