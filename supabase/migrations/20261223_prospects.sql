-- ============================================================================
-- Captação — bases de prospecção e pesquisa no Google Maps
-- ============================================================================
-- Ferramenta INTERNA do painel (Operação → Captação). Uma base (`prospect_bases`)
-- nasce de uma planilha ou de uma pesquisa e guarda empresas (`prospects`).
--
-- A pesquisa (`prospect_searches`) é uma fila: o painel insere 'pending' e a ponte
-- (scripts/prospect-search.mjs), que roda no Mac com o motor do Google Maps,
-- executa e grava as empresas por `prospects_merge`.
--
-- Mesma empresa na mesma base = mesmo `dedupe_key` (nome + telefone; sem telefone,
-- nome + cidade e endereço). `prospects_merge` só completa o que está vazio: subir
-- a planilha de novo ou repetir a pesquisa não apaga status nem anotação.
-- `prospect_key` tem espelho em src/lib/prospects.ts (prospectKey).
--
-- RLS: só super-admin (idea_simulations). Há dado pessoal de MEI e autônomo aqui, e
-- a pesquisa executa no Mac do Charles: cliente não lê nem enfileira. A ponte usa
-- service role.
--
-- Aplicar também no schema `staging` (previews), ver docs/STAGING-SETUP.md.
-- ============================================================================

create or replace function public.prospect_fold(s text)
returns text language sql immutable parallel safe as $$
  select btrim(regexp_replace(
    translate(lower(coalesce(s, '')), 'áàâãäåéèêëíìîïóòôõöúùûüçñ', 'aaaaaaeeeeiiiiooooouuuucn'),
    '[^a-z0-9]+', ' ', 'g'))
$$;

create or replace function public.prospect_key(p_name text, p_phone text, p_city text, p_address text)
returns text language sql immutable parallel safe as $$
  select public.prospect_fold(p_name) || '|' || coalesce(
    nullif(right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 8), ''),
    public.prospect_fold(coalesce(p_city, '') || ' ' || coalesce(p_address, '')))
$$;

