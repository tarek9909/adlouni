/** Seed data (backend plan section 13). Safe to run more than once. */
import { pathToFileURL } from 'node:url';
import { sql } from 'kysely';
import { db, type Db } from './index.ts';

export interface SeedOptions {
  ownerEmail: string;
  ownerPassword: string;
  sampleData: boolean;
}

const PAGES: Array<[string, string, string]> = [
  ['delivery', 'Delivery', 'We deliver across our delivery areas. The fee depends on your area and is shown at checkout. Pay in cash when your order arrives.'],
  ['returns', 'Returns and exchanges', '**Exchanges.** You can exchange a piece within 7 days of receiving it, as long as it is unworn, unwashed and still has its tags. Message us on WhatsApp with your order number and the size or piece you would like instead, and we arrange the swap.\n\n**Returns.** If a piece is not right and cannot be exchanged, tell us within 7 days and we will sort it out with you.\n\n**Not accepted.** Pieces that have been worn, washed or altered, or that have lost their tags.'],
  ['size-guide', 'Size guide', 'Each product shows its own size chart when one is available.'],
  ['faqs', 'FAQs', '**Do I need an account?** No. **How do I pay?** In cash when the order arrives.'],
  ['contact', 'Contact', 'Message us on WhatsApp.'],
  ['about-us', 'About us', "Adlouni has been dressing Saida's families since 1977, from the eldest to the youngest. Visit us in store, or message us on WhatsApp and we will help you find the right piece."],
  ['privacy', 'Privacy', 'We keep your name, phone number and address only to deliver your orders and send you rewards.'],
  ['terms', 'Terms', '**Orders.** You order online and pay in cash to the courier when your order arrives. An order is confirmed when we reach you by phone or WhatsApp.\n\n**Prices.** Prices are shown in US dollars. The total at checkout is the total you pay, including delivery to your region.\n\n**Delivery.** We deliver to the regions listed at checkout. If nobody can receive the order, we will call you to arrange another time.\n\n**Exchanges.** See our Returns and exchanges page.'],
];

