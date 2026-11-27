import { sql } from 'kysely';
import { isDuplicateKey, type Tx } from '../db/index.ts';
import { promoCodeSuffix } from '../lib/util.ts';

export interface IssuedCode {
  id: number;
  code: string;
  kind: 'percent' | 'fixed' | 'free_delivery';
  value: number;
  expiresAt: Date;
  ruleId: number;
}

type RewardKind = 'percent' | 'fixed' | 'free_delivery';

/** Inserts a personal single-use code, retrying on the (rare) random-suffix clash. */
export async function insertPersonalCode(
  trx: Tx,
  v: {
    prefix: string;
    kind: RewardKind;
    value: number;
    minOrderCents: number | null;
    validDays: number;
    phone: string;
    customerId: number;
    source: 'loyalty' | 'campaign' | 'welcome' | 'manual';
    loyaltyRuleId?: number | null;
    campaignId?: number | null;
    sourceOrderId?: number | null;
    createdBy?: number | null;
  },
): Promise<{ id: number; code: string; expiresAt: Date } | null> {
  const expiresAt = new Date(Date.now() + v.validDays * 86400_000);
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = `${v.prefix}-${promoCodeSuffix(6)}`;
    try {
      const r = await trx
        .insertInto('promo_codes')
        .values({
          code,
          kind: v.kind,
          value: v.kind === 'free_delivery' ? 0 : v.value,
          min_order_cents: v.minOrderCents,
          expires_at: expiresAt,
          max_uses: 1,
          max_uses_per_phone: 1,
          phone: v.phone,
          customer_id: v.customerId,
          source: v.source,
          loyalty_rule_id: v.loyaltyRuleId ?? null,
          campaign_id: v.campaignId ?? null,
          source_order_id: v.sourceOrderId ?? null,
          created_by_staff_id: v.createdBy ?? null,
        })
        .executeTakeFirstOrThrow();
      return { id: Number(r.insertId), code, expiresAt };
    } catch (e) {
      if (isDuplicateKey(e, 'uq_promo_codes_reward')) return null; // this order already earned this reward
      if (isDuplicateKey(e, 'uq_promo_codes_code')) continue;
      throw e;
    }
  }
  throw new Error('could not generate a unique code');
}

/**
 * The same personal single-use codes for many customers in one INSERT (a campaign inserted one
 * per customer). A clash of random suffixes refuses the statement, which then runs again with
 * new codes. Returns how many were issued.
 */
export async function insertPersonalCodes(
  trx: Tx,
  v: { prefix: string; kind: RewardKind; value: number; minOrderCents: number | null; validDays: number; source: 'loyalty' | 'campaign' | 'welcome' | 'manual'; campaignId?: number | null; createdBy?: number | null },
  people: Array<{ phone: string; customerId: number }>,
): Promise<number> {
  if (!people.length) return 0;
  const expiresAt = new Date(Date.now() + v.validDays * 86400_000);
  for (let attempt = 0; attempt < 5; attempt++) {
    const codes = new Set<string>();
    while (codes.size < people.length) codes.add(`${v.prefix}-${promoCodeSuffix(6)}`);
    const list = [...codes];
    try {
      await trx
        .insertInto('promo_codes')
        .values(
          people.map((p, i) => ({
            code: list[i]!,
            kind: v.kind,
            value: v.kind === 'free_delivery' ? 0 : v.value,
            min_order_cents: v.minOrderCents,
            expires_at: expiresAt,
            max_uses: 1,
            max_uses_per_phone: 1,
            phone: p.phone,
            customer_id: p.customerId,
            source: v.source,
            loyalty_rule_id: null,
            campaign_id: v.campaignId ?? null,
            source_order_id: null,
            created_by_staff_id: v.createdBy ?? null,
          })),
        )
        .execute();
      return people.length;
    } catch (e) {
      if (isDuplicateKey(e, 'uq_promo_codes_code')) continue;
      throw e;
    }
  }
  throw new Error('could not generate unique codes');
}

/**
 * Issues loyalty rewards for a delivered order (BRD LO-02, LO-03). Runs inside the
 * status-change transaction; uq_promo_codes_reward guarantees one code per order and rule,
 * even if the status is set twice.
 */
export async function issueLoyaltyRewards(trx: Tx, order: { id: number; customer_id: number; phone: string }, deliveredCount: number): Promise<IssuedCode[]> {
  const rules = await trx
    .selectFrom('loyalty_rules')
    .selectAll()
    .where('is_active', '=', 1)
    .where((eb) => eb.or([eb('kind', '=', 'next_order'), eb.and([eb('kind', '=', 'milestone'), eb('order_number', '=', deliveredCount)])]))
    .orderBy('id')
    .execute();
  const issued: IssuedCode[] = [];
  for (const r of rules) {
    const c = await insertPersonalCode(trx, {
      prefix: r.kind === 'milestone' ? 'VIP' : 'THANKS',
      kind: r.reward_kind,
      value: r.reward_value,
      minOrderCents: r.min_order_cents,
      validDays: r.valid_days,
      phone: order.phone,
      customerId: order.customer_id,
      source: 'loyalty',
      loyaltyRuleId: r.id,
      sourceOrderId: order.id,
    });
    if (c) issued.push({ ...c, kind: r.reward_kind, value: r.reward_value, ruleId: r.id });
  }
  return issued;
}

/** An order that is returned after delivery should not keep its unused rewards (LO-08). */
export async function disableRewardsFromOrder(trx: Tx, orderId: number): Promise<number> {
  const r = await trx
    .updateTable('promo_codes')
    .set({ status: 'disabled' })
    .where('source_order_id', '=', orderId)
    .where('used_count', '=', 0)
    .where('status', '=', 'active')
    .executeTakeFirst();
  return Number(r.numUpdatedRows);
}

export { sql };
