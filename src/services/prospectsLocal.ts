/**
 * Captação sem Supabase (localhost): bases no IndexedDB deste navegador e pesquisa
 * pelo servidor de desenvolvimento (vite.config.ts → /__captacao/search).
 */

import {
  countFacets, dedupe, emptyProspect, matches, mergeProspect, prospectKey, sortProspects,
  type Prospect, type ProspectBase, type ProspectInput, type ProspectSearch,
} from '@/lib/prospects';
import type { ProspectStore, ProspectTarget, SearchRequest } from '@/services/prospects';

type StoredBase = Omit<ProspectBase, 'count'> & { rows: Prospect[] };

let opened: Promise<IDBDatabase> | null = null;
const open = () => (opened ??= new Promise((resolve, reject) => {
  const req = indexedDB.open('thribus-captacao', 1);
  req.onupgradeneeded = () => req.result.createObjectStore('bases', { keyPath: 'id' });
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
}));

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const tx = (await open()).transaction('bases', mode);
  const req = fn(tx.objectStore('bases'));
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('Sem espaço para guardar neste navegador'));
  });
}

let loaded: Promise<Map<string, StoredBase>> | null = null;
const bases = () => (loaded ??= run('readonly', (s) => s.getAll() as IDBRequest<StoredBase[]>)
  // Base guardada antes de um campo existir ganha o valor padrão dele.
  .then((all) => new Map(all.map((b) => [b.id, { ...b, rows: b.rows.map((p) => ({ ...emptyProspect(), ...p })) }]))));
const save = (b: StoredBase) => run('readwrite', (s) => s.put(b));

async function base(id: string): Promise<StoredBase> {
  const b = (await bases()).get(id);
  if (!b) throw new Error('Essa base não existe mais');
  return b;
}

async function targetIds(target: ProspectTarget): Promise<Set<string>> {
  if ('ids' in target) return new Set(target.ids);
  const all = [...(await bases()).values()].filter((b) => !target.filter.baseId || b.id === target.filter.baseId);
  return new Set(all.flatMap((b) => b.rows.filter((p) => matches(p, target.filter)).map((p) => p.id)));
}

/** Aplica `fn` em cada base que tem linha do alvo e grava só as que mudaram. */
async function edit(target: ProspectTarget, fn: (rows: Prospect[], ids: Set<string>) => Prospect[]) {
  const ids = await targetIds(target);
  for (const b of (await bases()).values()) {
    if (!b.rows.some((p) => ids.has(p.id))) continue;
    b.rows = fn(b.rows, ids);
    await save(b);
  }
}

const searches: ProspectSearch[] = [];
const running = new Map<string, AbortController>();

async function stream(search: ProspectSearch, signal: AbortSignal) {
  const res = await fetch('/__captacao/search', {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ terms: search.terms, place: search.place, depth: search.depth }),
  });
  if (!res.ok || !res.body) throw new Error('A pesquisa sem Supabase só roda no servidor de desenvolvimento (npm run dev)');
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    const lines = (pending + value).split('\n');
    pending = lines.pop() ?? '';
    for (const line of lines) {
      const msg = JSON.parse(line) as { rows?: (Partial<ProspectInput> & { maps_url: string })[]; progress?: Partial<ProspectSearch>; error?: string };
      if (msg.error) throw new Error(msg.error);
      if (msg.progress) Object.assign(search, msg.progress);
      if (msg.rows) {
        const rows = msg.rows.map(({ maps_url, ...r }): ProspectInput => ({ ...emptyProspect(), ...r, mapsUrl: maps_url }));
        search.found += (await localProspects.merge(search.baseId, rows)).added;
      }
    }
  }
}

// Uma por vez, como na ponte.
async function drain() {
  if (running.size) return;
  const next = searches.filter((s) => s.status === 'pending').pop();
  if (!next) return;
  const abort = new AbortController();
  running.set(next.id, abort);
  next.status = 'running';
  try {
    await stream(next, abort.signal);
    Object.assign(next, { status: 'done', percent: 100 });
  } catch (e) {
    if (!abort.signal.aborted) Object.assign(next, { status: 'error', error: (e as Error).message });
  }
  running.delete(next.id);
  void drain();
}

export const localProspects: ProspectStore = {
  async listBases() {
    return [...(await bases()).values()].map(({ rows, ...b }) => ({ ...b, count: rows.length }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },
  async createBase(name, source) {
    const b: StoredBase = { id: crypto.randomUUID(), name, source, createdAt: new Date().toISOString(), rows: [] };
    (await bases()).set(b.id, b);
    await save(b);
    return b.id;
  },
  async renameBase(id, name) { const b = await base(id); b.name = name; await save(b); },
  async deleteBase(id) {
    for (const s of searches.filter((x) => x.baseId === id)) await localProspects.cancelSearch(s.id);
    (await bases()).delete(id);
    await run('readwrite', (s) => s.delete(id));
  },
  async facets(baseId) {
    const all = await bases();
    return countFacets(baseId ? all.get(baseId)?.rows ?? [] : [...all.values()].flatMap((b) => b.rows));
  },
  async list(filter, sort, page, pageSize = 50) {
    const all = await bases();
    const rows = filter.baseId ? all.get(filter.baseId)?.rows ?? [] : [...all.values()].flatMap((b) => b.rows);
    const hit = sortProspects(rows.filter((p) => matches(p, filter)), sort);
    return { rows: hit.slice(page * pageSize, (page + 1) * pageSize), total: hit.length };
  },
  async merge(baseId, rows) {
    const b = await base(baseId);
    const at = new Map(b.rows.map((p, i) => [prospectKey(p), i]));
    const next = [...b.rows];
    const out = { added: 0, updated: 0 };
    const createdAt = new Date().toISOString();
    for (const r of dedupe(rows)) {
      const i = at.get(prospectKey(r));
      if (i !== undefined) { next[i] = mergeProspect(next[i], r); out.updated++; }
      else { next.push({ ...r, id: crypto.randomUUID(), baseId, createdAt }); out.added++; }
    }
    b.rows = next;
    await save(b);
    return out;
  },
  update: (target, patch) => edit(target, (rows, ids) => rows.map((p) => (ids.has(p.id) ? { ...p, ...patch } : p))),
  remove: (target) => edit(target, (rows, ids) => rows.filter((p) => !ids.has(p.id))),
  async move(target, baseId) {
    const ids = await targetIds(target);
    const to = await base(baseId);
    const keys = new Set(to.rows.map(prospectKey));
    const moving = [...(await bases()).values()].filter((b) => b.id !== baseId).flatMap((b) => b.rows).filter((p) => {
      const k = prospectKey(p);
      return ids.has(p.id) && !keys.has(k) && keys.add(k);
    });
    await edit({ ids: moving.map((p) => p.id) }, (rows, gone) => rows.filter((p) => !gone.has(p.id)));
    to.rows = [...to.rows, ...moving.map((p) => ({ ...p, baseId }))];
    await save(to);
    return moving.length;
  },
  async listSearches() { return searches.map((s) => ({ ...s })); },
  async startSearch(req: SearchRequest) {
    searches.unshift({
      ...req, id: crypto.randomUUID(), status: 'pending', term: 0, stage: 'fila', percent: 0, found: 0,
      error: null, createdAt: new Date().toISOString(),
    });
    void drain();
  },
  async cancelSearch(id) {
    const s = searches.find((x) => x.id === id);
    if (s && (s.status === 'pending' || s.status === 'running')) s.status = 'canceled';
    running.get(id)?.abort();
  },
};
