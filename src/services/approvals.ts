/**
 * Decisões pendentes do CEO, num lugar só:
 *  - gates do Time Interno (`internal_authorizations` pendentes) e planos de
 *    projeto aguardando aprovação (`internal_projects`) — a decisão vira um
 *    comando em `internal_commands`, que o orchestrator do daemon executa;
 *  - aprovações de ferramenta dos colaboradores (`tool_approvals`).
 */
import { supabase } from '@/lib/supabase';
import { listApprovals, reviewApproval } from '@/services/integrations';

export type ApprovalKind = 'auth' | 'plan' | 'tool';

export interface PendingApproval {
  /** Único entre os três tipos (`kind:id`). */
  key: string;
  kind: ApprovalKind;
  id: string;
  title: string;
  detail: string;
  /** Slug/id do colaborador que pediu (null = plano do Bukowiski). */
  agentRef: string | null;
  requestedAt: string;
}

interface AuthRow {
  id: string;
  category: string | null;
  summary: string;
  created_at: string;
  internal_project_tasks: { agent_slug: string | null; title: string | null } | null;
}

interface PlanRow {
  id: string;
  title: string;
  est_cost_usd: number | null;
  updated_at: string;
}

export async function listPendingApprovals(workspaceId: string | null): Promise<PendingApproval[]> {
  if (!supabase) return [];
  const [auths, plans, tools] = await Promise.all([
    supabase
      .from('internal_authorizations')
      .select('id, category, summary, created_at, internal_project_tasks(agent_slug, title)')
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(20),
    supabase
      .from('internal_projects')
      .select('id, title, est_cost_usd, updated_at')
      .eq('status', 'awaiting_approval')
      .order('updated_at', { ascending: false })
      .limit(20),
    workspaceId ? listApprovals(workspaceId, 30).catch(() => []) : Promise.resolve([]),
  ]);
  if (auths.error) throw auths.error;
  if (plans.error) throw plans.error;

  const out: PendingApproval[] = [];
  for (const r of (auths.data ?? []) as unknown as AuthRow[]) {
    out.push({
      key: `auth:${r.id}`,
      kind: 'auth',
      id: r.id,
      title: r.summary || r.internal_project_tasks?.title || 'Autorização pendente',
      detail: r.category ? `gate · ${r.category}` : 'gate de execução',
      agentRef: r.internal_project_tasks?.agent_slug ?? null,
      requestedAt: r.created_at,
    });
  }
  for (const r of (plans.data ?? []) as PlanRow[]) {
    const cost = r.est_cost_usd != null ? ` · ~US$ ${Number(r.est_cost_usd).toFixed(2)}` : '';
    out.push({
      key: `plan:${r.id}`,
      kind: 'plan',
      id: r.id,
      title: `Plano: ${r.title}`,
      detail: `projeto do time interno${cost}`,
      agentRef: null,
      requestedAt: r.updated_at,
    });
  }
  for (const t of tools) {
    if (t.status !== 'pending') continue;
    out.push({
      key: `tool:${t.id}`,
      kind: 'tool',
      id: t.id,
      title: `${t.toolName}${t.reason ? ` · ${t.reason}` : ''}`,
      detail: 'uso de ferramenta',
      agentRef: t.agentId || null,
      requestedAt: t.requestedAt,
    });
  }
  return out.sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));
}

/** Aprova/recusa. Gate e plano viram comando pro orchestrator; ferramenta é revisada direto. */
export async function decideApproval(item: PendingApproval, approve: boolean, reviewer: string): Promise<void> {
  if (item.kind === 'tool') {
    await reviewApproval({ id: item.id, decision: approve ? 'approved' : 'rejected', reviewedBy: reviewer });
    return;
  }
  if (!supabase) throw new Error('Supabase não configurado');
  const type = approve ? 'approve' : 'reject';
  const row: { type: string; payload?: { authorization_id: string }; project_id?: string } = item.kind === 'auth'
    ? { type, payload: { authorization_id: item.id } }
    : { type, project_id: item.id };
  const { error } = await supabase.from('internal_commands').insert(row);
  if (error) throw error;
}

let seq = 0;
/** Gates e planos chegam por realtime; `tool_approvals` não está na publicação (quem chama faz polling). */
export function subscribeApprovals(onChange: () => void): () => void {
  const sb = supabase;
  if (!sb) return () => {};
  const ch = sb
    .channel(`approvals:${++seq}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'internal_authorizations' }, () => onChange())
    .on('postgres_changes', { event: '*', schema: 'public', table: 'internal_projects' }, () => onChange())
    .subscribe();
  return () => { sb.removeChannel(ch); };
}
