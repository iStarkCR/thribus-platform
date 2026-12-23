/**
 * Limites de um plano (janela de 5h + semanal), Claude ou ChatGPT. A ponte lê do
 * provedor e grava em cortex_brain_limits; aqui mostramos o usado de cada janela com o
 * horário de renovação. `LimitsInline` vai no badge; `PlanLimits` no popover.
 */
import type { BrainLimits } from '@/services/cortexBrain';

// Mesmo formato do /usage do Claude: "Renova 23:00" (hoje) ou "Renova qua., 02:00".
function renova(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const time = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === new Date().toDateString()) return `Renova ${time}`;
  const wd = d.toLocaleDateString('pt-BR', { weekday: 'short' }); // "qua."
  return `Renova ${wd}, ${time}`;
}

const pctOf = (u: number | null) => (u == null ? 0 : Math.round(u * 100));
const toneOf = (u: number | null, status: string | null) => {
  if (status && status !== 'allowed') return 'text-semantic-red';
  const p = pctOf(u);
  return p >= 90 ? 'text-semantic-red' : p >= 70 ? 'text-amber-400' : 'text-creme-mute';
};
const barOf = (u: number | null, status: string | null) => {
  if (status && status !== 'allowed') return 'bg-red-400';
  const p = pctOf(u);
  return p >= 90 ? 'bg-red-400' : p >= 70 ? 'bg-amber-400' : 'bg-brand';
};

function LimitRow({ label, util, reset, status }: { label: string; util: number | null; reset: string | null; status: string | null }) {
  const p = pctOf(util);
  const blocked = !!status && status !== 'allowed';
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-[12px] mb-1">
        <span className="text-creme-mute truncate">{label}</span>
        <span className="shrink-0 text-creme-faint">
          {reset && <span>{renova(reset)} </span>}
          <span className={`font-mono font-semibold ${blocked ? 'text-semantic-red' : 'text-creme-dim'}`}>{blocked ? 'esgotado' : `${p}%`}</span>
        </span>
      </div>
      <div className="h-1.5 rounded-full bg-surface-3 overflow-hidden">
        <div className={`h-full rounded-full transition-all ${barOf(util, status)}`} style={{ width: `${Math.max(p, 2)}%` }} />
      </div>
    </div>
  );
}

export const hasLimits = (lim: BrainLimits | null | undefined): lim is BrainLimits =>
  !!lim && (lim.fiveHUtil != null || lim.sevenDUtil != null);

// Em tela menor a semana só aparece quando já pesa; o popover sempre mostra as duas.
export function LimitsInline({ limits }: { limits: BrainLimits }) {
  const weekMatters = pctOf(limits.sevenDUtil) >= 70 || (!!limits.sevenDStatus && limits.sevenDStatus !== 'allowed');
  return (
    <span className="font-mono text-[12px] whitespace-nowrap">
      <span className={toneOf(limits.fiveHUtil, limits.fiveHStatus)}>5h {pctOf(limits.fiveHUtil)}%</span>
      <span className={weekMatters ? undefined : 'hidden 2xl:inline'}>
        <span className="text-creme-faint"> · </span>
        <span className={toneOf(limits.sevenDUtil, limits.sevenDStatus)}>sem {pctOf(limits.sevenDUtil)}%</span>
      </span>
    </span>
  );
}

export function PlanLimits({ limits, note }: { limits: BrainLimits; note: string }) {
  return (
    <div className="space-y-2.5">
      <LimitRow label="Limite de 5 horas" util={limits.fiveHUtil} reset={limits.fiveHReset} status={limits.fiveHStatus} />
      <LimitRow label="Semanal · todos os modelos" util={limits.sevenDUtil} reset={limits.sevenDReset} status={limits.sevenDStatus} />
      <p className="text-[10.5px] text-creme-faint/80 leading-snug">{note}</p>
    </div>
  );
}
