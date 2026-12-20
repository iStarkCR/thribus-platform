import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  _resetForTests, configureMemory, deactivateFact, extractRememberBlocks, flushQueue, formatFacts, isSameFact,
  lexScore, memoryStats, pickRelevant, rank, refreshIndex, saveFacts, seedBlock, stems,
} from './cortex-memory.mjs';

delete process.env.OPENAI_API_KEY; // testes nunca chamam a API de embedding

// VPS falsa: memory_facts em memória, com liga/desliga do "túnel".
function fakeStore(rows = []) {
  const db = rows.map((r) => ({ ...r }));
  let nextId = 1000;
  const s = {
    up: true,
    db,
    inserts: 0,
    ready: () => s.up,
    listAll: async () => (s.up ? db.map((r) => ({ ...r })) : null),
    insert: async (agentId, f) => {
      if (!s.up) throw new Error('fora');
      const row = { id: nextId++, agent_id: agentId, ...f, active: true, updated_at: new Date().toISOString() };
      db.push(row);
      s.inserts++;
      return { id: row.id, updated_at: row.updated_at };
    },
    patch: async (id, p) => {
      if (!s.up) throw new Error('fora');
      const r = db.find((x) => String(x.id) === String(id));
      if (p.confidence != null) r.confidence = p.confidence;
      if (p.active != null) r.active = p.active;
    },
  };
  return s;
}

const AG = 'bukowiski-thribus';
let dir;
function setup(rows) {
  _resetForTests();
  dir = mkdtempSync(join(tmpdir(), 'cortex-mem-'));
  const store = fakeStore(rows);
  configureMemory({ store, indexPath: join(dir, 'idx.json'), queuePath: join(dir, 'q.jsonl') });
  return store;
}

describe('extractRememberBlocks', () => {
  it('tira o bloco do texto e devolve os fatos', () => {
    const text = 'Guardado: prefere tabela.\n\n```remember\n[{"fact":"Charles prefere tabela","category":"preferencia"}]\n```';
    const { facts, clean } = extractRememberBlocks(text);
    expect(clean).toBe('Guardado: prefere tabela.');
    expect(facts).toEqual([{ fact: 'Charles prefere tabela', category: 'preferencia' }]);
  });

  it('aceita objeto único e mantém o replaces', () => {
    const { facts } = extractRememberBlocks('```remember\n{"fact":"Plano Exemplo custa R$ 12,00","replaces":"R$ 10,00"}\n```');
    expect(facts).toEqual([{ fact: 'Plano Exemplo custa R$ 12,00', replaces: 'R$ 10,00' }]);
  });

  it('bloco malformado some do texto sem virar fato (nunca vaza JSON no chat)', () => {
    const { facts, clean } = extractRememberBlocks('Ok.\n```remember\n[{"fact": quebrado\n```\nFim.');
    expect(facts).toEqual([]);
    expect(clean).toBe('Ok.\n\nFim.');
  });
});

describe('texto e ranking', () => {
  it('stems: sem acento, sem stopword nem saudação, radical de 5 letras', () => {
    expect(stems('Bom dia! Quem está inadimplente na TexNet?')).toEqual(['inadi', 'texne']);
  });

  it('lexScore pondera pelo idf e fica entre 0 e 1', () => {
    const idf = new Map([['texne', 0.5], ['inadi', 2], ['__N__', 10]]);
    expect(lexScore(['texne', 'inadi'], new Set(['inadi']), idf)).toBeCloseTo(0.8);
    expect(lexScore(['texne'], new Set(), idf)).toBe(0);
  });

  it('pickRelevant usa sim + 0,1·lex; sem embedding exige lex alto', () => {
    const opts = { k: 6, minScore: 0.48, minLex: 0.6, exclude: new Set(['x']) };
    const rows = [
      { id: 'a', sim: 0.45, lex: 0.4 }, // 0.49 → entra
      { id: 'b', sim: 0.44, lex: 0 }, // papo solto → fora
      { id: 'c', sim: null, lex: 0.7 },
      { id: 'd', sim: null, lex: 0.5 },
      { id: 'x', sim: 0.9, lex: 1 }, // já injetado nesta sessão
    ];
    expect(pickRelevant(rows, opts).map((r) => r.id)).toEqual(['a', 'c']);
  });

  it('isSameFact: número diferente nunca é duplicata', () => {
    expect(isSameFact('Plano Exemplo custa R$ 10,00', 'Plano Exemplo custa R$ 12,00', 0.97, 0.92)).toBe(false);
    expect(isSameFact('Agente Exemplo custa R$ 500/mês', 'O Agente Exemplo custa R$ 500 por mês', 0.94, 0.92)).toBe(true);
  });

  it('formatFacts para no teto de chars', () => {
    const rows = [{ id: '1', category: 'sistema', entity: 'TexNet', fact: 'ERP é o IXC' }, { id: '2', fact: 'x'.repeat(100) }];
    expect(formatFacts(rows, 1000).lines[0]).toBe('- (sistema · TexNet) ERP é o IXC');
    expect(formatFacts(rows, 40).ids).toEqual(['1']);
  });
});

