// Edge Function: idea-simulator-run — Simulador de Ideias (super-admin).
//   • sem `action`        → fluxo legado v1 (app Mac antigo): personas + síntese numa request só.
//   • action 'batch'      → dá vida a até 15 slots do painel (o esqueleto vem sorteado do front);
//                           idempotente por (simulation_id, slot_no).
//   • action 'finalize'   → veredito ancorado no MetricsDigest calculado no front.
//
// Deploy: supabase functions deploy idea-simulator-run

import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import {
  addUsage, callOpenAI, clampInt, clampMoney, HttpError, INTENTS, isUuid, json, MODEL, OBJECTION_CATEGORIES,
  OpenAIError, oneOf, PRAISE_CATEGORIES, PREDISPOSITIONS, RECOMMENDATIONS, requireSuperAdmin, serveJson, SEVERITIES,
  STANCE_BY_ATTITUDE, str, strList, sumUsage, ZERO_USAGE,
  type CallResult, type JsonSchemaSpec, type Usage,
} from '../_shared/sim.ts';

type Json = Record<string, unknown>;

interface Brief {
  title?: unknown; one_liner?: unknown; problem?: unknown; solution?: unknown; target_audience?: unknown;
  business_model?: unknown; price_brl?: unknown; price_unit?: unknown; differentials?: unknown;
  competitors?: unknown; assumptions?: unknown; region?: unknown;
}
interface Segment { key?: unknown; label?: unknown; kind?: unknown; description?: unknown }
interface Slot {
  slot_no: number; kind: unknown; segment: unknown; segment_label: unknown; name: unknown; age: unknown;
  uf: unknown; city: unknown; band: unknown; occupation: unknown; predisposition: unknown; speech: unknown;
}
interface Panel { config?: { segments?: Segment[] }; slots?: Slot[] }

const PERSONA_COLUMNS =
  'id, slot_no, name, bio, stance, reaction_text, created_at, kind, segment, age, uf, city, band, occupation, predisposition, attitude, intent, nps, wtp_brl, too_expensive_brl, objection_category, objection_severity, praise_category, profile';

const STANCES = ['loves', 'hates', 'skeptical', 'curious', 'neutral'] as const;
const ATTITUDE_BY_STANCE: Record<string, number> = { loves: 2, curious: 1, neutral: 0, skeptical: -1, hates: -2 };
const COVERED = ['sim', 'parcial', 'nao'] as const;

const PREDISPOSITION_LABEL: Record<string, string> = {
  entusiasta: 'entusiasta', aberto: 'aberto', neutro: 'neutro', cetico: 'cético', resistente: 'resistente',
};
const INTENT_LABEL: Record<string, string> = {
  certeza_sim: 'com certeza compraria', provavel_sim: 'provavelmente compraria', talvez: 'talvez',
  provavel_nao: 'provavelmente não', certeza_nao: 'com certeza não',
};
const OBJECTION_LABEL: Record<string, string> = {
  preco: 'Preço', confianca: 'Confiança', ja_existe: 'Já existe', nao_preciso: 'Não preciso',
  complexidade: 'Complexidade', privacidade: 'Privacidade', timing: 'Momento', outro: 'Outro',
};
const SEVERITY_LABEL: Record<string, string> = { nenhuma: 'nenhuma', contornavel: 'contornável', bloqueante: 'bloqueante' };
const RECOMMENDATION_LABEL: Record<string, string> = { seguir: 'Seguir', ajustar: 'Ajustar', pivotar: 'Pivotar', abandonar: 'Abandonar' };
const PRICE_UNIT_LABEL: Record<string, string> = { mes: 'por mês', ano: 'por ano', unico: 'em pagamento único', uso: 'por uso' };

// Modelos de raciocínio (gpt-5*, o*) gastam max_completion_tokens pensando antes de responder.
const REASONING_HEADROOM = /^(gpt-5|o\d)/.test(MODEL) ? 4000 : 0;

// The edge cuts the response at 150s and the client gives up at 150s too: OpenAI calls are bounded
// by this budget (counted from the request start) so the answer, with whatever was saved, leaves in time.
const REQUEST_BUDGET_MS = 135_000;
const OPENAI_TIMEOUT_MS = 110_000;
const callTimeout = (deadline: number) => Math.min(OPENAI_TIMEOUT_MS, deadline - Date.now());

// ─── Formatação ────────────────────────────────────────────────────────────

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const brl = (n: number) =>
  `R$ ${n.toLocaleString('pt-BR', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
const pct = (n: number) => `${n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0');

function unitPhrase(unit: unknown): string {
  return PRICE_UNIT_LABEL[typeof unit === 'string' ? unit : 'mes'] ?? PRICE_UNIT_LABEL.mes;
}

function briefBlock(b: Brief | null, ideaText: string, internal: boolean): string {
  if (!b) return `Descrição: ${str(ideaText, 6000)}`;
  const price = num(b.price_brl);
  const diffs = strList(b.differentials, 8, 240);
  const comps = strList(b.competitors, 8, 120);
  const hyps = internal ? strList(b.assumptions, 8, 240) : [];
  const fields: [string, string][] = [
    ['Nome', str(b.title, 160)],
    ['Em uma frase', str(b.one_liner, 300)],
    ['Problema', str(b.problem, 1200)],
    ['Solução', str(b.solution, 1500)],
    ['Para quem', str(b.target_audience, 600)],
    ['Como ganha dinheiro', str(b.business_model, 600)],
    ['Preço', price != null ? `${brl(price)} ${unitPhrase(b.price_unit)}` : 'não informado'],
    ['Diferenciais', diffs.map((d) => `\n- ${d}`).join('')],
    ['Alternativas que já existem', comps.join('; ')],
    ['Hipóteses a validar', hyps.map((h) => `\n- ${h}`).join('')],
    ['Região', str(b.region, 160) || 'Brasil'],
  ];
  return fields.filter(([, v]) => v).map(([k, v]) => `${k}:${v.startsWith('\n') ? '' : ' '}${v}`).join('\n');
}

// ─── Schemas (strict, estáticos: schema novo a cada chamada perde o cache e paga a compilação) ─

const S = { type: 'string' };
const LIST = { type: 'array', items: S };
const strEnum = (xs: readonly string[]) => ({ type: 'string', enum: [...xs] });
const intEnum = (lo: number, hi: number) => ({ type: 'integer', enum: Array.from({ length: hi - lo + 1 }, (_, i) => lo + i) });
const obj = (properties: Json) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });

