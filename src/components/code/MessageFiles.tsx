import { useState } from 'react';
import { FileDiff, History, Loader2, Undo2 } from 'lucide-react';
import { btn } from '@/components/code/CodeStates';
import { useAppStore } from '@/hooks/useAppStore';
import { useCodePanel } from '@/hooks/useCodePanel';
import { askCode, type ChangeRange } from '@/services/codeWork';

/** Resumo do que a resposta mudou; abre o diff dela. */
export function ChangesChip({ changes }: { changes: ChangeRange & { files: number; add: number; del: number } }) {
  const show = useCodePanel((s) => s.show);
  return (
    <button onClick={() => show('changes', { from: changes.from, to: changes.to })} className={`${btn} mt-2.5`} title="Ver o que esta resposta mudou">
      <FileDiff size={13} className="text-brand-bright" /> {changes.files} {changes.files === 1 ? 'arquivo' : 'arquivos'}
      <span className="font-mono text-[11.5px]"><span className="text-semantic-green">+{changes.add}</span> <span className="text-semantic-red">−{changes.del}</span></span>
    </button>
  );
}

const WILL = { delete: 'apagar', recreate: 'recriar', revert: 'desfazer' };

/** Mostra o que vai mudar, confirma e volta os arquivos ao ponto. */
export async function restoreFiles(sessionId: string, point: string): Promise<boolean> {
  const { askConfirm, addToast } = useAppStore.getState();
  try {
    const { files } = await askCode(sessionId, 'restore_plan', { point });
    if (!files.length) { addToast('Os arquivos já estão como nesse ponto', 'green'); return false; }
    const list = files.slice(0, 8).map((f) => `${WILL[f.action]} ${f.path}`).join('\n') + (files.length > 8 ? `\ne mais ${files.length - 8}` : '');
    const yes = await askConfirm({
      title: `Voltar ${files.length} ${files.length === 1 ? 'arquivo' : 'arquivos'}?`,
      message: `${list}\n\nCommits, banco e o que já foi publicado não voltam. Dá pra desfazer depois.`, confirmLabel: 'Voltar', danger: true,
    });
    if (!yes) return false;
    await askCode(sessionId, 'restore', { point }, 40_000);
    return true;
  } catch (e) {
    addToast('Não voltei os arquivos: ' + (e as Error).message, 'red');
    return false;
  }
}

export function RestoredNote({ text, onUndo }: { text: string; onUndo?: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex flex-wrap items-center justify-center gap-2 text-[12.5px] text-creme-mute">
      <History size={13} className="text-brand-bright" /> {text}
      {onUndo && (
        <button disabled={busy} onClick={() => { setBusy(true); void onUndo().finally(() => setBusy(false)); }} className={btn}>
          {busy ? <Loader2 size={12} className="animate-spin" /> : <Undo2 size={12} />} Desfazer
        </button>
      )}
    </div>
  );
}
