import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { LocalPathContext, isPathCode, isPathLink, splitLine } from './LocalPathContext';
import { Markdown, toArtifact } from './Markdown';

const native = vi.hoisted(() => ({ mac: false }));
vi.mock('@/lib/native', async (original) => ({ ...(await original<object>()), isMacApp: () => native.mac }));

const render = (text: string, withPanel = true) =>
  renderToStaticMarkup(createElement(Markdown, { text, onOpenArtifact: withPanel ? () => {} : undefined }));

const doc = '# Parceria Estratégica\n\n> **Proposta:** sócia de tecnologia\n\n| Frente | Status |\n| --- | --- |\n| Vendas | Produção |';
const artifactJson = JSON.stringify({ title: 'Pitch de Parceria', type: 'pitch', content: doc });

describe('Markdown — bloco ```artifact', () => {
  it('cerca fechada vira cartão', () => {
    const html = render(`Segue:\n\n\`\`\`artifact\n${artifactJson}\n\`\`\``);
    expect(html).toContain('Pitch de Parceria');
    expect(html).not.toContain('{&quot;title&quot;');
  });

  it('cerca órfã com JSON cortado no meio (retorno de demanda truncado) vira cartão incompleto', () => {
    const cut = artifactJson.slice(0, artifactJson.indexOf('| Vendas'));
    const html = render(`A tese que montei.\n\n\`\`\`artifact\n${cut}\n\n_(resposta completa no quadro de demandas)_`);
    expect(html).toContain('Pitch de Parceria');
    expect(html).toContain('incompleto');
    expect(html).not.toContain('{&quot;title&quot;');
  });

  it('conteúdo recuperado renderiza como markdown, sem \\n literal', () => {
    const cut = artifactJson.slice(0, artifactJson.indexOf('| Vendas'));
    const html = render(`\`\`\`artifact\n${cut}`, false);
    expect(html).toContain('>Parceria Estratégica</div>');
    expect(html).toContain('<blockquote');
    expect(html).toContain('<table');
    expect(html).not.toContain('\\n');
  });

  it('cerca órfã com JSON inteiro não marca incompleto', () => {
    const html = render(`\`\`\`artifact\n${artifactJson}`);
    expect(html).toContain('Pitch de Parceria');
    expect(html).not.toContain('incompleto');
  });

  it('corte no meio de um escape não quebra a recuperação', () => {
    const json = JSON.stringify({ title: 'T', content: 'linha 1\nlinha 2' });
    const html = render(`\`\`\`artifact\n${json.slice(0, json.indexOf('\\n') + 1)}`);
    expect(html).toContain('incompleto');
  });
});

describe('Markdown — ```artifact com versão', () => {
  const id = '3f0c1a52-9d1e-4a64-8a0b-1f2e3d4c5b6a';
  const block = (o: object) => `Pronto:\n\n\`\`\`artifact\n${JSON.stringify(o)}\n\`\`\``;

  it('página com `file` e sem id ainda está sendo preparada', () => {
    for (const withPanel of [true, false]) {
      const html = render(block({ title: 'Simulador', type: 'app', file: 'simulador.html' }), withPanel);
      expect(html).toContain('Simulador');
      expect(html).toContain('Preparando…');
      expect(html).toMatch(/<button[^>]* disabled=""/);
      expect(html).not.toContain('simulador.html');
    }
  });

  it('página pronta mostra que é interativa e a versão, dentro e fora do chat', () => {
    for (const withPanel of [true, false]) {
      const html = render(block({ title: 'Simulador', type: 'app', format: 'html', id, key: 'simulador', version: 2 }), withPanel);
      expect(html).toContain('Página interativa · versão 2');
      expect(html).toContain('lucide-app-window');
      expect(html).not.toContain(' disabled=""');
      expect(html).not.toContain(id);
    }
  });

  it('o aviso que a ponte manda pros apps antigos não passa por conteúdo da página', () => {
    const notice = { title: 'S', format: 'html', id, key: 's', version: 1, content: 'Página interativa. Atualize o app para abrir.' };
    expect(render(block(notice))).toContain('Página interativa · versão 1');
    expect(toArtifact(notice)).toMatchObject({ id, format: 'html', content: undefined });
    expect(toArtifact({ ...notice, format: 'md', content: doc })?.content).toBe(doc);
    expect(toArtifact({ title: 'S', format: 'html', content: '<p>oi</p>' })?.content).toBe('<p>oi</p>');
  });

  it('documento com id mostra a versão, e fora do chat vira cartão em vez de despejar o texto', () => {
    const html = render(block({ title: 'Plano', type: 'relatório', content: doc, format: 'md', id, key: 'plano', version: 3 }), false);
    expect(html).toContain('relatório · versão 3 · abrir no painel');
    expect(html).not.toContain('<table');
  });

  it('documento antigo, sem id, segue como antes', () => {
    expect(render(block({ title: 'Plano', type: 'pitch', content: doc }))).toContain('pitch · abrir no painel');
    expect(render(block({ title: 'Plano', content: doc }), false)).toContain('<table');
  });

  it('sem conteúdo, id nem arquivo, ou com campo do tipo errado, mostra o bloco como está', () => {
    for (const o of [{ title: 'x' }, { title: 'x', id: 'nao-e-uuid' }, { title: 'x', id: { a: 1 } }, { title: 'x', content: 7 }, { title: 'x', file: ['a'] }]) {
      const html = render(block(o));
      expect(html).not.toContain('abrir no painel');
      expect(html).not.toContain('Preparando');
    }
    expect(() => render('```artifact\nnull\n```')).not.toThrow();
  });

  it('título e tipo com HTML saem escapados', () => {
    const html = render(block({ title: '<img src=x onerror=alert(1)>', type: '<b>t</b>', format: 'html', id, key: 'k', version: 1 }));
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<b>');
  });

  it('cerca que não fechou, com o JSON inteiro, também vira cartão', () => {
    expect(render(`\`\`\`artifact\n${JSON.stringify({ title: 'S', format: 'html', id, key: 's', version: 4 })}`)).toContain('versão 4');
  });
});

