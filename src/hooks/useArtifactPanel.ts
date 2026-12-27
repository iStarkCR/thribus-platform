import { create } from 'zustand';

export interface ArtifactRef {
  title: string; type?: string; content?: string; id?: string; format?: 'html' | 'md'; key?: string; version?: number;
  /** Conversa onde o usuário abriu o artifact; os pedidos do painel vão pra ela. */
  sessionId?: string;
}

interface ArtifactPanelState {
  artifact: ArtifactRef | null;
  /**
   * Ids já vistos nas respostas, por `key`. É como o painel aberto descobre que chegou outra versão.
   * O número não serve: cada conversa conta as suas, e o mesmo nome se repete entre elas.
   * Map porque a `key` vem do texto do modelo: "constructor" num objeto acharia a função do JS.
   */
  seen: Map<string, string[]>;
  open: (a: ArtifactRef) => void;
  close: () => void;
  see: (key: string, id: string) => void;
}

export const useArtifactPanel = create<ArtifactPanelState>((set) => ({
  artifact: null, seen: new Map(),
  open: (artifact) => set({ artifact }),
  close: () => set({ artifact: null }),
  see: (key, id) => set((s) => {
    const ids = s.seen.get(key) ?? [];
    return ids.includes(id) ? s : { seen: new Map(s.seen).set(key, [...ids, id]) };
  }),
}));
