import { checkAddress, OptionalAddressParts } from '../lib/address.ts';
import { Router } from 'express';
import { sql } from 'kysely';
import { z } from 'zod';
import { config } from '../config.ts';
import { db, withTx } from '../db/index.ts';
import { actorFrom, logActivity } from '../lib/audit.ts';
import { setEtag } from '../lib/etag.ts';
import { notFound, parse, preconditionFailed } from '../lib/errors.ts';
import { customerEmail, emailTarget, sendCustomerEmail } from '../lib/customer-email.ts';
import { whatsappLink } from '../lib/notify.ts';
import { fillTemplate, getSettings } from '../lib/settings.ts';
import { withEffectiveStatus } from '../lib/code-status.ts';
import { decodeCursor, encodeCursor, formatMoney } from '../lib/util.ts';
import { requireArea, requirePermission } from '../middleware/core.ts';
import { linePhotos } from '../services/linePhotos.ts';
import { changeStatus, editOrder, recordReturn, TRANSITIONS, type OrderStatus } from '../services/orders.ts';

const Id = z.coerce.number().int().positive();
const STATUSES = ['new', 'confirmed', 'shipped', 'delivered', 'cancelled', 'refused', 'returned'] as const;

function expectedVersion(header: string | undefined): Date | undefined {
  if (!header || header === '*') return undefined;
  const m = /^W\/"(\d+)"$/.exec(header.trim());
  if (!m) throw preconditionFailed();
  return new Date(Number(m[1]));
}

export const ordersRouter = Router();
ordersRouter.use(requireArea('orders'));

/** Cheap count for the New badge, polled every 30 s by the dashboard (frontend plan section 12). */
ordersRouter.get('/count', async (req, res) => {
  const { status } = parse(z.object({ status: z.enum(STATUSES).default('new') }), req.query);
  const r = await db.selectFrom('orders').select((eb) => eb.fn.countAll<number>().as('n')).where('status', '=', status).executeTakeFirstOrThrow();
  res.set('Cache-Control', 'no-store').json({ status, count: Number(r.n) });
});

ordersRouter.get('/counts', async (_req, res) => {
  const rows = await db.selectFrom('orders').select(['status', (eb) => eb.fn.countAll<number>().as('n')]).groupBy('status').execute();
  res.json(Object.fromEntries(STATUSES.map((s) => [s, Number(rows.find((r) => r.status === s)?.n ?? 0)])));
});

