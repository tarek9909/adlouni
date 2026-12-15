import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { config } from '../src/config.ts';
import { db } from '../src/db/index.ts';
import { logActivity } from '../src/lib/audit.ts';
import { cache } from '../src/lib/cache.ts';
import { sendMail, sentMail } from '../src/lib/notify.ts';
import { app, createStaff, login, OWNER, resetDb } from './helpers.ts';

/**
 * Audit phase 5 (dashboard shell, settings, staff, activity, sign-in), API side:
 * P5.1 activity filter, P5.3 emailSent on invites and resets, P5.8 settings validation,
 * P5.11 forgot-password rate limit answer.
 */

beforeEach(resetDb);
const H = { 'X-Requested-With': 'adlouni-admin' };

/** Runs a block with the server's email set up differently (restored afterwards). */
async function withMail<T>(smtpUrl: string, nodeEnv: 'test' | 'development', fn: () => Promise<T>): Promise<T> {
  const c = config as unknown as { SMTP_URL: string; NODE_ENV: string };
  const was = { smtp: c.SMTP_URL, env: c.NODE_ENV };
  c.SMTP_URL = smtpUrl;
  c.NODE_ENV = nodeEnv;
  try {
    return await fn();
  } finally {
    c.SMTP_URL = was.smtp;
    c.NODE_ENV = was.env;
  }
}

describe('P5.1 activity filter by person', () => {
  it('finds a person’s own changes and the ones the assistant made for them, with the name', async () => {
    const owner = await login();
    const rana = await createStaff('rana@x.test', {});
    const other = await createStaff('other@x.test', {});
    await logActivity(db, { type: 'staff', staffId: rana.id }, 'category', 1, 'update');
    await logActivity(db, { type: 'assistant', staffId: null, onBehalfOf: rana.id }, 'assistant_connection', 7, 'approve');
    await logActivity(db, { type: 'staff', staffId: other.id }, 'size', 2, 'create');

    const r = await owner.get(`/activity?actor=${rana.id}`);
    expect(r.status).toBe(200);
    expect(r.body.items.map((i: { entity: string }) => i.entity).sort()).toEqual(['assistant_connection', 'category']);
    const viaAssistant = r.body.items.find((i: { actor_type: string }) => i.actor_type === 'assistant');
    expect(viaAssistant).toMatchObject({ on_behalf_of_staff_id: rana.id, on_behalf_of_name: 'rana', actor_name: null });
    // the person filter does not leak other people's rows
    expect((await owner.get(`/activity?actor=${other.id}`)).body.items.map((i: { entity: string }) => i.entity)).toEqual(['size']);
    // entity and date filters still work together with it
    expect((await owner.get(`/activity?actor=${rana.id}&entity=category`)).body.items).toHaveLength(1);
    expect((await owner.get(`/activity?actor=${rana.id}&from=${encodeURIComponent(new Date(Date.now() + 3_600_000).toISOString())}`)).body.items).toHaveLength(0);
  });
});

describe('P5.3 invites and resets say whether the email went out', () => {
  it('sendMail reports sent only when mail really leaves', async () => {
    sentMail.length = 0;
    expect(await sendMail('a@x.test', 's', 't')).toEqual({ sent: true }); // test mode keeps it in memory
    expect(await sendMail('', 's', 't')).toEqual({ sent: false });
    await withMail('json', 'development', async () => expect(await sendMail('a@x.test', 's', 't')).toEqual({ sent: false })); // email off
    await withMail('smtp://127.0.0.1:1', 'test', async () => expect(await sendMail('a@x.test', 's', 't')).toEqual({ sent: false })); // server refuses
  });

  it('invite with email on: emailSent true, no link in the reply', async () => {
    const owner = await login();
    sentMail.length = 0;
    const r = await owner.post('/staff', { name: 'New Person', email: 'new@x.test', permissions: { orders: 'edit' } });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ emailSent: true, pending: true, email: 'new@x.test' });
    expect(r.body.inviteLink).toBeUndefined();
    expect(sentMail).toHaveLength(1);
  });

  it('invite with email off: the person is saved and the owner gets the link to pass on', async () => {
    const owner = await login();
    const r = await withMail('json', 'development', () => owner.post('/staff', { name: 'Offline Person', email: 'offline@x.test', permissions: {} }));
    expect(r.status).toBe(201);
    expect(r.body.emailSent).toBe(false);
    expect(r.body.inviteLink).toMatch(/\/reset\/[A-Za-z0-9_-]+$/);
    // the link really sets the first password
    const token = /\/reset\/([A-Za-z0-9_-]+)$/.exec(r.body.inviteLink)![1]!;
    await request(app).post('/api/v1/admin/auth/reset').set(H).send({ token, password: 'A-Brand-New-Pass-1' }).expect(200);
    await login('offline@x.test', 'A-Brand-New-Pass-1');
  });

  it('lists who has not set a password yet, and resends the invite only to them', async () => {
    const owner = await login();
    const created = await owner.post('/staff', { name: 'Pending One', email: 'pending@x.test' });
    const id = created.body.id as number;
    const list = await owner.get('/staff');
    expect(list.body.items.find((s: { id: number }) => s.id === id)).toMatchObject({ pending: true });
    expect(list.body.items.find((s: { email: string }) => s.email === OWNER.email)).toMatchObject({ pending: false });
    expect(JSON.stringify(list.body)).not.toMatch(/password_hash|argon2|!invited/);

    sentMail.length = 0;
    const again = await owner.post(`/staff/${id}/invite`);
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ emailSent: true });
    expect(sentMail.map((m) => m.to)).toEqual(['pending@x.test']);
    const off = await withMail('json', 'development', () => owner.post(`/staff/${id}/invite`));
    expect(off.body.emailSent).toBe(false);
    expect(off.body.inviteLink).toMatch(/\/reset\//);
    const log = await db.selectFrom('activity_log').select(['action', 'entity_id']).where('action', '=', 'invite_resent').execute();
    expect(log).toHaveLength(2);

    // someone who already signed in cannot be invited again; a deactivated person must be reactivated first
    const rana = await createStaff('rana2@x.test', {});
    expect((await owner.post(`/staff/${rana.id}/invite`)).body.error.code).toBe('not_pending');
    await owner.patch(`/staff/${id}`, { isActive: false }).expect(200);
    expect((await owner.post(`/staff/${id}/invite`)).body.error.code).toBe('inactive');
    expect((await owner.post('/staff/99999/invite')).status).toBe(404);
  });

  it('only owners can resend', async () => {
    const clerk = await createStaff('clerk@x.test', { orders: 'edit' });
    const c = await login(clerk.email, clerk.password);
    expect((await c.post('/staff/1/invite')).status).toBe(403);
  });

  it('the public forgot-password answer stays the same whether or not mail can go out', async () => {
    const a = await request(app).post('/api/v1/admin/auth/forgot').set(H).send({ email: OWNER.email });
    const b = await withMail('json', 'development', () => request(app).post('/api/v1/admin/auth/forgot').set(H).send({ email: OWNER.email }));
    const c = await request(app).post('/api/v1/admin/auth/forgot').set(H).send({ email: 'nobody@x.test' });
    for (const r of [a, b, c]) {
      expect(r.status).toBe(200);
      expect(r.body).toEqual({ ok: true });
    }
  });
});

