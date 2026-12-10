import type { ReactNode } from 'react';
import { clsx } from 'clsx';
import {
  ThumbsUp, ThumbsDown, CircleHelp, Eye, Minus, MapPin, Briefcase, Quote,
  Flame, ShieldAlert, Heart, Repeat2, Cpu, UserRound, Compass,
  type LucideIcon,
} from 'lucide-react';
import {
  STANCE_LABEL, INTENT_LABEL, OBJECTION_LABEL, PRAISE_LABEL, SEVERITY_LABEL, PREDISPOSITION_LABEL,
  STANCE_BY_ATTITUDE,
  type Stance, type Intent, type ObjectionSeverity, type PanelSegment, type PriceUnit, type SimulationPersona,
} from '@/lib/ideaSimModel';
import { attitudeOf, fmtBRL } from '@/lib/ideaSimMetrics';
import { PersonaAvatar } from './charts';

const STANCE_STYLE: Record<Stance, { cls: string; Icon: LucideIcon }> = {
  loves:     { cls: 'text-semantic-green bg-semantic-green/10 border-semantic-green/30', Icon: ThumbsUp },
  curious:   { cls: 'text-brand-bright bg-brand/10 border-brand/30', Icon: Eye },
  neutral:   { cls: 'text-creme-mute bg-surface-3 border-default', Icon: Minus },
  skeptical: { cls: 'text-semantic-amber bg-semantic-amber/10 border-semantic-amber/30', Icon: CircleHelp },
  hates:     { cls: 'text-semantic-red bg-semantic-red/10 border-semantic-red/30', Icon: ThumbsDown },
};

const ATTITUDE_BAR: Record<string, string> = {
  '-2': 'bg-semantic-red', '-1': 'bg-semantic-amber', '0': 'bg-creme-faint', '1': 'bg-brand-bright', '2': 'bg-semantic-green',
};

const INTENT_TEXT: Record<Intent, string> = {
  certeza_sim: 'text-semantic-green',
  provavel_sim: 'text-brand-bright',
  talvez: 'text-semantic-amber',
  provavel_nao: 'text-semantic-red/80',
  certeza_nao: 'text-semantic-red',
};

const SEVERITY_CHIP: Record<ObjectionSeverity, string> = {
  nenhuma: 'chip-muted', contornavel: 'chip-amber', bloqueante: 'chip-red',
};

const TECH_LABEL = ['', 'Bem baixa', 'Baixa', 'Média', 'Alta', 'Muito alta'];

export function StanceChip({ stance, size = 'sm' }: { stance: Stance; size?: 'sm' | 'md' }) {
  const s = STANCE_STYLE[stance];
  return (
    <span className={clsx(
      'inline-flex items-center gap-1 rounded-full border font-mono font-semibold shrink-0 whitespace-nowrap',
      size === 'md' ? 'text-[11.5px] px-2.5 py-0.5' : 'text-[10px] px-1.5 py-px',
      s.cls,
    )}>
      <s.Icon size={size === 'md' ? 11 : 9} /> {STANCE_LABEL[stance]}
    </span>
  );
}

export function AttitudeChip({ attitude }: { attitude: number }) {
  return <StanceChip stance={(STANCE_BY_ATTITUDE[String(attitude)] ?? 'neutral') as Stance} />;
}

export function personaTitle(p: SimulationPersona): string {
  return p.age != null ? `${p.name}, ${p.age}` : p.name;
}

export function personaPlace(p: SimulationPersona): string | null {
  if (p.city && p.uf) return `${p.city}/${p.uf}`;
  return p.city || p.uf || null;
}

export function personaTagline(p: SimulationPersona): string {
  return [p.occupation, personaPlace(p)].filter(Boolean).join(' · ');
}

const B2C_BANDS = ['A', 'B', 'C', 'D/E'];

export function bandText(band: string): string {
  if (B2C_BANDS.indexOf(band) !== -1) return `Classe ${band}`;
  return band === 'MEI' ? 'MEI' : `Empresa ${band.toLowerCase()}`;
}

export function bandLabel(p: SimulationPersona): string | null {
  return p.band ? bandText(p.band) : null;
}

