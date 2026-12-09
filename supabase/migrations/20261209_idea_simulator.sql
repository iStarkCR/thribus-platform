-- ============================================================================
-- Simulador de Ideias — testa uma ideia de produto/negócio com personas sintéticas
-- ============================================================================
-- Ferramenta INTERNA do painel (Lab & Intel). O Charles descreve uma ideia; a
-- Edge Function `idea-simulator-run` gera um lote de ~28 personas sintéticas via
-- gpt-4o-mini (nome, bio, postura, reação curta) e uma síntese (veredito,
-- objeções, elogios, ângulos novos). Depois dá pra conversar 1:1 com cada persona
-- (`idea_simulation_messages`) via `idea-simulator-chat`.
--
-- ⚠️ São vozes de UMA IA simulando pontos de vista — serve pra achar ângulos, não
-- pra decidir. Nada aqui é opinião de gente real.
--
-- RLS: mesmo padrão de ferramenta interna (cortex_memory / collaborator_messages):
-- só super-admin lê/escreve pelo painel; as Edge Functions usam service role e
-- ignoram RLS pra persistir. workspace_id é nullable (ferramenta não é por cliente).
-- ============================================================================

create table if not exists public.idea_simulations (
  id           uuid primary key default gen_random_uuid(),
  workspace_id text references public.workspaces(id) on delete cascade,  -- nullable: ferramenta interna
  idea_text    text not null,
  status       text not null default 'pending'
               check (status in ('pending','running','done','error')),
  summary      jsonb,                                  -- { verdict, top_objections[], top_praises[], new_angles[] }
  error        text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists idx_idea_simulations_recent
  on public.idea_simulations(created_at desc);

create table if not exists public.idea_simulation_personas (
  id            uuid primary key default gen_random_uuid(),
  simulation_id uuid not null references public.idea_simulations(id) on delete cascade,
  name          text not null,
  bio           text,                                  -- arquétipo/perfil curto
  stance        text not null default 'neutral'
                check (stance in ('loves','hates','skeptical','curious','neutral')),
  reaction_text text,                                  -- citação curta ("eu pagaria", "já existe")
  created_at    timestamptz not null default now()
);

create index if not exists idx_idea_personas_sim
  on public.idea_simulation_personas(simulation_id, created_at);

create table if not exists public.idea_simulation_messages (
  id         uuid primary key default gen_random_uuid(),
  persona_id uuid not null references public.idea_simulation_personas(id) on delete cascade,
  role       text not null check (role in ('user','assistant')),
  content    text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_idea_messages_persona
  on public.idea_simulation_messages(persona_id, created_at);

-- ─── RLS ─────────────────────────────────────────────────────────────────────
alter table public.idea_simulations          enable row level security;
alter table public.idea_simulation_personas  enable row level security;
alter table public.idea_simulation_messages  enable row level security;

drop policy if exists "idea_sim_admin" on public.idea_simulations;
create policy "idea_sim_admin" on public.idea_simulations
  for all
  using (public.is_super_admin())
  with check (public.is_super_admin());

drop policy if exists "idea_personas_admin" on public.idea_simulation_personas;
create policy "idea_personas_admin" on public.idea_simulation_personas
  for all
  using (public.is_super_admin())
  with check (public.is_super_admin());

drop policy if exists "idea_messages_admin" on public.idea_simulation_messages;
create policy "idea_messages_admin" on public.idea_simulation_messages
  for all
  using (public.is_super_admin())
  with check (public.is_super_admin());

-- updated_at automático (reusa o trigger genérico já definido no repo)
drop trigger if exists trg_idea_simulations_touch on public.idea_simulations;
create trigger trg_idea_simulations_touch before update on public.idea_simulations
  for each row execute function public.touch_updated_at();
