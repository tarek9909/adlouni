import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.ts';
import { sentMail } from '../src/lib/mailer.ts';
import { createStaff, login, makeArea, makeProduct, newPhone, order, resetDb, type Admin } from './helpers.ts';

/**
 * Every customer message the dashboard can send on WhatsApp can also go by email:
 * the order messages, personal codes, campaign codes for the WhatsApp list, and a
 * message staff write themselves. In tests mail is kept in memory (SMTP_URL=json).
 */

let owner: Admin;
beforeEach(async () => {
  await resetDb();
  owner = await login();
});

// the owner's "New order" email is sent without waiting after an order is placed, so on a slower
// database it can arrive after the test took its count: leave owner notifications out
const mailsSince = (n: number) => sentMail.slice(n).filter((m) => !/^New order /.test(String(m.subject)));

async function placeOrder(email?: string) {
  const p = await makeProduct();
  const areaId = await makeArea();
  const phone = newPhone();
  const r = await order({ phone, areaId, email, items: [{ productId: p.productId, colourId: p.colours[0]!.id, sizeId: p.sizes[0]!.id, qty: 1 }] });
  expect(r.status).toBe(201);
  const o = await db.selectFrom('orders').select(['id', 'number', 'customer_id', 'tracking_token']).where('number', '=', r.body.number).executeTakeFirstOrThrow();
  return { ...o, phone };
}

describe('signed-in info', () => {
  it('says whether the store can email customers', async () => {
    expect((await owner.get('/auth/me')).body.flags).toEqual({ assistant: false, email: true });
  });
});

describe('order messages by email', () => {
  it('sends the confirm and on-its-way messages with a link to the order, and logs it', async () => {
    const o = await placeOrder('lea@example.com');
    const before = sentMail.length;
    const r = await owner.post(`/orders/${o.id}/email`, { template: 'confirmOrder' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ to: 'lea@example.com', subject: `Adlouni: please confirm your order ${o.number}` });
    expect(r.body.message).toContain(o.number);
    const [mail] = mailsSince(before);
    expect(mail).toMatchObject({ to: 'lea@example.com', subject: r.body.subject });
    expect(mail!.text).toContain(r.body.message);
    expect(mail!.text).toContain(`/order/${o.tracking_token}`);
    expect(mail!.html).toContain('See your order');
    // an order message is not an offer: no unsubscribe link
    expect(mail!.html).not.toContain('unsubscribe');

    const shipped = await owner.post(`/orders/${o.id}/email`, { template: 'shipped' });
    expect(shipped.body.subject).toBe(`Adlouni: your order ${o.number} is on its way`);
    const log = await db.selectFrom('activity_log').select(['action', 'after_json']).where('entity', '=', 'order').where('entity_id', '=', o.id).where('action', '=', 'email_sent').execute();
    expect(log).toHaveLength(2);
  });

  it('still goes to a customer who stopped offers; refuses without an email', async () => {
    const o = await placeOrder('stop@example.com');
    await db.updateTable('customers').set({ email_opt_out_at: new Date() }).where('id', '=', o.customer_id).execute();
    expect((await owner.post(`/orders/${o.id}/email`, {})).status).toBe(200);
    const none = await placeOrder();
    const r = await owner.post(`/orders/${none.id}/email`, {});
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('no_email');
    expect((await owner.post('/orders/999999/email', {})).status).toBe(404);
    expect((await owner.post(`/orders/${o.id}/email`, { template: 'nope' })).status).toBe(400);
  });

  it('needs orders edit: viewing orders is not enough', async () => {
    const o = await placeOrder('v@example.com');
    await createStaff('viewer@x.test', { orders: 'view' });
    const viewer = await login('viewer@x.test', 'Staff-Password-1');
    expect((await viewer.get(`/orders/${o.id}/whatsapp`)).status).toBe(200);
    expect((await viewer.post(`/orders/${o.id}/email`, {})).status).toBe(403);
  });
});

