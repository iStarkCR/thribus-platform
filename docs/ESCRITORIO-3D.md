# Escritório 3D — Colaboradores Digitais

Aba **Escritório** em `/agents` (ao lado de Empresa · Setor · Colaborador · Organograma).
Simulação 3D em vista cutaway (estilo simulador de vida) do time de colaboradores
digitais: cada setor tem sua sala e mesas, cada colaborador tem seu computador, há
diretoria, sala de reunião geral, lounge com café, banheiros e terraço. Os
personagens trabalham quando têm demanda, fazem pausas quando não têm, conversam
entre si e mostram a troca de informação real entre eles (delegação, entrega,
escalonamento), alimentada por `team_demands`.

Contratos: `src/components/office/engine/types.ts`. Este documento é a especificação.

## Restrições do projeto

- **Build single-file** (`vite-plugin-singlefile`): tudo vira um HTML só. Nada de
  modelos .glb/.gltf ou imagens externas — geometria e texturas **procedurais**.
- **three@0.184 vanilla** (sem react-three-fiber). Addons via `three/examples/jsm/...`
  (`CSS2DRenderer`, `RoundedBoxGeometry`, `BufferGeometryUtils`, `RoomEnvironment`).
- TS `strict`, `noUnusedLocals`, `noUnusedParameters`. Testes vitest em `src/**/*.test.ts`
  (ambiente node — módulos puros não podem importar three nem DOM).
- Sem emojis em UI e textos (preferência do Charles: tom B2B limpo). Ícones lucide.
- Modais/overlays fixos dentro de páginas com `[zoom:1.1]` precisam de `createPortal` pro body.
- PT-BR em toda string visível.

## Direção visual

Referências: plantas de casa em cutaway 3D vista de cima a ~50°, luz quente de fim de
tarde, piso de madeira e concreto, sofás claros com almofadas verde-oliva, muitas
plantas, deck de madeira com pérgola, jardim com pedras e luzes de chão, salas
identificadas por rótulos.

Paleta Thribus aplicada à arquitetura:

| Papel | Cor |
|---|---|
| Sage (marca) | `#6B8F5E` |
| Sage claro | `#8CC47A` |
| Sage profundo | `#3F5A36` |
| Floresta (tile da logo) | `#142014` |
| Creme (paredes) | `#F0ECE2` / `#EDE8DC` |
| Areia | `#D9CFBA` |
| Ouro (metais, ápice do Δ) | `#C6A45A` / `#E2C684` |
| Carvalho (piso) | `#B8875A` / `#D2A878` |
| Nogueira (móveis) | `#6E4A32` |
| Grafite (esquadrias) | `#2B2F2A` |
| Concreto | `#A7A39A` |

- Paredes creme, rodapé grafite, esquadrias grafite finas, vidro levemente esverdeado.
- Parede da recepção em floresta `#142014` com a logo (Δ creme + ápice ouro + "thribus." creme com ponto sage).
- Cada sala de setor usa a cor do setor como destaque: faixa no piso/tapete, cadeiras, almofadas, placa.
- Estofados creme/areia com almofadas sage; metais ouro; madeira carvalho/nogueira.
- Visual low-poly "diorama": cores chapadas via **vertex colors**, cantos arredondados nos estofados (RoundedBoxGeometry), sombras suaves.
- Noite: janelas emitem luz quente, poças de luz âmbar no piso, luzes de chão no jardim.

## Escala (personagens estilizados)

| Item | Medida |
|---|---|
| Personagem em pé | 1.45 m (cabeça ~1/3 do corpo) |
| Quadril em pé | 0.50 (coxa 0.25, canela 0.21, sapato 0.04) |
| Tronco | 0.40 · ombros 0.36 de largura |
| Cabeça | raio ~0.24 |
| Assento de cadeira/sofá | 0.32 |
| Mesa de trabalho | 1.20 × 0.65, altura 0.64 |
| Parede externa | 2.6 m, espessura 0.18 |
| Parede interna | 2.5 m, espessura 0.12 |
| Porta | vão 1.0 m, altura 2.0 |
| Janela | peitoril 0.8, topo 2.2 |
| Corte (modo cutaway) | 0.6 m · modo "baixo": 0.2 m |
| Corredor | 2.4 m de largura |
| Faixa de salas | 7.0 m de profundidade |

