-- ============================================================================
-- Simulador de Ideias v2 — 200 personas, material (.md/.txt/.pdf), ficha,
-- métricas, debate, pergunta ao grupo e versões (A/B)
-- ============================================================================
-- Evolui 20261209_idea_simulator.sql. Idempotente: pode ser colada de novo no
-- SQL Editor sem quebrar nada.
--
-- Modelo:
--   • idea_simulations ganha a ficha (brief), o painel (config + slots com
--     semente), o material e a revisão dele, custo/tokens, snapshot de métricas
--     e o encadeamento de versões (parent_id/root_id/version).
--   • idea_simulation_personas ganha o "esqueleto" sorteado pelo código
--     (slot_no, demografia) e as respostas da IA (atitude, intenção, NPS, WTP,
--     objeção/elogio). unique (simulation_id, slot_no) é o que torna a geração
--     em lotes idempotente: reexecutar um lote não duplica ninguém.
--     O índice é TOTAL (não parcial) porque o on_conflict do PostgREST só
--     resolve unique total; personas antigas têm slot_no null e null é sempre
--     distinto, então o legado não colide.
--   • idea_simulation_questions (pergunta ao grupo) e idea_simulation_debates.
--
-- Categorias (objeção/elogio/intenção) são validadas na Edge Function — sem
-- check de lista aqui, pra mudar a lista não exigir drop constraint.
-- ============================================================================

-- ─── idea_simulations ───────────────────────────────────────────────────────
alter table public.idea_simulations
  add column if not exists title            text,
  add column if not exists brief            jsonb,          -- ficha da ideia (IdeaBrief)
  add column if not exists panel            jsonb,          -- { config, slots[] } com semente
  add column if not exists materials        jsonb,          -- [{name,mime,size,path,chars,pages,audience,status}]
  add column if not exists material_brief   text,           -- resumo do material voltado ao cliente (personas reagem a isto)
  add column if not exists material_review  jsonb,          -- { strengths[], gaps[], suggested_edits[] }
  add column if not exists persona_target   int,
  add column if not exists model            text,
  add column if not exists tokens_in        int           not null default 0,
  add column if not exists tokens_out       int           not null default 0,
  add column if not exists cost_usd         numeric(10,4) not null default 0,
  add column if not exists metrics          jsonb,          -- snapshot (MetricsDigest) gravado no finalize
  add column if not exists parent_id        uuid references public.idea_simulations(id) on delete set null,
  add column if not exists root_id          uuid,
  add column if not exists version          int           not null default 1,
  add column if not exists created_by       uuid;

-- status ganha draft / synthesizing / canceled (pending fica por compatibilidade).
alter table public.idea_simulations drop constraint if exists idea_simulations_status_check;
alter table public.idea_simulations add constraint idea_simulations_status_check
  check (status in ('draft','pending','running','synthesizing','done','error','canceled'));

alter table public.idea_simulations drop constraint if exists idea_simulations_parent_not_self;
alter table public.idea_simulations add constraint idea_simulations_parent_not_self
  check (parent_id is null or parent_id <> id);

create index if not exists idx_idea_simulations_root
  on public.idea_simulations(root_id, version);

-- ─── idea_simulation_personas ───────────────────────────────────────────────
alter table public.idea_simulation_personas
  add column if not exists slot_no             int,
  add column if not exists kind                text,           -- b2c | b2b
  add column if not exists segment             text,           -- chave do segmento do painel
  add column if not exists age                 smallint,
  add column if not exists uf                  text,
  add column if not exists city                text,
  add column if not exists band                text,           -- classe A–E (b2c) ou porte (b2b)
  add column if not exists occupation          text,
  add column if not exists predisposition      text,           -- entusiasta | aberto | neutro | cetico | resistente
  add column if not exists attitude            smallint,       -- -2..2 (stance é derivado disto)
  add column if not exists intent              text,           -- certeza_sim | provavel_sim | talvez | provavel_nao | certeza_nao
  add column if not exists nps                 smallint,       -- 0..10
  add column if not exists wtp_brl             numeric(12,2),  -- quanto pagaria (mesma unidade da ficha)
  add column if not exists too_expensive_brl   numeric(12,2),  -- a partir de quanto acha caro demais
  add column if not exists objection_category  text,
  add column if not exists objection_severity  text,           -- nenhuma | contornavel | bloqueante
  add column if not exists praise_category     text,
  add column if not exists profile             jsonb;          -- { bio, reaction_long, main_pain, objection, praise, change_mind, tech_level, archetype }

