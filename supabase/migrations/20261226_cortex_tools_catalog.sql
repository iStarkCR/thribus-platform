-- ============================================================================
-- Catálogo de ferramentas — Bukowiski, Claude e ChatGPT, com quem pode e quem usa
-- ============================================================================
-- `tools` continua sendo só as ferramentas HTTP dos agentes de cliente: o worker
-- entrega cada uma por nome + scope (cliente), então o catálogo não entra lá.
--
--   cortex_tools  o que o time interno alcança pela ponte. A ponte (scripts/tools-sync.mjs)
--                 inclui e descreve; categoria, liga/desliga e acesso são do painel.
--   key           claude:Bash · mcp:rea · agent:code-reviewer · gpt:web · script:x · app:x
--   controllable  false = o painel só mostra (não há como desligar por execução)
--   essential     desligar costuma quebrar o colaborador; o painel avisa
--
-- Aplicar ANTES de subir a ponte e a tela novas.
-- ============================================================================

alter table public.tools add column if not exists category text;

create table if not exists public.cortex_tools (
  id                 uuid primary key default gen_random_uuid(),
  key                text not null unique,
  name               text not null,
  description        text,
  origin             text not null check (origin in ('bukowiski', 'claude', 'chatgpt')),
  kind               text not null check (kind in ('nativa', 'conector', 'especialista', 'script', 'app')),
  category           text not null default 'Outras',
  controllable       boolean not null default true,
  essential          boolean not null default false,
  enabled            boolean not null default true,
  access_restricted  boolean not null default false,
  access_agent_ids   text[] not null default '{}',
  access_sector_ids  text[] not null default '{}',
  missing_since      timestamptz,
  created_at         timestamptz not null default now()
);

alter table public.cortex_tools enable row level security;
drop policy if exists "cortex_tools_admin" on public.cortex_tools;
create policy "cortex_tools_admin" on public.cortex_tools
  for all using (public.is_super_admin()) with check (public.is_super_admin());

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'cortex_tools') then
    alter publication supabase_realtime add table public.cortex_tools;
  end if;
end $$;

-- Uso real por colaborador. Os passos do time interno ficam em run_events (o conector
-- conta como um só; o especialista vem do pedido ao Agent); os dos agentes de cliente,
-- em executions. `engine` separa Claude de GPT, que gravam os mesmos rótulos.
create or replace function public.cortex_tool_usage()
returns table (label text, engine text, agent_id text, uses bigint, last_used_at timestamptz)
language sql stable security definer set search_path = public as $$
  with steps as (
    select ref_id, label, input, created_at from run_events
    where kind = 'tool' and label is not null and (select public.is_super_admin())
  ), named as (
    select ref_id, created_at, case when label like 'mcp\_\_%' then 'mcp__' || split_part(label, '__', 2) else label end as label from steps
    union all
    select ref_id, created_at, 'agent:' || substring(input from '"subagent_type"\s*:\s*"([^"]+)"') from steps where label in ('Agent', 'Task')
    union all -- script do Mac: só quando o comando o executa, não quando lê ou lista o arquivo
    select s.ref_id, s.created_at, t.key
    from steps s
    cross join lateral regexp_matches(s.input, '(?:(?:python3?|bash|zsh|sh|node|source)\s+(?:-\w+\s+)*|(?:^|[;&|($\n"])\s*(?:nohup\s+)?)["'']?(?:[~./$][^\s"'';|&]*/)?([\w.-]+\.(?:sh|py|js|mjs))\y', 'g') as m(hit)
    join cortex_tools t on t.kind = 'script' and t.key = 'script:' || m.hit[1]
    where s.label = 'Bash' and s.input ~ '\.(sh|py|js|mjs)'
  ), grouped as (
    select ref_id, label, count(*) as uses, max(created_at) as last_used_at from named where label is not null group by 1, 2
  ), refs as ( -- a conversa apagada some das duas primeiras, mas o dono continua em cortex_usage
    select id, min(agent_id) as agent_id from (
      select id, agent_id from collaborator_messages
      union all select id, agent_id from team_demands
      union all select ref_id, agent_id from cortex_usage
    ) o where id is not null and agent_id is not null group by id
  ), gpt as ( -- só GPT: o Claude que pediu ajuda ao GPT tem os dois modelos no mesmo ref_id
    select ref_id from cortex_usage group by ref_id having bool_and(model like 'gpt-%')
  )
  select g.label, case when gpt.ref_id is null then 'claude' else 'gpt' end, r.agent_id, sum(g.uses)::bigint, max(g.last_used_at)
  from grouped g join refs r on r.id = g.ref_id left join gpt on gpt.ref_id = g.ref_id
  group by 1, 2, 3
  union all
  select t.name, 'cliente', e.agent_id::text, count(*)::bigint, max(e.created_at)
  from executions e cross join lateral unnest(e.tools_used) as t(name)
  where e.agent_id is not null and (select public.is_super_admin())
  group by 1, 3
$$;
revoke all on function public.cortex_tool_usage() from public, anon;
grant execute on function public.cortex_tool_usage() to authenticated;
