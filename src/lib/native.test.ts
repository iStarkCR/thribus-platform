import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.hoisted(() => vi.fn());
const listen = vi.hoisted(() => vi.fn());
const onAction = vi.hoisted(() => vi.fn());
const check = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('@tauri-apps/api/event', () => ({ listen }));
vi.mock('@tauri-apps/plugin-notification', () => ({ onAction }));
vi.mock('@tauri-apps/plugin-updater', () => ({ check }));

import * as native from './native';

const settle = async () => { await vi.dynamicImportSettled(); await new Promise((r) => setTimeout(r, 0)); };

function inWindow(label: string | null) {
  const opened = vi.fn();
  const location = { pathname: '/app/', hash: '' };
  const tauri = label && { __TAURI_INTERNALS__: { metadata: { currentWindow: { label } } } };
  vi.stubGlobal('window', { open: opened, location, ...tauri });
  vi.stubGlobal('document', { documentElement: { classList: { contains: () => Boolean(label) } } });
  vi.stubGlobal('navigator', { userAgent: 'Macintosh', maxTouchPoints: 0 });
  return { opened, location };
}

beforeEach(() => {
  invoke.mockReset().mockResolvedValue(undefined);
  listen.mockReset();
});

describe('native', () => {
  it('no navegador abre aba, e o que é só do Mac explica por que não funciona', async () => {
    const { opened } = inWindow(null);
    await native.openAppWindow('/janela/conversa/1', 'x');
    expect(opened).toHaveBeenCalledWith('/app/#/janela/conversa/1', '_blank');
    expect(native.isMainWindow()).toBe(true);
    expect(await native.droppedPaths()).toEqual([]);
    await native.setTray({ running: [], questions: [] });
    await native.hideQuick();
    await expect(native.listReminders()).rejects.toThrow('app do Mac');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('erro do Rust chega como Error com o texto original', async () => {
    inWindow('main');
    invoke.mockRejectedValue('Falta o título.');
    await expect(native.createCalendarEvent({ title: '', start: 1, end: 2 })).rejects.toEqual(new Error('Falta o título.'));
    await expect(native.setTray({ running: [], questions: [] })).resolves.toBeUndefined();
  });

  it('só a janela principal recebe rota e clique da barra', async () => {
    listen.mockResolvedValue(() => {});
    inWindow('quick');
    native.onMainRoute(() => {});
    native.onTrayAction(() => {});
    native.onQuickShown(() => {});
    await settle();
    expect(native.isMainWindow()).toBe(false);
    expect(listen.mock.calls.map((c) => c[0])).toEqual(['quick-shown']);
  });

  it('desligar antes de o ouvinte ficar pronto não deixa ele preso', async () => {
    inWindow('main');
    const unlisten = vi.fn();
    listen.mockResolvedValue(unlisten);
    native.onMainRoute(() => {})();
    await settle();
    expect(unlisten).toHaveBeenCalledOnce();
  });

  it('avisa quando o botão de fechar esconde a principal', async () => {
    inWindow('main');
    listen.mockResolvedValue(() => {});
    const cb = vi.fn();
    native.onMainHidden(cb);
    await settle();
    expect(listen.mock.calls[0][0]).toBe('main-hidden');
    listen.mock.calls[0][1]({ payload: null });
    expect(cb).toHaveBeenCalledWith();
  });

  it('a busca por atualização diz quando instalou, para não instalar a mesma de novo', async () => {
    inWindow('main');
    const said = vi.fn();
    check.mockResolvedValueOnce(null);
    expect(await native.checkForUpdates(said)).toBe(false);
    expect(said).not.toHaveBeenCalled();
    const downloadAndInstall = vi.fn();
    check.mockResolvedValue({ version: '0.2.0', downloadAndInstall });
    expect(await native.checkForUpdates(said)).toBe(true);
    expect(said).toHaveBeenLastCalledWith('Atualização 0.2.0 instalada. Para aplicar, use Sair no menu da barra e abra o app de novo.');
    vi.spyOn(console, 'warn').mockImplementationOnce(() => {});
    downloadAndInstall.mockRejectedValueOnce(new Error('sem rede'));
    expect(await native.checkForUpdates(said)).toBe(false);
  });

  it('clique na notificação mostra a principal na rota dela', async () => {
    inWindow('main');
    const cb = vi.fn();
    await native.onNotificationClick(cb);
    onAction.mock.calls[0][0]({ actionId: 'tap', notification: { extra: { route: '/talk?session=1' } } });
    await settle();
    expect(invoke).toHaveBeenCalledWith('open_in_main', { route: '/talk?session=1' });
    expect(cb).not.toHaveBeenCalled();
  });

  it('lembrete com data tem horário, a não ser que digam que não', async () => {
    inWindow('main');
    await native.createReminder({ title: 'x', due: 1 });
    await native.createReminder({ title: 'x', due: 1, dueHasTime: false });
    expect(invoke.mock.calls.map((c) => c[1].dueHasTime)).toEqual([true, false]);
  });
});
