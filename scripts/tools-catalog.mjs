// Regras do catálogo de ferramentas (sem disco nem banco): o que cada uma é, em que
// categoria nasce e como se bloqueia em cada motor.
import { canUse } from './skills-catalog.mjs';

const BUKOWISKI_ID = 'bukowiski-thribus';

const FILES = 'Arquivos e código';
const MAC = 'Terminal e Mac';
const WEB = 'Internet e navegador';
const MEDIA = 'Imagem, vídeo e design';
const TEAM = 'Equipe e agentes';
const PLAN = 'Agenda e tarefas';
const DATA = 'Dados e finanças';
const QUALITY = 'Análise e qualidade';
const BIZ = 'Comercial e atendimento';
const OTHER = 'Outras';

// [nome, descrição, categoria, essencial]
const CLAUDE = {
  Bash: ['Terminal', 'Roda comandos no Mac: scripts, APIs por curl, git, banco e servidores por SSH.', MAC, true],
  Read: ['Ler arquivo', 'Abre texto, imagem, PDF e notebook.', FILES, true],
  Edit: ['Editar arquivo', 'Troca um trecho de um arquivo existente.', FILES, true],
  Write: ['Criar arquivo', 'Grava um arquivo novo ou inteiro.', FILES, true],
  Grep: ['Buscar no conteúdo', 'Procura texto dentro dos arquivos.', FILES],
  Glob: ['Buscar por nome', 'Acha arquivos pelo nome ou padrão.', FILES],
  NotebookEdit: ['Editar notebook', 'Altera células de notebook Jupyter.', FILES],
  Skill: ['Usar skill', 'Abre e segue uma skill. Sem ela, nenhuma skill funciona no Claude.', TEAM, true],
  ToolSearch: ['Carregar ferramenta', 'Busca as ferramentas de conector só quando precisa delas.', TEAM, true],
  Task: ['Chamar especialista', 'Passa um pedaço do trabalho pra outro agente.', TEAM],
  SendMessage: ['Falar com agente', 'Continua a conversa com um agente já aberto.', TEAM],
  ListAgents: ['Ver agentes', 'Lista os agentes já abertos.', TEAM],
  Workflow: ['Orquestrar agentes', 'Roda vários agentes em etapas. Gasta bastante cota.', TEAM],
  WebSearch: ['Pesquisar na internet', 'Busca na web.', WEB],
  WebFetch: ['Ler página', 'Abre uma URL e extrai o conteúdo.', WEB],
  Artifact: ['Publicar página', 'Publica uma página no claude.ai, privada até ser compartilhada.', MEDIA],
  DesignSync: ['Claude Design', 'Sincroniza com o design system no claude.ai.', MEDIA],
  TaskCreate: ['Criar tarefa', 'Lista de tarefas da própria execução.', PLAN],
  TaskUpdate: ['Atualizar tarefa', 'Muda o estado de uma tarefa da execução.', PLAN],
  TaskList: ['Listar tarefas', 'Vê as tarefas da execução.', PLAN],
  TaskGet: ['Ver tarefa', 'Abre uma tarefa da execução.', PLAN],
  TaskOutput: ['Ler segundo plano', 'Lê a saída de um comando em segundo plano.', MAC],
  TaskStop: ['Parar segundo plano', 'Encerra um comando em segundo plano.', MAC],
  Monitor: ['Acompanhar processo', 'Espera um comando ou condição terminar.', MAC],
  CronCreate: ['Agendar', 'Agenda uma execução dentro da sessão.', PLAN],
  CronList: ['Ver agendados', 'Lista o que está agendado na sessão.', PLAN],
  CronDelete: ['Cancelar agendado', 'Remove um agendamento da sessão.', PLAN],
  ScheduleWakeup: ['Voltar depois', 'Marca a hora de retomar um trabalho em andamento.', PLAN],
  RemoteTrigger: ['Agendar na nuvem', 'Gerencia tarefas agendadas na nuvem da Anthropic.', PLAN],
  PushNotification: ['Notificar', 'Manda notificação pro celular ou computador.', PLAN],
  AskUserQuestion: ['Perguntar', 'Faz uma pergunta com opções.', TEAM],
  ReportFindings: ['Relatar revisão', 'Entrega os achados de uma revisão de código.', QUALITY],
  EnterWorktree: ['Abrir cópia isolada', 'Trabalha numa cópia separada do repositório.', FILES],
  ExitWorktree: ['Fechar cópia isolada', 'Volta pro repositório original.', FILES],
};
// O CLI anuncia `Task` e grava o passo como `Agent`: é a mesma.
const ALIAS = { Agent: 'Task' };
export const claudeTool = (name) => ALIAS[name] ?? name;

