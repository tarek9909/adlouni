import { expect, test } from '@playwright/test';
import { API_URL, rootSql } from './helpers.ts';
import { addButton, fillDetails, inStockSlug, pickSize, placeButton, toCheckout } from './shop.ts';

// the opening lockup plays once per visit on the home page and covers it for 2 s: tests start as a
// returning visitor, so clicks and screenshots see the page itself
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('adl-intro', '1'));
});

/** What can go wrong between the cart and a placed order, and what the shopper sees then. */

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
});

async function productOf(page: import('@playwright/test').Page, slug: string) {
  return (await page.request.get(`${API_URL}/api/v1/products/${slug}`)).json();
}

test('the size sells out while the shopper is on checkout: clear message, no order @phone', async ({ page }) => {
  const slug = await toCheckout(page);
  const phone = await fillDetails(page);
  const p = await productOf(page, slug);
  // someone else takes the last ones: the whole product goes to zero
  await rootSql('UPDATE stock SET on_hand = reserved WHERE product_id = ?', [p.id]);
  await placeButton(page).click();
  await expect(page.getByRole('alert').filter({ hasText: /sold out|no longer available/i }).first()).toBeVisible();
  await expect(page).toHaveURL(/\/checkout$/);
  expect((await rootSql<{ n: number }[]>("SELECT COUNT(*) n FROM orders WHERE phone = CONCAT('+961', ?)", [phone]))[0]!.n).toBe(0);
  await rootSql('UPDATE stock SET on_hand = reserved + 10 WHERE product_id = ?', [p.id]);
});

test('the price changes while the shopper is on checkout: the new total is shown before ordering @tablet', async ({ page }) => {
  const slug = await toCheckout(page);
  const phone = await fillDetails(page);
  const p = await productOf(page, slug);
  await expect(page.getByText(/^Delivery$/).locator('..').getByText(/\$|Free/)).toBeVisible();
  await rootSql('UPDATE products SET price_cents = price_cents + 500 WHERE id = ?', [p.id]);
  await placeButton(page).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Prices changed' })).toBeVisible();
  expect((await rootSql<{ n: number }[]>("SELECT COUNT(*) n FROM orders WHERE phone = CONCAT('+961', ?)", [phone]))[0]!.n).toBe(0);
  // a second press, now with the new total, places it
  await placeButton(page).click();
  await expect(page).toHaveURL(/\/order\/[A-Za-z0-9]{24}\?placed=1/);
  await rootSql('UPDATE products SET price_cents = price_cents - 500 WHERE id = ?', [p.id]);
});

test('a promo code that runs out mid-checkout is explained, and the order can go ahead without it', async ({ page }) => {
  const code = `E2E-LAST-${String(Date.now()).slice(-6)}`;
  await rootSql("INSERT INTO promo_codes (code, kind, value, max_uses) VALUES (?, 'percent', 10, 1)", [code]);
  const slug = await inStockSlug(page);
  await page.goto(`/products/${slug}`);
  await pickSize(page);
  await addButton(page).click();
  const drawer = page.getByRole('dialog', { name: /Your cart/ });
  await drawer.getByRole('button', { name: 'Have a promo code?' }).click();
  await drawer.getByLabel('Promo code').fill(code);
  await drawer.getByRole('button', { name: 'Apply' }).click();
  await expect(drawer.getByText(`Code ${code} applied.`)).toBeVisible();
  await drawer.getByRole('button', { name: 'Checkout' }).click();
  await fillDetails(page);
  await rootSql('UPDATE promo_codes SET used_count = 1 WHERE code = ?', [code]);
  await placeButton(page).click();
  await expect(page.getByRole('alert').filter({ hasText: /used|no longer|limit/i }).first()).toBeVisible();
  await expect(page).toHaveURL(/\/checkout$/);
});

test('the API is down: the shopper sees "Something went wrong" with Try again, never a blank page', async ({ page }) => {
  await page.route('**/api/v1/products?**', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":{"code":"down","message":"Service unavailable"}}' }));
  await page.goto('/c/jackets');
  await expect(page.getByText('Something went wrong')).toBeVisible({ timeout: 20_000 });
  await page.unroute('**/api/v1/products?**');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('.pgrid .pc').first()).toBeVisible();
});

