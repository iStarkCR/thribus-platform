import { useRef, useState } from 'react';
import { clsx } from 'clsx';
import { Check, CloudUpload, FileCode2, FileText, FileType2, Loader2, Lock, TriangleAlert, Users, X } from 'lucide-react';
import type { Audience } from '@/lib/ideaSimModel';
import { useAppStore } from '@/hooks/useAppStore';

export interface DraftMaterial { id: string; file: File; audience: Audience }
export type MaterialKind = 'pdf' | 'md' | 'txt';
export interface DraftFileState { state: 'working' | 'ok' | 'warn' | 'error'; note?: string }

const MAX_FILES = 5;
const MAX_PDF_BYTES = 10 * 1024 * 1024;
const MAX_TEXT_BYTES = 2 * 1024 * 1024;
const ACCEPT = '.md,.markdown,.txt,.pdf,text/plain,text/markdown,application/pdf';
// Material de uso interno (o cliente nunca veria): personas não reagem a ele, só a IA revisa.
const INTERNAL_NAME = /playbook|interno|internal|roteiro|script|treinamento|processo|manual|obje[cç]/i;

export function materialKind(name: string): MaterialKind | null {
  const ext = (name.toLowerCase().split('.').pop() ?? '');
  if (ext === 'pdf') return 'pdf';
  if (ext === 'md' || ext === 'markdown') return 'md';
  if (ext === 'txt') return 'txt';
  return null;
}

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}

export const KIND_META: Record<MaterialKind, { Icon: typeof FileText; label: string; tone: string }> = {
  pdf: { Icon: FileType2, label: 'PDF', tone: 'text-semantic-red bg-semantic-red/10 border-semantic-red/25' },
  md: { Icon: FileCode2, label: 'MD', tone: 'text-semantic-blue bg-semantic-blue/10 border-semantic-blue/25' },
  txt: { Icon: FileText, label: 'TXT', tone: 'text-creme-dim bg-creme/[0.05] border-default' },
};

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

interface Props {
  files: DraftMaterial[];
  onChange: (files: DraftMaterial[]) => void;
  disabled?: boolean;
  fileStates?: Record<string, DraftFileState>;
}

export function MaterialDropzone({ files, onChange, disabled, fileStates }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragDepth, setDragDepth] = useState(0);
  const dragging = dragDepth > 0 && !disabled;
  const full = files.length >= MAX_FILES;

  const add = (list: File[]) => {
    if (disabled || list.length === 0) return;
    const rejected: string[] = [];
    const next = [...files];
    for (const file of list) {
      const kind = materialKind(file.name);
      if (!kind) { rejected.push(`${file.name}: use .pdf, .md ou .txt`); continue; }
      if (file.size === 0) { rejected.push(`${file.name}: arquivo vazio`); continue; }
      if (file.size > (kind === 'pdf' ? MAX_PDF_BYTES : MAX_TEXT_BYTES)) {
        rejected.push(`${file.name}: acima de ${kind === 'pdf' ? '10' : '2'} MB`);
        continue;
      }
      if (next.some((d) => d.file.name === file.name && d.file.size === file.size)) continue;
      if (next.length >= MAX_FILES) { rejected.push(`máximo de ${MAX_FILES} arquivos`); break; }
      next.push({ id: newId(), file, audience: INTERNAL_NAME.test(file.name) ? 'interno' : 'cliente' });
    }
    if (next.length !== files.length) onChange(next);
    if (rejected.length) useAppStore.getState().addToast(rejected.join(' · '), 'amber');
  };

  const open = () => { if (!disabled && !full) inputRef.current?.click(); };

  return (
    <div>
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled || full}
        onClick={open}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } }}
        onDragEnter={(e) => { e.preventDefault(); setDragDepth((d) => d + 1); }}
        onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = disabled ? 'none' : 'copy'; }}
        onDragLeave={(e) => { e.preventDefault(); setDragDepth((d) => Math.max(0, d - 1)); }}
        onDrop={(e) => { e.preventDefault(); setDragDepth(0); add(Array.from(e.dataTransfer.files)); }}
        className={clsx(
          'group relative flex items-center gap-4 rounded-xl border border-dashed px-4 py-4 outline-none transition-all duration-200 ease-out',
          disabled ? 'cursor-not-allowed opacity-60 border-default'
            : full ? 'cursor-default border-default bg-surface-0/30'
            : 'cursor-pointer',
          dragging
            ? 'border-brand bg-brand/[0.08] shadow-glow scale-[1.01]'
            : !disabled && !full && 'border-hover bg-surface-0/40 hover:border-brand/50 hover:bg-brand/[0.03] focus-visible:border-brand/60',
        )}
      >
        <span
          className={clsx(
            'w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 transition-all duration-200',
            dragging
              ? 'bg-brand/20 border-brand/50 text-brand-bright -translate-y-0.5'
              : 'bg-surface-3 border-default text-creme-mute group-hover:text-brand-bright group-hover:border-brand/30',
          )}
        >
          <CloudUpload size={20} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold text-creme">
            {dragging ? 'Solte para anexar' : full ? 'Limite de 5 arquivos atingido' : 'Arraste o material ou clique para escolher'}
          </p>
          <p className="text-[11.5px] text-creme-faint mt-0.5">
            Pitch, proposta, playbook · PDF até 10 MB · MD/TXT até 2 MB · até 5 arquivos
          </p>
        </div>
        <div className="hidden md:flex items-center gap-1.5 shrink-0">
          {(['pdf', 'md', 'txt'] as MaterialKind[]).map((k) => (
            <span key={k} className={clsx('text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-md border', KIND_META[k].tone)}>
              {KIND_META[k].label}
            </span>
          ))}
        </div>
      </div>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={ACCEPT}
        className="hidden"
        onChange={(e) => { add(Array.from(e.target.files ?? [])); e.target.value = ''; }}
      />

      {files.length > 0 && (
        <>
          <ul className="mt-2.5 space-y-1.5">
            {files.map((d) => (
              <FileRow
                key={d.id}
                draft={d}
                state={fileStates?.[d.id]}
                disabled={disabled}
                onAudience={(audience) => onChange(files.map((x) => (x.id === d.id ? { ...x, audience } : x)))}
                onRemove={() => onChange(files.filter((x) => x.id !== d.id))}
              />
            ))}
          </ul>
          <p className="mt-2 text-[11px] text-creme-faint flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1">
              <Users size={11} className="text-brand-bright" />
              <span><b className="text-creme-mute font-semibold">Cliente</b>: as personas reagem a ele</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <Lock size={11} className="text-gold-bright" />
              <span><b className="text-creme-mute font-semibold">Interno</b>: só a IA revisa (playbook, roteiro)</span>
            </span>
          </p>
        </>
      )}
    </div>
  );
}

