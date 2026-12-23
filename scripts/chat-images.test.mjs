import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { imageLines, localizeImages, makeImageStore, withImages } from './chat-images.mjs';

const setup = (upload) => {
  const dir = mkdtempSync(join(tmpdir(), 'img-'));
  const src = join(dir, 'orig.png');
  writeFileSync(src, 'png');
  const out = join(dir, 'out');
  return { src, out, store: makeImageStore({ dir: out, upload }) };
};

describe('imagem gerada', () => {
  it('sobe na pasta do usuário e vira linha do painel', async () => {
    const calls = [];
    const { src, out, store } = setup(async (...a) => { calls.push(a); return {}; });
    const img = await store.save(src, { userId: 'u1', folder: 's1' });
    expect(img.line).toMatch(/^!\[Imagem gerada\]\(anexo:u1\/s1\/[\w-]+-imagem-gpt\.png\)$/);
    expect(existsSync(img.local)).toBe(true);
    expect(calls[0][2]).toBe('image/png');
    expect(localizeImages(`veja\n\n${img.line}`, out)).toBe(`veja\n\n[imagem gerada: ${img.local}]`);
    expect(localizeImages(img.line, '/outra')).toBe('[imagem gerada, visível no painel]');
  });
  it('tenta de novo e, sem conseguir, avisa onde o arquivo ficou', async () => {
    let n = 0;
    const ok = setup(async () => (++n === 1 ? { error: new Error('rede') } : {}));
    expect((await ok.store.save(ok.src, { userId: 'u', folder: 's' })).line).toMatch(/anexo:/);
    const bad = setup(async () => ({ error: new Error('rede') }));
    const img = await bad.store.save(bad.src, { userId: 'u', folder: 's' });
    expect(img.line).toContain('não subiu');
    expect(img.line).toContain(img.local);
    expect((await bad.store.save('/nao/existe.png', { userId: 'u', folder: 's' })).line).toContain('/nao/existe.png');
  });
  it('acrescenta as imagens só quando o texto não posicionou nenhuma', () => {
    const a = { line: '![Imagem gerada](anexo:u/s/a.png)' };
    const b = { line: '![Imagem gerada](anexo:u/s/b.png)' };
    expect(withImages('pronto', [])).toBe('pronto');
    expect(imageLines(`x\n${a.line}\ny ![z](https://a.com/b.png)`)).toEqual([a.line]);
    expect(imageLines(null)).toEqual([]);
    expect(withImages('pronto', [a, b])).toBe(`pronto\n\n${a.line}\n\n${b.line}`);
    expect(withImages('', [a])).toBe(a.line);
    expect(withImages(`fico com esta\n${b.line}`, [a, b])).toBe(`fico com esta\n${b.line}`);
  });
});
