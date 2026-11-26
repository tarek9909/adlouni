import { isPromotionRunning, priceLine } from '@adlouni/pricing';
import { Router } from 'express';
import { sql, type ExpressionBuilder } from 'kysely';
import { z } from 'zod';
import { db, isDuplicateKey, withTx, type DB, type Tx } from '../db/index.ts';
import { actorFrom, logActivity } from '../lib/audit.ts';
import { cache, TAGS } from '../lib/cache.ts';
import { checkIfMatch, setEtag } from '../lib/etag.ts';
import { conflict, notFound, parse, patchOf, unprocessable } from '../lib/errors.ts';
import { whatsappLink } from '../lib/notify.ts';
import { fillTemplate, getSettings } from '../lib/settings.ts';
import { decodeCursor, encodeCursor, formatMoney, normalizePhone, promoCodeSuffix } from '../lib/util.ts';
import { requireArea } from '../middleware/core.ts';
import { insertPersonalCode } from '../services/loyalty.ts';

const Id = z.coerce.number().int().positive();

/* ------------------------------ promotions ------------------------------ */

const PromotionBase = z.object({
  name: z.string().trim().min(1).max(120),
  kind: z.enum(['percent', 'fixed', 'order_amount']),
  value: z.number().int().positive(),
  minOrderCents: z.number().int().positive().nullable().optional(),
  target: z.enum(['products', 'categories', 'store']).default('store'),
  productIds: z.array(z.number().int().positive()).max(1000).default([]),
  categoryIds: z.array(z.number().int().positive()).max(200).default([]),
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date().nullable().optional(),
});

function checkPromotion(p: z.infer<typeof PromotionBase>) {
  if (p.kind === 'percent' && p.value > 100) throw unprocessable('bad_value', 'A percentage must be between 1 and 100.');
  if (p.endsAt && p.endsAt <= p.startsAt) throw unprocessable('bad_window', 'The end must be after the start.');
  if (p.kind === 'order_amount') {
    if (!p.minOrderCents) throw unprocessable('min_required', 'Set the minimum order for this offer.');
    if (p.target !== 'store') throw unprocessable('bad_target', 'Order offers apply to the whole store.');
  }
  if (p.target === 'products' && !p.productIds.length) throw unprocessable('targets_required', 'Choose at least one product.');
  if (p.target === 'categories' && !p.categoryIds.length) throw unprocessable('targets_required', 'Choose at least one category.');
}

const statusExpr = sql<'paused' | 'scheduled' | 'ended' | 'running'>`CASE
  WHEN promotions.is_paused = 1 THEN 'paused'
  WHEN promotions.starts_at > NOW(3) THEN 'scheduled'
  WHEN promotions.ends_at IS NOT NULL AND promotions.ends_at <= NOW(3) THEN 'ended'
  ELSE 'running' END`;

async function saveTargets(trx: Tx, id: number, p: { target: string; productIds: number[]; categoryIds: number[] }) {
  await trx.deleteFrom('promotion_products').where('promotion_id', '=', id).execute();
  await trx.deleteFrom('promotion_categories').where('promotion_id', '=', id).execute();
  if (p.target === 'products') await trx.insertInto('promotion_products').values([...new Set(p.productIds)].map((product_id) => ({ promotion_id: id, product_id }))).execute();
  if (p.target === 'categories') await trx.insertInto('promotion_categories').values([...new Set(p.categoryIds)].map((category_id) => ({ promotion_id: id, category_id }))).execute();
}

async function loadPromotion(id: number) {
  const p = await db.selectFrom('promotions').selectAll().select(statusExpr.as('status')).where('id', '=', id).executeTakeFirst();
  if (!p) throw notFound('Promotion');
  const [products, categories] = await Promise.all([
    db.selectFrom('promotion_products as pp').innerJoin('products as p', 'p.id', 'pp.product_id').select(['p.id', 'p.title']).where('pp.promotion_id', '=', id).execute(),
    db.selectFrom('promotion_categories as pc').innerJoin('categories as c', 'c.id', 'pc.category_id').select(['c.id', 'c.name']).where('pc.promotion_id', '=', id).execute(),
  ]);
  return { ...p, is_paused: Boolean(p.is_paused), products, categories };
}

