import { describe, expect, it } from 'vitest';
import {
  claudeLimit, engineMention, engineOfModel, limitMessage, makeLimitBook, offerClaude, pauseLabel, pauseNote, redact, stripMention, swapModel, swapNote,
  wasPaused, whenLabel,
} from './engine-swap.mjs';

const T0 = Date.parse('2026-12-22T15:00:00-03:00');
const HOUR = 3600_000;
const iso = (ms) => new Date(ms).toISOString();
const clock = (t = T0) => { const c = () => c.t; c.t = t; return c; };

describe('par de modelos', () => {
  it('vai e volta no mesmo porte', () => {
    expect(['opus', 'claude-opus-5', 'fable', 'sonnet', 'haiku'].map(swapModel))
      .toEqual(['gpt-6.3-astra', 'gpt-6.3-astra', 'gpt-6.3-astra', 'gpt-6.1-terra', 'gpt-6-luna']);
    expect(['gpt-6.3-astra', 'gpt-6.1-terra', 'gpt-6-luna'].map(swapModel)).toEqual(['opus', 'sonnet', 'haiku']);
    expect(engineOfModel('gpt-6-luna')).toBe('gpt');
    expect(engineOfModel('opus')).toBe('claude');
  });
  it('modelo desconhecido não troca', () => {
    expect(swapModel('gpt-9')).toBeNull();
    expect(swapModel(undefined)).toBeNull();
  });
});

describe('claudeLimit', () => {
  it('reconhece os textos reais do CLI', () => {
    expect(claudeLimit("You've hit your session limit · resets 3pm (America/Fortaleza)")).toEqual({ scope: 'claude', resetsAt: null });
    expect(claudeLimit("You've hit your 5-hour limit · resets 3pm (America/Fortaleza) · out of usage credits")).toMatchObject({ scope: 'claude' });
    expect(claudeLimit("You've hit your weekly limit · resets Dec 24, 2am")).toMatchObject({ scope: 'claude' });
  });
  it('usa o horário e o tipo do evento', () => {
    const info = { status: 'rejected', resetsAt: T0 / 1000, rateLimitType: 'seven_day_opus' };
    expect(claudeLimit("You've hit your Opus limit · resets 3pm", info)).toEqual({ scope: 'claude:opus', resetsAt: T0 });
    expect(claudeLimit("You've hit your session limit", { status: 'allowed', resetsAt: 1 })).toEqual({ scope: 'claude', resetsAt: null });
  });
  it('sem evento, o nome do modelo no texto basta', () => {
    expect(claudeLimit("You've hit your Sonnet limit · resets 3pm").scope).toBe('claude:sonnet');
  });
  it('não confunde com outros erros', () => {
    for (const t of ['No conversation found', 'API Error: 429 server is temporarily limiting requests', "You've hit your fast limit", 'claude saiu com código 1', '', null]) {
      expect(claudeLimit(t)).toBeNull();
    }
  });
});

describe('makeLimitBook', () => {
  it('esgotado até a renovação e volta sozinho', () => {
    const now = clock();
    const b = makeLimitBook(now);
    expect(b.out('opus')).toBeNull();
    b.hit('claude', T0 + HOUR);
    expect(b.out('opus')).toMatchObject({ resetsAt: T0 + HOUR });
    expect(b.out('haiku')).toBeTruthy();
    expect(b.out('gpt-6-luna')).toBeNull();
    now.t = T0 + HOUR;
    expect(b.out('opus')).toBeNull();
  });
  it('limite de um modelo só não derruba os outros', () => {
    const b = makeLimitBook(clock());
    b.hit('claude:opus', T0 + HOUR);
    expect(b.out('claude-opus-5')).toBeTruthy();
    expect(b.out('sonnet')).toBeNull();
  });
  it('sem horário conhecido, tenta de novo em 5min', () => {
    const now = clock();
    const b = makeLimitBook(now);
    b.hit('gpt');
    expect(b.out('gpt-6-luna')).toMatchObject({ resetsAt: null });
    now.t += 300_000;
    expect(b.out('gpt-6-luna')).toBeNull();
  });
  it('a leitura do plano marca, corrige o horário e libera', () => {
    const now = clock();
    const b = makeLimitBook(now);
    const row = { overall_status: 'rejected', five_h_status: 'rejected', five_h_reset: iso(T0 + HOUR), seven_d_status: 'allowed', seven_d_reset: iso(T0 + 50 * HOUR) };
    b.sync('claude', row);
    expect(b.out('opus').resetsAt).toBe(T0 + HOUR);
    b.sync('claude', { ...row, seven_d_status: 'rejected' });
    expect(b.out('opus').resetsAt).toBe(T0 + 50 * HOUR);
    b.sync('claude', { overall_status: 'allowed' });
    expect(b.out('opus')).toBeNull();
  });
  it('leitura atrasada não apaga falha recente', () => {
    const now = clock();
    const b = makeLimitBook(now);
    b.hit('gpt', T0 + HOUR);
    b.sync('gpt', { overall_status: 'allowed' });
    expect(b.out('gpt-6-luna')).toBeTruthy();
    now.t += 300_000;
    b.sync('gpt', { overall_status: 'allowed' });
    expect(b.out('gpt-6-luna')).toBeNull();
  });
  it('plano "rejeitado" com crédito extra ligado continua utilizável', () => {
    const b = makeLimitBook(clock());
    b.sync('claude', { overall_status: 'rejected', five_h_status: 'rejected', five_h_reset: iso(T0 + HOUR) }, false);
    expect(b.out('opus')).toBeNull();
  });
});

