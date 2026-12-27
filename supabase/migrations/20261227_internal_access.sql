-- ============================================================================
-- O time interno só recebe ordem de conta interna
-- ============================================================================
-- Conta interna = super admin ou membro do ambiente do Bukowiski (is_internal_member).
-- A ponte já filtra por dono (scripts/internal-access.mjs); aqui o banco garante o mesmo:
--   • agente com o nome do time interno só nasce no ambiente interno, e agente sem ambiente
--     deixa de ser público;
--   • mensagem e retorno de demanda só entram em conversa da própria conta;
--   • lista de arquivos do Mac e fila do Time Interno só para conta interna;
--   • funções do agendador rodam só pelo agendador.
-- ============================================================================

drop policy if exists agents_workspace_isolated on public.agents;
create policy agents_workspace_isolated on public.agents for all to authenticated
  using (workspace_id in (select public.current_user_workspaces()) or public.is_super_admin())
  with check (
    (workspace_id in (select public.current_user_workspaces()) or public.is_super_admin())
    and (client is distinct from 'Thribus Tech (Interno)' or public.is_internal_member())
  );

drop policy if exists collab_msg_own on public.collaborator_messages;
create policy collab_msg_own on public.collaborator_messages for all to authenticated
  using (user_id = auth.uid() or public.is_super_admin())
  with check (
    public.is_super_admin()
    or (
      user_id = auth.uid() and public.can_use_agent(agent_id)
      and (session_id is null or exists (
        select 1 from public.chat_sessions s where s.id = session_id and s.user_id = auth.uid()
      ))
    )
  );

drop policy if exists team_demands_own on public.team_demands;
create policy team_demands_own on public.team_demands for all to authenticated
  using (user_id = auth.uid() or public.is_super_admin())
  with check (
    public.is_super_admin()
    or (
      user_id = auth.uid() and public.can_use_agent(agent_id)
      and (callback_session_id is null or exists (
        select 1 from public.chat_sessions s where s.id = callback_session_id and s.user_id = auth.uid()
      ))
    )
  );

drop policy if exists work_file_requests_insert on public.work_file_requests;
create policy work_file_requests_insert on public.work_file_requests for insert to authenticated
  with check (user_id = auth.uid() and status = 'pending' and public.is_internal_member());

do $$
declare t text;
begin
  foreach t in array array[
    'internal_agents', 'internal_authorizations', 'internal_chat_messages', 'internal_commands', 'internal_cost_events',
    'internal_project_tasks', 'internal_projects', 'internal_settings', 'internal_social_snapshots'
  ] loop
    execute format('drop policy if exists %I on public.%I', t || '_rw', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using (public.is_internal_member()) with check (public.is_internal_member())',
      t || '_rw', t);
  end loop;
end $$;

revoke execute on function
  public.invoke_edge_function(text, jsonb), public.cron_daily_insights(),
  public.cron_reports_generate(), public.cron_status_health_checks()
  from public, anon, authenticated;
