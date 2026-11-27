// Phone speed of the store's production build, served the way production serves it (built files
// as static files, pages from the API already drawn: tests/serve-store.mjs), measured by
// Lighthouse with real phone throttling (slow 4G, a 4x slower CPU; see THROTTLING). Fails when a page's main content
// takes too long to appear (LCP) or the layout jumps while loading (CLS).
//   node tests/lighthouse.mjs      (npm run test:all runs it with the e2e API up)
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as chromeLauncher from 'chrome-launcher';
import lighthouse from 'lighthouse';
import { API_URL } from './lib/env.mjs';
import { serveStore } from './serve-store.mjs';

const LCP_MS = Number(process.env.LH_LCP_MS ?? 2500);
/**
 * 'devtools' really slows the browser down (slow 4G, a 4x slower CPU) and times what happens.
 * Lighthouse's default, 'simulate', instead estimates a phone from a fast unthrottled load; with
 * pages drawn by the server that estimate swings between about 1.3 and 3.9 s from one run to the
 * next, depending on whether the fast load happened to paint before or after the code ran.
 * LH_SIMULATE=1 uses the estimate.
 */
const THROTTLING = process.env.LH_SIMULATE ? 'simulate' : 'devtools';
const CLS = Number(process.env.LH_CLS ?? 0.1);
const PORT = 5486;
const store = fileURLToPath(new URL('../apps/store', import.meta.url));
const report = fileURLToPath(new URL('./report', import.meta.url));

// Playwright's Chromium, so no other browser is needed
const pw = join(process.env.LOCALAPPDATA ?? '', 'ms-playwright');
const dir = existsSync(pw) ? readdirSync(pw).filter((d) => /^chromium-\d+$/.test(d)).sort().at(-1) : undefined;
const chromePath = process.env.CHROME_PATH ?? (dir ? join(pw, dir, 'chrome-win64', 'chrome.exe') : undefined);

// always measure what the source builds today (LH_NO_BUILD=1 reuses dist, e.g. right after the bundle layer)
if (!process.env.LH_NO_BUILD || !existsSync(join(store, 'dist', 'index.html'))) {
  console.log('building the store…');
  const b = spawnSync('npm run build', { cwd: store, shell: true, stdio: 'inherit' });
  if (b.status !== 0) process.exit(1);
}
/** The first page element (HTML snippet) anywhere inside a Lighthouse details object. */
function firstNode(x) {
  if (!x || typeof x !== 'object') return '?';
  if (x.type === 'node' && (x.snippet || x.selector)) return String(x.snippet ?? x.selector).slice(0, 140);
  for (const v of Object.values(x)) {
    const f = firstNode(v);
    if (f !== '?') return f;
  }
  return '?';
}
let server;
const base = `http://localhost:${PORT}`;
const problems = [];
const rows = [];
let chrome;
try {
  server = await serveStore(PORT, { forLighthouse: true });
  // the cheapest jacket: a fixed page, whatever products earlier tests added
  const first = (await (await fetch(`${API_URL}/api/v1/products?category=jackets&sort=price_asc&limit=1`)).json()).items[0];
  const pages = ['/', '/c/jackets', `/products/${first.slug}`, '/search?q=hoodie'];
  chrome = await chromeLauncher.launch({ chromePath, chromeFlags: ['--headless=new', '--no-first-run'] });
  for (const p of pages) {
    // first visit warms the API's caches (data and the drawn page); the second is measured
    await lighthouse(base + p, { port: chrome.port, output: 'json', logLevel: 'error', onlyCategories: ['performance'], formFactor: 'mobile', throttlingMethod: THROTTLING });
    const r = await lighthouse(base + p, { port: chrome.port, output: 'json', logLevel: 'error', onlyCategories: ['performance'], formFactor: 'mobile', throttlingMethod: THROTTLING });
    const a = r.lhr.audits;
    const row = {
      page: p,
      score: Math.round((r.lhr.categories.performance.score ?? 0) * 100),
      lcpMs: Math.round(a['largest-contentful-paint'].numericValue),
      cls: Number(a['cumulative-layout-shift'].numericValue.toFixed(3)),
      fcpMs: Math.round(a['first-contentful-paint'].numericValue),
      tbtMs: Math.round(a['total-blocking-time'].numericValue),
    };
    rows.push(row);
    if (row.lcpMs > LCP_MS) problems.push(`${p}: main content after ${row.lcpMs} ms (limit ${LCP_MS}); largest element: ${firstNode(a['largest-contentful-paint-element']?.details)}`);
    if (row.cls > CLS) {
      const moved = (a['layout-shifts']?.details?.items ?? a['layout-shift-elements']?.details?.items ?? []).slice(0, 4).map((it) => `${(it.score ?? 0).toFixed(3)} ${firstNode(it)}`);
      problems.push(`${p}: layout shift ${row.cls} (limit ${CLS}); moved: ${moved.join(' | ') || '?'}`);
    }
  }
} finally {
  if (chrome) await chrome.kill();
  server?.close();
}
console.table(rows);
writeFileSync(join(report, 'lighthouse.json'), JSON.stringify(rows, null, 2));
console.log(problems.length ? `\nFAILED\n  ${problems.join('\n  ')}` : `\nphone speed passed: every page shows its main content within ${LCP_MS} ms with layout shift under ${CLS}`);
process.exit(problems.length ? 1 : 0);