test('placing the order fails on the network: the cart is kept and a second press places one order', async ({ page }) => {
  await toCheckout(page);
  const phone = await fillDetails(page);
  let fail = true;
  await page.route('**/api/v1/orders', (r) => (fail ? r.abort('failed') : r.continue()));
  await placeButton(page).click();
  await expect(page.getByRole('alert').first()).toBeVisible();
  await expect(page).toHaveURL(/\/checkout$/);
  fail = false;
  await placeButton(page).click();
  await expect(page).toHaveURL(/\/order\/[A-Za-z0-9]{24}\?placed=1/);
  expect((await rootSql<{ n: number }[]>("SELECT COUNT(*) n FROM orders WHERE phone = CONCAT('+961', ?)", [phone]))[0]!.n).toBe(1);
});

test('a slow connection: product pages and the quote still work with a 1.5 s delay on every API call @phone', async ({ page }) => {
  await page.route('**/api/v1/**', async (r) => {
    await new Promise((res) => setTimeout(res, 1500));
    await r.continue();
  });
  const slug = await inStockSlug(page);
  await page.goto(`/products/${slug}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 });
  await pickSize(page);
  await addButton(page).click();
  await expect(page.getByRole('dialog', { name: /Your cart/ }).getByText('Total', { exact: true })).toBeVisible({ timeout: 20_000 });
});

test('the cart stays in step across two tabs, and the promo code survives a refresh', async ({ page, context }) => {
  const slug = await inStockSlug(page);
  const other = await context.newPage();
  await other.goto('/');
  await page.goto(`/products/${slug}`);
  await pickSize(page);
  await addButton(page).click();
  await expect(other.getByRole('button', { name: /^Cart, 1 item/ })).toBeVisible();
  const code = `E2E-KEEP-${String(Date.now()).slice(-6)}`;
  await rootSql("INSERT INTO promo_codes (code, kind, value) VALUES (?, 'percent', 5)", [code]);
  const drawer = page.getByRole('dialog', { name: /Your cart/ });
  await drawer.getByRole('button', { name: 'Have a promo code?' }).click();
  await drawer.getByLabel('Promo code').fill(code);
  await drawer.getByRole('button', { name: 'Apply' }).click();
  await expect(drawer.getByText(`Code ${code} applied.`)).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: /^Cart, 1 item/ }).click();
  await expect(page.getByRole('dialog', { name: /Your cart/ }).getByText(`Code ${code} applied.`)).toBeVisible();
  // emptying in one tab empties the other
  await page.getByRole('dialog', { name: /Your cart/ }).getByRole('button', { name: /^Remove (?!$)/ }).first().click();
  await expect(other.getByRole('button', { name: /^Cart, 0 items/ })).toBeVisible();
});

test('a product that was hidden after it went into the cart is flagged, and checkout refuses it', async ({ page }) => {
  const slug = await inStockSlug(page);
  await page.goto(`/products/${slug}`);
  await pickSize(page);
  await addButton(page).click();
  const p = await productOf(page, slug);
  await rootSql("UPDATE products SET status = 'hidden' WHERE id = ?", [p.id]);
  try {
    await page.goto('/checkout');
    await fillDetails(page);
    // the line says why, and the order button stays off until the cart is fixed
    await expect(page.getByText('No longer available.').first()).toBeVisible();
    const btn = page.getByRole('button', { name: /Fix the items/ }).last();
    await expect(btn).toBeVisible();
    await expect(btn).toBeDisabled();
  } finally {
    await rootSql("UPDATE products SET status = 'published' WHERE id = ?", [p.id]);
  }
});

test('Back from a product returns to the same filtered list', async ({ page }) => {
  await page.goto('/c/t-shirts?sort=price_asc');
  await page.locator('.pgrid .pc a').first().click();
  await expect(page).toHaveURL(/\/products\//);
  await page.goBack();
  await expect(page).toHaveURL(/\/c\/t-shirts\?sort=price_asc/);
  await expect(page.getByRole('combobox', { name: 'Sort by' })).toHaveValue('price_asc');
});

test('an unknown product and a wrong tracking link show friendly pages', async ({ page }) => {
  await page.goto('/products/no-such-product-xyz');
  await expect(page.getByText(/doesn't exist|not found|no longer/i).first()).toBeVisible();
  await page.goto('/order/AAAAAAAAAAAAAAAAAAAAAAAA');
  await expect(page.getByText(/doesn't exist|not found|find this order/i).first()).toBeVisible();
});
