import { useEffect, useState } from 'react';
import { clsx } from 'clsx';
import { Globe, Instagram, Mail, MapPin, MessageCircle, Phone, X, type LucideIcon } from 'lucide-react';
import { StatusSelect } from '@/components/captacao/ProspectTable';
import { COMPANY_SIZES, OFFERS, statusPatch, whatsappLink, type CompanySize, type Prospect } from '@/lib/prospects';
import type { ProspectPatch } from '@/services/prospects';

interface Props {
  prospect: Prospect;
  segments: string[];
  onPatch: (patch: ProspectPatch) => void;
  onClose: () => void;
}

export function ProspectDrawer({ prospect: p, segments, onPatch, onClose }: Props) {
  const [notes, setNotes] = useState(p.notes);
  const [segment, setSegment] = useState(p.segment);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const saveSegment = () => {
    const v = segment.trim();
    if (!v) setSegment(p.segment);
    else if (v !== p.segment) onPatch({ segment: v });
  };
  const wa = whatsappLink(p);
  const place = [p.address, p.district, p.city, p.state].filter((v, i, all) => v && !all.slice(0, i).some((x) => x.includes(v))).join(', ');
  const extras = Object.entries(p.extra);

  return (
    <div className="fixed inset-0 z-[60] flex justify-end bg-black/45" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <aside role="dialog" aria-label={p.name} className="glass-strong bg-surface-1 w-full max-w-[420px] h-full overflow-y-auto border-l border-default shadow-pop p-5 space-y-5">
        <header className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-[17px] font-extrabold text-creme leading-snug">{p.name}</h2>
            <p className="text-[13px] text-creme-mute mt-0.5">
              {[p.category, p.rating != null && `nota ${p.rating.toLocaleString('pt-BR')}${p.reviews ? ` em ${p.reviews.toLocaleString('pt-BR')} avaliações` : ''}`].filter(Boolean).join(' · ')}
            </p>
          </div>
          <button autoFocus onClick={onClose} aria-label="Fechar" className="p-1.5 rounded-lg text-creme-mute hover:text-creme hover:bg-surface-hover"><X size={17} /></button>
        </header>

        <div className="space-y-0.5">
          <Contact icon={Phone} text={p.phone} href={`tel:${p.phone.replace(/\D/g, '')}`} />
          <Contact icon={MessageCircle} text={wa && 'Abrir no WhatsApp'} href={wa} />
          <Contact icon={Mail} text={p.email} href={`mailto:${p.email}`} />
          <Contact icon={Instagram} text={p.instagram} href={`https://instagram.com/${p.instagram.slice(1)}`} />
          <Contact icon={Globe} text={p.website.replace(/^https?:\/\/(www\.)?|\/$/g, '')} href={p.website} />
          <Contact icon={MapPin} text={place || (p.mapsUrl && 'Ver no Google Maps')} href={p.mapsUrl || null} />
        </div>

        <div className="grid grid-cols-[1fr_auto] gap-3 items-end">
          <label className="block">
            <span className="block mb-1 text-[12.5px] font-semibold text-creme-mute">Classe</span>
            <input
              list="captacao-classes" value={segment} maxLength={60} onChange={(e) => setSegment(e.target.value)} onBlur={saveSegment}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} className="input !py-2"
            />
            <datalist id="captacao-classes">{segments.map((s) => <option key={s} value={s} />)}</datalist>
          </label>
          <div className="pb-1.5"><StatusSelect value={p.status} label="Status" onChange={(status) => onPatch(statusPatch(status))} /></div>
        </div>

        <div className="grid grid-cols-[1fr_auto] gap-3 items-end">
          <label className="block">
            <span className="block mb-1 text-[12.5px] font-semibold text-creme-mute">Porte</span>
            <select value={p.companySize} onChange={(e) => onPatch({ companySize: e.target.value as CompanySize })} className="input !py-2">
              <option value="">Não informado</option>
              {COMPANY_SIZES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 pb-2.5 text-[13.5px] text-creme-dim cursor-pointer">
            <input type="checkbox" checked={p.worked} onChange={(e) => onPatch({ worked: e.target.checked })} className="w-4 h-4 accent-[rgb(var(--brand))]" />
            Já trabalhado
          </label>
        </div>

        <div role="group" aria-label="Serviços a ofertar">
          <span className="block mb-1.5 text-[12.5px] font-semibold text-creme-mute">Serviços a ofertar</span>
          <div className="flex flex-wrap gap-1.5">
            {OFFERS.map((o) => {
              const on = p.offers.includes(o.key);
              return (
                <button
                  key={o.key} type="button" aria-pressed={on}
                  onClick={() => onPatch({ offers: on ? p.offers.filter((k) => k !== o.key) : [...p.offers, o.key] })}
                  className={clsx('h-8 px-3 rounded-lg border text-[12.5px] transition-colors', on ? 'bg-brand/20 border-brand/60 text-creme font-semibold' : 'border-default text-creme-dim hover:border-hover')}
                >
                  {o.label}
                </button>
              );
            })}
          </div>
        </div>

        <label className="block">
          <span className="block mb-1 text-[12.5px] font-semibold text-creme-mute">Anotações</span>
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={() => notes !== p.notes && onPatch({ notes })} className="textarea" />
        </label>

        {(extras.length > 0 || p.cnpj) && (
          <section>
            <h3 className="mb-1.5 text-[12.5px] font-semibold text-creme-mute">Da planilha</h3>
            <dl className="text-[13px]">
              {(p.cnpj ? [['CNPJ', p.cnpj] as const, ...extras] : extras).map(([k, v]) => (
                <div key={k} className="grid grid-cols-[130px_1fr] gap-3 py-1.5 border-b border-default last:border-0">
                  <dt className="text-creme-mute">{k}</dt>
                  <dd className="text-creme-dim break-words min-w-0">{v}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}
      </aside>
    </div>
  );
}

function Contact({ icon: Icon, text, href }: { icon: LucideIcon; text: string | null; href: string | null }) {
  if (!text) return null;
  const body = <><Icon size={15} className="text-brand-bright shrink-0 mt-0.5" /><span className="min-w-0 break-words">{text}</span></>;
  const cls = 'flex gap-2.5 px-2 -mx-2 py-2 rounded-lg text-[13.5px] text-creme-dim';
  return href
    ? <a href={href} target="_blank" rel="noopener noreferrer" className={`${cls} hover:bg-surface-hover hover:text-creme`}>{body}</a>
    : <p className={cls}>{body}</p>;
}
