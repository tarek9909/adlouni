import { expect, test, type Page } from '@playwright/test';
import { API_URL, makeStaff, signIn, XRW } from './helpers.ts';

/** The home page editor (docs/home-dynamic-plan.md): change in the dashboard, see it on the store. */

const toast = (page: Page, text: string | RegExp) => expect(page.locator('[data-sonner-toast]').filter({ hasText: text }).first()).toBeVisible();
const dialog = (page: Page) => page.getByRole('dialog').last();
const storeHome = async (page: Page) => (await (await page.request.get(`${API_URL}/api/v1/store/home`)).json()) as { sections: string[]; copy: { categories: { title: string; eyebrow: string } }; spotlight: { photo: unknown } | null };
const ORDER = ['sale', 'categories', 'featured', 'banners', 'week', 'spotlight', 'story', 'lookbook', 'services', 'statement'];

// the e2e database is shared with the store tests: put back what these tests change
async function restore(page: Page) {
  const r = await page.request.patch('/api/v1/admin/home-sections', {
    headers: XRW,
    data: { sections: ORDER.map((id) => ({ id, visible: true })), categories: { eyebrow: 'The store', title: 'Shop by *category*', linkLabel: 'Explore' }, pieceOfWeek: { mode: 'auto' } },
  });
  expect(r.ok()).toBe(true);
  await page.request.delete('/api/v1/admin/home-sections/media/spotPhoto', { headers: XRW });
}

