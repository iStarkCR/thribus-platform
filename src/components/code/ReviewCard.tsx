import { useContext } from 'react';
import { CheckCircle2, ShieldCheck, Wrench } from 'lucide-react';
import { btn, btnMain } from '@/components/code/CodeStates';
import { HasCodePanel, LocalPathContext } from '@/components/shared/LocalPathContext';
import { useCodePanel } from '@/hooks/useCodePanel';
import type { Finding, Review } from '@/lib/review';

const LEVEL: Record<Finding['severity'], { label: string; cls: string }> = {
  critical: { label: 'Crítico', cls: 'bg-semantic-red/15 text-semantic-red' },
  important: { label: 'Importante', cls: 'bg-semantic-amber/15 text-semantic-amber' },
  minor: { label: 'Menor', cls: 'bg-surface-3 text-creme-mute' },
};
const place = (f: Finding) => (f.file ? `${f.file}${f.line ? `:${f.line}` : ''}` : '');
const ask = (f: Finding) => `${place(f) ? `${place(f)}: ` : ''}${f.title}`;

const code = (t: string) => t.split(/`([^`]+)`/).map((x, i) => (i % 2 ? <code key={i} className="font-mono text-[0.92em] text-creme">{x}</code> : x));

/** Bloco ```review: achados da revisão de código. */
export function ReviewCard({ review, onAction }: { review: Review; onAction?: (t: string) => void }) {
  const openFile = useCodePanel((s) => s.openFile);
  const openPath = useContext(LocalPathContext);
  const inPanel = useContext(HasCodePanel);
  const { findings, summary } = review;
  return (
    <div className="my-3 overflow-hidden rounded-xl border border-default bg-surface-1/70">
      <div className="flex flex-wrap items-center gap-2.5 border-b border-default px-4 py-3">
        {findings.length ? <ShieldCheck size={16} className="shrink-0 text-brand-bright" /> : <CheckCircle2 size={16} className="shrink-0 text-semantic-green" />}
        <div className="min-w-[160px] flex-1 text-[14px] text-creme">
          <span className="font-semibold">{findings.length ? `${findings.length} ${findings.length === 1 ? 'achado' : 'achados'}` : 'Nenhum achado'}</span>
          {summary && <span className="text-creme-mute"> · {summary}</span>}
        </div>
        {onAction && findings.length > 1 && (
          <button onClick={() => onAction(`Corrija todos os achados da revisão:\n${findings.map((f, i) => `${i + 1}. ${ask(f)}`).join('\n')}`)} className={btnMain}><Wrench size={13} /> Corrigir todos</button>
        )}
      </div>
      <ul className="divide-y divide-default">
        {findings.map((f, i) => (
          <li key={i} className="px-4 py-3">
            <div className="flex items-start gap-2.5">
              <span className={`mt-0.5 shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${LEVEL[f.severity].cls}`}>{LEVEL[f.severity].label}</span>
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-semibold leading-snug text-creme">{code(f.title)}</div>
                {f.file && (inPanel || openPath
                  ? <button onClick={() => (inPanel ? openFile(f.file!, f.line) : openPath!(place(f), 'open'))} className="mt-0.5 block max-w-full truncate font-mono text-[12px] text-brand-bright hover:underline">{place(f)}</button>
                  : <div className="mt-0.5 truncate font-mono text-[12px] text-creme-mute">{place(f)}</div>)}
                {f.detail && <p className="mt-1 text-[13.5px] leading-relaxed text-creme-dim">{code(f.detail)}</p>}
                {f.fix && <p className="mt-1 text-[13.5px] leading-relaxed text-creme-mute"><span className="font-semibold">Correção:</span> {code(f.fix)}</p>}
                {onAction && <button onClick={() => onAction(`Corrija este achado da revisão: ${ask(f)}`)} className={`${btn} mt-2`}><Wrench size={12} /> Corrigir</button>}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
