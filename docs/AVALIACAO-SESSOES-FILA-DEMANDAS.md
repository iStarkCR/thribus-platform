# Avaliação — sessões que caem, timeout, fila e quadro de demandas

_Thribus Platform · 10/12/2026 · branch `feat/sessoes-fila-demandas`_

## Resumo

As sessões "caíam" por quatro causas somadas, todas na ponte (`scripts/bukowiski-bridge.mjs`, o processo no Mac que roda o `claude` para o chat e as demandas):

1. **Reinício da ponte apagava o trabalho em andamento em silêncio.** Ao subir de novo, toda mensagem em execução era marcada como "feita" **sem resposta e sem aviso**. É o "ele disse que ia me avisar e nunca avisou".
2. **Timeout de 15 min pelo relógio**, mesmo com o processo trabalhando. Quando o estouro acontecia numa sessão retomada, a ponte **recomeçava do zero** (até 30 min de espera) e normalmente estourava de novo.
3. **Falha em cascata na fila da conversa.** Se a mensagem 1 falhava, a mensagem 2 já enfileirada "herdava" o erro sem nem rodar. O log tem duas mensagens com `timeout 900000ms` no mesmo segundo.
4. **Fila única e lenta.** Chat e demandas dividiam 3 vagas: com 3 demandas longas rodando, o chat parava. Além disso, o chat só era lido uma vez por ciclo do loop pesado, que podia travar segundos esperando o túnel SSH da memória.

No quadro de demandas, o problema é de modelo de dados. O `due_date` servia ao mesmo tempo de **prazo** e de **agendamento**, e demanda sem data rodava na hora: das 108 demandas, só 3 tinham data.

