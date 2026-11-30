// Edge Function: stt-token — token temporário da Deepgram pro STT em streaming
// do motor de voz `claude-live`. A API key fica só aqui; o browser recebe um JWT
// de curta duração e abre o WebSocket direto com a Deepgram.
//
// Sem DEEPGRAM_API_KEY → 501 e o cliente cai pra Web Speech API do navegador.
// Gated: só super-admin.
//
// Secrets: DEEPGRAM_API_KEY (opcional).
// Deploy: supabase functions deploy stt-token

import { createClient } from 'jsr:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const caller = createClient(url, anonKey, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
  const { data: isAdmin, error: adminErr } = await caller.rpc('is_super_admin');
  if (adminErr || isAdmin !== true) return json({ error: 'forbidden' }, 403);

  const apiKey = Deno.env.get('DEEPGRAM_API_KEY');
  if (!apiKey) return json({ error: 'DEEPGRAM_API_KEY não configurada' }, 501);

  try {
    // O token só precisa valer na abertura do WebSocket; a conexão segue depois.
    const r = await fetch('https://api.deepgram.com/v1/auth/grant', {
      method: 'POST',
      headers: { Authorization: `Token ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl_seconds: 60 }),
    });
    const text = await r.text();
    if (!r.ok) {
      console.error('[stt-token] deepgram', r.status, text.slice(0, 300));
      return json({ error: `deepgram ${r.status}` }, 502);
    }
    const data = JSON.parse(text) as { access_token?: string; expires_in?: number };
    if (!data.access_token) return json({ error: 'deepgram sem access_token' }, 502);
    return json({ provider: 'deepgram', token: data.access_token, expires_in: data.expires_in ?? 60 });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
