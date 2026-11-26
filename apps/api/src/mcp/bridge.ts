/**
 * The MCP bridge does not re-implement any store logic. Each tool calls the same admin
 * routes the dashboard calls, over the loopback interface, so validation, permissions,
 * stock rules and the activity log all apply unchanged.
 *
 * A request from the bridge proves itself with a ticket: a random value that exists only
 * in this process's memory for as long as one tool call (or one upload) runs, and that
 * stands for the staff member already checked at the door. The admin routes therefore
 * need no second trip to the database to know who is asking.
 */
import { randomBytes } from 'node:crypto';
import type { Request } from 'express';
import type { StaffContext } from '../types.ts';

const TICKET_HEADER = 'x-adlouni-bridge';
/** Safety net for a ticket that was never closed; real calls close theirs when they finish. */
const TICKET_TTL_MS = 10 * 60_000;
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const tickets = new Map<string, { staff: StaffContext; expires: number }>();

/** The staff member a bridge request acts for, or null when the request is not from the bridge. */
export function bridgeStaff(req: Request): StaffContext | null {
  const ticket = req.get(TICKET_HEADER);
  if (!ticket) return null;
  const entry = tickets.get(ticket);
  if (!entry || entry.expires < Date.now()) return null;
  if (!LOOPBACK.has(req.socket.remoteAddress ?? '')) return null;
  return entry.staff;
}

/** An admin route answered with an error: same code, message and details the dashboard would get. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

type Query = Record<string, string | number | boolean | null | undefined>;

export interface AdminApi {
  get<T = any>(path: string, query?: Query): Promise<T>;
  post<T = any>(path: string, body?: unknown): Promise<T>;
  patch<T = any>(path: string, body: unknown): Promise<T>;
  put<T = any>(path: string, body: unknown): Promise<T>;
  del<T = any>(path: string): Promise<T>;
  /** multipart/form-data, for the photo and slide routes */
  upload<T = any>(method: 'POST' | 'PATCH', path: string, form: FormData): Promise<T>;
  /** Raw bytes of a media URL (relative URLs are served by this API in local mode) */
  media(url: string): Promise<{ data: Buffer; mimeType: string }>;
  /** Ends the ticket. Call when the tool call or upload is over. */
  close(): void;
}

export function adminApi(port: number, staff: StaffContext): AdminApi {
  const now = Date.now();
  for (const [key, entry] of tickets) if (entry.expires < now) tickets.delete(key);
  const ticket = randomBytes(32).toString('base64url');
  tickets.set(ticket, { staff, expires: now + TICKET_TTL_MS });

  const origin = `http://127.0.0.1:${port}`;
  const base = `${origin}/api/v1/admin`;
  const auth = { [TICKET_HEADER]: ticket, 'X-Requested-With': 'adlouni-admin' };

  async function send<T>(method: string, path: string, init: { query?: Query; json?: unknown; form?: FormData } = {}): Promise<T> {
    const url = new URL(base + path);
    for (const [k, v] of Object.entries(init.query ?? {})) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    }
    const headers: Record<string, string> = { ...auth };
    let body: FormData | string | undefined;
    if (init.form) body = init.form;
    else if (init.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(init.json);
    }
    const res = await fetch(url, { method, headers, body });
    const text = await res.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    if (!res.ok) {
      const err = (data as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error;
      throw new ApiError(res.status, err?.code ?? 'http_error', err?.message ?? (typeof data === 'string' && data ? data : `The store answered with status ${res.status}.`), err?.details);
    }
    return data as T;
  }

  return {
    get: (path, query) => send('GET', path, { query }),
    post: (path, body) => send('POST', path, { json: body ?? {} }),
    patch: (path, body) => send('PATCH', path, { json: body }),
    put: (path, body) => send('PUT', path, { json: body }),
    del: (path) => send('DELETE', path),
    upload: (method, path, form) => send(method, path, { form }),
    async media(url) {
      const res = await fetch(/^https?:/.test(url) ? url : origin + url);
      if (!res.ok) throw new ApiError(res.status, 'media_unavailable', 'The photo file could not be read.');
      return { data: Buffer.from(await res.arrayBuffer()), mimeType: res.headers.get('content-type')?.split(';')[0] ?? 'image/webp' };
    },
    close: () => void tickets.delete(ticket),
  };
}