const BATCH_SCHEMA: JsonSchemaSpec = {
  name: 'persona_batch',
  schema: obj({
    personas: {
      type: 'array',
      items: obj({
        slot: { type: 'integer' },
        bio: S,
        reaction: S,
        reaction_long: S,
        main_pain: S,
        objection: S,
        objection_category: strEnum(OBJECTION_CATEGORIES),
        objection_severity: strEnum(SEVERITIES),
        praise: S,
        praise_category: strEnum(PRAISE_CATEGORIES),
        change_mind: S,
        archetype: S,
        tech_level: intEnum(1, 5),
        attitude: intEnum(-2, 2),
        intent: strEnum(INTENTS),
        nps: intEnum(0, 10),
        wtp_brl: { type: ['number', 'null'] },
        too_expensive_brl: { type: ['number', 'null'] },
      }),
    },
  }),
};

const SUMMARY_SCHEMA: JsonSchemaSpec = {
  name: 'simulation_summary',
  schema: obj({
    headline: S,
    verdict: S,
    recommendation_reason: S,
    top_objections: LIST,
    top_praises: LIST,
    new_angles: LIST,
    risks: LIST,
    next_steps: { type: 'array', items: obj({ experiment: S, metric: S, why: S }) },
    ideal_customer: S,
    pricing_insight: S,
    material_coverage: {
      type: 'array',
      items: obj({ category: strEnum(OBJECTION_CATEGORIES), covered: strEnum(COVERED), note: S }),
    },
  }),
};

const LEGACY_PERSONAS_SCHEMA: JsonSchemaSpec = {
  name: 'legacy_personas',
  schema: obj({ personas: { type: 'array', items: obj({ name: S, bio: S, stance: strEnum(STANCES), reaction: S }) } }),
};

const LEGACY_SUMMARY_SCHEMA: JsonSchemaSpec = {
  name: 'legacy_summary',
  schema: obj({ verdict: S, top_objections: LIST, top_praises: LIST, new_angles: LIST }),
};

// ─── Prompts ───────────────────────────────────────────────────────────────

const BATCH_SYSTEM = `Você simula uma pesquisa de reação com brasileiros reais diante de uma ideia de produto ou negócio. Recebe a ficha da ideia (às vezes também o material que o cliente receberia) e uma lista de pessoas já definidas: nome, idade, cidade/UF, classe social ou porte da empresa, segmento, ocupação, predisposição e jeito de falar. Para cada pessoa, escreva como ELA reagiria ao conhecer a ideia agora: o que pensa, sente, teme e quanto pagaria.

## Quem são
- Gente de verdade, não personagem de propaganda. Cada pessoa tem rotina, contas, manias e um jeito de resolver o problema hoje (WhatsApp, planilha, caderno, um concorrente, o sobrinho que entende de computador, ou nada).
- Respeite o esqueleto. Idade, cidade, classe/porte, ocupação e segmento mudam o que a pessoa valoriza, quanto pode pagar e do que desconfia. Classe D/E conta cada real e compara com conta de luz e mercado; classe A compara com o que já assina. MEI decide sozinho olhando o caixa do mês; empresa média ou grande fala de aprovação, contrato, TI e risco.
- B2B: quem responde decide ou influencia a compra na empresa; os valores são o que a empresa pagaria.
- Predisposição (entusiasta, aberto, neutro, cético, resistente) é TENDÊNCIA, não destino. Um cético pode gostar se a ideia resolve um problema real dele; um entusiasta pode travar no preço, na confiança ou no "não é pra mim". Num lote, costuma haver alguém que surpreende de forma plausível.
- A pessoa só sabe o que está na ficha e no material. Se falta algo importante (preço, como funciona, quem está por trás, segurança dos dados), ela estranha como qualquer um estranharia.

## Como falam
- Fala de gente comum, não de consultor. Nada de "proposta de valor", "escalável", "jornada", "engajamento", "agregar valor", "disruptivo", "dor do cliente".
- Siga o jeito de falar indicado. Escreva como a pessoa digitaria no WhatsApp ("pra", "tá", "a gente", frases curtas), a não ser que o estilo seja formal. Regionalismo só se o estilo pedir, sem caricatura. Sem emoji e sem hashtag.
- Nunca abra com "Parece interessante", "Achei a ideia", "Interessante", "Gostei da ideia", "Olha", "Nossa" nem qualquer abertura genérica. No lote, cada reação começa de um jeito diferente e com outra estrutura de frase: pela vida da pessoa, por uma dúvida, por uma conta, por uma comparação, por algo que aconteceu com ela.
- Não repita argumentos nem palavras-chave de uma pessoa para outra.

## Campos de texto (PT-BR)
- bio: 1 a 2 frases em 3ª pessoa (até 220 caracteres) com detalhe concreto: há quanto tempo faz o que faz, com quem mora, o que usa hoje. Não repita nome, idade nem cidade.
- reaction: a frase que a pessoa solta na hora. 1ª pessoa, até 160 caracteres, com personalidade.
- reaction_long: 200 a 300 caracteres, 1ª pessoa, como a primeira mensagem de WhatsApp para quem apresentou a ideia: puxa assunto citando a própria vida (trabalho, família, um caso que aconteceu) e termina com uma pergunta ou provocação que chama pra conversa.
- main_pain: o problema real dela ligado ao tema, nas palavras dela (até 140 caracteres). Pode não ser o que a ideia resolve.
- objection: a principal ressalva, concreta e da vida dela ("49 por mês é o que eu pago de internet"), nunca genérica ("pode ser caro"). Até 160 caracteres.
- praise: o que de fato chamou atenção, concreto. Quem rejeitou elogia pouco e de má vontade. Até 140 caracteres.
- change_mind: o que faria a pessoa mudar de posição (quem gostou: o que faria desistir; quem não gostou: o que faria topar): prova, teste grátis, indicação de conhecido, preço, integração, garantia. Até 140 caracteres.
- archetype: rótulo de 2 a 4 palavras (ex.: "pragmática do orçamento", "early adopter desconfiado").

## Números (coerentes com o texto)
- attitude: o que sente pela ideia. 2 amou, 1 curtiu/ficou curioso, 0 indiferente, -1 cético, -2 rejeitou.
- intent: intenção de comprar/assinar nas condições da ficha. Taxas de pesquisa real: para ideia nova, "certeza_sim" é raro (menos de 1 em cada 10 pessoas; num lote de 10, em geral nenhuma ou uma) e a maioria fica entre "talvez" e "provavel_nao". Gostar não é comprar. É referência, não cota: ideia cara ou fraca fica abaixo; ideia que resolve problema forte por preço justo pode ficar acima.
- nps (0 a 10): quanto indicaria a um amigo ou colega. Quem rejeitou fica entre 0 e 4; quem amou, quase sempre entre 8 e 10; indiferente, por volta de 5 a 7.
- objection_category: categoria da objeção principal. objection_severity: "bloqueante" = não compraria de jeito nenhum por causa disso; "contornavel" = compraria se resolvessem; "nenhuma" = não vê obstáculo real.
- praise_category: categoria do elogio principal.
- tech_level: 1 (só usa WhatsApp) a 5 (testa todo app novo), coerente com idade e ocupação, sem estereótipo automático.
- wtp_brl: quanto pagaria de verdade, em reais, na unidade indicada em VALORES, coerente com renda/porte e com o texto (quem reclamou do preço tem wtp_brl abaixo do preço da ficha). null se não pagaria nada.
- too_expensive_brl: a partir de quanto acharia caro demais e desistiria, mesma unidade, sempre maior que wtp_brl. null se nem considera pagar.
- Quem rejeitou nunca tem intent "certeza_sim" nem nps 9 ou 10. Objeção "bloqueante" só combina com intent "provavel_nao" ou "certeza_nao".

## Saída
- Exatamente um item em "personas" para cada pessoa da lista, com "slot" igual ao número dela na lista (1, 2, 3...). Não pule ninguém e não repita.`;

