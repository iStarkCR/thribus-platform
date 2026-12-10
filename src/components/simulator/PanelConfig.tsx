import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { clsx } from 'clsx';
import {
  Building2, ChevronDown, Coins, Dices, Layers, Loader2, Plus, Sparkles, Timer, Trash2, TriangleAlert, UserRound, Users,
} from 'lucide-react';
import {
  HARSHNESS_LABEL, PREDISPOSITIONS, PREDISPOSITION_LABEL, REGIONS, REGION_LABEL, UF_REGION,
  type Harshness, type IdeaBrief, type PanelAudience, type PanelConfig as Config, type PanelSegment,
  type PersonaKind, type PersonaSlot, type Predisposition, type Region,
} from '@/lib/ideaSimModel';
import { buildSlots, estimateRun, newSeed, summarizeSlots } from '@/lib/ideaSimSlots';
import { noisePp } from '@/lib/ideaSimMetrics';
import { suggestPanel } from '@/services/ideaSimulator';
import { useAppStore } from '@/hooks/useAppStore';
import { HBars, InfoHint, PersonaAvatar, StackedBar } from './charts';

const MIN_COUNT = 10;
const MAX_COUNT = 200;
const MAX_SEGMENTS = 8;
const AGE_FLOOR = 18;
const AGE_CEIL = 80;
const SAMPLE_SIZE = 5;

const SEG_COLORS = ['--brand-bright', '--gold-bright', '--semantic-blue', '--semantic-amber', '--creme-dim', '--brand', '--semantic-red', '--gold-dim'];
const segmentColor = (i: number) => `rgb(var(${SEG_COLORS[i % SEG_COLORS.length]}))`;

const AUDIENCES: { value: PanelAudience; label: string; Icon: typeof Users }[] = [
  { value: 'b2c', label: 'Consumidores', Icon: UserRound },
  { value: 'b2b', label: 'Empresas', Icon: Building2 },
  { value: 'misto', label: 'Misto', Icon: Layers },
];

const HARSHNESS_HINT: Record<Harshness, string> = {
  amigavel: 'Mais entusiastas e abertos. Bom pra descobrir o que encanta.',
  realista: 'Mix próximo do mercado real. Use como padrão.',
  duro: 'Mais céticos e resistentes. Teste de estresse da ideia.',
};

const PREDISPOSITION_TONE: Record<Predisposition, 'green' | 'brand' | 'neutral' | 'amber' | 'red'> = {
  entusiasta: 'green', aberto: 'brand', neutro: 'neutral', cetico: 'amber', resistente: 'red',
};

export const PREDISPOSITION_CHIP: Record<Predisposition, string> = {
  entusiasta: 'text-semantic-green bg-semantic-green/10 border-semantic-green/25',
  aberto: 'text-brand-bright bg-brand/10 border-brand/25',
  neutro: 'text-creme-mute bg-creme/[0.04] border-default',
  cetico: 'text-semantic-amber bg-semantic-amber/10 border-semantic-amber/25',
  resistente: 'text-semantic-red bg-semantic-red/10 border-semantic-red/25',
};

const UFS_BY_REGION = Object.fromEntries(
  REGIONS.map((r) => [r, Object.keys(UF_REGION).filter((uf) => UF_REGION[uf] === r).sort()]),
) as Record<Region, string[]>;

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export function normalizeShares(segments: PanelSegment[]): PanelSegment[] {
  if (!segments.length) return segments;
  const total = segments.reduce((a, s) => a + Math.max(0, s.share), 0);
  // Idempotent on purpose: dividing again flips the last float bit, which changes
  // buildSlots' tie-breaks and reshuffles the whole panel (breaks A/B by slot_no).
  if (segments.every((s) => s.share >= 0) && Math.abs(total - 1) < 1e-9) return segments;
  return segments.map((s) => ({ ...s, share: total > 0 ? Math.max(0, s.share) / total : 1 / segments.length }));
}

