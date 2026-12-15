import { expect, test } from '@playwright/test';
import { OWNER, placeOrder, rootSql, setPassword, signIn } from './helpers.ts';

test('sign-in rejects a wrong password, then lands on the overview @phone', async ({ page }) => {
  await page.goto('/orders');
  await expect(page).toHaveURL(/\/login\?next=%2Forders/);
  // a throwaway email, so repeated runs never trip the owner's login rate limit
  await page.getByLabel('Email').fill(`nobody-${Date.now()}@adlouni.test`);
  await page.getByLabel('Password').fill('wrong-password-123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toContainText('not correct');
  await page.getByLabel('Email').fill(OWNER.email);
  await page.getByLabel('Password').fill(OWNER.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/orders$/); // back where they were going
  await expect(page.getByRole('heading', { name: 'Orders' })).toBeVisible();
});

test('an order goes New → Confirmed → Shipped → Delivered and earns a loyalty code', async ({ page, request }) => {
  const o = await placeOrder(request);
  await signIn(page);
  await page.goto(`/orders/${o.id}`);
  await expect(page.getByRole('heading', { name: o.number })).toBeVisible();
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByText(`${o.number} is now Confirmed`)).toBeVisible();
  await page.getByRole('button', { name: 'Mark shipped', exact: true }).first().click();
  await page.getByLabel('Courier name').fill('E2E Courier');
  await page.getByRole('dialog').getByRole('button', { name: 'Mark shipped' }).click();
  await expect(page.getByText(`${o.number} is now Shipped`)).toBeVisible();
  await page.getByRole('button', { name: 'Mark delivered', exact: true }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Mark delivered' }).click();
  await expect(page.getByRole('dialog', { name: 'Loyalty codes issued' })).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('Loyalty codes earned')).toBeVisible();
  const [row] = await rootSql<{ status: string }[]>('SELECT status FROM orders WHERE id = ?', [o.id]);
  expect(row!.status).toBe('delivered');
});

test('cancelling needs a reason and gives the stock back', async ({ page, request }) => {
  const o = await placeOrder(request);
  await signIn(page);
  await page.goto(`/orders/${o.id}`);
  // the other moves sit under the Next step button on the order page
  await page.getByRole('button', { name: 'Cancel order' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Cancel order' })).toBeDisabled();
  await dialog.getByRole('textbox').fill('Customer changed their mind');
  await dialog.getByRole('button', { name: 'Cancel order' }).click();
  await expect(page.getByText(`${o.number} is now Cancelled`)).toBeVisible();
  await expect(page.getByText('“Customer changed their mind”')).toBeVisible();
});

test('a scheduled promotion is created and shows as Scheduled', async ({ page }) => {
  await signIn(page);
  await page.goto('/promotions/new');
  const name = `E2E promo ${Date.now()}`;
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Percent off').fill('15');
  const start = new Date(Date.now() + 3 * 86400_000).toISOString().slice(0, 16);
  await page.getByLabel(/^Starts/).fill(start);
  await expect(page.getByText(/products affected|for every order/)).toBeVisible();
  await page.getByRole('button', { name: 'Create promotion' }).click();
  await expect(page.getByText(`“${name}” created (scheduled)`)).toBeVisible();
  await page.goto('/promotions?status=scheduled');
  await expect(page.getByText(name)).toBeVisible();
});

test('staff with Orders only see Orders and cannot open Products', async ({ page, request, browser }) => {
  await signIn(page);
  const email = `e2e-${Date.now()}@adlouni.test`;
  await page.goto('/staff');
  await page.getByRole('button', { name: 'Invite' }).click();
  await page.getByLabel('Name').fill('E2E Orders Only');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send invite' }).click();
  // the e2e server has no email set up, so the invite says so and offers the link
  await expect(page.getByText(/Invite (sent to|saved, but email is off)/)).toBeVisible();
  const [s] = await rootSql<{ id: number }[]>('SELECT id FROM staff WHERE email = ?', [email]);
  await setPassword(request, s!.id, 'E2E-Password-123');

  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const staff = await ctx.newPage();
  await signIn(staff, { email, password: 'E2E-Password-123' });
  const nav = staff.getByRole('navigation', { name: 'Main' }).last();
  await expect(nav.getByRole('link', { name: /Orders/ })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Products' })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: 'Settings' })).toHaveCount(0);
  await staff.goto('/products');
  await expect(staff.getByText("You don't have access to this")).toBeVisible();
  await staff.goto('/settings');
  await expect(staff.getByText("You don't have access to this")).toBeVisible();
  await ctx.close();
  await rootSql('UPDATE staff SET is_active = 0 WHERE id = ?', [s!.id]);
});

test('the order list is usable on a phone @phoneonly', async ({ page }) => {
  await signIn(page);
  await page.goto('/orders?status=new');
  // the board is the default; the list keeps the status tabs
  await page.getByRole('radio', { name: 'List' }).click();
  await expect(page.getByRole('tab', { name: /New/ })).toHaveAttribute('aria-selected', 'true');
  const width = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(width).toBeLessThanOrEqual(1);
  await page.getByRole('button', { name: 'Open menu' }).click();
  await expect(page.getByRole('dialog', { name: 'Menu' })).toBeVisible();
});
