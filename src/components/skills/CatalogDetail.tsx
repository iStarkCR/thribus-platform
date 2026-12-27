import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Copy, History, KeyRound, Loader2, Pencil, Power, Trash2 } from 'lucide-react';
import { useAppStore } from '@/hooks/useAppStore';
import type { SkillCatalogData } from '@/hooks/useSkillCatalog';
import { enginesLabel, isControllable, isEditable, lockedReason, pastedSecret, type CatalogSkill } from '@/lib/skillCatalog';
import { deleteCortexSkill, getSkillBody, listSkillVersions, resolveSkillConflict, saveSkillContent, type SkillVersion } from '@/services/cortexSkills';
import type { SkillDraft } from '@/components/skills/NewSkillModal';

const ICON_BTN = 'flex items-center gap-1 px-2 py-1 rounded-md text-[12px] font-semibold transition-colors disabled:opacity-40';
const GHOST = `${ICON_BTN} text-creme-mute hover:text-creme hover:bg-surface-hover`;
const when = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

export function CatalogDetail({ skill, data, onDirty, onDeleted, onCopy }: {
  skill: CatalogSkill;
  data: SkillCatalogData;
  onDirty: (dirty: boolean) => void;
  onDeleted: () => void;
  onCopy: (draft: SkillDraft) => void;
}) {
  const addToast = useAppStore((s) => s.addToast);
  const [body, setBody] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ description: string; body: string } | null>(null);
  const [versions, setVersions] = useState<SkillVersion[] | null>(null);
  const [busy, setBusy] = useState(false);
  const editable = isEditable(skill);
  const controllable = isControllable(skill);

  // Recarrega quando a ponte sincroniza (o estado muda); a edição aberta não é tocada.
  useEffect(() => {
    let on = true;
    getSkillBody(skill.id).then((b) => on && setBody(b)).catch((e) => on && setError((e as Error).message));
    return () => { on = false; };
  }, [skill.id, skill.syncState, skill.description]);

  async function act(fn: () => Promise<void>, done?: string) {
    setBusy(true); setError(null);
    try { await fn(); await data.refetch(); if (done) addToast(done, 'green'); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const stopEdit = () => { setEdit(null); onDirty(false); };
  const change = (p: Partial<{ description: string; body: string }>) => { setEdit((e) => e && { ...e, ...p }); onDirty(true); };

  async function save() {
    if (!edit) return;
    if (!edit.description.trim()) { setError('A descrição é o que faz a IA saber quando usar. Preencha.'); return; }
    if (pastedSecret(`${edit.description}\n${edit.body}`)) { setError('Tem uma chave no texto. Guarde em ~/.thribus/*.env e cite só o nome da variável.'); return; }
    const next = { description: edit.description.trim(), body: edit.body.trim() };
    await act(async () => { await saveSkillContent(skill.id, next); setBody(next.body); stopEdit(); }, 'Salva. Vai pro Mac em até 15s.');
  }

  async function remove() {
    if (!(await useAppStore.getState().askConfirm({ title: 'Apagar skill', message: `Apagar "${skill.slug}" do painel e do Mac? O histórico some; o arquivo fica guardado nos backups da ponte.`, confirmLabel: 'Apagar' }))) return;
    await act(async () => { await deleteCortexSkill(skill.id); onDeleted(); });
  }

  return (
    <div className="bg-surface-2 border border-default rounded-[10px] flex flex-col overflow-hidden min-w-0">
      <div className="p-5 border-b border-default">
        <div className="flex items-start gap-2 flex-wrap">
          <h3 className="text-[17px] font-bold text-creme break-all mr-auto">{skill.slug}</h3>
          <button disabled={!controllable} onClick={() => data.patch(skill.id, { enabled: !skill.enabled })} aria-pressed={skill.enabled}
            title={controllable ? (skill.enabled ? `Desligar: ${enginesLabel(skill)} deixa de ver, o arquivo fica` : 'Ligar') : lockedReason(skill)}
            className={`${ICON_BTN} ${skill.enabled ? 'bg-semantic-green/10 text-semantic-green hover:bg-semantic-green/20' : 'bg-surface-3 text-creme-mute hover:bg-surface-hover'}`}>
            <Power size={12} /> {skill.enabled ? 'Ativa' : 'Desligada'}
          </button>
          {!edit && (
            <button onClick={() => data.patch(skill.id, { reviewedAt: skill.reviewedAt ? null : new Date().toISOString() })}
              title="Editar o texto desfaz a revisão" className={skill.reviewedAt ? `${ICON_BTN} text-semantic-green hover:bg-semantic-green/10` : GHOST}>
              <CheckCircle2 size={12} /> {skill.reviewedAt ? `Revisada em ${new Date(skill.reviewedAt).toLocaleDateString('pt-BR')}` : 'Marcar revisada'}
            </button>
          )}
          {!edit && editable && (
            <button disabled={body === null || skill.syncState === 'conflict'} onClick={() => { setVersions(null); setEdit({ description: skill.description ?? '', body: body ?? '' }); }} className={`${ICON_BTN} bg-brand/10 text-brand-bright hover:bg-brand/20`}>
              <Pencil size={12} /> Editar
            </button>
          )}
          {!edit && !editable && skill.source !== 'bundled' && body && (
            <button onClick={() => onCopy({ slug: `${skill.slug.split(':').pop()}-thribus`, description: skill.description ?? '', body, sectorId: skill.sectorId })}
              title="O original é trocado a cada atualização; a cópia vira sua" className={`${ICON_BTN} bg-brand/10 text-brand-bright hover:bg-brand/20`}>
              <Copy size={12} /> Copiar pra editar
            </button>
          )}
          {!edit && (
            <button onClick={async () => { if (versions) setVersions(null); else await act(async () => setVersions(await listSkillVersions(skill.id))); }} aria-pressed={Boolean(versions)} className={GHOST}>
              <History size={12} /> Histórico
            </button>
          )}
          {!edit && skill.managed && <button onClick={remove} aria-label="Apagar skill" className={`${ICON_BTN} text-semantic-red/70 hover:text-semantic-red hover:bg-semantic-red/10`}><Trash2 size={12} /></button>}
        </div>
        {edit ? (
          <label className="block mt-3">
            <span className="text-[12px] font-semibold text-creme-mute">Quando a IA deve usar</span>
            <textarea className="input mt-1 min-h-[80px] resize-y text-[13px]" value={edit.description} onChange={(e) => change({ description: e.target.value })} />
          </label>
        ) : (
          <p className="text-[13px] text-creme-mute mt-2 leading-relaxed max-h-32 overflow-y-auto">{skill.description || 'Sem descrição.'}</p>
        )}
      </div>

      <Notices skill={skill} masked={Boolean(body?.includes('[segredo:'))} error={error} busy={busy} onResolve={(keep) => act(() => resolveSkillConflict(skill.id, keep), keep === 'force' ? 'A do painel vai pro Mac.' : 'Trazendo a do Mac.')} />

      <div className="flex-1 overflow-y-auto p-5 flex flex-col min-h-0">
        {edit ? (
          <textarea aria-label="Conteúdo da skill" className="input flex-1 min-h-[300px] resize-none font-mono text-[12.5px] leading-relaxed" value={edit.body} onChange={(e) => change({ body: e.target.value })} />
        ) : versions ? (
          <Versions versions={versions} canRestore={editable && skill.syncState !== 'conflict'} onRestore={(v) => { setVersions(null); setEdit({ description: v.description ?? '', body: v.body }); onDirty(true); }} />
        ) : skill.source === 'bundled' ? (
          <p className="text-[13px] text-creme-faint">Skill nativa do Claude Code: o texto vem embutido no programa e não dá pra ler nem editar.</p>
        ) : body === null ? (
          <Loader2 size={15} className="animate-spin text-creme-faint" />
        ) : (
          <pre className="text-[12.5px] font-mono text-creme-dim whitespace-pre-wrap break-words leading-relaxed">{body || 'Sem conteúdo.'}</pre>
        )}
      </div>

      {edit && (
        <div className="px-5 py-3 border-t border-default flex justify-end gap-2">
          <button onClick={stopEdit} className="px-3 py-1.5 rounded-lg text-[13px] font-semibold text-creme-mute hover:bg-surface-hover">Cancelar</button>
          <button onClick={save} disabled={busy} className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-[13px] font-semibold bg-brand text-white hover:bg-brand-bright disabled:opacity-40">
            {busy && <Loader2 size={13} className="animate-spin" />} Salvar
          </button>
        </div>
      )}
    </div>
  );
}

function Notices({ skill, masked, error, busy, onResolve }: { skill: CatalogSkill; masked: boolean; error: string | null; busy: boolean; onResolve: (keep: 'force' | 'reload') => void }) {
  const line = 'px-5 py-2 text-[12.5px] flex items-center gap-2 border-b border-default';
  return (
    <>
      {error && <div role="alert" className={`${line} text-semantic-red bg-semantic-red/10`}><AlertTriangle size={13} className="shrink-0" /> {error}</div>}
      {(skill.syncState === 'pending' || skill.syncState === 'force' || skill.syncState === 'reload') && (
        <div className={`${line} text-creme-mute`}><Loader2 size={13} className="animate-spin shrink-0" /> Sincronizando com o Mac…</div>
      )}
      {skill.syncState === 'error' && <div className={`${line} text-semantic-red bg-semantic-red/10`}><AlertTriangle size={13} className="shrink-0" /> Não gravou no Mac: {skill.syncError}</div>}
      {skill.syncState === 'conflict' && (
        <div className={`${line} text-semantic-amber bg-semantic-amber/10 flex-wrap`}>
          <AlertTriangle size={13} className="shrink-0" /> O arquivo também mudou no Mac. Qual fica?
          <button disabled={busy} onClick={() => onResolve('force')} className="ml-auto font-semibold underline">A do painel</button>
          <button disabled={busy} onClick={() => onResolve('reload')} className="font-semibold underline">A do Mac</button>
        </div>
      )}
      {skill.missingSince && <div className={`${line} text-semantic-red bg-semantic-red/10`}><AlertTriangle size={13} className="shrink-0" /> O arquivo não está mais no Mac desde {when(skill.missingSince)}.</div>}
      {(skill.hasSecret || masked) && (
        <div className={`${line} ${skill.hasSecret ? 'text-semantic-amber bg-semantic-amber/10' : 'text-creme-mute'}`}>
          <KeyRound size={13} className="shrink-0" />
          <span>
            {skill.hasSecret && 'Tem chave escrita no arquivo; o lugar dela é ~/.thribus/*.env. '}
            Senha e chave aparecem como <code className="font-mono">[segredo:…]</code>: mantenha a marca e o valor continua só no Mac.
          </span>
        </div>
      )}
    </>
  );
}

function Versions({ versions, canRestore, onRestore }: { versions: SkillVersion[]; canRestore: boolean; onRestore: (v: SkillVersion) => void }) {
  if (!versions.length) return <p className="text-[13px] text-creme-faint">Nenhuma mudança desde que entrou no catálogo.</p>;
  return (
    <div className="space-y-2">
      {versions.map((v) => (
        <details key={v.id} className="rounded-lg border border-default bg-surface-1">
          <summary className="px-3 py-2 text-[12.5px] text-creme cursor-pointer">Versão trocada em {when(v.createdAt)} pelo {v.changedBy === 'painel' ? 'painel' : 'Mac'}</summary>
          <div className="px-3 pb-3">
            {canRestore && <button onClick={() => onRestore(v)} className="text-[12px] font-semibold text-brand-bright hover:underline mb-2">Voltar pra esta versão</button>}
            <p className="text-[12px] text-creme-mute mb-2">{v.description}</p>
            <pre className="text-[12px] font-mono text-creme-dim whitespace-pre-wrap break-words max-h-80 overflow-y-auto">{v.body}</pre>
          </div>
        </details>
      ))}
    </div>
  );
}
