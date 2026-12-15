/**
 * Reporting (BRD AD-09). Past days come from the report_daily roll-up tables (fast,
 * primary-key ranges); today is computed live from orders. Roll-ups are rebuilt nightly
 * for the last 35 days, so late cancellations and returns are reflected.
 * Reads use the read-only database user.
 */
import { sql } from 'kysely';
import { db, dbRo, type Db } from '../db/index.ts';
import { COUNTED_STATUSES } from '../lib/order-status.ts';
import { getSettings } from '../lib/settings.ts';
import { addDays, daysBetween, localDay, localDayStart } from '../lib/time.ts';

const COUNTED = COUNTED_STATUSES;

export interface DayTotals {
  day: string;
  orders_placed: number;
  orders_delivered: number;
  orders_cancelled: number;
  orders_refused: number;
  orders_returned: number;
  gross_cents: number;
  promo_savings_cents: number;
  code_discount_cents: number;
  delivery_fee_cents: number;
  /** what was given back to customers on this day (returns, by the day of the return) */
  refund_cents: number;
  /** sales of orders placed this day, less the refunds of this day (can be negative) */
  net_cents: number;
  new_customers: number;
  returning_customers: number;
}

/** Computes one local day's totals straight from orders. */
export async function computeDay(q: Db, day: string, tz: string): Promise<DayTotals> {
  const start = localDayStart(day, tz);
  const end = localDayStart(addDays(day, 1), tz);
  const [placed, delivered, closed, customers, refunds] = await Promise.all([
    q
      .selectFrom('orders')
      .select((eb) => [
        eb.fn.countAll<number>().as('n'),
        eb.fn.coalesce(eb.fn.sum<number>(sql`subtotal_cents + promo_savings_cents`), eb.lit(0)).as('gross'),
        eb.fn.coalesce(eb.fn.sum<number>(sql`promo_savings_cents + order_offer_cents`), eb.lit(0)).as('savings'),
        eb.fn.coalesce(eb.fn.sum<number>('code_discount_cents'), eb.lit(0)).as('codes'),
        eb.fn.coalesce(eb.fn.sum<number>('delivery_fee_cents'), eb.lit(0)).as('delivery'),
        eb.fn.coalesce(eb.fn.sum<number>('total_cents'), eb.lit(0)).as('net'),
      ])
      .where('placed_at', '>=', start)
      .where('placed_at', '<', end)
      .where('status', 'in', COUNTED)
      .where('exchange_of_order_id', 'is', null)
      .executeTakeFirstOrThrow(),
    // a free exchange order is the same sale as the original, so it is not a delivery or a close of its own
    q.selectFrom('orders').select((eb) => eb.fn.countAll<number>().as('n')).where('delivered_at', '>=', start).where('delivered_at', '<', end).where('exchange_of_order_id', 'is', null).executeTakeFirstOrThrow(),
    q.selectFrom('orders').select(['status', (eb) => eb.fn.countAll<number>().as('n')]).where('closed_at', '>=', start).where('closed_at', '<', end).where('exchange_of_order_id', 'is', null).groupBy('status').execute(),
    q
      .selectFrom('orders as o')
      .innerJoin('customers as c', 'c.id', 'o.customer_id')
      .select([
        sql<number>`COUNT(DISTINCT CASE WHEN c.first_order_at >= ${start} THEN c.id END)`.as('new_c'),
        sql<number>`COUNT(DISTINCT CASE WHEN c.first_order_at < ${start} THEN c.id END)`.as('ret_c'),
      ])
      .where('o.placed_at', '>=', start)
      .where('o.placed_at', '<', end)
      .where('o.status', 'in', COUNTED)
      .where('o.exchange_of_order_id', 'is', null)
      .executeTakeFirstOrThrow(),
    q.selectFrom('returns').select((eb) => eb.fn.coalesce(eb.fn.sum<number>('refund_cents'), eb.lit(0)).as('n')).where('created_at', '>=', start).where('created_at', '<', end).executeTakeFirstOrThrow(),
  ]);
  const closedN = (s: string) => Number(closed.find((c) => c.status === s)?.n ?? 0);
  return {
    day,
    orders_placed: Number(placed.n),
    orders_delivered: Number(delivered.n),
    orders_cancelled: closedN('cancelled'),
    orders_refused: closedN('refused'),
    orders_returned: closedN('returned'),
    gross_cents: Number(placed.gross),
    promo_savings_cents: Number(placed.savings),
    code_discount_cents: Number(placed.codes),
    delivery_fee_cents: Number(placed.delivery),
    refund_cents: Number(refunds.n),
    net_cents: Number(placed.net) - Number(refunds.n),
    new_customers: Number(customers.new_c),
    returning_customers: Number(customers.ret_c),
  };
}

