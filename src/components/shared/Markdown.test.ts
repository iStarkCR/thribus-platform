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
