/**
 * Compila src/services/cortex-router.ts num .mjs autocontido, pra rodar fora do Vite.
 *
 * O roteador é TS e importa `@/lib/supabase` (que usa `import.meta.env`); `route()` não toca
 * no Supabase, então ele entra como stub vazio.
 *
 * Uso: node scripts/build-router.mjs <arquivo de saída>
 */
import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');

const aliases = {
  name: 'thribus-aliases',
  setup(b) {
    b.onResolve({ filter: /^@\/lib\/supabase$/ }, () => ({ path: 'supabase-stub', namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
      contents: 'export const supabase = null; export const isSupabaseConfigured = false;', loader: 'js',
    }));
    b.onResolve({ filter: /^@\// }, (a) => ({ path: path.join(SRC, a.path.slice(2)) }));
  },
};

export async function routerCode() {
  const result = await build({
    entryPoints: [path.join(SRC, 'services', 'cortex-router.ts')],
    bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent', plugins: [aliases],
  });
  return result.outputFiles[0].text;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { writeFile } = await import('node:fs/promises');
  if (!process.argv[2]) { console.error('Uso: node scripts/build-router.mjs <arquivo de saída>'); process.exit(1); }
  await writeFile(process.argv[2], await routerCode());
}
