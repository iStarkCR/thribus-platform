import { useMemo, useState } from 'react';
import { ChevronRight, FileCode2, Lock, MessageSquarePlus, RefreshCw, Send, ShieldCheck, Trash2 } from 'lucide-react';
import { btn, btnMain, CodeEmpty, CodeError, CodeLoading } from '@/components/code/CodeStates';
import { useCodePanel } from '@/hooks/useCodePanel';
import { useCodeRequest } from '@/hooks/useCodeRequest';
import { commentsMessage, parsePatch, type DiffLine, type LineComment } from '@/lib/diff';
import { askCode, type ChangedFile, type ChangeRange } from '@/services/codeWork';

const REVIEW_REQUEST =
  'Revise as mudanças desta conversa (diff contra a branch principal e o que ainda não foi commitado): bug, segurança, caso de borda e regressão. ' +
  'Confirme cada achado no código e responda no bloco ```review. Não altere nada ainda.';
const STATUS: Record<string, { label: string; cls: string }> = {
  A: { label: 'novo', cls: 'text-semantic-green' }, D: { label: 'apagado', cls: 'text-semantic-red' }, R: { label: 'renomeado', cls: 'text-gold-bright' },
};
const NONE: LineComment[] = [];

export function ChangesTab({ sessionId, version, onSend }: { sessionId: string; version: string; onSend: (text: string) => Promise<boolean> }) {
  const range = useCodePanel((s) => s.range);
  const show = useCodePanel((s) => s.show);
  const comments = useCodePanel((s) => s.comments[sessionId] ?? NONE);
  const setComments = useCodePanel((s) => s.setComments);
  const [sending, setSending] = useState(false);
  // `version` muda quando sai uma resposta: o total da conversa é refeito.
  const { data, error, loading, reload } = useCodeRequest(`${sessionId}|${range ? range.to : version}`, () => askCode(sessionId, 'changes', range ?? {}));

  async function sendComments() {
    const sent = new Set(comments.map((c) => c.id));
    setSending(true);
    if (await onSend(commentsMessage(comments))) {
      setComments(sessionId, (useCodePanel.getState().comments[sessionId] ?? NONE).filter((c) => !sent.has(c.id))); // o escrito durante o envio fica
    }
    setSending(false);
  }

  return (
    <div className="flex flex-col min-h-0 flex-1">
      <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 border-b border-default shrink-0">
        <div className="flex-1 min-w-[140px] text-[12.5px] text-creme-mute">
          {range ? 'Só o que esta resposta mudou' : 'Tudo o que mudou nesta conversa'}
          {data && data.files.length > 0 && <> · <span className="text-semantic-green">+{data.add}</span> <span className="text-semantic-red">−{data.del}</span></>}
        </div>
        {range && <button onClick={() => show('changes', null)} className={btn}>Ver tudo</button>}
        {!range && data && data.files.length > 0 && <button onClick={() => void onSend(REVIEW_REQUEST)} className={btn}><ShieldCheck size={13} /> Revisar</button>}
        <button onClick={() => void reload(true)} title="Atualizar" aria-label="Atualizar" className={`${btn} px-2`}><RefreshCw size={13} className={loading ? 'animate-spin' : ''} /></button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto">
        {error && <CodeError message={error} onRetry={() => void reload()} />}
        {!data && loading && <CodeLoading>Lendo as mudanças…</CodeLoading>}
        {data && !data.repo && <CodeEmpty>Esta pasta não é um repositório git, então não há como comparar.</CodeEmpty>}
        {data?.repo && data.files.length === 0 && <CodeEmpty>Nenhum arquivo mudou.</CodeEmpty>}
        {data?.repo && data.from && data.to && data.files.map((f) => (
          <FileDiff
            key={`${data.to}|${f.path}`}
            sessionId={sessionId}
            range={{ from: data.from!, to: data.to! }}
            file={f}
            startOpen={data.files.length === 1}
            comments={comments.filter((c) => c.path === f.path)}
            onAdd={(c) => setComments(sessionId, [...comments, c])}
            onRemove={(id) => setComments(sessionId, comments.filter((c) => c.id !== id))}
          />
        ))}
        {data && (data.count ?? 0) > data.files.length && <CodeEmpty>Mostrando {data.files.length} de {data.count} arquivos.</CodeEmpty>}
      </div>

      {comments.length > 0 && (
        <div className="flex items-center gap-2 px-4 py-3 border-t border-default shrink-0">
          <span className="flex-1 text-[12.5px] text-creme-mute">{comments.length} {comments.length === 1 ? 'comentário' : 'comentários'} por enviar</span>
          <button onClick={() => void sendComments()} disabled={sending} className={btnMain}><Send size={13} /> Enviar numa mensagem</button>
        </div>
      )}
    </div>
  );
}

