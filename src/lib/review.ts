export interface Finding { severity: 'critical' | 'important' | 'minor'; title: string; file: string | null; line: number | null; detail: string | null; fix: string | null }
export interface Review { summary: string | null; findings: Finding[] }

const RANK = { critical: 0, important: 1, minor: 2 };
const LEVELS: Record<string, Finding['severity']> = {
  critical: 'critical', critico: 'critical', crítico: 'critical', high: 'critical', alta: 'critical',
  important: 'important', importante: 'important', medium: 'important', media: 'important', média: 'important',
};
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** JSON do bloco ```review → revisão pronta pra tela. null quando não é uma revisão. */
export function toReview(data: unknown): Review | null {
  const raw = Array.isArray(data) ? { findings: data } : (data as { summary?: unknown; findings?: unknown } | null);
  if (!raw || !Array.isArray(raw.findings)) return null;
  const findings = raw.findings.flatMap((f: Record<string, unknown>) => {
    const title = str(f?.title) ?? str(f?.detail);
    if (!title) return [];
    const [, path, at] = /^(.*?)(?::(\d+))?$/.exec(str(f.file) ?? '') ?? [];
    const line = Number(f.line ?? at);
    return [{
      severity: LEVELS[String(f.severity ?? '').toLowerCase()] ?? 'minor', title, file: path || null,
      line: Number.isInteger(line) && line > 0 ? line : null, detail: str(f.title) ? str(f.detail) : null, fix: str(f.fix),
    }];
  });
  if (raw.findings.length && !findings.length) return null;
  return { summary: str((raw as { summary?: unknown }).summary), findings: findings.sort((a, b) => RANK[a.severity] - RANK[b.severity]) };
}
