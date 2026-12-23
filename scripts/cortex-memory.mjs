/**
 * Memória de longo prazo dos colaboradores — busca por relevância.
 *
 * Fonte da verdade: banco próprio na VPS (`bukowiski_memory.memory_facts`, memory.mjs).
 * A ponte mantém um ÍNDICE LOCAL (fatos + embeddings), em memória e em disco:
 *   • recarregado da VPS a cada minuto; se o túnel cair, a busca segue no último índice;
 *   • embedding (text-embedding-3-small) é dado derivado e fica só no índice — o
 *     Postgres da VPS não tem pgvector; recalcula quando o texto do fato muda.
 * Fato novo vai direto pra VPS; com ela fora, entra numa fila em disco (e já fica
 * buscável no índice) e sobe quando o túnel volta.
 *
 * Leitura em duas camadas:
 *   • seedBlock     — top fatos do agente por confiança × recência (o recall de sempre),
 *                     entra 1x quando a sessão do claude nasce e fica no cache.
 *   • relevantBlock — a cada mensagem, fatos ligados AO QUE FOI PERGUNTADO (similaridade
 *                     de significado + palavras), com limiar; só o que a sessão ainda não viu.
 *
 * Chave de embedding: OPENAI_API_KEY ou a chave OpenAI de agent_voice_config. Sem chave,
 * a busca cai pra só palavras. Nada aqui derruba o chat: erro vira bloco vazio.
 */

import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const EMBED_MODEL = 'text-embedding-3-small';

export const MEMORY_CFG = {
  turnK: Number(process.env.MEMORY_TURN_K || 6),
  minScore: Number(process.env.MEMORY_TURN_MIN_SCORE || 0.48),
  minLex: Number(process.env.MEMORY_TURN_MIN_LEX || 0.6),
  lexWeight: 0.1,
  turnMaxChars: Number(process.env.MEMORY_TURN_MAXCHARS || 2400), // ~600 tokens
  seedLimit: Number(process.env.MEMORY_RECALL_LIMIT || 40),
  seedMaxChars: Number(process.env.MEMORY_RECALL_MAXCHARS || 2000),
  dedupSim: Number(process.env.MEMORY_DEDUP_SIM || 0.92),
};

let sb = null; // Supabase: só pra ler a chave OpenAI de agent_voice_config
let store = null; // { ready(), listAll(), insert(agentId, f), patch(id, {confidence, active}) }
let indexPath = join(homedir(), '.thribus/bridge/memory-index.json');
let queuePath = join(homedir(), '.thribus/bridge/memory-queue.jsonl');
let openaiKey = null;
let keyLoadedAt = 0;

const facts = new Map(); // id → { id, agent_id, category, entity, fact, confidence, active, updated_at, stems }
const vectors = new Map(); // sha1(texto embedado) → Float32Array
let idf = new Map();
let queue = []; // ops pendentes pra VPS: { op:'insert', tmpId, agentId, f } | { op:'patch', id, patch }
let lastSignature = ''; // assinatura do último refresh: sem mudança na VPS, não regrava o índice

// ── Texto ────────────────────────────────────────────────────────────────────
const STOP = new Set(
  ('que para pra com uma uns umas por como mais mas nao sim isso isto esse essa este esta estes estas ' +
    'qual quais quem onde quando ser tem ter foi sao estao pelo pela pelos pelas nos nas aos sobre entre voce ' +
    'voces meu minha meus minhas seu sua seus suas tambem muito ate sem dos das num numa eles elas ele ela ' +
    'vai vou faz fazer pode posso preciso quero agora aqui hoje ainda ja so tudo todo toda todos todas cada ' +
    'deve dele dela aquilo assim entao porque pois gente coisa ' +
    // saudação/papo: sem isto "bom dia" e "tudo bem" puxavam fatos por palavra
    'bom boa bem dia tarde noite ola obrigado obrigada valeu beleza blz certo show legal tranquilo').split(' '),
);

/** Radicais (5 letras, sem acento) das palavras relevantes de um texto. */
export function stems(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w))
    .map((w) => w.slice(0, 5));
}

/** Quanto do peso (idf) das palavras da pergunta aparece no fato: 0..1. */
export function lexScore(queryStems, factStems, idfMap) {
  const q = [...new Set(queryStems)];
  if (!q.length) return 0;
  const unseen = Math.log(1 + (idfMap.get('__N__') || 1));
  let total = 0;
  let hit = 0;
  for (const t of q) {
    const w = idfMap.get(t) ?? unseen;
    total += w;
    if (factStems.has(t)) hit += w;
  }
  return total ? hit / total : 0;
}