describe('índice local sobre a VPS', () => {
  const rows = [
    { id: 1, agent_id: AG, category: 'sistema', entity: 'TexNet', fact: 'ERP da TexNet é o IXC', confidence: 0.9, active: true, updated_at: '2026-12-01T00:00:00Z' },
    { id: 2, agent_id: AG, category: 'preferencia', entity: null, fact: 'Charles prefere tabela pra dados', confidence: 1, active: true, updated_at: '2026-11-01T00:00:00Z' },
    { id: 3, agent_id: 'arkad', category: 'fato', entity: null, fact: 'Fatura Asaas vence dia 25', confidence: 0.8, active: true, updated_at: '2026-12-02T00:00:00Z' },
  ];
  beforeEach(() => setup(rows));

  it('refreshIndex carrega da VPS e grava o índice em disco', async () => {
    expect(await refreshIndex()).toBe(true);
    expect(memoryStats().facts).toBe(3);
    expect(existsSync(join(dir, 'idx.json'))).toBe(true);
  });

  it('seedBlock: só do agente, por confiança', async () => {
    await refreshIndex();
    const { text, ids } = seedBlock(AG);
    expect(ids).toEqual(['2', '1']);
    expect(text).toContain('Charles prefere tabela');
    expect(text).not.toContain('Asaas');
  });

  it('rank sem embedding acha pelo assunto', async () => {
    await refreshIndex();
    expect(rank(AG, 'qual o ERP da TexNet?', null)[0].id).toBe('1');
  });

  it('com a VPS fora: grava na fila, já fica buscável e sobe quando volta', async () => {
    const store = setup(rows);
    await refreshIndex();
    store.up = false;
    expect(await saveFacts(AG, [{ fact: 'Deploy do painel é pela main na Vercel', category: 'sistema' }])).toBe(1);
    expect(memoryStats().queued).toBe(1);
    expect(rank(AG, 'como faço deploy do painel?', null)[0].fact).toContain('Vercel');
    expect(readFileSync(join(dir, 'q.jsonl'), 'utf8')).toContain('Vercel');
    store.up = true;
    expect(await flushQueue()).toBe(1);
    expect(store.inserts).toBe(1);
    expect(memoryStats().queued).toBe(0);
    await refreshIndex();
    expect(memoryStats().facts).toBe(4);
  });

  it('mesmo texto não duplica; confiança maior atualiza na VPS', async () => {
    const store = setup(rows);
    await refreshIndex();
    expect(await saveFacts(AG, [{ fact: 'ERP da TexNet é o IXC', confidence: 1 }])).toBe(1);
    expect(store.inserts).toBe(0);
    expect(store.db.find((r) => r.id === 1).confidence).toBe(1);
  });

  it('replaces: desativa o fato antigo (trecho único)', async () => {
    const store = setup(rows);
    await refreshIndex();
    expect(await deactivateFact(AG, 'ERP da TexNet')).toBe(true);
    expect(store.db.find((r) => r.id === 1).active).toBe(false);
    expect(await deactivateFact(AG, 'curto')).toBe(false);
  });
});
