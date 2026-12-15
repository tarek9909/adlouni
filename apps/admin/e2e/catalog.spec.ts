import { expect, test } from '@playwright/test';
import { rootSql, signIn } from './helpers.ts';

const uid = () => String(Date.now()).slice(-7);

/**
 * Audit P3.11 and P9.1 in the browser. Written against the real screens; not run in the worktree
 * session (no Docker there), so run it with the other dashboard specs.
 */
test('categories: sub-categories drag within their group; an unused category is deleted, a used one is refused', async ({ page }) => {
  const t = uid();
  await rootSql('INSERT INTO categories (name, slug, sort_order) VALUES (?, ?, 9000)', [`Drag Top ${t}`, `drag-top-${t}`]);
  const [top] = await rootSql<{ id: number }[]>('SELECT id FROM categories WHERE slug = ?', [`drag-top-${t}`]);
  const id = top!.id;
  await rootSql('INSERT INTO categories (name, slug, parent_id, sort_order) VALUES (?, ?, ?, 9001), (?, ?, ?, 9002)', [`Kid A ${t}`, `kid-a-${t}`, id, `Kid B ${t}`, `kid-b-${t}`, id]);
  await signIn(page);
  await page.goto('/categories');
  const group = page.getByText(`Drag Top ${t}`).locator('xpath=ancestor::li[1]');
  const kids = group.locator('ul li');
  await expect(kids.nth(0)).toContainText(`Kid A ${t}`);
  // keyboard drag: focus the handle of the first sub-category, Space, ArrowDown, Space
  await kids.nth(0).getByRole('button', { name: 'Drag to reorder' }).focus();
  await page.keyboard.press('Space');
  await page.waitForTimeout(250);
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(250);
  await page.keyboard.press('Space');
  await expect.poll(async () => (await rootSql<{ slug: string }[]>('SELECT slug FROM categories WHERE parent_id = ? ORDER BY sort_order', [id])).map((r) => r.slug)).toEqual([`kid-b-${t}`, `kid-a-${t}`]);
  await page.reload();
  await expect(group.locator('ul li').nth(0)).toContainText(`Kid B ${t}`);

  // a category with sub-categories cannot be deleted; empty ones can
  await expect(page.getByRole('button', { name: `Delete Drag Top ${t}` })).toBeDisabled();
  await page.getByRole('button', { name: `Delete Kid A ${t}` }).click();
  await page.getByRole('button', { name: 'Delete category' }).click();
  await expect(page.getByText(`Kid A ${t}`)).toHaveCount(0);
  await page.getByRole('button', { name: `Delete Kid B ${t}` }).click();
  await page.getByRole('button', { name: 'Delete category' }).click();
  await page.getByRole('button', { name: `Delete Drag Top ${t}` }).click();
  await page.getByRole('button', { name: 'Delete category' }).click();
  await expect(page.getByText(`Drag Top ${t}`)).toHaveCount(0);
});

test('product page at phone width: typed stock and an edited price show both save buttons @phone', async ({ page }) => {
  await signIn(page);
  const [p] = await rootSql<{ id: number }[]>("SELECT id FROM products WHERE status = 'published' ORDER BY id LIMIT 1");
  await page.goto(`/products/${p!.id}`);
  const cell = page.getByLabel(/on hand$/).first();
  await cell.fill('11');
  await page.getByLabel('Price', { exact: true }).fill('99');
  await expect(page.getByRole('button', { name: 'Save product' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save stock' })).toBeVisible();
  await page.getByRole('button', { name: 'Discard' }).click();
  await expect(page.getByRole('button', { name: 'Save product' })).toHaveCount(0);
});
