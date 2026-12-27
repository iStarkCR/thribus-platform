/**
 * Artifacts da resposta: cada bloco ```artifact vira uma versão guardada (artifact_versions).
 *
 * O agente manda markdown dentro do bloco (`content`) ou o nome de um .html que ele salvou
 * (`file`). Antes de a resposta ser gravada, o bloco é reescrito com o id e a versão; página
 * que não dá pra abrir vira uma frase, nunca JSON cru na conversa.
 */
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open, realpath, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { inside, isSecret } from './code-work.mjs';

const MAX_HTML = 1024 * 1024;
const OPEN = /^[ \t]*```artifact(?![\w-])[^\n{]*\s*/i;

const SAVED_COPY = /-[0-9a-f]{8}-v\d+$/; // fim do nome da cópia de cada versão (ver save)
// Chave que não é o nome do arquivo: página index leva a pasta, e nome longo é cortado.
const RENAMED = /-index$|^.{52,53}-[0-9a-f]{6}$/;

/** Nome estável do artifact: minúsculas, sem acento, com hífens. Cortado, leva um código pra dois títulos longos não se misturarem. */
export function slug(s) {
  const full = String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (full.length <= 60) return full || 'documento';
  return `${full.slice(0, 53).replace(/-+$/, '')}-${createHash('sha1').update(full).digest('hex').slice(0, 6)}`;
}

// Quebra de linha de verdade dentro de uma string JSON (o modelo erra isso em texto longo).
function safeJson(s) {
  try { return JSON.parse(s); } catch { /* tenta com as quebras escapadas */ }
  let out = '';
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted && c === '\\') { out += c + (s[++i] ?? ''); continue; }
    if (c === '"') quoted = !quoted;
    out += quoted && c === '\n' ? '\\n' : quoted && c === '\r' ? '\\r' : quoted && c === '\t' ? '\\t' : c;
  }
  try { return JSON.parse(out); } catch { return undefined; }
}

/** Fim do objeto JSON que abre em `from`, contando chaves fora de string; -1 se não fecha. */
function objectEnd(text, from) {
  let depth = 0;
  let quoted = false;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i + 1;
  }
  return -1;
}

function field(body, name) {
  const raw = new RegExp(`"${name}"\\s*:\\s*"((?:[^"\\\\\\n]|\\\\.)*)"`).exec(body)?.[1];
  return raw && safeJson(`"${raw}"`);
}

/**
 * Blocos ```artifact do texto → [{ start, end, spec }]. Aceita o que o painel aceita (cerca sem
 * fechar, quebra de linha dentro do JSON) e o JSON na mesma linha da cerca.
 */
export function artifactBlocks(text) {
  const src = String(text ?? '');
  const found = [];
  let at = 0;
  let example = null; // dentro de ```` (exemplo de sintaxe): não é entrega
  while (at < src.length) {
    const nl = src.indexOf('\n', at);
    const line = src.slice(at, nl < 0 ? src.length : nl);
    const next = nl < 0 ? src.length : nl + 1;
    const long = /^\s*(`{4,})/.exec(line)?.[1];
    if (long && (!example || long === example)) example = example ? null : long;
    if (example || !OPEN.test(line)) { at = next; continue; }
    const from = at + OPEN.exec(src.slice(at))[0].length;
    let end = src[from] === '{' ? objectEnd(src, from) : -1;
    let spec = end > 0 ? safeJson(src.slice(from, end)) : undefined;
    if (spec) end += /^\s*```[ \t]*(?=\r?\n|$)|^[ \t]*```/.exec(src.slice(end))?.[0].length ?? 0;
    else {
      // JSON quebrado: só dá pra aproveitar o bloco que aponta pra um arquivo.
      const rest = src.slice(from);
      const close = /^\s*```[ \t]*$/m.exec(rest);
      end = close ? from + close.index + close[0].length : from + (rest.indexOf('}') + 1 || rest.length);
      const body = src.slice(from, end);
      const file = !/"content"\s*:/.test(body) && field(body, 'file');
      if (file) spec = { title: field(body, 'title'), type: field(body, 'type'), file };
    }
    if (!spec) { at = next; continue; }
    found.push({ start: at, end, spec });
    at = src[end] === '\n' ? end + 1 : end;
  }
  return found;
}

/** Lê a página que o agente salvou. Só .html dentro de uma das pastas, já resolvidos os links. */
export async function readPage(file, dirs) {
  const name = String(file ?? '').trim().replace(/^~(?=\/)/, homedir());
  if (!name || name.includes('\0')) throw new Error('não veio o nome do arquivo');
  let refused = null;
  for (const dir of dirs.filter(Boolean)) {
    const root = await realpath(dir).catch(() => null);
    const real = root && await realpath(resolve(root, name)).catch(() => null);
    if (!real) continue;
    const rel = relative(root, real);
    if (!inside(root, real) || rel.split(sep).includes('.git') || isSecret(rel)) { refused ??= 'está fora da pasta desta conversa'; continue; }
    if (!/^\.html?$/i.test(extname(real))) throw new Error('não é uma página .html');
    const fh = await open(real, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      const st = await fh.stat();
      if (!st.isFile()) throw new Error('não é um arquivo');
      if (st.size > MAX_HTML) throw new Error('passou de 1 MB');
      const content = await fh.readFile('utf8');
      if (!content.trim()) throw new Error('está vazia');
      return { real, content };
    } finally { await fh.close(); }
  }
  throw new Error(refused ?? 'não foi encontrada');
}