const ListQuery = z.object({
  /** one status, or several separated by commas (the board's Closed column) */
  status: z
    .string()
    .transform((v) => v.split(',').filter(Boolean))
    .pipe(z.array(z.enum(STATUSES)).min(1).max(STATUSES.length))
    .optional(),
  q: z.string().trim().max(100).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

ordersRouter.get('/', async (req, res) => {
  const f = parse(ListQuery, req.query);
  let q = db
    .selectFrom('orders as o')
    .select(['o.id', 'o.number', 'o.name', 'o.phone', 'o.status', 'o.total_cents', 'o.placed_at', 'o.updated_at'])
    .select((eb) => eb.selectFrom('order_items as i').select((e) => e.fn.sum<number>('i.qty').as('n')).whereRef('i.order_id', '=', 'o.id').as('item_count'))
    .orderBy('o.placed_at', 'desc')
    .orderBy('o.id', 'desc')
    .limit(f.limit + 1);
  if (f.status) q = q.where('o.status', 'in', f.status);
  if (f.from) q = q.where('o.placed_at', '>=', f.from);
  if (f.to) q = q.where('o.placed_at', '<', f.to);
  if (f.q) {
    const term = f.q;
    const digits = term.replace(/\D/g, '');
    q = q.where((eb) =>
      eb.or([
        eb('o.number', '=', term.toUpperCase()),
        eb('o.number', '=', `ADL-${digits}`),
        eb('o.name', 'like', `%${term}%`),
        ...(digits.length >= 4 ? [eb('o.phone', 'like', `%${digits}%`)] : []),
      ]),
    );
  }
  const cur = decodeCursor<{ at: string; id: number }>(f.cursor);
  if (cur) {
    const at = new Date(cur.at);
    q = q.where((eb) => eb.or([eb('o.placed_at', '<', at), eb.and([eb('o.placed_at', '=', at), eb('o.id', '<', cur.id)])]));
  }
  const rows = await q.execute();
  const more = rows.length > f.limit;
  const page = rows.slice(0, f.limit);
  // up to four line photos per order, for the board's cards
  const lines = page.length
    ? await db.selectFrom('order_items').select(['order_id', 'product_id', 'colour_id']).where('order_id', 'in', page.map((r) => r.id)).orderBy('id').execute()
    : [];
  const photoOf = await linePhotos(lines);
  const items = page.map((r) => ({
    ...r,
    item_count: Number(r.item_count ?? 0),
    thumbs: [...new Set(lines.filter((l) => l.order_id === r.id).map(photoOf).filter((u): u is string => !!u))].slice(0, 4),
  }));
  const last = items[items.length - 1];
  res.json({ items, nextCursor: more && last ? encodeCursor({ at: last.placed_at.toISOString(), id: last.id }) : null });
});

async function loadOrder(id: number) {
  const o = await db
    .selectFrom('orders as o')
    .innerJoin('delivery_areas as a', 'a.id', 'o.area_id')
    .leftJoin('promo_codes as pc', 'pc.id', 'o.code_id')
    .selectAll('o')
    .select(['a.name as area_name', 'pc.code as code'])
    .where('o.id', '=', id)
    .executeTakeFirst();
  if (!o) throw notFound('Order');
  const [items, history, customer, rewards, returns] = await Promise.all([
    db.selectFrom('order_items').selectAll().where('order_id', '=', id).orderBy('id').execute(),
    db
      .selectFrom('order_status_history as h')
      .leftJoin('staff as s', 's.id', 'h.actor_staff_id')
      .select(['h.from_status', 'h.to_status', 'h.reason', 'h.actor_type', 's.name as actor_name', 'h.created_at'])
      .where('h.order_id', '=', id)
      .orderBy('h.id')
      .execute(),
    db.selectFrom('customers').select(['id', 'name', 'phone', 'email', 'email_opt_out_at', 'order_count', 'delivered_count', 'refused_count', 'is_blocked']).where('id', '=', o.customer_id).executeTakeFirst(),
    db.selectFrom('promo_codes').select(['id', 'code', 'kind', 'value', 'expires_at', 'sent_at', 'used_count', 'status']).where('source_order_id', '=', id).execute(),
    db.selectFrom('returns').selectAll().where('order_id', '=', id).execute(),
  ]);
  const photoOf = await linePhotos(items);
  // what each return took back (the list used to show only the reason, not the items)
  const returnLines = returns.length
    ? await db.selectFrom('return_items').select(['return_id', 'order_item_id', 'qty', 'restocked', 'refund_cents']).where('return_id', 'in', returns.map((r) => r.id)).orderBy('id').execute()
    : [];
  const lineOf = new Map(items.map((i) => [i.id, i]));
  // units of each line that have come back (returned or exchanged): the dialog allows only what is left
  const returnedQty = new Map<number, number>();
  for (const l of returnLines) returnedQty.set(l.order_item_id, (returnedQty.get(l.order_item_id) ?? 0) + l.qty);
  return {
    ...o,
    items: items.map((i) => ({ ...i, photo: photoOf(i), returnedQty: returnedQty.get(i.id) ?? 0 })),
    history,
    customer: customer ? { ...customer, is_blocked: Boolean(customer.is_blocked) } : null,
    rewardCodes: rewards.map((c) => withEffectiveStatus(c)),
    returns: returns.map((r) => ({
      ...r,
      items: returnLines
        .filter((l) => l.return_id === r.id)
        .map((l) => {
          const line = lineOf.get(l.order_item_id);
          return { order_item_id: l.order_item_id, title: line?.title_snapshot ?? null, colour: line?.colour_snapshot ?? null, size: line?.size_snapshot ?? null, qty: l.qty, restocked: Boolean(l.restocked), backToStock: Boolean(l.restocked), refund_cents: l.refund_cents };
        }),
    })),
    allowedMoves: TRANSITIONS[o.status as OrderStatus],
  };
}

ordersRouter.get('/:id', async (req, res) => {
  const o = await loadOrder(parse(Id, req.params.id));
  setEtag(res, o.updated_at);
  res.json(o);
});

ordersRouter.post('/:id/status', requirePermission('orders', 'edit'), async (req, res) => {
  const id = parse(Id, req.params.id);
  const b = parse(
    z.object({
      to: z.enum(STATUSES),
      reason: z.string().trim().max(255).optional(),
      courierName: z.string().trim().max(120).optional(),
      courierNote: z.string().trim().max(255).optional(),
    }),
    req.body,
  );
  const r = await changeStatus(id, b.to, actorFrom(req), { ...b, expectedUpdatedAt: expectedVersion(req.get('If-Match')) });
  const o = await loadOrder(id);
  setEtag(res, o.updated_at);
  res.json({ order: o, issuedCodes: r.issuedCodes, suggestBlock: r.suggestBlock });
});

/** Bulk "Mark confirmed" from the list; each order moves on its own, failures are reported. */
ordersRouter.post('/bulk-status', requirePermission('orders', 'edit'), async (req, res) => {
  const b = parse(z.object({ ids: z.array(z.number().int().positive()).min(1).max(200), to: z.enum(['confirmed', 'cancelled']), reason: z.string().max(255).optional() }), req.body);
  const results = [];
  for (const id of [...new Set(b.ids)]) {
    try {
      await changeStatus(id, b.to, actorFrom(req), { reason: b.reason });
      results.push({ id, ok: true });
    } catch (e) {
      results.push({ id, ok: false, error: (e as { code?: string }).code ?? 'error' });
    }
  }
  res.json({ results });
});

ordersRouter.patch('/:id', requirePermission('orders', 'edit'), async (req, res) => {
  const id = parse(Id, req.params.id);
  const b = parse(
    z.object({
      address: z.string().trim().min(5).max(500).optional(),
      ...OptionalAddressParts,
      areaId: z.number().int().positive().optional(),
      note: z.string().trim().max(500).nullable().optional(),
      /** the lines to price at today's prices; `orderItemId` names a line already on the order */
      items: z
        .array(z.object({ orderItemId: z.number().int().positive().optional(), productId: z.number().int().positive(), colourId: z.number().int().positive().nullable(), sizeId: z.number().int().positive(), qty: z.number().int().min(1).max(100) }))
        .min(1)
        .max(50)
        .optional(),
      /** order lines to take off (a line that can't be re-priced stays as it is unless it is listed here) */
      remove: z.array(z.number().int().positive()).max(50).optional(),
      /** true: answer with the new totals and the code that would be removed, and save nothing */
      dryRun: z.boolean().optional(),
    }).superRefine(checkAddress(false)),
    req.body,
  );
  const r = await editOrder(id, b, actorFrom(req), expectedVersion(req.get('If-Match')));
  if (r.dryRun) return void res.json(r);
  const o = await loadOrder(id);
  setEtag(res, o.updated_at);
  res.json({ ...o, codeRemoved: r.codeRemoved, keptLineIds: r.keptLineIds });
});

ordersRouter.post('/:id/returns', requirePermission('orders', 'edit'), async (req, res) => {
  const id = parse(Id, req.params.id);
  const b = parse(
    z.object({
      kind: z.enum(['return', 'exchange']),
      reason: z.string().trim().max(255).optional(),
      items: z.array(z.object({ orderItemId: z.number().int().positive(), qty: z.number().int().min(1).max(100), restock: z.boolean().default(true) })).min(1).max(50),
      replacement: z.array(z.object({ productId: z.number().int().positive(), colourId: z.number().int().positive().nullable(), sizeId: z.number().int().positive(), qty: z.number().int().min(1).max(100) })).max(50).optional(),
    }),
    req.body,
  );
  const r = await recordReturn(id, b, actorFrom(req));
  res.status(201).json({ ...r, order: await loadOrder(id) });
});

/** Data for printable packing slips, one or many orders (BRD OR-05). */
ordersRouter.get('/slips/print', async (req, res) => {
  const { ids } = parse(z.object({ ids: z.string().regex(/^\d+(,\d+){0,99}$/) }), req.query);
  const list = ids.split(',').map(Number);
  const orders = await db
    .selectFrom('orders as o')
    .innerJoin('delivery_areas as a', 'a.id', 'o.area_id')
    .select(['o.id', 'o.number', 'o.name', 'o.phone', 'o.address', 'o.street', 'o.building', 'o.floor', 'o.reference_point', 'o.note', 'o.total_cents', 'o.placed_at', 'a.name as area'])
    .where('o.id', 'in', list)
    .execute();
  const items = orders.length ? await db.selectFrom('order_items').select(['order_id', 'product_id', 'colour_id', 'title_snapshot', 'colour_snapshot', 'size_snapshot', 'qty']).where('order_id', 'in', orders.map((o) => o.id)).orderBy('id').execute() : [];
  const photoOf = await linePhotos(items);
  const s = await getSettings();
  res.json({
    store: s.store.name,
    slips: orders.map((o) => ({
      ...o,
      cashToCollect: formatMoney(o.total_cents),
      items: items.filter((i) => i.order_id === o.id).map(({ order_id, product_id: _p, colour_id: _c, ...i }) => ({ order_id, ...i, photo: photoOf({ product_id: _p, colour_id: _c }) })),
    })),
  });
});

/** One-click WhatsApp message to the customer, from an editable template (TRD section 17). */
ordersRouter.get('/:id/whatsapp', async (req, res) => {
  const id = parse(Id, req.params.id);
  const { template } = parse(z.object({ template: z.enum(['confirmOrder', 'shipped']).default('confirmOrder') }), req.query);
  const o = await db.selectFrom('orders').select(['number', 'name', 'phone', 'address', 'total_cents']).where('id', '=', id).executeTakeFirst();
  if (!o) throw notFound('Order');
  const s = await getSettings();
  const message = fillTemplate(s.templates[template], { name: o.name.split(' ')[0] ?? o.name, order: o.number, total: formatMoney(o.total_cents), address: o.address });
  res.json({ url: whatsappLink(o.phone, message), message });
});

const ORDER_SUBJECT = { confirmOrder: (store: string, n: string) => `${store}: please confirm your order ${n}`, shipped: (store: string, n: string) => `${store}: your order ${n} is on its way` };

/** The same message as the WhatsApp button, emailed to the customer by the store (a service message: sent even to customers who stopped offers). */
ordersRouter.post('/:id/email', async (req, res) => {
  const id = parse(Id, req.params.id);
  const { template } = parse(z.object({ template: z.enum(['confirmOrder', 'shipped']).default('confirmOrder') }), req.body ?? {});
  const o = await db
    .selectFrom('orders as o')
    .innerJoin('customers as cu', 'cu.id', 'o.customer_id')
    .select(['o.number', 'o.name', 'o.address', 'o.total_cents', 'o.tracking_token', 'cu.email'])
    .where('o.id', '=', id)
    .executeTakeFirst();
  if (!o) throw notFound('Order');
  const to = emailTarget(o, false);
  const s = await getSettings();
  const message = fillTemplate(s.templates[template], { name: o.name.split(' ')[0] ?? o.name, order: o.number, total: formatMoney(o.total_cents), address: o.address });
  const mail = customerEmail(s, { subject: ORDER_SUBJECT[template](s.store.name, o.number), body: message, link: { url: `${config.PUBLIC_STORE_URL}/order/${o.tracking_token}`, label: 'See your order' } });
  await sendCustomerEmail(to, mail);
  await logActivity(db, actorFrom(req), 'order', id, 'email_sent', undefined, { template, to });
  res.json({ to, subject: mail.subject, message });
});

/* ------------------------------- customers ------------------------------- */

export const customersRouter = Router();
customersRouter.use(requireArea('customers'));

customersRouter.get('/', async (req, res) => {
  const f = parse(
    z.object({
      q: z.string().trim().max(100).optional(),
      filter: z.enum(['returning', 'blocked', 'inactive']).optional(),
      cursor: z.string().max(200).optional(),
      limit: z.coerce.number().int().min(1).max(100).default(50),
    }),
    req.query,
  );
  let q = db
    .selectFrom('customers')
    .select(['id', 'name', 'phone', 'email', 'order_count', 'delivered_count', 'refused_count', 'total_spent_cents', 'last_order_at', 'is_blocked'])
    .orderBy('id', 'desc')
    .limit(f.limit + 1);
  if (f.q) {
    const digits = f.q.replace(/\D/g, '');
    q = q.where((eb) => eb.or([eb('name', 'like', `%${f.q}%`), ...(digits.length >= 4 ? [eb('phone', 'like', `%${digits}%`)] : [])]));
  }
  if (f.filter === 'returning') q = q.where('delivered_count', '>=', 2);
  if (f.filter === 'blocked') q = q.where('is_blocked', '=', 1);
  if (f.filter === 'inactive') q = q.where('last_order_at', '<', new Date(Date.now() - 60 * 86400_000));
  const cur = decodeCursor<{ id: number }>(f.cursor);
  if (cur) q = q.where('id', '<', cur.id);
  const rows = await q.execute();
  const more = rows.length > f.limit;
  const items = rows.slice(0, f.limit).map((r) => ({ ...r, is_blocked: Boolean(r.is_blocked) }));
  res.json({ items, nextCursor: more ? encodeCursor({ id: items[items.length - 1]!.id }) : null });
});

customersRouter.get('/:id', async (req, res) => {
  const id = parse(Id, req.params.id);
  const c = await db.selectFrom('customers').selectAll().where('id', '=', id).executeTakeFirst();
  if (!c) throw notFound('Customer');
  const [addresses, orders, codes] = await Promise.all([
    db.selectFrom('customer_addresses as ca').innerJoin('delivery_areas as a', 'a.id', 'ca.area_id').select(['ca.id', 'ca.address', 'ca.street', 'ca.building', 'ca.floor', 'ca.reference_point', 'ca.note', 'a.name as area', 'ca.last_used_at']).where('ca.customer_id', '=', id).orderBy('ca.last_used_at', 'desc').execute(),
    db.selectFrom('orders').select(['id', 'number', 'status', 'total_cents', 'placed_at']).where('customer_id', '=', id).orderBy('placed_at', 'desc').limit(100).execute(),
    db.selectFrom('promo_codes').select(['id', 'code', 'kind', 'value', 'status', 'used_count', 'expires_at', 'sent_at', 'source']).where('customer_id', '=', id).orderBy('id', 'desc').execute(),
  ]);
  setEtag(res, c.updated_at);
  res.json({ ...c, is_blocked: Boolean(c.is_blocked), addresses, orders, codes: codes.map((x) => withEffectiveStatus(x)) });
});

customersRouter.post('/:id/block', async (req, res) => {
  const id = parse(Id, req.params.id);
  const { reason } = parse(z.object({ reason: z.string().trim().min(2).max(255) }), req.body);
  await withTx(async (trx) => {
    const r = await trx.updateTable('customers').set({ is_blocked: 1, block_reason: reason, blocked_at: new Date() }).where('id', '=', id).executeTakeFirst();
    if (!Number(r.numUpdatedRows)) throw notFound('Customer');
    await logActivity(trx, actorFrom(req), 'customer', id, 'block', undefined, { reason });
  });
  res.json({ ok: true });
});

/** A message staff write themselves, emailed to the customer from the store's address. */
customersRouter.post('/:id/email', async (req, res) => {
  const id = parse(Id, req.params.id);
  const b = parse(z.object({ subject: z.string().trim().min(1, 'Write a subject.').max(150), text: z.string().trim().min(1, 'Write the message.').max(5000) }), req.body);
  const c = await db.selectFrom('customers').select(['email']).where('id', '=', id).executeTakeFirst();
  if (!c) throw notFound('Customer');
  const to = emailTarget(c, false);
  const s = await getSettings();
  await sendCustomerEmail(to, customerEmail(s, { subject: b.subject, body: b.text }));
  await logActivity(db, actorFrom(req), 'customer', id, 'email_sent', undefined, { to, subject: b.subject });
  res.json({ to, subject: b.subject });
});

customersRouter.post('/:id/unblock', async (req, res) => {
  const id = parse(Id, req.params.id);
  await withTx(async (trx) => {
    const r = await trx.updateTable('customers').set({ is_blocked: 0, block_reason: null, blocked_at: null, refused_count: sql`0` }).where('id', '=', id).executeTakeFirst();
    if (!Number(r.numUpdatedRows)) throw notFound('Customer');
    await logActivity(trx, actorFrom(req), 'customer', id, 'unblock');
  });
  res.json({ ok: true });
});
