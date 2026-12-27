// Catálogo de skills do painel ↔ arquivos do Mac. A tabela cortex_skills guarda
// setor, acesso e revisão; o texto vive no SKILL.md e é sincronizado nos dois sentidos.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  EDITABLE, SLUG, defaultEngines, editSkill, findSecrets, claudeAllowed, gptAllowed, gptBlocked, gptNeeds, hiddenFor, isKey, maskSecrets, mergeOverrides, newSkill, offInClaude, originOf, parseSkill, sectorOf, sha, unmaskSecrets,
} from './skills-catalog.mjs';
import { commandForGpt, hostSkillFiles, mirrorSkills, scanGptSkills } from './gpt-skills.mjs';

const COLS = 'id,slug,description,source,managed,enabled,engines,sector_id,access_restricted,access_agent_ids,access_sector_ids,usage_count,last_used_at,file_hash,sync_state,missing_since,updated_at';
const json = (file, fallback) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; } };
const list = (dir) => { try { return readdirSync(dir); } catch { return []; } };
const mtime = (file) => { try { return statSync(file).mtimeMs; } catch { return 0; } };
const newest = (files) => files.filter(mtime).sort((a, b) => mtime(b) - mtime(a))[0];

function writeAtomic(file, text) {
  const target = existsSync(file) ? realpathSync(file) : file; // atalho continua atalho
  const mode = existsSync(target) ? statSync(target).mode : 0o644;
  writeFileSync(`${target}.tmp`, text, { mode });
  renameSync(`${target}.tmp`, target);
}

/** Tudo que existe no Mac: pessoais, comandos, plugins do CLI e os do app Claude. */
export function scanSkills(home) {
  const claude = join(home, '.claude');
  const out = new Map();
  const add = (slug, file, meta) => { if (!out.has(slug) && mtime(file)) out.set(slug, { slug, file, ...meta }); };
  const addDir = (dir, meta, prefix = '') => {
    for (const d of list(dir)) add(prefix + d, join(dir, d, 'SKILL.md'), meta);
  };
  const addPlugin = (root, name) => {
    addDir(join(root, 'skills'), { source: 'plugin', plugin_name: name }, `${name}:`);
    for (const f of list(join(root, 'commands'))) {
      if (f.endsWith('.md')) add(`${name}:${f.slice(0, -3)}`, join(root, 'commands', f), { source: 'plugin', plugin_name: name });
    }
  };

  const skills = join(claude, 'skills');
  for (const d of list(skills)) {
    add(d, join(skills, d, 'SKILL.md'), { source: 'personal', linked: mtime(join(skills, d)) > 0 && realpathSync(join(skills, d)) !== join(realpathSync(skills), d) });
  }
  for (const f of list(join(claude, 'commands'))) {
    if (f.endsWith('.md')) add(f.slice(0, -3), join(claude, 'commands', f), { source: 'command' });
  }

  const enabled = json(join(claude, 'settings.json'), {}).enabledPlugins ?? {};
  for (const [id, installs] of Object.entries(json(join(claude, 'plugins/installed_plugins.json'), {}).plugins ?? {})) {
    if (enabled[id] && installs[0]?.installPath) addPlugin(installs[0].installPath, id.split('@')[0]);
  }

  // App Claude: uma pasta por conta/organização; vale a usada por último.
  const app = join(home, 'Library/Application Support/Claude/local-agent-mode-sessions');
  const under = (base) => list(base).flatMap((a) => list(join(base, a)).map((b) => join(base, a, b)));
  const rpm = newest(under(app).map((d) => join(d, 'rpm/manifest.json')));
  if (rpm) for (const p of json(rpm, {}).plugins ?? []) addPlugin(join(dirname(rpm), p.id), p.name);
  const synced = newest(under(join(app, 'skills-plugin')).map((d) => join(d, 'manifest.json')));
  if (synced) addDir(join(dirname(synced), 'skills'), { source: 'synced', plugin_name: 'anthropic-skills' }, 'anthropic-skills:');
  return out;
}

