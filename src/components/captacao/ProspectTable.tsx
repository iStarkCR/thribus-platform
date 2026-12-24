import { clsx } from 'clsx';
import { MessageCircle, Star } from 'lucide-react';
import { offerLabels, STATUSES, whatsappLink, type Prospect, type ProspectSearch, type ProspectStatus } from '@/lib/prospects';

interface Props {
  rows: Prospect[];
  selected: ReadonlySet<string>;
  /** Pesquisa rodando na base aberta: linha nova entra animada e contato pendente aparece como tal. */
  live: ProspectSearch | null;
  onSelect: (ids: string[], on: boolean) => void;
  onOpen: (p: Prospect) => void;
  onStatus: (p: Prospect, status: ProspectStatus) => void;
  onWorked: (p: Prospect, worked: boolean) => void;
}

const th = 'px-2.5 py-2.5 text-left text-[12.5px] font-medium text-creme-mute whitespace-nowrap';
const td = 'px-2.5 py-2 text-[13px] text-creme-dim align-middle';

export function ProspectTable({ rows, selected, live, onSelect, onOpen, onStatus, onWorked }: Props) {
  const allOn = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const reading = live?.status === 'running' ? live.terms[live.term]?.segment : null;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[830px] table-fixed border-collapse">
        <thead>
          <tr className="border-b border-default">
            <th className="w-10 pl-4 text-left"><input type="checkbox" aria-label="Marcar a página" checked={allOn} onChange={(e) => onSelect(rows.map((r) => r.id), e.target.checked)} className="w-4 h-4 accent-[rgb(var(--brand))] align-middle" /></th>
            <th className={th}>Empresa</th>
            <th className={clsx(th, 'w-[158px]')}>Telefone</th>
            <th className={clsx(th, 'w-[17%]')}>Instagram</th>
            <th className={clsx(th, 'w-[21%]')}>E-mail</th>
            <th className={clsx(th, 'w-[64px] hidden min-[1600px]:table-cell')}>Nota</th>
            <th className={clsx(th, 'w-[92px] text-center')}>Trabalhado</th>
            <th className={clsx(th, 'w-[122px]')}>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => {
            const wa = whatsappLink(p);
            const pending = reading === p.segment && !!p.website;
            return (
              <tr key={p.id} className={clsx('border-b border-default last:border-0 transition-colors', selected.has(p.id) ? 'bg-brand/10' : 'hover:bg-surface-hover', live && 'animate-row-in')}>
                <td className="pl-4"><input type="checkbox" aria-label={`Marcar ${p.name}`} checked={selected.has(p.id)} onChange={(e) => onSelect([p.id], e.target.checked)} className="w-4 h-4 accent-[rgb(var(--brand))] align-middle" /></td>
                <td className={td}>
                  <button onClick={() => onOpen(p)} className="block w-full text-left">
                    <span className="block truncate text-[13.5px] font-semibold text-creme hover:underline">{p.name}</span>
                    {p.offers.length > 0 && <span className="block truncate text-[12px] font-semibold text-brand-bright">{offerLabels(p.offers).join(' · ')}</span>}
                    <span className="block truncate text-[12px] text-creme-mute">{[p.companySize && p.companySize !== 'DEMAIS' && p.companySize, p.segment, p.district || p.city].filter(Boolean).join(' · ')}</span>
                  </button>
                </td>
                <td className={clsx(td, 'whitespace-nowrap tabular-nums')}>
                  {p.phone}
                  {wa && <a href={wa} target="_blank" rel="noopener noreferrer" aria-label={`WhatsApp de ${p.name}`} className="inline-flex align-middle ml-1.5 p-1 text-brand-bright hover:text-creme"><MessageCircle size={14} /></a>}
                </td>
                <td className={td}>
                  {p.instagram
                    ? <a href={`https://instagram.com/${p.instagram.slice(1)}`} target="_blank" rel="noopener noreferrer" className="block truncate hover:text-creme hover:underline">{p.instagram}</a>
                    : pending && <Pending />}
                </td>
                <td className={td}>
                  {p.email
                    ? <a href={`mailto:${p.email}`} className="block truncate hover:text-creme hover:underline">{p.email}</a>
                    : pending && <Pending />}
                </td>
                <td className={clsx(td, 'whitespace-nowrap tabular-nums hidden min-[1600px]:table-cell')}>
                  {p.rating != null && <span className="inline-flex items-center gap-1"><Star size={12} className="text-gold fill-current" />{p.rating.toLocaleString('pt-BR', { minimumFractionDigits: 1 })}</span>}
                </td>
                <td className={clsx(td, 'text-center')}><input type="checkbox" aria-label={`${p.name} já foi trabalhado`} checked={p.worked} onChange={(e) => onWorked(p, e.target.checked)} className="w-4 h-4 accent-[rgb(var(--brand))] align-middle" /></td>
                <td className={clsx(td, 'pr-4')}><StatusSelect value={p.status} label={`Status de ${p.name}`} onChange={(s) => onStatus(p, s)} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const Pending = () => <span aria-label="procurando" className="block h-2.5 w-20 rounded-full bg-creme/15 animate-pulse" />;

export function StatusSelect({ value, label, onChange }: { value: ProspectStatus; label: string; onChange: (s: ProspectStatus) => void }) {
  return (
    <select
      value={value} aria-label={label} onChange={(e) => onChange(e.target.value as ProspectStatus)}
      className={clsx('chip appearance-none cursor-pointer !py-1 outline-none focus-visible:ring-2 ring-brand', STATUSES.find((s) => s.key === value)?.chip)}
    >
      {STATUSES.map((s) => <option key={s.key} value={s.key} className="bg-surface-2 text-creme">{s.label}</option>)}
    </select>
  );
}
