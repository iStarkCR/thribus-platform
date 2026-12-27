/** Anexos do campo de mensagem. No app do Mac, o arquivo solto que a ponte consegue ler fica onde está; o resto sobe pro bucket. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAppStore } from '@/hooks/useAppStore';
import { useAccess } from '@/hooks/useRole';
import { readDrop, splitDrop } from '@/lib/attachmentFiles';
import { droppedPaths, isMacApp } from '@/lib/native';
import { uploadAttachment, type Attachment } from '@/services/collaboratorChat';

const toast = (text: string) => useAppStore.getState().addToast(text, 'red');
const release = (list: Attachment[]) => list.forEach((a) => { if (a.previewUrl) URL.revokeObjectURL(a.previewUrl); });
const NONE: Attachment[] = [];

/**
 * Cada conversa guarda os próprios anexos ainda não enviados. Dois campos com o mesmo `shared`
 * passam a conversa de um pro outro com os anexos dela; quem criou o Map solta as miniaturas.
 */
export function useAttachments(userId: string | null, sessionId: string | null, onFolder: (path: string) => void, shared?: Map<string, Attachment[]>) {
  const { isAdmin, loading } = useAccess();
  const [attachments, set] = useState<Attachment[]>(NONE);
  const [uploading, setUploading] = useState(0);
  const current = useRef({ sessionId, attachments });
  current.current = { sessionId, attachments };
  const own = useRef(new Map<string, Attachment[]>());
  const kept = shared ?? own.current;
  // Na limpeza do layout: roda antes de o outro campo ler o Map, na mesma troca de tela.
  useLayoutEffect(() => {
    const list = (sessionId && kept.get(sessionId)) || NONE;
    current.current.attachments = list;
    set(list);
    return () => {
      const left = current.current.attachments;
      if (sessionId) kept.set(sessionId, left); else release(left);
    };
  }, [sessionId, kept]);
  useEffect(() => { const mine = own.current; return () => mine.forEach(release); }, []);

  async function add(files: File[]) {
    if (!userId) return;
    setUploading((n) => n + files.length);
    for (const file of files) {
      try {
        const att = await uploadAttachment(userId, sessionId, file);
        // Trocou de conversa durante o envio: o anexo não vai junto.
        if (current.current.sessionId !== sessionId) continue;
        const previewUrl = /^image\//.test(file.type) ? URL.createObjectURL(file) : undefined;
        set((prev) => [...prev, { ...att, previewUrl }]);
      } catch (e) {
        toast('Falha no anexo: ' + (e as Error).message);
      } finally {
        setUploading((n) => n - 1);
      }
    }
  }

  async function drop(e: React.DragEvent) {
    const { files, folder } = readDrop(e.dataTransfer); // o navegador esvazia o arrasto no primeiro await
    if (!files.length && !folder) return;
    const paths = isMacApp() ? await droppedPaths().catch(() => []) : [];
    if (!paths.length) {
      if (folder) toast('Pasta não vira anexo. Pra trabalhar numa pasta, use o botão “Pasta” da conversa.');
      await add(files);
      return;
    }
    const dir = paths.find((p) => p.dir);
    if (dir) onFolder(dir.path);
    const { local, upload } = splitDrop(paths.filter((p) => !p.dir), files, isAdmin && !loading);
    if (current.current.sessionId === sessionId) set((prev) => [...prev, ...local]);
    await add(upload);
  }

  function remove(path: string) {
    release(attachments.filter((a) => a.path === path));
    set((prev) => prev.filter((a) => a.path !== path));
  }

  return { attachments, uploading, add, drop, remove, set, kept };
}