const FINALIZE_SYSTEM = `Você é analista sênior de pesquisa de mercado. Recebe a ficha de uma ideia, as MÉTRICAS de um painel de personas SINTÉTICAS (geradas por IA, não são pessoas reais) e uma amostra estratificada das falas delas. Escreve a síntese para o fundador decidir o próximo passo.

Regras:
- Números: use SOMENTE os que aparecem em MÉTRICAS, exatamente como estão escritos. Não calcule, não some, não estime, não arredonde diferente e não invente percentuais, contagens ou valores. Sem número disponível, descreva sem número.
- A recomendação já foi decidida pelo código a partir do score. Não a contradiga nem sugira outra. recommendation_reason explica em 1 a 2 frases por que ela faz sentido, citando os números que mais pesaram (comprariam/T2B, pagariam o preço/PF, objeção bloqueante/BL, NPS).
- São personas sintéticas: servem para achar ângulos e hipóteses, não para provar demanda. Fale em "o painel" ou "as personas", nunca em "os clientes" ou "o mercado".
- PT-BR direto, sem jargão de consultoria, sem floreio, sem exclamação.
- headline: 1 frase de até 90 caracteres com o achado principal.
- verdict: 2 a 4 frases. Quem gostou, quem rejeitou e por quê, citando números das métricas.
- top_objections e top_praises: 3 a 5 itens cada, concretos e ancorados nas falas da amostra (pode citar o % da categoria que está nas métricas).
- new_angles: 3 a 5 ângulos ou pivôs não óbvios que as falas sugerem (segmento, canal, empacotamento, oferta, preço).
- risks: 3 a 5 riscos que o painel revelou ou que um painel sintético não consegue medir.
- next_steps: 3 a 5 experimentos baratos e rápidos com gente de verdade (ex.: landing page com preço, 10 entrevistas com o segmento mais receptivo, pré-venda, piloto), cada um com a métrica de sucesso e o porquê.
- ideal_customer: retrato do cliente ideal segundo o painel (segmento, perfil, por que compraria).
- pricing_insight: leitura de preço a partir de PF, da mediana do que pagariam e do "caro demais". Sem esses dados, diga o que testar.
- material_coverage: só se houver MATERIAL. Para cada categoria de objeção das métricas (as mais citadas, até 6), diga se o material responde (sim, parcial ou nao) e uma nota curta do que falta ou de onde está a resposta. Sem material, lista vazia.`;

const LEGACY_PERSONAS_SYSTEM = [
  'Você simula um grupo diverso de pessoas reagindo a uma ideia de produto/negócio.',
  'Gere personas VARIADAS em idade, profissão, renda, região (Brasil), familiaridade com tecnologia e ceticismo.',
  'As reações devem ser CURTAS (máx. ~140 caracteres), realistas e em 1ª pessoa, PT-BR.',
  'Inclua reações positivas, negativas e inconvenientes reais: preço ("caro demais"), "isso já existe", desconfiança, "eu pagaria", "quero testar", falta de necessidade.',
  'NÃO seja otimista por padrão: distribua as posturas de forma crível (nem tudo é "loves").',
  'bio = perfil curtíssimo (ex.: "Ana, 34, dona de salão em BH, aperta o caixa").',
].join(' ');

const LEGACY_SYNTH_SYSTEM = [
  'Você lê as reações de um grupo de personas a uma ideia e sintetiza o que elas revelam.',
  'Seja honesto e direto, PT-BR. NÃO invente consenso que não existe nas reações.',
  'Lembre: são vozes de UMA IA simulando pontos de vista — serve pra achar ângulos, não pra decidir.',
  'verdict = 2-3 frases com o retrato geral (quem gostou, quem odiou, por quê).',
  'top_objections/top_praises/new_angles = 3 a 5 itens curtos cada. new_angles = ângulos/pivôs não óbvios sugeridos pelas reações.',
].join(' ');

// ─── Legado (v1) ───────────────────────────────────────────────────────────

interface LegacyPersona { name?: unknown; bio?: unknown; stance?: unknown; reaction?: unknown }
interface LegacySummary { verdict?: unknown; top_objections?: unknown; top_praises?: unknown; new_angles?: unknown }

