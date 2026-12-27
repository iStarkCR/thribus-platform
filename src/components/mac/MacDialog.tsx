import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';

// `color-scheme` é o que deixa claros os ícones de calendário e relógio nativos no tema escuro.
export const schemeCls = '[color-scheme:dark] [.light_&]:[color-scheme:light]';
export const fieldCls = `${schemeCls} w-full min-h-11 px-3.5 py-2.5 rounded-xl bg-surface-2 border border-default text-[14px] text-creme placeholder-creme-faint focus:outline-none focus:border-brand transition-colors`;
export const primaryCls = 'min-h-10 px-4 rounded-xl text-[13px] font-semibold bg-brand text-white hover:bg-brand-bright disabled:opacity-40 transition-colors inline-flex items-center justify-center gap-1.5';
export const quietCls = 'min-h-10 px-4 rounded-xl text-[13px] font-semibold text-creme-mute hover:text-creme hover:bg-surface-hover disabled:opacity-40 transition-colors inline-flex items-center justify-center gap-1.5';

/** Mesma moldura dos diálogos do sistema (shared/Dialogs), com corpo livre. */
export function MacDialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 bg-black/55 backdrop-blur-sm flex items-center justify-center z-[70] p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className="bg-surface-1 border border-default rounded-2xl w-full max-w-md max-h-[85vh] flex flex-col shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between pl-5 pr-2.5 py-2 border-b border-default shrink-0">
          <h3 className="text-[15px] font-bold text-creme">{title}</h3>
          <button onClick={onClose} aria-label="Fechar" className="w-10 h-10 rounded-xl flex items-center justify-center text-creme-faint hover:text-creme hover:bg-surface-hover transition-colors"><X size={17} /></button>
        </div>
        <div className="p-5 overflow-y-auto min-h-0">{children}</div>
      </div>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block min-w-0 flex-1">
      <span className="block text-[12px] font-semibold text-creme-mute mb-1.5">{label}</span>
      {children}
    </label>
  );
}
