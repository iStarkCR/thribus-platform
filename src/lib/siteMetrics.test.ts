import { describe, expect, it } from 'vitest';
import { buildBuckets, change, niceMax, rate, sourceLabel, toDayRange } from './siteMetrics';
import type { DateRange } from './dateRanges';

const at = (s: string) => new Date(`${s}T14:00:00`);
const NOW = at('2026-12-22');
const range = (key: DateRange['key'], from: Date, to: Date | null = null): DateRange => ({ key, label: '', from, to });

describe('toDayRange', () => {
  it('conta hoje nos últimos N dias e compara com janela do mesmo tamanho', () => {
    expect(toDayRange(range('7d', at('2026-12-15')), NOW)).toEqual({ from: '2026-12-16', to: '2026-12-22' });
    expect(toDayRange(range('7d', at('2026-12-08'), at('2026-12-15')), NOW)).toEqual({ from: '2026-12-09', to: '2026-12-15' });
  });

  it('fecha o mês passado no último dia dele', () => {
    const r = range('lastMonth', new Date(2026, 10, 1), new Date(2026, 11, 1));
    expect(toDayRange(r, NOW)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
  });
});

describe('buildBuckets', () => {
  const daily = [
    { day: '2026-12-20', visits: 3, leads: 1 },
    { day: '2026-12-22', visits: 5, leads: 2 },
  ];

  it('preenche dia sem visita com zero', () => {
    const b = buildBuckets(daily, { from: '2026-12-20', to: '2026-12-22' });
    expect(b.map((x) => x.visits)).toEqual([3, 0, 5]);
  });

  it('agrupa período longo sem perder contagem', () => {
    const b = buildBuckets(daily, { from: '2026-01-01', to: '2026-12-22' });
    expect(b.length).toBeLessThanOrEqual(31);
    expect(b.reduce((s, x) => s + x.visits, 0)).toBe(8);
    expect(b[b.length - 1].end).toBe('2026-12-22');
  });

  it('começa no primeiro dado em "todo período"', () => {
    expect(buildBuckets(daily, { from: '1969-12-31', to: '2026-12-22' })[0].day).toBe('2026-12-20');
    expect(buildBuckets([], { from: '1969-12-31', to: '2026-12-22' })).toEqual([]);
  });
});

describe('formatação', () => {
  it('arredonda o eixo pra cima em número par', () => {
    for (const [v, max] of [[0, 4], [3, 4], [7, 8], [9, 10], [12, 20], [35, 40], [101, 200], [999, 1000]]) {
      expect(niceMax(v)).toBe(max);
    }
  });

  it('não inventa taxa nem variação sem base', () => {
    expect(rate(0, 0)).toBe('—');
    expect(rate(1, 3)).toBe('33,3%');
    expect(change(5, 0)).toBeNull();
    expect(change(15, 10)).toBe(50);
  });

  it('nomeia a origem', () => {
    expect(sourceLabel('google_ads')).toBe('Google (anúncio)');
    expect(sourceLabel('direto')).toBe('Acesso direto');
  });
});