async function runLegacy(admin: SupabaseClient, uid: string, body: Json, startedAt: number): Promise<Response> {
  const ideaText = str(body.idea_text, 10_000);
  if (!ideaText) throw new HttpError(400, 'descreva a ideia');
  if (ideaText.length > 4000) throw new HttpError(400, 'ideia muito longa (máx 4000 chars)');
  const count = clampInt(body.persona_count || 28, 6, 50, 28);
  const workspaceId = typeof body.workspace_id === 'string' && body.workspace_id ? body.workspace_id : null;

  const { data: sim, error } = await admin
    .from('idea_simulations')
    .insert({ workspace_id: workspaceId, idea_text: ideaText, status: 'running', created_by: uid, model: MODEL, persona_target: count })
    .select('id')
    .single();
  if (error || !sim) throw new HttpError(500, `falha ao criar simulação: ${error?.message ?? '?'}`);
  const simId = sim.id as string;
  const deadline = startedAt + REQUEST_BUDGET_MS;

  let usage: Usage = ZERO_USAGE;
  try {
    const gen = await callOpenAI<{ personas: LegacyPersona[] }>({
      system: LEGACY_PERSONAS_SYSTEM,
      user: `Ideia a testar:\n"""${ideaText}"""\n\nGere exatamente ${count} personas distintas reagindo a essa ideia.`,
      schema: LEGACY_PERSONAS_SCHEMA,
      maxCompletionTokens: count * 110 + 400 + REASONING_HEADROOM,
      temperature: 0.9,
      timeoutMs: callTimeout(deadline),
    });
    usage = gen.usage;

    const rows = (Array.isArray(gen.data?.personas) ? gen.data.personas : [])
      .map((p) => ({
        simulation_id: simId,
        name: str(p?.name, 120),
        bio: str(p?.bio, 400) || null,
        stance: oneOf(p?.stance, STANCES, 'neutral'),
        reaction_text: str(p?.reaction, 400) || null,
      }))
      .filter((p) => p.name)
      .slice(0, count);
    if (!rows.length) throw new HttpError(502, 'nenhuma persona gerada');

    const { data: inserted, error: pErr } = await admin
      .from('idea_simulation_personas')
      .insert(rows)
      .select('id, name, bio, stance, reaction_text, created_at');
    if (pErr) throw new HttpError(500, `falha ao salvar personas: ${pErr.message}`);

    const digest = rows.map((p) => `- ${p.name} [${p.stance}]: ${p.reaction_text ?? '(sem reação)'}`).join('\n');
    const synth = await callOpenAI<LegacySummary>({
      system: LEGACY_SYNTH_SYSTEM,
      user: `Ideia:\n"""${ideaText.slice(0, 2000)}"""\n\nReações das ${rows.length} personas:\n${digest.slice(0, 6000)}`,
      schema: LEGACY_SUMMARY_SCHEMA,
      maxCompletionTokens: 900 + REASONING_HEADROOM,
      temperature: 0.5,
      timeoutMs: callTimeout(deadline),
    });
    usage = sumUsage(usage, synth.usage);

    const summary = {
      verdict: str(synth.data?.verdict, 1500),
      top_objections: strList(synth.data?.top_objections, 5, 300),
      top_praises: strList(synth.data?.top_praises, 5, 300),
      new_angles: strList(synth.data?.new_angles, 5, 300),
    };
    await admin.from('idea_simulations').update({ status: 'done', summary, error: null }).eq('id', simId);
    return json({ id: simId, idea_text: ideaText, status: 'done', summary, personas: inserted ?? [] });
  } catch (e) {
    const msg = (e as Error)?.message || 'erro inesperado';
    await admin.from('idea_simulations').update({ status: 'error', error: msg.slice(0, 500) }).eq('id', simId);
    const status = e instanceof OpenAIError || e instanceof HttpError ? e.status : 502;
    const retry = e instanceof OpenAIError ? e.retryAfterMs : null;
    return json({ error: msg, id: simId, retry_after_ms: retry }, status);
  } finally {
    await addUsage(admin, simId, usage);
  }
}

// ─── Batch ─────────────────────────────────────────────────────────────────

interface RawPersona {
  slot?: unknown; bio?: unknown; reaction?: unknown; reaction_long?: unknown; main_pain?: unknown;
  objection?: unknown; objection_category?: unknown; objection_severity?: unknown; praise?: unknown;
  praise_category?: unknown; change_mind?: unknown; archetype?: unknown; tech_level?: unknown;
  attitude?: unknown; intent?: unknown; nps?: unknown; wtp_brl?: unknown; too_expensive_brl?: unknown;
}

interface BatchCtx { admin: SupabaseClient; simId: string; prefix: string; deadline: number }
interface GenResult { saved: number; error: unknown }

// A retry/split call with less time than this would likely be aborted mid-answer (and billed anyway);
// skipping it is safe because the client re-runs an incomplete batch and only the missing slots are generated.
const MIN_CALL_MS = 40_000;

// Folga de tokens por persona (~1.100 chars de texto + chaves JSON ≈ 350 tokens). O teto não
// muda o custo (cobra o que sai); apertado demais só gera 413 e divisões em cascata.
const TOKENS_PER_PERSONA = 450;

// Índice = attitude + 2 (de -2 a 2). Guarda-corpo pra incoerências gritantes do modelo.
const BEST_INTENT_IDX = [3, 2, 1, 0, 0];
const NPS_RANGE: [number, number][] = [[0, 4], [0, 7], [2, 8], [4, 10], [7, 10]];

function bandLabel(s: Slot): string {
  const band = str(s.band, 20);
  if (s.kind === 'b2b') return band === 'MEI' ? 'MEI' : `empresa ${band.toLowerCase()}`;
  return `classe ${band}`;
}

function slotLine(i: number, s: Slot): string {
  const pred = PREDISPOSITION_LABEL[String(s.predisposition)] ?? str(s.predisposition, 20);
  return `${i}. ${str(s.name, 120)}, ${clampInt(s.age, 18, 100, 30)} anos, ${str(s.city, 80)}/${str(s.uf, 2)} · ${bandLabel(s)}`
    + ` · segmento: ${str(s.segment_label, 120)} · ocupação: ${str(s.occupation, 120)}`
    + ` · predisposição: ${pred} · jeito de falar: ${str(s.speech, 120)}`;
}

/** Tudo que é igual em todos os lotes da simulação — vem antes dos slots pro prompt cache da OpenAI. */
function batchPrefix(brief: Brief | null, ideaText: string, materialBrief: unknown, segments: Segment[]): string {
  const parts = [`# IDEIA APRESENTADA\n${briefBlock(brief, ideaText, false)}`];
  const material = str(materialBrief, 6000);
  if (material) parts.push(`# MATERIAL QUE O CLIENTE RECEBERIA (resumo)\n${material}`);
  const segs = segments
    .map((s) => ({ label: str(s.label, 120), kind: s.kind === 'b2b' ? 'B2B' : 'B2C', description: str(s.description, 400) }))
    .filter((s) => s.label);
  if (segs.length) parts.push(`# SEGMENTOS DO PAINEL\n${segs.map((s) => `- ${s.label} (${s.kind}): ${s.description}`).join('\n')}`);
  const hasPrice = num(brief?.price_brl) != null;
  parts.push(`# VALORES\nwtp_brl e too_expensive_brl em reais ${hasPrice ? unitPhrase(brief?.price_unit) : 'por mês (a ficha não tem preço)'}.`);
  return parts.join('\n\n');
}