describe('Markdown — divisor', () => {
  it.each(['---', '-----', '***', '- - -', '  ---  '])('%j vira linha divisória', (hr) => {
    const html = render(`antes\n\n${hr}\n\ndepois`);
    expect(html).toContain('<hr');
    expect(html).not.toContain('--');
    expect(html).not.toContain('<li');
  });

  it('colado no parágrafo ou na lista também separa', () => {
    expect(render('antes\n---\ndepois')).toMatch(/antes<\/p><hr[^>]*><p[^>]*>depois/);
    expect(render('- a\n- - -\n- b').match(/<ul/g)).toHaveLength(2);
  });

  it('não mexe em separador de tabela, código, `--` nem linha de assinatura', () => {
    expect(render('| a | b |\n| --- | --- |\n| 1 | 2 |')).not.toContain('<hr');
    expect(render('```\n---\n```')).not.toContain('<hr');
    expect(render('--')).not.toContain('<hr');
    expect(render('______________')).toContain('______________');
  });
});

describe('Markdown — itálico com asterisco', () => {
  const em = (html: string) => [...html.matchAll(/<em[^>]*>(.*?)<\/em>/g)].map((m) => m[1]);

  it.each([
    ['*texto*', ['texto']],
    ['um *a* e *b*, fim', ['a', 'b']],
    ['(*nota de rodapé*).', ['nota de rodapé']],
    ['- item com *ênfase*', ['ênfase']],
    ['_antigo_ e *novo*', ['antigo', 'novo']],
  ])('%j', (text, expected) => {
    const html = render(text);
    expect(em(html)).toEqual(expected);
    expect(html).not.toContain('*');
  });

  it('mantém negrito, link e código dentro do itálico', () => {
    const html = render('*Fonte: [IBGE](https://ibge.gov.br), **2026**, `x`* e **fora**');
    expect(html).toMatch(/<em[^>]*>Fonte: <a href="https:\/\/ibge\.gov\.br"/);
    expect(html.match(/<strong/g)).toHaveLength(2);
    expect(html).toContain('<code');
    expect(html).not.toContain('*');
  });

  it('***x*** vira negrito + itálico', () => {
    expect(render('***x***')).toMatch(/<em[^>]*><strong[^>]*>x<\/strong><\/em>/);
  });

  it.each([
    '2 * 3 * 4', 'a*b*c', 'média*peso*índice', 'valor* e prazo*', '*Sujeito a alteração',
    '*.ts,*.tsx', '*.ts e *.tsx', 'count(*), sum(*)', '*/5 * * * *', '*um\ndois*', '\\*escapado\\*',
  ])('%j fica como está', (text) => {
    const html = render(text);
    expect(html).not.toContain('<em');
    expect(html).toContain(text);
  });

  it('entrada hostil não trava', () => {
    const t0 = performance.now();
    for (const s of ['*a ', '*a **b** ', ' *a **b', '**a *', '- ', '* a*b ']) render(s.repeat(5000));
    render(`*${'a '.repeat(20000)}`);
    render(`*a${' '.repeat(20000)}*`);
    render(`${'- '.repeat(20000)}x`);
    expect(performance.now() - t0).toBeLessThan(2000);
  });
});

