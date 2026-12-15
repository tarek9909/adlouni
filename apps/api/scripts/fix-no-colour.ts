/**
 * Audit P3.3 data fix: leftover "No colour" stock rows on products that have colours.
 *
 *   npx tsx --env-file=.env scripts/fix-no-colour.ts            (dry run: only lists what it would do)
 *   npx tsx --env-file=.env scripts/fix-no-colour.ts --apply    (deletes the rows that hold no stock)
 *
 * Rows with stock are never touched: they are listed so the owner can move the pieces onto the right
 * colour in the dashboard (Stock grid), after which running the script again removes the empty row.
 * Back up the database before --apply. Safe to run twice.
 */
import { closeDb } from '../src/db/index.ts';
import { fixNoColourRows } from '../src/services/no-colour.ts';

const apply = process.argv.includes('--apply');
const r = await fixNoColourRows(apply);
console.log(`${apply ? 'APPLIED' : 'DRY RUN (nothing changed; add --apply)'}`);
console.log(`${apply ? 'Deleted' : 'Would delete'} ${r.empty.length} empty no-colour rows on ${new Set(r.empty.map((e) => e.productId)).size} products.`);
if (r.withStock.length) {
  console.log(`\n${r.withStock.length} no-colour rows still hold stock. Move these pieces to a colour by hand:`);
  for (const w of r.withStock) console.log(`  product #${w.productId} "${w.title}" size ${w.size}: ${w.onHand} on hand, ${w.reserved} held by orders`);
} else console.log('No no-colour row holds stock.');
await closeDb();