function FileDiff({ sessionId, range, file, startOpen, comments, onAdd, onRemove }: {
  sessionId: string; range: ChangeRange; file: ChangedFile; startOpen: boolean; comments: LineComment[];
  onAdd: (c: LineComment) => void; onRemove: (id: string) => void;
}) {
  const [open, setOpen] = useState(startOpen);
  const cut = file.path.lastIndexOf('/') + 1;
  const status = STATUS[file.status];
  return (
    <section className="border-b border-default">
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="sticky top-0 z-10 w-full flex items-center gap-2 px-4 py-2.5 bg-surface-1 text-left hover:bg-surface-hover transition-colors">
        <ChevronRight size={14} className={`shrink-0 text-creme-faint transition-transform ${open ? 'rotate-90' : ''}`} />
        <span className="min-w-0 flex-1 truncate font-mono text-[12.5px]" title={file.old ? `${file.old} → ${file.path}` : file.path}>
          <span className="text-creme-faint">{file.path.slice(0, cut)}</span><span className="font-semibold text-creme">{file.path.slice(cut)}</span>
        </span>
        {comments.length > 0 && <span className="shrink-0 rounded-full bg-brand/15 px-1.5 text-[11px] font-semibold text-brand-bright">{comments.length}</span>}
        {status && <span className={`shrink-0 text-[11px] font-semibold ${status.cls}`}>{status.label}</span>}
        <span className="shrink-0 font-mono text-[11.5px]"><span className="text-semantic-green">+{file.add}</span> <span className="text-semantic-red">−{file.del}</span></span>
      </button>
      {open && (file.secret
        ? <p className="flex items-center gap-2 px-5 py-4 text-[13px] text-creme-mute"><Lock size={14} /> Arquivo de credencial. O conteúdo não sai do Mac.</p>
        : file.binary
          ? <p className="px-5 py-4 text-[13px] text-creme-mute">Arquivo binário.</p>
          : <Patch sessionId={sessionId} range={range} file={file} comments={comments} onAdd={onAdd} onRemove={onRemove} />)}
    </section>
  );
}

const ROW: Record<DiffLine['kind'], string> = { add: 'bg-semantic-green/10', del: 'bg-semantic-red/10', ctx: '', hunk: 'bg-surface-3/60' };

function Patch({ sessionId, range, file, comments, onAdd, onRemove }: {
  sessionId: string; range: ChangeRange; file: ChangedFile; comments: LineComment[]; onAdd: (c: LineComment) => void; onRemove: (id: string) => void;
}) {
  const { data, error, reload } = useCodeRequest(`${range.to}|${file.path}`, () => askCode(sessionId, 'diff', { ...range, path: file.path, old: file.old }));
  const lines = useMemo(() => (data ? parsePatch(data.patch) : []), [data]);
  const openFile = useCodePanel((s) => s.openFile);
  const [writing, setWriting] = useState<number | null>(null);
  if (error) return <CodeError message={error} onRetry={() => void reload()} />;
  if (!data) return <CodeLoading>Abrindo…</CodeLoading>;
  return (
    <div className="pb-2">
      <div className="overflow-x-auto">
        <div className="min-w-max font-mono text-[12px] leading-[1.65]">
          {lines.map((l, i) => {
            const n = l.now ?? l.old;
            const here = l.kind === 'hunk' ? NONE : comments.filter((c) => c.line === n && c.removed === (l.kind === 'del'));
            return (
              <div key={i}>
                <div className={`group/line flex ${ROW[l.kind]}`}>
                  <button
                    disabled={l.kind === 'hunk'}
                    onClick={() => setWriting(writing === i ? null : i)}
                    aria-label={`Comentar a linha ${n ?? ''}`}
                    className="sticky left-0 w-14 shrink-0 select-none pr-2 text-right text-creme-faint bg-surface-1 enabled:hover:text-brand-bright flex items-center justify-end gap-1"
                  >
                    {l.kind !== 'hunk' && <MessageSquarePlus size={12} className="opacity-0 group-hover/line:opacity-100" />}{n ?? '⋯'}
                  </button>
                  <span className={`w-5 shrink-0 select-none text-center ${l.kind === 'add' ? 'text-semantic-green' : 'text-semantic-red'}`}>{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ''}</span>
                  <span className={`whitespace-pre pr-6 ${l.kind === 'hunk' ? 'text-creme-faint' : 'text-creme-dim'}`}>{l.text || ' '}</span>
                </div>
                {here.map((c) => (
                  <div key={c.id} className="sticky left-0 ml-14 my-1.5 flex w-[min(30rem,72vw)] items-start gap-2 rounded-lg border border-brand/30 bg-brand/10 px-3 py-2 font-sans text-[13px] text-creme">
                    <span className="flex-1 whitespace-pre-wrap">{c.text}</span>
                    <button onClick={() => onRemove(c.id)} aria-label="Apagar comentário" className="shrink-0 text-creme-faint hover:text-semantic-red"><Trash2 size={13} /></button>
                  </div>
                ))}
                {writing === i && n !== null && (
                  <CommentBox
                    onCancel={() => setWriting(null)}
                    onSave={(text) => { onAdd({ id: crypto.randomUUID(), path: file.path, line: n, removed: l.kind === 'del', code: l.text, text }); setWriting(null); }}
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>
      {lines.length === 0 && <p className="px-5 py-3 text-[13px] text-creme-mute">Sem mudança no conteúdo.</p>}
      <div className="flex items-center gap-3 px-4 pt-2">
        {file.status !== 'D' && <button onClick={() => openFile(file.path)} className={btn}><FileCode2 size={13} /> Abrir arquivo inteiro</button>}
        {data.cut && <span className="text-[12px] text-creme-faint">Mudança grande: mostrando só o começo.</span>}
      </div>
    </div>
  );
}

function CommentBox({ onSave, onCancel }: { onSave: (text: string) => void; onCancel: () => void }) {
  const [text, setText] = useState('');
  const save = () => { if (text.trim()) onSave(text.trim()); };
  return (
    <div className="sticky left-0 ml-14 my-1.5 w-[min(30rem,72vw)] font-sans">
      <textarea
        autoFocus
        rows={2}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.stopPropagation(); onCancel(); }
          else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); save(); }
        }}
        placeholder="O que ajustar aqui?"
        className="w-full resize-none rounded-lg border border-default bg-surface-2 px-3 py-2 text-[16px] md:text-[13px] text-creme placeholder-creme-faint outline-none focus:border-brand"
      />
      <div className="mt-1 flex justify-end gap-2">
        <button onClick={onCancel} className={btn}>Cancelar</button>
        <button onClick={save} disabled={!text.trim()} className={btnMain}>Comentar</button>
      </div>
    </div>
  );
}
