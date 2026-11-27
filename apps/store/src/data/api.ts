/** Store API client: JSON in and out, 15 s timeout, errors with the server's code and details. */
export const API = '/api/v1';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

type Query = Record<string, string | number | boolean | undefined | null>;
export function qs(q?: Query): string {
  if (!q) return '';
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

/**
 * The store page a request comes from (e.g. store/products/:slug), for the API's speed log
 * (perf/GOAL.md). Sent only in development builds, so production requests stay simple CORS
 * requests with no preflight.
 */
export function screenName(pathname: string = typeof location === 'undefined' ? '/' : location.pathname): string {
  const p = pathname.replace(/\/+$/, '');
  const m = /^\/(c|products|order|pages)\/[^/]+$/.exec(p);
  const name = m ? `/${m[1]}/${m[1] === 'order' ? ':token' : ':slug'}` : p || '/home';
  return `store${name}`;
}
const SEND_SCREEN = import.meta.env.DEV || import.meta.env.VITE_PERF_SCREEN === '1';

declare global {
  interface Window {
    __early?: Record<string, Promise<Response>>;
  }
}
/** An answer src/early.js (served as /early.js) already started for this request; each is used once, so later visits fetch fresh data. */
function takeEarly(key: string): Promise<Response> | undefined {
  const store = typeof window === 'undefined' ? undefined : window.__early;
  const p = store?.[key];
  if (p) delete store![key];
  return p;
}

async function send<T>(method: string, path: string, opts: { query?: Query; body?: unknown; headers?: Record<string, string>; signal?: AbortSignal } = {}): Promise<T> {
  const timeout = AbortSignal.timeout(15_000);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  let res: Response | undefined;
  // src/early.js (served as /early.js) may have asked for this already, while the app's code was still downloading
  const early = method === 'GET' ? takeEarly(`${path}${qs(opts.query)}`) : undefined;
  if (early) {
    try {
      res = await early;
    } catch {
      res = undefined; // failed early: ask again below
    }
  }
  try {
    res ??= await fetch(`${API}${path}${qs(opts.query)}`, {
      method,
      signal,
      headers: { Accept: 'application/json', ...(SEND_SCREEN ? { 'X-Screen': screenName() } : {}), ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...opts.headers },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError' && opts.signal?.aborted) throw e;
    throw new ApiError(0, 'network', 'No connection. Check your internet and try again.');
  }
  if (!res.ok) {
    let p: { error?: { code?: string; message?: string; details?: unknown } } = {};
    try {
      p = await res.json();
    } catch {
      /* not json */
    }
    throw new ApiError(res.status, p.error?.code ?? `http_${res.status}`, p.error?.message ?? 'Something went wrong. Please try again.', p.error?.details);
  }
  return (await res.json()) as T;
}

export const api = {
  get: <T>(path: string, query?: Query, signal?: AbortSignal) => send<T>('GET', path, { query, signal }),
  post: <T>(path: string, body: unknown, headers?: Record<string, string>) => send<T>('POST', path, { body, headers }),
};

export const errorText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