alter table public.idea_simulation_personas drop constraint if exists idea_personas_attitude_range;
alter table public.idea_simulation_personas add constraint idea_personas_attitude_range
  check (attitude is null or attitude between -2 and 2);

alter table public.idea_simulation_personas drop constraint if exists idea_personas_nps_range;
alter table public.idea_simulation_personas add constraint idea_personas_nps_range
  check (nps is null or nps between 0 and 10);

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'idea_personas_sim_slot_uniq') then
    alter table public.idea_simulation_personas
      add constraint idea_personas_sim_slot_uniq unique (simulation_id, slot_no);
  end if;
end $$;

-- ─── Pergunta ao grupo ──────────────────────────────────────────────────────
create table if not exists public.idea_simulation_questions (
  id             uuid primary key default gen_random_uuid(),
  simulation_id  uuid not null references public.idea_simulations(id) on delete cascade,
  question       text not null,
  filter         jsonb,                                  -- filtro da aba Personas usado pra escolher o grupo
  persona_ids    uuid[] not null default '{}',
  answers        jsonb,                                  -- [{persona_id, answer, answer_stance}]
  summary        jsonb,                                  -- { text, sim_pct, nao_pct, depende_pct, key_points[] }
  tokens_in      int not null default 0,
  tokens_out     int not null default 0,
  created_at     timestamptz not null default now()
);

create index if not exists idx_idea_questions_sim
  on public.idea_simulation_questions(simulation_id, created_at);

-- ─── Debate ─────────────────────────────────────────────────────────────────
create table if not exists public.idea_simulation_debates (
  id             uuid primary key default gen_random_uuid(),
  simulation_id  uuid not null references public.idea_simulations(id) on delete cascade,
  topic          text,
  participants   jsonb not null,                         -- [{persona_id, side: pro|contra}]
  rounds         jsonb not null default '[]'::jsonb,     -- [{round, turns:[{persona_id, text}]}]
  outcome        jsonb,                                  -- { changes[], decisive_argument, strongest_pro, strongest_contra, summary }
  status         text not null default 'running'
                 check (status in ('running','done','error')),
  tokens_in      int not null default 0,
  tokens_out     int not null default 0,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index if not exists idx_idea_debates_sim
  on public.idea_simulation_debates(simulation_id, created_at);

drop trigger if exists trg_idea_debates_touch on public.idea_simulation_debates;
create trigger trg_idea_debates_touch before update on public.idea_simulation_debates
  for each row execute function public.touch_updated_at();

-- ─── RLS (ferramenta interna: só super-admin; Edge Functions usam service role) ─
alter table public.idea_simulation_questions enable row level security;
alter table public.idea_simulation_debates   enable row level security;

drop policy if exists "idea_questions_admin" on public.idea_simulation_questions;
create policy "idea_questions_admin" on public.idea_simulation_questions
  for all
  using (public.is_super_admin())
  with check (public.is_super_admin());

drop policy if exists "idea_debates_admin" on public.idea_simulation_debates;
create policy "idea_debates_admin" on public.idea_simulation_debates
  for all
  using (public.is_super_admin())
  with check (public.is_super_admin());

-- ─── Custo/tokens: incremento atômico (lotes rodam em paralelo) ─────────────
create or replace function public.idea_sim_add_usage(p_sim uuid, p_in int, p_out int, p_cost numeric)
returns void
language sql
as $$
  update public.idea_simulations
     set tokens_in  = tokens_in  + coalesce(p_in, 0),
         tokens_out = tokens_out + coalesce(p_out, 0),
         cost_usd   = cost_usd   + coalesce(p_cost, 0)
   where id = p_sim;
$$;

-- Funções no schema public são executáveis por PUBLIC por padrão: só a Edge
-- Function (service role) pode somar custo.
revoke execute on function public.idea_sim_add_usage(uuid, int, int, numeric) from public, anon, authenticated;
grant  execute on function public.idea_sim_add_usage(uuid, int, int, numeric) to service_role;