export function fmtPrice(value: number, unit: PriceUnit): string {
  if (unit === 'unico') return `${fmtBRL(value)} à vista`;
  if (unit === 'uso') return `${fmtBRL(value)} por uso`;
  return `${fmtBRL(value)}${unit === 'ano' ? '/ano' : '/mês'}`;
}

function npsMeta(n: number): { label: string; cls: string } {
  if (n >= 9) return { label: 'promotor', cls: 'text-semantic-green' };
  if (n >= 7) return { label: 'neutro', cls: 'text-semantic-amber' };
  return { label: 'detrator', cls: 'text-semantic-red' };
}

function Tag({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <span title={title} className="text-[10.5px] font-mono px-2 py-0.5 rounded-full bg-surface-3 border border-default text-creme-dim whitespace-nowrap">
      {children}
    </span>
  );
}

function AttitudeMeter({ value }: { value: number }) {
  return (
    <div className="flex items-end gap-1" aria-label={`atitude ${value}`}>
      {[-2, -1, 0, 1, 2].map((v) => (
        <span
          key={v}
          className={clsx(
            'flex-1 rounded-full transition-all',
            v === value ? clsx('h-2', ATTITUDE_BAR[String(v)]) : 'h-1 bg-surface-4',
          )}
        />
      ))}
    </div>
  );
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="bg-surface-2/70 border border-default rounded-xl px-3 py-2.5 min-w-0">
      <div className="text-[10px] uppercase tracking-wider font-bold text-creme-faint mb-1.5">{label}</div>
      {children}
    </div>
  );
}

function Block({ icon: Icon, title, children, accent }: { icon: LucideIcon; title: string; children: ReactNode; accent?: string }) {
  return (
    <div className="bg-surface-2/60 border border-default rounded-xl p-3.5">
      <div className="flex items-center gap-1.5 mb-1.5">
        <Icon size={12} className={accent ?? 'text-creme-faint'} />
        <h4 className="text-[10.5px] uppercase tracking-wider font-bold text-creme-faint">{title}</h4>
      </div>
      <div className="text-[12.5px] text-creme-dim leading-relaxed">{children}</div>
    </div>
  );
}

