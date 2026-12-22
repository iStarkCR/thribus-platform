-- ============================================================================
-- Sites — métricas de visita e clique no WhatsApp dos sites públicos
-- ============================================================================
-- O site avisa a Edge Function `site-track`, que chama track_site_events() com a
-- service role. Só existem CONTAGENS por dia: nada identifica visitante (sem IP, sem
-- cookie, sem linha por visita) e o volume não cresce com o tráfego, só com as
-- combinações de página/origem/perfil do dia.
--
-- Eventos (o dedupe por visita é feito no navegador):
--   visit    1x por visita, na página de entrada
--   view     1x por visita em cada página
--   profile  1x por visita em cada perfil escolhido
--   click    1x por visita em cada página com clique no WhatsApp
--   lead     1x por visita, no primeiro clique no WhatsApp
-- Taxas: lead/visit no site e click/view na página nunca passam de 100%.
--
-- Cadastrar um site: insert em tracked_sites com o domínio (sem www) e as páginas
-- {"/": "Início", "/contato/": "Contato"}. Caminho fora da lista vira "(outras)".
-- RLS: membro do workspace dono do site e super-admin leem; ninguém escreve direto.
-- ============================================================================

create table if not exists public.tracked_sites (
  id           text primary key check (id ~ '^[a-z0-9-]{2,40}$'),
  workspace_id text not null references public.workspaces(id) on delete cascade,
  name         text not null check (length(btrim(name)) > 0),
  domain       text not null unique check (domain = lower(domain) and domain !~ '^www\.|/|:'),
  pages        jsonb not null default '{}'::jsonb check (jsonb_typeof(pages) = 'object'),
  created_at   timestamptz not null default now()
);

create index if not exists idx_tracked_sites_workspace on public.tracked_sites(workspace_id);

create table if not exists public.site_metrics_daily (
  site_id  text not null references public.tracked_sites(id) on delete cascade,
  day      date not null,
  event    text not null check (event in ('visit', 'view', 'profile', 'click', 'lead')),
  path     text not null,
  source   text not null,
  campaign text not null default '',
  device   text not null,
  profile  text not null default '',
  need     text not null default '',
  total    integer not null check (total > 0),
  primary key (site_id, day, event, path, source, campaign, device, profile, need)
);

-- ─── RLS ─────────────────────────────────────────────────────────────────────
alter table public.tracked_sites enable row level security;
alter table public.site_metrics_daily enable row level security;

drop policy if exists "tracked_sites_read" on public.tracked_sites;
create policy "tracked_sites_read" on public.tracked_sites
  for select to authenticated
  using (
    workspace_id in (select uw.workspace_id from public.user_workspaces uw where uw.user_id = auth.uid())
    or public.is_super_admin()
  );

-- a subconsulta passa pela RLS de tracked_sites
drop policy if exists "site_metrics_read" on public.site_metrics_daily;
create policy "site_metrics_read" on public.site_metrics_daily
  for select to authenticated
  using (site_id in (select s.id from public.tracked_sites s));

revoke all on public.tracked_sites, public.site_metrics_daily from anon, authenticated;
grant select on public.tracked_sites, public.site_metrics_daily to authenticated;
grant all on public.tracked_sites, public.site_metrics_daily to service_role;

-- ─── Escrita: só a Edge Function (service role) ──────────────────────────────
create or replace function public.track_site_events(p_domain text, p_events jsonb)
returns boolean language plpgsql security definer
set search_path = public
as $$
declare
  v_site public.tracked_sites;
  v_day  date := (now() at time zone 'America/Fortaleza')::date;
  v_full boolean;
