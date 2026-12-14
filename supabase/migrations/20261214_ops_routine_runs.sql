-- ============================================================================
-- Execuções das rotinas do daemon (briefing matinal, varredura de alerta)
-- ============================================================================
-- O daemon do Bukowiski (proactive.v2.js) roda as rotinas padrão no Mac do
-- Charles e grava cada execução aqui. O organograma lê pra mostrar "Rotinas de
-- hoje" com status real, o resultado da última varredura dos sistemas e o
-- snapshot da memória (vault + índice de conversas), que só existe no Mac.
-- Append-only: o daemon insere com a role do DATABASE_URL (bypassa RLS).
-- ============================================================================

create table if not exists public.ops_routine_runs (
  id        uuid primary key default gen_random_uuid(),
  user_id   uuid not null,
  routine   text not null,                       -- 'briefing' | 'alerta'
  status    text not null check (status in ('ok','alert','error')),
  summary   text,
  detail    jsonb not null default '{}'::jsonb,  -- schedule, systems, memory
  ran_at    timestamptz not null default now()
);

create index if not exists idx_ops_routine_runs_user_ran
  on public.ops_routine_runs(user_id, ran_at desc);

alter table public.ops_routine_runs enable row level security;

drop policy if exists "ops_routine_runs_own_read" on public.ops_routine_runs;
create policy "ops_routine_runs_own_read" on public.ops_routine_runs
  for select
  using (user_id = auth.uid() or public.is_super_admin());

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename = 'ops_routine_runs'
  ) then
    alter publication supabase_realtime add table public.ops_routine_runs;
  end if;
end $$;
