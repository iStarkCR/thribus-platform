import { describe, it, expect } from 'vitest';
import {
  allocateCounts,
  buildSlots,
  defaultPanelConfig,
  estimateRun,
  mulberry32,
  newSeed,
  summarizeSlots,
} from './ideaSimSlots';
import { PREDISPOSITIONS, UF_REGION } from '@/lib/ideaSimModel';
import type { Harshness, IdeaBrief, PanelConfig, PanelSegment, PersonaSlot } from '@/lib/ideaSimModel';

const SEGMENTS: PanelSegment[] = [
  {
    key: 'dono-pme-servicos', label: 'Donos de PME de serviços', kind: 'b2b', share: 0.5,
    description: 'Pequenos negócios de serviços', occupations: ['Dono de oficina mecânica', 'Sócio de agência', 'Dono de salão de beleza'],
  },
  {
    key: 'classe-media-urbana', label: 'Classe média urbana', kind: 'b2c', share: 0.3,
    description: 'Assalariados de capitais', occupations: ['Analista financeiro', 'Professor', 'Vendedor'],
  },
  {
    key: 'autonomos', label: 'Autônomos', kind: 'b2c', share: 0.2,
    description: 'Trabalham por conta própria', occupations: ['Motorista de aplicativo', 'Eletricista', 'Confeiteira'],
  },
];

function config(overrides: Partial<PanelConfig> = {}): PanelConfig {
  return {
    persona_count: 200,
    audience: 'misto',
    regions: null,
    ufs: null,
    age_min: 18,
    age_max: 70,
    harshness: 'realista',
    segments: SEGMENTS,
    seed: 42,
    ...overrides,
  };
}

function brief(region: string): IdeaBrief {
  return {
    title: 'Ideia', one_liner: '', problem: '', solution: '', target_audience: '', business_model: '',
    price_brl: null, price_unit: null, differentials: [], competitors: [], assumptions: [], region,
  };
}

const countOf = <T,>(items: T[], value: T) => items.filter((x) => x === value).length;

describe('mulberry32', () => {
  it('é determinístico e fica em [0, 1)', () => {
    const a = mulberry32(123);
    const b = mulberry32(123);
    const xs = Array.from({ length: 1000 }, () => a());
    expect(xs).toEqual(Array.from({ length: 1000 }, () => b()));
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
    expect(mulberry32(124)()).not.toBe(xs[0]);
  });

  it('newSeed devolve inteiro positivo', () => {
    const s = newSeed();
    expect(Number.isInteger(s)).toBe(true);
    expect(s).toBeGreaterThan(0);
  });
});

describe('allocateCounts', () => {
  it('maiores restos com soma exata', () => {
    expect(allocateCounts([0.5, 0.3, 0.2], 10)).toEqual([5, 3, 2]);
    expect(allocateCounts([1, 1, 1], 10)).toEqual([4, 3, 3]);
    expect(allocateCounts([0.12, 0.28, 0.25, 0.23, 0.12], 200)).toEqual([24, 56, 50, 46, 24]);
    for (const total of [1, 7, 13, 99, 200]) {
      expect(allocateCounts([0.37, 0.21, 0.42], total).reduce((s, c) => s + c, 0)).toBe(total);
    }
  });

  it('share > 0 recebe pelo menos 1 quando dá', () => {
    const c = allocateCounts([0.98, 0.01, 0.01], 10);
    expect(c.reduce((s, x) => s + x, 0)).toBe(10);
    expect(c.every((x) => x >= 1)).toBe(true);
    expect(allocateCounts([0.9, 0.05, 0.05], 2).reduce((s, x) => s + x, 0)).toBe(2);
  });

  it('share zero fica com zero e casos de borda', () => {
    expect(allocateCounts([0.5, 0, 0.5], 9)[1]).toBe(0);
    expect(allocateCounts([], 10)).toEqual([]);
    expect(allocateCounts([0.5, 0.5], 0)).toEqual([0, 0]);
    expect(allocateCounts([0, 0], 4)).toEqual([2, 2]);
  });
});

