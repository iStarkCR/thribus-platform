import { useMemo, useState } from 'react';
import { clsx } from 'clsx';
import { FileSpreadsheet, Loader2, Upload } from 'lucide-react';
import { Modal } from '@/components/shared/Modal';
import {
  classify, COLUMN_FIELDS, dedupe, guessColumns, readProspects, UNCLASSIFIED,
  type ColumnTarget, type ProspectBase, type ProspectInput,
} from '@/lib/prospects';
import { readSheets, toTable, type Sheet } from '@/lib/sheetReader';

const n = (v: number) => v.toLocaleString('pt-BR');

interface Props {
  bases: ProspectBase[];
  onImport: (target: { baseId: string } | { name: string }, rows: ProspectInput[], onProgress: (done: number) => void) => Promise<void>;
  onClose: () => void;
}

export function ImportModal({ bases, onImport, onClose }: Props) {
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [sheetAt, setSheetAt] = useState(0);
  const [columns, setColumns] = useState<ColumnTarget[]>([]);
  const [baseId, setBaseId] = useState('');
  const [name, setName] = useState('');
  const [standard, setStandard] = useState(false);
  const [state, setState] = useState<'idle' | 'reading' | 'saving'>('idle');
  const [done, setDone] = useState(0);
  const [error, setError] = useState('');
  const [over, setOver] = useState(false);

  const table = useMemo(() => (sheets[sheetAt] ? toTable(sheets[sheetAt]) : null), [sheets, sheetAt]);
  const all = useMemo(() => (table ? readProspects(table, columns) : []), [table, columns]);
  const rows = useMemo(() => {
    const unique = dedupe(all);
    if (!standard) return unique;
    return unique.map((p) => {
      const segment = classify(p.segment, p.category, p.name);
      return segment === UNCLASSIFIED ? p : { ...p, segment };
    });
  }, [all, standard]);

  const openSheet = (list: Sheet[], at: number) => {
    setSheets(list);
    setSheetAt(at);
    setColumns(guessColumns(toTable(list[at])));
  };

  const read = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    setState('reading');
    await new Promise((r) => setTimeout(r, 50)); // pinta o "Lendo" antes de travar na leitura
    try {
      openSheet(await readSheets(file), 0);
      setName(file.name.replace(/\.\w+$/, '').replace(/_/g, ' '));
    } catch (e) {
      setError((e as Error).message);
    }
    setState('idle');
  };

  const save = async () => {
    setError('');
    setState('saving');
    try {
      await onImport(baseId ? { baseId } : { name: name.trim() }, rows, setDone);
    } catch (e) {
      setError(`Não consegui subir tudo: ${(e as Error).message}. Pode tentar de novo, nada fica repetido.`);
      setState('idle');
    }
  };

  const hasName = columns.includes('name');
  const saving = state === 'saving';

  return (
    <Modal
      title="Subir planilha" subtitle={table ? 'Confira onde cada coluna entra' : 'Excel (.xlsx) ou CSV'}
      onClose={saving ? () => {} : onClose} maxWidth={table ? '860px' : '520px'}
      footer={table && (
        <>
          <span className="mr-auto text-[13px] text-creme-mute" aria-live="polite">
            {!hasName ? 'Marque qual coluna é a empresa'
              : saving ? `Subindo ${n(done)} de ${n(rows.length)}`
                : all.length > rows.length ? `Repetidas na planilha, serão juntadas: ${n(all.length - rows.length)}` : ''}
          </span>
          <button onClick={() => setSheets([])} disabled={saving} className="btn btn-ghost">Trocar arquivo</button>
          <button onClick={save} disabled={saving || !hasName || !rows.length || (!baseId && !name.trim())} className="btn btn-accent disabled:opacity-40">
            {saving && <Loader2 size={13} className="animate-spin" />} Subir {n(rows.length)} empresas
          </button>
        </>
      )}
    >
      {error && <p role="alert" className="mb-4 text-[13.5px] text-semantic-red">{error}</p>}

      {!table ? (
        <label
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); void read(e.dataTransfer.files[0]); }}
          className={clsx(
            'flex flex-col items-center gap-3 py-12 rounded-2xl border-2 border-dashed cursor-pointer transition-colors focus-within:border-brand',
            over ? 'border-brand bg-brand/10' : 'border-creme/20 hover:border-brand/60',
          )}
        >
          <input type="file" accept=".xlsx,.csv" className="sr-only" disabled={state === 'reading'} onChange={(e) => { void read(e.target.files?.[0]); e.target.value = ''; }} />
          {state === 'reading' ? <Loader2 size={26} className="animate-spin text-brand-bright" /> : <Upload size={26} className="text-brand-bright" />}
          <span className="text-[14.5px] font-semibold text-creme">{state === 'reading' ? 'Lendo a planilha' : 'Solte a planilha aqui ou clique para escolher'}</span>
        </label>
      ) : (
        <div className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-3">
            {sheets.length > 1 && (
              <Field label="Aba">
                <select value={sheetAt} onChange={(e) => openSheet(sheets, Number(e.target.value))} className="input !py-2">
                  {sheets.map((s, i) => <option key={s.name} value={i}>{s.name} ({n(s.rows.length)} linhas)</option>)}
                </select>
              </Field>
            )}
            <Field label="Guardar em">
              <select value={baseId} onChange={(e) => setBaseId(e.target.value)} className="input !py-2">
                <option value="">Base nova</option>
                {bases.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </Field>
            {!baseId && (
              <Field label="Nome da base"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} className="input !py-2" /></Field>
            )}
          </div>

          <label className="flex items-start gap-2.5 text-[13.5px] text-creme-dim cursor-pointer">
            <input type="checkbox" checked={standard} onChange={(e) => setStandard(e.target.checked)} className="mt-0.5 w-4 h-4 accent-[rgb(var(--brand))]" />
            Juntar as classes parecidas (odontologia e clínica médica viram Saúde)
          </label>

          <div className="rounded-xl border border-default overflow-hidden">
            {table.header.map((h, c) => h && (
              <div key={c} className="grid grid-cols-[1fr_150px] sm:grid-cols-[1fr_1.2fr_180px] items-center gap-3 px-3 py-1.5 border-b border-default last:border-0">
                <span className={clsx('truncate text-[13px] font-semibold', columns[c] === 'skip' ? 'text-creme-faint' : 'text-creme')} title={h}>{h}</span>
                <span className="hidden sm:block truncate text-[12.5px] text-creme-mute">{table.rows.find((r) => r[c]?.trim())?.[c] ?? 'vazia'}</span>
                <select
                  value={columns[c]} aria-label={`Coluna ${h}`}
                  onChange={(e) => {
                    const to = e.target.value as ColumnTarget;
                    setColumns(columns.map((v, i) => (i === c ? to : v === to && to !== 'extra' && to !== 'skip' ? 'extra' : v)));
                  }}
                  className="input !py-1.5 !text-[12.5px]"
                >
                  {COLUMN_FIELDS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                  <option value="extra">Guardar como está</option>
                  <option value="skip">Não subir</option>
                </select>
              </div>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="flex items-center gap-1.5 mb-1 text-[12.5px] font-semibold text-creme-mute">{label === 'Aba' && <FileSpreadsheet size={12} />}{label}</span>
      {children}
    </label>
  );
}
