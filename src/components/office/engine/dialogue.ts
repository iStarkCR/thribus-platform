/**
 * Banco de falas PT-BR do Escritório 3D: conversa paralela, comentários solo e
 * falas de trabalho parametrizadas. Módulo puro — sem three, sem DOM.
 *
 * Threads: falas alternadas, índice par = quem puxou o assunto (speaker 0),
 * ímpar = o colega (speaker 1). `{b}` só aparece em fala par (0 chama o 1 pelo
 * nome) e `{a}` só em fala ímpar.
 */
import type { DialogueApi, DialogueLine, Persona, Rng, SectorTopic, SoloPlace } from './types';

type Thread = readonly string[];
type Topic = Exclude<SectorTopic, 'general'>;

export const GENERIC_THREADS: readonly Thread[] = [
  [
    'Esse café de hoje ficou mais forte, né?',
    'Bem mais. Acho que trocaram o pó.',
    'Não reclamo. Acordou até a minha planilha.',
    'Vou pegar o segundo antes que acabe.',
  ],
  [
    'E aí, {b}, como foi o fim de semana?',
    'Tranquilo. Dormi bastante e arrumei a casa.',
    'Às vezes é tudo que a gente precisa.',
    'E o seu, {a}?',
    'Fui num café novo no centro. Recomendo.',
  ],
  [
    'Começou a série que eu te indiquei?',
    'Vi três episódios ontem. Não consegui parar.',
    'Espera chegar no quinto. Muda tudo.',
    'Sem spoiler, por favor!',
  ],
  [
    'Voltei pra academia essa semana.',
    'Boa! Como está o corpo?',
    'Dolorido. Subir escada virou um desafio.',
    'Os primeiros dias são assim. Depois melhora.',
    'Tomara. Hoje tem treino de perna de novo.',
  ],
  [
    'Que calor hoje, hein?',
    'Nem fala. Ainda bem que o ar daqui funciona.',
    'Lá em casa o ventilador não dá conta.',
    'Fica até mais tarde aqui, então.',
  ],
  [
    'Viu a chuva que caiu de madrugada?',
    'Acordei com o barulho. Foi forte.',
    'Pelo menos refrescou um pouco.',
    'Só esqueci o guarda-chuva, como sempre.',
  ],
  [
    '{b}, já pensou no almoço?',
    'Pensei naquele lugar de comida caseira.',
    'O do prato do dia? Fechado.',
    'Meio-dia e meia, antes de lotar.',
  ],
  [
    'Montei uma playlist nova pra focar.',
    'Instrumental?',
    'Quase toda. Umas músicas calmas de piano.',
    'Me manda o link, a minha já cansou.',
  ],
  [
    'Estou planejando uma viagem pro fim do ano.',
    'Que legal! Praia ou serra?',
    'Serra. Quero frio, fondue e silêncio.',
    'Parece perfeito. Tira bastante foto.',
  ],
  [
    'Meu cachorro aprendeu a abrir a porta da cozinha.',
    'Sério? Que esperto.',
    'Esperto demais. Sumiu meio pacote de biscoito.',
    'Ha! Vai ter que trocar a maçaneta.',
  ],
  [
    'Terminei aquele livro sobre hábitos.',
    'E aí, vale a pena?',
    'Vale. Comecei a anotar uma coisa boa por dia.',
    'Gostei da ideia. Me empresta depois?',
    'Claro, trago amanhã.',
  ],
  [
    'Que trânsito foi esse hoje cedo?',
    'Acho que teve obra na avenida principal.',
    'Levei quase uma hora pra chegar.',
    'Amanhã vou tentar sair mais cedo.',
  ],
  [
    'Fiz um bolo de cenoura ontem.',
    'Com cobertura de chocolate?',
    'Claro. Sem cobertura nem conta.',
    'E cadê o pedaço do time, {a}?',
    'Amanhã eu trago, prometo.',
  ],
  [
    'Você prefere trabalhar daqui ou de casa?',
    'Daqui. Em casa eu acabo indo pra geladeira.',
    'Eu também. E aqui o café é melhor.',
    'E tem companhia pra conversar.',
  ],
  [
    'Sabia que tem aniversário no time essa semana?',
    'Não sabia! Vamos fazer alguma coisa?',
    'Pensei num bolo no fim da tarde.',
    'Conta comigo. Eu cuido do cartão.',
  ],
  [
    'Alguém regou a samambaia da janela?',
    'Reguei ontem. Ela está bem mais verde.',
    'Achei que ela não ia resistir.',
    'Só precisava de atenção e um pouco de sol.',
  ],
  [
    'Gostou da cadeira nova, {b}?',
    'Demais. Minhas costas agradecem.',
    'A minha ainda estou ajustando a altura.',
    'Tem uma alavanca embaixo do assento, do lado direito.',
  ],
  [
    'O que você está ouvindo aí?',
    'Um jazz bem tranquilo. Ajuda a concentrar.',
    'Eu vou de lo-fi quando preciso focar.',
    'Também funciona. O importante é não ter letra.',
  ],
  [
    'Ouvi um podcast ótimo sobre produtividade.',
    'Qual era o assunto?',
    'Blocos de foco de 50 minutos com pausa curta.',
    'Vou testar. Hoje mesmo, inclusive.',
  ],
  [
    'Vou correr minha primeira prova de 5 km.',
    'Que demais! Está treinando há quanto tempo?',
    'Uns dois meses. Três vezes por semana.',
    'Vai tirar de letra. Depois me conta o tempo.',
  ],
  [
    'Comecei aula de espanhol à noite.',
    'Que legal. Online?',
    'Sim, meia hora por dia, sem falta.',
    'Constância é tudo. Boa sorte!',
  ],
  [
    'Assistiu algum filme bom esses dias?',
    'Vi uma animação linda no domingo.',
    'Animação é sempre uma boa aposta.',
    'Essa fez metade da sala chorar.',
    'Então já está na minha lista.',
  ],
  [
    'Vai ter churrasco no sábado lá em casa.',
    'Opa! Precisa levar alguma coisa?',
    'Só a boa vontade. E talvez uma sobremesa.',
    'Fechado, levo um pudim.',
  ],
  [
    'Fui à praia no domingo.',
    'E a água, estava boa?',
    'Gelada, mas o mar estava calmo.',
    'Que inveja. Faz tempo que não vou.',
  ],
  [
    'Fiz maratona de série no fim de semana.',
    'Quantos episódios?',
    'Melhor não contar. Foi uma temporada inteira.',
    'Eu já fiz pior. Sem julgamentos.',
  ],
  [
    'Viu o jogo de ontem?',
    'Só o segundo tempo. Que final, hein?',
    'Gol nos acréscimos. Não acreditei.',
    'Eu pulei do sofá. O vizinho deve ter ouvido.',
  ],
  [
    'Alguém trouxe pão de queijo hoje.',
    'Onde? Preciso saber, {a}.',
    'Na bancada da copa. Ainda está quentinho.',
    'Já volto.',
  ],
  [
    'Vim de bicicleta hoje.',
    'Sério? É longe?',
    'Uns 6 km. Tem ciclovia quase o caminho todo.',
    'Assim você me anima a tentar também.',
  ],
  [
    'Testei uma receita de risoto ontem.',
    'Deu certo?',
    'Ficou ótimo. Mexi vinte minutos sem parar.',
    'Risoto é paciência pura.',
  ],
  [
    'Organizei meu armário no fim de semana.',
    'Daqueles mutirões que dá vontade de doar tudo?',
    'Exatamente. Separei três sacolas pra doação.',
    'Que bom. A casa fica até mais leve.',
  ],
  [
    'Dormi muito bem essa noite.',
    'Qual o segredo?',
    'Larguei o celular uma hora antes de deitar.',
    'Difícil, mas vou tentar.',
  ],
  [
    'Plantei manjericão na varanda.',
    'Já está crescendo?',
    'Brotou ontem. Fiquei mais feliz do que esperava.',
    'Pequenas vitórias, {a}.',
  ],
  [
    'Vai ter show de jazz no parque no domingo.',
    'É gratuito?',
    'É, a partir das cinco da tarde.',
    'Vamos? Eu levo a canga.',
  ],
  [
    'Comecei a fotografar o pôr do sol daqui.',
    'Da janela do lounge?',
    'Do terraço. A luz fica dourada lá pelas seis.',
    'Depois me mostra as fotos, {a}.',
  ],
  [
    'Terminei um curso online de desenho.',
    'Que legal! Desenha o quê?',
    'Plantas e xícaras de café, por enquanto.',
    'Combina com o escritório.',
  ],
  [
    'Passei na feira hoje cedo.',
    'Tinha morango?',
    'Tinha, e estava bem docinho.',
    'Amanhã eu passo lá também.',
  ],
];

