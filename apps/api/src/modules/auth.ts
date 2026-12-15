import { hash, verify } from '@node-rs/argon2';
import { Router, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.ts';
import { db, withTx, type Db, type Tx } from '../db/index.ts';
import { logActivity } from '../lib/audit.ts';
import { AppError, parse, unauthorized } from '../lib/errors.ts';
import { canEmailCustomers } from '../lib/mailer.ts';
import { sendMail } from '../lib/notify.ts';
import { perfStep } from '../lib/perf.ts';
import { getSettings } from '../lib/settings.ts';
import { randomToken, sha256 } from '../lib/util.ts';
import { requireStaff, SESSION_COOKIE } from '../middleware/core.ts';
import type { StaffContext } from '../types.ts';

export const hashPassword = (pw: string) => perfStep('password hash', () => hash(pw, { memoryCost: 19456, timeCost: 2, parallelism: 1 }));
// verifying against a dummy hash keeps the response time the same whether or not the email exists
const DUMMY_HASH = await hashPassword('dummy-password-for-timing');
/**
 * Stored for an invited staff member until they set a password: not an argon2 hash, so no
 * password can match it. (Hashing a random password instead cost a full argon2 run per invite.)
 */
export const NO_PASSWORD_YET = '!invited';

export const PasswordSchema = z.string().min(10, 'Use at least 10 characters.').max(200);

/**
 * The id of the active staff member with this email and password, or null. Takes the same time
 * whether or not the email exists. Used by the assistant's OAuth sign-in page.
 */
export async function checkStaffPassword(email: string, password: string): Promise<number | null> {
  const staff = await db.selectFrom('staff').select(['id', 'password_hash', 'is_active']).where('email', '=', email.trim().toLowerCase()).executeTakeFirst();
  const usable = staff?.password_hash.startsWith('$argon2') ? staff.password_hash : undefined;
  const ok = (await verify(usable ?? DUMMY_HASH, password).catch(() => false)) && usable !== undefined;
  return staff && ok && staff.is_active ? staff.id : null;
}

function setSessionCookie(res: Response, token: string) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: config.COOKIE_SECURE,
    sameSite: 'lax',
    path: '/',
    maxAge: config.SESSION_IDLE_HOURS * 3600_000,
  });
}

export async function createSession(staffId: number, ip: string | undefined, userAgent: string | undefined, q: Db | Tx = db): Promise<string> {
  const token = randomToken(32);
  await q
    .insertInto('sessions')
    .values({
      staff_id: staffId,
      token_hash: sha256(token),
      expires_at: new Date(Date.now() + config.SESSION_IDLE_HOURS * 3600_000),
      ip: null,
      user_agent: userAgent?.slice(0, 255) ?? null,
    })
    .execute();
  void ip;
  return token;
}

/** Who is signed in, what they may do, and the store facts every screen needs (time zone, low-stock level). */
export async function meResponse(s: StaffContext) {
  const settings = await getSettings();
  return {
    id: s.id,
    name: s.name,
    email: s.email,
    role: s.role,
    permissions: s.permissions,
    // Assistant access is owner-only for now (decision D7), so the dashboard never offers it to
    // other staff. Keep this false until the assistant is opened to staff (audit plan P9.3).
    // email: whether the store can email customers now (Gmail connected, or a server mail setup)
    flags: { assistant: false, email: await canEmailCustomers() },
    store: { name: settings.store.name, timeZone: settings.store.timeZone, lowStockThreshold: settings.lowStockThreshold, defaultCountryCode: settings.store.defaultCountryCode },
  };
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 5,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => `${String(req.body?.email ?? '').toLowerCase()}|${req.ip}`,
  handler: (_req, res) => {
    res.status(429).json({ error: { code: 'too_many_attempts', message: 'Too many attempts. Try again in 15 minutes.' } });
  },
  validate: { keyGeneratorIpFallback: false },
});

export const authRouter = Router();

authRouter.post('/login', loginLimiter, async (req, res) => {
  const body = parse(z.object({ email: z.string().trim().toLowerCase().max(190), password: z.string().max(200) }), req.body);
  const staff = await db
    .selectFrom('staff')
    .select(['id', 'name', 'email', 'role', 'password_hash', 'is_active'])
    .where('email', '=', body.email)
    .executeTakeFirst();
  // an account without a usable password is checked against the dummy hash, so it answers in the same time
  const usable = staff?.password_hash.startsWith('$argon2') ? staff.password_hash : undefined;
  const ok = (await perfStep('password hash', () => verify(usable ?? DUMMY_HASH, body.password)).catch(() => false)) && usable !== undefined;
  if (!staff || !ok || !staff.is_active) throw new AppError(401, 'bad_credentials', 'Email or password is not correct.');
  // one transaction, so a deadlock with another sign-in of the same account is retried, not a 500
  const token = await withTx(async (trx) => {
    const t = await createSession(staff.id, req.ip, req.get('user-agent'), trx);
    await trx.updateTable('staff').set({ last_login_at: new Date() }).where('id', '=', staff.id).execute();
    await logActivity(trx, { type: 'staff', staffId: staff.id, requestId: req.id ? String(req.id) : null }, 'staff', staff.id, 'login');
    return t;
  });
  setSessionCookie(res, token);
  const perms = await db.selectFrom('staff_permissions').select(['area', 'level']).where('staff_id', '=', staff.id).execute();
  res.json(await meResponse({ id: staff.id, name: staff.name, email: staff.email, role: staff.role, permissions: Object.fromEntries(perms.map((p) => [p.area, p.level])), sessionId: 0 }));
});