const GPT = {
  'gpt:terminal': ['Terminal', 'Roda comandos na pasta da conversa, sem rede e sem credencial.', MAC, { features: { shell_tool: false, unified_exec: false } }, true],
  'gpt:web': ['Pesquisar na internet', 'Busca e lê páginas pela ferramenta da OpenAI.', WEB, { web_search: 'disabled' }],
  'gpt:imagem': ['Gerar imagem', 'Cria e edita imagem com o modelo da OpenAI.', MEDIA, { features: { image_generation: false } }],
  'gpt:ver-imagem': ['Ver imagem', 'Abre uma imagem da pasta pra analisar.', MEDIA, { features: { view_image: false } }],
  'gpt:apps': ['Apps do ChatGPT', 'Pages, Sites, áudio, vídeo, automações e os outros apps da conta ChatGPT.', OTHER, { features: { apps: false } }],
  'gpt:editar': ['Editar arquivo', 'Altera arquivos da pasta da conversa.', FILES, null, true],
  'gpt:agentes': ['Chamar agentes', 'Divide o trabalho com outros agentes GPT.', TEAM, null],
};

const MCP = {
  rea: ['Engenharia reversa (REA)', 'Analisa aplicativos, binários e sites por dentro.', 'claude', QUALITY],
  'chrome-devtools': ['Chrome', 'Navega, clica, preenche e tira print num Chrome controlado.', 'claude', WEB],
  freefall: ['Controle da tela (Freefall)', 'Opera os aplicativos do Mac. Só o Bukowiski recebe, e só na sua conta.', 'bukowiski', MAC],
  gpt: ['Pedir ajuda ao GPT', 'O Claude passa uma tarefa pro GPT no meio do trabalho: imagem ou segunda opinião.', 'bukowiski', TEAM],
  'banco-mcp': ['Banco (MCP)', 'Conector bancário do Bukowiski.', 'bukowiski', DATA],
};
/** `where`: 'ponte' chega a todos; 'bukowiski' só é carregado pra ele; 'app' só existe no app Claude do Charles. */
export function mcpTool(server, where = 'ponte') {
  const [name, description, origin, category] = MCP[server] ?? [server, `Conector ${server}.`, 'claude', categoryOf(server)];
  return { key: `mcp:${server}`, name, description, origin, category, kind: where === 'app' ? 'app' : 'conector', controllable: where !== 'app', essential: false, ...(where === 'bukowiski' && { access_restricted: true, access_agent_ids: [BUKOWISKI_ID] }) };
}

/** App conectado pela plataforma: nasce só com o Bukowiski, porque abre uma conta sua. */
const OWN = { kind: 'conector', controllable: true, essential: false, access_restricted: true, access_agent_ids: [BUKOWISKI_ID] };
export const connectedTool = ({ key, name, description, category }) => (
  { key: `mcp:${key}`, name, description, category, origin: 'bukowiski', ...OWN });
// Já vêm com o ChatGPT, sem conta de fora: seguem com o liga/desliga de "Apps do ChatGPT".
const GPT_SITES = 'connector_20205bf7d4e99a89d7154bb849718324';
const GPT_BUILT_IN = [GPT_SITES, ...['pages', 'audiogen', 'video_tool', 'automations', 'codex_document_control', 'plugin_management', 'chatgpt_pets', 'safety_settings', 'hotline'].map((n) => `connector_openai_${n}`)];
const builtIn = (id) => id === GPT_SITES || id.startsWith('connector_openai_');
export const gptAppTools = (apps) => apps.filter((a) => !builtIn(a.id.slice(4))).map(({ id, name, description, category }) => (
  { key: `gptapp:${id.slice(4)}`, name, description, category, origin: 'chatgpt', ...OWN }));

