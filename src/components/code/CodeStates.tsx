import type { ReactNode } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';

export function CodeLoading({ children }: { children: ReactNode }) {
  return <div className="flex items-center gap-2 px-4 py-6 text-[13px] text-creme-faint"><Loader2 size={14} className="animate-spin" /> {children}</div>;
}

export function CodeError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="m-4 flex items-start gap-2.5 rounded-xl border border-semantic-amber/30 bg-semantic-amber/10 px-3.5 py-3">
      <AlertTriangle size={15} className="mt-0.5 shrink-0 text-semantic-amber" />
      <div className="min-w-0 text-[13px] text-creme-dim">
        <div className="whitespace-pre-wrap break-words">{message}</div>
        {onRetry && <button onClick={onRetry} className="mt-1.5 font-semibold text-semantic-amber hover:underline">Tentar de novo</button>}
      </div>
    </div>
  );
}

export function CodeEmpty({ children }: { children: ReactNode }) {
  return <div className="px-5 py-8 text-[13.5px] leading-relaxed text-creme-mute">{children}</div>;
}

export const btn = 'inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-default bg-surface-3 text-[12.5px] font-semibold text-creme-dim hover:text-creme hover:bg-surface-hover disabled:opacity-50 transition-colors';
export const btnMain = 'inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand text-white text-[12.5px] font-semibold hover:bg-brand-bright disabled:opacity-50 transition-colors';
