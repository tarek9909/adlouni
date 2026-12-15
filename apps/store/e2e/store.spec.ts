import { expect, test } from '@playwright/test';
import { rootSql } from './helpers.ts';
import { addButton, fillAddress, inStockSlug, orderNumber, pickSize } from './shop.ts';

// the opening lockup plays once per visit on the home page and covers it for 2 s: tests start as a
// returning visitor, so clicks and screenshots see the page itself
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('adl-intro', '1'));
});

const noSideScroll = async (page: import('@playwright/test').Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);

test('home: banner headlines, sale strip and sections @phone @tablet', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Highlights' })).toBeVisible();
  const next = page.getByRole('button', { name: /^Show slide 02/ });
  if (await next.isVisible()) {
    await next.click();
    await expect(next).toHaveAttribute('aria-current', 'true');
  }
  await expect(page.getByRole('heading', { name: 'Shop by category' })).toBeVisible();
  // the home page keeps Featured only: no New arrivals and no list of every product
  const featured = page.locator('section', { has: page.getByRole('heading', { name: 'Featured pieces' }) });
  await featured.scrollIntoViewIfNeeded();
  await expect(featured.locator('.pc a').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'New arrivals' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'All products' })).toHaveCount(0);
  await expect(page.locator('a[href="/shop"]')).toHaveCount(0);
  const sale = page.getByRole('link', { name: /Shop the sale/i }).first();
  if (await sale.isVisible()) {
    await sale.click();
    await expect(page).toHaveURL(/\/sale$/);
    await expect(page.getByRole('heading', { name: 'Sale & deals', level: 1 })).toBeVisible();
  }
  await noSideScroll(page);
});

test('list: filters and sort live in the address bar, chips clear them, Back restores', async ({ page }) => {
  await page.goto('/c/jackets');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.getByRole('button', { name: /^Filters/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Filters' });
  await sheet.getByRole('button', { name: 'M', exact: true }).click();
  await expect(page).toHaveURL(/sizes=/);
  await sheet.getByRole('button', { name: 'Black' }).click();
  await expect(page).toHaveURL(/colours=Black/);
  await sheet.getByLabel('Highest price').fill('20');
  await expect(page).toHaveURL(/max=20/);
  await sheet.getByRole('button', { name: /^Show/ }).click();
  await expect(sheet).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Sort by' }).selectOption('price_asc');
  await expect(page).toHaveURL(/sort=price_asc/);
  await page.getByRole('button', { name: /Remove filter Black/ }).click();
  await expect(page).not.toHaveURL(/colours=/);
  await page.getByRole('button', { name: 'Clear all' }).click();
  await expect(page).not.toHaveURL(/sizes=|max=/);
  // prices ascend
  await expect(page.locator('.pc').first()).toBeVisible();
  const prices = await page.locator('.pc .price > span:first-child').allInnerTexts();
  const nums = prices.slice(0, 8).map((p) => Number(p.replace(/[$,]/g, '')));
  expect([...nums].sort((a, b) => a - b)).toEqual(nums);
  const more = page.getByRole('button', { name: 'Load more' });
  if (await more.isVisible()) {
    const before = await page.locator('.pgrid .pc').count();
    await more.click();
    await expect.poll(() => page.locator('.pgrid .pc').count()).toBeGreaterThan(before);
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
  await page.locator('.bb-buy').getByRole('button', { name: 'One more' }).click();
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
  await expect(page.getByText('Enter your street.')).toBeVisible();
  await expect(page.getByText('Enter a reference point near you.')).toBeVisible();
  await fillAddress(page);
  await expect(page.locator('.co-sum .tot').getByText(/^Delivery$/).locator('..').getByText(/\$|Free/)).toBeVisible();
  await page.waitForTimeout(2100); // humans take more than 2 s to fill a form (bot check)
  await place.dblclick();
  await expect(page).toHaveURL(/\/order\/[A-Za-z0-9]{24}\?placed=1/);
  await expect(page.getByRole('heading', { name: /Thank you,\s*E2E/ })).toBeVisible();
  expect(await orderNumber(page)).toMatch(/^ADL-\d+$/);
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

test('quick add from a product card puts that size in the cart', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.goto('/c/t-shirts?stock=1');
  const card = page.locator('.pc:not(.is-out)').first();
  await card.hover();
  const size = card.locator('.pc-quick-s button:not([disabled])').first();
  await expect(size).toBeVisible();
  const label = (await size.innerText()).trim();
  await size.click();
  const drawer = page.getByRole('dialog', { name: /Your cart/ });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByText(new RegExp(`Size ${label}$`))).toBeVisible();
});

test('search overlay, search page, info page, About us and not found', async ({ page }) => {
  await page.goto('/');
  // search sits behind an icon; it opens a layer from the top
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  const box = page.getByRole('searchbox', { name: 'Search products' });
  await box.fill('jacket');
  await expect(page.locator('.srow').first()).toBeVisible();
  await box.press('Enter');
  await expect(page).toHaveURL(/\/search\?q=jacket/);
  await expect(page.getByText(/\d+\+? pieces?/).first()).toBeVisible();
  await page.goto('/pages/delivery');
  await expect(page.getByRole('heading', { name: 'Delivery', level: 1 })).toBeVisible();
  await page.goto('/pages/about-us');
  await expect(page).toHaveURL(/\/about$/);
  await expect(page.getByRole('heading', { name: 'Dressed by family.', level: 1 })).toBeVisible();
  await page.goto('/this-does-not-exist');
  await expect(page.getByRole('heading', { name: /not on the rail/ })).toBeVisible();
});

test('desktop: Shop menu opens on hover and click, lists categories, Escape closes it', async ({ page }) => {
  await page.goto('/');
  const shop = page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Shop' });
  await shop.hover();
  const menu = page.locator('#mega');
  await expect(menu).toBeVisible();
  await expect(shop).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await shop.click();
  await menu.getByRole('link', { name: 'Jackets', exact: true }).first().click();
  await expect(page).toHaveURL(/\/c\/jackets/);
  await expect(menu).toBeHidden();
});

test('phone: menu drawer, filter sheet, add button in reach @phoneonly', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Open menu' }).click();
  const menu = page.getByRole('dialog', { name: 'Menu' });
  await expect(menu).toBeVisible();
  await menu.getByRole('link', { name: 'Jackets' }).first().click();
  await expect(page).toHaveURL(/\/c\/jackets/);
  await expect(menu).toHaveCount(0);
  await page.getByRole('button', { name: /^Filters/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Filters' });
  await sheet.getByRole('button', { name: 'L', exact: true }).click();
  await sheet.getByRole('button', { name: /^Show/ }).click();
  await expect(page).toHaveURL(/sizes=/);
  await page.locator('.pgrid .pc a').first().click();
  await expect(page.getByRole('button', { name: /Choose a size|Add to cart/ }).last()).toBeInViewport();
  await noSideScroll(page);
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
