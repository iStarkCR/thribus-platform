/**
 * Nomes das tools do modo voz — contrato com supabase/functions/_shared/voiceTools.ts
 * (onde ficam as definições completas, usadas por realtime-session e voice-claude).
 */
export const VOICE_TOOL = {
  delegate: 'perguntar_bukowiski',
  end: 'encerrar_voz',
} as const;

/** Lê o `pedido` dos argumentos de perguntar_bukowiski (string JSON ou objeto já parseado). */
export function readPedido(args: unknown): string {
  let obj: unknown = args;
  if (typeof args === 'string') {
    try { obj = JSON.parse(args || '{}'); } catch { return ''; }
  }
  const p = (obj as { pedido?: unknown } | null)?.pedido;
  return typeof p === 'string' ? p : p == null ? '' : String(p);
}