const embedText = (f) => (f.entity ? `${f.entity}: ${f.fact}` : f.fact);
const hashOf = (s) => createHash('sha1').update(s).digest('hex');
const normFact = (s) => String(s || '').replace(/\s+/g, ' ').trim();

function cosine(a, b) {
  let d = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    d += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return d / Math.sqrt(na * nb);
}

// "Plano A custa R$ 10,00" e "Plano A custa R$ 12,00" passam de 0,92 de similaridade:
// sem esta checagem o fato novo (ou de outro cliente) seria descartado como duplicata.
const numbersOf = (s) => (String(s).match(/\d+(?:[.,]\d+)*/g) || []).join('|');
export const isSameFact = (a, b, sim, minSim) => sim >= minSim && numbersOf(a) === numbersOf(b);

// ── Config, índice em disco e fila ───────────────────────────────────────────
export function configureMemory(opts) {
  sb = opts.sb ?? sb;
  store = opts.store ?? store;
  if (opts.indexPath) indexPath = opts.indexPath;
  if (opts.queuePath) queuePath = opts.queuePath;
  if (opts.loadDisk !== false) loadFromDisk();
}

function indexFact(row) {
  const f = {
    id: String(row.id),
    agent_id: row.agent_id,
    category: row.category ?? null,
    entity: row.entity ?? null,
    fact: row.fact,
    confidence: Number(row.confidence) || 0.8,
    active: row.active !== false,
    updated_at: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
  };
  f.stems = new Set(stems(`${f.entity ?? ''} ${f.category ?? ''} ${f.fact}`));
  facts.set(f.id, f);
  return f;
}

function rebuildIdf() {
  const df = new Map();
  let n = 0;
  for (const f of facts.values()) {
    if (!f.active) continue;
    n++;
    for (const t of f.stems) df.set(t, (df.get(t) || 0) + 1);
  }
  idf = new Map([...df].map(([t, c]) => [t, Math.log(1 + n / c)]));
  idf.set('__N__', n);
}

function loadFromDisk() {
  try {
    if (existsSync(indexPath)) {
      const raw = JSON.parse(readFileSync(indexPath, 'utf8'));
      facts.clear();
      for (const row of raw.facts ?? []) indexFact(row);
      for (const [h, b64] of Object.entries(raw.vectors ?? {})) {
        const buf = Buffer.from(b64, 'base64');
        vectors.set(h, new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4));
      }
    }
    if (existsSync(queuePath)) {
      queue = readFileSync(queuePath, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
      for (const op of queue) {
        if (op.op === 'insert') indexFact({ id: op.tmpId, agent_id: op.agentId, ...op.f, active: true });
      }
    }
    rebuildIdf();
  } catch (e) {
    console.error('[memória] índice local ilegível, recomeça da VPS:', e.message);
  }
}

function saveToDisk() {
  try {
    mkdirSync(dirname(indexPath), { recursive: true });
    const live = new Set([...facts.values()].map((f) => hashOf(embedText(f))));
    const out = {
      savedAt: new Date().toISOString(),
      facts: [...facts.values()].filter((f) => !f.id.startsWith('q:')).map(({ stems: _s, ...f }) => f),
      vectors: Object.fromEntries(
        [...vectors]
          .filter(([h]) => live.has(h))
          .map(([h, v]) => [h, Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('base64')]),
      ),
    };
    writeFileSync(`${indexPath}.tmp`, JSON.stringify(out));
    renameSync(`${indexPath}.tmp`, indexPath);
  } catch (e) {
    console.error('[memória] não gravou o índice local:', e.message);
  }
}

function writeQueue() {
  try {
    mkdirSync(dirname(queuePath), { recursive: true });
    writeFileSync(queuePath, queue.map((op) => JSON.stringify(op)).join('\n') + (queue.length ? '\n' : ''));
  } catch (e) {
    console.error('[memória] não gravou a fila:', e.message);
  }
}

function enqueue(op) {
  queue.push(op);
  try {
    mkdirSync(dirname(queuePath), { recursive: true });
    appendFileSync(queuePath, JSON.stringify(op) + '\n');
  } catch (e) {
    console.error('[memória] não gravou a fila:', e.message);
  }
}

