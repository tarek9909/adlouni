import { isPromotionRunning, priceLine } from '@adlouni/pricing';
import { Router } from 'express';
import { sql } from 'kysely';
import { z } from 'zod';
import { db, isDuplicateKey, withTx, type Tx } from '../db/index.ts';
import { actorFrom, logActivity } from '../lib/audit.ts';
import { cache, TAGS } from '../lib/cache.ts';
import { effectiveStatus, withEffectiveStatus } from '../lib/code-status.ts';
import { COUNTED_STATUSES } from '../lib/order-status.ts';
import { checkIfMatch, setEtag } from '../lib/etag.ts';
import { conflict, notFound, parse, patchOf, unprocessable } from '../lib/errors.ts';
import { emailTarget, sendCustomerEmail } from '../lib/customer-email.ts';
import { whatsappLink } from '../lib/notify.ts';
import { fillTemplate, getSettings } from '../lib/settings.ts';
import { decodeCursor, encodeCursor, formatMoney, normalizePhone, promoCodeSuffix } from '../lib/util.ts';
import { requireArea } from '../middleware/core.ts';
import { codeEmail } from '../services/campaigns.ts';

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
  const rows = await db.selectFrom('promotions').selectAll().select(statusExpr.as('status')).orderBy('starts_at', 'desc').execute();
  // Orders and sales each promotion drove: the discounted items of an item promotion, or the
  // goods (after the offer, without delivery) of every order an order offer applied to. Two
  // grouped queries for all promotions (they were three subqueries per promotion, one of which
  // scanned every order). An order is never counted twice: item discounts and order offers are
  // different kinds of promotion, and an order is priced once.
  const ids = rows.map((r) => r.id);
  const [items, offers, itemBack, offerBack] = ids.length
    ? await Promise.all([
        db
          .selectFrom('order_items as i')
          .innerJoin('orders as o', 'o.id', 'i.order_id')
          .select(['i.promotion_id as pid', sql<number>`COUNT(DISTINCT i.order_id)`.as('n'), sql<number>`COALESCE(SUM(i.line_total_cents), 0)`.as('s')])
          .where('i.promotion_id', 'in', ids)
          .where('o.status', 'in', [...COUNTED_STATUSES])
          .groupBy('i.promotion_id')
          .execute(),
        db
          .selectFrom('orders as o')
          .select(['o.order_offer_id as pid', sql<number>`COUNT(*)`.as('n'), sql<number>`COALESCE(SUM(o.subtotal_cents - o.order_offer_cents), 0)`.as('s')])
          .where('o.order_offer_id', 'in', ids)
          .where('o.status', 'in', [...COUNTED_STATUSES])
          .groupBy('o.order_offer_id')
          .execute(),
        // what customers sent back comes off the sales
        db
          .selectFrom('return_items as ri')
          .innerJoin('returns as r', 'r.id', 'ri.return_id')
          .innerJoin('order_items as i', 'i.id', 'ri.order_item_id')
          .select(['i.promotion_id as pid', sql<number>`COALESCE(SUM(ri.line_cents), 0)`.as('s')])
          .where('r.kind', '=', 'return')
          .where('i.promotion_id', 'in', ids)
          .groupBy('i.promotion_id')
          .execute(),
        db
          .selectFrom('return_items as ri')
          .innerJoin('returns as r', 'r.id', 'ri.return_id')
          .innerJoin('orders as o', 'o.id', 'r.order_id')
          .select(['o.order_offer_id as pid', sql<number>`COALESCE(SUM(ri.refund_cents), 0)`.as('s')])
          .where('r.kind', '=', 'return')
          .where('o.order_offer_id', 'in', ids)
          .groupBy('o.order_offer_id')
          .execute(),
      ])
    : [[], [], [], []];
  const byItem = new Map(items.map((x) => [x.pid, x]));
  const byOffer = new Map(offers.map((x) => [x.pid, x]));
  const backOf = new Map([...itemBack, ...offerBack].map((x) => [x.pid, Number(x.s)]));
  res.json({
    items: rows.map((r) => ({
      ...r,
      is_paused: Boolean(r.is_paused),
      orders: Number(byItem.get(r.id)?.n ?? 0) + Number(byOffer.get(r.id)?.n ?? 0),
      sales_cents: Number(byItem.get(r.id)?.s ?? 0) + Number(byOffer.get(r.id)?.s ?? 0) - (backOf.get(r.id) ?? 0),
    })),
  });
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
  // products the offer would give away: priced at zero once the offer is taken off
  const free = rows.filter((r) => priceLine({ key: '0', productId: r.id, categoryId: r.category_id, qty: 1, unitPriceCents: r.price_cents }, [promo]).unitCents <= 0);
  const cheapest = rows.length ? rows[rows.length - 1]! : null; // rows are sorted by price, dearest first
  res.json({
    productCount: rows.length,
    example: ex && priced ? { title: ex.title, priceCents: priced.unitCents, originalPriceCents: ex.price_cents, sentence: `Customers pay ${formatMoney(priced.unitCents)} instead of ${formatMoney(ex.price_cents)} on ${ex.title}` } : null,
    freeCount: free.length,
    freeProducts: free.slice(0, 5).map((r) => r.title),
    cheapest: cheapest ? { title: cheapest.title, priceCents: cheapest.price_cents } : null,
    warning: await freeItemsWarning(p),
  });
});

