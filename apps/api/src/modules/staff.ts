import { Router } from 'express';
import { z } from 'zod';
import { db, isDuplicateKey, withTx } from '../db/index.ts';
import { actorFrom, logActivity } from '../lib/audit.ts';
import { checkIfMatch, setEtag } from '../lib/etag.ts';
import { conflict, notFound, parse, unprocessable } from '../lib/errors.ts';
import { sendMail } from '../lib/notify.ts';
import { requirePermission } from '../middleware/core.ts';
import { AREAS } from '../types.ts';
import { createResetLink, NO_PASSWORD_YET } from './auth.ts';

const PermissionsSchema = z.partialRecord(z.enum(AREAS), z.enum(['view', 'edit']).nullable());

const CreateStaff = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().email().max(190),
  role: z.enum(['owner', 'staff']).default('staff'),
  permissions: PermissionsSchema.default({}),
});
const UpdateStaff = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  role: z.enum(['owner', 'staff']).optional(),
  isActive: z.boolean().optional(),
  permissions: PermissionsSchema.optional(),
});

async function loadStaff(id: number) {
  const row = await db
    .selectFrom('staff')
    .select(['id', 'name', 'email', 'role', 'is_active', 'last_login_at', 'created_at', 'updated_at', 'password_hash'])
    .where('id', '=', id)
    .executeTakeFirst();
  if (!row) throw notFound('Staff member');
  const { password_hash, ...s } = row;
  const perms = await db.selectFrom('staff_permissions').select(['area', 'level']).where('staff_id', '=', id).execute();
  // pending: invited, and has not chosen a password yet
  return { ...s, is_active: Boolean(s.is_active), pending: password_hash === NO_PASSWORD_YET, permissions: Object.fromEntries(perms.map((p) => [p.area, p.level])) };
}

const INVITE_MINUTES = 7 * 24 * 60;

/** Creates a fresh invite link and emails it. emailSent says whether mail really went out. */
async function sendInvite(id: number, name: string, email: string): Promise<{ emailSent: boolean; link: string }> {
  const link = await createResetLink(id, INVITE_MINUTES);
  const { sent } = await sendMail(email, 'You are invited to the Adlouni dashboard', `Hello ${name},

Set your password to start (link valid 7 days):
${link}
`);
  return { emailSent: sent, link };
}

export const staffRouter = Router();
staffRouter.use(requirePermission('owner'));

staffRouter.get('/', async (_req, res) => {
  const rows = await db.selectFrom('staff').select(['id', 'name', 'email', 'role', 'is_active', 'last_login_at', 'password_hash']).orderBy('name').execute();
  res.json({ items: rows.map(({ password_hash, ...r }) => ({ ...r, is_active: Boolean(r.is_active), pending: password_hash === NO_PASSWORD_YET })) });
});

staffRouter.get('/:id', async (req, res) => {
  const s = await loadStaff(Number(req.params.id));
  setEtag(res, s.updated_at);
  res.json(s);
});

staffRouter.post('/', async (req, res) => {
  const body = parse(CreateStaff, req.body);
  const actor = actorFrom(req);
  let id: number;
  try {
    id = await withTx(async (trx) => {
      const r = await trx
        .insertInto('staff')
        // no usable password until the invite link is used
        .values({ name: body.name, email: body.email, role: body.role, password_hash: NO_PASSWORD_YET })
        .executeTakeFirstOrThrow();
      const newId = Number(r.insertId);
      for (const [area, level] of Object.entries(body.permissions)) {
        if (level) await trx.insertInto('staff_permissions').values({ staff_id: newId, area: area as (typeof AREAS)[number], level }).execute();
      }
      await logActivity(trx, actor, 'staff', newId, 'create', undefined, body);
      return newId;
    });
  } catch (e) {
    if (isDuplicateKey(e, 'uq_staff_email')) throw conflict('A staff member with this email already exists.', 'email_taken');
    throw e;
  }
  const invite = await sendInvite(id, body.name, body.email);
  // Only owners reach this route. With email off the owner needs the link to pass on by hand.
  res.status(201).json({ ...(await loadStaff(id)), emailSent: invite.emailSent, ...(invite.emailSent ? {} : { inviteLink: invite.link }) });
});

/** Sends the invite again (a new link; older ones keep working until they expire) to someone who has not set a password yet. */
staffRouter.post('/:id/invite', async (req, res) => {
  const id = Number(req.params.id);
  const s = await loadStaff(id);
  if (!s.pending) throw unprocessable('not_pending', 'This person has already set a password. They can use "Forgot your password?" on the sign-in page.');
  if (!s.is_active) throw unprocessable('inactive', 'Reactivate this person before sending an invite.');
  const invite = await sendInvite(id, s.name, s.email);
  await logActivity(db, actorFrom(req), 'staff', id, 'invite_resent', undefined, { emailSent: invite.emailSent });
  res.json({ emailSent: invite.emailSent, ...(invite.emailSent ? {} : { inviteLink: invite.link }) });
});

staffRouter.patch('/:id', async (req, res) => {
  const id = Number(req.params.id);
  const body = parse(UpdateStaff, req.body);
  const actor = actorFrom(req);
  await withTx(async (trx) => {
    // Lock every active owner row so two owners demoting each other at the same time
    // cannot leave the store with no owner (the second one waits, then sees one owner left).
    const owners = await trx.selectFrom('staff').select(['id']).where('role', '=', 'owner').where('is_active', '=', 1).orderBy('id').forUpdate().execute();
    const before = await trx.selectFrom('staff').selectAll().where('id', '=', id).forUpdate().executeTakeFirst();
    if (!before) throw notFound('Staff member');
    checkIfMatch(req, before.updated_at);
    const losesOwner = before.role === 'owner' && before.is_active === 1 && (body.role === 'staff' || body.isActive === false);
    if (losesOwner && owners.length <= 1) throw conflict('The store needs at least one active owner.', 'last_owner');
    const set: Record<string, unknown> = {};
    if (body.name !== undefined) set.name = body.name;
    if (body.role !== undefined) set.role = body.role;
    if (body.isActive !== undefined) set.is_active = body.isActive ? 1 : 0;
    // always move updated_at so permission-only changes also change the ETag
    set.updated_at = new Date();
    await trx.updateTable('staff').set(set).where('id', '=', id).execute();
    if (body.permissions) {
      for (const [area, level] of Object.entries(body.permissions)) {
        if (level) {
          await trx.insertInto('staff_permissions').values({ staff_id: id, area: area as (typeof AREAS)[number], level }).onDuplicateKeyUpdate({ level }).execute();
        } else {
          await trx.deleteFrom('staff_permissions').where('staff_id', '=', id).where('area', '=', area as (typeof AREAS)[number]).execute();
        }
      }
    }
    if (body.isActive === false) await trx.deleteFrom('sessions').where('staff_id', '=', id).execute();
    await logActivity(trx, actor, 'staff', id, 'update', { role: before.role, is_active: before.is_active, name: before.name }, body);
  });
  const s = await loadStaff(id);
  setEtag(res, s.updated_at);
  res.json(s);
});
