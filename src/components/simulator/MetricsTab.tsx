import { useMemo, useState, type ReactNode } from 'react';
import { clsx } from 'clsx';
import {
  Activity, AlertTriangle, Calculator, Info, Layers, Repeat, ShieldAlert, ShoppingCart,
  ThumbsDown, ThumbsUp, UserCheck, Users, Wallet,
} from 'lucide-react';
import type { SimulationResult } from '@/services/ideaSimulator';
import type { Recommendation, SegmentCut, SimulationMetrics } from '@/lib/ideaSimModel';
import { computeMetrics, fmtBRL, fmtPct, fmtSigned } from '@/lib/ideaSimMetrics';
import {
  HBars, Histogram, MeterBar, PriceCurve, RecommendationBadge, SectionCard, SegmentTable, StackedBar,
  fmtMoney, fmtNoise, priceUnitSuffix, toneClasses, type ChartTone,
} from '@/components/simulator/charts';

const STANCE_TONE: Record<string, ChartTone> = { loves: 'green', curious: 'brand', neutral: 'muted', skeptical: 'amber', hates: 'red' };
const INTENT_TONE: Record<string, ChartTone> = { certeza_sim: 'green', provavel_sim: 'brand', talvez: 'neutral', provavel_nao: 'amber', certeza_nao: 'red' };
const SEVERITY_TONE: Record<string, ChartTone> = { nenhuma: 'green', contornavel: 'amber', bloqueante: 'red' };

const BANDS: { rec: Recommendation; range: string }[] = [
  { rec: 'seguir', range: '≥ 60' },
  { rec: 'ajustar', range: '45–59' },
  { rec: 'pivotar', range: '30–44' },
  { rec: 'abandonar', range: '< 30' },
];

type CutKey = 'segment' | 'age' | 'band' | 'region' | 'kind';

