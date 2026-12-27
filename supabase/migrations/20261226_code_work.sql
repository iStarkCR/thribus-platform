-- ============================================================================
-- Código no chat: diff, arquivos, pontos de retorno, PR e preview
-- ============================================================================
--   code_requests            → o painel pede, a ponte (no Mac) responde; some em 5 min
--   chat_sessions.isolate    → a conversa trabalha numa cópia própria do repositório (worktree)
--   chat_sessions.pr_watch   → correção automática do PR ligada nesta conversa (a ponte escreve)
-- Só super admin pede: o resultado traz código do Mac.
-- ============================================================================

create table if not exists public.code_requests (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid(),
  session_id  uuid not null references public.chat_sessions(id) on delete cascade,
  op          text not null,
  args        jsonb not null default '{}'::jsonb,
  status      text not null default 'pending' check (status in ('pending','running','done','error')),
  result      jsonb,
  error       text,
  created_at  timestamptz not null default now(),
  resolved_at timestamptz
);
create index if not exists idx_code_requests_pending on public.code_requests(created_at) where status = 'pending';
create index if not exists idx_code_requests_session on public.code_requests(session_id);

alter table public.code_requests enable row level security;

drop policy if exists "code_requests_read" on public.code_requests;
create policy "code_requests_read" on public.code_requests
  for select using (user_id = auth.uid() and public.is_super_admin());

drop policy if exists "code_requests_insert" on public.code_requests;
create policy "code_requests_insert" on public.code_requests
  for insert with check (
    user_id = auth.uid() and public.is_super_admin() and status = 'pending'
    and result is null and error is null and resolved_at is null
    and exists (select 1 from public.chat_sessions s where s.id = session_id and s.user_id = auth.uid())
  );
revoke update, delete on public.code_requests from anon, authenticated;
grant select, insert on public.code_requests to authenticated;
grant select, update, delete on public.code_requests to service_role;

alter table public.chat_sessions add column if not exists isolate boolean not null default false;
alter table public.chat_sessions add column if not exists pr_watch jsonb;
