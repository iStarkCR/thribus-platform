import { useEffect, useState } from 'react';
import { Loader2, Play } from 'lucide-react';
import { listShortcuts, runShortcut } from '@/lib/native';
import { Field, MacDialog, fieldCls, primaryCls, quietCls } from '@/components/mac/MacDialog';

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

export function ShortcutPickerDialog({ input: initialInput = '', onUse, onClose }: {
  input?: string;
  onUse: (text: string) => void;
  onClose: () => void;
}) {
  const [names, setNames] = useState<string[] | null>(null);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [input, setInput] = useState(initialInput);
  const [running, setRunning] = useState(false);
  const [output, setOutput] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listShortcuts().then(setNames).catch((e: Error) => { setNames([]); setError(e.message); });
  }, []);

  const found = (names ?? []).filter((n) => plain(n).includes(plain(query.trim())));
  const target = picked ?? (query.trim() ? found[0] ?? null : null);

  async function run(name: string) {
    if (running) return;
    setPicked(name); setRunning(true); setOutput(null); setError(null);
    try { setOutput(await runShortcut(name, input.trim() ? input : undefined)); }
    catch (e) { setError((e as Error).message); }
    finally { setRunning(false); }
  }

  return (
    <MacDialog title="Rodar um atalho do Mac" onClose={onClose}>
      <div className="space-y-4">
        <Field label="Atalho">
          <input
            autoFocus
            value={query}
            onChange={(e) => { setQuery(e.target.value); setPicked(null); }}
            onKeyDown={(e) => { if (e.key === 'Enter' && target) { e.preventDefault(); void run(target); } }}
            placeholder="Buscar pelo nome"
            className={fieldCls}
          />
        </Field>
        <div className="max-h-52 overflow-y-auto rounded-xl border border-default" aria-label="Atalhos">
          {names === null && <p className="px-3.5 py-3 text-[13px] text-creme-faint">Procurando seus atalhos…</p>}
          {names !== null && !found.length && (
            <p className="px-3.5 py-3 text-[13px] text-creme-faint">{names.length ? 'Nenhum atalho com esse nome.' : 'Nenhum atalho encontrado. Crie um no app Atalhos.'}</p>
          )}
          {found.map((name) => (
            <button
              key={name}
              onClick={() => setPicked(name)}
              onDoubleClick={() => void run(name)}
              aria-pressed={target === name}
              className={`w-full min-h-10 px-3.5 py-2 text-left text-[13.5px] transition-colors ${target === name ? 'bg-brand/15 text-creme font-semibold' : 'text-creme-dim hover:bg-surface-hover hover:text-creme'}`}
            >
              {name}
            </button>
          ))}
        </div>
        <Field label="Texto para o atalho (opcional)">
          <textarea value={input} onChange={(e) => setInput(e.target.value)} rows={3} className={`${fieldCls} resize-none leading-relaxed`} />
        </Field>
        {error && <p role="alert" className="text-[13px] text-semantic-red break-words">{error}</p>}
        {output !== null && (
          <div role="status">
            <div className="text-[12px] font-semibold text-creme-mute mb-1.5">Resultado</div>
            {output.trim()
              ? <pre className="max-h-48 overflow-auto rounded-xl bg-surface-2 border border-default px-3.5 py-2.5 text-[13px] text-creme whitespace-pre-wrap break-words font-sans">{output}</pre>
              : <p className="text-[13px] text-creme-mute">O atalho rodou e não devolveu texto.</p>}
          </div>
        )}
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className={quietCls}>Fechar</button>
          <button onClick={() => { if (target) void run(target); }} disabled={!target || running} className={output?.trim() ? quietCls : primaryCls}>
            {running ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />} {running ? 'Rodando…' : output === null ? 'Rodar' : 'Rodar de novo'}
          </button>
          {output?.trim() && <button onClick={() => { onUse(output); onClose(); }} className={primaryCls}>Pôr na mensagem</button>}
        </div>
      </div>
    </MacDialog>
  );
}
