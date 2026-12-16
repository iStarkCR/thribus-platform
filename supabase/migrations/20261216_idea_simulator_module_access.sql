-- ============================================================================
-- Simulador de Ideias — acesso por MÓDULO (além do super-admin)
-- ============================================================================
-- Até aqui as tabelas idea_* eram super-admin-only (20261209 / 20261210). Isso
-- impedia liberar a ferramenta pra um usuário comum via workspace_modules: o
-- menu/rota (useAccess) abria, mas toda query direta do browser batia na RLS
-- `is_super_admin()` e voltava vazia/negada.
--
-- Esta migration ADICIONA (não remove) uma policy permissiva nas 5 tabelas
-- idea_*: libera o mesmo ALL (select/insert/update/delete) para quem tiver o
-- módulo '/simulator' habilitado em workspace_modules num workspace do qual é
-- membro (user_workspaces). Policies permissivas combinam por OR, então a
-- policy de super-admin existente continua valendo intacta.
--
-- A ferramenta é interna/global (idea_simulations.workspace_id é nullable, não
-- é escopada por cliente), então quem tem o módulo enxerga o mesmo conjunto que
-- o super-admin — igual ao modelo já desenhado nas migrations originais.
-- ============================================================================

-- helper: o chamador tem o módulo /simulator liberado em algum workspace seu?
create or replace function public.has_idea_simulator_access()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.workspace_modules wm
    join public.user_workspaces uw on uw.workspace_id = wm.workspace_id
    where uw.user_id = auth.uid()
      and wm.module_path = '/simulator'
  );
$$;

grant execute on function public.has_idea_simulator_access() to authenticated;

-- policies permissivas adicionais (OR com as *_admin existentes) ─────────────
drop policy if exists "idea_sim_module" on public.idea_simulations;
create policy "idea_sim_module" on public.idea_simulations
  for all
  using (public.has_idea_simulator_access())
  with check (public.has_idea_simulator_access());

drop policy if exists "idea_personas_module" on public.idea_simulation_personas;
create policy "idea_personas_module" on public.idea_simulation_personas
  for all
  using (public.has_idea_simulator_access())
  with check (public.has_idea_simulator_access());

drop policy if exists "idea_messages_module" on public.idea_simulation_messages;
create policy "idea_messages_module" on public.idea_simulation_messages
  for all
  using (public.has_idea_simulator_access())
  with check (public.has_idea_simulator_access());

drop policy if exists "idea_questions_module" on public.idea_simulation_questions;
create policy "idea_questions_module" on public.idea_simulation_questions
  for all
  using (public.has_idea_simulator_access())
  with check (public.has_idea_simulator_access());

drop policy if exists "idea_debates_module" on public.idea_simulation_debates;
create policy "idea_debates_module" on public.idea_simulation_debates
  for all
  using (public.has_idea_simulator_access())
  with check (public.has_idea_simulator_access());
