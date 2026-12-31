-- ============================================================================
-- Voltar a conversa até uma mensagem
-- ============================================================================
-- Aplicada à mão, ANTES do painel novo: "Editar & reenviar" passa a depender desta função.
-- Apagar só as mensagens não bastava: a ponte retomava a mesma sessão do motor e o colaborador
-- seguia lembrando do que tinha saído da tela. Aqui sai tudo junto, inclusive a sessão dos
-- convidados, que o painel não tem permissão pra mexer. Sem sessão, a ponte recomeça do que ficou.
-- ============================================================================
create or replace function public.rewind_chat_session(p_session_id uuid, p_from timestamptz)
returns integer
language plpgsql security definer set search_path = public
as $$
declare v_gone integer;
begin
  perform 1 from public.chat_sessions where id = p_session_id and user_id = auth.uid() for update;
  if not found then
    raise exception 'conversa não encontrada' using errcode = '42501';
  end if;
  -- A execução em curso regrava a sessão do motor quando termina.
  if exists (select 1 from public.collaborator_messages where session_id = p_session_id and status = 'processing') then
    raise exception 'espere a resposta terminar, ou pare, antes de voltar';
  end if;

  delete from public.collaborator_messages where session_id = p_session_id and created_at >= p_from;
  get diagnostics v_gone = row_count;

  -- O resumo da compactação só serve se foi feito antes do ponto: depois dele, conta o que saiu.
  update public.chat_sessions set
    claude_session_id = null, codex_thread_id = null, context_tokens = 0, compact_requested = false,
    context_seed = case when compacted_at >= p_from then null else context_seed end,
    compacted_at = case when compacted_at >= p_from then null else compacted_at end
  where id = p_session_id;
  update public.chat_session_guests set claude_session_id = null, codex_thread_id = null, context_tokens = 0
  where session_id = p_session_id;
  return v_gone;
end $$;

revoke execute on function public.rewind_chat_session(uuid, timestamptz) from public, anon;
grant execute on function public.rewind_chat_session(uuid, timestamptz) to authenticated;