describe('buildSlots', () => {
  it('mesma config → mesmos slots; seed diferente → pessoas diferentes', () => {
    expect(buildSlots(config())).toEqual(buildSlots(config()));
    const a = buildSlots(config()).map((s) => s.name);
    const b = buildSlots(config({ seed: 43 })).map((s) => s.name);
    expect(a).not.toEqual(b);
  });

  it('soma = persona_count e slot_no 1..N', () => {
    for (const n of [10, 50, 137, 200]) {
      const slots = buildSlots(config({ persona_count: n }));
      expect(slots).toHaveLength(n);
      expect(slots.map((s) => s.slot_no)).toEqual(Array.from({ length: n }, (_, i) => i + 1));
    }
  });

  it('distribuição por segmento = allocateCounts das shares', () => {
    for (const n of [10, 60, 200]) {
      const slots = buildSlots(config({ persona_count: n }));
      const expected = allocateCounts(SEGMENTS.map((s) => s.share), n);
      SEGMENTS.forEach((seg, i) => {
        expect(countOf(slots.map((s) => s.segment), seg.key)).toBe(expected[i]);
        expect(slots.filter((s) => s.segment === seg.key).every((s) => s.kind === seg.kind && s.segment_label === seg.label)).toBe(true);
      });
    }
  });

  it('predisposição exata por harshness', () => {
    const mixes: Record<Harshness, number[]> = {
      amigavel: [0.25, 0.35, 0.2, 0.15, 0.05],
      realista: [0.12, 0.28, 0.25, 0.23, 0.12],
      duro: [0.05, 0.17, 0.23, 0.3, 0.25],
    };
    for (const harshness of Object.keys(mixes) as Harshness[]) {
      for (const n of [10, 200]) {
        const preds = buildSlots(config({ harshness, persona_count: n })).map((s) => s.predisposition);
        const expected = allocateCounts(mixes[harshness], n);
        PREDISPOSITIONS.forEach((p, i) => expect(countOf(preds, p)).toBe(expected[i]));
      }
    }
  });

  it('nomes únicos com 200 personas', () => {
    for (const seed of [1, 2, 3, 42, 999, 123456]) {
      const names = buildSlots(config({ seed })).map((s) => s.name);
      expect(new Set(names).size).toBe(200);
      expect(names.every((n) => n.split(' ').length >= 2)).toBe(true);
    }
  });

  it('respeita ufs e regions', () => {
    expect(buildSlots(config({ ufs: ['SP'] })).every((s) => s.uf === 'SP')).toBe(true);

    const two = buildSlots(config({ ufs: ['SP', 'RJ'], regions: ['NE'] }));
    expect(two.every((s) => s.uf === 'SP' || s.uf === 'RJ')).toBe(true);
    expect(countOf(two.map((s) => s.uf), 'SP')).toBeGreaterThan(countOf(two.map((s) => s.uf), 'RJ'));

    const ne = buildSlots(config({ regions: ['NE'] }));
    expect(ne.every((s) => UF_REGION[s.uf] === 'NE')).toBe(true);
    expect(new Set(ne.map((s) => s.uf)).size).toBeGreaterThan(5);

    const br = buildSlots(config());
    expect(new Set(br.map((s) => UF_REGION[s.uf])).size).toBe(5);
    expect(countOf(br.map((s) => s.uf), 'SP')).toBe(44);
    expect(br.every((s) => s.city.length > 0)).toBe(true);
  });

  it('idade dentro do range e b2b com 25+', () => {
    for (const seed of [1, 7, 42]) {
      const slots = buildSlots(config({ seed, age_min: 30, age_max: 45 }));
      expect(slots.every((s) => s.age >= 30 && s.age <= 45)).toBe(true);

      const wide = buildSlots(config({ seed }));
      expect(wide.every((s) => s.age >= 18 && s.age <= 70)).toBe(true);
      expect(wide.filter((s) => s.kind === 'b2b').every((s) => s.age >= 25)).toBe(true);
      expect(wide.some((s) => s.kind === 'b2c' && s.age < 25)).toBe(true);
    }
  });

  it('segmentos intercalados: primeiros 10 slots misturam segmentos', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const slots = buildSlots(config({ seed }));
      expect(new Set(slots.slice(0, 10).map((s) => s.segment)).size).toBeGreaterThan(1);
    }
    const twoSegs = buildSlots(config({ segments: SEGMENTS.slice(0, 2) }));
    for (let i = 0; i < 200; i += 10) {
      expect(new Set(twoSegs.slice(i, i + 10).map((s) => s.segment)).size).toBe(2);
    }
  });

  it('bandas coerentes com o tipo e ocupação em rodízio', () => {
    const slots = buildSlots(config());
    const b2c = slots.filter((s) => s.kind === 'b2c');
    const b2b = slots.filter((s) => s.kind === 'b2b');
    expect(b2c.every((s) => ['A', 'B', 'C', 'D/E'].includes(s.band))).toBe(true);
    expect(b2b.every((s) => ['MEI', 'Pequena', 'Média', 'Grande'].includes(s.band))).toBe(true);
    const occs = new Set(slots.filter((s) => s.segment === 'classe-media-urbana').map((s) => s.occupation.split(' ')[0].replace(/a$/, '')));
    expect(occs.size).toBeGreaterThanOrEqual(3);
    expect(slots.every((s) => s.speech.length > 0)).toBe(true);
  });

  it('ocupação flexiona com o gênero e segue pistas de idade', () => {
    const slots = buildSlots(config({
      segments: [
        { key: 'maes', label: 'Mães empreendedoras', kind: 'b2b', share: 0.5, description: 'Mulheres com negócio próprio', occupations: ['Dono de loja online'] },
        { key: 'universitarios', label: 'Universitários', kind: 'b2c', share: 0.5, description: '', occupations: ['Estudante universitário'] },
      ],
    }));
    const maes = slots.filter((s) => s.segment === 'maes');
    expect(maes.every((s) => s.occupation === 'Dona de loja online')).toBe(true);
    const students = slots.filter((s) => s.segment === 'universitarios');
    expect(students.every((s) => s.age <= 26)).toBe(true);
    expect(students.every((s) => s.occupation === 'Estudante universitário' || s.occupation === 'Estudante universitária')).toBe(true);
  });

  it('sem segmentos usa um segmento geral', () => {
    const slots = buildSlots(config({ segments: [], audience: 'b2c', persona_count: 20 }));
    expect(slots).toHaveLength(20);
    expect(slots.every((s) => s.segment === 'geral' && s.kind === 'b2c')).toBe(true);
    expect(buildSlots(config({ persona_count: 0 }))).toEqual([]);
  });
});

