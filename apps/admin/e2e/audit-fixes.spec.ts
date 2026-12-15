import { expect, test } from '@playwright/test';
import { rootSql, signIn } from './helpers.ts';

// browser checks for the audit fixes (docs/audit-fixes-plan.md)

test('Activity log: "All time" stays selected (P5.1)', async ({ page }) => {
  await signIn(page);
  await page.goto('/activity');
  await page.getByLabel('Period').click();
  await page.getByRole('option', { name: 'All time' }).click();
  await expect(page.getByLabel('Period')).toContainText('All time');
  await expect(page).toHaveURL(/days=all/);
  await page.reload();
  await expect(page.getByLabel('Period')).toContainText('All time'); // it used to snap back to "Last 7 days"
});

test('Staff: a person opens from the keyboard (P5.4)', async ({ page }) => {
  await signIn(page);
  await page.goto('/staff');
  const row = page.getByRole('row').nth(1);
  await expect(row).toBeVisible();
  await row.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('Product page: Published, Draft and Hidden are on the page, and Hidden takes effect (P3.1)', async ({ page }) => {
  await signIn(page);
  const [p] = await rootSql<{ id: number; slug: string }[]>("SELECT id, slug FROM products WHERE status = 'published' ORDER BY id LIMIT 1");
  await page.goto(`/products/${p!.id}`);
  const hidden = page.getByRole('radio', { name: 'Hidden' });
  await expect(page.getByRole('radio', { name: 'Draft' })).toBeVisible();
  await hidden.click();
  await page.getByRole('button', { name: 'Save product' }).click();
  await expect.poll(async () => (await rootSql<{ status: string }[]>('SELECT status FROM products WHERE id = ?', [p!.id]))[0]!.status).toBe('hidden');
  // and back
  await page.getByRole('radio', { name: 'Published' }).click();
  await page.getByRole('button', { name: 'Save product' }).click();
  await expect.poll(async () => (await rootSql<{ status: string }[]>('SELECT status FROM products WHERE id = ?', [p!.id]))[0]!.status).toBe('published');
});

test('Orders: an order that was delivered cannot be moved to Returned by hand (P1.2)', async ({ page, request }) => {
  const { placeOrder } = await import('./helpers.ts');
  await signIn(page);
  const o = await placeOrder(request);
  await rootSql("UPDATE orders SET status = 'delivered', delivered_at = UTC_TIMESTAMP(3) WHERE id = ?", [o.id]);
  await page.goto(`/orders/${o.id}`);
  await expect(page.getByRole('button', { name: /Return or exchange/i }).first()).toBeVisible();
  // no "Returned" move is offered for a delivered order
  await expect(page.getByRole('button', { name: /^Mark returned$|^Returned$/i })).toHaveCount(0);
});
