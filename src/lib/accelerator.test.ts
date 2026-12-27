import { describe, expect, it } from 'vitest';
import { DEFAULT_ACCELERATOR, acceleratorFromEvent, acceleratorProblem, formatAccelerator, hasMainKey, systemUse } from './accelerator';

const press = (code: string, held = '') => acceleratorFromEvent({
  code, ctrlKey: held.includes('⌃'), altKey: held.includes('⌥'), shiftKey: held.includes('⇧'), metaKey: held.includes('⌘'),
});

describe('acceleratorFromEvent', () => {
  it('usa a posição da tecla, não o caractere que o ⌥ produz', () => {
    expect(press('KeyC', '⌥')).toBe('Alt+C');
    expect(press('Space', '⌥⇧')).toBe(DEFAULT_ACCELERATOR);
    expect(press('Digit4', '⇧⌘')).toBe('Shift+Command+4');
  });

  it('mostra só os modificadores enquanto falta a tecla', () => {
    expect(press('AltLeft', '⌥')).toBe('Alt');
    expect(press('ShiftRight', '⌥⇧')).toBe('Alt+Shift');
    expect(press('AltLeft')).toBe('');
    expect(press('')).toBe('');
    expect(hasMainKey('Alt+Shift')).toBe(false);
    expect(hasMainKey('Alt+Shift+A')).toBe(true);
  });

  it('mantém a ordem do macOS em qualquer ordem de aperto', () => {
    expect(press('ArrowUp', '⌘⇧⌥⌃')).toBe('Control+Alt+Shift+Command+ArrowUp');
  });
});

describe('formatAccelerator', () => {
  it.each([
    [DEFAULT_ACCELERATOR, '⌥⇧Espaço'],
    ['Control+Command+K', '⌃⌘K'],
    ['Alt+ArrowLeft', '⌥←'],
    ['Alt+Shift', '⌥⇧'],
    ['F13', 'F13'],
    ['', ''],
  ])('%s → %s', (accelerator, shown) => expect(formatAccelerator(accelerator)).toBe(shown));
});

describe('acceleratorProblem', () => {
  it.each([DEFAULT_ACCELERATOR, 'Alt+Space', 'Control+J', 'Shift+Command+K', 'F1', 'F20', 'Alt+F5', 'Alt+Tab', 'Command+Space'])('aceita %s', (a) => {
    expect(acceleratorProblem(a)).toBeNull();
  });

  it.each([
    ['', 'Falta'],
    ['Alt+Shift', 'Falta'],
    ['K', 'Junte'],
    ['Space', 'Junte'],
    ['Shift+K', 'Só ⇧'],
    ['Command+K', '⌘ com uma tecla só'],
    ['Alt+Semicolon', 'Use uma letra'],
    ['F21', 'Use uma letra'],
    ['Alt+Enter', 'Use uma letra'],
  ])('recusa %s', (a, reason) => expect(acceleratorProblem(a)).toContain(reason));
});

it('avisa das combinações do sistema, na mesma ordem que a gravação produz', () => {
  expect(systemUse(press('Space', '⌃'))).toBe('troca do idioma do teclado');
  expect(systemUse(press('Space', '⌘'))).toBe('busca do Spotlight');
  expect(systemUse(press('Digit4', '⇧⌘'))).toBe('captura de tela');
  expect(systemUse(press('Tab', '⇧⌘'))).toBe('troca de apps');
  expect(systemUse(DEFAULT_ACCELERATOR)).toBeNull();
});