function personaRow(simId: string, s: Slot, p: RawPersona): Json {
  const attitude = clampInt(p.attitude, -2, 2, 0);
  let intent = oneOf(p.intent, INTENTS, 'talvez');
  const best = BEST_INTENT_IDX[attitude + 2];
  if (INTENTS.indexOf(intent) < best) intent = INTENTS[best];
  const [npsLo, npsHi] = NPS_RANGE[attitude + 2];
  let severity = oneOf(p.objection_severity, SEVERITIES, 'contornavel');
  if (severity === 'bloqueante' && INTENTS.indexOf(intent) < 3) severity = 'contornavel';
  if (severity === 'nenhuma' && attitude < 0) severity = 'contornavel';
  // wtp 0 e null significam "não pagaria nada" — guarda uma representação só.
  const wtpRaw = clampMoney(p.wtp_brl);
  const wtp = wtpRaw && wtpRaw > 0 ? wtpRaw : null;
  const tooRaw = clampMoney(p.too_expensive_brl);
  const tooExpensive = tooRaw && tooRaw > 0 && (wtp == null || tooRaw > wtp) ? tooRaw : null;
  const bio = str(p.bio, 400);

  return {
    simulation_id: simId,
    slot_no: s.slot_no,
    name: str(s.name, 120) || `Persona ${s.slot_no}`,
    kind: s.kind === 'b2b' ? 'b2b' : 'b2c',
    segment: str(s.segment, 80) || null,
    age: clampInt(s.age, 18, 100, 30),
    uf: str(s.uf, 2).toUpperCase() || null,
    city: str(s.city, 80) || null,
    band: str(s.band, 20) || null,
    occupation: str(s.occupation, 120) || null,
    predisposition: oneOf(s.predisposition, PREDISPOSITIONS, 'neutro'),
    bio: bio || null,
    stance: STANCE_BY_ATTITUDE[String(attitude)],
    reaction_text: str(p.reaction, 200) || null,
    attitude,
    intent,
    nps: clampInt(p.nps, npsLo, npsHi, Math.round((npsLo + npsHi) / 2)),
    wtp_brl: wtp,
    too_expensive_brl: tooExpensive,
    objection_category: oneOf(p.objection_category, OBJECTION_CATEGORIES, 'outro'),
    objection_severity: severity,
    praise_category: oneOf(p.praise_category, PRAISE_CATEGORIES, 'outro'),
    profile: {
      bio,
      reaction_long: str(p.reaction_long, 400),
      main_pain: str(p.main_pain, 300),
      objection: str(p.objection, 300),
      praise: str(p.praise, 300),
      change_mind: str(p.change_mind, 300),
      tech_level: clampInt(p.tech_level, 1, 5, 3),
      archetype: str(p.archetype, 60),
    },
  };
}

async function persist(ctx: BatchCtx, rows: Json[], usage: Usage): Promise<void> {
  await addUsage(ctx.admin, ctx.simId, usage);
  if (!rows.length) return;
  const { error } = await ctx.admin
    .from('idea_simulation_personas')
    .upsert(rows, { onConflict: 'simulation_id,slot_no', ignoreDuplicates: true });
  if (error) throw new HttpError(500, `falha ao salvar personas: ${error.message}`);
}

/**
 * Never throws: returns how many personas it saved + the error. Each successful call is saved right
 * away, before any retry or split, so a later cut by time never loses personas already paid for.
 * 413 (truncated) splits the batch in half; slots the model skipped get 1 more try.
 */
async function generate(ctx: BatchCtx, slots: Slot[], retryMissing = true): Promise<GenResult> {
  const left = ctx.deadline - Date.now();
  if (left < MIN_CALL_MS) return { saved: 0, error: new OpenAIError(504, 'o lote passou do tempo limite') };
  let res: CallResult<{ personas: RawPersona[] }>;
  try {
    res = await callOpenAI<{ personas: RawPersona[] }>({
      system: BATCH_SYSTEM,
      user: `${ctx.prefix}\n\n# PESSOAS DESTE LOTE (${slots.length})\n${slots.map((s, i) => slotLine(i + 1, s)).join('\n')}`,
      schema: BATCH_SCHEMA,
      maxCompletionTokens: slots.length * TOKENS_PER_PERSONA + 300 + REASONING_HEADROOM,
      temperature: 0.8,
      timeoutMs: callTimeout(ctx.deadline),
    });
  } catch (e) {
    if (e instanceof OpenAIError && e.status === 413 && slots.length > 1) {
      const mid = Math.ceil(slots.length / 2);
      const [a, b] = await Promise.all([
        generate(ctx, slots.slice(0, mid), retryMissing),
        generate(ctx, slots.slice(mid), retryMissing),
      ]);
      return { saved: a.saved + b.saved, error: a.error ?? b.error };
    }
    return { saved: 0, error: e };
  }

  const rows: Json[] = [];
  const got = new Set<number>();
  for (const p of Array.isArray(res.data?.personas) ? res.data.personas : []) {
    const slot = slots[Math.round(Number(p?.slot)) - 1];
    if (!slot || got.has(slot.slot_no)) continue;
    got.add(slot.slot_no);
    rows.push(personaRow(ctx.simId, slot, p));
  }
  try {
    await persist(ctx, rows, res.usage);
  } catch (e) {
    return { saved: 0, error: e };
  }
  const missing = slots.filter((s) => !got.has(s.slot_no));
  if (!missing.length || !retryMissing) return { saved: rows.length, error: null };

  const again = await generate(ctx, missing, false);
  return { saved: rows.length + again.saved, error: again.error };
}

