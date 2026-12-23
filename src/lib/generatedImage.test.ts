import { describe, expect, it } from 'vitest';
import { plainImages } from './generatedImage';

describe('plainImages', () => {
  it('troca só a imagem gerada', () => {
    expect(plainImages('Pronto.\n\n![Imagem gerada](anexo:u/s/a.png)')).toBe('Pronto.\n\n[imagem]');
    expect(plainImages('![x](https://a.com/b.png) fica')).toBe('![x](https://a.com/b.png) fica');
  });
});