export const promotionsRouter = Router();
promotionsRouter.use(requireArea('promotions'));

promotionsRouter.get('/', async (_req, res) => {
  const rows = await db
    .selectFrom('promotions')
    .selectAll()
    .select(statusExpr.as('status'))
    .select((eb) => [
      // orders and sales this promotion drove (item promotions, or as the order offer)
      eb
        .selectFrom('orders as o')
        .select((e) => e.fn.countAll<number>().as('n'))
        .where('o.status', 'not in', ['cancelled', 'refused'])
        .where((e) => e.or([e('o.order_offer_id', '=', e.ref('promotions.id')), e.exists(e.selectFrom('order_items as i').select('i.id').whereRef('i.order_id', '=', 'o.id').whereRef('i.promotion_id', '=', 'promotions.id'))]))
        .as('orders'),
      // sales: the discounted items of an item promotion, or the goods (after the offer,
      // without delivery) of every order an order offer applied to
      eb
        .selectFrom('order_items as i')
        .innerJoin('orders as o', 'o.id', 'i.order_id')
        .select((e) => e.fn.coalesce(e.fn.sum<number>('i.line_total_cents'), e.lit(0)).as('s'))
        .whereRef('i.promotion_id', '=', 'promotions.id')
        .where('o.status', 'not in', ['cancelled', 'refused'])
        .as('item_sales_cents'),
      eb
        .selectFrom('orders as o')
        .select((e) => e.fn.coalesce(e.fn.sum<number>(sql`o.subtotal_cents - o.order_offer_cents`), e.lit(0)).as('s'))
        .whereRef('o.order_offer_id', '=', 'promotions.id')
        .where('o.status', 'not in', ['cancelled', 'refused'])
        .as('offer_sales_cents'),
    ])
    .orderBy('starts_at', 'desc')
    .execute();
  res.json({ items: rows.map(({ item_sales_cents, offer_sales_cents, ...r }) => ({ ...r, is_paused: Boolean(r.is_paused), orders: Number(r.orders ?? 0), sales_cents: Number(item_sales_cents ?? 0) + Number(offer_sales_cents ?? 0) })) });
});

promotionsRouter.get('/:id', async (req, res) => {
  const p = await loadPromotion(parse(Id, req.params.id));
  setEtag(res, p.updated_at);
  res.json(p);
});

/** "Customers pay $32.00 instead of $40.00 on 9 products" before saving (frontend 10.7) */
promotionsRouter.post('/preview', async (req, res) => {
  const p = parse(PromotionBase, req.body);
  checkPromotion(p);
  if (p.kind === 'order_amount') return res.json({ productCount: null, example: null });
  let q = db.selectFrom('products').select(['id', 'title', 'price_cents', 'category_id']).where('status', '=', 'published');
  if (p.target === 'products') q = q.where('id', 'in', p.productIds);
  if (p.target === 'categories') q = q.where('category_id', 'in', p.categoryIds);
  const rows = await q.orderBy('price_cents', 'desc').execute();
  const promo = { id: 0, kind: p.kind, value: p.value, minOrderCents: null, target: p.target, productIds: p.productIds, categoryIds: p.categoryIds, startsAt: p.startsAt, endsAt: p.endsAt ?? null, isPaused: false };
  const ex = rows[0];
  const priced = ex ? priceLine({ key: '0', productId: ex.id, categoryId: ex.category_id, qty: 1, unitPriceCents: ex.price_cents }, [promo]) : null;
  res.json({
    productCount: rows.length,
    example: ex && priced ? { title: ex.title, priceCents: priced.unitCents, originalPriceCents: ex.price_cents, sentence: `Customers pay ${formatMoney(priced.unitCents)} instead of ${formatMoney(ex.price_cents)} on ${ex.title}` } : null,
  });
});