Tudo isso já está corrigido no código da branch. **Ainda não foi para produção:** precisa do seu OK para a migration e para o deploy (ver [Rollout](#rollout)).

## Diagnóstico (dados reais)

| Evidência | Fonte | Leitura |
| --- | --- | --- |
| 322 reinícios da ponte no log | `~/.thribus/bukowiski-bridge.log` | O log não tinha horário, então não dava para cruzar com reboot ou deploy |
| 5 reboots do Mac em 7 dias (2, 5, 6 e 7/dez) | `last reboot` | Cada reboot mata tudo o que está rodando |
| ~40 boots com "destravadas N msg(s) órfãs" | log | Mensagens marcadas como "feita" sem resposta |
| 5 mensagens do usuário "feitas" sem resposta (30 dias) | `collaborator_messages` | O "caiu e não deu retorno" |
| 6 erros `timeout 900000ms` (30 dias) | `collaborator_messages` | Teto de 15 min pelo relógio |
| Espera até o 1º token: p90 de 94 s, 19 mensagens acima de 5 min (14 dias) | `collaborator_messages` | Fila compartilhada e loop pesado |
| Execução do chat: média de 46 s, p90 de 128 s, máximo de 852 s | `cortex_usage` | A maioria cabe com folga, mas os longos estouravam |
| Repo ≠ produção (anti-promessa só em produção) | `diff` | O repo foi sincronizado nesta branch |
| Mac **não** dorme (0 ciclos de sleep desde o boot) | `pmset -g log` | Sleep não é a causa hoje; mesmo assim a ponte agora segura o Mac acordado |

## O que foi feito

### Ponte (sessões, timeout, fila)

| Problema | Correção |
| --- | --- |
| Reinício marcava a msg como "feita" sem resposta | No boot, msg interrompida há menos de 30 min **volta para a fila** e **retoma a mesma sessão do claude**. O id da sessão agora é gravado no 1º segundo, não só no fim. Msg mais antiga vira erro com **Reenviar** |
| Deploy/kickstart matava no meio | No SIGTERM, o que estava **rodando** fica para o boot decidir, com a mesma janela de 30 min (Mac desligado por horas não reexecuta nada sozinho depois). O que só **esperava** na fila volta para a fila. O deploy agora espera não haver execução em andamento |
| Timeout de 15 min pelo relógio | Timeout por **inatividade** (15 min sem nenhum evento = travou). Teto absoluto: 60 min no chat, 2 h nas demandas, configurável por demanda |
| Timeout no resume recomeçava do zero | Não recomeça mais. Entrega o que já foi escrito e diz como seguir (Reenviar ou Virar demanda) |
| Falha da msg 1 derrubava a msg 2 | Corrigida a corrente da raia (`prev.catch`) |
| Chat esperava vaga atrás das demandas | Pools separados: chat com 4 vagas, demandas com 2 (via env) |
| Chat lido só a cada ciclo pesado | Poller próprio de 1 s. Memória (SSH) em intervalo próprio, fora do caminho do chat |
| Matar o claude deixava Bash/scripts órfãos | `killTree` mata a árvore inteira no timeout e no Parar |
| Log sem horário | Toda linha com data/hora (fuso Brasil) + raio-x da fila a cada 5 min |
| Mac dormindo no meio da execução | `caffeinate -i` enquanto a ponte estiver viva |
| Resposta de thread de demanda presa em `processing` após reinício | Volta para a fila no boot, com teto de 2 interrupções (antes ficava presa para sempre e re-rodava a demanda inteira) |
| Demanda esperando vaga contava como "interrompida" a cada reinício | A ponte só pega demanda quando há vaga; só conta interrupção do que começou de fato |
| Retorno demanda→chat se perdia se a ponte caísse no meio | Retorno persistido (`callback_sent_at`); o boot reenvia os que não chegaram (últimas 48 h) |
| Sub-demanda bloqueada por dependência falha/ciclo não avisava o chat | Vira erro com retorno para o chat |

### Chat

- **Cronômetro ao vivo:** "Na fila · 8s" e depois "Bukowiski está rodando X · ⏱ 1min 12s". O início é gravado quando a execução começa de fato, então a espera na fila não conta como execução. O indicador e o **Parar** seguem visíveis se um retorno de demanda chegar no meio, ou se a msg foi retomada após reinício.
- **Histórico de etapas com tempo:** "Executado 12 passos · levou 3min 41s" e a duração de **cada passo**, inclusive no detalhe do passo. Resposta sem passos mostra "levou 12s".
- **Pedido longo:** ao enviar algo com cara de processo longo (análise, levantamento, relatório, várias etapas), o chat pergunta: **Mandar pro quadro** ou **Processar aqui**. Também dá para escolher "não perguntar mais nesta conversa".
- **Callback:** a demanda que saiu do chat devolve o resultado **na mesma conversa** ("✅ Demanda concluída"), e esse resultado entra no contexto do próximo turno para você continuar dali. Vale também para **Virar demanda**, para demandas despachadas pelo Bukowiski (bloco `demands`) e para as sub-demandas delas.
- **Lembrete:** demanda concluída ou com erro dispara toast e **notificação nativa do Mac**, em qualquer tela.

### Quadro de demandas

- **Início da execução explícito** (`scheduled_at`): a ponte só pega a demanda **na data e hora marcadas**. No modal o padrão é **Agendar** (próximo horário redondo), com atalhos (daqui 1h, hoje 18:00, amanhã 08:00, segunda 08:00) e a opção **Agora**.
- **Prazo de entrega** separado do início. Só sinaliza o prazo, não agenda nada.
- **Mais opções:** critério de pronto, dependências, modelo, esforço, tempo máximo, pasta de trabalho, devolver resultado num chat, e "exigir minha aprovação antes de ações sensíveis".
- **Filtro de data:** o quadro abre sempre em **Hoje**. Há atalhos (ontem, amanhã, semana, próximos/últimos 7 dias, mês, todas) e um **calendário de intervalo** (clique no início e no fim). O que está rodando, aguardando você ou com erro em outros dias aparece como "+N pendentes de outros dias".
- **Cards:** "🕒 amanhã 08:00 · daqui 9h" para as agendadas, tempo rodando ao vivo, tempo que levou e indicador de retorno para o chat. A fila mostra as prontas primeiro e depois as agendadas por horário.
- **Detalhe:** permite reagendar o início (enquanto não rodou), mostra o cronômetro e a configuração de execução.
- **Compatibilidade:** demanda antiga com `due_date` na fila ganhou `scheduled_at` igual (backfill), então nada que estava agendado dispara antes da hora.

## Viabilidade: comunicação entre chats

**É viável e barato.** A peça central (uma conversa receber mensagem de fora e usá-la como contexto) foi construída agora no callback de demanda. Há três níveis:

| Nível | Como funciona | Esforço | Risco |
| --- | --- | --- | --- |
| **1. Referência** | No chat A você cita `@conversa B`. A ponte injeta o resumo de B (já existe: compactação/`context_seed`) ou as últimas N mensagens como contexto, só para leitura | 1–2 dias | Baixo |
| **2. Pergunta entre chats** | O chat A manda uma pergunta para o chat B. B responde **no próprio contexto** e a resposta volta para A pelo mesmo mecanismo do callback (`meta.type`) | 3–4 dias | Médio: loop A↔B e custo dobrado. Mitigação: profundidade 1 (B não chama C) e só sob comando explícito |
| **3. Memória por projeto** | Decisões e fatos compartilhados entre as conversas do mesmo projeto/pasta (`bukowiski_memory` com escopo) | 2–3 dias | Baixo |

**Recomendação:** fazer os níveis 1 e 2 juntos, com o limite de profundidade. Não precisa de banco novo: é o mesmo Supabase (`collaborator_messages` + `chat_sessions`) e as mesmas raias da ponte, que já impedem duas execuções na mesma conversa.

## O que ainda derruba sessão (decisão sua)

- **Reboots do Mac** continuam sendo a maior causa estrutural. Agora a mensagem é retomada sozinha (até 30 min), mas o trabalho em voo se perde parcialmente. Opções:
  1. Manter neste Mac e reduzir reboots (atualizações automáticas do macOS fora do horário de uso).
  2. Uma máquina dedicada, sempre ligada, só para a ponte (ex.: Mac mini). É investimento de hardware e precisa da sua decisão.
  3. Mover a ponte para a VPS. **Hoje é inviável por inteiro**, porque depende do `claude` CLI logado, das skills em `~/.claude` e de arquivos locais do Mac.
- **Custo nocional do chat:** US$ 1.944 em 14 dias pelo cálculo do CLI (`cortex_usage`). No plano Max isso não é cobrado, mas mostra que sessões longas carregam contexto pesado. Vale revisar o teto de contexto em `/cortex-brain`.

## Rollout

A ordem é obrigatória. Cada passo muda produção e precisa do seu OK.

1. **Migration** `supabase/migrations/20261210_demands_schedule_callback_timing.sql`. É aditiva e idempotente, e foi validada num Postgres local (aplica 2× sem erro; agendamentos antigos são preservados).
2. **Ponte:** `scripts/deploy-bridge.sh`. O script agora **aborta sozinho** se a migration não estiver aplicada (a ponte nova sem as colunas derrubaria o chat) ou se houver mensagem/demanda em execução (`FORCE=1` pula essa checagem). Rodar com a fila parada importa na 1ª troca: a ponte antiga não grava o início da execução, então a nova não saberia se a msg em voo chegou a começar. Recomendado: tirar `BRIDGE_TIMEOUT_MS=900000` do plist do launchd; ele passou a ser ignorado (o log avisa).
3. **App** (Vercel e build do Tauri). O app novo também depende da migration (cria demanda com `scheduled_at`).

## Validação feita

- `tsc` limpo, `vite build` ok, 62 testes ok (3 novos para o detector de pedido longo).
- Ponte com `claude` falso: a falha da msg 1 não derruba mais a msg 2; o timeout dispara só sem atividade, preservando o texto parcial e o id da sessão; um processo ocupado por 20 s com idle de 1 s não é morto; nenhum processo órfão sobra.
- Migration num Postgres local descartável: aplica, é idempotente, e a regra da fila pega só "sem data" e "agora", deixando "amanhã" e o legado agendado esperando.
- **Revisão adversarial** (6 revisores independentes + 3 céticos por achado): 52 achados, 37 confirmados (≈25 problemas distintos, 2 críticos), **todos corrigidos**. Críticos: pedido longo enviado da tela inicial sumia sem enviar nem perguntar; e o carimbo de fim da msg usava `.catch` num builder do Supabase que não tem `.catch`, então msg com erro/timeout ficava presa em `processing` e podia reexecutar sozinha no restart.
- Recuperação do boot rodada com o código real da ponte contra um banco falso (20 cenários: msg esperando × rodando × velha × voz × já retomada, thread, demandas, callbacks). Pegou e corrigiu um retorno duplicado no boot.
- **Não testado:** fluxo ponta a ponta em produção (depende do rollout) e a UI nova no app rodando.
