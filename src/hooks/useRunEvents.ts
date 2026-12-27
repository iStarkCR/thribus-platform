import { useEffect, useRef, useState } from 'react';
import { mergeRows } from '@/lib/runTree';
import { listRunEvents, subscribeRunEvents, type RunEvent } from '@/services/runEvents';

const THROTTLE_MS = 350;
const SAFETY_MS = 15_000;
/** O fim do último passo pode ser gravado logo depois da resposta. */
const SETTLE_MS = 2000;
/** Acima disso a lista de ids estoura a URL: relê tudo. */
const MAX_IDS = 50;
const EMPTY: RunEvent[] = [];

/** Passos de uma execução. Com `live`, acompanha ao vivo relendo só as linhas que mudaram. */
export function useRunEvents(refId: string | null | undefined, live: boolean): RunEvent[] {
  const [state, setState] = useState<{ refId: string; rows: RunEvent[] } | null>(null);
  const liveRef = useRef<string | null>(null);

  useEffect(() => {
    if (!refId) return;
    let on = true;
    let busy = false;
    let all = true;
    let timer: number | undefined;
    const ids = new Set<string>();

    const load = async () => {
      const full = all || ids.size > MAX_IDS;
      const wanted = full ? undefined : [...ids];
      timer = undefined;
      busy = true;
      all = false;
      ids.clear();
      let failed = false;
      try {
        const rows = await listRunEvents(refId, wanted);
        if (!on) return;
        setState((cur) => {
          const prev = cur?.refId === refId ? cur.rows : EMPTY;
          const next = mergeRows(prev, rows, full);
          return cur?.refId === refId && next === prev ? cur : { refId, rows: next };
        });
      } catch {
        // Sem rede: a próxima mudança ou a releitura de segurança busca tudo.
        failed = true;
        all = true;
      }
      busy = false;
      if (on && !failed && (all || ids.size)) schedule();
    };
    const schedule = () => { timer ??= window.setTimeout(load, THROTTLE_MS); };
    const changed = (id: string | null) => {
      if (id) ids.add(id); else all = true;
      if (!busy) schedule();
    };

    void load();
    const unsub = live ? subscribeRunEvents(refId, changed) : undefined;
    const safety = live ? window.setInterval(() => changed(null), SAFETY_MS) : undefined;
    const settle = !live && liveRef.current === refId ? window.setTimeout(() => changed(null), SETTLE_MS) : undefined;
    liveRef.current = live ? refId : null;
    return () => {
      on = false;
      unsub?.();
      window.clearInterval(safety);
      window.clearTimeout(settle);
      window.clearTimeout(timer);
    };
  }, [refId, live]);

  return state && state.refId === refId ? state.rows : EMPTY;
}
