/** Sala: quem está na conversa, o botão de chamar mais um e a linha de "passou a palavra". */
import { useState } from 'react';
import { ArrowRight, Check, RefreshCw, Search, UserPlus, X } from 'lucide-react';
import { AgentFace } from '@/components/shared/AgentFace';
import type { MentionTarget } from '@/hooks/useComposerMenu';
import type { ChatMessage } from '@/services/collaboratorChat';

function Face({ id, name }: MentionTarget) {
  return <span className="w-5 h-5 rounded-md bg-brand/15 text-brand-bright text-[11px] font-bold flex items-center justify-center shrink-0"><AgentFace id={id} name={name} /></span>;
}

export function RoomBar({ host, guestIds, people, speakingTo, onPick, onDismiss }: {
  host: MentionTarget;
  guestIds: string[];
  people: MentionTarget[];
  /** Quem responde se ele não citar ninguém. */
  speakingTo: string;
  onPick: (person: MentionTarget) => void;
  onDismiss: (id: string) => void;
}) {
  if (!guestIds.length) return null;
  const members = [host, ...guestIds.map((id) => people.find((p) => p.id === id)).filter((p): p is MentionTarget => Boolean(p))];
  return (
    <div className="flex flex-wrap items-center gap-1.5 mb-2 px-1" aria-label="Quem está na conversa">
      {members.map((p) => (
        <span key={p.id} className={`inline-flex items-center h-8 rounded-lg border text-[12.5px] ${p.id === speakingTo ? 'border-brand/50 bg-brand/10 text-creme' : 'border-default bg-surface-2 text-creme-mute'}`}>
          <button type="button" onClick={() => onPick(p)} title={p.id === speakingTo ? `${p.name} responde se você não citar ninguém` : `Falar com ${p.name}`} className="flex items-center gap-1.5 h-full pl-1.5 pr-2 rounded-lg hover:text-creme transition-colors">
            <Face {...p} /> {p.name}
          </button>
          {p.id !== host.id && (
            <button type="button" onClick={() => onDismiss(p.id)} aria-label={`Tirar ${p.name} da conversa`} title="Tirar da conversa" className="h-full px-1.5 rounded-r-lg text-creme-faint hover:text-semantic-red transition-colors"><X size={13} /></button>
          )}
        </span>
      ))}
      <span className="hidden md:inline text-[12px] text-creme-faint ml-1">@todos pergunta pra sala inteira</span>
    </div>
  );
}

export function InviteButton({ people, hostId, guestIds, onInvite, className }: {
  people: MentionTarget[];
  hostId: string;
  guestIds: string[];
  onInvite: (id: string) => void;
  className: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label="Chamar colaborador" title="Chamar um colaborador pra esta conversa" className={className}>
        <UserPlus size={16} className="shrink-0" />
      </button>
      {open && <InviteMenu people={people} hostId={hostId} guestIds={guestIds} onInvite={onInvite} onClose={() => setOpen(false)} />}
    </div>
  );
}

export function InviteMenu({ people, hostId, guestIds, onInvite, onClose }: {
  people: MentionTarget[];
  hostId: string;
  guestIds: string[];
  onInvite: (id: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const list = people.filter((p) => p.id !== hostId && (!q || p.name.toLowerCase().includes(q) || p.sector?.toLowerCase().includes(q)));
  const pick = (p: MentionTarget) => { onInvite(p.id); onClose(); };
  return (
    <>
      <div className="fixed inset-0 z-[60]" onClick={onClose} />
      <div className="absolute right-0 top-full mt-1.5 z-[61] w-72 max-w-[calc(100vw-1.5rem)] rounded-xl border border-default bg-surface-1 shadow-2xl p-1.5 text-left">
        <div className="flex items-center gap-2 px-2.5 h-9 mb-1 rounded-lg bg-surface-2 border border-default">
          <Search size={14} className="text-creme-faint shrink-0" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              const first = list.find((p) => !guestIds.includes(p.id));
              if (e.key === 'Enter' && first) pick(first);
            }}
            placeholder="Chamar quem?"
            aria-label="Buscar colaborador"
            className="flex-1 min-w-0 bg-transparent text-[13.5px] text-creme placeholder-creme-faint outline-none"
          />
        </div>
        <div className="max-h-72 overflow-y-auto">
          {list.map((p) => {
            const here = guestIds.includes(p.id);
            return (
              <button key={p.id} type="button" disabled={here} onClick={() => pick(p)} className="w-full flex items-center gap-2 px-2 py-2 rounded-lg text-[13px] text-creme-dim hover:bg-surface-hover hover:text-creme disabled:opacity-60 transition-colors">
                <Face {...p} />
                <span className="font-medium truncate">{p.name}</span>
                <span className="ml-auto text-[11.5px] text-creme-faint truncate max-w-[45%]">{here ? 'na conversa' : p.sector}</span>
                {here && <Check size={13} className="text-brand-bright shrink-0" />}
              </button>
            );
          })}
          {!list.length && <div className="px-2.5 py-3 text-[13px] text-creme-faint">Ninguém com esse nome.</div>}
        </div>
      </div>
    </>
  );
}

/** A vez de um colega na conversa. Não é mensagem do usuário. */
export function RoomTurnLine({ message: m, nameOf, onRetry }: { message: ChatMessage; nameOf: (id: string) => string; onRetry: (m: ChatMessage) => void }) {
  const { from, ask } = m.meta?.room ?? {};
  return (
    <div className="flex items-start gap-2 text-[12.5px] leading-snug text-creme-mute">
      <ArrowRight size={13} className="text-brand-bright shrink-0 mt-[3px]" />
      <div className="min-w-0">
        <span>{ask && from ? <><b className="font-semibold text-creme-dim">{nameOf(from)}</b> chamou <b className="font-semibold text-creme-dim">{nameOf(m.agentId)}</b>: {ask}</> : <>Vez de <b className="font-semibold text-creme-dim">{nameOf(m.agentId)}</b></>}</span>
        {m.status === 'cancelled' && <span className="text-creme-faint"> · parada</span>}
        {m.status === 'error' && (
          <span className="block text-semantic-red">erro: {m.error} <button type="button" onClick={() => onRetry(m)} className="inline-flex items-center gap-1 font-semibold underline underline-offset-2"><RefreshCw size={11} /> Tentar de novo</button></span>
        )}
      </div>
    </div>
  );
}