test.describe('home page editor', () => {
  test.describe.configure({ mode: 'serial' });
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });
  test.afterEach(async ({ page }) => {
    await restore(page);
  });

  test('change a section’s words; the store shows them; reset brings back the original wording', async ({ page }) => {
    await page.goto('/home-page');
    await expect(page.getByRole('heading', { name: 'Page sections' })).toBeVisible();
    await page.getByRole('button', { name: 'Edit Shop by category' }).click();
    await dialog(page).getByLabel('Small label').fill('Browse');
    await dialog(page).getByLabel('Title').fill('All our *rails*');
    // the preview shows the italic word
    await expect(dialog(page).getByLabel('Preview').locator('em')).toHaveText('rails');
    await dialog(page).getByRole('button', { name: 'Save' }).click();
    await toast(page, 'Home page saved');
    await expect(page.getByText('All our rails')).toBeVisible();
    let h = await storeHome(page);
    expect(h.copy.categories).toMatchObject({ eyebrow: 'Browse', title: 'All our *rails*' });
    await page.getByRole('button', { name: 'Edit Shop by category' }).click();
    await dialog(page).getByRole('button', { name: 'Reset to the original wording' }).click();
    await expect(dialog(page).getByLabel('Title')).toHaveValue('Shop by *category*');
    await dialog(page).getByRole('button', { name: 'Save' }).click();
    // the first save's toast is still on screen: the dialog closing is what says the second save went through
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await toast(page, 'Home page saved');
    await expect(page.getByText('All our rails')).toHaveCount(0);
    h = await storeHome(page);
    expect(h.copy.categories.title).toBe('Shop by *category*');
  });

  test('hide and show a section with the eye; reorder with the keyboard', async ({ page }) => {
    await page.goto('/home-page');
    await page.getByRole('button', { name: 'Hide Services strip' }).click();
    await toast(page, 'Home page saved');
    await expect(page.locator('li', { hasText: 'Services strip' }).getByText('Hidden')).toBeVisible();
    expect((await storeHome(page)).sections).not.toContain('services');
    await page.getByRole('button', { name: 'Show Services strip' }).click();
    await toast(page, 'Home page saved');
    expect((await storeHome(page)).sections).toContain('services');
    // keyboard drag: the sale strip moves down one place
    const handle = page.locator('li', { hasText: 'Sale strip' }).getByRole('button', { name: 'Drag to reorder' });
    await handle.focus();
    await page.keyboard.press('Space');
    // picked up: the row lifts before it can move
    await expect(page.locator('li.shadow-lg', { hasText: 'Sale strip' })).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('li', { hasText: 'Sale strip' })).toHaveAttribute('style', /translate/);
    await page.waitForTimeout(300); // the library works out the slot it is over on the next frame; dropping sooner drops in place
    await page.keyboard.press('Space');
    await expect.poll(async () => (await storeHome(page)).sections.slice(0, 2)).toEqual(['categories', 'sale']);
  });

  test('Piece of the week: automatic or chosen; a chosen piece needs a product', async ({ page }) => {
    await page.goto('/home-page');
    await page.getByRole('button', { name: 'Edit Piece of the week' }).click();
    await expect(dialog(page).getByText(/Showing this week:/)).toBeVisible();
    await dialog(page).getByRole('radio', { name: 'I choose' }).click();
    await dialog(page).getByRole('button', { name: 'Save' }).click();
    await expect(dialog(page).getByText(/Choose the product for the Piece of the week/)).toBeVisible();
    await dialog(page).getByRole('button', { name: 'Choose a product' }).click();
    const picker = page.getByRole('dialog', { name: 'Piece of the week' }).last();
    const first = picker.locator('li button').first();
    await expect(first).toBeVisible();
    const title = (await first.locator('.font-medium').first().innerText()).trim();
    await first.click();
    await dialog(page).getByLabel('Title').fill('This week: *the one*');
    await dialog(page).getByRole('button', { name: 'Save' }).click();
    await toast(page, 'Home page saved');
    await expect(page.locator('li', { hasText: 'Piece of the week' })).toContainText(`Chosen · ${title}`);
    const h = (await (await page.request.get(`${API_URL}/api/v1/store/home`)).json()) as { pieceOfWeek: { product: { title: string }; title: string | null } | null };
    if (h.pieceOfWeek?.product.title === title) expect(h.pieceOfWeek.title).toBe('This week: *the one*');
    await page.getByRole('button', { name: 'Edit Piece of the week' }).click();
    await dialog(page).getByRole('radio', { name: 'Automatic' }).click();
    await dialog(page).getByRole('button', { name: 'Save' }).click();
    await toast(page, 'Home page saved');
    await expect(page.locator('li', { hasText: 'Piece of the week' })).toContainText('Automatic');
  });

  test('a photo uploads into its slot and can be removed; a file that is not a video is refused', async ({ page }) => {
    await page.goto('/home-page');
    await page.getByRole('button', { name: 'Edit Spotlight' }).click();
    const png = await page.evaluate(async () => {
      const c = document.createElement('canvas');
      c.width = 900;
      c.height = 1100;
      const x = c.getContext('2d')!;
      x.fillStyle = '#5b6a8a';
      x.fillRect(0, 0, 900, 1100);
      return c.toDataURL('image/png').split(',')[1]!;
    });
    await dialog(page).getByLabel('Upload own photo').setInputFiles({ name: 'spot.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    await toast(page, 'Photo uploaded');
    await expect(dialog(page).getByLabel('Description')).toBeVisible();
    expect((await storeHome(page)).spotlight?.photo).toBeTruthy();
    await dialog(page).getByRole('button', { name: 'Remove' }).first().click();
    await page.getByRole('dialog', { name: 'Remove this photo?' }).getByRole('button', { name: 'Remove' }).click();
    await toast(page, 'Photo removed');
    expect((await storeHome(page)).spotlight?.photo ?? null).toBeNull();
    await dialog(page).getByRole('button', { name: 'Cancel' }).click();

    await page.getByRole('button', { name: 'Edit banner' }).click();
    await expect(dialog(page).getByLabel('Banner video preview')).toBeVisible();
    await dialog(page).getByLabel('Replace banner video').setInputFiles({ name: 'film.mp4', mimeType: 'video/mp4', buffer: Buffer.from('this is not really a video file at all') });
    await toast(page, /Use an MP4 or WebM video/);
    // the video in place is kept
    await expect(dialog(page).getByLabel('Banner video preview')).toBeVisible();
  });

  test('staff who may only view content see everything but cannot change it', async ({ page, request }) => {
    const viewer = await makeStaff(request, { content: 'view' }, 'homeview');
    await page.context().clearCookies();
    await signIn(page, viewer);
    await page.goto('/home-page');
    await expect(page.locator('li', { hasText: 'Services strip' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Hide / })).toHaveCount(0);
    await page.getByRole('button', { name: 'Edit Our story' }).click();
    await expect(dialog(page).getByRole('button', { name: 'Save' })).toHaveCount(0);
    await expect(dialog(page).getByRole('button', { name: 'Close' }).last()).toBeVisible();
    await dialog(page).getByRole('button', { name: 'Close' }).last().click();
    // the owner puts things back afterwards
    await page.context().clearCookies();
    await signIn(page);
  });
});
