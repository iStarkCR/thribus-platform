/**
 * Memória de longo prazo dos colaboradores digitais.
 *
 * Banco: `bukowiski_memory` no Postgres do Coolify (postgres-thribus, VPS Contabo),
 * tabela `memory_facts` (agent_id, category, entity, fact, confidence, active...).
 * O Postgres NÃO é exposto na internet, então a ponte (que roda no Mac) chega nele
 * por um TÚNEL SSH: descobre o IP do container na rede Docker no boot e abre
 * `ssh -L <porta local>:<ip do container>:5432`. O pg client conecta em localhost.
 *
 * É a FONTE DA VERDADE da memória. A busca por relevância roda num índice local na
 * ponte (cortex-memory.mjs), recarregado daqui; o painel vê o espelho cortex_memory
 * no Supabase (tickMemorySync). Se o túnel cair, ensureMemory() reabre sozinho com
 * backoff (antes ficava fora até alguém reiniciar a ponte — caso de 19/12/2026).
 *
 * Env (todas opcionais — sem elas a memória fica desligada e a ponte avisa):
 *   MEMORY_ENABLED=1
 *   MEMORY_SSH_HOST="147.93.131.93"
 *   MEMORY_SSH_USER="root"
 *   MEMORY_SSH_KEY="~/.ssh/thribus_vps"
 *   MEMORY_PG_CONTAINER="postgres-thribus"   # pra descobrir o IP via docker inspect
 *   MEMORY_PG_DB="bukowiski_memory"
 *   MEMORY_PG_USER="postgres"
 *   MEMORY_PG_PASSWORD="..."                 # senha do Postgres (fica só aqui, no Mac)
 *   MEMORY_LOCAL_PORT="6543"                 # porta local do túnel
 */

import { spawn, execFile } from 'node:child_process';
import { homedir } from 'node:os';
import net from 'node:net';
import pg from 'pg';

const cfg = {
  enabled: process.env.MEMORY_ENABLED === '1',
  sshHost: process.env.MEMORY_SSH_HOST || '147.93.131.93',
  sshUser: process.env.MEMORY_SSH_USER || 'root',
  sshKey: (process.env.MEMORY_SSH_KEY || '~/.ssh/thribus_vps').replace(/^~/, homedir()),
  container: process.env.MEMORY_PG_CONTAINER || 'postgres-thribus',
  db: process.env.MEMORY_PG_DB || 'bukowiski_memory',
  user: process.env.MEMORY_PG_USER || 'postgres',
  password: process.env.MEMORY_PG_PASSWORD || '',
  localPort: Number(process.env.MEMORY_LOCAL_PORT || 6543),
};

let pool = null;
let tunnel = null; // child process do ssh -L
let ready = false;

const sshArgs = (extra) => ['-i', cfg.sshKey, '-o', 'StrictHostKeyChecking=no', '-o', 'BatchMode=yes', ...extra];

// IP atual do container na rede Docker (pode mudar a cada restart → descobrir no boot).
function containerIp() {
  return new Promise((resolve, reject) => {
    const fmt = "{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}";
    const remote = `docker inspect -f '${fmt}' ${cfg.container}`;
    execFile('ssh', sshArgs([`${cfg.sshUser}@${cfg.sshHost}`, remote]), { timeout: 15000 }, (err, stdout) => {
      if (err) return reject(err);
      const ip = String(stdout).trim().split(/\s+/)[0];
      if (!ip) return reject(new Error('IP do container não encontrado'));
      resolve(ip);
    });
  });
}

// Espera a porta local do forward REALMENTE aceitar conexão (poll), em vez de um
// timeout fixo — o túnel SSH pode levar alguns segundos pra subir.
function waitPort(port, timeoutMs = 15000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tryOnce = () => {
      const sock = net.connect({ host: '127.0.0.1', port }, () => { sock.end(); resolve(); });
      sock.once('error', () => {
        sock.destroy();
        if (Date.now() - start > timeoutMs) reject(new Error('porta do túnel não abriu a tempo'));
        else setTimeout(tryOnce, 300);
      });
    };
    tryOnce();
  });
}

function openTunnel(ip) {
  return new Promise((resolve, reject) => {
    // -N: sem comando remoto; ExitOnForwardFailure: morre se o forward falhar (porta
    // local ocupada etc.); ServerAlive: derruba túnel morto pra reconectar no boot.
    const child = spawn('ssh', sshArgs([
      '-N', '-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=30', '-o', 'ServerAliveCountMax=3',
      '-L', `${cfg.localPort}:${ip}:5432`, `${cfg.sshUser}@${cfg.sshHost}`,
    ]), { stdio: ['ignore', 'ignore', 'pipe'] });
    let exited = false;
    child.stderr.on('data', (d) => console.error('[memory ssh]', String(d).trim()));
    child.on('exit', () => { exited = true; ready = false; });
    // Sem este listener, um erro de spawn (ENOENT/recurso pós-boot) vira 'error'
    // sem handler → uncaughtException → mata o Node. Loga e rejeita a promise
    // (initMemory tem try/catch e segue sem memória).
    child.on('error', (e) => { ready = false; if (!exited) reject(e); });
    waitPort(cfg.localPort)
      .then(() => { if (exited) reject(new Error('túnel ssh saiu antes de abrir')); else resolve(child); })
      .catch(reject);
  });
}

