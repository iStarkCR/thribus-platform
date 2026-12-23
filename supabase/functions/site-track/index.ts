// Edge Function: site-track — recebe visitas e cliques dos sites cadastrados em
// `tracked_sites` e soma nas contagens do dia (migration 20261222_site_metrics).
//
// Pública por natureza: quem chama é o navegador do visitante. O site é identificado
// pelo header Origin, que precisa bater com um domínio cadastrado. O IP serve só pra
// limitar abuso em memória; não é gravado nem logado.
//
// Corpo (text/plain, via sendBeacon, pra não gerar preflight):
//   { events: ['visit','view'], path: '/', ref, utmSource, utmMedium, utmCampaign,
//     gclid: true, profile, need }
// Responde sempre 204: o site não depende da resposta.
//
// Deploy: supabase functions deploy site-track --no-verify-jwt

import { createClient } from 'jsr:@supabase/supabase-js@2';
import { isBot, parseEvents, siteDomain } from './normalize.ts';

const MAX_BODY = 2048;
const MAX_PER_MINUTE = 60;

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

let windowStart = 0;
const hits = new Map<string, number>();

function overLimit(ip: string): boolean {
  const now = Date.now();
  if (now - windowStart > 60_000) {
    windowStart = now;
    hits.clear();
  }
  const n = (hits.get(ip) ?? 0) + 1;
  hits.set(ip, n);
  return n > MAX_PER_MINUTE;
}

const done = () => new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': '*' } });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return done();

  const domain = siteDomain(req.headers.get('origin'));
  const userAgent = req.headers.get('user-agent') ?? '';
  if (!domain || isBot(userAgent)) return done();

  const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? '';
  if (overLimit(ip)) return done();

  const text = await req.text();
  if (text.length > MAX_BODY) return done();

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return done();
  }

  const events = parseEvents(body, userAgent, domain);
  if (events.length === 0) return done();

  const { error } = await db.rpc('track_site_events', { p_domain: domain, p_events: events });
  if (error) console.error('[site-track]', error.message);
  return done();
});