promotionsRouter.post('/', async (req, res) => {
  const p = parse(PromotionBase, req.body);
  checkPromotion(p);
  const id = await withTx(async (trx) => {
    const r = await trx
      .insertInto('promotions')
      .values({ name: p.name, kind: p.kind, value: p.value, min_order_cents: p.minOrderCents ?? null, target: p.target, starts_at: p.startsAt, ends_at: p.endsAt ?? null, created_by_staff_id: req.staff!.id })
      .executeTakeFirstOrThrow();
    const pid = Number(r.insertId);
    await saveTargets(trx, pid, p);
    await logActivity(trx, actorFrom(req), 'promotion', pid, 'create', undefined, p);
    return pid;
  });
  cache.invalidate(TAGS.promotions);
  const out = await loadPromotion(id);
  setEtag(res, out.updated_at);
  res.status(201).json(out);
});

promotionsRouter.patch('/:id', async (req, res) => {
  const id = parse(Id, req.params.id);
  const patch = parse(patchOf(PromotionBase), req.body);
  await withTx(async (trx) => {
    const before = await trx.selectFrom('promotions').selectAll().where('id', '=', id).forUpdate().executeTakeFirst();
    if (!before) throw notFound('Promotion');
    checkIfMatch(req, before.updated_at);
    const [pp, pc] = await Promise.all([
      trx.selectFrom('promotion_products').select('product_id').where('promotion_id', '=', id).execute(),
      trx.selectFrom('promotion_categories').select('category_id').where('promotion_id', '=', id).execute(),
    ]);
    const merged = {
      name: patch.name ?? before.name,
      kind: patch.kind ?? before.kind,
      value: patch.value ?? before.value,
      minOrderCents: patch.minOrderCents !== undefined ? patch.minOrderCents : before.min_order_cents,
      target: patch.target ?? before.target,
      productIds: patch.productIds ?? pp.map((x) => x.product_id),
      categoryIds: patch.categoryIds ?? pc.map((x) => x.category_id),
      startsAt: patch.startsAt ?? before.starts_at,
      endsAt: patch.endsAt !== undefined ? patch.endsAt : before.ends_at,
    };
    checkPromotion(merged);
    await trx
      .updateTable('promotions')
      .set({ name: merged.name, kind: merged.kind, value: merged.value, min_order_cents: merged.minOrderCents ?? null, target: merged.target, starts_at: merged.startsAt, ends_at: merged.endsAt ?? null, updated_at: new Date() })
      .where('id', '=', id)
      .execute();
    await saveTargets(trx, id, merged);
    await logActivity(trx, actorFrom(req), 'promotion', id, 'update', before, patch);
  });
  cache.invalidate(TAGS.promotions);
  const out = await loadPromotion(id);
  setEtag(res, out.updated_at);
  res.json(out);
});

for (const action of ['pause', 'resume', 'end'] as const) {
  promotionsRouter.post(`/:id/${action}`, async (req, res) => {
    const id = parse(Id, req.params.id);
    await withTx(async (trx) => {
      const p = await trx.selectFrom('promotions').select(['id', 'starts_at', 'ends_at']).where('id', '=', id).forUpdate().executeTakeFirst();
      if (!p) throw notFound('Promotion');
      const now = new Date();
      if (action === 'end') {
        if (p.ends_at && p.ends_at <= now) throw conflict('This promotion has already ended.', 'already_ended');
        // a scheduled promotion that is ended before it starts simply never runs
        await trx.updateTable('promotions').set({ ends_at: p.starts_at > now ? new Date(p.starts_at.getTime() + 1) : now, updated_at: now }).where('id', '=', id).execute();
      } else {
        await trx.updateTable('promotions').set({ is_paused: action === 'pause' ? 1 : 0, updated_at: now }).where('id', '=', id).execute();
      }
      await logActivity(trx, actorFrom(req), 'promotion', id, action);
    });
    cache.invalidate(TAGS.promotions);
    res.json(await loadPromotion(id));
  });
}

