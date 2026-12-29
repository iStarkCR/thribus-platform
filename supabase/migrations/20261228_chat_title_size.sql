-- Tamanho do título da conversa. null = normal.

alter table public.chat_sessions
  add column if not exists title_size text check (title_size in ('lg', 'xl'));

notify pgrst, 'reload schema';
