import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import path from 'path';

/**
 * Captação sem Supabase (npm run dev): o navegador pede a pesquisa aqui e recebe as
 * empresas em NDJSON, pelo mesmo runProspectSearch que a ponte usa. Só existe no
 * servidor de desenvolvimento.
 */
const prospectSearchDev = (): Plugin => ({
  name: 'prospect-search-dev',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use('/__captacao/search', async (req, res) => {
      const origin = req.headers.origin;
      if (req.method !== 'POST' || !origin || new URL(origin).host !== req.headers.host) {
        res.statusCode = 403;
        res.end();
        return;
      }
      let body = '';
      for await (const chunk of req) body += chunk;
      let closed = false;
      res.on('close', () => { closed = true; });
      const send = (msg: unknown) => { res.write(`${JSON.stringify(msg)}\n`); };
      res.setHeader('Content-Type', 'application/x-ndjson');
      try {
        // @ts-expect-error módulo .mjs da ponte, sem tipos
        const { runProspectSearch } = await import('./scripts/prospect-search.mjs');
        await runProspectSearch(JSON.parse(body), {
          onRows: (rows: unknown) => send({ rows }),
          onProgress: (progress: unknown) => send({ progress }),
          canceled: () => closed,
        });
        send({ done: true });
      } catch (e) {
        send({ error: (e as Error).message });
      }
      res.end();
    });
  },
});

export default defineConfig({
  plugins: [react(), viteSingleFile(), prospectSearchDev()],
  base: './',
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 3100,
  },
});
