import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { qs } from './data/api.ts';
import { listFiltersFromUrl, listQuery } from './data/queries.ts';

/**
 * src/early.js (served as /early.js) asks for a page's data before the app's code arrives. Its requests are only
 * used when they match the app's exactly, so this runs the real script for a set of addresses
 * and compares what it asks for with what the app would ask for.
 */
const script = readFileSync(join(import.meta.dirname, 'early.js'), 'utf8');

function earlyRequests(url: string, drawnByServer = false) {
  const u = new URL(url, 'http://store.test');
  const asked: string[] = [];
  const links: Array<Record<string, string>> = [];
  const el = () => {
    const attrs: Record<string, string> = {};
    return { attrs, setAttribute: (k: string, v: string) => (attrs[k] = v), set rel(v: string) { attrs.rel = v; }, set as(v: string) { attrs.as = v; }, set href(v: string) { attrs.href = v; } };
  };
  const window: Record<string, unknown> = {
    fetch: (path: string) => {
      asked.push(path.replace(/^\/api\/v1/, ''));
      return Promise.resolve(new Response('{}', { status: 200 }));
    },
    URLSearchParams,
  };
  runInNewContext(script, {
    window,
    fetch: window.fetch,
    URLSearchParams,
    location: { pathname: u.pathname, search: u.search },
    document: { documentElement: { hasAttribute: (k: string) => drawnByServer && k === 'data-ssr' }, createElement: el, head: { appendChild: (l: { attrs: Record<string, string> }) => links.push(l.attrs) } },
  });
  return { asked, early: Object.keys(window.__early as object), links };
}

const appList = (url: string) => {
  const u = new URL(url, 'http://store.test');
  return `/products${qs(listQuery(listFiltersFromUrl(u.pathname, u.searchParams)))}`;
};

describe('early.js asks for exactly what the app will', () => {
  it.each(['/shop', '/sale', '/c/jackets', '/c/t-shirts?sort=price_asc', '/c/jackets?sizes=2,3&colours=Black&min=10&max=40', '/shop?sale=1&sort=price_desc', '/c/jackets/', '/c/caf%C3%A9'])('list %s', (url) => {
    const r = earlyRequests(url);
    expect(r.asked).toContain(appList(url));
    expect(r.asked).toContain('/store/config');
  });

  it('home: config, home and the newest ten', () => {
    expect(earlyRequests('/').asked).toEqual(['/store/config', '/store/home', `/products${qs(listQuery({ sort: 'newest', limit: 10 }))}`]);
  });

  it('product page', () => {
    expect(earlyRequests('/products/relaxed-tee-1').asked).toContain(`/products/${encodeURIComponent('relaxed-tee-1')}`);
  });

  it('search trims the words like the page does, and skips one-letter searches', () => {
    expect(earlyRequests('/search?q=%20black%20hoodie%20').asked).toContain(`/search${qs({ q: 'black hoodie', limit: 48 })}`);
    expect(earlyRequests('/search?q=a').asked).toEqual(['/store/config']);
  });

  it('other pages only warm the store settings', () => {
    expect(earlyRequests('/checkout').asked).toEqual(['/store/config']);
    expect(earlyRequests('/pages/delivery').asked).toEqual(['/store/config']);
  });

  it('a page the server already drew: no data requests, but fonts and the page code still start early', () => {
    const r = earlyRequests('/products/relaxed-tee-1', true);
    expect(r.asked).toEqual([]);
    expect(r.links.some((l) => l.rel === 'stylesheet')).toBe(true);
  });

  it('loads the fonts without a blocking <link> in the page', () => {
    expect(earlyRequests('/').links.some((l) => l.rel === 'stylesheet' && /fonts\.googleapis/.test(l.href ?? ''))).toBe(true);
  });
});