/** Config exatamente como roda: a prévia e o "Rodar simulação" sorteiam a partir dela. */
export function runnableConfig(config: Config): Config {
  return { ...config, segments: normalizeShares(config.segments.map((s) => ({ ...s, label: s.label.trim() }))) };
}

/** Fixa o share de um segmento e redistribui o resto entre os outros, na proporção atual. */
function withShare(segments: PanelSegment[], index: number, pct: number): PanelSegment[] {
  if (segments.length === 1) return [{ ...segments[0], share: 1 }];
  const target = clamp(pct, 1, 99) / 100;
  const others = segments.reduce((a, s, j) => (j === index ? a : a + s.share), 0);
  const rest = 1 - target;
  return segments.map((s, j) => {
    if (j === index) return { ...s, share: target };
    return { ...s, share: others > 0 ? (s.share / others) * rest : rest / (segments.length - 1) };
  });
}

export function fmtEta(seconds: number): string {
  const s = Math.max(1, Math.round(seconds));
  if (s < 60) return `≈ ${s} s`;
  const m = Math.floor(s / 60);
  const r = Math.round((s % 60) / 10) * 10;
  if (r === 0) return `≈ ${m} min`;
  if (r === 60) return `≈ ${m + 1} min`;
  return `≈ ${m} min ${r} s`;
}

export function fmtUsd(n: number): string {
  return `~US$ ${n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: n < 0.1 ? 3 : 2 })}`;
}

export function bandLabel(kind: PersonaKind, band: string): string {
  if (kind === 'b2c') return `Classe ${band}`;
  return band === 'MEI' ? 'MEI' : `Empresa ${band.toLowerCase()}`;
}

interface Props {
  value: Config;
  onChange: (c: Config) => void;
  simulationId: string;
  brief: IdeaBrief;
  rationale?: string | null;
}

