/** Ajustes que só existem no app do Mac: atalho global, abrir junto com o Mac e editor de código. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Laptop, Loader2 } from 'lucide-react';
import { useAppStore } from '@/hooks/useAppStore';
import { DEFAULT_ACCELERATOR, acceleratorFromEvent, acceleratorProblem, formatAccelerator, hasMainKey, heldModifiers, systemUse } from '@/lib/accelerator';
import { getMacSettings, onQuickShown, pauseMacShortcut, setMacAutostart, setMacEditor, setMacShortcut, type MacSettings as Settings } from '@/lib/native';
import { schemeCls } from '@/components/mac/MacDialog';

const smallCls = 'min-h-10 px-3.5 rounded-xl border border-default bg-surface-2 text-[13px] font-semibold text-creme-mute hover:text-creme hover:border-hover disabled:opacity-40 transition-colors';

export function MacSettings() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { getMacSettings().then(setSettings).catch((e: Error) => setError(e.message)); }, []);
  const saved = useCallback((shortcut: string | null) => setSettings((s) => s && { ...s, shortcut }), []);

  async function change(patch: Partial<Settings>, save: () => Promise<void>) {
    const before = settings;
    setSettings((s) => s && { ...s, ...patch });
    try { await save(); }
    catch (e) {
      setSettings(before);
      useAppStore.getState().addToast('Não consegui salvar: ' + (e as Error).message, 'red');
    }
  }

  return (
    <div className="glass-panel bg-surface-1 border border-default rounded-2xl p-4 mb-5">
      <div className="flex items-center gap-2 text-[13.5px] font-bold text-creme mb-3">
        <Laptop size={15} className="text-creme-mute" /> App do Mac
      </div>
      {error && <p role="alert" className="text-[13px] text-semantic-red">{error}</p>}
      {!settings && !error && <p className="text-[13px] text-creme-faint">Carregando…</p>}
      {settings && (
        <div className="space-y-5 max-w-xl">
          <ShortcutField shortcut={settings.shortcut} onSaved={saved} />
          <Line title="Abrir junto com o Mac" hint="O Thribus já fica pronto na barra de menus quando você liga o Mac.">
            <button
              role="switch"
              aria-checked={settings.autostart}
              aria-label="Abrir junto com o Mac"
              onClick={() => void change({ autostart: !settings.autostart }, () => setMacAutostart(!settings.autostart))}
              className={`w-11 h-6 rounded-full relative transition-colors shrink-0 ${settings.autostart ? 'bg-brand' : 'bg-surface-3 border border-default'}`}
            >
              <span className={`absolute top-[3px] w-[18px] h-[18px] rounded-full bg-white transition-all ${settings.autostart ? 'left-[calc(100%-21px)]' : 'left-[3px]'}`} />
            </button>
          </Line>
          <Line title="Editor de código" hint={settings.editors.length ? 'Abre os arquivos que você clica nas conversas.' : 'Nenhum editor conhecido encontrado neste Mac.'}>
            <select
              value={settings.editor ?? ''}
              disabled={!settings.editors.length}
              aria-label="Editor de código"
              onChange={(e) => { const editor = e.target.value || null; void change({ editor }, () => setMacEditor(editor)); }}
              className={`${schemeCls} min-h-10 px-3 rounded-xl bg-surface-2 border border-default text-[13px] text-creme focus:outline-none focus:border-brand disabled:opacity-40`}
            >
              <option value="">Automático</option>
              {settings.editors.map((e) => <option key={e} value={e}>{e}</option>)}
            </select>
          </Line>
        </div>
      )}
    </div>
  );
}

function Line({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 flex-wrap">
      <div className="min-w-0 flex-1 basis-60">
        <div className="text-[13.5px] font-semibold text-creme">{title}</div>
        <div className="text-[12px] text-creme-faint">{hint}</div>
      </div>
      {children}
    </div>
  );
}

function ShortcutField({ shortcut, onSaved }: { shortcut: string | null; onSaved: (shortcut: string | null) => void }) {
  const [mode, setMode] = useState<'idle' | 'listening' | 'review'>('idle');
  const [combo, setCombo] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [test, setTest] = useState<'waiting' | 'ok' | null>(null);
  /** Atalho atual, solto só enquanto grava: senão apertar ele abriria a janela rápida. */
  const paused = useRef<Promise<void> | null>(null);

  const resume = useCallback(() => {
    const p = paused.current;
    paused.current = null;
    if (!p) return;
    void p.then(() => pauseMacShortcut(false)).catch((e: Error) => {
      useAppStore.getState().addToast('Não consegui religar o atalho: ' + e.message, 'red');
    });
  }, []);
  useEffect(() => resume, [resume]);

  function listen() {
    if (shortcut && !paused.current) paused.current = pauseMacShortcut(true).catch(() => {});
    setMode('listening'); setCombo(''); setNote(null); setTest(null);
  }
  const cancel = useCallback((why: string | null = null) => { resume(); setMode('idle'); setCombo(''); setNote(why); }, [resume]);

  async function apply(next: string | null) {
    const p = paused.current;
    paused.current = null;
    setSaving(true);
    try {
      await p;
      await setMacShortcut(next);
      onSaved(next);
      setMode('idle'); setCombo(''); setNote(null);
      setTest(next ? 'waiting' : null);
    } catch (e) {
      paused.current = p;
      cancel((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    if (mode === 'idle') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Escape' && mode === 'review') {
        if (e.repeat) e.preventDefault(); // Espaço ainda segurado clicaria em Salvar, que acabou de ganhar o foco
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.type === 'keyup') { setCombo((c) => (hasMainKey(c) ? c : heldModifiers(e))); return; }
      if (e.code === 'Escape') { cancel(); return; }
      if (e.repeat) return;
      const next = acceleratorFromEvent(e);
      setCombo(next);
      if (!hasMainKey(next)) { setNote(null); return; }
      const problem = acceleratorProblem(next);
      setNote(problem);
      if (!problem) { setMode('review'); resume(); }
    };
    const onBlur = () => {
      if (mode === 'listening') cancel('A gravação parou porque outra janela veio para a frente. Se foi a combinação que abriu, ela já é de outro app.');
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKey, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [mode, cancel, resume]);

  useEffect(() => (test === 'waiting' ? onQuickShown(() => setTest('ok')) : undefined), [test]);

  const use = mode === 'review' ? systemUse(combo) : null;

  return (
    <div>
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="min-w-0 flex-1 basis-60">
          <div className="text-[13.5px] font-semibold text-creme">Atalho da janela rápida</div>
          <div className="text-[12px] text-creme-faint">Chama o Bukowiski de qualquer app. O macOS não avisa quando outro app já usa a mesma combinação (o ChatGPT usa {formatAccelerator('Alt+Space')}): só o teste confirma.</div>
        </div>
        {mode === 'idle' ? (
          <button onClick={listen} aria-label={`Trocar o atalho. Atual: ${shortcut ? formatAccelerator(shortcut) : 'desligado'}`} className="min-w-32 min-h-10 px-4 rounded-xl border border-default bg-surface-2 text-[15px] font-semibold text-creme hover:border-brand/50 transition-colors">
            {shortcut ? formatAccelerator(shortcut) : 'Desligado'}
          </button>
        ) : (
          <div role="status" className="min-w-32 min-h-10 px-4 rounded-xl border-2 border-brand bg-brand/10 text-[15px] font-semibold text-creme flex items-center justify-center">
            {combo ? formatAccelerator(combo) : <span className="text-[13px] font-medium text-creme-mute">Aperte as teclas…</span>}
          </div>
        )}
      </div>

      {note && <p role="alert" className="mt-2 text-[12.5px] text-semantic-amber">{note}</p>}
      {use && (
        <p className="mt-2 flex items-start gap-1.5 text-[12.5px] text-semantic-amber">
          <AlertTriangle size={14} className="shrink-0 mt-0.5" /> O macOS costuma usar essa combinação ({use}). Ela pode não chegar ao Thribus.
        </p>
      )}
      {test === 'waiting' && shortcut && (
        <p role="status" className="mt-2 text-[12.5px] text-creme">
          Aperte {formatAccelerator(shortcut)} agora para testar. Se a janela rápida não abrir, outro app usa essa combinação: grave outra.
        </p>
      )}
      {test === 'ok' && <p role="status" className="mt-2 flex items-center gap-1.5 text-[12.5px] font-semibold text-brand-bright"><CheckCircle2 size={14} /> Funcionou.</p>}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {mode === 'review' && (
          <button autoFocus onClick={() => void apply(combo)} disabled={saving} className="min-h-10 px-3.5 rounded-xl bg-brand text-white text-[13px] font-semibold hover:bg-brand-bright disabled:opacity-40 transition-colors inline-flex items-center gap-1.5">
            {saving && <Loader2 size={13} className="animate-spin" />} Salvar
          </button>
        )}
        {mode === 'review' && <button onClick={listen} disabled={saving} className={smallCls}>Gravar outra</button>}
        {mode !== 'idle' && <button onClick={() => cancel()} disabled={saving} className={smallCls}>Cancelar</button>}
        {mode === 'idle' && shortcut !== DEFAULT_ACCELERATOR && <button onClick={() => void apply(DEFAULT_ACCELERATOR)} disabled={saving} className={smallCls}>Voltar para {formatAccelerator(DEFAULT_ACCELERATOR)}</button>}
        {mode === 'idle' && shortcut && <button onClick={() => void apply(null)} disabled={saving} className={smallCls}>Desligar</button>}
      </div>
    </div>
  );
}
