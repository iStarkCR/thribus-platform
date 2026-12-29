import { beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ signInWithOAuth: vi.fn(), signInWithIdToken: vi.fn(), exchangeCodeForSession: vi.fn() }));
const native = vi.hoisted(() => ({ isTauri: vi.fn(), isMacApp: vi.fn(), openExternal: vi.fn(), appleSignIn: vi.fn(), webSignIn: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { auth } }));
vi.mock('@/lib/native', () => native);

import { enabledProviders, finishLogin, signInWithProvider } from './socialLogin';

const on = (app: 'web' | 'mac' | 'iphone') => {
  native.isTauri.mockReturnValue(app !== 'web');
  native.isMacApp.mockReturnValue(app === 'mac');
};
const CALLBACK = 'thribus://auth/callback';

describe('socialLogin', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal('window', { location: { origin: 'https://painel.test' } });
    auth.signInWithOAuth.mockResolvedValue({ data: { url: 'https://sb.test/authorize' }, error: null });
    auth.signInWithIdToken.mockResolvedValue({ error: null });
    auth.exchangeCodeForSession.mockResolvedValue({ error: null });
    native.openExternal.mockResolvedValue(true);
  });

  it('web: a própria página vai ao provedor', async () => {
    on('web');
    await signInWithProvider('google');
    expect(auth.signInWithOAuth).toHaveBeenCalledWith({ provider: 'google', options: { redirectTo: 'https://painel.test/', skipBrowserRedirect: false } });
    expect(native.openExternal).not.toHaveBeenCalled();
  });

  it('Mac: abre o navegador e espera o link de volta', async () => {
    on('mac');
    await signInWithProvider('apple');
    expect(auth.signInWithOAuth).toHaveBeenCalledWith({ provider: 'apple', options: { redirectTo: CALLBACK, skipBrowserRedirect: true } });
    expect(native.openExternal).toHaveBeenCalledWith('https://sb.test/authorize');
    native.openExternal.mockResolvedValue(false);
    await expect(signInWithProvider('google')).rejects.toThrow(/navegador/);
  });

  it('iPhone: Google na folha do sistema, cancelar não é erro', async () => {
    on('iphone');
    native.webSignIn.mockResolvedValue(`${CALLBACK}?code=abc`);
    await signInWithProvider('google');
    expect(auth.exchangeCodeForSession).toHaveBeenCalledWith('abc');
    auth.exchangeCodeForSession.mockClear();
    native.webSignIn.mockResolvedValue(null);
    await signInWithProvider('google');
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it('iPhone: Apple nativo manda o token com o nonce', async () => {
    on('iphone');
    native.appleSignIn.mockResolvedValue({ token: 't', nonce: 'n' });
    await signInWithProvider('apple');
    expect(auth.signInWithIdToken).toHaveBeenCalledWith({ provider: 'apple', token: 't', nonce: 'n' });
    auth.signInWithIdToken.mockResolvedValue({ error: { code: 'signup_disabled', message: 'x' } });
    await expect(signInWithProvider('apple')).rejects.toThrow(/não tem acesso/);
  });

  it('volta recusada vira aviso; link repetido é ignorado', async () => {
    await expect(finishLogin(`${CALLBACK}?error=access_denied&error_code=signup_disabled`)).rejects.toThrow(/não tem acesso/);
    auth.exchangeCodeForSession.mockResolvedValue({ error: { name: 'AuthPKCECodeVerifierMissingError', message: 'x' } });
    await expect(finishLogin(`${CALLBACK}?code=velho`)).resolves.toBeUndefined();
  });

  it('mostra só provedores ligados', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({ external: { google: true, apple: false, email: true } }) })));
    expect(await enabledProviders()).toEqual(['google']);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('sem rede'); }));
    expect(await enabledProviders()).toEqual([]);
  });
});
