import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Markdown } from './Markdown';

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
