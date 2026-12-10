// Edge Function: idea-simulator-extract — extrai o texto de 1 PDF que o
// Simulador de Ideias subiu no Storage (chat-attachments, pasta do próprio
// usuário). PDF só de imagem volta com scanned=true e a UI pede o texto colado.
//
// Deploy: supabase functions deploy idea-simulator-extract

import { extractText, getDocumentProxy } from 'npm:unpdf@3.0.0';
import { HttpError, json, requireSuperAdmin, serveJson } from '../_shared/sim.ts';

const BUCKET = 'chat-attachments';
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_PAGES = 60;
const MAX_CHARS = 300_000;
const MIN_USEFUL_CHARS = 200;

function isPdf(bytes: Uint8Array): boolean {
  // Leitores aceitam até 1 KB de lixo antes da assinatura.
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  return head.includes('%PDF-');
}

function cleanText(raw: string): string {
  return raw
    // deno-lint-ignore no-control-regex -- remove lixo de controle que o pdf.js deixa no texto
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u00AD\uFFFD]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

serveJson(async (req, body) => {
  const { uid, admin } = await requireSuperAdmin(req);

  const path = typeof body.path === 'string' ? body.path.trim() : '';
  if (!path) throw new HttpError(400, 'path obrigatório');
  // Allowlist of what uploadMaterial generates: storage-js does not encode the path and the
  // URL gets normalized later ('%2e', '\\', TAB/LF/CR), which could escape the prefix check.
  if (
    !path.startsWith(`${uid}/idea-simulator/`) || path.includes('..') || !/^[\w./-]+$/.test(path) ||
    path.length > 512
  ) {
    throw new HttpError(403, 'arquivo fora da pasta do simulador');
  }

  const { data: blob, error } = await admin.storage.from(BUCKET).download(path);
  if (error || !blob) {
    const status = (error as { status?: number } | null)?.status;
    if (status === 400 || status === 404 || !error) throw new HttpError(404, 'arquivo não encontrado no storage');
    throw new HttpError(502, `falha ao baixar o PDF: ${error.message}`);
  }
  if (blob.size > MAX_BYTES) throw new HttpError(413, 'PDF maior que 10 MB');

  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (!isPdf(bytes)) throw new HttpError(400, 'o arquivo não é um PDF válido');

  let pdf: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    pdf = await getDocumentProxy(bytes);
  } catch (e) {
    if ((e as Error)?.name === 'PasswordException') {
      throw new HttpError(400, 'PDF protegido por senha — remova a senha ou cole o texto');
    }
    throw new HttpError(400, 'não consegui abrir este PDF (arquivo corrompido ou formato não suportado) — cole o texto');
  }

  try {
    const total = pdf.numPages;
    const pages = Array.from({ length: Math.min(total, MAX_PAGES) }, (_, i) => i + 1);
    const { text: merged } = await extractText(pdf, { mergePages: true, pages });

    let text = cleanText(merged);
    let truncated = total > MAX_PAGES;
    if (text.length > MAX_CHARS) {
      text = text.slice(0, MAX_CHARS);
      truncated = true;
    }
    const useful = (text.match(/[\p{L}\p{N}]/gu) ?? []).length;

    return json({
      text,
      pages: total,
      chars: text.length,
      scanned: useful < MIN_USEFUL_CHARS,
      truncated,
    });
  } catch (e) {
    throw new HttpError(500, `falha ao extrair o texto do PDF: ${(e as Error)?.message ?? 'erro desconhecido'}`);
  } finally {
    await pdf.loadingTask.destroy().catch(() => {});
  }
});
