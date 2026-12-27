/** Código da conversa: o painel pede, a ponte no Mac resolve na pasta dela e a resposta some em 5 min. */
import { supabase } from '@/lib/supabase';

export interface ChangedFile { path: string; old: string | null; status: string; add: number; del: number; binary: boolean; secret: boolean }
export interface ChangeRange { from: string; to: string }
export interface Changes extends Partial<ChangeRange> { repo: boolean; files: ChangedFile[]; add: number; del: number; count?: number }
export interface PlaceInfo { cwd: string; isolated: boolean; branch: string | null }
export interface PrCheck { name: string; state: 'ok' | 'fail' | 'running'; url: string | null }
export interface PullRequest {
  number: number; title: string; url: string; state: 'OPEN' | 'MERGED' | 'CLOSED'; draft: boolean; mergeable: string;
  review: string | null; branch: string; base: string; checks: PrCheck[];
}
export interface PrWatch { number: number; on: boolean; merge: boolean; tries: number }
export interface RestoreFile { path: string; action: 'delete' | 'recreate' | 'revert' }

interface Ops {
  info: [Record<string, never>, PlaceInfo];
  changes: [Partial<ChangeRange>, Changes];
  diff: [ChangeRange & { path: string; old: string | null }, { patch: string; cut: boolean }];
  files: [Record<string, never>, { files: string[] }];
  read: [{ path: string }, { content?: string; hash?: string; binary?: boolean }];
  write: [{ path: string; content: string; hash: string }, { hash: string }];
  restore_plan: [{ point: string }, { files: RestoreFile[] }];
  restore: [{ point: string }, { undo: string; files: number }];
  pr: [Record<string, never>, { pr: PullRequest | null; watch: PrWatch | null; branch: string | null }];
  pr_watch: [{ on: boolean; merge: boolean }, { watch: PrWatch }];
  pr_merge: [Record<string, never>, { merged: boolean }];
  preview_start: [Record<string, never>, { url: string }];
  preview_stop: [Record<string, never>, { stopped: boolean }];
  preview_status: [Record<string, never>, { url: string | null }];
  preview_shot: [{ path: string }, { image: string }];
}

export async function askCode<K extends keyof Ops>(sessionId: string, op: K, args: Ops[K][0], timeoutMs = 25_000): Promise<Ops[K][1]> {
  if (!supabase) throw new Error('Supabase não configurado');
  const { data: req, error } = await supabase.from('code_requests').insert({ session_id: sessionId, op, args }).select('id').single();
  if (error) throw error;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 300));
    const { data } = await supabase.from('code_requests').select('status,result,error').eq('id', req.id).maybeSingle();
    if (data?.status === 'done') return data.result as Ops[K][1];
    if (data?.status === 'error') throw new Error(data.error || 'a ponte não conseguiu atender');
  }
  throw new Error('a ponte não respondeu; confira se o Mac está ligado');
}
