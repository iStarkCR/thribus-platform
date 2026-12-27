import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Modal } from '@/components/shared/Modal';
import { useSession } from '@/hooks/useSession';
import { pastedSecret } from '@/lib/skillCatalog';
import { createCortexSkill, slugify } from '@/services/cortexSkills';
import type { Sector } from '@/types';

export interface SkillDraft { slug: string; description: string; body: string; sectorId: string | null }

export function NewSkillModal({ draft, sectors, taken, onClose, onSaved }: {
  draft: SkillDraft | null;
  sectors: Sector[];
  taken: string[];
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const { user } = useSession();
  const [name, setName] = useState(draft?.slug ?? '');
  const [description, setDescription] = useState(draft?.description ?? '');
  const [body, setBody] = useState(draft?.body ?? '');
  const [sectorId, setSectorId] = useState(draft?.sectorId ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const slug = slugify(name);

  async function submit() {
    if (!slug) { setError('Dê um nome'); return; }
    if (taken.includes(slug)) { setError(`Já existe uma skill "${slug}"`); return; }
    if (!description.trim()) { setError('A descrição é o que faz a IA saber quando usar. Preencha.'); return; }
    if (pastedSecret(`${description}\n${body}`)) { setError('Tem uma chave no texto. Guarde em ~/.thribus/*.env e cite só o nome da variável.'); return; }
    setSaving(true); setError(null);
    try {
      const s = await createCortexSkill(user?.id ?? null, { name: name.trim(), slug, description: description.trim(), body: body.trim(), sectorId: sectorId || null });
      onSaved(s.id);
    } catch (e) { setError((e as Error).message); setSaving(false); }
  }

  return (
    <Modal title={draft ? 'Copiar pra editar' : 'Nova skill do Bukowiski'} subtitle="Vai pro Mac em até 15s e já nasce ativa no Claude e no GPT" onClose={onClose} maxWidth="720px"
      footer={(
        <>
          <button onClick={onClose} className="px-4 py-2 rounded-xl text-[13px] font-semibold text-creme-mute hover:bg-surface-hover">Cancelar</button>
          <button onClick={submit} disabled={saving} className="flex items-center gap-2 px-4 py-2 rounded-xl text-[13px] font-semibold bg-brand text-white hover:bg-brand-bright disabled:opacity-40">
            {saving && <Loader2 size={14} className="animate-spin" />} Criar skill
          </button>
        </>
      )}>
      <div className="space-y-3.5">
        {error && <div role="alert" className="px-3 py-2 rounded-lg bg-semantic-red/10 text-semantic-red text-[12.5px]">{error}</div>}
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-[12px] font-semibold text-creme-mute">Nome
            <input className="input mt-1" value={name} onChange={(e) => setName(e.target.value)} placeholder="Padrão de proposta" autoFocus />
            <span className="font-mono font-normal text-[11px] text-creme-faint">{slug || 'padrao-de-proposta'}</span>
          </label>
          <label className="block text-[12px] font-semibold text-creme-mute">Setor
            <select className="input mt-1" value={sectorId} onChange={(e) => setSectorId(e.target.value)}>
              <option value="">Sem setor</option>
              {sectors.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        </div>
        <label className="block text-[12px] font-semibold text-creme-mute">Quando a IA deve usar
          <textarea className="input mt-1 min-h-[70px] resize-y" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Use quando o Charles pedir uma proposta comercial B2B…" />
        </label>
        <label className="block text-[12px] font-semibold text-creme-mute">Instruções
          <textarea className="input mt-1 min-h-[220px] resize-y font-mono text-[12.5px] leading-relaxed" value={body} onChange={(e) => setBody(e.target.value)} />
        </label>
      </div>
    </Modal>
  );
}
