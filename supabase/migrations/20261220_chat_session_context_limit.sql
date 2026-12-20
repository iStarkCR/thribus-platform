-- ============================================================================
-- Teto de contexto POR conversa
-- ============================================================================
-- O padrão do time continua em cortex_brain_config.context_limit_tokens (250k).
-- Uma conversa de processo longo pode liberar mais (até 1M) sem mudar o padrão:
-- o slider "Teto de contexto" do chat grava aqui. null = segue o padrão.
-- A ponte compacta a conversa (resume o fio e segue) quando passa desse teto.
-- ============================================================================

alter table public.chat_sessions
  add column if not exists context_limit_override integer
    check (context_limit_override is null or context_limit_override between 100000 and 1000000);

-- Rollback: alter table public.chat_sessions drop column if exists context_limit_override;
