import { expect, test, type Page } from '@playwright/test';
import { placeOrder, rootSql, signIn } from './helpers.ts';

const uid = () => String(Date.now()).slice(-7);
const toast = (page: Page, text: string | RegExp) => expect(page.locator('[data-sonner-toast]').filter({ hasText: text }).first()).toBeVisible();
const dialog = (page: Page) => page.getByRole('dialog').last();

test.beforeEach(async ({ page }) => {
  await signIn(page);
});

let cleanupSize: string | null = null;
test.afterEach(async () => {
  if (!cleanupSize) return;
  const sizes = await rootSql<{ id: number }[]>('SELECT id FROM sizes WHERE label IN (?, ?) AND id NOT IN (SELECT size_id FROM order_items)', [cleanupSize, `${cleanupSize}X`]);
  for (const { id } of sizes) {
    await rootSql('DELETE FROM stock WHERE size_id = ?', [id]);
    await rootSql('DELETE FROM product_sizes WHERE size_id = ?', [id]);
    await rootSql('DELETE FROM sizes WHERE id = ?', [id]);
  }
  cleanupSize = null;
});

test('categories: create, edit, hide, reorder by keyboard', async ({ page }) => {
  const name = `E2E Cat ${uid()}`;
  await page.goto('/categories');
  await page.getByRole('button', { name: 'New category' }).click();
  await dialog(page).getByLabel('Name').fill(name);
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await toast(page, `${name} created`);
  await page.getByRole('button', { name: `Edit ${name}` }).click();
  await dialog(page).getByRole('switch').click();
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await toast(page, 'Category saved');
  await expect(page.locator('li', { hasText: name }).getByText('Hidden')).toBeVisible();
  // keyboard drag: move it up one place
  const handle = page.locator('li', { hasText: name }).getByRole('button', { name: 'Drag to reorder' }).first();
  await handle.focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Space');
  await page.waitForTimeout(500);
  await page.reload();
  await expect(page.locator('li', { hasText: name })).toBeVisible();
});

test('sizes: add a size, rename it, create a size chart', async ({ page }) => {
  const label = `Z${uid().slice(-4)}`;
  // the new size would otherwise stay in the Clothing set for every later test and screenshot
  cleanupSize = label;
  await page.goto('/sizes');
  const card = page.locator('section', { hasText: 'Clothing' }).first();
  await card.getByPlaceholder('Add a size, e.g. 4XL').fill(label);
  await card.getByRole('button', { name: 'Add' }).click();
  await toast(page, `${label} added`);
  await card.getByRole('button', { name: `Rename ${label}` }).click();
  await dialog(page).getByLabel('Size label').fill(`${label}X`);
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await toast(page, 'Size renamed');
  await page.getByRole('button', { name: 'New chart' }).click();
  await dialog(page).getByLabel('Name').fill(`E2E chart ${uid()}`);
  await dialog(page).getByLabel('S Chest (cm)').fill('100');
  await dialog(page).getByRole('button', { name: 'Save chart' }).click();
  await toast(page, 'Size chart saved');
});

test('products: filters, bulk feature and unfeature, edit price with conflict protection', async ({ page }) => {
  await page.goto('/products?status=published');
  await expect(page.getByRole('combobox', { name: 'Visibility' })).toHaveText('Published');
  const first = page.locator('tbody tr').first();
  await first.getByRole('checkbox').click();
  await page.getByRole('button', { name: 'Feature', exact: true }).click();
  await toast(page, /1 product featured/);
  await first.getByRole('checkbox').click();
  await page.getByRole('button', { name: 'Unfeature' }).click();
  await toast(page, /1 product unfeatured/);
  await first.click();
  await expect(page).toHaveURL(/\/products\/\d+/);
  const price = page.getByLabel('Price');
  const old = await price.inputValue();
  await price.fill('77.50');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await toast(page, 'Product saved');
  await price.fill(old);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await toast(page, 'Product saved');
});

test('promo codes: create one, create many, disable and enable', async ({ page }) => {
  const code = `E2E${uid()}`;
  await page.goto('/codes');
  await page.getByRole('button', { name: 'New code' }).click();
  await dialog(page).getByLabel(/^Code/).fill(code);
  await dialog(page).getByRole('button', { name: 'Create code' }).click();
  await toast(page, `Code ${code} created`);
  await page.getByPlaceholder('Search code').fill(code);
  await expect(page.getByText(code, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: `Actions for ${code}` }).click();
  await page.getByRole('menuitem', { name: 'Disable' }).click();
  await toast(page, `${code} is now disabled`);
  await page.getByRole('button', { name: `Actions for ${code}` }).click();
  await page.getByRole('menuitem', { name: 'Enable' }).click();
  await toast(page, `${code} is now active`);
  await page.getByRole('button', { name: 'Create many' }).click();
  await dialog(page).getByLabel('Prefix').fill(`B${uid().slice(-5)}`);
  await dialog(page).getByLabel('How many').fill('3');
  await dialog(page).getByRole('button', { name: /Create 3 codes/ }).click();
  await expect(dialog(page).getByText('3 codes created.')).toBeVisible();
  const dl = page.waitForEvent('download');
  await dialog(page).getByRole('button', { name: 'Download CSV' }).click();
  expect((await dl).suggestedFilename()).toMatch(/-codes\.csv$/);
});

