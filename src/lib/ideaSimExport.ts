import {
  ATTITUDE_BY_STANCE, INTENT_LABEL, OBJECTION_LABEL, PRAISE_LABEL, PREDISPOSITION_LABEL, PRICE_UNIT_LABEL,
  RECOMMENDATION_LABEL, REGION_LABEL, SEVERITY_LABEL, STANCE_BY_ATTITUDE, STANCE_LABEL, UF_REGION,
  type Debate, type GroupQuestion, type IdeaBrief, type Intent, type MaterialRef, type MaterialReview,
  type PanelSegment, type PriceUnit, type Recommendation, type SegmentCut, type SimulationMetrics,
  type SimulationPersona, type SimulationSummary,
} from '@/lib/ideaSimModel';

export interface SimulationExportInput {
  title: string;
  ideaText: string;
  brief: IdeaBrief | null;
  summary: SimulationSummary | null;
  metrics: SimulationMetrics;
  personas: SimulationPersona[];
  segments: PanelSegment[];
  materials: MaterialRef[] | null;
  materialReview: MaterialReview | null;
  costUsd: number;
  createdAt: string;
  version: number;
  questions?: GroupQuestion[];
  debates?: Debate[];
}

const DISCLAIMER =
  'Personas sintéticas geradas por IA a partir de um painel sorteado. Servem para achar ângulos, objeções e hipóteses — não substituem conversa com clientes reais nem decidem sozinhas.';

const TZ = 'America/Sao_Paulo';

// ─── Formatação ────────────────────────────────────────────────────────────

const nf = (n: number, digits = 1) => n.toLocaleString('pt-BR', { maximumFractionDigits: digits });

const fmtPct = (n: number | null | undefined) => (n == null ? '—' : `${nf(n)}%`);

const fmtSigned = (n: number | null | undefined) => (n == null ? '—' : n > 0 ? `+${nf(n)}` : n < 0 ? `−${nf(-n)}` : '0');

function fmtBrl(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—';
  const v = Math.round(n * 100) / 100;
  const opts = Number.isInteger(v) ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 };
  return `R$ ${v.toLocaleString('pt-BR', opts)}`;
}

const unitSuffix = (unit: PriceUnit | null) => (unit && unit !== 'unico' ? PRICE_UNIT_LABEL[unit] : '');

function fmtPrice(n: number | null | undefined, unit: PriceUnit | null): string {
  if (n == null) return '—';
  return unit === 'unico' ? `${fmtBrl(n)} (pagamento único)` : `${fmtBrl(n)}${unitSuffix(unit)}`;
}

function fmtUsd(n: number): string {
  const d = n < 0.1 ? 3 : 2;
  return `US$ ${n.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d })}`;
}

function fmtDate(iso: string, withTime = false): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return withTime
    ? d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: TZ })
    : d.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: TZ });
}

const strs = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string' && s.trim() !== '').map((s) => s.trim()) : [];

const clampPct = (v: number) => Math.round(Math.max(0, Math.min(100, v)) * 10) / 10;

// ─── Dados derivados (compartilhados por MD e HTML) ────────────────────────

const attitudeOf = (p: SimulationPersona) => p.attitude ?? ATTITUDE_BY_STANCE[p.stance] ?? 0;

const sentimentLabel = (a: number) => (a >= 1 ? 'Positivo' : a <= -1 ? 'Negativo' : 'Neutro');

const stanceOfAttitude = (a: number) => STANCE_LABEL[STANCE_BY_ATTITUDE[String(a)] ?? 'neutral'];

const INTENT_RANK: Record<Intent, number> = { certeza_sim: 4, provavel_sim: 3, talvez: 2, provavel_nao: 1, certeza_nao: 0 };

const quoteOf = (p: SimulationPersona) => (p.reactionText || p.profile?.reaction_long || '').trim();

interface Ctx {
  input: SimulationExportInput;
  m: SimulationMetrics;
  summary: SimulationSummary | null;
  unit: PriceUnit | null;
  price: number | null;
  byId: Map<string, SimulationPersona>;
  segLabel: (key: string | null) => string | null;
}

function context(input: SimulationExportInput): Ctx {
  const labels = new Map(input.segments.map((s) => [s.key, s.label]));
  return {
    input,
    m: input.metrics,
    summary: input.summary,
    unit: input.brief?.price_unit ?? null,
    price: input.metrics.priceBrl ?? input.brief?.price_brl ?? null,
    byId: new Map(input.personas.map((p) => [p.id, p])),
    segLabel: (key) => (key ? labels.get(key) ?? key : null),
  };
}

function personaHeadline(p: SimulationPersona): string {
  return p.age != null ? `${p.name}, ${p.age}` : p.name;
}

function personaMeta(p: SimulationPersona, c: Ctx): string {
  const place = p.city && p.uf ? `${p.city}/${p.uf}` : p.uf ?? p.city;
  return [p.occupation, place, c.segLabel(p.segment)].filter(Boolean).join(' · ');
}

/** 5 mais positivas / 5 mais negativas, preferindo segmentos diferentes antes de repetir. */
function pickQuotes(personas: SimulationPersona[], dir: 1 | -1, k = 5): SimulationPersona[] {
  const key = (p: SimulationPersona) => [attitudeOf(p), p.intent ? INTENT_RANK[p.intent] : 2, p.nps ?? 5];
  const ranked = personas
    .filter((p) => quoteOf(p) && (dir > 0 ? attitudeOf(p) >= 1 : attitudeOf(p) <= -1))
    .sort((a, b) => {
      const ka = key(a);
      const kb = key(b);
      for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return (kb[i] - ka[i]) * dir;
      return (a.slotNo ?? Number.MAX_SAFE_INTEGER) - (b.slotNo ?? Number.MAX_SAFE_INTEGER);
    });
  const picked: SimulationPersona[] = [];
  const seen = new Set<string>();
  for (const p of ranked) {
    if (picked.length >= k) break;
    const seg = p.segment ?? '';
    if (!seen.has(seg)) { seen.add(seg); picked.push(p); }
  }
  for (const p of ranked) {
    if (picked.length >= k) break;
    if (!picked.includes(p)) picked.push(p);
  }
  return picked.sort((a, b) => ranked.indexOf(a) - ranked.indexOf(b));
}

type Tone = 'brand' | 'green' | 'red' | 'amber' | 'neutral';

interface Kpi { label: string; value: string; sub: string; tone: Tone }

const REC_TONE: Record<Recommendation, Tone> = { seguir: 'green', ajustar: 'amber', pivotar: 'amber', abandonar: 'red' };

function buildKpis(c: Ctx): Kpi[] {
  const { m, unit, price } = c;
  const wtpTone: Tone = m.wtp && price != null ? (m.wtp.median >= price ? 'green' : 'amber') : 'neutral';
  return [
    {
      label: 'Score',
      value: m.score == null ? '—' : String(m.score),
      sub: m.recommendation ? RECOMMENDATION_LABEL[m.recommendation] : m.legacy ? 'simulação legada' : '—',
      tone: m.recommendation ? REC_TONE[m.recommendation] : 'neutral',
    },
    { label: 'Positivo', value: fmtPct(m.sentiment.positivePct), sub: `${m.sentiment.positive} de ${m.n} personas`, tone: 'green' },
    { label: 'Negativo', value: fmtPct(m.sentiment.negativePct), sub: `${m.sentiment.negative} de ${m.n} personas`, tone: 'red' },
    { label: 'Comprariam (T2B)', value: fmtPct(m.t2bPct), sub: 'com certeza + provavelmente', tone: 'brand' },
    {
      label: 'NPS',
      value: fmtSigned(m.nps),
      sub: `ruído ±${nf(m.noisePp)} pp`,
      tone: m.nps == null ? 'neutral' : m.nps >= 30 ? 'green' : m.nps >= 0 ? 'amber' : 'red',
    },
    {
      label: 'Pagariam (mediana)',
      value: m.wtp ? `${fmtBrl(m.wtp.median)}${unitSuffix(unit)}` : '—',
      sub: price != null ? `ficha: ${fmtPrice(price, unit)}` : 'ficha sem preço',
      tone: wtpTone,
    },
  ];
}