describe('personal codes by email', () => {
  it('emails a code to the customer with that phone, marks it sent, and respects unsubscribe', async () => {
    const o = await placeOrder('maya@example.com');
    const made = await owner.post('/codes', { code: 'MAYA-15', kind: 'percent', value: 15, phone: o.phone });
    expect(made.status).toBe(201);
    const code = await db.selectFrom('promo_codes').select('id').where('code', '=', 'MAYA-15').executeTakeFirstOrThrow();
    const row = (await owner.get('/codes?q=MAYA')).body.items[0];
    // a code made by hand has no customer link, so the list cannot know the email yet
    expect(row).toHaveProperty('customer_email');

    const before = sentMail.length;
    const r = await owner.post(`/codes/${code.id}/email`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ to: 'maya@example.com', subject: 'Adlouni: 15% off for you' });
    const [mail] = mailsSince(before);
    expect(mail!.text).toContain('MAYA-15');
    expect(mail!.html).toContain('/api/v1/unsubscribe?c=');
    expect((await db.selectFrom('promo_codes').select('sent_at').where('id', '=', code.id).executeTakeFirstOrThrow()).sent_at).not.toBeNull();

    await db.updateTable('customers').set({ email_opt_out_at: new Date() }).where('id', '=', o.customer_id).execute();
    expect((await owner.post(`/codes/${code.id}/email`)).body.error.code).toBe('email_opted_out');
  });

  it('refuses shared codes, disabled codes and customers without email', async () => {
    await owner.post('/codes', { code: 'ALL-10', kind: 'percent', value: 10 });
    const shared = await db.selectFrom('promo_codes').select('id').where('code', '=', 'ALL-10').executeTakeFirstOrThrow();
    expect((await owner.post(`/codes/${shared.id}/email`)).body.error.code).toBe('not_personal');

    const o = await placeOrder();
    await owner.post('/codes', { code: 'NOMAIL-5', kind: 'fixed', value: 500, phone: o.phone });
    const nomail = await db.selectFrom('promo_codes').select('id').where('code', '=', 'NOMAIL-5').executeTakeFirstOrThrow();
    expect((await owner.post(`/codes/${nomail.id}/email`)).body.error.code).toBe('no_email');
    await owner.patch(`/codes/${nomail.id}`, { status: 'disabled' });
    expect((await owner.post(`/codes/${nomail.id}/email`)).body.error.code).toBe('code_inactive');
    expect((await owner.post('/codes/999999/email')).status).toBe(404);
  });
});

