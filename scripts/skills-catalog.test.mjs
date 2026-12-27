import { describe, expect, it } from 'vitest';
import {
  editSkill, findSecrets, hiddenFor, maskSecrets, mergeOverrides, newSkill, originOf, parseSkill, sectorOf, unmaskSecrets,
} from './skills-catalog.mjs';

const KEY = 'sk_8f3a9c1e7b2d4056a1b2c3d4e5f60718'; // inventada
const MD = `---\nname: x\ndescription: >\n  Primeira linha\n  segunda linha\nallowed-tools: Bash\nmetadata:\n  v: 1\n---\n\n# Título\n\nAPI_KEY=${KEY}\n`;

describe('SKILL.md', () => {
  it('lê descrição em várias linhas, com aspas e sem frontmatter', () => {
    expect(parseSkill(MD).description).toBe('Primeira linha segunda linha');
    expect(parseSkill('---\ndescription: "Usa: \\"isto\\""\n---\noi').description).toBe('Usa: "isto"');
    expect(parseSkill('só texto')).toEqual({ name: '', description: '', body: 'só texto' });
  });
  it('editar troca só descrição e corpo', () => {
    const out = editSkill(MD, { description: 'Nova: com dois pontos', body: 'corpo' });
    expect(out).toContain('allowed-tools: Bash\nmetadata:\n  v: 1');
    expect(parseSkill(out)).toEqual({ name: 'x', description: 'Nova: com dois pontos', body: 'corpo' });
    expect(out).not.toContain('segunda linha');
  });
  it('descrição igual mantém o frontmatter intacto', () => {
    const { description } = parseSkill(MD);
    expect(editSkill(MD, { description, body: 'b' }).split('\n---\n')[0]).toBe(MD.split('\n---\n')[0]);
  });
  it('cria do zero', () => {
    expect(newSkill({ slug: 'a', description: 'd', body: 'b' })).toBe('---\nname: a\ndescription: d\n---\n\nb\n');
  });
});

describe('segredos', () => {
  it('mascara e devolve o mesmo valor', () => {
    const masked = maskSecrets(MD);
    expect(masked).not.toContain(KEY);
    expect(masked).toMatch(/API_KEY=\[segredo:[0-9a-f]{8}\]/);
    expect(unmaskSecrets(masked, MD)).toBe(MD);
  });
  it('marca desconhecida não é gravada', () => {
    expect(() => unmaskSecrets('[segredo:00000000]', MD)).toThrow(/não existe mais/);
  });
  it('placeholder e variável não contam', () => {
    expect(findSecrets('TOKEN=xxxxxxxxxxxxxxxxxxxx SENHA=$MINHA_SENHA token: <seu_token> SENHA=SENHA_DO_AGENTE')).toEqual([]);
  });
});

describe('classificação', () => {
  it('origem', () => {
    expect(originOf({ slug: 'asaas-api', source: 'personal' }, 'da Thribus Tech')).toBe('bukowiski');
    expect(originOf({ slug: 'gsap-core', source: 'personal' }, 'GSAP')).toBe('claude');
    expect(originOf({ slug: 'hypit', source: 'personal', linked: true }, 'thribus')).toBe('claude');
    expect(originOf({ slug: 'bi', source: 'command' }, '')).toBe('bukowiski');
    expect(originOf({ slug: 'legal:brief', source: 'plugin' }, 'charles')).toBe('claude');
  });
  it('setor pelo nome mais específico', () => {
    expect(sectorOf({ slug: 'thribus-social' })).toBe('amanda-lima-mkt');
    expect(sectorOf({ slug: 'thribus-db' })).toBe('dados-bi');
    expect(sectorOf({ slug: 'ixc-db-write' })).toBe('dados-bi');
    expect(sectorOf({ slug: 'data:analyze', plugin_name: 'data' })).toBe('dados-bi');
    expect(sectorOf({ slug: 'qualquer' })).toBeNull();
  });
});

describe('acesso e liga/desliga', () => {
  const s = (slug, p) => ({ slug, source: 'personal', enabled: true, engines: ["claude"], access_restricted: false, access_agent_ids: [], access_sector_ids: [], ...p });
  it('esconde só o restrito a outros', () => {
    const list = [s('livre'), s('dele', { access_restricted: true, access_agent_ids: ['a'] }), s('setor', { access_restricted: true, access_sector_ids: ['z'] }),
      s('ninguem', { access_restricted: true }), s('plug:x', { source: 'plugin', access_restricted: true })];
    expect(hiddenFor(list, { id: 'a', sector_id: 'y' })).toEqual(['ninguem', 'setor']);
    expect(hiddenFor(list, { id: 'b', sector_id: 'z' })).toEqual(['dele', 'ninguem']);
  });
  it('não mexe no que não foi o painel que desligou', () => {
    const cur = { theme: 'dark', skillOverrides: { minha: 'off', velha: 'off' } };
    expect(mergeOverrides(cur, ['nova'], ['velha'])).toEqual({ theme: 'dark', skillOverrides: { minha: 'off', nova: 'off' } });
    expect(mergeOverrides({ theme: 'dark', skillOverrides: { velha: 'off' } }, [], ['velha'])).toEqual({ theme: 'dark' });
  });
});
