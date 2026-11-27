import { Router } from 'express';
import { sql } from 'kysely';
import { z } from 'zod';
import { db, isDuplicateKey } from '../db/index.ts';
import { actorFrom, logActivity } from '../lib/audit.ts';
import { conflict, notFound, parse, unprocessable } from '../lib/errors.ts';
import { canEmailCustomers, emailMode } from '../lib/mailer.ts';
import { emailTarget, requireEmail, sendCustomerEmail } from '../lib/customer-email.ts';
import { whatsappLink } from '../lib/notify.ts';
import { fillTemplate, getSettings } from '../lib/settings.ts';
import { formatMoney, promoCodeSuffix } from '../lib/util.ts';
import { requireArea } from '../middleware/core.ts';
import { startCampaign } from '../jobs/campaigns.ts';
import { campaignEmail, CampaignFilter, refreshCounts, resumeCampaign, segment } from '../services/campaigns.ts';

const Id = z.coerce.number().int().positive();

/** Campaigns: choose customers, give each a code (or one shared code), send by email in the background. */
export const campaignsRouter = Router();
campaignsRouter.use(requireArea('codes_loyalty'));

const PreviewBody = z.object({ filter: CampaignFilter, limit: z.number().int().min(1).max(200).default(100) });

/** How many customers the filter picks, how many can get an email, and the first of them by name. */
campaignsRouter.post('/preview', async (req, res) => {
  // older callers sent the filter on its own
  const raw = req.body?.filter ? req.body : { filter: req.body ?? {} };
  const { filter, limit } = parse(PreviewBody, raw);
  const emailOn = await canEmailCustomers();
  const [counts, people] = await Promise.all([
    db
      .selectFrom('customers')
      .select((eb) => [
        eb.fn.countAll<number>().as('n'),
        eb.fn.sum<number>(eb.case().when(eb.and([eb('customers.email', 'is not', null), eb('customers.email_opt_out_at', 'is', null)])).then(1).else(0).end()).as('with_email'),
      ])
      .where((eb) => segment(eb, filter))
      .executeTakeFirstOrThrow(),
    db
      .selectFrom('customers')
      .select(['customers.id', 'customers.name', 'customers.phone', 'customers.email', 'customers.email_opt_out_at', 'customers.delivered_count', 'customers.total_spent_cents', 'customers.last_order_at'])
      .where((eb) => segment(eb, filter))
      .orderBy('customers.total_spent_cents', 'desc')
      .orderBy('customers.id')
      .limit(limit)
      .execute(),
  ]);
  const withEmail = emailOn ? Number(counts.with_email ?? 0) : 0;
  res.json({
    customers: Number(counts.n),
    byEmail: withEmail,
    byWhatsapp: Number(counts.n) - withEmail,
    emailMode: await emailMode(),
    people: people.map((p) => ({ ...p, channel: emailOn && p.email && !p.email_opt_out_at ? 'email' : 'whatsapp' })),
  });
});

campaignsRouter.get('/', async (_req, res) => {
  res.json({ items: await db.selectFrom('campaigns as c').leftJoin('promo_codes as pc', 'pc.id', 'c.shared_code_id').selectAll('c').select('pc.code as shared_code').orderBy('c.id', 'desc').limit(200).execute() });
});

const CreateBody = z.object({
  name: z.string().trim().min(1).max(120),
  filter: CampaignFilter,
  codeMode: z.enum(['personal', 'shared']).default('personal'),
  /** the shared code's text; generated when left out */
  sharedCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{4,40}$/, 'Use 4-40 letters, digits or dashes.').optional(),
  rewardKind: z.enum(['percent', 'fixed', 'free_delivery']),
  rewardValue: z.number().int().min(0).default(0),
  minOrderCents: z.number().int().positive().nullable().optional(),
  validDays: z.number().int().min(1).max(365).default(30),
  sendEmail: z.boolean().default(true),
});

