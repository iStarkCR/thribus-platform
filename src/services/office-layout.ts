/**
 * Layout do Escritório 3D por empresa: overrides do modo decoração sobre a planta
 * procedural (engine/decor.ts). Escopo = (workspace, empresa crua do OfficeView).
 *
 * Supabase (`office_layouts`) quando configurado + logado + com workspace. Sem isso,
 * ou com a tabela ausente / acesso negado, tudo cai para localStorage
 * (`office:layout:<workspace|local>:<empresa>`), que também serve de cache do remoto.
 * Um save que o servidor não confirmou fica marcado como pendente no cache e sobe no
 * próximo load (em vez de ser apagado por um remoto vazio ou mais velho).
 *
 * Rascunho (`office:layout-draft:<workspace|local>:<empresa>`): a sessão de decoração
 * não salva, gravada a cada edição pelo OfficeView. Sobrevive a trocar de aba, navegar
 * ou recarregar; o painel oferece "Recuperar rascunho" ao reabrir o modo decoração.
 */
import { supabase } from '@/lib/supabase';
import type { DecorOverrides } from '@/components/office/engine/types';
import { emptyDecor, isDecorEmpty, sanitizeDecor } from '@/components/office/engine/decor';

export interface OfficeLayoutScope {
  workspaceId: string | null;
  /** Chave crua da empresa (`agents.client` aparado ou 'Sem empresa'), não o rótulo exibido. */
  companyKey: string;
}

export type OfficeLayoutSource = 'remote' | 'local';

export interface OfficeLayoutRecord {
  data: DecorOverrides;
  source: OfficeLayoutSource;
  updatedAt: string | null;
  updatedBy: string | null;
}

const TABLE = 'office_layouts';
// O client consulta VITE_SUPABASE_SCHEMA; o realtime precisa escutar o mesmo schema.
const SCHEMA = (import.meta.env.VITE_SUPABASE_SCHEMA ?? 'public') as string;
const LOCAL_PREFIX = 'office:layout:';

/** Tabela ausente nesta sessão (migration não aplicada): para de tentar o remoto. */
let remoteDisabled = false;

const localKey = (s: OfficeLayoutScope) => `${LOCAL_PREFIX}${s.workspaceId ?? 'local'}:${s.companyKey}`;

function canUseRemote(s: OfficeLayoutScope, userId: string | null): boolean {
  return !!supabase && !!s.workspaceId && !!userId && !remoteDisabled;
}

// supabase-js devolve `error` como objeto JSON simples ({code, message}), não Error:
// a checagem precisa ler os campos do objeto.
function errorInfo(err: unknown): { code: string; message: string } {
  if (err && typeof err === 'object') {
    const o = err as { code?: unknown; message?: unknown };
    return { code: typeof o.code === 'string' ? o.code : '', message: typeof o.message === 'string' ? o.message : '' };
  }
  return { code: '', message: String(err ?? '') };
}

/** Tabela/coluna inexistente (migration ausente ou aplicada pela metade). */
export function isMissingTableError(err: unknown): boolean {
  const { code, message } = errorInfo(err);
  if (code === 'PGRST205' || code === '42P01' || code === 'PGRST204' || code === '42703') return true;
  return /could not find the table|relation .* does not exist/i.test(message);
}

/** RLS negou ou o JWT não vale (anônimo, expirado). */
export function isDeniedError(err: unknown): boolean {
  const { code, message } = errorInfo(err);
  if (code === '42501' || code === 'PGRST301' || code === 'PGRST302' || code === 'PGRST303') return true;
  return /row-level security|permission denied/i.test(message);
}

/**
 * Chave canônica (chaves ordenadas) para comparar layouts: o jsonb do Postgres
 * reordena as chaves dos objetos, então JSON.stringify direto não serve. '' = sem alterações.
 */
