import type { CodeInput, PromotionInput } from '@adlouni/pricing';
import { db, type Db, type Tx } from '../db/index.ts';
import { cache, TAGS } from '../lib/cache.ts';

export interface PromotionSet {
  /** promotions that are running now or will start later (paused ones excluded) */
  promotions: PromotionInput[];
  /** when the running set next changes (a start or an end), for cache TTLs */
  nextChangeAt: number;
}

/**
 * Loads promotions that are running or scheduled, with their targets. Cached in memory
 * until the next start or end time, or until an admin change invalidates 'promotions'.
 */
/** Running and scheduled promotions; cached, except inside a transaction or with fresh = true. */
export async function loadPromotions(q: Db | Tx = db, fresh = q !== db): Promise<PromotionSet> {
  const load = async (): Promise<PromotionSet> => {
    const now = new Date();
    const rows = await q
      .selectFrom('promotions')
      .select(['id', 'kind', 'value', 'min_order_cents', 'target', 'starts_at', 'ends_at', 'is_paused'])
      .where('is_paused', '=', 0)
      .where((eb) => eb.or([eb('ends_at', 'is', null), eb('ends_at', '>', now)]))
      .execute();
    const ids = rows.map((r) => r.id);
    const [prods, cats] = ids.length
      ? await Promise.all([
          q.selectFrom('promotion_products').select(['promotion_id', 'product_id']).where('promotion_id', 'in', ids).execute(),
          q.selectFrom('promotion_categories').select(['promotion_id', 'category_id']).where('promotion_id', 'in', ids).execute(),
        ])
      : [[], []];
    const promotions = rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      value: r.value,
      minOrderCents: r.min_order_cents,
      target: r.target,
      productIds: prods.filter((p) => p.promotion_id === r.id).map((p) => p.product_id),
      categoryIds: cats.filter((c) => c.promotion_id === r.id).map((c) => c.category_id),
      startsAt: r.starts_at,
      endsAt: r.ends_at,
      isPaused: Boolean(r.is_paused),
    }));
    const t = now.getTime();
    const changes = rows
      .flatMap((r) => [r.starts_at.getTime(), r.ends_at?.getTime() ?? Infinity])
      .filter((x) => x > t);
    return { promotions, nextChangeAt: Math.min(Infinity, ...changes) };
  };
  if (fresh) return load();
  const hit = cache.get<PromotionSet>('promotions:all');
  if (hit && hit.nextChangeAt > Date.now()) return hit;
  const loaded = await load();
  cache.set('promotions:all', loaded, Math.min(60_000, loaded.nextChangeAt - Date.now()), [TAGS.promotions]);
  return loaded;
}

/** Loads a code by its text with the per-phone usage count; optionally locks the code row. */
export async function loadCode(q: Db | Tx, codeText: string, phone: string | null, lock = false): Promise<CodeInput | null> {
  let sel = q
    .selectFrom('promo_codes')
    .select(['id', 'code', 'kind', 'value', 'min_order_cents', 'applies_to', 'starts_at', 'expires_at', 'max_uses', 'used_count', 'max_uses_per_phone', 'phone', 'status'])
    .where('code', '=', codeText.trim().toUpperCase());
  if (lock) sel = sel.forUpdate();
  const c = await sel.executeTakeFirst();
  if (!c) return null;
  const [cats, uses] = await Promise.all([
    c.applies_to === 'categories'
      ? q.selectFrom('promo_code_categories').select('category_id').where('code_id', '=', c.id).execute()
      : Promise.resolve([]),
    phone
      ? q
          .selectFrom('code_redemptions')
          .select((eb) => eb.fn.countAll<number>().as('n'))
          .where('code_id', '=', c.id)
          .where('phone', '=', phone)
          .where('voided_at', 'is', null)
          .executeTakeFirst()
      : Promise.resolve({ n: 0 }),
  ]);
  return {
    id: c.id,
    code: c.code,
    kind: c.kind,
    value: c.value,
    minOrderCents: c.min_order_cents,
    appliesTo: c.applies_to,
    categoryIds: cats.map((x) => x.category_id),
    startsAt: c.starts_at,
    expiresAt: c.expires_at,
    maxUses: c.max_uses,
    usedCount: c.used_count,
    maxUsesPerPhone: c.max_uses_per_phone,
    phone: c.phone,
    status: c.status,
    usesByThisPhone: Number(uses?.n ?? 0),
  };
}
