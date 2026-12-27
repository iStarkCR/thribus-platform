/** Arquivos soltos ou guardados no Mac → anexos da conversa. */
import type { DroppedPath } from '@/lib/native';
import type { Attachment } from '@/services/collaboratorChat';

const UNKNOWN_MIME = 'application/octet-stream';

/** O que veio no arrasto. Pasta também aparece em `files`, como um arquivo que não dá pra ler: fica de fora. */
export function readDrop(data: Pick<DataTransfer, 'items' | 'files'>): { files: File[]; folder: boolean } {
  const items = Array.from(data.items).filter((i) => i.kind === 'file');
  if (!items.length) return { files: Array.from(data.files), folder: false };
  const isFolder = (i: DataTransferItem) => Boolean(i.webkitGetAsEntry()?.isDirectory);
  return {
    files: items.filter((i) => !isFolder(i)).map((i) => i.getAsFile()).filter((f): f is File => f !== null),
    folder: items.some(isFolder),
  };
}

// O macOS decompõe os acentos no caminho; o navegador nem sempre.
const sameFile = (p: DroppedPath, files: File[]) => files.find((f) => f.name.normalize() === p.name.normalize() && f.size === p.size);

// O que a ponte aceita ler direto do disco (localFile, em scripts/local-files.mjs). iCloud Drive e Google Drive moram na Library.
const BRIDGE_READS = /^(?:\/Volumes\/|\/Users\/(?!Shared\/)[^/]+\/(?!Library\/(?!Mobile Documents\/|CloudStorage\/)|\.ssh\/|\.thribus\/))/i;

/** Arquivos soltos no app do Mac: ficam no disco os que a ponte vai aceitar; os outros sobem. */
export function splitDrop(paths: DroppedPath[], files: File[], trusted: boolean): { local: Attachment[]; upload: File[] } {
  const local: Attachment[] = [];
  const upload: File[] = [];
  for (const p of paths) {
    const file = trusted && BRIDGE_READS.test(p.path) ? undefined : sameFile(p, files);
    if (file) upload.push(file); else local.push(localAttachment(p, files)); // sem o conteúdo na mão, a ponte explica o motivo
  }
  return { local, upload };
}

/** Anexo que fica no Mac. O caminho vem do sistema; tipo e miniatura, do arquivo que o navegador entregou no mesmo arrasto. */
export function localAttachment(p: DroppedPath, files: File[]): Attachment {
  const file = sameFile(p, files);
  return {
    path: `local:${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`,
    name: p.name.normalize(), mime: file?.type || UNKNOWN_MIME, size: p.size, local: p.path,
    ...(file && /^image\//.test(file.type) ? { previewUrl: URL.createObjectURL(file) } : {}),
  };
}

const UNITS = ['B', 'KB', 'MB', 'GB'];

export function formatSize(bytes: number): string {
  const unit = bytes ? Math.min(UNITS.length - 1, Math.floor(Math.log2(bytes) / 10)) : 0;
  const value = bytes / 1024 ** unit;
  return `${value.toLocaleString('pt-BR', { maximumFractionDigits: value < 10 ? 1 : 0 })} ${UNITS[unit]}`;
}