/**
 * The same totals as computeDay for many days at once: four grouped queries over a table of the
 * days' local start and end, instead of four queries per day one after another (a 30-day report
 * with no roll-up took 120 queries in a row).
 */
export async function computeDays(q: Db, days: string[], tz: string): Promise<DayTotals[]> {
  if (!days.length) return [];
  if (days.length === 1) return [await computeDay(q, days[0]!, tz)];
  const windows = sql.join(
    days.map((d, i) => (i === 0 ? sql`SELECT ${d} AS day, ${localDayStart(d, tz)} AS s, ${localDayStart(addDays(d, 1), tz)} AS e` : sql`SELECT ${d}, ${localDayStart(d, tz)}, ${localDayStart(addDays(d, 1), tz)}`)),
    sql` UNION ALL `,
  );
  const counted = sql.join(COUNTED.map((s) => sql`${s}`));
  // the whole span as well, so MySQL can range-scan each date index once
  const sorted = [...days].sort();
  const lo = localDayStart(sorted[0]!, tz);
  const hi = localDayStart(addDays(sorted.at(-1)!, 1), tz);
  type Placed = { day: string; n: number; gross: number; savings: number; codes: number; delivery: number; net: number };
  const [placed, delivered, closed, customers, refunds] = await Promise.all([
    sql<Placed>`SELECT d.day, COUNT(o.id) AS n,
        COALESCE(SUM(o.subtotal_cents + o.promo_savings_cents), 0) AS gross,
        COALESCE(SUM(o.promo_savings_cents + o.order_offer_cents), 0) AS savings,
        COALESCE(SUM(o.code_discount_cents), 0) AS codes,
        COALESCE(SUM(o.delivery_fee_cents), 0) AS delivery,
        COALESCE(SUM(o.total_cents), 0) AS net
      FROM (${windows}) d
      JOIN orders o ON o.placed_at >= d.s AND o.placed_at < d.e AND o.status IN (${counted}) AND o.exchange_of_order_id IS NULL
      WHERE o.placed_at >= ${lo} AND o.placed_at < ${hi}
      GROUP BY d.day`.execute(q),
    sql<{ day: string; n: number }>`SELECT d.day, COUNT(*) AS n FROM (${windows}) d JOIN orders o ON o.delivered_at >= d.s AND o.delivered_at < d.e AND o.exchange_of_order_id IS NULL WHERE o.delivered_at >= ${lo} AND o.delivered_at < ${hi} GROUP BY d.day`.execute(q),
    sql<{ day: string; status: string; n: number }>`SELECT d.day, o.status, COUNT(*) AS n FROM (${windows}) d JOIN orders o ON o.closed_at >= d.s AND o.closed_at < d.e AND o.exchange_of_order_id IS NULL WHERE o.closed_at >= ${lo} AND o.closed_at < ${hi} GROUP BY d.day, o.status`.execute(q),
    sql<{ day: string; new_c: number; ret_c: number }>`SELECT d.day,
        COUNT(DISTINCT CASE WHEN c.first_order_at >= d.s THEN c.id END) AS new_c,
        COUNT(DISTINCT CASE WHEN c.first_order_at < d.s THEN c.id END) AS ret_c
      FROM (${windows}) d
      JOIN orders o ON o.placed_at >= d.s AND o.placed_at < d.e AND o.status IN (${counted}) AND o.exchange_of_order_id IS NULL
      JOIN customers c ON c.id = o.customer_id
      WHERE o.placed_at >= ${lo} AND o.placed_at < ${hi}
      GROUP BY d.day`.execute(q),
    sql<{ day: string; n: number }>`SELECT d.day, COALESCE(SUM(r.refund_cents), 0) AS n FROM (${windows}) d JOIN returns r ON r.created_at >= d.s AND r.created_at < d.e WHERE r.created_at >= ${lo} AND r.created_at < ${hi} GROUP BY d.day`.execute(q),
  ]);
  const by = <T extends { day: string }>(rows: T[]) => new Map(rows.map((r) => [String(r.day), r]));
  const P = by(placed.rows);
  const Dl = by(delivered.rows);
  const C = by(customers.rows);
  const R = by(refunds.rows);
  return days.map((day) => {
    const p = P.get(day);
    const refund = Number(R.get(day)?.n ?? 0);
    const closedN = (s: string) => Number(closed.rows.find((c) => String(c.day) === day && c.status === s)?.n ?? 0);
    return {
      day,
      orders_placed: Number(p?.n ?? 0),
      orders_delivered: Number(Dl.get(day)?.n ?? 0),
      orders_cancelled: closedN('cancelled'),
      orders_refused: closedN('refused'),
      orders_returned: closedN('returned'),
      gross_cents: Number(p?.gross ?? 0),
      promo_savings_cents: Number(p?.savings ?? 0),
      code_discount_cents: Number(p?.codes ?? 0),
      delivery_fee_cents: Number(p?.delivery ?? 0),
      refund_cents: refund,
      net_cents: Number(p?.net ?? 0) - refund,
      new_customers: Number(C.get(day)?.new_c ?? 0),
      returning_customers: Number(C.get(day)?.ret_c ?? 0),
    };
  });
}

