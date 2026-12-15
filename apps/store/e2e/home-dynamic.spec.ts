import { expect, test, type APIRequestContext } from '@playwright/test';
import { API_URL, OWNER, XRW } from './helpers.ts';

/** The home page follows the dashboard (docs/home-dynamic-plan.md). */

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('adl-intro', '1'));
});

const ORDER = ['sale', 'categories', 'featured', 'banners', 'week', 'spotlight', 'story', 'lookbook', 'services', 'statement'];

async function owner(request: APIRequestContext) {
  const r = await request.post(`${API_URL}/api/v1/admin/auth/login`, { headers: XRW, data: OWNER });
  expect(r.ok()).toBe(true);
  return (body: object) => request.patch(`${API_URL}/api/v1/admin/home-sections`, { headers: XRW, data: body });
}
// the e2e database is shared: everything changed here goes back to the original wording
async function restore(patch: (b: object) => Promise<unknown>) {
  await patch({
    heroVideo: true,
    sections: ORDER.map((id) => ({ id, visible: true })),
    categories: { eyebrow: 'The store', title: 'Shop by *category*', linkLabel: 'Explore' },
    band: { lead: 'Lebanese menswear since 1977', messages: ['Cash on delivery on every order', 'No account needed', 'Easy exchanges', 'Delivery across Lebanon'], saleNote: true },
    services: [
      { icon: 'cash', title: 'Cash on delivery', text: 'Pay when your order arrives.' },
      { icon: 'user', title: 'No account needed', text: 'Order with your name and phone.' },
      { icon: 'swap', title: 'Easy exchanges', text: 'Wrong size? We swap it.' },
      { icon: 'truck', title: 'Delivery across Lebanon', text: 'The fee depends on your region.' },
    ],
  });
}

test.describe.configure({ mode: 'serial' });

test('the home page shows the dashboard’s words, sections and order @phone', async ({ page, request }) => {
  const patch = await owner(request);
  try {
    const order = ['statement', ...ORDER.filter((id) => id !== 'statement')];
    expect(
      (
        await patch({
          sections: order.map((id) => ({ id, visible: id !== 'featured' })),
          categories: { eyebrow: 'Browse', title: 'Our *rails*', linkLabel: 'Open' },
          band: { lead: 'Open on Sundays', messages: ['Free alterations'], saleNote: false },
          services: [{ icon: 'gift', title: 'Gift wrapping', text: 'Ask at checkout.' }],
        })
      ).ok(),
    ).toBe(true);
    await page.goto('/');
    // the statement is first, Featured is gone
    await expect(page.locator('.sheet > section').first()).toHaveClass(/stmt/);
    await expect(page.getByRole('heading', { name: /Featured/ })).toHaveCount(0);
    const cats = page.getByRole('heading', { name: 'Our rails' });
    await expect(cats).toBeVisible();
    await expect(cats.locator('em')).toHaveText('rails');
    await expect(page.locator('.band')).toHaveAttribute('aria-label', 'Open on Sundays. Free alterations');
    await expect(page.locator('.svc-i')).toHaveCount(1);
    await expect(page.locator('.svc-i')).toContainText('Gift wrapping');
    await expect(page.locator('.cat-go').first()).toContainText('Open');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  } finally {
    await restore(patch);
  }
});

test('the banner plays the uploaded video over its still image; switched off, the slides’ photos show', async ({ page, request }) => {
  const patch = await owner(request);
  try {
    await page.goto('/');
    const still = page.locator('.hero-media > img.on');
    await expect(still).toHaveAttribute('src', /\/media\/home\/.+-800\.webp$/);
    // the video starts after the page has loaded
    await expect(page.locator('.hero-media video')).toHaveAttribute('src', /\/media\/home\/.+\.mp4$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Dressed by family.' })).toBeVisible();
    await expect(page.locator('.hs.on').getByRole('link', { name: 'Our story' })).toHaveAttribute('href', '/about');
    expect((await patch({ heroVideo: false })).ok()).toBe(true);
    await page.goto('/');
    await expect(page.locator('.hero-media video')).toHaveCount(0);
    await expect(page.locator('.hero-media > img.on')).toHaveAttribute('src', /\/media\/slides\//);
  } finally {
    await restore(patch);
  }
});