/**
 * An amount off each item that is as large as the cheapest product in the target (or 100% off)
 * gives those products away. Saving is allowed (it can be on purpose); the answer carries a
 * warning the dashboard shows.
 */
async function freeItemsWarning(p: { kind: string; value: number; target: string; productIds: number[]; categoryIds: number[] }): Promise<string | null> {
  if (p.kind === 'order_amount') return null;
  if (p.kind === 'percent' && p.value < 100) return null;
  let q = db.selectFrom('products').select(['title', 'price_cents']).where('status', '=', 'published');
  if (p.target === 'products') q = q.where('id', 'in', p.productIds);
  if (p.target === 'categories') q = q.where('category_id', 'in', p.categoryIds);
  const rows = await q.orderBy('price_cents').execute();
  const cheapest = rows[0];
  if (!cheapest) return null;
  if (p.kind === 'percent') return `100% off makes ${rows.length === 1 ? cheapest.title : `${rows.length} products`} free.`;
  if (p.value < cheapest.price_cents) return null;
  const n = rows.filter((r) => p.value >= r.price_cents).length;
  return `${formatMoney(p.value)} off each item is as much as the cheapest product (${cheapest.title}, ${formatMoney(cheapest.price_cents)}): ${n === 1 ? 'it' : `${n} products`} would be free.`;
}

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
  res.status(201).json({ ...out, warning: await freeItemsWarning(p) });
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
  res.json({ ...out, warning: await freeItemsWarning({ kind: out.kind, value: out.value, target: out.target, productIds: out.products.map((x) => x.id), categoryIds: out.categories.map((x) => x.id) }) });
});

