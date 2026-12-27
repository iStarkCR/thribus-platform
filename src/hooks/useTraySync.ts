/** Barra de menus do Mac: o que está rodando e o que espera resposta, visto da janela principal. */
import { useEffect } from 'react';
import { useAppStore } from '@/hooks/useAppStore';
import { useSession } from '@/hooks/useSession';
import { isMacApp, isMainWindow, onTrayAction, openInMain, setTray, type TrayItem } from '@/lib/native';
import { supabase } from '@/lib/supabase';
import { cancelMessage, subscribeChat } from '@/services/collaboratorChat';
import { stopDemand, subscribeDemands } from '@/services/demands';

const DAY_MS = 24 * 60 * 60_000;
// Uma resposta sendo escrita gera vários eventos por segundo: só relê quando eles param.
const SETTLE_MS = 1200;

interface Snapshot { running: TrayItem[]; questions: TrayItem[]; messages: { id: string; chat: string }[] }

interface ChatRow { id: string; session_id: string; chat_sessions: { title: string; side_of: string | null } | null }
/** Conversa lateral só abre pela principal dela. */
const chatItem = (r: ChatRow): TrayItem => ({ id: r.chat_sessions?.side_of ?? r.session_id, title: r.chat_sessions?.title ?? 'Conversa', kind: 'chat' });
const unique = (items: TrayItem[]) => items.filter((it, i) => items.findIndex((x) => x.id === it.id) === i);

async function readSnapshot(userId: string): Promise<Snapshot> {
  const sb = supabase!;
  const [chats, demands, questions] = await Promise.all([
    sb.from('collaborator_messages').select('id,session_id,chat_sessions(title,side_of)')
      .eq('user_id', userId).eq('role', 'user').in('status', ['pending', 'processing'])
      .not('session_id', 'is', null).gte('created_at', new Date(Date.now() - DAY_MS).toISOString())
      .order('created_at'),
    sb.from('team_demands').select('id,title').eq('user_id', userId).eq('status', 'doing').order('created_at'),
    sb.from('chat_questions').select('id,session_id,chat_sessions(title,side_of)')
      .eq('user_id', userId).eq('status', 'pending').gt('expires_at', new Date().toISOString()).order('created_at'),
  ]);
  const failed = chats.error ?? demands.error ?? questions.error;
  if (failed) throw failed;
  const rows = (chats.data ?? []) as unknown as ChatRow[];
  return {
    running: [...unique(rows.map(chatItem)), ...(demands.data ?? []).map((d): TrayItem => ({ id: d.id, title: d.title, kind: 'demand' }))],
    questions: unique(((questions.data ?? []) as unknown as ChatRow[]).map(chatItem)),
    messages: rows.map((r) => ({ id: r.id, chat: chatItem(r).id })),
  };
}

export function useTraySync() {
  const userId = useSession().user?.id;
  useEffect(() => {
    if (!supabase || !userId || !isMacApp() || !isMainWindow()) return;
    const uid = userId;
    let turn = 0;
    let sent = '';
    let timer = 0;

    const refresh = async () => {
      const mine = ++turn;
      window.clearTimeout(timer);
      let next = 60_000;
      try {
        const { running, questions } = await readSnapshot(uid);
        if (mine !== turn) return;
        if (running.length) next = 15_000;
        const state = JSON.stringify({ running, questions });
        if (state !== sent) { sent = state; void setTray({ running, questions }); }
      } catch { /* rede fora: a barra fica como está até a próxima leitura */ }
      if (mine === turn) timer = window.setTimeout(refresh, next);
    };
    let settle = 0;
    const onEvent = () => { window.clearTimeout(settle); settle = window.setTimeout(refresh, SETTLE_MS); };

    const stop = async (match: (kind: TrayItem['kind'], id: string) => boolean) => {
      try {
        const { running, messages } = await readSnapshot(uid);
        // Da última pra primeira: parar a que roda antes faria a próxima da fila começar.
        for (const m of messages.reverse()) if (match('chat', m.chat)) await cancelMessage(m.id);
        await Promise.all(running.filter((d) => d.kind === 'demand' && match('demand', d.id)).map((d) => stopDemand(d.id)));
      } catch (e) {
        useAppStore.getState().addToast('Não consegui parar: ' + (e as Error).message, 'red');
      }
      void refresh();
    };

    void refresh();
    const offs = [
      subscribeChat(uid, onEvent),
      subscribeDemands(uid, onEvent),
      onTrayAction((a) => {
        if (a.action === 'stop_all') void stop(() => true);
        else if (a.action === 'stop') void stop((kind, id) => kind === a.kind && id === a.id);
        else void openInMain(a.kind === 'demand' ? '/demands' : `/talk?session=${a.id}`);
      }),
    ];
    return () => {
      turn++;
      window.clearTimeout(timer);
      window.clearTimeout(settle);
      offs.forEach((off) => off());
      void setTray({ running: [], questions: [] });
    };
  }, [userId]);
}
