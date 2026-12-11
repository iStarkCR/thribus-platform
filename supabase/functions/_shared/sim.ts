// Helpers compartilhados das Edge Functions do Simulador de Ideias
// (idea-simulator-extract / -prepare / -run / -chat).
//
// • gate: só super-admin dispara chamadas pagas (antes qualquer JWT, inclusive
//   a anon key do bundle, conseguia).
// • chave OpenAI: SIMULATOR_OPENAI_API_KEY → OPENAI_API_KEY. NUNCA a
//   agent_voice_config de um agente (cobraria na key de cliente).
// • callOpenAI: json_schema strict, max_completion_tokens, usage → custo.
//
// As listas de enum abaixo espelham src/lib/ideaSimModel.ts — mantenha em sincronia.

import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2';

export const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export class OpenAIError extends Error {
  constructor(public status: number, message: string, public retryAfterMs: number | null = null) { super(message); }
}

/** Valida o JWT do caller e exige super-admin. O uid vem do token, nunca do body. */
export async function requireSuperAdmin(req: Request): Promise<{ uid: string; admin: SupabaseClient }> {
  const url = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const authHeader = req.headers.get('Authorization') ?? '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) throw new HttpError(401, 'não autenticado');

  const admin = createClient(url, serviceKey);
  const { data: userData, error: uErr } = await admin.auth.getUser(token);
  if (uErr || !userData?.user) throw new HttpError(401, 'sessão inválida');

  const caller = createClient(url, anonKey, { global: { headers: { Authorization: `Bearer ${token}` } } });
  const { data: isAdmin, error: aErr } = await caller.rpc('is_super_admin');
  if (aErr || isAdmin !== true) throw new HttpError(403, 'forbidden: só super-admin usa o simulador');

  return { uid: userData.user.id, admin };
}

export function openaiKey(): string {
  const k = Deno.env.get('SIMULATOR_OPENAI_API_KEY') || Deno.env.get('OPENAI_API_KEY');
  if (!k) throw new HttpError(500, 'sem chave OpenAI configurada (defina o secret SIMULATOR_OPENAI_API_KEY)');
  return k;
}

export const MODEL = Deno.env.get('SIMULATOR_MODEL') || 'gpt-4o-mini';

// USD por 1M tokens (input, output) — mesmos valores de src/lib/pricing.ts.
const PRICES: Record<string, [number, number]> = {
  'gpt-4o-mini': [0.15, 0.60],
  'gpt-4o': [2.50, 10.00],
  'gpt-5': [1.25, 10.00],
  'gpt-5-mini': [0.25, 2.00],
  'gpt-5-nano': [0.10, 0.40],
};

export interface Usage { input: number; output: number; cached: number; costUsd: number }

export const ZERO_USAGE: Usage = { input: 0, output: 0, cached: 0, costUsd: 0 };

export function sumUsage(...us: Usage[]): Usage {
  return us.reduce((a, u) => ({
    input: a.input + u.input,
    output: a.output + u.output,
    cached: a.cached + u.cached,
    costUsd: a.costUsd + u.costUsd,
  }), { ...ZERO_USAGE });
}

function usageFrom(model: string, raw: Record<string, unknown> | undefined): Usage {
  const input = Number(raw?.prompt_tokens ?? 0);
  const output = Number(raw?.completion_tokens ?? 0);
  const cached = Number((raw?.prompt_tokens_details as { cached_tokens?: number } | undefined)?.cached_tokens ?? 0);
  const [pin, pout] = PRICES[model] ?? PRICES['gpt-4o-mini'];
  // Prompt cache da OpenAI cobra metade do input cacheado.
  const costUsd = ((input - cached) * pin + cached * pin * 0.5 + output * pout) / 1e6;
  return { input, output, cached, costUsd };
}

export interface JsonSchemaSpec { name: string; schema: Record<string, unknown> }

export interface CallOpts {
  system: string;
  /** String, ou partes de conteúdo multimodal (ex: {type:'file', file:{...}}). */
  user: string | Array<Record<string, unknown>>;
  schema?: JsonSchemaSpec;
  maxCompletionTokens: number;
  temperature?: number;
  timeoutMs?: number;
  model?: string;
}

export interface CallResult<T> { data: T; usage: Usage; finishReason: string }

/**
 * Chamada única ao Chat Completions. Com `schema`, usa response_format
 * json_schema strict e devolve o objeto já parseado.
 * Erros: OpenAIError(status) — 429 traz retryAfterMs; 413 = resposta truncada
 * (finish_reason=length: o caller deve dividir o trabalho); 422 = recusa.
 */
