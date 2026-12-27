// Regras do catálogo de skills (sem disco nem banco): ler e editar o SKILL.md,
// esconder segredos, classificar origem/setor e decidir quem pode usar.
import { createHash } from 'node:crypto';

export const sha = (s) => createHash('sha256').update(s).digest('hex');
export const SLUG = /^[a-z0-9][a-z0-9_-]{0,63}$/;
// Fontes cujo arquivo é do Charles: dá pra editar e pra ligar/desligar (skillOverrides
// não afeta skill de plugin; as do app Claude nem passam pelo CLI).
export const EDITABLE = new Set(['personal', 'command', 'panel']);
export const SWITCHABLE = new Set([...EDITABLE, 'bundled']);
export const GPT_SOURCES = new Set(['gpt', 'gpt-app']);

// ─── SKILL.md ───────────────────────────────────────────────────────────────
function split(md) {
  const m = md.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/);
  return m ? { fm: m[1].split(/\r?\n/), body: m[2] } : { fm: null, body: md };
}

/** Linhas [início, fim) do campo no frontmatter, com as continuações indentadas. */
function fieldRange(fm, key) {
  const start = fm.findIndex((l) => l.startsWith(`${key}:`));
  if (start < 0) return null;
  let end = start + 1;
  while (end < fm.length && (/^\s+\S/.test(fm[end]) || (fm[end].trim() === '' && /^\s+\S/.test(fm[end + 1] ?? '')))) end++;
  return [start, end];
}

function readField(fm, key) {
  const range = fm && fieldRange(fm, key);
  if (!range) return '';
  const first = fm[range[0]].slice(key.length + 1).trim();
  const rest = fm.slice(range[0] + 1, range[1]).map((l) => l.trim());
  if (/^[>|][+-]?\d*$/.test(first)) return rest.join(first[0] === '|' ? '\n' : ' ').trim();
  const text = [first, ...rest].join(' ').trim();
  if (/^".*"$/s.test(text)) { try { return JSON.parse(text); } catch { return text.slice(1, -1); } }
  if (/^'.*'$/s.test(text)) return text.slice(1, -1).replaceAll("''", "'");
  return text;
}

