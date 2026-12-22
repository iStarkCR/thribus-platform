/** Métricas dos sites públicos (`tracked_sites` + RPC `site_metrics_summary`). */
import { supabase } from '@/lib/supabase';
import type { DailyPoint, DayRange } from '@/lib/siteMetrics';

export interface TrackedSite {
  id: string;
  name: string;
  domain: string;
  /** Caminho → nome da página. */
  pages: Record<string, string>;
}

export interface VisitRow {
  name: string;
  visits: number;
  leads: number;
}

export interface SiteSummary {
  totals: { visits: number; views: number; leads: number };
  daily: DailyPoint[];
  pages: Array<{ path: string; views: number; clicks: number }>;
  sources: VisitRow[];
  campaigns: VisitRow[];
  devices: VisitRow[];
  profiles: Array<{ name: string; chosen: number; clicks: number }>;
  needs: Array<{ name: string; clicks: number }>;
}

/** A RLS decide: super-admin vê todos, membro vê os sites do workspace dele. */
export async function listTrackedSites(): Promise<TrackedSite[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.from('tracked_sites').select('id, name, domain, pages').order('name');
  if (error) throw new Error(error.message);
  return (data ?? []) as TrackedSite[];
}

export async function getSiteSummary(siteId: string, range: DayRange): Promise<SiteSummary> {
  if (!supabase) throw new Error('Supabase não configurado');
  const { data, error } = await supabase.rpc('site_metrics_summary', {
    p_site: siteId,
    p_from: range.from,
    p_to: range.to,
  });
  if (error) throw new Error(error.message);
  return data as SiteSummary;
}
