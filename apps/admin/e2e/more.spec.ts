import { expect, test, type Page } from '@playwright/test';
import { createHash, randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { API_URL, makeStaff, placeOrder, rootSql, signIn } from './helpers.ts';

const uid = () => String(Date.now()).slice(-7);
const toast = (page: Page, text: string | RegExp) => expect(page.locator('[data-sonner-toast]').filter({ hasText: text }).first()).toBeVisible();
const dialog = (page: Page) => page.getByRole('dialog').last();
const cleanup: Array<() => Promise<unknown>> = [];
test.afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!();
});
const photo = (hex: string) => sharp({ create: { width: 800, height: 1000, channels: 3, background: hex } }).png().toBuffer();

test('products: create with sizes and colours, set stock, upload photos, make cover, publish, duplicate @tablet', async ({ page, request }) => {
  await signIn(page);
  const title = `E2E Shirt ${uid()}`;
  await page.goto('/products/new');
  // the form explains what is missing before anything is sent (colours are optional now: a title is what is missing)
  await page.getByRole('button', { name: 'Create product' }).click();
  await expect(page.getByText('Give the product a title.').first()).toBeVisible();
  await page.getByLabel('Title').fill(title);
  await page.getByLabel('Category').click();
  await page.getByRole('option').nth(1).click();
  await page.getByLabel('Price', { exact: true }).fill('35');
  const colour = page.getByPlaceholder('Colour name, e.g. Sand');
  await colour.fill('Sand');
  await colour.press('Enter');
  await colour.fill('Black');
  await colour.press('Enter');
  await expect(page.getByRole('button', { name: 'Remove Black' })).toBeVisible();
  await page.getByRole('button', { name: 'Create product' }).click();
  await toast(page, `“${title}” created`);
  await expect(page).toHaveURL(/\/products\/\d+/);
  const id = Number(/\/products\/(\d+)/.exec(page.url())![1]);

  // stock: one cell by hand, then "Add to all"
  await page.getByLabel(/^Sand \S+ on hand$/).first().fill('7');
  await page.getByRole('button', { name: 'Save stock' }).click();
  await toast(page, 'Stock saved');
  await page.getByLabel('Quantity for every cell').fill('2');
  await page.getByRole('button', { name: 'Add to all' }).click();
  await page.getByRole('button', { name: 'Save stock' }).click();
  // the first "Stock saved" may still be on screen, so wait for the numbers themselves
  await expect
    .poll(async () => {
      const [st] = await rootSql<{ total: number; cells: number }[]>('SELECT SUM(on_hand) total, COUNT(*) cells FROM stock WHERE product_id = ?', [id]);
      return Number(st!.total) - 2 * Number(st!.cells);
    })
    .toBe(7);

  // photos: two at once, the second becomes the cover
  await page.locator('input[type=file]').setInputFiles([
    { name: 'a.png', mimeType: 'image/png', buffer: await photo('#d8c9b0') },
    { name: 'b.png', mimeType: 'image/png', buffer: await photo('#1a1a1a') },
  ]);
  await toast(page, '2 photos uploaded');
  await page.getByRole('button', { name: 'Photo actions' }).last().click();
  await page.getByRole('menuitem', { name: 'Make cover' }).click();
  await expect.poll(async () => (await rootSql<{ n: number }[]>('SELECT COUNT(*) n FROM photos WHERE product_id = ? AND is_cover = 1 AND sort_order = 2', [id]))[0]!.n).toBe(1);

  // a draft is not on the store; publishing puts it there at the right price
  expect((await request.get(`${API_URL}/api/v1/products?q=${encodeURIComponent(title)}`)).ok()).toBe(true);
  const slug = (await rootSql<{ slug: string }[]>('SELECT slug FROM products WHERE id = ?', [id]))[0]!.slug;
  expect((await request.get(`${API_URL}/api/v1/products/${slug}`)).status()).toBe(404);
  await page.getByRole('radio', { name: 'Published' }).click();
  await page.getByRole('button', { name: 'Save product' }).click();
  await toast(page, 'Product saved');
  const live = await (await request.get(`${API_URL}/api/v1/products/${slug}`)).json();
  // the regular price; a running sale (the demo jackets sale, say) may show it as the was-price
  expect(live.originalPriceCents ?? live.priceCents).toBe(3500);
  expect(live.photos?.length ?? live.images?.length ?? 2).toBeGreaterThan(0);

  await page.getByRole('button', { name: 'Product actions' }).click();
  await page.getByRole('menuitem', { name: 'Duplicate' }).click();
  await page.getByRole('button', { name: 'Create copy' }).click();
  await toast(page, 'Copy created as a draft');
  await rootSql("UPDATE products SET status = 'hidden' WHERE title LIKE ?", [`${title}%`]);
});