describe('Markdown — imagem gerada pelo GPT', () => {
  const img = '![Imagem gerada](anexo:u1/s1/1-abc-imagem-gpt.png)';

  it('vira imagem, mesmo colada num parágrafo, e o caminho não aparece', () => {
    for (const text of [`Pronto.\n\n${img}`, `Fico com esta:\n${img}\ne é isso`]) {
      const html = render(text);
      expect(html).toContain('Carregando imagem');
      expect(html).not.toContain('anexo:');
    }
  });

  it('duas imagens viram dois blocos', () => {
    expect(render(`${img}\n\n${img}`).match(/Carregando imagem/g)).toHaveLength(2);
  });
});

describe('Markdown — link pra arquivo local', () => {
  it.each([
    ['[a.md](a.md)', 'a.md', 'a.md'],
    ['[Bar.tsx:42](app/Bar.tsx:42)', 'app/Bar.tsx:42', 'Bar.tsx:42'],
    ['- **[a.md](docs/a.md)**: o plano', 'docs/a.md', 'a.md'],
    ['[x](/Users/c/THRIBUS TECH - SISTEMAS/x.md)', '/Users/c/THRIBUS TECH - SISTEMAS/x.md', 'x'],
    ['*veja [x](pasta%20nova/x.md)*', 'pasta nova/x.md', 'x'],
  ])('%j', (text, path, label) => {
    const html = render(text);
    expect(html).toContain(`title="${path}"`);
    expect(html).toContain(`${label}</span>`);
    expect(html).not.toContain('](');
    expect(html).not.toContain('**');
  });

  it('link web segue clicável, e exemplo em código fica como está', () => {
    expect(render('**[site](https://a.com)**')).toMatch(/<strong[^>]*><a href="https:\/\/a\.com"/);
    expect(render('use `[a](b.md)` assim')).toContain('[a](b.md)');
    expect(render('[m](mailto:a@b.c)')).not.toContain('title=');
  });

  it('entrada hostil não trava', () => {
    const t0 = performance.now();
    for (const s of ['[a](', '[a](b(', '[', '](', '[a](b (c) ']) render(s.repeat(5000));
    expect(performance.now() - t0).toBeLessThan(2000);
  });
});

