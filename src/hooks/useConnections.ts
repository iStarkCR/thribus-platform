import { useCallback, useEffect, useRef, useState } from 'react';
import { useAppStore } from '@/hooks/useAppStore';
import { isTauri, openExternal } from '@/lib/native';
import { disconnect, listConnections, liveAuthUrl, refreshChatgpt, requestConnection, subscribeConnections, type ConnectableApp, type Connection } from '@/services/connections';

const BUSY: Connection['status'][] = ['pedido', 'autorizar', 'codigo', 'desconectar'];
export const isBusy = (c?: Connection) => Boolean(c && BUSY.includes(c.status));

/** Conexões + o vai e vem com a página de autorização do serviço. */
export function useConnections() {
  const addToast = useAppStore((s) => s.addToast);
  const [list, setList] = useState<Connection[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const tabs = useRef(new Map<string, { tab: Window | null }>());

  const refetch = useCallback(async () => {
    const due = new Map(tabs.current); // uma leitura anterior ao pedido ainda traz o link vencido
    try {
      const rows = await listConnections();
      for (const c of rows) {
        const wait = due.get(c.key);
        if (!wait || tabs.current.get(c.key) !== wait) continue;
        const { tab } = wait;
        const url = liveAuthUrl(c);
        if (url) {
          tabs.current.delete(c.key);
          if (tab && !tab.closed) tab.location.href = url;
          else if (isTauri()) void openExternal(url);
          else window.open(url, '_blank');
        } else if (c.status === 'erro' || c.status === 'conectado') {
          tabs.current.delete(c.key);
          tab?.close();
        }
      }
      setList(rows);
      setError(null);
    } catch (e) { setError((e as Error).message); }
  }, []);

  useEffect(() => { refetch(); return subscribeConnections(refetch); }, [refetch]);
  const waiting = list?.some((c) => isBusy(c)) ?? false;
  useEffect(() => { // o aviso em tempo real pode se perder enquanto a aba está em segundo plano
    if (!waiting) return;
    const t = setInterval(refetch, 2000);
    return () => clearInterval(t);
  }, [waiting, refetch]);

  const run = useCallback(async (job: () => Promise<void>) => {
    try { await job(); await refetch(); } catch (e) { addToast(`Não deu certo: ${(e as Error).message}`, 'red'); }
  }, [addToast, refetch]);

  const connect = useCallback((app: ConnectableApp) => {
    // Aberta já no clique: depois da espera pela ponte o navegador bloquearia.
    const tab = isTauri() ? null : window.open('', '_blank');
    tab?.document.write('<title>Conectando…</title><p style="font:14px system-ui;padding:24px">Pedindo o acesso ao serviço. A página de autorização abre aqui em alguns segundos…</p>');
    return run(async () => {
      try { await requestConnection(app); } catch (e) { tab?.close(); throw e; }
      tabs.current.set(app.connKey!, { tab });
    });
  }, [run]);

  return {
    list: list ?? [], ready: list !== null, error, connect,
    disconnect: useCallback((c: Connection) => run(() => disconnect(c)), [run]),
    refreshChatgpt: useCallback(() => run(refreshChatgpt), [run]),
  };
}