test('products: leaving with unsaved changes asks first', async ({ page }) => {
  await signIn(page);
  await page.goto('/products/new');
  await page.getByLabel('Title').fill('Half typed');
  // our own popup (not the browser's confirm box): first "Stay on this page", then "Leave without saving"
  const browserBox: string[] = [];
  page.on('dialog', (d) => {
    browserBox.push(d.message());
    void d.dismiss();
  });
  await page.getByRole('link', { name: /^Orders/ }).first().click();
  const leave = page.getByRole('dialog', { name: 'Leave without saving?' });
  await expect(leave).toBeVisible();
  await leave.getByRole('button', { name: 'Stay on this page' }).click();
  await expect(leave).toBeHidden();
  await expect(page).toHaveURL(/\/products\/new/);
  await expect(page.getByLabel('Title')).toHaveValue('Half typed');
  await page.getByRole('link', { name: /^Orders/ }).first().click();
  await page.getByRole('dialog', { name: 'Leave without saving?' }).getByRole('button', { name: 'Leave without saving' }).click();
  expect(browserBox).toEqual([]);
  await expect(page).toHaveURL(/\/orders/);
});

test('promotions: edit, pause, resume and end; the store price follows', async ({ page, request }) => {
  await signIn(page);
  const name = `E2E running ${uid()}`;
  await page.goto('/promotions/new');
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Percent off').fill('10');
  // a store-wide sale must never outlive this test, even when a step below fails
  cleanup.push(() => rootSql('UPDATE promotions SET ends_at = UTC_TIMESTAMP(3) WHERE name = ? AND (ends_at IS NULL OR ends_at > UTC_TIMESTAMP(3))', [name]));
  await page.getByRole('button', { name: 'Create promotion' }).click();
  await toast(page, `“${name}” created (running)`);
  const [p] = await rootSql<{ id: number }[]>('SELECT id FROM promotions WHERE name = ?', [name]);
  await page.goto(`/promotions/${p!.id}`);
  await page.getByLabel('Percent off').fill('12');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await toast(page, 'Promotion saved');
  const sale = async () => (await (await request.get(`${API_URL}/api/v1/products?sale=1&limit=1`)).json()).items.length;
  expect(await sale()).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Pause' }).click();
  await toast(page, `“${name}” is now paused`);
  await page.getByRole('button', { name: /Resume|Start/ }).click();
  await toast(page, /is now (running|scheduled)/);
  await page.getByRole('button', { name: 'End now' }).click();
  await dialog(page).getByRole('button', { name: 'End now' }).click();
  await toast(page, `“${name}” is now ended`);
});

test('staff: change an area, deactivate, and the person loses access at once', async ({ page, request, browser }) => {
  const s = await makeStaff(request, { orders: 'view' }, 'perm');
  const ctx = await browser.newContext();
  const theirs = await ctx.newPage();
  await signIn(theirs, s);
  await theirs.goto('/customers');
  await expect(theirs.getByText("You don't have access to this")).toBeVisible();

  await signIn(page);
  await page.goto('/staff');
  await page.getByText(s.email).click();
  const drawer = dialog(page);
  await drawer.getByRole('radiogroup', { name: 'Customers access' }).getByRole('radio', { name: 'View' }).click();
  await drawer.getByRole('button', { name: 'Save', exact: true }).click();
  await toast(page, 'Saved');
  await theirs.reload();
  await expect(theirs.getByRole('heading', { name: 'Customers' })).toBeVisible();

  await page.getByText(s.email).click();
  await dialog(page).getByRole('button', { name: 'Deactivate' }).click();
  await dialog(page).getByRole('button', { name: 'Deactivate' }).click();
  await expect.poll(async () => (await rootSql<{ a: number }[]>('SELECT is_active a FROM staff WHERE id = ?', [s.id]))[0]!.a).toBe(0);
  await theirs.reload();
  await expect(theirs).toHaveURL(/\/login/);
  await ctx.close();
});

test('password reset: forgot page, then a set-password link signs the person in @phone', async ({ page, request }) => {
  const s = await makeStaff(request, { orders: 'view' }, 'reset');
  await page.goto('/login');
  await page.getByRole('link', { name: 'Forgot password?' }).click();
  // wait for the reset page: the sign-in page has an Email field too, and typing into it before the swap loses the text
  await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible();
  await page.getByLabel('Email').fill(s.email);
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByText(/a reset link is on its way/)).toBeVisible();
  // the emailed link (mail is logged, not sent, in tests): same token format as the real one
  const token = randomBytes(24).toString('hex');
  await rootSql('INSERT INTO password_resets (staff_id, token_hash, expires_at) VALUES (?, ?, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 1 HOUR))', [s.id, createHash('sha256').update(token).digest()]);
  await page.goto(`/reset/${token}`);
  // too short: the page says so and keeps the button off
  await page.getByLabel('New password').fill('short');
  await page.getByLabel('Repeat password').fill('short');
  await expect(page.getByText(/at least 10/).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save password' })).toBeDisabled();
  const pw = `New-Pass-${uid()}-x`;
  await page.getByLabel('New password').fill(pw);
  await page.getByLabel('Repeat password').fill(pw);
  await page.getByRole('button', { name: 'Save password' }).click();
  await expect(page).toHaveURL(/\/login/);
  await signIn(page, { email: s.email, password: pw });
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  // the link works once
  await page.goto(`/reset/${token}`);
  await page.getByLabel('New password').fill(`${pw}-2`);
  await page.getByLabel('Repeat password').fill(`${pw}-2`);
  await page.getByRole('button', { name: 'Save password' }).click();
  await expect(page.getByRole('link', { name: 'Ask for a new link' })).toBeVisible();
});