test('loyalty: edit a rule, toggle it, preview and create a campaign', async ({ page }) => {
  await page.goto('/loyalty');
  await page.getByRole('button', { name: 'Add rule' }).click();
  const name = `E2E rule ${uid()}`;
  await dialog(page).getByLabel('Name').fill(name);
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await toast(page, 'Rule created');
  const row = page.locator('li', { hasText: name });
  await row.getByRole('switch').click();
  await expect(row.getByText('Off', { exact: true })).toBeVisible();
  // a campaign in four steps: who, the list, the gift, send; it then runs in the background
  await page.getByRole('button', { name: 'New campaign' }).click();
  await dialog(page).getByRole('radio', { name: 'Choose…' }).click();
  await dialog(page).getByLabel('Delivered orders, at least').fill('1');
  await expect(dialog(page).getByText(/^\d[\d,]* customers/)).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Next' }).click();
  await expect(dialog(page).getByRole('table')).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Next' }).click();
  await dialog(page).getByRole('radio', { name: 'One code for everyone' }).click();
  await dialog(page).getByLabel('Campaign name').fill(`E2E campaign ${uid()}`);
  await dialog(page).getByRole('button', { name: 'Next' }).click();
  await dialog(page).getByRole('button', { name: /^Send to \d/ }).click();
  await toast(page, /started/);
  // the campaign's own window opens and reaches Done
  await expect(dialog(page).getByText('Done')).toBeVisible({ timeout: 30_000 });
  await expect(dialog(page).getByRole('tab', { name: /WhatsApp list/ })).toBeVisible();
});

test('delivery: add an area, edit the fee, switch it off and on', async ({ page }) => {
  const name = `E2E Area ${uid()}`;
  await page.goto('/delivery');
  await page.getByRole('button', { name: 'Add area' }).click();
  await dialog(page).getByLabel('Area').fill(name);
  await dialog(page).getByLabel('Delivery fee').fill('3');
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await toast(page, `${name} added`);
  await page.getByRole('button', { name: `Edit ${name}` }).click();
  await dialog(page).getByLabel('Delivery fee').fill('4.5');
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await toast(page, 'Area saved');
  const row = page.locator('li', { hasText: name });
  await expect(row.getByText('$4.50')).toBeVisible();
  await row.getByRole('switch').click();
  await expect(row.getByText('Off', { exact: true })).toBeVisible();
  await row.getByRole('switch').click();
  await expect(row.getByText('Off', { exact: true })).toHaveCount(0);
  await rootSql('UPDATE delivery_areas SET is_active = 0 WHERE name = ?', [name]);
});

test('info pages: create with preview, edit, delete', async ({ page }) => {
  const title = `E2E Page ${uid()}`;
  await page.goto('/pages');
  await page.getByRole('button', { name: 'New page' }).click();
  await page.getByLabel('Title').fill(title);
  await page.getByLabel('Text').fill('# Hello\n\nSome **bold** text.\n\n- one\n- two');
  await page.getByRole('radio', { name: 'Preview' }).click();
  await expect(page.locator('strong', { hasText: 'bold' })).toBeVisible();
  await page.getByRole('button', { name: 'Create page' }).click();
  await toast(page, 'Page saved');
  await page.getByRole('radio', { name: 'Write' }).click();
  await page.getByLabel('Text').fill('Changed text');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await toast(page, 'Page saved');
  await page.getByRole('button', { name: 'Delete page' }).click();
  await dialog(page).getByRole('button', { name: 'Delete' }).click();
  await toast(page, `“${title}” deleted`);
});

test('home page: add a slide with a photo, edit, hide, delete', async ({ page }) => {
  await page.goto('/home-page');
  await page.getByRole('button', { name: 'Add slide' }).click();
  const png = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 1600;
    c.height = 700;
    const x = c.getContext('2d')!;
    x.fillStyle = '#8a9a5b';
    x.fillRect(0, 0, 1600, 700);
    return c.toDataURL('image/png').split(',')[1]!;
  });
  await dialog(page).locator('input[type=file]').setInputFiles({ name: 'slide.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  const title = `E2E Slide ${uid()}`;
  await dialog(page).getByLabel('Title').fill(title);
  await dialog(page).getByLabel(/^Button text/).fill('Shop now');
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await toast(page, 'Slide added');
  await page.getByRole('button', { name: `Edit ${title}` }).click();
  await dialog(page).getByLabel(/^Text/).fill('New in this week');
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await toast(page, 'Slide saved');
  await page.locator('li', { hasText: title }).getByRole('switch').click();
  await expect(page.locator('li', { hasText: title }).getByText('Off', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: `Edit ${title}` }).click();
  await dialog(page).getByRole('button', { name: 'Delete slide' }).click();
  await dialog(page).getByRole('button', { name: 'Delete', exact: true }).click();
  await toast(page, 'Slide deleted');
});