export function MetricsTab({ sim, metrics }: { sim: SimulationResult; metrics: SimulationMetrics }) {
  const m = metrics;
  const unit = priceUnitSuffix(sim.brief);
  const hasPrice = !m.legacy && (m.wtp != null || m.priceBrl != null || (m.priceCurve?.length ?? 0) > 1);
  const hasCategories = m.objections.length > 0 || m.praises.length > 0;
  const { blockers, skeptics } = useMemo(() => {
    const segs = sim.panel?.config.segments;
    const blocking = sim.personas.filter((p) => p.objectionSeverity === 'bloqueante');
    const doubters = sim.personas.filter((p) => p.predisposition === 'cetico' || p.predisposition === 'resistente');
    return {
      blockers: blocking.length ? computeMetrics(blocking, sim.brief, segs) : null,
      skeptics: doubters.length ? computeMetrics(doubters, sim.brief, segs) : null,
    };
  }, [sim.personas, sim.brief, sim.panel]);

  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2.5 rounded-xl border border-default bg-surface-1/60 px-4 py-2.5 text-[12px] leading-relaxed text-creme-mute">
        <Activity size={14} className="mt-[3px] shrink-0 text-brand-bright" />
        <span>
          <b className="font-semibold text-creme">{m.n} personas</b> · margem de ruído{' '}
          <b className="font-mono font-semibold text-creme">{fmtNoise(m.noisePp)}</b> (95%). Diferenças menores que isso entre segmentos ou versões podem ser acaso.
        </span>
      </div>

      {m.legacy && (
        <div className="flex items-start gap-2.5 rounded-xl border border-semantic-amber/30 bg-semantic-amber/10 px-4 py-2.5 text-[12px] leading-relaxed text-semantic-amber">
          <AlertTriangle size={14} className="mt-[3px] shrink-0" />
          Simulação da versão anterior: só a postura de cada persona foi registrada. Intenção de compra, NPS, preço e score não estão disponíveis.
        </div>
      )}

      <div className="grid gap-3 md:grid-cols-2">
        <SectionCard
          className={m.intent ? undefined : 'md:col-span-2'}
          title="Sentimento e postura"
          icon={<Users />}
          hint="Atitude de −2 (odiou) a +2 (amou). Positivo = amou ou curioso; negativo = cético ou odiou."
        >
          <StackedBar
            height={24}
            legend
            parts={[
              { label: 'Positivo', value: m.sentiment.positive, tone: 'green' },
              { label: 'Neutro', value: m.sentiment.neutral, tone: 'muted' },
              { label: 'Negativo', value: m.sentiment.negative, tone: 'red' },
            ]}
            format={(p, pct) => (
              <>
                {fmtPct(pct)} <span className="font-normal text-creme-faint">({p.value})</span>
              </>
            )}
          />
          <div className="mt-4 border-t border-default pt-4">
            <SubTitle>Postura</SubTitle>
            <HBars items={m.stance} toneOf={(d) => STANCE_TONE[d.key] ?? 'neutral'} />
          </div>
        </SectionCard>

        {m.intent && (
          <SectionCard
            title="Intenção de compra"
            icon={<ShoppingCart />}
            hint="Escala de 5 pontos. “Comprariam” (top-2-box) soma “com certeza” e “provavelmente”. Intenção declarada superestima a compra real: compare entre versões, não leia como conversão."
            right={
              <span className="text-[11.5px] text-creme-mute">
                Comprariam <b className="ml-1 font-mono text-[15px] tabular-nums text-brand-bright">{fmtPct(m.t2bPct)}</b>
              </span>
            }
          >
            <HBars items={m.intent} toneOf={(d) => INTENT_TONE[d.key] ?? 'neutral'} />
            <div className="mt-4 border-t border-default pt-4">
              <SubTitle>Top-2-box vs. resto</SubTitle>
              <StackedBar
                height={10}
                legend
                parts={[
                  { label: 'Comprariam', value: m.t2bPct ?? 0, tone: 'brand' },
                  { label: 'Talvez ou não comprariam', value: 100 - (m.t2bPct ?? 0), tone: 'muted' },
                ]}
                format={(p) => (p.tone === 'brand' ? fmtPct(m.t2bPct) : fmtPct(100 - Math.round(m.t2bPct ?? 0)))}
              />
            </div>
          </SectionCard>
        )}
      </div>

      {!m.legacy && (
        <div className="grid gap-3 md:grid-cols-3">
          <NpsCard m={m} />
          <SectionCard
            title="Severidade das objeções"
            icon={<ShieldAlert />}
            iconTone="amber"
            hint="Bloqueante = a persona não compraria de jeito nenhum por causa dessa objeção. Entra no score com peso de 20%."
          >
            <BigNumber value={fmtPct(m.blPct)} tone="red" label="com objeção bloqueante" />
            <HBars className="mt-4" items={m.severity ?? []} toneOf={(d) => SEVERITY_TONE[d.key] ?? 'neutral'} />
            {blockers && blockers.objections.length > 0 && (
              <div className="mt-4 border-t border-default pt-4">
                <SubTitle>O que bloqueia · {blockers.n} {blockers.n === 1 ? 'pessoa' : 'pessoas'}</SubTitle>
                <HBars items={blockers.objections} tone="red" limit={3} />
              </div>
            )}
          </SectionCard>
          <SectionCard
            title="Conversão de céticos"
            icon={<UserCheck />}
            hint="Das personas sorteadas com predisposição cética ou resistente, quantas terminaram positivas (amou ou curioso). Mostra se a ideia convence quem não queria ser convencido."
          >
            {m.skepticConversionPct != null ? (
              <>
                <BigNumber value={fmtPct(m.skepticConversionPct)} tone="brand" label="viraram positivos" />
                <MeterBar pct={m.skepticConversionPct} tone="brand" height={8} className="mt-4" />
                <p className="mt-3 text-[12px] leading-relaxed text-creme-faint">{skepticReading(m.skepticConversionPct)}</p>
                {skeptics && (
                  <div className="mt-4 border-t border-default pt-4">
                    <SubTitle>Onde terminaram os {skeptics.n} céticos e resistentes</SubTitle>
                    <StackedBar
                      height={10}
                      legend
                      parts={[
                        { label: 'Positivo', value: skeptics.sentiment.positive, tone: 'green' },
                        { label: 'Neutro', value: skeptics.sentiment.neutral, tone: 'muted' },
                        { label: 'Negativo', value: skeptics.sentiment.negative, tone: 'red' },
                      ]}
                      format={(p, pct) => (
                        <>
                          {fmtPct(pct)} <span className="font-normal text-creme-faint">({p.value})</span>
                        </>
                      )}
                    />
                  </div>
                )}
              </>
            ) : (
              <p className="text-[12px] text-creme-faint">Nenhuma persona cética ou resistente neste painel.</p>
            )}
          </SectionCard>
        </div>
      )}

      {hasPrice && (
        <SectionCard
          title="Preço e disposição a pagar"
          icon={<Wallet />}
          iconTone="gold"
          hint="Cada persona disse quanto pagaria e a partir de quanto acharia caro demais, na unidade da ficha. Quem não pagaria nada conta como R$ 0 em “pagam o preço” e fica fora da mediana."
        >
          <div className="grid gap-5 lg:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
            <div className="grid content-start grid-cols-2 gap-2.5">
              <Stat label="Pagariam (mediana)" value={<Money v={m.wtp?.median ?? null} unit={unit} />} sub={m.wtp ? `${m.wtp.count} pagariam algo` : 'ninguém pagaria'} />
              <Stat label="P25 – P75" value={m.wtp ? <Range low={m.wtp.p25} high={m.wtp.p75} /> : '—'} sub="metade de quem paga" />
              <Stat label="Preço da ficha" tone="gold" value={m.priceBrl != null ? <Money v={m.priceBrl} unit={unit} exact /> : 'sem preço'} />
              <Stat
                label="Pagam o preço"
                tone={m.pfPct == null ? 'neutral' : m.pfPct >= 40 ? 'green' : m.pfPct >= 20 ? 'amber' : 'red'}
                value={fmtPct(m.pfPct)}
                sub={m.pfPct == null ? 'ficha sem preço' : 'disposição ≥ preço da ficha'}
              />
              <Stat label="Caro demais" tone="red" value={<Money v={m.tooExpensive?.median ?? null} unit={unit} />} sub={m.tooExpensive ? `mediana · ${m.tooExpensive.count} respostas` : undefined} />
              <Stat
                label="Faixa aceitável"
                tone="brand"
                value={m.acceptableRange ? <Range low={m.acceptableRange.low} high={m.acceptableRange.high} /> : 'não se formou'}
                sub="P25 do “pagaria” → mediana do “caro”"
              />
            </div>
            <div className="min-w-0">
              {m.priceCurve && m.priceCurve.length > 1 ? (
                <PriceCurve points={m.priceCurve} priceBrl={m.priceBrl} range={m.acceptableRange} unitSuffix={unit} />
              ) : (
                <p className="text-[12px] text-creme-faint">Poucas respostas de preço para desenhar a curva.</p>
              )}
            </div>
          </div>
        </SectionCard>
      )}

      {hasCategories && (
        <div className="grid gap-3 md:grid-cols-2">
          <SectionCard title="Objeções por categoria" icon={<ThumbsDown />} iconTone="red" hint="Categoria da principal objeção de cada persona, em % do painel.">
            <HBars items={m.objections} tone="red" emptyText="Nenhuma objeção registrada." />
          </SectionCard>
          <SectionCard title="Elogios por categoria" icon={<ThumbsUp />} iconTone="green" hint="Categoria do principal elogio de cada persona, em % do painel.">
            <HBars items={m.praises} tone="green" emptyText="Nenhum elogio registrado." />
          </SectionCard>
        </div>
      )}

      <CutsCard m={m} />

      <HowWeCalculate m={m} />
    </div>
  );
}