/* ------------------------------ promo codes ------------------------------ */

const CodeBase = z.object({
  kind: z.enum(['percent', 'fixed', 'free_delivery']),
  value: z.number().int().min(0).default(0),
  minOrderCents: z.number().int().positive().nullable().optional(),
  appliesTo: z.enum(['order', 'categories']).default('order'),
  categoryIds: z.array(z.number().int().positive()).max(100).default([]),
  startsAt: z.coerce.date().nullable().optional(),
  expiresAt: z.coerce.date().nullable().optional(),
  maxUses: z.number().int().positive().nullable().optional(),
  maxUsesPerPhone: z.number().int().positive().nullable().optional(),
  phone: z.string().trim().max(30).nullable().optional(),
});

function checkCodeBody(c: z.infer<typeof CodeBase>) {
  if (c.kind === 'percent' && (c.value < 1 || c.value > 100)) throw unprocessable('bad_value', 'A percentage must be between 1 and 100.');
  if (c.kind === 'fixed' && c.value < 1) throw unprocessable('bad_value', 'Enter the amount off.');
  if (c.appliesTo === 'categories' && !c.categoryIds.length) throw unprocessable('targets_required', 'Choose at least one category.');
  if (c.startsAt && c.expiresAt && c.expiresAt <= c.startsAt) throw unprocessable('bad_window', 'The expiry must be after the start.');
}

async function insertCode(trx: Tx, code: string, c: z.infer<typeof CodeBase>, staffId: number, phone: string | null) {
  const r = await trx
    .insertInto('promo_codes')
    .values({
      code,
      kind: c.kind,
      value: c.kind === 'free_delivery' ? 0 : c.value,
      min_order_cents: c.minOrderCents ?? null,
      applies_to: c.appliesTo,
      starts_at: c.startsAt ?? null,
      expires_at: c.expiresAt ?? null,
      max_uses: c.maxUses ?? null,
      max_uses_per_phone: c.maxUsesPerPhone ?? null,
      phone,
      source: 'manual',
      created_by_staff_id: staffId,
    })
    .executeTakeFirstOrThrow();
  const id = Number(r.insertId);
  if (c.appliesTo === 'categories') await trx.insertInto('promo_code_categories').values(c.categoryIds.map((category_id) => ({ code_id: id, category_id }))).execute();
  return id;
}

export const codesRouter = Router();
codesRouter.use(requireArea('codes_loyalty'));

codesRouter.get('/', async (req, res) => {
  const f = parse(
    z.object({
      q: z.string().trim().max(40).optional(),
      status: z.enum(['active', 'disabled', 'expired']).optional(),
      source: z.enum(['manual', 'loyalty', 'campaign', 'welcome']).optional(),
      sent: z.enum(['true', 'false']).optional(),
      cursor: z.string().max(200).optional(),
      limit: z.coerce.number().int().min(1).max(500).default(50),
    }),
    req.query,
  );
  let q = db
    .selectFrom('promo_codes as pc')
    .leftJoin('customers as c', 'c.id', 'pc.customer_id')
    .select(['pc.id', 'pc.code', 'pc.kind', 'pc.value', 'pc.min_order_cents', 'pc.used_count', 'pc.max_uses', 'pc.expires_at', 'pc.phone', 'pc.source', 'pc.status', 'pc.sent_at', 'pc.created_at', 'c.name as customer_name'])
    .orderBy('pc.id', 'desc')
    .limit(f.limit + 1);
  if (f.q) q = q.where('pc.code', 'like', `%${f.q.toUpperCase()}%`);
  if (f.status) q = q.where('pc.status', '=', f.status);
  if (f.source) q = q.where('pc.source', '=', f.source);
  if (f.sent === 'false') q = q.where('pc.sent_at', 'is', null).where('pc.phone', 'is not', null);
  if (f.sent === 'true') q = q.where('pc.sent_at', 'is not', null);
  const cur = decodeCursor<{ id: number }>(f.cursor);
  if (cur) q = q.where('pc.id', '<', cur.id);
  const rows = await q.execute();
  const more = rows.length > f.limit;
  const items = rows.slice(0, f.limit);
  res.json({ items, nextCursor: more ? encodeCursor({ id: items[items.length - 1]!.id }) : null });
});