export function PanelConfig({ value, onChange, simulationId, brief, rationale }: Props) {
  const latest = useRef(value);
  latest.current = value;
  const [replanning, setReplanning] = useState(false);
  const [replanRationale, setReplanRationale] = useState<string | null>(null);
  const [showUfs, setShowUfs] = useState(() => !!value.ufs?.length);
  const [justAdded, setJustAdded] = useState<string | null>(null);

  const set = (patch: Partial<Config>) => onChange({ ...latest.current, ...patch });
  const segments = value.segments;
  const shareTotal = segments.reduce((a, s) => a + s.share, 0);
  const kindsMatch = value.audience === 'misto' || segments.every((s) => s.kind === value.audience);

  const replan = async () => {
    if (replanning) return;
    setReplanning(true);
    try {
      const res = await suggestPanel(simulationId, brief, latest.current.audience);
      if (!res.segments.length) throw new Error('a IA não sugeriu segmentos');
      set({ segments: normalizeShares(res.segments) });
      setReplanRationale(res.rationale || null);
    } catch (e) {
      useAppStore.getState().addToast(`Falha ao replanejar: ${(e as Error).message}`, 'red');
    } finally {
      setReplanning(false);
    }
  };

  const toggleRegion = (r: Region) => {
    const cur = value.regions ?? [];
    const next = cur.includes(r) ? cur.filter((x) => x !== r) : [...cur, r];
    set({ regions: next.length ? REGIONS.filter((x) => next.includes(x)) : null });
  };
  const toggleUf = (uf: string) => {
    const cur = value.ufs ?? [];
    const next = cur.includes(uf) ? cur.filter((x) => x !== uf) : [...cur, uf].sort();
    set({ ufs: next.length ? next : null });
  };

  const updateSegment = (i: number, patch: Partial<PanelSegment>) =>
    set({ segments: segments.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const removeSegment = (i: number) => set({ segments: normalizeShares(segments.filter((_, j) => j !== i)) });
  const addSegment = () => {
    const n = segments.length;
    const kind: PersonaKind = value.audience === 'b2b' ? 'b2b' : 'b2c';
    const key = `seg-${Date.now().toString(36)}`;
    const seg: PanelSegment = { key, label: 'Novo segmento', kind, share: 1 / (n + 1), description: '', occupations: [] };
    set({ segments: [...normalizeShares(segments).map((s) => ({ ...s, share: (s.share * n) / (n + 1) })), seg] });
    setJustAdded(key);
  };

  const shownRationale = replanRationale ?? rationale ?? null;

  return (
    <section className="card p-5 md:p-6">
      <header className="flex flex-wrap items-start gap-3">
        <span className="w-9 h-9 rounded-xl bg-brand/15 border border-brand/25 text-brand-bright flex items-center justify-center shrink-0">
          <Users size={17} />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-[13px] font-bold text-creme">Painel de personas</h3>
          <p className="text-[11.5px] text-creme-faint mt-0.5">
            Quem vai opinar. O código sorteia as pessoas com uma semente; a IA só dá voz a elas.
          </p>
        </div>
        <button
          type="button"
          onClick={() => set({ seed: newSeed() })}
          title="Sorteia outras pessoas com o mesmo perfil de painel. Mesma semente = mesmas pessoas (bom pra comparar versões)."
          className="btn btn-ghost"
        >
          <Dices size={13} /> Nova semente
          <span className="font-mono text-[10.5px] text-creme-faint">#{(value.seed >>> 0).toString(36).toUpperCase()}</span>
        </button>
      </header>

      {shownRationale && (
        <p className="mt-3 rounded-lg border border-brand/20 bg-brand/[0.05] px-3 py-2 text-[12px] text-creme-mute leading-relaxed flex gap-2">
          <Sparkles size={13} className="text-brand-bright shrink-0 mt-0.5" />
          <span>{shownRationale}</span>
        </p>
      )}

      <div className="mt-5 grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,0.92fr)]">
        <div className="space-y-5 min-w-0">
          <Block label="Tamanho do painel" hint="Mais personas = menos ruído estatístico. A margem mostrada é o intervalo de 95% para proporções.">
            <div className="flex items-end justify-between gap-3">
              <div className="flex items-baseline gap-1.5">
                <span className="text-[30px] font-bold text-creme tabular-nums leading-none">{value.persona_count}</span>
                <span className="text-[12px] text-creme-faint">personas</span>
              </div>
              <div className="flex gap-1">
                {[50, 100, 200].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => set({ persona_count: n })}
                    className={clsx(
                      'px-2.5 py-1 rounded-md border text-[11.5px] font-mono font-semibold tabular-nums transition-colors',
                      value.persona_count === n
                        ? 'bg-brand/15 border-brand/40 text-brand-bright'
                        : 'bg-surface-2 border-default text-creme-mute hover:text-creme hover:border-hover',
                    )}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
            <input
              type="range"
              min={MIN_COUNT}
              max={MAX_COUNT}
              step={10}
              value={value.persona_count}
              onChange={(e) => set({ persona_count: Number(e.target.value) })}
              className="mt-3 w-full cursor-pointer accent-[rgb(var(--brand-bright))]"
              aria-label="Número de personas"
            />
            <div className="flex justify-between text-[10.5px] font-mono text-creme-faint tabular-nums">
              <span>{MIN_COUNT}</span>
              <span>margem ±{noisePp(value.persona_count).toFixed(1).replace('.', ',')} pp</span>
              <span>{MAX_COUNT}</span>
            </div>
          </Block>

          <Block label="Público">
            <Segmented
              value={value.audience}
              options={AUDIENCES.map((a) => ({ value: a.value, label: a.label, icon: <a.Icon size={13} /> }))}
              onChange={(audience) => set({ audience })}
            />
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={replan}
                disabled={replanning}
                className={clsx('btn', kindsMatch ? 'btn-ghost' : 'btn-accent', 'disabled:opacity-60')}
              >
                {replanning ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
                {replanning ? 'Replanejando…' : 'Replanejar segmentos'}
              </button>
              {!kindsMatch && !replanning && (
                <span className="text-[11px] text-semantic-amber inline-flex items-center gap-1">
                  <TriangleAlert size={11} /> Os segmentos atuais não batem com o público escolhido
                </span>
              )}
            </div>
          </Block>

          <Block label="Onde moram" hint="Sem seleção = Brasil inteiro, com pesos de população do IBGE. Estados têm precedência sobre regiões.">
            <div className="flex flex-wrap gap-1.5">
              <GeoChip active={!value.regions && !value.ufs} muted={!!value.ufs} onClick={() => set({ regions: null, ufs: null })}>
                Brasil inteiro
              </GeoChip>
              {REGIONS.map((r) => (
                <GeoChip key={r} active={!!value.regions?.includes(r)} muted={!!value.ufs} onClick={() => toggleRegion(r)}>
                  {REGION_LABEL[r]}
                </GeoChip>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setShowUfs((v) => !v)}
              className="mt-2 inline-flex items-center gap-1 text-[11.5px] text-creme-faint hover:text-creme transition-colors"
            >
              <ChevronDown size={13} className={clsx('transition-transform', showUfs && 'rotate-180')} />
              Estados específicos
              {value.ufs && <span className="font-mono text-brand-bright">({value.ufs.length})</span>}
            </button>
            {showUfs && (
              <div className="mt-2 space-y-1.5 animate-toast-in">
                {REGIONS.map((r) => (
                  <div key={r} className="flex items-start gap-2">
                    <span className="w-[100px] shrink-0 whitespace-nowrap pt-1 text-[10.5px] uppercase tracking-wider font-bold text-creme-faint">{REGION_LABEL[r]}</span>
                    <div className="flex flex-wrap gap-1">
                      {UFS_BY_REGION[r].map((uf) => {
                        const on = !!value.ufs?.includes(uf);
                        const implied = !value.ufs && !!value.regions?.includes(r);
                        return (
                          <button
                            key={uf}
                            type="button"
                            onClick={() => toggleUf(uf)}
                            className={clsx(
                              'w-9 py-1 rounded-md border text-[10.5px] font-mono font-bold transition-colors',
                              on ? 'bg-brand/20 border-brand/50 text-brand-bright'
                                : implied ? 'bg-brand/[0.06] border-brand/20 text-creme-mute hover:text-creme'
                                : 'bg-surface-2 border-default text-creme-faint hover:text-creme hover:border-hover',
                            )}
                          >
                            {uf}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Block>

          <Block label="Faixa etária">
            <div className="flex items-center gap-2 text-[12px] text-creme-faint">
              <NumberField value={value.age_min} min={AGE_FLOOR} max={value.age_max - 2} onCommit={(v) => set({ age_min: v })} suffix="anos" />
              <span>até</span>
              <NumberField value={value.age_max} min={value.age_min + 2} max={AGE_CEIL} onCommit={(v) => set({ age_max: v })} suffix="anos" />
            </div>
            <div className="relative mt-2.5 h-1.5 rounded-full bg-surface-3">
              <div
                className="absolute inset-y-0 rounded-full bg-brand/70 transition-all duration-300"
                style={{
                  left: `${((value.age_min - AGE_FLOOR) / (AGE_CEIL - AGE_FLOOR)) * 100}%`,
                  right: `${((AGE_CEIL - value.age_max) / (AGE_CEIL - AGE_FLOOR)) * 100}%`,
                }}
              />
            </div>
          </Block>

          <Block label="Dureza do painel">
            <Segmented
              value={value.harshness}
              options={(['amigavel', 'realista', 'duro'] as Harshness[]).map((h) => ({ value: h, label: HARSHNESS_LABEL[h] }))}
              onChange={(harshness) => set({ harshness })}
            />
            <p className="mt-1.5 text-[11.5px] text-creme-faint">{HARSHNESS_HINT[value.harshness]}</p>
          </Block>

          <Block
            label="Segmentos"
            right={
              <span className={clsx('text-[11px] font-mono tabular-nums', Math.abs(shareTotal - 1) < 0.005 ? 'text-creme-faint' : 'text-semantic-amber')}>
                total {Math.round(shareTotal * 100)}%
              </span>
            }
          >
            <ul className="space-y-1.5">
              {segments.map((s, i) => (
                <li key={s.key} className="rounded-lg border border-default bg-surface-2/70 px-2.5 py-2 animate-toast-in">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: segmentColor(i) }} />
                    <input
                      value={s.label}
                      autoFocus={s.key === justAdded}
                      onFocus={(e) => { if (s.key === justAdded) { e.currentTarget.select(); setJustAdded(null); } }}
                      onChange={(e) => updateSegment(i, { label: e.target.value })}
                      className="flex-1 min-w-0 bg-transparent text-[13px] font-semibold text-creme outline-none placeholder-creme-faint focus:text-brand-bright"
                      placeholder="Nome do segmento"
                    />
                    <button
                      type="button"
                      onClick={() => updateSegment(i, { kind: s.kind === 'b2c' ? 'b2b' : 'b2c' })}
                      title="Alternar consumidor (B2C) / empresa (B2B)"
                      className={clsx(
                        'px-1.5 py-0.5 rounded-md border text-[10px] font-mono font-bold transition-colors',
                        s.kind === 'b2b' ? 'text-gold-bright bg-gold/10 border-gold/30' : 'text-semantic-blue bg-semantic-blue/10 border-semantic-blue/30',
                      )}
                    >
                      {s.kind.toUpperCase()}
                    </button>
                    <NumberField
                      value={Math.round(s.share * 100)}
                      min={segments.length > 1 ? 1 : 100}
                      max={segments.length > 1 ? 99 : 100}
                      onCommit={(pct) => set({ segments: withShare(segments, i, pct) })}
                      suffix="%"
                      compact
                    />
                    <button
                      type="button"
                      onClick={() => removeSegment(i)}
                      disabled={segments.length <= 1}
                      title="Remover segmento"
                      className="w-7 h-7 rounded-md flex items-center justify-center text-creme-faint hover:text-semantic-red hover:bg-semantic-red/10 transition-colors disabled:opacity-30 disabled:pointer-events-none"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                  {(s.description || s.occupations.length > 0) && (
                    <p
                      className="mt-1 pl-[18px] text-[11px] text-creme-faint line-clamp-1"
                      title={[s.description, s.occupations.join(', ')].filter(Boolean).join(' — ')}
                    >
                      {s.description || s.occupations.slice(0, 4).join(' · ')}
                    </p>
                  )}
                  <div className="mt-1.5 ml-[18px] h-1 rounded-full bg-surface-3 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{ width: `${clamp(s.share * 100, 0, 100)}%`, background: segmentColor(i) }}
                    />
                  </div>
                </li>
              ))}
            </ul>
            <button
              type="button"
              onClick={addSegment}
              disabled={segments.length >= MAX_SEGMENTS}
              className="mt-2 inline-flex items-center gap-1.5 text-[12px] font-semibold text-creme-faint hover:text-brand-bright transition-colors disabled:opacity-40 disabled:pointer-events-none"
            >
              <Plus size={13} /> Adicionar segmento
            </button>
          </Block>
        </div>

        <PanelPreview value={value} />
      </div>
    </section>
  );
}

function PanelPreview({ value }: { value: Config }) {
  const slots = useMemo<PersonaSlot[]>(() => (value.segments.length ? buildSlots(runnableConfig(value)) : []), [value]);
  const summary = useMemo(() => summarizeSlots(slots), [slots]);
  const estimate = estimateRun(value.persona_count);
  const sample = slots.slice(0, SAMPLE_SIZE);
  const segCount = (key: string) => summary.bySegment.find((d) => d.key === key)?.count ?? 0;
  const predisposition = PREDISPOSITIONS.map((p) => ({
    key: p,
    count: summary.byPredisposition.find((d) => d.key === p)?.count ?? 0,
  }));

  return (
    <aside className="min-w-0 self-start md:sticky md:top-4 rounded-xl border border-default bg-surface-0/40 p-4 space-y-4">
      <header className="flex items-center justify-between">
        <h4 className="text-[11px] uppercase tracking-wider font-bold text-creme-faint flex items-center gap-2">
          <span className="w-1.5 h-1.5 rounded-full bg-semantic-green animate-pulse-dot" /> Prévia ao vivo
        </h4>
        <span className="text-[10.5px] font-mono text-creme-faint tabular-nums">{slots.length} pessoas sorteadas</span>
      </header>

      {sample.length > 0 ? (
        <div className="space-y-1.5">
          {sample.map((s) => <SampleRow key={`${s.slot_no}-${s.name}`} slot={s} />)}
          {slots.length > sample.length && (
            <p className="pt-0.5 text-[11px] text-creme-faint">
              + {slots.length - sample.length} pessoas · mesma semente, mesmas pessoas
            </p>
          )}
        </div>
      ) : (
        <p className="text-[12px] text-creme-faint">Adicione ao menos 1 segmento pra sortear o painel.</p>
      )}

      {slots.length > 0 && (
        <>
          <PreviewBlock title="Segmentos">
            <div className="flex h-2.5 rounded-full overflow-hidden bg-surface-3">
              {value.segments.map((s, i) => {
                const c = segCount(s.key);
                return c > 0 ? (
                  <div
                    key={s.key}
                    title={`${s.label}: ${c}`}
                    className="h-full transition-all duration-300 first:rounded-l-full last:rounded-r-full"
                    style={{ width: `${(c / slots.length) * 100}%`, background: segmentColor(i) }}
                  />
                ) : null;
              })}
            </div>
            <ul className="mt-2 space-y-1">
              {value.segments.map((s, i) => (
                <li key={s.key} className="flex items-center gap-2 text-[11.5px]">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ background: segmentColor(i) }} />
                  <span className="flex-1 min-w-0 truncate text-creme-mute">{s.label || 'Sem nome'}</span>
                  <span className="font-mono tabular-nums text-creme">{segCount(s.key)}</span>
                </li>
              ))}
            </ul>
          </PreviewBlock>

          <PreviewBlock title="Regiões">
            <HBars items={summary.byRegion.filter((d) => d.count > 0)} />
          </PreviewBlock>

          <PreviewBlock title="Predisposição" hint="Tendência inicial de cada pessoa. É ponto de partida, não destino: um cético pode gostar se a ideia resolver uma dor real.">
            <StackedBar
              legend
              format={(part) => part.value}
              parts={predisposition.map((p) => ({ label: PREDISPOSITION_LABEL[p.key], value: p.count, tone: PREDISPOSITION_TONE[p.key] }))}
            />
          </PreviewBlock>

          <div className="grid gap-4 md:grid-cols-2">
            <PreviewBlock title="Idade">
              <HBars items={summary.byAge.filter((d) => d.count > 0)} />
            </PreviewBlock>
            <PreviewBlock title={summary.byKind.length > 1 ? 'Classe / porte' : summary.byKind[0]?.key === 'b2b' ? 'Porte' : 'Classe'}>
              <HBars items={summary.byBand.filter((d) => d.count > 0)} />
            </PreviewBlock>
          </div>
        </>
      )}

      <div className="grid grid-cols-3 gap-2 border-t border-default pt-3.5">
        <EstimateTile icon={<Timer size={12} />} label="Tempo" value={fmtEta(estimate.seconds)} />
        <EstimateTile icon={<Coins size={12} />} label="Custo" value={fmtUsd(estimate.costUsd)} />
        <EstimateTile icon={<Layers size={12} />} label="Lotes" value={`${Math.ceil(value.persona_count / 10)} × 10`} />
      </div>
    </aside>
  );
}

function SampleRow({ slot }: { slot: PersonaSlot }) {
  return (
    <div className="flex items-center gap-2.5 rounded-lg border border-default bg-surface-2/70 px-2.5 py-1.5 animate-toast-in">
      <PersonaAvatar name={slot.name} size={28} />
      <div className="min-w-0 flex-1">
        <p className="text-[12px] font-semibold text-creme truncate">
          {slot.name}, {slot.age}
          <span className="font-normal text-creme-faint"> · {slot.city}/{slot.uf}</span>
        </p>
        <p className="text-[11px] text-creme-faint truncate">{slot.occupation} · {bandLabel(slot.kind, slot.band)}</p>
      </div>
      <span className={clsx('shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded-full border', PREDISPOSITION_CHIP[slot.predisposition])}>
        {PREDISPOSITION_LABEL[slot.predisposition]}
      </span>
    </div>
  );
}

function EstimateTile({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <div className="rounded-lg bg-surface-2/70 border border-default px-2.5 py-2 min-w-0">
      <p className="text-[10px] uppercase tracking-wider font-bold text-creme-faint flex items-center gap-1">{icon} {label}</p>
      <p className="mt-0.5 text-[12.5px] font-semibold text-creme tabular-nums truncate">{value}</p>
    </div>
  );
}

function PreviewBlock({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="mb-1.5 text-[10.5px] uppercase tracking-wider font-bold text-creme-faint flex items-center gap-1">
        {title} {hint && <InfoHint text={hint} />}
      </p>
      {children}
    </div>
  );
}

function Block({ label, hint, right, children }: { label: string; hint?: string; right?: ReactNode; children: ReactNode }) {
  return (
    <div>
      <div className="mb-2 flex items-center gap-1.5">
        <span className="text-[11px] uppercase tracking-wider font-bold text-creme-faint">{label}</span>
        {hint && <InfoHint text={hint} />}
        {right && <span className="ml-auto">{right}</span>}
      </div>
      {children}
    </div>
  );
}

function Segmented<T extends string>({ value, options, onChange }: {
  value: T;
  options: { value: T; label: string; icon?: ReactNode }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="inline-flex w-full rounded-[10px] border border-default bg-surface-2 p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={clsx(
            'flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-semibold transition-all duration-200',
            value === o.value ? 'bg-surface-4 text-creme shadow-card' : 'text-creme-faint hover:text-creme',
          )}
        >
          {o.icon} {o.label}
        </button>
      ))}
    </div>
  );
}

function GeoChip({ active, muted, onClick, children }: { active: boolean; muted?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={clsx(
        'px-2.5 py-1 rounded-full border text-[11.5px] font-semibold transition-colors',
        active ? 'bg-brand/15 border-brand/40 text-brand-bright' : 'bg-surface-2 border-default text-creme-mute hover:text-creme hover:border-hover',
        muted && 'opacity-50',
      )}
    >
      {children}
    </button>
  );
}

function NumberField({ value, min, max, onCommit, suffix, compact }: {
  value: number;
  min: number;
  max: number;
  onCommit: (v: number) => void;
  suffix?: string;
  compact?: boolean;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const n = Number(draft);
    const v = draft.trim() !== '' && Number.isFinite(n) ? clamp(Math.round(n), min, max) : value;
    setDraft(String(v));
    if (v !== value) onCommit(v);
  };
  return (
    <label
      className={clsx(
        'flex items-center gap-1 rounded-md border border-default bg-surface-2 transition-colors focus-within:border-brand/60 hover:border-hover',
        compact ? 'px-1.5 py-0.5' : 'px-2.5 py-1.5',
      )}
    >
      <input
        inputMode="numeric"
        value={draft}
        onChange={(e) => setDraft(e.target.value.replace(/[^\d]/g, ''))}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
        className={clsx('bg-transparent text-right font-mono tabular-nums text-creme outline-none', compact ? 'w-7 text-[12px]' : 'w-9 text-[13px]')}
      />
      {suffix && <span className="text-[11px] text-creme-faint">{suffix}</span>}
    </label>
  );
}
