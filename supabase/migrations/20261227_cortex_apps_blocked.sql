-- 'blocked': o serviço só conecta programas de uma lista aprovada por ele (Figma).
-- Os que exigiam app registrado voltam pra fila de teste: parte deles aceita a
-- plataforma se identificar por uma página pública (public/oauth-client.json).
alter table public.cortex_apps drop constraint if exists cortex_apps_auth_check;
alter table public.cortex_apps add constraint cortex_apps_auth_check
  check (auth in ('oauth', 'open', 'own_app', 'key', 'chatgpt', 'blocked'));
update public.cortex_apps set auth = null where auth = 'own_app';