const mergeUsage = (a, b) => (a && b
  ? { usageCount: a.usageCount + b.usageCount, lastUsedAt: Math.max(a.lastUsedAt, b.lastUsedAt) } : a ?? b);

export function makeSkillSync({ sb, home, state = join(home, '.thribus/bridge'), codexHome = join(home, '.thribus/codex'), sectorWorkspaceOf, log = console }) {
  const skillsDir = join(home, '.claude/skills');
  const settingsFile = join(home, '.claude/settings.json');
  const offFile = join(state, 'skill-overrides.json');
  const managedFile = join(state, 'managed-skills.json');
  const gptUsageFile = join(state, 'gpt-skill-usage.json');
  const gptDir = join(codexHome, 'skills');
  const bundled = new Set();
  let rows = null;

  const save = async (q) => { const { data, error } = await q; if (error) throw new Error(error.message); return data; };
  const table = () => sb.from('cortex_skills');
  const update = (id, patch) => save(table().update(patch).eq('id', id));

  function backup(slug, file) {
    const dir = join(state, 'skill-backups', slug.replaceAll(':', '__'));
    mkdirSync(dir, { recursive: true });
    copyFileSync(file, join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}.md`));
  }

  function content(md, { slug, source }) {
    const secrets = findSecrets(md);
    const s = parseSkill(md);
    return { description: maskSecrets(s.description, secrets) || null, body: maskSecrets(s.body, secrets), has_secret: secrets.some(isKey), gpt_needs: gptNeeds(source === 'command' ? commandForGpt(md, slug, home) : md), file_hash: sha(md) };
  }

  /** Grava no Mac o que foi editado no painel. Sem base igual à do arquivo, vira conflito. */
  async function push(row, found) {
    const [full] = await save(table().select('description,body,updated_at').eq('id', row.id));
    if (!full) return;
    let file = found?.file;
    let md;
    if (file) {
      const raw = readFileSync(file, 'utf8');
      if (row.sync_state === 'pending' && row.file_hash !== sha(raw)) {
        return update(row.id, { sync_state: 'conflict', sync_error: 'O arquivo mudou no Mac depois da última sincronização.' });
      }
      md = editSkill(raw, { description: unmaskSecrets(full.description ?? '', raw), body: unmaskSecrets(full.body, raw) });
      backup(row.slug, file);
    } else {
      if (!row.managed || !SLUG.test(row.slug)) throw new Error('O arquivo desta skill não está mais no Mac.');
      file = join(skillsDir, row.slug, 'SKILL.md');
      mkdirSync(dirname(file), { recursive: true });
      md = newSkill({ slug: row.slug, ...full });
    }
    writeAtomic(file, md);
    const done = { ...content(md, row), sync_state: 'synced', sync_error: null, missing_since: null };
    const saved = await save(table().update(done).eq('id', row.id).eq('updated_at', full.updated_at).select('id'));
    // Editaram de novo enquanto gravava: a edição nova segue pendente, sobre esta base.
    if (!saved.length) await update(row.id, { file_hash: done.file_hash });
    log.log(`[skills] ${row.slug} gravada no Mac`);
  }

  async function sectorIds() {
    const ws = await sectorWorkspaceOf();
    return new Map((await save(sb.from('sectors').select('id,slug').eq('workspace_id', ws))).map((s) => [s.slug, s.id]));
  }

  /** Apagada no painel: a pasta sai de ~/.claude/skills e fica guardada nos backups. */
  function retire() {
    const alive = new Set(rows.filter((r) => r.managed).map((r) => r.slug));
    const known = json(managedFile, []);
    for (const slug of known) {
      const dir = join(skillsDir, slug);
      if (alive.has(slug) || !SLUG.test(slug) || !existsSync(dir)) continue;
      const to = join(state, 'skill-backups', slug, `apagada-${Date.now()}`);
      mkdirSync(dirname(to), { recursive: true });
      renameSync(dir, to);
    }
    const next = [...alive].sort();
    if (JSON.stringify(next) !== JSON.stringify(known)) writeAtomic(managedFile, JSON.stringify(next, null, 2));
  }

  function applySwitches() {
    const off = offInClaude(rows);
    const previous = json(offFile, []);
    if (JSON.stringify(off) === JSON.stringify(previous)) return;
    const raw = existsSync(settingsFile) ? readFileSync(settingsFile, 'utf8') : '{}';
    const next = JSON.stringify(mergeOverrides(JSON.parse(raw), off, previous), null, 2);
    if (existsSync(settingsFile)) backup('_settings', settingsFile);
    writeAtomic(settingsFile, `${next}\n`);
    writeAtomic(offFile, JSON.stringify(off, null, 2));
    log.log(`[skills] desligadas: ${off.join(', ') || 'nenhuma'}`);
  }

  async function sync() {
    mkdirSync(state, { recursive: true });
    rows = await save(table().select(COLS).limit(2000));
    const known = new Map(rows.map((r) => [r.slug, r]));
    retire(); // antes de varrer: a apagada não pode voltar como nova
    const disk = scanSkills(home);
    for (const [slug, found] of scanGptSkills({ codexHome, appHome: join(home, '.codex') })) disk.set(slug, found);
    for (const slug of bundled) if (!disk.has(slug)) disk.set(slug, { slug, source: 'bundled' });
    const usage = json(join(home, '.claude.json'), {}).skillUsage ?? {};
    const gptUsage = json(gptUsageFile, {});
    const overrides = json(settingsFile, {}).skillOverrides ?? {};
    let sectors = null;
    const fresh = [];

    for (const found of disk.values()) {
      const row = known.get(found.slug);
      const used = mergeUsage(usage[found.slug], gptUsage[found.slug]);
      const stats = used ? { usage_count: used.usageCount, last_used_at: new Date(used.lastUsedAt).toISOString() } : null;
      try {
        if (!row || (row.file_hash === null && row.sync_state === 'synced')) { // nova, ou espelho antigo sem classificação
          sectors ??= await sectorIds();
          const md = found.file ? readFileSync(found.file, 'utf8') : '';
          const { slug, source, plugin_name = null } = found;
          const read = found.file ? content(md, found) : { description: null, body: '', has_secret: false, gpt_needs: [], file_hash: '' };
          fresh.push({
            slug, source, plugin_name, name: slug.split(':').pop(), managed: row?.managed ?? false,
            enabled: overrides[slug] !== 'off' && (row?.enabled ?? true),
            origin: originOf(found, md), sector_id: row?.sector_id ?? sectors.get(sectorOf(found)) ?? null,
            ...read, engines: defaultEngines(source, read.gpt_needs),
            usage_count: stats?.usage_count ?? 0, last_used_at: stats?.last_used_at ?? null, user_id: null,
          });
          continue;
        }
        if (found.file && EDITABLE.has(row.source) && (row.sync_state === 'pending' || row.sync_state === 'force')) {
          await push(row, found);
        } else if (found.file && row.sync_state !== 'conflict' && row.sync_state !== 'error') {
          const md = readFileSync(found.file, 'utf8');
          if (row.sync_state === 'reload' || sha(md) !== row.file_hash) {
            await update(row.id, { ...content(md, row), sync_state: 'synced', sync_error: null });
          }
        }
        const patch = {};
        if (found.source !== row.source && found.source.startsWith('gpt')) patch.source = found.source; // plugin que entrou ou saiu da ponte
        if (stats && (row.usage_count !== stats.usage_count || Date.parse(row.last_used_at) !== used.lastUsedAt)) Object.assign(patch, stats);
        if (row.missing_since) patch.missing_since = null;
        if (Object.keys(patch).length) await update(row.id, patch);
      } catch (e) {
        log.error('[skills]', found.slug, e.message);
        if (row && row.sync_state !== 'synced') await update(row.id, { sync_state: 'error', sync_error: e.message }).catch(() => {});
      }
    }
    for (const row of rows) {
      if (disk.has(row.slug) || row.source === 'bundled') continue;
      try {
        if (row.managed && row.sync_state !== 'error') await push(row, null); // criada no painel
        else if (!row.missing_since) await update(row.id, { missing_since: new Date().toISOString() });
      } catch (e) {
        log.error('[skills]', row.slug, e.message);
        await update(row.id, { sync_state: 'error', sync_error: e.message }).catch(() => {});
      }
    }
    for (let i = 0; i < fresh.length; i += 40) await save(table().upsert(fresh.slice(i, i + 40), { onConflict: 'slug' }));
    if (fresh.length) {
      log.log(`[skills] ${fresh.length} entraram no catálogo`);
      rows = await save(table().select(COLS).limit(2000));
    }
    applySwitches();
  }

  return {
    sync,
    /** Nomes que o CLI anunciou no início da execução: é a única fonte das skills nativas. */
    seen(names = []) { for (const n of names) if (!n.includes(':')) bundled.add(n); },
    async hiddenFor(agentId) {
      if (!agentId) return [];
      rows ??= await save(table().select(COLS).limit(2000));
      if (!rows.some((r) => r.access_restricted)) return [];
      const [agent] = await save(sb.from('agents').select('id,sector_id').eq('id', agentId));
      return hiddenFor(rows, agent ?? { id: agentId });
    },
    async slugsFor(agentId) {
      rows ??= await save(table().select(COLS).limit(2000));
      const [agent] = rows.some((r) => r.access_restricted) ? await save(sb.from('agents').select('id,sector_id').eq('id', agentId)) : [];
      return new Set(claudeAllowed(rows, agent ?? { id: agentId }).map((r) => r.slug));
    },
    /**
     * Prepara o GPT pra este colaborador: a cópia limpa das skills liberadas e o que
     * desligar no Codex. Não pode rodar com outro GPT no ar (a pasta é uma só). Sem
     * catálogo, roda sem skill nenhuma do Mac.
     */
    async gptFor(agentId) {
      const mirror = (skills) => mirrorSkills({ dest: gptDir, stateFile: join(state, 'gpt-mirror.json'), home, skills });
      const hosts = hostSkillFiles(home).map((path) => ({ path, enabled: false }));
      try {
        rows ??= await save(table().select(COLS).limit(2000));
        const [agent] = agentId ? await save(sb.from('agents').select('id,sector_id').eq('id', agentId)) : [];
        const who = agent ?? { id: agentId };
        const disk = scanSkills(home);
        const allowed = gptAllowed(rows, who).filter((r) => SLUG.test(r.slug) && disk.has(r.slug));
        mirror(allowed.map((r) => ({ slug: r.slug, file: disk.get(r.slug).file, source: r.source })));
        const files = new Map(allowed.map((r) => [join(gptDir, r.slug, 'SKILL.md'), r.slug]));
        for (const g of scanGptSkills({ codexHome, appHome: codexHome }).values()) files.set(g.file, g.slug);
        return { config: [...hosts, ...gptBlocked(rows, who).map((name) => ({ name, enabled: false }))], files };
      } catch (e) {
        log.error('[skills] GPT sem as skills do catálogo:', e.message);
        mirror([]);
        return { config: hosts, files: new Map() };
      }
    },
    /** O Codex não registra uso de skill: conta quando ele abre o SKILL.md. */
    usedInGpt(slug) {
      const usage = json(gptUsageFile, {});
      writeAtomic(gptUsageFile, JSON.stringify({ ...usage, [slug]: { usageCount: (usage[slug]?.usageCount ?? 0) + 1, lastUsedAt: Date.now() } }, null, 2));
    },
  };
}
