/** Aparência do título de uma conversa: cor do nome e tamanho da letra. */
import type { CSSProperties } from 'react';

export type TitleSize = 'lg' | 'xl';

export const TITLE_COLORS = [
  '#6B8F5E', '#22c55e', '#14b8a6', '#06b6d4', '#3b82f6', '#8b5cf6',
  '#ec4899', '#ef4444', '#f97316', '#f59e0b', '#facc15', '#64748b',
];

export const TITLE_SIZES: { value: TitleSize | null; label: string; sample: string }[] = [
  { value: null, label: 'Normal', sample: 'text-[14px]' },
  { value: 'lg', label: 'Grande', sample: 'text-[18px]' },
  { value: 'xl', label: 'Enorme', sample: 'text-[22px]' },
];

// Letra maior cabe menos na lateral: em vez de cortar, quebra em duas linhas.
export const LIST_TITLE_CLASS: Record<TitleSize | 'md', string> = {
  md: 'text-[16px] truncate',
  lg: 'text-[18.5px] leading-snug line-clamp-2 break-words',
  xl: 'text-[21.5px] leading-snug line-clamp-2 break-words',
};

export const HEADER_TITLE_CLASS: Record<TitleSize | 'md', string> = {
  md: 'text-[16px] md:text-[18px]',
  lg: 'text-[18px] md:text-[21px]',
  xl: 'text-[20px] md:text-[24px]',
};

/** Mantém o matiz e limita a luminosidade por tema: cor escura some no fundo escuro, e clara no claro. */
export function titleColorStyle(color: string | null): CSSProperties | undefined {
  return color ? { color: `oklch(from ${color} clamp(var(--title-l-min), l, var(--title-l-max)) c h)` } : undefined;
}
