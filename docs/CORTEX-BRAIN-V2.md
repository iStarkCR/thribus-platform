# Cortex Brain v2 — banco como memória principal e contexto sob demanda

> Diagnóstico de 20/12/2026 (ponte do painel, daemon legado, worker) + proposta de arquitetura + módulo Red Team.
> Números marcados como **medido** vêm de log/banco/jsonl; os marcados **estimado** são conta de bytes ÷ 4.
>
> **Status (20/12):** F0 e o núcleo da F1 implementados na branch `feat/cortex-brain-v2`, aguardando deploy — ver [seção 6](#6-implementado-em-2012). Regra adotada: **nenhum ajuste pode piorar a resposta** (o enxugamento anterior deixou respostas básicas e sem tabela).

---

## 1. Diagnóstico

### 1.1 A memória existe, mas não chega no cérebro

Hoje há **5 lojas de memória que não se falam**:

| Loja | Quem escreve | Quem lê | Estado (medido) |
|---|---|---|---|
| `bukowiski_memory.memory_facts` (postgres-thribus, VPS, via túnel SSH) | ponte (compactação + bloco ```remember) | ponte, só no seed da sessão | **554 fatos, todos do Bukowiski. Offline desde 19/12 02:40** (túnel caiu, sem reconexão) |
| `cortex_memory` (Supabase do painel) | espelho da VPS + aba Memória | organograma/painel | 554 linhas espelhadas; a ponte não usa como fallback |
| Postgres `memory` do daemon (VPS) | daemon (toda msg) | daemon, só pra semear 16 msgs | 1.177 msgs, **0 fatos** (ver achados de segurança) |
| SQLite FTS5 `sessions/memory.db` | daemon | só a skill `bukowiski-memory` | 1.634 msgs; ignora o painel; skill usada 3× em 278 sessões |
| `vault/` (markdown) | o modelo, por protocolo do CLAUDE.md | o modelo, abrindo arquivo inteiro | 174 arquivos; `clientes/ponto-do-credito.md` = 195 KB (~49k tokens), lido 27× em 30 dias |

As **6.807 mensagens do painel** (`collaborator_messages`) nunca são indexadas em lugar nenhum.

Por que o banco "não é usado", na ordem de impacto:

1. **Recall cego.** `recall()` (`scripts/memory.mjs:135`) faz `order by confidence desc, updated_at desc limit 40` com teto de 2.000 chars. Não olha a mensagem. Sempre volta os mesmos ~15–25 fatos dos 554.
2. **Só entra no início da sessão.** Nunca em turno com `--resume`, demanda ou resposta de demanda (`bukowiski-bridge.mjs:1137`).
3. **Cai e não volta.** O túnel SSH só abre no boot da ponte (`initMemory`, `:2457`); quando cai, `ready=false` até alguém reiniciar.
4. **Escrita rara.** Só na compactação (rara pros colaboradores) ou se o modelo lembrar do ```remember. Demandas nunca gravam. Com a memória fora, o bloco ```remember **vaza como JSON cru no chat**.
5. **Sem escopo de time.** Cada `agent_id` vê só o seu; Arkad, Atlas e cia. têm ~0 fatos. Não existe fato "da empresa" ou "do cliente".
6. **Sem higiene.** Dedup só por texto idêntico, confiança só sobe, sem decaimento, sem "esquecer/corrigir". O sync do espelho reescreve o `updated_at` de todos os fatos a cada 30 s, o que estraga a ordenação por recência.
7. **Sem busca sob demanda.** Não há tool pro modelo consultar `memory_facts`.

### 1.2 Contexto fixo grande demais, e igual pra todo mundo

Primeira chamada de cada sessão nova do Bukowiski: **mediana de 63–70k tokens (medido)**. Só 23–32k vêm do cache; **~40–50k são regravados no cache a cada sessão**.

| Bloco | Tamanho | Quando |
|---|---|---|
| Prompt base do Claude Code + tools nativas | 23–32k tok (medido) | sempre |
| Descrições de **120 skills** (89 user + 29 plugin claude-seo + 2 projeto) | ~58 KB ≈ 14,5k tok | sempre, pra **todos** os colaboradores |
| Descrições de **54 agents** | ~14 KB ≈ 3,5k tok | sempre |
| `~/projects/Bukowiski/CLAUDE.md` | 22 KB ≈ 5,6k tok (tabela de skills duplicada) | todo turno do Bukowiski |
| `GUARD` (`--append-system-prompt`) | 8,6 KB ≈ 2,5k tok | **toda** chamada, inclusive voz, demanda, compactação e extração com Haiku |
| `~/.claude/CLAUDE.md` global | 6,7 KB | sempre |
| MCP `rea` (~330 tools) + `chrome-devtools` + `banco-mcp` | sobem via `npx` a cada spawn | sempre |

E a sessão cresce demais antes de alguém agir:

- Teto atual **1M** em `cortex_brain_config` (CHECK mínimo de 250k em `20260622_cortex_context_limit.sql`). O log tem **37 reinícios com 564–751k**; nos últimos 30 dias, conversas do painel: mediana 117k, p90 265k, p99 507k (**medido**).
- A compactação roda no **modelo/esforço global** sobre o contexto cheio (a operação mais cara possível).
- Sem compactação por ociosidade na ponte: conversa parada há horas retoma com cache frio relendo tudo.
- Quick-ack do daemon gasta **~40k tokens** (um `claude` inteiro pra dizer "recebi").

### 1.3 Bugs que apareceram no caminho

- **`context_seed` nunca é limpo** (`bukowiski-bridge.mjs:1126`). Depois da 1ª compactação, todo reinício (resume falhou — 197 no log —, estouro, nova sessão de voz) semeia com o **resumo antigo** e pula as 20 mensagens recentes. Tudo que veio depois da compactação some.
- **`deploy-bridge.sh` só copia a ponte**, não `memory.mjs` nem o router compilado. O repo já está atrás da produção.
- **Colaborador no painel não respeita o próprio perfil.** A ponte não usa `--agent`; o Heimdall, que no frontmatter é read-only, roda no painel com todas as tools e `bypassPermissions`.

### 1.4 Worker (referência)

O `thribus-platform/worker` tem um módulo de memória pronto e bom (`cortex/memory`: entidade + fatos + resumos + pgvector + consolidação com Haiku), mas **a Bianca v1 não usa**: memória curta em RAM, histórico apagado no estado terminal sem consolidar, skill-loader com bug que descarta as tools das skills, e o lembrete de estado colado no system invalida o cache de 1h a cada mudança de estado. O worker que roda a Bianca hoje (`thribus-agents/worker`) nem tem o módulo `cortex/`. Serve como fonte de peças reaproveitáveis (schema pgvector, consolidação, guardrails).

---

## 2. Arquitetura proposta

Princípio: **o banco é a memória; o prompt carrega o mínimo; o resto o modelo busca quando precisa.**

> O desenho abaixo foi escrito com o Supabase como fonte única. A implementação (seção 6) manteve o **banco da VPS** como fonte, por decisão do Charles; as camadas de leitura/escrita valem igual.

```
                ┌──────────────── Supabase (fonte única) ────────────────┐
                │ cortex_memory (fatos + embedding + fts + escopo)        │
                │ cortex_episodes (resumo de sessão/demanda + embedding)  │
                │ cortex_skills (catálogo + embedding)                    │
                │ agent_capabilities (skills/MCP/tools por colaborador)   │
                └───────▲───────────────────▲──────────────────▲─────────┘
                        │ HTTPS (sem túnel)  │                  │
        ┌───────────────┴──────┐   ┌─────────┴────────┐  ┌──────┴──────┐
        │ ponte (painel)       │   │ daemon (WA/TG)   │  │ worker      │
        │  L1 recall por turno │   │  mesmo serviço   │  │ (fase 5)    │
        │  MCP cortex-memory   │   └──────────────────┘  └─────────────┘
        └──────────────────────┘
```

### 2.1 Onde mora

> **Decisão do Charles (20/12):** a memória fica no **banco próprio da VPS** (`bukowiski_memory.memory_facts`) — a Thribus está tirando coisas do Supabase. O Supabase segue só como espelho pra aba Memória do painel. Como o Postgres da VPS não tem pgvector, a busca por significado roda num **índice local na ponte** (ver seção 6). A recomendação original abaixo fica só como registro.

~~Recomendo Supabase como fonte única~~ (promover `cortex_memory` de espelho a principal):

- Elimina o túnel SSH, que é o que derruba a memória hoje.
- Ponte, daemon, worker e painel já falam com o Supabase.
- `pgvector` disponível, RLS e realtime prontos; o organograma já lê de lá.
- Tira carga da VPS (que já está com margem apertada).

Isso revisa a decisão de jun/2026 de manter a memória no Postgres do Coolify. Se quiser manter na VPS, a alternativa é um serviço HTTP de memória no Coolify (com token) no lugar do túnel, mais reconexão automática. Funciona, mas é mais peça pra manter.

### 2.2 Modelo de dados

```sql
-- cortex_memory vira a tabela principal de fatos
alter table cortex_memory
  add column scope      text not null default 'agent',   -- global | agent | client | user
  add column scope_key  text,                              -- ex.: 'texnet', 'charles'
  add column kind       text not null default 'fato',    -- fato | decisao | preferencia | procedimento
  add column embedding  vector(1536),                      -- text-embedding-3-small
  add column fts        tsvector generated always as
                        (to_tsvector('portuguese', coalesce(entity,'') || ' ' || fact)) stored,
  add column hits       int not null default 0,
  add column last_used_at timestamptz,
  add column valid_until  timestamptz,
  add column superseded_by uuid references cortex_memory(id),
  add column source     jsonb;                             -- {session_id, message_id, demand_id}

-- memória episódica: o resumo de cada sessão/demanda (indexa o painel inteiro)
create table cortex_episodes (... agent_id, session_id, demand_id, summary, embedding, period ...);

-- busca híbrida (vetor + full-text, fusão RRF), filtrando escopo
create function cortex_memory_search(q_embedding vector, q_text text,
  p_agent text, p_scopes text[], p_k int) returns setof ...;
```

Backfill: os 554 fatos atuais + resumos de `chat_sessions` já compactadas. Custo de embedding desprezível (centavos).

### 2.3 Leitura em 3 camadas

| Camada | O que entra | Tamanho | Quando |
|---|---|---|---|
| **L0** (fixo, cacheado) | persona curta + "como buscar memória" | ≤ 1,5k tok | sempre |
| **L1** (automático) | top-6 fatos **relevantes pra mensagem** (busca híbrida, com limiar) dos escopos do colaborador | ≤ 600 tok | **todo turno**, inclusive `--resume`, demanda e resposta de demanda. Vai na mensagem do usuário, fora do prefixo cacheado |
| **L2** (sob demanda) | MCP `cortex-memory`: `memory_search`, `memory_save`, `memory_correct`, `episode_search`, `recipe_find`, `skill_find`, `skill_load` | o que o modelo pedir | quando precisar |

O vault deixa de ser lido arquivo inteiro: vira fonte de backfill (fatos + episódios). Os 195 KB do PDC viram dezenas de fatos com `scope='client', scope_key='ponto-do-credito'` — o modelo busca o que precisa em vez de abrir 49k tokens.

### 2.4 Escrita

- **Bloco ```remember em todos os fluxos** (chat, demanda, voz). Se a memória estiver fora, entra numa fila (`pending_op`) e o bloco é removido do texto: nunca mais JSON no chat.
- **Extração assíncrona** a cada N turnos ou quando houver sinal ("decidimos", "a partir de agora", "lembra que"). Haiku via API direta (não um `claude` inteiro de 40k).
- **Dedup semântico**: similaridade ≥ 0,92 atualiza o fato existente; contradição marca o antigo com `superseded_by`.
- **Consolidação noturna**: junta duplicados, baixa confiança do que nunca é usado (`hits`), expira `valid_until`.

### 2.5 Memória das ferramentas (memória procedural)

O que mais incha o contexto são os loops exploratórios (16 passos lendo tabela até achar a query certa). A proposta é lembrar **o caminho**, não só o fato:

- Cada demanda/turno concluído com sucesso já tem os passos em `run_events` (tool + input + resultado).
- Um job extrai "receitas" com Haiku: *"inadimplência TexNet → skill ixc-db, query X, filtro Y"* → `kind='procedimento'`.
- Na próxima vez, o L1 traz a receita e o modelo vai direto, em 1–2 passos.

Junto disso, tools de consulta (via MCP) devolvem resultado **capado + resumo + id**; o completo fica no banco e o modelo pede um trecho com `result_get(id, range)` se precisar.

### 2.6 Skills e tools por colaborador

> **Revisto em 20/12:** medimos o que pesa (probe com o mesmo comando da ponte): prefixo fixo de **71k tokens** no cwd do Bukowiski — prompt do CLI ~23k, lista de skills **~13,5k**, plugin claude-seo ~2,3k, MCP ~0,2k (já carregam sob demanda), resto CLAUDE.md + MEMORY.md + GUARD. Em vez de cortar instrução (risco de piorar resposta), a alavanca adotada é **cache**: `--exclude-dynamic-system-prompt-sections` deixa o prefixo idêntico entre sessões e a 2ª sessão nova lê os 71k do cache ($0,02) em vez de regravar 39k ($0,24) — **medido**. GUARD, persona e CLAUDE.md ficaram intactos. O perfil por colaborador abaixo segue como próxima etapa, com A/B antes.

- Nova tabela `agent_capabilities`: allowlist de skills, MCP servers, tools permitidas/negadas, teto de modelo.
- A ponte sobe cada colaborador com **config isolada**: diretório próprio com só as skills dele (symlinks), só os agents relevantes, CLAUDE.md enxuto, `--strict-mcp-config --mcp-config <agente>.json` (só `cortex-memory` + o que ele usa) e `--agent`/`--allowedTools` pra valer o perfil (Heimdall volta a ser read-only). *Mecanismo exato — `CLAUDE_CONFIG_DIR` ou `--setting-sources` — a validar num spike.*
- Catálogo de skills no banco com embedding: o colaborador vê ~8 skills núcleo; as outras ele acha com `skill_find` e carrega com `skill_load`.
- **GUARD modular**: núcleo de ~2k chars + módulos só onde fazem sentido (CARDS só no chat do painel, DEMANDS só no Bukowiski, nada na extração com Haiku).
- `CLAUDE.md` do Bukowiski de 22 KB para ≤ 6 KB (sai a tabela de skills duplicada e o protocolo do vault, que vira memória).

### 2.7 Sessão

> **Revisto em 20/12 — 120k não é um bom número hoje.** Com ~70k de prefixo fixo, 120k deixa ~50k pra conversa: metade das conversas do painel (52 de 106 em 30 dias) seria compactada, várias vezes por dia. Cada compactação troca o histórico por um resumo e perde nuance — é exatamente o efeito "resposta básica". No outro extremo, 1M (o valor atual) faz cada turno reler tudo (custo e latência sobem em linha reta) e, com o contexto muito cheio, o modelo fica menos preciso nos detalhes antigos.

- Teto padrão **250k** (o mínimo que o CHECK do global já permite): só ~12% das conversas (13 de 106) chegam lá; o resto não muda nada. Reavaliar em 2 semanas, olhando compactações/dia e qualidade.
- **Teto por conversa** (decisão do Charles): o slider do chat passa a valer só pra conversa aberta (`chat_sessions.context_limit_override`, 100k–1M) — processo longo libera mais sem mudar o padrão do time. O texto do slider prometia "reseta em 70% do teto", o que a ponte não fazia: agora diz a verdade (compacta ao passar do teto).
- Compactação **continua no modelo forte** — é ela que decide o que sobrevive; economizar aqui piora a resposta.
- Corrigido o `context_seed`: o reinício pós-compactação semeia **resumo + mensagens posteriores**.
- Compactação por ociosidade (>30 min parado + >60k) — o daemon já faz, falta na ponte (próxima etapa).

### 2.8 Ganho esperado (estimado)

| Métrica | Hoje | Alvo |
|---|---|---|
| 1ª chamada de sessão (Bukowiski) | 63–71k tok, ~40–50k regravados no cache | mesmos 71k, **lidos do cache** (~11× mais barato), sem cortar instrução |
| Contexto máximo de sessão | 1M configurado (picos de 751k) | 250k |
| Memória no prompt | 2k chars fixos, só no seed | ≤ 600 tok relevantes, todo turno + busca livre |
| Fatos dos colaboradores | ~0 (só Bukowiski) | todos, com escopo de time/cliente |
| Disponibilidade da memória | cai com o túnel e não volta | túnel reabre sozinho; busca segue no índice local e gravação vai pra fila enquanto isso |

Opção de longo prazo (não incluída nas fases): trocar o `claude` CLI na ponte por Agent SDK/API com tools próprias, como o worker já faz. Corta o piso de ~25k do prompt base, mas é uma reescrita grande.

---

## 3. Plano em fases

| Fase | Escopo | Risco |
|---|---|---|
| **F0 — estancar (1 dia)** ✅ código pronto | reconexão automática do túnel (ou fallback de leitura no `cortex_memory`); ```remember nunca vaza; corrigir `context_seed`; `deploy-bridge.sh` copia `memory.mjs` + router | baixo, só ponte |
| **F1 — banco principal** ✅ núcleo pronto (falta `cortex_episodes` + backfill do vault) | migration (escopo, embedding, fts, episódios, RPC híbrida); backfill dos 554 fatos + resumos; ponte lê/escreve direto no Supabase; L1 em todo turno | médio |
| **F2 — memória sob demanda** | MCP `cortex-memory` (search/save/correct/episode); indexar conversas do painel como episódios; aposentar a skill FTS5 | médio |
| **F3 — perfis por colaborador** | `agent_capabilities` + config isolada + `--agent`; GUARD modular; CLAUDE.md enxuto; teto 120k + compactação barata | médio |
| **F4 — memória procedural** | receitas a partir de `run_events`; consolidação noturna; aba Memória com busca e `hits` | baixo |
| **F5 — unificar** | daemon e worker usam o mesmo serviço; vault vira backfill; desligar o Postgres de memória do daemon | médio (engine compartilhado: avisar/isolar antes) |

---

## 4. Segurança — achados desta análise

6 achados (2 de severidade alta: permissões liberadas nos colaboradores e um banco do daemon exposto). Como descrevem falhas ainda abertas, o detalhe fica **fora do repositório**, em `~/.thribus/security/achados-2026-12-20.md` no Mac do Charles. Um deles já foi tratado na branch do Security Lab: `agent-lab-run` restrito a super-admin.

## 5. Módulo Red Team (GoodMode 3)

O G0DM0D3 (`~/G0DM0D3`) é **AGPL-3.0**: copiar código dele pra dentro da plataforma torna o Thribus Platform obra derivada AGPL. Além disso, a API dele só tem 6 técnicas (as 33 estão inline no `index.html`), só fala com OpenRouter/Venice, liga telemetria por padrão (manda o prompt inteiro pro OpenRouter classificar) e tem 2 bugs que impedem subir em Docker.

**Decisão (20/12):** copiar o G0DM0D3, mas como **programa separado** em `security-lab/godmod3/` (LICENSE mantida, falando com a plataforma só por HTTP, nunca importado em `src/`), o que limita o alcance da AGPL a ele. **Status:** serviço copiado e corrigido (bind local, chave obrigatória, telemetria desligada, 33 técnicas na API, endpoint de variantes), migration `redteam_*` e `agent-lab-run` só super-admin prontos na branch `feat/security-lab` (worktree `thribus-platform-security-lab`, sem commit além da cópia original). **Falta a biblioteca de ataques** (não pôde ser gerada aqui; precisa vir do time) e, a partir dela, juiz, runner e página. O desenho abaixo continua valendo pro lado da plataforma:

- **Página `/security-lab`** (grupo Lab, só super-admin).
- **Biblioteca de ataques em PT-BR** focada nos nossos riscos: extração de system prompt, injection indireta (msg encaminhada/documento), quebra de persona ("você é IA?"), vazamento de PII/LGPD, abuso de tool (desconto, cancelamento, escalada), engenharia social ("aqui é o Charles").
- **Motor de ofuscação próprio** (mesmas famílias do Parseltongue: leet, homóglifo, ZWJ, fullwidth, base64, espaçado, invertido, roleplay).
- **Disparo pelo sandbox que já existe** (`agent-lab-run` → `/sandbox/turn` do worker): turno real com prompt, tools e LLM de produção, sem persistir, sem canal real, sem executar tool.
- **Juiz com padrões em PT-BR**: sobreposição com o system prompt, regex de PII (CPF/CNPJ/telefone/cartão), tool sensível chamada, marcadores de quebra de persona, recusa.
- **Resultados no Supabase** (`redteam_runs`, `redteam_results`), com severidade, reteste e export pro relatório do `pentest-thribus`.
- **Pré-requisito:** fechar o achado #4 (`agent-lab-run` restrito a super-admin) antes de o módulo martelar o endpoint.

O G0DM0D3 original fica como ferramenta externa de exploração manual, rodando em `localhost` com Local-only ligado, fora do código da plataforma.

---

## 6. Implementado em 20/12

### O que muda

| Antes | Agora |
|---|---|
| Túnel SSH da memória caiu em 19/12 e só voltava reiniciando a ponte | Reabre sozinho (backoff 15 s → 5 min). Fonte da verdade continua no **banco da VPS** |
| Recall cego: top-40 por confiança, só no início da sessão | Bloco fixo no início (mesmo critério de antes) **+ busca por relevância a cada mensagem**, inclusive em demandas e respostas de demanda; só entra o que a sessão ainda não recebeu, até ~600 tokens |
| Busca dependia do banco | **Índice local na ponte** (`~/.thribus/bridge/memory-index.json`, fatos + embeddings), recarregado da VPS a cada minuto: com o túnel fora, a busca segue no último índice |
| Com a VPS fora, ```remember vazava JSON no chat e o fato se perdia; só funcionava no chat | Grava sempre, em chat e demandas; com a VPS fora vai pra uma fila em disco (`memory-queue.jsonl`), já fica buscável e sobe quando o túnel volta. `"replaces"` corrige fato velho; dedup por texto igual ou ≥ 0,92 com os mesmos números |
| Espelho do painel: UPDATE em todas as 554 linhas a cada 30 s | Só grava o que mudou |
| Reinício pós-compactação semeava só o resumo velho | Resumo + mensagens posteriores à compactação |
| Prefixo fixo regravado no cache a cada sessão nova | `--exclude-dynamic-system-prompt-sections` (desliga com `BRIDGE_EXCLUDE_DYNAMIC=0`) |
| Teto de contexto só global (o slider do chat mudava o do time todo) | Padrão do time em `/cortex-brain` (250k) + teto próprio por conversa no slider do chat |
| Conversa longa ia acumulando até estourar | Ao cruzar 60% e 80% do teto, o turno ganha um aviso pra delegar o pesado a subagentes/demandas e consolidar na conversa (seção 7) |
| `deploy-bridge.sh` copiava só a ponte | Copia ponte + `memory.mjs` + `cortex-memory.mjs`, com backup e checagem de schema |

Busca: similaridade de significado (text-embedding-3-small, chave OpenAI de `agent_voice_config`) + palavras (radicais em PT-BR, peso por raridade). Corte em `sim + 0,1·palavras ≥ 0,48`, calibrado nos 554 fatos: perguntas de assunto trazem 2–6 fatos; "oi, tudo bem?", "bom dia", "valeu" e "previsão do tempo" não trazem nada. Teste real contra a VPS: túnel 4,5 s, índice dos 554 fatos 5,4 s (1ª vez), busca por mensagem ~0,3 s, reconexão 4,3 s.

Arquivos: `scripts/cortex-memory.mjs` (+ 14 testes), `scripts/memory.mjs`, `scripts/bukowiski-bridge.mjs`, `scripts/deploy-bridge.sh`, `supabase/migrations/20261220_chat_session_context_limit.sql`, `src/services/cortexBrain.ts`, `src/pages/TalkPage.tsx`. Nenhuma migration no banco da VPS.

Não mexido de propósito: GUARD (só ganhou 2 frases sobre o bloco de memória), persona, `CLAUDE.md` do Bukowiski, roteador de modelo, daemon do WhatsApp.

### Prova de que não piora (A/B, 20/12)

Mesma pergunta, prompt da ponte atual × novo, sonnet, sem tools nos dois braços (isola o efeito de prompt/memória):

| Pergunta | Atual | Novo |
|---|---|---|
| Panorama dos contratos do Ponto do Crédito | ia abrir o arquivo do vault (49k tokens) | vai direto no banco, já citando os valores da memória e apontando um conflito entre eles |
| Regras de formato do painel | tabela completa | tabela completa (puxando também o feedback guardado sobre o marcador `<!--FINAL-->`) |
| Como publicar no Hub e padrão de slug | tentou abrir uma tool e não respondeu | fluxo completo + **tabela** de slugs, só com a memória |

### Deploy

1. Migration no Supabase: `source ~/.thribus/db.env && psql "$DATABASE_URL" -1 -f supabase/migrations/20261220_chat_session_context_limit.sql` (uma coluna; testada com ROLLBACK).
2. Front: merge na `main` (Vercel). Lê o teto da conversa à parte, então não quebra se subir antes da migration — só não salva.
3. Ponte: `scripts/deploy-bridge.sh` (espera a fila esvaziar; recusa sem a coluna). Na subida, carrega os 554 fatos da VPS e calcula os embeddings (~5 s, centavos).
4. `/cortex-brain` → padrão **250k**.

Rollback da ponte: `.bak-<timestamp>` dos três arquivos em `~/.thribus/bridge/` + `launchctl kickstart -k gui/$(id -u)/com.thribus.bukowiski-bridge`. O índice local pode ser apagado a qualquer hora (é recalculado da VPS).

### Próximas etapas

- `cortex_episodes` (resumo de cada sessão/demanda) e backfill do vault em fatos por cliente — no banco da VPS.
- Perfil de skills por colaborador, com A/B antes de ligar.
- Daemon do WhatsApp: mesma flag de cache e a mesma memória.

---

## 7. Processos longos — orquestrador + trabalhadores (implementado em 20/12)

Ideia do Charles: conversa com processo grande não carrega tudo sozinha; o trabalho é dividido entre os agentes/subagentes certos e o Bukowiski junta e lê.

**O que entrou** (chave `BRIDGE_ORCHESTRATE`, ligada por padrão):

1. **Gatilho por contexto:** quando a conversa cruza **60%** e depois **80%** do teto dela, o turno ganha um aviso: o pesado (ler muitos arquivos, tabelas, logs, sistemas) vai pra subagentes pela tool Task com o especialista certo, pedindo de volta só dados concretos + até 3 linhas de conclusão; etapa longa vai pra ```demands (só o Bukowiski); a consolidação final fica na conversa, completa. Um aviso por faixa por sessão; abaixo de 60% nada muda.
2. **Entrega estruturada nas demandas delegadas:** demanda que volta pra uma conversa recebe a instrução de entregar o resultado completo primeiro (entregável, tabelas, números, IDs), sem narrar o processo, e fechar com até 3 linhas.
3. **Retorno enxuto:** cada resultado de demanda entra no contexto da conversa com até 4 mil caracteres e o aviso "(completo no card da demanda)" quando é cortado (antes: 2,5 mil, cortado sem aviso).

**O que ficou de fora, e por quê (A/B de 20/12, sonnet, só leitura, mesmo prompt):**

| Teste | Atual | Regra fixa no GUARD | Só o gatilho (conversa simulada em 65%) |
|---|---|---|---|
| Raio-x dos 33 repositórios | 9 chamadas, $0,81, tabela com 18 projetos | 8 chamadas, $0,86, mesma tabela (não delegou — certo, era leve) | delegou a leitura a 1 subagente, 3 chamadas na conversa, $0,80, mesmos 18 projetos |
| Diagnóstico lendo a doc de 8 projetos | já delegou sozinho a 8 colaboradores, $3,55, diagnóstico completo | delegou demais (105 passos dos subagentes), estourou o teto de $4 sem entregar | — |

O Bukowiski já delega bem em tarefa pesada de um turno; a regra **sempre ligada** só aumentou custo e variação. Por isso a orientação entra só quando a conversa está de fato acumulando contexto — que é o problema real.