async function runBatch(admin: SupabaseClient, body: Json, startedAt: number): Promise<Response> {
  const simId = body.simulation_id;
  if (!isUuid(simId)) throw new HttpError(400, 'simulation_id inválido');
  const raw = body.slot_nos;
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 15 || !raw.every((n) => Number.isInteger(n) && n > 0)) {
    throw new HttpError(400, 'slot_nos deve ter de 1 a 15 inteiros positivos');
  }
  const slotNos = [...new Set(raw as number[])];

  const { data: sim, error } = await admin
    .from('idea_simulations')
    .select('id, status, idea_text, brief, panel, material_brief')
    .eq('id', simId)
    .maybeSingle();
  if (error) throw new HttpError(500, error.message);
  if (!sim) throw new HttpError(404, 'simulação não encontrada');
  if (sim.status === 'canceled') throw new HttpError(409, 'simulação cancelada');
  if (sim.status !== 'running') throw new HttpError(409, 'simulação não está rodando');

  const panel = (sim.panel ?? null) as Panel | null;
  const wanted = (Array.isArray(panel?.slots) ? panel.slots : []).filter((s) => slotNos.includes(s?.slot_no));
  if (!wanted.length) throw new HttpError(400, 'nenhum desses slots existe no painel');

  const { data: existing, error: eErr } = await admin
    .from('idea_simulation_personas')
    .select('slot_no')
    .eq('simulation_id', simId)
    .in('slot_no', slotNos);
  if (eErr) throw new HttpError(500, eErr.message);
  const have = new Set((existing ?? []).map((r: { slot_no: number }) => r.slot_no));
  const missing = wanted.filter((s) => !have.has(s.slot_no));

  let partialError: string | null = null;
  if (missing.length) {
    const segments = Array.isArray(panel?.config?.segments) ? panel.config.segments : [];
    const ctx: BatchCtx = {
      admin,
      simId,
      prefix: batchPrefix(sim.brief as Brief | null, String(sim.idea_text ?? ''), sim.material_brief, segments),
      deadline: startedAt + REQUEST_BUDGET_MS,
    };
    const gen = await generate(ctx, missing);
    if (gen.error) {
      // Nothing saved: fail with the real status so the client's retry policy applies (429/5xx).
      // Something saved: answer 200 with it (never under `error`, which the client treats as failure);
      // the client re-runs the incomplete batch and only the missing slots are generated.
      if (!gen.saved) throw gen.error;
      partialError = str((gen.error as Error)?.message, 300) || 'lote incompleto';
      console.warn('[idea-simulator] lote parcial', simId, partialError);
    }
  }

  const { data: personas, error: pErr } = await admin
    .from('idea_simulation_personas')
    .select(PERSONA_COLUMNS)
    .eq('simulation_id', simId)
    .in('slot_no', slotNos)
    .order('slot_no');
  if (pErr) throw new HttpError(500, pErr.message);
  return json(partialError ? { personas: personas ?? [], partial_error: partialError } : { personas: personas ?? [] });
}

// ─── Finalize ──────────────────────────────────────────────────────────────

interface DigestShare { key?: unknown; label?: unknown; pct?: unknown }
interface DigestSegment { key?: unknown; label?: unknown; n?: unknown; positive_pct?: unknown; t2b_pct?: unknown }
interface Digest {
  n?: unknown; positive_pct?: unknown; neutral_pct?: unknown; negative_pct?: unknown; t2b_pct?: unknown; nps?: unknown;
  wtp_median?: unknown; too_expensive_median?: unknown; price_brl?: unknown; price_unit?: unknown; pf_pct?: unknown;
  bl_pct?: unknown; score?: unknown; recommendation?: unknown; objection_categories?: unknown; praise_categories?: unknown;
  segments?: unknown; best_segment?: unknown; worst_segment?: unknown; skeptic_conversion_pct?: unknown; noise_pp?: unknown;
}
interface PersonaSample {
  slot_no: number | null; name: string; age: number | null; city: string | null; uf: string | null; segment: string | null;
  occupation: string | null; attitude: number | null; stance: string; intent: string | null; reaction_text: string | null;
  bio: string | null; objection_category: string | null; objection_severity: string | null;
  profile: { objection?: string; praise?: string; change_mind?: string } | null;
}
interface RawSummary {
  headline?: unknown; verdict?: unknown; recommendation_reason?: unknown; top_objections?: unknown; top_praises?: unknown;
  new_angles?: unknown; risks?: unknown; next_steps?: unknown; ideal_customer?: unknown; pricing_insight?: unknown;
  material_coverage?: unknown;
}

const FINALIZABLE = ['running', 'synthesizing', 'error', 'done'];
const SAMPLE_SIZE = 60;
const SENTIMENT_LABEL: Record<string, string> = { positive: 'positivo', neutral: 'neutro', negative: 'negativo' };

function sentimentOf(p: PersonaSample): string {
  const a = p.attitude ?? ATTITUDE_BY_STANCE[p.stance] ?? 0;
  return a >= 1 ? 'positive' : a <= -1 ? 'negative' : 'neutral';
}

function shares(v: unknown): { key: string; label: string; pct: number }[] {
  return (Array.isArray(v) ? (v as DigestShare[]) : [])
    .map((x) => ({ key: str(x?.key, 60), label: str(x?.label, 120) || str(x?.key, 60), pct: num(x?.pct) ?? 0 }))
    .filter((x) => x.key && x.pct > 0);
}

/** Cotas proporcionais por estrato (maiores restos, ≥ 1 por estrato) e escolha espaçada dentro dele. */
function stratifiedSample<T>(items: T[], keyOf: (t: T) => string, k: number): T[] {
  if (items.length <= k) return items;
  const byKey = new Map<string, T[]>();
  for (const it of items) {
    const key = keyOf(it);
    const g = byKey.get(key);
    if (g) g.push(it);
    else byKey.set(key, [it]);
  }
  const groups = [...byKey.values()].sort((a, b) => b.length - a.length);
  const exact = groups.map((g) => (g.length * k) / items.length);
  const quota = exact.map((x) => Math.max(1, Math.floor(x)));
  let left = k - quota.reduce((a, b) => a + b, 0);
  const byRemainder = exact.map((x, i) => [x - Math.floor(x), i]).sort((a, b) => b[0] - a[0]);
  for (const [, i] of byRemainder) {
    if (left <= 0) break;
    if (quota[i] < groups[i].length) { quota[i]++; left--; }
  }
  while (left < 0) {
    const i = quota.indexOf(Math.max(...quota));
    quota[i]--;
    left++;
  }
  return groups.flatMap((g, i) => Array.from({ length: quota[i] }, (_, j) => g[Math.floor(((j + 0.5) * g.length) / quota[i])]));
}

