/**
 * Menus do campo de mensagem: `/` skills, `//` comandos do painel, `@` colaborador ou
 * arquivo. Aqui só o que é texto → resultado; a tela fica em useComposerMenu.
 */
export type MenuTrigger = { kind: 'skill' | 'command' | 'mention'; query: string };

const MENTION = /(^|\s)@([\p{L}\d_./-]*)$/u;

export function menuTrigger(input: string): MenuTrigger | null {
  if (/^\/\/\S*$/.test(input)) return { kind: 'command', query: input.slice(2).toLowerCase() };
  if (/^\/\S*$/.test(input)) return { kind: 'skill', query: input.slice(1).toLowerCase() };
  const m = MENTION.exec(input);
  return m ? { kind: 'mention', query: m[2].toLowerCase() } : null;
}

/** Troca o `@…` do fim pelo escolhido. Caminho com espaço vai entre aspas. */
export function insertMention(input: string, value: string): string {
  const text = /\s/.test(value) && value.includes('/') ? `"${value}"` : value;
  return input.replace(MENTION, (_, before: string) => `${before}@${text} `);
}

export interface SkillItem { slug: string; name: string; description: string | null }

export function matchSkills(skills: SkillItem[], query: string): SkillItem[] {
  if (!query) return skills;
  const rank = (s: SkillItem) => {
    if (s.slug.startsWith(query)) return 0;
    if (s.slug.includes(query) || s.name.toLowerCase().includes(query)) return 1;
    return s.description?.toLowerCase().includes(query) ? 2 : 3;
  };
  return skills.map((s) => [rank(s), s] as const).filter(([r]) => r < 3).sort((a, b) => a[0] - b[0]).map(([, s]) => s);
}

/** Nome do arquivo vale mais que o caminho; entre iguais, o mais raso. */
export function matchFiles(files: string[], query: string, limit = 20): string[] {
  const scored: [number, string][] = [];
  for (const f of files) {
    const path = f.toLowerCase();
    const name = path.slice(path.lastIndexOf('/') + 1);
    const rank = name.startsWith(query) ? 0 : name.includes(query) ? 1 : path.includes(query) ? 2 : -1;
    if (rank >= 0) scored.push([rank * 1000 + path.split('/').length * 10 + path.length / 100, f]);
  }
  return scored.sort((a, b) => a[0] - b[0]).slice(0, limit).map(([, f]) => f);
}