codesRouter.post('/', async (req, res) => {
  const b = parse(CodeBase.extend({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{4,40}$/, 'Use 4-40 letters, digits or dashes.').optional() }), req.body);
  checkCodeBody(b);
  const s = await getSettings();
  const phone = b.phone ? normalizePhone(b.phone, s.store.defaultCountryCode) : null;
  if (b.phone && !phone) throw unprocessable('bad_phone', 'Enter a valid mobile number.');
  const code = b.code ?? `ADL-${promoCodeSuffix(6)}`;
  try {
    const id = await withTx(async (trx) => {
      const nid = await insertCode(trx, code, b, req.staff!.id, phone);
      await logActivity(trx, actorFrom(req), 'promo_code', nid, 'create', undefined, { ...b, code });
      return nid;
    });
    res.status(201).json(await db.selectFrom('promo_codes').selectAll().where('id', '=', id).executeTakeFirstOrThrow());
  } catch (e) {
    if (isDuplicateKey(e, 'uq_promo_codes_code')) throw conflict('This code already exists.', 'code_taken');
    throw e;
  }
});

codesRouter.post('/bulk', async (req, res) => {
  const b = parse(CodeBase.extend({ prefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,12}$/), count: z.number().int().min(1).max(500) }), req.body);
  checkCodeBody(b);
  const codes = await withTx(async (trx) => {
    const made: string[] = [];
    while (made.length < b.count) {
      const code = `${b.prefix}-${promoCodeSuffix(6)}`;
      try {
        await insertCode(trx, code, b, req.staff!.id, null);
        made.push(code);
      } catch (e) {
        if (!isDuplicateKey(e, 'uq_promo_codes_code')) throw e;
      }
    }
    await logActivity(trx, actorFrom(req), 'promo_code', null, 'bulk_create', undefined, { prefix: b.prefix, count: b.count });
    return made;
  });
  res.status(201).json({ codes, csv: ['code', ...codes].join('\n') });
});

codesRouter.patch('/:id', async (req, res) => {
  const id = parse(Id, req.params.id);
  const b = parse(z.object({ status: z.enum(['active', 'disabled']).optional(), expiresAt: z.coerce.date().nullable().optional() }), req.body);
  const set: Record<string, unknown> = { updated_at: new Date() };
  if (b.status) set.status = b.status;
  if (b.expiresAt !== undefined) set.expires_at = b.expiresAt;
  const r = await db.updateTable('promo_codes').set(set).where('id', '=', id).executeTakeFirst();
  if (!Number(r.numUpdatedRows)) throw notFound('Code');
  await logActivity(db, actorFrom(req), 'promo_code', id, 'update', undefined, b);
  res.json(await db.selectFrom('promo_codes').selectAll().where('id', '=', id).executeTakeFirstOrThrow());
});

