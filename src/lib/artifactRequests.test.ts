import { describe, expect, it } from 'vitest';
import { restoreRequest } from './artifactRequests';

describe('voltar pra uma versão', () => {
  const page = { title: 'Simulador', format: 'html' as const, key: 'simulador', version: 1, file: '/out/artifacts/simulador-abcdef12-v1.html' };
  it('página: manda copiar por cima do original em vez de usar a cópia', () => {
    const text = restoreRequest(page);
    expect(text).toContain('O arquivo desta versão é /out/artifacts/simulador-abcdef12-v1.html.');
    expect(text).toMatch(/Copie esse arquivo por cima do original da página \(simulador\.html,.*Não edite a cópia\.$/);
  });
  it('documento ou versão sem cópia: só o pedido', () => {
    expect(restoreRequest({ ...page, format: 'md' })).not.toContain('Copie');
    expect(restoreRequest({ ...page, file: null })).toBe('Volta "Simulador" para a versão 1 e me mostra o artifact de novo.');
  });
});