export const TOPIC_THREADS: Readonly<Record<Topic, readonly Thread[]>> = {
  tech: [
    [
      'Alguém vai fazer deploy na sexta?',
      'Só se for algo pequeno e com rollback pronto.',
      'Sábio. Deixa o grande pra segunda.',
      'Sexta é dia de monitorar, não de arriscar.',
    ],
    [
      'Achei um bug que só acontece em produção.',
      'Clássico. Já olhou as variáveis de ambiente?',
      'Era isso. Um timeout diferente no servidor.',
      'Coloca no checklist de deploy, {a}.',
    ],
    [
      '{b}, consegue revisar meu PR depois do café?',
      'Consigo. É muito grande?',
      'Umas 200 linhas, mas metade é teste.',
      'Então é tranquilo. Te dou retorno em meia hora.',
    ],
    [
      'O tempo de resposta caiu pela metade.',
      'Foi o cache novo?',
      'Foi. Só precisei acertar a invalidação.',
      'A parte difícil é sempre a invalidação.',
    ],
    [
      'Hoje é dia de refatorar aquele módulo antigo.',
      'Coragem. Precisa de reforço de café?',
      'Preciso. E de testes antes de mexer.',
      'Escreve os testes primeiro e vai tranquilo.',
    ],
    [
      'A cobertura de testes passou de 80%.',
      'Boa! Quem fechou os que faltavam?',
      'Fizemos juntos ontem à tarde.',
      'Agora dá pra refatorar sem medo.',
    ],
    [
      'O alerta de madrugada era falso positivo.',
      'Ainda bem. Ajustou o limite?',
      'Ajustei. Agora só dispara depois de 5 minutos.',
      'Perfeito. Menos barulho, mais sinal.',
    ],
    [
      'Terminei a automação que gera os relatórios.',
      'Quanto tempo economiza?',
      'Umas duas horas por semana do time.',
      'Isso merece um café comemorativo.',
    ],
  ],
  revenue: [
    [
      'Como estamos na meta do mês?',
      'Batemos 70% e ainda faltam duas semanas.',
      'Ritmo bom. Dá pra passar dos 100%.',
      'Se o funil continuar assim, dá sim.',
    ],
    [
      'Enviei a proposta agora há pouco.',
      'Ficou com quantas páginas?',
      'Quatro. Problema, solução, valor e próximo passo.',
      'Enxuta do jeito certo. Agora é aguardar.',
    ],
    [
      '{b}, chegou um lead bem quente pelo site.',
      'Já marcou conversa?',
      'Amanhã às dez. Já sabe o que quer.',
      'Melhor tipo de reunião. Boa sorte, {a}.',
    ],
    [
      'Lembrei de um follow-up que ficou pra trás.',
      'Manda hoje ainda. Antes tarde do que nunca.',
      'Vou mandar com um resumo do que conversamos.',
      'Isso. Facilita a decisão do outro lado.',
    ],
    [
      'Fechamos o contrato que estava em negociação!',
      'Que notícia boa! Quanto tempo levou?',
      'Três semanas, duas reuniões e muita paciência.',
      'Valeu cada minuto. Parabéns, {a}.',
    ],
    [
      'Atualizei a previsão do trimestre.',
      'Subiu ou caiu?',
      'Subiu um pouco com os fechamentos da semana.',
      'Ótimo. Leva isso pra reunião de segunda.',
    ],
    [
      'O cliente achou o preço alto.',
      'Mostrou o retorno em números?',
      'Ainda não. Vou montar o antes e depois.',
      'Com número na mesa, a conversa muda.',
    ],
  ],
  marketing: [
    [
      'O reel de ontem passou de mil visualizações.',
      'Sério? Qual foi o gancho?',
      'Os três primeiros segundos com a pergunta certa.',
      'Gancho bom é meio caminho andado.',
    ],
    [
      'A campanha nova sobe na segunda.',
      'Já está tudo aprovado?',
      'Falta só revisar as peças de anúncio.',
      'Me manda que eu olho ainda hoje.',
    ],
    [
      '{b}, me ajuda com uma copy curta?',
      'Claro. Qual é a ideia central?',
      'Mostrar economia de tempo sem exagero.',
      'Então começa pelo número. Número convence.',
    ],
    [
      'Ajustei a paleta dos posts pro verde da marca.',
      'Ficou bem mais elegante.',
      'E combina com o creme do fundo.',
      'Consistência visual faz diferença.',
    ],
    [
      'Fechei o calendário editorial do mês.',
      'Quantos posts por semana?',
      'Três no feed e stories todo dia.',
      'Ritmo bom, dá pra manter.',
    ],
    [
      'O engajamento subiu depois que mudamos o horário.',
      'Postando mais cedo?',
      'Às oito da manhã. O público está acordando.',
      'Faz sentido. Vamos manter e medir.',
    ],
    [
      'Fiz três versões da capa do vídeo.',
      'Me mostra. Gosto de escolher capa.',
      'Uma clara, uma escura e uma com foto.',
      'A clara. Destaca melhor o título.',
    ],
  ],
  client: [
    [
      'Recebemos um elogio de cliente agora cedo.',
      'Que bom! Sobre o quê?',
      'A agilidade no atendimento da semana passada.',
      'Vou compartilhar com o time todo.',
    ],
    [
      'O NPS do mês saiu.',
      'E aí, como ficou?',
      'Subiu oito pontos em relação ao anterior.',
      'Excelente. O onboarding novo ajudou.',
    ],
    [
      '{b}, como foi o onboarding do cliente novo?',
      'Tranquilo. Já configuraram tudo.',
      'Ótimo sinal. A primeira semana é decisiva.',
      'Vou acompanhar de perto até sexta.',
    ],
    [
      'Aquele ticket antigo foi resolvido.',
      'O da integração?',
      'Esse. O cliente mandou agradecimento.',
      'Que alívio. Estava aberto há semanas.',
    ],
    [
      'Juntei os feedbacks da última pesquisa.',
      'Algum tema se repete?',
      'Pedem mais relatórios e menos cliques.',
      'Bom insumo pro próximo ciclo.',
    ],
    [
      'O cliente renovou por mais um ano.',
      'Que ótimo! Sem negociação difícil?',
      'Nada. Disse que não imagina voltar atrás.',
      'Esse é o melhor indicador que existe.',
    ],
  ],
  support: [
    [
      'Zeramos a fila de chamados!',
      'Antes do almoço? Recorde.',
      'O artigo novo da base ajudou muito.',
      'Menos chamado repetido, mais tempo pro resto.',
    ],
    [
      'Peguei um chamado difícil hoje.',
      'Precisa de ajuda?',
      'Talvez. É um erro que não consigo reproduzir.',
      'Pede um print e o passo a passo, {a}.',
    ],
    [
      'Atualizei três artigos da base de conhecimento.',
      'Os de configuração inicial?',
      'Esses. Coloquei imagem em cada passo.',
      'Vai reduzir bastante as dúvidas.',
    ],
    [
      'O tempo médio de resposta caiu pra 4 minutos.',
      'Que diferença! Era quanto antes?',
      'Quase 15. A triagem automática ajudou muito.',
      'Isso merece aparecer no relatório.',
    ],
    [
      '{b}, o cliente agradeceu a paciência no chamado.',
      'Aquele que levou o dia todo?',
      'Esse. No fim ficou tudo claro pra ele.',
      'Paciência é metade do suporte.',
    ],
    [
      'Criei respostas prontas pras dúvidas comuns.',
      'Pode compartilhar comigo?',
      'Já estão na pasta do time.',
      'Perfeito. Vou usar ainda hoje.',
    ],
    [
      'Analisei os chamados da semana.',
      'Qual foi o assunto mais comum?',
      'Recuperação de senha, de longe.',
      'Vale um tutorial curto em vídeo.',
    ],
  ],
  governance: [
    [
      'Revisei o contrato novo de prestação de serviço.',
      'Algum ponto de atenção?',
      'O prazo de rescisão estava curto demais.',
      'Bom pegar isso antes da assinatura.',
    ],
    [
      'Atualizamos o registro de tratamento de dados.',
      'Pra ficar em dia com a LGPD?',
      'Isso. Mapeamos cada base e a finalidade.',
      'Trabalho chato, mas essencial.',
    ],
    [
      '{b}, pode olhar uma cláusula comigo?',
      'Claro. Qual é a dúvida?',
      'A de confidencialidade está ampla demais.',
      'Vamos delimitar prazo e escopo.',
    ],
    [
      'A auditoria interna começa semana que vem.',
      'Os documentos estão organizados?',
      'Quase todos. Falta a pasta de fornecedores.',
      'Te ajudo com isso amanhã cedo.',
    ],
    [
      'Fechei a conciliação do mês.',
      'Bateu tudo?',
      'Bateu, depois de achar uma nota duplicada.',
      'Ainda bem que você revisou linha a linha.',
    ],
    [
      'Publicamos a nova política de acesso.',
      'Com treinamento pro time?',
      'Sim, um vídeo de dez minutos.',
      'Curto e direto. Assim todo mundo assiste.',
    ],
  ],
  management: [
    [
      'Quais são as três prioridades da semana?',
      'Entregas do cliente, contratação e relatório.',
      'Nessa ordem?',
      'Nessa ordem. O resto pode esperar.',
    ],
    [
      'Revisei os OKRs do trimestre.',
      'Algum objetivo em risco?',
      'Um deles. Vamos precisar ajustar a rota.',
      'Melhor ajustar agora do que explicar depois.',
    ],
    [
      '{b}, precisamos alinhar o time na segunda.',
      'Sobre as novas demandas?',
      'Isso. Quero todo mundo com o mesmo contexto.',
      'Preparo uma pauta curta ainda hoje.',
    ],
    [
      'Tive uma conversa ótima de acompanhamento hoje.',
      'Com quem do time?',
      'Com um dos novos. Está evoluindo rápido.',
      'Bom sinal. Reconhece isso em público.',
    ],
    [
      'Os indicadores da semana estão no painel.',
      'Algum destaque?',
      'Entregas no prazo subiram pra 92%.',
      'Excelente. O time está afinado.',
    ],
    [
      'Vamos fechar o planejamento do próximo mês?',
      'Vamos. Começo pela capacidade do time.',
      'E eu pelas demandas já confirmadas.',
      'Juntamos tudo no fim da tarde.',
    ],
  ],
};

