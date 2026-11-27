/**
 * Request timing log for the speed work (perf/GOAL.md). Off unless PERF_LOG=1, so production is
 * unchanged. When on, every request (not a sample) adds one JSON line to perf/logs/<run>.jsonl:
 *   { t, m, route, url, s, ms, q, dbMs, poolMs, screen, bytes, exMs?, ex? }
 * ms runs from the first middleware to the moment the last byte is handed to the socket;
 * q and dbMs count the Kysely queries the request ran (summed time of each query).
 * The route is the pattern from the source (e.g. /api/v1/admin/orders/:id), matched the same
 * way as test/lib/routes.ts, so each line lands on one row of the inventory.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { monitorEventLoopDelay, PerformanceObserver } from 'node:perf_hooks';
import { createWriteStream, mkdirSync, readdirSync, readFileSync, type WriteStream } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextFunction, Request, Response } from 'express';

export const PERF_ON = process.env.PERF_LOG === '1' || process.env.PERF_LOG === 'true';

interface Ctx {
  q: number;
  dbMs: number;
  /** time inside steps that are slow on purpose (password hashing, photo processing), by step */
  ex: Record<string, number>;
  /** time spent waiting for a free database connection from the pool */
  poolMs: number;
}
const als = new AsyncLocalStorage<Ctx>();

/**
 * Wraps a mysql2 pool so the time a request waits for a connection is added to its line
 * (getConnection's callback runs in another request's context, so the context is taken first).
 */
export function timedPool<P extends { getConnection: (cb: (err: unknown, conn: unknown) => void) => void }>(pool: P): P {
  if (!PERF_ON) return pool;
  const get = pool.getConnection.bind(pool);
  return new Proxy(pool, {
    get(target, key, recv) {
      if (key !== 'getConnection') return Reflect.get(target, key, recv);
      return (cb: (err: unknown, conn: unknown) => void) => {
        const c = als.getStore();
        const t = performance.now();
        get((err, conn) => {
          if (c) c.poolMs += performance.now() - t;
          cb(err, conn);
        });
      };
    },
  });
}

/** Kysely `log` hook: adds each query's time to the request it ran for. */
export function perfQueryLog(event: { level: string; queryDurationMillis: number }): void {
  const c = als.getStore();
  if (!c) return;
  c.q++;
  c.dbMs += event.queryDurationMillis;
}

/**
 * Times a step that is slow on purpose (perf/GOAL.md, "Exceptions"), so the log can show where a
 * request's time went. Nothing is left out of a line's total: the step's time is only reported
 * next to it (exMs, ex), and perf/check.mjs subtracts it only for routes the owner approved.
 */
export async function perfStep<T>(step: string, fn: () => Promise<T>): Promise<T> {
  const c = PERF_ON ? als.getStore() : undefined;
  if (!c) return fn();
  const t = performance.now();
  try {
    return await fn();
  } finally {
    c.ex[step] = (c.ex[step] ?? 0) + performance.now() - t;
  }
}

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..');
interface Pattern {
  method: string;
  path: string;
  re: RegExp;
  params: number;
}

