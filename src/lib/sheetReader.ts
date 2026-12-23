/**
 * Leitor de planilha no navegador, sem dependência: .xlsx (zip + XML) e .csv.
 * Guarda o endereço por trás das células com link, que é onde listas de
 * prospecção escondem site, WhatsApp e Google Maps ("Abrir").
 */

import { findHeaderRow, type SheetTable } from '@/lib/prospects';

export interface Sheet { name: string; rows: string[][]; links: Map<number, string> }

const COLS = 16384;
const linkKey = (row: number, col: number) => row * COLS + col;

export function toTable(sheet: Sheet): SheetTable {
  const at = findHeaderRow(sheet.rows);
  return {
    header: (sheet.rows[at] ?? []).map((h) => h.trim()),
    rows: sheet.rows.slice(at + 1),
    link: (r, c) => sheet.links.get(linkKey(r + at + 1, c)) ?? '',
  };
}

export async function readSheets(file: File): Promise<Sheet[]> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const sheets = bytes[0] === 0x50 && bytes[1] === 0x4b
    ? await readXlsx(bytes)
    : [{ name: file.name, rows: parseCsv(decodeText(bytes)), links: new Map<number, string>() }];
  const filled = sheets.filter((s) => s.rows.length > 1);
  if (!filled.length) throw new Error('Não encontrei linhas nesse arquivo. Envie .xlsx ou .csv.');
  return filled.sort((a, b) => b.rows.length - a.rows.length);
}

// ─── CSV ───────────────────────────────────────────────────────────────────

function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes); // "Texto Unicode" do Excel
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes); // CSV salvo pelo Excel no Windows
  }
}

export function parseCsv(input: string): string[][] {
  const text = input.replace(/^\ufeff/, '');
  const firstLine = text.slice(0, text.search(/[\r\n]|$/));
  const sep = [';', ',', '\t'].reduce((a, b) => (firstLine.split(b).length > firstLine.split(a).length ? b : a));
  const rows: string[][] = [];
  let row: string[] = [];
  let i = 0;
  while (i < text.length) {
    let cell = '';
    if (text[i] === '"') {
      for (;;) {
        const end = text.indexOf('"', i + 1);
        if (end < 0) { cell += text.slice(i + 1); i = text.length; break; }
        cell += text.slice(i + 1, end);
        i = end + 1;
        if (text[i] !== '"') break;
        cell += '"';
      }
    }
    const start = i;
    while (i < text.length && text[i] !== sep && text[i] !== '\n' && text[i] !== '\r') i++;
    row.push(cell + text.slice(start, i));
    if (text[i] === sep) { i++; if (i === text.length) row.push(''); continue; }
    if (text[i] === '\r' && text[i + 1] === '\n') i++;
    i++;
    if (row.some((c) => c.trim())) rows.push(row);
    row = [];
  }
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

// ─── XLSX ──────────────────────────────────────────────────────────────────

const MAX_XML = 600 * 1024 * 1024;

async function unzip(bytes: Uint8Array): Promise<(path: string) => Promise<string>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('Arquivo .xlsx incompleto ou corrompido.');
  const entries = new Map<string, { method: number; size: number; full: number; at: number }>();
  let p = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    const nameLen = view.getUint16(p + 28, true);
    entries.set(new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen)), {
      method: view.getUint16(p + 10, true), size: view.getUint32(p + 20, true),
      full: view.getUint32(p + 24, true), at: view.getUint32(p + 42, true),
    });
    p += 46 + nameLen + view.getUint16(p + 30, true) + view.getUint16(p + 32, true);
  }
  return async (path) => {
    const e = entries.get(path);
    if (!e) return '';
    if (e.full > MAX_XML) throw new Error('Planilha grande demais para abrir aqui. Salve como .csv e tente de novo.');
    const from = e.at + 30 + view.getUint16(e.at + 26, true) + view.getUint16(e.at + 28, true);
    const data = bytes.slice(from, from + e.size);
    if (e.method === 0) return new TextDecoder().decode(data);
    return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
  };
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescapeXml = (s: string) => (s.includes('&')
  ? s.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) =>
    (name ? ENTITIES[name] ?? all : String.fromCodePoint(Number.parseInt(hex ?? dec, hex ? 16 : 10))))
  : s);