export const SOLO_LINES: Readonly<Record<SoloPlace, readonly string[]>> = {
  coffee: [
    'Esse cheiro de café já melhora o dia.',
    'Mais um café e eu fecho a pauta.',
    'Café passado na hora é outra coisa.',
    'Só um cafezinho rápido.',
    'Hora de recarregar as energias.',
    'Preciso lembrar de trazer minha caneca.',
  ],
  sofa: [
    'Cinco minutinhos de pausa.',
    'Esse sofá é perigoso de tão confortável.',
    'Pausa curta, cabeça fresca.',
    'Deixa eu organizar as ideias aqui.',
    'Nada como desacelerar um pouco.',
  ],
  window: [
    'Que vista bonita hoje.',
    'O céu está limpo, dá pra ver longe.',
    'Olhar pra longe descansa a vista.',
    'Parece que vai chover mais tarde.',
    'Um minuto de luz natural.',
  ],
  terrace: [
    'Ar fresco ajuda a pensar.',
    'Esse terraço é o melhor lugar do prédio.',
    'As plantas estão lindas hoje.',
    'Um respiro antes da próxima tarefa.',
    'Que brisa agradável.',
  ],
  water: [
    'Hidratação em dia.',
    'Meta de dois litros hoje.',
    'Água gelada, perfeito.',
    'Lembrete: beber mais água.',
    "Um copo d'água e de volta.",
  ],
  desk: [
    'Vamos organizar a lista de hoje.',
    'Deixa eu revisar meus pendentes.',
    'Caixa de entrada quase zerada.',
    'Hora de focar.',
    'Bom momento pra documentar isso.',
    'Anotando pra não esquecer.',
  ],
};

