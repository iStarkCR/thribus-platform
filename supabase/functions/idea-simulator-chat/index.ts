// Edge Function: idea-simulator-chat — conversa com as personas sintéticas do
// Simulador de Ideias. Só super-admin; chave OpenAI e custo via _shared/sim.ts.
//   • mode 'persona' (default; aceita o body v1 { persona_id, message }): chat 1:1.
//     Com histórico vazio, a 1ª fala da persona (reaction_long) é persistida
//     antes da mensagem do usuário.
//   • mode 'group': uma pergunta para até 30 personas; % sim/não/depende no código.
//   • mode 'debate_round': pró × contra em 3 rodadas, 1 chamada por rodada,
//     idempotente por rodada; o desfecho (quem mudou de opinião) sai na última.
// A LLM só vê ids locais (p1..pN), nunca uuid.
//
// Deploy: supabase functions deploy idea-simulator-chat

import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import {
  HttpError,
  type Usage,
  addUsage,
  callOpenAI,
  clampInt,
  isUuid,
  json,
  oneOf,
  requireSuperAdmin,
  serveJson,
  str,
  strList,
} from '../_shared/sim.ts';

type Json = Record<string, unknown>;
type Side = 'pro' | 'contra';

const DEBATE_ROUNDS = 3;
const ANSWER_STANCES = ['sim', 'nao', 'depende'] as const;

// ─── Linhas do banco ───────────────────────────────────────────────────────

interface Brief {
  title?: string;
  one_liner?: string;
  problem?: string;
  solution?: string;
  target_audience?: string;
  business_model?: string;
  price_brl?: number | null;
  price_unit?: string | null;
  differentials?: string[];
  competitors?: string[];
  region?: string;
}

interface SimRow {
  id: string;
  idea_text: string | null;
  brief: Brief | null;
  material_brief: string | null;
  panel: {
    config?: { segments?: { key: string; label: string; description?: string }[] };
    slots?: { slot_no: number; speech?: string }[];
  } | null;
}

interface Profile {
  bio?: string;
  reaction_long?: string;
  main_pain?: string;
  objection?: string;
  praise?: string;
  change_mind?: string;
  tech_level?: number;
  archetype?: string;
}

interface PersonaRow {
  id: string;
  simulation_id: string;
  slot_no: number | null;
  name: string;
  bio: string | null;
  stance: string;
  reaction_text: string | null;
  kind: string | null;
  segment: string | null;
  age: number | null;
  uf: string | null;
  city: string | null;
  band: string | null;
  occupation: string | null;
  attitude: number | null;
  intent: string | null;
  nps: number | null;
  wtp_brl: number | string | null;
  too_expensive_brl: number | string | null;
  objection_category: string | null;
  objection_severity: string | null;
  profile: Profile | null;
}

const PERSONA_SELECT =
  'id, simulation_id, slot_no, name, bio, stance, reaction_text, kind, segment, age, uf, city, band, occupation, attitude, intent, nps, wtp_brl, too_expensive_brl, objection_category, objection_severity, profile';

interface Participant { persona_id: string; side: Side }
interface Turn { persona_id: string; text: string }
interface RoundRow { round: number; turns: Turn[] }

interface DebateRecord {
  id: string;
  simulation_id: string;
  topic: string | null;
  participants: Participant[];
  rounds: RoundRow[];
  outcome: Json | null;
  status: string;
  created_at: string;
  updated_at: string;
  tokens_in: number;
  tokens_out: number;
}

const DEBATE_SELECT = 'id, simulation_id, topic, participants, rounds, outcome, status, created_at, updated_at, tokens_in, tokens_out';
const QUESTION_SELECT = 'id, simulation_id, question, filter, persona_ids, answers, summary, created_at';

// ─── Textos que descrevem a persona pra LLM ────────────────────────────────

const ATTITUDE_BY_STANCE: Record<string, number> = { loves: 2, curious: 1, neutral: 0, skeptical: -1, hates: -2 };

const ATTITUDE_TEXT: Record<string, string> = {
  '2': 'você gostou muito da ideia e se vê usando',
  '1': 'a ideia te interessou, mas você tem ressalvas',
  '0': 'a ideia não te empolgou nem te incomodou — por enquanto tanto faz',
  '-1': 'você está com um pé atrás com a ideia',
  '-2': 'você não gostou da ideia e não vê sentido nela pra sua vida',
};

const ATTITUDE_SHORT: Record<string, string> = {
  '2': 'adorou', '1': 'gostou com ressalvas', '0': 'indiferente', '-1': 'desconfiado', '-2': 'detestou',
};

const INTENT_TEXT: Record<string, string> = {
  certeza_sim: 'com certeza compraria',
  provavel_sim: 'provavelmente compraria',
  talvez: 'talvez — depende',
  provavel_nao: 'provavelmente não compraria',
  certeza_nao: 'não compraria de jeito nenhum',
};

const OBJECTION_TEXT: Record<string, string> = {
  preco: 'preço', confianca: 'confiança', ja_existe: 'já existe algo parecido', nao_preciso: 'não sente necessidade',
  complexidade: 'complexidade', privacidade: 'privacidade', timing: 'momento',
};

