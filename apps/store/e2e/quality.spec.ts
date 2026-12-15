import { expect, test } from '@playwright/test';
import { expectAccessible, still } from '../../../tests/lib/a11y.ts';
import { API_URL } from './helpers.ts';
import { addButton, inStockSlug, pickSize } from './shop.ts';

// the opening lockup plays once per visit on the home page and covers it for 2 s: tests start as a
// returning visitor, so clicks and screenshots see the page itself
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('adl-intro', '1'));
});

/**
 * Accessibility on every store page, and reference screenshots of the key screens.
 * Screenshots: the first run records them (npx playwright test quality --update-snapshots);
 * later runs fail on a visible change and show before/after in the report.
 */
test('every store page passes the accessibility scan @phone @tablet', async ({ page }) => {
  test.setTimeout(180_000);
  const slug = await inStockSlug(page);
  for (const url of ['/', '/c/jackets', '/sale', `/products/${slug}`, '/search?q=shirt', '/pages/delivery', '/pages/faqs', '/about', '/no-such-page']) {
    await page.goto(url);
    await expect(page.locator('main')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expectAccessible(page, url);
  }
  await page.goto(`/products/${slug}`);
  await pickSize(page);
  await addButton(page).click();
  await expect(page.getByRole('dialog', { name: /Your cart/ })).toBeVisible();
  await expectAccessible(page, 'cart drawer');
  await page.getByRole('dialog', { name: /Your cart/ }).getByRole('button', { name: 'Checkout' }).click();
  await page.getByRole('button', { name: /Place order/ }).last().click(); // shows the field errors
  await expectAccessible(page, 'checkout with errors');
});

test('reference screenshots: home, list, product, info page, empty checkout @phone @tablet', async ({ page }, info) => {
  test.skip(info.project.name === 'iphone', 'one engine is enough for screenshots');
  // the cheapest jacket, so the screenshots don't depend on what earlier tests ordered
  const first = (await (await page.request.get(`${API_URL}/api/v1/products?category=jackets&sort=price_asc&limit=1`)).json()).items[0];
  // masked: live counts, dates, and the sale countdown ("Ends in 4d 23h"), which change with the clock
  const opts = { maxDiffPixelRatio: 0.02, mask: [page.locator('[aria-live]'), page.locator('time'), page.getByText(/Ends in|ends in/)] };
  await page.goto('/');
  await still(page);
  await expect(page).toHaveScreenshot('home.png', { ...opts, mask: [...opts.mask, page.getByRole('region', { name: 'Highlights' })] });
  await page.goto('/c/jackets?sort=price_asc');
  await still(page);
  await expect(page).toHaveScreenshot('list.png', opts);
  await page.goto(`/products/${first.slug}`);
  await still(page);
  // stock left changes as other tests buy
  await expect(page).toHaveScreenshot('product.png', { ...opts, mask: [...opts.mask, page.getByRole('radiogroup', { name: 'Size' })] });
  await page.goto('/pages/delivery');
  await still(page);
  await expect(page).toHaveScreenshot('info.png', opts);
  await page.goto('/checkout');
  await still(page);
  await expect(page).toHaveScreenshot('checkout-empty.png', opts);
});
