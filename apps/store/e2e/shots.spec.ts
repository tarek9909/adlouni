import { test } from '@playwright/test';

/** Visual review: key screens at phone, tablet, laptop and wide widths. Run with SHOTS=1. */
test.skip(!process.env.SHOTS, 'screenshots only on demand');

const widths = [
  ['phone', 390, 844],
  ['tablet', 820, 1180],
  ['laptop', 1280, 800],
  ['wide', 1680, 1000],
] as const;

test('screens @shots', async ({ browser }) => {
  for (const [name, w, h] of widths) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await page.addInitScript(() => sessionStorage.setItem('adl-intro', '1'));
    await page.goto('/');
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `shots/${name}-home.png` });
    await page.goto('/c/jackets');
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `shots/${name}-list.png` });
    await page.locator('.pgrid .pc a').first().click();
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `shots/${name}-product.png` });
    const sizes = page.getByRole('radiogroup', { name: 'Size' }).getByRole('radio');
    for (let i = 0; i < (await sizes.count()); i++) if ((await sizes.nth(i).getAttribute('aria-disabled')) !== 'true') { await sizes.nth(i).click(); break; }
    await page.locator('.bb-add').click();
    await page.waitForTimeout(900);
    await page.screenshot({ path: `shots/${name}-cart.png` });
    await page.getByRole('button', { name: 'Checkout' }).click();
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `shots/${name}-checkout.png`, fullPage: true });
    await ctx.close();
  }
});