## Planta (layout.ts)

`buildFloorPlan(input: OfficeInput): FloorPlan` — pura e determinística.

Prédio retangular com corredor leste-oeste no meio:

```
            (norte / fundo)
 +---------+--------+--------+--------+-------------+
 | Diretor.| Setor  | Setor  | Setor  |             |
 | CEO|COO |  A     |  C     |  E     |   Lounge    |   +---------+
 +----+----+--------+--------+--------+   & Café    |   | Terraço |
 | corredor ===============================  aberto  |===| (deck)  |
 +---------+--------+--------+--------+-------------+   +---------+
 |Recepção | Setor  | Setor  | Reunião| Banh.|      |
 | (entr.) |  B     |  D     |  geral |      |      |
 +---------+--------+--------+--------+------+------+
            (sul / frente)  ← entrada principal na recepção
```

- Faixa norte: Diretoria (oeste; sala do CEO + sala do COO/supervisores, divisórias de
  vidro) e depois salas de setor. Faixa sul: Recepção (oeste, porta principal na
  parede externa sul), salas de setor, Sala de Reunião geral, Banheiros.
- Ala leste: Lounge & Café ocupando toda a profundidade (norte + corredor + sul),
  aberto para o corredor, com portas de vidro para o Terraço (deck externo a leste).
- Setores distribuídos pelo `sortOrder`, cada um na faixa com menor largura
  acumulada. Ao final as faixas são igualadas esticando a última sala da faixa menor.
- Largura da sala de setor: `max(5.0, ceil(n/2) * 2.1 + 2.0)` onde n = colaboradores.
  Mesas em "ilhas" de 2 frente a frente (mesa + cadeira + monitor por colaborador);
  sala de 1 pessoa ganha estante, poltrona e planta grande.
- Setor do supervisor (Gestão) não ganha sala própria: supervisores ficam na sala
  do COO na Diretoria (mesa executiva + 2 cadeiras de visita). Não supervisores da
  Gestão ganham mesas na própria Diretoria. Colaboradores sem setor → sala "Equipe geral".
- CEO (humano, `ceoName`) tem sala própria na Diretoria com mesa executiva, estante,
  sofá, planta e placa com o nome.
- Cada sala tem porta para o corredor. Reunião e Diretoria têm divisória de vidro
  (`glass: true`) voltada ao corredor. Janelas nas paredes externas de todas as salas.
- Reunião: mesa longa (até 10 cadeiras), TV com a logo, quadro branco.
- Lounge & Café: bancada com máquina de café, geladeira, filtro de água, banquetas,
  2 conjuntos de sofá + mesa de centro + tapete, pufes, plantas, luminárias.
- Banheiros: 2 cabines + bancada de pias.
- Recepção: balcão, parede-logo (`logoWall`), sofá de espera, plantas.
- Terraço: deck, pérgola, sofá externo, plantas. Jardim em volta do prédio com
  árvores, arbustos, pedras, luzes de chão, caminho de pedras até a calçada (sul).
- Spots (`Spot`) para cada assento/posição: desk (dono), visitor, coffee, water,
  fridge, counter, sofa, armchair, beanbag, toilet, sink, meeting/meetingHost,
  standTalk (pares frente a frente perto do café e no terraço), window,
  outdoorSeat, whiteboard, printer, reception. Assentos têm `approach` andável.

## Navegação (nav.ts)

`NavGrid.fromPlan(plan, cell = 0.25)`: grade sobre `site`. Bloqueia paredes
(espessura + folga 0.18), janelas/vidro; libera portas e `open`. Bloqueia pegadas de
móveis (`footprint`, rotacionada). Fora do prédio é andável (exceto árvores/pedras).
`findPath(from, to)`: A* 8 direções sem cortar quina + suavização por linha de visada.
`nearestWalkable(p)`, `isWalkable(x, z)`. Testes em `nav.test.ts`.

## Trabalho ao vivo (live.ts)

