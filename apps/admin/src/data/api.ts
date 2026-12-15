/**
 * One fetch wrapper for the whole dashboard (frontend plan section 8):
 * cookies included, CSRF header on every request, 20 s timeout, JSON in and out,
 * errors as ApiError with the server's code, message, details and request id.
 */
export const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '/api/v1/admin';

export interface FieldIssue {
  path: string;
  message: string;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
    public requestId?: string | null,
  ) {
    super(message);
  }
  get fieldIssues(): FieldIssue[] {
    return this.code === 'validation_failed' && Array.isArray(this.details) ? (this.details as FieldIssue[]) : [];
  }
}

type Query = Record<string, string | number | boolean | null | undefined | Array<string | number>>;

export interface RequestOptions {
  body?: unknown;
  query?: Query;
  form?: FormData;
  ifMatch?: string | null;
  signal?: AbortSignal;
  /** return the raw Response (CSV downloads, HTML slips) */
  raw?: boolean;
}

let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (fn: () => void) => {
  onUnauthorized = fn;
};

export function buildQuery(q?: Query): string {
  if (!q) return '';
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === null || v === '') continue;
    if (Array.isArray(v)) {
      if (v.length) p.set(k, v.join(','));
    } else p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

export interface WithEtag<T> {
  data: T;
  etag: string | null;
}

/**
 * The dashboard screen a request comes from (e.g. admin/orders/:id), for the API's speed log
 * (perf/GOAL.md). Sent only in development builds, so production requests are unchanged.
 */
export function screenName(pathname: string = typeof location === 'undefined' ? '/' : location.pathname): string {
  const p = pathname
    .replace(/\/+$/, '')
    .replace(/\/\d+(?=\/|$)/g, '/:id')
    .replace(/^\/reset\/[^/]+$/, '/reset/:token')
    .replace(/^\/reports\/[^/]+$/, '/reports/:name');
  return `admin${p || '/overview'}`;
}
const SEND_SCREEN = import.meta.env.DEV || import.meta.env.VITE_PERF_SCREEN === '1';

/**
 * One signal that aborts when any of the given ones does. `AbortSignal.any` is missing before
 * iOS 17.4 / Safari 17.4, and calling it there broke every request, so link the signals by hand.
 */
export function anySignal(signals: AbortSignal[]): AbortSignal {
  if (typeof AbortSignal.any === 'function') return AbortSignal.any(signals);
  const ctrl = new AbortController();
  const done: Array<() => void> = [];
  const abort = (from: AbortSignal) => {
    for (const off of done) off();
    ctrl.abort(from.reason);
  };
  for (const s of signals) {
    if (s.aborted) {
      abort(s);
      break;
    }
    const on = () => abort(s);
    s.addEventListener('abort', on, { once: true });
    done.push(() => s.removeEventListener('abort', on));
  }
  return ctrl.signal;
}

async function send(method: string, path: string, o: RequestOptions = {}): Promise<Response> {
  const headers: Record<string, string> = { 'X-Requested-With': 'adlouni-admin', Accept: 'application/json' };
  if (SEND_SCREEN) headers['X-Screen'] = screenName();
  let body: BodyInit | undefined;
  if (o.form) body = o.form;
  else if (o.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(o.body);
  }
  if (o.ifMatch) headers['If-Match'] = o.ifMatch;
  const timeout = AbortSignal.timeout(o.form ? 120_000 : 20_000);
  const signal = o.signal ? anySignal([o.signal, timeout]) : timeout;
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}${buildQuery(o.query)}`, { method, headers, body, credentials: 'include', signal });
  } catch (e) {
    if ((e as Error).name === 'AbortError' && o.signal?.aborted) throw e;
    const timedOut = (e as Error).name === 'TimeoutError' || timeout.aborted;
    throw new ApiError(0, timedOut ? 'timeout' : 'network', timedOut ? 'The server took too long to answer. Try again.' : 'No connection to the server. Check your internet and try again.');
  }
  if (!res.ok) {
    const requestId = res.headers.get('X-Request-Id');
    let payload: { error?: { code?: string; message?: string; details?: unknown } } = {};
    try {
      payload = await res.json();
    } catch {
      /* not JSON */
    }
    const err = new ApiError(res.status, payload.error?.code ?? `http_${res.status}`, payload.error?.message ?? `Request failed (${res.status}).`, payload.error?.details, requestId);
    if (res.status === 401 && !path.startsWith('/auth/login')) onUnauthorized();
    throw err;
  }
  return res;
}

async function json<T>(res: Response): Promise<T> {
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export const api = {
  async get<T>(path: string, o?: RequestOptions): Promise<T> {
    return json<T>(await send('GET', path, o));
  },
  async getWithEtag<T>(path: string, o?: RequestOptions): Promise<WithEtag<T>> {
    const res = await send('GET', path, o);
    return { data: await json<T>(res), etag: res.headers.get('ETag') };
  },
  async post<T>(path: string, body?: unknown, o?: RequestOptions): Promise<T> {
    return json<T>(await send('POST', path, { ...o, body }));
  },
  async patch<T>(path: string, body: unknown, o?: RequestOptions): Promise<T> {
    return json<T>(await send('PATCH', path, { ...o, body }));
  },
  async put<T>(path: string, body: unknown, o?: RequestOptions): Promise<T> {
    return json<T>(await send('PUT', path, { ...o, body }));
  },
  async del<T = void>(path: string, o?: RequestOptions): Promise<T> {
    return json<T>(await send('DELETE', path, o));
  },
  async upload<T>(method: 'POST' | 'PATCH' | 'PUT', path: string, form: FormData): Promise<T> {
    return json<T>(await send(method, path, { form }));
  },
  async raw(path: string, o?: RequestOptions): Promise<Response> {
    return send('GET', path, o);
  },
};

const MESSAGES: Record<string, string> = {
  forbidden_area: "You don't have access to this.",
  stale_record: 'This was changed by someone else. Reload to see the latest version.',
  busy: 'We are busy right now. Please try again in a moment.',
};

/** Plain-language message for an error, with the reference for server-side errors. */
export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    const base = MESSAGES[e.code] ?? e.message;
    const issues = e.fieldIssues;
    const detail = issues.length && !issues[0]!.path ? ` ${issues[0]!.message}` : issues.length ? ` (${issues.map((i) => i.path).join(', ')})` : '';
    return e.status >= 500 && e.requestId ? `${base} Reference: ${e.requestId}` : `${base}${detail}`;
  }
  return 'Something went wrong. Please try again.';
}