export const DESK_TOPIC_LINES: Readonly<Record<Topic, readonly string[]>> = {
  tech: ['Esse teste precisa passar.', 'Vou dar uma olhada nos logs.', 'Hora de revisar aquele PR.'],
  revenue: ['Deixa eu atualizar o funil.', 'Preciso mandar aquele follow-up.', 'Revisando a proposta mais uma vez.'],
  marketing: ['Essa copy pode ficar mais curta.', 'Vou ajustar o calendário de posts.', 'Esse criativo ficou bom.'],
  client: ['Vou responder esse cliente agora.', 'Checando a satisfação da semana.', 'Anotando esse feedback.'],
  support: ['Próximo chamado da fila.', 'Esse artigo da base precisa de ajuste.', 'Mais um ticket resolvido.'],
  governance: ['Relendo essa cláusula com calma.', 'Conferindo os prazos do contrato.', 'Documentação em dia.'],
  management: ['Revisando as prioridades do time.', 'Vou checar o painel de indicadores.', 'Preparando a pauta de amanhã.'],
};

// ─── Mapeamento setor → tópico ───────────────────────────────────────────────

interface TopicRule {
  topic: Topic;
  /** Token inteiro (siglas curtas: "bi" não pode casar com "ambiente"). */
  exact: readonly string[];
  /** Início de token (cobre plural/flexões: "vendas", "financeiro"). */
  prefix: readonly string[];
}