describe('P5.8 settings validation', () => {
  it('refuses map links that are not http(s), and bad emails', async () => {
    const owner = await login();
    const branch = (mapUrl: string) => ({ branches: [{ name: 'Saida', address: 'Main street', hours: '', mapUrl }] });
    for (const bad of ['javascript:alert(1)', 'data:text/html,hi', 'ftp://x.test/map', 'www.maps.test', 'not a link']) {
      const r = await owner.patch('/settings', branch(bad));
      expect(r.status, bad).toBe(400);
      expect(r.body.error.details[0].path).toBe('branches.0.mapUrl');
      expect(r.body.error.details[0].message).toMatch(/https/);
    }
    expect((await owner.patch('/settings', branch('https://maps.google.com/?q=saida'))).status).toBe(200);
    expect((await owner.patch('/settings', branch('http://maps.test/x'))).status).toBe(200);
    expect((await owner.patch('/settings', branch(''))).status).toBe(200);

    const store = (await owner.get('/settings')).body.store;
    const bad1 = await owner.patch('/settings', { store: { ...store, contactEmail: 'not-an-email' } });
    expect(bad1.status).toBe(400);
    expect(bad1.body.error.details[0]).toMatchObject({ path: 'store.contactEmail', message: 'Enter a valid email address.' });
    expect((await owner.patch('/settings', { ownerNotifyEmail: 'owner@' })).body.error.details[0].path).toBe('ownerNotifyEmail');
    expect((await owner.patch('/settings', { ownerNotifyEmail: ' Owner@Shop.test ' })).status).toBe(200);
    expect((await owner.patch('/settings', { ownerNotifyEmail: '', store: { ...store, contactEmail: '' } })).status).toBe(200);
  });
});

describe('P5.8 values saved before the new checks', () => {
  it('a bad old email or map link is blanked on read; the rest of the group survives', async () => {
    const owner = await login();
    const store = (await owner.get('/settings')).body.store;
    await db.insertInto('settings').values({ key: 'store', value_json: JSON.stringify({ ...store, name: 'Old Shop', contactEmail: 'info(at)shop' }) }).onDuplicateKeyUpdate({ value_json: JSON.stringify({ ...store, name: 'Old Shop', contactEmail: 'info(at)shop' }) }).execute();
    const branches = JSON.stringify([{ name: 'Saida', address: 'Main', hours: '', mapUrl: 'www.maps.test/x' }]);
    await db.insertInto('settings').values({ key: 'branches', value_json: branches }).onDuplicateKeyUpdate({ value_json: branches }).execute();
    await db.insertInto('settings').values({ key: 'ownerNotifyEmail', value_json: JSON.stringify('owner at shop') }).onDuplicateKeyUpdate({ value_json: JSON.stringify('owner at shop') }).execute();
    cache.clear();
    const s = (await owner.get('/settings')).body;
    expect(s.store).toMatchObject({ name: 'Old Shop', contactEmail: '' });
    expect(s.branches[0]).toMatchObject({ name: 'Saida', mapUrl: '' });
    expect(s.ownerNotifyEmail).toBe('');
  });
});

describe('P5.11 forgot-password rate limit', () => {
  it('answers a rate-limited request with JSON the dashboard can show, not a bare 429', async () => {
    const send = () => request(app).post('/api/v1/admin/auth/forgot').set(H).send({ email: 'nobody@x.test' });
    let last = await send();
    for (let i = 0; i < config.FORGOT_RATE_PER_15MIN && last.status === 200; i++) last = await send();
    expect(last.status).toBe(429);
    expect(last.body.error).toMatchObject({ code: 'too_many_attempts' });
    expect(last.body.error.message).toMatch(/Too many tries/);
  });
});
