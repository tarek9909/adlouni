import { sql, type RawBuilder } from 'kysely';

/**
 * `CASE id WHEN … THEN 1 … END` for a list of ids in their new order, so a reorder is one UPDATE
 * instead of one per row. A repeated id keeps its last position, as the row-by-row loop did.
 */
export function positions(ids: number[]): RawBuilder<number> {
  const last = new Map<number, number>();
  ids.forEach((id, i) => last.set(id, i + 1));
  return sql<number>`CASE id ${sql.join([...last].map(([id, pos]) => sql`WHEN ${id} THEN ${pos}`), sql` `)} ELSE sort_order END`;
}
