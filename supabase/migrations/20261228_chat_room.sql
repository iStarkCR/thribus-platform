-- Sala: colaboradores convidados pra uma conversa. O dono continua em chat_sessions.agent_id.
-- Cada convidado tem a própria sessão do motor, então a memória de um não mistura com a do outro.
-- Quem sai fica com left_at: se voltar, retoma a sessão e recebe só o que perdeu.

create table if not exists public.chat_session_guests (
  session_id uuid not null references public.chat_sessions(id) on delete cascade,
  agent_id text not null references public.agents(id) on delete cascade,
  claude_session_id text,
  codex_thread_id text,
  context_tokens integer not null default 0,
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  primary key (session_id, agent_id)
);

alter table public.chat_session_guests enable row level security;

-- Vale o dono da conversa. O agente tem que ser visível pra ele (a RLS de agents filtra o exists).
drop policy if exists chat_session_guests_read on public.chat_session_guests;
create policy chat_session_guests_read on public.chat_session_guests
  for select to authenticated
  using (exists (select 1 from public.chat_sessions s where s.id = session_id
    and (s.user_id = (select auth.uid()) or public.is_super_admin())));

drop policy if exists chat_session_guests_add on public.chat_session_guests;
create policy chat_session_guests_add on public.chat_session_guests
  for insert to authenticated
  with check (
    exists (select 1 from public.chat_sessions s where s.id = session_id
      and (s.user_id = (select auth.uid()) or public.is_super_admin()))
    and exists (select 1 from public.agents a where a.id = agent_id)
  );

drop policy if exists chat_session_guests_change on public.chat_session_guests;
create policy chat_session_guests_change on public.chat_session_guests
  for update to authenticated
  using (exists (select 1 from public.chat_sessions s where s.id = session_id
    and (s.user_id = (select auth.uid()) or public.is_super_admin())))
  with check (exists (select 1 from public.chat_sessions s where s.id = session_id
    and (s.user_id = (select auth.uid()) or public.is_super_admin())));

-- O painel só entra e sai; sessão do motor e contexto são da ponte (service role).
revoke all on public.chat_session_guests from anon, authenticated;
grant select on public.chat_session_guests to authenticated;
grant insert (session_id, agent_id, left_at) on public.chat_session_guests to authenticated;
grant update (session_id, agent_id, left_at) on public.chat_session_guests to authenticated;
grant select, insert, update, delete on public.chat_session_guests to service_role;

-- Uso por conversa: soma quem falou nela, não só o dono (senão o custo do convidado some).
create or replace function public.chat_session_usage(p_agent_id text)
returns table (
  session_id        uuid,
  cost_usd          numeric,
  total_tokens      bigint,
  input_tokens      bigint,
  output_tokens     bigint,
  cache_read_tokens bigint,
  runs              bigint,
  last_at           timestamptz
)
language sql
stable
security invoker
set search_path = public
as $$
  select u.session_id,
         coalesce(sum(u.cost_usd), 0)::numeric,
         coalesce(sum(u.total_tokens), 0)::bigint,
         coalesce(sum(u.input_tokens), 0)::bigint,
         coalesce(sum(u.output_tokens), 0)::bigint,
         coalesce(sum(u.cache_read_tokens), 0)::bigint,
         count(*)::bigint,
         max(u.created_at)
    from public.cortex_usage u
    join public.chat_sessions s on s.id = u.session_id
   where u.kind = 'chat'
     and s.agent_id = p_agent_id
   group by u.session_id;
$$;

notify pgrst, 'reload schema';
