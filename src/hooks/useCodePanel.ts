import { create } from 'zustand';
import type { ChangeRange } from '@/services/codeWork';
import type { LineComment } from '@/lib/diff';

export type CodeTab = 'changes' | 'files' | 'pr' | 'preview' | 'terminal';

interface CodePanelState {
  open: boolean;
  tab: CodeTab;
  /** Mudanças de uma resposta; null = todas as da conversa. */
  range: ChangeRange | null;
  /** Arquivo a abrir na aba Arquivos. */
  target: { path: string; line: number | null } | null;
  /** Comentários ainda não enviados, por conversa. */
  comments: Record<string, LineComment[]>;
  show: (tab?: CodeTab, range?: ChangeRange | null) => void;
  openFile: (path: string, line?: number | null) => void;
  setTab: (tab: CodeTab) => void;
  close: () => void;
  setComments: (sessionId: string, list: LineComment[]) => void;
}

export const useCodePanel = create<CodePanelState>((set) => ({
  open: false, tab: 'changes', range: null, target: null, comments: {},
  show: (tab = 'changes', range = null) => set({ open: true, tab, range, target: null }),
  openFile: (path, line = null) => set({ open: true, tab: 'files', target: { path, line } }),
  setTab: (tab) => set({ tab }),
  close: () => set({ open: false }),
  setComments: (sessionId, list) => set((s) => ({ comments: { ...s.comments, [sessionId]: list } })),
}));
