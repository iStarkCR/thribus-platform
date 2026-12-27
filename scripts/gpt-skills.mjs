// Skills no GPT: as que já vêm nele (sistema e plugins) e a cópia limpa das do Mac.
// O GPT da ponte não lê ~/.claude nem ~/.thribus, e a pasta de uma skill guarda
// credencial: ele recebe uma cópia sem elas, só do que o colaborador pode usar.
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { findSecrets, maskSecrets, newSkill, parseSkill, sha } from './skills-catalog.mjs';

const MIRROR_VERSION = 1; // mudou a limpeza: refaz as cópias
const MAX_FILE = 5_000_000;
const PRIVATE = /^\.|^node_modules$|credential|secret|\.(?:env|pem|p8|p12|key)(?:\.|$)|\.bak/i;

const list = (dir) => { try { return readdirSync(dir); } catch { return []; } };
const mtime = (file) => { try { return statSync(file).mtimeMs; } catch { return 0; } };
const json = (file, fallback) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; } };

/**
 * Comando que chama um agente do Claude, no formato do GPT: ele não tem o agente, então
 * o papel vai junto e ele mesmo faz.
 */
export function commandForGpt(md, slug, home) {
  const { description, body } = parseSkill(md);
  const asRole = (t) => t.replace(/\bsubagent\b|\bagent\b(?= `)/gi, 'papel');
  const names = new Set([...body.matchAll(/`([a-z0-9-]+)`/g)].map((m) => m[1]).filter((n) => mtime(join(home, '.claude/agents', `${n}.md`))));
  const roles = [...names].map((n) => `## Papel: ${n}\n\n${parseSkill(readFileSync(join(home, '.claude/agents', `${n}.md`), 'utf8')).body}`);
  return newSkill({
    slug, description: asRole(description),
    body: [
      roles.length ? 'Onde o texto manda invocar um agente, assuma você o papel descrito no fim e entregue o resultado.' : '',
      asRole(body).replaceAll('$ARGUMENTS', '(o pedido feito na conversa)'), ...roles,
    ].filter(Boolean).join('\n\n'),
  });
}

/** Skills do próprio GPT. 'gpt' = o GPT da ponte tem; 'gpt-app' = só o app do ChatGPT tem. */
export function scanGptSkills({ codexHome, appHome }) {
  const out = new Map();
  for (const [root, source] of [[codexHome, 'gpt'], [appHome, 'gpt-app']]) {
    const add = (dir, plugin) => {
      for (const d of list(dir)) {
        const file = join(dir, d, 'SKILL.md');
        if (!mtime(file)) continue;
        const name = parseSkill(readFileSync(file, 'utf8')).name || d;
        const slug = `gpt:${plugin ? `${plugin}:` : ''}${name}`; // sem o prefixo, é o nome que o Codex usa
        if (!out.has(slug)) out.set(slug, { slug, file, source, plugin_name: plugin });
      }
    };
    add(join(root, 'skills/.system'), null);
    const cache = join(root, 'plugins/cache');
    for (const market of list(cache)) {
      for (const plugin of list(join(cache, market))) {
        // Ao lado das versões há um .json de controle, mais novo que elas.
        const versions = list(join(cache, market, plugin)).map((v) => join(cache, market, plugin, v)).filter((v) => list(join(v, 'skills')).length);
        const latest = versions.sort((a, b) => mtime(b) - mtime(a))[0];
        if (latest) add(join(latest, 'skills'), plugin);
      }
    }
  }
  return out;
}

function walk(root, rel = '') {
  return readdirSync(join(root, rel), { withFileTypes: true }).flatMap((f) => {
    const path = join(rel, f.name);
    if (PRIVATE.test(f.name)) return [];
    if (f.isDirectory()) return walk(root, path);
    if (!f.isFile()) return []; // atalho pode apontar pra fora da skill
    const { size, mtimeMs, mode } = statSync(join(root, path));
    return size > MAX_FILE ? [] : [{ path, size, mtimeMs, mode }];
  });
}

/** Deixa em `dest` exatamente estas skills. `stateFile` lembra o que é nosso e o que já está em dia. */
export function mirrorSkills({ dest, stateFile, home, skills }) {
  const before = json(stateFile, {});
  const after = {};
  const localPath = new RegExp(`(?:~|\\$\\{?HOME\\}?|${home.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})/\\.claude/skills/`, 'g');
  const clean = (text) => maskSecrets(text, findSecrets(text)).replace(localPath, () => `${dest}/`);

  for (const slug of Object.keys(before)) {
    if (!skills.some((s) => s.slug === slug)) rmSync(join(dest, slug), { recursive: true, force: true });
  }
  for (const { slug, file, source } of skills) {
    const command = source === 'command';
    const root = command ? dirname(file) : realpathSync(dirname(file));
    const files = command ? [] : walk(root);
    const converted = command ? commandForGpt(readFileSync(file, 'utf8'), slug, home) : null;
    const sig = sha(JSON.stringify([MIRROR_VERSION, dest, converted ?? files]));
    const to = join(dest, slug);
    after[slug] = sig;
    if (before[slug] === sig && existsSync(to)) continue;
    const tmp = join(dest, `.${slug}.tmp`);
    rmSync(tmp, { recursive: true, force: true });
    mkdirSync(tmp, { recursive: true });
    if (converted) writeFileSync(join(tmp, 'SKILL.md'), clean(converted));
    for (const f of files) {
      const target = join(tmp, f.path);
      mkdirSync(dirname(target), { recursive: true });
      const raw = readFileSync(join(root, f.path));
      if (raw.includes(0)) copyFileSync(join(root, f.path), target);
      else writeFileSync(target, clean(raw.toString('utf8')));
      chmodSync(target, f.mode & 0o755);
    }
    rmSync(to, { recursive: true, force: true });
    renameSync(tmp, to);
  }
  if (JSON.stringify(after) !== JSON.stringify(before)) {
    mkdirSync(dirname(stateFile), { recursive: true });
    writeFileSync(stateFile, JSON.stringify(after, null, 2));
  }
}

/** ~/.agents/skills: o Codex lista sozinho, mas o sandbox da ponte não deixa abrir. */
export const hostSkillFiles = (home) => list(join(home, '.agents/skills')).map((d) => join(home, '.agents/skills', d, 'SKILL.md')).filter(mtime);