- `deriveWork(demands, agentIds)` → `Map<agentId, AgentWork>`.
- `diffDemands(prev, next, ctx)` → `DemandEvent[]`:
  - primeira carga (`prev = null`): só "replays" de delegações criadas nos últimos 15 min (máx. 4).
  - demanda nova com `parentId` → `delegation` do agente da demanda-pai para o da filha.
  - demanda nova sem pai → `delegation` do CEO (`CEO_ID`) para o colaborador.
  - pai `orchestrate` com ≥ 2 filhas novas → `kickoff` (reunião).
  - transições de status: → doing `started`, → done `done` (+ `handoff` para quem depende dela via `dependsOn`), → error `error`, → waiting `waiting`.
  - títulos cortados em ~60 caracteres.

## Simulação (sim.ts)

Pura (sem three). `new OfficeSim(plan, nav, agents, { seed })`, `setWork`, `pushEvents`,
`update(dt, nowMs)`, `getPose(id)`, `poses()`, `drainEvents()`.

- online/standby começam na mesa; offline ficam fora (`visible = false`, monitor desligado).
- Com demanda `doing`: ~80% do tempo digitando na mesa (`sitType`, monitor ativo), pausas curtas; de tempos em tempos balão de pensamento "Trabalhando em: título".
- `waiting`: na mesa, pose `think`, indicador âmbar, balão "Aguardando aprovação: título".
- `error`: levanta e vai até o supervisor ("Travei em: título" / "Deixa comigo.") e volta; indicador vermelho.
- Sem demanda (online): mistura de mesa, café, sofá, conversa, água, janela/terraço, banheiro. standby: mais descanso.
- Café: vai à máquina, espera, sai com caneca (`held = 'mug'`), bebe (`drink`) no sofá/conversa/mesa.
- Banheiro: entra na cabine (some ~20–40 s), lava as mãos na pia, sai.
- Conversa paralela: pareia dois ociosos em spots `standTalk` (ou sofás vizinhos), linhas alternadas de `dialogue.ts` a cada ~3 s.
- Eventos reais: `delegation` do supervisor (o colaborador vai até a sala dele e senta na cadeira de visita; o supervisor espera na mesa e a conversa só acontece com ele presente — se estiver em reunião, o recado espera; se não aparecer, a pessoa volta e tenta depois), `delegation` do CEO (pacote + aceite), `handoff` (leva papéis até o colega; se for para o supervisor, mesma regra da visita), `kickoff` (reunião na sala geral com apresentação), `done` (comemora), `started` (pensamento).
- CEO humano: fica na própria sala; o supervisor visita de tempos em tempos com resumo real ("o time concluiu N demandas hoje").
- Reunião geral (`callAllHands`/`endAllHands`): todos os presentes vão para a sala de reunião (CEO na cabeceira, cadeiras livres e, acabando, em pé ao redor da mesa); quem volta do banheiro ou chega depois entra também. Termina pelo botão ou sozinha após 15 min.
- Avatar controlado (`setControlled`, `commandMove`, `steer`): o CEO para de decidir sozinho; clique no chão anda, clique perto de assento livre senta, WASD/setas movem relativo à câmera (desliza em parede). Soltar devolve o controle à simulação.
- Reserva de spots (1 ocupante), separação leve entre personagens, RNG determinístico (mulberry32).

## Diálogos (dialogue.ts)

Banco PT-BR de conversas paralelas (≥ 40 threads de 3–6 falas) com temas leves (café,
fim de semana, série, academia, clima, almoço, música, viagem, pets, livro) e temas por
setor (Tecnologia: deploy, bug, PR; Receita: meta, proposta, lead; Cliente: NPS, ticket;
Governança: contrato, LGPD; Marketing: reels, campanha, copy; Suporte: fila, chamado).
Falas de trabalho parametrizadas (delegar, aceitar, entregar, escalar, concluir,
reunião, relatório ao CEO). Sem emojis, sem nomes de clientes reais.

## Render

- `palette.ts`: cores + materiais compartilhados (vertex color, vidro, telas, poças de luz).
- `geo.ts`: `GeoBuilder` que acumula primitivas com transformação e cor por vértice e gera
  uma geometria mesclada — o mundo estático inteiro vira poucas malhas (poucas draw calls).
