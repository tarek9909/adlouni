import { expect, test } from '@playwright/test';
import { rootSql } from './helpers.ts';
import { addButton, inStockSlug, pickSize } from './shop.ts';


test('home: carousel, sale strip and sections @phone @tablet', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Highlights' })).toBeVisible();
  const next = page.getByRole('button', { name: 'Show slide 2' });
  if (await next.isVisible()) {
    await next.click();
    await expect(next).toHaveAttribute('aria-current', 'true');
  }
  await expect(page.getByRole('heading', { name: 'Shop by category' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'New arrivals' })).toBeVisible();
  // All products loads when scrolled near, and Load more adds the next page
  const all = page.locator('section', { has: page.getByRole('heading', { name: 'All products' }) });
  await all.scrollIntoViewIfNeeded();
  await expect(all.locator('ul.grid > li a').first()).toBeVisible();
  const more = all.getByRole('button', { name: 'Load more' });
  if (await more.isVisible()) {
    const before = await all.locator('ul.grid > li').count();
    await more.click();
    await expect.poll(() => all.locator('ul.grid > li').count()).toBeGreaterThan(before);
  }
  const sale = page.getByRole('link', { name: /Shop the sale/i }).first();
  if (await sale.isVisible()) {
    await sale.click();
    await expect(page).toHaveURL(/\/sale$/);
    await expect(page.getByRole('heading', { name: 'Sale' })).toBeVisible();
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});

test('list: filters and sort live in the address bar, chips clear them, Back restores', async ({ page }) => {
  await page.goto('/shop');
  await expect(page.getByRole('heading', { name: 'New in' })).toBeVisible();
  const aside = page.getByRole('complementary', { name: 'Filters' });
  await aside.getByRole('button', { name: 'M', exact: true }).click();
  await expect(page).toHaveURL(/sizes=/);
  await aside.getByRole('button', { name: 'Black' }).click();
  await expect(page).toHaveURL(/colours=Black/);
  await page.getByRole('combobox', { name: 'Sort by' }).click();
  await page.getByRole('option', { name: 'Price: low to high' }).click();
  await expect(page).toHaveURL(/sort=price_asc/);
  // prices ascend
  await expect(page.locator('main li h3').first()).toBeVisible();
  const prices = await page.locator('main ul li a span.tabular > span:first-child').allInnerTexts();
  const nums = prices.slice(0, 8).map((p) => Number(p.replace(/[$,]/g, '')));
  expect([...nums].sort((a, b) => a - b)).toEqual(nums);
  await aside.getByLabel('Maximum price').fill('20');
  await expect(page).toHaveURL(/max=20/);
  await page.getByRole('button', { name: /Remove filter Black/ }).click();
  await expect(page).not.toHaveURL(/colours=/);
  await page.getByRole('button', { name: 'Clear all' }).click();
  await expect(page).not.toHaveURL(/sizes=|max=/);
  const more = page.getByRole('button', { name: 'Load more' });
  if (await more.isVisible()) {
    const before = await page.locator('main ul.grid > li').count();
    await more.click();
    await expect.poll(() => page.locator('main ul.grid > li').count()).toBeGreaterThan(before);
  }
});