function skepticReading(pct: number): string {
  if (pct >= 25) return 'Parte relevante de quem chegou desconfiado mudou de lado: sinal de que a ideia toca uma dor real.';
  if (pct >= 10) return 'Converte alguns céticos, mas a aceitação ainda depende de quem já chegou aberto.';
  return 'Quase ninguém que chegou desconfiado mudou de lado. A proposta ainda não convence fora da bolha.';
}

function SubTitle({ children }: { children: ReactNode }) {
  return <div className="mb-2.5 text-[10.5px] font-bold uppercase tracking-wider text-creme-faint">{children}</div>;
}

function BigNumber({ value, tone, label, extra }: { value: ReactNode; tone: ChartTone; label: string; extra?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end gap-x-2 gap-y-1">
      <span className={clsx('text-[34px] font-bold leading-none tracking-tight tabular-nums', toneClasses(tone).text)}>{value}</span>
      {extra}
      <span className="mb-1 text-[12px] text-creme-mute">{label}</span>
    </div>
  );
}

function Range({ low, high }: { low: number; high: number }) {
  return (
    <>
      <span className="whitespace-nowrap">{fmtMoney(low)}</span> – <span className="whitespace-nowrap">{fmtMoney(high)}</span>
    </>
  );
}

function Money({ v, unit, exact }: { v: number | null; unit: string; exact?: boolean }) {
  if (v == null) return <>—</>;
  return (
    <>
      {exact ? fmtBRL(v) : fmtMoney(v)}
      {unit && <span className="ml-0.5 text-[11px] font-medium text-creme-faint">{unit}</span>}
    </>
  );
}