export function decorKey(ov: DecorOverrides | null | undefined): string {
  if (!ov || isDecorEmpty(ov)) return '';
  return stableStringify(ov);
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const parts = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`);
    return `{${parts.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function normalized(raw: unknown): DecorOverrides | null {
  const data = sanitizeDecor(raw);
  return data && !isDecorEmpty(data) ? data : null;
}

interface LocalEntry {
  /** null = planta padrão (só fica guardada enquanto pendente). */
  data: DecorOverrides | null;
  updatedAt: string | null;
  /** Gravado só neste navegador: o servidor ainda não confirmou. */
  pending: boolean;
}

function readLocal(s: OfficeLayoutScope): LocalEntry | null {
  try {
    const raw = localStorage.getItem(localKey(s));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { data?: unknown; updatedAt?: unknown; pending?: unknown };
    // Inválido (ex.: versão futura) nunca vira "pendente vazio": subiria apagando o remoto.
    const clean = sanitizeDecor(parsed.data);
    if (!clean) return null;
    const data = isDecorEmpty(clean) ? null : clean;
    const pending = parsed.pending === true;
    if (!data && !pending) return null;
    return { data, updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null, pending };
  } catch {
    return null;
  }
}

/** Gravações por escopo: um load cujo SELECT começou antes de uma delas está velho. */
const localWrites = new Map<string, number>();

function writeLocal(s: OfficeLayoutScope, data: DecorOverrides | null, pending = false): void {
  const k = localKey(s);
  localWrites.set(k, (localWrites.get(k) ?? 0) + 1);
  try {
    if (pending || (data && !isDecorEmpty(data))) {
      localStorage.setItem(k, JSON.stringify({ data: data ?? emptyDecor(), updatedAt: new Date().toISOString(), ...(pending && { pending: true }) }));
    } else localStorage.removeItem(k);
  } catch {
    /* quota/privado */
  }
}

function localRecord(s: OfficeLayoutScope): OfficeLayoutRecord | null {
  const hit = readLocal(s);
  return hit?.data ? { data: hit.data, source: 'local', updatedAt: hit.updatedAt, updatedBy: null } : null;
}

/** Leitura síncrona do cache local (aplicada antes do 1º build para evitar reconstruir duas vezes). */
export function readCachedOfficeLayout(s: OfficeLayoutScope): DecorOverrides | null {
  return readLocal(s)?.data ?? null;
}

/**
 * Layout salvo da empresa, ou null (planta padrão). Remoto é a verdade: sem linha lá,
 * o cache local é apagado (outra pessoa pode ter restaurado o padrão). Exceção: um save
 * pendente deste navegador mais novo que o remoto é enviado agora e prevalece.
 */
export async function loadOfficeLayout(s: OfficeLayoutScope, userId: string | null): Promise<OfficeLayoutRecord | null> {
  const sb = supabase;
  if (!sb || !canUseRemote(s, userId)) return localRecord(s);
  const k = localKey(s);
  const seq = localWrites.get(k) ?? 0;
  const { data, error } = await sb
    .from(TABLE)
    .select('data, updated_at, updated_by')
    .eq('workspace_id', s.workspaceId)
    .eq('company_key', s.companyKey)
    .maybeSingle();
  if (error) {
    if (isMissingTableError(error)) {
      remoteDisabled = true;
      return localRecord(s);
    }
    if (isDeniedError(error)) return localRecord(s);
    throw error;
  }
  // Um save ou evento realtime gravou este escopo depois do SELECT começar: ele é mais novo.
  if ((localWrites.get(k) ?? 0) !== seq) return localRecord(s);
  const row = data as { data: unknown; updated_at: string | null; updated_by: string | null } | null;
  const local = readLocal(s);
  if (local?.pending) {
    // Date.parse: o Postgres devolve '+00:00' com microssegundos; o local é ISO com 'Z'.
    const remoteTime = row?.updated_at ? Date.parse(row.updated_at) || 0 : 0;
    if (!row || !local.updatedAt || Date.parse(local.updatedAt) > remoteTime) {
      const where = await saveOfficeLayout(s, local.data ?? emptyDecor(), userId).catch(() => 'local' as const);
      return local.data ? { data: local.data, source: where, updatedAt: local.updatedAt, updatedBy: null } : null;
    }
  }
  const parsed = row ? normalized(row.data) : null;
  writeLocal(s, parsed);
  if (!row || !parsed) return null;
  return { data: parsed, source: 'remote', updatedAt: row.updated_at, updatedBy: row.updated_by };
}

/**
 * Grava o layout (sempre também no localStorage). Retorna onde ficou salvo:
 * 'remote' no banco, 'local' só neste navegador (sem login/workspace, tabela ausente
 * ou sem permissão). Outros erros do banco são lançados (o cache local já foi gravado,
 * como pendente).
 */
export async function saveOfficeLayout(s: OfficeLayoutScope, data: DecorOverrides, userId: string | null): Promise<OfficeLayoutSource> {
  const sb = supabase;
  // Pendente até o servidor confirmar (sem Supabase configurado nunca haverá servidor).
  writeLocal(s, data, !!sb && !!s.workspaceId);
  const k = localKey(s);
  const seq = localWrites.get(k);
  if (!sb || !canUseRemote(s, userId)) return 'local';
  // Layout vazio vira linha com data vazio (não DELETE): o realtime filtrado por
  // workspace não entrega DELETE, e assim as outras abas também voltam ao padrão.
  const { error } = await sb
    .from(TABLE)
    .upsert(
      { workspace_id: s.workspaceId, company_key: s.companyKey, data: isDecorEmpty(data) ? emptyDecor() : data, updated_by: userId },
      { onConflict: 'workspace_id,company_key' },
    );
  if (error) {
    if (isMissingTableError(error)) {
      remoteDisabled = true;
      return 'local';
    }
    if (isDeniedError(error)) return 'local';
    throw error;
  }
  // Confirmado: tira a marca de pendente, a menos que um save mais novo já tenha regravado.
  if (localWrites.get(k) === seq) writeLocal(s, data);
  return 'remote';
}

/** Volta a empresa para a planta padrão. */
export function resetOfficeLayout(s: OfficeLayoutScope, userId: string | null): Promise<OfficeLayoutSource> {
  return saveOfficeLayout(s, emptyDecor(), userId);
}

/**
 * Mudanças remotas no layout da empresa (outra aba/pessoa salvou). `null` = padrão.
 * O próprio save também volta como evento: compare com `decorKey` antes de aplicar.
 * Reconecta com backoff se o canal cair.
 */
let layoutSeq = 0;
export function subscribeOfficeLayout(
  s: OfficeLayoutScope,
  userId: string | null,
  onChange: (data: DecorOverrides | null) => void,
): () => void {
  const sb = supabase;
  const ws = s.workspaceId;
  if (!sb || !ws || !canUseRemote(s, userId)) return () => {};
  let channel: ReturnType<typeof sb.channel> | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;
  let closed = false;

  const onRow = (row: Record<string, unknown> | null | undefined) => {
    if (!row || row.company_key !== s.companyKey) return;
    const data = normalized(row.data);
    writeLocal(s, data);
    onChange(data);
  };

  const connect = () => {
    if (closed) return;
    // A empresa tem espaços/parênteses ('Thribus Tech (Interno)'): filtra por workspace
    // no servidor e compara a empresa aqui.
    const filter = `workspace_id=eq.${ws}`;
    const ch = sb
      // Nome único por assinante: o Supabase recusa `.on()` num canal já inscrito.
      .channel(`office-layout:${ws}:${++layoutSeq}`)
      .on('postgres_changes', { event: 'INSERT', schema: SCHEMA, table: TABLE, filter }, (p) => onRow(p.new))
      // Sem DELETE: o app nunca apaga (restaurar é upsert), e DELETE não aceita filtro
      // no realtime (chegaria de todos os workspaces).
      .on('postgres_changes', { event: 'UPDATE', schema: SCHEMA, table: TABLE, filter }, (p) => onRow(p.new));
    channel = ch;
    ch.subscribe((status) => {
      if (closed || ch !== channel) return;
      if (status === 'SUBSCRIBED') {
        attempt = 0;
        return;
      }
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        channel = null;
        // Remove já: o phoenix reentra sozinho em canais com erro, e um cleanup durante
        // o backoff não teria mais referência a este canal.
        void sb.removeChannel(ch);
        const delay = Math.min(15000, 1000 * 2 ** attempt++);
        retry = setTimeout(() => {
          retry = null;
          connect();
        }, delay);
      }
    });
  };

  connect();

  return () => {
    closed = true;
    if (retry) clearTimeout(retry);
    if (channel) void sb.removeChannel(channel);
    channel = null;
  };
}

// ─── Rascunho da sessão de decoração ─────────────────────────────────────────

const DRAFT_PREFIX = 'office:layout-draft:';
const draftKey = (s: OfficeLayoutScope) => `${DRAFT_PREFIX}${s.workspaceId ?? 'local'}:${s.companyKey}`;

export interface OfficeLayoutDraft {
  /** Pode ser vazio: a sessão restaurou a planta padrão. */
  data: DecorOverrides;
  savedAt: string | null;
}

export function readOfficeLayoutDraft(s: OfficeLayoutScope): OfficeLayoutDraft | null {
  try {
    const raw = localStorage.getItem(draftKey(s));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { data?: unknown; savedAt?: unknown };
    const data = sanitizeDecor(parsed.data);
    return data ? { data, savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : null } : null;
  } catch {
    return null;
  }
}

/** Grava (ou apaga, com null) o rascunho da empresa. */
export function writeOfficeLayoutDraft(s: OfficeLayoutScope, data: DecorOverrides | null): void {
  try {
    if (data) localStorage.setItem(draftKey(s), JSON.stringify({ data, savedAt: new Date().toISOString() }));
    else localStorage.removeItem(draftKey(s));
  } catch {
    /* quota/privado */
  }
}