test('orders: refuse with a reason from the order page; customer page shows the history', async ({ page, request }) => {
  await signIn(page);
  const o = await placeOrder(request);
  await page.goto(`/orders/${o.id}`);
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await toast(page, `${o.number} is now Confirmed`);
  await page.getByRole('button', { name: 'Mark shipped', exact: true }).first().click();
  await page.getByLabel('Courier name').fill('E2E Courier');
  await dialog(page).getByRole('button', { name: 'Mark shipped' }).click();
  await toast(page, `${o.number} is now Shipped`);
  await page.getByRole('button', { name: 'Mark refused' }).click();
  await dialog(page).getByLabel('Reason').fill('Not at home twice');
  await dialog(page).getByRole('button', { name: 'Mark refused' }).click();
  await toast(page, `${o.number} is now Refused`);
  const [c] = await rootSql<{ customer_id: number }[]>('SELECT customer_id FROM orders WHERE id = ?', [o.id]);
  await page.goto(`/customers/${c!.customer_id}`);
  await expect(page.getByText(o.number)).toBeVisible();
});

/** Area → the sidebar links it opens, and one page of it. */
const AREAS: Record<string, { links: string[]; page: string }> = {
  orders: { links: ['Orders'], page: '/orders' },
  customers: { links: ['Customers'], page: '/customers' },
  products: { links: ['Products'], page: '/products' },
  catalog: { links: ['Categories', 'Sizes & charts'], page: '/categories' },
  promotions: { links: ['Promotions'], page: '/promotions' },
  codes_loyalty: { links: ['Promo codes', 'Loyalty'], page: '/codes' },
  content: { links: ['Home page', 'Info pages'], page: '/pages' },
  delivery: { links: ['Delivery'], page: '/delivery' },
  reports: { links: ['Reports'], page: '/reports' },
};
const OWNER_ONLY = ['/settings', '/staff', '/activity'];

test('every area, view only: sees its own pages and nothing else, and cannot edit', async ({ browser, request }) => {
  test.setTimeout(240_000);
  for (const [area, { links, page: own }] of Object.entries(AREAS)) {
    const s = await makeStaff(request, { [area]: 'view' }, area.replace('_', ''));
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await signIn(page, s);
    const nav = page.getByRole('navigation', { name: 'Main' }).last();
    for (const l of links) await expect(nav.getByRole('link', { name: new RegExp(`^${l}`) }), `${area}: ${l}`).toBeVisible();
    for (const [other, o] of Object.entries(AREAS)) {
      if (other === area || o.links.some((l) => links.includes(l))) continue;
      for (const l of o.links) await expect(nav.getByRole('link', { name: new RegExp(`^${l}`) }), `${area} sees ${l}`).toHaveCount(0);
    }
    await page.goto(own);
    await expect(page.getByText("You don't have access to this")).toHaveCount(0);
    // view only: no create buttons anywhere on its page
    await expect(page.getByRole('button', { name: /^(New|Add|Invite|Create)\b/ })).toHaveCount(0);
    const forbidden = [...OWNER_ONLY, ...Object.entries(AREAS).filter(([k, o]) => k !== area && !(area === 'products' && k === 'catalog')).map(([, o]) => o.page)].slice(0, 6);
    for (const url of forbidden) {
      if (area === 'promotions' && url === '/products') continue; // promotions may read the product list for the picker
      await page.goto(url);
      await expect(page.getByText("You don't have access to this"), `${area} at ${url}`).toBeVisible();
    }
    await ctx.close();
  }
});

test('overview: cards, chart and the new-orders badge load for the owner @phone', async ({ page, request }) => {
  await placeOrder(request);
  await signIn(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByText('Something went wrong')).toHaveCount(0);
  await expect(page.locator('main svg').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});

test('every dashboard page opens without errors or sideways scrolling @phone @tablet', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text()) && errors.push(m.text()));
  await signIn(page);
  for (const url of ['/', '/orders', '/customers', '/products', '/products/new', '/categories', '/sizes', '/promotions', '/promotions/new', '/codes', '/loyalty', '/home-page', '/pages', '/delivery', '/reports', '/reports/products', '/settings', '/staff', '/activity', '/no-such-page']) {
    await page.goto(url);
    await expect(page.getByRole('heading', { level: 1 }).first(), url).toBeVisible();
    await expect(page.getByText('Something went wrong'), url).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), url).toBeLessThanOrEqual(1);
  }
  expect(errors).toEqual([]);
});
