/**
 * Imagem gerada pelo GPT → linha de markdown que o painel sabe abrir.
 *
 * O arquivo vai pro mesmo bucket privado dos anexos do chat e entra no texto como
 * `![Imagem gerada](anexo:<caminho>)`. No texto, e não numa coluna, porque assim aparece
 * igual no chat, no quadro de demandas e no retorno da demanda; o painel assina a URL na
 * hora de mostrar (URL assinada gravada no texto venceria).
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';

const REF = /!\[[^\]]*\]\(anexo:([^\s()]+)\)/g;
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

/** `upload(path, bytes, mime)` → { error }. `dir` = cópia local que Claude e GPT conseguem abrir. */
export function makeImageStore({ dir, upload }) {
  return {
    /** → { local, line }. Nunca rejeita: imagem que não subiu vira aviso com o caminho local. */
    async save(src, { userId, folder }) {
      let local = src;
      try {
        const ext = MIME[extname(src).toLowerCase()] ? extname(src).toLowerCase() : '.png';
        const file = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}-imagem-gpt${ext}`;
        mkdirSync(dir, { recursive: true });
        copyFileSync(src, join(dir, file));
        local = join(dir, file);
        const path = `${userId}/${folder}/${file}`;
        const bytes = readFileSync(local);
        let { error } = await upload(path, bytes, MIME[ext]);
        if (error) ({ error } = await upload(path, bytes, MIME[ext]));
        if (error) throw error;
        return { local, line: `![Imagem gerada](anexo:${path})` };
      } catch (e) {
        return { local, line: `_A imagem ficou pronta, mas não subiu pro painel (${e.message}). Está em \`${local}\`._` };
      }
    },
  };
}

/** Garante que as imagens aparecem: se o texto já posicionou alguma, respeita a escolha. */
export function withImages(text, images) {
  if (!images.length || images.some((i) => text.includes(i.line))) return text;
  return [text.trim(), ...images.map((i) => i.line)].filter(Boolean).join('\n\n');
}

/** Linhas de imagem do texto (o retorno da demanda corta texto longo; a imagem não pode sumir). */
export const imageLines = (text) => String(text ?? '').match(REF) ?? [];

/** Histórico que vai pro modelo: `anexo:` só existe no painel; ele precisa do arquivo local. */
export function localizeImages(text, dir) {
  return String(text ?? '').replace(REF, (_, path) => {
    const local = join(dir, basename(path));
    return existsSync(local) ? `[imagem gerada: ${local}]` : '[imagem gerada, visível no painel]';
  });
}
