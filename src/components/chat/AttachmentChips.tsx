/** Anexos escolhidos no campo de mensagem, antes de enviar. */
import { FileText, Film, HardDrive, Loader2, X } from 'lucide-react';
import { useAppStore } from '@/hooks/useAppStore';
import type { Attachment } from '@/services/collaboratorChat';

export function AttachmentChips({ attachments, uploading, onRemove, className = '' }: {
  attachments: Attachment[]; uploading: number; onRemove: (path: string) => void; className?: string;
}) {
  const openLightbox = useAppStore((s) => s.openLightbox);
  if (!attachments.length && !uploading) return null;
  const images = attachments.filter((a) => a.previewUrl).map((a) => ({ url: a.previewUrl!, alt: a.name }));
  return (
    <div className={`flex flex-wrap gap-2 mb-2 px-1 ${className}`}>
      {attachments.map((a) => {
        const Icon = a.local ? HardDrive : /^video\//.test(a.mime) ? Film : FileText;
        return (
          <div key={a.path} title={a.local ?? a.name} className="flex items-center gap-1.5 pl-1.5 pr-1 py-1 rounded-lg bg-surface-3 border border-default text-[11.5px] text-creme-dim max-w-[200px]">
            {a.previewUrl ? (
              <button type="button" onClick={() => openLightbox(a.previewUrl!, a.name, images)} aria-label={`Ver ${a.name}`} className="shrink-0 cursor-zoom-in">
                <img src={a.previewUrl} alt="" className="w-6 h-6 rounded object-cover" />
              </button>
            ) : <Icon size={14} className="shrink-0 text-creme-faint" />}
            <span className="truncate">{a.name}</span>
            <button type="button" onClick={() => onRemove(a.path)} aria-label={`Tirar ${a.name}`} className="shrink-0 p-1 rounded text-creme-faint hover:text-semantic-red"><X size={13} /></button>
          </div>
        );
      })}
      {uploading > 0 && (
        <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-surface-3 border border-default text-[11.5px] text-creme-faint">
          <Loader2 size={12} className="animate-spin" /> enviando {uploading}…
        </div>
      )}
    </div>
  );
}
