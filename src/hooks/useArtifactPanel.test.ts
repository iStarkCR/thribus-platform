import { beforeEach, describe, expect, it } from 'vitest';
import { useArtifactPanel } from './useArtifactPanel';

const { see } = useArtifactPanel.getState();
const seen = () => useArtifactPanel.getState().seen;

describe('useArtifactPanel — versões anunciadas', () => {
  beforeEach(() => useArtifactPanel.setState({ seen: new Map() }));

  it('mesmo nome em duas conversas: a versão nova da segunda também é anunciada', () => {
    see('dashboard', 'conversa-a-v4');
    see('dashboard', 'conversa-b-v1');
    see('dashboard', 'conversa-b-v2');
    expect(seen().get('dashboard')).toEqual(['conversa-a-v4', 'conversa-b-v1', 'conversa-b-v2']);
  });

  it('cartão que remonta não muda nada, pra não recarregar o painel à toa', () => {
    see('dashboard', 'v1');
    const before = seen();
    see('dashboard', 'v1');
    expect(seen()).toBe(before);
  });

  it('nome igual ao de uma propriedade do JS não quebra', () => {
    see('constructor', 'v1');
    expect(seen().get('constructor')).toEqual(['v1']);
  });
});