function Stat({ label, value, sub, tone = 'neutral' }: { label: string; value: ReactNode; sub?: string; tone?: ChartTone }) {
  return (
    <div className="min-w-0 rounded-xl border border-default bg-creme/[0.02] px-3 py-2.5">
      <div className="truncate text-[10px] font-bold uppercase tracking-wider text-creme-faint" title={label}>{label}</div>
      <div className={clsx('mt-1 text-[16px] font-bold leading-tight tracking-tight tabular-nums', tone === 'neutral' ? 'text-creme' : toneClasses(tone).text)}>{value}</div>
      {sub && <div className="mt-0.5 text-[10.5px] leading-snug text-creme-faint">{sub}</div>}
    </div>
  );
}

function NpsCard({ m }: { m: SimulationMetrics }) {
  const tone: ChartTone = m.nps == null ? 'neutral' : m.nps >= 30 ? 'green' : m.nps >= 0 ? 'amber' : 'red';
  const d = m.npsDist;
  const total = d ? d.promoters + d.passives + d.detractors : 0;
  const pct = (v: number) => (total ? Math.round((v / total) * 100) : 0);
  return (
    <SectionCard
      title="NPS"
      icon={<Repeat />}
      hint="“De 0 a 10, quanto recomendaria pra um amigo?” NPS = % promotores (9–10) − % detratores (0–6). Vai de −100 a +100."
    >
      <BigNumber
        value={fmtSigned(m.nps)}
        tone={tone}
        label="de −100 a +100"
        extra={m.nps != null ? <span className="mb-1 font-mono text-[11.5px] text-creme-faint">{fmtNoise(m.noisePp, '')}</span> : undefined}
      />
      {d && total > 0 && (
        <div className="mt-3.5 grid grid-cols-3 gap-2">
          {([
            { label: 'Detratores', range: '0–6', v: d.detractors, tone: 'red' },
            { label: 'Neutros', range: '7–8', v: d.passives, tone: 'amber' },
            { label: 'Promotores', range: '9–10', v: d.promoters, tone: 'green' },
          ] as { label: string; range: string; v: number; tone: ChartTone }[]).map((g) => (
            <div key={g.label} className="min-w-0 rounded-lg bg-creme/[0.03] px-2 py-1.5" title={`${g.label} (${g.range}): ${g.v}`}>
              <div className="truncate text-[9.5px] font-bold uppercase tracking-wider text-creme-faint">{g.label}</div>
              <div className={clsx('text-[15px] font-bold tabular-nums', toneClasses(g.tone).text)}>{pct(g.v)}%</div>
            </div>
          ))}
        </div>
      )}
      {m.npsHist && (
        <Histogram
          className="mt-4"
          height={116}
          bins={m.npsHist.map((count, i) => ({ label: String(i), count, tone: i <= 6 ? 'red' : i <= 8 ? 'amber' : 'green' }))}
        />
      )}
    </SectionCard>
  );
}

function CutsCard({ m }: { m: SimulationMetrics }) {
  const all: { key: CutKey; label: string; header: string; rows: SegmentCut[] }[] = [
    { key: 'segment', label: 'Segmento', header: 'Segmento', rows: m.bySegment },
    { key: 'age', label: 'Idade', header: 'Faixa etária', rows: m.byAge },
    { key: 'band', label: 'Classe / porte', header: 'Classe / porte', rows: m.byBand },
    { key: 'region', label: 'Região', header: 'Região', rows: m.byRegion },
    { key: 'kind', label: 'B2C / B2B', header: 'Público', rows: m.byKind },
  ];
  const cuts = all.filter((c) => c.rows.length > 0 && (c.key !== 'kind' || c.rows.length > 1));
  const [active, setActive] = useState<CutKey>('segment');
  const cur = cuts.find((c) => c.key === active) ?? cuts[0];
  if (!cur) return null;
  return (
    <SectionCard
      title="Recortes"
      icon={<Layers />}
      hint="As mesmas métricas quebradas por grupo. Cortes pequenos oscilam muito: passe o mouse no n pra ver a margem de cada linha."
      right={
        cuts.length > 1 ? (
          <div className="flex flex-wrap gap-0.5 rounded-lg border border-default bg-surface-2/70 p-0.5">
            {cuts.map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={() => setActive(c.key)}
                className={clsx(
                  'rounded-md px-2.5 py-1 text-[11.5px] font-semibold transition-colors',
                  c.key === cur.key ? 'bg-surface-4 text-creme shadow-card' : 'text-creme-faint hover:text-creme',
                )}
              >
                {c.label}
              </button>
            ))}
          </div>
        ) : undefined
      }
    >
      <SegmentTable
        rows={cur.rows}
        noisePp={m.noisePp}
        labelHeader={cur.header}
        bestKey={cur.key === 'segment' ? m.bestSegment?.key ?? null : null}
        worstKey={cur.key === 'segment' ? m.worstSegment?.key ?? null : null}
        priceBrl={m.priceBrl}
      />
    </SectionCard>
  );
}

