import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { actorFrom, logActivity } from '../lib/audit.ts';
import { parse, unprocessable } from '../lib/errors.ts';
import { checkUnsubscribeToken, emailMode, encryptSecret, getEmailSettings, mailErrorText, saveEmailSettings, sendMailOrThrow } from '../lib/mailer.ts';
import { getSettings } from '../lib/settings.ts';
import { requirePermission } from '../middleware/core.ts';

/** Settings → Email: the Gmail account the store sends from. Owners only; the password never comes back. */
export const emailSettingsRouter = Router();
emailSettingsRouter.use(requirePermission('owner'));

async function view() {
  const s = await getEmailSettings();
  return { gmailAddress: s?.gmailAddress ?? '', fromName: s?.fromName ?? '', senderAddress: s?.senderAddress ?? '', hasPassword: !!s?.appPasswordEnc, mode: await emailMode() };
}

emailSettingsRouter.get('/', async (_req, res) => {
  res.json(await view());
});

const Body = z.object({
  gmailAddress: z.string().trim().toLowerCase().email('Enter the Gmail address.').max(190),
  fromName: z.string().trim().max(80).default(''),
  /** shown as the From address; must be a confirmed "Send mail as" alias in the Gmail account. Empty = the Gmail address. */
  senderAddress: z.string().trim().toLowerCase().max(190).refine((v) => v === '' || z.string().email().safeParse(v).success, 'Enter a valid sender email address.').default(''),
  /** Google shows it as 4 groups of 4 letters; spaces are dropped. Leave out to keep the saved one. */
  appPassword: z
    .string()
    .transform((v) => v.replace(/\s+/g, ''))
    .pipe(z.string().regex(/^[a-zA-Z]{16}$/, 'An app password is 16 letters (Google shows it in 4 groups of 4).'))
    .optional(),
});

emailSettingsRouter.put('/', async (req, res) => {
  const b = parse(Body, req.body);
  const before = await getEmailSettings();
  const enc = b.appPassword ? encryptSecret(b.appPassword) : before?.gmailAddress === b.gmailAddress ? (before?.appPasswordEnc ?? '') : '';
  if (!enc) throw unprocessable('app_password_required', 'Enter the app password for this Gmail address.');
  await saveEmailSettings({ gmailAddress: b.gmailAddress, fromName: b.fromName || (await getSettings()).store.name, senderAddress: b.senderAddress === b.gmailAddress ? '' : b.senderAddress, appPasswordEnc: enc, updatedAt: new Date().toISOString() }, req.staff!.id);
  await logActivity(db, actorFrom(req), 'settings', null, 'email_connect', undefined, { gmailAddress: b.gmailAddress, fromName: b.fromName, senderAddress: b.senderAddress, passwordChanged: !!b.appPassword });
  res.json(await view());
});

emailSettingsRouter.delete('/', async (req, res) => {
  await saveEmailSettings(null, req.staff!.id);
  await logActivity(db, actorFrom(req), 'settings', null, 'email_disconnect', undefined, undefined);
  res.json(await view());
});

/** Sends a test email so the owner sees right away whether Gmail accepts the password. */
emailSettingsRouter.post('/test', async (req, res) => {
  const { to } = parse(z.object({ to: z.string().trim().email('Enter an email address.').max(190) }), req.body);
  const s = await getSettings();
  try {
    await sendMailOrThrow(to, `${s.store.name}: test email`, `This is a test from your store dashboard. Email is working.\n\n${s.store.name}`);
  } catch (e) {
    throw unprocessable('email_failed', mailErrorText(e));
  }
  res.json({ ok: true, mode: await emailMode() });
});

/* ------------------------------ unsubscribe ------------------------------ */

/** Public: the link at the bottom of offer emails. GET shows a page; POST is one-click (RFC 8058). */
export const unsubscribeRouter = Router();

async function optOut(c: unknown, t: unknown): Promise<boolean> {
  const id = Number(c);
  if (!Number.isInteger(id) || id <= 0 || typeof t !== 'string' || !checkUnsubscribeToken(id, t)) return false;
  await db.updateTable('customers').set({ email_opt_out_at: new Date() }).where('id', '=', id).where('email_opt_out_at', 'is', null).execute();
  return true;
}

unsubscribeRouter.get('/unsubscribe', async (req, res) => {
  const ok = await optOut(req.query.c, req.query.t);
  const store = (await getSettings()).store.name.replace(/[<>&"]/g, '');
  res
    .status(ok ? 200 : 400)
    .type('html')
    .send(
      `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${store}</title>` +
        `<body style="font-family:Arial,sans-serif;max-width:420px;margin:80px auto;padding:0 20px;text-align:center;color:#111">` +
        `<h1 style="font-family:Georgia,serif">${store}</h1><p>${ok ? 'You will not get offers by email any more.' : 'This link is not valid.'}</p></body>`,
    );
});

unsubscribeRouter.post('/unsubscribe', async (req, res) => {
  res.status((await optOut(req.query.c, req.query.t)) ? 204 : 400).end();
});
