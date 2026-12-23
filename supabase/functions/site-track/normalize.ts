// Regras puras da site-track (sem Deno, testáveis no vitest).

export interface SiteEvent {
  event: string;
  path: string;
  source: string;
  campaign: string;
  device: string;
  profile: string;
  need: string;
}

const EVENTS = new Set(['visit', 'view', 'profile', 'click', 'lead']);
const MAX_EVENTS = 4;

const BOT = /bot|crawl|spider|slurp|headless|lighthouse|preview|facebookexternalhit|whatsapp\/|curl|wget|python|monitor/i;
const PAID = /^(cpc|ppc|cpm|paid.*|ads?|anuncio)$/i;

/** Host do site a partir do header Origin. `null` = não é uma página https. */
export function siteDomain(origin: string | null): string | null {
  const m = /^https:\/\/([a-z0-9.-]+)$/i.exec(origin ?? '');
  return m ? m[1].toLowerCase().replace(/^www\./, '') : null;
}

export function isBot(userAgent: string): boolean {
  return !userAgent || BOT.test(userAgent);
}

export function deviceOf(userAgent: string): string {
  if (/iPad|Tablet|Android(?!.*Mobile)/i.test(userAgent)) return 'tablet';
  return /Mobi|iPhone/i.test(userAgent) ? 'celular' : 'computador';
}

/** Texto curto vindo do navegador: sem controle nem marcação, tamanho limitado. */
export function cleanText(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

const NETWORKS: Array<[RegExp, string]> = [
  [/(^|\.)google\.|googlequicksearchbox/, 'google'],
  [/(^|\.)instagram\.com$|^(instagram|ig)$/, 'instagram'],
  [/(^|\.)(facebook\.com|fb\.com|fb\.me)$|^(facebook|fb|meta)$/, 'facebook'],
  [/(^|\.)(whatsapp\.com|wa\.me)$|^com\.whatsapp|^whatsapp$/, 'whatsapp'],
  [/(^|\.)tiktok\.com$|^tiktok$/, 'tiktok'],
  [/(^|\.)(youtube\.com|youtu\.be)$|^youtube$/, 'youtube'],
  [/(^|\.)bing\.com$|^bing$/, 'bing'],
];

const networkOf = (host: string) => NETWORKS.find(([re]) => re.test(host))?.[1];

/**
 * Origem da visita. utm_source manda; depois o site de onde veio; por último o
 * navegador embutido do app, que costuma abrir link sem informar a origem.
 * Anúncio só com gclid ou utm_medium pago: o fbclid também vem em link orgânico.
 */
export function sourceOf(
  raw: { ref?: unknown; utmSource?: unknown; utmMedium?: unknown; gclid?: unknown },
  userAgent: string,
  domain: string,
): string {
  const utm = cleanText(raw.utmSource, 60).toLowerCase();
  const ref = cleanText(raw.ref, 120).toLowerCase();
  const paid = raw.gclid === true || PAID.test(cleanText(raw.utmMedium, 40));
  const own = ref === domain || ref.endsWith(`.${domain}`);

  let base = 'direto';
  if (utm) base = networkOf(utm) ?? 'outros';
  else if (raw.gclid === true) base = 'google';
  else if (ref && !own) base = networkOf(ref) ?? 'outros';
  else if (/Instagram/i.test(userAgent)) base = 'instagram';
  else if (/FBAN|FBAV/i.test(userAgent)) base = 'facebook';
  else if (/BytedanceWebview|musical_ly/i.test(userAgent)) base = 'tiktok';

  return paid ? `${base}_ads` : base;
}

/** Valida o corpo enviado pelo site. Evento desconhecido é descartado. */
export function parseEvents(body: unknown, userAgent: string, domain: string): SiteEvent[] {
  if (!body || typeof body !== 'object') return [];
  const b = body as Record<string, unknown>;
  const names = Array.isArray(b.events) ? b.events.slice(0, MAX_EVENTS) : [];
  const path = cleanText(b.path, 120);
  if (!path.startsWith('/')) return [];

  const common = {
    path,
    source: sourceOf(b, userAgent, domain),
    campaign: cleanText(b.utmCampaign, 60),
    device: deviceOf(userAgent),
  };
  return [...new Set(names)]
    .filter((n): n is string => typeof n === 'string' && EVENTS.has(n))
    .map((event) => ({
      event,
      ...common,
      profile: event === 'profile' || event === 'click' ? cleanText(b.profile, 40) : '',
      need: event === 'click' ? cleanText(b.need, 40) : '',
    }));
}
