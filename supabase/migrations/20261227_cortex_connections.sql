-- ============================================================================
-- Conectar apps pela plataforma — catálogo do Claude e do ChatGPT + conexões
-- ============================================================================
--   cortex_apps         o que dá pra conectar. A ponte (scripts/connections.mjs) atualiza
--                       todo dia; o painel só lê.
--     auth              null = ainda não testado · oauth = autoriza no navegador · open = sem login
--                       own_app = exige app registrado · key = exige chave · chatgpt = conecta na conta ChatGPT
--   cortex_connections  uma linha por app conectado (ou em andamento). A credencial NUNCA vem
--                       pra cá: fica no Mac. `code` só serve com o segredo que a ponte guardou.
--     status            pedido → autorizar → codigo → conectado · erro · desconectar
--
-- Aplicar ANTES de subir a ponte e a tela novas.
-- ============================================================================

create table if not exists public.cortex_apps (
  id           text primary key,
  source       text not null check (source in ('claude', 'chatgpt')),
  conn_key     text,
  name         text not null,
  description  text not null default '',
  author       text,
  category     text not null default 'Outras',
  icon_url     text,
  server_url   text,
  link_url     text,
  auth         text check (auth in ('oauth', 'open', 'own_app', 'key', 'chatgpt')),
  connected    boolean not null default false,
  rank         integer not null default 100000,
  updated_at   timestamptz not null default now()
);
create index if not exists cortex_apps_rank on public.cortex_apps (rank, id);

create table if not exists public.cortex_connections (
  key           text primary key check (key ~ '^[a-z0-9-]{1,60}$'),
  app_id        text references public.cortex_apps(id) on delete set null,
  name          text not null,
  status        text not null default 'pedido' check (status in ('pedido', 'autorizar', 'codigo', 'conectado', 'erro', 'desconectar')),
  redirect_uri  text,
  auth_url      text,
  state         text unique,
  code          text,
  iss           text,
  error         text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

alter table public.cortex_apps enable row level security;
alter table public.cortex_connections enable row level security;
drop policy if exists "cortex_apps_admin" on public.cortex_apps;
create policy "cortex_apps_admin" on public.cortex_apps for select using (public.is_super_admin());
drop policy if exists "cortex_connections_admin" on public.cortex_connections;
create policy "cortex_connections_admin" on public.cortex_connections
  for all using (public.is_super_admin()) with check (public.is_super_admin());

-- Volta da autorização. Pode cair num navegador sem login (app do Mac), então vale o
-- `state`: 256 bits sorteados pela ponte, de uso único.
create or replace function public.cortex_connection_callback(p_state text, p_code text, p_iss text default null, p_error text default null)
returns text language plpgsql security definer set search_path = public as $$
declare app text;
begin
  if coalesce(length(p_state), 0) < 40 then return null; end if;
  update cortex_connections set
    status = case when p_code is null then 'erro' else 'codigo' end,
    code = left(p_code, 4000), iss = left(p_iss, 500),
    error = case when p_code is null then left(coalesce(p_error, 'autorização cancelada'), 300) end,
    state = null, auth_url = null, updated_at = now()
  where state = p_state and status = 'autorizar' and updated_at > now() - interval '15 minutes'
  returning name into app;
  return app;
end $$;
revoke all on function public.cortex_connection_callback(text, text, text, text) from public;
grant execute on function public.cortex_connection_callback(text, text, text, text) to anon, authenticated;

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'cortex_connections') then
    alter publication supabase_realtime add table public.cortex_connections;
  end if;
end $$;