/**
 * What moved in the items of the period [start, end): units sold by orders placed in it (counted
 * statuses, no free exchange orders) and, as negative rows, the units returned in it (by the day
 * of the return). An exchange takes nothing off sales.
 */
function itemMovements(start: Date, end: Date) {
  const counted = sql.join(COUNTED.map((s) => sql`${s}`));
  return sql`
    SELECT i.product_id AS product_id, i.colour_snapshot AS colour_name, i.size_snapshot AS size_label, p.category_id AS category_id, i.qty AS qty, i.line_total_cents AS revenue
    FROM order_items i
    JOIN orders o ON o.id = i.order_id
    JOIN products p ON p.id = i.product_id
    WHERE o.placed_at >= ${start} AND o.placed_at < ${end} AND o.status IN (${counted}) AND o.exchange_of_order_id IS NULL
    UNION ALL
    SELECT i.product_id, i.colour_snapshot, i.size_snapshot, p.category_id, -ri.qty, -ri.line_cents
    FROM return_items ri
    JOIN returns r ON r.id = ri.return_id AND r.kind = 'return'
    JOIN order_items i ON i.id = ri.order_item_id
    JOIN orders o ON o.id = r.order_id
    JOIN products p ON p.id = i.product_id
    WHERE r.created_at >= ${start} AND r.created_at < ${end} AND o.exchange_of_order_id IS NULL`;
}

/** Rebuilds the roll-up for each local day in [fromDay, toDay). Re-runnable. */
export async function rollUp(fromDay: string, toDay: string): Promise<number> {
  const tz = (await getSettings()).store.timeZone;
  let n = 0;
  for (const day of daysBetween(fromDay, toDay)) {
    const t = await computeDay(db, day, tz);
    // stored apart: net_cents is the day's sales, refund_cents what came back that day (salesByDay puts them together)
    const row = { ...t, net_cents: t.net_cents + t.refund_cents, day: t.day as unknown as Date };
    await db.insertInto('report_daily').values(row).onDuplicateKeyUpdate(row).execute();
    const start = localDayStart(day, tz);
    const end = localDayStart(addDays(day, 1), tz);
    await db.transaction().execute(async (trx) => {
      await trx.deleteFrom('report_daily_items').where('day', '=', day as unknown as Date).execute();
      await sql`INSERT INTO report_daily_items (day, product_id, colour_name, size_label, category_id, qty_sold, revenue_cents)
        SELECT ${day}, x.product_id, x.colour_name, x.size_label, x.category_id, SUM(x.qty), SUM(x.revenue)
        FROM (${itemMovements(start, end)}) x
        GROUP BY x.product_id, x.colour_name, x.size_label, x.category_id`.execute(trx);
    });
    n++;
  }
  return n;
}

export interface Range {
  from: string; // local day, inclusive
  to: string; // local day, exclusive
}

export async function defaultRange(days = 7): Promise<Range & { tz: string; today: string }> {
  const tz = (await getSettings()).store.timeZone;
  const today = localDay(new Date(), tz);
  return { from: addDays(today, -(days - 1)), to: addDays(today, 1), tz, today };
}

/** Daily series: roll-up for past days, live for today and any day missing from the roll-up. */
export async function salesByDay(range: Range, tz: string): Promise<DayTotals[]> {
  const today = localDay(new Date(), tz);
  const stored = await dbRo
    .selectFrom('report_daily')
    .selectAll()
    .where('day', '>=', range.from as unknown as Date)
    .where('day', '<', range.to as unknown as Date)
    .execute();
  const byDay = new Map(stored.map((r) => [String(r.day instanceof Date ? r.day.toISOString().slice(0, 10) : r.day), r]));
  const wanted = daysBetween(range.from, range.to).filter((day) => day <= today);
  // today, and any past day the roll-up has not stored yet, computed live in one batch
  const live = new Map((await computeDays(dbRo, wanted.filter((day) => !(byDay.has(day) && day < today)), tz)).map((t) => [t.day, t]));
  return wanted.map((day) => {
    const t = live.get(day);
    if (t) return t;
    const { updated_at: _u, ...rest } = byDay.get(day)!;
    void _u;
    // stored as sales and refunds apart; the series shows them together
    return { ...(rest as unknown as DayTotals), day, net_cents: Number(rest.net_cents) - Number(rest.refund_cents) };
  });
}

