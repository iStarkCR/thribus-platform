/** Atalho global do Mac: evento do teclado → texto do Tauri ("Alt+Shift+Space") → símbolos do Mac. */

type KeyEvent = Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>;

export const DEFAULT_ACCELERATOR = 'Alt+Shift+Space';

// Ordem em que o macOS escreve os modificadores.
const MODIFIERS = [
  { name: 'Control', flag: 'ctrlKey', symbol: '⌃' },
  { name: 'Alt', flag: 'altKey', symbol: '⌥' },
  { name: 'Shift', flag: 'shiftKey', symbol: '⇧' },
  { name: 'Command', flag: 'metaKey', symbol: '⌘' },
] as const;

const KEY_LABEL: Record<string, string> = { Space: 'Espaço', Tab: 'Tab', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };
const FUNCTION_KEY = /^F([1-9]|1\d|20)$/;
const MODIFIER_CODE = /^(Control|Alt|Shift|Meta|OS)(Left|Right)$|^(Fn|FnLock|CapsLock|Unidentified)?$/;

const isModifier = (token: string) => MODIFIERS.some((m) => m.name === token);
const split = (accelerator: string) => {
  const tokens = accelerator.split('+').filter(Boolean);
  return { mods: tokens.filter(isModifier), key: tokens.find((t) => !isModifier(t)) ?? null };
};

/**
 * Combinação apertada, ainda que incompleta ("Alt+Shift"). Usa `code` porque com ⌥ o `key`
 * vira o caractere digitado (⌥C = "ç") e com Espaço vira um espaço invisível.
 */
export function acceleratorFromEvent(e: KeyEvent): string {
  const key = MODIFIER_CODE.test(e.code) ? '' : e.code.replace(/^(Key|Digit)(?=.$)/, '');
  return [heldModifiers(e), key].filter(Boolean).join('+');
}

export const heldModifiers = (e: KeyEvent) => MODIFIERS.filter((m) => e[m.flag]).map((m) => m.name).join('+');

export const hasMainKey = (accelerator: string) => split(accelerator).key !== null;

export function formatAccelerator(accelerator: string): string {
  const { mods, key } = split(accelerator);
  return MODIFIERS.filter((m) => mods.includes(m.name)).map((m) => m.symbol).join('') + (key ? KEY_LABEL[key] ?? key : '');
}

/** Motivo de a combinação não servir, ou null. Segue as regras de `check` em src-tauri/src/settings.rs. */
export function acceleratorProblem(accelerator: string): string | null {
  const { mods, key } = split(accelerator);
  if (!key) return 'Falta uma tecla além de ⌃ ⌥ ⇧ ⌘.';
  // Pontuação e acento mudam de lugar em cada teclado: o nome mostrado sairia errado.
  if (!/^[A-Z0-9]$/.test(key) && !KEY_LABEL[key] && !FUNCTION_KEY.test(key)) return 'Use uma letra, um número, Espaço, Tab, uma seta ou F1 a F20.';
  if (FUNCTION_KEY.test(key)) return null;
  if (!mods.length) return 'Junte ⌃, ⌥ ou ⌘ à tecla.';
  if (mods.length === 1 && mods[0] === 'Shift') return 'Só ⇧ atrapalha a digitação. Junte ⌃, ⌥ ou ⌘.';
  if (mods.length === 1 && mods[0] === 'Command' && key !== 'Space') return '⌘ com uma tecla só já é atalho dos apps. Junte ⌃, ⌥ ou ⇧.';
  return null;
}

const SYSTEM_USE: Record<string, string> = {
  'Command+Space': 'busca do Spotlight',
  'Alt+Command+Space': 'busca do Finder',
  'Control+Space': 'troca do idioma do teclado',
  'Control+Alt+Space': 'troca do idioma do teclado',
  'Control+Command+Space': 'emojis e símbolos',
  'Shift+Command+3': 'captura de tela',
  'Shift+Command+4': 'captura de tela',
  'Shift+Command+5': 'captura de tela',
  'Shift+Command+6': 'captura de tela',
  'Control+Shift+Command+3': 'captura de tela',
  'Control+Shift+Command+4': 'captura de tela',
  'Command+Tab': 'troca de apps',
  'Shift+Command+Tab': 'troca de apps',
  'Control+ArrowUp': 'Mission Control',
  'Control+ArrowDown': 'janelas do app',
  'Control+ArrowLeft': 'troca de mesa',
  'Control+ArrowRight': 'troca de mesa',
  'Control+Command+Q': 'bloqueio da tela',
  'Shift+Command+Q': 'encerrar a sessão do Mac',
  'Alt+Command+D': 'mostrar ou esconder o Dock',
  F11: 'mostrar a mesa',
};

/** O que o macOS costuma fazer com essa combinação, ou null. É aviso, não bloqueio. */
export const systemUse = (accelerator: string): string | null => SYSTEM_USE[accelerator] ?? null;
