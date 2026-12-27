/** Marca de cada ferramenta: o nome é o do arquivo em src/assets/brands. Sem marca própria = sem logo. */
import type { CatalogTool } from '@/lib/toolCatalog';

const BY_KEY: Record<string, string> = {
  'mcp:gpt': 'openai',
  'app:chrome': 'chrome',
  'agent:n8n-expert': 'n8n',
  'agent:bukowiski-bi': 'power-bi',
  'agent:migration-checker': 'supabase',
  'script:google-maps-scraper-kit': 'google-maps',
  'script:setup_drive_folder.py': 'google-drive',
  'script:generate-ig-assets.js': 'instagram',
  'script:safe-deploy.sh': 'vercel',
  'script:sync-tunnel-url.sh': 'cloudflare',
  'script:sync-prompt.sh': 'supabase',
  'http:bukowiski_claude_code': 'claude',
};

// Só pra conector, cujo nome é o do serviço: num nome livre, "drive" casaria com "test_drive".
const BY_NAME: Array<[RegExp, string]> = [
  [/figma/i, 'figma'], [/gmail/i, 'gmail'], [/google calendar/i, 'google-calendar'], [/drive/i, 'google-drive'], [/excel/i, 'excel'],
  [/netlify/i, 'netlify'], [/n8n/i, 'n8n'], [/chrome/i, 'chrome'], [/three\.?js/i, 'threejs'], [/higgsf/i, 'higgsfield'], [/canva/i, 'canva'],
  [/slack/i, 'slack'], [/notion/i, 'notion'], [/github/i, 'github'], [/supabase/i, 'supabase'], [/vercel/i, 'vercel'], [/cloudflare/i, 'cloudflare'], [/whatsapp/i, 'whatsapp'],
];

export const brandByName = (name: string) => BY_NAME.find(([re]) => re.test(name))?.[1] ?? null;

export function toolBrand(t: Pick<CatalogTool, 'key' | 'name' | 'origin' | 'kind'>): string | null {
  if (BY_KEY[t.key]) return BY_KEY[t.key];
  if (t.kind === 'conector' || (t.kind === 'app' && t.origin === 'claude')) return brandByName(t.name);
  if (t.origin === 'chatgpt') return 'openai';
  return t.origin === 'claude' ? 'claude' : null;
}