/** Every route pattern the API serves, read from the source (same rules as test/lib/routes.ts, plus loops and the MCP router). */
export function routePatterns(): Pattern[] {
  const app = readFileSync(join(SRC, 'app.ts'), 'utf8');
  const base: Record<string, string> = { storeRouter: '/api/v1', seoRouter: '', mcpRouter: '' };
  for (const [, at, name] of app.matchAll(/admin\.use\('([^']+)', (\w+Router)\)/g)) base[name!] = `/api/v1/admin${at === '/' ? '' : at}`;
  for (const [, name] of app.matchAll(/store\.use\((\w+Router)\)/g)) base[name!] = '/api/v1';
  const out: Pattern[] = [];
  const add = (method: string, path: string) => {
    const re = new RegExp(`^${path.replace(/[.]/g, '\\.').replace(/:\w+/g, '[^/]+')}$`);
    out.push({ method, path, re, params: (path.match(/:\w+/g) ?? []).length });
  };
  const files = [...readdirSync(join(SRC, 'modules')).map((f) => join(SRC, 'modules', f)), join(SRC, 'mcp', 'router.ts')];
  for (const file of files) {
    const lines = readFileSync(file, 'utf8').split('\n');
    let loop: string[] | null = null;
    lines.forEach((text) => {
      const l = /for \(const \w+ of \[([^\]]+)\]/.exec(text);
      if (l) loop = [...l[1]!.matchAll(/'([^']+)'/g)].map((x) => x[1]!);
      const m = /^\s*(\w+Router)\.(get|post|patch|put|delete)\(\s*'([^']*)'/.exec(text);
      const t = /^\s*(\w+Router)\.(get|post|patch|put|delete)\(\s*`([^`$]*)\$\{\w+\}([^`]*)`/.exec(text);
      if (m && base[m[1]!] !== undefined) add(m[2]!.toUpperCase(), (base[m[1]!] + (m[3] === '/' ? '' : m[3]!)) || '/');
      if (t && base[t[1]!] !== undefined && loop) for (const v of loop) add(t[2]!.toUpperCase(), base[t[1]!] + t[3]! + v + t[4]!);
    });
  }
  add('GET', '/api/v1/health');
  // seo.ts: every other GET is the store's HTML page with its head tags (a regex route)
  out.push({ method: 'GET', path: '(store html) /*', re: /^\/(?!api\/|api$|media\/).*/, params: 99 });
  return out;
}

let patterns: Pattern[] | undefined;
export function routeOf(method: string, url: string): string {
  patterns ??= routePatterns();
  const path = url.split('?')[0]!.replace(/\/$/, '') || '/';
  const m = method === 'HEAD' ? 'GET' : method;
  const hit = patterns.filter((r) => r.method === m && r.re.test(path)).sort((a, b) => a.params - b.params)[0];
  if (hit) return hit.path;
  if (method === 'OPTIONS') return 'OPTIONS (preflight)';
  if (path.startsWith('/media/')) return '/media/*';
  return `unmatched ${path}`;
}

let out: WriteStream | undefined;
export let perfLogFile = '';
function stream(): WriteStream {
  if (out) return out;
  startLoopLog();
  const dir = process.env.PERF_DIR ? resolve(process.env.PERF_DIR) : resolve(SRC, '../../../perf/logs');
  mkdirSync(dir, { recursive: true });
  const run = process.env.PERF_RUN || `api-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  perfLogFile = join(dir, `${run}.jsonl`);
  out = createWriteStream(perfLogFile, { flags: 'a' });
  return out;
}

/**
 * Event-loop delay and garbage collection, once a second, to <run>.loop.jsonl next to the request
 * log: a slow request whose time is not in the database shows up here as a busy loop or a GC pause.
 */
function startLoopLog(): void {
  const h = monitorEventLoopDelay({ resolution: 5 });
  h.enable();
  let gcMs = 0;
  let gcMax = 0;
  const obs = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      gcMs += e.duration;
      gcMax = Math.max(gcMax, e.duration);
    }
  });
  obs.observe({ entryTypes: ['gc'] });
  let loop: WriteStream | undefined;
  setInterval(() => {
    loop ??= createWriteStream(perfLogFile.replace(/\.jsonl$/, '.loop.jsonl'), { flags: 'a' });
    // event-loop delay in ms (the histogram counts nanoseconds)
    loop.write(`${JSON.stringify({ t: new Date().toISOString(), lagP99: Math.round(h.percentile(99) / 1e4) / 100, lagMax: Math.round(h.max / 1e4) / 100, gcMs: Math.round(gcMs * 100) / 100, gcMax: Math.round(gcMax * 100) / 100 })}\n`);
    h.reset();
    gcMs = 0;
    gcMax = 0;
  }, 1000).unref();
}

/** First middleware: starts the clock and writes the line when the response has been sent. */
export function perfMiddleware(req: Request, res: Response, next: NextFunction): void {
  const start = process.hrtime.bigint();
  const ctx: Ctx = { q: 0, dbMs: 0, ex: {}, poolMs: 0 };
  const url = req.originalUrl;
  let written = false;
  const write = (aborted: boolean) => {
    if (written) return;
    written = true;
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    const line = {
      t: new Date().toISOString(),
      m: req.method,
      route: routeOf(req.method, url),
      url: url.length > 200 ? `${url.slice(0, 200)}…` : url,
      s: aborted ? 0 : res.statusCode,
      ms: Math.round(ms * 100) / 100,
      q: ctx.q,
      dbMs: Math.round(ctx.dbMs * 100) / 100,
      poolMs: Math.round(ctx.poolMs * 100) / 100,
      screen: req.get('x-screen') ?? null,
      bytes: Number(res.getHeader('content-length') ?? 0) || null,
      ...(Object.keys(ctx.ex).length
        ? { exMs: Math.round(Object.values(ctx.ex).reduce((a, b) => a + b, 0) * 100) / 100, ex: Object.fromEntries(Object.entries(ctx.ex).map(([k, v]) => [k, Math.round(v * 100) / 100])) }
        : {}),
      ...(aborted ? { aborted: true } : {}),
    };
    stream().write(`${JSON.stringify(line)}\n`);
  };
  res.on('finish', () => write(false));
  // a request the client gave up on is logged too (status 0), never dropped
  res.on('close', () => write(!res.writableFinished));
  als.run(ctx, next);
}