authRouter.post('/logout', async (req, res) => {
  const token = req.cookies?.[SESSION_COOKIE] as string | undefined;
  if (token) await db.deleteFrom('sessions').where('token_hash', '=', sha256(token)).execute();
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  res.status(204).end();
});

authRouter.get('/me', requireStaff, async (req, res) => {
  res.json(await meResponse(req.staff!));
});

// a signed-in person guessing their own current password: 5 wrong tries per 15 minutes
const passwordLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 5,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => `staff:${req.staff?.id ?? 0}`,
  handler: (_req, res) => {
    res.status(429).json({ error: { code: 'too_many_attempts', message: 'Too many attempts. Try again in 15 minutes.' } });
  },
  validate: { keyGeneratorIpFallback: false },
});

/**
 * Change your own password (account menu). Needs the current one. Afterwards every other
 * dashboard session of this person is signed out (this one stays), and every assistant
 * connection they approved (claude.ai and other apps) ends, so those apps must sign in again.
 */
authRouter.post('/password', requireStaff, passwordLimiter, async (req, res) => {
  const body = parse(z.object({ currentPassword: z.string().max(200), newPassword: PasswordSchema }), req.body);
  const me = req.staff!;
  const row = await db.selectFrom('staff').select('password_hash').where('id', '=', me.id).executeTakeFirstOrThrow();
  const usable = row.password_hash.startsWith('$argon2') ? row.password_hash : undefined;
  const ok = (await verify(usable ?? DUMMY_HASH, body.currentPassword).catch(() => false)) && usable !== undefined;
  if (!ok) throw new AppError(400, 'wrong_password', 'Your current password is not correct.');
  if (body.newPassword === body.currentPassword) throw new AppError(400, 'same_password', 'Choose a password different from the current one.');
  const passwordHash = await hashPassword(body.newPassword);
  const actor = { type: 'staff' as const, staffId: me.id, requestId: req.id ? String(req.id) : null };
  const ended = await withTx(async (trx) => {
    await trx.updateTable('staff').set({ password_hash: passwordHash }).where('id', '=', me.id).execute();
    await trx.deleteFrom('sessions').where('staff_id', '=', me.id).where('id', '!=', me.sessionId).execute();
    const conns = await trx.selectFrom('oauth_connections').select('id').where('staff_id', '=', me.id).where('revoked_at', 'is', null).execute();
    const ids = conns.map((c) => c.id);
    if (ids.length) {
      await trx.updateTable('oauth_connections').set({ revoked_at: new Date() }).where('id', 'in', ids).execute();
      await trx.deleteFrom('oauth_tokens').where('connection_id', 'in', ids).execute();
      for (const id of ids) await logActivity(trx, actor, 'assistant_connection', id, 'revoke', undefined, { why: 'password changed' });
    }
    await logActivity(trx, actor, 'staff', me.id, 'password_change', undefined, { assistantConnectionsEnded: ids.length });
    return ids.length;
  });
  res.json({ ok: true, assistantConnectionsEnded: ended });
});

const forgotLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: config.FORGOT_RATE_PER_15MIN,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  // JSON like the sign-in limiter, so the page can show a sentence instead of "Request failed (429)"
  handler: (_req, res) => {
    res.status(429).json({ error: { code: 'too_many_attempts', message: 'Too many tries. Wait a few minutes and try again.' } });
  },
});

authRouter.post('/forgot', forgotLimiter, async (req, res) => {
  const { email } = parse(z.object({ email: z.string().trim().toLowerCase().max(190) }), req.body);
  const staff = await db.selectFrom('staff').select(['id', 'name', 'is_active']).where('email', '=', email).executeTakeFirst();
  if (staff?.is_active) {
    const link = await createResetLink(staff.id, 30);
    await sendMail(email, 'Reset your Adlouni password', `Hello ${staff.name},\n\nSet a new password here (valid 30 minutes):\n${link}\n`);
  }
  // Same answer either way, so the endpoint cannot be used to find staff emails
  res.json({ ok: true });
});

export async function createResetLink(staffId: number, validMinutes: number): Promise<string> {
  const token = randomToken(32);
  await db
    .insertInto('password_resets')
    .values({ staff_id: staffId, token_hash: sha256(token), expires_at: new Date(Date.now() + validMinutes * 60_000) })
    .execute();
  return `${config.ADMIN_ORIGIN}/reset/${token}`;
}

authRouter.post('/reset', async (req, res) => {
  const body = parse(z.object({ token: z.string().min(10).max(200), password: PasswordSchema }), req.body);
  const staffId = await withTx(async (trx) => {
    const r = await trx
      .selectFrom('password_resets')
      .select(['id', 'staff_id', 'expires_at', 'used_at'])
      .where('token_hash', '=', sha256(body.token))
      .forUpdate()
      .executeTakeFirst();
    if (!r || r.used_at || r.expires_at.getTime() <= Date.now()) throw new AppError(400, 'bad_token', 'This link has expired. Ask for a new one.');
    await trx.updateTable('password_resets').set({ used_at: new Date() }).where('id', '=', r.id).execute();
    await trx.updateTable('staff').set({ password_hash: await hashPassword(body.password) }).where('id', '=', r.staff_id).execute();
    // signing out everywhere after a password change
    await trx.deleteFrom('sessions').where('staff_id', '=', r.staff_id).execute();
    await logActivity(trx, { type: 'staff', staffId: r.staff_id, requestId: req.id ? String(req.id) : null }, 'staff', r.staff_id, 'password_reset');
    return r.staff_id;
  });
  if (!staffId) throw unauthorized();
  res.json({ ok: true });
});
