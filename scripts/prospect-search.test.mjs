import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runQueuedSearch, toProspect } from './prospect-search.mjs';

const place = (title, extra = {}) => ({ title, place_id: title, phone: '(85) 3222-1111', category: 'Clínica', review_rating: '4.5', review_count: '12', ...extra });

describe('toProspect', () => {
  it('separa Instagram de site e usa a sigla do estado', () => {
    const p = toProspect(place('Sol', {
      website: 'https://instagram.com/Clinica.Sol?x=1', emails: 'a@sol.com, b@sol.com',
      complete_address: '{"borough":"Aldeota","city":"Fortaleza","state":"Ceará"}',
    }), 'Saúde');
    expect(p).toMatchObject({ segment: 'Saúde', instagram: '@clinica.sol', website: '', email: 'a@sol.com', district: 'Aldeota', state: 'CE', rating: 4.5, reviews: 12 });
  });
});

/** Motor falso: cada job devolve `steps` na ordem e repete o último. */
function fakeEngine(steps) {
  const calls = { deleted: 0, bodies: [] };
  let at = -1;
  const reply = (body, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'X-Engine': 'gmskit-engine/2' } });
  vi.stubGlobal('fetch', async (url, init = {}) => {
    if (init.method === 'POST') { at = -1; calls.bodies.push(JSON.parse(init.body)); return reply({ id: 'job' }, 201); }
    if (init.method === 'DELETE') { calls.deleted++; return reply(null, 204); }
    if (String(url).endsWith('/jobs')) return reply([]);
    if (String(url).includes('/download')) return reply(steps[at].rows);
    at = Math.min(at + 1, steps.length - 1);
    return reply(steps[at].job);
  });
  return calls;
}

/** Supabase falso com uma pesquisa na fila; `canceledAfter` = nº de gravações de progresso aceitas. */
function fakeSupabase(search, { canceledAfter = Infinity } = {}) {
  const log = { updates: [], merged: [] };
  const sb = {
    rpc: async (_fn, { p_rows }) => { log.merged.push(p_rows.map((r) => r.name)); return { data: [{ added: p_rows.length, updated: 0 }], error: null }; },
    from: () => ({
      select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: search ? [search] : [], error: null }) }) }) }),
      update: (patch) => ({ eq: () => ({ eq: () => ({ select: async () => {
        if (log.updates.length >= canceledAfter) return { data: [], error: null };
        log.updates.push(patch);
        return { data: [{ id: 's' }], error: null };
      } }) }) }),
    }),
  };
  return { sb, log };
}

const search = { id: 's', base_id: 'b', terms: [{ segment: 'Saúde', query: 'clínicas' }], place: 'Fortaleza CE', depth: 2 };
const claim = async () => true;
const working = (rows, stage = 'search') => ({ job: { Status: 'working', Progress: { stage, percent: 50 } }, rows });

async function run(sb) {
  const done = runQueuedSearch(sb, claim);
  await vi.runAllTimersAsync();
  await done;
}

describe('runQueuedSearch', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.spyOn(console, 'log').mockImplementation(() => {}); vi.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('grava só o que é novo ou mudou e termina como pronta', async () => {
    const engine = fakeEngine([
      working([place('A')]),
      working([place('A'), place('B')], 'websites'),
      { job: { Status: 'ok' }, rows: [place('A', { emails: 'a@a.com' }), place('B')] },
    ]);
    const { sb, log } = fakeSupabase(search);
    await run(sb);
    expect(engine.bodies[0]).toMatchObject({ keywords: ['clínicas em Fortaleza CE'], country: 'br', depth: 2 });
    expect(log.merged).toEqual([['A'], ['B'], ['A']]);
    expect(log.updates.at(-1)).toMatchObject({ status: 'done', percent: 100 });
    expect(engine.deleted).toBe(1);
  });

  it('para e apaga o job quando cancelam no painel', async () => {
    const engine = fakeEngine([working([place('A')])]);
    const { sb, log } = fakeSupabase(search, { canceledAfter: 2 });
    await run(sb);
    expect(engine.deleted).toBe(1);
    expect(log.updates.some((u) => u.status)).toBe(false);
  });

  it('registra o motivo quando o Google recusa', async () => {
    fakeEngine([{ job: { Status: 'failed', Error: 'rate-limited' }, rows: [] }]);
    const { sb, log } = fakeSupabase(search);
    await run(sb);
    expect(log.updates.at(-1)).toMatchObject({ status: 'error', error: 'clínicas: rate-limited' });
  });

  it('não faz nada com a fila vazia', async () => {
    const { sb, log } = fakeSupabase(null);
    await run(sb);
    expect(log.updates).toEqual([]);
  });
});