/** WhatsApp message for a personal code; opening it marks the code as sent (LO-06). */
codesRouter.post('/:id/send', async (req, res) => {
  const id = parse(Id, req.params.id);
  const c = await db
    .selectFrom('promo_codes as pc')
    .leftJoin('customers as cu', 'cu.id', 'pc.customer_id')
    .select(['pc.id', 'pc.code', 'pc.kind', 'pc.value', 'pc.expires_at', 'pc.phone', 'pc.source', 'cu.name'])
    .where('pc.id', '=', id)
    .executeTakeFirst();
  if (!c) throw notFound('Code');
  if (!c.phone) throw unprocessable('not_personal', 'Only personal codes can be sent to a customer.');
  const s = await getSettings();
  const discount = c.kind === 'percent' ? `${c.value}%` : c.kind === 'fixed' ? formatMoney(c.value) : 'free delivery';
  const template = c.source === 'campaign' ? s.templates.campaignCode : s.templates.loyaltyCode;
  const message = fillTemplate(template, {
    name: (c.name ?? '').split(' ')[0] ?? '',
    code: c.code,
    discount,
    expiry: c.expires_at ? c.expires_at.toISOString().slice(0, 10) : 'no expiry',
  });
  await db.updateTable('promo_codes').set({ sent_at: new Date() }).where('id', '=', id).execute();
  res.json({ url: whatsappLink(c.phone, message), message });
});

/* --------------------------- loyalty and campaigns ------------------------ */

const RuleBody = z.object({
  name: z.string().trim().min(1).max(120),
  kind: z.enum(['next_order', 'milestone']),
  orderNumber: z.number().int().min(1).max(1000).nullable().optional(),
  rewardKind: z.enum(['percent', 'fixed', 'free_delivery']),
  rewardValue: z.number().int().min(0).default(0),
  minOrderCents: z.number().int().positive().nullable().optional(),
  validDays: z.number().int().min(1).max(365).default(30),
  isActive: z.boolean().default(true),
});

export const loyaltyRouter = Router();
loyaltyRouter.use(requireArea('codes_loyalty'));

loyaltyRouter.get('/rules', async (_req, res) => {
  const rows = await db.selectFrom('loyalty_rules').selectAll().orderBy('kind').orderBy('order_number').execute();
  res.json({ items: rows.map((r) => ({ ...r, is_active: Boolean(r.is_active) })) });
});

function ruleValues(b: z.infer<typeof RuleBody>) {
  if (b.kind === 'milestone' && !b.orderNumber) throw unprocessable('order_number_required', 'Set on which delivered order the reward is given.');
  if (b.rewardKind === 'percent' && (b.rewardValue < 1 || b.rewardValue > 100)) throw unprocessable('bad_value', 'A percentage must be between 1 and 100.');
  if (b.rewardKind === 'fixed' && b.rewardValue < 1) throw unprocessable('bad_value', 'Enter the amount off.');
  return {
    name: b.name,
    kind: b.kind,
    order_number: b.kind === 'milestone' ? (b.orderNumber ?? null) : null,
    reward_kind: b.rewardKind,
    reward_value: b.rewardKind === 'free_delivery' ? 0 : b.rewardValue,
    min_order_cents: b.minOrderCents ?? null,
    valid_days: b.validDays,
    is_active: b.isActive ? 1 : 0,
  };
}

loyaltyRouter.post('/rules', async (req, res) => {
  const b = parse(RuleBody, req.body);
  const r = await db.insertInto('loyalty_rules').values(ruleValues(b)).executeTakeFirstOrThrow();
  await logActivity(db, actorFrom(req), 'loyalty_rule', Number(r.insertId), 'create', undefined, b);
  res.status(201).json(await db.selectFrom('loyalty_rules').selectAll().where('id', '=', Number(r.insertId)).executeTakeFirstOrThrow());
});

loyaltyRouter.put('/rules/:id', async (req, res) => {
  const id = parse(Id, req.params.id);
  const b = parse(RuleBody, req.body);
  const r = await db.updateTable('loyalty_rules').set({ ...ruleValues(b), updated_at: new Date() }).where('id', '=', id).executeTakeFirst();
  if (!Number(r.numUpdatedRows)) throw notFound('Rule');
  await logActivity(db, actorFrom(req), 'loyalty_rule', id, 'update', undefined, b);
  res.json(await db.selectFrom('loyalty_rules').selectAll().where('id', '=', id).executeTakeFirstOrThrow());
});