describe('textos', () => {
  it('horário de hoje e de outro dia', () => {
    expect(whenLabel(T0 + HOUR, T0)).toMatch(/^às \d\d:\d\d$/);
    expect(whenLabel(T0 + 48 * HOUR, T0)).toMatch(/^\p{L}{3} às \d\d:\d\d$/u);
  });
  it('erro diz quem esgotou e quem também', () => {
    expect(limitMessage('claude', { resetsAt: null }, null, T0)).toBe('O limite do plano Claude esgotou. Reenvie depois da renovação.');
    expect(limitMessage('gpt', { resetsAt: T0 + HOUR }, { resetsAt: null }, T0)).toMatch(/^O limite do plano GPT esgotou \(volta às .+\)\. O do Claude também\. /);
  });
  it('troca antes de começar só avisa; no meio, passa o que foi feito', () => {
    expect(swapNote({ from: 'gpt' })).not.toMatch(/NO MEIO/);
    const n = swapNote({ from: 'claude', steps: [{ label: 'Bash', detail: 'git commit -m x' }], partial: 'Fiz a parte 1', now: T0 });
    expect(n).toMatch(/NO MEIO/);
    expect(n).toContain('- Bash: git commit -m x');
    expect(n).toContain('Fiz a parte 1');
  });
  it('muitos passos: manda os últimos e diz quantos eram', () => {
    const n = swapNote({ from: 'claude', steps: Array.from({ length: 60 }, (_, i) => ({ label: 'Read', detail: `a${i}` })) });
    expect(n).toContain('últimos 40 de 60 passos');
    expect(n).not.toContain('a19\n');
    expect(n).toContain('a59');
  });
});

describe('redact', () => {
  it('tira segredo e mantém o comando', () => {
    const fake = 'x'.repeat(24);
    expect(redact(`curl -H "Authorization: Bearer ${fake}" https://a.b/c`)).toBe('curl -H "Authorization: Bearer ***" https://a.b/c');
    expect(redact(`export API_KEY=${fake} && ls`)).toBe('export API_KEY=*** && ls');
    expect(redact(`PGPASSWORD=${fake} psql -h h`)).toBe('PGPASSWORD=*** psql -h h');
    expect(redact(`psql postgres://user:${fake}@host/db`)).toBe('psql postgres://user:***@host/db');
    expect(redact(`echo sk-${fake}`)).toBe('echo ***');
    expect(redact('git commit -m "ajusta token do layout"')).toBe('git commit -m "ajusta token do layout"');
  });
});

describe('passar pro outro motor', () => {
  it('@ só vale no começo da mensagem', () => {
    expect(['@gpt faz um banner', '  @Claude: roda', '@gpt, oi', 'fala com o @gpt', '@gpteiro oi', 'oi', null].map(engineMention))
      .toEqual(['gpt', 'claude', 'gpt', null, null, null, null]);
    expect(stripMention('@gpt, faz um banner')).toBe('faz um banner');
    expect(stripMention('manda pro @gpt')).toBe('manda pro @gpt');
  });
  it('o que falta vira cartão com o pedido inteiro à vista', () => {
    const out = offerClaude('Fiz a parte 1.\n\n```claude\nRode "x" no banco\ne confira\n```');
    const card = JSON.parse(/```confirm\n(.*)\n```/.exec(out)[1]);
    expect(out).toMatch(/^Fiz a parte 1\./);
    expect(card).toMatchObject({ action: 'Passar pro Claude', detail: 'Rode "x" no banco\ne confira', confirm: '@claude Rode "x" no banco\ne confira' });
  });
  it('Claude sem limite: não oferece o botão; sem bloco, não mexe', () => {
    expect(offerClaude('```claude\nrode x\n```', { claudeOut: true })).toBe('**Fica pro Claude, quando o limite renovar:** rode x');
    expect(offerClaude('resposta normal')).toBe('resposta normal');
    expect(offerClaude('```claude\n\n```')).toBe('');
  });
});

describe('demanda no limite do plano', () => {
  const now = new Date('2026-12-23T10:00:00').getTime();
  it('o motivo no card diz quem assume ou quando continua, e é reconhecido ao retomar', () => {
    const wait = pauseLabel({ engine: 'claude', resetsAt: now + 3600_000, now });
    expect(wait).toMatch(/^Limite do plano Claude: continua .*11/);
    expect(pauseLabel({ engine: 'claude', takeover: true })).toBe('Limite do plano Claude: o GPT assume');
    expect(pauseLabel({ engine: 'gpt' })).toBe('Limite do plano GPT: continua quando renovar');
    expect([wait, null, 'Parada por você.', 'erro'].map(wasPaused)).toEqual([true, false, false, false]);
  });
  it('quem retoma recebe o que já foi feito, sem segredo, e o cuidado de não repetir', () => {
    const note = pauseNote({ from: 'claude', steps: [{ label: 'Bash', detail: 'deploy --token=abcdef1234567890abcdef' }], partial: 'Parte 1 feita.' });
    expect(note).toMatch(/no lugar dele/);
    expect(note).toMatch(/não repita ação com efeito externo/);
    expect(note).toMatch(/- Bash: deploy/);
    expect(note).toMatch(/Parte 1 feita\./);
    expect(note).not.toMatch(/abcdef1234567890/);
    expect(pauseNote({})).not.toMatch(/não repita/);
  });
});
