import { useState } from 'react';
import { useAppStore } from '@/hooks/useAppStore';

/** Foto do colaborador; sem foto (ou se ela não carregar), a inicial. Preenche a caixa de quem chama. */
export function AgentFace({ id, name }: { id?: string | null; name: string }) {
  const url = useAppStore((s) => s.agents.find((a) => a.id === id)?.avatarUrl);
  const [failed, setFailed] = useState<string | null>(null);
  if (!url || url === failed) return <>{name.charAt(0).toUpperCase()}</>;
  return <img src={url} alt="" draggable={false} onError={() => setFailed(url)} className="w-full h-full rounded-[inherit] object-cover" />;
}
