import { expect, type Page } from '@playwright/test';
import { API_URL } from './helpers.ts';

/** A product in stock with photos (plenty left in the first colour), returns its slug. */
export async function inStockSlug(page: Page, skip: string[] = []): Promise<string> {
  const list = await (await page.request.get(`${API_URL}/api/v1/products?limit=24&category=t-shirts`)).json();
  for (const c of list.items) {
    if (c.soldOut || !c.image || skip.includes(c.slug)) continue;
    const p = await (await page.request.get(`${API_URL}/api/v1/products/${c.slug}`)).json();
    // the first colour needs a size with plenty left (null = above the low-stock level)
    const first = p.colours[0]?.id;
    if (p.availability.some((a: { colourId: number; inStock: boolean; left: number | null }) => a.colourId === first && a.inStock && a.left === null)) return c.slug;
  }
  throw new Error('no product with stock');
}

/** Picks the first size that is in stock for the selected colour, returns its label. */
export async function pickSize(page: Page): Promise<string> {
  const group = page.getByRole('radiogroup', { name: 'Size' });
  await expect(group.getByRole('radio').first()).toBeVisible(); // the page may still be loading
  const sizes = group.getByRole('radio');
  const n = await sizes.count();
  for (let i = 0; i < n; i++) {
    const s = sizes.nth(i);
    const label = (await s.getAttribute('aria-label')) ?? '';
    if ((await s.getAttribute('aria-disabled')) !== 'true' && !/only|sold out/.test(label)) {
      await s.click();
      return label;
    }
  }
  throw new Error('no size in stock');
}

/** The buy box's own button (the phone bar repeats it). */
export const addButton = (page: Page) => page.locator('.bb-add');

/** The order number on the order page: the label above the thank-you heading ("Order ADL-1042"). */
export const orderNumber = async (page: Page) => (await page.getByText(/^Order ADL-\d+$/).innerText()).replace(/^Order\s+/i, '').trim();

/** Opens a product, adds one to the cart, goes to checkout. */
export async function toCheckout(page: Page, slug?: string) {
  const s = slug ?? (await inStockSlug(page));
  await page.goto(`/products/${s}`);
  await pickSize(page);
  await addButton(page).click();
  await page.getByRole('dialog', { name: /Your cart/ }).getByRole('button', { name: 'Checkout' }).click();
  await expect(page).toHaveURL(/\/checkout$/);
  return s;
}

/** Region (the first delivery area) and the four address parts. */
export async function fillAddress(page: Page) {
  await page.getByLabel('Region').selectOption({ index: 1 });
  await page.getByLabel('Street').fill('Hamra street');
  await page.getByLabel('Building').fill('Building 4');
  await page.getByLabel('Floor').fill('2');
  await page.getByLabel('Reference point').fill('Near the pharmacy');
}

export async function fillDetails(page: Page, phone = `71${String(Date.now()).slice(-6)}`) {
  await page.getByLabel('Full name').fill('E2E Shopper');
  await page.getByLabel('Mobile number').fill(phone);
  await fillAddress(page);
  await page.waitForTimeout(2100); // humans take more than 2 s to fill a form (bot check)
  return phone;
}
export const placeButton = (page: Page) => page.getByRole('button', { name: /Place order/ }).last();
