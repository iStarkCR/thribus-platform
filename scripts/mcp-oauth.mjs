// Autorização de servidor MCP (OAuth 2.1 + PKCE + registro dinâmico), sem disco nem banco.
import { createHash, randomBytes } from 'node:crypto';

const TIMEOUT_MS = 12_000;
/** Identidade pública da plataforma, pros serviços que a leem em vez de registrar (public/oauth-client.json). */
const SITE = 'https://thribus-platform.vercel.app';
export const CLIENT_PAGE = `${SITE}/oauth-client.json`;
const b64 = (buf) => buf.toString('base64url');
const isLocal = (u) => ['127.0.0.1', 'localhost'].includes(u.hostname);

/** Endereço vindo de fora: só https (http só no próprio Mac, pros testes). */
export function safeUrl(value) {
  const u = new URL(value);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLocal(u))) throw new Error('endereço inseguro');
  return u.href;
}

const request = (url, init) => fetch(safeUrl(url), { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
async function getJson(url) {
  try {
    const r = await request(url, { headers: { accept: 'application/json' } });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}
const firstJson = async (urls, ok) => { for (const u of urls) { const d = await getJson(u); if (d && ok(d)) return d; } return null; };

const HELLO = JSON.stringify({
  jsonrpc: '2.0', id: 1, method: 'initialize',
  params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'thribus-platform', version: '1.0.0' } },
});

/** Como este servidor se conecta: { auth: 'oauth'|'open'|'own_app'|'key', server?, resource?, scope? }. */
export async function discover(serverUrl) {
  const url = new URL(safeUrl(serverUrl));
  const r = await request(url.href, { method: 'POST', body: HELLO, headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' } });
  await r.body?.cancel();
  const challenge = r.headers.get('www-authenticate') ?? '';
  const path = url.pathname.replace(/\/$/, '');
  const resource = await firstJson([
    challenge.match(/resource_metadata="?([^",\s]+)/)?.[1], `${url.origin}/.well-known/oauth-protected-resource${path}`, `${url.origin}/.well-known/oauth-protected-resource`,
  ].filter(Boolean), (d) => Array.isArray(d.authorization_servers));
  if (r.ok && !resource) return { auth: 'open' };

  const issuer = new URL(safeUrl(resource?.authorization_servers[0] ?? url.origin));
  const base = issuer.pathname.replace(/\/$/, '');
  const server = await firstJson([
    `${issuer.origin}/.well-known/oauth-authorization-server${base}`, `${issuer.origin}/.well-known/openid-configuration${base}`, `${issuer.origin}${base}/.well-known/openid-configuration`,
  ], (d) => d.authorization_endpoint && d.token_endpoint);
  if (!server) {
    if (r.status >= 500) throw new Error(`o serviço respondeu ${r.status}`);
    return { auth: 'key' };
  }
  if (!server.registration_endpoint && !server.client_id_metadata_document_supported) return { auth: 'own_app' };
  const scopes = challenge.match(/scope="([^"]+)"/)?.[1].split(' ') ?? resource?.scopes_supported ?? [];
  if (scopes.length && server.scopes_supported?.includes('offline_access') && !scopes.includes('offline_access')) scopes.push('offline_access');
  return { auth: 'oauth', server, resource: resource?.resource ?? url.href, scope: scopes.join(' ') };
}

async function register({ server, scope }, redirectUri) {
  const methods = server.token_endpoint_auth_methods_supported;
  const method = !methods || methods.includes('none') ? 'none' : ['client_secret_post', 'client_secret_basic'].find((m) => methods.includes(m)) ?? 'none';
  const r = await request(server.registration_endpoint, {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      client_name: 'Thribus Platform', redirect_uris: [redirectUri], grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'], token_endpoint_auth_method: method, ...(scope && { scope }),
    }),
  });
  const client = await r.json().catch(() => ({}));
  if (!r.ok || !client.client_id) {
    throw Object.assign(new Error(`o serviço não aceitou a plataforma: ${client.error_description || client.error || `HTTP ${r.status}`}`), { blocked: r.status === 403 });
  }
  return { id: client.client_id, secret: client.client_secret, method: client.token_endpoint_auth_method ?? method };
}

/**
 * Identifica a plataforma no serviço e devolve o link de autorização + o que guardar até a
 * volta. `localUri`: volta pelo próprio Mac, pra quem não aceita voltar por um site.
 */
export async function begin(found, publicUri, localUri) {
  const { server, resource, scope } = found;
  const ways = [
    ...(server.registration_endpoint ? [[publicUri, () => register(found, publicUri)]] : []),
    ...(server.client_id_metadata_document_supported && publicUri === `${SITE}/conectar` ? [[publicUri, async () => ({ id: CLIENT_PAGE, method: 'none' })]] : []),
    ...(server.registration_endpoint && localUri ? [[localUri, () => register(found, localUri)]] : []),
  ];
  let client;
  let redirectUri;
  let refused;
  for (const [uri, identify] of ways) {
    try { client = await identify(); redirectUri = uri; break; } catch (e) { refused = e; }
  }
  if (!client) throw refused ?? new Error('este serviço só conecta pela plataforma publicada');

  const verifier = b64(randomBytes(48));
  const state = b64(randomBytes(32));
  const url = new URL(safeUrl(server.authorization_endpoint));
  for (const [k, v] of Object.entries({
    response_type: 'code', client_id: client.id, redirect_uri: redirectUri, state, resource, scope,
    code_challenge: b64(createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256',
  })) if (v) url.searchParams.set(k, v);
  return {
    url: url.href, state,
    pending: {
      verifier, resource, redirectUri, issuer: server.issuer, tokenUrl: safeUrl(server.token_endpoint),
      clientId: client.id, clientSecret: client.secret, method: client.method,
    },
  };
}

async function token(c, params) {
  const form = new URLSearchParams({ ...params, client_id: c.clientId, ...(c.resource && { resource: c.resource }) });
  const headers = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' };
  if (c.clientSecret && c.method === 'client_secret_basic') {
    headers.authorization = `Basic ${Buffer.from(`${encodeURIComponent(c.clientId)}:${encodeURIComponent(c.clientSecret)}`).toString('base64')}`;
  } else if (c.clientSecret) form.set('client_secret', c.clientSecret);
  const r = await request(c.tokenUrl, { method: 'POST', headers, body: form });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) throw Object.assign(new Error(`o serviço recusou a autorização: ${d.error_description || d.error || `HTTP ${r.status}`}`), { denied: r.status >= 400 && r.status < 500 && r.status !== 429 });
  return { accessToken: d.access_token, refreshToken: d.refresh_token ?? params.refresh_token, expiresAt: d.expires_in ? Date.now() + d.expires_in * 1000 : null };
}

/** Código da volta → credencial pronta pra guardar. */
export async function finish(pending, code, iss) {
  if (iss && pending.issuer && iss !== pending.issuer) throw new Error('a resposta veio de outro serviço');
  const { verifier, redirectUri, state: _, ...client } = pending;
  return { ...client, ...(await token(client, { grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: verifier })) };
}
export const refresh = async (cred) => ({ ...cred, ...(await token(cred, { grant_type: 'refresh_token', refresh_token: cred.refreshToken })) });
