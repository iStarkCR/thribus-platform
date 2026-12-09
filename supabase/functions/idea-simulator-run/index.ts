// Edge Function: idea-simulator-run — testa uma ideia de produto/negócio com um
// lote de personas sintéticas geradas por UMA IA (gpt-4o-mini). Duas chamadas:
//   1) gera o array de personas (nome, bio, stance, reaction) com perfis variados;
//   2) síntese curta (verdict, top_objections, top_praises, new_angles).
// Persiste simulation + personas + summary via service role e devolve tudo.
// Mesmo esqueleto de improve-prompt (cors, json helper, timeout, validação).
//
// Deploy: supabase functions deploy idea-simulator-run

import { createClient } from 'jsr:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });

const STANCES = ['loves', 'hates', 'skeptical', 'curious', 'neutral'] as const;
type Stance = typeof STANCES[number];

interface RawPersona {
  name?: string;
  bio?: string;
  stance?: string;
  reaction?: string;
}

const PERSONAS_SYSTEM = [
  'Você simula um grupo diverso de pessoas reagindo a uma ideia de produto/negócio.',
  'Gere personas VARIADAS em idade, profissão, renda, região (Brasil), familiaridade com tecnologia e ceticismo.',
  'As reações devem ser CURTAS (máx ~140 caracteres), realistas e em 1a pessoa, PT-BR.',
  'Inclua reações positivas, negativas E inconvenientes reais: preço ("caro demais"), "isso já existe", desconfiança, "eu pagaria", "quero testar", falta de necessidade.',
  'NÃO seja otimista por padrão — distribua as posturas de forma crível (nem tudo é "loves").',
  'stance deve ser um de: loves, hates, skeptical, curious, neutral.',
  'Responda APENAS JSON válido no formato: {"personas":[{"name","bio","stance","reaction"}]}.',
  'bio = perfil curtíssimo (ex: "Ana, 34, dona de salão em BH, aperta o caixa").',
].join(' ');

const SYNTH_SYSTEM = [
  'Você lê as reações de um grupo de personas a uma ideia e sintetiza o que elas revelam.',
  'Seja honesto e direto, PT-BR. NÃO invente consenso que não existe nas reações.',
  'Lembre: são vozes de UMA IA simulando pontos de vista — serve pra achar ângulos, não pra decidir.',
  'Responda APENAS JSON válido: {"verdict": string, "top_objections": string[], "top_praises": string[], "new_angles": string[]}.',
  'verdict = 2-3 frases com o retrato geral (quem gostou, quem odiou, por quê).',
  'top_objections/top_praises/new_angles = 3 a 5 itens curtos cada. new_angles = ângulos/pivôs não óbvios sugeridos pelas reações.',
].join(' ');

function clampStance(s: unknown): Stance {
  return STANCES.includes(s as Stance) ? (s as Stance) : 'neutral';
}

