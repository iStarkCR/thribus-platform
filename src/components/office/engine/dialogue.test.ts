import { describe, expect, it } from 'vitest';
import {
  DESK_TOPIC_LINES,
  GAME_LINES,
  GENERIC_THREADS,
  POOL_LINES,
  ROOFTOP_LINES,
  ROOFTOP_THREADS,
  SERVER_LINES,
  SOLO_LINES,
  STUDIO_LINES,
  TOPIC_THREADS,
  TRAINING_MEMBER_LINES,
  TRAINING_OPEN_LINES,
  dialogue,
} from './dialogue';
import type { Persona, Rng, SectorTopic, SoloPlace } from './types';

function mulberry32(seed: number): Rng {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** rng fixo que percorre todos os índices de listas de até `n` itens. */
const fixed = (i: number, n: number): Rng => () => (i + 0.5) / n;
/** Saídas de todas as variações de uma fala de trabalho. */
function allVariants(fn: (rng: Rng) => string): string[] {
  const out = new Set<string>();
  for (let i = 0; i < 60; i++) out.add(fn(fixed(i, 60)));
  return [...out];
}

const EMOJI = /\p{Extended_Pictographic}/u;
const LONG_NAME = 'Alessandra';
const TITLE = 'Revisar a proposta comercial do trimestre com o time';
const TOPICS = Object.keys(TOPIC_THREADS) as Array<keyof typeof TOPIC_THREADS>;
const PLACES = Object.keys(SOLO_LINES) as SoloPlace[];

const persona = (name: string, topic: SectorTopic): Persona => ({ id: name.toLowerCase(), name, role: '', topic });

const allThreads = (): string[][] => [
  ...GENERIC_THREADS.map((t) => [...t]),
  ...TOPICS.flatMap((k) => TOPIC_THREADS[k].map((t) => [...t])),
  ...ROOFTOP_THREADS.map((t) => [...t]),
];

const workLines = (): string[] => [
  ...allVariants((r) => dialogue.delegate(LONG_NAME, TITLE, r)),
  ...allVariants((r) => dialogue.acceptDelegation(LONG_NAME, r)),
  ...allVariants((r) => dialogue.handoff(LONG_NAME, TITLE, r)),
  ...allVariants((r) => dialogue.thanksHandoff(LONG_NAME, r)),
  ...allVariants((r) => dialogue.escalate(LONG_NAME, TITLE, r)),
  ...allVariants((r) => dialogue.reassure(LONG_NAME, r)),
  ...allVariants((r) => dialogue.done(TITLE, r)),
  ...allVariants((r) => dialogue.started(TITLE, r)),
  ...allVariants((r) => dialogue.waiting(TITLE, r)),
  ...allVariants((r) => dialogue.working(TITLE, r)),
  ...allVariants((r) => dialogue.kickoffOpen(TITLE, r)),
  ...allVariants((r) => dialogue.kickoffMember(TITLE, r)),
  ...[0, 1, 2, 7].flatMap((n) => [0, 1, 4].flatMap((o) => allVariants((r) => dialogue.ceoReport(LONG_NAME, n, o, r)))),
  ...allVariants((r) => dialogue.ceoReply(r)),
  ...roomLines(),
];

/** Falas das salas novas (todas as variações). */
const roomLines = (): string[] => [
  ...allVariants((r) => dialogue.poolLine(r)),
  ...allVariants((r) => dialogue.gameLine(r)),
  ...allVariants((r) => dialogue.trainingOpen(r)),
  ...allVariants((r) => dialogue.trainingMember(r)),
  ...allVariants((r) => dialogue.studioLine(r)),
  ...allVariants((r) => dialogue.serverLine(null, r)),
  ...allVariants((r) => dialogue.serverLine('Banco de dados', r)),
  ...allVariants((r) => dialogue.maintenanceLine('Banco de dados', r)),
];

describe('banco de conversas', () => {
  it('tem volume mínimo', () => {
    expect(GENERIC_THREADS.length).toBeGreaterThanOrEqual(30);
    for (const k of TOPICS) expect(TOPIC_THREADS[k].length, k).toBeGreaterThanOrEqual(6);
    expect(GENERIC_THREADS.length + TOPICS.reduce((s, k) => s + TOPIC_THREADS[k].length, 0)).toBeGreaterThanOrEqual(40);
  });

  it('threads com 3 a 6 falas e placeholders do lado certo', () => {
    for (const t of allThreads()) {
      expect(t.length, t[0]).toBeGreaterThanOrEqual(3);
      expect(t.length, t[0]).toBeLessThanOrEqual(6);
      t.forEach((line, i) => {
        // Fala par é de quem puxou o assunto (chama o colega = {b}); ímpar, o inverso.
        if (i % 2 === 0) expect(line, line).not.toContain('{a}');
        else expect(line, line).not.toContain('{b}');
        expect(line.replace(/\{[ab]\}/g, ''), line).not.toMatch(/[{}]/);
      });
    }
  });

  it('falas curtas (≤ 72 com nomes longos)', () => {
    for (const t of allThreads()) {
      for (const line of t) {
        expect(line.replace(/\{[ab]\}/g, LONG_NAME).length, line).toBeLessThanOrEqual(72);
      }
    }
    for (const p of PLACES) for (const s of SOLO_LINES[p]) expect(s.length, s).toBeLessThanOrEqual(72);
    for (const k of TOPICS) for (const s of DESK_TOPIC_LINES[k]) expect(s.length, s).toBeLessThanOrEqual(72);
    for (const s of ROOFTOP_LINES) expect(s.length, s).toBeLessThanOrEqual(72);
  });

  it('nenhuma string com emoji', () => {
    const all = [
      ...allThreads().flat(),
      ...PLACES.flatMap((p) => [...SOLO_LINES[p]]),
      ...TOPICS.flatMap((k) => [...DESK_TOPIC_LINES[k]]),
      ...ROOFTOP_LINES,
      ...workLines(),
    ];
    for (const s of all) expect(EMOJI.test(s), s).toBe(false);
  });
});

describe('topicFor', () => {
  it.each([
    ['Gestão', 'COO', 'management'],
    ['Tecnologia · Operações', 'Engenharia · Dev', 'tech'],
    ['Suporte', 'Analista', 'support'],
    ['Receita · Crescimento', 'SDR', 'revenue'],
    ['Cliente · Atendimento', 'Customer Success', 'client'],
    ['Governança', 'Jurídico', 'governance'],
    ['Conteúdo MKT', 'Conteúdo MKT', 'marketing'],
    ['Equipe geral', 'Assistente', 'general'],
  ] as const)('%s / %s → %s', (sector, role, topic) => {
    expect(dialogue.topicFor(sector, role)).toBe(topic);
  });

  it('cai para o cargo quando o setor não diz nada', () => {
    expect(dialogue.topicFor('Equipe geral', 'Analista de BI')).toBe('tech');
    expect(dialogue.topicFor('', 'Designer')).toBe('marketing');
    expect(dialogue.topicFor('Núcleo', 'Atendimento ao cliente')).toBe('client');
  });

  it('siglas curtas não casam dentro de palavras', () => {
    expect(dialogue.topicFor('Ambiente', 'Bianca')).toBe('general');
    expect(dialogue.topicFor('Ações', 'Pessoas')).toBe('general');
  });

  it('ignora acentos e caixa', () => {
    expect(dialogue.topicFor('SEGURANÇA', '')).toBe('tech');
    expect(dialogue.topicFor('jurídico', '')).toBe('governance');
    expect(dialogue.topicFor('Análise', '')).toBe('support');
  });
});

describe('smallTalk', () => {
  const ana = persona('Zuleica Souza', 'tech');
  const beto = persona('Xavier Lima', 'revenue');

  it('3 a 6 falas alternadas começando pelo speaker 0, com nomes trocados', () => {
    const rng = mulberry32(42);
    for (let i = 0; i < 300; i++) {
      const lines = dialogue.smallTalk(ana, beto, rng);
      expect(lines.length).toBeGreaterThanOrEqual(3);
      expect(lines.length).toBeLessThanOrEqual(6);
      lines.forEach((l, j) => {
        expect(l.speaker).toBe(j % 2);
        expect(l.text).not.toMatch(/[{}]/);
      });
      for (const l of lines) {
        if (l.text.includes('Zuleica')) expect(l.speaker).toBe(1);
        if (l.text.includes('Xavier')) expect(l.speaker).toBe(0);
      }
    }
  });

  it('distribui entre tópico de a, tópico de b e genéricas', () => {
    const firstOf = (bank: ReadonlyArray<readonly string[]>): Set<string> => new Set(bank.map((t) => t[0].replace(/\{b\}/g, 'Xavier')));
    const techFirst = firstOf(TOPIC_THREADS.tech);
    const revFirst = firstOf(TOPIC_THREADS.revenue);
    const rng = mulberry32(7);
    let tech = 0;
    let rev = 0;
    const N = 4000;
    for (let i = 0; i < N; i++) {
      const first = dialogue.smallTalk(ana, beto, rng)[0].text;
      if (techFirst.has(first)) tech++;
      else if (revFirst.has(first)) rev++;
    }
    expect(tech / N).toBeGreaterThan(0.4);
    expect(tech / N).toBeLessThan(0.5);
    expect(rev / N).toBeGreaterThan(0.16);
    expect(rev / N).toBeLessThan(0.24);
  });

  it('persona general usa só genéricas', () => {
    const genericFirst = new Set(GENERIC_THREADS.map((t) => t[0].replace(/\{b\}/g, 'Gil')));
    const gil = persona('Gil', 'general');
    const rng = mulberry32(3);
    for (let i = 0; i < 200; i++) {
      expect(genericFirst.has(dialogue.smallTalk(gil, gil, rng)[0].text)).toBe(true);
    }
  });

  it('é determinístico com rng semeado', () => {
    const run = (seed: number) => {
      const rng = mulberry32(seed);
      return Array.from({ length: 20 }, () => dialogue.smallTalk(ana, beto, rng));
    };
    expect(run(123)).toEqual(run(123));
    expect(run(123)).not.toEqual(run(124));
  });
});

describe('soloLine', () => {
  it('retorna null em ~35% das vezes e frases curtas no resto', () => {
    const p = persona('Caio', 'support');
    const rng = mulberry32(99);
    let nulls = 0;
    const N = 3000;
    for (let i = 0; i < N; i++) {
      const place = PLACES[i % PLACES.length];
      const s = dialogue.soloLine(p, place, rng);
      if (s === null) nulls++;
      else {
        expect(s.length).toBeGreaterThan(0);
        expect(s.length).toBeLessThanOrEqual(72);
      }
    }
    expect(nulls / N).toBeGreaterThan(0.3);
    expect(nulls / N).toBeLessThan(0.4);
  });

  it('na mesa mistura frases do tópico', () => {
    const p = persona('Caio', 'support');
    const rng = mulberry32(5);
    const seen = new Set<string>();
    for (let i = 0; i < 300; i++) {
      const s = dialogue.soloLine(p, 'desk', rng);
      if (s) seen.add(s);
    }
    expect(DESK_TOPIC_LINES.support.some((s) => seen.has(s))).toBe(true);
    expect(SOLO_LINES.desk.some((s) => seen.has(s))).toBe(true);
  });

  it('é determinístico com rng semeado', () => {
    const p = persona('Caio', 'tech');
    const run = (seed: number) => {
      const rng = mulberry32(seed);
      return PLACES.map((place) => dialogue.soloLine(p, place, rng));
    };
    expect(run(8)).toEqual(run(8));
  });
});

describe('falas de trabalho', () => {
  const withTitle: Array<[string, (r: Rng) => string]> = [
    ['delegate', (r) => dialogue.delegate('Ana Souza', TITLE, r)],
    ['handoff', (r) => dialogue.handoff('Ana Souza', TITLE, r)],
    ['escalate', (r) => dialogue.escalate('Ana Souza', TITLE, r)],
    ['done', (r) => dialogue.done(TITLE, r)],
    ['started', (r) => dialogue.started(TITLE, r)],
    ['waiting', (r) => dialogue.waiting(TITLE, r)],
    ['working', (r) => dialogue.working(TITLE, r)],
    ['kickoffOpen', (r) => dialogue.kickoffOpen(TITLE, r)],
    ['kickoffMember', (r) => dialogue.kickoffMember(TITLE, r)],
  ];

  it.each(withTitle)('%s contém o título, tem 3 a 5 variações e respeita o tamanho', (_name, fn) => {
    const variants = allVariants(fn);
    expect(variants.length).toBeGreaterThanOrEqual(3);
    expect(variants.length).toBeLessThanOrEqual(5);
    for (const v of variants) {
      expect(v).toContain(TITLE);
      expect(v.length).toBeLessThanOrEqual(72 + TITLE.length);
    }
  });

  const withName: Array<[string, (r: Rng) => string]> = [
    ['delegate', (r) => dialogue.delegate('Ana Souza', TITLE, r)],
    ['acceptDelegation', (r) => dialogue.acceptDelegation('Ana Souza', r)],
    ['handoff', (r) => dialogue.handoff('Ana Souza', TITLE, r)],
    ['thanksHandoff', (r) => dialogue.thanksHandoff('Ana Souza', r)],
    ['escalate', (r) => dialogue.escalate('Ana Souza', TITLE, r)],
    ['reassure', (r) => dialogue.reassure('Ana Souza', r)],
  ];

  it.each(withName)('%s chama a pessoa pelo primeiro nome', (_name, fn) => {
    const variants = allVariants(fn);
    expect(variants.length).toBeGreaterThanOrEqual(3);
    for (const v of variants) {
      expect(v).toContain('Ana');
      expect(v).not.toContain('Souza');
      expect(v.replace(TITLE, '').length).toBeLessThanOrEqual(72);
    }
  });

  it('ceoReport trata zero, singular e plural', () => {
    const one = allVariants((r) => dialogue.ceoReport('Charles Andrade', 1, 1, r));
    for (const s of one) {
      expect(s.startsWith('Charles,')).toBe(true);
      expect(s).toContain('1 demanda');
      expect(s).not.toContain('1 demandas');
      expect(s).not.toMatch(/Seguem 1 /);
    }

    const many = allVariants((r) => dialogue.ceoReport('Charles', 5, 3, r));
    for (const s of many) {
      expect(s).toContain('5 demandas');
      expect(s).toContain('3 em andamento');
    }

    const zero = allVariants((r) => dialogue.ceoReport('Charles', 0, 0, r));
    for (const s of zero) {
      expect(s).toContain('Charles');
      expect(s).not.toMatch(/\b0\b/);
    }

    const zeroDone = allVariants((r) => dialogue.ceoReport('Charles', 0, 2, r));
    for (const s of zeroDone) {
      expect(s).toContain('2 em andamento');
      expect(s).not.toMatch(/\b0\b/);
    }

    for (const s of [...one, ...many, ...zero, ...zeroDone]) expect(s.length).toBeLessThanOrEqual(72);
  });

  it('ceoReply tem variações curtas', () => {
    const v = allVariants((r) => dialogue.ceoReply(r));
    expect(v.length).toBeGreaterThanOrEqual(3);
    for (const s of v) expect(s.length).toBeLessThanOrEqual(72);
  });

  it('é determinístico com rng semeado', () => {
    const run = (seed: number) => {
      const rng = mulberry32(seed);
      return [
        dialogue.delegate('Ana', TITLE, rng),
        dialogue.done(TITLE, rng),
        dialogue.ceoReport('Charles', 3, 2, rng),
        dialogue.ceoReply(rng),
      ];
    };
    expect(run(11)).toEqual(run(11));
  });
});

describe('falas das salas novas', () => {
  const banks: Array<[string, readonly string[], (r: Rng) => string]> = [
    ['poolLine', POOL_LINES, (r) => dialogue.poolLine(r)],
    ['gameLine', GAME_LINES, (r) => dialogue.gameLine(r)],
    ['trainingOpen', TRAINING_OPEN_LINES, (r) => dialogue.trainingOpen(r)],
    ['trainingMember', TRAINING_MEMBER_LINES, (r) => dialogue.trainingMember(r)],
    ['studioLine', STUDIO_LINES, (r) => dialogue.studioLine(r)],
    ['serverLine', SERVER_LINES, (r) => dialogue.serverLine(null, r)],
  ];

  it.each(banks)('%s: ≥ 5 variações curtas, todas alcançáveis, sem placeholder', (_name, bank, fn) => {
    expect(bank.length).toBeGreaterThanOrEqual(5);
    const variants = allVariants(fn);
    expect(new Set(variants)).toEqual(new Set(bank));
    for (const s of bank) {
      expect(s.length, s).toBeLessThanOrEqual(72);
      expect(s, s).not.toMatch(/[{}]|null|undefined/);
    }
  });

  it('serverLine cita o sistema com problema; vazio/espaços = rotina', () => {
    const withC = allVariants((r) => dialogue.serverLine('Integrações de pagamento', r));
    expect(withC.length).toBeGreaterThanOrEqual(3);
    for (const s of withC) {
      expect(s).toContain('Integrações de pagamento');
      expect(s.replace('Integrações de pagamento', '').length).toBeLessThanOrEqual(72);
    }
    const routine = new Set(SERVER_LINES);
    for (const c of [null, '', '   ']) {
      for (const s of allVariants((r) => dialogue.serverLine(c, r))) expect(routine.has(s), s).toBe(true);
    }
  });

  it('poolLine é de quem acabou de tacar: não anuncia a próxima tacada nem reage à do outro', () => {
    for (const s of POOL_LINES) expect(s, s).not.toMatch(/\b(vou|vai)\b|pra mim|boa tacada/i);
  });

  it('maintenanceLine cita o sistema em tom calmo (nenhuma fala de incidente); vazio/espaços = rotina', () => {
    const c = 'Integrações de pagamento';
    const withC = allVariants((r) => dialogue.maintenanceLine(c, r));
    expect(withC.length).toBeGreaterThanOrEqual(3);
    const incident = new Set(allVariants((r) => dialogue.serverLine(c, r)));
    for (const s of withC) {
      expect(s).toContain(c);
      expect(s).toMatch(/manutenção/i);
      expect(s).not.toMatch(/alerta|fora do normal|investigando/i);
      expect(incident.has(s), s).toBe(false);
      expect(s.replace(c, '').length).toBeLessThanOrEqual(72);
    }
    const routine = new Set(SERVER_LINES);
    for (const e of ['', '   ']) {
      for (const s of allVariants((r) => dialogue.maintenanceLine(e, r))) expect(routine.has(s), s).toBe(true);
    }
  });

  it('é determinístico com rng semeado', () => {
    const run = (seed: number) => {
      const rng = mulberry32(seed);
      return [
        dialogue.poolLine(rng),
        dialogue.gameLine(rng),
        dialogue.trainingOpen(rng),
        dialogue.trainingMember(rng),
        dialogue.studioLine(rng),
        dialogue.serverLine('API', rng),
        dialogue.serverLine(null, rng),
        dialogue.maintenanceLine('API', rng),
      ];
    };
    expect(run(21)).toEqual(run(21));
  });
});

describe('falas da laje', () => {
  const ana = persona('Zuleica Souza', 'tech');
  const beto = persona('Xavier Lima', 'revenue');
  const roofFirst = new Set(ROOFTOP_THREADS.map((t) => t[0].replace(/\{b\}/g, 'Xavier')));

  it('banco com volume mínimo, só PT-BR sem placeholder solto e sem nome de colaborador fixo', () => {
    expect(ROOFTOP_LINES.length).toBeGreaterThanOrEqual(6);
    expect(ROOFTOP_THREADS.length).toBeGreaterThanOrEqual(6);
    for (const s of [...ROOFTOP_LINES, ...ROOFTOP_THREADS.flat()]) {
      expect(s, s).not.toMatch(/null|undefined/);
      expect(s, s).not.toMatch(/Bukowiski|Atena|Ogilvy/);
    }
    for (const s of ROOFTOP_LINES) expect(s, s).not.toMatch(/[{}]/);
  });

  it('rooftopLine: null em ~35% das vezes; o resto vem do banco da laje', () => {
    const rng = mulberry32(17);
    const bank = new Set(ROOFTOP_LINES);
    let nulls = 0;
    const N = 3000;
    for (let i = 0; i < N; i++) {
      const s = dialogue.rooftopLine(rng);
      if (s === null) nulls++;
      else expect(bank.has(s), s).toBe(true);
    }
    expect(nulls / N).toBeGreaterThan(0.3);
    expect(nulls / N).toBeLessThan(0.4);
  });

  it('rooftopTalk: falas alternadas com nomes trocados; ~40% assunto da laje, resto papo normal', () => {
    const rng = mulberry32(29);
    let roof = 0;
    const N = 3000;
    for (let i = 0; i < N; i++) {
      const lines = dialogue.rooftopTalk(ana, beto, rng);
      expect(lines.length).toBeGreaterThanOrEqual(3);
      expect(lines.length).toBeLessThanOrEqual(6);
      lines.forEach((l, j) => {
        expect(l.speaker).toBe(j % 2);
        expect(l.text).not.toMatch(/[{}]/);
        expect(l.text.length, l.text).toBeLessThanOrEqual(72);
      });
      for (const l of lines) {
        if (l.text.includes('Zuleica')) expect(l.speaker).toBe(1);
        if (l.text.includes('Xavier')) expect(l.speaker).toBe(0);
      }
      if (roofFirst.has(lines[0].text)) roof++;
    }
    expect(roof / N).toBeGreaterThan(0.34);
    expect(roof / N).toBeLessThan(0.46);
  });

  it('é determinístico com rng semeado', () => {
    const run = (seed: number) => {
      const rng = mulberry32(seed);
      return Array.from({ length: 12 }, () => [dialogue.rooftopLine(rng), dialogue.rooftopTalk(ana, beto, rng)]);
    };
    expect(run(31)).toEqual(run(31));
    expect(run(31)).not.toEqual(run(32));
  });
});