const attr = (tag: string, name: string) => unescapeXml(tag.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`))?.[1] ?? '');
const textRuns = (xml: string) => unescapeXml([...xml.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((m) => m[1]).join(''));

function columnIndex(ref: string): number {
  let n = 0;
  for (let i = 0; i < ref.length; i++) {
    const c = ref.charCodeAt(i);
    if (c < 65) break;
    n = n * 26 + c - 64;
  }
  return n - 1;
}

function dateStyles(styles: string): Set<number> {
  const custom = new Set([...styles.matchAll(/<numFmt\s([^>]*)>/g)]
    .filter((m) => /[dy]/i.test(attr(m[1], 'formatCode').replace(/"[^"]*"|\[[^\]]*\]/g, '')))
    .map((m) => Number(attr(m[1], 'numFmtId'))));
  const xfs = styles.match(/<cellXfs[\s\S]*?<\/cellXfs>/)?.[0] ?? '';
  const out = new Set<number>();
  [...xfs.matchAll(/<xf\s([^>]*)>/g)].forEach((m, i) => {
    const id = Number(attr(m[1], 'numFmtId'));
    if ((id >= 14 && id <= 22) || custom.has(id)) out.add(i);
  });
  return out;
}

function numberText(raw: string, isDate: boolean): string {
  const n = Number(raw);
  if (!Number.isFinite(n)) return raw;
  if (isDate && n > 0) return new Date(Math.round((n - 25569) * 86400_000)).toLocaleDateString('pt-BR', { timeZone: 'UTC' });
  return Number.isInteger(n) ? n.toFixed(0) : String(Number(n.toPrecision(12)));
}

async function readXlsx(bytes: Uint8Array): Promise<Sheet[]> {
  const read = await unzip(bytes);
  const [workbook, rels, shared, styles] = await Promise.all(
    ['xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/sharedStrings.xml', 'xl/styles.xml'].map(read),
  );
  const strings = [...shared.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textRuns(m[1]));
  const dates = dateStyles(styles);
  const targets = relations(rels);
  const out: Sheet[] = [];
  for (const m of workbook.matchAll(/<sheet\s([^>]*)>/g)) {
    if (/hidden/i.test(attr(m[1], 'state'))) continue;
    const path = `xl/${(targets.get(attr(m[1], 'r:id')) ?? '').replace(/^\/?(xl\/)?/, '')}`;
    const xml = await read(path);
    if (xml) out.push({ name: attr(m[1], 'name'), ...parseSheet(xml, strings, dates, relations(await read(path.replace(/([^/]+)$/, '_rels/$1.rels')))) });
  }
  return out;
}

const relations = (xml: string) =>
  new Map([...xml.matchAll(/<Relationship\s([^>]*)>/g)].map((m) => [attr(m[1], 'Id'), attr(m[1], 'Target')]));

function parseSheet(xml: string, strings: string[], dates: Set<number>, targets: Map<string, string>): Omit<Sheet, 'name'> {
  const rows: string[][] = [];
  const links = new Map<number, string>();
  const rowAt = new Map<number, number>(); // linha do Excel → posição em `rows` (linhas vazias saem)
  const rowRe = /<row\s([^>]*[^/>])>([\s\S]*?)<\/row>/g;
  for (let m = rowRe.exec(xml); m; m = rowRe.exec(xml)) {
    const cells: string[] = [];
    const cellRe = /<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    for (let c = cellRe.exec(m[2]); c; c = cellRe.exec(m[2])) {
      if (!c[2]) continue;
      const type = attr(c[1], 't');
      const raw = c[2].match(/<v>([^<]*)<\/v>/)?.[1] ?? '';
      const value = type === 's' ? strings[Number(raw)] ?? ''
        : type === 'inlineStr' ? textRuns(c[2])
          : type === 'str' || type === 'e' ? unescapeXml(raw)
            : raw && numberText(raw, dates.has(Number(attr(c[1], 's'))));
      const col = columnIndex(attr(c[1], 'r'));
      while (cells.length < col) cells.push('');
      cells[col] = value;
      const formula = c[2].match(/<f[^>]*>\s*HYPERLINK\((?:"|&quot;)(.*?)(?:"|&quot;)/i)?.[1];
      if (formula) links.set(linkKey(rows.length, col), unescapeXml(formula));
    }
    if (!cells.some((v) => v?.trim())) continue;
    rowAt.set(Number(attr(m[1], 'r')), rows.length);
    rows.push(cells);
  }
  for (const m of xml.matchAll(/<hyperlink\s([^>]*)>/g)) {
    const ref = attr(m[1], 'ref');
    const row = rowAt.get(Number(ref.match(/\d+/)?.[0]));
    const url = targets.get(attr(m[1], 'r:id'));
    if (row !== undefined && url) links.set(linkKey(row, columnIndex(ref)), url);
  }
  return { rows, links };
}