function Code({ children }: { children: ReactNode }) {
  return <code className="whitespace-nowrap rounded-md bg-surface-3 px-1.5 py-0.5 font-mono text-[11.5px] text-creme">{children}</code>;
}

function Formula({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-[10.5px] font-bold uppercase tracking-wider text-creme-faint">{title}</div>
      <div className="mt-1.5 space-y-1.5 text-[12.5px] leading-relaxed text-creme-mute">{children}</div>
    </div>
  );
}

function HowWeCalculate({ m }: { m: SimulationMetrics }) {
  const p = m.scoreParts;
  const applied = p && m.score != null
    ? p.pf != null
      ? `0,5 × ${fmtPct(p.t2b)} + 0,3 × ${fmtPct(p.pf)} + 0,2 × ${fmtPct(p.noBlock)} → ${m.score}`
      : `(0,5 × ${fmtPct(p.t2b)} + 0,2 × ${fmtPct(p.noBlock)}) ÷ 0,7 → ${m.score}`
    : null;
  return (
    <SectionCard title="Como calculamos" icon={<Calculator />} iconTone="neutral">
      <div className="grid gap-x-8 gap-y-5 md:grid-cols-2">
        <Formula title="Score de viabilidade (0–100)">
          <p><Code>100 × (0,5·T2B + 0,3·PF + 0,2·(1 − BL))</Code></p>
          <p className="text-[11.5px] text-creme-faint">Sem preço na ficha: <Code>100 × (0,5·T2B + 0,2·(1 − BL)) ÷ 0,7</Code></p>
          {applied && <p className="text-[11.5px]">Neste painel: <span className="font-mono text-creme">{applied}</span></p>}
        </Formula>
        <Formula title="Recomendação (pelo código, não pela IA)">
          <div className="flex flex-wrap gap-x-3 gap-y-2">
            {BANDS.map((b) => (
              <span key={b.rec} className="inline-flex items-center gap-1.5">
                <RecommendationBadge value={b.rec} size="sm" />
                <span className="font-mono text-[11.5px] text-creme-faint">{b.range}</span>
              </span>
            ))}
          </div>
        </Formula>
        <Formula title="Componentes">
          <p><b className="font-semibold text-creme-dim">T2B</b> = % com intenção “com certeza” ou “provavelmente compraria”.</p>
          <p><b className="font-semibold text-creme-dim">PF</b> = % com disposição a pagar ≥ preço da ficha (quem não pagaria nada conta como R$ 0).</p>
          <p><b className="font-semibold text-creme-dim">BL</b> = % com objeção bloqueante.</p>
        </Formula>
        <Formula title="Sentimento e NPS">
          <p>Atitude de −2 a +2: <b className="font-semibold text-creme-dim">≥ 1 positivo</b>, 0 neutro, <b className="font-semibold text-creme-dim">≤ −1 negativo</b>.</p>
          <p>NPS = <Code>% promotores (9–10) − % detratores (0–6)</Code></p>
        </Formula>
        <Formula title="Preço">
          <p>Mediana e quartis entre quem pagaria algo. Faixa aceitável: do P25 do “pagaria” até a mediana do “caro demais” (Van Westendorp simplificado); só aparece quando o início fica abaixo do fim.</p>
        </Formula>
        <Formula title="Margem de ruído">
          <p><Code>±1,96 × √(0,25 ÷ n)</Code> → com n = {m.n}: <b className="font-mono font-semibold text-creme">{fmtNoise(m.noisePp)}</b>.</p>
          <p className="text-[11.5px] text-creme-faint">Pior caso de uma proporção, 95% de confiança.</p>
        </Formula>
      </div>
      <p className="mt-5 flex items-start gap-2 rounded-lg bg-creme/[0.03] px-3 py-2.5 text-[11.5px] leading-relaxed text-creme-faint">
        <Info size={12} className="mt-[3px] shrink-0" />
        O painel (nome, idade, cidade, classe/porte, segmento, ocupação, predisposição) é sorteado pelo código com semente fixa; a IA só escreve as respostas. Os números medem a reação de personas sintéticas: servem pra achar ângulos e comparar versões, não substituem conversa com cliente real.
      </p>
    </SectionCard>
  );
}
