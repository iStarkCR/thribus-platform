import { useEffect, useRef, useState } from 'react';
import { finishConnection } from '@/services/connections';

/** Pra onde o serviço devolve o navegador depois da autorização. */
export function ConnectReturnPage() {
  const [text, setText] = useState('Concluindo a conexão…');
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return; // o código só vale uma vez
    sent.current = true;
    const params = new URLSearchParams(window.location.search);
    window.history.replaceState(null, '', window.location.pathname);
    finishConnection(params).then((app) => {
      if (!app) setText('Este pedido de conexão venceu. Volte à plataforma e conecte de novo.');
      else if (!params.get('code')) setText(`${app} não foi conectado: a autorização foi cancelada. Pode fechar esta aba.`);
      else { setText(`${app} autorizado. Pode fechar esta aba e voltar à plataforma.`); window.close(); }
    }).catch((e) => setText(`Não deu pra concluir: ${(e as Error).message}`));
  }, []);
  return (
    <main className="min-h-screen flex items-center justify-center bg-surface-0 p-6">
      <p role="status" className="max-w-sm text-center text-[14px] text-creme leading-relaxed">{text}</p>
    </main>
  );
}
