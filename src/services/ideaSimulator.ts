/**
 * Simulador de Ideias — testa uma ideia de produto/negócio com personas sintéticas.
 *
 * Gera um lote de personas via Edge Function `idea-simulator-run` (gpt-4o-mini) e
 * sintetiza veredito/objeções/elogios/ângulos. Dá pra conversar 1:1 com cada
 * persona via `idea-simulator-chat`. São vozes de UMA IA simulando pontos de vista
 * — serve pra achar ângulos, não pra decidir.
 */

import { supabase } from '@/lib/supabase';

export type Stance = 'loves' | 'hates' | 'skeptical' | 'curious' | 'neutral';

export interface SimulationSummary {
  verdict: string;
  top_objections: string[];
  top_praises: string[];
  new_angles: string[];
}

export interface SimulationPersona {
  id: string;
  name: string;
  bio: string | null;
  stance: Stance;
  reactionText: string | null;
  createdAt: string;
}

export interface SimulationResult {
  id: string;
  ideaText: string;
  status: 'pending' | 'running' | 'done' | 'error';
  summary: SimulationSummary | null;
  personas: SimulationPersona[];
}

export interface SimulationListItem {
  id: string;
  ideaText: string;
  status: 'pending' | 'running' | 'done' | 'error';
  summary: SimulationSummary | null;
  createdAt: string;
}

export interface PersonaMessage {
  role: 'user' | 'assistant';
  content: string;
  createdAt?: string;
}

interface PersonaRow {
  id: string;
  name: string;
  bio: string | null;
  stance: Stance;
  reaction_text: string | null;
  created_at: string;
}

function mapPersona(r: PersonaRow): SimulationPersona {
  return {
    id: r.id,
    name: r.name,
    bio: r.bio,
    stance: r.stance,
    reactionText: r.reaction_text,
    createdAt: r.created_at,
  };
}

/** Roda uma nova simulação: gera personas + síntese e persiste. */
export async function runSimulation(ideaText: string, personaCount?: number): Promise<SimulationResult> {
  if (!supabase) throw new Error('Supabase não configurado');
  const { data, error } = await supabase.functions.invoke('idea-simulator-run', {
    body: { idea_text: ideaText, persona_count: personaCount },
  });
  if (error) throw error;
  const payload = data as {
    id: string; idea_text: string; status: SimulationResult['status'];
    summary: SimulationSummary | null; personas: PersonaRow[]; error?: string;
  } | null;
  if (!payload || payload.error) throw new Error(payload?.error ?? 'resposta vazia da simulação');
  return {
    id: payload.id,
    ideaText: payload.idea_text,
    status: payload.status,
    summary: payload.summary,
    personas: (payload.personas ?? []).map(mapPersona),
  };
}

/** Lista simulações anteriores (mais recentes primeiro) pra barra lateral. */
export async function listSimulations(): Promise<SimulationListItem[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('idea_simulations')
    .select('id, idea_text, status, summary, created_at')
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) throw error;
  return (data as Array<{ id: string; idea_text: string; status: SimulationListItem['status']; summary: SimulationSummary | null; created_at: string }>).map((r) => ({
    id: r.id,
    ideaText: r.idea_text,
    status: r.status,
    summary: r.summary,
    createdAt: r.created_at,
  }));
}

/** Carrega uma simulação completa (com personas) pra reabrir no painel. */
export async function getSimulation(id: string): Promise<SimulationResult> {
  if (!supabase) throw new Error('Supabase não configurado');
  const { data: sim, error: simErr } = await supabase
    .from('idea_simulations')
    .select('id, idea_text, status, summary')
    .eq('id', id)
    .single();
  if (simErr) throw simErr;
  const { data: personas, error: pErr } = await supabase
    .from('idea_simulation_personas')
    .select('id, name, bio, stance, reaction_text, created_at')
    .eq('simulation_id', id)
    .order('created_at', { ascending: true });
  if (pErr) throw pErr;
  const s = sim as { id: string; idea_text: string; status: SimulationResult['status']; summary: SimulationSummary | null };
  return {
    id: s.id,
    ideaText: s.idea_text,
    status: s.status,
    summary: s.summary,
    personas: (personas as PersonaRow[]).map(mapPersona),
  };
}

/** Manda 1 mensagem pra uma persona específica e devolve a resposta dela. */
export async function chatWithPersona(personaId: string, message: string): Promise<string> {
  if (!supabase) throw new Error('Supabase não configurado');
  const { data, error } = await supabase.functions.invoke('idea-simulator-chat', {
    body: { persona_id: personaId, message },
  });
  if (error) throw error;
  const payload = data as { reply?: string; error?: string } | null;
  if (!payload || payload.error) throw new Error(payload?.error ?? 'resposta vazia da persona');
  return payload.reply ?? '';
}

/** Histórico do chat 1:1 com uma persona. */
export async function listPersonaMessages(personaId: string): Promise<PersonaMessage[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('idea_simulation_messages')
    .select('role, content, created_at')
    .eq('persona_id', personaId)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data as Array<{ role: 'user' | 'assistant'; content: string; created_at: string }>).map((m) => ({
    role: m.role,
    content: m.content,
    createdAt: m.created_at,
  }));
}