interface ScoreRow { label: string; value: number | null; weight: string }

function scoreRows(m: SimulationMetrics): ScoreRow[] {
  if (!m.scoreParts) return [];
  const withPrice = m.scoreParts.pf != null;
  return [
    { label: 'Intenção de compra (T2B)', value: m.scoreParts.t2b, weight: withPrice ? '50%' : '71%' },
    ...(withPrice ? [{ label: 'Pagariam o preço da ficha (PF)', value: m.scoreParts.pf, weight: '30%' }] : []),
    { label: 'Sem objeção bloqueante', value: m.scoreParts.noBlock, weight: withPrice ? '20%' : '29%' },
  ];
}

function scoreFormula(m: SimulationMetrics): string {
  return m.scoreParts && m.scoreParts.pf == null
    ? 'Score = (0,5·T2B + 0,2·(1 − BL)) ÷ 0,7 — ficha sem preço'
    : 'Score = 0,5·T2B + 0,3·PF + 0,2·(1 − BL)';
}

const REC_BANDS = '≥ 60 seguir · 45–59 ajustar · 30–44 pivotar · < 30 abandonar';

function extraCuts(m: SimulationMetrics): { title: string; rows: SegmentCut[] }[] {
  return [
    { title: 'Faixa etária', rows: m.byAge },
    { title: 'Classe / porte', rows: m.byBand },
    { title: 'Região', rows: m.byRegion },
    { title: 'B2C × B2B', rows: m.byKind },
  ].filter((x) => x.rows.length > 1);
}

function priceStats(c: Ctx): [string, string][] {
  const { m, unit, price } = c;
  if (!m.wtp && !m.tooExpensive && price == null) return [];
  const rows: [string, string][] = [['Preço da ficha', price != null ? fmtPrice(price, unit) : 'não definido']];
  if (m.wtp) {
    rows.push(['Pagariam (mediana)', `${fmtBrl(m.wtp.median)}${unitSuffix(unit)}`]);
    rows.push(['Faixa central (P25–P75)', `${fmtBrl(m.wtp.p25)} – ${fmtBrl(m.wtp.p75)}`]);
  }
  if (m.tooExpensive) rows.push(['Caro demais (mediana)', `${fmtBrl(m.tooExpensive.median)}${unitSuffix(unit)}`]);
  if (m.pfPct != null) rows.push(['Pagariam o preço da ficha', fmtPct(m.pfPct)]);
  if (m.acceptableRange) rows.push(['Faixa aceitável', `${fmtBrl(m.acceptableRange.low)} – ${fmtBrl(m.acceptableRange.high)}`]);
  return rows;
}

const MATERIAL_STATUS: Record<MaterialRef['status'], string> = {
  ok: 'lido', scanned: 'escaneado (sem texto)', truncated: 'lido parcialmente', error: 'erro na leitura',
};
const AUDIENCE_LABEL: Record<MaterialRef['audience'], string> = { cliente: 'Cliente', interno: 'Interno' };
const COVERAGE_LABEL: Record<'sim' | 'parcial' | 'nao', string> = { sim: 'Cobre', parcial: 'Parcial', nao: 'Não cobre' };
const ANSWER_LABEL: Record<'sim' | 'nao' | 'depende', string> = { sim: 'Sim', nao: 'Não', depende: 'Depende' };
const SIDE_LABEL: Record<'pro' | 'contra', string> = { pro: 'pró', contra: 'contra' };

function briefFacts(brief: IdeaBrief | null, unit: PriceUnit | null): [string, string][] {
  if (!brief) return [];
  const facts: [string, string][] = [
    ['Problema', brief.problem],
    ['Solução', brief.solution],
    ['Público-alvo', brief.target_audience],
    ['Modelo de negócio', brief.business_model],
    ['Preço', brief.price_brl != null ? fmtPrice(brief.price_brl, unit) : ''],
    ['Região', brief.region],
  ];
  return facts.filter(([, v]) => v && v.trim());
}

function briefLists(brief: IdeaBrief | null): [string, string[]][] {
  if (!brief) return [];
  const lists: [string, string[]][] = [
    ['Diferenciais', strs(brief.differentials)],
    ['Concorrentes', strs(brief.competitors)],
    ['Hipóteses a validar', strs(brief.assumptions)],
  ];
  return lists.filter(([, v]) => v.length > 0);
}

// ─── Markdown ──────────────────────────────────────────────────────────────