describe('defaultPanelConfig', () => {
  it('infere SP / Nordeste / Brasil da região da ficha', () => {
    expect(defaultPanelConfig(brief('São Paulo'), SEGMENTS, 1)).toMatchObject({ ufs: ['SP'], regions: null });
    expect(defaultPanelConfig(brief('São Paulo capital'), SEGMENTS, 1)).toMatchObject({ ufs: ['SP'], regions: null });
    expect(defaultPanelConfig(brief('Nordeste'), SEGMENTS, 1)).toMatchObject({ ufs: null, regions: ['NE'] });
    expect(defaultPanelConfig(brief('Brasil'), SEGMENTS, 1)).toMatchObject({ ufs: null, regions: null });
    expect(defaultPanelConfig(brief(''), SEGMENTS, 1)).toMatchObject({ ufs: null, regions: null });
    expect(defaultPanelConfig(null, SEGMENTS, 1)).toMatchObject({ ufs: null, regions: null });
  });

  it('não confunde nome de estado com região', () => {
    expect(defaultPanelConfig(brief('Rio Grande do Sul'), SEGMENTS, 1)).toMatchObject({ ufs: ['RS'], regions: null });
    expect(defaultPanelConfig(brief('Sul de Minas'), SEGMENTS, 1)).toMatchObject({ ufs: ['MG'], regions: null });
    expect(defaultPanelConfig(brief('Grande SP e RJ'), SEGMENTS, 1)).toMatchObject({ ufs: ['SP', 'RJ'], regions: null });
    expect(defaultPanelConfig(brief('São Paulo e Rio'), SEGMENTS, 1)).toMatchObject({ ufs: ['SP', 'RJ'], regions: null });
    expect(defaultPanelConfig(brief('Goiás e Rio Verde'), SEGMENTS, 1)).toMatchObject({ ufs: ['GO'], regions: null });
    expect(defaultPanelConfig(brief('Sul e Sudeste'), SEGMENTS, 1)).toMatchObject({ ufs: null, regions: ['SE', 'S'] });
    expect(defaultPanelConfig(brief('Nordeste, começando por Recife'), SEGMENTS, 1)).toMatchObject({ ufs: null, regions: ['NE'] });
    expect(defaultPanelConfig(brief('Belém do Pará'), SEGMENTS, 1)).toMatchObject({ ufs: ['PA'], regions: null });
    expect(defaultPanelConfig(brief('Brasil, para quem vende pela internet'), SEGMENTS, 1)).toMatchObject({ ufs: null, regions: null });
  });

  it('defaults de público, idade, tamanho e seed', () => {
    const misto = defaultPanelConfig(brief('Brasil'), SEGMENTS, 7);
    expect(misto).toMatchObject({ persona_count: 200, audience: 'misto', age_min: 18, age_max: 70, harshness: 'realista', seed: 7 });
    expect(misto.segments).toEqual(SEGMENTS);
    expect(misto.segments).not.toBe(SEGMENTS);

    const b2b = defaultPanelConfig(null, SEGMENTS.filter((s) => s.kind === 'b2b'), 7);
    expect(b2b).toMatchObject({ audience: 'b2b', age_min: 25, age_max: 65 });
    expect(defaultPanelConfig(null, SEGMENTS.filter((s) => s.kind === 'b2c'), 7).audience).toBe('b2c');
    expect(defaultPanelConfig(null, []).seed).toBeGreaterThan(0);
  });
});

