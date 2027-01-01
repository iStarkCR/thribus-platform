-- Perfil do colaborador: foto (avatar), nome de exibição e cor do tema.
-- Aplicar com psql (~/.thribus/db.env, porta 5432).

alter table agents add column if not exists avatar_url text;
alter table agents add column if not exists display_name text;
alter table agents add column if not exists color text;

-- Bucket PÚBLICO: a foto abre por URL fixa, sem policy de leitura (que só serviria pra listar).
-- Sem policy de escrita de propósito: o cadastro é aberto, então "logado" não quer dizer "da equipe".
-- Quem sobe foto é o service_role.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('agent-avatars', 'agent-avatars', true, 1048576, array['image/webp', 'image/png', 'image/jpeg'])
on conflict (id) do update
  set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