/** Creates the campaign and starts it. Answers at once (202); progress is read with GET /:id. */
campaignsRouter.post('/', async (req, res) => {
  const b = parse(CreateBody, req.body);
  if (b.rewardKind === 'percent' && (b.rewardValue < 1 || b.rewardValue > 100)) throw unprocessable('bad_value', 'A percentage must be between 1 and 100.');
  if (b.rewardKind === 'fixed' && b.rewardValue < 1) throw unprocessable('bad_value', 'Enter the amount off.');
  const count = await db.selectFrom('customers').select((eb) => eb.fn.countAll<number>().as('n')).where((eb) => segment(eb, b.filter)).executeTakeFirstOrThrow();
  if (!Number(count.n)) throw unprocessable('no_customers', 'No customers match these choices.');
  const id = await db.transaction().execute(async (trx) => {
    const ins = await trx
      .insertInto('campaigns')
      .values({
        name: b.name,
        filter_json: JSON.stringify(b.filter),
        code_mode: b.codeMode,
        send_email: b.sendEmail ? 1 : 0,
        status: 'queued',
        reward_kind: b.rewardKind,
        reward_value: b.rewardKind === 'free_delivery' ? 0 : b.rewardValue,
        min_order_cents: b.minOrderCents ?? null,
        valid_days: b.validDays,
        recipient_count: Number(count.n),
        created_by_staff_id: req.staff!.id,
      })
      .executeTakeFirstOrThrow();
    const campaignId = Number(ins.insertId);
    if (b.codeMode === 'shared') {
      // one code for everyone in the campaign, usable once per phone number
      try {
        const code = await trx
          .insertInto('promo_codes')
          .values({
            code: b.sharedCode ?? `GIFT-${promoCodeSuffix(6)}`,
            kind: b.rewardKind,
            value: b.rewardKind === 'free_delivery' ? 0 : b.rewardValue,
            min_order_cents: b.minOrderCents ?? null,
            expires_at: new Date(Date.now() + b.validDays * 86400_000),
            max_uses: null,
            max_uses_per_phone: 1,
            source: 'campaign',
            campaign_id: campaignId,
            created_by_staff_id: req.staff!.id,
          })
          .executeTakeFirstOrThrow();
        await trx.updateTable('campaigns').set({ shared_code_id: Number(code.insertId) }).where('id', '=', campaignId).execute();
      } catch (e) {
        if (isDuplicateKey(e, 'uq_promo_codes_code')) throw conflict('That code already exists. Choose another one.', 'code_taken');
        throw e;
      }
    }
    await logActivity(trx, actorFrom(req), 'campaign', campaignId, 'create', undefined, b);
    return campaignId;
  });
  startCampaign(id);
  res.status(202).json(await db.selectFrom('campaigns').selectAll().where('id', '=', id).executeTakeFirstOrThrow());
});