- `textures.ts`: texturas de canvas (pisos, grama, logo, placas, quadro, TV, telas de monitor).
- `furniture.ts`: construtores de móveis via `GeoBuilder` + objetos especiais (vidro, telas).
- `world.ts`: piso, paredes com vãos (corte animado por grupo de orientação), pintura por sala (`RoomSpec.paint`: lambri escuro + filete ouro + cor da sala; a Diretoria é verde Thribus), móveis, jardim, luzes, rótulos de sala e telhado opcional (laje, placas solares, condensadoras, jardineiras e o Δ; desce/sobe animado, paredes ficam inteiras e rótulos somem enquanto ele aparece).
- `character.ts`: personagem low-poly com vertex colors (corpo + 2 braços + 2 coxas + 2 canelas), animação procedural, marcador Δ flutuante (logo Thribus) colorido pelo estado, sombra-blob, hitbox para clique.
- `camera.ts`: câmera estilo simulador — giro em passos de 90° (Q/E), arrastar move, botão direito gira, scroll aproxima, pinça no toque.
- `engine.ts`: renderer, loop (pausa fora da tela/aba oculta), luz por hora do dia (fuso BR), balões/rotulos via CSS2DRenderer, pacotes de mensagem em arco, picking, foco/seguir.

Desempenho: mundo estático mesclado por material, sombras estáticas (shadow map só
atualiza quando as paredes/hora mudam), personagens sem sombra real (blob), pixel ratio
limitado por qualidade, loop pausado quando fora da tela.

## UI (React)

- `OfficeView.tsx`: monta o engine, HUD (empresa + contadores, barra de ferramentas,
  legenda de setores, feed de atividade real, dica de controles), tela cheia via portal.
  Botões: controlar meu avatar (Esc solta), reunião geral (liga/encerra), ver com telhado
  e modo decoração (ver abaixo).
- Avatar do CEO: visual fixo (`CEO_LOOK` em `character.ts`); mesa própria com ultrawide curvo, Mac mini, teclado e mouse (`ceoDesk` com `agentId === CEO_ID`).
- `OfficeInspector.tsx`: painel do colaborador selecionado (status, atividade ao vivo,
  números, demandas em andamento/aguardando/erro, ações: Conversar, Abrir no chat, Configurar, Seguir).
- `OfficeChat.tsx`: chat compacto inline reaproveitando os serviços do chat.
- `OfficeDecorPanel.tsx`: painel do modo decoração (mesmo slot do inspector).

## Modo decoração

Estilo "modo compra" de simulador de vida: o usuário rearranja o escritório da empresa
e o resultado vale para todo o time daquele workspace.

**Entrar:** botão "Modo decoração" (ícone de poltrona) ao lado do telhado. É exclusivo:
fecha o inspector, solta o avatar, encerra a reunião geral e tira o telhado (esses
botões ficam desabilitados enquanto decora). A simulação pausa (personagens parados,
sem crachás/balões — `.office-labels.is-decor` em `office.css`; rótulos de sala ficam),
paredes altas viram corte só durante a decoração (a preferência salva não muda).

**Painel** (desktop: lateral direita; celular: bottom sheet):
- *Selecionado:* nome do móvel e da sala, Girar, Duplicar, Remover. Itens travados
  mostram o motivo ("Preso na parede", "Mesa de X: dá para mover, não remover",
  "Banheiro precisa dele"); cadeira presa à mesa seleciona a mesa.
- *Catálogo:* Escritório, Estar, Copa, Plantas e luz, Jardim. Clicar num card começa a
  posicionar (fantasma segue o cursor), clique no piso fixa, Esc cancela.
- *Sala:* clicar no piso de uma sala seleciona a sala; cor das paredes (paleta Thribus +
  neutros + "Padrão") e tipo de piso (Madeira, Madeira escura, Piso cerâmico, Carpete,
  Cimento, Deck, Mármore). Área externa só troca o piso.
- *Rodapé:* Desfazer/Refazer, Restaurar padrão (confirmação inline), Descartar
  (confirmação inline quando há alterações) e Salvar ("Concluir" quando nada mudou).

**Interação no 3D:** arrastar move com grade de 0,25 m (Shift = 0,05 m); posição inválida
mostra fantasma vermelho + pílula vermelha com o motivo e, ao soltar, volta ao lugar.
Atalhos: R ou `.` gira 90° (Shift+R ou `,` no outro sentido), Delete/Backspace remove,
Ctrl/Cmd+D duplica, Ctrl/Cmd+Z desfaz, Ctrl/Cmd+Shift+Z ou Ctrl+Y refaz, Esc
cancela/solta a seleção. Com o foco no canvas o controlador do motor
(`engine/decor-controller.ts`, captura no contêiner) trata as teclas; com o foco no
painel/barra o `OfficeView` repassa as mesmas teclas para a API.

