/**
 * Pedidos de código do painel (tabela code_requests) e acompanhamento dos PRs das conversas.
 * O painel grava o pedido, a ponte resolve na pasta da conversa e a linha some em 5 min.
 */
import { changes, fileDiff, readText, restore, restorePlan, writeText } from './code-work.mjs';
import { branchInfo, fixRequest, mergePr, nextPrAction, readPr } from './code-pr.mjs';
import { transcriptFolder } from './transcript-folder.mjs';
import { listWorkFiles } from './work-files.mjs';

const FRESH_MS = 60_000; // pedido feito com a ponte fora do ar não roda depois
const KEEP_MS = 5 * 60_000;
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const COLS = 'id,agent_id,user_id,working_dir,isolate,side_of,pr_watch,source,claude_session_id';

export function makeCodeRequests({ sb, isTeam, owners, dirOf, previews, previewOn = true }) {
  async function assertQuiet(session) {
    const { data } = await sb.from('collaborator_messages').select('session_id').in('status', ['pending', 'processing']).eq('role', 'user');
    const ids = [...new Set((data ?? []).map((m) => m.session_id).filter(Boolean))];
    if (ids.includes(session.id)) throw new Error('espere a resposta terminar, ou pare, antes de voltar os arquivos');
    if (session.isolate || !ids.length) return;
    const { data: busy } = await sb.from('chat_sessions').select('id').in('id', ids).eq('working_dir', session.working_dir).eq('isolate', false);
    if (busy?.length) throw new Error('outra conversa está trabalhando nesta mesma pasta; espere ela terminar');
  }
  const setWatch = (id, watch) => sb.from('chat_sessions').update({ pr_watch: watch }).eq('id', id);

  const OPS = {
    info: async (s, at) => ({ cwd: at.cwd, isolated: at.isolated, ...(await branchInfo(at.cwd)) }),
    changes: (s, at, a) => changes(at.cwd, { from: a.from, to: a.to, isolated: at.isolated }),
    diff: (s, at, a) => fileDiff(at.cwd, a),
    files: async (s, at) => ({ files: await listWorkFiles(at.cwd) }),
    read: (s, at, a) => readText(at.cwd, a.path),
    write: (s, at, a) => writeText(at.cwd, a),
    restore_plan: async (s, at, a) => ({ files: await restorePlan(at.cwd, s.id, a.point) }),
    restore: async (s, at, a) => {
      await assertQuiet(s);
      const r = await restore(at.cwd, s.id, a.point);
      const { error } = await sb.from('collaborator_messages').insert({
        session_id: s.id, agent_id: s.agent_id, user_id: s.user_id, role: 'assistant', status: 'done', channel: 'thribus',
        content: `Arquivos voltados a um ponto anterior (${r.files} ${r.files === 1 ? 'arquivo' : 'arquivos'}).`,
        meta: { type: 'files_restored', point: r.undo },
      });
      if (error) console.error('[código] aviso do retorno:', error.message);
      return r;
    },
    pr: async (s, at) => ({ pr: await readPr(at.cwd), watch: s.pr_watch ?? null, ...(await branchInfo(at.cwd)) }),
    pr_watch: async (s, at, a) => {
      const pr = await readPr(at.cwd);
      if (!pr) throw new Error('esta conversa ainda não tem PR');
      const watch = { ...(s.pr_watch?.number === pr.number ? s.pr_watch : {}), number: pr.number, on: Boolean(a.on), merge: Boolean(a.on && a.merge), tries: 0, asked: null };
      await setWatch(s.id, watch);
      return { watch };
    },
    pr_merge: async (s, at) => {
      const pr = await readPr(at.cwd);
      if (!pr) throw new Error('esta conversa ainda não tem PR');
      await mergePr(at.cwd, pr);
      return { merged: true };
    },
    preview_start: (s, at) => previews.start(s.id, at.cwd),
    preview_stop: async (s) => ({ stopped: previews.stop(s.id) }),
    preview_status: async (s) => previews.status(s.id),
    preview_shot: (s, at, a) => previews.shot(s.id, a.path),
  };

  async function resolve(req) {
    const { data: s } = await sb.from('chat_sessions').select(COLS).eq('id', req.session_id).maybeSingle();
    if (!s || s.user_id !== req.user_id || !isTeam(s.agent_id)) throw new Error('conversa não encontrada');
    if (!Object.hasOwn(OPS, req.op)) throw new Error('pedido desconhecido; atualize a página');
    if (!previewOn && req.op.startsWith('preview_')) throw new Error('o preview está desligado na ponte');
    const noFolder = 'escolha uma pasta de trabalho pra esta conversa';
    if (!s.working_dir && req.op !== 'info') throw new Error(noFolder);
    if (!s.working_dir && s.source === 'claude_code') {
      // Só o caminho, pro app do Mac abrir o arquivo citado: ler e editar pelo painel continua pedindo pasta liberada.
      const cwd = await transcriptFolder(s.claude_session_id);
      if (!cwd) throw new Error('esta conversa veio do Claude Code e a pasta em que rodou não está mais registrada neste Mac');
      return { cwd, isolated: false, branch: null };
    }
    const at = await dirOf(s);
    if (!at?.cwd) throw new Error(s.working_dir ? 'a pasta desta conversa não está liberada' : noFolder);
    return OPS[req.op](s, at, req.args ?? {});
  }

  let polling = false;
  async function tick() {
    if (polling) return;
    polling = true;
    try {
      const { data: reqs, error } = await sb.from('code_requests').select('id,user_id,session_id,op,args')
        .eq('status', 'pending').in('user_id', owners()).gt('created_at', ago(FRESH_MS)).order('created_at', { ascending: true }).limit(10);
      if (error) throw error;
      for (const req of reqs ?? []) {
        const { data: mine } = await sb.from('code_requests').update({ status: 'running' }).eq('id', req.id).eq('status', 'pending').select('id');
        if (!mine?.length) continue;
        resolve(req)
          .then((result) => ({ status: 'done', result }), (e) => ({ status: 'error', error: String(e.message).slice(0, 500) }))
          .then((patch) => sb.from('code_requests').update({ ...patch, resolved_at: new Date().toISOString() }).eq('id', req.id))
          .then((r) => { if (r?.error) console.error('[código] resposta não gravada:', r.error.message); }, (e) => console.error('[código]', e.message));
      }
    } catch (e) {
      console.error('[código]', e.message);
    } finally {
      polling = false;
    }
  }
  const clean = () => sb.from('code_requests').delete().lt('created_at', ago(KEEP_MS)).then(() => {}, () => {});

  const say = (s, row) => sb.from('collaborator_messages').insert({ session_id: s.id, agent_id: s.agent_id, user_id: s.user_id, channel: 'thribus', ...row });

  async function followPr(s) {
    const { data: busy } = await sb.from('collaborator_messages').select('id').eq('session_id', s.id).in('status', ['pending', 'processing']).limit(1);
    if (busy?.length) return;
    const at = await dirOf(s);
    if (!at?.cwd) return;
    const watch = s.pr_watch;
    const pr = await readPr(at.cwd, watch.number);
    const todo = nextPrAction(pr, watch);
    const meta = { type: 'pr_update', number: watch.number, url: pr?.url };
    if (todo === 'stop') await setWatch(s.id, { ...watch, on: false });
    else if (todo === 'ok' && watch.tries) await setWatch(s.id, { ...watch, tries: 0, asked: null });
    else if (todo === 'fix') {
      await setWatch(s.id, { ...watch, tries: (watch.tries ?? 0) + 1, asked: pr.head });
      await say(s, { role: 'user', status: 'pending', content: fixRequest(pr), meta: { ...meta, type: 'pr_fix' } });
    } else if (todo === 'give_up') {
      await setWatch(s.id, { ...watch, on: false });
      await say(s, { role: 'assistant', status: 'done', meta, content: `O PR nº ${pr.number} continua falhando depois de ${watch.tries} correções. Parei de tentar sozinho; quer que eu investigue com você?` });
    } else if (todo === 'merge') {
      await mergePr(at.cwd, pr);
      await setWatch(s.id, { ...watch, on: false });
      await say(s, { role: 'assistant', status: 'done', meta, content: `Checks passaram e o PR nº ${pr.number} foi juntado na \`${pr.base}\`.` });
    }
  }

  let following = false;
  async function tickPrs() {
    if (following) return;
    following = true;
    try {
      const { data } = await sb.from('chat_sessions').select(COLS).eq('pr_watch->>on', 'true').in('user_id', owners()).is('archived_at', null).limit(20);
      for (const s of data ?? []) {
        if (isTeam(s.agent_id)) await followPr(s).catch((e) => console.error(`[pr] conversa ${s.id}:`, e.message));
      }
    } catch (e) {
      console.error('[pr]', e.message);
    } finally {
      following = false;
    }
  }

  /** PR nascido numa conversa isolada já entra acompanhado (o painel desliga). */
  async function adoptPr(sessionId, dir) {
    const { data: s } = await sb.from('chat_sessions').select('pr_watch').eq('id', sessionId).maybeSingle();
    if (!s || s.pr_watch) return;
    const pr = await readPr(dir);
    if (pr?.state === 'OPEN') await setWatch(sessionId, { number: pr.number, on: true, merge: false, tries: 0, asked: null });
  }

  return { tick, clean, tickPrs, adoptPr };
}