describe('summarizeSlots', () => {
  it('contagens e percentuais batem com os slots', () => {
    const slots: PersonaSlot[] = buildSlots(config());
    const sum = summarizeSlots(slots);
    for (const dist of Object.values(sum)) {
      expect(dist.reduce((s, d) => s + d.count, 0)).toBe(200);
    }
    expect(sum.byPredisposition.map((d) => d.key)).toEqual(PREDISPOSITIONS);
    expect(sum.byPredisposition.map((d) => d.count)).toEqual(allocateCounts([0.12, 0.28, 0.25, 0.23, 0.12], 200));
    expect(sum.bySegment[0]).toMatchObject({ key: 'dono-pme-servicos', count: 100, pct: 50 });
    expect(sum.byKind.map((d) => d.key)).toEqual(['b2c', 'b2b']);
    expect(sum.byRegion.find((d) => d.key === 'SE')?.label).toBe('Sudeste');
    expect(summarizeSlots([]).byPredisposition.every((d) => d.count === 0 && d.pct === 0)).toBe(true);
  });
});

describe('estimateRun', () => {
  it('lotes de 10, 8 em paralelo, ~25s por onda + síntese', () => {
    expect(estimateRun(200)).toEqual({ seconds: 95, costUsd: 0.048 });
    expect(estimateRun(50).seconds).toBe(45);
    expect(estimateRun(0)).toEqual({ seconds: 0, costUsd: 0 });
  });
});
