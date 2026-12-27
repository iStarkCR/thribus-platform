/**
 * Quem a ponte atende: colaboradores e contas do ambiente (workspace) do Bukowiski, mais os
 * super admins. O nome da empresa em `agents.client` é texto livre, então sozinho não prova
 * nada; o ambiente e o dono da linha são garantidos pelo banco.
 */
export async function loadInternal(sb, { bossId, teamClient }) {
  const boss = await sb.from('agents').select('workspace_id').eq('id', bossId).maybeSingle();
  const workspace = boss.data?.workspace_id;
  if (!workspace) throw new Error(`time interno: ${boss.error?.message ?? 'ambiente do Bukowiski não encontrado'}`);
  const [team, members, admins] = await Promise.all([
    sb.from('agents').select('id').eq('client', teamClient).eq('workspace_id', workspace),
    sb.from('user_workspaces').select('user_id').eq('workspace_id', workspace),
    sb.from('app_user_profiles').select('user_id').eq('is_super_admin', true),
  ]);
  const error = team.error || members.error || admins.error;
  if (error) throw new Error(`time interno: ${error.message}`);
  return {
    teamIds: new Set(team.data.map((a) => a.id)),
    userIds: [...new Set([...members.data, ...admins.data].map((u) => u.user_id))],
  };
}
