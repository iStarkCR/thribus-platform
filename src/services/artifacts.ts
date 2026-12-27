/** Versões dos artifacts (artifact_versions, migration 20261227_chat_workspace.sql). Quem grava é a ponte. */
import { supabase } from '@/lib/supabase';

/** Sem o conteúdo: uma página passa de 800 KB, e a lista traz todas as versões. Ver loadArtifactContent. */
export interface ArtifactVersion {
  id: string; key: string; version: number; title: string; type: string | null; format: 'html' | 'md';
  file: string | null; sessionId: string | null; demandId: string | null; createdAt: string;
}

interface Row {
  id: string; key: string; version: number; title: string; type: string | null; format: 'html' | 'md';
  file: string | null; session_id: string | null; demand_id: string | null; created_at: string;
}

function failed(e: { message: string }): Error {
  console.error('[artifacts]', e.message);
  return new Error('Não consegui carregar este artifact. Confira a internet.');
}

/** Todas as versões do mesmo artifact, da mais nova pra mais antiga. Vazio quando ele não existe mais. */
export async function loadArtifact(id: string): Promise<ArtifactVersion[]> {
  if (!supabase) throw new Error('Supabase não configurado');
  const { data: one, error: missing } = await supabase.from('artifact_versions').select('key,session_id,demand_id').eq('id', id).maybeSingle();
  if (missing) throw failed(missing);
  if (!one) return [];
  const [owner, ownerId] = one.session_id ? ['session_id', one.session_id] : ['demand_id', one.demand_id];
  const { data, error } = await supabase.from('artifact_versions')
    .select('id,key,version,title,type,format,file,session_id,demand_id,created_at')
    .eq(owner, ownerId).eq('key', one.key).order('version', { ascending: false });
  if (error) throw failed(error);
  return (data as Row[]).map((r) => ({
    id: r.id, key: r.key, version: r.version, title: r.title, type: r.type, format: r.format,
    file: r.file, sessionId: r.session_id, demandId: r.demand_id, createdAt: r.created_at,
  }));
}

export async function loadArtifactContent(id: string): Promise<string> {
  if (!supabase) throw new Error('Supabase não configurado');
  const { data, error } = await supabase.from('artifact_versions').select('content').eq('id', id).maybeSingle();
  if (error) throw failed(error);
  if (!data) throw new Error('Esta versão não existe mais.');
  return data.content as string;
}
