// Catálogo de ferramentas do painel (cortex_tools). A ponte inclui o que existe no Mac e
// aplica o bloqueio em cada execução; nada aqui muda a configuração do Claude do Charles.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { maskSecrets, parseSkill } from './skills-catalog.mjs';
import { listConnections } from './connections.mjs';
import { categoryOf, claudeDeny, connectedTool, gptAppTools, gptOff, mcpTool, nativeTools, openConnectors } from './tools-catalog.mjs';

const json = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return {}; } };
const read = (file) => { try { return readFileSync(file, 'utf8'); } catch { return ''; } };
const list = (dir) => { try { return readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const oneLine = (s) => maskSecrets(s.replace(/\s+/g, ' ').trim()).slice(0, 400);

// Script de uma vez só (envio do mês, deploy com hora marcada) não é ferramenta.
const ONE_SHOT = /-\d+h\b|-fix\b|deploy-talki|send-|agendado|[uú]nico|one-shot/i;

const KITS = {
  'google-maps-scraper-kit': 'Busca empresas no Google Maps por segmento e cidade. É o motor da Captação.',
  'shardx-migrate': 'Guarda contas do Facebook criptografadas e faz o login automático no navegador ShardX.',
};

/** Primeira frase do comentário (ou docstring) que abre o arquivo. */
function about(text) {
  let doc = false;
  const words = [];
  for (const raw of text.split('\n').slice(0, 20)) {
    const line = raw.trim();
    const comment = line.match(/^(?:#(?!!)|\/\/|\/?\*+\/?)\s*(.*)$/)?.[1];
    const quoted = line.includes('"""') || line.includes("'''");
    const part = (comment ?? (doc || quoted ? line.replace(/"""|'''/g, '') : '')).trim();
    if (quoted) doc = !doc && line.split(/"""|'''/).length === 2;
    // Linha que começa com maiúscula já é outro assunto ("Uso: …"), não o resto da frase.
    if (!/\p{L}/u.test(part) || (words.length && /^\p{Lu}/u.test(part))) { if (words.length) break; continue; }
    words.push(part);
    if (/[.!?]$/.test(part)) break;
  }
  return words.join(' ');
}

function scripts(dir) {
  return list(dir).filter((f) => f.isFile() && /\.(sh|py|js|mjs)$/.test(f.name)).flatMap((f) => {
    const intro = about(read(join(dir, f.name)));
    if (ONE_SHOT.test(`${f.name} ${intro}`)) return [];
    const description = intro.replace(/^[\w.-]+\.(?:sh|py|js|mjs)\s*[—–-]\s*/, '');
    return [{ name: f.name, description: description ? description[0].toUpperCase() + description.slice(1) : 'Script do Bukowiski.' }];
  });
}

/** Ferramentas que o Mac tem hoje. `seen` = as que o CLI anunciou no início de uma execução. */
export function scanTools({ home, bukowiskiDir, freefall, connections, gptApps = [], seen = [] }) {
  const out = new Map();
  const add = (t) => { if (!out.has(t.key)) out.set(t.key, t); };
  nativeTools(seen).forEach(add);

  if (connections) listConnections(connections).map(connectedTool).forEach(add);
  gptAppTools(gptApps).forEach(add);

  const cfg = json(join(home, '.claude.json'));
  [...Object.keys(cfg.mcpServers ?? {}), 'gpt'].forEach((s) => add(mcpTool(s)));
  [
    ...Object.keys(cfg.projects?.[bukowiskiDir]?.mcpServers ?? {}),
    ...Object.keys(json(join(bukowiskiDir, '.mcp.json')).mcpServers ?? {}),
    ...(existsSync(freefall) ? ['freefall'] : []),
  ].forEach((s) => add(mcpTool(s, 'bukowiski')));
  for (const name of cfg.claudeAiMcpEverConnected ?? []) {
    const label = name.replace(/^claude\.ai /, '');
    add({ ...mcpTool(name, 'app'), name: label, description: `Conector ${label} da sua conta Claude.`, category: categoryOf(label) });
  }

  // Os colaboradores também são agentes do Claude: esses já têm a tela deles.
  for (const f of list(join(home, '.claude/agents'))) {
    if (!f.name.endsWith('.md')) continue;
    const { name, description } = parseSkill(read(join(home, '.claude/agents', f.name)));
    if (/organograma do Bukowiski/i.test(description)) continue;
    const id = name || f.name.slice(0, -3);
    add({ key: `agent:${id}`, name: id, description: oneLine(description), origin: 'bukowiski', kind: 'especialista', category: categoryOf(id), controllable: true, essential: false });
  }

  const script = (s) => add({ key: `script:${s.name}`, ...s, description: oneLine(s.description), origin: 'bukowiski', kind: 'script', category: categoryOf(s.name), controllable: false, essential: false });
  scripts(join(bukowiskiDir, 'scripts')).forEach(script);
  for (const d of list(join(bukowiskiDir, 'tools'))) {
    if (!d.isDirectory()) continue;
    script({ name: d.name, description: KITS[d.name] ?? 'Kit local do Bukowiski.' });
  }

  const codex = read(join(home, '.codex/config.toml'));
  for (const [test, id, name, description, category] of [
    [/^\[plugins\."browser@/m, 'browser', 'Navegador do ChatGPT', 'Navega em sites de dentro do app do ChatGPT.', 'Internet e navegador'],
    [/^\[plugins\."chrome@/m, 'chrome', 'Chrome no ChatGPT', 'Usa o seu Chrome a partir do app do ChatGPT.', 'Internet e navegador'],
    [/^\[plugins\."computer-use@/m, 'computer-use', 'Controle do Mac no ChatGPT', 'Opera os aplicativos do Mac pelo app do ChatGPT.', 'Terminal e Mac'],
    [/^\[mcp_servers\.node_repl\]/m, 'node-repl', 'Console JavaScript', 'Roda JavaScript de dentro do app do ChatGPT.', 'Arquivos e código'],
  ]) if (test.test(codex)) add({ key: `app:${id}`, name, description, category, origin: 'chatgpt', kind: 'app', controllable: false, essential: false });
  return out;
}

const COLS = 'id,key,name,description,origin,kind,controllable,essential,enabled,access_restricted,access_agent_ids,access_sector_ids,missing_since';
const FACTS = ['name', 'description', 'origin', 'kind', 'controllable', 'essential']; // o resto é do painel

export function makeToolSync({ sb, log = console, ...where }) {
  const seen = new Set();
  let rows = null;
  const save = async (q) => { const { data, error } = await q; if (error) throw new Error(error.message); return data; };
  const table = () => sb.from('cortex_tools');
  const load = async () => { rows = await save(table().select(COLS).limit(1000)); };

  async function limits(agentId, of) {
    if (!rows) await load();
    const [agent] = agentId && rows.some((r) => r.access_restricted) ? await save(sb.from('agents').select('id,sector_id').eq('id', agentId)) : [];
    return of(rows, agentId ? agent ?? { id: agentId } : null);
  }

  return {
    async sync() {
      await load();
      const known = new Map(rows.map((r) => [r.key, r]));
      const gptApps = where.connections ? await save(sb.from('cortex_apps').select('id,name,description,category').eq('source', 'chatgpt').eq('connected', true).limit(1000)) : [];
      const now = scanTools({ ...where, gptApps, seen: [...seen] });
      const fresh = [...now.values()].filter((t) => !known.has(t.key));
      for (const t of now.values()) {
        const row = known.get(t.key);
        if (!row) continue;
        const patch = Object.fromEntries(FACTS.filter((k) => row[k] !== t[k]).map((k) => [k, t[k]]));
        if (row.missing_since) patch.missing_since = null;
        if (Object.keys(patch).length) await save(table().update(patch).eq('id', row.id));
      }
      for (const row of rows) { // nativa vista numa execução anterior não some
        if (!now.has(row.key) && row.kind !== 'nativa' && !row.missing_since) await save(table().update({ missing_since: new Date().toISOString() }).eq('id', row.id));
      }
      if (!fresh.length) return;
      // No insert em lote, coluna que falta em uma linha vira null: todas levam o acesso.
      await save(table().upsert(fresh.map((t) => ({ access_restricted: false, access_agent_ids: [], ...t })), { onConflict: 'key' }));
      await load();
      log.log(`[tools] ${fresh.length} entraram no catálogo`);
    },
    seen(names = []) { for (const n of names) seen.add(n); },
    deniedFor: (agentId) => limits(agentId, claudeDeny),
    gptFor: (agentId) => limits(agentId, gptOff),
    connectorsFor: (agentId) => limits(agentId, openConnectors),
  };
}
