import { useMemo } from 'react';
import { splitLine, type OpenPath } from '@/components/shared/LocalPathContext';
import { useAppStore } from '@/hooks/useAppStore';
import { useCodePanel } from '@/hooks/useCodePanel';
import { isMacApp, openLocalPath } from '@/lib/native';
import { askCode } from '@/services/codeWork';

const FOLDER_MS = 60_000;
const folders = new Map<string, { at: number; cwd: Promise<string> }>();

function folderOf(sessionId: string): Promise<string> {
  const known = folders.get(sessionId);
  if (known && Date.now() - known.at < FOLDER_MS) return known.cwd;
  const cwd = askCode(sessionId, 'info', {}).then((i) => i.cwd);
  folders.set(sessionId, { at: Date.now(), cwd });
  cwd.catch(() => folders.delete(sessionId));
  return cwd;
}

async function openOnMac(sessionId: string | null, target: string, how: 'open' | 'reveal') {
  const { path, line } = splitLine(target);
  try {
    let base: string | undefined;
    if (!/^[~/]/.test(path)) {
      if (!sessionId) throw new Error('a conversa ainda não tem pasta');
      base = await folderOf(sessionId);
    }
    await openLocalPath(path, { line, base, reveal: how === 'reveal' });
  } catch (e) {
    useAppStore.getState().addToast('Não abri o arquivo: ' + (e as Error).message, 'red');
  }
}

/** Abre no Mac os caminhos citados na conversa; fora do app do Mac, no painel de código. */
export function useOpenPath(sessionId: string | null, hasFolder: boolean): OpenPath | null {
  return useMemo(() => {
    if (isMacApp()) return (target, how) => { void openOnMac(sessionId, target, how); };
    if (!sessionId || !hasFolder) return null;
    return (target) => {
      const { path, line } = splitLine(target);
      useCodePanel.getState().openFile(path, line);
    };
  }, [sessionId, hasFolder]);
}
