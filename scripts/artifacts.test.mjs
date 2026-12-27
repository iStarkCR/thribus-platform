import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { artifactBlocks, artifactsForModel, readPage, saveArtifacts, slug } from './artifacts.mjs';

const fence = (json) => `\`\`\`artifact\n${json}\n\`\`\``;
const specs = (text) => artifactBlocks(text).map((b) => b.spec);
const OLD_APP = 'Página interativa. Atualize o app para abrir.';
const cut = (text) => { const [b] = artifactBlocks(text); return text.slice(0, b.start) + '#' + text.slice(b.end); };
let dir;
beforeEach(() => { dir = realpathSync(mkdtempSync(join(tmpdir(), 'artifacts-'))); vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

describe('achar o bloco', () => {
  it('na forma certa, na mesma linha, sem fechar e com texto em volta', () => {
    const json = '{"title":"T","file":"a.html"}';
    for (const t of [fence(json), `\`\`\`artifact ${json}\`\`\``, `\`\`\`artifact ${json}`, `\`\`\`artifact\n${json}`]) expect(specs(t)).toEqual([{ title: 'T', file: 'a.html' }]);
    expect(cut(`Antes.\n\n${fence(json)}\n\nDepois.`)).toBe('Antes.\n\n#\n\nDepois.');
  });
  it('com quebra de linha e cerca de código dentro do conteúdo', () => {
    const body = '# Oi\n```js\nif (a) { b }\n```\nfim "\\"citado\\""';
    const [spec] = specs(`\`\`\`artifact\n{"title":"T","content":"${body.replace(/"/g, '\\"').replace(/\\\\"/g, '\\"')}"}\n\`\`\`\nresto`);
    expect(spec.content).toContain('```js\nif (a) { b }\n```');
  });
  it('dois blocos seguidos', () => {
    expect(specs(`${fence('{"title":"A","content":"x"}')}\n${fence('{"title":"B","content":"y"}')}`).map((s) => s.title)).toEqual(['A', 'B']);
  });
  it('JSON quebrado que aponta pra um arquivo ainda serve; com conteúdo, não', () => {
    expect(specs(fence('{"title":"Um "teste"","file":"a.html"}'))[0].file).toBe('a.html');
    expect(specs(fence('{"title":"T","content":"cortad'))).toEqual([]);
  });
  it('exemplo de sintaxe e outras cercas ficam de fora', () => {
    expect(specs(`\`\`\`\`md\n${fence('{"title":"T","file":"a.html"}')}\n\`\`\`\``)).toEqual([]);
    expect(specs('```artifacts\n{"file":"a.html"}\n```\n```json\n{"file":"a.html"}\n```')).toEqual([]);
  });
});

describe('ler a página', () => {
  it('na pasta da conversa ou na de entregas, por nome ou caminho inteiro', async () => {
    mkdirSync(join(dir, 'a')); mkdirSync(join(dir, 'b'));
    writeFileSync(join(dir, 'b', 'p.html'), '<p>b</p>');
    const dirs = [undefined, join(dir, 'a'), join(dir, 'b'), join(dir, 'nao-existe')];
    expect((await readPage('p.html', dirs)).content).toBe('<p>b</p>');
    expect((await readPage(join(dir, 'b', 'p.html'), dirs)).real).toBe(join(dir, 'b', 'p.html'));
  });
  it('recusa fora da pasta, atalho pra fora, .git, outro tipo, vazia e grande demais', async () => {
    const root = join(dir, 'raiz');
    mkdirSync(join(root, '.git'), { recursive: true }); mkdirSync(join(root, 'pasta.html'));
    writeFileSync(join(dir, 'fora.html'), 'x'); writeFileSync(join(root, '.git', 'x.html'), 'x'); writeFileSync(join(root, 'a.txt'), 'x');
    writeFileSync(join(root, 'vazia.html'), ' \n'); writeFileSync(join(root, 'grande.html'), 'x'.repeat(1024 * 1024 + 1));
    symlinkSync(join(dir, 'fora.html'), join(root, 'atalho.html'));
    const why = (f) => readPage(f, [root]).then(() => 'abriu', (e) => e.message);
    for (const f of ['../fora.html', join(dir, 'fora.html'), 'atalho.html', '.git/x.html']) expect(await why(f)).toMatch(/fora da pasta/);
    expect(await why('a.txt')).toMatch(/\.html/);
    expect(await why('pasta.html')).toMatch(/não é um arquivo/);
    expect(await why('vazia.html')).toMatch(/vazia/);
    expect(await why('grande.html')).toMatch(/1 MB/);
    expect(await why('sumiu.html')).toMatch(/não foi encontrada/);
    expect(await why('')).toMatch(/nome do arquivo/);
  });
});

/** Tabela em memória com o índice único (dono, chave, versão). */
function fakeDb({ failInsert, race = 0 } = {}) {
  const rows = [];
  const sb = { from: () => {
    const f = {}; let op = 'select'; let payload;
    const q = {
      select: () => q, order: () => q, limit: () => q, single: () => q,
      eq: (k, v) => { f[k] = v; return q; },
      insert: (r) => { op = 'insert'; payload = r; return q; },
      update: (r) => { op = 'update'; payload = r; return q; },
      then: (ok, no) => Promise.resolve().then(() => {
        const hit = rows.filter((r) => Object.entries(f).every(([k, v]) => r[k] === v)).sort((a, b) => b.version - a.version);
        if (op === 'select') return { data: hit.slice(0, 1), error: null };
        if (op === 'update') { hit.forEach((r) => Object.assign(r, payload)); return { error: null }; }
        if (failInsert) return { data: null, error: { code: 'PGRST205', message: 'sem a tabela' } };
        if (race-- > 0) { rows.push({ ...payload, id: `outro-${rows.length}`, content: 'de outra execução' }); return { data: null, error: { code: '23505', message: 'duplicado' } }; }
        const row = { id: `id-${rows.length + 1}`, ...payload };
        rows.push(row);
        return { data: { id: row.id }, error: null };
      }).then(ok, no),
    };
    return q;
  } };
  return { sb, rows };
}
const SESSION = 'abcdef12-0000-4000-8000-000000000000';
const ctx = (sb, owner = { session_id: SESSION }) => ({ sb, owner, userId: 'u', agentId: 'ag', dirs: [dir], filesDir: join(dir, 'out') });

describe('guardar versões', () => {
  const page = fence('{"title":"Simulador","type":"simulador","file":"Simulador Planos.html"}');
  it('página: v1, reaproveita a igual, v2 quando muda, com cópia de cada uma', async () => {
    const { sb, rows } = fakeDb();
    writeFileSync(join(dir, 'Simulador Planos.html'), '<h1>1</h1>');
    const first = await saveArtifacts(`Pronto.\n\n${page}`, ctx(sb));
    expect(first).toBe(`Pronto.\n\n${fence(`{"title":"Simulador","type":"simulador","format":"html","id":"id-1","key":"simulador-planos","version":1,"content":"${OLD_APP}"}`)}`);
    expect(await saveArtifacts(`Pronto.\n\n${page}`, ctx(sb))).toBe(first);
    writeFileSync(join(dir, 'Simulador Planos.html'), '<h1>2</h1>');
    expect(await saveArtifacts(page, ctx(sb))).toContain('"id":"id-2","key":"simulador-planos","version":2');
    expect(rows.map((r) => [r.version, r.format, r.session_id, r.demand_id])).toEqual([[1, 'html', SESSION, undefined], [2, 'html', SESSION, undefined]]);
    expect(rows[0].file).toBe(join(dir, 'out/artifacts/simulador-planos-abcdef12-v1.html'));
    expect(readFileSync(rows[0].file, 'utf8')).toBe('<h1>1</h1>');
  });
  it('documento: o texto continua no bloco, e o repetido do histórico não perde nada', async () => {
    const { sb, rows } = fakeDb();
    const out = await saveArtifacts(fence('{"title":"Relatório de Março","type":"relatório","content":"# Oi\\ntexto"}'), ctx(sb, { demand_id: SESSION }));
    expect(specs(out)).toEqual([{ title: 'Relatório de Março', type: 'relatório', content: '# Oi\ntexto', format: 'md', id: 'id-1', key: 'relatorio-de-marco', version: 1 }]);
    expect(rows[0]).toMatchObject({ demand_id: SESSION, format: 'md', content: '# Oi\ntexto' });
    expect(await saveArtifacts(out, ctx(sb))).toContain('"content":"# Oi\\ntexto"');
  });
  it('página que não abre vira uma frase, nunca JSON', async () => {
    const { sb, rows } = fakeDb();
    const out = await saveArtifacts(`Veja:\n${fence('{"title":"X","file":"sumiu.html"}')}\nfim`, ctx(sb));
    expect(out).toBe('Veja:\n_A página `sumiu.html` não abre aqui: não foi encontrada._\nfim');
    expect(rows).toEqual([]);
  });
  it('outra gravação pegou o número: tenta uma vez de novo', async () => {
    const { sb } = fakeDb({ race: 1 });
    expect(await saveArtifacts(fence('{"title":"D","content":"x"}'), ctx(sb))).toContain('"version":2');
  });
  it('sem a tabela: documento fica como veio, página diz onde está', async () => {
    const { sb } = fakeDb({ failInsert: true });
    const md = fence('{"title":"D","content":"x"}');
    expect(await saveArtifacts(md, ctx(sb))).toBe(md);
    writeFileSync(join(dir, 'p.html'), 'x');
    expect(await saveArtifacts(fence('{"title":"P","file":"p.html"}'), ctx(sb))).toBe(`_A página ficou pronta, mas não deu pra abrir aqui. Está em \`${join(dir, 'p.html')}\`._`);
    expect(existsSync(join(dir, 'out'))).toBe(false);
  });
  it('bloco já reescrito, repetido pelo agente: usa a página de origem ou deixa como está', async () => {
    const { sb } = fakeDb();
    const old = fence('{"title":"P","format":"html","id":"velho","key":"p","version":1}');
    expect(await saveArtifacts(old, ctx(sb))).toBe(old);
    writeFileSync(join(dir, 'p.html'), 'nova');
    const again = await saveArtifacts(old, ctx(sb));
    expect(again).toContain('"id":"id-1","key":"p","version":1');
    expect(specs(await saveArtifacts(again, ctx(sb)))[0]).toMatchObject({ format: 'html', id: 'id-1', content: OLD_APP }); // o aviso pro app antigo não vira documento
  });
  it('voltar versão: a cópia guardada continua a mesma página, pelo original ou pela própria cópia', async () => {
    const { sb, rows } = fakeDb();
    const original = join(dir, 'simulador.html');
    const send = (file) => saveArtifacts(fence(JSON.stringify({ title: 'S', file })), ctx(sb));
    for (const v of [1, 2]) { writeFileSync(original, `<h1>${v}</h1>`); await send('simulador.html'); }
    expect(specs(await send(rows[0].file))[0]).toMatchObject({ key: 'simulador', version: 3 });
    writeFileSync(original, '<h1>4</h1>');
    await send('simulador.html');
    copyFileSync(rows[1].file, original);
    expect(specs(await send('simulador.html'))[0]).toMatchObject({ key: 'simulador', version: 5 });
    expect(rows.map((r) => [r.key, r.content])).toEqual([1, 2, 1, 4, 2].map((v) => ['simulador', `<h1>${v}</h1>`]));
    expect(readFileSync(rows[0].file, 'utf8')).toBe('<h1>1</h1>');
  });
  it('páginas index de pastas diferentes não se misturam', async () => {
    const { sb, rows } = fakeDb();
    for (const d of ['a', 'b']) {
      mkdirSync(join(dir, d)); writeFileSync(join(dir, d, 'index.html'), d);
      await saveArtifacts(fence(JSON.stringify({ title: 'Painel', file: join(dir, d, 'index.html') })), ctx(sb));
    }
    expect(rows.map((r) => [r.key, r.version])).toEqual([['a-index', 1], ['b-index', 1]]);
    expect(specs(await saveArtifacts(fence(JSON.stringify({ title: 'Painel', file: rows[0].file })), ctx(sb)))[0]).toMatchObject({ key: 'a-index', id: rows[0].id });
  });
  it('texto sem bloco volta igual', async () => {
    expect(await saveArtifacts('nada aqui\n', ctx(fakeDb().sb))).toBe('nada aqui\n');
    expect(await saveArtifacts('', ctx(fakeDb().sb))).toBe('');
  });
});

it('histórico pro modelo troca a página pelo arquivo e mantém o documento', () => {
  const md = fence('{"title":"D","content":"x","format":"md","id":"1","key":"d","version":1}');
  expect(artifactsForModel(`a\n${fence('{"title":"P","format":"html","id":"1","key":"p","version":3}')}\nb\n${md}`))
    .toBe(`a\n[página interativa "P", versão 3, feita a partir de p.html]\nb\n${md}`);
  expect(artifactsForModel(fence('{"title":"P","format":"html","id":"1","key":"a-index","version":2}'))).toBe('[página interativa "P", versão 2]');
  expect(artifactsForModel(null)).toBe('');
});

it('chave estável', () => {
  expect(slug('Relatório — Ação & Cia.')).toBe('relatorio-acao-cia');
  expect(slug('???')).toBe('documento');
  expect(slug('a'.repeat(60))).toBe('a'.repeat(60));
  const [nov, dez] = ['novembro/2026', 'dezembro/2026'].map((m) => slug(`Relatório de desempenho das campanhas de tráfego pago — cliente — ${m}`));
  expect(nov).not.toBe(dez);
  expect(nov.length).toBeLessThanOrEqual(60);
  expect(slug(nov)).toBe(nov);
  expect(artifactsForModel(fence(JSON.stringify({ title: 'P', format: 'html', id: '1', key: nov, version: 1 })))).toBe('[página interativa "P", versão 1]');
});
