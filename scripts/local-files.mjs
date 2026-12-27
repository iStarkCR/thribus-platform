/**
 * Arquivo solto no app do Mac: a mensagem traz o caminho e a ponte lê direto do disco.
 *
 * O caminho vem de uma linha do banco, então só vale pra quem já tem acesso total ao time, na
 * própria conversa, e nunca pra credencial, configuração da ponte ou dados de outros apps.
 */
import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, relative, sep } from 'node:path';
import { inside, isSecret } from './code-work.mjs';

const CONTROL = /[\p{Cc}\u2028\u2029]/u;
const BLOCKED = ['.thribus', '.ssh', 'Library'];
const CLOUD = ['Library/Mobile Documents', 'Library/CloudStorage']; // iCloud Drive, Google Drive, Dropbox…
const NO_ACCESS = 'o macOS não deixou a ponte ler este arquivo. Libere o Node em Ajustes > Privacidade e Segurança > Acesso total ao disco, ou mova o arquivo pra outra pasta';

/** Nome de arquivo pra escrever num aviso ao agente: sem quebra de linha nem colchete, que fechariam o aviso. */
export const plainName = (name) => String(name ?? '').replace(/[[\]`]/g, '').replace(/[\s\p{C}]+/gu, ' ').trim().slice(0, 120) || 'arquivo';

/** Caminho pra escrever no mesmo aviso: entre aspas quando o nome tem o que fecharia o aviso. */
export const shownPath = (path) => (/[[\]`]/.test(path) ? JSON.stringify(path) : path);

/** Motivo pra não aceitar caminho local desta mensagem, ou null. */
export function refusal(msg, session, superAdmin) {
  if (!superAdmin) return 'só um administrador pode anexar direto do Mac';
  if (!session || session.user_id !== msg.user_id) return 'a conversa é de outra pessoa';
  if (msg.role !== 'user' || msg.channel !== 'thribus') return 'só vale pra mensagem escrita no painel';
  return null;
}

/** Caminho real de um arquivo do Mac que o agente pode abrir; lança com o motivo. */
export async function localFile(path, { home = homedir(), volumes = '/Volumes' } = {}) {
  if (typeof path !== 'string' || !isAbsolute(path) || CONTROL.test(path)) throw new Error('caminho inválido');
  const denied = (e) => ['EPERM', 'EACCES'].includes(e.code);
  const real = await realpath(path).catch((e) => { throw new Error(denied(e) ? NO_ACCESS : 'o arquivo não está mais neste lugar'); });
  const root = await realpath(home);
  // O disco do Mac não diferencia maiúsculas: a comparação do que é proibido também não.
  const rel = relative(root, real).toLowerCase();
  const under = (dirs) => dirs.some((d) => inside(d.toLowerCase(), rel));
  if (!inside(root, real) && !(real !== volumes && inside(volumes, real))) throw new Error('fica fora da sua pasta pessoal e dos discos externos');
  if (CONTROL.test(real)) throw new Error('caminho inválido');
  if (isSecret(real) || real.toLowerCase().split(sep).includes('.git') || (inside(root, real) && under(BLOCKED) && !under(CLOUD))) {
    throw new Error('é de credencial ou de configuração do sistema');
  }
  let fh;
  try { fh = await open(real, constants.O_RDONLY | constants.O_NONBLOCK); } catch (e) { throw new Error(denied(e) ? NO_ACCESS : `não abriu (${e.code})`); }
  try {
    const st = await fh.stat();
    if (!st.isFile()) throw new Error('não é um arquivo');
  } finally { await fh.close(); }
  return real;
}

/**
 * Caminho no bucket que esta pessoa pode ter anexado: cada um só alcança a própria pasta. Só os
 * caracteres que o painel grava: `%2e%2e`, barra invertida e `?` levariam a chave de serviço a outro endereço.
 */
export const ownsKey = (key, userId) => typeof key === 'string' && Boolean(userId) && key.startsWith(`${userId}/`)
  && /^[\w.-]+(\/[\w.-]+)+$/.test(key) && !key.split('/').some((s) => s === '.' || s === '..');
