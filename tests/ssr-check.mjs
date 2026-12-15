// Checks the store pages the server draws (apps/api/src/modules/seo.ts + apps/store/src/entry-server.tsx):
//  1. the page arrives drawn: its heading and main photo are readable with JavaScript switched off
//  2. with JavaScript on, the app takes the page over with no mismatch and without fetching the
//     same data again
//  3. the page still works afterwards (a size can be chosen and added to the cart)
// Runs against tests/serve-store.mjs (built store + API), the way production serves it.
//   node tests/ssr-check.mjs          (the API from tests/e2e.env must be running; the store must be built)
import { chromium } from '@playwright/test';
import { API_URL } from './lib/env.mjs';
import { serveStore } from './serve-store.mjs';

const PORT = 5488;
const base = `http://localhost:${PORT}`;
const server = await serveStore(PORT);
const jacket = (await (await fetch(`${API_URL}/api/v1/products?category=jackets&sort=price_asc&limit=1`)).json()).items[0];
const PAGES = [
  { path: '/', main: 'section[aria-label="Highlights"] img', data: '/api/v1/store/home' },
  { path: '/c/jackets', main: 'main .pgrid img', heading: 'Jackets', data: '/api/v1/products?' },
  { path: `/products/${jacket.slug}`, main: 'main img', heading: jacket.title, data: `/api/v1/products/${jacket.slug}` },
  { path: '/search?q=hoodie', main: 'main .pgrid img', data: '/api/v1/search?' },
  { path: '/about', main: 'main img', heading: 'Dressed by family.', data: '/api/v1/store/config' },
];

const problems = [];
const browser = await chromium.launch({ channel: 'msedge' });
try {
  for (const p of PAGES) {
    // 1. without JavaScript
    const off = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 412, height: 823 } });
    const page = await off.newPage();
    await page.goto(base + p.path);
    if (!(await page.locator('html[data-ssr]').count())) problems.push(`${p.path}: not drawn by the server`);
    if (!(await page.locator(p.main).first().isVisible())) problems.push(`${p.path}: main photo not in the page without JavaScript`);
    if (p.heading && !(await page.getByRole('heading', { level: 1, name: p.heading }).isVisible())) problems.push(`${p.path}: heading "${p.heading}" not in the page without JavaScript`);
    await off.close();

    // 2. with JavaScript: the app takes over
    const on = await browser.newContext({ viewport: { width: 412, height: 823 } });
    const live = await on.newPage();
    const refetched = [];
    const errors = [];
    live.on('request', (r) => r.url().includes(p.data) && refetched.push(r.url()));
    live.on('pageerror', (e) => errors.push(e.message));
    live.on('console', (m) => m.type() === 'error' && !/favicon|fonts\.g/.test(m.text()) && errors.push(m.text()));
    await live.goto(base + p.path, { waitUntil: 'networkidle' });
    const mismatches = await live.evaluate(() => window.__hydrationErrors ?? 0);
    if (mismatches) problems.push(`${p.path}: the app and the server drew different pages (${mismatches} mismatch${mismatches > 1 ? 'es' : ''})`);
    if (refetched.length) problems.push(`${p.path}: the app fetched data the page already had: ${refetched.join(', ')}`);
    if (errors.length) problems.push(`${p.path}: errors: ${errors.join(' | ').slice(0, 300)}`);
    if ((await live.locator('h1').count()) > 1) problems.push(`${p.path}: the page is drawn twice`);

    // 3. still works: on the product page, choose a size and add to the cart
    if (p.path.startsWith('/products/')) {
      const sizes = live.getByRole('radiogroup', { name: 'Size' }).getByRole('radio');
      for (let i = 0; i < (await sizes.count()); i++) {
        if ((await sizes.nth(i).getAttribute('aria-disabled')) !== 'true') {
          await sizes.nth(i).click();
          break;
        }
      }
      await live.getByRole('button', { name: /Add to cart/ }).last().click();
      // the cart drawer's code downloads on first open, so wait for it
      const opened = await live.getByRole('dialog', { name: /Your cart/ }).waitFor({ state: 'visible', timeout: 10_000 }).then(() => true, () => false);
      if (!opened) problems.push(`${p.path}: adding to the cart did nothing after the app took over`);
    }
    await on.close();
    console.log(`${problems.some((x) => x.startsWith(`${p.path}:`)) ? '✘' : '✔'} ${p.path}`);
  }
} finally {
  await browser.close();
  server.close();
}
console.log(problems.length ? `\nFAILED\n  ${problems.join('\n  ')}` : '\nserver-drawn pages: readable without JavaScript, taken over by the app with no mismatch and no refetch');
process.exit(problems.length ? 1 : 0);
