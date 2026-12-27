-- ============================================================================
-- Catálogo de skills — origem, setor, acesso, uso, revisão e histórico
-- ============================================================================
-- `cortex_skills` deixa de ser só espelho: o painel edita a skill e a ponte
-- (scripts/skills-sync.mjs) grava no arquivo do Mac, com backup.
--
--   origin       'bukowiski' = feita pela Thribus · 'claude' = nativa, plugin ou terceiro
--                'chatgpt' = vem no GPT ou em plugin dele
--   source       de onde o arquivo vem; só personal/command/panel são editáveis
--   engines      motores em que roda: claude, gpt ou os dois
--   gpt_needs    o que o texto pede e o GPT da ponte não tem (rede, credencial…)
--   access_*     colaboradores/setores que podem usar (restrito vale na execução)
--   sync_state   synced | pending (editada no painel) | conflict (mudou nos dois
--                lados) | force (vale a do painel) | reload (vale a do Mac) | error
--   file_hash    hash do arquivo na última sincronização; null = nunca sincronizou
--
-- Aplicar ANTES de subir a ponte e a tela novas. A ponte antiga segue funcionando.
-- ============================================================================

alter table public.cortex_skills
  add column if not exists origin text not null default 'bukowiski' check (origin in ('bukowiski', 'claude', 'chatgpt')),
  add column if not exists source text not null default 'personal'
    check (source in ('personal', 'command', 'panel', 'plugin', 'synced', 'bundled', 'gpt', 'gpt-app')),
  add column if not exists engines text[] not null default '{claude}' check (engines <@ '{claude,gpt}' and cardinality(engines) > 0),
  add column if not exists gpt_needs text[] not null default '{}',
  add column if not exists plugin_name text,
  add column if not exists sector_id text references public.sectors(id) on delete set null,
  add column if not exists access_restricted boolean not null default false,
  add column if not exists access_agent_ids text[] not null default '{}',
  add column if not exists access_sector_ids text[] not null default '{}',
  add column if not exists usage_count integer not null default 0,
  add column if not exists last_used_at timestamptz,
  add column if not exists reviewed_at timestamptz,
  add column if not exists has_secret boolean not null default false,
  add column if not exists missing_since timestamptz,
  add column if not exists file_hash text,
  add column if not exists sync_state text not null default 'synced'
    check (sync_state in ('synced', 'pending', 'conflict', 'force', 'reload', 'error')),
  add column if not exists sync_error text;

create table if not exists public.cortex_skill_versions (
  id          uuid primary key default gen_random_uuid(),
  skill_id    uuid not null references public.cortex_skills(id) on delete cascade,
  description text,
  body        text not null,
  changed_by  text not null check (changed_by in ('painel', 'mac')),  -- quem trocou esta versão pela seguinte
  created_at  timestamptz not null default now()
);
create index if not exists cortex_skill_versions_skill_idx on public.cortex_skill_versions (skill_id, created_at desc);

-- O conteúdo daqui vira instrução executada no Mac. A policy antiga deixava qualquer
-- usuário logado criar skill com o próprio user_id; passa a ser só super-admin.
drop policy if exists "cortex_skills_admin" on public.cortex_skills;
create policy "cortex_skills_admin" on public.cortex_skills
  for all using (public.is_super_admin()) with check (public.is_super_admin());

alter table public.cortex_skill_versions enable row level security;
drop policy if exists "cortex_skill_versions_admin" on public.cortex_skill_versions;
create policy "cortex_skill_versions_admin" on public.cortex_skill_versions
  for all using (public.is_super_admin()) with check (public.is_super_admin());

-- Mudou o texto: guarda a versão anterior e a revisão deixa de valer. A primeira
-- sincronização (file_hash null) não entra: o espelho antigo tinha chave em texto puro.
create or replace function public.cortex_skills_track_content()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.body is distinct from old.body or new.description is distinct from old.description then
    new.reviewed_at := null;
    -- pending/force → synced é a ponte confirmando a própria edição, não uma versão nova.
    if old.file_hash is not null and not (old.sync_state in ('pending', 'force') and new.sync_state = 'synced') then
      insert into cortex_skill_versions (skill_id, description, body, changed_by)
      values (old.id, old.description, old.body, case when new.sync_state = 'pending' then 'painel' else 'mac' end);
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_cortex_skills_content on public.cortex_skills;
create trigger trg_cortex_skills_content before update on public.cortex_skills
  for each row execute function public.cortex_skills_track_content();
