-- ============================================================================
-- Demandas agendadas + callback pro chat + cronometragem de execução
-- ============================================================================
-- 1. team_demands.scheduled_at — INÍCIO explícito da execução. A ponte só pega
--    a demanda quando scheduled_at <= now(). Antes o due_date fazia papel de
--    agendamento E de prazo ao mesmo tempo, e demanda sem data rodava na hora.
--    Agora: scheduled_at = quando começa; due_date = prazo de entrega (só exibe).
--    Compat: demanda sem scheduled_at ainda respeita due_date (clientes antigos).
-- 2. Execução configurável por demanda: modelo, esforço, tempo máximo e pasta.
-- 3. callback_session_id — conversa do chat que recebe o resultado quando a
--    demanda termina (pedido longo mandado do chat pro quadro volta pro chat).
-- 4. Cronometragem: started_at/finished_at/duration_ms na mensagem do chat e
--    finished_at em run_events (duração de cada passo).
-- Tudo aditivo e com default nulo — não quebra a ponte nem o app atuais.
-- ============================================================================

alter table public.team_demands
  add column if not exists scheduled_at        timestamptz,
  add column if not exists model               text,
  add column if not exists effort              text,
  add column if not exists max_minutes         int check (max_minutes is null or max_minutes between 1 and 720),
  add column if not exists working_dir         text,
  add column if not exists callback_session_id uuid references public.chat_sessions(id) on delete set null,
  add column if not exists origin_message_id   uuid references public.collaborator_messages(id) on delete set null;

comment on column public.team_demands.scheduled_at        is 'início da execução: a ponte só pega quando scheduled_at <= now(). null = legado (usa due_date ou roda já)';
comment on column public.team_demands.due_date            is 'prazo de entrega (informativo). Agendamento é scheduled_at';
comment on column public.team_demands.model               is 'modelo da execução (opus|sonnet|haiku|fable). null = Cortex Brain global';
comment on column public.team_demands.effort              is 'esforço (low..max). null = Cortex Brain global';
comment on column public.team_demands.max_minutes         is 'teto de execução em minutos. null = padrão da ponte';
comment on column public.team_demands.working_dir         is 'pasta de trabalho (precisa estar em cortex_work_folders)';
comment on column public.team_demands.callback_session_id is 'conversa do chat que recebe o resultado ao terminar';
comment on column public.team_demands.origin_message_id   is 'mensagem do chat que originou a demanda';

-- Backfill: até aqui o due_date de demanda na fila ERA o agendamento. Preserva.
update public.team_demands
   set scheduled_at = due_date
 where scheduled_at is null and status = 'todo' and due_date is not null;

create index if not exists idx_team_demands_scheduled
  on public.team_demands(status, scheduled_at) where status = 'todo';
create index if not exists idx_team_demands_callback
  on public.team_demands(callback_session_id) where callback_session_id is not null;

-- Chat: quanto tempo ficou na fila e quanto levou pra processar.
alter table public.collaborator_messages
  add column if not exists started_at  timestamptz,
  add column if not exists finished_at timestamptz,
  add column if not exists duration_ms int,
  add column if not exists meta        jsonb;

comment on column public.collaborator_messages.started_at is 'ponte pegou a msg (fim da fila, início da execução)';
comment on column public.collaborator_messages.meta       is 'metadados: {type:"demand_callback"|"sent_to_demands", demand_id, consumed, recovered}';

create index if not exists idx_collab_msgs_callbacks
  on public.collaborator_messages(session_id, created_at)
  where meta is not null;

-- Passos: fim de cada tool call (duração = finished_at - created_at).
alter table public.run_events
  add column if not exists finished_at timestamptz;

-- Callback persistido: nulo = retorno pro chat ainda não entregue. O boot da ponte
-- reenvia os pendentes (a ponte pode cair entre o fim da demanda e o insert).
alter table public.team_demands
  add column if not exists callback_sent_at timestamptz;
comment on column public.team_demands.callback_sent_at is 'quando o resultado foi entregue no chat (callback_session_id). null = pendente';

-- Resposta no thread: início real da execução + quantas vezes foi interrompida
-- por reinício da ponte (teto evita loop de uma resposta que reinicia a ponte).
alter table public.demand_messages
  add column if not exists started_at timestamptz,
  add column if not exists interrupts smallint not null default 0;
