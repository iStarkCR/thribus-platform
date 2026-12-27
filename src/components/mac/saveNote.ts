/** Resposta em Markdown → HTML simples que o app Notas entende. Todo texto é escapado. */
import { createNote } from '@/lib/native';
import { plainImages } from '@/lib/generatedImage';

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ESCAPES[c]);

const URL_CORE = 'https?:\\/\\/[^\\s()<>"]*(?:\\([^\\s()]*\\)[^\\s()<>"]*)*';
// Código, [texto](endereço) e endereço solto. Endereço que não é http(s) vira só o texto.
const TOKEN = new RegExp(`\`([^\`\\n]+)\`|\\[([^\\]\\n]+)\\]\\((${URL_CORE})\\)|\\[([^\\]\\n]+)\\]\\([^()\\n]*\\)|(${URL_CORE})`, 'g');

function inline(text: string): string {
  const ready: string[] = [];
  const keep = (html: string) => `\uE000${ready.push(html) - 1}\uE001`;
  const marked = text.replace(/[\uE000\uE001]/g, '').replace(TOKEN, (_, code?: string, label?: string, url?: string, plain?: string, bare?: string) => {
    if (code) return keep(`<tt>${escapeHtml(code)}</tt>`);
    if (url) return keep(`<a href="${escapeHtml(url)}">${escapeHtml(label!.replace(/[`*]/g, ''))}</a>`);
    if (plain) return plain.replace(/`/g, '');
    const link = bare!.replace(/[.,;:!?*]+$/, '');
    return keep(`<a href="${escapeHtml(link)}">${escapeHtml(link)}</a>`) + bare!.slice(link.length);
  });
  return escapeHtml(marked)
    .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
    .replace(/\uE000(\d+)\uE001/g, (_, i: string) => ready[Number(i)]);
}

const isRow = (l = '') => /^\s*\|.*\|\s*$/.test(l);
const isRowRule = (l = '') => /^\s*\|[\s|:-]*-[\s|:-]*\|\s*$/.test(l);
const rowText = (l: string) => l.trim().slice(1, -1).replace(/\\\|/g, '\uE002').split('|').map((c) => inline(c.trim())).join(' | ').replace(/\uE002/g, '|');

const ITEM = /^(\s*)(?:[-*+]|(\d+)[.)])\s+(.*)$/;
const FENCE = /^\s*```\s*(\S*)/;

function listHtml(lines: string[], from: number): { html: string; end: number } {
  const first = ITEM.exec(lines[from])!;
  const indent = first[1].length;
  const tag = first[2] ? 'ol' : 'ul';
  const items: { n: string; html: string }[] = [];
  let i = from;
  for (;;) {
    // Linha em branco só fica na lista se o que vem depois ainda for dela.
    let at = i;
    while (at < lines.length && !lines[at].trim()) at++;
    if (at === lines.length) break;
    const line = lines[at];
    const m = ITEM.exec(line);
    const parent = line.search(/\S/) > indent + 1 ? items[items.length - 1] : undefined;
    if (parent && m) {
      const nested = listHtml(lines, at);
      parent.html += nested.html;
      i = nested.end;
    } else if (parent && !FENCE.test(line) && !isRow(line)) {
      parent.html += `<br>${inline(line.trim().replace(/^>\s?/, ''))}`;
      i = at + 1;
    } else {
      if (!m || m[1].length < indent || (m[2] ? 'ol' : 'ul') !== tag) break;
      items.push({ n: m[2], html: inline(m[3]) });
      i = at + 1;
    }
  }
  // Cada <ol> recomeça do 1: a lista que continua depois de um texto leva o número escrito.
  const html = tag === 'ol' && first[2] !== '1'
    ? items.map((it) => `<div>${it.n}. ${it.html}</div>`).join('')
    : `<${tag}>${items.map((it) => `<li>${it.html}</li>`).join('')}</${tag}>`;
  return { html, end: i };
}

function codeHtml(lines: string[]): string {
  return lines.map((l) => (l.trim() ? `<div><tt>${escapeHtml(l).replace(/^\s+/, (s) => '&nbsp;'.repeat(s.length))}</tt></div>` : '<div><br></div>')).join('');
}

/** Blocos do chat (documento, cartões, gráfico) guardam JSON: na nota entra o conteúdo, não o JSON. */
function widgetHtml(lang: string, body: string): string | null {
  let data: unknown;
  try { data = JSON.parse(body); } catch { return null; }
  if (typeof data !== 'object' || data === null) return null;
  const spec = data as Record<string, unknown>;
  const title = typeof spec.title === 'string' ? `<h2>${escapeHtml(spec.title)}</h2>` : '';
  // Página interativa: o `content` dela é só um aviso pra app antigo.
  if (lang === 'artifact') return title + (typeof spec.content === 'string' && !(spec.format === 'html' && spec.id) ? noteHtml(spec.content) : '');
  const rows = [data, spec.items, spec.data].find(Array.isArray) as Record<string, unknown>[] | undefined;
  if (!rows) return null;
  const cells = (r: Record<string, unknown>) => [r.title ?? r.label, r.subtitle, r.value, r.status]
    .filter((c) => (typeof c === 'string' && c) || typeof c === 'number').map((c) => inline(String(c))).join(' · ');
  return `${title}<ul>${rows.map((r) => `<li>${cells(r)}</li>`).join('')}</ul>`;
}

export function noteHtml(markdown: string): string {
  const lines = plainImages(markdown).replace(/\r/g, '').split('\n');
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fence = FENCE.exec(line);
    if (fence) {
      let end = i + 1;
      while (end < lines.length && !/^\s*```/.test(lines[end])) end++;
      const body = lines.slice(i + 1, end);
      const lang = fence[1].toLowerCase();
      out.push((['artifact', 'cards', 'chart'].includes(lang) && widgetHtml(lang, body.join('\n'))) || codeHtml(body));
      i = end + 1;
      continue;
    }
    if (ITEM.test(line)) {
      const list = listHtml(lines, i);
      out.push(list.html);
      i = list.end;
      continue;
    }
    i++;
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = Math.min(heading[1].length, 3);
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
    } else if (isRow(line)) {
      const header = isRowRule(lines[i]);
      out.push(`<div>${header ? `<b>${rowText(line)}</b>` : rowText(line)}</div>`);
      if (header) i++;
    } else if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line) || !line.trim()) {
      out.push('<div><br></div>');
    } else {
      out.push(`<div>${inline(line.replace(/^\s*>\s?/, ''))}</div>`);
    }
  }
  return out.join('\n');
}

/** Só a resposta: o que vem antes do marcador é o raciocínio, que o chat recolhe. */
export const finalAnswer = (text: string) => text.split(/<!--\s*FINAL\s*-->/i).pop()!.trim();

export const saveToNotes = (title: string, markdown: string): Promise<void> => createNote(title, noteHtml(finalAnswer(markdown)));