function FileRow({ draft, state, disabled, onAudience, onRemove }: {
  draft: DraftMaterial;
  state?: DraftFileState;
  disabled?: boolean;
  onAudience: (a: Audience) => void;
  onRemove: () => void;
}) {
  const meta = KIND_META[materialKind(draft.file.name) ?? 'txt'];
  return (
    <li
      className={clsx(
        'flex items-center gap-3 rounded-lg border bg-surface-2 pl-2 pr-1.5 py-1.5 animate-toast-in transition-colors',
        state?.state === 'error' ? 'border-semantic-red/40' : state?.state === 'warn' ? 'border-semantic-amber/40' : 'border-default',
      )}
    >
      <span className={clsx('w-8 h-8 rounded-md border flex items-center justify-center shrink-0', meta.tone)}>
        <meta.Icon size={15} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[12.5px] font-semibold text-creme truncate" title={draft.file.name}>{draft.file.name}</p>
        <p className="text-[10.5px] font-mono text-creme-faint flex items-center gap-1.5 min-w-0">
          <span className="shrink-0">{meta.label} · {fmtBytes(draft.file.size)}</span>
          {state && <StateNote state={state} />}
        </p>
      </div>
      <AudienceToggle value={draft.audience} onChange={onAudience} disabled={disabled} />
      <button
        type="button"
        onClick={onRemove}
        disabled={disabled}
        title="Remover"
        className="w-7 h-7 rounded-md flex items-center justify-center text-creme-faint hover:text-semantic-red hover:bg-semantic-red/10 transition-colors disabled:opacity-40 disabled:pointer-events-none"
      >
        <X size={14} />
      </button>
    </li>
  );
}

function StateNote({ state }: { state: DraftFileState }) {
  const cls = {
    working: 'text-brand-bright',
    ok: 'text-semantic-green',
    warn: 'text-semantic-amber',
    error: 'text-semantic-red',
  }[state.state];
  const Icon = state.state === 'working' ? Loader2 : state.state === 'ok' ? Check : TriangleAlert;
  return (
    <span className={clsx('inline-flex items-center gap-1 min-w-0', cls)}>
      <span className="text-creme-faint">·</span>
      <Icon size={10} className={clsx('shrink-0', state.state === 'working' && 'animate-spin')} />
      {state.note && <span className="truncate">{state.note}</span>}
    </span>
  );
}

function AudienceToggle({ value, onChange, disabled }: { value: Audience; onChange: (a: Audience) => void; disabled?: boolean }) {
  return (
    <div className="flex items-center rounded-md border border-default bg-surface-1 p-0.5 shrink-0">
      {(['cliente', 'interno'] as Audience[]).map((a) => {
        const active = value === a;
        const Icon = a === 'cliente' ? Users : Lock;
        return (
          <button
            key={a}
            type="button"
            disabled={disabled}
            onClick={() => onChange(a)}
            title={a === 'cliente' ? 'As personas reagem a este material' : 'Só a IA revisa — as personas não veem'}
            className={clsx(
              'flex items-center gap-1 px-2 py-1 rounded-[7px] text-[11px] font-semibold transition-colors disabled:pointer-events-none',
              active
                ? a === 'cliente' ? 'bg-brand/15 text-brand-bright' : 'bg-gold/15 text-gold-bright'
                : 'text-creme-faint hover:text-creme',
            )}
          >
            <Icon size={11} />
            <span className="hidden sm:inline">{a === 'cliente' ? 'Cliente' : 'Interno'}</span>
          </button>
        );
      })}
    </div>
  );
}
