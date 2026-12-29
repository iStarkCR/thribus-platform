/**
 * Ponte nativa (Tauri) — tudo aqui é no-op no site web (Vercel).
 *
 * O app nativo injeta `document.documentElement.classList.add('tauri')` via
 * `initialization_script` (ver src-tauri/src/lib.rs). O site web nunca recebe
 * essa classe nem o runtime `__TAURI_INTERNALS__`, então `isTauri()` é o gate
 * único: qualquer chamada nativa fica atrás dele e simplesmente não roda no web.
 *
 * Os plugins nativos são importados dinamicamente — assim o bundle web não
 * carrega código que depende do backend Rust (que não existe no browser).
 */

import { AUTH_CALLBACK } from '@/lib/authReturn';

export function isTauri(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    document.documentElement.classList.contains('tauri') ||
    '__TAURI_INTERNALS__' in window
  );
}

/** App do Mac (não o do iPhone/iPad): só nele existem terminal, janela de preview e edição de arquivo. */
export const isMacApp = () => isTauri() && /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints === 0;

/** Janela principal, a que mostra o app inteiro. Fora do app do Mac só existe ela. */
export function isMainWindow(): boolean {
  if (!isTauri()) return true;
  const { __TAURI_INTERNALS__: tauri } = window as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } };
  return (tauri?.metadata?.currentWindow?.label ?? 'main') === 'main';
}

/** Comando do app do Mac. O erro já vem pronto pra mostrar. */
async function mac<T = void>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isMacApp()) throw new Error('Isso só funciona no app do Mac.');
  const { invoke } = await import('@tauri-apps/api/core');
  try {
    return await invoke<T>(cmd, args);
  } catch (err) {
    throw err instanceof Error ? err : new Error(String(err));
  }
}

function listenTo<T>(event: string, cb: (payload: T) => void): () => void {
  if (!isMacApp()) return () => {};
  let off: (() => void) | null = null;
  let left = false;
  import('@tauri-apps/api/event')
    .then(({ listen }) => listen<T>(event, (e) => cb(e.payload)))
    .then((unlisten) => { if (left) unlisten(); else off = unlisten; })
    .catch((err) => console.warn(`[native] ${event} falhou`, err));
  return () => { left = true; off?.(); };
}

/** Janela separada com o projeto em localhost. Ela não acessa os comandos do app. */
export async function openPreviewWindow(url: string): Promise<void> {
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('open_preview', { url });
}

export interface TerminalHandle { write: (data: string) => void; resize: (cols: number, rows: number) => void; close: () => void }
interface TerminalOptions { cwd: string; cols: number; rows: number; onData: (d: Uint8Array) => void; onExit: (code: number) => void; command?: string }
/** Shell na pasta `cwd` (vazio = pasta do usuário). Com `command`, roda só ele e termina. */
export async function openTerminal({ onData, onExit, ...options }: TerminalOptions): Promise<TerminalHandle> {
  const { Channel } = await import('@tauri-apps/api/core');
  const output = new Channel<ArrayBuffer | { code: number }>();
  output.onmessage = (msg) => { if ('code' in msg) onExit(msg.code); else onData(new Uint8Array(msg)); };
  const id = await mac<number>('terminal_open', { ...options, output });
  const { invoke } = await import('@tauri-apps/api/core');
  const call = (cmd: string, args: Record<string, unknown>) => { void invoke(cmd, { id, ...args }).catch(() => { /* já fechou */ }); };
  return {
    write: (data) => call('terminal_write', { data }),
    resize: (c, r) => call('terminal_resize', { cols: c, rows: r }),
    close: () => call('terminal_close', {}),
  };
}

let permissionReady: Promise<boolean> | null = null;

/** Garante (uma vez) que temos permissão da Central de Notificações do macOS. */
async function ensurePermission(): Promise<boolean> {
  if (!isTauri()) return false;
  if (!permissionReady) {
    permissionReady = (async () => {
      try {
        const { isPermissionGranted, requestPermission } = await import(
          '@tauri-apps/plugin-notification'
        );
        if (await isPermissionGranted()) return true;
        return (await requestPermission()) === 'granted';
      } catch (err) {
        console.warn('[native] permissão de notificação falhou', err);
        return false;
      }
    })();
  }
  return permissionReady;
}

