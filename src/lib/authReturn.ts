/** Volta da autorização de um app (ferramentas). Também traz `?code=`, que não é do login. */
export const CONNECT_PATH = '/conectar';

/** Volta do login do Google/Apple nos apps. O endereço precisa estar liberado no Supabase (Redirect URLs). */
export const AUTH_CALLBACK = 'thribus://auth/callback';

const TEXT: Record<string, string> = {
  signup_disabled: 'Esse email não tem acesso ao painel. Use a conta com o mesmo email do seu cadastro.',
  access_denied: 'Login cancelado.',
  flow_state_expired: 'O login demorou demais. Tente de novo.',
  flow_state_not_found: 'O login demorou demais. Tente de novo.',
  bad_code_verifier: 'Esse login foi iniciado em outro lugar. Tente de novo.',
  validation_failed: 'Esse login ainda não está ligado.',
};

export const authErrorText = (code: string | null | undefined, fallback?: string | null) =>
  TEXT[code ?? ''] ?? `Não consegui entrar: ${fallback || code || 'erro desconhecido'}`;

/** O Supabase devolve o erro na query e, em algumas versões, só no hash. */
export function readAuthReturn(href: string): { code?: string; error?: string } {
  const url = new URL(href);
  const hash = new URLSearchParams(url.hash.slice(1));
  const get = (k: string) => url.searchParams.get(k) ?? hash.get(k);
  if (get('error') || get('error_code')) {
    const code = get('error_code');
    return { error: authErrorText(code && code in TEXT ? code : get('error'), get('error_description')) };
  }
  const code = url.searchParams.get('code');
  return code ? { code } : {};
}

// Precisa rodar antes do cliente do Supabase: com o erro ainda na URL, ele desiste de recuperar a sessão salva.
let pending: string | null = null;
if (typeof window !== 'undefined' && window.location.pathname !== CONNECT_PATH) {
  const { error } = readAuthReturn(window.location.href);
  if (error) {
    pending = error;
    window.history.replaceState(null, '', `${window.location.pathname}#/login`);
  }
}

/** Erro da volta do login na web, lido uma vez pela tela de login. */
export function takeAuthError(): string | null {
  const error = pending;
  pending = null;
  return error;
}