describe('campaign WhatsApp list by email', () => {
  async function waitCampaign(id: number) {
    for (let i = 0; i < 200; i++) {
      const c = await owner.get(`/loyalty/campaigns/${id}?limit=200`);
      if (!['queued', 'issuing', 'sending'].includes(c.body.status)) return c.body;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error('campaign did not finish');
  }

  it('one by one or all at once, for those who have an email now', async () => {
    const rows = ['A', 'B', 'C', 'D'].map((n, i) => ({ phone: `+96171${String(100000 + i)}`, name: `Customer ${n}`, email: null, delivered_count: 1, total_spent_cents: 5000 }));
    await db.insertInto('customers').values(rows).execute();
    const r = await owner.post('/loyalty/campaigns', { name: 'No mail yet', filter: {}, rewardKind: 'percent', rewardValue: 10 });
    let c = await waitCampaign(r.body.id);
    expect(c).toMatchObject({ whatsapp_count: 4, emailed_count: 0, whatsapp_emailable: 0 });

    // three of them give an email later; one of those stops offers by email
    const ids = await db.selectFrom('customers').select(['id', 'name']).where('phone', 'in', rows.map((x) => x.phone)).orderBy('phone').execute();
    await db.updateTable('customers').set({ email: 'a@example.com' }).where('id', '=', ids[0]!.id).execute();
    await db.updateTable('customers').set({ email: 'b@example.com' }).where('id', '=', ids[1]!.id).execute();
    await db.updateTable('customers').set({ email: 'c@example.com', email_opt_out_at: new Date() }).where('id', '=', ids[2]!.id).execute();
    c = (await owner.get(`/loyalty/campaigns/${r.body.id}?limit=200`)).body;
    expect(c.whatsapp_emailable).toBe(2);
    const recOf = (cid: number) => c.recipients.find((x: { customer_id: number }) => x.customer_id === cid);
    expect(recOf(ids[0]!.id)).toMatchObject({ customer_email: 'a@example.com', email_opt_out_at: null, channel: 'whatsapp' });

    // one by one
    const before = sentMail.length;
    const one = await owner.post(`/loyalty/campaigns/${r.body.id}/recipients/${recOf(ids[0]!.id).id}/email`);
    expect(one.status).toBe(200);
    expect(one.body.to).toBe('a@example.com');
    expect(mailsSince(before)[0]!.text).toContain(recOf(ids[0]!.id).code);
    expect((await owner.post(`/loyalty/campaigns/${r.body.id}/recipients/${recOf(ids[2]!.id).id}/email`)).body.error.code).toBe('email_opted_out');
    expect((await owner.post(`/loyalty/campaigns/${r.body.id}/recipients/${recOf(ids[3]!.id).id}/email`)).body.error.code).toBe('no_email');
    expect((await owner.post(`/loyalty/campaigns/${r.body.id}/recipients/999999/email`)).status).toBe(404);

    // the rest at once, in the background
    const all = await owner.post(`/loyalty/campaigns/${r.body.id}/email-whatsapp-list`);
    expect(all.status).toBe(202);
    expect(all.body.moved).toBe(1);
    c = await waitCampaign(r.body.id);
    expect(c).toMatchObject({ status: 'done', emailed_count: 2, whatsapp_count: 2, whatsapp_emailable: 0 });
    expect(mailsSince(before).map((m) => m.to).sort()).toEqual(['a@example.com', 'b@example.com']);
    const codes = await db.selectFrom('promo_codes').select(['customer_id', 'sent_at']).where('campaign_id', '=', r.body.id).execute();
    expect(codes.filter((x) => x.sent_at).map((x) => x.customer_id).sort()).toEqual([ids[0]!.id, ids[1]!.id].sort());
    expect((await owner.post(`/loyalty/campaigns/${r.body.id}/email-whatsapp-list`)).body.error.code).toBe('nobody_to_email');

    await db.updateTable('campaigns').set({ status: 'sending' }).where('id', '=', r.body.id).execute();
    expect((await owner.post(`/loyalty/campaigns/${r.body.id}/email-whatsapp-list`)).body.error.code).toBe('campaign_running');
    await db.updateTable('campaigns').set({ status: 'done' }).where('id', '=', r.body.id).execute();
    expect((await owner.post('/loyalty/campaigns/999999/email-whatsapp-list')).status).toBe(404);
  });
});

describe('a message staff write', () => {
  it('emails the customer and logs it; needs a subject and a message', async () => {
    const o = await placeOrder('note@example.com');
    const before = sentMail.length;
    const r = await owner.post(`/customers/${o.customer_id}/email`, { subject: 'Your size', text: 'Hello Maya,\n\nThe M is back in stock.' });
    expect(r.status).toBe(200);
    const [mail] = mailsSince(before);
    expect(mail).toMatchObject({ to: 'note@example.com', subject: 'Your size' });
    expect(mail!.html).toContain('The M is back in stock.');
    expect((await owner.post(`/customers/${o.customer_id}/email`, { subject: '', text: 'x' })).status).toBe(400);
    expect((await owner.post('/customers/999999/email', { subject: 'a', text: 'b' })).status).toBe(404);
    const none = await placeOrder();
    expect((await owner.post(`/customers/${none.customer_id}/email`, { subject: 'a', text: 'b' })).body.error.code).toBe('no_email');
    expect(await db.selectFrom('activity_log').select('id').where('entity', '=', 'customer').where('action', '=', 'email_sent').execute()).toHaveLength(1);
  });
});
