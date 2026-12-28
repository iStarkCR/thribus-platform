/**
 * Badge de roteamento por resposta — quando o Cortex Brain está em modo AUTO, a
 * ponte grava em cortex_usage o tier/reason que o router escolheu. Aqui mostramos
 * isso embaixo da resposta: "roteado: opus · high — sinal pesado".
 *
 * Em modo manual (modelo fixo) não há roteamento → tier vem nulo → não renderiza.
 * Exceção: resposta do GPT mostra quem respondeu, e resposta trocada por limite do plano
 * mostra também no lugar de quem.
 */
import { Route } from 'lucide-react';
import { brainOf, effortIndex, isGptModel, EFFORT_LEVELS, SOLO_EFFORT_LEVELS, type CortexEffort, type CortexModel, type RoutingInfo } from '@/services/cortexBrain';
import type { EngineSwap } from '@/services/collaboratorChat';

const effortApplies = (m: string) => /opus|fable/.test(m);

function untilLabel(iso: string): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString('pt-BR', { weekday: 'short' })}, ${time}`;
}

export function RoutingBadge({ info, swap }: { info?: RoutingInfo; swap?: EngineSwap }) {
  const by = swap ?? (info && isGptModel(info.model) ? info : null);
  if (by) {
    const gpt = isGptModel(by.model);
    const levels = gpt ? SOLO_EFFORT_LEVELS : EFFORT_LEVELS;
    const effort = by.effort ? ` · ${levels[effortIndex(by.effort as CortexEffort, levels)].label.toLowerCase()}` : '';
    const brain = brainOf(by.model as CortexModel);
    return (
      <div className="mt-1 text-[10.5px] text-creme-faint">
        respondido por <span className="font-semibold text-creme-mute">{gpt ? brain.name : `Claude ${brain.short}`}{effort}</span>
        {swap && <> no lugar do {swap.from === 'gpt' ? 'GPT' : 'Claude'}, sem limite{swap.until ? ` até ${untilLabel(swap.until)}` : ''}</>}
      </div>
    );
  }
  if (!info || !info.tier) return null;
  const effort = info.effort && effortApplies(info.model) ? ` · ${info.effort === 'ultra' ? 'ultracode' : info.effort}` : '';
  return (
    <div className="mt-1 inline-flex items-center gap-1 text-[10.5px] text-creme-faint">
      <Route size={10} className="text-brand-bright/70 shrink-0" />
      <span>
        roteado: <span className="font-semibold text-creme-mute">{info.model}{effort}</span>
        {info.reason ? <> — {info.reason}</> : null}
      </span>
    </div>
  );
}