/**
 * Dispara uma notificação nativa do macOS (Central de Notificações).
 * No web é no-op silencioso. Só a janela principal notifica: as outras repetiriam o aviso.
 * Retorna `true` se de fato notificou.
 */
export async function notify(title: string, body?: string, route?: string): Promise<boolean> {
  if (!isTauri() || !isMainWindow()) return false;
  try {
    if (!(await ensurePermission())) return false;
    const { sendNotification } = await import('@tauri-apps/plugin-notification');
    // `route` (ex: "/talk?agent=123") viaja no payload; o listener de clique
    // (onNotificationClick) navega pra lá quando o usuário toca na notificação.
    sendNotification({ title, body, extra: route ? { route } : undefined });
    return true;
  } catch (err) {
    console.warn('[native] notify falhou', err);
    return false;
  }
}

/**
 * Dynamic Island do modo voz (só no app iOS). `start` cria a Live Activity
 * (o iOS só mostra na ilha quando o app sai da tela), `update` troca o estado,
 * `end` encerra. No web/desktop é no-op.
 */
export function voiceIsland(action: 'start' | 'update' | 'end', phase = '', label = '', agent = ''): void {
  if (!isTauri() || !/iPhone|iPad|iPod/.test(navigator.userAgent)) return;
  import('@tauri-apps/api/core')
    .then(({ invoke }) => invoke('voice_island', { action, phase, label, agent }))
    .catch((err) => console.warn('[native] voice_island falhou', err));
}

// ---------------------------------------------------------------------------
// App do Mac (src-tauri/src). Tudo aqui lança Error com mensagem curta em
// português, salvo quando o comentário diz o contrário.
// ---------------------------------------------------------------------------

/** Abre a tela em outra janela; se ela já estiver aberta, só traz pra frente. */
export async function openAppWindow(route: string, title: string): Promise<void> {
  if (isMacApp()) return mac('open_window', { route, title });
  if (isTauri()) window.location.hash = route; // no iPhone só existe uma janela
  else window.open(`${window.location.pathname}#${route}`, '_blank');
}

/** Mostra a janela principal e leva ela até a rota (ver `onMainRoute`). */
export async function openInMain(route: string): Promise<void> {
  if (isMacApp()) await mac('open_in_main', { route });
  else window.location.hash = route;
}

export function onMainRoute(cb: (route: string) => void): () => void {
  return isMainWindow() ? listenTo('main-route', cb) : () => {};
}

/** Na principal: o botão de fechar escondeu a janela, e o app segue aberto. */
export const onMainHidden = (cb: () => void): (() => void) => listenTo('main-hidden', () => cb());

/** Esconde a janela rápida. Fora do app do Mac não faz nada. */
export async function hideQuick(): Promise<void> {
  if (isMacApp()) await mac('hide_quick');
}

/** Ligado, a janela rápida continua na tela quando o usuário vai pra outro app. Nunca lança. */
export async function pinQuick(pinned: boolean): Promise<void> {
  if (isMacApp()) await mac('set_quick_pinned', { pinned }).catch((err) => console.warn('[native] pinQuick falhou', err));
}

/** Na principal: a voz ligou ou desligou na janela rápida. */
export const onQuickPinned = (cb: (pinned: boolean) => void): (() => void) => listenTo('quick-pinned', cb);

/** Dispara em todas as janelas cada vez que o atalho ou a barra de menus chama a janela rápida. */
export const onQuickShown = (cb: () => void): (() => void) => listenTo('quick-shown', () => cb());

export interface OpenPathOptions { line?: number; base?: string; reveal?: boolean }

/** Abre no app certo (editor, app padrão ou Finder) ou só mostra no Finder. `base` resolve caminho relativo. */
export async function openLocalPath(path: string, { line, base, reveal = false }: OpenPathOptions = {}): Promise<void> {
  await mac('open_local_path', { path, line, base, reveal });
}

export interface DroppedPath { path: string; name: string; dir: boolean; size: number }

/** Caminhos do que está sendo solto agora. Só chame dentro de um drop de arquivos: fora dele vêm os do arrasto anterior. */
export async function droppedPaths(): Promise<DroppedPath[]> {
  return isMacApp() ? mac('dropped_paths') : [];
}