test('orders: edit quantities, print slips, bulk confirm', async ({ page, request }) => {
  const a = await placeOrder(request);
  const b = await placeOrder(request);
  await page.goto(`/orders/${a.id}`);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await dialog(page).getByLabel('Street').fill('Changed street 5');
  await dialog(page).getByLabel('Building').fill('Bldg 9');
  await dialog(page).getByLabel('Floor').fill('2');
  await dialog(page).getByLabel('Reference point').fill('Near the bakery');
  await dialog(page).getByLabel(/^Note/).fill('Call before delivery');
  await dialog(page).getByRole('button', { name: 'Save changes' }).click();
  await toast(page, 'Order updated');
  await expect(page.getByText('Changed street 5', { exact: true })).toBeVisible();
  await expect(page.getByText('Near the bakery', { exact: true })).toBeVisible();
  await expect(page.getByText('Call before delivery')).toBeVisible();
  await page.goto(`/orders/print?ids=${a.id},${b.id}`);
  await expect(page.getByText('Cash to collect')).toHaveCount(2);
  await page.goto('/orders?status=new');
  await page.getByRole('radio', { name: 'List' }).click();
  for (const n of [a.number, b.number]) await page.locator('tr', { hasText: n }).getByRole('checkbox').click();
  await page.getByRole('button', { name: 'Mark confirmed' }).click();
  await toast(page, '2 orders updated');
});

test('returns: a delivered order is partly returned', async ({ page, request }) => {
  const o = await placeOrder(request);
  for (const to of ['confirmed', 'shipped', 'delivered']) {
    const r = await page.request.post(`/api/v1/admin/orders/${o.id}/status`, { data: { to }, headers: { 'X-Requested-With': 'adlouni-admin' } });
    expect(r.ok()).toBe(true);
  }
  await page.goto(`/orders/${o.id}`);
  await page.getByRole('button', { name: 'Return or exchange' }).click();
  await dialog(page).getByRole('textbox', { name: /Quantity returned/ }).first().fill('1');
  await dialog(page).getByLabel(/^Reason/).fill('Too small');
  await dialog(page).getByRole('button', { name: 'Record return' }).click();
  await toast(page, /Return recorded/);
  await expect(page.getByText('Returns and exchanges')).toBeVisible();
});

test('customers: search, block and unblock', async ({ page, request }) => {
  const o = await placeOrder(request);
  const [row] = await rootSql<{ customer_id: number; phone: string }[]>('SELECT customer_id, phone FROM orders WHERE id = ?', [o.id]);
  await page.goto(`/customers?q=${row!.phone.slice(-6)}`);
  // the customer's own row (not a loading placeholder row)
  await page.locator('tbody tr', { hasText: row!.phone }).click();
  await page.getByRole('button', { name: 'Block' }).click();
  await dialog(page).getByRole('textbox').fill('E2E test block');
  await dialog(page).getByRole('button', { name: 'Block' }).click();
  await toast(page, 'Customer blocked');
  await expect(page.getByText(/They cannot order online/)).toBeVisible();
  await page.getByRole('button', { name: 'Unblock' }).click();
  await dialog(page).getByRole('button', { name: 'Unblock' }).click();
  await toast(page, 'Customer unblocked');
});

test('settings: change and restore the top bar text', async ({ page }) => {
  await page.goto('/settings');
  const box = page.getByLabel('Top bar text');
  const old = await box.inputValue();
  await box.fill(`E2E ${uid()}`);
  await page.getByRole('button', { name: 'Save settings' }).click();
  await toast(page, 'Settings saved');
  await expect(page.getByRole('button', { name: 'Save settings' })).toHaveCount(0); // saved: the bar closes
  await box.fill(old);
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByRole('button', { name: 'Save settings' })).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel('Top bar text')).toHaveValue(old);
});

test('reports: every report opens, CSV exports, activity rows expand', async ({ page }) => {
  for (const name of ['Sales over time', 'By category', 'By product', 'Sizes & colours sold', 'Promotions', 'Promo codes', 'Refused & cancelled', 'Returning customers', 'Loyalty']) {
    await page.goto('/reports');
    await page.getByRole('button', { name, exact: true }).click();
    await expect(page.getByText('Something went wrong')).toHaveCount(0);
    await expect(page.locator('table, :text("No data in this range")').first()).toBeVisible();
  }
  await page.goto('/reports/sales?range=30d');
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  expect((await dl).suggestedFilename()).toMatch(/^sales_.*\.csv$/);
  await page.goto('/activity');
  await page.locator('main li button[aria-expanded]:not([disabled])').first().click();
  await expect(page.getByText('Before').first()).toBeVisible();
});

test('command menu jumps with the keyboard', async ({ page }) => {
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.getByPlaceholder(/Search orders, products/).fill('promo');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/promotions|\/codes/);
});
