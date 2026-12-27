import { describe, expect, it } from 'vitest';
import { isPlan, skillNote, splitSuggestion } from './turn-extras.mjs';

describe('turn-extras', () => {
  it('plano pelo meta ou pelo texto do painel antigo', () => {
    expect(isPlan({ meta: { plan: true }, content: 'x' })).toBe(true);
    expect(isPlan({ meta: null, content: 'x\n\n[MODO PLANO: liste os passos]' })).toBe(true);
    expect(isPlan({ meta: {}, content: 'faz o plano' })).toBe(false);
  });
  it('/skill só vale no começo e se a skill existe', () => {
    const has = (s) => s === 'meta-api';
    expect(skillNote('/meta-api posta isso', has)).toContain('skill: "meta-api"');
    expect(skillNote('/meta-api', has)).not.toBe('');
    expect(skillNote('/skill save', has)).toBe('');
    expect(skillNote('/legal:brief hoje', () => true)).toContain('skill: "legal:brief"');
    expect(skillNote('/Users/x/a.txt', () => true)).toBe('');
    expect(skillNote('/../segredo', () => true)).toBe('');
    expect(skillNote('usa a /meta-api', has)).toBe('');
  });
  it('separa a sugestão do texto', () => {
    expect(splitSuggestion('Pronto.\n\n<!--PROXIMA: pode publicar-->')).toEqual({ text: 'Pronto.', suggestion: 'pode publicar' });
    expect(splitSuggestion('Pronto.\n<!--PROXIMA: a-->\n![Imagem](anexo:x)')).toEqual({ text: 'Pronto.\n\n![Imagem](anexo:x)', suggestion: 'a' });
    expect(splitSuggestion('Pronto.')).toEqual({ text: 'Pronto.', suggestion: null });
    expect(splitSuggestion('A\n<!--PROXIMA: -->').suggestion).toBe(null);
  });
  it('resposta em partes: vale a sugestão do fim e nenhum marcador sobra no texto', () => {
    expect(splitSuggestion('Lancei, já volto.\n<!--PROXIMA: me avisa-->\n\nAcabou.\n<!--PROXIMA: pode publicar-->')).toEqual({ text: 'Lancei, já volto.\n\nAcabou.', suggestion: 'pode publicar' });
    expect(splitSuggestion('Lancei.\n<!--PROXIMA: me avisa-->\n\npenso\n<!--FINAL-->\nAcabou.')).toEqual({ text: 'Lancei.\n\npenso\n<!--FINAL-->\nAcabou.', suggestion: null });
    expect(splitSuggestion('Lancei.\n<!--PROXIMA: me avisa-->\n\nAcabou.\n<!--PROX').text).toBe('Lancei.\n\nAcabou.');
  });
  it('no meio da escrita o marcador não aparece e o <!--FINAL--> fica', () => {
    const full = 'penso\n<!--FINAL-->\nPronto.\n<!--PROXIMA: ok-->';
    for (let i = full.indexOf('Pronto.') + 7; i <= full.length; i++) {
      expect(splitSuggestion(full.slice(0, i)).text.trimEnd()).toBe('penso\n<!--FINAL-->\nPronto.');
    }
    expect(splitSuggestion('penso\n<!--FINAL-->').text).toBe('penso\n<!--FINAL-->');
  });
});
