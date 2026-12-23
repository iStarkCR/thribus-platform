-- ============================================================================
-- GPT (plano ChatGPT) como segundo motor do chat, ao lado do Claude
-- ============================================================================
-- Cada conversa guarda uma sessão por motor. Reusar claude_session_id quebraria o
-- --resume do claude (e o WhatsApp, que divide essa sessão com o painel).
-- O modelo escolhido continua em chat_sessions.model_override (gpt-* → Codex).
--
-- Limites do plano: mesma tabela do Claude, linha 'openai' (o Claude segue em
-- 'global'). RLS, trigger e realtime de cortex_brain_limits já cobrem a linha nova.
-- ============================================================================

alter table public.chat_sessions
  add column if not exists codex_thread_id text;

comment on column public.chat_sessions.codex_thread_id is
  'thread do Codex (motor GPT) desta conversa; null = o GPT ainda não respondeu aqui';

insert into public.cortex_brain_limits (id) values ('openai')
  on conflict (id) do nothing;
