import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTH_CALLBACK, readAuthReturn } from './authReturn';

function openAt(path: string) {
  const url = new URL(path, 'https://painel.test');
  const replaceState = vi.fn();
  vi.stubGlobal('window', { location: { href: url.href, pathname: url.pathname }, history: { replaceState } });
  return replaceState;
}

describe('authReturn', () => {
  beforeEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

  it('lê o código da web e do app', () => {
    expect(readAuthReturn('https://painel.test/?code=abc#/')).toEqual({ code: 'abc' });
    expect(readAuthReturn(`${AUTH_CALLBACK}?code=abc`)).toEqual({ code: 'abc' });
    expect(readAuthReturn('https://painel.test/#/talk?agent=1')).toEqual({});
  });

  it('traduz conta sem acesso e cancelamento, na query ou no hash', () => {
    expect(readAuthReturn(`${AUTH_CALLBACK}?error=access_denied&error_code=signup_disabled&error_description=x`).error).toMatch(/não tem acesso/);
    expect(readAuthReturn('https://painel.test/#error=access_denied&error_description=x').error).toBe('Login cancelado.');
    expect(readAuthReturn('https://painel.test/?error=server_error&error_code=unexpected_failure&error_description=Falhou').error).toContain('Falhou');
  });

  it('guarda o erro uma vez e limpa a URL', async () => {
    const replaceState = openAt('/?error=access_denied&error_code=signup_disabled');
    const { takeAuthError } = await import('./authReturn');
    expect(replaceState).toHaveBeenCalledWith(null, '', '/#/login');
    expect(takeAuthError()).toMatch(/não tem acesso/);
    expect(takeAuthError()).toBeNull();
  });

  it('não mexe na volta das ferramentas', async () => {
    const replaceState = openAt('/conectar?error=access_denied&state=s');
    const { takeAuthError } = await import('./authReturn');
    expect(replaceState).not.toHaveBeenCalled();
    expect(takeAuthError()).toBeNull();
  });
});
