import { describe, expect, it, vi } from 'vitest';
import { finalAnswer, noteHtml, saveToNotes } from './saveNote';
import { createNote } from '@/lib/native';

vi.mock('@/lib/native', () => ({ createNote: vi.fn(async () => {}) }));

describe('noteHtml', () => {
  it('escapa todo texto, inclusive dentro de código, título e tabela', () => {
    const evil = '<img src=x onerror="alert(1)">';
    const html = noteHtml([`# ${evil}`, evil, `- ${evil}`, `\`${evil}\``, '```', evil, '```', `| ${evil} | b |`].join('\n'));
    expect(html).not.toContain('<img');
    expect(html.match(/&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/g)).toHaveLength(6);
  });

  it('só http(s) vira link; aspas no endereço não abrem atributo', () => {
    expect(noteHtml('[site](https://a.com/x?y=1&z=2)')).toBe('<div><a href="https://a.com/x?y=1&amp;z=2">site</a></div>');
    expect(noteHtml('[x](javascript:alert) e [plano.md](docs/plano.md)')).toBe('<div>x e plano.md</div>');
    expect(noteHtml('veja https://a.com/b.')).toBe('<div>veja <a href="https://a.com/b">https://a.com/b</a>.</div>');
    expect(noteHtml('[a](https://a.com/"onclick="b)')).not.toContain('"onclick');
  });

  it('título, negrito, citação e linha em branco', () => {
    expect(noteHtml('## Plano **B**\n\n> **Meta:** 10%\n#### Fim')).toBe(
      '<h2>Plano <b>B</b></h2>\n<div><br></div>\n<div><b>Meta:</b> 10%</div>\n<h3>Fim</h3>',
    );
    expect(noteHtml('**veja [isto](https://a.com) e `x*y`**')).toBe('<div><b>veja <a href="https://a.com">isto</a> e <tt>x*y</tt></b></div>');
  });

  it('listas, com sublista e numeradas', () => {
    expect(noteHtml('- a\n  - a1\n  - a2\n- b\n1. um\n2. dois')).toBe(
      '<ul><li>a<ul><li>a1</li><li>a2</li></ul></li><li>b</li></ul>\n<ol><li>um</li><li>dois</li></ol>',
    );
  });

  it('passos separados por linha em branco ou detalhe seguem na mesma lista', () => {
    expect(noteHtml('1. **Um**\n\n   detalhe\n\n2. **Dois**\n3. **Três**\n\nFim')).toBe(
      '<ol><li><b>Um</b><br>detalhe</li><li><b>Dois</b></li><li><b>Três</b></li></ol>\n<div><br></div>\n<div>Fim</div>',
    );
    expect(noteHtml('1. a\n\n   - a1\n\n2. b')).toBe('<ol><li>a<ul><li>a1</li></ul></li><li>b</li></ol>');
    expect(noteHtml('- a\n\n1. um')).toBe('<ul><li>a</li></ul>\n<div><br></div>\n<ol><li>um</li></ol>');
  });

  it('lista numerada cortada por texto ou código continua com o número certo', () => {
    expect(noteHtml('1. Um\ndetalhe\n2. Dois\n3. Três')).toBe('<ol><li>Um</li></ol>\n<div>detalhe</div>\n<div>2. Dois</div><div>3. Três</div>');
    expect(noteHtml('1. Um\n   ```\n   x\n   ```\n2. Dois')).toBe(
      '<ol><li>Um</li></ol>\n<div><tt>&nbsp;&nbsp;&nbsp;x</tt></div>\n<div>2. Dois</div>',
    );
  });

  it('tabela vira linhas simples, com o cabeçalho em negrito', () => {
    expect(noteHtml('| Frente | Status |\n| --- | :-: |\n| Vendas \\| B2B | ok |')).toBe(
      '<div><b>Frente | Status</b></div>\n<div>Vendas | B2B | ok</div>',
    );
  });

  it('código mantém o recuo e não formata o que está dentro', () => {
    expect(noteHtml('```ts\nif (a) {\n  **b**\n}\n```')).toBe(
      '<div><tt>if (a) {</tt></div><div><tt>&nbsp;&nbsp;**b**</tt></div><div><tt>}</tt></div>',
    );
  });

  it('documento, cartões e gráfico entram pelo conteúdo, nunca como JSON', () => {
    const artifact = `\`\`\`artifact\n${JSON.stringify({ title: 'Pitch', content: '- um' })}\n\`\`\``;
    expect(noteHtml(artifact)).toBe('<h2>Pitch</h2><ul><li>um</li></ul>');
    expect(noteHtml('```artifact\n{"title":"Painel","format":"html","id":"1","content":"Atualize o app"}\n```')).toBe('<h2>Painel</h2>');
    expect(noteHtml('```chart\n{"title":"Vendas","data":[{"label":"Jan","value":0}]}\n```')).toBe('<h2>Vendas</h2><ul><li>Jan · 0</li></ul>');
    expect(noteHtml('```cards\n[{"title":"A","status":"ok"}]\n```')).toBe('<ul><li>A · ok</li></ul>');
  });
});

it('finalAnswer tira o raciocínio, que o chat recolhe', () => {
  expect(finalAnswer('vou conferir\n<!-- final -->\n**Resumo:** 3 contratos.')).toBe('**Resumo:** 3 contratos.');
  expect(finalAnswer('só a resposta')).toBe('só a resposta');
});

it('saveToNotes guarda só a resposta final', async () => {
  await saveToNotes('Resumo', 'deixa eu ver os arquivos…\n<!--FINAL-->\nPronto.');
  expect(createNote).toHaveBeenCalledWith('Resumo', '<div>Pronto.</div>');
});