// LLM/material text must not turn into raw HTML, autolinks, remote images or links once the .md
// is rendered (VS Code, GitHub, Obsidian fetch remote images), so '<', '![' and '](' go inert.
const mdSafe = (s: string) => s.replace(/</g, '&lt;').replace(/!\[/g, '!\\[').replace(/\]\(/g, ']\\(');
const mdInline = (s: string) => mdSafe(s.replace(/\s*\r?\n\s*/g, ' ').trim());
const mdCell = (s: string) => mdInline(s).replace(/\|/g, '\\|') || '—';
const mdPara = (s: string) => mdSafe(s.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim());

function mdTable(head: string[], rows: string[][], right: number[] = []): string[] {
  const align = head.map((_, i) => (right.includes(i) ? '---:' : '---'));
  return [
    `| ${head.map(mdCell).join(' | ')} |`,
    `| ${align.join(' | ')} |`,
    ...rows.map((r) => `| ${r.map(mdCell).join(' | ')} |`),
  ];
}

const mdList = (items: string[]) => items.map((s) => `- ${mdInline(s)}`);

function mdCutTable(rows: SegmentCut[], legacy: boolean): string[] {
  const head = legacy ? ['Corte', 'n', 'Positivo', 'Negativo'] : ['Corte', 'n', 'Positivo', 'Negativo', 'T2B', 'NPS', 'WTP mediana'];
  return mdTable(head, rows.map((r) => {
    const base = [r.label, String(r.n), fmtPct(r.positivePct), fmtPct(r.negativePct)];
    return legacy ? base : [...base, fmtPct(r.t2bPct), fmtSigned(r.nps), fmtBrl(r.wtpMedian)];
  }), head.map((_, i) => i).slice(1));
}

export function buildReportMarkdown(input: SimulationExportInput): string {
  const c = context(input);
  const { m, summary, unit } = c;
  const out: string[] = [];
  const h2 = (t: string) => out.push('', `## ${t}`, '');
  const h3 = (t: string) => out.push('', `### ${t}`, '');
  const oneLiner = input.brief?.one_liner || input.ideaText;

  out.push(`# ${mdInline(input.title)}`, '');
  out.push(`Simulador de Ideias · v${input.version} · ${fmtDate(input.createdAt)} · ${m.n} personas · custo ${fmtUsd(input.costUsd)}`);
  if (oneLiner) out.push('', `_${mdInline(oneLiner)}_`);
  out.push('', `> **Aviso:** ${DISCLAIMER}`);

  h2('Indicadores');
  out.push(...mdTable(['Indicador', 'Valor', 'Detalhe'], buildKpis(c).map((k) => [k.label, k.value, k.sub]), [1]));
  out.push('', `Ruído amostral: ±${nf(m.noisePp)} pp (95%) — diferenças menores que isso não são conclusivas.`);

  h2('Veredito');
  if (summary) {
    if (summary.headline) out.push(`**${mdInline(summary.headline)}**`, '');
    if (summary.verdict) out.push(mdPara(summary.verdict), '');
    const rec = m.recommendation ?? summary.recommendation ?? null;
    if (rec) out.push(`**Recomendação: ${RECOMMENDATION_LABEL[rec]}**${summary.recommendation_reason ? ` — ${mdInline(summary.recommendation_reason)}` : ''}`);
    if (summary.ideal_customer) out.push('', `**Cliente ideal:** ${mdInline(summary.ideal_customer)}`);
  } else {
    out.push('Veredito ainda não gerado para esta simulação.');
  }

  const rows = scoreRows(m);
  if (rows.length) {
    h2('Componentes do score');
    out.push(...mdTable(['Componente', 'Valor', 'Peso'], rows.map((r) => [r.label, fmtPct(r.value), r.weight]), [1, 2]));
    out.push('', `${scoreFormula(m)}. Faixas: ${REC_BANDS}.`);
  }

  h2('Sentimento');
  out.push(...mdTable(['Sentimento', 'Personas', '%'], [
    ['Positivo', String(m.sentiment.positive), fmtPct(m.sentiment.positivePct)],
    ['Neutro', String(m.sentiment.neutral), fmtPct(m.sentiment.neutralPct)],
    ['Negativo', String(m.sentiment.negative), fmtPct(m.sentiment.negativePct)],
  ], [1, 2]));
  if (m.intent) {
    h3('Intenção de compra');
    out.push(...mdTable(['Intenção', 'Personas', '%'], m.intent.map((d) => [d.label, String(d.count), fmtPct(d.pct)]), [1, 2]));
  }
  if (m.npsDist) {
    const { promoters, passives, detractors } = m.npsDist;
    out.push('', `**NPS ${fmtSigned(m.nps)}** — ${promoters} promotores · ${passives} neutros · ${detractors} detratores.`);
  }
  if (m.skepticConversionPct != null) {
    out.push('', `**Céticos convertidos:** ${fmtPct(m.skepticConversionPct)} dos céticos/resistentes terminaram positivos.`);
  }

  h2('Objeções');
  if (m.objections.length) out.push(...mdTable(['Categoria', 'Personas', '%'], m.objections.map((d) => [d.label, String(d.count), fmtPct(d.pct)]), [1, 2]));
  if (m.severity) out.push('', `Severidade: ${m.severity.map((d) => `${d.label} ${fmtPct(d.pct)}`).join(' · ')}`);
  const topObj = strs(summary?.top_objections);
  if (topObj.length) out.push('', ...mdList(topObj));

  h2('Elogios');
  if (m.praises.length) out.push(...mdTable(['Categoria', 'Personas', '%'], m.praises.map((d) => [d.label, String(d.count), fmtPct(d.pct)]), [1, 2]));
  const topPraise = strs(summary?.top_praises);
  if (topPraise.length) out.push('', ...mdList(topPraise));

  if (m.bySegment.length) {
    h2('Cortes por segmento');
    out.push(...mdCutTable(m.bySegment, m.legacy));
    const best = m.bestSegment;
    const worst = m.worstSegment;
    if (best && worst && best.key !== worst.key) {
      const metric = (s: SegmentCut) => (m.legacy ? `positivo ${fmtPct(s.positivePct)}` : `T2B ${fmtPct(s.t2bPct)}`);
      out.push('', `Melhor segmento: **${mdInline(best.label)}** (${metric(best)}) · Pior: **${mdInline(worst.label)}** (${metric(worst)}).`);
    }
    for (const cut of extraCuts(m)) {
      h3(cut.title);
      out.push(...mdCutTable(cut.rows, m.legacy));
    }
  }

  const stats = priceStats(c);
  if (stats.length || summary?.pricing_insight) {
    h2('Preço (disposição a pagar)');
    out.push(...stats.map(([k, v]) => `- **${k}:** ${v}`));
    if (m.priceCurve && m.priceCurve.length) {
      out.push('', ...mdTable(['Preço', 'Pagariam', 'Acham caro demais'], m.priceCurve.map((p) => [`${fmtBrl(p.price)}${unitSuffix(unit)}`, fmtPct(p.wouldPayPct), fmtPct(p.tooExpensivePct)]), [1, 2]));
    }
    if (summary?.pricing_insight) out.push('', mdPara(summary.pricing_insight));
  }

  const risks = strs(summary?.risks);
  if (risks.length) { h2('Riscos'); out.push(...mdList(risks)); }

  const steps = (summary?.next_steps ?? []).filter((s) => s && s.experiment);
  if (steps.length) {
    h2('Próximos passos');
    out.push(...mdTable(['Experimento', 'Métrica', 'Por quê'], steps.map((s) => [s.experiment, s.metric, s.why])));
  }

  const angles = strs(summary?.new_angles);
  if (angles.length) { h2('Ângulos novos'); out.push(...mdList(angles)); }

  const materials = input.materials ?? [];
  const review = input.materialReview;
  const coverage = summary?.material_coverage ?? [];
  if (materials.length || review || coverage.length) {
    h2('Material');
    if (materials.length) {
      out.push(...mdTable(['Arquivo', 'Público', 'Páginas', 'Situação'], materials.map((f) => [
        f.name, AUDIENCE_LABEL[f.audience] ?? f.audience, f.pages != null ? String(f.pages) : '—', MATERIAL_STATUS[f.status] ?? f.status,
      ]), [2]));
    }
    if (review) {
      for (const [t, items] of [['Pontos fortes', review.strengths], ['Lacunas', review.gaps], ['Edições sugeridas', review.suggested_edits]] as [string, string[]][]) {
        const list = strs(items);
        if (list.length) { h3(t); out.push(...mdList(list)); }
      }
    }
    if (coverage.length) {
      h3('Cobertura das objeções pelo material');
      out.push(...mdTable(['Objeção', '% do painel', 'Material', 'Nota'], coverage.map((cv) => [
        cv.objection, fmtPct(cv.share_pct), COVERAGE_LABEL[cv.covered] ?? cv.covered, cv.note,
      ]), [1]));
    }
  }

  const questions = input.questions ?? [];
  if (questions.length) {
    h2('Perguntas ao grupo');
    for (const q of questions) {
      h3(`“${mdInline(q.question)}”`);
      out.push(`${fmtDate(q.createdAt, true)} · ${q.answers.length} respostas`);
      if (q.summary) {
        out.push('', `**Sim ${fmtPct(q.summary.sim_pct)} · Não ${fmtPct(q.summary.nao_pct)} · Depende ${fmtPct(q.summary.depende_pct)}**`);
        if (q.summary.text) out.push('', mdPara(q.summary.text));
        const kp = strs(q.summary.key_points);
        if (kp.length) out.push('', ...mdList(kp));
      }
      const sample = q.answers.slice(0, 8);
      if (sample.length) {
        out.push('');
        for (const a of sample) {
          const p = c.byId.get(a.personaId);
          out.push(`- **${mdInline(p ? personaHeadline(p) : 'Persona')}** (${ANSWER_LABEL[a.answerStance] ?? a.answerStance}): ${mdInline(a.answer)}`);
        }
      }
    }
  }

  const debates = input.debates ?? [];
  if (debates.length) {
    h2('Debates');
    for (const d of debates) {
      const sideOf = new Map(d.participants.map((pt) => [pt.personaId, pt.side]));
      const nameOf = (id: string) => mdInline(c.byId.get(id)?.name ?? 'Persona');
      h3(d.topic ? `Tema: ${mdInline(d.topic)}` : 'Debate aberto sobre a ideia');
      out.push(`${fmtDate(d.createdAt, true)} · ${d.participants.length} participantes · ${d.rounds.length} rodada(s)`);
      if (d.outcome) {
        const o = d.outcome;
        if (o.summary) out.push('', mdPara(o.summary));
        if (o.decisiveArgument) out.push('', `**Argumento decisivo:** ${mdInline(o.decisiveArgument)}`);
        if (o.strongestPro) out.push('', `**Mais forte a favor:** ${mdInline(o.strongestPro)}`);
        if (o.strongestContra) out.push('', `**Mais forte contra:** ${mdInline(o.strongestContra)}`);
        out.push('', o.changes.length ? '**Mudaram de opinião:**' : '**Ninguém mudou de opinião.**');
        for (const ch of o.changes) {
          out.push(`- ${nameOf(ch.personaId)}: ${stanceOfAttitude(ch.fromAttitude)} → ${stanceOfAttitude(ch.toAttitude)} — ${mdInline(ch.reason)}`);
        }
      }
      for (const r of d.rounds) {
        out.push('', `**Rodada ${r.round}**`, '');
        for (const t of r.turns) {
          out.push(`- **${nameOf(t.personaId)}** (${SIDE_LABEL[sideOf.get(t.personaId) ?? 'pro']}): ${mdInline(t.text)}`);
        }
      }
    }
  }

  const quoteBlock = (list: SimulationPersona[]) => {
    for (const p of list) {
      const meta = personaMeta(p, c);
      out.push(`> “${mdInline(quoteOf(p))}”`, `> — **${mdInline(personaHeadline(p))}**${meta ? ` · ${mdInline(meta)}` : ''} · ${STANCE_LABEL[p.stance]}`, '');
    }
  };
  const pos = pickQuotes(input.personas, 1);
  const neg = pickQuotes(input.personas, -1);
  if (pos.length || neg.length) {
    h2('Citações');
    if (pos.length) { h3('Mais positivas'); quoteBlock(pos); }
    if (neg.length) { h3('Mais negativas'); quoteBlock(neg); }
  }

  const facts = briefFacts(input.brief, unit);
  const lists = briefLists(input.brief);
  h2('Ficha da ideia');
  if (facts.length || lists.length) {
    out.push(...facts.map(([k, v]) => `- **${k}:** ${mdInline(v)}`));
    for (const [k, v] of lists) out.push(`- **${k}:** ${v.map(mdInline).join('; ')}`);
  } else {
    out.push(mdPara(input.ideaText));
  }

  out.push('', '---', '', `_Gerado em ${fmtDate(new Date().toISOString(), true)} pelo Simulador de Ideias · Thribus Tech. ${scoreFormula(m)} · ${REC_BANDS}._`);
  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}

// ─── HTML ──────────────────────────────────────────────────────────────────

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (ch) => ESC[ch]);

