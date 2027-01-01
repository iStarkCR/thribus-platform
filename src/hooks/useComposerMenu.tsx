/** Menu do campo de mensagem: `/` skills, `//` comandos do painel, `@` colaborador ou arquivo. */
import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Crown, FileText, Sparkles, Users } from 'lucide-react';
import { AgentFace } from '@/components/shared/AgentFace';
import { insertMention, matchFiles, matchSkills, menuTrigger, type SkillItem } from '@/lib/composerMenu';
import { listSkillMenu } from '@/services/cortexSkills';
import { listWorkFiles } from '@/services/chatInteraction';

export interface PanelCommand { id: string; label: string; hint: string; icon: ReactNode; keywords: string[]; run: () => void }
export interface MentionTarget { id: string; name: string; sector?: string | null; isSupervisor?: boolean }

interface Item { key: string; group: string; icon: ReactNode; code?: string; label: string; hint?: string; pick: () => void }

export function useComposerMenu({ input, setInput, commands, people, agentId, folder, guestIds }: {
  input: string;
  setInput: (text: string) => void;
  commands: PanelCommand[];
  people: MentionTarget[];
  agentId: string | null;
  folder: string | null;
  /** Convidados da conversa: citar quem está fora chama pra ela. */
  guestIds?: string[];
}) {
  const trigger = menuTrigger(input);
  const kind = trigger?.kind ?? null;
  const [skills, setSkills] = useState<SkillItem[] | null>(null);
  const [files, setFiles] = useState<string[]>([]);
  const [idx, setIdx] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null); // Esc fecha até o texto mudar

  useEffect(() => { setIdx(0); setDismissed(null); }, [input]);
  useEffect(() => {
    if (kind !== 'skill' || !agentId) return;
    let on = true;
    listSkillMenu(agentId).then((s) => { if (on) setSkills(s); }).catch(() => { if (on) setSkills((cur) => cur ?? []); });
    return () => { on = false; };
  }, [kind, agentId]);
  useEffect(() => {
    setFiles([]);
    if (kind !== 'mention' || !agentId) return;
    let on = true;
    listWorkFiles(agentId, folder).then((f) => { if (on) setFiles(f); }).catch(() => { /* ponte fora ou conversa sem pasta */ });
    return () => { on = false; };
  }, [kind, agentId, folder]);

  let items: Item[] = [];
  if (trigger && dismissed !== input) {
    const q = trigger.query;
    if (trigger.kind === 'command') {
      items = commands
        .filter((c) => !q || c.id.includes(q) || c.label.toLowerCase().includes(q) || c.keywords.some((k) => k.includes(q)))
        .map((c) => ({ key: c.id, group: 'Comandos', icon: c.icon, code: `//${c.id}`, label: c.label, hint: c.hint, pick: () => { setInput(''); c.run(); } }));
    } else if (trigger.kind === 'skill') {
      items = matchSkills(skills ?? [], q)
        .map((s) => ({ key: s.slug, group: 'Skills', icon: <Sparkles size={15} />, code: `/${s.slug}`, label: s.description || s.name, pick: () => setInput(`/${s.slug} `) }));
    } else {
      const outside = (p: MentionTarget) => guestIds && p.id !== agentId && !guestIds.includes(p.id);
      items = [
        ...(guestIds?.length && 'todos'.startsWith(q) ? [{
          key: 'todos', group: 'Colaboradores', icon: <Users size={14} />, label: 'todos', hint: 'a sala inteira responde', pick: () => setInput(insertMention(input, 'todos')),
        }] : []),
        ...people.filter((p) => (p.id !== agentId || guestIds?.length) && p.name.toLowerCase().includes(q)).map((p) => ({
          key: p.id, group: 'Colaboradores', label: p.name, hint: [p.sector, outside(p) && 'chamar'].filter(Boolean).join(' · ') || undefined, pick: () => setInput(insertMention(input, p.name)),
          icon: p.isSupervisor
            ? <Crown size={14} className="text-gold-bright" />
            : <span className="w-5 h-5 rounded-full bg-brand/15 text-brand-bright text-[10px] font-bold flex items-center justify-center"><AgentFace id={p.id} name={p.name} /></span>,
        })),
        ...matchFiles(files, q).map((f) => ({
          key: `file:${f}`, group: 'Arquivos da pasta', icon: <FileText size={14} />, label: f.slice(f.lastIndexOf('/') + 1),
          hint: f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : undefined, pick: () => setInput(insertMention(input, f)),
        })),
      ];
    }
  }
  const sel = Math.min(idx, items.length - 1);
  const loading = kind === 'skill' && skills === null;

  /** true = a tecla era do menu. */
  function onKeyDown(e: KeyboardEvent): boolean {
    if (e.nativeEvent.isComposing) return false;
    // Lista ainda chegando: sem isto, um Enter rápido enviaria o "/skill" pela metade.
    if (loading && (e.key === 'Enter' || e.key === 'Tab')) { e.preventDefault(); return true; }
    if (!items.length) return false;
    if (e.key === 'ArrowDown') setIdx((sel + 1) % items.length);
    else if (e.key === 'ArrowUp') setIdx((sel - 1 + items.length) % items.length);
    else if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') items[sel].pick();
    else if (e.key === 'Escape') setDismissed(input);
    else return false;
    e.preventDefault();
    return true;
  }

  const menu = items.length || loading ? (
    <div role="listbox" className="absolute bottom-full mb-2 left-0 right-0 z-[61] rounded-xl border border-default bg-surface-1 shadow-2xl p-1.5 max-h-72 overflow-y-auto text-left">
      {loading && <div className="px-2.5 py-2 text-[12.5px] text-creme-faint">Carregando skills…</div>}
      {items.map((it, i) => (
        <div key={it.key}>
          {it.group !== items[i - 1]?.group && (
            <div className="px-2.5 py-1 flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-wider text-creme-faint">
              {it.group}
              {it.group === 'Skills' && <span className="normal-case tracking-normal font-normal">// abre os comandos</span>}
            </div>
          )}
          <button
            type="button"
            role="option"
            aria-selected={i === sel}
            ref={(el) => { if (i === sel) el?.scrollIntoView({ block: 'nearest' }); }}
            onMouseMove={() => { if (i !== sel) setIdx(i); }}
            onMouseDown={(e) => e.preventDefault()}
            onClick={it.pick}
            className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] transition-colors ${i === sel ? 'bg-brand/10 text-brand-bright' : 'text-creme-mute hover:bg-surface-hover'}`}
          >
            <span className={`shrink-0 ${i === sel ? 'text-brand-bright' : 'text-creme-faint'}`}>{it.icon}</span>
            {it.code && <span className="font-mono text-[12px] shrink-0 opacity-90">{it.code}</span>}
            <span className={`flex-1 min-w-0 truncate text-left ${it.group === 'Skills' ? 'text-[12px] text-creme-faint' : 'font-medium'}`}>{it.label}</span>
            {it.hint && <span className="text-[10.5px] text-creme-faint shrink-0 truncate max-w-[45%]">{it.hint}</span>}
          </button>
        </div>
      ))}
    </div>
  ) : null;

  return { menu, onKeyDown };
}
