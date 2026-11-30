// Edge Function: voice-claude — cérebro do motor de voz `claude-live`.
// Recebe { agentId, system, messages } do painel, chama a Anthropic Messages API
// em STREAMING com as tools do modo voz (perguntar_bukowiski / encerrar_voz) e
// repassa o SSE cru da Anthropic pro browser (o cliente faz o parse).
//
// Gated: só super-admin (mesmo controle do realtime-session).
// `{ ping: true }` só valida acesso + chave (o cliente usa antes de escolher o motor).
//
// Chave da Anthropic (mesma precedência do worker/src/llm/keys.ts):
//   1. workspaces.credentials.agent_keys[agentId] (provider anthropic)
//   2. workspaces.anthropic_api_key
//   3. workspaces.llm_api_key (só se for chave Anthropic: sk-ant-…)
//   4. env ANTHROPIC_API_KEY
// Secrets opcionais: ANTHROPIC_API_KEY, VOICE_CLAUDE_MODEL (padrão claude-haiku-5-5).
// Deploy: supabase functions deploy voice-claude

import { createClient } from 'jsr:@supabase/supabase-js@2';
import { toAnthropicTools } from '../_shared/voiceTools.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });

const DEFAULT_MODEL = 'claude-haiku-5-5';
const MAX_MESSAGES = 60;
const MAX_SYSTEM = 16000;
const TOOLS = toAnthropicTools();

// Regras fixas de fala (vão junto do prompt do cliente, dentro do bloco cacheado).
const VOICE_RULES = [
  'FORMATO DE SAÍDA: tudo que você escrever vira VOZ (texto → fala, frase a frase). Escreva só o que deve ser falado:',
  'frases curtas, sem markdown, sem emojis, sem listas, sem URLs, sem código. Respostas curtas (1 a 3 frases) salvo pedido explícito.',
  'Antes de chamar perguntar_bukowiski, escreva UMA frase curta avisando o que vai fazer.',
  'Resultados de tarefas que terminam depois chegam como mensagem "[resultado da tarefa ...]": conte o essencial em 2 a 4 frases.',
  'Mensagens "[instrução do sistema] ..." são do painel, não do usuário: siga a instrução sem mencioná-la.',
].join('\n');

type Block = Record<string, unknown>;
type Msg = { role: 'user' | 'assistant'; content: string | Block[] };

function sanitizeMessages(raw: unknown): Msg[] {
  if (!Array.isArray(raw)) return [];
  const out: Msg[] = [];
  for (const m of raw.slice(-MAX_MESSAGES)) {
    if (!m || typeof m !== 'object') continue;
    const role = (m as Msg).role;
    const content = (m as Msg).content;
    if (role !== 'user' && role !== 'assistant') continue;
    if (typeof content === 'string') { if (content.trim()) out.push({ role, content: content.slice(0, 20000) }); continue; }
    if (Array.isArray(content) && content.length) out.push({ role, content });
  }
  return out;
}

async function resolveAnthropicKey(agentId: string | undefined): Promise<string | null> {
  if (agentId) {
    try {
      const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
      const { data: agent } = await admin.from('agents').select('workspace_id').eq('id', agentId).maybeSingle();
      if (agent?.workspace_id) {
        const { data: ws } = await admin.from('workspaces').select('*').eq('id', agent.workspace_id).maybeSingle();
        if (ws) {
          const own = (ws.credentials as { agent_keys?: Record<string, { provider?: string; apiKey?: string }> } | null)?.agent_keys?.[agentId];
          if (own?.provider === 'anthropic' && own.apiKey) return own.apiKey;
          if (typeof ws.anthropic_api_key === 'string' && ws.anthropic_api_key) return ws.anthropic_api_key;
          if (typeof ws.llm_api_key === 'string' && ws.llm_api_key.startsWith('sk-ant-')) return ws.llm_api_key;
        }
      }
    } catch (e) {
      console.error('[voice-claude] lookup de chave no workspace falhou:', (e as Error).message);
    }
  }
  return Deno.env.get('ANTHROPIC_API_KEY') || null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const caller = createClient(url, anonKey, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
  const { data: isAdmin, error: adminErr } = await caller.rpc('is_super_admin');
  if (adminErr || isAdmin !== true) return json({ error: 'forbidden' }, 403);

  let body: { agentId?: string; system?: string; messages?: unknown; ping?: boolean } = {};
  try { body = await req.json(); } catch { return json({ error: 'json inválido' }, 400); }

  const apiKey = await resolveAnthropicKey(body.agentId);
  if (!apiKey) return json({ error: 'chave da Anthropic não configurada (workspace ou ANTHROPIC_API_KEY)' }, 503);
  const model = Deno.env.get('VOICE_CLAUDE_MODEL') || DEFAULT_MODEL;
  if (body.ping) return json({ ok: true, model });

  const messages = sanitizeMessages(body.messages);
  if (!messages.length || messages[0].role !== 'user') return json({ error: 'messages vazio ou não começa com user' }, 400);
  const system = `${typeof body.system === 'string' ? body.system.slice(0, MAX_SYSTEM) : ''}\n\n${VOICE_RULES}`.trim();

  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: req.signal, // cliente abortou (barge-in) → corta o upstream também
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model,
        max_tokens: 1024,
        stream: true,
        // Prompt caching: tools + system ficam no prefixo cacheado (mudam pouco entre turnos).
        system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
        tools: TOOLS,
        tool_choice: { type: 'auto' },
        messages,
      }),
    });
    if (!r.ok || !r.body) {
      const text = await r.text().catch(() => '');
      console.error('[voice-claude] anthropic', r.status, text.slice(0, 300));
      return json({ error: `anthropic ${r.status}`, detail: text.slice(0, 300) }, 502);
    }
    return new Response(r.body, {
      headers: { ...cors, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Voice-Model': model },
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') return new Response(null, { status: 499, headers: cors });
    return json({ error: (e as Error).message }, 500);
  }
});
