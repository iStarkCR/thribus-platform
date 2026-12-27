-- Subagentes e lista de tarefas nos passos + versões dos artifacts.

alter table public.run_events
  add column if not exists parent_tool_use_id text,
  add column if not exists data jsonb;

create table if not exists public.artifact_versions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  agent_id text not null,
  session_id uuid, -- sem FK: a página sobrevive à conversa (o card da demanda e a conversa copiada apontam pra ela)
  demand_id uuid references public.team_demands(id) on delete cascade,
  key text not null,
  version integer not null,
  title text not null,
  type text,
  format text not null check (format in ('html', 'md')),
  content text not null,
  file text,
  created_at timestamptz not null default now(),
  check (session_id is not null or demand_id is not null)
);

create unique index if not exists artifact_versions_key_idx
  on public.artifact_versions (coalesce(session_id, demand_id), key, version);
create index if not exists artifact_versions_session_idx on public.artifact_versions (session_id);
create index if not exists artifact_versions_demand_idx on public.artifact_versions (demand_id);

alter table public.artifact_versions enable row level security;

-- Só a ponte (service role) grava; o painel lê.
drop policy if exists artifact_versions_read on public.artifact_versions;
create policy artifact_versions_read on public.artifact_versions
  for select to authenticated using (user_id = (select auth.uid()) or public.is_super_admin());

revoke all on public.artifact_versions from anon, authenticated;
grant select on public.artifact_versions to authenticated;
grant select, insert, update on public.artifact_versions to service_role;

notify pgrst, 'reload schema';
