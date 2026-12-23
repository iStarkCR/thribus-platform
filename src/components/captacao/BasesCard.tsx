import { clsx } from 'clsx';
import { FileSpreadsheet, Layers, Pencil, Search, Trash2, Upload, type LucideIcon } from 'lucide-react';
import type { ProspectBase } from '@/lib/prospects';

interface Props {
  bases: ProspectBase[];
  current: string | null;
  onOpen: (id: string | null) => void;
  onImport: () => void;
  onRename: (b: ProspectBase) => void;
  onDelete: (b: ProspectBase) => void;
}

export function BasesCard({ bases, current, onOpen, onImport, onRename, onDelete }: Props) {
  const total = bases.reduce((n, b) => n + b.count, 0);
  return (
    <section className="card p-3.5" aria-label="Minhas bases">
      <div className="flex items-center justify-between mb-2.5">
        <h2 className="text-[13.5px] font-bold text-creme">Minhas bases</h2>
        <button onClick={onImport} className="btn btn-ghost !px-2.5"><Upload size={13} /> Subir planilha</button>
      </div>
      <ul className="space-y-0.5 max-h-[340px] overflow-y-auto -mx-1.5 px-1.5">
        <Item icon={Layers} label="Todas as empresas" count={total} active={current === null} onClick={() => onOpen(null)} />
        {bases.map((b) => (
          <Item
            key={b.id} icon={b.source === 'google' ? Search : FileSpreadsheet} label={b.name} count={b.count}
            active={current === b.id} onClick={() => onOpen(b.id)}
            actions={(
              <>
                <button onClick={() => onRename(b)} aria-label={`Renomear ${b.name}`} className="p-1.5 text-creme-mute hover:text-creme"><Pencil size={13} /></button>
                <button onClick={() => onDelete(b)} aria-label={`Apagar ${b.name}`} className="p-1.5 text-creme-mute hover:text-semantic-red"><Trash2 size={13} /></button>
              </>
            )}
          />
        ))}
      </ul>
    </section>
  );
}

function Item({ icon: Icon, label, count, active, onClick, actions }: {
  icon: LucideIcon; label: string; count: number; active: boolean; onClick: () => void; actions?: React.ReactNode;
}) {
  return (
    <li className={clsx('group flex items-center rounded-lg transition-colors', active ? 'bg-brand/20' : 'hover:bg-surface-hover')}>
      <button onClick={onClick} aria-current={active} title={label} className="min-w-0 flex-1 flex items-center gap-2 h-9 pl-2.5 text-left">
        <Icon size={14} className={clsx('shrink-0', active ? 'text-brand-bright' : 'text-creme-mute')} />
        <span className={clsx('flex-1 truncate text-[13px]', active ? 'font-semibold text-creme' : 'text-creme-dim')}>{label}</span>
      </button>
      {actions && <span className="hidden group-hover:flex group-focus-within:flex shrink-0">{actions}</span>}
      <span className={clsx('px-2.5 text-[12px] font-mono tabular-nums text-creme-mute', actions && 'group-hover:hidden group-focus-within:hidden')}>{count.toLocaleString('pt-BR')}</span>
    </li>
  );
}
