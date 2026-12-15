import { expect, test } from '@playwright/test';
import { rootSql } from './helpers.ts';
import { fillAddress, placeButton, toCheckout } from './shop.ts';

// browser checks for the audit fixes (docs/audit-fixes-plan.md); the opening lockup is skipped as in store.spec.ts
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('adl-intro', '1'));
});

test('a phone typed with the country code is stored once, and the order page survives a failed refresh (P1.1, P2.1, P2.10)', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await toCheckout(page);
  const national = `71${String(Date.now()).slice(-6)}`;
  await page.getByLabel('Full name').fill('E2E Country Code');
  await page.getByLabel('Mobile number').fill(`961 ${national.slice(0, 2)} ${national.slice(2, 5)} ${national.slice(5)}`);
  await fillAddress(page);
  await page.waitForTimeout(2100); // the bot check wants a human pace
  await placeButton(page).click();
  await expect(page).toHaveURL(/\/order\/[A-Za-z0-9]{24}$/);
  await expect(page.getByRole('heading', { name: /Thank you,\s*E2E/ })).toBeVisible();
  const rows = await rootSql<{ phone: string }[]>('SELECT phone FROM orders WHERE phone LIKE ?', [`%${national}`]);
  expect(rows.map((r) => r.phone)).toEqual([`+961${national}`]); // not +961961…

  // the next background refresh fails: the confirmation stays, with a small note
  await page.route('**/api/v1/orders/track/**', (r) => r.abort());
  // the page refreshes itself every 60 s
  await expect(page.getByText(/Couldn.t refresh, retrying/)).toBeVisible({ timeout: 90_000 });
  await expect(page.getByRole('heading', { name: /Thank you,\s*E2E/ })).toBeVisible();
  await expect(page.getByText('Something went wrong')).toHaveCount(0);
});

test('a link to an order that does not exist says so (P2.10; the WhatsApp button needs a number in Settings)', async ({ page }) => {
  await page.goto('/order/not-a-real-token');
  await expect(page.getByText(/find this order/i)).toBeVisible();
});

test('when the home page fails to load, the header is still readable (P7.1)', async ({ page }) => {
  await page.route('**/api/v1/store/home**', (r) => r.abort());
  await page.goto('/');
  await expect(page.getByText('Something went')).toBeVisible();
  const colours = await page.evaluate(() => {
    const hdr = document.querySelector('.hdr') as HTMLElement;
    const link = hdr.querySelector('nav a') as HTMLElement;
    return { bg: getComputedStyle(hdr).backgroundColor, fg: getComputedStyle(link).color };
  });
  expect(colours.bg).not.toBe('rgba(0, 0, 0, 0)'); // not the clear header meant for the dark banner
  expect(colours.fg).not.toBe('rgb(245, 239, 227)'); // not cream-on-cream
});

test('the banner stops rotating while keyboard focus is inside it, and the focused slide stays (P7.2)', async ({ page }) => {
  await page.goto('/');
  const tabs = page.locator('.hero .ht');
  await expect(tabs.first()).toBeVisible(); // wait for the banner to be drawn before counting
  expect(await tabs.count(), 'the e2e data has several live slides').toBeGreaterThanOrEqual(2);
  const link = page.locator('.hero .hs.on a').first();
  await expect(link).toBeVisible();
  await link.focus();
  await page.waitForTimeout(9000); // the slides change every 7 s
  await expect(link).toBeFocused();
  await expect(page.locator('.hero .ht.on')).toHaveCount(1);
  await expect(tabs.first()).toHaveClass(/on/);
});

test('the page has one heading of level 1, and the Shop menu is a landmark that Escape closes (P7.3, P7.9)', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  const shop = page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Shop' });
  await shop.focus();
  await page.keyboard.press('Enter');
  const menu = page.locator('#mega');
  await expect(menu).toBeVisible();
  await expect(shop).toHaveAttribute('aria-controls', 'mega');
  // the panel sits right after the nav in the page order, before Search and Cart
  await expect(page.locator('.hdr-left #mega')).toHaveCount(1);
  await menu.getByRole('link').first().focus();
  await expect(menu.locator(':focus')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(shop).toBeFocused();
});

test('the chosen number of photos per row survives a reload (P8.1)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/c/t-shirts');
  await page.getByRole('button', { name: '2 per row' }).click();
  await expect(page.getByRole('button', { name: '2 per row' })).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(page.getByRole('button', { name: '2 per row' })).toHaveAttribute('aria-pressed', 'true');
  const cols = await page.locator('.pgrid').first().evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
  expect(cols).toBe(2);
});

test('an unknown category shows the not-found page, and an unknown sort does not break a list (P8.6; the 404 status and the slash redirect are API tests)', async ({ page }) => {
  await page.goto('/c/no-such-category-xyz');
  await expect(page.getByRole('heading', { name: /not on the rail/i })).toBeVisible();
  await page.goto('/c/t-shirts?sort=popular');
  await expect(page.getByText('Something went wrong')).toHaveCount(0);
  await expect(page.locator('.pc').first()).toBeVisible();
});

for (const width of [861, 920, 1000, 1100]) {
  test(`the header nav does not wrap or run into the logo at ${width}px (P7.17)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    await expect(page.locator('.hdr nav a').first()).toBeVisible();
    const m = await page.evaluate(() => {
      const links = Array.from(document.querySelectorAll('.hdr nav a')) as HTMLElement[];
      const lock = (document.querySelector('.hdr-lock') as HTMLElement).getBoundingClientRect();
      const last = links[links.length - 1]!.getBoundingClientRect();
      return { heights: links.map((l) => Math.round(l.getBoundingClientRect().height)), navRight: last.right, lockLeft: lock.left, over: document.documentElement.scrollWidth - innerWidth };
    });
    expect(Math.max(...m.heights), `labels stay on one line: ${m.heights}`).toBeLessThanOrEqual(30);
    expect(m.navRight, 'the last nav label ends before the logo starts').toBeLessThanOrEqual(m.lockLeft);
    expect(m.over).toBeLessThanOrEqual(1);
  });
}