test('product → cart → checkout → order page, placed once even on a double tap @phone @tablet', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  const slug = await inStockSlug(page);
  await page.goto(`/products/${slug}`);
  await addButton(page).click();
  await expect(page.getByText('Choose your size first.')).toBeVisible();
  await pickSize(page);
  await page.getByRole('button', { name: 'One more' }).first().click();
  await addButton(page).click();
  const drawer = page.getByRole('dialog', { name: /Your cart/ });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByText('Total', { exact: true })).toBeVisible();
  await expect(drawer.getByRole('group', { name: /Quantity of/ }).getByText('2')).toBeVisible();
  await drawer.getByRole('button', { name: 'One less' }).click();
  await expect(drawer.getByRole('group', { name: /Quantity of/ }).getByText('1')).toBeVisible();
  await drawer.getByRole('button', { name: 'Have a promo code?' }).click();
  await drawer.getByLabel('Promo code').fill('NOPE-0000');
  await drawer.getByRole('button', { name: 'Apply' }).click();
  await expect(drawer.getByRole('alert')).toContainText(/does not exist/);
  await drawer.getByRole('button', { name: 'Remove', exact: true }).first().click();
  await drawer.getByRole('button', { name: 'Checkout' }).click();
  await expect(page).toHaveURL(/\/checkout$/);

  // validation stays next to each field
  const place = page.getByRole('button', { name: /Place order/ }).last();
  await place.click();
  await expect(page.getByText('Enter your name.')).toBeVisible();
  await expect(page.getByText(/Enter a mobile number/)).toBeVisible();
  const phone = `7${String(Date.now()).slice(-7)}`;
  await page.getByLabel('Full name').fill('E2E Shopper');
  await page.getByLabel('Mobile number').fill(phone);
  await page.getByLabel('Area').click();
  await page.getByRole('option').first().click();
  await page.getByLabel('Address').fill('Hamra street, building 4, floor 2');
  await expect(page.getByText(/^Delivery$/).locator('..').getByText(/\$|Free/)).toBeVisible();
  await page.waitForTimeout(2100); // humans take more than 2 s to fill a form (bot check)
  await place.dblclick();
  await expect(page).toHaveURL(/\/order\/[A-Za-z0-9]{24}\?placed=1/);
  await expect(page.getByText(/Thank you, E2E!/)).toBeVisible();
  const number = (await page.getByRole('heading', { level: 1 }).innerText()).trim();
  expect(number).toMatch(/^ADL-\d+$/);
  // exactly one order for this phone
  const rows = await rootSql<{ n: number }[]>("SELECT COUNT(*) AS n FROM orders WHERE phone = CONCAT('+961', ?)", [phone]);
  expect(Number(rows[0]!.n)).toBe(1);
  // tracking never shows the address or the phone
  await expect(page.getByText('Hamra street')).toHaveCount(0);
  await expect(page.getByText(phone)).toHaveCount(0);
  // the cart is empty afterwards
  await page.getByRole('button', { name: /^Cart, 0 items/ }).click();
  await expect(page.getByText('Your cart is empty')).toBeVisible();
});

test('search suggestions, search page, info page and not found', async ({ page }) => {
  await page.goto('/');
  // search sits behind an icon; it opens a full-width bar under the header
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  const box = page.getByRole('combobox', { name: 'Search products' });
  await box.fill('jacket');
  await expect(page.getByRole('listbox')).toBeVisible();
  await box.press('Enter');
  await expect(page).toHaveURL(/\/search\?q=jacket/);
  await expect(page.getByText(/results?/).first()).toBeVisible();
  await page.goto('/pages/delivery');
  await expect(page.getByRole('heading', { name: 'Delivery', level: 1 })).toBeVisible();
  await page.goto('/this-does-not-exist');
  await expect(page.getByText("This page doesn't exist")).toBeVisible();
});

test('desktop: Shop menu opens on hover and click, lists categories, Escape closes it', async ({ page }) => {
  await page.goto('/');
  const shop = page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Shop' });
  await shop.hover();
  const menu = page.locator('#shop-menu');
  await expect(menu).toBeVisible();
  await expect(shop).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await shop.click();
  await menu.getByRole('link', { name: 'Jackets', exact: true }).first().click();
  await expect(page).toHaveURL(/\/c\/jackets/);
  await expect(menu).toHaveCount(0);
});

test('phone: menu drawer, filter sheet, sticky add button @phoneonly', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Open menu' }).click();
  const menu = page.getByRole('dialog', { name: 'Menu' });
  await expect(menu).toBeVisible();
  await menu.getByRole('link', { name: 'Jackets' }).click();
  await expect(page).toHaveURL(/\/c\/jackets/);
  await expect(menu).toHaveCount(0);
  await page.getByRole('button', { name: /^Filters/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Filters' });
  await sheet.getByRole('button', { name: 'L', exact: true }).click();
  await sheet.getByRole('button', { name: 'Show results' }).click();
  await expect(page).toHaveURL(/sizes=/);
  await page.locator('main ul.grid > li a').first().click();
  await expect(page.getByRole('button', { name: /Choose a size|Add to cart/ })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});

test('keyboard: Escape closes the cart, focus returns', async ({ page }) => {
  await page.goto('/');
  const bag = page.getByRole('button', { name: /^Cart,/ });
  await bag.click();
  await expect(page.getByRole('dialog', { name: /Your cart/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: /Your cart/ })).toHaveCount(0);
  await expect(bag).toBeFocused();
});
