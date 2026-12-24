-- ============================================================================
-- Captação — serviço da Thribus a ofertar para o lead
-- ============================================================================
-- `offers`: um lead pode caber em mais de um serviço; vazio = a definir. As chaves
-- vivem em src/lib/prospects.ts (OFFERS), sem check aqui: serviço novo não pede
-- migration.
--
-- Aplicar DEPOIS de 20261224_prospects_worked.sql e ANTES de publicar a tela nova.
-- Só acrescenta coluna com padrão: a tela e a ponte no ar seguem funcionando.
-- RLS: as policies de `prospects` (20261223) já cobrem a coluna nova.
-- ============================================================================

alter table public.prospects
  add column if not exists offers text[] not null default '{}';

create or replace function public.prospects_merge(p_base uuid, p_rows jsonb)
returns table (added integer, updated integer)
language sql security invoker set search_path = public as $$
  with incoming as (
    select distinct on (public.prospect_key(r.name, r.phone, r.city, r.address)) r.*
    from jsonb_to_recordset(p_rows) as r(
      name text, segment text, category text, phone text, whatsapp text, email text, instagram text, website text,
      maps_url text, city text, district text, state text, address text, cnpj text, rating numeric, reviews numeric,
      status text, worked boolean, company_size text, offers jsonb, notes text, extra jsonb)
    where btrim(coalesce(r.name, '')) <> ''
  ), saved as (
    insert into public.prospects as p (
      base_id, name, segment, category, phone, whatsapp, email, instagram, website, maps_url,
      city, district, state, address, cnpj, rating, reviews, status, worked, company_size, offers, notes, extra)
    select p_base, i.name, coalesce(nullif(i.segment, ''), 'Sem classe'), coalesce(i.category, ''), coalesce(i.phone, ''),
      coalesce(i.whatsapp, ''), coalesce(i.email, ''), coalesce(i.instagram, ''), coalesce(i.website, ''),
      coalesce(i.maps_url, ''), coalesce(i.city, ''), coalesce(i.district, ''), coalesce(i.state, ''),
      coalesce(i.address, ''), coalesce(i.cnpj, ''), i.rating, i.reviews::integer, coalesce(i.status, 'novo'),
      coalesce(i.worked, false), coalesce(i.company_size, ''),
      array(select jsonb_array_elements_text(case when jsonb_typeof(i.offers) = 'array' then i.offers else '[]'::jsonb end)),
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
      worked    = p.worked or excluded.worked,
      company_size = coalesce(nullif(p.company_size, ''), excluded.company_size),
      offers    = case when p.offers = '{}' then excluded.offers else p.offers end,
      notes     = coalesce(nullif(p.notes, ''), excluded.notes),
      rating    = coalesce(excluded.rating, p.rating),
      reviews   = coalesce(excluded.reviews, p.reviews),
      extra     = excluded.extra || p.extra
    returning (xmax = 0) as is_new
  )
  select count(*) filter (where is_new)::integer, count(*) filter (where not is_new)::integer from saved
$$;

create or replace function public.prospect_facets(p_base uuid default null)
returns jsonb
language sql stable security invoker set search_path = public as $$
  with rows as (
    select segment, status, city, worked, company_size, offers, phone, email, instagram from public.prospects where p_base is null or base_id = p_base
  )
  select jsonb_build_object(
    'total', (select count(*) from rows),
    'phone', (select count(*) from rows where phone <> ''),
    'email', (select count(*) from rows where email <> ''),
    'instagram', (select count(*) from rows where instagram <> ''),
    'worked', (select count(*) from rows where worked),
    'sizes', coalesce((select jsonb_object_agg(company_size, n) from (select company_size, count(*) n from rows where company_size <> '' group by 1) s), '{}'::jsonb),
    'offered', (select count(*) from rows where offers <> '{}'),
    'offers', coalesce((select jsonb_object_agg(offer, n) from (select offer, count(*) n from rows, unnest(offers) offer group by 1) s), '{}'::jsonb),
    'segments', coalesce((select jsonb_object_agg(segment, n) from (select segment, count(*) n from rows group by 1) s), '{}'::jsonb),
    'statuses', coalesce((select jsonb_object_agg(status, n) from (select status, count(*) n from rows group by 1) s), '{}'::jsonb),
    'cities', coalesce((select jsonb_object_agg(city, n) from (select city, count(*) n from rows where city <> '' group by 1) s), '{}'::jsonb))
$$;
