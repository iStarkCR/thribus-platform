/**
 * Captação — service (tabelas prospect_*, migrations 20261223_prospects.sql, 20261224_prospects_worked.sql e 20261224_prospects_offers.sql).
 *
 * A pesquisa no Google é uma linha em `prospect_searches`: quem executa é a ponte,
 * no Mac (scripts/prospect-search.mjs). Sem Supabase, as bases ficam no navegador e
 * a pesquisa roda pelo servidor de desenvolvimento (prospectsLocal.ts).
 */

import { supabase } from '@/lib/supabase';
import {
  fold,
  type Prospect, type ProspectBase, type ProspectFacets, type ProspectFilter, type ProspectInput,
  type ProspectSearch, type ProspectSort, type SearchTerm,
} from '@/lib/prospects';
import { localProspects } from '@/services/prospectsLocal';

export const PAGE_SIZE = 50;

/** O que uma ação em massa atinge: as linhas marcadas ou tudo que o filtro mostra. */
export type ProspectTarget = { ids: string[] } | { filter: ProspectFilter };
export type ProspectPatch = Partial<Pick<Prospect, 'segment' | 'status' | 'worked' | 'companySize' | 'offers' | 'notes'>>;
export interface SearchRequest { baseId: string; terms: SearchTerm[]; place: string; depth: number }

export interface ProspectStore {
  listBases(): Promise<ProspectBase[]>;
  createBase(name: string, source: ProspectBase['source']): Promise<string>;
  renameBase(id: string, name: string): Promise<void>;
  deleteBase(id: string): Promise<void>;
  facets(baseId: string | null): Promise<ProspectFacets>;
  list(filter: ProspectFilter, sort: ProspectSort, page: number, pageSize?: number): Promise<{ rows: Prospect[]; total: number }>;
  merge(baseId: string, rows: ProspectInput[], onProgress?: (done: number) => void): Promise<{ added: number; updated: number }>;
  update(target: ProspectTarget, patch: ProspectPatch): Promise<void>;
  remove(target: ProspectTarget): Promise<void>;
  /** Devolve quantas mudaram de base; as que já existiam no destino ficam onde estão. */
  move(target: ProspectTarget, baseId: string): Promise<number>;
  listSearches(): Promise<ProspectSearch[]>;
  startSearch(req: SearchRequest): Promise<void>;
  cancelSearch(id: string): Promise<void>;
}

// ─── Supabase ──────────────────────────────────────────────────────────────

const ROW_COLUMNS =
  'id, base_id, name, segment, category, phone, whatsapp, email, instagram, website, maps_url, city, district, state, address, cnpj, rating, reviews, status, worked, company_size, offers, notes, extra, created_at';

interface Row extends Omit<ProspectInput, 'mapsUrl' | 'rating' | 'companySize'> {
  id: string; base_id: string; maps_url: string; company_size: ProspectInput['companySize']; rating: number | string | null; created_at: string;
}

const toProspect = ({ base_id, maps_url, company_size, created_at, rating, ...r }: Row): Prospect =>
  ({ ...r, baseId: base_id, mapsUrl: maps_url, companySize: company_size, createdAt: created_at, rating: rating == null ? null : Number(rating) });

const db = () => {
  if (!supabase) throw new Error('Supabase não configurado');
  return supabase;
};

async function ok<T>(q: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data;
}

interface Filterable {
  eq(col: string, v: string | boolean): Filterable;
  neq(col: string, v: string): Filterable;
  in(col: string, v: string[]): Filterable;
  ilike(col: string, v: string): Filterable;
  contains(col: string, v: string[]): Filterable;
}

/** Os mesmos filtros valem para select, update e delete; o tipo do builder volta intacto. */
function applyTarget<Q>(query: Q, target: ProspectTarget): Q {
  let q = query as unknown as Filterable;
  if ('ids' in target) return q.in('id', target.ids) as unknown as Q;
  const f = target.filter;
  if (f.baseId) q = q.eq('base_id', f.baseId);
  if (f.segment) q = q.eq('segment', f.segment);
  if (f.status) q = q.eq('status', f.status);
  if (f.worked !== null) q = q.eq('worked', f.worked);
  if (f.companySize) q = q.eq('company_size', f.companySize);
  if (f.offer === 'none') q = q.eq('offers', '{}');
  else if (f.offer) q = q.contains('offers', [f.offer]);
  if (f.city) q = q.eq('city', f.city);
  for (const c of f.has) q = q.neq(c, '');
  const text = fold(f.text);
  if (text) q = q.ilike('search', `%${text}%`);
  return q as unknown as Q;
}