export async function seed(opts: SeedOptions, q: Db = db): Promise<void> {
  const { hashPassword } = await import('../modules/auth.ts');
  const owner = await q.selectFrom('staff').select('id').where('email', '=', opts.ownerEmail.toLowerCase()).executeTakeFirst();
  if (!owner) {
    await q.insertInto('staff').values({ name: 'Owner', email: opts.ownerEmail.toLowerCase(), role: 'owner', password_hash: await hashPassword(opts.ownerPassword) }).execute();
  }
  await q.insertInto('counters').values({ name: 'order_number', value: 1000 }).ignore().execute();
  for (const name of ['expire_codes', 'cleanup', 'low_stock_summary', 'report_rollup', 'analyze_tables']) {
    await q.insertInto('job_locks').values({ name, locked_until: new Date(0), locked_by: '-' }).ignore().execute();
  }
  await q.insertInto('size_sets').values({ name: 'Clothing' }).ignore().execute();
  const set = await q.selectFrom('size_sets').select('id').where('name', '=', 'Clothing').executeTakeFirstOrThrow();
  await q
    .insertInto('sizes')
    .values(['S', 'M', 'L', 'XL', 'XXL', 'XXXL'].map((label, i) => ({ size_set_id: set.id, label, sort_order: i + 1 })))
    .ignore()
    .execute();
  await q
    .insertInto('size_charts')
    .values({
      name: 'Hoodies and sweatshirts',
      table_json: JSON.stringify({
        columns: ['Chest (cm)', 'Length (cm)', 'Sleeve (cm)'],
        rows: [
          { size: 'S', values: ['62', '70', '56'] },
          { size: 'M', values: ['65', '72', '57'] },
          { size: 'L', values: ['68', '75', '58'] },
          { size: 'XL', values: ['71', '78', '59'] },
          { size: 'XXL', values: ['74', '80', '60'] },
        ],
      }),
      notes: 'Measured flat. Oversized fit: take your usual size.',
    })
    .ignore()
    .execute();
  const rules = await q.selectFrom('loyalty_rules').select('id').limit(1).execute();
  if (!rules.length) {
    await q.insertInto('loyalty_rules').values({ name: 'Thank-you code', kind: 'next_order', reward_kind: 'percent', reward_value: 10, valid_days: 30 }).execute();
  }
  await q
    .insertInto('settings')
    .values({ key: 'ownerNotifyEmail', value_json: JSON.stringify(opts.ownerEmail.toLowerCase()) })
    .ignore()
    .execute();
  await q.insertInto('pages').values(PAGES.map(([slug, title, body]) => ({ slug, title, body_markdown: body }))).ignore().execute();

  if (!opts.sampleData) return;

  await q.insertInto('delivery_areas').values([
    { name: 'Downtown', fee_cents: 400, sort_order: 1 },
    { name: 'Midtown', fee_cents: 600, sort_order: 2 },
  ]).ignore().execute();
  const cats = ['Hoodies', 'T-shirts', 'Jackets', 'Trousers', 'Dresses'];
  await q.insertInto('categories').values(cats.map((name, i) => ({ name, slug: name.toLowerCase(), sort_order: i + 1 }))).ignore().execute();
  const existing = await q.selectFrom('products').select('id').limit(1).execute();
  if (existing.length) return;
  const catRows = await q.selectFrom('categories').select(['id', 'name']).execute();
  const sizes = await q.selectFrom('sizes').select(['id', 'label']).where('size_set_id', '=', set.id).execute();
  const colours = [['Sand', '#D8C9B0'], ['Black', '#1A1A1A'], ['Olive', '#6B6F4E']] as const;
  for (let i = 1; i <= 50; i++) {
    const cat = catRows[i % catRows.length]!;
    const r = await q
      .insertInto('products')
      .values({
        category_id: cat.id,
        size_set_id: set.id,
        title: `${['Relaxed', 'Boxy', 'Heavyweight', 'Washed', 'Everyday'][i % 5]} ${cat.name.replace(/s$/, '')} ${i}`,
        slug: `sample-${cat.name.toLowerCase()}-${i}`,
        description: 'Sample product for development.',
        price_cents: 1500 + ((i * 731) % 9000),
        status: 'published',
        is_featured: i <= 8 ? 1 : 0,
        published_at: new Date(Date.now() - i * 3600_000),
      })
      .executeTakeFirstOrThrow();
    const pid = Number(r.insertId);
    await q.insertInto('product_sizes').values(sizes.slice(0, 5).map((s) => ({ product_id: pid, size_id: s.id }))).execute();
    await q.insertInto('colours').values(colours.map(([name, hex], k) => ({ product_id: pid, name, hex, sort_order: k + 1 }))).execute();
    await sql`INSERT INTO stock (product_id, colour_id, size_id, on_hand)
      SELECT c.product_id, c.id, ps.size_id, MOD(c.id * 7 + ps.size_id, 12)
      FROM colours c JOIN product_sizes ps ON ps.product_id = c.product_id WHERE c.product_id = ${pid}`.execute(q);
    await sql`UPDATE products p JOIN categories c ON c.id = p.category_id
      SET p.search_text = CONCAT_WS(' ', c.name, (SELECT GROUP_CONCAT(name SEPARATOR ' ') FROM colours WHERE product_id = p.id))
      WHERE p.id = ${pid}`.execute(q);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  seed({ ownerEmail: process.env.OWNER_EMAIL ?? 'owner@adlouni.test', ownerPassword: process.env.OWNER_PASSWORD ?? 'ChangeMe-Owner-1', sampleData: process.env.NODE_ENV !== 'production' })
    .then(async () => {
      console.log('seed done');
      await db.destroy();
    })
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
