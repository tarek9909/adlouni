import { sql, type RawBuilder } from 'kysely';
import { unprocessable } from './errors.ts';

/**
 * A reorder must name every item of the list exactly once. A partial list used to be accepted and
 * left two items on the same position; unknown ids were ignored without a word.
 */
export function checkFullList(existing: number[], ids: number[], what: string): void {
  const have = new Set(existing);
  const seen = new Set<number>();
  const repeated = ids.filter((id) => seen.has(id) || !seen.add(id));
  const unknown = ids.filter((id) => !have.has(id));
  const missing = existing.filter((id) => !seen.has(id));
  if (repeated.length || unknown.length || missing.length) {
    const parts = [missing.length && `missing ${missing.join(', ')}`, unknown.length && `not in this list ${unknown.join(', ')}`, repeated.length && `repeated ${repeated.join(', ')}`].filter(Boolean);
    throw unprocessable('incomplete_list', `Send every ${what} id exactly once, in the new order (${parts.join('; ')}).`, { missing, unknown, repeated });
  }
}

/**
 * `CASE id WHEN … THEN 1 … END` for a list of ids in their new order, so a reorder is one UPDATE
 * instead of one per row. A repeated id keeps its last position, as the row-by-row loop did.
 */
export function positions(ids: number[]): RawBuilder<number> {
  const last = new Map<number, number>();
  ids.forEach((id, i) => last.set(id, i + 1));
  return sql<number>`CASE id ${sql.join([...last].map(([id, pos]) => sql`WHEN ${id} THEN ${pos}`), sql` `)} ELSE sort_order END`;
}