begin
  select * into v_site from public.tracked_sites where domain = p_domain;
  if not found then return false; end if;

  -- Texto livre (campanha, perfil, necessidade) vem do navegador. Passou do teto do
  -- dia, tudo isso cai num balde só: abuso infla contagem, mas não enche o banco.
  select count(*) >= 2000 into v_full
    from public.site_metrics_daily where site_id = v_site.id and day = v_day;

  insert into public.site_metrics_daily as m
    (site_id, day, event, path, source, campaign, device, profile, need, total)
  select v_site.id, v_day, e.event,
         case when v_site.pages ? e.path then e.path else '(outras)' end,
         e.source,
         case when v_full and e.campaign <> '' then '(outras)' else e.campaign end,
         e.device,
         case when v_full and e.profile <> '' then '(outros)' else e.profile end,
         case when v_full and e.need <> '' then '(outros)' else e.need end,
         count(*)
    from jsonb_to_recordset(p_events)
      as e(event text, path text, source text, campaign text, device text, profile text, need text)
   group by 1, 2, 3, 4, 5, 6, 7, 8, 9
   order by 1, 2, 3, 4, 5, 6, 7, 8, 9
  on conflict (site_id, day, event, path, source, campaign, device, profile, need)
  do update set total = m.total + excluded.total;
  return true;
end;
$$;

revoke all on function public.track_site_events(text, jsonb) from public, anon, authenticated;
grant execute on function public.track_site_events(text, jsonb) to service_role;

-- ─── Leitura agregada (a RLS do chamador vale: security invoker) ─────────────
create or replace function public.site_metrics_summary(p_site text, p_from date, p_to date)
returns jsonb language sql stable security invoker
set search_path = public
as $$
  with m as (
    select * from public.site_metrics_daily
     where site_id = p_site and day between p_from and p_to
  )
  select jsonb_build_object(
    'totals', (select jsonb_build_object(
        'visits', coalesce(sum(total) filter (where event = 'visit'), 0),
        'views',  coalesce(sum(total) filter (where event = 'view'), 0),
        'leads',  coalesce(sum(total) filter (where event = 'lead'), 0)) from m),
    'daily', (select coalesce(jsonb_agg(d order by d.day), '[]') from (
        select day, coalesce(sum(total) filter (where event = 'visit'), 0) as visits,
                    coalesce(sum(total) filter (where event = 'lead'), 0) as leads
          from m where event in ('visit', 'lead') group by day) d),
    'pages', (select coalesce(jsonb_agg(d order by d.views desc, d.path), '[]') from (
        select path, coalesce(sum(total) filter (where event = 'view'), 0) as views,
                     coalesce(sum(total) filter (where event = 'click'), 0) as clicks
          from m where event in ('view', 'click') group by path) d),
    'sources', (select coalesce(jsonb_agg(d order by d.visits desc, d.name), '[]') from (
        select source as name, coalesce(sum(total) filter (where event = 'visit'), 0) as visits,
                               coalesce(sum(total) filter (where event = 'lead'), 0) as leads
          from m where event in ('visit', 'lead') group by source) d),
    'campaigns', (select coalesce(jsonb_agg(d order by d.visits desc, d.name), '[]') from (
        select campaign as name, coalesce(sum(total) filter (where event = 'visit'), 0) as visits,
                                 coalesce(sum(total) filter (where event = 'lead'), 0) as leads
          from m where event in ('visit', 'lead') and campaign <> '' group by campaign
         order by 2 desc limit 20) d),
    'devices', (select coalesce(jsonb_agg(d order by d.visits desc, d.name), '[]') from (
        select device as name, coalesce(sum(total) filter (where event = 'visit'), 0) as visits,
                               coalesce(sum(total) filter (where event = 'lead'), 0) as leads
          from m where event in ('visit', 'lead') group by device) d),
    'profiles', (select coalesce(jsonb_agg(d order by d.chosen desc, d.name), '[]') from (
        select profile as name, coalesce(sum(total) filter (where event = 'profile'), 0) as chosen,
                                coalesce(sum(total) filter (where event = 'click'), 0) as clicks
          from m where event in ('profile', 'click') and profile <> '' group by profile
         order by 2 desc limit 20) d),
    'needs', (select coalesce(jsonb_agg(d order by d.clicks desc, d.name), '[]') from (
        select need as name, sum(total) as clicks
          from m where event = 'click' and need <> '' group by need
         order by 2 desc limit 20) d)
  );
$$;

revoke all on function public.site_metrics_summary(text, date, date) from public, anon;
grant execute on function public.site_metrics_summary(text, date, date) to authenticated, service_role;