export async function callOpenAI<T = string>(opts: CallOpts): Promise<CallResult<T>> {
  const model = opts.model ?? MODEL;
  const reasoning = /^(gpt-5|o\d)/.test(model);
  const body: Record<string, unknown> = {
    model,
    max_completion_tokens: opts.maxCompletionTokens,
    messages: [
      { role: 'system', content: opts.system },
      { role: 'user', content: opts.user },
    ],
  };
  // Modelos de raciocínio (gpt-5*, o*) não aceitam temperature.
  if (!reasoning && opts.temperature !== undefined) body.temperature = opts.temperature;
  if (opts.schema) {
    body.response_format = {
      type: 'json_schema',
      json_schema: { name: opts.schema.name, strict: true, schema: opts.schema.schema },
    };
  }

  const controller = new AbortController();
  const to = setTimeout(() => controller.abort(), opts.timeoutMs ?? 110_000);
  let r: Response;
  try {
    r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${openaiKey()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (e) {
    clearTimeout(to);
    if ((e as Error).name === 'AbortError') throw new OpenAIError(504, 'timeout ao chamar OpenAI');
    throw new OpenAIError(502, `falha de rede com OpenAI: ${(e as Error).message}`);
  }
  clearTimeout(to);

  if (!r.ok) {
    const detail = (await r.text().catch(() => '')).slice(0, 300);
    const ms = Number(r.headers.get('retry-after-ms'));
    const s = Number(r.headers.get('retry-after'));
    const retry = Number.isFinite(ms) && ms > 0 ? ms : (Number.isFinite(s) && s > 0 ? s * 1000 : null);
    throw new OpenAIError(r.status === 429 ? 429 : 502, `openai ${r.status}: ${detail}`, retry);
  }

  const data = await r.json();
  const choice = data?.choices?.[0];
  const usage = usageFrom(model, data?.usage);
  if (choice?.message?.refusal) throw new OpenAIError(422, `o modelo recusou: ${String(choice.message.refusal).slice(0, 200)}`);
  const finishReason = String(choice?.finish_reason ?? '');
  if (finishReason === 'length') throw new OpenAIError(413, 'resposta truncada (limite de tokens) — divida o lote');

  const content = String(choice?.message?.content ?? '').trim();
  if (!opts.schema) return { data: content as unknown as T, usage, finishReason };
  try {
    return { data: JSON.parse(content) as T, usage, finishReason };
  } catch {
    throw new OpenAIError(502, 'resposta da OpenAI não era JSON válido');
  }
}

/** Soma tokens/custo na simulação (best-effort: nunca derruba a request). */
export async function addUsage(admin: SupabaseClient, simId: string, u: Usage): Promise<void> {
  if (!u.input && !u.output) return;
  try {
    await admin.rpc('idea_sim_add_usage', { p_sim: simId, p_in: u.input, p_out: u.output, p_cost: Number(u.costUsd.toFixed(6)) });
  } catch { /* custo é informativo */ }
}

/** Converte qualquer erro em resposta JSON com status coerente. */
export function errorResponse(e: unknown): Response {
  if (e instanceof HttpError) return json({ error: e.message }, e.status);
  if (e instanceof OpenAIError) {
    return json({ error: e.message, retry_after_ms: e.retryAfterMs }, e.status);
  }
  return json({ error: (e as Error)?.message ?? 'erro inesperado' }, 500);
}

/** Esqueleto: CORS, método, JSON do body e tratamento de erro. */
export function serveJson(handler: (req: Request, body: Record<string, unknown>) => Promise<Response>): void {
  Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
    if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
    let body: Record<string, unknown>;
    try { body = await req.json(); } catch { return json({ error: 'json inválido' }, 400); }
    try {
      return await handler(req, body ?? {});
    } catch (e) {
      console.error('[idea-simulator]', e);
      return errorResponse(e);
    }
  });
}

// ─── Enums (espelho de src/lib/ideaSimModel.ts) ────────────────────────────

export const STANCE_BY_ATTITUDE: Record<string, string> = {
  '2': 'loves', '1': 'curious', '0': 'neutral', '-1': 'skeptical', '-2': 'hates',
};
export const INTENTS = ['certeza_sim', 'provavel_sim', 'talvez', 'provavel_nao', 'certeza_nao'] as const;
export const OBJECTION_CATEGORIES = ['preco', 'confianca', 'ja_existe', 'nao_preciso', 'complexidade', 'privacidade', 'timing', 'outro'] as const;
export const PRAISE_CATEGORIES = ['valor', 'praticidade', 'economia', 'inovacao', 'confianca', 'outro'] as const;
export const SEVERITIES = ['nenhuma', 'contornavel', 'bloqueante'] as const;
export const PREDISPOSITIONS = ['entusiasta', 'aberto', 'neutro', 'cetico', 'resistente'] as const;
export const RECOMMENDATIONS = ['seguir', 'ajustar', 'pivotar', 'abandonar'] as const;
export const PRICE_UNITS = ['mes', 'ano', 'unico', 'uso'] as const;

// ─── Sanitização ───────────────────────────────────────────────────────────

export function str(v: unknown, max: number): string {
  return (typeof v === 'string' ? v : v == null ? '' : String(v)).trim().slice(0, max);
}

export function strList(v: unknown, maxItems: number, maxLen: number): string[] {
  return Array.isArray(v) ? v.map((x) => str(x, maxLen)).filter(Boolean).slice(0, maxItems) : [];
}

export function oneOf<T extends string>(v: unknown, list: readonly T[], fallback: T): T {
  return list.includes(v as T) ? (v as T) : fallback;
}

export function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

export function clampMoney(v: unknown): number | null {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(Math.min(n, 1e9) * 100) / 100;
}

export function isUuid(v: unknown): v is string {
  return typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
}
