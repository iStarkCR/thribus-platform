// Catálogo do que dá pra conectar: diretório público do Claude + apps da conta ChatGPT.
export const CLAUDE_DIRECTORY = 'https://claude.com/connectors';
const RESERVED = new Set(['gpt', 'chatgpt', 'freefall', 'rea', 'chrome-devtools', 'banco-mcp']);

// Primeira que casar vence. Os nomes são as categorias que o painel já usa.
const CATEGORY = [
  ['Imagem, vídeo e design', /designs-media|design|entertainment/i],
  ['Comercial e atendimento', /contacts-leads|sales|marketing|commerce|shopping|retail|legal|business/i],
  ['Dados e finanças', /financ|databases|data-analytics|department-data/i],
  ['Agenda e tarefas', /tickets-tasks|events|notes-memory|productivity/i],
  ['Equipe e agentes', /email-messages|communication|ai-models/i],
  ['Arquivos e código', /files-documents|topic-code|pull-requests|engineering|developer|topic-apis/i],
  ['Análise e qualidade', /logs-errors|papers|reference|education/i],
  ['Internet e navegador', /websites|servers-cloud|travel/i],
];
const categoryOf = (tags) => CATEGORY.find(([, re]) => tags.some((t) => re.test(t)))?.[0] ?? 'Outras';
const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const https = (u) => (/^https:\/\//.test(u ?? '') ? u : null);

/** A página traz os dados em pedaços de texto (Next.js): junta e lê cada conector. */
export function parseClaudeDirectory(html) {
  const text = [...html.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)].map((m) => JSON.parse(`"${m[1]}"`)).join('');
  const out = new Map();
  for (const { index } of text.matchAll(/\{"_id":"/g)) {
    const o = objectAt(text, index);
    if (!o?.slug || !o.title || o.type !== 'remote' || !https(o.serverUrl) || /[{}<>]/.test(o.serverUrl)) continue;
    const slug = o.slug.replace(/-connector$/, '').replace(/[^a-z0-9-]/g, '-').slice(0, 50);
    const id = `claude:${o.slug}`;
    if (!out.has(id)) out.set(id, {
      id, source: 'claude', conn_key: RESERVED.has(slug) ? `${slug}-app` : slug, name: clip(o.title, 120), description: clip(o.oneLiner, 300), author: clip(o.author, 120) || null,
      category: categoryOf(o.categories ?? []), icon_url: https(o.iconUrl), server_url: o.serverUrl, link_url: https(o.directoryUrl), rank: o.rank ?? 90_000,
    });
  }
  return [...out.values()];
}

function objectAt(text, start) {
  let depth = 0;
  let quoted = false;
  for (let i = start; i < text.length && i < start + 20_000; i++) {
    const c = text[i];
    if (quoted) { if (c === '\\') i++; else if (c === '"') quoted = false; continue; }
    if (c === '"') quoted = true;
    else if (c === '{') depth++;
    else if (c === '}' && !--depth) { try { return JSON.parse(text.slice(start, i + 1)); } catch { return null; } }
  }
  return null;
}

/** Os conhecidos do ChatGPT, na ordem em que aparecem no painel. */
const GPT_KNOWN = [
  'Google Drive', 'Gmail', 'Google Calendar', 'GitHub', 'Figma', 'Slack', 'HubSpot', 'Notion', 'Canva', 'Supabase', 'Vercel', 'Dropbox', 'Docusign',
  'Zoom', 'Linear', 'ClickUp', 'Asana', 'Box', 'Higgsfield', 'HeyGen', 'Runway', 'Descript', 'ElevenLabs', 'Metricool', 'Lovable', 'Firecrawl',
];

/** Conhecidos que não vêm na lista do ChatGPT nem entre os plugins que o app dele baixa. */
export const GPT_PLUGINS = [
  'asdk_app_69b31dc2110c8191b8b47dc98fe5a052', // Dropbox
  'asdk_app_69fcc3b7582c81918df4ffae40cb7204', // Docusign
  'asdk_app_69373a13116c819189d046aea1278836', // Zoom
  'asdk_app_69616780bd208191b4fb44ba44f72b61', // Asana
  'asdk_app_6a3293e129088191abf0875820e839da', // Higgsfield
  'asdk_app_69418aad55e08191aa5e437b649ca2e4', // HeyGen
  'asdk_app_6a05e3b201788191be12b590b43e6ce3', // Runway
  'asdk_app_69f0dc45f6048191876c14c1016fe778', // Descript
  'asdk_app_6a8d784b60cc81919aeafbfaeda5fbcf', // ElevenLabs
  'asdk_app_69d73fc8aa5c8191bec1583760b130c7', // Metricool
  'asdk_app_693a0a79ffe48191901173077edcf914', // Lovable
  'asdk_app_6a314a73f8ac819195b0d55e36b9c609', // Firecrawl
];

/** Os da OpenAI (Gmail, Drive, GitHub…) se intercalam com os mais usados do Claude; o resto é o diretório aberto. */
export const parseGptApps = (apps) => {
  // A lista repete apps entre páginas, e o banco recusa o lote com o mesmo id duas vezes.
  const valid = [...new Map(apps.filter((a) => a.id && a.name && https(a.installUrl)).map((a) => [a.id, a])).values()];
  const place = (a) => { const i = GPT_KNOWN.findIndex((n) => n.toLowerCase() === a.name.trim().toLowerCase()); return i < 0 ? GPT_KNOWN.length : i; };
  const official = valid.filter((a) => a.plugin || a.distributionChannel === 'DEFAULT_OAI_CATALOG').sort((a, b) => place(a) - place(b));
  return [...official.map((a, i) => gptApp(a, i * 2)), ...valid.filter((a) => !official.includes(a)).map((a, i) => gptApp(a, 10_000 + i))];
};
function gptApp(a, rank) {
  const icon = a.logoUrl || a.iconAssets?.['256_square'] || a.iconAssets?.original;
  return {
    id: `gpt:${a.id}`, source: 'chatgpt', conn_key: null, name: clip(a.name, 120), description: clip(a.description, 300), author: clip(a.appMetadata?.developer ?? a.branding?.developer, 120) || null,
    category: categoryOf(a.appMetadata?.categories ?? []), icon_url: https(icon?.startsWith('/') ? `https://chatgpt.com${icon}` : icon), server_url: null, link_url: a.installUrl,
    auth: 'chatgpt', connected: Boolean(a.isAccessible), rank,
  };
}
