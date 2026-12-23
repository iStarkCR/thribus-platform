/**
 * Captação — pesquisa de empresas no Google Maps.
 *
 * Fala com o motor local do google-maps-scraper-kit (API REST em 127.0.0.1), que
 * roda no Mac do Charles com o Chrome dele. Por isso a busca não roda na nuvem: o
 * painel enfileira em `prospect_searches` e a ponte executa. No `npm run dev`, o
 * Vite chama o mesmo `runProspectSearch` direto (vite.config.ts).
 *
 * Um job por termo (não um job com todos): o motor só visita os sites, de onde
 * saem e-mail e Instagram, depois de terminar a lista. Assim cada classe fica
 * completa antes da próxima começar.
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const ENGINE_DIR = process.env.MAPS_ENGINE_DIR || join(homedir(), 'projects/Bukowiski/tools/google-maps-scraper-kit');
const PYTHON = process.env.MAPS_ENGINE_PYTHON || ['/opt/homebrew/bin/python3', '/usr/local/bin/python3'].find(existsSync) || 'python3';
const API = `http://127.0.0.1:${process.env.SCRAPER_PORT || 8080}/api/v1/jobs`;
const POLL_MS = 1500;
const MAX_SECONDS = 900; // teto por termo

export const MAX_TERMS = 12;
export const MAX_DEPTH = 6; // ~20 empresas por passo; o Google para perto de 120

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function engineUp() {
  try {
    const r = await fetch(API, { signal: AbortSignal.timeout(3000) });
    return (r.headers.get('x-engine') || '').startsWith('gmskit-engine/');
  } catch {
    return false;
  }
}

async function ensureEngine() {
  if (await engineUp()) return;
  if (!existsSync(join(ENGINE_DIR, 'scripts/engine.py'))) throw new Error('motor do Google Maps não encontrado neste Mac');
  const child = spawn(PYTHON, ['scripts/engine.py', 'start'], { cwd: ENGINE_DIR, stdio: 'ignore' });
  child.on('error', () => {}); // sem python: cai no erro abaixo
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    if (await engineUp()) return;
  }
  throw new Error('o motor do Google Maps não iniciou');
}

async function api(path, init) {
  const r = await fetch(API + path, { ...init, signal: AbortSignal.timeout(20_000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`motor do Google Maps respondeu ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.status === 204 ? null : r.json().catch(() => null);
}

const text = (v) => (typeof v === 'string' ? v.trim() : '');
const number = (v) => (Number.isFinite(Number.parseFloat(v)) ? Number.parseFloat(v) : null);
const handle = (v) => text(v).match(/instagram\.com\/([A-Za-z0-9_.]+)/i)?.[1]?.toLowerCase().replace(/\.$/, '');

const UF = {
  acre: 'AC', alagoas: 'AL', amapa: 'AP', amazonas: 'AM', bahia: 'BA', ceara: 'CE', 'distrito federal': 'DF',
  'espirito santo': 'ES', goias: 'GO', maranhao: 'MA', 'mato grosso': 'MT', 'mato grosso do sul': 'MS',
  'minas gerais': 'MG', para: 'PA', paraiba: 'PB', parana: 'PR', pernambuco: 'PE', piaui: 'PI',
  'rio de janeiro': 'RJ', 'rio grande do norte': 'RN', 'rio grande do sul': 'RS', rondonia: 'RO', roraima: 'RR',
  'santa catarina': 'SC', 'sao paulo': 'SP', sergipe: 'SE', tocantins: 'TO',
};
const uf = (v) => UF[v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()] ?? v;

/** Linha do motor → empresa, com os nomes de coluna da tabela `prospects`. */
export function toProspect(row, segment) {
  let place = {};
  try { place = JSON.parse(row.complete_address || '{}') || {}; } catch { /* endereço sem partes */ }
  const site = text(row.website);
  const insta = handle(row.instagram) || handle(site);
  const url = row.place_id
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(text(row.title))}&query_place_id=${encodeURIComponent(row.place_id)}`
    : text(row.link);
  return {
    name: text(row.title),
    segment,
    category: text(row.category),
    phone: text(row.phone),
    email: text(row.emails).split(/[,\s]+/)[0].toLowerCase(),
    instagram: insta ? `@${insta}` : '',
    website: /instagram\.com\//i.test(site) ? '' : site,
    maps_url: url,
    city: text(place.city),
    district: text(place.borough),
    state: uf(text(place.state)),
    address: text(row.address),
    rating: number(row.review_rating),
    reviews: number(row.review_count),
  };
}

/**
 * Roda a pesquisa. `onRows` recebe só empresas novas ou que ganharam dados;
 * `onProgress` recebe { term, stage, percent }; `canceled` é consultada a cada volta.
 */
export async function runProspectSearch({ terms, place, depth }, { onRows, onProgress, canceled = () => false }) {
  await onProgress({ term: 0, stage: 'fila', percent: 0 });
  await ensureEngine();
  const failures = [];
  for (const [term, { segment, query }] of terms.slice(0, MAX_TERMS).entries()) {
    if (await canceled()) return;
    const job = await api('', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: `Captação: ${query} em ${place}`.slice(0, 200),
        keywords: [`${query} em ${place}`],
        lang: 'pt', country: 'br', email: true, socials: true,
        depth: Math.min(Math.max(1, depth), MAX_DEPTH), max_time: MAX_SECONDS,
      }),
    });
    const sent = new Map(); // empresa → último conteúdo enviado
    try {
      for (;;) {
        await sleep(POLL_MS);
        if (await canceled()) return;
        const state = await api(`/${job.id}`);
        if (!state) throw new Error('a busca foi apagada no motor');
        const over = state.Status === 'ok' || state.Status === 'failed';
        const rows = (await api(`/${job.id}/download?format=json`)) ?? [];
        const fresh = [];
        for (const raw of rows) {
          const p = toProspect(raw, segment);
          const id = raw.place_id || `${p.name}|${p.phone}`;
          const now = JSON.stringify(p);
          if (!p.name || sent.get(id) === now) continue;
          sent.set(id, now);
          fresh.push(p);
        }
        if (fresh.length) await onRows(fresh);
        await onProgress({
          term,
          stage: state.Status === 'pending' ? 'fila' : state.Progress?.stage === 'search' ? 'maps' : 'sites',
          percent: over ? 100 : Math.min(99, state.Progress?.percent ?? 0),
        });
        if (state.Status === 'failed') failures.push(`${query}: ${state.Error || 'sem resposta do Google'}`);
        if (over) break;
      }
    } finally {
      await api(`/${job.id}`, { method: 'DELETE' }).catch(() => {}); // cancela se ainda roda; o resultado já foi entregue
    }
  }
  if (failures.length === terms.length) throw new Error(failures[0]);
}

/** Pega a pesquisa mais antiga da fila (ponte) e grava o resultado na base dela. */
export async function runQueuedSearch(sb, claim) {
  const { data, error } = await sb.from('prospect_searches').select('id,base_id,terms,place,depth')
    .eq('status', 'pending').order('created_at').limit(1);
  if (error) throw new Error(error.message);
  const search = data?.[0];
  if (!search || !(await claim('prospect_searches', search.id, 'pending', 'running', { started_at: new Date().toISOString() }))) return;

  const update = (patch) => sb.from('prospect_searches').update(patch).eq('id', search.id).eq('status', 'running').select('id');
  let found = 0;
  let stopped = false;
  try {
    await runProspectSearch(search, {
      canceled: () => stopped,
      onRows: async (rows) => {
        const r = await sb.rpc('prospects_merge', { p_base: search.base_id, p_rows: rows });
        if (r.error) throw new Error(r.error.message);
        found += r.data?.[0]?.added ?? 0;
      },
      onProgress: async (p) => {
        const r = await update({ ...p, found });
        // Nenhuma linha: cancelada no painel, ou a base foi apagada com a pesquisa junto.
        if (!r.error && !r.data?.length) stopped = true;
      },
    });
    if (!stopped) await update({ status: 'done', percent: 100, found, finished_at: new Date().toISOString() });
    console.log(`[captação] ${search.id} ${stopped ? 'cancelada' : 'pronta'}: ${found} empresa(s)`);
  } catch (e) {
    await update({ status: 'error', error: String(e.message).slice(0, 500), found, finished_at: new Date().toISOString() });
    console.error(`[captação] ${search.id}:`, e.message);
  }
}