for (const action of ['pause', 'resume', 'end'] as const) {
  promotionsRouter.post(`/:id/${action}`, async (req, res) => {
    const id = parse(Id, req.params.id);
    await withTx(async (trx) => {
      const p = await trx.selectFrom('promotions').select(['id', 'starts_at', 'ends_at']).where('id', '=', id).forUpdate().executeTakeFirst();
      if (!p) throw notFound('Promotion');
      const now = new Date();
      // an ended promotion stays ended: pausing or resuming it used to answer "ok" and change nothing
      if (p.ends_at && p.ends_at <= now) throw conflict(action === 'end' ? 'This promotion has already ended.' : `This promotion has ended, so it cannot be ${action === 'pause' ? 'paused' : 'resumed'}. Create a new one instead.`, 'already_ended');
      if (action === 'end') {
        // a scheduled promotion that is ended before it starts simply never runs
        // the earlier of the app's and the database's clock, so both see it as ended at once (the status
        // shown is worked out by the database; a database clock 49 ms behind showed "running")
        await trx.updateTable('promotions').set({ ends_at: p.starts_at > now ? new Date(p.starts_at.getTime() + 1) : sql<Date>`LEAST(NOW(3), ${now})`, updated_at: now }).where('id', '=', id).execute();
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
  // free delivery has nothing to take a percentage or an amount off, so a category choice means nothing: it is ignored
  if (c.kind !== 'free_delivery' && c.appliesTo === 'categories' && !c.categoryIds.length) throw unprocessable('targets_required', 'Choose at least one category.');
  if (c.startsAt && c.expiresAt && c.expiresAt <= c.startsAt) throw unprocessable('bad_window', 'The expiry must be after the start.');
}

const codeRow = (code: string, c: z.infer<typeof CodeBase>, staffId: number, phone: string | null) => ({
  code,
  kind: c.kind,
  value: c.kind === 'free_delivery' ? 0 : c.value,
  min_order_cents: c.minOrderCents ?? null,
  applies_to: c.kind === 'free_delivery' ? ('order' as const) : c.appliesTo,
  starts_at: c.startsAt ?? null,
  expires_at: c.expiresAt ?? null,
  max_uses: c.maxUses ?? null,
  max_uses_per_phone: c.maxUsesPerPhone ?? null,
  phone,
  source: 'manual' as const,
  created_by_staff_id: staffId,
});

async function insertCode(trx: Tx, code: string, c: z.infer<typeof CodeBase>, staffId: number, phone: string | null) {
  const r = await trx.insertInto('promo_codes').values(codeRow(code, c, staffId, phone)).executeTakeFirstOrThrow();
  const id = Number(r.insertId);
  if (c.kind !== 'free_delivery' && c.appliesTo === 'categories') await trx.insertInto('promo_code_categories').values(c.categoryIds.map((category_id) => ({ code_id: id, category_id }))).execute();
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
    .select(['pc.id', 'pc.code', 'pc.kind', 'pc.value', 'pc.min_order_cents', 'pc.used_count', 'pc.max_uses', 'pc.expires_at', 'pc.phone', 'pc.source', 'pc.status', 'pc.sent_at', 'pc.created_at', 'c.name as customer_name', 'c.email as customer_email', 'c.email_opt_out_at'])
    .orderBy('pc.id', 'desc')
    .limit(f.limit + 1);
  if (f.q) q = q.where('pc.code', 'like', `%${f.q.toUpperCase()}%`);
  // a code past its expiry is expired at once, not only after the expiry job has run
  if (f.status === 'expired') q = q.where((eb) => eb.or([eb('pc.status', '=', 'expired'), eb.and([eb('pc.status', '=', 'active'), eb('pc.expires_at', '<=', new Date())])]));
  else if (f.status === 'active') q = q.where('pc.status', '=', 'active').where((eb) => eb.or([eb('pc.expires_at', 'is', null), eb('pc.expires_at', '>', new Date())]));
  else if (f.status) q = q.where('pc.status', '=', f.status);
  if (f.source) q = q.where('pc.source', '=', f.source);
  if (f.sent === 'false') q = q.where('pc.sent_at', 'is', null).where('pc.phone', 'is not', null);
  if (f.sent === 'true') q = q.where('pc.sent_at', 'is not', null);
  const cur = decodeCursor<{ id: number }>(f.cursor);
  if (cur) q = q.where('pc.id', '<', cur.id);
  const rows = await q.execute();
  const more = rows.length > f.limit;
  const now = new Date();
  const items = rows.slice(0, f.limit).map((r) => withEffectiveStatus(r, now));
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
    res.status(201).json(withEffectiveStatus(await db.selectFrom('promo_codes').selectAll().where('id', '=', id).executeTakeFirstOrThrow()));
  } catch (e) {
    if (isDuplicateKey(e, 'uq_promo_codes_code')) throw conflict('This code already exists.', 'code_taken');
    throw e;
  }
});

codesRouter.post('/bulk', async (req, res) => {
  const b = parse(CodeBase.extend({ prefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,12}$/), count: z.number().int().min(1).max(500) }), req.body);
  checkCodeBody(b);
  const codes = await withTx(async (trx) => {
    // all codes in one INSERT (it was one per code); a clash of random suffixes refuses the
    // statement, which then runs again with new codes
    let made: string[] = [];
    for (let attempt = 0; !made.length; attempt++) {
      const batch = new Set<string>();
      while (batch.size < b.count) batch.add(`${b.prefix}-${promoCodeSuffix(6)}`);
      try {
        await trx.insertInto('promo_codes').values([...batch].map((code) => codeRow(code, b, req.staff!.id, null))).execute();
        made = [...batch];
      } catch (e) {
        if (attempt >= 5 || !isDuplicateKey(e, 'uq_promo_codes_code')) throw e;
      }
    }
    if (b.kind !== 'free_delivery' && b.appliesTo === 'categories') {
      const ids = await trx.selectFrom('promo_codes').select('id').where('code', 'in', made).execute();
      await trx.insertInto('promo_code_categories').values(ids.flatMap((r) => b.categoryIds.map((category_id) => ({ code_id: r.id, category_id })))).execute();
    }
    await logActivity(trx, actorFrom(req), 'promo_code', null, 'bulk_create', undefined, { prefix: b.prefix, count: b.count });
    return made;
  });
  res.status(201).json({ codes, csv: ['code', ...codes].join('\n') });
});

codesRouter.patch('/:id', async (req, res) => {
  const id = parse(Id, req.params.id);
  const b = parse(z.object({ status: z.enum(['active', 'disabled']).optional(), expiresAt: z.coerce.date().nullable().optional() }), req.body);
  const before = await db.selectFrom('promo_codes').select(['status', 'expires_at']).where('id', '=', id).executeTakeFirst();
  if (!before) throw notFound('Code');
  const set: Record<string, unknown> = { updated_at: new Date() };
  if (b.status) set.status = b.status;
  if (b.expiresAt !== undefined) set.expires_at = b.expiresAt;
  // Extending an expired code brings it back: a new expiry in the future makes it active again
  // (a code staff disabled stays disabled until they enable it).
  if (b.expiresAt && b.expiresAt > new Date() && before.status === 'expired' && !b.status) set.status = 'active';
  await db.updateTable('promo_codes').set(set).where('id', '=', id).execute();
  await logActivity(db, actorFrom(req), 'promo_code', id, 'update', before, b);
  res.json(withEffectiveStatus(await db.selectFrom('promo_codes').selectAll().where('id', '=', id).executeTakeFirstOrThrow()));
});

/** WhatsApp message for a personal code; opening it marks the code as sent (LO-06). */
codesRouter.post('/:id/send', async (req, res) => {
  const id = parse(Id, req.params.id);
  const c = await db
    .selectFrom('promo_codes as pc')
    .leftJoin('customers as cu', 'cu.id', 'pc.customer_id')
    .select(['pc.id', 'pc.code', 'pc.kind', 'pc.value', 'pc.expires_at', 'pc.phone', 'pc.source', 'pc.status', 'cu.name'])
    .where('pc.id', '=', id)
    .executeTakeFirst();
  if (!c) throw notFound('Code');
  if (!c.phone) throw unprocessable('not_personal', 'Only personal codes can be sent to a customer.');
  const state = effectiveStatus(c);
  if (state === 'expired') throw unprocessable('code_expired', 'This code has expired. Extend it before sending it.');
  if (state !== 'active') throw unprocessable('code_inactive', 'This code is disabled. Enable it before sending it.');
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
  await logActivity(db, actorFrom(req), 'promo_code', id, 'whatsapp_sent', undefined, { phone: c.phone });
  res.json({ url: whatsappLink(c.phone, message), message });
});

/** Emails a personal code to its customer (an offer: not to customers who unsubscribed) and marks it as sent. */
codesRouter.post('/:id/email', async (req, res) => {
  const id = parse(Id, req.params.id);
  const c = await db.selectFrom('promo_codes').select(['id', 'code', 'kind', 'value', 'expires_at', 'phone', 'source', 'status', 'customer_id']).where('id', '=', id).executeTakeFirst();
  if (!c) throw notFound('Code');
  if (!c.phone) throw unprocessable('not_personal', 'Only personal codes can be sent to a customer.');
  if (effectiveStatus(c) === 'expired') throw unprocessable('code_expired', 'This code has expired. Extend it before sending it.');
  if (c.status !== 'active') throw unprocessable('code_inactive', 'This code is disabled. Enable it before sending it.');
  // the code's customer, or (for codes made by hand for a phone) the customer with that phone
  const who = db.selectFrom('customers').select(['id', 'name', 'email', 'email_opt_out_at']);
  const cu = await (c.customer_id ? who.where('id', '=', c.customer_id) : who.where('phone', '=', c.phone)).executeTakeFirst();
  const to = emailTarget(cu, true);
  const s = await getSettings();
  const mail = codeEmail(s, c.source === 'campaign' ? s.templates.campaignCode : s.templates.loyaltyCode, { customerId: cu!.id, name: cu!.name, code: c.code, kind: c.kind, value: c.value, expiresAt: c.expires_at });
  await sendCustomerEmail(to, mail);
  await db.updateTable('promo_codes').set({ sent_at: new Date() }).where('id', '=', id).execute();
  await logActivity(db, actorFrom(req), 'promo_code', id, 'email_sent', undefined, { to });
  res.json({ to, subject: mail.subject, message: mail.text });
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
  const row = await db.selectFrom('loyalty_rules').selectAll().where('id', '=', Number(r.insertId)).executeTakeFirstOrThrow();
  res.status(201).json({ ...row, is_active: Boolean(row.is_active) });
});

loyaltyRouter.put('/rules/:id', async (req, res) => {
  const id = parse(Id, req.params.id);
  const b = parse(RuleBody, req.body);
  const before = await db.selectFrom('loyalty_rules').selectAll().where('id', '=', id).executeTakeFirst();
  if (!before) throw notFound('Rule');
  await db.updateTable('loyalty_rules').set({ ...ruleValues(b), updated_at: new Date() }).where('id', '=', id).execute();
  await logActivity(db, actorFrom(req), 'loyalty_rule', id, 'update', { ...before, is_active: Boolean(before.is_active) }, b);
  const row = await db.selectFrom('loyalty_rules').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
  res.json({ ...row, is_active: Boolean(row.is_active) });
});

/* Campaigns moved to modules/campaigns.ts (they run in the background and send by email). */

export { isPromotionRunning };