/** Chave da página pelo arquivo. A cópia guardada de uma versão continua a página de onde saiu, não abre outra. */
async function pageKey(real, filesDir) {
  const name = basename(real, extname(real));
  const copies = await realpath(join(filesDir, 'artifacts')).catch(() => null);
  if (dirname(real) === copies) return slug(name.replace(SAVED_COPY, ''));
  return slug(/^index$/i.test(name) ? `${basename(dirname(real))}-index` : name);
}

const block = (spec) => `\`\`\`artifact\n${JSON.stringify(spec)}\n\`\`\``;
const note = (s) => `_${s.replace(/\s+/g, ' ')}_`;
const shownPath = (s) => `\`${String(s).replace(/[`\r\n]/g, '').slice(0, 300)}\``;

/**
 * Guarda os artifacts do texto e devolve o texto com os blocos reescritos. Nunca lança.
 * `owner` = { session_id } ou { demand_id }; `dirs` = pastas onde o .html pode estar.
 */
export async function saveArtifacts(text, { sb, owner, userId, agentId, dirs, filesDir }) {
  const [ownerCol, ownerId] = Object.entries(owner).find(([, id]) => id) ?? [];

  async function save({ key, title, type, format, content }) {
    if (!ownerId) throw new Error('resposta sem conversa');
    for (let attempt = 0; ; attempt++) {
      const { data: last, error: readError } = await sb.from('artifact_versions').select('id,version,content')
        .eq(ownerCol, ownerId).eq('key', key).order('version', { ascending: false }).limit(1);
      if (readError) throw new Error(readError.message);
      if (last?.[0]?.content === content) return { id: last[0].id, version: last[0].version };
      const version = (last?.[0]?.version ?? 0) + 1;
      const file = join(filesDir, 'artifacts', `${key}-${String(ownerId).slice(0, 8)}-v${version}.${format}`);
      const { data, error } = await sb.from('artifact_versions')
        .insert({ user_id: userId, agent_id: agentId, [ownerCol]: ownerId, key, version, title, type, format, content, file })
        .select('id').single();
      if (error?.code === '23505' && !attempt) continue; // outra gravação pegou este número
      if (error) throw new Error(error.message);
      try {
        await mkdir(join(filesDir, 'artifacts'), { recursive: true });
        await writeFile(file, content);
      } catch (e) {
        console.error('[artifact] cópia não gravada:', e.message);
        await sb.from('artifact_versions').update({ file: null }).eq('id', data.id);
      }
      return { id: data.id, version };
    }
  }

  async function rewrite(spec) {
    const title = (typeof spec.title === 'string' && spec.title.trim()) || 'Documento';
    const type = typeof spec.type === 'string' && spec.type.trim() ? spec.type.trim() : undefined;
    if (typeof spec.content === 'string' && !(spec.format === 'html' && spec.id)) {
      const key = slug(title);
      const saved = await save({ key, title, type: type ?? null, format: 'md', content: spec.content }).catch((e) => { console.error('[artifact]', e.message); return null; });
      return saved && block({ ...spec, format: 'md', id: saved.id, key, version: saved.version });
    }
    // Bloco já reescrito, repetido do histórico: a página de origem tem o nome da chave.
    const file = typeof spec.file === 'string' ? spec.file : typeof spec.key === 'string' ? `${slug(spec.key)}.html` : '';
    let page;
    try { page = await readPage(file, dirs); } catch (e) {
      if (spec.id && !spec.file) return null;
      console.error('[artifact]', file, e.message);
      const why = /^(não|está|passou)/.test(e.message) ? e.message : `não deu pra ler (${e.message})`;
      return note(`A página ${file ? `${shownPath(file)} ` : ''}não abre aqui: ${why}.`);
    }
    const key = await pageKey(page.real, filesDir);
    try {
      const saved = await save({ key, title, type: type ?? null, format: 'html', content: page.content });
      // App antigo só mostra como cartão o bloco que tem `content`; sem ele, sai o JSON na conversa.
      return block({ title, type, format: 'html', id: saved.id, key, version: saved.version, content: 'Página interativa. Atualize o app para abrir.' });
    } catch (e) {
      console.error('[artifact]', e.message);
      return note(`A página ficou pronta, mas não deu pra abrir aqui. Está em ${shownPath(page.real)}.`);
    }
  }

  let out = '';
  let at = 0;
  for (const { start, end, spec } of artifactBlocks(text)) {
    const now = await rewrite(spec);
    if (now === null) continue;
    out += text.slice(at, start) + now + (/^(\r?\n|$)/.test(text.slice(end)) ? '' : '\n');
    at = end;
  }
  return out + text.slice(at);
}

/** Histórico que vai pro modelo: o bloco reescrito da página só serve pro painel; ele precisa do arquivo. */
export function artifactsForModel(text) {
  const src = String(text ?? '');
  let out = '';
  let at = 0;
  for (const { start, end, spec } of artifactBlocks(src)) {
    if (spec.format !== 'html' || !spec.id) continue;
    out += `${src.slice(at, start)}[página interativa "${spec.title}", versão ${spec.version}${RENAMED.test(spec.key) ? '' : `, feita a partir de ${spec.key}.html`}]`;
    at = end;
  }
  return out + src.slice(at);
}
