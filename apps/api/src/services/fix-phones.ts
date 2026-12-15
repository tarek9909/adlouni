/**
 * Data fix for audit item P1.1. Before the phone rule was fixed, a number typed with the country
 * code ("961 70 123 456") was stored with it twice ("+96196170123456"). This finds those numbers in
 * customers, orders, personal promo codes and code redemptions, puts the right number in, and merges
 * two customers who turn out to be the same person. Safe to run twice: once fixed, nothing matches.
 *
 * It needs more rights than the application user has (the promo-code history is append-only and
 * customers cannot be deleted), so scripts/fix-phones.ts runs it with DATABASE_ADMIN_URL.
 */
import { normalizePhone } from '@adlouni/pricing/phone';
import type { Kysely } from 'kysely';
import type { DB } from '../db/schema.ts';

export interface BadPhone {
  from: string;
  /** the corrected number, or null when what follows the doubled country code is not a mobile number */
  to: string | null;
  customerId: number | null;
  /** a customer who already has the corrected number: the two are merged */
  mergeIntoCustomerId: number | null;
  orders: number;
  promoCodes: number;
  redemptions: number;
}

export interface PhoneFixReport {
  apply: boolean;
  bad: BadPhone[];
  /** the ones that cannot be corrected by rule: for a person to look at */
  unfixable: BadPhone[];
  changed: { customersRenamed: number; customersMerged: number; orders: number; promoCodes: number; redemptions: number };
}

const DOUBLED = '+961961';

/** "+96196170123456" -> "+96170123456", when the rest is a valid mobile number. */
export function correctedPhone(bad: string): string | null {
  if (!bad.startsWith(DOUBLED)) return null;
  const fixed = normalizePhone(`+961${bad.slice(DOUBLED.length)}`);
  return fixed && !fixed.startsWith(DOUBLED) ? fixed : null;
}

export async function fixPhones(db: Kysely<DB>, opts: { apply: boolean }): Promise<PhoneFixReport> {
  const like = `${DOUBLED}%`;
  const [cs, os, ps, rs] = await Promise.all([
    db.selectFrom('customers').select(['id', 'phone']).where('phone', 'like', like).execute(),
    db.selectFrom('orders').select(['phone', (eb) => eb.fn.countAll<number>().as('n')]).where('phone', 'like', like).groupBy('phone').execute(),
    db.selectFrom('promo_codes').select(['phone', (eb) => eb.fn.countAll<number>().as('n')]).where('phone', 'like', like).groupBy('phone').execute(),
    db.selectFrom('code_redemptions').select(['phone', (eb) => eb.fn.countAll<number>().as('n')]).where('phone', 'like', like).groupBy('phone').execute(),
  ]);
  const phones = [...new Set([...cs.map((c) => c.phone), ...os.map((o) => o.phone), ...ps.map((p) => p.phone ?? ''), ...rs.map((r) => r.phone)])].filter(Boolean).sort();
  const count = (rows: Array<{ phone: string | null; n: number }>, p: string) => Number(rows.find((r) => r.phone === p)?.n ?? 0);

  const bad: BadPhone[] = [];
  for (const from of phones) {
    const to = correctedPhone(from);
    const existing = to ? await db.selectFrom('customers').select('id').where('phone', '=', to).executeTakeFirst() : undefined;
    bad.push({
      from,
      to,
      customerId: cs.find((c) => c.phone === from)?.id ?? null,
      mergeIntoCustomerId: existing && cs.some((c) => c.phone === from) ? existing.id : null,
      orders: count(os, from),
      promoCodes: count(ps, from),
      redemptions: count(rs, from),
    });
  }
  const report: PhoneFixReport = {
    apply: opts.apply,
    bad,
    unfixable: bad.filter((b) => b.to === null),
    changed: { customersRenamed: 0, customersMerged: 0, orders: 0, promoCodes: 0, redemptions: 0 },
  };
  if (!opts.apply) return report;

  await db.transaction().execute(async (trx) => {
    for (const b of bad) {
      if (!b.to) continue;
      if (b.customerId !== null) {
        if (b.mergeIntoCustomerId !== null) {
          await mergeCustomer(trx, b.customerId, b.mergeIntoCustomerId);
          report.changed.customersMerged++;
        } else {
          await trx.updateTable('customers').set({ phone: b.to }).where('id', '=', b.customerId).execute();
          report.changed.customersRenamed++;
        }
      }
      report.changed.orders += Number((await trx.updateTable('orders').set({ phone: b.to }).where('phone', '=', b.from).executeTakeFirst()).numUpdatedRows);
      report.changed.promoCodes += Number((await trx.updateTable('promo_codes').set({ phone: b.to }).where('phone', '=', b.from).executeTakeFirst()).numUpdatedRows);
      report.changed.redemptions += Number((await trx.updateTable('code_redemptions').set({ phone: b.to }).where('phone', '=', b.from).executeTakeFirst()).numUpdatedRows);
    }
  });
  return report;
}

/** Moves everything of customer `from` onto customer `into`, adds up the counters and removes `from`. */
async function mergeCustomer(trx: Kysely<DB>, from: number, into: number) {
  const [a, b] = await Promise.all([
    trx.selectFrom('customers').selectAll().where('id', '=', from).forUpdate().executeTakeFirstOrThrow(),
    trx.selectFrom('customers').selectAll().where('id', '=', into).forUpdate().executeTakeFirstOrThrow(),
  ]);
  await trx.updateTable('orders').set({ customer_id: into }).where('customer_id', '=', from).execute();
  await trx.updateTable('customer_addresses').set({ customer_id: into }).where('customer_id', '=', from).execute();
  await trx.updateTable('promo_codes').set({ customer_id: into }).where('customer_id', '=', from).execute();
  // one row per campaign and customer: the person already in the campaign keeps their row
  const already = await trx.selectFrom('campaign_recipients').select('campaign_id').where('customer_id', '=', into).execute();
  if (already.length) await trx.deleteFrom('campaign_recipients').where('customer_id', '=', from).where('campaign_id', 'in', already.map((r) => r.campaign_id)).execute();
  await trx.updateTable('campaign_recipients').set({ customer_id: into }).where('customer_id', '=', from).execute();
  const earliest = [a.first_order_at, b.first_order_at].filter((d): d is Date => !!d).sort((x, y) => x.getTime() - y.getTime())[0] ?? null;
  const latest = [a.last_order_at, b.last_order_at].filter((d): d is Date => !!d).sort((x, y) => y.getTime() - x.getTime())[0] ?? null;
  const blocked = a.is_blocked || b.is_blocked;
  const blockSource = b.is_blocked ? b : a;
  await trx
    .updateTable('customers')
    .set({
      order_count: b.order_count + a.order_count,
      delivered_count: b.delivered_count + a.delivered_count,
      refused_count: b.refused_count + a.refused_count,
      total_spent_cents: b.total_spent_cents + a.total_spent_cents,
      first_order_at: earliest,
      last_order_at: latest,
      email: b.email ?? a.email,
      email_opt_out_at: b.email_opt_out_at ?? a.email_opt_out_at,
      is_blocked: blocked ? 1 : 0,
      block_reason: blocked ? blockSource.block_reason : null,
      blocked_at: blocked ? blockSource.blocked_at : null,
    })
    .where('id', '=', into)
    .execute();
  await trx.deleteFrom('customers').where('id', '=', from).execute();
}
