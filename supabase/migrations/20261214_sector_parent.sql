-- ============================================================================
-- Organograma — sub-setores (sectors.parent_sector_id)
-- ============================================================================
-- Um setor pode ficar dentro de outro, um nível só (ex.: "QA · Testes" dentro de
-- "Desenvolvimento", "Produto" dentro de "Comercial"). O Escritório 3D cola a sala
-- do sub-setor na do pai, com divisória de vidro (docs/ESCRITORIO-3D.md).
--
-- Pai e filho sempre no mesmo workspace: FK composta (workspace_id, parent_sector_id)
-- → (workspace_id, id). Apagar o pai solta o filho (vira setor comum), sem apagar.
-- RLS: a policy de sectors (workspace do usuário) já cobre a coluna nova.
-- Idempotente. Sem a coluna o front funciona (parentId fica ausente).
-- ============================================================================

alter table public.sectors
  add column if not exists parent_sector_id text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'sectors_workspace_id_id_key') then
    alter table public.sectors add constraint sectors_workspace_id_id_key unique (workspace_id, id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'sectors_parent_fkey') then
    alter table public.sectors
      add constraint sectors_parent_fkey
      foreign key (workspace_id, parent_sector_id)
      references public.sectors (workspace_id, id)
      on delete set null (parent_sector_id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'sectors_parent_not_self') then
    alter table public.sectors
      add constraint sectors_parent_not_self check (parent_sector_id is null or parent_sector_id <> id);
  end if;
end $$;

create index if not exists sectors_parent_idx
  on public.sectors (parent_sector_id)
  where parent_sector_id is not null;
