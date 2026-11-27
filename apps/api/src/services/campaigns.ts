import type { ExpressionBuilder } from 'kysely';
import { z } from 'zod';
import { config } from '../config.ts';
import { db, withTx } from '../db/index.ts';
import type { DB } from '../db/schema.ts';
import { logger } from '../lib/logger.ts';
import { canEmailCustomers, mailErrorText, sendMailOrThrow, unsubscribeToken } from '../lib/mailer.ts';
import { fillTemplate, getSettings } from '../lib/settings.ts';
import { formatMoney } from '../lib/util.ts';
import { insertPersonalCodes } from './loyalty.ts';

/**
 * Campaigns run in the background (they used to run inside the request and timed out at a few
 * hundred customers). A campaign moves queued -> issuing -> sending -> done:
 *   issuing: one promo code per customer (or one shared code), 500 customers per transaction,
 *            and a campaign_recipients row per customer saying how they will get it;
 *   sending: emails go out one by one; customers without an email (or who unsubscribed) are
 *            left for staff to send on WhatsApp from the campaign page.
 * Every step can stop and carry on: a server restart resumes it from the scheduled job.
 */

export const CampaignFilter = z.object({
  minDeliveredOrders: z.number().int().min(0).max(1000).default(0),
  minSpentCents: z.number().int().min(0).default(0),
  inactiveDays: z.number().int().min(1).max(3650).optional(),
  areaId: z.number().int().positive().optional(),
});
export type CampaignFilter = z.infer<typeof CampaignFilter>;

export function segment(eb: ExpressionBuilder<DB, 'customers'>, f: CampaignFilter) {
  const conds = [eb('customers.is_blocked', '=', 0), eb('customers.delivered_count', '>=', f.minDeliveredOrders), eb('customers.total_spent_cents', '>=', f.minSpentCents)];
  if (f.inactiveDays) conds.push(eb('customers.last_order_at', '<', new Date(Date.now() - f.inactiveDays * 86400_000)));
  if (f.areaId) {
    conds.push(eb.exists(eb.selectFrom('customer_addresses as ca').select('ca.id').whereRef('ca.customer_id', '=', 'customers.id').where('ca.area_id', '=', f.areaId!)));
  }
  return eb.and(conds);
}

const BATCH = 500;
/** pause between two emails; Gmail accepts a steady trickle better than a burst */
const EMAIL_GAP_MS = config.NODE_ENV === 'test' ? 0 : 150;
/** consecutive failures that mean the account itself is refused (stop instead of failing everyone) */
const STOP_AFTER = 5;

type Campaign = Awaited<ReturnType<typeof loadCampaign>>;
const loadCampaign = (id: number) => db.selectFrom('campaigns').selectAll().where('id', '=', id).executeTakeFirst();

async function setCampaign(id: number, set: Record<string, unknown>) {
  await db.updateTable('campaigns').set(set).where('id', '=', id).execute();
}

/** Recounts the progress columns from campaign_recipients. */
export async function refreshCounts(id: number) {
  const rows = await db
    .selectFrom('campaign_recipients')
    .select(['channel', 'status', (eb) => eb.fn.countAll<number>().as('n')])
    .where('campaign_id', '=', id)
    .groupBy(['channel', 'status'])
    .execute();
  const n = (ch: string, st?: string) => rows.filter((r) => r.channel === ch && (!st || r.status === st)).reduce((a, r) => a + Number(r.n), 0);
  const codes = await db.selectFrom('promo_codes').select((eb) => eb.fn.countAll<number>().as('n')).where('campaign_id', '=', id).executeTakeFirstOrThrow();
  await setCampaign(id, {
    recipient_count: rows.reduce((a, r) => a + Number(r.n), 0),
    issued_count: Number(codes.n),
    emailed_count: n('email', 'sent'),
    email_failed_count: n('email', 'failed'),
    whatsapp_count: n('whatsapp'),
  });
}