export interface MacSettings {
  /** `null` = desligado. */
  shortcut: string | null;
  autostart: boolean;
  /** `null` = automático: o primeiro de `editors`. */
  editor: string | null;
  editors: string[];
}
export const getMacSettings = (): Promise<MacSettings> => mac('get_mac_settings');
/** Se falhar, o atalho anterior continua valendo. O macOS não avisa quando outro app já usa a combinação. */
export const setMacShortcut = (accelerator: string | null): Promise<void> => mac('set_mac_shortcut', { accelerator });
/** Solta o atalho enquanto o usuário grava outro. Não muda a preferência. */
export const pauseMacShortcut = (paused: boolean): Promise<void> => mac('pause_mac_shortcut', { paused });
export const setMacAutostart = (on: boolean): Promise<void> => mac('set_mac_autostart', { on });
export const setMacEditor = (name: string | null): Promise<void> => mac('set_mac_editor', { name });

export interface TrayItem { id: string; title: string; kind: 'chat' | 'demand' }

/** Atualiza o menu da barra do Mac. Só a janela principal pode. Nunca lança. */
export async function setTray(state: { running: TrayItem[]; questions: TrayItem[] }): Promise<void> {
  if (isMacApp()) await mac('set_tray', { state }).catch((err) => console.warn('[native] setTray falhou', err));
}

export type TrayAction = { action: 'open' | 'stop'; id: string; kind: 'chat' | 'demand' } | { action: 'stop_all' };
export function onTrayAction(cb: (a: TrayAction) => void): () => void {
  return isMainWindow() ? listenTo('tray-action', cb) : () => {};
}

/** Datas em milissegundos (epoch). Evento que se repete vem uma vez por ocorrência, com `id` próprio. */
export interface CalendarEvent { id: string; title: string; start: number; end: number; allDay: boolean; calendar: string; location: string | null }
export const getCalendarEvents = (from: number, to: number): Promise<CalendarEvent[]> => mac('get_calendar_events', { from, to });
export const createCalendarEvent = (e: { title: string; start: number; end: number; notes?: string }): Promise<void> => mac('create_calendar_event', e);

export interface ReminderItem { id: string; title: string; list: string; due: number | null; dueHasTime: boolean }
export const listReminders = (): Promise<ReminderItem[]> => mac('list_reminders');
/** Com `due`, o horário vale salvo `dueHasTime: false`. */
export const createReminder = (r: { title: string; due?: number; dueHasTime?: boolean; notes?: string }): Promise<void> => mac('create_reminder', { ...r, dueHasTime: r.dueHasTime ?? true });
export const completeReminder = (id: string): Promise<void> => mac('complete_reminder', { id });

/** Nota na pasta padrão do Notas. Aceita HTML simples. */
export const createNote = (title: string, html: string): Promise<void> => mac('create_note', { title, html });
export const listShortcuts = (): Promise<string[]> => mac('list_shortcuts');
/** Devolve o que o atalho escreveu. */
export const runShortcut = (name: string, input?: string): Promise<string> => mac('run_shortcut', { name, input });

// Com o app já aberto, a janela principal pode estar escondida: no Mac quem navega é a rota de `openInMain`.
function goTo(route: string, cb: (route: string) => void) {
  if (isMacApp()) openInMain(route).catch(() => cb(route));
  else cb(route);
}

// iPhone: folha de login do sistema (src-tauri/ios/App/SignInBridge.swift). Cancelar devolve null.
async function iosSignIn(kind: 'apple' | 'web', url = ''): Promise<string | null> {
  const { invoke } = await import('@tauri-apps/api/core');
  try {
    return (await invoke<string>('native_sign_in', { kind, url })) || null;
  } catch (err) {
    throw err instanceof Error ? err : new Error(String(err));
  }
}

/** Token da Apple e o nonce que o Supabase confere. */
export async function appleSignIn(): Promise<{ token: string; nonce: string } | null> {
  const raw = await iosSignIn('apple');
  return raw ? JSON.parse(raw) : null;
}

/** Abre o login na folha do sistema e devolve o link de volta, `thribus://auth/callback?…`. */
export const webSignIn = (url: string) => iosSignIn('web', url);

