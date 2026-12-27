import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAppStore } from '@/hooks/useAppStore';
import type { AccessAgent } from '@/lib/skillCatalog';
import { fromHttp, indexUsage, type CatalogTool, type ToolAgent, type ToolUse } from '@/lib/toolCatalog';
import { listSkillTeam } from '@/services/cortexSkills';
import { listCortexTools, listToolAgents, listToolUsage, subscribeCortexTools, updateCortexTool, type ToolPatch } from '@/services/cortexTools';
import type { Sector } from '@/types';

/** Ferramentas internas (só super-admin) + as HTTP que o usuário já enxerga. */
export function useToolCatalog(admin: boolean) {
  const addToast = useAppStore((s) => s.addToast);
  const http = useAppStore((s) => s.tools);
  const mine = useAppStore((s) => s.agents);
  const [everyone, setEveryone] = useState<ToolAgent[] | null>(null);
  const [internal, setInternal] = useState<CatalogTool[]>([]);
  const [team, setTeam] = useState<{ agents: AccessAgent[]; sectors: Sector[] }>({ agents: [], sectors: [] });
  const [uses, setUses] = useState<ToolUse[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refetch = useCallback(async () => {
    try { setInternal(await listCortexTools()); setError(null); } catch (e) { setError((e as Error).message); }
  }, []);

  useEffect(() => {
    if (!admin) return;
    listSkillTeam().then(setTeam).catch((e) => setError((e as Error).message));
    listToolAgents().then(setEveryone).catch((e) => setError((e as Error).message));
    listToolUsage().then(setUses).catch((e) => setError(`Uso por colaborador fora do ar: ${(e as Error).message}`));
    refetch();
    return subscribeCortexTools(refetch);
  }, [admin, refetch]);

  const patch = useCallback(async (id: string, p: ToolPatch) => {
    setInternal((prev) => prev.map((t) => (t.id === id ? { ...t, ...p } : t)));
    try { await updateCortexTool(id, p); } catch (e) { addToast(`Não salvou: ${(e as Error).message}`, 'red'); await refetch(); }
  }, [addToast, refetch]);

  const tools = useMemo(() => [...internal, ...http.map(fromHttp)], [internal, http]);
  const usage = useMemo(() => indexUsage(uses ?? []), [uses]);
  return { tools, agents: everyone ?? mine, team, usage, usageReady: uses !== null, error, patch };
}