describe('Markdown — caminho clicável', () => {
  const renderPaths = (text: string) =>
    renderToStaticMarkup(createElement(LocalPathContext.Provider, { value: () => {} }, createElement(Markdown, { text })));
  const clickable = (html: string) => [...html.matchAll(/<button[^>]*title="([^"]*)"[^>]*>/g)].map((m) => m[1]);

  it.each([
    '/Users/c/THRIBUS TECH - SISTEMAS/x.md', '/Users/c/Downloads/nota (1).pdf', '/Volumes/HD/pasta', '~/projetos/a.ts:12',
    'src/a.ts', 'src/a.ts:12', 'src/a.ts:12:5', 'src/a.ts#L12-L20', './docs/plano.md', '.github/workflows/ci.yml',
    'src/@types/x.d.ts', 'docs/relatório-final.md', 'config/.env',
  ])('código `%s` abre', (path) => {
    expect(isPathCode(path)).toBe(true);
    expect(clickable(renderPaths(`veja \`${path}\` ali`))).toEqual([path]);
  });

  it.each([
    'https://a.com/x.html', 'thribus.com/x.html', 'localhost:3100/x.html', 'javascript:alert(1)//a.js', 'file:///Users/c/x.md',
    'npm run build', 'node scripts/x.mjs', 'cat docs/a.md', '~/bin/publica.sh prod', '/Users/c/x --flag', '/Users/c/a.md /Users/c/b.md',
    'src/**/*.ts', '/Users/c/*.md', 'src/{a,b}.ts', '@scope/pkg', '@scope/pkg/x.js', '@/lib/x.ts', '^src/.+\\.ts$', '/api/x.json', '/talk',
    'src/a', 'a.md', 'e/ou', '12/2026', '1/2.5', '../fora/x.md', 'src/../../x.md', '/Users/../etc/hosts.txt', '~/../x/y.md',
    '/Users/c/a".md', "/Users/c/a'.md", '/Users/c/$HOME/x.md', '/Users/c/x.md;rm', '/etc/passwd', '-rf/x.md', '/Users/c/\u202Egpj.exe', '~/', '',
  ])('código `%s` fica como está', (code) => {
    expect(isPathCode(code)).toBe(false);
  });

  it('link pra arquivo abre, com ou sem crase no nome', () => {
    expect(clickable(renderPaths('[a.md](a.md) e [`b.ts:3`](src/b.ts:3), [c](pasta%20nova/c.md) e `d`'))).toEqual(['a.md', 'src/b.ts:3', 'pasta nova/c.md']);
    expect(renderPaths('- **[a.md](docs/a.md)**: o plano')).toMatch(/<strong[^>]*><span[^>]*><button/);
  });

  it.each([
    'javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'java%73cript:alert(1)', 'vbscript:x', 'file:///Users/c/x.md', 'vscode://file/x.md', '#secao', '/talk',
    '../fora.md', '..%2F..%2Fetc%2Fhosts.txt', 'a%22%20onclick=%22alert(1).md', 'a".md', 'thribus.com/x', 'aqui',
  ])('link com destino %j não vira botão nem link', (target) => {
    const html = renderPaths(`[x](${target})`);
    expect(clickable(html)).toEqual([]);
    expect(html).not.toContain('href=');
    expect(html).not.toContain(' onclick="');
  });

  it('bloco de código não ganha link, e sem quem abra a marcação é a de sempre', () => {
    expect(clickable(renderPaths('```\nsrc/a.ts\n```'))).not.toContain('src/a.ts');
    expect(render('`src/a.ts` e [x](src/a.ts)')).toBe(
      '<div><p class="whitespace-pre-wrap"><code class="font-mono text-[0.88em] bg-surface-3 text-brand-bright px-1.5 py-0.5 rounded-md">src/a.ts</code> e '
      + render('[x](src/a.ts)').match(/<span.*<\/span>/)![0] + '</p></div>',
    );
    expect(render('`src/a.ts`')).not.toContain('<button');
  });

  it('no Mac ganha o botão do Finder; dentro de cartão clicável, nenhum', () => {
    expect(renderPaths('`src/a.ts`')).not.toContain('Finder');
    native.mac = true;
    try {
      expect(renderPaths('`src/a.ts`')).toContain('aria-label="Mostrar no Finder"');
      const cards = `\`\`\`cards\n${JSON.stringify([{ title: 'Abrir `src/a.ts`', action: 'abre' }])}\n\`\`\``;
      const html = renderToStaticMarkup(createElement(LocalPathContext.Provider, { value: () => {} }, createElement(Markdown, { text: cards, onAction: () => {} })));
      expect(html).toContain('src/a.ts');
      expect(html).not.toContain('Finder');
    } finally { native.mac = false; }
  });

  it('separa a linha do caminho', () => {
    expect(splitLine('a.md:12:5')).toEqual({ path: 'a.md', line: 12 });
    expect(splitLine('a.md#L7')).toEqual({ path: 'a.md', line: 7 });
    expect(splitLine('/Users/c/x 10:30.md')).toEqual({ path: '/Users/c/x 10:30.md' });
  });

  it('marcador interno forjado no texto não quebra nem some com o resto', () => {
    expect(renderPaths('[a](a.md) \uE0009\uE001 fim')).toContain('fim');
  });

  it('entrada enorme ou hostil não trava', () => {
    const t0 = performance.now();
    const long = `/Users/c/${'a'.repeat(50_000)}.md`;
    expect(isPathCode(long)).toBe(false);
    expect(isPathLink(long)).toBe(false);
    const parts = ['a.', 'a/', './', '~/', ':1', '#L1', ' -', '.a ', 'a/a.', '[`a`](', '[`', '`a/a.a` ', '`~/a.a a` ', '`/Users/a:1` '];
    for (const p of parts) {
      renderPaths(p.repeat(1500));
      renderPaths(`\`${p.repeat(400)}\` `.repeat(5));
      renderPaths(`[x](${p.repeat(400)}) `.repeat(5));
      for (const root of ['', '/Users/', 'src/']) { isPathCode(root + p.repeat(300)); isPathLink(root + p.repeat(300)); }
    }
    expect(performance.now() - t0).toBeLessThan(2000);
  });
});

describe('Markdown — listas', () => {
  it('sub-item fica dentro do item, e a numeração segue', () => {
    const html = render('1. um\n   - a\n   - b\n2. dois');
    expect(html.match(/<ol/g)).toHaveLength(1);
    expect(html).toMatch(/um<\/span><ul[^>]*><li>.*?a<\/span><\/li>.*?b<\/span><\/li><\/ul><\/li>/);
  });

  it('linha em branco entre itens não reinicia a contagem', () => {
    const html = render('1. um\n\n2. dois\n\n3. três\n\nfim');
    expect(html.match(/<ol/g)).toHaveLength(1);
    expect(html.match(/<li/g)).toHaveLength(3);
    expect(html).toMatch(/<p[^>]*>fim/);
  });

  it('lista interrompida por código continua do número certo', () => {
    expect(render('1. um\n```\nx\n```\n2. dois')).toContain('<ol start="2"');
  });

  it('continuação recuada fica no item; texto sem recuo vira parágrafo', () => {
    const html = render('- a\n  segue\nfora');
    expect(html).toContain('a\nsegue</span>');
    expect(html).toMatch(/<p[^>]*>fora/);
  });

  it('recuo, tipo trocado e item solto não perdem texto nem travam', () => {
    const html = render('  - a\n- b\n1. c\n\n\n- d\n      - e\n  - f\n\n| x |');
    for (const t of ['a', 'b', 'c', 'd', 'e', 'f']) expect(html).toContain(`>${t}</span>`);
  });
});