function metricsBlock(d: Digest, segLabel: (key: string) => string): string {
  const unit = unitPhrase(d.price_unit);
  const price = num(d.price_brl);
  const wtpUnit = price != null ? unit : 'por mês';
  const lines: string[] = [];
  const n = num(d.n);
  const noise = num(d.noise_pp);
  lines.push(`Personas no painel: ${n ?? '—'} (sintéticas)${noise != null ? ` · margem de ruído ±${noise.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} pp` : ''}`);
  const [pos, neu, neg] = [num(d.positive_pct), num(d.neutral_pct), num(d.negative_pct)];
  if (pos != null && neu != null && neg != null) lines.push(`Sentimento: positivo ${pct(pos)} · neutro ${pct(neu)} · negativo ${pct(neg)}`);
  const t2b = num(d.t2b_pct);
  if (t2b != null) lines.push(`Comprariam (com certeza + provavelmente, T2B): ${pct(t2b)}`);
  const nps = num(d.nps);
  if (nps != null) lines.push(`NPS: ${signed(nps)}`);
  lines.push(price != null ? `Preço da ficha: ${brl(price)} ${unit}` : 'Preço da ficha: não definido');
  const pf = num(d.pf_pct);
  if (pf != null) lines.push(`Pagariam o preço da ficha ou mais (PF): ${pct(pf)}`);
  const wtp = num(d.wtp_median);
  if (wtp != null) lines.push(`Mediana do que pagariam (entre quem pagaria algo): ${brl(wtp)} ${wtpUnit}`);
  const tooExp = num(d.too_expensive_median);
  if (tooExp != null) lines.push(`Mediana de quando fica "caro demais": ${brl(tooExp)} ${wtpUnit}`);
  const bl = num(d.bl_pct);
  if (bl != null) lines.push(`Têm objeção bloqueante (BL): ${pct(bl)}`);
  const score = num(d.score);
  if (score != null) lines.push(`Score de viabilidade: ${score}/100`);
  const rec = typeof d.recommendation === 'string' ? RECOMMENDATION_LABEL[d.recommendation] : undefined;
  lines.push(`Recomendação (definida pelo código a partir do score): ${rec ?? 'não calculada (painel legado)'}`);
  const objs = shares(d.objection_categories);
  if (objs.length) lines.push(`Objeções por categoria (% do painel): ${objs.map((o) => `${o.label} [${o.key}] ${pct(o.pct)}`).join(' · ')}`);
  const praises = shares(d.praise_categories);
  if (praises.length) lines.push(`Elogios por categoria (% do painel): ${praises.map((o) => `${o.label} ${pct(o.pct)}`).join(' · ')}`);
  const segs = (Array.isArray(d.segments) ? (d.segments as DigestSegment[]) : []).filter((s) => num(s?.n));
  if (segs.length) {
    lines.push(`Por segmento:\n${segs.map((s) => {
      const label = str(s.label, 120) || segLabel(str(s.key, 80));
      const sp = num(s.positive_pct);
      const st = num(s.t2b_pct);
      return `- ${label} (n=${num(s.n)}): positivo ${sp != null ? pct(sp) : '—'}${st != null ? ` · comprariam ${pct(st)}` : ''}`;
    }).join('\n')}`);
  }
  const best = str(d.best_segment, 120);
  if (best) lines.push(`Segmento mais receptivo: ${best}`);
  const worst = str(d.worst_segment, 120);
  if (worst) lines.push(`Segmento menos receptivo: ${worst}`);
  const conv = num(d.skeptic_conversion_pct);
  if (conv != null) lines.push(`Céticos/resistentes que terminaram positivos: ${pct(conv)}`);
  return lines.join('\n');
}

function sampleLine(p: PersonaSample, segLabel: (key: string) => string): string {
  const who = [p.name, p.age, p.occupation, p.city && p.uf ? `${p.city}/${p.uf}` : null].filter(Boolean).join(', ');
  const tags = [p.segment ? segLabel(p.segment) : null, SENTIMENT_LABEL[sentimentOf(p)], p.intent ? INTENT_LABEL[p.intent] : null]
    .filter(Boolean)
    .join(' · ');
  const bits = [`"${str(p.reaction_text, 220) || str(p.bio, 220)}"`];
  const prof = p.profile ?? {};
  if (prof.objection) {
    const cat = p.objection_category ? OBJECTION_LABEL[p.objection_category] ?? p.objection_category : null;
    const sev = p.objection_severity ? SEVERITY_LABEL[p.objection_severity] ?? p.objection_severity : null;
    bits.push(`objeção${cat ? ` (${[cat, sev].filter(Boolean).join(', ')})` : ''}: ${str(prof.objection, 200)}`);
  }
  if (prof.praise) bits.push(`elogio: ${str(prof.praise, 160)}`);
  if (prof.change_mind) bits.push(`mudaria de ideia se: ${str(prof.change_mind, 160)}`);
  return `- ${who}${tags ? ` [${tags}]` : ''}: ${bits.join(' | ')}`;
}

function materialBlock(sim: Json): string | null {
  const files = (Array.isArray(sim.materials) ? sim.materials : []) as { name?: unknown; audience?: unknown; pages?: unknown }[];
  const brief = str(sim.material_brief, 6000);
  if (!files.length && !brief) return null;
  const parts: string[] = [];
  if (files.length) {
    parts.push(`Arquivos: ${files.map((f) => {
      const pages = num(f?.pages);
      return `${str(f?.name, 120)} (${f?.audience === 'interno' ? 'interno' : 'cliente'}${pages ? `, ${pages} p.` : ''})`;
    }).join('; ')}`);
  }
  if (brief) parts.push(`O que o cliente vê (resumo):\n${brief}`);
  const review = (sim.material_review ?? null) as { strengths?: unknown; gaps?: unknown } | null;
  const strengths = strList(review?.strengths, 6, 240);
  const gaps = strList(review?.gaps, 6, 240);
  if (strengths.length) parts.push(`Pontos fortes do material:\n${strengths.map((s) => `- ${s}`).join('\n')}`);
  if (gaps.length) parts.push(`Lacunas do material:\n${gaps.map((s) => `- ${s}`).join('\n')}`);
  return parts.join('\n\n');
}