async function issue(c: NonNullable<Campaign>) {
  const filter = CampaignFilter.parse(typeof c.filter_json === 'string' ? JSON.parse(c.filter_json) : c.filter_json);
  const emailOn = !!c.send_email && (await canEmailCustomers());
  for (;;) {
    // customers not reached yet (a resumed campaign skips the ones already done)
    const batch = await db
      .selectFrom('customers')
      .select(['customers.id', 'customers.phone', 'customers.email', 'customers.email_opt_out_at'])
      .where((eb) => segment(eb, filter))
      .where(({ not, exists, selectFrom }) => not(exists(selectFrom('campaign_recipients as r').select('r.id').whereRef('r.customer_id', '=', 'customers.id').where('r.campaign_id', '=', c.id))))
      .orderBy('customers.id')
      .limit(BATCH)
      .execute();
    if (!batch.length) break;
    await withTx(async (trx) => {
      let codeOf = new Map<number, number>();
      if (c.code_mode === 'personal') {
        await insertPersonalCodes(
          trx,
          { prefix: 'GIFT', kind: c.reward_kind, value: c.reward_value, minOrderCents: c.min_order_cents, validDays: c.valid_days, source: 'campaign', campaignId: c.id, createdBy: c.created_by_staff_id },
          batch.map((cu) => ({ phone: cu.phone, customerId: cu.id })),
        );
        const made = await trx.selectFrom('promo_codes').select(['id', 'customer_id']).where('campaign_id', '=', c.id).where('customer_id', 'in', batch.map((b) => b.id)).execute();
        codeOf = new Map(made.map((m) => [m.customer_id!, m.id]));
      }
      await trx
        .insertInto('campaign_recipients')
        .values(
          batch.map((cu) => {
            const byEmail = emailOn && !!cu.email && !cu.email_opt_out_at;
            return { campaign_id: c.id, customer_id: cu.id, code_id: c.code_mode === 'shared' ? c.shared_code_id : (codeOf.get(cu.id) ?? null), email: byEmail ? cu.email : null, channel: byEmail ? ('email' as const) : ('whatsapp' as const) };
          }),
        )
        .execute();
    });
    await refreshCounts(c.id);
  }
}

async function sendEmails(c: NonNullable<Campaign>) {
  const s = await getSettings();
  let failedInARow = 0;
  for (;;) {
    const queue = await db
      .selectFrom('campaign_recipients as r')
      .innerJoin('customers as cu', 'cu.id', 'r.customer_id')
      .leftJoin('promo_codes as pc', 'pc.id', 'r.code_id')
      .select(['r.id', 'r.email', 'r.customer_id', 'r.code_id', 'cu.name', 'cu.email_opt_out_at', 'pc.code', 'pc.kind', 'pc.value', 'pc.expires_at'])
      .where('r.campaign_id', '=', c.id)
      .where('r.channel', '=', 'email')
      .where('r.status', '=', 'pending')
      .orderBy('r.id')
      .limit(50)
      .execute();
    if (!queue.length) break;
    for (const r of queue) {
      // unsubscribed after the campaign was queued: hand it to WhatsApp instead
      if (r.email_opt_out_at || !r.email || !r.code) {
        await db.updateTable('campaign_recipients').set({ channel: 'whatsapp', email: null }).where('id', '=', r.id).execute();
        continue;
      }
      try {
        const msg = campaignEmail(s, { customerId: r.customer_id, name: r.name, code: r.code, kind: r.kind!, value: r.value!, expiresAt: r.expires_at });
        await sendMailOrThrow(r.email, msg.subject, msg.text, msg.html, msg.headers);
        await db.updateTable('campaign_recipients').set({ status: 'sent', sent_at: new Date(), error: null }).where('id', '=', r.id).execute();
        if (r.code_id && c.code_mode === 'personal') await db.updateTable('promo_codes').set({ sent_at: new Date() }).where('id', '=', r.code_id).execute();
        failedInARow = 0;
      } catch (e) {
        const reason = mailErrorText(e);
        await db.updateTable('campaign_recipients').set({ status: 'failed', error: reason }).where('id', '=', r.id).execute();
        failedInARow++;
        if (failedInARow >= STOP_AFTER) {
          // the account is refused or rate-limited: put the failed ones back and stop the run
          await db.updateTable('campaign_recipients').set({ status: 'pending', error: null }).where('campaign_id', '=', c.id).where('channel', '=', 'email').where('status', '=', 'failed').where('error', '=', reason).execute();
          throw new StopSending(reason);
        }
      }
      if (EMAIL_GAP_MS) await new Promise((res) => setTimeout(res, EMAIL_GAP_MS));
    }
    await refreshCounts(c.id);
  }
  if (c.code_mode === 'shared' && c.shared_code_id) await db.updateTable('promo_codes').set({ sent_at: new Date() }).where('id', '=', c.shared_code_id).where('sent_at', 'is', null).execute();
}

class StopSending extends Error {}

