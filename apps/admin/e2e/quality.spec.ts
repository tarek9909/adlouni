import { expect, test } from '@playwright/test';
import { expectAccessible, still } from '../../../tests/lib/a11y.ts';
import { signIn } from './helpers.ts';

/** Accessibility on every dashboard page, and reference screenshots of the screens whose content is fixed. */
const PAGES = ['/', '/orders', '/customers', '/products', '/products/new', '/categories', '/sizes', '/promotions', '/promotions/new', '/codes', '/loyalty', '/home-page', '/pages', '/delivery', '/reports', '/settings', '/staff', '/activity'];

test('the sign-in page and every dashboard page pass the accessibility scan @phone @tablet', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/login');
  await expectAccessible(page, '/login');
  await signIn(page);
  for (const url of PAGES) {
    await page.goto(url);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expectAccessible(page, url);
  }
});

test('reference screenshots: sign-in, new product, new promotion @phone @tablet', async ({ page }) => {
  const opts = { maxDiffPixelRatio: 0.02 };
  await page.goto('/login');
  await still(page);
  await expect(page).toHaveScreenshot('login.png', opts);
  await signIn(page);
  for (const [url, name] of [
    ['/products/new', 'new-product.png'],
    ['/promotions/new', 'new-promotion.png'],
  ] as const) {
    await page.goto(url);
    await still(page);
    // the sidebar badge counts new orders, which other tests change
    await expect(page).toHaveScreenshot(name, { ...opts, mask: [page.getByRole('navigation', { name: 'Main' })] });
  }
});
