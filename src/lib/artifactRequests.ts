/** Pedidos de chat que os botões do painel de artifact mandam pro colaborador. */
interface Target { title: string; format?: 'html' | 'md'; version?: number; file?: string | null }

const where = (a: Target) => (a.file ? ` O arquivo desta versão é ${a.file}.` : '');

export function publishRequest(a: Target): string {
  if (a.format === 'html') {
    return `Publica no Hub Thribus a página "${a.title}"${a.version ? ` (versão ${a.version})` : ''}, do jeito que está, e me devolve o link de compartilhamento.${where(a)}`;
  }
  return `Publica este relatório no Hub Thribus: "${a.title}" (o artefato/relatório que você acabou de me mostrar).${where(a)} Gera no padrão de relatório Thribus e me devolve o link de compartilhamento pro cliente.`;
}

export function restoreRequest(a: Target & { key: string; version: number }): string {
  const copy = a.format === 'html' && a.file
    ? ` Copie esse arquivo por cima do original da página (${a.key}.html, ou o nome com que você a salvou) e mande o bloco com o nome do original. Não edite a cópia.`
    : '';
  return `Volta "${a.title}" para a versão ${a.version} e me mostra o artifact de novo.${where(a)}${copy}`;
}
