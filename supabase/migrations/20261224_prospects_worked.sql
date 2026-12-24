-- ============================================================================
-- Captação — lead já trabalhado e porte da empresa
-- ============================================================================
-- `worked`: alguém já abordou esse lead (o status continua dizendo em que pé está).
-- `company_size`: porte na Receita; vazio quando a planilha não informa.
--
-- Só acrescenta coluna com padrão e recria as funções com a mesma assinatura: a
-- tela e a ponte que já estão no ar continuam funcionando sem mandar os campos.
-- Aplicar ANTES de publicar a tela nova, que lê as duas colunas.
-- RLS: as policies de `prospects` (20261223) já cobrem as colunas novas.
-- ============================================================================

alter table public.prospects
  add column if not exists worked boolean not null default false,
  add column if not exists company_size text not null default ''
    check (company_size in ('', 'MEI', 'ME', 'EPP', 'DEMAIS'));

-- Quem já saiu de "Novo" foi trabalhado.
update public.prospects set worked = true where status <> 'novo' and not worked;

create or replace function public.prospects_merge(p_base uuid, p_rows jsonb)
returns table (added integer, updated integer)
language sql security invoker set search_path = public as $$
  with incoming as (
    select distinct on (public.prospect_key(r.name, r.phone, r.city, r.address)) r.*
    from jsonb_to_recordset(p_rows) as r(
      name text, segment text, category text, phone text, whatsapp text, email text, instagram text, website text,
      maps_url text, city text, district text, state text, address text, cnpj text, rating numeric, reviews numeric,
      status text, worked boolean, company_size text, notes text, extra jsonb)
    where btrim(coalesce(r.name, '')) <> ''
  ), saved as (
    insert into public.prospects as p (
      base_id, name, segment, category, phone, whatsapp, email, instagram, website, maps_url,
      city, district, state, address, cnpj, rating, reviews, status, worked, company_size, notes, extra)
    select p_base, i.name, coalesce(nullif(i.segment, ''), 'Sem classe'), coalesce(i.category, ''), coalesce(i.phone, ''),
      coalesce(i.whatsapp, ''), coalesce(i.email, ''), coalesce(i.instagram, ''), coalesce(i.website, ''),
      coalesce(i.maps_url, ''), coalesce(i.city, ''), coalesce(i.district, ''), coalesce(i.state, ''),
      coalesce(i.address, ''), coalesce(i.cnpj, ''), i.rating, i.reviews::integer, coalesce(i.status, 'novo'),
      coalesce(i.worked, false), coalesce(i.company_size, ''),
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
    select segment, status, city, worked, company_size, phone, email, instagram from public.prospects where p_base is null or base_id = p_base
  )
  select jsonb_build_object(
    'total', (select count(*) from rows),
    'phone', (select count(*) from rows where phone <> ''),
    'email', (select count(*) from rows where email <> ''),
    'instagram', (select count(*) from rows where instagram <> ''),
    'worked', (select count(*) from rows where worked),
    'sizes', coalesce((select jsonb_object_agg(company_size, n) from (select company_size, count(*) n from rows where company_size <> '' group by 1) s), '{}'::jsonb),
    'segments', coalesce((select jsonb_object_agg(segment, n) from (select segment, count(*) n from rows group by 1) s), '{}'::jsonb),
    'statuses', coalesce((select jsonb_object_agg(status, n) from (select status, count(*) n from rows group by 1) s), '{}'::jsonb),
    'cities', coalesce((select jsonb_object_agg(city, n) from (select city, count(*) n from rows where city <> '' group by 1) s), '{}'::jsonb))
$$;
