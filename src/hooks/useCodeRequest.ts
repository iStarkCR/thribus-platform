import { useCallback, useEffect, useRef, useState } from 'react';

/** Carrega ao montar e quando `key` muda; resposta de um pedido antigo é descartada. */
export function useCodeRequest<T>(key: string, load: () => Promise<T>) {
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  const loadRef = useRef(load);
  loadRef.current = load;
  const turn = useRef(0);
  const reload = useCallback(async (quiet = false) => {
    const mine = ++turn.current;
    setState((s) => ({ data: quiet ? s.data : null, error: null, loading: true }));
    try {
      const data = await loadRef.current();
      if (mine === turn.current) setState({ data, error: null, loading: false });
    } catch (e) {
      if (mine === turn.current) setState((s) => ({ data: quiet ? s.data : null, error: (e as Error).message, loading: false }));
    }
  }, []);
  useEffect(() => {
    void reload();
    return () => { turn.current++; };
  }, [key, reload]);
  return { ...state, reload };
}
