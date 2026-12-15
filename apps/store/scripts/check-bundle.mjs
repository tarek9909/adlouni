// Fails the build when the bundle breaks the performance budget (frontend plan section 14):
// store budget: first load (entry JS + CSS) under 132 KB gzip (React + React Router + TanStack Query alone are ~108 KB), every other chunk under 80 KB gzip.
// Raised from 130 KB on 15 Dec 2026 (docs/audit-fixes-plan.md): the audit's accessibility fixes (pause buttons on the running bands, the Shop menu shell and focus handling,
// the route error shell, the shared phone rule) cost about 2.5 KB, and the restyle itself had 1.2 KB of headroom. Home LCP was re-measured; do not raise it again without a measurement.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const dir = new URL('../dist/assets/', import.meta.url);
const html = readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8');
const entry = new Set([...html.matchAll(/assets\/([\w.-]+\.(?:js|css))/g)].map((m) => m[1]));
const kb = (n) => Math.round(n / 102.4) / 10;
let first = 0;
const problems = [];
const rows = [];
for (const f of readdirSync(dir)) {
  if (!/\.(js|css)$/.test(f)) continue;
  const size = gzipSync(readFileSync(join(dir.pathname.replace(/^\/(\w:)/, '$1'), f))).length;
  if (entry.has(f)) first += size;
  else if (f.endsWith('.js') && size > 80 * 1024) problems.push(`${f} is ${kb(size)} KB gzip (budget 80 KB)`);
  rows.push([f, size]);
}
// every file early.js tells the browser to fetch must exist: a missing one is a failing request on each page that uses it
const written = new Set(readdirSync(dir));
const early = readFileSync(new URL('../dist/early.js', import.meta.url), 'utf8');
for (const m of early.matchAll(/assets\/([\w.-]+\.(?:js|css))/g)) if (!written.has(m[1])) problems.push(`early.js lists assets/${m[1]}, which the build did not write`);
if (first > 132 * 1024) problems.push(`first load is ${kb(first)} KB gzip (budget 132 KB)`);
rows.sort((a, b) => b[1] - a[1]);
console.log(`first load: ${kb(first)} KB gzip; largest chunks:`);
for (const [f, s] of rows.slice(0, 6)) console.log(`  ${kb(s).toString().padStart(6)} KB  ${f}`);
if (problems.length) {
  console.error(`\nBundle budget exceeded:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log('bundle budget OK');
