import { describe, expect, it } from 'vitest';
import { formatSize, localAttachment, readDrop, splitDrop } from './attachmentFiles';

const file = (name: string, type = '', body = 'abc') => new File([body], name, { type });
const item = (f: File | null, isDirectory = false) => ({
  kind: 'file', getAsFile: () => f, webkitGetAsEntry: () => ({ isDirectory }),
});
const drop = (items: unknown[], files: File[] = []) => ({ items, files }) as unknown as DataTransfer;

describe('readDrop', () => {
  it('separa a pasta dos arquivos', () => {
    const pdf = file('nota.pdf');
    expect(readDrop(drop([item(pdf), item(file('fotos'), true)], [pdf, file('fotos')]))).toEqual({ files: [pdf], folder: true });
  });
  it('aceita item sem entrada de sistema de arquivos (imagem arrastada de uma página)', () => {
    const png = file('foto.png');
    expect(readDrop(drop([{ kind: 'file', getAsFile: () => png, webkitGetAsEntry: () => null }]))).toEqual({ files: [png], folder: false });
  });
  it('ignora texto e item vazio', () => {
    expect(readDrop(drop([{ kind: 'string' }, item(null)]))).toEqual({ files: [], folder: false });
  });
  it('sem itens, usa a lista de arquivos', () => {
    const a = file('a.txt');
    expect(readDrop(drop([], [a]))).toEqual({ files: [a], folder: false });
  });
});

describe('localAttachment', () => {
  const at = (name: string, size = 3) => ({ path: `/Users/c/${name}`, name, dir: false, size });

  it('guarda o caminho do Mac e nunca uma chave do bucket', () => {
    const a = localAttachment(at('nota.pdf'), [file('nota.pdf', 'application/pdf')]);
    expect(a).toMatchObject({ name: 'nota.pdf', mime: 'application/pdf', size: 3, local: '/Users/c/nota.pdf' });
    expect(a.path).toMatch(/^local:\w+$/);
    expect(a.previewUrl).toBeUndefined();
  });
  it('dá uma chave por anexo, mesmo pro mesmo arquivo', () => {
    expect(localAttachment(at('a'), []).path).not.toBe(localAttachment(at('a'), []).path);
  });
  it('casa nome com acento decomposto pelo macOS', () => {
    const a = localAttachment(at('ação.png'.normalize('NFD')), [file('ação.png', 'image/png')]);
    expect(a).toMatchObject({ name: 'ação.png', mime: 'image/png' });
    expect(a.previewUrl).toMatch(/^blob:/);
  });
  it('não pega o tipo de outro arquivo com o mesmo nome', () => {
    expect(localAttachment(at('a.png', 99), [file('a.png', 'image/png')]).mime).toBe('application/octet-stream');
  });
});

describe('splitDrop', () => {
  const at = (path: string, size = 3) => ({ path, name: path.split('/').pop()!, dir: false, size });
  const split = (path: string, trusted = true) => {
    const p = at(path);
    const { local, upload } = splitDrop([p], [file(p.name)], trusted);
    return `${local.length ? 'local' : ''}${upload.length ? 'upload' : ''}`;
  };

  it.each([
    '/Users/c/Desktop/nota.pdf',
    '/Users/c/Library/Mobile Documents/com~apple~CloudDocs/nota.pdf',
    '/Users/c/Library/CloudStorage/GoogleDrive-x/nota.pdf',
    '/Volumes/Externo/nota.pdf',
  ])('a ponte lê do disco: %s', (path) => expect(split(path)).toBe('local'));

  it.each([
    '/var/folders/x/T/TemporaryItems/NSIRD_screencaptureui_x/Captura.png',
    '/private/var/folders/x/T/Captura.png',
    '/Users/c/Library/Group Containers/group.net.whatsapp.WhatsApp.shared/foto.jpg',
    '/Users/c/library/Mail/foto.jpg',
    '/Users/c/.ssh/config',
    '/Users/c/.thribus/nota.txt',
    '/Users/Shared/nota.pdf',
    '/tmp/nota.pdf',
  ])('a ponte recusaria, então sobe: %s', (path) => expect(split(path)).toBe('upload'));

  it('quem não é administrador sobe tudo', () => {
    expect(split('/Users/c/Desktop/nota.pdf', false)).toBe('upload');
  });
  it('sem o conteúdo na mão, fica o caminho pra ponte explicar', () => {
    const { local, upload } = splitDrop([at('/tmp/a.txt', 99)], [file('a.txt')], true);
    expect(local[0]?.local).toBe('/tmp/a.txt');
    expect(upload).toEqual([]);
  });
});

describe('formatSize', () => {
  it.each([[0, '0 B'], [512, '512 B'], [1536, '1,5 KB'], [20_480, '20 KB'], [5 * 1024 ** 2, '5 MB'], [3 * 1024 ** 3, '3 GB']])('%i → %s', (n, label) => {
    expect(formatSize(n)).toBe(label);
  });
});
