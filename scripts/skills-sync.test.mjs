import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeSkillSync } from './skills-sync.mjs';

// Supabase de mentira: o suficiente pros encadeamentos que a sincronização usa.
function fakeDb(tables) {
  let clock = 0;
  const from = (name) => {
    const rows = (tables[name] ??= []);
    const filters = [];
    let op = 'select';
    let payload;
    let one = false;
    const hit = () => rows.filter((r) => filters.every(([k, v]) => r[k] === v));
    const run = () => {
      if (op === 'update') { const h = hit(); for (const r of h) Object.assign(r, payload, { updated_at: `t${++clock}` }); return h.map((r) => ({ ...r })); }
      if (op === 'upsert') {
        for (const p of payload) {
          const cur = rows.find((r) => r.slug === p.slug);
          if (cur) Object.assign(cur, p); else rows.push({ ...DEFAULTS, id: p.slug, updated_at: `t${++clock}`, ...p });
        }
        return null;
      }
      const h = hit().map((r) => ({ ...r }));
      return one ? h[0] : h;
    };
    const q = {
      select: () => q, limit: () => q, eq: (k, v) => { filters.push([k, v]); return q; }, single: () => { one = true; return q; },
      update: (p) => { op = 'update'; payload = p; return q; }, upsert: (p) => { op = 'upsert'; payload = p; return q; },
      then: (res, rej) => Promise.resolve({ data: run(), error: null }).then(res, rej),
    };
    return q;
  };
  return { from };
}
const DEFAULTS = { engines: ['claude'], gpt_needs: [], sync_state: 'synced', sync_error: null, access_restricted: false, access_agent_ids: [], access_sector_ids: [], missing_since: null };

let home; let tables; let sync; let errors;
const put = (p, text) => { const f = join(home, p); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, text); return f; };
const read = (p) => readFileSync(join(home, p), 'utf8');
const row = (slug) => tables.cortex_skills.find((r) => r.slug === slug);
const A = '.claude/skills/asaas-api/SKILL.md';
const SECRET = 'sk_8f3a9c1e7b2d4056a1b2c3d4e5f60718'; // inventada

beforeEach(async () => {
  errors = [];
  home = mkdtempSync(join(tmpdir(), 'skills-'));
  put(A, `---\nname: asaas-api\ndescription: Cobrança da Thribus\nallowed-tools: Bash\n---\n\nTOKEN=${SECRET}\n`);
  put('.claude/skills/gsap-core/SKILL.md', '---\nname: gsap-core\ndescription: GSAP\n---\n\ngsap\n');
  put('.claude/commands/bi.md', '---\ndescription: Power BI\n---\n\nInvoque o agent `bi-expert` com $ARGUMENTS\n');
  put('.claude/agents/bi-expert.md', '---\nname: bi-expert\ntools: mcp__x\n---\n\nVocê domina DAX.\n');
  put('.claude/settings.json', JSON.stringify({ theme: 'dark', skillOverrides: { minha: 'off' } }));
  put('.claude.json', JSON.stringify({ skillUsage: { 'asaas-api': { usageCount: 3, lastUsedAt: 1_790_000_000_000 } } }));
  tables = { sectors: [{ id: 's1', slug: 'receita-crescimento', workspace_id: 'w' }], agents: [{ id: 'a', sector_id: 's1' }, { id: 'b', sector_id: null }], cortex_skills: [] };
  put('.claude/skills/asaas-api/credentials.local.md', `chave ${SECRET}`);
  put('.claude/skills/asaas-api/scripts/cobrar.py', `KEY = "${SECRET}"\n# ver ~/.claude/skills/asaas-api/SKILL.md\n`);
  put('.agents/skills/unslop/SKILL.md', '---\nname: unslop\n---\n\nx\n');
  put('.thribus/codex/skills/.system/imagegen/SKILL.md', '---\nname: imagegen\ndescription: Imagem\n---\n\nx\n');
  put('.codex/skills/.system/imagegen/SKILL.md', '---\nname: imagegen\ndescription: Imagem\n---\n\nx\n');
  put('.codex/plugins/cache/openai/pdf/1.0/skills/pdf/SKILL.md', '---\nname: pdf\ndescription: PDF\n---\n\nx\n');
  put('.codex/plugins/cache/openai/pdf/.codex-remote-plugin-install.json', '{}'); // mais novo que a versão
  sync = makeSkillSync({ sb: fakeDb(tables), home, sectorWorkspaceOf: async () => 'w', log: { log() {}, error: (...a) => errors.push(a) } });
  await sync.sync();
});

