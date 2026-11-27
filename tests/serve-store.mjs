// The store the way production serves it: the built files (apps/store/dist) as static files,
// everything else (pages, /api, /media) passed to the API, which sends each page already drawn.
// Used by tests/lighthouse.mjs and tests/ssr-check.mjs.
//   node tests/serve-store.mjs [port]      (default 5486; the API from tests/e2e.env must be running)
import { createReadStream, statSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { API_URL } from './lib/env.mjs';

const dist = fileURLToPath(new URL('../apps/store/dist', import.meta.url));
const api = new URL(API_URL);
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webp': 'image/webp', '.map': 'application/json', '.woff2': 'font/woff2' };

/**
 * opts.forLighthouse drops the API's Cross-Origin-Opener-Policy header: with it, Chrome moves the
 * page to a new process on navigation and Lighthouse loses the start of the load (NO_NAVSTART).
 * It does not change how fast a page loads for a shopper.
 */
export function serveStore(port = 5486, opts = {}) {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = normalize(join(dist, path));
    let isFile = false;
    try {
      isFile = file.startsWith(dist) && path !== '/' && path !== '/index.html' && statSync(file).isFile();
    } catch {
      /* not a built file */
    }
    if (isFile && req.method === 'GET') {
      // hashed files never change; early.js keeps its name, so it is checked each time
      res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' });
      createReadStream(file).pipe(res);
      return;
    }
    const up = request({ host: api.hostname, port: api.port, method: req.method, path: req.url, headers: { ...req.headers, host: `${api.hostname}:${api.port}` } }, (r) => {
      const headers = { ...r.headers };
      if (opts.forLighthouse) delete headers['cross-origin-opener-policy'];
      res.writeHead(r.statusCode ?? 502, headers);
      r.pipe(res);
    });
    up.on('error', () => {
      res.writeHead(502).end('API not reachable');
    });
    req.pipe(up);
  });
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}

if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('serve-store.mjs')) {
  const port = Number(process.argv[2] ?? 5486);
  await serveStore(port);
  console.log(`store (built, drawn by the API) on http://localhost:${port}`);
}