function buildSummary(raw: RawSummary, d: Digest, hasMaterial: boolean): Json {
  const steps = (Array.isArray(raw.next_steps) ? raw.next_steps : []) as { experiment?: unknown; metric?: unknown; why?: unknown }[];
  const cats = shares(d.objection_categories);
  const seen = new Set<string>();
  const coverage: { objection: string; share_pct: number; covered: string; note: string }[] = [];
  for (const c of (hasMaterial && Array.isArray(raw.material_coverage) ? raw.material_coverage : []) as { category?: unknown; covered?: unknown; note?: unknown }[]) {
    const key = typeof c?.category === 'string' ? c.category : '';
    const cat = cats.find((x) => x.key === key || x.label === OBJECTION_LABEL[key]);
    if (!cat || seen.has(cat.key)) continue;
    seen.add(cat.key);
    // share_pct vem do digest (código), nunca da LLM.
    coverage.push({ objection: cat.label, share_pct: cat.pct, covered: oneOf(c?.covered, COVERED, 'nao'), note: str(c?.note, 300) });
  }
  coverage.sort((a, b) => b.share_pct - a.share_pct);

  const summary: Json = {
    headline: str(raw.headline, 160),
    verdict: str(raw.verdict, 1500),
    recommendation_reason: str(raw.recommendation_reason, 600),
    top_objections: strList(raw.top_objections, 5, 300),
    top_praises: strList(raw.top_praises, 5, 300),
    new_angles: strList(raw.new_angles, 5, 300),
    risks: strList(raw.risks, 5, 300),
    next_steps: steps
      .map((s) => ({ experiment: str(s?.experiment, 300), metric: str(s?.metric, 200), why: str(s?.why, 300) }))
      .filter((s) => s.experiment)
      .slice(0, 5),
    ideal_customer: str(raw.ideal_customer, 600),
    pricing_insight: str(raw.pricing_insight, 600),
    material_coverage: coverage,
  };
  if (RECOMMENDATIONS.includes(d.recommendation as typeof RECOMMENDATIONS[number])) summary.recommendation = d.recommendation;
  return summary;
}

async function finalize(admin: SupabaseClient, body: Json): Promise<Response> {
  const simId = body.simulation_id;
  if (!isUuid(simId)) throw new HttpError(400, 'simulation_id inválido');
  const digest = body.metrics_digest;
  if (!digest || typeof digest !== 'object' || Array.isArray(digest)) throw new HttpError(400, 'metrics_digest obrigatório');
  const d = digest as Digest;

  const { data: sim, error } = await admin
    .from('idea_simulations')
    .select('id, status, idea_text, brief, panel, materials, material_brief, material_review')
    .eq('id', simId)
    .maybeSingle();
  if (error) throw new HttpError(500, error.message);
  if (!sim) throw new HttpError(404, 'simulação não encontrada');
  if (sim.status === 'canceled') throw new HttpError(409, 'simulação cancelada');
  if (!FINALIZABLE.includes(sim.status)) throw new HttpError(409, 'simulação não está pronta para a síntese');

  const { data: rows, error: pErr } = await admin
    .from('idea_simulation_personas')
    .select('slot_no, name, age, city, uf, segment, occupation, attitude, stance, intent, reaction_text, bio, objection_category, objection_severity, profile')
    .eq('simulation_id', simId)
    .order('slot_no', { ascending: true, nullsFirst: false })
    .order('created_at')
    .limit(1000);
  if (pErr) throw new HttpError(500, pErr.message);
  const personas = (rows ?? []) as PersonaSample[];
  if (!personas.length) throw new HttpError(409, 'nenhuma persona gerada ainda');

  const segments = (sim.panel as Panel | null)?.config?.segments ?? [];
  const labels = new Map<string, string>();
  for (const s of Array.isArray(d.segments) ? (d.segments as DigestSegment[]) : []) labels.set(str(s?.key, 80), str(s?.label, 120));
  for (const s of Array.isArray(segments) ? segments : []) labels.set(str(s?.key, 80), str(s?.label, 120));
  const segLabel = (key: string) => labels.get(key) || key;

  const sample = stratifiedSample(personas, (p) => `${p.segment ?? ''}|${sentimentOf(p)}`, SAMPLE_SIZE);
  const material = materialBlock(sim);

  // The client's cancel only aborts its fetch; this function keeps running. Every status write below
  // is conditional so a cancel made during the synthesis is never overwritten.
  const { data: started, error: sErr } = await admin
    .from('idea_simulations')
    .update({ status: 'synthesizing', error: null })
    .eq('id', simId)
    .neq('status', 'canceled')
    .select('id');
  if (sErr) throw new HttpError(500, sErr.message);
  if (!started?.length) throw new HttpError(409, 'simulação cancelada');

  let summary: Json;
  let saved: unknown[] | null;
  try {
    const user = [
      `# FICHA\n${briefBlock(sim.brief as Brief | null, String(sim.idea_text ?? ''), true)}`,
      `# MÉTRICAS (calculadas pelo código — únicos números permitidos)\n${metricsBlock(d, segLabel)}`,
      // gpt-4o-mini returned an empty material_coverage in prod when this was only implied by the system rule.
      material
        ? `# MATERIAL\n${material}\n\nmaterial_coverage é OBRIGATÓRIO aqui: 1 item para cada categoria de "Objeções por categoria" das MÉTRICAS (use a chave entre colchetes, até 6), dizendo se o material responde (sim, parcial ou nao) e onde está a resposta ou o que falta.`
        : '# MATERIAL\nNenhum material enviado: material_coverage deve ser lista vazia.',
      `# AMOSTRA ESTRATIFICADA (${sample.length} de ${personas.length} personas, por segmento × sentimento)\n${sample.map((p) => sampleLine(p, segLabel)).join('\n')}`,
    ].join('\n\n');

    const res = await callOpenAI<RawSummary>({
      system: FINALIZE_SYSTEM,
      user,
      schema: SUMMARY_SCHEMA,
      maxCompletionTokens: 3000 + REASONING_HEADROOM,
      temperature: 0.5,
      timeoutMs: 100_000,
    });
    await addUsage(admin, simId, res.usage);

    summary = buildSummary(res.data ?? {}, d, material != null);
    const { data, error: uErr } = await admin
      .from('idea_simulations')
      .update({ status: 'done', summary, metrics: digest, error: null })
      .eq('id', simId)
      // Only a cancel blocks 'done'; an overlapping older finalize may have left 'done'/'error'.
      .neq('status', 'canceled')
      .select('id');
    if (uErr) throw new HttpError(500, `falha ao salvar a síntese: ${uErr.message}`);
    saved = data;
  } catch (e) {
    const msg = str((e as Error)?.message, 500) || 'falha na síntese';
    await admin.from('idea_simulations').update({ status: 'error', error: msg }).eq('id', simId).eq('status', 'synthesizing');
    throw e;
  }
  // Outside the try: this 409 must not go through the 'error' write above.
  if (!saved?.length) throw new HttpError(409, 'simulação cancelada');
  return json({ summary });
}

// ─── Router ────────────────────────────────────────────────────────────────

serveJson(async (req, body) => {
  const startedAt = Date.now();
  const { uid, admin } = await requireSuperAdmin(req);
  const action = body.action;
  if (action == null) return runLegacy(admin, uid, body, startedAt);
  if (action === 'batch') return runBatch(admin, body, startedAt);
  if (action === 'finalize') return finalize(admin, body);
  throw new HttpError(400, 'action inválida');
});
