import { supabase } from '@/lib/supabase';
import { AUTH_CALLBACK, authErrorText, readAuthReturn } from '@/lib/authReturn';
import { appleSignIn, isMacApp, isTauri, openExternal, webSignIn } from '@/lib/native';

export type SocialProvider = 'google' | 'apple';
const PROVIDERS: SocialProvider[] = ['google', 'apple'];

/** Só o que está ligado no Supabase: um provedor desligado abriria uma página de erro crua. */
export async function enabledProviders(): Promise<SocialProvider[]> {
  if (!supabase) return [];
  try {
    const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: import.meta.env.VITE_SUPABASE_ANON_KEY } });
    const { external } = (await res.json()) as { external?: Record<string, boolean> };
    return PROVIDERS.filter((p) => external?.[p]);
  } catch {
    return [];
  }
}

/** Troca o código da volta pela sessão. Só funciona no app que começou o login (PKCE). */
export async function finishLogin(url: string): Promise<void> {
  const { code, error: refused } = readAuthReturn(url);
  if (refused) throw new Error(refused);
  if (!code || !supabase) return;
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  // O app reentrega o último link ao recarregar: sem login em andamento, não há o que terminar.
  if (error && error.name !== 'AuthPKCECodeVerifierMissingError') throw new Error(authErrorText(error.code, error.message));
}

/**
 * Web: a página vai ao provedor e volta. Mac: abre o navegador e volta por `thribus://auth/callback`.
 * iPhone: Apple nativo; Google na folha de login do sistema. O Google recusa login dentro da WebView.
 */
export async function signInWithProvider(provider: SocialProvider): Promise<void> {
  if (!supabase) throw new Error('Supabase não configurado');
  const native = isTauri();

  if (native && !isMacApp() && provider === 'apple') {
    const apple = await appleSignIn();
    if (!apple) return;
    const { error } = await supabase.auth.signInWithIdToken({ provider, token: apple.token, nonce: apple.nonce });
    if (error) throw new Error(authErrorText(error.code, error.message));
    return;
  }

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider,
    options: { redirectTo: native ? AUTH_CALLBACK : `${window.location.origin}/`, skipBrowserRedirect: native },
  });
  if (error) throw new Error(authErrorText(error.code, error.message));
  if (!native || !data.url) return;

  if (isMacApp()) {
    if (!(await openExternal(data.url))) throw new Error('Não consegui abrir o navegador.');
    return;
  }
  const back = await webSignIn(data.url);
  if (back) await finishLogin(back);
}
