/**
 * Store pages drawn on the server (apps/store/src/entry-server.tsx), so a phone shows the main
 * photo and text before the app's code has downloaded. modules/seo.ts writes the result into
 * the page.
 *
 * - Data comes from this API's own endpoints over loopback (2-5 ms when cached), so it is exactly
 *   what the app would fetch, with the same caching rules.
 * - Drawing runs in a pool of worker threads: React rendering takes 20-50 ms per page and would
 *   otherwise stall every other request in flight.
 * - Each drawing is cached per address and store build and dropped whenever the catalogue,
 *   promotions, content or settings change (never served stale). Visitors arriving together
 *   share one drawing, and recently visited pages are drawn again in the background soon after
 *   they are dropped, so most visitors never wait for a drawing.
 * - The cache is per process: with more than one server process each keeps its own drawings, so the
 *   lifetime is also capped at a minute. A drawing is dropped by an edit in its own process at once and
 *   by a promotion starting or ending in every process (ttlUntil).
 */
import { statSync } from 'node:fs';
import { cpus } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { config } from '../config.ts';
import { cache, TAGS, ttlUntil } from '../lib/cache.ts';
import { logger } from '../lib/logger.ts';
import { loadPromotions } from './promotions-data.ts';

type Seed = { key: readonly unknown[]; path: string; shape?: string };
interface StoreSsr {
  planFor(url: string): Seed[] | null;
  cached(seed: Seed, answer: unknown): unknown;
}

const LIMIT_MS = 1500;
const WARM_EVERY_MS = 2000;
const WARM_KEEP = 40;

const mtimeOf = (file: string) => {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return 0;
  }
};

/* The build: planFor and cached run here (cheap); render runs in the workers. */
let build: { mod: StoreSsr; entry: string; mtime: number } | null = null;
async function storeBuild() {
  const file = config.STORE_SSR_ENTRY;
  const mtime = file ? mtimeOf(file) : 0;
  if (!file || !mtime) return null;
  if (build?.mtime === mtime) return build;
  const entry = `${pathToFileURL(resolve(file)).href}?v=${mtime}`;
  try {
    build = { mod: (await import(entry)) as StoreSsr, entry, mtime };
    return build;
  } catch (err) {
    logger.warn({ err, file }, 'store server build could not be loaded; pages are drawn in the browser');
    return null;
  }
}

/* --------------------------- worker pool --------------------------- */

type Job = { resolve: (html: string | null) => void; reject: (e: Error) => void };
const POOL_SIZE = Math.max(1, Math.min(4, Number(process.env.SSR_WORKERS ?? Math.ceil(cpus().length / 4))));
const pool: Array<{ worker: Worker; busy: number }> = [];
const jobs = new Map<number, Job>();
let nextId = 1;

function spawn(): { worker: Worker; busy: number } {
  const slot = { worker: new Worker(new URL('./ssr-worker.mjs', import.meta.url)), busy: 0 };
  slot.worker.unref();
  slot.worker.on('message', (m: { id: number; html?: string | null; error?: string }) => {
    const job = jobs.get(m.id);
    if (!job) return;
    jobs.delete(m.id);
    slot.busy--;
    if (m.error) job.reject(new Error(m.error));
    else job.resolve(m.html ?? null);
  });
  slot.worker.on('error', (err) => logger.warn({ err }, 'store drawing thread failed'));
  slot.worker.on('exit', () => {
    // a thread that died is replaced on the next drawing; its waiting pages fall back to the plain page
    const i = pool.indexOf(slot);
    if (i >= 0) pool.splice(i, 1);
  });
  pool.push(slot);
  return slot;
}

function draw(entry: string, url: string, seeds: Array<{ key: readonly unknown[]; data: unknown }>): Promise<string | null> {
  while (pool.length < POOL_SIZE) spawn();
  const slot = pool.reduce((a, b) => (b.busy < a.busy ? b : a));
  slot.busy++;
  const id = nextId++;
  return new Promise((resolve, reject) => {
    jobs.set(id, { resolve, reject });
    slot.worker.postMessage({ id, entry, url, seeds });
  });
}

/* ---------------------------- drawing ----------------------------- */

const recent = new Map<string, number>(); // address -> last visit, for the background re-drawing

/**
 * The page drawn with the store's own components, and the data it was drawn from (which the
 * browser app starts from). Null (the browser draws the page as before) when there is no server
 * build, the page is not one drawn here, or anything fails or takes over LIMIT_MS.
 */
export async function firstView(url: string, visit = true): Promise<{ html: string; seeds: string } | null> {
  const b = await storeBuild();
  const plan = b?.mod.planFor(url);
  if (!b || !plan) return null;
  if (visit) {
    recent.delete(url);
    recent.set(url, Date.now());
    if (recent.size > WARM_KEEP) recent.delete(recent.keys().next().value!);
  }
  // kept until the next promotion starts or ends (that is not an edit, so nothing else would drop it), at most a minute
  const { nextChangeAt } = await loadPromotions();
  const work = cache.wrap(`ssr:${b.mtime}:${url}`, ttlUntil(nextChangeAt), [TAGS.catalog, TAGS.promotions, TAGS.content, TAGS.settings], async () => {
    const answers = await Promise.all(
      plan.map(async (seed) => {
        const r = await fetch(`http://127.0.0.1:${config.PORT}/api/v1${seed.path}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(LIMIT_MS) });
        return r.ok ? { key: seed.key, data: b.mod.cached(seed, await r.json()) } : null;
      }),
    );
    const seeds = answers.filter((a): a is { key: readonly unknown[]; data: unknown } => a !== null);
    const html = await draw(b.entry, url, seeds);
    if (html === null) throw new Error('not drawn on the server');
    // "</script>" inside the data would end the tag early, so every "<" is written as \u003c
    return { html, seeds: JSON.stringify(seeds).replace(/</g, '\\u003c') };
  });
  try {
    return await Promise.race([work, new Promise<null>((r) => setTimeout(() => r(null), LIMIT_MS).unref())]);
  } catch (err) {
    logger.warn({ err, url }, 'first view not drawn on the server');
    return null;
  }
}

/*
 * Background re-drawing: every 2 s, pages visited in the last 10 minutes whose drawing was dropped
 * (a stock, price, promotion or content change, or the minute passed) are drawn again, one at a
 * time, so the next visitor finds them ready. A page still cached costs one map lookup.
 */
let warming = false;
const warmer = setInterval(async () => {
  if (warming || !config.STORE_SSR_ENTRY || !recent.size) return;
  warming = true;
  try {
    const since = Date.now() - 10 * 60_000;
    for (const [url, at] of [...recent]) {
      if (at < since) recent.delete(url);
      else await firstView(url, false);
    }
  } finally {
    warming = false;
  }
}, WARM_EVERY_MS);
warmer.unref();

export function resetFirstView() {
  build = null;
  recent.clear();
}