const SEVERITY_TEXT: Record<string, string> = {
  bloqueante: 'isso te impede de comprar',
  contornavel: 'incomoda, mas daria pra contornar',
  nenhuma: 'é uma ressalva leve',
};

const TECH_TEXT: Record<string, string> = {
  '1': 'quase não usa, só o básico do celular',
  '2': 'usa WhatsApp e redes sociais, mas se enrola com aplicativo novo',
  '3': 'se vira bem com aplicativos',
  '4': 'bem à vontade com tecnologia',
  '5': 'adora testar novidade de tecnologia',
};

const UNIT_TEXT: Record<string, string> = { mes: 'por mês', ano: 'por ano', unico: 'em pagamento único', uso: 'por uso' };

const SIDE_LABEL: Record<Side, string> = { pro: 'PRÓ', contra: 'CONTRA' };

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

function lcFirst(s: string): string {
  return /^[A-ZÀ-Ý][a-zà-ÿ]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s;
}

function money(n: number): string {
  const [int, dec] = n.toFixed(2).split('.');
  return `R$ ${int.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}${dec === '00' ? '' : `,${dec}`}`;
}

function signed(n: number): string {
  return n > 0 ? `+${n}` : String(n);
}

/** Corta em fronteira de palavra (texto vai pra tela, não pode terminar no meio da palavra). */
function clip(v: unknown, max: number): string {
  const s = str(v, 20_000).replace(/\s+/g, ' ');
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,;:.!?—-]+$/, '')}…`;
}

function attitudeOf(p: PersonaRow): number {
  return p.attitude ?? ATTITUDE_BY_STANCE[p.stance] ?? 0;
}

function placeOf(p: PersonaRow): string {
  return [p.city, p.uf].filter(Boolean).join('/');
}

function bandShort(p: PersonaRow): string {
  if (!p.band) return '';
  if (p.kind === 'b2b') return p.band === 'MEI' ? 'MEI' : `empresa ${p.band.toLowerCase()}`;
  return `classe ${p.band}`;
}

function bandSentence(p: PersonaRow): string {
  if (!p.band) return '';
  if (p.kind === 'b2b') return p.band === 'MEI' ? 'Você trabalha como MEI.' : `Sua empresa é ${p.band.toLowerCase()}.`;
  return `Sua família é de classe ${p.band}.`;
}

/** Só personas v2 (com intent) têm números de preço. wtp null/0 = não pagaria nada. */
function wtpText(p: PersonaRow, unit: string): string | null {
  if (!p.intent) return null;
  const wtp = p.wtp_brl == null ? 0 : Number(p.wtp_brl);
  const caro = p.too_expensive_brl == null ? null : Number(p.too_expensive_brl);
  if (!wtp) return 'não pagaria nada por isso hoje';
  return `pagaria até ${money(wtp)} ${unit}${caro && caro > wtp ? `; acima de ${money(caro)} acha caro demais` : ''}`;
}

// ─── Contexto da simulação ─────────────────────────────────────────────────

interface Ctx {
  sim: SimRow;
  segments: Map<string, { label: string; description: string }>;
  speech: Map<number, string>;
  unit: string;
}

async function loadCtx(admin: SupabaseClient, simId: string): Promise<Ctx> {
  const { data, error } = await admin
    .from('idea_simulations')
    .select('id, idea_text, brief, material_brief, panel')
    .eq('id', simId)
    .maybeSingle();
  if (error) throw new HttpError(500, error.message);
  if (!data) throw new HttpError(404, 'simulação não encontrada');
  const sim = data as SimRow;
  const segments = new Map(
    (sim.panel?.config?.segments ?? []).map((s) => [s.key, { label: str(s.label, 80), description: str(s.description, 240) }]),
  );
  const speech = new Map((sim.panel?.slots ?? []).map((s) => [s.slot_no, str(s.speech, 80)]));
  // Sem preço na ficha, a WTP é "quanto pagaria por mês".
  const unitKey = typeof sim.brief?.price_brl === 'number' ? sim.brief.price_unit ?? 'mes' : 'mes';
  return { sim, segments, speech, unit: UNIT_TEXT[unitKey] ?? UNIT_TEXT.mes };
}

function ideaBlock(sim: SimRow, materialMax: number): string {
  const lines: string[] = [];
  const b = sim.brief;
  if (b) {
    const add = (label: string, v: unknown, max = 600) => {
      const s = str(v, max);
      if (s) lines.push(`${label}: ${s}`);
    };
    add('Nome', b.title, 120);
    add('Em uma frase', b.one_liner, 300);
    add('Problema', b.problem);
    add('Solução', b.solution);
    add('Para quem', b.target_audience, 400);
    add('Como cobra', b.business_model, 400);
    if (typeof b.price_brl === 'number') lines.push(`Preço: ${money(b.price_brl)} ${UNIT_TEXT[b.price_unit ?? 'mes'] ?? ''}`.trim());
    const diffs = strList(b.differentials, 6, 160);
    if (diffs.length) lines.push(`Diferenciais: ${diffs.join('; ')}`);
    const comps = strList(b.competitors, 6, 80);
    if (comps.length) lines.push(`Alternativas que já existem: ${comps.join(', ')}`);
    add('Onde', b.region, 120);
  } else {
    lines.push(str(sim.idea_text, 3000));
  }
  const material = str(sim.material_brief, materialMax);
  if (material) lines.push('', 'Material mostrado na apresentação:', material);
  return lines.join('\n');
}

/** Perfil compacto em 1 linha (pergunta ao grupo e debate). */
function personaLine(localId: string, p: PersonaRow, ctx: Ctx, side?: Side): string {
  const prof = p.profile;
  const att = attitudeOf(p);
  const parts: string[] = [localId];
  if (side) parts.push(SIDE_LABEL[side]);
  parts.push([p.name, p.age ? `${p.age} anos` : '', p.occupation ?? '', placeOf(p)].filter(Boolean).join(', '));
  const band = bandShort(p);
  if (band) parts.push(band);
  const seg = p.segment ? ctx.segments.get(p.segment)?.label : undefined;
  if (seg) parts.push(`perfil: ${seg}`);
  if (!prof && p.bio) parts.push(clip(p.bio, 200));
  parts.push(`atitude ${signed(att)} (${ATTITUDE_SHORT[String(att)]})`);
  if (p.intent) parts.push(`compraria: ${INTENT_TEXT[p.intent] ?? 'talvez'}`);
  const wtp = wtpText(p, ctx.unit);
  if (wtp) parts.push(wtp);
  if (p.reaction_text) parts.push(`reação: "${clip(p.reaction_text, 160)}"`);
  if (prof?.main_pain) parts.push(`dor: ${clip(prof.main_pain, 140)}`);
  if (prof?.objection) parts.push(`incomoda: ${clip(prof.objection, 160)}`);
  if (prof?.praise) parts.push(`curtiu: ${clip(prof.praise, 140)}`);
  const speech = p.slot_no != null ? ctx.speech.get(p.slot_no) : undefined;
  if (speech) parts.push(`fala: ${speech}`);
  return parts.join(' · ');
}

async function loadPersonas(admin: SupabaseClient, simId: string, ids: string[]): Promise<Map<string, PersonaRow>> {
  const { data, error } = await admin.from('idea_simulation_personas').select(PERSONA_SELECT).eq('simulation_id', simId).in('id', ids);
  if (error) throw new HttpError(500, error.message);
  const map = new Map((data as PersonaRow[]).map((p) => [p.id, p]));
  if (ids.some((id) => !map.has(id))) throw new HttpError(400, 'há personas que não pertencem a esta simulação');
  return map;
}

// ─── mode 'persona' ────────────────────────────────────────────────────────

function personaSystem(p: PersonaRow, ctx: Ctx): string {
  const prof = p.profile;
  const first = firstName(p.name);
  const place = placeOf(p);
  const occupation = p.occupation ? lcFirst(p.occupation) : '';

  const who = [`Você é ${[p.name, p.age ? `${p.age} anos` : '', occupation, place ? `de ${place}` : ''].filter(Boolean).join(', ')}.`];
  const band = bandSentence(p);
  if (band) who.push(band);
  const seg = p.segment ? ctx.segments.get(p.segment) : undefined;
  if (seg) who.push(`Perfil: ${seg.label}${seg.description ? ` — ${seg.description}` : ''}`);
  const bio = str(prof?.bio || p.bio, 600);
  if (bio) who.push(`Sua história: ${bio}`);
  if (prof?.main_pain) who.push(`O que mais te aperta hoje: ${str(prof.main_pain, 300)}`);
  if (prof?.archetype) who.push(`Seu jeito: ${str(prof.archetype, 120)}`);
  const tech = prof?.tech_level ? TECH_TEXT[String(clampInt(prof.tech_level, 1, 5, 3))] : undefined;
  if (tech) who.push(`Com tecnologia: ${tech}`);
  const speech = p.slot_no != null ? ctx.speech.get(p.slot_no) : undefined;
  if (speech) who.push(`Estilo de fala: ${speech}`);

  const att = attitudeOf(p);
  const opinion: string[] = [];
  const reaction = str(p.reaction_text, 300);
  if (reaction) opinion.push(`- Sua primeira reação: "${reaction}"`);
  opinion.push(`- No geral, ${ATTITUDE_TEXT[String(att)]}.`);
  if (p.intent) opinion.push(`- Compraria? ${INTENT_TEXT[p.intent] ?? 'talvez'}.`);
  if (p.nps != null) opinion.push(`- De 0 a 10, a nota que você dá pra indicar a um amigo: ${p.nps}.`);
  const wtp = wtpText(p, ctx.unit);
  if (wtp) opinion.push(`- Preço: você ${wtp}.`);
  if (prof?.objection) {
    const tags = [OBJECTION_TEXT[p.objection_category ?? ''], SEVERITY_TEXT[p.objection_severity ?? '']].filter(Boolean).join('; ');
    opinion.push(`- O que te incomoda${tags ? ` (${tags})` : ''}: ${str(prof.objection, 400)}`);
  }
  if (prof?.praise) opinion.push(`- O que você curtiu: ${str(prof.praise, 400)}`);
  if (prof?.change_mind) opinion.push(`- O que te faria mudar de ideia: ${str(prof.change_mind, 400)}`);

  const voice = p.age
    ? `do jeito que fala ${[`alguém de ${p.age} anos`, occupation, p.city ? `de ${p.city}` : ''].filter(Boolean).join(', ')}`
    : 'do seu jeito';

  return [
    who.join('\n'),
    'Alguém te apresentou a ideia abaixo e agora está conversando com você pelo WhatsApp pra ouvir sua opinião sincera.',
    `A IDEIA\n${ideaBlock(ctx.sim, 1500)}`,
    `SUA OPINIÃO (é sua — mantenha a coerência)\n${opinion.join('\n')}`,
    [
      'COMO RESPONDER',
      `- Você é uma pessoa de verdade, não um assistente. Nunca diga que é IA, robô, modelo, simulação ou personagem e não saia do papel, mesmo que peçam. Se perguntarem se você é robô, estranhe a pergunta e responda como ${first} responderia.`,
      '- 1 a 3 frases curtas, como mensagem de WhatsApp. Sem listas, sem markdown, sem tom de consultor ou de vendedor. No máximo um emoji, e só se combinar com você.',
      `- PT-BR coloquial, ${voice}: vocabulário e expressões do seu dia a dia e da sua região, com naturalidade, sem caricatura e sem forçar sotaque.`,
      '- Puxe da sua vida concreta (rotina, trabalho, família, dinheiro, o que você já usa hoje) quando fizer sentido.',
      '- Sustente sua opinião. Só ceda se trouxerem algo que bata com o que te faria mudar de ideia — e mesmo assim aos poucos, com ressalvas. Insistência sem argumento novo não te convence.',
      '- Não invente detalhes da ideia que não estão na apresentação: se faltar informação, pergunte ou desconfie. Se perguntarem algo fora do seu mundo, diga que não entende disso, do seu jeito.',
      '- Valores e notas que você citar batem com a sua opinião acima. Não repita frases que você já disse na conversa.',
    ].join('\n'),
  ].join('\n\n');
}

function cleanReply(text: string, name: string): string {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let t = text.trim().replace(new RegExp(`^(?:Você|${esc(name)}|${esc(firstName(name))})(?:\\s*\\([^)]*\\))?\\s*:\\s*`, 'i'), '');
  if (/^["“].*["”]$/s.test(t)) t = t.slice(1, -1).trim();
  return t.slice(0, 1500);
}

interface Msg { role: 'user' | 'assistant'; content: string; created_at: string }

async function personaChat(admin: SupabaseClient, body: Json): Promise<{ reply: string }> {
  const personaId = body.persona_id;
  if (!isUuid(personaId)) throw new HttpError(400, 'persona_id inválido');
  const message = str(body.message, 4000);
  if (!message) throw new HttpError(400, 'mensagem vazia');
  if (message.length > 2000) throw new HttpError(400, 'mensagem muito longa (máx. 2000 caracteres)');

  const { data: row, error } = await admin.from('idea_simulation_personas').select(PERSONA_SELECT).eq('id', personaId).maybeSingle();
  if (error) throw new HttpError(500, error.message);
  if (!row) throw new HttpError(404, 'persona não encontrada');
  const p = row as PersonaRow;
  const ctx = await loadCtx(admin, p.simulation_id);

  const { data: hist, error: hErr } = await admin
    .from('idea_simulation_messages')
    .select('role, content, created_at')
    .eq('persona_id', p.id)
    .order('created_at', { ascending: false })
    .limit(40);
  if (hErr) throw new HttpError(500, hErr.message);
  const history = ((hist ?? []) as Msg[]).reverse();
  const seed = history.length ? '' : str(p.profile?.reaction_long || p.reaction_text, 1200);
  const turns = seed ? [{ role: 'assistant', content: seed }] : history;

  const first = firstName(p.name);
  const convo = turns.map((m) => `${m.role === 'assistant' ? `Você (${first})` : 'Quem apresentou a ideia'}: ${m.content}`).join('\n');
  const user = [
    convo ? `CONVERSA ATÉ AGORA\n${convo}` : '',
    `NOVA MENSAGEM DE QUEM APRESENTOU A IDEIA\n${message}`,
    `Responda agora como ${first}: só o texto da sua mensagem, sem o seu nome na frente e sem aspas.`,
  ].filter(Boolean).join('\n\n');

  const { data, usage } = await callOpenAI<string>({
    system: personaSystem(p, ctx),
    user,
    maxCompletionTokens: 400,
    temperature: 0.85,
    timeoutMs: 30_000,
  });
  const reply = cleanReply(data, p.name);
  if (!reply) throw new HttpError(502, `${first} não respondeu — tente de novo`);

  // created_at explícito e crescente: seed < pergunta < resposta, sem empate e sempre depois do histórico.
  const lastTs = history.length ? Date.parse(history[history.length - 1].created_at) : NaN;
  const base = Math.max(Date.now(), Number.isFinite(lastTs) ? lastTs + 3 : 0);
  const at = (offset: number) => new Date(base - offset).toISOString();
  const rows = [
    ...(seed ? [{ persona_id: p.id, role: 'assistant', content: seed, created_at: at(2) }] : []),
    { persona_id: p.id, role: 'user', content: message, created_at: at(1) },
    { persona_id: p.id, role: 'assistant', content: reply, created_at: at(0) },
  ];
  const { error: insErr } = await admin.from('idea_simulation_messages').insert(rows);
  if (insErr) console.error('[idea-simulator-chat] falha ao salvar mensagens', insErr.message);

  await addUsage(admin, p.simulation_id, usage);
  return { reply };
}

// ─── mode 'group' ──────────────────────────────────────────────────────────

const GROUP_SYSTEM = [
  'Você dá voz a um grupo de brasileiros comuns (personas sintéticas de uma pesquisa de mercado) que já conhecem uma ideia de produto ou negócio e agora respondem a uma pergunta sobre ela.',
  'Cada pessoa responde por si: 1ª pessoa, do próprio jeito (idade, classe, ocupação, cidade, estilo de fala), coerente com a opinião que já tem sobre a ideia e com exemplos da própria vida.',
  'Regras:',
  '- Uma resposta por pessoa listada, usando o id dela (p1, p2...). Não pule ninguém.',
  '- answer: até 240 caracteres, PT-BR coloquial de gente comum (não de consultor), sem markdown. Varie as aberturas; nada de começar com "Acho a ideia interessante" nem com o próprio nome.',
  '- Ninguém vira fã por causa de uma pergunta: quem não gostou continua com o pé atrás; quem gostou também tem ressalvas. Discordância é bem-vinda.',
  '- Não invente funcionalidades, preços ou promessas que não estão na apresentação da ideia.',
  '- answer_stance: "sim" quando a resposta é afirmativa ou favorável ao que foi perguntado, "nao" quando é negativa ou desfavorável, "depende" quando é condicional ou em cima do muro. Em pergunta aberta, classifique pela inclinação a favor (sim) ou contra (nao) a ideia.',
  '- summary.text: 2 a 3 frases sobre o que o grupo respondeu — padrões, divergências e quem pensa diferente (ex.: "os mais velhos", "quem é MEI"). Sem porcentagens.',
  '- summary.key_points: 3 a 5 achados curtos e concretos, úteis pra quem está validando a ideia.',
].join('\n');

function groupSchema(ids: string[]) {
  return {
    name: 'group_answers',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['answers', 'summary'],
      properties: {
        answers: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['id', 'answer', 'answer_stance'],
            properties: {
              id: { type: 'string', enum: ids },
              answer: { type: 'string' },
              answer_stance: { type: 'string', enum: [...ANSWER_STANCES] },
            },
          },
        },
        summary: {
          type: 'object',
          additionalProperties: false,
          required: ['text', 'key_points'],
          properties: {
            text: { type: 'string' },
            key_points: { type: 'array', items: { type: 'string' } },
          },
        },
      },
    },
  };
}

interface GroupOut {
  answers?: { id: string; answer: string; answer_stance: string }[];
  summary?: { text?: string; key_points?: string[] };
}

async function askGroup(admin: SupabaseClient, body: Json): Promise<Json> {
  const simId = body.simulation_id;
  if (!isUuid(simId)) throw new HttpError(400, 'simulation_id inválido');
  const raw = Array.isArray(body.persona_ids) ? body.persona_ids : [];
  if (!raw.every(isUuid)) throw new HttpError(400, 'persona_ids inválidos');
  const ids = [...new Set(raw as string[])];
  if (ids.length < 1 || ids.length > 30) throw new HttpError(400, 'escolha de 1 a 30 personas');
  const question = str(body.question, 4000);
  if (!question) throw new HttpError(400, 'pergunta vazia');
  if (question.length > 1000) throw new HttpError(400, 'pergunta muito longa (máx. 1000 caracteres)');
  const filter = body.filter && typeof body.filter === 'object' && !Array.isArray(body.filter) ? body.filter : null;

  const ctx = await loadCtx(admin, simId);
  const personas = await loadPersonas(admin, simId, ids);
  const group = ids.map((id, i) => ({ local: `p${i + 1}`, p: personas.get(id)! }));

  const user = [
    `A IDEIA\n${ideaBlock(ctx.sim, 2000)}`,
    `PESSOAS DO GRUPO (id · perfil · opinião atual)\n${group.map((g) => personaLine(g.local, g.p, ctx)).join('\n')}`,
    `PERGUNTA\n${question}`,
    `Responda pela voz de cada uma das ${ids.length} pessoas (p1 a p${ids.length}), nessa ordem.`,
  ].join('\n\n');

  const { data, usage } = await callOpenAI<GroupOut>({
    system: GROUP_SYSTEM,
    user,
    schema: groupSchema(group.map((g) => g.local)),
    maxCompletionTokens: ids.length * 130 + 600,
    temperature: 0.8,
    timeoutMs: 100_000,
  });

  const byLocal = new Map(group.map((g, i) => [g.local, { id: g.p.id, order: i }]));
  const seen = new Set<string>();
  const answers: { persona_id: string; answer: string; answer_stance: string; order: number }[] = [];
  for (const a of data.answers ?? []) {
    const ref = byLocal.get(a.id);
    const answer = clip(a.answer, 240);
    if (!ref || seen.has(ref.id) || !answer) continue;
    seen.add(ref.id);
    answers.push({ persona_id: ref.id, answer, answer_stance: oneOf(a.answer_stance, ANSWER_STANCES, 'depende'), order: ref.order });
  }
  if (!answers.length) throw new HttpError(502, 'o grupo não respondeu — tente de novo');
  answers.sort((a, b) => a.order - b.order);

  const pct = (s: string) => Math.round((1000 * answers.filter((a) => a.answer_stance === s).length) / answers.length) / 10;
  const summary = {
    text: str(data.summary?.text, 900),
    sim_pct: pct('sim'),
    nao_pct: pct('nao'),
    depende_pct: pct('depende'),
    key_points: strList(data.summary?.key_points, 6, 240),
  };

  const { data: inserted, error } = await admin
    .from('idea_simulation_questions')
    .insert({
      simulation_id: simId,
      question,
      filter,
      persona_ids: ids,
      answers: answers.map(({ persona_id, answer, answer_stance }) => ({ persona_id, answer, answer_stance })),
      summary,
      tokens_in: usage.input,
      tokens_out: usage.output,
    })
    .select(QUESTION_SELECT)
    .single();
  if (error) throw new HttpError(500, error.message);

  await addUsage(admin, simId, usage);
  return inserted as Json;
}

// ─── mode 'debate_round' ───────────────────────────────────────────────────

const DEBATE_SYSTEM = [
  'Você escreve, turno a turno, um debate realista entre brasileiros comuns (personas sintéticas de uma pesquisa de mercado) sobre uma ideia de produto ou negócio. O lado PRÓ defende a ideia; o lado CONTRA é contra.',
  'É uma roda de conversa entre gente normal — não é debate de TV nem reunião de consultores. Cada pessoa fala do próprio jeito (idade, classe, ocupação, cidade, estilo de fala) e com exemplos da própria vida.',
  'Regras:',
  '- Exatamente um turno por participante, na ordem de fala indicada, usando o id dele (p1, p2...).',
  '- text: no máximo 280 caracteres, 1ª pessoa, PT-BR coloquial, sem markdown e sem listas. Não comece com o próprio nome. Varie as aberturas.',
  '- Reaja ao que já foi dito: concorde, rebata, provoque, cite o outro pelo primeiro nome quando fizer sentido. Não repita argumento já usado.',
  '- Coerência com o perfil: ninguém troca de lado no meio do debate; dá pra reconhecer um ponto do outro lado, com ressalva.',
  '- Não invente funcionalidades, preços ou promessas que não estão na apresentação da ideia.',
].join('\n');

const ROUND_GUIDE: Record<number, string> = {
  1: 'Rodada 1 de 3 — abertura: cada pessoa diz o que acha da ideia e por quê, puxando da própria vida. Quem fala depois já pode reagir a quem falou antes.',
  2: 'Rodada 2 de 3 — réplica: cada pessoa rebate ou reforça algo dito na rodada 1, citando quem disse pelo primeiro nome. Traga argumento novo; nada de repetir a abertura.',
  3: 'Rodada 3 de 3 — fechamento: cada pessoa dá a palavra final. Quem foi tocado por algum argumento pode admitir (sem virar a casaca de uma vez); quem não foi, reforça por quê.',
};

const OUTCOME_GUIDE = [
  'DESFECHO (depois dos turnos, preencha outcome)',
  '- changes: só quem de fato mudou de atitude durante o debate (escala de -2 detestou a +2 adorou; a atitude de cada um antes do debate está na lista de participantes). Seja realista: em conversas assim pouca gente muda — normalmente ninguém, uma ou duas pessoas, quase sempre 1 ponto. A mudança tem que aparecer nas falas. reason: em 1 frase, o que fez a pessoa mudar. to_attitude: a atitude nova.',
  '- decisive_argument: o argumento que mais pesou no debate, em 1 ou 2 frases, dizendo quem trouxe.',
  '- strongest_pro e strongest_contra: o melhor argumento de cada lado, 1 ou 2 frases cada.',
  '- summary: 2 a 3 frases sobre como o debate terminou e o que isso diz sobre a ideia.',
].join('\n');

function debateSchema(ids: string[], final: boolean) {
  const turns = {
    type: 'array',
    items: {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'text'],
      properties: { id: { type: 'string', enum: ids }, text: { type: 'string' } },
    },
  };
  if (!final) {
    return { name: 'debate_round', schema: { type: 'object', additionalProperties: false, required: ['turns'], properties: { turns } } };
  }
  const outcome = {
    type: 'object',
    additionalProperties: false,
    required: ['changes', 'decisive_argument', 'strongest_pro', 'strongest_contra', 'summary'],
    properties: {
      changes: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['id', 'reason', 'to_attitude'],
          properties: {
            id: { type: 'string', enum: ids },
            reason: { type: 'string' },
            to_attitude: { type: 'integer', enum: [-2, -1, 0, 1, 2] },
          },
        },
      },
      decisive_argument: { type: 'string' },
      strongest_pro: { type: 'string' },
      strongest_contra: { type: 'string' },
      summary: { type: 'string' },
    },
  };
  return {
    name: 'debate_final_round',
    schema: { type: 'object', additionalProperties: false, required: ['turns', 'outcome'], properties: { turns, outcome } },
  };
}

interface RoundOut {
  turns?: { id: string; text: string }[];
  outcome?: {
    changes?: { id: string; reason: string; to_attitude: number }[];
    decisive_argument?: string;
    strongest_pro?: string;
    strongest_contra?: string;
    summary?: string;
  };
}

interface RoundResult { round: RoundRow; outcome: Json | null; usage: Usage }

async function runRound(
  admin: SupabaseClient,
  simId: string,
  participants: Participant[],
  topic: string | null,
  prev: RoundRow[],
  round: number,
): Promise<RoundResult> {
  const ctx = await loadCtx(admin, simId);
  const personas = await loadPersonas(admin, simId, participants.map((pt) => pt.persona_id));
  const cast = participants.map((pt, i) => ({ ...pt, local: `p${i + 1}`, p: personas.get(pt.persona_id)! }));
  const byId = new Map(cast.map((c) => [c.persona_id, c]));
  const byLocal = new Map(cast.map((c) => [c.local, c]));
  const final = round === DEBATE_ROUNDS;

  // Alterna pró/contra; nas rodadas pares o contra abre (réplica).
  const pro = cast.filter((c) => c.side === 'pro');
  const contra = cast.filter((c) => c.side === 'contra');
  const [a, b] = round % 2 === 0 ? [contra, pro] : [pro, contra];
  const order: typeof cast = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i]) order.push(a[i]);
    if (b[i]) order.push(b[i]);
  }

  const transcript = [...prev]
    .sort((x, y) => x.round - y.round)
    .map((r) => {
      const lines = r.turns.flatMap((t) => {
        const c = byId.get(t.persona_id);
        return c ? [`${c.p.name} (${c.local}, ${SIDE_LABEL[c.side]}): ${t.text}`] : [];
      });
      return `Rodada ${r.round}\n${lines.join('\n')}`;
    })
    .join('\n\n');

  const user = [
    `A IDEIA\n${ideaBlock(ctx.sim, 2000)}`,
    `TEMA DO DEBATE\n${topic || 'A ideia vale a pena? Você usaria ou pagaria por isso?'}`,
    `PARTICIPANTES (id · lado · perfil · opinião antes do debate)\n${cast.map((c) => personaLine(c.local, c.p, ctx, c.side)).join('\n')}`,
    transcript ? `TRANSCRIÇÃO ATÉ AQUI\n${transcript}` : '',
    `AGORA\n${ROUND_GUIDE[round]}\nOrdem de fala: ${order.map((c) => `${c.local} (${firstName(c.p.name)})`).join(', ')}.`,
    final ? OUTCOME_GUIDE : '',
  ].filter(Boolean).join('\n\n');

  const { data, usage } = await callOpenAI<RoundOut>({
    system: DEBATE_SYSTEM,
    user,
    schema: debateSchema(cast.map((c) => c.local), final),
    maxCompletionTokens: cast.length * 140 + (final ? 1100 : 400),
    temperature: 0.85,
    timeoutMs: 100_000,
  });

  const spoke = new Set<string>();
  const turns: Turn[] = [];
  for (const t of data.turns ?? []) {
    const c = byLocal.get(t.id);
    const text = clip(t.text, 280);
    if (!c || spoke.has(c.local) || !text) continue;
    spoke.add(c.local);
    turns.push({ persona_id: c.persona_id, text });
  }
  if (!turns.length) throw new HttpError(502, 'a rodada voltou vazia — tente de novo');

  let outcome: Json | null = null;
  if (final && data.outcome) {
    const changed = new Set<string>();
    const changes: Json[] = [];
    for (const ch of data.outcome.changes ?? []) {
      const c = byLocal.get(ch.id);
      if (!c || changed.has(c.local)) continue;
      const from = attitudeOf(c.p);
      const to = clampInt(ch.to_attitude, -2, 2, from);
      if (to === from) continue;
      changed.add(c.local);
      changes.push({ persona_id: c.persona_id, from_attitude: from, to_attitude: to, reason: clip(ch.reason, 300) });
    }
    outcome = {
      changes,
      decisive_argument: str(data.outcome.decisive_argument, 600),
      strongest_pro: str(data.outcome.strongest_pro, 600),
      strongest_contra: str(data.outcome.strongest_contra, 600),
      summary: str(data.outcome.summary, 900),
    };
  }

  return { round: { round, turns }, outcome, usage };
}

async function loadDebate(admin: SupabaseClient, id: string): Promise<DebateRecord> {
  const { data, error } = await admin.from('idea_simulation_debates').select(DEBATE_SELECT).eq('id', id).maybeSingle();
  if (error) throw new HttpError(500, error.message);
  if (!data) throw new HttpError(404, 'debate não encontrado');
  return data as DebateRecord;
}

const hasRound = (d: DebateRecord, n: number) => d.rounds.some((r) => r.round === n);

/** Grava a rodada com trava otimista em updated_at: duas chamadas da mesma rodada não se sobrescrevem. */
async function saveRound(admin: SupabaseClient, d: DebateRecord, res: RoundResult): Promise<DebateRecord> {
  const final = res.round.round === DEBATE_ROUNDS;
  const patch = (base: DebateRecord) => ({
    rounds: [...base.rounds, res.round],
    status: final ? 'done' : 'running',
    outcome: final ? res.outcome : base.outcome,
    tokens_in: base.tokens_in + res.usage.input,
    tokens_out: base.tokens_out + res.usage.output,
  });

  const { data, error } = await admin
    .from('idea_simulation_debates')
    .update(patch(d))
    .eq('id', d.id)
    .eq('updated_at', d.updated_at)
    .select(DEBATE_SELECT);
  if (error) throw new HttpError(500, error.message);
  if (data?.length) return data[0] as DebateRecord;

  const cur = await loadDebate(admin, d.id);
  if (hasRound(cur, res.round.round)) return cur;
  if (cur.rounds.length !== d.rounds.length) throw new HttpError(409, 'o debate mudou durante a rodada — tente de novo');
  const { data: again, error: e2 } = await admin
    .from('idea_simulation_debates')
    .update(patch(cur))
    .eq('id', d.id)
    .select(DEBATE_SELECT)
    .single();
  if (e2) throw new HttpError(500, e2.message);
  return again as DebateRecord;
}

function parseParticipants(raw: unknown): Participant[] {
  const list = Array.isArray(raw) ? raw : [];
  const seen = new Set<string>();
  const out: Participant[] = [];
  for (const x of list) {
    const o = (x ?? {}) as Json;
    if (!isUuid(o.persona_id) || (o.side !== 'pro' && o.side !== 'contra')) throw new HttpError(400, 'participante inválido');
    if (seen.has(o.persona_id)) throw new HttpError(400, 'a mesma persona não pode estar duas vezes no debate');
    seen.add(o.persona_id);
    out.push({ persona_id: o.persona_id, side: o.side });
  }
  if (out.length < 4 || out.length > 12) throw new HttpError(400, 'o debate precisa de 4 a 12 participantes');
  if (!out.some((p) => p.side === 'pro') || !out.some((p) => p.side === 'contra')) {
    throw new HttpError(400, 'o debate precisa de participantes dos dois lados');
  }
  return out;
}

async function debateRound(admin: SupabaseClient, body: Json): Promise<DebateRecord> {
  const round = Number(body.round ?? 1);
  if (!Number.isInteger(round) || round < 1 || round > DEBATE_ROUNDS) throw new HttpError(400, `round deve ser de 1 a ${DEBATE_ROUNDS}`);

  if (body.debate_id != null) {
    if (!isUuid(body.debate_id)) throw new HttpError(400, 'debate_id inválido');
    const d = await loadDebate(admin, body.debate_id);
    if (hasRound(d, round)) return d;
    if (round > 1 && !hasRound(d, round - 1)) throw new HttpError(409, `a rodada ${round - 1} ainda não terminou`);
    let res: RoundResult;
    try {
      res = await runRound(admin, d.simulation_id, d.participants, d.topic, d.rounds, round);
    } catch (e) {
      await admin.from('idea_simulation_debates').update({ status: 'error' }).eq('id', d.id);
      throw e;
    }
    const saved = await saveRound(admin, d, res);
    await addUsage(admin, d.simulation_id, res.usage);
    return saved;
  }

  if (round !== 1) throw new HttpError(400, 'debate_id obrigatório a partir da rodada 2');
  const simId = body.simulation_id;
  if (!isUuid(simId)) throw new HttpError(400, 'simulation_id inválido');
  const participants = parseParticipants(body.participants);
  const topic = str(body.topic, 300) || null;

  // A linha só nasce com a rodada 1 pronta: falha aqui não deixa debate vazio no histórico.
  const res = await runRound(admin, simId, participants, topic, [], 1);
  const { data, error } = await admin
    .from('idea_simulation_debates')
    .insert({
      simulation_id: simId,
      topic,
      participants,
      rounds: [res.round],
      status: 'running',
      tokens_in: res.usage.input,
      tokens_out: res.usage.output,
    })
    .select(DEBATE_SELECT)
    .single();
  if (error) throw new HttpError(500, error.message);
  await addUsage(admin, simId, res.usage);
  return data as DebateRecord;
}

function debateOut(d: DebateRecord): Json {
  const { id, simulation_id, topic, participants, rounds, outcome, status, created_at } = d;
  return { id, simulation_id, topic, participants, rounds, outcome, status, created_at };
}

// ─── Entrada ───────────────────────────────────────────────────────────────

serveJson(async (req, body) => {
  const { admin } = await requireSuperAdmin(req);
  const mode = body.mode ?? 'persona';
  if (mode === 'persona') return json(await personaChat(admin, body));
  if (mode === 'group') return json({ question: await askGroup(admin, body) });
  if (mode === 'debate_round') return json({ debate: debateOut(await debateRound(admin, body)) });
  throw new HttpError(400, 'mode inválido');
});
