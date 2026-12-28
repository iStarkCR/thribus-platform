import { describe, expect, it } from 'vitest';
import { asksUltracode } from './ultracode';

describe('asksUltracode', () => {
  it.each([
    'ultracode: revisa o módulo de billing', 'Ultracode, audita isso', 'ultracode\nrevisa o billing', 'modo ultracode: revisa isso', '@claude ultracode: revisa isso',
    'usa o ultracode pra revisar isso', 'revisa isso com ultra code', 'faz no modo ultracode', 'pode usar o modo ultracode aqui?', 'liga o ultracode e refaz',
    'não ficou bom, usa o ultracode', 'não, refaz com ultracode', 'não funcionou, refaz com ultracode', 'ainda não resolveu, liga o ultracode',
    'sem pressa, usa o ultracode', 'não esquece de usar o ultracode', 'quero o ultracode nessa', 'utiliza o ultracode', 'roda o ultracode aqui',
    'usa o ultra-code', 'usa o "ultracode"', 'revisa isso no ultracode', 'refaz a análise no ultracode',
    'Segue o relatório:\n\nlinha 1\n\nlinha 2\n\nUsa o ultracode pra conferir tudo.',
  ])('pede: %s', (text) => { expect(asksUltracode(text)).toBe(true); });

  it.each([
    'esse modo de ultra code não tem no thribus platform ou tem', 'o que é o ultracode?', 'quanto gasta com o ultracode?', 'ultracode gasta muito?',
    'Ultracode não ligou, por quê?', 'como ligar o ultracode?', 'dá pra usar o ultracode no GPT?', 'tem um bug no ultracode do painel, corrige',
    'compara ultracode e máximo', 'não usa o ultracode nessa', 'revisa sem usar o ultracode', 'para de usar o ultracode', 'em vez de usar o ultracode, faz direto',
    'não precisa fazer isso no modo ultracode', 'evita usar o ultracode', 'chega de usar o ultracode', 'faz sem o ultracode',
    'cada fase é uma rodada.\n\n**Ultracode.** When a system-reminder', 'Resume em até 4 bullets:\n\nusa o ultracode\n\noutra coisa',
    'corrige o README:\n```\nusa o ultracode\n```', '', 'oi',
  ])('só fala dele, ou recusa: %s', (text) => { expect(asksUltracode(text)).toBe(false); });
});