/** Runs (or carries on) one campaign to the end. Safe to call again: it continues where it stopped. */
export async function runCampaign(id: number): Promise<void> {
  let c = await loadCampaign(id);
  if (!c || c.status === 'done' || c.status === 'failed') return;
  try {
    if (c.status === 'queued' || c.status === 'issuing') {
      await setCampaign(id, { status: 'issuing', started_at: c.started_at ?? new Date(), error: null });
      await issue(c);
      await setCampaign(id, { status: 'sending', issued_at: new Date() });
      c = (await loadCampaign(id))!;
    }
    await sendEmails(c);
    await refreshCounts(id);
    await setCampaign(id, { status: 'done', finished_at: new Date() });
  } catch (e) {
    logger.error({ err: e, campaign: id }, 'campaign stopped');
    await refreshCounts(id).catch(() => undefined);
    await setCampaign(id, { status: 'failed', error: e instanceof StopSending ? e.message : 'The campaign stopped because of a server error. Press Retry to carry on.' });
  }
}

const KIND_TEXT = (kind: string, value: number) => (kind === 'percent' ? `${value}%` : kind === 'fixed' ? formatMoney(value) : 'free delivery');

/** The campaign email: the campaign WhatsApp template's words, the code large, and an unsubscribe link. */
export function campaignEmail(
  s: Awaited<ReturnType<typeof getSettings>>,
  v: { customerId: number; name: string; code: string; kind: string; value: number; expiresAt: Date | null },
) {
  const first = v.name.split(' ')[0] ?? v.name;
  const discount = KIND_TEXT(v.kind, v.value);
  const expiry = v.expiresAt ? v.expiresAt.toISOString().slice(0, 10) : 'no expiry';
  const body = fillTemplate(s.templates.campaignCode, { name: first, code: v.code, discount, expiry });
  const shop = config.PUBLIC_STORE_URL;
  const unsubscribe = `${shop}/api/v1/unsubscribe?c=${v.customerId}&t=${unsubscribeToken(v.customerId)}`;
  const esc = (t: string) => t.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);
  const subject = `${s.store.name}: ${discount === 'free delivery' ? 'free delivery' : `${discount} off`} for you`;
  const text = `${body}\n\nCode: ${v.code}\nShop: ${shop}\n\nTo stop receiving offers by email: ${unsubscribe}`;
  const html = `<!doctype html><html><body style="margin:0;background:#f6f5f2;font-family:Arial,Helvetica,sans-serif;color:#111">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fff;border-radius:8px">
<tr><td style="padding:28px 28px 8px;font-family:Georgia,serif;font-size:22px;font-weight:bold">${esc(s.store.name)}</td></tr>
<tr><td style="padding:8px 28px 0;font-size:15px;line-height:1.5">${esc(body)}</td></tr>
<tr><td align="center" style="padding:24px 28px"><div style="display:inline-block;border:2px dashed #111;border-radius:6px;padding:14px 22px;font-size:24px;font-weight:bold;letter-spacing:2px">${esc(v.code)}</div>
<div style="margin-top:8px;font-size:12px;color:#666">Type it at checkout · valid until ${esc(expiry)}</div></td></tr>
<tr><td align="center" style="padding:0 28px 28px"><a href="${esc(shop)}" style="display:inline-block;background:#111;color:#fff;text-decoration:none;border-radius:6px;padding:12px 24px;font-size:14px">Shop now</a></td></tr>
</table>
<p style="font-size:11px;color:#888;margin-top:16px">You get this because you ordered from ${esc(s.store.name)}. <a href="${esc(unsubscribe)}" style="color:#888">Stop offers by email</a></p>
</td></tr></table></body></html>`;
  return { subject, text, html, headers: { 'List-Unsubscribe': `<${unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } };
}

/** Campaigns left unfinished (server restart, or a run that stopped). The scheduled job resumes them. */
export async function unfinishedCampaigns(): Promise<number[]> {
  const rows = await db.selectFrom('campaigns').select('id').where('status', 'in', ['queued', 'issuing', 'sending']).orderBy('id').execute();
  return rows.map((r) => r.id);
}

/** Puts a stopped campaign back to work: failed emails are tried again. */
export async function resumeCampaign(id: number): Promise<void> {
  await db.updateTable('campaign_recipients').set({ status: 'pending', error: null }).where('campaign_id', '=', id).where('channel', '=', 'email').where('status', '=', 'failed').execute();
  const c = await loadCampaign(id);
  if (!c) return;
  // a campaign that stopped while issuing finishes issuing; otherwise it goes straight to sending
  await setCampaign(id, { status: c.issued_at ? 'sending' : 'issuing', error: null, finished_at: null });
}