create table if not exists public.prospect_bases (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(btrim(name)) > 0),
  source     text not null default 'planilha' check (source in ('planilha', 'google')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.prospects (
  id         uuid primary key default gen_random_uuid(),
  base_id    uuid not null references public.prospect_bases(id) on delete cascade,
  name       text not null check (length(btrim(name)) > 0),
  segment    text not null default 'Sem classe',
  category   text not null default '',
  phone      text not null default '',
  whatsapp   text not null default '',
  email      text not null default '',
  instagram  text not null default '',
  website    text not null default '',
  maps_url   text not null default '',
  city       text not null default '',
  district   text not null default '',
  state      text not null default '',
  address    text not null default '',
  cnpj       text not null default '',
  rating     numeric,
  reviews    integer,
  status     text not null default 'novo'
             check (status in ('novo', 'contatado', 'respondeu', 'reuniao', 'cliente', 'descartado')),
  notes      text not null default '',
  extra      jsonb not null default '{}'::jsonb check (jsonb_typeof(extra) = 'object'),
  dedupe_key text not null generated always as (public.prospect_key(name, phone, city, address)) stored,
  search     text not null generated always as (public.prospect_fold(
               name || ' ' || category || ' ' || city || ' ' || district || ' ' || email || ' ' || instagram || ' ' || phone)
               || ' ' || regexp_replace(phone, '\D', '', 'g')) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint prospects_base_key unique (base_id, dedupe_key)
);

create index if not exists idx_prospects_recent on public.prospects(created_at desc, id);
create index if not exists idx_prospects_base_segment on public.prospects(base_id, segment);

create table if not exists public.prospect_searches (
  id          uuid primary key default gen_random_uuid(),
  base_id     uuid not null references public.prospect_bases(id) on delete cascade,
  terms       jsonb not null check (jsonb_typeof(terms) = 'array' and jsonb_array_length(terms) between 1 and 12),
  place       text not null check (length(btrim(place)) between 2 and 120),
  depth       integer not null default 1 check (depth between 1 and 6),
  status      text not null default 'pending' check (status in ('pending', 'running', 'done', 'error', 'canceled')),
  term        integer not null default 0,
  stage       text not null default 'fila' check (stage in ('fila', 'maps', 'sites')),
  percent     integer not null default 0,
  found       integer not null default 0,
  error       text,
  created_at  timestamptz not null default now(),
  started_at  timestamptz,
  finished_at timestamptz
);

create index if not exists idx_prospect_searches_status on public.prospect_searches(status, created_at);
create index if not exists idx_prospect_searches_base on public.prospect_searches(base_id);

-- ─── Funções do painel e da ponte (security invoker: a RLS vale dentro delas) ─

create or replace function public.prospects_merge(p_base uuid, p_rows jsonb)
returns table (added integer, updated integer)
language sql security invoker set search_path = public as $$
  with incoming as (
    select distinct on (public.prospect_key(r.name, r.phone, r.city, r.address)) r.*
    from jsonb_to_recordset(p_rows) as r(
      name text, segment text, category text, phone text, whatsapp text, email text, instagram text, website text,
      maps_url text, city text, district text, state text, address text, cnpj text, rating numeric, reviews numeric,
      status text, notes text, extra jsonb)
    where btrim(coalesce(r.name, '')) <> ''
  ), saved as (
    insert into public.prospects as p (
      base_id, name, segment, category, phone, whatsapp, email, instagram, website, maps_url,
      city, district, state, address, cnpj, rating, reviews, status, notes, extra)
    select p_base, i.name, coalesce(nullif(i.segment, ''), 'Sem classe'), coalesce(i.category, ''), coalesce(i.phone, ''),
      coalesce(i.whatsapp, ''), coalesce(i.email, ''), coalesce(i.instagram, ''), coalesce(i.website, ''),
      coalesce(i.maps_url, ''), coalesce(i.city, ''), coalesce(i.district, ''), coalesce(i.state, ''),
      coalesce(i.address, ''), coalesce(i.cnpj, ''), i.rating, i.reviews::integer, coalesce(i.status, 'novo'),
      coalesce(i.notes, ''), coalesce(i.extra, '{}'::jsonb)
    from incoming i
    on conflict (base_id, dedupe_key) do update set
      segment   = case when p.segment = 'Sem classe' then excluded.segment else p.segment end,
      category  = coalesce(nullif(p.category, ''), excluded.category),
      phone     = coalesce(nullif(p.phone, ''), excluded.phone),
      whatsapp  = coalesce(nullif(p.whatsapp, ''), excluded.whatsapp),
      email     = coalesce(nullif(p.email, ''), excluded.email),
      instagram = coalesce(nullif(p.instagram, ''), excluded.instagram),
      website   = coalesce(nullif(p.website, ''), excluded.website),
      maps_url  = coalesce(nullif(p.maps_url, ''), excluded.maps_url),
      city      = coalesce(nullif(p.city, ''), excluded.city),
      district  = coalesce(nullif(p.district, ''), excluded.district),
      state     = coalesce(nullif(p.state, ''), excluded.state),
      address   = coalesce(nullif(p.address, ''), excluded.address),
      cnpj      = coalesce(nullif(p.cnpj, ''), excluded.cnpj),
      notes     = coalesce(nullif(p.notes, ''), excluded.notes),
      rating    = coalesce(excluded.rating, p.rating),
      reviews   = coalesce(excluded.reviews, p.reviews),
      extra     = excluded.extra || p.extra
    returning (xmax = 0) as is_new
  )
  select count(*) filter (where is_new)::integer, count(*) filter (where not is_new)::integer from saved
$$;

-- Leva empresas pra outra base. Quem já existe no destino fica onde está.
create or replace function public.prospects_move(p_ids uuid[], p_base uuid)
returns integer
language sql security invoker set search_path = public as $$
  with chosen as (
    select distinct on (dedupe_key) id from public.prospects
    where id = any(p_ids) and base_id <> p_base order by dedupe_key, created_at
  ), moved as (
    update public.prospects p set base_id = p_base
    where p.id in (select id from chosen)
      and not exists (select 1 from public.prospects t where t.base_id = p_base and t.dedupe_key = p.dedupe_key)
    returning 1
  )
  select count(*)::integer from moved
$$;

create or replace function public.prospect_facets(p_base uuid default null)
returns jsonb
language sql stable security invoker set search_path = public as $$
  with rows as (
    select segment, status, city, phone, email, instagram from public.prospects where p_base is null or base_id = p_base
  )
  select jsonb_build_object(
    'total', (select count(*) from rows),
    'phone', (select count(*) from rows where phone <> ''),
    'email', (select count(*) from rows where email <> ''),
    'instagram', (select count(*) from rows where instagram <> ''),
    'segments', coalesce((select jsonb_object_agg(segment, n) from (select segment, count(*) n from rows group by 1) s), '{}'::jsonb),
    'statuses', coalesce((select jsonb_object_agg(status, n) from (select status, count(*) n from rows group by 1) s), '{}'::jsonb),
    'cities', coalesce((select jsonb_object_agg(city, n) from (select city, count(*) n from rows where city <> '' group by 1) s), '{}'::jsonb))
$$;

-- ─── RLS ─────────────────────────────────────────────────────────────────────
alter table public.prospect_bases    enable row level security;
alter table public.prospects         enable row level security;
alter table public.prospect_searches enable row level security;

drop policy if exists "prospect_bases_admin" on public.prospect_bases;
create policy "prospect_bases_admin" on public.prospect_bases
  for all using ((select public.is_super_admin())) with check ((select public.is_super_admin()));

drop policy if exists "prospects_admin" on public.prospects;
create policy "prospects_admin" on public.prospects
  for all using ((select public.is_super_admin())) with check ((select public.is_super_admin()));

drop policy if exists "prospect_searches_admin" on public.prospect_searches;
create policy "prospect_searches_admin" on public.prospect_searches
  for all using ((select public.is_super_admin())) with check ((select public.is_super_admin()));

-- updated_at automático (reusa o trigger genérico já definido no repo)
drop trigger if exists trg_prospect_bases_touch on public.prospect_bases;
create trigger trg_prospect_bases_touch before update on public.prospect_bases
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_prospects_touch on public.prospects;
create trigger trg_prospects_touch before update on public.prospects
  for each row execute function public.touch_updated_at();