// thribus://talk?agent=123  →  "/talk?agent=123" (rota interna do HashRouter)
function deepLinkToRoute(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== 'thribus:') return null;
    const host = u.host || '';
    const path = u.pathname && u.pathname !== '/' ? u.pathname : '';
    const route = '/' + host + path;
    return (route === '/' ? '/' : route.replace(/\/$/, '')) + (u.search || '');
  } catch {
    return null;
  }
}

/**
 * Registra o handler de deep link `thribus://` — tanto cold start (app aberto
 * pela URL) quanto em runtime (app já aberto). `cb` recebe a rota interna
 * (ex: "/talk?agent=123"); `onAuth`, o link da volta do login. No web é no-op.
 */
export async function onDeepLink(cb: (route: string) => void, onAuth: (url: string) => void): Promise<void> {
  if (!isTauri()) return;
  try {
    const dl = await import('@tauri-apps/plugin-deep-link');
    const handle = (urls: string[] | null, go: (route: string) => void) => {
      for (const url of urls ?? []) {
        if (url.startsWith(AUTH_CALLBACK)) { onAuth(url); continue; }
        const route = deepLinkToRoute(url);
        if (route) go(route);
      }
    };
    handle(await dl.getCurrent(), cb);
    await dl.onOpenUrl((urls) => handle(urls, (route) => goTo(route, cb)));
  } catch (err) {
    console.warn('[native] deep link falhou', err);
  }
}

/**
 * Auto-updater (GitHub Releases): checa se há versão nova; se houver, baixa e
 * instala. Não força reinício — avisa via `onStatus` pra o usuário reiniciar
 * quando quiser (a nova versão aplica no próximo open). No web é no-op.
 * Devolve `true` se instalou: a partir daí, checar de novo acharia a mesma versão.
 */
export async function checkForUpdates(onStatus?: (msg: string) => void): Promise<boolean> {
  if (!isTauri()) return false;
  try {
    const { check } = await import('@tauri-apps/plugin-updater');
    const update = await check();
    if (!update) return false; // já está na última
    onStatus?.(`Baixando atualização ${update.version}…`);
    await update.downloadAndInstall();
    onStatus?.(`Atualização ${update.version} instalada. Para aplicar, use Sair no menu da barra e abra o app de novo.`);
    return true;
  } catch (err) {
    console.warn('[native] checkForUpdates falhou', err);
    return false;
  }
}

/**
 * Abre uma URL no navegador padrão do sistema (plugin-opener). No web é no-op
 * — ali o `<a target="_blank">` já abre nova aba sozinho.
 */
export async function openExternal(url: string): Promise<boolean> {
  if (!isTauri()) return false;
  try {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    await openUrl(url);
    return true;
  } catch (err) {
    console.warn('[native] openExternal falhou', err);
    return false;
  }
}

/**
 * Dentro do WKWebView nativo, `<a target="_blank">` não abre o navegador do
 * sistema sozinho — precisa do plugin-opener. Este listener global intercepta
 * (captura) clique em qualquer `<a href="http(s)://…">` da árvore e abre via
 * `openExternal`, prevenindo a navegação interna da webview. No web é no-op
 * (isTauri() === false), o clique segue o comportamento nativo do browser.
 */
export function installExternalLinkHandler(): () => void {
  if (!isTauri()) return () => {};
  const onClick = (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const anchor = (e.target as HTMLElement)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!anchor) return;
    const href = anchor.getAttribute('href') || '';
    if (!/^https?:\/\//i.test(href)) return;
    e.preventDefault();
    void openExternal(href);
  };
  document.addEventListener('click', onClick, true);
  return () => document.removeEventListener('click', onClick, true);
}

/**
 * Clique numa notificação nativa → mostra o app na rota que ela carrega (`extra.route`).
 * No web é no-op.
 */
export async function onNotificationClick(cb: (route: string) => void): Promise<void> {
  if (!isTauri()) return;
  try {
    const { onAction } = await import('@tauri-apps/plugin-notification');
    await onAction((n) => {
      // O plugin entrega a notificação dentro de `notification`, diferente do tipo que ele declara.
      const route = (n as { notification?: { extra?: Record<string, unknown> } }).notification?.extra?.route;
      if (typeof route === 'string' && route) goTo(route, cb);
    });
  } catch (err) {
    console.warn('[native] onNotificationClick falhou', err);
  }
}