/** Abre túnel + pool. Best-effort: devolve false se não der (ponte segue sem memória). */
export async function initMemory() {
  if (!cfg.enabled) { console.log('[memory] desligada (defina MEMORY_ENABLED=1 + envs)'); return false; }
  if (!cfg.password) { console.error('[memory] sem MEMORY_PG_PASSWORD — desligada'); return false; }
  try {
    const ip = await containerIp();
    tunnel = await openTunnel(ip);
    pool = new pg.Pool({
      host: '127.0.0.1', port: cfg.localPort, database: cfg.db, user: cfg.user, password: cfg.password,
      max: 2, idleTimeoutMillis: 30000, connectionTimeoutMillis: 8000,
    });
    // pg emite 'error' em cliente idle (ex.: túnel ssh cai com rede instável no
    // boot). Sem este listener o evento vira uncaughtException → mata o Node.
    pool.on('error', (e) => { console.error('[memory pool]', e.message); ready = false; });
    await pool.query('select 1');
    ready = true;
    console.log(`[memory] no ar · ${cfg.db}.memory_facts via túnel ssh (container ${cfg.container} ${ip}:5432 → localhost:${cfg.localPort})`);
    return true;
  } catch (e) {
    console.error('[memory] init falhou (segue sem memória):', e.message);
    ready = false;
    return false;
  }
}

/** Todos os fatos (pra o espelho cortex_memory no Supabase do painel). */
export async function listAllFacts() {
  if (!ready || !pool) return null; // null = indisponível (não confundir com "vazio")
  try {
    const { rows } = await pool.query(
      `select id, agent_id, category, entity, fact, confidence, active, updated_at
         from memory_facts order by id`,
    );
    return rows;
  } catch (e) {
    console.error('[memory] listAllFacts falhou:', e.message);
    return null;
  }
}

/** Fato novo. Devolve { id, updated_at }. Lança se falhar (o caller enfileira). */
export async function insertFact(agentId, f) {
  if (!ready || !pool) throw new Error('memória indisponível');
  const { rows } = await pool.query(
    `insert into memory_facts (agent_id, category, entity, fact, confidence)
     values ($1, $2, $3, $4, $5) returning id, updated_at`,
    [agentId, f.category || null, f.entity || null, f.fact, Number(f.confidence) || 0.8],
  );
  return rows[0];
}

/** Muda confiança e/ou ativo de um fato. Lança se falhar (o caller enfileira). */
export async function patchFact(id, { confidence = null, active = null }) {
  if (!ready || !pool) throw new Error('memória indisponível');
  await pool.query(
    `update memory_facts
        set confidence = coalesce($2, confidence), active = coalesce($3, active), updated_at = now()
      where id = $1`,
    [id, confidence, active],
  );
}

/**
 * Aplica uma op vinda do painel (cortex_memory.pending_op) na VPS.
 * op: { pending_op, remote_id, agent_id, category, entity, fact, confidence, active }
 * Devolve { remoteId } no create; {} nos demais. Lança se falhar (o caller trata).
 */
export async function applyOp(op) {
  if (!ready || !pool) throw new Error('memória indisponível');
  if (op.pending_op === 'create') {
    const { rows } = await pool.query(
      `insert into memory_facts (agent_id, category, entity, fact, confidence, active)
       values ($1,$2,$3,$4,$5,$6) returning id`,
      [op.agent_id, op.category || null, op.entity || null, String(op.fact || '').trim(),
       Number(op.confidence) || 0.8, op.active !== false],
    );
    return { remoteId: rows[0].id };
  }
  if (op.pending_op === 'update') {
    if (!op.remote_id) return {};
    await pool.query(
      `update memory_facts set category=$2, entity=$3, fact=$4, confidence=$5, active=$6, updated_at=now()
        where id=$1`,
      [op.remote_id, op.category || null, op.entity || null, String(op.fact || '').trim(),
       Number(op.confidence) || 0.8, op.active !== false],
    );
    return {};
  }
  if (op.pending_op === 'delete') {
    if (op.remote_id) await pool.query('delete from memory_facts where id=$1', [op.remote_id]);
    return {};
  }
  throw new Error(`op desconhecida: ${op.pending_op}`);
}

export async function closeMemory() {
  const p = pool;
  const t = tunnel;
  pool = null;
  tunnel = null;
  ready = false;
  try { await p?.end(); } catch { /* ok */ }
  try { t?.kill('SIGTERM'); } catch { /* ok */ }
}

// Reconexão: o túnel cai com rede instável e nada o reabria (memória ficou fora de
// 19/12 até o próximo restart). Chamado a cada ciclo do sync; tenta de novo com
// backoff de 15 s → 5 min enquanto estiver fora.
let reconnecting = false;
let lastAttempt = 0;
let backoffMs = 15_000;
export async function ensureMemory() {
  if (!cfg.enabled || !cfg.password || ready || reconnecting) return ready;
  if (Date.now() - lastAttempt < backoffMs) return false;
  reconnecting = true;
  lastAttempt = Date.now();
  try {
    await closeMemory();
    const ok = await initMemory();
    backoffMs = ok ? 15_000 : Math.min(backoffMs * 2, 300_000);
    if (ok) console.log('[memory] banco da VPS reconectado');
    return ok;
  } finally {
    reconnecting = false;
  }
}

export const memoryReady = () => ready;