export function PersonaProfile({ persona: p, segments, priceUnit }: {
  persona: SimulationPersona;
  segments: PanelSegment[];
  priceUnit?: PriceUnit | null;
}) {
  const prof = p.profile;
  const unit: PriceUnit = priceUnit ?? 'mes';
  const isV2 = p.intent != null;
  const attitude = attitudeOf(p);
  const segmentLabel = p.segment ? (segments.find((s) => s.key === p.segment)?.label ?? p.segment) : null;
  const band = bandLabel(p);
  const place = personaPlace(p);
  const bio = prof?.bio || p.bio;
  const wtp = p.wtpBrl ?? 0;

  return (
    <div className="p-5 space-y-4">
      <div className="flex items-start gap-4">
        <PersonaAvatar name={p.name} size={60} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="text-[19px] font-bold text-creme leading-tight">{personaTitle(p)}</h2>
            <StanceChip stance={p.stance} size="md" />
          </div>
          {(p.occupation || place) && (
            <div className="mt-1 flex items-center gap-x-3 gap-y-0.5 flex-wrap text-[12.5px] text-creme-mute">
              {p.occupation && <span className="inline-flex items-center gap-1"><Briefcase size={11} className="text-creme-faint" />{p.occupation}</span>}
              {place && <span className="inline-flex items-center gap-1"><MapPin size={11} className="text-creme-faint" />{place}</span>}
            </div>
          )}
          {prof?.archetype && (
            <div className="mt-1.5 text-[12px] italic text-gold-bright inline-flex items-center gap-1.5">
              <Compass size={11} /> {prof.archetype}
            </div>
          )}
          {(band || segmentLabel || p.kind || p.predisposition) && (
            <div className="flex flex-wrap gap-1.5 mt-2.5">
              {band && <Tag>{band}</Tag>}
              {segmentLabel && <Tag>{segmentLabel}</Tag>}
              {p.kind && <Tag>{p.kind.toUpperCase()}</Tag>}
              {p.predisposition && (
                <Tag title="Tendência sorteada no painel antes de a persona ver a ideia">
                  chegou {PREDISPOSITION_LABEL[p.predisposition].toLowerCase()}
                </Tag>
              )}
            </div>
          )}
        </div>
      </div>

      {p.reactionText && (
        <figure className="relative rounded-xl border border-default bg-gradient-to-br from-surface-2 to-surface-1 px-4 py-3.5 pl-11">
          <Quote size={18} className="absolute left-3.5 top-3.5 text-brand-bright/70" />
          <blockquote className="text-[14.5px] text-creme leading-relaxed">{p.reactionText}</blockquote>
        </figure>
      )}

      {isV2 && (
        <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-2 2xl:grid-cols-4 gap-2">
          <Stat label="Atitude">
            <AttitudeMeter value={attitude} />
            <div className="mt-1.5 text-[12px] font-semibold text-creme">
              {STANCE_LABEL[p.stance]} <span className="font-mono text-creme-faint font-normal">({attitude > 0 ? `+${attitude}` : attitude})</span>
            </div>
          </Stat>
          <Stat label="Compraria?">
            <div className={clsx('text-[13px] font-bold leading-snug', p.intent && INTENT_TEXT[p.intent])}>
              {p.intent ? INTENT_LABEL[p.intent] : '—'}
            </div>
          </Stat>
          <Stat label="Indicaria (NPS)">
            {p.nps != null ? (
              <div className="flex items-baseline gap-1.5">
                <span className={clsx('text-[20px] font-bold font-mono tabular-nums leading-none', npsMeta(p.nps).cls)}>{p.nps}</span>
                <span className="text-[11px] font-mono text-creme-faint">/10 · {npsMeta(p.nps).label}</span>
              </div>
            ) : <span className="text-[13px] text-creme-faint">—</span>}
          </Stat>
          <Stat label="Pagaria">
            {wtp > 0 ? (
              <>
                <div className="text-[15px] font-bold font-mono tabular-nums text-creme leading-tight">{fmtPrice(wtp, unit)}</div>
                {p.tooExpensiveBrl != null && p.tooExpensiveBrl > 0 && (
                  <div className="text-[10.5px] font-mono text-creme-faint mt-0.5">caro a partir de {fmtBRL(p.tooExpensiveBrl)}</div>
                )}
              </>
            ) : (
              <div className="text-[13px] font-bold text-semantic-red/90">Não pagaria</div>
            )}
          </Stat>
        </div>
      )}

      {(bio || prof) && (
        <div className="grid md:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2 gap-2">
          {bio && <Block icon={UserRound} title="Quem é">{bio}</Block>}
          {prof?.main_pain && <Block icon={Flame} title="Dor principal" accent="text-gold-bright">{prof.main_pain}</Block>}
          {prof?.objection && (
            <Block icon={ShieldAlert} title="Objeção" accent="text-semantic-red">
              <p>{prof.objection}</p>
              {(p.objectionCategory || p.objectionSeverity) && (
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {p.objectionCategory && <span className="chip chip-muted !text-[10.5px]">{OBJECTION_LABEL[p.objectionCategory]}</span>}
                  {p.objectionSeverity && (
                    <span className={clsx('chip !text-[10.5px]', SEVERITY_CHIP[p.objectionSeverity])}>{SEVERITY_LABEL[p.objectionSeverity]}</span>
                  )}
                </div>
              )}
            </Block>
          )}
          {prof?.praise && (
            <Block icon={Heart} title="O que gostou" accent="text-semantic-green">
              <p>{prof.praise}</p>
              {p.praiseCategory && (
                <div className="mt-2"><span className="chip chip-green !text-[10.5px]">{PRAISE_LABEL[p.praiseCategory]}</span></div>
              )}
            </Block>
          )}
          {prof?.change_mind && <Block icon={Repeat2} title="Mudaria de ideia se…" accent="text-brand-bright">{prof.change_mind}</Block>}
          {prof && prof.tech_level > 0 && (
            <Block icon={Cpu} title="Intimidade com tecnologia">
              <div className="flex items-center gap-2.5">
                <div className="flex gap-1">
                  {[1, 2, 3, 4, 5].map((i) => (
                    <span key={i} className={clsx('w-2 h-2 rounded-full', i <= prof.tech_level ? 'bg-brand-bright' : 'bg-surface-4')} />
                  ))}
                </div>
                <span className="text-[12px] text-creme-mute">{TECH_LABEL[Math.min(5, Math.max(1, prof.tech_level))]}</span>
              </div>
            </Block>
          )}
        </div>
      )}
    </div>
  );
}
