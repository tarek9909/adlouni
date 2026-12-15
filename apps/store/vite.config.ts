import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import type { Plugin, Rollup } from 'vite';
import { defineConfig } from 'vitest/config';

const api = process.env.API_URL ?? 'http://127.0.0.1:4000';

/** The pages early.js warms, and the module that holds each one's code. */
const ROUTES: Record<string, string> = {
  home: 'features/home/HomePage.tsx',
  list: 'features/list/ListPage.tsx',
  product: 'features/product/ProductPage.tsx',
  search: 'features/search/SearchPage.tsx',
};

/**
 * Serves src/early.js as /early.js. In a build, its ROUTE_CHUNKS placeholder becomes each page's
 * code files (its chunk and the chunks that chunk imports, minus what the page loads anyway),
 * so a first visit fetches the page's code alongside the main code instead of after it.
 */
function earlyScript(): Plugin {
  const source = () => readFileSync(fileURLToPath(new URL('./src/early.js', import.meta.url)), 'utf8');
  let ssr = false;
  return {
    name: 'adlouni-early-script',
    configResolved(c) {
      ssr = !!c.build.ssr;
    },
    configureServer(server) {
      server.middlewares.use('/early.js', (_req, res) => {
        res.setHeader('Content-Type', 'text/javascript');
        res.end(source());
      });
    },
    // written after the bundle is final: a style-only chunk (the info pages' CSS) is dropped late, and
    // listing it sent every category page after a script file that does not exist
    writeBundle(opts, bundle: Rollup.OutputBundle) {
      if (ssr) return; // the server build has no early.js
      const chunks = Object.values(bundle).filter((c): c is Rollup.OutputChunk => c.type === 'chunk');
      const entry = chunks.find((c) => c.isEntry);
      const always = new Set<string>(entry ? [entry.fileName, ...entry.imports] : []);
      const byFile = new Map(chunks.map((c) => [c.fileName, c]));
      const map: Record<string, string[]> = {};
      for (const [route, mod] of Object.entries(ROUTES)) {
        const chunk = chunks.find((c) => c.facadeModuleId?.replace(/\\/g, '/').endsWith(mod));
        if (!chunk) this.error(`early.js: no chunk for ${mod}`);
        const files = new Set<string>();
        const walk = (f: string) => {
          if (files.has(f) || always.has(f)) return;
          files.add(f);
          for (const i of byFile.get(f)?.imports ?? []) walk(i);
        };
        walk(chunk!.fileName);
        map[route] = [...files].filter((f) => bundle[f]); // only files the build really wrote
      }
      const code = source();
      if (!code.includes('/*ROUTE_CHUNKS*/ {}')) this.error('early.js: ROUTE_CHUNKS placeholder missing');
      writeFileSync(join(opts.dir ?? 'dist', 'early.js'), code.replace('/*ROUTE_CHUNKS*/ {}', JSON.stringify(map)));
    },
  };
}

export default defineConfig({
  plugins: [react(), earlyScript()],
  server: {
    port: Number(process.env.PORT ?? 5175),
    strictPort: true,
    proxy: { '/api': { target: api }, '/media': { target: api } },
  },
  build: { target: 'es2022', sourcemap: true },
  test: { environment: 'jsdom', include: ['src/**/*.test.{ts,tsx}'] },
});