describe('sincronização de skills', () => {
  it('cataloga com origem, setor e uso, sem levar a chave', () => {
    expect(row('asaas-api')).toMatchObject({ origin: 'bukowiski', source: 'personal', sector_id: 's1', usage_count: 3, has_secret: true, enabled: true });
    expect(row('asaas-api').body).not.toContain(SECRET);
    expect(row('gsap-core').origin).toBe('claude');
    expect(row('bi')).toMatchObject({ source: 'command', origin: 'bukowiski' });
  });

  it('espelho antigo com chave em texto puro é limpo e mantém o setor já escolhido', async () => {
    Object.assign(row('asaas-api'), { file_hash: null, body: SECRET, sector_id: 'outro' });
    await sync.sync();
    expect(row('asaas-api').body).not.toContain(SECRET);
    expect(row('asaas-api').sector_id).toBe('outro');
  });

  it('edição do painel vai pro arquivo com a chave de volta, frontmatter e backup', async () => {
    Object.assign(row('asaas-api'), { body: `novo\n${row('asaas-api').body}`, sync_state: 'pending' });
    await sync.sync();
    expect(read(A)).toContain(`novo\nTOKEN=${SECRET}`);
    expect(read(A)).toContain('allowed-tools: Bash');
    expect(row('asaas-api').sync_state).toBe('synced');
    expect(readdirSync(join(home, '.thribus/bridge/skill-backups/asaas-api'))).toHaveLength(1);
  });

  it('mudou no Mac: o painel acompanha', async () => {
    put('.claude/skills/gsap-core/SKILL.md', '---\ndescription: Outra\n---\nx');
    await sync.sync();
    expect(row('gsap-core')).toMatchObject({ description: 'Outra', body: 'x' });
  });

  it('mudou nos dois lados: conflito, sem gravar; depois vale a escolha', async () => {
    Object.assign(row('gsap-core'), { body: 'painel', sync_state: 'pending' });
    put('.claude/skills/gsap-core/SKILL.md', '---\ndescription: GSAP\n---\nmac');
    await sync.sync();
    expect(row('gsap-core').sync_state).toBe('conflict');
    expect(read('.claude/skills/gsap-core/SKILL.md')).toContain('mac');
    row('gsap-core').sync_state = 'force';
    await sync.sync();
    expect(read('.claude/skills/gsap-core/SKILL.md')).toContain('painel');
  });

  it('marca de segredo quebrada não grava e avisa', async () => {
    const before = read(A);
    Object.assign(row('asaas-api'), { body: '[segredo:00000000]', sync_state: 'pending' });
    await sync.sync();
    expect(row('asaas-api').sync_state).toBe('error');
    expect(read(A)).toBe(before);
  });

  it('desligar escreve no settings.json e religar devolve como estava', async () => {
    row('gsap-core').enabled = false;
    await sync.sync();
    expect(JSON.parse(read('.claude/settings.json'))).toEqual({ theme: 'dark', skillOverrides: { minha: 'off', 'gsap-core': 'off' } });
    row('gsap-core').enabled = true;
    await sync.sync();
    expect(JSON.parse(read('.claude/settings.json'))).toEqual({ theme: 'dark', skillOverrides: { minha: 'off' } });
  });

  it('acesso restrito esconde de quem ficou de fora', async () => {
    Object.assign(row('asaas-api'), { access_restricted: true, access_sector_ids: ['s1'] });
    await sync.sync();
    expect(await sync.hiddenFor('a')).toEqual([]);
    expect(await sync.hiddenFor('b')).toEqual(['asaas-api']);
    expect((await sync.slugsFor('a')).has('asaas-api')).toBe(true);
    expect((await sync.slugsFor('b')).has('asaas-api')).toBe(false);
    expect((await sync.slugsFor('b')).has('gsap-core')).toBe(true);
  });

  it('criada no painel vira arquivo; apagada sai do Mac e fica no backup', async () => {
    tables.cortex_skills.push({ ...DEFAULTS, id: 'n', slug: 'nova', source: 'panel', managed: true, enabled: true, file_hash: null, description: 'd', body: 'b', sync_state: 'pending', updated_at: 't' });
    await sync.sync();
    expect(read('.claude/skills/nova/SKILL.md')).toContain('description: d');
    await sync.sync();
    tables.cortex_skills = tables.cortex_skills.filter((r) => r.slug !== 'nova');
    await sync.sync();
    expect(existsSync(join(home, '.claude/skills/nova'))).toBe(false);
    expect(errors).toEqual([]);
    expect(readdirSync(join(home, '.thribus/bridge/skill-backups/nova'))[0]).toMatch(/^apagada-/);
  });

  it('slug fora do padrão nunca vira caminho', async () => {
    tables.cortex_skills.push({ ...DEFAULTS, id: 'x', slug: '../../fora', source: 'panel', managed: true, enabled: true, file_hash: null, description: 'd', body: 'b', sync_state: 'pending', updated_at: 't' });
    await sync.sync();
    expect(row('../../fora').sync_state).toBe('error');
    expect(existsSync(join(home, 'fora'))).toBe(false);
  });

  describe('GPT', () => {
    const G = '.thribus/codex/skills';
    const inGpt = () => readdirSync(join(home, G)).filter((d) => !d.startsWith('.')).sort();

    it('cataloga as do ChatGPT e nasce nos dois motores só a que o GPT faz inteira', () => {
      expect(row('gpt:imagegen')).toMatchObject({ origin: 'chatgpt', source: 'gpt', engines: ['gpt'] });
      expect(row('gpt:pdf:pdf')).toMatchObject({ origin: 'chatgpt', source: 'gpt-app', plugin_name: 'pdf' });
      expect(row('gsap-core').engines).toEqual(['claude', 'gpt']);
      expect(row('asaas-api')).toMatchObject({ engines: ['claude'], gpt_needs: ['credencial'] });
    });

    it('entrega só o liberado, sem credencial, e desliga o resto no Codex', async () => {
      row('asaas-api').engines = ['claude', 'gpt'];
      row('gpt:imagegen').enabled = false;
      await sync.sync();
      const { config, files } = await sync.gptFor('a');
      expect(inGpt()).toEqual(['asaas-api', 'bi', 'gsap-core']);
      expect(existsSync(join(home, G, 'asaas-api/credentials.local.md'))).toBe(false);
      const script = read(`${G}/asaas-api/scripts/cobrar.py`);
      expect(script + read(`${G}/asaas-api/SKILL.md`)).not.toContain(SECRET);
      expect(script).toContain(join(home, G, 'asaas-api/SKILL.md'));
      expect(read(`${G}/bi/SKILL.md`)).toMatch(/name: bi\n[\s\S]*papel `bi-expert` com \(o pedido feito na conversa\)[\s\S]*Você domina DAX/);
      expect(config).toEqual([{ path: join(home, '.agents/skills/unslop/SKILL.md'), enabled: false }, { name: 'imagegen', enabled: false }]);
      expect(files.get(join(home, G, 'bi/SKILL.md'))).toBe('bi');
      expect(existsSync(join(home, G, '.system/imagegen/SKILL.md'))).toBe(true);
    });

    it('troca de colaborador tira o que ele não pode ver; edição no Mac refaz a cópia', async () => {
      Object.assign(row('gsap-core'), { access_restricted: true, access_agent_ids: ['a'] });
      await sync.sync();
      await sync.gptFor('a');
      put('.claude/skills/gsap-core/SKILL.md', '---\nname: gsap-core\n---\n\ntexto novo\n');
      await sync.gptFor('a');
      expect(read(`${G}/gsap-core/SKILL.md`)).toContain('texto novo');
      await sync.gptFor('b');
      expect(inGpt()).toEqual(['bi']);
    });

    it('só GPT sai do Claude; sem banco o GPT fica sem skill do Mac', async () => {
      row('gsap-core').engines = ['gpt'];
      await sync.sync();
      expect(JSON.parse(read('.claude/settings.json')).skillOverrides).toHaveProperty('gsap-core', 'off');
      await sync.gptFor('a');
      expect(inGpt()).toContain('gsap-core');
      const down = makeSkillSync({ sb: { from() { throw new Error('fora do ar'); } }, home, log: { error() {} } });
      await down.gptFor('a');
      expect(inGpt()).toEqual([]);
    });

    it('uso no GPT soma com o do Claude', async () => {
      sync.usedInGpt('asaas-api');
      await sync.sync();
      expect(row('asaas-api').usage_count).toBe(4);
      expect(Date.parse(row('asaas-api').last_used_at)).toBeGreaterThan(1_790_000_000_000);
    });
  });
});
