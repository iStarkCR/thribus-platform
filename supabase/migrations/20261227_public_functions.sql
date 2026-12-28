-- ============================================================================
-- Funções do schema public: quem pode chamar o quê
-- ============================================================================
-- Aplicada à mão, como as demais. O Supabase dá EXECUTE a anon e authenticated em toda
-- função nova do schema public, então cada uma precisa dizer quem fica de fora.
-- Policies chamam is_super_admin, can_write_admin e current_user_workspaces também como
-- anon: essas ficam abertas de propósito e respondem "não" pra quem não tem login.
-- ============================================================================

-- ─── Cofre ───────────────────────────────────────────────────────────────────
-- Mesma regra da policy secrets_write: dono ou admin do workspace.
create or replace function public.upsert_workspace_secret(
  p_workspace_id text, p_key text, p_category text, p_value text, p_masked text,
  p_rotates_every_days integer default null
) returns uuid
language plpgsql security definer set search_path = public, extensions
as $$
declare v_id uuid;
begin
  if not public.can_write_admin(p_workspace_id) then
    raise exception 'apenas dono ou admin do workspace gerencia chaves' using errcode = '42501';
  end if;
  insert into public.workspace_secrets (workspace_id, key, category, value_encrypted, masked_value, rotates_every_days)
  values (p_workspace_id, p_key, p_category, public.vault_encrypt(p_value), p_masked, p_rotates_every_days)
  on conflict (workspace_id, key) do update set
    category = excluded.category, value_encrypted = excluded.value_encrypted,
    masked_value = excluded.masked_value, rotates_every_days = excluded.rotates_every_days,
    updated_at = now()
  returning id into v_id;
  return v_id;
end $$;

revoke execute on function public.upsert_workspace_secret(text, text, text, text, text, integer) from public, anon;
revoke execute on function public.vault_encrypt(text) from public, anon, authenticated;

-- ─── Onboarding ──────────────────────────────────────────────────────────────
create or replace function public.complete_onboarding_step(p_workspace_id text, p_step text)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not coalesce(
    public.is_super_admin() or p_workspace_id in (select public.current_user_workspaces()), false
  ) then
    raise exception 'sem acesso a este workspace' using errcode = '42501';
  end if;
  insert into public.onboarding_progress (workspace_id, steps_completed, current_step)
  values (p_workspace_id, array[p_step], 2)
  on conflict (workspace_id) do update set
    steps_completed = case when p_step = any(onboarding_progress.steps_completed)
      then onboarding_progress.steps_completed
      else array_append(onboarding_progress.steps_completed, p_step) end,
    current_step = least(onboarding_progress.current_step + 1, 5),
    updated_at = now();
end $$;

revoke execute on function public.complete_onboarding_step(text, text) from public, anon;
revoke execute on function public.compute_onboarding_status(text) from public, anon, authenticated;

-- ─── Régua de cobrança e follow-up: só o worker (service_role) ───────────────
revoke execute on function
  public.cobranca_pode_disparar(text, text, text, text),
  public.cobranca_registrar_disparo(text, text, text, text, text, text, text, text, text),
  public.cobranca_pausar_regua(text, text, integer, text, text, text),
  public.followup_candidates(text[], integer)
from public, anon, authenticated;

grant execute on function
  public.cobranca_pode_disparar(text, text, text, text),
  public.cobranca_registrar_disparo(text, text, text, text, text, text, text, text, text),
  public.cobranca_pausar_regua(text, text, integer, text, text, text),
  public.followup_candidates(text[], integer)
to service_role;

-- Sem policy de propósito: service_role ignora RLS e ninguém mais usa.
alter table public.cobranca_regua_pausas enable row level security;
alter table public.asaas_cobranca_disparos enable row level security;

-- ─── Um canal, um agente ─────────────────────────────────────────────────────
-- SECURITY DEFINER: a checagem precisa enxergar os agentes de todos os workspaces, não só
-- os que a RLS mostra a quem grava. O agente em conflito só é citado a quem tem acesso a ele.
create or replace function public.agents_channels_no_overlap()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  my_channels text[];
  conflict record;
begin
  select coalesce(array_agg(distinct c), array[]::text[]) into my_channels
  from unnest(coalesce(new.channels, array[]::text[]) || array[new.channel]) as c
  where c is not null and c <> '';

  if array_length(my_channels, 1) is null then
    return new;
  end if;

  select a.id, a.name into conflict
  from agents a
  where a.id <> new.id and (a.channel = any(my_channels) or a.channels && my_channels)
  limit 1;

  if found then
    if coalesce(auth.role(), '') in ('anon', 'authenticated') and not public.can_use_agent(conflict.id) then
      raise exception 'canal já atribuído a outro agente' using errcode = 'unique_violation';
    end if;
    raise exception 'canal já atribuído a outro agente (id=%, nome=%) — conflito em %',
      conflict.id, conflict.name, my_channels using errcode = 'unique_violation';
  end if;

  return new;
end $$;

-- ─── Credenciais das chamadas internas: Supabase Vault ───────────────────────
-- Leva pro Vault o valor que cada função já usa. Em ambiente novo, crie antes:
--   select vault.create_secret('<valor>', 'supabase_service_role_key');
--   select vault.create_secret('<valor>', 'supabase_secret_key');
do $$
declare
  r record;
  v_value text;
begin
  for r in
    select * from (values
      ('invoke_edge_function',    'svc_key',  'supabase_service_role_key'),
      ('notify_push_on_approval', 'fn_token', 'supabase_secret_key')
    ) t(fn, var, secret)
  loop
    continue when exists (select 1 from vault.secrets s where s.name = r.secret);
    select (regexp_match(p.prosrc, r.var || '\s+text\s*:=\s*''([^'']+)'''))[1] into v_value
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = r.fn;
    if v_value is null then
      raise warning 'crie o segredo % no Vault: % depende dele', r.secret, r.fn;
    else
      perform vault.create_secret(v_value, r.secret, 'Acesso total ao projeto. Usada por public.' || r.fn);
    end if;
  end loop;
end $$;

create or replace function public.invoke_edge_function(fn_name text, body jsonb)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  svc_key text := (select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'supabase_service_role_key');
begin
  if svc_key is null then
    raise exception 'segredo supabase_service_role_key ausente no Vault';
  end if;
  return net.http_post(
    url := 'https://tidthojvieogbvdtlwvj.supabase.co/functions/v1/' || fn_name,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || svc_key),
    body := body
  );
end $$;

create or replace function public.notify_push_on_approval()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  fn_token text;
begin
  if new.status is distinct from 'pending' then
    return new;
  end if;
  -- Falha no push nunca impede a aprovação de ser criada.
  begin
    select s.decrypted_secret into strict fn_token
    from vault.decrypted_secrets s where s.name = 'supabase_secret_key';
    perform net.http_post(
      url := 'https://tidthojvieogbvdtlwvj.supabase.co/functions/v1/push-notify',
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || fn_token),
      body := jsonb_build_object('approvalId', new.id::text)
    );
  exception when others then
    raise warning 'notify_push_on_approval: falha ao disparar push (%).', sqlerrm;
  end;
  return new;
end $$;

-- create or replace mantém as permissões antigas; aqui elas ficam explícitas.
revoke execute on function public.invoke_edge_function(text, jsonb), public.notify_push_on_approval()
from public, anon, authenticated;
