/**
 * Read-only list for audit item P1.2: orders that were moved Delivered -> Returned with the status
 * buttons (or the assistant) instead of "Record a return". That path put every unit back on the
 * shelf, even after a partial return and even for damaged goods, so the owner should check the stock
 * of these orders by hand. Orders closed through "Record a return" are not listed.
 *
 *   npx tsx --env-file=.env scripts/list-returned-by-status.ts [--csv]
 *
 * Reads the activity log (action status_returned). Writes nothing.
 */
import { Kysely, MysqlDialect, sql } from 'kysely';
import { createPool } from 'mysql2';
import type { DB } from '../src/db/schema.ts';

export interface ReturnedByStatus {
  orderId: number;
  number: string;
  movedAt: Date;
  by: string;
  /** units on the order that the status move put back on the shelf */
  units: number;
  /** returns recorded on the order before the move: those units were put back twice */
  earlierReturnedUnits: number;
  lines: string;
}

export async function listReturnedByStatus(db: Kysely<DB>): Promise<ReturnedByStatus[]> {
  const rows = await db
    .selectFrom('activity_log as a')
    .innerJoin('orders as o', 'o.id', 'a.entity_id')
    .leftJoin('staff as s', 's.id', 'a.actor_staff_id')
    .select(['o.id as orderId', 'o.number', 'a.created_at as movedAt', 'a.actor_type', 's.name as staffName'])
    .where('a.entity', '=', 'order')
    .where('a.action', '=', 'status_returned')
    .where(sql<boolean>`JSON_UNQUOTE(JSON_EXTRACT(a.before_json, '$.status')) = 'delivered'`)
    .orderBy('a.created_at')
    .execute();
  const out: ReturnedByStatus[] = [];
  for (const r of rows) {
    const items = await db.selectFrom('order_items').select(['title_snapshot', 'colour_snapshot', 'size_snapshot', 'qty']).where('order_id', '=', r.orderId).orderBy('id').execute();
    const earlier = await db
      .selectFrom('return_items as ri')
      .innerJoin('returns as rt', 'rt.id', 'ri.return_id')
      .select((eb) => eb.fn.coalesce(eb.fn.sum<number>('ri.qty'), eb.lit(0)).as('n'))
      .where('rt.order_id', '=', r.orderId)
      .where('ri.restocked', '=', 1)
      .where('rt.created_at', '<', r.movedAt)
      .executeTakeFirstOrThrow();
    out.push({
      orderId: r.orderId,
      number: r.number,
      movedAt: r.movedAt,
      by: r.actor_type === 'assistant' ? 'Assistant' : (r.staffName ?? r.actor_type),
      units: items.reduce((n, i) => n + i.qty, 0),
      earlierReturnedUnits: Number(earlier.n),
      lines: items.map((i) => `${i.qty} x ${i.title_snapshot} ${i.colour_snapshot} ${i.size_snapshot}`.replace(/\s+/g, ' ').trim()).join('; '),
    });
  }
  return out;
}

if (process.argv[1]?.endsWith('list-returned-by-status.ts')) {
  const url = process.env.DATABASE_URL ?? process.env.DATABASE_RO_URL ?? process.env.DATABASE_ADMIN_URL;
  if (!url) throw new Error('Set DATABASE_URL (or DATABASE_RO_URL) to run this.');
  const db = new Kysely<DB>({ dialect: new MysqlDialect({ pool: createPool({ uri: url, timezone: 'Z', supportBigNumbers: true, bigNumberStrings: false, connectionLimit: 2 }) }) });
  try {
    const list = await listReturnedByStatus(db);
    if (process.argv.includes('--csv')) {
      console.log('order,moved_at,by,units,earlier_returned_units,lines');
      for (const r of list) console.log([r.number, r.movedAt.toISOString(), r.by, r.units, r.earlierReturnedUnits, `"${r.lines.replace(/"/g, '""')}"`].join(','));
    } else {
      for (const r of list) console.log(`${r.number}  ${r.movedAt.toISOString().slice(0, 16)}  by ${r.by}  ${r.units} unit(s) put back${r.earlierReturnedUnits ? `, ${r.earlierReturnedUnits} of them already returned earlier` : ''}: ${r.lines}`);
      console.log(`${list.length} order(s) were moved to Returned by status. Check their stock by hand.`);
    }
  } finally {
    await db.destroy();
  }
}
