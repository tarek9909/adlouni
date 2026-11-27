import type { NextFunction, Request, Response } from 'express';
import { sql } from 'kysely';
import { config } from '../config.ts';
import { db, mysqlErrno } from '../db/index.ts';
import { AppError, forbidden, unauthorized } from '../lib/errors.ts';
import { logger } from '../lib/logger.ts';
import { requestId, sha256 } from '../lib/util.ts';
import { bridgeStaff } from '../mcp/bridge.ts';
import { AREAS, can, type Area, type Level, type StaffContext } from '../types.ts';

export const SESSION_COOKIE = 'adl_sid';

export function attachRequestId(req: Request, res: Response, next: NextFunction): void {
  const id = requestId();
  req.id = id;
  res.setHeader('X-Request-Id', id);
  next();
}

/** An active staff member with their permissions, or null. Used where there is no session cookie (the MCP endpoint). */
export async function loadStaff(by: { id: number } | { email: string }): Promise<StaffContext | null> {
  const q = db.selectFrom('staff').select(['id', 'name', 'email', 'role', 'is_active']);
  const row = await ('id' in by ? q.where('id', '=', by.id) : q.where('email', '=', by.email)).executeTakeFirst();
  if (!row || !row.is_active) return null;
  const perms = await db.selectFrom('staff_permissions').select(['area', 'level']).where('staff_id', '=', row.id).execute();
  return { id: row.id, name: row.name, email: row.email, role: row.role, permissions: Object.fromEntries(perms.map((p) => [p.area, p.level])), sessionId: 0 };
}

/** Loads the signed-in staff member from the session cookie, if any. */
export async function loadSession(req: Request, _res: Response, next: NextFunction): Promise<void> {
  // A call from the MCP bridge in this process, for a staff member it has already checked (see mcp/bridge.ts)
  const bridged = bridgeStaff(req);
  if (bridged) {
    req.staff = bridged;
    req.viaAssistant = true;
    return next();
  }
  const token = req.cookies?.[SESSION_COOKIE] as string | undefined;
  if (!token) return next();
  const row = await db
    .selectFrom('sessions as s')
    .innerJoin('staff as st', 'st.id', 's.staff_id')
    .select(['s.id as session_id', 's.last_seen_at', 'st.id', 'st.name', 'st.email', 'st.role', 'st.is_active'])
    // the permissions in the same round trip (this runs on every dashboard request)
    .select(sql<Record<string, Level> | null>`(SELECT JSON_OBJECTAGG(p.area, p.level) FROM staff_permissions p WHERE p.staff_id = st.id)`.as('perms'))
    .where('s.token_hash', '=', sha256(token))
    .where('s.expires_at', '>', new Date())
    .executeTakeFirst();
  if (!row || !row.is_active) return next();
  const perms = typeof row.perms === 'string' ? (JSON.parse(row.perms) as Record<string, Level>) : row.perms;
  req.staff = {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    permissions: perms ?? {},
    sessionId: row.session_id,
  };
  // Sliding expiry, written at most every 5 minutes to keep requests cheap
  if (Date.now() - row.last_seen_at.getTime() > 5 * 60_000) {
    const expires = new Date(Date.now() + config.SESSION_IDLE_HOURS * 3600_000);
    await db.updateTable('sessions').set({ last_seen_at: new Date(), expires_at: expires }).where('id', '=', row.session_id).execute();
  }
  next();
}

export function requireStaff(req: Request, _res: Response, next: NextFunction): void {
  if (!req.staff) throw unauthorized();
  next();
}

/** requirePermission('orders', 'edit'); 'owner' means owner only. */
export function requirePermission(area: Area | 'owner', level: Level = 'view') {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.staff) throw unauthorized();
    if (!can(req.staff, area, level)) throw forbidden();
    next();
  };
}

/** View for GET, edit for everything else */
export function requireArea(area: Area | 'owner') {
  return (req: Request, res: Response, next: NextFunction): void =>
    requirePermission(area, req.method === 'GET' || req.method === 'HEAD' ? 'view' : 'edit')(req, res, next);
}

/**
 * CSRF defence for cookie-authenticated writes: a custom header that a cross-site
 * form cannot send, plus SameSite=Lax cookies and a CORS allow-list (TRD section 10).
 */
export function requireCsrfHeader(req: Request, _res: Response, next: NextFunction): void {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('X-Requested-With') !== 'adlouni-admin') throw forbidden('Missing request header.', 'csrf');
  next();
}

export function notFoundHandler(_req: Request, _res: Response, next: NextFunction): void {
  next(new AppError(404, 'not_found', 'Not found.'));
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof AppError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message, ...(err.details !== undefined ? { details: err.details } : {}) } });
    return;
  }
  const e = err as { type?: string; status?: number; code?: string };
  if (e?.type === 'entity.parse.failed') {
    res.status(400).json({ error: { code: 'bad_json', message: 'The request body is not valid JSON.' } });
    return;
  }
  if (e?.type === 'entity.too.large' || e?.code === 'LIMIT_FILE_SIZE') {
    res.status(413).json({ error: { code: 'too_large', message: 'The upload is too large.' } });
    return;
  }
  const errno = mysqlErrno(err);
  if (errno === 1226 || errno === 1040 || (err as { code?: string })?.code === 'ECONNREFUSED' || (err as { code?: string })?.code === 'PROTOCOL_CONNECTION_LOST') {
    // database busy or restarting: tell clients to retry rather than report a crash
    res.status(503).set('Retry-After', '2').json({ error: { code: 'busy', message: 'We are busy right now. Please try again in a moment.' } });
    return;
  }
  if (errno === 3819) {
    // a CHECK constraint refused the data: a validation gap, not a crash
    res.status(422).json({ error: { code: 'invalid_data', message: 'The data breaks a store rule.' } });
    return;
  }
  if (errno === 1062) {
    // a unique key the route did not check first (for example renaming to a name already used)
    res.status(409).json({ error: { code: 'duplicate', message: 'That name is already used. Choose another.' } });
    return;
  }
  if (errno === 1452) {
    // name the field: "FOREIGN KEY (`category_id`) REFERENCES `categories`" becomes "The category ..."
    const m = /FOREIGN KEY \(`(\w+)`\) REFERENCES `(\w+)`/.exec(String((err as { message?: string })?.message ?? ''));
    const what = m ? m[2]!.replace(/_/g, ' ').replace(/ies$/, 'y').replace(/s$/, '') : null;
    const field = m ? m[1]!.replace(/_(\w)/g, (_s, c: string) => c.toUpperCase()) : undefined;
    const message = what ? `The ${what} you chose does not exist (${field}). Reload and choose another.` : 'Something this refers to no longer exists. Reload and try again.';
    res.status(422).json({ error: { code: 'bad_reference', message, ...(field ? { details: [{ path: field, message: `No such ${what}.` }] } : {}) } });
    return;
  }
  if ((err as { name?: string })?.name === 'MulterError') {
    const c = (err as { code?: string }).code;
    res.status(400).json({ error: { code: 'bad_upload', message: c === 'LIMIT_FILE_COUNT' || c === 'LIMIT_UNEXPECTED_FILE' ? 'Upload up to 10 photos at a time.' : 'The upload could not be read.' } });
    return;
  }
  if (errno === 1451) {
    res.status(409).json({ error: { code: 'in_use', message: 'This is in use and cannot be deleted. Hide it instead.' } });
    return;
  }
  logger.error({ err, requestId: req.id, path: req.path }, 'unhandled error');
  res.status(500).json({ error: { code: 'server_error', message: `Something went wrong. Reference: ${req.id ?? '-'}` } });
}

export { AREAS };