async function callOpenAI(apiKey: string, system: string, user: string, maxTokens: number): Promise<string> {
  const controller = new AbortController();
  const to = setTimeout(() => controller.abort(), 45000);
  try {
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        temperature: 0.9,
        max_tokens: maxTokens,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
      signal: controller.signal,
    });
    if (!r.ok) {
      const detail = await r.text().catch(() => '');
      throw new Error(`openai ${r.status}: ${detail.slice(0, 200)}`);
    }
    const data = await r.json();
    return (data?.choices?.[0]?.message?.content ?? '').trim();
  } finally {
    clearTimeout(to);
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  let body: { idea_text?: string; persona_count?: number; workspace_id?: string | null };
  try { body = await req.json(); } catch { return json({ error: 'json inválido' }, 400); }

  const ideaText = (typeof body.idea_text === 'string' ? body.idea_text : '').trim();
  if (!ideaText) return json({ error: 'descreva a ideia' }, 400);
  if (ideaText.length > 4000) return json({ error: 'ideia muito longa (máx 4000 chars)' }, 400);

  const personaCount = Math.max(6, Math.min(50, Math.round(Number(body.persona_count) || 28)));
  const workspaceId = (typeof body.workspace_id === 'string' && body.workspace_id) ? body.workspace_id : null;

  const admin = createClient(url, serviceKey);

  // Chave OpenAI: pega a primeira configurada em agent_voice_config (padrão do repo);
  // cai pra env global OPENAI_API_KEY.
  const { data: cfg } = await admin
    .from('agent_voice_config')
    .select('api_key')
    .eq('provider', 'openai')
    .not('api_key', 'is', null)
    .limit(1)
    .maybeSingle();
  const apiKey = cfg?.api_key || Deno.env.get('OPENAI_API_KEY');
  if (!apiKey) return json({ error: 'sem chave OpenAI configurada' }, 400);

  // Cria a simulação já em running (pra aparecer no histórico mesmo se falhar depois).
  const { data: simRow, error: simErr } = await admin
    .from('idea_simulations')
    .insert({ workspace_id: workspaceId, idea_text: ideaText, status: 'running' })
    .select('id')
    .single();
  if (simErr || !simRow) return json({ error: `falha ao criar simulação: ${simErr?.message ?? '?'}` }, 500);
  const simId = simRow.id as string;

  try {
    // 1) Personas
    const personasRaw = await callOpenAI(
      apiKey,
      PERSONAS_SYSTEM,
      `Ideia a testar:\n"""${ideaText.slice(0, 4000)}"""\n\nGere exatamente ${personaCount} personas distintas reagindo a essa ideia.`,
      3200,
    );
    let personas: RawPersona[] = [];
    try {
      const parsed = JSON.parse(personasRaw);
      personas = Array.isArray(parsed?.personas) ? parsed.personas : (Array.isArray(parsed) ? parsed : []);
    } catch {
      throw new Error('resposta de personas não era JSON válido');
    }
    personas = personas
      .filter((p) => p && typeof p.name === 'string' && p.name.trim())
      .slice(0, personaCount);
    if (personas.length === 0) throw new Error('nenhuma persona gerada');

    const personaRows = personas.map((p) => ({
      simulation_id: simId,
      name: (p.name ?? '').toString().slice(0, 120),
      bio: (p.bio ?? '').toString().slice(0, 400) || null,
      stance: clampStance(p.stance),
      reaction_text: (p.reaction ?? '').toString().slice(0, 400) || null,
    }));
    const { data: insertedPersonas, error: pErr } = await admin
      .from('idea_simulation_personas')
      .insert(personaRows)
      .select('id, name, bio, stance, reaction_text, created_at');
    if (pErr) throw new Error(`falha ao salvar personas: ${pErr.message}`);

    // 2) Síntese
    const reactionsDigest = personaRows
      .map((p) => `- ${p.name} [${p.stance}]: ${p.reaction_text ?? '(sem reação)'}`)
      .join('\n');
    const synthRaw = await callOpenAI(
      apiKey,
      SYNTH_SYSTEM,
      `Ideia:\n"""${ideaText.slice(0, 2000)}"""\n\nReações das ${personaRows.length} personas:\n${reactionsDigest.slice(0, 6000)}`,
      900,
    );
    let summary: Record<string, unknown>;
    try {
      summary = JSON.parse(synthRaw);
    } catch {
      summary = { verdict: synthRaw.slice(0, 1000), top_objections: [], top_praises: [], new_angles: [] };
    }

    await admin
      .from('idea_simulations')
      .update({ status: 'done', summary })
      .eq('id', simId);

    return json({
      id: simId,
      idea_text: ideaText,
      status: 'done',
      summary,
      personas: insertedPersonas ?? [],
    }, 200);
  } catch (e) {
    const msg = (e as Error).name === 'AbortError' ? 'timeout ao chamar OpenAI' : (e as Error).message;
    await admin.from('idea_simulations').update({ status: 'error', error: msg.slice(0, 500) }).eq('id', simId);
    return json({ error: msg, id: simId }, 502);
  }
});
