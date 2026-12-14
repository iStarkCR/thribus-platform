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
 | Suíte do| Setor  | Setor  | Setor  |             |
 | supervi.|  A     |  C     |  E     |   Lounge    |   +---------+
 +---------+--------+--------+--------+   & Café    |   | Terraço |
 | corredor ===============================  aberto  |===| (deck)  |
 +---------+--------+--------+------------+---------+   +---------+
 |Recepção | Setor  | Setor  |  Reunião   | Banh.|  |
 | (entr.) |  B     |  D     |  geral     |      |  |
 +---------+--------+--------+------------+------+--+
            (sul / frente)  ← entrada principal na recepção
```

- Faixa norte: suíte do supervisor (oeste; a antiga Diretoria, com divisória de vidro) e, se
  houver mais gente da supervisão, a sala da equipe dele; depois salas de setor. A Diretoria
  do CEO fica no 1º andar, logo acima da suíte (ver "Suítes executivas"). Faixa sul: Recepção
  (oeste, porta principal na parede externa sul), salas de setor, Sala de Reunião geral (cresce
  com o time), Banheiros.
- Ala leste: Lounge & Café ocupando toda a profundidade (norte + corredor + sul),
  aberto para o corredor, com portas de vidro para o Terraço (deck externo a leste).
- Setores distribuídos pelo `sortOrder`, cada um na faixa com menor largura
  acumulada (com as larguras "de distribuição" da planta antiga: nenhum setor troca de lado).
  Ao final as faixas são igualadas com espaço colaborativo ou recepção (ver "Suítes executivas").
- Largura da sala de setor: `max(5.0, ceil(n/2) * 2.1 + 2.0)` onde n = colaboradores.
  Mesas em "ilhas" de 2 frente a frente (mesa + cadeira + monitor por colaborador);
  sala de 1 pessoa ganha estante, poltrona e planta grande.
- Setor do supervisor (Gestão) não ganha sala própria: o primeiro supervisor fica na suíte
  'coo'; outros supervisores e os não supervisores da Gestão, na sala da equipe ('coo-team').
  Colaboradores sem setor → sala "Equipe geral".
- CEO (humano, `ceoName`) tem a Diretoria no 1º andar com mesa executiva, estante,
  sofá, reunião privativa e placa com o nome.
- Cada sala tem porta para o corredor. Reunião e suítes têm divisória de vidro
  (`glass: true`) voltada ao corredor. Janelas nas paredes externas de todas as salas.
- Reunião geral: mesa longa com uma cadeira executiva por colaborador, cabeceira do CEO, telão
  na parede oposta e quadro branco (ver "Suítes executivas e reunião geral").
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
- CEO humano: fica na Diretoria (1º andar); o supervisor sobe de tempos em tempos com resumo real ("o time concluiu N demandas hoje").
- Reunião geral (`callAllHands`/`endAllHands`): todos os presentes vão para a sala de reunião do térreo (o CEO desce e senta na cabeceira da esquerda; os outros nas cadeiras livres mais perto dela; só acabando as cadeiras alguém fica em pé ao redor da mesa); quem volta do banheiro ou chega depois entra também. Termina pelo botão ou sozinha após 15 min.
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
- `world.ts`: piso, paredes com vãos (corte animado por grupo de orientação), pintura por sala (`RoomSpec.paint`: lambri escuro + filete ouro + cor da sala; as suítes da Diretoria e do supervisor são verde Thribus; faixa no piso na cor da sala, inclusive nas salas `coo`), móveis, jardim, luzes, rótulos de sala e telhado opcional (laje, placas solares, condensadoras, jardineiras e o Δ; desce/sobe animado, paredes ficam inteiras e rótulos somem enquanto ele aparece).
- `character.ts`: personagem low-poly com vertex colors (corpo + 2 braços + 2 coxas + 2 canelas), animação procedural, marcador Δ flutuante (logo Thribus) colorido pelo estado, sombra-blob, hitbox para clique.
- `camera.ts`: câmera estilo simulador — giro em passos de 90° (Q/E), arrastar move, botão direito gira, scroll aproxima, pinça no toque.
- `engine.ts`: renderer, loop (pausa fora da tela/aba oculta), luz por hora do dia (fuso BR), balões/rotulos via CSS2DRenderer, pacotes de mensagem em arco, picking, foco/seguir.

Desempenho: mundo estático mesclado por material, sombras estáticas (shadow map só
atualiza quando as paredes/hora mudam), personagens sem sombra real (blob), pixel ratio
limitado por qualidade, loop pausado quando fora da tela.

## UI (React)

- `OfficeView.tsx`: monta o engine, HUD (empresa + contadores, barra de ferramentas,
  legenda de setores, feed de atividade real, dica de controles), tela cheia via portal.
  Botões: seletor de andar (ver "Andares"), controlar meu avatar (Esc solta), reunião geral
  (liga/encerra), ver a laje (telhado) e modo decoração (ver abaixo). Também consulta o
  status real dos sistemas para o telão da sala de servidores (ver "Salas novas").
- Avatar do CEO: visual fixo (`CEO_LOOK` em `character.ts`); mesa própria com ultrawide curvo, Mac mini, teclado e mouse (`ceoDesk` com `agentId === CEO_ID` ou `variant === EXEC_SETUP_VARIANT`; a suíte do supervisor usa a mesma, ver "Suítes executivas").
- `OfficeInspector.tsx`: painel do colaborador selecionado (status, atividade ao vivo,
  números, demandas em andamento/aguardando/erro, ações: Conversar, Abrir no chat, Configurar, Seguir).
- `OfficeChat.tsx`: chat compacto inline reaproveitando os serviços do chat.
- `OfficeDecorPanel.tsx`: painel do modo decoração (mesmo slot do inspector).

## Modo decoração

Estilo "modo compra" de simulador de vida: o usuário rearranja o escritório da empresa
e o resultado vale para todo o time daquele workspace.

**Entrar:** botão "Modo decoração" (ícone de poltrona) ao lado do telhado. É exclusivo:
fecha o inspector, solta o avatar e encerra a reunião geral (esses botões ficam
desabilitados enquanto decora). O seletor de andar e o botão da laje continuam: decora-se
o andar em vista (ver "Andares"). A simulação pausa (personagens parados,
sem crachás/balões — `.office-labels.is-decor` em `office.css`; rótulos de sala ficam),
paredes altas viram corte só durante a decoração (a preferência salva não muda).

**Painel** (desktop: lateral direita; celular: bottom sheet):
- *Selecionado:* nome do móvel e da sala, Girar, Duplicar, Remover. Itens travados
  mostram o motivo ("Preso na parede", "Mesa de X: dá para mover, não remover",
  "Banheiro precisa dele"); cadeira presa à mesa seleciona a mesa.
- *Catálogo:* Escritório, Estar, Copa, Lazer e estúdio, Plantas e luz, Externo. Clicar num card começa a
  posicionar (fantasma segue o cursor), clique no piso fixa, Esc cancela.
- *Sala:* lista das salas do andar em vista (escolher leva a câmera até ela) ou clique no
  piso de uma sala; cor das paredes (paleta Thribus + neutros + "Padrão") e tipo de piso
  (Madeira, Madeira escura, Piso cerâmico, Carpete, Cimento, Deck, Mármore). Área externa
  só troca o piso. No celular a barra some durante a decoração: o seletor de andar fica no
  topo do painel.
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
(senão a entrada é ignorada); itens adicionados têm id `user:...`. Árvores, arbustos e pedras
do jardim têm id pela posição (`site:tree-n-3`, `site:bush-n-55`, `site:rock-tree-n-3`: fileira +
distância da parede oeste/norte), não pela ordem de geração: quando o prédio alarga, o mesmo id
continua sendo o mesmo item. `applyDecor` aplica sem
mutar a planta; peças presas (`attachedTo`) e spots (`furnitureId`) acompanham o móvel.
`checkPlacement` dá o motivo PT-BR de posição inválida (inclui cadeiras e pontos de uso
que o móvel leva junto, e não deixa cobrir assento/acesso de outro móvel; item novo do
catálogo/duplicado com ponto de uso em pé — sinuca, rack, fliperama, cafeteira — só entra com
esses pontos dentro da sala, fora da parede e de outros móveis); `decorLock`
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

## Salas novas

Sala de servidores (monitoramento), Estúdio, Auditório, Sala de jogos e copa maior, no
mesmo visual (procedural, low-poly, paleta Thribus, sem GLB, arte própria). Com o prédio de
andares, Estúdio e Auditório subiram para o 1º andar (ver "Andares").

### Planta

- Faixa norte: suíte do supervisor (e a sala da equipe dele, se houver), setores, **Sala de servidores** (fixa no fim, perto do
  lounge). Faixa sul: Recepção, setores, Reunião, **Sala de jogos**, Banheiros. **Estúdio** e
  **Auditório** ficam no 1º andar (ver "Andares").
- As fixas novas entram na distribuição gulosa com `assignW = 0` (cada setor continua do
  mesmo lado do corredor que antes); a igualação final das faixas usa as larguras reais.
  Sobra de largura vai para o "Espaço colaborativo" ou a recepção, nunca para um setor nem
  para a suíte do supervisor (largura fixa; ver "Suítes executivas e reunião geral").
- Larguras: `NOC_W` 7.5, `GAME_W` 7.5 (era 7.0 enquanto Estúdio e Auditório ficavam no
  térreo), `STUDIO_W` 8.0 e `AUDITORIUM_W` 8.5 (no 1º andar); Lounge `LOUNGE_W` 9.0 → 10.5.
  NOC = Jogos: as duas faixas do térreo ganham a mesma largura (a comparação com a planta de
  produção, com o que mudou depois das suítes e da reunião maior, está em "Suítes executivas e
  reunião geral").

| Sala | `kind` | Piso | Conteúdo | Spots |
|---|---|---|---|---|
| Sala de servidores | `noc` | cimento | 2 fileiras de racks com corredor frio, mesa de console com 3 monitores, telão de status na parede oposta ao corredor, parede de vidro para o corredor | `rack` (em pé), `nocSeat` (sentado) |
| Estúdio | `studio` | carpete | backdrop com o Δ, câmera em tripé, 2 ring lights, mesa de podcast com 2 microfones, painéis acústicos | `studioStage` (em pé, de frente para a câmera), `studioSeat` x2 (sentados, frente a frente) |
| Auditório | `auditorium` | carpete | palco baixo (0,12 m), púlpito, tela de projeção com o slide "Treinamento Thribus", 3–4 fileiras de poltronas com corredor central | `stage` (em pé, perto do púlpito), `audience` (grupo `auditorium`) |
| Sala de jogos | `gameRoom` | madeira | mesa de sinuca, videogame + TV + sofá/pufes, fliperama, alvo de dardos, plantas | `pool` x2 por mesa (lados opostos), `gaming`, `arcade` |
| Copa (maior) | `lounge` | — | + 2ª máquina de café, micro-ondas na bancada, mesa de jantar com 4 cadeiras (adicionados no fim de `furnishLounge`: ids antigos não mudam) | `coffee`, `counter` |

### Móveis

Novos `FurnitureType`: `serverRack`, `nocWall`, `consoleDesk`, `studioCamera`, `ringLight`,
`podcastTable`, `backdrop`, `acousticPanel`, `stage`, `podium`, `auditoriumSeat`,
`projectionScreen`, `poolTable`, `arcadeCabinet`, `consoleStand`, `dartboard`, `microwave`.
Vertex colors via `GeoBuilder`; LEDs dos racks, telas e anéis de luz como especiais
emissivos baratos com material compartilhado. Arte própria (Δ, faixas sage/ouro): nada de
personagens ou arte de jogos existentes. Itens de parede (`wall: true`): `nocWall`,
`projectionScreen`, `acousticPanel`, `dartboard`. Texturas novas no `TextureKit`:
`nocWall(status)` (2:1) e `slides(title)` (16:9).

Modo decoração: categoria "Lazer e estúdio" no catálogo (Mesa de sinuca, Fliperama,
Videogame, Ring light, Câmera, Mesa de podcast, Poltrona de auditório); Rack de servidores fica
em Escritório. Micro-ondas não está no catálogo (nem duplica): só existe o gerado, preso à
bancada ("Fica em cima da bancada"). Mesa de podcast do catálogo não traz assentos (como a mesa
de refeição): os lugares de podcast são só os do estúdio, com as cadeiras presas à mesa. Itens
de parede travados na parede; o palco não sai ("Palco do auditório"); spots novos acompanham
o móvel (`furnitureId`).

**Layouts salvos:** na entrada das salas novas não havia nenhum layout salvo em produção
(`office_layouts` vazia). Por isso duas mudanças foram feitas sem migração: os ids do jardim
trocaram de formato (entradas antigas `site:tree-N` seriam ignoradas) e as peças novas da copa
(2ª cafeteira, mesa de jantar extra) ocupam parte do piso que o lounge já tinha (uma decoração
salva ali ficaria embaixo delas). Layouts salvos daqui em diante já são validados contra a
planta nova.

### Personagens e simulação

- Itens na mão: `cue` (taco) e `controller`. Animações: `aim` (inclinado sobre a mesa de
  sinuca, taco indo e vindo) e `game` (mãos juntas no controle).
- Sinuca: dois ociosos nos 2 `pool` da mesma mesa, alternando a tacada (60–120 s), falas
  `poolLine`. Videogame: 1–3 ociosos nos `gaming` (40–90 s), `gameLine`. Fliperama: 1 em pé
  no `arcade` (30–60 s).
- Treinamento: a cada ~10–16 min de simulação, com ≥ 3 ociosos e o supervisor livre (e sem
  reunião em andamento), o supervisor apresenta no `stage` e 3–8 sentam em `audience`
  (~45 s, `trainingOpen`/`trainingMember`, feed "Treinamento no auditório").
- Estúdio: marketing/conteúdo grava no `studioStage` ou faz podcast nos dois `studioSeat`
  (40–80 s, `studioLine`).
- Servidores: infra/SRE/segurança visita um `rack` ou senta no `nocSeat` (`serverLine`). Com
  componente fora do normal no status real, o mais "infra" fica no `nocSeat` monitorando
  ("Monitorando: {componente}") até normalizar.
- O avatar controlado também senta em `audience`, `gaming`, `studioSeat` e `nocSeat`.

### Status real no telão (sala de servidores)

- **Fonte:** `OfficeView`, quando `platformConfigured`, consulta `listStatusComponents()` +
  `listStatusIncidents(50)` (`@/services/platform`) ao montar e a cada 60 s, só com a aba
  visível (ao voltar para a aba, consulta de novo se já passou 1 min). Para quando o
  Escritório desmonta.
- **Mapeamento → `SystemStatus`:** `operational` → operational; `degraded_performance`/
  `degraded` → degraded; `partial_outage`; `major_outage`; `maintenance`; valor fora da lista
  → degraded (mesma regra da página de Status). `uptime30d` = `uptime_30d_pct`;
  `openIncidents` = incidentes com status ≠ `resolved` (entre os 50 mais recentes). Sem
  componentes nem incidentes abertos → `null`.
- **`updatedAt`** = hora da consulta em que o estado atual apareceu. Consulta com o mesmo
  estado mantém o objeto anterior: o telão não é redesenhado nem gera textura nova a cada
  minuto.
- **Nunca inventa dados:** Supabase ausente ou 3 consultas seguidas com erro → `null` (o
  telão mostra "Sem dados de status"); uma ou duas falhas mantêm o último status bom.
- **Motor:** `engine.setSystemStatus(s)` ignora repetição (mesmo JSON), guarda o status e
  repassa a `world.setSystemStatus(s)` e a `sim.setIncidents(incidentes, manutencoes)`:
  incidentes = componentes degradados ou fora do ar (alerta no feed e o agente de infra fica
  no posto até normalizar); manutenção programada = uma visita calma à sala de servidores,
  sem alerta vermelho. Os dois são
  reaplicados em todo build (troca de empresa, entrada/saída do modo decoração, layout
  salvo).
- **Mundo:** toda malha chamada `'noc-wall'` (material próprio por telão, criado em
  `furniture.ts`) recebe `tex.nocWall(s)` como `map`, no modo mesclado e no editável
  (telão adicionado/duplicado e fantasma de arraste inclusive). A textura é do `TextureKit`
  (cache por conteúdo, guarda só as 3 últimas) e o world não a descarta; remover um telão no
  modo decoração descarta o material dele. Nomes das malhas em `furniture.ts`
  (`NOC_WALL_MESH`, `RACK_LED_MESH`).
- **LEDs dos racks:** se o mundo tem malhas `'rack-leds'`, `world.update` chama
  `updateRackLeds(mats, time)` (furniture.ts), que só troca a cor de 2 materiais
  compartilhados: piscar custa zero draw call extra.
- **Pré-visualização:** a prop `systemStatus` do `OfficeView` (inclusive `null`) substitui a
  consulta; `preview.tsx` passa um status **fictício** (API, Banco de dados, Bots, Painel,
  Integrações degradado).

## Andares

Prédio com **térreo, 1º andar e laje** (terraço na cobertura), como num simulador de vida:
botões de andar e personagens que sobem e descem pela escada de verdade, no mesmo visual e
com o mesmo custo de desenho.

### Contrato (`types.ts`, `contracts.ts`)

- `FloorPlan.levels: LevelInfo[]` (`index`, `label`, `elevation`, `kind: 'floor' | 'roof'`) e
  `FloorPlan.stairs: StairLink[]`. Ausentes = só o térreo; a planta real sempre traz os dois:
  `Térreo` (0 m), `1º andar` (3,2 m) e `Laje` (6,4 m, `'roof'`). `LEVEL_H = 3.2` (pé-direito
  3,0 + laje 0,2).
- `level?: number` em `RoomSpec`, `WallSpec`, `FurnitureSpec`, `Spot` e `AgentPose` (ausente = 0).
  O andar de móvel e spot é sempre o da sala (`roomId`).
- Todos os andares usam o mesmo XZ e o mesmo `bounds` (o prédio é um bloco); jardim, rua,
  calçada e o terraço do jardim existem só no térreo.
- `StairLink { id, lower, upper, bottom, top, path }`: `bottom`/`top` são patamares andáveis na
  NavGrid de cada andar; `path` vai de um ao outro em planta. Com 4+ pontos (a planta real:
  `[bottom, início dos degraus, fim dos degraus, top]`, patamares a 0,3 m das pontas) o primeiro e
  o último trechos são planos e a altura sobe linear só entre `path[1]` e `path[n-2]`, junto com
  os degraus desenhados; com 2–3 pontos sobe ao longo do path inteiro.
- Motor: `setLevel(i)`, `getLevel()`, `getLevels()`, `onLevelChange(level)`; mundo:
  `setActiveLevel(i)`. `DecorSceneRef.level/elevation` = andar em vista na decoração.

### Planta e escada

- **Térreo:** como antes, sem Estúdio e Auditório (subiram). Ficam a Sala de servidores (faixa
  norte) e a Sala de jogos (faixa sul), com `GAME_W = NOC_W = 7.5` para as duas faixas ganharem
  a mesma largura. Núcleo da
  escada dentro do Lounge & Café, encostado na parede externa norte: escada em U com duas pistas
  de ~1,2 m (A ao sul, B junto à parede), ~6,2 m em planta. Móvel `stairs` (`variant: 0`) cobre
  o núcleo inteiro (lance A + fechamento sob o B).
- **Lance A** (térreo → 1º andar) sobe na pista A de oeste para leste; **lance B** (1º andar →
  laje) sobe na pista B de leste para oeste e sai na casinha da escada.
- **1º andar — "Eventos e conteúdo":** mesmas faixas e corredor no mesmo z do térreo. Norte:
  Diretoria do CEO (`ceo`, oeste, logo acima da suíte do supervisor) + convivência + `studio`;
  sul: convivência + `auditorium`. Convivência: a sobra de cada faixa vira **uma** sala (até
  18 m) ou **duas** de tipos alternados (nunca duas vizinhas iguais), nomes sem número e sem
  repetir no andar: leitura = "Espaço de leitura" / "Biblioteca" (`reading-1`, `reading-1-2`),
  descompressão = "Área de descompressão" / "Sala de descanso" (`chill-1`, `chill-1-2`); a
  faixa norte começa pela leitura, a sul pela descompressão. Sala larga recebe os conjuntos
  (cantos de leitura com 2 poltronas, mesinha e luminária; sofá com pufes alternando com roda
  de pufes e vaso) espalhados pela largura toda, e mais estantes no fundo e na parede lateral.
  Coluna leste:
  "Lounge do 1º andar" com café, sofás e o vão da escada (`stairwell-1`, sala `'stairwell'` sem
  piso sobre o núcleo e o pé da escada a oeste dele, com o `stairs` do lance B dentro e um
  guarda-corpo na borda sul, do lado do lounge; aberto só para o patamar `landing-1`, a leste). Ids das salas novas com sufixo `-1` (`corridor-1`, `lounge-1`,
  `reading-1-2`...); a Diretoria mantém o id `ceo`.
- **Laje:** sala `rooftop` (`outdoor`, piso `deck`) sobre a coluna leste, com a casinha da
  escada (`stairHouse`) sobre o núcleo, guarda-corpo de vidro (`railing`, `size.w` =
  comprimento) em todo o perímetro do deque (com um portão na divisa oeste, ver "Heliponto"),
  bar (`barCounter` + banquetas, lugares `rooftopBar` em pé), conjuntos de sofá externo
  (`rooftopSeat`), guarda-sol com mesa, floreiras e luzes de chão. Logo a oeste do deque fica o
  heliponto. O resto da laje continua sendo o telhado (placas solares, condensadoras, nome
  pintado), fora do deque e do heliponto e não andável.
- Sem elevador.

### Navegação e simulação

- `NavGrid.fromPlan(plan, cell, level)`: térreo como antes; acima dele a grade cobre só
  `bounds` e só é andável dentro das salas do andar que não são vão de escada; paredes e móveis
  bloqueantes do andar bloqueiam.
- O engine monta `NavGrid.forLevels(plan)` (uma grade por andar) e passa o array à sim.
- `OfficeSim` recebe `NavLike | NavLike[]` (índice = andar; uma só = só o térreo, chamada
  antiga). Ir a outro andar é um passo `go` em pernas: caminho até o patamar do lance →
  travessia (anda pela mão do lance a `0,45 m/s` para quem anda a 1,2 m/s, escala com o passo;
  `floorY` segue os degraus e `level` troca na metade da altura) → caminho no andar seguinte.
  Dois andares = dois lances.
- Escada: quem sobe e quem desce usam lados opostos (0,2 m do eixo) e não se atravessam; dois
  no mesmo sentido não começam juntos (o segundo espera 1,1 s no patamar). Ninguém para em cima
  da escada: interrupção (reunião geral, saída, comando) deixa terminar o lance e o plano novo
  começa no patamar.
- Escolhas (café, banheiro, sofá, conversa, partidas, reunião, treinamento, recados, visitas ao
  supervisor, reunião geral, kickoff) usam custo de viagem: metros até cada patamar + 2,6 × o
  comprimento do lance + 5 por andar. No mesmo andar o número é a distância de sempre (o
  comportamento de um andar só não muda). Encontros com gente de outro andar ganham tempo de
  reunir proporcional à viagem; o supervisor segura a mesa mais tempo para visita de outro andar.
- Laje: descanso solo em `rooftopSeat`/`rooftopBar` (bar em pé, com bebida e gole) e rodas de
  conversa de 2 a 4 (`hangout`) nos conjuntos de assentos ou no balcão, com feed "X, Y e Z
  conversando na laje"; de vez em quando, descanso nas salas de estar do 1º andar.
- Avatar: `commandMove(id, x, z, sx, sz, level?)` (`level` = andar em vista no clique; ausente =
  andar atual). Em outro andar ele vai pela escada e senta se o clique for perto de um assento
  livre de lá; a câmera passa a segui-lo quando ele chega ao andar em vista. No teclado,
  empurrar do patamar para dentro do lance sobe/desce sozinho.
- `poses()` sempre traz `level` e `floorY`; `debugStairs()` diz quem está em qual lance (testes).
- Uso medido na planta real (6×3): ~80–85% do tempo no térreo (as mesas ficam lá), 5–10% no 1º
  andar, 2–7% na laje. A velocidade na escada é `STAIR_SPEED` em `sim.ts`.

### Render e câmera

- Um grupo por andar (`position.y = elevation`): piso (o vão fica vazado; a laje do andar de
  cima tem espessura na borda), paredes, móveis mesclados por andar e rótulos. Andares acima
  do em vista ficam escondidos; os de baixo aparecem só como casca. Personagens aparecem só no
  andar em vista (nomes, balões e indicadores juntos); quem está num lance aparece nos dois
  andares que ele liga (sobe à vista até o patamar e surge pelo vão), em vez de sumir na
  metade, onde o `level` da pose troca.
- Câmera no plano do andar em vista (alvo, pan, clique no piso); trocar de andar anima o alvo
  em y. Pacotes de recado em voo somem na troca (ligavam pontas do andar anterior). Seguir
  alguém troca o andar quando a pessoa passa da metade do lance; `focusAgent`/`focusRoom` de
  outro andar trocam o andar. Reunião geral e treinamento não trocam sozinhos.

### UI

- Barra: seletor segmentado "Térreo · 1º andar · Laje" (só os andares existentes, mesmo estilo
  dos botões, com dica). **PageUp/PageDown** sobem/descem um andar (fora de campos de texto e
  sem Ctrl/Cmd/Alt, que trocam a aba do navegador). O estado segue o motor
  (`onLevelChange`, relido a cada montagem).
- O botão de telhado equivale a "Laje": ligar põe a laje em vista, desligar volta ao andar de
  antes; aceso quando a laje está em vista.
- "Reunião geral" leva a vista ao térreo (a sala de reunião fica lá). Controlar o avatar leva a
  vista ao andar onde ele está (o CEO começa na Diretoria, no 1º andar) e a câmera passa a segui-lo.
- Feed e inspetor continuam globais; clicar num colaborador de outro andar troca o andar.

### Decoração por andar (`decor.ts`, `decor-controller.ts`)

- Só o andar em vista é editável: pick ignora móveis de outros andares, arrastar e posicionar
  usam o plano `y = elevation` e a sala de destino é a do andar. Trocar de andar no meio de um
  arraste o cancela; posicionando, o fantasma recomeça no andar novo (o motor só atualiza
  `DecorSceneRef.level/elevation`; quem cancela é o controller). A lista de salas do
  painel e `decorRooms()` trazem só as do andar em vista (sem corredor nem vão da escada).
- Funções com andar: `roomAt(plan, x, z, level = 0)` (o vão vence a sala em volta; jardim só
  no térreo), `makeAddedSpec(..., level = 0)`, `roomInfos(plan, level?)`; `checkPlacement`,
  `toPlacement`, `spotsForFurniture` e `applyDecor` usam o andar do móvel. Colisões, portas,
  cadeiras e pontos de uso contam só no mesmo andar; o approach é procurado só entre móveis e
  paredes do andar, com o vão como obstáculo.
- Novos motivos: "No vão da escada" (centro ou pegada sobre o vão; vale também para tapete),
  "Bloqueia a escada" (pegada a menos de 0,4 m + folga de navegação do patamar de um lance),
  "Só em área externa", "Fora do deque" (laje fora do deque), "Fora do prédio" (acima do
  térreo, fora das salas); peça presa ou ponto de uso que cairia no vão também é recusado.
- Travas: `stairs`, `stairHouse` e o que fica no vão: "A escada é fixa"; `railing`: "O
  guarda-corpo é fixo". Nem o JSON salvo move ou remove esses itens.
- Catálogo "Externo" (antigo "Jardim"): + Guarda-sol (`parasol`), Floreira (`planter`) e Balcão
  de bar (`barCounter`), só em área externa (jardim, terraço e laje). Rótulos: Escada, Casinha
  da escada, Guarda-corpo.
- Na laje, assentos de descanso adicionados (sofá, sofá externo, banco, poltrona, pufe,
  banqueta, cadeira de refeição) viram `rooftopSeat`; o balcão de bar ganha os mesmos três
  `rooftopBar` em pé do bar gerado (em outra área externa ele é decorativo).
- Overrides não guardam andar: o andar vem da sala gravada (ids únicos entre andares). Entrada
  `moved` que aponta para sala de outro andar ou para o vão é ignorada (nada troca de andar);
  `added` no vão também.
- "Fecha o caminho da escada": a escada é o único acesso aos andares de cima, então um móvel
  bloqueante não pode isolar um patamar. Quem chega (pela entrada no térreo, pelo lance de baixo
  nos outros andares) continua alcançando os outros patamares e, acima do térreo, todos os
  lugares do andar que alcançava sem o móvel (no térreo só a escada conta; o resto segue as
  regras de antes). Pega o bolsão da laje entre a casinha e o guarda-corpo e as passagens do
  1º andar. Custa uma inundação da grade do andar (`NavGrid.lostWith`; o `checkPlacement`
  inteiro fica em ~0,2 ms) e a grade sem o móvel fica em cache enquanto a planta e o móvel não
  mudam.
- `unreachableSpots`: a busca parte da entrada no térreo e, nos outros andares, dos patamares
  alcançados pelos lances; um móvel que fecha o caminho até a escada deixa o andar de cima
  inteiro apontado.

### Limites

- Sem elevador; a escada é a única ligação entre andares e não é editável.
- Layouts salvos: na entrada dos andares havia 0 em produção. Estúdio e Auditório mudaram de
  andar mantendo os ids; decoração salva nelas segue a sala. Na entrada das suítes também havia
  0: a Diretoria (`ceo`) foi para o 1º andar e a sala `coo` virou a suíte do supervisor no lugar
  dela (uma decoração salva para a `ceo` antiga cairia no 1º andar, para a `coo` antiga na suíte).

## Suítes executivas e reunião geral

### Suítes (layout.ts: `furnishSuite`)

- **Térreo:** a antiga Diretoria (faixa norte, ponta oeste, `CEO_ROOM_W` = 10,5 m, pintura verde
  Thribus, piso madeira escura, área da mesa, sala de reunião privativa com TV e cabeceira,
  sofá, divisória de vidro com porta, janelas) fica no mesmo lugar e com a mesma mobília, mas é
  do **primeiro supervisor** (ordem da entrada; em produção o COO): sala `coo` (kind `'coo'`,
  rótulo = setor dele ou "Supervisão"), mesa executiva com `agentId` dele, lugar `cooDesk`,
  placa com o nome dele, cabeceira da mesa privativa dele (grupo `coo-meeting`), divisória
  `coo-partition`. `roomBySector[setor do supervisor] = 'coo'`, então a sim e o foco por setor
  continuam indo para lá. Quem é chamado pelo supervisor ou escala um erro vai até a suíte
  (lugar de visita em frente à mesa; lotado, a mesa de reunião privativa: numa sala de uma mesa
  só todo lugar de visita é dela).
- **Sala da equipe (`coo-team`):** a antiga sala do COO (`furnishCoo`: baias com cadeiras de
  visita + ilhas) só existe se houver mais gente da supervisão (outros supervisores ou colegas
  de setor do supervisor), logo depois da suíte, com divisória de vidro entre as duas e rótulo
  "Equipe de {setor}". Em produção o supervisor está sozinho: a sala não existe.
- **1º andar:** a Diretoria do CEO (`ceo`, kind `'ceo'`, "Diretoria", `level: 1`) é a cópia
  exata da suíte, no mesmo retângulo (logo acima): placa "{CEO} · CEO", cabeceira da mesa
  privativa com `agentId` `CEO_ID` (grupo `ceo-meeting`), divisória `ceo-partition` (`level: 1`),
  janelas na fachada. As salas do 1º andar a leste dela se ajustam (convivência, estúdio).
- **Mesma mesa nas duas suítes:** a `ceoDesk` das duas tem `variant: EXEC_SETUP_VARIANT`
  (`furniture-sizes.ts`): ultrawide curvo branco, Mac mini, teclado e mouse pretos. A tela é do
  dono da mesa (`registerMonitor` com o `agentId` dele: liga/desliga com o supervisor). A mesa da
  sala da equipe (`coo-team`) continua a executiva comum (sem a variante).
- **Cadeiras das suítes:** todas são `execChair`, com a cor do couro em `spec.color` (o construtor
  usa a cor do spec; sem cor, a variante de sempre, como na reunião geral): pretas
  (`EXEC_LEATHER_BLACK`) nas 6 laterais e na cabeceira da mesa privativa; marrons
  (`EXEC_LEATHER_BROWN`) na do dono e nas **duas cadeiras de visita na frente da mesa** (novas,
  presas à mesa, lugares `visitor` sentados de frente para o dono, grupo `{sala}-desk`; antes era
  um lugar de visita em pé). Lugares e presos da mesa privativa iguais aos de antes.
- **Casos:** CEO + supervisor = as duas suítes; só CEO = só a Diretoria (térreo sem suíte);
  só supervisor = só a suíte (1º andar sem Diretoria); nenhum = nenhuma.
- **CEO na simulação:** começa na mesa da Diretoria (1º andar). Reunião geral e controle do
  avatar funcionam pela escada (controlar o avatar leva a vista ao andar dele).
- **Reuniões do supervisor na suíte:** kickoff conduzido por quem é dono da cabeceira de uma mesa
  privativa numa sala `coo` (o supervisor) acontece lá quando todos os presentes cabem nos lugares
  livres dela: ele na cabeceira, os outros nos mais perto dela, sentados; feed "Reunião na sala de
  {nome}: {título}". Não cabendo (ou para qualquer outro condutor), sala de reunião geral como
  antes (feed "Reunião: {título}", quem conduz apresenta ao lado do telão). Reunião geral e
  treinamento nunca usam a suíte. Em reunião na suíte, recados ao supervisor esperam (regra de
  sempre).

### Largura fixa e igualação das faixas

- A suíte nunca alarga (antes a sobra da faixa norte esticava a Diretoria). Faixa norte menor:
  "Espaço colaborativo" com a sobra (>= 5 m; sem suíte, um nicho a partir de 1,6 m, como antes);
  sobra menor que 5 m com a suíte: espaço colaborativo de 5 m e a recepção absorve a diferença.
  Faixa sul menor: recepção (< 5 m) ou espaço colaborativo (>= 5 m), como antes. Setor nunca infla.
- A distribuição dos setores pelas faixas usa as larguras da planta antiga (Diretoria 5,5 + sala
  do COO no norte, reunião 7 no sul): nenhum setor troca de lado do corredor.
- Térreo, faixa norte | faixa sul (sem NOC e jogos), produção → agora (`layout.test.ts`):

| Composição | Produção | Agora |
|---|---|---|
| realista (19 + CEO) | ceo 10,5 · coo 5 · tec 8,3 · cliente 6,2 · suporte 5 \| recepção 9,4 · receita 6,2 · gov 3,8 · mkt 5 · reunião 7 · banheiros 3,6 | coo 10,5 · tec 8,3 · cliente 6,2 · suporte 5 · colaborativo 6,4 \| recepção 6 · receita 6,2 · gov 3,8 · mkt 5 · reunião 11,8 · banheiros 3,6 |
| tipo produção (19 + CEO) | ceo 10,5 · coo 5 · t 8,3 · s 5 · j 3,8 · m 5 \| recepção 6 · r 6,2 · c 6,2 · colaborativo 8,6 · reunião 7 · banheiros 3,6 | coo 10,5 · t 8,3 · s 5 · j 3,8 · m 5 · colaborativo 5 \| recepção 9,8 · r 6,2 · c 6,2 · reunião 11,8 · banheiros 3,6 |
| grande (36 + CEO) | ceo 10,5 · coo 7,1 · 6 setores \| recepção 6 · 5 setores · colaborativo 7,2 · reunião 7 · banheiros 3,6 | coo 10,5 · coo-team 5 · 6 setores · colaborativo 5 \| recepção 6,5 · 5 setores · reunião 16,6 · banheiros 3,6 |
| borda (2 supervisores) | ceo 10,5 · coo 11,9 · geral 5 \| recepção 6 · x 5 · colaborativo 5,8 · reunião 7 · banheiros 3,6 | coo 10,5 · coo-team 9,3 · geral 5 \| recepção 9,2 · x 5 · reunião 7 · banheiros 3,6 |
| só CEO | ceo 10,5 · colaborativo 6,1 \| … | colaborativo 16,6 \| … (Diretoria no 1º andar) |
| uma pessoa + CEO | ceo 11,6 · s1 5 \| … | s1 5 · colaborativo 11,6 \| … |
| vazia, sem CEO | — | iguais à produção |

  No tipo produção (supervisor sozinho, 18 colaboradores + supervisor) o prédio fica com a mesma
  largura e a suíte no mesmo retângulo exato da Diretoria de produção; na realista o prédio
  alarga 1,4 m (reunião maior) e a suíte continua na ponta oeste com 10,5 × 7.

### Reunião geral (`furnishMeeting`)

- Uma cadeira executiva (`execChair`) por colaborador do escritório (todos os não humanos,
  supervisores incluídos) nas duas laterais da mesa (`meetingSeats(n)` = n entre 8 e 32; ímpar =
  um lado com uma a menos, vaga na ponta leste, a mais longe da cabeceira), passo 0,8 m, presas à mesa (`attachedTo`),
  mais a cadeira executiva do CEO na cabeceira oeste (esquerda na vista padrão, grupo
  `MEETING_HEAD_GROUP` = `'meeting-head'`, `agentId` `CEO_ID`; sem CEO, lugar livre). Todos os
  lugares são `meeting`; `meetingHost` (quem apresenta num kickoff) fica em pé ao lado do telão,
  do lado do corredor, longe da cabeceira e da porta (que fica na ponta leste).
- A sala cresce em largura para caber a mesa: `meetingRoomWidth(seats)` = folga de 1,14 m da
  parede à cabeceira + 0,5 + mesa (`max(3,6, lado × 0,8 + 0,4)`) + 1,64 m até a parede do telão
  (mínimo 7 m, a sala de antes). 19 pessoas: 10 + 9, mesa 8,4 m, sala 11,8 m; 32+: mesa 13,2,
  sala 16,6. A reunião entra na igualação das faixas como qualquer sala.
- **Telão:** `tvScreen` na parede **oeste, atrás da cabeceira do CEO**, olhando para a mesa, com
  `size` = `meetingTvSize(parede)`: largura = parede livre − 1,2 m (5,65 m na parede de 7 m),
  base `MEETING_TV_BOTTOM` = 0,95 m (acima do encosto da cadeira da cabeceira, que fica na frente)
  e topo 0,1 m abaixo da parede interna de 2,5 m (altura 1,45 m). Motivo: é a parede do fundo na
  vista padrão (câmera a sudeste), então a tela fica de frente para a câmera com o CEO na frente
  dela (vídeos gravados da vista padrão). No modo "Corte" a câmera diagonal corta *todas* as
  paredes internas e esconde os itens presos a elas; por isso o telão (`isVideoWall`: TV com
  `size.h` maior que a padrão) não é "item da parede" no world: tem montantes e trilho até o piso,
  rentes à parede, e continua de pé e à vista com a parede no corte (como a parede-logo da
  recepção). O construtor de TV (`furniture.ts`) usa `size` (ou o padrão de `FURNITURE_SIZES`);
  a base é `tvMount(h)` (padrão 0,85; telão com o topo em `TV_TOP_MAX` = 2,4 m) e a textura é
  pedida na proporção da tela (`tex.tvScreen(título, aspect)` desenha a marca numa tela mais
  larga, sem esticar; até ~7:1). Na decoração continua preso na parede.
- Quadro branco na parede leste, de frente para a mesa (item de parede comum: some no corte).
- **Simulação:** reunião geral põe todo mundo sentado enquanto houver cadeira (CEO na cabeceira;
  anfitrião sem cadeira própria na cabeceira livre; os demais nas livres mais perto da
  cabeceira; só depois em pé); reunião menor (kickoff) usa os lugares mais perto da cabeceira.
- **Decoração:** a mesa da reunião geral move (leva as cadeiras e os lugares) mas não sai ("Mesa
  da reunião geral: dá para mover, não remover"); cadeiras "Acompanha a mesa"; cadeira executiva
  adicionada na sala de reunião vira lugar `meeting`.

## Heliponto

- **Planta (`layout.ts`, `furnishHelipad`):** sala `HELIPAD_ROOM` = `'helipad'` (kind `'rooftop'`,
  "Heliponto", piso `concrete`, `outdoor`, `level: 2`) logo a oeste do deque: `HELIPAD_W` = 14 m de
  largura e a profundidade toda do prédio. Guarda-corpo nas bordas norte e sul (bordas do prédio);
  a leste, o deque, com um portão (`DECK_GATE`, v 5,6–8,2 m) no guarda-corpo oeste dele (o trecho
  sul desse guarda-corpo é o último `railing` do deque: os ids dos outros não mudaram); a oeste, o
  resto da laje (luzes de chão na divisa, não andável). No centro, a área de pouso
  (`helipadMarking`, `HELIPAD_PAD` = 13 m: asfalto escuro, borda branca, círculo amarelo-ouro, H
  branco largo o bastante para as pernas aparecerem dos lados da fuselagem, luzes no perímetro
  verdes e brancas nos cantos), o helicóptero (`helicopter`) estacionado sobre o H com o nariz para
  o sul (de frente para a câmera padrão), a biruta (`windsock`) no canto noroeste e um par de
  conversa em pé (`standTalk`, grupo `talk-heli`) ao lado da cabine, entre o helicóptero e o portão.
- **Helicóptero (`furniture.ts`):** executivo bimotor de arte própria, ~12,8 m do nariz à cauda,
  rotor de 11 m, ~3,9 m de altura: fuselagem lisa por seções (superelipses interpoladas), pintura
  preta brilhante (material com verniz, uma malha com sombra), vidros fumê espelhados (para-brisa
  em duas metades, janelas do queixo, da cabine de comando, da porta corrediça e traseira),
  recortes das portas, filete ouro, carenagem dos motores com entradas de ar e escapamentos, cone
  de cauda, fenestron (carenagem com furo, ventilador de 10 pás e estatores), deriva com o Δ ouro
  da Thribus dos dois lados, estabilizador com placas nas pontas, esquis com travessas em arco,
  rotor de 5 pás parado com leve caimento e pontas ouro, luzes de navegação e anticolisão. Sem
  matrícula, sem logos de pessoas e sem nome ou marca de fabricante.
- **Luzes:** perímetro da área de pouso, navegação do helicóptero e topo da biruta numa malha por
  móvel com o material `signal` (cor por vértice), fraco de dia e aceso à noite
  (`setSignalNight`, chamado pelo `setNight` do world).
- **Navegação:** a pegada que bloqueia é só o corpo (`blockingFootprint`: 2,6 × 12,8 m; biruta
  0,3 × 0,3), não o disco do rotor. A grade da laje inclui o heliponto, ligado ao patamar pelo
  portão do deque.
- **Simulação:** conversa no par `talk-heli` como nos outros pontos de papo; o feed diz "batendo
  papo no heliponto".
- **Telhado (`world.ts`):** placas solares, condensadoras, jardineiras e o nome pintado evitam o
  heliponto como evitam o deque (salas da laje); o nome continua pintado no resto da laje. Rótulo
  da sala na borda sul (o helicóptero ocupa o centro).
- **Decoração:** helicóptero, área de pouso e biruta travados ("O heliponto é fixo"), fora do
  catálogo (rótulos Helicóptero, Área de pouso, Biruta). Nada do catálogo entra na área de pouso,
  nem tapete ou cadeira ("Na área de pouso do heliponto"); nas faixas fora dela vale o de sempre
  (só área externa etc.). Fechar o portão do deque é recusado ("Fecha o caminho da escada").

## Sub-setores, departamento e infra na sala de servidores

Organograma de dez/2026 (workspace interno): Tecnologia virou **Desenvolvimento** (Turing, Atlas)
com **QA · Testes** dentro (Deming); **Infra & Segurança** (Argos, Heimdall) senta na sala de
servidores; **Dados & BI** (Codd, Marina); **Comercial** (Estée + um vendedor por produto) com
**Produto** dentro (Drucker); **Suporte** com o Watson como hub e um suporte por produto (Talki,
BarberAI, Thribus Platform, Financeiro). Dados: `scripts/sql/organograma-2026-12-setores.sql`.

### Contrato

- `sectors.parent_sector_id` (migration `20261214_sector_parent.sql`): sub-setor de outro, mesmo
  workspace (FK composta), um nível só; apagar o pai solta o filho. `Sector.parentId` no front e
  `OfficeSector.parentId` no motor. Sem a coluna aplicada, tudo funciona sem sub-setores.

### Planta (`layout.ts`)

- **Sub-setor:** a sala vem logo a leste da sala do pai, na mesma faixa (pai e filhos contam juntos
  na distribuição norte/sul). A parede entre as duas é **vidro com porta** a ~0,75 m do corredor
  (`dividers`, `BandRoom.joinsPrev`); o filho usa o piso e a pintura do pai (parece uma sala só,
  dividida) e a própria cor de destaque. Cada sala mantém a porta para o corredor e o
  `roomBySector` próprio. Vira sala comum quando o pai não tem gente, não existe, é o setor do
  supervisor ou é ele mesmo sub-setor (neto), ou quando `parentId` aponta para si.
- **Departamento:** setor com sub-setor ganha sala grande, com pelo menos
  `DEPARTMENT_MIN_SEATS` (8) mesas; as vagas não têm lugar (ninguém senta nelas). Sala com outra
  colada a leste usa ilhas mesmo com uma pessoa (a sala de uma pessoa só põe poltrona e luminária
  na parede leste, onde ficaria a porta da divisória).
- **Desenvolvimento** entra no ambiente escuro da tecnologia (`DARK_SECTOR` com `desenvolv`).
- **Infra na sala de servidores:** o primeiro setor (pela ordem) com nome de infra/segurança
  (`NOC_SECTOR`: infra, seguran, sre, devops, servidor) e sem sub-setores não ganha sala: os
  membros sentam numa ilha no trecho que a sala de servidores ganha a leste
  (`nocDesksWidth(n)` = ilhas + 1,4 m; só esse trecho entra na distribuição das faixas).
  Rótulo e placa "Servidores · {setor}", destaque na cor do setor, `roomBySector[setor] = 'noc'`.
  Telão, console livre (`nocSeat`) e racks continuam na parte de sempre (`NOC_W`).

### Diretoria preta

- `FurnitureSpec.finish = 'black'` (`CEO_SUITE_FINISH`) em todos os móveis da Diretoria do CEO
  (mesa, cadeiras, estante, sofá, mesa de centro, luminária, mesa de reunião, armário); o couro das
  cadeiras da mesa vira preto. Tapetes, plantas, TV e placa ficam como estão. A suíte do supervisor
  não muda.
- Render: `buildFurniture` liga `GeoBuilder.tint` durante o móvel; `blackFinish` leva madeira,
  tecido, couro e metal a tons de preto (o claro fica um pouco mais claro, para a peça não virar
  mancha) e preserva dourado, verdes de planta e cores fortes (livros, objetos). Custo zero: é só
  a cor por vértice.

## Pré-visualização local

`office-preview.html` (raiz) + `src/components/office/preview.tsx`: monta o
`OfficeView` com dados sintéticos sem login/Supabase. `npm run dev` →
`http://localhost:3100/office-preview.html`. Não entra no build de produção. Sem
`userId`, o modo decoração salva no localStorage do navegador. O telão da sala de
servidores mostra um status fictício (prop `systemStatus`).
