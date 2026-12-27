import { useEffect, useState } from 'react';
import { CheckCircle2, Circle, ExternalLink, GitMerge, GitPullRequest, Loader2, XCircle } from 'lucide-react';
import { btn, btnMain, CodeEmpty, CodeError, CodeLoading } from '@/components/code/CodeStates';
import { useAppStore } from '@/hooks/useAppStore';
import { useCodeRequest } from '@/hooks/useCodeRequest';
import { askCode, type PrCheck } from '@/services/codeWork';

const OPEN_PR = 'Rode os testes, faça o commit do que está pendente, suba a branch desta conversa e abra o PR com um resumo do que mudou e de como conferir. Me devolva o link.';
const STATE = { OPEN: 'aberto', MERGED: 'juntado', CLOSED: 'fechado' };
const ICON: Record<PrCheck['state'], JSX.Element> = {
  ok: <CheckCircle2 size={15} className="text-semantic-green" aria-label="passou" />,
  fail: <XCircle size={15} className="text-semantic-red" aria-label="falhou" />,
  running: <Loader2 size={15} className="animate-spin text-gold-bright" aria-label="rodando" />,
};

export function PrTab({ sessionId, onSend }: { sessionId: string; onSend: (text: string) => Promise<boolean> }) {
  const { data, error, reload } = useCodeRequest(sessionId, () => askCode(sessionId, 'pr', {}));
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const id = setInterval(() => { if (!document.hidden) void reload(true); }, 20_000);
    return () => clearInterval(id);
  }, [reload]);

  const act = async (run: () => Promise<unknown>) => {
    setBusy(true);
    try { await run(); } catch (e) { useAppStore.getState().addToast((e as Error).message, 'red'); }
    await reload(true);
    setBusy(false);
  };
  if (!data) return error ? <CodeError message={error} onRetry={() => void reload()} /> : <CodeLoading>Consultando o GitHub…</CodeLoading>;
  const { pr, watch } = data;
  if (!pr) {
    return (
      <CodeEmpty>
        <p>A branch {data.branch ? <code className="font-mono text-creme">{data.branch}</code> : 'desta pasta'} ainda não tem PR.</p>
        <button onClick={() => void onSend(OPEN_PR)} className={`${btnMain} mt-3`}><GitPullRequest size={13} /> Pedir pra abrir o PR</button>
      </CodeEmpty>
    );
  }
  const open = pr.state === 'OPEN';
  const on = Boolean(watch?.on && watch.number === pr.number);
  const ready = open && !pr.draft && pr.mergeable === 'MERGEABLE' && !['CHANGES_REQUESTED', 'REVIEW_REQUIRED'].includes(pr.review ?? '') &&
    pr.checks.length > 0 && pr.checks.every((c) => c.state === 'ok');
  const set = (next: { on: boolean; merge: boolean }) => act(() => askCode(sessionId, 'pr_watch', next));
  const merge = async () => {
    const yes = await useAppStore.getState().askConfirm({ title: `Juntar o PR nº ${pr.number}?`, message: `As mudanças entram na ${pr.base}.`, confirmLabel: 'Juntar' });
    if (yes) await act(() => askCode(sessionId, 'pr_merge', {}, 50_000));
  };
  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-4">
      {error && <CodeError message={error} />}
      <div>
        <div className="text-[15px] font-bold text-creme">{pr.title}</div>
        <div className="mt-0.5 text-[12.5px] text-creme-faint">nº {pr.number} · {pr.draft ? 'rascunho' : STATE[pr.state]} · {pr.branch} → {pr.base}</div>
        <div className="mt-2.5 flex flex-wrap gap-2">
          <a href={pr.url} target="_blank" rel="noopener noreferrer" className={btn}><ExternalLink size={13} /> Abrir no GitHub</a>
          {open && <button onClick={() => void merge()} disabled={!ready || busy} title={ready ? undefined : 'Só com todos os checks passando e sem conflito'} className={btnMain}><GitMerge size={13} /> Juntar</button>}
        </div>
      </div>

      {open && pr.mergeable === 'CONFLICTING' && <CodeError message={`Tem conflito com a ${pr.base}.`} />}

      <div>
        <h3 className="mb-1.5 text-[12px] font-semibold text-creme-mute">Checks</h3>
        {pr.checks.length === 0
          ? <p className="flex items-center gap-2 text-[13px] text-creme-mute"><Circle size={14} /> Nenhum check neste PR.</p>
          : <ul className="divide-y divide-default rounded-xl border border-default">
              {pr.checks.map((c, i) => (
                <li key={`${c.name}${i}`} className="flex items-center gap-2.5 px-3 py-2 text-[13px] text-creme-dim">
                  {ICON[c.state]}<span className="flex-1 min-w-0 truncate">{c.name}</span>
                  {c.url && /^https:\/\//.test(c.url) && <a href={c.url} target="_blank" rel="noopener noreferrer" className="text-[12px] text-creme-faint hover:text-creme">log</a>}
                </li>
              ))}
            </ul>}
      </div>

      {open && (
        <div className="space-y-2.5">
          <Toggle on={on} disabled={busy} label="Corrigir sozinho" hint="Check quebrado ou conflito vira pedido nesta conversa. Até 3 tentativas." onChange={(v) => void set({ on: v, merge: v && Boolean(watch?.merge) })} />
          <Toggle on={on && Boolean(watch?.merge)} disabled={busy || pr.checks.length === 0} label="Juntar quando tudo passar" hint={pr.checks.length === 0 ? 'Precisa de pelo menos um check no repositório.' : `Entra na ${pr.base} sem perguntar.`} onChange={(v) => void set({ on: on || v, merge: v })} />
        </div>
      )}
    </div>
  );
}

function Toggle({ on, label, hint, disabled, onChange }: { on: boolean; label: string; hint: string; disabled: boolean; onChange: (v: boolean) => void }) {
  return (
    <button role="switch" aria-checked={on} disabled={disabled} onClick={() => onChange(!on)} className="w-full flex items-center gap-3 text-left disabled:opacity-50">
      <span className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${on ? 'bg-brand' : 'bg-surface-3 border border-default'}`}>
        <span className={`absolute top-1/2 h-3.5 w-3.5 -translate-y-1/2 rounded-full bg-white transition-[left] ${on ? 'left-[19px]' : 'left-[3px]'}`} />
      </span>
      <span className="min-w-0"><span className="block text-[13px] font-semibold text-creme">{label}</span><span className="block text-[12px] text-creme-faint">{hint}</span></span>
    </button>
  );
}
