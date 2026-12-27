import { useCallback, useEffect, useState } from 'react';
import type { AccessAgent, CatalogSkill } from '@/lib/skillCatalog';
import { cortexSkillsConfigured, listCortexSkills, listSkillTeam, subscribeCortexSkills, updateSkill, type SkillPatch } from '@/services/cortexSkills';
import { useAppStore } from '@/hooks/useAppStore';
import type { Sector } from '@/types';

export interface SkillCatalogData {
  skills: CatalogSkill[];
  agents: AccessAgent[];
  sectors: Sector[];
  loading: boolean;
  error: string | null;
  refetch: () => Promise<void>;
  patch: (id: string, patch: SkillPatch) => Promise<void>;
}

/** Só o super-admin enxerga o catálogo (RLS); `active` evita a consulta pros demais. */
export function useSkillCatalog(active: boolean): SkillCatalogData {
  const addToast = useAppStore((s) => s.addToast);
  const [skills, setSkills] = useState<CatalogSkill[]>([]);
  const [team, setTeam] = useState<{ agents: AccessAgent[]; sectors: Sector[] }>({ agents: [], sectors: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refetch = useCallback(async () => {
    try { setSkills(await listCortexSkills()); setError(null); } catch (e) { setError((e as Error).message); }
  }, []);

  useEffect(() => {
    if (!active || !cortexSkillsConfigured) { setLoading(false); return; }
    setLoading(true);
    listSkillTeam().then(setTeam).catch((e) => setError((e as Error).message));
    refetch().finally(() => setLoading(false));
    return subscribeCortexSkills(refetch);
  }, [active, refetch]);

  // Edição a caminho do Mac: confere até a ponte confirmar, mesmo se o realtime cair.
  const syncing = skills.some((s) => s.syncState === 'pending' || s.syncState === 'force' || s.syncState === 'reload');
  useEffect(() => {
    if (!syncing) return;
    const t = setInterval(refetch, 4000);
    return () => clearInterval(t);
  }, [syncing, refetch]);

  const patch = useCallback(async (id: string, p: SkillPatch) => {
    setSkills((prev) => prev.map((s) => (s.id === id ? { ...s, ...p } : s)));
    try { await updateSkill(id, p); } catch (e) { addToast(`Não salvou: ${(e as Error).message}`, 'red'); await refetch(); }
  }, [addToast, refetch]);

  return { skills, ...team, loading, error, refetch, patch };
}