function paras(text: string): string {
  return text.replace(/\r\n/g, '\n').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
    .map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
}

const TONE: Record<Tone, string> = { brand: '#1e9162', green: '#2ebe82', red: '#e25c55', amber: '#e0a03a', neutral: '#b9c3bd' };
const POS = '#2ebe82';
const NEU = '#cdd5d0';
const NEG = '#e25c55';
const INTENT_COLOR: Record<Intent, string> = {
  certeza_sim: '#1e9162', provavel_sim: '#2ebe82', talvez: '#cdd5d0', provavel_nao: '#f0a39e', certeza_nao: '#e25c55',
};
const AVATAR_COLORS = ['#1e9162', '#2f7fc1', '#b9770e', '#8259c9', '#cf5a4c', '#23918a', '#b8336a', '#5566b8', '#6a8a2c', '#0f7c99'];

function avatar(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  const words = name.trim().split(/\s+/).filter(Boolean);
  const initials = ((words[0]?.[0] ?? '?') + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase();
  return `<span class="avatar" style="background:${AVATAR_COLORS[h % AVATAR_COLORS.length]}">${esc(initials)}</span>`;
}

const bar = (pct: number, color: string) => `<div class="bar"><i style="width:${clampPct(pct)}%;background:${color}"></i></div>`;

function stack(parts: { label: string; value: number; color: string }[]): string {
  const total = parts.reduce((a, p) => a + p.value, 0) || 1;
  const segs = parts.filter((p) => p.value > 0)
    .map((p) => `<i style="width:${clampPct((p.value / total) * 100)}%;background:${p.color}"></i>`).join('');
  const legend = parts
    .map((p) => `<span><b class="sw" style="background:${p.color}"></b>${esc(p.label)} <strong>${esc(fmtPct(Math.round((p.value / total) * 1000) / 10))}</strong></span>`)
    .join('');
  return `<div class="stack">${segs}</div><div class="legend">${legend}</div>`;
}

function hbars(items: { label: string; pct: number; sub?: string }[], color: string): string {
  if (!items.length) return '<p class="muted">Nenhum registro.</p>';
  const max = Math.max(...items.map((d) => d.pct), 1);
  return items.map((d) => `<div class="row"><span class="rl">${esc(d.label)}</span>${bar((d.pct / max) * 100, color)}<span class="val">${esc(fmtPct(d.pct))}${d.sub ? `<small>${esc(d.sub)}</small>` : ''}</span></div>`).join('');
}

const bullets = (items: string[], dot = '#2ebe82') =>
  items.length ? `<ul class="clean" style="--dot:${dot}">${items.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>` : '';

const card = (body: string, cls = '') => `<div class="card${cls ? ` ${cls}` : ''}">${body}</div>`;
const label = (t: string) => `<div class="label">${esc(t)}</div>`;

function recPill(rec: Recommendation | null | undefined): string {
  return rec ? `<span class="pill rec-${rec}">${esc(RECOMMENDATION_LABEL[rec])}</span>` : '';
}

function htmlKpis(c: Ctx): string {
  const { m } = c;
  return `<div class="kpis">${buildKpis(c).map((k, i) => {
    if (i === 0) {
      const deg = m.score == null ? 0 : Math.round(Math.max(0, Math.min(100, m.score)) * 3.6);
      return `<div class="kpi kpi-score" style="--tone:${TONE[k.tone]}"><div class="l">Score de viabilidade</div>`
        + `<div class="score"><div class="ring" style="background:conic-gradient(${TONE[k.tone]} ${deg}deg,#e7ece9 0)"><b>${esc(k.value)}</b></div>`
        + `<div>${m.recommendation ? recPill(m.recommendation) : `<span class="s">${esc(k.sub)}</span>`}<div class="s">de 0 a 100</div></div></div></div>`;
    }
    return `<div class="kpi" style="--tone:${TONE[k.tone]}"><div class="l">${esc(k.label)}</div><div class="v">${esc(k.value)}</div><div class="s">${esc(k.sub)}</div></div>`;
  }).join('')}</div>`;
}

function htmlVerdict(c: Ctx): string {
  const { summary, m } = c;
  if (!summary) return card('<p class="muted">Veredito ainda não gerado para esta simulação.</p>');
  const rec = m.recommendation ?? summary.recommendation ?? null;
  const reason = summary.recommendation_reason
    ? `<div class="rec">${recPill(rec)}<span>${esc(summary.recommendation_reason)}</span></div>`
    : rec ? `<div class="rec">${recPill(rec)}</div>` : '';
  const ideal = summary.ideal_customer
    ? `<div class="ideal">${label('Cliente ideal')}<p>${esc(summary.ideal_customer)}</p></div>` : '';
  return card(`${summary.headline ? `<h3>${esc(summary.headline)}</h3>` : ''}${paras(summary.verdict ?? '')}${reason}${ideal}`, 'verdict');
}

function htmlScore(c: Ctx): string {
  const rows = scoreRows(c.m);
  if (!rows.length) return '';
  return card(rows.map((r) => `<div class="row"><span class="rl">${esc(r.label)}<small>peso ${esc(r.weight)}</small></span>${bar(r.value ?? 0, TONE.brand)}<span class="val">${esc(fmtPct(r.value))}</span></div>`).join('')
    + `<p class="formula">${esc(scoreFormula(c.m))} · ${esc(REC_BANDS)}</p>`);
}

function htmlSentiment(c: Ctx): string {
  const { m } = c;
  const s = m.sentiment;
  let html = card(label('Sentimento do painel') + stack([
    { label: 'Positivo', value: s.positive, color: POS },
    { label: 'Neutro', value: s.neutral, color: NEU },
    { label: 'Negativo', value: s.negative, color: NEG },
  ]) + (m.skepticConversionPct != null
    ? `<p class="note"><strong>${esc(fmtPct(m.skepticConversionPct))}</strong> dos céticos e resistentes terminaram positivos.</p>` : ''));

  const blocks: string[] = [];
  if (m.intent) {
    const parts = m.intent.map((d) => ({ label: d.label, value: d.count, color: INTENT_COLOR[d.key as Intent] ?? NEU }));
    blocks.push(card(label('Intenção de compra') + stack(parts)
      + `<p class="note">Comprariam (com certeza + provavelmente): <strong>${esc(fmtPct(m.t2bPct))}</strong></p>`));
  }
  if (m.npsHist && m.npsDist) {
    const max = Math.max(...m.npsHist, 1);
    const cols = m.npsHist.map((count, score) => {
      const color = score >= 9 ? POS : score >= 7 ? NEU : NEG;
      return `<div class="col"><em>${count || ''}</em><i style="height:${clampPct((count / max) * 100)}%;background:${color}"></i><span>${score}</span></div>`;
    }).join('');
    const { promoters, passives, detractors } = m.npsDist;
    blocks.push(card(`${label('NPS')}<div class="nps"><div class="big">${esc(fmtSigned(m.nps))}</div><div class="hist">${cols}</div></div>`
      + `<div class="legend"><span><b class="sw" style="background:${POS}"></b>Promotores ${promoters}</span><span><b class="sw" style="background:${NEU}"></b>Neutros ${passives}</span><span><b class="sw" style="background:${NEG}"></b>Detratores ${detractors}</span></div>`));
  }
  if (blocks.length) html += `<div class="grid2 mt">${blocks.join('')}</div>`;
  return html;
}

function htmlObjections(c: Ctx): string {
  const { m, summary } = c;
  const sev = m.severity
    ? `<div class="sev">${m.severity.map((d) => `<span class="tag sev-${esc(d.key)}">${esc(d.label)} ${esc(fmtPct(d.pct))}</span>`).join('')}</div>` : '';
  const left = card(label('Objeções por categoria') + hbars(m.objections.map((d) => ({ label: d.label, pct: d.pct })), NEG) + sev
    + (strs(summary?.top_objections).length ? `<div class="mt">${label('Principais objeções')}${bullets(strs(summary?.top_objections), NEG)}</div>` : ''));
  const right = card(label('Elogios por categoria') + hbars(m.praises.map((d) => ({ label: d.label, pct: d.pct })), POS)
    + (strs(summary?.top_praises).length ? `<div class="mt">${label('Principais elogios')}${bullets(strs(summary?.top_praises), POS)}</div>` : ''));
  return `<div class="grid2">${left}${right}</div>`;
}

function htmlCutTable(rows: SegmentCut[], legacy: boolean, firstCol: string, full: boolean): string {
  const wide = full && !legacy;
  const head = `<tr><th>${esc(firstCol)}</th><th class="num">n</th><th>Positivo</th><th class="num">Negativo</th>`
    + (legacy ? '' : '<th class="num">T2B</th>')
    + (wide ? '<th class="num">NPS</th><th class="num">WTP mediana</th>' : '') + '</tr>';
  const body = rows.map((r) => `<tr><td>${esc(r.label)}</td><td class="num">${r.n}</td>`
    + `<td class="poscell"><div class="mini"><i style="width:${clampPct(r.positivePct)}%"></i></div><span>${esc(fmtPct(r.positivePct))}</span></td>`
    + `<td class="num">${esc(fmtPct(r.negativePct))}</td>`
    + (legacy ? '' : `<td class="num">${esc(fmtPct(r.t2bPct))}</td>`)
    + (wide ? `<td class="num">${esc(fmtSigned(r.nps))}</td><td class="num">${esc(fmtBrl(r.wtpMedian))}</td>` : '')
    + '</tr>').join('');
  return `<table${full ? '' : ' class="compact"'}>${head}${body}</table>`;
}

function htmlSegments(c: Ctx): string {
  const { m } = c;
  if (!m.bySegment.length) return '';
  const best = m.bestSegment;
  const worst = m.worstSegment;
  const metric = (s: SegmentCut) => (m.legacy ? `positivo ${fmtPct(s.positivePct)}` : `T2B ${fmtPct(s.t2bPct)}`);
  const hl = best && worst && best.key !== worst.key
    ? `<div class="hl"><span class="tag good">Melhor: ${esc(best.label)} · ${esc(metric(best))}</span><span class="tag bad">Pior: ${esc(worst.label)} · ${esc(metric(worst))}</span></div>` : '';
  const extras = extraCuts(m);
  const extraHtml = extras.length
    ? `<div class="grid2 mt">${extras.map((x) => card(htmlCutTable(x.rows, m.legacy, x.title, false))).join('')}</div>` : '';
  return card(htmlCutTable(m.bySegment, m.legacy, 'Segmento', true) + hl) + extraHtml;
}

function htmlPrice(c: Ctx): string {
  const { m, summary, unit } = c;
  const stats = priceStats(c);
  if (!stats.length && !summary?.pricing_insight) return '';
  let html = stats.length ? `<div class="stats">${stats.map(([k, v]) => `<div class="stat"><div class="l">${esc(k)}</div><div class="v">${esc(v)}</div></div>`).join('')}</div>` : '';
  if (m.priceCurve && m.priceCurve.length) {
    const rows = m.priceCurve.map((p) => `<div class="curve-row"><span class="price">${esc(fmtBrl(p.price))}${esc(unitSuffix(unit))}</span>`
      + `<div class="dual">${bar(p.wouldPayPct, POS)}<span>${esc(fmtPct(p.wouldPayPct))}</span></div>`
      + `<div class="dual">${bar(p.tooExpensivePct, NEG)}<span>${esc(fmtPct(p.tooExpensivePct))}</span></div></div>`).join('');
    html += card(`${label('Curva de preço')}<div class="curve-row head"><span>Preço</span><span>Pagariam</span><span>Acham caro demais</span></div>${rows}`, 'mt');
  }
  if (summary?.pricing_insight) html += card(label('Leitura de preço') + paras(summary.pricing_insight), 'mt');
  return html;
}

function htmlActions(c: Ctx): string {
  const { summary } = c;
  const risks = strs(summary?.risks);
  const angles = strs(summary?.new_angles);
  const steps = (summary?.next_steps ?? []).filter((s) => s && s.experiment);
  const parts: string[] = [];
  if (steps.length) {
    parts.push(card(label('Próximos passos') + `<table><tr><th>Experimento</th><th>Métrica</th><th>Por quê</th></tr>${steps.map((s, i) => `<tr><td><span class="step">${i + 1}</span>${esc(s.experiment)}</td><td>${esc(s.metric)}</td><td class="muted">${esc(s.why)}</td></tr>`).join('')}</table>`));
  }
  const side: string[] = [];
  if (risks.length) side.push(card(label('Riscos') + bullets(risks, NEG)));
  if (angles.length) side.push(card(label('Ângulos novos') + bullets(angles, '#3b82c4')));
  if (side.length) parts.push(`<div class="grid2${steps.length ? ' mt' : ''}">${side.join('')}</div>`);
  return parts.join('');
}

function htmlMaterial(c: Ctx): string {
  const materials = c.input.materials ?? [];
  const review = c.input.materialReview;
  const coverage = c.summary?.material_coverage ?? [];
  if (!materials.length && !review && !coverage.length) return '';
  const parts: string[] = [];
  if (materials.length) {
    parts.push(card(label('Arquivos') + `<table><tr><th>Arquivo</th><th>Público</th><th class="num">Páginas</th><th>Situação</th></tr>${materials.map((f) => `<tr><td>${esc(f.name)}</td><td><span class="tag ${f.audience === 'cliente' ? 'good' : 'muted'}">${esc(AUDIENCE_LABEL[f.audience] ?? f.audience)}</span></td><td class="num">${f.pages ?? '—'}</td><td class="muted">${esc(MATERIAL_STATUS[f.status] ?? f.status)}</td></tr>`).join('')}</table>`));
  }
  if (review) {
    const cols = ([['Pontos fortes', review.strengths, POS], ['Lacunas', review.gaps, NEG], ['Edições sugeridas', review.suggested_edits, '#3b82c4']] as [string, string[], string][])
      .filter(([, items]) => strs(items).length)
      .map(([t, items, color]) => card(label(t) + bullets(strs(items), color)));
    if (cols.length) parts.push(`<div class="grid3${parts.length ? ' mt' : ''}">${cols.join('')}</div>`);
  }
  if (coverage.length) {
    parts.push(card(label('Cobertura das objeções pelo material') + `<table><tr><th>Objeção</th><th class="num">% do painel</th><th>Material</th><th>Nota</th></tr>${coverage.map((cv) => `<tr><td>${esc(cv.objection)}</td><td class="num">${esc(fmtPct(cv.share_pct))}</td><td><span class="tag cov-${esc(cv.covered)}">${esc(COVERAGE_LABEL[cv.covered] ?? cv.covered)}</span></td><td class="muted">${esc(cv.note)}</td></tr>`).join('')}</table>`, parts.length ? 'mt' : ''));
  }
  return parts.join('');
}

function htmlQuestions(c: Ctx): string {
  const questions = c.input.questions ?? [];
  return questions.map((q, i) => {
    const s = q.summary;
    const answers = q.answers.slice(0, 6).map((a) => {
      const p = c.byId.get(a.personaId);
      const name = p ? personaHeadline(p) : 'Persona';
      return `<div class="answer">${avatar(p?.name ?? '?')}<div><div class="who"><strong>${esc(name)}</strong><span class="tag ans-${esc(a.answerStance)}">${esc(ANSWER_LABEL[a.answerStance] ?? a.answerStance)}</span></div><p>${esc(a.answer)}</p></div></div>`;
    }).join('');
    return card(`<div class="q">“${esc(q.question)}”</div><div class="meta">${esc(fmtDate(q.createdAt, true))} · ${q.answers.length} respostas</div>`
      + (s ? `<div class="mt">${stack([
        { label: 'Sim', value: s.sim_pct, color: POS },
        { label: 'Depende', value: s.depende_pct, color: '#e0b25a' },
        { label: 'Não', value: s.nao_pct, color: NEG },
      ])}</div>${s.text ? `<div class="mt">${paras(s.text)}</div>` : ''}${bullets(strs(s.key_points))}` : '')
      + (answers ? `<div class="mt">${label('Algumas respostas')}${answers}</div>` : ''), i > 0 ? 'mt' : '');
  }).join('');
}

function htmlDebates(c: Ctx): string {
  const debates = c.input.debates ?? [];
  return debates.map((d, i) => {
    const sideOf = new Map(d.participants.map((pt) => [pt.personaId, pt.side]));
    const nameOf = (id: string) => c.byId.get(id)?.name ?? 'Persona';
    const pro = d.participants.filter((pt) => pt.side === 'pro').length;
    const o = d.outcome;
    const outcome = o ? `${o.summary ? paras(o.summary) : ''}`
      + (o.decisiveArgument ? `<div class="decisive">${label('Argumento decisivo')}<p>${esc(o.decisiveArgument)}</p></div>` : '')
      + `<div class="grid2 mt">${card(label('Mais forte a favor') + `<p>${esc(o.strongestPro || '—')}</p>`, 'soft pro')}${card(label('Mais forte contra') + `<p>${esc(o.strongestContra || '—')}</p>`, 'soft contra')}</div>`
      + `<div class="mt">${label('Quem mudou de opinião')}${o.changes.length
        ? o.changes.map((ch) => `<div class="change">${avatar(nameOf(ch.personaId))}<div><strong>${esc(nameOf(ch.personaId))}</strong> <span class="tag muted">${esc(stanceOfAttitude(ch.fromAttitude))} → ${esc(stanceOfAttitude(ch.toAttitude))}</span><p>${esc(ch.reason)}</p></div></div>`).join('')
        : '<p class="muted">Ninguém mudou de opinião.</p>'}</div>` : '';
    const rounds = d.rounds.map((r) => `<div class="round">Rodada ${r.round}</div>${r.turns.map((t) => {
      const side = sideOf.get(t.personaId) ?? 'pro';
      return `<div class="turn ${side}">${avatar(nameOf(t.personaId))}<div class="bubble"><div class="who"><strong>${esc(nameOf(t.personaId))}</strong><span class="tag ${side === 'pro' ? 'good' : 'bad'}">${esc(SIDE_LABEL[side])}</span></div>${esc(t.text)}</div></div>`;
    }).join('')}`).join('');
    return card(`<div class="q">${esc(d.topic ? `Tema: ${d.topic}` : 'Debate aberto sobre a ideia')}</div>`
      + `<div class="meta">${esc(fmtDate(d.createdAt, true))} · ${pro} a favor × ${d.participants.length - pro} contra · ${d.rounds.length} rodada(s)</div>`
      + (outcome ? `<div class="mt">${outcome}</div>` : '')
      + (rounds ? `<div class="mt transcript">${rounds}</div>` : ''), i > 0 ? 'mt' : '');
  }).join('');
}

function htmlQuotes(c: Ctx): string {
  const col = (title: string, list: SimulationPersona[], color: string) => card(label(title) + (list.length
    ? list.map((p) => {
      const meta = personaMeta(p, c);
      return `<div class="quote">${avatar(p.name)}<div><blockquote style="border-color:${color}">“${esc(quoteOf(p))}”</blockquote><div class="who"><strong>${esc(personaHeadline(p))}</strong></div>${meta ? `<div class="sub">${esc(meta)}</div>` : ''}</div></div>`;
    }).join('')
    : '<p class="muted">Nenhuma persona neste grupo.</p>'));
  const pos = pickQuotes(c.input.personas, 1);
  const neg = pickQuotes(c.input.personas, -1);
  if (!pos.length && !neg.length) return '';
  return `<div class="grid2">${col('Mais positivas', pos, POS)}${col('Mais negativas', neg, NEG)}</div>`;
}

function htmlBrief(c: Ctx): string {
  const facts = briefFacts(c.input.brief, c.unit);
  const lists = briefLists(c.input.brief);
  if (!facts.length && !lists.length) return c.input.ideaText.trim() ? card(paras(c.input.ideaText)) : '';
  return card(`<dl class="facts">${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`
    + (lists.length ? `<div class="grid3 mt">${lists.map(([k, v]) => `<div>${label(k)}${bullets(v)}</div>`).join('')}</div>` : ''));
}

const CSS = `
:root{--brand:#1e9162;--brand-2:#2ebe82;--brand-ink:#11674a;--mint:#e7f6ee;--ink:#15201a;--ink-2:#34423b;--ink-3:#66736c;--ink-4:#8e9993;--line:#e1e7e3;--line-2:#edf1ee;--soft:#f5f8f6}
*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
html{background:#ecf1ee}
body{margin:0;padding:32px 16px;font-family:Manrope,Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;color:var(--ink);font-size:13.5px;line-height:1.55;-webkit-font-smoothing:antialiased}
.page{max-width:1000px;margin:0 auto;background:#fff;border-radius:20px;box-shadow:0 1px 2px rgba(16,32,24,.06),0 18px 50px rgba(16,48,32,.10);overflow:hidden}
.hero{padding:40px 48px 30px;background:radial-gradient(900px 260px at 0% 0%,#d9f2e5 0%,rgba(217,242,229,0) 70%),linear-gradient(180deg,#f2fbf6 0%,#fff 100%);border-bottom:1px solid var(--line)}
.eyebrow{display:flex;align-items:center;gap:9px;font-size:11px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:var(--brand)}
.eyebrow .dot{width:8px;height:8px;border-radius:50%;background:var(--brand-2);box-shadow:0 0 0 4px rgba(46,190,130,.18)}
h1{margin:14px 0 6px;font-size:30px;line-height:1.15;font-weight:800;letter-spacing:-.02em}
.lede{margin:0;font-size:15px;color:var(--ink-2);max-width:780px}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:18px}
.chip{display:inline-flex;align-items:center;padding:4px 11px;border-radius:999px;background:#fff;border:1px solid var(--line);font-size:11.5px;font-weight:700;color:var(--ink-2);font-variant-numeric:tabular-nums}
.chip.brand{background:var(--brand);border-color:var(--brand);color:#fff}
.content{padding:26px 48px 40px}
.notice{padding:10px 14px;border-radius:12px;background:#fbf6e9;border:1px solid #efe0b8;color:#6b5214;font-size:12px}
.kpis{display:grid;grid-template-columns:repeat(6,1fr);gap:10px;margin-top:18px}
.kpi{position:relative;overflow:hidden;border:1px solid var(--line);border-radius:14px;padding:12px 14px 12px 16px;background:#fff;break-inside:avoid}
.kpi::before{content:"";position:absolute;left:0;top:0;bottom:0;width:3px;background:var(--tone)}
.kpi .l{font-size:9.5px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:var(--ink-4)}
.kpi .v{margin-top:4px;font-size:23px;font-weight:800;letter-spacing:-.02em;font-variant-numeric:tabular-nums;white-space:nowrap}
.kpi .s{margin-top:2px;font-size:11px;color:var(--ink-3)}
.kpi-score .score{display:flex;align-items:center;gap:10px;margin-top:6px}
.ring{flex:none;width:50px;height:50px;border-radius:50%;display:grid;place-items:center}
.ring b{width:38px;height:38px;border-radius:50%;background:#fff;display:grid;place-items:center;font-size:15px;font-weight:800;font-variant-numeric:tabular-nums}
.sec{margin-top:32px}
.sec h2{display:flex;align-items:center;gap:10px;margin:0 0 12px;font-size:16px;font-weight:800;letter-spacing:-.01em;break-after:avoid}
.sec h2 .n{font-size:10.5px;font-weight:800;color:var(--brand);background:var(--mint);border-radius:6px;padding:2px 7px;letter-spacing:.06em}
.card{border:1px solid var(--line);border-radius:14px;padding:16px 18px;background:#fff;break-inside:avoid}
.card.soft{background:var(--soft);border-color:transparent}
.card.soft.pro{background:#eef8f2}.card.soft.contra{background:#fcf0ef}
.card p{margin:0 0 8px;color:var(--ink-2)}.card p:last-child{margin-bottom:0}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.grid3{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
.mt{margin-top:12px}
.label{margin-bottom:9px;font-size:10px;font-weight:800;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-4)}
.muted{color:var(--ink-3)}
.note{margin-top:10px!important;font-size:12.5px}
.verdict h3{margin:0 0 8px;font-size:20px;line-height:1.3;letter-spacing:-.01em}
.verdict p{font-size:14px}
.rec{display:flex;align-items:flex-start;gap:10px;margin-top:12px;padding-top:12px;border-top:1px solid var(--line-2);color:var(--ink-2)}
.ideal{margin-top:12px;padding:12px 14px;border-radius:12px;background:var(--soft)}
.pill{flex:none;display:inline-flex;align-items:center;padding:3px 11px;border-radius:999px;font-size:11.5px;font-weight:800}
.rec-seguir{background:#e0f4ea;color:#11674a}.rec-ajustar{background:#fcf0d8;color:#875800}.rec-pivotar{background:#fde7d6;color:#9a4510}.rec-abandonar{background:#fbe3e3;color:#a32f2f}
.row{display:grid;grid-template-columns:minmax(120px,34%) 1fr 64px;gap:12px;align-items:center;padding:5px 0;font-size:12.5px}
.row .rl{color:var(--ink-2)}.row .rl small{display:block;font-size:10.5px;color:var(--ink-4)}
.row .val{text-align:right;font-weight:800;font-variant-numeric:tabular-nums}.row .val small{display:block;font-weight:500;color:var(--ink-4)}
.bar{height:8px;border-radius:99px;background:var(--line-2);overflow:hidden}
.bar i{display:block;height:100%;border-radius:99px}
.stack{display:flex;height:14px;border-radius:99px;overflow:hidden;background:var(--line-2)}
.stack i{display:block;height:100%}
.legend{display:flex;flex-wrap:wrap;gap:6px 16px;margin-top:9px;font-size:12px;color:var(--ink-2)}
.legend .sw{display:inline-block;width:9px;height:9px;border-radius:3px;margin-right:6px;vertical-align:-1px}
.formula{margin-top:12px!important;padding-top:10px;border-top:1px solid var(--line-2);font-size:11.5px;color:var(--ink-3)!important;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.nps{display:flex;align-items:flex-end;gap:16px}
.nps .big{font-size:30px;font-weight:800;letter-spacing:-.02em;font-variant-numeric:tabular-nums;line-height:1}
.hist{flex:1;display:flex;align-items:flex-end;gap:4px;height:92px}
.hist .col{flex:1;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;gap:3px}
.hist .col i{display:block;width:100%;min-height:2px;border-radius:4px 4px 2px 2px}
.hist .col span{font-size:10px;color:var(--ink-4)}.hist .col em{font-style:normal;font-size:9.5px;color:var(--ink-3);font-variant-numeric:tabular-nums}
table{width:100%;border-collapse:collapse;font-size:12.5px}
th{padding:8px 10px;border-bottom:1px solid var(--line);text-align:left;font-size:9.5px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:var(--ink-4)}
td{padding:9px 10px;border-bottom:1px solid var(--line-2);vertical-align:top}
tr:last-child td{border-bottom:0}
tr{break-inside:avoid}
.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.poscell{min-width:130px}.poscell span{font-variant-numeric:tabular-nums;font-weight:700}
.mini{display:inline-block;width:70px;height:6px;margin-right:8px;border-radius:99px;background:var(--line-2);overflow:hidden;vertical-align:middle}
.mini i{display:block;height:100%;background:var(--brand-2);border-radius:99px}
table.compact th,table.compact td{padding:7px 6px}
table.compact .poscell{min-width:0;white-space:nowrap}
table.compact .mini{width:40px;margin-right:6px}
.hl{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}
.tag{display:inline-block;padding:2px 8px;border-radius:6px;font-size:10.5px;font-weight:800;white-space:nowrap}
.tag.good,.cov-sim,.ans-sim{background:#e0f4ea;color:#11674a}
.tag.bad,.cov-nao,.ans-nao{background:#fbe3e3;color:#a32f2f}
.cov-parcial,.ans-depende{background:#fcf0d8;color:#875800}
.tag.muted{background:var(--soft);color:var(--ink-3)}
.sev{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
.sev-bloqueante{background:#fbe3e3;color:#a32f2f}.sev-contornavel{background:#fcf0d8;color:#875800}.sev-nenhuma{background:#e0f4ea;color:#11674a}
ul.clean{margin:0;padding:0;list-style:none}
ul.clean li{position:relative;padding:6px 0 6px 16px;border-bottom:1px dashed var(--line);color:var(--ink-2)}
ul.clean li:last-child{border-bottom:0}
ul.clean li::before{content:"";position:absolute;left:2px;top:14px;width:6px;height:6px;border-radius:50%;background:var(--dot)}
.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
.stat{padding:11px 13px;border-radius:12px;background:var(--soft);break-inside:avoid}
.stat .l{font-size:9.5px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:var(--ink-4)}
.stat .v{margin-top:3px;font-size:17px;font-weight:800;font-variant-numeric:tabular-nums}
.curve-row{display:grid;grid-template-columns:110px 1fr 1fr;gap:14px;align-items:center;padding:4px 0;font-size:12px}
.curve-row.head{font-size:9.5px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:var(--ink-4)}
.curve-row .price{font-weight:700;font-variant-numeric:tabular-nums}
.dual{display:grid;grid-template-columns:1fr 44px;gap:8px;align-items:center}.dual span{text-align:right;font-variant-numeric:tabular-nums;color:var(--ink-2)}
.step{display:inline-grid;place-items:center;width:18px;height:18px;margin-right:8px;border-radius:50%;background:var(--mint);color:var(--brand-ink);font-size:10.5px;font-weight:800}
.avatar{flex:none;width:32px;height:32px;border-radius:50%;display:grid;place-items:center;color:#fff;font-size:11.5px;font-weight:800;letter-spacing:.02em}
.quote,.answer,.change{display:flex;gap:11px;padding:11px 0;border-bottom:1px solid var(--line-2);break-inside:avoid}
.quote:last-child,.answer:last-child,.change:last-child{border-bottom:0}
blockquote{margin:0 0 5px;padding-left:10px;border-left:3px solid;font-size:13.5px;color:var(--ink)}
.who{display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:11.5px;color:var(--ink-3)}
.who strong{color:var(--ink)}
.sub{margin-top:1px;font-size:11px;color:var(--ink-4)}
.answer p,.change p{margin:3px 0 0;font-size:12.5px}
.q{font-size:15px;font-weight:800;letter-spacing:-.01em}
.meta{margin-top:2px;font-size:11.5px;color:var(--ink-4)}
.decisive{margin-top:12px;padding:12px 14px;border-radius:12px;background:var(--mint)}
.decisive p{color:var(--ink)!important;font-weight:600}
.transcript{padding-top:4px;border-top:1px solid var(--line-2)}
.round{margin:14px 0 6px;font-size:10px;font-weight:800;letter-spacing:.09em;text-transform:uppercase;color:var(--brand)}
.turn{display:flex;gap:10px;margin:7px 0;break-inside:avoid}
.turn.contra{flex-direction:row-reverse}
.turn .bubble{max-width:80%;padding:9px 12px;border-radius:12px;font-size:12.5px;color:var(--ink-2)}
.turn.pro .bubble{background:#eef8f2;border-top-left-radius:4px}
.turn.contra .bubble{background:#fcf0ef;border-top-right-radius:4px}
.turn .who{margin-bottom:3px}
dl.facts{display:grid;grid-template-columns:150px 1fr;gap:8px 16px;margin:0}
dl.facts dt{font-size:10px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:var(--ink-4);padding-top:2px}
dl.facts dd{margin:0;color:var(--ink-2)}
footer{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px 16px;margin-top:36px;padding-top:14px;border-top:1px solid var(--line);font-size:11px;color:var(--ink-4)}
@media (max-width:820px){body{padding:0}.page{border-radius:0}.hero,.content{padding-left:20px;padding-right:20px}.kpis{grid-template-columns:repeat(3,1fr)}.grid2,.grid3{grid-template-columns:1fr}.stats{grid-template-columns:1fr 1fr}}
@media print{html,body{background:#fff;padding:0}.page{max-width:none;border-radius:0;box-shadow:none}.kpis{grid-template-columns:repeat(3,1fr)}.grid2{grid-template-columns:1fr 1fr}.grid3{grid-template-columns:repeat(3,1fr)}.hero{padding:24px 28px 20px}.content{padding:18px 28px 24px}}
@page{size:A4;margin:12mm}
`;

export function buildReportHtml(input: SimulationExportInput): string {
  const c = context(input);
  const { m } = c;
  const oneLiner = input.brief?.one_liner || input.ideaText;
  const sections: string[] = [];
  let num = 0;
  const sec = (title: string, body: string) => {
    if (body) sections.push(`<section class="sec"><h2><span class="n">${String(++num).padStart(2, '0')}</span>${esc(title)}</h2>${body}</section>`);
  };
  sec('Veredito', htmlVerdict(c));
  sec('Componentes do score', htmlScore(c));
  sec('Sentimento e intenção', htmlSentiment(c));
  sec('Objeções e elogios', htmlObjections(c));
  sec('Cortes do painel', htmlSegments(c));
  sec('Preço e disposição a pagar', htmlPrice(c));
  sec('Próximos passos, riscos e ângulos', htmlActions(c));
  sec('Material', htmlMaterial(c));
  sec('Perguntas ao grupo', htmlQuestions(c));
  sec('Debates', htmlDebates(c));
  sec('O que as personas disseram', htmlQuotes(c));
  sec('Ficha da ideia', htmlBrief(c));

  const chips = [
    `<span class="chip brand">v${input.version}</span>`,
    `<span class="chip">${m.n} personas</span>`,
    `<span class="chip">${esc(fmtDate(input.createdAt))}</span>`,
    `<span class="chip">custo ${esc(fmtUsd(input.costUsd))}</span>`,
    m.legacy ? '<span class="chip">simulação legada</span>' : '',
  ].join('');

  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">
<title>${esc(input.title)} · Simulador de Ideias</title>
<style>${CSS}</style>
</head>
<body>
<main class="page">
<header class="hero">
<div class="eyebrow"><span class="dot"></span>Simulador de Ideias · Relatório</div>
<h1>${esc(input.title)}</h1>
${oneLiner ? `<p class="lede">${esc(oneLiner)}</p>` : ''}
<div class="chips">${chips}</div>
</header>
<div class="content">
<div class="notice"><strong>Aviso:</strong> ${esc(DISCLAIMER)}</div>
${htmlKpis(c)}
<p class="muted" style="margin:8px 2px 0;font-size:11.5px">Ruído amostral: ±${esc(nf(m.noisePp))} pp (95%). Diferenças menores que isso não são conclusivas.</p>
${sections.join('\n')}
<footer><span>Gerado em ${esc(fmtDate(new Date().toISOString(), true))} · Simulador de Ideias · Thribus Tech</span><span>${esc(scoreFormula(m))}</span></footer>
</div>
</main>
</body>
</html>
`;
}

// ─── CSV ───────────────────────────────────────────────────────────────────

const CSV_HEADER = [
  'Slot', 'Nome', 'Idade', 'UF', 'Cidade', 'Região', 'Tipo', 'Segmento', 'Classe/porte', 'Ocupação', 'Predisposição',
  'Postura', 'Atitude (-2 a 2)', 'Sentimento', 'Intenção de compra', 'NPS (0-10)', 'Pagaria (R$)', 'Caro demais a partir de (R$)',
  'Categoria da objeção', 'Severidade da objeção', 'Categoria do elogio', 'Reação', 'Reação completa', 'Bio', 'Dor principal',
  'Objeção', 'Elogio', 'O que faria mudar de ideia', 'Arquétipo', 'Nível tech (1-5)',
];

// Texto vindo da LLM: neutraliza fórmula (=, +, -, @) ao abrir no Excel/Sheets.
function csvText(v: string | null | undefined): string {
  if (v == null || v === '') return '';
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[;"\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

const csvNum = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '' : String(n).replace('.', ','));

export function buildPersonasCsv(personas: SimulationPersona[], segments: PanelSegment[] = []): string {
  const labels = new Map(segments.map((s) => [s.key, s.label]));
  const sorted = personas
    .map((p, i) => ({ p, i }))
    .sort((a, b) => (a.p.slotNo ?? Number.MAX_SAFE_INTEGER) - (b.p.slotNo ?? Number.MAX_SAFE_INTEGER) || a.i - b.i)
    .map((x) => x.p);
  const lines = [CSV_HEADER.map(csvText).join(';')];
  for (const p of sorted) {
    const attitude = attitudeOf(p);
    const region = p.uf ? UF_REGION[p.uf] : undefined;
    const pr = p.profile;
    lines.push([
      csvNum(p.slotNo),
      csvText(p.name),
      csvNum(p.age),
      csvText(p.uf),
      csvText(p.city),
      csvText(region ? REGION_LABEL[region] : null),
      csvText(p.kind ? p.kind.toUpperCase() : null),
      csvText(p.segment ? labels.get(p.segment) ?? p.segment : null),
      csvText(p.band),
      csvText(p.occupation),
      csvText(p.predisposition ? PREDISPOSITION_LABEL[p.predisposition] : null),
      csvText(STANCE_LABEL[p.stance] ?? p.stance),
      csvNum(attitude),
      csvText(sentimentLabel(attitude)),
      csvText(p.intent ? INTENT_LABEL[p.intent] : null),
      csvNum(p.nps),
      csvNum(p.wtpBrl),
      csvNum(p.tooExpensiveBrl),
      csvText(p.objectionCategory ? OBJECTION_LABEL[p.objectionCategory] : null),
      csvText(p.objectionSeverity ? SEVERITY_LABEL[p.objectionSeverity] : null),
      csvText(p.praiseCategory ? PRAISE_LABEL[p.praiseCategory] : null),
      csvText(p.reactionText),
      csvText(pr?.reaction_long),
      csvText(p.bio ?? pr?.bio),
      csvText(pr?.main_pain),
      csvText(pr?.objection),
      csvText(pr?.praise),
      csvText(pr?.change_mind),
      csvText(pr?.archetype),
      csvNum(pr?.tech_level),
    ].join(';'));
  }
  return `﻿${lines.join('\r\n')}\r\n`;
}

// ─── Arquivo ───────────────────────────────────────────────────────────────

export function exportFileName(title: string, ext: string): string {
  const slug = title
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '') || 'simulacao';
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${slug}-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.${ext.replace(/^\.+/, '')}`;
}

export function downloadFile(filename: string, content: string, mime: string): void {
  const type = mime.startsWith('text/') && !/charset=/i.test(mime) ? `${mime};charset=utf-8` : mime;
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