export function nativeTools(seen = []) {
  const names = new Set([...Object.keys(CLAUDE), ...seen.filter((n) => !n.startsWith('mcp__')).map(claudeTool)]);
  return [
    ...[...names].map((n) => {
      const [name, description, category, essential = false] = CLAUDE[n] ?? [n, 'Ferramenta nativa do Claude Code.', OTHER];
      return { key: `claude:${n}`, name, description, category, essential, origin: 'claude', kind: 'nativa', controllable: true };
    }),
    ...Object.entries(GPT).map(([key, [name, description, category, off, essential = false]]) => (
      { key, name, description, category, essential, origin: 'chatgpt', kind: 'nativa', controllable: Boolean(off) })),
  ];
}

const GUESS = [
  [MEDIA, /figma|canva|higgs|design|image|three\.?js|video|v[ií]deo|ig-assets/i],
  [DATA, /banco|bank|stripe|asaas|\bbi\b|power|ixc|contab|auditoria-mensal|insight|dados/i],
  [BIZ, /proposal|proposta|objection|obje[cç]|crm|lead|meeting|reuni|cat[aá]logo|maps/i],
  [WEB, /browser|chrome|navega|web|vercel|netlify|tunnel|deploy|vpn/i],
  [PLAN, /calend|agenda|schedule/i],
  [QUALITY, /review|audit|security|test|regression|migration|watchdog/i],
  [TEAM, /coordinator|orquestr|n8n|gmail|mail|slack/i],
  [FILES, /feature|code|explor|docs?|drive|cad|sync|prompt/i],
];
export const categoryOf = (text) => GUESS.find(([, re]) => re.test(text))?.[0] ?? OTHER;

// ─── Bloqueio por execução ──────────────────────────────────────────────────
const blocked = (tools, agent) => tools.filter((t) => t.controllable && (!t.enabled || (agent && !canUse(t, agent))));

/** Regras `permissions.deny` do Claude Code pra este colaborador. Sem colaborador, só o que está desligado. */
export const claudeDeny = (tools, agent) => blocked(tools, agent).flatMap(({ key }) => {
  const [type, name] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
  if (type === 'claude') return [name, ...Object.keys(ALIAS).filter((a) => ALIAS[a] === name)];
  if (type === 'mcp') return [`mcp__${name.replace(/[^\w-]/g, '_')}`];
  if (type === 'agent') return [`Agent(${name})`];
  return [];
}).sort();

/** Conectores que este colaborador pode usar agora. */
export const openConnectors = (tools, agent) => {
  const off = new Set(blocked(tools, agent));
  return new Set(tools.filter((t) => t.key.startsWith('mcp:') && !off.has(t)).map((t) => t.key.slice(4)));
};

/** Configuração do Codex que tira as ferramentas bloqueadas desta execução. */
export function gptOff(tools, agent) {
  const off = new Set(blocked(tools, agent));
  const apps = [...GPT_BUILT_IN, ...tools.filter((t) => t.key.startsWith('gptapp:') && !off.has(t)).map((t) => t.key.slice(7))];
  // App recém-conectado no ChatGPT fica fechado até entrar no catálogo com o acesso definido.
  const config = { apps: { _default: { enabled: false }, ...Object.fromEntries(apps.map((id) => [id, { enabled: true }])) } };
  for (const { key } of blocked(tools, agent)) {
    const { features, ...rest } = GPT[key]?.[3] ?? {};
    Object.assign(config, rest);
    if (features) config.features = { ...config.features, ...features };
  }
  return config;
}

/**
 * Soma os apps conectados à configuração do Codex. Só leitura fica sem nenhum: app no GPT aprova
 * sozinho e não passa pela trava do plano (plan-gate.mjs), que é do claude.
 */
export const withGptApps = (config, { noApps, apps }) => ({
  ...config, ...(noApps ? { apps: { _default: { enabled: false } } } : apps && { mcp_servers: apps.codex }),
});