const RecipientsQuery = z.object({
  channel: z.enum(['email', 'whatsapp']).optional(),
  status: z.enum(['pending', 'sent', 'failed']).optional(),
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

/** One campaign with its progress and a page of who it reached. */
campaignsRouter.get('/:id', async (req, res) => {
  const id = parse(Id, req.params.id);
  const q = parse(RecipientsQuery, req.query);
  const c = await db.selectFrom('campaigns as c').leftJoin('promo_codes as pc', 'pc.id', 'c.shared_code_id').selectAll('c').select('pc.code as shared_code').where('c.id', '=', id).executeTakeFirst();
  if (!c) throw notFound('Campaign');
  let r = db
    .selectFrom('campaign_recipients as r')
    .innerJoin('customers as cu', 'cu.id', 'r.customer_id')
    .leftJoin('promo_codes as pc', 'pc.id', 'r.code_id')
    .select(['r.id', 'r.customer_id', 'cu.name', 'cu.phone', 'r.email', 'r.channel', 'r.status', 'r.error', 'r.sent_at', 'pc.code', 'pc.used_count', 'cu.email as customer_email', 'cu.email_opt_out_at'])
    .where('r.campaign_id', '=', id);
  if (q.channel) r = r.where('r.channel', '=', q.channel);
  if (q.status) r = r.where('r.status', '=', q.status);
  const [rows, used, emailable] = await Promise.all([
    r.orderBy('r.channel').orderBy('r.id').offset(q.offset).limit(q.limit + 1).execute(),
    db.selectFrom('code_redemptions as cr').innerJoin('promo_codes as pc', 'pc.id', 'cr.code_id').select((eb) => eb.fn.countAll<number>().as('n')).where('pc.campaign_id', '=', id).where('cr.voided_at', 'is', null).executeTakeFirst(),
    // on the WhatsApp list, not sent yet, but with an email now: what "Email them" would reach
    db
      .selectFrom('campaign_recipients as r')
      .innerJoin('customers as cu', 'cu.id', 'r.customer_id')
      .select((eb) => eb.fn.countAll<number>().as('n'))
      .where('r.campaign_id', '=', id)
      .where('r.channel', '=', 'whatsapp')
      .where('r.status', '=', 'pending')
      .where('cu.email', 'is not', null)
      .where('cu.email', '<>', '')
      .where('cu.email_opt_out_at', 'is', null)
      .executeTakeFirst(),
  ]);
  res.json({ ...c, used_count: Number(used?.n ?? 0), whatsapp_emailable: Number(emailable?.n ?? 0), recipients: rows.slice(0, q.limit), hasMore: rows.length > q.limit });
});

/** Tries failed emails again and carries on a campaign that stopped. */
campaignsRouter.post('/:id/retry', async (req, res) => {
  const id = parse(Id, req.params.id);
  const c = await db.selectFrom('campaigns').select(['id', 'status']).where('id', '=', id).executeTakeFirst();
  if (!c) throw notFound('Campaign');
  if (c.status === 'queued' || c.status === 'issuing' || c.status === 'sending') throw conflict('This campaign is still running.', 'campaign_running');
  await resumeCampaign(id);
  await logActivity(db, actorFrom(req), 'campaign', id, 'retry', undefined, undefined);
  startCampaign(id);
  res.status(202).json(await db.selectFrom('campaigns').selectAll().where('id', '=', id).executeTakeFirstOrThrow());
});

/** WhatsApp link for one customer who has no email; opening it marks them as sent. */
campaignsRouter.post('/:id/recipients/:rid/whatsapp', async (req, res) => {
  const id = parse(Id, req.params.id);
  const rid = parse(Id, req.params.rid);
  const r = await db
    .selectFrom('campaign_recipients as r')
    .innerJoin('customers as cu', 'cu.id', 'r.customer_id')
    .leftJoin('promo_codes as pc', 'pc.id', 'r.code_id')
    .select(['r.id', 'r.code_id', 'cu.name', 'cu.phone', 'pc.code', 'pc.kind', 'pc.value', 'pc.expires_at'])
    .where('r.id', '=', rid)
    .where('r.campaign_id', '=', id)
    .executeTakeFirst();
  if (!r || !r.code) throw notFound('Recipient');
  const s = await getSettings();
  const discount = r.kind === 'percent' ? `${r.value}%` : r.kind === 'fixed' ? formatMoney(r.value!) : 'free delivery';
  const message = fillTemplate(s.templates.campaignCode, { name: r.name.split(' ')[0] ?? r.name, code: r.code, discount, expiry: r.expires_at ? r.expires_at.toISOString().slice(0, 10) : 'no expiry' });
  await db.updateTable('campaign_recipients').set({ status: 'sent', sent_at: new Date(), error: null }).where('id', '=', rid).execute();
  const c = await db.selectFrom('campaigns').select('code_mode').where('id', '=', id).executeTakeFirst();
  if (c?.code_mode === 'personal' && r.code_id) await db.updateTable('promo_codes').set({ sent_at: new Date() }).where('id', '=', r.code_id).execute();
  await refreshCounts(id);
  res.json({ url: whatsappLink(r.phone, message), message });
});

/** Emails the code to one customer from the WhatsApp list (they added an email since, or the campaign ran without email). */
campaignsRouter.post('/:id/recipients/:rid/email', async (req, res) => {
  const id = parse(Id, req.params.id);
  const rid = parse(Id, req.params.rid);
  const r = await db
    .selectFrom('campaign_recipients as r')
    .innerJoin('customers as cu', 'cu.id', 'r.customer_id')
    .leftJoin('promo_codes as pc', 'pc.id', 'r.code_id')
    .select(['r.id', 'r.code_id', 'r.customer_id', 'cu.name', 'cu.email', 'cu.email_opt_out_at', 'pc.code', 'pc.kind', 'pc.value', 'pc.expires_at'])
    .where('r.id', '=', rid)
    .where('r.campaign_id', '=', id)
    .executeTakeFirst();
  if (!r || !r.code) throw notFound('Recipient');
  const to = emailTarget(r, true);
  const s = await getSettings();
  const mail = campaignEmail(s, { customerId: r.customer_id, name: r.name, code: r.code, kind: r.kind!, value: r.value!, expiresAt: r.expires_at });
  await sendCustomerEmail(to, mail);
  await db.updateTable('campaign_recipients').set({ channel: 'email', email: to, status: 'sent', sent_at: new Date(), error: null }).where('id', '=', rid).execute();
  const c = await db.selectFrom('campaigns').select('code_mode').where('id', '=', id).executeTakeFirst();
  if (c?.code_mode === 'personal' && r.code_id) await db.updateTable('promo_codes').set({ sent_at: new Date() }).where('id', '=', r.code_id).execute();
  await refreshCounts(id);
  await logActivity(db, actorFrom(req), 'campaign', id, 'email_sent', undefined, { recipientId: rid, to });
  res.json({ to, subject: mail.subject });
});

/**
 * Moves everyone on the WhatsApp list who now has an email (and did not unsubscribe) to email,
 * and sends to them in the background like a new campaign. Those already sent on WhatsApp stay.
 */
campaignsRouter.post('/:id/email-whatsapp-list', async (req, res) => {
  const id = parse(Id, req.params.id);
  const c = await db.selectFrom('campaigns').select(['id', 'status']).where('id', '=', id).executeTakeFirst();
  if (!c) throw notFound('Campaign');
  if (c.status === 'queued' || c.status === 'issuing' || c.status === 'sending') throw conflict('This campaign is still running.', 'campaign_running');
  await requireEmail();
  const r = await sql`UPDATE campaign_recipients r JOIN customers cu ON cu.id = r.customer_id
    SET r.channel = 'email', r.email = cu.email, r.error = NULL
    WHERE r.campaign_id = ${id} AND r.channel = 'whatsapp' AND r.status = 'pending' AND cu.email IS NOT NULL AND cu.email <> '' AND cu.email_opt_out_at IS NULL`.execute(db);
  const moved = Number(r.numAffectedRows ?? 0);
  if (!moved) throw unprocessable('nobody_to_email', 'Nobody on the WhatsApp list has an email address (or they unsubscribed from offers).');
  await refreshCounts(id);
  await db.updateTable('campaigns').set({ status: 'sending', send_email: 1, error: null, finished_at: null }).where('id', '=', id).execute();
  await logActivity(db, actorFrom(req), 'campaign', id, 'email_whatsapp_list', undefined, { moved });
  startCampaign(id);
  res.status(202).json({ moved, campaign: await db.selectFrom('campaigns').selectAll().where('id', '=', id).executeTakeFirstOrThrow() });
});