function yamlValue(text) {
  const line = text.replace(/\s*\n\s*/g, ' ').trim();
  return /^[\s"'>|&*!%@`[\]{}#,?:-]|: |:$| #/.test(line) ? JSON.stringify(line) : line;
}

export function parseSkill(md) {
  const { fm, body } = split(md);
  return { name: readField(fm, 'name'), description: readField(fm, 'description'), body: body.trim() };
}

/** Troca só descrição e corpo; o resto do frontmatter (allowed-tools, metadata…) fica como está. */
export function editSkill(md, { description, body }) {
  const cur = parseSkill(md);
  const fm = split(md).fm ?? [];
  if (description !== cur.description) {
    const range = fieldRange(fm, 'description');
    const line = `description: ${yamlValue(description)}`;
    if (range) fm.splice(range[0], range[1] - range[0], line);
    else fm.push(line);
  }
  return `---\n${fm.join('\n')}\n---\n\n${body.trim()}\n`;
}

export const newSkill = (s) => editSkill(`---\nname: ${s.slug}\n---\n`, { description: s.description ?? '', body: s.body });

// ─── Segredos ───────────────────────────────────────────────────────────────
// Chave escrita no arquivo não vai pro banco: sobe `[segredo:hash]` e a ponte devolve
// o valor na hora de gravar. Falso positivo não estraga nada, porque é reversível.
const SECRETS = [
  /\beyJ[\w-]{15,}\.[\w-]{15,}(?:\.[\w-]+)?/g,
  /\b(?:sk|rk|pk|whsec|sbp|sb_secret|nfp|vcp|gh[pousr]|github_pat|xox[abps]|EAA|AIza|glpat)[-_]?[\w-]{20,}/g,
  /\$aact_[\w:-]{10,}/g,
  /(?:password|passwd|senha|secret|token|api[_-]?key|pwd)\w*["']?\s*[:=]\s*["']?([^\s"'`<>{}()$|,;\\]{8,})/gi,
  /\w+:\/\/[^\s:/@]+:([^\s@/$<>{}]{6,})@/g,
];
const looksReal = (v) => new Set(v).size >= 7 && /\d/.test(v) && /[a-z]/i.test(v);

export function findSecrets(text) {
  const found = new Set();
  for (const re of SECRETS) for (const m of text.matchAll(re)) if (looksReal(m[1] ?? m[0])) found.add(m[1] ?? m[0]);
  return [...found].sort((a, b) => b.length - a.length);
}

/** Tamanho de chave de API. Os curtos também são mascarados, mas costumam ser exemplo de documentação. */
export const isKey = (v) => v.length >= 20;

const tag = (v) => `[segredo:${sha(v).slice(0, 8)}]`;
export const maskSecrets = (text, secrets = findSecrets(text)) => secrets.reduce((t, v) => t.replaceAll(v, tag(v)), text);

export function unmaskSecrets(text, original) {
  const values = new Map(findSecrets(original).map((v) => [tag(v), v]));
  return text.replace(/\[segredo:[0-9a-f]{8}\]/g, (t) => {
    if (!values.has(t)) throw new Error(`${t} não existe mais no arquivo do Mac`);
    return values.get(t);
  });
}

// ─── O que falta no GPT ─────────────────────────────────────────────────────
// O GPT da ponte roda sem rede, sem credencial e sem controlar o Mac. Lido do texto:
// é uma estimativa pra escolher o padrão, e o painel deixa trocar.
const NEEDS = {
  credencial: /\.thribus\/|credentials[\w.-]*\.md|(?:source|cat|\.)\s+\S*\.env\b|\b(?:api[_ -]?key|access[_ -]?token|bearer)\b/i,
  rede: /\b(?:curl|wget|ssh|scp|psql|mysql|yt-dlp|gallery-dl|gcloud|npx|pip3? install|npm (?:i|install)|git (?:clone|push|pull))\b|\bfetch\(|https?:\/\/(?:api|graph)\./i,
  mac: /\bosascript\b|\bscreencapture\b|\bopen -a\b|\bxcodebuild\b|\bsimctl\b/,
  'arquivo de outra pasta': /\b(?:node|python3?|bash|sh|cat|sqlite3|ls|cd)\s+["']?(?:~|\$HOME)\/(?!\.claude\/skills\/)/,
  'ferramenta do Claude': /\bmcp__|\bsubagent|\bagent `|\bTask tool\b|\bWebFetch\b/i,
};
export const gptNeeds = (md) => Object.keys(NEEDS).filter((k) => NEEDS[k].test(md) || (k === 'credencial' && findSecrets(md).some(isKey)));

/** Motores em que a skill nasce ligada. Nos dois só quando o GPT consegue fazer inteira. */
export function defaultEngines(source, needs) {
  if (GPT_SOURCES.has(source)) return ['gpt'];
  return EDITABLE.has(source) && !needs.length ? ['claude', 'gpt'] : ['claude'];
}

// ─── Origem e setor (só na primeira vez; depois vale o que estiver no painel) ─
const OURS = new Set(['apple-calendar', 'apple-reminders', 'lgpd-export', 'supabase-migration', 'workspace-aware-feature', 'n8n-automation']);
export function originOf({ slug, source, linked }, md) {
  if (GPT_SOURCES.has(source)) return 'chatgpt';
  if (source === 'command' || source === 'panel') return 'bukowiski';
  if (source !== 'personal' || linked) return 'claude';
  return OURS.has(slug) || /thribus|bukowiski|texnet|\bcharles\b/i.test(md) ? 'bukowiski' : 'claude';
}

const SECTORS = {
  gestao: ['apple-calendar', 'apple-mail', 'apple-notes', 'apple-reminders', 'mac-system', 'bukowiski', 'bukowiski-memory', 'summarize',
    'productivity', 'schedule', 'loop', 'enterprise-search', 'operations', 'human-resources', 'cowork-plugin-management', 'slack-by-salesforce',
    'docs', 'docx', 'pdf', 'pptx', 'doc-coauthoring', 'google-workspace', 'internal-comms', 'import-memory', 'consolidate-memory', 'morning',
    'setup-', 'explain-usage', 'chrome-browser', 'computer-use', 'deep-research',
    'documents', 'presentations', 'template-creator', 'openai-templates', 'pages', 'plan', 'work-pets'],
  desenvolvimento: ['supabase-api', 'supabase-migration', 'migration', 'workspace-aware-feature', 'commit-br', 'review', 'n8n', 'n8n-automation',
    'vercel-api', 'netlify-api', 'graphify', 'xtool-ios-development', 'reverse-', 'raea', 'bevy', 'threejs', 'engineering', 'code-review',
    'claude-api', 'simplify', 'run', 'pdfshift-api', 'verify', 'debug', 'batch', 'update-config', 'fewer-permission-prompts',
    'mcp-builder', 'skill-creator', 'web-artifacts-builder', 'android-widget-builder', 'iphone-widget-builder', 'design-sync',
    'openai-docs', 'skill-installer', 'review-agent', 'create-statusline', 'match-settings-to-the-task', 'plugin-management', 'sites'],
  'qa-testes': ['pentest-thribus', 'talki-api-test-channel'],
  'infra-seguranca': ['thribus-vps', 'coolify-api', 'cloudflare-api', 'hostinger-api', 'kinghost-api', 'gcloud', 'openai-usage'],
  'dados-bi': ['xlsx', 'spreadsheets', 'visualize', 'thribus-db', 'thribus-pg', 'ixc-db', 'power-bi', 'bi', 'data', 'dataviz', 'thribus-report-standard', 'thribus-hub-publish'],
  comercial: ['kommo-api', 'rdstation-api', 'google-maps-scraper', 'proposal', 'objection', 'sales', 'apollo', 'common-room'],
  produto: ['product-management', 'insight', 'design', 'interface-craft'],
  suporte: ['digisac-lifetime', 'szchat-api', 'pdc-crm-talki', 'customer-support', 'clinica-nas-nuvens-api', 'bicho-certo-api', 'seu-genio-api',
    'geogrid-api', 'ispcloud-vtal'],
  'receita-crescimento': ['asaas-api', 'stripe-api', 'bling-api', 'bradesco-api', 'texnet-reajuste-contratos', 'finance'],
  governanca: ['lgpd-export', 'legal'],
  'amanda-lima-mkt': ['imagegen', 'audiogen', 'video-tool', 'meta-api', 'thribus-social', 'thribus-vsl', 'instagram-download', 'edicao-profissional', 'elevenlabs-api', 'ffmpeg-skill',
    'gsap-', 'higgsfield-', 'hyperframes', 'hypit', 'media-use', 'rea-video', 'swipe-graph', 'video-decompiler', 'watch', 'blender', 'unslop',
    'marketing', 'brand-voice', 'claude-seo', 'claude-design', 'algorithmic-art', 'brand-guidelines', 'canvas-design', 'slack-gif-creator', 'theme-factory'],
};
export function sectorOf({ slug, plugin_name }) {
  const key = plugin_name && plugin_name !== 'anthropic-skills' ? plugin_name : slug.split(':').pop();
  let best = null;
  for (const [sector, names] of Object.entries(SECTORS)) {
    for (const n of names) {
      const hit = key === n || key.startsWith(n.endsWith('-') ? n : `${n}-`);
      if (hit && n.length > (best?.n.length ?? 0)) best = { sector, n };
    }
  }
  return best?.sector ?? null;
}

// ─── Acesso e liga/desliga ──────────────────────────────────────────────────
export const canUse = (s, agent) => !s.access_restricted
  || s.access_agent_ids.includes(agent.id) || Boolean(agent.sector_id && s.access_sector_ids.includes(agent.sector_id));

const runsOn = (s, engine) => s.enabled && s.engines.includes(engine);
/** Desligadas pra todo mundo no Claude Code (settings.json). */
export const offInClaude = (skills) => skills.filter((s) => SWITCHABLE.has(s.source) && !runsOn(s, 'claude')).map((s) => s.slug).sort();
/** As que este colaborador pode chamar no Claude (menu `/` do chat). */
export const claudeAllowed = (skills, agent) => skills.filter((s) => !s.source.startsWith('gpt') && !s.missing_since && runsOn(s, 'claude') && canUse(s, agent));
/** Do Mac que este colaborador recebe no GPT. */
export const gptAllowed = (skills, agent) => skills.filter((s) => EDITABLE.has(s.source) && runsOn(s, 'gpt') && canUse(s, agent));
/** Do próprio GPT que ele não pode usar, pelo nome que o Codex conhece. */
export const gptBlocked = (skills, agent) => skills
  .filter((s) => s.source === 'gpt' && !(runsOn(s, 'gpt') && canUse(s, agent))).map((s) => s.slug.slice(4));

/** Skills que este colaborador não pode ver, no formato do `claude --settings`. */
export const hiddenFor = (skills, agent) => skills
  .filter((s) => SWITCHABLE.has(s.source) && runsOn(s, 'claude') && !canUse(s, agent)).map((s) => s.slug).sort();

/** Junta os desligados do painel ao settings.json sem mexer no que não foi o painel que pôs. */
export function mergeOverrides(settings, off, previous) {
  const next = { ...settings.skillOverrides };
  for (const slug of previous) if (!off.includes(slug) && next[slug] === 'off') delete next[slug];
  for (const slug of off) next[slug] = 'off';
  const { skillOverrides: _, ...rest } = settings;
  return Object.keys(next).length ? { ...rest, skillOverrides: next } : rest;
}