const ORDER: Record<ProspectSort, { column: string; ascending: boolean }> = {
  recent: { column: 'created_at', ascending: false },
  name: { column: 'name', ascending: true },
  rating: { column: 'rating', ascending: false },
  reviews: { column: 'reviews', ascending: false },
};

const MERGE_CHUNK = 500;

const remote: ProspectStore = {
  async listBases() {
    const rows = await ok(db().from('prospect_bases').select('id, name, source, created_at, prospects(count)').order('created_at', { ascending: false }));
    return (rows ?? []).map((b) => ({
      id: b.id, name: b.name, source: b.source, createdAt: b.created_at,
      count: (b.prospects as unknown as { count: number }[])[0]?.count ?? 0,
    }));
  },
  async createBase(name, source) {
    const row = await ok(db().from('prospect_bases').insert({ name, source }).select('id').single());
    return (row as { id: string }).id;
  },
  async renameBase(id, name) { await ok(db().from('prospect_bases').update({ name }).eq('id', id)); },
  async deleteBase(id) { await ok(db().from('prospect_bases').delete().eq('id', id)); },
  async facets(baseId) { return ok(db().rpc('prospect_facets', { p_base: baseId })) as Promise<ProspectFacets>; },
  async list(filter, sort, page, pageSize = PAGE_SIZE) {
    const { column, ascending } = ORDER[sort];
    const { data, count, error } = await applyTarget(db().from('prospects').select(ROW_COLUMNS, { count: 'exact' }), { filter })
      .order(column, { ascending, nullsFirst: false }).order('id').range(page * pageSize, (page + 1) * pageSize - 1);
    if (error) throw new Error(error.message);
    return { rows: ((data ?? []) as Row[]).map(toProspect), total: count ?? 0 };
  },
  async merge(baseId, rows, onProgress) {
    const out = { added: 0, updated: 0 };
    for (let i = 0; i < rows.length; i += MERGE_CHUNK) {
      const chunk = rows.slice(i, i + MERGE_CHUNK).map(({ mapsUrl, companySize, ...r }) => ({ ...r, maps_url: mapsUrl, company_size: companySize }));
      const [r] = await ok(db().rpc('prospects_merge', { p_base: baseId, p_rows: chunk })) as { added: number; updated: number }[];
      out.added += r.added;
      out.updated += r.updated;
      onProgress?.(Math.min(i + MERGE_CHUNK, rows.length));
    }
    return out;
  },
  async update(target, { companySize, ...patch }) {
    const row = companySize === undefined ? patch : { ...patch, company_size: companySize };
    await ok(applyTarget(db().from('prospects').update(row), target));
  },
  async remove(target) { await ok(applyTarget(db().from('prospects').delete(), target)); },
  async move(target, baseId) {
    let ids: string[] = [];
    if ('ids' in target) ids = target.ids;
    else for (let page = 0; ; page++) {
      const rows = (await remote.list(target.filter, 'recent', page, 1000)).rows;
      ids.push(...rows.map((r) => r.id));
      if (rows.length < 1000) break;
    }
    return ok(db().rpc('prospects_move', { p_ids: ids, p_base: baseId })) as Promise<number>;
  },
  async listSearches() {
    const rows = await ok(db().from('prospect_searches').select('*').order('created_at', { ascending: false }).limit(20));
    return (rows ?? []).map(({ base_id, created_at, ...s }) => ({ ...s, baseId: base_id, createdAt: created_at }) as ProspectSearch);
  },
  async startSearch({ baseId, ...req }) { await ok(db().from('prospect_searches').insert({ ...req, base_id: baseId })); },
  async cancelSearch(id) {
    await ok(db().from('prospect_searches').update({ status: 'canceled', finished_at: new Date().toISOString() })
      .eq('id', id).in('status', ['pending', 'running']));
  },
};

export const isLocal = !supabase;
export const prospectStore: ProspectStore = isLocal ? localProspects : remote;

/** Tudo que o filtro mostra, para exportar. */
export async function listAll(filter: ProspectFilter, sort: ProspectSort): Promise<Prospect[]> {
  const out: Prospect[] = [];
  for (let page = 0; ; page++) {
    const { rows } = await prospectStore.list(filter, sort, page, 1000);
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

