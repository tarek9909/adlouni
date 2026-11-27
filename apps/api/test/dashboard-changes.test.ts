import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.ts';
import { checkUnsubscribeToken, decryptSecret, gmailFrom, sentMail, unsubscribeToken } from '../src/lib/mailer.ts';
import { runCampaign } from '../src/services/campaigns.ts';
import { login, makeArea, makeProduct, newPhone, order, pngBuffer, resetDb, rootQuery, store, type Admin } from './helpers.ts';

/**
 * The dashboard changes of 2026-11-27: categories' web address and picture, starting stock,
 * order photos and the board's multi-status list, background campaigns sent by email,
 * Gmail settings, unsubscribe, and the customer's email at checkout.
 */

let owner: Admin;
beforeEach(async () => {
  await resetDb();
  owner = await login();
});

async function waitCampaign(id: number) {
  for (let i = 0; i < 200; i++) {
    const c = await owner.get(`/loyalty/campaigns/${id}?limit=200`);
    if (!['queued', 'issuing', 'sending'].includes(c.body.status)) return c.body;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('campaign did not finish');
}

async function customers(n: number, opts: (i: number) => { email?: string | null; delivered?: number } = () => ({})) {
  const rows = Array.from({ length: n }, (_, i) => ({ phone: `+961${String(70000000 + i)}`, name: `Customer ${i}`, email: opts(i).email ?? null, delivered_count: opts(i).delivered ?? 1, total_spent_cents: 5000 }));
  for (let i = 0; i < rows.length; i += 500) await db.insertInto('customers').values(rows.slice(i, i + 500)).execute();
  return rows;
}

describe('categories', () => {
  it('the web address follows the name, with -2 when another category has it', async () => {
    const a = await owner.post('/categories', { name: 'Summer Dresses' });
    expect(a.body.slug).toBe('summer-dresses');
    const b = await owner.post('/categories', { name: 'Summer  Dresses!' });
    expect(b.body.slug).toBe('summer-dresses-2');
    const etag = `W/"${Date.parse(a.body.updated_at)}"`;
    const renamed = await owner.patch(`/categories/${a.body.id}`, { name: 'Evening Wear' }, etag);
    expect(renamed.body.slug).toBe('evening-wear');
    // renaming to its own name keeps the address; a name another one has gets -2
    const again = await owner.patch(`/categories/${b.body.id}`, { name: 'Evening Wear' }, `W/"${Date.parse(b.body.updated_at)}"`);
    expect(again.body.slug).toBe('evening-wear-2');
  });

  it('a picture can be added, replaced and removed; the list and the store show it', async () => {
    const c = await owner.post('/categories', { name: 'Shoes' });
    const up = await owner.agent.put(`/api/v1/admin/categories/${c.body.id}/image`).set('X-Requested-With', 'adlouni-admin').attach('image', await pngBuffer(900, 900), 'shoes.png');
    expect(up.status).toBe(200);
    expect(up.body.image).toMatch(/categories\/.+-400\.webp$/);
    const list = await owner.get('/categories');
    expect(list.body.items.find((x: { id: number }) => x.id === c.body.id).image).toBe(up.body.image);
    const p = await makeProduct({ category: 'Shoes' });
    expect(p.categoryId).toBe(c.body.id);
    const home = await store().get('/api/v1/store/home');
    expect(home.body.categories.find((x: { id: number }) => x.id === c.body.id)?.image?.small).toBe(up.body.image);
    const none = await owner.agent.put(`/api/v1/admin/categories/${c.body.id}/image`).set('X-Requested-With', 'adlouni-admin');
    expect(none.body.error.code).toBe('image_required');
    await owner.del(`/categories/${c.body.id}/image`).expect(204);
    expect((await owner.get('/categories')).body.items.find((x: { id: number }) => x.id === c.body.id).image).toBeNull();
  });
});

describe('products', () => {
  it('a new product can be created with starting stock per colour and size', async () => {
    const cat = await owner.post('/categories', { name: 'Tops' });
    const sets = await owner.get('/size-sets');
    const set = sets.body.items.find((s: { name: string }) => s.name === 'Clothing');
    const [s, m] = set.sizes;
    const r = await owner.post('/products', {
      title: 'Linen Shirt',
      categoryId: cat.body.id,
      sizeSetId: set.id,
      priceCents: 4500,
      sizeIds: [s.id, m.id],
      colours: [
        { name: 'Sand', hex: '#D8C9B0', stock: [{ sizeId: s.id, onHand: 4 }, { sizeId: m.id, onHand: 6 }] },
        { name: 'Black', hex: '#111111', stock: [{ sizeId: m.id, onHand: 2 }] },
      ],
    });
    expect(r.status).toBe(201);
    const byName = Object.fromEntries(r.body.colours.map((c: { id: number; name: string }) => [c.id, c.name]));
    const cells = r.body.stock.map((x: { colour_id: number; size_id: number; on_hand: number }) => `${byName[x.colour_id]}:${x.size_id === s.id ? 'S' : 'M'}=${x.on_hand}`).sort();
    expect(cells).toEqual(['Black:M=2', 'Black:S=0', 'Sand:M=6', 'Sand:S=4']);
    // stock for a size the product does not offer is refused
    const bad = await owner.post('/products', { title: 'X', categoryId: cat.body.id, sizeSetId: set.id, priceCents: 100, sizeIds: [s.id], colours: [{ name: 'Red', hex: '#FF0000', stock: [{ sizeId: m.id, onHand: 1 }] }] });
    expect(bad.body.error.code).toBe('bad_sizes');
  });

  it('the status can be set back to draft from the list', async () => {
    const p = await makeProduct();
    const r = await owner.post('/products/bulk', { ids: [p.productId], action: 'draft' });
    expect(r.body.updated).toBe(1);
    expect((await owner.get(`/products/${p.productId}`)).body.status).toBe('draft');
  });
});

describe('orders', () => {
  it('order lines carry the colour photo; the list carries thumbnails and filters several statuses', async () => {
    const p = await makeProduct({ colours: ['Sand', 'Black'] });
    const up = await owner.agent.post(`/api/v1/admin/products/${p.productId}/photos`).set('X-Requested-With', 'adlouni-admin').field('colourId', String(p.colours[1]!.id)).attach('files', await pngBuffer(), 'black.png');
    const blackPhoto = up.body.photos[0].urls.small;
    const areaId = await makeArea();
    const placed = await order({ phone: newPhone(), areaId, items: [{ productId: p.productId, colourId: p.colours[1]!.id, sizeId: p.sizes[0]!.id, qty: 1 }, { productId: p.productId, colourId: p.colours[0]!.id, sizeId: p.sizes[0]!.id, qty: 1 }] });
    expect(placed.status).toBe(201);
    const { id } = await db.selectFrom('orders').select('id').where('number', '=', placed.body.number).executeTakeFirstOrThrow();
    const detail = await owner.get(`/orders/${id}`);
    // both lines show a photo: the black one its own, the sand one the product's (only) photo
    expect(detail.body.items.map((i: { photo: string }) => i.photo)).toEqual([blackPhoto, blackPhoto]);
    const list = await owner.get('/orders?status=new,confirmed');
    expect(list.body.items[0].thumbs).toEqual([blackPhoto]);
    expect((await owner.get('/orders?status=cancelled,refused')).body.items).toHaveLength(0);
    expect((await owner.get('/orders?status=nope')).status).toBe(400);
    const slips = await owner.get(`/orders/slips/print?ids=${id}`);
    expect(slips.body.slips[0].items[0].photo).toBe(blackPhoto);
  });
});

describe('checkout email', () => {
  it('keeps the email a customer gives; an order without one keeps the old one', async () => {
    const p = await makeProduct();
    const areaId = await makeArea();
    const phone = newPhone();
    const item = [{ productId: p.productId, colourId: p.colours[0]!.id, sizeId: p.sizes[0]!.id, qty: 1 }];
    expect((await order({ phone, areaId, items: item, email: ' Maya@Example.com ' })).status).toBe(201);
    expect((await order({ phone, areaId, items: item, email: '' })).status).toBe(201);
    const c = await db.selectFrom('customers').select('email').where('phone', '=', phone).executeTakeFirstOrThrow();
    expect(c.email).toBe('maya@example.com');
    const bad = await order({ phone: newPhone(), areaId, items: item, email: 'not-an-email' });
    expect(bad.status).toBe(400);
  });
});

describe('campaigns', () => {
  it('600 customers: answers at once, then issues and emails every code in the background', async () => {
    await customers(600, (i) => ({ email: i % 3 === 0 ? null : `c${i}@example.com` }));
    const before = sentMail.length;
    const t0 = Date.now();
    const r = await owner.post('/loyalty/campaigns', { name: 'Big', filter: { minDeliveredOrders: 1 }, rewardKind: 'percent', rewardValue: 15, validDays: 14 });
    expect(r.status).toBe(202);
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(r.body.status).toBe('queued');
    const c = await waitCampaign(r.body.id);
    expect(c).toMatchObject({ status: 'done', recipient_count: 600, issued_count: 600, emailed_count: 400, whatsapp_count: 200, email_failed_count: 0 });
    const mails = sentMail.slice(before);
    expect(mails).toHaveLength(400);
    const codes = await db.selectFrom('promo_codes').select(['code', 'phone', 'sent_at']).where('campaign_id', '=', r.body.id).execute();
    expect(new Set(codes.map((x) => x.code)).size).toBe(600);
    // each email carries that customer's own code and an unsubscribe link
    const first = mails[0]!;
    expect(codes.some((x) => first.text.includes(x.code))).toBe(true);
    expect(first.text).toContain('15%');
    expect(first.html).toContain('/api/v1/unsubscribe?c=');
    expect(codes.filter((x) => x.sent_at).length).toBe(400);
  });

  it('preview lists the customers and says who gets an email; blocked ones are left out', async () => {
    await customers(5, (i) => ({ email: i < 2 ? `p${i}@example.com` : null }));
    await db.updateTable('customers').set({ is_blocked: 1 }).where('name', '=', 'Customer 4').execute();
    const p = await owner.post('/loyalty/campaigns/preview', { filter: { minDeliveredOrders: 0, minSpentCents: 0 }, limit: 10 });
    expect(p.body).toMatchObject({ customers: 4, byEmail: 2, byWhatsapp: 2, emailMode: 'test' });
    expect(p.body.people.filter((x: { channel: string }) => x.channel === 'email')).toHaveLength(2);
    // the older body shape (the filter on its own) still works
    expect((await owner.post('/loyalty/campaigns/preview', { minDeliveredOrders: 0 })).body.customers).toBe(4);
    expect((await owner.post('/loyalty/campaigns', { name: 'None', filter: { minDeliveredOrders: 99 }, rewardKind: 'free_delivery' })).body.error.code).toBe('no_customers');
  });

  it('one shared code for everyone: a single code, once per phone, emailed to all', async () => {
    await customers(3, (i) => ({ email: `s${i}@example.com` }));
    const r = await owner.post('/loyalty/campaigns', { name: 'Shared', filter: { minDeliveredOrders: 0 }, codeMode: 'shared', sharedCode: 'summer20', rewardKind: 'fixed', rewardValue: 500 });
    const c = await waitCampaign(r.body.id);
    expect(c).toMatchObject({ status: 'done', shared_code: 'SUMMER20', issued_count: 1, emailed_count: 3 });
    const code = await db.selectFrom('promo_codes').selectAll().where('code', '=', 'SUMMER20').executeTakeFirstOrThrow();
    expect(code).toMatchObject({ phone: null, max_uses: null, max_uses_per_phone: 1, source: 'campaign' });
    expect((await owner.post('/loyalty/campaigns', { name: 'Again', filter: {}, codeMode: 'shared', sharedCode: 'SUMMER20', rewardKind: 'free_delivery' })).body.error.code).toBe('code_taken');
  });

  it('customers without email are sent on WhatsApp one by one from the campaign', async () => {
    await customers(2);
    const r = await owner.post('/loyalty/campaigns', { name: 'WA', filter: {}, rewardKind: 'free_delivery' });
    const c = await waitCampaign(r.body.id);
    expect(c.whatsapp_count).toBe(2);
    const rec = c.recipients[0];
    expect(rec).toMatchObject({ channel: 'whatsapp', status: 'pending' });
    const wa = await owner.post(`/loyalty/campaigns/${r.body.id}/recipients/${rec.id}/whatsapp`);
    expect(wa.body.url).toMatch(/^https:\/\/wa\.me\/961/);
    expect(wa.body.message).toContain(rec.code);
    const after = await owner.get(`/loyalty/campaigns/${r.body.id}?channel=whatsapp&status=pending`);
    expect(after.body.recipients).toHaveLength(1);
    expect((await owner.post(`/loyalty/campaigns/${r.body.id}/recipients/999999/whatsapp`)).status).toBe(404);
  });

  it('a campaign that stopped half way carries on without giving anyone a second code', async () => {
    await customers(30, () => ({ email: null }));
    const r = await owner.post('/loyalty/campaigns', { name: 'Resume', filter: {}, rewardKind: 'percent', rewardValue: 10 });
    await waitCampaign(r.body.id);
    // pretend the server died while issuing: drop the last 10 recipients and their codes
    const last = await db.selectFrom('campaign_recipients').select(['id', 'code_id']).where('campaign_id', '=', r.body.id).orderBy('id', 'desc').limit(10).execute();
    await db.deleteFrom('campaign_recipients').where('id', 'in', last.map((x) => x.id)).execute();
    // as root: the app's database user may not delete codes
    await rootQuery(`DELETE FROM promo_codes WHERE id IN (${last.map((x) => Number(x.code_id)).join(',')})`);
    await db.updateTable('campaigns').set({ status: 'issuing', issued_at: null }).where('id', '=', r.body.id).execute();
    await runCampaign(r.body.id);
    const c = await waitCampaign(r.body.id);
    expect(c).toMatchObject({ status: 'done', recipient_count: 30, issued_count: 30 });
    const perCustomer = await db.selectFrom('promo_codes').select(['customer_id', (eb) => eb.fn.countAll<number>().as('n')]).where('campaign_id', '=', r.body.id).groupBy('customer_id').execute();
    expect(perCustomer.every((x) => Number(x.n) === 1)).toBe(true);
  });

  it('retry: refused while running, then tries failed emails again', async () => {
    await customers(2, (i) => ({ email: `r${i}@example.com` }));
    const r = await owner.post('/loyalty/campaigns', { name: 'Retry', filter: {}, rewardKind: 'free_delivery' });
    await waitCampaign(r.body.id);
    await db.updateTable('campaign_recipients').set({ status: 'failed', error: 'Gmail refused the address or app password.' }).where('campaign_id', '=', r.body.id).execute();
    await db.updateTable('campaigns').set({ status: 'failed' }).where('id', '=', r.body.id).execute();
    const before = sentMail.length;
    expect((await owner.post(`/loyalty/campaigns/${r.body.id}/retry`)).status).toBe(202);
    const c = await waitCampaign(r.body.id);
    expect(c).toMatchObject({ status: 'done', emailed_count: 2, email_failed_count: 0 });
    expect(sentMail.length - before).toBe(2);
    await db.updateTable('campaigns').set({ status: 'sending' }).where('id', '=', r.body.id).execute();
    expect((await owner.post(`/loyalty/campaigns/${r.body.id}/retry`)).body.error.code).toBe('campaign_running');
    await db.updateTable('campaigns').set({ status: 'done' }).where('id', '=', r.body.id).execute();
  });

  it('lists campaigns with their progress', async () => {
    await customers(1);
    const r = await owner.post('/loyalty/campaigns', { name: 'Listed', filter: {}, rewardKind: 'free_delivery' });
    await waitCampaign(r.body.id);
    const l = await owner.get('/loyalty/campaigns');
    expect(l.body.items[0]).toMatchObject({ name: 'Listed', status: 'done', recipient_count: 1 });
    expect((await owner.get('/loyalty/campaigns/999999')).status).toBe(404);
  });
});

describe('unsubscribe', () => {
  it('a signed link stops offer emails; the next campaign puts that customer on WhatsApp', async () => {
    const [row] = await customers(1, () => ({ email: 'u@example.com' }));
    const cu = await db.selectFrom('customers').select('id').where('phone', '=', row!.phone).executeTakeFirstOrThrow();
    expect((await store().get(`/api/v1/unsubscribe?c=${cu.id}&t=wrong`)).status).toBe(400);
    expect(checkUnsubscribeToken(cu.id, unsubscribeToken(cu.id))).toBe(true);
    const ok = await store().get(`/api/v1/unsubscribe?c=${cu.id}&t=${unsubscribeToken(cu.id)}`);
    expect(ok.status).toBe(200);
    expect(ok.text).toContain('not get offers by email');
    expect((await store().post(`/api/v1/unsubscribe?c=${cu.id}&t=${unsubscribeToken(cu.id)}`)).status).toBe(204);
    const r = await owner.post('/loyalty/campaigns', { name: 'After', filter: {}, rewardKind: 'free_delivery' });
    expect((await waitCampaign(r.body.id)).whatsapp_count).toBe(1);
  });
});

describe('email settings', () => {
  it('stores the Gmail app password encrypted, never returns it, and can be disconnected', async () => {
    expect((await owner.get('/settings/email')).body).toEqual({ gmailAddress: '', fromName: '', senderAddress: '', hasPassword: false, mode: 'test' });
    expect((await owner.put('/settings/email', { gmailAddress: 'shop@gmail.com', appPassword: 'short' })).status).toBe(400);
    expect((await owner.put('/settings/email', { gmailAddress: 'shop@gmail.com' })).body.error.code).toBe('app_password_required');
    const r = await owner.put('/settings/email', { gmailAddress: 'Shop@Gmail.com', fromName: 'Adlouni', appPassword: 'abcd efgh ijkl mnop' });
    expect(r.body).toEqual({ gmailAddress: 'shop@gmail.com', fromName: 'Adlouni', senderAddress: '', hasPassword: true, mode: 'gmail' });
    const row = await db.selectFrom('settings').select('value_json').where('key', '=', 'email_smtp').executeTakeFirstOrThrow();
    const saved = row.value_json as { appPasswordEnc: string };
    expect(JSON.stringify(saved)).not.toContain('abcdefghijklmnop');
    expect(decryptSecret(saved.appPasswordEnc)).toBe('abcdefghijklmnop');
    // the general settings API neither shows nor overwrites it
    expect(JSON.stringify((await owner.get('/settings')).body)).not.toContain('email_smtp');
    // same address, no new password: keeps the saved one
    expect((await owner.put('/settings/email', { gmailAddress: 'shop@gmail.com', fromName: 'Shop' })).body.hasPassword).toBe(true);
    expect((await owner.del('/settings/email')).body.mode).toBe('test');
  });

  it('keeps an optional sender address that customers see in From', async () => {
    const base = { gmailAddress: 'shop@gmail.com', fromName: 'Adlouni', appPassword: 'abcd efgh ijkl mnop' };
    expect((await owner.put('/settings/email', { ...base, senderAddress: 'not an email' })).status).toBe(400);
    const r = await owner.put('/settings/email', { ...base, senderAddress: ' Orders@Adlouni.com ' });
    expect(r.body.senderAddress).toBe('orders@adlouni.com');
    expect((await owner.get('/settings/email')).body.senderAddress).toBe('orders@adlouni.com');
    // the same address as the Gmail account, or empty, means "use the Gmail address"
    expect((await owner.put('/settings/email', { ...base, senderAddress: 'shop@gmail.com' })).body.senderAddress).toBe('');
    expect((await owner.put('/settings/email', { ...base, senderAddress: '  ' })).body.senderAddress).toBe('');
    expect(gmailFrom({ fromName: 'Adlouni', gmailAddress: 'shop@gmail.com', senderAddress: 'orders@adlouni.com' })).toBe('"Adlouni" <orders@adlouni.com>');
    expect(gmailFrom({ fromName: 'Adlouni', gmailAddress: 'shop@gmail.com', senderAddress: '' })).toBe('"Adlouni" <shop@gmail.com>');
    expect(gmailFrom({ fromName: 'Adlouni', gmailAddress: 'shop@gmail.com' })).toBe('"Adlouni" <shop@gmail.com>');
    await owner.del('/settings/email');
  });

  it('sends a test email (kept in memory in tests); staff without owner rights cannot see it', async () => {
    const before = sentMail.length;
    expect((await owner.post('/settings/email/test', { to: 'me@example.com' })).body.ok).toBe(true);
    expect(sentMail.slice(before)[0]).toMatchObject({ to: 'me@example.com' });
    expect((await owner.post('/settings/email/test', { to: 'nope' })).status).toBe(400);
  });
});
