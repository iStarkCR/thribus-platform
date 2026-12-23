-- ============================================================================
-- Resposta no fio da demanda: aceitar o status 'processing'
-- ============================================================================
-- Desde 2026-06-30 a ponte reivindica a resposta com pending → processing, mas o CHECK
-- original só aceitava pending/done/error: o update era recusado e a resposta ficava
-- pendente pra sempre, com a demanda presa em 'doing'.
-- ============================================================================

alter table public.demand_messages
  drop constraint if exists demand_messages_status_check,
  add constraint demand_messages_status_check
    check (status in ('pending','processing','done','error'));