// A ordem define a prioridade quando um texto casa com mais de um tópico.
const TOPIC_RULES: readonly TopicRule[] = [
  {
    topic: 'tech',
    exact: ['dev', 'devs', 'devops', 'sre', 'bi', 'n8n', 'pm', 'qa'],
    prefix: ['tecnolog', 'develop', 'desenvolv', 'engenh', 'infra', 'dados', 'automac', 'produto', 'seguranc'],
  },
  {
    topic: 'revenue',
    exact: ['sdr'],
    prefix: ['receita', 'vend', 'comercia', 'financ', 'crescimento'],
  },
  {
    topic: 'marketing',
    exact: ['mkt'],
    prefix: ['marketing', 'design', 'copy', 'criativ'],
  },
  {
    topic: 'client',
    exact: ['cs'],
    prefix: ['cliente', 'atendiment', 'customer', 'recepc', 'insight'],
  },
  {
    topic: 'support',
    exact: ['sac'],
    prefix: ['suporte', 'analise'],
  },
  {
    topic: 'governance',
    exact: [],
    prefix: ['juridic', 'governanc', 'contab', 'compliance'],
  },
  {
    topic: 'management',
    exact: ['coo', 'ceo'],
    prefix: ['gest', 'diretori'],
  },
];

function tokens(s: string): string[] {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function topicOf(text: string): SectorTopic {
  const toks = tokens(text);
  for (const rule of TOPIC_RULES) {
    const hit = toks.some((t) => rule.exact.includes(t) || rule.prefix.some((p) => t.startsWith(p)));
    if (hit) return rule.topic;
  }
  return 'general';
}

// ─── Utilidades ──────────────────────────────────────────────────────────────

function pick<T>(list: readonly T[], rng: Rng): T {
  const i = Math.floor(rng() * list.length);
  return list[Math.min(list.length - 1, Math.max(0, i))];
}

/** Na conversa a gente chama o colega pelo primeiro nome. */
function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

const q = (title: string): string => `“${title}”`;

// ─── Falas de trabalho ───────────────────────────────────────────────────────

const DELEGATE: ReadonlyArray<(to: string, t: string) => string> = [
  (to, t) => `${to}, pode assumir ${q(t)}?`,
  (to, t) => `${to}, preciso da sua ajuda com ${q(t)}.`,
  (to, t) => `${to}, essa é com você: ${q(t)}.`,
  (to, t) => `${to}, te passei ${q(t)}. Qualquer dúvida, me chama.`,
  (to, t) => `${to}, consegue tocar ${q(t)} hoje?`,
];

const ACCEPT: ReadonlyArray<(from: string) => string> = [
  (from) => `Pode deixar, ${from}.`,
  (from) => `Combinado, ${from}. Já começo.`,
  (from) => `Fechado, ${from}. Te aviso quando terminar.`,
  (from) => `Deixa comigo, ${from}.`,
  (from) => `Certo, ${from}. Vou priorizar.`,
];

const HANDOFF: ReadonlyArray<(to: string, t: string) => string> = [
  (to, t) => `${to}, terminei ${q(t)}. Segue pra você.`,
  (to, t) => `${to}, finalizei ${q(t)}. Pode seguir daí.`,
  (to, t) => `${to}, deixei ${q(t)} com você. Está tudo documentado.`,
  (to, t) => `${to}, entreguei ${q(t)}. Sua vez.`,
];

const THANKS: ReadonlyArray<(from: string) => string> = [
  (from) => `Valeu, ${from}! Vou dar sequência.`,
  (from) => `Agradeço, ${from}. Já pego daqui.`,
  (from) => `Recebido, ${from}. Sigo com a próxima etapa.`,
  (from) => `Perfeito, ${from}. Assumo a partir daqui.`,
];

const ESCALATE: ReadonlyArray<(sup: string, t: string) => string> = [
  (sup, t) => `${sup}, travei em ${q(t)}. Pode me ajudar?`,
  (sup, t) => `${sup}, preciso de uma mão com ${q(t)}.`,
  (sup, t) => `${sup}, deu erro em ${q(t)}. Pode dar uma olhada?`,
  (sup, t) => `${sup}, ${q(t)} emperrou. Como seguimos?`,
];

const REASSURE: ReadonlyArray<(name: string) => string> = [
  (name) => `Deixa comigo, ${name}.`,
  (name) => `Vamos olhar juntos, ${name}.`,
  (name) => `Tranquilo, ${name}. A gente resolve.`,
  (name) => `Já vejo isso, ${name}. Pode seguir com o resto.`,
];

const DONE: ReadonlyArray<(t: string) => string> = [
  (t) => `Concluí ${q(t)}.`,
  (t) => `Pronto: ${q(t)} entregue.`,
  (t) => `Mais uma entrega: ${q(t)}.`,
  (t) => `Feito: ${q(t)}.`,
  (t) => `${q(t)} entregue. Próxima!`,
];

const STARTED: ReadonlyArray<(t: string) => string> = [
  (t) => `Começando ${q(t)}.`,
  (t) => `Mãos à obra: ${q(t)}.`,
  (t) => `Vamos lá: ${q(t)}.`,
  (t) => `Iniciando ${q(t)}.`,
];

const WAITING: ReadonlyArray<(t: string) => string> = [
  (t) => `Aguardando aprovação: ${t}`,
  (t) => `Esperando retorno sobre ${q(t)}.`,
  (t) => `${q(t)} aguarda aprovação.`,
  (t) => `Aguardando um ok em ${q(t)}.`,
];

const WORKING: ReadonlyArray<(t: string) => string> = [
  (t) => `Trabalhando em: ${t}`,
  (t) => `Foco total em: ${t}`,
  (t) => `Avançando em ${q(t)}.`,
  (t) => `Quase lá com ${q(t)}.`,
  (t) => `Mais uma etapa de ${q(t)}.`,
];

const KICKOFF_OPEN: ReadonlyArray<(t: string) => string> = [
  (t) => `Pessoal, vamos alinhar ${q(t)}.`,
  (t) => `Time, reunião rápida sobre ${q(t)}.`,
  (t) => `Vamos dividir ${q(t)} entre nós.`,
  (t) => `Pauta de hoje: ${q(t)}. Vamos lá?`,
];

const KICKOFF_MEMBER: ReadonlyArray<(t: string) => string> = [
  (t) => `Entendido. Pego minha parte de ${q(t)}.`,
  (t) => `Combinado. Começo ${q(t)} ainda hoje.`,
  (t) => `Fechado. Aviso o andamento de ${q(t)}.`,
  (t) => `Pode contar comigo em ${q(t)}.`,
];

const ALL_HANDS_OPEN: readonly string[] = [
  'Pessoal, obrigado por virem. Vamos alinhar as prioridades.',
  'Time, reunião geral rápida: como estão as entregas?',
  'Bom ver todo mundo aqui. Vamos repassar o que está em andamento.',
  'Quero ouvir cada setor. Quem começa?',
  'Ótimo. Mais alguém tem atualização?',
];

const ALL_HANDS_UPDATE: ReadonlyArray<(t: string) => string> = [
  (t) => `Sigo com ${q(t)}, deve sair em breve.`,
  (t) => `Do meu lado, ${q(t)} está andando bem.`,
  (t) => `Estou finalizando ${q(t)}.`,
  (t) => `Atualização: ${q(t)} em andamento, sem bloqueios.`,
];

const ALL_HANDS_IDLE: readonly string[] = [
  'Fila em dia por aqui, sem bloqueios.',
  'Estou livre para pegar a próxima demanda.',
  'Nada pendente do meu lado.',
  'Anotado. Sigo com as prioridades.',
  'Combinado, conte comigo.',
];

const CEO_REPLY: readonly string[] = [
  'Ótimo trabalho. Sigam assim.',
  'Perfeito, agradeço o resumo.',
  'Excelente. Qualquer bloqueio, me avisem.',
  'Muito bom. Vamos manter o ritmo.',
];

// ─── Salas novas: sala de jogos, auditório, estúdio, servidores ──────────────

/** Sinuca: fala de quem acabou de tacar e passa a vez (a sim fala pelo jogador que saiu da mira). */
export const POOL_LINES: readonly string[] = [
  'Essa foi direto na caçapa do canto.',
  'Tacada difícil, mas arrisquei.',
  'Quase! Faltou um pouco de efeito.',
  'Sua vez. Capricha.',
  'Deixei a mesa complicada pra você.',
  'Fui de tabela e deu certo.',
  'Agora quero ver você acertar essa.',
  'Última bola. Quem perder paga o café.',
];

export const GAME_LINES: readonly string[] = [
  'Mais uma partida e eu volto.',
  'Essa fase é mais difícil do que parece.',
  'Quase! Faltou muito pouco.',
  'Bati meu recorde!',
  'Revanche na próxima pausa.',
  'Cinco minutos de jogo e a cabeça descansa.',
  'Esse controle responde muito bem.',
];

export const TRAINING_OPEN_LINES: readonly string[] = [
  'Pessoal, hoje o tema é integração de clientes novos.',
  'Próximo slide: como organizamos o atendimento.',
  'Esse é o ponto que mais faz diferença no dia a dia.',
  'Vou mostrar um exemplo real do nosso fluxo.',
  'Alguma dúvida até aqui? Podem perguntar.',
  'Anotem esse passo: ele evita retrabalho.',
  'Resumindo: processo claro e resposta rápida.',
];

export const TRAINING_MEMBER_LINES: readonly string[] = [
  'Faz sentido. Dá para aplicar já nesta semana.',
  'Esse exemplo ajudou bastante.',
  'Dá para compartilhar os slides depois?',
  'Anotado. Vou repassar para o time.',
  'Isso resolve uma dúvida que eu tinha.',
  'Posso fazer uma pergunta sobre esse fluxo?',
];

export const STUDIO_LINES: readonly string[] = [
  'Gravando! Três, dois, um...',
  'Vou repetir essa parte com mais energia.',
  'Esse take ficou bom. Próxima cena.',
  'No episódio de hoje: produtividade no dia a dia.',
  'Luz boa, áudio limpo. Vamos lá.',
  'Corta! Ficou ótimo.',
  'Bem-vindos a mais um episódio.',
];

/** Rotina da sala de servidores: nada de afirmar status (o telão mostra o real). */
export const SERVER_LINES: readonly string[] = [
  'Conferindo os alertas da madrugada.',
  'Organizando os cabos deste rack.',
  'Ventilação do rack em ordem.',
  'Checando os backups da noite.',
  'Revisando os logs de acesso.',
  'Hora de atualizar a documentação da infra.',
];

const SERVER_INCIDENT: ReadonlyArray<(c: string) => string> = [
  (c) => `${c}: acompanhando de perto.`,
  (c) => `Monitorando ${c} até normalizar.`,
  (c) => `Logs de ${c} abertos. Investigando a causa.`,
  (c) => `Alerta em ${c}. Já estou olhando.`,
  (c) => `${c} ainda fora do normal. Sigo no posto.`,
];

/** Manutenção programada: trabalho planejado, tom calmo (nada de alerta). */
const SERVER_MAINTENANCE: ReadonlyArray<(c: string) => string> = [
  (c) => `Manutenção programada em ${c}. Acompanhando.`,
  (c) => `${c} em manutenção programada. Sigo de olho.`,
  (c) => `Acompanhando a janela de manutenção de ${c}.`,
  (c) => `Manutenção de ${c} no cronograma. Conferindo o andamento.`,
];

/** Fala que ainda não está em DialogueApi (types.ts); SimOptions.dialogue exige as duas. */
export interface MaintenanceDialogue {
  /** Sala de servidores durante manutenção programada; vazio/espaços = rotina. */
  maintenanceLine(component: string, rng: Rng): string;
}

// ─── Laje (terraço no topo do prédio) ────────────────────────────────────────

/** Comentário solo de quem sobe para descansar na laje (deque, bar, guarda-sol). */
export const ROOFTOP_LINES: readonly string[] = [
  'Daqui de cima a cidade parece outra.',
  'Valeu cada degrau dessa escada.',
  'Esse vento aqui em cima renova as ideias.',
  'Melhor sala de reunião do prédio: céu aberto.',
  'Cinco minutos de sol e eu volto.',
  'Dá pra ver o pôr do sol inteiro daqui.',
  'As floreiras estão bonitas hoje.',
  'Um suco gelado no balcão e de volta ao trabalho.',
];

/** Conversas da roda na laje (mesmas regras das threads: `{b}` em fala par, `{a}` em ímpar). */
export const ROOFTOP_THREADS: readonly Thread[] = [
  [
    'Que vista, hein? Dá pra ver a cidade toda.',
    'Nem parece que estamos no meio da semana.',
    'Devia ter reunião aqui em cima toda sexta.',
    'Vou sugerir isso na próxima reunião.',
  ],
  [
    '{b}, já tinha subido aqui no fim da tarde?',
    'Ainda não. O pôr do sol é bonito daqui?',
    'É o melhor do prédio. O céu fica alaranjado.',
    'Hoje eu fico até mais tarde pra ver, {a}.',
  ],
  [
    'Esse guarda-sol salvou o meu dia.',
    'O sol está forte, mas o vento ajuda.',
    'Mais cinco minutos e eu desço.',
    'Fala isso há dez minutos.',
  ],
  [
    'Subi a escada correndo e já me arrependi.',
    'Ha! Dois andares de academia grátis.',
    'Pelo menos a vista compensa.',
    'Compensa. Na volta eu desço devagar.',
  ],
  [
    'Alguém trouxe música pra cá?',
    'Ainda não. Uma caixinha de som cairia bem.',
    'Algo tranquilo, pra combinar com o fim de tarde.',
    'Eu monto a playlist.',
  ],
  [
    'As plantas das floreiras cresceram rápido.',
    'Alguém está cuidando bem delas.',
    'Dizem que é o pessoal do 1º andar.',
    'Então merecem um café por minha conta.',
  ],
  [
    '{b}, bora fazer o almoço do time aqui em cima?',
    'Boa! Cabe todo mundo no deque.',
    'A gente traz as mesas do guarda-sol pra perto.',
    'Fechado. Eu aviso o pessoal, {a}.',
  ],
  [
    'Esse balcão do bar ficou bonito.',
    'Ficou. A madeira combina com o deque.',
    'Só falta um café coado aqui em cima.',
    'Próximo pedido pra reforma.',
    'Vou anotar.',
  ],
];

/** Falas da laje que ainda não estão em DialogueApi (types.ts). */
export interface RooftopDialogue {
  /** Comentário solo na laje; null = fica quieto (~35%). */
  rooftopLine(rng: Rng): string | null;
  /** Conversa da roda na laje: às vezes um assunto de lá de cima, senão papo normal. */
  rooftopTalk(a: Persona, b: Persona, rng: Rng): DialogueLine[];
}

function ceoReport(ceoName: string, doneToday: number, open: number, rng: Rng): string {
  const ceo = firstName(ceoName);
  const n = Math.max(0, Math.round(doneToday));
  const o = Math.max(0, Math.round(open));
  const doneP = n === 1 ? '1 demanda' : `${n} demandas`;
  const openP = o === 0 ? 'nada em andamento' : `${o} em andamento`;

  if (n === 0) {
    return pick<() => string>([
      () => `${ceo}, ainda não fechamos demandas hoje. ${o === 0 ? 'A fila está tranquila.' : `Temos ${openP}.`}`,
      () => `${ceo}, nenhuma entrega hoje ainda. ${o === 0 ? 'Nada pendente agora.' : `Seguimos com ${openP}.`}`,
      () => `${ceo}, o dia segue sem entregas, ${o === 0 ? 'e sem nada em andamento.' : `mas com ${openP}.`}`,
    ], rng)();
  }
  return pick<() => string>([
    () => `${ceo}, o time concluiu ${doneP} hoje ${o === 0 ? 'e não há nada em andamento.' : `e tem ${openP}.`}`,
    () => `${ceo}, resumo do dia: ${doneP} ${n === 1 ? 'concluída' : 'concluídas'}, ${openP}.`,
    () => `${ceo}, já entregamos ${doneP} hoje. ${o === 0 ? 'Fila zerada.' : `${o === 1 ? 'Segue' : 'Seguem'} ${openP}.`}`,
    () => `${ceo}, boas notícias: ${doneP} ${n === 1 ? 'entregue' : 'entregues'} hoje e ${openP}.`,
  ], rng)();
}

// ─── API ─────────────────────────────────────────────────────────────────────

/** Thread → falas alternadas com os nomes trocados (`{a}` = quem puxou, `{b}` = o colega). */
function threadLines(thread: Thread, a: Persona, b: Persona): DialogueLine[] {
  const nameA = firstName(a.name);
  const nameB = firstName(b.name);
  // Replacer em função: nome com "$" não vira padrão especial do replace.
  return thread.map((text, i) => ({
    speaker: i % 2 === 0 ? 0 : 1,
    text: text.replace(/\{a\}/g, () => nameA).replace(/\{b\}/g, () => nameB),
  }));
}

function smallTalk(a: Persona, b: Persona, rng: Rng): DialogueLine[] {
  const r = rng();
  let bank: readonly Thread[] = GENERIC_THREADS;
  if (r < 0.45) {
    if (a.topic !== 'general') bank = TOPIC_THREADS[a.topic];
  } else if (r < 0.65) {
    if (b.topic !== 'general') bank = TOPIC_THREADS[b.topic];
  }
  return threadLines(pick(bank, rng), a, b);
}

export const dialogue: DialogueApi & MaintenanceDialogue & RooftopDialogue = {
  topicFor(sectorName, role) {
    const bySector = topicOf(sectorName);
    return bySector !== 'general' ? bySector : topicOf(role);
  },

  smallTalk,

  soloLine(p, place, rng) {
    if (rng() < 0.35) return null;
    if (place === 'desk' && p.topic !== 'general' && rng() < 0.5) {
      return pick(DESK_TOPIC_LINES[p.topic], rng);
    }
    return pick(SOLO_LINES[place], rng);
  },

  delegate: (toName, title, rng) => pick(DELEGATE, rng)(firstName(toName), title),
  acceptDelegation: (fromName, rng) => pick(ACCEPT, rng)(firstName(fromName)),
  handoff: (toName, title, rng) => pick(HANDOFF, rng)(firstName(toName), title),
  thanksHandoff: (fromName, rng) => pick(THANKS, rng)(firstName(fromName)),
  escalate: (supName, title, rng) => pick(ESCALATE, rng)(firstName(supName), title),
  reassure: (name, rng) => pick(REASSURE, rng)(firstName(name)),
  done: (title, rng) => pick(DONE, rng)(title),
  started: (title, rng) => pick(STARTED, rng)(title),
  waiting: (title, rng) => pick(WAITING, rng)(title),
  working: (title, rng) => pick(WORKING, rng)(title),
  kickoffOpen: (title, rng) => pick(KICKOFF_OPEN, rng)(title),
  kickoffMember: (title, rng) => pick(KICKOFF_MEMBER, rng)(title),
  allHandsOpen: (rng) => pick(ALL_HANDS_OPEN, rng),
  allHandsMember: (title, rng) => (title ? pick(ALL_HANDS_UPDATE, rng)(title) : pick(ALL_HANDS_IDLE, rng)),
  ceoReport,
  ceoReply: (rng) => pick(CEO_REPLY, rng),
  poolLine: (rng) => pick(POOL_LINES, rng),
  gameLine: (rng) => pick(GAME_LINES, rng),
  trainingOpen: (rng) => pick(TRAINING_OPEN_LINES, rng),
  trainingMember: (rng) => pick(TRAINING_MEMBER_LINES, rng),
  studioLine: (rng) => pick(STUDIO_LINES, rng),
  serverLine: (component, rng) => {
    const c = component?.trim();
    return c ? pick(SERVER_INCIDENT, rng)(c) : pick(SERVER_LINES, rng);
  },
  maintenanceLine: (component, rng) => {
    const c = component.trim();
    return c ? pick(SERVER_MAINTENANCE, rng)(c) : pick(SERVER_LINES, rng);
  },
  rooftopLine: (rng) => (rng() < 0.35 ? null : pick(ROOFTOP_LINES, rng)),
  rooftopTalk: (a, b, rng) => (rng() < 0.4 ? threadLines(pick(ROOFTOP_THREADS, rng), a, b) : smallTalk(a, b, rng)),
};