const CampaignFilter = z.object({
  minDeliveredOrders: z.number().int().min(0).max(1000).default(0),
  minSpentCents: z.number().int().min(0).default(0),
  inactiveDays: z.number().int().min(1).max(3650).optional(),
  areaId: z.number().int().positive().optional(),
});

function segment(eb: ExpressionBuilder<DB, 'customers'>, f: z.infer<typeof CampaignFilter>) {
  const conds = [eb('customers.is_blocked', '=', 0), eb('customers.delivered_count', '>=', f.minDeliveredOrders), eb('customers.total_spent_cents', '>=', f.minSpentCents)];
  if (f.inactiveDays) conds.push(eb('customers.last_order_at', '<', new Date(Date.now() - f.inactiveDays * 86400_000)));
  if (f.areaId) {
    conds.push(eb.exists(eb.selectFrom('customer_addresses as ca').select('ca.id').whereRef('ca.customer_id', '=', 'customers.id').where('ca.area_id', '=', f.areaId!)));
  }
  return eb.and(conds);
}

loyaltyRouter.post('/campaigns/preview', async (req, res) => {
  const f = parse(CampaignFilter, req.body?.filter ?? req.body);
  const r = await db.selectFrom('customers').select((eb) => eb.fn.countAll<number>().as('n')).where((eb) => segment(eb, f)).executeTakeFirstOrThrow();
  res.json({ customers: Number(r.n) });
});

loyaltyRouter.get('/campaigns', async (_req, res) => {
  res.json({ items: await db.selectFrom('campaigns').selectAll().orderBy('id', 'desc').execute() });
});

loyaltyRouter.post('/campaigns', async (req, res) => {
  const b = parse(
    z.object({
      name: z.string().trim().min(1).max(120),
      filter: CampaignFilter,
      rewardKind: z.enum(['percent', 'fixed', 'free_delivery']),
      rewardValue: z.number().int().min(0).default(0),
      minOrderCents: z.number().int().positive().nullable().optional(),
      validDays: z.number().int().min(1).max(365).default(30),
    }),
    req.body,
  );
  ruleValues({ name: b.name, kind: 'next_order', rewardKind: b.rewardKind, rewardValue: b.rewardValue, validDays: b.validDays, isActive: true });
  const c = await db
    .insertInto('campaigns')
    .values({ name: b.name, filter_json: JSON.stringify(b.filter), reward_kind: b.rewardKind, reward_value: b.rewardValue, min_order_cents: b.minOrderCents ?? null, valid_days: b.validDays, created_by_staff_id: req.staff!.id })
    .executeTakeFirstOrThrow();
  const campaignId = Number(c.insertId);
  // issue in batches of 500 customers per transaction (TRD section 13)
  let issued = 0;
  let afterId = 0;
  for (;;) {
    const batch = await db.selectFrom('customers').select(['id', 'phone']).where((eb) => segment(eb, b.filter)).where('id', '>', afterId).orderBy('id').limit(500).execute();
    if (!batch.length) break;
    await withTx(async (trx) => {
      for (const cu of batch) {
        const code = await insertPersonalCode(trx, {
          prefix: 'GIFT',
          kind: b.rewardKind,
          value: b.rewardValue,
          minOrderCents: b.minOrderCents ?? null,
          validDays: b.validDays,
          phone: cu.phone,
          customerId: cu.id,
          source: 'campaign',
          campaignId,
          createdBy: req.staff!.id,
        });
        if (code) issued++;
      }
    });
    afterId = batch[batch.length - 1]!.id;
  }
  await db.updateTable('campaigns').set({ issued_count: issued }).where('id', '=', campaignId).execute();
  await logActivity(db, actorFrom(req), 'campaign', campaignId, 'create', undefined, { ...b, issued });
  res.status(201).json(await db.selectFrom('campaigns').selectAll().where('id', '=', campaignId).executeTakeFirstOrThrow());
});

export { isPromotionRunning };
