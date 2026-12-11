/**
 * Aviso global quando uma demanda termina (em qualquer tela): toast + notificação
 * nativa do Mac. É o "te aviso quando terminar" que antes dependia do chat estar
 * aberto — agora vem do próprio banco (realtime de team_demands).
 */
import { useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { useAppStore } from '@/hooks/useAppStore';
import { isTauri, notify } from '@/lib/native';

interface DemandRow { id: string; title: string; status: string; finished_at: string | null; error: string | null }

let seq = 0;
export function useDemandNotifications(userId: string | null | undefined) {
  useEffect(() => {
    const sb = supabase;
    if (!sb || !userId) return;
    const notified = new Set<string>(); // id+finished_at (thread reply notifica de novo)
    const ch = sb
      .channel(`demand-notify:${userId}:${++seq}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'team_demands' }, (payload) => {
        const d = payload.new as DemandRow | null;
        if (!d || (d.status !== 'done' && d.status !== 'error') || !d.finished_at) return;
        // só o que ACABOU de terminar (evita notificar edição de card antigo)
        if (Date.now() - new Date(d.finished_at).getTime() > 90_000) return;
        const key = `${d.id}:${d.finished_at}`;
        if (notified.has(key)) return;
        notified.add(key);
        const ok = d.status === 'done';
        const title = ok ? 'Demanda concluída' : 'Demanda falhou';
        // Janela em foco → toast. Em background (app nativo) → só a notificação do
        // Mac, que abre /demands no clique (o addToast já espelharia no nativo e
        // sairiam duas).
        if (isTauri() && !document.hasFocus()) {
          void notify(title, ok ? d.title : `${d.title} — ${(d.error ?? '').slice(0, 120)}`, '/demands');
        } else {
          useAppStore.getState().addToast(`${ok ? '✅' : '⚠️'} ${title}: ${d.title.slice(0, 80)}`, ok ? 'green' : 'red');
        }
      })
      .subscribe();
    return () => { sb.removeChannel(ch); };
  }, [userId]);
}
