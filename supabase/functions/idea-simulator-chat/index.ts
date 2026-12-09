// Edge Function: idea-simulator-chat — conversa 1:1 com uma persona sintética de
// uma simulação. Carrega a persona (bio+stance) e a ideia original, monta um
// system prompt "você É essa pessoa", chama gpt-4o-mini com o histórico daquela
// persona (idea_simulation_messages), salva a msg do usuário + a resposta, devolve.
// Mesmo esqueleto de improve-prompt (cors, json helper, timeout, validação).
//
// Deploy: supabase functions deploy idea-simulator-chat

import { createClient } from 'jsr:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });

const STANCE_PT: Record<string, string> = {
  loves: 'você AMOU a ideia',
  hates: 'você DETESTOU a ideia',
  skeptical: 'você está CÉTICO sobre a ideia',
  curious: 'você está CURIOSO sobre a ideia',
  neutral: 'você está NEUTRO / indiferente sobre a ideia',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  let body: { persona_id?: string; message?: string };
  try { body = await req.json(); } catch { return json({ error: 'json inválido' }, 400); }

  const personaId = (typeof body.persona_id === 'string' ? body.persona_id : '').trim();
  if (!personaId) return json({ error: 'persona_id obrigatório' }, 400);
  const message = (typeof body.message === 'string' ? body.message : '').trim();
  if (!message) return json({ error: 'mensagem vazia' }, 400);
  if (message.length > 2000) return json({ error: 'mensagem muito longa' }, 400);

  const admin = createClient(url, serviceKey);

  // Carrega persona + ideia original (join via simulation_id).
  const { data: persona, error: pErr } = await admin
    .from('idea_simulation_personas')
    .select('id, name, bio, stance, reaction_text, simulation_id, idea_simulations(idea_text)')
    .eq('id', personaId)
    .maybeSingle();
  if (pErr || !persona) return json({ error: 'persona não encontrada' }, 404);

  const ideaText = (persona as { idea_simulations?: { idea_text?: string } }).idea_simulations?.idea_text ?? '';

  // Chave OpenAI: primeira configurada em agent_voice_config; cai pra env global.
  const { data: cfg } = await admin
    .from('agent_voice_config')
    .select('api_key')
    .eq('provider', 'openai')
    .not('api_key', 'is', null)
    .limit(1)
    .maybeSingle();
  const apiKey = cfg?.api_key || Deno.env.get('OPENAI_API_KEY');
  if (!apiKey) return json({ error: 'sem chave OpenAI configurada' }, 400);

  // Histórico daquela persona (ordem cronológica).
  const { data: history } = await admin
    .from('idea_simulation_messages')
    .select('role, content')
    .eq('persona_id', personaId)
    .order('created_at', { ascending: true })
    .limit(40);

  const system = [
    `Você É ${persona.name}. ${persona.bio ?? ''}`.trim(),
    `Sua reação inicial à ideia foi: "${persona.reaction_text ?? ''}". Em resumo, ${STANCE_PT[persona.stance] ?? 'você tem uma opinião sobre a ideia'}.`,
    `A ideia em discussão é:\n"""${ideaText.slice(0, 2000)}"""`,
    'Responda SEMPRE em 1a pessoa, como essa pessoa, em PT-BR, curto (1-3 frases), com personalidade e coerência com sua postura.',
    'Você NÃO é um assistente. Não quebre o personagem, não diga que é uma IA. Pode discordar, questionar e trazer sua vivência.',
  ].join('\n');

  const messages = [
    { role: 'system', content: system },
    ...((history ?? []).map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }))),
    { role: 'user', content: message },
  ];

  const controller = new AbortController();
  const to = setTimeout(() => controller.abort(), 20000);
  try {
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'gpt-4o-mini', temperature: 0.85, max_tokens: 400, messages }),
      signal: controller.signal,
    });
    if (!r.ok) {
      const detail = await r.text().catch(() => '');
      return json({ error: `openai ${r.status}`, detail: detail.slice(0, 200) }, 502);
    }
    const data = await r.json();
    const reply = (data?.choices?.[0]?.message?.content ?? '').trim();

    // Persiste user + assistant.
    await admin.from('idea_simulation_messages').insert([
      { persona_id: personaId, role: 'user', content: message },
      { persona_id: personaId, role: 'assistant', content: reply },
    ]);

    return json({ reply }, 200);
  } catch (e) {
    return json({ error: (e as Error).name === 'AbortError' ? 'timeout' : 'falha ao chamar OpenAI' }, 502);
  } finally {
    clearTimeout(to);
  }
});