/**
 * New and returning customers over a whole range, each person counted once however many days they
 * ordered on (adding up the daily figures counted one person once per day). Only orders that count
 * as sales are looked at: a cancelled or refused order is not a customer won.
 */
export async function rangeCustomers(range: Range, tz: string): Promise<{ new: number; returning: number }> {
  const start = localDayStart(range.from, tz);
  const end = localDayStart(range.to, tz);
  const r = await dbRo
    .selectFrom('orders as o')
    .innerJoin('customers as c', 'c.id', 'o.customer_id')
    .select([
      sql<number>`COUNT(DISTINCT CASE WHEN c.first_order_at >= ${start} THEN c.id END)`.as('new_c'),
      sql<number>`COUNT(DISTINCT CASE WHEN c.first_order_at < ${start} THEN c.id END)`.as('ret_c'),
    ])
    .where('o.placed_at', '>=', start)
    .where('o.placed_at', '<', end)
    .where('o.status', 'in', COUNTED)
    .where('o.exchange_of_order_id', 'is', null)
    .executeTakeFirstOrThrow();
  return { new: Number(r.new_c), returning: Number(r.ret_c) };
}

export function sumTotals(days: DayTotals[]) {
  const s = days.reduce(
    (a, d) => ({
      orders: a.orders + d.orders_placed,
      delivered: a.delivered + d.orders_delivered,
      cancelled: a.cancelled + d.orders_cancelled,
      refused: a.refused + d.orders_refused,
      returned: a.returned + d.orders_returned,
      gross: a.gross + d.gross_cents,
      savings: a.savings + d.promo_savings_cents,
      codes: a.codes + d.code_discount_cents,
      delivery: a.delivery + d.delivery_fee_cents,
      refunds: a.refunds + Number(d.refund_cents ?? 0),
      net: a.net + d.net_cents,
      newCustomers: a.newCustomers + d.new_customers,
      returningCustomers: a.returningCustomers + d.returning_customers,
    }),
    { orders: 0, delivered: 0, cancelled: 0, refused: 0, returned: 0, gross: 0, savings: 0, codes: 0, delivery: 0, refunds: 0, net: 0, newCustomers: 0, returningCustomers: 0 },
  );
  return { ...s, averageOrderCents: s.orders ? Math.round(s.net / s.orders) : 0 };
}

/** Item-level reports (by product, category, size and colour) over a range. */
export async function itemRows(range: Range, tz: string) {
  const today = localDay(new Date(), tz);
  const pastEnd = range.to <= today ? range.to : today;
  const past =
    range.from < pastEnd
      ? await dbRo
          .selectFrom('report_daily_items')
          .select(['product_id', 'colour_name', 'size_label', 'category_id', (eb) => eb.fn.sum<number>('qty_sold').as('qty'), (eb) => eb.fn.sum<number>('revenue_cents').as('revenue')])
          .where('day', '>=', range.from as unknown as Date)
          .where('day', '<', pastEnd as unknown as Date)
          .groupBy(['product_id', 'colour_name', 'size_label', 'category_id'])
          .execute()
      : [];
  let live: typeof past = [];
  if (range.to > today) {
    const start = localDayStart(today, tz);
    const r = await sql<{ product_id: number; colour_name: string; size_label: string; category_id: number; qty: number; revenue: number }>`
      SELECT x.product_id, x.colour_name, x.size_label, x.category_id, SUM(x.qty) AS qty, SUM(x.revenue) AS revenue
      FROM (${itemMovements(start, localDayStart(addDays(today, 1), tz))}) x
      GROUP BY x.product_id, x.colour_name, x.size_label, x.category_id`.execute(dbRo);
    live = r.rows as unknown as typeof past;
  }
  return [...past, ...live].map((r) => ({ ...r, qty: Number(r.qty), revenue: Number(r.revenue) }));
}

export function groupBy<T>(rows: T[], key: (r: T) => string | number, init: (r: T) => Record<string, unknown>) {
  const m = new Map<string | number, Record<string, unknown> & { qty: number; revenue: number }>();
  for (const r of rows as Array<T & { qty: number; revenue: number }>) {
    const k = key(r);
    const prev = m.get(k) ?? { ...init(r), qty: 0, revenue: 0 };
    prev.qty += r.qty;
    prev.revenue += r.revenue;
    m.set(k, prev);
  }
  return [...m.values()].sort((a, b) => b.revenue - a.revenue);
}
