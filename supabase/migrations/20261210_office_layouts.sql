-- ============================================================================
-- Escritório 3D — layout por empresa (modo decoração)
-- ============================================================================
-- A planta do escritório é procedural (src/components/office/engine/layout.ts).
-- O modo decoração grava só OVERRIDES sobre ela, num jsonb por (workspace, empresa):
--   { v: 1, moved: {furnitureId: {type, roomId, dx, dz, rot}},
--     removed: [{id, type}], added: [{id: 'user:...', type, roomId, dx, dz, rot, variant?, color?}],
--     rooms: {roomId: {paint?: hex|null, floor?: FloorKind}} }
-- Posições são relativas ao retângulo da sala; entradas obsoletas (id/tipo que não
-- existe mais) são ignoradas pelo front (engine/decor.ts → applyDecor/sanitizeDecor).
--
-- company_key = agents.client aparado, como o OfficeView agrupa ('Sem empresa'
-- quando vazio). É a chave crua, não o rótulo exibido: renomear o client deixa o
-- layout antigo órfão (volta ao padrão).
--
-- "Restaurar padrão" grava data vazio (upsert), não DELETE: o realtime filtrado por
-- workspace não entrega DELETE, e assim as outras abas também voltam ao padrão.
--
-- PK substituta (id): o realtime manda o DELETE (sem RLS, só com a PK) para todos os
-- assinantes; com a PK natural vazariam workspace_id e o nome do cliente de outros
-- tenants. O upsert do front usa a unique (workspace_id, company_key).
--
-- data limitado a 256 KiB: o front grava só overrides (poucos KB); o teto barra abuso
-- de quem tem acesso de escrita, já que o jsonb volta inteiro para todo o workspace.
--
-- RLS: mesmo isolamento de agents — membro do workspace (user_workspaces) lê e
-- grava; super-admin vê tudo. Service role ignora RLS. Sem a tabela (ou sem
-- permissão) o front cai para localStorage.
--
-- Aplicar também no schema `staging` (previews), ver docs/STAGING-SETUP.md.
-- ============================================================================

create table if not exists public.office_layouts (
  id           uuid primary key default gen_random_uuid(),
  workspace_id text not null references public.workspaces(id) on delete cascade,
  company_key  text not null check (length(btrim(company_key)) > 0),
  data         jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
  updated_by   uuid references auth.users(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint office_layouts_workspace_company_key unique (workspace_id, company_key),
  constraint office_layouts_data_size check (pg_column_size(data) < 262144)
);

-- ─── RLS ─────────────────────────────────────────────────────────────────────
alter table public.office_layouts enable row level security;

drop policy if exists "office_layouts_workspace" on public.office_layouts;
create policy "office_layouts_workspace" on public.office_layouts
  for all
  using (
    workspace_id in (select uw.workspace_id from public.user_workspaces uw where uw.user_id = auth.uid())
    or public.is_super_admin()
  )
  with check (
    workspace_id in (select uw.workspace_id from public.user_workspaces uw where uw.user_id = auth.uid())
    or public.is_super_admin()
  );

-- ─── updated_at automático ───────────────────────────────────────────────────
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

drop trigger if exists trg_office_layouts_touch on public.office_layouts;
create trigger trg_office_layouts_touch before update on public.office_layouts
  for each row execute function public.touch_updated_at();

-- ─── Realtime: quem está com o escritório aberto vê o layout salvo por outra pessoa ─
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename = 'office_layouts'
  ) then
    alter publication supabase_realtime add table public.office_layouts;
  end if;
end $$;
