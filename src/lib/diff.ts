export interface DiffLine { kind: 'add' | 'del' | 'ctx' | 'hunk'; text: string; old: number | null; now: number | null }

/** Patch unificado de um arquivo → linhas numeradas (sem o cabeçalho do git). */
export function parsePatch(patch: string): DiffLine[] {
  const out: DiffLine[] = [];
  let old = 0;
  let now = 0;
  let body = false;
  for (const raw of patch.replace(/\n$/, '').split('\n')) {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(raw);
    if (h) {
      old = Number(h[1]);
      now = Number(h[2]);
      body = true;
      out.push({ kind: 'hunk', text: h[3].trim(), old: null, now: null });
    } else if (!body || raw.startsWith('\\')) continue;
    else if (raw[0] === '+') out.push({ kind: 'add', text: raw.slice(1), old: null, now: now++ });
    else if (raw[0] === '-') out.push({ kind: 'del', text: raw.slice(1), old: old++, now: null });
    else out.push({ kind: 'ctx', text: raw.slice(1), old: old++, now: now++ });
  }
  return out;
}

export interface LineComment { id: string; path: string; line: number; removed: boolean; code: string; text: string }

/** Todos os comentários viram uma mensagem só pro colaborador. */
export function commentsMessage(comments: LineComment[]): string {
  const items = [...comments]
    .sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line)
    .map((c) => `**${c.path}:${c.line}**${c.removed ? ' (linha removida)' : ''}\n\`\`\`\n${c.code.replace(/```/g, "'''")}\n\`\`\`\n${c.text.trim()}`);
  return `Comentários no código, ajuste cada um:\n\n${items.join('\n\n')}`;
}
