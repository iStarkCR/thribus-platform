-- ============================================================================
-- Interação no chat: pergunta no meio da tarefa, @arquivo e conversa lateral
-- ============================================================================
--   chat_questions          → a ponte pergunta, o painel responde, a execução continua
--   work_file_requests      → o painel pede a lista de arquivos da pasta de trabalho
--   chat_sessions.side_of   → conversa lateral: aponta pra conversa de onde saiu
-- A ponte acessa tudo por service role.
-- ============================================================================

create table if not exists public.chat_questions (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null references public.chat_sessions(id) on delete cascade,
  message_id  uuid references public.collaborator_messages(id) on delete cascade,
  user_id     uuid not null,
  agent_id    text not null,
  questions   jsonb not null,                -- [{ question, header, multiSelect, options: [{ label, description }] }]
  answers     jsonb,                         -- [{ question, answer }]
  status      text not null default 'pending' check (status in ('pending','answered','expired','cancelled')),
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  answered_at timestamptz
);
create index if not exists idx_chat_questions_session on public.chat_questions(session_id, status);
create index if not exists idx_chat_questions_message on public.chat_questions(message_id);

alter table public.chat_questions enable row level security;

drop policy if exists "chat_questions_read" on public.chat_questions;
create policy "chat_questions_read" on public.chat_questions
  for select using (user_id = auth.uid() or public.is_super_admin());

-- Só responde, uma vez, a própria pergunta; o texto dela não muda.
drop policy if exists "chat_questions_answer" on public.chat_questions;
create policy "chat_questions_answer" on public.chat_questions
  for update using (user_id = auth.uid() and status = 'pending')
  with check (user_id = auth.uid() and status = 'answered');
revoke insert, update, delete on public.chat_questions from anon, authenticated;
grant select on public.chat_questions to authenticated;
grant update (status, answers, answered_at) on public.chat_questions to authenticated;
grant select, insert, update on public.chat_questions to service_role;

create table if not exists public.work_file_requests (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid(),
  agent_id    text not null,
  folder      text,                          -- vazio = pasta padrão do colaborador
  status      text not null default 'pending' check (status in ('pending','done','error')),
  files       jsonb,                         -- ["src/app.ts", …]
  error       text,
  created_at  timestamptz not null default now(),
  resolved_at timestamptz
);
create index if not exists idx_work_file_requests_pending
  on public.work_file_requests(created_at) where status = 'pending';

alter table public.work_file_requests enable row level security;

drop policy if exists "work_file_requests_read" on public.work_file_requests;
create policy "work_file_requests_read" on public.work_file_requests
  for select using (user_id = auth.uid());

drop policy if exists "work_file_requests_insert" on public.work_file_requests;
create policy "work_file_requests_insert" on public.work_file_requests
  for insert with check (user_id = auth.uid() and status = 'pending');
revoke update, delete on public.work_file_requests from anon, authenticated;
grant select, insert on public.work_file_requests to authenticated;
grant select, update, delete on public.work_file_requests to service_role;

alter table public.chat_sessions
  add column if not exists side_of uuid references public.chat_sessions(id) on delete cascade;
create index if not exists idx_chat_sessions_side_of on public.chat_sessions(side_of) where side_of is not null;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_questions'
  ) then
    alter publication supabase_realtime add table public.chat_questions;
  end if;
end $$;
