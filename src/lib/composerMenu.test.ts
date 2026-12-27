import { describe, expect, it } from 'vitest';
import { insertMention, matchFiles, matchSkills, menuTrigger } from './composerMenu';

describe('composerMenu', () => {
  it('separa skill, comando e menção', () => {
    expect(menuTrigger('/')).toEqual({ kind: 'skill', query: '' });
    expect(menuTrigger('/Meta')).toEqual({ kind: 'skill', query: 'meta' });
    expect(menuTrigger('//')).toEqual({ kind: 'command', query: '' });
    expect(menuTrigger('//pla')).toEqual({ kind: 'command', query: 'pla' });
    expect(menuTrigger('olha o @src/pa')).toEqual({ kind: 'mention', query: 'src/pa' });
  });
  it('fecha depois do espaço e não confunde texto comum', () => {
    for (const t of ['', '/meta-api ', '// oi', 'a / b', 'fulano@x.com', '@Atlas ', '/a\nb']) expect(menuTrigger(t)).toBeNull();
  });
  it('insere no lugar do @', () => {
    expect(insertMention('vê @tal', 'src/pages/TalkPage.tsx')).toBe('vê @src/pages/TalkPage.tsx ');
    expect(insertMention('@', 'docs/meu plano.md')).toBe('@"docs/meu plano.md" ');
    expect(insertMention('@am', 'Amanda Lima')).toBe('@Amanda Lima ');
    expect(insertMention('@x', 'a$&b.ts')).toBe('@a$&b.ts ');
  });
  it('skills: começo do nome primeiro, descrição por último', () => {
    const s = (slug: string, description = '') => ({ slug, name: slug, description });
    expect(matchSkills([s('x', 'fala de meta'), s('a-meta'), s('meta-api'), s('y')], 'meta').map((x) => x.slug)).toEqual(['meta-api', 'a-meta', 'x']);
  });
  it('arquivos: nome antes do caminho', () => {
    expect(matchFiles(['talk/a.ts', 'src/pages/TalkPage.tsx', 'src/old/MyTalk.ts', 'b.ts'], 'talk')).toEqual(['src/pages/TalkPage.tsx', 'src/old/MyTalk.ts', 'talk/a.ts']);
    expect(matchFiles(['a/b/c.ts', 'c.ts'], '')).toEqual(['c.ts', 'a/b/c.ts']);
  });
});