**Sair:** Salvar → `engine.setDecorMode(false, true)` e depois o serviço grava; Descartar →
`setDecorMode(false, false)`. Trocar de empresa decorando descarta a sessão. Ao sair a
cena é reconstruída normal (os personagens voltam às mesas).

**Modelo** (`engine/decor.ts`, puro): `DecorOverrides = { v: 1, moved, removed, added,
rooms }` sobre a planta procedural. Posições relativas ao retângulo da sala (sobrevivem ao
recentramento quando o time muda); ids gerados só valem se o id existe e o tipo bate
(senão a entrada é ignorada); itens adicionados têm id `user:...`. `applyDecor` aplica sem
mutar a planta; peças presas (`attachedTo`) e spots (`furnitureId`) acompanham o móvel.
`checkPlacement` dá o motivo PT-BR de posição inválida (inclui cadeiras e pontos de uso
que o móvel leva junto, e não deixa cobrir assento/acesso de outro móvel); `decorLock`
as travas. Jardim: `'site'` (metade oeste, medida de `plan.site.x`) e `'site-e'` (metade
leste, medida da parede leste), para manter a distância da parede quando o prédio alarga.

### Persistência (`src/services/office-layout.ts`)

- Escopo `{ workspaceId, companyKey }`: workspace = primeiro colaborador da empresa com
  `workspaceId`; `companyKey` = chave crua da empresa (`agents.client` aparado ou
  "Sem empresa"), não o rótulo exibido. Renomear o client deixa o layout antigo órfão.
- Supabase (tabela `office_layouts`, `id uuid` + único `(workspace_id, company_key)`, `data jsonb` até 256 KiB) quando
  configurado + logado (`userId` vem do `AgentsPage`) + com workspace. Caso contrário, ou
  com a tabela ausente (`PGRST205`/`42P01`) ou acesso negado (`42501`/`PGRST301-303`), usa
  localStorage `office:layout:<workspace|local>:<empresa>`. O erro do PostgREST é um objeto
  simples: a checagem lê `error.code`/`error.message`, não `instanceof Error`.
- O localStorage também é cache do remoto: aplicado de forma síncrona antes do build
  (troca de empresa monta uma vez só); remoto sem linha apaga o cache, exceto quando a
  entrada local está marcada como pendente (salvo no navegador sem confirmação do
  servidor): aí ela é reenviada no próximo carregamento.
- Rascunho da sessão em `office:layout-draft:<workspace|local>:<empresa>` a cada edição;
  ao reabrir o modo decoração aparece "Recuperar rascunho". Sair da página com alterações
  não salvas pede confirmação (`beforeunload`); trocar de empresa decorando pede
  confirmação no painel.
- "Restaurar padrão" + Salvar grava `data` vazio (upsert), não DELETE, para o realtime
  filtrado por workspace entregar a mudança.
- Realtime: mudanças de outra aba/pessoa são aplicadas na hora se ninguém estiver
  decorando; durante a decoração ficam pendentes e entram se a sessão não salvar nada. O
  eco do próprio salvar é ignorado comparando `decorKey` (JSON com chaves ordenadas — o
  jsonb reordena as chaves).
- Resultado do salvar numa pílula dentro do `.office-root` (funciona em tela cheia e na
  pré-visualização): "Layout salvo", "Salvo neste navegador" ou erro com "Tentar de novo".

**Migration:** `supabase/migrations/20261210_office_layouts.sql` (idempotente; RLS = membro
do workspace via `user_workspaces` ou `is_super_admin()`; trigger `touch_updated_at`;
tabela no `supabase_realtime`). Aplicar à mão no SQL editor (produção e também o schema
`staging`). Enquanto não for aplicada, o front funciona salvando só no navegador.

## Pré-visualização local

`office-preview.html` (raiz) + `src/components/office/preview.tsx`: monta o
`OfficeView` com dados sintéticos sem login/Supabase. `npm run dev` →
`http://localhost:3100/office-preview.html`. Não entra no build de produção. Sem
`userId`, o modo decoração salva no localStorage do navegador.