export const memoryStats = () => {
  const active = [...facts.values()].filter((f) => f.active);
  return {
    facts: active.length,
    withVector: active.filter((f) => vectors.has(hashOf(embedText(f)))).length,
    queued: queue.length,
  };
};

// ── Embeddings ───────────────────────────────────────────────────────────────
async function getOpenAIKey() {
  if (process.env.OPENAI_API_KEY) return process.env.OPENAI_API_KEY;
  if (!sb) return '';
  if (openaiKey !== null && Date.now() - keyLoadedAt < 3_600_000) return openaiKey;
  keyLoadedAt = Date.now();
  const { data } = await sb
    .from('agent_voice_config')
    .select('api_key')
    .eq('provider', 'openai')
    .not('api_key', 'is', null)
    .limit(1)
    .maybeSingle();
  openaiKey = data?.api_key || '';
  return openaiKey;
}

/** Embeddings em lote. Devolve null se não der (sem chave, timeout, HTTP != 200). */
export async function embed(texts, timeoutMs = 4000) {
  if (!texts?.length) return null;
  const key = await getOpenAIKey().catch(() => '');
  if (!key) return null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch('https://api.openai.com/v1/embeddings', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: EMBED_MODEL, input: texts.map((s) => String(s).slice(0, 8000)) }),
      signal: ctl.signal,
    });
    if (!res.ok) {
      console.error('[memória] embedding HTTP', res.status);
      return null;
    }
    const json = await res.json();
    return json.data.sort((a, b) => a.index - b.index).map((d) => Float32Array.from(d.embedding));
  } catch (e) {
    console.error('[memória] embedding falhou:', e.name === 'AbortError' ? 'timeout' : e.message);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function ensureVectors(list, timeoutMs = 20000) {
  const missing = list.filter((f) => !vectors.has(hashOf(embedText(f))));
  for (let i = 0; i < missing.length; i += 300) {
    const batch = missing.slice(i, i + 300);
    const vecs = await embed(batch.map(embedText), timeoutMs);
    if (!vecs) return;
    batch.forEach((f, j) => vectors.set(hashOf(embedText(f)), vecs[j]));
  }
}

// ── Sync com a VPS ───────────────────────────────────────────────────────────
/** Recarrega os fatos da VPS e calcula os embeddings que faltam. Nunca lança. */
export async function refreshIndex() {
  if (!store?.ready()) return false;
  try {
    const rows = await store.listAll();
    if (!rows) return false;
    const signature = hashOf(rows.map((r) => `${r.id}|${r.updated_at}|${r.active}|${r.confidence}|${r.fact}`).join('\n'));
    if (signature === lastSignature) return true;
    const pending = [...facts.values()].filter((f) => f.id.startsWith('q:'));
    facts.clear();
    for (const r of rows) indexFact(r);
    for (const f of pending) facts.set(f.id, f);
    rebuildIdf();
    await ensureVectors([...facts.values()].filter((f) => f.active));
    saveToDisk();
    // embedding que falhou (API fora) tenta de novo no próximo ciclo
    const st = memoryStats();
    lastSignature = st.withVector === st.facts ? signature : '';
    return true;
  } catch (e) {
    console.error('[memória] refresh do índice falhou:', e.message);
    return false;
  }
}

/** Sobe pra VPS o que ficou na fila enquanto ela estava fora. Devolve quantas ops subiram. */
export async function flushQueue() {
  if (!queue.length || !store?.ready()) return 0;
  let done = 0;
  while (queue.length) {
    const op = queue[0];
    try {
      if (op.op === 'insert') {
        const row = await store.insert(op.agentId, op.f);
        const tmp = facts.get(op.tmpId);
        facts.delete(op.tmpId);
        if (tmp) indexFact({ ...tmp, id: row.id, updated_at: row.updated_at });
      } else if (op.op === 'patch') {
        await store.patch(op.id, op.patch);
      }
      queue.shift();
      done++;
    } catch (e) {
      console.error('[memória] fila parada (tenta de novo no próximo ciclo):', e.message);
      break;
    }
  }
  writeQueue();
  if (done) saveToDisk();
  return done;
}

async function writePatch(f, patch) {
  if (patch.confidence != null) f.confidence = patch.confidence;
  if (patch.active != null) f.active = patch.active;
  if (f.id.startsWith('q:')) {
    // ainda na fila: ajusta o insert pendente em vez de criar outra op
    const op = queue.find((o) => o.op === 'insert' && o.tmpId === f.id);
    if (op && patch.active === false) {
      queue = queue.filter((o) => o !== op);
      facts.delete(f.id);
    } else if (op) {
      op.f.confidence = f.confidence;
    }
    writeQueue();
    return;
  }
  try {
    if (!store?.ready()) throw new Error('VPS fora');
    await store.patch(f.id, patch);
  } catch {
    enqueue({ op: 'patch', id: f.id, patch });
  }
}

// ── Busca ────────────────────────────────────────────────────────────────────
export function formatFacts(rows, maxChars) {
  const lines = [];
  const ids = [];
  let used = 0;
  for (const r of rows) {
    const tag = [r.category, r.entity].filter(Boolean).join(' · ');
    const line = tag ? `- (${tag}) ${r.fact}` : `- ${r.fact}`;
    if (used + line.length > maxChars) break;
    lines.push(line);
    ids.push(r.id);
    used += line.length + 1;
  }
  return { lines, ids };
}

/**
 * Filtra candidatos já ordenados. Com embedding, vale sim + 0,1·lex (calibrado em 20/12
 * nos 554 fatos: pergunta relevante dá sim 0,50–0,67; papo solto e assunto fora do
 * escopo ficam em 0,40–0,44). Sem embedding, só passa quem cobre bem as palavras.
 */
export function pickRelevant(rows, { k, minScore, minLex, exclude } = {}) {
  return (rows ?? [])
    .filter((r) => !exclude?.has(r.id))
    .filter((r) => (r.sim != null ? r.sim + MEMORY_CFG.lexWeight * (r.lex || 0) >= minScore : r.lex >= minLex))
    .slice(0, k);
}

/** Ranqueia os fatos ativos pra uma pergunta (vetor da pergunta opcional). */
export function rank(agentId, query, qVec) {
  const qStems = stems(query);
  const out = [];
  for (const f of facts.values()) {
    if (!f.active) continue;
    const v = qVec ? vectors.get(hashOf(embedText(f))) : null;
    const sim = v ? cosine(qVec, v) : null;
    const lex = lexScore(qStems, f.stems, idf);
    if (sim == null && lex === 0) continue;
    const score = (sim ?? 0) + MEMORY_CFG.lexWeight * lex + (f.agent_id === agentId ? 0.02 : 0);
    out.push({ ...f, sim, lex, score });
  }
  return out.sort((a, b) => b.score - a.score);
}

/** Bloco fixo do início da sessão — mesmo critério do recall antigo. */
export function seedBlock(agentId, exclude = new Set()) {
  const rows = [...facts.values()]
    .filter((f) => f.active && f.agent_id === agentId && !exclude.has(f.id))
    .sort((a, b) => b.confidence - a.confidence || b.updated_at.localeCompare(a.updated_at))
    .slice(0, MEMORY_CFG.seedLimit);
  const { lines, ids } = formatFacts(rows, MEMORY_CFG.seedMaxChars);
  if (!lines.length) return { text: '', ids: [] };
  return {
    text: `O que você já sabe (memória de longo prazo — use quando ajudar, não repita de volta):\n${lines.join('\n')}`,
    ids,
  };
}

/** Fatos relevantes pra ESTA mensagem, fora os que a sessão já recebeu. Nunca lança. */
export async function relevantBlock(agentId, query, exclude = new Set()) {
  const q = String(query || '').replace(/\s+/g, ' ').trim().slice(0, 2000);
  if (q.length < 4 || !facts.size) return { text: '', ids: [] };
  try {
    // 2 tentativas curtas: uma só de 3s estourou em ~5% das mensagens (20–22/12).
    const qVec = ((await embed([q], 2500)) ?? (await embed([q], 3000)))?.[0] ?? null;
    const picked = pickRelevant(rank(agentId, q, qVec), {
      k: MEMORY_CFG.turnK,
      minScore: MEMORY_CFG.minScore,
      minLex: MEMORY_CFG.minLex,
      exclude,
    });
    const { lines, ids } = formatFacts(picked, MEMORY_CFG.turnMaxChars);
    if (!lines.length) return { text: '', ids: [] };
    return {
      text:
        `[Memória relevante pra esta mensagem (fatos que você já sabe — use se ajudar, não repita de volta):\n` +
        `${lines.join('\n')}]`,
      ids,
    };
  } catch (e) {
    console.error('[memória] busca falhou:', e.message);
    return { text: '', ids: [] };
  }
}

// ── Escrita ──────────────────────────────────────────────────────────────────
function normalizeFact(f) {
  const fact = normFact(f?.fact);
  if (!fact || fact.length > 600) return null;
  const conf = Number(f?.confidence);
  return {
    fact,
    category: f?.category ? String(f.category).slice(0, 40) : null,
    entity: f?.entity ? String(f.entity).slice(0, 120) : null,
    confidence: conf >= 0 && conf <= 1 ? conf : 0.8,
  };
}

function findDuplicate(agentId, f, vec) {
  const text = f.fact.toLowerCase();
  for (const g of facts.values()) {
    if (!g.active || g.agent_id !== agentId) continue;
    if (normFact(g.fact).toLowerCase() === text) return g;
    const v = vec ? vectors.get(hashOf(embedText(g))) : null;
    if (v && isSameFact(g.fact, f.fact, cosine(vec, v), MEMORY_CFG.dedupSim)) return g;
  }
  return null;
}

/**
 * Grava fatos na VPS com dedup (mesmo texto, ou ≥ dedupSim com os mesmos números →
 * só sobe a confiança). Com a VPS fora, enfileira e já indexa. Devolve quantos gravou.
 * list: [{ fact, category?, entity?, confidence? }]
 */
export async function saveFacts(agentId, list) {
  if (!Array.isArray(list) || !list.length) return 0;
  const clean = list.map(normalizeFact).filter(Boolean);
  if (!clean.length) return 0;
  const vecs = await embed(clean.map(embedText));
  let n = 0;
  for (let i = 0; i < clean.length; i++) {
    const f = clean[i];
    const vec = vecs?.[i] ?? null;
    try {
      const dup = findDuplicate(agentId, f, vec);
      if (dup) {
        if (f.confidence > dup.confidence) await writePatch(dup, { confidence: f.confidence });
        n++;
        continue;
      }
      let row = null;
      if (store?.ready()) {
        try {
          row = await store.insert(agentId, f);
        } catch (e) {
          console.error('[memória] VPS recusou, vai pra fila:', e.message);
        }
      }
      const id = row ? row.id : `q:${randomUUID()}`;
      if (!row) enqueue({ op: 'insert', tmpId: id, agentId, f });
      const g = indexFact({ id, agent_id: agentId, ...f, active: true, updated_at: row?.updated_at });
      if (vec) vectors.set(hashOf(embedText(g)), vec);
      n++;
    } catch (e) {
      console.error('[memória] saveFact falhou:', e.message);
    }
  }
  if (n) {
    rebuildIdf();
    saveToDisk();
  }
  return n;
}

/**
 * Desativa o fato do agente que contém `snippet` (literal, ≥ 12 chars, um só resultado).
 * É o "replaces" do bloco ```remember: corrige fato velho/errado.
 */
export async function deactivateFact(agentId, snippet) {
  const s = normFact(snippet).toLowerCase();
  if (s.length < 12) return false;
  const hits = [...facts.values()].filter(
    (f) => f.active && f.agent_id === agentId && normFact(f.fact).toLowerCase().includes(s),
  );
  if (hits.length !== 1) return false;
  await writePatch(hits[0], { active: false });
  rebuildIdf();
  saveToDisk();
  return true;
}

/**
 * Extrai blocos ```remember [...] da resposta → fatos + texto limpo (sem o bloco).
 * Aceita array ou objeto único; bloco malformado só é removido do texto. O bloco sai
 * SEMPRE do texto, com ou sem memória no ar — nunca vaza JSON no chat.
 */
export function extractRememberBlocks(text) {
  const found = [];
  const clean = String(text || '')
    .replace(/```remember\s*([\s\S]*?)```/gi, (_, body) => {
      try {
        const parsed = JSON.parse(body.trim());
        for (const f of Array.isArray(parsed) ? parsed : [parsed]) {
          if (f && typeof f.fact === 'string' && f.fact.trim()) found.push(f);
        }
      } catch { /* malformado: ignora os fatos, mas remove o bloco */ }
      return '';
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { facts: found, clean };
}

// Só pra testes: zera o estado em memória.
export function _resetForTests() {
  facts.clear();
  vectors.clear();
  idf = new Map();
  queue = [];
  lastSignature = '';
}
