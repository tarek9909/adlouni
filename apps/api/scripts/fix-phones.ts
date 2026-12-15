/**
 * Corrects phone numbers saved with the country code twice ("+96196170123456" -> "+96170123456")
 * in customers, orders, personal promo codes and code redemptions, and merges customers who are
 * the same person. Audit item P1.1.
 *
 *   npx tsx --env-file=.env scripts/fix-phones.ts            # list what would change (nothing is written)
 *   npx tsx --env-file=.env scripts/fix-phones.ts --apply    # make the changes, in one transaction
 *
 * Needs DATABASE_ADMIN_URL (the application user may not delete customers or edit the promo-code
 * history). Back the database up first, and try it on a copy. Safe to run twice.
 */
import { Kysely, MysqlDialect } from 'kysely';
import { createPool } from 'mysql2';
import type { DB } from '../src/db/schema.ts';
import { fixPhones } from '../src/services/fix-phones.ts';

const url = process.env.DATABASE_ADMIN_URL;
if (!url) throw new Error('Set DATABASE_ADMIN_URL (an administrator connection) to run this.');
const apply = process.argv.includes('--apply');
const db = new Kysely<DB>({ dialect: new MysqlDialect({ pool: createPool({ uri: url, timezone: 'Z', supportBigNumbers: true, bigNumberStrings: false, connectionLimit: 2 }) }) });
try {
  const r = await fixPhones(db, { apply });
  console.log(apply ? 'APPLIED' : 'DRY RUN (nothing written; add --apply to make the changes)');
  for (const b of r.bad) {
    console.log(`${b.from} -> ${b.to ?? 'CANNOT BE CORRECTED BY RULE'}${b.mergeIntoCustomerId ? ` (merge customer ${b.customerId} into ${b.mergeIntoCustomerId})` : b.customerId ? ` (customer ${b.customerId})` : ''}: ${b.orders} orders, ${b.promoCodes} codes, ${b.redemptions} redemptions`);
  }
  if (!r.bad.length) console.log('No doubled country codes found.');
  if (r.unfixable.length) console.log(`${r.unfixable.length} number(s) need a person to look at them.`);
  if (apply) console.log(JSON.stringify(r.changed));
} finally {
  await db.destroy();
}
