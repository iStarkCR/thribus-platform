/** Painel de código da conversa: mudanças, arquivos, PR, preview e, no app do Mac, terminal. */
import { useEffect, useRef } from 'react';
import { AppWindow, Code2, X } from 'lucide-react';
import { ChangesTab } from '@/components/code/ChangesTab';
import { FilesTab } from '@/components/code/FilesTab';
import { PreviewTab } from '@/components/code/PreviewTab';
import { PrTab } from '@/components/code/PrTab';
import { TerminalTab } from '@/components/code/TerminalTab';
import { CodeEmpty } from '@/components/code/CodeStates';
import { useCodePanel, type CodeTab } from '@/hooks/useCodePanel';
import { isMacApp, isMainWindow, openAppWindow } from '@/lib/native';

const TABS: { id: CodeTab; label: string }[] = [
  { id: 'changes', label: 'Mudanças' }, { id: 'files', label: 'Arquivos' }, { id: 'pr', label: 'PR' }, { id: 'preview', label: 'Preview' },
];

export function CodePanel({ sessionId, hasFolder, isolated, version, onSend, fill = false }: {
  sessionId: string; hasFolder: boolean; isolated: boolean; version: string;
  /** Verdadeiro só quando a mensagem foi mesmo enviada. */
  onSend: (text: string) => Promise<boolean>;
  /** Ocupa a janela inteira (janela só do código). */
  fill?: boolean;
}) {
  const { tab, setTab, close } = useCodePanel();
  const hasTerminal = isMacApp() && isMainWindow();
  const tabs = hasTerminal ? [...TABS, { id: 'terminal' as const, label: 'Terminal' }] : TABS;
  const shown = useRef(sessionId);
  useEffect(() => {
    if (shown.current === sessionId) return;
    shown.current = sessionId;
    useCodePanel.setState({ range: null, target: null });
  }, [sessionId]);
  return (
    <aside aria-label="Código" className={`flex flex-col min-h-0 min-w-0 bg-surface-1 ${fill ? 'flex-1' : 'absolute inset-0 z-[62] md:static md:z-auto md:w-[min(46vw,720px)] border-l border-default'}`}>
      <div className="flex items-center gap-2 px-4 pt-3 pb-1 shrink-0">
        <Code2 size={16} className="shrink-0 text-brand-bright" />
        <div className="flex-1 min-w-0">
          <div className="text-[13.5px] font-bold text-creme">Código</div>
          {hasFolder && <div className="truncate text-[11.5px] text-creme-faint">{isolated ? 'Cópia só desta conversa' : 'Direto na pasta, dividida com outras conversas'}</div>}
        </div>
        {!fill && (
          <>
            <button onClick={() => { void openAppWindow(`/janela/codigo/${sessionId}`, 'Código'); }} aria-label="Abrir em outra janela" title="Abrir em outra janela" className="hidden md:flex w-8 h-8 rounded-lg items-center justify-center text-creme-faint hover:text-creme hover:bg-surface-hover"><AppWindow size={16} /></button>
            <button onClick={close} aria-label="Fechar" className="w-8 h-8 rounded-lg flex items-center justify-center text-creme-faint hover:text-creme hover:bg-surface-hover"><X size={17} /></button>
          </>
        )}
      </div>
      {hasFolder ? (
        <>
          <div role="tablist" className="flex gap-1 overflow-x-auto px-3 border-b border-default shrink-0">
            {tabs.map((t) => (
              <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)} className={`shrink-0 border-b-2 px-2.5 py-2 text-[13px] font-semibold transition-colors ${tab === t.id ? 'border-brand text-creme' : 'border-transparent text-creme-mute hover:text-creme'}`}>{t.label}</button>
            ))}
          </div>
          <div role="tabpanel" key={sessionId} className="flex flex-1 min-h-0 flex-col">
            {tab === 'changes' && <ChangesTab sessionId={sessionId} version={version} onSend={onSend} />}
            {tab === 'files' && <FilesTab sessionId={sessionId} />}
            {tab === 'pr' && <PrTab sessionId={sessionId} onSend={onSend} />}
            {tab === 'preview' && <PreviewTab sessionId={sessionId} />}
            {tab === 'terminal' && hasTerminal && <TerminalTab sessionId={sessionId} />}
          </div>
        </>
      ) : <CodeEmpty>Escolha a pasta do projeto no seletor “Pasta”, embaixo da conversa. Daí em diante as mudanças aparecem aqui.</CodeEmpty>}
    </aside>
  );
}
