import { chromium, expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { ADMIN_URL, STORE_URL } from '../lib/env.mjs';
import { API_URL, OWNER, XRW, rootSql, signIn } from '../lib/helpers.ts';

/**
 * Whole-business journeys: staff work in the dashboard, a shopper in the store, and each
 * side sees what the other did. The shopper's page uses the project's device (desktop, or
 * an iPhone with Safari's engine); staff always use a laptop-sized Edge window.
 */
const uid = () => String(Date.now()).slice(-7);
const toast = (page: Page, text: string | RegExp) => expect(page.locator('[data-sonner-toast]').filter({ hasText: text }).first()).toBeVisible();

/** Staff work on a laptop in Edge, whichever device the shopper's project uses. */
async function staffPage(_browser: Browser) {
  const edge = await chromium.launch({ channel: 'msedge' });
  const ctx = await edge.newContext({ viewport: { width: 1440, height: 900 }, baseURL: ADMIN_URL });
  const page = await ctx.newPage();
  await signIn(page);
  return page;
}

/** The owner's API session, for setting up data quickly (each dashboard screen is tested on its own elsewhere). */
async function ownerApi(request: APIRequestContext) {
  const r = await request.post(`${API_URL}/api/v1/admin/auth/login`, { data: OWNER, headers: XRW });
  expect(r.ok()).toBe(true);
  return async (method: 'get' | 'post' | 'patch' | 'put', path: string, data?: object) => {
    const res = await request[method](`${API_URL}/api/v1/admin${path}`, { data, headers: XRW });
    if (!res.ok()) throw new Error(`${method} ${path} → ${res.status()} ${await res.text()}`);
    return res.status() === 204 ? null : res.json();
  };
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const list = (x: any): any[] => (Array.isArray(x) ? x : x.items);

async function shopperBuys(page: Page, slug: string, opts: { code?: string; phone: string }) {
  await page.goto(`${STORE_URL}/products/${slug}`);
  await page.getByRole('radiogroup', { name: 'Size' }).getByRole('radio', { disabled: false }).first().click();
  await page.locator('.bb-add').click();
  const drawer = page.getByRole('dialog', { name: /Your cart/ });
  if (opts.code) {
    await drawer.getByRole('button', { name: 'Have a promo code?' }).click();
    await drawer.getByLabel('Promo code').fill(opts.code);
    await drawer.getByRole('button', { name: 'Apply' }).click();
    await expect(drawer.getByText(`Code ${opts.code} applied.`)).toBeVisible();
  }
  await drawer.getByRole('button', { name: 'Checkout' }).click();
  await page.getByLabel('Full name').fill('Journey Shopper');
  await page.getByLabel('Mobile number').fill(opts.phone);
  await page.getByLabel('Region').selectOption({ index: 1 });
  await page.getByLabel('Street').fill('Journey street 1');
  await page.getByLabel('Building').fill('Building 2');
  await page.getByLabel('Floor').fill('1');
  await page.getByLabel('Reference point').fill('Near the school');
  await page.waitForTimeout(2100); // the bot check wants more than 2 s on the form
  await page.getByRole('button', { name: /Place order/ }).last().click();
  await expect(page).toHaveURL(/\/order\/[A-Za-z0-9]{24}\?placed=1/);
  // the order number is the label above the thank-you heading ("Order ADL-1042")
  return (await page.getByText(/^Order ADL-\d+$/).innerText()).replace(/^Order\s+/i, '').trim();
}

type Size = { id: number; label: string };

test('new product and sale in the dashboard → shopper buys with a code → staff deliver → tracking, stock and code use follow @iphone', async ({ page, browser, request }) => {
  const api = await ownerApi(request);
  const t = uid();
  const title = `Journey Jacket ${t}`;
  const jackets = list(await api('get', '/categories')).find((c: { slug: string }) => c.slug === 'jackets');
  const set = list(await api('get', '/size-sets'))[0] as { id: number; sizes: Size[] };
  const p = await api('post', '/products', { title, categoryId: jackets.id, sizeSetId: set.id, priceCents: 10000, status: 'published', sizeIds: set.sizes.slice(0, 3).map((s) => s.id), colours: [{ name: 'Black', hex: '#1A1A1A' }] });
  await api('put', `/products/${p.id}/stock`, { items: set.sizes.slice(0, 3).map((s) => ({ colourId: p.colours[0].id, sizeId: s.id, set: 5 })) });
  const code = `JOURNEY-${t}`;
  await api('post', '/codes', { code, kind: 'percent', value: 10 });

  // staff start a 20% sale on this one product from the dashboard
  const staff = await staffPage(browser);
  await staff.goto('/promotions/new');
  const promo = `Journey sale ${t}`;
  await staff.getByLabel('Name').fill(promo);
  await staff.getByLabel('Percent off').fill('20');
  await staff.getByRole('radio', { name: 'Products' }).click();
  await staff.getByPlaceholder(/Search/).last().fill(title);
  await staff.getByText(title).first().click();
  await staff.getByRole('button', { name: 'Create promotion' }).click();
  await toast(staff, `“${promo}” created (running)`);

  // the store shows the sale price right away: $80.00, was $100.00
  await page.goto(`${STORE_URL}/search?q=${encodeURIComponent(title)}`);
  const card = page.locator('main .pc').filter({ hasText: title }).first();
  await expect(card).toContainText('$80');
  await expect(card).toContainText('$100');

  const phone = `7${String(Date.now()).slice(-7)}`;
  const number = await shopperBuys(page, p.slug, { code, phone });
  const trackingUrl = page.url().replace('?placed=1', '');
  const [o] = await rootSql<{ id: number; code_discount_cents: number }[]>('SELECT id, code_discount_cents FROM orders WHERE number = ?', [number]);
  expect(o!.code_discount_cents).toBe(800); // 10% of the sale price, not of the original
  const sizeId = set.sizes[0]!.id;
  const stock = async () => (await rootSql<{ on_hand: number; reserved: number }[]>('SELECT on_hand, reserved FROM stock WHERE product_id = ? AND size_id = ?', [p.id, sizeId]))[0]!;
  expect(await stock()).toMatchObject({ on_hand: 5, reserved: 1 });

  // the order reaches the dashboard; staff take it to Delivered while the shopper watches tracking
  await staff.goto('/orders?status=new');
  await expect(staff.getByText(number)).toBeVisible();
  await staff.goto(`/orders/${o!.id}`);
  await staff.getByRole('button', { name: 'Confirm', exact: true }).click();
  await toast(staff, `${number} is now Confirmed`);
  await page.goto(trackingUrl);
  await expect(page.getByText(/Confirmed/).first()).toBeVisible();
  await staff.getByRole('button', { name: 'Mark shipped', exact: true }).first().click();
  await staff.getByLabel('Courier name').fill('Journey Courier');
  await staff.getByRole('dialog').getByRole('button', { name: 'Mark shipped' }).click();
  await toast(staff, `${number} is now Shipped`);
  expect(await stock()).toMatchObject({ on_hand: 4, reserved: 0 });
  await staff.getByRole('button', { name: 'Mark delivered', exact: true }).first().click();
  await staff.getByRole('dialog').getByRole('button', { name: 'Mark delivered' }).click();
  await expect(staff.getByText(`${number} is now Delivered`).or(staff.getByRole('dialog', { name: 'Loyalty codes issued' })).first()).toBeVisible();
  await page.reload();
  await expect(page.getByText(/Delivered/).first()).toBeVisible();

  const [c] = await rootSql<{ order_count: number }[]>("SELECT order_count FROM customers WHERE phone = CONCAT('+961', ?)", [phone]);
  expect(c!.order_count).toBe(1);
  const [used] = await rootSql<{ used_count: number }[]>('SELECT used_count FROM promo_codes WHERE code = ?', [code]);
  expect(used!.used_count).toBe(1);
  await staff.goto('/reports/sales?range=7d');
  await expect(staff.getByText('Something went wrong')).toHaveCount(0);
  await staff.context().browser()!.close();
});

test('staff hide a product → it leaves the store lists and search; publishing brings it back', async ({ page, browser, request }) => {
  const first = (await (await request.get(`${API_URL}/api/v1/products?limit=5`)).json()).items[0];
  const p = await (await request.get(`${API_URL}/api/v1/products/${first.slug}`)).json();
  const staff = await staffPage(browser);
  await staff.goto(`/products/${p.id}`);
  await staff.getByRole('radio', { name: 'Hidden' }).click();
  await staff.getByRole('button', { name: 'Save', exact: true }).click();
  await toast(staff, 'Product saved');
  try {
    await page.goto(`${STORE_URL}/products/${first.slug}`);
    await expect(page.getByText(/doesn't exist|not found|no longer/i).first()).toBeVisible();
    const after = await (await request.get(`${API_URL}/api/v1/products?limit=48`)).json();
    expect(after.items.map((c: { slug: string }) => c.slug)).not.toContain(first.slug);
    const found = await (await request.get(`${API_URL}/api/v1/search?q=${encodeURIComponent(first.title)}`)).json();
    expect((found.items ?? []).map((c: { slug: string }) => c.slug)).not.toContain(first.slug);
  } finally {
    await staff.getByRole('radio', { name: 'Published' }).click();
    await staff.getByRole('button', { name: 'Save', exact: true }).click();
    await toast(staff, 'Product saved');
  }
  await page.goto(`${STORE_URL}/products/${first.slug}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(first.title);
  await staff.context().browser()!.close();
});

test('the last unit sells → the store shows sold out; a return in the dashboard puts it back on sale', async ({ page, browser, request }) => {
  const api = await ownerApi(request);
  const t = uid();
  const set = list(await api('get', '/size-sets'))[0] as { id: number; sizes: Size[] };
  const cat = list(await api('get', '/categories'))[0];
  const p = await api('post', '/products', { title: `Journey Last One ${t}`, categoryId: cat.id, sizeSetId: set.id, priceCents: 3000, status: 'published', sizeIds: [set.sizes[0]!.id], colours: [{ name: 'Sand', hex: '#D8C9B0' }] });
  await api('put', `/products/${p.id}/stock`, { items: [{ colourId: p.colours[0].id, sizeId: set.sizes[0]!.id, set: 1 }] });
  const number = await shopperBuys(page, p.slug, { phone: `7${String(Date.now()).slice(-7)}` });
  await page.goto(`${STORE_URL}/products/${p.slug}`);
  await expect(page.getByText(/sold out/i).first()).toBeVisible();

  const [o] = await rootSql<{ id: number }[]>('SELECT id FROM orders WHERE number = ?', [number]);
  await api('post', `/orders/${o!.id}/status`, { to: 'confirmed' });
  await api('post', `/orders/${o!.id}/status`, { to: 'shipped', courier: 'J' });
  await api('post', `/orders/${o!.id}/status`, { to: 'delivered' });
  const staff = await staffPage(browser);
  await staff.goto(`/orders/${o!.id}`);
  await staff.getByRole('button', { name: 'Return or exchange' }).click();
  const dlg = staff.getByRole('dialog').last();
  await dlg.getByRole('textbox', { name: /Quantity returned/ }).first().fill('1');
  await dlg.getByLabel(/^Reason/).fill('Did not fit');
  await dlg.getByRole('button', { name: 'Record return' }).click();
  await toast(staff, /Return recorded/);
  await page.reload();
  await expect(page.getByText(/sold out/i)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Add to cart|Choose a size/ }).last()).toBeEnabled();
  await staff.context().browser()!.close();
});
